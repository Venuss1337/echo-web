/**
 * Every shader of the site, as GLSL ES 3.00 source strings. Their use is in world.ts and bake.ts.
 *
 *   programs    the four that draw the page: descent, record, library, blank
 *   knife, punch   the visitor's blade, drawn into the cut mask
 *   noiseBake, letterFieldBake, cutter   run once at startup to bake textures
 */

import { descent } from './descent';
import { record } from './record';
import { library } from './library';
import { blank } from './blank';

export { vertex } from './prelude';
export { cutter } from './records';
export { knife, punch } from './strokes';
export { noiseBake, letterFieldBake } from './bakes';

export const programs = { descent, record, library, blank };
export type Program = keyof typeof programs;
