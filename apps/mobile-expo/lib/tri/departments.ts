import { actionMap } from "./actionMap";
import { serverMatches } from "./contract/coverage";
import { serverRoutes } from "./contract/routes";

/**
 * The owner's departments, mapped onto the TRIAPP server's own route list. For each one the app can say, from the
 * contract and not from guesswork: how many server routes exist, how many of them can be read, and how many of
 * those this app shows. A department the server can only write to cannot be shown, however the app is built.
 */
export interface Department { id: string; name: string; route: string; prefixes: string[]; note?: string }

export const departments: Department[] = [
  { id: "youtube", name: "YouTube and Shorts", route: "/youtube", prefixes: ["/v1/youtube"], note: "Plans, scheduled Shorts and channel status are read back; uploads and channel results stay null until YouTube OAuth is commissioned." },
  { id: "branding", name: "Branding and creative", route: "/studio", prefixes: ["/v1/cinema", "/v1/studio", "/v1/marketing/brands", "/v1/learning/creative-taste", "/v1/acquisition/prospects/brand-pack"], note: "Creative projects, assets, evaluations and brands are listed; file bytes stay token-only until object storage is commissioned." },
  { id: "marketing", name: "Marketing and growth", route: "/growth", prefixes: ["/v1/growth", "/v1/acquisition", "/v1/marketing", "/v1/revenue/marketing", "/v1/funnels", "/v1/attribution", "/v1/customers"] },
  { id: "crm", name: "CRM (GoHighLevel)", route: "/ghl", prefixes: ["/v1/ghl", "/v1/webhooks/ghl"] },
  { id: "publishing", name: "Publishing (KDP)", route: "/products", prefixes: ["/v1/revenue/kdp"] },
  { id: "finance", name: "Finance", route: "/finance", prefixes: ["/v1/revenue/finance", "/v1/commerce/pnl", "/v1/wealth"] },
  { id: "sales", name: "Sales and commerce", route: "/revenue", prefixes: ["/v1/commerce", "/v1/agentic-commerce", "/v1/showroom", "/v1/revenue"] },
  { id: "ventures", name: "Ventures", route: "/ventures", prefixes: ["/v1/ventures"] },
  { id: "trading", name: "Trading (paper only)", route: "/quant", prefixes: ["/v1/quant"] },
  { id: "skills", name: "Skills and automation", route: "/skills", prefixes: ["/v1/skill-factory", "/v1/skills", "/v1/workflows", "/v1/schedules"] },
  { id: "operations", name: "Operations and missions", route: "/missions", prefixes: ["/v1/missions", "/v1/nexus", "/v1/hermes", "/v1/intelligence/missions"], note: "Missions are listed and opened with steps, agents, cost and inspections." },
  { id: "control", name: "Security and control", route: "/control", prefixes: ["/v1/controls", "/v1/approvals", "/v1/sentinel", "/v1/audit-logs", "/v1/integrity"] },
];

export type DepartmentState = "write_only" | "complete" | "partial" | "not_started";

export interface DepartmentCoverage extends Department {
  total: number; readable: number; shown: number; used: number;
  state: DepartmentState;
  /** Readable server routes this app does not show yet. */
  missing: string[];
}

const owns = (prefix: string, path: string) => path === prefix || path.startsWith(`${prefix}/`);

/** Each server route belongs to the first department in the list that claims it, so no route is counted twice. */
export function departmentOf(path: string): string | null {
  return departments.find((d) => d.prefixes.some((p) => owns(p, path)))?.id ?? null;
}

export function departmentCoverage(): DepartmentCoverage[] {
  const bound = new Set(actionMap.flatMap((a) => serverMatches(a.method, a.path)));
  return departments.map((d) => {
    const mine = serverRoutes.filter(([path]) => departmentOf(path) === d.id);
    const reads = mine.filter((r) => r[2] === "read_only");
    const shownReads = reads.filter((r) => bound.has(`${r[1]} ${r[0]}`));
    const used = mine.filter((r) => bound.has(`${r[1]} ${r[0]}`)).length;
    const state: DepartmentState = reads.length === 0 ? "write_only" : shownReads.length === reads.length ? "complete" : shownReads.length === 0 ? "not_started" : "partial";
    return {
      ...d, total: mine.length, readable: reads.length, shown: shownReads.length, used, state,
      missing: reads.filter((r) => !bound.has(`${r[1]} ${r[0]}`)).map((r) => r[0]),
    };
  });
}
