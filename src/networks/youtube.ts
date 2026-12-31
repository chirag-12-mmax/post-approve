import { ApiError, call, inSeconds, query, withLink, type Network } from "./types";

export const youtube: Network = {
  id: "youtube", name: "YouTube", accountWord: "channel", maxText: 4900, hasTitle: true,
  credentials: (e) => ({ id: e.GOOGLE_CLIENT_ID, secret: e.GOOGLE_CLIENT_SECRET }),
  authorizeUrl: (e, a) => query("https://accounts.google.com/o/oauth2/v2/auth", {
    client_id: e.GOOGLE_CLIENT_ID!, redirect_uri: a.redirect, state: a.state, response_type: "code", code_challenge: a.challenge, code_challenge_method: "S256",
    // offline + consent: without both, Google may not return a refresh token.
    access_type: "offline", prompt: "consent select_account", scope: "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly",
  }),
  async connect(e, a) {
    const t = (await call("YouTube", "https://oauth2.googleapis.com/token", { method: "POST", form: { client_id: e.GOOGLE_CLIENT_ID!, client_secret: e.GOOGLE_CLIENT_SECRET!, grant_type: "authorization_code", redirect_uri: a.redirect, code: a.code, code_verifier: a.verifier } })).data;
    if (!String(t.scope ?? "").includes("youtube.upload") || !t.refresh_token) throw new ApiError("YouTube: please allow uploading videos on Google’s page.", "rejected");
    const { data } = await call("YouTube", "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", { headers: { authorization: `Bearer ${t.access_token}` } });
    return (data.items ?? []).map((c: any) => ({ remoteId: c.id, ownerId: c.id, name: c.snippet.title, token: t.access_token, refresh: t.refresh_token, expiresAt: inSeconds(t.expires_in) }));
  },
  refreshBefore: 10 * 60_000,
  async refresh(e, t) {
    try {
      const r = (await call("YouTube", "https://oauth2.googleapis.com/token", { method: "POST", form: { client_id: e.GOOGLE_CLIENT_ID!, client_secret: e.GOOGLE_CLIENT_SECRET!, grant_type: "refresh_token", refresh_token: t.refresh ?? "" } })).data;
      return { token: r.access_token, refresh: r.refresh_token ?? t.refresh ?? undefined, expiresAt: inSeconds(r.expires_in) };
    } catch (err) { throw err instanceof ApiError && err.kind === "rejected" ? new ApiError("YouTube needs to be connected again.", "auth") : err; }
  },
  problem: (d) => d.media?.kind !== "video" ? "YouTube needs a video." : !d.title.trim() ? "YouTube needs a title." : d.title.length > 100 ? "The YouTube title can have at most 100 characters." : /[<>]/.test(d.title + d.text) ? "YouTube does not allow < or > in the title or text." : "",
  async publish(j) {
    const m = j.media!;
    // The upload address is fresh for each try; the video becomes public only after the bytes arrive.
    const { headers } = await call("YouTube", "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
      method: "POST", headers: { authorization: `Bearer ${j.token}`, "x-upload-content-type": m.mime, "x-upload-content-length": String(m.size) },
      json: { snippet: { title: j.title, description: withLink(j.text, j.link), categoryId: "22" }, status: { privacyStatus: "public", selfDeclaredMadeForKids: false } },
    });
    const to = headers.get("location");
    if (!to || !new URL(to).hostname.endsWith(".googleapis.com")) throw new ApiError("YouTube gave no upload address.", "temporary");
    const sized = new FixedLengthStream(m.size), pipe = (await m.body()).pipeTo(sized.writable).catch(() => {});
    await j.final();
    const { data } = await call("YouTube", to, { method: "PUT", headers: { "content-type": m.mime }, body: sized.readable });
    await pipe;
    return { done: true, remoteId: data.id, url: `https://www.youtube.com/watch?v=${data.id}` };
  },
};
