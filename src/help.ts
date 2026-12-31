import { html } from "hono/html";
import type { Env, NetworkId } from "./env";
import { PLANS } from "./env";
import { maxVideo } from "./store";
import type { Network } from "./networks/types";

// The guide for people who use this copy. Only networks that are switched on are shown.
const BEFORE: Record<NetworkId, [string, string, string]> = {
  facebook: ["A Facebook Page that you manage. Personal profiles cannot be used; this is Facebook’s rule.", "Tick the Page when Facebook asks which ones to share.", "Text, a link, a picture or a video"],
  instagram: ["A professional account (Business or Creator) in a business portfolio. To switch: Instagram app → Settings → Account type and tools → Switch to professional account.", "Log in with Instagram or Facebook, choose the business portfolio, then the account.", "A picture or a video is always needed. At most 5 hashtags"],
  threads: ["A Threads profile.", "Log in and allow posting.", "Up to 500 characters. A picture or video is optional"],
  youtube: ["A YouTube channel.", "Choose the Google account that has the channel, and tick the box for uploading videos.", "A video and a title are always needed"],
  linkedin: ["Your personal LinkedIn profile. Company pages are not supported.", "Log in and allow posting. LinkedIn asks for this again about every 60 days.", "Text, a link or a picture. No videos yet"],
};

export const help = (env: Env, nets: Network[]) => html`<article class="legal help"><h1>How to use ${env.APP_NAME}</h1>
<p class="lead">Connect once. After that, a post takes three steps: a few words, a look, a click.</p>
<nav aria-label="On this page"><a href="#connect">Connect accounts</a><a href="#about">About your business</a><a href="#post">Make a post</a><a href="#ai">Claude and ChatGPT</a><a href="#problems">Problems</a><a href="#safe">Safety</a></nav>

<h2 id="connect">1. Connect your accounts</h2>
<p>Open <a href="/dashboard">Accounts</a> and press Connect. You log in on the network’s own page, so we never see your password.</p>
${nets.map((n) => html`<h3>${n.name}</h3><ul><li><b>You need:</b> ${BEFORE[n.id][0]}</li><li><b>When connecting:</b> ${BEFORE[n.id][1]}</li><li><b>What you can post:</b> ${BEFORE[n.id][2]}.</li></ul>`)}

<h2 id="about">2. Tell us about your business, once</h2>
<p>In <a href="/settings">Settings</a> write what you do, where, and for whom. Choose the language and the hashtags you always want. Every post uses this, so a few words are enough later.</p>
<p class="note">Good example: We sell handmade cotton sarees in Rajkot. Most buyers are women aged 25 to 50. Friendly and simple style. We deliver all over India.</p>

<h2 id="post">3. Make a post</h2>
<ol><li>Open <a href="/posts/new">New post</a>, write what it is about, and press <b>Write my posts</b>.</li>
<li>Each account has its own text. Read it. Check names, prices and dates, because an AI can make mistakes.</li>
<li>Add a picture or video. No picture? Open <b>Make a picture with words</b>. The same picture goes to your other accounts that have none.</li>
<li>Press <b>Approve and post</b>. Repeat for each account, or press <b>Leave this one out</b>.</li></ol>
<h3>Post it later</h3><p>Open <b>Post later instead</b> and choose a time in the next 180 days. Until then you can stop it under Posts.</p>
<h3>What reaches more people</h3><ul><li>Post about one thing at a time, and say in the first line why it matters.</li><li>Use a real photo of your product, place or team.</li><li>Post regularly and answer comments quickly.</li><li>See which posts do well on the network itself, and make more like those.</li></ul><p>Nobody can promise how many people a network will show a post to.</p>

<h2 id="ai">4. Use it from Claude or ChatGPT</h2>
<p>This is optional. Your AI app writes the drafts, and you approve them here. Address to add:</p><div class="copy"><code id="mcp">${env.APP_URL}/mcp</code><button class="btn line" data-copy="mcp">Copy</button></div>
<h3>Claude</h3><ol><li>Open the settings and choose Connectors.</li><li>Press Add, then Add custom connector. Paste the address.</li><li>Press Connect, sign in here and press Allow.</li></ol><p>In a Team or Enterprise workspace an owner has to add it first. The free plan allows one custom connector.</p>
<h3>ChatGPT</h3><ol><li>On the web, open Plugins, press the plus button and choose Add custom MCP server. Developer mode may have to be switched on in the settings first.</li><li>Paste the address as the server URL and choose OAuth.</li><li>Sign in here and press Allow.</li></ol><p>ChatGPT decides which plans may use this. If yours can only read, it cannot save drafts; use New post on this website instead.</p>
<h3>Then say, for example</h3><ul><li>Post about our Diwali offer: 20% off until Sunday.</li><li>Prepare a post for Instagram only: new blue saree.</li><li>Make the LinkedIn text shorter.</li><li>Did my last post go out?</li></ul><p>Open the link it gives you and approve there.</p>

<h2 id="problems">If something does not work</h2>
<dl><dt>The network says I have no access, or the app is not active</dt><dd>The network has not approved this app for everyone yet, or you are not on its tester list. Write to us.</dd>
<dt>Connect again</dt><dd>The network ended the permission. Press Add or refresh under Accounts. Your drafts stay.</dd>
<dt>Not posted</dt><dd>The reason is shown on the post. Fix it, press Prepare it again, and approve once more.</dd>
<dt>Check first</dt><dd>The network gave no clear answer. Look at the account before you prepare the post again, so it does not appear twice.</dd>
<dt>Posting takes long</dt><dd>Instagram, Threads and YouTube first process a video. That can take several minutes. You may close the page.</dd>
<dt>My YouTube video is private</dt><dd>YouTube keeps uploads private until it has checked the app that sent them. You can change it in YouTube Studio if YouTube allows it.</dd>
<dt>The file is not accepted</dt><dd>Pictures: JPEG, PNG, WebP or GIF, up to 8 MB. Videos: MP4 or MOV, up to ${maxVideo(env) / 1048576} MB.</dd>
<dt>The writer cannot be used now</dt><dd>The daily amount is used up, or the service is busy. Write the post yourself, use Claude or ChatGPT, or try tomorrow. The ${PLANS.free!.name} plan has ${PLANS.free!.writesPerDay} uses a day and ${PLANS.free!.postsPerMonth} posts a month.</dd></dl>

<h2 id="safe">Is it safe?</h2>
<ul><li>Nothing is published without your click on this website. Claude and ChatGPT cannot approve or publish.</li><li>Disconnect an account at any time under Accounts. Remove an AI app or delete everything under Settings.</li><li>Never send anyone your passwords, not even us.</li></ul>
<p>Still stuck? Write to <a href="mailto:${env.SUPPORT_EMAIL}">${env.SUPPORT_EMAIL}</a>.</p></article>`;
