export interface PlanningModel {
  id: string;
  selectedModel: string | null;
  isDefault?: boolean;
  provider: { category: string };
}

/** undefined代表尚未手选；显式清空后不再自动带入默认，避免轮询改写用户决定。 */
export function resolvePlanningModel(
  models: readonly PlanningModel[],
  category: string,
  choice: string | undefined
): string {
  if (choice !== undefined) return choice;
  return (
    models.find(
      (model) =>
        model.provider.category === category &&
        model.isDefault &&
        model.selectedModel?.trim()
    )?.id ?? ""
  );
}

export function renderPlanBlockers(input: {
  models: readonly PlanningModel[];
  scriptId: string;
  scriptDirty: boolean;
  renderMode: "video" | "motion";
  image: string;
  video: string;
  tts: string;
  ttsEnabled: boolean;
  budget: number;
  busy: boolean;
}): Array<{ key: string; message: string }> {
  const blockers: Array<{ key: string; message: string }> = [];
  if (input.busy)
    blockers.push({ key: "busy", message: "正在处理上一步操作，请稍候。" });
  if (!input.scriptId)
    blockers.push({
      key: "script",
      message:
        "还没有已保存的脚本：请先填写或导入脚本，再点击「保存为新版本」。",
    });
  else if (input.scriptDirty)
    blockers.push({
      key: "script",
      message: "脚本有未保存的修改，请先点击「保存为新版本」。",
    });
  const checkModel = (
    key: string,
    category: string,
    id: string,
    label: string
  ) => {
    const model = input.models.find(
      (item) => item.id === id && item.provider.category === category
    );
    const message = !id
      ? `请选择${label}模型。`
      : !model
        ? `所选${label}模型已不可用，请重新选择。`
        : !model.selectedModel?.trim()
          ? `所选${label}配置尚未指定模型，请在 AI 模型设置中补全。`
          : null;
    if (message) blockers.push({ key, message });
  };
  checkModel("image", "IMAGE", input.image, "图片");
  if (input.renderMode === "video")
    checkModel("video", "VIDEO", input.video, "视频");
  if (input.ttsEnabled) checkModel("tts", "TTS", input.tts, "配音");
  if (
    !Number.isInteger(input.budget) ||
    input.budget < 0 ||
    input.budget > 100000
  )
    blockers.push({
      key: "budget",
      message: "站内积分上限须为 0–100000 的整数。",
    });
  return blockers;
}
