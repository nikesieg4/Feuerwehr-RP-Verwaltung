/** Umgebung der beiden Dispo-Worker (dispo-system = Feuerwehr, dispo-system-drk = DRK). */
export type Org = "fw" | "drk";

export interface DispoEnv {
  /** Live-System (Durable Object). Im DRK-Worker ist das eine Bindung an den Feuerwehr-Worker. */
  DISPO: DurableObjectNamespace;
  /** "fw" oder "drk" (aus der wrangler-Konfiguration) */
  DISPO_ORG: Org;
  DISCORD_APPLICATION_ID: string;
  /** Secret: OAuth2 Client Secret der Discord-Anwendung */
  DISCORD_CLIENT_SECRET: string;

  // ---- nur Feuerwehr ----
  DB?: D1Database;
  DISCORD_GUILD_ID?: string;
  DISCORD_BOT_TOKEN?: string;
  DISPO_LEITSTELLE_ROLE?: string;

  /** Datenbank des DRK-Bots (Repo drk-rp-verwaltung): Dispo-Rollen und Dienstnummern. Nur lesen. */
  DB_DRK?: D1Database;

  // ---- nur DRK: alte Secrets, gelten nur, solange im DRK-Bot keine Dispo-Rolle eingestellt ist ----
  /** Server-ID des DRK-Discords */
  DRK_GUILD_ID?: string;
  /** Rollen-ID(s), die sich anmelden dürfen (mehrere mit Komma trennen) */
  DRK_ROLLE_MITGLIED?: string;
  /** Rollen-ID(s) der DRK-Leitung: Fahrzeuge anlegen, Fahrzeugführer eintragen */
  DRK_ROLLE_LEITUNG?: string;
}
