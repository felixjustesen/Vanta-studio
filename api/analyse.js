// Vanta Studio: "Få en gratis analyse af din hjemmeside senest kl. xx:xx".
// Tager imod domæne og mail, svarer med det samme og laver analysen bagefter.
//
// Miljøvariabler i Vercel:
//   RESEND_API_KEY      skal have fuld adgang, ellers virker "Send nu" og "Stop" ikke
//   ANTHROPIC_API_KEY   nøgle fra Claude Console
//   PAGESPEED_API_KEY   valgfri, måler hastigheden på mobil
//   ANALYSE_LIVE        sættes til 1 i Production, når kunderne selv skal have mailen.
//                       Indtil da bliver alle mails sendt til kontakt@vantastudio.dk.
// Køretid og region (Stockholm) står i vercel.json.
import { createHash, randomBytes } from "node:crypto";
import dns from "node:dns/promises";
import { waitUntil as vercelVent } from "@vercel/functions";
import { egenAdresse, header } from "./_analyse/adgang.js";
import { lavKlient } from "./_analyse/ai.js";
import { Afvist, normaliserDomaene, udenWww, visDomaene } from "./_analyse/domaene.js";
import { hent as standardHent } from "./_analyse/hent.js";
import { erLive, lavJob } from "./_analyse/job.js";
import { lavResend } from "./_analyse/resend.js";
import { fristTekst, klokken, MINUT, vaelgFrist } from "./_analyse/tid.js";

/** Skal være den samme tekst som ved feltet i formularen. Den bliver gemt i mailen som dokumentation. */
export const SAMTYKKE = "Ja tak, Vanta Studio må også skrive til mig på mail med råd og tilbud om hjemmesider, SEO og AI. Jeg kan altid sige fra igen.";

const SKRIV_SELV = "Skriv til kontakt@vantastudio.dk, så hjælper vi dig.";
const VINDUE = 30 * MINUT;
const MAX_PR_BESOEGENDE = 4;
const MAX_IALT = 30;
const MAX_I_TEST = 40;
const erMail = (s) => s.length <= 200 && /^[^\s@<>"',;:\\()[\]]+@[^\s@<>"',;:\\()[\]]+\.[^\s@<>"',;:\\()[\].]{2,}$/.test(s);

export function lavAnalyseHandler({
  env = process.env, now = Date.now, waitUntil = vercelVent, fetchImpl = (...a) => fetch(...a),
  hent = standardHent, klient, slaaOp = (h) => dns.lookup(h), vent, log = console.error, noter = console.log,
} = {}) {
  // Tællerne gælder kun for den enkelte serverinstans. Det rigtige loft er
  // forbrugsgrænsen i Claude Console og en regel i Vercels firewall.
  const live = erLive(env);
  const salt = randomBytes(16);
  const besoegende = new Map();
  const igang = new Map();
  let ialt = [];

  function forMange(req, nu) {
    const ip = (header(req, "x-vercel-forwarded-for") || header(req, "x-forwarded-for")).split(",", 1)[0].trim() || req.socket?.remoteAddress || "ukendt";
    const noegle = createHash("sha256").update(salt).update(ip).digest("base64url");
    const frisk = (liste) => (liste || []).filter((t) => nu - t < VINDUE);
    for (const [k, v] of besoegende) if (!frisk(v).length) besoegende.delete(k);
    const mine = frisk(besoegende.get(noegle));
    ialt = frisk(ialt);
    if (mine.length >= (live ? MAX_PR_BESOEGENDE : MAX_I_TEST) || ialt.length >= (live ? MAX_IALT : MAX_I_TEST)) return true;
    besoegende.set(noegle, [...mine, nu]);
    ialt.push(nu);
    return false;
  }

  async function findesIkke(domaene) {
    const navne = [...new Set([domaene, `www.${udenWww(domaene)}`])];
    const svar = await Promise.allSettled(navne.map((n) => slaaOp(n)));
    return svar.every((s) => s.status === "rejected" && s.reason?.code === "ENOTFOUND");
  }

  return async function handler(req, res) {
    res.setHeader("Cache-Control", "no-store");
    const afvis = (kode, error, felt) => res.status(kode).json({ ok: false, error, ...(felt ? { felt } : {}) });
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      return afvis(405, "Metoden er ikke tilladt.");
    }
    const base = egenAdresse(req, env);
    const site = header(req, "sec-fetch-site");
    if (!base || header(req, "origin") !== base || (site && site !== "same-origin")) return afvis(403, "Formularen kan kun bruges fra vantastudio.dk.");

    let body;
    try { body = typeof req.body === "string" ? JSON.parse(req.body) : req.body; } catch { /* ugyldig JSON */ }
    if (!body || typeof body !== "object" || Array.isArray(body)) return afvis(400, "Udfyld domæne og mail.");
    const nu = now();
    const frist = vaelgFrist(body.frist, nu);
    const kvittering = (f, vist) => res.status(202).json({ ok: true, domaene: vist, klokken: klokken(f), frist: fristTekst(f, nu) });

    let domaene;
    try { domaene = normaliserDomaene(body.domaene); } catch (fejl) {
      if (fejl instanceof Afvist) return afvis(400, fejl.message, "domaene");
      throw fejl;
    }
    const vist = visDomaene(domaene);
    // Skjult felt, som kun robotter udfylder
    if (String(body.emne ?? "").trim()) return kvittering(frist, vist);
    const email = String(body.email ?? "").trim();
    if (!erMail(email)) return afvis(400, "Skriv en gyldig mailadresse, så vi kan sende analysen.", "email");

    if (!env.RESEND_API_KEY || !(env.ANTHROPIC_API_KEY || klient)) return afvis(503, `Analysen er ikke sat op endnu. ${SKRIV_SELV}`);

    // Samme bestilling igen: giv den første kvittering uden at begynde forfra.
    // I testudgaven bliver den lavet igen, så man kan prøve den samme side flere gange.
    const bestilling = `${domaene} ${email.toLowerCase()}`;
    for (const [k, f] of igang) if (f < nu) igang.delete(k);
    if (live && igang.has(bestilling)) return kvittering(igang.get(bestilling), vist);
    if (await findesIkke(domaene)) return afvis(400, `Vi kan ikke finde ${vist}. Er domænet skrevet rigtigt?`, "domaene");
    if (forMange(req, nu)) return afvis(429, `Der er bestilt mange analyser lige nu. ${SKRIV_SELV}`);

    const opfoelgning = body.opfoelgning === true;
    const lead = {
      ref: randomBytes(6).toString("hex"), domaene, vist, email, frist, base, bestilt: nu,
      opfoelgning, samtykketekst: opfoelgning ? SAMTYKKE : "",
    };
    const resend = lavResend({ noegle: env.RESEND_API_KEY, fetchImpl, ...(vent ? { vent } : {}) });
    const job = lavJob({ env, resend, klient: klient || lavKlient(env.ANTHROPIC_API_KEY), hent, fetchImpl, now, log, noter, ...(vent ? { vent } : {}) });

    igang.set(bestilling, frist);
    let sikkerhedId;
    try {
      sikkerhedId = await job.sikr(lead);
    } catch (fejl) {
      igang.delete(bestilling);
      log("Analyse", lead.ref, "sikr", fejl?.status, fejl?.navn);
      return afvis(502, `Analysen kunne ikke bestilles lige nu. ${SKRIV_SELV}`);
    }
    waitUntil(job.koer(lead, sikkerhedId).then((klaret) => { if (!klaret) igang.delete(bestilling); }));
    return kvittering(frist, vist);
  };
}

export default lavAnalyseHandler();
