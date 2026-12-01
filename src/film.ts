/**
 * The film: every camera move, light and cut of the page, as tracks over scroll.
 *
 * Time here is scroll distance in viewport heights, not seconds. Each chapter of the page
 * (see Cues) is a stretch of that, and each `tracks.move(from, to, values, ease)` says: by
 * `to`, these numbers will have got to these values, starting from where they were at `from`.
 * `tracks.cut` changes them at once. See tracks.ts for how a moment is evaluated.
 *
 * It is written once per window shape. Every number is by eye, against the real captures.
 */

import { Tracks } from './tracks';
import { initial, type State, type World } from './world/world';
import { valleyZ } from './world/canyon';
import { recordTime, type Cues } from './chapters';
import { homeCell, type App } from './app';

/** What the film animates beyond the paper itself (the State). */
const extra = {
  /** Which captures are standing: 0 none, 1 now playing, 2 albums, 3 radio, 4 compact. */
  set: 0,
  /** Which record is on, 0 to 4, in between while it is being recut. */
  rec: 0,
  /** Opacity of the application window (base), its plaque and its dock, and the depth each stands at. */
  base: 0, plaque: 0, dock: 0, baseZ: -0.05, plaqueZ: -0.06, dockZ: -0.07,
  /** How far the instruments have wandered from where they sit in the window. */
  adrift: 0,
  /** The dock leaves the window and travels with the camera. */
  follow: 0,
  /** The dock drops out of sight. */
  duck: 0,
  /** The albums page slides across the wall by this much. */
  sheetShift: 0,
  /** A blade goes down the window (0 to 1), and the halves part by this much. */
  slitDown: 0, slitApart: 0,
  /** The two lines of type on the wall: how much of the floating one, and of the cut one, is there, and how far the first floats. */
  wallFloats: 0, wallCut: 0, wallLift: 0.9,
  /** The compact edition's card: position, depth and opacity. */
  cardX: 0, cardY: 0, cardZ: -0.045, cardOpacity: 0,
  /** Colour of the rail: 0 ink on paper, 1 paper on dark. */
  ink: 0,
};
export type Film = State & typeof extra;
export const blankFilm: Film = { ...initial, ...extra };

/** The light inside a sleeve when the house lights are down. Covers are shot under it. */
const rest: Partial<State> = {
  dayDepth: 0, dayFalloff: 1, glowDepth: 2.9, glowDepthFalloff: 0.62, glowSideFalloff: 0.75, glowRadius: 0.15, fill: 0.02, glow: 1, fov: 40,
};

/** tan of half a field of view given in degrees. */
const tanHalf = (fovDegrees: number) => Math.tan((fovDegrees * Math.PI) / 360);

/**
 * Lays out the film for a window of this aspect ratio (width over height). The world and the app
 * are consulted for where things stand, since the film flies through them.
 */
export function shoot(world: World, app: App, cues: Cues, aspect: number): Tracks<Film> {
  const tall = aspect < 0.9;
  const oCentre = world.layout.source;
  const valleyCentre = world.centre(valleyZ);
  const valley = { x: valleyCentre.x - 0.02, y: valleyCentre.y - 0.06 };
  const tracks = new Tracks<Film>({ ...blankFilm });
  const { cover, folder, sleeve, player, light, library, radio, compact, source } = cues;

  /* ------------------------------------------------------------------ cover */
  // The camera starts far enough back that the whole word fits the window.
  const back = tall ? Math.max(6.3, 1.0 / (tanHalf(40) * aspect) - 0.63) : Math.max(3.25, 2.45 / (tanHalf(40) * aspect) - 0.63);
  /**
   * The cover's camera, `far` times as far back as `back`. The shift lens places the word on the
   * screen: `middle` is where its centre falls, in image-plane units.
   */
  const stand = (far: number, middle: number): Partial<Film> => {
    const z = back * far;
    const depthToCover = z + 0.63;
    return tall
      ? { x: 0.02, y: oCentre.y + 0.12, z: -z, shiftX: 0, shiftY: (middle - (oCentre.y + 0.12)) / depthToCover, fov: 40 }
      : { x: oCentre.x - 0.1, y: oCentre.y - 0.06, z: -z, shiftX: (0.235 - (oCentre.x - 0.1)) / depthToCover, shiftY: (middle - (oCentre.y - 0.06)) / depthToCover, fov: 40 };
  };
  const coverPose = stand(1, tall ? -0.36 : -0.14);
  tracks.cut(0, { prog: 0, ...coverPose, focus: back + 0.1, aperture: 0.004, day: 1, dayDepth: 0.45, dayFalloff: 2.3, glowDepth: 9.5, glowDepthFalloff: 0.205, glowSideFalloff: 0.36, glowRadius: 0.36, fill: 0.17, sideLight: 0.06, glow: 1, ink: 0, gobo: 0.3, cutOpen: 1 });
  // The visitor's cuts heal, and the camera goes in through the O.
  tracks.move(cover + 0.1, cover + 0.75, { cutOpen: 0 }, 'sine.in');
  tracks.move(cover + 0.0, cover + 0.75, { z: -back * 0.82, shiftX: (coverPose.shiftX as number) * 0.62, shiftY: (coverPose.shiftY as number) * 0.8 }, 'sine.in');
  tracks.move(cover + 0.75, folder, { z: 0.62, shiftX: 0, shiftY: 0, x: oCentre.x, y: oCentre.y, fov: 52 }, 'sine.inOut');
  tracks.move(cover + 0.6, folder, { focus: 2.2, aperture: 0, dayFalloff: 1.8, glowDepth: 9, glowDepthFalloff: 0.24, glowSideFalloff: 0.55, glowRadius: 0.3, fill: 0.02, sideLight: 0 }, 'sine.inOut');
  tracks.move(cover + 1.0, cover + 1.35, { ink: 1 }, 'none');
  tracks.move(cover + 1.4, folder + 0.5, { bend: 1 }, 'sine.inOut');

  /* ----------------------------------------------------------------- folder */
  // Down the canyon, past three words that hang in it.
  const folderLength = sleeve - folder;
  /** Depth of the word that hangs in front of ring 18, 38 or 58. */
  const wordZ = (word: number) => world.ringZ([18, 38, 58][word]) - 0.13;
  // [time, depth]: approach, hang in front of the words, pass.
  const stops: [number, number][] = [
    [folder + folderLength * 0.16, wordZ(0) - 1.95], [folder + folderLength * 0.29, wordZ(0) - 1.5], [folder + folderLength * 0.47, wordZ(1) - 1.95], [folder + folderLength * 0.6, wordZ(1) - 1.5],
    [folder + folderLength * 0.78, wordZ(2) - 1.95], [folder + folderLength * 0.91, wordZ(2) - 1.45], [sleeve + 0.05, wordZ(2) + 0.35],
  ];
  let previousStop = folder;
  const lookAhead = tall ? 1.65 : 2.2;
  const turnFactor = tall ? 1 : 0.72;
  for (const [arrival, z] of stops) {
    // Stand on the canyon's centre line and look along it.
    const here = world.centre(z);
    const ahead = world.centre(z + lookAhead);
    tracks.move(previousStop, arrival, { z, x: here.x, y: here.y, yaw: Math.atan2(ahead.x - here.x, lookAhead) * turnFactor, pitch: -Math.atan2(ahead.y - here.y, lookAhead) * turnFactor, glowDepth: z + (tall ? 8.7 : 7.6) }, 'sine.inOut');
    previousStop = arrival;
  }
  // The vanishing point is never allowed to settle in the middle.
  const drift: [number, number][] = tall ? [[0, 0.07], [0, -0.05], [0, 0.05]] : [[0.2, -0.02], [-0.22, 0.06], [0.1, -0.06]];
  tracks.move(folder, folder + folderLength * 0.2, { shiftX: drift[0][0], shiftY: drift[0][1] }, 'sine.inOut');
  tracks.move(folder + folderLength * 0.3, folder + folderLength * 0.5, { shiftX: drift[1][0], shiftY: drift[1][1] }, 'sine.inOut');
  tracks.move(folder + folderLength * 0.61, folder + folderLength * 0.81, { shiftX: drift[2][0], shiftY: drift[2][1] }, 'sine.inOut');
  tracks.move(folder - 0.6, folder + folderLength * 0.4, { roll: 0.1 }, 'sine.inOut').move(folder + folderLength * 0.4, folder + folderLength * 0.82, { roll: -0.08 }, 'sine.inOut').move(folder + folderLength * 0.82, sleeve + 0.3, { roll: 0 }, 'sine.inOut');
  // Each word is cut as the camera comes to it, and cut away again as it passes: 0 uncut, 1 there, 2 cut away again.
  const earlier = tall ? 0.05 : 0;
  tracks.move(folder + 0.02, folder + folderLength * 0.13, { wordBlade0: 1 }, 'none').move(folder + folderLength * (0.35 - earlier), folder + folderLength * (0.42 - earlier), { wordBlade0: 2 }, 'none');
  tracks.move(folder + folderLength * 0.37, folder + folderLength * 0.45, { wordBlade1: 1 }, 'none').move(folder + folderLength * (0.66 - earlier), folder + folderLength * (0.72 - earlier), { wordBlade1: 2 }, 'none');
  tracks.move(folder + folderLength * 0.68, folder + folderLength * 0.76, { wordBlade2: 1 }, 'none').move(folder + folderLength * (0.94 - earlier), folder + folderLength * (0.99 - earlier), { wordBlade2: 2 }, 'none');
  tracks.move(folder, folder + folderLength * 0.3, { dayFalloff: 2, focus: 1.75 }, 'none');

  /* ----------------------------------------------------------------- sleeve */
  // Out of the canyon into the valley: the first record, seen at the far end.
  tracks.move(sleeve + 0.05, sleeve + 0.55, { x: valley.x - (tall ? 0.02 : 0.3), y: valley.y + 0.06, z: valleyZ - 2.2, yaw: 0, pitch: 0, shiftX: tall ? 0 : -0.17, shiftY: tall ? 0 : 0.03, glowDepth: valleyZ + 2.8, glowDepthFalloff: 0.55, glowSideFalloff: 0.82, glowRadius: 0.15, focus: 3.4, fov: tall ? 62 : 50 }, 'sine.inOut');
  tracks.move(sleeve + 0.55, sleeve + 0.8, { z: valleyZ - 1.95 }, 'none');
  tracks.move(sleeve + 0.8, player, { x: valley.x, y: valley.y, z: valleyZ + 0.3, shiftX: 0, shiftY: 0, fov: 40, glowDepthFalloff: rest.glowDepthFalloff!, glowSideFalloff: rest.glowSideFalloff!, aperture: 0, focus: 3 }, 'sine.inOut');

  /* ----------------------------------------------------------------- player */
  // Same place, same light. From here the valley belongs to a sleeve in a wall.
  /** The application window in world units: half size, and the centre it stands at. */
  const appWindow = tall ? { w: 1.613, h: 3.072, x: 0.355, y: -1.081 } : { w: 2.759, h: 1.724, x: 1.2345, y: -0.111 };
  tracks.cut(player, { prog: 1, x: 0, y: 0, z: 0.4, ...rest, glowDepth: 2.9, day: 1, dayDepth: 0, dayFalloff: 26, gobo: 0.6, dusk: 0, sideLight: 0.3, cutOpen: 1, set: 1, rec: 0, base: 1, plaque: 1, dock: 1, spill: 0, focus: 3, aperture: 0, baseZ: -0.05, plaqueZ: -0.06, dockZ: -0.07 });
  // Close enough that the window has no edges: the screen is the application.
  const fillDistance = Math.min(appWindow.h / tanHalf(40), appWindow.w / (aspect * tanHalf(40))) * (tall ? 0.9 : 0.985);
  const visibleHeight = fillDistance * tanHalf(40);
  // If something must be cut off, it is the title bar, never the dock.
  const fillCentre = { x: tall ? 0.18 : appWindow.x, y: appWindow.y - Math.max(0, appWindow.h - visibleHeight) + (tall ? 0.0 : 0.005) };
  tracks.move(player, player + 1.3, { z: -fillDistance, x: fillCentre.x, y: fillCentre.y, focus: fillDistance }, 'power2.inOut');
  tracks.move(player + 0.95, player + 1.2, { ink: 1 }, 'none');
  // Instruments lift off; the record does not. Nor do the words.
  const liftOff = player + 1.5;
  const pullBack = Math.max(1, 1.6 / aspect);
  if (tall) tracks.move(liftOff, liftOff + 0.95, { x: -1.4, y: -1.35, z: -15.4, yaw: 0.115, pitch: 0.0, shiftX: 0, shiftY: 0.0, dockZ: -1.5, plaqueZ: -0.8, focus: 15, adrift: 1 }, 'sine.inOut');
  else tracks.move(liftOff, liftOff + 0.95, { x: -1.45, y: 0.46, z: -6.75 * pullBack, yaw: 0.1, pitch: 0.072, shiftX: 0, shiftY: 0.0, dockZ: -1.5, plaqueZ: -0.8, focus: 6.6 * pullBack, fov: 42, adrift: 1 }, 'sine.inOut');
  tracks.move(liftOff + 0.1, liftOff + 0.45, { ink: 0 }, 'none');
  tracks.move(liftOff + 0.55, liftOff + 0.85, { wallFloats: 1 }, 'none');
  tracks.move(liftOff + 0.75, liftOff + 1.1, { wallCut: 1 }, 'none');
  tracks.move(liftOff + 0.55, liftOff + 1.5, { wallLift: 1.35 }, 'sine.out');
  if (tall) tracks.move(liftOff + 0.95, light - 0.75, { x: -2.1, yaw: 0.15 }, 'none');
  else tracks.move(liftOff + 0.95, light - 0.75, { x: -2.05, y: 0.56, yaw: 0.18 }, 'none');

  /* ------------------------------------------------------------------ light */
  // Four records, four places to stand. Only the dock comes along.
  const lightLength = library - light;
  /** Where the camera stands for each of the four records. */
  const seats: Partial<Film>[] = tall
    ? [
        { x: -0.3, y: 0.08, z: 0.3, yaw: 0.06, pitch: 0, shiftX: 0, shiftY: -0.03, fov: 58 },
        { x: 0.05, y: 0, z: 0.4, yaw: 0, pitch: 0, shiftX: -0.05, shiftY: 0.06, fov: 58 },
        { x: 0, y: 0.05, z: 0.58, yaw: 0, pitch: 0, shiftX: -0.12, shiftY: 0.15, fov: 56 },
        { x: 0.1, y: 0.02, z: 0.3, yaw: 0, pitch: 0, shiftX: 0.02, shiftY: -0.02, fov: 60 },
      ]
    : [
        { x: -0.55, y: 0.08, z: 0.3, yaw: 0.1, pitch: 0, shiftX: -0.1, shiftY: 0.0, fov: 50 },
        { x: 0.05, y: -0.02, z: 0.42, yaw: 0, pitch: 0, shiftX: -0.36, shiftY: -0.12, fov: 50 },
        { x: 0.02, y: 0.05, z: 0.74, yaw: 0, pitch: 0, shiftX: -0.52, shiftY: 0.2, fov: 50 },
        { x: 0.42, y: -0.02, z: 0.25, yaw: -0.3, pitch: -0.02, shiftX: -0.05, shiftY: 0.02, fov: 52 },
      ];
  const recordAt = (i: number) => recordTime(cues, i);
  // Going in through one sleeve and coming out in another.
  tracks.move(light - 0.72, recordAt(0), { ...seats[0], focus: 2.4, dayFalloff: 40, glowSideFalloff: 0.95, glowDepthFalloff: 0.68 }, 'sine.inOut');
  tracks.move(light - 0.46, light - 0.02, { rec: 1 }, 'none');
  tracks.move(light - 0.72, light - 0.45, { wallFloats: 0, wallCut: 0 }, 'none');
  tracks.move(light - 0.72, light + 0.0, { follow: 1, adrift: 0 }, 'sine.inOut');
  tracks.move(light - 0.35, light - 0.12, { ink: 1 }, 'none');
  tracks.move(light - 0.12, light, { plaque: 0 }, 'none');
  /** Where the camera drifts to while it stays with each record. */
  const lingers: Partial<Film>[] = [{ x: tall ? 0.2 : 0.4, yaw: 0.02 }, { spin: 1.15, z: 0.62 }, { z: 0.95, spin: 1.35 }, { z: 0.75, x: 0.12, yaw: -0.12, spin: 1.35 }];
  for (let i = 0; i < 4; i++) {
    if (i > 0) {
      // The next record is recut, and the camera moves to its seat.
      const recutFrom = recordAt(i) - lightLength * 0.085;
      tracks.move(recutFrom, recordAt(i) - lightLength * 0.005, { rec: i + 1 }, 'none');
      tracks.move(recutFrom, recordAt(i) + lightLength * 0.015, { ...seats[i], ...(i === 3 ? { spin: 0 } : {}) }, 'sine.inOut');
    }
    tracks.move(Math.max(recordAt(i) + lightLength * 0.015, light + 0.14), i < 3 ? recordAt(i + 1) - lightLength * 0.09 : library - 0.1, i === 3 ? { z: 0.75, x: 0.12, yaw: -0.12 } : lingers[i], 'none');
  }

  /* ---------------------------------------------------------------- library */
  const grid = world.grid;
  /** The cell we come out of: column and row on the wall. */
  const home = homeCell(tall);
  tracks.move(library - 0.1, library + 0.15, { duck: 1 }, 'power2.in');
  tracks.cut(library + 0.15, { prog: 2, homeX: home.c, homeY: -home.r, homeKind: 4, homeRamp: 4, homeLit: 1, others: 1, shut: 1, set: 2, base: 0, dock: 0, day: 1, dayFalloff: 26, dusk: 0, holeOn: 1, gobo: 1, sideLight: 0.2, over: 0, glowSideFalloff: 0.95, glowDepthFalloff: 0.68 });
  if (tall) {
    tracks.move(library + 0.15, library + 1.25, { z: -11.6, x: grid.x + 1.1, y: grid.y + 0.55, yaw: 0, pitch: 0, shiftX: 0, shiftY: 0, fov: 40, focus: 11 }, 'power2.inOut');
    tracks.move(library + 1.25, library + 1.95, { y: grid.y - 0.2 }, 'none').move(library + 1.95, library + 2.15, { y: grid.y - 1.6 }, 'sine.in');
  } else {
    tracks.move(library + 0.15, library + 1.25, { z: -7.4, x: grid.x - 2.8, y: grid.y - 2.2, yaw: 0.31, pitch: 0.02, shiftX: 0, shiftY: 0, focus: 8.5, fov: 46 }, 'power2.inOut');
    tracks.move(library + 1.25, library + 2.15, { y: grid.y - 6.4, x: grid.x - 2.45 }, 'none');
  }
  tracks.move(library + 0.7, library + 0.95, { ink: 0 }, 'none');
  // The albums page is one more sheet. It slides across, and its ten windows find theirs.
  const shelf = app.shelf;
  const sleeveHalf = shelf.art / 2;
  /** The albums page in world units, where the wall's cell (0, 0) is its first sleeve: centre and half size. */
  const albumsPage = {
    x: grid.x + (shelf.window[0] / 2 - shelf.first[0] - sleeveHalf) / sleeveHalf,
    y: grid.y - (shelf.window[1] / 2 - shelf.first[1] - sleeveHalf) / sleeveHalf,
    w: shelf.window[0] / 2 / sleeveHalf,
    h: shelf.window[1] / 2 / sleeveHalf,
  };
  const albumsDistance = Math.max(albumsPage.h / (tall ? 0.78 : 0.86), albumsPage.w / (aspect * 0.9)) / tanHalf(40);
  tracks.cut(library + 2.1, { baseZ: -0.06, dockZ: -0.1, base: 1, dock: 1, sheetShift: albumsPage.w * 3.4 });
  tracks.move(library + 2.15, library + 2.9, { x: albumsPage.x, y: albumsPage.y, z: -albumsDistance, yaw: 0, pitch: 0, fov: 40, focus: albumsDistance }, 'sine.inOut');
  tracks.move(library + 2.15, library + 2.65, { shut: 0, over: 1 }, 'sine.inOut');
  tracks.move(library + 2.2, library + 2.95, { sheetShift: 0 }, 'power3.out');
  tracks.move(library + 2.95, library + 3.3, { dockZ: -0.9, z: -albumsDistance * 0.97 }, 'sine.out');

  /* ------------------------------------------------------------------ radio */
  /** The cell that becomes the radio, and where it is. */
  const radioCell = { c: 1, r: 1 };
  const radioX = grid.x + radioCell.c * grid.px;
  const radioY = grid.y - radioCell.r * grid.py;
  // The page goes back the way it came, the house lights go down, and one window is left on.
  tracks.move(radio - 0.5, radio - 0.05, { sheetShift: -albumsPage.w * 3.4, over: 0 }, 'power2.in');
  tracks.cut(radio - 0.04, { base: 0, dock: 0 });
  tracks.move(radio - 0.25, radio + 0.1, { others: 0.07, homeLit: 0.07, day: 0.03, dusk: 1, gobo: 0 }, 'sine.inOut');
  tracks.move(radio - 0.1, radio + 0.1, { ink: 1 }, 'none');
  tracks.move(radio + 0.1, radio + 0.16, { homeLit: 0 }, 'none');
  tracks.cut(radio + 0.17, { homeX: radioCell.c, homeY: -radioCell.r, homeKind: 5, homeRamp: 10, live: 1 });
  tracks.move(radio + 0.17, radio + 0.45, { homeLit: 1 }, 'power1.in');
  tracks.move(radio + 0.05, radio + 0.9, { x: radioX, y: radioY, z: -0.04, focus: 2.6 }, 'power2.in');
  tracks.cut(radio + 0.9, { prog: 1, x: 0, y: 0, z: -0.04, kindA: 5, kindB: 5, rampA: 10, rampB: 10, rec: 0, spin: 0, follow: 0, duck: 0, set: 3, sheetShift: 0, baseZ: -0.05, dockZ: -0.07, plaqueZ: -0.06, spill: 0, dayFalloff: 14, glowDepthFalloff: 0.7, glowSideFalloff: 0.95, fill: 0.012, day: 0.02, sideLight: 0.1 });
  tracks.move(radio + 0.9, radio + 1.4, { z: 0.35, x: tall ? 0.0 : -0.05, fov: tall ? 58 : 52, shiftX: tall ? -0.215 : -0.27 }, 'sine.out');
  tracks.move(radio + 1.4, radio + 1.95, { z: 0.5, shiftX: tall ? -0.2 : -0.22 }, 'none');
  tracks.cut(radio + 1.95, { base: 1, dock: 1 });
  tracks.move(radio + 1.95, radio + 2.7, { z: -fillDistance, x: fillCentre.x, y: fillCentre.y, fov: 40, shiftX: 0, shiftY: 0, focus: fillDistance, dockZ: -0.2 }, 'power2.inOut');

  /* ---------------------------------------------------------------- compact */
  // A blade goes down the window. The halves part, and what was behind them all along is a desk by day.
  tracks.move(compact - 0.62, compact - 0.28, { slitDown: 1 }, 'sine.in');
  tracks.cut(compact - 0.26, { cardOpacity: 1, cardX: appWindow.x + (tall ? 0 : 0.35), cardY: appWindow.y, cardZ: -0.045, day: 1, dayFalloff: 14, dusk: 0, gobo: 1, sideLight: 0.2, cutOpen: 1 });
  tracks.move(compact - 0.24, compact + 0.4, { slitApart: tall ? 3.6 : 6.2 }, 'power2.inOut');
  tracks.move(compact - 0.05, compact + 0.15, { ink: 0 }, 'none');
  tracks.move(compact + 0.0, compact + 0.4, { cardZ: -0.5 }, 'sine.out');
  tracks.cut(compact + 0.42, { base: 0, dock: 0, live: 0 });
  tracks.move(compact + 0.3, compact + 0.62, { holeW: 0, holeH: 0 }, 'sine.inOut');
  const awayDistance = fillDistance * (tall ? 1.75 : 2.35);
  tracks.move(compact + 0.05, compact + 0.78, { z: -awayDistance, focus: awayDistance, x: appWindow.x, y: appWindow.y, shiftX: tall ? 0 : -0.2, shiftY: tall ? 0.09 : 0.02 }, 'sine.inOut');
  tracks.cut(compact + 0.8, { prog: 3, set: 4, slitApart: 0, slitDown: 0, rampA: 0, rampB: 0, fill: 0, sideLight: 0.1, glow: 1, glowDepth: 2.8, glowDepthFalloff: 0.6, glowSideFalloff: 1, glowRadius: 0 });
  tracks.move(compact + 0.8, compact + 1.5, { cardZ: -0.8, z: -awayDistance * 0.94 }, 'none');
  tracks.move(compact + 1.5, compact + 1.95, { cardY: appWindow.y + (tall ? 9 : 7), cardZ: -1.8 }, 'power2.in');

  /* ----------------------------------------------------------------- source */
  const squat = aspect > 0.6;
  // Back where we began, with the sheet still whole.
  const lastPose = tall ? stand(squat ? 2.1 : 1.68, squat ? -2.35 : -1.6) : stand(1.1, -0.4);
  tracks.move(source - 0.5, source, { ...lastPose, focus: 5 }, 'sine.inOut');
  tracks.cut(source, { prog: 0, set: 0, cardOpacity: 0, open0: 0, open1: 0, open2: 0, open3: 0, oGrow: 0, bend: 0, glow: 0, dayDepth: 0.45, dayFalloff: 2.3, glowDepth: 9.5, glowDepthFalloff: 0.205, glowSideFalloff: 0.36, glowRadius: 0.36, fill: 0.17, sideLight: 0.06, rampA: 0, rampB: 0, lineFloor: tall ? -9 : oCentre.y - 1.2, cutOpen: 1 });
  tracks.move(source - 0.0, source + 1.3, { lines: 1 }, 'none');
  tracks.move(source + 1.1, source + 1.6, { glow: 1 }, 'sine.in');
  // The four letters are cut open one after another.
  tracks.move(source + 1.2, source + 1.75, { open0: 1 }, 'sine.inOut').move(source + 1.35, source + 1.95, { open1: 1 }, 'sine.inOut').move(source + 1.5, source + 2.15, { open2: 1 }, 'sine.inOut').move(source + 1.65, source + 2.4, { open3: 1 }, 'sine.inOut');
  // Evening. Now the letters are the lamp.
  tracks.move(source + 1.75, cues.end - 0.2, { day: 0.045, dusk: 1, gobo: 0, rim: 0.40 }, 'sine.inOut');
  tracks.move(source + 2.2, source + 2.3, { ink: 1 }, 'none');
  return tracks;
}
