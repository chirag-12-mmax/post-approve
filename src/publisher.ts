import type { Account, Env, Media, Post, Target } from "./env";
import { freshToken, needsReconnect } from "./accounts";
import { audit, now } from "./lib/util";
import { NETWORKS } from "./networks";
import { ApiError } from "./networks/types";
import { getFile } from "./store";

const LEASE = 10 * 60_000, MAX_TRIES = 5, MAX_POLLS = 80;

// Takes one approved post one step further. Safe to call at the same time from many places: only one caller gets the lease.
export async function advance(env: Env, targetId: string): Promise<void> {
  for (let i = 0; i < 4; i++) {
    const wait = await once(env, targetId);
    if (wait === null || wait > 5) return; // long waits are picked up by the every-minute run
    await scheduler.wait(wait * 1000);
  }
}
async function once(env: Env, targetId: string): Promise<number | null> {
  const t = await env.DB.prepare("UPDATE targets SET status='publishing',lease_until=?,updated_at=? WHERE id=? AND run_at<=? AND (status='approved' OR (status='publishing' AND lease_until IS NULL)) RETURNING *").bind(now() + LEASE, now(), targetId, now()).first<Target>();
  if (!t) return null;
  const set = (status: string, v: { step?: string; run_at?: number; remote_id?: string; url?: string; error?: string; attempts?: number }) =>
    env.DB.prepare("UPDATE targets SET status=?,lease_until=NULL,step=?,run_at=?,remote_id=?,url=?,error=?,attempts=?,updated_at=? WHERE id=?")
      .bind(status, v.step ?? t.step, v.run_at ?? t.run_at, v.remote_id ?? "", v.url ?? "", (v.error ?? "").slice(0, 500), v.attempts ?? t.attempts, now(), t.id).run();
  const n = NETWORKS[t.network];
  let finalStarted = false;
  try {
    const [a, post, m] = await Promise.all([
      env.DB.prepare("SELECT * FROM accounts WHERE id=? AND user_id=?").bind(t.account_id, t.user_id).first<Account>(),
      env.DB.prepare("SELECT * FROM posts WHERE id=?").bind(t.post_id).first<Post>(),
      t.media_id ? env.DB.prepare("SELECT * FROM media WHERE id=?").bind(t.media_id).first<Media>() : null,
    ]);
    if (!a || !post) throw new ApiError(`${n.name} is no longer connected.`, "auth");
    const step = JSON.parse(t.step) as Record<string, string>;
    delete step.final;
    const out = await n.publish({
      env, remoteId: a.remote_id, token: await freshToken(env, a), title: t.title, text: t.text, link: post.link, step,
      media: m && { kind: m.kind, mime: m.mime, size: m.size, url: `${env.APP_URL}/m/${m.key}`, body: async () => { const o = await getFile(env, m.key); if (!o) throw new ApiError("The picture or video is missing.", "rejected"); return o.body instanceof ArrayBuffer ? new Response(o.body).body! : o.body; } },
      // Written down before the request leaves, so a crash right after it is seen as "unknown", never as "try again".
      final: async () => { await env.DB.prepare("UPDATE targets SET step=? WHERE id=?").bind(JSON.stringify({ ...step, final: "1" }), t.id).run(); finalStarted = true; },
    });
    if (out.done) { await set("published", { remote_id: out.remoteId, url: /^https:\/\//.test(out.url) ? out.url : "", step: "{}" }); await audit(env, t.user_id, "post.published", `${t.network}: ${t.account_name}`); return null; }
    const polls = Number(step.polls ?? 0) + 1;
    if (polls > MAX_POLLS) { await set("failed", { error: `${n.name} took too long to prepare the post.` }); return null; }
    await set("publishing", { step: JSON.stringify({ ...out.step, polls: String(polls) }), run_at: now() + out.waitSeconds * 1000 });
    return out.waitSeconds;
  } catch (e) {
    const err = e instanceof ApiError ? e : null;
    if (!err) console.error("publish error", t.id, e);
    if (finalStarted && (!err || err.uncertain)) { await set("unknown", { error: `${n.name} gave no clear answer, so the post may already be live.` }); return null; }
    if (err?.kind === "auth") { if (t.account_id) await needsReconnect(env, t.account_id); await set("failed", { error: err.message }); return null; }
    if ((!err || err.kind === "temporary") && t.attempts < MAX_TRIES) { await set("publishing", { run_at: now() + 60_000 * 2 ** t.attempts, attempts: t.attempts + 1, error: err?.message ?? "" }); return null; }
    await set("failed", { error: err?.message ?? "Something went wrong while sending." });
    return null;
  }
}

export async function runDue(env: Env) {
  // A lease that ran out means the worker stopped in the middle.
  await env.DB.batch([
    env.DB.prepare("UPDATE targets SET status='unknown',lease_until=NULL,error='The app stopped while sending, so the post may already be live.' WHERE status='publishing' AND lease_until<? AND json_extract(step,'$.final')='1'").bind(now()),
    env.DB.prepare("UPDATE targets SET lease_until=NULL WHERE status='publishing' AND lease_until<?").bind(now()),
  ]);
  const due = (await env.DB.prepare("SELECT id FROM targets WHERE status IN ('approved','publishing') AND lease_until IS NULL AND run_at<=? ORDER BY run_at LIMIT 10").bind(now()).all<{ id: string }>()).results;
  await Promise.all(due.map((d) => advance(env, d.id)));
}
