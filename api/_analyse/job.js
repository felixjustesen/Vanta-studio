// Forløbet fra bestilling til mail:
//   1. læs hjemmesiden og mål hastigheden   2. lad Claude skrive og læse korrektur   3. efterprøv svaret
//   4. læg kundens mail i kø                5. send den til Vanta Studio, som kan stoppe den
// Kan analysen ikke laves, får kunden i stedet en kort mail om, at Vanta Studio selv ser på siden.
import { skrivAnalyse, AiFejl } from "./ai.js";
import { laesHjemmeside } from "./crawl.js";
import { byggFakta } from "./fakta.js";
import { kontroller } from "./kontrol.js";
import { laesKorrektur } from "./korrektur.js";
import { beskedmail, fejlmail, godkendelsesmail, INTERN, kundemail, loftmail, sikkerhedsmail } from "./mail.js";
import { maalHastighed } from "./pagespeed.js";
import { styrLink } from "./signatur.js";
import { MINUT } from "./tid.js";

const SENDES_FOER_FRIST = 10 * MINUT;
const SIKKERHED_EFTER = 15 * MINUT;
const NYT_FORSOEG = [2_000, 4_000, 8_000];

class Stop extends Error {
  constructor(grund, mere = {}) { super(grund); Object.assign(this, mere); }
}

/** Kører kun rigtigt i produktion, og kun når ANALYSE_LIVE er slået til. Ellers får kunden aldrig en mail. */
export const erLive = (env) => env.VERCEL_ENV === "production" && env.ANALYSE_LIVE === "1";

export function lavJob({ env, resend, klient, hent, fetchImpl, now = Date.now, log = console.error, noter = console.log, vent = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const test = !erLive(env);
  const fra = env.RESEND_FROM || "Vanta Studio <kontakt@mail.vantastudio.dk>";
  const internt = (lead, mail, rest) => resend.send({ from: fra, to: [INTERN], reply_to: lead.email, ...mail, ...rest });

  /** Der kan gå et par sekunder, før Resend har sat en ny mail i kø. Indtil da siger den, at mailen ikke er planlagt. */
  async function annuller(id) {
    for (let forsoeg = 0; ; forsoeg++) {
      try { return await resend.annuller(id); } catch (fejl) {
        if (!/not scheduled/i.test(fejl.message) || forsoeg >= NYT_FORSOEG.length) throw fejl;
        await vent(NYT_FORSOEG[forsoeg]);
      }
    }
  }

  /** Lægger en besked i kø til Vanta Studio, som kun bliver sendt, hvis jobbet går i stå. */
  async function sikr(lead) {
    const mail = sikkerhedsmail({ test, domaene: lead.vist, lead, frist: lead.frist });
    return (await internt(lead, mail, { sendes: now() + SIKKERHED_EFTER, idempotens: `analyse/${lead.ref}/sikkerhed` })).id;
  }

  /** Siger til, når dagens loft er nået. Nøglen gør, at der højst kommer én mail om dagen. */
  const meldLoft = (antal) => resend.send({ from: fra, to: [INTERN], ...loftmail({ test, antal }), idempotens: `analyse/loft/${test ? "test" : "live"}/${new Date(now()).toISOString().slice(0, 10)}` });

  /** Lægger en mail til kunden i kø til lidt før fristen. Vanta Studio kan sende eller stoppe den med linkene. */
  async function koe(lead, mail, navn) {
    const sendes = Math.max(lead.frist - SENDES_FOER_FRIST, now() + MINUT);
    const { id } = await resend.send({ from: fra, to: [test ? INTERN : lead.email], reply_to: INTERN, ...mail, sendes, idempotens: `analyse/${lead.ref}/${navn}` });
    const link = (handling) => styrLink({ base: lead.base, hemmelighed: env.RESEND_API_KEY, handling, id, frist: lead.frist });
    return { id, sendes, links: { send: link("send"), stop: link("stop") } };
  }

  async function lav(lead) {
    const [laest, hastighed] = await Promise.all([
      laesHjemmeside(lead.domaene, { hent }),
      maalHastighed(`https://${lead.domaene}/`, { noegle: env.PAGESPEED_API_KEY, fetchImpl }),
    ]);
    if (!laest.ok) throw new Stop(laest.grund, { ulaeselig: true });
    const nu = now();
    const fakta = byggFakta({ laest, hastighed, nu });

    let skrevet;
    try { skrevet = await skrivAnalyse({ laest, fakta, nu, klient }); }
    catch (fejl) { throw fejl instanceof AiFejl ? new Stop(fejl.message, { fakta }) : fejl; }
    // En fejl i korrekturen må ikke koste kunden analysen. Vanta Studio får besked i stedet
    const korrektur = await laesKorrektur({ analyse: skrevet.analyse, laest, klient }).catch((fejl) => {
      log("Analyse", lead.ref, "korrektur", fejl?.message);
      return { analyse: skrevet.analyse, rettet: null, dollar: 0 };
    });
    const dollar = skrevet.dollar + korrektur.dollar;
    const { ok, analyse, fjernet } = kontroller({ analyse: korrektur.analyse, fakta, laest, nu });
    // Kun i testudgaven: hele resultatet i loggen, så analysen kan holdes op mod siden. Kundens mail er ikke med.
    if (test) {
      const alt = JSON.stringify({ domaene: laest.domaene, sekunder: Math.round((now() - lead.bestilt) / 1000), dollar, sider: laest.sider.map((s) => s.sti), fakta, raa: skrevet.analyse, rettet: korrektur.rettet, fjernet });
      for (let i = 0; i * 3_000 < alt.length; i++) noter(`Analyse ${lead.ref} resultat ${i + 1}: ${alt.slice(i * 3_000, (i + 1) * 3_000)}`);
    }
    if (!ok) throw new Stop("Claude skrev for lidt, som kunne bekræftes af målingerne.", { fakta });

    const data = { test, lead, laest, fakta, analyse, nu };
    const { id, sendes, links } = await koe(lead, kundemail(data), "kunde");
    try {
      await internt(lead, godkendelsesmail({ ...data, frist: lead.frist, sendes, links, hastighed, dollar, fjernet, rettet: korrektur.rettet }), { idempotens: `analyse/${lead.ref}/godkend` });
    } catch (fejl) {
      // Vanta Studio skal kunne nå at stoppe mailen. Kan de ikke få besked, bliver den ikke sendt.
      const trukket = await annuller(id).then(() => true, () => false);
      throw Object.assign(fejl, { iKoe: !trukket });
    }
  }

  async function koer(lead, sikkerhedId) {
    let klaret = false;
    try {
      await lav(lead);
      klaret = true;
    } catch (fejl) {
      log("Analyse", lead.ref, fejl instanceof Stop ? "stoppet" : fejl?.name, fejl instanceof Stop ? "" : fejl?.message);
      const grund = fejl instanceof Stop ? fejl.message : "Der skete en uventet fejl. Se loggen i Vercel.";
      const ulaeselig = Boolean(fejl?.ulaeselig);
      // Kunden skal høre fra os inden fristen, også uden en analyse. Kunne en færdig analyse
      // ikke trækkes tilbage, bliver den sendt, og så skal der ikke også komme en besked.
      const besked = fejl?.iKoe ? null : await koe(lead, beskedmail({ test, lead, ulaeselig }), "besked").catch((e) => {
        log("Analyse", lead.ref, "besked", e?.message);
        return null;
      });
      try {
        await internt(lead, fejlmail({ test, domaene: lead.vist, lead, frist: lead.frist, grund, fakta: fejl?.fakta, besked, ulaeselig }), { idempotens: `analyse/${lead.ref}/fejl` });
        klaret = true;
      } catch (e) { log("Analyse", lead.ref, "fejlmail", e?.message); }
    }
    // Sikkerhedsmailen bliver liggende, hvis ingen anden besked nåede frem
    if (klaret && sikkerhedId) {
      try { await annuller(sikkerhedId); } catch (e) { log("Analyse", lead.ref, "annuller", e?.message); }
    }
    return klaret;
  }

  return { sikr, koer, meldLoft, test };
}
