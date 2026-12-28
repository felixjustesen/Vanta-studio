// Lofter, der gælder på tværs af servere, uden en database: Hver bestilling lægger en
// sikkerhedsmail i kø hos Resend, før analysen begynder. Dem tæller vi for det seneste døgn.
import { erBestilling } from "./mail.js";
import { MINUT } from "./tid.js";

const DOEGN = 24 * 60 * MINUT;
const MAX_OPSLAG = 5; // 100 mails i hvert

/** Mailadresserne på det seneste døgns bestillinger, én for hver bestilling. */
export async function doegnetsBestillinger({ resend, test, nu }) {
  const adresser = [];
  let brugt = null;
  let efter;
  for (let i = 0; i < MAX_OPSLAG; i++) {
    const svar = await resend.liste(efter);
    brugt ??= svar.brugt;
    const mails = svar.data || [];
    for (const mail of mails) {
      if (nu - Date.parse(mail.created_at) >= DOEGN) return { adresser, brugt }; // de nyeste står først
      if (erBestilling(mail, test)) adresser.push(String([mail.reply_to].flat()[0] || "").toLowerCase());
    }
    if (!svar.has_more || !mails.length) break;
    efter = mails.at(-1).id;
  }
  return { adresser, brugt };
}
