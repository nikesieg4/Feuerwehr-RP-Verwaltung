import type { Env } from "../env";
import { button, ButtonStyle, Colors, deferred, discord, row, type Interaction } from "../discord";
import { BEREICHE, BRAND, INFO_TEXTS, TICKET_ARTEN, TICKET_PANEL_TEXT } from "../content";
import { markdownToMessages } from "../markdown";
import { schichtPanelMessage } from "./schicht";
import { personalPanelMessage } from "./personal";
import { lehrgangPanelMessage } from "./ausbildung";
import { abmeldungPanelMessage } from "./abmeldung";
import { buildListe } from "./listen";

function panelEmbed(md: string, fallbackTitle: string, color: number) {
  const lines = md.replace(/\r\n/g, "\n").trim().split("\n");
  const title = lines[0].startsWith("# ") ? lines.shift()!.slice(2).trim() : fallbackTitle;
  return { title, description: lines.join("\n").trim().slice(0, 4000), color, footer: { text: BRAND } };
}

export async function buildPost(env: Env, guildId: string, key: string): Promise<Record<string, unknown>[]> {
  if (INFO_TEXTS[key]) return markdownToMessages(INFO_TEXTS[key], Colors.RED, BRAND).map((embeds) => ({ embeds }));
  switch (key) {
    case "ticket-panel":
      return [{
        embeds: [panelEmbed(TICKET_PANEL_TEXT, "🎫 Support", Colors.RED)],
        components: [row({
          type: 3,
          custom_id: "ticket:select",
          placeholder: "📂 Ticket-Kategorie auswählen …",
          options: TICKET_ARTEN.filter((t) => !t.eigenes_panel).slice(0, 25).map((t) => ({
            label: t.name.slice(0, 100), value: t.id, description: t.beschreibung?.slice(0, 100), ...(t.emoji ? { emoji: { name: t.emoji } } : {}),
          })),
        })],
      }];
    case "bewerbung-panel": {
      const b = BEREICHE[0];
      return [{
        embeds: [{
          title: "🪪 Bewerbung bei der Berufsfeuerwehr",
          description: `Du möchtest Teil der **Berufsfeuerwehr Neustadt** werden? Klick auf den Knopf und beantworte die ${b.fragen.length} Fragen (in ${Math.ceil(b.fragen.length / 5)} kurzen Teilen).\n\nDu bekommst eine Nachricht, sobald deine Bewerbung bearbeitet wurde.`,
          color: Colors.RED,
          footer: { text: BRAND },
        }],
        components: [row(button(`bewerbung:start:${b.id}`, "Jetzt bewerben", ButtonStyle.SUCCESS, b.emoji ?? "📝"))],
      }];
    }
    case "schicht-panel": return [schichtPanelMessage()];
    case "personal-panel": return [personalPanelMessage()];
    case "lehrgang-panel": return [lehrgangPanelMessage()];
    case "abmeldung-panel": return [abmeldungPanelMessage()];
    case "dienstnummern":
    case "rangordnung":
      return buildListe(env, guildId, key);
  }
  throw new Error(`Unbekannte Auswahl: ${key}`);
}

export function handlePosten(env: Env, ctx: ExecutionContext, i: Interaction): Response {
  const opts = Object.fromEntries((i.data.options ?? []).map((o: any) => [o.name, o.value]));
  const key: string = opts.was;
  const channelId: string = opts.kanal ?? i.channel_id!;
  const guildId = i.guild_id!;

  return deferred(env, ctx, i, async () => {
    const messages = await buildPost(env, guildId, key);
    const old = await env.DB.prepare("SELECT channel_id, message_ids FROM posted_messages WHERE guild_id = ? AND key = ?")
      .bind(guildId, key).first<{ channel_id: string; message_ids: string }>();
    let replaced = false;
    if (old && old.channel_id === channelId) {
      for (const id of JSON.parse(old.message_ids) as string[]) {
        try {
          await discord(env, "DELETE", `/channels/${old.channel_id}/messages/${id}`);
          replaced = true;
        } catch {
          /* schon gelöscht */
        }
      }
    }
    const ids: string[] = [];
    for (const m of messages) {
      const sent = await discord<{ id: string }>(env, "POST", `/channels/${channelId}/messages`, { allowed_mentions: { parse: [] }, ...m });
      ids.push(sent.id);
    }
    await env.DB.prepare(
      "INSERT INTO posted_messages (guild_id, key, channel_id, message_ids) VALUES (?, ?, ?, ?) ON CONFLICT(guild_id, key) DO UPDATE SET channel_id = excluded.channel_id, message_ids = excluded.message_ids",
    ).bind(guildId, key, channelId, JSON.stringify(ids)).run();
    const auto = key === "dienstnummern" || key === "rangordnung" ? " Die Liste aktualisiert sich ab jetzt automatisch." : "";
    return `✅ ${replaced ? "Aktualisiert" : "Gepostet"} in <#${channelId}>.${auto}`;
  });
}
