import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const blueprintPath = resolve(root, "render.yaml");
const content = readFileSync(blueprintPath, "utf8");

const violations = [];

const requiredServices = [
  "name: trinity-api",
  "name: trinity-web",
  "name: trinity-nexus-worker",
  "name: trinity-scheduler-dispatcher",
];

for (const svc of requiredServices) {
  if (!content.includes(svc)) {
    violations.push(`Missing required Render service in render.yaml: ${svc}`);
  }
}

if (!content.includes("healthCheckPath: /health/live")) {
  violations.push("trinity-api must define healthCheckPath: /health/live");
}

const groupSection = content.split(/^services:\s*$/m)[0] ?? "";
if (/^\s*sync:\s*false\s*$/m.test(groupSection)) {
  violations.push("Render ignores sync: false in envVarGroups; define secrets on services");
}
const serviceBlocks = (content.split(/^services:\s*$/m)[1] ?? "").split(/^  - type: /m);
for (const service of requiredServices) {
  const name = service.slice("name: ".length);
  const block = serviceBlocks.find(part => part.includes(service + "\n")) ?? "";
  if (!/^    autoDeployTrigger: "off"$/m.test(block) || /^    autoDeploy:/m.test(block)) {
    violations.push(name + " must explicitly disable automatic deploys");
  }
}
const requiredSecrets = {
  "trinity-api": ["DATABASE_URL", "TRINITY_AUTH_TOKEN_SECRET", "INTERNAL_WORKER_SECRET", "OMNIROUTE_API_KEY", "NEOKENS_API_KEY", "APIFY_API_TOKEN", "ELEVENLABS_API_KEY", "ELEVENLABS_VOICE_ID", "RENDER_API_KEY", "RENDER_WORKFLOW_SERVICE_ID"],
  "trinity-nexus-worker": ["DATABASE_URL"],
  "trinity-scheduler-dispatcher": ["DATABASE_URL", "TRINITY_AUTH_TOKEN_SECRET"],
};
for (const [service, keys] of Object.entries(requiredSecrets)) {
  const block = serviceBlocks.find((part) => part.includes("name: " + service + "\n")) ?? "";
  for (const key of keys) {
    if (!new RegExp("^      - key: " + key + "\\n        sync: false$", "m").test(block)) {
      violations.push(service + " must prompt for " + key + " at service scope");
    }
  }
}
const webBlock = serviceBlocks.find((part) => part.includes("name: trinity-web\n")) ?? "";
if (/^      - key: (?:.*(?:SECRET|TOKEN|API_KEY)|DATABASE_URL)\s*$/m.test(webBlock)) {
  violations.push("Do not expose server credentials to the web service");
}

if (/n8n/i.test(content)) {
  const lines = content.split(/\r?\n/).filter((l) => !l.trim().startsWith("#") && /n8n/i.test(l));
  if (lines.length > 0) {
    violations.push(`render.yaml must not contain n8n runtime configuration: ${lines.join("; ")}`);
  }
}

if (/(sk-[a-zA-Z0-9]{16,}|ghp_[a-zA-Z0-9]{20,}|eyJhbGciOiJIUzI1NiIs)/i.test(content)) {
  violations.push("Hardcoded secret pattern detected in render.yaml");
}

if (violations.length > 0) {
  console.error(JSON.stringify({ status: "failed", violations }, null, 2));
  process.exit(1);
}

console.log(
  JSON.stringify({
    status: "ok",
    blueprint: "render.yaml",
    servicesVerified: requiredServices.length,
    zeroN8nDependencies: true,
    secretHygienePassed: true,
  }),
);
