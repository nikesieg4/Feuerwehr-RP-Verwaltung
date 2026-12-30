import { DurableObject } from "cloudflare:workers";
import type { DispoEnv, Org } from "./env";
import type { DispoUser } from "./auth";
import { drkPersonal } from "./drkbot";
import { BEFEHLE, DRK_TYPEN, FAHRZEUGTYPEN, FUNKRUF, FUNKRUF_DRK, MELDE_STATUS, STATUS, STICHWORTE } from "./fms";

/**
 * Live-Betrieb des Dispositionssystems: ein Durable Object für den ganzen Server.
 * Fahrzeuge, Status, Meldungen und Einsätze liegen im Speicher des Objekts (nicht in D1).
 * Alle Browser hängen per WebSocket dran und bekommen jede Änderung sofort.
 * D1 wird nur für die Personalliste gelesen (Auswahl Fahrzeugführer), höchstens alle 5 Minuten.
 */

export interface Fahrzeug {
  id: string;
  org?: Org; // fehlt = Feuerwehr
  typ: string;
  kennung: string; // "1100/1"
  zug?: string | null; // z. B. "1. Zug", nur Feuerwehr; die AAO bevorzugt Fahrzeuge aus einem Zug
  fzf: string | null; // User-ID Fahrzeugführer
  besatzung: string[];
  status: number;
  statusSeit: number;
  sprechwunsch: number | null; // 0 oder 5, bis die Leitstelle quittiert
  einsatz: number | null;
  alarm: boolean; // alarmiert, Status 3 steht noch aus
  befehl: { code: string; at: number } | null;
}

export interface Einsatz {
  nr: number;
  nummer: string; // "261208-003"
  stichwort: string;
  text: string;
  adresse: string;
  meldung: string;
  angelegt: number;
  von: string;
  fahrzeuge: string[]; // aktuell gebunden
  alle: string[]; // jemals alarmiert
  offen: boolean;
  ende: number | null;
  log: { at: number; text: string }[];
  pos: { x: number; y: number } | null; // Einsatzort auf der Karte
}

export interface Hydrant {
  id: string;
  name: string;
  typ: string; // unterflur | ueberflur | wand | offen
  zustand: string; // ok | offen | kaputt
  x: number;
  y: number;
  notiz: string;
}

export interface Meldung {
  id: number;
  fz: string;
  status: number;
  at: number;
  quittiert: { von: string; at: number; code: string } | null;
}

interface State {
  fahrzeuge: Fahrzeug[];
  einsaetze: Einsatz[];
  meldungen: Meldung[];
  personen: Record<string, string>; // User-ID → Anzeigename
  orgs: Record<string, Org>; // User-ID → Feuerwehr oder DRK
  hydranten: Hydrant[];
  zaehler: { tag: string; n: number; nr: number; meldung: number };
}

const LEER: State = { fahrzeuge: [], einsaetze: [], meldungen: [], personen: {}, orgs: {}, hydranten: [], zaehler: { tag: "", n: 0, nr: 0, meldung: 0 } };
const MAX_ABGESCHLOSSEN = 30;
const MAX_MELDUNGEN = 50;
const PERSONAL_TTL = 5 * 60_000;
const KARTE = { w: 6151, h: 3501 };
const HYD_TYPEN = ["unterflur", "ueberflur", "wand", "offen"];
const HYD_ZUSTAND = ["ok", "offen", "kaputt"];
const MAX_HYDRANTEN = 1000;

function pos(v: any): { x: number; y: number } | null {
  if (!v || typeof v !== "object") return null;
  const x = Math.round(Number(v.x)), y = Math.round(Number(v.y));
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > KARTE.w || y > KARTE.h) return null;
  return { x, y };
}

type Msg = Record<string, any>;

export class Dispo extends DurableObject<DispoEnv> {
  private s: State = structuredClone(LEER);
  private personal: { at: number; list: { id: string; name: string }[] } | null = null;
  private personalDrk: { at: number; list: { id: string; name: string }[] } | null = null;

  constructor(ctx: DurableObjectState, env: DispoEnv) {
    super(ctx, env);
    // Herzschlag der Browser beantworten, ohne das Objekt zu wecken
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    ctx.blockConcurrencyWhile(async () => {
      this.s = { ...structuredClone(LEER), ...((await ctx.storage.get<State>("state")) ?? {}) };
    });
  }

  async fetch(req: Request): Promise<Response> {
    if (req.headers.get("upgrade") !== "websocket") return new Response("WebSocket erwartet", { status: 426 });
    const user = JSON.parse(req.headers.get("x-dispo-user") ?? "null") as DispoUser | null;
    if (!user) return new Response("Nicht angemeldet", { status: 401 });

    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment(user);
    user.org = user.org ?? "fw";
    if (this.s.personen[user.id] !== user.name || this.s.orgs[user.id] !== user.org) {
      this.s.personen[user.id] = user.name;
      this.s.orgs[user.id] = user.org;
      await this.save();
    }
    this.send(pair[1], {
      t: "hallo",
      ich: { id: user.id, name: user.name, ls: user.ls, wl: user.wl, org: user.org },
      config: { funkruf: FUNKRUF, funkrufDrk: FUNKRUF_DRK, typen: user.org === "drk" ? DRK_TYPEN : FAHRZEUGTYPEN, drkTypen: DRK_TYPEN, stichworte: STICHWORTE, status: STATUS, befehle: BEFEHLE, melde: MELDE_STATUS },
    });
    this.send(pair[1], { t: "state", s: this.oeffentlich(), online: this.online() });
    this.send(pair[1], { t: "hyd", list: this.s.hydranten });
    if (user.wl && user.org === "fw") this.send(pair[1], { t: "personal", list: await this.personalListe() });
    if (user.ls || (user.wl && user.org === "drk")) this.send(pair[1], { t: "personal_drk", list: await this.personalDrkListe() });
    this.broadcastOnline();
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const user = ws.deserializeAttachment() as DispoUser;
    if (user.exp < Date.now()) {
      this.send(ws, { t: "abgelaufen" });
      ws.close(4001, "Sitzung abgelaufen");
      return;
    }
    let m: Msg;
    try {
      m = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw));
    } catch {
      return;
    }
    try {
      if (m.t === "fz_besatzung") await this.personalDrkListe(); // Namen für DRK-Besatzungen
      const events = this.handle(user, m);
      if (events === null) return;
      await this.save();
      if (String(m.t).startsWith("hyd_")) this.broadcast({ t: "hyd", list: this.s.hydranten });
      else this.broadcast({ t: "state", s: this.oeffentlich(), online: this.online() });
      for (const e of events) this.broadcast(e);
    } catch (err) {
      this.send(ws, { t: "fehler", text: err instanceof Error ? err.message : String(err) });
    }
  }

  async webSocketClose(ws: WebSocket) {
    try {
      ws.close();
    } catch {
      /* schon zu */
    }
    this.broadcastOnline(ws);
  }

  async webSocketError(ws: WebSocket) {
    this.broadcastOnline(ws);
  }

  // ---------------------------------------------------------------------------

  /** Führt eine Aktion aus. Gibt Ereignisse zurück (für Töne/Popups) oder null, wenn sich nichts geändert hat. */
  private handle(u: DispoUser, m: Msg): Msg[] | null {
    const now = Date.now();
    const ev: Msg[] = [];

    switch (m.t) {
      case "status": {
        const fz = this.fz(m.fz);
        const s = Number(m.s);
        if (!(s in STATUS)) throw new Error("Unbekannter Status.");
        if (!u.ls && fz.fzf !== u.id) throw new Error("Nur der Fahrzeugführer kann den Status setzen.");
        const funk = this.funk(fz);

        if (MELDE_STATUS.includes(s)) {
          // Sprechwunsch / Notruf: Status bleibt, Meldung geht an die Leitstelle
          fz.sprechwunsch = s === 0 || fz.sprechwunsch !== 0 ? s : fz.sprechwunsch;
          const offen = this.s.meldungen.find((x) => x.fz === fz.id && !x.quittiert);
          if (offen) {
            if (s === 0) offen.status = 0;
          } else {
            this.s.meldungen.unshift({ id: ++this.s.zaehler.meldung, fz: fz.id, status: s, at: now, quittiert: null });
            this.s.meldungen = this.s.meldungen.slice(0, MAX_MELDUNGEN);
          }
          this.log(fz, `${funk}: Status ${s} (${STATUS[s].text})`, now);
          ev.push({ t: "meldung", fz: fz.id, status: s });
          return ev;
        }

        const alt = fz.status;
        fz.status = s;
        fz.statusSeit = now;
        fz.befehl = null;
        if (s === 3) fz.alarm = false;
        this.log(fz, `${funk}: Status ${s} (${STATUS[s].text})${u.ls && fz.fzf !== u.id ? ` – gesetzt von Leitstelle` : ""}`, now);
        // Status 1/2 nach einem Einsatz: Fahrzeug ist wieder frei
        if ((s === 1 || s === 2) && fz.einsatz !== null && alt !== s) this.loese(fz, now, "wieder einsatzbereit");
        if (s === 6 && fz.einsatz !== null) this.loese(fz, now, "befristet außer Dienst");
        ev.push({ t: "status", fz: fz.id, s });
        return ev;
      }

      case "quittieren": {
        this.ls(u);
        const me = this.s.meldungen.find((x) => x.id === Number(m.id));
        if (!me || me.quittiert) return null;
        const code = m.code && m.code in BEFEHLE ? m.code : "J";
        me.quittiert = { von: u.id, at: now, code };
        const fz = this.s.fahrzeuge.find((f) => f.id === me.fz);
        if (fz) {
          fz.sprechwunsch = null;
          fz.befehl = { code, at: now };
          this.log(fz, `Leitstelle an ${this.funk(fz)}: ${code} (${BEFEHLE[code]})`, now);
          ev.push({ t: "befehl", fz: fz.id, code });
        }
        return ev;
      }

      case "befehl": {
        this.ls(u);
        const fz = this.fz(m.fz);
        if (!(m.code in BEFEHLE)) throw new Error("Unbekannter Befehl.");
        fz.befehl = { code: m.code, at: now };
        if (m.code === "J" && fz.sprechwunsch !== null) {
          fz.sprechwunsch = null;
          for (const x of this.s.meldungen) if (x.fz === fz.id && !x.quittiert) x.quittiert = { von: u.id, at: now, code: "J" };
        }
        if (m.code === "E" && fz.einsatz !== null) this.loese(fz, now, "einrücken");
        this.log(fz, `Leitstelle an ${this.funk(fz)}: ${m.code} (${BEFEHLE[m.code]})`, now);
        ev.push({ t: "befehl", fz: fz.id, code: m.code });
        return ev;
      }

      case "fz_neu": {
        this.wl(u);
        const org: Org = u.org === "drk" ? "drk" : m.org === "drk" && u.ls ? "drk" : "fw";
        const typ = String(m.typ ?? "").trim();
        if (org === "drk" && !DRK_TYPEN.includes(typ)) throw new Error(`Das DRK kann nur ${DRK_TYPEN.join(", ")} anlegen.`);
        const kennung = String(m.kennung ?? "").trim().slice(0, 20);
        if (!typ || !kennung) throw new Error("Typ und Kennung angeben (z. B. LHF und 1100/1).");
        if (this.s.fahrzeuge.some((f) => f.typ === typ && f.kennung === kennung)) throw new Error("Dieses Fahrzeug gibt es schon.");
        this.s.fahrzeuge.push({
          id: crypto.randomUUID().slice(0, 8),
          org,
          typ: typ.slice(0, 20),
          kennung,
          zug: org === "fw" ? zugName(m.zug) : null,
          fzf: null,
          besatzung: [],
          status: 2,
          statusSeit: now,
          sprechwunsch: null,
          einsatz: null,
          alarm: false,
          befehl: null,
        });
        this.sortiere();
        return ev;
      }

      case "fz_bearbeiten": {
        const fz = this.verwalte(u, m.fz);
        const typ = String(m.typ ?? "").trim().slice(0, 20);
        const kennung = String(m.kennung ?? "").trim().slice(0, 20);
        if (!typ || !kennung) throw new Error("Typ und Kennung angeben (z. B. LHF und 1100/1).");
        if (fz.org === "drk" && !DRK_TYPEN.includes(typ)) throw new Error(`Das DRK kann nur ${DRK_TYPEN.join(", ")} haben.`);
        if (this.s.fahrzeuge.some((f) => f.id !== fz.id && f.typ === typ && f.kennung === kennung)) throw new Error("Dieses Fahrzeug gibt es schon.");
        const zug = fz.org === "drk" ? null : m.zug === undefined ? fz.zug ?? null : zugName(m.zug);
        if (fz.typ === typ && fz.kennung === kennung && (fz.zug ?? null) === zug) return null;
        const alt = this.funk(fz);
        if (fz.typ !== typ || fz.kennung !== kennung) {
          fz.typ = typ;
          fz.kennung = kennung;
          this.log(fz, `${alt} umbenannt in ${this.funk(fz)}`, now);
        }
        fz.zug = zug;
        this.sortiere();
        return ev;
      }

      case "fz_loeschen": {
        const fz = this.verwalte(u, m.fz);
        if (fz.einsatz !== null) this.loese(fz, now, "außer Dienst");
        this.s.fahrzeuge = this.s.fahrzeuge.filter((f) => f.id !== fz.id);
        for (const x of this.s.meldungen) if (x.fz === fz.id && !x.quittiert) x.quittiert = { von: u.id, at: now, code: "–" };
        return ev;
      }

      case "fz_besatzung": {
        const fz = this.verwalte(u, m.fz);
        const fzf = m.fzf ? String(m.fzf) : null;
        const besatzung = [...new Set((Array.isArray(m.besatzung) ? m.besatzung : []).map(String))].filter((x) => x !== fzf).slice(0, 9);
        // Niemand sitzt auf zwei Fahrzeugen
        const neu = [fzf, ...besatzung].filter(Boolean) as string[];
        for (const f of this.s.fahrzeuge) {
          if (f.id === fz.id) continue;
          if (f.fzf && neu.includes(f.fzf)) f.fzf = null;
          f.besatzung = f.besatzung.filter((x) => !neu.includes(x));
        }
        fz.fzf = fzf;
        fz.besatzung = besatzung;
        const drk = fz.org === "drk";
        const liste = drk ? this.personalDrk?.list : this.personal?.list;
        for (const id of neu) {
          if (this.s.personen[id]) continue;
          this.s.personen[id] = liste?.find((p) => p.id === id)?.name ?? id;
          if (drk) this.s.orgs[id] = "drk";
        }
        return ev;
      }

      case "einsatz_neu": {
        this.ls(u);
        const sw = STICHWORTE.find((x) => x.kurz === m.stichwort);
        if (!sw) throw new Error("Stichwort auswählen.");
        const adresse = String(m.adresse ?? "").trim().slice(0, 120);
        if (!adresse) throw new Error("Einsatzort angeben.");
        const tag = new Date(now).toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" }).replace(/-/g, "").slice(2);
        if (this.s.zaehler.tag !== tag) this.s.zaehler = { ...this.s.zaehler, tag, n: 0 };
        const e: Einsatz = {
          nr: ++this.s.zaehler.nr,
          nummer: `${tag}-${String(++this.s.zaehler.n).padStart(3, "0")}`,
          stichwort: sw.kurz,
          text: sw.text,
          adresse,
          meldung: String(m.meldung ?? "").trim().slice(0, 500),
          angelegt: now,
          von: u.id,
          fahrzeuge: [],
          alle: [],
          offen: true,
          ende: null,
          log: [{ at: now, text: `Einsatz angelegt: ${sw.kurz} – ${adresse}` }],
          pos: pos(m.pos),
        };
        this.s.einsaetze.unshift(e);
        ev.push(...this.alarmiere(e, m.fahrzeuge, now));
        return ev;
      }

      case "einsatz_alarm": {
        this.ls(u);
        const e = this.einsatz(m.nr);
        ev.push(...this.alarmiere(e, m.fahrzeuge, now));
        return ev;
      }

      case "einsatz_entfernen": {
        this.ls(u);
        const e = this.einsatz(m.nr);
        const fz = this.fz(m.fz);
        if (fz.einsatz !== e.nr) return null;
        this.loese(fz, now, "von Leitstelle entfernt");
        return ev;
      }

      case "einsatz_notiz": {
        this.ls(u);
        const e = this.einsatz(m.nr);
        const text = String(m.text ?? "").trim().slice(0, 300);
        if (!text) return null;
        e.log.push({ at: now, text: `Notiz: ${text}` });
        return ev;
      }

      case "einsatz_pos": {
        this.ls(u);
        const e = this.einsatz(m.nr);
        e.pos = pos(m.pos);
        e.log.push({ at: now, text: e.pos ? "Einsatzort auf der Karte gesetzt" : "Einsatzort auf der Karte entfernt" });
        return ev;
      }

      case "hyd_set": {
        this.wl(u);
        this.nurFw(u);
        const h = m.h ?? {};
        const p = pos(h);
        if (!p) throw new Error("Position liegt nicht auf der Karte.");
        const alt = h.id ? this.s.hydranten.find((x) => x.id === h.id) : null;
        if (!alt && this.s.hydranten.length >= MAX_HYDRANTEN) throw new Error("Zu viele Hydranten.");
        const neu: Hydrant = {
          id: alt?.id ?? crypto.randomUUID().slice(0, 8),
          name: String(h.name ?? "").trim().slice(0, 60) || `H-${String(this.s.hydranten.length + 1).padStart(2, "0")}`,
          typ: HYD_TYPEN.includes(h.typ) ? h.typ : alt?.typ ?? "unterflur",
          zustand: HYD_ZUSTAND.includes(h.zustand) ? h.zustand : alt?.zustand ?? "ok",
          x: p.x,
          y: p.y,
          notiz: String(h.notiz ?? alt?.notiz ?? "").trim().slice(0, 200),
        };
        if (alt) Object.assign(alt, neu);
        else this.s.hydranten.push(neu);
        return ev;
      }

      case "hyd_del": {
        this.wl(u);
        this.nurFw(u);
        const n = this.s.hydranten.length;
        this.s.hydranten = this.s.hydranten.filter((x) => x.id !== m.id);
        return n === this.s.hydranten.length ? null : ev;
      }

      case "hyd_import": {
        this.wl(u);
        this.nurFw(u);
        const list = Array.isArray(m.list) ? m.list : [];
        let n = 0;
        for (const h of list) {
          const p = pos(h);
          if (!p || this.s.hydranten.length >= MAX_HYDRANTEN) continue;
          if (this.s.hydranten.some((x) => x.x === p.x && x.y === p.y)) continue;
          this.s.hydranten.push({
            id: crypto.randomUUID().slice(0, 8),
            name: String(h.name ?? "").trim().slice(0, 60) || `H-${String(this.s.hydranten.length + 1).padStart(2, "0")}`,
            typ: HYD_TYPEN.includes(h.typ) ? h.typ : "unterflur",
            zustand: HYD_ZUSTAND.includes(h.zustand) ? h.zustand : "offen",
            x: p.x,
            y: p.y,
            notiz: String(h.notiz ?? "").trim().slice(0, 200),
          });
          n++;
        }
        if (!n) throw new Error("Keine neuen Hydranten gefunden.");
        ev.push({ t: "info", text: `${n} Hydranten übernommen.` });
        return ev;
      }

      case "einsatz_ende": {
        this.ls(u);
        const e = this.einsatz(m.nr);
        for (const id of [...e.fahrzeuge]) {
          const fz = this.s.fahrzeuge.find((f) => f.id === id);
          if (fz) this.loese(fz, now, "Einsatz beendet");
        }
        e.offen = false;
        e.ende = now;
        e.log.push({ at: now, text: "Einsatz abgeschlossen" });
        const offen = this.s.einsaetze.filter((x) => x.offen);
        const zu = this.s.einsaetze.filter((x) => !x.offen).slice(0, MAX_ABGESCHLOSSEN);
        this.s.einsaetze = [...offen, ...zu];
        return ev;
      }
    }
    return null;
  }

  private alarmiere(e: Einsatz, ids: unknown, now: number): Msg[] {
    if (!e.offen) throw new Error("Der Einsatz ist schon abgeschlossen.");
    const list = (Array.isArray(ids) ? ids : []).map(String);
    const ev: Msg[] = [];
    for (const id of list) {
      const fz = this.s.fahrzeuge.find((f) => f.id === id);
      if (!fz || fz.einsatz === e.nr) continue;
      if (fz.einsatz !== null) this.loese(fz, now, `umdisponiert zu ${e.nummer}`);
      fz.einsatz = e.nr;
      fz.alarm = true;
      fz.befehl = null;
      e.fahrzeuge.push(fz.id);
      if (!e.alle.includes(fz.id)) e.alle.push(fz.id);
      e.log.push({ at: now, text: `${this.funk(fz)} alarmiert` });
      ev.push({ t: "alarm", fz: fz.id, nr: e.nr });
    }
    return ev;
  }

  /** Fahrzeug aus seinem Einsatz lösen. */
  private loese(fz: Fahrzeug, now: number, grund: string) {
    const e = this.s.einsaetze.find((x) => x.nr === fz.einsatz);
    if (e) {
      e.fahrzeuge = e.fahrzeuge.filter((x) => x !== fz.id);
      e.log.push({ at: now, text: `${this.funk(fz)} frei (${grund})` });
    }
    fz.einsatz = null;
    fz.alarm = false;
  }

  private log(fz: Fahrzeug, text: string, now: number) {
    const e = fz.einsatz !== null ? this.s.einsaetze.find((x) => x.nr === fz.einsatz) : null;
    if (e) e.log.push({ at: now, text });
  }

  private sortiere() {
    const z = (f: Fahrzeug) => f.zug ?? "\uffff";
    this.s.fahrzeuge.sort((a, b) => z(a).localeCompare(z(b), "de", { numeric: true }) || a.kennung.localeCompare(b.kennung, "de", { numeric: true }) || a.typ.localeCompare(b.typ));
  }

  private funk(fz: Fahrzeug) {
    return `${fz.typ} ${fz.kennung}`;
  }

  private fz(id: unknown): Fahrzeug {
    const fz = this.s.fahrzeuge.find((f) => f.id === id);
    if (!fz) throw new Error("Fahrzeug nicht gefunden.");
    return fz;
  }

  private einsatz(nr: unknown): Einsatz {
    const e = this.s.einsaetze.find((x) => x.nr === Number(nr));
    if (!e) throw new Error("Einsatz nicht gefunden.");
    return e;
  }

  private ls(u: DispoUser) {
    if (!u.ls) throw new Error("Nur die Leitstelle darf das.");
  }

  /** Fahrzeug, das diese Person verwalten darf (Leitstelle alle, Wachleitung/DRK-Leitung nur die eigenen). */
  private verwalte(u: DispoUser, id: unknown): Fahrzeug {
    this.wl(u);
    const fz = this.fz(id);
    if (!u.ls && (fz.org ?? "fw") !== (u.org ?? "fw")) throw new Error("Dieses Fahrzeug gehört zu einer anderen Organisation.");
    return fz;
  }

  private nurFw(u: DispoUser) {
    if ((u.org ?? "fw") !== "fw") throw new Error("Nur die Feuerwehr darf das.");
  }

  private wl(u: DispoUser) {
    if (!u.wl) throw new Error("Nur Leitstelle oder Wachleitung dürfen das.");
  }

  /** Zustand ohne Hydranten (die gehen nur bei Änderungen raus). */
  private oeffentlich() {
    const { hydranten: _h, ...rest } = this.s;
    return rest;
  }

  private async save() {
    await this.ctx.storage.put("state", this.s);
  }

  private async personalListe() {
    if (this.personal && Date.now() - this.personal.at < PERSONAL_TTL) return this.personal.list;
    try {
      if (!this.env.DB) return [];
      const { results } = await this.env.DB.prepare(
        "SELECT user_id, name, dienstnummer FROM personal WHERE guild_id = ? AND status = 'aktiv' ORDER BY dienstnummer",
      ).bind(this.env.DISCORD_GUILD_ID).all<{ user_id: string; name: string; dienstnummer: number | null }>();
      const list = results.map((r) => ({ id: r.user_id, name: r.dienstnummer ? `${r.dienstnummer} | ${r.name}` : r.name }));
      this.personal = { at: Date.now(), list };
      return list;
    } catch (err) {
      console.error(err);
      return this.personal?.list ?? [];
    }
  }

  /** Alle mit Dienstnummer im DRK-Bot, höchstens alle 5 Minuten neu gelesen. */
  private async personalDrkListe() {
    if (this.personalDrk && Date.now() - this.personalDrk.at < PERSONAL_TTL) return this.personalDrk.list;
    try {
      this.personalDrk = { at: Date.now(), list: await drkPersonal(this.env) };
    } catch (err) {
      console.error(err);
    }
    return this.personalDrk?.list ?? [];
  }

  private online(except?: WebSocket): string[] {
    const ids = new Set<string>();
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      try {
        ids.add((ws.deserializeAttachment() as DispoUser).id);
      } catch {
        /* egal */
      }
    }
    return [...ids];
  }

  private broadcastOnline(except?: WebSocket) {
    this.broadcast({ t: "online", online: this.online(except) }, except);
  }

  private send(ws: WebSocket, m: Msg) {
    try {
      ws.send(JSON.stringify(m));
    } catch {
      /* Verbindung weg */
    }
  }

  private broadcast(m: Msg, except?: WebSocket) {
    const raw = JSON.stringify(m);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      try {
        ws.send(raw);
      } catch {
        /* Verbindung weg */
      }
    }
  }
}

/** Zugname bereinigen: leer = kein Zug. */
function zugName(v: unknown): string | null {
  const s = String(v ?? "").trim().replace(/\s+/g, " ").slice(0, 20);
  return s || null;
}
