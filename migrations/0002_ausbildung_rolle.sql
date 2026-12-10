-- Rolle 1506208252126560257 darf Ausbildungen eintragen (Wunsch von Philipp, 10.12.2026)
INSERT INTO config (guild_id, key, value) VALUES ('1506205676136038491', 'perm_ausbildung', '["1506208252126560257"]')
ON CONFLICT(guild_id, key) DO UPDATE SET value =
  CASE WHEN instr(value, '1506208252126560257') > 0 THEN value ELSE json_insert(value, '$[#]', '1506208252126560257') END;
