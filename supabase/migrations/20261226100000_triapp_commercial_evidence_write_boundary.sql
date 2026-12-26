-- Commercial evidence is server-owned. Retain scoped read access.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE
  triapp.commercial_checkout_bindings, triapp.orders, triapp.entitlements
  FROM PUBLIC, anon, authenticated;
