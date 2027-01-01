import { beforeEach, expect, it, vi } from "vitest";
import { readIdea, saveIdea, startWith, takeStart } from "@/lib/home-idea";

let saved: Map<string, string>;
beforeEach(() => {
  saved = new Map();
  vi.stubGlobal("sessionStorage", {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => void saved.set(k, v),
    removeItem: (k: string) => void saved.delete(k),
  });
});

it("开始创作只交给对应的新会话，并且只取一次", () => {
  saveIdea("女儿回老家卖房");
  expect(readIdea()).toBe("女儿回老家卖房");
  expect(startWith("new-1", "女儿回老家卖房")).toBe(true);
  expect(readIdea()).toBe("");
  expect(takeStart("new-2")).toBe("");
  expect(takeStart("new-1")).toBe("女儿回老家卖房");
  expect(takeStart("new-1")).toBe("");
});

it("浏览器禁用会话存储时不报错，也不清掉输入", () => {
  vi.stubGlobal("sessionStorage", {
    getItem: () => null,
    setItem: () => {
      throw Error("denied");
    },
    removeItem: () => undefined,
  });
  expect(startWith("new-1", "故事")).toBe(false);
  expect(takeStart("new-1")).toBe("");
});
