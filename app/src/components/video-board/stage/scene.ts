import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import {
  angle,
  lift,
  lookSpot,
  sensor,
  type DirectorStage,
  type Pose,
  type StageCamera,
  type StageFrame,
  type StageProp,
} from "@/lib/director-stage";

const RAD = Math.PI / 180;
const MODEL = "/stage/mannequin.glb";
const BACKDROP = 0xd9dce2;
/** person 给人看，pillar 给视频模型看：假人容易被模型照着拍进成片。 */
export type Figure = "person" | "pillar";
export type StageView = "camera" | "space" | "front" | "side";

type Loaded = { scene: THREE.Group; clips: Map<string, THREE.AnimationClip> };
let model: Promise<Loaded> | undefined;
function loadModel() {
  model ??= new GLTFLoader().loadAsync(MODEL).then(
    (gltf) => ({
      scene: gltf.scene,
      clips: new Map(gltf.animations.map((clip) => [clip.name, clip])),
    }),
    (error) => {
      // 下次打开再试，不能一直记着这次失败。
      model = undefined;
      throw error;
    }
  );
  return model;
}

type Body = {
  root: THREE.Group;
  person?: THREE.Object3D;
  pillar: THREE.Group;
  head?: THREE.Object3D;
  mixer?: THREE.AnimationMixer;
  action?: THREE.AnimationAction;
  pose?: string;
  /** 动作本来的脖子和头。动作没变时不会重写骨头，扭头前要先放回来。 */
  rest?: THREE.Quaternion[];
  color: string;
  paint: THREE.MeshStandardMaterial;
};

const box = (
  w: number,
  h: number,
  d: number,
  material: THREE.Material,
  x = 0,
  y = 0,
  z = 0
) => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y + h / 2, z);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
};
const plain = (color: number) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.9 });

/** 家具都是方块拼的，背面朝 z 负方向。 */
function furniture({ shape, w, h, d }: StageProp) {
  const group = new THREE.Group();
  const wood = plain(0xb9a58c);
  const soft = plain(0xaab2bf);
  const pale = plain(0xf2f3f5);
  const dark = plain(0x6c727d);
  const add = (...items: THREE.Object3D[]) => group.add(...items);
  if (shape === "bed")
    add(
      box(w, h * 0.55, d, wood),
      box(w * 0.96, h * 0.45, d * 0.96, pale, 0, h * 0.55, 0.02),
      box(w * 0.7, 0.1, d * 0.16, soft, 0, h, -d * 0.38),
      box(w, h * 0.9, 0.06, wood, 0, h * 0.5, -d / 2)
    );
  else if (shape === "sofa")
    add(
      box(w, 0.42, d, soft),
      box(w, h - 0.3, d * 0.25, soft, 0, 0.3, -d * 0.375),
      box(0.16, 0.6, d, soft, -w / 2 + 0.08),
      box(0.16, 0.6, d, soft, w / 2 - 0.08)
    );
  else if (shape === "chair") {
    add(
      box(w, 0.06, d, wood, 0, 0.42),
      box(w, h - 0.5, 0.05, wood, 0, 0.5, -d / 2 + 0.03)
    );
    for (const x of [-1, 1])
      for (const z of [-1, 1])
        add(
          box(0.05, 0.42, 0.05, wood, x * (w / 2 - 0.04), 0, z * (d / 2 - 0.04))
        );
  } else if (shape === "table") {
    add(box(w, 0.06, d, wood, 0, h - 0.06));
    for (const x of [-1, 1])
      for (const z of [-1, 1])
        add(
          box(
            0.07,
            h - 0.06,
            0.07,
            wood,
            x * (w / 2 - 0.08),
            0,
            z * (d / 2 - 0.08)
          )
        );
  } else if (shape === "door")
    add(
      box(w, h, d * 0.6, wood),
      box(0.05, 0.05, d * 1.8, dark, w * 0.38, h * 0.47)
    );
  else if (shape === "window") {
    const glass = new THREE.MeshStandardMaterial({
      color: 0xbcd7ee,
      transparent: true,
      opacity: 0.55,
    });
    const rim = 0.06;
    add(
      box(w - rim, h - rim, d * 0.3, glass, 0, rim / 2),
      box(w, rim, d, pale),
      box(w, rim, d, pale, 0, h - rim),
      box(rim, h, d, pale, -w / 2 + rim / 2),
      box(rim, h, d, pale, w / 2 - rim / 2),
      box(rim / 2, h, d, pale)
    );
  } else if (shape === "car") {
    add(
      box(w, h * 0.42, d, soft, 0, h * 0.16),
      box(w * 0.86, h * 0.42, d * 0.5, dark, 0, h * 0.58, -d * 0.04)
    );
    for (const x of [-1, 1])
      for (const z of [-1, 1]) {
        const wheel = new THREE.Mesh(
          new THREE.CylinderGeometry(h * 0.2, h * 0.2, 0.2, 20),
          dark
        );
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set((x * w) / 2, h * 0.2, z * d * 0.32);
        add(wheel);
      }
  } else if (shape === "cabinet")
    add(box(w, h, d, wood), box(0.02, h * 0.9, 0.02, dark, 0, h * 0.05, d / 2));
  else
    add(
      box(
        w,
        h,
        d,
        plain(
          { item: 0xf0c64a, wall: 0xe8e6e1, counter: 0xb9a58c }[
            shape as string
          ] ?? 0xaab2bf
        )
      )
    );
  return group;
}

/** 圆柱加白色朝向点，矮的表示坐着、蹲着。 */
function pillarOf(paint: THREE.Material) {
  const group = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.2, 0.6, 6, 20),
    paint
  );
  body.name = "body";
  body.castShadow = true;
  const face = new THREE.Mesh(
    new THREE.SphereGeometry(0.09, 16, 12),
    new THREE.MeshBasicMaterial({ color: 0xffffff })
  );
  face.name = "face";
  group.add(body, face);
  return group;
}

/**
 * 一台 3D 画面。只有一个 WebGL 画布，几个视图轮流画，再贴到页面的画布上，
 * 手机上也不会因为画布太多被系统收回。
 */
export class StageScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly world = new THREE.Scene();
  private readonly bodies = new Map<string, Body>();
  private readonly props = new Map<
    string,
    { key: string; item: THREE.Group }
  >();
  private readonly marker = new THREE.Group();
  private readonly grid: THREE.GridHelper;
  private loaded?: Loaded;

  constructor() {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      preserveDrawingBuffer: true,
    });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.world.background = new THREE.Color(BACKDROP);
    this.world.fog = new THREE.Fog(BACKDROP, 14, 40);
    this.world.add(new THREE.HemisphereLight(0xffffff, 0xaab0ba, 2.1));
    const sun = new THREE.DirectionalLight(0xffffff, 2);
    sun.position.set(3, 7, 5);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, {
      left: -8,
      right: 8,
      top: 8,
      bottom: -8,
      far: 25,
    });
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.03;
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(45, 48),
      new THREE.MeshStandardMaterial({ color: 0xc9cdd5, roughness: 1 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.grid = new THREE.GridHelper(40, 40, 0xa9afba, 0xb9bec8);
    this.grid.position.y = 0.004;
    const shell = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.2, 0.34),
      plain(0x24272e)
    );
    const lens = new THREE.Mesh(
      new THREE.ConeGeometry(0.13, 0.24, 20, 1, true),
      plain(0x3b82f6)
    );
    lens.rotation.x = -Math.PI / 2;
    lens.position.z = 0.26;
    this.marker.add(shell, lens);
    this.world.add(sun, floor, this.grid, this.marker);
  }

  async load() {
    this.loaded = await loadModel();
  }
  get ready() {
    return !!this.loaded;
  }

  private body(id: string, color: string) {
    let body = this.bodies.get(id);
    if (!body) {
      const paint = new THREE.MeshStandardMaterial({ roughness: 0.75 });
      const pillar = pillarOf(paint);
      const root = new THREE.Group();
      root.add(pillar);
      body = { root, pillar, paint, color: "" };
      this.bodies.set(id, body);
      this.world.add(root);
    }
    if (body.color !== color) {
      body.paint.color.set(color);
      body.color = color;
    }
    if (!body.person && this.loaded) {
      const person = clone(this.loaded.scene);
      const joints = new THREE.MeshStandardMaterial({
        color: 0x3a3f49,
        roughness: 0.8,
      });
      person.traverse((item) => {
        if (!(item instanceof THREE.Mesh)) return;
        item.castShadow = true;
        item.frustumCulled = false;
        item.material = /joint/iu.test(item.material.name)
          ? joints
          : body!.paint;
      });
      body.person = person;
      body.head = person.getObjectByName("Head");
      if (body.head) {
        // 假人没有五官，点两只眼睛才看得出朝哪边。
        person.updateMatrixWorld(true);
        const at = body.head.getWorldPosition(new THREE.Vector3());
        for (const side of [-1, 1]) {
          const eye = new THREE.Mesh(
            new THREE.SphereGeometry(0.016, 10, 8),
            new THREE.MeshBasicMaterial({ color: 0x1c1f26 })
          );
          eye.position.copy(
            body.head.worldToLocal(
              new THREE.Vector3(at.x + side * 0.037, at.y + 0.115, at.z + 0.104)
            )
          );
          body.head.add(eye);
        }
      }
      body.mixer = new THREE.AnimationMixer(person);
      body.root.add(person);
    }
    return body;
  }

  /** 按某一刻的摆位放好人、家具和镜头。time 是播到第几秒，用来推动作。 */
  pose(
    stage: DirectorStage,
    index: number,
    frame: StageFrame,
    time = 0,
    figure: Figure = "person"
  ) {
    const shot = stage.shots[index];
    const now = {
      ...stage,
      shots: stage.shots.map((item, i) =>
        i === index
          ? {
              ...item,
              camera: frame.camera,
              people: frame.people.map(({ id, mark }) => ({ id, from: mark })),
            }
          : item
      ),
    };
    for (const [id, body] of this.bodies)
      body.root.visible = frame.people.some((item) => item.id === id);
    for (const { id, mark } of frame.people) {
      const person = stage.people.find((item) => item.id === id);
      if (!person) continue;
      const body = this.body(id, person.color);
      body.root.position.set(mark.x, lift(stage, mark), mark.z);
      body.root.rotation.y = mark.turn * RAD;
      const pillar = figure === "pillar" || !body.person;
      body.pillar.visible = pillar;
      if (body.person) body.person.visible = !pillar;
      const low = mark.pose === "lie";
      const tall =
        person.height *
        (low
          ? 1
          : ({ sit: 0.75, sitTalk: 0.75, squat: 0.68, kneel: 0.62 }[
              mark.pose as string
            ] ?? 1));
      const shape = body.pillar.getObjectByName("body")!;
      shape.scale.set(1, tall, 1);
      shape.rotation.x = low ? Math.PI / 2 : 0;
      shape.position.y = low ? 0.2 : tall / 2;
      body.pillar
        .getObjectByName("face")!
        .position.set(0, low ? 0.38 : tall - 0.18, low ? tall * 0.35 : 0.19);
      if (body.mixer && this.loaded && !pillar) {
        body.person!.scale.setScalar(person.height / 1.83);
        this.animate(body, mark.pose, time);
        const spot = lookSpot(now, now.shots[index], mark.look);
        if (body.head && spot && !low) {
          const way =
            Math.atan2(spot.x - mark.x, spot.z - mark.z) / RAD - mark.turn;
          const turn = Math.max(-65, Math.min(65, angle(way)));
          // 只转脖子和头，身子不动。
          const neck = body.head.parent!;
          for (const [bone, part] of [
            [neck, 0.45],
            [body.head, 0.55],
          ] as const) {
            body.person!.updateMatrixWorld(true);
            const q = bone.getWorldQuaternion(new THREE.Quaternion());
            q.premultiply(
              new THREE.Quaternion().setFromAxisAngle(
                new THREE.Vector3(0, 1, 0),
                turn * part * RAD
              )
            );
            const parent = bone.parent!.getWorldQuaternion(
              new THREE.Quaternion()
            );
            bone.quaternion.copy(parent.invert().multiply(q));
          }
        }
      }
    }
    for (const [id, old] of this.props)
      if (!stage.props.some((prop) => prop.id === id)) {
        this.drop(old.item);
        this.props.delete(id);
      }
    for (const prop of stage.props) {
      const key = [prop.shape, prop.w, prop.h, prop.d].join();
      let found = this.props.get(prop.id);
      if (found?.key !== key) {
        if (found) this.drop(found.item);
        found = { key, item: furniture(prop) };
        this.props.set(prop.id, found);
        this.world.add(found.item);
      }
      const holder = prop.holder
        ? frame.people.find(({ id }) => id === prop.holder)
        : undefined;
      found.item.visible = !prop.holder || !!holder;
      if (holder) {
        const person = stage.people.find(({ id }) => id === holder.id)!;
        const { x, z, turn } = holder.mark;
        const ahead = 0.3;
        found.item.position.set(
          x + Math.sin(turn * RAD) * ahead,
          lift(stage, holder.mark) +
            person.height *
              (["sit", "sitTalk", "squat", "kneel"].includes(holder.mark.pose)
                ? 0.42
                : 0.62),
          z + Math.cos(turn * RAD) * ahead
        );
        found.item.rotation.y = turn * RAD;
        const hand =
          figure === "person" &&
          this.bodies.get(holder.id)?.person?.getObjectByName("hand_r");
        if (hand) {
          hand.updateWorldMatrix(true, false);
          hand.getWorldPosition(found.item.position);
          found.item.position.y -= prop.h;
        }
      } else {
        found.item.position.set(prop.x, prop.y ?? 0, prop.z);
        found.item.rotation.y = prop.turn * RAD;
      }
    }
    this.marker.position.set(frame.camera.x, frame.camera.y, frame.camera.z);
    this.marker.lookAt(frame.camera.tx, frame.camera.ty, frame.camera.tz);
    return shot;
  }

  private animate(body: Body, pose: Pose, time: number) {
    if (body.pose !== pose) {
      const clip = this.loaded!.clips.get(pose);
      body.mixer!.stopAllAction();
      body.action = clip && body.mixer!.clipAction(clip).play();
      body.pose = pose;
    }
    if (!body.action) return;
    const length = body.action.getClip().duration;
    // 伸手、拿东西停在手伸出去的那一刻，其他动作循环。
    const held = { reach: 0.45, pick: 0.5, lie: 0 }[pose as string];
    body.action.time = held === undefined ? time % length : held * length;
    const bones = body.head ? [body.head.parent!, body.head] : [];
    body.rest?.forEach((value, i) => bones[i].quaternion.copy(value));
    body.mixer!.update(0);
    body.rest = bones.map((bone) => bone.quaternion.clone());
  }

  private drop(item: THREE.Group) {
    this.world.remove(item);
    item.traverse((mesh) => {
      if (!(mesh instanceof THREE.Mesh)) return;
      mesh.geometry.dispose();
      mesh.material.dispose();
    });
  }

  /** 把当前摆好的画面画出来，返回的画布下次再画就会变。 */
  draw(
    view: StageView,
    width: number,
    height: number,
    camera: StageCamera,
    orbit = { turn: 35, tilt: 32, distance: 9 },
    clean = false
  ) {
    const aspect = width / height;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(width, height, false);
    this.marker.visible = view !== "camera";
    this.grid.visible = !clean;
    let eye: THREE.Camera;
    if (view === "camera") {
      const lens = new THREE.PerspectiveCamera(
        (2 * Math.atan(sensor(aspect).h / 2 / camera.mm)) / RAD,
        aspect,
        0.05,
        100
      );
      lens.position.set(camera.x, camera.y, camera.z);
      // 正俯拍时画面上方朝屋子里面。
      if (Math.hypot(camera.x - camera.tx, camera.z - camera.tz) < 0.02)
        lens.up.set(0, 0, -1);
      lens.lookAt(camera.tx, camera.ty, camera.tz);
      eye = lens;
    } else if (view === "space") {
      const lens = new THREE.PerspectiveCamera(40, aspect, 0.1, 100);
      const flat = Math.cos(orbit.tilt * RAD) * orbit.distance;
      lens.position.set(
        Math.sin(orbit.turn * RAD) * flat,
        0.8 + Math.sin(orbit.tilt * RAD) * orbit.distance,
        Math.cos(orbit.turn * RAD) * flat
      );
      lens.lookAt(0, 0.8, 0);
      eye = lens;
    } else {
      const high = orbit.distance * 0.36;
      const lens = new THREE.OrthographicCamera(
        -high * aspect,
        high * aspect,
        high,
        -high,
        0.1,
        100
      );
      lens.position.set(
        view === "side" ? -30 : 0,
        high - 0.4,
        view === "side" ? 0 : 30
      );
      lens.lookAt(0, high - 0.4, 0);
      eye = lens;
    }
    const fog = this.world.fog;
    if (view === "front" || view === "side") this.world.fog = null;
    this.renderer.render(this.world, eye);
    this.world.fog = fog;
    return this.renderer.domElement;
  }

  dispose() {
    for (const { item } of this.props.values()) this.drop(item);
    for (const body of this.bodies.values()) body.mixer?.stopAllAction();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
