import { useEffect, useState } from "react";
import { ShojiPanel } from "./Shoji";

/** the frame is a tall one: its width and its height are in the ratio 1 : 3 */
const FRAME_W = 260;
const FRAME_H = FRAME_W * 3;

/** how much the frame is scaled so that it fits the window (the ratio never changes) */
function useFit() {
  const calc = () => Math.min(1.2, (window.innerHeight * 0.92) / FRAME_H, (window.innerWidth * 0.94) / FRAME_W);
  const [scale, setScale] = useState(calc);
  useEffect(() => {
    const f = () => setScale(calc());
    window.addEventListener("resize", f);
    return () => window.removeEventListener("resize", f);
  }, []);
  return scale;
}

/**
 * The only thing there is when the doors open: what the camera is for (and what it is not), and two ways to go on.
 * No title, no subtitle, no footnote. A tall frame (1 : 3) of plain paper, without the lattice.
 */
export function Notice({
  status,
  message,
  onCamera,
  onMouse,
}: {
  status: "idle" | "waiting" | "loading";
  message: string | null;
  onCamera: () => void;
  onMouse: () => void;
}) {
  const busy = status !== "idle";
  const scale = useFit();
  return (
    <div className="absolute inset-0 z-[60] flex items-center justify-center overflow-hidden" role="dialog" aria-label="Camera">
      <div className="shrink-0" style={{ width: FRAME_W, height: FRAME_H, transform: `scale(${scale})` }}>
        <ShojiPanel tall plain still className="h-full w-full">
          <div className="flex h-full flex-col items-center justify-between px-5 pb-6 pt-7 text-center">
            <div className="flex flex-col items-center gap-7">
              {/* two chopsticks, as a small drawing */}
              <svg width="64" height="64" viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden>
                <line x1="20" y1="6" x2="30" y2="58" />
                <line x1="30" y1="6" x2="34" y2="58" />
                <circle cx="46" cy="50" r="3" />
                <path d="M40 34c2-6 8-6 10 0" strokeDasharray="1 4" />
              </svg>
              <p className="text-[13px] leading-[1.75]">
                This game plays best with your camera and one hand: your thumb and index finger are the two chopsticks, and a
                fist is a right click.
              </p>
            </div>

            <div className="h-px w-10 bg-ink/40" aria-hidden />

            <p className="text-[13px] leading-[1.75]">
              The camera only looks for your hand, on this device. Nothing is recorded, saved or sent anywhere. Its picture stays
              hidden while you play: a button in the game, pressed by holding the chopsticks on it for 3 seconds, brings it up
              when you want to see it. The mouse works as well.
            </p>

            <div className="flex w-full flex-col gap-4">
              <p className="min-h-[2.6em] text-[12px] leading-snug" role="status" aria-live="polite">
                {message ?? (busy ? (status === "waiting" ? "Waiting for your answer…" : "Getting ready to see your hand…") : "")}
              </p>
              <div className="flex w-full flex-col gap-3">
                <button type="button" className="btn btn-go w-full" disabled={busy} onClick={onCamera}>
                  Allow camera
                </button>
                <button type="button" className="btn w-full" onClick={onMouse}>
                  Use the mouse
                </button>
              </div>
            </div>
          </div>
        </ShojiPanel>
      </div>
    </div>
  );
}
