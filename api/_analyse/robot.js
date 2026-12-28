// Vercel BotID: en usynlig kontrol af, om bestillingen kommer fra en rigtig browser.
// Browserdelen ligger i assets/botid.js. Niveauet "basic" er gratis og skal stå begge steder.
import { checkBotId } from "botid/server";

// Uden isDevelopment: false siger BotID "menneske" til alle, hvis NODE_ENV ikke er sat på serveren
const spoergBotId = () => checkBotId({ advancedOptions: { checkLevel: "basic" }, developmentOptions: { isDevelopment: false } });

/** true er en robot, false er et menneske, og null betyder, at BotID ikke gav et svar. */
export async function erRobot(spoerg = spoergBotId, { ventetid = 5_000, log } = {}) {
  let ur;
  try {
    const svar = await Promise.race([
      spoerg(),
      new Promise((_, afvis) => { ur = setTimeout(() => afvis(new Error("intet svar i tide")), ventetid); }),
    ]);
    if (typeof svar?.isBot !== "boolean") throw new Error("ugyldigt svar");
    return svar.isBot;
  } catch (fejl) {
    log?.("Analyse", "botfilter", fejl?.message);
    return null;
  } finally { clearTimeout(ur); }
}
