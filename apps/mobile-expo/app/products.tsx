import { View } from "react-native";

import { EmptyLine, Group, Loadable, Records, Row, Scoped, Screen, Section, T } from "@/components/tri";
import { shortHash } from "@/lib/tri/approvals";
import { humanize, money } from "@/lib/tri/format";
import { tr } from "@/lib/tri/i18n";
import type { TKdpPackage } from "@/lib/tri/schemas";
import { useTri } from "@/lib/tri/TriProvider";
import { useResource } from "@/lib/tri/useResource";

/** One print package as the server built it: what was checked, what failed, and what is still done by hand. */
function PackageCard({ pkg }: { pkg: TKdpPackage }) {
  const done = pkg.checklist.filter((c) => c.done).length;
  return (
    <View className="mb-item">
      <Group>
        <Row title={pkg.metadata.title} detail={pkg.metadata.subtitle || undefined} status={pkg.preflight.passed ? "Preflight passed" : "Preflight failed"} tone={pkg.preflight.passed ? "good" : "bad"} />
        {pkg.preflight.errors.map((error) => <Row key={`e-${error}`} title={error} status="Blocks the upload" tone="bad" />)}
        {pkg.preflight.warnings.map((warning) => <Row key={`w-${warning}`} title={warning} status="Warning" tone="warn" />)}
        <Row title="Pages" value={String(pkg.specs.pageCount)} />
        <Row title="Files checked byte by byte" value={String(pkg.files.length)} />
        <Row title="Upload steps done by hand" value={`${done} / ${pkg.checklist.length}`} />
        <Row title="Royalty per copy, quoted" detail="A quote from the price list. Not money earned." value={money(pkg.royaltyQuote.royaltyPerUnitMinor, pkg.royaltyQuote.currency)} />
        <Row title="Package fingerprint" detail={tr("Built {when}", { when: pkg.generatedAt.slice(0, 10) })} value={shortHash(pkg.manifestSha256)} last />
      </Group>
    </View>
  );
}

function Products({ workspaceId }: { workspaceId: string }) {
  const { api } = useTri();
  const products = useResource(`products:${workspaceId}`, (signal) => api.products(workspaceId, { signal }));
  const kdp = useResource(`kdp:${workspaceId}`, (signal) => api.kdpProjects(workspaceId, { signal }));

  const packages = useResource(`kdp-packages:${workspaceId}`, (signal) => api.kdpPackages(workspaceId, { signal }));

  return (
    <Screen refreshing={products.refreshing} onRefresh={() => { products.refresh(); kdp.refresh(); packages.refresh(); }}>
      <T variant="display">Products and publishing</T>
      <T variant="caption" className="mt-inline">Nothing is published or listed for sale without your approval.</T>

      <Section title="Publishing projects" note="Books prepared for Kindle Direct Publishing.">
        <Loadable resource={kdp} rows={2}>{({ projects }) => <Records records={projects} empty="No publishing project yet. Ask APEX to start one." />}</Loadable>
      </Section>

      <Section title="Print packages" note="Files and a checklist prepared for a manual upload. The server never publishes a book.">
        <Loadable resource={packages} rows={3}>
          {({ packages: list }) =>
            list.length === 0 ? <EmptyLine text="No print package has been built yet." /> : <View>{list.map((pkg) => <PackageCard key={`${pkg.projectId}-${pkg.manifestSha256}`} pkg={pkg} />)}</View>
          }
        </Loadable>
      </Section>

      <Section title="Digital products">
        <Loadable resource={products} rows={2}>{({ products: list }) => <Records records={list} empty="No digital product has been created in this workspace." />}</Loadable>
      </Section>

      <Section title="Bundles">
        <Loadable resource={products} rows={1}>{({ bundles }) => <Records records={bundles ?? []} empty="No bundle has been created." />}</Loadable>
      </Section>

      <Section title="How a book moves" note="The steps every publishing project goes through, in order.">
        <Loadable resource={kdp} rows={4}>
          {({ stages }) =>
            !stages || stages.length === 0 ? <EmptyLine text="The server did not list the publishing steps." /> : (
              <Group>{stages.map((stage, index) => <Row key={stage} title={`${index + 1}. ${humanize(stage)}`} last={index === stages.length - 1} />)}</Group>
            )
          }
        </Loadable>
      </Section>
    </Screen>
  );
}

export default function ProductsScreen() {
  return <Scoped>{(workspaceId) => <Products workspaceId={workspaceId} />}</Scoped>;
}
