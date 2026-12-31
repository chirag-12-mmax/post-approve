import type { Account, Env, Media, Post, Target, User } from "./env";
import { planOf } from "./env";
import { accountsOf } from "./accounts";
import { audit, id, now, UserError } from "./lib/util";
import { NETWORKS, problemWith } from "./networks";

const TEXT_MAX = 10_000;
export type FullTarget = Target & { media: Media | null; account: Account | null; problem: string };
export type FullPost = Post & { targets: FullTarget[] };

export function cleanLink(raw: string | undefined) {
  if (!raw) return "";
  try { const u = new URL(raw); if (["https:", "http:"].includes(u.protocol) && !u.username) return u.href; } catch { /* below */ }
  throw new UserError("The link is not a valid web address.");
}

// Throws when this month's posts are used up.
export async function checkQuota(env: Env, user: User) {
  const month = new Date(); month.setUTCDate(1); month.setUTCHours(0, 0, 0, 0);
  const plan = planOf(user), used = (await env.DB.prepare("SELECT COUNT(*) n FROM posts WHERE user_id=? AND created_at>=?").bind(user.id, month.getTime()).first<{ n: number }>())!.n;
  if (used >= plan.postsPerMonth) throw new UserError(`Your plan allows ${plan.postsPerMonth} posts a month, and they are used up.`, 429);
}
export async function createPost(env: Env, user: User, v: { title: string; link?: string; mediaId?: string | null; via: string; drafts: { accountId: string; text: string; title?: string }[] }): Promise<FullPost> {
  await checkQuota(env, user);
  if (!v.drafts.length) throw new UserError("Choose at least one account.");
  const mine = await accountsOf(env, user.id), post: Post = { id: id(), user_id: user.id, title: v.title.trim().slice(0, 200) || "Untitled post", link: cleanLink(v.link), created_via: v.via.slice(0, 100), created_at: now() };
  if (v.mediaId && !(await env.DB.prepare("SELECT 1 FROM media WHERE id=? AND user_id=?").bind(v.mediaId, user.id).first())) throw new UserError("The picture or video was not found.", 404);
  const seen = new Set<string>(), rows = v.drafts.map((d) => {
    const a = mine.find((x) => x.id === d.accountId);
    if (!a) throw new UserError(`No connected account has the id ${d.accountId}.`, 404);
    if (seen.has(a.id)) throw new UserError(`${a.name} is in the list twice.`);
    seen.add(a.id);
    return env.DB.prepare("INSERT INTO targets(id,post_id,user_id,account_id,network,account_name,title,text,media_id,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)")
      .bind(id(), post.id, user.id, a.id, a.network, a.name, (d.title ?? (NETWORKS[a.network].hasTitle ? post.title.slice(0, 100) : "")).trim().slice(0, 200), d.text.slice(0, TEXT_MAX), v.mediaId ?? null, now());
  });
  await env.DB.batch([env.DB.prepare("INSERT INTO posts(id,user_id,title,link,created_via,created_at) VALUES(?,?,?,?,?,?)").bind(post.id, post.user_id, post.title, post.link, post.created_via, post.created_at), ...rows]);
  await audit(env, user.id, "post.draft", `${post.title} (${post.created_via})`);
  return getPost(env, user.id, post.id);
}

export async function getPost(env: Env, userId: string, postId: string): Promise<FullPost> {
  const post = await env.DB.prepare("SELECT * FROM posts WHERE id=? AND user_id=?").bind(postId, userId).first<Post>();
  if (!post) throw new UserError("This post was not found.", 404);
  const [t, m, a] = await Promise.all([
    env.DB.prepare("SELECT * FROM targets WHERE post_id=? ORDER BY network, account_name").bind(postId).all<Target>(),
    env.DB.prepare("SELECT * FROM media WHERE id IN (SELECT media_id FROM targets WHERE post_id=?)").bind(postId).all<Media>(),
    accountsOf(env, userId),
  ]);
  return { ...post, targets: t.results.map((x) => {
    const media = m.results.find((y) => y.id === x.media_id) ?? null, account = a.find((y) => y.id === x.account_id) ?? null;
    const problem = !account ? "This account is no longer connected." : account.status !== "connected" ? "Connect this account again first." : problemWith(NETWORKS[x.network], { title: x.title, text: x.text, link: post.link, media });
    return { ...x, media, account, problem };
  }) };
}
export async function listPosts(env: Env, userId: string, limit = 30) {
  return (await env.DB.prepare(`SELECT p.*, COUNT(t.id) total, SUM(t.status='draft') drafts, SUM(t.status='published') published, SUM(t.status IN ('approved','publishing')) sending, SUM(t.status IN ('failed','unknown')) problems
    FROM posts p LEFT JOIN targets t ON t.post_id=p.id WHERE p.user_id=? GROUP BY p.id ORDER BY p.created_at DESC LIMIT ?`).bind(userId, limit).all<Post & { total: number; drafts: number; published: number; sending: number; problems: number }>()).results;
}

// Only drafts can change. Each change raises the version, which cancels any approval page opened before it.
export async function editTarget(env: Env, userId: string, targetId: string, v: { text?: string; title?: string; mediaId?: string }) {
  if (v.mediaId && !(await env.DB.prepare("SELECT 1 FROM media WHERE id=? AND user_id=?").bind(v.mediaId, userId).first())) throw new UserError("The picture or video was not found.", 404);
  const r = await env.DB.prepare("UPDATE targets SET text=COALESCE(?,text),title=COALESCE(?,title),media_id=COALESCE(?,media_id),version=version+1,updated_at=? WHERE id=? AND user_id=? AND status='draft'")
    .bind(v.text?.slice(0, TEXT_MAX) ?? null, v.title?.trim().slice(0, 200) ?? null, v.mediaId ?? null, now(), targetId, userId).run();
  if (!r.meta.changes) throw new UserError("Only a draft can be changed. This post was already approved, sent or rejected.", 409);
}

// The one door to publishing. Called only from the signed-in web page, never from the AI connector.
export async function approveTarget(env: Env, userId: string, postId: string, targetId: string, v: { version: number; text: string; title: string; runAt?: number }) {
  const post = await getPost(env, userId, postId), t = post.targets.find((x) => x.id === targetId);
  if (!t) throw new UserError("This post was not found.", 404);
  if (v.runAt !== undefined && (!Number.isFinite(v.runAt) || v.runAt < now() - 60_000 || v.runAt > now() + 180 * 86400_000)) throw new UserError("Choose a time in the next 180 days.");
  const text = v.text.slice(0, TEXT_MAX), title = v.title.trim().slice(0, 200);
  if (!t.account || t.account.status !== "connected") throw new UserError(t.problem, 409);
  const problem = problemWith(NETWORKS[t.network], { title, text, link: post.link, media: t.media });
  if (problem) throw new UserError(problem);
  // Same text, same picture, same version as on the person's screen, and only once.
  const r = await env.DB.prepare("UPDATE targets SET text=?,title=?,status='approved',approved_at=?,run_at=?,attempts=0,step='{}',error='',updated_at=? WHERE id=? AND user_id=? AND status='draft' AND version=?")
    .bind(text, title, now(), v.runAt ?? now(), now(), targetId, userId, v.version).run();
  if (!r.meta.changes) throw new UserError("This draft changed or was already handled after you opened the page. Check it again.", 409);
  await audit(env, userId, "post.approve", `${t.network}: ${t.account_name} · ${post.title}`);
}
export async function rejectTarget(env: Env, userId: string, targetId: string) {
  // A scheduled post can still be stopped; one that is being sent cannot.
  const r = await env.DB.prepare("UPDATE targets SET status='rejected',updated_at=? WHERE id=? AND user_id=? AND status IN ('draft','approved')").bind(now(), targetId, userId).run();
  if (!r.meta.changes) throw new UserError("This post can no longer be stopped.", 409);
  await audit(env, userId, "post.reject", targetId);
}
// Failed, unclear and rejected posts go back to draft, so sending again always needs a new approval.
export async function reopenTarget(env: Env, userId: string, targetId: string) {
  const r = await env.DB.prepare("UPDATE targets SET status='draft',version=version+1,step='{}',error='',approved_at=NULL,run_at=NULL,updated_at=? WHERE id=? AND user_id=? AND status IN ('failed','unknown','rejected')").bind(now(), targetId, userId).run();
  if (!r.meta.changes) throw new UserError("This post cannot be reopened.", 409);
}
