import type { Env, NetworkId } from "../env";

export interface Tokens { token: string; refresh?: string; expiresAt?: number }
export interface Connected extends Tokens { remoteId: string; ownerId: string; name: string }
export interface Draft { title: string; text: string; link: string; media: { kind: "image" | "video"; mime: string; size: number } | null }
export interface Job {
  env: Env; remoteId: string; token: string;
  title: string; text: string; link: string;
  media: { kind: "image" | "video"; mime: string; size: number; url: string; body: () => Promise<ReadableStream> } | null;
  // Values kept between steps, for networks that prepare a post first and publish it later.
  step: Record<string, string>;
  // Call right before the request that makes the post public. After it, an unclear answer is never retried by itself.
  final: () => Promise<void>;
}
export type Outcome = { done: true; remoteId: string; url: string } | { done: false; step: Record<string, string>; waitSeconds: number };

export interface Network {
  id: NetworkId; name: string; accountWord: string; maxText: number; hasTitle?: boolean;
  credentials(env: Env): { id?: string; secret?: string };
  authorizeUrl(env: Env, a: { redirect: string; state: string; challenge: string }): string;
  // Swaps the code for tokens and lists the accounts the person allowed.
  connect(env: Env, a: { code: string; redirect: string; verifier: string }): Promise<Connected[]>;
  // Returns new tokens, or nothing when this network cannot renew and the person must connect again.
  refresh?(env: Env, t: { token: string; refresh: string | null }): Promise<Tokens>;
  // How long before expiry to renew.
  refreshBefore?: number;
  // Why this draft cannot be posted yet, or "" when it is fine.
  problem(d: Draft): string;
  publish(j: Job): Promise<Outcome>;
}

export class ApiError extends Error {
  // uncertain: no clear answer came, so the request may have worked.
  constructor(message: string, public kind: "rejected" | "temporary" | "auth", public uncertain = false) { super(message); }
}

type Json = Record<string, any>;
// All calls to social networks. Tokens never appear in an error message.
export async function call(label: string, url: string, init: RequestInit & { json?: unknown; form?: Record<string, string> } = {}): Promise<{ data: Json; headers: Headers }> {
  const headers = new Headers(init.headers);
  let body = init.body;
  if (init.json !== undefined) { headers.set("content-type", "application/json"); body = JSON.stringify(init.json); }
  if (init.form) body = new URLSearchParams(init.form);
  let r: Response;
  try { r = await fetch(url, { ...init, headers, body, redirect: "manual", signal: AbortSignal.timeout(init.body ? 300_000 : 30_000) }); }
  catch { throw new ApiError(`${label} did not answer.`, "temporary", true); }
  const raw = await r.text();
  let data: Json = {};
  try { data = raw ? JSON.parse(raw) : {}; } catch { /* some errors are not JSON */ }
  if (r.ok) return { data, headers: r.headers };
  const e = data.error;
  const why = String((typeof e === "object" ? e?.error_user_msg ?? e?.message : data.error_description ?? data.error_message ?? data.message ?? e) ?? "no reason given").replace(/\s+/g, " ").slice(0, 300);
  if (r.status === 401 || (typeof e === "object" && e?.code === 190)) throw new ApiError(`${label} needs to be connected again.`, "auth");
  if (r.status === 429 || (typeof e === "object" && [4, 17, 32, 613].includes(e?.code))) throw new ApiError(`${label} limit reached: ${why}`, "temporary");
  if (r.status >= 500) throw new ApiError(`${label} had a server error.`, "temporary", true);
  throw new ApiError(`${label}: ${why}`, "rejected");
}
export const query = (base: string, p: Record<string, string>) => `${base}?${new URLSearchParams(p)}`;
export const inSeconds = (s: unknown) => (Number(s) > 0 ? Date.now() + Number(s) * 1000 : undefined);
export const withLink = (text: string, link: string) => (link && !text.includes(link) ? `${text}\n\n${link}` : text);
