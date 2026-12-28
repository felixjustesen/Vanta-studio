// Underskriver "Send nu" og "Stop"-links, så kun den, der har fået mailen, kan bruge dem.
import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";

const HANDLINGER = new Set(["send", "stop"]);
const signatur = (hemmelighed, { handling, id, frist }) =>
  createHmac("sha256", Buffer.from(hkdfSync("sha256", hemmelighed, "", "vanta-analyse-styr", 32)))
    .update(`${handling}\n${id}\n${frist}`).digest("base64url");

export function styrLink({ base, hemmelighed, handling, id, frist }) {
  const q = new URLSearchParams({ h: handling, id, f: String(frist), s: signatur(hemmelighed, { handling, id, frist }) });
  return `${base}/api/analyse-styr?${q}`;
}

/** Giver { handling, id, frist }, eller null hvis linket er ændret. */
export function laesStyrLink(query, hemmelighed) {
  const { h: handling, id, f, s } = query || {};
  if (!HANDLINGER.has(handling) || typeof id !== "string" || !/^[\w-]{8,64}$/.test(id) || !/^\d{13}$/.test(String(f)) || typeof s !== "string") return null;
  const frist = Number(f);
  const rigtig = Buffer.from(signatur(hemmelighed, { handling, id, frist }));
  const givet = Buffer.from(s);
  return rigtig.length === givet.length && timingSafeEqual(rigtig, givet) ? { handling, id, frist } : null;
}
