import { beforeEach, afterEach, expect, test, vi } from "vitest";
import { AiApp, APP, CLAUDE, cron, env, fakeInternet, hit, JPG, json, migrate, net, Person, PNG } from "./helpers";

const ALL = ["facebook", "instagram", "threads", "youtube", "linkedin"];
beforeEach(async () => {
  await migrate();
  await env.DB.batch(["targets", "posts", "media", "accounts", "sessions", "oauth_states", "audit", "users"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  const old = (await env.MEDIA.list()).objects.map((o) => o.key); if (old.length) await env.MEDIA.delete(old);
  fakeInternet();
});
afterEach(() => { vi.restoreAllMocks(); });
async function ready(nets = ALL) { const p = new Person(); await p.signIn(); for (const n of nets) expect((await p.connect(n)).headers.get("location")).toContain("notice=connected"); const ai = new AiApp(); await ai.connect(p); return { p, ai }; }
const draft = async (ai: AiApp, more: object = {}, only?: string[]) => { const { accounts } = await ai.tool("list_accounts"); return ai.tool("create_post", { title: "New website", link: "https://asha.example/blog", posts: accounts.filter((a: any) => !only || only.includes(a.network)).map((a: any) => ({ account_id: a.account_id, text: `Hello from ${a.network}` })), ...more }); };
const publishing = () => net.sent.filter((s) => /\/(feed|photos|videos|media_publish|threads_publish)$|upload\/session|rest\/posts/.test(new URL(s.url).pathname) && s.method !== "GET" && !s.url.includes("uploadType"));

test("whole journey: connect five networks, AI drafts, person approves, each account gets one post", async () => {
  const { p, ai } = await ready();
  const post = await draft(ai, { media_url: "https://cdn.example.com/clip.mp4" }, ["facebook", "instagram", "threads", "youtube"]);
  expect(post.approval_url).toBe(`${APP}/posts/${post.post_id}`);
  expect(post.posts.map((x: any) => x.status)).toEqual(["draft", "draft", "draft", "draft"]);
  expect(publishing()).toHaveLength(0); await cron(); expect(publishing()).toHaveLength(0);
  const page = await (await p.go(`/posts/${post.post_id}`)).text(); expect(page).toContain("Approve and post on Facebook"); expect(page).toContain("Hello from facebook");
  for (const t of await p.targets(post.post_id)) expect((await p.approve(t)).status).toBe(303);
  await env.DB.prepare("UPDATE targets SET run_at=0 WHERE status='publishing'").run(); await cron();
  const { posts } = await ai.tool("get_post", { post_id: post.post_id });
  expect(Object.fromEntries(posts.map((x: any) => [x.network, [x.status, x.url]]))).toEqual({
    facebook: ["published", "https://www.facebook.com/p1_9"], instagram: ["published", "https://www.instagram.com/p/x/"], threads: ["published", "https://www.threads.com/@asha/post/1"], youtube: ["published", "https://www.youtube.com/watch?v=vid1"] });
  expect(publishing()).toHaveLength(4); await cron(); expect(publishing()).toHaveLength(4);
  const yt = net.sent.find((s) => s.url.includes("uploadType"))!; expect(JSON.parse(yt.body).snippet).toMatchObject({ title: "New website", description: "Hello from youtube\n\nhttps://asha.example/blog" }); expect(yt.headers.get("authorization")).toBe("Bearer g-at");
});

test("LinkedIn: picture upload, escaped text; media address works with ranges", async () => {
  const { p, ai } = await ready(["linkedin"]), post = await ai.tool("create_post", { title: "Offer", media_url: "https://cdn.example.com/a.jpg", posts: [{ account_id: (await ai.tool("list_accounts")).accounts[0].account_id, text: "Sale (today) #saree" }] }), [t] = await p.targets(post.post_id);
  await p.approve(t); const sent = JSON.parse(net.sent.find((s) => s.url.endsWith("/rest/posts"))!.body);
  expect(sent).toMatchObject({ author: "urn:li:person:li1", commentary: "Sale \\(today\\) #saree", content: { media: { id: "urn:li:image:1" } } });
  const key = (await env.DB.prepare("SELECT key FROM media").first<any>()).key, r = await hit(`/m/${key}`, { headers: { range: "bytes=0-2" } }); expect(r.status).toBe(206); expect(new Uint8Array(await r.arrayBuffer())).toEqual(JPG.slice(0, 3)); expect(r.headers.get("content-range")).toBe(`bytes 0-2/${JPG.length}`);
  const whole = await hit(`/m/${key}`); expect(whole.headers.get("content-type")).toBe("image/jpeg"); expect((await whole.arrayBuffer()).byteLength).toBe(JPG.length);
});

test("the connector cannot publish or approve, and says so", async () => {
  const { ai } = await ready(["facebook"]), { body } = await ai.rpc("tools/list"), names = body.result.tools.map((t: any) => t.name);
  expect(names.sort()).toEqual(["create_post", "get_post", "list_accounts", "list_posts", "update_draft"]); expect(names.join()).not.toMatch(/publish|approve/);
  const post = await draft(ai), r = await hit(`/posts/${post.post_id}`, { headers: { authorization: `Bearer ${ai.token}` } }); expect(r.headers.get("location")).toContain("/login");
});

test("OAuth for AI apps: discovery, consent page, wrong audience, cancel and removal", async () => {
  const no = await hit("/mcp", { method: "POST" }); expect(no.status).toBe(401); expect(no.headers.get("www-authenticate")).toContain("resource_metadata");
  const as = (await (await hit("/.well-known/oauth-authorization-server")).json()) as any; expect(as).toMatchObject({ issuer: APP, registration_endpoint: `${APP}/oauth/register`, client_id_metadata_document_supported: true }); expect(as.code_challenge_methods_supported).toContain("S256");
  const url = /resource_metadata="([^"]+)"/.exec(no.headers.get("www-authenticate")!)![1]!; expect(await (await hit(url)).json()).toMatchObject({ resource: `${APP}/mcp`, authorization_servers: [APP] });
  const p = new Person(); await p.signIn(); const evil = new AiApp(), r = await evil.connect(p, "<script>alert(1)</script>", CLAUDE, "deny"); expect(r.html).not.toContain("<script>alert"); expect(r.html).toContain("claude.ai"); expect(r.back.searchParams.get("error")).toBe("access_denied");
  const ai = new AiApp(), { back } = await ai.connect(p); expect(back.origin + back.pathname).toBe(CLAUDE); expect((await ai.rpc("tools/list")).status).toBe(200);
  const shy = new AiApp(); await shy.connect(p, "Shy", CLAUDE, "approve", "posts:read"); await p.connect("facebook"); expect((await draft(shy)).posts[0].status).toBe("draft");
  const grant = /name="grant" value="([^"]+)"/.exec(await (await p.go("/settings")).text())![1]!; await p.post("/apps/revoke", { grant }); expect([(await ai.rpc("tools/list")).status, (await shy.rpc("tools/list")).status].sort()).toEqual([200, 401]);
});

test("one customer can never see or touch another's things", async () => {
  const { p, ai } = await ready(["facebook"]), post = await draft(ai), [t] = await p.targets(post.post_id), acc = (await ai.tool("list_accounts")).accounts[0].account_id;
  const q = new Person(); await q.signIn("g2", "ravi@example.com"); const other = new AiApp(); await other.connect(q);
  expect((await other.tool("list_accounts")).accounts).toEqual([]); expect((await other.tool("get_post", { post_id: post.post_id })).error).toMatch(/not found/); expect((await other.tool("create_post", { title: "x", posts: [{ account_id: acc, text: "x" }] })).error).toMatch(/No connected account/);
  expect((await q.go(`/posts/${post.post_id}`)).status).toBe(404); expect((await q.approve(t)).status).toBe(404); expect((await q.post(`/posts/${post.post_id}/${t.id}/save`, { text: "hacked" })).status).toBe(409); expect((await q.post(`/accounts/${acc}/disconnect`, {})).status).toBe(404);
  const to = new URL((await p.go("/connect/facebook")).headers.get("location")!); expect((await q.go(`/connect/facebook/callback?code=c&state=${to.searchParams.get("state")}`)).status).toBe(403);
  expect(publishing()).toHaveLength(0);
});

test("approval covers exactly what was on the screen, once", async () => {
  const { p, ai } = await ready(["facebook"]), post = await draft(ai), [seen] = await p.targets(post.post_id);
  await ai.tool("update_draft", { post_id: post.post_id, account_id: seen.account_id, text: "Changed behind your back" });
  expect((await p.approve(seen)).status).toBe(409); expect(publishing()).toHaveLength(0);
  const [now] = await p.targets(post.post_id), codes = (await Promise.all([p.approve(now, { text: "My final words" }), p.approve(now, { text: "My final words" })])).map((r) => r.status).sort();
  expect(codes).toEqual([303, 409]); expect(publishing()).toHaveLength(1); expect(JSON.parse(publishing()[0]!.body).message).toBe("My final words");
  expect((await ai.tool("update_draft", { post_id: post.post_id, account_id: seen.account_id, text: "late" })).error).toMatch(/Only a draft/);
});

test("forms need the session's token and the right origin", async () => {
  const { p, ai } = await ready(["facebook"]), post = await draft(ai), [t] = await p.targets(post.post_id), path = `/posts/${t.post_id}/${t.id}/approve`, fields = { version: "1", text: "x", title: "" };
  expect((await p.go(path, { method: "POST", body: new URLSearchParams(fields) })).status).toBe(403);
  expect((await p.go(path, { method: "POST", headers: { origin: "https://evil.example" }, body: new URLSearchParams({ ...fields, csrf: await p.csrf() }) })).status).toBe(403);
  expect((await hit("/login?next=//evil.example")).status).toBe(200); expect((await p.go("/login?next=//evil.example")).headers.get("location")).toBe("/dashboard"); expect((await p.go("/login?next=/%5Cevil.example")).headers.get("location")).toBe("/dashboard");
  expect((await hit("/login/dev", { method: "POST", headers: { origin: APP }, body: new URLSearchParams({ email: "a@b.c" }) })).status).toBe(404);
  const s = new URL((await new Person().go("/login/google")).headers.get("location")!).searchParams.get("state"); expect((await new Person().go(`/login/callback?code=c&state=${s}`)).status).toBe(403);
});

test("no answer after sending = unknown, never sent again without a new approval", async () => {
  const { p, ai } = await ready(["facebook"]), post = await draft(ai); net.override["/p1/feed"] = () => { throw new Error("connection lost"); };
  await p.approve((await p.targets(post.post_id))[0]); let [t] = await p.targets(post.post_id); expect(t.status).toBe("unknown"); await cron(); expect(publishing()).toHaveLength(1);
  net.override = {}; await p.post(`/posts/${t.post_id}/${t.id}/reopen`, {}); [t] = await p.targets(post.post_id); expect(t.status).toBe("draft"); await cron(); expect(publishing()).toHaveLength(1); await p.approve(t); expect((await p.targets(post.post_id))[0].status).toBe("published");
});

test("a crash is recovered: unknown after the final step, continued before it", async () => {
  const { p, ai } = await ready(["facebook"]), post = await draft(ai), [t] = await p.targets(post.post_id), set = (step: string) => env.DB.prepare("UPDATE targets SET status='publishing',run_at=1,lease_until=1,step=? WHERE id=?").bind(step, t.id).run();
  await set('{"final":"1"}'); await cron(); expect((await p.targets(post.post_id))[0].status).toBe("unknown"); expect(publishing()).toHaveLength(0);
  await set("{}"); await cron(); expect((await p.targets(post.post_id))[0].status).toBe("published");
});

test("refusals, limits and dead tokens are explained", async () => {
  const { p, ai } = await ready(["facebook"]), go = async () => { const post = await draft(ai); await p.approve((await p.targets(post.post_id))[0]); return (await p.targets(post.post_id))[0]; };
  net.override["/p1/feed"] = () => json({ error: { message: "Duplicate post", code: 506 } }, 400); expect(await go()).toMatchObject({ status: "failed", error: "Facebook: Duplicate post" });
  net.override["/p1/feed"] = () => json({ error: { message: "Too many", code: 4 } }, 400); const waiting = await go(); expect(waiting).toMatchObject({ status: "publishing", attempts: 1 }); expect(waiting.run_at).toBeGreaterThan(Date.now());
  net.override["/p1/feed"] = () => json({ error: { message: "bad token fb-page", code: 190 } }, 400); const dead = await go(); expect(dead.status).toBe("failed"); expect(dead.error).not.toContain("fb-page"); expect((await ai.tool("list_accounts")).accounts[0].status).toMatch(/again/);
});

test("Instagram waits for a video, and asks for JPEG", async () => {
  const { p, ai } = await ready(["instagram"]), a = await draft(ai); expect(a.posts[0].needs_fixing).toMatch(/needs a picture/); expect((await p.approve((await p.targets(a.post_id))[0])).status).toBe(400);
  const b = await ai.tool("update_draft", { post_id: a.post_id, account_id: a.posts[0].account_id, media_url: "https://cdn.example.com/a.png" }); expect(b.posts[0].needs_fixing).toMatch(/JPEG/);
  const c = await draft(ai, { media_url: "https://cdn.example.com/c.mp4" }); let isDone = false; net.override["/c1?"] = () => json({ status_code: isDone ? "FINISHED" : "IN_PROGRESS" });
  await p.approve((await p.targets(c.post_id))[0]); expect((await p.targets(c.post_id))[0].status).toBe("publishing"); expect(publishing()).toHaveLength(0);
  isDone = true; await env.DB.prepare("UPDATE targets SET run_at=1 WHERE status='publishing'").run(); await cron(); expect((await p.targets(c.post_id))[0].status).toBe("published"); expect(net.sent.filter((s) => s.url.endsWith("/ig1/media"))).toHaveLength(1);
});

test("scheduled posts go out at their time and can be stopped", async () => {
  const { p, ai } = await ready(["facebook"]), later = String(Date.now() + 3600_000), a = await draft(ai), b = await draft(ai);
  for (const x of [a, b]) await p.approve((await p.targets(x.post_id))[0], { run_at: later }); await cron(); expect(publishing()).toHaveLength(0);
  const [t] = await p.targets(b.post_id); await p.post(`/posts/${t.post_id}/${t.id}/reject`, {}); await env.DB.prepare("UPDATE targets SET run_at=1").run(); await cron();
  expect((await p.targets(a.post_id))[0].status).toBe("published"); expect((await p.targets(b.post_id))[0].status).toBe("rejected"); expect(publishing()).toHaveLength(1);
});

test("media: private addresses, wrong files and uploads", async () => {
  const { p, ai } = await ready(["facebook"]);
  for (const u of ["http://cdn.example.com/a.jpg", "https://127.0.0.1/a.jpg", "https://localhost/a.jpg", "https://[::1]/a.jpg", "https://x.internal/a.jpg", "https://cdn.example.com:8443/a.jpg"]) expect((await draft(ai, { media_url: u })).error).toMatch(/public https/);
  net.override["cdn.example.com/hop"] = () => new Response(null, { status: 302, headers: { location: "https://169.254.169.254/latest" } }); expect((await draft(ai, { media_url: "https://cdn.example.com/hop.jpg" })).error).toMatch(/public https/);
  expect((await draft(ai, { media_url: "https://cdn.example.com/page.html" })).error).toMatch(/Use a JPEG/); expect(await env.DB.prepare("SELECT COUNT(*) n FROM posts").first()).toEqual({ n: 0 });
  const post = await draft(ai), [t] = await p.targets(post.post_id), put = (b: Uint8Array, csrf: string) => p.go(`/posts/${t.post_id}/${t.id}/media`, { method: "PUT", body: b, headers: { "x-csrf": csrf, "content-length": String(b.length) } });
  expect((await put(JPG, "wrong")).status).toBe(403); expect((await put(PNG, await p.csrf())).status).toBe(200); await p.approve((await p.targets(post.post_id))[0]); expect(JSON.parse(publishing()[0]!.body).url).toMatch(/^https:\/\/app\.test\/m\/[\w-]+\.png$/);
});

test("tokens are encrypted, bound to their account and renewed", async () => {
  const { p, ai } = await ready(["instagram", "facebook"]), rows = (await env.DB.prepare("SELECT * FROM accounts").all<any>()).results; expect(JSON.stringify(rows)).not.toMatch(/ig-l|fb-page/);
  await env.DB.prepare("UPDATE accounts SET token_expires_at=? WHERE network='instagram'").bind(Date.now() + 5 * 86400_000).run(); await cron(Date.UTC(2027, 0, 1, 3, 7)); expect(net.sent.some((s) => s.url.includes("refresh_access_token") && s.url.includes("ig-l"))).toBe(true);
  expect((await env.DB.prepare("SELECT token_expires_at t FROM accounts WHERE network='instagram'").first<any>()).t).toBeGreaterThan(Date.now() + 50 * 86400_000);
  await env.DB.prepare("UPDATE accounts SET token=(SELECT token FROM accounts WHERE network='instagram') WHERE network='facebook'").run(); const post = await draft(ai, {}, ["facebook"]); await p.approve((await p.targets(post.post_id))[0]); expect(publishing()).toHaveLength(0);
});

test("plan limits, Meta data deletion and account deletion", async () => {
  const { p, ai } = await ready(["facebook", "threads"]); await env.DB.prepare("UPDATE users SET plan='free'").run();
  const user = (await env.DB.prepare("SELECT id FROM users").first<any>()).id; for (let i = 0; i < 30; i++) await env.DB.prepare("INSERT INTO posts(id,user_id,title,created_via,created_at) VALUES(?,?,'t','x',?)").bind(`p${i}`, user, Date.now()).run(); expect((await draft(ai)).error).toMatch(/30 posts a month/); await env.DB.prepare("DELETE FROM posts WHERE title='t'").run();
  const sign = async (o: object, secret: string) => { const b = (x: Uint8Array) => btoa(String.fromCharCode(...x)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""), pl = b(new TextEncoder().encode(JSON.stringify(o))), k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]); return `${b(new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(pl))))}.${pl}`; };
  const del = (signed_request: string) => hit("/meta/data-deletion", { method: "POST", body: new URLSearchParams({ signed_request }) }); expect((await del(await sign({ user_id: "fbu1" }, "wrong"))).status).toBe(400); expect((await env.DB.prepare("SELECT COUNT(*) n FROM accounts").first<any>()).n).toBe(2);
  expect(await (await del(await sign({ user_id: "fbu1" }, "FACEBOOK-secret"))).json()).toHaveProperty("confirmation_code"); expect((await ai.tool("list_accounts")).accounts.map((a: any) => a.network)).toEqual(["threads"]);
  await draft(ai, { media_url: "https://cdn.example.com/a.jpg" }); expect((await p.post("/settings/delete", { email: "nope@example.com" })).status).toBe(400); expect((await p.post("/settings/delete", { email: "asha@example.com" })).status).toBe(200);
  for (const t of ["users", "accounts", "posts", "targets", "media", "sessions"]) expect(await env.DB.prepare(`SELECT COUNT(*) n FROM ${t}`).first()).toEqual({ n: 0 }); expect((await env.MEDIA.list()).objects).toHaveLength(0); expect((await ai.rpc("tools/list")).status).toBe(401);
});
