import type { Env, Media } from "./env";
import { id, now, UserError } from "./lib/util";

const MB = 1024 * 1024, LIMIT = { image: 8 * MB, video: 95 * MB };
const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "video/mp4": "mp4", "video/quicktime": "mov" };
// The type is read from the file's first bytes. The name and the header can be wrong.
export function sniff(b: Uint8Array): string | null {
  const s = (from: number, to: number) => String.fromCharCode(...b.slice(from, to));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && s(1, 4) === "PNG") return "image/png";
  if (s(0, 4) === "RIFF" && s(8, 12) === "WEBP") return "image/webp";
  if (s(0, 4) === "GIF8") return "image/gif";
  if (s(4, 8) === "ftyp") return s(8, 12) === "qt  " ? "video/quicktime" : ["avif", "heic", "mif1"].includes(s(8, 12)) ? null : "video/mp4";
  return null;
}
export async function saveMedia(env: Env, userId: string, body: ReadableStream | null, length: number): Promise<Media> {
  if (!body || !(length > 0)) throw new UserError("The file is empty, or its size is not known.");
  if (length > LIMIT.video) throw new UserError("The file is too large. Videos can have 95 MB, pictures 8 MB.", 413);
  const reader = body.getReader(), first: Uint8Array[] = [];
  let got = 0;
  while (got < 16) { const { done, value } = await reader.read(); if (done) break; first.push(value); got += value.length; }
  const head = new Uint8Array(got);
  first.reduce((at, c) => (head.set(c, at), at + c.length), 0);
  const mime = sniff(head), kind = mime?.startsWith("image/") ? "image" : "video";
  if (!mime) { await reader.cancel(); throw new UserError("Use a JPEG, PNG, WebP or GIF picture, or an MP4 or MOV video."); }
  if (length > LIMIT[kind]) { await reader.cancel(); throw new UserError("Pictures can have at most 8 MB.", 413); }
  const mediaId = id(), key = `${mediaId}.${EXT[mime]}`, sized = new FixedLengthStream(length);
  const copy = (async () => {
    const w = sized.writable.getWriter();
    try { await w.write(head); for (;;) { const { done, value } = await reader.read(); if (done) break; await w.write(value); } await w.close(); }
    catch (e) { await w.abort(e).catch(() => {}); throw e; }
  })();
  const [put, sent] = await Promise.allSettled([env.MEDIA.put(key, sized.readable, { httpMetadata: { contentType: mime } }), copy]);
  if (put.status === "rejected" || sent.status === "rejected") throw new UserError("The file did not arrive complete. Try again.");
  const m: Media = { id: mediaId, user_id: userId, kind, mime, size: length, key, created_at: now() };
  await env.DB.prepare("INSERT INTO media(id,user_id,kind,mime,size,key,created_at) VALUES(?,?,?,?,?,?,?)").bind(m.id, m.user_id, m.kind, m.mime, m.size, m.key, m.created_at).run();
  return m;
}

// Public web addresses only: no IP numbers, ports or local names. Each redirect is checked again.
function publicUrl(raw: string): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new UserError("The picture or video address is not valid."); }
  if (u.protocol !== "https:" || u.port || u.username || !u.hostname.includes(".") || /^[\d.]+$/.test(u.hostname) || u.hostname.startsWith("[") || /\.(local|internal|localhost|home|lan)$/.test(u.hostname)) throw new UserError("The picture or video must be at a public https address.");
  return u;
}
export async function importMedia(env: Env, userId: string, raw: string): Promise<Media> {
  let url = publicUrl(raw);
  for (let i = 0; i < 4; i++) {
    let r: Response;
    try { r = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(60_000), headers: { accept: "image/*,video/*" } }); } catch { throw new UserError("The picture or video address did not answer.", 502); }
    if (r.status >= 300 && r.status < 400 && r.headers.get("location")) { await r.body?.cancel(); url = publicUrl(new URL(r.headers.get("location")!, url).href); continue; }
    if (!r.ok) { await r.body?.cancel(); throw new UserError(`The picture or video address answered ${r.status}.`, 502); }
    const length = Number(r.headers.get("content-length"));
    if (length > 0 && !r.headers.get("content-encoding")) return saveMedia(env, userId, r.body, length);
    // No size given: read it, but never more than a picture's limit.
    const parts: Uint8Array[] = []; let n = 0;
    for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) { n += c.length; if (n > LIMIT.image) throw new UserError("The file is too large, or its server does not say its size.", 413); parts.push(c); }
    return saveMedia(env, userId, new Blob(parts).stream(), n);
  }
  throw new UserError("The picture or video address redirects too many times.");
}

// Networks fetch media from here. The name is a random UUID, so an address cannot be guessed.
export async function serveMedia(env: Env, key: string, req: Request): Promise<Response> {
  if (!/^[0-9a-f-]{36}\.[a-z0-9]{3,4}$/.test(key)) return new Response("Not found", { status: 404 });
  const wants = /^bytes=\d*-\d*$/.test(req.headers.get("range") ?? "");
  let o: R2ObjectBody | null;
  try { o = await env.MEDIA.get(key, wants ? { range: req.headers } : {}); } catch { return new Response(null, { status: 416 }); }
  if (!o) return new Response("Not found", { status: 404 });
  const h = new Headers({ "content-type": o.httpMetadata?.contentType ?? "application/octet-stream", "accept-ranges": "bytes", "cache-control": "public, max-age=3600", "x-content-type-options": "nosniff", "x-robots-tag": "noindex", "content-security-policy": "default-src 'none'; sandbox" });
  const r = o.range as { offset?: number; length?: number; suffix?: number } | undefined;
  if (wants && r) {
    const start = r.suffix !== undefined ? Math.max(0, o.size - r.suffix) : r.offset ?? 0, len = r.suffix !== undefined ? o.size - start : r.length ?? o.size - start;
    h.set("content-range", `bytes ${start}-${start + len - 1}/${o.size}`); h.set("content-length", String(len));
    return new Response(o.body, { status: 206, headers: h });
  }
  h.set("content-length", String(o.size));
  return new Response(o.body, { headers: h });
}
