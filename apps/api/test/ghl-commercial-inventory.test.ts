import { describe, expect, it } from "vitest";
import { GhlRestV2Adapter } from "../src/modules/integrations/external-adapters.js";
import { auditGhlCommercialInventory } from "../src/modules/integrations/ghl-commercial-audit.js";

const rows = (names: string[], status?: string) => names.map((name, i) => ({ id: `fixture-${i}`, name, status }));
const workflowRows = rows(Array.from({length:8}, (_,i) => `FACTORY | AI-0${i+1} Specialist`), "draft");
const products = rows(["TRINITY TO START","TRINITY ACTION LAB","TRINITY TELEGRAM SELLING ACADEMY","Telegram | Selling Academy"]);
function fixture(failure = false, incomplete = false) {
  let requests = 0;
  const fetchImpl: typeof fetch = async (input, init) => {
    requests++;
    const u = new URL(String(input));
    expect(u.origin).toBe("https://sandbox.invalid");
    expect(u.searchParams.get("locationId")).toBe("sandbox-location");
    expect(init?.redirect).toBe("error");
    expect(init?.method).toBe(u.pathname === "/workflows/search" ? "POST" : "GET");
    if (failure) return new Response("{}", {status: 429});
    if (u.pathname === "/workflows/search") return Response.json({workflows:workflowRows,total:incomplete?101:8});
    if (u.pathname === "/products/") return Response.json({products,total:[{total:products.length}]});
    if (u.pathname === "/funnels/funnel/list") return Response.json({funnels:rows(["TRINITY TO START — COMMERCIAL EXPERIENCE"]),count:1});
    if (u.pathname === "/opportunities/pipelines") return Response.json({pipelines:rows(["FACTORY | Internal product R&D and launch governance"])});
    throw new Error("Unexpected external call");
  };
  return {fetchImpl, count:()=>requests};
}
const adapter = (fetchImpl:typeof fetch) => new GhlRestV2Adapter({baseUrl:"https://sandbox.invalid",apiKey:"fixture-key",locationId:"sandbox-location",fetchImpl});
describe("GHL commercial inventory sandbox — no network or production credentials",()=>{
  it("detects duplicate Telegram catalog & absent funnels, never authorizes production",async()=>{
    const f=fixture(); const inventory=await adapter(f.fetchImpl).readCommercialInventory();
    const audit=auditGhlCommercialInventory(inventory,"sandbox-location");
    expect(f.count()).toBe(4); expect(audit.productionAuthorized).toBe(false); expect(audit.runtimeVerified).toBe(false);
    expect(audit.issues).toEqual(expect.arrayContaining(["telegram_duplicate_candidate:selling academy","telegram_funnel_not_found","petwise_funnel_not_found"]));
    expect(audit.status).toBe("blocked");
  });
  it("rejects wrong account and incomplete inventory",async()=>{
    const inventory=await adapter(fixture(false,true).fetchImpl).readCommercialInventory();
    expect(auditGhlCommercialInventory(inventory,"other-location").issues).toEqual(expect.arrayContaining(["location_mismatch","inventory_incomplete"]));
  });
  it("fails closed on provider rate limits",async()=>{
    await expect(adapter(fixture(true).fetchImpl).readCommercialInventory()).rejects.toMatchObject({statusCode:429});
  });
  it("requires configured authentication before any request",async()=>{
    const f=fixture();await expect(new GhlRestV2Adapter({fetchImpl:f.fetchImpl}).readCommercialInventory()).rejects.toThrow();expect(f.count()).toBe(0);
  });
});
