/**
 * Everything that is worked out once, at startup or when the window changes shape, and then only
 * read: the four letters of ECHO as outlines and as a distance field, the noise the paper is
 * made from, the cut patterns of the five records, and lines of type as distance fields.
 */

import * as THREE from 'three';
import { cutter, vertex, noiseBake, letterFieldBake } from './shaders';
import { SHEETS_PER_RECORD } from './records';
import { field } from './field';

type Point = [number, number];

/* ----------------------------------------------------------------- the letters */

/*
 * The four letters, drawn as a knife would cut them: no edge quite parallel. Each is a closed
 * outline in its own space, about [-0.5, 0.5] wide and [-0.9, 0.9] tall, centred on the origin.
 */
const E: Point[] = [
  [-0.42, 0.86], [0.4, 0.83], [0.375, 0.44], [0.02, 0.455], [0.015, 0.215], [0.31, 0.2],
  [0.295, -0.17], [0.015, -0.185], [0.02, -0.435], [0.42, -0.41], [0.4, -0.86], [-0.43, -0.83],
];
const H: Point[] = [
  [-0.46, 0.84], [-0.04, 0.86], [-0.03, 0.24], [0.06, 0.23], [0.05, 0.86], [0.47, 0.83],
  [0.46, -0.86], [0.05, -0.83], [0.055, -0.21], [-0.035, -0.2], [-0.03, -0.85], [-0.45, -0.84],
];

/** On its side the word needs a thinner H. */
const wideH: Point[] = H.map(([x, y]): Point => [Math.abs(x) < 0.1 ? x * 1.5 : x, Math.abs(y) < 0.3 ? y * 0.82 : y]);

/**
 * A C: an ellipse with a gap on the right, as one closed outline. The outer edge runs
 * counter-clockwise from `from` to `to` (radians), and the inner edge (the counter) comes back
 * the other way, pulled in by `pad` at each end so that the stroke has a width where it ends.
 */
function letterC(from: number, to: number, counter: { pad: number; x: number; rx: number; ry: number }): Point[] {
  const steps = 48;
  const outline: Point[] = [];
  for (let i = 0; i <= steps; i++) {
    const angle = from + ((to - from) * i) / steps;
    outline.push([Math.cos(angle) * 0.52, Math.sin(angle) * 0.88]);
  }
  for (let i = steps; i >= 0; i--) {
    const angle = from + counter.pad + ((to - from - counter.pad * 2) * i) / steps;
    outline.push([counter.x + Math.cos(angle) * counter.rx, Math.sin(angle) * counter.ry]);
  }
  return outline;
}
const C = letterC(0.5, Math.PI * 2 - 0.53, { pad: 0.05, x: 0.07, rx: 0.14, ry: 0.41 });
/** On its side the word needs wider counters. */
const wideC = letterC(0.6, Math.PI * 2 - 0.64, { pad: 0.02, x: 0.03, rx: 0.27, ry: 0.4 });

/** The O has no counter. It is where the light comes out, and where you go in. */
const O: Point[] = Array.from({ length: 64 }, (_, i): Point => {
  const angle = (i / 64) * Math.PI * 2;
  return [Math.cos(angle) * 0.74, Math.sin(angle) * 0.88];
});

/** Where the four letters stand, in world units, for one shape of window. */
export interface Layout {
  /** Half size of the area the letters live in. Everything that reads the letter field uses it. */
  extent: THREE.Vector2;
  /** The middle of the O: where the light comes out. */
  source: THREE.Vector2;
  /** For E, C, H, O in turn: centre x and y, then how much each outline is stretched along x and y. */
  place: [number, number, number, number][];
  /** Size in pixels of the distance field baked for this layout. */
  size: [number, number];
}

export const landscape: Layout = {
  extent: new THREE.Vector2(5.2, 3.25),
  source: new THREE.Vector2(1.74, 0.1),
  place: [
    [-1.66, 0.1, 0.97, 0.97],
    [-0.66, 0.1, 0.97, 0.97],
    [0.4, 0.1, 0.97, 0.97],
    [1.74, 0.1, 1.08, 1.08],
  ],
  size: [1600, 1000],
};

/** On a phone the word is a column, and the O is at the bottom, the way the thumb goes. */
export const portrait: Layout = {
  extent: new THREE.Vector2(2.6, 4.16),
  source: new THREE.Vector2(0.02, -1.34),
  place: [
    [-0.02, 1.36, 1.5, 0.47],
    [0, 0.5, 1.32, 0.47],
    [0, -0.36, 1.38, 0.47],
    [0.02, -1.34, 0.96, 0.58],
  ],
  size: [900, 1440],
};

/** The four letters as closed outlines in world units, where a layout puts them. */
export function outlines(layout: Layout): Point[][] {
  const tall = layout === portrait;
  return [E, tall ? wideC : C, tall ? wideH : H, O].map((outline, letter) => {
    const [x, y, scaleX, scaleY] = layout.place[letter];
    return outline.map(([a, b]): Point => [a * scaleX + x, b * scaleY + y]);
  });
}

/* ---------------------------------------------------------------------- baking */

/** Draws full-screen shaders into render targets. Throw it away when the baking is done. */
export class Baker {
  private mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  constructor(private renderer: THREE.WebGLRenderer) {
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  private drawOnce(target: THREE.WebGLRenderTarget, fragmentShader: string, uniforms: Record<string, THREE.IUniform> = {}) {
    const material = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: vertex, fragmentShader, uniforms, depthTest: false });
    this.mesh.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.camera);
    this.renderer.setRenderTarget(null);
    material.dispose();
  }

  /** The tileable noise the paper and its rough edges are made from. See noiseBake for the channels. */
  noise() {
    const target = new THREE.WebGLRenderTarget(512, 512, {
      type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, generateMipmaps: true,
      wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
      minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
    });
    this.drawOnce(target, noiseBake);
    return target;
  }

  /** The exact distance to each of the four letters, one per channel. */
  letters(layout: Layout) {
    // The outlines go to the shader as a list of segments, a and b in the four channels of one texel.
    const segments: number[] = [];
    const ranges: THREE.Vector2[] = [];
    for (const outline of outlines(layout)) {
      ranges.push(new THREE.Vector2(segments.length / 4, outline.length));
      outline.forEach((a, i) => {
        const b = outline[(i + 1) % outline.length];
        segments.push(a[0], a[1], b[0], b[1]);
      });
    }
    const segmentTexture = new THREE.DataTexture(new Float32Array(segments), segments.length / 4, 1, THREE.RGBAFormat, THREE.FloatType);
    segmentTexture.needsUpdate = true;
    const target = new THREE.WebGLRenderTarget(layout.size[0], layout.size[1], {
      type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    });
    this.drawOnce(target, letterFieldBake, { uSegments: { value: segmentTexture }, uRanges: { value: ranges }, uExtent: { value: layout.extent } });
    segmentTexture.dispose();
    return target;
  }

  /** Five records of SHEETS_PER_RECORD sheets each, cut once and kept as layers of one texture. */
  records(size: number, noise: THREE.Texture) {
    const target = new THREE.WebGLArrayRenderTarget(size, size, 5 * SHEETS_PER_RECORD, {
      type: THREE.HalfFloatType, format: THREE.RedFormat, depthBuffer: false,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    });
    const uniforms = { uKind: { value: 0 }, uSheet: { value: 0 }, uNoise: { value: noise }, uTime: { value: 0 } };
    const material = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: vertex, fragmentShader: cutter, uniforms, depthTest: false });
    this.mesh.material = material;
    for (let kind = 0; kind < 5; kind++)
      for (let sheet = 0; sheet < SHEETS_PER_RECORD; sheet++) {
        uniforms.uKind.value = kind;
        uniforms.uSheet.value = sheet;
        material.uniformsNeedUpdate = true;
        this.renderer.setRenderTarget(target, kind * SHEETS_PER_RECORD + sheet);
        this.renderer.render(this.scene, this.camera);
      }
    this.renderer.setRenderTarget(null);
    material.dispose();
    return target;
  }

  dispose() { this.mesh.geometry.dispose(); }
}

/* ------------------------------------------------------------------------ type */

/** Distance fields are computed on another thread where there is one to be had. */
let fieldWorker: Worker | null | undefined;
async function measure(coverage: Uint8Array<ArrayBuffer>, width: number, height: number): Promise<Float32Array> {
  try {
    fieldWorker ??= new Worker(new URL('./field.worker.ts', import.meta.url), { type: 'module' });
    const { port1, port2 } = new MessageChannel();
    return await new Promise<Float32Array>((done, fail) => {
      fieldWorker!.addEventListener('error', fail, { once: true });
      port1.onmessage = (e) => done(e.data);
      fieldWorker!.postMessage({ coverage, width, height, to: port2 }, [port2]);
    });
  } catch {
    return field(coverage, width, height);
  }
}

/**
 * Lines of type as a distance field, so that they can be cut out of paper. The text is set on a
 * canvas, measured, and converted to half-float distances (in widths of the picture, positive
 * inside the letters) that the shaders sample like any other texture.
 *
 * The type is scaled so that the widest line fills 90% of the texture's width. `tracking` is the
 * letter spacing in em.
 */
export async function textField(lines: string[], font: string, weight: number, align: 'center' | 'left' = 'center', tracking = -0.02) {
  const width = 1024;

  // Measure at a known size, then scale so that the widest line fits.
  const probe = document.createElement('canvas').getContext('2d')!;
  const probeSize = 200;
  probe.font = `${weight} ${probeSize}px ${font}`;
  probe.letterSpacing = `${tracking * probeSize}px`;
  const widest = Math.max(...lines.map((line) => probe.measureText(line).width));
  const fontSize = (probeSize * (width * 0.9)) / widest;
  const lineHeight = fontSize * 0.92;
  const height = Math.ceil(lineHeight * lines.length + fontSize * 0.32);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.font = `${weight} ${fontSize}px ${font}`;
  context.letterSpacing = `${tracking * fontSize}px`;
  context.textAlign = align;
  context.textBaseline = 'alphabetic';
  context.fillStyle = '#fff';
  lines.forEach((line, i) => context.fillText(line, align === 'left' ? width * 0.05 : width / 2, fontSize * 0.92 + i * lineHeight));

  // Only the alpha channel matters: how much of each pixel the letters cover.
  const pixels = context.getImageData(0, 0, width, height).data;
  const coverage = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) coverage[i] = pixels[i * 4 + 3];

  const distance = await measure(coverage, width, height);
  // Canvas rows run downward and texture rows upward, so the rows are flipped.
  const halfFloats = new Uint16Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) halfFloats[(height - 1 - y) * width + x] = THREE.DataUtils.toHalfFloat(distance[y * width + x]);
  const texture = new THREE.DataTexture(halfFloats, width, height, THREE.RedFormat, THREE.HalfFloatType);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return { texture, aspect: width / height };
}
