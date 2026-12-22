import { useCallback, useEffect, useRef, useState } from "react";
import { GameEngine, type GameEvent } from "./game/engine";
import { HandTracker, type HandSample } from "./game/hand";
import { HandCam } from "./components/HandCam";
import { Notes } from "./components/Notes";
import { Notice } from "./components/Notice";
import { StartPrompt } from "./components/StartPrompt";
import { DoorOverlay } from "./components/Shoji";

type Stage = "notice" | "play";
type Mode = "mouse" | "hand";

const PRACTICE_KEY = "omakase-practiced-v2";
/** how the game and the camera display share the page while the display is up */
const SLIDE = "650ms cubic-bezier(0.22, 0.8, 0.2, 1)";

function readFlag(key: string) {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeFlag(key: string) {
  try {
    localStorage.setItem(key, "1");
  } catch {
    /* ignore */
  }
}

export default function App() {
  const hostRef = useRef<HTMLDivElement>(null);
  const lineRef = useRef<HTMLDivElement>(null);
  const camBtnRef = useRef<HTMLButtonElement>(null);
  const engineRef = useRef<GameEngine | null>(null);

  const [stage, setStage] = useState<Stage>("notice");
  const stageRef = useRef(stage);
  stageRef.current = stage;
  const [mode, setMode] = useState<Mode>("mouse");
  // the doors: shut at first, they open and show the notice
  const [doors, setDoors] = useState(true);
  const [noticeOn, setNoticeOn] = useState(false);
  const busy = useRef(false);

  // the camera
  const [handOn, setHandOn] = useState(false);
  const [camStatus, setCamStatus] = useState<"idle" | "waiting" | "loading">("idle");
  const [camMsg, setCamMsg] = useState<string | null>(null);
  const [handState, setHandState] = useState<"loading" | "ready">("loading");
  const [handVisible, setHandVisible] = useState(false);
  const [tracker, setTracker] = useState<HandTracker | null>(null);
  const [awake, setAwake] = useState(() => document.visibilityState !== "hidden");
  const handSample = useRef<HandSample | null>(null);
  const getHandSample = useCallback(() => handSample.current, []);
  /** the camera picture is hidden until the camera button is pressed (the chopsticks held over it for 3 seconds) */
  const [camShown, setCamShown] = useState(false);

  // the chopsticks lie aside until the game is started (a fist with the camera, a click with the mouse)
  const [started, setStarted] = useState(false);

  // the practice notes (the first time only) and what happens in the game
  const [practiced, setPracticed] = useState(() => readFlag(PRACTICE_KEY));
  const [event, setEvent] = useState<{ name: GameEvent; n: number } | null>(null);
  const eventN = useRef(0);
  const [hover, setHover] = useState<{ text: string; x: number; y: number } | null>(null);

  // ---- the engine
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const eng = new GameEngine(
      host,
      {
        onEvent: (name) => {
          if (name === "start") setStarted(true);
          setEvent({ name, n: ++eventN.current });
        },
        onCam: (on) => setCamShown(on),
      },
      { lowPower: window.matchMedia("(pointer: coarse)").matches }
    );
    engineRef.current = eng;
    return () => {
      eng.dispose();
      engineRef.current = null;
    };
  }, []);

  // the sounds need a first touch of the page
  useEffect(() => {
    const unlock = () => engineRef.current?.sfx.unlock();
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  // the eating line and the camera button follow the camera of the game (they move while the camera display slides in)
  useEffect(() => {
    let raf = 0;
    let lastY = -1;
    const f = () => {
      raf = requestAnimationFrame(f);
      const eng = engineRef.current;
      if (!eng) return;
      const y = eng.getLineY();
      const el = lineRef.current;
      if (el && Math.abs(y - lastY) >= 0.1) {
        lastY = y;
        el.style.transform = `translateY(${y.toFixed(1)}px)`;
      }
      const btn = camBtnRef.current;
      if (btn) {
        const b = eng.getCamButton();
        if (!b) {
          btn.style.display = "none";
        } else {
          btn.style.display = "flex";
          btn.style.left = `${b.x.toFixed(1)}px`;
          btn.style.top = `${b.y.toFixed(1)}px`;
          btn.style.width = `${b.w.toFixed(1)}px`;
          btn.style.height = `${b.h.toFixed(1)}px`;
          btn.style.fontSize = `${Math.max(8, Math.min(14, b.h * 0.115)).toFixed(1)}px`;
          btn.style.setProperty("--p", b.p.toFixed(3));
        }
      }
    };
    raf = requestAnimationFrame(f);
    return () => cancelAnimationFrame(raf);
  }, []);

  // the doors slide open and show the notice
  useEffect(() => {
    const id = window.setTimeout(() => {
      setDoors(false);
      setNoticeOn(true);
      engineRef.current?.sfx.door();
    }, 450);
    return () => window.clearTimeout(id);
  }, []);

  // ---- going in: the doors slide shut, the notice is gone, the doors slide open on the game
  const enter = useCallback((m: Mode) => {
    if (busy.current || stageRef.current !== "notice") return;
    busy.current = true;
    engineRef.current?.sfx.door();
    setDoors(true);
    window.setTimeout(() => {
      setMode(m);
      setNoticeOn(false);
      setStage("play");
      window.setTimeout(() => {
        setDoors(false);
        engineRef.current?.sfx.door();
        busy.current = false;
      }, 220);
    }, 760);
  }, []);
  const enterRef = useRef(enter);
  enterRef.current = enter;

  // the chopsticks follow the mouse or the hand once the game has started
  useEffect(() => {
    const e = engineRef.current;
    if (!e) return;
    e.setMode(stage === "play" ? mode : "none");
    if (stage === "play") e.begin();
  }, [stage, mode]);

  // ---- the camera: only while it is wanted, and only while this page is in view
  useEffect(() => {
    const f = () => setAwake(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", f);
    return () => document.removeEventListener("visibilitychange", f);
  }, []);

  useEffect(() => {
    if (!handOn || !awake) return;
    const t = new HandTracker();
    setTracker(t);
    setHandState("loading");
    let lastSeen = performance.now();
    let vis = false;
    t.start(
      (s) => {
        handSample.current = s;
        if (s.visible !== vis) {
          vis = s.visible;
          setHandVisible(vis);
        }
        const eng = engineRef.current;
        if (!eng) return;
        if (s.visible) {
          lastSeen = performance.now();
          eng.handInput(s.x, s.y, s.open, s.pinch, s.fist, s.curled);
        } else if (performance.now() - lastSeen > 250) {
          eng.handLost(); // not seen for a moment: the grip opens
        }
      },
      (st) => {
        setHandState(st);
        if (st === "loading") setCamStatus((c) => (c === "waiting" ? "loading" : c));
        if (st === "ready" && stageRef.current === "notice") enterRef.current("hand");
      }
    ).catch((err: Error) => {
      setCamMsg(`${err.message} The mouse works too.`);
      setCamStatus("idle");
      setHandOn(false);
    });
    return () => {
      t.stop();
      setTracker(null);
      setHandVisible(false);
      handSample.current = null;
      engineRef.current?.handLost();
    };
  }, [handOn, awake]);

  const chooseCamera = () => {
    engineRef.current?.sfx.unlock();
    setCamMsg(null);
    setCamStatus("waiting");
    setHandOn(true);
  };
  const chooseMouse = () => {
    engineRef.current?.sfx.unlock();
    setHandOn(false);
    setCamStatus("idle");
    enter("mouse");
  };
  // "Camera off" on the camera picture: the camera is off, the mouse takes over
  const stopCamera = () => {
    setHandOn(false);
    setCamStatus("idle");
    setCamShown(false);
    setMode("mouse");
  };

  // the name of what the chopsticks are at
  useEffect(() => {
    if (stage !== "play") {
      setHover(null);
      return;
    }
    const id = window.setInterval(() => {
      const h = engineRef.current?.getHover() ?? null;
      setHover((o) => (!h ? (o ? null : o) : o && o.text === h.text && Math.abs(o.x - h.x) < 2 && Math.abs(o.y - h.y) < 2 ? o : h));
    }, 110);
    return () => window.clearInterval(id);
  }, [stage]);

  const finishPractice = useCallback(() => {
    writeFlag(PRACTICE_KEY);
    setPracticed(true);
  }, []);

  const playing = stage === "play";
  const handMode = mode === "hand";
  return (
    <div className="fixed inset-0 overflow-hidden bg-cream text-ink">
      {/* the game: the whole page, or the upper two thirds while the camera display is up */}
      <div
        className="absolute inset-x-0 top-0 overflow-hidden bg-cream"
        style={{ height: playing && handMode && camShown ? "66.6667%" : "100%", transition: `height ${SLIDE}` }}
      >
        <div ref={hostRef} className="absolute inset-0 touch-none" />

        {/* the eating line: lift a sushi across it to eat it */}
        <div ref={lineRef} className="eat-line" style={{ opacity: playing ? 1 : 0 }} aria-hidden>
          <div className="eat-dash" />
          <span className="line-note">↑ eat</span>
        </div>

        {/* the camera button: hold the chopsticks over it for 3 seconds (a click works too) */}
        {playing && handMode && started && (
          <button
            ref={camBtnRef}
            type="button"
            data-ui
            className="cam-btn"
            style={{ display: "none" }}
            onClick={() => engineRef.current?.toggleCam()}
            aria-label={camShown ? "Hide the camera" : "Show the camera"}
          >
            <span>
              <svg width="1.9em" height="1.9em" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden>
                <rect x="2.5" y="7" width="19" height="13" rx="2.5" />
                <path d="M8 7l1.5-3h5L16 7" />
                <circle cx="12" cy="13.5" r="3.6" />
              </svg>
              <b className="font-medium">{camShown ? "Hide camera" : "Show camera"}</b>
              <i>hold 3 s</i>
            </span>
          </button>
        )}

        {/* the name of what the chopsticks are at */}
        {playing && started && hover && (
          <div
            className="pointer-events-none absolute z-40 -translate-x-1/2 -translate-y-full whitespace-nowrap bg-ink/85 px-2.5 py-1.5 text-[10px] uppercase tracking-[0.16em] text-cream"
            style={{ left: hover.x, top: hover.y - 8 }}
          >
            {hover.text}
          </div>
        )}

        {playing && !started && <StartPrompt mode={mode} loading={handMode && handState === "loading"} handVisible={handVisible} />}
        {playing && started && !practiced && <Notes mode={mode} event={event} onDone={finishPractice} />}
      </div>

      {/* the camera display: it is there all the time the camera is on, and comes up from the bottom when asked */}
      {playing && handOn && <HandCam tracker={tracker} state={handState} getSample={getHandSample} shown={camShown} onStop={stopCamera} />}

      {noticeOn && stage === "notice" && <Notice status={camStatus} message={camMsg} onCamera={chooseCamera} onMouse={chooseMouse} />}

      <DoorOverlay closed={doors} />
    </div>
  );
}
