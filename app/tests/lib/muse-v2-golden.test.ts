import { describe, expect, it } from "vitest";
import { compileMuseV2, type MuseV2Input } from "@/lib/muse-v2-compiler";
import {
  expectedEpisode11ShotIds,
  museV2Episode11Fixture,
} from "../fixtures/muse-v2-episode1-1";

const forbiddenPromptTerms = [
  "主图待核",
  "焦距待补",
  "人物待确认",
  "参考图待上传",
  "assetId",
  "mediaId",
  "数据库字段",
];

describe("Muse V2 episode 1 scene 1-1 golden conversion", () => {
  it("keeps all nine original shot ids and separates task ids", () => {
    const result = compileMuseV2(
      museV2Episode11Fixture as unknown as MuseV2Input
    );
    const shotIds = result.tasks.flatMap((task) => task.shotIds);

    expect(new Set(shotIds)).toEqual(new Set(expectedEpisode11ShotIds));
    expect(result.tasks.every((task) => task.taskId.length > 0)).toBe(true);
    expect(new Set(result.tasks.map((task) => task.taskId)).size).toBe(
      result.tasks.length
    );
  });

  it("uses mode D for S1 and preserves the single speaker and silent listeners", () => {
    const result = compileMuseV2(
      museV2Episode11Fixture as unknown as MuseV2Input
    );
    const s1 = result.tasks.find((task) => task.shotIds.includes("1-1/S1"));

    expect(s1?.mode).toBe("D");
    expect(s1?.prompt).toContain("哥，妈手术费三万，你去交吧。");
    expect(s1?.prompt).toContain("王秀兰");
    expect(s1?.prompt).toMatch(/王建国.*闭口|闭口.*王建国/u);
    expect(s1?.prompt).toMatch(/孙丽.*闭口|闭口.*孙丽/u);
    expect(s1?.prompt).toMatch(/刘桂芬.*闭口|闭口.*刘桂芬/u);
  });

  it("treats S3 as a key prop action and may split it without changing shot_id", () => {
    const result = compileMuseV2(
      museV2Episode11Fixture as unknown as MuseV2Input
    );
    const s3Tasks = result.tasks.filter((task) =>
      task.shotIds.includes("1-1/S3")
    );

    expect(s3Tasks.length).toBeGreaterThanOrEqual(1);
    expect(s3Tasks.every((task) => task.mode === "D")).toBe(true);
    expect(
      s3Tasks.every((task) => task.prompt.includes("E01.P01") === false)
    ).toBe(true);
    expect(
      s3Tasks.every((task) => task.prompt.includes("推回王秀兰胸前"))
    ).toBe(true);
    expect(
      s3Tasks.every((task) => task.shotIds.every((id) => id === "1-1/S3"))
    ).toBe(true);
  });

  it("keeps S4 director duration, generation duration and edit duration separate", () => {
    const result = compileMuseV2(
      museV2Episode11Fixture as unknown as MuseV2Input
    );
    const s4 = result.tasks.find((task) => task.shotIds.includes("1-1/S4"));

    expect(s4?.directorDuration).toBe(4777);
    expect(s4?.generationDuration).toBe(5800);
    expect(s4?.editDuration).toBe(4777);
    expect(s4?.prompt).toContain("我们攒的钱得提前还房贷。妈跟你住，你先垫。");
    expect(s4?.prompt).toMatch(/画内|口型同步/u);
  });

  it("recalculates generation timeline after the longer S4 source without changing edit timeline", () => {
    const result = compileMuseV2(
      museV2Episode11Fixture as unknown as MuseV2Input,
      { preview: true }
    );
    const s4 = result.timeline.find((item) => item.shotId === "1-1/S4");
    const s5 = result.timeline.find((item) => item.shotId === "1-1/S5");

    expect(s4).toMatchObject({
      directorStartMs: 7200,
      directorEndMs: 11977,
      generationStartMs: 7200,
      generationEndMs: 13000,
      editStartMs: 7200,
      editEndMs: 11977,
    });
    expect(s5?.generationStartMs).toBe(13000);
    expect(s5?.editStartMs).toBe(11977);
  });

  it("keeps director expected initial and ending states and does not invent observed state", () => {
    const result = compileMuseV2(
      museV2Episode11Fixture as unknown as MuseV2Input
    );
    const s1 = result.tasks.find((task) => task.shotIds.includes("1-1/S1"));

    expect(s1?.initialState).toBeTruthy();
    expect(s1?.endingState).toBeTruthy();
    expect(s1?.actualState ?? null).toBeNull();
    expect(s1?.initialState?.kind).toBe("director_expected");
    expect(s1?.endingState?.kind).toBe("director_expected");
  });

  it("does not put internal notes or field names into the final prompt", () => {
    const result = compileMuseV2(
      museV2Episode11Fixture as unknown as MuseV2Input
    );
    const prompt = result.tasks.map((task) => task.prompt).join("\n");

    for (const term of forbiddenPromptTerms) expect(prompt).not.toContain(term);
  });

  it("blocks a task when a required identity, costume, location or continuity prop image is unavailable", () => {
    const input = structuredClone(
      museV2Episode11Fixture
    ) as unknown as MuseV2Input;
    input.assets = input.assets.map((asset) =>
      asset.assetId === "character-wxl" && asset.purpose === "identity"
        ? {
            ...asset,
            mediaId: undefined,
            contentHash: undefined,
            available: false,
          }
        : asset
    );
    const result = compileMuseV2(input);

    expect(
      result.missingAssets.some((asset) => asset.assetId === "character-wxl")
    ).toBe(true);
    expect(result.tasks.some((task) => task.status !== "PASS")).toBe(true);
    expect(result.formalEligible).toBe(false);
  });

  it("allows ordinary text-only props while still listing the risk", () => {
    const input = structuredClone(
      museV2Episode11Fixture
    ) as unknown as MuseV2Input;
    input.assets = input.assets.map((asset) =>
      asset.assetId === "prop-cup-01"
        ? {
            ...asset,
            requirement: "recommended",
            mediaId: undefined,
            contentHash: undefined,
          }
        : asset
    );
    const result = compileMuseV2(input);
    const cup = result.missingAssets.find(
      (asset) => asset.assetId === "prop-cup-01"
    );

    expect(cup?.severity).toBe("recommended");
    expect(result.formalEligible).toBe(true);
  });

  it("fails when screenplay, director and Muse dialogue layers differ", () => {
    const input = structuredClone(
      museV2Episode11Fixture
    ) as unknown as MuseV2Input;
    input.shots[3].directorDialogue![0]!.text = "妈跟你住，你先垫。";
    const result = compileMuseV2(input);
    const check = result.tasks
      .find((task) => task.shotIds.includes("1-1/S4"))
      ?.checks.find((item) => item.field === "dialogue_exact");

    expect(check?.status).toBe("FAIL");
    expect(result.formalEligible).toBe(false);
  });

  it("does not authorize submission from preview output", () => {
    const result = compileMuseV2(
      museV2Episode11Fixture as unknown as MuseV2Input,
      { preview: true }
    );

    expect(result.preview).toBe(true);
    expect(result.submissionAuthorized).toBe(false);
    expect(result.formalEligible).toBe(true);
  });
});
