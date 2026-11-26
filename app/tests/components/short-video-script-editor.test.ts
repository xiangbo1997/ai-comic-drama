import {
  createElement,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ScriptEditor } from "@/components/short-video/script-editor";
import type { SvScript } from "@/lib/short-video/contracts";

function fixture(): SvScript {
  return {
    schemaVersion: 1,
    title: "接班",
    hook: "吃饭变接班",
    premise: "猫妈妈递来耳机",
    targetDurationSec: 15,
    aspectRatio: "9:16",
    characters: [
      { key: "mother", name: "妈妈", appearance: "绿围裙橘猫" },
      { key: "son", name: "儿子", appearance: "橙卫衣黑猫" },
    ],
    shots: [
      {
        key: "s1",
        durationSec: 15,
        description: "耳机放在台上",
        imagePrompt: "单幅漫画",
        videoPrompt: "镜头推近",
        dialogue: "接个班。",
        narration: "",
        subtitle: "接个班。",
        characterKeys: ["mother"],
        speakerKey: "mother",
        speechStartSec: 0.5,
        sfxOffsetSec: 1.2,
        beat: "payoff",
        visualState: "耳机在台面上",
        motion: "panRight",
      },
    ],
    ending: "接班",
    suggestedCaption: "饭没吃，班先接",
    hashtags: [],
  };
}

type ElementProps = {
  disabled?: boolean;
  children?: ReactNode;
  label?: string;
  value?: string | number;
  onChange?: (value: unknown) => void;
  onClick?: () => void;
};
function elements(node: ReactNode): ReactElement<ElementProps>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<ElementProps>(node)) return [];
  return [node, ...elements(node.props.children)];
}
function text(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(text).join("");
  return isValidElement<ElementProps>(node) ? text(node.props.children) : "";
}
function editor(script = fixture()) {
  let current = script;
  const tree = ScriptEditor({
    value: JSON.stringify(script),
    onChange: (value) => {
      current = JSON.parse(value);
    },
    title: script.title,
    brief: "",
    disabled: false,
  });
  const field = (label: string) => {
    const result = elements(tree).find(
      (element) => element.props.label === label
    );
    if (!result) throw new Error(`Missing field ${label}`);
    return result;
  };
  const control = (label: string, type: string) => {
    const parent = elements(tree).find(
      (element) =>
        element.type === "label" && text(element.props.children).includes(label)
    );
    const result =
      parent && elements(parent).find((element) => element.type === type);
    if (!result) throw new Error(`Missing control ${label}`);
    return result;
  };
  return { tree, field, control, current: () => current };
}

describe("短视频脚本声音编辑", () => {
  it("旧脚本不改JSON即可显示角色音色、说话人和镜内时间控件", () => {
    const html = renderToStaticMarkup(
      createElement(ScriptEditor, {
        value: JSON.stringify(fixture()),
        onChange: () => {},
        title: "接班",
        brief: "",
        disabled: false,
      })
    );
    for (const label of [
      "角色1 · 配音音色",
      "自动区分角色",
      "兼容语音服务",
      "镜头1 · 说话人",
      "默认 / 旁白",
      "镜头1 · 开口时间（秒）",
      "镜头1 · 音效时间（秒）",
    ])
      expect(html).toContain(label);
    expect(html).toContain('value="mother" selected=""');
    expect(html).toContain('max="14.9"');
    expect(html.split("高级编辑")[0]).not.toContain("speechStartSec");
  });

  it("切换音色、语速和说话人只修改对应字段", () => {
    const view = editor();
    view
      .control("角色1 · 配音音色", "select")
      .props.onChange?.({ target: { value: "nova" } });
    const voiced = view.current();
    expect(voiced.characters[0].voice).toEqual({ voiceId: "nova" });
    const speedView = editor(voiced);
    speedView
      .control("角色1 · 语速", "input")
      .props.onChange?.({ target: { value: "0.8" } });
    expect(speedView.current().characters[0].voice).toEqual({
      voiceId: "nova",
      speed: 0.8,
    });
    const speakerView = editor();
    speakerView
      .control("镜头1 · 说话人", "select")
      .props.onChange?.({ target: { value: "son" } });
    expect(speakerView.current().shots[0]).toEqual({
      ...fixture().shots[0],
      speakerKey: "son",
    });
  });

  it("移除角色同时清理其说话人引用并保留全部导演信息", () => {
    const view = editor();
    const button = elements(view.tree).find(
      (element) =>
        element.type === "button" &&
        text(element.props.children).includes("移除角色1")
    );
    expect(button).toBeDefined();
    button?.props.onClick?.();
    expect(view.current().characters.map((character) => character.key)).toEqual(
      ["son"]
    );
    const original = fixture().shots[0];
    const rest = { ...original };
    delete rest.speakerKey;
    expect(view.current().shots[0]).toEqual({ ...rest, characterKeys: [] });
  });

  it("修改台词同步仍跟随台词的字幕，但保留用户独立字幕", () => {
    const view = editor();
    view.field("镜头1 · 台词").props.onChange?.("来，接班。");
    expect(view.current().shots[0].subtitle).toBe("来，接班。");
    const custom = fixture();
    custom.shots[0].subtitle = "饭还没好";
    const separate = editor(custom);
    separate.field("镜头1 · 台词").props.onChange?.("来，接班。");
    expect(separate.current().shots[0].subtitle).toBe("饭还没好");
  });

  it("清空对白时清理说话人和无口播时间，保留独立音效时间", () => {
    const view = editor();
    view.field("镜头1 · 台词").props.onChange?.("");
    expect(view.current().shots[0].speakerKey).toBeUndefined();
    expect(view.current().shots[0].speechStartSec).toBeUndefined();
    expect(view.current().shots[0].sfxOffsetSec).toBe(1.2);
    const offset = editor();
    offset
      .control("镜头1 · 开口时间（秒）", "input")
      .props.onChange?.({ target: { value: "" } });
    expect(offset.current().shots[0].speechStartSec).toBeUndefined();
  });

  it("清空声音选项不写默认值，编辑普通文本也不升级旧脚本", () => {
    const old = fixture();
    delete old.shots[0].speakerKey;
    delete old.shots[0].speechStartSec;
    delete old.shots[0].sfxOffsetSec;
    const view = editor(old);
    view.field("脚本标题").props.onChange?.("新标题");
    expect(view.current()).toEqual({ ...old, title: "新标题" });
    const voiced = fixture();
    voiced.characters[0].voice = { voiceId: "nova", speed: 0.8 };
    const voiceView = editor(voiced);
    voiceView
      .control("角色1 · 配音音色", "select")
      .props.onChange?.({ target: { value: "" } });
    expect(voiceView.current().characters[0].voice).toBeUndefined();
    const sfxView = editor();
    sfxView
      .control("镜头1 · 音效时间（秒）", "input")
      .props.onChange?.({ target: { value: "" } });
    expect(sfxView.current().shots[0].sfxOffsetSec).toBeUndefined();
  });

  it("没有内置音效的镜头不能编辑无效时间", () => {
    const hook = fixture();
    hook.shots[0].beat = "hook";
    expect(
      editor(hook).control("镜头1 · 音效时间（秒）", "input").props.disabled
    ).toBe(true);
    expect(
      editor().control("镜头1 · 音效时间（秒）", "input").props.disabled
    ).toBe(false);
  });

  it("加入旁白保留说话人并显示拆镜校验提示，不能静默改掉角色配音", () => {
    const view = editor();
    view.field("镜头1 · 旁白").props.onChange?.("儿子把碗放下。");
    expect(view.current().shots[0].speakerKey).toBe("mother");
    const html = renderToStaticMarkup(
      createElement(ScriptEditor, {
        value: JSON.stringify(view.current()),
        onChange: () => {},
        title: "接班",
        brief: "",
        disabled: false,
      })
    );
    expect(html).toContain("待补全");
    expect(html).toContain("旁白");
  });
});
