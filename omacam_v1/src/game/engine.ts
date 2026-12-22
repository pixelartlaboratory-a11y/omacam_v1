import * as THREE from "three";
import {
  CREAM,
  CAM_BTN,
  CAM_DWELL,
  EAT_Y,
  GRIP_OFF,
  HAND_BOTTOM,
  HAND_MAX,
  HAND_MIN,
  HAND_TOP,
  MIN_GAP,
  OPEN_GAP,
  SLOTS,
  SLOT_COUNT,
  SLOT_YAW,
  SOY_BOWL,
  SUSHI_H,
  SUSHI_LEN,
  SUSHI_SCALE,
  TIP_R,
  TRAY_CX,
  TRAY_HALF_D,
  TRAY_HW,
  TRAY_TOP,
  TRAY_Z,
  VIEW_BOTTOM,
  VIEW_TOP,
  VIEW_X,
  innerProfile,
} from "./constants";
import {
  buildBowl,
  buildChopstick,
  buildGround,
  buildRest,
  buildRipple,
  buildSushi,
  buildTray,
  disposeTree,
  SUSHI_INFO,
  SUSHI_KINDS,
  type SushiKind,
} from "./models";
import { Sfx } from "./audio";

/** what happened in the game: the notes of the practice follow these */
export type GameEvent = "move" | "grab" | "dip" | "eat" | "start";

export interface EngineCallbacks {
  onEvent(e: GameEvent): void;
  /** the camera button was pressed: the camera display comes up, or goes away */
  onCam(on: boolean): void;
}

export type InputMode = "none" | "mouse" | "hand";

/** idle: nothing yet. ready: the game is there, the chopsticks lie aside. playing: the chopsticks are in the hand */
type Phase = "idle" | "ready" | "playing";
type ItemState = "spawn" | "rest" | "held" | "return" | "eating" | "gone";

interface Sushi {
  id: number;
  kind: SushiKind;
  slot: number;
  group: THREE.Group;
  mainMat: THREE.MeshLambertMaterial;
  topMat: THREE.MeshLambertMaterial;
  riceBase: THREE.Color;
  topBase: THREE.Color;
  state: ItemState;
  /** where it lies on the tray (world) */
  home: { x: number; y: number; z: number };
  /** the size of the grip window (world units, already scaled up) */
  len: number;
  h: number;
  /** where it is drawn (world) */
  x: number;
  y: number;
  z: number;
  /** held: where the chopsticks hold it (the chopsticks' plane) and the depth it is drawn at */
  cx: number;
  cy: number;
  zh: number;
  off: number;
  gripOff: number;
  yaw: number;
  yawT: number;
  yaw0: number;
  tilt: number;
  /** a size factor, for the way in and the way out */
  sc: number;
  t: number;
  dur: number;
  from: { x: number; y: number; z: number };
  dist: number;
  // the soy sauce
  inSoy: boolean;
  dipT: number;
  soy: number;
  dipped: boolean;
  /** a dipped sushi that still drips: time left, the length of the whole drip, the next drop in, x last frame, wipe sound timer */
  drip: { t: number; T: number; acc: number; px: number; snd: number; touching: boolean } | null;
}

interface Stick {
  group: THREE.Group;
  side: -1 | 1;
  x: number;
  y: number;
  z: number;
  th: number;
  /** where it lies before the game starts */
  asideP: THREE.Vector3;
  asideQ: THREE.Quaternion;
}

/** something the chopsticks can take hold of: a sushi */
interface Cand {
  s: Sushi;
  x: number;
  y0: number;
  y1: number;
  len: number;
}

const UP = new THREE.Vector3(0, 1, 0);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const damp = (dt: number, rate: number) => 1 - Math.exp(-rate * dt);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (k: number) => k * k * (3 - 2 * k);
const outBack = (k: number) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2);
};

const CLOSE_SPEED = 4.2;
const OPEN_SPEED = 7;
const ZEN_TAP_MS = 260;
const CLAP_PERIOD = 0.19; // seconds per snap
const CLAP_SNAPS = 3;
const CLAP_OPEN = 1.0; // how far the tips open between two snaps

const RICE_SOY = new THREE.Color("#B58850");
const TOP_SOY = new THREE.Color("#1C0D06");

// the view: a camera that looks a little down on the tray
const CAM_DIST = 36;
const CAM_EL = THREE.MathUtils.degToRad(28);
const CAM_TARGET_Y = (VIEW_BOTTOM + VIEW_TOP) / 2;
/** of the extra height a tall window shows, the share that goes above the top of the view */
const viewTopShare = (aspect: number) => 0.15 + 0.35 * clamp((1.5 - aspect) / 0.7, 0, 1); // a tall (phone) window: centred

export class GameEngine {
  private container: HTMLElement;
  private cb: EngineCallbacks;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(24, 1, 0.5, 300);
  private raf = 0;
  private last = 0;
  private t = 0;
  private ro: ResizeObserver;
  private disposed = false;
  /** the share of the screen height (from the top) above which the chopsticks can go: the hand covers this part */
  private bandFrac = 0.7;

  readonly sfx = new Sfx();

  private sticks: Stick[] = [];
  private items: Sushi[] = [];
  private carried: Sushi | null = null;
  private nextId = 1;
  /** seconds until a new sushi appears in a slot that was emptied (-1: the slot is taken) */
  private slotTimer: number[] = Array.from({ length: SLOT_COUNT }, () => -1);
  private recent: SushiKind[] = [];
  private lastEaten: SushiKind | null = null;

  private soyGroup: THREE.Group;
  private soyShake = 0;
  private ripples: { mesh: THREE.Mesh; life: number; max: number }[] = [];
  /** sauce drops: 0 = unused, 1 = a bead swelling on the bottom of a sushi, 2 = falling */
  private drops: {
    mesh: THREE.Mesh;
    mat: THREE.MeshLambertMaterial;
    state: 0 | 1 | 2;
    vx: number;
    vy: number;
    item: Sushi | null;
    ox: number;
    oz: number;
    t: number;
    hang: number;
    base: number;
    mini: boolean;
    lastX: number;
  }[] = [];
  private stains: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; life: number; size: number; age: number }[] = [];
  private perf = { acc: 0, n: 0, slow: 0, fast: 0 };
  private pr = 2;
  private prMax = 2;
  /** adaptive resolution: lowers the render scale on slow devices */
  adaptive = true;

  // the camera button: the chopsticks held over it for 3 seconds show / hide the camera display
  private camOn = false;
  private camBtn = { dwell: 0, locked: false, tick: 0 };
  /** where the hand really is, after the bowl: the sticks and the sushi in them cannot go through its walls */
  private eff = { x: 0, y: 5 };
  private innerPts = innerProfile(SOY_BOWL);

  /** the decorative chopstick clap (right click / a fist): 3 fast snaps */
  private clap = { t: -1, snaps: 0 };

  private hand = { x: 0, y: 5, vx: 0, vy: 0 };
  private gap = OPEN_GAP;
  private pull = 0;
  private travel = 0;
  private moved = false;
  /** 0: the chopsticks lie aside ... 1: they are in the hand */
  private act = 0;

  phase: Phase = "idle";
  private mode: InputMode = "none";
  private tapped = false;

  // mouse
  private zen = { tx: 0, ty: 4, has: false, down: false, held: false, latched: false, t0: 0, suppressUp: false };
  private lastPointer: { x: number; y: number } | null = null;
  // hand (camera)
  private handFist = false;
  private handGap = OPEN_GAP;
  private curledAt = 0;

  private tmpV = new THREE.Vector3();
  private tmpQ = new THREE.Quaternion();
  private tmpP = new THREE.Vector3();

  constructor(container: HTMLElement, cb: EngineCallbacks, opts: { lowPower: boolean }) {
    this.container = container;
    this.cb = cb;

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.prMax = Math.min(window.devicePixelRatio || 1, opts.lowPower ? 1.5 : 2);
    this.pr = this.prMax;
    this.renderer.setPixelRatio(this.pr);
    this.renderer.setClearColor(CREAM, 1);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    const cv = this.renderer.domElement;
    cv.style.display = "block";
    cv.style.width = "100%";
    cv.style.height = "100%";
    container.appendChild(cv);

    this.scene.background = new THREE.Color(CREAM);

    // daylight: a sun and a hemisphere
    const hemi = new THREE.HemisphereLight("#FFFFFF", "#CDBFA6", 1.9);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight("#FFFFFF", 2.3);
    sun.position.set(-7, 16, 11);
    sun.castShadow = true;
    const smap = opts.lowPower ? 1024 : 2048;
    sun.shadow.mapSize.set(smap, smap);
    const sc = sun.shadow.camera;
    sc.left = -19;
    sc.right = 19;
    sc.top = 16;
    sc.bottom = -16;
    sc.near = 1;
    sc.far = 60;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    sun.shadow.radius = 3;
    this.scene.add(sun);
    this.scene.add(sun.target);

    // the only thing there is: the wooden tray, with the bowl of soy sauce on its left side
    this.scene.add(buildGround());
    const tray = buildTray();
    tray.position.z = TRAY_Z;
    this.scene.add(tray);
    this.soyGroup = buildBowl(SOY_BOWL).group;
    this.soyGroup.position.z = TRAY_Z;
    this.scene.add(this.soyGroup);

    // chopsticks: they lie aside, in the middle under the tray, on a small rest, until the game is started
    const rest = buildRest();
    rest.position.set(-2.2, 0, 1.54);
    this.scene.add(rest);
    for (const side of [-1, 1] as const) {
      const c = buildChopstick();
      this.scene.add(c.group);
      const asideP = new THREE.Vector3(-3.0, 0.3, 1.36 + (side + 1) * 0.18);
      const asideQ = new THREE.Quaternion().setFromUnitVectors(UP, new THREE.Vector3(1, -0.022, side * 0.012).normalize());
      c.group.position.copy(asideP);
      c.group.quaternion.copy(asideQ);
      this.sticks.push({ group: c.group, side, x: side * OPEN_GAP * 0.5, y: this.hand.y, z: 0, th: 0.9, asideP, asideQ });
    }

    // effect pools: drops of sauce falling from a dipped sushi, the little stains they leave, ripples in the soy
    const dropGeo = new THREE.SphereGeometry(0.066, 8, 6);
    for (let i = 0; i < 28; i++) {
      const mat = new THREE.MeshLambertMaterial({ color: "#4A3226" });
      const m = new THREE.Mesh(dropGeo, mat);
      m.visible = false;
      this.scene.add(m);
      this.drops.push({ mesh: m, mat, state: 0, vx: 0, vy: 0, item: null, ox: 0, oz: 0, t: 0, hang: 0.3, base: 1, mini: false, lastX: 0 });
    }
    const stainGeo = new THREE.CircleGeometry(0.5, 10);
    stainGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 6; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: "#4A3226", transparent: true, opacity: 0, depthWrite: false });
      const m = new THREE.Mesh(stainGeo, mat);
      m.visible = false;
      this.scene.add(m);
      this.stains.push({ mesh: m, mat, life: 0, size: 0.2, age: 0 });
    }
    for (let i = 0; i < 5; i++) {
      const m = buildRipple();
      this.scene.add(m);
      this.ripples.push({ mesh: m, life: 0, max: 1 });
    }

    // input
    window.addEventListener("blur", this.onBlur);
    window.addEventListener("pointermove", this.onPointerMove);
    window.addEventListener("pointerdown", this.onPointerDown);
    window.addEventListener("mousedown", this.onMouseDown);
    window.addEventListener("pointerup", this.onPointerUp);
    window.addEventListener("pointercancel", this.onPointerUp);
    window.addEventListener("contextmenu", this.onContext);

    this.layoutView();
    this.ro = new ResizeObserver(() => {
      this.layoutView();
      // a resized canvas is empty: draw it at once, so that nothing flickers while the camera display slides in
      this.renderer.render(this.scene, this.camera);
    });
    this.ro.observe(container);

    this.last = performance.now();
    this.raf = requestAnimationFrame(this.loop);
  }

  // ------------------------------------------------------------ public API
  /** how the chopsticks are moved: with the mouse (or a finger), with the hand seen by the camera, or not yet */
  setMode(m: InputMode) {
    this.mode = m;
    this.resetButtons();
    this.zen.has = false;
    this.handFist = this.phase === "playing" ? this.handFist : false;
    this.handGap = OPEN_GAP;
    this.curledAt = 0;
    // the camera button only means something while the camera is in use
    if (m !== "hand") this.resetCam();
    if (m === "mouse" && this.lastPointer && this.phase !== "idle") this.setTarget(this.lastPointer.x, this.lastPointer.y);
  }

  /** the notice is gone: the sushi are put on the tray, the chopsticks lie aside and wait for a fist (or a click) */
  begin() {
    if (this.phase !== "idle") return;
    this.phase = "ready";
    this.resetButtons();
    for (let j = 0; j < SLOT_COUNT; j++) this.spawnAt(j, 0.35 + j * 0.14);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener("blur", this.onBlur);
    window.removeEventListener("pointermove", this.onPointerMove);
    window.removeEventListener("pointerdown", this.onPointerDown);
    window.removeEventListener("mousedown", this.onMouseDown);
    window.removeEventListener("pointerup", this.onPointerUp);
    window.removeEventListener("pointercancel", this.onPointerUp);
    window.removeEventListener("contextmenu", this.onContext);
    this.ro.disconnect();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  /** where the eating line is on the screen (px from the top of the game): it is the height EAT_Y of the chopsticks' world */
  getLineY(): number {
    const v = this.tmpV.set(0, EAT_Y, 0).project(this.camera);
    return ((1 - v.y) / 2) * this.container.clientHeight;
  }

  /** the name of what the chopsticks are at (a sushi), and where to show it (px) */
  getHover(): { text: string; x: number; y: number } | null {
    if (this.phase !== "playing" || this.mode === "none") return null;
    let text = "";
    let wx = 0;
    let wy = 0;
    let wz = 0;
    const it = this.carried;
    if (it) {
      text = this.sushiName(it.kind);
      wx = it.x;
      wy = it.y + it.h + 0.35;
      wz = it.z;
    } else {
      const L = this.sticks[0];
      const R = this.sticks[1];
      const mx = (L.x + R.x) / 2;
      const ty = (L.y + R.y) / 2;
      let best = Infinity;
      for (const c of this.candidates()) {
        const dx = Math.abs(c.x - mx);
        if (dx > c.len / 2 + 0.5 || ty > c.y1 + 1.3 || ty < c.y0 - 0.3) continue;
        if (dx >= best) continue;
        best = dx;
        text = this.sushiName(c.s.kind);
        wx = c.s.home.x;
        wy = c.s.home.y + c.s.h + 0.35;
        wz = c.s.home.z;
      }
    }
    if (!text) return null;
    const r = this.renderer.domElement.getBoundingClientRect();
    const p = new THREE.Vector3(wx, wy, wz).project(this.camera);
    return { text, x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height };
  }

  private sushiName(k: SushiKind) {
    return SUSHI_INFO[k].name;
  }

  // ------------------------------------------------------------ the chopsticks' plane and the tray
  /** the point of the chopsticks' plane (z = 0) that looks like the world point (x, y, z): same place on the screen */
  private ctrlOf(x: number, y: number, z: number) {
    const c = this.camera.position;
    const t = c.z / (c.z - z);
    return { x: c.x + t * (x - c.x), y: c.y + t * (y - c.y) };
  }

  /** the world point (x, y) at depth z that looks like it is at (cx, cy) of the chopsticks' plane */
  private ghostAt(cx: number, cy: number, z: number) {
    const c = this.camera.position;
    const t = (c.z - z) / c.z;
    return { x: c.x + t * (cx - c.x), y: c.y + t * (cy - c.y) };
  }

  /** how big something at depth z looks in the chopsticks' plane */
  private dscale(z: number) {
    const c = this.camera.position.z;
    return c / (c - z);
  }

  /** the lowest a held sushi can go (height in the chopsticks' plane): the tray */
  private trayFloorCy(cx: number, zh: number) {
    const g = this.ghostAt(cx, 0, zh);
    const f = Math.abs(g.x - TRAY_CX) <= TRAY_HW ? TRAY_TOP : 0;
    return this.ctrlOf(g.x, f, zh).y;
  }

  // ------------------------------------------------------------ the bowl: its walls are solid
  /** the height (world) of the top of the bowl at the distance d from its middle: its rim, or the inside of it */
  private bowlTop(d: number): number {
    const b = SOY_BOWL;
    if (d >= b.outer) return 0;
    if (d >= b.inner) return b.rim;
    const p = this.innerPts;
    for (let i = 0; i < p.length - 1; i++) {
      const [r1, y1] = p[i];
      const [r2, y2] = p[i + 1];
      if (r1 > r2 && d <= r1 && d >= r2) return TRAY_TOP + y1 + (y2 - y1) * ((r1 - d) / (r1 - r2));
    }
    return b.floor;
  }

  /** is the point (x, y), on the depth of the bowl, inside the bowl (its walls or its bottom)? */
  private solidAt(gx: number, gy: number) {
    if (gy < TRAY_TOP - 0.02) return false; // below the tray's top it is in front of the bowl
    return gy < this.bowlTop(Math.abs(gx - SOY_BOWL.x)) - 0.004;
  }

  /**
   * Would the hand at (hx, hy) put a tip of the chopsticks, or the sushi they hold, into the bowl? The tips and the
   * sushi are looked at where they appear on the screen, on the depth of the bowl.
   */
  private collides(hx: number, hy: number, gap: number, hs: Sushi | null) {
    const b = SOY_BOWL;
    const k = this.dscale(TRAY_Z);
    // far from the bowl: nothing to hit
    if (Math.abs(hx - b.x * k) > b.outer * k + gap / 2 + (hs ? hs.len * 0.55 : 0) + 0.8) return false;
    for (const sd of [-1, 1]) {
      const g = this.ghostAt(hx + (sd * gap) / 2, hy, TRAY_Z);
      for (const dx of [-0.09, 0, 0.09]) if (this.solidAt(g.x + dx, g.y)) return true;
    }
    if (hs) {
      const g = this.ghostAt(hx, hy - hs.off, TRAY_Z);
      const hw = hs.len * 0.55;
      for (let i = -2; i <= 2; i++) {
        for (const j of [0.001, 0.5, 1]) if (this.solidAt(g.x + (hw * i) / 2, g.y + hs.h * j)) return true;
      }
    }
    return false;
  }

  /** move from `from` towards `to` and stop where `hit` says there is a wall */
  private slide(from: number, to: number, hit: (v: number) => boolean) {
    if (from === to || !hit(to)) return to;
    if (hit(from)) return to; // already stuck: let it go
    let lo = from;
    let hi = to;
    for (let i = 0; i < 9; i++) {
      const mid = (lo + hi) / 2;
      if (hit(mid)) hi = mid;
      else lo = mid;
    }
    return lo;
  }

  // ------------------------------------------------------------ the sushi on the tray
  /** which sushi comes next: not one that is on the tray, not one of the last few, and a different shape if possible */
  private pickKind(): SushiKind {
    const alive = this.items.filter((s) => s.state !== "gone" && s.state !== "eating");
    const on = new Set(alive.map((s) => s.kind));
    const groups: Record<string, number> = {};
    for (const s of alive) groups[SUSHI_INFO[s.kind].group] = (groups[SUSHI_INFO[s.kind].group] ?? 0) + 1;
    let pool = SUSHI_KINDS.filter((k) => !on.has(k) && !this.recent.includes(k));
    if (!pool.length) pool = SUSHI_KINDS.filter((k) => !on.has(k));
    const roomy = pool.filter((k) => (groups[SUSHI_INFO[k].group] ?? 0) < 2);
    const other = roomy.filter((k) => !this.lastEaten || SUSHI_INFO[k].group !== SUSHI_INFO[this.lastEaten].group);
    const from = other.length ? other : roomy.length ? roomy : pool;
    const kind = from[Math.floor(Math.random() * from.length)];
    this.recent.push(kind);
    if (this.recent.length > 7) this.recent.shift();
    return kind;
  }

  /** a new sushi comes up in a slot of the tray */
  private spawnAt(slot: number, delay: number) {
    const kind = this.pickKind();
    const b = buildSushi(kind);
    b.group.scale.setScalar(0.001);
    b.group.visible = false;
    this.scene.add(b.group);
    const sl = SLOTS[slot];
    const yaw0 = SLOT_YAW + (Math.random() - 0.5) * 0.16;
    const home = { x: sl.x, y: TRAY_TOP, z: sl.z };
    const it: Sushi = {
      id: this.nextId++,
      kind,
      slot,
      group: b.group,
      mainMat: b.riceMat,
      topMat: b.topMat,
      riceBase: b.riceBase,
      topBase: b.topBase,
      state: "spawn",
      home,
      len: SUSHI_LEN * SUSHI_SCALE,
      h: SUSHI_H * SUSHI_SCALE,
      x: home.x,
      y: home.y,
      z: home.z,
      cx: 0,
      cy: 0,
      zh: home.z,
      off: GRIP_OFF,
      gripOff: Math.min(GRIP_OFF, SUSHI_H * SUSHI_SCALE * 0.62),
      yaw: yaw0,
      yawT: yaw0,
      yaw0,
      tilt: 0,
      sc: 0.001,
      t: -delay,
      dur: 0.4,
      from: { x: 0, y: 0, z: 0 },
      dist: 0,
      inSoy: false,
      dipT: 0,
      soy: 0,
      dipped: false,
      drip: null,
    };
    this.items.push(it);
    this.slotTimer[slot] = -1;
  }

  /** the sushi that is in the sticks crossed the eating line: it is eaten, and the slot gets a new one soon */
  private eat(s: Sushi) {
    if (this.carried === s) this.carried = null;
    s.state = "eating";
    s.t = 0;
    s.drip = null;
    s.yawT = s.yaw;
    this.lastEaten = s.kind;
    this.slotTimer[s.slot] = 0.9;
    this.sfx.eat();
    this.cb.onEvent("eat");
  }

  /** the slots that were emptied are filled again */
  private updateTray(dt: number) {
    for (let j = 0; j < SLOT_COUNT; j++) {
      if (this.slotTimer[j] < 0) continue;
      this.slotTimer[j] -= dt;
      if (this.slotTimer[j] < 0) this.spawnAt(j, 0);
    }
  }

  /** what the chopsticks can take hold of now */
  private candidates(): Cand[] {
    const out: Cand[] = [];
    for (const s of this.items) {
      if (s.state !== "rest") continue;
      const b = this.ctrlOf(s.home.x, s.home.y, s.home.z);
      const top = this.ctrlOf(s.home.x, s.home.y + s.h, s.home.z);
      out.push({ s, x: b.x, y0: b.y - 0.08, y1: top.y + 0.1, len: s.len * this.dscale(s.home.z) });
    }
    return out;
  }

  private gripGapOf(s: Sushi) {
    return s.len * this.dscale(s.zh) + 2 * TIP_R;
  }

  /** turn the sushi that is held a little (diagonal), or back straight */
  private rotateHeld() {
    const s = this.carried;
    if (!s) return;
    s.yawT = s.yawT === 0 ? 0.62 : s.yawT > 0 ? -0.62 : 0;
    this.sfx.grip("sushi");
  }

  // ------------------------------------------------------------ the camera button
  private setCam(on: boolean) {
    if (this.camOn === on) return;
    this.camOn = on;
    this.sfx.key(on);
    this.cb.onCam(on);
  }

  /** the button was pressed with the mouse: the camera display comes up / goes */
  toggleCam() {
    if (this.mode === "hand") this.setCam(!this.camOn);
  }

  private resetCam() {
    this.camBtn = { dwell: 0, locked: false, tick: 0 };
    if (this.camOn) {
      this.camOn = false;
      this.cb.onCam(false);
    }
  }

  /** where the camera button is on the screen (px, from the top left of the game) and how far the 3 seconds are */
  getCamButton(): { x: number; y: number; w: number; h: number; p: number } | null {
    if (this.phase !== "playing" || this.mode !== "hand") return null;
    const W = this.container.clientWidth;
    const H = this.container.clientHeight;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const [sx, sy] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ]) {
      const v = this.tmpV.set(CAM_BTN.x + sx * CAM_BTN.hw, CAM_BTN.y + sy * CAM_BTN.hh, 0).project(this.camera);
      const px = ((v.x + 1) / 2) * W;
      const py = ((1 - v.y) / 2) * H;
      x0 = Math.min(x0, px);
      x1 = Math.max(x1, px);
      y0 = Math.min(y0, py);
      y1 = Math.max(y1, py);
    }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, p: clamp(this.camBtn.dwell / CAM_DWELL, 0, 1) };
  }

  /** the tips of the chopsticks held over the button: after 3 seconds it is pressed */
  private updateCamButton(dt: number) {
    const L = this.sticks[0];
    const R = this.sticks[1];
    const mx = (L.x + R.x) / 2;
    const my = (L.y + R.y) / 2;
    const c = this.camBtn;
    const inside = !this.carried && this.act > 0.9 && Math.abs(mx - CAM_BTN.x) < CAM_BTN.hw && Math.abs(my - CAM_BTN.y) < CAM_BTN.hh;
    if (!inside) {
      c.dwell = Math.max(0, c.dwell - dt * 2.5);
      c.locked = false;
      c.tick = 0;
      return;
    }
    if (c.locked) return;
    c.dwell += dt;
    const sec = Math.floor(c.dwell);
    if (sec > c.tick && sec < CAM_DWELL) {
      c.tick = sec;
      this.sfx.ui();
    }
    if (c.dwell >= CAM_DWELL) {
      c.dwell = 0;
      c.locked = true; // it must be left before it can be pressed again
      this.setCam(!this.camOn);
    }
  }

  // ------------------------------------------------------------ input
  private resetButtons() {
    const z = this.zen;
    z.down = z.held = z.latched = z.suppressUp = false;
  }

  private onBlur = () => {
    this.resetButtons();
  };

  private uiTarget(e: Event) {
    const t = e.target as HTMLElement | null;
    return (
      !!t &&
      typeof t.closest === "function" &&
      !!t.closest("button, a, input, select, textarea, [role='dialog'], [data-ui]")
    );
  }

  private pointerToWorld(cx: number, cy: number) {
    const rect = this.container.getBoundingClientRect();
    const nx = ((cx - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    const ny = -((cy - rect.top) / Math.max(1, rect.height)) * 2 + 1;
    const v = new THREE.Vector3(nx, ny, 0.5).unproject(this.camera);
    const o = this.camera.position;
    const d = v.sub(o).normalize();
    const t = -o.z / d.z;
    return { x: o.x + d.x * t, y: o.y + d.y * t };
  }

  private setTarget(cx: number, cy: number) {
    const p = this.pointerToWorld(cx, cy);
    const z = this.zen;
    z.tx = clamp(p.x, HAND_MIN, HAND_MAX);
    z.ty = clamp(p.y, HAND_BOTTOM, HAND_TOP);
    z.has = true;
  }

  /** the mouse follows the pointer (also while the chopsticks still lie aside, to know where they will go) */
  private mouseTracks() {
    return this.mode === "mouse" && this.phase !== "idle";
  }

  private mouseActive() {
    return this.mode === "mouse" && this.phase === "playing";
  }

  private grabDown() {
    const z = this.zen;
    z.down = true;
    if (z.latched) {
      z.latched = false;
      z.held = false;
      z.suppressUp = true;
      return;
    }
    z.held = true;
    z.t0 = performance.now();
  }

  private grabUp() {
    const z = this.zen;
    if (!z.down) return;
    z.down = false;
    if (z.suppressUp) {
      z.suppressUp = false;
      return;
    }
    z.held = false;
    if (performance.now() - z.t0 < ZEN_TAP_MS) z.latched = true;
  }

  /** the chopsticks are taken up (a click, or a fist) and fly from their rest to the hand */
  private activate() {
    if (this.phase !== "ready") return;
    this.phase = "playing";
    const h = this.hand;
    const z = this.zen;
    h.x = z.has ? z.tx : 0;
    h.y = z.has ? z.ty : 5;
    h.vx = 0;
    h.vy = 0;
    this.eff.x = h.x;
    this.eff.y = h.y;
    for (const st of this.sticks) {
      st.x = h.x + st.side * OPEN_GAP * 0.5;
      st.y = h.y;
      st.z = 0;
      st.th = 0.9;
    }
    this.gap = OPEN_GAP;
    this.pull = 0;
    this.handFist = true; // the fist that started the game is not a click
    this.resetButtons();
    this.sfx.lift();
    this.sfx.start();
    this.cb.onEvent("start");
  }

  /**
   * The right button, or a fist: if the chopsticks hold a sushi it is turned a little, if they do not, they snap
   * together 3 times, quickly. A "mousedown" is used because a right press while the left button is held (the grip)
   * sends no pointer event of its own.
   */
  private rightClick() {
    if (this.phase !== "playing") return;
    if (this.carried) this.rotateHeld();
    else if (this.clap.t < 0) {
      this.clap.t = 0;
      this.clap.snaps = 0;
    }
  }

  private onMouseDown = (e: MouseEvent) => {
    if (e.button !== 2 || this.uiTarget(e) || !this.mouseActive()) return;
    this.rightClick();
  };

  private onPointerMove = (e: PointerEvent) => {
    this.lastPointer = { x: e.clientX, y: e.clientY };
    if (!this.mouseTracks() || this.uiTarget(e)) return;
    this.setTarget(e.clientX, e.clientY);
  };

  private onPointerDown = (e: PointerEvent) => {
    this.lastPointer = { x: e.clientX, y: e.clientY };
    if (!this.mouseTracks() || this.uiTarget(e)) return;
    this.setTarget(e.clientX, e.clientY);
    if (this.phase === "ready") {
      this.activate(); // the first click only picks the chopsticks up
      return;
    }
    if (e.button === 0) this.grabDown();
  };

  private onPointerUp = (e: PointerEvent) => {
    if (e.button === 0) this.grabUp();
  };

  private onContext = (e: Event) => {
    if (this.mode === "mouse") e.preventDefault();
  };

  /**
   * The hand seen by the camera (see hand.ts): where it is in the picture (0..1, already mirrored, like a mirror),
   * how far the thumb and the index finger are apart (they are the two chopsticks), whether they are pinched, and
   * whether the hand is a fist. A fist starts the game; after that it is a right click.
   */
  handInput(nx: number, ny: number, open: number, pinch: boolean, fist: boolean, curled: boolean) {
    if (this.mode !== "hand" || this.phase === "idle") return;
    const r = this.renderer.domElement.getBoundingClientRect();
    // the hand covers the part of the screen the chopsticks can reach
    this.setTarget(r.left + clamp(nx, 0, 1) * r.width, r.top + clamp(ny, 0, 1) * this.bandFrac * r.height);
    if (this.phase === "ready") {
      if (fist && !this.handFist) this.activate();
      else this.handFist = fist;
      return;
    }
    const carrying = !!this.carried;
    // a fist: a right click, once; what is in the chopsticks stays there while the fist lasts
    if (fist && !this.handFist) this.rightClick();
    this.handFist = fist;
    let p = pinch;
    if (fist) p = carrying;
    else if (curled) {
      // the other fingers curl up while a fist is being made: the grip is kept for a moment
      if (!this.curledAt) this.curledAt = this.t;
      if (carrying && !pinch && this.t - this.curledAt < 0.7) p = true;
    } else this.curledAt = 0;
    this.handGap = fist ? (carrying ? MIN_GAP : OPEN_GAP) : p ? MIN_GAP : MIN_GAP + clamp(open, 0, 1) * (OPEN_GAP - MIN_GAP);
    const z = this.zen;
    z.down = p;
    z.held = p; // a pure hold: no tap-to-latch with a hand
    z.latched = false;
    z.suppressUp = false;
  }

  /** the hand is not seen any more: the grip opens */
  handLost() {
    this.handFist = false;
    this.handGap = OPEN_GAP;
    this.curledAt = 0;
    this.resetButtons();
  }

  // ------------------------------------------------------------ view
  /**
   * The picture is fitted to a rectangle of the chopsticks' plane: the way the hand can go, from the eating line at the
   * top to a little below the tray at the bottom. The frustum is not centred: only that part is shown, so the tray
   * stands big and low on the screen, whatever the shape of the window (also while the camera display takes the lower
   * third of the page).
   */
  private layoutView() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h, false);
    const aspect = w / h;
    const cam = this.camera;
    cam.position.set(0, CAM_TARGET_Y + CAM_DIST * Math.sin(CAM_EL), CAM_DIST * Math.cos(CAM_EL));
    cam.lookAt(0, CAM_TARGET_Y, 0);
    cam.updateMatrixWorld(true);

    let uMin = Infinity;
    let uMax = -Infinity;
    let vMin = Infinity;
    let vMax = -Infinity;
    const p = new THREE.Vector3();
    for (const [x, y] of [
      [-VIEW_X, VIEW_BOTTOM],
      [VIEW_X, VIEW_BOTTOM],
      [-VIEW_X, VIEW_TOP],
      [VIEW_X, VIEW_TOP],
    ]) {
      p.set(x, y, 0).applyMatrix4(cam.matrixWorldInverse);
      const d = -p.z;
      uMin = Math.min(uMin, p.x / d);
      uMax = Math.max(uMax, p.x / d);
      vMin = Math.min(vMin, p.y / d);
      vMax = Math.max(vMax, p.y / d);
    }
    const cu = (uMin + uMax) / 2;
    let wu = uMax - uMin;
    let wv = vMax - vMin;
    let top = vMax;
    let bottom = vMin;
    if (wu / wv < aspect) {
      // a wide window: more is seen at the sides
      wu = wv * aspect;
    } else {
      // a tall window: more is seen above and below, most of it below (so the tray does not sink to the bottom)
      const extra = wu / aspect - wv;
      const share = viewTopShare(aspect);
      top = vMax + extra * share;
      bottom = vMin - extra * (1 - share);
      wv = top - bottom;
    }
    const near = cam.near;
    cam.projectionMatrix.makePerspective((cu - wu / 2) * near, (cu + wu / 2) * near, top * near, bottom * near, near, cam.far);
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();

    // how far down the screen the chopsticks can go
    const low = this.tmpV.set(0, HAND_BOTTOM, 0).project(cam);
    this.bandFrac = clamp((1 - low.y) / 2, 0.3, 1);
  }

  // ------------------------------------------------------------ loop
  private loop = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const raw = (now - this.last) / 1000;
    const dt = Math.min(0.05, Math.max(0.0001, raw));
    this.last = now;
    this.adapt(raw);
    this.t += dt;
    const n = Math.max(1, Math.ceil(dt / (1 / 90)));
    for (let i = 0; i < n; i++) this.step(dt / n);
    this.updateEffects(dt);
    this.renderer.render(this.scene, this.camera);
  };

  /** if the frames are slow, draw fewer pixels: the game keeps its speed on weak devices */
  private adapt(raw: number) {
    if (!this.adaptive || document.hidden || raw > 0.5 || raw <= 0) return;
    const p = this.perf;
    p.acc += raw;
    p.n += 1;
    if (p.n < 70) return;
    const avg = p.acc / p.n;
    p.acc = 0;
    p.n = 0;
    if (avg > 0.027 && this.pr > 0.75) {
      p.fast = 0;
      if (++p.slow >= 2) {
        p.slow = 0;
        this.setScale(Math.max(0.75, this.pr - 0.25));
      }
    } else if (avg < 0.0135 && this.pr < this.prMax) {
      p.slow = 0;
      if (++p.fast >= 6) {
        p.fast = 0;
        this.setScale(Math.min(this.prMax, this.pr + 0.25));
      }
    } else {
      p.slow = 0;
      p.fast = 0;
    }
  }

  private setScale(pr: number) {
    this.pr = pr;
    this.renderer.setPixelRatio(pr);
    this.layoutView();
  }

  // ------------------------------------------------------------ simulation
  private heldPitch() {
    const dx = 0.25 - this.gap / 2;
    return Math.atan2(4.1, Math.hypot(dx, 3.1));
  }

  private step(dt: number) {
    const playing = this.phase === "playing";
    const h = this.hand;
    const z = this.zen;

    this.act += ((playing ? 1 : 0) - this.act) * damp(dt, 4.2);
    if (this.phase !== "idle") this.updateTray(dt);

    if (!playing) {
      for (const st of this.sticks) this.poseStick(st);
      this.updateItems(dt);
      return;
    }

    const grab = this.mode !== "none" && (z.held || z.latched);
    const clapping = this.clap.t >= 0;
    const closing = !clapping && grab;

    // ---- hand movement: the hand glides to the mouse / to the hand seen by the camera
    if (z.has) {
      const maxV = 12;
      const kf = 11;
      const tvx = clamp((z.tx - h.x) * kf, -maxV, maxV);
      const tvy = clamp((z.ty - h.y) * kf, -maxV, maxV);
      h.vx += (tvx - h.vx) * damp(dt, 20);
      h.vy += (tvy - h.vy) * damp(dt, 20);
    } else {
      h.vx *= Math.exp(-8 * dt);
      h.vy *= Math.exp(-8 * dt);
    }
    h.x += h.vx * dt;
    h.y += h.vy * dt;
    if (h.x < HAND_MIN || h.x > HAND_MAX) {
      h.x = clamp(h.x, HAND_MIN, HAND_MAX);
      h.vx = 0;
    }
    if (h.y < HAND_BOTTOM || h.y > HAND_TOP) {
      h.y = clamp(h.y, HAND_BOTTOM, HAND_TOP);
      h.vy = 0;
    }
    if (!this.moved) {
      this.travel += Math.hypot(h.vx, h.vy) * dt;
      if (this.travel > 6) {
        this.moved = true;
        this.cb.onEvent("move");
      }
    }

    const L = this.sticks[0];
    const R = this.sticks[1];
    const hs = this.carried;

    // ---- where the hand really is: the bowl is in the way (the sticks and the sushi in them cannot go through its walls)
    const wantX = h.x + this.pull;
    let wantY = h.y;
    if (hs) wantY = Math.max(wantY, this.trayFloorCy(hs.cx, hs.zh) + hs.gripOff);
    const e = this.eff;
    e.x = this.slide(e.x, wantX, (v) => this.collides(v, e.y, this.gap, hs));
    e.y = this.slide(e.y, wantY, (v) => this.collides(e.x, v, this.gap, hs));
    const hx = e.x;
    const y = e.y;
    const tL = hx - this.gap / 2;
    const tR = hx + this.gap / 2;

    // ---- catching: closing the tips around something that lies between them
    const tol = 0.3 + Math.abs(this.pull) * 0.6;
    const inHand = (st: Stick, tx: number) => Math.abs(st.x - tx) < tol && Math.abs(st.y - y) < 0.4;
    const handOk = inHand(L, tL) && inHand(R, tR);
    const holding = !!hs;
    let block: Cand | null = null;
    if (!holding && handOk) {
      const tipY = (L.y + R.y) / 2;
      const midX = (L.x + R.x) / 2;
      let best = Infinity;
      for (const c of this.candidates()) {
        if (L.x < c.x && R.x > c.x && tipY > c.y0 + 0.03 && tipY < c.y1 - 0.02) {
          const d = Math.abs(c.x - midX);
          if (d < best) {
            best = d;
            block = c;
          }
        }
      }
    }
    // closing around something: the sticks slide a little so that it is between them
    const pullT = block && closing ? clamp(block.x - h.x, -0.8, 0.8) : 0;
    this.pull += (pullT - this.pull) * damp(dt, 14);

    const gap0 = this.gap;
    const gapMin = hs ? this.gripGapOf(hs) : block ? block.len + 2 * TIP_R : MIN_GAP;
    if (clapping) {
      // 3 quick snaps: the tips go from half open to touching, three times in about half a second
      const c = this.clap;
      c.t += dt;
      const u = c.t / CLAP_PERIOD;
      if (u >= CLAP_SNAPS) {
        this.clap.t = -1;
        this.gap = Math.min(OPEN_GAP, this.gap + OPEN_SPEED * dt);
      } else {
        const ph = u % 1;
        this.gap = MIN_GAP + (CLAP_OPEN - MIN_GAP) * (0.5 + 0.5 * Math.cos(ph * Math.PI * 2));
        // the tips meet at the middle of each cycle
        if (c.snaps < CLAP_SNAPS && u >= c.snaps + 0.5) {
          this.sfx.clap(c.snaps);
          c.snaps += 1;
        }
      }
    } else if (this.mode === "hand") {
      // the two chopsticks are the thumb and the index finger: the gap follows the fingers
      const target = Math.max(gapMin, this.handGap);
      this.gap += (target - this.gap) * damp(dt, 24);
    } else if (closing) this.gap = Math.max(gapMin, this.gap - CLOSE_SPEED * dt);
    else this.gap = Math.min(OPEN_GAP, this.gap + OPEN_SPEED * dt);

    // the sticks cannot open into the wall of the bowl
    if (this.gap > gap0 && this.collides(hx, y, this.gap, hs)) this.gap = gap0;

    // tips touching with nothing between them: a dry wooden tap
    if (closing && !holding && !block) {
      if (!this.tapped && this.gap <= MIN_GAP + 0.07) {
        this.tapped = true;
        this.sfx.tipsTap();
      }
    } else if (!closing) this.tapped = false;

    if (block && closing && this.gap <= block.len + 2 * TIP_R + 0.03) {
      this.grabCand(block, (L.y + R.y) / 2);
    }

    // open the grip: the sushi goes back to its place on the tray
    if (!closing && this.carried) this.releaseItem();

    // ---- sticks
    this.updateStick(L, tL, y, dt);
    this.updateStick(R, tR, y, dt);
    this.poseStick(L);
    this.poseStick(R);

    this.updateCamButton(dt);
    this.updateItems(dt);
  }

  private updateStick(st: Stick, tx: number, ty: number, dt: number) {
    st.x += (tx - st.x) * damp(dt, this.clap.t >= 0 ? 75 : 17);
    st.z += (0 - st.z) * damp(dt, 14);
    const dy = ty - st.y;
    if (dy > 0) st.y += Math.min(dy, 24 * dt + dy * damp(dt, 8));
    else st.y += dy * damp(dt, 26);
    st.y = Math.max(st.y, TIP_R);
    st.th += (this.heldPitch() - st.th) * damp(dt, 11);
  }

  private poseStick(st: Stick) {
    const e = smooth(clamp(this.act, 0, 1));
    if (e <= 0.001) {
      st.group.position.copy(st.asideP);
      st.group.quaternion.copy(st.asideQ);
      return;
    }
    let hx = st.side * (0.25 - this.gap / 2);
    let hz = 3.1 - st.z * 1.2;
    const n = Math.hypot(hx, hz) || 1;
    hx /= n;
    hz /= n;
    const c = Math.cos(st.th);
    const d = this.tmpV.set(hx * c, Math.sin(st.th), hz * c).normalize();
    const q = this.tmpQ.setFromUnitVectors(UP, d);
    if (e >= 0.999) {
      st.group.position.set(st.x, st.y, st.z);
      st.group.quaternion.copy(q);
      return;
    }
    // flying in from the rest: a little arc
    const p = this.tmpP.set(st.x, st.y, st.z).lerp(st.asideP, 1 - e);
    p.y += Math.sin(Math.PI * e) * 1.6;
    st.group.position.copy(p);
    st.group.quaternion.copy(st.asideQ).slerp(q, e);
  }

  private grabCand(c: Cand, tipY: number) {
    this.sfx.grip("sushi");
    const s = c.s;
    s.state = "held";
    s.cx = c.x;
    s.cy = c.y0 + 0.08;
    s.zh = s.home.z;
    s.off = clamp(tipY - s.cy, -0.2, 0.5);
    this.carried = s;
    this.cb.onEvent("grab");
  }

  /** the grip opens: the sushi flies back to its place on the tray */
  private releaseItem() {
    const s = this.carried;
    if (!s) return;
    this.carried = null;
    s.state = "return";
    s.t = 0;
    s.from = { x: s.x, y: s.y, z: s.z };
    s.dist = Math.hypot(s.home.x - s.x, s.home.y - s.y, s.home.z - s.z);
    s.dur = clamp(0.3 + s.dist * 0.04, 0.34, 0.65);
    s.yawT = s.yaw0;
    s.inSoy = false;
  }

  // ------------------------------------------------------------ items
  private updateItems(dt: number) {
    for (const s of this.items) {
      if (s.state === "gone") continue;
      switch (s.state) {
        case "spawn":
          this.spawnStep(s, dt);
          break;
        case "held":
          this.heldStep(s, dt);
          break;
        case "return":
          this.returnStep(s, dt);
          break;
        case "eating":
          this.eatingStep(s, dt);
          break;
        default:
          s.x = s.home.x;
          s.y = s.home.y;
          s.z = s.home.z;
          s.tilt += (0 - s.tilt) * damp(dt, 8);
      }
      if (s.state === "held") this.updateDip(s, dt);
      if (s.drip) this.updateDrip(s, dt);
      if ((s.state as ItemState) === "gone") continue;
      s.group.position.set(s.x, s.y, s.z);
      s.group.rotation.z = s.tilt;
      s.yaw += (s.yawT - s.yaw) * damp(dt, 12);
      s.group.rotation.y = s.yaw;
      s.group.scale.setScalar(SUSHI_SCALE * s.sc);
    }
    // what has gone is removed for good
    for (let i = this.items.length - 1; i >= 0; i--) {
      const s = this.items[i];
      if (s.state === "gone") {
        this.scene.remove(s.group);
        disposeTree(s.group);
        this.items.splice(i, 1);
      }
    }
  }

  /** a new sushi drops onto the tray, a little bigger for a moment */
  private spawnStep(s: Sushi, dt: number) {
    s.t += dt;
    if (s.t < 0) {
      s.group.visible = false;
      return;
    }
    s.group.visible = true;
    const k = Math.min(1, s.t / 0.5);
    const e = 1 - Math.pow(1 - k, 3);
    s.sc = Math.max(0.001, outBack(k));
    s.x = s.home.x;
    s.z = s.home.z;
    s.y = s.home.y + (1 - e) * 1.8;
    if (k >= 1) {
      s.state = "rest";
      s.sc = 1;
      s.y = s.home.y;
      this.sfx.land("sushi", "tray", 3);
    }
  }

  private heldStep(s: Sushi, dt: number) {
    const L = this.sticks[0];
    const R = this.sticks[1];
    const mx = (L.x + R.x) / 2;
    const my = (L.y + R.y) / 2;
    s.off += (s.gripOff - s.off) * damp(dt, 6);
    s.cx += (mx - s.cx) * damp(dt, 26);
    // what is held is drawn on the depth of the tray's middle (and the bowl): the same place on the screen as the sticks
    s.zh += (TRAY_Z - s.zh) * damp(dt, 7);
    s.cy = Math.max(my - s.off, this.trayFloorCy(s.cx, s.zh));
    const g = this.ghostAt(s.cx, s.cy, s.zh);
    s.x = g.x;
    s.y = g.y;
    s.z = s.zh;
    const tt = -clamp(this.hand.vx * 0.028, -0.22, 0.22);
    s.tilt += (tt - s.tilt) * damp(dt, 10);
    // across the eating line: it is eaten
    if (s.cy + s.h * 0.45 >= EAT_Y) this.eat(s);
  }

  /** a sushi that was let go flies back to its place on the tray */
  private returnStep(s: Sushi, dt: number) {
    s.t += dt;
    const k = Math.min(1, s.t / s.dur);
    const e = smooth(k);
    s.x = lerp(s.from.x, s.home.x, e);
    s.z = lerp(s.from.z, s.home.z, e);
    s.y = lerp(s.from.y, s.home.y, e) + Math.sin(Math.PI * k) * Math.min(1.5, 0.4 + s.dist * 0.07);
    s.tilt += (0 - s.tilt) * damp(dt, 10);
    if (k >= 1) {
      s.state = "rest";
      s.x = s.home.x;
      s.y = s.home.y;
      s.z = s.home.z;
      this.sfx.land("sushi", "tray", 3.5);
    }
  }

  /** three chews: the sushi pulses, gets smaller and is gone */
  private eatingStep(s: Sushi, dt: number) {
    s.t += dt;
    const k = Math.min(1, s.t / 0.62);
    const chew = Math.sin(k * Math.PI * 6) * (1 - k) * 0.12;
    s.sc = (k < 0.7 ? 1 - 0.3 * (k / 0.7) : 0.7 * (1 - (k - 0.7) / 0.3)) * (1 + chew);
    s.y += dt * 1.1;
    s.tilt += (Math.sin(s.t * 22) * 0.12 - s.tilt) * damp(dt, 16);
    if (k >= 1) {
      s.state = "gone";
      s.group.visible = false;
    }
  }

  // ------------------------------------------------------------ soy sauce
  private updateDip(s: Sushi, dt: number) {
    const b = SOY_BOWL;
    const inB = s.state === "held" && Math.abs(s.zh - TRAY_Z) < 0.5 && Math.abs(s.x - b.x) < b.inner - 0.25 && s.y < b.level - 0.03;
    if (inB && !s.inSoy) {
      this.sfx.dip("soy");
      // the wooden bowl jostles on the tray
      this.soyShake = 1;
      this.sfx.bowlKnock(0.55 + Math.random() * 0.25);
      this.ripple(s.x, 1);
    }
    // lifted out of the sauce: it keeps dripping for a while
    if (!inB && s.inSoy && s.state === "held" && s.dipT > 0.2) {
      s.drip = { t: 4.6, T: 4.6, acc: 0.12, px: s.x, snd: 0, touching: false };
    }
    s.inSoy = inB;
    if (!inB) return;
    s.dipT += dt;
    if (s.soy < 1) {
      s.soy = Math.min(1, s.soy + dt * 1.6);
      s.mainMat.color.copy(s.riceBase).lerp(RICE_SOY, s.soy * 0.75);
      s.topMat.color.copy(s.topBase).lerp(TOP_SOY, s.soy * 0.55);
    }
    if (!s.dipped && s.dipT > 0.3) {
      s.dipped = true;
      this.sfx.bonus("soy");
      this.cb.onEvent("dip");
    }
  }

  /**
   * A sushi lifted out of the soy drips from its bottom. Touching the edge of the bowl with it wipes the sauce off
   * (the drip stops almost at once); if nobody wipes it, it stops by itself after a few seconds.
   */
  private updateDrip(s: Sushi, dt: number) {
    const d = s.drip;
    if (!d) return;
    if (s.state !== "held") {
      s.drip = null;
      return;
    }
    const b = SOY_BOWL;
    const speed = Math.abs(s.x - d.px) / Math.max(dt, 1e-3);
    d.px = s.x;
    // the sushi touches the edge of the bowl: it lies on the rim, or its end is against the outside wall
    const half = s.len * 0.45;
    const lo = s.x - half;
    const hi = s.x + half;
    const overRim = (hi > b.x + b.inner - 0.08 && lo < b.x + b.outer + 0.12) || (lo < b.x - b.inner + 0.08 && hi > b.x - b.outer - 0.12);
    const onRim = overRim && s.y <= b.rim + 0.16 && s.y + s.h >= b.rim - 0.1;
    const against =
      s.y < b.rim && s.y + s.h > TRAY_TOP && (Math.abs(lo - (b.x + b.outer)) < 0.14 || Math.abs(hi - (b.x - b.outer)) < 0.14);
    const touching = onRim || against;
    if (touching && !d.touching) {
      this.sfx.wipe();
      d.snd = 0.14;
    }
    d.touching = touching;
    d.t -= dt * (touching ? 14 : 1);
    if (touching && speed > 0.5) {
      d.snd -= dt;
      if (d.snd <= 0) {
        this.sfx.wipe();
        d.snd = 0.13;
      }
    }
    if (d.t <= 0) {
      s.drip = null;
      return;
    }
    d.acc -= dt;
    if (d.acc <= 0) {
      // the drops get rarer as the sushi dries
      d.acc = 0.16 + (1 - d.t / d.T) * 0.6 + Math.random() * 0.12;
      const slot = this.drops.find((q) => q.state === 0);
      if (slot) {
        slot.state = 1;
        slot.item = s;
        slot.ox = (Math.random() - 0.5) * s.len * 0.75;
        slot.oz = (Math.random() - 0.5) * 0.3;
        slot.t = 0;
        slot.hang = 0.18 + Math.random() * 0.22;
        slot.base = 0.95 + Math.random() * 0.25;
        slot.mini = false;
        slot.vx = 0;
        slot.vy = 0;
        slot.lastX = s.x;
        slot.mat.color.set(b.content);
        slot.mesh.visible = true;
        slot.mesh.position.set(s.x + slot.ox, s.y, s.z + slot.oz);
        slot.mesh.scale.setScalar(0.01);
      }
    }
  }

  /** small drops that jump up when a drop hits the sauce or a surface */
  private splash(x: number, y: number, z: number, color: THREE.Color, n: number, up: number) {
    for (let i = 0; i < n; i++) {
      const q = this.drops.find((d) => d.state === 0);
      if (!q) return;
      q.state = 2;
      q.item = null;
      q.mini = true;
      q.base = 0.38 + Math.random() * 0.22;
      q.vx = (Math.random() - 0.5) * 2.6;
      q.vy = up * (0.55 + Math.random() * 0.6);
      q.mat.color.copy(color);
      q.mesh.position.set(x + (Math.random() - 0.5) * 0.12, y + 0.03, z + (Math.random() - 0.5) * 0.12);
      q.mesh.scale.setScalar(q.base);
      q.mesh.visible = true;
    }
  }

  private puddle(x: number, y: number, z: number, color: THREE.Color, size: number) {
    const st = this.stains.find((q) => q.life <= 0) ?? this.stains[0];
    st.life = 1;
    st.age = 0;
    st.size = size;
    st.mat.color.copy(color);
    st.mesh.position.set(x, y + 0.012, z);
    st.mesh.scale.setScalar(0.01);
    st.mesh.visible = true;
  }

  private updateDrops(dt: number) {
    const b = SOY_BOWL;
    for (const q of this.drops) {
      if (q.state === 0) continue;
      const p = q.mesh.position;

      // ---- a bead swelling on the bottom of the sushi, getting heavier and longer until it lets go
      if (q.state === 1) {
        const it = q.item;
        q.t += dt;
        if (!it || it.state !== "held") {
          q.state = 2;
          q.vy = 0;
          continue;
        }
        const k = Math.min(1, q.t / q.hang);
        const grow = 0.3 + 0.7 * (1 - (1 - k) * (1 - k));
        const stretch = 1 + 1.1 * k * k * k;
        const vx = (it.x - q.lastX) / Math.max(dt, 1e-3);
        q.lastX = it.x;
        q.vx += (clamp(vx, -5, 5) - q.vx) * Math.min(1, dt * 8);
        const sxz = (grow * q.base) / Math.sqrt(stretch);
        const sy = grow * q.base * stretch;
        // the bead hangs under the sushi and lags a little behind when the sushi moves
        p.set(it.x + q.ox - q.vx * 0.012, it.y - 0.052 * sy, it.z + q.oz);
        q.mesh.scale.set(sxz, sy, sxz);
        if (k >= 1) {
          q.state = 2;
          q.vy = -0.5;
          q.vx *= 0.55;
        }
        continue;
      }

      // ---- falling: gravity, a little drift, and the drop stretches into a teardrop as it speeds up
      q.vy -= 58 * dt;
      p.y += q.vy * dt;
      p.x += q.vx * dt;
      q.vx *= Math.exp(-1.2 * dt);
      const stretch = 1 + Math.min(1.1, Math.abs(q.vy) * 0.05);
      const sxz = q.base / Math.sqrt(stretch);
      q.mesh.scale.set(sxz, q.base * stretch, sxz);

      let landed = false;
      const onTray = Math.abs(p.x - TRAY_CX) < TRAY_HW && Math.abs(p.z - TRAY_Z) < TRAY_HALF_D;
      if (onTray) {
        // over the tray: into the bowl, onto its rim, or onto the wood
        const d = Math.hypot(p.x - b.x, p.z - TRAY_Z);
        if (d < b.inner) {
          if (p.y <= b.level) {
            landed = true;
            if (q.mini) this.ripple(p.x, 0.1);
            else {
              this.ripple(p.x, 0.3);
              this.splash(p.x, b.level, p.z, q.mat.color, 2 + Math.floor(Math.random() * 2), 3.6);
              this.sfx.drip(true);
            }
          }
        } else {
          const f = d < b.outer ? b.rim : TRAY_TOP;
          if (p.y <= f) {
            landed = true;
            if (q.mini) this.puddle(p.x, f, p.z, q.mat.color, 0.07 + Math.random() * 0.04);
            else {
              this.puddle(p.x, f, p.z, q.mat.color, 0.19 + Math.random() * 0.1);
              this.splash(p.x, f, p.z, q.mat.color, 2, 2.6);
              this.sfx.drip(false);
            }
          }
        }
      } else if (p.y <= 0) {
        landed = true;
        if (q.mini) this.puddle(p.x, 0, p.z, q.mat.color, 0.07 + Math.random() * 0.04);
        else {
          this.puddle(p.x, 0, p.z, q.mat.color, 0.19 + Math.random() * 0.1);
          this.sfx.drip(false);
        }
      }
      if (landed) {
        q.state = 0;
        q.item = null;
        q.mesh.visible = false;
      }
    }

    // puddles spread out quickly, then slowly dry
    for (const st of this.stains) {
      if (st.life <= 0) continue;
      st.age += dt;
      st.life -= dt / 3.2;
      if (st.life <= 0) {
        st.mesh.visible = false;
        continue;
      }
      const e = Math.min(1, st.age / 0.28);
      st.mesh.scale.setScalar(st.size * (0.15 + 0.85 * (1 - (1 - e) * (1 - e))));
      st.mat.opacity = Math.min(0.55, st.life * 0.9);
    }
  }

  // ------------------------------------------------------------ effects
  private ripple(x: number, k = 1) {
    const b = SOY_BOWL;
    const r = this.ripples.find((q) => q.life <= 0) ?? this.ripples[0];
    r.life = 1;
    r.max = b.inner * 0.9 * k;
    r.mesh.position.set(clamp(x, b.x - 0.4, b.x + 0.4), b.level + 0.02, TRAY_Z);
    r.mesh.visible = true;
  }

  private updateEffects(dt: number) {
    this.updateDrops(dt);
    for (const r of this.ripples) {
      if (r.life <= 0) continue;
      r.life -= dt * 1.2;
      if (r.life <= 0) {
        r.mesh.visible = false;
        continue;
      }
      const p = 1 - r.life;
      r.mesh.scale.setScalar((0.25 + p * 0.85) * r.max);
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = r.life * 0.8;
    }

    // the wooden soy bowl jostles when a sushi is put in
    const g = this.soyGroup;
    if (this.soyShake > 0.01) {
      g.rotation.z = Math.sin(this.t * 38) * 0.06 * this.soyShake;
      g.rotation.x = Math.cos(this.t * 31) * 0.04 * this.soyShake;
      g.position.x = SOY_BOWL.x + Math.sin(this.t * 47) * 0.035 * this.soyShake;
      this.soyShake *= Math.exp(-5.5 * dt);
    } else if (this.soyShake > 0) {
      this.soyShake = 0;
      g.rotation.set(0, 0, 0);
      g.position.x = SOY_BOWL.x;
    }
  }
}
