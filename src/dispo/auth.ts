import type { Env } from "../env";
import { API, discord } from "../discord";
import { getConfig, rolesOf } from "../config";

/**
 * Discord-Login (OAuth2) für die Dispo-Website.
 * Die Sitzung steckt signiert in einem Cookie: keine Datenbank pro Seitenaufruf.
 * Beim Login: 1× Discord (Mitglied + Rollen über den Bot), 1× D1 (Personal), Einstellungen aus dem 60-s-Zwischenspeicher.
 */

export interface DispoUser {
  id: string;
  name: string; // "15 | Max Muster"
  dn: number | null;
  ls: boolean; // Leitstelle
  wl: boolean; // Wachleitung (Fahrzeuge + Besatzung)
  exp: number;
}

const COOKIE = "dispo_sitzung";
const STATE_COOKIE = "dispo_state";
const SESSION_MS = 12 * 60 * 60 * 1000;

const enc = new TextEncoder();
const b64url = (buf: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function key(env: Env) {
  return crypto.subtle.importKey("raw", enc.encode(`dispo:${env.DISCORD_CLIENT_SECRET}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

async function sign(env: Env, u: DispoUser): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify(u)));
  const sig = await crypto.subtle.sign("HMAC", await key(env), enc.encode(body));
  return `${body}.${b64url(sig)}`;
}

export async function readSession(env: Env, req: Request): Promise<DispoUser | null> {
  if (!env.DISCORD_CLIENT_SECRET) return null;
  const raw = getCookie(req, COOKIE);
  if (!raw) return null;
  const [body, sig] = raw.split(".");
  if (!body || !sig) return null;
  try {
    const ok = await crypto.subtle.verify("HMAC", await key(env), fromB64url(sig), enc.encode(body));
    if (!ok) return null;
    const u = JSON.parse(new TextDecoder().decode(fromB64url(body))) as DispoUser;
    return u.exp > Date.now() ? u : null;
  } catch {
    return null;
  }
}

function getCookie(req: Request, name: string): string | null {
  const m = (req.headers.get("cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? decodeURIComponent(m[1]) : null;
}

const cookie = (name: string, value: string, maxAge: number) =>
  `${name}=${encodeURIComponent(value)}; Path=/dispo; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

const redirectUri = (req: Request) => `${new URL(req.url).origin}/dispo/callback`;

export function loginRedirect(env: Env, req: Request): Response {
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const url = new URL("https://discord.com/oauth2/authorize");
  url.searchParams.set("client_id", env.DISCORD_APPLICATION_ID);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "identify");
  url.searchParams.set("redirect_uri", redirectUri(req));
  url.searchParams.set("state", state);
  url.searchParams.set("prompt", "none");
  return new Response(null, { status: 302, headers: { location: url.toString(), "set-cookie": cookie(STATE_COOKIE, state, 600) } });
}

export function logout(): Response {
  return new Response(null, { status: 302, headers: { location: "/dispo", "set-cookie": cookie(COOKIE, "", 0) } });
}

export async function callback(env: Env, req: Request): Promise<Response> {
  const url = new URL(req.url);
  const err = url.searchParams.get("error");
  if (err) return fehlerSeite(err === "access_denied" ? "Du hast den Login bei Discord abgebrochen." : `Discord hat den Login abgelehnt (${err}).`);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state || state !== getCookie(req, STATE_COOKIE)) return fehlerSeite("Der Login ist abgelaufen. Bitte nochmal versuchen.");

  // Code gegen Token tauschen
  const tokenRes = await fetch(`${API}/oauth2/token`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      accept: "application/json",
      "user-agent": "DiscordBot (https://github.com/nikesieg4/feuerwehr-rp-verwaltung, 1.0)",
    },
    body: new URLSearchParams({
      client_id: env.DISCORD_APPLICATION_ID,
      client_secret: env.DISCORD_CLIENT_SECRET.trim(),
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri(req),
    }),
  });
  if (!tokenRes.ok) {
    const raw = await tokenRes.text();
    console.error("Dispo-Login: Token-Austausch fehlgeschlagen", tokenRes.status, raw.slice(0, 500));
    let code = "";
    try {
      code = (JSON.parse(raw) as { error?: string }).error ?? "";
    } catch {
      /* keine JSON-Antwort */
    }
    const grund =
      code === "invalid_client"
        ? "Das Client Secret stimmt nicht. Im Discord Developer Portal unter OAuth2 das Secret neu erzeugen, als GitHub-Secret DISCORD_CLIENT_SECRET eintragen und den Deploy neu starten."
        : code === "invalid_grant"
          ? "Der Login-Code passt nicht zur Redirect-Adresse oder ist abgelaufen. Prüfe, ob im Developer Portal genau diese Redirect-Adresse steht: " + redirectUri(req)
          : `Discord hat den Login abgelehnt (${tokenRes.status}${code ? `, ${code}` : ""}). Bitte nochmal versuchen.`;
    return fehlerSeite(grund);
  }
  const { access_token } = (await tokenRes.json()) as { access_token: string };
  const meRes = await fetch(`${API}/users/@me`, {
    headers: { authorization: `Bearer ${access_token}`, "user-agent": "DiscordBot (https://github.com/nikesieg4/feuerwehr-rp-verwaltung, 1.0)" },
  });
  if (!meRes.ok) return fehlerSeite("Dein Discord-Konto konnte nicht gelesen werden.");
  const me = (await meRes.json()) as { id: string; username: string; global_name?: string | null };

  // Mitglied auf dem Feuerwehr-Server? (über den Bot, kein zusätzlicher OAuth-Scope nötig)
  let member: { roles: string[]; nick?: string | null } | null = null;
  try {
    member = await discord(env, "GET", `/guilds/${env.DISCORD_GUILD_ID}/members/${me.id}`);
  } catch {
    member = null;
  }
  if (!member) return fehlerSeite("Du bist nicht auf dem Discord-Server der Berufsfeuerwehr.");

  const cfg = await getConfig(env, env.DISCORD_GUILD_ID);
  const has = (ids: string[]) => ids.some((r) => member!.roles.includes(r));
  const ls = has([env.DISPO_LEITSTELLE_ROLE, ...rolesOf(cfg, "leitstelle")].filter(Boolean));
  const wl = ls || has(rolesOf(cfg, "dispo"));

  const p = await env.DB.prepare("SELECT name, dienstnummer FROM personal WHERE guild_id = ? AND user_id = ? AND status = 'aktiv'")
    .bind(env.DISCORD_GUILD_ID, me.id)
    .first<{ name: string; dienstnummer: number | null }>();
  if (!p && !ls && !wl) return fehlerSeite("Du bist nicht als Personal der Berufsfeuerwehr eingestellt.");

  const anzeige = p?.name || member.nick || me.global_name || me.username;
  const user: DispoUser = {
    id: me.id,
    name: p?.dienstnummer ? `${p.dienstnummer} | ${anzeige}` : anzeige,
    dn: p?.dienstnummer ?? null,
    ls,
    wl,
    exp: Date.now() + SESSION_MS,
  };
  const headers = new Headers({ location: "/dispo" });
  headers.append("set-cookie", cookie(COOKIE, await sign(env, user), SESSION_MS / 1000));
  headers.append("set-cookie", cookie(STATE_COOKIE, "", 0));
  return new Response(null, { status: 302, headers });
}

export function fehlerSeite(text: string, status = 403): Response {
  const esc = text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return new Response(
    `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Dispo</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0e1116;color:#e6e8eb;font:16px system-ui,sans-serif}
main{max-width:420px;padding:32px;border:1px solid #2a313c;border-radius:10px;background:#151a21}a{color:#ff8a3d}</style></head>
<body><main><h1 style="font-size:20px;margin:0 0 12px">Kein Zugang</h1><p>${esc}</p><p><a href="/dispo/login">Nochmal anmelden</a></p></main></body></html>`,
    { status, headers: { "content-type": "text/html;charset=UTF-8" } },
  );
}
