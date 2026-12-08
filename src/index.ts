import type { Env } from "./env";
import { InteractionType, json, reply, ResponseType, type Interaction } from "./discord";
import { verifyDiscordRequest } from "./verify";
export { Gateway } from "./gateway";
export { Dispo } from "./dispo/do";
import { handleDispo } from "./dispo/routes";
import { handleSchichtButton, scheduledLeaderboards, schichtCommand } from "./handlers/schicht";
import { handlePosten } from "./handlers/posten";
import { handleEinstellungen } from "./handlers/einstellungen";
import { claimTicket, closeTicket, deleteTicket, openTicketButton, reopenTicket, submitTicketModal, ticketCommand } from "./handlers/tickets";
import { BEREICHE } from "./content";
import { acceptButton, rejectButton, rejectModal, showApplicationForm, statusCommand, submitApplicationModal } from "./handlers/bewerbung";
import { panelModal, panelPick, panelUser, personalCommand, scheduledWarns, verlauf } from "./handlers/personal";
import { ausbildungAutocomplete, ausbildungCommand, lehrgangClaim, lehrgangModal, lehrgangSelect } from "./handlers/ausbildung";
import { abmeldungEnde, abmeldungListe, abmeldungModal, abmeldungStart, scheduledAbmeldungen } from "./handlers/abmeldung";

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);

    if (req.method === "GET" && url.pathname === "/status") {
      try {
        return await env.GATEWAY.get(env.GATEWAY.idFromName("main")).fetch("https://gateway/status");
      } catch (err) {
        return Response.json({ fehler: String(err instanceof Error ? err.stack ?? err.message : err) }, { status: 500 });
      }
    }
    if (url.pathname === "/dispo" || url.pathname.startsWith("/dispo/")) return handleDispo(req, env);
    if (req.method === "GET" && url.pathname === "/") {
      return new Response("Zentraler Service IT Automatisierung läuft ✅", { headers: { "content-type": "text/plain;charset=UTF-8" } });
    }
    if (req.method !== "POST" || (url.pathname !== "/" && url.pathname !== "/interactions")) {
      return new Response("Not found", { status: 404 });
    }

    const body = await req.text();
    const valid = await verifyDiscordRequest(env.DISCORD_PUBLIC_KEY, req.headers.get("x-signature-ed25519"), req.headers.get("x-signature-timestamp"), body);
    if (!valid) return new Response("Ungültige Signatur", { status: 401 });

    const i = JSON.parse(body) as Interaction;
    if (i.type === InteractionType.PING) return json({ type: ResponseType.PONG });
    if (!i.guild_id) return reply("Dieser Bot funktioniert nur auf dem Server der Berufsfeuerwehr.");

    try {
      return await route(env, ctx, i);
    } catch (err) {
      console.error(err);
      return reply(`❌ ${err instanceof Error && !err.message.startsWith("D1") ? err.message : "Da ist etwas schiefgelaufen. Bitte versuch es nochmal."}`);
    }
  },

  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) {
    // Online-Status (keine Datenbank)
    ctx.waitUntil(env.GATEWAY.get(env.GATEWAY.idFromName("main")).fetch("https://gateway/ensure").catch(() => {}));
    // Stündlich: Wochenwechsel Leaderboard, abgelaufene Warns und Abmeldungen (je 1 Abfrage, wenn nichts zu tun ist)
    if (new Date(event.scheduledTime).getUTCMinutes() === 0) {
      ctx.waitUntil(scheduledLeaderboards(env).catch(console.error));
      ctx.waitUntil(scheduledWarns(env).catch(console.error));
      ctx.waitUntil(scheduledAbmeldungen(env).catch(console.error));
    }
  },
} satisfies ExportedHandler<Env>;

async function route(env: Env, ctx: ExecutionContext, i: Interaction): Promise<Response> {
  if (i.type === InteractionType.AUTOCOMPLETE) {
    if (i.data.name === "ausbildung") return ausbildungAutocomplete(i);
    return json({ type: 8, data: { choices: [] } });
  }

  if (i.type === InteractionType.APPLICATION_COMMAND) {
    const sub = i.data.options?.[0]?.name;
    switch (i.data.name) {
      case "posten": return handlePosten(env, ctx, i);
      case "einstellungen": return handleEinstellungen(env, i);
      case "personal": return personalCommand(env, ctx, i);
      case "ausbildung": return ausbildungCommand(env, ctx, i);
      case "abmeldung":
        if (sub === "liste") return abmeldungListe(env, i);
        return abmeldungStart();
      case "ticket": return ticketCommand(env, ctx, i);
      case "bewerbung":
        if (sub === "status") return statusCommand(env, i);
        return showApplicationForm(env, i, BEREICHE[0].id);
      case "schicht": return schichtCommand(env, ctx, i);
    }
    return reply("Unbekannter Befehl.");
  }

  if (i.type === InteractionType.MESSAGE_COMPONENT || i.type === InteractionType.MODAL_SUBMIT) {
    const [area, action, arg, arg2] = String(i.data.custom_id).split(":");
    const isModal = i.type === InteractionType.MODAL_SUBMIT;

    if (area === "personal") {
      if (action === "pick") return panelPick(env, i, arg);
      if (action === "user") return panelUser(env, ctx, i, arg);
      if (action === "modal" && isModal) return panelModal(env, ctx, i, arg, arg2);
      if (action === "verlauf") return verlauf(env, i, arg, Number(arg2 ?? 0));
    }
    if (area === "lehrgang") {
      if (action === "select") return lehrgangSelect(i);
      if (action === "modal" && isModal) return lehrgangModal(env, ctx, i, arg);
      if (action === "claim") return lehrgangClaim(env, ctx, i, arg, arg2);
    }
    if (area === "abmeldung") {
      if (action === "start") return abmeldungStart();
      if (action === "modal" && isModal) return abmeldungModal(env, ctx, i);
      if (action === "ende") return abmeldungEnde(env, i, Number(arg));
    }
    if (area === "ticket") {
      if (action === "open") return openTicketButton(env, i, arg);
      if (action === "select") return openTicketButton(env, i, i.data.values?.[0]);
      if (action === "modal" && isModal) return submitTicketModal(env, ctx, i, arg);
      if (action === "claim") return claimTicket(env, i);
      if (action === "close") return closeTicket(env, ctx, i);
      if (action === "reopen") return reopenTicket(env, ctx, i);
      if (action === "delete") return deleteTicket(env, ctx, i);
    }
    if (area === "bewerbung") {
      if (action === "start") return showApplicationForm(env, i, arg);
      if (action === "select") return showApplicationForm(env, i, i.data.values?.[0]);
      if (action === "modal" && isModal) return submitApplicationModal(env, ctx, i, arg, Number(arg2 ?? 0));
      if (action === "weiter") return showApplicationForm(env, i, arg, Number(arg2));
      if (action === "accept") return acceptButton(env, ctx, i, Number(arg));
      if (action === "reject") return rejectButton(env, i, Number(arg));
      if (action === "rejectmodal" && isModal) return rejectModal(env, ctx, i, Number(arg));
    }
    if (area === "schicht") return handleSchichtButton(env, ctx, i, action);
  }
  return reply("Diese Aktion kenne ich nicht (mehr).");
}
