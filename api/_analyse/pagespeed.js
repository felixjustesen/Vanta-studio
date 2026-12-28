// Googles egen hastighedstest af mobiludgaven. Uden nøgle bliver hastigheden
// ikke målt, og så skriver analysen heller ikke noget om den.
export async function maalHastighed(adresse, { noegle, fetchImpl = fetch, timeoutMs = 80_000 } = {}) {
  if (!noegle) return { maalt: false, grund: "Hastigheden er ikke målt, fordi PAGESPEED_API_KEY mangler." };
  const url = new URL("https://www.googleapis.com/pagespeedonline/v5/runPagespeed");
  url.search = new URLSearchParams({ url: adresse, strategy: "mobile", category: "performance", key: noegle });
  try {
    const svar = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!svar.ok) return { maalt: false, grund: `Hastigheden er ikke målt. Google PageSpeed svarede ${svar.status}.` };
    const resultat = (await svar.json()).lighthouseResult;
    const score = resultat?.categories?.performance?.score;
    if (typeof score !== "number") return { maalt: false, grund: "Hastigheden er ikke målt. Google PageSpeed gav intet resultat." };
    const lcp = resultat.audits?.["largest-contentful-paint"]?.numericValue;
    return { maalt: true, score: Math.round(score * 100), lcp: typeof lcp === "number" ? lcp : null };
  } catch {
    return { maalt: false, grund: "Hastigheden er ikke målt. Google PageSpeed svarede ikke i tide." };
  }
}
