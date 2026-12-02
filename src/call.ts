import type { World } from './world/world';

/**
 * Press the paper and it answers: once, and then three times more, quieter. That is the "call".
 *
 * The answer is always seen, as ripples in the paper (World.pulses). It is heard only after the
 * visitor has asked for sound: the sound is a struck string and one delay line, made here with
 * the Web Audio API, and the audio context is not even created until sound is first switched on.
 *
 * It also keeps time for the record that is "playing" in the application's window: a short
 * phrase of notes, each with its own ripple and a beat in the record's light.
 */

/** Seconds between an answer and its echo. */
const ECHO_GAP = 0.44;

/** Pitches in hertz, from D3 up to A4, that presses and phrases choose from. */
const NOTES = [146.83, 174.61, 196.0, 220.0, 261.63, 293.66, 349.23, 392.0, 440.0];

/** Four short phrases, as indices into NOTES. Each is played twice. */
const PHRASES = [
  [4, 3, 5, 2, 4, 6, 5, 3],
  [0, 2, 4, 2, 5, 4, 2, 1],
  [0, 4, 1, 5, 2, 6, 3, 7],
  [7, 6, 4, 6, 7, 8, 6, 4],
];

/** How strongly each echo of a press is heard and seen, compared with the one before. */
const ECHO_DECAY = 0.62;

/** The depth of a sheet makes a ripple reach it later by this many seconds per unit (see shaders/prelude.ts). */
const RIPPLE_DELAY_PER_DEPTH = 0.085;

export class Call {
  private audio: AudioContext | null = null;
  /** Where every note goes: straight out, and into the echo. */
  private mix: GainNode | null = null;
  /** The blade's sound: a gain that opens while the blade moves, and the filter that gives it its pitch. */
  private bladeSound: { gain: GainNode; tone: BiquadFilterNode } | null = null;
  /** The phrase being played, if any: which record's, which note it is on, and how long until the next. */
  private phrase: { record: number; note: number; wait: number } | null = null;
  /** Whether the visitor has switched sound on. */
  on = false;
  /** Called when something has started moving that the next frame must draw. */
  wake: () => void = () => {};
  /** Called when a phrase ends or is stopped. */
  ended: () => void = () => {};

  constructor(private world: World) {}

  /** Switches sound on or off, creating the audio context the first time. Returns whether it is now on. */
  toggle() {
    this.on = !this.on;
    if (this.on && !this.audio) this.build();
    if (this.audio) void (this.on ? this.audio.resume() : this.audio.suspend());
    return this.on;
  }

  /** The audio graph: notes into a mix that goes to the speakers and into a darkening echo; and noise for the blade. */
  private build() {
    const audio = new AudioContext();
    const mix = audio.createGain();
    mix.gain.value = 0.5;
    // The echo: a delay whose output is darkened, quietened and fed back in.
    const echo = audio.createDelay(2);
    echo.delayTime.value = ECHO_GAP;
    const feedback = audio.createGain();
    feedback.gain.value = 0.46;
    const darken = audio.createBiquadFilter();
    darken.type = 'lowpass';
    darken.frequency.value = 1700;
    mix.connect(audio.destination);
    mix.connect(echo);
    echo.connect(darken).connect(feedback).connect(echo);
    feedback.connect(audio.destination);

    // The blade: one second of white noise on a loop, filtered, silent until it moves.
    const noiseBuffer = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
    const noise = noiseBuffer.getChannelData(0);
    for (let i = 0; i < noise.length; i++) noise[i] = Math.random() * 2 - 1;
    const noiseSource = audio.createBufferSource();
    noiseSource.buffer = noiseBuffer;
    noiseSource.loop = true;
    const tone = audio.createBiquadFilter();
    tone.type = 'bandpass';
    tone.frequency.value = 2400;
    tone.Q.value = 0.8;
    const gain = audio.createGain();
    gain.gain.value = 0;
    noiseSource.connect(tone).connect(gain).connect(audio.destination);
    noiseSource.start();

    this.audio = audio;
    this.mix = mix;
    this.bladeSound = { gain, tone };
  }

  /**
   * A string, plucked: the Karplus-Strong algorithm, rendered into a buffer. A ring of random
   * values as long as one period of the note is read round and round, and each time round
   * each value is replaced by the average of itself and the next, slightly damped. What is
   * left is a pitched sound that dies away like a string.
   */
  private pluck(frequency: number, pan: number, loudness = 0.9) {
    const audio = this.audio!;
    const period = Math.round(audio.sampleRate / frequency);
    const length = Math.round(audio.sampleRate * 1.6);
    const buffer = audio.createBuffer(1, length, audio.sampleRate);
    const samples = buffer.getChannelData(0);
    // The initial excitation: noise, smoothed a little so that the note is not harsh.
    const ring = new Float32Array(period);
    let smoothed = 0;
    for (let i = 0; i < period; i++) {
      smoothed += (Math.random() * 2 - 1 - smoothed) * 0.35;
      ring[i] = smoothed;
    }
    for (let i = 0, position = 0; i < length; i++, position = (position + 1) % period) {
      samples[i] = ring[position] * Math.min(1, i / 60);   // a short fade-in avoids a click
      ring[position] = (ring[position] + ring[(position + 1) % period]) * 0.4985;   // average, a little under one half each: the damping
    }
    const source = audio.createBufferSource();
    source.buffer = buffer;
    const envelope = audio.createGain();
    envelope.gain.setValueAtTime(loudness, audio.currentTime);
    envelope.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 1.5);
    const panner = audio.createStereoPanner();
    panner.pan.value = pan;
    source.connect(envelope).connect(panner).connect(this.mix!);
    source.start();
  }

  /** The blade, heard while it is moving. `speed` is how far it has just moved, scaled. */
  slice(speed: number) {
    if (!this.on || !this.audio || !this.bladeSound) return;
    const now = this.audio.currentTime;
    const { gain, tone } = this.bladeSound;
    gain.gain.cancelScheduledValues(now);
    // Swell quickly with the movement, and fade to silence unless it continues.
    gain.gain.setTargetAtTime(Math.min(0.11, speed * 0.05), now, 0.015);
    gain.gain.setTargetAtTime(0, now + 0.06, 0.05);
    // Faster is higher.
    tone.frequency.setTargetAtTime(1500 + Math.min(1, speed) * 2600, now, 0.02);
  }

  /** Four ripples from a point: the answer and three echoes, each later and quieter. `depth` is the sheet pressed. */
  private ripple(x: number, y: number, depth: number, power: number) {
    const pulses = this.world.pulses;
    pulses.length = 0;
    for (let i = 0; i < 4; i++) pulses.push({ x, y, age: depth * RIPPLE_DELAY_PER_DEPTH - i * ECHO_GAP, power: power * ECHO_DECAY ** i });
    this.wake();
  }

  /** The paper is pressed at (nx, ny), each in [-1, 1] on the screen, on the sheet at `depth`. Higher on the screen is a higher note. */
  press(nx: number, ny: number, depth: number, power = 1) {
    const point = this.world.project(nx, ny, depth);
    this.ripple(point.x, point.y, depth, power);
    if (this.on && this.audio) this.pluck(NOTES[Math.round(((ny + 1) / 2) * (NOTES.length - 1))], nx * 0.6);
  }

  /** Puts the record on. Its light keeps time whether or not there is sound. */
  play(record: number) {
    this.phrase = { record, note: 0, wait: 0 };
    this.wake();
  }

  stop() {
    if (!this.phrase) return;
    this.phrase = null;
    this.world.beat = 0;
    this.ended();
    this.wake();
  }

  get playing() { return this.phrase !== null; }

  /** Advances the ripples, the beat and the phrase by dt seconds. Returns true while anything is still sounding through the paper. */
  step(dt: number) {
    let busy = false;
    const pulses = this.world.pulses;
    if (pulses.length) {
      busy = true;
      for (const pulse of pulses) pulse.age += dt;
      // Done once the last echo has died away.
      if (pulses[pulses.length - 1].age > 4.6) pulses.length = 0;
    }
    // The beat dies away on its own.
    if (this.world.beat > 0.002) {
      this.world.beat *= Math.exp(-dt * 3.2);
      busy = true;
    } else this.world.beat = 0;

    const phrase = this.phrase;
    if (phrase) {
      busy = true;
      phrase.wait -= dt;
      if (phrase.wait <= 0) {
        const notes = PHRASES[phrase.record % 4];
        // Each phrase is played twice.
        if (phrase.note >= notes.length * 2) this.stop();
        else {
          const pitch = notes[phrase.note % notes.length];
          this.world.beat = 1;
          // The first of every four notes is stronger.
          this.ripple(0.06, 0.1, 0, phrase.note % 4 === 0 ? 0.6 : 0.34);
          if (this.on && this.audio) this.pluck(NOTES[pitch], ((phrase.note % 3) - 1) * 0.3, 0.7);
          phrase.note++;
          // The fourth note of every four is followed by a pause twice as long.
          phrase.wait = ECHO_GAP * (phrase.note % 4 === 0 ? 2 : 1);
        }
      }
    }
    return busy;
  }
}
