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

if (!content.includes("healthCheckPath: /health/ready")) {
  violations.push("trinity-api must define healthCheckPath: /health/ready");
}

for (const key of ["INTERNAL_WORKER_SECRET", "TRINITY_OWNER_PASSWORD_HASH", "TRINITY_CORS_ALLOWED_ORIGINS"]) {
  if (!content.includes(`key: ${key}`)) violations.push(`render.yaml missing required env key: ${key}`);
}
if (!content.includes("sync: false")) {
  violations.push("Sensitive environment variables must use sync: false");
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
