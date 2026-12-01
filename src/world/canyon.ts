import { SHEETS_PER_RECORD } from './records';

/**
 * Where the sheets of the descent stand (see shaders/descent.ts for what they are).
 *
 * The descent shader is built from these numbers, and World uses them to skip the sheets the
 * camera has already passed, so they can only be changed here.
 */
export const canyon = {
  /** Boards of the cover, with the letters cut through them. */
  boards: 7,
  boardGap: 0.105,
  /** Rings of the canyon, from `firstRingZ` outward, `ringGap` apart. */
  rings: 84,
  firstRingZ: 0.8,
  ringGap: 0.15,
  /** The words that hang in the canyon: how many, and how many sheets each is (the word and its echoes). */
  words: 3,
  sheetsPerWord: 4,
  /** The valley is one record, starting a little beyond the last ring. */
  valleySheets: SHEETS_PER_RECORD,
  valleyOffset: 0.25,
  valleyGap: 0.12,
};

/** Depth at which the valley starts. */
export const valleyZ = canyon.firstRingZ + canyon.rings * canyon.ringGap + canyon.valleyOffset;
