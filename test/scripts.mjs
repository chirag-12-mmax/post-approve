// Runs the owner's commands against a stand-in for Cloudflare's command line tool. No real account is touched.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

const FAKE = `
const fs=require("fs"),a=process.argv.slice(2),f=process.env.STATE,s=JSON.parse(fs.readFileSync(f)),k=a.join(" "),is=(x)=>k.startsWith(x),conf=()=>JSON.parse(fs.readFileSync(a[a.indexOf("-c")+1],"utf8").replace(/^\\/\\/.*/,""));
s.log.push(k);const end=(o,c=0)=>{fs.writeFileSync(f,JSON.stringify(s));if(o!==undefined)console.log(typeof o==="string"?o:JSON.stringify(o));process.exit(c)};
if(is("whoami"))end({loggedIn:true,accounts:s.accounts});
if(is("d1 list"))end(s.d1);if(is("d1 create")){s.d1.push({name:a[2],uuid:"db-"+s.d1.length});end("created")}
if(is("kv namespace list"))end(s.kv);if(is("kv namespace create")){s.kv.push({title:a[3],id:"kv-"+s.kv.length});end("created")}
if(is("r2 bucket create")){if(s.noR2)end("Please enable R2 [code: 10042]",1);if(s.r2)end("already exists, and you own it [code: 10004]",1);s.r2=a[3];end("ok")}
if(is("d1 migrations"))end("applied");if(is("d1 execute"))end([{results:k.includes("asha@")?[{email:"asha@x.in"}]:[]}]);
if(is("deploy")){const c=conf();s.vars=c.vars;s.conf=c;fs.writeFileSync(process.env.WRANGLER_OUTPUT_FILE_PATH,JSON.stringify({type:"deploy",targets:[c.routes?c.routes[0].pattern+" (custom domain)":"https://"+c.name+".asha.workers.dev"]})+"\\n");end("deployed")}
if(is("secret list"))end(Object.keys(s.secrets).map((name)=>({name})));if(is("secret bulk")){Object.assign(s.secrets,JSON.parse(fs.readFileSync(0,"utf8")));end("ok")}
end("unknown "+k,1);`;
// Inside Cloudflare's build the real answers are in the environment. They must not reach these tests.
for (const k of Object.keys(process.env)) if (/^(APP_|CLOUDFLARE_|CF_)/.test(k)) delete process.env[k];
let dir;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "copy-"));
  for (const x of ["scripts", "wrangler.jsonc", ".dev.vars.example", ".gitignore"]) cpSync(join(import.meta.dirname, "..", x), join(dir, x), { recursive: true });
  writeFileSync(join(dir, "fake.cjs"), FAKE); set({ accounts: [{ id: "acc1", name: "Asha" }], d1: [], kv: [], secrets: {}, log: [] });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const state = () => JSON.parse(readFileSync(join(dir, "state.json"))), set = (s) => writeFileSync(join(dir, "state.json"), JSON.stringify(s));
const app = (args, input = "") => { const r = spawnSync(process.execPath, [join(dir, "scripts/app.mjs"), ...args], { input, encoding: "utf8", env: { ...process.env, APP_WRANGLER: join(dir, "fake.cjs"), STATE: join(dir, "state.json") } }); return { ...r, all: r.stdout + r.stderr }; };
const inCloud = (vars) => { writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { check: "node -e 0", test: vars.BAD ? "node -e 'process.exit(1)'" : "node -e 0" } })); const r = spawnSync(process.execPath, [join(dir, "scripts/app.mjs"), "cloud"], { input: "", encoding: "utf8", env: { ...process.env, APP_WRANGLER: join(dir, "fake.cjs"), STATE: join(dir, "state.json"), ...vars } }); return { ...r, all: r.stdout + r.stderr }; };
const answers = (...a) => a.join("\n") + "\n";

test("setup from nothing: storage, free address, key, Google; running it again changes nothing that matters", () => {
  const r = app(["setup"], answers("Asha Posts", "", "free", "Asha Patel, Rajkot", "asha@x.in", "", "", "y", "google-id-1", "google-secret-1"));
  assert.equal(r.status, 0, r.all); const s = state(), key = s.secrets.TOKEN_KEY;
  assert.equal(Buffer.from(key, "base64").length, 32); assert.equal(s.secrets.GOOGLE_CLIENT_SECRET, "google-secret-1");
  assert.equal(s.vars.APP_URL, "https://asha-posts.asha.workers.dev"); assert.equal(s.vars.WHO_CAN_JOIN, "asha@x.in"); assert.equal(s.vars.OPERATOR, "Asha Patel, Rajkot");
  assert.equal(s.conf.d1_databases[0].database_id, "db-0"); assert.equal(s.conf.ai.binding, "AI"); assert.equal(s.conf.account_id, "acc1");
  assert.match(r.stdout, /asha-posts\.asha\.workers\.dev\/connect\/youtube\/callback/); assert.ok(!r.all.includes("google-secret-1")); assert.ok(!r.all.includes(key)); assert.ok(!readFileSync(join(dir, "my-app.json"), "utf8").includes("secret-1"));
  const again = app(["setup"], answers("", "", "", "", "everyone", "")); assert.equal(again.status, 0, again.all); const t = state();
  assert.equal(t.secrets.TOKEN_KEY, key); assert.equal(t.d1.length, 1); assert.equal(t.kv.length, 2); assert.deepEqual(t.conf.r2_buckets, []); assert.equal(t.r2, undefined); assert.equal(t.conf.kv_namespaces.length, 2); assert.equal(t.vars.WHO_CAN_JOIN, "everyone"); assert.equal(t.vars.APP_URL, s.vars.APP_URL);
  // A new computer without my-app.json finds the same database.
  rmSync(join(dir, "my-app.json")); const moved = app(["setup"], answers("Asha Posts", "", "free", "Asha", "asha@x.in", "", "")); assert.equal(moved.status, 0, moved.all); assert.equal(state().d1.length, 1); assert.equal(state().secrets.TOKEN_KEY, key);
});
test("setup with an own domain, wrong answers, and storage that is switched off", () => {
  set({ ...state(), noR2: true }); const first = app(["setup"], answers("Shop", "", "https://bad/", "app.shop.in", "Shop", "not-an-email", "a@b.in", "everyone", "r2")); assert.equal(first.status, 1); assert.match(first.stderr, /R2 storage is not switched on/); assert.equal(first.stdout.match(/not an email/g).length, 1);
  set({ ...state(), noR2: false }); const r = app(["setup"], answers("", "", "", "", "", "", "n")); assert.equal(r.status, 0, r.all); assert.equal(state().vars.APP_URL, "https://app.shop.in"); assert.deepEqual(state().conf.routes, [{ pattern: "app.shop.in", custom_domain: true }]); assert.equal(state().r2, "shop-media"); assert.equal(state().conf.r2_buckets.length, 1); assert.match(app(["setup"], answers("", "", "", "", "", "simple")).stderr, /has to stay on r2/); assert.equal(state().log.filter((x) => x.startsWith("deploy")).length, 1);
});
test("connect, plan and doctor", () => {
  assert.match(app(["connect"]).stderr, /not set up yet/); app(["setup"], answers("Shop", "", "free", "Shop", "a@b.in", "everyone", "", "n"));
  const r = app(["connect", "instagram"], answers("ig-id-123", "ig-secret-1", "ig-config-1")); assert.equal(state().secrets.INSTAGRAM_CONFIG_ID, "ig-config-1"); assert.equal(r.status, 0, r.all); assert.equal(state().secrets.INSTAGRAM_CLIENT_ID, "ig-id-123"); assert.match(r.stdout, /\/meta\/data-deletion/);
  assert.match(app(["plan", "asha@x.in", "pro"]).stdout, /now on the pro plan/); assert.match(app(["plan", "x'; DROP TABLE users;--@a.in", "pro"]).stderr, /Write it like this/);
  set({ ...state(), accounts: [{ id: "other", name: "Other" }] }); assert.match(app(["connect", "threads"]).stderr, /different Cloudflare account/);
});
test("update brings new code, keeps your settings and your own code, and refuses unsafe cases", () => {
  const git = (cwd, ...a) => { const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "init.defaultBranch=main", ...a], { cwd, encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); };
  const main = join(dir, "main"), copy = join(dir, "copy"); mkdirSync(main); for (const x of ["scripts", "wrangler.jsonc", ".gitignore"]) cpSync(join(dir, x), join(main, x), { recursive: true });
  writeFileSync(join(main, "package.json"), JSON.stringify({ name: "x", version: "1.0.0", scripts: { check: "node -e 0", test: "node -e 0" } })); writeFileSync(join(main, "package-lock.json"), JSON.stringify({ name: "x", version: "1.0.0", lockfileVersion: 3, packages: { "": { name: "x", version: "1.0.0" } } })); writeFileSync(join(main, "code.txt"), "one\n");
  git(main, "init"); git(main, "add", "."); git(main, "commit", "-m", "first"); git(dir, "clone", main, copy);
  const here = dir; dir = copy; const env = { STATE: join(here, "state.json"), APP_WRANGLER: join(here, "fake.cjs"), GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t" }, up = () => { const r = spawnSync(process.execPath, [join(copy, "scripts/app.mjs"), "update"], { input: "", encoding: "utf8", env: { ...process.env, ...env } }); return { ...r, all: r.stdout + r.stderr }; }; dir = here;
  writeFileSync(join(copy, "my-app.json"), JSON.stringify({ id: "shop", name: "Shop", owner: "Shop", email: "a@b.in", join: "everyone", url: "https://shop.asha.workers.dev", accountId: "acc1", databaseId: "db-9", kvId: "kv-9", vars: {} }));
  assert.match(up().stdout, /Already the newest/);
  writeFileSync(join(main, "code.txt"), "two\n"); git(main, "commit", "-am", "Better captions"); writeFileSync(join(copy, "mine.txt"), "x"); git(copy, "add", "mine.txt"); git(copy, "commit", "-m", "my own file");
  const r = up(); assert.equal(r.status, 0, r.all); assert.match(r.stdout, /Better captions/); assert.equal(readFileSync(join(copy, "code.txt"), "utf8"), "two\n"); assert.ok(existsSync(join(copy, "mine.txt"))); assert.equal(state().vars.APP_URL, "https://shop.asha.workers.dev"); assert.equal(state().conf.d1_databases[0].database_id, "db-9");
  writeFileSync(join(copy, "code.txt"), "mine\n"); assert.match(up().stderr, /Commit them first/);
  git(copy, "commit", "-am", "mine"); writeFileSync(join(main, "code.txt"), "three\n"); git(main, "commit", "-am", "three"); assert.match(up().stderr, /Nothing was changed/); assert.equal(readFileSync(join(copy, "code.txt"), "utf8"), "mine\n");
});
test("cloud: Cloudflare's build sets everything up without questions, and the next push keeps the data and the key", () => {
  assert.match(inCloud({}).stderr, /APP_EMAIL/); assert.equal(inCloud({ APP_EMAIL: "a@b.in", BAD: "1" }).status, 1); assert.equal(state().log.filter((x) => x.startsWith("deploy")).length, 0);
  const r = inCloud({ APP_EMAIL: "a@b.in" }); assert.equal(r.status, 0, r.all); const s = state(), key = s.secrets.TOKEN_KEY; assert.ok(key); assert.ok(!r.all.includes(key));
  assert.equal(s.vars.WHO_CAN_JOIN, "a@b.in"); assert.equal(s.vars.OPERATOR, "the owner of PostApprove"); assert.equal(s.vars.APP_URL, "https://post-approve.asha.workers.dev"); assert.deepEqual(s.conf.r2_buckets, []);
  rmSync(join(dir, "my-app.json")); const n = inCloud({ APP_EMAIL: "a@b.in", APP_WHO: "everyone", APP_DOMAIN: "app.b.in", APP_OWNER: "B, Surat" }); assert.equal(n.status, 0, n.all); const t = state();
  assert.equal(t.secrets.TOKEN_KEY, key); assert.equal(t.d1.length, 1); assert.equal(t.kv.length, 2); assert.equal(t.vars.APP_URL, "https://app.b.in"); assert.equal(t.vars.WHO_CAN_JOIN, "everyone"); assert.equal(t.vars.OPERATOR, "B, Surat");
});
