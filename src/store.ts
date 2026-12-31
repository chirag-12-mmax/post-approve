import type { Env } from "./env";

// Where pictures and videos are kept. Two choices, made in `npm run setup`:
//   simple  Cloudflare KV. Free without a card, but a file can have 25 MB at most and all files together 1 GB.
//   r2      Cloudflare R2. Larger files and more space; Cloudflare asks for a card.
// After a change from simple to r2, older files are still found in KV.
const MB = 1024 * 1024;
export const maxVideo = (env: Env) => (env.MEDIA ? 95 : 25) * MB;
// KV space is small, so files of finished posts are removed after this many days.
export const keepDays = (env: Env) => (env.MEDIA ? 0 : 30);

export interface Stored { body: ReadableStream | ArrayBuffer; type: string; size: number; start: number; length: number }
export async function putFile(env: Env, key: string, body: ReadableStream, type: string) {
  if (env.MEDIA) await env.MEDIA.put(key, body, { httpMetadata: { contentType: type } });
  else await env.MEDIA_KV.put(key, body, { metadata: { type } });
}
// Returns null when there is no such file, and throws RangeError for a part outside the file.
export async function getFile(env: Env, key: string, range?: string | null): Promise<Stored | null> {
  const part = (size: number) => {
    const [, a = "", b = ""] = /^bytes=(\d*)-(\d*)$/.exec(range ?? "") ?? [];
    if (!a && !b) return { start: 0, length: size };
    const start = a ? Number(a) : Math.max(0, size - Number(b)), end = a && b ? Math.min(Number(b), size - 1) : size - 1;
    if (start > end) throw new RangeError();
    return { start, length: end - start + 1 };
  };
  if (env.MEDIA) {
    const head = await env.MEDIA.head(key);
    if (head) {
      const p = part(head.size), o = await env.MEDIA.get(key, p.length === head.size ? {} : { range: { offset: p.start, length: p.length } });
      if (o) return { body: o.body, type: head.httpMetadata?.contentType ?? "application/octet-stream", size: head.size, ...p };
    }
  }
  const { value, metadata } = await env.MEDIA_KV.getWithMetadata<{ type: string }>(key, "arrayBuffer");
  if (!value) return null;
  const p = part(value.byteLength);
  return { body: p.length === value.byteLength ? value : value.slice(p.start, p.start + p.length), type: metadata?.type ?? "application/octet-stream", size: value.byteLength, ...p };
}
export async function deleteFiles(env: Env, keys: string[]) {
  for (let i = 0; env.MEDIA && i < keys.length; i += 1000) await env.MEDIA.delete(keys.slice(i, i + 1000));
  // With R2 this only matters for files from before the change.
  for (let i = 0; i < keys.length; i += 20) await Promise.all(keys.slice(i, i + 20).map((k) => env.MEDIA_KV.delete(k)));
}
