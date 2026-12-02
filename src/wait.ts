/**
 * The sheet before it is cut. The drawing is wait.css, and is on screen before any of this runs;
 * here it is told what has really happened, and put away.
 *
 * Everything it moves is a transform or an opacity, so it keeps moving smoothly while the film
 * is being prepared on the same thread.
 */

const root = document.documentElement;
/** The waiting sheet. Missing once it has been put away, or on a page that never had one. */
const waiting = document.querySelector<HTMLElement>('#wait');
const SOFT = 'cubic-bezier(0.62, 0, 0.14, 1)';

/**
 * What has really happened, for the drawing to show (see data-load in wait.css):
 * 1: the film has arrived. 2: its type is loaded and its sheets are cut. 3: the first scene has been drawn.
 * The marks are for measuring the loading in developer tools.
 */
export function gate(step: 1 | 2 | 3) {
  root.dataset.load = String(step);
  performance.mark(`echo:${step}`);
}

/** Lets what was just changed reach the screen before something heavy is started. */
export const breathe = () =>
  new Promise<void>((done) => {
    // Two frames, but no more than 60 ms: a hidden tab has no frames.
    const timeout = setTimeout(done, 60);
    requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(timeout); done(); }));
  });

/** Resolves once the waiting sheet is on the screen. Starting WebGL before that would hold it back. */
export const painted = () =>
  within(700, new Promise<void>((done) => {
    if (document.hidden || performance.getEntriesByName('first-contentful-paint').length) return done();
    new PerformanceObserver((list, observer) => {
      if (list.getEntriesByName('first-contentful-paint').length) { observer.disconnect(); done(); }
    }).observe({ type: 'paint', buffered: true });
  }));

/** Resolves when a promise does (even by failing), or when there has been enough waiting for it. */
export const within = (ms: number, promise: Promise<unknown>) =>
  Promise.race([promise.catch(() => {}), new Promise((resolve) => setTimeout(resolve, ms))]).then(() => {});

/**
 * The ring turns to face the sheet, its echoes catch up with it, and it touches down where the O will be.
 *
 * The waiting sheet shows the shadows of a ring (.h1, .h2, .h3, nearest first) and, once it has
 * come down, the ring itself (.air .hang). Each is mid-way through its own endless motion, so
 * this takes each one's current transform and opacity and eases it from there.
 */
export async function land() {
  if (!waiting) return;
  const shadows = ['.h1', '.h2', '.h3'].map((selector) => waiting.querySelector<HTMLElement>(selector)!);
  const ring = waiting.querySelector<HTMLElement>('.air .hang')!;
  const shadowOpacity = Number(getComputedStyle(shadows[0]).opacity);
  // Too fast to have been noticed: there is nothing to put away.
  if (shadowOpacity < 0.06) return;
  // The more of the shadow has been seen, the longer it takes to land.
  const duration = 220 + 480 * shadowOpacity;
  const animations: Animation[] = [];
  const animate = (element: Element, keyframes: Keyframe[], ms: number, easing = SOFT) => animations.push(element.animate(keyframes, { fill: 'forwards', duration: ms, easing }));

  shadows.forEach((shadow, n) => {
    const opacity = getComputedStyle(shadow).opacity;
    const turned = getComputedStyle(shadow.firstElementChild!).transform;
    // Each shadow behind the first lands a little sooner.
    const ms = duration * (1 - n * 0.06);
    // The ring comes down along its own light and meets its shadow.
    for (const element of n ? [shadow] : [shadow, ring]) {
      animate(element, [{ transform: getComputedStyle(element).transform }, { transform: 'none' }], ms);
      animate(element.firstElementChild!, [{ transform: turned }, { transform: 'none' }], ms);
    }
    // The first shadow becomes solid, which is the ring. The others fade once they have arrived.
    animate(shadow, n ? [{ opacity }, { opacity, offset: 0.35 }, { opacity: 0, offset: 0.9 }, { opacity: 0 }] : [{ opacity }, { opacity: 1 }], ms, 'linear');
  });
  animate(ring, [{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: shadowOpacity, offset: 0.8 }, { opacity: shadowOpacity }], duration, 'linear');
  await within(duration + 400, Promise.all(animations.map((animation) => animation.finished)));
}

/**
 * Straight into a chapter: the O opens until there is no sheet left. The ring's inner edge is
 * the O, so an ellipse starting there and growing until it covers the screen is the opening.
 */
export async function through(canvas: HTMLElement) {
  const ring = waiting?.querySelector<HTMLElement>('.air i');
  if (!ring) return;
  const box = ring.getBoundingClientRect();
  const borderWidth = ring.clientLeft;
  const centreX = box.left + box.width / 2;
  const centreY = box.top + box.height / 2;
  // Radii of the ring's inner edge.
  const radiusX = box.width / 2 - borderWidth;
  const radiusY = box.height / 2 - borderWidth;
  // How many times larger the ellipse must be for the furthest corner of the screen to be inside it (plus a little).
  const corners = [[0, 0], [innerWidth, 0], [0, canvas.clientHeight], [innerWidth, canvas.clientHeight]];
  const fullScale = 1.02 * Math.max(...corners.map(([x, y]) => Math.hypot((x - centreX) / radiusX, (y - centreY) / radiusY)));
  const ellipse = (scale: number) => `ellipse(${radiusX * scale}px ${radiusY * scale}px at ${centreX}px ${centreY}px)`;
  const timing = { duration: 820, easing: 'cubic-bezier(0.62, 0, 0.2, 1)', fill: 'forwards' } as const;
  const opening = [{ clipPath: ellipse(1) }, { clipPath: ellipse(fullScale) }];
  // The chapter's type is on the far side of the sheet too.
  const typeAnimations = [...document.querySelectorAll('.pin.on')].map((element) => element.animate(opening, timing));
  const canvasAnimation = canvas.animate(opening, timing);
  for (const shadow of waiting!.querySelectorAll('.h1, .air .hang')) shadow.animate([{ transform: 'none' }, { transform: `scale(${fullScale})` }], timing);
  await within(1200, canvasAnimation.finished);
  // The clip paths are only needed while it plays.
  for (const animation of [canvasAnimation, ...typeAnimations]) animation.cancel();
}

/** The sheet has done its work: it is removed. If the film opened, a later visit knows it need only wait for it briefly. */
export function clear(opened = true) {
  waiting?.remove();
  try { if (opened) localStorage.setItem('echo', '1'); } catch { /* a private window may say no */ }
}
