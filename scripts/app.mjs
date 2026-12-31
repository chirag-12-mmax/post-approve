#!/usr/bin/env node
// Everything the owner of a copy needs: setup, connect, update, doctor, plan. Uses only Node and the project's own Wrangler.
// Your answers are kept in my-app.json, which Git ignores. That is why an update can never overwrite them.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), ".."), MINE = join(ROOT, "my-app.json"), CONFIG = join(ROOT, "wrangler.app.jsonc");
process.chdir(ROOT);
const WRANGLER = process.env.APP_WRANGLER ?? join(ROOT, "node_modules/wrangler/bin/wrangler.js");
const say = (s = "") => console.log(s), step = (s) => say(`\n▸ ${s}`);
class Stop extends Error {}
const stop = (m) => { throw new Stop(m); };

// ---- Questions ----
let typed = null;
async function ask(question, { def = "", check = () => "", secret = false } = {}) {
  for (;;) {
    const line = `${question}${def ? ` [${def}]` : ""}: `;
    let answer;
    if (!process.stdin.isTTY) typed ??= readFileSync(0, "utf8").split(/\r?\n/);
    if (typed) { if (!typed.length) stop("An answer is missing. Run this in a terminal window."); process.stdout.write(line + "\n"); answer = typed.shift(); }
    else answer = await new Promise((ok, no) => {
      const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
      rl.on("SIGINT", () => { rl.close(); no(new Stop("Stopped. Run the same command to continue.")); });
      rl.question(line, (a) => { rl.close(); if (secret) process.stdout.write("\n"); ok(a); });
      // Secrets are not shown while typing or pasting.
      if (secret) rl._writeToOutput = () => {};
    });
    answer = answer.trim() || def;
    const wrong = check(answer);
    if (!wrong) return answer;
    say(`  ${wrong}`);
    if (typed && !typed.length) stop(wrong);
  }
}
const yes = async (q, def = "y") => /^y/i.test(await ask(`${q} (y/n)`, { def }));

// ---- Wrangler ----
function wrangler(args, { input, show = false, okay = null } = {}) {
  const r = spawnSync(process.execPath, [WRANGLER, ...args], { encoding: "utf8", input, stdio: show ? "inherit" : ["pipe", "pipe", "pipe"], maxBuffer: 1 << 26, env: { ...process.env, ...(show ? {} : { NO_COLOR: "1" }), WRANGLER_SEND_METRICS: "false", ...(okay?.env) } });
  const out = r.stdout ?? "", err = r.stderr ?? "";
  if (r.status !== 0 && !(okay?.error?.test(out + err))) stop(show ? "Cloudflare did not accept that. The reason is shown above. Fix it and run the same command again." : `Cloudflare did not accept "${args.slice(0, 3).join(" ")}":\n${(err + out).trim().slice(-1500)}`);
  return out;
}
// Wrangler can print a notice before its JSON.
const jsonFrom = (s) => { const i = s.search(/[[{]\s*["{\]}]/); try { return JSON.parse(s.slice(i)); } catch { return stop(`Cloudflare gave an answer this script does not understand:\n${s.slice(0, 500)}`); } };
const withConfig = (args) => [...args, "-c", CONFIG];
function run(cmd, args) { const r = spawnSync(cmd, args, { stdio: "inherit", shell: process.platform === "win32" }); if (r.status !== 0) stop(`"${cmd} ${args.join(" ")}" did not finish. Nothing was put online.`); }

const load = () => (existsSync(MINE) ? JSON.parse(readFileSync(MINE, "utf8")) : null);
const save = (m) => writeFileSync(MINE, JSON.stringify(m, null, 2) + "\n");
const mine = () => load() ?? stop("This copy is not set up yet. Run: npm run setup");
const PLACEHOLDER = "https://not-set-yet.invalid";

// The live configuration = the project's wrangler.jsonc + your answers.
function writeConfig(m) {
  const base = JSON.parse(stripComments(readFileSync(join(ROOT, "wrangler.jsonc"), "utf8")));
  const c = { ...base, name: m.id, account_id: m.accountId, ai: { binding: "AI" },
    vars: { ...base.vars, APP_URL: m.url || PLACEHOLDER, APP_NAME: m.name, OPERATOR: m.owner, SUPPORT_EMAIL: m.email, WHO_CAN_JOIN: m.join, ...m.vars },
    d1_databases: [{ binding: "DB", database_name: m.id, database_id: m.databaseId, migrations_dir: "migrations" }],
    kv_namespaces: [{ binding: "OAUTH_KV", id: m.kvId }, { binding: "MEDIA_KV", id: m.mediaKvId }], r2_buckets: m.storage === "r2" ? [{ binding: "MEDIA", bucket_name: `${m.id}-media` }] : [] };
  if (m.domain) { c.routes = [{ pattern: m.domain, custom_domain: true }]; c.workers_dev = false; }
  writeFileSync(CONFIG, `// Made by scripts/app.mjs from wrangler.jsonc and my-app.json. Do not edit: change those instead.\n${JSON.stringify(c, null, 2)}\n`);
}
function stripComments(s) {
  let out = "", str = false;
  for (let i = 0; i < s.length; i++) {
    if (str) { out += s[i]; if (s[i] === "\\") out += s[++i]; else if (s[i] === '"') str = false; }
    else if (s[i] === '"') { str = true; out += s[i]; }
    else if (s.startsWith("//", i)) { while (i < s.length && s[i] !== "\n") i++; out += "\n"; }
    else if (s.startsWith("/*", i)) i = s.indexOf("*/", i) + 1;
    else out += s[i];
  }
  return out.replace(/,(\s*[\]}])/g, "$1");
}

async function signIn(m) {
  let who = jsonFrom(wrangler(["whoami", "--json"], { okay: { error: /loggedIn/ } }));
  if (!who.loggedIn) {
    step("Sign in to Cloudflare. A browser window opens; a free account is enough.");
    wrangler(["login"], { show: true });
    who = jsonFrom(wrangler(["whoami", "--json"], { okay: { error: /loggedIn/ } }));
    if (!who.loggedIn) stop("Cloudflare sign-in did not finish. Run the same command again.");
  }
  const list = who.accounts ?? [];
  if (!list.length || list.some((a) => a.id === m.accountId)) return;
  if (m.accountId) stop("You are signed in to a different Cloudflare account than the one this app uses. Run: npx wrangler logout");
  if (list.length === 1) { m.accountId = list[0].id; return; }
  say("\nWhich Cloudflare account?"); list.forEach((a, i) => say(`  ${i + 1}. ${a.name}`));
  m.accountId = list[Number(await ask("Number", { check: (v) => (list[Number(v) - 1] ? "" : "Choose a number from the list.") })) - 1].id;
}

function deploy(m) {
  writeConfig(m);
  // Tables first: new code may need them, and old code keeps working with them.
  step("Preparing the database"); wrangler(withConfig(["d1", "migrations", "apply", "DB", "--remote", "--force"]));
  step("Putting the app online");
  const dir = mkdtempSync(join(tmpdir(), "app-")), log = join(dir, "out.ndjson");
  try {
    wrangler(withConfig(["deploy"]), { show: true, okay: { env: { WRANGLER_OUTPUT_FILE_PATH: log } } });
    const done = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((x) => x.type === "deploy") : null;
    return (done?.targets ?? []).map((t) => /(?:https:\/\/)?([\w.-]+\.workers\.dev)/.exec(t)?.[1]).find(Boolean);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const secrets = () => jsonFrom(wrangler(withConfig(["secret", "list", "--format", "json"]))).map((s) => s.name);
const putSecrets = (o) => wrangler(withConfig(["secret", "bulk"]), { input: JSON.stringify(o) });

// ---- npm run setup ----
async function setup() {
  const m = load() ?? { vars: {} };
  say("This puts your own copy online. Press Enter to accept the value in [brackets]. You can run it again at any time to change an answer.");
  await signIn(m);
  step("A few questions");
  m.name = await ask("Name people will see", { def: m.name ?? "PostApprove", check: (v) => (v.length <= 40 ? "" : "Use 40 characters or fewer.") });
  if (!m.id) m.id = await ask("Short id, used in the free address", { def: m.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "post-approve", check: (v) => (/^[a-z][a-z0-9-]{1,40}[a-z0-9]$/.test(v) ? "" : "Use small English letters, numbers and dashes, starting with a letter.") });
  const old = m.domain || (m.id && m.url ? "free" : "");
  const address = (await ask("Your own domain, such as app.mysite.com (it must be in this Cloudflare account), or \"free\"", { def: old || "free", check: (v) => (v === "free" || /^(?!-)([a-z0-9-]+\.)+[a-z]{2,}$/i.test(v) ? "" : "Write only the name, without https:// or a slash.") })).toLowerCase();
  if (m.url && address !== old) say("  The address changes: update the callback addresses at Google, Meta and LinkedIn too. `npm run connect` shows them.");
  if (address === "free") { if (m.domain) { delete m.domain; delete m.url; } } else { m.domain = address; m.url = `https://${address}`; }
  m.owner = await ask("Legal name and city of who runs it (shown on the privacy page)", { def: m.owner, check: (v) => (v ? "" : "This is needed: Google and Meta check it.") });
  const isEmail = (v) => (/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(v) ? "" : "That is not an email address.");
  m.email = await ask("Contact email (shown to visitors)", { def: m.email, check: isEmail });
  m.join = await ask("Who may sign in? \"everyone\", or Google emails separated by commas", { def: m.join ?? m.email, check: (v) => (v === "everyone" ? "" : v.split(",").map((x) => isEmail(x.trim())).find(Boolean) ?? "") });
  say("  Pictures and videos can be kept in two ways:\n    simple  free, no card. Videos up to 25 MB; pictures of finished posts are removed here after 30 days\n    r2      videos up to 95 MB and 10 GB free, but Cloudflare asks for a card");
  const was = m.storage; m.storage = await ask("Which one, \"simple\" or \"r2\"", { def: m.storage ?? "simple", check: (v) => (["simple", "r2"].includes(v) ? "" : "Write simple or r2.") });
  if (was === "r2" && m.storage === "simple" && m.r2Ready) stop("Files that are already in R2 would no longer be found, so this copy has to stay on r2.");
  save(m);

  storage(m);
  online(m);
  if (!secrets().includes("GOOGLE_CLIENT_ID")) { say("\nPeople sign in with Google, so that comes first."); if (await yes("Set up Google now?")) await connect("google"); }
  say("\nNext: npm run connect   adds Facebook, Instagram, Threads and LinkedIn\n      npm run doctor    shows what is ready and what is missing\n\nEvery step is explained in docs/SETUP.md");
}
// Finds this copy's database and storage by name, or creates them.
function storage(m) {
  step("Creating the database and storage in your Cloudflare account");
  const dbs = () => jsonFrom(wrangler(["d1", "list", "--json"], cf(m))).find((d) => d.name === m.id)?.uuid;
  m.databaseId = dbs() ?? (wrangler(["d1", "create", m.id, "--update-config=false"], cf(m)), dbs()) ?? stop("The database was not created. Try again.");
  const kv = (name) => { const find = () => jsonFrom(wrangler(["kv", "namespace", "list"], cf(m))).find((k) => k.title === name)?.id; return find() ?? (wrangler(["kv", "namespace", "create", name, "--update-config=false"], cf(m)), find()) ?? stop("The storage was not created. Try again."); };
  m.kvId = kv(`${m.id}-oauth`); m.mediaKvId = kv(`${m.id}-files`);
  save(m);
  if (m.storage === "r2") try { wrangler(["r2", "bucket", "create", `${m.id}-media`, "--update-config=false"], { okay: { ...cf(m).okay, error: /already (exists|own)|10004/i } }); }
  catch (e) { if (/enable R2|10042|10136/i.test(e.message)) stop("R2 storage is not switched on yet. Open dash.cloudflare.com → Storage & databases → R2 → turn it on (free allowance; it asks for a card), then run: npm run setup. Or run it and choose \"simple\": that needs no card."); throw e; }
  if (m.storage === "r2") { m.r2Ready = true; save(m); }

}
function online(m) {
  const free = deploy(m);
  if (!m.url) {
    if (!free) stop("The app is online but its address was not reported. Open dash.cloudflare.com → Workers, copy the address, and put it in my-app.json as \"url\". Then run: npm run deploy");
    m.url = `https://${free}`; save(m); step(`Your address is ${m.url}. Saving it in the app`); deploy(m);
  }
  // Made once and never replaced: it unlocks every connected account.
  if (!secrets().includes("TOKEN_KEY")) putSecrets({ TOKEN_KEY: randomBytes(32).toString("base64") });
  say(`\n✓ Online: ${m.url}`);
}
const cf = (m) => ({ okay: { env: m.accountId ? { CLOUDFLARE_ACCOUNT_ID: m.accountId } : {} } });

// ---- npm run cloud ----
// Runs inside Cloudflare's own build (Workers Builds), so no terminal is needed. The answers come from build variables.
function cloud() {
  const v = process.env, email = v.APP_EMAIL?.trim();
  if (!email) stop("Add the build variable APP_EMAIL (your email). See docs/SETUP.md, part 2.");
  const name = v.APP_NAME?.trim() || "PostApprove";
  const m = { vars: v.APP_AI_MODEL ? { AI_MODEL: v.APP_AI_MODEL } : {}, name, id: v.APP_ID?.trim() || "post-approve", owner: v.APP_OWNER?.trim() || `the owner of ${name}`, email, join: v.APP_WHO?.trim() || email, storage: v.APP_STORAGE === "r2" ? "r2" : "simple" };
  if (v.APP_DOMAIN?.trim()) { m.domain = v.APP_DOMAIN.trim().toLowerCase(); m.url = `https://${m.domain}`; }
  const list = jsonFrom(wrangler(["whoami", "--json"], { okay: { error: /loggedIn/ } })).accounts ?? [];
  m.accountId = v.CLOUDFLARE_ACCOUNT_ID || (list.length === 1 ? list[0].id : stop("Add the build variable CLOUDFLARE_ACCOUNT_ID."));
  step("Checking the code"); run("npm", ["run", "check"]); run("npm", ["test"]);
  storage(m); online(m);
}

// ---- npm run connect ----
const SERVICES = {
  google: { name: "Google sign-in and YouTube", key: "GOOGLE", back: ["/login/callback", "/connect/youtube/callback"], open: "https://console.cloud.google.com/", how: ["Make a project. Search for \"YouTube Data API v3\" and turn it on.", "Google Auth Platform → fill in Branding, and choose External under Audience.", "Google Auth Platform → Clients → Create client → Web application.", "Google shows the secret only once. Keep that window open until you have pasted it here."] },
  facebook: { name: "Facebook Pages", key: "FACEBOOK", back: ["/connect/facebook/callback"], open: "https://developers.facebook.com/apps/", how: ["Make an app in your business portfolio with the use case \"Manage everything on your Page\".", "Customize it: add pages_manage_posts and pages_read_engagement.", "Its id and secret are under App settings → Basic."], meta: true },
  instagram: { name: "Instagram", key: "INSTAGRAM", back: ["/connect/instagram/callback"], open: "https://developers.facebook.com/apps/", how: ["In the same Meta app, add the use case \"Manage messaging & content on Instagram\".", "Customize → API setup with Unified login → Create new configuration. Keep instagram_basic and instagram_content_publish.", "Id and secret are the Meta app's own: App settings → Basic. The configuration id is the config_id in the Login URL."], extra: ["INSTAGRAM_CONFIG_ID", "Configuration id"], meta: true },
  threads: { name: "Threads", key: "THREADS", back: ["/connect/threads/callback"], open: "https://developers.facebook.com/apps/", how: ["In the same Meta app, add the Threads use case.", "Threads has its own id and secret."], meta: true },
  linkedin: { name: "LinkedIn", key: "LINKEDIN", back: ["/connect/linkedin/callback"], open: "https://www.linkedin.com/developers/apps", how: ["Make an app.", "Products: add \"Share on LinkedIn\" and \"Sign In with LinkedIn using OpenID Connect\"."] },
};
async function connect(which) {
  const m = mine(); if (!m.url) stop("Finish npm run setup first."); writeConfig(m); await signIn(m);
  const ids = Object.keys(SERVICES);
  if (!which) { const have = secrets(); say("\nWhat do you want to connect?"); ids.forEach((id, i) => say(`  ${i + 1}. ${SERVICES[id].name}${have.includes(`${SERVICES[id].key}_CLIENT_SECRET`) ? "  ✓ ready" : ""}`)); which = ids[Number(await ask("Number", { check: (v) => (ids[Number(v) - 1] ? "" : "Choose a number from the list.") })) - 1]; }
  const s = SERVICES[which] ?? stop(`Choose one of: ${ids.join(", ")}`);
  step(s.name); say(`  Open ${s.open}`); s.how.forEach((h, i) => say(`  ${i + 1}. ${h}`));
  say("  Copy these into its redirect (callback) addresses, exactly:"); s.back.forEach((b) => say(`     ${m.url}${b}`));
  if (s.meta) say(`  Where Meta asks:\n     Deauthorize      ${m.url}/meta/deauthorize\n     Data deletion    ${m.url}/meta/data-deletion\n     Privacy policy   ${m.url}/privacy\n     Terms            ${m.url}/terms`);
  say("\nPaste the values here. They go straight to Cloudflare, encrypted. Nothing is saved on this computer.");
  const some = (v) => (/^\S{6,}$/.test(v) ? "" : "That does not look right. Copy it again without spaces.");
  const id = await ask("Client id (app id)", { check: some }), secret = await ask("Client secret (nothing is shown while you paste)", { check: some, secret: true });
  const more = s.extra ? { [s.extra[0]]: await ask(s.extra[1], { check: some }) } : {};
  putSecrets({ [`${s.key}_CLIENT_ID`]: id, [`${s.key}_CLIENT_SECRET`]: secret, ...more });
  say(`\n✓ ${s.name} is ready. Try it: ${m.url}/dashboard`);
}

// ---- npm run deploy / update / doctor / plan ----
async function putOnline() {
  const m = mine(); await signIn(m);
  step("Checking the code"); run("npm", ["run", "check"]); run("npm", ["test"]);
  deploy(m); say(`\n✓ Online: ${m.url}`);
}
async function update() {
  mine();
  const git = (...a) => { const r = spawnSync("git", a, { encoding: "utf8" }); return { ok: r.status === 0, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() }; };
  if (!git("rev-parse", "--git-dir").ok) stop("This folder was downloaded as a ZIP, so it cannot update itself. Download the new version, copy my-app.json into it, then run: npm install && npm run deploy");
  if (git("status", "--porcelain", "--untracked-files=no").out) stop("You changed files of the project. Commit them first (git commit -am \"my changes\"), then run: npm run update");
  // A fork keeps the original under the name "upstream"; a plain copy has only "origin".
  const from = git("remote").out.split("\n").includes("upstream") ? "upstream" : "origin", before = git("rev-parse", "HEAD").out;
  step(`Getting the newest version from ${from}`);
  const got = git("fetch", from, "main"); if (!got.ok) stop(`Git could not get it:\n${got.err}`);
  if (!git("merge", "--no-edit", "FETCH_HEAD").ok) { git("merge", "--abort"); stop("Your own code changes and the new version touch the same lines. Nothing was changed. Ask a developer, or Claude, to merge them."); }
  const news = git("log", "--format=  · %s", "--no-merges", `${before}..HEAD`).out;
  if (!news) { say("\n✓ Already the newest version."); return; }
  say(`\nNew:\n${news}`);
  run("npm", ["ci"]);
  // Continue with the new version of this script.
  run(process.execPath, [join(ROOT, "scripts/app.mjs"), "deploy"]);
}
async function doctor() {
  const m = mine(); await signIn(m); writeConfig(m);
  const have = secrets(), line = (ok, t, fix = "") => say(`  ${ok ? "✓" : "✗"} ${t}${ok || !fix ? "" : `  →  ${fix}`}`);
  const get = async (p, o) => { try { return (await fetch(m.url + p, { redirect: "manual", signal: AbortSignal.timeout(15000), ...o })).status; } catch { return 0; } };
  step(`${m.name} · ${m.url}`);
  line((await get("/privacy")) === 200, "The website answers", "npm run deploy (a new domain can need a few minutes)");
  line((await get("/mcp", { method: "POST" })) === 401, "The Claude/ChatGPT connector answers and asks for sign-in", "npm run deploy");
  line(have.includes("TOKEN_KEY"), "The encryption key is set", "npm run setup");
  say(); for (const [id, s] of Object.entries(SERVICES)) line(have.includes(`${s.key}_CLIENT_ID`) && have.includes(`${s.key}_CLIENT_SECRET`) && (!s.extra || have.includes(s.extra[0])), s.name, `npm run connect -- ${id}`);
  say(`\n  Sign-in is open to: ${m.join}\n  Connector address:  ${m.url}/mcp`);
}
async function plan(email, name) {
  if (!/^[^\s@']+@[^\s@']+$/.test(email ?? "") || !/^[a-z]+$/.test(name ?? "")) stop("Write it like this: npm run plan -- customer@example.com pro");
  const m = mine(); await signIn(m); writeConfig(m);
  const r = jsonFrom(wrangler(withConfig(["d1", "execute", "DB", "--remote", "--json", "--yes", "--command", `UPDATE users SET plan='${name}' WHERE lower(email)='${email.toLowerCase()}' RETURNING email`])));
  say(r[0]?.results?.length ? `✓ ${email} is now on the ${name} plan.` : `Nobody has signed in with ${email} yet.`);
}
// Local trial without any account: makes the settings file once.
function local() {
  const f = join(ROOT, ".dev.vars"); if (existsSync(f)) return;
  writeFileSync(f, readFileSync(join(ROOT, ".dev.vars.example"), "utf8").replace('TOKEN_KEY=""', `TOKEN_KEY="${randomBytes(32).toString("base64")}"`), { mode: 0o600 });
}

const [cmd, ...args] = process.argv.slice(2);
try {
  if (Number(process.versions.node.split(".")[0]) < 22) stop("Node.js 22 or newer is needed: https://nodejs.org");
  if (!existsSync(WRANGLER)) stop("Run this first: npm install");
  await ({ setup, cloud, connect, deploy: putOnline, update, doctor, plan, local }[cmd] ?? (() => stop("Use one of: npm run setup, cloud, connect, deploy, update, doctor, plan")))(...args);
} catch (e) { if (!(e instanceof Stop)) throw e; console.error(`\n✗ ${e.message}`); process.exitCode = 1; }
