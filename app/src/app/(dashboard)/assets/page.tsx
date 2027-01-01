import { AssetPage } from "@/components/assets/AssetPage";
import { AssetsHome } from "@/components/assets/AssetsHome";
import { assetCardAction } from "@/lib/assets/authoring";
import { ASSET_LIBRARIES } from "@/lib/assets/library";

export default async function AssetsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const values = await searchParams;
  const read = (key: string) => {
    const value = values[key];
    return typeof value === "string" && value ? value : undefined;
  };
  const number = Number(read("episode"));
  const episode = Number.isInteger(number) && number > 0 ? number : undefined;
  const assetId = read("assetId");
  const work = read("work");
  if (assetId)
    return (
      <AssetPage
        key={assetId}
        id={assetId}
        tab={read("tab") === "all" ? "all" : undefined}
        work={work}
        episode={episode}
        variantId={read("variant")}
        action={assetCardAction(read("action"))}
      />
    );
  const set = read("set");
  return (
    <AssetsHome
      tab={read("tab") === "all" || set ? "all" : "episode"}
      work={work}
      episode={episode}
      kind={ASSET_LIBRARIES.find(({ kind }) => kind === read("kind"))?.kind}
      query={read("q")}
      tool={set ? "sets" : read("tool")}
      set={set}
    />
  );
}
