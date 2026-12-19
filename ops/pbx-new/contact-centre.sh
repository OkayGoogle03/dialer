#!/bin/sh
# Contact-centre features for the project's OWN Asterisk PBX (run AFTER pbx-setup.sh configure): queues, an IVR menu with a
# key-press rating (C-SAT), call recording, and a read-only event user. Own files only; the existing configuration is included, not edited.
#
#   sudo sh contact-centre.sh configure          writes the files, includes them, reloads, verifies (reverts the includes on failure)
#   sudo sh contact-centre.sh queue-add <name> <extension> [member...]   one queue (e.g. sales 6001 4001 4002), strategy leastrecent
#   sudo sh contact-centre.sh queue-remove <name>
#   sudo sh contact-centre.sh events-user        creates a READ-ONLY manager (AMI) user bound to 127.0.0.1; prints its password once
#   sudo sh contact-centre.sh status
#   sudo sh contact-centre.sh rollback
#
# What it gives you
#   queues       queues_dialer.conf: ring strategy leastrecent, wrapup time, music on hold, agents joined as pjsip members
#   IVR          dial 6000: "press 1 sales, 2 support, 0 operator" (prompts are the sounds Asterisk ships with; replace with your own recordings)
#   rating       after a queue call ends the CALLER may press 1-5 (C-SAT); the digit is written to the call log as CSAT=<n>
#   recording    every queue call is recorded with MixMonitor to /var/spool/asterisk/recordings/YYYY/MM/DD/<uniqueid>.wav (mode 640)
#   events       a manager user with read-only rights, bound to localhost: the Dialer reads queue/call events through an SSH tunnel or a
#                small relay on the same host; nothing is opened to the internet
# Written from Asterisk's documented behaviour; verified here only by generating the files in a scratch folder (see test/kit-sandbox.sh).
# Nothing was run against a live Asterisk: do the checks under "status" on the real server and say if anything differs.
set -eu
ETC="${ASTERISK_ETC:-/etc/asterisk}"
STATE="${PBX_STATE:-/var/lib/pbx-setup}"
REC="${RECORDING_DIR:-/var/spool/asterisk/recordings}"
DRY="${DRY_RUN:-0}"
say() { printf '%s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
need_root() { [ "$DRY" = 1 ] || [ "$(id -u)" -eq 0 ] || die "run as root (sudo)"; }
has_asterisk() { [ "$DRY" != 1 ] && command -v asterisk >/dev/null 2>&1; }
reload_pbx() { has_asterisk || return 0; asterisk -rx "dialplan reload" >/dev/null; asterisk -rx "module reload app_queue.so" >/dev/null; asterisk -rx "module reload manager" >/dev/null 2>&1 || true; }
add_include() { # add_include <file> <included file>
  touch "$1"; grep -qF "#include $2" "$1" || { [ -f "$1.before-contact-centre" ] || cp -a "$1" "$1.before-contact-centre"; printf '\n; added by contact-centre.sh\n#include %s\n' "$2" >> "$1"; }
}
remove_include() { [ -f "$1" ] || return 0; grep -vF "#include $2" "$1" | grep -vF "; added by contact-centre.sh" > "$1.tmp" || true; cat "$1.tmp" > "$1"; rm -f "$1.tmp"; }

write_queues_header() {
  cat <<'EOF'
; written by contact-centre.sh. One [queue] block per line group below; use "contact-centre.sh queue-add/queue-remove" to change them.
[general]
persistentmembers=yes
monitor-type=MixMonitor

[dialer-template](!)
strategy=leastrecent
timeout=20
retry=3
wrapuptime=10
ringinuse=no
autofill=yes
joinempty=yes
leavewhenempty=no
musiconhold=default
announce-frequency=0
reportholdtime=no
setinterfacevar=yes
setqueuevar=yes
EOF
}

write_dialplan() {
  cat <<EOF
; written by contact-centre.sh. IVR on 6000, queue entry points are the extensions you give to queue-add (a "; queue <name> <ext>" line each).
[contact-centre]
exten => 6000,1,NoOp(IVR)
 same => n,Answer()
 same => n,Set(CDR(userfield)=ivr)
 same => n,Set(TIMEOUT(response)=6)
 same => n,Set(TRIES=0)
 same => n(menu),Background(press-1&for&sales&press-2&for&support&press-0&for&operator)
 same => n,WaitExten(6)
 same => n,Set(TRIES=\$[\${TRIES}+1])
 same => n,GotoIf(\$[\${TRIES} < 3]?menu)
 same => n,Goto(operator,1)
exten => 1,1,Goto(queue-entry,6001,1)
exten => 2,1,Goto(queue-entry,6002,1)
exten => 0,1,Goto(operator,1)
exten => operator,1,Playback(please-hold-while-i-transfer-you)
 same => n,Hangup()
exten => i,1,Playback(pbx-invalid)
 same => n,Goto(6000,menu)
exten => t,1,Goto(operator,1)

[queue-entry]
; every queue extension jumps here as queue-entry,<ext>,1 ; the queue name is looked up in the Asterisk database family queuemap (queue-add stores it)
exten => _6XXX,1,NoOp(queue \${EXTEN})
 same => n,Set(Q=\${DB(queuemap/\${EXTEN})})
 same => n,GotoIf(\$["\${Q}" = ""]?nope)
 same => n,Set(d=\${STRFTIME(\${EPOCH},,%Y/%m/%d)})
 same => n,System(mkdir -p ${REC}/\${d})
 same => n,Set(MIXMON_FILE=${REC}/\${d}/\${UNIQUEID}.wav)
 same => n,MixMonitor(\${MIXMON_FILE},b)
 same => n,Set(CDR(userfield)=queue:\${Q})
 same => n,Set(__RECORDING=\${MIXMON_FILE})
 same => n,Queue(\${Q},tT,,,300)
 same => n,Goto(rate-caller,s,1)
 same => n(nope),Playback(pbx-invalid)
 same => n,Hangup()

[rate-caller]
; reached when the queue call ends while the caller is still on the line (the agent hung up first)
exten => s,1,Answer()
 same => n,Playback(please-rate-our-service)
 same => n,Read(CSAT,beep,1,,1,8)
 same => n,GotoIf(\$[\${CSAT} >= 1 & \${CSAT} <= 5]?save:done)
 same => n(save),Set(CDR(userfield)=\${CDR(userfield)}|CSAT=\${CSAT})
 same => n,Playback(thank-you-for-calling)
 same => n(done),Hangup()
EOF
}

write_manager() { # read-only user, localhost only
  cat <<'EOF'
; written by contact-centre.sh : AMI is OFF to the network, bound to 127.0.0.1
[general]
enabled = yes
port = 5038
bindaddr = 127.0.0.1
displayconnects = no
EOF
}

cmd_configure() {
  need_root
  mkdir -p "$ETC" "$STATE" "$REC"; [ "$DRY" = 1 ] || { chown asterisk:asterisk "$REC" 2>/dev/null || true; chmod 750 "$REC"; }
  [ -f "$ETC/queues_dialer.conf" ] || write_queues_header > "$ETC/queues_dialer.conf"
  write_dialplan > "$ETC/extensions_contact_centre.conf"
  [ -f "$ETC/manager_dialer.conf" ] || write_manager > "$ETC/manager_dialer.conf"
  chmod 640 "$ETC/queues_dialer.conf" "$ETC/extensions_contact_centre.conf" "$ETC/manager_dialer.conf"; chown asterisk:asterisk "$ETC"/queues_dialer.conf "$ETC"/extensions_contact_centre.conf "$ETC"/manager_dialer.conf 2>/dev/null || true
  add_include "$ETC/queues.conf" queues_dialer.conf
  add_include "$ETC/extensions.conf" extensions_contact_centre.conf
  add_include "$ETC/manager.conf" manager_dialer.conf
  reload_pbx
  if has_asterisk; then
    asterisk -rx "dialplan show contact-centre" | grep -q "6000" || { remove_include "$ETC/extensions.conf" extensions_contact_centre.conf; reload_pbx; die "the IVR did not load; the include was removed again"; }
    asterisk -rx "queue show" >/dev/null || die "queue module not answering (is app_queue.so loaded?)"
  fi
  say "OK: queues, IVR (6000), recording ($REC) and a localhost-only manager interface are configured. Add a queue: sh contact-centre.sh queue-add sales 6001 4001 4002"
}

valid_name() { printf '%s' "$1" | grep -Eq '^[a-z][a-z0-9_-]{0,29}$' || die "queue name: lower-case letters, digits, - _ (max 30)"; }
cmd_queue_add() {
  need_root; name="${1:?usage: queue-add <name> <extension 6xxx> [member...]}"; ext="${2:?extension}"; shift 2
  valid_name "$name"; printf '%s' "$ext" | grep -Eq '^6[0-9]{3}$' || die "queue extension must be 4 digits starting with 6 (6001-6999; 6000 is the IVR)"
  F="$ETC/queues_dialer.conf"; [ -f "$F" ] || die "run 'contact-centre.sh configure' first"
  grep -q "^\[$name\]" "$F" && die "queue $name already exists (queue-remove it first)"
  grep -q "^; ext $ext\$" "$F" && die "extension $ext is already used by another queue"
  for m in "$@"; do printf '%s' "$m" | grep -Eq '^[0-9]{3,5}$' || die "member '$m' is not an agent extension"; done
  cp -a "$F" "$F.before-add-$name"
  { printf '\n; queue %s\n; ext %s\n[%s](dialer-template)\n' "$name" "$ext" "$name"; for m in "$@"; do printf 'member => PJSIP/%s,0,%s\n' "$m" "$m"; done; } >> "$F"
  if has_asterisk; then asterisk -rx "database put queuemap $ext $name" >/dev/null; asterisk -rx "module reload app_queue.so" >/dev/null; else say "(no Asterisk here: on the PBX, run: asterisk -rx 'database put queuemap $ext $name')"; fi
  say "queue $name added on extension $ext with ${#} member(s). Agents dial or are routed to $ext (or reach it through the IVR digits 1 and 2 when ext is 6001 sales / 6002 support)."
}
cmd_queue_remove() {
  need_root; name="${1:?usage: queue-remove <name>}"; valid_name "$name"; F="$ETC/queues_dialer.conf"
  grep -q "^; queue $name\$" "$F" || die "queue $name not found"
  ext="$(awk -v n="; queue $name" '$0==n{getline; sub(/^; ext /,""); print; exit}' "$F")"
  cp -a "$F" "$F.before-remove-$name"
  awk -v m="; queue $name" -v pre="; queue " '$0==m {skip=1; next} skip && index($0, pre)==1 {skip=0} !skip {print}' "$F" > "$F.tmp" && cat "$F.tmp" > "$F" && rm -f "$F.tmp"
  if has_asterisk; then asterisk -rx "database del queuemap $ext" >/dev/null || true; asterisk -rx "module reload app_queue.so" >/dev/null; fi
  say "queue $name removed (previous file kept as $F.before-remove-$name)"
}
cmd_events_user() {
  need_root; F="$ETC/manager_dialer.conf"; [ -f "$F" ] || die "run 'contact-centre.sh configure' first"
  grep -q '^\[dialer-events\]' "$F" && die "dialer-events already exists (delete that block to create a new password)"
  pw="$(head -c 24 /dev/urandom | base64 | tr -d '/+=\n' | cut -c1-24)"
  cp -a "$F" "$F.before-events-user"
  # read-only: only event classes, no 'command' / 'originate' / 'system' write rights
  printf '\n[dialer-events]\nsecret = %s\ndeny = 0.0.0.0/0.0.0.0\npermit = 127.0.0.1/255.255.255.255\nread = call,agent,reporting\nwrite =\n' "$pw" >> "$F"
  chmod 640 "$F"; has_asterisk && asterisk -rx "manager reload" >/dev/null || true
  say "Created manager user 'dialer-events' (read-only, 127.0.0.1 only). Password (shown once, keep it out of Git and chat): $pw"
}
cmd_status() {
  has_asterisk || die "asterisk is not available here"
  asterisk -rx "queue show"; asterisk -rx "dialplan show contact-centre" | head -20; asterisk -rx "manager show settings" | grep -Ei "enabled|bind|port" || true
  ls -ld "$REC"; df -h "$REC" | tail -1
  say "Check by hand: a test call to 6000 (press 1), then 'ls $REC/\$(date +%Y/%m/%d)' shows a .wav, and 'queue show sales' lists the member as Not in use."
}
cmd_rollback() {
  need_root
  for p in queues:queues_dialer.conf extensions:extensions_contact_centre.conf manager:manager_dialer.conf; do
    f="$ETC/${p%%:*}.conf"; if [ -f "$f.before-contact-centre" ]; then cp -a "$f.before-contact-centre" "$f"; else remove_include "$f" "${p#*:}"; fi
  done
  stamp="$(date +%Y%m%d-%H%M%S)"; out="$STATE/cc-removed-$stamp"; mkdir -p "$out"; chmod 700 "$out"
  for f in queues_dialer.conf extensions_contact_centre.conf manager_dialer.conf; do [ -f "$ETC/$f" ] && mv "$ETC/$f" "$out/"; done
  reload_pbx; say "Removed the includes; files moved to $out. Recordings in $REC are NOT deleted."
}

c="${1:-}"; [ $# -gt 0 ] && shift
case "$c" in
  configure) cmd_configure ;; queue-add) cmd_queue_add "$@" ;; queue-remove) cmd_queue_remove "$@" ;;
  events-user) cmd_events_user ;; status) cmd_status ;; rollback) cmd_rollback ;;
  *) sed -n '2,/^set -eu/p' "$0"; exit 2 ;;
esac
