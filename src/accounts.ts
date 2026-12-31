import type { Account, Env, NetworkId, User } from "./env";
import { planOf } from "./env";
import { audit, id, now, open, seal, UserError } from "./lib/util";
import { NETWORKS } from "./networks";
import { ApiError, type Connected } from "./networks/types";

export const accountsOf = async (env: Env, userId: string) => (await env.DB.prepare("SELECT * FROM accounts WHERE user_id=? ORDER BY network, name").bind(userId).all<Account>()).results;

export async function saveConnected(env: Env, user: User, network: NetworkId, list: Connected[]) {
  const old = await accountsOf(env, user.id), isNew = list.filter((c) => !old.some((o) => o.network === network && o.remote_id === c.remoteId)), max = planOf(user).accounts;
  if (old.length + isNew.length > max) throw new UserError(`Your plan allows ${max} accounts. You have ${old.length} and tried to add ${isNew.length}. Choose fewer, or disconnect one first.`, 409);
  for (const c of list) {
    const accountId = old.find((o) => o.network === network && o.remote_id === c.remoteId)?.id ?? id();
    await env.DB.prepare(`INSERT INTO accounts(id,user_id,network,remote_id,owner_id,name,token,refresh_token,token_expires_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET owner_id=excluded.owner_id,name=excluded.name,token=excluded.token,refresh_token=excluded.refresh_token,token_expires_at=excluded.token_expires_at,status='connected'`)
      .bind(accountId, user.id, network, c.remoteId, c.ownerId, c.name.slice(0, 200), await seal(env, c.token, accountId), c.refresh ? await seal(env, c.refresh, accountId) : null, c.expiresAt ?? null, now()).run();
    await audit(env, user.id, "account.connect", `${network}: ${c.name}`);
  }
}

// A token that is good for the next few minutes, renewed first when it is close to its end.
export async function freshToken(env: Env, a: Account): Promise<string> {
  const n = NETWORKS[a.network], token = await open(env, a.token, a.id);
  if (!a.token_expires_at) return token;
  const left = a.token_expires_at - now();
  if (left > (n.refreshBefore ?? 60_000)) return token;
  if (n.refresh) {
    try {
      const t = await n.refresh(env, { token, refresh: a.refresh_token ? await open(env, a.refresh_token, a.id) : null });
      await env.DB.prepare("UPDATE accounts SET token=?,refresh_token=?,token_expires_at=?,status='connected' WHERE id=?").bind(await seal(env, t.token, a.id), t.refresh ? await seal(env, t.refresh, a.id) : a.refresh_token, t.expiresAt ?? null, a.id).run();
      return t.token;
    } catch (e) { if (left <= 60_000 || (e instanceof ApiError && e.kind === "auth")) { if (e instanceof ApiError && e.kind === "auth") await needsReconnect(env, a.id); throw e; } return token; }
  }
  if (left <= 60_000) { await needsReconnect(env, a.id); throw new ApiError(`${n.name} needs to be connected again.`, "auth"); }
  return token;
}
export const needsReconnect = (env: Env, accountId: string) => env.DB.prepare("UPDATE accounts SET status='reconnect' WHERE id=?").bind(accountId).run();

// Instagram and Threads tokens die after 60 days unless renewed, even when nobody posts.
export async function renewTokens(env: Env) {
  const soon = (await env.DB.prepare("SELECT * FROM accounts WHERE status='connected' AND network IN ('instagram','threads') AND token_expires_at<? ORDER BY token_expires_at LIMIT 10").bind(now() + 15 * 86400_000).all<Account>()).results;
  for (const a of soon) await freshToken(env, a).catch((e) => console.warn("token renewal failed", a.network, a.id, e instanceof ApiError ? e.kind : "error"));
}
