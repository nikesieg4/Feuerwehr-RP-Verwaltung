import type { Env } from "../env";
import { Colors, reply, type Interaction } from "../discord";
import { BEREICH_RECHTE, CONFIG_KEYS, getConfig, rolesOf, setConfig, type RechteBereich } from "../config";
import { AUSBILDUNGEN, RAENGE, TICKET_ARTEN } from "../content";
import { ausbildungRole, guildRoles, laufbahnRole, rankRole } from "../roles";

function fmt(key: string, value: string | undefined, guildId: string): string {
  if (!value) return "*nicht gesetzt*";
  if (key.includes("rolle")) return value === guildId ? "@everyone" : `<@&${value}>`;
  if (key.includes("kanal") || key.includes("kategorie") || key.includes("log") || key.includes("forum") || key.includes("leaderboard")) return `<#${value}>`;
  return `\`${value}\``;
}

export async function handleEinstellungen(env: Env, i: Interaction): Promise<Response> {
  const guildId = i.guild_id!;
  const sub = i.data.options[0];
  const o = Object.fromEntries((sub.options ?? []).map((x: any) => [x.name, x.value]));

  if (sub.name === "anzeigen") {
    const cfg = await getConfig(env, guildId);
    const lines = Object.entries(CONFIG_KEYS).map(([k, label]) => `**${label}:** ${k === "nickname" ? (cfg.nickname === "aus" ? "`aus`" : "`an`") : k === "dn_max" ? `\`${cfg.dn_max || 100}\`` : fmt(k, cfg[k], guildId)}`);
    const rechte = (Object.keys(BEREICH_RECHTE) as RechteBereich[]).map((b) => {
      const r = rolesOf(cfg, b);
      return `**${BEREICH_RECHTE[b]}:** ${r.length ? r.map((x) => `<@&${x}>`).join(" ") : b === "schicht" ? "alle" : b === "leitstelle" ? "*nur feste Leitstellen-Rolle*" : "*nur Admins*"}`;
    });
    const cats = TICKET_ARTEN.map((t) => `${t.emoji ?? ""} ${t.name}: ${cfg[`ticket_kategorie_${t.id}`] ? `<#${cfg[`ticket_kategorie_${t.id}`]}>` : "*Standard*"}`);
    return reply({
      embeds: [{
        title: "⚙️ Einstellungen – Zentraler Service IT",
        description: `${lines.join("\n")}\n\n__**Berechtigungen**__\n${rechte.join("\n")}\n\n__**Ticket-Kategorien**__\n${cats.join("\n")}`.slice(0, 4000),
        color: Colors.GREY,
      }],
    });
  }

  if (sub.name === "pruefen") {
    // Prüft, ob alle Dienstgrad-, Laufbahn- und Ausbildungsrollen gefunden werden
    const roles = await guildRoles(env, guildId, true);
    const fehlt = RAENGE.filter((r) => !rankRole(roles, r)).map((r) => r.kurz);
    const lb = [...new Set(RAENGE.map((r) => r.laufbahn))].filter((l) => !laufbahnRole(roles, l));
    const fa = AUSBILDUNGEN.filter((a) => !ausbildungRole(roles, a)).map((a) => a.kurz);
    return reply(
      fehlt.length || lb.length || fa.length
        ? `⚠️ Nicht gefunden:\n${fehlt.length ? `**Dienstgrade:** ${fehlt.join(", ")}\n` : ""}${lb.length ? `**Laufbahn-Rollen:** ${lb.join(", ")}\n` : ""}${fa.length ? `**Ausbildungen:** ${fa.join(", ")}` : ""}`
        : `✅ Alle ${RAENGE.length} Dienstgrade, Laufbahn-Rollen und Ausbildungen wurden gefunden.`,
    );
  }

  if (sub.name === "berechtigung") {
    const cfg = await getConfig(env, guildId);
    const b = o.bereich as RechteBereich;
    const list = new Set(rolesOf(cfg, b));
    if (o.aktion === "entfernen") list.delete(o.rolle);
    else list.add(o.rolle);
    await setConfig(env, guildId, `perm_${b}`, JSON.stringify([...list]));
    return reply(`✅ **${BEREICH_RECHTE[b]}:** ${list.size ? [...list].map((x) => `<@&${x}>`).join(" ") : "nur Admins"}`);
  }

  if (sub.name === "ticket-kategorie") {
    const key = o.art ? `ticket_kategorie_${o.art}` : "ticket_kategorie";
    await setConfig(env, guildId, key, o.kategorie);
    return reply(`✅ Tickets${o.art ? ` der Art **${TICKET_ARTEN.find((t) => t.id === o.art)?.name ?? o.art}**` : ""} werden in <#${o.kategorie}> erstellt.`);
  }

  if (sub.name === "kanal") {
    await setConfig(env, guildId, o.zweck, o.kanal);
    return reply(`✅ ${CONFIG_KEYS[o.zweck as keyof typeof CONFIG_KEYS] ?? o.zweck}: <#${o.kanal}>`);
  }
  if (sub.name === "rolle") {
    await setConfig(env, guildId, o.zweck, o.entfernen ? null : o.rolle);
    return reply(`✅ ${CONFIG_KEYS[o.zweck as keyof typeof CONFIG_KEYS] ?? o.zweck}: ${o.entfernen ? "entfernt" : `<@&${o.rolle}>`}`);
  }
  if (sub.name === "dienstnummer-limit") {
    await setConfig(env, guildId, "dn_max", String(o.max));
    return reply(`✅ Dienstnummern gehen jetzt bis **${o.max}** (1–10 bleiben reserviert).`);
  }
  if (sub.name === "nickname") {
    await setConfig(env, guildId, "nickname", o.an ? "an" : "aus");
    return reply(o.an ? "✅ Der Bot setzt den Nickname automatisch (`1100/n/a/DN | Discord-Name`)." : "✅ Der Bot ändert keine Nicknames mehr.");
  }
  return reply("❌ Unbekannte Einstellung.");
}
