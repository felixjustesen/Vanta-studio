// Lille klient til Resend: send (også på et bestemt tidspunkt), flyt, annullér og se de seneste mails.
export class ResendFejl extends Error {
  constructor(status, navn, besked) {
    super(besked || navn || `Resend svarede ${status}`);
    this.status = status;
    this.navn = navn || "";
  }
}

export function lavResend({ noegle, fetchImpl = fetch, vent = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  async function kald(sti, { method = "POST", body, idempotens, laes = (data) => data } = {}) {
    for (let forsoeg = 0; ; forsoeg++) {
      let svar;
      try {
        svar = await fetchImpl(`https://api.resend.com${sti}`, {
          method,
          headers: { Authorization: `Bearer ${noegle}`, "Content-Type": "application/json", ...(idempotens ? { "Idempotency-Key": idempotens } : {}) },
          ...(body ? { body: JSON.stringify(body) } : {}),
          signal: AbortSignal.timeout(10_000),
        });
      } catch {
        if (forsoeg < 2) { await vent(500 * 2 ** forsoeg); continue; }
        throw new ResendFejl(0, "netvaerk", "Ingen forbindelse til Resend");
      }
      const data = await svar.json().catch(() => ({}));
      if (svar.ok) return laes(data, svar);
      const kanProevesIgen = svar.status >= 500 || (svar.status === 429 && !/quota/.test(data.name || ""));
      if (kanProevesIgen && forsoeg < 2) { await vent(500 * 2 ** forsoeg); continue; }
      throw new ResendFejl(svar.status, data.name, data.message);
    }
  }
  return {
    /** `idempotens` gør, at samme mail aldrig bliver sendt to gange, selv ved et nyt forsøg */
    send: ({ idempotens, sendes, ...mail }) => kald("/emails", { idempotens, body: { ...mail, ...(sendes ? { scheduled_at: new Date(sendes).toISOString() } : {}) } }),
    flyt: (id, sendes) => kald(`/emails/${encodeURIComponent(id)}`, { method: "PATCH", body: { scheduled_at: new Date(sendes).toISOString() } }),
    annuller: (id) => kald(`/emails/${encodeURIComponent(id)}/cancel`),
    /** De nyeste 100 mails. `brugt` er dagens antal, som Resend kun oplyser på gratisplanen. */
    liste: (efter) => kald(`/emails?limit=100${efter ? `&after=${encodeURIComponent(efter)}` : ""}`, { method: "GET", laes: (data, svar) => ({ ...data, brugt: svar.headers.get("x-resend-daily-quota") }) }),
  };
}
