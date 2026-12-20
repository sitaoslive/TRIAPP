/**
 * D-017 pagination bounds: every list query gets a clamped LIMIT/OFFSET.
 * Defaults preserve the historical page size (200) while making the bound
 * explicit and caller-controllable within [1, MAX_PAGE_SIZE].
 */
export const DEFAULT_PAGE_SIZE = 200;
export const MAX_PAGE_SIZE = 200;
export const MAX_PAGE_OFFSET = 100_000;

export interface PageBounds {
  limit: number;
  offset: number;
}

export function clampPagination(
  limit?: number,
  offset?: number,
  defaultLimit: number = DEFAULT_PAGE_SIZE,
): PageBounds {
  const rawLimit = limit === undefined || !Number.isFinite(limit) ? defaultLimit : Math.trunc(limit);
  const rawOffset = offset === undefined || !Number.isFinite(offset) ? 0 : Math.trunc(offset);
  return {
    limit: Math.max(1, Math.min(rawLimit, MAX_PAGE_SIZE)),
    offset: Math.max(0, Math.min(rawOffset, MAX_PAGE_OFFSET)),
  };
}
