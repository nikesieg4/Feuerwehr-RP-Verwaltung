import type { DispoEnv } from "./env";
import { handleDispo } from "./routes";
export { Dispo } from "./do";

/** Worker "dispo-system": Feuerwehr-Dispo, enthält das Live-System für Feuerwehr und DRK. */
export default {
  fetch: (req: Request, env: DispoEnv) => handleDispo(req, env),
} satisfies ExportedHandler<DispoEnv>;
