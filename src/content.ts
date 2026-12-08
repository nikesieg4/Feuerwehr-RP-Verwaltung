import ticketPanel from "../content/ticket-panel.md";
import regelwerk from "../content/discord-regelwerk.md";
import rollenInfo from "../content/rollen-info.md";
import fuhrpark from "../content/fuhrpark.md";
import bewerbungData from "../content/bewerbung.json";
import ticketData from "../content/tickets.json";
import rangData from "../content/raenge.json";
import ausbildungData from "../content/ausbildungen.json";

/** Info-Texte für /posten (Markdown: "# Titel", jede "## Überschrift" = eigener Block). */
export const INFO_TEXTS: Record<string, string> = {
  "discord-regelwerk": regelwerk,
  "rollen-info": rollenInfo,
  fuhrpark,
};

export const BRAND = "Berufsfeuerwehr Neustadt • Zentraler Service IT";

export interface Frage {
  id: string;
  frage: string;
  typ: "kurz" | "lang";
  max?: number;
  optional?: boolean;
}
export interface Bereich {
  id: string;
  name: string;
  emoji?: string;
  beschreibung?: string;
  fragen: Frage[];
}
export interface TicketArt {
  id: string;
  name: string;
  emoji?: string;
  beschreibung?: string;
  eigenes_panel?: boolean;
  felder?: { id: string; label: string; typ: "kurz" | "lang"; max?: number; optional?: boolean }[];
}
export interface Rang {
  kurz: string;
  name: string;
  laufbahn: string;
}
export interface Ausbildung {
  kurz: string;
  name: string;
  gruppe: string;
}

export const TICKET_PANEL_TEXT: string = ticketPanel;
export const BEREICHE: Bereich[] = (bewerbungData as { bereiche: Bereich[] }).bereiche;
export const TICKET_ARTEN: TicketArt[] = (ticketData as { arten: TicketArt[] }).arten;
/** Von unten (Index 0) nach oben. */
export const RAENGE: Rang[] = (rangData as { raenge: Rang[] }).raenge;
export const AUSBILDUNGEN: Ausbildung[] = (ausbildungData as { ausbildungen: Ausbildung[] }).ausbildungen;
export const LAUFBAHNEN: string[] = [...new Set(RAENGE.map((r) => r.laufbahn))];

export const findBereich = (id: string) => BEREICHE.find((b) => b.id === id);
export const findTicketArt = (id: string) => TICKET_ARTEN.find((t) => t.id === id);
export const rangIndex = (kurz: string | null | undefined) => RAENGE.findIndex((r) => r.kurz.toLowerCase() === String(kurz ?? "").toLowerCase());
export const findAusbildung = (kurz: string) => AUSBILDUNGEN.find((a) => a.kurz.toLowerCase() === kurz.trim().replace(/^\[|\]$/g, "").toLowerCase());
