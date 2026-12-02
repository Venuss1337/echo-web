import { gsap } from 'gsap';

/** At `time` the track has reached `value`. `ease` shapes the way from the previous keyframe to this one. */
type Keyframe = { time: number; value: number; ease: (progress: number) => number };

const linear = (progress: number) => progress;

/**
 * A film is a set of numeric tracks over scroll distance, measured in viewport heights. Any
 * moment can be evaluated on its own, so jumping, reversing and resizing all land on exactly
 * the same frame.
 *
 * Each track is a list of keyframes in time order, built with `move` and `cut`. Between two
 * keyframes the value eases from one to the next; before the first it is the starting value.
 */
export class Tracks<T extends Record<string, number>> {
  private keyframes = new Map<string, Keyframe[]>();

  /** `start` gives every track its name and the value it has before anything happens. */
  constructor(start: T) {
    for (const name in start) this.keyframes.set(name, [{ time: -1, value: start[name], ease: linear }]);
  }

  private lastKeyframe(name: string) {
    const track = this.keyframes.get(name);
    if (!track) throw new Error(`no track ${name}`);
    return track[track.length - 1];
  }

  /** Each track named in `to` holds its value until `from`, then eases to the given one by `until`. */
  move(from: number, until: number, to: Partial<T>, ease = 'sine.inOut') {
    // GSAP's named eases ('power2.in' and so on) are plain functions of progress.
    const easeFunction = gsap.parseEase(ease) as (progress: number) => number;
    for (const name in to) {
      const previous = this.lastKeyframe(name);
      if (from < previous.time - 1e-6) throw new Error(`${name}: ${from} begins before ${previous.time}`);
      const track = this.keyframes.get(name)!;
      // Hold the old value until the move begins.
      if (from > previous.time) track.push({ time: from, value: previous.value, ease: linear });
      track.push({ time: until, value: to[name] as number, ease: easeFunction });
    }
    return this;
  }

  /** Each track named in `to` changes at once, at time `at`. */
  cut(at: number, to: Partial<T>) {
    for (const name in to) {
      const track = this.keyframes.get(name)!;
      const previous = this.lastKeyframe(name);
      if (at > previous.time) track.push({ time: at, value: previous.value, ease: linear });
      track.push({ time: at, value: to[name] as number, ease: linear });
    }
    return this;
  }

  /** Writes the value of every track at time t into `into`. */
  evaluate(t: number, into: T) {
    for (const [name, track] of this.keyframes) {
      // The last keyframe that has been reached, searching back from the end.
      let reached = track.length - 1;
      while (reached > 0 && track[reached].time > t) reached--;
      const from = track[reached];
      const to = track[reached + 1];
      let value = from.value;
      if (to && to.time > from.time) {
        const progress = Math.min(1, Math.max(0, (t - from.time) / (to.time - from.time)));
        value = from.value + (to.value - from.value) * to.ease(progress);
      }
      (into as Record<string, number>)[name] = value;
    }
  }
}
