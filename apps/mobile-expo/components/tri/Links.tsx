import { router } from "expo-router";

import type { Destination } from "@/lib/tri/destinations";

import { Group, Row } from "./Blocks";

/** Where a main section leads: one row per destination. */
export function Links({ items }: { items: Destination[] }) {
  return (
    <Group>
      {items.map((d, index) => (
        <Row key={d.route} icon={d.icon} title={d.title} detail={d.blurb} last={index === items.length - 1} onPress={() => router.push(d.route as never)} />
      ))}
    </Group>
  );
}
