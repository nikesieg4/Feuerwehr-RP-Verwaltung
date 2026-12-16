import DISPO from "../../content/dispo.json";

/** FMS-Status vom Fahrzeug an die Leitstelle (bundesweit einheitlich). */
export const STATUS: Record<number, { kurz: string; text: string }> = {
  0: { kurz: "Notruf", text: "Priorisierter Sprechwunsch" },
  1: { kurz: "Frei Funk", text: "Einsatzbereit über Funk" },
  2: { kurz: "Frei Wache", text: "Einsatzbereit auf Wache" },
  3: { kurz: "Übernommen", text: "Einsatz übernommen" },
  4: { kurz: "Einsatzort", text: "Ankunft am Einsatzort" },
  5: { kurz: "Sprechwunsch", text: "Sprechwunsch" },
  6: { kurz: "Außer Dienst", text: "Befristete Außerdienstnahme" },
  7: { kurz: "Pat. aufgen.", text: "Patient aufgenommen" },
  8: { kurz: "Am Ziel", text: "Am Transportziel" },
  9: { kurz: "Fremdanm.", text: "Fremdanmeldung / Handquittung" },
};

/** Status, die als Meldung bei der Leitstelle aufschlagen und quittiert werden müssen. */
export const MELDE_STATUS = [0, 5];

/** FMS-Kurztexte von der Leitstelle an das Fahrzeug. */
export const BEFEHLE: Record<string, string> = {
  J: "Sprechaufforderung",
  C: "Status melden",
  E: "Einrücken / Einsatz abgebrochen",
  F: "Über Draht melden",
  H: "Wache anfahren",
  L: "Lagemeldung abgeben",
  P: "Einsatz mit Polizei",
  U: "Unerlaubter Status",
  c: "Status korrigieren",
  d: "Transportziel durchgeben",
  h: "Zielklinik anfahren",
  o: "Warten, alle Plätze belegt",
};

export interface Stichwort {
  gruppe: string;
  kurz: string;
  text: string;
  aao: string[];
}

export const FUNKRUF: string = DISPO.funkruf;
export const FAHRZEUGTYPEN: string[] = DISPO.fahrzeugtypen;
export const STICHWORTE: Stichwort[] = DISPO.stichworte;

export const FUNKRUF_DRK: string = (DISPO as any).funkruf_drk ?? "Rotkreuz Neustadt";
/** Fahrzeugtypen, die das DRK anlegen darf. */
export const DRK_TYPEN: string[] = (DISPO as any).drk_typen ?? ["KdoW-OrgL", "RTW", "NEF", "ITW"];
