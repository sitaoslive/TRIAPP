import type { SFSymbol } from "expo-symbols";

export interface Destination {
  route: string; title: string; blurb: string; icon: SFSymbol;
  group: "business" | "personal" | "creative" | "control" | "intelligence";
}

/** Every secondary destination, reachable from a tab and from search. REVENUE and QUANT from the Kotlin app are kept. */
export const destinations: Destination[] = [
  { route: "/approvals", title: "Approvals", blurb: "Decisions waiting for you", icon: "checkmark.circle", group: "control" },
  { route: "/emergency", title: "Emergency controls", blurb: "Pause, stop and resume", icon: "power", group: "control" },
  { route: "/health", title: "System health", blurb: "Providers, integrations and release gate", icon: "gauge", group: "control" },
  { route: "/finance", title: "Finance", blurb: "Verified revenue, costs and profit", icon: "banknote", group: "control" },
  { route: "/optimizer", title: "AI Optimizer", blurb: "Models, routing and spend", icon: "bolt", group: "control" },
  { route: "/agents", title: "Agents", blurb: "APEX, TRINITY, NEXUS, Hermes, SENTINEL, FINANCE and specialists", icon: "person.3", group: "control" },
  { route: "/missions", title: "NEXUS missions", blurb: "Execution state and recent events", icon: "list.bullet", group: "control" },
  { route: "/release", title: "Release readiness", blurb: "The server's own checks before real, paid work", icon: "checkmark", group: "control" },
  { route: "/notifications", title: "Notifications", blurb: "Alerts and device registration", icon: "bell", group: "control" },
  { route: "/security", title: "Security and session", blurb: "Unlock, session and sign out", icon: "lock", group: "control" },
  { route: "/coverage", title: "Server coverage", blurb: "Which server features this app uses", icon: "checklist", group: "control" },
  { route: "/selling", title: "What we sell", blurb: "Every product and offer, its price, its state and where it is sold", icon: "bag", group: "business" },
  { route: "/learning", title: "What APEX has learned", blurb: "Lessons from verified outcomes, and the changes they suggest", icon: "brain.head.profile", group: "intelligence" },
  { route: "/how", title: "How TRI works", blurb: "What APEX does on its own and what waits for you", icon: "checklist", group: "control" },
  { route: "/departments", title: "Departments", blurb: "Marketing, branding, YouTube and the rest, against the server", icon: "square.grid.2x2", group: "business" },
  { route: "/revenue", title: "Revenue", blurb: "Businesses, offers and opportunities", icon: "chart.line.uptrend.xyaxis", group: "business" },
  { route: "/growth", title: "Growth", blurb: "Prospects, pilots and unit economics", icon: "leaf", group: "business" },
  { route: "/ventures", title: "Ventures", blurb: "New business pilots and their safety state", icon: "sparkles", group: "business" },
  { route: "/markets", title: "Markets and pipeline", blurb: "Where TRI may sell, what a customer costs, and the first-sale pilot", icon: "globe", group: "business" },
  { route: "/wealth", title: "Wealth centre", blurb: "Milestones, readiness, playbooks and forecast against actual", icon: "chart.pie", group: "business" },
  { route: "/catalogue", title: "Catalogue and channels", blurb: "Business types, brands, marketplaces and sample products", icon: "bag", group: "business" },
  { route: "/venture-rules", title: "Venture rules", blurb: "Licences, services, schedules and what is switched on", icon: "doc.text", group: "business" },
  { route: "/quant-desk", title: "Quant desk", blurb: "Risk limits, brokers, desk routines and the division account", icon: "shield", group: "business" },
  { route: "/ghl", title: "GoHighLevel", blurb: "What the CRM connection supports", icon: "link", group: "business" },
  { route: "/inbox", title: "Inbox", blurb: "Conversations from connected channels", icon: "tray", group: "business" },
  { route: "/products", title: "Products and KDP", blurb: "Digital products and publishing projects", icon: "book", group: "business" },
  { route: "/quant", title: "Quant", blurb: "Paper trading only: simulated results", icon: "chart.bar", group: "business" },
  { route: "/personal", title: "Personal HQ", blurb: "Goals, decisions and ideas, apart from business", icon: "person.circle", group: "personal" },
  { route: "/memory", title: "My Life Brain", blurb: "What TRI remembers, and why", icon: "brain.head.profile", group: "personal" },
  { route: "/review", title: "Weekly review", blurb: "Where things stand across the workspace", icon: "calendar", group: "intelligence" },
  { route: "/skills", title: "Skills and automation", blurb: "Skill Factory, workflows and schedules", icon: "hammer", group: "creative" },
  { route: "/youtube", title: "YouTube", blurb: "Production plans", icon: "video", group: "creative" },
];

export const destinationsIn = (group: Destination["group"]) => destinations.filter((d) => d.group === group);
