/* global document, location */
/*
 * Chat button for a company's website. Add to the page:
 *   <script src="https://YOUR-DIALER-ADDRESS/chat.js" data-company="your-company-id" async></script>
 * It shows a button; pressing it opens the chat window (a page of the dialer, in a frame). It passes the agent: the page address (without
 * the part after the question mark), the page title, the address of the page the visitor came from (also without the question mark), the
 * browser language, and the values of any data-context-* attributes on the script tag, for example data-context-plan="gold".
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
    button.textContent = open ? 'Close' : 'Chat';
    tell();
  });

  // the chat window is told whether it is on screen, and tells back how many messages arrived while it was not
  function tell() { if (frame.contentWindow) frame.contentWindow.postMessage({ type: 'dialer-chat:shown', shown: frame.style.display !== 'none' }, origin); }
  frame.addEventListener('load', tell);
  window.addEventListener('message', function (e) {
    if (e.origin !== origin || e.source !== frame.contentWindow || !e.data || e.data.type !== 'dialer-chat:unread') return;
    var n = Number(e.data.count) || 0;
    if (frame.style.display === 'none') button.textContent = n > 0 ? 'Chat (' + n + ')' : 'Chat';
  });

  document.body.appendChild(frame);
  document.body.appendChild(button);
})();
