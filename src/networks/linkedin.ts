import { ApiError, call, inSeconds, query, type Network } from "./types";

// Personal profiles ("Share on LinkedIn"). Company pages need LinkedIn's Community Management approval.
const API = "https://api.linkedin.com";
export const linkedin: Network = {
  id: "linkedin", name: "LinkedIn", accountWord: "profile", maxText: 3000,
  credentials: (e) => ({ id: e.LINKEDIN_CLIENT_ID, secret: e.LINKEDIN_CLIENT_SECRET }),
  authorizeUrl: (e, a) => query("https://www.linkedin.com/oauth/v2/authorization", { response_type: "code", client_id: e.LINKEDIN_CLIENT_ID!, redirect_uri: a.redirect, state: a.state, scope: "openid profile w_member_social" }),
  async connect(e, a) {
    const t = (await call("LinkedIn", "https://www.linkedin.com/oauth/v2/accessToken", { method: "POST", form: { grant_type: "authorization_code", code: a.code, client_id: e.LINKEDIN_CLIENT_ID!, client_secret: e.LINKEDIN_CLIENT_SECRET!, redirect_uri: a.redirect } })).data;
    const me = (await call("LinkedIn", `${API}/v2/userinfo`, { headers: { authorization: `Bearer ${t.access_token}` } })).data;
    return [{ remoteId: me.sub, ownerId: me.sub, name: me.name, token: t.access_token, expiresAt: inSeconds(t.expires_in) }];
  },
  problem: (d) => d.media?.kind === "video" ? "LinkedIn videos are not supported here yet. Use a picture or text." : d.media && !["image/jpeg", "image/png", "image/gif"].includes(d.media.mime) ? "LinkedIn accepts only JPEG, PNG and GIF pictures." : "",
  async publish(j) {
    const headers = { authorization: `Bearer ${j.token}`, "linkedin-version": j.env.LINKEDIN_VERSION, "x-restli-protocol-version": "2.0.0" }, author = `urn:li:person:${j.remoteId}`;
    let content: unknown;
    if (j.media) {
      const { data } = await call("LinkedIn", `${API}/rest/images?action=initializeUpload`, { method: "POST", headers, json: { initializeUploadRequest: { owner: author } } });
      const to = String(data.value?.uploadUrl ?? ""), host = to && new URL(to).hostname;
      if (!host || !/(^|\.)linkedin\.com$/.test(host)) throw new ApiError("LinkedIn gave no upload address.", "temporary");
      await call("LinkedIn", to, { method: "PUT", headers: { authorization: headers.authorization, "content-type": j.media.mime }, body: await new Response(await j.media.body()).arrayBuffer() });
      content = { media: { id: data.value.image, altText: j.title.slice(0, 300) } };
    } else if (j.link) content = { article: { source: j.link, title: (j.title || j.link).slice(0, 400) } };
    // LinkedIn's text format treats these as commands unless escaped. "#" stays, so hashtags work.
    const text = j.media && j.link && !j.text.includes(j.link) ? `${j.text}\n\n${j.link}` : j.text;
    await j.final();
    const r = await call("LinkedIn", `${API}/rest/posts`, { method: "POST", headers, json: {
      author, commentary: text.replace(/[\\|{}@[\]()<>*_~]/g, "\\$&"), visibility: "PUBLIC", distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
      ...(content ? { content } : {}), lifecycleState: "PUBLISHED", isReshareDisabledByAuthor: false } });
    const urn = r.headers.get("x-restli-id") ?? "";
    return { done: true, remoteId: urn, url: urn ? `https://www.linkedin.com/feed/update/${urn}` : "" };
  },
};
