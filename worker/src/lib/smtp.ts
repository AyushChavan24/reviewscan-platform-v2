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

/** Stages are deliberately safe to persist in D1 or show in the owner UI. */
export type SmtpStage = 'DNS_CONNECT' | 'SMTP_GREETING' | 'TLS_NEGOTIATION' | 'SMTP_AUTH' | 'MAIL_FROM' | 'RCPT_TO' | 'DATA' | 'SERVER_ACCEPTANCE';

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

function addr(email: string, stage: SmtpStage = 'MAIL_FROM'): string {
  // SMTP_FROM is an envelope address, not a display address such as
  // "ReviewScan <alerts@example.com>". Display names belong in SMTP_FROM_NAME.
  if (!/^[^\s<>@]+@[^\s<>@]+$/.test(email)) throw new SmtpError(stage, null, 'Invalid envelope address');
  return `<${email}>`;
}

export function buildMime(cfg: SmtpConfig, msg: MailMessage, now = new Date()): string {
  const boundary = `rs-${crypto.randomUUID()}`;
  const domain = cfg.from.split('@')[1] || 'reviewscan.local';
  const headers = [
    `From: ${encodeHeader(cfg.fromName ? `"${cfg.fromName.replace(/"/g, '')}"` : '')} ${addr(cfg.from)}`.trim(),
    `To: ${addr(msg.to, 'RCPT_TO')}`,
    ...(msg.replyTo ? [`Reply-To: ${addr(msg.replyTo, 'DATA')}`] : []),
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

  async read(stage: SmtpStage): Promise<{ code: number; text: string }> {
    const lines: string[] = [];
    let replyCode: string | null = null;
    for (;;) {
      let idx: number;
      while ((idx = this.buffer.indexOf('\r\n')) >= 0) {
        const line = this.buffer.slice(0, idx);
        this.buffer = this.buffer.slice(idx + 2);
        lines.push(line);
        const match = /^(\d{3})([ -])/.exec(line);
        if (!match) throw new SmtpError(stage, null, 'Malformed SMTP reply');
        replyCode ??= match[1];
        if (match[1] !== replyCode) throw new SmtpError(stage, Number(match[1]), 'Inconsistent SMTP multiline reply');
        if (match[2] === ' ') {
          return { code: Number(line.slice(0, 3)), text: lines.join('\n') };
        }
      }
      const { value, done } = await this.withTimeout(this.reader.read(), stage);
      if (done) throw new SmtpError(stage, null, 'Connection closed by server');
      this.buffer += this.decoder.decode(value, { stream: true });
    }
  }

  async send(line: string, stage: SmtpStage): Promise<void> {
    await this.withTimeout(this.writer.write(enc.encode(line)), stage);
  }

  async command(line: string, expect: number[], stage: SmtpStage): Promise<{ code: number; text: string }> {
    await this.send(`${line}\r\n`, stage);
    const res = await this.read(stage);
    if (!expect.includes(res.code)) throw new SmtpError(stage, res.code, `Unexpected reply ${res.code}`);
    return res;
  }
}

export async function sendSmtp(cfg: SmtpConfig, msg: MailMessage): Promise<void> {
  // Validate local inputs before opening a socket. This prevents a malformed
  // SMTP_FROM from masquerading as a Gmail connectivity problem.
  addr(cfg.from, 'MAIL_FROM');
  addr(msg.to, 'RCPT_TO');
  if (msg.replyTo) addr(msg.replyTo, 'DATA');
  const secureTransport = cfg.security === 'tls' ? 'on' : cfg.security === 'starttls' ? 'starttls' : 'off';
  let socket: Socket;
  try {
    socket = connect({ hostname: cfg.host, port: cfg.port }, { secureTransport, allowHalfOpen: false });
  } catch (e) {
    throw new SmtpError('DNS_CONNECT', null, (e as Error).message || 'connect failed');
  }
  let conn = new Conn(socket, cfg.timeoutMs);
  try {
    // With implicit TLS the first read is also the TLS handshake boundary.
    const initialStage: SmtpStage = cfg.security === 'tls' ? 'TLS_NEGOTIATION' : 'SMTP_GREETING';
    const greeting = await conn.read(initialStage);
    if (greeting.code !== 220) throw new SmtpError(initialStage, greeting.code, 'Bad greeting');
    let ehlo = await conn.command('EHLO reviewscan.workers.dev', [250], initialStage);
    if (cfg.security === 'starttls') {
      await conn.command('STARTTLS', [220], 'TLS_NEGOTIATION');
      conn.release();
      try {
        socket = socket.startTls();
      } catch (e) {
        throw new SmtpError('TLS_NEGOTIATION', null, (e as Error).message || 'TLS upgrade failed');
      }
      conn = new Conn(socket, cfg.timeoutMs);
      ehlo = await conn.command('EHLO reviewscan.workers.dev', [250], 'TLS_NEGOTIATION');
    }
    if (cfg.username) {
      if (/AUTH[ =][^\n]*PLAIN/i.test(ehlo.text) || !/AUTH[ =][^\n]*LOGIN/i.test(ehlo.text)) {
        await conn.command(`AUTH PLAIN ${b64(`\u0000${cfg.username}\u0000${cfg.password}`)}`, [235], 'SMTP_AUTH');
      } else {
        await conn.command('AUTH LOGIN', [334], 'SMTP_AUTH');
        await conn.command(b64(cfg.username), [334], 'SMTP_AUTH');
        await conn.command(b64(cfg.password), [235], 'SMTP_AUTH');
      }
    }
    await conn.command(`MAIL FROM:${addr(cfg.from, 'MAIL_FROM')}`, [250], 'MAIL_FROM');
    await conn.command(`RCPT TO:${addr(msg.to, 'RCPT_TO')}`, [250, 251], 'RCPT_TO');
    await conn.command('DATA', [354], 'DATA');
    const body = buildMime(cfg, msg).replace(/(^|\r\n)\./g, '$1..');
    await conn.send(`${body}\r\n.\r\n`, 'SERVER_ACCEPTANCE');
    const accepted = await conn.read('SERVER_ACCEPTANCE');
    if (accepted.code !== 250) throw new SmtpError('SERVER_ACCEPTANCE', accepted.code, `Message not accepted (${accepted.code})`);
    try {
      await conn.command('QUIT', [221], 'SERVER_ACCEPTANCE');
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
