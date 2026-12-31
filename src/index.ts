import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { renewTokens } from "./accounts";
import type { Env } from "./env";
import { now } from "./lib/util";
import { handleMcp, SCOPES } from "./mcp";
import { runDue } from "./publisher";
import { deleteFiles, keepDays } from "./store";
import { web } from "./web";

// Signs AI apps in (OAuth 2.1 with PKCE) and protects /mcp. Everything else goes to the website.
let made: { url: string; provider: OAuthProvider<Env> } | undefined;
function provider(env: Env) {
  if (made?.url === env.APP_URL) return made.provider;
  const resource = `${env.APP_URL}/mcp`;
  made = { url: env.APP_URL, provider: new OAuthProvider<Env>({
    apiRoute: "/mcp",
    apiHandler: { fetch: (req: Request, e: Env, ctx: any) => handleMcp(req, e, ctx.props, ctx.auth.scope) } as any,
    defaultHandler: { fetch: (req: Request, e: Env, ctx: ExecutionContext) => web.fetch(req, e, ctx) } as any,
    authorizeEndpoint: "/authorize", tokenEndpoint: "/oauth/token", clientRegistrationEndpoint: "/oauth/register",
    scopesSupported: Object.keys(SCOPES), requiredScopes: ["posts:read", "posts:draft"],
    resourceMetadata: { resource, authorization_servers: [env.APP_URL], resource_name: env.APP_NAME } as any,
    clientIdMetadataDocumentEnabled: true, accessTokenTTL: 3600, refreshTokenTTL: 90 * 86400, refreshTokenIdleTTL: 90 * 86400,
  }) };
  return made.provider;
}

export default {
  fetch: (req, env, ctx) => provider(env).fetch(req, env, ctx),
  async scheduled(event, env) {
    await runDue(env);
    if (new Date(event.scheduledTime).getUTCMinutes() !== 7) return;
    await renewTokens(env);
    // Small storage: take pictures off posts that were finished a while ago. The posts on the networks keep theirs.
    if (keepDays(env)) await env.DB.prepare("UPDATE targets SET media_id=NULL WHERE media_id IN (SELECT id FROM media WHERE created_at<?1) AND media_id NOT IN (SELECT media_id FROM targets WHERE media_id IS NOT NULL AND (status IN ('draft','approved','publishing') OR updated_at>?1))").bind(now() - keepDays(env) * 86400_000).run();
    // Uploads that no post uses (a replaced picture, an abandoned draft) are removed after a week.
    const unused = (await env.DB.prepare("SELECT id,key FROM media WHERE created_at<? AND id NOT IN (SELECT media_id FROM targets WHERE media_id IS NOT NULL) LIMIT 200").bind(now() - 7 * 86400_000).all<{ id: string; key: string }>()).results;
    if (unused.length) { await deleteFiles(env, unused.map((m) => m.key)); await env.DB.batch(unused.map((m) => env.DB.prepare("DELETE FROM media WHERE id=?").bind(m.id))); }
    await env.DB.batch([env.DB.prepare("DELETE FROM oauth_states WHERE expires_at<?").bind(now()), env.DB.prepare("DELETE FROM sessions WHERE expires_at<?").bind(now()), env.DB.prepare("DELETE FROM audit WHERE at<?").bind(now() - 365 * 86400_000)]);
  },
} satisfies ExportedHandler<Env>;
