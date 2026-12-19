#!/bin/sh
# Regression test of the kit in a scratch folder: nothing outside it is touched, no Asterisk or root is needed.
# Usage: sh ops/pbx-new/test/kit-sandbox.sh   (prints PASS/FAIL lines, exit status 1 if anything failed)
set -u
export MSYS_NO_PATHCONV=1
KIT="$(cd "$(dirname "$0")/.." && pwd)"
if [ -n "${TEMP:-}" ] && command -v cygpath >/dev/null 2>&1; then W="$(cygpath -u "$TEMP")/kit-sandbox"; else W="${TMPDIR:-/tmp}/kit-sandbox"; fi
rm -rf "$W" 2>/dev/null; mkdir -p "$W/etc/keys" "$W/state" "$W/f2b"
: > "$W/etc/keys/pbx.crt"; : > "$W/etc/keys/pbx.key"
printf '[general]\nenabled=yes\nbindaddr=0.0.0.0\n\n[other]\nx=1\n' > "$W/etc/http.conf"
printf '[general]\nrtpstart=12000\n' > "$W/etc/rtp.conf"
printf '[logfiles]\nconsole => notice\n' > "$W/etc/logger.conf"
printf '; p\n' > "$W/etc/pjsip.conf"; printf '[general]\n' > "$W/etc/extensions.conf"; printf '; acl\n' > "$W/etc/acl.conf"
printf '[modules]\nautoload=yes\nnoload => chan_alsa.so\n\n[global]\n' > "$W/etc/modules.conf"; cp "$W/etc/modules.conf" "$W/orig-modules.conf"
cp "$W/etc/http.conf" "$W/orig-http.conf"; cp "$W/etc/rtp.conf" "$W/orig-rtp.conf"; cp "$W/etc/logger.conf" "$W/orig-logger.conf"
cp "$W/etc/pjsip.conf" "$W/orig-pjsip.conf"; cp "$W/etc/extensions.conf" "$W/orig-ext.conf"; cp "$W/etc/acl.conf" "$W/orig-acl.conf"
printf 'DOMAIN=test-pbx.duckdns.org\nEMAIL=me@example.com\nDUCKDNS_TOKEN=abcdefabcdefabcdefab1234\nALLOW_PREFIXES=91,1\nDENY_PREFIXES=1900\nFAIL2BAN_IGNORE="203.0.113.7"\n' > "$W/env"
export ENV_FILE="$W/env" ASTERISK_ETC="$W/etc" PBX_STATE="$W/state" F2B_DIR="$W/f2b"
pass=0; fail=0
check() { if [ "$2" = "0" ]; then echo "PASS  $1"; pass=$((pass+1)); else echo "FAIL  $1"; fail=$((fail+1)); fi; }

DRY_RUN=1 sh $KIT/pbx-setup.sh configure >/dev/null 2>&1; check "configure writes all files" $?
DRY_RUN=1 sh $KIT/pbx-setup.sh configure >/dev/null 2>&1; check "configure is idempotent (second run ok)" $?
[ "$(grep -c '#include http_dialer.conf' "$W/etc/http.conf")" = 1 ]; check "http include appears once" $?
awk '/^\[general\]/{g=1} g&&/#include http_dialer.conf/{inc=NR} /^\[other\]/{o=NR} END{exit !(inc && o && inc<o)}' "$W/etc/http.conf"; check "http include is inside [general], before [other]" $?
awk '/^bindaddr/{b=NR} /#include http_dialer.conf/{i=NR} END{exit !(b<i)}' "$W/etc/http.conf"; check "our include comes AFTER the packaged bindaddr line (ours wins)" $?
awk '/^\[general\]/{g=1} g&&/#include rtp_dialer.conf/{inc=NR} /^rtpstart/{r=NR} END{exit !(inc && r && inc<r)}' "$W/etc/rtp.conf"; check "rtp include comes BEFORE the packaged rtpstart (this module reads the FIRST value)" $?
grep -q 'noload => chan_sip.so' "$W/etc/modules.conf" && awk '/noload => chan_sip.so/{n=NR} /^\[global\]/{g=NR} END{exit !(n && g && n<g)}' "$W/etc/modules.conf"; check "chan_sip is disabled inside [modules] (it would steal the browsers' WebSocket registrations)" $?
grep -q 'REGEX("^(91|1)"' "$W/etc/extensions_dialer.conf"; check "dial plan has the allow-list" $?
grep -qF 'GROUP(agent)=${CHANNEL(endpoint)}' "$W/etc/extensions_dialer.conf" && ! grep -q 'GROUP(agent)=${CALLERID' "$W/etc/extensions_dialer.conf"; check "per-agent call limit counts by the authenticated endpoint name (defence in depth), not the caller ID" $?
grep -q 'REGEX("^(1900)"' "$W/etc/extensions_dialer.conf"; check "dial plan has the deny-list" $?
grep -q 'Hangup(21)' "$W/etc/extensions_dialer.conf" && grep -q 'Hangup(34)' "$W/etc/extensions_dialer.conf"; check "refusals end with cause 21 / 34" $?
DRY_RUN=1 sh $KIT/pbx-setup.sh harden >/dev/null 2>&1; check "harden writes jail + filter + logger include" $?
grep -q '^ignoreip = 127.0.0.1/8 ::1 203.0.113.7' "$W/f2b/jail.d/pbx-asterisk.local"; check "FAIL2BAN_IGNORE reaches the jail" $?
grep -q '^maxretry = 8' "$W/f2b/jail.d/pbx-asterisk.local"; check "jail threshold is 8" $?

unset DRY_RUN
sh $KIT/add-agent.sh 4001 "Asha Verma" >/dev/null 2>&1; check "add agent 4001" $?
sh $KIT/add-agent.sh 4002 "Ravi Kumar" --allow-ip 203.0.113.0/24 >/dev/null 2>&1; check "add agent 4002 with source restriction" $?
grep -q 'acl=acl-4002' "$W/etc/pjsip_agents.conf" && grep -q 'permit=203.0.113.0/24' "$W/etc/acl_agents.conf"; check "ACL generated for 4002" $?
sh $KIT/add-agent.sh 4001 "dup" >/dev/null 2>&1; [ $? -ne 0 ]; check "duplicate extension refused" $?
sh $KIT/add-agent.sh 4003 "bad;name" >/dev/null 2>&1; [ $? -ne 0 ]; check "invalid name refused" $?
for n in 4001 4002; do awk -v n="$n" '$0=="[" n "]"{c++} END{exit !(c==3)}' "$W/etc/pjsip_agents.conf"; check "agent $n has endpoint + auth + aor" $?; done
pw1="$(awk '/^\[4001\]/{s=1} s&&/^password=/{print $0; exit}' "$W/etc/pjsip_agents.conf" | cut -d= -f2)"; pw2="$(awk '/^\[4002\]/{s=1} s&&/^password=/{print $0; exit}' "$W/etc/pjsip_agents.conf" | cut -d= -f2)"
[ -n "$pw1" ] && [ "$pw1" != "$pw2" ] && [ ${#pw1} -ge 20 ]; check "each agent has its own long random password" $?
TRUNK_PASSWORD=sandbox-only sh $KIT/add-trunk.sh --host sip.provider.example --user u1 --inbound-ext 4001 >/dev/null 2>&1; check "add trunk (registration)" $?
sh $KIT/add-trunk.sh --host sip.other.example --user u2 --inbound-ext 4001 </dev/null >/dev/null 2>&1; [ $? -ne 0 ]; check "second trunk refused (documented limit)" $?
sh $KIT/add-agent.sh --remove 4002 >/dev/null 2>&1; check "remove agent 4002" $?
! grep -q 'acl-4002' "$W/etc/acl_agents.conf" "$W/etc/pjsip_agents.conf"; check "agent 4002 and its ACL are gone" $?

export DRY_RUN=1
printf 'n\n' | sh $KIT/pbx-setup.sh rollback >/dev/null 2>&1; check "rollback runs" $?
for f in http rtp logger pjsip; do cmp -s "$W/etc/$f.conf" "$W/orig-$f.conf"; check "rollback restored $f.conf byte-identical" $?; done
cmp -s "$W/etc/modules.conf" "$W/orig-modules.conf"; check "rollback restored modules.conf byte-identical" $?
cmp -s "$W/etc/extensions.conf" "$W/orig-ext.conf"; check "rollback restored extensions.conf byte-identical" $?
cmp -s "$W/etc/acl.conf" "$W/orig-acl.conf"; check "rollback restored acl.conf byte-identical" $?
[ ! -e "$W/f2b/jail.d/pbx-asterisk.local" ]; check "rollback removed the fail2ban jail" $?

# ---- contact-centre.sh (queues, IVR, rating, recording, read-only events user) in its own scratch folder
C="$W/cc"; rm -rf "$C"; mkdir -p "$C/etc" "$C/state" "$C/rec"
printf '; q
' > "$C/etc/queues.conf"; printf '[general]
' > "$C/etc/extensions.conf"; printf '[general]
enabled=no
' > "$C/etc/manager.conf"
cp "$C/etc/queues.conf" "$C/o-q"; cp "$C/etc/extensions.conf" "$C/o-e"; cp "$C/etc/manager.conf" "$C/o-m"
ccrun() { ASTERISK_ETC="$C/etc" PBX_STATE="$C/state" RECORDING_DIR="$C/rec" DRY_RUN=1 sh $KIT/contact-centre.sh "$@"; }
ccrun configure >/dev/null 2>&1; check "contact-centre configure" $?
ccrun configure >/dev/null 2>&1; check "contact-centre configure is idempotent" $?
[ "$(grep -c '#include queues_dialer.conf' "$C/etc/queues.conf")" = 1 ]; check "queues include appears once" $?
grep -q 'MixMonitor' "$C/etc/extensions_contact_centre.conf" && grep -q 'Read(CSAT' "$C/etc/extensions_contact_centre.conf" && grep -q 'Goto(rate-caller,s,1)' "$C/etc/extensions_contact_centre.conf"; check "dial plan records and asks for the rating after the queue" $?
grep -q 'bindaddr = 127.0.0.1' "$C/etc/manager_dialer.conf"; check "manager interface is bound to localhost" $?
ccrun queue-add sales 6001 4001 4002 >/dev/null 2>&1; check "queue-add sales" $?
grep -q 'member => PJSIP/4002' "$C/etc/queues_dialer.conf"; check "members written" $?
ccrun queue-add other 6001 4001 >/dev/null 2>&1; [ $? -ne 0 ]; check "same extension refused" $?
ccrun queue-add 'bad name' 6003 >/dev/null 2>&1; [ $? -ne 0 ]; check "bad queue name refused" $?
ccrun queue-add x 7001 >/dev/null 2>&1; [ $? -ne 0 ]; check "extension outside 6001-6999 refused" $?
ccrun events-user 2>/dev/null | grep -q 'shown once'; check "events user created" $?
grep -q '^write =$' "$C/etc/manager_dialer.conf" && grep -q 'permit = 127.0.0.1' "$C/etc/manager_dialer.conf"; check "events user is read-only and localhost only" $?
ccrun queue-remove sales >/dev/null 2>&1; ! grep -q '^\[sales\]' "$C/etc/queues_dialer.conf"; check "queue-remove" $?
ccrun rollback >/dev/null 2>&1; cmp -s "$C/etc/queues.conf" "$C/o-q" && cmp -s "$C/etc/extensions.conf" "$C/o-e" && cmp -s "$C/etc/manager.conf" "$C/o-m"; check "contact-centre rollback restores all three files" $?
echo "---- $pass passed, $fail failed"
[ "$fail" = 0 ]
