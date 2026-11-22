import { useState } from "react";
import { createRoot } from "react-dom/client";
import { SettingsPanel } from "@/app/(dashboard)/editor/[id]/components/SettingsPanel";
import { PreviewPlayer } from "@/components/preview-player";
import type { ScenePreview } from "@/types";
import {
  IMPACT_KEYFRAMES_CSS,
  getMotionAnimationCss,
} from "@/components/preview-impact-css";
import "@/app/globals.css";

const scenes: ScenePreview[] = [
  {
    id: "dual-media",
    order: 0,
    duration: 15,
    imageUrl:
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+cB9kAAAAASUVORK5CYII=",
    videoUrl: "/legacy-video.mp4",
    audioUrl: null,
    dialogue: null,
    narration: null,
  },
];

function Fixture() {
  const [strategy, setStrategy] = useState<"full" | "hybrid" | "motion">(
    "full"
  );
  return (
    <main>
      <SettingsPanel
        style="anime"
        aspectRatio="9:16"
        onStyleChange={() => {}}
        onAspectRatioChange={() => {}}
        renderStrategy={strategy}
        onRenderStrategyChange={setStrategy}
      />
      <output aria-label="已保存出片模式">{strategy}</output>
      <section aria-label="双素材预览" style={{ height: 480 }}>
        <PreviewPlayer
          scenes={scenes}
          aspectRatio="9:16"
          renderStrategy={strategy}
        />
      </section>
      <style>{IMPACT_KEYFRAMES_CSS}</style>
      <div
        data-testid="pan-stage"
        style={{
          width: 300,
          height: 500,
          overflow: "hidden",
          position: "relative",
        }}
      >
        <div
          data-testid="pan-image"
          style={{
            width: "100%",
            height: "100%",
            background: "red",
            animation: getMotionAnimationCss("panLeft", 10),
          }}
        />
      </div>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Fixture />);
