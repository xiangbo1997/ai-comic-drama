import type { SkillItem } from "./skills";

type Builtin = Omit<SkillItem, "enabled" | "version" | "origin">;
const github = (repository: string, revision: string) => ({
  label: repository,
  url: `https://github.com/${repository}/tree/${revision}`,
  license: "MIT",
});

const catalog: Builtin[] = [
  {
    id: "builtin-handdrawn",
    name: "手绘流程 · TinyCharts 灵感",
    description: "用手绘线条和分步高亮，解释能观察到的状态变化。",
    instructions:
      "把过程缩成三到五个可观察的状态。前一状态留下的变化要在下一状态可追踪。因果方向才画箭头，并列条件干脆并排。竖屏主图区每次高亮一处，保留过程对象及同一观察角度。用原创线条和图形；不要复制 TinyCharts 的素材或模板。",
    renderer: "handdrawn",
    source: {
      label: "TinyCharts 作者网站",
      url: "https://april-zhu.com/tinycharts/",
      license: "作者许可，免费版仅限个人非商业使用",
    },
  },
  {
    id: "builtin-teardown",
    name: "结构拆解 · teardown",
    description: "从完整外观切换到剖视和分解图，讲清零件怎么配合。",
    instructions:
      "先从完整物件指出一个疑问。锁定视角，把遮挡核心的外壳移开，沿真实装配轴依次拉出两到三个部件。拆开、运转与回装遵守相同轴线和比例。零件运动路径要随同一驱动状态变化。选择有原理资料的日常机械，示意剖视和真实产品结构应明确区分。",
    renderer: "teardown",
    source: github(
      "elvarofficial/teardown",
      "a91262ac1109051e014662d42ecb0b7bc1f113b1"
    ),
  },
  {
    id: "builtin-factory",
    name: "微缩产线 · factory-skill",
    description: "用工位、输送和积压状态，说明流水线上发生了什么。",
    instructions:
      "选一个对象，从进料一路跟到出料。每个工位只展示一种实际可见的变换。讲瓶颈时固定其他条件，对比瓶颈前的积压与瓶颈后的间歇，说明图里的队列表示什么。只有来源提供真实测量时才给出精确的产量和节拍。",
    renderer: "factory",
    source: github(
      "AirsupHQ/factory-skill",
      "9fde7554e6a30e77ea1008dec08f2ba8d8d37f27"
    ),
  },
  {
    id: "builtin-machine",
    name: "机械联动 · machine-skill",
    description: "用民用机械剖面、阶段停顿和状态对照，解释运转机制。",
    instructions:
      "选手表、普通泵或齿轮等生活机械。以一个完整周期拆出驱动、传动和结果，用一致的轴、颜色和触点位置标记联动，必要时停在关键角度。剖切或放慢用于观察，定性插画不显示虚构精度读数。",
    renderer: "machine",
    source: github(
      "AirsupHQ/machine-skill",
      "e0bd066ac5beaf48512935de2fc0f0e55636853a"
    ),
  },
  {
    id: "builtin-blueprint",
    name: "蓝图流程 · SeeCode",
    description: "用线稿和顺序描线，让观众跟住结构与流程。",
    instructions:
      "先画清对象外形和固定参照，再按阅读顺序揭示关键结构。蓝图线条用明暗区分当前与背景层，运动、材料流向及普通连线各有可辨标记。每步保留同一入口和出口，有真实前后关系时才出现方向箭头。",
    renderer: "blueprint",
    source: github(
      "Aryanutkarsh/SeeCode",
      "99252b42731e049fc1bbe093c4e508450750b0c7"
    ),
  },
  {
    id: "builtin-anatomy",
    name: "剖切与波纹 · Anatomy",
    description: "参考等距剖视和波纹槽，用同一模型对应整体和局部。",
    instructions:
      "整体画面先标出可观察的源和边界，放大镜头保持同一位置参照。讲波纹时用同一时刻的两组波前解释叠加，只对照本题相关条件。若显示读数，应与同一模型的状态对应，定性示意只保留标签或相对变化。",
    renderer: "anatomy",
    source: github(
      "wheresryan22/anatomy",
      "1482e8469b0a9e0d8cc18ea2740a01423d29ae80"
    ),
  },
  {
    id: "builtin-experiment",
    name: "观察与对照 · Anima",
    description: "从日常科学观察出发，用前后变化、对照与来源讲机制。",
    instructions:
      "选择已有公开依据的课堂级或日常科学观察，例如幼苗随光照方向变化。保留统一的时间标记和观察角度，用一项改动形成对照。分清观察到的现象与解释，标明动画中的时间压缩和示意尺度。",
    renderer: "experiment",
    source: github(
      "Garinmckayl/anima",
      "ae5e5f98050cef7a7fb4cfdee3b4e3cc104e6f8b"
    ),
  },
];

export const SCIENCE_SKILL_CATALOG: SkillItem[] = catalog.map((item) => ({
  ...item,
  origin: "builtin",
  enabled: false,
  version: 0,
}));
