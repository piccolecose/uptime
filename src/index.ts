import { Hono } from "hono";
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

async function sameSecret(a: string, b: string): Promise<boolean> {
  const digest = (s: string) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  return crypto.subtle.timingSafeEqual(x, y);
}

/**
 * The whole status page, built around one `status.yaml`. A deployment is a
 * three-line file that imports its YAML as text and passes it here:
 *
 *   import { createWorker } from "@piccolecose/uptime";
 *   import config from "./status.yaml";
 *   export default createWorker(config);
 */
export function createWorker(source: string) {
  // Parsed once per isolate. Bindings don't change under a running Worker, and
  // the config is baked into the bundle, so there is nothing to invalidate.
  let cached: Config | undefined;
  function getConfig(env: Env): Config {
    // Cast because `${VAR}` in status.yaml can name any secret, and those are
    // not in the generated Env type.
    return (cached ??= loadConfig(source, env as unknown as Record<string, unknown>));
  }

  // Once per isolate, before anything touches the schema. A failure is not
  // cached, so the next request tries again instead of the isolate staying
  // broken until it is evicted.
  let migrated: Promise<void> | undefined;
  function ready(env: Env): Promise<void> {
    return (migrated ??= migrate(env.DB).catch((e) => {
      migrated = undefined;
      throw e;
    }));
  }

  const app = new Hono<{ Bindings: Env }>();

  // /health is left out so it can report a failed migration as a 503 with a
  // body, rather than fail the same way everything else does.
  app.use(async (c, next) => {
    if (c.req.path !== "/health") await ready(c.env);
    await next();
  });

  const pageCache = cache({ cacheName: "uptime", cacheControl: "public, max-age=30", onCacheNotAvailable: false });

  app.get("/", pageCache, async (c) => {
    const status = await buildStatus(c.env.DB, getConfig(c.env), now());
    // `?monitor=` filters the event history to one service. The page validates
    // it against the config, so an unknown id renders the unfiltered page.
    return c.html(renderPage(status, getConfig(c.env), c.req.query("monitor")));
  });

  app.get("/api/status", pageCache, async (c) => {
    const status = await buildStatus(c.env.DB, getConfig(c.env), now());
    return c.json(status, 200, { "access-control-allow-origin": "*" });
  });

  app.get("/badge.svg", pageCache, async (c) => {
    const status = await buildStatus(c.env.DB, getConfig(c.env), now());
    return c.body(badge("status", status.overall), 200, { "content-type": "image/svg+xml" });
  });

  app.get("/badge/:file", pageCache, async (c) => {
    const id = c.req.param("file").replace(/\.svg$/, "");
    const status = await buildStatus(c.env.DB, getConfig(c.env), now());
    const monitor = status.monitors.find((m) => m.id === id);
    if (!monitor) return c.text("unknown monitor\n", 404);
    return c.body(badge(monitor.name, monitor.state), 200, { "content-type": "image/svg+xml" });
  });

  app.get("/feed.xml", pageCache, async (c) => {
    const status = await buildStatus(c.env.DB, getConfig(c.env), now());
    return c.body(feed(status, new URL(c.req.url).origin), 200, {
      "content-type": "application/atom+xml; charset=utf-8",
    });
  });

  /**
   * Heartbeat receiver. A job pings this on its own schedule; the cron turns a
   * missing ping into an incident.
   */
  app.on(["GET", "POST"], "/ping/:id", async (c) => {
    const id = c.req.param("id");
    const monitor = getConfig(c.env).monitors.find((m) => m.id === id && m.type === "heartbeat");
    if (!monitor) return c.text("unknown heartbeat monitor\n", 404);

    if (monitor.type === "heartbeat" && monitor.token) {
      const given = c.req.header("authorization")?.replace(/^Bearer /i, "") ?? c.req.query("token") ?? "";
      if (!(await sameSecret(given, monitor.token))) return c.text("bad token\n", 401);
    }

    await db.recordPing(c.env.DB, id, now());
    return c.text("ok\n");
  });

  /**
   * The whole reference — endpoints, JSON shape, every config key — as one plain
   * text file an agent can fetch instead of scraping the page or the repo.
   */
  app.get("/llms.txt", (c) =>
    c.text(llms, 200, { "cache-control": "public, max-age=3600", "access-control-allow-origin": "*" }),
  );

  /**
   * Liveness for the status page itself, and the version it is running.
   *
   * It answers 503 when the newest migration has not been applied, so pointing
   * one monitor at your own `/health` turns a migration that failed to apply
   * into an ordinary incident with an ordinary alert.
   */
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
      { "cache-control": "no-store", "access-control-allow-origin": "*" },
    );
  });

  // One handler. A broken config is the failure people will actually hit, so it
  // gets a readable page instead of a stack trace.
  app.onError((err, c) => {
    console.error(err);
    if (err instanceof ConfigError) {
      const list = err.problems.map((p) => `<li><code>${esc(p)}</code></li>`).join("");
      return c.html(
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Configuration error</title></head>
<body style="font:14px/1.6 system-ui;max-width:60rem;margin:4rem auto;padding:0 1rem">
<h1>status.yaml is invalid</h1>
<ul>${list}</ul>
<p>Fix it and redeploy. Run <code>npm run lint</code> locally to catch this before pushing.</p>
</body></html>`,
        500,
      );
    }
    return c.text("internal error\n", 500);
  });

  return {
    fetch: app.fetch,

    async scheduled(_event: ScheduledController, env: Env, _ctx: ExecutionContext) {
      await ready(env);
      const results = await runChecks(env.DB, getConfig(env), now());
      for (const r of results) {
        if (r.transition) console.log(`${r.monitor}: incident ${r.transition} (${r.sample.error ?? "recovered"})`);
      }
    },
  } satisfies ExportedHandler<Env>;
}
