import net from 'node:net';
import type { AddressInfo } from 'node:net';

/** A stand-in mail server: just enough SMTP to accept messages and keep them. */
export async function startSmtp() {
  const mails: string[] = [];
  const server = net.createServer((s) => {
    let data = false;
    let message = '';
    s.write('220 test\r\n');
    s.on('data', (chunk) => {
      const text = chunk.toString();
      if (data) {
        message += text;
        if (message.endsWith('\r\n.\r\n')) { mails.push(message); message = ''; data = false; s.write('250 ok\r\n'); }
        return;
      }
      for (const line of text.split('\r\n').filter(Boolean)) {
        if (/^DATA/i.test(line)) { data = true; s.write('354 go\r\n'); }
        else if (/^QUIT/i.test(line)) s.end('221 bye\r\n');
        else s.write('250 ok\r\n');
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { mails, url: `smtp://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => new Promise<void>((r) => server.close(() => r())) };
}
