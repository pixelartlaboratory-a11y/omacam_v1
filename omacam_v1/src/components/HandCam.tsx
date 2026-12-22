import { useEffect, useRef } from "react";
import type { HandSample, HandTracker } from "../game/hand";

/**
 * What the camera sees. It takes the whole lower third of the page: the picture fills that section edge to edge, with
 * the points of the hand drawn over it. It comes up from the bottom when the camera button is pressed with the
 * chopsticks. When it is down it is out of sight, but still mounted: the camera keeps looking for the hand.
 */
export function HandCam({
  tracker,
  state,
  getSample,
  shown,
  onStop,
}: {
  tracker: HandTracker | null;
  state: "loading" | "ready";
  getSample: () => HandSample | null;
  shown: boolean;
  onStop: () => void;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const caption = useRef<HTMLDivElement>(null);

  // the camera picture, mirrored, filling the whole section
  useEffect(() => {
    const el = holder.current;
    if (!el || !tracker) return;
    const v = tracker.video;
    v.style.cssText = "position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:50% 50%;transform:scaleX(-1)";
    el.appendChild(v);
    return () => {
      if (v.parentElement === el) el.removeChild(v);
    };
  }, [tracker]);

  // the points of the hand (only drawn while the picture is in view)
  useEffect(() => {
    if (!shown) return;
    let raf = 0;
    const frameFn = () => {
      raf = requestAnimationFrame(frameFn);
      const c = canvas.current;
      const ctx = c?.getContext("2d");
      if (!c || !ctx) return;
      const W = c.clientWidth;
      const H = c.clientHeight;
      if (W > 0 && (c.width !== W || c.height !== H)) {
        c.width = W;
        c.height = H;
      }
      ctx.clearRect(0, 0, c.width, c.height);
      const s = getSample();
      if (caption.current) {
        caption.current.textContent =
          state === "loading" || !tracker ? "Camera…" : !s || !s.visible ? "Show one hand" : s.fist ? "Fist" : s.pinch ? "Pinch" : "Open";
      }
      const v = tracker?.video;
      if (!s || !s.visible || s.pts.length < 21 || !v || !v.videoWidth) return;
      // the picture is cropped to fill the section ("cover"): the points are placed the same way
      const k = Math.max(c.width / v.videoWidth, c.height / v.videoHeight);
      const dw = v.videoWidth * k;
      const dh = v.videoHeight * k;
      const ox = (c.width - dw) / 2;
      const oy = (c.height - dh) / 2;
      const P = (i: number) => [ox + s.pts[i][0] * dw, oy + s.pts[i][1] * dh] as const;
      ctx.fillStyle = "rgba(255,255,255,0.9)";
      for (let i = 0; i < 21; i++) {
        const [x, y] = P(i);
        ctx.beginPath();
        ctx.arc(x, y, 3, 0, Math.PI * 2);
        ctx.fill();
      }
      const [tx, ty] = P(4);
      const [ix, iy] = P(8);
      const hot = s.pinch || s.fist;
      ctx.strokeStyle = hot ? "#E0453A" : "#FFFFFF";
      ctx.fillStyle = hot ? "#E0453A" : "#FFFFFF";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(ix, iy);
      ctx.stroke();
      for (const [x, y] of [
        [tx, ty],
        [ix, iy],
      ]) {
        ctx.beginPath();
        ctx.arc(x, y, 6.5, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    raf = requestAnimationFrame(frameFn);
    return () => cancelAnimationFrame(raf);
  }, [getSample, state, tracker, shown]);

  return (
    <div
      className="pointer-events-none absolute inset-x-0 bottom-0 z-30 overflow-hidden bg-black text-white"
      style={{
        height: "33.3333%",
        transform: shown ? "translateY(0)" : "translateY(101%)",
        transition: "transform 650ms cubic-bezier(0.22, 0.8, 0.2, 1)",
      }}
      aria-label="Camera"
      aria-hidden={!shown}
    >
      <div ref={holder} className="absolute inset-0" />
      <canvas ref={canvas} className="absolute inset-0 h-full w-full" />
      <div
        ref={caption}
        className="absolute bottom-3 left-3 bg-black/70 px-2.5 py-1.5 text-[11px] uppercase tracking-[0.18em] text-white"
        aria-live="off"
      />
      <div className="absolute left-3 top-3 max-w-[40%] bg-black/55 px-2.5 py-1.5 text-[10px] leading-snug tracking-[0.1em] text-white/85">
        Hold the chopsticks on the camera button for 3 seconds to put the picture away.
      </div>
      <button
        type="button"
        data-ui
        onClick={onStop}
        tabIndex={shown ? 0 : -1}
        className="pointer-events-auto absolute right-3 top-3 border border-white/70 bg-black/60 px-2.5 py-1.5 text-[10px] uppercase tracking-[0.18em] text-white transition-colors hover:bg-white hover:text-black"
      >
        Camera off
      </button>
    </div>
  );
}
