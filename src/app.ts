/**
 * The captures of the real application, and where each one stands for the frame being drawn.
 *
 * The page shows ECHO's own screens as flat rectangles in front of the paper (see
 * world/shaders/panels.ts). This file loads those pictures and, for each scene of the film,
 * says which panel shows which picture, where, and how opaque it is.
 *
 * Panels: 0 the application window, 1 its plaque, 2 the playback dock, 3 the compact edition's card.
 */

import * as THREE from 'three';
import type { World } from './world/world';
import type { Film } from './film';

/** x, y, width and height, in CSS pixels of a capture. */
type Rect = [number, number, number, number];

/**
 * Geometry of the real captures. Every rectangle was measured in the running application when
 * the capture was taken. `art` is the cover art, whose size is the unit everything else is
 * measured in later (a sleeve is [-1, 1]).
 */
interface Screen { window: [number, number]; art: Rect; dock: Rect; plaque?: Rect }

const wide: Record<'now' | 'radio', Screen> = {
  now: { window: [1440, 900], art: [136.8, 160, 522, 522], dock: [270, 795, 900, 85], plaque: [700, 140, 700, 560] },
  radio: { window: [1440, 900], art: [136.8, 160, 522, 522], dock: [270, 795, 900, 85] },
};
const narrow: Record<'now' | 'radio', Screen> = {
  now: { window: [420, 800], art: [33.6, 129, 260.4, 260.4], dock: [14, 656, 392, 128], plaque: [0, 340, 420, 300] },
  radio: { window: [420, 800], art: [33.6, 129.9, 260.4, 260.4], dock: [14, 656, 392, 128] },
};

/** The albums page: a grid of sleeves. `first` is where the first one starts, `pitch` the distance between them. */
const shelf = {
  wide: { window: [1440, 900], art: 206.4, first: [280.02, 183.31], pitch: [226.39, 305], cols: 5, rows: 2, dock: [242, 769, 1188, 131] as Rect },
  narrow: { window: [420, 800], art: 172, first: [28, 152.55], pitch: [192, 270], cols: 2, rows: 2, dock: [14, 656, 392, 128] as Rect },
};

/** Half the size of the compact edition's window: it is 420 by 640 and stands on its own. */
const CARD_HALF_SIZE: [number, number] = [210, 320];

/** The cell of the wall of sleeves that the film comes out of, as column and row. It sits at the grid's origin. */
export const homeCell = (narrowWindow: boolean) => (narrowWindow ? { c: 0, r: 2 } : { c: 4, r: 0 });

/** The last of the five records. */
const LAST_RECORD = 4;

/** The dock's corner radius, in CSS pixels of the capture. */
const DOCK_CORNER = 24;

/** ink, glow and accent, as ECHO's own extractor derives them from these sleeves. */
export const palettes = [
  ['#452125', '#85333c', '#e3abb1'],
  ['#1c424a', '#226f7f', '#a2dfec'],
  ['#242642', '#383f7f', '#afb3df'],
  ['#4a371c', '#875e24', '#eece9f'],
  ['#224432', '#2e734e', '#ace2c5'],
];

export class App {
  private loader = new THREE.ImageBitmapLoader().setOptions({ imageOrientation: 'flipY', premultiplyAlpha: 'premultiply' });
  /** Loaded pictures by name; null while one is on its way. */
  private cache = new Map<string, THREE.Texture | null>();
  /** Called when a picture has arrived, so that the next frame can use it. */
  onload: () => void = () => {};
  /** The transport, as the visitor left it. */
  playing = false;

  /** `narrow` is for a window that is taller than wide: those have captures of their own. */
  constructor(private world: World, private narrowWindow: boolean) {}

  /** Loads on first use, decoded off the main thread. A sheet with no picture yet is simply not there. */
  tex(name: string): THREE.Texture | null {
    // The compact edition looks the same in either shape of window.
    const key = this.narrowWindow && !name.startsWith('compact') ? `narrow-${name}` : name;
    if (!this.cache.has(key)) {
      this.cache.set(key, null);
      this.loader.load(`./app/${key}.webp`, (bitmap) => {
        const texture = new THREE.Texture(bitmap as unknown as HTMLImageElement);
        texture.flipY = false;
        texture.generateMipmaps = true;
        texture.minFilter = THREE.LinearMipmapLinearFilter;
        texture.magFilter = THREE.LinearFilter;
        texture.needsUpdate = true;
        // Uploaded now rather than on first use, so that no frame pays for it.
        this.world.renderer.initTexture(texture);
        this.cache.set(key, texture);
        this.onload();
      });
    }
    return this.cache.get(key) ?? null;
  }

  /** Starts loading pictures that the next scene will need. */
  preload(names: string[]) { names.forEach((name) => this.tex(name)); }

  /**
   * Centre and half size of a rectangle of a capture, in units where the capture's cover art
   * is [-1, 1] about the origin (so x is right, y is up).
   */
  private place(screen: Screen, rect: Rect) {
    const unit = screen.art[2] / 2;
    const originX = screen.art[0] + unit;
    const originY = screen.art[1] + unit;
    return { x: (rect[0] + rect[2] / 2 - originX) / unit, y: -(rect[1] + rect[3] / 2 - originY) / unit, w: rect[2] / 2 / unit, h: rect[3] / 2 / unit };
  }

  /** The albums page, in units where one sleeve is [-1, 1] and the first is at the grid's origin. */
  get shelf() { return this.narrowWindow ? shelf.narrow : shelf.wide; }

  /** The player: window, plaque and dock, showing record `rec`, turning into the next one by `mix`. */
  nowPlaying(film: Film, mix: number) {
    const screen = (this.narrowWindow ? narrow : wide).now;
    const panels = this.world.panels;
    const record = Math.min(LAST_RECORD, Math.floor(film.rec));
    const nextRecord = Math.min(LAST_RECORD, record + 1);
    const unit = screen.art[2] / 2;
    // The dock shows its lit version while the transport is playing, until that has loaded.
    const dockOf = (n: number) => (this.playing && this.tex(`now-${n}-dock-on`)) || this.tex(`now-${n}-dock`);

    // The window and plaque are the same whichever record is on: only the light behind them changes.
    Object.assign(panels[0], this.place(screen, [0, 0, ...screen.window]), { z: film.baseZ, cornerRadius: 0, opacity: film.base, tex: this.tex('now-0-base'), next: null });
    Object.assign(panels[1], this.place(screen, screen.plaque!), { z: film.plaqueZ, cornerRadius: 0, opacity: film.plaque, tex: this.tex('now-0-plaque'), next: null });

    const dock = { ...this.place(screen, screen.dock), z: film.dockZ, cornerRadius: DOCK_CORNER / unit };
    // The instruments wander off from where they sit in the window.
    dock.x -= (this.narrowWindow ? 0.1 : 0.55) * film.adrift;
    dock.y += (this.narrowWindow ? 0.25 : 0.12) * film.adrift;
    if (film.follow > 0) {
      // The dock has left its window. It keeps its place on the screen instead.
      const z = film.z + 1.5;
      const view = this.world.span(z);
      const onScreen = this.world.project(0, this.narrowWindow ? -0.64 : -0.81, z);
      const width = Math.min(view.x * (this.narrowWindow ? 0.9 : 0.42), (this.narrowWindow ? 0.5 : 0.9) * view.y);
      const following = { x: onScreen.x, y: onScreen.y - film.duck * view.y * 0.6, z, w: width, h: (width * screen.dock[3]) / screen.dock[2], cornerRadius: (DOCK_CORNER * 2 * width) / screen.dock[2] };
      for (const key of ['x', 'y', 'z', 'w', 'h', 'cornerRadius'] as const) dock[key] += (following[key] - dock[key]) * film.follow;
    }
    Object.assign(panels[2], dock, { opacity: film.dock, tex: dockOf(record), next: mix > 0 ? dockOf(nextRecord) : null });
    panels[3].opacity = 0;
    this.clearExtras();

    // Two lines of type, doing what they say.
    Object.assign(this.world.wallText, { floats: film.wallFloats, cut: film.wallCut, lift: film.wallLift });
    if (this.narrowWindow) {
      this.world.placeWallText(0, 0.2, 2.72, 1.55);
      this.world.placeWallText(1, 0.1, -5.75, 1.45);
    } else {
      this.world.placeWallText(0, -2.77, 0.84, 1.2);
      this.world.placeWallText(1, -3.26, -0.60, 1.3);
    }
  }

  /** The radio: the window and dock of the live screen, with the compact card waiting in front. */
  radio(film: Film) {
    const screen = (this.narrowWindow ? narrow : wide).radio;
    const panels = this.world.panels;
    const unit = screen.art[2] / 2;
    const windowPlace = this.place(screen, [0, 0, ...screen.window]);
    Object.assign(panels[0], windowPlace, { z: film.baseZ, cornerRadius: 0, opacity: film.base, tex: this.tex('radio-base'), next: null });
    Object.assign(panels[2], this.place(screen, screen.dock), { z: film.dockZ, cornerRadius: DOCK_CORNER / unit, opacity: film.dock, tex: this.tex('radio-dock'), next: null });
    panels[1].opacity = 0;
    this.card(film, unit);
    this.clearExtras();
    // The blade goes down the window, and the halves part. (clearExtras has just cleared them.)
    Object.assign(this.world.slit, { x: windowPlace.x + 0.1, y: windowPlace.y, down: film.slitDown, apart: film.slitApart });
  }

  /** The albums page. It slides across the wall by `sheetShift`, and its sleeves are the wall's own windows. */
  albums(film: Film) {
    const screen = this.shelf;
    const unit = screen.art / 2;
    const grid = this.world.grid;
    const panels = this.world.panels;
    const at = (rect: Rect) => ({
      x: grid.x + (rect[0] + rect[2] / 2 - screen.first[0] - unit) / unit + film.sheetShift,
      y: grid.y - (rect[1] + rect[3] / 2 - screen.first[1] - unit) / unit,
      w: rect[2] / 2 / unit,
      h: rect[3] / 2 / unit,
    });
    Object.assign(panels[0], at([0, 0, screen.window[0], screen.window[1]]), { z: film.baseZ, cornerRadius: 0, opacity: film.base, tex: this.tex('albums-base'), next: null });
    Object.assign(panels[2], at(screen.dock), { z: film.dockZ, cornerRadius: 0, opacity: film.dock, tex: this.tex('albums-dock'), next: null });
    panels[1].opacity = 0;
    panels[3].opacity = 0;
    this.clearExtras();
    this.world.sheet.x = film.sheetShift;
  }

  /** The compact edition, alone on the desk. */
  compact(film: Film) {
    const panels = this.world.panels;
    panels[0].opacity = panels[1].opacity = panels[2].opacity = 0;
    this.card(film, (this.narrowWindow ? narrow : wide).radio.art[2] / 2);
    this.clearExtras();
  }

  /** No captures at all. */
  none() {
    this.world.panels.forEach((panel) => { panel.opacity = 0; });
    this.clearExtras();
  }

  /** Panel 3: the compact edition's window. `unit` is the size of the cover art in the capture it is placed beside. */
  private card(film: Film, unit: number) {
    Object.assign(this.world.panels[3], { x: film.cardX, y: film.cardY, w: CARD_HALF_SIZE[0] / unit, h: CARD_HALF_SIZE[1] / unit, z: film.cardZ, cornerRadius: 0, opacity: film.cardOpacity, tex: this.tex('compact-radio'), next: null });
  }

  /** The sliding sheet, the slit and the wall type belong to particular scenes, so every scene clears them first. */
  private clearExtras() {
    Object.assign(this.world.sheet, { x: 0, y: 0 });
    Object.assign(this.world.slit, { down: 0, apart: 0 });
    Object.assign(this.world.wallText, { floats: 0, cut: 0 });
  }
}
