/* global document, location */
/*
 * Chat button for a company's website. Add to the page:
 *   <script src="https://YOUR-DIALER-ADDRESS/chat.js" data-company="your-company-id" async></script>
 * It shows a button; pressing it opens the chat window (a page of the dialer, in a frame). It passes the agent: the page address (without
 * the part after the question mark), the page title, the address of the page the visitor came from (also without the question mark), the
 * browser language, and the values of any data-context-* attributes on the script tag, for example data-context-plan="gold".
 *
 * Co-browsing: only after the visitor agrees in the chat window, a copy of the page is passed to that window every few seconds, so the
 * agent can look at it. What is typed in boxes is never copied. Put data-dialer-hide on anything else the agent must not see.
 */
(function () {
  var me = document.currentScript;
  var company = me && me.getAttribute('data-company');
  if (!company || !me.src) return;
  var origin = new URL(me.src).origin;
  var page = location.origin + location.pathname;
  var colour = me.getAttribute('data-colour') || '#e98b35';
  var plain = function (u) { try { var x = new URL(u); return x.origin + x.pathname; } catch { return ''; } };
  var context = {};
  Array.prototype.forEach.call(me.attributes, function (a) { if (a.name.indexOf('data-context-') === 0) context[a.name.slice(13)] = a.value; });

  var button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('aria-label', 'Chat with us');
  button.textContent = 'Chat';
  button.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:2147483000;border:0;border-radius:999px;padding:14px 22px;font:600 15px system-ui,sans-serif;color:#fff;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.25);background:' + colour;

  var frame = document.createElement('iframe');
  frame.title = 'Chat';
  frame.style.cssText = 'position:fixed;right:20px;bottom:76px;z-index:2147483000;width:360px;max-width:calc(100vw - 24px);height:520px;max-height:calc(100vh - 100px);border:1px solid rgba(0,0,0,.15);border-radius:12px;box-shadow:0 8px 30px rgba(0,0,0,.3);background:#fff;display:none';

  button.addEventListener('click', function () {
    var open = frame.style.display === 'none';
    if (open && !frame.src) frame.src = origin + '/chat-embed?c=' + encodeURIComponent(company) + '&p=' + encodeURIComponent(page)
      + '&t=' + encodeURIComponent((document.title || '').slice(0, 200)) + '&r=' + encodeURIComponent(document.referrer ? plain(document.referrer) : '')
      + '&l=' + encodeURIComponent((navigator.language || '').slice(0, 20)) + (Object.keys(context).length ? '&x=' + encodeURIComponent(JSON.stringify(context)) : '');
    frame.style.display = open ? 'block' : 'none';
    if (open) unread = 0;
    label();
    tell();
  });

  // ---- co-browsing: a copy of this page, made only while the chat window asks for it
  var sharing = null, sent = '', KEEP = 'dialer-cobrowse';
  var remember = function (on) { try { if (on) sessionStorage.setItem(KEEP, '1'); else sessionStorage.removeItem(KEEP); } catch { /* sharing then stops with the page */ } };
  var absolute = function (u, base) { try { return new URL(u, base).href; } catch { return ''; } };

  function styles() {
    var out = '';
    Array.prototype.forEach.call(document.styleSheets, function (sheet) {
      var rules;
      try { rules = sheet.cssRules; } catch { return; } // a style sheet from another site cannot be read
      var base = sheet.href || location.href;
      Array.prototype.forEach.call(rules, function (r) {
        out += r.cssText.replace(/url\((['"]?)(?!data:)([^'")]+)\1\)/g, function (m, q, u) { return 'url("' + absolute(u, base) + '")'; }) + '\n';
      });
    });
    return out;
  }

  function copy() {
    var live = document.body.querySelectorAll('*');
    var body = document.body.cloneNode(true);
    var twin = body.querySelectorAll('*');
    var drop = [];
    for (var i = 0; i < twin.length; i++) {
      var from = live[i], to = twin[i], tag = to.tagName;
      if (from === frame || from === button || /^(SCRIPT|NOSCRIPT|IFRAME|OBJECT|EMBED|TEMPLATE|STYLE|LINK)$/.test(tag)) { drop.push(to); continue; }
      Array.prototype.slice.call(to.attributes).forEach(function (a) { if (/^on/i.test(a.name) || /^(href|action|formaction|srcset|srcdoc)$/i.test(a.name)) to.removeAttribute(a.name); });
      if (from.hasAttribute('data-dialer-hide')) {
        var box = from.getBoundingClientRect();
        to.textContent = '';
        to.removeAttribute('src');
        to.setAttribute('style', 'display:inline-block;background:#999;width:' + Math.round(box.width) + 'px;height:' + Math.round(box.height) + 'px');
        continue;
      }
      // what a person typed or picked stays with them: only that something is there is shown
      if (tag === 'INPUT' && !/^(button|submit|reset|image)$/i.test(from.type)) { to.removeAttribute('checked'); if (from.value && !/^(checkbox|radio)$/i.test(from.type)) to.setAttribute('value', '\u2022\u2022\u2022\u2022'); else to.removeAttribute('value'); }
      else if (tag === 'TEXTAREA') to.textContent = from.value ? '\u2022\u2022\u2022\u2022' : '';
      else if (tag === 'SELECT') to.innerHTML = '<option>\u2022\u2022\u2022\u2022</option>';
      else if (from.isContentEditable) to.textContent = '\u2022\u2022\u2022\u2022';
      else if (tag === 'IMG' && from.getAttribute('src')) to.setAttribute('src', absolute(from.currentSrc || from.getAttribute('src'), location.href));
    }
    drop.forEach(function (e) { if (e.parentNode) e.parentNode.removeChild(e); });
    var root = document.documentElement;
    var cls = function (e) { return (e.getAttribute('class') || '').replace(/["<>&]/g, ''); };
    return '<html class="' + cls(root) + '"><head><style>' + styles().replace(/<\//g, '<\\/') + '</style></head>' + body.outerHTML + '</html>';
  }

  function send() {
    var msg = { type: 'dialer-chat:page', page: copy(), url: page, width: window.innerWidth, height: window.innerHeight, x: Math.round(window.scrollX), y: Math.round(window.scrollY) };
    var mark = msg.page.length + ':' + msg.width + ':' + msg.height + ':' + msg.x + ':' + msg.y + ':' + msg.page;
    if (mark === sent || !frame.contentWindow) return;
    sent = mark;
    frame.contentWindow.postMessage(msg, origin);
  }
  function share(on) {
    remember(on);
    if (on && !sharing) { sent = ''; sharing = setInterval(send, 3000); send(); }
    if (!on && sharing) { clearInterval(sharing); sharing = null; }
    label();
  }
  var unread = 0;
  function label() {
    if (frame.style.display !== 'none') button.textContent = 'Close';
    else button.textContent = (unread > 0 ? 'Chat (' + unread + ')' : 'Chat') + (sharing ? ' \u2022 sharing' : '');
  }

  // the chat window is told whether it is on screen, and tells back how many messages arrived while it was not
  function tell() { if (frame.contentWindow) frame.contentWindow.postMessage({ type: 'dialer-chat:shown', shown: frame.style.display !== 'none' }, origin); }
  frame.addEventListener('load', tell);
  window.addEventListener('message', function (e) {
    if (e.origin !== origin || e.source !== frame.contentWindow || !e.data) return;
    if (e.data.type === 'dialer-chat:share') share(!!e.data.on);
    if (e.data.type !== 'dialer-chat:unread') return;
    unread = Number(e.data.count) || 0;
    label();
  });

  document.body.appendChild(frame);
  document.body.appendChild(button);
  // sharing goes on to the next page of the same website: the chat window opens again there, with its Stop button in view
  try { if (sessionStorage.getItem(KEEP)) button.click(); } catch { /* nothing kept */ }
})();
