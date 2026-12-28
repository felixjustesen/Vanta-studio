// Tidspunkter vises altid i dansk tid, uanset hvor serveren eller den besøgende er.
export const MINUT = 60_000;
export const FRIST_MINUTTER = 120;

const dele = (dato, valg) => Object.fromEntries(
  new Intl.DateTimeFormat("da-DK", { timeZone: "Europe/Copenhagen", hourCycle: "h23", ...valg })
    .formatToParts(new Date(dato))
    .map((d) => [d.type, d.value]),
);

/** "16:45" */
export function klokken(dato) {
  const d = dele(dato, { hour: "2-digit", minute: "2-digit" });
  return `${d.hour}:${d.minute}`;
}

/** "28. december 2026" */
export function datoTekst(dato) {
  const d = dele(dato, { day: "numeric", month: "long", year: "numeric" });
  return `${d.day}. ${d.month} ${d.year}`;
}

const dag = (dato) => {
  const d = dele(dato, { year: "numeric", month: "2-digit", day: "2-digit" });
  return `${d.year}-${d.month}-${d.day}`;
};

/** "kl. 16:45", eller "kl. 00:30 i nat", når fristen falder efter midnat */
export function fristTekst(frist, nu) {
  return `kl. ${klokken(frist)}${dag(frist) === dag(nu) ? "" : " i nat"}`;
}

/**
 * Fristen er to timer frem i hele minutter. Den besøgendes viste tid bruges,
 * hvis den passer, så siden og mailen aldrig siger to forskellige klokkeslæt.
 */
export function vaelgFrist(oensket, nu) {
  if (Number.isSafeInteger(oensket) && oensket % MINUT === 0
    && oensket >= nu + (FRIST_MINUTTER - 10) * MINUT
    && oensket <= nu + (FRIST_MINUTTER + 1) * MINUT) return oensket;
  return Math.floor(nu / MINUT) * MINUT + FRIST_MINUTTER * MINUT;
}
