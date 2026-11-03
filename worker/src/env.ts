/** Bindings and variables available to the Worker (see wrangler.jsonc). */
export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  AI?: Ai;

  ENVIRONMENT?: string;
  PUBLIC_BASE_URL?: string;

  // Secrets (wrangler secret put …)
  SECRET_KEY?: string;
  SETUP_TOKEN?: string;
  SMTP_PASSWORD?: string;
  RESEND_API_KEY?: string;

  EMAIL_PROVIDER?: string; // none | smtp | resend
  SMTP_HOST?: string;
  SMTP_PORT?: string;
  SMTP_SECURITY?: string; // starttls | tls | off
  SMTP_USERNAME?: string;
  SMTP_FROM?: string;
  SMTP_FROM_NAME?: string;
  EMAIL_FROM?: string;

  PBKDF2_ITERATIONS?: string;
  SESSION_HOURS?: string;
  FEEDBACK_RATE_LIMIT?: string;
  FEEDBACK_WINDOW_MINUTES?: string;
  FEEDBACK_MIN_SECONDS?: string;
  LOGIN_RATE_LIMIT?: string;
  LOGIN_WINDOW_MINUTES?: string;
  NOTIFICATION_MAX_ATTEMPTS?: string;
  NOTIFICATION_INLINE_ATTEMPTS?: string;
  AI_PROVIDER?: string; // workers | mock (mock is for automated tests only)
  AI_MODEL?: string;
  AI_GLOBAL_DAILY_LIMIT?: string;
  AI_IP_HOURLY_LIMIT?: string;
  REVIEW_RETENTION_DAYS?: string;
}

export interface Settings {
  environment: string;
  isProduction: boolean;
  secretKey: string;
  publicBaseUrl: string;
  sessionHours: number;
  pbkdf2Iterations: number;
  feedbackRateLimit: number;
  feedbackWindowMinutes: number;
  feedbackMinSeconds: number;
  loginRateLimit: number;
  loginWindowMinutes: number;
  notificationMaxAttempts: number;
  notificationInlineAttempts: number;
  aiGlobalDailyLimit: number;
  aiIpHourlyLimit: number;
  reviewRetentionDays: number;
  emailProvider: 'none' | 'smtp' | 'resend';
  emailConfigured: boolean;
  problems: string[];
}

const DEV_SECRET = 'development-only-secret-not-for-production-000000';

function int(value: string | undefined, fallback: number, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export function isLocalOrigin(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return ['localhost', '127.0.0.1', '0.0.0.0', '[::1]', '::1'].includes(host) || host.endsWith('.local');
  } catch {
    return true;
  }
}

/** Build settings for one request. `origin` is the request's own origin. */
export function settingsFor(env: Env, origin: string): Settings {
  const environment = (env.ENVIRONMENT || 'production').toLowerCase();
  const isProduction = environment === 'production';
  const secretKey = env.SECRET_KEY || (isProduction ? '' : DEV_SECRET);
  const publicBaseUrl = (env.PUBLIC_BASE_URL || origin).replace(/\/+$/, '');
  const provider = (env.EMAIL_PROVIDER || 'none').toLowerCase();
  const emailProvider = provider === 'smtp' || provider === 'resend' ? provider : 'none';
  const emailConfigured =
    emailProvider === 'smtp'
      ? Boolean(env.SMTP_HOST && env.SMTP_USERNAME && env.SMTP_PASSWORD && env.SMTP_FROM)
      : emailProvider === 'resend'
        ? Boolean(env.RESEND_API_KEY && env.EMAIL_FROM)
        : false;

  const problems: string[] = [];
  if (isProduction) {
    if (!env.SECRET_KEY || env.SECRET_KEY.length < 32) problems.push('SECRET_KEY secret must be a random value of at least 32 characters.');
    if (env.PUBLIC_BASE_URL && !env.PUBLIC_BASE_URL.startsWith('https://')) problems.push('PUBLIC_BASE_URL must start with https://.');
  }
  return {
    environment,
    isProduction,
    secretKey,
    publicBaseUrl,
    sessionHours: int(env.SESSION_HOURS, 12, 1, 24 * 14),
    pbkdf2Iterations: int(env.PBKDF2_ITERATIONS, 100_000, 10_000, 100_000),
    feedbackRateLimit: int(env.FEEDBACK_RATE_LIMIT, 8, 1),
    feedbackWindowMinutes: int(env.FEEDBACK_WINDOW_MINUTES, 60, 1),
    feedbackMinSeconds: int(env.FEEDBACK_MIN_SECONDS, 3, 0),
    loginRateLimit: int(env.LOGIN_RATE_LIMIT, 10, 1),
    loginWindowMinutes: int(env.LOGIN_WINDOW_MINUTES, 15, 1),
    notificationMaxAttempts: int(env.NOTIFICATION_MAX_ATTEMPTS, 6, 1, 20),
    notificationInlineAttempts: int(env.NOTIFICATION_INLINE_ATTEMPTS, 2, 1, 5),
    aiGlobalDailyLimit: int(env.AI_GLOBAL_DAILY_LIMIT, 1000, 1, 100_000),
    aiIpHourlyLimit: int(env.AI_IP_HOURLY_LIMIT, 8, 1, 100),
    reviewRetentionDays: int(env.REVIEW_RETENTION_DAYS, 90, 1, 365),
    emailProvider,
    emailConfigured,
    problems,
  };
}
