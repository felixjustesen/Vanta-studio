// Vanta Studio: "Få en gratis analyse af din hjemmeside senest kl. xx:xx".
// Klokkeslættet er altid to timer frem i dansk tid og bliver låst, når man bestiller.
(function () {
  var boks = document.getElementById("analyse");
  if (!boks || !window.fetch) return;
  var form = boks.querySelector("form");
  var titel = boks.querySelector("h2");
  var fristFelt = boks.querySelector(".an-frist");
  var tekst = boks.querySelector(".an-tekst");
  var knap = form.querySelector(".an-send");
  var status = form.querySelector(".an-status");
  var felter = form.elements;
  var MINUT = 60000;
  var frist = 0;
  var ur = null;

  var tid = new Intl.DateTimeFormat("da-DK", { timeZone: "Europe/Copenhagen", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  var dag = new Intl.DateTimeFormat("da-DK", { timeZone: "Europe/Copenhagen", year: "numeric", month: "2-digit", day: "2-digit" });
  function klokken(t) {
    var d = {};
    tid.formatToParts(t).forEach(function (del) { d[del.type] = del.value; });
    return d.hour + ":" + d.minute;
  }

  function vis() {
    var nu = Date.now();
    var ny = Math.floor(nu / MINUT) * MINUT + 120 * MINUT;
    if (ny !== frist) {
      frist = ny;
      var kl = document.createElement("b");
      kl.textContent = "kl. " + klokken(frist);
      fristFelt.textContent = "senest ";
      fristFelt.appendChild(kl);
      if (dag.format(frist) !== dag.format(nu)) fristFelt.appendChild(document.createTextNode(" i nat"));
    }
    clearTimeout(ur);
    ur = setTimeout(vis, MINUT - (nu % MINUT) + 20);
  }
  function stop() { clearTimeout(ur); ur = null; }
  vis();
  // En fane i baggrunden kan have sovet: ret klokken, når den bliver vist igen
  document.addEventListener("visibilitychange", function () { if (!document.hidden && ur) vis(); });

  function fejl(besked, felt) {
    status.textContent = besked;
    if (felt) { felt.setAttribute("aria-invalid", "true"); felt.focus(); }
  }
  [felter.domaene, felter.email].forEach(function (felt) {
    felt.addEventListener("input", function () { felt.removeAttribute("aria-invalid"); status.textContent = ""; });
  });

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    if (knap.disabled) return;
    status.textContent = "";
    if (!/[^\s.]\.[^\s.]/.test(felter.domaene.value)) return fejl("Skriv domænet på din hjemmeside, for eksempel firma.dk.", felter.domaene);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(felter.email.value.trim())) return fejl("Skriv en gyldig mailadresse, så vi kan sende analysen.", felter.email);

    stop();
    knap.disabled = true;
    knap.textContent = "Bestiller analysen …";
    fetch("/api/analyse", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ domaene: felter.domaene.value, email: felter.email.value.trim(), opfoelgning: felter.opfoelgning.checked, emne: felter.emne.value, frist: frist })
    }).then(function (svar) {
      return svar.json().catch(function () { return {}; });
    }).then(function (svar) {
      if (!svar.ok) throw { besked: svar.error, felt: felter[svar.felt] };
      boks.classList.add("bestilt");
      titel.textContent = "Tak, vi er i gang med " + svar.domaene;
      tekst.textContent = "Du får analysen på mail senest " + svar.frist + ". Kig i uønsket post, hvis den ikke er kommet til den tid.";
      titel.focus();
    }).catch(function (f) {
      knap.disabled = false;
      knap.textContent = "Send mig analysen";
      vis();
      fejl((f && f.besked) || "Analysen kunne ikke bestilles. Prøv igen, eller skriv til kontakt@vantastudio.dk.", f && f.felt);
    });
  });
})();
