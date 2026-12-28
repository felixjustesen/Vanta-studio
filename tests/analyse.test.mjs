import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import Anthropic from '@anthropic-ai/sdk';
import { lavAnalyseHandler, SAMTYKKE } from '../api/analyse.js';
import { lavStyrHandler } from '../api/analyse-styr.js';
import { laesHjemmeside } from '../api/_analyse/crawl.js';
import { Afvist, normaliserDomaene, visDomaene } from '../api/_analyse/domaene.js';
import { lavOpgave } from '../api/_analyse/ai.js';
import { byggFakta, LOESNINGER } from '../api/_analyse/fakta.js';
import { erOffentligIp, hent, HentFejl } from '../api/_analyse/hent.js';
import { erRobot } from '../api/_analyse/robot.js';
import { kontroller, rens } from '../api/_analyse/kontrol.js';
import { erTilladt, laesRobots } from '../api/_analyse/robots.js';
import { laesSide } from '../api/_analyse/side.js';
import { fristTekst, klokken, MINUT, vaelgFrist } from '../api/_analyse/tid.js';

const NU = Date.UTC(2026, 11, 28, 13, 45, 20); // kl. 14:45:20 i Danmark
const KUNDE = 'kunde@example.com';
const INTERN = 'kontakt@vantastudio.dk';

// ---------- Efterligninger: en lille hjemmeside, Resend og Claude ----------
const ORD = 'Vi klipper herrer og damer i Odense og har plads til alle slags hår. '.repeat(14);
const html = (titel, krop, hoved = '') => `<!doctype html><html lang="da"><head><title>${titel}</title><meta name="viewport" content="width=device-width">${hoved}</head><body><nav><a href="/">Hjem</a><a href="/priser">Priser</a><a href="/kontakt">Kontakt</a><a href="/login">Log ind</a><a href="/en/prices">English</a><a href="/privatlivspolitik">Privatliv</a><a href="/menu.pdf">Menu</a></nav><main>${krop}</main><footer>© 2021 Salon Saks. Ring på 66 12 34 56</footer></body></html>`;
const SIDER = {
  '/': html('Forside', `<h1>Frisør i Odense</h1><p>${ORD}</p><img src="a.jpg"><img src="b.jpg"><img src="c.jpg">`),
  '/priser': html('Priser', `<h1>Priser</h1><h2>Hvad koster en klipning?</h2><p>Klipning fra 349 kr. ${ORD}</p>`, '<meta name="description" content="Se priserne hos Salon Saks">'),
  '/kontakt': html('Kontakt', '<h1>Kontakt</h1><form><input name="navn"><input type="email" name="email"><textarea name="besked"></textarea></form>'),
  '/privatlivspolitik': html('Privatliv', `<h1>Privatliv</h1><p>${ORD}</p>`),
  '/en/prices': html('Prices', '<h1>Prices</h1>'),
};
function falskHent(sider = SIDER, { vaert = 'salonsaks.dk', robots } = {}) {
  const kald = [];
  const f = async (adresse) => {
    const u = new URL(adresse);
    kald.push(u.href);
    if (u.hostname.replace(/^www\./, '') !== vaert) throw Object.assign(new Error('x'), { code: 'ENOTFOUND' });
    const svar = (status, krop, type) => ({ status, headers: { 'content-type': type }, krop: Buffer.from(krop), url: `https://${vaert}${u.pathname}`, kaede: [], ms: 5, afkortet: false });
    if (u.pathname === '/robots.txt' && robots) return svar(200, robots, 'text/plain');
    return sider[u.pathname] ? svar(200, sider[u.pathname], 'text/html; charset=utf-8') : svar(404, 'nej', 'text/plain');
  };
  return Object.assign(f, { kald });
}
function falskResend(eget = () => null, liste = () => []) {
  const kald = [];
  const opslag = [];
  const fetchImpl = async (url, init = {}) => {
    assert.ok(String(url).startsWith('https://api.resend.com/'), `uventet kald: ${url}`);
    if (init.method === 'GET') { // listen over de seneste mails, som lofterne bygger på
      opslag.push(String(url).slice(22));
      const svar = liste(new URL(url).searchParams.get('after'));
      return Array.isArray(svar) ? Response.json({ object: 'list', has_more: false, data: svar }) : svar;
    }
    kald.push({ metode: init.method, sti: String(url).slice(22), body: init.body ? JSON.parse(init.body) : null, headers: init.headers });
    return eget(kald.at(-1), kald) || Response.json({ id: `00000000-0000-4000-8000-${String(kald.length).padStart(12, '0')}` });
  };
  return { kald, opslag, fetchImpl };
}
/** En bestilling, som den står på Resends liste: sikkerhedsmailen, der blev lagt i kø */
const bestilt = (email, minutterSiden = 60, emne = '[TEST] Analysen af firma.dk blev ikke færdig') => ({ id: `m-${email}-${minutterSiden}`, to: [INTERN], reply_to: [email], subject: emne, created_at: new Date(NU - minutterSiden * MINUT).toISOString().replace('T', ' ').replace('Z', '000+00'), last_event: 'canceled' });
const GODT_SVAR = {
  indledning: 'Salon Saks er en frisør i Odense. Det vigtigste er at give forsiden en rigtig titel.',
  vigtigst: [
    { overskrift: 'Giv forsiden en rigtig titel', hvorfor: 'Titlen er det første, kunden ser i Google.', saadan: 'Skriv ydelse, by og navn i titlen på forsiden.', fakta: ['F4'], citat: { sti: '', tekst: '' } },
    { overskrift: 'Skriv beskrivelser til siderne', hvorfor: 'Ellers vælger Google selv en tekst.', saadan: 'Skriv to sætninger til hver side.', fakta: ['F6'], citat: { sti: '', tekst: '' } },
  ],
  forside: { titel: 'Frisør i Odense til herrer og damer | Salon Saks', beskrivelse: '' },
  omraader: [
    { omraade: 'soegning', vurdering: 'kan_forbedres', tekst: 'Titler og beskrivelser trænger til arbejde.', fakta: ['F4'], citat: { sti: '', tekst: '' } },
    { omraade: 'ai', vurdering: 'mangler', tekst: 'Vi fandt ikke strukturerede data.', fakta: ['F1'], citat: { sti: '', tekst: '' } },
    { omraade: 'hjemmeside', vurdering: 'godt', tekst: 'Kunden kan tage kontakt fra alle sider.', fakta: ['F2'], citat: { sti: '', tekst: '' } },
  ],
  automatisering: { loesning: 'online booking', tekst: 'Online booking ville spare dig for opkald.' },
  soegninger: { nu: ['frisør i Odense'], forslag: [{ soegning: 'herreklip odense', hvorfor: 'Siden nævner herrer, men har ikke et afsnit om herreklip.' }] },
  styrker: [{ tekst: 'Priserne står tydeligt på deres egen side.', fakta: ['F1'], citat: { sti: '', tekst: '' } }],
};
function falskClaude({ svar = GODT_SVAR, stop = 'end_turn', status = 200, fejl, rettelser = [] } = {}) {
  const kald = [];
  const linje = (type, d) => `event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`;
  const klient = new Anthropic({ apiKey: 'falsk', maxRetries: 0, fetch: async (url, init) => {
    kald.push({ headers: new Headers(init.headers), raa: init.body, body: JSON.parse(init.body) });
    const korrektur = kald.at(-1).body.system.startsWith('Du læser korrektur');
    if (status !== 200 || (korrektur && !rettelser)) return Response.json({ type: 'error', error: fejl || { type: 'api_error', message: 'nede' } }, { status: status === 200 ? 500 : status });
    const tekst = korrektur ? JSON.stringify({ rettelser }) : typeof svar === 'string' ? svar : JSON.stringify(svar);
    const forbrug = korrektur ? [2500, 500] : [10000, 3000];
    return new Response(linje('message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-6', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: forbrug[0], output_tokens: 1 } } })
      + (tekst ? linje('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }) + linje('content_block_delta', { index: 0, delta: { type: 'text_delta', text: tekst } }) + linje('content_block_stop', { index: 0 }) : '')
      + linje('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: forbrug[1] } }) + linje('message_stop', {}), { headers: { 'content-type': 'text/event-stream' } });
  } });
  return { klient, kald };
}

function opret({ env = {}, resend = falskResend(), claude = falskClaude(), hentImpl = falskHent(), ...andet } = {}) {
  const job = [];
  const logs = [];
  const noter = [];
  const handler = lavAnalyseHandler({
    env: { RESEND_API_KEY: 're_test', ANTHROPIC_API_KEY: 'sk-test', VERCEL: '1', VERCEL_ENV: 'preview', ...env },
    now: () => NU, waitUntil: (p) => job.push(p), fetchImpl: resend.fetchImpl, klient: claude.klient, hent: hentImpl,
    slaaOp: async () => ({ address: '93.184.216.34' }), botId: async () => ({ isBot: false }), vent: async () => {}, log: (...a) => logs.push(a.join(' ')), noter: (t) => noter.push(t), ...andet,
  });
  const kald = async (body = {}, patch = {}) => {
    const vaert = 'vanta-studio-git-analyse-test-felixs-projects-44bd69d7.vercel.app';
    const res = { kode: 0, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; return this; }, status(k) { this.kode = k; return this; }, json(b) { this.body = b; return this; }, send(b) { this.body = b; return this; } };
    await handler({ method: 'POST', headers: { host: vaert, origin: `https://${vaert}`, 'sec-fetch-site': 'same-origin', ...patch.headers }, socket: { remoteAddress: '192.0.2.1' }, body: { domaene: 'salonsaks.dk', email: KUNDE, ...body }, ...Object.fromEntries(Object.entries(patch).filter(([k]) => k !== 'headers')) }, res);
    return res;
  };
  return { kald, job, logs, noter, resend, claude, faerdig: () => Promise.all(job) };
}

// ---------- Domæner og adresser ----------
test('domæner bliver renset, og alt andet end offentlige domæner bliver afvist', () => {
  for (const [ind, ud] of [['firma.dk', 'firma.dk'], [' HTTPS://www.Firma.dk/om-os?x=1#top ', 'www.firma.dk'], ['firma.dk.', 'firma.dk'], ['http://firma.dk:80/', 'firma.dk'], ['blåbærgrød.dk', 'xn--blbrgrd-fxak7p.dk'], ['shop.firma.co.uk', 'shop.firma.co.uk']]) assert.equal(normaliserDomaene(ind), ud);
  assert.equal(visDomaene('www.xn--blbrgrd-fxak7p.dk'), 'blåbærgrød.dk');
  for (const ind of ['', 'firma', 'localhost', 'server.local', 'db.internal', '127.0.0.1', '0x7f.1', '2130706433', '[::1]', 'http://[::1]/', 'firma.dk:8080', 'ftp://firma.dk', 'javascript:alert(1)', 'info@firma.dk', 'https://a:b@firma.dk', 'facebook.com/firma', 'www.instagram.com/x', 'a'.repeat(400) + '.dk', '-x.dk', 'x..dk', null, {}, 'firma.123']) {
    assert.throws(() => normaliserDomaene(ind), Afvist, String(ind));
  }
});

test('kun offentlige IP-adresser må hentes', () => {
  for (const ip of ['8.8.8.8', '76.76.21.21', '2606:4700::1111', '2a00:1450:400f::1']) assert.equal(erOffentligIp(ip), true, ip);
  for (const ip of ['0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.168.1.1', '198.18.0.1', '224.0.0.1', '255.255.255.255', '::', '::1', '::ffff:10.0.0.1', '::ffff:7f00:1', '64:ff9b::7f00:1', 'fc00::1', 'fd12::1', 'fe80::1', 'ff02::1', '2001:db8::1', '2002:7f00:1::', 'firma.dk', '']) assert.equal(erOffentligIp(ip), false, ip);
});

test('et domæne, der peger på en intern adresse, bliver ikke hentet', async () => {
  let spurgt = 0;
  const opslag = (vaert, valg, svar) => { spurgt++; svar(null, [{ address: '169.254.169.254', family: 4 }, { address: '::1', family: 6 }]); };
  await assert.rejects(hent('http://ond.firma.dk/', { opslag }), (e) => e instanceof HentFejl && e.code === 'ELUKKET');
  assert.equal(spurgt, 1);
  for (const adresse of ['http://127.0.0.1/', 'http://169.254.169.254/latest/meta-data', 'http://localhost/', 'https://firma.dk:8443/', 'file:///etc/passwd', 'https://a:b@firma.dk/']) {
    await assert.rejects(hent(adresse, { opslag }), (e) => e.code === 'ELUKKET', adresse);
  }
  assert.equal(spurgt, 1);
});

// ---------- robots.txt og valg af sider ----------
test('robots.txt følger den mest præcise gruppe og den længste regel', () => {
  const r = laesRobots('User-agent: *\nDisallow: /privat\nAllow: /privat/aaben\nDisallow: /*.pdf$\n\nUser-agent: GPTBot\nUser-agent: CCBot\nDisallow: /\n\nSitemap: https://x.dk/s.xml');
  assert.deepEqual([erTilladt(r, 'Googlebot', '/'), erTilladt(r, 'Googlebot', '/privat/x'), erTilladt(r, 'Googlebot', '/privat/aaben/1'), erTilladt(r, 'Googlebot', '/a/b.pdf'), erTilladt(r, 'Googlebot', '/a/b.pdf?x'), erTilladt(r, 'GPTBot', '/'), erTilladt(r, 'ccbot', '/x'), erTilladt(r, 'OAI-SearchBot', '/')], [true, false, true, false, true, false, false, true]);
  assert.deepEqual(r.sitemaps, ['https://x.dk/s.xml']);
  assert.equal(erTilladt(laesRobots('User-agent: *\nDisallow:'), 'Googlebot'), true);
});

test('læser de vigtige sider og springer login, filer og andre sprog over', async () => {
  const h = falskHent(SIDER, { robots: 'User-agent: *\nDisallow: /priser' });
  const uden = await laesHjemmeside('salonsaks.dk', { hent: falskHent() });
  assert.deepEqual(uden.sider.map((s) => s.sti), ['/', '/priser', '/kontakt', '/privatlivspolitik']);
  const med = await laesHjemmeside('salonsaks.dk', { hent: h });
  assert.ok(!med.sider.some((s) => s.sti === '/priser'));
  assert.ok(!h.kald.some((u) => /login|\/en\/|\.pdf/.test(u)));
});

test('siger nej til sider, der ikke giver nok at bygge på', async () => {
  const tom = await laesHjemmeside('salonsaks.dk', { hent: falskHent({ '/': '<html><head><title>App</title></head><body><div id="root"></div></body></html>' }) });
  assert.equal(tom.ok, false); assert.match(tom.grund, /JavaScript/);
  const vaek = await laesHjemmeside('findesikke.dk', { hent: falskHent() });
  assert.equal(vaek.ok, false); assert.match(vaek.grund, /findes ikke/);
});

test('læser også gamle danske tegnsæt rigtigt', () => {
  const side = laesSide({ status: 200, url: 'https://x.dk/', headers: { 'content-type': 'text/html; charset=iso-8859-1' }, krop: Buffer.from('<title>Rødgrød på Ærø</title><h1>Smørrebrød</h1>', 'latin1') });
  assert.equal(side.titel, 'Rødgrød på Ærø'); assert.deepEqual(side.h1, ['Smørrebrød']);
});

// ---------- Målinger ----------
async function grundlag(sider = SIDER, valg) {
  const laest = await laesHjemmeside('salonsaks.dk', { hent: falskHent(sider, valg) });
  return { laest, fakta: byggFakta({ laest, hastighed: { maalt: true, score: 41, lcp: 5230 }, nu: NU }), nu: NU };
}

test('målingerne passer med siden', async () => {
  const { fakta } = await grundlag();
  const har = (moenster, status) => assert.ok(fakta.some((f) => moenster.test(f.tekst) && f.status === status), `${moenster} ${status}\n${fakta.map((f) => `${f.id} ${f.status} ${f.tekst}`).join('\n')}`);
  har(/^Forsidens titel er "Forside" \(7 tegn\)/, 'problem');
  har(/^3 af 4 sider mangler en beskrivelse, .*\(\/, \/kontakt, \/privatlivspolitik\)/, 'problem');
  har(/^3 af 3 billeder mangler en billedtekst/, 'problem');
  har(/^Google giver mobiludgaven 41 ud af 100 for hastighed.* 5,2 sekunder/, 'problem');
  har(/^Vi fandt ingen strukturerede data/, 'problem');
  har(/^Telefonnummeret står på siden, men er ikke lavet som et link/, 'problem');
  har(/^Der er en kontaktformular med 3 felter på \/kontakt/, 'info');
  har(/^Der står priser på 1 af 4 sider \(\/priser\)/, 'info');
  har(/^Der står stadig 2021 ved copyright/, 'problem');
  har(/^Vi fandt ingen online booking/, 'info');
  assert.deepEqual(fakta.map((f) => f.id), fakta.map((_, i) => `F${i + 1}`));
});

test('robots.txt: søgerobotter er et problem, træning er et valg', async () => {
  const soeg = (await grundlag(SIDER, { robots: 'User-agent: OAI-SearchBot\nDisallow: /' })).fakta;
  assert.ok(soeg.some((f) => f.status === 'problem' && /OAI-SearchBot \(ChatGPT\)/.test(f.tekst)));
  const traening = (await grundlag(SIDER, { robots: 'User-agent: GPTBot\nDisallow: /' })).fakta;
  assert.ok(traening.some((f) => f.status === 'info' && /GPTBot bruger teksten til træning/.test(f.tekst)));
  assert.ok(!traening.some((f) => f.status === 'problem' && /GPTBot/.test(f.tekst)));
  const alt = (await grundlag(SIDER, { robots: 'User-agent: *\nDisallow: /' })).fakta;
  assert.ok(alt.some((f) => f.status === 'problem' && /holde sig væk fra hele siden/.test(f.tekst)));
});

// ---------- Kontrollen af Claudes svar ----------
test('kontrollen lader et dækket svar passere og fjerner det udokumenterede', async () => {
  const data = await grundlag();
  const id = (m) => data.fakta.find((f) => m.test(f.tekst)).id;
  const titel = id(/^Forsidens titel/); const beskrivelser = id(/mangler en beskrivelse/);
  const raad = (p) => ({ overskrift: 'Ret titlen', hvorfor: 'Den er det første, kunden ser.', saadan: 'Skriv ydelse og by.', fakta: [titel], ...p });
  const proev = (p) => kontroller({ ...data, analyse: { ...structuredClone(GODT_SVAR), ...p } });

  const god = proev({ vigtigst: [raad(), raad({ hvorfor: 'Det gælder 3 af 4 sider.', fakta: [beskrivelser] })] });
  assert.equal(god.ok, true); assert.equal(god.analyse.vigtigst.length, 2);

  for (const [p, grund] of [
    [{ fakta: ['F99'] }, /henviser ikke/], [{ fakta: [] }, /henviser ikke/],
    [{ hvorfor: 'Det gælder 2 af 4 sider.', fakta: [beskrivelser] }, /tallet 2/],
    [{ hvorfor: 'To af siderne mangler det.', fakta: [titel] }, /antallet/],
    [{ hvorfor: 'Det giver 30 % flere besøg.' }, /tallet 30/],
    [{ hvorfor: 'Frisøren har 4812 kunder.' }, /tallet 4812/],
    [{ saadan: 'Klik på https://ond.example/login.' }, /adresse/], [{ saadan: 'Log ind på ond-side.com.' }, /adresse/], [{ saadan: 'Skriv til chef@ond.dk.' }, /adresse/],
    [{ hvorfor: 'Så er du garanteret en førsteplads.' }, /lover/], [{ saadan: '' }, /tom/], [{ saadan: 'x '.repeat(400) }, /for lang/],
  ]) {
    const r = proev({ vigtigst: [raad(p)] });
    assert.equal(r.ok, false, JSON.stringify(p)); assert.match(r.fjernet[0].grund, grund);
  }
  // Tal, der står på siden, må gerne nævnes
  assert.equal(proev({ vigtigst: [raad({ hvorfor: 'Klipning koster 349 kr. på siden med priser.', fakta: [titel] })] }).ok, true);
  for (const hvorfor of ['Klipning koster 399 kr. på siden med priser.', 'Klipning koster 349 kr. og farve 1.349 kr.', 'Klipning koster 5000 kr.']) {
    const r = proev({ vigtigst: [raad({ hvorfor, fakta: [titel] })] });
    assert.equal(r.ok, false, hvorfor); assert.match(r.fjernet[0].grund, /prisen .* står ikke på siden/);
  }
  assert.equal(proev({ vigtigst: [raad({ hvorfor: 'Klipning til 349 er kun nævnt ét sted.', fakta: [titel] })] }).ok, true);
  for (const saadan of ['Ret titlen på www.salonsaks.dk.', 'Ret titlen på salonsaks.dk, og gem.', 'Ret titlen på https://salonsaks.dk/priser.']) assert.equal(proev({ vigtigst: [raad({ saadan })] }).ok, true, saadan);
  for (const saadan of ['Se salonsaks.dk.ond.com.', 'Se https://ond.io/salonsaks.dk', 'Se ondsalonsaks.dk']) assert.equal(proev({ vigtigst: [raad({ saadan })] }).ok, false, saadan);
  const booking = { ...data, laest: { ...data.laest, skrevet: 'salonsaksen.dk' }, fakta: [...data.fakta, { id: 'F9', omraade: 'automatisering', status: 'godt', tekst: 'Siden bruger online booking (Bestilling.nu).' }] };
  assert.equal(kontroller({ ...booking, analyse: { ...structuredClone(GODT_SVAR), vigtigst: [raad({ saadan: 'Vis linket til Bestilling.nu øverst på salonsaksen.dk.' })] } }).ok, true);
  assert.equal(proev({ vigtigst: [raad({ saadan: 'Vis linket til Bestilling.nu øverst.' })] }).ok, false);
  const dansk = kontroller({ ...data, laest: { ...data.laest, domaene: 'blåbærgrød.dk' }, analyse: { ...structuredClone(GODT_SVAR), vigtigst: [raad({ saadan: 'Ret titlen på blåbærgrød.dk.' })] } });
  assert.equal(dansk.ok, true);
});

test('priser og tider fra siden må gerne nævnes, også skrevet lidt anderledes', async () => {
  const data = await grundlag();
  const laest = { ...data.laest, sider: data.laest.sider.map((s, i) => (i ? s : { ...s, tekst: `${s.tekst} Hjemmesider fra 4.499 kr. ekskl. moms. Farve 1.295,00 kr. Dameklip 399,-. Drift DKK 129. Kursus 2 400 kr. Matcha bowl – 301 480,00 kr. Åbent 09.30-17. Siden 1998.` })) };
  const forside = (beskrivelse) => kontroller({ ...data, laest, analyse: { ...structuredClone(GODT_SVAR), forside: { titel: '', beskrivelse } } }).analyse.forside.beskrivelse;
  for (const t of ['Hjemmesider fra 4.499 kr. ekskl. moms.', 'Hjemmesider fra 4499 kr.', 'Farve til 1.295 kr.', 'Dameklip til 399 kr.', 'Drift til 129 kr. om måneden.', 'Kursus til 2.400 kr.', 'Skål til 480,00 kr.', 'Åbent fra kl. 9.30 til 17.']) assert.equal(forside(t), t);
  for (const t of ['Hjemmesider fra 4.999 kr.', 'Dameklip til 1998 kr.', 'Åbent fra kl. 8.15.']) assert.equal(forside(t), '', t);
});

test('booking, chatbot og automatisering er kun med, når det er noget, Vanta Studio bygger', async () => {
  const data = await grundlag();
  const proev = (p) => kontroller({ ...data, analyse: { ...structuredClone(GODT_SVAR), ...p } }).analyse;
  const auto = (loesning, tekst) => proev({ automatisering: { loesning, tekst } }).omraader.find((o) => o.omraade === 'automatisering');
  const besked = 'En besked om nye kursusdatoer kan spare dig for at skrive til kunderne én ad gangen.';
  assert.equal(auto('ingen', 'Et særskilt bookingsystem er næppe nødvendigt.'), undefined);
  assert.equal(auto('telefonsvarer', besked), undefined); assert.equal(auto('toString', besked), undefined);
  assert.deepEqual(auto('opfølgning på kunder', besked), { omraade: 'automatisering', vurdering: 'forslag', loesning: 'opfølgning på kunder', tekst: besked });
  // Den sætning, Felix faldt over, og andre af samme slags
  const fravalg = ['Kurser ligger som varer i butikken, så et særskilt bookingsystem er næppe nødvendigt.', 'Vi ser ikke behov for mere automatisering lige nu.', 'Vi ser ikke et behov for at tilføje chat.', 'Vi fandt ingen booking, men den er heller ikke nødvendig, når kurser kan købes i kurven.', 'Kunderne har ikke brug for en chatbot.', 'Du behøver hverken booking eller chat, når opgaven først skal ses.', 'Hverken online booking eller chat er nødvendigt her.', 'En chatbot giver næppe mening hos dig.'];
  for (const s of fravalg) {
    assert.equal(auto('chatbot', s), undefined, s); assert.equal(auto('opfølgning på kunder', `${s} ${besked}`).tekst, besked, s);
    assert.equal(proev({ omraader: GODT_SVAR.omraader.map((o) => (o.omraade === 'hjemmeside' ? { ...o, tekst: `Telefonnummeret står øverst. ${s}` } : o)) }).omraader.find((o) => o.omraade === 'hjemmeside').tekst, 'Telefonnummeret står øverst.', s);
  }
  for (const s of ['En kalender kan vise ledige tider, så kunden ikke har brug for at ringe.', 'Med online booking vil det ikke være nødvendigt at aftale tider på mail.', 'En chatbot kan svare på det faste, så du ikke behøver tage telefonen hver gang.', 'Med en kalender kan kunden vælge tid, og så behøver du ikke skrive frem og tilbage.', 'Du har allerede online booking. Næste skridt kan være en besked, når det er tid til næste klip.']) assert.equal(auto('online booking', s).tekst, s);
});

test('overblikket må også bygge på et ordret citat, men ikke på et, der ikke findes', async () => {
  const data = await grundlag();
  const tekst = (citat) => kontroller({ ...data, analyse: { ...structuredClone(GODT_SVAR), omraader: GODT_SVAR.omraader.map((o) => (o.omraade === 'hjemmeside' ? { ...o, fakta: [], citat, tekst: 'Klipning koster fra 349 kr. på siden Priser.' } : o)) } }).analyse.omraader.find((o) => o.omraade === 'hjemmeside')?.tekst;
  assert.equal(tekst({ sti: '/priser', tekst: 'Klipning fra 349 kr.' }), 'Klipning koster fra 349 kr. på siden Priser.');
  for (const citat of [undefined, { sti: '', tekst: '' }, { sti: '/priser', tekst: 'Klipning fra 99 kr.' }]) assert.equal(tekst(citat), undefined);
});

test('mailen nævner den valgte løsning, og uden et forslag er emnet helt væk', async () => {
  const mail = async (automatisering) => { const a = opret({ claude: falskClaude({ svar: { ...GODT_SVAR, automatisering } }) }); await a.kald(); await a.faerdig(); return a.resend.kald.filter((k) => k.sti === '/emails')[1].body.text; };
  const med = await mail({ loesning: 'automatisk genbooking', tekst: 'Kunden kan få en besked, når det er tid til næste klip.' });
  assert.match(med, /Automatisering: Forslag: automatisk genbooking\nKunden kan få/);
  assert.doesNotMatch(await mail({ loesning: 'ingen', tekst: '' }), /booking|chat|automatisering|påmind/i);
});

test('korrekturen retter små slåfejl, men aldrig tal, navne fra siden eller meningen', async () => {
  const svar = { ...GODT_SVAR, vigtigst: [{ ...GODT_SVAR.vigtigst[0], hvorfor: 'Titlen kanforklare, hvor man kan bestile tid. Bestile er nemt.', citat: { sti: '/', tekst: 'Frisør i Odense' } }, GODT_SVAR.vigtigst[1]] };
  const rettelser = [
    { forkert: 'bestile', rigtigt: 'bestille' }, { forkert: 'kanforklare', rigtigt: 'kan forklare' },
    { forkert: 'Odense', rigtigt: 'Odensen' }, // står på kundens side
    { forkert: 'forsiden', rigtigt: 'bagsiden' }, { forkert: 'Titlen', rigtigt: 'Titlerne' }, { forkert: 'nemt', rigtigt: 'nemt og hurtigt' }, { forkert: 'F4', rigtigt: 'F5' }, { forkert: 'findes ikke', rigtigt: 'findes ikk' }, { forkert: '.*', rigtigt: 'x' },
  ];
  const a = opret({ claude: falskClaude({ svar, rettelser }) }); await a.kald(); await a.faerdig();
  const [, kunde, godkend] = a.resend.kald.filter((k) => k.sti === '/emails').map((k) => k.body.text);
  assert.match(kunde, /Titlen kan forklare, hvor man kan bestille tid\. Bestile er nemt\./);
  assert.match(kunde, /Giv forsiden en rigtig titel/); assert.match(kunde, /Frisør i Odense til herrer/);
  assert.match(godkend, /Rettede slåfejl: bestile til bestille, kanforklare til kan forklare\n/); assert.doesNotMatch(kunde, /slåfejl/);
  const [, korrektur] = a.claude.kald;
  assert.equal(korrektur.body.model, 'claude-opus-5-6'); assert.equal(korrektur.body.output_config.effort, 'low'); assert.ok(!korrektur.raa.includes(KUNDE)); assert.ok(!korrektur.body.messages[0].content.includes('F4'));
});

test('fejler korrekturen, får kunden stadig sin analyse, og Vanta Studio får besked', async () => {
  const a = opret({ claude: falskClaude({ rettelser: null }) }); await a.kald(); await a.faerdig();
  const mails = a.resend.kald.filter((k) => k.sti === '/emails').map((k) => k.body);
  assert.equal(mails.length, 3); assert.match(mails[1].subject, /Din analyse af/); assert.match(mails[2].text, /Korrekturlæsningen kørte ikke/); assert.doesNotMatch(mails[1].text, /Korrektur/);
  assert.match(a.logs.join(), /korrektur/);
});

test('kontrollen retter vurderinger, steder, søgetal og titler', async () => {
  const data = await grundlag();
  const r = kontroller({ ...data, analyse: { ...structuredClone(GODT_SVAR),
    indledning: 'Siden har 900 fejl!',
    forside: { titel: 'Frisør i Odense til både herrer, damer, børn og alle andre | Salon Saks', beskrivelse: 'Klipning til herrer og damer i Odense. Se priser, og ring til Salon Saks.' },
    omraader: GODT_SVAR.omraader.map((o) => ({ ...o, vurdering: 'godt' })),
    soegninger: { nu: ['frisør i Odense', 'se mere på ond.com'], forslag: [
      { soegning: 'Frisør i Aarhus', hvorfor: 'Byen mangler.' }, { soegning: 'herreklip', hvorfor: 'Den er meget populær.' }, { soegning: '"Dameklip Odense"', hvorfor: 'Siden har ikke et afsnit om det.' }] },
  } });
  assert.match(r.analyse.indledning, /^Vi har gennemgået salonsaks\.dk/);
  assert.equal(r.analyse.forside.titel, ''); assert.match(r.analyse.forside.beskrivelse, /^Klipning/);
  assert.deepEqual(r.analyse.omraader.map((o) => o.vurdering), ['kan_forbedres', 'kan_forbedres', 'kan_forbedres', 'forslag']);
  assert.deepEqual(r.analyse.soegninger.nu, ['frisør i Odense']);
  assert.deepEqual(r.analyse.soegninger.forslag.map((f) => f.soegning), ['dameklip odense']);
  assert.equal(r.fjernet.length, 4);
});

test('tankestreger, udråbstegn og markdown bliver rettet', () => {
  assert.equal(rens('Hurtig – og **enkel** — side! Åbent 8–16 😀'), 'Hurtig, og enkel, side. Åbent 8 til 16');
  assert.equal(rens('Frisør – Odense', ' | '), 'Frisør | Odense');
});

// ---------- Tid ----------
test('fristen er to timer frem i dansk tid, også omkring midnat og sommertid', () => {
  assert.equal(klokken(vaelgFrist(undefined, NU)), '16:45');
  const vist = NU - 20_000 + 120 * MINUT;
  assert.equal(vaelgFrist(vist - MINUT, NU), vist - MINUT); // siden viste 16:44 et øjeblik før
  for (const forkert of [NU + 5 * MINUT, NU + 600 * MINUT, vist + 1, 'x', NaN, -1, null, {}]) assert.equal(vaelgFrist(forkert, NU), vist);
  assert.equal(fristTekst(Date.UTC(2026, 11, 28, 23, 30), Date.UTC(2026, 11, 28, 21, 30)), 'kl. 00:30 i nat');
  assert.equal(fristTekst(Date.UTC(2026, 11, 28, 1, 30), Date.UTC(2026, 11, 27, 23, 30)), 'kl. 02:30');
  assert.equal(klokken(Date.UTC(2026, 6, 1, 12, 0)), '14:00');
});

// ---------- Hele forløbet ----------
test('testudgaven sender aldrig noget til kunden', async () => {
  const a = opret({ env: { ANALYSE_LIVE: '1' } }); // selv om nogen slår det til i Preview
  const svar = await a.kald({ opfoelgning: true });
  assert.equal(svar.kode, 202); assert.deepEqual(svar.body, { ok: true, domaene: 'salonsaks.dk', klokken: '16:45', frist: 'kl. 16:45' });
  assert.equal(a.resend.kald.length, 1, 'sikkerhedsmailen er i kø før svaret');
  await a.faerdig();
  const mails = a.resend.kald.filter((k) => k.sti === '/emails');
  assert.deepEqual(mails.map((m) => m.body.to), [[INTERN], [INTERN], [INTERN]]);
  assert.ok(mails.every((m) => m.body.subject.startsWith('[TEST] ')));
  assert.equal(mails[0].body.scheduled_at, new Date(NU + 15 * MINUT).toISOString());
  assert.equal(mails[1].body.scheduled_at, '2026-12-28T15:35:00.000Z'); // kl. 16:35, ti minutter før fristen
  assert.equal(mails[1].body.reply_to, INTERN); assert.equal(mails[2].body.scheduled_at, undefined); assert.equal(mails[2].body.reply_to, KUNDE);
  assert.match(mails[2].body.text, /Må få råd og tilbud bagefter: Ja/); assert.ok(mails[2].body.text.includes(SAMTYKKE));
  assert.match(mails[2].body.text, /cirka 0,12 dollar/); // begge kald tæller med
  assert.match(mails[1].body.text, /Automatisering: Forslag: online booking\nOnline booking ville spare dig for opkald\./);
  assert.equal(new Set(mails.map((m) => m.headers['Idempotency-Key'])).size, 3);
  assert.equal(a.resend.kald.at(-1).sti, '/emails/00000000-0000-4000-8000-000000000001/cancel');
});

test('kun produktion med ANALYSE_LIVE=1 sender til kunden', async () => {
  const live = opret({ env: { VERCEL_ENV: 'production', ANALYSE_LIVE: '1' } });
  const h = { host: 'www.vantastudio.dk', origin: 'https://www.vantastudio.dk' };
  await live.kald({}, { headers: h }); await live.faerdig();
  const [sikkerhed, kunde, godkend] = live.resend.kald.map((k) => k.body);
  assert.deepEqual([sikkerhed.to, kunde.to, godkend.to], [[INTERN], [KUNDE], [INTERN]]);
  assert.equal(kunde.subject, 'Din analyse af salonsaks.dk'); assert.ok(!/test/i.test(kunde.text)); assert.ok(!kunde.text.includes(KUNDE));
  for (const del of [kunde.text, kunde.html]) { assert.match(del, /lavet med vores eget AI-værktøj\. Den kan indeholde fejl, så skriv til os, hvis noget ikke passer\./); assert.doesNotMatch(del, /lavet automatisk/); }
  assert.equal(kunde.reply_to, INTERN);
  assert.match(godkend.text, /https:\/\/www\.vantastudio\.dk\/api\/analyse-styr\?h=send/);
  await live.kald({}, { headers: h }); // dobbeltklik
  assert.equal(live.job.length, 1);
  const uden = opret({ env: { VERCEL_ENV: 'production' } });
  await uden.kald({}, { headers: h }); await uden.faerdig();
  assert.ok(uden.resend.kald.filter((k) => k.body).every((k) => k.body.to[0] === INTERN));
});

test('Claude får målinger og sidens tekst, men aldrig kundens mail', async () => {
  const a = opret(); await a.kald(); await a.faerdig();
  const [{ body, raa, headers }] = a.claude.kald;
  assert.ok(!raa.includes(KUNDE)); assert.ok(!raa.includes('example.com'));
  assert.equal(body.model, 'claude-opus-5-6'); assert.equal(body.fallbacks, 'default'); assert.equal(body.output_config.effort, 'medium'); assert.equal(body.output_config.format.type, 'json_schema');
  assert.match(headers.get('anthropic-beta'), /server-side-fallback-2026-07-01/);
  assert.equal(body.tools, undefined); assert.equal(body.temperature, undefined); assert.equal(body.thinking, undefined);
  assert.match(body.messages[0].content, /F1 \[soegning, /); assert.match(body.messages[0].content, /Klipning fra 349 kr\./);
});

for (const [navn, valg, grund] of [
  ['siden ikke kan læses', { hentImpl: falskHent({ '/': '<html><body>Snart</body></html>' }) }, /kunne kun læse 1 ord/],
  ['Claude afviser', { claude: falskClaude({ svar: '', stop: 'refusal' }) }, /ville ikke analysere/],
  ['svaret bliver kappet af', { claude: falskClaude({ svar: '{"indledning":"Sal', stop: 'max_tokens' }) }, /ikke i det aftalte format|ikke et færdigt svar/],
  ['formatet ikke holder', { claude: falskClaude({ svar: '', stop: 'schema_enforcement_failed' }) }, /schema_enforcement_failed/],
  ['nøglen er forkert', { claude: falskClaude({ status: 401, fejl: { type: 'authentication_error', message: 'invalid x-api-key' } }) }, /ANTHROPIC_API_KEY/],
  ['forbrugsloftet er nået', { claude: falskClaude({ status: 429, fejl: { type: 'rate_limit_error', message: 'limit' } }) }, /forbrugsgrænsen/],
  ['alt bliver fjernet af kontrollen', { claude: falskClaude({ svar: { ...GODT_SVAR, vigtigst: GODT_SVAR.vigtigst.map((v) => ({ ...v, fakta: [] })) } }) }, /kunne bekræftes/],
]) {
  test(`kunden får en kort besked uden den tekniske grund, når ${navn}`, async () => {
    const a = opret(valg); assert.equal((await a.kald()).kode, 202); await a.faerdig();
    const mails = a.resend.kald.filter((k) => k.sti === '/emails').map((k) => k.body);
    assert.equal(mails.length, 3); const [, besked, fejl] = mails;
    assert.deepEqual([besked.to, besked.reply_to, besked.scheduled_at], [[INTERN], INTERN, '2026-12-28T15:35:00.000Z']);
    assert.equal(besked.subject, '[TEST] Din analyse af salonsaks.dk tager lidt længere'); assert.match(besked.text, /inden for 24 timer/);
    assert.doesNotMatch(besked.text, grund); assert.doesNotMatch(besked.text, /Claude|nøgle|ANTHROPIC|JavaScript|lavet med vores eget AI-værktøj/); assert.doesNotMatch(besked.text, /[–—]/);
    assert.equal(/adressen skrevet forkert/.test(besked.text), navn === 'siden ikke kan læses');
    assert.match(fejl.subject, /kunne ikke laves/); assert.match(fejl.text, grund); assert.equal(fejl.reply_to, KUNDE); assert.equal(fejl.scheduled_at, undefined);
    assert.match(fejl.text, /Kunden får en kort mail kl\. 16:35/); assert.doesNotMatch(fejl.text, /har ikke fået noget/);
    assert.ok(fejl.text.includes(besked.text.slice(besked.text.indexOf('Du har bestilt')))); // Vanta Studio ser præcis det, kunden får
    assert.match(a.resend.kald.at(-1).sti, /1\/cancel$/); // sikkerhedsmailen er ikke længere nødvendig
    assert.ok(!a.logs.join().includes(KUNDE));
  });
}

const nede = () => Response.json({ name: 'internal_server_error', message: 'nede' }, { status: 500 });
test('kan Vanta Studio ikke få besked, bliver kundens analyse trukket tilbage og afløst af den korte besked', async () => {
  const resend = falskResend((k) => (k.body && !k.body.scheduled_at ? nede() : null));
  const a = opret({ resend }); await a.kald(); await a.faerdig();
  const annulleret = resend.kald.filter((k) => /cancel$/.test(k.sti)).map((k) => k.sti);
  assert.deepEqual(annulleret, ['/emails/00000000-0000-4000-8000-000000000002/cancel'], 'kundens mail, men ikke sikkerhedsmailen');
  assert.deepEqual(resend.kald.filter((k) => k.body?.scheduled_at).map((k) => k.body.subject), ['[TEST] Analysen af salonsaks.dk blev ikke færdig', '[TEST] Din analyse af salonsaks.dk', '[TEST] Din analyse af salonsaks.dk tager lidt længere']);
});

test('kunden får aldrig både analysen og den korte besked', async () => {
  // Hverken godkendelsen eller annulleringen går igennem, så analysen ligger stadig i kø
  const resend = falskResend((k) => (/cancel$/.test(k.sti) || /sendes kl\./.test(k.body?.subject) ? nede() : null));
  const a = opret({ resend }); await a.kald(); await a.faerdig();
  assert.equal(resend.kald.filter((k) => /tager lidt længere/.test(k.body?.subject)).length, 0);
});

test('kan den korte besked ikke lægges i kø, får Vanta Studio at vide, at kunden intet har fået', async () => {
  const resend = falskResend((k) => (/tager lidt længere/.test(k.body?.subject) ? nede() : null));
  const a = opret({ resend, hentImpl: falskHent({ '/': '<html><body>Snart</body></html>' }) }); await a.kald(); await a.faerdig();
  const fejl = resend.kald.filter((k) => /kunne ikke laves/.test(k.body?.subject)).at(-1).body;
  assert.match(fejl.text, /Kunden har ikke fået noget og venter svar senest kl\. 16:45/); assert.doesNotMatch(fejl.text, /Send nu|kort mail/);
  assert.match(a.logs.join(), /besked nede/);
});

test('den korte besked går til kunden i den rigtige udgave og kan sendes eller stoppes', async () => {
  const live = opret({ env: { VERCEL_ENV: 'production', ANALYSE_LIVE: '1' }, hentImpl: falskHent({ '/': '<html><body>Snart</body></html>' }) });
  await live.kald({}, { headers: { host: 'www.vantastudio.dk', origin: 'https://www.vantastudio.dk' } }); await live.faerdig();
  const [, besked, fejl] = live.resend.kald.map((k) => k.body);
  assert.deepEqual([besked.to, fejl.to], [[KUNDE], [INTERN]]); assert.equal(besked.subject, 'Din analyse af salonsaks.dk tager lidt længere');
  assert.ok(!/test/i.test(besked.text)); assert.ok(!besked.text.includes(KUNDE));
  const q = [...fejl.text.matchAll(/https:\S+analyse-styr\?\S+/g)].map((m) => Object.fromEntries(new URL(m[0]).searchParams));
  assert.deepEqual(q.map((x) => [x.h, x.id]), [['send', '00000000-0000-4000-8000-000000000002'], ['stop', '00000000-0000-4000-8000-000000000002']]);
});

test('formularen afviser forkerte og fremmede kald uden at bruge penge', async () => {
  const a = opret();
  for (const [body, patch, kode, felt] of [
    [{}, { method: 'GET' }, 405], [{}, { headers: { origin: 'https://ond.dk' } }, 403], [{}, { headers: { 'sec-fetch-site': 'cross-site' } }, 403], [{}, { headers: { host: 'ond.dk', origin: 'https://ond.dk' } }, 403],
    [{}, { body: '{ikke json' }, 400], [{}, { body: null }, 400], [{ domaene: 'localhost' }, {}, 400, 'domaene'], [{ email: 'ikke-en-mail' }, {}, 400, 'email'], [{ email: 'a@b.dk, c@d.dk' }, {}, 400, 'email'], [{ email: 'a@b.dk\nBcc: x@y.dk' }, {}, 400, 'email'],
  ]) { const r = await a.kald(body, patch); assert.equal(r.kode, kode, JSON.stringify([body, patch])); assert.equal(r.body.ok, false); assert.equal(r.body.felt, felt); }
  const robot = await a.kald({ emne: 'køb' }); assert.equal(robot.kode, 202);
  const ukendt = opret({ slaaOp: async () => { throw Object.assign(new Error(), { code: 'ENOTFOUND' }); } });
  const r = await ukendt.kald(); assert.equal(r.kode, 400); assert.match(r.body.error, /Vi kan ikke finde salonsaks\.dk/);
  assert.equal(a.resend.kald.length + a.claude.kald.length + ukendt.resend.kald.length + a.job.length, 0);
  assert.equal((await opret({ env: { RESEND_API_KEY: '' } }).kald()).kode, 503);
});

test('der er loft over antal analyser pr. besøgende', async () => {
  const a = opret({ env: { VERCEL_ENV: 'production', ANALYSE_LIVE: '1' } });
  const h = { host: 'www.vantastudio.dk', origin: 'https://www.vantastudio.dk' };
  const koder = [];
  for (let i = 0; i < 6; i++) koder.push((await a.kald({ email: `k${i}@example.com` }, { headers: h })).kode);
  assert.deepEqual(koder, [202, 202, 202, 202, 429, 429]);
  assert.equal((await a.kald({}, { headers: { ...h, 'x-forwarded-for': '198.51.100.7' } })).kode, 202);
  await a.faerdig();
});

// ---------- Mod misbrug ----------
const LIVE = { VERCEL_ENV: 'production', ANALYSE_LIVE: '1' };
const PAA_SIDEN = { headers: { host: 'www.vantastudio.dk', origin: 'https://www.vantastudio.dk' } };

test('en robot bliver afvist, før bestillingen koster noget', async () => {
  let opslag = 0;
  const a = opret({ botId: async () => ({ isBot: true }), slaaOp: async () => { opslag++; } });
  const r = await a.kald(); assert.equal(r.kode, 403); assert.match(r.body.error, /filter mod robotter.*kontakt@vantastudio\.dk/); assert.equal(r.body.felt, undefined);
  assert.equal(opslag + a.resend.kald.length + a.resend.opslag.length + a.claude.kald.length + a.job.length, 0);
});

test('svarer botfilteret ikke, går bestillingen igennem, og kun Vanta Studio får det at vide', async () => {
  for (const botId of [async () => { throw new Error('nede'); }, async () => ({ isBot: undefined, isHuman: true }), async () => undefined]) {
    const a = opret({ botId }); assert.equal((await a.kald()).kode, 202); await a.faerdig();
    const [, kunde, godkend] = a.resend.kald.map((k) => k.body);
    assert.match(godkend.text, /Botfilteret svarede ikke/); assert.doesNotMatch(kunde.text, /[Bb]otfilter/); assert.match(a.logs.join(), /botfilter/);
  }
  const normal = opret(); await normal.kald(); await normal.faerdig();
  assert.ok(normal.resend.kald.filter((k) => k.body).every((k) => !/Botfilter/.test(k.body.text))); assert.deepEqual(normal.logs, []);
  assert.equal(await erRobot(() => new Promise(() => {}), { ventetid: 5 }), null); // hænger ikke
  assert.deepEqual([await erRobot(async () => ({ isBot: true })), await erRobot(async () => ({ isBot: false }))], [true, false]);
});

test('uden for Vercel, altså lokalt, bliver botfilteret sprunget over', async () => {
  const a = opret({ env: { VERCEL: '', VERCEL_ENV: '' }, botId: undefined });
  assert.equal((await a.kald({}, { headers: { host: 'localhost:3000', origin: 'http://localhost:3000' } })).kode, 202); await a.faerdig();
  assert.deepEqual(a.logs, []);
});

test('kun på testadressen kan et script springe botfilteret over', async () => {
  const robot = async () => ({ isBot: true }); const felt = { 'x-analyse-test': '1' };
  const test_ = opret({ botId: robot }); assert.equal((await test_.kald({}, { headers: felt })).kode, 202); await test_.faerdig();
  for (const env of [LIVE, { VERCEL_ENV: 'production' }]) assert.equal((await opret({ env, botId: robot }).kald({}, { headers: { ...PAA_SIDEN.headers, ...felt } })).kode, 403);
});

test('analyserne kan ikke bruge de mails, som kontaktformularen skal sende med', async () => {
  let brugt; let tid = NU; // Resend oplyser dagens antal i svaret, når der bliver sendt en mail på gratisplanen
  const resend = falskResend((k) => (k.sti === '/emails' ? Response.json({ id: `id-${++brugt}` }, { headers: { 'x-resend-daily-quota': String(brugt) } }) : null));
  const a = opret({ env: LIVE, resend, now: () => tid }); const kald = async (email) => { const r = await a.kald({ email }, PAA_SIDEN); await a.faerdig(); return r; };
  brugt = 89; assert.equal((await kald('a@example.com')).kode, 202); assert.equal(brugt, 92, 'den sidste analyse bliver gjort færdig');
  const nej = await kald('b@example.com'); assert.equal(nej.kode, 429); assert.match(nej.body.error, /nået grænsen/);
  assert.deepEqual(resend.kald.slice(-3).map((k) => k.body?.subject || k.sti).sort(), ['/emails/id-93/cancel', 'Analysen af salonsaks.dk blev ikke færdig', 'Dagens grænse for analyser er nået']);
  const foer = a.claude.kald.length; resend.kald.length = 0;
  assert.equal((await kald('c@example.com')).kode, 429); assert.deepEqual(resend.kald.map((k) => k.body?.subject), ['Dagens grænse for analyser er nået'], 'næste forsøg bruger ikke en mail på en ny bestilling');
  assert.equal(a.claude.kald.length, foer); assert.deepEqual(a.logs, []);
  tid += 24 * 60 * MINUT; brugt = 0; assert.equal((await kald('d@example.com')).kode, 202, 'næste dag er der plads igen');
});

test('højst tre analyser i døgnet til den samme mail, også på tværs af servere', async () => {
  const proev = async (liste, body, env = {}, patch = {}) => { const a = opret({ env, resend: falskResend(undefined, () => liste) }); const r = await a.kald(body, patch); await a.faerdig(); return { r, a }; };
  const tre = [bestilt(KUNDE, 5), bestilt('KUNDE@Example.com', 600), bestilt(KUNDE, 1439)];
  const nej = await proev(tre); assert.equal(nej.r.kode, 429); assert.match(nej.r.body.error, /bestilt 3 analyser til den mail/);
  assert.equal(nej.a.resend.kald.length + nej.a.claude.kald.length + nej.a.job.length, 0);
  assert.equal((await proev([...tre.slice(0, 2), bestilt(KUNDE, 1441)])).r.kode, 202, 'ældre end et døgn tæller ikke');
  assert.equal((await proev([...tre.slice(0, 2), bestilt('en.anden@example.com')])).r.kode, 202);
  assert.equal((await proev([...tre.slice(0, 2), { ...bestilt(KUNDE), subject: '[TEST] Din analyse af firma.dk' }, { ...bestilt(KUNDE), to: ['x@example.com'] }, { ...bestilt(KUNDE), subject: null, reply_to: null }])).r.kode, 202, 'andre mails tæller ikke');
  assert.equal((await proev([1, 2, 3, 4, 5].map((n) => bestilt(INTERN, n)), { email: INTERN })).r.kode, 202, 'Vanta Studio må gerne prøve mange gange');
  // Testbestillinger og rigtige bestillinger bliver talt hver for sig
  assert.equal((await proev(tre, {}, LIVE, PAA_SIDEN)).r.kode, 202);
  assert.equal((await proev(tre.map((m) => ({ ...m, subject: 'Analysen af firma.dk blev ikke færdig' })), {}, LIVE, PAA_SIDEN)).r.kode, 429);
});

test('højst tyve analyser i døgnet i alt, og Vanta Studio får én mail om det', async () => {
  const antal = (n) => Array.from({ length: n }, (_, i) => bestilt(`k${i}@example.com`, i + 1, 'Analysen af firma.dk blev ikke færdig'));
  const fuldt = opret({ env: LIVE, resend: falskResend(undefined, () => antal(20)) });
  const r = await fuldt.kald({}, PAA_SIDEN); await fuldt.faerdig();
  assert.equal(r.kode, 429); assert.match(r.body.error, /grænsen for, hvor mange analyser vi laver på et døgn\. Skriv til kontakt@vantastudio\.dk/);
  assert.equal(fuldt.resend.kald.length, 1); assert.equal(fuldt.claude.kald.length, 0);
  const [{ body, headers }] = fuldt.resend.kald;
  assert.deepEqual([body.to, body.subject, headers['Idempotency-Key']], [[INTERN], 'Dagens grænse for analyser er nået', 'analyse/loft/live/2026-12-28']); assert.match(body.text, /siger nej til flere/); assert.ok(!body.text.includes(KUNDE));
  await fuldt.kald({ email: 'ny@example.com' }, PAA_SIDEN); await fuldt.faerdig();
  assert.deepEqual(fuldt.resend.kald[1].body, body, 'ens indhold, så Resend kun sender den første'); assert.deepEqual(fuldt.logs, []);
  const plads = opret({ env: LIVE, resend: falskResend(undefined, () => antal(19)) }); assert.equal((await plads.kald({}, PAA_SIDEN)).kode, 202); await plads.faerdig();
});

test('tællingen læser videre i Resend, men kun et døgn tilbage, og fejler den, bliver der ikke bestilt noget', async () => {
  const andre = Array.from({ length: 99 }, (_, i) => ({ ...bestilt('x@example.com', i), id: `a${i}`, subject: 'Ny henvendelse' }));
  const sider = { null: [...andre, bestilt(KUNDE, 100)], [bestilt(KUNDE, 100).id]: [bestilt(KUNDE, 200), bestilt(KUNDE, 300), bestilt(KUNDE, 1500)] };
  const resend = falskResend(undefined, (efter) => Response.json({ object: 'list', has_more: true, data: sider[efter] }));
  const a = opret({ resend }); assert.equal((await a.kald()).kode, 429);
  assert.deepEqual(resend.opslag, ['/emails?limit=100', `/emails?limit=100&after=${encodeURIComponent(bestilt(KUNDE, 100).id)}`]);
  const spaerret = opret({ resend: falskResend(undefined, () => Response.json({ name: 'restricted_api_key', message: 'x' }, { status: 401 })) });
  const r = await spaerret.kald(); assert.equal(r.kode, 502); assert.match(r.body.error, /kontakt@vantastudio\.dk/); assert.equal(spaerret.resend.kald.length + spaerret.job.length, 0);
});

test('logoet følger med i mails med kundens udgave, og Google-boksen viser siden i dag', async () => {
  const lang = 'Salon Saks er en frisør midt i Odense, hvor både herrer, damer og børn kan blive klippet uden at vente';
  const kør = async (forside) => { const a = opret({ hentImpl: falskHent({ ...SIDER, '/': forside }) }); await a.kald(); await a.faerdig(); return a.resend.kald.filter((k) => k.sti === '/emails').map((k) => k.body); };
  const [sikkerhed, kunde, godkend] = await kør(html(lang, `<h1>Frisør i Odense</h1><p>${ORD}</p>`, `<meta name="description" content="${lang}. ${lang}.">`));
  assert.equal(sikkerhed.attachments, undefined); assert.ok(!sikkerhed.html.includes('cid:'));
  for (const m of [kunde, godkend]) {
    assert.equal(m.attachments.length, 1); assert.ok(m.html.includes(`cid:${m.attachments[0].content_id}`));
    assert.equal(Buffer.from(m.attachments[0].content, 'base64').subarray(0, 3).toString('hex'), 'ffd8ff');
  }
  const [, titel, beskrivelse] = kunde.text.match(/I dag\nTitel: (.+)\nBeskrivelse: (.+)/);
  assert.ok(titel.length <= 60 && titel.endsWith(' ...') && lang.startsWith(titel.slice(0, -4)), titel);
  assert.ok(beskrivelse.length <= 155 && beskrivelse.endsWith(' ...'), beskrivelse);
  const [, uden] = await kør(SIDER['/']); assert.match(uden.text, /I dag\nTitel: Forside\nBeskrivelse: Siden har ingen beskrivelse/); assert.doesNotMatch(uden.text.split('Vores forslag')[1], /har ingen beskrivelse/);
});

test('mailen gengiver aldrig HTML fra den analyserede side', async () => {
  const ond = { ...SIDER, '/': html('Forside', `<h1>&lt;img src=x onerror=alert(1)&gt; Frisør</h1><p>${ORD}</p>`, '<meta name="description" content="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;">') };
  const svar = structuredClone(GODT_SVAR); svar.vigtigst[0].hvorfor = 'Se <a href="x">her</a> & nu.';
  const a = opret({ hentImpl: falskHent(ond), claude: falskClaude({ svar }) }); await a.kald(); await a.faerdig();
  for (const m of a.resend.kald.filter((k) => k.body)) assert.ok(!/<script|<img|onerror=alert\(1\)>|<a href="x"/.test(m.body.html.replace(/<img src="cid:vanta-top"[^<>]*>/, '')), m.body.subject);
});

// ---------- "Send nu" og "Stop" ----------
async function styr() {
  const a = opret(); await a.kald(); await a.faerdig();
  const links = [...a.resend.kald[2].body.text.matchAll(/https:\S+analyse-styr\?\S+/g)].map((m) => Object.fromEntries(new URL(m[0]).searchParams));
  const kald = async (query, method = 'GET', { now = () => NU, resend = falskResend() } = {}) => {
    const res = { headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, status(k) { this.kode = k; return this; }, send(b) { this.body = b; return this; } };
    await lavStyrHandler({ env: { RESEND_API_KEY: 're_test' }, now, fetchImpl: resend.fetchImpl, vent: async () => {} })({ method, query, headers: {} }, res);
    return { res, kald: resend.kald };
  };
  return { send: links[0], stop: links[1], kald };
}

test('et klik på linket viser kun en knap, og først knappen sender eller stopper', async () => {
  const { send, stop, kald } = await styr();
  const vist = await kald(send); assert.equal(vist.res.kode, 200); assert.match(vist.res.body, /<form method="post">/); assert.equal(vist.kald.length, 0);
  assert.match(vist.res.headers['content-security-policy'], /default-src 'none'/); assert.equal(vist.res.headers['cache-control'], 'no-store');
  const sendt = await kald(send, 'POST'); assert.equal(sendt.res.kode, 200);
  assert.deepEqual([sendt.kald[0].metode, sendt.kald[0].sti, sendt.kald[0].body], ['PATCH', '/emails/00000000-0000-4000-8000-000000000002', { scheduled_at: new Date(NU + MINUT).toISOString() }]);
  const stoppet = await kald(stop, 'POST'); assert.deepEqual([stoppet.kald[0].metode, stoppet.kald[0].sti], ['POST', '/emails/00000000-0000-4000-8000-000000000002/cancel']);
});

test('ændrede og udløbne links virker ikke', async () => {
  const { send, stop, kald } = await styr();
  for (const q of [{ ...send, h: 'stop' }, { ...send, id: '00000000-0000-4000-8000-000000000009' }, { ...send, f: String(Number(send.f) + 1) }, { ...send, s: stop.s }, { ...send, s: '' }, { ...send, s: ['x'] }, {}, undefined]) {
    const r = await kald(q, 'POST'); assert.equal(r.res.kode, 400); assert.equal(r.kald.length, 0);
  }
  const sent = await kald(send, 'POST', { now: () => Number(send.f) + 1 }); assert.equal(sent.res.kode, 410); assert.equal(sent.kald.length, 0);
  const spaerret = await kald(stop, 'POST', { resend: falskResend(() => Response.json({ name: 'restricted_api_key', message: 'x' }, { status: 401 })) });
  assert.equal(spaerret.res.kode, 502); assert.match(spaerret.res.body, /fuld adgang/);
});

// ---------- Siderne ----------
test('formularen står på begge sider med den samme samtykketekst og uden forvalgt felt', () => {
  for (const fil of ['ydelser/seo-aeo-geo.html', 'indsigter/synlig-i-chatgpt-og-ai-soegning.html']) {
    const side = fs.readFileSync(new URL(`../${fil}`, import.meta.url), 'utf8');
    const sektion = /<section class="ending analyse"[\s\S]*?<\/section>/.exec(side)[0];
    assert.ok(sektion.includes(SAMTYKKE), fil); assert.ok(!/checked/.test(sektion)); assert.ok(!/[–—]/.test(sektion));
    assert.match(sektion, /href="\/privacy-policy"/); assert.match(sektion, /href="\/kontakt"/); assert.match(sektion, /inden for to timer/);
    assert.equal(side.split('/assets/analyse.js').length, 2);
    assert.match(side, /<script src="\/assets\/botid\.js" defer><\/script>\n<script src="\/assets\/analyse\.js" defer><\/script>/); // BotID skal være klar først
  }
  // Den selvstændige side har den øverst, og analyse.js skal kunne finde overskriften i boksen
  const egen = fs.readFileSync(new URL('../gratis-seo-analyse.html', import.meta.url), 'utf8');
  const boks = /<div class="analyse ga-kort" id="analyse">[\s\S]*?<\/form>[\s\S]*?<\/div>/.exec(egen)[0];
  assert.ok(boks.includes(SAMTYKKE)); assert.ok(!/checked|[–—]/.test(boks)); assert.match(boks, /<h2[^>]*tabindex="-1">[^<]*<span class="an-frist">inden for to timer/); assert.match(boks, /href="\/privacy-policy"/);
  assert.match(egen, /<script src="\/assets\/botid\.js" defer><\/script>\n<script src="\/assets\/analyse\.js" defer><\/script>/);
  // Forsiden har formularen i kontaktsektionen
  const forside = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const panel = /<div id="analyse">[\s\S]*?<\/form>/.exec(forside)[0];
  assert.ok(panel.includes(SAMTYKKE)); assert.ok(!/checked|[–—]/.test(panel)); assert.match(panel, /href="\/privacy-policy"/); assert.match(panel, /inden for to timer/);
  for (const navn of ['domaene', 'email', 'opfoelgning', 'emne']) assert.match(panel, new RegExp(`name="${navn}"`));
  assert.match(forside, /<script src="\/assets\/botid\.js" defer><\/script>\n<script src="\/assets\/analyse\.js" defer><\/script>/);
  // Browserdelen af BotID er samlet på forhånd og skal passe med pakken på serveren
  const botid = fs.readFileSync(new URL('../assets/botid.js', import.meta.url), 'utf8');
  const { dependencies } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(botid.startsWith(`/* Vercel BotID ${dependencies.botid}, `)); assert.ok(botid.includes('{path:"/api/analyse",method:"POST",advancedOptions:{checkLevel:"basic"}}'));
  assert.ok(!botid.slice(botid.indexOf('*/')).includes('process.env'));
});

test('siden gratis-seo-analyse kan findes, og dens data til Google siger det samme som teksten', () => {
  const rod = new URL('../', import.meta.url); const laes = (fil) => fs.readFileSync(new URL(fil, rod), 'utf8');
  const side = laes('gratis-seo-analyse.html'); const adresse = 'https://www.vantastudio.dk/gratis-seo-analyse';
  assert.ok(side.includes(`<link rel="canonical" href="${adresse}">`)); assert.ok(!/noindex/.test(side)); assert.equal(side.split('<h1').length, 2);
  assert.ok(laes('sitemap.xml').includes(`<loc>${adresse}</loc>`));
  assert.ok(/<title>([^<]*)/.exec(side)[1].length <= 60); assert.ok(/<meta name="description" content="([^"]*)/.exec(side)[1].length <= 155);
  const data = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(side)[1])['@graph'];
  const synlige = [...side.matchAll(/<summary>([^<]*)<\/summary><div class="ans"><p>([^<]*)<\/p>/g)].map((m) => [m[1], m[2]]);
  assert.ok(synlige.length >= 5); assert.deepEqual(data.find((d) => d['@type'] === 'FAQPage').mainEntity.map((q) => [q.name, q.acceptedAnswer.text]), synlige);
  const sider = ['', 'ydelser/', 'loesninger/', 'indsigter/'].flatMap((mappe) => fs.readdirSync(new URL(mappe || '.', rod)).filter((f) => f.endsWith('.html')).map((f) => mappe + f));
  assert.ok(sider.length > 25);
  for (const fil of sider) assert.match(/id="vm-sub-ydelser"[\s\S]*?<\/ul>/.exec(laes(fil))[0], /href="\/gratis-seo-analyse"/, fil);
});

test('eksemplet på analysesiden citerer værktøjets egen måling og siger, at vi har bygget siden', async () => {
  const side = fs.readFileSync(new URL('../gratis-seo-analyse.html', import.meta.url), 'utf8');
  const eksempel = /<section class="sec" id="eksempel">[\s\S]*?<\/section>/.exec(side)[0];
  const data = await grundlag();
  const udenData = { ...data.laest, sider: data.laest.sider.map((s) => ({ ...s, strukturerede: { ...s.strukturerede, virksomhed: false, typer: [], fejl: 0 } })) };
  const maalt = byggFakta({ ...data, hastighed: null, laest: udenData }).find((f) => /^Vi fandt ingen strukturerede data/.test(f.tekst));
  assert.equal(maalt.status, 'problem'); assert.equal(/»([^«]*)«/.exec(eksempel)[1], maalt.tekst);
  assert.match(eksempel, /vi har bygget deres hjemmeside/); assert.match(eksempel, /href="https:\/\/malerfirmaet-kmjuliussen\.dk\/"/); assert.doesNotMatch(eksempel, /[–—]|kunde hos/);
  for (const [, fil] of eksempel.matchAll(/src="\/([^"]*)"/g)) assert.ok(fs.existsSync(new URL(`../${fil}`, import.meta.url)), fil);
});

test('forsiden fortæller, hvem Vanta Studio hjælper, både i Google og for besøgende', () => {
  const side = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const titel = /<title>([^<]*)/.exec(side)[1]; const beskrivelse = /<meta name="description" content="([^"]*)/.exec(side)[1];
  assert.ok(titel.length <= 60 && beskrivelse.length <= 155); assert.match(titel, /mindre virksomheder/); assert.match(beskrivelse, /mindre og mellemstore virksomheder/); assert.doesNotMatch(titel + beskrivelse, /[–—]/);
  for (const felt of ['og', 'twitter']) assert.ok(side.includes(`${felt}:title" content="${titel}"`) && side.includes(`${felt}:description" content="${beskrivelse}"`));
  assert.match(/<h1[^>]*>([^<]*)/.exec(side)[1], /mindre og mellemstore virksomheder/); assert.match(/<div class="info">[\s\S]*?<\/main>/.exec(side)[0], /<p>Mindre og mellemstore virksomheder/);
});

test('Claude får svar, der står langt nede på en side, og får besked, når teksten er afkortet', async () => {
  const data = await grundlag();
  const medTekst = (tekst) => lavOpgave({ ...data, laest: { ...data.laest, sider: data.laest.sider.map((s, i) => (i ? s : { ...s, tekst })) } });
  const langtNede = medTekst(`${'ord '.repeat(1500)}Prisen afhænger af antal sider.`);
  assert.match(langtNede, /Prisen afhænger af antal sider\./);
  assert.doesNotMatch(langtNede, /Teksten er afkortet/);
  assert.match(medTekst('ord '.repeat(4000)), /Teksten er afkortet her/);
});

test('en titel, der kun er lidt for lang, bliver ikke fremstillet som et problem', async () => {
  const data = await grundlag();
  const med = (titel) => byggFakta({ ...data, hastighed: null, laest: { ...data.laest, sider: data.laest.sider.map((s, i) => (i ? s : { ...s, titel })) } }).find((f) => f.tekst.startsWith('Forsidens titel'));
  assert.equal(med('a'.repeat(63)).status, 'godt');
  assert.doesNotMatch(med('a'.repeat(63)).tekst, /plads/);
  assert.equal(med('a'.repeat(80)).status, 'problem');
  assert.match(med('a'.repeat(80)).tekst, /omkring 60/);
});

test('webhotellets standardside bliver ikke analyseret', async () => {
  for (const [titel, tekst] of [['Hosted By One.com | Webhosting made simple', 'This website is under construction. Come back soon.'], ['firma.dk', 'Domænet er parkeret hos os.'], ['Index of /', 'Name Last modified Size']]) {
    const r = await laesHjemmeside('salonsaks.dk', { hent: falskHent({ '/': html(titel, `<p>${tekst} ${'Find your own domain easily. '.repeat(15)}</p>`) }) });
    assert.equal(r.ok, false, titel); assert.match(r.grund, /standardside/);
  }
  const rigtig = await laesHjemmeside('salonsaks.dk', { hent: falskHent({ '/': html('Tømrer i Vejle', `<p>Ny webshop coming soon. ${'Vi bygger tage og terrasser i hele Vejle. '.repeat(30)}</p>`) }) });
  assert.equal(rigtig.ok, true);
});

test('glemte eksempelsider bliver en måling, men tæller ikke med som sider', async () => {
  const sider = (tekst) => ({ ...SIDER, '/': SIDER['/'].replace('</body>', '<a href="/hello-world/">x</a><a href="/index.html">x</a><a href="/tak-for-booking">x</a><a href="/vare-tag/voks/">x</a></body>'),
    '/hello-world/': html('Hello world!', `<p>${tekst}</p>`), '/index.html': SIDER['/'], '/tak-for-booking': html('Tak', '<p>Tak</p>'), '/vare-tag/voks/': html('Voks', '<p>Voks</p>') });
  const data = await grundlag(sider('Welcome to WordPress. This is your first post.'));
  assert.deepEqual(data.laest.eksempelsider, ['/hello-world/']);
  assert.ok(data.fakta.some((f) => f.status === 'problem' && /Eksempeltekst fra WordPress ligger stadig på \/hello-world\//.test(f.tekst)));
  assert.ok(!data.laest.sider.some((s) => /hello|index|tak-for|vare-tag/.test(s.sti)));
  assert.deepEqual((await grundlag(sider('Vores egen historie om salonen.'))).laest.eksempelsider, []);
});

test('testudgaven skriver resultatet i loggen uden kundens mail, og den rigtige udgave gør ikke', async () => {
  const a = opret(); await a.kald(); await a.faerdig();
  const samlet = JSON.parse(a.noter.filter((t) => / resultat /.test(t)).map((t) => t.replace(/^Analyse \w+ resultat \d+: /, '')).join(''));
  assert.equal(samlet.domaene, 'salonsaks.dk'); assert.ok(samlet.fakta.length > 5); assert.ok(samlet.raa.vigtigst.length);
  assert.ok(!a.noter.join('').includes(KUNDE));
  const live = opret({ env: { VERCEL_ENV: 'production', ANALYSE_LIVE: '1' } }); await live.kald(undefined, { headers: { host: 'www.vantastudio.dk', origin: 'https://www.vantastudio.dk' } }); await live.faerdig();
  assert.equal(live.resend.kald.filter((k) => k.sti === '/emails').length, 3);
  assert.deepEqual(live.noter, []);
});

const laes = (krop, titel = 'x') => laesSide({ status: 200, url: 'https://x.dk/', headers: { 'content-type': 'text/html; charset=utf-8' }, krop: Buffer.from(html(titel, krop)) });
test('danske priser bliver genkendt, og en tom kurv gør ikke', () => {
  for (const t of ['Dameklip 399,-', 'Farve fra 1.295,00 kr.', 'Kr. 450', '540 kr', '2 000 kroner', '349 DKK']) assert.equal(laes(`<p>${t} ${ORD}</p>`).priser, true, t);
  for (const t of ['0,00 kr. 0 Kurv', 'Åbent 9-17', 'Siden 1998', 'Ring 98 12 48 60', '0-17 09.30']) assert.equal(laes(`<p>${t} ${ORD}</p>`).priser, false, t);
});

test('opfordringer og gentagne overskrifter tæller ikke som kundespørgsmål', () => {
  assert.deepEqual(laes('<h2>Skal vi se på din opgave?</h2><h2>Har du brug for hjælp?</h2><h2>Hvad koster et nyt tag?</h2><h3>Er træ bedre end metal?</h3>').spoergsmaal, ['Hvad koster et nyt tag?', 'Er træ bedre end metal?']);
  assert.match(laes(`<main><a href="/a">Book bord</a><a href="/b">Overnatning</a><p>Se <a href="/c">her</a>. ${ORD}</p></main>`).tekst, /^Book bord Overnatning\n?Se her\./);
});

test('en intetsigende titel er et problem', async () => {
  const data = await grundlag();
  const status = (titel) => byggFakta({ ...data, hastighed: null, laest: { ...data.laest, sider: data.laest.sider.map((s, i) => (i ? s : { ...s, titel })) } }).find((f) => f.tekst.startsWith('Forsidens titel'));
  for (const t of ['Velkommen - salonsaks.dk', 'Forside | salonsaks.dk', 'salonsaks.dk']) { assert.equal(status(t).status, 'problem', t); assert.match(status(t).tekst, /siger ikke, hvad virksomheden laver/); }
  assert.equal(status('Seest Fysioterapi').status, 'info');
});

test('et råd må bygge på et citat, men kun hvis det står ordret på siden', async () => {
  const data = await grundlag();
  const proev = (citat, fakta = []) => kontroller({ ...data, analyse: { ...structuredClone(GODT_SVAR), vigtigst: [{ overskrift: 'Ret siden', hvorfor: 'Den er gammel.', saadan: 'Skriv en ny.', fakta, citat }] } });
  const god = proev({ sti: '/priser/', tekst: '“Klipning  fra 349 kr.”' });
  assert.equal(god.ok, true); assert.deepEqual(god.analyse.vigtigst[0].citat, { sti: '/priser', tekst: 'Klipning fra 349 kr.' });
  assert.equal(proev({ sti: '/kontakt', tekst: 'Klipning fra 349 kr.' }).analyse.vigtigst[0].citat.sti, '/priser', 'den rigtige side bliver vist');
  const falsk = proev({ sti: '/priser', tekst: 'Klipning fra 99 kr.' });
  assert.equal(falsk.ok, false); assert.match(falsk.fjernet[0].grund, /står ikke på siden/);
  const medMaaling = proev({ sti: '/priser', tekst: 'Klipning fra 99 kr.' }, [data.fakta[0].id]);
  assert.equal(medMaaling.ok, true); assert.equal(medMaaling.analyse.vigtigst[0].citat, null);
});

test('en mail, som Resend ikke har nået at sætte i kø, bliver annulleret i næste forsøg', async () => {
  let afvist = 0;
  const resend = falskResend((k) => (/cancel$/.test(k.sti) && afvist++ < 2 ? Response.json({ name: 'validation_error', message: 'Email is not scheduled' }, { status: 422 }) : null));
  const a = opret({ resend }); await a.kald(); await a.faerdig();
  assert.equal(resend.kald.filter((k) => /1\/cancel$/.test(k.sti)).length, 3);
  assert.deepEqual(a.logs, []);
});

test('tekst, der kun vises på nogle skærme, bliver mærket', () => {
  const tekst = laes(`<main><div class="elementor-section elementor-hidden-tablet elementor-hidden-phone"><p>Herreklip 249,-</p></div><div class="elementor-hidden-desktop elementor-hidden-tablet"><p>Herreklip 250,-</p></div>
    <div class="elementor-hidden-desktop elementor-hidden-tablet elementor-hidden-phone"><p>Gammel tekst</p></div><p class="d-none d-lg-block">Kun stor</p><p class="md:hidden">Kun lille</p><p class="hidden">Uden klasse for skærm</p><p>${ORD}</p></main>`).tekst;
  assert.match(tekst, /\[kun på computer\]\s+Herreklip 249,-\s+\[slut\]\s+\[kun på mobil\]\s+Herreklip 250,-\s+\[slut\]/);
  assert.match(tekst, /\[kun på computer\]\s+Kun stor/); assert.match(tekst, /\[kun på mobil\]\s+Kun lille/);
  assert.doesNotMatch(tekst, /Gammel tekst/);
  assert.deepEqual(laes('<h1 class="elementor-hidden-phone">Priser</h1>').h1, ['Priser']);
});

test('et menukort som billede bliver fundet, og et menuikon gør ikke', () => {
  assert.deepEqual(laes('<nav><img src="/menu.png"></nav><img src="/File/1VinterMenu2027%5B1%5D_kopi.jpg"><img src="/menu-icon.png"><a href="/prisliste.pdf">Priser</a><a href="/menu">Menu</a>').filer, ['prisliste.pdf', '1VinterMenu2027[1]_kopi.jpg']);
});

test('kontrollen fjerner kun den sætning, der er noget galt med', async () => {
  const data = await grundlag();
  const sider = data.laest.sider.map((s, i) => (i ? s : { ...s, tekst: `${s.tekst} Bedømt til 9,8 på booking.com.` }));
  const beskrivelser = data.fakta.find((f) => /^3 af 4 sider mangler en beskrivelse/.test(f.tekst)).id;
  const proev = (tekst, fakta = [beskrivelser]) => {
    const r = kontroller({ ...data, laest: { ...data.laest, sider }, analyse: { ...structuredClone(GODT_SVAR), omraader: GODT_SVAR.omraader.map((o) => (o.omraade === 'hjemmeside' ? { ...o, tekst, fakta } : o)) } });
    return r.analyse.omraader.find((o) => o.omraade === 'hjemmeside')?.tekst;
  };
  assert.equal(proev('Priserne er lette at finde. Det giver 30 % flere kunder.'), 'Priserne er lette at finde.');
  assert.equal(proev('Karakteren fra booking.com er forskellig på to sider.'), 'Karakteren fra booking.com er forskellig på to sider.');
  assert.equal(proev('Se booking.com/ond for mere.'), undefined); assert.equal(proev('Se tripadvisor.com for mere.'), undefined, 'står ikke på siden');
  assert.equal(proev('De fleste af siderne mangler en beskrivelse.'), 'De fleste af siderne mangler en beskrivelse.');
  assert.equal(proev('De fleste af siderne mangler en beskrivelse.', [data.fakta[0].id]), undefined);
});

test('menuens sider går forud for sider, der kun ligner noget vigtigt', async () => {
  const punkter = Array.from({ length: 12 }, (_, i) => `/emne-${i + 1}`);
  const forside = SIDER['/'].replace('</nav>', `${punkter.map((p) => `<a href="${p}">x</a>`).join('')}</nav>`).replace('</body>', '<a href="/bookingforespoergsel">x</a><a href="/firmabestilling">x</a></body>');
  const l = await laesHjemmeside('salonsaks.dk', { hent: falskHent({ ...SIDER, '/': forside, ...Object.fromEntries([...punkter, '/bookingforespoergsel', '/firmabestilling'].map((p) => [p, html(p, `<p>${p} ${ORD}</p>`)])) }) });
  const stier = l.sider.map((s) => s.sti);
  assert.equal(stier.length, 14); assert.ok(stier.includes('/kontakt') && stier.includes('/priser') && stier.includes('/emne-9')); assert.ok(!stier.includes('/firmabestilling'));
});
