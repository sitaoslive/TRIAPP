import { describe, expect, it } from "vitest";
import { GhlRestV2Adapter } from "../src/modules/integrations/external-adapters.js";
import { auditGhlCommercialInventory, auditGhlCorePrices } from "../src/modules/integrations/ghl-commercial-audit.js";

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
  it("rejects foreign, duplicate or unsuccessful commercial inventory rather than certifying counts", async () => {
    const f = fixture();
    for (const payload of [
      {products: [{id: "a", name:"Foreign", locationId: "other"}], total: [{total: 1}]},
      {products: [{id:"a", name:"A"}, {id:"a", name:"B"}], total: [{total: 2}]},
      {success: false, products: [], total: [{total: 0}]},
      {locationId: "other", products: [], total: [{total: 0}]},
    ]) {
      const a = adapter(async (input, init) => new URL(String(input)).pathname === "/products/" ? Response.json(payload) : f.fetchImpl(input, init));
      await expect(a.readCommercialInventory()).rejects.toThrow();
    }
  });
  it("requires configured authentication before any request",async()=>{
    const f=fixture();await expect(new GhlRestV2Adapter({fetchImpl:f.fetchImpl}).readCommercialInventory()).rejects.toThrow();expect(f.count()).toBe(0);
  });
});

describe("core product price reconciliation",()=>{
  const setup = (amount=13, duplicate=false, wrongLocation=false, incomplete=false) => {
    const f=fixture();
    return adapter(async (input, init)=>{
      const u = new URL(String(input));
      if (!u.pathname.endsWith("/price")) return f.fetchImpl(input,init);
      expect(init?.method).toBe("GET"); expect(u.searchParams.get("locationId")).toBe("sandbox-location");
      const productId=u.pathname.split("/")[2]!;
      const price={_id:"price-1", locationId:wrongLocation?"other":"sandbox-location", productId, currency:"usd", type:"one_time", amount:productId==="fixture-0"?amount:29};
      return Response.json({prices:duplicate?[price,{...price,_id:"price-2"}]:[price],total:[{total:incomplete?99:duplicate?2:1}]});
    });
  };
  it("matches the two owner-defined prices without authorizing publication",async()=>{
    const a=setup(); const result=await auditGhlCorePrices(a,await a.readCommercialInventory());
    expect(result).toMatchObject({status:"core_prices_matched",productsChecked:2,productionAuthorized:false,issues:[]});
  });
  it("blocks mismatched, duplicate, incomplete and cross-location price responses",async()=>{
    for(const a of [setup(12),setup(13,true),setup(13,false,false,true)]) expect((await auditGhlCorePrices(a,await a.readCommercialInventory())).status).toBe("blocked");
    const a=setup(13,false,true); await expect(auditGhlCorePrices(a,await a.readCommercialInventory())).rejects.toThrow("Price location mismatch");
  });
});
