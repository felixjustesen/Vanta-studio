// Gør det, den besøgende skriver, til et rent domæne, og afviser alt andet.
import { isIP } from "node:net";
import { domainToUnicode } from "node:url";

/** Fejl med en besked, der kan vises direkte til den besøgende. */
export class Afvist extends Error {}

const INTERNE = new Set(["local", "localhost", "localdomain", "internal", "intranet", "lan", "home", "corp", "private", "test", "example", "invalid", "onion", "arpa"]);
const PROFILER = ["facebook.com", "instagram.com", "linkedin.com", "tiktok.com", "youtube.com", "x.com", "twitter.com", "pinterest.com", "google.com", "google.dk", "maps.app.goo.gl", "trustpilot.com", "krak.dk", "degulesider.dk"];
const SKRIV = "Skriv domænet på din hjemmeside, for eksempel firma.dk.";

export const udenWww = (host) => host.replace(/^www\./, "");
export const visDomaene = (host) => udenWww(domainToUnicode(host) || host);
export const erProfil = (host) => PROFILER.some((p) => host === p || host.endsWith(`.${p}`));

/** Et offentligt værtsnavn uden IP-adresser og interne navne. */
export function erOffentligtNavn(host) {
  if (!host || host.length > 253 || isIP(host) || /[^a-z0-9.-]/.test(host)) return false;
  const led = host.split(".");
  if (led.length < 2 || led.some((l) => !l || l.length > 63 || l.startsWith("-") || l.endsWith("-"))) return false;
  const top = led.at(-1);
  return !INTERNE.has(top) && (/^[a-z]{2,}$/.test(top) || top.startsWith("xn--"));
}

export function normaliserDomaene(input) {
  let s = String(input ?? "").normalize("NFC").replace(/\s+/g, "").replace(/^["'<(]+|[>"'),;]+$/g, "");
  if (!s || s.length > 300) throw new Afvist(SKRIV);
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `https://${s.replace(/^\/+/, "")}`;

  let url;
  try { url = new URL(s); } catch { throw new Afvist(SKRIV); }
  if (url.username || url.password) throw new Afvist("Det ligner en mailadresse. Skriv kun domænet, for eksempel firma.dk.");
  if (!/^https?:$/.test(url.protocol) || url.port) throw new Afvist(SKRIV);

  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!erOffentligtNavn(host)) throw new Afvist(SKRIV);
  if (erProfil(host)) throw new Afvist("Vi kan analysere din egen hjemmeside, men ikke en profil på en anden tjeneste.");
  return host;
}
