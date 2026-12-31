import { Hono } from "hono";
import { saveConnected } from "./accounts";
import type { Account, Env } from "./env";
import { audit, UserError } from "./lib/util";
import { available, networkOf } from "./networks";
import { ApiError } from "./networks/types";
import { createState, useState, type App } from "./session";

export const connect = new Hono<App>();
const redirectUri = (env: Env, network: string) => `${env.APP_URL}/connect/${network}/callback`;

connect.get("/:network", async (c) => {
  const n = networkOf(c.req.param("network"));
  if (!n || !available(c.env).includes(n)) throw new UserError("This network is not available yet.", 404);
  const { state, challenge } = await createState(c.env, `connect:${n.id}`, c.get("user").id, "/dashboard");
  return c.redirect(n.authorizeUrl(c.env, { redirect: redirectUri(c.env, n.id), state, challenge }));
});
connect.get("/:network/callback", async (c) => {
  const n = networkOf(c.req.param("network"));
  if (!n) throw new UserError("Unknown network.", 404);
  const s = await useState(c.env, c.req.query("state") ?? "", `connect:${n.id}`);
  // The state belongs to the person who started. Someone else's link cannot attach an account to you.
  if (s.user_id !== c.get("user").id) throw new UserError("This connection was started by another user. Please start again.", 403);
  const code = c.req.query("code");
  if (!code) return c.redirect(`/dashboard?notice=cancelled&network=${n.id}`);
  try {
    const list = await n.connect(c.env, { code, redirect: redirectUri(c.env, n.id), verifier: s.verifier });
    if (!list.length) throw new UserError(`${n.name} returned no ${n.accountWord}. Check that this login manages one and that you ticked it.`, 409);
    await saveConnected(c.env, c.get("user"), n.id, list);
  } catch (e) { if (e instanceof ApiError) throw new UserError(e.message, 502); throw e; }
  return c.redirect(`/dashboard?notice=connected&network=${n.id}`);
});

// ---- Requests Meta sends when a person removes the app or asks for their data to be deleted ----
export const meta = new Hono<App>();
async function signedUser(env: Env, raw: unknown): Promise<{ user: string; networks: string[] } | null> {
  const [sig, payload] = String(raw ?? "").split(".");
  if (!sig || !payload) return null;
  const bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const networks: string[] = [];
  for (const [n, secret] of [["facebook", env.FACEBOOK_CLIENT_SECRET], ["instagram", env.INSTAGRAM_CLIENT_SECRET], ["threads", env.THREADS_CLIENT_SECRET]] as const) {
    if (!secret) continue;
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    try { if (await crypto.subtle.verify("HMAC", key, bytes(sig), new TextEncoder().encode(payload))) networks.push(n); } catch { return null; }
  }
  if (!networks.length) return null;
  try { const user = JSON.parse(new TextDecoder().decode(bytes(payload))).user_id; return user ? { user: String(user), networks } : null; } catch { return null; }
}
async function forget(env: Env, raw: unknown) {
  const s = await signedUser(env, raw);
  if (!s) return false;
  for (const n of s.networks) {
    const gone = (await env.DB.prepare("DELETE FROM accounts WHERE network=? AND owner_id=? RETURNING *").bind(n, s.user).all<Account>()).results;
    for (const a of gone) await audit(env, a.user_id, "account.removed_by_meta", `${n}: ${a.name}`);
  }
  return true;
}
meta.post("/deauthorize", async (c) => ((await forget(c.env, (await c.req.parseBody()).signed_request)) ? c.json({ ok: true }) : c.json({ error: "bad signature" }, 400)));
meta.post("/data-deletion", async (c) => {
  if (!(await forget(c.env, (await c.req.parseBody()).signed_request))) return c.json({ error: "bad signature" }, 400);
  const code = crypto.randomUUID();
  return c.json({ url: `${c.env.APP_URL}/data-deletion?code=${code}`, confirmation_code: code });
});
