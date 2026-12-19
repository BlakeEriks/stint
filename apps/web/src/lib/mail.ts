/** One email to the account holder. Stint never emails a client. */
export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** The same key is sent at most once, should a send be retried. */
  idempotencyKey: string;
}

const FROM = { name: 'Stint', email: 'reminders@runstint.com' };

/**
 * Sends `mail`: through Resend's HTTP API when `RESEND_API_KEY` is set
 * (production, `docs/deploying.md`), else to Mailpit at `MAILPIT_URL`, which
 * local dev reads sign-in mail in. With neither, or a refused send, it
 * throws, so no reminder is recorded as sent that never went.
 */
export async function sendMail(mail: Mail): Promise<void> {
  const key = process.env.RESEND_API_KEY;
  const mailpit = process.env.MAILPIT_URL;
  if (key) return post('https://api.resend.com/emails', resend(mail, key));
  if (mailpit) return post(`${mailpit}/api/v1/send`, toMailpit(mail));
  throw new Error('No mail service: set RESEND_API_KEY or MAILPIT_URL.');
}

function resend(mail: Mail, key: string): RequestInit {
  return {
    method: 'POST',
    headers: {
      authorization: `Bearer ${key}`,
      'content-type': 'application/json',
      'idempotency-key': mail.idempotencyKey,
    },
    body: JSON.stringify({
      from: `${FROM.name} <${FROM.email}>`,
      to: [mail.to],
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
    }),
  };
}

function toMailpit(mail: Mail): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      From: { Name: FROM.name, Email: FROM.email },
      To: [{ Email: mail.to }],
      Subject: mail.subject,
      Text: mail.text,
      HTML: mail.html,
    }),
  };
}

async function post(url: string, init: RequestInit) {
  const res = await transport()(url, init);
  if (!res.ok)
    throw new Error(
      `Mail to ${url} answered ${res.status}: ${await res.text()}`,
    );
}

/** The route tests answer in memory, as `__TEST_FCM__` does for FCM. */
function transport(): typeof fetch {
  return (
    (globalThis as { __TEST_MAIL__?: typeof fetch }).__TEST_MAIL__ ?? fetch
  );
}
