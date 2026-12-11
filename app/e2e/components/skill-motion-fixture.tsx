import { createRoot } from "react-dom/client";
import { useState } from "react";
import { SkillMotion } from "@/components/short-video/skill-motion";
import type { SkillMotionRenderer } from "@/components/short-video/skill-motion-scenes";
import "@/app/globals.css";

const options: SkillMotionRenderer[] = [
  "handdrawn",
  "teardown",
  "factory",
  "machine",
  "blueprint",
  "anatomy",
  "experiment",
];

function Fixture() {
  const [renderer, setRenderer] = useState<SkillMotionRenderer>("handdrawn");
  return (
    <main className="mx-auto max-w-2xl space-y-3 p-3">
      <label>
        示例类型
        <select
          value={renderer}
          onChange={(event) =>
            setRenderer(event.currentTarget.value as SkillMotionRenderer)
          }
        >
          {options.map((value) => (
            <option key={value}>{value}</option>
          ))}
        </select>
      </label>
      <SkillMotion renderer={renderer} />
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<Fixture />);
