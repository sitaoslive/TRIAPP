import { type ReactNode, useState } from "react";
import { Modal, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { tr } from "@/lib/tri/i18n";
import { recordDetail, recordKey, recordStatus, recordTitle } from "@/lib/tri/records";
import { cn } from "@/lib/utils";

import { DataSheet, Group, Row } from "./Blocks";
import { ActionButton } from "./Buttons";
import { EmptyLine } from "./Loadable";
import { T } from "./T";

type Rec = Record<string, unknown>;

/** Every field the server sent for one record, shown as it is. */
export function DetailSheet({ title, record, onClose, children }: { title: string; record: Rec | null; onClose: () => void; children?: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={record !== null} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable accessibilityRole="button" accessibilityLabel={tr("Close")} onPress={onClose} className="flex-1 bg-black/70" />
      <View className="max-h-[80%] rounded-t-hero border-t-hairline border-border bg-background" style={{ paddingBottom: insets.bottom + 16 }}>
        <ScrollView contentContainerStyle={{ padding: 20, gap: 12 }}>
          <T variant="title">{title}</T>
          {record ? <DataSheet data={record} /> : null}
          {children}
          <ActionButton label="Close" kind="quiet" onPress={onClose} />
        </ScrollView>
      </View>
    </Modal>
  );
}

/** A short set of server records; tapping one shows everything the server sent for it. */
export function Records({ records, empty, limit = 6 }: { records: Rec[]; empty: string; limit?: number }) {
  const [open, setOpen] = useState<{ title: string; record: Rec } | null>(null);
  if (records.length === 0) return <EmptyLine text={empty} />;
  const shown = records.slice(0, limit);
  return (
    <View>
      <Group>
        {shown.map((record, index) => {
          const title = recordTitle(record, index);
          return (
            <Row
              key={recordKey(record, index)}
              title={title}
              detail={recordDetail(record, title)}
              status={recordStatus(record)}
              last={index === shown.length - 1}
              onPress={() => setOpen({ title, record })}
            />
          );
        })}
      </Group>
      {records.length > shown.length ? <T variant="caption" className="mt-stack">{tr("Showing {a} of {b}.", { a: shown.length, b: records.length })}</T> : null}
      <DetailSheet title={open?.title ?? ""} record={open?.record ?? null} onClose={() => setOpen(null)} />
    </View>
  );
}

/** One row of a long list, so the rows still read as one surface. */
export function ListRow({ index, count, children }: { index: number; count: number; children: ReactNode }) {
  return (
    <View className={cn("overflow-hidden bg-card", index === 0 && "rounded-t-card", index === count - 1 && "rounded-b-card")}>{children}</View>
  );
}
