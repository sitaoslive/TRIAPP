import type { AndroidSymbol, SFSymbol } from "expo-symbols";

// The five principal destinations. Both tab layouts (phones and the browser preview) map over this one list.
export const accent = "#ff6a00";
export const accentTint = "#3a1f0a";

export interface TabDef {
  name: string; title: string;
  sf: { default: SFSymbol; selected: SFSymbol };
  md: AndroidSymbol; web: AndroidSymbol;
}

export const tabs: TabDef[] = [
  { name: "index", title: "Home", sf: { default: "sun.max", selected: "sun.max.fill" }, md: "light_mode", web: "light_mode" },
  { name: "apex", title: "APEX", sf: { default: "waveform", selected: "waveform" }, md: "graphic_eq", web: "graphic_eq" },
  { name: "workspaces", title: "Businesses", sf: { default: "square.grid.2x2", selected: "square.grid.2x2.fill" }, md: "grid_view", web: "grid_view" },
  { name: "studio", title: "Studio", sf: { default: "paintpalette", selected: "paintpalette.fill" }, md: "palette", web: "palette" },
  { name: "control", title: "Control", sf: { default: "shield", selected: "shield.fill" }, md: "shield", web: "shield" },
];
