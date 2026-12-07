import { useRef, useState, type PointerEvent } from "react";
import { Move, RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  PHOTO_SHAPES, DEFAULT_PHOTO_FOCUS, parseFocus, photoRatio, photoShapeOf, type PhotoShape,
} from "@/blocks/gift/photo-frame";

/**
 * Pick the photo's shape, then drag the photo inside the frame to choose what
 * stays in view. The frame is drawn at the real shape, so what you see here
 * is what the card shows. Works with mouse and touch.
 */
export function PhotoFramer({
  src, shape, focus, onShape, onFocus, className, previewWidth = 220,
}: {
  src: string;
  shape?: string;
  focus?: string;
  onShape: (s: PhotoShape) => void;
  onFocus: (f: string) => void;
  className?: string;
  previewWidth?: number;
}) {
  const current = photoShapeOf(shape);
  const [x, y] = parseFocus(focus);
  const drag = useRef<{ startX: number; startY: number; fx: number; fy: number; w: number; h: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    drag.current = { startX: e.clientX, startY: e.clientY, fx: x, fy: y, w: r.width, h: r.height };
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    // Dragging the photo right shows more of its left side, so the focus moves the other way.
    const nx = Math.round(Math.max(0, Math.min(100, d.fx - ((e.clientX - d.startX) / d.w) * 100)));
    const ny = Math.round(Math.max(0, Math.min(100, d.fy - ((e.clientY - d.startY) / d.h) * 100)));
    onFocus(`${nx}% ${ny}%`);
  };
  const onUp = () => { drag.current = null; setDragging(false); };

  return (
    <div className={cn("space-y-2", className)} data-photo-framer="true">
      <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Photo shape">
        {PHOTO_SHAPES.map((s) => (
          <button
            key={s.value}
            type="button"
            role="radio"
            aria-checked={current === s.value}
            title={s.hint}
            onClick={() => onShape(s.value)}
            className={cn(
              "flex flex-col items-center gap-1 rounded-md border px-2 py-1.5 text-[11px] transition-colors",
              current === s.value ? "border-foreground bg-foreground/5 font-medium" : "text-muted-foreground hover:bg-muted",
            )}
          >
            <span className="block border border-current" style={{ aspectRatio: s.ratio, height: 16 }} aria-hidden />
            {s.label}
          </button>
        ))}
      </div>
      {src ? (
        <>
          <div
            className={cn("relative mx-auto touch-none select-none overflow-hidden rounded-sm bg-muted ring-1 ring-black/10", dragging ? "cursor-grabbing" : "cursor-grab")}
            style={{ aspectRatio: photoRatio(current), width: "100%", maxWidth: previewWidth }}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            aria-label="Drag to move the photo in the frame"
            data-photo-framer-preview="true"
          >
            <img src={src} alt="" draggable={false} className="pointer-events-none h-full w-full object-cover" style={{ objectPosition: `${x}% ${y}%` }} />
            {!dragging && (
              <span className="pointer-events-none absolute bottom-1.5 left-1/2 inline-flex -translate-x-1/2 items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-[10px] text-white">
                <Move className="h-3 w-3" aria-hidden /> Drag to move
              </span>
            )}
          </div>
          <div className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
            <span>Drag the photo so the right part shows in the frame.</span>
            <button type="button" onClick={() => onFocus(DEFAULT_PHOTO_FOCUS)} className="inline-flex shrink-0 items-center gap-1 underline-offset-2 hover:text-foreground hover:underline">
              <RotateCcw className="h-3 w-3" aria-hidden /> Center
            </button>
          </div>
        </>
      ) : (
        <p className="text-[10px] text-muted-foreground">Add a photo to adjust what shows in the frame.</p>
      )}
    </div>
  );
}
