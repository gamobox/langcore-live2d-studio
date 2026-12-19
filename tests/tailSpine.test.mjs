import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bindMeshToCurvedTailSpine,
  buildCurvedTailSpine,
  evalCurvedTailVertex,
  updateCurvedTailSpineFrame,
} from '../src/engine/tailSpine.ts';
import { Live2DPhysicsEngine } from '../src/engine/physics.ts';
import { parseRigManifest } from '../src/characters/parseRig.ts';
import { createDefaultParams } from '../src/types/live2d.ts';

const J_HOOK_POINTS = [
  [583.2, 714.1],
  [591.4, 776.7],
  [608.4, 837.5],
  [633.6, 895.3],
  [665.9, 949.5],
  [706.2, 997.9],
  [749.2, 1044.2],
  [797.2, 1085.2],
  [843.2, 1128.3],
  [862.9, 1186.2],
  [836.0, 1241.3],
  [784.0, 1272.0],
];

const TEST_PHYSICS_CONFIG = {
  enabled: true,
  hairStiffness: 1.0,
  hairDamping: 1.0,
  eyeJellyIntensity: 1.0,
  clothIntensity: 1.0,
  earBounce: 1.0,
  bustIntensity: 1.0,
  bustSoftness: 1.0,
  breathEnabled: false,
  breathSpeed: 1.0,
  breathAmp: 0.5,
  autoBlink: false,
  blinkInterval: 4.0,
  ledPulse: false,
};

test('curved tail spine is exact identity at zero sway and preserves arc length under extreme sway', () => {
  const spine = buildCurvedTailSpine({ points: J_HOOK_POINTS, swayScale: 1.0 });

  // Sample vertices along the spine and laterally offset by ±25px
  const baseVerts = new Float32Array(20 * 2);
  for (let i = 0; i < 10; i++) {
    const k = Math.min(spine.segments, Math.round((i / 9) * spine.segments));
    const nx = spine.restTy[k];
    const ny = -spine.restTx[k];
    baseVerts[i * 4] = spine.restX[k] + nx * 24;
    baseVerts[i * 4 + 1] = spine.restY[k] + ny * 24;
    baseVerts[i * 4 + 2] = spine.restX[k] - nx * 24;
    baseVerts[i * 4 + 3] = spine.restY[k] - ny * 24;
  }
  const bind = bindMeshToCurvedTailSpine(spine, baseVerts);

  // Rest pose: zero sway, travel inactive -> exact identity
  updateCurvedTailSpineFrame(spine, 0, 0, 0, 0, 0.5, 0, false);
  for (let vi = 0; vi < 20; vi++) {
    const [dx, dy] = evalCurvedTailVertex(spine, bind[vi * 3], bind[vi * 3 + 1], bind[vi * 3 + 2]);
    const err = Math.hypot(dx - baseVerts[vi * 2], dy - baseVerts[vi * 2 + 1]);
    assert.ok(err < 1e-2, `expected rest identity err < 0.01px, got ${err}`);
  }

  // Extreme sway & S-whip: every chord preserves exact rest length
  const poses = [
    [1.0, 1.0, 1.0, 0],
    [-1.0, -1.0, -1.0, 0],
    [0.9, 0.0, -0.9, 1.2],
    [1.2, 1.2, 1.2, 2.4],
  ];
  for (const [b, m, t, sec] of poses) {
    updateCurvedTailSpineFrame(spine, b, m, t, 0, 0.5, sec, true);
    assert.equal(spine.defX[0], spine.restX[0]);
    assert.equal(spine.defY[0], spine.restY[0]);
    for (let k = 0; k < spine.segments; k++) {
      const restLen = Math.hypot(spine.restSegDx[k], spine.restSegDy[k]);
      const defLen = Math.hypot(
        spine.defX[k + 1] - spine.defX[k],
        spine.defY[k + 1] - spine.defY[k]
      );
      assert.ok(
        Math.abs(defLen - restLen) < 1e-3,
        `segment ${k} stretched: rest=${restLen}, def=${defLen}`
      );
    }
  }
});

test('curved tail spine swings +X for positive sway (both downward and upward tails) and supports S-wave inflection', () => {
  // Downward J-hook tail
  const downSpine = buildCurvedTailSpine({ points: J_HOOK_POINTS, swayScale: 1.0 });
  const tipIdx = downSpine.segments;
  updateCurvedTailSpineFrame(downSpine, 0, 0, 1.0, 0, 0.5, 0, false); // fallback from tip-only ParamTailSway
  const posX = downSpine.defX[tipIdx];
  updateCurvedTailSpineFrame(downSpine, 0, 0, -1.0, 0, 0.5, 0, false);
  const negX = downSpine.defX[tipIdx];
  assert.ok(posX > downSpine.restX[tipIdx] + 40, `expected +sway to move tip +X: ${posX} vs ${downSpine.restX[tipIdx]}`);
  assert.ok(negX < downSpine.restX[tipIdx] - 40, `expected -sway to move tip -X: ${negX} vs ${downSpine.restX[tipIdx]}`);

  // S-whip: opposite signs at base vs tip produce opposite bend angles at s~0.2 vs s~0.95
  updateCurvedTailSpineFrame(downSpine, 0.9, 0.0, -0.9, 0, 0.5, 0, false);
  const earlyAng = downSpine.defAngle[Math.round(downSpine.segments * 0.2)];
  const lateAng = downSpine.defAngle[Math.round(downSpine.segments * 0.95)];
  assert.ok(
    earlyAng * lateAng < 0,
    `expected S-wave inflection with opposite signs, got early=${earlyAng}, late=${lateAng}`
  );

  // Upward-pointing tail also moves +X under +sway
  const upSpine = buildCurvedTailSpine({
    points: [
      [700, 1080],
      [740, 960],
      [770, 820],
      [760, 720],
    ],
    swayScale: 1.0,
  });
  updateCurvedTailSpineFrame(upSpine, 0.8, 0.9, 1.0, 0, 0.5, 0, false);
  assert.ok(upSpine.defX[upSpine.segments] > upSpine.restX[upSpine.segments] + 20);
});

test('physics engine exposes 3-stage cascading tail lag (ParamTailBase, ParamTailMid, ParamTailSway)', () => {
  const engine = new Live2DPhysicsEngine();
  const rest = createDefaultParams();
  for (let i = 0; i < 60; i++) {
    engine.update(1 / 60, rest, TEST_PHYSICS_CONFIG, false);
  }
  // Apply an impulse via rapid body lean
  const leaned = { ...rest, ParamBodyAngleZ: 12 };
  const early = engine.update(1 / 60, leaned, TEST_PHYSICS_CONFIG, false);
  const midStep = engine.update(1 / 60, leaned, TEST_PHYSICS_CONFIG, false);
  assert.ok(Number.isFinite(early.ParamTailBase));
  assert.ok(Number.isFinite(early.ParamTailMid));
  assert.ok(Number.isFinite(early.ParamTailSway));
  // Immediately after impulse, base responds differently from trailing tip
  assert.notEqual(
    Math.round(midStep.ParamTailBase * 1e5),
    Math.round(midStep.ParamTailSway * 1e5)
  );
});

test('parseRigManifest parses tailSpine (object & shorthand array) and updates contentHash', () => {
  const baseRaw = {
    schema: 2,
    modelName: 'test-tail',
    version: '1.0.0',
    canvasWidth: 1152,
    canvasHeight: 1536,
    headPivot: [576, 440],
    neckPivot: [576, 470],
    eyeLCenter: [620, 360],
    eyeRCenter: [532, 360],
    mouthCenter: [576, 410],
    parts: [
      {
        id: 'whale_tail',
        name: 'Cat Tail',
        nameZh: '猫尾',
        group: 'accessory',
        zIndex: 0,
        pivot: [583.2, 714.1],
        meshCols: 32,
        meshRows: 48,
        src: './parts/whale_tail.png',
        bounds: { x: 567, y: 706, w: 344, h: 593 },
      },
    ],
  };

  const withoutSpine = parseRigManifest(baseRaw, 'test-pack');
  assert.equal(withoutSpine.tailSpine, undefined);

  const withObj = parseRigManifest(
    {
      ...baseRaw,
      tailSpine: { points: J_HOOK_POINTS, swayScale: 1.25 },
    },
    'test-pack'
  );
  assert.ok(withObj.tailSpine);
  assert.equal(withObj.tailSpine.points.length, J_HOOK_POINTS.length);
  assert.equal(withObj.tailSpine.swayScale, 1.25);
  assert.notEqual(withObj.contentHash, withoutSpine.contentHash);

  const withArray = parseRigManifest(
    {
      ...baseRaw,
      tailSpine: J_HOOK_POINTS,
    },
    'test-pack'
  );
  assert.ok(withArray.tailSpine);
  assert.equal(withArray.tailSpine.swayScale, 1.0);
});
