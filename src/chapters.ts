/**
 * The page's structure over scroll: where each chapter starts, when each passage of type is on
 * screen, and where a click on the rail lands. All times are in viewport heights of scroll, the
 * same unit as the film (film.ts).
 */

/** Chapter starts, in viewport heights of scroll. Measured from the document by measureChapters. */
export type Cues = Record<'cover' | 'folder' | 'sleeve' | 'player' | 'light' | 'library' | 'radio' | 'compact' | 'source' | 'end', number>;

/** When each record in the Light chapter has been reached, as fractions of the chapter. Record 1 is first. */
export const BEATS = [0.03, 0.29, 0.54, 0.79];

/** When record i (0 to 3) has been reached. */
export const recordTime = (cues: Cues, i: number) => cues.light + (cues.library - cues.light) * BEATS[i];

/**
 * Each section of the page is as many viewports tall as its `data-len` says (one more for the
 * last, so the page can end on it), and starts where the ones before it end. The height is
 * written to --len, which style.css uses to give the page its full height before any of this runs.
 */
export function measureChapters(sections: HTMLElement[]): Cues {
  const cues = {} as Cues;
  let end = 0;
  for (const section of sections) {
    const length = Number(section.dataset.len);
    cues[section.id as keyof Cues] = end;
    section.style.setProperty('--len', String(length + (section.hasAttribute('data-last') ? 1 : 0)));
    end += length;
  }
  cues.end = end;
  return cues;
}

/**
 * The span of scroll, [from, to], during which each passage of type is in. Keys are the
 * `data-cut` attributes in index.html. Before `from` a passage is not yet in, and after `to` it is gone.
 */
export function passageTimes(cues: Cues): Record<string, [number, number]> {
  const { cover, folder, sleeve, player, light, library, radio, compact, source } = cues;
  const lightLength = library - light;
  const record = (i: number) => recordTime(cues, i);
  return {
    cover: [-1, cover + 0.32],
    'folder-a': [folder + 0.45, folder + 1.3],
    'folder-b': [folder + 1.7, folder + 2.6],
    sleeve: [sleeve + 0.4, sleeve + 0.86],
    player: [player + 2.2, light - 0.75],
    // One passage for each record, each leaving a tenth of the way before the next record is reached.
    light: [record(0) + 0.06, record(1) - lightLength * 0.1],
    'light-b': [record(1) + 0.06, record(2) - lightLength * 0.1],
    'light-c': [record(2) + 0.06, record(3) - lightLength * 0.1],
    'light-d': [record(3) + 0.06, library - 0.16],
    list: [record(0) + 0.06, library - 0.16],
    library: [library + 1.0, library + 2.05],
    radio: [radio + 1.15, radio + 1.93],
    compact: [compact + 0.72, compact + 1.52],
    source: [source + 0.2, 1e9],
  };
}

/** Where a click on a chapter's link in the rail takes the film, by chapter id. */
export function landingTimes(cues: Cues): Record<string, number> {
  const { folder, sleeve, player, library, radio, compact } = cues;
  return {
    cover: 0,
    folder: folder + 0.8,
    sleeve: sleeve + 0.68,
    player: player + 2.75,
    light: recordTime(cues, 0) + 0.3,
    library: library + 1.6,
    radio: radio + 1.6,
    compact: compact + 1.15,
    source: cues.end,
  };
}

/**
 * The stretch of the film in which a link of the rail is the current one. The player's starts
 * a little after the sleeve chapter does, and each of the others ends where the next begins.
 */
export function railSpan(chapter: string, cues: Cues): [number, number] {
  const from = chapter === 'player' ? cues.sleeve + 1.0 : cues[chapter as keyof Cues];
  const to = chapter === 'player' ? cues.library : chapter === 'library' ? cues.radio : chapter === 'radio' ? cues.compact : cues.end + 1;
  return [from, to];
}
