import type { Env } from "./env";
import { hasPerm, Perm, type Interaction } from "./discord";

/** Einstellungen, die man mit /einstellungen setzen kann (Schlüssel → Beschreibung). */
export const CONFIG_KEYS = {
  akten_forum: "Forum für die Personalakten",
  rang_log: "Log für Up-/Downranks, Einstellungen und Dienstnummern",
  warn_log: "Log für Warns und Teamkicks",
  ausbildung_log: "Log für Ausbildungen",
  log_kanal: "Log für Tickets und Bewerbungen",
  bewerbung_kanal: "Kanal, in dem neue Bewerbungen geprüft werden",
  lehrgang_kanal: "Kanal, in dem Lehrgang-Anträge für Ausbilder landen",
  abmeldung_kanal: "Kanal für Abmeldungen",
  ticket_kategorie: "Standard-Kategorie für Tickets",
  hd_ping_rolle: "Rolle, die ab 3 aktiven Warns gepingt wird",
  teamkick_rolle: "Rolle, die man nach einem Teamkick bekommt (optional)",
  bewerbung_rolle: "Rolle bei angenommener Bewerbung (optional)",
  dn_max: "Höchste Dienstnummer (Standard 100)",
  nickname: "Nickname automatisch setzen (an/aus)",
  schicht_leaderboard: "Kanal des Schicht-Leaderboards",
  schicht_quote: "Schicht-Quote in Minuten pro Woche",
} as const;

/** Wer was darf: Listen von Rollen-IDs (JSON) unter perm_<bereich>. Admins dürfen immer alles. */
export const BEREICH_RECHTE = {
  personal: "Personal (Einstellen, Up-/Downrank, Warn, Teamkick, Akten)",
  ausbildung: "Ausbildungen eintragen/entziehen",
  team: "Tickets und Bewerbungen bearbeiten",
  schicht: "Schichten erfassen (leer = alle)",
  leitstelle: "Dispo: Leitstelle (zusätzlich zur festen Leitstellen-Rolle)",
  dispo: "Dispo: Wachleitung (Fahrzeuge anlegen, Fahrzeugführer einteilen)",
} as const;
export type RechteBereich = keyof typeof BEREICH_RECHTE;

// Kleiner Zwischenspeicher, damit nicht jede Interaktion die Datenbank fragt.
const TTL = 60_000;
const cache = new Map<string, { at: number; cfg: Record<string, string> }>();

export async function getConfig(env: Env, guildId: string): Promise<Record<string, string>> {
  const hit = cache.get(guildId);
  if (hit && Date.now() - hit.at < TTL) return { ...hit.cfg };
  const { results } = await env.DB.prepare("SELECT key, value FROM config WHERE guild_id = ?").bind(guildId).all<{ key: string; value: string }>();
  const cfg: Record<string, string> = {};
  for (const r of results) cfg[r.key] = r.value;
  cache.set(guildId, { at: Date.now(), cfg });
  return { ...cfg };
}

export async function setConfig(env: Env, guildId: string, key: string, value: string | null) {
  if (value === null) {
    await env.DB.prepare("DELETE FROM config WHERE guild_id = ? AND key = ?").bind(guildId, key).run();
  } else {
    await env.DB.prepare(
      "INSERT INTO config (guild_id, key, value) VALUES (?, ?, ?) ON CONFLICT(guild_id, key) DO UPDATE SET value = excluded.value",
    ).bind(guildId, key, value).run();
  }
  const hit = cache.get(guildId);
  if (hit) {
    if (value === null) delete hit.cfg[key];
    else hit.cfg[key] = value;
  }
}

export function rolesOf(cfg: Record<string, string>, bereich: RechteBereich): string[] {
  try {
    return JSON.parse(cfg[`perm_${bereich}`] ?? "[]");
  } catch {
    return [];
  }
}

export function isAdmin(i: Interaction): boolean {
  return (BigInt(i.member?.permissions ?? "0") & Perm.ADMINISTRATOR) !== 0n;
}

/** Darf diese Person den Bereich benutzen? (Admin / Server verwalten immer) */
export function darf(i: Interaction, cfg: Record<string, string>, bereich: RechteBereich): boolean {
  if (hasPerm(i, Perm.MANAGE_GUILD)) return true;
  const roles = rolesOf(cfg, bereich);
  if (bereich === "schicht" && !roles.length) return true;
  return roles.some((r) => (i.member?.roles ?? []).includes(r));
}

/** Kompatibel zu Tickets/Bewerbungen/Schicht aus dem Verwaltungsbot. */
export function isTeam(i: Interaction, cfg: Record<string, string>): boolean {
  return darf(i, cfg, "team") || darf(i, cfg, "personal");
}

export function teamRoles(cfg: Record<string, string>): string[] {
  return rolesOf(cfg, "team");
}
