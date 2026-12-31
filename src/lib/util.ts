import type { Env } from "../env";

export const now = () => Date.now();
export const id = () => crypto.randomUUID();
export const isLocal = (env: Env) => ["localhost", "127.0.0.1"].includes(new URL(env.APP_URL).hostname);

// Shown to the person as it is, so the text must be plain and safe.
export class UserError extends Error {
  constructor(message: string, public status: 400 | 403 | 404 | 409 | 413 | 429 | 502 = 400) { super(message); }
}

const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const b64url = (b: Uint8Array) => b64(b).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const unb64url = (s: string) => unb64(s.replace(/-/g, "+").replace(/_/g, "/"));
export const randomToken = () => b64url(crypto.getRandomValues(new Uint8Array(32)));
export async function sha256(s: string) { return b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))); }

async function key(env: Env) {
  let raw: Uint8Array;
  try { raw = unb64(env.TOKEN_KEY); } catch { raw = new Uint8Array(); }
  if (raw.length !== 32) throw new Error("TOKEN_KEY must be 32 random bytes in base64 (openssl rand -base64 32)");
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}
// `bind` ties the text to one account row: a value copied to another row will not decrypt.
export async function seal(env: Env, plain: string, bind: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(bind) }, await key(env), new TextEncoder().encode(plain));
  return `1.${b64(iv)}.${b64(new Uint8Array(ct))}`;
}
export async function open(env: Env, sealed: string, bind: string) {
  const [v, iv, ct] = sealed.split(".");
  if (v !== "1" || !iv || !ct) throw new Error("Unknown token format");
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv), additionalData: new TextEncoder().encode(bind) }, await key(env), unb64(ct)));
}
export const audit = (env: Env, userId: string, action: string, detail = "") =>
  env.DB.prepare("INSERT INTO audit(user_id,action,detail,at) VALUES(?,?,?,?)").bind(userId, action, detail.slice(0, 300), now()).run();
