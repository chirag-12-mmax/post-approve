import type { Env, NetworkId } from "../env";
import { facebook } from "./facebook";
import { instagram } from "./instagram";
import { linkedin } from "./linkedin";
import { threads } from "./threads";
import { withLink, type Draft, type Network } from "./types";
import { youtube } from "./youtube";

export const NETWORKS: Record<NetworkId, Network> = { facebook, instagram, threads, youtube, linkedin };
export const networkOf = (id: string): Network | undefined => (Object.hasOwn(NETWORKS, id) ? NETWORKS[id as NetworkId] : undefined);
// Switched on in NETWORKS and has its id and secret.
export const available = (env: Env) => env.NETWORKS.split(",").map((s) => networkOf(s.trim())).filter((n): n is Network => { const c = n?.credentials(env); return !!(n && c?.id && c.secret); });
export function problemWith(n: Network, d: Draft): string {
  if (!d.text.trim() && !d.media) return "Write the text first.";
  const length = withLink(d.text, d.link).length;
  return length > n.maxText ? `${n.name} allows ${n.maxText} characters; this has ${length} with the link.` : n.problem(d);
}
