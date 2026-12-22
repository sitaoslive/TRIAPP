import { describe, expect, test } from "bun:test";

import { serverRoutes } from "./contract/routes";
import { departmentCoverage, departmentOf, departments } from "./departments";
import { destinations } from "./destinations";

describe("departments", () => {
  const all = departmentCoverage();
  const by = (id: string) => all.find((d) => d.id === id)!;

  test("every department maps onto real server routes and opens a screen the app has", () => {
    const screens = new Set(["/studio", "/control", ...destinations.map((d) => d.route)]);
    for (const d of all) {
      expect(d.total).toBeGreaterThan(0);
      expect(screens.has(d.route)).toBe(true);
      expect(d.shown).toBeLessThanOrEqual(d.readable);
    }
  });
  test("no server route is counted in two departments", () => {
    const counted = all.reduce((n, d) => n + d.total, 0);
    expect(counted).toBe(serverRoutes.filter(([path]) => departmentOf(path) !== null).length);
    expect(departmentOf("/v1/revenue/kdp/packages")).toBe("publishing");
    expect(departmentOf("/v1/revenue/marketing/campaigns/prepare")).toBe("marketing");
    expect(departmentOf("/v1/revenue/overview")).toBe("sales");
  });
  test("branding has one readable route (brand taste), shown; brands and campaigns themselves cannot be read", () => {
    expect(by("branding")).toMatchObject({ readable: 1, shown: 1 });
    expect(by("branding").total).toBeGreaterThan(10);
    expect(serverRoutes.some(([path, method]) => path.startsWith("/v1/cinema") && method === "GET")).toBe(false);
  });
  test("YouTube plans are shown; the server has nothing else to read for the channel", () => {
    expect(by("youtube")).toMatchObject({ readable: 1, shown: 1, state: "complete" });
  });
  test("department ids are unique", () => {
    expect(new Set(departments.map((d) => d.id)).size).toBe(departments.length);
  });
});
