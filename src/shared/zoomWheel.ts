export const PDF_ZOOM_MIN = 0.25;
export const PDF_ZOOM_MAX = 3.0;
export const PDF_WHEEL_ZOOM_STEP = 0.1;

export const MD_SCALE_MIN = 75;
export const MD_SCALE_MAX = 200;
export const MD_WHEEL_SCALE_STEP = 10;

const WHEEL_NOTCH_THRESHOLD = 40;
const PINCH_STEP_THRESHOLD = 30;
const PINCH_IDLE_RESET_MS = 220;
const MAX_STEPS_PER_EVENT = 2;

export function clampPdfZoom(value: number): number {
  if (!Number.isFinite(value)) return 1.0;
  return Math.min(PDF_ZOOM_MAX, Math.max(PDF_ZOOM_MIN, Number(value.toFixed(2))));
}

export function clampMarkdownScale(value: number): number {
  if (!Number.isFinite(value)) return 100;
  return Math.min(MD_SCALE_MAX, Math.max(MD_SCALE_MIN, Math.round(value)));
}

/**
 * Normalizes both discrete mouse-wheel notches and high-frequency trackpad pinch
 * `wheel` events into bounded integer zoom step counts (+ = zoom in, - = zoom out).
 */
export class WheelZoomAccumulator {
  private accumulated = 0;
  private lastTs = 0;

  consume(deltaY: number, deltaMode = 0, now = Date.now()): number {
    if (!Number.isFinite(deltaY) || deltaY === 0) {
      return 0;
    }

    // Standard discrete mouse wheel notch or line/page delta mode
    if (deltaMode !== 0 || Math.abs(deltaY) >= WHEEL_NOTCH_THRESHOLD) {
      this.reset();
      return deltaY < 0 ? 1 : -1;
    }

    // Fine trackpad pinch accumulation
    if (
      this.lastTs > 0 &&
      (now - this.lastTs > PINCH_IDLE_RESET_MS ||
        (this.accumulated !== 0 && Math.sign(deltaY) !== Math.sign(this.accumulated)))
    ) {
      this.accumulated = 0;
    }

    this.accumulated += deltaY;
    this.lastTs = now;

    let steps = 0;
    while (Math.abs(this.accumulated) >= PINCH_STEP_THRESHOLD && Math.abs(steps) < MAX_STEPS_PER_EVENT) {
      if (this.accumulated < 0) {
        steps += 1;
        this.accumulated += PINCH_STEP_THRESHOLD;
      } else {
        steps -= 1;
        this.accumulated -= PINCH_STEP_THRESHOLD;
      }
    }

    return steps;
  }

  reset(): void {
    this.accumulated = 0;
    this.lastTs = 0;
  }
}

export function isEditableShortcutTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: unknown; isContentEditable?: unknown };
  if (el.isContentEditable === true) return true;
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}
