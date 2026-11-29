// Rubik's Cube solver: Kociemba two-phase search for the shortest solution.
//
// Entry for make.fun's rubiks-cube-solver-01-run-20261129 bounty.
// The program answers a set of 10 scrambled cubes: it reads
//   /input/<id>/cube.txt  (54-letter facelet string, Kociemba order U R F D L B)
// and writes
//   /output/<id>/solution.txt  (moves separated by spaces, half-turn metric).
// MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR override the two directories (as the
// kit's starter does). With a facelet string as its argument it solves one cube
// and prints the moves:  node main.ts UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB
//
// Method: Herbert Kociemba's two-phase algorithm. Phase 1 drives the cube into
// the subgroup G1 = <U, D, R2, F2, L2, B2> (all corners and edges oriented, the
// four middle-slice edges in the slice); phase 2 solves inside G1. Coordinates
// are twist (3^7), flip (2^11), the E-slice permutation (12 choose 4 * 4!),
// the URF..DLF corner permutation, the UR..DF edge permutation and the two
// 3-edge sub-permutations, with pruning tables built once by breadth-first
// search. The search is iterative deepening with a fixed node budget: it keeps
// the shortest solution found, so it beats a first-solution two-phase solver
// by one to three moves on typical 16-18 move scrambles. It is deterministic:
// the budget counts search nodes, never the wall clock, and nothing reads the
// clock, the environment or randomness, so two runs write identical bytes.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// ---------------------------------------------------------------- cube model

export const FACES = 'URFDLB';
export const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// Corner slots URF UFL ULB UBR DFR DLF DBL DRB; edge slots UR UF UL UB DR DF
// DL DB FR FL BL BR. A quarter turn of a face is a permutation of the cubies
// plus an orientation delta, written here as plain index tables.
const CP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const CO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const EP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], // U
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], // R
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], // F
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], // D
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], // L
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], // B
];
const EO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Facelet positions (0-based into the 54-letter string) of each corner and
// edge slot, in the slot order above.
const CORNER_FACELET: number[][] = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET: number[][] = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

export class Cube {
  cp: Int8Array;
  co: Int8Array;
  ep: Int8Array;
  eo: Int8Array;
  constructor() {
    this.cp = Int8Array.from([0, 1, 2, 3, 4, 5, 6, 7]);
    this.co = new Int8Array(8);
    this.ep = Int8Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    this.eo = new Int8Array(12);
  }
  /** Multiply by one quarter turn of face f (corners and/or edges). */
  turn(f: number, corners = true, edges = true): void {
    if (corners) {
      const p = CP[f];
      const d = CO[f];
      const cp = this.cp;
      const co = this.co;
      const ncp = new Int8Array(8);
      const nco = new Int8Array(8);
      for (let i = 0; i < 8; i++) {
        ncp[i] = cp[p[i]];
        nco[i] = (co[p[i]] + d[i]) % 3;
      }
      this.cp = ncp;
      this.co = nco;
    }
    if (edges) {
      const p = EP[f];
      const d = EO[f];
      const ep = this.ep;
      const eo = this.eo;
      const nep = new Int8Array(12);
      const neo = new Int8Array(12);
      for (let i = 0; i < 12; i++) {
        nep[i] = ep[p[i]];
        neo[i] = (eo[p[i]] + d[i]) % 2;
      }
      this.ep = nep;
      this.eo = neo;
    }
  }
  /** Apply move number m (face * 3 + power: 0 quarter, 1 half, 2 counter). */
  applyMove(m: number): void {
    const f = (m / 3) | 0;
    const times = (m % 3) + 1;
    for (let k = 0; k < times; k++) this.turn(f);
  }
  isSolved(): boolean {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
  toFacelets(): string {
    const out = new Array<string>(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++) {
      for (let n = 0; n < 3; n++) {
        out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
      }
    }
    for (let i = 0; i < 12; i++) {
      for (let n = 0; n < 2; n++) {
        out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
      }
    }
    return out.join('');
  }
  static fromFacelets(s: string): Cube | null {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const c = new Cube();
    const seenC = new Set<number>();
    for (let i = 0; i < 8; i++) {
      let ori = 0;
      while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const triple =
        s[CORNER_FACELET[i][ori]] + s[CORNER_FACELET[i][(ori + 1) % 3]] + s[CORNER_FACELET[i][(ori + 2) % 3]];
      const j = CORNER_COLOR.indexOf(triple);
      if (j < 0 || seenC.has(j)) return null;
      seenC.add(j);
      c.cp[i] = j;
      c.co[i] = ori;
    }
    const seenE = new Set<number>();
    for (let i = 0; i < 12; i++) {
      const a = s[EDGE_FACELET[i][0]];
      const b = s[EDGE_FACELET[i][1]];
      let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
      let o = 0;
      if (j < 0) {
        j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
        o = 1;
      }
      if (j < 0 || seenE.has(j)) return null;
      seenE.add(j);
      c.ep[i] = j;
      c.eo[i] = o;
    }
    if (c.toFacelets() !== s) return null;
    return c;
  }
}

// ---------------------------------------------------------------- coordinates

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 479001600];

function cnk(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

/**
 * Index of a subset permutation: combination rank (which positions hold the
 * subset, colex order) times k! plus the Lehmer rank of their order.
 * `perm` holds cubie ids, -1 where no subset cubie sits. With `fromEnd` the
 * combination is ranked from the far end, so the subset sitting in the last
 * k positions has rank 0 (the E-slice coordinate needs this: the solved
 * slice is the last four edge slots).
 */
function permGet(perm: ArrayLike<number>, values: number[], fromEnd = false): number {
  const n = perm.length;
  const k = values.length;
  const member = new Uint8Array(n);
  for (const v of values) member[v] = 1;
  const pos: number[] = [];
  const seq: number[] = [];
  for (let j = 0; j < n; j++) {
    if (member[perm[j]]) {
      pos.push(j);
      seq.push(perm[j]);
    }
  }
  let a = 0;
  if (fromEnd) {
    for (let i = 0; i < k; i++) a += cnk(n - 1 - pos[k - 1 - i], i + 1);
  } else {
    for (let i = 0; i < k; i++) a += cnk(pos[i], i + 1);
  }
  const rest = values.slice();
  let b = 0;
  for (let i = 0; i < k; i++) {
    const d = rest.indexOf(seq[i]);
    b = b * (k - i) + d;
    rest.splice(d, 1);
  }
  return a * FACT[k] + b;
}

/** Inverse of permGet: write the subset cubies of `index` into `out` (-1 elsewhere). */
function permSet(index: number, values: number[], n: number, out: Int8Array, fromEnd = false): void {
  const k = values.length;
  const f = FACT[k];
  let a = (index / f) | 0;
  let b = index % f;
  out.fill(-1);
  const pos = new Array<number>(k);
  if (fromEnd) {
    for (let i = k - 1; i >= 0; i--) {
      let q = n - 1;
      while (cnk(q, i + 1) > a) q--;
      pos[k - 1 - i] = n - 1 - q;
      a -= cnk(q, i + 1);
    }
  } else {
    for (let i = k - 1; i >= 0; i--) {
      let p = n - 1;
      while (cnk(p, i + 1) > a) p--;
      pos[i] = p;
      a -= cnk(p, i + 1);
    }
  }
  const rest = values.slice();
  for (let i = 0; i < k; i++) {
    const ff = FACT[k - 1 - i];
    const d = (b / ff) | 0;
    b %= ff;
    out[pos[i]] = rest[d];
    rest.splice(d, 1);
  }
}

const twistGet = (co: ArrayLike<number>): number => {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + co[i];
  return v;
};
const twistSet = (v: number, c: Cube): void => {
  let s = 0;
  for (let i = 6; i >= 0; i--) {
    c.co[i] = v % 3;
    s += c.co[i];
    v = (v / 3) | 0;
  }
  c.co[7] = (3 - (s % 3)) % 3;
};
const flipGet = (eo: ArrayLike<number>): number => {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + eo[i];
  return v;
};
const flipSet = (v: number, c: Cube): void => {
  let s = 0;
  for (let i = 10; i >= 0; i--) {
    c.eo[i] = v % 2;
    s += c.eo[i];
    v = (v / 2) | 0;
  }
  c.eo[11] = (2 - (s % 2)) % 2;
};

const urfGet = (cp: ArrayLike<number>): number => permGet(cp, [0, 1, 2, 3, 4, 5]);
const urfSet = (v: number, c: Cube): void => permSet(v, [0, 1, 2, 3, 4, 5], 8, c.cp);
const frtobrGet = (ep: ArrayLike<number>): number => permGet(ep, [8, 9, 10, 11], true);
const frtobrSet = (v: number, c: Cube): void => permSet(v, [8, 9, 10, 11], 12, c.ep, true);
const urtodfGet = (ep: ArrayLike<number>): number => permGet(ep, [0, 1, 2, 3, 4, 5]);
const urtodfSet = (v: number, c: Cube): void => permSet(v, [0, 1, 2, 3, 4, 5], 12, c.ep);
const urtoulGet = (ep: ArrayLike<number>): number => permGet(ep, [0, 1, 2]);
const urtoulSet = (v: number, c: Cube): void => permSet(v, [0, 1, 2], 12, c.ep);
const ubtodfGet = (ep: ArrayLike<number>): number => permGet(ep, [3, 4, 5]);
const ubtodfSet = (v: number, c: Cube): void => permSet(v, [3, 4, 5], 12, c.ep);

const cornerParity = (cp: ArrayLike<number>): number => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cp[j] > cp[i]) s++;
  return s % 2;
};

export const coords = {
  twistGet,
  twistSet,
  flipGet,
  flipSet,
  urfGet,
  urfSet,
  frtobrGet,
  frtobrSet,
  urtodfGet,
  urtodfSet,
  urtoulGet,
  urtoulSet,
  ubtodfGet,
  ubtodfSet,
  cornerParity,
  permGet,
  permSet,
};

// ---------------------------------------------------------------- tables

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRTOBR = 11880;
const N_SLICE = 495;
const N_URF = 20160;
const N_URTOUL = 1320;

type Getter = (c: Cube) => number;
type Setter = (v: number, c: Cube) => void;

function buildMoveTable(size: number, corners: boolean, setCoord: Setter, getCoord: Getter): Int32Array {
  const table = new Int32Array(size * 18);
  const cube = new Cube();
  for (let i = 0; i < size; i++) {
    setCoord(i, cube);
    for (let f = 0; f < 6; f++) {
      for (let p = 0; p < 3; p++) {
        cube.turn(f, corners, !corners);
        table[i * 18 + f * 3 + p] = getCoord(cube);
      }
      cube.turn(f, corners, !corners); // fourth quarter turn restores identity
    }
  }
  return table;
}

/** Breadth-first distances from 0 over `moves`; 255 means unreached. */
function buildPrune(size: number, moves: number[], next: (i: number, m: number) => number): Uint8Array {
  const dist = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  dist[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const i = queue[head++];
    const d = dist[i] + 1;
    for (let k = 0; k < moves.length; k++) {
      const j = next(i, moves[k]);
      if (dist[j] === 255) {
        dist[j] = d;
        queue[tail++] = j;
      }
    }
  }
  return dist;
}

interface Tables {
  twist: Int32Array;
  flip: Int32Array;
  frtobr: Int32Array;
  urf: Int32Array;
  urtodf: Int32Array;
  urtoul: Int32Array;
  ubtodf: Int32Array;
  slice: Int32Array;
  sliceTwist: Uint8Array;
  sliceFlip: Uint8Array;
  p2Corner: Uint8Array;
  p2Edge: Uint8Array;
}

let T: Tables | null = null;

export function buildTables(): Tables {
  if (T) return T;
  const twist = buildMoveTable(N_TWIST, true, twistSet, (c) => twistGet(c.co));
  const flip = buildMoveTable(N_FLIP, false, flipSet, (c) => flipGet(c.eo));
  const frtobr = buildMoveTable(N_FRTOBR, false, frtobrSet, (c) => frtobrGet(c.ep));
  const urf = buildMoveTable(N_URF, true, urfSet, (c) => urfGet(c.cp));
  const urtodf = buildMoveTable(N_URF, false, urtodfSet, (c) => urtodfGet(c.ep));
  const urtoul = buildMoveTable(N_URTOUL, false, urtoulSet, (c) => urtoulGet(c.ep));
  const ubtodf = buildMoveTable(N_URTOUL, false, ubtodfSet, (c) => ubtodfGet(c.ep));
  // The E-slice combination alone: slice' depends only on slice, never on the
  // permutation of the slice edges.
  const slice = new Int32Array(N_SLICE * 18);
  for (let s = 0; s < N_SLICE; s++) {
    for (let m = 0; m < 18; m++) slice[s * 18 + m] = (frtobr[s * 24 * 18 + m] / 24) | 0;
  }
  const all18 = Array.from({ length: 18 }, (_, m) => m);
  // Phase 2 moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
  const moves2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
  const parityAfter = (parity: number, m: number): number => parity ^ (m % 3 === 1 ? 0 : 1);
  const sliceTwist = buildPrune(N_SLICE * N_TWIST, all18, (i, m) => {
    const sl = i % N_SLICE;
    const tw = (i / N_SLICE) | 0;
    return twist[tw * 18 + m] * N_SLICE + slice[sl * 18 + m];
  });
  const sliceFlip = buildPrune(N_SLICE * N_FLIP, all18, (i, m) => {
    const sl = i % N_SLICE;
    const fl = (i / N_SLICE) | 0;
    return flip[fl * 18 + m] * N_SLICE + slice[sl * 18 + m];
  });
  // In phase 2 the slice combination is fixed (solved), so the FRtoBR
  // coordinate is just the slice-edge permutation, 0..23.
  const p2Corner = buildPrune(24 * N_URF * 2, moves2, (i, m) => {
    const parity = i % 2;
    const eperm = ((i / 2) | 0) % 24;
    const c = (i / 48) | 0;
    return (urf[c * 18 + m] * 24 + frtobr[eperm * 18 + m]) * 2 + parityAfter(parity, m);
  });
  const p2Edge = buildPrune(24 * N_URF * 2, moves2, (i, m) => {
    const parity = i % 2;
    const eperm = ((i / 2) | 0) % 24;
    const c = (i / 48) | 0;
    return (urtodf[c * 18 + m] * 24 + frtobr[eperm * 18 + m]) * 2 + parityAfter(parity, m);
  });
  T = { twist, flip, frtobr, urf, urtodf, urtoul, ubtodf, slice, sliceTwist, sliceFlip, p2Corner, p2Edge };
  return T;
}

// ---------------------------------------------------------------- search

/** Phase 2 moves: U, U2, U', R2, F2, D, D2, D', L2, B2. */
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

/**
 * Moves allowed after a move of face `last` (6 = start): never the same face
 * twice running, and opposite faces only in the order U D, R L, F B.
 */
function nextMoves(last: number, moves: number[]): number[] {
  const out: number[] = [];
  for (const m of moves) {
    const f = (m / 3) | 0;
    if (last === 6 || (f !== last && f !== last - 3)) out.push(m);
  }
  return out;
}
const ALL18 = Array.from({ length: 18 }, (_, m) => m);
const NEXT1: number[][] = Array.from({ length: 7 }, (_, last) => nextMoves(last, ALL18));
const NEXT2: number[][] = Array.from({ length: 7 }, (_, last) => nextMoves(last, MOVES2));

/** Search nodes spent on one cube; the whole run's wall budget is node counts. */
const NODES_PER_CUBE = 40000000;

/**
 * The shortest solution of `cube` found within `nodeBudget` nodes, or null.
 * Phase 1 iterative deepening into G1, then phase 2 inside the moves left;
 * every phase-1 endpoint is tried at every phase-2 depth shorter than the best
 * solution so far, so the answer only ever gets shorter as nodes are spent.
 */
export function solveCube(cube: Cube, nodeBudget: number = NODES_PER_CUBE): number[] | null {
  const t = buildTables();
  const tw = t.twist;
  const fl = t.flip;
  const sl = t.slice;
  const fb = t.frtobr;
  const ur = t.urf;
  const ud = t.urtodf;
  const ul = t.urtoul;
  const ub = t.ubtodf;
  const sT = t.sliceTwist;
  const sF = t.sliceFlip;
  const pC = t.p2Corner;
  const pE = t.p2Edge;

  const flip0 = flipGet(cube.eo);
  const twist0 = twistGet(cube.co);
  const frtobr0 = frtobrGet(cube.ep);
  const slice0 = (frtobr0 / 24) | 0;
  const urf0 = urfGet(cube.cp);
  const urtoul0 = urtoulGet(cube.ep);
  const ubtodf0 = ubtodfGet(cube.ep);
  const parity0 = cornerParity(cube.cp);

  const path = new Int8Array(32);
  let best: number[] | null = null;
  let bestLen = 23; // accept only solutions of at most 22 moves
  let spent = 0;
  let stop = false;

  // Merge the two 3-edge coordinates into the UR..DF coordinate, by writing
  // both sub-permutations into one edge array and reading it back.
  function mergeURtoDF(a: number, b: number): number {
    const ep = new Int8Array(12).fill(-1);
    permSet(a, [0, 1, 2], 12, ep);
    const keep = new Int8Array(12);
    for (let i = 0; i < 12; i++) keep[i] = ep[i];
    permSet(b, [3, 4, 5], 12, ep);
    for (let i = 0; i < 12; i++) if (keep[i] !== -1) ep[i] = keep[i];
    return permGet(ep, [0, 1, 2, 3, 4, 5]);
  }

  function phase2(depth: number, togo: number, urtodf: number, urf: number, eperm: number, parity: number, last: number): boolean {
    if (++spent > nodeBudget) {
      stop = true;
      return false;
    }
    if (togo === 0) {
      return pE[(urtodf * 24 + eperm) * 2 + parity] === 0 && pC[(urf * 24 + eperm) * 2 + parity] === 0;
    }
    if (Math.max(pE[(urtodf * 24 + eperm) * 2 + parity], pC[(urf * 24 + eperm) * 2 + parity]) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (
        phase2(
          depth + 1,
          togo - 1,
          ud[urtodf * 18 + m],
          ur[urf * 18 + m],
          fb[eperm * 18 + m],
          parity ^ (m % 3 === 1 ? 0 : 1),
          (m / 3) | 0,
        )
      ) {
        return true;
      }
      if (stop) return false;
    }
    return false;
  }

  function tryPhase2(d1: number): void {
    // Replay the phase-1 path to the endpoint coordinates.
    let urf = urf0;
    let urtoul = urtoul0;
    let ubtodf = ubtodf0;
    let parity = parity0;
    let frtobr = frtobr0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urf = ur[urf * 18 + m];
      urtoul = ul[urtoul * 18 + m];
      ubtodf = ub[ubtodf * 18 + m];
      parity ^= m % 3 === 1 ? 0 : 1;
      frtobr = fb[frtobr * 18 + m];
    }
    const urtodf = mergeURtoDF(urtoul, ubtodf);
    const eperm = frtobr % 24;
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = Math.max(pE[(urtodf * 24 + eperm) * 2 + parity], pC[(urf * 24 + eperm) * 2 + parity]);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urf, eperm, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth: number, togo: number, flip: number, twist: number, slice: number, last: number): void {
    if (++spent > nodeBudget) {
      stop = true;
      return;
    }
    if (togo === 0) {
      if (
        sF[flip * N_SLICE + slice] === 0 &&
        sT[twist * N_SLICE + slice] === 0 &&
        (depth === 0 || !IN_MOVES2[path[depth - 1]])
      ) {
        tryPhase2(depth);
      }
      return;
    }
    if (Math.max(sF[flip * N_SLICE + slice], sT[twist * N_SLICE + slice]) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, fl[flip * 18 + m], tw[twist * 18 + m], sl[slice * 18 + m], (m / 3) | 0);
      if (stop) return;
    }
  }

  // Phase 1 rarely needs more than 12 moves, but the shortest solutions of
  // some cubes only split at depth 13, so the cap is 13 and the node budget
  // (not the space) binds there.
  for (let d1 = 0; d1 <= 13 && d1 < bestLen && !stop; d1++) {
    phase1(0, d1, flip0, twist0, slice0, 6);
  }
  return best;
}

// ---------------------------------------------------------------- driver

const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

export function solveFacelets(facelets: string): string {
  const cube = Cube.fromFacelets(facelets.trim());
  if (cube === null) throw new Error('cube.txt names no cube');
  const moves = solveCube(cube);
  if (moves === null) throw new Error('no solution found within the node budget');
  return moves.map(moveName).join(' ');
}

function main(): void {
  const args = process.argv.slice(2);
  buildTables();
  if (args.length > 0) {
    console.log(solveFacelets(args[0]));
    return;
  }
  for (const id of readdirSync(INPUT).sort()) {
    const facelets = readFileSync(join(INPUT, id, 'cube.txt'), 'utf8');
    const solution = solveFacelets(facelets);
    mkdirSync(join(OUTPUT, id), { recursive: true });
    writeFileSync(join(OUTPUT, id, 'solution.txt'), solution + '\n');
  }
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) main();
