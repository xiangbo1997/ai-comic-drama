import { z } from "zod";

const id = z.string().min(1).max(160);
const label = z.string().trim().min(1).max(100);
const meters = z.number().finite().min(-50).max(50);
const degrees = z.number().finite().min(-720).max(720);

/** 姿势名就是人物模型里的动作名。 */
export const POSES = {
  stand: "站着",
  talk: "站着说话",
  fold: "抱着胳膊",
  phone: "打电话",
  reach: "伸手",
  pick: "从桌上拿东西",
  push: "用力推",
  sit: "坐着",
  sitTalk: "坐着说话",
  squat: "蹲着",
  kneel: "跪着",
  lie: "躺着",
  walk: "走路",
  run: "跑",
  carry: "端着走",
} as const;
export type Pose = keyof typeof POSES;
export const poseNames = Object.keys(POSES) as [Pose, ...Pose[]];

/** 家具都是代码画的方块。宽、高、深按米。 */
export const SHAPES = {
  bed: { label: "床", size: [1.5, 0.5, 2] },
  sofa: { label: "沙发", size: [2, 0.8, 0.9] },
  chair: { label: "椅子", size: [0.5, 0.9, 0.5] },
  table: { label: "桌子", size: [1.4, 0.75, 0.8] },
  counter: { label: "柜台", size: [2, 1, 0.6] },
  cabinet: { label: "柜子", size: [1, 1.9, 0.5] },
  door: { label: "门", size: [0.95, 2.1, 0.1] },
  window: { label: "窗", size: [1.4, 1.2, 0.08] },
  wall: { label: "墙", size: [4, 2.7, 0.12] },
  car: { label: "车", size: [1.8, 1.5, 4.4] },
  box: { label: "方块", size: [0.5, 0.5, 0.5] },
  item: { label: "小东西", size: [0.1, 0.1, 0.1] },
} as const;
export type Shape = keyof typeof SHAPES;
export const shapeNames = Object.keys(SHAPES) as [Shape, ...Shape[]];

export const MOVES = {
  fixed: "不动",
  push: "推近",
  pull: "拉远",
  track: "横移",
  follow: "跟着人",
  orbit: "环绕",
  rise: "升高",
  sink: "降低",
  pan: "摇镜",
} as const;
export type CameraMove = keyof typeof MOVES;
export const moveNames = Object.keys(MOVES) as [CameraMove, ...CameraMove[]];

const markSchema = z
  .object({
    x: meters,
    z: meters,
    // 0 度朝向默认机位，90 度朝右。
    turn: degrees,
    pose: z.enum(poseNames),
    // 看着谁：人物或家具的编号，或 camera。
    look: id.optional(),
  })
  .strict();
export type StageMark = z.infer<typeof markSchema>;

const personSchema = z
  .object({
    id,
    name: label,
    referenceId: id.optional(),
    color: z.string().regex(/^#[0-9a-f]{6}$/iu),
    height: z.number().min(0.5).max(2.3),
  })
  .strict();
export type StagePerson = z.infer<typeof personSchema>;

const propSchema = z
  .object({
    id,
    name: label,
    shape: z.enum(shapeNames),
    x: meters,
    y: z.number().min(0).max(10).optional(),
    z: meters,
    turn: degrees,
    w: z.number().min(0.02).max(30),
    h: z.number().min(0.02).max(20),
    d: z.number().min(0.02).max(30),
    // 拿在谁手里。拿着时跟着人走，不看自己的坐标。
    holder: id.optional(),
  })
  .strict();
export type StageProp = z.infer<typeof propSchema>;

const cameraSchema = z
  .object({
    x: meters,
    y: z.number().min(0.05).max(30),
    z: meters,
    tx: meters,
    ty: z.number().min(-5).max(30),
    tz: meters,
    mm: z.number().min(12).max(300),
  })
  .strict();
export type StageCamera = z.infer<typeof cameraSchema>;

const shotSchema = z
  .object({
    people: z
      .array(
        z.object({ id, from: markSchema, to: markSchema.optional() }).strict()
      )
      .max(20),
    camera: cameraSchema,
    move: z.enum(moveNames),
    amount: z.number().min(0.1).max(3),
  })
  .strict();
export type StageShot = z.infer<typeof shotSchema>;

export const directorStageSchema = z
  .object({
    version: z.literal(1),
    people: z.array(personSchema).max(20),
    props: z.array(propSchema).max(60),
    shots: z.array(shotSchema).min(1).max(150),
  })
  .strict();
export type DirectorStage = z.infer<typeof directorStageSchema>;
