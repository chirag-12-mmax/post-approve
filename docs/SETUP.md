# Setup guide

From nothing to your first post. No code to edit. Links and prices were checked in December 2026; menu names at Google, Meta and LinkedIn change now and then.

**Contents:** [What you need](#1-what-you-need) · [Put it online](#2-put-it-online) · [Google](#3-google-sign-in-and-youtube) · [Meta app](#4-meta-one-app-for-facebook-instagram-and-threads) · [LinkedIn](#5-linkedin) · [First post](#6-check-and-make-the-first-post) · [Claude and ChatGPT](#7-claude-and-chatgpt) · [Other people](#8-letting-other-people-use-it) · [Update](#9-update) · [Costs](#10-costs-and-limits) · [Problems](#11-problems)

The shortest way: do parts 1, 2, 3 and one network. Add the others later.

## 1. What you need

| | For | Cost |
| --- | --- | --- |
| A computer with [Node.js 22 or newer](https://nodejs.org) and [Git](https://git-scm.com/downloads) | Running the setup | Free |
| A [Cloudflare account](https://dash.cloudflare.com/sign-up) | The website, database and pictures | Free, no card needed |
| A Google account | Sign-in, and YouTube | Free |
| A Facebook account and a [Meta business portfolio](https://business.facebook.com) | Facebook, Instagram, Threads | Free |
| A LinkedIn profile and a LinkedIn Page (you can create one while making the app) | LinkedIn | Free |
| Your own domain, already in Cloudflare | Needed when other people will use it; optional for yourself | Yearly price of the domain |

**Pictures and videos: choose one way.** Setup asks for it.

| | `simple` | `r2` |
| --- | --- | --- |
| Card needed | No | Yes. You pay only above the free amount |
| Largest video | 25 MB | 95 MB |
| Space | 1 GB. Files of finished posts are removed after 30 days; your posts on the networks keep them | 10 GB free |
| Uploads | Up to 1,000 a day, shared with sign-ins | Far more |

Start with `simple`. You can change to `r2` later by running setup again, but not back. For `r2`, first open the Cloudflare dashboard → Storage & databases → R2 → Overview and complete the checkout.

**Check Node.js:** open Terminal (Mac) or PowerShell (Windows) and type `node -v`. It must show v22 or higher.

**Your social accounts must be the right kind:**

- Facebook: a **Page**, not a personal profile.
- Instagram: a **professional** account (Business or Creator) that is part of your business portfolio.
- YouTube: a channel.
- LinkedIn: your personal profile. Company pages are not supported.

## 2. Put it online

**No terminal?** Use [INSTALL.md](INSTALL.md) and come back here for part 3. Otherwise:

```sh
git clone https://github.com/chirag-12-mmax/post-approve.git
cd post-approve
npm install
npm run setup
```

A browser window opens for Cloudflare. Then answer the questions. Press Enter to accept the value in [brackets].

| Question | What to write |
| --- | --- |
| Name people will see | For example `Asha Posts` |
| Short id | Small letters and dashes. It cannot be changed later |
| Your own domain or "free" | `free` gives `https://SHORT-ID.YOUR-NAME.workers.dev`. Or `app.mysite.com` without https:// |
| Legal name and city | Shown on the privacy page. Google and Meta read it |
| Contact email | Shown to visitors |
| Who may sign in | Your email, several emails with commas, or `everyone` |
| Pictures and videos | `simple` (no card) or `r2` |

At the end you see **✓ Online** and your address. If Cloudflare asks you to choose a workers.dev name the first time, choose any; it is shared by all your apps.

Your answers are in the file `my-app.json`. **Keep a copy of it somewhere safe.** It has no passwords in it.

> Below, `YOUR-ADDRESS` means the address you just got.

## 3. Google: sign-in and YouTube

People sign in with Google, so do this first. Open [Google Cloud](https://console.cloud.google.com/).

1. Top bar → **New project** → any name → open it.
2. Search for **YouTube Data API v3** → **Enable**.
3. Open **Google Auth Platform** and register the app:
   - **Branding:** app name, your email. Home page `YOUR-ADDRESS`, privacy `YOUR-ADDRESS/privacy`, terms `YOUR-ADDRESS/terms`.
   - **Audience:** External.
   - **Data Access:** add `youtube.upload` and `youtube.readonly`.
4. **Clients → Create client → Web application.** Under *Authorized redirect URIs* add both, exactly:
   - `YOUR-ADDRESS/login/callback`
   - `YOUR-ADDRESS/connect/youtube/callback`
5. **Create.** Google shows the secret **only this once**. Leave the window open.
6. In the terminal:

   ```sh
   npm run connect -- google
   ```

   Paste the client id, then the secret. The secret stays invisible while you paste; that is normal.

**While the app is in "Testing"** (Audience page): add your own Google account as a test user, or YouTube refuses to connect. In Testing the YouTube connection also ends after 7 days. Press **Publish app** to stop that. You then see an "unverified app" warning until Google has checked it, and at most 100 people can connect YouTube.

A change at Google can need from 5 minutes to a few hours.

## 4. Meta: one app for Facebook, Instagram and Threads

Open [Meta for Developers](https://developers.facebook.com/apps/) → **Create app**. Choose your **business portfolio**; without it, Instagram cannot be set up. Pick these use cases, or add them later:

- **Manage everything on your Page** (Facebook)
- **Manage messaging & content on Instagram** (Instagram)
- **Access the Threads API** (Threads)

Then fill in **App settings → Basic**: privacy policy `YOUR-ADDRESS/privacy`, terms `YOUR-ADDRESS/terms`, data deletion `YOUR-ADDRESS/meta/data-deletion`. The **App ID** and **App secret** are on this page too.

### Facebook

1. Use cases → *Manage everything on your Page* → **Customize** → add `pages_manage_posts` and `pages_read_engagement`.
2. Facebook Login for Business → **Settings** → *Valid OAuth Redirect URIs*: `YOUR-ADDRESS/connect/facebook/callback`. Deauthorize: `YOUR-ADDRESS/meta/deauthorize`.
3. `npm run connect -- facebook` → paste App ID and App secret.

### Instagram

1. Use cases → *Manage messaging & content on Instagram* → **Customize** → **API setup with Unified login**.
2. **Configure your app → Create new configuration.** Open the preview → **Edit permissions**. Keep `instagram_basic` and `instagram_content_publish`. `instagram_manage_messages` is always included; this app does not read messages. Take out the rest, and the ad account.
3. **Use this configuration** → Redirect URL: `YOUR-ADDRESS/connect/instagram/callback` → **Save**.
4. Copy the **Login URL** and find `config_id=` in it. The number after it is the configuration id.
5. Your own Instagram account: **Generate access tokens → Add account** invites it as a tester. Accept on instagram.com → Settings → Website permissions → Apps and websites → Tester invites.
6. `npm run connect -- instagram` → paste the **App ID and App secret of the Meta app** (the same as for Facebook), then the configuration id.

An older guide may mention a separate "Instagram app ID". New Meta apps no longer use it.

### Threads

1. Use cases → *Access the Threads API* → **Customize** → add `threads_basic` and `threads_content_publish`.
2. In its settings: redirect `YOUR-ADDRESS/connect/threads/callback`, uninstall `YOUR-ADDRESS/meta/deauthorize`, delete `YOUR-ADDRESS/meta/data-deletion`.
3. **App roles → Roles → Add people → Threads Tester** → your Threads name. Accept in Threads → Account settings → Website permissions.
4. `npm run connect -- threads` → paste the **Threads** app id and secret. These are different from the Meta app's.

## 5. LinkedIn

1. [LinkedIn Developers](https://www.linkedin.com/developers/apps) → **Create app**. It asks for a LinkedIn Page, a logo and the privacy address `YOUR-ADDRESS/privacy`.
2. **Settings → Verify**: a super admin of the Page opens the link and approves.
3. **Products**: add **Share on LinkedIn** and **Sign In with LinkedIn using OpenID Connect**.
4. **Auth** → redirect URL: `YOUR-ADDRESS/connect/linkedin/callback`.
5. `npm run connect -- linkedin` → paste client id and secret.

LinkedIn ends each connection after about 60 days. The app then shows **Connect again**.

## 6. Check and make the first post

```sh
npm run doctor
```

A ✓ is ready. A ✗ shows the command that fixes it. A network that you did not set up also shows ✗; that is fine.

1. Open `YOUR-ADDRESS` and sign in.
2. **Accounts** → Connect one network.
3. **Settings** → write about your business.
4. **New post** → a few words → **Write my posts** → check → **Approve**.
5. Look at the post on the network, and delete it there if it was only a test.

Everyone who uses your copy finds the same steps at `YOUR-ADDRESS/help`.

## 7. Claude and ChatGPT

Optional. The address to add is `YOUR-ADDRESS/mcp`.

- **Claude:** Settings → Connectors → Add custom connector → paste → Connect → Allow. Team and Enterprise: an owner adds it first.
- **ChatGPT (web):** Plugins → **+** → Add custom MCP server → paste → OAuth → Allow. Developer mode may have to be on. ChatGPT decides which plans may use it and whether they may save drafts; if yours can only read, use the website.

## 8. Letting other people use it

Until each network has approved your app, only you and the testers you add can connect that network. LinkedIn is the exception. This is the networks' rule for every app of this kind.

1. Use your own domain: `npm run setup`, change the address, then change the redirect addresses at Google, Meta and LinkedIn.
2. Set "Who may sign in" to `everyone`.
3. Follow [APP-REVIEW.md](APP-REVIEW.md) for each network.
4. Limits for each plan are in `src/env.ts`. To move a customer: `npm run plan -- customer@example.com pro`. Taking payments is not included.

**Giving others the project itself?** Each person puts up their own copy with this guide and makes their own Google, Meta and LinkedIn apps. Never share your secrets.

## 9. Update

```sh
npm run update
```

It gets the newest version, tests it, prepares the database and puts it online. If a test fails, the old version stays online. Your settings, accounts and drafts stay.

- **You made a fork on GitHub:** tell Git once where the original is: `git remote add upstream https://github.com/chirag-12-mmax/post-approve.git`
- **You downloaded a ZIP:** download the new one, copy `my-app.json` into it, then `npm install` and `npm run deploy`.
- **You changed the code:** `git commit -am "my changes"` first, then update. To put only your own changes online: `npm run deploy`.
- **New computer:** clone, `npm install`, copy `my-app.json` into the folder. Lost it? Run setup with the same short id; it finds your database.

## 10. Costs and limits

| Service | Free | Above that |
| --- | --- | --- |
| Cloudflare Workers | Enough to start | Paid plan from $5 a month |
| Pictures, `simple` way | 1 GB | Paid Workers plan |
| Pictures, `r2` way | 10 GB a month | About $0.02 per GB |
| Built-in writer (Workers AI) | 10,000 units a day for your whole copy. By our estimate about 100 posts | Needs the paid plan, then $0.011 per 1,000 units |
| Google, Meta, LinkedIn | Free | |

See the current prices: [Workers](https://developers.cloudflare.com/workers/platform/pricing/), [R2](https://developers.cloudflare.com/r2/pricing/), [Workers AI](https://developers.cloudflare.com/workers-ai/platform/pricing/). Writing in Claude or ChatGPT does not use the built-in writer.

## 11. Problems

| You see | Do this |
| --- | --- |
| `command not found: node` or `git` | Install it (part 1), then open a new terminal window |
| R2 storage is not switched on | Switch it on (part 1), or run `npm run setup` again and choose `simple` |
| "The file could not be saved" | Try again. With `simple`, the 1 GB or the daily amount may be used up: wait a day or change to `r2` |
| `redirect_uri_mismatch`, "URL blocked", "Invalid redirect" | Run `npm run connect`, choose the service and copy the address again, letter by letter. No slash at the end |
| Google: "access blocked" or "app is being tested" | Add your account as a test user, or press Publish app (part 3) |
| YouTube stops after a week | The Google app is still in Testing. Publish it (part 3) |
| Lost the Google secret | Clients → your client → add a new secret → `npm run connect -- google` |
| Facebook connects but shows no Page | You need full control of the Page, and must tick it in Facebook's window |
| Instagram connects but shows no account | It must be a professional account in the business portfolio you chose |
| "API setup with Unified login" is missing | The Meta app does not belong to a business portfolio |
| "This app is private" | `npm run setup` → add the email under "Who may sign in" |
| YouTube videos stay private | Normal until YouTube has audited your project: [APP-REVIEW.md](APP-REVIEW.md) |
| Error 1102 on some pages | The free Workers plan ran out of computing time. Take the paid plan |
| Everyone must connect again | The app was deleted in Cloudflare and got a new key |
| A post failed | The reason is on the post. More detail: `npx wrangler tail -c wrangler.app.jsonc` |

## Words used here

- **Client id and secret:** the name and password of *your app* at Google, Meta or LinkedIn. The secret goes only into the terminal, never into a chat, an email or GitHub.
- **Redirect address (callback):** where the network sends a person back after login.
- **Connector (MCP):** the address through which Claude or ChatGPT can save drafts here.
- **Tester:** a person you allow to connect before the network has approved your app.
