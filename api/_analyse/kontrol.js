// Efterprøver Claudes svar, før det bliver sendt. Det, der ikke kan føres tilbage
// til en måling eller sidens egen tekst, bliver fjernet og vist til Vanta Studio.
import { LOESNINGER, OMRAADER } from "./fakta.js";
import { udenWww } from "./domaene.js";
import { priserI } from "./side.js";

const TAL = /(?<![\p{L}\d])\d+(?:[.,]\d+)*(?![\p{L}\d])/gu;
const TALORD = { to: 2, tre: 3, fire: 4, fem: 5, seks: 6, syv: 7, otte: 8, ni: 9, ti: 10, elleve: 11, tolv: 12 };
const ANTAL = /^\s*(%|procent|(ud )?af\b|sid(e|er|erne)\b|billed|overskrift|titler|beskrivelse|sekund|ord\b|fejl|tegn)/i;
const KRONER = /^\s*(kr\b|kroner|dkk|,-)/i;
const ADRESSE = /https?:\/\/\S+|[\p{L}\d.+_-]+@[\p{L}\d.-]+|(?<![\p{L}\d.-])(?:www\.\S+|(?:[\p{L}\d-]+\.)+(?:dk|com|net|org|io|eu|nu|se|no|de|app|co|info|biz|shop|me|ly|site|online|xyz)(?![\p{L}\d-]))/giu;
const LOEFTE = /garanter|garanti for|førsteplads|nummer (?:1|et|ét) på|øverst (?:på|i) google|\btop ?\d/i;
const MAX_TEGN = 600;
// Må nævnes ved navn, når de står på siden, men aldrig med en sti efter
const TJENESTER = new Set(["booking.com", "hotels.com", "expedia.com", "tripadvisor.com", "tripadvisor.dk", "trustpilot.com", "trustpilot.dk", "facebook.com", "instagram.com", "google.com", "google.dk", "sundhed.dk"]);
// Booking, chatbot og anden automatisering er kun med, når vi anbefaler det. At noget ikke er nødvendigt, skal kunden ikke læse om
const AUTOMATIK = /booking|chat|automati|påmind|crm/i;
const FRAVALG = /vi ser (?:ikke|intet|ingen)\s|ingen grund til|giver (?:ikke|næppe) mening|undvære|behøver\s(?:\S+\s){0,2}?(?:ikke|hverken|næppe|ingen)\s(?:(?:en|et|mere|særskilt|eget|egen|online|anden|nyt?)\s){0,3}(?:booking|chat|automati|påmind|crm|kalender)|(?:ikke|næppe|ingen|intet|hverken)\s(?:\S+\s){0,5}?(?:nødvendig\S*|behov|relevant\S*|brug)(?=\s|[.,]|$)(?!\s(?:for\s)?at\s)/i;
const saetninger = (tekst) => tekst.split(/(?<=[.?])\s+(?=\p{Lu})/u);

/** Værtsnavnet i en adresse, eller hele teksten, hvis det er en mailadresse */
const vaertI = (adresse) => (adresse.includes("@") ? adresse : udenWww(adresse.toLowerCase().replace(/^https?:\/\//, "").split(/[/?#:]/)[0].replace(/[.,;)"']+$/, "")));

const normTal = (t) => t.replace(/^0+(?=\d)/, "").replace(/[.,](?=\d{3}(?:\D|$))/g, "").replace(",", ".").replace(/^(\d+\.\d*?)0+$/, "$1").replace(/\.$/, "");
const talI = (tekst) => new Set([...tekst.matchAll(TAL)].map((m) => normTal(m[0])));

/** Retter tegn, som ikke hører hjemme i en mail fra Vanta Studio. */
export function rens(tekst, skille = ", ") {
  return String(tekst ?? "")
    .replace(/[*_`#<>]+/g, "")
    .replace(/(\d)\s*[–—]\s*(\d)/g, "$1 til $2")
    .replace(/\s*[–—]\s*|\s+-\s+/g, skille)
    .replace(/!+/g, ".")
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

const flad = (s) => String(s ?? "").toLocaleLowerCase("da").replace(/[“”„"'’‘`´]/g, "").replace(/\s+/g, " ").trim();
const udenSkraa = (sti) => String(sti ?? "").trim().replace(/\/+$/, "") || "/";

/** Slår et citat op på siderne. Giver det kun tilbage, hvis det står der ordret. */
function findCitat(citat, sider) {
  const tekst = String(citat?.tekst ?? "").replace(/\s+/g, " ").trim().replace(/^["“”„]+|["“”„]+$/g, "");
  const soeg = flad(tekst);
  if (soeg.length < 4 || soeg.length > 200) return null;
  const staar = (s) => flad([s.titel, s.beskrivelse, ...s.h1, ...s.overskrifter, s.tekst].join("\n")).includes(soeg);
  const side = [...sider.filter((s) => udenSkraa(s.sti) === udenSkraa(citat.sti)), ...sider].find(staar);
  return side ? { sti: side.sti, tekst } : null;
}

export function lavKontrol({ fakta, laest, nu }) {
  const paaId = new Map(fakta.map((f) => [f.id, f]));
  const korpus = [...fakta.map((f) => f.tekst), ...laest.sider.flatMap((s) => [s.titel, s.beskrivelse, ...s.h1, ...s.overskrifter, s.tekst])].join("\n");
  const kendteTal = talI(korpus).add(String(new Date(nu).getUTCFullYear()));
  // "Skål 301 480,00 kr." kan være 301.480 kr. eller vare 301 til 480 kr. Begge læsninger tæller som kendt
  const kendtePriser = talI(priserI(korpus).flatMap((pris) => [pris.replace(/(\d)\s(?=\d)/g, "$1"), pris.replace(/^.*\d\s(?=\d)/, "")]).map((pris) => pris.replace(/[^\d.,]+/g, " ")).join("\n"));
  const smaaBogstaver = korpus.toLocaleLowerCase("da");
  // Kundens egne domæner og navne fra målingerne, for eksempel bookingtjenesten Bestilling.nu
  const kendteNavne = new Set([laest.domaene, laest.skrevet || "", ...fakta.flatMap((f) => [...f.tekst.matchAll(ADRESSE)].map((m) => m[0]))].map(vaertI));

  const fremmedAdresse = (tekst) => [...tekst.matchAll(ADRESSE)].find((m) => {
    const navn = m[0].toLowerCase().replace(/[.,;)"']+$/, "");
    const kunNavnet = tekst[m.index + m[0].length] !== "/";
    return !kendteNavne.has(vaertI(m[0])) && !(kunNavnet && TJENESTER.has(navn) && smaaBogstaver.includes(navn));
  })?.[0];

  /** Grunden til, at en tekst ikke kan bruges, eller null */
  function fejlI(tekst, ids = []) {
    if (!tekst) return "teksten er tom";
    if (tekst.length > MAX_TEGN) return "teksten er for lang";
    const fremmed = fremmedAdresse(tekst);
    if (fremmed) return `den indeholder en adresse (${fremmed})`;
    if (LOEFTE.test(tekst)) return "den lover et resultat";
    const maalt = talI(ids.map((id) => paaId.get(id)?.tekst || "").join("\n"));
    for (const m of tekst.matchAll(TAL)) {
      const tal = normTal(m[0]);
      const efter = tekst.slice(m.index + m[0].length);
      // En pris skal stå som pris på siden. Et antal skal stå i den måling, punktet henviser til
      if (KRONER.test(efter)) {
        if (kendtePriser.has(tal)) continue;
        return `prisen ${m[0]} står ikke på siden`;
      }
      if (ANTAL.test(efter) ? maalt.has(tal) : kendteTal.has(tal) || (/^\d$|^10$/.test(tal))) continue;
      return `tallet ${m[0]} står ikke i målingerne`;
    }
    for (const m of tekst.matchAll(/(?<!\p{L})(to|tre|fire|fem|seks|syv|otte|ni|ti|elleve|tolv)\s+(?:ud\s+)?af\s+/giu)) {
      if (!maalt.has(String(TALORD[m[1].toLowerCase()]))) return `antallet "${m[0].trim()}" står ikke i målingerne`;
    }
    if (/(?<!\p{L})(halvdelen|flertallet|de fleste) af/iu.test(tekst)) {
      const andele = ids.flatMap((id) => [...(paaId.get(id)?.tekst || "").matchAll(/(\d+) af (\d+)/g)]).map((m) => m[1] / m[2]);
      if (!andele.some((a) => a >= 0.5)) return "den nævner et antal uden måling";
    }
    return null;
  }

  return { fejlI, fremmedAdresse, paaId, smaaBogstaver };
}

export function kontroller({ analyse, fakta, laest, nu }) {
  const { fejlI, fremmedAdresse, paaId, smaaBogstaver } = lavKontrol({ fakta, laest, nu });
  const fjernet = [];
  const drop = (hvad, tekst, grund) => { fjernet.push({ hvad, tekst: tekst.slice(0, 220), grund }); return null; };
  const kendte = (ids) => [...new Set(ids)].filter((id) => paaId.has(id));

  const medMaaling = (hvad, punkt, felter, citat) => {
    const ids = kendte(punkt.fakta);
    const renset = Object.fromEntries(felter.map((f) => [f, rens(punkt[f])]));
    const samlet = felter.map((f) => renset[f]).join(" ");
    if (!ids.length && !citat) return drop(hvad, samlet, punkt.citat?.tekst ? `citatet "${punkt.citat.tekst.slice(0, 80)}" står ikke på siden` : "den henviser ikke til en måling");
    for (const f of felter) {
      const grund = fejlI(renset[f], ids);
      if (grund) return drop(hvad, samlet, grund);
    }
    return { ...punkt, ...renset, fakta: ids, citat };
  };

  const vigtigst = analyse.vigtigst.slice(0, 3).map((p) => {
    const citat = findCitat(p.citat, laest.sider);
    return medMaaling("Råd", p, ["overskrift", "hvorfor", "saadan"], citat && !fremmedAdresse(citat.tekst) ? citat : null);
  }).filter(Boolean)
    .map((p) => ({ ...p, overskrift: p.overskrift.replace(/\.$/, "") }));

  const omraader = Object.keys(OMRAADER).filter((navn) => navn !== "automatisering").map((navn) => {
    const punkt = analyse.omraader.find((o) => o.omraade === navn);
    if (!punkt) return null;
    // Er der noget galt med den ene sætning, må den anden gerne blive
    const ids = kendte(punkt.fakta);
    const citat = findCitat(punkt.citat, laest.sider);
    const gode = saetninger(rens(punkt.tekst)).filter((s) => {
      if (FRAVALG.test(s) && AUTOMATIK.test(s)) return false;
      const grund = ids.length || citat ? fejlI(s, ids) : null;
      if (grund) drop(`Overblik, ${OMRAADER[navn]}`, s, grund);
      return !grund;
    });
    if (!gode.length) return null;
    const ok = medMaaling(`Overblik, ${OMRAADER[navn]}`, { ...punkt, tekst: gode.join(" ") }, ["tekst"], citat);
    // Et område med et målt problem kan ikke være i orden
    if (ok && ok.vurdering === "godt" && fakta.some((f) => f.omraade === navn && f.status === "problem")) ok.vurdering = "kan_forbedres";
    return ok;
  }).filter(Boolean);

  // Automatisering er en anbefaling af noget, Vanta Studio bygger. Ellers står der ikke noget om det i mailen
  const { loesning, tekst: anbefaling } = analyse.automatisering;
  if (Object.hasOwn(LOESNINGER, loesning)) {
    const tekst = saetninger(rens(anbefaling)).filter((s) => {
      const fejl = FRAVALG.test(s) ? null : fejlI(s);
      if (fejl) drop("Automatisering", s, fejl);
      return !fejl && !FRAVALG.test(s);
    }).join(" ");
    if (tekst) omraader.push({ omraade: "automatisering", vurdering: "forslag", loesning, tekst });
  }

  const styrker = analyse.styrker.slice(0, 3).map((p) => medMaaling("Styrke", p, ["tekst"], findCitat(p.citat, laest.sider))).filter(Boolean);

  const nu_ = analyse.soegninger.nu.slice(0, 5).map((s) => rens(s).replace(/\.$/, "")).filter((s) => s && s.length <= 80 && !fejlI(s));
  const forslag = analyse.soegninger.forslag.slice(0, 5).map((f) => {
    const soegning = rens(f.soegning, " ").replace(/^["'”“]+|["'”“.]+$/g, "").toLocaleLowerCase("da");
    const hvorfor = rens(f.hvorfor);
    const grund = (soegning.length > 70 ? "søgningen er for lang" : fejlI(soegning)) || fejlI(hvorfor)
      || (/populær|mange søger|ofte søgt|søges ofte|høj søgevolumen|søgevolumen/i.test(hvorfor) ? "den påstår noget om søgetal, som ikke er målt" : null);
    if (grund) return drop("Søgning", `${soegning}: ${hvorfor}`, grund);
    // Et sted må kun nævnes, hvis det står på siden
    const sted = /(?<!\p{L})i ([\p{L}-]{3,})$/u.exec(soegning)?.[1];
    if (sted && !smaaBogstaver.includes(sted)) return drop("Søgning", soegning, `stedet ${sted} står ikke på siden`);
    return { soegning, hvorfor };
  }).filter(Boolean);

  const kortTekst = (hvad, tekst, max, skille) => {
    const t = rens(tekst, skille);
    if (!t) return "";
    const grund = t.length > max ? `den er på ${t.length} tegn` : fejlI(t);
    if (grund) { drop(hvad, t, grund); return ""; }
    return t;
  };
  const forside = {
    titel: kortTekst("Forslag til titel", analyse.forside.titel, 65, " | "),
    beskrivelse: kortTekst("Forslag til beskrivelse", analyse.forside.beskrivelse, 165),
  };
  if (forside.titel === laest.sider[0].titel) forside.titel = "";
  if (forside.beskrivelse === laest.sider[0].beskrivelse) forside.beskrivelse = "";

  let indledning = rens(analyse.indledning);
  const grund = fejlI(indledning, fakta.map((f) => f.id));
  if (grund) {
    drop("Indledning", indledning, grund);
    indledning = `Vi har gennemgået ${laest.domaene}. Her er det, vi ville rette først.`;
  }

  return {
    ok: vigtigst.length > 0 && omraader.length >= 2,
    analyse: { indledning, vigtigst, forside, omraader, soegninger: { nu: nu_, forslag }, styrker },
    fjernet,
  };
}
