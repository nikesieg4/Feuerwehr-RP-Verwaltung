// Postet eine Anleitung aus docs/anleitung/<name>.json mit Bildern in ihren Discord-Kanal.
// Aufruf: DISCORD_BOT_TOKEN=... node scripts/post-anleitung.mjs leitstelle fzf
import { readFile } from "node:fs/promises";

const token = process.env.DISCORD_BOT_TOKEN;
if (!token) throw new Error("DISCORD_BOT_TOKEN fehlt");
const dir = new URL("../docs/anleitung/", import.meta.url);

async function post(kanal, embeds, bilder) {
  const form = new FormData();
  form.append("payload_json", JSON.stringify({
    embeds,
    attachments: bilder.map((name, id) => ({ id, filename: name })),
    allowed_mentions: { parse: [] },
  }));
  for (const [i, name] of bilder.entries()) {
    const data = await readFile(new URL(name, dir));
    form.append(`files[${i}]`, new Blob([data], { type: "image/png" }), name);
  }
  const res = await fetch(`https://discord.com/api/v10/channels/${kanal}/messages`, {
    method: "POST",
    headers: { Authorization: `Bot ${token}`, "User-Agent": "DiscordBot (feuerwehr-rp-verwaltung, 1.0)" },
    body: form,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Discord ${res.status}: ${text}`);
  console.log(`Gepostet in ${kanal}: Nachricht ${JSON.parse(text).id}`);
}

for (const name of process.argv.slice(2)) {
  const a = JSON.parse(await readFile(new URL(`${name}.json`, dir), "utf8"));
  // Discord erlaubt 10 Embeds und 6000 Zeichen pro Nachricht: in Gruppen aufteilen.
  let embeds = [], bilder = [], zeichen = 0;
  for (const s of a.abschnitte) {
    const laenge = s.titel.length + s.text.length;
    if (embeds.length && (embeds.length === 10 || zeichen + laenge > 5800)) {
      await post(a.kanal, embeds, bilder);
      embeds = []; bilder = []; zeichen = 0;
    }
    const e = { title: s.titel, description: s.text, color: a.farbe };
    if (s.bild) { e.image = { url: `attachment://${s.bild}` }; bilder.push(s.bild); }
    embeds.push(e);
    zeichen += laenge;
  }
  if (embeds.length) await post(a.kanal, embeds, bilder);
}
