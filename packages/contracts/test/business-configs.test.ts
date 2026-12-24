import { describe, expect, it } from "vitest";
import { join } from "node:path";
// Single source of validation logic: businesses/validate.mjs (also a CLI).
import { EXPECTED_IDS, loadBusinesses, validateBusinesses } from "../../../businesses/validate.mjs";

const dir = join(process.cwd(), "businesses");

describe("businesses/ configs", () => {
  it("has exactly the eight isolated lanes, all valid", () => {
    const { errors, count } = validateBusinesses(dir) as {
      errors: string[]; count: number;
    };
    expect(errors).toEqual([]);
    expect(count).toBe(8);
    expect(EXPECTED_IDS).toHaveLength(8);
  });

  it("keeps paused lanes dormant and keywords uniquely owned", () => {
    const entries = loadBusinesses(dir) as Array<{
      dirId: string;
      cfg: {
        status: string;
        sales: { enabled: boolean };
        isolation: { keyword: string | null };
      };
    }>;
    const keywords = entries
      .map((e) => e.cfg.isolation.keyword)
      .filter((k): k is string => k !== null);
    expect(new Set(keywords).size).toBe(keywords.length);
    for (const e of entries)
      if (e.cfg.status === "paused") expect(e.cfg.sales.enabled).toBe(false);
  });
});
