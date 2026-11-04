import type { Context } from 'hono';
import type { Env, Settings } from './env';

export interface Business {
  id: number;
  slug: string;
  name: string;
  industry: string;
  business_type: string;
  location: string;
  website: string;
  google_review_url: string;
  owner_email: string;
  logo_url: string;
  accent: string;
  welcome_message: string;
  active: number;
  created_at: string;
  updated_at: string;
  monthly_ai_allowance: number;
  archived_at: string | null;
}

export interface User {
  id: number;
  email: string;
  name: string;
  password_hash: string;
  role: 'admin' | 'owner';
  active: number;
  last_login_at: string | null;
  created_at: string;
}

export interface Feedback {
  id: number;
  business_id: number;
  rating: number;
  message: string;
  name: string;
  email: string;
  phone: string;
  topics: string;
  ip_hash: string;
  read_at: string | null;
  email_status: 'pending' | 'sending' | 'sent' | 'failed';
  email_attempts: number;
  email_error: string;
  email_error_permanent: number;
  email_claimed_at: string | null;
  email_last_attempt_at: string | null;
  email_sent_at: string | null;
  created_at: string;
  business_name?: string;
  business_accent?: string;
}

export interface AuditEntry {
  id: number;
  actor_email: string;
  action: string;
  target_type: string;
  target_id: number | null;
  detail: string;
  created_at: string;
}

export interface Auth {
  user: User;
  sessionId: number;
  csrf: string;
  isAdmin: boolean;
  businessIds: number[];
}

export type AppEnv = {
  Bindings: Env;
  Variables: { settings: Settings; nonce: string; auth: Auth | null; sidebarCollapsed: boolean };
};

export type Ctx = Context<AppEnv>;

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export class LoginRequired extends Error {
  constructor(public next: string) {
    super('Sign in required');
  }
}
