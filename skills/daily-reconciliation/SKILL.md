---
name: daily-reconciliation
description: Reconcile the day's ledger, provider costs and verified payments against the prepaid budget cap.
---

# Objective

Produce an exact daily reconciliation: verified revenue, provider costs, budget headroom and discrepancies.

# Required inputs

- Workspace context
- Reconciliation date
- Ledger entries for the date
- Verified payment records (processor source)

# Procedure

1. Load ledger entries and verified payments for the date from authoritative sources.
2. Sum verified revenue only from processor-confirmed payments; baseline is USD 0.
3. Sum provider costs from cost-attribution records; flag unknown-cost calls.
4. Compare spend against the prepaid daily cap; flag any breach or unknown cost.
5. List every discrepancy (unmatched payment, missing cost, duplicate entry) with references.
6. Store the signed reconciliation report; never adjust balances automatically.

# Restrictions

Never invent revenue, round away discrepancies, or move money. Synthetic/test payments never count as revenue.
