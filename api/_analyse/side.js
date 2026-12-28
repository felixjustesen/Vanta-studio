// Trækker det ud af én HTML-side, som analysen skal bruge. Ingen vurderinger her.
import * as cheerio from "cheerio";

const BLOK = new Set("address article aside blockquote br button dd details div dl dt figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr label li main nav ol option p section summary table td th tr ul".split(" "));
const UDEN_TEKST = new Set("script style noscript template svg iframe canvas video audio object select".split(" "));

// Tjenester, der kan ses i sidens kode. Navnet bliver vist i mailen.
const BOOKING = [
  ["Planway", /planway\.com/i], ["Onlinebooq", /onlinebooq\.dk/i], ["Bestilling.nu", /bestilling\.nu/i],
  ["EasyPractice", /easypractice\.net/i], ["EZme", /ezme\.io/i], ["DinnerBooking", /dinnerbooking\.com/i],
  ["easyTable", /easytable(booking)?\.com/i], ["resOS", /resos\.com/i], ["Calendly", /calendly\.com/i],
  ["Cal.com", /\/\/(app\.)?cal\.com\//i], ["SimplyBook", /simplybook\.(me|it)/i], ["Fresha", /fresha\.com/i],
  ["Treatwell", /treatwell\.(dk|com)/i], ["Booksy", /booksy\.com/i], ["Setmore", /setmore\.com/i],
  ["Acuity", /acuityscheduling\.com/i], ["Gecko Booking", /geckobooking\.dk/i], ["Terapeut Booking", /terapeutbooking\.dk/i],
  ["Microsoft Bookings", /outlook\.office(365)?\.com\/(owa\/calendar|book)|bookings\.cloud\.microsoft/i],
  ["HubSpot Meetings", /\/\/meetings(-eu1)?\.hubspot\.com/i],
];
const CHAT = [
  ["Intercom", /widget\.intercom\.io|intercomcdn\.com/i], ["Crisp", /client\.crisp\.chat/i], ["Tawk.to", /embed\.tawk\.to/i],
  ["Tidio", /code\.tidio\.co/i], ["Zendesk", /static\.zdassets\.com/i], ["LiveChat", /cdn\.livechatinc\.com/i],
  ["Smartsupp", /smartsuppchat\.com/i], ["Weply", /weply\.chat/i], ["Trengo", /widget\.trengo\.eu/i],
  ["Kindly", /kindlycdn\.com/i], ["Dixa", /messenger\.dixa\.io/i], ["Chatbase", /chatbase\.co/i],
  ["Messenger", /xfbml\.customerchat|fb-customerchat/i],
];
const FORMULARTJENESTE = /hsforms\.(net|com)|typeform\.com|jotform\.com|docs\.google\.com\/forms|forms\.(office|cloud\.microsoft)|tally\.so/i;
const PLATFORM = [
  ["WordPress", /\/wp-(content|includes)\//i], ["Shopify", /cdn\.shopify\.com/i], ["Wix", /static\.(wixstatic|parastorage)\.com/i],
  ["Squarespace", /static1\.squarespace\.com|assets\.squarespace\.com/i], ["Webflow", /data-wf-(page|site)=/i],
  ["Framer", /framerusercontent\.com/i], ["DanDomain", /dandomain|hstatic\.dk/i], ["Umbraco", /umbraco/i],
];

const rens = (s, max = 400) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
// Danske priser: 399 kr., 1.295,00 kr., 399,- og kr. 399. En tom kurv på 0,00 kr. er ikke en pris
const PRIS = /(?<![\d.,])(?:\d{1,3}(?:[.\s]\d{3})+|\d+)(?:,\d{2})?(?:\s?(?:kr|dkk|kroner)\b|\s?,-(?!\d))|\b(?:kr\.?|dkk)\s?\d[\d.,]*/gi;
/** Alle priser i en tekst, for eksempel "1.295,00 kr." */
export const priserI = (tekst) => (tekst.match(PRIS) || []).filter((m) => /[1-9]/.test(m));
// "Skal vi se på din opgave?" er en opfordring og ikke et spørgsmål, en kunde stiller
const OPFORDRING = /^(skal|skulle|må|kan|lad) vi\b|^(vil|har|er|mangler|leder|søger|ønsker|trænger|drømmer|går|kender|savner|overvejer|står) (du|din|dit|dine|i)\b|^(klar|brug|lyst|nysgerrig|interesseret)\b/i;
const laesbar = (sti) => { try { return decodeURI(sti); } catch { return sti; } };
const fundne = (liste, tekst) => liste.filter(([, moenster]) => moenster.test(tekst)).map(([navn]) => navn);

/** Tekst, der kun bliver vist på nogle skærme. Kender Elementor, Bootstrap og Tailwind. */
function kunPaa(klasser) {
  const har = (m) => m.test(klasser);
  let [mobil, tablet, computer] = [!har(/elementor-hidden-(phone|mobile)\b/), !har(/elementor-hidden-tablet\b/), !har(/elementor-hidden-desktop\b/)];
  if (har(/(^|\s)(d-none|hidden)(\s|$)/)) {
    const fra = /(?:^|\s)(?:d-(sm|md|lg|xl)-|(sm|md|lg|xl):)(?:block|flex|grid|inline)/.exec(klasser);
    if (fra) { mobil = false; if (/lg|xl/.test(fra[1] || fra[2])) tablet = false; }
  } else {
    const til = /(?:^|\s)(?:d-(sm|md|lg|xl)-none|(sm|md|lg|xl):hidden)(?:\s|$)/.exec(klasser);
    if (til) { computer = false; if (/sm|md/.test(til[1] || til[2])) tablet = false; }
  }
  if (mobil && tablet && computer) return "";
  const vist = [mobil && "mobil", tablet && "tablet", computer && "computer"].filter(Boolean);
  return vist.length ? `kun på ${vist.join(" og ")}` : "skjult";
}

function tekstAf(rod, spring) {
  const ud = [];
  const stak = [rod];
  while (stak.length) {
    const k = stak.pop();
    if (typeof k === "string") { ud.push(k); continue; }
    if (k.type === "text") { ud.push(k.data); continue; }
    if (k.type !== "tag" && k.type !== "root") continue;
    if (UDEN_TEKST.has(k.name) || spring?.has(k.name)) continue;
    if (k.attribs && ("hidden" in k.attribs || /display:\s*none/i.test(k.attribs.style || ""))) continue;
    const kun = k !== rod && k.attribs?.class ? kunPaa(k.attribs.class) : "";
    if (kun === "skjult") continue;
    if (kun) { ud.push(`\n[${kun}]\n`); stak.push("\n[slut]\n"); }
    if (BLOK.has(k.name)) { ud.push("\n"); stak.push("\n"); }
    // To links lige efter hinanden er to ord, også når der ikke er mellemrum i koden
    else if (k.name === "a" || k.name === "button") { if (k.prev?.type === "tag") ud.push(" "); if (k.next?.type === "tag") stak.push(" "); }
    for (let i = k.children.length - 1; i >= 0; i--) stak.push(k.children[i]);
  }
  return ud.join("").replace(/[^\S\n]+/g, " ").replace(/ ?\n[ \n]*/g, "\n").trim();
}

export const antalOrd = (tekst) => (tekst.match(/[\p{L}\p{N}][\p{L}\p{N}'’.-]*/gu) || []).length;

/** Menukort og prislister, der ligger som billede eller fil i stedet for tekst */
function menufiler($, links, base) {
  const billeder = $("img").toArray().filter((el) => !$(el).closest("nav, header, footer").length).map((el) => el.attribs.src || el.attribs["data-src"] || "");
  const navne = [...links.filter((l) => !l.iMenu).map((l) => l.url.href), ...billeder].map((a) => {
    try { return decodeURIComponent(new URL(a, base).pathname.split("/").pop()); } catch { return ""; }
  });
  return [...new Set(navne)].filter((n) => /\.(pdf|docx?|jpe?g|png|webp)$/i.test(n) && /menu|prisliste|vinkort/i.test(n) && !/ikon|icon|burger|toggle|logo|knap|btn|baggrund|background/i.test(n));
}

const VIRKSOMHED = /^(Organization|Corporation|ProfessionalService|Restaurant|Hotel|Dentist|Physician|Electrician|Plumber|HousePainter|RoofingContractor|Locksmith|Attorney|Notary|AutoRepair|DaySpa|BarberShop|CafeOrCoffeeShop|Bakery|Florist)$|(Business|Store|Shop|Salon|Organization|Clinic|Contractor|Agency|Service)$/;

function strukturerede($) {
  const typer = new Set();
  let virksomhed = false;
  let fejl = 0;
  const gennemgaa = (o, dybde) => {
    if (!o || typeof o !== "object" || dybde > 8) return;
    if (Array.isArray(o)) { for (const x of o.slice(0, 200)) gennemgaa(x, dybde + 1); return; }
    for (const t of [o["@type"]].flat()) {
      if (typeof t !== "string") continue;
      const navn = t.replace(/^https?:\/\/schema\.org\//, "").slice(0, 60);
      typer.add(navn);
      if (navn !== "Service" && VIRKSOMHED.test(navn)) virksomhed = true;
    }
    for (const v of Object.values(o)) gennemgaa(v, dybde + 1);
  };
  $('script[type="application/ld+json" i]').each((_, el) => {
    const raa = $(el).text().trim();
    if (!raa) return;
    try { gennemgaa(JSON.parse(raa), 0); } catch { fejl++; }
  });
  $('[itemtype*="schema.org/"]').each((_, el) => {
    const navn = String($(el).attr("itemtype")).split("/").pop().slice(0, 60);
    typer.add(navn);
    if (navn !== "Service" && VIRKSOMHED.test(navn)) virksomhed = true;
  });
  return { typer: [...typer], virksomhed, fejl };
}

/** Læser en hentet side. `svar` er det, hent() returnerer. */
export function laesSide(svar) {
  const type = String(svar.headers["content-type"] || "");
  const tegnsaet = /charset=["']?([\w-]+)/i.exec(type)?.[1];
  const $ = cheerio.loadBuffer(svar.krop, { baseURI: svar.url, encoding: { transportLayerEncodingLabel: tegnsaet } });
  const html = $.html();
  const url = new URL(svar.url);
  const meta = (navn) => rens($(`meta[name="${navn}" i]`).first().attr("content"), 600);

  const krop = $("body")[0] || $.root()[0];
  const helTekst = tekstAf(krop);
  const ramme = new Set(["nav", "header", "footer", "aside"]);
  const hoved = $("main, [role=main]").first()[0];
  let tekst = tekstAf(hoved || krop, ramme);
  if (antalOrd(tekst) < 40) tekst = helTekst;

  const overskrift = (vaelger) => $(vaelger).toArray().map((el) => rens(tekstAf(el), 160)).filter(Boolean);
  let base = url;
  try { base = new URL($("base[href]").first().attr("href") || "", url); } catch { /* ugyldig base: brug sidens egen adresse */ }
  const links = [];
  $("a[href]").each((_, el) => {
    let maal;
    try { maal = new URL($(el).attr("href"), base); } catch { return; }
    links.push({ url: maal, tekst: rens(tekstAf(el), 80), iMenu: $(el).closest("nav, header, [role=navigation]").length > 0 });
  });

  const billeder = $("img").toArray().filter((el) => {
    const a = el.attribs;
    return !(a.width === "1" || a.height === "1" || a.role === "presentation" || a["aria-hidden"] === "true");
  });
  const formularer = $("form").toArray().map((el) => {
    const felter = $(el).find("input, textarea, select").toArray()
      .filter((f) => !/^(hidden|submit|button|image|reset)$/i.test(f.attribs.type || "") && f.attribs["aria-hidden"] !== "true" && f.attribs.tabindex !== "-1");
    const soegning = $(el).is('[role=search]') || felter.some((f) => f.attribs.type === "search" || /^(s|q|query|search)$/i.test(f.attribs.name || ""));
    const login = felter.some((f) => f.attribs.type === "password");
    const mail = felter.some((f) => /mail/i.test(`${f.attribs.type} ${f.attribs.name} ${f.attribs.id}`));
    const brugbar = !soegning && !login;
    return {
      felter: felter.length,
      kontakt: brugbar && (felter.some((f) => f.name === "textarea") || (mail && felter.length > 2)),
      nyhedsbrev: brugbar && mail && felter.length <= 2 && !felter.some((f) => f.name === "textarea"),
    };
  });

  const aar = [...helTekst.matchAll(/(?:©|copyright)[^\d\n]{0,30}(\d{4})(?:\s*[-–]\s*(\d{4}))?/gi)].map((m) => Number(m[2] || m[1])).filter((a) => a > 1990 && a < 2100);
  const generator = meta("generator");

  return {
    url: svar.url,
    sti: laesbar(url.pathname + url.search).slice(0, 120),
    status: svar.status,
    afkortet: svar.afkortet,
    titel: rens($("head title").first().text() || $("title").first().text(), 300),
    beskrivelse: meta("description"),
    h1: overskrift("h1").slice(0, 10),
    overskrifter: overskrift("h2, h3").slice(0, 30),
    spoergsmaal: overskrift("h2, h3, h4, summary, dt").filter((t) => t.endsWith("?") && !OPFORDRING.test(t)),
    canonical: rens($('link[rel="canonical" i]').first().attr("href")),
    noindex: /\b(noindex|none)\b/i.test(`${meta("robots")} ${meta("googlebot")} ${svar.headers["x-robots-tag"] || ""}`),
    sprog: rens($("html").attr("lang"), 20).toLowerCase(),
    viewport: Boolean(meta("viewport")),
    billeder: billeder.length,
    billederUdenAlt: billeder.filter((el) => el.attribs.alt === undefined).length,
    billederMedAlt: billeder.filter((el) => (el.attribs.alt || "").trim()).length,
    strukturerede: strukturerede($),
    tekst,
    ord: antalOrd(tekst),
    links,
    telefonLink: $('a[href^="tel:" i]').length > 0,
    telefonTekst: /(?:tlf|telefon|ring|mobil|phone|\+45)[^\d\n]{0,14}(?:\+45\s?)?\d{2}[\s.]?\d{2}[\s.]?\d{2}[\s.]?\d{2}(?!\d)/i.test(helTekst),
    mailLink: $('a[href^="mailto:" i], a[href*="/cdn-cgi/l/email-protection"], .__cf_email__').length > 0,
    kontaktformular: formularer.filter((f) => f.kontakt).map((f) => f.felter),
    nyhedsbrev: formularer.some((f) => f.nyhedsbrev),
    formulartjeneste: FORMULARTJENESTE.test(html),
    booking: fundne(BOOKING, html),
    bookingLink: links.find((l) => /^(book|bestil|reserv[eé]r)\b.{0,24}$/i.test(l.tekst) && /\b(tid|bord|online|nu|time|konsultation|behandling|m[øo]de)\b/i.test(l.tekst))?.tekst || "",
    chat: fundne(CHAT, html),
    platform: [...new Set([...fundne(PLATFORM, html), ...(/^(wordpress|joomla|drupal|typo3|wix|webflow|umbraco)/i.exec(generator) ? [generator.split(/[\s.,(]/)[0]] : [])])],
    priser: priserI(tekst).length > 0,
    filer: menufiler($, links, base),
    anmeldelser: /trustpilot\.com|anmeld-haandvaerker\.dk/i.test(html),
    aar: aar.length ? Math.max(...aar) : null,
  };
}
