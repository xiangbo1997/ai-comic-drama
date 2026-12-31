import { expect, it } from "vitest";
import {
  savedStoryboardQuery,
  storyboardAssetsHref,
} from "@/lib/assets/saved-storyboard";

it("只保留分镜工作区定位，去掉集号和版本", () => {
  expect(
    savedStoryboardQuery("/storyboards?board=b1&episode=2&version=3")
  ).toBe("board=b1");
  expect(savedStoryboardQuery("writing=w1&unitKey=episode%3A1")).toBe(
    "writing=w1&unitKey=episode%3A1"
  );
  expect(savedStoryboardQuery("/storyboards?episodeId=1")).toBe(
    "board=default"
  );
  expect(savedStoryboardQuery("episodeId=1")).toBeNull();
  const href = storyboardAssetsHref("/storyboards?project=p1");
  expect(new URL(href, "https://a.test").searchParams.get("storyboard")).toBe(
    "project=p1"
  );
  expect(storyboardAssetsHref("")).toBe("/asset-creation");
});
