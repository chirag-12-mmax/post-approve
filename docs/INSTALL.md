# Install on your own account

In the browser only: no terminal and no code. You need a free [GitHub](https://github.com/signup) account and a free [Cloudflare](https://dash.cloudflare.com/sign-up) account. No card.

## 1. Copy the project

Open **[Fork this project](https://github.com/chirag-12-mmax/post-approve/fork)** → keep the name `post-approve` → **Create fork**.

## 2. Put it online

1. Open **[Cloudflare: new application](https://dash.cloudflare.com/?to=/:account/workers-and-pages/create)** → **Continue with GitHub** → allow Cloudflare to see your `post-approve` copy → select it → **Next**.
2. **Project name:** leave `post-approve`.
3. **Deploy command:** delete what is there and write this, with your own Google email:

   ```sh
   APP_EMAIL=you@gmail.com npm run cloud
   ```
4. Turn **Enable Preview builds** off.
5. Press **Deploy** and wait about two minutes. The end of the build log shows **✓ Online** and your address, for example `https://post-approve.YOUR-NAME.workers.dev`.

The database, the storage and the encryption key are made for you. Only the email you wrote can sign in.

## 3. Switch on sign-in

People sign in with Google, so this is needed before the first use.

1. Follow [part 3 of the setup guide](SETUP.md#3-google-sign-in-and-youtube) until Google shows the **Client ID** and **Client secret**. Skip its terminal step.
2. In Cloudflare: your `post-approve` → **Settings** → **Runtime variables and secrets** → **Add variable**. Add both, and tick **Secret** for both:

   | Key | Value |
   | --- | --- |
   | `GOOGLE_CLIENT_ID` | the Client ID |
   | `GOOGLE_CLIENT_SECRET` | the Client secret |
3. Press **Add variables and deploy**. Open your address and sign in.

## 4. Add the networks

Same way: make the app at the network as the [setup guide](SETUP.md) shows, then add its values as secrets.

| Network | Keys |
| --- | --- |
| YouTube | Nothing more. It uses the Google keys |
| Facebook | `FACEBOOK_CLIENT_ID`, `FACEBOOK_CLIENT_SECRET` |
| Instagram | `INSTAGRAM_CLIENT_ID`, `INSTAGRAM_CLIENT_SECRET`, `INSTAGRAM_CONFIG_ID` |
| Threads | `THREADS_CLIENT_ID`, `THREADS_CLIENT_SECRET` |
| LinkedIn | `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` |

Always tick **Secret**. A value without it is removed at the next update. Never put secrets in GitHub or in a chat.

## Change a setting

Cloudflare → your `post-approve` → **Settings** → **Build** → **Build variables and secrets**. Add what you need, then start a new build.

| Build variable | For |
| --- | --- |
| `APP_NAME` | The name people see |
| `APP_OWNER` | Legal name and city on the privacy page. Needed before other people use it |
| `APP_WHO` | Who may sign in: emails with commas, or `everyone` |
| `APP_DOMAIN` | Your own domain, such as `app.mysite.com`, already in this Cloudflare account |
| `APP_STORAGE` | `r2` for larger videos. [Read this first](SETUP.md#1-what-you-need) |
| `APP_ID` | Only if you gave the project another name: write that name |

## Update

On GitHub, open your copy → **Sync fork** → **Update branch**. Cloudflare tests the new version and puts it online by itself. Your accounts, drafts and settings stay.

## If the build fails

| The log says | Do this |
| --- | --- |
| Add the build variable APP_EMAIL | The deploy command is missing your email: see step 2 |
| Authentication error, or a permission for D1 | Cloudflare → Manage account → API tokens → the build token → add **D1: Edit**, then retry the build |
| Add the build variable CLOUDFLARE_ACCOUNT_ID | You have several Cloudflare accounts. Copy the Account ID from Workers & Pages and add it as a build variable |
