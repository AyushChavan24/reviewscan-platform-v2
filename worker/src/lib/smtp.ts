/**
 * Minimal SMTP client over Cloudflare TCP sockets (cloudflare:sockets).
 * Supports STARTTLS (587), implicit TLS (465) and plain (tests only),
 * AUTH PLAIN/LOGIN, one recipient, multipart/alternative bodies.
 * Port 25 is blocked by Cloudflare; Gmail's 587/465 are used instead.
 */
import { connect } from 'cloudflare:sockets';

export interface SmtpConfig {
  host: string;
  port: number;
  security: 'starttls' | 'tls' | 'off';
  username: string;
  password: string;
  from: string;
  fromName: string;
  timeoutMs: number;
}

export interface MailMessage {
  to: string;
  replyTo?: string;
  subject: string;
  text: string;
  html: string;
}

export class SmtpError extends Error {
  constructor(public stage: string, public code: number | null, message: string) {
    super(message);
  }
}

const enc = new TextEncoder();

function b64(text: string): string {
  let bin = '';
  for (const b of enc.encode(text)) bin += String.fromCharCode(b);
  return btoa(bin);
}

function wrap76(s: string): string {
  return s.replace(/.{1,76}/g, '$&\r\n');
}

/** RFC 2047 encoded-word for non-ASCII header values. */
export function encodeHeader(value: string): string {
  const clean = value.replace(/[\r\n]+/g, ' ');
  return /^[\x20-\x7e]*$/.test(clean) ? clean : `=?UTF-8?B?${b64(clean)}?=`;
}

function addr(email: string): string {
  if (!/^[^\s<>@]+@[^\s<>@]+$/.test(email)) throw new SmtpError('message', null, 'Invalid address');
  return `<${email}>`;
}

export function buildMime(cfg: SmtpConfig, msg: MailMessage, now = new Date()): string {
  const boundary = `rs-${crypto.randomUUID()}`;
  const domain = cfg.from.split('@')[1] || 'reviewscan.local';
  const headers = [
    `From: ${encodeHeader(cfg.fromName ? `"${cfg.fromName.replace(/"/g, '')}"` : '')} ${addr(cfg.from)}`.trim(),
    `To: ${addr(msg.to)}`,
    ...(msg.replyTo ? [`Reply-To: ${addr(msg.replyTo)}`] : []),
    `Subject: ${encodeHeader(msg.subject)}`,
    `Date: ${now.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${crypto.randomUUID()}@${domain}>`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
  const part = (type: string, body: string) =>
    `--${boundary}\r\nContent-Type: ${type}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${wrap76(b64(body))}`;
  return `${headers.join('\r\n')}\r\n\r\n${part('text/plain', msg.text)}${part('text/html', msg.html)}--${boundary}--\r\n`;
}

class Conn {
  private reader: ReadableStreamDefaultReader<Uint8Array>;
  private writer: WritableStreamDefaultWriter<Uint8Array>;
  private buffer = '';
  private decoder = new TextDecoder();

  constructor(public socket: Socket, private timeoutMs: number) {
    this.reader = socket.readable.getReader();
    this.writer = socket.writable.getWriter();
  }

  release(): void {
    this.reader.releaseLock();
    this.writer.releaseLock();
  }

  private withTimeout<T>(p: Promise<T>, stage: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout>;
    return Promise.race([
      p,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new SmtpError(stage, null, 'Timed out')), this.timeoutMs);
      }),
    ]).finally(() => clearTimeout(timer));
  }

  async read(stage: string): Promise<{ code: number; text: string }> {
    const lines: string[] = [];
    for (;;) {
      let idx: number;
      while ((idx = this.buffer.indexOf('\r\n')) >= 0) {
        const line = this.buffer.slice(0, idx);
        this.buffer = this.buffer.slice(idx + 2);
        lines.push(line);
        if (/^\d{3} /.test(line) || /^\d{3}$/.test(line)) {
          return { code: Number(line.slice(0, 3)), text: lines.join('\n') };
        }
      }
      const { value, done } = await this.withTimeout(this.reader.read(), stage);
      if (done) throw new SmtpError(stage, null, 'Connection closed by server');
      this.buffer += this.decoder.decode(value, { stream: true });
    }
  }

  async send(line: string, stage: string): Promise<void> {
    await this.withTimeout(this.writer.write(enc.encode(line)), stage);
  }

  async command(line: string, expect: number[], stage: string): Promise<{ code: number; text: string }> {
    await this.send(`${line}\r\n`, stage);
    const res = await this.read(stage);
    if (!expect.includes(res.code)) throw new SmtpError(stage, res.code, `Unexpected reply ${res.code}`);
    return res;
  }
}

export async function sendSmtp(cfg: SmtpConfig, msg: MailMessage): Promise<void> {
  const secureTransport = cfg.security === 'tls' ? 'on' : cfg.security === 'starttls' ? 'starttls' : 'off';
  let socket: Socket;
  try {
    socket = connect({ hostname: cfg.host, port: cfg.port }, { secureTransport, allowHalfOpen: false });
  } catch (e) {
    throw new SmtpError('connect', null, (e as Error).message || 'connect failed');
  }
  let conn = new Conn(socket, cfg.timeoutMs);
  try {
    const greeting = await conn.read('connect');
    if (greeting.code !== 220) throw new SmtpError('connect', greeting.code, 'Bad greeting');
    let ehlo = await conn.command('EHLO reviewscan.workers.dev', [250], 'ehlo');
    if (cfg.security === 'starttls') {
      await conn.command('STARTTLS', [220], 'starttls');
      conn.release();
      socket = socket.startTls();
      conn = new Conn(socket, cfg.timeoutMs);
      ehlo = await conn.command('EHLO reviewscan.workers.dev', [250], 'ehlo');
    }
    if (cfg.username) {
      if (/AUTH[ =][^\n]*PLAIN/i.test(ehlo.text) || !/AUTH[ =][^\n]*LOGIN/i.test(ehlo.text)) {
        await conn.command(`AUTH PLAIN ${b64(`\u0000${cfg.username}\u0000${cfg.password}`)}`, [235], 'auth');
      } else {
        await conn.command('AUTH LOGIN', [334], 'auth');
        await conn.command(b64(cfg.username), [334], 'auth');
        await conn.command(b64(cfg.password), [235], 'auth');
      }
    }
    await conn.command(`MAIL FROM:${addr(cfg.from)}`, [250], 'sender');
    await conn.command(`RCPT TO:${addr(msg.to)}`, [250, 251], 'recipient');
    await conn.command('DATA', [354], 'data');
    const body = buildMime(cfg, msg).replace(/(^|\r\n)\./g, '$1..');
    await conn.send(`${body}\r\n.\r\n`, 'data');
    const accepted = await conn.read('data');
    if (accepted.code !== 250) throw new SmtpError('data', accepted.code, `Message not accepted (${accepted.code})`);
    try {
      await conn.command('QUIT', [221], 'quit');
    } catch {
      /* the message is already accepted */
    }
  } finally {
    try {
      await socket.close();
    } catch {
      /* ignore */
    }
  }
}
