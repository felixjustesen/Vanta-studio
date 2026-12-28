// Mailene. Indholdet skrives som en liste af blokke, så HTML- og tekstudgaven altid siger det samme.
import { LOESNINGER, OMRAADER } from "./fakta.js";
import { datoTekst, klokken } from "./tid.js";

export const INTERN = "kontakt@vantastudio.dk";
const SITE = "https://www.vantastudio.dk";
const VURDERING = { godt: "Godt", kan_forbedres: "Kan forbedres", mangler: "Mangler" };
const HJAELP = {
  soegning: { navn: "SEO", url: `${SITE}/ydelser/seo-aeo-geo`, tekst: "Vi retter teknikken og skriver de titler, beskrivelser og sider, der mangler." },
  ai: { navn: "SEO", url: `${SITE}/ydelser/seo-aeo-geo`, tekst: "Vi retter teknikken og skriver de titler, beskrivelser og sider, der mangler." },
  hjemmeside: { navn: "Hjemmesider", url: `${SITE}/ydelser/hjemmesider`, tekst: "Vi bygger skræddersyede hjemmesider, hvor det er nemt for kunden at tage kontakt." },
};
const forslag = (o) => o.omraade === "automatisering" && LOESNINGER[o.loesning];
const hjaelpTil = (o) => (forslag(o) ? { navn: forslag(o).navn, url: SITE + forslag(o).sti, tekst: "Vi bygger løsningen, så den passer til din måde at arbejde på." } : HJAELP[o.omraade]);

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---------- Blokke ----------
const SANS = "font-family:Arial,Helvetica,sans-serif;";
const SERIF = "font-family:Georgia,'Times New Roman',serif;font-weight:normal;";
const p = (indhold, stil = "") => `<p style="margin:0 0 14px;${SANS}font-size:16px;line-height:1.6;color:#111;${stil}">${indhold}</p>`;
const link = (url, tekst) => `<a href="${esc(url)}" style="color:#111;text-decoration:underline">${esc(tekst)}</a>`;

const BLOK = {
  h1: ({ t }) => [`<h1 style="margin:0 0 18px;${SERIF}font-size:30px;line-height:1.2;color:#111">${esc(t)}</h1>`, t],
  h2: ({ t }) => [`<h2 style="margin:34px 0 14px;padding-top:26px;border-top:1px solid #ddd;${SERIF}font-size:23px;line-height:1.25;color:#111">${esc(t)}</h2>`, `\n${t}\n${"-".repeat(Math.min(t.length, 60))}`],
  p: ({ t }) => [p(esc(t).replace(/\n/g, "<br>")), t],
  smaat: ({ t }) => [p(esc(t), "font-size:14px;color:#666;"), t],
  raad: ({ nr, overskrift, hvorfor, saadan, grundlag }) => [
    `<h3 style="margin:0 0 6px;${SANS}font-size:17px;line-height:1.4;font-weight:bold;color:#111">${nr}. ${esc(overskrift)}</h3>${p(esc(hvorfor), "margin-bottom:8px;")}${p(`<b>Sådan:</b> ${esc(saadan)}`, "margin-bottom:8px;")}<p style="margin:0 0 24px;padding-left:12px;border-left:2px solid #ccc;${SANS}font-size:14px;line-height:1.55;color:#555">${grundlag.map(esc).join("<br>")}</p>`,
    `${nr}. ${overskrift}\n${hvorfor}\nSådan: ${saadan}\n${grundlag.join("\n")}\n`],
  par: ({ navn, vaerdi, tekst }) => [
    p(`<b>${esc(navn)}:</b> ${esc(vaerdi)}${tekst ? `<br>${esc(tekst)}` : ""}`, "margin-bottom:12px;"),
    `${navn}: ${vaerdi}${tekst ? `\n${tekst}` : ""}`],
  punkter: ({ punkter }) => [
    `<ul style="margin:0 0 14px;padding:0 0 0 20px">${punkter.map(({ fed, t, url }) => `<li style="margin:0 0 9px;${SANS}font-size:16px;line-height:1.6;color:#111">${fed ? `${url ? link(url, fed) : `<b>${esc(fed)}</b>`}: ` : ""}${esc(t)}</li>`).join("")}</ul>`,
    punkter.map(({ fed, t, url }) => `* ${fed ? `${fed}: ` : ""}${t}${url ? ` ${url}` : ""}`).join("\n")],
  knapper: ({ knapper }) => [
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px"><tr>${knapper.map(({ t, url, let: lys }) => `<td style="padding:0 10px 0 0"><a href="${esc(url)}" style="display:inline-block;padding:12px 22px;border:1px solid #111;border-radius:999px;background:${lys ? "#fff" : "#111"};color:${lys ? "#111" : "#fff"};${SANS}font-size:15px;text-decoration:none">${esc(t)}</a></td>`).join("")}</tr></table>`,
    knapper.map(({ t, url }) => `${t}: ${url}`).join("\n")],
  linje: ({ foer, t, url, efter }) => [p(`${esc(foer)}${link(url, t)}${esc(efter)}`), `${foer}${t}${efter} ${url}`],
  bund: ({ t, url, linktekst }) => [
    `<p style="margin:34px 0 0;padding-top:20px;border-top:1px solid #ddd;${SANS}font-size:13px;line-height:1.6;color:#666">${esc(t)} ${link(url, linktekst)}.</p>`,
    `\n${t} ${linktekst}: ${url}`],
  skel: ({ t }) => [`<p style="margin:36px 0 24px;padding:10px 14px;background:#f0f0ee;${SANS}font-size:14px;color:#333">${esc(t)}</p>`, `\n==== ${t} ====\n`],
  test: ({ t }) => [`<p style="margin:0 0 24px;padding:12px 14px;border:1px solid #111;${SANS}font-size:14px;line-height:1.5;color:#111"><b>Testversion.</b> ${esc(t)}</p>`, `[Testversion. ${t}]`],
};

function saml({ emne, forhaandsvisning, blokke }) {
  const dele = blokke.filter(Boolean).map((b) => BLOK[b.type](b));
  const html = `<!doctype html><html lang="da"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(emne)}</title></head><body style="margin:0;padding:0;background:#f3f3f1"><div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(forhaandsvisning)}</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f3f3f1"><tr><td align="center" style="padding:24px 10px"><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#fff"><tr><td style="padding:18px 28px;background:#000;${SANS}font-size:12px;letter-spacing:3px;color:#fff">VANTA STUDIO</td></tr><tr><td style="padding:32px 28px 36px">${dele.map(([h]) => h).join("")}</td></tr></table></td></tr></table></body></html>`;
  return { subject: emne, html, text: dele.map(([, t]) => t).join("\n\n").replace(/\n{3,}/g, "\n\n").trim() };
}

// ---------- Mailen til kunden ----------
function kundeblokke({ analyse, fakta, laest, nu }) {
  const maalt = new Map(fakta.map((f) => [f.id, f.tekst]));
  const n = laest.sider.length;
  const { vigtigst, forside, omraader, soegninger, styrker } = analyse;
  const hjaelp = [...new Map(omraader.filter((o) => o.vurdering !== "godt").map((o) => [hjaelpTil(o).navn, hjaelpTil(o)])).values()];
  return [
    { type: "h1", t: `Din analyse af ${laest.domaene}` },
    { type: "p", t: "Hej" },
    { type: "p", t: analyse.indledning },
    { type: "smaat", t: `Vi læste ${n === 1 ? "forsiden" : `${n} sider`} den ${datoTekst(nu)} kl. ${klokken(nu)}. Under hvert råd kan du se, hvad vi bygger det på.` },
    { type: "h2", t: "Det ville vi rette først" },
    ...vigtigst.map((r, i) => ({ type: "raad", nr: i + 1, ...r, grundlag: [
      ...(r.citat ? [`Set på ${r.citat.sti === "/" ? "forsiden" : r.citat.sti}: "${r.citat.tekst}"`] : []),
      ...r.fakta.slice(0, r.citat ? 2 : 3).map((id) => `Målt: ${maalt.get(id)}`),
    ] })),
    ...(forside.titel || forside.beskrivelse ? [
      { type: "h2", t: "Forslag til forsiden i Google" },
      { type: "p", t: "Titel og beskrivelse er det, kunderne ser i søgeresultatet. Du kan bruge forslaget, som det er, eller rette det til." },
      forside.titel && { type: "par", navn: "Titel", vaerdi: forside.titel },
      forside.beskrivelse && { type: "par", navn: "Beskrivelse", vaerdi: forside.beskrivelse },
    ] : []),
    { type: "h2", t: "Overblik" },
    ...omraader.map((o) => ({ type: "par", navn: OMRAADER[o.omraade], vaerdi: forslag(o) ? `Vi foreslår ${forslag(o).forslag}` : VURDERING[o.vurdering], tekst: o.tekst })),
    ...(soegninger.nu.length || soegninger.forslag.length ? [
      { type: "h2", t: "Søgeord" },
      soegninger.nu.length && { type: "par", navn: "Det går siden efter i dag", vaerdi: soegninger.nu.join(", ") },
      soegninger.forslag.length && { type: "p", t: "Søgninger, som siderne ikke svarer tydeligt på endnu:" },
      soegninger.forslag.length && { type: "punkter", punkter: soegninger.forslag.map((f) => ({ fed: f.soegning, t: f.hvorfor })) },
      { type: "smaat", t: "Forslagene bygger på teksten på din side. Vi har ikke målt, hvor mange der søger på dem." },
    ] : []),
    ...(styrker.length ? [{ type: "h2", t: "Det virker allerede" }, { type: "punkter", punkter: styrker.map((s) => ({ t: s.tekst })) }] : []),
    { type: "h2", t: "Det kan vi hjælpe med" },
    hjaelp.length && { type: "punkter", punkter: hjaelp.map((h) => ({ fed: h.navn, url: h.url, t: h.tekst })) },
    { type: "linje", foer: "Du kan svare på denne mail, hvis du har spørgsmål, eller ", t: "booke en uforpligtende samtale", url: `${SITE}/kontakt`, efter: "." },
    { type: "p", t: "Venlig hilsen\nVanta Studio" },
    { type: "bund", t: "Du får denne mail, fordi din adresse blev skrevet i formularen på vantastudio.dk. Var det ikke dig, så svar på mailen, og vi sletter adressen. Analysen er lavet automatisk med AI ud fra målinger af siden, og den kan indeholde fejl. Læs vores", linktekst: "privatlivspolitik", url: `${SITE}/privacy-policy` },
  ];
}

export function kundemail({ test, lead, ...data }) {
  return saml({
    emne: `${test ? "[TEST] " : ""}Din analyse af ${data.laest.domaene}`,
    forhaandsvisning: "Det vigtigste at rette, forslag til søgeord og det, der allerede virker.",
    blokke: [test && { type: "test", t: `I den rigtige udgave bliver mailen sendt til ${lead.email}.` }, ...kundeblokke(data)],
  });
}

// ---------- Mailene til Vanta Studio ----------
const leadblokke = (lead, frist) => [
  { type: "par", navn: "Kundens mail", vaerdi: lead.email },
  { type: "par", navn: "Må få råd og tilbud bagefter", vaerdi: lead.opfoelgning ? `Ja, sagt ja den ${datoTekst(lead.bestilt)} kl. ${klokken(lead.bestilt)}` : "Nej" },
  lead.opfoelgning && { type: "smaat", t: `Teksten, kunden sagde ja til: "${lead.samtykketekst}"` },
  { type: "par", navn: "Bestilt", vaerdi: `${datoTekst(lead.bestilt)} kl. ${klokken(lead.bestilt)}. Kunden er lovet svar senest kl. ${klokken(frist)}.` },
];

export function godkendelsesmail({ test, lead, frist, sendes, links, hastighed, dollar, fjernet, rettet, ...data }) {
  const domaene = data.laest.domaene;
  return saml({
    emne: `${test ? "[TEST] " : ""}Analyse af ${domaene}, sendes kl. ${klokken(sendes)}`,
    forhaandsvisning: `Den bliver sendt kl. ${klokken(sendes)}, hvis du ikke gør noget.`,
    blokke: [
      { type: "h1", t: `Analysen af ${domaene} er klar` },
      { type: "p", t: `Den bliver sendt automatisk kl. ${klokken(sendes)}, hvis du ikke gør noget. Læs den nederst i mailen.` },
      { type: "knapper", knapper: [{ t: "Send nu", url: links.send }, { t: "Stop mailen", url: links.stop, let: true }] },
      test && { type: "test", t: `Kunden får ikke noget. Mailen bliver sendt til ${INTERN} i stedet for ${lead.email}.` },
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

export function fejlmail({ test, domaene, lead, frist, grund, fakta = [] }) {
  return saml({
    emne: `${test ? "[TEST] " : ""}Analysen af ${domaene} kunne ikke laves`,
    forhaandsvisning: grund,
    blokke: [
      { type: "h1", t: `Analysen af ${domaene} kunne ikke laves` },
      { type: "p", t: grund },
      { type: "p", t: `Kunden har ikke fået noget og venter svar senest kl. ${klokken(frist)}. Svar på denne mail for at skrive til kunden.` },
      ...leadblokke(lead, frist),
      fakta.length && { type: "h2", t: "Det nåede vi at måle" },
      fakta.length && { type: "punkter", punkter: fakta.map((f) => ({ t: f.tekst })) },
    ],
  });
}

/** Lægges i kø, før analysen begynder, og annulleres, når den er færdig. */
export function sikkerhedsmail({ test, domaene, lead, frist }) {
  return saml({
    emne: `${test ? "[TEST] " : ""}Analysen af ${domaene} blev ikke færdig`,
    forhaandsvisning: `Kunden venter svar senest kl. ${klokken(frist)}.`,
    blokke: [
      { type: "h1", t: `Analysen af ${domaene} blev ikke færdig` },
      { type: "p", t: "Den gik i stå undervejs. Har du allerede fået en mail med analysen eller en fejl, kan du se bort fra denne." },
      { type: "p", t: `Ellers venter kunden svar senest kl. ${klokken(frist)}. Svar på denne mail for at skrive til kunden.` },
      ...leadblokke(lead, frist),
    ],
  });
}
