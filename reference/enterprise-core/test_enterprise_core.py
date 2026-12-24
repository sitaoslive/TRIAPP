import os, tempfile, time, unittest
from enterprise_core import Registry, MissionEngine, Lifecycle, GateError, promise_check, commands_differentiated, MAP_CANONICAL

class T(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp()
        self.reg = Registry(os.path.join(self.d,"reg.json"))
        self.mis = MissionEngine(os.path.join(self.d,"mis.json"))
        self.lc = Lifecycle(os.path.join(self.d,"lc.json"))
    # REG-001 MAP canonical
    def test_reg001_map(self): self.assertEqual(MAP_CANONICAL,"AI Automation Map")
    # REG-002 dashboard computed
    def test_reg002_dashboard(self):
        self.reg.add("R1","a","TO_START"); self.reg.add("R2","b","TO_START")
        self.reg.promote("R1","implemented","commit:abc")
        d=self.reg.dashboard(); self.assertEqual((d["total"],d["implemented"],d["verified"]),(2,1,0))
    # REG-013 promotion needs evidence + dependency gate
    def test_reg013_evidence_gate(self):
        self.reg.add("R1","a","X"); self.reg.add("R2","b","X",deps=["R1"])
        with self.assertRaises(GateError): self.reg.promote("R1","implemented","")
        with self.assertRaises(GateError): self.reg.promote("R2","connected","ev")
    # REG-007 duplicate mission + effect exactly once
    def test_reg007_idempotent(self):
        m1=self.mis.create("t","TO_START","k1"); m2=self.mis.create("t","TO_START","k1")
        self.assertEqual(m1["id"],m2["id"])
        calls=[]
        self.mis.claim(m1["id"],"w1")
        r1,f1=self.mis.effect(m1["id"],"grant:1",lambda: calls.append(1) or "granted")
        r2,f2=self.mis.effect(m1["id"],"grant:1",lambda: calls.append(1) or "granted")
        self.assertEqual((f1,f2,len(calls)),(True,False,1))
    # REG-008 recovery after worker death (lease expiry + reload from disk)
    def test_reg008_recovery(self):
        m=self.mis.create("t","X","k2"); self.mis.claim(m["id"],"w1",lease_s=0)
        time.sleep(0.01)
        eng2=MissionEngine(self.mis.path)  # simulated restart
        self.assertEqual(eng2.recover(),[m["id"]])
        eng2.claim(m["id"],"w2"); eng2.complete(m["id"],"w2")
        self.assertEqual(eng2.state["missions"][m["id"]]["status"],"done")
    # lease conflict + budget fail-closed REG-011
    def test_lease_and_budget(self):
        m=self.mis.create("t","X","k3",budget_cents=500); self.mis.claim(m["id"],"w1")
        with self.assertRaises(GateError): self.mis.claim(m["id"],"w2")
        self.mis.spend(m["id"],500)
        with self.assertRaises(GateError): self.mis.spend(m["id"],1)
    # DLQ after max attempts
    def test_dlq(self):
        m=self.mis.create("t","X","k4")
        for _ in range(3):
            self.mis.claim(m["id"],"w1"); self.mis.fail(m["id"],"w1")
        self.assertEqual(self.mis.state["missions"][m["id"]]["status"],"dead")
    # Lifecycle: consent isolation REG-010, suppression fail-closed
    def test_consent_isolation(self):
        self.lc.consent("a@x.com","TO_START","EN")
        self.assertTrue(self.lc.can_contact("a@x.com","TO_START","EN"))
        self.assertFalse(self.lc.can_contact("a@x.com","PETWISE","EN"))
        self.assertFalse(self.lc.can_contact("a@x.com","TO_START","ES"))
        self.lc.suppress("a@x.com")
        self.assertFalse(self.lc.can_contact("a@x.com","TO_START","EN"))
    # Webhook exactly-once, bad signature, amount mismatch, refund revoke
    def test_webhook_lifecycle(self):
        r=self.lc.webhook("e1","checkout.session.completed","a@x.com","TO_START",1300)
        self.assertTrue(r["granted"])
        r=self.lc.webhook("e1","checkout.session.completed","a@x.com","TO_START",1300)
        self.assertTrue(r["duplicate"]); self.assertEqual(self.lc.revenue_cents(),1300)
        with self.assertRaises(GateError):
            self.lc.webhook("e2","checkout.session.completed","b@x.com","TO_START",1300,signature_valid=False)
        with self.assertRaises(GateError):
            self.lc.webhook("e3","checkout.session.completed","b@x.com","TO_START",999)
        self.lc.webhook("e4","charge.refunded","a@x.com","TO_START",1300)
        self.assertNotIn("a@x.com:TO_START",self.lc.s["grants"])
        self.assertEqual(self.lc.revenue_cents(),0)
    # REG-003/005 promise match + internal leak
    def test_promise(self):
        self.assertTrue(promise_check(["START_HERE","108 commands"],["START_HERE","108 commands"])["ok"])
        self.assertFalse(promise_check(["10 languages"],["EN","ES"])["ok"])
        self.assertFalse(promise_check(["guide"],["guide","SENTINEL internal notes"])["ok"])
    # REG-004 templated commands rejected, differentiated accepted
    def test_commands(self):
        templated=[f"Write a post about topic number {i} for your business today" for i in range(108)]
        self.assertFalse(commands_differentiated(templated)["ok"])
        real=[f"{v} the {n} using {t}" for v,n,t in
              [("Audit","funnel","heatmaps"),("Draft","welcome email","story arc"),
               ("Price","audit offer","value equation"),("Score","leads","fit rubric"),
               ("Storyboard","reel","fourth-wall break"),("Reconcile","ledger","Stripe export")]]
        self.assertTrue(commands_differentiated(real)["ok"])

if __name__=="__main__": unittest.main(verbosity=2)
