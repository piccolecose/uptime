import type { Monitor, Notify } from "./config.ts";

export type Event = {
  monitor: Monitor;
  event: "down" | "up";
  reason: string;
  at: number;
};

type Chat = "ntfy" | "slack" | "discord";

/**
 * Chat targets get one message per target for all of a run's events, so a wide
 * outage costs a few requests rather than a few per monitor. The webhook gets
 * one request per event, which keeps its body a single, stable shape.
 *
 * Failures are returned rather than thrown: a dead target must not stop a run.
 */
export async function notify(events: Event[], fetchImpl: typeof fetch = fetch): Promise<Error[]> {
  const jobs: Promise<Response>[] = [];

  for (const kind of ["ntfy", "slack", "discord"] as const) {
    const groups = new Map<string, { target: Notify; events: Event[] }>();
    for (const e of events) {
      const target = e.monitor.notify[kind];
      if (!target) continue;
      const key = `${e.event} ${JSON.stringify(target)}`;
      const group = groups.get(key) ?? { target, events: [] };
      group.events.push(e);
      groups.set(key, group);
    }
    for (const { target, events } of groups.values()) jobs.push(sendChat(kind, target, events, fetchImpl));
  }

  for (const e of events) {
    if (e.monitor.notify.webhook) jobs.push(sendWebhook(e.monitor.notify.webhook, e, fetchImpl));
  }

  const settled = await Promise.allSettled(jobs);
  return settled.flatMap((r) => {
    if (r.status === "rejected") return [r.reason instanceof Error ? r.reason : new Error(String(r.reason))];
    if (!r.value.ok) return [new Error(`notify target returned ${r.value.status}`)];
    return [];
  });
}

function sendChat(kind: Chat, target: Notify, events: Event[], fetchImpl: typeof fetch): Promise<Response> {
  const down = events[0]!.event === "down";
  const word = down ? "DOWN" : "RECOVERED";

  if (kind === "ntfy") {
    return fetchImpl(target.url, {
      method: "POST",
      headers: {
        ...target.headers,
        Title: `${word}: ${events.map((e) => e.monitor.name).join(", ")}`,
        Priority: down ? "urgent" : "default",
        Tags: down ? "rotating_light" : "white_check_mark",
      },
      body: events.length === 1 ? events[0]!.reason : events.map((e) => `${e.monitor.name}: ${e.reason}`).join("\n"),
    });
  }

  const text = events.map((e) => `${word} ${e.monitor.name}: ${e.reason}`).join("\n");
  return fetchImpl(target.url, {
    method: "POST",
    headers: { "content-type": "application/json", ...target.headers },
    body: JSON.stringify(kind === "slack" ? { text } : { content: text }),
  });
}

async function sendWebhook(target: Notify, e: Event, fetchImpl: typeof fetch): Promise<Response> {
  const body = JSON.stringify({
    monitor: e.monitor.id,
    name: e.monitor.name,
    event: e.event,
    reason: e.reason,
    at: new Date(e.at * 1000).toISOString(),
  });
  const headers: Record<string, string> = { "content-type": "application/json", ...target.headers };
  if (target.secret) headers["x-uptime-signature"] = `sha256=${await hmac(target.secret, body)}`;
  return fetchImpl(target.url, { method: "POST", headers, body });
}

async function hmac(secret: string, body: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(body)));
  return Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
}
