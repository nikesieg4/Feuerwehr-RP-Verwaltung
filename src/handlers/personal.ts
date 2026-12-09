import type { Env } from "../env";
import {
  button, ButtonStyle, Colors, deferred, discord, displayName, json, modal, modalValues, Perm, hasPerm, reply, ResponseType, row,
  sendDM, userId, type Interaction,
} from "../discord";
import { darf, getConfig, isAdmin } from "../config";
import { AUSBILDUNGEN, BRAND, RAENGE, rangIndex } from "../content";
import {
  allRankRoleIds, ausbildungenFromRoles, botTop, getMember, guildRoles, laufbahnRole, rankFromRoles, rankRole, type GuildRole, type Member,
} from "../roles";
import { ausbildungAusfuehren } from "./ausbildung";
import { refreshListen } from "./listen";

// ---------------------------------------------------------------- Daten

export interface Person {
  guild_id: string;
  user_id: string;
  name: string;
  dienstnummer: number | null;
  fahrzeug: string | null;
  rang: string;
  status: "aktiv" | "ausgeschieden";
  eintritt: number;
  akte_thread_id: string | null;
  updated_at: number;
}
export interface Eintrag {
  id: number;
  user_id: string;
  typ: string;
  titel: string;
  text: string | null;
  von: string;
  created_at: number;
  ablauf: number | null;
  aktiv: number;
}

export interface Actor {
  id: string;
  name: string;
  roles: string[];
  admin: boolean;   // Discord-Administrator (für reservierte Dienstnummern)
  manage: boolean;  // Server verwalten / Admin: keine Rang-Grenze
}
export function actorOf(i: Interaction): Actor {
  return { id: userId(i), name: displayName(i), roles: i.member?.roles ?? [], admin: isAdmin(i), manage: hasPerm(i, Perm.MANAGE_GUILD) };
}

export const RESERVIERT = 10;
export const dnText = (p: Pick<Person, "dienstnummer" | "fahrzeug">) => `1100/${p.fahrzeug || "n/a"}/${p.dienstnummer ?? "–"}`;
const rangName = (kurz: string) => RAENGE[rangIndex(kurz)]?.name ?? kurz;
const ts = (ms: number, f = "d") => `<t:${Math.floor(ms / 1000)}:${f}>`;

export async function getPerson(env: Env, guildId: string, uid: string): Promise<Person | null> {
  return env.DB.prepare("SELECT * FROM personal WHERE guild_id = ? AND user_id = ?").bind(guildId, uid).first<Person>();
}

async function addEintrag(env: Env, guildId: string, uid: string, e: { typ: string; titel: string; text?: string | null; von: string; ablauf?: number | null }) {
  const now = Date.now();
  const r = await env.DB.prepare(
    "INSERT INTO akte_eintraege (guild_id, user_id, typ, titel, text, von, created_at, ablauf) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
  ).bind(guildId, uid, e.typ, e.titel, e.text ?? null, e.von, now, e.ablauf ?? null).first<{ id: number }>();
  return { id: r!.id, user_id: uid, typ: e.typ, titel: e.titel, text: e.text ?? null, von: e.von, created_at: now, ablauf: e.ablauf ?? null, aktiv: 1 } as Eintrag;
}

/** Kanal-Log (Fehler werden ignoriert). */
export async function postLog(env: Env, channel: string | undefined, embed: Record<string, unknown>, content?: string, roles: string[] = []) {
  if (!channel) return;
  try {
    await discord(env, "POST", `/channels/${channel}/messages`, {
      content,
      allowed_mentions: { parse: [], roles },
      embeds: [{ timestamp: new Date().toISOString(), footer: { text: BRAND }, ...embed }],
    });
  } catch (err) {
    console.error("Log fehlgeschlagen", err);
  }
}

// ---------------------------------------------------------------- Personalakte (Forum)

const TYP_INFO: Record<string, { emoji: string; color: number; label: string }> = {
  einstellung: { emoji: "📥", color: Colors.GREEN, label: "Einstellung" },
  uprank: { emoji: "⬆️", color: Colors.GREEN, label: "Beförderung" },
  downrank: { emoji: "⬇️", color: Colors.RED, label: "Degradierung" },
  warn: { emoji: "⚠️", color: Colors.ORANGE, label: "Warn" },
  warn_entfernt: { emoji: "♻️", color: Colors.GREY, label: "Warn entfernt" },
  teamkick: { emoji: "🚪", color: Colors.RED, label: "Teamkick" },
  ausbildung: { emoji: "🎓", color: 0x14b8a6, label: "Ausbildung" },
  ausbildung_entzogen: { emoji: "🎓", color: Colors.RED, label: "Ausbildung entzogen" },
  positiv: { emoji: "✅", color: Colors.GREEN, label: "Positiver Eintrag" },
  negativ: { emoji: "❌", color: Colors.RED, label: "Negativer Eintrag" },
  info: { emoji: "📢", color: Colors.BLUE, label: "Info" },
  dienstnummer: { emoji: "🔢", color: Colors.BLUE, label: "Dienstnummer" },
};

function eintragEmbed(e: Eintrag) {
  const t = TYP_INFO[e.typ] ?? TYP_INFO.info;
  const extra = e.typ === "warn" && e.ablauf ? `\n**Gültig bis:** ${ts(e.ablauf)}` : "";
  return {
    title: `${t.emoji} ${t.label} #${e.id}: ${e.titel}`.slice(0, 256),
    description: `${e.text ? `${e.text}\n` : ""}${extra}\n**Von:** <@${e.von}> • ${ts(e.created_at, "f")}`.trim().slice(0, 4000),
    color: t.color,
  };
}

const activeWarn = (e: Eintrag, now = Date.now()) => e.typ === "warn" && e.aktiv && (!e.ablauf || e.ablauf > now);

function overviewEmbed(p: Person, entries: Eintrag[], roles: GuildRole[] | null, member: Member | null) {
  const count = (typ: string) => entries.filter((e) => e.typ === typ).length;
  const warns = entries.filter((e) => activeWarn(e));
  const ausb = roles && member ? ausbildungenFromRoles(roles, member.roles).map((a) => `\`${a.kurz}\``).join(" ") : "";
  const letzte = entries.slice(0, 5).map((e) => `${TYP_INFO[e.typ]?.emoji ?? "•"} ${ts(e.created_at)} ${e.titel}`.slice(0, 120));
  return {
    title: `🗂️ Personalakte: ${p.name}`,
    color: p.status === "aktiv" ? Colors.RED : Colors.GREY,
    description: [
      `**Discord:** <@${p.user_id}>`,
      `**Dienstnummer:** \`${dnText(p)}\``,
      `**Dienstgrad:** ${p.rang} » ${rangName(p.rang)}`,
      `**Status:** ${p.status === "aktiv" ? "🟢 Aktiv" : "⚪ Ausgeschieden"}`,
      `**Eintritt:** ${ts(p.eintritt)}`,
    ].join("\n"),
    fields: [
      { name: "⚠️ Aktive Warns", value: warns.length ? warns.map((w) => `#${w.id} ${w.titel}${w.ablauf ? ` (bis ${ts(w.ablauf)})` : ""}`).join("\n").slice(0, 1000) : "keine", inline: false },
      { name: "🎓 Ausbildungen", value: ausb || "keine", inline: false },
      {
        name: "📊 Einträge",
        value: `⬆️ ${count("uprank")} • ⬇️ ${count("downrank")} • ⚠️ ${count("warn")} • ✅ ${count("positiv")} • ❌ ${count("negativ")} • 🎓 ${count("ausbildung")}`,
        inline: false,
      },
      { name: "🕒 Letzte Einträge", value: letzte.join("\n") || "–", inline: false },
    ],
    footer: { text: BRAND },
    timestamp: new Date().toISOString(),
  };
}

const threadName = (p: Person) => `${dnText(p)} | ${p.name}${p.status === "aktiv" ? "" : " (ausgeschieden)"}`.slice(0, 100);

/** Akte anlegen/aktualisieren und optional einen neuen Eintrag in den Post schreiben. */
async function syncAkte(env: Env, cfg: Record<string, string>, p: Person, opts: { neu?: Eintrag; rename?: boolean; member?: Member | null } = {}) {
  if (!cfg.akten_forum) return;
  try {
    const { results: entries } = await env.DB.prepare("SELECT * FROM akte_eintraege WHERE guild_id = ? AND user_id = ? ORDER BY id DESC LIMIT 100")
      .bind(p.guild_id, p.user_id).all<Eintrag>();
    const roles = await guildRoles(env, p.guild_id).catch(() => null);
    const member = opts.member !== undefined ? opts.member : await getMember(env, p.guild_id, p.user_id);
    const embed = overviewEmbed(p, entries, roles, member);
    const components = [row(button(`personal:verlauf:${p.user_id}`, "Alle Einträge anzeigen", ButtonStyle.SECONDARY, "📋"))];
    let thread = p.akte_thread_id;
    if (thread) {
      try {
        await discord(env, "PATCH", `/channels/${thread}/messages/${thread}`, { embeds: [embed], components });
        if (opts.rename) await discord(env, "PATCH", `/channels/${thread}`, { name: threadName(p), archived: false }).catch(() => {});
      } catch {
        thread = null; // Post gelöscht → neu anlegen
      }
    }
    if (!thread) {
      const t = await discord<{ id: string }>(env, "POST", `/channels/${cfg.akten_forum}/threads`, {
        name: threadName(p),
        message: { embeds: [embed], components, allowed_mentions: { parse: [] } },
      });
      thread = t.id;
      await env.DB.prepare("UPDATE personal SET akte_thread_id = ? WHERE guild_id = ? AND user_id = ?").bind(thread, p.guild_id, p.user_id).run();
      p.akte_thread_id = thread;
    }
    if (opts.neu) {
      await discord(env, "POST", `/channels/${thread}/messages`, { embeds: [eintragEmbed(opts.neu)], allowed_mentions: { parse: [] } });
    }
  } catch (err) {
    console.error("Akte-Sync fehlgeschlagen", err);
  }
}

/** Für den Cron: Übersicht neu zeichnen (z. B. wenn ein Warn abläuft). */
export async function refreshAkte(env: Env, guildId: string, uid: string) {
  const p = await getPerson(env, guildId, uid);
  if (p) await syncAkte(env, await getConfig(env, guildId), p);
}

// ---------------------------------------------------------------- Rollen/Nickname

async function applyMember(
  env: Env, guildId: string, cfg: Record<string, string>, member: Member, roles: GuildRole[], rangKurz: string | null, nick: string | null | undefined, reason: string,
) {
  const rankIds = allRankRoleIds(roles);
  let next = member.roles.filter((r) => !rankIds.has(r));
  if (rangKurz) {
    const r = RAENGE[rangIndex(rangKurz)];
    const rr = rankRole(roles, r);
    const lr = laufbahnRole(roles, r.laufbahn);
    if (!rr) throw new Error(`Die Rolle für **${r.kurz}** wurde auf dem Server nicht gefunden (Name muss mit „${r.kurz} »“ beginnen).`);
    next.push(rr.id);
    if (lr) next.push(lr.id);
  }
  next = [...new Set(next)];
  const body: Record<string, unknown> = { roles: next };
  if (nick !== undefined && cfg.nickname !== "aus") body.nick = nick ? nick.slice(0, 32) : null;
  try {
    await discord(env, "PATCH", `/guilds/${guildId}/members/${member.user.id}`, body, reason);
  } catch (err) {
    // Nickname des Server-Owners/höherer Rollen kann der Bot nicht ändern → ohne Nickname erneut
    if ("nick" in body) {
      delete body.nick;
      await discord(env, "PATCH", `/guilds/${guildId}/members/${member.user.id}`, body, reason);
    } else throw err;
  }
  member.roles = next;
}
/** Nickname = Dienstnummer + normaler Discord-Name (der Akten-Name ist der Roblox-Name). */
const discordName = (m: Member) => m.user.global_name || m.user.username;
const nickFor = (p: Pick<Person, "dienstnummer" | "fahrzeug">, m: Member) => `${dnText(p)} | ${discordName(m)}`;

// ---------------------------------------------------------------- Rechte

/** Nicht-Admins dürfen nur Personen unter ihrem eigenen Rang bearbeiten und höchstens bis einen Rang darunter befördern. */
function rangGrenze(actor: Actor, roles: GuildRole[], targetIdx: number, neuerIdx: number): string | null {
  if (actor.manage) return null;
  const own = rankFromRoles(roles, actor.roles);
  if (targetIdx >= own) return "⛔ Du kannst nur Personen unter deinem eigenen Dienstgrad bearbeiten.";
  if (neuerIdx >= own) return "⛔ Du kannst höchstens bis einen Dienstgrad unter deinem eigenen befördern.";
  return null;
}

// ---------------------------------------------------------------- Dienstnummern

async function usedNumbers(env: Env, guildId: string): Promise<Map<number, string>> {
  const { results } = await env.DB.prepare("SELECT dienstnummer, user_id FROM personal WHERE guild_id = ? AND dienstnummer IS NOT NULL")
    .bind(guildId).all<{ dienstnummer: number; user_id: string }>();
  return new Map(results.map((r) => [r.dienstnummer, r.user_id]));
}

async function pickNumber(env: Env, guildId: string, cfg: Record<string, string>, actor: Actor, wunsch: number | null, uid: string): Promise<number> {
  const max = Math.max(RESERVIERT + 1, Number(cfg.dn_max || 100));
  const used = await usedNumbers(env, guildId);
  if (wunsch !== null) {
    if (!Number.isInteger(wunsch) || wunsch < 1 || wunsch > max) throw new Error(`Dienstnummer muss zwischen 1 und ${max} liegen.`);
    if (wunsch <= RESERVIERT && !actor.admin) throw new Error(`Die Dienstnummern 1–${RESERVIERT} sind reserviert und können nur von Administratoren vergeben werden.`);
    const owner = used.get(wunsch);
    if (owner && owner !== uid) throw new Error(`Die Dienstnummer ${wunsch} ist schon an <@${owner}> vergeben.`);
    return wunsch;
  }
  for (let n = RESERVIERT + 1; n <= max; n++) if (!used.has(n)) return n;
  throw new Error(`Alle Dienstnummern bis ${max} sind vergeben. Erhöhe das Limit mit \`/einstellungen dienstnummer-limit\`.`);
}

function parseNumber(v: unknown): number | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  const n = Number(s.split("/").pop());
  if (!Number.isInteger(n)) throw new Error("Bitte eine ganze Zahl als Dienstnummer angeben.");
  return n;
}

// ---------------------------------------------------------------- Aktionen

export async function einstellen(env: Env, guildId: string, actor: Actor, uid: string, o: { name: string; dienstnummer?: unknown; rang?: string }): Promise<string> {
  const cfg = await getConfig(env, guildId);
  const name = o.name.trim().slice(0, 40);
  if (!name) throw new Error("Bitte den Roblox-Namen angeben.");
  const rIdx = o.rang ? rangIndex(o.rang) : 0;
  if (rIdx < 0) throw new Error(`Unbekannter Dienstgrad „${o.rang}“. Möglich: ${RAENGE.map((r) => r.kurz).join(", ")}`);
  const [existing, member, roles] = await Promise.all([getPerson(env, guildId, uid), getMember(env, guildId, uid), guildRoles(env, guildId)]);
  if (!member) throw new Error("Diese Person ist nicht auf dem Server.");
  if (member.user.bot) throw new Error("Bots können nicht eingestellt werden.");
  if (existing?.status === "aktiv") throw new Error(`<@${uid}> ist schon eingestellt (\`${dnText(existing)}\`).`);
  const grenze = rangGrenze(actor, roles, -1, rIdx);
  if (grenze) return grenze;

  const dn = await pickNumber(env, guildId, cfg, actor, parseNumber(o.dienstnummer), uid);
  const now = Date.now();
  const rang = RAENGE[rIdx].kurz;
  await env.DB.prepare(
    `INSERT INTO personal (guild_id, user_id, name, dienstnummer, rang, status, eintritt, akte_thread_id, updated_at)
     VALUES (?, ?, ?, ?, ?, 'aktiv', ?, NULL, ?)
     ON CONFLICT(guild_id, user_id) DO UPDATE SET name = excluded.name, dienstnummer = excluded.dienstnummer, rang = excluded.rang,
       status = 'aktiv', eintritt = excluded.eintritt, updated_at = excluded.updated_at`,
  ).bind(guildId, uid, name, dn, rang, now, now).run();
  const p: Person = { guild_id: guildId, user_id: uid, name, dienstnummer: dn, fahrzeug: existing?.fahrzeug ?? null, rang, status: "aktiv", eintritt: now, akte_thread_id: existing?.akte_thread_id ?? null, updated_at: now };

  await applyMember(env, guildId, cfg, member, roles, rang, nickFor(p, member), `Eingestellt von ${actor.name}`);
  const e = await addEintrag(env, guildId, uid, { typ: "einstellung", titel: `Eingestellt als ${rang} » ${rangName(rang)}`, text: `Dienstnummer \`${dnText(p)}\``, von: actor.id });
  await syncAkte(env, cfg, p, { neu: e, rename: true, member });
  await postLog(env, cfg.rang_log, {
    title: "📥 Neues Mitglied",
    description: `<@${uid}> wurde von <@${actor.id}> eingestellt.\n**Name:** ${name}\n**Dienstnummer:** \`${dnText(p)}\`\n**Dienstgrad:** ${rang} » ${rangName(rang)}`,
    color: Colors.GREEN,
  });
  await sendDM(env, uid, { embeds: [{ title: "🚒 Willkommen bei der Berufsfeuerwehr!", description: `Du wurdest als **${rangName(rang)}** eingestellt.\nDeine Dienstnummer: \`${dnText(p)}\``, color: Colors.RED }] });
  await refreshListen(env, guildId);
  return `✅ <@${uid}> ist eingestellt: \`${dnText(p)}\` • ${rang} » ${rangName(rang)}${p.akte_thread_id ? ` • Akte: <#${p.akte_thread_id}>` : ""}`;
}

async function needPerson(env: Env, guildId: string, uid: string): Promise<Person> {
  const p = await getPerson(env, guildId, uid);
  if (!p || p.status !== "aktiv") throw new Error(`<@${uid}> ist nicht als aktives Mitglied eingetragen. Zuerst mit **Einstellen** übernehmen.`);
  return p;
}

export async function rangAendern(env: Env, guildId: string, actor: Actor, uid: string, richtung: "uprank" | "downrank", o: { rang?: string; grund?: string }): Promise<string> {
  const cfg = await getConfig(env, guildId);
  const [p, member, roles] = await Promise.all([needPerson(env, guildId, uid), getMember(env, guildId, uid), guildRoles(env, guildId)]);
  if (!member) throw new Error("Diese Person ist nicht mehr auf dem Server.");
  const alt = rangIndex(p.rang);
  let neu = o.rang?.trim() ? rangIndex(o.rang) : alt + (richtung === "uprank" ? 1 : -1);
  if (o.rang?.trim() && neu < 0) throw new Error(`Unbekannter Dienstgrad „${o.rang}“. Möglich: ${RAENGE.map((r) => r.kurz).join(", ")}`);
  if (neu < 0) return `ℹ️ <@${uid}> hat schon den niedrigsten Dienstgrad (${p.rang}).`;
  if (neu >= RAENGE.length) return `ℹ️ <@${uid}> hat schon den höchsten Dienstgrad (${p.rang}).`;
  if (richtung === "uprank" && neu <= alt) return `❌ ${RAENGE[neu].kurz} ist keine Beförderung (aktuell ${p.rang}).`;
  if (richtung === "downrank" && neu >= alt) return `❌ ${RAENGE[neu].kurz} ist keine Degradierung (aktuell ${p.rang}).`;
  const grenze = rangGrenze(actor, roles, alt, neu);
  if (grenze) return grenze;

  const rang = RAENGE[neu].kurz;
  p.rang = rang;
  p.updated_at = Date.now();
  await env.DB.prepare("UPDATE personal SET rang = ?, updated_at = ? WHERE guild_id = ? AND user_id = ?").bind(rang, p.updated_at, guildId, uid).run();
  await applyMember(env, guildId, cfg, member, roles, rang, undefined, `${richtung === "uprank" ? "Uprank" : "Downrank"} durch ${actor.name}`);
  const up = richtung === "uprank";
  const e = await addEintrag(env, guildId, uid, {
    typ: richtung, titel: `${RAENGE[alt]?.kurz ?? "?"} → ${rang} » ${rangName(rang)}`, text: o.grund ? `**Grund:** ${o.grund}` : null, von: actor.id,
  });
  await syncAkte(env, cfg, p, { neu: e, member });
  await postLog(env, cfg.rang_log, {
    title: up ? "⬆️ Beförderung" : "⬇️ Degradierung",
    description: `<@${uid}> (\`${dnText(p)}\`)\n**${RAENGE[alt]?.kurz}** → **${rang} » ${rangName(rang)}**\n**Von:** <@${actor.id}>${o.grund ? `\n**Grund:** ${o.grund}` : ""}`,
    color: up ? Colors.GREEN : Colors.RED,
  });
  await sendDM(env, uid, {
    embeds: [{ title: up ? "⬆️ Du wurdest befördert!" : "⬇️ Du wurdest degradiert", description: `Neuer Dienstgrad: **${rangName(rang)}**${o.grund ? `\n**Grund:** ${o.grund}` : ""}`, color: up ? Colors.GREEN : Colors.RED }],
  });
  await refreshListen(env, guildId);
  return `${up ? "⬆️" : "⬇️"} <@${uid}> ist jetzt **${rang} » ${rangName(rang)}**.`;
}

export async function warnen(env: Env, guildId: string, actor: Actor, uid: string, o: { grund: string; tage: unknown }): Promise<string> {
  const cfg = await getConfig(env, guildId);
  const tage = Math.round(Number(String(o.tage ?? "").replace(",", ".")));
  if (!Number.isFinite(tage) || tage < 1 || tage > 3650) throw new Error("Bitte die Dauer in Tagen angeben (1–3650).");
  const [p, roles] = await Promise.all([needPerson(env, guildId, uid), guildRoles(env, guildId)]);
  const grenze = rangGrenze(actor, roles, rangIndex(p.rang), -1);
  if (grenze) return grenze;
  const ablauf = Date.now() + tage * 86_400_000;
  const e = await addEintrag(env, guildId, uid, { typ: "warn", titel: o.grund.slice(0, 200), text: `**Dauer:** ${tage} Tag(e)`, von: actor.id, ablauf });
  const { results } = await env.DB.prepare("SELECT id FROM akte_eintraege WHERE guild_id = ? AND user_id = ? AND typ = 'warn' AND aktiv = 1 AND (ablauf IS NULL OR ablauf > ?)")
    .bind(guildId, uid, Date.now()).all();
  const anzahl = results.length;
  await syncAkte(env, cfg, p, { neu: e });
  const alarm = anzahl >= 3 && cfg.hd_ping_rolle;
  await postLog(
    env, cfg.warn_log,
    {
      title: `⚠️ Warn #${e.id}`,
      description: `<@${uid}> (\`${dnText(p)}\`)\n**Grund:** ${o.grund}\n**Gültig bis:** ${ts(ablauf)} (${tage} Tag(e))\n**Von:** <@${actor.id}>\n**Aktive Warns:** ${anzahl}${anzahl >= 3 ? " 🚨" : ""}`,
      color: anzahl >= 3 ? Colors.RED : Colors.ORANGE,
    },
    alarm ? `<@&${cfg.hd_ping_rolle}> 🚨 <@${uid}> hat jetzt **${anzahl} aktive Warns**.` : undefined,
    alarm ? [cfg.hd_ping_rolle] : [],
  );
  await sendDM(env, uid, { embeds: [{ title: "⚠️ Du hast einen Warn erhalten", description: `**Grund:** ${o.grund}\n**Gültig bis:** ${ts(ablauf)}\nAktive Warns: **${anzahl}**`, color: Colors.ORANGE }] });
  return `⚠️ Warn #${e.id} für <@${uid}> eingetragen (bis ${ts(ablauf)}). Aktive Warns: **${anzahl}**${anzahl >= 3 ? (cfg.hd_ping_rolle ? " – Höherer Dienst wurde gepingt." : " – ⚙️ Keine Ping-Rolle eingestellt (`/einstellungen rolle`).") : ""}`;
}

export async function warnEntfernen(env: Env, guildId: string, actor: Actor, uid: string, warnId: number, grund?: string): Promise<string> {
  const cfg = await getConfig(env, guildId);
  const w = await env.DB.prepare("SELECT * FROM akte_eintraege WHERE id = ? AND guild_id = ? AND user_id = ? AND typ = 'warn'").bind(warnId, guildId, uid).first<Eintrag>();
  if (!w) return `❌ Warn #${warnId} von <@${uid}> nicht gefunden.`;
  if (!w.aktiv) return `ℹ️ Warn #${warnId} ist schon entfernt.`;
  await env.DB.prepare("UPDATE akte_eintraege SET aktiv = 0 WHERE id = ?").bind(warnId).run();
  const p = await getPerson(env, guildId, uid);
  const e = await addEintrag(env, guildId, uid, { typ: "warn_entfernt", titel: `Warn #${warnId} entfernt`, text: grund ? `**Grund:** ${grund}` : null, von: actor.id });
  if (p) await syncAkte(env, cfg, p, { neu: e });
  await postLog(env, cfg.warn_log, { title: `♻️ Warn #${warnId} entfernt`, description: `<@${uid}> • von <@${actor.id}>${grund ? `\n**Grund:** ${grund}` : ""}`, color: Colors.GREY });
  return `♻️ Warn #${warnId} von <@${uid}> entfernt.`;
}

export async function teamkick(env: Env, guildId: string, actor: Actor, uid: string, grund: string): Promise<string> {
  const cfg = await getConfig(env, guildId);
  const [p, member, roles] = await Promise.all([needPerson(env, guildId, uid), getMember(env, guildId, uid), guildRoles(env, guildId, true)]);
  const grenze = rangGrenze(actor, roles, rangIndex(p.rang), -1);
  if (grenze) return grenze;
  const altDn = dnText(p);
  let entfernt = 0;
  if (member) {
    const top = await botTop(env, guildId, roles);
    // Alle Rollen entfernen, die der Bot entfernen kann (verwaltete und höhere Rollen bleiben)
    const keep = member.roles.filter((id) => {
      const r = roles.find((x) => x.id === id);
      return !r || r.managed || r.position >= top;
    });
    entfernt = member.roles.length - keep.length;
    if (cfg.teamkick_rolle) keep.push(cfg.teamkick_rolle);
    const body: Record<string, unknown> = { roles: [...new Set(keep)] };
    if (cfg.nickname !== "aus") body.nick = null;
    await discord(env, "PATCH", `/guilds/${guildId}/members/${uid}`, body, `Teamkick durch ${actor.name}: ${grund}`.slice(0, 400))
      .catch(async () => { delete body.nick; await discord(env, "PATCH", `/guilds/${guildId}/members/${uid}`, body); });
  }
  p.status = "ausgeschieden";
  p.dienstnummer = null;
  await env.DB.prepare("UPDATE personal SET status = 'ausgeschieden', dienstnummer = NULL, updated_at = ? WHERE guild_id = ? AND user_id = ?").bind(Date.now(), guildId, uid).run();
  // Laufende Schicht beenden
  await env.DB.prepare("UPDATE shifts SET status = 'beendet', ended_at = ?, ended_by = ? WHERE guild_id = ? AND user_id = ? AND status != 'beendet'")
    .bind(Date.now(), actor.id, guildId, uid).run();
  const e = await addEintrag(env, guildId, uid, { typ: "teamkick", titel: "Aus dem Dienst entfernt", text: `**Grund:** ${grund}\nFrühere Dienstnummer: \`${altDn}\``, von: actor.id });
  await syncAkte(env, cfg, p, { neu: e, rename: true, member });
  await postLog(env, cfg.warn_log, {
    title: "🚪 Teamkick",
    description: `<@${uid}> (\`${altDn}\`)\n**Grund:** ${grund}\n**Von:** <@${actor.id}>\n${entfernt} Rolle(n) entfernt, Dienstnummer ist wieder frei.`,
    color: Colors.RED,
  });
  await sendDM(env, uid, { embeds: [{ title: "🚪 Du wurdest aus der Berufsfeuerwehr entfernt", description: `**Grund:** ${grund}`, color: Colors.RED }] });
  await refreshListen(env, guildId);
  return `🚪 <@${uid}> wurde aus dem Dienst entfernt (${entfernt} Rollen). Dienstnummer \`${altDn}\` ist wieder frei.`;
}

export async function dienstnummerSetzen(env: Env, guildId: string, actor: Actor, uid: string, nummer: unknown): Promise<string> {
  const cfg = await getConfig(env, guildId);
  const [p, member] = await Promise.all([needPerson(env, guildId, uid), getMember(env, guildId, uid)]);
  const alt = dnText(p);
  const dn = await pickNumber(env, guildId, cfg, actor, parseNumber(nummer), uid);
  p.dienstnummer = dn;
  await env.DB.prepare("UPDATE personal SET dienstnummer = ?, updated_at = ? WHERE guild_id = ? AND user_id = ?").bind(dn, Date.now(), guildId, uid).run();
  if (member && cfg.nickname !== "aus") {
    await discord(env, "PATCH", `/guilds/${guildId}/members/${uid}`, { nick: nickFor(p, member).slice(0, 32) }).catch(() => {});
  }
  const e = await addEintrag(env, guildId, uid, { typ: "dienstnummer", titel: `${alt} → ${dnText(p)}`, von: actor.id });
  await syncAkte(env, cfg, p, { neu: e, rename: true, member });
  await postLog(env, cfg.rang_log, { title: "🔢 Dienstnummer geändert", description: `<@${uid}>: \`${alt}\` → \`${dnText(p)}\`\n**Von:** <@${actor.id}>`, color: Colors.BLUE });
  await refreshListen(env, guildId);
  return `🔢 <@${uid}> hat jetzt die Dienstnummer \`${dnText(p)}\`.`;
}

export async function namenAendern(env: Env, guildId: string, actor: Actor, uid: string, name: string): Promise<string> {
  const cfg = await getConfig(env, guildId);
  const p = await needPerson(env, guildId, uid);
  p.name = name.trim().slice(0, 40);
  await env.DB.prepare("UPDATE personal SET name = ?, updated_at = ? WHERE guild_id = ? AND user_id = ?").bind(p.name, Date.now(), guildId, uid).run();
  const e = await addEintrag(env, guildId, uid, { typ: "info", titel: `Name geändert zu ${p.name}`, von: actor.id });
  await syncAkte(env, cfg, p, { neu: e, rename: true });
  await refreshListen(env, guildId);
  return `✏️ Name von <@${uid}> ist jetzt **${p.name}**.`;
}

export async function notiz(env: Env, guildId: string, actor: Actor, uid: string, typ: string, titel: string, text?: string): Promise<string> {
  const t = ["positiv", "negativ", "info"].includes(typ) ? typ : "info";
  const cfg = await getConfig(env, guildId);
  const p = await getPerson(env, guildId, uid);
  if (!p) throw new Error(`<@${uid}> hat noch keine Personalakte.`);
  const e = await addEintrag(env, guildId, uid, { typ: t, titel: titel.slice(0, 200), text, von: actor.id });
  await syncAkte(env, cfg, p, { neu: e });
  return `${TYP_INFO[t].emoji} ${TYP_INFO[t].label} #${e.id} in der Akte von <@${uid}> eingetragen.`;
}

/** Wird von Ausbildungen aufgerufen, damit die Akte mitwächst. */
export async function akteEintragExtern(env: Env, guildId: string, uid: string, e: { typ: string; titel: string; text?: string | null; von: string }) {
  const p = await getPerson(env, guildId, uid);
  if (!p) return;
  const neu = await addEintrag(env, guildId, uid, e);
  await syncAkte(env, await getConfig(env, guildId), p, { neu });
}

async function akteAnzeigen(env: Env, guildId: string, uid: string): Promise<Record<string, unknown>> {
  const p = await getPerson(env, guildId, uid);
  if (!p) return { content: `ℹ️ <@${uid}> hat keine Personalakte.` };
  const [{ results }, roles, member] = await Promise.all([
    env.DB.prepare("SELECT * FROM akte_eintraege WHERE guild_id = ? AND user_id = ? ORDER BY id DESC LIMIT 100").bind(guildId, uid).all<Eintrag>(),
    guildRoles(env, guildId).catch(() => null),
    getMember(env, guildId, uid),
  ]);
  return { content: p.akte_thread_id ? `Akte im Forum: <#${p.akte_thread_id}>` : "", embeds: [overviewEmbed(p, results, roles, member)] };
}

/** Knopf "Alle Einträge anzeigen" in der Akte (nur für Berechtigte, nur für dich sichtbar). */
export async function verlauf(env: Env, i: Interaction, uid: string, seite = 0): Promise<Response> {
  const cfg = await getConfig(env, i.guild_id!);
  if (!darf(i, cfg, "personal") && !darf(i, cfg, "ausbildung") && userId(i) !== uid) return reply("⛔ Keine Berechtigung.");
  const PRO_SEITE = 8;
  const { results } = await env.DB.prepare("SELECT * FROM akte_eintraege WHERE guild_id = ? AND user_id = ? ORDER BY id DESC LIMIT ? OFFSET ?")
    .bind(i.guild_id, uid, PRO_SEITE + 1, seite * PRO_SEITE).all<Eintrag>();
  const page = results.slice(0, PRO_SEITE);
  const nav = [];
  if (seite > 0) nav.push(button(`personal:verlauf:${uid}:${seite - 1}`, "Zurück", ButtonStyle.SECONDARY, "◀️"));
  if (results.length > PRO_SEITE) nav.push(button(`personal:verlauf:${uid}:${seite + 1}`, "Weiter", ButtonStyle.SECONDARY, "▶️"));
  const data = {
    content: page.length ? `📋 Einträge von <@${uid}> (Seite ${seite + 1})` : "Keine Einträge.",
    embeds: page.map(eintragEmbed),
    components: nav.length ? [row(...nav)] : [],
  };
  // Blättern aktualisiert die eigene (nur für dich sichtbare) Nachricht
  if (i.message?.flags && (i.message.flags & 64) && String(i.data?.custom_id).split(":").length > 3) {
    return json({ type: ResponseType.UPDATE_MESSAGE, data: { allowed_mentions: { parse: [] }, ...data } });
  }
  return reply(data);
}

// ---------------------------------------------------------------- Panel

const AKTIONEN: Record<string, { label: string; emoji: string; style: number; bereich: "personal" | "ausbildung" }> = {
  einstellen: { label: "Einstellen", emoji: "📥", style: ButtonStyle.SUCCESS, bereich: "personal" },
  uprank: { label: "Uprank", emoji: "⬆️", style: ButtonStyle.PRIMARY, bereich: "personal" },
  downrank: { label: "Downrank", emoji: "⬇️", style: ButtonStyle.SECONDARY, bereich: "personal" },
  warn: { label: "Warn", emoji: "⚠️", style: ButtonStyle.SECONDARY, bereich: "personal" },
  teamkick: { label: "Teamkick", emoji: "🚪", style: ButtonStyle.DANGER, bereich: "personal" },
  ausbildung: { label: "Ausbildung", emoji: "🎓", style: ButtonStyle.PRIMARY, bereich: "ausbildung" },
  notiz: { label: "Akten-Eintrag", emoji: "📝", style: ButtonStyle.SECONDARY, bereich: "personal" },
  dienstnummer: { label: "Dienstnummer", emoji: "🔢", style: ButtonStyle.SECONDARY, bereich: "personal" },
  akte: { label: "Akte ansehen", emoji: "🔎", style: ButtonStyle.SECONDARY, bereich: "personal" },
};

export function personalPanelMessage() {
  const keys = Object.keys(AKTIONEN);
  const btn = (k: string) => button(`personal:pick:${k}`, AKTIONEN[k].label, AKTIONEN[k].style, AKTIONEN[k].emoji);
  return {
    embeds: [{
      title: "🗂️┃Personalverwaltung",
      description:
        "Wähle eine Aktion und danach das Mitglied.\n\n📥 **Einstellen**: Dienstnummer, Dienstgrad, Nickname und Akte\n⬆️⬇️ **Up-/Downrank**: nächster Dienstgrad oder Wunsch-Dienstgrad\n⚠️ **Warn**: mit Dauer in Tagen, ab 3 aktiven Warns wird der Höhere Dienst gepingt\n🚪 **Teamkick**: Rollen weg, Dienstnummer wird frei\n🎓 **Ausbildung**: bestanden = Rolle\n📝 **Akten-Eintrag**: positiv, negativ oder Info\n🔢 **Dienstnummer** ändern • 🔎 **Akte ansehen**",
      color: Colors.RED,
      footer: { text: BRAND },
    }],
    components: [row(...keys.slice(0, 5).map(btn)), row(...keys.slice(5).map(btn))],
  };
}

export async function panelPick(env: Env, i: Interaction, aktion: string): Promise<Response> {
  const a = AKTIONEN[aktion];
  if (!a) return reply("Unbekannte Aktion.");
  const cfg = await getConfig(env, i.guild_id!);
  if (!darf(i, cfg, a.bereich) && !darf(i, cfg, "personal")) return reply("⛔ Dafür hast du keine Berechtigung.");
  return reply({
    content: `${a.emoji} **${a.label}**: Wähle das Mitglied aus.`,
    components: [row({ type: 5, custom_id: `personal:user:${aktion}`, placeholder: "Mitglied auswählen …", min_values: 1, max_values: 1 })],
  });
}

export async function panelUser(env: Env, ctx: ExecutionContext, i: Interaction, aktion: string): Promise<Response> {
  const uid: string = i.data.values?.[0];
  if (!uid) return reply("❌ Kein Mitglied ausgewählt.");
  const cfg = await getConfig(env, i.guild_id!);
  const a = AKTIONEN[aktion];
  if (!a || (!darf(i, cfg, a.bereich) && !darf(i, cfg, "personal"))) return reply("⛔ Dafür hast du keine Berechtigung.");
  if (aktion === "akte") return deferred(env, ctx, i, () => akteAnzeigen(env, i.guild_id!, uid));
  const name = i.data.resolved?.members?.[uid]?.nick || i.data.resolved?.users?.[uid]?.global_name || i.data.resolved?.users?.[uid]?.username || "Mitglied";
  const id = `personal:modal:${aktion}:${uid}`;
  const title = `${a.label}: ${name}`;
  switch (aktion) {
    case "einstellen":
      return modal(id, title, [
        { custom_id: "name", label: "Roblox-Name (@)", style: 1, required: true, max_length: 40 },
        { custom_id: "dienstnummer", label: "Dienstnummer (leer = nächste freie)", style: 1, required: false, max_length: 4 },
        { custom_id: "rang", label: "Dienstgrad-Kürzel (leer = BMA)", style: 1, required: false, max_length: 6, placeholder: RAENGE.map((r) => r.kurz).join(", ").slice(0, 100) },
      ]);
    case "uprank":
    case "downrank":
      return modal(id, title, [
        { custom_id: "rang", label: "Ziel-Dienstgrad (leer = nächster)", style: 1, required: false, max_length: 6, placeholder: "z. B. OBM" },
        { custom_id: "grund", label: "Grund", style: 2, required: aktion === "downrank", max_length: 500 },
      ]);
    case "warn":
      return modal(id, title, [
        { custom_id: "grund", label: "Grund", style: 2, required: true, max_length: 500 },
        { custom_id: "tage", label: "Wie viele Tage gilt der Warn?", style: 1, required: true, max_length: 4, placeholder: "z. B. 14" },
      ]);
    case "teamkick":
      return modal(id, title, [{ custom_id: "grund", label: "Grund", style: 2, required: true, max_length: 500 }]);
    case "ausbildung":
      return modal(id, title, [
        { custom_id: "kurz", label: "Ausbildung (Kürzel)", style: 1, required: true, max_length: 8, placeholder: AUSBILDUNGEN.map((x) => x.kurz).join(", ").slice(0, 100) },
        { custom_id: "ergebnis", label: "Ergebnis: bestanden / nicht bestanden", style: 1, required: true, max_length: 20, value: "bestanden" },
        { custom_id: "bemerkung", label: "Bemerkung", style: 2, required: false, max_length: 500 },
      ]);
    case "notiz":
      return modal(id, title, [
        { custom_id: "typ", label: "Art: positiv / negativ / info", style: 1, required: true, max_length: 10, value: "info" },
        { custom_id: "titel", label: "Titel", style: 1, required: true, max_length: 200 },
        { custom_id: "text", label: "Beschreibung", style: 2, required: false, max_length: 1500 },
      ]);
    case "dienstnummer":
      return modal(id, title, [{ custom_id: "nummer", label: "Neue Dienstnummer", style: 1, required: true, max_length: 4 }]);
  }
  return reply("Unbekannte Aktion.");
}

export async function panelModal(env: Env, ctx: ExecutionContext, i: Interaction, aktion: string, uid: string): Promise<Response> {
  const cfg = await getConfig(env, i.guild_id!);
  const a = AKTIONEN[aktion];
  if (!a || (!darf(i, cfg, a.bereich) && !darf(i, cfg, "personal"))) return reply("⛔ Dafür hast du keine Berechtigung.");
  const v = modalValues(i);
  const actor = actorOf(i);
  const g = i.guild_id!;
  return deferred(env, ctx, i, async () => {
    switch (aktion) {
      case "einstellen": return einstellen(env, g, actor, uid, { name: v.name, dienstnummer: v.dienstnummer, rang: v.rang });
      case "uprank":
      case "downrank": return rangAendern(env, g, actor, uid, aktion, { rang: v.rang, grund: v.grund });
      case "warn": return warnen(env, g, actor, uid, { grund: v.grund, tage: v.tage });
      case "teamkick": return teamkick(env, g, actor, uid, v.grund);
      case "ausbildung": {
        const e = v.ergebnis.trim().toLowerCase();
        const bestanden = e.startsWith("b") || e === "ja" || e === "✅";
        return ausbildungAusfuehren(env, g, actor, uid, v.kurz, bestanden ? "bestanden" : "nicht_bestanden", v.bemerkung);
      }
      case "notiz": return notiz(env, g, actor, uid, v.typ.trim().toLowerCase(), v.titel, v.text);
      case "dienstnummer": return dienstnummerSetzen(env, g, actor, uid, v.nummer);
    }
    return "Unbekannte Aktion.";
  });
}

// ---------------------------------------------------------------- /personal

export async function personalCommand(env: Env, ctx: ExecutionContext, i: Interaction): Promise<Response> {
  const sub = i.data.options[0];
  const o = Object.fromEntries((sub.options ?? []).map((x: any) => [x.name, x.value]));
  const cfg = await getConfig(env, i.guild_id!);
  if (!darf(i, cfg, "personal")) return reply("⛔ Nur die Personalverwaltung (Höherer Dienst) darf das.");
  const actor = actorOf(i);
  const g = i.guild_id!;
  const uid: string = o.nutzer;
  return deferred(env, ctx, i, async () => {
    switch (sub.name) {
      case "einstellen": return einstellen(env, g, actor, uid, { name: o.name, dienstnummer: o.dienstnummer, rang: o.rang });
      case "uprank":
      case "downrank": return rangAendern(env, g, actor, uid, sub.name, { rang: o.rang, grund: o.grund });
      case "warn": return warnen(env, g, actor, uid, { grund: o.grund, tage: o.tage });
      case "warn-entfernen": return warnEntfernen(env, g, actor, uid, Number(o.warn_id), o.grund);
      case "teamkick": return teamkick(env, g, actor, uid, o.grund);
      case "dienstnummer": return dienstnummerSetzen(env, g, actor, uid, o.nummer);
      case "name": return namenAendern(env, g, actor, uid, o.name);
      case "eintrag": return notiz(env, g, actor, uid, o.art, o.titel, o.text);
      case "akte": return akteAnzeigen(env, g, uid);
      case "nicknames": return nicknamesSync(env, g);
    }
    return "Unbekannter Befehl.";
  });
}

// ---------------------------------------------------------------- Cron

/** Stündlich: abgelaufene Warns deaktivieren (1 Abfrage, wenn keiner abgelaufen ist). */
export async function scheduledWarns(env: Env) {
  const { results } = await env.DB.prepare(
    "UPDATE akte_eintraege SET aktiv = 0 WHERE typ = 'warn' AND aktiv = 1 AND ablauf IS NOT NULL AND ablauf < ? RETURNING id, guild_id, user_id, titel",
  ).bind(Date.now()).all<{ id: number; guild_id: string; user_id: string; titel: string }>();
  const done = new Set<string>();
  for (const w of results) {
    const cfg = await getConfig(env, w.guild_id);
    await postLog(env, cfg.warn_log, { title: `⌛ Warn #${w.id} abgelaufen`, description: `<@${w.user_id}> • ${w.titel}`, color: Colors.GREY });
    const key = `${w.guild_id}:${w.user_id}`;
    if (!done.has(key)) {
      done.add(key);
      await refreshAkte(env, w.guild_id, w.user_id);
    }
  }
}

/** Setzt bei allen aktiven Mitgliedern den Nickname neu (Dienstnummer | Discord-Name). */
async function nicknamesSync(env: Env, guildId: string): Promise<string> {
  const cfg = await getConfig(env, guildId);
  if (cfg.nickname === "aus") return "ℹ️ Automatische Nicknames sind ausgeschaltet (`/einstellungen nickname`).";
  const { results } = await env.DB.prepare("SELECT user_id, dienstnummer, fahrzeug FROM personal WHERE guild_id = ? AND status = 'aktiv'")
    .bind(guildId).all<{ user_id: string; dienstnummer: number | null; fahrzeug: string | null }>();
  let ok = 0;
  const fehler: string[] = [];
  for (const p of results) {
    const m = await getMember(env, guildId, p.user_id);
    if (!m) continue;
    try {
      await discord(env, "PATCH", `/guilds/${guildId}/members/${p.user_id}`, { nick: nickFor(p, m).slice(0, 32) });
      ok++;
    } catch {
      fehler.push(`<@${p.user_id}>`);
    }
  }
  return `✅ ${ok} Nickname(s) aktualisiert.${fehler.length ? `\n⚠️ Nicht möglich (z. B. Server-Owner oder höhere Rolle als der Bot): ${fehler.join(", ")}` : ""}`;
}
