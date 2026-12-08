export interface Env {
  DB: D1Database;
  GATEWAY: DurableObjectNamespace;
  DISCORD_APPLICATION_ID: string;
  DISCORD_PUBLIC_KEY: string;
  DISCORD_GUILD_ID: string;
  /** Secret: Bot-Token aus dem Discord Developer Portal */
  DISCORD_BOT_TOKEN: string;
}
