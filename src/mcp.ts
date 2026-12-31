import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import type { Env, User } from "./env";
import { accountsOf } from "./accounts";
import { UserError } from "./lib/util";
import { importMedia } from "./media";
import { NETWORKS } from "./networks";
import { createPost, editTarget, getPost, listPosts, type FullPost } from "./posts";
import { GENERAL, RULES } from "./writing";

export const SCOPES = { "posts:read": "See your connected accounts, drafts and results", "posts:draft": "Create and change drafts. It cannot approve or publish them", offline_access: "Stay connected until you remove it" } as const;

const view = (env: Env, p: FullPost) => ({
  post_id: p.id, title: p.title, link: p.link || undefined, approval_url: `${env.APP_URL}/posts/${p.id}`,
  posts: p.targets.map((t) => ({ account_id: t.account_id, network: t.network, account: t.account_name, status: t.status, title: t.title || undefined, text: t.text, media: t.media?.kind, needs_fixing: t.status === "draft" && t.problem ? t.problem : undefined, url: t.url || undefined, error: t.error || undefined })),
});

// There is deliberately no publish or approve tool. An AI can be fooled by text it reads; the person's own click cannot.
function build(env: Env, user: User, scope: string[], client: string) {
  const server = new McpServer({ name: "post-approve", title: env.APP_NAME, version: "0.4.0" }, {
    instructions: `${env.APP_NAME} drafts social posts for the user's own connected accounts.
The user may give only a word or two. That is enough: write complete posts yourself. Ask a question only when a missing fact would make the post wrong.
1. Call list_accounts. It gives the accounts, how to write for each one, and what the user said about the business. If none is connected, send the user to ${env.APP_URL}/dashboard.
2. Write the posts and call create_post. ${GENERAL.replace(/\n/g, " ")} Use only the accounts the user means; ask if several brands are connected.
3. If a draft has needs_fixing, fix it with update_draft.
4. Give the user the approval_url. They review and publish each post there. You cannot publish, so never say a post is live unless get_post shows status "published".`,
  });
  const tool = <S extends z.ZodRawShape>(name: string, need: keyof typeof SCOPES, cfg: { title: string; description: string; inputSchema: S; readOnly: boolean }, fn: (a: z.infer<z.ZodObject<S>>) => Promise<unknown>) =>
    server.registerTool(name, { title: cfg.title, description: cfg.description, inputSchema: cfg.inputSchema as z.ZodRawShape, annotations: { readOnlyHint: cfg.readOnly, destructiveHint: false, openWorldHint: false } }, async (a: unknown) => {
      const fail = (m: string) => ({ isError: true, content: [{ type: "text" as const, text: m }] });
      if (!scope.includes(need)) return fail(`This connection does not have the "${need}" permission. Reconnect ${env.APP_NAME} and allow it.`);
      try { return { content: [{ type: "text" as const, text: JSON.stringify(await fn(a as never), null, 2) }] }; }
      catch (e) { if (e instanceof UserError) return fail(e.message); console.error("tool error", name, e); return fail("Something went wrong. Try again."); }
    });
  const targetOf = (p: FullPost, accountId: string) => { const t = p.targets.find((x) => x.account_id === accountId); if (!t) throw new UserError("This post has no draft for that account.", 404); return t; };

  tool("list_accounts", "posts:read", { title: "List connected accounts", description: "Lists the social accounts the user has connected, with the ids and text limits needed for create_post.", inputSchema: {}, readOnly: true }, async () => ({
    accounts: (await accountsOf(env, user.id)).map((a) => ({ account_id: a.id, network: a.network, name: a.name, status: a.status === "connected" ? "connected" : "must be connected again by the user", max_characters: NETWORKS[a.network].maxText, how_to_write: RULES[a.network].how, needs: { instagram: "a JPEG picture or a video", youtube: "a video and a title" }[a.network as string] })), about_the_business: user.about || "Not filled in. Use what the user tells you.", language: user.language || "The language the user writes in", always_use_hashtags: user.tags || undefined, manage_url: `${env.APP_URL}/dashboard`,
  }));
  tool("create_post", "posts:draft", { title: "Create drafts for approval", readOnly: false, description: "Creates one draft per account and returns approval_url. Nothing is published: the user must approve each draft on that page.", inputSchema: {
    title: z.string().min(1).max(200).describe("Short name for this post. Also the default YouTube title (100 characters at most)."),
    link: z.string().max(2000).optional().describe("Web address to share, such as the blog article. It is added to each text."),
    media_url: z.string().max(2000).optional().describe("Public https address of one picture (JPEG is safest) or MP4 video used for all accounts. The user can also add one on the approval page."),
    posts: z.array(z.object({ account_id: z.string(), text: z.string().max(10000).describe("The post text, written for this network."), title: z.string().max(100).optional().describe("YouTube title.") })).min(1).max(25),
  } }, async (a) => {
    const mine = new Set((await accountsOf(env, user.id)).map((x) => x.id)), wrong = a.posts.find((p) => !mine.has(p.account_id));
    if (wrong) throw new UserError(`No connected account has the id ${wrong.account_id}. Call list_accounts first.`, 404);
    const media = a.media_url ? await importMedia(env, user.id, a.media_url) : null;
    return view(env, await createPost(env, user, { title: a.title, link: a.link, mediaId: media?.id, via: client, drafts: a.posts.map((p) => ({ accountId: p.account_id, text: p.text, title: p.title })) }));
  });
  tool("update_draft", "posts:draft", { title: "Change a draft", readOnly: false, description: "Changes the text, title, picture or video of one draft that is not approved yet.", inputSchema: { post_id: z.string(), account_id: z.string(), text: z.string().max(10000).optional(), title: z.string().max(100).optional(), media_url: z.string().max(2000).optional() } }, async (a) => {
    const t = targetOf(await getPost(env, user.id, a.post_id), a.account_id);
    if (t.status !== "draft") throw new UserError("Only a draft can be changed.", 409);
    await editTarget(env, user.id, t.id, { text: a.text, title: a.title, mediaId: a.media_url ? (await importMedia(env, user.id, a.media_url)).id : undefined });
    return view(env, await getPost(env, user.id, a.post_id));
  });
  tool("get_post", "posts:read", { title: "Check a post", description: "Shows each draft's text and status: draft, approved, publishing, published (with url), failed, unknown or rejected.", inputSchema: { post_id: z.string() }, readOnly: true }, async (a) => view(env, await getPost(env, user.id, a.post_id)));
  tool("list_posts", "posts:read", { title: "List recent posts", description: "Lists recent posts with how many are waiting, published or need attention.", inputSchema: { limit: z.number().int().min(1).max(50).default(10) }, readOnly: true }, async (a) => ({
    posts: (await listPosts(env, user.id, a.limit)).map((p) => ({ post_id: p.id, title: p.title, created: new Date(p.created_at).toISOString(), waiting_for_approval: p.drafts, sending: p.sending, published: p.published, need_attention: p.problems, approval_url: `${env.APP_URL}/posts/${p.id}` })),
  }));
  // Shows up as a ready-made command in apps that support it.
  server.registerPrompt("post", { title: "Post about…", description: "A few words become drafts for all connected accounts.", argsSchema: { about: z.string().describe("What the post is about") } as any }, (a: any) => ({ messages: [{ role: "user" as const, content: { type: "text" as const, text: `Prepare a post for all my connected accounts about: ${String(a.about)}` } }] }));
  return server;
}

export async function handleMcp(req: Request, env: Env, props: { userId: string; client: string }, scope: string[]): Promise<Response> {
  const user = await env.DB.prepare("SELECT * FROM users WHERE id=?").bind(props.userId).first<User>();
  if (!user) return new Response("This account was deleted.", { status: 403 });
  // A new server for each request: nothing is shared between users.
  const server = build(env, user, scope, props.client), transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(req);
}
