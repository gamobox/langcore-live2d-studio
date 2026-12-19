/**
 * Curved Tail Spine Deformation (Arc-Length Preserving Frenet-Frame Skinning)
 *
 * Replaces single-axis straight projection for curved/J-hooked tails (e.g. cat tails, fox tails,
 * dragon tails). A rig declares an optional `tailSpine` polyline in `rig.json` from root (s=0)
 * to tip (s=1). At load time:
 *   1. Control points are smoothed via centripetal Catmull-Rom interpolation and resampled into
 *      uniform arc-length segments.
 *   2. Every mesh vertex is bound once to its closest rest spine parameter `s ∈ [0, 1]`, signed
 *      normal offset `d`, and endpoint tangential overshoot `tOver`.
 *
 * Per frame (once per rig, zero-GC):
 *   The 3-stage coupled pendulum outputs (`base`, `mid`, `tip`) plus an optional traveling S-wave
 *   define a smooth cumulative bend angle Δθ(s) along arc length `s`. Each rest spine chord is
 *   rotated by its midpoint bend angle and integrated from the root, guaranteeing:
 *   - 0.00px exact identity at rest (Δθ ≡ 0),
 *   - Constant arc length and cross-sectional thickness around tight J-hook curves,
 *   - Natural cascading base → mid → tip whip lag with zero polygon fold-over.
 */

export interface RigTailSpineConfig {
  /** Ordered centerline control points from root (s=0) to tip (s=1) in canvas pixels. */
  readonly points: readonly (readonly [number, number])[];
  /** Optional bend amplitude multiplier (default 1.0, clamped to [0.1, 2.5]). */
  readonly swayScale: number;
}

export interface CurvedTailSpine {
  readonly segments: number;
  readonly totalLength: number;
  readonly rotSign: number;
  readonly swayScale: number;
  // Rest-pose spine samples (length = segments + 1)
  readonly restX: Float32Array;
  readonly restY: Float32Array;
  readonly restTx: Float32Array;
  readonly restTy: Float32Array;
  // Exact rest chord vectors between sample k and k+1 (length = segments)
  readonly restSegDx: Float32Array;
  readonly restSegDy: Float32Array;
  // Preallocated per-frame deformed spine buffers (length = segments + 1)
  readonly defX: Float32Array;
  readonly defY: Float32Array;
  readonly defTx: Float32Array;
  readonly defTy: Float32Array;
  readonly defNx: Float32Array;
  readonly defNy: Float32Array;
  readonly defAngle: Float32Array;
}

const DEFAULT_SPINE_SEGMENTS = 48;

function evalCentripetalCatmullRom(
  p0x: number,
  p0y: number,
  p1x: number,
  p1y: number,
  p2x: number,
  p2y: number,
  p3x: number,
  p3y: number,
  u: number
): [number, number] {
  const d01 = Math.sqrt(Math.max(1e-4, Math.hypot(p1x - p0x, p1y - p0y)));
  const d12 = Math.sqrt(Math.max(1e-4, Math.hypot(p2x - p1x, p2y - p1y)));
  const d23 = Math.sqrt(Math.max(1e-4, Math.hypot(p3x - p2x, p3y - p2y)));

  const t0 = 0;
  const t1 = t0 + d01;
  const t2 = t1 + d12;
  const t3 = t2 + d23;
  const t = t1 + u * (t2 - t1);

  const inv10 = 1 / (t1 - t0);
  const inv21 = 1 / (t2 - t1);
  const inv32 = 1 / (t3 - t2);
  const inv20 = 1 / (t2 - t0);
  const inv31 = 1 / (t3 - t1);

  const a1x = ((t1 - t) * p0x + (t - t0) * p1x) * inv10;
  const a1y = ((t1 - t) * p0y + (t - t0) * p1y) * inv10;
  const a2x = ((t2 - t) * p1x + (t - t1) * p2x) * inv21;
  const a2y = ((t2 - t) * p1y + (t - t1) * p2y) * inv21;
  const a3x = ((t3 - t) * p2x + (t - t2) * p3x) * inv32;
  const a3y = ((t3 - t) * p2y + (t - t2) * p3y) * inv32;

  const b1x = ((t2 - t) * a1x + (t - t0) * a2x) * inv20;
  const b1y = ((t2 - t) * a1y + (t - t0) * a2y) * inv20;
  const b2x = ((t3 - t) * a2x + (t - t1) * a3x) * inv31;
  const b2y = ((t3 - t) * a2y + (t - t1) * a3y) * inv31;

  const cx = ((t2 - t) * b1x + (t - t1) * b2x) * inv21;
  const cy = ((t2 - t) * b1y + (t - t1) * b2y) * inv21;
  return [cx, cy];
}

/**
 * Resamples an authored tail centerline polyline into a smooth, uniform-arc-length spline
 * with preallocated per-frame deformation buffers.
 */
export function buildCurvedTailSpine(
  config: RigTailSpineConfig,
  segments = DEFAULT_SPINE_SEGMENTS
): CurvedTailSpine {
  const pts = config.points;
  const n = pts.length;
  if (n < 2) {
    throw new Error('Curved tailSpine requires at least 2 control points');
  }
  const K = Math.max(4, Math.round(segments));

  // Build dense oversampled Catmull-Rom polyline for accurate arc-length parameterization
  const denseX: number[] = [];
  const denseY: number[] = [];
  if (n === 2) {
    const steps = 64;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      denseX.push(pts[0][0] + (pts[1][0] - pts[0][0]) * t);
      denseY.push(pts[0][1] + (pts[1][1] - pts[0][1]) * t);
    }
  } else {
    const samplesPerSeg = 20;
    const extX = new Float64Array(n + 2);
    const extY = new Float64Array(n + 2);
    extX[0] = 2 * pts[0][0] - pts[1][0];
    extY[0] = 2 * pts[0][1] - pts[1][1];
    for (let i = 0; i < n; i++) {
      extX[i + 1] = pts[i][0];
      extY[i + 1] = pts[i][1];
    }
    extX[n + 1] = 2 * pts[n - 1][0] - pts[n - 2][0];
    extY[n + 1] = 2 * pts[n - 1][1] - pts[n - 2][1];

    for (let i = 1; i <= n - 1; i++) {
      const end = i === n - 1 ? samplesPerSeg : samplesPerSeg - 1;
      for (let s = 0; s <= end; s++) {
        const [cx, cy] = evalCentripetalCatmullRom(
          extX[i - 1],
          extY[i - 1],
          extX[i],
          extY[i],
          extX[i + 1],
          extY[i + 1],
          extX[i + 2],
          extY[i + 2],
          s / samplesPerSeg
        );
        denseX.push(cx);
        denseY.push(cy);
      }
    }
  }

  const m = denseX.length;
  const cumLen = new Float64Array(m);
  for (let i = 1; i < m; i++) {
    cumLen[i] = cumLen[i - 1] + Math.hypot(denseX[i] - denseX[i - 1], denseY[i] - denseY[i - 1]);
  }
  const totalLength = Math.max(1e-3, cumLen[m - 1]);

  const restX = new Float32Array(K + 1);
  const restY = new Float32Array(K + 1);
  let cursor = 0;
  for (let k = 0; k <= K; k++) {
    const target = (k / K) * totalLength;
    while (cursor < m - 2 && cumLen[cursor + 1] < target) {
      cursor++;
    }
    const seg = cumLen[cursor + 1] - cumLen[cursor];
    const u = seg > 1e-6 ? Math.max(0, Math.min(1, (target - cumLen[cursor]) / seg)) : 0;
    restX[k] = denseX[cursor] + (denseX[cursor + 1] - denseX[cursor]) * u;
    restY[k] = denseY[cursor] + (denseY[cursor + 1] - denseY[cursor]) * u;
  }

  const restTx = new Float32Array(K + 1);
  const restTy = new Float32Array(K + 1);
  for (let k = 0; k <= K; k++) {
    const i0 = Math.max(0, k - 1);
    const i1 = Math.min(K, k + 1);
    const dx = restX[i1] - restX[i0];
    const dy = restY[i1] - restY[i0];
    const len = Math.hypot(dx, dy);
    if (len > 1e-6) {
      restTx[k] = dx / len;
      restTy[k] = dy / len;
    } else {
      restTx[k] = 0;
      restTy[k] = 1;
    }
  }

  const restSegDx = new Float32Array(K);
  const restSegDy = new Float32Array(K);
  for (let k = 0; k < K; k++) {
    restSegDx[k] = restX[k + 1] - restX[k];
    restSegDy[k] = restY[k + 1] - restY[k];
  }

  // Overall vertical polarity: hanging tail (+Y) rotates negative rad to swing +X;
  // upward tail (-Y) rotates positive rad to swing +X.
  const dyOverall = restY[K] - restY[0];
  const rotSign = dyOverall >= 0 ? -1 : 1;

  const defX = new Float32Array(restX);
  const defY = new Float32Array(restY);
  const defTx = new Float32Array(restTx);
  const defTy = new Float32Array(restTy);
  const defNx = new Float32Array(K + 1);
  const defNy = new Float32Array(K + 1);
  for (let k = 0; k <= K; k++) {
    defNx[k] = restTy[k];
    defNy[k] = -restTx[k];
  }

  return {
    segments: K,
    totalLength,
    rotSign,
    swayScale: config.swayScale,
    restX,
    restY,
    restTx,
    restTy,
    restSegDx,
    restSegDy,
    defX,
    defY,
    defTx,
    defTy,
    defNx,
    defNy,
    defAngle: new Float32Array(K + 1),
  };
}

/**
 * Binds every rest-pose mesh vertex `(x, y)` to its closest point on the curved rest spine.
 * Returns a packed `Float32Array(vertCount * 3)` with `[s, d, tOver]` per vertex:
 *   - `s ∈ [0, 1]`: normalized arc length along the spine,
 *   - `d`: signed lateral offset along the rest normal `N0(s) = (T0y, -T0x)`,
 *   - `tOver`: tangential overshoot along `T0(s)` (non-zero at root/tip caps).
 */
export function bindMeshToCurvedTailSpine(
  spine: CurvedTailSpine,
  basePositions: Float32Array
): Float32Array {
  const K = spine.segments;
  const rx = spine.restX;
  const ry = spine.restY;
  const rdx = spine.restSegDx;
  const rdy = spine.restSegDy;
  const rtx = spine.restTx;
  const rty = spine.restTy;
  const vertCount = basePositions.length >>> 1;
  const bind = new Float32Array(vertCount * 3);

  for (let vi = 0; vi < vertCount; vi++) {
    const vx = basePositions[vi * 2];
    const vy = basePositions[vi * 2 + 1];

    let bestD2 = Infinity;
    let bestK = 0;
    let bestU = 0;
    for (let k = 0; k < K; k++) {
      const sx = rdx[k];
      const sy = rdy[k];
      const len2 = sx * sx + sy * sy;
      let u = 0;
      if (len2 > 1e-8) {
        u = ((vx - rx[k]) * sx + (vy - ry[k]) * sy) / len2;
        if (u < 0) u = 0;
        else if (u > 1) u = 1;
      }
      const px = rx[k] + u * sx;
      const py = ry[k] + u * sy;
      const dx = vx - px;
      const dy = vy - py;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestK = k;
        bestU = u;
      }
    }

    const s = (bestK + bestU) / K;
    const cx = rx[bestK] + bestU * rdx[bestK];
    const cy = ry[bestK] + bestU * rdy[bestK];
    let tx = rtx[bestK] + (rtx[bestK + 1] - rtx[bestK]) * bestU;
    let ty = rty[bestK] + (rty[bestK + 1] - rty[bestK]) * bestU;
    const tLen = Math.hypot(tx, ty);
    if (tLen > 1e-6) {
      tx /= tLen;
      ty /= tLen;
    } else {
      tx = rtx[bestK];
      ty = rty[bestK];
    }
    const nx = ty;
    const ny = -tx;

    const delX = vx - cx;
    const delY = vy - cy;
    bind[vi * 3] = s;
    bind[vi * 3 + 1] = delX * nx + delY * ny;
    bind[vi * 3 + 2] = delX * tx + delY * ty;
  }

  return bind;
}

/**
 * Updates the curved spine's deformed polyline and tangent/normal frames in-place (zero-GC).
 *
 * Uses cubic Bernstein angle blending `[0, θ_base, θ_mid, θ_tip]` driven by the 3-stage
 * coupled pendulum chain plus a subtle traveling cat-tail S-wave when active.
 */
export function updateCurvedTailSpineFrame(
  spine: CurvedTailSpine,
  rawBase: number,
  rawMid: number,
  rawTip: number,
  bodyAngleXNorm: number,
  breath: number,
  timeSec: number,
  travelActive: boolean
): void {
  const K = spine.segments;
  const rx = spine.restX;
  const ry = spine.restY;
  const rtx = spine.restTx;
  const rty = spine.restTy;
  const rdx = spine.restSegDx;
  const rdy = spine.restSegDy;
  const defX = spine.defX;
  const defY = spine.defY;
  const defTx = spine.defTx;
  const defTy = spine.defTy;
  const defNx = spine.defNx;
  const defNy = spine.defNy;
  const defAngle = spine.defAngle;

  // Fallback when a manual slider or test drives only ParamTailSway (base & mid == 0)
  let stage0 = rawBase;
  let stage1 = rawMid;
  const stage2 = rawTip;
  if (Math.abs(stage0) + Math.abs(stage1) < 1e-5 && Math.abs(stage2) > 1e-5) {
    stage0 = stage2 * 0.72;
    stage1 = stage2 * 0.88;
  }

  const scale = spine.swayScale;
  const rotSign = spine.rotSign;
  const breathLift = (breath - 0.5) * 0.045 * scale;
  const theta0 = rotSign * (stage0 * 0.28 + bodyAngleXNorm * 0.06) * scale;
  const theta1 = rotSign * (stage1 * 0.38 - bodyAngleXNorm * 0.03) * scale + breathLift * 0.6;
  const theta2 = rotSign * (stage2 * 0.48 - bodyAngleXNorm * 0.08) * scale + breathLift;
  const waveAmp = travelActive ? (0.068 + Math.abs(stage2) * 0.095) * scale : 0;

  for (let k = 0; k <= K; k++) {
    const s = k / K;
    const om = 1 - s;
    const b0 = 3 * om * om * s;
    const b1 = 3 * om * s * s;
    const b2 = s * s * s;
    let ang = b0 * theta0 + b1 * theta1 + b2 * theta2;
    if (waveAmp > 0) {
      ang += rotSign * Math.sin(s * Math.PI * 1.65 - timeSec * 1.9) * waveAmp * s * s;
    }
    defAngle[k] = ang;

    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const tx = rtx[k] * ca - rty[k] * sa;
    const ty = rtx[k] * sa + rty[k] * ca;
    defTx[k] = tx;
    defTy[k] = ty;
    defNx[k] = ty;
    defNy[k] = -tx;
  }

  // Integrate rotated rest chords from the anchored root so rest pose is 0.00px exact
  // and arc length is strictly preserved under every bend.
  defX[0] = rx[0];
  defY[0] = ry[0];
  for (let k = 0; k < K; k++) {
    const midAng = (defAngle[k] + defAngle[k + 1]) * 0.5;
    const ca = Math.cos(midAng);
    const sa = Math.sin(midAng);
    const dx = rdx[k];
    const dy = rdy[k];
    defX[k + 1] = defX[k] + dx * ca - dy * sa;
    defY[k + 1] = defY[k] + dx * sa + dy * ca;
  }
}

/**
 * Evaluates a single bound mesh vertex `(s, d, tOver)` against the current frame's deformed spine.
 */
export function evalCurvedTailVertex(
  spine: CurvedTailSpine,
  s: number,
  d: number,
  tOver: number
): [number, number] {
  const K = spine.segments;
  const fk = s * K;
  const k0 = fk >= K ? K - 1 : fk <= 0 ? 0 : Math.floor(fk);
  const u = fk - k0;

  const cx = spine.defX[k0] + (spine.defX[k0 + 1] - spine.defX[k0]) * u;
  const cy = spine.defY[k0] + (spine.defY[k0 + 1] - spine.defY[k0]) * u;
  let tx = spine.defTx[k0] + (spine.defTx[k0 + 1] - spine.defTx[k0]) * u;
  let ty = spine.defTy[k0] + (spine.defTy[k0 + 1] - spine.defTy[k0]) * u;
  const tLen = Math.hypot(tx, ty);
  if (tLen > 1e-6) {
    tx /= tLen;
    ty /= tLen;
  }
  const nx = ty;
  const ny = -tx;

  return [cx + tOver * tx + d * nx, cy + tOver * ty + d * ny];
}
