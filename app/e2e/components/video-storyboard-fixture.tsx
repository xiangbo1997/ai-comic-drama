import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  StoryboardIntake,
  StoryboardShotAssets,
  useVideoStoryboard,
} from "@/app/(dashboard)/editor/[id]/components/StoryboardIntake";
import { ProductionPromptPreflight } from "@/components/storyboard/ProductionPromptPreflight";
import { useState } from "react";
import "@/app/globals.css";

function EditorFixture() {
  const [visible, setVisible] = useState(true);
  const workspace = useVideoStoryboard("video", () => {});
  const shot = workspace.query.data?.shots[0];
  const set = workspace.query.data?.assetSet ?? null;
  if (location.search === "?preflight")
    return (
      <ProductionPromptPreflight
        projectId="video"
        sceneId="scene"
        configId="muse"
        revision="1"
        busy={false}
        onChoose={() => {}}
      />
    );

  return (
    <main>
      <StoryboardIntake
        workspace={workspace}
        visible={visible}
        setVisible={setVisible}
        sourceLink={{ scope: "standalone:test", version: 1, episodeId: "1" }}
        suggestedAssetSet="set-1"
      />
      {shot && (
        <section className="p-4">
          <StoryboardShotAssets
            shot={shot}
            assetSet={set}
            busy={workspace.mutation.isPending}
            openIntake={() => setVisible(true)}
            onSave={(selectedIds) =>
              workspace.mutation.mutateAsync({
                action: "references",
                sceneId: shot.sceneId,
                assetSetId: set?.id,
                selectedIds,
              })
            }
          />
        </section>
      )}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider
    client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
  >
    <EditorFixture />
  </QueryClientProvider>
);
