#!/usr/bin/env node
/**
 * Airi character pack recipe: 1152x1536 native RGBA part sheets -> standalone character pack.
 *
 * Input (default `assets-src/airi/assembled_1152x1536/`, override via AIRI_SRC_DIR):
 *   parts.json     canvas size, rig header (pivots & bust), and ordered 47-part spec
 *   <partId>.png   full-canvas native RGBA PNG for every listed part (no chroma key)
 *   avatar.png     native RGBA portrait
 *
 * Validates every sheet (real alpha, no painted checkerboard, continuous rear hair behind face)
 * before atomically committing `public/characters/airi/` and writing `src/characters/airi/pack.json`.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { PNG } from 'pngjs';
import {
  assertSourcesExist,
  createAtomicPackWriter,
  extractLayerAlpha,
  loadRequiredPng,
} from '../rigkit/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const PACK_ID = 'airi';
const SRC_DIR =
  process.env.AIRI_SRC_DIR || path.join(REPO_ROOT, 'assets-src', 'airi', 'assembled_1152x1536');
const TARGET_DIR = path.join(REPO_ROOT, 'public', 'characters', PACK_ID);
const PACK_META_DIR = path.join(REPO_ROOT, 'src', 'characters', PACK_ID);

const specPath = path.join(SRC_DIR, 'parts.json');
if (!fs.existsSync(specPath)) {
  throw new Error(`Missing parts specification: ${specPath}`);
}
const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
const [width, height] = spec.canvas;

assertSourcesExist(SRC_DIR, ['avatar.png', ...spec.parts.map((p) => `${p.id}.png`)]);

// Validate every full-canvas sheet strictly as native RGBA before staging anything
const sheets = spec.parts.map((p) => {
  const src = loadRequiredPng(SRC_DIR, `${p.id}.png`, width, height);
  return {
    spec: p,
    png: extractLayerAlpha(src, { mode: 'native', label: `${PACK_ID}/${p.id}.png` }),
  };
});

const avatarBuf = fs.readFileSync(path.join(SRC_DIR, 'avatar.png'));
const avatar = extractLayerAlpha(PNG.sync.read(avatarBuf), {
  mode: 'native',
  label: `${PACK_ID}/avatar.png`,
});

// Verify continuous rear hair coverage behind face_base
const layers = new Map(sheets.map(({ spec: p, png }) => [p.id, png]));
const face = layers.get('face_base');
const rear = layers.get('back_hair');
if (!face || !rear) {
  throw new Error(`${PACK_ID}: missing required face_base or back_hair sheet`);
}
let missingRear = 0;
for (let i = 3; i < face.data.length; i += 4) {
  if (face.data[i] > 128 && rear.data[i] < 128) missingRear++;
}
if (missingRear > 0) {
  throw new Error(`${PACK_ID}: back_hair has ${missingRear} transparent pixel(s) under face_base`);
}

const writer = createAtomicPackWriter(TARGET_DIR, PACK_ID, width, height);
try {
  for (const { spec: p, png } of sheets) {
    writer.registerPart({
      id: p.id,
      name: p.name,
      nameZh: p.nameZh,
      group: p.group,
      png,
      pivotPx: p.pivot,
      meshCols: p.meshCols,
      meshRows: p.meshRows,
      clipBy: p.clipBy,
      grip: p.grip,
      visible: p.visible ?? true,
      opacity: p.opacity ?? 1,
      includeInSanity: false,
    });
  }
  writer.writeAvatar(avatar);
  writer.commit({
    modelName: 'airi-nb3-native-rgba',
    version: '1.0.0',
    ...spec.header,
  });
} catch (err) {
  writer.abort();
  throw err;
}

// Write LICENSE.md AFTER commit() since commit() atomically replaces TARGET_DIR
const licenseMd = `# Airi Character Assets License

- **Character**: Airi (アイリ)
- **License**: All Rights Reserved (original user character artwork and derived Live2D rig sheets)
- **Rig format**: \`langcore-live2d-studio\` schema 2 native RGBA pack (${spec.parts.length} parts, ${width}×${height})
`;
fs.writeFileSync(path.join(TARGET_DIR, 'LICENSE.md'), licenseMd, 'utf8');

const packJson = {
  schema: 1,
  id: PACK_ID,
  creator: {
    name: 'Airi (Local)',
    url: 'https://example.invalid/airi',
  },
  order: 13,
  accent: '#EC4899',
  assetBase: `./characters/${PACK_ID}`,
  rig: 'rig.json',
  avatar: {
    candidates: ['avatar.png', 'parts/face_base.png'],
    badgeStyle: 'portrait',
  },
  render: {
    bangsShadow: {
      alpha: 0,
      offsetY: 0,
    },
    eyeGaze: {
      irisX: 6.8,
      irisUpY: 4.2,
      irisDownY: 4.8,
      pupilX: 10.2,
      pupilUpY: 6.2,
      pupilDownY: 5.6,
      highlightMainX: 10.2,
      highlightMainY: 6.0,
      highlightSubX: 6.8,
      highlightSubY: 4.2,
    },
  },
  props: [
    {
      id: 'face_tears',
      icon: '💧',
      attach: 'head',
      label: {
        'zh-CN': '泪眼',
        'zh-TW': '淚眼',
        en: 'Tears',
        ja: '涙',
        ko: '눈물',
      },
      keywords: '涙 泣く tears cry 泪眼 哭',
    },
    {
      id: 'face_gloom',
      icon: '😰',
      attach: 'head',
      label: {
        'zh-CN': '黑线',
        'zh-TW': '黑線',
        en: 'Gloom Lines',
        ja: '青ざめ線',
        ko: '먹구름 선',
      },
      keywords: '青ざめ ガーン 縦線 gloom lines disgust 黑线',
    },
    {
      id: 'face_blush_heavy',
      icon: '💗',
      attach: 'head',
      label: {
        'zh-CN': '强泛红',
        'zh-TW': '強泛紅',
        en: 'Heavy Blush',
        ja: '強赤面',
        ko: '진한 홍조',
      },
      keywords: '赤面 照れ チーク blush shy 泛红 害羞',
    },
  ],
  license: 'All Rights Reserved',
  i18n: {
    ja: {
      name: 'アイリ',
      studioTitle: 'アイリ Studio',
      tagline: `猫耳メイド · ${spec.parts.length}パーツ`,
      featureHint: '猫耳・アホ毛・尻尾・後ろリボンの多段揺れ＆ウインク・八重歯スマイル対応',
      keywords: 'アイリ airi 猫耳 メイド リグ キャラ切替',
    },
    en: {
      name: 'Airi',
      studioTitle: 'Airi Studio',
      tagline: `Cat-Ear Maid · ${spec.parts.length} Parts`,
      featureHint: 'Springy cat ears, ahoge, curving tail, apron & fang-smile rig',
      keywords: 'airi cat maid rig switch character',
    },
    'zh-CN': {
      name: '艾莉',
      studioTitle: '艾莉 Studio',
      tagline: `猫耳女仆 · ${spec.parts.length} 件精模`,
      featureHint: '猫耳、呆毛、猫尾、腰后飘带多段物理与微笑闭眼联动',
      keywords: '艾莉 airi 猫耳 女仆 切换角色 switch character',
    },
    'zh-TW': {
      name: '艾莉',
      studioTitle: '艾莉 Studio',
      tagline: `貓耳女僕 · ${spec.parts.length} 件精模`,
      featureHint: '貓耳、呆毛、貓尾、腰後飄帶多段物理與微笑閉眼聯動',
      keywords: '艾莉 airi 貓耳 女僕 切換角色 switch character',
    },
    ko: {
      name: '아이리',
      studioTitle: '아이리 Studio',
      tagline: `고양이 귀 메이드 · ${spec.parts.length}파츠`,
      featureHint: '고양이 귀·아호게·꼬리·허리 리본 물리 및 미소 표정 연동',
      keywords: '아이리 airi 고양이 귀 메이드 캐릭터 전환',
    },
  },
};

fs.mkdirSync(PACK_META_DIR, { recursive: true });
fs.writeFileSync(path.join(PACK_META_DIR, 'pack.json'), `${JSON.stringify(packJson, null, 2)}\n`, 'utf8');

console.log(`OK ${PACK_ID}: ${sheets.length} native RGBA parts (${width}x${height}) -> public/characters/${PACK_ID}`);
