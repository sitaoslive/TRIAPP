-- Product attribution is additive: existing verified ledger rows are retained.
ALTER TABLE triapp.products ADD CONSTRAINT products_workspace_id_id_key UNIQUE (workspace_id, id);
ALTER TABLE triapp.financial_transactions ADD COLUMN product_id text;
ALTER TABLE triapp.financial_transactions ADD CONSTRAINT financial_transactions_workspace_product_fk
  FOREIGN KEY (workspace_id, product_id) REFERENCES triapp.products(workspace_id, id) ON DELETE RESTRICT;
CREATE INDEX idx_triapp_financial_transactions_product
  ON triapp.financial_transactions (workspace_id, product_id, occurred_at);
-- Only backfill rows whose payment reference exactly matches a workspace order.
UPDATE triapp.financial_transactions f
SET product_id = o.product_id
FROM triapp.orders o
WHERE f.workspace_id = o.workspace_id
  AND f.external_ref = o.external_payment_id
  AND f.verified = true
  AND f.category IN ('gross_sale', 'collected_revenue', 'payment_fee', 'settled_cash')
  AND f.product_id IS NULL;
-- Historical refunds, disputes and shared costs without reliable product attribution remain unallocated.
