import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  CREAM,
  INK,
  STICK_LEN,
  SUSHI_H,
  SUSHI_LEN,
  TRAY_HALF_D,
  TRAY_CX,
  TRAY_HW,
  TRAY_RIM,
  TRAY_RIM_T,
  TRAY_TOP,
  WOOD_DARK,
  WOOD_LIGHT,
  WOOD_PALE,
  innerProfile,
  outerProfile,
  profileRadius,
  type BowlSpec,
} from "./constants";

export const lambert = (color: string) =>
  new THREE.MeshLambertMaterial({ color, flatShading: true });


export function box(
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0
) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

const edgeMat = (opacity: number, color = INK) =>
  new THREE.LineBasicMaterial({ color, transparent: true, opacity });

export function addEdges(mesh: THREE.Mesh, opacity = 0.3, color = INK) {
  const e = new THREE.LineSegments(
    new THREE.EdgesGeometry(mesh.geometry),
    edgeMat(opacity, color)
  );
  mesh.add(e);
  return mesh;
}

/** free GPU resources of an object tree */
export function disposeTree(obj: THREE.Object3D) {
  obj.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
    else if (mat) mat.dispose();
  });
}

/**
 * Static pieces that share a material are merged into one mesh: the alley and the table have well over a
 * hundred little boxes, and drawing them one by one is slow on phones.
 */
export function mergeStatic(root: THREE.Group) {
  const key = (m: THREE.Mesh) => {
    const a = m.material as THREE.MeshStandardMaterial & THREE.MeshBasicMaterial;
    return [
      a.type,
      a.color?.getHexString(),
      a.emissive ? a.emissive.getHexString() : "",
      a.emissiveIntensity,
      a.roughness,
      a.metalness,
      a.opacity,
      a.map ? a.map.id : 0,
      m.castShadow,
      m.receiveShadow,
    ].join("|");
  };
  const buckets = new Map<string, THREE.Mesh[]>();
  for (const c of [...root.children]) {
    const m = c as THREE.Mesh;
    if (!m.isMesh || m.children.length) continue;
    const k = key(m);
    const list = buckets.get(k);
    if (list) list.push(m);
    else buckets.set(k, [m]);
  }
  buckets.forEach((list) => {
    if (list.length < 2) return;
    const geos = list.map((m) => {
      m.updateMatrix();
      const g = m.geometry.clone();
      g.applyMatrix4(m.matrix);
      return g;
    });
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    if (!merged) return;
    const mesh = new THREE.Mesh(merged, list[0].material);
    mesh.castShadow = list[0].castShadow;
    mesh.receiveShadow = list[0].receiveShadow;
    root.add(mesh);
    for (const m of list) {
      root.remove(m);
      m.geometry.dispose();
      if (m.material !== list[0].material) (m.material as THREE.Material).dispose();
    }
  });
}

// ---------------------------------------------------------------- ground
export function buildGround() {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(120, 120),
    new THREE.ShadowMaterial({ opacity: 0.16 })
  );
  m.rotation.x = -Math.PI / 2;
  m.receiveShadow = true;
  return m;
}

// ---------------------------------------------------------------- tray
export function buildTray() {
  const g = new THREE.Group();
  const dark = lambert(WOOD_DARK);
  const light = lambert(WOOD_LIGHT);
  const W = TRAY_HW * 2;
  const D = TRAY_HALF_D * 2;

  const baseH = TRAY_TOP - 0.04;
  g.add(addEdges(box(W, baseH, D, dark, 0, baseH / 2, 0), 0.35, INK));

  const inner = box(W - TRAY_RIM_T * 2, 0.04, D - TRAY_RIM_T * 2, light, 0, TRAY_TOP - 0.02, 0);
  inner.castShadow = false;
  g.add(inner);

  const rimH = TRAY_RIM - baseH;
  const ry = baseH + rimH / 2;
  g.add(addEdges(box(W, rimH, TRAY_RIM_T, dark, 0, ry, D / 2 - TRAY_RIM_T / 2), 0.4, INK));
  g.add(addEdges(box(W, rimH, TRAY_RIM_T, dark, 0, ry, -D / 2 + TRAY_RIM_T / 2), 0.4, INK));
  const sideD = D - TRAY_RIM_T * 2;
  g.add(addEdges(box(TRAY_RIM_T, rimH, sideD, dark, W / 2 - TRAY_RIM_T / 2, ry, 0), 0.4, INK));
  g.add(addEdges(box(TRAY_RIM_T, rimH, sideD, dark, -W / 2 + TRAY_RIM_T / 2, ry, 0), 0.4, INK));

  // thin inlay frame on the inner panel
  const lineMat = lambert(WOOD_DARK);
  const hx = TRAY_HW - TRAY_RIM_T - 0.35;
  const hz = TRAY_HALF_D - TRAY_RIM_T - 0.35;
  const ly = TRAY_TOP + 0.006;
  const lt = 0.045;
  const mk = (w: number, d: number, x: number, z: number) => {
    const m = box(w, 0.012, d, lineMat, x, ly, z);
    m.castShadow = false;
    return m;
  };
  g.add(mk(hx * 2, lt, 0, hz));
  g.add(mk(hx * 2, lt, 0, -hz));
  g.add(mk(lt, hz * 2, hx, 0));
  g.add(mk(lt, hz * 2, -hx, 0));

  // faint wood grain
  const grain = new THREE.MeshLambertMaterial({ color: WOOD_DARK, transparent: true, opacity: 0.22 });
  let seed = 7;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let i = 0; i < 26; i++) {
    const len = 1.2 + rnd() * 3.6;
    const x = (rnd() - 0.5) * (hx * 2 - len);
    const z = (rnd() - 0.5) * (hz * 2 - 0.3);
    const m = box(len, 0.008, 0.018, grain, x, TRAY_TOP + 0.004, z);
    m.castShadow = false;
    g.add(m);
  }
  g.position.x = TRAY_CX;
  mergeStatic(g);
  return g;
}

// ---------------------------------------------------------------- the bowl of soy sauce
export function buildBowl(spec: BowlSpec) {
  const g = new THREE.Group();
  g.position.set(spec.x, TRAY_TOP, 0);
  const R = spec.outer;
  const r = spec.inner;
  const H = spec.height;
  const outerPts = outerProfile(spec);
  const innerPts = innerProfile(spec);
  const seg = 18;

  const woodMat = new THREE.MeshLambertMaterial({ color: spec.color, flatShading: true, side: THREE.DoubleSide });
  const outer = new THREE.Mesh(new THREE.LatheGeometry(outerPts.map(([a, b]) => new THREE.Vector2(a, b)), seg), woodMat);
  const inner = new THREE.Mesh(new THREE.LatheGeometry(innerPts.map(([a, b]) => new THREE.Vector2(a, b)), seg), woodMat);
  outer.castShadow = true;
  outer.receiveShadow = true;
  inner.receiveShadow = true;
  g.add(outer, inner);

  const rim = new THREE.Mesh(new THREE.RingGeometry(r, R, seg), woodMat);
  rim.rotation.x = -Math.PI / 2;
  rim.position.y = H + 0.001;
  rim.receiveShadow = true;
  g.add(rim);

  // the sauce
  const levelRel = spec.level - TRAY_TOP;
  const rLevel = profileRadius(innerPts, levelRel);
  const sauce = new THREE.Mesh(
    new THREE.CylinderGeometry(rLevel * 0.98, rLevel * 0.98, 0.02, seg),
    new THREE.MeshStandardMaterial({ color: spec.content, roughness: 0.18, metalness: 0.05, flatShading: true })
  );
  sauce.position.y = levelRel;
  sauce.receiveShadow = true;
  g.add(sauce);
  return { group: g };
}

// ---------------------------------------------------------------- chopstick
/** dark wood, tapering to the tip, with one thin ivory band near the handle end */
export const WOOD_STICK = "#3A2217";
export const IVORY = "#EFE6CF";
export function buildChopstick() {
  const g = new THREE.Group();
  const L = STICK_LEN;
  const rTop = 0.14;
  const rTip = 0.06;
  const geo = new THREE.CylinderGeometry(rTop, rTip, L, 8, 1);
  geo.translate(0, L / 2, 0);
  const bodyMat = new THREE.MeshStandardMaterial({
    color: WOOD_STICK,
    roughness: 0.5,
    metalness: 0.0,
    flatShading: true,
    emissive: "#1A0E09",
  });
  const body = new THREE.Mesh(geo, bodyMat);
  body.castShadow = true;
  g.add(body);

  // the ivory band: a thin ring a little below the handle end
  const bandMat = new THREE.MeshStandardMaterial({ color: IVORY, roughness: 0.4, flatShading: true });
  const y0 = 0.8;
  const y1 = 0.86;
  const rAt = (f: number) => rTip + (rTop - rTip) * f;
  const bandGeo = new THREE.CylinderGeometry(rAt(y1) + 0.012, rAt(y0) + 0.012, L * (y1 - y0), 8);
  bandGeo.translate(0, L * ((y0 + y1) / 2), 0);
  const band = new THREE.Mesh(bandGeo, bandMat);
  band.castShadow = true;
  g.add(band);

  return { group: g, bandMat, bodyMat };
}

// ---------------------------------------------------------------- sushi
export type SushiKind =
  | "maguro"
  | "sake"
  | "tamago"
  | "ebi"
  | "unagi"
  | "ika"
  | "kappa"
  | "ikura"
  | "eggcubes"
  | "inari"
  | "uni"
  | "hotate"
  | "caviar"
  | "wagyu";

/** the shapes of sushi: a new sushi is chosen to look different from the ones on the tray */
export type SushiGroup = "nigiri" | "gunkan" | "maki" | "other";

export const SUSHI_INFO: Record<SushiKind, { name: string; jp: string; group: SushiGroup }> = {
  maguro: { name: "Maguro", jp: "鮪", group: "nigiri" },
  sake: { name: "Sake", jp: "鮭", group: "nigiri" },
  tamago: { name: "Tamago", jp: "玉子", group: "nigiri" },
  ebi: { name: "Ebi", jp: "海老", group: "nigiri" },
  unagi: { name: "Unagi", jp: "鰻", group: "nigiri" },
  ika: { name: "Ika", jp: "烏賊", group: "nigiri" },
  wagyu: { name: "Wagyu", jp: "和牛", group: "nigiri" },
  kappa: { name: "Kappa maki", jp: "河童巻", group: "maki" },
  ikura: { name: "Ikura", jp: "いくら", group: "gunkan" },
  uni: { name: "Uni", jp: "雲丹", group: "gunkan" },
  caviar: { name: "Caviar", jp: "キャビア", group: "gunkan" },
  eggcubes: { name: "Egg cubes", jp: "玉子焼", group: "other" },
  inari: { name: "Inari", jp: "稲荷", group: "other" },
  hotate: { name: "Hotate", jp: "帆立", group: "other" },
};
export const SUSHI_KINDS = Object.keys(SUSHI_INFO) as SushiKind[];


export const TOP_COLOR: Record<SushiKind, string> = {
  maguro: "#AF3029",
  sake: "#BC5215",
  tamago: "#AD8301",
  ebi: "#F1DFC2",
  unagi: "#4A2410",
  ika: "#EFE8D6",
  kappa: "#1D2A22", // nori
  ikura: "#D4571F",
  eggcubes: "#E6B73C",
  inari: "#B4691F",
  uni: "#E9A83A",
  hotate: "#F2E7D3",
  caviar: "#22222B",
  wagyu: "#C96F5C",
};
export const RICE_H = 0.36;
const NORI = "#1D2A22";
const GOLD = "#D8B24A";

function chamferTop(geo: THREE.BoxGeometry, sx: number, sz: number) {
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    if (pos.getY(i) > 0) {
      pos.setX(i, pos.getX(i) * sx);
      pos.setZ(i, pos.getZ(i) * sz);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

function roundedRect(w: number, d: number, r: number) {
  const s = new THREE.Shape();
  const x = -w / 2;
  const y = -d / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0, false);
  s.lineTo(x + w, y + d - r);
  s.absarc(x + w - r, y + d - r, r, 0, Math.PI / 2, false);
  s.lineTo(x + r, y + d);
  s.absarc(x + r, y + d - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(x, y + r);
  s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5, false);
  return s;
}

/** a standing ring (a band of nori, a gold rim): w x d outside, t thick, h tall, standing on y = 0 */
function ringGeo(w: number, d: number, r: number, t: number, h: number) {
  const outer = roundedRect(w, d, r);
  outer.holes.push(roundedRect(w - 2 * t, d - 2 * t, Math.max(0.02, r - t)));
  const geo = new THREE.ExtrudeGeometry(outer, { depth: h, bevelEnabled: false, curveSegments: 4 });
  geo.rotateX(-Math.PI / 2);
  return geo;
}

/** a heap of small balls (roe, caviar), merged into one mesh */
function heap(points: [number, number, number][], r: number, mat: THREE.Material) {
  const geos = points.map(([x, y, z]) => {
    const s = new THREE.SphereGeometry(r, 6, 4);
    s.translate(x, y, z);
    return s;
  });
  const merged = mergeGeometries(geos, false)!;
  geos.forEach((q) => q.dispose());
  const m = new THREE.Mesh(merged, mat);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/** balls on an ellipse + a few in the middle, layer by layer: a little mound */
function mound(layers: { y: number; n: number; rx: number; rz: number; mid?: number[] }[]) {
  const pts: [number, number, number][] = [];
  layers.forEach((L, li) => {
    for (let i = 0; i < L.n; i++) {
      const a = (i / L.n) * Math.PI * 2 + li * 0.5;
      pts.push([Math.cos(a) * L.rx, L.y, Math.sin(a) * L.rz]);
    }
    (L.mid ?? []).forEach((x) => pts.push([x, L.y, 0]));
  });
  return pts;
}

const lam = (color: string, extra: Partial<THREE.MeshLambertMaterialParameters> = {}) =>
  new THREE.MeshLambertMaterial({ color, flatShading: true, ...extra });
export function buildSushi(kind: SushiKind) {
  const g = new THREE.Group();
  const riceBase = new THREE.Color("#FFFCF0");
  const topBase = new THREE.Color(TOP_COLOR[kind]);
  const riceMat = new THREE.MeshLambertMaterial({ color: riceBase.clone(), flatShading: true });
  const topMat = new THREE.MeshLambertMaterial({ color: topBase.clone(), flatShading: true });
  const noriMat = lam(NORI);
  const goldMat = lam(GOLD, { emissive: new THREE.Color("#6A4F10") });

  const solid = <T extends THREE.Mesh>(m: T, edges = 0): T => {
    m.castShadow = true;
    m.receiveShadow = true;
    if (edges) addEdges(m, edges);
    return m;
  };
  const put = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, edges = 0) => {
    const m = solid(new THREE.Mesh(geo, mat), edges);
    m.position.set(x, y, z);
    g.add(m);
    return m;
  };
  /** a thin flat mark on top of the fish */
  const surfaceY = SUSHI_H + 0.004;
  const stripe = (w: number, d: number, x: number, rotY: number, color: string, op = 1, z = 0) => {
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(w, 0.012, d),
      new THREE.MeshBasicMaterial({ color, transparent: op < 1, opacity: op })
    );
    m.position.set(x, surfaceY, z);
    m.rotation.y = rotY;
    g.add(m);
  };

  // ---------------------------------------------------------------- the classic nigiri: rice + a slice
  const nigiri = () => {
    const riceH = RICE_H;
    put(chamferTop(new THREE.BoxGeometry(SUSHI_LEN, riceH, 0.6), 0.94, 0.9), riceMat, 0, riceH / 2, 0, 0.28).userData.part = "rice";
    const topH = SUSHI_H - riceH + 0.02;
    put(
      chamferTop(new THREE.BoxGeometry(SUSHI_LEN + 0.12, topH, 0.7), 0.88, 0.84),
      topMat,
      0,
      riceH - 0.02 + topH / 2,
      0,
      0.35
    );
  };

  // ---------------------------------------------------------------- the gunkan: a wall of nori around rice
  const gunkan = (wallH: number, riceTop: number) => {
    put(chamferTop(new THREE.BoxGeometry(0.9, riceTop, 0.44), 0.96, 0.94), riceMat, 0, riceTop / 2, 0);
    put(ringGeo(1.06, 0.62, 0.25, 0.045, wallH), noriMat, 0, 0, 0);
  };

  switch (kind) {
    case "maguro":
    case "sake":
    case "tamago":
    case "ebi":
    case "unagi":
    case "ika":
    case "wagyu":
      nigiri();
      break;

    case "kappa": {
      // two little nori rolls lying side by side, the cut faces look at the player
      const r = 0.265;
      const len = 0.6;
      for (const x of [-0.275, 0.275]) {
        const body = put(new THREE.CylinderGeometry(r, r, len, 10, 1, true), topMat, x, r, 0);
        body.rotation.x = Math.PI / 2;
        for (const s of [-1, 1]) {
          const face = new THREE.Mesh(new THREE.CircleGeometry(r - 0.03, 10), riceMat);
          face.position.set(x, r, s * (len / 2 + 0.002));
          face.rotation.y = s > 0 ? 0 : Math.PI;
          g.add(face);
          const ring = new THREE.Mesh(new THREE.RingGeometry(r - 0.03, r, 10), noriMat);
          ring.position.set(x, r, s * (len / 2 + 0.003));
          ring.rotation.y = s > 0 ? 0 : Math.PI;
          g.add(ring);
          const cuke = new THREE.Mesh(new THREE.CircleGeometry(0.105, 8), lam("#7FA650"));
          cuke.position.set(x, r, s * (len / 2 + 0.004));
          cuke.rotation.y = s > 0 ? 0 : Math.PI;
          g.add(cuke);
        }
      }
      break;
    }

    case "ikura": {
      // gunkan with a heap of salmon roe
      gunkan(0.34, 0.2);
      const roe = heap(
        mound([
          { y: 0.27, n: 9, rx: 0.32, rz: 0.14, mid: [-0.12, 0.12] },
          { y: 0.355, n: 6, rx: 0.2, rz: 0.075, mid: [0] },
          { y: 0.435, n: 2, rx: 0.08, rz: 0.0 },
        ]),
        0.07,
        topMat
      );
      g.add(roe);
      break;
    }

    case "uni": {
      // gunkan with soft golden tongues of sea urchin
      gunkan(0.34, 0.2);
      const tongue = (x: number, y: number, z: number, sx: number, rot: number) => {
        const m = put(new THREE.SphereGeometry(0.16, 7, 5), topMat, x, y, z);
        m.scale.set(sx, 0.62, 0.8);
        m.rotation.y = rot;
      };
      tongue(-0.27, 0.3, 0.02, 1.1, 0.3);
      tongue(0, 0.31, -0.03, 1.25, -0.2);
      tongue(0.27, 0.3, 0.03, 1.1, 0.4);
      tongue(-0.1, 0.4, 0.0, 0.95, -0.4);
      tongue(0.14, 0.42, 0.02, 0.9, 0.5);
      break;
    }

    case "eggcubes": {
      // two cubes of rolled omelette on a pad of rice
      put(chamferTop(new THREE.BoxGeometry(1.0, 0.2, 0.58), 0.94, 0.9), riceMat, 0, 0.1, 0, 0.28);
      [-1, 1].forEach((s) => {
        const cube = new THREE.Group();
        cube.position.set(s * 0.265, 0.2 + 0.17 - 0.005, 0);
        cube.rotation.y = s * 0.07;
        const body = solid(new THREE.Mesh(new THREE.BoxGeometry(0.47, 0.34, 0.5), topMat), 0.35);
        cube.add(body);
        const crust = new THREE.Mesh(new THREE.BoxGeometry(0.43, 0.012, 0.46), lam("#C07A1C"));
        crust.position.y = 0.176;
        cube.add(crust);
        for (const y of [-0.07, 0.05]) {
          const line = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.014, 0.006), lam("#C9962D"));
          line.position.set(0, y, 0.251);
          cube.add(line);
        }
        g.add(cube);
      });
      break;
    }

    case "inari": {
      // a golden tofu pouch with rice and sesame showing at the top
      put(chamferTop(new THREE.BoxGeometry(1.04, 0.44, 0.6), 0.86, 0.8), topMat, 0, 0.22, 0, 0.35);
      for (const x of [-0.33, -0.11, 0.11, 0.33]) {
        const rib = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.34, 0.01), lam("#8F4F14"));
        rib.position.set(x, 0.21, 0.302);
        g.add(rib);
      }
      put(chamferTop(new THREE.BoxGeometry(0.78, 0.12, 0.42), 0.9, 0.86), riceMat, 0, 0.48, 0);
      const seeds: [number, number][] = [[-0.25, 0.05], [-0.1, -0.1], [0.04, 0.08], [0.17, -0.05], [0.28, 0.07], [0.0, -0.02]];
      seeds.forEach(([x, z]) => {
        const sd = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.018, 0.03), lam("#241709"));
        sd.position.set(x, 0.545, z);
        sd.rotation.y = x * 7;
        g.add(sd);
      });
      break;
    }

    case "hotate": {
      // a thick round scallop, lightly seared on top, with three dots of roe
      put(chamferTop(new THREE.BoxGeometry(SUSHI_LEN, 0.36, 0.6), 0.94, 0.9), riceMat, 0, 0.18, 0, 0.28);
      put(new THREE.CylinderGeometry(0.37, 0.4, 0.2, 10), topMat, 0, 0.44, 0, 0.3);
      put(new THREE.CylinderGeometry(0.27, 0.3, 0.02, 10), lam("#D9A25E"), 0, 0.545, 0);
      for (const [x, z] of [[-0.12, 0.02], [0.05, -0.08], [0.13, 0.08]] as [number, number][]) {
        put(new THREE.SphereGeometry(0.05, 6, 4), lam("#D4571F"), x, 0.575, z);
      }
      break;
    }

    case "caviar": {
      // the showpiece: a gunkan with a gold rim, a heap of black caviar, a flake of gold leaf and a little herb
      gunkan(0.36, 0.2);
      put(ringGeo(1.06, 0.62, 0.25, 0.045, 0.03), goldMat, 0, 0.36, 0);
      g.add(
        heap(
          mound([
            { y: 0.255, n: 10, rx: 0.36, rz: 0.15, mid: [-0.15, 0.0, 0.15] },
            { y: 0.335, n: 7, rx: 0.23, rz: 0.09, mid: [0] },
            { y: 0.41, n: 3, rx: 0.1, rz: 0.03 },
          ]),
          0.052,
          topMat
        )
      );
      const leaf = put(new THREE.BoxGeometry(0.24, 0.012, 0.17), goldMat, 0.06, 0.47, 0.02);
      leaf.rotation.y = 0.55;
      const leaf2 = put(new THREE.BoxGeometry(0.12, 0.012, 0.09), goldMat, -0.22, 0.43, -0.06);
      leaf2.rotation.y = -0.4;
      const herb = lam("#5E9A4F");
      const h1 = put(new THREE.BoxGeometry(0.07, 0.01, 0.17), herb, 0.3, 0.43, 0.07);
      h1.rotation.set(0.0, 0.8, 0.5);
      const h2 = put(new THREE.BoxGeometry(0.07, 0.01, 0.15), herb, 0.34, 0.435, 0.0);
      h2.rotation.set(0.0, -0.5, -0.45);
      break;
    }
  }

  // ---------------------------------------------------------------- the marks of the nigiri kinds
  if (kind === "sake") {
    stripe(0.045, 0.46, -0.26, 0.5, CREAM, 0.85);
    stripe(0.045, 0.46, 0.0, 0.5, CREAM, 0.85);
    stripe(0.045, 0.46, 0.26, 0.5, CREAM, 0.85);
  } else if (kind === "ebi") {
    stripe(0.07, 0.5, -0.32, 0, "#AF3029");
    stripe(0.07, 0.5, 0, 0, "#AF3029");
    stripe(0.07, 0.5, 0.32, 0, "#AF3029");
  } else if (kind === "unagi") {
    stripe(0.04, 0.44, -0.3, -0.6, "#9D4310", 0.9);
    stripe(0.04, 0.44, -0.05, -0.6, "#9D4310", 0.9);
    stripe(0.04, 0.44, 0.2, -0.6, "#9D4310", 0.9);
  } else if (kind === "maguro") {
    stripe(0.03, 0.4, 0.12, 0.35, "#FFFCF0", 0.35);
  } else if (kind === "tamago") {
    const nori = box(0.2, SUSHI_H + 0.008, 0.74, lambert(INK), 0, (SUSHI_H + 0.008) / 2, 0);
    addEdges(nori, 0.2, CREAM);
    g.add(nori);
  } else if (kind === "ika") {
    // the criss-cross cuts of the squid
    for (const x of [-0.36, -0.12, 0.12, 0.36]) stripe(0.02, 0.5, x, 0.85, "#B9B19A", 0.8);
    for (const x of [-0.36, -0.12, 0.12, 0.36]) stripe(0.02, 0.5, x, -0.85, "#B9B19A", 0.8);
  } else if (kind === "wagyu") {
    // marbling, seared marks, a dollop of caviar, gold leaf and a chive
    stripe(0.025, 0.4, -0.38, 0.6, "#F3D9CF", 0.8);
    stripe(0.025, 0.36, -0.12, -0.5, "#F3D9CF", 0.8);
    stripe(0.025, 0.4, 0.3, 0.7, "#F3D9CF", 0.7);
    stripe(0.04, 0.46, -0.28, 0.5, "#3E2118", 0.8);
    stripe(0.04, 0.46, -0.02, 0.5, "#3E2118", 0.8);
    g.add(
      heap(
        mound([
          { y: SUSHI_H + 0.035, n: 5, rx: 0.09, rz: 0.07 },
          { y: SUSHI_H + 0.085, n: 1, rx: 0, rz: 0 },
        ]),
        0.042,
        lam("#22222B")
      ).translateX(0.2)
    );
    const leaf = put(new THREE.BoxGeometry(0.16, 0.012, 0.12), goldMat, -0.02, SUSHI_H + 0.012, 0.06);
    leaf.rotation.y = 0.4;
    const chive = put(new THREE.BoxGeometry(0.04, 0.012, 0.26), lam("#4E8A3F"), 0.38, SUSHI_H + 0.014, -0.02);
    chive.rotation.y = -0.7;
  }

  return { group: g, riceMat, topMat, riceBase, topBase };
}

// ---------------------------------------------------------------- misc
export function buildRipple() {
  const m = new THREE.Mesh(
    new THREE.RingGeometry(0.9, 1.0, 20),
    new THREE.MeshBasicMaterial({
      color: CREAM,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  m.rotation.x = -Math.PI / 2;
  m.visible = false;
  return m;
}

/** a small wooden rest for the chopsticks (they lie on it, aside, before the game starts) */
export function buildRest() {
  const g = new THREE.Group();
  g.add(addEdges(box(0.55, 0.2, 1.0, lambert(WOOD_PALE), 0, 0.1, 0), 0.3, INK));
  return g;
}
