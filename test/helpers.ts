import { applyD1Migrations, createExecutionContext, env as raw, waitOnExecutionContext } from "cloudflare:test";
import { vi } from "vitest";
import type { Env } from "../src/env";
import worker from "../src/index";

export const env = raw as unknown as Env & { MIGRATIONS: any };
export const APP = "https://app.test", CLAUDE = "https://claude.ai/api/mcp/auth_callback";
export const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(40).fill(7)]), PNG = new Uint8Array([0x89, 80, 78, 71, 13, 10, 26, 10, ...new Array(40).fill(7)]), MP4 = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 105, 115, 111, 109, ...new Array(40).fill(7)]);
export const migrate = () => applyD1Migrations(env.DB, env.MIGRATIONS);

export async function hit(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext(), r = await worker.fetch!(new Request(path.startsWith("http") ? path : APP + path, { redirect: "manual", ...init }) as any, env, ctx);
  await waitOnExecutionContext(ctx);
  return r;
}
export const cron = async (at = Date.now()) => (worker.scheduled as any)({ scheduledTime: at, cron: "* * * * *", noRetry() {} } as any, env, createExecutionContext());

// ---- Stand-ins for every outside service. An unknown address fails the test, so nothing real is ever called. ----
export interface Sent { url: string; method: string; body: string; headers: Headers }
export const net = { sent: [] as Sent[], override: {} as Record<string, (s: Sent) => Response | Promise<Response>>, google: { sub: "g1", email: "asha@example.com" } };
const json = (o: unknown, status = 200, headers = {}) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", ...headers } });
export { json };
export function fakeInternet() {
  net.sent = []; net.override = {}; net.google = { sub: "g1", email: "asha@example.com" };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input: any, init?: any) => {
    const req = new Request(input, init), s: Sent = { url: req.url, method: req.method, body: req.body ? await req.text() : "", headers: req.headers };
    net.sent.push(s);
    for (const [k, f] of Object.entries(net.override)) if (s.url.includes(k)) return f(s);
    const u = new URL(s.url), at = u.hostname + u.pathname, is = (x: string) => at.startsWith(x);
    if (is("oauth2.googleapis.com/token")) return json({ access_token: "g-at", refresh_token: "g-rt", expires_in: 3600, scope: "https://www.googleapis.com/auth/youtube.upload" });
    if (is("openidconnect.googleapis.com")) return json({ ...net.google, name: "Asha", email_verified: true });
    if (is("www.googleapis.com/youtube/v3/channels")) return json({ items: [{ id: "UC1", snippet: { title: "Asha TV" } }] });
    if (is("www.googleapis.com/upload/youtube") && u.searchParams.get("uploadType")) return json({}, 200, { location: "https://www.googleapis.com/upload/session/1" });
    if (is("www.googleapis.com/upload/session/1")) return json({ id: "vid1" });
    if (is("graph.facebook.com") && at.endsWith("/oauth/access_token")) return json({ access_token: "fb-user" });
    if (is("graph.facebook.com") && at.endsWith("/me/accounts")) return json({ data: [{ id: "p1", name: "Asha Sarees", access_token: "fb-page", tasks: ["CREATE_CONTENT"] }] });
    if (is("graph.facebook.com") && at.endsWith("/me")) return json({ id: "fbu1" });
    if (is("graph.facebook.com") && /\/p1\/(feed|photos|videos)$/.test(at)) return json({ id: "p1_9", post_id: "p1_9" });
    if (is("api.instagram.com/oauth")) return json({ data: [{ access_token: "ig-s", user_id: "igs1" }] });
    if (is("graph.instagram.com/access_token") || is("graph.instagram.com/refresh")) return json({ access_token: is("graph.instagram.com/refresh") ? "ig-new" : "ig-l", expires_in: 5184000 });
    if (is("graph.instagram.com") && at.endsWith("/me")) return json({ user_id: "ig1", username: "asha.sarees" });
    if (is("graph.instagram.com") && at.endsWith("/ig1/media")) return json({ id: "c1" });
    if (is("graph.instagram.com") && at.endsWith("/c1")) return json({ status_code: "FINISHED" });
    if (is("graph.instagram.com") && at.endsWith("/media_publish")) return json({ id: "m1" });
    if (is("graph.instagram.com") && at.endsWith("/m1")) return json({ permalink: "https://www.instagram.com/p/x/" });
    if (is("graph.threads.net/oauth")) return json({ access_token: "th-s", user_id: "th1" });
    if (is("graph.threads.net/access_token")) return json({ access_token: "th-l", expires_in: 5184000 });
    if (is("graph.threads.net/v1.0/me")) return json({ id: "th1", username: "asha" });
    if (is("graph.threads.net/v1.0/th1/threads_publish")) return json({ id: "tm1" });
    if (is("graph.threads.net/v1.0/th1/threads")) return json({ id: "tc1" });
    if (is("graph.threads.net/v1.0/tc1")) return json({ status: "FINISHED" });
    if (is("graph.threads.net/v1.0/tm1")) return json({ permalink: "https://www.threads.com/@asha/post/1" });
    if (is("www.linkedin.com/oauth/v2/accessToken")) return json({ access_token: "li", expires_in: 5184000 });
    if (is("api.linkedin.com/v2/userinfo")) return json({ sub: "li1", name: "Asha" });
    if (is("api.linkedin.com/rest/images")) return json({ value: { uploadUrl: "https://www.linkedin.com/dms-uploads/1", image: "urn:li:image:1" } });
    if (is("www.linkedin.com/dms-uploads")) return new Response(null, { status: 201 });
    if (is("api.linkedin.com/rest/posts")) return new Response(null, { status: 201, headers: { "x-restli-id": "urn:li:share:1" } });
    if (at.startsWith("cdn.example.com/")) { const b = at.endsWith(".mp4") ? MP4 : at.endsWith(".png") ? PNG : at.endsWith(".jpg") ? JPG : new TextEncoder().encode("<html>not a picture</html>"); return new Response(b, { headers: { "content-length": String(b.length) } }); }
    throw new Error("Unexpected address in a test: " + s.url);
  });
}

// ---- A person in a browser ----
export class Person {
  jar: Record<string, string> = {};
  async go(path: string, init: RequestInit = {}) {
    const r = await hit(path, { ...init, headers: { cookie: Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join("; "), ...(init.method && init.method !== "GET" ? { origin: APP } : {}), ...(init.headers as object) } });
    for (const c of r.headers.getSetCookie()) { const [kv] = c.split(";"), i = kv!.indexOf("="); if (/max-age=0/i.test(c)) delete this.jar[kv!.slice(0, i)]; else this.jar[kv!.slice(0, i)] = kv!.slice(i + 1); }
    return r;
  }
  async signIn(sub = "g1", email = "asha@example.com") {
    net.google = { sub, email };
    const to = new URL((await this.go("/login/google?next=/dashboard")).headers.get("location")!);
    return this.go(`/login/callback?code=c&state=${to.searchParams.get("state")}`);
  }
  async csrf() { return /name="csrf" value="([^"]+)"/.exec(await (await this.go("/dashboard")).text())![1]!; }
  async post(path: string, fields: Record<string, string>) { return this.go(path, { method: "POST", body: new URLSearchParams({ csrf: await this.csrf(), ...fields }) }); }
  async connect(n: string) {
    const to = new URL((await this.go(`/connect/${n}`)).headers.get("location")!);
    return this.go(`/connect/${n}/callback?code=c&state=${to.searchParams.get("state")}`);
  }
  async targets(postId: string) { return (await env.DB.prepare("SELECT * FROM targets WHERE post_id=? ORDER BY network").bind(postId).all<any>()).results; }
  async approve(t: any, more: Record<string, string> = {}) { return this.post(`/posts/${t.post_id}/${t.id}/approve`, { version: String(t.version), text: t.text, title: t.title, run_at: "", ...more }); }
}

// ---- Claude or ChatGPT: registers itself, sends the person to the consent page, then calls tools ----
export class AiApp {
  token = ""; clientId = ""; verifier = "v".repeat(50);
  async connect(p: Person, name = "Claude", redirect = CLAUDE, decision = "approve", scope = "posts:read posts:draft offline_access") {
    this.clientId = ((await (await hit("/oauth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: name, redirect_uris: [redirect], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }) })).json()) as any).client_id;
    const challenge = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(this.verifier))))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const html = await (await p.go("/authorize?" + new URLSearchParams({ response_type: "code", client_id: this.clientId, redirect_uri: redirect, state: "s1", scope, code_challenge: challenge, code_challenge_method: "S256", resource: `${APP}/mcp` }))).text();
    const body = new URLSearchParams({ decision, handle: /name="handle" value="([^"]+)"/.exec(html)![1]! });
    for (const m of html.matchAll(/name="scope" value="([^"]+)"/g)) body.append("scope", m[1]!);
    const back = new URL((await p.go("/authorize", { method: "POST", body })).headers.get("location")!);
    if (decision !== "approve") return { html, back };
    const t = (await (await hit("/oauth/token", { method: "POST", body: new URLSearchParams({ grant_type: "authorization_code", code: back.searchParams.get("code")!, redirect_uri: redirect, client_id: this.clientId, code_verifier: this.verifier, resource: `${APP}/mcp` }) })).json()) as any;
    this.token = t.access_token;
    return { html, back };
  }
  async rpc(method: string, params: unknown = {}) {
    const r = await hit("/mcp", { method: "POST", headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  }
  async tool(name: string, args: unknown = {}) { const { body } = await this.rpc("tools/call", { name, arguments: args }), text = body.result.content[0].text as string; return body.result.isError ? { error: text } : JSON.parse(text); }
}
