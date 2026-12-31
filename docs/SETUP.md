# Setup

You need a Cloudflare account and one address for the app. Without a domain, use the free one Cloudflare gives: `https://post-approve.YOUR-NAME.workers.dev`. The examples use `https://app.example.com`; use your own address everywhere.

## 1. Deploy

```sh
npm install
npx wrangler login
```

R2 must be turned on once in the Cloudflare dashboard (R2 → enable; it asks for a card and has a free allowance).

Set `APP_URL` in `wrangler.jsonc`, then:

```sh
npm run deploy          # first run creates the database, KV and R2, and writes their ids into wrangler.jsonc: commit that
npm run db:prod         # creates the tables
openssl rand -base64 32 | npx wrangler secret put TOKEN_KEY
```

Keep a safe copy of TOKEN_KEY. If it is lost, every customer must connect again.

Using your own domain? Cloudflare dashboard → Workers → post-approve → Settings → Domains: add it.

## 2. Google (sign-in and YouTube)

[Google Cloud Console](https://console.cloud.google.com/) → new project → enable **YouTube Data API v3** → OAuth consent screen (External) → Credentials → OAuth client → Web application. Redirect addresses:

- `https://app.example.com/login/callback`
- `https://app.example.com/connect/youtube/callback`

```sh
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
```

## 3. Meta (Facebook, Instagram, Threads)

[Meta for Developers](https://developers.facebook.com/apps/) → create a business app and add the use cases for Pages, Instagram (with Instagram Login) and Threads. Each has its own id and secret.

| Network | Redirect address | Secrets |
| --- | --- | --- |
| Facebook | `/connect/facebook/callback` | `FACEBOOK_CLIENT_ID`, `FACEBOOK_CLIENT_SECRET` |
| Instagram | `/connect/instagram/callback` | `INSTAGRAM_CLIENT_ID`, `INSTAGRAM_CLIENT_SECRET` |
| Threads | `/connect/threads/callback` | `THREADS_CLIENT_ID`, `THREADS_CLIENT_SECRET` |

Where Meta asks: deauthorize address `/meta/deauthorize`, data deletion address `/meta/data-deletion`, privacy policy `/privacy`, terms `/terms` (all with your address in front).

## 4. LinkedIn

[LinkedIn Developers](https://www.linkedin.com/developers/apps) → create app → Products: **Share on LinkedIn** and **Sign In with LinkedIn using OpenID Connect**. Redirect address: `/connect/linkedin/callback`. Secrets: `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`.

LinkedIn retires API versions: raise `LINKEDIN_VERSION` in `wrangler.jsonc` about once a year. The same goes for `META_VERSION`.

A network appears in the app only when its id and secret are set, so you can start with one.

## 5. Try it

1. Open your address, sign in, connect an account.
2. Claude: Settings → Connectors → Add custom connector → `https://app.example.com/mcp`. ChatGPT: turn on developer mode, create an app with the same address and OAuth.
3. Ask for a post, open the link it gives, approve.

## Changing a customer's plan

```sh
npx wrangler d1 execute DB --remote --command "UPDATE users SET plan='pro' WHERE email='customer@example.com'"
```
