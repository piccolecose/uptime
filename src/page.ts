import { formatDuration, type State } from "./check.ts";
import type { Config } from "./config.ts";
import { plural, type Day, type EventKind, type MonitorStatus, type Status, type StatusEvent } from "./status.ts";
import tokensCss from "./tokens.css";
import appCss from "./app.css";

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESCAPES[c]!);

export const REPO = "https://github.com/piccolecose/uptime";

export const EVENTS_SHOWN = 5;

export type PageOptions = Pick<Config, "theme" | "showPoweredBy" | "timeZone">;

const LABEL: Record<State, string> = {
  up: "Operational",
  degraded: "Degraded",
  down: "Down",
  unknown: "No data",
};

const KIND: Record<EventKind, string> = {
  incident: "Incident",
  outage: "Failed checks",
  degraded: "Slow responses",
};

const ICON_PATH: Record<State, string> = {
  up: '<path d="M20 6 9 17l-5-5"/>',
  down: '<path d="M12 8v5"/><path d="M12 16h.01"/><circle cx="12" cy="12" r="9"/>',
  degraded:
    '<path d="M12 9v4"/><path d="M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/>',
  unknown: '<circle cx="12" cy="12" r="9"/><path d="M12 8h.01"/><path d="M11 12h1v4h1"/>',
};

const icon = (state: State) =>
  `<svg class="icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATH[state]}</svg>`;

function ago(seconds: number): string {
  return seconds < 60 ? "just now" : `${formatDuration(seconds).split(" ")[0]} ago`;
}

const dayFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const dayStamp = (day: string) => dayFmt.format(new Date(`${day}T00:00:00Z`));

function stamper(timeZone: string) {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
    timeZoneName: "short",
  });
  return (unix: number) => fmt.format(new Date(unix * 1000));
}

type Stamp = ReturnType<typeof stamper>;

function bar(d: Day, monitor: string): string {
  const detail =
    d.state === "none"
      ? "no data"
      : `${d.ok}/${d.ok + d.fail} checks passed${d.degraded > 0 ? `, ${d.degraded} slow` : ""}`;
  return `<span class="bar--${d.state}" title="${esc(monitor)}, ${d.day}: ${esc(detail)}"></span>`;
}

function cardMessage(m: MonitorStatus, stamp: Stamp): string {
  if (m.incident) return `Down since ${stamp(m.incident.started_at)}: ${esc(m.incident.reason)}`;
  if (m.state === "degraded" && m.lastError) return esc(m.lastError);
  return "";
}

function card(m: MonitorStatus, now: number, windowDays: number, stamp: Stamp): string {
  const uptime = m.uptime === null ? null : `${(m.uptime * 100).toFixed(2)}%`;
  const days = plural(m.observedDays, "day");
  const measured = uptime ? `${uptime} over ${days}` : "no data yet";
  const explain = uptime
    ? `Uptime counts only the days that recorded a check: ${m.observedDays} of the last ${windowDays}.`
    : `${m.name} has recorded no checks yet`;
  const summary = uptime
    ? `${m.name}: ${uptime} uptime over ${days} with data, currently ${LABEL[m.state].toLowerCase()}`
    : `${m.name}: no data recorded yet`;
  const message = cardMessage(m, stamp);

  return `<article class="card">
  <div class="card__head">
    <div>
      <h3 class="card__name">${esc(m.name)}</h3>
      ${m.description ? `<p class="card__desc">${esc(m.description)}</p>` : ""}
    </div>
    <span class="status status--${m.state}">${LABEL[m.state]}</span>
  </div>
  ${message ? `<p class="card__error">${message}</p>` : ""}
  <div class="bars" role="img" aria-label="${esc(summary)}">${m.days.map((d) => bar(d, m.name)).join("")}</div>
  <div class="bars__scale">
    <span><span class="wide">${windowDays}</span><span class="narrow">30</span> days ago</span>
    <span class="tt-numeric" title="${esc(explain)}">${measured}</span>
    <span>Today</span>
  </div>
  <div class="card__foot">
    <span>${m.type === "heartbeat" ? "Heartbeat" : "HTTP"}</span>
    <span>${m.lastCheck === null ? "never checked" : `checked ${ago(now - m.lastCheck)}`}</span>
  </div>
</article>`;
}

function monitors(s: Status, stamp: Stamp): string {
  const groups = new Map<string, MonitorStatus[]>();
  for (const m of s.monitors) groups.set(m.group ?? "", [...(groups.get(m.group ?? "") ?? []), m]);

  return [...groups]
    .map(([name, list]) => {
      const cards = list.map((m) => card(m, s.generatedAt, s.windowDays, stamp)).join("\n");
      return `${name ? `<h2 class="group">${esc(name)}</h2>` : ""}<div class="monitors">${cards}</div>`;
    })
    .join("\n");
}

function banner(s: Status): string {
  const names = (state: State) =>
    s.monitors
      .filter((m) => m.state === state)
      .map((m) => esc(m.name))
      .join(", ");
  const down = s.monitors.filter((m) => m.state === "down").length;
  const degraded = names("degraded");

  const text: Record<State, [string, string]> = {
    down: [
      down === s.monitors.length ? "All systems down" : "Some systems are down",
      `Affected: ${names("down")}${degraded ? `. Degraded: ${degraded}` : ""}`,
    ],
    degraded: ["Degraded performance", `Affected: ${degraded}`],
    up: ["All systems operational", `${plural(s.monitors.length, "monitor")} checked continuously`],
    unknown: ["Waiting for the first check", "No results have been recorded yet"],
  };
  const [title, detail] = text[s.overall];

  return `<section class="banner banner--${s.overall}">
  <span class="banner__icon">${icon(s.overall)}</span>
  <div>
    <p class="banner__title">${title}</p>
    <p class="banner__detail">${detail}</p>
  </div>
</section>`;
}

const notices = (s: Status) =>
  s.notices
    .map(
      (n) => `<section class="notice">
  <p class="notice__title">${esc(n.title)}</p>
  ${n.body ? `<p>${esc(n.body)}</p>` : ""}
</section>`,
    )
    .join("\n");

function eventRow(e: StatusEvent, stamp: Stamp): string {
  const when =
    e.kind === "incident"
      ? `${stamp(e.at)} · ${e.until === null ? "ongoing" : `lasted ${formatDuration(e.until - e.at)}`}`
      : dayStamp(e.day!);

  return `<li class="event event--${e.kind}">
  <span class="event__name">${esc(e.name)} <span class="badge badge--${e.kind}">${KIND[e.kind]}</span></span>
  <span class="event__when">${when}</span>
  <span class="event__reason">${esc(e.reason)}</span>
</li>`;
}

const list = (events: StatusEvent[], stamp: Stamp) =>
  `<ul class="events">${events.map((e) => eventRow(e, stamp)).join("\n")}</ul>`;

/** A plain GET form: no client JavaScript, and the filtered view has a URL. */
function filter(s: Status, selected: string | null): string {
  if (s.monitors.length < 2) return "";
  const option = (value: string, label: string) =>
    `<option value="${esc(value)}"${value === (selected ?? "") ? " selected" : ""}>${esc(label)}</option>`;

  return `<form class="filter" method="get" action="/#history">
  <label for="monitor">Service</label>
  <select id="monitor" name="monitor">
    ${option("", "All services")}
    ${s.monitors.map((m) => option(m.id, m.name)).join("\n    ")}
  </select>
  <button type="submit">Filter</button>
</form>`;
}

function history(s: Status, selected: string | null, stamp: Stamp): string {
  const events = selected === null ? s.events : s.events.filter((e) => e.monitor === selected);
  const name = s.monitors.find((m) => m.id === selected)?.name;
  const rest = events.slice(EVENTS_SHOWN);

  const empty = `<p class="empty">No events${name ? ` for ${esc(name)}` : ""} in the last ${s.windowDays} days.${
    name ? ` <a href="/#history">Show all services</a>` : ""
  }</p>`;
  const older = rest.length
    ? `<details class="more">
      <summary>Show ${plural(rest.length, "older event")}</summary>
      ${list(rest, stamp)}
    </details>`
    : "";

  return `<section class="section" id="history">
    <div class="section__head">
      <h2>Event history</h2>
      ${filter(s, selected)}
    </div>
    ${events.length ? `${list(events.slice(0, EVENTS_SHOWN), stamp)}\n    ${older}` : empty}
  </section>`;
}

const DEFAULT_FAVICON =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Ctext y='19' font-size='20'%3E%E2%9A%A1%3C/text%3E%3C/svg%3E";

function themeCss({ accent, css }: PageOptions["theme"]): string {
  const vars = accent
    ? `:root:root:root{--tt-color-accent:${accent};--tt-color-accent-hover:color-mix(in srgb,${accent} 80%,currentColor);--tt-color-mark:${accent}}`
    : "";
  return vars + (css ?? "").replace(/<\/style/gi, "<\\/style");
}

/** `monitor` filters the history to one service; an unknown id is ignored. */
export function renderPage(s: Status, page: PageOptions, monitor?: string | null): string {
  const selected = s.monitors.some((m) => m.id === monitor) ? monitor! : null;
  const title = esc(s.title);
  const { theme } = page;
  const stamp = stamper(page.timeZone);
  const mark = theme.logo
    ? `<img class="tt-mark__logo" src="${esc(theme.logo)}" alt="">`
    : `<span class="tt-mark__glyph">⚡︎</span>`;
  const credit = page.showPoweredBy ? ` · Powered by <a href="${REPO}">uptime</a>` : "";

  return `<!doctype html>
<html lang="en"${theme.mode === "auto" ? "" : ` data-theme="${theme.mode}"`}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="120">
<title>${title}</title>
${s.description ? `<meta name="description" content="${esc(s.description)}">` : ""}
<link rel="icon" href="${esc(theme.favicon ?? DEFAULT_FAVICON)}">
<link rel="alternate" type="application/atom+xml" href="/feed.xml" title="${title} incidents">
<style>${tokensCss}${appCss}${themeCss(theme)}</style>
</head>
<body>
<a class="skip" href="#monitors">Skip to status</a>
<header class="site">
  <div class="tt-container site__inner">
    <a class="tt-mark" href="${s.link ? esc(s.link) : "/"}">${mark}${title}</a>
    <span class="tt-muted tt-numeric">Updated ${stamp(s.generatedAt)}</span>
  </div>
</header>
<main class="tt-container">
  ${s.description ? `<p class="lede tt-muted">${esc(s.description)}</p>` : ""}
  ${notices(s)}
  ${banner(s)}
  <div id="monitors">${monitors(s, stamp)}</div>

  ${history(s, selected, stamp)}

  <footer class="foot">
    <div class="key">
      <span><i style="background:var(--tt-color-success)"></i> Operational</span>
      <span><i style="background:var(--tt-color-warning)"></i> Degraded</span>
      <span><i style="background:var(--tt-color-danger)"></i> Down</span>
      <span><i style="background:var(--tt-color-bg-emphasis)"></i> No data</span>
    </div>
    <span>Last ${s.windowDays} days · <a href="/api/status">JSON</a> · <a href="/feed.xml">Feed</a> · <a href="/llms.txt">llms.txt</a>${credit} · v${esc(s.version)}</span>
  </footer>
</main>
</body>
</html>`;
}

const BADGE_COLOUR: Record<State, string> = { up: "#278445", degraded: "#a16207", down: "#c92a28", unknown: "#64748b" };

/** A flat README badge. Widths are estimated from the text length. */
export function badge(label: string, state: State): string {
  const message = LABEL[state].toLowerCase();
  const width = (text: string) => Math.round(text.length * 6.5) + 12;
  const [l, m] = [width(label), width(message)];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${l + m}" height="20" role="img" aria-label="${esc(label)}: ${message}">
<rect width="${l}" height="20" fill="#555"/><rect x="${l}" width="${m}" height="20" fill="${BADGE_COLOUR[state]}"/>
<g fill="#fff" font-family="Verdana,DejaVu Sans,sans-serif" font-size="11" text-anchor="middle">
<text x="${l / 2}" y="14">${esc(label)}</text><text x="${l + m / 2}" y="14">${message}</text>
</g></svg>`;
}

/** Incidents as an Atom feed, newest first. */
export function feed(s: Status, origin: string): string {
  const iso = (unix: number) => new Date(unix * 1000).toISOString();
  const names = new Map(s.monitors.map((m) => [m.id, m.name]));
  const entries = s.incidents.map((i) => {
    const name = names.get(i.monitor) ?? i.monitor;
    const outcome =
      i.resolved_at === null ? "Ongoing." : `Resolved after ${formatDuration(i.resolved_at - i.started_at)}.`;
    return `<entry>
<id>${origin}/#incident-${i.id}</id>
<title>Down: ${esc(name)}</title>
<link href="${origin}/?monitor=${encodeURIComponent(i.monitor)}#history"/>
<published>${iso(i.started_at)}</published>
<updated>${iso(i.resolved_at ?? i.started_at)}</updated>
<summary>${esc(i.reason)}. ${outcome}</summary>
</entry>`;
  });
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
<title>${esc(s.title)} incidents</title>
<id>${origin}/</id>
<link href="${origin}/"/>
<link rel="self" href="${origin}/feed.xml"/>
<updated>${iso(s.generatedAt)}</updated>
${entries.join("\n")}
</feed>`;
}
