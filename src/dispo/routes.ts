import type { DispoEnv } from "./env";
import { callback, fehlerSeite, loginRedirect, logout, readSession } from "./auth";
import PAGE from "./dispo.html";

/** Website des Dispositionssystems (Wurzel des Workers). */
export async function handleDispo(req: Request, env: DispoEnv): Promise<Response> {
  const url = new URL(req.url);
  const { pathname } = url;
  if (!env.DISCORD_CLIENT_SECRET) return fehlerSeite("Der Login ist noch nicht eingerichtet (Secret DISCORD_CLIENT_SECRET fehlt).", 503);

  if (pathname === "/login") return loginRedirect(env, req);
  if (pathname === "/callback") return callback(env, req);
  if (pathname === "/logout") return logout();

  const user = await readSession(env, req);

  if (pathname === "/me") return Response.json(user ? { id: user.id, name: user.name } : null, { status: user ? 200 : 401 });

  if (pathname === "/ws") {
    if (!user) return new Response("Nicht angemeldet", { status: 401 });
    if (req.headers.get("upgrade") !== "websocket") return new Response("WebSocket erwartet", { status: 426 });
    const origin = req.headers.get("origin");
    if (origin && origin !== url.origin) return new Response("Falscher Ursprung", { status: 403 });
    const headers = new Headers(req.headers);
    headers.set("x-dispo-user", JSON.stringify(user));
    return env.DISPO.get(env.DISPO.idFromName("main")).fetch(new Request(req.url, { headers }));
  }

  if (pathname === "/" || pathname === "/index.html") {
    if (!user) return loginRedirect(env, req);
    return new Response(PAGE.replaceAll("__ORG__", env.DISPO_ORG), {
      headers: {
        "content-type": "text/html;charset=UTF-8",
        "cache-control": "no-store",
        "content-security-policy": `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self' wss://${url.host}; img-src 'self' data: blob:; frame-ancestors 'none'`,
      },
    });
  }
  return new Response("Not found", { status: 404 });
}
