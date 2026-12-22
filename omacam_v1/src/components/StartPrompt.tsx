/**
 * The chopsticks lie aside. With the camera: "Show one hand", and when the hand is seen: "Fist to start". With the mouse:
 * "Click to start". Once the game has started this goes away.
 */
export function StartPrompt({
  mode,
  loading,
  handVisible,
}: {
  mode: "hand" | "mouse";
  loading: boolean;
  handVisible: boolean;
}) {
  const fist = mode === "hand" && handVisible && !loading;
  const text = mode === "mouse" ? "Click to start" : loading ? "Getting ready…" : handVisible ? "Fist to start" : "Show one hand";
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-[6%] z-20 flex justify-center" role="status" aria-live="polite">
      <div
        key={text}
        className={
          "card-in flex items-center gap-3 border border-ink px-5 py-3 text-[13px] uppercase tracking-[0.28em] " +
          (fist ? "blink-soft bg-ink text-cream" : "bg-cream/95 text-ink")
        }
      >
        {mode === "hand" && (
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden>
            {fist ? (
              <>
                <rect x="5" y="9" width="14" height="10" rx="3" />
                <path d="M8.5 9V6.5a1.5 1.5 0 0 1 3 0V9M11.5 9V5.5a1.5 1.5 0 0 1 3 0V9M14.5 9V6.5a1.5 1.5 0 0 1 3 0V9" />
                <path d="M5 13H3.5a1.5 1.5 0 0 1 0-3H5" />
              </>
            ) : (
              <>
                <path d="M7 12V5.5a1.5 1.5 0 0 1 3 0V11M10 11V4a1.5 1.5 0 0 1 3 0v7M13 11V5a1.5 1.5 0 0 1 3 0v8M16 13V8.5a1.5 1.5 0 0 1 3 0V15c0 3.5-2.5 6-6 6h-1.5c-2 0-3.5-1-4.7-2.7L3.8 14a1.5 1.5 0 0 1 2.4-1.8L7 13" />
              </>
            )}
          </svg>
        )}
        <span>{text}</span>
      </div>
    </div>
  );
}
