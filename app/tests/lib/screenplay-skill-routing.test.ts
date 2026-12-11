import { expect, it } from "vitest";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
import {
  selectedWritingModuleBuiltins,
  writingSkillIdsForJob,
} from "@/lib/screenplay/settings";
import type {
  WritingAction,
  WritingArtifactKind,
} from "@/lib/screenplay/types";

it.each<[WritingArtifactKind, WritingAction, string[]]>([
  ["skeleton", "skeleton", ["short-drama-story-architect"]],
  ["skeleton", "review", ["drama-story-doctor"]],
  ["skeleton", "revise", ["drama-story-doctor"]],
  ["plan", "plan", ["series-arc-planner"]],
  ["plan", "review", ["series-arc-planner"]],
  ["plan", "revise", ["series-arc-planner"]],
  ["outline", "outline", ["episode-screenplay-writer"]],
  ["beats", "beats", ["episode-screenplay-writer"]],
  ["script", "script", ["episode-screenplay-writer"]],
  ["outline", "revise", ["episode-screenplay-writer"]],
  ["script", "polish", ["episode-screenplay-writer"]],
  ["outline", "review", ["screenplay-quality-auditor"]],
  ["beats", "review", ["screenplay-quality-auditor"]],
  ["script", "review", ["screenplay-quality-auditor"]],
  ["script", "final_review", ["screenplay-quality-auditor"]],
  ["skeleton", "parse", []],
])("路由 %s/%s 对应默认 Skill", (kind, action, expected) => {
  const settings = defaultWritingSettings();
  expect(writingSkillIdsForJob(settings, kind, action)).toEqual(expected);
  settings.moduleSkills = {
    screenplay: {
      builtinIds: selectedWritingModuleBuiltins(settings, "screenplay"),
    },
  };
  expect(writingSkillIdsForJob(settings, kind, action)).toEqual(expected);
});

it("显式留空覆盖默认", () => {
  const settings = defaultWritingSettings();
  expect(writingSkillIdsForJob(settings, "skeleton", "skeleton")).toEqual([
    "short-drama-story-architect",
  ]);
  expect(writingSkillIdsForJob(settings, "script", "final_review")).toEqual([
    "screenplay-quality-auditor",
  ]);
  settings.moduleSkills = {
    story: { builtinIds: [] },
    screenplay: { builtinIds: [] },
  };
  expect(writingSkillIdsForJob(settings, "skeleton", "skeleton")).toEqual([]);
  expect(writingSkillIdsForJob(settings, "script", "script")).toEqual([]);
});

it.each(["film", "spoken_ad"] as const)("%s 沿用通用规划", (medium) => {
  const settings = defaultWritingSettings(medium);
  expect(writingSkillIdsForJob(settings, "plan", "plan")).toEqual([
    "story-continuity-planner",
  ]);
  expect(writingSkillIdsForJob(settings, "script", "script")).toEqual([]);
});
