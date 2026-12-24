"""Trinity enterprise core — executable local implementation.
Registry + mission engine (leases/idempotency/recovery) + lifecycle
exactly-once grants + suppression + finance ledger + dashboard calc.
No network, no secrets, no outbound. Persistence = JSON files.
"""
import hashlib, hmac, json, math, os, re, time, uuid
from collections import Counter
from dataclasses import dataclass, field, asdict

DIMENSIONS = ["requested","specified","implemented","connected","tested",
              "deployed","verified","autonomous","commercially_proven"]
MAP_CANONICAL = "AI Automation Map"  # REG-001: never redefine MAP

class GateError(Exception): pass

def _load(path, default):
    if os.path.exists(path):
        with open(path) as f: return json.load(f)
    return default

def _save(path, data):
    tmp = path + ".tmp"
    with open(tmp, "w") as f: json.dump(data, f, indent=1, sort_keys=True)
    os.replace(tmp, path)  # atomic

class Registry:
    """Canonical requirements registry. Status promotion requires evidence."""
    def __init__(self, path):
        self.path = path
        self.reqs = _load(path, {})
    def add(self, rid, title, business, priority="P1", parent=None, deps=None):
        if rid in self.reqs: raise GateError(f"duplicate requirement {rid}")
        self.reqs[rid] = {"id":rid,"title":title,"business":business,
            "priority":priority,"parent":parent,"deps":deps or [],
            "dims":{d:False for d in DIMENSIONS},"evidence":[],"disposition":"IMPLEMENT"}
        self.reqs[rid]["dims"]["requested"] = True
        _save(self.path, self.reqs); return self.reqs[rid]
    def promote(self, rid, dim, evidence):
        if dim not in DIMENSIONS: raise GateError(f"bad dimension {dim}")
        if not evidence: raise GateError("promotion requires evidence")  # REG-013 stale/empty evidence
        r = self.reqs[rid]
        for dep in r["deps"]:
            if not self.reqs[dep]["dims"].get(dim) and dim in ("connected","deployed","autonomous"):
                raise GateError(f"first broken dependency: {dep} not {dim}")
        r["dims"][dim] = True
        r["evidence"].append({"dim":dim,"evidence":evidence,"ts":int(time.time())})
        _save(self.path, self.reqs); return r
    def dashboard(self):
        # REG-002: computed from data, never hand-entered
        total = len(self.reqs)
        return {"total":total,
                **{d:sum(1 for r in self.reqs.values() if r["dims"][d]) for d in DIMENSIONS}}

class MissionEngine:
    """Persistent missions: lease, heartbeat, idempotent effects, recovery, DLQ."""
    def __init__(self, path):
        self.path = path
        self.state = _load(path, {"missions":{},"effects":{},"dlq":[]})
    def _persist(self): _save(self.path, self.state)
    def create(self, title, business, idempotency_key, budget_cents=0):
        for m in self.state["missions"].values():
            if m["idempotency_key"] == idempotency_key:
                return m  # REG-007 duplicate execution prevented
        m = {"id":str(uuid.uuid4()),"title":title,"business":business,
             "idempotency_key":idempotency_key,"status":"queued",
             "lease_owner":None,"lease_expires":0,"attempts":0,
             "budget_cents":budget_cents,"spent_cents":0,"evidence":[],"fence_epoch":0}
        self.state["missions"][m["id"]] = m; self._persist(); return m
    def claim(self, mid, worker, lease_s=60):
        m = self.state["missions"][mid]; now = time.time()
        if m["status"] == "running" and m["lease_expires"] > now and m["lease_owner"] != worker:
            raise GateError("already claimed by healthy worker")
        if m["status"] in ("done","cancelled"): raise GateError(f"mission {m['status']}")
        m.update(status="running", lease_owner=worker, lease_expires=now+lease_s)
        m["attempts"] += 1
        m["fence_epoch"] = m.get("fence_epoch", 0) + 1  # lease fencing: every claim/renewal fences prior holders
        m["fence_token"] = m["fence_epoch"]
        self._persist(); return m
    def _check_fence(self, m, worker=None, fence=None):
        if worker is not None and m.get("lease_owner") != worker:
            raise GateError("not lease owner (fenced)")
        if fence is not None and fence != m.get("fence_epoch", 0):
            raise GateError("stale fence token — worker fenced out")
        if fence is not None and m.get("lease_expires", 0) <= time.time():
            raise GateError("lease expired — worker fenced out")
    def effect(self, mid, effect_key, fn, worker=None, fence=None):
        """Run side-effect exactly once. Durable intent is persisted BEFORE fn;
        a crash after intent leaves a pending record that must be reconciled,
        never blindly re-run (outcome unknown)."""
        if effect_key in self.state["effects"]:
            return self.state["effects"][effect_key], False
        intents = self.state.setdefault("effect_intents", {})
        prior = intents.get(effect_key)
        if prior and prior.get("status") == "pending":
            raise GateError("effect outcome unknown — reconciliation required, refusing blind re-run")
        m = self.state["missions"][mid]
        self._check_fence(m, worker, fence)
        intents[effect_key] = {"mission": mid, "status": "pending", "ts": int(time.time()),
                               "fence_epoch": m.get("fence_epoch", 0)}
        self._persist()  # intent durable before side effect
        try:
            result = fn()
        except Exception:
            intents[effect_key]["status"] = "failed"; self._persist(); raise
        self.state["effects"][effect_key] = result
        intents[effect_key].update(status="committed", result=result)
        if effect_key not in m["evidence"]: m["evidence"].append(effect_key)
        self._persist(); return result, True
    def reconcile_effects(self):
        """List pending (unknown-outcome) effects needing reconciliation."""
        return [{"key": k, **v} for k, v in self.state.get("effect_intents", {}).items()
                if v.get("status") == "pending"]
    def resolve_effect(self, effect_key, result=None, verified_not_applied=False):
        """Resolve a pending intent only with verified evidence: either the
        verified result, or proof it never applied (then a retry may run)."""
        intents = self.state.setdefault("effect_intents", {})
        rec = intents.get(effect_key)
        if not rec or rec.get("status") != "pending":
            raise GateError("no pending effect to reconcile")
        if verified_not_applied and result is not None:
            raise GateError("ambiguous resolution")
        if verified_not_applied:
            rec["status"] = "verified_not_applied"; self._persist()
            return {"key": effect_key, "resolution": "verified_not_applied"}
        if result is None:
            raise GateError("resolution requires verified result or verified_not_applied")
        self.state["effects"][effect_key] = result
        rec.update(status="committed", result=result, reconciled=True)
        m = self.state["missions"].get(rec["mission"])
        if m and effect_key not in m["evidence"]: m["evidence"].append(effect_key)
        self._persist(); return {"key": effect_key, "resolution": "committed", "result": result}
    def spend(self, mid, cents, worker=None, fence=None):
        m = self.state["missions"][mid]; self._check_fence(m, worker, fence)
        if m["spent_cents"] + cents > m["budget_cents"]:
            raise GateError("budget exceeded — fail closed")  # REG-011
        m["spent_cents"] += cents; self._persist()
    def complete(self, mid, worker, fence=None):
        m = self.state["missions"][mid]; self._check_fence(m, worker, fence)
        m.update(status="done", lease_owner=None); self._persist(); return m
    def fail(self, mid, worker, max_attempts=3, fence=None):
        m = self.state["missions"][mid]
        if fence is not None: self._check_fence(m, worker, fence)
        if m["attempts"] >= max_attempts:
            m["status"] = "dead"; self.state["dlq"].append(mid)
        else:
            m["status"] = "queued"; m["lease_owner"] = None; m["lease_expires"] = 0
        self._persist(); return m
    def recover(self):
        """After restart: expired leases return to queue. REG-008."""
        now = time.time(); recovered = []
        for m in self.state["missions"].values():
            if m["status"] == "running" and m["lease_expires"] <= now:
                m.update(status="queued", lease_owner=None); m["fence_epoch"]=m.get("fence_epoch",0)+1; recovered.append(m["id"])
        self._persist(); return recovered

class Lifecycle:
    """MAP→consent→checkout→webhook→grant→delivery→refund, exactly-once."""
    PRODUCTS = {"TO_START":1300,"POWER_PACK":1900,"ACTION_LAB":2900}  # cents, canonical
    def __init__(self, path):
        self.path = path
        self.s = _load(path, {"consents":{},"suppressed":[],"orders":{},
                              "events":{},"grants":{},"ledger":[]})
    def _p(self): _save(self.path, self.s)
    def consent(self, contact, business, language):
        # REG-010 isolation: consent is per business+language
        self.s["consents"][f"{business}:{language}:{contact}"] = True; self._p()
    def suppress(self, contact):
        if contact not in self.s["suppressed"]: self.s["suppressed"].append(contact)
        self._p()
    def can_contact(self, contact, business, language):
        return (contact not in self.s["suppressed"]
                and self.s["consents"].get(f"{business}:{language}:{contact}", False))
    def webhook(self, event_id, event_type, contact, product, amount_cents, signature_valid=True):
        if not signature_valid: raise GateError("invalid signature rejected")
        if event_id in self.s["events"]:
            return {"duplicate":True,"granted":False}  # REG-007
        if product not in self.PRODUCTS: raise GateError("unknown product")
        if amount_cents != self.PRODUCTS[product]:
            raise GateError("amount mismatch — REG-003 promise/price alignment")
        self.s["events"][event_id] = event_type
        granted = False
        if event_type == "checkout.session.completed":
            key = f"{contact}:{product}"
            if key not in self.s["grants"]:
                self.s["grants"][key] = True; granted = True
                # REG-012: test vs real revenue kept distinct by caller flag in ledger kind
                self.s["ledger"].append({"kind":"sale","product":product,"cents":amount_cents})
        elif event_type == "charge.refunded":
            self.s["grants"].pop(f"{contact}:{product}", None)
            self.s["ledger"].append({"kind":"refund","product":product,"cents":-amount_cents})
        self._p(); return {"duplicate":False,"granted":granted}
    def revenue_cents(self):
        return sum(e["cents"] for e in self.s["ledger"])

def promise_check(promised, delivered):
    """REG-003/005: every promised item must be delivered; no internal leaks."""
    missing = [p for p in promised if p not in delivered]
    leaks = [d for d in delivered if any(x in d.lower() for x in ("internal","sentinel","nexus","api_key","secret"))]
    return {"ok": not missing and not leaks, "missing":missing, "leaks":leaks}

def commands_differentiated(commands):
    """REG-004: reject templated command sets (the V3 9x12 failure)."""
    if not commands: return {"ok":False,"reason":"empty"}
    hashes = {hashlib.sha256(c.strip().lower().encode()).hexdigest() for c in commands}
    # template detection: same first-6-words skeleton repeated
    skeletons = {}
    for c in commands:
        sk = " ".join(re.sub(r"\d+","#",w) for w in c.strip().lower().split()[:6])
        skeletons[sk] = skeletons.get(sk,0)+1
    max_repeat = max(skeletons.values())
    return {"ok": len(hashes)==len(commands) and max_repeat <= max(2, len(commands)//10),
            "unique":len(hashes),"total":len(commands),"max_skeleton_repeat":max_repeat}

# ---- Stage 3 correction additions ----
import hashlib as _hl

# REG-009 specialist routing: explicit route or explicit failure, never silent guess
SKILL_ROUTES = {
 "product authoring": "offers+offer_positioning_copy+product-marketing+copywriting",
 "creative": "wow_creative_gate", "acquisition": "client_acquisition_intelligence",
 "selling": "consent_first_selling_automation", "pricing": "pricing",
 "verification": "llm_as_judge", "orchestration": "multi_agent_orchestration",
}
def route_specialist(task):
    t = task.lower()
    for k, v in SKILL_ROUTES.items():
        if k in t: return {"ok": True, "skill": v}
    return {"ok": False, "skill": None, "reason": "no specialist route — escalate, do not guess"}

class GoldenAssets:
    """REG-014: never replace a golden asset with an inferior one."""
    def __init__(self, path):
        self.path = path; self.assets = _load(path, {})
    def register(self, name, content_bytes, score):
        h = _hl.sha256(content_bytes).hexdigest()
        cur = self.assets.get(name)
        if cur and score < cur["score"]:
            raise GateError(f"inferior replacement rejected: {score} < golden {cur['score']}")
        self.assets[name] = {"sha256": h, "score": score, "ts": int(time.time())}
        _save(self.path, self.assets); return self.assets[name]
    def verify(self, name, content_bytes):
        cur = self.assets.get(name)
        return bool(cur) and cur["sha256"] == _hl.sha256(content_bytes).hexdigest()

# Lifecycle extensions (REG-006 verified delivery, REG-012 revenue classification)
_orig_webhook = Lifecycle.webhook
def _webhook2(self, event_id, event_type, contact, product, amount_cents,
              signature_valid=True, test_mode=False):
    before = len(self.s["ledger"])
    r = _orig_webhook(self, event_id, event_type, contact, product, amount_cents, signature_valid)
    if test_mode:
        for e in self.s["ledger"][before:]:
            e["kind"] = e["kind"] + "_test"  # REG-012: test never counts as revenue
        self._p()
    return r
Lifecycle.webhook = _webhook2
def _revenue_real(self):
    return sum(e["cents"] for e in self.s["ledger"] if not e["kind"].endswith("_test"))
Lifecycle.revenue_real_cents = _revenue_real
def _deliver(self, contact, product, attachment_present=True):
    """REG-006: delivery only after verified grant + attachment; exactly once."""
    if f"{contact}:{product}" not in self.s["grants"]:
        raise GateError("no verified entitlement — delivery blocked")
    if not attachment_present:
        raise GateError("attachment missing — delivery blocked, order retained")
    self.s.setdefault("deliveries", {})
    key = f"{contact}:{product}"
    if key in self.s["deliveries"]:
        return {"duplicate": True, "delivered": False}
    self.s["deliveries"][key] = int(time.time()); self._p()
    return {"duplicate": False, "delivered": True}
Lifecycle.deliver = _deliver

# Registry stale-evidence invalidation (REG-013)
def _invalidate(self, rid, reason):
    r = self.reqs[rid]
    for d in ("tested", "verified", "autonomous", "commercially_proven"):
        r["dims"][d] = False
    r["evidence"].append({"dim": "invalidated", "evidence": reason, "ts": int(time.time())})
    _save(self.path, self.reqs); return r
Registry.invalidate = _invalidate

# Mission heartbeat/checkpoint/cancel
def _heartbeat(self, mid, worker, lease_s=60, fence=None):
    m = self.state["missions"][mid]; self._check_fence(m, worker, fence)
    m["lease_expires"] = time.time() + lease_s; self._persist(); return m
def _checkpoint(self, mid, worker, note, fence=None):
    m = self.state["missions"][mid]; self._check_fence(m, worker, fence)
    m.setdefault("checkpoints", []).append({"note": note, "ts": int(time.time())})
    self._persist(); return m
def _cancel(self, mid):
    m = self.state["missions"][mid]
    if m["status"] == "done": raise GateError("cannot cancel done mission")
    m.update(status="cancelled", lease_owner=None); m["fence_epoch"]=m.get("fence_epoch",0)+1; self._persist(); return m
MissionEngine.heartbeat = _heartbeat
MissionEngine.checkpoint = _checkpoint
MissionEngine.cancel = _cancel

class ScopedAuth:
    """Scoped, expiring, revocable principals. Only token hashes are stored;
    comparison is constant-time. Scope + optional business allowlist enforced."""
    def __init__(self, principals=None):
        # principals: {token: {"principal":str,"scopes":[...],"businesses":[...]|None,"expires":epoch|None}}
        self._by_hash = {}
        for token, spec in (principals or {}).items():
            self._by_hash[hashlib.sha256(token.encode()).hexdigest()] = dict(spec)
    def add(self, token, principal, scopes, businesses=None, expires=None):
        self._by_hash[hashlib.sha256(token.encode()).hexdigest()] = {
            "principal": principal, "scopes": list(scopes),
            "businesses": businesses, "expires": expires}
    def revoke(self, token):
        self._by_hash.pop(hashlib.sha256(token.encode()).hexdigest(), None)
    def verify(self, token, scope, business=None):
        if not token: raise GateError("unauthorized — rejected")
        h = hashlib.sha256(token.encode()).hexdigest()
        spec = None
        for stored, v in self._by_hash.items():
            if hmac.compare_digest(stored, h): spec = v
        if spec is None: raise GateError("unauthorized — rejected")
        if spec.get("expires") and spec["expires"] <= time.time():
            raise GateError("credential expired — rejected")
        if scope not in spec.get("scopes", []) and "*" not in spec.get("scopes", []):
            raise GateError(f"scope denied: {scope} not granted to {spec.get('principal')}")
        biz = spec.get("businesses")
        if business is not None and biz is not None and business not in biz:
            raise GateError(f"business scope denied: {business}")
        return spec["principal"]

ALL_SCOPES = ["read", "mission:create", "mission:resume", "approval:request", "approval:approve"]

class Bridge:
    """Local authenticated MUSE<->TRIAPP<->JARVIS interface (test environment).
    Scoped auth; approvals bind to exact action hash, expire, and are single-use.
    Approvals optionally persist across process restart. No network."""
    def __init__(self, registry, missions, lifecycle, token=None, principals=None, approval_path=None):
        self.reg, self.mis, self.lc = registry, missions, lifecycle
        self.auth = ScopedAuth(principals)
        if token:  # legacy single-token = full-scope principal (existing tests)
            self.auth.add(token, "legacy-owner", ALL_SCOPES)
        self.approval_path = approval_path
        self.approvals = _load(approval_path, {}) if approval_path else {}
    def _save_approvals(self):
        if self.approval_path: _save(self.approval_path, self.approvals)
    def _auth(self, token, scope="read", business=None):
        return self.auth.verify(token, scope, business)
    def capabilities(self, token):
        self._auth(token, "read"); return {"dashboard": self.reg.dashboard(),
                                   "skills": sorted(SKILL_ROUTES.values())}
    def state(self, token):
        self._auth(token, "read")
        return {"missions": {k: v["status"] for k, v in self.mis.state["missions"].items()},
                "dlq": list(self.mis.state["dlq"]),
                "pending_effects": self.mis.reconcile_effects(),
                "revenue_real_cents": self.lc.revenue_real_cents()}
    def create_mission(self, token, title, business, key, budget_cents=0):
        self._auth(token, "mission:create", business)
        return self.mis.create(title, business, key, budget_cents)
    def resume(self, token):
        self._auth(token, "mission:resume"); return self.mis.recover()
    def request_approval(self, token, action, ttl_s=900):
        principal = self._auth(token, "approval:request", action.get("business"))
        nonce = uuid.uuid4().hex
        expires = int(time.time()) + ttl_s
        payload = {"action": action, "nonce": nonce, "expires": expires}
        h = _hl.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()
        self.approvals[h] = {"action": action, "nonce": nonce, "expires": expires,
                             "approved": False, "used": False, "requested_by": principal}
        self._save_approvals(); return h
    def approve(self, token, action_hash, presented_action):
        principal = self._auth(token, "approval:approve", presented_action.get("business"))
        rec = self.approvals.get(action_hash)
        if not rec: raise GateError("unknown approval — rejected")
        if rec.get("used"): raise GateError("approval already used — single-use, replay rejected")
        if rec["expires"] <= time.time(): raise GateError("approval expired — rejected")
        payload = {"action": presented_action, "nonce": rec["nonce"], "expires": rec["expires"]}
        h = _hl.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()
        if not hmac.compare_digest(h, action_hash):
            raise GateError("approval does not bind to exact action — rejected")
        rec.update(approved=True, used=True, approved_by=principal, used_ts=int(time.time()))
        self._save_approvals(); return True

# ---- Enterprise hardening additions (2026-12-24) ----

# Golden hashes QA (REG-014 extended)
def _golden_qa(self, artifacts):
    """artifacts: {name: bytes}. Report ok/missing/tampered/extra vs golden hashes."""
    report = {"ok": [], "missing": [], "tampered": [], "extra": []}
    for name, rec in self.assets.items():
        if name not in artifacts: report["missing"].append(name)
        elif _hl.sha256(artifacts[name]).hexdigest() == rec["sha256"]: report["ok"].append(name)
        else: report["tampered"].append(name)
    report["extra"] = [n for n in artifacts if n not in self.assets]
    report["passed"] = not report["missing"] and not report["tampered"]
    return report
def _golden_manifest(self):
    return {n: {"sha256": r["sha256"], "score": r["score"]} for n, r in sorted(self.assets.items())}
GoldenAssets.qa = _golden_qa
GoldenAssets.manifest = _golden_manifest
_orig_golden_register = GoldenAssets.register
def _golden_register_strict(self, name, content_bytes, score, evidence=None, require_evidence=False):
    cur = self.assets.get(name)
    if cur and score == cur["score"] and _hl.sha256(content_bytes).hexdigest() != cur["sha256"]:
        raise GateError("equal-score different-bytes replacement rejected — golden preserved")
    if cur and score > cur["score"] and require_evidence and not evidence:
        raise GateError("golden replacement requires QA evidence")
    return _orig_golden_register(self, name, content_bytes, score)
GoldenAssets.register = _golden_register_strict

# Specialist routing execution (REG-009 extended): routed skill actually runs,
# unrouted/ambiguous/missing-executor fails closed, wrong executor never runs.
_ROUTE_KEYWORDS = {
 "offers+offer_positioning_copy+product-marketing+copywriting":
   ["product authoring", "offer", "landing copy", "sales copy", "positioning"],
 "wow_creative_gate": ["creative", "hero image", "reel concept", "visual"],
 "client_acquisition_intelligence": ["acquisition", "lead scoring", "prospect segment"],
 "consent_first_selling_automation": ["selling", "dm sequence", "outreach sequence", "nurture"],
 "pricing": ["pricing", "price test", "willingness to pay"],
 "llm_as_judge": ["verification", "qa score", "red team", "evaluate output"],
 "multi_agent_orchestration": ["orchestration", "agent workflow", "delegation plan"],
}
def route_specialist_scored(task):
    t = task.lower(); scores = {}
    for skill, kws in _ROUTE_KEYWORDS.items():
        hits = [k for k in kws if k in t]
        if hits: scores[skill] = len(hits)
    if not scores:
        return {"ok": False, "skill": None, "reason": "no specialist route — escalate, do not guess"}
    top = max(scores.values()); winners = [s for s, v in scores.items() if v == top]
    if len(winners) > 1:
        return {"ok": False, "skill": None, "reason": f"ambiguous route {sorted(winners)} — escalate"}
    return {"ok": True, "skill": winners[0], "confidence_hits": top, "scores": scores}
def execute_specialist(task, executors, payload=None):
    """executors: {skill: callable(payload)->result}. Only the routed executor runs."""
    route = route_specialist_scored(task)
    if not route["ok"]:
        raise GateError(route["reason"])
    fn = executors.get(route["skill"])
    if fn is None:
        raise GateError(f"routed skill {route['skill']} has no executor — fail closed")
    result = fn(payload)
    return {"skill": route["skill"], "result": result, "executed": True}

# Semantic template detector (REG-004 extended): catches paraphrased templates
# via slot-masked token cosine + bigram Jaccard, not just identical skeletons.
_STOP = set("the a an and or to of for your you with on in is are be this that it as at by from".split())
_SYN = {"write":"create","draft":"create","compose":"create","generate":"create","make":"create",
        "post":"content","caption":"content","article":"content","email":"message","dm":"message",
        "about":"topic","regarding":"topic","business":"company","brand":"company","today":"now",
        "quickly":"now","fast":"now","great":"good","amazing":"good","best":"good"}
def _semantic_tokens(text):
    toks = re.findall(r"[a-z]+", text.lower())
    return [_SYN.get(t, t) for t in toks if t not in _STOP]
def _cosine(a, b):
    ca, cb = Counter(a), Counter(b)
    if not ca or not cb: return 0.0
    dot = sum(ca[t] * cb.get(t, 0) for t in ca)
    return dot / (math.sqrt(sum(v*v for v in ca.values())) * math.sqrt(sum(v*v for v in cb.values())))
def commands_semantic_differentiated(commands, threshold=0.72):
    if len(commands) < 2:
        return {"ok": bool(commands), "pairs": 0, "max_similarity": 0.0, "mean_similarity": 0.0}
    toks = [_semantic_tokens(c) for c in commands]
    sims = []
    for i in range(len(toks)):
        for j in range(i + 1, len(toks)):
            cos = _cosine(toks[i], toks[j])
            bi = set(zip(toks[i], toks[i][1:])); bj = set(zip(toks[j], toks[j][1:]))
            jac = len(bi & bj) / len(bi | bj) if (bi | bj) else 0.0
            sims.append(max(cos, jac))
    mean = sum(sims) / len(sims); mx = max(sims)
    # Templated sets: high mean similarity across the whole set.
    return {"ok": mean < threshold, "pairs": len(sims),
            "max_similarity": round(mx, 3), "mean_similarity": round(mean, 3),
            "threshold": threshold}

class SyntheticLedger:
    """Double-entry ledger with hash chain. Synthetic/test entries are flagged
    and never counted as real revenue (REG-012). Idempotent by entry key."""
    def __init__(self, path):
        self.path = path
        self.s = _load(path, {"entries": [], "keys": {}})
    def _p(self): _save(self.path, self.s)
    def post(self, entry_key, lines, synthetic=True, memo=""):
        """lines: [(account, debit_cents, credit_cents), ...] must balance."""
        if entry_key in self.s["keys"]:
            return {"duplicate": True, "entry": self.s["entries"][self.s["keys"][entry_key]]}
        debits = sum(l[1] for l in lines); credits = sum(l[2] for l in lines)
        if debits != credits or debits <= 0:
            raise GateError(f"unbalanced ledger entry: debits {debits} != credits {credits}")
        if any(l[1] < 0 or l[2] < 0 for l in lines):
            raise GateError("negative ledger line rejected")
        prev = self.s["entries"][-1]["hash"] if self.s["entries"] else "GENESIS"
        body = {"key": entry_key, "lines": [list(l) for l in lines],
                "synthetic": bool(synthetic), "memo": memo, "ts": int(time.time()), "prev": prev}
        body["hash"] = _hl.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()
        self.s["keys"][entry_key] = len(self.s["entries"])
        self.s["entries"].append(body); self._p()
        return {"duplicate": False, "entry": body}
    def balances(self, include_synthetic=False):
        bal = {}
        for e in self.s["entries"]:
            if e["synthetic"] and not include_synthetic: continue
            for account, d, c in e["lines"]:
                bal[account] = bal.get(account, 0) + d - c
        return bal
    def verify_chain(self):
        prev = "GENESIS"
        for e in self.s["entries"]:
            if e["prev"] != prev: return {"ok": False, "broken_at": e["key"]}
            body = {k: e[k] for k in ("key", "lines", "synthetic", "memo", "ts", "prev")}
            if _hl.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest() != e["hash"]:
                return {"ok": False, "broken_at": e["key"]}
            prev = e["hash"]
        return {"ok": True, "entries": len(self.s["entries"])}
    def reconcile(self, expected_real_balances):
        """Compare real (non-synthetic) balances to expected; report variances."""
        actual = self.balances(include_synthetic=False)
        accounts = set(actual) | set(expected_real_balances)
        variances = {a: actual.get(a, 0) - expected_real_balances.get(a, 0)
                     for a in accounts if actual.get(a, 0) != expected_real_balances.get(a, 0)}
        return {"ok": not variances and self.verify_chain()["ok"],
                "actual_real": actual, "variances": variances,
                "synthetic_entries": sum(1 for e in self.s["entries"] if e["synthetic"])}
