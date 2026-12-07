/**
 * Framing for the gift note's big photo: which shape the print is cut to and
 * which part of the picture stays in view. A rep's family photo is usually
 * wide, so the fixed tall crop cut people off; reps pick the shape and drag
 * the photo to choose what shows.
 */
import type { CSSProperties } from "react";

export type PhotoShape = "portrait" | "square" | "landscape";

export const PHOTO_SHAPES: Array<{ value: PhotoShape; label: string; hint: string; ratio: string }> = [
  { value: "portrait", label: "Portrait", hint: "Tall, for a headshot", ratio: "4 / 5" },
  { value: "square", label: "Square", hint: "Even on all sides", ratio: "1 / 1" },
  { value: "landscape", label: "Landscape", hint: "Wide, for a group or family photo", ratio: "4 / 3" },
];

export const DEFAULT_PHOTO_FOCUS = "50% 50%";

export function photoShapeOf(v: unknown): PhotoShape {
  return v === "square" || v === "landscape" ? v : "portrait";
}

export function photoRatio(shape: unknown): string {
  return PHOTO_SHAPES.find((s) => s.value === photoShapeOf(shape))!.ratio;
}

/** "x% y%" with both numbers clamped to 0–100, or the centre when unreadable. */
export function normalizeFocus(v: unknown): string {
  const [x, y] = parseFocus(v);
  return `${x}% ${y}%`;
}

export function parseFocus(v: unknown): [number, number] {
  const m = typeof v === "string" ? v.match(/(-?\d+(?:\.\d+)?)\s*%\s+(-?\d+(?:\.\d+)?)\s*%/) : null;
  if (!m) return [50, 50];
  const c = (n: number) => Math.round(Math.max(0, Math.min(100, n)));
  return [c(Number(m[1])), c(Number(m[2]))];
}

/** Style for the frame around the photo (its shape). */
export function photoFrameStyle(shape: unknown): CSSProperties {
  return { aspectRatio: photoRatio(shape) };
}

/** Style for the <img> inside the frame (what stays in view). */
export function photoImgStyle(focus: unknown): CSSProperties {
  return { objectPosition: normalizeFocus(focus) };
}

/** Wider prints for wide photos, so a landscape picture doesn't shrink to a strip. */
export function photoPrintMaxWidth(shape: unknown, base: number): number {
  const s = photoShapeOf(shape);
  return s === "landscape" ? Math.round(base * 1.35) : s === "square" ? Math.round(base * 1.1) : base;
}
