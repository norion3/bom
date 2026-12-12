/**
 * textures.js
 * @version v1.0 (Three.js Single Entry, Shared Texture Cache & Terrain/Door/Warning Procedural Textures - Refactor Phase RF3)
 * @changes
 *   - materials.js (v2.6) から Three.js 単一エントリ（THREE）、共有プロシージャル CanvasTexture キャッシュ＆保護集合（sharedTexturesSet / getSharedTexture / markSharedTexturesForRestore）、および共通描画ヘルパー（hexToCssShaded / createProceduralCanvasTexture）を独立モジュールへ新規分離
 *   - 地形・扉・階段・サドンデス警告枠の共有プロシージャルテクスチャ5種（getHardWallTexture / getSoftBrickTexture / getClassicDoorTexture / getClassicDoorStairsTexture / getPressureWarningTexture）を materials.js (v2.6) から 1 ピクセルも改変せず完全抽出（純粋構造リファクタリング）
 *
 * @history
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
 * 元祖ボンバーマン準拠：シンプル・フラット3段グレーソフトレンガ用テクスチャ生成（64x64・通常／ひび割れ崩壊対応）
 * - 4辺の過剰ベベルや細かな影を撤廃し、均一な 4px くっきり黒目地＋フラット単色面＋上縁 2px の極控えめハイライトのみで構成
 * @param {number} [brickHex=0xc4c8ce]
 * @param {boolean} [cracked=false]
 * @returns {THREE.CanvasTexture}
 */
export function getSoftBrickTexture(brickHex = 0xc4c8ce, cracked = false) {
  const safeHex = Number.isFinite(brickHex) ? (brickHex >>> 0) : 0xc4c8ce;
  const key = `tex_soft_brick_simple_${safeHex}_${cracked ? 'crk' : 'norm'}`;
  return getSharedTexture(key, () =>
    createProceduralCanvasTexture(64, (ctx, s) => {
      const mortar = '#14181f';
      const faceMain = cracked ? hexToCssShaded(safeHex, 1.12, 20) : hexToCssShaded(safeHex, 1.0, 0);
      const faceHi = cracked ? '#ffffff' : hexToCssShaded(safeHex, 1.10, 12);

      // 均一な濃黒目地ベース（隣接ブロック境界も含め厳密 4px 目地）
      ctx.fillStyle = mortar;
      ctx.fillRect(0, 0, s, s);

      // 元祖FC版そのままの3段違いレンガ配列（上段2枚・中段3枚・下段2枚・全目地 4px）
      const rows = [
        { y: 2,  h: 17, cols: [[2, 28], [34, 28]] },
        { y: 23, h: 18, cols: [[2, 12], [18, 28], [50, 12]] },
        { y: 45, h: 17, cols: [[2, 28], [34, 28]] }
      ];

      for (let r = 0; r < rows.length; r++) {
        const row = rows[r];
        for (let c = 0; c < row.cols.length; c++) {
          const [bx, bw] = row.cols[c];
          // フラット単色グレー面
          ctx.fillStyle = faceMain;
          ctx.fillRect(bx, row.y, bw, row.h);

          // 上縁のみの控えめな 2px ハイライト1本（白ギラつき・ゴチャつきゼロ）
          ctx.fillStyle = faceHi;
          ctx.fillRect(bx, row.y, bw, 2);
        }
      }

      // ひび割れ崩壊フェーズ用の亀裂＆フラッシュオーバーレイ
      if (cracked) {
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(10, 6);
        ctx.lineTo(26, 22);
        ctx.lineTo(20, 38);
        ctx.lineTo(38, 56);
        ctx.moveTo(52, 10);
        ctx.lineTo(36, 28);
        ctx.lineTo(44, 44);
        ctx.moveTo(26, 22);
        ctx.lineTo(44, 26);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(255, 251, 235, 0.72)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(12, 6);
        ctx.lineTo(28, 22);
        ctx.lineTo(22, 38);
        ctx.stroke();
      }
    }, false)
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