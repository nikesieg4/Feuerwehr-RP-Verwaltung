import type { Env } from "./env";
import { discord } from "./discord";
import { AUSBILDUNGEN, LAUFBAHNEN, RAENGE, type Ausbildung, type Rang } from "./content";

export interface GuildRole {
  id: string;
  name: string;
  position: number;
  managed: boolean;
  permissions: string;
}
export interface Member {
  user: { id: string; username: string; global_name?: string | null; bot?: boolean };
  nick?: string | null;
  roles: string[];
}

// Rollen ändern sich selten: 5 Minuten pro Isolate merken (spart Discord-Anfragen, keine D1).
const roleCache = new Map<string, { at: number; roles: GuildRole[] }>();
export async function guildRoles(env: Env, guildId: string, fresh = false): Promise<GuildRole[]> {
  const hit = roleCache.get(guildId);
  if (!fresh && hit && Date.now() - hit.at < 300_000) return hit.roles;
  const roles = await discord<GuildRole[]>(env, "GET", `/guilds/${guildId}/roles`);
  roleCache.set(guildId, { at: Date.now(), roles });
  return roles;
}

const norm = (s: string) => s.trim().toLowerCase();

/** Rolle eines Dienstgrads: Name beginnt mit "KURZ »" (z. B. "BM » [Brandmeister]"). */
export function rankRole(roles: GuildRole[], r: Rang): GuildRole | undefined {
  return roles.find((x) => norm(x.name).startsWith(`${norm(r.kurz)} »`)) ?? roles.find((x) => norm(x.name).includes(`[${norm(r.name)}]`));
}
export function laufbahnRole(roles: GuildRole[], name: string): GuildRole | undefined {
  return roles.find((x) => norm(x.name) === norm(name));
}
/** Rolle einer Ausbildung: Name beginnt mit "[KURZ]". */
export function ausbildungRole(roles: GuildRole[], a: Ausbildung): GuildRole | undefined {
  return roles.find((x) => norm(x.name).startsWith(`[${norm(a.kurz)}]`));
}

/** Höchster Dienstgrad (Index in RAENGE) anhand der Discord-Rollen, -1 = keiner. */
export function rankFromRoles(roles: GuildRole[], memberRoles: string[]): number {
  let best = -1;
  RAENGE.forEach((r, idx) => {
    const role = rankRole(roles, r);
    if (role && memberRoles.includes(role.id)) best = idx;
  });
  return best;
}

/** Alle Rang- und Laufbahn-Rollen-IDs (für "alte Ränge entfernen"). */
export function allRankRoleIds(roles: GuildRole[]): Set<string> {
  const ids = new Set<string>();
  for (const r of RAENGE) {
    const x = rankRole(roles, r);
    if (x) ids.add(x.id);
  }
  for (const l of LAUFBAHNEN) {
    const x = laufbahnRole(roles, l);
    if (x) ids.add(x.id);
  }
  return ids;
}

export function ausbildungenFromRoles(roles: GuildRole[], memberRoles: string[]): Ausbildung[] {
  return AUSBILDUNGEN.filter((a) => {
    const r = ausbildungRole(roles, a);
    return r && memberRoles.includes(r.id);
  });
}

export async function getMember(env: Env, guildId: string, uid: string): Promise<Member | null> {
  try {
    return await discord<Member>(env, "GET", `/guilds/${guildId}/members/${uid}`);
  } catch {
    return null;
  }
}

/** Position der höchsten Rolle des Bots (er kann nur Rollen darunter vergeben). */
export async function botTop(env: Env, guildId: string, roles: GuildRole[]): Promise<number> {
  const me = await getMember(env, guildId, env.DISCORD_APPLICATION_ID);
  return Math.max(0, ...(me?.roles ?? []).map((id) => roles.find((r) => r.id === id)?.position ?? 0));
}
