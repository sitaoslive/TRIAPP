# Marketplace Capability Matrix (honest states, 2026-12-20)

| Channel | State without credentials | Publish path | Notes |
|---|---|---|---|
| Amazon KDP | manual_required | Guided upload-ready package; owner uploads in KDP dashboard | No public publishing API assumed; no scraping/CAPTCHA bypass; AI disclosure generated; report CSV import + reconciliation |
| Etsy | not_configured | API when ETSY_API_KEY + shop authorized | Capabilities claimed only after verification evidence |
| Gumroad | not_configured | API when token configured | Digital fulfillment via existing entitlements |
| Payhip | manual_required | Guided manual | No assumed API |
| Shopify | not_configured | API when store domain + token configured | — |
| Trinity own store | sandbox_verified | Existing Stripe checkout/entitlements extended | Live requires Stripe live keys + owner GO |
| Printful | not_configured | API when key configured | POD, no inventory |
| Printify | not_configured | API when token configured | POD, no inventory |
| Framer templates | manual_required | Guided manual submission | — |
| Affiliates | manual_required | Disclosed links only | No fake reviews/engagement |
| Alpaca (quant) | not_configured | Paper first when paper keys configured | Live disabled; separate paper/live credentials; SENTINEL gate mandatory |

States: not_configured / authorization_required / connected / read_only /
manual_required / sandbox_verified / production_verified / error /
restricted. Verified states require recorded evidence; manual-only channels
can never claim `connected`. Nothing here is production verified.
