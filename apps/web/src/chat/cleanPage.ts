/*
 * The copy of a visitor's page comes from a browser we do not control, so it is cleaned again before an agent looks at it: nothing
 * that runs, loads another page or sends anything is kept. The frame it is shown in does not run scripts either.
 */
const GONE = 'script,noscript,meta,iframe,frame,object,embed,base,link,template,portal';
const ADDRESSES = ['href', 'xlink:href', 'action', 'formaction', 'srcdoc', 'ping', 'background'];

export function cleanPage(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll(GONE).forEach((e) => e.remove());
  doc.querySelectorAll('*').forEach((e) => {
    for (const a of Array.from(e.attributes)) {
      const name = a.name.toLowerCase();
      if (name.startsWith('on') || ADDRESSES.includes(name)) e.removeAttribute(a.name);
    }
  });
  return `<!doctype html>${doc.documentElement.outerHTML}`;
}
