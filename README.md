# PostApprove

A SaaS where people connect their social accounts once, let Claude or ChatGPT draft posts, and approve each one before it goes out.

```
Claude / ChatGPT ──MCP + OAuth──▶ drafts only ──▶ approval page (a person clicks) ──▶ Facebook · Instagram · Threads · YouTube · LinkedIn
```

| Part | How it works |
| --- | --- |
| Sign-in | Google. Each customer sees only their own data. |
| Connecting accounts | Each network's official OAuth page. Passwords are never seen. Tokens are AES-256-GCM encrypted. |
| AI connector | `https://YOUR-APP/mcp`, remote MCP with OAuth 2.1 and PKCE. Works as a custom connector in Claude and ChatGPT. |
| Approval | Only on the signed-in website. The connector has no approve or publish tool. |
| Posting | Now or at a set time. A post is never sent twice by itself; an unclear answer waits for a person. |
| Limits | Plans in `src/env.ts`. There is no payment system yet: a plan is changed in the database. |

Runs on Cloudflare Workers with D1, R2 and KV.

**Start here:** [docs/SETUP.md](docs/SETUP.md) · **Before customers join:** [docs/APP-REVIEW.md](docs/APP-REVIEW.md)

## Local

```sh
npm install
cp .dev.vars.example .dev.vars   # add TOKEN_KEY: openssl rand -base64 32
npm run dev                      # http://localhost:8787, "Sign in for local testing"
npm test                         # fake networks; never touches a real account
```

## Code

- `src/networks/` one file per network: sign-in, token renewal, posting
- `src/publisher.ts` sending, retries and recovery
- `src/posts.ts` drafts and `approveTarget`, the only door to publishing
- `src/mcp.ts` tools for AI apps
- `src/web.ts`, `src/views.ts` website

To add a network, write one `Network` object in `src/networks/`, list it in `src/networks/index.ts` and `NetworkId`, and add its name to `NETWORKS` in `wrangler.jsonc`.
