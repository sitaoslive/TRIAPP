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
 * Design V5 paper-first (Dani Samsung verdict 2026-12-24: not wow):
 * ivory paper canvas, obsidian ink, editorial serif, stacked paper
 * sheets, floating dock, burnt orange route-thread only (<=5%).
 * safe-area insets (Samsung nav bar), side rail on desktop.
 * Service worker caches the shell only — never API/auth responses.
 */

export const JARVIS_PWA_VERSION = "5.1.0";

export const JARVIS_MANIFEST = {
  name: "Trinity — Jarvis",
  short_name: "Trinity",
  description:
    "Dani's front app: Today, Money, Approvals and Talk to Muse, wired to TRIAPP staging.",
  id: "/jarvis/",
  start_url: "/jarvis/",
  scope: "/jarvis/",
  display: "standalone",
  orientation: "portrait-primary",
  background_color: "#F5EFE3",
  theme_color: "#F5EFE3",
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

export const JARVIS_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#0A0A0A"/><circle cx="256" cy="256" r="174" fill="none" stroke="#F5EFE3" stroke-width="18"/><polyline points="82,369 195,297 256,256 338,215 430,154" fill="none" stroke="#C9A227" stroke-width="8"/><circle cx="256" cy="256" r="66" fill="#E86A17"/></svg>`;

const ICON_192_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAMAAAADACAIAAADdvvtQAAAGE0lEQVR42u2dO04cQRCGhxERkiUSRxZCcuLEByBFIuUODjkSoe9A" +
  "ikTKAUhILCFERILkCzhYGa12Zmd7Zrrr+f2pLba7+pu/qnoefXRyctIhtFQ9IUAAhAAIARACIIQACAEQAiAEQAgBEAIgBEAIgBAC" +
  "IARACIAQACEEQAiAEAAhAEIAhBAAIQBCAIQACCEAQgCEAAhF1jEh2Oj97XnW///67QdB67ruKOfnXebiAlIA1AQaYIoPkCQ3CUkK" +
  "C5AuN3lICgiQNXRiYxQKoDXozF1ayd8CIIvo1F1F9QEAkMTKyayZwSEB0Kp10lok+yNMClDhwthZFXcDjgxQyWLYXAm/I48D0ME1" +
  "sL8AAabgEqBgcQ8zHR8ATYfbbwUaYF4OAJqIcoytFNcT7AmuuiYmYvm2jHUHipq2gs3XKEAZjCfGxHuCSDoLBVBmejwy1EMPDK3R" +
  "setohmfIfhdmyIFGg5X87ZnR6ZuiqoceGHIPkH2j9tWr5gJoXyCwn4OhKGHo4fYsVxsPPbUC8nB7tqGnKUPKAFH6NCqGdqBpx5Dm" +
  "rQzoaRG0ISuXN68BHYjCuUUwhenprG0kYj8lIRq99uTR0XQgklfdy+zp7kqFHkMOBD3LfEgRHTUHovqpJXV6dLqwIUDYz1wNK56f" +
  "1/cqkezV6UG16FEJr34NhP1UQUdLog6E/dSlZ7TiEQ6ysgNhPyvR2bctFNCBsJ+mxqMVak0Hsmk/f359mfjX77//WkNH14SE2nj7" +
  "W8/T3MiTNMt4FMOrBpAReuZyI0DSsrtaWhHOe1bGenS2/04tjLTuiZp2IIP5qxY9Fa1oJTpaQda5Gx+PnpV/dr3xaIU0VwprhM6a" +
  "dOYuZ0k7kJ3tn9b0LPih1vQIBL95DWSk/xKjp7AkaoSOfLQ58lJB3tNWuhpI3n42Pzo0oUjoSKQwCw28Cj3DRLaDTiNu5AMuncJS" +
  "0fM5gG16Lm9e27mOfH3Jqc1t9XJx+nBxGiNbpQNI135e/nMTFR0cSAKdruvOHz8CTxaAQMdqF6a7hSicvw6iI/kkmmTkcSBcB4BA" +
  "R08xb2UI5K9tes4fPw7So74jhQNZNJ6crgNAoANAlDsA5I4b0AEg0KELgx4cCHRwIOhBOBDo4ECjKr9z+XJxKkOP5M1UHAjjASDQ" +
  "IYWt1PAZFMm3VCdShjw9UR8GSudAGA8AVUMHeujCShPHqPGI0RO1/0rhQOSsaA4kWUcPX0SXp0fYfqIddaD1BVoL6BhJXq3fhImW" +
  "wkZPl728ebX2fSBqIB/0BH6n2IgUvlDWwldL0JE0IRX7UfmYTvMiWuBt1ELjEVtUO8lLIPi+U9jcnLVZ2nZWlKTu0WzjK3abiyue" +
  "RsusS4/W13BdnpVRpViu60Pq3sNZGdKtVq10ljBtmXCgBZdI0y7d2nFP9vsvUYBWeuy+7cEW47Rz4Jz9/KUMUOE82R40az+iNdCC" +
  "+2KgszjUwdv4kuYTeix37zpdWKEJgY4X++ksPJG4gxT0OLKfTn4faMKEQMed/XRGNhLf356f7q6gx5396AC0Y0Kg49d+lB1oiA70" +
  "+LKfTnIj8WDF8/P6Xvc0Z9f0JDq1eRSdz9DAkBfv0WnjJ+hBvqof6RQ22qWbcmOSl10H2rfHMzp5ay4NPZo10LLtQYohLxdVr07P" +
  "PlDwoYOhsHCNHSuisx0IcHFUOEs40A4uB9MWxZCv0keoC3u4PZu1s0xT5i4gajvRc+uebBh5CYWtL5RNhCZVOnN0IZn7xB0M+bJh" +
  "i99IzMyQuyRuqwYqZyVeSeR0vnYBSlVW+52m9c/8Zkhnri8S6w4UO50FmJcPgEr8xhdGYabjBqAwcQ92JTgDqLD0sbkGfkceCqDy" +
  "8tnOYrgbcHCA5nZhWgtjf4SpAVrQzMusk8EhAVDNNWuxcuoDACCdVVy8nJK/BUBuMGqteLfwAgJkE6OoD8SFBcgISeEfpIwPkApJ" +
  "eR7ATQRQa5hyPvyfFKD1SPHiLAChCuoJAQIgBEAIgBAAIQRACIAQACEAQgiAEAAhAEIAhBAAIQBCAIQACCEAQgCEAAgBEAIghAAI" +
  "ARACIARACAEQAiAEQCiy/gG1/Ur5g/dWhAAAAABJRU5ErkJggg==";
const ICON_512_B64 =
  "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";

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
    event.respondWith(caches.match(event.request).then((hit) => hit || fetch(event.request)));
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
<meta name="theme-color" content="#F5EFE3">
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
:root{--obsidian:#0A0A0A;--ivory:#F5EFE3;--orange:#E86A17;--gold:#C9A227;--panel:#141311;--line:#2A2721;--muted:#A79E8D;--ok:#7FB069;--bad:#E4572E}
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
</style>
</head>
<body>
<div class="wrap">
  <header class="top">
    <svg class="eclipse" viewBox="0 0 512 512" aria-hidden="true"><circle cx="256" cy="256" r="174" fill="none" stroke="#F5EFE3" stroke-width="18"/><polyline points="82,369 195,297 256,256 338,215 430,154" fill="none" stroke="#C9A227" stroke-width="8"/><circle cx="256" cy="256" r="66" fill="#E86A17"/></svg>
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
      <h1 id="greeting">Today</h1>
      <div class="card"><h2>One next step</h2><p class="muted" id="nextStep">Loading…</p></div>
      <div id="proactiveCards" aria-label="Proactive cards"></div>
      <div class="card"><h2>Alerts</h2>
        <p class="muted" id="pushNote">Enable alerts registers this device. Sending switches on when VAPID keys are commissioned — no fake rings.</p>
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
      <div class="card"><p class="muted" style="margin:0">Verified revenue (settled only)</p>
        <div class="big" id="verifiedRevenue">—</div>
        <p class="muted" id="moneyNote">Test orders never count. USD 0 until a real client pays and it settles.</p></div>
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

  <footer>Trinity Jarvis PWA v${JARVIS_PWA_VERSION} · staging · production NO-GO until you say GO · verified revenue counts settled payments only.</footer>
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
var state = { workspaceId: null, sessionExpiresAt: 0, history: [], installPrompt: null };
function $(id){ return document.getElementById(id); }
function esc(s){ return String(s == null ? "" : s).replace(/[&<>"']/g, function(c){ return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]; }); }
function banner(html, kind){ $("banner").innerHTML = html ? '<div class="' + (kind === "ok" ? "okbox" : "err") + '">' + html + "</div>" : ""; }
function plainError(status, body){
  var e = body && body.error ? body.error : {};
  var msg = e.message || (body && body.message) || "Something failed.";
  return "HTTP " + status + (e.code ? " · " + e.code : "") + " — " + msg;
}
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
      if (res.ok) { if (i > 0) banner("Reconnected.", "ok"); return body; }
      lastErr = new Error(plainError(res.status, body));
      if (res.status !== 503 && res.status !== 429) throw lastErr;
    } catch (err) {
      if (err && /^HTTP (400|401|403|404|409|422)/.test(err.message)) throw err;
      lastErr = new Error("Reconnecting to Trinity… (" + (err && err.message ? err.message : err) + ")");
    }
    if (i < attempts - 1) {
      banner("Reconnecting… keeping your last view. Attempt " + (i + 2) + " of " + attempts + ".");
      await new Promise(function(r){ setTimeout(r, 1200 * (i + 1)); });
    }
  }
  throw lastErr || new Error("Request failed.");
}
function rows(el, pairs){
  el.innerHTML = pairs.map(function(p){ return '<div class="row"><span class="muted">' + esc(p[0]) + "</span><b>" + esc(p[1]) + "</b></div>"; }).join("");
}
function usd(cents){ return "$" + (Number(cents || 0) / 100).toLocaleString("en-US", { minimumFractionDigits: 2 }); }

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
      $("pushNote").textContent = "Permission granted. Subscription activates when VAPID keys are commissioned — sender is honestly still off.";
      return;
    }
    var out = await api("/v1/jarvis/push-subscription", { method: "POST", body: JSON.stringify({
      workspaceId: state.workspaceId, subscription: sub.toJSON() }) });
    $("pushNote").textContent = "Device registered (" + out.push.status.replace(/_/g, " ") +
      "). Sending switches on with VAPID commissioning.";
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
  await Promise.allSettled([loadHealth(), loadSession(), loadToday(), loadMoney(), loadApprovals(), loadFrontApp()]);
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
