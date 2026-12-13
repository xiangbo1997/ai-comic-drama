import { RURAL_FAMILY_DRAMA_TEMPLATE } from "./tags";
import type { WritingTagTemplate } from "./types";

const reality = (branch: string, ...labels: string[]) =>
  labels.map((label) => `world:reality:${branch}:${label}`);
const fantasy = (branch: string, ...labels: string[]) =>
  labels.map((label) => `world:imagination:${branch}:${label}`);
const under = (
  type: "conflict" | "payoff",
  branch: string,
  ...labels: string[]
) => labels.map((label) => `${type}:${branch}:${label}`);
const conflicts = (branch: string, ...labels: string[]) =>
  under("conflict", branch, ...labels);
const emotions = (branch: string, ...labels: string[]) =>
  under("payoff", branch, ...labels);
const family = (...labels: string[]) => reality("家庭伦理", ...labels);

function preset(
  slug: string,
  name: string,
  description: string,
  primaryConflictTag: string,
  tags: string[],
  options: Pick<WritingTagTemplate, "technique" | "storyPositioning"> = {}
): WritingTagTemplate {
  return {
    id: `builtin:${slug}`,
    name,
    description,
    primaryConflictTag,
    tags: [...new Set([...tags, primaryConflictTag])],
    ...options,
  };
}

export const CARE_AND_DIGNITY_TAG_TEMPLATE = preset(
  "elder-family-care-justice",
  "中老年家庭伦理·养老反击",
  "推荐模板。适用微信视频号中老年家庭伦理真人短剧、AI漫剧。",
  "conflict:family:养老照护责任",
  [
    ...family("普通家庭生活", "多代同堂", "家庭照护日常"),
    ...conflicts("wealth", "财产争夺"),
    ...conflicts("family", "子女不孝", "亲情背叛"),
    ...emotions(
      "comeback",
      "逆袭",
      "翻盘",
      "打脸",
      "小人物逆袭",
      "夺回尊严",
      "晚年逆袭"
    ),
    ...emotions("emotion", "亲情背叛", "亲情破裂", "迟来的道歉", "晚年陪伴"),
    ...emotions(
      "release",
      "憋屈受气",
      "当面反击",
      "恶人遭报",
      "真相大白",
      "讨回公道",
      "扬眉吐气"
    ),
    ...emotions("suspense", "证据反转", "利益反转", "意外真相", "悬念追更"),
    ...emotions("healing", "母爱催泪", "老人心酸", "尊严与和解"),
  ],
  {
    technique: "live_drama",
    storyPositioning:
      "母亲晚年遭遇亲情背叛，通过合法方式拿回财产与生活主动权，最终重新获得尊严。以具体行为开场，安排人物利益对抗，由证据推动反转。用动作与对白表现情绪，每场都有结果，每集结尾留钩子。现实逻辑和法律常识须自洽。",
  }
);

export const BUILTIN_WRITING_TAG_TEMPLATES: WritingTagTemplate[] = [
  CARE_AND_DIGNITY_TAG_TEMPLATE,
  preset(
    "FAMILY-001",
    "中老年家庭伦理·房产养老反击",
    "FAMILY-001 · 推荐配置。以房产权益和养老照护为主线的中老年家庭伦理真人短剧。",
    "conflict:family:养老照护责任",
    [
      ...family("普通家庭生活", "家庭照护日常", "多代同堂"),
      ...conflicts("wealth", "财产争夺"),
      ...conflicts("relationship", "亲情背叛"),
      ...conflicts("revenge", "证据揭露"),
      ...emotions("comeback", "逆袭", "翻盘", "打脸", "小人物逆袭", "人生重启"),
      ...emotions(
        "release",
        "憋屈受气",
        "当面反击",
        "恶人遭报",
        "讨回公道",
        "真相大白"
      ),
      ...emotions("healing", "母爱催泪", "晚年尊严"),
      ...emotions("suspense", "证据反转", "意外真相", "悬念追更"),
    ],
    {
      technique: "live_drama",
      storyPositioning:
        "主线围绕养老照护责任与婆媳矛盾展开。房产归属、财产争夺与继承竞争带动现实利益对抗，亲情背叛迫使母亲主动反击，证据揭露推动旧账清算。开篇用可见的具体行动挑明冲突，交代房产、养老分工和证据的来由与可核对范围。按因果安排连续反击与打脸，引出母爱、晚年尊严和情感升华。每集先兑现阶段结果，结尾留出由此引发的钩子。",
    }
  ),
  preset(
    "elder-family",
    "中老年家庭伦理",
    "从养老日常与家庭分工建立关系主线。",
    "conflict:family:养老照护责任",
    [
      ...family("养老生活", "多代同堂"),
      ...conflicts("family", "代际观念冲突"),
      ...emotions("emotion", "晚年陪伴", "代际理解", "迟来的道歉"),
    ]
  ),
  preset(
    "in-laws",
    "婆媳矛盾",
    "围绕家庭边界、分工与理解推动变化。",
    "conflict:family:婆媳矛盾",
    [
      ...family("婆媳相处", "多代同堂"),
      ...conflicts("power", "家庭话语权"),
      ...emotions("emotion", "婆媳关系反转", "迟来的道歉"),
      ...emotions("healing", "尊严与和解"),
    ]
  ),
  preset(
    "care-and-property",
    "养老与财产争夺",
    "交代财产归属、照护成本与家庭承诺。",
    "conflict:wealth:财产争夺",
    [
      ...family("养老生活", "家庭财产分配"),
      ...conflicts("family", "养老照护责任"),
      ...emotions("comeback", "夺回尊严"),
      ...emotions("release", "讨回公道"),
      ...emotions("suspense", "证据反转"),
    ]
  ),
  preset(
    "wealthy-family",
    "豪门家族争斗",
    "把继承条件、控制权和家族关系写进同一主线。",
    "conflict:wealth:继承竞争",
    [
      ...reality("豪门家族", "家族企业", "家族内斗"),
      ...conflicts("power", "企业控制权"),
      ...emotions("suspense", "利益反转", "证据反转"),
      ...emotions("release", "身份揭晓"),
    ]
  ),
  preset(
    "city-romance-comeback",
    "都市情感逆袭",
    "通过失信后的选择和生活重建写成长。",
    "conflict:relationship:夫妻信任危机",
    [
      ...reality("都市情感", "婚姻危机", "情感背叛"),
      ...conflicts("growth", "摆脱依赖"),
      ...emotions("comeback", "重新掌控人生", "夺回尊严"),
      ...emotions("healing", "遗憾与释怀"),
    ]
  ),
  preset(
    "rural-family",
    "乡村家庭伦理",
    "围绕村庄日常、家庭关系与现实利益。",
    "conflict:family:家庭偏心",
    [
      ...reality("乡村社会", "农村家庭", "农村养老"),
      ...conflicts("family", "家庭照护分工不公"),
      ...emotions("emotion", "代际理解"),
      ...emotions("comeback", "夺回尊严"),
      ...emotions("healing", "温情守护"),
    ]
  ),
  preset(
    "cultivation",
    "玄幻修仙逆袭",
    "用清楚的修炼规则、代价与阶段目标推动升级。",
    "conflict:growth:能力突破",
    [
      ...fantasy("玄幻修仙", "修仙宗门", "修炼升级"),
      ...conflicts("survival", "资源争夺"),
      ...emotions("comeback", "废柴崛起", "逆风翻盘"),
      ...emotions("suspense", "伏笔揭晓"),
    ]
  ),
  preset(
    "city-system",
    "都市系统爽文",
    "交代系统任务和能力边界，用结果兑现成长。",
    "conflict:growth:规则挑战",
    [
      ...fantasy("系统世界", "任务系统", "经营系统"),
      ...fantasy("都市幻想", "都市异能"),
      ...emotions("comeback", "小人物逆袭", "开挂人生"),
      ...emotions("tension", "限时危机"),
    ]
  ),
  preset(
    "rebirth-revenge",
    "重生复仇",
    "让重生信息改变选择，用可信证据与结果兑现。",
    "conflict:revenge:旧账清算",
    [
      "world:history:武侠与穿越:重生古代",
      ...conflicts("revenge", "证据揭露"),
      ...emotions("suspense", "证据反转", "伏笔揭晓"),
      ...emotions("release", "真相大白"),
    ]
  ),
  preset(
    "work-comeback",
    "职场逆袭",
    "以具体任务、业绩证据与职场规则推动反击。",
    "conflict:power:职位争夺",
    [
      ...reality("职场行业", "职场晋升", "职场竞争"),
      ...conflicts("wealth", "利益分配不公"),
      ...emotions("comeback", "事业崛起", "小人物逆袭"),
      ...emotions("release", "当面反击"),
    ]
  ),
  {
    ...RURAL_FAMILY_DRAMA_TEMPLATE,
    primaryConflictTag: "conflict:family:养老照护责任",
    description: "以乡村拆迁补偿与养老责任组织家庭利益冲突。",
  },
];
