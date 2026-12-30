import type { DispoEnv, Org } from "./env";
import { getConfig, rolesOf } from "../config";
import { drkName, drkPerson, drkZugang } from "./drkbot";

/**
 * Discord-Login (OAuth2) für die Dispo-Website.
 * Die Sitzung steckt signiert in einem Cookie: keine Datenbank pro Seitenaufruf.
 * Feuerwehr: Mitglied + Rollen über den Bot, 1× D1 (Personal).
 * DRK: Rollen über den Scope guilds.members.read direkt vom DRK-Server,
 * erlaubte Rollen und Dienstnummern aus der Datenbank des DRK-Bots.
 */

export interface DispoUser {
  id: string;
  name: string; // "15 | Max Muster"
  dn: number | null;
  ls: boolean; // Leitstelle (nur Feuerwehr)
  wl: boolean; // Wachleitung / DRK-Leitung (Fahrzeuge + Besatzung)
  org: Org;
  exp: number;
}

const API = "https://discord.com/api/v10";
const UA = "DiscordBot (https://github.com/nikesieg4/feuerwehr-rp-verwaltung, 1.0)";
const COOKIE = "dispo_sitzung";
const STATE_COOKIE = "dispo_state";
const SESSION_MS = 12 * 60 * 60 * 1000;

const enc = new TextEncoder();
const b64url = (buf: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const ids = (s?: string) => (s ?? "").split(/[,\s]+/).map((x) => x.trim()).filter(Boolean);

async function key(env: DispoEnv) {
  return crypto.subtle.importKey("raw", enc.encode(`dispo:${env.DISPO_ORG}:${env.DISCORD_CLIENT_SECRET.trim()}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

async function sign(env: DispoEnv, u: DispoUser): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify(u)));
  const sig = await crypto.subtle.sign("HMAC", await key(env), enc.encode(body));
  return `${body}.${b64url(sig)}`;
}

export async function readSession(env: DispoEnv, req: Request): Promise<DispoUser | null> {
  if (!env.DISCORD_CLIENT_SECRET) return null;
  const raw = getCookie(req, COOKIE);
  if (!raw) return null;
  const [body, sig] = raw.split(".");
  if (!body || !sig) return null;
  try {
    const ok = await crypto.subtle.verify("HMAC", await key(env), fromB64url(sig), enc.encode(body));
    if (!ok) return null;
    const u = JSON.parse(new TextDecoder().decode(fromB64url(body))) as DispoUser;
    if (u.org !== env.DISPO_ORG) return null;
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
  `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

const redirectUri = (req: Request) => `${new URL(req.url).origin}/callback`;
const scope = (env: DispoEnv) => (env.DISPO_ORG === "drk" ? "identify guilds.members.read" : "identify");

export function loginRedirect(env: DispoEnv, req: Request): Response {
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const url = new URL("https://discord.com/oauth2/authorize");
  url.searchParams.set("client_id", env.DISCORD_APPLICATION_ID);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", scope(env));
  url.searchParams.set("redirect_uri", redirectUri(req));
  url.searchParams.set("state", state);
  url.searchParams.set("prompt", "none");
  return new Response(null, { status: 302, headers: { location: url.toString(), "set-cookie": cookie(STATE_COOKIE, state, 600) } });
}

export function logout(): Response {
  return new Response(null, { status: 302, headers: { location: "/", "set-cookie": cookie(COOKIE, "", 0) } });
}

export async function callback(env: DispoEnv, req: Request): Promise<Response> {
  const url = new URL(req.url);
  const err = url.searchParams.get("error");
  if (err) return fehlerSeite(err === "access_denied" ? "Du hast den Login bei Discord abgebrochen." : `Discord hat den Login abgelehnt (${err}).`);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state || state !== getCookie(req, STATE_COOKIE)) return fehlerSeite("Der Login ist abgelaufen. Bitte nochmal versuchen.");

  const tokenRes = await fetch(`${API}/oauth2/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json", "user-agent": UA },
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
    let c = "";
    try {
      c = (JSON.parse(raw) as { error?: string }).error ?? "";
    } catch {
      /* keine JSON-Antwort */
    }
    return fehlerSeite(
      c === "invalid_client"
        ? "Das Client Secret stimmt nicht. Im Discord Developer Portal unter OAuth2 das Secret neu erzeugen, als GitHub-Secret DISCORD_CLIENT_SECRET eintragen und den Deploy neu starten."
        : c === "invalid_grant"
          ? "Der Login-Code passt nicht zur Redirect-Adresse oder ist abgelaufen. Prüfe, ob im Developer Portal genau diese Redirect-Adresse steht: " + redirectUri(req)
          : `Discord hat den Login abgelehnt (${tokenRes.status}${c ? `, ${c}` : ""}). Bitte nochmal versuchen.`,
    );
  }
  const { access_token } = (await tokenRes.json()) as { access_token: string };
  const bearer = { authorization: `Bearer ${access_token}`, "user-agent": UA };
  const meRes = await fetch(`${API}/users/@me`, { headers: bearer });
  if (!meRes.ok) return fehlerSeite("Dein Discord-Konto konnte nicht gelesen werden.");
  const me = (await meRes.json()) as { id: string; username: string; global_name?: string | null };

  const user = env.DISPO_ORG === "drk" ? await drkUser(env, me, bearer) : await fwUser(env, me);
  if (typeof user === "string") return fehlerSeite(user);

  const headers = new Headers({ location: "/" });
  headers.append("set-cookie", cookie(COOKIE, await sign(env, user), SESSION_MS / 1000));
  headers.append("set-cookie", cookie(STATE_COOKIE, "", 0));
  return new Response(null, { status: 302, headers });
}

type Me = { id: string; username: string; global_name?: string | null };

async function fwUser(env: DispoEnv, me: Me): Promise<DispoUser | string> {
  const guild = env.DISCORD_GUILD_ID!;
  const res = await fetch(`${API}/guilds/${guild}/members/${me.id}`, { headers: { authorization: `Bot ${env.DISCORD_BOT_TOKEN}`, "user-agent": UA } });
  if (!res.ok) return "Du bist nicht auf dem Discord-Server der Berufsfeuerwehr.";
  const member = (await res.json()) as { roles: string[]; nick?: string | null };

  const cfg = await getConfig(env as any, guild);
  const has = (list: string[]) => list.some((r) => member.roles.includes(r));
  const ls = has([...ids(env.DISPO_LEITSTELLE_ROLE), ...rolesOf(cfg, "leitstelle")]);
  const wl = ls || has(rolesOf(cfg, "dispo"));

  const p = await env.DB!.prepare("SELECT name, dienstnummer FROM personal WHERE guild_id = ? AND user_id = ? AND status = 'aktiv'")
    .bind(guild, me.id)
    .first<{ name: string; dienstnummer: number | null }>();
  if (!p && !ls && !wl) return "Du bist nicht als Personal der Berufsfeuerwehr eingestellt.";

  const anzeige = p?.name || member.nick || me.global_name || me.username;
  return { id: me.id, name: p?.dienstnummer ? `${p.dienstnummer} | ${anzeige}` : anzeige, dn: p?.dienstnummer ?? null, ls, wl, org: "fw", exp: Date.now() + SESSION_MS };
}

async function drkUser(env: DispoEnv, me: Me, bearer: Record<string, string>): Promise<DispoUser | string> {
  const z = await drkZugang(env);
  if (!z) return "Der DRK-Login ist noch nicht eingerichtet. Ein Admin muss im DRK-Discord „/einstellungen berechtigung“ mit dem Bereich „Dispo: Leitung“ benutzen.";
  const res = await fetch(`${API}/users/@me/guilds/${z.guild}/member`, { headers: bearer });
  if (!res.ok) return "Du bist nicht auf dem Discord-Server des DRK.";
  const member = (await res.json()) as { roles: string[]; nick?: string | null };
  const has = (list: string[]) => list.some((r) => member.roles.includes(r));
  const p = z.bot ? await drkPerson(env, z.guild, me.id) : null;
  const wl = has(z.leitung);
  if (!wl && !p && !has(z.zugang)) return z.bot ? "Du hast beim DRK keine Dienstnummer und keine Rolle für das Dispositionssystem." : "Dir fehlt auf dem DRK-Discord die Rolle für das Dispositionssystem.";
  const name = p ? drkName({ ...p, name: p.name ?? me.global_name ?? me.username }) : member.nick || me.global_name || me.username;
  return { id: me.id, name, dn: p?.nummer ?? null, ls: false, wl, org: "drk", exp: Date.now() + SESSION_MS };
}

export function fehlerSeite(text: string, status = 403): Response {
  const esc = text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return new Response(
    `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Dispo</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0e1116;color:#e6e8eb;font:16px system-ui,sans-serif}
main{max-width:420px;padding:32px;border:1px solid #2a313c;border-radius:10px;background:#151a21}a{color:#ff6b5a}</style></head>
<body><main><h1 style="font-size:20px;margin:0 0 12px">Kein Zugang</h1><p>${esc}</p><p><a href="/login">Nochmal anmelden</a></p></main></body></html>`,
    { status, headers: { "content-type": "text/html;charset=UTF-8" } },
  );
}
