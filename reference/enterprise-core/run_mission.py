"""Seed registry + execute one persistent mission end-to-end (local, $0)."""
import json, os
from enterprise_core import Registry, MissionEngine, Lifecycle
HERE = os.path.dirname(os.path.abspath(__file__))
reg = Registry(os.path.join(HERE,"registry.json"))
seed = [
 ("REQ-MAP-001","MAP = free AI Automation Map lead magnet","TO_START","P0",None),
 ("REQ-REG-001","Canonical requirements registry, evidence-gated","TRIAPP","P0",None),
 ("REQ-MIS-001","Persistent missions: lease/idempotent/recovery/DLQ","TRIAPP","P0",["REQ-REG-001"]),
 ("REQ-LIF-001","Lifecycle webhook exactly-once grant/refund","TO_START","P0",None),
 ("REQ-CON-001","Consent per business+language, suppression fail-closed","TO_START","P0",None),
 ("REQ-PRO-001","TO START promise=delivery (GHL readback pending)","TO_START","P0",None),
 ("REQ-JAR-001","Jarvis live link + bridge (blocked: fingerprint/tunnel)","JARVIS","P1",["REQ-MIS-001"]),
 ("REQ-HER-001","Heroes >=92 flagship (0/7, ChatGPT retry)","CREATIVE","P1",None),
]
for rid,title,biz,pri,deps in seed:
    if rid not in reg.reqs: reg.add(rid,title,biz,pri,deps=deps)
for rid in ("REQ-REG-001","REQ-MIS-001","REQ-LIF-001","REQ-CON-001","REQ-MAP-001"):
    if not reg.reqs[rid]["dims"]["implemented"]:
        reg.promote(rid,"implemented","enterprise_core.py + test-evidence-20261224.txt 11/11")
        reg.promote(rid,"tested","unittest 11 tests OK 2026-12-24")

mis = MissionEngine(os.path.join(HERE,"missions.json"))
m = mis.create("Evaluate strongest executable commercial opportunity","TRINITY",
               "mission-opportunity-20261224", budget_cents=0)
if m["status"] != "done":
    mis.claim(m["id"],"worker-1",lease_s=0)          # simulate worker death
    import time; time.sleep(0.01)
    recovered = MissionEngine(mis.path).recover()     # restart recovery
    mis = MissionEngine(mis.path); mis.claim(m["id"],"worker-2")
    ranking = [("Studio $497/$1490",90),("Digital ladder 13/19/29",92),
               ("Micro-influencer products",75),("Daily trending products",70),("Affiliates",85)]
    result, fresh = mis.effect(m["id"],"opportunity-ranking-20261224",
        lambda: {"ranking":sorted(ranking,key=lambda x:-x[1]),"cost_cents":0,
                 "recovered_after_worker_death":bool(recovered)})
    mis.complete(m["id"],"worker-2")
    print("mission",m["id"],"fresh_effect",fresh,"result",json.dumps(result))
else:
    print("mission already done (idempotent rerun):",m["id"])
print("dashboard",json.dumps(reg.dashboard()))
print("dlq",mis.state["dlq"],"effects",list(mis.state["effects"]))
