# 🚒 Zentraler Service IT Automatisierung

Discord-Bot für die **Berufsfeuerwehr Neustadt RP** (Notruf Hamburg). Läuft auf **Cloudflare Workers** (kein eigener Server) und wird bei **jedem Push auf `main`** automatisch aktualisiert. Aufbau wie der Neustadt-Verwaltungsbot.

## Was der Bot kann

| Bereich | Was passiert |
|---|---|
| 🗂️ **Personal-Panel** | Panel im Höheren Dienst mit Knöpfen: Einstellen, Uprank, Downrank, Warn, Teamkick, Ausbildung, Akten-Eintrag, Dienstnummer, Akte ansehen. Erst Aktion, dann Mitglied wählen, dann Formular. Alles auch als `/personal …`. |
| 🔢 **Dienstnummern** | Format `1100/[Fahrzeug]/[DN]`, im Discord `1100/n/a/15`. Beim Einstellen automatisch die nächste freie ab 11 oder eine Wunschnummer. **1–10 sind reserviert** und nur von Administratoren vergebbar. Standard bis 100, erweiterbar mit `/einstellungen dienstnummer-limit`. Nickname wird automatisch `1100/n/a/15 \| Discord-Name`. Bei Teamkick wird die Nummer frei. Die Fahrzeugnummer ist schon in der Datenbank für Webseite/Dispo vorgesehen. |
| ⬆️⬇️ **Up-/Downranks** | Nächster Dienstgrad oder Wunsch-Dienstgrad. Setzt die Rang-Rolle und die Laufbahn-Rolle (`• Mittlerer/Gehobener/Höherer Dienst •`), entfernt die alte. Nicht-Admins können nur Personen unter sich bearbeiten und höchstens bis einen Rang unter sich befördern. Log + DM. |
| ⚠️ **Teamwarns** | Mit Dauer in Tagen. Ab **3 aktiven Warns** wird die eingestellte Rolle (Höherer Dienst) gepingt. Abgelaufene Warns werden stündlich automatisch deaktiviert. `/personal warn-entfernen`. |
| 🚪 **Teamkick** | Entfernt alle Rollen, die der Bot entfernen kann, setzt den Nickname zurück, beendet die Schicht, gibt die Dienstnummer frei. Optional bekommt die Person danach eine Rolle (`/einstellungen rolle`). |
| 📁 **Personalakten** | Wie beim Polis-Bot: ein Forum-Post pro Mitglied mit Übersicht (Stammdaten, aktive Warns, Ausbildungen, Zähler, letzte Einträge). Jeder Eintrag wird darunter gepostet. Knopf „Alle Einträge anzeigen“ zum Blättern. |
| 🎓 **Ausbildungen** | `/ausbildung eintragen` (mit Suche), bestanden = Rolle `[KÜRZEL] …`. `/ausbildung entziehen`. Lehrgang-Antrag-Panel: Mitglieder wählen einen Lehrgang, Ausbilder übernehmen per Knopf. |
| ⏱️ **Schichten** | Schicht-Panel (Start, Pause, Ende, Ansehen), Wochen-Quoten, Leaderboard. |
| 🏖️ **Abmeldungen** | Panel mit Formular (von, bis, Grund), endet automatisch, „Vorzeitig zurück“-Knopf, `/abmeldung liste`. |
| 🎫 **Tickets** | Allgemein, Beschwerde, Leitung, Lehrgang. Privater Kanal, Übernehmen, Schließen, Protokoll. |
| 🪪 **Bewerbungen** | 15 Fragen in 3 Teilen, Annehmen/Ablehnen mit DM. |
| 📟 **Dispositionssystem** | Eigene Website (siehe unten) mit Discord-Login. Statusgeber 0–9 (FMS) für Fahrzeugführer, Leitstelle bekommt Status 0 und 5 als Meldung mit Ton und quittiert mit `J` oder einem anderen FMS-Kurztext. Leitstelle und Wachleitung nehmen Fahrzeuge in Dienst (`Florian Neustadt LHF 1100/1`) und tragen Fahrzeugführer und Besatzung ein. Die Leitstelle legt Einsätze mit Stichwort an, alarmiert (Vorschlag nach AAO), alarmiert nach und schließt ab. Alles live, ohne D1 im laufenden Betrieb. |
| ↕️ **Listen** | `/posten was:Dienstnummern-Liste` und `Rangordnung` – aktualisieren sich bei jeder Änderung von selbst. |

**Datenbank sparsam:** Einstellungen werden 60 Sekunden zwischengespeichert, Rollen kommen von Discord (nicht aus D1), Lehrgang-Anträge brauchen gar keine Datenbank. Der Cron läuft stündlich und macht 3 kleine Abfragen (Wochenwechsel, abgelaufene Warns, abgelaufene Abmeldungen). Keine Online-Anzeige mehr (die Dauerverbindung zu Discord hat das Gratis-Kontingent für Durable Objects aufgebraucht); Befehle und Knöpfe funktionieren trotzdem. Das Leaderboard wird nur bei Schicht-Aktionen neu berechnet.

## Texte und Listen ändern (ohne Programmieren)

Alles im Ordner [`content/`](content):
- `discord-regelwerk.md`, `rollen-info.md`, `fuhrpark.md` – Info-Nachrichten (`#` = Titel, `##` = Abschnitt). Nach dem Ändern im Discord nochmal `/posten`, dann wird die alte Nachricht ersetzt.
- `raenge.json` – Dienstgrade von unten nach oben (Kürzel = Anfang des Rollennamens, z. B. `BM »`)
- `ausbildungen.json` – Ausbildungen (Kürzel = `[MA]` am Anfang der Rolle)
- `bewerbung.json` – die 15 Bewerbungsfragen (je max. 45 Zeichen)
- `tickets.json`, `ticket-panel.md` – Ticketarten und Panel-Text

## Einrichtung (einmalig)

1. **Discord Developer Portal** → Anwendung „Zentraler Service IT Automatisierung“:
   - *General Information*: **Application ID** und **Public Key** in [`wrangler.toml`](wrangler.toml) eintragen.
   - *Bot*: **Reset Token** → Token kopieren. **Server Members Intent** einschalten.
   - Einladen mit: `https://discord.com/oauth2/authorize?client_id=1564641901481566248&scope=bot+applications.commands&permissions=8` (die Rolle hat auf dem Server ohnehin Administrator).
2. **GitHub → Settings → Secrets and variables → Actions**: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `DISCORD_BOT_TOKEN` (wie beim Verwaltungsbot; der Cloudflare-Token braucht *Workers* und *D1 Edit*).
3. Push auf `main` → der Deploy legt die D1-Datenbank beim ersten Mal selbst an, spielt den Bot aus und registriert die Befehle.
4. Cloudflare → *Workers & Pages → feuerwehr-rp-verwaltung* → URL kopieren → Discord Developer Portal → **Interactions Endpoint URL** → speichern.
5. Im Discord (als Admin):
```
/einstellungen pruefen                                         (findet der Bot alle Rang- und Ausbildungsrollen?)
/einstellungen berechtigung bereich:Personal rolle:@• Höherer Dienst •
/einstellungen berechtigung bereich:Ausbildungen rolle:@Ausbilder
/einstellungen berechtigung bereich:Ausbildungen rolle:@Leitender Ausbilder
/einstellungen berechtigung bereich:Tickets & Bewerbungen rolle:@• Höherer Dienst •
/einstellungen rolle zweck:Ping ab 3 Warns rolle:@• Höherer Dienst •
/einstellungen kanal zweck:Forum Personalakten kanal:#mitarbeiter-akten
/einstellungen kanal zweck:Rang-Log kanal:#rang-log
/einstellungen kanal zweck:Warn-/Teamkick-Log kanal:#moderation
/einstellungen kanal zweck:Ausbildungs-Log kanal:#bot-log
/einstellungen kanal zweck:Ticket-/Bewerbungs-Log kanal:#bewerbungen (Logging)
/einstellungen kanal zweck:Bewerbungen prüfen kanal:#bewerbungs-feedback
/einstellungen kanal zweck:Lehrgang-Anträge kanal:#…  (privater Ausbilder-Kanal)
/einstellungen kanal zweck:Abmeldungen kanal:#abmeldungen
/einstellungen ticket-kategorie kategorie:TICKETS

/posten was:Discord-Regelwerk     (in #regelwerk)
/posten was:Rollen-Info           (in #rollen-info)
/posten was:Fuhrpark              (in #fuhrpark)
/posten was:Personal-Panel        (in #personal-panel)
/posten was:Schicht-Panel         (in #dienstplan)   danach dort: /schicht leaderboard
/posten was:Abmeldungs-Panel      (in #abmeldungen)
/posten was:Lehrgang-Antrag-Panel (in #lehrgang-antrag)
/posten was:Ticket-Panel          (in #ticket-support)
/posten was:Bewerbungs-Panel      (in #bewerbungen)
/posten was:Dienstnummern-Liste   (in #dienstnummern)
/posten was:Rangordnung           (in #rangordnung)
```

## Dispositionssystem (eigene Worker)

| Worker | Adresse | Wofür |
|---|---|---|
| `dispo-system` | https://dispo-system.nikesieg0.workers.dev | Feuerwehr: Leitstelle, alle Fahrzeuge, Einsätze, Karte. Enthält das Live-System für alle. |
| `dispo-system-drk` | https://dispo-system-drk.nikesieg0.workers.dev | DRK (eigener Discord-Server): nur KdoW-OrgL, RTW, NEF, ITW. Keine Einsätze anlegen, die Feuerwehr-Leitstelle alarmiert. |

Beide hängen am selben Live-System (Durable Object `Dispo` im Worker `dispo-system`): DRK-Fahrzeuge stehen bei der Feuerwehr-Leitstelle in der Fahrzeugtafel (mit „DRK“), werden per AAO vorgeschlagen und alarmiert; Status 0/5 vom DRK landet bei der Feuerwehr-Leitstelle. Konfiguration: `wrangler.dispo.toml`, `wrangler.drk.toml`. Der Bot leitet `/dispo` auf die neue Adresse weiter.

**Einrichtung (einmalig):**
1. Discord Developer Portal → Feuerwehr-Anwendung → *OAuth2* → *Redirects*: `https://dispo-system.nikesieg0.workers.dev/callback` und `https://dispo-system-drk.nikesieg0.workers.dev/callback` hinzufügen.
2. GitHub-Secret `DISCORD_CLIENT_SECRET` (gibt es schon) wird an beide Worker übergeben.
3. DRK: im DRK-Discord mit dem **DRK-Bot** (Repo `drk-rp-verwaltung`) einstellen:
   - `/einstellungen berechtigung bereich:Dispo: Leitung rolle:@…` – Fahrzeuge anlegen, Besatzung einteilen
   - `/einstellungen berechtigung bereich:Dispo: Zugang rolle:@…` – optional, für Leute ohne Dienstnummer
   Anmelden darf sich außerdem jeder mit DRK-Dienstnummer. Das Dispo liest das aus der Datenbank des DRK-Bots (`DB_DRK`). Die früheren Secrets `DRK_GUILD_ID`, `DRK_ROLLE_MITGLIED`, `DRK_ROLLE_LEITUNG` gelten nur, solange im DRK-Bot keine Dispo-Rolle eingestellt ist.
4. Feuerwehr-Rechte wie bisher: Leitstelle = Rolle `1506695785549664377` (`DISPO_LEITSTELLE_ROLE`) und `/einstellungen berechtigung bereich:Dispo: Leitstelle`; Wachleitung = `/einstellungen berechtigung bereich:Dispo: Wachleitung`. Sonst nur eingestelltes Personal. Status setzt nur der eingetragene Fahrzeugführer.

**Karte:** Reiter „Karte“ mit Hydranten, Wache, Krankenhaus, Tankstellen und laufenden Einsätzen. Feuerwehr-Leitstelle und -Wachleitung setzen Hydranten mit „Hydranten bearbeiten“ oder importieren den Export der Hydrantenkarte (Fandom-Map-JSON). Die Leitstelle setzt beim Einsatz den Ort auf der Karte; die alarmierten Fahrzeuge sehen die nächsten Hydranten. Kartenbild: `public-dispo/karte.webp` (Kartenrender aus dem Emergency-Hamburg-Wiki), Kartenbibliothek Leaflet 1.9.4 (BSD-2).

Stichworte, AAO, Fahrzeugtypen, DRK-Fahrzeugtypen und Funkrufnamen (`Florian Neustadt`, `Rotkreuz Neustadt`) stehen in [`content/dispo.json`](content/dispo.json).

**Datenbank:** Feuerwehr-Login = 1 Abfrage (Personal), Personalliste höchstens alle 5 Minuten. DRK-Login = 2 kleine Abfragen in der D1 des DRK-Bots, dessen Dienstnummern höchstens alle 5 Minuten. Status, Meldungen, Einsätze und Hydranten liegen im Durable Object.

## Entwicklung

```bash
npm install
npm run typecheck
npx wrangler dev
```
