import type { Env } from "../env";
import {
  button, ButtonStyle, Colors, deferred, discord, displayName, json, modal, modalValues, reply, ResponseType, row, sendDM, userId, type Interaction,
} from "../discord";
import { darf, getConfig } from "../config";
import { AUSBILDUNGEN, BRAND, findAusbildung } from "../content";
import { ausbildungRole, getMember, guildRoles } from "../roles";
import { actorOf, akteEintragExtern, postLog, type Actor } from "./personal";

export async function ausbildungAusfuehren(
  env: Env, guildId: string, actor: Actor, uid: string, kurz: string, ergebnis: "bestanden" | "nicht_bestanden" | "entziehen", bemerkung?: string,
): Promise<string> {
  const a = findAusbildung(kurz);
  if (!a) throw new Error(`Unbekannte Ausbildung „${kurz}“. Möglich: ${AUSBILDUNGEN.map((x) => x.kurz).join(", ")}`);
  const cfg = await getConfig(env, guildId);
  const [roles, member] = await Promise.all([guildRoles(env, guildId), getMember(env, guildId, uid)]);
  if (!member) throw new Error("Diese Person ist nicht auf dem Server.");
  const role = ausbildungRole(roles, a);
  let rolleText = "";
  if (ergebnis !== "nicht_bestanden") {
    if (!role) rolleText = `\n⚠️ Rolle „[${a.kurz}] …“ nicht gefunden, keine Rolle geändert.`;
    else if (ergebnis === "bestanden") {
      await discord(env, "PUT", `/guilds/${guildId}/members/${uid}/roles/${role.id}`, undefined, `Ausbildung ${a.kurz} bestanden (${actor.name})`);
      rolleText = `\nRolle <@&${role.id}> vergeben.`;
    } else {
      await discord(env, "DELETE", `/guilds/${guildId}/members/${uid}/roles/${role.id}`, undefined, `Ausbildung ${a.kurz} entzogen (${actor.name})`);
      rolleText = `\nRolle <@&${role.id}> entfernt.`;
    }
  }
  const label = ergebnis === "bestanden" ? "✅ bestanden" : ergebnis === "nicht_bestanden" ? "❌ nicht bestanden" : "🚫 entzogen";
  await akteEintragExtern(env, guildId, uid, {
    typ: ergebnis === "entziehen" ? "ausbildung_entzogen" : "ausbildung",
    titel: `[${a.kurz}] ${a.name}: ${label.slice(2)}`,
    text: bemerkung ? `**Bemerkung:** ${bemerkung}` : null,
    von: actor.id,
  });
  await postLog(env, cfg.ausbildung_log, {
    title: `🎓 Ausbildung ${label}`,
    description: `<@${uid}> • **[${a.kurz}] ${a.name}**\n**Ausbilder:** <@${actor.id}>${bemerkung ? `\n**Bemerkung:** ${bemerkung}` : ""}`,
    color: ergebnis === "bestanden" ? Colors.GREEN : Colors.RED,
  });
  if (ergebnis !== "entziehen") {
    await sendDM(env, uid, { embeds: [{ title: `🎓 ${a.name}: ${label}`, description: bemerkung ?? "", color: ergebnis === "bestanden" ? Colors.GREEN : Colors.RED }] });
  }
  return `🎓 **[${a.kurz}] ${a.name}** für <@${uid}>: ${label}.${rolleText}`;
}

/** /ausbildung eintragen|entziehen|liste */
export async function ausbildungCommand(env: Env, ctx: ExecutionContext, i: Interaction): Promise<Response> {
  const sub = i.data.options[0];
  const o = Object.fromEntries((sub.options ?? []).map((x: any) => [x.name, x.value]));
  if (sub.name === "liste") {
    const groups = [...new Set(AUSBILDUNGEN.map((a) => a.gruppe))];
    return reply({
      embeds: [{
        title: "🎓 Ausbildungen",
        description: groups.map((g) => `**${g}**\n${AUSBILDUNGEN.filter((a) => a.gruppe === g).map((a) => `\`${a.kurz}\` ${a.name}`).join("\n")}`).join("\n\n"),
        color: Colors.BLUE,
      }],
    });
  }
  const cfg = await getConfig(env, i.guild_id!);
  if (!darf(i, cfg, "ausbildung") && !darf(i, cfg, "personal")) return reply("⛔ Nur Ausbilder dürfen Ausbildungen eintragen.");
  const actor = actorOf(i);
  const ergebnis = sub.name === "entziehen" ? "entziehen" : o.ergebnis === "nicht_bestanden" ? "nicht_bestanden" : "bestanden";
  return deferred(env, ctx, i, () => ausbildungAusfuehren(env, i.guild_id!, actor, o.nutzer, o.ausbildung, ergebnis, o.bemerkung ?? o.grund));
}

/** Autovervollständigung für die Ausbildung (mehr als 25 Einträge). */
export function ausbildungAutocomplete(i: Interaction): Response {
  const focused = (i.data.options?.[0]?.options ?? []).find((o: any) => o.focused);
  const q = String(focused?.value ?? "").toLowerCase();
  const choices = AUSBILDUNGEN.filter((a) => !q || a.kurz.toLowerCase().includes(q) || a.name.toLowerCase().includes(q))
    .slice(0, 25)
    .map((a) => ({ name: `[${a.kurz}] ${a.name}`.slice(0, 100), value: a.kurz }));
  return json({ type: 8, data: { choices } });
}

// ---------------------------------------------------------------- Lehrgang-Antrag (ohne Datenbank)

export function lehrgangPanelMessage() {
  const wichtig = AUSBILDUNGEN.filter((a) => a.gruppe === "Wichtige Ausbildungen");
  const rest = AUSBILDUNGEN.filter((a) => a.gruppe !== "Wichtige Ausbildungen");
  const opts = (list: typeof AUSBILDUNGEN) => list.slice(0, 25).map((a) => ({ label: `[${a.kurz}] ${a.name}`.slice(0, 100), value: a.kurz, description: a.gruppe }));
  return {
    embeds: [{
      title: "📊┃Lehrgang beantragen",
      description: "Du möchtest eine Ausbildung oder einen Lehrgang machen? Wähle ihn unten aus und schreib kurz, wann du Zeit hast. Ein Ausbilder meldet sich bei dir.",
      color: 0x14b8a6,
      footer: { text: BRAND },
    }],
    components: [
      row({ type: 3, custom_id: "lehrgang:select:1", placeholder: "🎓 Wichtige Ausbildungen …", options: opts(wichtig) }),
      row({ type: 3, custom_id: "lehrgang:select:2", placeholder: "🚗 Führerscheine & Lehrgänge …", options: opts(rest) }),
    ],
  };
}

export function lehrgangSelect(i: Interaction): Response {
  const a = findAusbildung(i.data.values?.[0] ?? "");
  if (!a) return reply("❌ Unbekannte Ausbildung.");
  return modal(`lehrgang:modal:${a.kurz}`, `Antrag: ${a.name}`, [
    { custom_id: "zeit", label: "Wann hast du Zeit?", style: 1, required: true, max_length: 200, placeholder: "z. B. Mo–Fr ab 18 Uhr" },
    { custom_id: "warum", label: "Warum möchtest du den Lehrgang machen?", style: 2, required: false, max_length: 800 },
  ]);
}

export function lehrgangModal(env: Env, ctx: ExecutionContext, i: Interaction, kurz: string): Response {
  const a = findAusbildung(kurz);
  const v = modalValues(i);
  return deferred(env, ctx, i, async () => {
    if (!a) return "❌ Unbekannte Ausbildung.";
    const cfg = await getConfig(env, i.guild_id!);
    const channel = cfg.lehrgang_kanal || cfg.ausbildung_log;
    if (!channel) return "⚙️ Lehrgang-Anträge sind noch nicht eingerichtet (`/einstellungen kanal`).";
    const uid = userId(i);
    await discord(env, "POST", `/channels/${channel}/messages`, {
      allowed_mentions: { parse: [] },
      embeds: [{
        title: `📊 Lehrgang-Antrag: [${a.kurz}] ${a.name}`,
        description: `**Von:** <@${uid}> (${displayName(i)})\n**Zeit:** ${v.zeit}${v.warum ? `\n**Warum:** ${v.warum}` : ""}`.slice(0, 4000),
        color: 0x14b8a6,
        footer: { text: `Antrag ${uid}:${a.kurz}` },
        timestamp: new Date().toISOString(),
      }],
      components: [row(button(`lehrgang:claim:${uid}:${a.kurz}`, "Übernehmen", ButtonStyle.PRIMARY, "📌"))],
    });
    return `✅ Dein Antrag für **${a.name}** wurde an die Ausbilder geschickt.`;
  });
}

export async function lehrgangClaim(env: Env, ctx: ExecutionContext, i: Interaction, uid: string, kurz: string): Promise<Response> {
  const cfg = await getConfig(env, i.guild_id!);
  if (!darf(i, cfg, "ausbildung") && !darf(i, cfg, "personal")) return reply("⛔ Nur Ausbilder können Anträge übernehmen.");
  const a = findAusbildung(kurz);
  const embed = { ...(i.message?.embeds?.[0] ?? {}), color: Colors.GREY };
  embed.description = `${embed.description ?? ""}\n\n📌 **Übernommen von** <@${userId(i)}>`;
  ctx.waitUntil(sendDM(env, uid, { content: `📌 Dein Lehrgang-Antrag **${a?.name ?? kurz}** wurde von ${displayName(i)} übernommen. Du wirst bald kontaktiert.` }).then(() => {}));
  return json({ type: ResponseType.UPDATE_MESSAGE, data: { embeds: [embed], components: [], allowed_mentions: { parse: [] } } });
}
