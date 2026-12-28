// Finder de vigtigste sider på et domæne og læser dem. Henter højst 14 sider,
// tre ad gangen, og respekterer robots.txt på undersiderne.
import zlib from "node:zlib";
import { erProfil, udenWww, visDomaene } from "./domaene.js";
import { hent as standardHent, ROBOTNAVN } from "./hent.js";
import { erTilladt, laesRobots } from "./robots.js";
import { antalOrd, laesSide } from "./side.js";

const MIN_ORD = 60; // Færre ord end det giver ikke en brugbar analyse
const FIL = /\.(pdf|jpe?g|png|gif|webp|avif|svg|ico|zip|docx?|xlsx?|pptx?|mp[34]|mov|webm|xml|json|txt|css|js|ics|rss)$/i;
const SPRING = /\/(wp-admin|wp-login|wp-json|cart|kurv|indkoebskurv|checkout|kasse|ordre(-[^/]*)?|order(-[^/]*)?|dt_slideshow|login|log-ind|logind|min-konto|mit-?konto|konto|account|feed|tags?|vare-tag|produkt-tag|product-tag|uncategorized|ikke-kategoriseret|author|forfatter|soeg|search|cdn-cgi|tak(-for[^/]*)?|thank-you)(\/|$|\.)|\/page\/\d+|^\/(index|default|home)\.\w+$/i;
// En enkelt vare i en webshop, for eksempel /vare/blaa-krukke
export const VARE = /\/(vare|varer|produkt|produkter|product|products)\/[^/]+\/?$/i;
// WordPress lægger selv to eksempelsider ind, og de bliver tit glemt
const EKSEMPEL = /\/(sample-page|hello-world|eksempel-side|eksempelside|hej-verden)\/?$/i;
const EKSEMPELTEKST = /Welcome to WordPress|Velkommen til WordPress|This is an example page|Dette er (en eksempelside|et eksempel på en side)/i;
// Webhotellets egen side på et domæne, der ikke er taget i brug
const STANDARDSIDE = /hosted by one\.com|webhosting made simple|(domain|domænet|domæne) (is|er) (parked|parkeret)|parked domain|(domain|domænet) (is|er|may be) (for sale|til salg)|index of \/|welcome to nginx|apache2? .{0,20}default page|website is under construction|siden er under (opbygning|konstruktion)|coming soon/i;
const MAX_ORD_STANDARDSIDE = 150;
const SPROG = /^\/(da|dk|en|eng|uk|de|sv|se|no|nb|fr|es|nl|pl|fi|it)([-_][a-z]{2})?(?=\/|$)/i;
const JURA = /(cookie|privatliv|persondata|privacy|gdpr|handelsvilk|(?<!handels)betingelser|vilkaar|vilk%C3%A5r|terms)/i;
const MAX_VARER = 2;
// Siderne, som en kunde næsten altid skal bruge, og dem, der er gode at have med
const KERNE = /(kontakt|contact|^\/om(-[^/]*)?$|om-?(os|mig|virksomheden)$|about|pris|price|ydelse|service|behandling|losning|loesning|l%C3%B8sning|menu)/i;
const GODE = /(produkt|booking|book-|bestil|reference|case|projekt|galleri|faq|spoergsmaal|afdeling|team|levering|fragt|retur|handelsbetingelser)/i;

const erHtml = (svar) => /html/i.test(String(svar.headers["content-type"] || "")) || /^\s*<(!doctype html|html)/i.test(svar.krop.subarray(0, 300).toString("latin1"));
const kode = (fejl) => String(fejl?.code || fejl?.cause?.code || fejl?.name || "UKENDT");

/** Den tekniske fejl i almindeligt dansk, til mailen til Vanta Studio. */
export function forklarFejl(k) {
  if (/ENOTFOUND|EAI_AGAIN|ENODATA/.test(k)) return "Domænet findes ikke, eller det peger ikke på en hjemmeside.";
  if (/CERT|SSL|TLS|ALTNAME|SELF_SIGNED|UNABLE_TO/.test(k)) return `Sikkerhedscertifikatet er ikke gyldigt (${k}).`;
  if (/ETIMEDOUT|ETIMEOUT|TimeoutError|AbortError/.test(k)) return "Siden svarede ikke i tide.";
  if (/ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|EPIPE|HPE_/.test(k)) return `Serveren afviste forbindelsen (${k}).`;
  if (/^HTTP_(401|403|406|429|503)$/.test(k)) return `Siden afviste robotten (${k.replace("_", " ")}). Den er sandsynligvis beskyttet mod automatiske besøg.`;
  if (/^HTTP_/.test(k)) return `Siden svarede med en fejl (${k.replace("_", " ")}).`;
  if (k === "ELUKKET") return "Domænet peger på en adresse, der ikke er offentlig.";
  if (k === "EREDIRECT") return "Siden sender videre i ring.";
  return `Siden kunne ikke hentes (${k}).`;
}

function locs(krop) {
  let xml = krop;
  if (xml[0] === 0x1f && xml[1] === 0x8b) {
    try { xml = zlib.gunzipSync(xml, { maxOutputLength: 5_000_000 }); } catch { return []; }
  }
  return [...xml.toString("utf8").matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]+)/gi)]
    .map((m) => m[1].replace(/&amp;/g, "&")).slice(0, 5000);
}

async function findSitemap(h, origin, robots) {
  const muligheder = [...new Set([...robots.sitemaps.slice(0, 2), `${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`, `${origin}/wp-sitemap.xml`])];
  for (const adresse of muligheder) {
    let svar;
    try { svar = await h(adresse, { timeoutMs: 8_000, accept: "application/xml,text/xml,*/*;q=0.5" }); } catch { continue; }
    if (svar.status !== 200 || erHtml(svar)) continue;
    let adresser = locs(svar.krop);
    let flere = false;
    if (/<sitemapindex/i.test(svar.krop.subarray(0, 2000).toString("latin1"))) {
      const boern = adresser.sort((a, b) => Number(/page|side/i.test(b)) - Number(/page|side/i.test(a))).slice(0, 4);
      flere = boern.length < adresser.length;
      const indhold = await Promise.allSettled(boern.map((b) => h(b, { timeoutMs: 8_000 })));
      adresser = indhold.flatMap((r) => (r.status === "fulfilled" && r.value.status === 200 ? locs(r.value.krop) : []));
    }
    if (adresser.length) return { adresse: svar.url, adresser, flere };
  }
  return null;
}

const sprogmappe = (sti) => (SPROG.exec(sti)?.[1] || "").toLowerCase().replace("dk", "da").replace(/^(eng|uk)$/, "en");

/** Vælger undersider: menuen først, så resten af forsiden, så sitemap. Kun forsidens eget sprog. */
export function vaelgUndersider({ forside, sitemap, robots, antal }) {
  const start = new URL(forside.url);
  const sprog = sprogmappe(start.pathname) || forside.sprog.slice(0, 2) || "da";
  const kandidater = new Map();
  const tilfoej = (url, point, raekke) => {
    if (!/^https?:$/.test(url.protocol) || udenWww(url.hostname) !== udenWww(start.hostname) || url.port) return;
    const sti = url.pathname.replace(/\/+$/, "") || "/";
    if (sti === (start.pathname.replace(/\/+$/, "") || "/") || sti === "/" || url.search) return;
    if (FIL.test(sti) || SPRING.test(sti) || EKSEMPEL.test(sti) || (sprogmappe(sti) && sprogmappe(sti) !== sprog) || !erTilladt(robots, ROBOTNAVN, url.pathname)) return;
    const dybde = sti.split("/").length - 2;
    const vaegt = point + (KERNE.test(sti) ? 30 : GODE.test(sti) ? 10 : 0) - (JURA.test(sti) ? 80 : 0) - dybde * 8 - Math.min(raekke, 40) / 10;
    const noegle = sti.toLowerCase();
    if (!kandidater.has(noegle) || kandidater.get(noegle).vaegt < vaegt) kandidater.set(noegle, { url: `${start.origin}${url.pathname}`, vaegt });
  };
  forside.links.forEach((l, i) => tilfoej(l.url, l.iMenu ? 40 : 20, i));
  (sitemap?.adresser || []).forEach((a, i) => { try { tilfoej(new URL(a), 0, i); } catch { /* ugyldig adresse */ } });
  let varer = 0;
  const bedste = [...kandidater.values()].sort((a, b) => b.vaegt - a.vaegt)
    .filter((k) => !VARE.test(new URL(k.url).pathname) || ++varer <= MAX_VARER);
  const valgt = bedste.slice(0, antal);
  // I en webshop skal mindst én vare med, for det er tit den side, kunden lander på fra Google
  const vare = bedste.find((k) => VARE.test(new URL(k.url).pathname));
  if (vare && !valgt.includes(vare)) valgt.splice(-1, 1, vare);
  return valgt.map((k) => k.url);
}

async function parallelt(opgaver, bredde, arbejde) {
  const ud = new Array(opgaver.length);
  let naeste = 0;
  await Promise.all(Array.from({ length: Math.min(bredde, opgaver.length) }, async () => {
    while (naeste < opgaver.length) { const i = naeste++; ud[i] = await arbejde(opgaver[i]); }
  }));
  return ud;
}

/**
 * Læser en hjemmeside. Svarer med { ok: false, grund }, når der ikke er nok at
 * bygge en analyse på, så kunden aldrig får en tom mail.
 */
export async function laesHjemmeside(domaene, { hent = standardHent, maxSider = 14, budgetMs = 45_000 } = {}) {
  const signal = AbortSignal.timeout(budgetMs);
  const h = (adresse, valg) => hent(adresse, { signal, ...valg });
  const rod = udenWww(domaene);
  const harWww = rod.split(".").length === 2 || domaene !== rod;
  const vaerter = [...new Set([domaene, rod, ...(harWww ? [`www.${rod}`] : [])])];

  // 1. Forsiden: https først, så http
  let svar = null;
  const fejl = [];
  for (const adresse of [...vaerter.map((v) => `https://${v}/`), ...vaerter.map((v) => `http://${v}/`)]) {
    try {
      const s = await h(adresse, { timeoutMs: 15_000 });
      if (s.status < 400) { svar = s; break; }
      fejl.push({ adresse, kode: `HTTP_${s.status}` });
    } catch (e) { fejl.push({ adresse, kode: kode(e) }); }
    if (signal.aborted) break;
  }
  if (!svar) return { ok: false, grund: forklarFejl(fejl[0]?.kode || "UKENDT") };

  const slut = new URL(svar.url);
  if (erProfil(slut.hostname)) return { ok: false, grund: `Domænet sender videre til ${visDomaene(slut.hostname)}, så der er ingen hjemmeside at analysere.` };
  if (!erHtml(svar)) return { ok: false, grund: "Domænet viser ikke en almindelig hjemmeside." };
  const forside = laesSide(svar);
  if (forside.ord < MAX_ORD_STANDARDSIDE && STANDARDSIDE.test(`${forside.titel}\n${forside.tekst}`)) {
    return { ok: false, grund: "Domænet viser kun webhotellets standardside eller en side under opbygning." };
  }

  // 2. robots.txt, sitemap og de andre udgaver af adressen
  const [robotsSvar, ...varianter] = await Promise.allSettled([
    h(`${slut.origin}/robots.txt`, { timeoutMs: 8_000, maxBytes: 500_000, accept: "text/plain,*/*;q=0.5" }),
    ...[`http://${slut.hostname}/`, ...(harWww ? [`https://${slut.hostname.startsWith("www.") ? udenWww(slut.hostname) : `www.${slut.hostname}`}/`] : [])]
      .map((adresse) => h(adresse, { timeoutMs: 8_000 })),
  ]);
  const robotsFindes = robotsSvar.status === "fulfilled" && robotsSvar.value.status === 200 && !erHtml(robotsSvar.value);
  const robots = laesRobots(robotsFindes ? robotsSvar.value.krop.toString("utf8") : "");
  // "samme" betyder, at adressen ender på forsiden, eller at den peger på den med canonical
  const variant = (r) => {
    if (!r) return null;
    if (r.status !== "fulfilled" || r.value.status >= 400) return { virker: false, samme: false, kode: r.status === "fulfilled" ? `HTTP_${r.value.status}` : kode(r.reason) };
    const origin = new URL(r.value.url).origin;
    let peger = origin;
    if (origin !== slut.origin) try { peger = new URL(laesSide(r.value).canonical).origin; } catch { /* ingen canonical */ }
    return { virker: true, samme: origin === slut.origin || peger === slut.origin, origin };
  };
  const sitemap = await findSitemap(h, slut.origin, robots);

  // 3. Undersiderne
  const adresser = vaelgUndersider({ forside, sitemap, robots, antal: maxSider - 1 });
  const eksempler = [...new Set([...forside.links.map((l) => l.url.href), ...(sitemap?.adresser || [])].filter((a) => {
    try { const u = new URL(a); return EKSEMPEL.test(u.pathname) && udenWww(u.hostname) === udenWww(slut.hostname) && erTilladt(robots, ROBOTNAVN, u.pathname); } catch { return false; }
  }))].slice(0, 2);
  const [hentet, eksempelsider] = await Promise.all([parallelt(adresser, 4, async (adresse) => {
    try {
      const s = await h(adresse);
      if (s.status >= 400) return { doed: true, sti: new URL(adresse).pathname, status: s.status };
      return erHtml(s) && udenWww(new URL(s.url).hostname) === udenWww(slut.hostname) ? laesSide(s) : null;
    } catch { return null; }
  }), parallelt(eksempler, 2, async (adresse) => {
    try {
      const s = await h(adresse);
      if (s.status !== 200 || !erHtml(s)) return null;
      const side = laesSide(s);
      return !side.noindex && EKSEMPELTEKST.test(side.tekst) ? side.sti : null;
    } catch { return null; }
  })]);
  const set = new Set([forside.url]);
  const sider = [forside];
  const doede = [];
  for (const s of hentet) {
    if (!s) continue;
    if (s.doed) { if ([404, 410].includes(s.status)) doede.push(s); continue; }
    // Forsiden ligger tit også på en anden adresse, for eksempel /forside
    if (s.titel === forside.titel && s.tekst === forside.tekst) continue;
    if (!set.has(s.url)) { set.add(s.url); sider.push(s); }
  }

  const ordIAlt = sider.reduce((sum, s) => sum + antalOrd(s.tekst), 0);
  if (ordIAlt < MIN_ORD) {
    return { ok: false, grund: `Vi kunne kun læse ${ordIAlt} ord på siden. Den kræver sandsynligvis JavaScript, er under opbygning eller viser kun en startside.` };
  }
  return {
    ok: true,
    domaene: visDomaene(slut.hostname),
    skrevet: visDomaene(domaene),
    origin: slut.origin,
    https: slut.protocol === "https:",
    httpsFejl: slut.protocol === "https:" ? null : fejl.find((f) => f.adresse.startsWith("https:"))?.kode || null,
    udenHttps: variant(varianter[0]),
    andenVaert: harWww ? { navn: slut.hostname.startsWith("www.") ? udenWww(slut.hostname) : `www.${slut.hostname}`, ...variant(varianter[1]) } : null,
    robots, robotsFindes,
    sitemap: sitemap ? { adresse: sitemap.adresse, antal: sitemap.adresser.length, flere: sitemap.flere } : null,
    sider, doede, eksempelsider: eksempelsider.filter(Boolean),
  };
}
