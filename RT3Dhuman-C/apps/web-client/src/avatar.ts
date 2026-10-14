/**
 * 渲染执行层(§8):程序化卡通占位形象"博小知"。
 * 占位模型先行、形象后期热替换(产品说明:占位模型并行开发策略)。
 * 四层驱动(§7.1):口型层(独占嘴部通道)/情感层/动作层/微动作层。
 * 消费规则:声卡播放游标是口型帧消费的唯一主时钟。
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { ActionCmdPayload, BSWeights, EmotionId, FaceFramePayload } from '@rt3d/protocol';
import { EMOTION_TO_BS, VISEME_SMOOTHING } from '@rt3d/protocol';

interface JointPose {
  headX?: number; headY?: number; headZ?: number;
  torsoX?: number;
  lShZ?: number; lShX?: number; lElbow?: number;
  rShZ?: number; rShX?: number; rElbow?: number;
  /** 前臂摆动幅度(挥手) */
  waveAmp?: number;
}

interface ActionDef {
  pose: JointPose;
  attack_ms: number;
  hold_ms: number;
  release_ms: number;
}

/** 动作库 v1 的渲染端实现(动作元数据为母版,此处是 Web 档适配,§7.2) */
const ACTION_DEFS: Record<string, ActionDef> = {
  idle_breath: { pose: {}, attack_ms: 400, hold_ms: 0, release_ms: 400 },
  listen_lean: { pose: { torsoX: 0.08, headX: 0.1, headZ: 0.06 }, attack_ms: 300, hold_ms: 2500, release_ms: 400 },
  nod_affirm: { pose: { headX: 0.35 }, attack_ms: 180, hold_ms: 120, release_ms: 220 },
  open_palm: { pose: { rShZ: -0.85, rShX: -0.45, rElbow: -0.7 }, attack_ms: 350, hold_ms: 900, release_ms: 450 },
  point_left: { pose: { lShZ: 1.25, lShX: -0.35, lElbow: 0.25, headY: 0.35 }, attack_ms: 320, hold_ms: 2200, release_ms: 400 },
  point_right: { pose: { rShZ: -1.25, rShX: -0.35, rElbow: -0.25, headY: -0.35 }, attack_ms: 320, hold_ms: 2200, release_ms: 400 },
  point_screen: { pose: { rShZ: -1.05, rShX: -0.55, rElbow: -0.2, headY: -0.5 }, attack_ms: 320, hold_ms: 2500, release_ms: 400 },
  invite_screen: { pose: { rShZ: -0.7, rShX: -0.5, rElbow: -0.5, headY: -0.4 }, attack_ms: 350, hold_ms: 1800, release_ms: 400 },
  wave_welcome: { pose: { rShZ: -2.2, rElbow: -0.9, waveAmp: 0.5 }, attack_ms: 300, hold_ms: 1600, release_ms: 450 },
  wave_farewell: { pose: { rShZ: -2.2, rElbow: -0.9, waveAmp: 0.5, headZ: 0.08 }, attack_ms: 300, hold_ms: 1800, release_ms: 450 },
  think_chin: { pose: { rShZ: -0.35, rShX: -1.15, rElbow: -1.9, headZ: 0.12, headX: 0.08 }, attack_ms: 350, hold_ms: 2000, release_ms: 400 },
  bow_slight: { pose: { torsoX: 0.22, headX: 0.15 }, attack_ms: 400, hold_ms: 800, release_ms: 500 },
  sorry_hand: { pose: { rShZ: -0.5, rShX: -0.9, rElbow: -1.4, headX: 0.12 }, attack_ms: 300, hold_ms: 1500, release_ms: 400 },
  emphasize_beat: { pose: { rShZ: -0.55, rShX: -0.3, rElbow: -0.6 }, attack_ms: 220, hold_ms: 300, release_ms: 300 },
  speech_to_listening: { pose: { headX: 0.08, torsoX: 0.05 }, attack_ms: 250, hold_ms: 200, release_ms: 300 },
  quirk_tilt: { pose: { headZ: 0.18 }, attack_ms: 250, hold_ms: 900, release_ms: 350 },
  quirk_hands_back: { pose: { lShZ: 0.3, rShZ: -0.3, lShX: 0.4, rShX: 0.4 }, attack_ms: 400, hold_ms: 2000, release_ms: 400 },
  quirk_bounce: { pose: {}, attack_ms: 200, hold_ms: 300, release_ms: 200 },
};

interface ActiveAction {
  def: ActionDef;
  startedAt: number;
  holdMs: number;
}

export class Avatar {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;

  private headGrp = new THREE.Group();
  private torsoGrp = new THREE.Group();
  private lShoulder = new THREE.Group();
  private rShoulder = new THREE.Group();
  private lElbowGrp = new THREE.Group();
  private rElbowGrp = new THREE.Group();
  private mouth!: THREE.Mesh;
  private lEye!: THREE.Mesh;
  private rEye!: THREE.Mesh;
  private lBrow!: THREE.Mesh;
  private rBrow!: THREE.Mesh;
  private chest!: THREE.Mesh;

  /** 口型帧缓冲(按 pts 升序);flush 即清空 */
  private frames: FaceFramePayload[] = [];
  private frameCursor = 0;
  /** 播放游标:audio 模块推进;-1 表示未在播报 */
  private playheadPts = -1;

  private emotionBase: BSWeights = {};
  private targetEmotion: BSWeights = {};

  private activeAction: ActiveAction | null = null;
  private lastBlink = 0;
  private blinkGap = 3200;
  private clock = new THREE.Clock();

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    // 高拟真渲染基线:ACES 电影色调映射 + 软阴影 + 室内环境反射
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.45;

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 50);
    // 等身构图:全身入画,脚底贴近画面底部(§11.2 显示要求)
    this.camera.position.set(0, 1.25, 3.2);
    this.camera.lookAt(0, 0.88, 0);
    this.buildLights();
    this.buildCharacter();
    this.enableShadows();
    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.animate();
  }

  private buildLights(): void {
    // 浅色展厅三点光:天光半球 + 投影主光 + 暖橙轮廓光
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xd8e0e8, 0.5));
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(1.4, 3, 2.4);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = -1.2;
    key.shadow.camera.right = 1.2;
    key.shadow.camera.top = 2.2;
    key.shadow.camera.bottom = -0.2;
    key.shadow.bias = -0.0004;
    key.shadow.radius = 4;
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xf2b184, 0.8);
    rim.position.set(-2, 2, -2);
    this.scene.add(rim);
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(1.1, 48),
      new THREE.MeshStandardMaterial({ color: 0xe6ecf1, roughness: 0.95 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);
  }

  /** 角色所有不透明网格投射软阴影,增强"站在地面上"的实体感 */
  private enableShadows(): void {
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh && !(obj.material as THREE.Material).transparent && !obj.receiveShadow) {
        obj.castShadow = true;
      }
    });
  }

  private buildCharacter(): void {
    const skin = new THREE.MeshStandardMaterial({ color: 0xffd9bd, roughness: 0.55 });
    const jacket = new THREE.MeshStandardMaterial({ color: 0x2b6c8c, roughness: 0.6 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x2a1f1a, roughness: 0.4 });
    // 眼睛用清漆材质:高光点亮眼神,拟真度关键细节
    const eyeMat = new THREE.MeshPhysicalMaterial({ color: 0x241a15, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.1 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x35271f, roughness: 0.45 });
    const mouthMat = new THREE.MeshStandardMaterial({ color: 0x8c3b3b, roughness: 0.35 });

    // 躯干(卡通头身比约 1:2.5,头大身小更亲和)
    this.chest = new THREE.Mesh(new THREE.CapsuleGeometry(0.19, 0.3, 8, 20), jacket);
    this.chest.position.y = 0.24;
    this.torsoGrp.add(this.chest);
    this.torsoGrp.position.y = 0.66;
    this.scene.add(this.torsoGrp);

    // 腿(静态,固定点位数字人)
    const legGeo = new THREE.CylinderGeometry(0.075, 0.09, 0.6, 14);
    const legMat = new THREE.MeshStandardMaterial({ color: 0x33424f, roughness: 0.7 });
    for (const side of [-1, 1]) {
      const leg = new THREE.Mesh(legGeo, legMat);
      leg.position.set(0.11 * side, 0.32, 0);
      this.scene.add(leg);
      const shoe = new THREE.Mesh(new THREE.SphereGeometry(0.09, 14, 10), dark);
      shoe.scale.set(1.1, 0.55, 1.5);
      shoe.position.set(0.11 * side, 0.05, 0.04);
      this.scene.add(shoe);
    }

    // 手臂(肩→肘两段式)
    const upperGeo = new THREE.CapsuleGeometry(0.055, 0.26, 6, 12);
    const foreGeo = new THREE.CapsuleGeometry(0.05, 0.24, 6, 12);
    const buildArm = (side: -1 | 1, shoulder: THREE.Group, elbow: THREE.Group): void => {
      shoulder.position.set(0.22 * side, 0.44, 0);
      const upper = new THREE.Mesh(upperGeo, jacket);
      upper.position.y = -0.17;
      shoulder.add(upper);
      elbow.position.y = -0.34;
      const fore = new THREE.Mesh(foreGeo, jacket);
      fore.position.y = -0.15;
      elbow.add(fore);
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.062, 14, 12), skin);
      hand.position.y = -0.3;
      elbow.add(hand);
      shoulder.add(elbow);
      this.torsoGrp.add(shoulder);
    };
    buildArm(-1, this.lShoulder, this.lElbowGrp);
    buildArm(1, this.rShoulder, this.rElbowGrp);

    // 围巾(IP 记忆点,accent 橙)
    const scarf = new THREE.Mesh(
      new THREE.TorusGeometry(0.13, 0.05, 12, 24),
      new THREE.MeshStandardMaterial({ color: 0xf2994a, roughness: 0.65 }),
    );
    scarf.position.y = 0.52;
    scarf.rotation.x = Math.PI / 2;
    this.torsoGrp.add(scarf);

    // 头部
    this.headGrp.position.y = 0.72;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 32, 24), skin);
    head.scale.set(1, 1.08, 1);
    this.headGrp.add(head);
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.25, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.46), hairMat);
    hair.position.set(0, 0.06, -0.035);
    hair.scale.set(1.02, 1.05, 1.02);
    this.headGrp.add(hair);
    // 呆毛(个性小设计)
    const ahoge = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.12, 8), hairMat);
    ahoge.position.set(0.02, 0.3, 0);
    ahoge.rotation.z = -0.4;
    this.headGrp.add(ahoge);

    const eyeGeo = new THREE.SphereGeometry(0.038, 16, 12);
    const highlightGeo = new THREE.SphereGeometry(0.011, 8, 8);
    const highlightMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 });
    this.lEye = new THREE.Mesh(eyeGeo, eyeMat);
    this.lEye.position.set(-0.085, 0.02, 0.21);
    this.rEye = new THREE.Mesh(eyeGeo, eyeMat);
    this.rEye.position.set(0.085, 0.02, 0.21);
    for (const eye of [this.lEye, this.rEye]) {
      const sparkle = new THREE.Mesh(highlightGeo, highlightMat);
      sparkle.position.set(0.012, 0.014, 0.032);
      eye.add(sparkle);
    }
    this.headGrp.add(this.lEye, this.rEye);

    const browGeo = new THREE.BoxGeometry(0.075, 0.014, 0.02);
    this.lBrow = new THREE.Mesh(browGeo, hairMat);
    this.lBrow.position.set(-0.085, 0.095, 0.225);
    this.rBrow = new THREE.Mesh(browGeo, hairMat);
    this.rBrow.position.set(0.085, 0.095, 0.225);
    this.headGrp.add(this.lBrow, this.rBrow);

    // 嘴(椭球,scale 承载口型通道)
    this.mouth = new THREE.Mesh(new THREE.SphereGeometry(0.05, 18, 12), mouthMat);
    this.mouth.position.set(0, -0.095, 0.205);
    this.mouth.scale.set(1, 0.28, 0.4);
    this.headGrp.add(this.mouth);

    // 腮红
    const blushMat = new THREE.MeshBasicMaterial({ color: 0xff9d8a, transparent: true, opacity: 0.35 });
    for (const side of [-1, 1]) {
      const blush = new THREE.Mesh(new THREE.CircleGeometry(0.035, 16), blushMat);
      blush.position.set(0.13 * side, -0.045, 0.207);
      this.headGrp.add(blush);
    }
    this.torsoGrp.add(this.headGrp);
  }

  private resize(): void {
    const canvas = this.renderer.domElement;
    const { clientWidth: w, clientHeight: h } = canvas.parentElement!;
    this.renderer.setSize(w, h, false);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  // ---------- 外部接口 ----------

  /** 接收一批口型帧(face.frames) */
  pushFrames(frames: FaceFramePayload[]): void {
    this.frames.push(...frames);
    this.frames.sort((a, b) => a.pts_ms - b.pts_ms);
  }

  /** 声卡播放游标推进(audio 模块每帧调用);null=停止播报 */
  setPlayhead(pts: number | null): void {
    this.playheadPts = pts ?? -1;
    if (pts === null) this.frameCursor = 0;
  }

  setEmotion(id: EmotionId, intensity: number): void {
    const base = EMOTION_TO_BS[id] ?? {};
    const scaled: BSWeights = {};
    for (const [k, v] of Object.entries(base)) scaled[k as keyof BSWeights] = (v as number) * (0.5 + intensity * 0.8);
    this.targetEmotion = scaled;
  }

  playAction(cmd: ActionCmdPayload): void {
    const def = ACTION_DEFS[cmd.action];
    if (!def) return;
    this.activeAction = { def, startedAt: performance.now(), holdMs: cmd.hold_ms ?? def.hold_ms };
  }

  /** 打断:清口型帧队列、动作队列,150–300ms 过渡回倾听位(§4.3) */
  flush(): void {
    this.frames = [];
    this.frameCursor = 0;
    this.playheadPts = -1;
    this.activeAction = { def: ACTION_DEFS.speech_to_listening, startedAt: performance.now(), holdMs: 200 };
  }

  // ---------- 帧循环 ----------

  private currentFaceWeights(): BSWeights {
    if (this.playheadPts < 0 || this.frames.length === 0) return {};
    // 顺序游标 + 容错回退
    if (this.frameCursor >= this.frames.length || this.frames[this.frameCursor].pts_ms > this.playheadPts + 200) {
      this.frameCursor = 0;
    }
    while (
      this.frameCursor + 1 < this.frames.length &&
      this.frames[this.frameCursor + 1].pts_ms <= this.playheadPts
    ) {
      this.frameCursor++;
    }
    const frame = this.frames[this.frameCursor];
    // 超出缓冲窗(>500ms 差距)视为无帧
    if (Math.abs(frame.pts_ms - this.playheadPts) > 500) return {};
    return frame.bs;
  }

  private applyFace(dt: number): void {
    const viseme = this.currentFaceWeights();
    // 情感层平滑趋近
    for (const k of new Set([...Object.keys(this.emotionBase), ...Object.keys(this.targetEmotion)])) {
      const key = k as keyof BSWeights;
      const cur = this.emotionBase[key] ?? 0;
      const tgt = this.targetEmotion[key] ?? 0;
      const next = cur + (tgt - cur) * Math.min(1, dt * 6);
      if (next < 0.001) delete this.emotionBase[key];
      else this.emotionBase[key] = next;
    }
    const w = (k: keyof BSWeights): number => (viseme[k] ?? 0) + (this.emotionBase[k] ?? 0);

    // 口型:独占 jaw/mouth 通道;笑容与口型共存衰减(§7.1)
    const jaw = Math.min(1, w('jawOpen'));
    const smileRaw = (w('mouthSmileLeft') + w('mouthSmileRight')) / 2;
    const smile = this.playheadPts >= 0 ? smileRaw * VISEME_SMOOTHING.smile_coexist_decay : smileRaw;
    const pucker = Math.min(1, w('mouthPucker') + w('mouthFunnel') * 0.6);
    const stretch = (w('mouthStretchLeft') + w('mouthStretchRight')) / 2;
    const close = w('mouthClose');

    this.mouth.scale.y = Math.max(0.1, 0.16 + jaw * 1.15 - close * 0.1);
    this.mouth.scale.x = Math.max(0.35, 1 + stretch * 0.5 + smile * 0.35 - pucker * 0.55);
    this.mouth.scale.z = 0.4 + pucker * 0.3;
    this.mouth.position.y = -0.095 - jaw * 0.02 + smile * 0.012;

    // 眉眼
    const browUp = w('browInnerUp') * 0.6 + (w('browOuterUpLeft') + w('browOuterUpRight')) * 0.2;
    const browDown = (w('browDownLeft') + w('browDownRight')) / 2;
    const browY = 0.095 + browUp * 0.03 - browDown * 0.02;
    this.lBrow.position.y = browY;
    this.rBrow.position.y = browY;
    this.lBrow.rotation.z = browDown * 0.3 - w('browInnerUp') * 0.15;
    this.rBrow.rotation.z = -browDown * 0.3 + w('browInnerUp') * 0.15;

    // 眨眼(微动作层)+ eyeWide/Squint
    const now = performance.now();
    let blink = 0;
    if (now - this.lastBlink > this.blinkGap) {
      const t = (now - this.lastBlink - this.blinkGap) / 150;
      blink = t < 1 ? Math.sin(t * Math.PI) : 0;
      if (t >= 1) {
        this.lastBlink = now;
        this.blinkGap = 2600 + Math.random() * 2600;
      }
    }
    const wide = (w('eyeWideLeft') + w('eyeWideRight')) / 2;
    const squint = (w('eyeSquintLeft') + w('eyeSquintRight')) / 2;
    const eyeScaleY = Math.max(0.08, 1 - blink - squint * 0.4 + wide * 0.25);
    this.lEye.scale.y = eyeScaleY;
    this.rEye.scale.y = eyeScaleY;
  }

  private applyBody(dt: number): void {
    const t = performance.now();
    // 目标姿态(动作层)
    let pose: JointPose = {};
    let waveAmp = 0;
    if (this.activeAction) {
      const { def, startedAt, holdMs } = this.activeAction;
      const elapsed = t - startedAt;
      const total = def.attack_ms + holdMs + def.release_ms;
      if (elapsed >= total) {
        this.activeAction = null;
      } else {
        let k: number;
        if (elapsed < def.attack_ms) k = elapsed / def.attack_ms;
        else if (elapsed < def.attack_ms + holdMs) k = 1;
        else k = 1 - (elapsed - def.attack_ms - holdMs) / def.release_ms;
        k = k * k * (3 - 2 * k); // smoothstep
        pose = Object.fromEntries(Object.entries(def.pose).map(([key, v]) => [key, (v as number) * k])) as JointPose;
        waveAmp = (def.pose.waveAmp ?? 0) * k;
      }
    }

    // 微动作层:呼吸/重心微移(永续)
    const breath = Math.sin(t / 640) * 0.012;
    const sway = Math.sin(t / 2100) * 0.015;
    this.chest.scale.setScalar(1 + breath);

    const damp = Math.min(1, dt * 8);
    const ease = (obj: THREE.Object3D, axis: 'x' | 'y' | 'z', target: number): void => {
      obj.rotation[axis] += (target - obj.rotation[axis]) * damp;
    };
    ease(this.torsoGrp, 'x', pose.torsoX ?? 0);
    this.torsoGrp.rotation.z += (sway - this.torsoGrp.rotation.z) * damp;
    ease(this.headGrp, 'x', (pose.headX ?? 0) + Math.sin(t / 1700) * 0.02);
    ease(this.headGrp, 'y', (pose.headY ?? 0) + Math.sin(t / 2300) * 0.03);
    ease(this.headGrp, 'z', pose.headZ ?? 0);
    ease(this.lShoulder, 'z', pose.lShZ ?? 0.06);
    ease(this.lShoulder, 'x', pose.lShX ?? 0.04);
    ease(this.lElbowGrp, 'x', pose.lElbow ?? 0);
    ease(this.rShoulder, 'z', pose.rShZ ?? -0.06);
    ease(this.rShoulder, 'x', pose.rShX ?? 0.04);
    const waveOsc = waveAmp > 0 ? Math.sin(t / 90) * waveAmp : 0;
    ease(this.rElbowGrp, 'x', pose.rElbow ?? 0);
    this.rElbowGrp.rotation.z += (waveOsc - this.rElbowGrp.rotation.z) * damp;
  }

  private animate = (): void => {
    requestAnimationFrame(this.animate);
    const dt = Math.min(0.05, this.clock.getDelta());
    this.applyFace(dt);
    this.applyBody(dt);
    this.renderer.render(this.scene, this.camera);
  };
}
