# アイリ Live2D風リグ用 Nano Banana 3 パーツ分割プロンプト集

対象: `master_front_padded_1824x2432.png`（元絵 1664×2432 を左右 80px ずつ白で足して 3:4 化。再サンプリングなし）
想定ランタイム: Misakago/langcore-live2d-studio（47パート規格、WebGL2）
作成: 2026-12-14

## 0. 結論・推奨ルート

1. **第一候補は repo 同梱の4パス一括分割** `scripts/nb3-batch-split/batch_split.py`（GEMINI_API_KEY が必要）。
   4回の NB3 呼び出しで最大21パーツ＋背景が座標登録済み（SIFT自動配准）で出る。
   手作業プロンプトは「一括分割で出ないパーツの補完」と「APIが使えない場合の代替」。
2. 手作業でやる場合も順番は同じ: **P1 全身 → P2 顔 ∥ P3 髪 → P4 目**。
   1回のレイヤー分解で返るのは最大6層（層0=背景/その他、1〜5=パーツ）。
3. 元絵はそのまま母版にできる（正面全身・腕が体から離れている）。
   ただし以下は母版の弱点として先に把握しておく:
   - 口が開いている → `mouth_closed` と母音口は後から差分生成が必須。開き口は `mouth_lip_open` の参照に使える。
   - 眉が前髪に隠れている → 眉レイヤーは「前髪の下まで補完」で生成する。
   - 左上のピンクのハートと足元の影 → 背景層に入るはず。パーツに混入したら再生成。
   - 白背景・不透明RGB → 背景層として分離させる。白/緑背景を指定し直さない（JPEG化と色にじみの原因）。
   - 目の高さがキャンバスの約15%位置 → Studioのモバイル既定フレーミング（eyeY/H≈0.24〜0.28想定）では
     頭が上バーに寄る。絵は歪めず、リグ側の論理キャンバス上余白 or pan/zoom 調整で吸収する。

## 1. 推奨設定（各所の実測まとめ）

| 項目 | 推奨 | 根拠 |
|---|---|---|
| 母版 | 正面・左右対称・Aポーズ（腕は体から少し離す）、3:4。repo最終形 864×1152、手作業生成は 2K 級 | repo分解仕様、EvoLink 60回検証 |
| 出力 | ネイティブ透過 RGBA PNG。白・緑背景や市松模様は指定しない | repo: 単色背景指定はJPEG保存→輪郭に色にじみ。EvoLink: 約5%は透過が付かないので外側単色を抜く後処理も用意 |
| 座標 | 全パーツ同一キャンバス・同一座標（canvas lock をプロンプト冒頭に置くと自動ズーム/中央寄せが減る） | repo分解仕様 §3.1 |
| 見える部分 | 再描画・画風変更禁止。位置・比例・線・色を元絵どおり | repo batch template §6.1 |
| 隠れた部分 | 全部補完する: 後ろ髪の内側（顔の裏〜うなじ、影色で連続）、首（顎ラインより上へ約+24px@864幅、この母版では約+50px）、顔ベースの素肌（前髪・目・眉・口の下）、虹彩の完全な円、眉・上まつ毛の前髪下部分 | repo batch template §6.1、EvoLink |
| 顔パーツ | 全身から直接抜かず、頭部を正方形クロップ→1536pxへ拡大してから分割し、元座標へ戻す。目クロップは両目幅の1.4倍、拡大後に片目400px以上 | repo batch template §1、EvoLink（小パーツは全体抽出だと構図を取り直してずれる） |
| 閉じ目・開き口 | 「透過で閉じ目だけ描いて」は全体を描き直されやすい。頭部画像を局所編集（目を閉じる/口を開ける）→元絵との差分だけ抽出 | EvoLink、YouTube実測（自動の閉じ目は崩れて差し替えた報告） |
| 禁止語 | プロンプトに `girl` / `skull` を書かない（コンテンツフィルタ HTTP 400）。`anime character` と書く | repo batch template §1 |
| 配准 | 生成物はズーム/平行移動して返ることがある（17枚中3枚で頭部が2.1〜2.95倍）。SIFT等で母版へ戻す工程は必須、手で合わせ直さない | repo batch template §2 |
| 検査 | `rear_hair` 単体（顔を隠した状態）を先に見て、次に重ね直し比較。顔の裏に穴・明るい頭頂・黒い円盤があれば不合格。alpha境界は母版と1〜2px以内、不透明ピクセル重なり98〜100%が目安 | repo分解仕様 §3.1、batch template §6.2 |
| シート方式 | 1枚に全パーツを並べる方式（Xで話題の9〜14パーツ一括）は速いが座標情報が失われ、位置合わせが別途必要。langcore用には不向き | note実作、mlabo実機検証 |
| 粒度 | 最小構成は10パーツ前後（X @de_nier_ai 方式: 後ろ髪/体/顔/横髪/前髪/白目/瞳/上まつ毛/眉/閉じ目線）。langcore 47規格は目7層×2＋口6層が大半 | YouTube解説、repo分解仕様 §2 |

## 2. 共通ブロック（全パーツプロンプトに付ける）

Canvas lock は冒頭、透過指定は末尾。寸法は母版に合わせて差し替える
（手作業で 1536×2048 に縮小した母版を使うならその寸法。repo最終形へは後で 864×1152 へ落とす）。

```text
Canvas lock: preserve 100% of the exact full-canvas 3:4 framing of the reference image
(1824x2432), with the same pixel coordinates, scale and empty margins.
Do not crop, zoom, resize, rotate or recenter the part; it must sit exactly where it sits
in the reference so it can be stacked back onto the master sheet without moving.
Keep every visible pixel exactly as drawn in the reference: same position, proportions,
line art and colours. Do not redraw or restyle anything that is visible in the original.
Only paint in, in the same art style, the areas that are hidden behind other parts.
```

```text
Output: a PNG with a completely transparent background and a true alpha channel.
Everything outside the requested part must be fully transparent (alpha 0).
No checkerboard grid pattern, no solid white, black, grey or green background,
no drop shadow, no ground shadow, no frame or border, no text, no watermark.
```

アイリの不変特徴（各プロンプトの冒頭に付けると特徴が保たれやすい。note実作でも有効だった手法）:

```text
Character identity (must not change): an anime character with very long light-beige hair
with vivid pink inner hair, pink eyes, black cat ears with pink inner ears, a white frilled
maid headdress, a small ahoge, a black choker with a gold bell, a black-and-white maid dress
with a pink chest ribbon, a white apron with a small pink cat-face pocket, black wrist cuffs
with white frills, a black flared skirt with white frill underskirt and pale grey-blue apron
ribbon tails behind the skirt, black garter stockings, black platform Mary Jane shoes, and a
long black cat tail with a white tip on the viewer's right side.
```

## 3. 4パス一括分割プロンプト（レイヤー分解API / 一括モード用）

repo の `scripts/nb3-batch-split/prompts/p1_body.txt`〜`p4_eyes.txt` が正本。
以下はそれをアイリ用に具体化した版。APIキーがあるならスクリプト側のプロンプトを
この内容で上書きするのが確実（スクリプトが配准・クロップ・後ろ髪検査までやる）。

### P1 全身（入力: 母版全体、2K、3:4）→ 6層

```text
[Canvas lock block]
[Character identity block]
Split this front-facing full-body character illustration into exactly 6 full-canvas layers
for Live2D rigging, back to front:
Layer 0: background only (plain white background, the small pink heart mark and the ground
shadow belong here). No part of the character.
Layer 1: back hair and tail — all the long hair behind the body (light-beige outer hair with
pink inner hair) plus the black cat tail with white tip. Imagine the face lifted off: paint a
solid continuous opaque hair interior behind the entire face, both cheeks, jaw and nape,
carrying the neighbouring nape hair's shadow value, hue and strand direction through the
hidden region. No face-shaped opening, no skin, no duplicated fringe, no bright crown inside
the hair. Preserve the visible silhouette and original hair length.
Layer 2: body without arms and without head — neck, torso in the maid dress with white apron
and pink chest ribbon, black skirt with white frill, garter straps, legs in black stockings
and platform shoes. Extend the neck upward well into the jawline. Paint in the shoulders and
torso areas hidden behind hair and arms. Keep the black choker with gold bell on the neck.
Layer 3: both arms with hands — black puff sleeves with pale grey cuffs, black wrist cuffs with white frills, hands with pink nails.
Paint in the shoulder caps hidden behind the hair.
Layer 4: the whole head — face, eyes, brows, nose, mouth, front bangs, side locks and ahoge,
with the chin and face outline completed. No cat ears, no headdress.
Layer 5: head accessories — both black cat ears with pink inner ears, the white frilled maid
headdress and the small pink ribbons at the ear bases.
[Transparent block]
```

### P2 顔（入力: P1頭部層の正方形クロップを1536pxへ拡大）→ 5層

```text
[Canvas lock block, with the crop size]
[Character identity block]
Split this head crop into exactly 5 full-canvas layers for Live2D rigging, back to front:
Layer 0: everything else (hair, background) as context.
Layer 1: face base only — clean bare skin of the whole face including the forehead, temples
and cheeks, with all hair, brows, eyes, nose and mouth removed and painted over with smooth
skin in the same shading. Keep the soft pink blush. No ears.
Layer 2: both eyebrows only, completed where the bangs cover them.
Layer 3: both eyes as a whole (sclera, pink irises, highlights, upper and lower lashes).
Layer 4: nose and mouth only.
[Transparent block]
```

### P3 髪（入力: P2と同じクロップ、P2と並行）→ 5層

```text
[Canvas lock block, with the crop size]
[Character identity block]
Split this head crop into exactly 5 full-canvas layers for Live2D rigging, back to front:
Layer 0: context — the face with forehead, brows and temples painted as clean skin where the
bangs were.
Layer 1: front bangs and crown hair including the ahoge, painted up to the hair parting.
Light-beige with pink showing only at the inner edges, exactly as in the reference.
Layer 2: the character's right side lock (viewer's left), from its root under the bangs down
to the tip, including the pink inner hair.
Layer 3: the character's left side lock (viewer's right), same rules.
Layer 4: an opaque inner rear-hair insert: the shadowed underside of the hair behind the
face and nape only, matte shadow colour continuing the nape hair, no highlights, no face,
no skin. This is an underlay, not a second hairstyle.
[Transparent block]
```

注意: 横髪が胸より下まで垂れる分は頭部クロップで切れる。repoスクリプトは P1 頭部層の
クロップ外部分を横髪の下に接いで補完する。手作業なら P1 頭部層から切り取って接ぐ。

### P4 目（入力: P2目層の正方形クロップ、両目幅×1.4、1536pxへ拡大）→ 6層

```text
[Canvas lock block, with the crop size]
[Character identity block]
Split this eye crop into exactly 6 full-canvas layers for Live2D rigging, back to front:
Layer 0: bare skin where the eyes, lashes, brows and hair were.
Layer 1: both sclera (eye whites) only, completed where the irises and lashes cover them,
with a natural curved lower edge. No iris outline may remain on the sclera.
Layer 2: both pink irises only, each completed as a full round disc including the parts
hidden by the eyelids, with iris colour painted where the highlights were. No highlights.
Layer 3: eye highlights only (main and sub highlights of both eyes).
Layer 4: upper lashes and double-eyelid crease lines of both eyes, completed where the
bangs cover them.
Layer 5: lower lashes, lower eye rims and inner-corner outlines of both eyes.
[Transparent block]
```

左右の分割は両目の中心の最も空いた列で行い、`_R` = キャラの右 = 画面左。

## 4. 補完パーツ（4パスで出ないもの）の単体プロンプト

テンプレート: `[Canvas lock] + [Identity] + 本文 + [Transparent]`。
入力は常に母版（顔まわりは頭部クロップ拡大版）。以下、本文だけを列挙する。

### 4.1 必須（これがないと動かない）

- `mouth_closed`（局所編集→差分抽出が推奨。単体で頼むなら）:
  `Draw ONLY a gentle closed smile mouth at the exact position and size of the mouth in the reference, same line art and lip colour. Remove everything else.`
- `mouth_lip_open` / 母音口 A・I・E（局所編集推奨）:
  `Draw ONLY the open mouth shape for the vowel "A" at the exact mouth position of the reference: open lips, dark mouth cavity, upper teeth and tongue visible, staying inside the original face outline. The jaw line must not move. Remove everything else.`
  I・E は口の横幅と開きを変えて同文。U・O は `mouth_pout`:
  `Draw ONLY small pursed round lips (pout) at the exact mouth position...`
- `mouth_cavity` / `mouth_teeth` / `mouth_tongue`: 開き口から口内・上歯・舌だけを分離。
  `Draw ONLY the dark inner mouth cavity shape...` の形で個別に。
- `eye_R_closed` / `eye_L_closed`（局所編集→差分抽出が推奨）:
  `Draw ONLY the curved closed-eye lash line of the character's right eye (viewer's left), at the exact position, width and line weight of the open eye in the reference, curving gently downward in a happy closed eye. Remove everything else.`
- `arm_R` / `arm_L`: P1 の両腕層を左右に割るのが先。単体生成なら
  `Draw ONLY the character's right arm (viewer's left): black puff sleeve with pale grey cuff, black wrist cuff with white frills, hand with pink nails, with the shoulder cap painted in where the hair covered it. Remove the other arm, torso, hair and head.`
- `skirt_pleated`（アイリはフレアスカート）:
  `Draw ONLY the black flared skirt with its white frill underskirt, completed at the waistband where the apron covers it. Remove the apron, torso, legs and arms.`
- `jacket_torso`（アイリはドレス胴部＋エプロン）:
  `Draw ONLY the dress bodice and white apron with the pink chest ribbon and the small pink cat-face pocket on the apron, completed under the side hair and arms. Remove the skirt, legs, arms, neck and head.`
  ※エプロン下端はスカートの上に重なる。スカート揺れでエプロン下が浮く場合はエプロンを
  `jacket_torso` に含めたまま、スカート側の腰帯補完で吸収する。
- `neck_shadow`:
  `Draw ONLY the soft shadow that the jaw casts on the neck and upper chest, as a translucent multiply-style shadow shape at the exact position in the reference. No skin, no clothing lines.`
- `head_fin_R` / `head_fin_L`（猫耳。**`cat_ear_*` は使わない** — LED発光が有効化され白/淡色の毛がシアンに染まる。有機的な耳は `head_fin_*`）:
  `Draw ONLY the character's right cat ear (viewer's left): black fur outside, pink inner ear, with the base painted in where the headdress and hair covered it. Remove the headdress, the other ear, hair and face.`
- 尻尾 `whale_tail`（P1後ろ髪層から分離。エンジンの動物尻尾用ID、3段S字物理）:
  `Draw ONLY the long black cat tail with the white tip, from its root at the lower back (painted in where the skirt and hair covered it) to the tip. Remove hair, skirt, legs and body.`
- メイドヘッドドレス（カスタムID例 `maid_headdress`、P1頭飾り層から分離）:
  `Draw ONLY the white frilled maid headdress and the small pink ribbons at the ear bases, completed where the cat ears and hair covered them. Remove the cat ears, hair and face.`

### 4.2 任意（47規格に寄せる場合）

- `eye_*_highlight_sub`: ハイライト層を主・副に割る。
- `eye_*_crease`: P4上まつ毛層から二重線だけ分離。
- `eye_*_starry`: 興奮時オーバーレイ。アイリなら星ではなくハート瞳の差分として作る手もある。
- `ahoge`: 前髪層から分離（高反発スプリング物理が付く）。
- `nose`: P2鼻口層から分離（最大の正視差 +1.24 が付く）。
- `ear_R` / `ear_L`（人間の耳）: アイリは髪に隠れて見えない。空でよい。顔ベースは耳なしで作る。
- チョーカー＋鈴（カスタムID例 `choker_bell`）: 首の動きに追従させたい場合のみ分離。
  分離しない場合は `body_inner` に含める（P1ではその扱い）。
- `ribbon_R` 等の垂れリボン: アイリの胸リボンは垂れが短いので `jacket_torso` 内で十分。

## 5. パーツ対応表（langcore 47規格 → アイリ）

| zIndex | Part ID | アイリでの中身 | 出所 |
|---|---|---|---|
| 0 | `back_hair` | ベージュ外髪＋ピンク内髪のロング後ろ髪（顔裏〜うなじ補完必須） | P1 |
| 0下 | `whale_tail` | 黒い尻尾・白い先端（画面右） | P1から分離 |
| 2–3 | `arm_R` / `arm_L` | パフスリーブ＋黒フリル手首カフス＋手 | P1を左右分割 |
| 4 | `body_inner` | 首（顎上まで延長）・胴・脚・ガーター・ストッキング・靴。チョーカー含む | P1 |
| 5 | `neck_shadow` | 顎の影 | 単体 |
| 6 | `skirt_pleated` | 黒フレアスカート＋白フリル裏地 | 単体（P1体層から分離） |
| 7 | `jacket_torso` | ドレス胴部＋白エプロン（ピンク猫ポケット付き）＋ピンク胸リボン | 単体（P1体層から分離） |
| 11–12 | `head_fin_R/L` | 猫耳（`cat_ear_*` はLED化するので不可） | P1頭飾りから分離 |
| 13–14 | `ear_R/L` | 人耳は不可視 → 空 | — |
| 15 | `face_base` | 素肌のみ（頬染め含む）、耳なし | P2 |
| 16 | `nose` | 鼻先 | P2から分離 |
| 17–34 | `eye_*` 7層×2 | 白目/虹彩/ハイライト主副/星(ハート)目/下まつ毛/上まつ毛/二重線/閉じ目 | P4＋単体 |
| 35–40 | `mouth_*` 6層 | 口内/舌/歯/開き口/すぼめ口/閉じ口 | 単体（局所編集＋差分） |
| 41–42 | `brow_R/L` | 眉（前髪下まで補完） | P2を左右分割 |
| 43–44 | `hair_side_R/L` | 顔まわりの横髪（ピンク内髪含む、胸下はP1頭部層から接ぐ） | P3 |
| 45 | `hair_bangs` | 前髪＋頭頂部 | P3 |
| 46 | `ahoge` | アホ毛 | P3から分離 |
| カスタム | `maid_headdress` | 白フリルのヘッドドレス＋耳元ピンクリボン | P1頭飾りから分離 |

## 6. 検査チェックリスト（生成のたびに）

- [ ] 本当に透過PNGか（JPEGを .png と偽っていないか、市松模様が描かれていないか）
- [ ] 母版と同じアスペクト・同じ座標か（ズレたら配准 or 再生成。手で寄せない）
- [ ] `back_hair` 単体: 顔の裏に穴・明るい頭頂・黒円盤・複製前髪がない。影色がうなじと連続
- [ ] 重ね直しが元絵と一致するか（ハート・影・余分な袖やリボンが混入していないか）
- [ ] 白目に虹彩の輪郭が残っていないか。虹彩は完全な円か。視線を四隅へ振って破綻しないか
- [ ] 首が顎より上まで伸びているか。頭を上下左右に振って隙間が出ないか
- [ ] 横髪・尻尾・スカートの根元が付いているか。腕だけ動かして二重の袖が出ないか
- [ ] 閉じ目・開き口が元の顔輪郭内に収まっているか（二重顎になっていないか）

## 7. 出典

- repo本体と分解仕様: https://github.com/Misakago/langcore-live2d-studio
  （`.agents/skills/nb3-live2d-studio/references/nb3-part-decomposition.md`、
  `nb3-batch-split-template.md`、`scripts/nb3-batch-split/README.md`）
- EvoLink 実測（60回）: https://evolink.ai/ja/blog/how-to-create-live2d-character-art-with-nano-banana-3
- note 実作: https://note.com/lunaria8115/n/nc1fe66e6b0a5
- X発の最小構成（@de_nier_ai、10パーツ）解説: https://www.youtube.com/shorts/mh_WcvI0vNo
- X発のシート一括（まつにぃ @yugen_matuni、14パーツ）実測: https://www.youtube.com/watch?v=t1eE6dCualI
- 設定画1枚→VTuber実測（指示文公開）: https://www.youtube.com/watch?v=1g9xwnGZ9iE
- 59層プリセットの別ツール（Cubism向け）: https://github.com/sayaka-aiart/Live2D-Parts-Splitter

ライセンス注意: repoのコードは AGPL-3.0、同梱サンプル素材は CC BY-NC-ND 4.0。
アイリの絵そのものはご主人の素材として別扱いだが、エンジンをホーム画面へ移植・公開する場合は
AGPL の条件（ソース公開等）を先に確認すること。

## 8. 顔クロップの拡大方法（2026-12-14 追記）

結論: **AIアップスケーラーは噛ませない。クロップ→通常リサイズ（Lanczos）で1536pxへ拡大し、
分割・補完・線の再構成は NB3 にやらせる。**

- 拡大の目的はディテール生成ではなく、NB3に十分な画素数を与えて構図の取り直しを防ぐこと。
  NB3は出力解像度で描き直すので、先にアップスケーラーが捏造した線は上書きされるか競合する。
- AIアップスケーラーは線の太さ・質感を変え、ハローや偽ディテールを足す。「見える部分は
  再描画禁止」の原則と衝突し、パーツごとに質感がばらつく原因になる。
- Lanczos拡大は決定的で、逆変換（元座標へ縮小して貼り戻し）が正確。柔らかい輪郭は
  NB3が同じ絵として解釈し、同一パス内の全レイヤーで一貫してシャープ化される。
- 例外1: 最終表示で顔を大きく見せるなら、分割後に全パーツへ同一設定でアップスケーラーを
  かけるか、分割前に母版全体を高解像度化する（パーツ単位でバラバラにやらない）。
- 例外2: 元絵の顔が極端に小さい場合のA/Bテスト材料としては有り。その場合はP4（目）だけで
  Lanczos版とアップスケーラー版を比べ、重ね直し誤差とまつ毛の分離で判定する。

アイリ母版での実測: 顔 約223×229px、両目 約213×58px、猫耳含む頭部 約527×506px。
用意済みクロップ（`crops.json` に座標と倍率）:
- `head_crop_1536.png`: 母版 (592,0)-(1232,640) の640px四方を2.4倍。P2/P3入力用。
- `eyes_crop_1536.png`: 母版 (777,227)-(1097,547) の320px四方を4.8倍。P4入力用。
  拡大後の片目は約400px超で、repoの「1536入力で片目400px以上」条件を満たす。

## 9. マスター解像度 2K vs 4K（2026-12-14 追記）

結論: **2Kで問題ない。4Kマスターは分割精度の必須条件ではない。**

- NB3のネイティブ生成は1K/2Kで、4K/8K出力はアップスケール。Google公式ガイドも
  「マスク編集のベース画像は2K以下に保ち、必要なら後でアップサンプル」としている。
  つまり4Kマスターを渡しても、分解そのものが4Kの真のディテールで行われるわけではない。
- 細部はパス分割で稼ぐ: P1全身は粗い層だけ、顔・髪・目はクロップ拡大（1536px）で
  NB3が描き直す。アイリ母版 1824×2432 で顔223px・両目213pxでも、目クロップでは
  片目400px超の入力になる。
- 本当のボトルネックは2つ: (1) NB3のネイティブ2K生成そのもの、
  (2) 最終リグを repo 既定の 864×1152 へ落とす工程（顔は約106pxになる）。
  ホーム画面でバストアップ表示するなら、864へ落とさず 1296×1728〜1824×2432 の
  論理キャンバスで組めるか、実機の描画負荷と合わせて検証する方が効く。
- 4K化に意味があるのは、ComfyUI側で同一絵を hires 再生成して「真の」線情報を増やす場合のみ。
  アップスケーラーで4Kにしただけのマスターは新しい情報がなく、§8と同じ理由で不要。
  hires再生成は顔立ち・衣装細部のドリフトと引き換えなので、2Kで一度通してから
  不満が出たパーツだけ再検討するのが順序として安全。
- コスト面でも4K出力は2Kの約2.2倍（API単価 2K $0.0504 / 4K $0.113、レイヤー分解は
  返る全レイヤーに課金）。リトライ前提の工程では2Kで回す方が試行回数を稼げる。

## 10. 改訂母版（2026-12-14 夕方）

カフス・エプロンの意匠調整版を新しい母版とした（旧版は `_v1` 付きで退避）:
- 手首カフス: 白 → 黒地に白フリル。袖口は淡いグレー＋ボタン。
- エプロン: ピンクの猫顔ポケット追加。スカート後ろに淡いグレー青のエプロンリボン垂れ
  （後ろ髪・尻尾と同じく体より奥の層として扱い、揺らすなら `ribbon_R/L` 相当で分離）。
- 尻尾の位置: 画面左 → 画面右。
- 頭部クロップ再生成: 母版 (579,0)-(1219,640) の640px四方を2.4倍で1536px化。
  目クロップも (770,242)-(1090,562) の320px四方を4.8倍で更新。座標は `crops.json`。
  頭部クロップ左端にピンクのハートの端が少し入るが、背景層扱いで問題ない。
- 顔は約236×241px、両目約225px幅と旧版よりわずかに大きい。
