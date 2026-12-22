/**
 * Hand tracking with the camera (MediaPipe hand landmarks, loaded from a CDN when the camera is turned on). Only one
 * hand is looked at. Everything is worked out on this device: the camera picture is never recorded, stored or sent
 * anywhere. Only the small hand model (a script and a model file) is downloaded.
 *
 * It tells where the hand is, how far the thumb and the index finger are apart (each one is a chopstick), whether they
 * are pinched, and whether the hand is a fist (the "right click").
 */
const VERSION = "0.10.14";
const VISION_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VERSION}/vision_bundle.mjs`;
const WASM_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VERSION}/wasm`;
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

/** what the camera sees of the hand in one frame; x and y are mirrored (like a mirror), 0..1 over the picture */
export interface HandSample {
  visible: boolean;
  /** the middle of the palm, mapped so that a comfortable part of the picture covers the whole screen */
  x: number;
  y: number;
  /** 0 = the thumb and the index finger touch, 1 = wide open: the gap between the two chopsticks */
  open: number;
  /** the thumb and the index finger are pinched (with some hysteresis) */
  pinch: boolean;
  /** a fist (all four fingers curled into the palm) */
  fist: boolean;
  /** the middle, ring and little fingers are curled tight: a fist that is being made */
  curled: boolean;
  /** the 21 points of the hand (mirrored, 0..1 over the picture), for the little preview */
  pts: [number, number][];
}

interface Landmark {
  x: number;
  y: number;
}

// the distance between the tips of the thumb and the index finger, in hand sizes
const OPEN_MIN = 0.12; // touching
const OPEN_MAX = 0.95; // wide open
const PINCH_CLOSE = 0.3;
const PINCH_OPEN = 0.5;
// a finger is curled when its tip is this close to the middle of the palm, in hand sizes
const CURL = 0.78;
const CURL_FREE = 1.0;

export class HandTracker {
  readonly video = document.createElement("video");
  private stream: MediaStream | null = null;
  private landmarker: { detectForVideo: (v: HTMLVideoElement, t: number) => { landmarks?: Landmark[][] }; close?: () => void } | null = null;
  private raf = 0;
  private stopped = false;
  private pinching = false;
  private fisting = false;
  private fistFrames = 0;
  private ratio = 1;
  private sx = 0.5;
  private sy = 0.5;
  private seen = false;
  private lastTime = -1;

  constructor() {
    this.video.playsInline = true;
    this.video.muted = true;
    this.video.autoplay = true;
  }

  /** open the camera and load the hand model; resolves when the first frames can be looked at */
  async start(onSample: (s: HandSample) => void, onState: (s: "loading" | "ready") => void) {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser cannot use the camera here.");
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 }, facingMode: "user" },
        audio: false,
      });
    } catch (e) {
      const n = (e as DOMException).name;
      throw new Error(
        n === "NotAllowedError" || n === "SecurityError"
          ? "The camera was not allowed."
          : n === "NotFoundError"
            ? "No camera was found."
            : "The camera could not be opened."
      );
    }
    if (this.stopped) {
      this.stop();
      return;
    }
    // the camera was allowed: now the hand model is loaded
    onState("loading");
    this.video.srcObject = this.stream;
    try {
      await this.video.play();
    } catch {
      /* the first frames come anyway */
    }
    try {
      // the hand model (a script and a few files) comes from the internet the first time
      const vision = (await import(/* @vite-ignore */ VISION_URL)) as {
        FilesetResolver: { forVisionTasks: (url: string) => Promise<unknown> };
        HandLandmarker: { createFromOptions: (fileset: unknown, opts: unknown) => Promise<unknown> };
      };
      const fileset = await vision.FilesetResolver.forVisionTasks(WASM_URL);
      const make = (delegate: "GPU" | "CPU") =>
        vision.HandLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL_URL, delegate },
          runningMode: "VIDEO",
          numHands: 1, // one hand only
        });
      try {
        this.landmarker = (await make("GPU")) as HandTracker["landmarker"];
      } catch {
        this.landmarker = (await make("CPU")) as HandTracker["landmarker"];
      }
    } catch {
      this.stop();
      throw new Error("The hand model could not be loaded (it needs the internet).");
    }
    if (this.stopped) {
      this.stop();
      return;
    }
    onState("ready");
    const loop = () => {
      if (this.stopped) return;
      this.raf = requestAnimationFrame(loop);
      const v = this.video;
      if (!this.landmarker || v.readyState < 2 || v.currentTime === this.lastTime) return;
      this.lastTime = v.currentTime;
      let lm: Landmark[] | undefined;
      try {
        lm = this.landmarker.detectForVideo(v, performance.now()).landmarks?.[0];
      } catch {
        return;
      }
      onSample(this.sample(lm, v.videoWidth || 640, v.videoHeight || 480));
    };
    this.raf = requestAnimationFrame(loop);
  }

  private sample(lm: Landmark[] | undefined, w: number, h: number): HandSample {
    if (!lm || lm.length < 21) {
      this.seen = false;
      this.fisting = false;
      this.fistFrames = 0;
      return { visible: false, x: this.sx, y: this.sy, open: 1, pinch: false, fist: false, curled: false, pts: [] };
    }
    const dist = (a: Landmark, b: Landmark) => Math.hypot((a.x - b.x) * w, (a.y - b.y) * h);
    // how big the hand is in the picture (wrist to the base of the middle finger), so that nothing depends on how
    // far the hand is from the camera
    const size = Math.max(1, dist(lm[0], lm[9]));

    // the middle of the palm does not move when the fingers pinch
    let px = 0;
    let py = 0;
    for (const i of [0, 5, 9, 13, 17]) {
      px += lm[i].x / 5;
      py += lm[i].y / 5;
    }
    const palm = { x: px, y: py };

    // thumb tip to index tip: the gap between the two chopsticks (a little smoothing, so that it does not tremble)
    const raw = dist(lm[4], lm[8]) / size;
    this.ratio = this.seen ? this.ratio + (raw - this.ratio) * 0.6 : raw;
    const ratio = this.ratio;
    const open = Math.min(1, Math.max(0, (ratio - OPEN_MIN) / (OPEN_MAX - OPEN_MIN)));
    if (!this.pinching && ratio < PINCH_CLOSE) this.pinching = true;
    else if (this.pinching && ratio > PINCH_OPEN) this.pinching = false;

    // fingers curled into the palm: index, middle, ring, little finger
    const tips = [8, 12, 16, 20].map((i) => dist(lm[i], palm as Landmark) / size);
    const curledN = tips.filter((d) => d < CURL).length;
    const curled = tips[1] < CURL && tips[2] < CURL && tips[3] < CURL;
    if (curledN === 4) this.fistFrames += 1;
    else this.fistFrames = 0;
    if (!this.fisting && this.fistFrames >= 3) this.fisting = true;
    else if (this.fisting && (tips.filter((d) => d > CURL_FREE).length >= 1 || curledN <= 2)) this.fisting = false;

    const mx = 1 - px; // a mirror: the hand moves to the right, the chopsticks go to the right
    // a comfortable part of the picture covers the whole screen
    const tx = Math.min(1, Math.max(0, (mx - 0.2) / 0.6));
    const ty = Math.min(1, Math.max(0, (py - 0.15) / 0.65));
    const k = this.seen ? 0.45 : 1;
    this.sx += (tx - this.sx) * k;
    this.sy += (ty - this.sy) * k;
    this.seen = true;
    return {
      visible: true,
      x: this.sx,
      y: this.sy,
      open,
      pinch: this.pinching,
      fist: this.fisting,
      curled,
      pts: lm.map((p) => [1 - p.x, p.y] as [number, number]),
    };
  }

  /** turn the camera off: the picture stops at once and the light of the camera goes out */
  stop() {
    this.stopped = true;
    cancelAnimationFrame(this.raf);
    this.landmarker?.close?.();
    this.landmarker = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
  }
}
