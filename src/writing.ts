import type { Env, NetworkId, User } from "./env";
import { planOf } from "./env";
import { audit, now, UserError } from "./lib/util";
import { NETWORKS } from "./networks";

// How a post is written for each network. The built-in writer and the Claude/ChatGPT connector both use this list,
// so a change here changes every draft. `tags` is the most hashtags to use.
export const RULES: Record<NetworkId, { tags: number; how: string }> = {
  facebook: { tags: 2, how: "40 to 90 words. Start with the benefit or a question people really ask. Short paragraphs. End with one easy question or one action. 0 to 2 hashtags." },
  instagram: { tags: 5, how: "The first line must make sense alone and be under 100 characters, because the rest is hidden. Then 40 to 120 words in short lines, using the plain words people search for. End by asking for a save, share or comment that fits. 3 to 5 specific hashtags on the last line, never more than 5." },
  threads: { tags: 1, how: "Under 350 characters. One clear thought in a natural speaking voice, the kind people answer. At most 1 hashtag." },
  youtube: { tags: 3, how: "Title: under 70 characters, with the words people search for first. Description: the first two lines say what the viewer gets, then 40 to 120 words. Up to 3 hashtags at the end." },
  linkedin: { tags: 4, how: "80 to 180 words. The first line gives the main lesson or result. Then short paragraphs with something useful to a professional. End with a question. 3 to 4 hashtags at the end." },
};
export const GENERAL = `Write each network's text separately; never paste one text everywhere.
Use only facts you were given. Never invent prices, offers, dates, numbers, results, customer quotes, addresses or phone numbers. If something is not known, write around it.
Sound like a person who knows the subject. No clickbait, no "link in bio", no asking for tags or likes in return for something, and at most two emojis in a text.
Hashtags must be about this exact subject and place. Do not use general ones such as #viral or #trending.`;

const TAG = /#[\p{L}\p{M}\p{N}_]+/gu;
export const countTags = (s: string) => (s.match(TAG) ?? []).length;
// Models sometimes ignore a limit. This makes sure of it.
export function fit(text: string, network: NetworkId, linkLength: number) {
  let seen = 0;
  let s = text.replace(TAG, (t) => (++seen <= RULES[network].tags ? t : "")).replace(/[ \t]{2,}/g, " ").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
  const max = NETWORKS[network].maxText - (linkLength ? linkLength + 2 : 0);
  if (s.length > max) { const cut = s.slice(0, max), end = Math.max(...[". ", "! ", "? ", "। ", "\n"].map((x) => cut.lastIndexOf(x))); s = (end > max / 2 ? cut.slice(0, end + 1) : cut.slice(0, Math.max(cut.lastIndexOf(" "), max / 2))).trim(); }
  return s;
}

export interface Written { title: string; texts: Partial<Record<NetworkId, string>>; videoTitle: string }
function read(answer: any): any {
  const raw = answer?.choices?.[0]?.message?.content ?? answer?.response ?? answer;
  if (raw && typeof raw === "object") return raw;
  const s = String(raw ?? ""), from = s.indexOf("{"), to = s.lastIndexOf("}");
  try { return JSON.parse(s.slice(from, to + 1)); } catch { return null; }
}

// Turns a word or a sentence into a finished draft for each network.
export async function write(env: Env, user: User, v: { topic: string; link?: string; networks: NetworkId[] }): Promise<Written> {
  const topic = v.topic.trim().slice(0, 1000), networks = [...new Set(v.networks)];
  if (!topic) throw new UserError("Write what the post is about.");
  if (!networks.length) throw new UserError("Choose at least one account.");
  if (!env.AI) throw new UserError("The built-in writer is not switched on here. Ask Claude or ChatGPT, or write the post yourself.");
  const limit = planOf(user).writesPerDay, used = (await env.DB.prepare("SELECT COUNT(*) n FROM audit WHERE user_id=? AND action='ai.write' AND at>?").bind(user.id, now() - 86400_000).first<{ n: number }>())!.n;
  if (used >= limit) throw new UserError(`The built-in writer can be used ${limit} times a day on your plan. You can still write the post yourself.`, 429);
  await audit(env, user.id, "ai.write");

  const messages = [
    { role: "system", content: `You write social media posts for a business owner who gives you only a few words. ${GENERAL}\n\nRules for each network:\n${networks.map((n) => `- ${n}: ${RULES[n].how}`).join("\n")}\n\nAnswer with one JSON object and nothing else: {"title":"short name of the post, under 60 characters, good as words on a picture",${networks.includes("youtube") ? '"video_title":"YouTube title",' : ""}"posts":{${networks.map((n) => `"${n}":"text"`).join(",")}}}` },
    { role: "user", content: [
      `The post is about: ${topic}`,
      user.about && `About the business: ${user.about}`,
      `Language: ${user.language || "the same language and the same alphabet as the words after \"The post is about\""}`,
      user.tags && `Always include these hashtags where the limit allows: ${user.tags}`,
      v.link && "A link is added after the text automatically. Do not write a link.",
    ].filter(Boolean).join("\n") },
  ];
  // The second try asks in the simplest way, for models that do not know the extra settings.
  for (const extra of [{ response_format: { type: "json_object" }, chat_template_kwargs: { enable_thinking: false } }, {}]) {
    let out: any;
    try { out = read(await (env.AI as any).run(env.AI_MODEL, { messages, max_completion_tokens: 4000, temperature: 0.7, ...extra })); }
    catch (e) { console.error("writer", env.AI_MODEL, e); continue; }
    const texts: Written["texts"] = {};
    for (const n of networks) if (typeof out?.posts?.[n] === "string" && out.posts[n].trim()) texts[n] = fit(out.posts[n], n, v.link?.length ?? 0);
    if (networks.every((n) => texts[n])) {
      const title = String(out.title || topic).replace(/\s+/g, " ").trim().slice(0, 100);
      return { title, texts, videoTitle: String(out.video_title || title).replace(/\s+/g, " ").trim().slice(0, 100) };
    }
  }
  throw new UserError("The writer could not finish this one. Try again in a minute, or write the post yourself.", 502);
}
