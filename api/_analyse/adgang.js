// Fælles tjek for analysens to adresser: Kommer kaldet fra vores egen side?
const EGNE = /^(?:(?:www\.)?vantastudio\.dk|vanta-studio[a-z0-9-]*\.vercel\.app)$/;

export const header = (req, navn) => {
  const v = req.headers?.[navn];
  return typeof v === "string" ? v : "";
};

/** Adressen på den udgave af siden, der bliver brugt, for eksempel testudgaven. Ellers null. */
export function egenAdresse(req, env) {
  const vaert = header(req, "host").toLowerCase();
  if (EGNE.test(vaert)) return `https://${vaert}`;
  if (!env.VERCEL && /^localhost(:\d+)?$/.test(vaert)) return `http://${vaert}`; // lokal udvikling
  return null;
}
