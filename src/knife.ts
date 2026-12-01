import type { World } from './world/world';

type Point = { x: number; y: number };

/** The blade's greatest half width, in sheet units (multiplied by the scale of the sheet being cut). */
const BLADE_WIDTH = 0.052;

/** The blade is as wide as it gets this far (in sheet scales) from either end of a stroke. */
const TAPER_LENGTH = 0.75;

/** A stroke is cut in steps no longer than this (in sheet scales), so that the taper is smooth. */
const STEP_LENGTH = 0.05;

/** Points closer together than this (in sheet scales) are not worth adding. */
const MIN_POINT_SPACING = 0.008;

/** A cut gapes in the middle and closes to nothing at its ends, as paper does. */
function bladeWidth(distanceFromStart: number, strokeLength: number, scale: number) {
  const taperLength = TAPER_LENGTH * scale;
  const fromStart = Math.sin((Math.PI / 2) * clamp(distanceFromStart / taperLength)) ** 0.8;
  const fromEnd = Math.sin((Math.PI / 2) * clamp((strokeLength - distanceFromStart) / taperLength)) ** 0.8;
  return BLADE_WIDTH * scale * fromStart * fromEnd;
}

const clamp = (x: number) => Math.min(1, Math.max(0, x));

/**
 * One stroke of the blade, from the moment the hand starts to cut until it lifts. The points
 * the pointer visits are kept, and are cut into the paper as they become certain.
 *
 * Everything is measured in world units, on the sheet being cut. `scale` below is the scale of
 * that sheet (World.sheetMap.s), so that the blade is the same width on a small sheet as on a big one.
 */
export class Stroke {
  private points: Point[];
  /** Length of the path so far. */
  length = 0;
  /** How much of the path, from its start, has been cut into the paper. */
  private drawn = 0;

  constructor(private world: World, start: Point) {
    this.points = [start];
  }

  /** Adds a point to the stroke. Returns how far it moved, or 0 if it was too close to the last point to count. */
  extend(point: Point): number {
    const last = this.points[this.points.length - 1];
    const distance = Math.hypot(point.x - last.x, point.y - last.y);
    if (distance < MIN_POINT_SPACING * this.world.sheetMap.s) return 0;
    this.points.push(point);
    this.length += distance;
    return distance;
  }

  /**
   * Cuts into the paper whatever of the stroke has become certain. While the hand is still
   * moving that is all but the last stretch, whose width depends on where the stroke ends;
   * once it has lifted (`final`) it is all of it, tapering to nothing at the end.
   */
  draw(final: boolean) {
    const scale = this.world.sheetMap.s;
    const drawUntil = final ? this.length : this.length - TAPER_LENGTH * scale;
    // While moving, the end of the stroke is not known: pretend it is a long way off, so that no end taper is applied yet.
    const strokeLength = final ? this.length : 1e9;
    let segmentStart = 0;   // distance along the path at the start of the segment being looked at
    for (let i = 1; i < this.points.length; i++) {
      const from = this.points[i - 1];
      const to = this.points[i];
      const segmentLength = Math.hypot(to.x - from.x, to.y - from.y);
      if (segmentStart + segmentLength > this.drawn && segmentStart < drawUntil) {
        // Long segments are cut in short steps, so the taper is smooth.
        const steps = Math.max(1, Math.ceil(segmentLength / (STEP_LENGTH * scale)));
        const along = (fraction: number) => ({ x: from.x + (to.x - from.x) * fraction, y: from.y + (to.y - from.y) * fraction });
        for (let step = 0; step < steps; step++) {
          const start = segmentStart + (segmentLength * step) / steps;
          const end = segmentStart + (segmentLength * (step + 1)) / steps;
          if (end <= this.drawn || start >= drawUntil) continue;
          this.world.cut(along(step / steps), along((step + 1) / steps), bladeWidth(start, strokeLength, scale), bladeWidth(end, strokeLength, scale));
        }
      }
      segmentStart += segmentLength;
    }
    this.drawn = Math.max(this.drawn, Math.min(drawUntil, this.length));
  }

  /** Come back to where you started, and the piece falls out. */
  get closesOnItself() {
    const scale = this.world.sheetMap.s;
    const first = this.points[0];
    const last = this.points[this.points.length - 1];
    return this.points.length > 8 && this.length > 0.9 * scale && Math.hypot(first.x - last.x, first.y - last.y) < 0.2 * scale;
  }

  /** The piece the stroke has cut out falls out. */
  punchOut() {
    this.world.punch(this.points);
  }
}
