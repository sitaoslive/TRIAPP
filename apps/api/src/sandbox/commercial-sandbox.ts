import { randomBytes } from "node:crypto";
import { buildApiApplication } from "../app.js";
import { loadConfig } from "../config/env.js";
import { applyCoreSchema } from "../db/schema.js";
import { SqliteDatabaseClient } from "../db/sqlite.js";
import { createLogger } from "../logging/logger.js";

/** Dedicated process, never reads .env or connects to production DB. */
async function main() {
  const db = new SqliteDatabaseClient(":memory:");
  const providerFetch = globalThis.fetch;
  // Defense in depth: no external provider request can leave this process via fetch,
  // even if a future adapter accidentally enables itself. Only loopback is accepted.
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (url.protocol !== "http:" || url.hostname !== "127.0.0.1") throw new Error("Sandbox external network is blocked");
    return providerFetch(input, { ...init, redirect: "error" });
  };
  const stripeWebhookSecret = randomBytes(32).toString("hex");
  const config = loadConfig({
    NODE_ENV: "test", HOST: "127.0.0.1", PORT: "3001",
    TRINITY_AUTH_TOKEN_SECRET: randomBytes(32).toString("hex"),
    STRIPE_WEBHOOK_SECRET: stripeWebhookSecret,
    TRINITY_AUTH_ISSUER: "triapp-commercial-sandbox",
    TRINITY_AUTH_AUDIENCE: "triapp-sandbox-local",
  });
  await applyCoreSchema(db);
  const app = buildApiApplication({ config, db, logger: createLogger("error") });
  const owner = "sandbox-owner";
  const { workspace } = await app.services.workspaces.createWorkspace({
    slug: "revenue-sandbox", name: "SANDBOX — synthetic data only", ownerUserId: owner,
  });
  await app.services.financial.setPolicy({
    workspaceId: workspace.id, prepaidOnly: true, dailyCapCents: 0, weeklyCapCents: 0, monthlyCapCents: 0,
  });
  const product = await app.services.commerce.registerProduct({
    workspaceId: workspace.id, code: "SANDBOX-DEMO", name: "Synthetic demo offer",
    priceCents: 10000, checkoutEnabled: true, stripePriceId: "price_sandbox_fixture",
  });
  const order = await app.services.commerce.createOrder({
    workspaceId: workspace.id, productId: product.id, customerRef: "synthetic-customer@example.invalid",
  });
  await new Promise<void>((resolve, reject) => {
    app.server.once("error", reject);
    app.server.listen(config.PORT, config.HOST, resolve);
  });
  const token = app.services.auth.signToken(owner, 8 * 60 * 60);
  console.log(JSON.stringify({
    environment: "SANDBOX — ephemeral, synthetic only", apiUrl: "http://127.0.0.1:3001",
    workspaceId: workspace.id, productId: product.id, orderId: order.id,
    ownerToken: token, stripeWebhookSecret,
    note: "Local test credentials only. All external integrations disabled. Stop process to reset.",
  }, null, 2));
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      app.server.close(() => { void db.close().then(() => process.exit(0)); });
    });
  }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
