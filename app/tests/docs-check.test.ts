import { expect, it } from "vitest";
import {
  findEnv,
  findRoutes,
  findTables,
  missingFromDocs,
} from "../scripts/docs-check.mjs";

it("接口、数据表和环境变量都写进了模块文档", () => {
  // 先确认扫描本身有效，避免目录变动后空列表被误当成“全部覆盖”。
  expect(findRoutes()).toContain("/api/projects/[id]/video-edit");
  expect(findTables()).toEqual(expect.arrayContaining(["User", "VideoBoard"]));
  expect(findEnv()).toEqual(
    expect.arrayContaining(["DATABASE_URL", "VIDEO_BOARD_CONCURRENCY"])
  );
  expect(missingFromDocs()).toEqual({ 接口: [], 数据表: [], 环境变量: [] });
});
