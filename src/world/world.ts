import * as THREE from 'three';
import { programs, knife, punch, vertex, type Program } from './shaders';
import { Baker, landscape, portrait, textField, type Layout } from './bake';
import { canyon, valleyZ } from './canyon';
import { ramps, type Ramp } from './records';

export type { Program };

/** The programs in the order State.prog numbers them. */
export const PROGRAMS: Program[] = ['descent', 'record', 'library', 'blank'];

/** A capture of the application, drawn as a flat rectangle standing at some depth. */
export interface Panel {
  tex: THREE.Texture | null;
  /** The capture this one is turning into, while the record changes. */
  next: THREE.Texture | null;
  /** Centre, in world units, and half size. */
  x: number; y: number; w: number; h: number;
  z: number;
  cornerRadius: number;
  opacity: number;
}

/**
 * Everything one frame depends on. The film (film.ts) writes it as a function of how far the visitor
 * has scrolled, and World.render reads it. Every field is a number, so that it can be animated.
 *
 * The values here are the ones a frame starts from. Fields marked "film" are animated by the film
 * and in the shaders' own words; see shaders/prelude.ts for what the lights do.
 */
export const initial = {
  /** Which program draws the frame: an index into PROGRAMS. */
  prog: 0,

  // The camera. Position in world units, rotation in radians (applied yaw, then pitch, then roll), field of view in degrees.
  x: 0, y: 0, z: -2.75, yaw: 0, pitch: 0, roll: 0, fov: 40,
  /** Shift lens: moves the vanishing point on the image plane without turning the camera. */
  shiftX: 0, shiftY: 0,
  /** Distance to the plane that is sharp, and how quickly everything else blurs (0 is a pinhole). */
  focus: 3.3, aperture: 0.006,

  // Light. See the uniforms of the same names in shaders/prelude.ts.
  day: 1, dayDepth: 0.5, dayFalloff: 0.42,
  glow: 1, glowDepth: 12, glowDepthFalloff: 0.2, glowSideFalloff: 0.85, glowRadius: 0.2,
  fill: 0.1, gobo: 0, dusk: 0, sideLight: 0,

  /** Cover: how far each letter (E, C, H, O) has been cut open, 0 to 1, and how much further the O has grown. */
  open0: 1, open1: 1, open2: 1, open3: 1, oGrow: 0,
  /** Cover: how far the canyon bends (0 gently, 1 in an S), the light on the steps around the letters after dark, and the cutting pattern's progress and floor. */
  bend: 0, rim: 0, lines: 0, lineFloor: -9,
  /** The blade's progress across each of the three words that hang in the canyon: 0 uncut, 1 there, 2 cut away. */
  wordBlade0: 0, wordBlade1: 0, wordBlade2: 0,

  /** How open the visitor's cuts are: 1 gaping, 0 healed. They are shown only while there are strokes. */
  cutOpen: 0,

  // Records. Two can be on at once, A and B, with `morph` the way from one to the other.
  kindA: 0, kindB: 0, rampA: 0, rampB: 0, morph: 0,
  /** A record's pattern is turned by this many radians. */
  spin: 0,
  /** How strongly the application's window lights the wall around it. */
  spill: 0,
  /** The sleeve's window in its wall: centre, half size, and whether the wall has one cut in it. */
  holeX: 0, holeY: 0, holeW: 1, holeH: 1, holeOn: 1,

  // The library's wall of sleeves. `home` is the cell we came out of.
  others: 1, shut: 1, over: 0,
  homeX: 0, homeY: 0, homeKind: 0, homeRamp: 0, homeLit: 1,

  /** 1 while the radio plays: the one thing that moves without being scrolled. */
  live: 0,
};
export type State = typeof initial;

const blankTexture = () => {
  const texture = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat);
  texture.needsUpdate = true;
  return texture;
};

/** An array of n new vectors, so that uniform arrays can be written to in place every frame. */
const vectors = <T>(n: number, make: () => T) => Array.from({ length: n }, make);

export class World {
  readonly renderer: THREE.WebGLRenderer;
  readonly state: State = { ...initial };
  /** The captures of the application: 0 window, 1 plaque, 2 dock, 3 compact card. See shaders/panels.ts. */
  readonly panels: Panel[] = vectors(4, () => ({ tex: null, next: null, x: 0, y: 0, w: 1, h: 1, z: 0, cornerRadius: 0, opacity: 0 }));
  /** The wall of sleeves: where cell (0, 0) is, the distance between cells, and the page's columns and rows. */
  readonly grid = { x: 0, y: 0, px: 1, py: 1, cell: 0.4, cols: 5, rows: 2 };
  layout: Layout;
  /** Seconds that things which move by themselves (the radio's curtains) have been moving. */
  time = 0;
  /** How far the pointer has leaned the camera and light, in radians and units. */
  lean = { x: 0, y: 0 };
  /** Press ripples: where, how old in seconds, how strong. Only four are drawn. */
  pulses: { x: number; y: number; age: number; power: number }[] = [];
  /** Fraction of the full resolution that is drawn. Falls when the machine cannot keep up. */
  scale = 1;
  /** Frames drawn so far. */
  frames = 0;
  /** The application window's displacement. Its hole in the paper moves with it. */
  sheet = { x: 0, y: 0 };
  /** The blade that goes down the window and the gap it opens: where it passes, its slope, how far down it is, how far apart the halves are. */
  slit = { x: 0, y: 0, slope: 0.16, down: 0, apart: 0 };
  /** Two lines of type on the wall: how much of each is there, and how far the first floats off the wall. */
  wallText = { floats: 0, cut: 0, lift: 1 };
  /** The aspect ratio of each line of wall type, set by setType. */
  wallTextAspect = [1, 1];
  /** A pressed sleeve on the wall: its cell, and how much brighter it is. */
  flare = { x: 99, y: 99, v: 0 };
  /** The part of the current sheet the visitor's blade can reach: centre and scale, in world units. */
  sheetMap = { x: 0, y: 0, s: 1 };
  /** How many strokes of the blade have been drawn since the last mend. */
  strokes = 0;
  /** The record keeping time: 1 on a beat, falling away after it. */
  beat = 0;

  private cutTarget: THREE.WebGLRenderTarget;
  private knife: THREE.ShaderMaterial;
  private puncher: THREE.ShaderMaterial;
  private materials = {} as Record<Program, THREE.ShaderMaterial>;
  private mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private uniforms: ReturnType<World['createUniforms']>;
  private textTextures: THREE.Texture[] = [];
  private typeRequests = 0;
  private blank = blankTexture();
  /** The letters' distance field for the current layout. */
  private letterField: THREE.WebGLRenderTarget;
  /** Size of the canvas in pixels. */
  private width = 1;
  private height = 1;
  private cameraMatrix = new THREE.Matrix4();
  private cameraEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  constructor(readonly canvas: HTMLCanvasElement, opts: { portrait: boolean; steps: number; context?: WebGL2RenderingContext; preserve?: boolean }) {
    this.renderer = new THREE.WebGLRenderer({ canvas, context: opts.context, antialias: false, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: !!opts.preserve });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.debug.checkShaderErrors = import.meta.env.DEV;
    this.layout = opts.portrait ? portrait : landscape;
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);

    // Textures that are made once and read for the rest of the visit.
    const baker = new Baker(this.renderer);
    const noise = baker.noise();
    const letterField = baker.letters(this.layout);
    const records = baker.records(opts.portrait ? 320 : 448, noise.texture);
    baker.dispose();
    this.cutTarget = new THREE.WebGLRenderTarget(opts.portrait ? 640 : 1280, opts.portrait ? 1024 : 800, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false });
    this.letterField = letterField;

    this.uniforms = this.createUniforms(opts.steps, noise.texture, letterField.texture, records.texture);
    this.knife = this.strokeMaterial(knife, { uA: { value: new THREE.Vector2() }, uB: { value: new THREE.Vector2() }, uWidth: { value: new THREE.Vector2() }, uExtent: { value: this.layout.extent } });
    this.puncher = this.strokeMaterial(punch, { uPolygon: { value: vectors(64, () => new THREE.Vector2()) }, uCount: { value: 0 }, uExtent: { value: this.layout.extent } });
    this.mend();
    for (const name of PROGRAMS)
      this.materials[name] = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: vertex, fragmentShader: programs[name], uniforms: this.uniforms, depthTest: false, depthWrite: false });
  }

  /**
   * Every uniform the programs read, with its starting value. Only those that never change
   * are final here; the rest are written by render() every frame.
   */
  private createUniforms(shadowSteps: number, noise: THREE.Texture, letterField: THREE.Texture, records: THREE.Texture) {
    const blank: THREE.Texture = this.blank;
    return {
      // Camera and frame.
      uRes: { value: new THREE.Vector2() },
      uCameraPos: { value: new THREE.Vector3() },
      uCameraRot: { value: new THREE.Matrix3() },
      uTanHalfFov: { value: 1 },
      uLensShift: { value: new THREE.Vector2() },
      uFocusDepth: { value: 1 },
      uAperture: { value: 0 },
      uTime: { value: 0 },
      uFirstSheet: { value: 0 },
      uShadowSteps: { value: shadowSteps },
      uNoise: { value: noise },

      // Light.
      uWindowDir: { value: new THREE.Vector3(-0.55, 0.62, -0.75) },
      uDaylight: { value: 1 }, uDayDepth: { value: 0 }, uDayFalloff: { value: 0 },
      uSkyLight: { value: new THREE.Vector3(0.36, 0.41, 0.515) },
      uKeyLight: { value: new THREE.Vector3(0.77, 0.745, 0.7) },
      uGlow: { value: 1 }, uGlowDepth: { value: 0 }, uGlowDepthFalloff: { value: 0 }, uGlowSideFalloff: { value: 0 }, uGlowRadius: { value: 0 },
      uFill: { value: 0 }, uGobo: { value: 0 }, uDusk: { value: 0 }, uSideLight: { value: 0 },
      uRampA: { value: vectors(4, () => new THREE.Vector3()) },
      uRampB: { value: vectors(4, () => new THREE.Vector3()) },
      uMorph: { value: 0 }, uKindA: { value: 0 }, uKindB: { value: 0 },
      uRecs: { value: records },
      uPulseN: { value: 0 },
      uPulse: { value: vectors(4, () => new THREE.Vector4()) },

      // The visitor's cuts.
      uCutMask: { value: this.cutTarget.texture },
      uCutOpen: { value: 0 },
      uCutFrame: { value: new THREE.Vector3(0, 0, 1) },
      uSheetExtent: { value: this.layout.extent },

      // Descent.
      uLetterField: { value: letterField },
      uLetter: { value: this.layout.place.map(([x, y]) => new THREE.Vector2(x, y)) },
      uSource: { value: this.layout.source },
      uOpen: { value: new THREE.Vector4(1, 1, 1, 1) },
      uOGrow: { value: 0 },
      uBend: { value: 0 }, uRim: { value: 0 }, uLines: { value: 0 }, uLineFloor: { value: -9 },
      uInk: { value: new THREE.Vector3(0.02, 0.02, 0.045) },
      uCanyonText: { value: [blank, blank, blank] },
      uCanyonTextBox: { value: vectors(3, () => new THREE.Vector4()) },

      // Panels and the lines of type on the wall.
      uPanelTex: { value: [blank, blank, blank, blank] },
      uPanelNextTex: { value: [blank, blank, blank, blank] },
      uPanelRect: { value: vectors(4, () => new THREE.Vector4()) },
      uPanelParams: { value: vectors(4, () => new THREE.Vector4()) },
      uPanelMix: { value: 0 },
      uPanelOffset: { value: new THREE.Vector2() },
      uSlit: { value: new THREE.Vector4() },
      uSlitDown: { value: 0 },
      uWallTextTex: { value: [blank, blank] },
      uWallTextBox: { value: vectors(2, () => new THREE.Vector4()) },
      uWallTextOn: { value: new THREE.Vector3() },
      uHole: { value: new THREE.Vector4() },
      uHoleOn: { value: 1 },

      // One sleeve in a wall.
      uSleeveScale: { value: 1 },
      uSpill: { value: 0 },
      uSpin: { value: 0 },

      // The wall of sleeves.
      uGrid: { value: new THREE.Vector4() },
      uCell: { value: 1 },
      uCells: { value: new THREE.Vector2() },
      uHome: { value: new THREE.Vector2() },
      uHomeKind: { value: 0 }, uHomeRamp: { value: 0 }, uHomeLit: { value: 1 },
      uRamps: { value: ramps.flatMap((ramp) => ramp.map((stop) => new THREE.Vector3(...stop))) },
      uOthers: { value: 1 }, uShut: { value: 1 }, uOver: { value: 0 },
      uFlare: { value: new THREE.Vector3(99, 99, 0) },
    };
  }

  /** The blade's shaders write a distance into the cut mask, and keep the smaller of it and what is already there. */
  private strokeMaterial(fragmentShader: string, uniforms: Record<string, THREE.IUniform>) {
    return new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: vertex, fragmentShader, uniforms, depthTest: false, depthWrite: false, transparent: true,
      blending: THREE.CustomBlending, blendEquation: THREE.MinEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    });
  }

  /** A new arrangement of the letters, when a window turns on its side. */
  relayout(tall: boolean) {
    this.layout = tall ? portrait : landscape;
    const baker = new Baker(this.renderer);
    const letterField = baker.letters(this.layout);
    baker.dispose();
    this.letterField.dispose();
    this.letterField = letterField;
    this.uniforms.uLetterField.value = letterField.texture;
    this.uniforms.uSheetExtent.value = this.layout.extent;
    this.uniforms.uSource.value = this.layout.source;
    this.uniforms.uLetter.value = this.layout.place.map(([x, y]) => new THREE.Vector2(x, y));
  }

  /**
   * Sets the type. `words` hang in the canyon, each in front of the ring numbered `ring`, `width`
   * wide in world units. `wallText` is two lines of type that stand on the wall by the player.
   */
  async setType(words: { lines: string[]; ring: number; width: number }[], wallText: [string[], string[]], font: string, weight: number) {
    const request = ++this.typeRequests;
    const fields = await Promise.all([...words.map((w) => textField(w.lines, font, weight)), ...wallText.map((lines) => textField(lines, font, weight, 'left'))]);
    // A window turned on its side twice may have asked again in the meantime.
    if (request !== this.typeRequests) return fields.forEach((f) => f.texture.dispose());
    this.textTextures.forEach((t) => t.dispose());
    this.textTextures = fields.map((f) => f.texture);
    words.forEach((word, i) => {
      this.uniforms.uCanyonText.value[i] = fields[i].texture;
      this.uniforms.uCanyonTextBox.value[i].set(word.ring, word.width, word.width / fields[i].aspect, 0);
    });
    wallText.forEach((_, i) => {
      this.uniforms.uWallTextTex.value[i] = fields[words.length + i].texture;
      this.wallTextAspect[i] = fields[words.length + i].aspect;
    });
  }

  /** Where, in scene depth, a ring of the canyon stands. */
  ringZ(ring: number) { return canyon.firstRingZ + ring * canyon.ringGap; }

  /** The centre line of the canyon at depth z, as the camera follows it. Must match canyonCentre in shaders/descent.ts. */
  centre(z: number) {
    const u = z - canyon.firstRingZ;
    const smoothstep = (edge0: number, edge1: number) => { const t = Math.min(1, Math.max(0, (u - edge0) / (edge1 - edge0))); return t * t * (3 - 2 * t); };
    const envelope = smoothstep(0.2, 3.2) * (1 - smoothstep(9.4, 12.4));
    return { x: this.layout.source.x + 1.15 * Math.sin(u * 0.47) * envelope, y: this.layout.source.y + (0.55 * Math.sin(u * 0.62 + 0.4) - 0.21) * envelope };
  }

  /** Takes every cut back. */
  mend() {
    const clearColour = new THREE.Color();
    this.renderer.getClearColor(clearColour);
    const clearAlpha = this.renderer.getClearAlpha();
    this.renderer.setRenderTarget(this.cutTarget);
    // A distance of 1 or more, everywhere: no cuts.
    this.renderer.setClearColor(0xffffff, 1);
    this.renderer.clear(true, false, false);
    this.renderer.setRenderTarget(null);
    this.renderer.setClearColor(clearColour, clearAlpha);
    this.strokes = 0;
  }

  /** Draws a stroke material over the whole cut mask. */
  private stamp(material: THREE.ShaderMaterial) {
    const before = this.mesh.material;
    const autoClear = this.renderer.autoClear;
    this.renderer.autoClear = false;
    this.mesh.material = material;
    this.renderer.setRenderTarget(this.cutTarget);
    this.renderer.render(this.scene, this.camera);
    this.renderer.setRenderTarget(null);
    this.renderer.autoClear = autoClear;
    this.mesh.material = before;
    this.strokes++;
  }

  /** One short cut from a to b, with the blade's width at each end. In world units. */
  cut(a: { x: number; y: number }, b: { x: number; y: number }, widthAtA: number, widthAtB: number) {
    const u = this.knife.uniforms;
    const map = this.sheetMap;
    u.uA.value.set((a.x - map.x) / map.s, (a.y - map.y) / map.s);
    u.uB.value.set((b.x - map.x) / map.s, (b.y - map.y) / map.s);
    u.uWidth.value.set(widthAtA / map.s, widthAtB / map.s);
    u.uExtent.value = this.layout.extent;
    this.stamp(this.knife);
  }

  /** A closed loop: everything inside it falls out. At most 64 points of it are used. */
  punch(loop: { x: number; y: number }[]) {
    const u = this.puncher.uniforms;
    const map = this.sheetMap;
    const count = Math.min(64, loop.length);
    for (let i = 0; i < count; i++) {
      const point = loop[Math.floor((i * loop.length) / count)];
      u.uPolygon.value[i].set((point.x - map.x) / map.s, (point.y - map.y) / map.s);
    }
    u.uCount.value = count;
    u.uExtent.value = this.layout.extent;
    this.stamp(this.puncher);
  }

  placeWallText(line: number, x: number, y: number, halfWidth: number) {
    this.uniforms.uWallTextBox.value[line].set(x, y, halfWidth, halfWidth / this.wallTextAspect[line]);
  }

  /** Without this extension (Firefox) programs are linked in turn with everything else: nothing is drawn while one is. */
  get serial() { return !this.renderer.extensions.has('KHR_parallel_shader_compile'); }

  /** Compiles programs ahead of their first frame, in the background where the browser can. */
  async compile(names: Program[] = PROGRAMS) {
    for (const name of names) {
      this.mesh.material = this.materials[name];
      if (this.serial) await this.linked();
      else await this.renderer.compileAsync(this.scene, this.camera);
    }
  }

  /** Links the current material. Asking a program whether it is done would hold the page until it was; asking a fence behind it does not. */
  private async linked() {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    this.renderer.compile(this.scene, this.camera);
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    // clientWaitSync with a flush would hold the page as well.
    while (fence && !gl.isContextLost() && gl.getSyncParameter(fence, gl.SYNC_STATUS) !== gl.SIGNALED) await new Promise((r) => setTimeout(r, 60));
    gl.deleteSync(fence);
  }

  /** Sizes the canvas: `density` is device pixels per CSS pixel, and `scale` is the share of it that is drawn. */
  resize(cssWidth: number, cssHeight: number, density: number) {
    this.renderer.setPixelRatio(1);
    this.width = Math.max(2, Math.round(cssWidth * density * this.scale));
    this.height = Math.max(2, Math.round(cssHeight * density * this.scale));
    this.renderer.setSize(this.width, this.height, false);
    this.uniforms.uRes.value.set(this.width, this.height);
  }

  /** Points the camera where the state says, plus the pointer's lean. */
  aim() {
    const s = this.state;
    this.cameraEuler.set(s.pitch + this.lean.y, s.yaw + this.lean.x, s.roll);
    this.uniforms.uCameraRot.value.setFromMatrix4(this.cameraMatrix.makeRotationFromEuler(this.cameraEuler));
  }

  /** Half the width and height of the view at depth z. */
  span(z: number) {
    const y = Math.abs(z - this.state.z) * Math.tan((this.state.fov * Math.PI) / 360);
    return { x: (y * this.width) / this.height, y };
  }

  /** Draws the frame the state describes. */
  render() {
    const program = PROGRAMS[Math.round(this.state.prog)];
    this.uploadCamera();
    this.uploadLight();
    this.uploadCuts();
    this.uploadCover();
    this.uploadRecords();
    this.uploadWall();
    this.uploadPanels();
    this.uploadPulses();
    this.uniforms.uFirstSheet.value = program === 'descent' ? this.firstSheetOfDescent() : 0;
    this.mesh.material = this.materials[program];
    this.renderer.render(this.scene, this.camera);
    this.frames++;
  }

  private uploadCamera() {
    const u = this.uniforms, s = this.state;
    u.uTanHalfFov.value = Math.tan((s.fov * Math.PI) / 360);
    u.uCameraPos.value.set(s.x, s.y, s.z);
    u.uLensShift.value.set(s.shiftX, s.shiftY);
    this.aim();
    u.uFocusDepth.value = s.focus;
    u.uAperture.value = s.aperture;
    u.uTime.value = this.time;
  }

  private uploadLight() {
    const u = this.uniforms, s = this.state;
    u.uDaylight.value = s.day;
    u.uDayDepth.value = s.dayDepth;
    u.uDayFalloff.value = s.dayFalloff;
    // The record's light pulses a little on each beat.
    u.uGlow.value = s.glow * (1 + 0.2 * this.beat);
    u.uGlowDepth.value = s.glowDepth;
    u.uGlowDepthFalloff.value = s.glowDepthFalloff;
    u.uGlowSideFalloff.value = s.glowSideFalloff;
    u.uGlowRadius.value = s.glowRadius;
    u.uFill.value = s.fill;
    u.uGobo.value = s.gobo;
    u.uDusk.value = s.dusk;
    u.uSideLight.value = s.sideLight;
    // The window light leans with the pointer, so that the shadows follow it.
    u.uWindowDir.value.set(-0.55 + this.lean.x * 2.4, 0.62 + this.lean.y * 2.4, -0.75);
  }

  private uploadCuts() {
    const u = this.uniforms, s = this.state;
    u.uCutOpen.value = this.strokes ? s.cutOpen : 0;
    u.uCutFrame.value.set(this.sheetMap.x, this.sheetMap.y, this.sheetMap.s);
  }

  private uploadCover() {
    const u = this.uniforms, s = this.state;
    u.uOpen.value.set(s.open0, s.open1, s.open2, s.open3);
    u.uOGrow.value = s.oGrow;
    u.uBend.value = s.bend;
    u.uRim.value = s.rim;
    u.uLines.value = s.lines;
    u.uLineFloor.value = s.lineFloor;
    u.uCanyonTextBox.value[0].w = s.wordBlade0;
    u.uCanyonTextBox.value[1].w = s.wordBlade1;
    u.uCanyonTextBox.value[2].w = s.wordBlade2;
  }

  private uploadRecords() {
    const u = this.uniforms, s = this.state;
    this.setRamp(u.uRampA.value, ramps[Math.round(s.rampA)]);
    this.setRamp(u.uRampB.value, ramps[Math.round(s.rampB)]);
    u.uMorph.value = s.morph;
    u.uKindA.value = Math.round(s.kindA);
    u.uKindB.value = Math.round(s.kindB);
    u.uSpin.value = s.spin;
    u.uSpill.value = s.spill;
    u.uHole.value.set(s.holeX, s.holeY, s.holeW, s.holeH);
    u.uHoleOn.value = s.holeOn;
  }

  private uploadWall() {
    const u = this.uniforms, s = this.state;
    u.uOthers.value = s.others;
    u.uShut.value = s.shut;
    u.uOver.value = s.over;
    u.uHome.value.set(Math.round(s.homeX), Math.round(s.homeY));
    u.uHomeKind.value = Math.round(s.homeKind);
    u.uHomeRamp.value = Math.round(s.homeRamp);
    u.uHomeLit.value = s.homeLit;
    u.uGrid.value.set(this.grid.x, this.grid.y, this.grid.px, this.grid.py);
    u.uCell.value = this.grid.cell;
    u.uCells.value.set(this.grid.cols, this.grid.rows);
    u.uFlare.value.set(this.flare.x, this.flare.y, this.flare.v);
  }

  private uploadPanels() {
    const u = this.uniforms;
    u.uPanelOffset.value.set(this.sheet.x, this.sheet.y);
    u.uSlit.value.set(this.slit.x, this.slit.y, this.slit.slope, this.slit.apart);
    u.uSlitDown.value = this.slit.down;
    u.uWallTextOn.value.set(this.wallText.floats, this.wallText.cut, this.wallText.lift);
    // The capture turning into the next one follows the record morphing into the next one.
    u.uPanelMix.value = this.state.morph;
    this.panels.forEach((panel, i) => {
      u.uPanelTex.value[i] = panel.tex ?? this.blank;
      u.uPanelNextTex.value[i] = panel.next ?? panel.tex ?? this.blank;
      u.uPanelRect.value[i].set(panel.x, panel.y, panel.w, panel.h);
      // Opacity is zero until the capture has loaded.
      const image = panel.tex?.image as { width: number } | undefined;
      u.uPanelParams.value[i].set(panel.z, panel.cornerRadius, panel.tex ? panel.opacity : 0, image?.width ?? 1);
    });
  }

  private uploadPulses() {
    const u = this.uniforms;
    const count = Math.min(4, this.pulses.length);
    u.uPulseN.value = count;
    for (let i = 0; i < count; i++) {
      const pulse = this.pulses[i];
      u.uPulse.value[i].set(pulse.x, pulse.y, pulse.age, pulse.power);
    }
  }

  private setRamp(uniform: THREE.Vector3[], ramp: Ramp) { ramp.forEach((stop, i) => uniform[i].set(stop[0], stop[1], stop[2])); }

  /**
   * The first sheet of the descent that a ray still needs to visit. Sheets the camera has flown
   * past are behind it, so there is no point in testing them. The canyon's index is estimated
   * from depth, ignoring the sheets of hanging words, which only ever makes the estimate too low.
   */
  private firstSheetOfDescent() {
    const z = this.state.z;
    let first = 0;
    if (z > 0.75) {
      // Capped at 100, a little short of where the valley's sheets begin.
      first = Math.max(0, Math.min(100, canyon.boards + Math.floor((z - canyon.firstRingZ) / canyon.ringGap) - 1));
    }
    if (z > valleyZ) {
      first = canyon.boards + canyon.rings + canyon.words * canyon.sheetsPerWord + Math.max(0, Math.floor((z - valleyZ) / canyon.valleyGap) - 1);
    }
    return first;
  }

  /** Where a point on the screen (nx, ny in [-1, 1]) falls on a sheet at depth z. */
  project(nx: number, ny: number, z = 0) {
    const s = this.state;
    const tanHalfFov = Math.tan((s.fov * Math.PI) / 360);
    const ray = new THREE.Vector3(nx * tanHalfFov * (this.width / this.height) + s.shiftX, ny * tanHalfFov + s.shiftY, 1).applyMatrix3(this.uniforms.uCameraRot.value);
    const distance = (z - s.z) / ray.z;
    return { x: s.x + ray.x * distance, y: s.y + ray.y * distance };
  }
}
