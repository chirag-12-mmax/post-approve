import { ApiError, call, inSeconds, query, withLink, type Network } from "./types";

// Instagram professional (Business or Creator) accounts, through Instagram Login. No Facebook Page needed.
const G = "https://graph.instagram.com";
export const instagram: Network = {
  id: "instagram", name: "Instagram", accountWord: "professional account", maxText: 2200,
  credentials: (e) => ({ id: e.INSTAGRAM_CLIENT_ID, secret: e.INSTAGRAM_CLIENT_SECRET }),
  authorizeUrl: (e, a) => query("https://www.instagram.com/oauth/authorize", {
    client_id: e.INSTAGRAM_CLIENT_ID!, redirect_uri: a.redirect, state: a.state, response_type: "code", scope: "instagram_business_basic,instagram_business_content_publish",
  }),
  async connect(e, a) {
    const r = (await call("Instagram", "https://api.instagram.com/oauth/access_token", { method: "POST", form: { client_id: e.INSTAGRAM_CLIENT_ID!, client_secret: e.INSTAGRAM_CLIENT_SECRET!, grant_type: "authorization_code", redirect_uri: a.redirect, code: a.code } })).data;
    const short = r.data?.[0] ?? r;
    const long = (await call("Instagram", query(`${G}/access_token`, { grant_type: "ig_exchange_token", client_secret: e.INSTAGRAM_CLIENT_SECRET!, access_token: short.access_token }))).data;
    const me = (await call("Instagram", `${G}/${e.META_VERSION}/me?fields=user_id,username`, { headers: { authorization: `Bearer ${long.access_token}` } })).data;
    return [{ remoteId: String(me.user_id), ownerId: String(short.user_id ?? me.user_id), name: `@${me.username}`, token: long.access_token, expiresAt: inSeconds(long.expires_in) }];
  },
  refreshBefore: 15 * 86400_000,
  async refresh(_e, t) {
    const r = (await call("Instagram", query(`${G}/refresh_access_token`, { grant_type: "ig_refresh_token", access_token: t.token }))).data;
    return { token: r.access_token, expiresAt: inSeconds(r.expires_in) };
  },
  problem: (d) => !d.media ? "Instagram needs a picture or a video." : d.media.kind === "image" && d.media.mime !== "image/jpeg" ? "Instagram accepts only JPEG pictures." : "",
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
