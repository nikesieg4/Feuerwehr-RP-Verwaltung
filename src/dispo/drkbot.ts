import type { DispoEnv } from "./env";

/**
 * Liest die Daten des DRK-Bots (Repo drk-rp-verwaltung) aus dessen D1.
 * Eingestellt wird dort mit /einstellungen berechtigung bereich:Dispo: Leitung bzw. Dispo: Zugang.
 */
export interface DrkZugang {
  guild: string;
  leitung: string[];
  zugang: string[];
  /** Aus dem Bot: dann dürfen auch alle mit Dienstnummer rein */
  bot: boolean;
}

const ids = (s?: string) => (s ?? "").split(/[,\s]+/).map((x) => x.trim()).filter(Boolean);

function rollen(json: string | undefined): string[] {
  try {
    return (JSON.parse(json ?? "[]") as { id: string }[]).map((r) => r.id);
  } catch {
    return [];
  }
}

/** Dispo-Einstellungen aus dem DRK-Bot, sonst die alten Secrets, sonst null (noch nicht eingerichtet). */
export async function drkZugang(env: DispoEnv): Promise<DrkZugang | null> {
  if (env.DB_DRK) {
    try {
      const { results } = await env.DB_DRK.prepare("SELECT guild_id, key, value FROM config WHERE key IN ('perm_dispo_leitung', 'perm_dispo_zugang')")
        .all<{ guild_id: string; key: string; value: string }>();
      const wert = (k: string) => rollen(results.find((r) => r.key === k)?.value);
      const z = { guild: results[0]?.guild_id ?? "", leitung: wert("perm_dispo_leitung"), zugang: wert("perm_dispo_zugang"), bot: true };
      if (z.guild && (z.leitung.length || z.zugang.length)) return z;
    } catch (err) {
      console.error("DRK-Bot-Datenbank nicht lesbar", err); // z. B. vor dem ersten Deploy des Bots
    }
  }
  if (!env.DRK_GUILD_ID) return null;
  return { guild: env.DRK_GUILD_ID, leitung: ids(env.DRK_ROLLE_LEITUNG), zugang: ids(env.DRK_ROLLE_MITGLIED), bot: false };
}

export interface DrkPerson { user_id: string; name: string | null; nummer: number }
export const drkName = (p: DrkPerson) => `${String(p.nummer).padStart(2, "0")} | ${p.name ?? "Unbekannt"}`;

export async function drkPerson(env: DispoEnv, guild: string, uid: string): Promise<DrkPerson | null> {
  if (!env.DB_DRK) return null;
  return env.DB_DRK.prepare("SELECT user_id, name, nummer FROM dienstnummern WHERE guild_id = ? AND user_id = ?").bind(guild, uid).first<DrkPerson>();
}

/** Alle mit Dienstnummer, für die Besatzungs-Auswahl. */
export async function drkPersonal(env: DispoEnv): Promise<{ id: string; name: string }[]> {
  if (!env.DB_DRK) return [];
  const { results } = await env.DB_DRK.prepare("SELECT user_id, name, nummer FROM dienstnummern ORDER BY nummer").all<DrkPerson>();
  return results.map((p) => ({ id: p.user_id, name: drkName(p) }));
}
