// Gør det læste til en nummereret liste med målinger. AI'en må kun bygge på dem,
// og de bliver vist ordret i mailen, så de skal kunne læses af en ejer uden teknisk viden.
import { VARE } from "./crawl.js";
import { udenWww } from "./domaene.js";
import { erTilladt } from "./robots.js";

export const OMRAADER = {
  soegning: "Google",
  ai: "AI-søgning",
  hjemmeside: "Indhold og henvendelser",
  automatisering: "Automatisering",
};

// Det eneste, analysen må anbefale inden for automatisering: noget, Vanta Studio selv bygger.
// Skal en af løsningerne ikke længere foreslås, er det nok at slette linjen her.
export const LOESNINGER = {
  "online booking": { navn: "Online booking", forslag: "online booking", sti: "/ydelser/ai-automatisering" },
  "chatbot": { navn: "AI-chatbot", forslag: "en chatbot", sti: "/loesninger/ai-chatbot" },
  "påmindelser om aftaler": { navn: "Bookingpåmindelser", forslag: "automatiske påmindelser", sti: "/loesninger/bookingpaamindelser" },
  "automatisk genbooking": { navn: "Automatisk genbooking", forslag: "automatisk genbooking", sti: "/loesninger/automatisk-genbooking" },
  "opfølgning på kunder": { navn: "Kundeopfølgning", forslag: "automatisk opfølgning på kunder", sti: "/loesninger/kundeopfoelgning" },
  "sortering af mails": { navn: "Sortering af mails", forslag: "sortering af mails med udkast til svar", sti: "/ydelser/ai-automatisering" },
  "kundesystem": { navn: "Kundesystem (CRM)", forslag: "et kundesystem (CRM)", sti: "/ydelser/integrationer" },
  "integration mellem systemer": { navn: "Integrationer", forslag: "en integration mellem dine systemer", sti: "/ydelser/integrationer" },
};

// Robotter, som AI-tjenester og søgemaskiner bruger til at finde sider at vise eller henvise til
const SOEGEROBOTTER = [["Googlebot", "Google"], ["Bingbot", "Bing og Copilot"], ["OAI-SearchBot", "ChatGPT"], ["PerplexityBot", "Perplexity"], ["Claude-SearchBot", "Claude"]];
// Robotter, der samler tekst til træning. De har ikke betydning for, om siden kan findes
const TRAENINGSROBOTTER = ["GPTBot", "ClaudeBot", "Google-Extended", "Applebot-Extended", "CCBot"];
const TOM_TITEL = /^(forside|hjem|home|homepage|index|velkommen|welcome|startside|untitled|ny side)$/i;
const VIS_TYPER = /^(FAQPage|Product|Service|Article|BlogPosting|NewsArticle|Event|Menu|JobPosting|WebSite|SoftwareApplication|BreadcrumbList)$/;

const komma = (tal, decimaler = 1) => tal.toFixed(decimaler).replace(".", ",");
const kort = (tekst, max = 110) => (tekst.length > max ? `${tekst.slice(0, max - 1).trimEnd()}…` : tekst);

export function byggFakta({ laest, hastighed, nu }) {
  const { sider, domaene } = laest;
  const [forside] = sider;
  const n = sider.length;
  const liste = [];
  const med = (omraade, status, tekst) => liste.push({ id: `F${liste.length + 1}`, omraade, status, tekst });

  const af = (antal) => (n === 1 ? "Siden" : antal === n ? `Alle ${n} sider` : `${antal} af ${n} sider`);
  const hvor = (dem) => (n === 1 || dem.length === n ? "" : ` (${dem.slice(0, 3).map((s) => s.sti).join(", ")}${dem.length > 3 ? ` og ${dem.length - 3} til` : ""})`);
  const laeste = n === 1 ? "på siden" : `på de ${n} sider, vi læste`;
  const ens = (felt) => {
    const grupper = new Map();
    for (const s of sider) if (s[felt]) grupper.set(s[felt], [...(grupper.get(s[felt]) || []), s]);
    return [...grupper.entries()].filter(([, dem]) => dem.length > 1).sort((a, b) => b[1].length - a[1].length);
  };

  // ---------- Google ----------
  if (laest.skrevet !== domaene) med("soegning", "info", `${laest.skrevet} sender videre til ${domaene}.`);
  const adresseFejl = [];
  if (!laest.https) adresseFejl.push(`Siden åbner kun uden https, så browseren viser den som ikke sikker.`);
  else if (laest.udenHttps?.virker && !laest.udenHttps.samme) adresseFejl.push(`http://${domaene} sender ikke videre til den sikre udgave med https.`);
  const anden = laest.andenVaert;
  if (anden && !anden.virker) adresseFejl.push(`${anden.navn} virker ikke. Det gør kun ${new URL(laest.origin).hostname}.`);
  else if (anden && !anden.samme) {
    const ender = new URL(anden.origin).hostname;
    adresseFejl.push(udenWww(ender) === udenWww(new URL(laest.origin).hostname)
      ? `Siden findes både på ${new URL(laest.origin).hostname} og ${anden.navn}, uden at den ene sender videre til den anden. Google kan opfatte dem som to forskellige sider.`
      : `${anden.navn} sender videre til en anden adresse, ${ender}.`);
  }
  for (const tekst of adresseFejl) med("soegning", "problem", tekst);
  if (!adresseFejl.length) med("soegning", "godt", anden ? "Siden bruger https, og adressen virker både med og uden www." : "Siden bruger https.");

  if (forside.noindex) med("soegning", "problem", "Forsiden har indstillingen noindex, som beder Google om ikke at vise den.");
  const skjulte = sider.slice(1).filter((s) => s.noindex);
  if (skjulte.length) med("soegning", "info", `${af(skjulte.length)} har indstillingen noindex, så Google ikke viser dem${hvor(skjulte)}.`);

  if (laest.sitemap) med("soegning", "godt", `Der er et sitemap med ${laest.sitemap.flere ? "mindst " : ""}${laest.sitemap.antal} ${laest.sitemap.antal === 1 ? "adresse" : "adresser"}, så Google kan finde siderne.`);
  else med("soegning", n === 1 ? "info" : "problem", "Vi fandt ikke et sitemap, altså den liste over sider, som Google kan bruge til at finde dem.");

  const udenTitel = sider.filter((s) => !s.titel);
  if (forside.titel) {
    // "Velkommen - firma.dk" siger lige så lidt som "Forside"
    const udenNavn = forside.titel.toLowerCase().replaceAll(udenWww(domaene.toLowerCase()), " ").replace(/[|–—:·•-]+/g, " ").replace(/\s+/g, " ").trim();
    const tom = !udenNavn || TOM_TITEL.test(udenNavn);
    const laengde = forside.titel.length;
    med("soegning", tom || laengde < 15 || laengde > 70 ? "problem" : laengde < 25 ? "info" : "godt", `Forsidens titel er "${kort(forside.titel)}" (${forside.titel.length} tegn).${tom ? " Den siger ikke, hvad virksomheden laver." : laengde > 70 ? " Google har typisk plads til omkring 60." : ""}`);
  }
  if (udenTitel.length) med("soegning", "problem", `${af(udenTitel.length)} mangler en titel${hvor(udenTitel)}.`);
  const ensTitler = ens("titel");
  if (ensTitler.length) med("soegning", "problem", `${ensTitler[0][1].length} af ${n} sider har samme titel: "${kort(ensTitler[0][0], 80)}"${hvor(ensTitler[0][1])}.`);
  else if (n > 2 && !udenTitel.length) med("soegning", "godt", `Alle ${n} sider har deres egen titel.`);

  if (forside.beskrivelse) med("soegning", "info", `Forsidens beskrivelse er "${kort(forside.beskrivelse, 200)}" (${forside.beskrivelse.length} tegn).${forside.beskrivelse.length > 155 ? " Google har typisk plads til omkring 155." : ""}`);
  const udenBeskrivelse = sider.filter((s) => !s.beskrivelse);
  if (udenBeskrivelse.length) med("soegning", "problem", `${af(udenBeskrivelse.length)} mangler en beskrivelse, som Google kan vise under titlen${hvor(udenBeskrivelse)}.`);
  else if (n > 2) med("soegning", "godt", `Alle ${n} sider har en beskrivelse til Google.`);
  const ensBeskrivelser = ens("beskrivelse");
  if (ensBeskrivelser.length) med("soegning", "problem", `${ensBeskrivelser[0][1].length} af ${n} sider har den samme beskrivelse${hvor(ensBeskrivelser[0][1])}.`);

  if (forside.h1.length) med("soegning", "info", `Forsidens hovedoverskrift er "${kort(forside.h1[0])}".`);
  const udenH1 = sider.filter((s) => !s.h1.length);
  if (udenH1.length) med("soegning", "problem", `${af(udenH1.length)} har ingen hovedoverskrift (h1)${hvor(udenH1)}.`);
  const flereH1 = sider.filter((s) => s.h1.length > 1);
  if (flereH1.length) med("soegning", "info", `${af(flereH1.length)} har mere end én hovedoverskrift (h1)${hvor(flereH1)}.`);

  if (laest.eksempelsider?.length) med("soegning", "problem", `Eksempeltekst fra WordPress ligger stadig på ${laest.eksempelsider.join(" og ")}, så Google kan vise den.`);

  const billeder = sider.reduce((sum, s) => sum + s.billeder, 0);
  const udenAlt = sider.reduce((sum, s) => sum + s.billederUdenAlt, 0);
  const medAlt = sider.reduce((sum, s) => sum + s.billederMedAlt, 0);
  if (udenAlt >= 3 && udenAlt / billeder > 0.1) med("soegning", "problem", `${udenAlt} af ${billeder} billeder mangler en billedtekst (alt), som Google og skærmlæsere bruger.`);
  else if (billeder >= 5 && medAlt / billeder >= 0.8) med("soegning", "godt", `${medAlt} af ${billeder} billeder har en billedtekst (alt), som Google og skærmlæsere bruger.`);

  const tynde = sider.filter((s) => s.ord < 150 && !/kontakt|contact|booking|book/i.test(s.sti));
  if (tynde.length) med("soegning", "info", `${af(tynde.length)} har under 150 ord${hvor(tynde)}.`);

  if (hastighed?.maalt) {
    const { score, lcp } = hastighed;
    med("soegning", score >= 90 ? "godt" : score >= 50 ? "info" : "problem",
      `Google giver mobiludgaven ${score} ud af 100 for hastighed.${lcp ? ` Det største element på skærmen er fremme efter ${komma(lcp / 1000)} sekunder, og Google anbefaler højst 2,5.` : ""}`);
  }

  const vare = sider.find((s) => VARE.test(s.sti));
  if (vare) {
    const harData = vare.strukturerede.typer.some((t) => /^Product(Group)?$/.test(t));
    med("soegning", harData ? "godt" : "problem", harData
      ? `Varesiden ${vare.sti} har strukturerede data om varen, så Google kan vise for eksempel pris og lager.`
      : `Varesiden ${vare.sti} har ikke strukturerede data om varen, som Google bruger til at vise for eksempel pris og lager.`);
  }

  // ---------- AI-søgning ----------
  const lukkede = SOEGEROBOTTER.filter(([robot]) => !erTilladt(laest.robots, robot, "/"));
  if (lukkede.length === SOEGEROBOTTER.length) med("soegning", "problem", "Filen robots.txt beder både Google og AI-tjenesterne om at holde sig væk fra hele siden.");
  else if (lukkede.length) med(lukkede.some(([r]) => r === "Googlebot") ? "soegning" : "ai", "problem", `Filen robots.txt lukker for ${lukkede.map(([robot, navn]) => `${robot} (${navn})`).join(", ")}, så siden kan være svær at finde der.`);
  else med("ai", "godt", laest.robotsFindes
    ? "De robotter, som ChatGPT, Claude, Perplexity og Google bruger til søgning, har adgang til siden ifølge robots.txt."
    : "Siden har ingen robots.txt, så den lukker ikke for de robotter, som ChatGPT, Claude, Perplexity og Google bruger til søgning.");
  const udenTraening = TRAENINGSROBOTTER.filter((robot) => !erTilladt(laest.robots, robot, "/"));
  if (udenTraening.length && !lukkede.length) med("ai", "info", `Filen robots.txt siger nej til, at ${udenTraening.join(", ")} bruger teksten til træning af AI. Det er et valg og ikke en fejl.`);

  const typer = [...new Set(sider.flatMap((s) => s.strukturerede.typer))];
  const vist = typer.filter((t) => VIS_TYPER.test(t)).slice(0, 4);
  if (sider.some((s) => s.strukturerede.virksomhed)) med("ai", "godt", `Siden har strukturerede data, altså kode, der fortæller søgemaskiner og AI, hvem virksomheden er${vist.length ? `. Der er også data af typen ${vist.join(", ")}` : ""}.`);
  else if (typer.length) med("ai", "problem", `Siden har strukturerede data${vist.length ? ` (${vist.join(", ")})` : ""}, men ingen af dem fortæller, hvem virksomheden er.`);
  else med("ai", "problem", "Vi fandt ingen strukturerede data, altså den kode, der fortæller søgemaskiner og AI, hvem virksomheden er, og hvad den laver.");
  const fejlLd = sider.filter((s) => s.strukturerede.fejl);
  if (fejlLd.length) med("ai", "problem", `${af(fejlLd.length)} har strukturerede data med en fejl, så de ikke kan læses${hvor(fejlLd)}.`);

  if (forside.ord < 60) med("ai", "problem", `Vi kunne kun læse ${forside.ord} ord på forsiden uden JavaScript. Flere AI-tjenester læser ikke det, som JavaScript henter bagefter.`);
  const spoergsmaal = new Set(sider.flatMap((s) => s.spoergsmaal.map((t) => t.toLowerCase()))).size;
  med("ai", spoergsmaal >= 3 ? "godt" : "info", spoergsmaal
    ? `${spoergsmaal} ${spoergsmaal === 1 ? "overskrift er" : "overskrifter er"} skrevet som et spørgsmål, sådan som kunder stiller dem.`
    : `Ingen overskrifter ${laeste}${n === 1 ? "" : ","} er skrevet som et spørgsmål, sådan som kunder stiller dem.`);

  // ---------- Indhold og henvendelser ----------
  const udenMobil = sider.filter((s) => !s.viewport);
  if (udenMobil.length) med("hjemmeside", "problem", `${af(udenMobil.length)} er ikke sat op til at tilpasse sig en mobilskærm${hvor(udenMobil)}.`);

  const vej = (s) => s.telefonLink || s.mailLink || s.kontaktformular.length || s.formulartjeneste || s.booking.length || s.bookingLink
    || /kontakt|contact/i.test(s.sti) || s.links.some((l) => /kontakt|contact/i.test(l.url.pathname + l.url.hash));
  const udenVej = sider.filter((s) => !vej(s));
  if (udenVej.length) med("hjemmeside", "problem", `${af(udenVej.length)} har hverken telefon, mail, formular, booking eller link til kontakt, som kunden kan trykke på${hvor(udenVej)}.`);
  else med("hjemmeside", "godt", n === 1 ? "Siden har en direkte vej til kontakt." : `Alle ${n} sider har en direkte vej til kontakt.`);

  if (sider.some((s) => s.telefonTekst) && !sider.some((s) => s.telefonLink)) med("hjemmeside", "problem", "Telefonnummeret står på siden, men er ikke lavet som et link, så det er ikke sikkert, at kunden kan ringe op ved at trykke på det.");
  const formular = sider.find((s) => s.kontaktformular.length);
  if (formular) {
    const felter = Math.max(...formular.kontaktformular);
    med("hjemmeside", felter > 8 ? "problem" : "info", `Der er en kontaktformular med ${felter} ${felter === 1 ? "felt" : "felter"}${n === 1 ? "" : ` på ${formular.sti === "/" ? "forsiden" : formular.sti}`}.`);
  } else if (!sider.some((s) => s.formulartjeneste)) med("hjemmeside", "info", `Vi fandt ingen kontaktformular ${laeste}.`);

  const medPriser = sider.filter((s) => s.priser);
  med("hjemmeside", "info", medPriser.length ? `Der står priser på ${n === 1 ? "siden" : `${medPriser.length} af ${n} sider${hvor(medPriser)}`}.` : `Vi fandt ingen priser ${laeste}.`);
  const medFil = sider.find((s) => s.filer.length);
  if (medFil) med("hjemmeside", "info", `På ${medFil.sti === "/" ? "forsiden" : medFil.sti} ligger der en menu eller prisliste som billede eller fil (${kort(medFil.filer[0], 50)}). Google læser tekst på selve siden mere sikkert.`);
  if (sider.some((s) => s.anmeldelser)) med("hjemmeside", "godt", "Siden henviser til anmeldelser et andet sted, for eksempel Trustpilot.");
  if (laest.doede.length) med("hjemmeside", "problem", `${laest.doede.length} ${laest.doede.length === 1 ? "adresse" : "adresser"}, som siden selv henviser til, findes ikke (${laest.doede.slice(0, 3).map((d) => d.sti).join(", ")}).`);

  const aar = Math.max(0, ...sider.map((s) => s.aar || 0));
  if (aar && aar <= new Date(nu).getUTCFullYear() - 2) med("hjemmeside", "problem", `Der står stadig ${aar} ved copyright på siden.`);
  const platform = [...new Set(sider.flatMap((s) => s.platform))];
  if (platform.length) med("hjemmeside", "info", `Siden ser ud til at være lavet i ${platform.slice(0, 2).join(" og ")}.`);

  // ---------- Automatisering ----------
  const booking = [...new Set(sider.flatMap((s) => s.booking))];
  const bookingLink = sider.find((s) => s.bookingLink)?.bookingLink;
  if (booking.length) med("automatisering", "godt", `Siden bruger online booking (${booking.slice(0, 2).join(", ")}).`);
  else if (bookingLink) med("automatisering", "godt", `Siden har et link til booking ("${bookingLink}").`);
  else med("automatisering", "info", `Vi fandt ingen online booking ${laeste}.`);
  const chat = [...new Set(sider.flatMap((s) => s.chat))];
  if (chat.length) med("automatisering", "godt", `Siden har en chat (${chat.slice(0, 2).join(", ")}).`);
  else med("automatisering", "info", "Vi fandt ingen chat. Den kan være indlæst på en måde, vi ikke kan se.");
  if (sider.some((s) => s.nyhedsbrev)) med("automatisering", "info", "Kunder kan skrive sig op til nyheder på mail.");

  return liste;
}
