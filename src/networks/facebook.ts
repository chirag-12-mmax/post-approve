import { ApiError, call, query, withLink, type Network } from "./types";

// Facebook Pages. Personal profiles cannot be posted to through the API.
export const facebook: Network = {
  id: "facebook", name: "Facebook", accountWord: "Page", maxText: 5000,
  credentials: (e) => ({ id: e.FACEBOOK_CLIENT_ID, secret: e.FACEBOOK_CLIENT_SECRET }),
  authorizeUrl: (e, a) => query(`https://www.facebook.com/${e.META_VERSION}/dialog/oauth`, {
    client_id: e.FACEBOOK_CLIENT_ID!, redirect_uri: a.redirect, state: a.state, response_type: "code",
    scope: "pages_show_list,pages_read_engagement,pages_manage_posts",
  }),
  async connect(e, a) {
    const g = `https://graph.facebook.com/${e.META_VERSION}`, app = { client_id: e.FACEBOOK_CLIENT_ID!, client_secret: e.FACEBOOK_CLIENT_SECRET! };
    const short = (await call("Facebook", query(`${g}/oauth/access_token`, { ...app, redirect_uri: a.redirect, code: a.code }))).data;
    // Page tokens made from a long-lived user token do not expire on a date.
    const long = (await call("Facebook", query(`${g}/oauth/access_token`, { ...app, grant_type: "fb_exchange_token", fb_exchange_token: short.access_token }))).data;
    const auth = { headers: { authorization: `Bearer ${long.access_token}` } };
    const me = (await call("Facebook", `${g}/me?fields=id`, auth)).data;
    const pages: any[] = [];
    let next: string | undefined = `${g}/me/accounts?fields=id,name,access_token,tasks&limit=100`;
    for (let i = 0; next && i < 5; i++) {
      const { data }: { data: any } = await call("Facebook", next, auth);
      pages.push(...(data.data ?? []));
      next = data.paging?.cursors?.after && data.paging?.next ? `${g}/me/accounts?${new URLSearchParams({ fields: "id,name,access_token,tasks", limit: "100", after: data.paging.cursors.after })}` : undefined;
    }
    return pages.filter((p) => p.access_token && (!p.tasks || p.tasks.includes("CREATE_CONTENT"))).map((p) => ({ remoteId: String(p.id), ownerId: String(me.id), name: p.name, token: p.access_token }));
  },
  problem: () => "",
  async publish(j) {
    const g = `https://graph.facebook.com/${j.env.META_VERSION}/${j.remoteId}`, post = (path: string, json: unknown) => call("Facebook", `${g}/${path}`, { method: "POST", json, headers: { authorization: `Bearer ${j.token}` } });
    await j.final();
    const { data } = j.media?.kind === "video" ? await post("videos", { file_url: j.media.url, description: withLink(j.text, j.link), title: j.title || undefined })
      : j.media ? await post("photos", { url: j.media.url, message: withLink(j.text, j.link) })
      : await post("feed", { message: j.text, ...(j.link ? { link: j.link } : {}) });
    const id = String(data.post_id ?? data.id ?? "");
    if (!id) throw new ApiError("Facebook accepted the post but gave no id.", "temporary", true);
    return { done: true, remoteId: id, url: `https://www.facebook.com/${id}` };
  },
};
const withText = (t: string, l: string) => (l && !t.includes(l) ? `${t}\n\n${l}` : t);
