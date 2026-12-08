import type { Env } from "../env";
import { Colors, discord } from "../discord";
import { BRAND, RAENGE, rangIndex } from "../content";
import { dnText } from "./personal";

interface Row {
  user_id: string;
  name: string;
  dienstnummer: number | null;
  fahrzeug: string | null;
  rang: string;
}

async function aktive(env: Env, guildId: string): Promise<Row[]> {
  const { results } = await env.DB.prepare("SELECT user_id, name, dienstnummer, fahrzeug, rang FROM personal WHERE guild_id = ? AND status = 'aktiv'")
    .bind(guildId).all<Row>();
  return results;
}

function chunk(lines: string[], title: string, footer: string): Record<string, unknown>[] {
  const parts: string[] = [];
  let cur = "";
  for (const l of lines) {
    if (cur.length + l.length + 1 > 3900) {
      parts.push(cur);
      cur = "";
    }
    cur += (cur ? "\n" : "") + l;
  }
  parts.push(cur || "*Noch niemand eingetragen.*");
  const embeds = parts.map((d, idx) => ({
    ...(idx === 0 ? { title } : {}),
    description: d,
    color: Colors.RED,
    ...(idx === parts.length - 1 ? { footer: { text: `${BRAND} • ${footer}` }, timestamp: new Date().toISOString() } : {}),
  }));
  // max. 10 Embeds bzw. ~6000 Zeichen pro Nachricht → eine Nachricht pro Embed-Paar
  const msgs: Record<string, unknown>[] = [];
  for (let n = 0; n < embeds.length; n++) msgs.push({ embeds: [embeds[n]] });
  return msgs;
}

export function dienstnummernListe(rows: Row[]) {
  const sorted = [...rows].filter((r) => r.dienstnummer !== null).sort((a, b) => a.dienstnummer! - b.dienstnummer!);
  const lines = sorted.map((r) => `\`${dnText(r)}\` <@${r.user_id}> • ${r.name} (${r.rang})`);
  return chunk(lines, "🔢┃Dienstnummern", `${sorted.length} vergeben`);
}

export function rangordnung(rows: Row[]) {
  const lines: string[] = [];
  for (let idx = RAENGE.length - 1; idx >= 0; idx--) {
    const r = RAENGE[idx];
    const inRank = rows.filter((x) => rangIndex(x.rang) === idx).sort((a, b) => (a.dienstnummer ?? 999) - (b.dienstnummer ?? 999));
    if (!inRank.length) continue;
    lines.push(`\n**${r.kurz} » ${r.name}** (${inRank.length})`);
    for (const x of inRank) lines.push(`> <@${x.user_id}> • ${x.name} • \`${dnText(x)}\``);
  }
  return chunk(lines.map((l, n) => (n === 0 ? l.trimStart() : l)), "↕️┃Rangordnung", `${rows.length} aktive Mitglieder`);
}

export async function buildListe(env: Env, guildId: string, key: "dienstnummern" | "rangordnung") {
  const rows = await aktive(env, guildId);
  return key === "dienstnummern" ? dienstnummernListe(rows) : rangordnung(rows);
}

/** Gepostete Listen nach einer Änderung aktualisieren (1 Abfrage für beide Listen + 1 für Personal). */
export async function refreshListen(env: Env, guildId: string) {
  try {
    const { results } = await env.DB.prepare("SELECT key, channel_id, message_ids FROM posted_messages WHERE guild_id = ? AND key IN ('dienstnummern', 'rangordnung')")
      .bind(guildId).all<{ key: "dienstnummern" | "rangordnung"; channel_id: string; message_ids: string }>();
    if (!results.length) return;
    const rows = await aktive(env, guildId);
    for (const r of results) {
      const msgs = r.key === "dienstnummern" ? dienstnummernListe(rows) : rangordnung(rows);
      let ids = JSON.parse(r.message_ids) as string[];
      // Mehr oder weniger Nachrichten nötig → anpassen
      for (let n = 0; n < msgs.length; n++) {
        if (ids[n]) await discord(env, "PATCH", `/channels/${r.channel_id}/messages/${ids[n]}`, msgs[n]).catch(() => {});
        else ids.push((await discord<{ id: string }>(env, "POST", `/channels/${r.channel_id}/messages`, { allowed_mentions: { parse: [] }, ...msgs[n] })).id);
      }
      for (const extra of ids.slice(msgs.length)) await discord(env, "DELETE", `/channels/${r.channel_id}/messages/${extra}`).catch(() => {});
      const vorher = (JSON.parse(r.message_ids) as string[]).length;
      ids = ids.slice(0, msgs.length);
      if (ids.length !== vorher) {
        await env.DB.prepare("UPDATE posted_messages SET message_ids = ? WHERE guild_id = ? AND key = ?").bind(JSON.stringify(ids), guildId, r.key).run();
      }
    }
  } catch (err) {
    console.error("Listen-Update fehlgeschlagen", err);
  }
}
