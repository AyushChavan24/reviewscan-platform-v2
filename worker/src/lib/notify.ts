/**
 * Owner email notifications.
 *
 * - Feedback is committed before any delivery attempt; email never blocks the customer.
 * - A row is claimed atomically (pending/failed -> sending) so concurrent retries can't double-send.
 * - Transient failures (network, timeouts, 4xx, 429/5xx from an API) are retried a little inline
 *   and later by the cron sweeper, up to NOTIFICATION_MAX_ATTEMPTS.
 * - Permanent failures (bad credentials, rejected addresses) are not retried automatically.
 * - "sent" is recorded only after the provider confirms acceptance.
 * - Logs contain only the feedback id and a sanitized reason.
 */
import type { Env, Settings } from '../env';
import { settingsFor } from '../env';
import type { Business, Feedback } from '../types';
import { all, first, nowIso, run } from './db';
import { escapeHtml } from './html';
import { type MailMessage, SmtpError, sendSmtp } from './smtp';

const STALE_CLAIM_MINUTES = 10;

export interface DeliveryError {
  message: string;
  permanent: boolean;
}

export class ProviderError extends Error {
  constructor(public detail: DeliveryError) {
    super(detail.message);
  }
}

export function classifySmtp(e: unknown): DeliveryError {
  if (e instanceof SmtpError) {
    const code = e.code;
    const stage = e.stage;
    const suffix = code ? ` (SMTP ${code})` : '';
    if (stage === 'SMTP_AUTH' || code === 534 || code === 535) {
      return { message: `SMTP sign-in was rejected${code ? ` (status ${code})` : ''}. Check SMTP_USERNAME and the app password.`, permanent: true };
    }
    if (stage === 'RCPT_TO' && code && code >= 500) return { message: `SMTP RCPT_TO rejected the owner email${suffix}.`, permanent: true };
    if (stage === 'MAIL_FROM' && code && code >= 500) return { message: `SMTP MAIL_FROM rejected SMTP_FROM${suffix}.`, permanent: true };
    if (code && code >= 500) return { message: `The mail server rejected the message (status ${code}).`, permanent: true };
    if (code && code >= 400) return { message: `The mail server is temporarily unavailable (status ${code}).`, permanent: false };
    if (e.message === 'Timed out') return { message: `SMTP ${stage} timed out${suffix}.`, permanent: false };
    return { message: `SMTP ${stage} failed${suffix}.`, permanent: false };
  }
  const text = String((e as Error)?.message || e);
  if (/port 25|prohibited|not allowed/i.test(text)) return { message: 'This host does not allow outbound connections to that mail port.', permanent: true };
  return { message: 'Could not reach the mail server.', permanent: false };
}

async function sendResend(env: Env, msg: MailMessage): Promise<void> {
  let res: Response;
  try {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.EMAIL_FROM, to: [msg.to], subject: msg.subject, html: msg.html, text: msg.text, ...(msg.replyTo ? { reply_to: msg.replyTo } : {}) }),
    });
  } catch {
    throw new ProviderError({ message: 'Could not reach the email API.', permanent: false });
  }
  if (res.ok) return;
  const permanent = res.status !== 429 && res.status < 500;
  throw new ProviderError({ message: `The email API refused the message (HTTP ${res.status}).`, permanent });
}

export async function sendEmail(env: Env, s: Settings, msg: MailMessage): Promise<void> {
  if (s.emailProvider === 'resend') return sendResend(env, msg);
  try {
    await sendSmtp(
      {
        host: env.SMTP_HOST || '',
        port: Number(env.SMTP_PORT || 587),
        security: (['tls', 'off', 'starttls'].includes(env.SMTP_SECURITY || '') ? env.SMTP_SECURITY : 'starttls') as 'starttls' | 'tls' | 'off',
        username: env.SMTP_USERNAME || '',
        password: env.SMTP_PASSWORD || '',
        from: env.SMTP_FROM || '',
        fromName: env.SMTP_FROM_NAME || 'ReviewScan',
        timeoutMs: 10_000,
      },
      msg,
    );
  } catch (e) {
    throw new ProviderError(classifySmtp(e));
  }
}

// ---------------------------------------------------------------- message

export function formatUtc(ts: string): string {
  const d = new Date(`${ts.replace(' ', 'T')}Z`);
  return `${d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })} UTC`;
}

export function buildMessage(b: Business, f: Feedback, baseUrl: string): MailMessage {
  const stars = '★'.repeat(f.rating) + '☆'.repeat(5 - f.rating);
  const when = formatUtc(f.created_at);
  const link = `${baseUrl}/app/feedback/${f.id}`;
  const e = escapeHtml;
  const accent = /^#[0-9a-fA-F]{6}$/.test(b.accent) ? b.accent : '#5036F5';
  const topics = f.topics ? f.topics.split(',').filter(Boolean).join(', ') : '';
  const row = (label: string, value: string) =>
    `<tr><td style="padding:6px 0;color:#6B6D84;width:120px;vertical-align:top">${label}</td><td style="padding:6px 0;color:#17152D">${value}</td></tr>`;
  const html = `<!doctype html><html lang="en"><body style="margin:0;background:#F7F8FC;font-family:Inter,Segoe UI,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border:1px solid #E7E8F0;border-radius:16px;overflow:hidden">
<tr><td style="height:6px;background:${accent};font-size:0;line-height:0">&nbsp;</td></tr>
<tr><td style="padding:28px 28px 4px"><p style="margin:0 0 6px;font-size:13px;color:#6B6D84">Private feedback for</p><h1 style="margin:0;font-size:22px;color:#17152D">${e(b.name)}</h1></td></tr>
<tr><td style="padding:14px 28px 0"><p style="margin:0;font-size:22px;letter-spacing:2px;color:#F5B92E">${stars}</p><p style="margin:4px 0 0;font-size:13px;color:#6B6D84">${f.rating} out of 5 · ${e(when)}</p></td></tr>
<tr><td style="padding:18px 28px 0"><div style="background:#F7F8FC;border:1px solid #E7E8F0;border-radius:12px;padding:16px 18px;font-size:15px;line-height:1.6;color:#17152D;white-space:pre-wrap">${e(f.message)}</div></td></tr>
<tr><td style="padding:16px 28px 0"><table role="presentation" width="100%" style="font-size:14px">
${row('Customer', e(f.name || 'Not provided'))}${row('Email', f.email ? `<a href="mailto:${e(f.email)}" style="color:#5036F5">${e(f.email)}</a>` : 'Not provided')}${row('Phone', e(f.phone || 'Not provided'))}${topics ? row('About', e(topics)) : ''}
</table></td></tr>
<tr><td style="padding:22px 28px 28px"><a href="${e(link)}" style="display:inline-block;background:#5036F5;color:#fff;text-decoration:none;font-weight:600;font-size:14px;padding:11px 18px;border-radius:10px">Open in ReviewScan</a>
<p style="margin:16px 0 0;font-size:12px;line-height:1.5;color:#6B6D84">Sent privately through your ReviewScan page. It was not published on Google.${f.email ? ' Replying to this email reaches the customer.' : ''}</p></td></tr>
</table></td></tr></table></body></html>`;
  const text = [
    `Private feedback for ${b.name}`,
    '',
    `Rating: ${f.rating}/5 (${stars})`,
    `Submitted: ${when}`,
    `Customer: ${f.name || 'Not provided'}`,
    `Email: ${f.email || 'Not provided'}`,
    `Phone: ${f.phone || 'Not provided'}`,
    ...(topics ? [`About: ${topics}`] : []),
    '',
    'Feedback:',
    f.message,
    '',
    `Open in ReviewScan: ${link}`,
    '',
    'Sent privately through your ReviewScan page. It was not published on Google.',
  ].join('\n');
  return {
    to: b.owner_email,
    replyTo: f.email || undefined,
    subject: `New private feedback (${f.rating}/5) for ${b.name}`.replace(/[\r\n]+/g, ' '),
    html,
    text,
  };
}

// ---------------------------------------------------------------- delivery

async function claim(db: D1Database, id: number, s: Settings, manual: boolean): Promise<boolean> {
  const stale = nowIso(-STALE_CLAIM_MINUTES * 60_000);
  const extra = manual ? '' : ' AND email_error_permanent = 0 AND email_attempts < ?';
  const params: unknown[] = [nowIso(), id, stale];
  if (!manual) params.push(s.notificationMaxAttempts);
  const res = await run(
    db,
    `UPDATE feedback SET email_status = 'sending', email_claimed_at = ?
     WHERE id = ? AND (email_status IN ('pending', 'failed') OR (email_status = 'sending' AND email_claimed_at < ?))${extra}`,
    ...params,
  );
  return (res.meta?.changes ?? 0) === 1;
}

export type DeliveryResult = 'sent' | 'failed' | 'pending' | null;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Try to email the owner about one feedback row. Returns null when another worker owns it. */
export async function deliverNotification(env: Env, id: number, opts: { manual?: boolean; baseUrl?: string } = {}): Promise<DeliveryResult> {
  const s = settingsFor(env, opts.baseUrl || env.PUBLIC_BASE_URL || '');
  const db = env.DB;
  if (!(await claim(db, id, s, Boolean(opts.manual)))) return null;
  const f = await first<Feedback>(db, 'SELECT * FROM feedback WHERE id = ?', id);
  const b = f ? await first<Business>(db, 'SELECT * FROM businesses WHERE id = ?', f.business_id) : null;

  const finish = async (status: 'sent' | 'failed' | 'pending', error = '', permanent = false) => {
    await run(db,
      `UPDATE feedback SET email_status = ?, email_error = ?, email_error_permanent = ?, email_claimed_at = NULL,
       email_sent_at = CASE WHEN ? = 'sent' THEN ? ELSE email_sent_at END WHERE id = ?`,
      status, error.slice(0, 200), permanent ? 1 : 0, status, nowIso(), id);
    return status;
  };

  if (!f || !b) return finish('failed', 'The business for this feedback no longer exists.', true);
  if (!s.emailConfigured) return finish('pending', 'Email delivery is not configured on this server yet.');
  if (!b.owner_email) return finish('pending', 'This business has no owner notification email.');

  const msg = buildMessage(b, f, s.publicBaseUrl);
  let last: DeliveryError | null = null;
  let attempts = f.email_attempts;
  for (let i = 0; i < s.notificationInlineAttempts; i++) {
    if (!opts.manual && attempts >= s.notificationMaxAttempts) break;
    attempts += 1;
    await run(db, 'UPDATE feedback SET email_attempts = ?, email_last_attempt_at = ? WHERE id = ?', attempts, nowIso(), id);
    try {
      await sendEmail(env, s, msg);
      console.log(JSON.stringify({ event: 'notification_sent', feedback: id }));
      return finish('sent');
    } catch (e) {
      last = e instanceof ProviderError ? e.detail : { message: 'Unexpected email error.', permanent: false };
      console.warn(JSON.stringify({ event: 'notification_failed', feedback: id, attempt: attempts, reason: last.message }));
      if (last.permanent) break;
      if (i + 1 < s.notificationInlineAttempts) await sleep(1000 * (i + 1));
    }
  }
  last ??= { message: 'Automatic retry limit reached.', permanent: false };
  return finish('failed', last.message, last.permanent);
}

/** Cron sweeper: retry transient failures, recover abandoned claims. */
export async function sweepNotifications(env: Env, limit = 10): Promise<number> {
  const s = settingsFor(env, env.PUBLIC_BASE_URL || '');
  if (!s.emailConfigured) return 0;
  const stale = nowIso(-STALE_CLAIM_MINUTES * 60_000);
  const rows = await all<{ id: number }>(
    env.DB,
    `SELECT id FROM feedback
     WHERE created_at > ? AND (
       (email_status IN ('pending', 'failed') AND email_error_permanent = 0 AND email_attempts < ?)
       OR (email_status = 'sending' AND email_claimed_at < ?))
     ORDER BY created_at LIMIT ?`,
    nowIso(-7 * 86400_000), s.notificationMaxAttempts, stale, limit,
  );
  for (const r of rows) await deliverNotification(env, r.id);
  return rows.length;
}
