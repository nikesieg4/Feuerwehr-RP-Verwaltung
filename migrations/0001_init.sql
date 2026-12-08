-- Einstellungen pro Discord-Server (Schlüssel/Wert)
CREATE TABLE IF NOT EXISTS config (
  guild_id TEXT NOT NULL,
  key      TEXT NOT NULL,
  value    TEXT NOT NULL,
  PRIMARY KEY (guild_id, key)
);

-- Tickets
CREATE TABLE IF NOT EXISTS tickets (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT NOT NULL,
  channel_id  TEXT,
  user_id     TEXT NOT NULL,
  user_name   TEXT,
  category    TEXT NOT NULL,
  subject     TEXT,
  description TEXT,
  status      TEXT NOT NULL DEFAULT 'offen',   -- offen | geschlossen | geloescht
  claimed_by  TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at   TEXT,
  closed_by   TEXT
);
CREATE INDEX IF NOT EXISTS idx_tickets_channel ON tickets(channel_id);
CREATE INDEX IF NOT EXISTS idx_tickets_user ON tickets(guild_id, user_id, status);

-- Bewerbungen (aus Discord oder später von der Webseite)
CREATE TABLE IF NOT EXISTS applications (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id           TEXT NOT NULL,
  user_id            TEXT,                         -- Discord-User-ID
  user_name          TEXT,
  source             TEXT NOT NULL DEFAULT 'discord', -- discord | web
  position           TEXT NOT NULL,                -- z. B. polizei, feuerwehr ...
  answers            TEXT NOT NULL,                -- JSON: [{ "id", "frage", "antwort" }]
  status             TEXT NOT NULL DEFAULT 'offen', -- offen | angenommen | abgelehnt
  reviewer_id        TEXT,
  review_note        TEXT,
  review_channel_id  TEXT,
  review_message_id  TEXT,
  created_at         TEXT NOT NULL DEFAULT (datetime('now')),
  reviewed_at        TEXT
);
CREATE INDEX IF NOT EXISTS idx_applications_user ON applications(guild_id, user_id);
CREATE INDEX IF NOT EXISTS idx_applications_status ON applications(guild_id, status);

-- Vom Bot gepostete Info-Nachrichten (damit Reposts die alten ersetzen)
CREATE TABLE IF NOT EXISTS posted_messages (
  guild_id    TEXT NOT NULL,
  key         TEXT NOT NULL,
  channel_id  TEXT NOT NULL,
  message_ids TEXT NOT NULL,  -- JSON-Array
  PRIMARY KEY (guild_id, key)
);

CREATE TABLE IF NOT EXISTS application_drafts (
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  position   TEXT NOT NULL,
  answers    TEXT NOT NULL DEFAULT '{}',  -- JSON: { frageId: antwort }
  step       INTEGER NOT NULL DEFAULT 0,  -- nächster offener Teil
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (guild_id, user_id, position)
);

-- Schichtzeit-System
CREATE TABLE IF NOT EXISTS shifts (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id         TEXT NOT NULL,
  user_id          TEXT NOT NULL,
  user_name        TEXT,
  started_at       INTEGER NOT NULL,          -- ms seit 1970
  ended_at         INTEGER,                   -- ms, NULL = läuft noch
  paused_ms        INTEGER NOT NULL DEFAULT 0, -- Summe abgeschlossener Pausen
  pause_started_at INTEGER,                   -- ms, gesetzt während Pause
  status           TEXT NOT NULL DEFAULT 'aktiv', -- aktiv | pausiert | beendet
  ended_by         TEXT
);
CREATE INDEX IF NOT EXISTS idx_shifts_user ON shifts(guild_id, user_id, status);
CREATE INDEX IF NOT EXISTS idx_shifts_week ON shifts(guild_id, started_at);

-- Manuelle Korrekturen durch das Team (+/- Minuten)
CREATE TABLE IF NOT EXISTS shift_adjustments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  minutes    INTEGER NOT NULL,
  reason     TEXT,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shift_adj_week ON shift_adjustments(guild_id, created_at);

-- Zwischenspeicher der Rollen (für Quoten pro Rolle im Leaderboard)
CREATE TABLE IF NOT EXISTS member_roles (
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  roles      TEXT NOT NULL, -- JSON-Array
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id)
);

-- ===================== Feuerwehr =====================

-- Personal: eine Zeile pro Mitglied (aktiv oder ausgeschieden)
CREATE TABLE IF NOT EXISTS personal (
  guild_id        TEXT NOT NULL,
  user_id         TEXT NOT NULL,
  name            TEXT NOT NULL,                 -- Ingame-Name
  dienstnummer    INTEGER,                       -- 1–100 (1–10 reserviert), NULL nach Teamkick
  fahrzeug        TEXT,                          -- später für Webseite/Dispo; im Discord "n/a"
  rang            TEXT NOT NULL,                 -- Kürzel aus content/raenge.json
  status          TEXT NOT NULL DEFAULT 'aktiv', -- aktiv | ausgeschieden
  eintritt        INTEGER NOT NULL,              -- ms
  akte_thread_id  TEXT,                          -- Forum-Post der Personalakte
  updated_at      INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_personal_dn ON personal(guild_id, dienstnummer) WHERE dienstnummer IS NOT NULL;

-- Einträge der Personalakte (Rangänderungen, Warns, Ausbildungen, Notizen …)
CREATE TABLE IF NOT EXISTS akte_eintraege (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  typ        TEXT NOT NULL,     -- einstellung | uprank | downrank | warn | warn_entfernt | teamkick | ausbildung | ausbildung_entzogen | positiv | negativ | info | dienstnummer
  titel      TEXT NOT NULL,
  text       TEXT,
  von        TEXT NOT NULL,     -- User-ID
  created_at INTEGER NOT NULL,  -- ms
  ablauf     INTEGER,           -- ms, nur bei Warns
  aktiv      INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_akte_user ON akte_eintraege(guild_id, user_id);
CREATE INDEX IF NOT EXISTS idx_akte_warn ON akte_eintraege(typ, aktiv, ablauf);

-- Abmeldungen
CREATE TABLE IF NOT EXISTS abmeldungen (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  von        INTEGER NOT NULL,  -- ms
  bis        INTEGER NOT NULL,  -- ms (Ende des Tages)
  grund      TEXT,
  channel_id TEXT,
  message_id TEXT,
  status     TEXT NOT NULL DEFAULT 'aktiv', -- aktiv | beendet
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_abmeldung_status ON abmeldungen(status, bis);
CREATE INDEX IF NOT EXISTS idx_abmeldung_user ON abmeldungen(guild_id, user_id, status);
