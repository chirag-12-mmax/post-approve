import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";

export interface Env {
  DB: D1Database;
  OAUTH_KV: KVNamespace;
  // Pictures and videos: R2 when it is switched on, otherwise KV. See src/store.ts.
  MEDIA?: R2Bucket;
  MEDIA_KV: KVNamespace;
  OAUTH_PROVIDER: OAuthHelpers;
  // Cloudflare's own AI, for the built-in writer. `npm run setup` adds it.
  AI?: Ai;
  AI_MODEL: string;
  // "everyone", or the email addresses that may sign in, separated by commas.
  WHO_CAN_JOIN: string;
  APP_URL: string;
  APP_NAME: string;
  OPERATOR: string;
  SUPPORT_EMAIL: string;
  NETWORKS: string;
  META_VERSION: string;
  LINKEDIN_VERSION: string;
  TOKEN_KEY: string;
  GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string;
  FACEBOOK_CLIENT_ID?: string; FACEBOOK_CLIENT_SECRET?: string;
  INSTAGRAM_CLIENT_ID?: string; INSTAGRAM_CLIENT_SECRET?: string; INSTAGRAM_CONFIG_ID?: string;
  THREADS_CLIENT_ID?: string; THREADS_CLIENT_SECRET?: string;
  LINKEDIN_CLIENT_ID?: string; LINKEDIN_CLIENT_SECRET?: string;
  DEV_LOGIN?: string;
}

export interface User { id: string; google_sub: string; email: string; name: string; plan: string; created_at: number; about: string; language: string; tags: string }
export interface Account {
  id: string; user_id: string; network: NetworkId; remote_id: string; owner_id: string; name: string;
  token: string; refresh_token: string | null; token_expires_at: number | null; status: "connected" | "reconnect"; created_at: number;
}
export interface Media { id: string; user_id: string; kind: "image" | "video"; mime: string; size: number; key: string; created_at: number }
export interface Post { id: string; user_id: string; title: string; link: string; created_via: string; created_at: number }
export type TargetStatus = "draft" | "approved" | "publishing" | "published" | "failed" | "unknown" | "rejected";
export interface Target {
  id: string; post_id: string; user_id: string; account_id: string | null; network: NetworkId; account_name: string;
  title: string; text: string; media_id: string | null; status: TargetStatus; version: number; approved_at: number | null;
  run_at: number | null; lease_until: number | null; attempts: number; step: string; remote_id: string; url: string; error: string; updated_at: number;
}
export type NetworkId = "facebook" | "instagram" | "threads" | "youtube" | "linkedin";

// Change these numbers to match what you sell. Moving a user: UPDATE users SET plan='pro' WHERE email=...
export const PLANS: Record<string, { name: string; accounts: number; postsPerMonth: number; writesPerDay: number }> = {
  free: { name: "Free", accounts: 5, postsPerMonth: 30, writesPerDay: 10 },
  pro: { name: "Pro", accounts: 50, postsPerMonth: 1000, writesPerDay: 100 },
};
export const planOf = (u: User) => PLANS[u.plan] ?? PLANS.free!;
