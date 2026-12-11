export const MOTION_WIDTH = 640;
export const MOTION_HEIGHT = 360;
export const MOTION_DURATION = 6;

const TAU = 2 * Math.PI;
const INK = "#162e38";
const MINT = "#69efab";
const SKY = "#77caff";
const GOLD = "#ffcb69";

type Context = CanvasRenderingContext2D;
type Point = [number, number];
type Scene = {
  title: string;
  description: string;
  paper: string;
  ink: string;
  grid?: string;
  draw: (ctx: Context, time: number) => void;
};

function path(ctx: Context, points: Point[], color: string, width = 2) {
  ctx.beginPath();
  points.forEach(([x, y], index) => {
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.stroke();
}

function circle(
  ctx: Context,
  x: number,
  y: number,
  radius: number,
  color: string
) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

function rounded(
  ctx: Context,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  radius = 8
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = color;
  ctx.fill();
}

function label(
  ctx: Context,
  words: string,
  x: number,
  y: number,
  color: string,
  size = 16
) {
  ctx.fillStyle = color;
  ctx.font = `600 ${size}px "PingFang SC", "Microsoft YaHei", "WenQuanYi Zen Hei", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(words, x, y);
}

function arrow(ctx: Context, from: Point, to: Point, color: string, width = 2) {
  const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
  path(ctx, [from, to], color, width);
  path(
    ctx,
    [
      [to[0] - 9 * Math.cos(angle - 0.55), to[1] - 9 * Math.sin(angle - 0.55)],
      to,
      [to[0] - 9 * Math.cos(angle + 0.55), to[1] - 9 * Math.sin(angle + 0.55)],
    ],
    color,
    width
  );
}

function waterCycle(ctx: Context, time: number) {
  const water = "#789ec4";
  const evaporation = "#507398";
  const clouds = "#b7cbd5";
  const green = "#a6b878";
  circle(ctx, 139, 132, 32, "#fcbd68");
  for (let index = 0; index < 8; index++) {
    const angle = (index * TAU) / 8;
    path(
      ctx,
      [
        [139 + 39 * Math.cos(angle), 132 + 39 * Math.sin(angle)],
        [139 + 49 * Math.cos(angle), 132 + 49 * Math.sin(angle)],
      ],
      "#bb7437",
      2
    );
  }
  ctx.beginPath();
  ctx.moveTo(306, 286);
  ctx.lineTo(405, 182);
  ctx.quadraticCurveTo(421, 160, 440, 181);
  ctx.lineTo(527, 264);
  ctx.lineTo(575, 287);
  ctx.closePath();
  ctx.fillStyle = green;
  ctx.fill();
  path(
    ctx,
    [
      [306, 286],
      [405, 182],
      [425, 170],
      [444, 184],
      [527, 264],
      [575, 287],
    ],
    "#5f754d",
    3
  );
  rounded(ctx, 87, 268, 485, 35, water, 17);
  for (let y = 279; y < 299; y += 10) {
    ctx.beginPath();
    ctx.moveTo(111, y);
    for (let x = 112; x < 553; x += 2) {
      ctx.lineTo(x, y + Math.sin(x / 9 + (time * TAU) / 3) * 2);
    }
    ctx.strokeStyle = "#a9c9de";
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  rounded(ctx, 254, 119, 176, 45, clouds, 22);
  circle(ctx, 296, 121, 30, clouds);
  circle(ctx, 358, 111, 38, clouds);
  circle(ctx, 398, 131, 30, clouds);
  arrow(ctx, [225, 250], [269, 165], evaporation, 3);
  arrow(ctx, [433, 153], [473, 234], evaporation, 3);
  for (let index = 0; index < 5; index++) {
    const progress = (time / 2 + index / 5) % 1;
    circle(
      ctx,
      190 + progress * 51 + Math.sin(progress * TAU) * 6,
      252 - progress * 82,
      3.5,
      evaporation
    );
    const x = 448 + index * 10 - progress * 15;
    const y = 166 + progress * 90;
    path(
      ctx,
      [
        [x + 4, y - 8],
        [x, y],
      ],
      "#426d9c",
      3
    );
  }
  label(ctx, "蒸发", 195, 193, INK);
  label(ctx, "凝结成云", 341, 143, INK);
  label(ctx, "降水", 508, 208, INK);
  label(ctx, "汇入水体", 330, 323, INK);
}

function flashlight(ctx: Context, time: number) {
  const spread = (1 - Math.cos((time * TAU) / MOTION_DURATION)) / 2;
  const sections = [
    {
      base: 234,
      offset: -118,
      width: 49,
      name: "灯头",
      fill: "#587788",
      face: "#8db2bc",
    },
    {
      base: 265,
      offset: -62,
      width: 19,
      name: "灯珠",
      fill: "#977836",
      face: GOLD,
    },
    {
      base: 330,
      offset: 9,
      width: 117,
      name: "电池",
      fill: "#35886a",
      face: MINT,
    },
    {
      base: 410,
      offset: 85,
      width: 122,
      name: "外壳",
      fill: "#506675",
      face: "#9db5bd",
    },
  ];
  const center = 207;
  ctx.setLineDash([4, 7]);
  path(
    ctx,
    [
      [66, center],
      [577, center],
    ],
    "#54747e",
    2
  );
  ctx.setLineDash([]);
  for (const [index, section] of sections.entries()) {
    const x = section.base + section.offset * spread;
    const radius = index === 1 ? 32 : 46;
    const back = x + section.width / 2;
    const front = x - section.width / 2;
    const gradient = ctx.createLinearGradient(
      0,
      center - radius,
      0,
      center + radius
    );
    gradient.addColorStop(0, section.face);
    gradient.addColorStop(0.35, section.fill);
    gradient.addColorStop(1, "#172d38");
    ctx.fillStyle = gradient;
    ctx.fillRect(front, center - radius, section.width, radius * 2);
    ctx.beginPath();
    ctx.ellipse(back, center, radius * 0.38, radius, 0, 0, TAU);
    ctx.fillStyle = section.fill;
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(front, center, radius * 0.38, radius, 0, 0, TAU);
    ctx.fillStyle = section.face;
    ctx.fill();
    if (index !== 2) {
      ctx.beginPath();
      ctx.ellipse(front - 1, center, radius * 0.27, radius * 0.72, 0, 0, TAU);
      ctx.fillStyle = index === 1 ? "#ffeeb4" : "#193542";
      ctx.fill();
    }
    const labelX = 128 + index * 128;
    const labelY = index % 2 === 0 ? 126 : 286;
    path(
      ctx,
      [
        [labelX, labelY + (index % 2 === 0 ? 14 : -14)],
        [front, center],
      ],
      "#83b3bb",
      1.4
    );
    label(ctx, section.name, labelX, labelY, "#e5f6ed");
  }
}

function packingLine(ctx: Context, time: number) {
  // 箱子进入封口机前打开，离开后封口，单一位置同时决定外观与行进阶段。
  rounded(ctx, 64, 245, 512, 51, "#23464c", 20);
  rounded(ctx, 64, 237, 512, 36, "#4e6875", 17);
  const rollerOffset = (time / MOTION_DURATION) * 96;
  for (let index = 0; index < 16; index++) {
    const x = 82 + ((index * 31 + rollerOffset) % 478);
    path(
      ctx,
      [
        [x, 245],
        [x + 10, 266],
      ],
      "#7ca0a4",
      3
    );
  }
  for (const x of [164, 463]) {
    rounded(ctx, x, 287, 20, 31, "#294b54");
    path(
      ctx,
      [
        [x - 8, 318],
        [x + 28, 318],
      ],
      "#48727b",
      5
    );
  }
  for (let i = 0; i < 4; i++) {
    const x = 68 + ((i * 125 + (time / MOTION_DURATION) * 500) % 500);
    const packed = x > 354;
    rounded(ctx, x - 21, 205, 44, 35, packed ? "#bd7b3d" : "#de9f5f", 2);
    if (packed) {
      path(
        ctx,
        [
          [x, 206],
          [x, 236],
        ],
        GOLD,
        5
      );
    } else {
      path(
        ctx,
        [
          [x - 21, 205],
          [x - 30, 194],
        ],
        GOLD,
        4
      );
      path(
        ctx,
        [
          [x + 23, 205],
          [x + 30, 193],
        ],
        GOLD,
        4
      );
    }
  }
  rounded(ctx, 268, 117, 106, 80, "#284d58", 10);
  rounded(ctx, 277, 131, 88, 45, "#38716f", 8);
  rounded(ctx, 268, 166, 14, 76, "#274954", 4);
  rounded(ctx, 360, 166, 14, 76, "#274954", 4);
  circle(ctx, 320, 151, 6, Math.sin((time * TAU) / 1.5) > 0 ? MINT : "#526e6b");
  label(ctx, "封口机", 320, 101, "#e4f2ec");
  label(ctx, "开盖纸箱", 145, 156, "#e4f2ec");
  label(ctx, "封箱出料", 490, 156, "#e4f2ec");
  arrow(ctx, [92, 291], [132, 291], MINT);
  arrow(ctx, [510, 291], [550, 291], MINT);
}

function pistonPump(ctx: Context, time: number) {
  const angle = (TAU * time) / 3;
  const crankX = 455 + Math.cos(angle) * 36;
  const crankY = 229 + Math.sin(angle) * 36;
  const pistonX = crankX - Math.sqrt(124 ** 2 - (crankY - 229) ** 2);
  const intaking = Math.sin(angle) < 0;
  const cycle = (time % 1.5) / 1.5;
  rounded(ctx, 102, 181, 255, 96, "#506576");
  rounded(ctx, 116, 199, 243, 61, "#172d38");
  rounded(ctx, 116, 201, pistonX - 116, 57, "#366984", 2);
  path(
    ctx,
    [
      [133, 197],
      [133, 148],
      [86, 148],
    ],
    "#497e97",
    15
  );
  path(
    ctx,
    [
      [168, 197],
      [168, 121],
      [210, 121],
    ],
    "#497e97",
    15
  );
  if (intaking) {
    arrow(ctx, [91, 148], [127, 148], SKY, 3);
    circle(ctx, 133, 153 + 40 * cycle, 4, SKY);
  } else {
    arrow(ctx, [174, 121], [206, 121], MINT, 3);
    circle(ctx, 168, 191 - 64 * cycle, 4, MINT);
  }
  circle(ctx, 455, 229, 68, "#293f4b");
  circle(ctx, 455, 229, 53, "#162e39");
  path(
    ctx,
    [
      [455, 229],
      [crankX, crankY],
    ],
    GOLD,
    11
  );
  path(
    ctx,
    [
      [pistonX, 229],
      [crankX, crankY],
    ],
    "#a8bcc2",
    10
  );
  rounded(ctx, pistonX - 9, 196, 18, 67, "#a8bcc2", 3);
  circle(ctx, crankX, crankY, 10, GOLD);
  circle(ctx, 455, 229, 5, "#829ba5");
  label(ctx, "进水", 87, 127, intaking ? SKY : "#a8bcc2");
  label(ctx, "出水", 217, 104, intaking ? "#a8bcc2" : MINT);
  label(ctx, "活塞往复", 257, 295, "#e2f0ec");
  label(ctx, "曲柄旋转", 462, 322, "#e2f0ec");
}

function gear(
  ctx: Context,
  x: number,
  y: number,
  radius: number,
  teeth: number,
  angle: number,
  color: string
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  const points: Point[] = [];
  for (let index = 0; index < teeth * 4; index++) {
    const theta = (index * TAU) / (teeth * 4);
    const distance =
      index % 4 === 1 || index % 4 === 2 ? radius + 6 : radius - 6;
    points.push([distance * Math.cos(theta), distance * Math.sin(theta)]);
  }
  path(ctx, [...points, points[0]], color, 2.4);
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.72, 0, TAU);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.stroke();
  path(
    ctx,
    [
      [-radius / 2, 0],
      [radius / 2, 0],
    ],
    color,
    2
  );
  path(
    ctx,
    [
      [0, -radius / 2],
      [0, radius / 2],
    ],
    color,
    2
  );
  circle(ctx, 0, 0, 6, color);
  ctx.restore();
}

function gears(ctx: Context, time: number) {
  const turn = (time / MOTION_DURATION) * TAU * 2;
  gear(ctx, 239, 201, 76, 24, -turn / 2, SKY);
  gear(ctx, 353, 201, 38, 12, turn + TAU / 48, GOLD);
  ctx.setLineDash([5, 7]);
  path(
    ctx,
    [
      [143, 201],
      [424, 201],
    ],
    "#527898",
    1.5
  );
  ctx.setLineDash([]);
  arrow(ctx, [267, 111], [208, 111], SKY, 2.5);
  arrow(ctx, [326, 139], [381, 139], GOLD, 2.5);
  label(ctx, "从动轮 · 24 齿", 232, 300, SKY);
  label(ctx, "主动轮 · 12 齿", 403, 265, GOLD);
  label(ctx, "小轮转两圈 · 大轮反向转一圈", 320, 332, "#d2e7f3");
}

function umbrella(ctx: Context, time: number) {
  const openness = (1 - Math.cos((time * TAU) / MOTION_DURATION)) / 2;
  const angle = 0.18 + openness * 1.19;
  const pivotY = 109;
  const jointOffset = 88 * Math.sin(angle);
  const middleY = pivotY + 88 * Math.cos(angle);
  // 撑杆长度固定，套环位置由伞骨铰点到中轴的距离推得。
  const collarY = middleY + Math.sqrt(103 ** 2 - jointOffset ** 2);
  path(
    ctx,
    [
      [320, pivotY],
      [320, 303],
      [332, 313],
      [351, 307],
    ],
    "#446153",
    7
  );
  rounded(ctx, 303, collarY - 6, 34, 12, "#d48445", 3);
  for (const direction of [-1, 1]) {
    const ribX = 320 + direction * 173 * Math.sin(angle);
    const ribY = pivotY + 173 * Math.cos(angle);
    const middleX = 320 + direction * jointOffset;
    const edgeX = 320 + (ribX - 320) * 0.56;
    const edgeY = pivotY + (ribY - pivotY) * 0.26;
    ctx.beginPath();
    ctx.moveTo(320, pivotY);
    ctx.quadraticCurveTo(edgeX, edgeY, ribX, ribY);
    ctx.lineTo(middleX, middleY);
    ctx.closePath();
    ctx.fillStyle = "#c2cfb4";
    ctx.fill();
    path(
      ctx,
      [
        [320, pivotY],
        [middleX, middleY],
        [ribX, ribY],
      ],
      "#406e62",
      4
    );
    path(
      ctx,
      [
        [320, collarY],
        [middleX, middleY],
      ],
      "#d48445",
      4
    );
    circle(ctx, middleX, middleY, 5, "#e5a46f");
  }
  arrow(ctx, [387, 252], [387, 180], "#a05732");
  label(ctx, "套环上推", 442, 254, "#5c422f");
  label(ctx, "撑杆带动伞骨打开", 331, 335, "#3e5246");
}

function pendulums(ctx: Context, time: number) {
  for (const [index, length] of [133, 183].entries()) {
    const x = 194 + index * 246;
    const baseY = 112;
    const period = 1.64 * Math.sqrt(length / 133);
    const angle = 0.56 * Math.cos((TAU * time) / period);
    const bobX = x + Math.sin(angle) * length;
    const bobY = baseY + Math.cos(angle) * length;
    ctx.beginPath();
    ctx.arc(x, baseY, length, Math.PI / 2 - 0.59, Math.PI / 2 + 0.59);
    ctx.strokeStyle = "#3c5a64";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    path(
      ctx,
      [
        [x - 37, baseY - 6],
        [x + 37, baseY - 6],
      ],
      "#869faf",
      5
    );
    path(
      ctx,
      [
        [x, baseY],
        [bobX, bobY],
      ],
      "#d8ebed",
      2.4
    );
    const ball = index === 0 ? GOLD : MINT;
    circle(ctx, x, baseY, 5.5, ball);
    circle(ctx, bobX, bobY, 18, ball);
    label(ctx, index === 0 ? "短绳摆" : "长绳摆", x, 321, ball);
  }
}

const scenes = {
  handdrawn: {
    title: "一滴水的旅行",
    description: "手绘风格示意水分蒸发、凝结成云与降水。",
    paper: "#f7edda",
    ink: INK,
    draw: waterCycle,
  },
  teardown: {
    title: "手电筒怎样装起来",
    description: "灯头、灯珠、电池和外壳沿装配轴分开再合拢。",
    paper: "#1b3342",
    ink: "#e5f6ed",
    grid: "#294858",
    draw: flashlight,
  },
  factory: {
    title: "纸箱怎样封口",
    description: "传送带将纸箱送进封口机，出料时纸箱已封口。",
    paper: "#193238",
    ink: "#e4f2ec",
    grid: "#274a50",
    draw: packingLine,
  },
  machine: {
    title: "往复泵怎样进水和出水",
    description: "曲柄推动活塞。活塞拉开时进水，压回时出水。",
    paper: "#1a303c",
    ink: "#e2f0ec",
    grid: "#274655",
    draw: pistonPump,
  },
  blueprint: {
    title: "两只齿轮怎样转",
    description: "小齿轮转两圈，大齿轮反向转一圈。",
    paper: "#142d47",
    ink: "#d2e7f3",
    grid: "#28486a",
    draw: gears,
  },
  anatomy: {
    title: "撑杆怎样打开雨伞",
    description: "套环上推带动撑杆，左右两侧的伞骨随之抬起。",
    paper: "#f0ede1",
    ink: "#3e5246",
    draw: umbrella,
  },
  experiment: {
    title: "摆绳长短怎样影响摆动",
    description: "两摆从同一角度释放，短绳摆完成一次来回所需的时间更短。",
    paper: "#163140",
    ink: "#d8ebed",
    grid: "#284b5a",
    draw: pendulums,
  },
} satisfies Record<string, Scene>;

export type SkillMotionRenderer = keyof typeof scenes;

export function skillMotionScene(
  renderer: SkillMotionRenderer
): Pick<Scene, "title" | "description"> {
  return scenes[renderer];
}

export function drawSkillMotion(
  canvas: HTMLCanvasElement,
  renderer: SkillMotionRenderer,
  seconds: number
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const scene: Scene = scenes[renderer];
  ctx.setTransform(
    canvas.width / MOTION_WIDTH,
    0,
    0,
    canvas.height / MOTION_HEIGHT,
    0,
    0
  );
  ctx.fillStyle = scene.paper;
  ctx.fillRect(0, 0, MOTION_WIDTH, MOTION_HEIGHT);
  if (scene.grid) {
    for (let x = 16; x < MOTION_WIDTH; x += 24)
      path(
        ctx,
        [
          [x, 79],
          [x, 344],
        ],
        scene.grid,
        1
      );
    for (let y = 83; y < 349; y += 24)
      path(
        ctx,
        [
          [16, y],
          [624, y],
        ],
        scene.grid,
        1
      );
  }
  label(ctx, scene.title, 320, 44, scene.ink, 28);
  scene.draw(ctx, seconds);
}
