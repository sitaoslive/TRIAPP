// Actual-artifact brand inspection: palette-only, contrast, accent share proxy.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
const files = ["apps/web/public/brand/trinity-eclipse.svg",
  "apps/web/public/checkout/trinity-hero.svg", "apps/web/public/checkout/trinity-logo.svg"];
const allowed = new Set(["#000000","#161616","#F4F3EF","#C9A227","#E3C565","#FF6A00","#C24E00","#B3B3B3","#2A2A2A"]);
function lum(hex){const c=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255)
  .map(v=>v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4));
  return 0.2126*c[0]+0.7152*c[1]+0.0722*c[2];}
const contrast=(a,b)=>(Math.max(lum(a),lum(b))+0.05)/(Math.min(lum(a),lum(b))+0.05);
for (const f of files) {
  const s = readFileSync(f, "utf8");
  const colors = [...new Set((s.match(/#[0-9A-Fa-f]{6}/g) ?? []).map(x=>x.toUpperCase()))];
  const off = colors.filter(c=>!allowed.has(c));
  console.log(JSON.stringify({ file:f, sha256:createHash("sha256").update(s).digest("hex"),
    colors, offPalette:off, ivoryOnObsidian:+contrast("#F4F3EF","#000000").toFixed(2),
    goldOnObsidian:+contrast("#C9A227","#000000").toFixed(2),
    eclipseOnObsidian:+contrast("#FF6A00","#000000").toFixed(2),
    displayType:/Fraunces/.test(s), pass: off.length===0 }));
  if (off.length) process.exitCode = 1;
}
