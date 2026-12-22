import { useEffect, useRef, useState } from "react";
import type { GameEvent } from "../game/engine";
import { cn } from "../utils/cn";

interface Step {
  key: GameEvent;
  hand: string;
  mouse: string;
}

// practice notes: each one ticks itself off when the thing it asks for has been done
const STEPS: Step[] = [
  {
    key: "move",
    hand: "Move your hand. The chopsticks follow it.",
    mouse: "Move the mouse. The chopsticks follow it.",
  },
  {
    key: "grab",
    hand: "Bring thumb and index finger together: the sticks close. Pick up the sushi on the tray.",
    mouse: "Hold the left button: the sticks close. Pick up the sushi on the tray.",
  },
  {
    key: "dip",
    hand: "Dip it in the soy sauce, on the left. It drips: touch the edge of the bowl to wipe the drops off.",
    mouse: "Dip it in the soy sauce, on the left. It drips: touch the edge of the bowl to wipe the drops off.",
  },
  {
    key: "eat",
    hand: "Lift it across the dashed line to eat it. Another sushi takes its place.",
    mouse: "Lift it across the dashed line to eat it. Another sushi takes its place.",
  },
];

const CLOSING_MOUSE = "That is all. Enjoy your sushi.";
const CLOSING_HAND = "That is all. Hold the chopsticks on the camera button for 3 seconds if you want to see the camera. Enjoy your sushi.";

/** small paper notes that teach by practice, only the first time. They stand in the middle, at the bottom of the game. */
export function Notes({
  mode,
  event,
  onDone,
}: {
  mode: "hand" | "mouse";
  event: { name: GameEvent; n: number } | null;
  onDone: () => void;
}) {
  const [step, setStep] = useState(0);
  const [ticked, setTicked] = useState(false);
  const seen = useRef(new Set<GameEvent>());
  const tickedRef = useRef(false);
  tickedRef.current = ticked;

  // what has been done (also remembered for the notes that come later)
  useEffect(() => {
    if (!event) return;
    seen.current.add(event.name);
    if (step < STEPS.length && !tickedRef.current && STEPS[step].key === event.name) setTicked(true);
  }, [event, step]);

  // a note that asks for something already done ticks itself (and so does one whose next steps are done already)
  useEffect(() => {
    if (step < STEPS.length && !ticked && STEPS.slice(step).some((s) => seen.current.has(s.key))) {
      const id = window.setTimeout(() => setTicked(true), 500);
      return () => window.clearTimeout(id);
    }
  }, [step, ticked]);

  // ticked: a moment, then the next note
  useEffect(() => {
    if (!ticked) return;
    const id = window.setTimeout(() => {
      setTicked(false);
      setStep((s) => s + 1);
    }, 850);
    return () => window.clearTimeout(id);
  }, [ticked]);

  // after the last one, a closing line, then the notes go
  const closingText = mode === "hand" ? CLOSING_HAND : CLOSING_MOUSE;
  useEffect(() => {
    if (step < STEPS.length) return;
    const id = window.setTimeout(onDone, mode === "hand" ? 6500 : 3800);
    return () => window.clearTimeout(id);
  }, [step, onDone, mode]);

  const closing = step >= STEPS.length;
  const done = STEPS.slice(Math.max(0, step - 1), Math.min(step, STEPS.length));
  return (
    <div
      className="absolute inset-x-0 bottom-[2.5%] z-20 mx-auto flex w-[min(340px,92%)] flex-col items-center gap-3 text-center"
      data-ui
    >
      {done.map((s) => (
        <div key={s.key} className="note-done flex max-w-full items-center justify-center gap-2 px-1 text-[9.5px] uppercase tracking-[0.14em]">
          <span aria-hidden>✓</span>
          <span className="truncate line-through">{(mode === "hand" ? s.hand : s.mouse).split(/[.:]/)[0]}</span>
        </div>
      ))}
      <div key={closing ? "end" : step} className="note note-centered card-in w-full" role="note">
        <div className="flex flex-col items-center gap-2">
          <span
            className={cn(
              "flex h-[15px] w-[15px] shrink-0 items-center justify-center border border-ink text-[10px] leading-none transition-colors duration-200",
              (ticked || closing) && "bg-ink text-cream"
            )}
            aria-hidden
          >
            {(ticked || closing) && "✓"}
          </span>
          <p className="text-[11.5px] leading-[1.6]">{closing ? closingText : mode === "hand" ? STEPS[step].hand : STEPS[step].mouse}</p>
        </div>
        <div className="mt-2.5 flex items-center justify-center gap-5 text-[9px] uppercase tracking-[0.2em] opacity-60">
          {!closing && <span>{`${step + 1} / ${STEPS.length}`}</span>}
          <button type="button" className="uppercase tracking-[0.2em] underline-offset-2 hover:underline" onClick={onDone}>
            {closing ? "close" : "skip"}
          </button>
        </div>
      </div>
    </div>
  );
}
