import { ApiError, call, inSeconds, query, withLink, type Network } from "./types";

const G = "https://graph.threads.net";
export const threads: Network = {
  id: "threads", name: "Threads", accountWord: "profile", maxText: 500,
  credentials: (e) => ({ id: e.THREADS_CLIENT_ID, secret: e.THREADS_CLIENT_SECRET }),
  authorizeUrl: (e, a) => query("https://threads.com/oauth/authorize", { client_id: e.THREADS_CLIENT_ID!, redirect_uri: a.redirect, state: a.state, response_type: "code", scope: "threads_basic,threads_content_publish" }),
  async connect(e, a) {
    const short = (await call("Threads", `${G}/oauth/access_token`, { method: "POST", form: { client_id: e.THREADS_CLIENT_ID!, client_secret: e.THREADS_CLIENT_SECRET!, grant_type: "authorization_code", redirect_uri: a.redirect, code: a.code } })).data;
    const long = (await call("Threads", query(`${G}/access_token`, { grant_type: "th_exchange_token", client_secret: e.THREADS_CLIENT_SECRET!, access_token: short.access_token }))).data;
    const me = (await call("Threads", `${G}/v1.0/me?fields=id,username`, { headers: { authorization: `Bearer ${long.access_token}` } })).data;
    return [{ remoteId: String(me.id), ownerId: String(me.id), name: `@${me.username}`, token: long.access_token, expiresAt: inSeconds(long.expires_in) }];
  },
  refreshBefore: 15 * 86400_000,
  async refresh(_e, t) {
    const r = (await call("Threads", query(`${G}/refresh_access_token`, { grant_type: "th_refresh_token", access_token: t.token }))).data;
    return { token: r.access_token, expiresAt: inSeconds(r.expires_in) };
  },
  problem: (d) => d.media?.kind === "image" && !["image/jpeg", "image/png"].includes(d.media.mime) ? "Threads accepts only JPEG and PNG pictures." : "",
  async publish(j) {
    const headers = { authorization: `Bearer ${j.token}` }, base = `${G}/v1.0`;
    if (!j.step.container) {
      const text = withLink(j.text, j.link), media: Record<string, string> = j.media?.kind === "video" ? { media_type: "VIDEO", video_url: j.media.url } : j.media ? { media_type: "IMAGE", image_url: j.media.url } : { media_type: "TEXT" };
      const { data } = await call("Threads", `${base}/${j.remoteId}/threads`, { method: "POST", headers, form: { ...media, text } });
      return { done: false, step: { container: String(data.id) }, waitSeconds: j.media?.kind === "video" ? 30 : 3 };
    }
    const c = (await call("Threads", `${base}/${j.step.container}?fields=status,error_message`, { headers })).data;
    if (c.status === "ERROR" || c.status === "EXPIRED") throw new ApiError(`Threads could not process the post. ${String(c.error_message ?? "").slice(0, 150)}`.trim(), "rejected");
    if (c.status !== "FINISHED") return { done: false, step: j.step, waitSeconds: 30 };
    await j.final();
    const { data } = await call("Threads", `${base}/${j.remoteId}/threads_publish`, { method: "POST", headers, form: { creation_id: j.step.container } });
    const link = await call("Threads", `${base}/${data.id}?fields=permalink`, { headers }).then((r) => r.data.permalink, () => "");
    return { done: true, remoteId: String(data.id), url: link ?? "" };
  },
};
