import type { Env } from "../env";
import { callback, fehlerSeite, loginRedirect, logout, readSession } from "./auth";
import PAGE from "./dispo.html";

/** /dispo – Website des Dispositionssystems. */
export async function handleDispo(req: Request, env: Env): Promise<Response> {
  const { pathname } = new URL(req.url);
  if (!env.DISCORD_CLIENT_SECRET) return fehlerSeite("Der Login ist noch nicht eingerichtet (Secret DISCORD_CLIENT_SECRET fehlt).", 503);

  if (pathname === "/dispo/login") return loginRedirect(env, req);
  if (pathname === "/dispo/callback") return callback(env, req);
  if (pathname === "/dispo/logout") return logout();

  const user = await readSession(env, req);

  if (pathname === "/dispo/me") return Response.json(user ? { id: user.id, name: user.name } : null, { status: user ? 200 : 401 });

  if (pathname === "/dispo/ws") {
    if (!user) return new Response("Nicht angemeldet", { status: 401 });
    if (req.headers.get("upgrade") !== "websocket") return new Response("WebSocket erwartet", { status: 426 });
    // Nur Verbindungen von der eigenen Seite annehmen
    const origin = req.headers.get("origin");
    if (origin && origin !== new URL(req.url).origin) return new Response("Falscher Ursprung", { status: 403 });
    const headers = new Headers(req.headers);
    headers.set("x-dispo-user", JSON.stringify(user));
    return env.DISPO.get(env.DISPO.idFromName("main")).fetch(new Request(req.url, { headers }));
  }

  if (pathname === "/dispo" || pathname === "/dispo/") {
    if (!user) return loginRedirect(env, req);
    return new Response(PAGE, {
      headers: {
        "content-type": "text/html;charset=UTF-8",
        "cache-control": "no-store",
        "content-security-policy": `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self' wss://${new URL(req.url).host}; img-src 'self' data: blob:; frame-ancestors 'none'`,
      },
    });
  }
  return new Response("Not found", { status: 404 });
}
