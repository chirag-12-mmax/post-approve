# PostApprove

Give a few words. Get a separate post for Facebook, Instagram, Threads, YouTube and LinkedIn. Approve each one, and only then it goes out.

```
"new cotton sarees" ─▶ a draft for each account ─▶ you press Approve ─▶ Facebook · Instagram · Threads · YouTube · LinkedIn
 (website, Claude or ChatGPT)
```

## Put your own copy online

**In the browser, without a terminal: [docs/INSTALL.md](docs/INSTALL.md).** This is the easiest way.

**With a terminal:** you need [Node.js 22 or newer](https://nodejs.org), Git and a free [Cloudflare](https://dash.cloudflare.com/sign-up) account. No card is needed.

```sh
git clone https://github.com/chirag-12-mmax/post-approve.git
cd post-approve
npm install
npm run setup
```

`setup` asks a few questions, then creates the database and storage, puts the app online and gives you its address. No code to edit. If it stops, fix what it says and run it again; it continues.

| Command | What it does |
| --- | --- |
| `npm run setup` | First time, or to change your name, address, email or who may sign in |
| `npm run connect` | Adds Google, Facebook, Instagram, Threads or LinkedIn and shows the exact addresses to copy |
| `npm run doctor` | Shows what is ready and what is missing |
| `npm run update` | Gets the newest version, tests it and puts it online. Your settings and data stay |
| `npm run deploy` | Puts your own code changes online |
| `npm run plan -- customer@example.com pro` | Changes a customer's plan |

## Guides

| Guide | For whom |
| --- | --- |
| [docs/INSTALL.md](docs/INSTALL.md) | You: put it online in the browser and update with one click |
| [docs/SETUP.md](docs/SETUP.md) | You: every step, every outside account, costs and problems |
| `YOUR-ADDRESS/help` | The people who use your copy: connecting, posting, Claude and ChatGPT |
| [docs/APP-REVIEW.md](docs/APP-REVIEW.md) | You, before other people connect their accounts |

## Use it

1. Sign in and connect your accounts.
2. Settings → write once what your business does, the language and your hashtags.
3. **New post** → a few words → **Write my posts**. Or say it to Claude or ChatGPT after adding `https://YOUR-ADDRESS/mcp` as a connector.
4. Check each text, add a picture or make one from words, then approve now or for later.

## Where your things are

| What | Where | Touched by an update? |
| --- | --- | --- |
| Your answers and ids | `my-app.json` on your computer, not in Git. Keep a copy | No |
| Ids and secrets of Google, Meta, LinkedIn | Cloudflare, encrypted | No |
| Accounts, drafts, pictures | Your Cloudflare database and storage | Only new columns or tables are added |

## Change it

| To change | Edit |
| --- | --- |
| How posts are written for each network | `src/writing.ts` |
| Plan limits | `src/env.ts` |
| Pages and texts | `src/views.ts`, `public/app.css`, `public/logo.svg` |
| The AI model of the built-in writer | `"vars": { "AI_MODEL": "…" }` in `my-app.json` |
| Add a network | one file in `src/networks/`, then list it in `src/networks/index.ts` |

Then `npm run deploy`. Commit your changes, so `npm run update` can combine them with new versions.

## Try it on your computer

`npm install && npm run dev` → http://localhost:8787 → "Sign in for local testing". The built-in writer works only online. `npm test` uses stand-ins and never touches a real account.

## How it is kept safe

- The AI can only write drafts. Approving is possible only on the signed-in website, for exactly the text on the screen.
- Accounts are connected on each network's own page. Passwords are never seen; tokens are AES-256-GCM encrypted.
- A post is never sent twice by itself. When a network gives no clear answer, it waits for a person.
- Each user sees only their own data.

Not included: payments, LinkedIn company pages, making videos.
