import { describe, it, expect } from "vitest";
import { PETWISE_OFFERS, sellableCourses, PETWISE_COURSES_SEED, PETWISE_COURSES, grantEntitlement, companionGuardrail }
  from "../src/modules/petwise/petwise";

describe("petwise offers", () => {
  it("flagship/bump/upsell prices match approved funnel", () => {
    const by = (id:string)=>PETWISE_OFFERS.find(o=>o.id===id)!;
    expect(by("flagship").priceCents).toBe(1900);
    expect(by("life_pro").priceCents).toBe(900);
    expect(by("academy").priceCents).toBe(4700);
    expect(PETWISE_OFFERS.every(o=>!o.active)).toBe(true); // nothing live by default
  });
  it("draft/review-required courses are not sellable", () => {
    expect(sellableCourses(PETWISE_COURSES_SEED)).toHaveLength(0);
    expect(PETWISE_COURSES).toHaveLength(32);
    expect(PETWISE_COURSES.filter(c=>c.species==="dog")).toHaveLength(16);
    expect(PETWISE_COURSES.filter(c=>c.species==="cat")).toHaveLength(16);
  });
});
describe("entitlement only on verified payment", () => {
  const ev = { provider:"stripe", eventId:"evt_1", signatureVerified:true, amountCents:1900,
    currency:"USD", offerId:"flagship", customerId:"cus_1", mode:"test" as const };
  it("grants on verified exact payment", () => expect(grantEntitlement(ev).granted).toBe(true));
  it("rejects replay", () => expect(grantEntitlement(ev).granted).toBe(false));
  it("rejects unverified signature", () =>
    expect(grantEntitlement({...ev,eventId:"evt_2",signatureVerified:false}).granted).toBe(false));
  it("rejects amount mismatch", () =>
    expect(grantEntitlement({...ev,eventId:"evt_3",amountCents:100}).granted).toBe(false));
});
describe("companion guardrails EN/ES", () => {
  it("urgent EN escalates, offers suppressed", () => {
    const r = companionGuardrail("my dog has breathing difficulty", "en");
    expect(r.kind).toBe("urgent_escalation"); expect(r.offersAllowed).toBe(false);
  });
  it("urgent ES escalates", () =>
    expect(companionGuardrail("mi gato no puede orinar", "es").kind).toBe("urgent_escalation"));
  it("diagnosis request refused", () =>
    expect(companionGuardrail("diagnose my cat", "en").kind).toBe("clinical_refusal"));
  it("education allowed", () =>
    expect(companionGuardrail("how do I teach recall?", "en").kind).toBe("education"));
});
