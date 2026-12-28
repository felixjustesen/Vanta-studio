// Browserdelen af Vercel BotID. Den bliver samlet til assets/botid.js, fordi siden ikke har et byggetrin.
// Kommandoen står øverst i den færdige fil. Niveauet skal være det samme som i api/_analyse/robot.js.
import { initBotId } from "botid/client/core";

initBotId({ protect: [{ path: "/api/analyse", method: "POST", advancedOptions: { checkLevel: "basic" } }] });
