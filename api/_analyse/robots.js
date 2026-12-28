// Læser robots.txt efter samme regler som søgemaskinerne (RFC 9309):
// den mest præcise gruppe gælder, og den længste regel vinder.
export function laesRobots(tekst) {
  const grupper = [];
  const sitemaps = [];
  let gruppe = null;
  let iRegler = false;
  for (const raa of String(tekst || "").replace(/^\uFEFF/, "").split(/\r\n?|\n/)) {
    const linje = raa.replace(/#.*$/, "").trim();
    const kolon = linje.indexOf(":");
    if (kolon < 1) continue;
    const felt = linje.slice(0, kolon).trim().toLowerCase();
    const vaerdi = linje.slice(kolon + 1).trim();
    if (felt === "sitemap") { if (vaerdi) sitemaps.push(vaerdi); continue; }
    if (felt === "user-agent") {
      if (!gruppe || iRegler) { gruppe = { agenter: [], regler: [] }; grupper.push(gruppe); iRegler = false; }
      gruppe.agenter.push(vaerdi.toLowerCase());
    } else if ((felt === "allow" || felt === "disallow") && gruppe) {
      iRegler = true;
      if (vaerdi) gruppe.regler.push({ tillad: felt === "allow", sti: vaerdi });
    }
  }
  return { grupper, sitemaps };
}

function passer(regel, sti) {
  const slut = regel.endsWith("$");
  const dele = (slut ? regel.slice(0, -1) : regel).split("*");
  let plads = 0;
  for (let i = 0; i < dele.length; i++) {
    const fundet = i === 0 ? (sti.startsWith(dele[0]) ? 0 : -1) : sti.indexOf(dele[i], plads);
    if (fundet < 0) return false;
    plads = fundet + dele[i].length;
  }
  if (!slut || plads === sti.length) return true;
  return dele.length > 1 && sti.endsWith(dele.at(-1));
}

export function erTilladt(robots, robot, sti = "/") {
  const navn = robot.toLowerCase();
  const egne = robots.grupper.filter((g) => g.agenter.includes(navn));
  const regler = (egne.length ? egne : robots.grupper.filter((g) => g.agenter.includes("*"))).flatMap((g) => g.regler);
  let bedst = null;
  for (const regel of regler) {
    if (!passer(regel.sti, sti)) continue;
    if (!bedst || regel.sti.length > bedst.sti.length || (regel.sti.length === bedst.sti.length && regel.tillad)) bedst = regel;
  }
  return bedst ? bedst.tillad : true;
}
