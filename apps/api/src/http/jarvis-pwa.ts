/**
 * Jarvis installable PWA — the front app Dani installs from a link
 * (Samsung Chrome "Install app" / Add to Home screen), not an APK.
 *
 * Served same-origin by the API server at /jarvis so the HttpOnly
 * tri_session cookie (SameSite=Strict, 8h owner session) works with
 * zero CORS and no token ever stored in JS. Enhance-only: reuses
 * /v1/auth/*, /v1/workspaces, /v1/jarvis/*, /v1/commerce/pnl,
 * /v1/approvals and /health/ready. No new orchestrator, no secrets.
 *
 * Design V7 cinematic (Dani-requested 2026-12-25) beyond V6, on the
 * V5 paper-first base: funnel tokens obsidian black / ivory paper /
 * orange #FF6A00 as hook only (<=5% — eclipse core, route-thread
 * node, dock dot, rules). Ambient eclipse hero with corona, film
 * grain, pointer tilt and sequenced route nodes; layered-depth
 * cards with staggered reveal; glass floating dock; editorial
 * typography; Samsung safe-area insets on every edge; side rail on
 * desktop. Motion is transform/opacity only, pauses when the tab
 * is hidden, and fully disables under prefers-reduced-motion.
 * Service worker caches the shell only — never API/auth responses;
 * offline shows the shell with live data honestly unavailable.
 * Samsung verdict on V7 is Dani's to give; nothing here claims wow.
 */

export const JARVIS_PWA_VERSION = "7.1.1";

export const JARVIS_MANIFEST = {
  name: "Trinity — Jarvis",
  short_name: "Trinity",
  description:
    "Dani's cinematic front app: Today, Money, Approvals and Talk to Muse, wired to TRIAPP staging.",
  id: "/jarvis/",
  start_url: "/jarvis/",
  scope: "/jarvis/",
  display: "standalone",
  orientation: "portrait-primary",
  background_color: "#0A0A0A",
  theme_color: "#0A0A0A",
  lang: "en",
  categories: ["productivity", "business"],
  icons: [
    { src: "/jarvis/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
    { src: "/jarvis/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    { src: "/jarvis/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    { src: "/jarvis/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
  ],
  shortcuts: [
    { name: "Money", url: "/jarvis/#money" },
    { name: "Approvals", url: "/jarvis/#approvals" },
    { name: "Talk to Muse", url: "/jarvis/#talk" },
    { name: "Show me", url: "/jarvis/#show" },
  ],
} as const;

export const JARVIS_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#0A0A0A"/><circle cx="256" cy="256" r="174" fill="none" stroke="#F5EFE3" stroke-width="18"/><polyline points="82,369 195,297 256,256 338,215 430,154" fill="none" stroke="#F5EFE3" stroke-width="8"/><circle cx="256" cy="256" r="66" fill="#FF6A00"/></svg>`;

const ICON_192_B64 =
  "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" +
  "v/ZG5mHbok0AAAAAAElFTkSuQmCC";
const ICON_512_B64 =
  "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" +
  "rkJggg==";

export function jarvisIconPng(size: 192 | 512): Buffer {
  return Buffer.from(size === 192 ? ICON_192_B64 : ICON_512_B64, "base64");
}

export const JARVIS_SERVICE_WORKER = `
const CACHE = "trinity-jarvis-shell-v${JARVIS_PWA_VERSION}";
const SHELL = ["/jarvis/", "/jarvis/manifest.webmanifest", "/jarvis/icon-192.png", "/jarvis/icon-512.png", "/jarvis/icon.svg"];
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("push", (event) => {
  let data = { title: "Trinity", body: "Something needs your tap." };
  try { data = Object.assign(data, event.data ? event.data.json() : {}); } catch (e) { /* plain push */ }
  event.waitUntil(self.registration.showNotification(data.title, {
    body: data.body, icon: "/jarvis/icon-192.png", badge: "/jarvis/icon-192.png",
    data: { url: data.url || "/jarvis/" }
  }));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/jarvis/";
  event.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) { if ("focus" in c) { c.navigate(url); return c.focus(); } }
    return clients.openWindow(url);
  }));
});
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  // Never cache API, auth or health: live truth only, fail visibly offline.
  if (url.pathname.startsWith("/v1/") || url.pathname.startsWith("/health")) return;
  if (event.request.mode === "navigate" && url.pathname.startsWith("/jarvis")) {
    event.respondWith(fetch(event.request).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put("/jarvis/", copy));
      return res;
    }).catch(() => caches.match("/jarvis/")));
    return;
  }
  if (SHELL.includes(url.pathname)) {
    // Stale-while-revalidate: instant offline shell, fresh copy next open.
    event.respondWith(caches.match(event.request).then((hit) => {
      const refresh = fetch(event.request).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(event.request, copy));
        return res;
      }).catch(() => hit);
      return hit || refresh;
    }));
  }
});
`;

export const JARVIS_CSP =
  "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; " +
  "img-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; " +
  "base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

export const JARVIS_PWA_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0A0A0A">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="Trinity">
<meta name="robots" content="noindex, nofollow">
<title>Trinity — Jarvis</title>
<link rel="manifest" href="/jarvis/manifest.webmanifest">
<link rel="icon" href="/jarvis/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/jarvis/icon-192.png">
<style>
:root{--obsidian:#0A0A0A;--ivory:#F5EFE3;--orange:#FF6A00;--gold:#C9A227;--panel:#141311;--line:#2A2721;--muted:#A79E8D;--ok:#7FB069;--bad:#E4572E}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body{margin:0;background:var(--obsidian);color:var(--ivory);font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
body{min-height:100dvh;background:radial-gradient(900px 500px at 80% -10%,#1C1913 0,var(--obsidian) 60%)}
h1,h2{font-family:Georgia,"Times New Roman",serif;font-weight:500;letter-spacing:.01em}
a{color:var(--ivory)}
button{font:inherit;cursor:pointer}
.wrap{max-width:1080px;margin:0 auto;padding:20px 18px calc(112px + env(safe-area-inset-bottom))}
@media(min-width:900px){.wrap{padding:36px 32px 48px 128px}}
header.top{display:flex;align-items:center;gap:14px;padding-top:env(safe-area-inset-top)}
.eclipse{width:44px;height:44px;flex:none}
.brand{font-family:Georgia,serif;font-size:26px;line-height:1}
.brand small{display:block;font-family:ui-sans-serif,system-ui,sans-serif;font-size:11px;letter-spacing:.28em;text-transform:uppercase;color:var(--muted);margin-top:5px}
.hook{width:34px;height:3px;background:var(--orange);border-radius:2px;margin:14px 0 4px}
.pill{display:inline-flex;align-items:center;gap:7px;border:1px solid var(--line);border-radius:999px;padding:6px 12px;font-size:12px;color:var(--muted)}
.dot{width:8px;height:8px;border-radius:50%;background:var(--muted)}
.dot.ok{background:var(--ok)}.dot.bad{background:var(--bad)}
.card{background:linear-gradient(160deg,#171512,var(--panel));border:1px solid var(--line);border-radius:20px;padding:20px;margin:16px 0}
.card h2{margin:0 0 8px;font-size:22px}
.muted{color:var(--muted);font-size:14px;line-height:1.55}
.big{font-family:Georgia,serif;font-size:44px;line-height:1.05}
.grid{display:grid;gap:14px}
@media(min-width:760px){.grid{grid-template-columns:1fr 1fr}}
.row{display:flex;justify-content:space-between;gap:14px;padding:11px 0;border-bottom:1px solid var(--line);font-size:14px}
.row:last-child{border-bottom:0}
.row b{font-weight:600;text-align:right}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:52px;padding:12px 20px;border-radius:14px;border:1px solid var(--ivory);background:var(--ivory);color:var(--obsidian);font-weight:650;text-decoration:none}
.btn.ghost{background:transparent;color:var(--ivory);border-color:var(--line)}
.btn:active{transform:scale(.98)}
input,textarea{width:100%;min-height:54px;border-radius:14px;border:1px solid var(--line);background:#0F0E0C;color:var(--ivory);padding:14px 16px;font:inherit;margin:8px 0}
input:focus,textarea:focus{outline:2px solid var(--gold);outline-offset:1px}
label{font-size:12px;letter-spacing:.18em;text-transform:uppercase;color:var(--muted)}
.err{border:1px solid var(--bad);color:#FFB59D;border-radius:14px;padding:14px 16px;font-size:14px;line-height:1.5;margin:14px 0;word-break:break-word}
.okbox{border:1px solid var(--ok);color:#CDE7C5;border-radius:14px;padding:14px 16px;font-size:14px;margin:14px 0}
nav.tabs{position:fixed;left:0;right:0;bottom:0;z-index:20;display:grid;grid-template-columns:repeat(4,1fr);gap:4px;padding:8px 10px calc(10px + env(safe-area-inset-bottom));background:rgba(10,10,10,.92);backdrop-filter:blur(14px);border-top:1px solid var(--line)}
nav.tabs button{min-height:64px;border:0;border-radius:16px;background:transparent;color:var(--muted);font-size:12px;font-weight:650;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px}
nav.tabs button .ic{font-size:20px;line-height:1}
nav.tabs button[aria-selected="true"]{background:#1D1A15;color:var(--ivory);box-shadow:inset 0 0 0 1px var(--line)}
@media(min-width:900px){nav.tabs{left:0;right:auto;top:0;bottom:0;width:104px;grid-template-columns:1fr;align-content:center;border-top:0;border-right:1px solid var(--line);padding:20px 12px}}
.view{display:none}.view.on{display:block;animation:rise .35s ease}
@keyframes rise{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
.chat{display:flex;flex-direction:column;gap:10px;margin:14px 0}
.msg{max-width:88%;padding:13px 16px;border-radius:18px;font-size:15px;line-height:1.55;white-space:pre-wrap;word-break:break-word}
.msg.me{align-self:flex-end;background:var(--ivory);color:var(--obsidian);border-bottom-right-radius:6px}
.msg.tri{align-self:flex-start;background:#1D1A15;border:1px solid var(--line);border-bottom-left-radius:6px}
.composer{display:flex;gap:10px;align-items:flex-end}
.composer textarea{flex:1;min-height:54px;max-height:140px;resize:vertical;margin:0}
.hidden{display:none!important}
.gold{color:var(--gold)}
footer{color:var(--muted);font-size:12px;line-height:1.6;margin-top:26px}
nav.tabs{grid-template-columns:repeat(5,1fr)}
.chips{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0}
.chip{min-height:44px;padding:8px 14px;border-radius:999px;border:1px solid var(--line);background:#1D1A15;color:var(--ivory);font-size:13px}
.feed{display:grid;gap:14px}
@media(min-width:760px){.feed{grid-template-columns:1fr 1fr}}
.tag{display:inline-block;font-size:11px;letter-spacing:.14em;text-transform:uppercase;border:1px solid var(--line);border-radius:999px;padding:4px 10px;color:var(--gold)}
.tag.live{color:var(--ok)}.tag.blocked{color:#FFB59D}
.iconbtn{min-width:54px;min-height:54px;border-radius:14px;border:1px solid var(--line);background:#1D1A15;color:var(--ivory);font-size:20px}
.iconbtn[aria-pressed="true"]{border-color:var(--gold);color:var(--gold)}
:focus-visible{outline:2px solid var(--gold);outline-offset:2px}

/* ===== V5 paper-first wow ===== */
:root{--paper:#F5EFE3;--sheet:#FFFCF4;--ink:#141210;--line2:#E3D9C4;--muted2:#6E6455}
html,body{background:var(--paper);color:var(--ink)}
body{background:radial-gradient(1000px 520px at 85% -10%,#FFF8E8 0,var(--paper) 58%),repeating-linear-gradient(0deg,transparent,transparent 31px,rgba(20,18,16,.025) 32px)}
h1{font-size:clamp(38px,9vw,64px);line-height:.98;margin:22px 0 10px;letter-spacing:-.02em}
h1::after{content:"";display:block;width:72px;height:3px;background:var(--orange);border-radius:2px;margin-top:14px}
.brand{color:var(--ink);font-size:30px}.brand small{color:var(--muted2)}
.eclipse circle:first-child{stroke:var(--ink)}
.pill{border-color:var(--line2);color:var(--muted2);background:rgba(255,252,244,.8)}
.card{background:var(--sheet);border:1px solid var(--line2);border-radius:8px 26px 8px 26px;padding:24px;box-shadow:0 1px 0 #fff inset,0 18px 38px rgba(60,45,20,.10),6px 6px 0 rgba(201,162,39,.14)}
.card h2{font-size:26px;color:var(--ink)}
.muted{color:var(--muted2)}
.big{font-size:clamp(52px,14vw,84px);color:var(--ink)}
.row{border-bottom:1px dashed var(--line2)}
.btn{background:var(--ink);color:var(--paper);border-color:var(--ink);border-radius:999px;box-shadow:0 10px 22px rgba(20,18,16,.18)}
.btn.ghost{background:transparent;color:var(--ink);border-color:var(--line2);box-shadow:none}
input,textarea{background:#FFFDF7;color:var(--ink);border-color:var(--line2);border-radius:16px}
label{color:var(--muted2)}
.err{background:#FFF1E8;border-color:#E8A17E;color:#7A2E0E}
.okbox{background:#EEF6E9;color:#2E5A24}
nav.tabs{left:12px;right:12px;bottom:calc(10px + env(safe-area-inset-bottom));border:1px solid var(--line2);border-radius:26px;background:rgba(20,18,16,.96);box-shadow:0 22px 44px rgba(20,18,16,.28);padding:8px}
nav.tabs button{color:#B9AE99;border-radius:18px}
nav.tabs button[aria-selected="true"]{background:var(--paper);color:var(--ink);box-shadow:none}
@media(min-width:900px){nav.tabs{left:14px;right:auto;top:14px;bottom:14px;width:104px}}
.msg.me{background:var(--ink);color:var(--paper)}
.msg.tri{background:var(--sheet);border-color:var(--line2);color:var(--ink)}
.chip,.iconbtn{background:var(--sheet);border-color:var(--line2);color:var(--ink)}
.tag{border-color:var(--line2)}
footer{color:var(--muted2)}
.remember{display:flex;gap:12px;align-items:center;text-transform:none;letter-spacing:0;font-size:15px;color:var(--ink);margin:10px 0}
.remember input{width:26px;height:26px;min-height:26px;accent-color:var(--orange);margin:0}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important;scroll-behavior:auto!important}}

/* ===== V6 cinematic eclipse / route-thread (funnel tokens, orange hook only) ===== */
:root{--orange:#FF6A00}
.hero{position:relative;overflow:hidden;border-radius:30px;margin:18px 0;padding:30px 24px 26px;color:var(--paper);
  background:radial-gradient(620px 340px at 88% -20%,#2A241C 0,#141210 52%,#0A0A0A 100%);
  box-shadow:0 30px 60px rgba(20,18,16,.35),0 4px 0 rgba(20,18,16,.9),inset 0 1px 0 rgba(245,239,227,.14)}
.hero::before{content:"";position:absolute;inset:10px;border:1px solid rgba(245,239,227,.14);border-radius:22px;pointer-events:none}
.hero::after{content:"";position:absolute;inset:0;pointer-events:none;opacity:.5;
  background:repeating-linear-gradient(0deg,transparent,transparent 3px,rgba(245,239,227,.018) 4px)}
.hero h1{color:var(--paper);margin:6px 0 8px;position:relative;z-index:2}
.hero .muted{color:#CFC4AC;position:relative;z-index:2}
.hero .kicker{font-size:11px;letter-spacing:.34em;text-transform:uppercase;color:#CFC4AC;position:relative;z-index:2}
.hero-eclipse{position:absolute;right:-70px;top:-70px;width:300px;height:300px;opacity:.95;z-index:1}
.hero-eclipse .ring{transform-origin:256px 256px;animation:eclipseSpin 46s linear infinite}
.hero-eclipse .thread{stroke-dasharray:640;stroke-dashoffset:640;animation:threadDraw 2.6s ease .3s forwards}
.hero-eclipse .core{transform-origin:256px 256px;animation:corePulse 3.2s ease-in-out infinite}
@keyframes eclipseSpin{to{transform:rotate(360deg)}}
@keyframes threadDraw{to{stroke-dashoffset:0}}
@keyframes corePulse{0%,100%{transform:scale(1)}50%{transform:scale(1.07)}}
.livechips{display:flex;gap:8px;flex-wrap:wrap;margin-top:18px;position:relative;z-index:2}
.livechip{display:inline-flex;align-items:center;gap:7px;border:1px solid rgba(245,239,227,.28);border-radius:999px;
  padding:7px 13px;font-size:12px;color:var(--paper);background:rgba(245,239,227,.06);backdrop-filter:blur(6px)}
.livechip .dot{background:#8A7F68}
.livechip .dot.ok{background:var(--ok)}
.livechip .dot.hook{background:var(--orange);animation:corePulse 2.4s ease-in-out infinite}
.card{position:relative;transition:transform .35s ease,box-shadow .35s ease}
@media(hover:hover){.card:hover{transform:translateY(-3px);box-shadow:0 1px 0 #fff inset,0 26px 48px rgba(60,45,20,.16),8px 8px 0 rgba(20,18,16,.10)}}
.card.livecard::before{content:"";position:absolute;left:24px;top:-1px;width:44px;height:3px;background:var(--orange);border-radius:2px}
.reveal{opacity:0;transform:translateY(16px) scale(.995)}
.reveal.in{opacity:1;transform:none;transition:opacity .55s ease,transform .55s cubic-bezier(.2,.7,.2,1)}
.feed .card:nth-child(2n){transition-delay:.06s}
.view.on{animation:cinematicIn .45s cubic-bezier(.2,.7,.2,1)}
@keyframes cinematicIn{from{opacity:0;transform:translateY(14px) scale(.992)}to{opacity:1;transform:none}}
nav.tabs button{position:relative}
nav.tabs button[aria-selected="true"]::after{content:"";position:absolute;bottom:7px;width:5px;height:5px;border-radius:50%;background:var(--orange)}
.tag{color:var(--muted2)}
:focus-visible{outline-color:var(--ink)}
input:focus,textarea:focus{outline-color:var(--ink)}
.iconbtn[aria-pressed="true"]{border-color:var(--ink);color:var(--ink)}
.shimmer{border-radius:10px;min-height:18px;background:linear-gradient(100deg,#EFE6D2 40%,#FFFDF7 50%,#EFE6D2 60%);background-size:200% 100%;animation:shimmer 1.4s linear infinite}
@keyframes shimmer{to{background-position:-200% 0}}
@media(prefers-reduced-motion:reduce){.reveal{opacity:1;transform:none}}

/* ===== V7 cinematic wow: ambient hero, depth, glass dock =====
   Transform/opacity motion only (compositor-friendly on Samsung);
   orange stays a <=5% hook; safe-area on every edge. */
:root{--ease:cubic-bezier(.22,.9,.24,1);--shadow-card:0 1px 0 #fff inset,0 2px 4px rgba(60,45,20,.06),0 18px 38px rgba(60,45,20,.12),6px 6px 0 rgba(201,162,39,.14)}
html{scroll-behavior:smooth}
body{overscroll-behavior-y:none;-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
::selection{background:var(--ink);color:var(--paper)}
.wrap{padding-left:max(18px,env(safe-area-inset-left));padding-right:max(18px,env(safe-area-inset-right))}
@media(min-width:900px){.wrap{padding-left:128px;padding-right:max(32px,env(safe-area-inset-right))}}
header.top{position:relative}
.brand{font-size:32px;letter-spacing:-.01em}
.pill{backdrop-filter:blur(8px);box-shadow:0 6px 18px rgba(60,45,20,.10)}
h1{font-size:clamp(42px,10.5vw,72px)}
h2{letter-spacing:-.01em}
.big{font-variant-numeric:tabular-nums;letter-spacing:-.02em}
.row b{font-variant-numeric:tabular-nums}

/* Hero: layered ambient scene, tilt via --rx/--ry set in JS */
.hero{border-radius:34px;padding:38px 26px 30px;transform:perspective(900px) rotateX(var(--rx,0deg)) rotateY(var(--ry,0deg));transition:transform .5s var(--ease);
  background:radial-gradient(680px 380px at 88% -24%,#33291B 0,#171310 48%,#0A0A0A 100%);
  box-shadow:0 42px 80px rgba(20,18,16,.42),0 6px 0 rgba(20,18,16,.9),inset 0 1px 0 rgba(245,239,227,.16),inset 0 -40px 70px rgba(0,0,0,.55)}
.hero::before{inset:12px;border-radius:26px;border-color:rgba(245,239,227,.16)}
.hero .ambient{position:absolute;border-radius:50%;pointer-events:none;filter:blur(2px)}
.hero .ambient.a1{width:340px;height:340px;right:-90px;top:-130px;background:radial-gradient(circle,rgba(245,239,227,.20) 0,rgba(245,239,227,.05) 42%,transparent 68%);animation:ambientDrift 11s ease-in-out infinite alternate}
.hero .ambient.a2{width:220px;height:220px;left:-80px;bottom:-110px;background:radial-gradient(circle,rgba(201,162,39,.20) 0,transparent 66%);animation:ambientDrift 14s ease-in-out infinite alternate-reverse}
@keyframes ambientDrift{from{transform:translate3d(0,0,0) scale(1)}to{transform:translate3d(-16px,12px,0) scale(1.06)}}
.hero h1{font-size:clamp(44px,11vw,76px);text-shadow:0 2px 30px rgba(0,0,0,.45)}
.hero .kicker{display:flex;align-items:center;gap:12px}
.hero .kicker::after{content:"";flex:1;height:1px;background:linear-gradient(90deg,rgba(245,239,227,.4),transparent)}
.hero-eclipse{width:340px;height:340px;right:-84px;top:-84px;filter:drop-shadow(0 0 26px rgba(245,239,227,.18))}
.hero-eclipse .corona{transform-origin:256px 256px;animation:eclipseSpin 70s linear infinite reverse}
.hero-eclipse .node{fill:#F5EFE3;opacity:.25;animation:nodePulse 2.8s ease-in-out infinite}
.hero-eclipse .node.n2{animation-delay:.45s}.hero-eclipse .node.n3{animation-delay:.9s;fill:var(--orange)}
.hero-eclipse .node.n4{animation-delay:1.35s}.hero-eclipse .node.n5{animation-delay:1.8s}
@keyframes nodePulse{0%,100%{opacity:.22}50%{opacity:1}}
.livechip{box-shadow:inset 0 1px 0 rgba(245,239,227,.18),0 8px 20px rgba(0,0,0,.28)}
body.paused .hero .ambient,body.paused .hero-eclipse .ring,body.paused .hero-eclipse .corona,body.paused .hero-eclipse .core,body.paused .hero-eclipse .node,body.paused .shimmer{animation-play-state:paused}

/* Cards: layered depth, staggered reveal, press feedback */
.card{box-shadow:var(--shadow-card);content-visibility:auto;contain-intrinsic-size:auto 180px}
.card.reveal{transition-delay:calc(var(--i,0)*55ms)}
@media(hover:hover){.card:hover{transform:translateY(-4px)}}
.card:active{transform:translateY(-1px) scale(.998)}
.btn{transition:transform .18s var(--ease),box-shadow .25s ease}
.btn:active{transform:scale(.97)}
.chip{transition:transform .18s var(--ease),border-color .2s ease}
.chip:active{transform:scale(.96)}
.msg{box-shadow:0 10px 24px rgba(60,45,20,.10);animation:msgIn .35s var(--ease)}
@keyframes msgIn{from{opacity:0;transform:translateY(8px) scale(.985)}to{opacity:1;transform:none}}
input,textarea{transition:border-color .2s ease,box-shadow .25s ease}
input:focus,textarea:focus{box-shadow:0 0 0 4px rgba(20,18,16,.08)}
#loginCard,#installCard{position:relative;overflow:hidden}
#loginCard::after,#installCard::after{content:"";position:absolute;right:-70px;top:-70px;width:200px;height:200px;border-radius:50%;border:1px dashed rgba(20,18,16,.22);pointer-events:none}

/* Dock: glass, safe-area, animated active state */
nav.tabs{left:max(12px,env(safe-area-inset-left));right:max(12px,env(safe-area-inset-right));background:rgba(16,14,12,.88);backdrop-filter:blur(18px) saturate(1.3);-webkit-backdrop-filter:blur(18px) saturate(1.3);border-color:rgba(245,239,227,.14);box-shadow:0 28px 56px rgba(20,18,16,.38),inset 0 1px 0 rgba(245,239,227,.14)}
nav.tabs button{transition:color .25s ease,background .3s var(--ease),transform .18s var(--ease)}
nav.tabs button:active{transform:scale(.94)}
nav.tabs button .ic{transition:transform .3s var(--ease)}
nav.tabs button[aria-selected="true"] .ic{transform:translateY(-2px) scale(1.12)}
@media(min-width:900px){nav.tabs{left:max(14px,env(safe-area-inset-left));right:auto}}
.view.on{animation:cinematicIn .5s var(--ease)}
#offlineBar{backdrop-filter:blur(8px);box-shadow:0 14px 32px rgba(122,46,14,.18)}
footer{padding-bottom:env(safe-area-inset-bottom)}
@media(prefers-reduced-transparency:reduce){nav.tabs,.pill,.livechip{backdrop-filter:none;-webkit-backdrop-filter:none}nav.tabs{background:#141210}}
@media(prefers-contrast:more){.muted{color:#4A4234}.hero .muted,.hero .kicker{color:#F5EFE3}nav.tabs button{color:#E8DFC9}}
@media(prefers-reduced-motion:reduce){
  html{scroll-behavior:auto}
  .hero{transform:none}
  .hero .ambient,.hero-eclipse .ring,.hero-eclipse .corona,.hero-eclipse .core,.hero-eclipse .node,.hero-eclipse .thread,.livechip .dot.hook,.shimmer,.msg{animation:none!important}
  .hero-eclipse .node{opacity:.85}
  .card.reveal{transition-delay:0ms}
  nav.tabs button[aria-selected="true"] .ic{transform:none}
}
</style>
</head>
<body>
<div class="wrap">
  <header class="top">
    <svg class="eclipse" viewBox="0 0 512 512" aria-hidden="true"><circle cx="256" cy="256" r="174" fill="none" stroke="#F5EFE3" stroke-width="18"/><polyline points="82,369 195,297 256,256 338,215 430,154" fill="none" stroke="#F5EFE3" stroke-width="8"/><circle cx="256" cy="256" r="66" fill="#FF6A00"/></svg>
    <div class="brand">Trinity<small>Jarvis · front app</small></div>
    <span style="flex:1"></span>
    <span class="pill"><span class="dot" id="healthDot"></span><span id="healthText">Checking…</span></span>
  </header>
  <div class="hook"></div>
  <div id="banner" aria-live="polite"></div>
  <div id="offlineBar" class="err hidden" role="status">You are offline. Showing the app shell; live money and approvals need connection — nothing is faked.</div>

  <section id="installCard" class="card hidden">
    <h2>Install Trinity as an app</h2>
    <p class="muted">No APK. On your Samsung in Chrome: tap <b>Install app</b> below, or Chrome menu <b>⋮ → Install app / Add to Home screen</b>. It opens full-screen like a real app and updates itself.</p>
    <button class="btn" id="installBtn">Install app</button>
  </section>

  <section id="loginCard" class="card hidden">
    <svg class="eclipse" viewBox="0 0 512 512" aria-hidden="true"><circle cx="256" cy="256" r="174" fill="none" stroke="#141210" stroke-width="18"/><polyline points="82,369 195,297 256,256 338,215 430,154" fill="none" stroke="#141210" stroke-width="8"/><circle cx="256" cy="256" r="66" fill="#FF6A00"/></svg>
    <h2>Welcome back, Dani</h2>
    <p class="muted">Sign in once. Remember this device keeps you signed in for 30 days, renewing silently — no 8-hour kick-out. Type the password manually; autofill caused the old login failures.</p>
    <form id="loginForm">
      <label for="email">Email</label>
      <input id="email" type="email" autocomplete="username" required placeholder="daniela@trinityai.studio">
      <label for="password">Password</label>
      <input id="password" type="password" autocomplete="current-password" required>
      <label class="remember"><input id="remember" type="checkbox" checked> Remember this device for 30 days</label>
      <button class="btn" type="submit" style="width:100%">Sign in</button>
    </form>
  </section>

  <main id="app" class="hidden">
    <section class="view" id="view-today">
      <div class="hero" id="heroScene">
        <div class="ambient a1" aria-hidden="true"></div>
        <div class="ambient a2" aria-hidden="true"></div>
        <svg class="hero-eclipse" viewBox="0 0 512 512" aria-hidden="true"><g class="corona"><circle cx="256" cy="256" r="196" fill="none" stroke="#F5EFE3" stroke-width="2" stroke-dasharray="1 18" opacity=".5"/></g><g class="ring"><circle cx="256" cy="256" r="174" fill="none" stroke="#F5EFE3" stroke-width="10" stroke-dasharray="3 14"/></g><circle cx="256" cy="256" r="150" fill="none" stroke="#F5EFE3" stroke-width="2" opacity=".45"/><polyline class="thread" points="82,369 195,297 256,256 338,215 430,154" fill="none" stroke="#F5EFE3" stroke-width="5"/><circle class="node n1" cx="82" cy="369" r="9"/><circle class="node n2" cx="195" cy="297" r="9"/><circle class="node n3" cx="256" cy="256" r="11"/><circle class="node n4" cx="338" cy="215" r="9"/><circle class="node n5" cx="430" cy="154" r="9"/><circle class="core" cx="256" cy="256" r="34" fill="#FF6A00"/></svg>
        <p class="kicker">Trinity · Jarvis</p>
        <h1 id="greeting">Today</h1>
        <p class="muted" id="nextStep">Loading…</p>
        <div class="livechips" id="heroChips" aria-label="Live status">
          <span class="livechip"><span class="dot"></span>Checking staging…</span>
        </div>
      </div>
      <div id="proactiveCards" aria-label="Proactive cards"></div>
      <div class="card"><h2>Alerts</h2>
        <p class="muted" id="pushNote">Enable alerts subscribes this device when VAPID keys are configured on the server; without keys it says so plainly. Sending switches on with the encrypted endpoint store — no fake rings.</p>
        <button class="btn ghost" id="pushBtn">Enable alerts</button></div>
      <div class="grid">
        <div class="card"><h2>System</h2><div id="systemRows"><p class="muted">Checking staging…</p></div></div>
        <div class="card"><h2>Session</h2><div id="sessionRows"><p class="muted">—</p></div>
          <p style="margin-top:14px"><button class="btn ghost" id="logoutBtn">Sign out</button></p></div>
      </div>
      <div class="card"><h2>Products — funnel ladder</h2>
        <p class="muted">Existing Trinity Start funnel is source of truth. AI business workspace: paste one activation text into ChatGPT or Claude, Commercial DNA, 108 commands, offline workspace.</p>
        <div class="row"><span class="muted">TRINITY TO START</span><b>$13</b></div>
        <div class="row"><span class="muted">TRINITY POWER PACK (checkout bump)</span><b>$19</b></div>
        <div class="row"><span class="muted">TRINITY ACTION LAB · 7-day companion</span><b>$29</b></div>
        <p class="muted">Support: support@trinityai.studio · Traffic goes to the funnel, store is delivery infrastructure.</p></div>
      <div class="card"><h2>Quick lanes</h2>
        <p class="muted">Live selling lanes, one tap away.</p>
        <p style="display:flex;gap:10px;flex-wrap:wrap">
          <a class="btn ghost" href="https://start.trinityai.studio/trinity-start" target="_blank" rel="noopener">TRINITY TO START $13</a>
          <a class="btn ghost" href="https://start.trinityai.studio/trinity-map" target="_blank" rel="noopener">Free MAP</a>
          <a class="btn ghost" href="https://trinityai.studio" target="_blank" rel="noopener">Studio $497</a>
        </p></div>
    </section>

    <section class="view" id="view-money">
      <h1>Money</h1>
      <div class="card livecard"><p class="muted" style="margin:0">Verified revenue (settled only) · <span class="tag">placeholder $0 labeled</span></p>
        <div class="big" id="verifiedRevenue">—</div>
        <p class="muted" id="moneyNote">Test orders never count. USD 0 until a real client pays and it settles.</p></div>
      <div class="card livecard"><h2>GoHighLevel — live read model</h2>
        <p class="muted" id="ghlNote">Reading GHL… pipeline value is never counted as revenue.</p>
        <div id="ghlRows"><div class="shimmer"></div></div></div>
      <div class="grid">
        <div class="card"><h2>Profit &amp; loss</h2><div id="pnlRows"><p class="muted">Loading…</p></div></div>
        <div class="card"><h2>Scorecard</h2><div id="scoreRows"><p class="muted">Loading…</p></div></div>
      </div>
    </section>

    <section class="view" id="view-show">
      <h1>Show me</h1>
      <p class="muted">The work, with evidence named. Live means live; blocked says why.</p>
      <div class="feed" id="workFeed"><div class="card"><p class="muted">Loading…</p></div></div>
      <div class="card"><h2>Jarvis score — spec vs proven</h2><div id="scoreLines"><p class="muted">Loading…</p></div></div>
      <div class="card"><h2>Wiring — Muse ↔ TRIAPP ↔ Jarvis</h2><div id="wiringLines"><p class="muted">Loading…</p></div></div>
      <div class="card"><h2>Creative production — million-dollar quality, review mode</h2>
        <p class="muted">Brand DNA v1 validator · 7 editorial franchises (Futures, Intelligence Briefing, AI Workforce, Creative Intelligence, Trinity Method, Originals, Solutions) · 3-concept campaigns · image/video prompt compilers · deterministic 1080×1350 carousels.</p>
        <p class="muted">Gates: validation ≥92, flagship ≥95, producer ≠ scorer, orange ≤5% hook only, MAP/ICON keyword law. Heroes max 89, flagship 0 — honest. Video paused until stills wow and you lift the stop. Nothing publishes or spends without your exact batch tap.</p>
        <p class="muted">Providers: ChatGPT image lane, LTX video (paused, fail-closed), ElevenLabs voice (listen-lock), Canva design — wired in code, not live-commissioned. Publishing lane: HighLevel Social Planner, approval-gated.</p>
      </div>
    </section>

    <section class="view" id="view-approvals">
      <h1>Approvals</h1>
      <p class="muted">Only you approve. Nothing publishes, sends or spends without your tap here or in chat.</p>
      <div id="approvalList"><div class="card"><p class="muted">Loading…</p></div></div>
    </section>

    <section class="view" id="view-talk">
      <h1>Talk to Muse</h1>
      <p class="muted">Ask in plain language. Trinity answers from TRIAPP and tells you honestly what is verified, partial or blocked.</p>
      <div class="chat" id="chatLog">
        <div class="msg tri">Dani 🎮 I'm here. Ask me about money, today's next step, or what is blocked.</div>
      </div>
      <div class="chips" id="suggestionChips"></div>
      <form class="composer" id="talkForm">
        <button class="iconbtn" type="button" id="micBtn" aria-label="Speak to Trinity" aria-pressed="false">🎙</button>
        <textarea id="talkInput" rows="2" maxlength="2000" placeholder="What is our next step to first sale?" required aria-label="Message to Trinity"></textarea>
        <button class="iconbtn" type="button" id="speakBtn" aria-label="Read replies aloud" aria-pressed="false">🔊</button>
        <button class="btn" type="submit">Send</button>
      </form>
      <p class="muted" id="voiceNote">Voice uses your browser speech tools where supported.</p>
    </section>
  </main>

  <footer>Trinity Jarvis PWA v${JARVIS_PWA_VERSION} cinematic · staging · production NO-GO until you say GO · verified revenue counts settled payments only · Samsung verdict on V7.1 is yours.</footer>
</div>

<nav class="tabs" role="tablist" aria-label="Trinity">
  <button role="tab" data-view="today" aria-selected="true"><span class="ic">◐</span>Today</button>
  <button role="tab" data-view="money" aria-selected="false"><span class="ic">$</span>Money</button>
  <button role="tab" data-view="show" aria-selected="false"><span class="ic">◍</span>Show me</button>
  <button role="tab" data-view="approvals" aria-selected="false"><span class="ic">✓</span>Approvals</button>
  <button role="tab" data-view="talk" aria-selected="false"><span class="ic">✦</span>Talk to Muse</button>
</nav>

<script>
"use strict";
var state = { workspaceId: null, sessionExpiresAt: 0, history: [], installPrompt: null, hero: {} };
function $(id){ return document.getElementById(id); }
function esc(s){ return String(s == null ? "" : s).replace(/[&<>"']/g, function(c){ return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]; }); }
function banner(html, kind){ $("banner").innerHTML = html ? '<div class="' + (kind === "ok" ? "okbox" : "err") + '">' + html + "</div>" : ""; }
function plainError(status, body){
  var e = body && body.error ? body.error : {};
  var msg = e.message || (body && body.message) || "Something failed.";
  return "HTTP " + status + (e.code ? " · " + e.code : "") + " — " + msg;
}
var reconnectBannerShown = false;
async function api(path, options){
  options = options || {};
  var method = (options.method || "GET").toUpperCase();
  var attempts = method === "GET" ? 3 : 1;
  var lastErr = null;
  for (var i = 0; i < attempts; i++) {
    try {
      var res = await fetch(path, Object.assign({ credentials: "include", headers: { "Content-Type": "application/json" } }, options));
      var body = null;
      try { body = await res.json(); } catch (e) { /* non-JSON */ }
      if (res.ok) {
        /* Any success clears a reconnect banner: parallel loads mean one
           transient 503 must not banner while sibling calls succeed. */
        if (reconnectBannerShown) { reconnectBannerShown = false; banner("Reconnected.", "ok"); }
        return body;
      }
      lastErr = new Error(plainError(res.status, body));
      if (res.status !== 503 && res.status !== 429) throw lastErr;
    } catch (err) {
      if (err && /^HTTP (400|401|403|404|409|422)/.test(err.message)) throw err;
      lastErr = new Error("Reconnecting to Trinity… (" + (err && err.message ? err.message : err) + ")");
    }
    if (i < attempts - 1) {
      /* Stay silent on the first retry: most transient 503/429s recover
         there, and a banner for a recovered blip reads as broken. */
      if (i >= 1) {
        reconnectBannerShown = true;
        banner("Reconnecting… keeping your last view. Attempt " + (i + 2) + " of " + attempts + ".");
      }
      await new Promise(function(r){ setTimeout(r, 1200 * (i + 1)); });
    }
  }
  reconnectBannerShown = false;
  throw lastErr || new Error("Request failed.");
}
function rows(el, pairs){
  el.innerHTML = pairs.map(function(p){ return '<div class="row"><span class="muted">' + esc(p[0]) + "</span><b>" + esc(p[1]) + "</b></div>"; }).join("");
}
function usd(cents){ return "$" + (Number(cents || 0) / 100).toLocaleString("en-US", { minimumFractionDigits: 2 }); }
/* V6 cinematic: live hero chips + reveal-on-scroll motion */
function renderHeroChips(){
  var h = state.hero || {};
  var chips = [];
  chips.push('<span class="livechip"><span class="dot ' + (h.health ? "ok" : "") + '"></span>' +
    esc(h.health || "Staging check pending") + "</span>");
  chips.push('<span class="livechip"><span class="dot hook"></span>Verified revenue $0.00 · placeholder labeled</span>');
  if (h.bridge) chips.push('<span class="livechip"><span class="dot ' + (h.bridgeDurable ? "ok" : "") +
    '"></span>Bridge ' + esc(h.bridge) + "</span>");
  if (h.push) chips.push('<span class="livechip"><span class="dot"></span>Push ' + esc(h.push) + "</span>");
  chips.push('<span class="livechip">Production NO-GO · your call</span>');
  $("heroChips").innerHTML = chips.join("");
}
var revealObserver = ("IntersectionObserver" in window) ? new IntersectionObserver(function(entries){
  entries.forEach(function(en){ if (en.isIntersecting) { en.target.classList.add("in"); revealObserver.unobserve(en.target); } });
}, { threshold: 0.08 }) : null;
function armReveal(){
  document.querySelectorAll(".card:not(.in)").forEach(function(card, i){
    card.style.setProperty("--i", String(Math.min(i, 6)));
    if (revealObserver) { card.classList.add("reveal"); revealObserver.observe(card); }
    else card.classList.add("in");
  });
}
/* V7 cinematic: hero pointer tilt (fine pointers only, rAF-throttled,
   transform-only) + pause ambient motion while the tab is hidden. */
(function(){
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  document.addEventListener("visibilitychange", function(){
    document.body.classList.toggle("paused", document.hidden);
  });
  var hero = $("heroScene");
  if (!hero || reduce.matches || !window.matchMedia("(hover:hover) and (pointer:fine)").matches) return;
  var raf = 0;
  hero.addEventListener("pointermove", function(e){
    if (raf) return;
    raf = requestAnimationFrame(function(){
      raf = 0;
      var r = hero.getBoundingClientRect();
      var x = (e.clientX - r.left) / r.width - .5;
      var y = (e.clientY - r.top) / r.height - .5;
      hero.style.setProperty("--ry", (x * 3).toFixed(2) + "deg");
      hero.style.setProperty("--rx", (-y * 3).toFixed(2) + "deg");
    });
  });
  hero.addEventListener("pointerleave", function(){
    hero.style.setProperty("--rx", "0deg");
    hero.style.setProperty("--ry", "0deg");
  });
})();


/* Tabs */
function show(view){
  document.querySelectorAll(".view").forEach(function(v){ v.classList.toggle("on", v.id === "view-" + view); });
  document.querySelectorAll("nav.tabs button").forEach(function(b){ b.setAttribute("aria-selected", String(b.dataset.view === view)); });
  if (location.hash !== "#" + view) history.replaceState(null, "", "#" + view);
  window.scrollTo({ top: 0 });
}
document.querySelectorAll("nav.tabs button").forEach(function(b){
  b.addEventListener("click", function(){ show(b.dataset.view); });
});

/* Install prompt */
window.addEventListener("beforeinstallprompt", function(e){
  e.preventDefault(); state.installPrompt = e; $("installCard").classList.remove("hidden");
});
if (!window.matchMedia("(display-mode: standalone)").matches && !navigator.standalone) {
  $("installCard").classList.remove("hidden");
}
$("installBtn").addEventListener("click", async function(){
  if (state.installPrompt) {
    state.installPrompt.prompt();
    var choice = await state.installPrompt.userChoice;
    if (choice.outcome === "accepted") $("installCard").classList.add("hidden");
    state.installPrompt = null;
  } else {
    banner("Chrome menu <b>⋮ → Install app</b> (or Add to Home screen). If you don't see it, reload once — the app must finish loading first.", "ok");
  }
});
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/jarvis/sw.js", { scope: "/jarvis/" }).catch(function(err){
    banner("Offline shell could not register: " + esc(err.message) + ". The app still works online.");
  });
}

/* Health (public, no login) */
async function loadHealth(){
  try {
    var h = await api("/health/ready");
    $("healthDot").className = "dot ok";
    $("healthText").textContent = "Staging ready · DB " + (h.checks && h.checks.database ? h.checks.database.status : "?");
    state.hero.health = "Staging ready · DB " + (h.checks && h.checks.database ? h.checks.database.status : "?");
    renderHeroChips();
    rows($("systemRows"), [
      ["API", h.status + " · v" + h.version],
      ["Database", h.checks.database.status + " (" + h.checks.database.engine + ")"],
      ["Owner login", h.checks.owner.provisioned ? "provisioned" : "not provisioned"],
      ["Rate limit", h.checks.rateLimit.scope],
      ["Checked", new Date(h.timestamp).toLocaleTimeString()]
    ]);
    return h;
  } catch (err) {
    $("healthDot").className = "dot bad";
    $("healthText").textContent = "Staging unreachable";
    state.hero.health = "Staging unreachable — shell only, nothing faked";
    renderHeroChips();
    rows($("systemRows"), [["API", "unreachable"], ["Detail", err.message]]);
    throw err;
  }
}

/* Session: 8h, auto-refresh 10 min before expiry */
async function loadSession(){
  var s = await api("/v1/auth/session");
  state.sessionExpiresAt = s.expiresAt;
  var mins = Math.round(s.expiresInSeconds / 60);
  rows($("sessionRows"), [
    ["Signed in", "yes"],
    ["Session left", mins >= 60 ? Math.floor(mins / 60) + "h " + (mins % 60) + "m" : mins + "m"],
    ["Renews", "silently · remember-device 30 days"]
  ]);
  return s;
}
setInterval(async function(){
  if (!state.workspaceId) return;
  var left = state.sessionExpiresAt - Math.floor(Date.now() / 1000);
  if (left > 0 && left < 600) {
    try { await api("/v1/auth/refresh", { method: "POST", body: "{}" }); await loadSession(); }
    catch (err) { banner("Session renewal failed: " + esc(err.message) + " Sign in again to continue."); showLogin(); }
  }
}, 60000);

async function loadWorkspace(){
  var out = await api("/v1/workspaces");
  var first = out.workspaces && out.workspaces[0];
  if (!first) throw new Error("No workspace returned for this login.");
  state.workspaceId = first.workspace.id;
  if (out.degraded) banner("Workspace is in degraded staging mode (database recovering). Money and approvals may be limited until it heals.");
  return first;
}

async function loadToday(){
  var hour = new Date().getHours();
  $("greeting").textContent = (hour < 12 ? "Good morning" : hour < 19 ? "Good afternoon" : "Good evening") + ", Dani";
  try {
    var b = await api("/v1/jarvis/briefing?workspaceId=" + encodeURIComponent(state.workspaceId) + "&period=" + (hour < 17 ? "morning" : "evening"));
    var br = b.briefing || {};
    $("nextStep").innerHTML = "<b>" + esc(String(br.topMoneyAction || "first_sale").replace(/_/g, " ")) + "</b>" +
      (br.blockers && br.blockers.length ? "<br>Blocked on: " + esc(br.blockers.join(", ").replace(/_/g, " ")) : "") +
      "<br>Production: " + (br.productionGo ? "GO" : "NO-GO (your call)") + " · Live-verified: " + esc(br.liveVerifiedPct) + "%";
  } catch (err) { $("nextStep").textContent = err.message; }
}

async function loadMoney(){
  try {
    var pnl = await api("/v1/commerce/pnl?workspaceId=" + encodeURIComponent(state.workspaceId));
    var s = pnl.summary || {};
    var verified = s.verifiedRevenueCents != null ? s.verifiedRevenueCents : s.revenueCents;
    $("verifiedRevenue").textContent = verified != null ? usd(verified) : "$0.00";
    rows($("pnlRows"), Object.keys(s).slice(0, 8).map(function(k){
      var v = s[k];
      return [k.replace(/([A-Z])/g, " $1").replace(/Cents$/, ""), /Cents$/.test(k) && typeof v === "number" ? usd(v) : String(v)];
    }));
  } catch (err) {
    $("verifiedRevenue").textContent = "$0.00";
    rows($("pnlRows"), [["Status", "unavailable"], ["Detail", err.message]]);
  }
  try {
    var d = await api("/v1/jarvis/dashboard?workspaceId=" + encodeURIComponent(state.workspaceId));
    var m = d.dashboard || {};
    rows($("scoreRows"), [
      ["Verified revenue", "$" + Number(m.verifiedRevenueUsd || 0).toFixed(2)],
      ["Counts only", String(m.revenueCountsOnly || "verified settled").replace(/_/g, " ")],
      ["Spend today / cap", "$" + Number(m.spendTodayUsd || 0).toFixed(2) + " / $" + (m.dailyCapUsd || 5)],
      ["Objective", "$" + Number((m.objective || {}).profitMonthlyUsd || 500000).toLocaleString() + "/mo profit (goal, not forecast)"],
      ["Production", m.productionGo ? "GO" : "NO-GO"]
    ]);
  } catch (err) { rows($("scoreRows"), [["Status", "unavailable"], ["Detail", err.message]]); }
}

async function loadGhl(){
  try {
    var out = await api("/v1/jarvis/ghl-read-model?workspaceId=" + encodeURIComponent(state.workspaceId));
    var g = out.ghl;
    $("ghlNote").textContent = g.configured
      ? "Live GHL reads · checked " + new Date(g.checkedAt).toLocaleTimeString() + " · pipeline value is never counted as revenue."
      : "GHL not configured on this service — sections below are labeled placeholders, not live data.";
    function sec(label, x){
      var value = x.state === "live" ? String(x.count) : x.state.replace(/_/g, " ");
      return [label, value + " · " + x.detail];
    }
    rows($("ghlRows"), [
      sec("Contacts (sampled)", g.contacts),
      sec("Pipelines", g.pipelines),
      ["Pipeline names", (g.pipelines.names && g.pipelines.names.length) ? g.pipelines.names.join(", ") : "—"],
      sec("Social accounts", g.socialAccounts),
      sec("Workflows", g.workflows),
      ["Sync mappings", String(g.syncRecords.count) + " · " + g.syncRecords.detail],
      ["Revenue", "$0.00 · " + g.revenue.state.replace(/_/g, " ") + " · " + g.revenue.detail]
    ]);
  } catch (err) {
    $("ghlNote").textContent = "GHL read model unavailable: " + err.message;
    rows($("ghlRows"), [["Status", "unavailable"], ["Revenue", "$0.00 placeholder labeled"]]);
  }
  armReveal();
}

async function loadApprovals(){
  var list = $("approvalList");
  try {
    var out = await api("/v1/approvals?workspaceId=" + encodeURIComponent(state.workspaceId) + "&status=pending");
    var items = out.approvals || [];
    if (out.degraded) banner("Approvals degraded — last-known list from " + esc(out.cachedAt || "earlier") + ". Decisions paused until database heals; nothing is faked empty.");
    if (!items.length) {
      list.innerHTML = '<div class="card"><h2>Nothing waiting</h2><p class="muted">No pending approvals. When Trinity needs your tap — publish, spend, go live — it appears here.</p></div>';
      return;
    }
    list.innerHTML = items.map(function(a){
      return '<div class="card"><h2>' + esc(a.summary || a.actionType || "Approval") + "</h2>" +
        '<p class="muted">' + esc(a.actionType || "") + (a.estimatedCostCents ? " · est. " + usd(a.estimatedCostCents) : "") + "</p>" +
        '<p style="display:flex;gap:10px"><button class="btn" ' + (out.degraded ? 'disabled ' : '') + 'data-decide="approved" data-id="' + esc(a.id) + '">Approve</button>' +
        '<button class="btn ghost" data-decide="rejected" data-id="' + esc(a.id) + '">Reject</button></p></div>';
    }).join("");
    list.querySelectorAll("[data-decide]").forEach(function(btn){
      btn.addEventListener("click", async function(){
        btn.disabled = true;
        try {
          await api("/v1/approvals/decide", { method: "POST",
            headers: { "Content-Type": "application/json", "Idempotency-Key": "jarvis-" + btn.dataset.id + "-" + btn.dataset.decide },
            body: JSON.stringify({ workspaceId: state.workspaceId, approvalId: btn.dataset.id, decision: btn.dataset.decide, reason: "Decided in Trinity Jarvis PWA" }) });
          banner("Decision saved: " + esc(btn.dataset.decide) + ".", "ok");
          await loadApprovals();
        } catch (err) { banner(esc(err.message)); btn.disabled = false; }
      });
    });
  } catch (err) {
    list.innerHTML = '<div class="card"><p class="muted">' + esc(err.message) + "</p></div>";
  }
}

function addMsg(text, who){
  var div = document.createElement("div");
  div.className = "msg " + who; div.textContent = text;
  $("chatLog").appendChild(div);
  div.scrollIntoView({ behavior: "smooth", block: "end" });
  return div;
}
$("talkForm").addEventListener("submit", async function(e){
  e.preventDefault();
  var text = $("talkInput").value.trim();
  if (!text) return;
  $("talkInput").value = "";
  addMsg(text, "me");
  var pending = addMsg("Thinking…", "tri");
  try {
    var out = await api("/v1/jarvis/command", { method: "POST", body: JSON.stringify({
      workspaceId: state.workspaceId, command: text,
      idempotencyKey: "jarvis-talk-" + Date.now()
    }) });
    var reply = (out.result && (out.result.summary || out.result.message)) || "Done — no summary returned.";
    if (out.result && out.result.intent === "REQUIRES_LLM_PLANNING") {
      var adv = await api("/v1/jarvis/advisory", { method: "POST", body: JSON.stringify({
        workspaceId: state.workspaceId, command: text }) });
      reply = adv.result.summary;
      renderChips(adv.result.suggestions || []);
    }
    pending.textContent = reply;
    speak(reply);
    state.history.push({ role: "user", text: text }, { role: "assistant", text: String(reply).slice(0, 2000) });
    state.history = state.history.slice(-8);
  } catch (err) {
    pending.textContent = err.message;
  }
});


/* Front-app v2: Show-me feed, proactive cards, score, push, voice, offline */
async function loadFrontApp(){
  try {
    var hour = new Date().getHours();
    var out = await api("/v1/jarvis/front-app?workspaceId=" + encodeURIComponent(state.workspaceId) +
      "&period=" + (hour < 17 ? "morning" : "evening"));
    var fa = out.frontApp;
    $("proactiveCards").innerHTML = fa.proactiveCards.map(function(c){
      return '<div class="card"><span class="tag ' + (c.priority === "critical" ? "blocked" : "") + '">' +
        esc(c.priority) + "</span><h2 style='margin-top:10px'>" + esc(c.title) + '</h2><p class="muted">' +
        esc(c.detail) + '</p><button class="chip" data-goto="' + esc(c.action) + '">Open</button></div>';
    }).join("");
    $("proactiveCards").querySelectorAll("[data-goto]").forEach(function(b){
      b.addEventListener("click", function(){ show(b.dataset.goto === "show_me" ? "show" : b.dataset.goto); });
    });
    $("workFeed").innerHTML = fa.workFeed.map(function(w){
      return '<div class="card"><span class="tag ' + esc(w.status) + '">' + esc(w.status.replace(/_/g, " ")) +
        "</span><h2 style='margin-top:10px'>" + esc(w.title) + '</h2><p class="muted">' + esc(w.detail) +
        '</p><p class="muted">Evidence: ' + esc(w.evidence.replace(/_/g, " ")) + "</p>" +
        (w.href ? '<a class="btn ghost" href="' + esc(w.href) + '" target="_blank" rel="noopener">Open</a>' : "") + "</div>";
    }).join("");
    if (fa.wiring) rows($("wiringLines"), fa.wiring.links.map(function(l){
      return [l.from + " → " + l.to, l.state.replace(/_/g, " ") + " · " + l.score];
    }).concat([["Wiring overall", fa.wiring.score + "/100"],
      ["Bridge queue", fa.bridge ? fa.bridge.mode.replace(/_/g, " ") : "unknown"],
      ["Blockers", fa.wiring.blockers.join(", ").replace(/_/g, " ") || "none"]]));
    if (fa.bridge) {
      state.hero.bridge = fa.bridge.durableStore ? "durable DB queue" : "memory queue (resets on deploy)";
      state.hero.bridgeDurable = Boolean(fa.bridge.durableStore);
    }
    if (fa.push) state.hero.push = fa.push.configured ? "subscribe ready · sender off" : "blocked · " + String(fa.push.blocker || "vapid").replace(/_/g, " ");
    renderHeroChips();
    rows($("scoreLines"), fa.score.lines.map(function(l){
      return [l.area.replace(/_/g, " "), l.proven + "/" + l.spec];
    }).concat([["Total proven / spec", fa.score.proven + "/" + fa.score.spec],
      ["Samsung proof", "yours to close NC-02"]]));
  } catch (err) {
    $("workFeed").innerHTML = '<div class="card"><p class="muted">' + esc(err.message) + "</p></div>";
  }
}
function renderChips(list){
  $("suggestionChips").innerHTML = list.map(function(c){
    return '<button class="chip" type="button">' + esc(c) + "</button>";
  }).join("");
  $("suggestionChips").querySelectorAll(".chip").forEach(function(b){
    b.addEventListener("click", function(){
      $("talkInput").value = b.textContent;
      $("talkForm").requestSubmit();
    });
  });
}
renderChips(["Money status", "Show me the work", "What is blocked?", "Next step to first sale"]);
var speakOn = false;
function speak(text){
  if (!speakOn || !("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  var u = new SpeechSynthesisUtterance(String(text).slice(0, 600));
  u.lang = "en-US"; u.rate = 1.02;
  window.speechSynthesis.speak(u);
}
$("speakBtn").addEventListener("click", function(){
  speakOn = !speakOn;
  this.setAttribute("aria-pressed", String(speakOn));
  $("voiceNote").textContent = speakOn ? "Replies will be read aloud." : "Voice replies off.";
  if (!speakOn && "speechSynthesis" in window) window.speechSynthesis.cancel();
});
$("micBtn").addEventListener("click", function(){
  var Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Rec) {
    $("voiceNote").textContent = "Speech recognition is not supported in this browser — type instead, nothing is faked.";
    return;
  }
  var rec = new Rec();
  rec.lang = "en-US"; rec.interimResults = false;
  this.setAttribute("aria-pressed", "true");
  $("voiceNote").textContent = "Listening… speak now.";
  var btn = this;
  rec.onresult = function(e){
    $("talkInput").value = e.results[0][0].transcript;
    $("talkForm").requestSubmit();
  };
  rec.onerror = function(e){ $("voiceNote").textContent = "Mic error: " + e.error + ". Type instead."; };
  rec.onend = function(){ btn.setAttribute("aria-pressed", "false"); };
  rec.start();
});
$("pushBtn").addEventListener("click", async function(){
  try {
    if (!("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) {
      $("pushNote").textContent = "Push is not supported in this browser. Install the app from Chrome on your Samsung, then retry.";
      return;
    }
    var perm = await Notification.requestPermission();
    if (perm !== "granted") {
      $("pushNote").textContent = "Notification permission: " + perm + ". Enable it in Chrome site settings to register alerts.";
      return;
    }
    var reg = await navigator.serviceWorker.ready;
    var sub = await reg.pushManager.getSubscription();
    if (!sub) {
      var cfg = await api("/v1/jarvis/push-config?workspaceId=" + encodeURIComponent(state.workspaceId));
      if (!cfg.push.configured || !cfg.push.publicKey) {
        $("pushNote").textContent = "Permission granted. Subscription is blocked: " +
          String(cfg.push.blocker || "owner_vapid_keys").replace(/_/g, " ") +
          " — set TRINITY_VAPID_PUBLIC_KEY/PRIVATE_KEY/SUBJECT on the server. Sender is honestly still off.";
        return;
      }
      var raw = atob(cfg.push.publicKey.replace(/-/g, "+").replace(/_/g, "/") +
        "=".repeat((4 - cfg.push.publicKey.length % 4) % 4));
      var key = new Uint8Array(raw.length);
      for (var i = 0; i < raw.length; i++) key[i] = raw.charCodeAt(i);
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    }
    var out = await api("/v1/jarvis/push-subscription", { method: "POST", body: JSON.stringify({
      workspaceId: state.workspaceId, subscription: sub.toJSON() }) });
    $("pushNote").textContent = "Device subscribed + registered (" + out.push.status.replace(/_/g, " ") +
      "). Sending switches on with the encrypted endpoint store + sender — no fake rings until then.";
  } catch (err) { $("pushNote").textContent = err.message; }
});
function netState(){ $("offlineBar").classList.toggle("hidden", navigator.onLine); }
window.addEventListener("online", netState);
window.addEventListener("offline", netState);
netState();
document.addEventListener("visibilitychange", async function(){
  if (document.visibilityState !== "visible" || !state.workspaceId) return;
  try { await loadSession(); }
  catch (e) {
    try { await api("/v1/auth/refresh", { method: "POST", body: "{}" }); await loadSession(); }
    catch (e2) { showLogin(); }
  }
});

function showLogin(){
  state.workspaceId = null;
  $("app").classList.add("hidden");
  $("loginCard").classList.remove("hidden");
}
async function enterApp(){
  $("loginCard").classList.add("hidden");
  $("app").classList.remove("hidden");
  var start = (location.hash || "#today").slice(1);
  show(["today", "money", "show", "approvals", "talk"].includes(start) ? start : "today");
  await Promise.allSettled([loadHealth(), loadSession(), loadToday(), loadMoney(), loadGhl(), loadApprovals(), loadFrontApp()]);
  armReveal();
}
$("loginForm").addEventListener("submit", async function(e){
  e.preventDefault();
  banner("");
  try {
    await api("/v1/auth/login", { method: "POST", body: JSON.stringify({
      email: $("email").value.trim(), password: $("password").value,
      rememberDevice: $("remember").checked
    }) });
    $("password").value = "";
    await loadWorkspace();
    banner("Signed in. This device is remembered for 30 days and renews silently.", "ok");
    await enterApp();
  } catch (err) { banner(esc(err.message)); }
});
$("logoutBtn").addEventListener("click", async function(){
  try { await api("/v1/auth/logout", { method: "POST", body: "{}" }); } catch (err) { /* clear locally anyway */ }
  showLogin();
  banner("Signed out.", "ok");
});

(async function boot(){
  loadHealth().catch(function(){});
  try {
    try { await loadSession(); }
    catch (e1) { await api("/v1/auth/refresh", { method: "POST", body: "{}" }); await loadSession(); }
    await loadWorkspace();
    await enterApp();
  } catch (err) {
    showLogin();
  }
})();
</script>
</body>
</html>
`;
