import type {
  DramaScriptArtifact,
  DramaHookDimensionReview,
} from "@/types/drama";

export function hookScript(): DramaScriptArtifact {
  return {
    filmTitle: "最后一份账本",
    genre: "家庭逆袭",
    durationSec: 20,
    aspectRatio: "9:16",
    style: "realistic",
    protagonist: "林秀兰",
    worldview: "一家即将关门的老饭店",
    logline: "林秀兰用留存单据阻止错误查封",
    hookType: "危机",
    hookPlan: {
      opening: {
        sceneIndices: [1],
        visibleConflict: "封条即将贴上店门",
        audienceQuestion: "她能否保住饭店",
        promisedPayoff: "本集证明欠款已付，阻止贴封条",
      },
      escalation: [
        {
          sceneIndex: 2,
          cause: "对方不承认欠款已结清",
          action: "她取出保管的原始收据",
          consequence: "经办人必须核对流水",
        },
      ],
      payoff: {
        sceneIndices: [3],
        observableResult: "经办人核对流水后收回封条",
        fulfillsPromise: "欠款已付得到确认，本次封门被阻止",
      },
      ending: {
        sceneIndex: 4,
        nextQuestion: "谁改过付款记录",
        causedByResult: "核对流水时发现收款账号被篡改",
      },
    },
    scenes: [
      {
        index: 1,
        title: "封门",
        description: "林秀兰的右手压住店门，封条停在门框前",
        dialogue: "先看收据。",
        narration: null,
        emotion: "fear",
        durationSec: 4,
        actionBeat: "经办人把封条移向门框，她伸手挡住",
      },
      {
        index: 2,
        title: "举证",
        description: "同一扇店门前，林秀兰左手捏住泛黄收据",
        dialogue: null,
        narration: null,
        emotion: "neutral",
        durationSec: 5,
        actionBeat: "林秀兰将原始收据递给经办人，经办人接过核对",
      },
      {
        index: 3,
        title: "解封",
        description: "经办人手中是收据和未贴出的封条",
        dialogue: "款已结清。",
        narration: null,
        emotion: "surprised",
        durationSec: 6,
        actionBeat: "经办人核对流水后收回封条，林秀兰松开压门的右手",
      },
      {
        index: 4,
        title: "新线索",
        description: "经办人把手机付款流水放在收据旁供林秀兰查看",
        dialogue: "账号被改了。",
        narration: null,
        emotion: "fear",
        durationSec: 5,
        actionBeat: "林秀兰指尖停在两份材料不一致的账号上",
      },
    ],
  };
}
export function hookVerdict() {
  const dimensions: DramaHookDimensionReview[] = [
    {
      dimension: "opening_conflict",
      score: 85,
      verdict: "PASS",
      reason: "开场可见封条与挡门动作，目标明确",
      evidence: [
        { sceneIndex: 1, field: "description", quote: "封条停在门框前" },
      ],
      suggestions: [],
    },
    {
      dimension: "causal_escalation",
      score: 85,
      verdict: "PASS",
      reason: "封门压力促成举证，经办人被迫核对",
      evidence: [
        { sceneIndex: 1, field: "actionBeat", quote: "她伸手挡住" },
        { sceneIndex: 2, field: "actionBeat", quote: "经办人接过核对" },
      ],
      suggestions: [],
    },
    {
      dimension: "promise_payoff",
      score: 85,
      verdict: "PASS",
      reason: "封门问题由核对后收回封条兑现",
      evidence: [
        { sceneIndex: 1, field: "description", quote: "封条停在门框前" },
        {
          sceneIndex: 3,
          field: "actionBeat",
          quote: "经办人核对流水后收回封条",
        },
      ],
      suggestions: [],
    },
    {
      dimension: "ending_bridge",
      score: 85,
      verdict: "PASS",
      reason: "核对导致发现账号差异，引出下集追查",
      evidence: [
        {
          sceneIndex: 3,
          field: "actionBeat",
          quote: "经办人核对流水后收回封条",
        },
        { sceneIndex: 4, field: "actionBeat", quote: "两份材料不一致的账号" },
      ],
      suggestions: [],
    },
    {
      dimension: "shootability",
      score: 85,
      verdict: "PASS",
      reason: "收据交接和持物关系可执行，台词短于预算",
      evidence: [
        { sceneIndex: 2, field: "actionBeat", quote: "将原始收据递给经办人" },
        { sceneIndex: 3, field: "dialogue", quote: "款已结清。" },
      ],
      suggestions: [],
    },
  ];
  return {
    dimensions,
    summary: "本集可理解地兑现阻止封门，再由核账结果引出新问题。",
  };
}

export function hookReferenceVerdict() {
  const verdict = hookVerdict();
  return {
    ...verdict,
    dimensions: verdict.dimensions.map((dimension) => ({
      ...dimension,
      evidence: dimension.evidence.map(
        ({ sceneIndex, field }) => `${sceneIndex}.${field}`
      ),
    })),
  };
}
