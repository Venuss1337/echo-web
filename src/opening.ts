import { gsap } from 'gsap';
import { outlines } from './world/bake';
import type { World } from './world/world';
import type { Film } from './film';

/**
 * The opening: a blade goes round each letter of ECHO, and then the letters are let go.
 *
 * It plays once, when the first scene has been drawn, and only if the visitor has arrived at the
 * top of the page. The blade's path is drawn into the paper as real cuts (World.cut); the rest
 * (the letters opening, the glow coming up, the first sheet healing) is written over the film's
 * state for as long as it plays, so scrolling away mid-way is safe.
 */

const clamp = (x: number) => Math.min(1, Math.max(0, x));

/** Perlin's smootherstep: 0 at 0, 1 at 1, and flat at both ends. */
const smootherstep = (x: number) => {
  const t = clamp(x);
  return t * t * t * (t * (t * 6 - 15) + 10);
};

/** Each letter starts this much of the whole trace after the last one, and takes LETTER_SPAN of it. */
const LETTER_LAG = 0.1;
const LETTER_SPAN = 1 - 0.3;

/** Half width of the blade as it goes round the letters, in world units. */
const TRACE_WIDTH = 0.012;

/** A letter's outline as a closed loop, with the length of each of its edges. */
function letterPaths(world: World) {
  return outlines(world.layout).map((outline) => {
    const loop = [...outline, outline[0]];
    const edgeLengths = loop.slice(1).map((point, i) => Math.hypot(point[0] - loop[i][0], point[1] - loop[i][1]));
    return { loop, edgeLengths, total: edgeLengths.reduce((sum, length) => sum + length, 0) };
  });
}

export class Opening {
  /** True from the start until the last moment of the opening. */
  playing = true;

  /**
   * The opening's own clocks, each 0 to 1 (heal runs from 1 to 0), animated by `start`:
   * trace: how far the blade has gone round the letters. open: how far the letters have opened.
   * light: how much of the record's light has come up. heal: how much of the first sheet's cuts still gape.
   */
  private progress = { trace: 0, open: 0, light: 0, heal: 1 };
  /** How far the trace has been drawn into the paper so far. */
  private traced = 0;
  private letters;

  constructor(private world: World) {
    this.letters = letterPaths(world);
  }

  /** The window turned on its side: the letters are somewhere else. */
  relayout() {
    this.letters = letterPaths(this.world);
  }

  /** Lays the opening over the film's state for this frame, and cuts any new stretch of the blade's path. */
  applyTo(state: Film) {
    if (this.progress.trace > this.traced) this.trace(this.progress.trace);
    const open = this.progress.open * 1.7;
    // The letters open one after another, each a fifth of the way behind the last.
    state.open0 = smootherstep(open);
    state.open1 = smootherstep(open - 0.2);
    state.open2 = smootherstep(open - 0.4);
    state.open3 = smootherstep(open - 0.6);
    // The blade works on the front sheet; stand where the letters will be when they open.
    state.z -= 0.63 * (1 - smootherstep(this.progress.open * 1.1));
    state.cutOpen *= this.progress.heal;
    state.glow *= this.progress.light;
  }

  /** Cuts the stretch of every letter's outline between the point reached last time and `to` (0 to 1). */
  private trace(to: number) {
    this.letters.forEach((letter, n) => {
      const lag = n * LETTER_LAG;
      const from = clamp((this.traced - lag) / LETTER_SPAN) * letter.total;
      const until = clamp((to - lag) / LETTER_SPAN) * letter.total;
      let edgeStart = 0;
      for (let i = 0; i < letter.edgeLengths.length && until > from; i++) {
        const edgeEnd = edgeStart + letter.edgeLengths[i];
        if (edgeEnd > from && edgeStart < until) {
          // The part of this edge between from and until.
          const fraction0 = clamp((from - edgeStart) / letter.edgeLengths[i]);
          const fraction1 = clamp((until - edgeStart) / letter.edgeLengths[i]);
          const [x0, y0] = letter.loop[i];
          const [x1, y1] = letter.loop[i + 1];
          this.world.cut({ x: x0 + (x1 - x0) * fraction0, y: y0 + (y1 - y0) * fraction0 }, { x: x0 + (x1 - x0) * fraction1, y: y0 + (y1 - y0) * fraction1 }, TRACE_WIDTH, TRACE_WIDTH);
        }
        edgeStart = edgeEnd;
      }
    });
    this.traced = to;
  }

  /**
   * Plays the opening: the light comes up, the blade goes round, the letters open and the sheet
   * heals. `answer` is called at the end, when the paper answers once; `finished` when it is all over.
   */
  start(callbacks: { answer: () => void; finished: () => void }) {
    gsap.timeline({ onComplete: () => { this.playing = false; callbacks.finished(); } })
      .to(this.progress, { light: 1, duration: 0.4, ease: 'none' }, 0.15)
      .to(this.progress, { trace: 1, duration: 1.7, ease: 'sine.inOut' }, 0.25)
      .to(this.progress, { open: 1, duration: 1.7, ease: 'none' }, 1.35)
      .to(this.progress, { heal: 0, duration: 0.5, ease: 'none' }, 2.75)
      .add(callbacks.answer, 3.1);
  }
}
