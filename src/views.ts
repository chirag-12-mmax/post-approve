import { html, raw } from "hono/html";
import type { Env, TargetStatus, User } from "./env";
import { PLANS, planOf } from "./env";
import type { Account } from "./env";
import { NETWORKS } from "./networks";
import { withLink, type Network } from "./networks/types";
import type { FullPost, FullTarget, listPosts } from "./posts";

type H = ReturnType<typeof html>;
const ICONS: Record<string, string> = {
  facebook: "f", instagram: "◎", threads: "@", youtube: "▶", linkedin: "in",
};
const badge = (n: string) => html`<span class="net net-${n}" aria-hidden="true">${ICONS[n]}</span>`;
const STATUS: Record<TargetStatus, [string, string]> = { draft: ["To review", "wait"], approved: ["Scheduled", "go"], publishing: ["Posting", "go"], published: ["Live", "ok"], failed: ["Not posted", "bad"], unknown: ["Check first", "bad"], rejected: ["Left out", "off"] };
const chip = (s: TargetStatus) => html`<span class="chip ${STATUS[s][1]}">${STATUS[s][0]}</span>`;
const when = (t: number) => html`<time datetime="${new Date(t).toISOString()}" data-local>${new Date(t).toISOString().slice(0, 16).replace("T", " ")} UTC</time>`;
const csrfField = (csrf: string) => html`<input type="hidden" name="csrf" value="${csrf}">`;

export function page(env: Env, o: { title: string; user?: User | null; csrf?: string; body: H; refresh?: boolean }) {
  return html`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${o.title} · ${env.APP_NAME}</title><link rel="icon" href="/logo.svg"><link rel="stylesheet" href="/app.css"><script src="/app.js" defer></script></head>
<body ${o.refresh ? raw('data-refresh="4"') : ""}><a class="skip" href="#main">Skip to content</a>
<header class="top"><a class="brand" href="${o.user ? "/dashboard" : "/"}"><img src="/logo.svg" alt="" width="36" height="36">${env.APP_NAME}</a>
<nav>${o.user ? html`<a href="/posts/new">New post</a><a href="/posts">Posts</a><a href="/dashboard">Accounts</a><a href="/settings">Settings</a><form method="post" action="/logout">${csrfField(o.csrf!)}<button class="plain">Sign out</button></form>` : html`<a class="btn" href="/login">Sign in</a>`}</nav></header>
<main id="main">${o.body}</main>
<footer><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/help">Help</a></footer></body></html>`;
}

export const landing = (env: Env, nets: Network[]) => html`<section class="hero"><h1>Say what it is about. Approve the posts.</h1>
<p class="lead">Connect your social accounts once. Give a few words, here or in Claude or ChatGPT, and get a separate post for each network. Publish the ones you like.</p><p><a class="btn big" href="/login">Get started</a></p>
<ul class="nets">${nets.map((n) => html`<li>${badge(n.id)}${n.name}</li>`)}</ul></section>
<ol class="steps"><li><b>Connect your accounts</b><p>You sign in on each network’s own page. We never see your password.</p></li><li><b>Give a few words</b><p>Type them here, or add the connector to Claude or ChatGPT and ask there.</p></li><li><b>Approve</b><p>Nothing goes out without your click. The AI has no way to publish.</p></li></ol>`;

export const login = (o: { google: boolean; dev: boolean; next: string }) => html`<section class="narrow card"><h1>Sign in</h1><p>New here? This also creates your account.</p>
${o.google ? html`<p><a class="btn big" href="/login/google?next=${encodeURIComponent(o.next)}">Continue with Google</a></p>` : html`<p class="note bad">Google sign-in is not set up yet. The owner needs to add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.</p>`}
${o.dev ? html`<form method="post" action="/login/dev"><input type="hidden" name="next" value="${o.next}"><label>Local test email<input type="email" name="email" value="you@example.com" required></label><button class="btn line">Sign in for local testing</button></form>` : ""}
<p class="small">By continuing you agree to the <a href="/terms">terms</a> and <a href="/privacy">privacy policy</a>.</p></section>`;

const NOTICES: Record<string, string> = { connected: "connected.", cancelled: "was not connected. You can try again any time.", removed: "disconnected." };
export const dashboard = (env: Env, o: { user: User; csrf: string; nets: Network[]; accounts: Account[]; notice?: string; network?: string }) => html`<h1>Your accounts</h1>
${o.accounts.length ? "" : html`<p class="note">First time here? The <a href="/help">guide</a> shows every step, from connecting an account to your first post.</p>`}
${o.notice && NOTICES[o.notice] ? html`<p class="note" role="status">${NETWORKS[o.network as keyof typeof NETWORKS]?.name ?? "Account"} ${NOTICES[o.notice]}</p>` : ""}
<section class="card"><p class="small">${o.accounts.length} of ${planOf(o.user).accounts} accounts on the ${planOf(o.user).name} plan</p>
<ul class="accounts">${o.nets.map((n) => { const mine = o.accounts.filter((a) => a.network === n.id); return html`<li><div class="row"><span class="who">${badge(n.id)}<b>${n.name}</b></span><a class="btn ${mine.length ? "line" : ""}" href="/connect/${n.id}">${mine.length ? "Add or refresh" : "Connect"}</a></div>
${mine.map((a) => html`<div class="row sub"><span>${a.name} ${a.status === "connected" ? html`<span class="chip ok">Connected</span>` : html`<span class="chip bad">Connect again</span>`}</span><form method="post" action="/accounts/${a.id}/disconnect" data-confirm="Disconnect ${a.name}? Posts waiting for it will not go out.">${csrfField(o.csrf)}<button class="plain">Disconnect</button></form></div>`)}</li>`; })}</ul>
${o.nets.length ? "" : html`<p class="note bad">No network is set up yet. See docs/SETUP.md.</p>`}</section>
<section class="card"><h2>Connect Claude or ChatGPT</h2><p>Add this address as a custom connector, then sign in and allow it.</p>
<div class="copy"><code id="mcp">${env.APP_URL}/mcp</code><button class="btn line" data-copy="mcp">Copy</button></div>
<p><a href="/help#ai">Steps for Claude and ChatGPT</a></p>
<p>Then just say: <q>Post about our new website.</q></p></section>`;

export const postsPage = (o: { list: Awaited<ReturnType<typeof listPosts>>; csrf: string }) => html`<div class="row"><h1>Posts</h1><a class="btn" href="/posts/new">New post</a></div>
${o.list.length ? html`<ul class="posts">${o.list.map((p) => html`<li><a href="/posts/${p.id}"><b>${p.title}</b><span class="small">${p.created_via} · ${when(p.created_at)}</span><span>${p.drafts ? html`<span class="chip wait">${p.drafts} to review</span>` : ""}${p.sending ? html`<span class="chip go">${p.sending} on the way</span>` : ""}${p.published ? html`<span class="chip ok">${p.published} live</span>` : ""}${p.problems ? html`<span class="chip bad">${p.problems} need attention</span>` : ""}</span></a></li>`)}</ul>` : html`<section class="card"><p>No posts yet. Ask Claude or ChatGPT to prepare one, or write it here.</p></section>`}`;

const pick = (accounts: Account[], all: boolean) => html`<fieldset><legend>Accounts</legend>${accounts.map((a) => html`<label class="check"><input type="checkbox" name="account" value="${a.id}" ${all ? raw("checked") : ""}>${badge(a.network)} ${NETWORKS[a.network].name} · ${a.name}</label>`)}</fieldset>`;
// The shortest way to a post: a few words and one button.
const topicBox = (o: { accounts: Account[]; csrf: string; about: boolean }) => html`<form class="card" method="post" action="/posts/write" data-busy="Writing your posts… up to a minute">${csrfField(o.csrf)}
<label class="topic">What is the post about?<input name="topic" maxlength="1000" required autocomplete="off" placeholder="For example: new cotton sarees"></label>
${pick(o.accounts, true)}<details><summary>Add a link</summary><label>Link<input name="link" type="url" maxlength="2000"></label></details>
<button class="btn big">Write my posts</button><p class="small">You get a separate text for each network. Nothing is published until you approve it.${o.about ? "" : html` <a href="/settings">Tell us about your business once</a> for better posts.`}</p></form>`;
export const newPost = (o: { accounts: Account[]; csrf: string; writer: boolean; about: boolean }) => {
  if (!o.accounts.length) return html`<h1>New post</h1><section class="card"><p><a href="/dashboard">Connect an account</a> first.</p></section>`;
  const own = html`<form method="post" action="/posts/new">${csrfField(o.csrf)}
<label>Short name<input name="title" maxlength="200" required></label><label>Text<textarea name="text" rows="8" maxlength="10000"></textarea></label><label>Link (optional)<input name="link" type="url" maxlength="2000"></label>
${pick(o.accounts, false)}<button class="btn">Continue to review</button><p class="small">You can change the text for each account and add a picture on the next page.</p></form>`;
  return html`<h1>New post</h1>${o.writer ? html`${topicBox(o)}<details class="card"><summary>Write it myself</summary>${own}</details>` : html`<section class="card">${own}</section>`}`;
};

export function review(o: { post: FullPost; current: FullTarget; csrf: string }) {
  const { post, current: t, csrf } = o, n = NETWORKS[t.network], done = post.targets.filter((x) => x.status !== "draft").length, act = `/posts/${post.id}/${t.id}`, draft = t.status === "draft", base = post.link && !t.text.includes(post.link) ? withLink("", post.link).length : 0;
  return html`<p class="small"><a href="/posts">← Posts</a></p><h1>${post.title}</h1><p class="small">Prepared by ${post.created_via} · ${when(post.created_at)} · ${done} of ${post.targets.length} handled</p>
<nav class="tabs" aria-label="Accounts">${post.targets.map((x) => html`<a href="/posts/${post.id}?t=${x.id}" ${x.id === t.id ? raw('aria-current="page"') : ""}>${badge(x.network)}<b>${NETWORKS[x.network].name}</b><span class="small">${x.account_name}</span>${chip(x.status)}</a>`)}</nav>
<section class="card review" data-target="${act}" data-csrf="${csrf}" data-network="${t.network}" data-name="${t.account_name}" data-media="${t.media ? `/m/${t.media.key}` : ""}" data-mime="${t.media?.mime ?? ""}">
<div class="media">${t.media ? (t.media.kind === "video" ? html`<video src="/m/${t.media.key}" controls muted playsinline preload="metadata"></video>` : html`<img src="/m/${t.media.key}" alt="Picture for this post">`) : html`<div class="blank">No picture or video</div>`}
${draft ? html`<label class="btn line file">${t.media ? "Replace" : "Add picture or video"}<input type="file" id="file" accept="image/*,video/mp4,video/quicktime"></label>${t.network === "youtube" ? "" : html`<details><summary>Make a picture with words</summary><label>Words<textarea id="words" rows="3" maxlength="120">${post.title}</textarea></label><button type="button" class="btn line" id="make">Make the picture</button></details>`}<p class="small" id="file-note" role="status"></p>` : ""}</div>
<div><h2>${n.name} · ${t.account_name}</h2>${t.error ? html`<p class="note bad">${t.error}</p>` : ""}
${t.status === "unknown" ? html`<p>Look at the account first. Only prepare it again if the post is not there.</p>` : ""}
${draft ? html`<form method="post" action="${act}/approve" id="approve">${csrfField(csrf)}<input type="hidden" name="version" value="${t.version}"><input type="hidden" name="run_at" value="">
${n.hasTitle ? html`<label>Title<input name="title" maxlength="100" value="${t.title}"></label>` : html`<input type="hidden" name="title" value="${t.title}">`}
<label>Text<textarea name="text" rows="12" maxlength="10000" data-max="${n.maxText}" data-extra="${base}" data-link="${post.link}">${t.text}</textarea></label>
<p class="small"><span id="count"></span>${post.link ? html` · Link: <a href="${post.link}" target="_blank" rel="noopener noreferrer">${post.link}</a>${base ? " (added at the end)" : ""}` : ""}</p>
${t.problem ? html`<p class="note bad" id="problem">${t.problem}</p>` : ""}
<details><summary>Post later instead</summary><label>Date and time<input type="datetime-local" id="later"></label></details>
<div class="actions"><button class="btn big" id="go">Approve and post on ${n.name}</button><button class="btn line" formaction="${act}/save" formnovalidate>Save changes</button><button class="plain" formaction="${act}/reject" formnovalidate>Leave this one out</button></div></form>`
    : html`${t.title && n.hasTitle ? html`<p><b>${t.title}</b></p>` : ""}<pre class="text">${withLink(t.text, post.link)}</pre>
${t.status === "approved" && t.run_at ? html`<p>Goes out ${when(t.run_at)}.</p><form method="post" action="${act}/reject">${csrfField(csrf)}<button class="btn line">Stop this post</button></form>` : ""}
${t.url ? html`<p><a class="btn line" href="${t.url}" target="_blank" rel="noopener noreferrer">Open the post</a></p>` : ""}
${["failed", "unknown", "rejected"].includes(t.status) ? html`<form method="post" action="${act}/reopen" ${t.status === "unknown" ? raw('data-confirm="Did you check that the post is not already there? Sending it again could post it twice."') : ""}>${csrfField(csrf)}<button class="btn line">Prepare it again</button></form>` : ""}`}</div></section>`;
}

export const settings = (o: { saved: boolean; user: User; csrf: string; apps: { id: string; name: string; at: number; scope: string[] }[] }) => html`<h1>Settings</h1>${o.saved ? html`<p class="note" role="status">Saved. New posts will use it.</p>` : ""}
<section class="card"><h2>About your business</h2><p>Write this once. Every post uses it, also when Claude or ChatGPT writes.</p><form method="post" action="/settings/about">${csrfField(o.csrf)}
<label>What you do, where, and for whom<textarea name="about" rows="5" maxlength="1500" placeholder="For example: We sell handmade cotton sarees in Rajkot. Most buyers are women aged 25 to 50. Friendly and simple style.">${o.user.about}</textarea></label>
<label>Language for posts<input name="language" maxlength="60" value="${o.user.language}" placeholder="For example: Gujarati, or Hindi in English letters"></label>
<label>Hashtags to always use, up to 5<input name="tags" maxlength="200" value="${o.user.tags}" placeholder="#yourbrand"></label><button class="btn">Save</button></form></section>
<section class="card"><p>${o.user.name ? html`<b>${o.user.name}</b><br>` : ""}${o.user.email}</p><p class="small">${planOf(o.user).name} plan: ${planOf(o.user).accounts} accounts and ${planOf(o.user).postsPerMonth} posts a month.</p></section>
<section class="card"><h2>Connected AI apps</h2>${o.apps.length ? html`<ul class="accounts">${o.apps.map((a) => html`<li><div class="row"><span><b>${a.name}</b> <span class="small">since ${when(a.at)}</span></span><form method="post" action="/apps/revoke" data-confirm="Remove ${a.name}? It will no longer be able to read or write drafts.">${csrfField(o.csrf)}<input type="hidden" name="grant" value="${a.id}"><button class="plain">Remove</button></form></div></li>`)}</ul>` : html`<p>None yet.</p>`}</section>
<section class="card danger"><h2>Delete my account</h2><p>Removes your connected accounts, drafts, pictures and history from here. Posts already on your social networks stay there.</p><form method="post" action="/settings/delete" data-confirm="Delete your account and everything in it? This cannot be undone.">${csrfField(o.csrf)}<label>Type your email to confirm<input name="email" type="email" required autocomplete="off"></label><button class="btn bad">Delete my account</button></form></section>`;

export const consent = (env: Env, o: { handle: string; client: string; domain?: string; host: string; local: boolean; email: string; scopes: { id: string; text: string }[] }) => html`<section class="narrow card"><h1>Allow ${o.client} to prepare posts?</h1>
<p>Signed in as <b>${o.email}</b>. ${o.domain ? html`The app is published by <b>${o.domain}</b>.` : "The app gave this name itself; it is not verified."} Access goes to <b>${o.host}</b>.</p>
${o.local ? html`<p class="note bad">This sends access to a program on your computer. Continue only if you just started this yourself.</p>` : ""}
<form method="post" action="/authorize"><input type="hidden" name="handle" value="${o.handle}"><ul class="scopes">${o.scopes.map((s) => html`<li><input type="hidden" name="scope" value="${s.id}">${s.text}</li>`)}</ul><p><b>It can never approve or publish.</b> Only you can, on ${env.APP_NAME}.</p>
<div class="actions"><button class="btn big" name="decision" value="approve">Allow</button><button class="btn line" name="decision" value="deny">Cancel</button></div></form></section>`;

export const message = (title: string, text: string, back = "/dashboard") => html`<section class="narrow card"><h1>${title}</h1><p>${text}</p><p><a class="btn line" href="${back}">Go back</a></p></section>`;

export const privacy = (env: Env) => html`<article class="legal"><h1>Privacy policy</h1><p>${env.APP_NAME} is run by ${env.OPERATOR}. Contact: <a href="mailto:${env.SUPPORT_EMAIL}">${env.SUPPORT_EMAIL}</a>.</p>
<h2>What we keep</h2><ul><li>Your name and email address from Google sign-in.</li><li>For each social account you connect: its id, its name and an access token. Tokens are encrypted. We never receive your password.</li><li>What you write about your business in Settings.</li><li>The drafts, pictures, videos and links you or your AI app add, and the results of posting.</li><li>A record of approvals and connections, to protect your account.</li></ul>
<h2>How we use it</h2><p>Only to prepare and publish the posts you approve and to show you the results. We do not sell your data, use it for advertising or train AI models with it.</p>
<h2>Who receives it</h2><p>The social networks you connect receive the posts you approve. The AI app you connect can read your account names, what you wrote about your business, drafts and results. When you use the built-in writer, your words and what you wrote about your business go to an AI model run by Cloudflare. Cloudflare hosts the service.</p>
<h2>YouTube and Google</h2><p>YouTube features use YouTube API Services. Google’s <a href="https://policies.google.com/privacy">privacy policy</a> and the <a href="https://www.youtube.com/t/terms">YouTube Terms of Service</a> also apply. You can remove our access at <a href="https://security.google.com/settings/security/permissions">Google’s security settings</a>. Our use of information received from Google APIs follows the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited Use requirements.</p>
<h2>How long</h2><p>Until you disconnect an account or delete your data. Disconnecting removes the token at once. Settings → Delete my account removes everything here.</p><h2 id="delete">Delete your data</h2><p>Use Settings → Delete my account, or write to <a href="mailto:${env.SUPPORT_EMAIL}">${env.SUPPORT_EMAIL}</a>.</p></article>`;
export const terms = (env: Env) => html`<article class="legal"><h1>Terms of use</h1><p>By using ${env.APP_NAME} you agree to these terms.</p><ul><li>Connect only accounts that you own or are allowed to manage.</li><li>You decide what is published. You are responsible for the posts you approve, including text written by an AI.</li><li>Do not post spam, illegal content or anything that breaks the rules of the network. By connecting YouTube you also agree to the <a href="https://www.youtube.com/t/terms">YouTube Terms of Service</a>.</li><li>Social networks can change or limit their service. We cannot promise that every post goes out on time.</li><li>We may close accounts that are used for abuse.</li><li>You can stop at any time by deleting your account.</li></ul><p>Questions: <a href="mailto:${env.SUPPORT_EMAIL}">${env.SUPPORT_EMAIL}</a></p></article>`;
export { PLANS };
