import type { DispoEnv } from "./env";
import { handleDispo } from "./routes";

/** Worker "dispo-system-drk": DRK-Oberfläche, hängt am Live-System des Worker "dispo-system". */
export default {
  fetch: (req: Request, env: DispoEnv) => handleDispo(req, env),
} satisfies ExportedHandler<DispoEnv>;
