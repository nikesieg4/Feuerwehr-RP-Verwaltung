import type { Env } from "../env";
import {
  button, ButtonStyle, Colors, deferred, discord, displayName, json, modal, modalValues, reply, ResponseType, row, userId, type Interaction,
} from "../discord";
import { darf, getConfig } from "../config";
import { BRAND } from "../content";
import { berlinOffset } from "./schicht";

const DAY = 86_400_000;

/** "24.12.2026", "24.12." oder "heute" → Tagesbeginn bzw. -ende (deutsche Zeit) als ms. */
export function parseDatum(s: string, ende: boolean, now = Date.now()): number | null {
  const t = s.trim().toLowerCase();
  const local = new Date(now + berlinOffset(now));
  let y = local.getUTCFullYear(), m = local.getUTCMonth() + 1, d = local.getUTCDate();
  if (t === "heute" || t === "") {
    /* heute */
  } else if (t === "morgen") {
    const x = new Date(local.getTime() + DAY);
    y = x.getUTCFullYear(); m = x.getUTCMonth() + 1; d = x.getUTCDate();
  } else {
    const mm = t.match(/^(\d{1,2})\.(\d{1,2})\.?(\d{2,4})?$/);
    if (!mm) return null;
    d = +mm[1]; m = +mm[2];
    if (mm[3]) y = mm[3].length === 2 ? 2000 + +mm[3] : +mm[3];
    else if (Date.UTC(y, m - 1, d) < Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate())) y++;
    if (m < 1 || m > 12 || d < 1 || d > 31 || new Date(Date.UTC(y, m - 1, d)).getUTCDate() !== d) return null;
  }
  const localMs = Date.UTC(y, m - 1, d) + (ende ? DAY - 60_000 : 0);
  return localMs - berlinOffset(localMs);
}

const ts = (ms: number, f = "D") => `<t:${Math.floor(ms / 1000)}:${f}>`;

export function abmeldungPanelMessage() {
  return {
    embeds: [{
      title: "🏖️┃Abmeldungen",
      description: "Du bist längere Zeit nicht da (Urlaub, Krankheit, Schule …)? Melde dich hier ab. Nach dem Enddatum wird die Abmeldung automatisch beendet.\n\nDatum im Format `24.12.2026`, `24.12.` oder `heute`.",
      color: Colors.BLUE,
      footer: { text: BRAND },
    }],
    components: [row(button("abmeldung:start", "Abmelden", ButtonStyle.PRIMARY, "🏖️"))],
  };
}

export function abmeldungStart(): Response {
  return modal("abmeldung:modal", "Abmeldung", [
    { custom_id: "von", label: "Von (Datum)", style: 1, required: true, max_length: 10, value: "heute" },
    { custom_id: "bis", label: "Bis (Datum)", style: 1, required: true, max_length: 10, placeholder: "z. B. 24.12.2026" },
    { custom_id: "grund", label: "Grund (optional)", style: 2, required: false, max_length: 500 },
  ]);
}

function abmeldungEmbed(uid: string, name: string, von: number, bis: number, grund: string | null, beendet: string | null) {
  return {
    title: `🏖️ Abmeldung: ${name}`.slice(0, 256),
    description: `<@${uid}>\n**Von:** ${ts(von)}\n**Bis:** ${ts(bis)}${grund ? `\n**Grund:** ${grund}` : ""}${beendet ? `\n\n✅ ${beendet}` : ""}`,
    color: beendet ? Colors.GREY : Colors.BLUE,
    footer: { text: BRAND },
  };
}

export function abmeldungModal(env: Env, ctx: ExecutionContext, i: Interaction): Response {
  const v = modalValues(i);
  return deferred(env, ctx, i, async () => {
    const von = parseDatum(v.von, false);
    const bis = parseDatum(v.bis, true);
    if (von === null || bis === null) return "❌ Datum nicht erkannt. Bitte so schreiben: `24.12.2026` oder `24.12.`.";
    if (bis < von) return "❌ Das Enddatum liegt vor dem Startdatum.";
    if (bis - von > 180 * DAY) return "❌ Eine Abmeldung kann höchstens 180 Tage dauern.";
    const cfg = await getConfig(env, i.guild_id!);
    const uid = userId(i);
    const offen = await env.DB.prepare("SELECT id FROM abmeldungen WHERE guild_id = ? AND user_id = ? AND status = 'aktiv'").bind(i.guild_id, uid).first();
    if (offen) return "ℹ️ Du hast schon eine laufende Abmeldung. Beende sie zuerst (Knopf an deiner Abmeldung).";
    const channel = cfg.abmeldung_kanal || i.channel_id!;
    const r = await env.DB.prepare(
      "INSERT INTO abmeldungen (guild_id, user_id, von, bis, grund, channel_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id",
    ).bind(i.guild_id, uid, von, bis, v.grund || null, channel, Date.now()).first<{ id: number }>();
    const msg = await discord<{ id: string }>(env, "POST", `/channels/${channel}/messages`, {
      allowed_mentions: { parse: [] },
      embeds: [abmeldungEmbed(uid, displayName(i), von, bis, v.grund || null, null)],
      components: [row(button(`abmeldung:ende:${r!.id}`, "Vorzeitig zurück", ButtonStyle.SECONDARY, "🔙"))],
    });
    await env.DB.prepare("UPDATE abmeldungen SET message_id = ? WHERE id = ?").bind(msg.id, r!.id).run();
    return `✅ Abgemeldet bis ${ts(bis)}.`;
  });
}

interface Abm {
  id: number;
  guild_id: string;
  user_id: string;
  von: number;
  bis: number;
  grund: string | null;
  channel_id: string | null;
  message_id: string | null;
}

async function beende(env: Env, a: Abm, text: string, name?: string) {
  await env.DB.prepare("UPDATE abmeldungen SET status = 'beendet' WHERE id = ?").bind(a.id).run();
  if (a.channel_id && a.message_id) {
    await discord(env, "PATCH", `/channels/${a.channel_id}/messages/${a.message_id}`, {
      embeds: [abmeldungEmbed(a.user_id, name ?? "Mitglied", a.von, a.bis, a.grund, text)],
      components: [],
    }).catch(() => {});
  }
}

export async function abmeldungEnde(env: Env, i: Interaction, id: number): Promise<Response> {
  const a = await env.DB.prepare("SELECT * FROM abmeldungen WHERE id = ? AND guild_id = ? AND status = 'aktiv'").bind(id, i.guild_id).first<Abm>();
  if (!a) return reply("ℹ️ Diese Abmeldung ist schon beendet.");
  const cfg = await getConfig(env, i.guild_id!);
  if (a.user_id !== userId(i) && !darf(i, cfg, "personal")) return reply("⛔ Nur die abgemeldete Person oder die Personalverwaltung kann das beenden.");
  await env.DB.prepare("UPDATE abmeldungen SET status = 'beendet' WHERE id = ?").bind(id).run();
  const name = i.message?.embeds?.[0]?.title?.replace(/^🏖️ Abmeldung: /, "") ?? "Mitglied";
  return json({
    type: ResponseType.UPDATE_MESSAGE,
    data: { embeds: [abmeldungEmbed(a.user_id, name, a.von, a.bis, a.grund, `Vorzeitig zurück (${displayName(i)}, ${ts(Date.now(), "f")})`)], components: [] },
  });
}

/** Cron: abgelaufene Abmeldungen beenden (1 Abfrage, wenn nichts abgelaufen ist). */
export async function scheduledAbmeldungen(env: Env) {
  const { results } = await env.DB.prepare("SELECT * FROM abmeldungen WHERE status = 'aktiv' AND bis < ? LIMIT 50").bind(Date.now()).all<Abm>();
  for (const a of results) await beende(env, a, "Abmeldung abgelaufen");
}

/** Liste der aktuell Abgemeldeten (für /abmeldung liste). */
export async function abmeldungListe(env: Env, i: Interaction): Promise<Response> {
  const { results } = await env.DB.prepare("SELECT * FROM abmeldungen WHERE guild_id = ? AND status = 'aktiv' ORDER BY bis").bind(i.guild_id).all<Abm>();
  return reply({
    embeds: [{
      title: `🏖️ Aktuell abgemeldet (${results.length})`,
      description: results.map((a) => `<@${a.user_id}> bis ${ts(a.bis, "d")}${a.grund ? ` • ${a.grund.slice(0, 60)}` : ""}`).join("\n").slice(0, 4000) || "Niemand.",
      color: Colors.BLUE,
    }],
  });
}
