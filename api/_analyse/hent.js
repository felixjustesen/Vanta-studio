// Henter sider fra adresser, som fremmede har skrevet i formularen.
// Derfor: kun http(s) på standardporte, kun offentlige IP-adresser (tjekkes ved
// selve forbindelsen, også efter viderestilling), og loft over tid og størrelse.
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { pipeline } from "node:stream";
import zlib from "node:zlib";
import { erOffentligtNavn } from "./domaene.js";

export const ROBOTNAVN = "HjemmesideAnalyse";
const AGENT = `Mozilla/5.0 (compatible; ${ROBOTNAVN}/1.0)`;
const VIDERE = new Set([301, 302, 303, 307, 308]);

// To adskilte lister: En regel for ::ffff:0:0/96 rammer ellers også al almindelig IPv4.
const LUKKET4 = new net.BlockList();
for (const [adresse, laengde] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
]) LUKKET4.addSubnet(adresse, laengde, "ipv4");
const AABEN6 = new net.BlockList();
AABEN6.addSubnet("2000::", 3, "ipv6"); // Kun globale adresser
const LUKKET6 = new net.BlockList();
for (const [adresse, laengde] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]]) {
  LUKKET6.addSubnet(adresse, laengde, "ipv6");
}

export function erOffentligIp(ip) {
  const version = net.isIP(ip);
  if (version === 4) return !LUKKET4.check(ip, "ipv4");
  if (version === 6) return AABEN6.check(ip, "ipv6") && !LUKKET6.check(ip, "ipv6");
  return false;
}

export class HentFejl extends Error {
  constructor(kode, besked) { super(besked || kode); this.code = kode; }
}

/** DNS-opslag, der kun giver offentlige adresser videre til forbindelsen. */
export function sikkertOpslag(opslag = dns.lookup) {
  return (host, valg, svar) => {
    opslag(host, { ...valg, all: true }, (fejl, adresser) => {
      if (fejl) return svar(fejl);
      const aabne = adresser.filter((a) => erOffentligIp(a.address));
      if (!aabne.length) return svar(new HentFejl("ELUKKET", "Adressen er ikke offentlig"));
      return valg.all ? svar(null, aabne) : svar(null, aabne[0].address, aabne[0].family);
    });
  };
}

function tjekUrl(url) {
  if (!/^https?:$/.test(url.protocol) || url.port || url.username || url.password
    || !erOffentligtNavn(url.hostname.toLowerCase().replace(/\.$/, ""))) {
    throw new HentFejl("ELUKKET", "Adressen kan ikke hentes");
  }
}

function udpakker(kodning) {
  if (/^(x-)?gzip$/.test(kodning)) return zlib.createGunzip();
  if (kodning === "br") return zlib.createBrotliDecompress();
  if (kodning === "deflate") return zlib.createInflate();
  return null;
}

function hentEn(url, { maxBytes, signal, opslag, accept }) {
  return new Promise((loes, afvis) => {
    const start = performance.now();
    const modul = url.protocol === "https:" ? https : http;
    const req = modul.request(url, {
      method: "GET",
      lookup: sikkertOpslag(opslag),
      signal,
      headers: {
        "User-Agent": AGENT,
        Accept: accept,
        "Accept-Language": "da-DK,da;q=0.9,en;q=0.5",
        "Accept-Encoding": "gzip, br, deflate",
      },
    }, async (res) => {
      const svar = { status: res.statusCode, headers: res.headers, ms: Math.round(performance.now() - start), afkortet: false };
      if (VIDERE.has(res.statusCode) && res.headers.location) {
        res.destroy();
        return loes({ ...svar, krop: Buffer.alloc(0) });
      }
      const pakker = udpakker(String(res.headers["content-encoding"] || "").trim().toLowerCase());
      const kilde = pakker ? pipeline(res, pakker, () => {}) : res;
      const bidder = [];
      let stoerrelse = 0;
      try {
        for await (const bid of kilde) {
          const plads = maxBytes - stoerrelse;
          if (bid.length >= plads) {
            bidder.push(bid.subarray(0, plads));
            svar.afkortet = true;
            break;
          }
          bidder.push(bid);
          stoerrelse += bid.length;
        }
      } catch (fejl) {
        if (signal?.aborted || !bidder.length) return afvis(fejl);
        svar.afkortet = true; // Afbrudt undervejs: brug det, der nåede frem
      } finally {
        req.destroy();
      }
      return loes({ ...svar, krop: Buffer.concat(bidder) });
    });
    req.on("error", afvis);
    req.end();
  });
}

/** Henter en adresse og følger højst fem viderestillinger. */
export async function hent(adresse, {
  maxBytes = 2_000_000, timeoutMs = 10_000, signal, opslag,
  accept = "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
} = {}) {
  const samlet = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]);
  let url = new URL(adresse);
  const kaede = [];
  for (let i = 0; i <= 5; i++) {
    url.hash = "";
    tjekUrl(url);
    let svar;
    try {
      svar = await hentEn(url, { maxBytes, signal: samlet, opslag, accept });
    } catch (fejl) {
      if (samlet.aborted) throw new HentFejl("ETIMEOUT", "Siden svarede ikke i tide");
      throw fejl;
    }
    if (!VIDERE.has(svar.status) || !svar.headers.location) return { ...svar, url: url.href, kaede };
    kaede.push({ fra: url.href, status: svar.status });
    try { url = new URL(svar.headers.location, url); } catch { throw new HentFejl("EREDIRECT", "Ugyldig viderestilling"); }
  }
  throw new HentFejl("EREDIRECT", "For mange viderestillinger");
}
