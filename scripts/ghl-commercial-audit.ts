import { GhlRestV2Adapter } from "../apps/api/src/modules/integrations/external-adapters.js";
import { auditGhlCommercialInventory } from "../apps/api/src/modules/integrations/ghl-commercial-audit.js";

async function main() {
  const apiKey = process.env.GHL_API_KEY?.trim();
  const locationId = process.env.GHL_LOCATION_ID?.trim();
  const expected = process.env.GHL_EXPECTED_LOCATION_ID?.trim();
  if (process.env.GHL_LIVE_AUDIT !== "1" || !apiKey || !locationId || !expected || locationId !== expected) throw new Error("Explicit read-only audit opt-in, credentials and matching expected location required");
  const inventory = await new GhlRestV2Adapter({ apiKey, locationId }).readCommercialInventory();
  const report = auditGhlCommercialInventory(inventory, expected);
  console.log(JSON.stringify(report, null, 2));
  if (report.status === "blocked") process.exitCode = 1;
}
main().catch(() => { console.error("GHL audit failed closed; verify configuration, provider authorization and availability."); process.exitCode = 1; });
