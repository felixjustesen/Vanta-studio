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
//
// Mod misbrug: BotID stopper robotter, og der er loft pr. besøgende, pr. mailadresse og
// i alt pr. døgn. Forbrugsgrænsen i Claude Console er det sidste værn.
import { createHash, randomBytes } from "node:crypto";
import dns from "node:dns/promises";
import { waitUntil as vercelVent } from "@vercel/functions";
import { egenAdresse, header } from "./_analyse/adgang.js";
import { lavKlient } from "./_analyse/ai.js";
import { Afvist, normaliserDomaene, udenWww, visDomaene } from "./_analyse/domaene.js";
import { doegnetsBestillinger } from "./_analyse/graenser.js";
import { hent as standardHent } from "./_analyse/hent.js";
import { erLive, lavJob } from "./_analyse/job.js";
import { INTERN } from "./_analyse/mail.js";
import { lavResend } from "./_analyse/resend.js";
import { erRobot } from "./_analyse/robot.js";
import { fristTekst, klokken, MINUT, vaelgFrist } from "./_analyse/tid.js";

/** Skal være den samme tekst som ved feltet i formularen. Den bliver gemt i mailen som dokumentation. */
export const SAMTYKKE = "Ja tak, Vanta Studio må også skrive til mig på mail med råd og tilbud om hjemmesider, SEO og AI. Jeg kan altid sige fra igen.";

const SKRIV_SELV = `Skriv til ${INTERN}, så hjælper vi dig.`;
const VINDUE = 30 * MINUT;
// Pr. besøgende i vinduet og i alt pr. døgn. En analyse koster op til cirka 0,30 dollar og tre mails.
const LOFT = { live: { besoegende: 4, doegn: 20 }, test: { besoegende: 40, doegn: 60 } };
const MAX_PR_MAIL = 3; // pr. døgn, så ingen kan få fyldt en andens indbakke
// Resends gratisplan har 100 mails om dagen. De sidste er til kontaktformularen, som bruger den samme konto.
const MAX_MAILS_I_DAG = 90;
const erMail = (s) => s.length <= 200 && /^[^\s@<>"',;:\\()[\]]+@[^\s@<>"',;:\\()[\]]+\.[^\s@<>"',;:\\()[\].]{2,}$/.test(s);

export function lavAnalyseHandler({
  env = process.env, now = Date.now, waitUntil = vercelVent, fetchImpl = (...a) => fetch(...a),
  hent = standardHent, klient, botId, slaaOp = (h) => dns.lookup(h), vent, log = console.error, noter = console.log,
} = {}) {
  // Tællerne her gælder kun for den enkelte serverinstans og stopper mange kald på én gang.
  // Loftet pr. døgn og pr. mailadresse bliver talt i Resend, så det gælder for dem alle.
  const live = erLive(env);
  const loft = live ? LOFT.live : LOFT.test;
  const tjekRobot = botId || (env.VERCEL ? undefined : async () => ({ isBot: false })); // BotID findes kun på Vercel
  const salt = randomBytes(16);
  const besoegende = new Map();
  const igang = new Map();
  let ialt = [];
  let opbrugt = ""; // den dag, hvor analyserne sidst nåede grænsen for mails

  function forMange(req, nu) {
    const ip = (header(req, "x-vercel-forwarded-for") || header(req, "x-forwarded-for")).split(",", 1)[0].trim() || req.socket?.remoteAddress || "ukendt";
    const noegle = createHash("sha256").update(salt).update(ip).digest("base64url");
    const frisk = (liste) => (liste || []).filter((t) => nu - t < VINDUE);
    for (const [k, v] of besoegende) if (!frisk(v).length) besoegende.delete(k);
    const mine = frisk(besoegende.get(noegle));
    ialt = frisk(ialt);
    if (mine.length >= loft.besoegende || ialt.length >= loft.doegn) return true;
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

    // Svarer BotID ikke, går bestillingen igennem, og Vanta Studio kan se det i mailen
    // Testadressen ligger bag Vercel-login, så dér må vores egne testscripts springe filteret over
    const testscript = env.VERCEL_ENV === "preview" && header(req, "x-analyse-test") === "1";
    const robot = testscript ? false : await erRobot(tjekRobot, { log });
    if (!live) noter(`Analyse botfilter: ${testscript ? "sprunget over" : robot === null ? "intet svar" : robot ? "robot" : "menneske"}`);
    if (robot) return afvis(403, `Vores filter mod robotter stoppede bestillingen. Prøv igen i en almindelig browser, eller skriv til ${INTERN}, så hjælper vi dig.`);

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
      opfoelgning, samtykketekst: opfoelgning ? SAMTYKKE : "", botfilter: robot === false,
    };
    const resend = lavResend({ noegle: env.RESEND_API_KEY, fetchImpl, ...(vent ? { vent } : {}) });
    const job = lavJob({ env, resend, klient: klient || lavKlient(env.ANTHROPIC_API_KEY), hent, fetchImpl, now, log, noter, ...(vent ? { vent } : {}) });

    igang.set(bestilling, frist);
    let sikkerhedId;
    try {
      const adresser = await doegnetsBestillinger({ resend, test: job.test, nu });
      const tilMailen = adresser.filter((a) => a === email.toLowerCase()).length;
      if (tilMailen >= MAX_PR_MAIL && email.toLowerCase() !== INTERN) {
        igang.delete(bestilling);
        return afvis(429, `Der er allerede bestilt ${MAX_PR_MAIL} analyser til den mail det seneste døgn. ${SKRIV_SELV}`);
      }
      const dag = new Date(nu).toISOString().slice(0, 10); // Resends dag skifter ved midnat i UTC
      let fuldt = adresser.length >= loft.doegn || opbrugt === dag;
      if (!fuldt) {
        sikkerhedId = await job.sikr(lead);
        if (resend.brugtIDag > MAX_MAILS_I_DAG) {
          fuldt = true;
          opbrugt = dag;
          waitUntil(job.annuller(sikkerhedId).catch((fejl) => log("Analyse", lead.ref, "annuller", fejl?.message)));
        }
      }
      if (job.test) noter(`Analyse ${lead.ref} lofter: ${adresser.length} i alt, ${tilMailen} til mailen, ${resend.brugtIDag ?? "ukendt antal"} mails i dag, ${fuldt ? "afvist" : "sat i gang"}`);
      if (fuldt) {
        igang.delete(bestilling);
        waitUntil(job.meldLoft().catch((fejl) => log("Analyse", "loftmail", fejl?.message)));
        return afvis(429, `Vi har nået grænsen for, hvor mange analyser vi laver på et døgn. ${SKRIV_SELV}`);
      }
    } catch (fejl) {
      igang.delete(bestilling);
      log("Analyse", lead.ref, "bestilling", fejl?.status, fejl?.navn);
      return afvis(502, `Analysen kunne ikke bestilles lige nu. ${SKRIV_SELV}`);
    }
    waitUntil(job.koer(lead, sikkerhedId).then((klaret) => { if (!klaret) igang.delete(bestilling); }));
    return kvittering(frist, vist);
  };
}

export default lavAnalyseHandler();
