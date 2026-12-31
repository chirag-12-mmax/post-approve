import type { Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { Env, User } from "./env";
import { now, randomToken, sha256, UserError } from "./lib/util";

export type App = { Bindings: Env; Variables: { user: User; csrf: string } };
const COOKIE = "__Host-session", DAYS = 30;

export async function startSession(c: Context<App>, userId: string) {
  const token = randomToken();
  await c.env.DB.prepare("INSERT INTO sessions(id_hash,user_id,csrf,expires_at) VALUES(?,?,?,?)").bind(await sha256(token), userId, randomToken(), now() + DAYS * 86400_000).run();
  setCookie(c, COOKIE, token, { path: "/", secure: true, httpOnly: true, sameSite: "Lax", maxAge: DAYS * 86400 });
}
export async function readSession(c: Context<App>): Promise<{ user: User; csrf: string } | null> {
  const token = getCookie(c, COOKIE);
  if (!token) return null;
  const row = await c.env.DB.prepare("SELECT u.*, s.csrf FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id_hash=? AND s.expires_at>?").bind(await sha256(token), now()).first<User & { csrf: string }>();
  if (!row) return null;
  const { csrf, ...user } = row;
  return { user, csrf };
}
export async function endSession(c: Context<App>) {
  const token = getCookie(c, COOKIE);
  if (token) await c.env.DB.prepare("DELETE FROM sessions WHERE id_hash=?").bind(await sha256(token)).run();
  deleteCookie(c, COOKIE, { path: "/", secure: true });
}
// Every form carries the session's token, and the browser must say the request came from this site.
export function checkCsrf(c: Context<App>, value: unknown) {
  if (c.req.header("origin") !== new URL(c.env.APP_URL).origin || typeof value !== "string" || value !== c.get("csrf")) throw new UserError("This page is out of date. Go back, reload it and try again.", 403);
}
// Only paths inside this app, so a crafted link cannot send people elsewhere after sign-in.
export function safeNext(next: string | undefined) {
  if (!next || !/^\/(?![\/\\])/.test(next) || /[\x00-\x1f]/.test(next)) return "/dashboard";
  return next.slice(0, 4000);
}

// ---- One-time state for a trip to another site and back ----
export async function createState(env: Env, purpose: string, userId: string | null, next: string) {
  const state = randomToken(), verifier = randomToken();
  await env.DB.prepare("INSERT INTO oauth_states(state_hash,purpose,user_id,verifier,next,expires_at) VALUES(?,?,?,?,?,?)").bind(await sha256(state), purpose, userId, verifier, next, now() + 15 * 60_000).run();
  return { state, challenge: await sha256(verifier) };
}
export async function useState(env: Env, state: string, purpose: string) {
  const row = await env.DB.prepare("DELETE FROM oauth_states WHERE state_hash=? AND purpose=? RETURNING user_id,verifier,next,expires_at").bind(await sha256(state), purpose).first<{ user_id: string | null; verifier: string; next: string; expires_at: number }>();
  if (!row || row.expires_at < now()) throw new UserError("This sign-in took too long or was already used. Please start again.");
  return row;
}
