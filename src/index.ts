import { Hono, type Context } from "hono";
import { cache } from "hono/cache";
import { ConfigError, loadConfig, type Config } from "./config.ts";
import * as db from "./db.ts";
import { badge, esc, feed, renderPage } from "./page.ts";
import { migrate } from "./migrate.ts";
import { runChecks } from "./run.ts";
import { buildStatus } from "./status.ts";
import { LATEST_MIGRATION, VERSION } from "./version.ts";
import llms from "../llms.txt";

export type Env = Cloudflare.Env;

const now = () => Math.floor(Date.now() / 1000);
const svg = { "content-type": "image/svg+xml" };
const cors = { "access-control-allow-origin": "*" };

async function sameSecret(a: string, b: string): Promise<boolean> {
  const digest = (s: string) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  return crypto.subtle.timingSafeEqual(x, y);
}

function configErrorPage(err: ConfigError): string {
  const list = err.problems.map((p) => `<li><code>${esc(p)}</code></li>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Configuration error</title></head>
<body style="font:14px/1.6 system-ui;max-width:60rem;margin:4rem auto;padding:0 1rem">
<h1>status.yaml is invalid</h1>
<ul>${list}</ul>
<p>Fix it and redeploy. Run <code>npm run lint</code> locally to catch this before pushing.</p>
</body></html>`;
}

/**
 *   import { createWorker } from "@piccolecose/uptime";
 *   import config from "./status.yaml";
 *   export default createWorker(config);
 */
export function createWorker(source: string) {
  let config: Config | undefined;
  // `${VAR}` can name any secret, and those are not in the generated Env type.
  const getConfig = (env: Env) => (config ??= loadConfig(source, env as unknown as Record<string, unknown>));

  // A failed migration is not kept, so the next request retries it.
  let migrated: Promise<void> | undefined;
  const ready = (env: Env) =>
    (migrated ??= migrate(env.DB).catch((e) => {
      migrated = undefined;
      throw e;
    }));

  type C = Context<{ Bindings: Env }>;
  const status = (c: C) => buildStatus(c.env.DB, getConfig(c.env), now());
  const cached = cache({ cacheName: "uptime", cacheControl: "public, max-age=30", onCacheNotAvailable: false });

  const app = new Hono<{ Bindings: Env }>();

  // /health migrates itself so it can answer 503 with a body instead of failing.
  app.use(async (c, next) => {
    if (c.req.path !== "/health") await ready(c.env);
    await next();
  });

  app.get("/", cached, async (c) => c.html(renderPage(await status(c), getConfig(c.env), c.req.query("monitor"))));

  app.get("/api/status", cached, async (c) => c.json(await status(c), 200, cors));

  app.get("/badge.svg", cached, async (c) => c.body(badge("status", (await status(c)).overall), 200, svg));

  app.get("/badge/:file", cached, async (c) => {
    const id = c.req.param("file").replace(/\.svg$/, "");
    const monitor = (await status(c)).monitors.find((m) => m.id === id);
    if (!monitor) return c.text("unknown monitor\n", 404);
    return c.body(badge(monitor.name, monitor.state), 200, svg);
  });

  app.get("/feed.xml", cached, async (c) =>
    c.body(feed(await status(c), new URL(c.req.url).origin), 200, {
      "content-type": "application/atom+xml; charset=utf-8",
    }),
  );

  app.on(["GET", "POST"], "/ping/:id", async (c) => {
    const id = c.req.param("id");
    const monitor = getConfig(c.env).monitors.find((m) => m.id === id);
    if (monitor?.type !== "heartbeat") return c.text("unknown heartbeat monitor\n", 404);

    if (monitor.token) {
      const given = c.req.header("authorization")?.replace(/^Bearer /i, "") ?? c.req.query("token") ?? "";
      if (!(await sameSecret(given, monitor.token))) return c.text("bad token\n", 401);
    }

    await db.recordPing(c.env.DB, id, now());
    return c.text("ok\n");
  });

  app.get("/llms.txt", (c) => c.text(llms, 200, { "cache-control": "public, max-age=3600", ...cors }));

  /** 503 when the newest migration is missing, so a monitor on it raises an ordinary alert. */
  app.get("/health", async (c) => {
    await ready(c.env).catch((e) => console.error("migrations failed:", e));
    const applied = await db.migrationApplied(c.env.DB, LATEST_MIGRATION);
    return c.json(
      {
        status: applied ? "ok" : "degraded",
        version: VERSION,
        latestMigration: LATEST_MIGRATION,
        migrationsApplied: applied,
      },
      applied ? 200 : 503,
      { "cache-control": "no-store", ...cors },
    );
  });

  app.onError((err, c) => {
    console.error(err);
    if (err instanceof ConfigError) return c.html(configErrorPage(err), 500);
    return c.text("internal error\n", 500);
  });

  return {
    fetch: app.fetch,

    async scheduled(_event: ScheduledController, env: Env, _ctx: ExecutionContext) {
      await ready(env);
      for (const r of await runChecks(env.DB, getConfig(env), now())) {
        if (r.transition) console.log(`${r.monitor}: incident ${r.transition} (${r.reason})`);
      }
    },
  } satisfies ExportedHandler<Env>;
}
