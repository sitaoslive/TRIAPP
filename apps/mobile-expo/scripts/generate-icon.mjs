// TRIAPP carries no binary assets in git (snapshot pushes are UTF-8 only), so
// the app icon is stored as base64 text and materialised before prebuild/export.
// Source: android-app-blueprint expo/assets/icon.png at d9705f2 (owner's repo).
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const b64 = readFileSync(join(root, "assets/icon.base64.txt"), "utf8").replace(/\s+/g, "");
writeFileSync(join(root, "assets/icon.png"), Buffer.from(b64, "base64"));
console.log("assets/icon.png written");
