/**
 * The film's runtime: the one place where the scroll, the clock, the paper world, the page's own
 * text and the visitor's hands meet.
 *
 * How it runs
 *
 *   Scrolling is the only clock. Lenis smooths the scroll, ScrollTrigger turns it into `filmTime`
 *   (viewport heights from the top), and the film (film.ts) is a function from that time to the
 *   world's State, so any moment can be drawn on its own: jumping, reversing and resizing all
 *   land on exactly the same frame. Nothing is drawn unless something has changed (`dirty`).
 *
 *   Every tick of GSAP's ticker (the page's one animation loop), `tick` advances what moves by
 *   itself, asks `frame` to bring the world and the page's text up to date if it is dirty, and
 *   renders.
 *
 * How it starts (the end of startFilm)
 *
 *   1. The type is loaded, the sheets are baked and the first scene's program is compiled and
 *      its captures fetched, with the waiting sheet (wait.ts) on screen the whole time.
 *   2. The waiting ring lands where the O will be, and the canvas takes over.
 *   3. The opening plays (opening.ts), and the other programs are compiled while the cover is read.
 *
 *   At any point before then, and after, the page can fall back to prints (`showingPrints`).
 */

import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import { World, PROGRAMS, type Program } from './world/world';
import { App, homeCell, palettes } from './app';
import { Call } from './call';
import { blankFilm, shoot, type Film } from './film';
import { landingTimes, measureChapters, passageTimes, railSpan, recordTime, type Cues } from './chapters';
import { Stroke } from './knife';
import { Opening } from './opening';
import type { Tracks } from './tracks';
import { breathe, clear, gate, land, painted, through, within } from './wait';

gsap.registerPlugin(ScrollTrigger);

const root = document.documentElement;
/** Like querySelector, for elements that index.html always has. */
const $ = <T extends Element>(selector: string, from: ParentNode = document) => from.querySelector<T>(selector)!;
const $$ = <T extends Element>(selector: string, from: ParentNode = document) => [...from.querySelectorAll<T>(selector)];

/** The page has gone over to prints. */
const showingPrints = () => !root.classList.contains('live');

/** The window is taller than it is wide, which is a different arrangement of everything. */
const isTall = () => innerWidth / innerHeight < 0.9;

export async function startFilm() {
  gate(1);
  // The words hang in the paper, so the type has to be here before they are cut.
  const typeLoaded = within(4000, document.fonts.load('600 40px "Stack Sans Notch Variable"'));
  await painted();
  const canvas = $<HTMLCanvasElement>('#paper');
  // Tests and the regression tools read the canvas back.
  const keepDrawingBuffer = new URLSearchParams(location.search).has('capture');
  const gl = canvas.getContext('webgl2', { antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: keepDrawingBuffer });
  if (showingPrints()) return;
  if (!gl || !(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))) {
    root.className = 'still';
    return clear(false);
  }

  const coarsePointer = matchMedia('(pointer: coarse)').matches;
  let tall = isTall();
  const world = new World(canvas, { portrait: tall, steps: coarsePointer ? 4 : 6, context: gl, preserve: keepDrawingBuffer });
  Object.assign(world.state, blankFilm);
  const state = world.state as Film;
  let app = new App(world, tall);
  const call = new Call(world);

  /* ---------------------------------------------------------- the length of things */
  const sections = $$<HTMLElement>('main > section');
  const cues: Cues = measureChapters(sections);
  const { cover, sleeve, player, light, library } = cues;
  const end = cues.end;

  /* ------------------------------------------------------------------ one clock */
  const lenis = new Lenis({ lerp: 0.085, wheelMultiplier: 0.9, autoRaf: false, stopInertiaOnNavigate: true });
  lenis.on('scroll', ScrollTrigger.update);
  gsap.ticker.lagSmoothing(0);

  /** Where we are in the film, in viewport heights of scroll. */
  let filmTime = 0;
  /** Something has changed since the last frame was drawn. */
  let dirty = true;
  let tracks: Tracks<Film>;
  const wake = () => { dirty = true; };
  call.wake = wake;
  app.onload = wake;

  /** The scroll position, in pixels, that film time t is at. */
  const scrollPixelsAt = (t: number) => (t / end) * (root.scrollHeight - innerHeight);

  /* ------------------------------------------------------------------- type */
  // Each passage of type is in, not yet in, or gone, depending on the film's time. The blade itself is CSS.
  const passages = passageTimes(cues);
  const cuts = $$<HTMLElement>('.cut').map((element) => {
    // Each line of a passage is cut in a little after the one before it (see style.css).
    $$<HTMLElement>(':scope > span', element).forEach((line, i) => line.style.setProperty('--i', String(i)));
    return { element, span: passages[element.dataset.cut!] };
  });
  // Each chapter's pinned text is on the screen from its first passage to its last.
  const pins = sections.map((section) => {
    const spans = $$<HTMLElement>('.cut', section).map((element) => passages[element.dataset.cut!]);
    return { element: $<HTMLElement>('.pin', section), from: Math.min(...spans.map((span) => span[0])), to: Math.max(...spans.map((span) => span[1])) };
  });

  /* ----------------------------------------------------------------- layout */
  /** Device pixels per CSS pixel to draw at: no more than 1.5 (1.6 on touch screens), and no more than 2.6 million pixels in all (1.15 on touch). */
  const pixelDensity = (width: number, height: number) =>
    Math.min(devicePixelRatio || 1, coarsePointer ? 1.6 : 1.5, Math.sqrt((coarsePointer ? 1.15e6 : 2.6e6) / (width * height)));

  /** Fits everything to the window: the canvas, the wall of sleeves, and a film laid out for its shape. */
  function size() {
    const width = innerWidth;
    const height = canvas.clientHeight || innerHeight;
    world.resize(width, height, pixelDensity(width, height));
    const shelf = app.shelf;
    const sleeveHalf = shelf.art / 2;
    Object.assign(world.grid, { px: shelf.pitch[0] / sleeveHalf, py: shelf.pitch[1] / sleeveHalf, cell: 1, cols: shelf.cols, rows: shelf.rows });
    // The cell we will come out of sits at the origin.
    const home = homeCell(tall);
    world.grid.x = -home.c * world.grid.px;
    world.grid.y = home.r * world.grid.py;
    tracks = shoot(world, app, cues, width / height);
    wake();
  }

  /* ------------------------------------------------------------- the frame */
  const rail = $<HTMLElement>('.rail');
  const chapterLinks = $$<HTMLAnchorElement>('.rail nav a');
  const recordButtons = $$<HTMLButtonElement>('[data-record]');
  const swatches = $$<HTMLElement>('.swatches i');
  /** The record whose button is pressed, and whose colours are in the swatches. */
  let currentRecord = -1;
  /** Which program was drawing at the last frame. */
  let lastProgram = 0;

  const program = () => Math.round(state.prog);

  /** The knife can cut here: on the cover once it is open, on the blank sheet, in the player's window, on the wall. */
  const cuttable = () =>
    !opening.playing &&
    ((program() === 0 && state.z < -1 && state.cutOpen > 0.5) ||
      program() === 3 ||
      (program() === 1 && filmTime > player + 2.2 && filmTime < light - 0.72) ||
      (program() === 2 && filmTime > library + 0.9 && filmTime < library + 2.15));

  /** Brings the world and the page up to date with film time t. */
  function frame(t: number) {
    tracks.evaluate(t, state);
    setWorld();
    updatePage(t);
    updateKnifeReach();
    preloadCaptures(t);
  }

  /** The state, as the film wrote it, made consistent for the world; and the captures that are standing. */
  function setWorld() {
    const set = Math.round(state.set);
    // The record on is `rec`, a number in between two records while one is being recut into the next.
    const whole = Math.min(4, Math.floor(state.rec));
    const part = whole < 4 ? state.rec - whole : 0;
    if (set === 1) {
      state.kindA = state.rampA = whole;
      state.kindB = state.rampB = Math.min(4, whole + 1);
    }
    state.morph = set === 1 ? part : 0;
    world.aim();
    if (set === 1) app.nowPlaying(state, part);
    else if (set === 2) app.albums(state);
    else if (set === 3) app.radio(state);
    else if (set === 4) app.compact(state);
    else app.none();
  }

  /** The page's own text and controls, which follow the film. */
  function updatePage(t: number) {
    const set = Math.round(state.set);
    rail.dataset.on = state.ink > 0.5 ? 'dark' : 'paper';
    // The app carries its own mark. One at a time.
    rail.classList.toggle('yield', (set === 1 || set === 3) && state.base > 0.5 && state.z < -2.2 && Math.abs(state.yaw) < 0.05 && state.slitApart < 0.5);
    for (const { element, span } of cuts) {
      element.classList.toggle('in', t >= span[0] && t <= span[1]);
      element.classList.toggle('gone', t > span[1]);
    }
    for (const pin of pins) pin.element.classList.toggle('on', t >= pin.from && t <= pin.to);

    // The record buttons and swatches follow the record that is on.
    const record = Math.min(4, Math.round(state.rec));
    if (record !== currentRecord) {
      currentRecord = record;
      recordButtons.forEach((button) => button.setAttribute('aria-pressed', String(Number(button.dataset.record) === record)));
      swatches.forEach((swatch, i) => { swatch.style.backgroundColor = palettes[record][i]; });
      if (call.playing) call.stop();
    }
    // Playing stops when its screen has gone.
    if (call.playing && (t < player + 1.2 || t > library)) call.stop();

    for (const link of chapterLinks) {
      const [from, to] = railSpan(link.hash.slice(1), cues);
      if (t >= from && t < to) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }

    document.body.classList.toggle('cuttable', cuttable());
    // Cuts are mended when they stop being possible, or when the sheet they were made on has changed.
    if (world.strokes && !stroke && !opening.playing && (!cuttable() || program() !== lastProgram)) world.mend();
    lastProgram = program();
  }

  /** Where the knife can reach on this sheet: its centre and scale, in world units. */
  function updateKnifeReach() {
    const grid = world.grid;
    const reach =
      lastProgram === 0 ? { x: 0, y: 0, s: 1 }
      : lastProgram === 1 ? { x: -0.8, y: 0, s: tall ? 2.4 : 1.35 }
      : lastProgram === 2 ? { x: grid.x + 2, y: grid.y - 4, s: tall ? 5 : 3 }
      : { x: 0.6, y: 0, s: tall ? 3.4 : 2.4 };
    Object.assign(world.sheetMap, reach);
  }

  /** Fetches what the next scene needs before it is needed. */
  function preloadCaptures(t: number) {
    if (t > cover + 0.2) app.preload(['now-0-base', 'now-0-plaque', 'now-0-dock']);
    if (t > sleeve) app.preload(['now-0-dock-on', ...[1, 2, 3, 4].flatMap((n) => [`now-${n}-dock`, `now-${n}-dock-on`])]);
    if (t > light) app.preload(['albums-base', 'albums-dock']);
    if (t > library) app.preload(['radio-base', 'radio-dock', 'compact-radio']);
  }

  /* --------------------------------------------------------------- navigation */
  const landing = landingTimes(cues);
  const easeInOutCubic = (x: number) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);

  /** Scrolls to a chapter: gently, taking longer the further it is, or at once. */
  const go = (id: string, immediate = false) => {
    const t = landing[id];
    if (t === undefined) return;
    const y = scrollPixelsAt(t);
    lenis.scrollTo(y, immediate ? { immediate: true, force: true } : { duration: Math.min(3.2, 1.2 + Math.abs(y - lenis.scroll) / innerHeight / 9), easing: easeInOutCubic });
  };
  for (const link of $$<HTMLAnchorElement>('a[href^="#"]'))
    link.addEventListener('click', (e) => {
      const id = link.hash.slice(1);
      if (landing[id] === undefined) return;
      e.preventDefault();
      history.pushState(null, '', link.hash);
      go(id);
    });
  addEventListener('popstate', () => go(location.hash.slice(1) || 'cover'));
  recordButtons.forEach((button, i) => button.addEventListener('click', () => lenis.scrollTo(scrollPixelsAt(recordTime(cues, i) + (library - light) * 0.07), { duration: 1.5 })));
  // Tabbing to something that is not on screen brings its scene to it.
  document.addEventListener('focusin', (e) => {
    const section = (e.target as Element).closest('main > section');
    if (!section) return;
    const pin = pins[sections.indexOf(section as HTMLElement)];
    if (filmTime < pin.from + 0.2 || filmTime > pin.to - 0.1) go(section.id);
  });

  /* --------------------------------------------------------- hands on paper */
  const opening = new Opening(world);

  /** The depth a press lands at: on the sheets themselves (0), or, once the camera is inside the canyon or the sleeve, on the paper 1.6 or 0.6 in front of it. */
  const pressDepth = () => (program() === 0 && state.z > 0 ? state.z + 1.6 : program() === 1 && state.z > 0 ? state.z + 0.6 : 0);

  /** Where the pointer is on the screen, -1 to 1 each way. The camera leans toward it. */
  const pointer = { x: 0, y: 0 };
  /** From the pointer's position to the screen's normalised coordinates, y up. */
  const toScreen = (e: { clientX: number; clientY: number }) => ({ x: (e.clientX / innerWidth) * 2 - 1, y: 1 - (e.clientY / innerHeight) * 2 });

  /** Where and when a press began, if one is in progress. `fine` is a mouse or pen, whose drag cuts; a finger scrolls. */
  let pressed: { x: number; y: number; time: number; fine: boolean } | null = null;
  /** The cut being made, if any. */
  let stroke: Stroke | null = null;

  addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'touch') {
      pointer.x = (e.clientX / innerWidth) * 2 - 1;
      pointer.y = (e.clientY / innerHeight) * 2 - 1;
      wake();
    }
    if (!pressed || !pressed.fine) return;
    // A drag of more than a few pixels, where there is paper to cut, starts a stroke.
    if (!stroke && Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) > 8 && cuttable()) {
      const start = toScreen({ clientX: pressed.x, clientY: pressed.y });
      stroke = new Stroke(world, world.project(start.x, start.y, 0));
      getSelection()?.removeAllRanges();
    }
    if (!stroke) return;
    const here = toScreen(e);
    const moved = stroke.extend(world.project(here.x, here.y, 0));
    if (!moved) return;
    call.slice(moved * 14);
    stroke.draw(false);
    wake();
  }, { passive: true });

  addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || (e.target as Element).closest('a, button')) return;
    pressed = { x: e.clientX, y: e.clientY, time: e.timeStamp, fine: e.pointerType !== 'touch' };
  }, { passive: true });

  const lift = (e: PointerEvent) => {
    const was = pressed;
    pressed = null;
    if (stroke) {
      if (stroke.closesOnItself) stroke.punchOut();
      else stroke.draw(true);
      wake();
      stroke = null;
      return;
    }
    // Not a stroke: a press, if the pointer stayed put and was quick about it.
    if (!was || e.type === 'pointercancel' || (e.target as Element).closest('a, button')) return;
    if (Math.hypot(e.clientX - was.x, e.clientY - was.y) > 9 || e.timeStamp - was.time > 700) return;
    const at = toScreen(e);
    if (Math.round(state.set) === 1 && filmTime > player + 1.1) {
      // In the app, a press is the play button.
      if (call.playing) call.stop();
      else {
        app.playing = true;
        call.play(currentRecord);
      }
      return;
    }
    call.press(at.x, at.y, pressDepth());
    // A sleeve on the wall answers with its own light.
    if (program() === 2) {
      const point = world.project(at.x, at.y, 0);
      const grid = world.grid;
      Object.assign(world.flare, { x: Math.round((point.x - grid.x) / grid.px), y: Math.round((point.y - grid.y) / grid.py), v: 1.1 });
    }
  };
  addEventListener('pointerup', lift, { passive: true });
  addEventListener('pointercancel', lift, { passive: true });
  call.ended = () => { app.playing = false; wake(); };

  const soundButton = $<HTMLButtonElement>('.sound');
  soundButton.addEventListener('click', () => {
    const on = call.toggle();
    soundButton.setAttribute('aria-pressed', String(on));
    $('span', soundButton).textContent = on ? 'Sound on' : 'Sound off';
    if (on && !call.playing) call.press(0.45, 0.1, pressDepth());
  });

  /* --------------------------------------------------------------- the loop */
  size();
  ScrollTrigger.create({
    trigger: '#film', start: 'top top', end: 'bottom bottom',
    onUpdate: (self) => { filmTime = self.progress * end; wake(); },
    onRefresh: (self) => { filmTime = self.progress * end; wake(); },
  });

  /** Nothing is drawn until the first program has been compiled in the background. */
  let armed = false;
  /** Whether the tab is showing. */
  let visible = true;
  document.addEventListener('visibilitychange', () => { visible = !document.hidden; wake(); });
  let lastSeconds = 0;

  // Resolution follows what the machine can hold: the median of 48 frame times decides whether to
  // draw fewer pixels or more. Hitches and lone frames are not evidence, so only frames that
  // follow another frame, and are not hitches, count, and only once the page has settled.
  const frameTimes: number[] = [];
  let drewLastTick = false;
  let settled = false;
  function adaptResolution(dt: number) {
    if (!(settled && drewLastTick && dt < 0.07)) return;
    frameTimes.push(dt);
    if (frameTimes.length < 48) return;
    const median = frameTimes.sort((a, b) => a - b)[24];
    frameTimes.length = 0;
    // Slower than about 46 frames a second: draw 14% fewer pixels. Faster than 80: 10% more, up to all of them.
    const next = median > 0.0215 ? Math.max(0.5, world.scale * 0.86) : median < 0.0125 ? Math.min(1, world.scale * 1.1) : world.scale;
    if (next === world.scale) return;
    world.scale = next;
    const height = canvas.clientHeight || innerHeight;
    world.resize(innerWidth, height, pixelDensity(innerWidth, height));
    wake();
  }

  const tick = (seconds: number) => {
    if (showingPrints()) return stop();
    lenis.raf(seconds * 1000);
    const dt = Math.min(0.1, seconds - lastSeconds);
    lastSeconds = seconds;
    if (!visible) return;

    // The camera and the window light lean toward the pointer, easing to rest.
    const leanX = pointer.x * 0.028 - world.lean.x;
    const leanY = pointer.y * 0.02 - world.lean.y;
    if (Math.abs(leanX) + Math.abs(leanY) > 1e-4) {
      const ease = 1 - Math.exp(-dt * 4.2);
      world.lean.x += leanX * ease;
      world.lean.y += leanY * ease;
      dirty = true;
    }
    if (call.step(dt)) dirty = true;
    if (world.flare.v > 0.01) {
      world.flare.v *= Math.exp(-dt * 1.9);
      dirty = true;
    }
    if (opening.playing) dirty = true;
    if (dirty) frame(filmTime);
    if (!armed) return;
    // Radio is live. Nothing else on this page moves by itself.
    if (state.live > 0.5) {
      world.time += dt;
      dirty = true;
    }
    if (!dirty) { drewLastTick = false; return; }
    dirty = false;
    if (opening.playing && filmTime < cover + 2) opening.applyTo(state);
    world.render();
    adaptResolution(dt);
    drewLastTick = true;
  };
  gsap.ticker.add(tick);

  /** Nothing of the film is left running behind the prints. */
  function stop() {
    root.className = 'still';
    gsap.ticker.remove(tick);
    lenis.destroy();
    ScrollTrigger.getAll().forEach((trigger) => trigger.kill());
    clear(false);
  }
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    stop();
  });

  /* ------------------------------------------------------------------ resize */
  let pendingResize = 0;
  let lastWidth = innerWidth;
  addEventListener('resize', () => {
    // A phone's address bar coming and going is not a new layout.
    if (coarsePointer && innerWidth === lastWidth) return;
    lastWidth = innerWidth;
    cancelAnimationFrame(pendingResize);
    pendingResize = requestAnimationFrame(() => {
      if (isTall() !== tall) {
        // Turned on its side: the letters, the captures and the type are all arranged differently.
        tall = isTall();
        world.relayout(tall);
        world.mend();
        opening.relayout();
        app = new App(world, tall);
        app.onload = wake;
        void setType();
      }
      size();
      ScrollTrigger.refresh();
    });
  });

  /** The words that hang in the canyon, and the two lines of type on the wall, set for this shape of window. */
  async function setType() {
    await world.setType(
      tall
        ? [{ lines: ['Somewhere', 'on your', 'drive'], ring: 18, width: 0.4 }, { lines: ['there’s', 'a folder'], ring: 38, width: 0.4 }, { lines: ['nobody', 'else has'], ring: 58, width: 0.4 }]
        : [{ lines: ['Somewhere on', 'your drive'], ring: 18, width: 0.86 }, { lines: ['there’s', 'a folder'], ring: 38, width: 0.74 }, { lines: ['nobody', 'else has'], ring: 58, width: 0.78 }],
      [['Instruments', 'float.'], ['Music', 'doesn’t.']], '"Stack Sans Notch Variable"', 600,
    );
    wake();
  }

  /* ------------------------------------------------------------------ startup */
  const start = location.hash.slice(1);
  // A refresh, or coming back, keeps the place the browser kept. Only a new visit goes where its address says.
  const [navigation] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
  if (landing[start] !== undefined && start !== 'cover' && (navigation?.type === 'navigate' || scrollY < 2)) go(start, true);

  /** Sets up the first frame where the visitor is about to arrive, and says which program it needs. */
  const arriving = (): Program => {
    filmTime = (scrollY / Math.max(1, root.scrollHeight - innerHeight)) * end;
    frame(filmTime);
    return PROGRAMS[Math.round(state.prog)];
  };

  // Whatever stands where the visitor is about to arrive, and nothing else yet.
  const compiled = new Set<Program>([arriving()]);
  const compiling = world.compile([...compiled]);
  await typeLoaded;
  await setType();
  gate(2);
  await compiling;
  // The scroll may have moved to somewhere that needs another program, while the first was compiling.
  for (let next = arriving(); !compiled.has(next); next = arriving()) {
    compiled.add(next);
    await world.compile([next]);
  }
  // Where linking stops the drawing (Firefox), all of it is done before there is a drawing to stop. The opening is not for interrupting.
  if (world.serial)
    for (const name of PROGRAMS) {
      if (showingPrints()) break;
      if (compiled.has(name)) continue;
      compiled.add(name);
      await world.compile([name]);
      root.dataset.cut = String(compiled.size);
    }
  // Wait a little (4 seconds at most) for the captures this scene stands on.
  for (let attempt = 0; attempt < 80 && world.panels.some((panel) => panel.opacity > 0 && !panel.tex); attempt++) {
    await new Promise((done) => setTimeout(done, 50));
    arriving();
  }
  if (showingPrints()) return stop();
  armed = true;
  wake();
  await breathe();
  gate(3);
  await land();
  if (showingPrints()) return stop();

  // Arriving at the top, the ring lands and the opening plays. Arriving inside a chapter, the O opens and you go in through it.
  const inside = filmTime > cover + 0.3;
  root.classList.add('ready', ...(inside ? ['through'] : []));
  if (inside) void through(canvas);
  setTimeout(clear, inside ? 1000 : 600);

  // Handles for the tests and for the regression tools in .private/.
  (window as unknown as { __echo: object }).__echo = {
    world, state, lenis, cues, call,
    seek: (t: number) => { lenis.scrollTo(scrollPixelsAt(t), { immediate: true, force: true }); },
    get time() { return filmTime; },
  };

  opening.start({
    // The paper answers once, if the visitor is still at the top.
    answer: () => { if (filmTime < 0.2) call.press(0.55, 0.08, 0, 0.6); },
    finished: () => { world.mend(); wake(); },
  });
  // The rest is compiled while the cover is being read.
  for (const name of PROGRAMS) if (!compiled.has(name)) await world.compile([name]);
  (window as unknown as { ready: boolean }).ready = true;
  setTimeout(() => { settled = true; }, 1500);
}
