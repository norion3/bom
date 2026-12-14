/**
 * textures.js
 * @version v1.3 (Classic FC Red-Hot Soft Brick Texture & Stage-2 Pixelated Shatter Cutout Texture - Phase C11)
 * @changes
 *   - getSoftBrickTexture(brickHex, true) の灰色ヒビ表現を完全廃止し、初代FC実機動画（1985年）忠実の「真っ赤〜赤橙に焼けた3段赤熱レンガ（段階1：灼熱濃赤茶目地 #7f1d1d・赤熱面 #ef4444 / #f97316・黄橙熱ハイライト #fde047 / #fb923c）」へ刷新（通常時 cracked = false は v1.2 のまま 100% 維持）
 *   - 崩壊段階2（0.12〜0.24s）用の透過ドット抜き破片テクスチャ getSoftBrickShatterTexture()（64x64・NearestFilter・赤/朱/橙/黄の四角い崩れ破片＆火の粉ドット・隙間透過で下のアイテム/扉が透けるカットアウト対応・sharedTexturesSet 自動保護）を export 追加
 *   - 上記ソフトレンガ崩壊テクスチャ刷新およびヘッダー来歴以外の Three.js 単一エントリ・共有テクスチャ保護キャッシュ・共通描画ヘルパー・既存テクスチャ（ハード壁・通常ウォームストーンソフトレンガ・赤茶6パネル木製ドア・通常階段・案C 128x128 高コントラスト地下階段・赤警告枠）は v1.2 のまま 100% 維持
 *
 * @history
 *   - v1.2 (Phase Q2): getSoftBrickTexture() を 64x64 完全整数・左右対称の立体3段ウォームストーンレンガ（2px チャコール目地 #3b424e）へ刷新
 *   - v1.1 (Phase S4): 案C（開錠時100%地下階段モード）専用の 128x128 高コントラスト地下階段テクスチャ getClassicDoorOpenStairsTexture() を export 追加
 *   - v1.0 (Refactor Phase RF3): materials.js (v2.6) の4分割リファクタリング第1弾として、Three.js 単一基点・テクスチャ共有キャッシュ・地形/扉/階段/警告枠テクスチャを分離
 *
 * Tier 2 機構モジュール：Three.js 単一エントリ・共有テクスチャ保護キャッシュ・地形/扉/警告枠プロシージャルテクスチャ工場
 */

import * as THREE from 'https://esm.sh/three@0.160.0';
import {
  clamp,
  safeFinite
} from './constants.js?v=1';

// 全3D関連モジュール（item_textures.js / materials.js / actor_meshes.js / world.js / camera.js 等）が同一 Three.js インスタンスを共有するための単一基点
export { THREE };

/* ============================================================================
 * 1. 共有プロシージャルテクスチャキャッシュ ＆ WebGL 復帰保護（第5章 5.3 準拠）
 * ========================================================================== */

/** パラメータキー → 共有 CanvasTexture */
const textureCache = new Map();

/** disposeHierarchy() で誤破棄しないよう保護する共有テクスチャ集合 */
export const sharedTexturesSet = new Set();

/**
 * 共有プロシージャルテクスチャをキャッシュ取得（SRGBColorSpace 厳守・sharedTexturesSet 保護）
 * @param {string} key キャッシュ一意キー
 * @param {() => THREE.Texture} factory 生成関数
 * @returns {THREE.Texture}
 */
export function getSharedTexture(key, factory) {
  let tex = textureCache.get(key);
  if (!tex) {
    tex = factory();
    if (tex) {
      tex.colorSpace = THREE.SRGBColorSpace;
      textureCache.set(key, tex);
      sharedTexturesSet.add(tex);
    }
  }
  return tex;
}

/**
 * WebGL コンテキストロスト復帰時に全共有 CanvasTexture の GPU 再アップロードを指示
 */
export function markSharedTexturesForRestore() {
  sharedTexturesSet.forEach((tex) => {
    if (tex) {
      tex.needsUpdate = true;
    }
  });
}

/* ============================================================================
 * 2. プロシージャル CanvasTexture 共通描画ヘルパー
 * ========================================================================== */

/**
 * 24bit HEX 数値から明るさ調整済み CSS rgb() 文字列を生成
 * @param {number} hex
 * @param {number} [mul=1.0] 乗算輝度係数
 * @param {number} [add=0] 加算オフセット
 * @returns {string}
 */
export function hexToCssShaded(hex, mul = 1.0, add = 0) {
  const safe = Number.isFinite(hex) ? (hex >>> 0) : 0x9ea8b4;
  const r = clamp(Math.round(((safe >> 16) & 0xff) * mul + add), 0, 255);
  const g = clamp(Math.round(((safe >> 8) & 0xff) * mul + add), 0, 255);
  const b = clamp(Math.round((safe & 0xff) * mul + add), 0, 255);
  return `rgb(${r},${g},${b})`;
}

/**
 * オフスクリーン 2D キャンバスを作成して CanvasTexture 化（SRGBColorSpace 強制設定）
 * @param {number} size
 * @param {(ctx: CanvasRenderingContext2D, size: number) => void} drawFn
 * @param {boolean} [pixelated=false] true で NearestFilter・ミップマップ無効化
 * @param {number} [anisotropy=2] 異方性フィルタレベル（pixelated=false 時のみ適用）
 * @returns {THREE.CanvasTexture}
 */
export function createProceduralCanvasTexture(size, drawFn, pixelated = false, anisotropy = 2) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingEnabled = !pixelated;
    drawFn(ctx, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (pixelated) {
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
  } else {
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = Math.max(1, Math.floor(safeFinite(anisotropy, 2)));
  }
  tex.needsUpdate = true;
  return tex;
}

/* ============================================================================
 * 3. 初代忠実 地形・扉・地下階段・サドンデス赤警告枠 テクスチャ工場
 * ========================================================================== */

/**
 * 初代グレー立体ベベルハードブロック用テクスチャ生成（64x64）
 * @param {number} [wallHex=0x9ea8b4]
 * @returns {THREE.CanvasTexture}
 */
export function getHardWallTexture(wallHex = 0x9ea8b4) {
  const safeHex = Number.isFinite(wallHex) ? (wallHex >>> 0) : 0x9ea8b4;
  return getSharedTexture(`tex_hard_wall_${safeHex}`, () =>
    createProceduralCanvasTexture(64, (ctx, s) => {
      const baseCss = hexToCssShaded(safeHex, 1.0, 0);
      const hiOuter = hexToCssShaded(safeHex, 1.28, 36);
      const hiInner = hexToCssShaded(safeHex, 1.14, 16);
      const shInner = hexToCssShaded(safeHex, 0.62, 0);
      const shOuter = '#1e293b';

      // ベース面
      ctx.fillStyle = baseCss;
      ctx.fillRect(0, 0, s, s);

      // 左上斜め白ハイライトベベル（初代FC特有の立体額縁）
      ctx.fillStyle = hiOuter;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(s, 0);
      ctx.lineTo(s - 9, 9);
      ctx.lineTo(9, 9);
      ctx.lineTo(9, s - 9);
      ctx.lineTo(0, s);
      ctx.closePath();
      ctx.fill();

      // 右下斜め濃影ベベル
      ctx.fillStyle = shInner;
      ctx.beginPath();
      ctx.moveTo(s, 0);
      ctx.lineTo(s, s);
      ctx.lineTo(0, s);
      ctx.lineTo(9, s - 9);
      ctx.lineTo(s - 9, s - 9);
      ctx.lineTo(s - 9, 9);
      ctx.closePath();
      ctx.fill();

      // 内側フラット石板＋極細エッジ引き締め
      ctx.fillStyle = baseCss;
      ctx.fillRect(9, 9, s - 18, s - 18);

      ctx.strokeStyle = hiInner;
      ctx.lineWidth = 2;
      ctx.strokeRect(10, 10, s - 20, s - 20);

      // 外周の黒締めフレーム（隣ブロックとの境界を鮮明化）
      ctx.strokeStyle = shOuter;
      ctx.lineWidth = 2;
      ctx.strokeRect(1, 1, s - 2, s - 2);
    }, false)
  );
}

/**
 * 元祖ボンバーマン準拠：完全整数・左右対称の立体3段ソフトレンガ用テクスチャ生成（64x64・通常ウォームストーン／崩壊段階1 赤熱レンガ）
 * - 通常時（cracked = false）：外周各 1px＋内側 2px チャコール目地（#3b424e）の落ち着いたウォームストーン3段レンガ
 * - 崩壊段階1（cracked = true）：初代FC実機動画忠実の「真っ赤〜赤橙に焼けた3段赤熱レンガ」（灼熱濃赤茶目地 #7f1d1d＋赤熱面 #ef4444/#f97316＋黄橙熱ハイライト）
 * @param {number} [brickHex=0xb4b0a8]
 * @param {boolean} [cracked=false]
 * @returns {THREE.CanvasTexture}
 */
export function getSoftBrickTexture(brickHex = 0xb4b0a8, cracked = false) {
  const safeHex = Number.isFinite(brickHex) ? (brickHex >>> 0) : 0xb4b0a8;
  const key = cracked ? 'tex_soft_brick_redhot_v1' : `tex_soft_brick_warm_${safeHex}_norm`;
  return getSharedTexture(key, () =>
    createProceduralCanvasTexture(64, (ctx, s) => {
      // 完全整数・上下左右対称の3段違いレンガ配列（縦: 1+19+2+20+2+19+1=64 / 横: 1+30+2+30+1=64, 1+14+2+30+2+14+1=64）
      const rows = [
        { y: 1,  h: 19, cols: [[1, 30], [33, 30]] },
        { y: 22, h: 20, cols: [[1, 14], [17, 30], [49, 14]] },
        { y: 44, h: 19, cols: [[1, 30], [33, 30]] }
      ];

      if (cracked) {
        // 初代FC実機動画忠実：真っ赤〜赤橙に焼けた3段赤熱レンガ（段階1）
        ctx.fillStyle = '#7f1d1d';
        ctx.fillRect(0, 0, s, s);

        for (let r = 0; r < rows.length; r++) {
          const row = rows[r];
          for (let c = 0; c < row.cols.length; c++) {
            const [bx, bw] = row.cols[c];

            // 赤熱レッドベース面
            ctx.fillStyle = '#ef4444';
            ctx.fillRect(bx, row.y, bw, row.h);

            // 中央の赤熱オレンジ熱帯
            if (bw > 4 && row.h > 6) {
              ctx.fillStyle = '#f97316';
              ctx.fillRect(bx + 2, row.y + 3, bw - 4, row.h - 6);
            }

            // 上縁 2px 灼熱イエロー＆オレンジの熱ハイライト
            ctx.fillStyle = '#fde047';
            ctx.fillRect(bx, row.y, bw, 1);
            ctx.fillStyle = '#fb923c';
            ctx.fillRect(bx, row.y + 1, bw, 1);

            // 下縁 1px 深紅シャドウ
            ctx.fillStyle = '#b91c1c';
            ctx.fillRect(bx, row.y + row.h - 1, bw, 1);
          }
        }
        return;
      }

      const mortar = '#3b424e';
      const faceMain = hexToCssShaded(safeHex, 1.0, 0);
      const faceHi = hexToCssShaded(safeHex, 1.06, 10);
      const faceSh = hexToCssShaded(safeHex, 0.84, 0);

      // 落ち着いたチャコール目地ベース（外周各 1px・内側目地 2px の厳密整数グリッド）
      ctx.fillStyle = mortar;
      ctx.fillRect(0, 0, s, s);

      for (let r = 0; r < rows.length; r++) {
        const row = rows[r];
        for (let c = 0; c < row.cols.length; c++) {
          const [bx, bw] = row.cols[c];
          // 落ち着いたウォームストーン単色面
          ctx.fillStyle = faceMain;
          ctx.fillRect(bx, row.y, bw, row.h);

          // 上縁 1px 控えめハイライト（白飛びゼロ）
          ctx.fillStyle = faceHi;
          ctx.fillRect(bx, row.y, bw, 1);

          // 下縁 1px ソフト影（目地との自然な立体段差）
          ctx.fillStyle = faceSh;
          ctx.fillRect(bx, row.y + row.h - 1, bw, 1);
        }
      }
    }, false)
  );
}

/**
 * 初代FC実機動画忠実：ソフトレンガ崩壊段階2用の透過ドット抜き破片テクスチャ生成（64x64・NearestFilter・カットアウト対応）
 * - 赤・朱・橙・黄の四角い崩れ破片＆火の粉ドットを配置し、隙間を完全透過にすることで
 *   alphaTest: 0.45 描画時に下の隠しアイテムや出口の扉が破片の隙間から自然に透けて見える
 * @returns {THREE.CanvasTexture}
 */
export function getSoftBrickShatterTexture() {
  return getSharedTexture('tex_soft_brick_shatter_64', () =>
    createProceduralCanvasTexture(64, (ctx, s) => {
      ctx.clearRect(0, 0, s, s);

      // [x, y, w, h, mainColor, hotHighlightColor]（4pxグリッド基準の決定論的ドット破片配置）
      const fragments = [
        // 上段散開破片
        [4,  3,  8, 6, '#ef4444', '#fde047'],
        [18, 5,  6, 6, '#f97316', '#fef08a'],
        [30, 2,  8, 5, '#dc2626', '#fb923c'],
        [44, 5,  6, 6, '#f97316', '#fde047'],
        [54, 4,  7, 6, '#ef4444', '#fb923c'],

        // 上中段破片
        [2,  14, 7, 7, '#f97316', '#fde047'],
        [14, 15, 9, 7, '#ef4444', '#fef08a'],
        [28, 13, 8, 8, '#facc15', '#ffffff'],
        [41, 15, 9, 7, '#ef4444', '#fde047'],
        [55, 14, 7, 7, '#dc2626', '#fb923c'],

        // 中央コア火の粉＆破片
        [7,  26, 8, 8, '#dc2626', '#fb923c'],
        [20, 25, 9, 9, '#f97316', '#fef08a'],
        [35, 25, 9, 9, '#ef4444', '#fef08a'],
        [49, 26, 8, 8, '#f97316', '#fde047'],

        // 下中段破片
        [3,  39, 7, 7, '#ef4444', '#fb923c'],
        [15, 38, 8, 8, '#facc15', '#ffffff'],
        [28, 40, 8, 7, '#ef4444', '#fde047'],
        [41, 38, 8, 8, '#f97316', '#fef08a'],
        [54, 39, 7, 7, '#ef4444', '#fb923c'],

        // 下段散開破片
        [5,  52, 8, 6, '#f97316', '#fde047'],
        [19, 53, 6, 6, '#dc2626', '#fb923c'],
        [31, 51, 7, 6, '#f97316', '#fef08a'],
        [43, 53, 6, 6, '#ef4444', '#fde047'],
        [53, 52, 7, 6, '#dc2626', '#fb923c']
      ];

      for (let i = 0; i < fragments.length; i++) {
        const [fx, fy, fw, fh, mainCol, hiCol] = fragments[i];
        ctx.fillStyle = mainCol;
        ctx.fillRect(fx, fy, fw, fh);

        // 各破片内の熱い芯ハイライト
        if (fw >= 6 && fh >= 6) {
          ctx.fillStyle = hiCol;
          ctx.fillRect(fx + 1, fy + 1, Math.max(2, fw - 3), 2);
        }
      }
    }, true)
  );
}

/**
 * 初代FC実機忠実：赤茶6パネルクラシック木製ドア用テクスチャ生成（64x64・SRGBColorSpace）
 * @returns {THREE.CanvasTexture}
 */
export function getClassicDoorTexture() {
  return getSharedTexture('tex_classic_door_6panel', () =>
    createProceduralCanvasTexture(64, (ctx, s) => {
      // 外周こげ茶木枠フレーム
      ctx.fillStyle = '#3b1502';
      ctx.fillRect(0, 0, s, s);

      // 赤茶ベース木板（初代FC版ブリックブラウン準拠）
      ctx.fillStyle = '#a24c1e';
      ctx.fillRect(4, 4, s - 8, s - 8);

      // 外枠内側ハイライト
      ctx.fillStyle = '#c86c34';
      ctx.fillRect(4, 4, s - 8, 2);
      ctx.fillRect(4, 4, 2, s - 8);

      // 6パネル彫り枠（2列 × 3段の初代クラシック扉意匠）
      const panelXs = [8, 35];
      const panelYs = [8, 26, 44];
      const pw = 21;
      const ph = 13;

      for (let r = 0; r < panelYs.length; r++) {
        for (let c = 0; c < panelXs.length; c++) {
          const px = panelXs[c];
          const py = panelYs[r];

          // パネル溝影（左上暗く・右下明るくして彫り込み立体感）
          ctx.fillStyle = '#5a2107';
          ctx.fillRect(px, py, pw, ph);

          ctx.fillStyle = '#c86c34';
          ctx.fillRect(px + 1, py + ph - 2, pw - 1, 2);
          ctx.fillRect(px + pw - 2, py + 1, 2, ph - 1);

          // パネル内面
          ctx.fillStyle = '#8b3c14';
          ctx.fillRect(px + 2, py + 2, pw - 4, ph - 4);
        }
      }

      // クラシック真鍮ノブ（右側中央）
      ctx.fillStyle = '#3b1502';
      ctx.fillRect(50, 29, 8, 8);
      ctx.fillStyle = '#facc15';
      ctx.fillRect(51, 30, 6, 6);
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(52, 31, 2, 2);
    }, false)
  );
}

/**
 * 案B2開錠時出現：クラシック石造り地下階段用テクスチャ生成（64x64・SRGBColorSpace）
 * @returns {THREE.CanvasTexture}
 */
export function getClassicDoorStairsTexture() {
  return getSharedTexture('tex_classic_door_stairs', () =>
    createProceduralCanvasTexture(64, (ctx, s) => {
      // 深い地下空間ベース
      ctx.fillStyle = '#120d0a';
      ctx.fillRect(0, 0, s, s);

      // 左右の石造り側壁枠
      ctx.fillStyle = '#473d36';
      ctx.fillRect(0, 0, 7, s);
      ctx.fillRect(s - 7, 0, 7, s);
      ctx.fillStyle = '#6b5e54';
      ctx.fillRect(6, 0, 2, s);
      ctx.fillRect(s - 8, 0, 2, s);

      // 手前（下）から奥（上）へ降りていく5段のクラシック石階段（奥ほど暗く奥行きを強調）
      const stepColors = ['#c8bfb2', '#a89f91', '#847b6e', '#5d554b', '#362f29'];
      const stepHi = ['#eae3d8', '#c9c0b3', '#a3998b', '#786e62', '#4c433b'];
      const stepCount = stepColors.length;
      const startY = 8;
      const stepH = 10;

      for (let i = 0; i < stepCount; i++) {
        // 下側（手前）を明るく、上側（奥・地下深部）を暗く描画
        const colorIdx = (stepCount - 1) - i;
        const y = startY + i * stepH;
        ctx.fillStyle = stepColors[colorIdx];
        ctx.fillRect(8, y, s - 16, stepH - 2);

        // 各段の踏み面エッジハイライト
        ctx.fillStyle = stepHi[colorIdx];
        ctx.fillRect(8, y, s - 16, 2);

        // 段差の濃い影線
        ctx.fillStyle = '#1a1410';
        ctx.fillRect(8, y + stepH - 2, s - 16, 2);
      }

      // 最奥の地下入口の暗がり＆ほのかな暖色ガイド縁
      ctx.fillStyle = '#0c0806';
      ctx.fillRect(8, 0, s - 16, startY);
      ctx.strokeStyle = '#3b1502';
      ctx.lineWidth = 3;
      ctx.strokeRect(1.5, 1.5, s - 3, s - 3);
    }, false)
  );
}

/**
 * 案C開錠専用：128x128 高コントラスト地下階段テクスチャ生成（SRGBColorSpace・異方性フィルタ 4x）
 * - 実機 32x32px 縮小サイズでも「下へ降りる地下階段」と 0.1 秒で判別できる超高コントラスト仕様
 * - 上端 25% の漆黒地下入口 ＋ 手前から奥へ明度を落としたくっきり5段ステップ ＋ 4px濃黒段差ライン ＋ 明るい左右石壁＆ゴールド外枠
 * @returns {THREE.CanvasTexture}
 */
export function getClassicDoorOpenStairsTexture() {
  return getSharedTexture('tex_classic_door_open_stairs_128', () =>
    createProceduralCanvasTexture(128, (ctx, s) => {
      // 1) 深い地下空間ベース（漆黒）
      ctx.fillStyle = '#090705';
      ctx.fillRect(0, 0, s, s);

      // 2) 左右の明るい石造り側壁エッジ（緑床・白レンガの中で降り口をくっきり縁取り）
      const wallW = 12;
      const innerL = 6 + wallW;
      const innerR = s - 6 - wallW;
      const innerW = innerR - innerL;

      ctx.fillStyle = '#857d75';
      ctx.fillRect(6, 6, wallW, s - 12);
      ctx.fillRect(innerR, 6, wallW, s - 12);

      // 石壁の内側縁ハイライト（階段の両脇を明るく強調）
      ctx.fillStyle = '#fef3c7';
      ctx.fillRect(innerL - 3, 6, 3, s - 12);
      ctx.fillRect(innerR, 6, 3, s - 12);

      // 石壁の水平ブロック目地（クラシック石造り表現）
      ctx.fillStyle = '#292524';
      for (let sy = 26; sy < s - 10; sy += 22) {
        ctx.fillRect(6, sy, wallW - 3, 2);
        ctx.fillRect(innerR + 3, sy, wallW - 3, 2);
      }

      // 3) 最奥（上端 25%：y = 6..32）漆黒の地下入口空間
      const startY = 32;
      ctx.fillStyle = '#090705';
      ctx.fillRect(innerL, 6, innerW, startY - 6);

      // 4) くっきり5段のクラシック石階段（上＝奥ほど暗く、下＝手前ほど明るくクリーム白〜黄金へ）
      //    配列は [最奥5段目(上) .. 最手前1段目(下)] の順
      const stepFills = ['#635c55', '#968c7f', '#d1c2a3', '#f6dc93', '#fffbeb'];
      const stepHighlights = ['#8f867c', '#c7bcb0', '#efe4cc', '#fef3c7', '#ffffff'];
      const stepCount = stepFills.length;
      const stepH = 18; // 5段 × 18px = 90px (y: 32..122)

      for (let i = 0; i < stepCount; i++) {
        const y = startY + i * stepH;

        // 上側 4px の太め濃黒段差ライン（蹴上げ影：32px 縮小時の縞視認性を最大化）
        ctx.fillStyle = '#090705';
        ctx.fillRect(innerL, y, innerW, 4);

        // 踏み面本体（14px）
        ctx.fillStyle = stepFills[i];
        ctx.fillRect(innerL, y + 4, innerW, stepH - 4);

        // 踏み面エッジの明るいハイライト（3px）
        ctx.fillStyle = stepHighlights[i];
        ctx.fillRect(innerL, y + 4, innerW, 3);
      }

      // 階段両脇の縦方向アンビエント影（床下へ掘り込まれた立体感）
      ctx.fillStyle = 'rgba(9, 7, 5, 0.34)';
      ctx.fillRect(innerL, startY, 4, s - 6 - startY);
      ctx.fillRect(innerR - 4, startY, 4, s - 6 - startY);

      // 5) 外周の明るいゴールド枠＋最外周濃黒締め
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 4;
      ctx.strokeRect(4, 4, s - 8, s - 8);

      ctx.strokeStyle = '#fef9c3';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(3, s - 3);
      ctx.lineTo(3, 3);
      ctx.lineTo(s - 3, 3);
      ctx.stroke();

      ctx.strokeStyle = '#1c140d';
      ctx.lineWidth = 2;
      ctx.strokeRect(1, 1, s - 2, s - 2);
    }, false, 4)
  );
}

/**
 * マルチ・サドンデス プレッシャーブロック落下予告用 赤警告枠テクスチャ（32x32）
 * @returns {THREE.CanvasTexture}
 */
export function getPressureWarningTexture() {
  return getSharedTexture('tex_pressure_warn', () =>
    createProceduralCanvasTexture(32, (ctx, s) => {
      ctx.clearRect(0, 0, s, s);
      // 半透明赤ベース
      ctx.fillStyle = 'rgba(239, 68, 68, 0.24)';
      ctx.fillRect(2, 2, s - 4, s - 4);
      // 鮮烈赤枠
      ctx.strokeStyle = '#ff3b30';
      ctx.lineWidth = 3;
      ctx.strokeRect(2, 2, s - 4, s - 4);
      // 中央の警戒クロス
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(8, 8);
      ctx.lineTo(s - 8, s - 8);
      ctx.moveTo(s - 8, 8);
      ctx.lineTo(8, s - 8);
      ctx.stroke();
    }, true)
  );
}