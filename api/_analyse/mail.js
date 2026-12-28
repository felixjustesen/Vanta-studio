// Mailene. Indholdet skrives som en liste af blokke, så HTML- og tekstudgaven altid siger det samme.
import { readFileSync } from "node:fs";
import { LOESNINGER, OMRAADER } from "./fakta.js";
import { datoTekst, klokken } from "./tid.js";

export const INTERN = "kontakt@vantastudio.dk";
const SITE = "https://www.vantastudio.dk";
const VURDERING = { godt: "Godt", kan_forbedres: "Kan forbedres", mangler: "Mangler" };
const forslag = (o) => o.omraade === "automatisering" && LOESNINGER[o.loesning];

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---------- Blokke ----------
const SANS = "font-family:Arial,Helvetica,sans-serif;";
const SERIF = "font-family:Georgia,'Times New Roman',serif;font-weight:normal;";
const p = (indhold, stil = "") => `<p style="margin:0 0 14px;${SANS}font-size:16px;line-height:1.6;color:#2b2b2b;${stil}">${indhold}</p>`;
const link = (url, tekst) => `<a href="${esc(url)}" style="color:#111;text-decoration:underline">${esc(tekst)}</a>`;
const tabel = (raekker) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${raekker}</table>`;
const kort = (s, max) => { // skærer cirka som Google, ved et helt ord
  const tekst = String(s ?? "").replace(/\s+/g, " ").trim();
  if (tekst.length <= max) return tekst;
  const del = tekst.slice(0, max - 3);
  return `${del.slice(0, del.lastIndexOf(" ") > max / 2 ? del.lastIndexOf(" ") : undefined).replace(/[\s,.:;–-]+$/, "")} ...`;
};

// Logoet sendes med inde i mailen, så det også vises, når siden ligger bag login
const LOGO_ID = "vanta-top";
const LOGO = { filename: "vanta-studio.jpg", content_type: "image/jpeg", content_id: LOGO_ID, content: readFileSync(new URL("./top.jpg", import.meta.url)).toString("base64") };

const BLOK = {
  h2: ({ t }) => [`<h2 style="margin:0 0 26px;${SERIF}font-size:30px;line-height:1.2;letter-spacing:-.4px;color:#000">${esc(t)}</h2>`, `\n${t}\n${"-".repeat(Math.min(t.length, 60))}`],
  p: ({ t }) => [p(esc(t).replace(/\n/g, "<br>")), t],
  indledning: ({ t }) => [`<p style="margin:0;${SERIF}font-size:21px;line-height:1.5;color:#000">${esc(t)}</p>`, t],
  smaat: ({ t }) => [p(esc(t), "margin-top:8px;font-size:14px;color:#666;"), t],
  raad: ({ nr, overskrift, hvorfor, saadan, citat, maalt }) => [
    tabel(`<tr><td class="nr" width="64" valign="top" style="${SERIF}font-size:52px;line-height:46px;color:#000">${nr}</td><td valign="top" style="padding-bottom:38px"><h3 style="margin:0 0 8px;${SANS}font-size:19px;line-height:1.35;font-weight:bold;color:#000">${esc(overskrift)}</h3>${p(esc(hvorfor))}${p(`<b style="color:#000">Sådan:</b> ${esc(saadan)}`)}${citat
      ? `<p style="margin:0;${SERIF}font-style:italic;font-size:16px;line-height:1.5;color:#5c5c5c">»${esc(citat.tekst)}«<br><span style="${SANS}font-style:normal;font-size:14px">${esc(citat.fra)}</span></p>`
      : `<p style="margin:0;${SANS}font-size:14px;line-height:1.55;color:#5c5c5c">${maalt.map(esc).join("<br>")}</p>`}</td></tr>`),
    `${nr}. ${overskrift}\n${hvorfor}\nSådan: ${saadan}\n${citat ? `»${citat.tekst}«\n${citat.fra}` : maalt.join("\n")}\n`],
  google: ({ navn, domaene, titel, beskrivelse, ny }) => [
    `<p style="margin:0 0 8px;${SANS}font-size:15px;font-weight:bold;color:#000">${esc(navn)}</p><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px"><tr><td style="padding:20px 22px;background:#ffffff;border:${ny ? "2px solid #000" : "1px solid #d4d4d0"};border-radius:12px"><p style="margin:0 0 6px;${SANS}font-size:14px;color:#4d5156">${esc(domaene)}</p><p style="margin:0 0 6px;${SANS}font-size:20px;line-height:1.3;color:#1a0dab">${esc(titel)}</p>${beskrivelse ? `<p style="margin:0;${SANS}font-size:14px;line-height:1.55;color:#4d5156">${esc(beskrivelse)}</p>` : ""}</td></tr></table>`,
    `${navn}\nTitel: ${titel}${beskrivelse ? `\nBeskrivelse: ${beskrivelse}` : ""}`],
  overblik: ({ raekker }) => [
    tabel(raekker.map(({ navn, vaerdi, tegn, tekst }) => `<tr><td style="padding:16px 0;border-top:1px solid #dcdcd8">${tabel(`<tr><td valign="top" style="${SANS}font-size:16px;line-height:1.4;font-weight:bold;color:#000">${esc(navn)}</td><td align="right" valign="top" style="padding-left:12px;${SANS}font-size:15px;line-height:1.5;color:#000">${tegn ? `${tegn}&nbsp; ` : ""}${esc(vaerdi)}</td></tr>`)}${tekst ? `<div style="padding-top:6px;${SANS}font-size:16px;line-height:1.55;color:#2b2b2b">${esc(tekst)}</div>` : ""}</td></tr>`).join("")),
    raekker.map(({ navn, vaerdi, tekst }) => `${navn}: ${vaerdi}${tekst ? `\n${tekst}` : ""}`).join("\n\n")],
  soegninger: ({ liste }) => [
    tabel(liste.map(({ soegning, hvorfor }) => `<tr><td style="padding:16px 0;border-top:1px solid #dcdcd8"><p style="margin:0 0 4px;${SERIF}font-size:21px;line-height:1.35;color:#000">${esc(soegning)}</p><p style="margin:0;${SANS}font-size:15px;line-height:1.55;color:#4a4a4a">${esc(hvorfor)}</p></td></tr>`).join("")),
    liste.map(({ soegning, hvorfor }) => `* ${soegning}: ${hvorfor}`).join("\n")],
  par: ({ navn, vaerdi, tekst }) => [
    p(`<b>${esc(navn)}:</b> ${esc(vaerdi)}${tekst ? `<br>${esc(tekst)}` : ""}`, "margin-bottom:12px;"),
    `${navn}: ${vaerdi}${tekst ? `\n${tekst}` : ""}`],
  punkter: ({ punkter }) => [
    `<ul style="margin:0 0 14px;padding:0 0 0 20px">${punkter.map(({ fed, t }) => `<li style="margin:0 0 9px;${SANS}font-size:16px;line-height:1.6;color:#2b2b2b">${fed ? `<b>${esc(fed)}</b>: ` : ""}${esc(t)}</li>`).join("")}</ul>`,
    punkter.map(({ fed, t }) => `* ${fed ? `${fed}: ` : ""}${t}`).join("\n")],
  knapper: ({ knapper }) => [
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 24px"><tr>${knapper.map(({ t, url, let: lys }) => `<td style="padding:0 10px 0 0"><a href="${esc(url)}" style="display:inline-block;padding:13px 24px;border:1px solid #000;border-radius:99px;background:${lys ? "#fff" : "#000"};color:${lys ? "#000" : "#fff"};${SANS}font-size:15px;font-weight:bold;text-decoration:none">${esc(t)}</a></td>`).join("")}</tr></table>`,
    knapper.map(({ t, url }) => `${t}: ${url}`).join("\n")],
  test: ({ t }) => [`<p style="margin:0 0 24px;padding:12px 14px;border:1px solid #111;${SANS}font-size:14px;line-height:1.5;color:#111"><b>Testversion.</b> ${esc(t)}</p>`, `[Testversion. ${t}]`],
};

// Blokke, der fylder hele mailens bredde. Resten bliver samlet i hvide afsnit
const raekke = (indhold, bund, luft) => `<tr><td class="k" style="padding:${luft};background:${bund}">${indhold}</td></tr>`;
const BRED = {
  /** Med `domaene` er det toppen af kundens mail: logo og domænet på sin egen linje */
  top: ({ t, domaene, under }) => {
    const [stor, klasse] = !domaene ? [34, "h2"] : domaene.length <= 16 ? [44, "h1"] : domaene.length <= 24 ? [36, "h2"] : [31, "h3"];
    return [
      (domaene ? `<tr><td style="background:#000000"><img src="cid:${LOGO_ID}" width="640" alt="Vanta Studio" style="display:block;width:100%;height:auto;border:0;${SERIF}font-size:22px;color:#ffffff"></td></tr>` : "")
      + raekke(`<h1 class="${klasse}" style="margin:0;${SERIF}font-size:${stor}px;line-height:1.1;letter-spacing:-.8px;color:#ffffff;word-break:break-word">${esc(t)}${domaene ? `<br>${esc(domaene)}` : ""}</h1>${under ? `<p style="margin:18px 0 0;${SANS}font-size:16px;line-height:1.6;color:#c9c9c9">${esc(under)}</p>` : ""}`, "#000000", domaene ? "8px 44px 48px" : "40px 44px"),
      `${t}${domaene ? ` ${domaene}` : ""}${under ? `\n${under}` : ""}`];
  },
  graa: ({ blokke }) => {
    const dele = blokke.map((b) => BLOK[b.type](b));
    return [raekke(dele.map(([h]) => h).join(""), "#f1f1ee", "44px 44px 20px"), dele.map(([, t]) => t).join("\n\n")];
  },
  slut: ({ overskrift, t, knap, url }) => [
    raekke(`<h2 style="margin:0 0 14px;${SERIF}font-size:32px;line-height:1.2;color:#ffffff">${esc(overskrift)}</h2><p style="margin:0 0 26px;${SANS}font-size:16px;line-height:1.6;color:#d6d6d6">${esc(t)}</p><a href="${esc(url)}" style="display:inline-block;padding:16px 30px;border-radius:99px;background:#ffffff;color:#000000;${SANS}font-size:16px;font-weight:bold;text-decoration:none">${esc(knap)}</a>`, "#000000", "48px 44px 50px"),
    `\n${overskrift}\n${t}\n${knap}: ${url}`],
  bund: ({ t, url, linktekst }) => [raekke(`<p style="margin:0;${SANS}font-size:13px;line-height:1.6;color:#666666">${esc(t)} ${link(url, linktekst)}.</p>`, "#f1f1ee", "28px 44px 34px"), `\n${t} ${linktekst}: ${url}`],
  skel: ({ t }) => [raekke(`<p style="margin:0;${SANS}font-size:15px;font-weight:bold;color:#000">${esc(t)}</p>`, "#e4e4e0", "28px 44px"), `\n==== ${t} ====\n`],
};

function saml({ emne, forhaandsvisning, blokke }) {
  const html = []; const tekst = []; let hvid = null;
  const luk = () => { if (hvid) html.push(raekke(hvid.join(""), "#ffffff", "48px 44px 40px")); hvid = null; };
  for (const b of blokke.filter(Boolean)) {
    const [h, t] = (BRED[b.type] || BLOK[b.type])(b);
    tekst.push(t);
    if (BRED[b.type]) { luk(); html.push(h); continue; }
    if (hvid && b.type === "h2") hvid.push('<div style="height:44px;line-height:44px;font-size:0">&nbsp;</div>');
    (hvid ||= []).push(h);
  }
  luk();
  const krop = html.join("");
  return {
    subject: emne,
    html: `<!doctype html><html lang="da"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${esc(emne)}</title><style>@media(max-width:560px){.k{padding-left:24px!important;padding-right:24px!important}.nr{width:44px!important;font-size:42px!important}.h1{font-size:36px!important}.h2{font-size:27px!important}.h3{font-size:22px!important}}</style></head><body style="margin:0;padding:0;background:#e4e4e0"><div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(forhaandsvisning)}</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#e4e4e0"><tr><td align="center"><table role="presentation" width="640" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:640px;background:#ffffff">${krop}</table></td></tr></table></body></html>`,
    text: tekst.join("\n\n").replace(/\n{3,}/g, "\n\n").trim(),
    ...(krop.includes(`cid:${LOGO_ID}`) && { attachments: [LOGO] }),
  };
}

// ---------- Mailene til kunden ----------
const bund = (mere = "") => ({ type: "bund", t: `Du får denne mail, fordi din adresse blev skrevet i formularen på vantastudio.dk. Var det ikke dig, så svar på mailen, og vi sletter adressen.${mere} Læs vores`, linktekst: "privatlivspolitik", url: `${SITE}/privacy-policy` });
const kundetest = (test, lead) => test && { type: "test", t: `I den rigtige udgave bliver mailen sendt til ${lead.email}.` };

function kundeblokke({ analyse, fakta, laest, nu }) {
  const maalt = new Map(fakta.map((f) => [f.id, f.tekst]));
  const n = laest.sider.length;
  const { vigtigst, forside, omraader, soegninger, styrker } = analyse;
  const nuvaerende = laest.sider.find((s) => s.sti === "/") || laest.sider[0];
  const iDag = { titel: kort(nuvaerende.titel, 60), beskrivelse: kort(nuvaerende.beskrivelse, 155) };
  const google = (navn, { titel, beskrivelse }, ny) => ({ type: "google", navn, ny, domaene: laest.domaene, titel: titel || "Siden har ingen titel", beskrivelse: beskrivelse || (ny ? "" : "Siden har ingen beskrivelse, så Google vælger selv en tekst.") });
  return [
    { type: "top", t: "Din analyse af", domaene: laest.domaene, under: `Vi læste ${n === 1 ? "forsiden" : `${n} sider`} den ${datoTekst(nu)}.` },
    { type: "indledning", t: analyse.indledning },
    { type: "h2", t: "Det ville vi rette først" },
    ...vigtigst.map((r, i) => ({ type: "raad", nr: i + 1, overskrift: r.overskrift, hvorfor: r.hvorfor, saadan: r.saadan,
      citat: r.citat && { tekst: r.citat.tekst, fra: r.citat.sti === "/" ? "Fra forsiden" : `Fra siden ${r.citat.sti}` },
      maalt: r.fakta.slice(0, 2).map((id) => `Målt: ${maalt.get(id)}`) })),
    (forside.titel || forside.beskrivelse) && { type: "graa", blokke: [
      { type: "h2", t: "Sådan kan du se ud i Google" },
      google("I dag", iDag),
      google("Vores forslag", { titel: forside.titel || iDag.titel, beskrivelse: forside.beskrivelse || iDag.beskrivelse }, true),
    ] },
    { type: "h2", t: "Overblik" },
    { type: "overblik", raekker: omraader.map((o) => (forslag(o)
      ? { navn: OMRAADER[o.omraade], vaerdi: `Forslag: ${forslag(o).forslag}`, tekst: o.tekst }
      : { navn: OMRAADER[o.omraade], vaerdi: VURDERING[o.vurdering], tegn: o.vurdering === "godt" ? "&#9679;" : "&#9675;", tekst: o.vurdering === "godt" ? "" : o.tekst })) },
    ...(soegninger.forslag.length ? [
      { type: "h2", t: "Søgninger, du kan svare bedre på" },
      { type: "soegninger", liste: soegninger.forslag },
      { type: "smaat", t: "Forslagene bygger på teksten på din side. Vi har ikke målt, hvor mange der søger på dem." },
    ] : []),
    ...(styrker.length ? [{ type: "h2", t: "Det virker allerede" }, ...styrker.map((s) => ({ type: "p", t: s.tekst }))] : []),
    { type: "slut", overskrift: "Skal vi hjælpe dig med det?", t: "Svar på denne mail, eller book en uforpligtende samtale. Vi svarer inden for 24 timer.", knap: "Book en samtale", url: `${SITE}/kontakt` },
    bund(" Analysen er lavet med vores eget AI-værktøj. Den kan indeholde fejl, så skriv til os, hvis noget ikke passer."),
  ];
}

export function kundemail({ test, lead, ...data }) {
  return saml({
    emne: `${test ? "[TEST] " : ""}Din analyse af ${data.laest.domaene}`,
    forhaandsvisning: "Det vigtigste at rette, forslag til søgeord og det, der allerede virker.",
    blokke: [kundetest(test, lead), ...kundeblokke(data)],
  });
}

/** Når analysen ikke kan laves. Kunden får aldrig den tekniske grund, kun hvad der sker nu. */
const beskedblokke = ({ lead, ulaeselig }) => [
  { type: "top", t: "Vi skal bruge lidt længere tid på", domaene: lead.vist },
  { type: "p", t: "Hej" },
  { type: "p", t: `Du har bestilt en analyse af ${lead.vist}. Vores program kunne ikke ${ulaeselig ? "læse nok på siden, så nu gennemgår vi den selv" : "lave den færdig, så nu gennemgår vi siden selv"} og skriver til dig inden for 24 timer.` },
  ulaeselig && { type: "p", t: "Det kan ske, hvis siden er ny, er ved at blive bygget om eller ikke lukker automatiske programmer ind. Er adressen skrevet forkert, så svar på denne mail med den rigtige." },
  !ulaeselig && { type: "p", t: "Du behøver ikke gøre noget. Har du spørgsmål i mellemtiden, kan du svare på denne mail." },
  { type: "p", t: "Venlig hilsen\nVanta Studio" },
  bund(),
];

export function beskedmail({ test, lead, ulaeselig }) {
  return saml({
    emne: `${test ? "[TEST] " : ""}Din analyse af ${lead.vist} tager lidt længere`,
    forhaandsvisning: "Vi gennemgår siden selv og skriver til dig inden for 24 timer.",
    blokke: [kundetest(test, lead), ...beskedblokke({ lead, ulaeselig })],
  });
}

// ---------- Mailene til Vanta Studio ----------
const leadblokke = (lead, frist) => [
  { type: "par", navn: "Kundens mail", vaerdi: lead.email },
  { type: "par", navn: "Må få råd og tilbud bagefter", vaerdi: lead.opfoelgning ? `Ja, sagt ja den ${datoTekst(lead.bestilt)} kl. ${klokken(lead.bestilt)}` : "Nej" },
  lead.opfoelgning && { type: "smaat", t: `Teksten, kunden sagde ja til: "${lead.samtykketekst}"` },
  { type: "par", navn: "Bestilt", vaerdi: `${datoTekst(lead.bestilt)} kl. ${klokken(lead.bestilt)}. Kunden er lovet svar senest kl. ${klokken(frist)}.` },
  lead.botfilter === false && { type: "par", navn: "Bemærk", vaerdi: "Botfilteret svarede ikke, så se efter, om bestillingen er rigtig." },
];
const styrknapper = (links) => ({ type: "knapper", knapper: [{ t: "Send nu", url: links.send }, { t: "Stop mailen", url: links.stop, let: true }] });
const interntest = (test, lead) => test && { type: "test", t: `Kunden får ikke noget. Mailen bliver sendt til ${INTERN} i stedet for ${lead.email}.` };

export function godkendelsesmail({ test, lead, frist, sendes, links, hastighed, dollar, fjernet, rettet, ...data }) {
  const domaene = data.laest.domaene;
  return saml({
    emne: `${test ? "[TEST] " : ""}Analyse af ${domaene}, sendes kl. ${klokken(sendes)}`,
    forhaandsvisning: `Den bliver sendt kl. ${klokken(sendes)}, hvis du ikke gør noget.`,
    blokke: [
      { type: "top", t: `Analysen af ${domaene} er klar` },
      { type: "p", t: `Den bliver sendt automatisk kl. ${klokken(sendes)}, hvis du ikke gør noget. Læs den nederst i mailen.` },
      styrknapper(links),
      interntest(test, lead),
      ...leadblokke(lead, frist),
      { type: "par", navn: "AI-forbrug", vaerdi: `cirka ${dollar.toFixed(2).replace(".", ",")} dollar` },
      !hastighed.maalt && { type: "par", navn: "Bemærk", vaerdi: hastighed.grund },
      !rettet && { type: "par", navn: "Bemærk", vaerdi: "Korrekturlæsningen kørte ikke, så se efter slåfejl." },
      rettet?.length && { type: "par", navn: "Rettede slåfejl", vaerdi: rettet.map((r) => `${r.forkert} til ${r.rigtigt}`).join(", ") },
      fjernet.length && { type: "p", t: "Kontrollen fjernede dette, fordi det ikke kunne bekræftes:" },
      fjernet.length && { type: "punkter", punkter: fjernet.map((f) => ({ fed: f.hvad, t: `"${f.tekst}" Grund: ${f.grund}.` })) },
      { type: "skel", t: "Sådan ser mailen til kunden ud" },
      ...kundeblokke(data),
    ],
  });
}

/** `besked` er den korte mail, der ligger i kø til kunden. Den er null, hvis den ikke kunne lægges i kø. */
export function fejlmail({ test, domaene, lead, frist, grund, fakta = [], besked, ulaeselig }) {
  return saml({
    emne: `${test ? "[TEST] " : ""}Analysen af ${domaene} kunne ikke laves`,
    forhaandsvisning: grund,
    blokke: [
      { type: "top", t: `Analysen af ${domaene} kunne ikke laves` },
      { type: "p", t: grund },
      ...(besked ? [
        { type: "p", t: `Kunden får en kort mail kl. ${klokken(besked.sendes)} om, at Vanta Studio selv gennemgår siden og skriver inden for 24 timer. Husk at gøre det. Svarer du på denne mail, går svaret til kunden.` },
        { type: "p", t: "Vil du skrive med det samme, så stop den korte mail først." },
        styrknapper(besked.links),
        interntest(test, lead),
      ] : [{ type: "p", t: `Kunden har ikke fået noget og venter svar senest kl. ${klokken(frist)}. Svar på denne mail for at skrive til kunden.` }]),
      ...leadblokke(lead, frist),
      fakta.length && { type: "h2", t: "Det nåede vi at måle" },
      fakta.length && { type: "punkter", punkter: fakta.map((f) => ({ t: f.tekst })) },
      ...(besked ? [{ type: "skel", t: "Sådan ser mailen til kunden ud" }, ...beskedblokke({ lead, ulaeselig })] : []),
    ],
  });
}

const sikkerhedsemne = (test, domaene) => `${test ? "[TEST] " : ""}Analysen af ${domaene} blev ikke færdig`;
/** Er mailen fra Resends liste sikkerhedsmailen fra en bestilling? Der er præcis én for hver bestilling. */
export function erBestilling(mail, test) {
  const [foer, efter] = sikkerhedsemne(test, "\n").split("\n");
  const emne = String(mail.subject || "");
  return [mail.to].flat().includes(INTERN) && emne.startsWith(foer) && emne.endsWith(efter);
}

/** Lægges i kø, før analysen begynder, og annulleres, når den er færdig. */
export function sikkerhedsmail({ test, domaene, lead, frist }) {
  return saml({
    emne: sikkerhedsemne(test, domaene),
    forhaandsvisning: `Kunden venter svar senest kl. ${klokken(frist)}.`,
    blokke: [
      { type: "top", t: `Analysen af ${domaene} blev ikke færdig` },
      { type: "p", t: "Den gik i stå undervejs. Har du allerede fået en mail med analysen eller en fejl, kan du se bort fra denne." },
      { type: "p", t: `Ellers venter kunden svar senest kl. ${klokken(frist)}. Svar på denne mail for at skrive til kunden.` },
      ...leadblokke(lead, frist),
    ],
  });
}

/** Skal være helt ens hver gang, ellers sender Resend den mere end én gang om dagen. */
export function loftmail({ test }) {
  return saml({
    emne: `${test ? "[TEST] " : ""}Dagens grænse for analyser er nået`,
    forhaandsvisning: "Formularen siger nej til flere analyser lige nu.",
    blokke: [
      { type: "top", t: "Dagens grænse for analyser er nået" },
      { type: "p", t: `Der er bestilt så mange analyser, at formularen siger nej til flere for en tid. Besøgende bliver bedt om at skrive til ${INTERN} i stedet.` },
      { type: "p", t: "Se bestillingerne igennem i indbakken. Er det rigtige kunder, kan grænsen sættes op. Er det misbrug, har grænsen gjort sit arbejde." },
      { type: "smaat", t: "Du får højst denne mail én gang om dagen." },
    ],
  });
}
