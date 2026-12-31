import { beforeEach, afterEach, expect, test, vi } from "vitest";
import { fit, countTags } from "../src/writing";
import { AiApp, APP, CLAUDE, cron, env, fakeInternet, hit, JPG, json, migrate, net, Person, PNG } from "./helpers";

const R2 = env.MEDIA!;
const ALL = ["facebook", "instagram", "threads", "youtube", "linkedin"];
beforeEach(async () => {
  await migrate();
  await env.DB.batch(["targets", "posts", "media", "accounts", "sessions", "oauth_states", "audit", "users"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  env.MEDIA = R2; const old = (await R2.list()).objects.map((o) => o.key); if (old.length) await R2.delete(old); for (const k of (await env.MEDIA_KV.list()).keys) await env.MEDIA_KV.delete(k.name);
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
  await env.DB.prepare("UPDATE accounts SET token_expires_at=? WHERE network='instagram'").bind(Date.now() + 5 * 86400_000).run(); await cron(Date.UTC(2027, 0, 1, 3, 7)); expect(net.sent.some((s) => s.url.includes("set_token_expires_in_60_days=true") && s.url.includes("ig-l"))).toBe(true);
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
  for (const t of ["users", "accounts", "posts", "targets", "media", "sessions"]) expect(await env.DB.prepare(`SELECT COUNT(*) n FROM ${t}`).first()).toEqual({ n: 0 }); expect((await R2.list()).objects).toHaveLength(0); expect((await ai.rpc("tools/list")).status).toBe(401);
});

// ---- The built-in writer ----
const TEXTS = { facebook: "Soft cotton for hot days.", instagram: "Cotton that breathes.\n\n#a #b #c #d #e #f #g", threads: "Cotton or silk in summer? #cotton #saree", youtube: "See the new sarees." };
const fakeAi = (...answers: unknown[]) => { const asked: any[] = []; env.AI = { run: async (model: string, input: any) => { asked.push({ model, input }); const a = answers[Math.min(asked.length, answers.length) - 1]; if (a instanceof Error) throw a; return a; } } as any; return asked; };
const chat = (o: unknown) => ({ choices: [{ message: { content: "```json\n" + JSON.stringify(o) + "\n```" } }] });
const ids = async () => (await env.DB.prepare("SELECT id FROM accounts ORDER BY network").all<any>()).results.map((a) => a.id);
const topic = async (p: Person, words: string, more: [string, string][] = []) => p.go("/posts/write", { method: "POST", body: new URLSearchParams([["csrf", await p.csrf()], ["topic", words], ...(await ids()).map((i) => ["account", i] as [string, string]), ...more]) });
afterEach(() => { delete env.AI; env.WHO_CAN_JOIN = "everyone"; });

test("a few words become one draft per account, within each network's limits, and nothing is sent", async () => {
  const { p } = await ready(["facebook", "instagram", "threads", "youtube"]), asked = fakeAi(chat({ title: "New cotton sarees", video_title: "Cotton sarees for summer", posts: TEXTS }));
  await p.post("/settings/about", { about: "Handmade sarees in Rajkot </textarea><script>", language: "Gujarati", tags: "asha, #asha rajkot" });
  expect(await (await p.go("/settings")).text()).not.toContain("</textarea><script>");
  expect(await (await p.go("/posts/new")).text()).toContain("What is the post about?");
  const r = await topic(p, "cotton sarees", [["link", "https://asha.example/new"]]); expect(r.status).toBe(303);
  const t = await p.targets(r.headers.get("location")!.split("/").pop()!); expect(t.map((x: any) => [x.network, x.status])).toEqual([["facebook", "draft"], ["instagram", "draft"], ["threads", "draft"], ["youtube", "draft"]]);
  expect(countTags(t[1].text)).toBe(5); expect(countTags(t[2].text)).toBe(1); expect(t[3].title).toBe("Cotton sarees for summer");
  const said = asked[0].input.messages.map((m: any) => m.content).join("\n"); for (const w of ["cotton sarees", "Handmade sarees in Rajkot", "Language: Gujarati", "#asha #rajkot", "Never invent prices"]) expect(said).toContain(w); expect(said).not.toContain("asha@example.com"); expect(said).not.toContain("- linkedin");
  await cron(); expect(publishing()).toHaveLength(0);
});
test("the writer tries again once, explains a failure, saves no half post and has a daily limit", async () => {
  const { p } = await ready(["facebook"]), ok = chat({ title: "Hi", posts: { facebook: "Hello" } }), count = async () => (await env.DB.prepare("SELECT COUNT(*) n FROM posts").first<any>()).n;
  let asked = fakeAi(new Error("unknown setting"), ok); expect((await topic(p, "hello")).status).toBe(303); expect(asked).toHaveLength(2); expect(asked[1].input.response_format).toBeUndefined();
  fakeAi({ response: "Sorry, I cannot" }); const bad = await topic(p, "hello"); expect(bad.status).toBe(502); expect(await bad.text()).toContain("could not finish"); expect(await count()).toBe(1);
  fakeAi(ok); for (let i = 0; i < 8; i++) expect((await topic(p, "again")).status).toBe(303); expect((await topic(p, "one more")).status).toBe(429); expect(await count()).toBe(9);
  const q = new Person(); await q.signIn("g2", "ravi@example.com"); expect((await topic(q, "not my accounts")).status).toBe(400); expect(await count()).toBe(9);
  delete env.AI; expect(await (await p.go("/posts/new")).text()).not.toContain("What is the post about?");
});
test("long texts are cut at a sentence; hashtags in Gujarati and Hindi count", () => {
  expect(fit("One two. ".repeat(100), "threads", 30).length).toBeLessThanOrEqual(468); expect(fit("One two. ".repeat(100), "threads", 30)).toMatch(/two\.$/); expect(countTags("#સાડી #साड़ी #saree")).toBe(3);
});
test("a private copy lets in only the people on its list", async () => {
  env.WHO_CAN_JOIN = "asha@example.com, meera@example.com"; expect((await new Person().signIn()).status).toBe(302);
  const r = await new Person().signIn("g9", "stranger@example.com"); expect(r.status).toBe(403); expect(await env.DB.prepare("SELECT COUNT(*) n FROM users").first()).toEqual({ n: 1 });
});
test("Claude and ChatGPT get the business details, the writing rules and a ready-made command", async () => {
  const { p, ai } = await ready(["instagram"]); await p.post("/settings/about", { about: "Sarees in Rajkot", language: "Hindi", tags: "" });
  const l = await ai.tool("list_accounts"); expect(l).toMatchObject({ about_the_business: "Sarees in Rajkot", language: "Hindi" }); expect(l.accounts[0].how_to_write).toContain("never more than 5");
  expect((await ai.rpc("prompts/get", { name: "post", arguments: { about: "Diwali" } })).body.result.messages[0].content.text).toContain("Diwali");
  const d = await ai.tool("create_post", { title: "x", media_url: "https://cdn.example.com/a.jpg", posts: [{ account_id: l.accounts[0].account_id, text: "#1a #2b #3c #4d #5e #6f" }] }); expect(d.posts[0].needs_fixing).toMatch(/5 hashtags/);
});

test("Instagram: the login configuration is used, every ticked account is saved, and Meta's shorter code exchange works too", async () => {
  const p = new Person(); await p.signIn(); const to = new URL((await p.go("/connect/instagram")).headers.get("location")!);
  expect(to.hostname).toBe("www.facebook.com"); expect(to.searchParams.get("config_id")).toBe("ig-config"); expect(to.searchParams.has("scope")).toBe(false);
  net.override["assigned_instagram_accounts"] = () => json({ data: [{ id: "ig1", username: "asha" }, { id: "ig2", username: "asha.home" }] });
  net.override["oauth/access_token"] = (s) => (s.url.includes("redirect_uri") ? json({ error: { message: "bad redirect", code: 100 } }, 400) : json({ access_token: "ig-l" }));
  expect((await p.connect("instagram")).headers.get("location")).toContain("notice=connected");
  expect((await env.DB.prepare("SELECT name, token_expires_at t FROM accounts ORDER BY name").all()).results).toEqual([{ name: "@asha", t: null }, { name: "@asha.home", t: null }]);
  const id = env.INSTAGRAM_CONFIG_ID; delete env.INSTAGRAM_CONFIG_ID; expect((await p.go("/connect/instagram")).status).toBe(404); env.INSTAGRAM_CONFIG_ID = id;
});
test("the help page is open to everyone and shows this copy's own address", async () => {
  const h = await (await hit("/help")).text(); for (const w of [`${APP}/mcp`, "Instagram", "professional", "Post it later"]) expect(h).toContain(w);
});

test("without R2: files are kept in KV, served in parts, posted, limited to 25 MB and cleaned up", async () => {
  delete env.MEDIA; const { p, ai } = await ready(["facebook", "linkedin"]), post = await draft(ai, { media_url: "https://cdn.example.com/a.jpg" }), { key } = (await env.DB.prepare("SELECT key FROM media").first<any>());
  const whole = await hit(`/m/${key}`); expect(whole.headers.get("content-type")).toBe("image/jpeg"); expect(new Uint8Array(await whole.arrayBuffer())).toEqual(JPG);
  for (const [range, from, to] of [["bytes=0-2", 0, 3], ["bytes=40-", 40, 44], ["bytes=-4", 40, 44], ["bytes=2-999", 2, 44]] as const) { const r = await hit(`/m/${key}`, { headers: { range } }); expect(r.status).toBe(206); expect(new Uint8Array(await r.arrayBuffer())).toEqual(JPG.slice(from, to)); expect(r.headers.get("content-range")).toBe(`bytes ${from}-${to - 1}/44`); }
  expect((await hit(`/m/${key}`, { headers: { range: "bytes=99-" } })).status).toBe(416);
  const [t, li] = await p.targets(post.post_id), big = await p.go(`/posts/${t.post_id}/${t.id}/media`, { method: "PUT", body: JPG, headers: { "x-csrf": await p.csrf(), "content-length": String(26 * 1048576), accept: "application/json" } }); expect(big.status).toBe(413); expect(((await big.json()) as any).error).toContain("25 MB"); expect(await (await hit("/help")).text()).toContain("up to 25 MB");
  await p.approve(t); await p.approve(li); expect((await p.targets(post.post_id)).map((x: any) => x.status)).toEqual(["published", "published"]);
  const hour = Date.UTC(2027, 0, 1, 3, 7), files = async () => (await env.MEDIA_KV.list()).keys.length, age = (d: number) => env.DB.batch([env.DB.prepare("UPDATE media SET created_at=?").bind(Date.now() - d * 86400_000), env.DB.prepare("UPDATE targets SET updated_at=?").bind(Date.now() - d * 86400_000)]);
  await age(20); await cron(hour); expect(await files()).toBe(1); await age(31); await env.DB.prepare("UPDATE targets SET status='draft' WHERE id=?").bind(li.id).run(); await cron(hour); expect(await files()).toBe(1);
  await env.DB.prepare("UPDATE targets SET status='rejected'").run(); await cron(hour); expect(await files()).toBe(0); expect((await p.go(`/posts/${post.post_id}`)).status).toBe(200);
  const again = await draft(ai, { media_url: "https://cdn.example.com/a.jpg" }), k2 = (await env.DB.prepare("SELECT key FROM media").first<any>()).key; env.MEDIA = R2; expect((await hit(`/m/${k2}`)).status).toBe(200); expect(again.posts).toHaveLength(2);
});
