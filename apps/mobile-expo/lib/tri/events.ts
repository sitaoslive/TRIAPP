export interface TriEvent {
  id: string;
  eventType: string;
  occurredAt: string | null;
  payload: Record<string, unknown>;
}

/**
 * Reads the text the server returns from /v1/events/stream?once=true (server-sent events) into a list.
 * The stream's own "heartbeat" marker is not an event and is left out; a block that cannot be read is skipped.
 */
export function parseEventStream(text: string): TriEvent[] {
  const events: TriEvent[] = [];
  for (const block of text.split(/\r?\n\r?\n/)) {
    let id = "";
    let type = "";
    const data: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith("id:")) id = line.slice(3).trim();
      else if (line.startsWith("event:")) type = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).trim());
    }
    if (!type || type === "heartbeat" || data.length === 0) continue;
    try {
      const body = JSON.parse(data.join("\n")) as Record<string, unknown>;
      const payload = typeof body.payload === "object" && body.payload !== null ? (body.payload as Record<string, unknown>) : {};
      events.push({
        id: id || String(body.eventId ?? `${type}:${events.length}`),
        eventType: typeof body.eventType === "string" ? body.eventType : type,
        occurredAt: typeof body.occurredAt === "string" ? body.occurredAt : null,
        payload,
      });
    } catch {
      /* unreadable block: skipped rather than guessed */
    }
  }
  return events;
}
