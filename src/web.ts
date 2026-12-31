import { AuthorizationError, CimdFetchError } from "@cloudflare/workers-oauth-provider";
import { Hono } from "hono";
import { accountsOf } from "./accounts";
import { connect, meta } from "./connect";
import type { Env, Media, User } from "./env";
import { audit, id, isLocal, now, UserError } from "./lib/util";
import { SCOPES } from "./mcp";
import { saveMedia, serveMedia } from "./media";
import { available } from "./networks";
import { ApiError, call, query } from "./networks/types";
import { approveTarget, checkQuota, cleanLink, createPost, editTarget, getPost, listPosts, rejectTarget, reopenTarget } from "./posts";
import { advance } from "./publisher";
import { checkCsrf, createState, endSession, readSession, safeNext, startSession, useState, type App } from "./session";
import { help } from "./help";
import * as v from "./views";
import { write } from "./writing";

export const web = new Hono<App>();
const devLogin = (env: Env) => env.DEV_LOGIN === "1" && isLocal(env);

web.use(async (c, next) => {
  await next();
  if (c.req.path.startsWith("/m/")) return;
  const h = c.res.headers;
  h.set("x-content-type-options", "nosniff"); h.set("referrer-policy", "same-origin"); h.set("x-frame-options", "DENY");
  if (!isLocal(c.env)) h.set("strict-transport-security", "max-age=31536000");
  // The consent page answers with a redirect to the AI app, which a form-action rule would block.
  h.set("content-security-policy", `default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' blob:; media-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'${c.req.path === "/authorize" ? "" : "; form-action 'self'"}`);
  if (!h.has("cache-control")) h.set("cache-control", "no-store");
});
web.onError(async (e, c) => {
  if (e instanceof AuthorizationError && e.redirectTo) return c.redirect(e.redirectTo);
  const known = e instanceof UserError ? e.message : e instanceof AuthorizationError ? e.description : e instanceof CimdFetchError ? "This app could not be verified. Try again later." : null;
  if (!known) console.error("request failed", c.req.method, c.req.path, e);
  const text = known ?? "Something went wrong on our side. Please try again.", status = e instanceof UserError ? e.status : known ? 400 : 500;
  if (c.req.header("accept")?.includes("application/json")) return c.json({ error: text }, status);
  return c.html(v.page(c.env, { title: "Problem", user: c.get("user"), csrf: c.get("csrf"), body: v.message("That did not work", text, c.get("user") ? "/dashboard" : "/") }), status);
});
web.notFound((c) => c.html(v.page(c.env, { title: "Not found", body: v.message("Page not found", "Check the address.", "/") }), 404));

// ---- Open pages ----
web.get("/", async (c) => { const s = await readSession(c); return s ? c.redirect("/dashboard") : c.html(v.page(c.env, { title: "Social posts with your approval", body: v.landing(c.env, available(c.env)) })); });
web.get("/privacy", (c) => c.html(v.page(c.env, { title: "Privacy", body: v.privacy(c.env) })));
web.get("/help", async (c) => { const s = await readSession(c); return c.html(v.page(c.env, { title: "Help", user: s?.user, csrf: s?.csrf, body: help(c.env, available(c.env)) })); });
web.get("/terms", (c) => c.html(v.page(c.env, { title: "Terms", body: v.terms(c.env) })));
web.get("/data-deletion", (c) => c.html(v.page(c.env, { title: "Data deleted", body: v.message("Your data was deleted", `The connected account and its access token were removed. Confirmation code: ${(c.req.query("code") ?? "").slice(0, 40)}`, "/") })));
web.get("/m/:key", (c) => serveMedia(c.env, c.req.param("key"), c.req.raw));
web.route("/meta", meta);

// ---- Sign-in ----
web.get("/login", async (c) => {
  const next = safeNext(c.req.query("next"));
  if (await readSession(c)) return c.redirect(next);
  return c.html(v.page(c.env, { title: "Sign in", body: v.login({ google: !!(c.env.GOOGLE_CLIENT_ID && c.env.GOOGLE_CLIENT_SECRET), dev: devLogin(c.env), next }) }));
});
const STATE_COOKIE = "__Host-login";
web.get("/login/google", async (c) => {
  const { state, challenge } = await createState(c.env, "login", null, safeNext(c.req.query("next")));
  // Ties the trip to this browser, so nobody can sign you in to their account with a prepared link.
  c.header("set-cookie", `${STATE_COOKIE}=${state}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=900`);
  return c.redirect(query("https://accounts.google.com/o/oauth2/v2/auth", { client_id: c.env.GOOGLE_CLIENT_ID ?? "", redirect_uri: `${c.env.APP_URL}/login/callback`, response_type: "code", scope: "openid email profile", state, code_challenge: challenge, code_challenge_method: "S256", prompt: "select_account" }));
});
web.get("/login/callback", async (c) => {
  const state = c.req.query("state") ?? "", code = c.req.query("code");
  if (!state || !(c.req.header("cookie") ?? "").split(/;\s*/).includes(`${STATE_COOKIE}=${state}`)) throw new UserError("This sign-in was started in another browser. Please start again.", 403);
  const s = await useState(c.env, state, "login");
  if (!code) return c.redirect("/login");
  let g: Record<string, any>;
  try {
    const t = (await call("Google", "https://oauth2.googleapis.com/token", { method: "POST", form: { client_id: c.env.GOOGLE_CLIENT_ID!, client_secret: c.env.GOOGLE_CLIENT_SECRET!, grant_type: "authorization_code", redirect_uri: `${c.env.APP_URL}/login/callback`, code, code_verifier: s.verifier } })).data;
    g = (await call("Google", "https://openidconnect.googleapis.com/v1/userinfo", { headers: { authorization: `Bearer ${t.access_token}` } })).data;
  } catch (e) { if (e instanceof ApiError) throw new UserError("Google sign-in did not work. Please try again.", 502); throw e; }
  if (!g.sub || !g.email || g.email_verified === false) throw new UserError("Your Google email address is not verified.", 403);
  await startSession(c, await userFor(c.env, String(g.sub), String(g.email), String(g.name ?? "")));
  c.header("set-cookie", `${STATE_COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`, { append: true });
  return c.redirect(s.next);
});
// Works only when the app itself runs on localhost.
web.post("/login/dev", async (c) => {
  if (!devLogin(c.env) || c.req.header("origin") !== new URL(c.env.APP_URL).origin) throw new UserError("Not available.", 404);
  const f = await c.req.parseBody(), email = String(f.email ?? "");
  await startSession(c, await userFor(c.env, `dev:${email}`, email, "Local tester"));
  return c.redirect(safeNext(String(f.next ?? "")));
});
async function userFor(env: Env, sub: string, email: string, name: string) {
  const allowed = env.WHO_CAN_JOIN.toLowerCase().split(",").map((s) => s.trim());
  if (!allowed.includes("everyone") && !allowed.includes(email.toLowerCase())) throw new UserError(`This app is private. ${email} is not on its list.`, 403);
  return (await env.DB.prepare("INSERT INTO users(id,google_sub,email,name,created_at) VALUES(?,?,?,?,?) ON CONFLICT(google_sub) DO UPDATE SET email=excluded.email,name=excluded.name RETURNING id").bind(id(), sub, email.slice(0, 254), name.slice(0, 100), now()).first<{ id: string }>())!.id;
}

// ---- Everything below needs a signed-in person ----
web.use(async (c, next) => {
  const s = await readSession(c);
  if (!s) {
    if (c.req.method !== "GET") throw new UserError("You are signed out. Sign in and try again.", 403);
    const u = new URL(c.req.url);
    return c.redirect(`/login?next=${encodeURIComponent(u.pathname + u.search)}`);
  }
  c.set("user", s.user); c.set("csrf", s.csrf);
  await next();
});
web.route("/connect", connect);
const show = (c: any, title: string, body: any, refresh = false) => c.html(v.page(c.env, { title, user: c.get("user"), csrf: c.get("csrf"), body, refresh }));
const form = async (c: any) => { const f = await c.req.parseBody({ all: true }); checkCsrf(c, f.csrf); return f as Record<string, string | string[]>; };
const one = (x: unknown) => (typeof x === "string" ? x : "").replace(/\r\n/g, "\n");

web.get("/dashboard", async (c) => show(c, "Accounts", v.dashboard(c.env, { user: c.get("user"), csrf: c.get("csrf"), nets: available(c.env), accounts: await accountsOf(c.env, c.get("user").id), notice: c.req.query("notice"), network: c.req.query("network") })));
web.post("/accounts/:id/disconnect", async (c) => {
  await form(c);
  const a = await c.env.DB.prepare("DELETE FROM accounts WHERE id=? AND user_id=? RETURNING network,name").bind(c.req.param("id"), c.get("user").id).first<{ network: string; name: string }>();
  if (!a) throw new UserError("This account was not found.", 404);
  await audit(c.env, c.get("user").id, "account.disconnect", `${a.network}: ${a.name}`);
  return c.redirect(`/dashboard?notice=removed&network=${a.network}`, 303);
});

web.get("/posts", async (c) => show(c, "Posts", v.postsPage({ list: await listPosts(c.env, c.get("user").id), csrf: c.get("csrf") })));
web.get("/posts/new", async (c) => show(c, "New post", v.newPost({ writer: !!c.env.AI, about: !!c.get("user").about, accounts: (await accountsOf(c.env, c.get("user").id)).filter((a) => a.status === "connected"), csrf: c.get("csrf") })));
web.post("/posts/new", async (c) => {
  const f = await form(c), accounts = ([] as string[]).concat(f.account ?? []);
  const p = await createPost(c.env, c.get("user"), { title: one(f.title), link: one(f.link) || undefined, via: "You", drafts: accounts.map((accountId) => ({ accountId, text: one(f.text) })) });
  return c.redirect(`/posts/${p.id}`, 303);
});
// A few words in, a finished draft for every chosen account out.
web.post("/posts/write", async (c) => {
  const f = await form(c), user = c.get("user"), chosen = ([] as unknown[]).concat(f.account ?? []).map(String), link = cleanLink(one(f.link) || undefined);
  const accounts = (await accountsOf(c.env, user.id)).filter((a) => a.status === "connected" && chosen.includes(a.id));
  await checkQuota(c.env, user);
  const w = await write(c.env, user, { topic: one(f.topic), link, networks: accounts.map((a) => a.network) });
  const p = await createPost(c.env, user, { title: w.title, link, via: "Built-in writer", drafts: accounts.map((a) => ({ accountId: a.id, text: w.texts[a.network]!, title: a.network === "youtube" ? w.videoTitle : undefined })) });
  return c.redirect(`/posts/${p.id}`, 303);
});
web.get("/posts/:id", async (c) => {
  const post = await getPost(c.env, c.get("user").id, c.req.param("id"));
  const current = post.targets.find((t) => t.id === c.req.query("t")) ?? post.targets.find((t) => t.status === "draft") ?? post.targets[0];
  if (!current) throw new UserError("This post has no accounts.", 404);
  return show(c, post.title, v.review({ post, current, csrf: c.get("csrf") }), current.status !== "draft" && post.targets.some((t) => t.status === "publishing" || (t.status === "approved" && (t.run_at ?? 0) <= now())));
});
const nextDraft = async (c: any, postId: string, after: string) => { const p = await getPost(c.env, c.get("user").id, postId); return c.redirect(`/posts/${postId}?t=${p.targets.find((t) => t.status === "draft")?.id ?? after}`, 303); };
web.post("/posts/:id/:target/approve", async (c) => {
  const f = await form(c), { id: postId, target } = c.req.param(), runAt = one(f.run_at) ? Number(one(f.run_at)) : undefined;
  await approveTarget(c.env, c.get("user").id, postId, target, { version: Number(one(f.version)), text: one(f.text), title: one(f.title), runAt });
  if (!runAt) c.executionCtx.waitUntil(advance(c.env, target));
  return nextDraft(c, postId, target);
});
web.post("/posts/:id/:target/save", async (c) => { const f = await form(c), { id: postId, target } = c.req.param(); await editTarget(c.env, c.get("user").id, target, { text: one(f.text), title: one(f.title) }); return c.redirect(`/posts/${postId}?t=${target}`, 303); });
web.post("/posts/:id/:target/reject", async (c) => { await form(c); const { id: postId, target } = c.req.param(); await rejectTarget(c.env, c.get("user").id, target); return nextDraft(c, postId, target); });
web.post("/posts/:id/:target/reopen", async (c) => { await form(c); const { id: postId, target } = c.req.param(); await reopenTarget(c.env, c.get("user").id, target); return c.redirect(`/posts/${postId}?t=${target}`, 303); });
// The file is the whole request body, so large videos stream straight to storage.
web.put("/posts/:id/:target/media", async (c) => {
  checkCsrf(c, c.req.header("x-csrf"));
  const post = await getPost(c.env, c.get("user").id, c.req.param("id")), t = post.targets.find((x) => x.id === c.req.param("target"));
  if (!t || t.status !== "draft") throw new UserError("Only a draft can be changed.", 409);
  const m: Media = await saveMedia(c.env, c.get("user").id, c.req.raw.body, Number(c.req.header("content-length")));
  // One picture usually serves every account: drafts that have none yet, or had the replaced one, get it too.
  const same = c.req.query("only") ? [t] : post.targets.filter((x) => x.status === "draft" && (x.id === t.id || !x.media_id || x.media_id === t.media_id));
  for (const x of same) await editTarget(c.env, c.get("user").id, x.id, { mediaId: m.id });
  return c.json({ ok: true });
});

// ---- Settings ----
web.get("/settings", async (c) => {
  const grants = await c.env.OAUTH_PROVIDER.listUserGrants(c.get("user").id);
  return show(c, "Settings", v.settings({ saved: !!c.req.query("saved"), user: c.get("user"), csrf: c.get("csrf"), apps: grants.items.map((g) => ({ id: g.id, name: String((g.metadata as any)?.client ?? "AI app"), at: g.createdAt * 1000, scope: g.scope })) }));
});
web.post("/settings/about", async (c) => {
  const f = await form(c), tags = [...new Set(one(f.tags).split(/[\s,#]+/).filter(Boolean).map((t) => "#" + t))].slice(0, 5).join(" ");
  await c.env.DB.prepare("UPDATE users SET about=?,language=?,tags=? WHERE id=?").bind(one(f.about).trim().slice(0, 1500), one(f.language).replace(/\s+/g, " ").trim().slice(0, 60), tags.slice(0, 200), c.get("user").id).run();
  return c.redirect("/settings?saved=1", 303);
});
web.post("/apps/revoke", async (c) => { const f = await form(c); await c.env.OAUTH_PROVIDER.revokeGrant(one(f.grant), c.get("user").id); await audit(c.env, c.get("user").id, "app.revoke"); return c.redirect("/settings", 303); });
web.post("/logout", async (c) => { await form(c); await endSession(c); return c.redirect("/", 303); });
web.post("/settings/delete", async (c) => {
  const f = await form(c), user: User = c.get("user");
  if (one(f.email).trim().toLowerCase() !== user.email.toLowerCase()) throw new UserError("The email does not match. Nothing was deleted.");
  for (;;) { const g = await c.env.OAUTH_PROVIDER.listUserGrants(user.id); if (!g.items.length) break; for (const x of g.items) await c.env.OAUTH_PROVIDER.revokeGrant(x.id, user.id); if (!g.cursor) break; }
  const files = (await c.env.DB.prepare("SELECT key FROM media WHERE user_id=?").bind(user.id).all<{ key: string }>()).results.map((m) => m.key);
  for (let i = 0; i < files.length; i += 1000) await c.env.MEDIA.delete(files.slice(i, i + 1000));
  const del = (sql: string) => c.env.DB.prepare(sql).bind(user.id);
  await c.env.DB.batch([del("DELETE FROM targets WHERE user_id=?"), del("DELETE FROM posts WHERE user_id=?"), del("DELETE FROM media WHERE user_id=?"), del("DELETE FROM accounts WHERE user_id=?"), del("DELETE FROM sessions WHERE user_id=?"), del("DELETE FROM audit WHERE user_id=?"), del("DELETE FROM users WHERE id=?")]);
  await endSession(c);
  return c.html(v.page(c.env, { title: "Deleted", body: v.message("Your account is deleted", "Everything we kept about you here is gone.", "/") }));
});

// ---- Allowing Claude, ChatGPT and other AI apps ----
web.get("/authorize", async (c) => {
  const oauth = c.env.OAUTH_PROVIDER, request = await oauth.parseAuthRequest(c.req.raw), d = await oauth.describeConsent(request), k = await oauth.beginConsent(request);
  // AI apps often ask only for the first permission they see, and would then be unable to write drafts. The page names all of them.
  const scopes = Object.keys(SCOPES) as (keyof typeof SCOPES)[];
  const r = show(c, "Allow access", v.consent(c.env, { handle: k.handle, client: d.clientName, domain: d.clientDomain, host: d.redirectHost, local: d.redirectIsLoopback, email: c.get("user").email, scopes: scopes.map((s) => ({ id: s, text: SCOPES[s] })) }));
  const res = await r;
  k.headers.forEach((val: string, key: string) => { if (key.toLowerCase() === "set-cookie") res.headers.append(key, val); });
  return res;
});
web.post("/authorize", async (c) => {
  const oauth = c.env.OAUTH_PROVIDER, f = await c.req.raw.clone().formData(), handle = String(f.get("handle"));
  if (f.get("decision") !== "approve") return new Response(null, { status: 302, headers: (await oauth.denyConsent(c.req.raw, handle)).headers });
  const ok = await oauth.approveConsent(c.req.raw, handle, { scope: f.getAll("scope").map(String) }), d = await oauth.describeConsent(ok.request), user = c.get("user");
  const { redirectTo } = await oauth.completeAuthorization({ request: ok.request, userId: user.id, metadata: { client: d.clientName.slice(0, 80) }, scope: ok.request.scope, props: { userId: user.id, client: d.clientName.slice(0, 80) } });
  await audit(c.env, user.id, "app.allow", d.clientName);
  ok.headers.set("location", redirectTo);
  return new Response(null, { status: 302, headers: ok.headers });
});
