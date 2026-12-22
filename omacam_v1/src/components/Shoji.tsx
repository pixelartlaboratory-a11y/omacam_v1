import type { ReactNode } from "react";
import { cn } from "../utils/cn";

/**
 * A menu panel built like a traditional Japanese sliding door:
 * a wooden frame with a top beam, washi paper with a kumiko lattice, and a wooden sill.
 * Cards pinned on the paper keep the text readable while the lattice shows around them.
 */
export function ShojiPanel({
  title,
  right,
  children,
  footer,
  className,
  compact,
  still,
  tall,
  plain,
}: {
  title?: ReactNode;
  right?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  compact?: boolean;
  /** no door-opening animation */
  still?: boolean;
  /** a tall panel: the paper stretches to fill the height the panel is given (set it with className) */
  tall?: boolean;
  /** no lattice on the paper: just the plain paper in its frame */
  plain?: boolean;
}) {
  return (
    <div className={cn("shoji card-in", tall && "flex flex-col", compact && "shoji-compact", className)}>
      <div className={cn("shoji-beam", !title && !right && "!min-h-[6px] !p-0")}>
        <span>{title}</span>
        {right && <span className="opacity-75">{right}</span>}
      </div>
      <div className={cn("shoji-paper", tall && "min-h-0 flex-1")}>
        {!plain && <div className="kumiko" aria-hidden />}
        <div className={cn("relative", tall && "h-full")}>{children}</div>
        {/* two paper leaves part and slide out of the frame when the panel opens */}
        {!still && (
          <div className="reveal" aria-hidden>
            <i />
            <i />
          </div>
        )}
      </div>
      {footer && <div className="shoji-sill">{footer}</div>}
    </div>
  );
}

/** two wooden door leaves that slide shut and open between screens */
export function DoorOverlay({ closed }: { closed: boolean }) {
  return (
    <div className={cn("doors", closed ? "doors-closed" : "doors-open")} aria-hidden>
      <div className="door-leaf door-l">
        <div className="door-paper" />
      </div>
      <div className="door-leaf door-r">
        <div className="door-paper" />
      </div>
    </div>
  );
}
