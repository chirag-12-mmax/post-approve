import { ApiError, call, inSeconds, query, withLink, type Network } from "./types";

// Instagram professional (Business or Creator) accounts, through Meta's Unified Login. No Facebook Page needed.
// Meta apps made since late 2026 cannot use the older "Instagram Login" with its own id and secret.
// INSTAGRAM_CLIENT_ID and _SECRET are the Meta app's id and secret; INSTAGRAM_CONFIG_ID names the login configuration made there.
const G = "https://graph.facebook.com";
export const instagram: Network = {
  id: "instagram", name: "Instagram", accountWord: "professional account", maxText: 2200,
  credentials: (e) => ({ id: e.INSTAGRAM_CONFIG_ID && e.INSTAGRAM_CLIENT_ID, secret: e.INSTAGRAM_CLIENT_SECRET }),
  // The permissions are part of the configuration, so no scope is sent.
  authorizeUrl: (e, a) => query("https://www.facebook.com/dialog/oauth", {
    client_id: e.INSTAGRAM_CLIENT_ID!, config_id: e.INSTAGRAM_CONFIG_ID!, redirect_uri: a.redirect, state: a.state, response_type: "code", prompt: "login",
  }),
  async connect(e, a) {
    const g = `${G}/${e.META_VERSION}`, app = { client_id: e.INSTAGRAM_CLIENT_ID!, client_secret: e.INSTAGRAM_CLIENT_SECRET!, code: a.code };
    // Meta's guide leaves redirect_uri out here, while its general login rules ask for it. Try both.
    const t = (await call("Instagram", query(`${g}/oauth/access_token`, { ...app, redirect_uri: a.redirect })).catch((x) => { if (x instanceof ApiError && x.kind === "rejected") return call("Instagram", query(`${g}/oauth/access_token`, app)); throw x; })).data;
    const auth = { headers: { authorization: `Bearer ${t.access_token}` } };
    // One token covers every account the person ticked.
    const [me, list] = await Promise.all([call("Instagram", `${g}/me?fields=id`, auth), call("Instagram", `${g}/me/assigned_instagram_accounts?fields=id,username&limit=100`, auth)]);
    return ((list.data.data ?? []) as any[]).map((x) => ({ remoteId: String(x.id), ownerId: String(me.data.id), name: `@${x.username ?? x.id}`, token: t.access_token, expiresAt: inSeconds(t.expires_in) }));
  },
  refreshBefore: 15 * 86400_000,
  // Needed only when the configuration makes tokens that expire.
  async refresh(e, t) {
    const r = (await call("Instagram", query(`${G}/${e.META_VERSION}/oauth/access_token`, { grant_type: "fb_exchange_token", client_id: e.INSTAGRAM_CLIENT_ID!, client_secret: e.INSTAGRAM_CLIENT_SECRET!, set_token_expires_in_60_days: "true", fb_exchange_token: t.token }))).data;
    return { token: r.access_token, expiresAt: inSeconds(r.expires_in) };
  },
  problem: (d) => !d.media ? "Instagram needs a picture or a video." : d.media.kind === "image" && d.media.mime !== "image/jpeg" ? "Instagram accepts only JPEG pictures." : (d.text.match(/#[\p{L}\p{M}\p{N}_]+/gu)?.length ?? 0) > 5 ? "Instagram allows 5 hashtags. Remove some." : "",
  async publish(j) {
    const base = `${G}/${j.env.META_VERSION}`, headers = { authorization: `Bearer ${j.token}` };
    if (!j.step.container) {
      const caption = withLink(j.text, j.link);
      const { data } = await call("Instagram", `${base}/${j.remoteId}/media`, { method: "POST", headers, json: j.media!.kind === "video" ? { media_type: "REELS", video_url: j.media!.url, caption } : { image_url: j.media!.url, caption } });
      return { done: false, step: { container: String(data.id) }, waitSeconds: j.media!.kind === "video" ? 30 : 3 };
    }
    const { status_code: s } = (await call("Instagram", `${base}/${j.step.container}?fields=status_code`, { headers })).data;
    if (s === "ERROR" || s === "EXPIRED") throw new ApiError("Instagram could not process the picture or video. Check its size and shape.", "rejected");
    if (s !== "FINISHED") return { done: false, step: j.step, waitSeconds: 30 };
    await j.final();
    const { data } = await call("Instagram", `${base}/${j.remoteId}/media_publish`, { method: "POST", headers, json: { creation_id: j.step.container } });
    const link = await call("Instagram", `${base}/${data.id}?fields=permalink`, { headers }).then((r) => r.data.permalink, () => "");
    return { done: true, remoteId: String(data.id), url: link ?? "" };
  },
};
