import { describe, expect, test } from "bun:test";

import { actionMap } from "../actionMap";
import { ASKED_BY_POST, coverage, moduleOf, OUTSIDE_MANIFEST, serverMatches } from "./coverage";
import { serverRoutes } from "./routes";

const policyOf = (route: string) => serverRoutes.find((r) => `${r[1]} ${r[0]}` === route)![2];

describe("server contract", () => {
  test("every call the app makes is a route the TRIAPP server has", () => {
    const absent = actionMap
      .filter((a) => !OUTSIDE_MANIFEST.includes(`${a.method} ${a.path}`) && serverMatches(a.method, a.path).length === 0)
      .map((a) => `${a.call}: ${a.method} ${a.path}`);
    expect(absent).toEqual([]);
  });

  test("what the app treats as a read, the server treats as a read", () => {
    const wrong: string[] = [];
    for (const a of actionMap) {
      for (const route of serverMatches(a.method, a.path)) {
        const serverReads = policyOf(route) === "read_only";
        if (a.changesState && serverReads) wrong.push(`${a.call}: the app guards a route the server calls read-only`);
        if (!a.changesState && !serverReads && !ASKED_BY_POST.includes(a.call)) wrong.push(`${a.call}: the server says ${route} changes state`);
      }
    }
    expect(wrong).toEqual([]);
  });

  test("questions sent by POST are never GET, so they are never resent automatically", () => {
    for (const call of ASKED_BY_POST) expect(actionMap.find((a) => a.call === call)?.method).toBe("POST");
  });

  test("coverage counts every server route once", () => {
    const c = coverage();
    expect(c.total).toBe(serverRoutes.length);
    expect(c.modules.reduce((sum, m) => sum + m.total, 0)).toBe(c.total);
    expect(c.modules.reduce((sum, m) => sum + m.bound, 0)).toBe(c.bound);
    expect(c.bound).toBeGreaterThan(60);
    expect(c.bound).toBeLessThan(c.total);
    expect(moduleOf("/v1/revenue/kdp/projects")).toBe("revenue");
  });
});
