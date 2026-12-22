type Rec = Record<string, unknown>;

const TITLE_KEYS = ["title", "name", "displayName", "summary", "topic", "label", "headline", "objective", "description", "content", "id"];
const STATUS_KEYS = ["status", "state", "stage", "lifecycle", "healthState", "outcome", "phase"];
const DETAIL_KEYS = ["summary", "description", "rationale", "objective", "niche", "channel", "category", "businessArea", "kind", "type"];
const ID_KEYS = ["id", "eventId", "sessionId", "planId", "projectId", "prospectId", "orderId", "experimentId", "offerId", "goalId", "ideaId", "workerId"];

const asWords = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

function first(record: Rec, keys: string[], skip?: string | null): string | null {
  for (const key of keys) {
    const found = asWords(record[key]);
    if (found && found !== skip) return found;
  }
  return null;
}

/** The words a server record is listed under. Records without any readable field are listed by position. */
export function recordTitle(record: Rec, index: number): string {
  return first(record, TITLE_KEYS) ?? `Record ${index + 1}`;
}

export function recordStatus(record: Rec): string | null {
  return first(record, STATUS_KEYS);
}

export function recordDetail(record: Rec, title: string): string | null {
  return first(record, DETAIL_KEYS, title);
}

export function recordKey(record: Rec, index: number): string {
  return first(record, ID_KEYS) ?? `row-${index}`;
}
