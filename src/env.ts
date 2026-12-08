export interface Env {
  DB: D1Database;
  GATEWAY: DurableObjectNamespace;
  DISPO: DurableObjectNamespace;
  DISCORD_APPLICATION_ID: string;
  DISCORD_PUBLIC_KEY: string;
  DISCORD_GUILD_ID: string;
  /** Secret: Bot-Token aus dem Discord Developer Portal */
  DISCORD_BOT_TOKEN: string;
  /** Secret: OAuth2 Client Secret (Discord Developer Portal → OAuth2) für den Dispo-Login */
  DISCORD_CLIENT_SECRET: string;
  /** Rolle Leitstelle (Dispo) */
  DISPO_LEITSTELLE_ROLE: string;
}
