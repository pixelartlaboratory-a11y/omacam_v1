// ---------- Palette ----------
export const CREAM = "#FFFCF0";
export const INK = "#100F0F";
export const WOOD_DARK = "#59290D";
export const WOOD_LIGHT = "#9D4310";
export const WOOD_BOWL = "#6A3413";
export const WOOD_PALE = "#D2A66B";

// ---------- World layout (units) ----------
/**
 * The chopsticks live in a vertical "control plane" (z = 0) that faces the camera. The tray stands a little further
 * back; what the sticks hold is drawn on the tray's depth, but always at the same place on the screen as the sticks.
 */
export const TRAY_CX = 0;
export const TRAY_Z = -3.9; // centre of the tray (its front edge is at z = -0.5)
export const TRAY_HW = 7.0; // half width  (it used to be 5.6)
export const TRAY_HALF_D = 3.4; // half depth (it used to be 2.6)
export const TRAY_TOP = 0.34; // surface where the sushi rest
export const TRAY_RIM = 0.58; // top of the tray rim
export const TRAY_RIM_T = 0.35;
export const BOWL_BOTTOM = TRAY_TOP + 0.12;

// ---------- Sushi ----------
/** the models are built at this size, and then shown a little bigger (SUSHI_SCALE) */
export const SUSHI_LEN = 1.1;
export const SUSHI_H = 0.54;
export const SUSHI_SCALE = 1.4;

/** one sushi at a time, in the free middle of the tray (the bowl is on the left), lying a little diagonal */
export const SLOT_COUNT = 1;
export const SLOT_YAW = 0.5;
export const SLOTS: { x: number; z: number }[] = [{ x: TRAY_CX + 1.7, z: TRAY_Z }];

// ---------- The soy sauce: a wooden bowl on the left side of the tray ----------
export interface BowlSpec {
  x: number;
  outer: number;
  inner: number;
  height: number;
  /** effective floor for a sushi inside the bowl */
  floor: number;
  /** top of the rim (absolute y) */
  rim: number;
  /** the surface of the sauce (absolute y) */
  level: number;
  color: string;
  content: string;
}

export const SOY_BOWL: BowlSpec = {
  x: TRAY_CX - 4.75,
  outer: 1.5,
  inner: 1.36,
  height: 0.95,
  floor: BOWL_BOTTOM,
  rim: TRAY_TOP + 0.95,
  level: TRAY_TOP + 0.62,
  color: WOOD_BOWL,
  content: "#3A271D",
};

// ---------- Chopsticks ----------
export const STICK_LEN = 6;
export const TIP_R = 0.06;
export const OPEN_GAP = 2.3;
export const MIN_GAP = 0.12;
export const GRIP_OFF = 0.2; // height of the grip above the item bottom
/** how far the hand can go to the left / right, and how low / high it can go */
export const HAND_MIN = -11.4;
export const HAND_MAX = 11.4;
export const HAND_BOTTOM = 0.3;
export const HAND_TOP = 9.0;

// ---------- The eating line ----------
/** a sushi lifted above this height (in the chopsticks' world) is eaten */
export const EAT_Y = 7.3;

// ---------- The camera button (a button of the page, pressed with the chopsticks) ----------
/** where it is, in the chopsticks' world (z = 0): hold the tips over it this long and the camera display comes / goes */
export const CAM_BTN = { x: 9.4, y: 3.2, hw: 1.55, hh: 0.95 };
export const CAM_DWELL = 3;

// ---------- What the camera of the game shows (in the chopsticks' world, z = 0) ----------
export const VIEW_X = 11.8;
export const VIEW_BOTTOM = -2.4;
export const VIEW_TOP = 9.0;

// ---------- bowl profiles (shared by the model) ----------
export function outerProfile(b: { outer: number; height: number }): [number, number][] {
  const R = b.outer;
  const H = b.height;
  return [
    [0, 0],
    [0.55 * R, 0],
    [0.63 * R, 0.1 * H],
    [0.78 * R, 0.22 * H],
    [0.92 * R, 0.58 * H],
    [R, H],
  ];
}
export function innerProfile(b: { inner: number; height: number }): [number, number][] {
  const r = b.inner;
  const H = b.height;
  const inB = 0.12;
  return [
    [r, H],
    [r * 0.95, 0.72 * H],
    [r * 0.8, 0.32 * H],
    [r * 0.62, inB + 0.04],
    [r * 0.5, inB],
    [0, inB],
  ];
}
export function profileRadius(pts: [number, number][], y: number) {
  for (let i = 0; i < pts.length - 1; i++) {
    const [r1, y1] = pts[i];
    const [r2, y2] = pts[i + 1];
    const lo = Math.min(y1, y2);
    const hi = Math.max(y1, y2);
    if (y >= lo && y <= hi && hi > lo) return r1 + (r2 - r1) * ((y - y1) / (y2 - y1));
  }
  return y > pts[0][1] ? pts[0][0] : pts[pts.length - 1][0];
}
