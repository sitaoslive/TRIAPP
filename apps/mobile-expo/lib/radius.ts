// Corner radii every control, card and hero picks from; tailwind.config.ts maps them to rounded-control / -card / -hero.
export const radius = { control: 10, card: 16, hero: 24 } as const;

// A corner inside another, inset by `inset`, stays concentric with it.
export function innerRadius(outer: number, inset: number): number {
  return Math.max(0, outer - inset);
}
