import { createServer, Socket } from 'net';
import { AddressInfo } from 'net';

/** A minimal mail server, to check what really goes over the wire. */
it('sends a safe email with code, link and invite', async () => {
  let got = '';
  const server = createServer((s: Socket) => {
    let data = false;
    s.write('220 test\r\n');
    s.on('data', (d) => {
      const t = d.toString();
      if (data) {
        got += t;
        if (got.endsWith('\r\n.\r\n')) { data = false; s.write('250 ok\r\n'); }
      } else if (t.startsWith('DATA')) { data = true; s.write('354 go\r\n'); }
      else if (t.startsWith('QUIT')) s.end('221 bye\r\n');
      else { got += t; s.write('250 ok\r\n'); }
    });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  Object.assign(process.env, { MAIL_HOST: '127.0.0.1', MAIL_PORT: String((server.address() as AddressInfo).port), MAIL_FROM_ADDRESS: 'hello@clinicsrx.test' });
  const { MailTransport } = await import('./mail');
  await new MailTransport().send({ to: 'p@patients.test', replyTo: 'help@clinicsrx.test', subject: 'Hello', lines: ['<script>x</script>'], code: '123456', link: { label: 'Open', path: '/portal' }, ics: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR' });
  server.close();
  expect(got).toContain('RCPT TO:<p@patients.test>');
  expect(got).toContain('Reply-To: help@clinicsrx.test');
  expect(got).toContain('123456');
  expect(got).toContain('https://site.test/portal');
  expect(got).toContain('text/calendar');
  expect(got).toContain('&lt;script&gt;');
});
