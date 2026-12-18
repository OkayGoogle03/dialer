/* global document, location */
/*
 * Chat button for a company's website. Add to the page:
 *   <script src="https://YOUR-DIALER-ADDRESS/chat.js" data-company="your-company-id" async></script>
 * It shows a button; pressing it opens the chat window (a page of the dialer, in a frame). It reads nothing from the website except
 * its address (without the part after the question mark) so the agent can see where the visitor is.
 */
(function () {
  var me = document.currentScript;
  var company = me && me.getAttribute('data-company');
  if (!company || !me.src) return;
  var origin = new URL(me.src).origin;
  var page = location.origin + location.pathname;
  var colour = me.getAttribute('data-colour') || '#e98b35';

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
    if (open && !frame.src) frame.src = origin + '/chat-embed?c=' + encodeURIComponent(company) + '&p=' + encodeURIComponent(page);
    frame.style.display = open ? 'block' : 'none';
    button.textContent = open ? 'Close' : 'Chat';
  });

  document.body.appendChild(frame);
  document.body.appendChild(button);
})();
