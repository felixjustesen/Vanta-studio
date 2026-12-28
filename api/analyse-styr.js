// "Send nu" og "Stop mailen" fra mailen til Vanta Studio. Linket viser først en
// side med en knap, fordi mailprogrammer selv kan finde på at åbne links.
import { lavResend } from "./_analyse/resend.js";
import { laesStyrLink } from "./_analyse/signatur.js";
import { erLive } from "./_analyse/job.js";
import { esc, INTERN } from "./_analyse/mail.js";
import { klokken, MINUT } from "./_analyse/tid.js";

const tekster = (test) => ({
  send: {
    titel: "Send analysen nu?", knap: "Send nu",
    tekst: test ? `Så bliver den sendt til ${INTERN} om cirka et minut. Det er en test, så kunden får den ikke.` : "Så får kunden mailen om cirka et minut.",
    faerdig: ["Mailen er på vej", "Den bliver sendt om cirka et minut."],
  },
  stop: {
    titel: "Stop mailen?", knap: "Stop mailen",
    tekst: test ? "Så bliver den ikke sendt. Det kan ikke fortrydes. Det er en test, så kunden venter ikke på den." : "Så får kunden ikke analysen. Det kan ikke fortrydes, så skriv selv til kunden bagefter.",
    faerdig: ["Mailen er stoppet", test ? "Den bliver ikke sendt." : "Kunden får den ikke. Husk selv at skrive til kunden."],
  },
});

const side = (titel, tekst, knap = "") => `<!doctype html><html lang="da"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(titel)} | Vanta Studio</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#000;color:#fff;font:16px/1.6 Inter,system-ui,Arial,sans-serif}main{max-width:460px;padding:32px;text-align:center}h1{margin:0 0 14px;font:300 36px/1.15 Fraunces,Georgia,serif}p{margin:0 0 28px;color:rgba(255,255,255,.8)}button{padding:15px 30px;border:0;border-radius:999px;background:#fff;color:#000;font:600 15px Inter,system-ui,Arial,sans-serif;cursor:pointer}button:focus-visible{outline:2px solid #fff;outline-offset:4px}</style></head><body><main><h1>${esc(titel)}</h1><p>${esc(tekst)}</p>${knap ? `<form method="post"><button type="submit">${esc(knap)}</button></form>` : ""}</main></body></html>`;

function forklar(fejl) {
  if (fejl.navn === "restricted_api_key" || [401, 403].includes(fejl.status)) return "Nøglen til Resend har ikke lov til at ændre planlagte mails. Den skal have fuld adgang. Du kan også gøre det direkte i Resend.";
  if ([400, 404, 409, 422].includes(fejl.status)) return "Mailen er allerede sendt eller stoppet.";
  return "Resend svarede ikke som ventet. Prøv igen om lidt, eller gør det direkte i Resend.";
}

export function lavStyrHandler({ env = process.env, now = Date.now, fetchImpl = (...a) => fetch(...a), vent } = {}) {
  return async function handler(req, res) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("X-Robots-Tag", "noindex");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    if (!["GET", "HEAD", "POST"].includes(req.method)) return res.status(405).send(side("Det kan du ikke her", "Brug linket fra mailen."));

    const valg = env.RESEND_API_KEY ? laesStyrLink(req.query, env.RESEND_API_KEY) : null;
    if (!valg) return res.status(400).send(side("Linket virker ikke", "Det er ændret eller for gammelt. Åbn linket fra mailen igen."));
    const t = tekster(!erLive(env))[valg.handling];
    if (now() > valg.frist) return res.status(410).send(side("Det er for sent", `Fristen var kl. ${klokken(valg.frist)}, så mailen er allerede sendt eller stoppet.`));
    if (req.method !== "POST") return res.status(200).send(side(t.titel, t.tekst, t.knap));

    const resend = lavResend({ noegle: env.RESEND_API_KEY, fetchImpl, ...(vent ? { vent } : {}) });
    try {
      if (valg.handling === "stop") await resend.annuller(valg.id);
      else await resend.flyt(valg.id, now() + MINUT);
    } catch (fejl) {
      return res.status(502).send(side("Det lykkedes ikke", forklar(fejl)));
    }
    return res.status(200).send(side(...t.faerdig));
  };
}

export default lavStyrHandler();
