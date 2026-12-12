/**
 * materials.js
 * @version v2.6 (128x128 High-Res Full-Color Vector Item/Secret Panels, Classic Simple 3-Row Flat Soft Brick & Slim Oval Aura Fit - Phase P3)
 * @changes
 *   - 通常パワーアップパネル8種（FIRE / BOMB / SPEED / REMOTE / WALLPASS / BOMBPASS / FIREMAN / PERFECT）およびシークレットボーナス6種（B MARK / GODDESS / FIZZ CAN / RETRO PAD / DEV STAR / MASTER CROWN）を、従来の 16x16 黒単色ドット絵からネット確認済み公式モチーフの 128x128 高精細フルカラー Canvas2D ベクターアイコン（主輪郭 5〜6px・図柄占有 76%+・SRGBColorSpace・ミップマップ＆異方性フィルタ 4x・共有保護・軽量2メッシュ維持）へ刷新
 *   - getSoftBrickTexture() / getSoftBrickMaterial() / createSoftBrickMesh() を元祖ボンバーマン準拠のシンプル・フラット3段グレーレンガ（4辺過剰ベベル撤去・4px くっきり均一黒目地・上縁 2px 控えめハイライト1本・マット質感 roughness 0.90 / metalness 0.02・既定色 0xc4c8ce・ひび割れ崩壊版連動）へ刷新
 *   - createPlayerAuraMesh() を新ロボスケール 0.280 向けの是正仕様（半径 0.56 維持＋縦長スリム楕円 scale(0.92, 1.16, 0.92)・中心高さ y = 0.58）へ整合し、壁貫通と顔遮蔽を防止
 *   - 上記3点以外の全キャッシュ・ハード壁・案B2開閉木製ドア＆地下階段・プレッシャーブロック・初代ギザギザ十字爆風・爆弾・ターゲットリング・かわいい敵8種・新4色ロボ着色・AnimController は v2.5 のまま 100% 維持
 *
 * @history
 *   - v2.5 (Phase G1): 出口の扉から緑光柱・SFリング・緑発光を完全撤去し、初代赤茶6パネル木製ドアテクスチャ＋クラシック石造り地下階段テクスチャおよび奥側ヒンジ開閉構造（door-leaf-pivot: 0 ↔ -1.18 rad）へ刷新
 *   - v2.4 (Phase F5): 初代オマージュ 16x16 ドット絵シークレットボーナス6種パネル createSecretBonusMesh()（白パール地＋カラフルドット絵＋発光リム・SRGBColorSpace・NearestFilter・2メッシュ軽量）を追加
 *   - v2.3 (Phase C3): 共有プロシージャル CanvasTexture キャッシュ（SRGBColorSpace・markSharedTexturesForRestore）・初代ベベルハード壁・1メッシュ3段白灰レンガ（高さ 0.60u）＆ひび割れ崩壊マテリアル・初代木製縦格子ドア・添付画像忠実16x16ドット絵8種パネル・プレッシャーブロック赤警告枠＆落下ブロック（高さ 0.68u）・オーラ中心高さ 0.52 調整を実装
 *   - v2.2 (Phase V3): 初代ボンバーマン忠実 3D ギザギザ十字火炎（ExtrudeGeometry・上下対称不透明3層・全バリアント3メッシュ・det=+1 反転対応）・向き別微小Yオフセット・新4色ロボ emissiveIntensity 0.20 均一化を実装
 *   - v2.1 (Phase U2): ボンバーマン風3種切替式丸み3層十字爆風（中心ハブ＋衝撃リング／中間連続丸みビーム／先端丸み穂先チップ）および configureBlastMeshVariant() を実装
 *   - v2.0 (Phase 6): Three.js 単一エントリ・共有キャッシュ・disposeHierarchy・無改造 robo_model.glb 4色化＆3モーフ AnimController・かわいい敵8種・2層台座アイテム8種・爆弾/爆風/レンガ/扉工場を実装
 *
 * Tier 2 機構モジュール：Three.js 単一エントリ・GPUリソース共有キャッシュ・全3Dメッシュ生成工場
 */

import * as THREE from 'https://esm.sh/three@0.160.0';
import {
  DIRS_4,
  ROBOT_COLORS,
  ENEMY_TYPES,
  ENEMY_META,
  ITEM_TYPES,
  ITEM_META,
  SECRET_TYPES,
  SECRET_META,
  TILE_SIZE,
  clamp,
  safeFinite
} from './constants.js?v=1';

// 他モジュール（world.js / camera.js / entity.js / presentation.js 等）が必ず同一 Three.js インスタンスを共有するための再エクスポート
export { THREE };

/* ============================================================================
 * 1. 共有ジオメトリ・マテリアル・プロシージャルテクスチャキャッシュ（第5章 5.3 準拠）
 * ========================================================================== */

/** パラメータキー → 共有 Geometry */
const geometryCache = new Map();
/** パラメータキー → 共有 Material */
const materialCache = new Map();
/** パラメータキー → 共有 CanvasTexture */
const textureCache = new Map();

/** disposeHierarchy() で誤破棄しないよう保護する共有リソース集合 */
export const sharedGeometriesSet = new Set();
export const sharedMaterialsSet = new Set();
export const sharedTexturesSet = new Set();

/**
 * 共有ジオメトリをキャッシュ取得（未登録時のみ生成して sharedGeometriesSet へ登録）
 * @param {string} key キャッシュ一意キー
 * @param {() => THREE.BufferGeometry} factory 生成関数
 * @returns {THREE.BufferGeometry}
 */
export function getSharedGeometry(key, factory) {
  let geo = geometryCache.get(key);
  if (!geo) {
    geo = factory();
    geometryCache.set(key, geo);
    sharedGeometriesSet.add(geo);
  }
  return geo;
}

/**
 * 共有マテリアルをキャッシュ取得（未登録時のみ生成して sharedMaterialsSet へ登録）
 * @param {string} key キャッシュ一意キー
 * @param {() => THREE.Material} factory 生成関数
 * @returns {THREE.Material}
 */
export function getSharedMaterial(key, factory) {
  let mat = materialCache.get(key);
  if (!mat) {
    mat = factory();
    materialCache.set(key, mat);
    sharedMaterialsSet.add(mat);
  }
  return mat;
}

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

/**
 * よく使う BoxGeometry のパラメータキー共有取得
 * @param {number} w
 * @param {number} h
 * @param {number} d
 * @returns {THREE.BoxGeometry}
 */
export function getSharedBoxGeo(w, h, d) {
  const rw = Math.round(safeFinite(w, 1) * 1000);
  const rh = Math.round(safeFinite(h, 1) * 1000);
  const rd = Math.round(safeFinite(d, 1) * 1000);
  return getSharedGeometry(`box_${rw}_${rh}_${rd}`, () => new THREE.BoxGeometry(w, h, d));
}

/**
 * よく使う CylinderGeometry のパラメータキー共有取得
 * @param {number} rt
 * @param {number} rb
 * @param {number} h
 * @param {number} [seg=8]
 * @returns {THREE.CylinderGeometry}
 */
export function getSharedCylinderGeo(rt, rb, h, seg = 8) {
  const k = `cyl_${Math.round(rt * 1000)}_${Math.round(rb * 1000)}_${Math.round(h * 1000)}_${seg}`;
  return getSharedGeometry(k, () => new THREE.CylinderGeometry(rt, rb, h, seg));
}

/**
 * よく使う MeshStandardMaterial のキャッシュ取得
 * @param {string} key
 * @param {object} params
 * @returns {THREE.MeshStandardMaterial}
 */
export function getSharedStandardMat(key, params) {
  return getSharedMaterial(`std_${key}`, () => new THREE.MeshStandardMaterial(params));
}

/**
 * よく使う MeshBasicMaterial のキャッシュ取得
 * @param {string} key
 * @param {object} params
 * @returns {THREE.MeshBasicMaterial}
 */
export function getSharedBasicMat(key, params) {
  return getSharedMaterial(`bas_${key}`, () => new THREE.MeshBasicMaterial(params));
}

/**
 * 階層内の非共有ジオメトリ・マテリアル・テクスチャおよび InstancedMesh バッファを安全に解放（共有キャッシュは完全保護）
 * ステージ切替・エンティティ一括破棄時に呼び出すことで GPU メモリリークを防止
 * @param {THREE.Object3D|null|undefined} root
 */
export function disposeHierarchy(root) {
  if (!root || typeof root.traverse !== 'function') return;
  try {
    root.traverse((obj) => {
      if (obj.isInstancedMesh && typeof obj.dispose === 'function') {
        try {
          obj.dispose();
        } catch (_e) {}
      }
      if (obj.geometry && !sharedGeometriesSet.has(obj.geometry)) {
        try {
          obj.geometry.dispose();
        } catch (_e) {}
      }
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (let i = 0; i < mats.length; i++) {
          const m = mats[i];
          if (m && !sharedMaterialsSet.has(m)) {
            if (m.map && !sharedTexturesSet.has(m.map)) {
              try {
                m.map.dispose();
              } catch (_e) {}
            }
            try {
              m.dispose();
            } catch (_e) {}
          }
        }
      }
    });
  } catch (err) {
    console.warn('[Materials] disposeHierarchy error:', err);
  }
}

/* ============================================================================
 * 1.5 プロシージャル CanvasTexture 描画ヘルパー（初代忠実ブロック・扉＆階段・警告枠・128x128高精細8種＆隠れ6種）
 * ========================================================================== */

/**
 * 24bit HEX 数値から明るさ調整済み CSS rgb() 文字列を生成
 * @param {number} hex
 * @param {number} mul 乗算輝度係数
 * @param {number} [add=0] 加算オフセット
 * @returns {string}
 */
function hexToCssShaded(hex, mul = 1.0, add = 0) {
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
function createProceduralCanvasTexture(size, drawFn, pixelated = false, anisotropy = 2) {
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

/**
 * 初代グレー立体ベベルハードブロック用テクスチャ生成（64x64）
 * @param {number} wallHex
 * @returns {THREE.CanvasTexture}
 */
function getHardWallTexture(wallHex = 0x9ea8b4) {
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
function getSoftBrickTexture(brickHex = 0xc4c8ce, cracked = false) {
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
function getClassicDoorTexture() {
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
function getClassicDoorStairsTexture() {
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
function getPressureWarningTexture() {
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

/* ============================================================================
 * 1.6 128x128 高精細フルカラーベクター・パワーアップ8種 ＆ シークレット6種描画
 *     - 主輪郭線 5〜6px (#0f172a)・図柄占有率 76%+ で iPhone SE でも滲みゼロ＆0.1秒識別
 * ========================================================================== */

/**
 * 角丸矩形パスを描画する Canvas2D ヘルパー（iOS 古い WebKit でも roundRect 非依存で100%動作）
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x
 * @param {number} y
 * @param {number} w
 * @param {number} h
 * @param {number} r
 */
function traceRoundedRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

/**
 * 4芒星のキラキラ閃光を描く Canvas2D ヘルパー
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} cx
 * @param {number} cy
 * @param {number} outerR
 * @param {number} innerR
 * @param {string} fillStyle
 */
function drawSparkleStar4(ctx, cx, cy, outerR, innerR, fillStyle) {
  ctx.save();
  ctx.fillStyle = fillStyle;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const rad = i % 2 === 0 ? outerR : innerR;
    const ang = (i * Math.PI) / 4;
    const px = cx + Math.cos(ang) * rad;
    const py = cy + Math.sin(ang) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * 128x128 パネル共通の立体ベベル背景ベースを描画
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} s
 * @param {'gold'|'cyan'|'navy'|'pearl'} styleKind
 */
function drawHighResPanelFrame(ctx, s, styleKind) {
  // 外周濃黒締め枠（4px）
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, s, s);

  let topCol = '#fef08a';
  let botCol = '#eab308';
  let hiBevel = '#fffbeb';
  let shBevel = '#b45309';

  if (styleKind === 'cyan') {
    topCol = '#e0f2fe';
    botCol = '#7dd3fc';
    hiBevel = '#ffffff';
    shBevel = '#0284c7';
  } else if (styleKind === 'navy') {
    topCol = '#1e3a8a';
    botCol = '#0f172a';
    hiBevel = '#60a5fa';
    shBevel = '#172554';
  } else if (styleKind === 'pearl') {
    topCol = '#ffffff';
    botCol = '#e2e8f0';
    hiBevel = '#ffffff';
    shBevel = '#94a3b8';
  }

  // ベベルハイライト（左上）
  ctx.fillStyle = hiBevel;
  ctx.beginPath();
  ctx.moveTo(4, 4);
  ctx.lineTo(s - 4, 4);
  ctx.lineTo(s - 10, 10);
  ctx.lineTo(10, 10);
  ctx.lineTo(10, s - 10);
  ctx.lineTo(4, s - 4);
  ctx.closePath();
  ctx.fill();

  // ベベル影（右下）
  ctx.fillStyle = shBevel;
  ctx.beginPath();
  ctx.moveTo(s - 4, 4);
  ctx.lineTo(s - 4, s - 4);
  ctx.lineTo(4, s - 4);
  ctx.lineTo(10, s - 10);
  ctx.lineTo(s - 10, s - 10);
  ctx.lineTo(s - 10, 10);
  ctx.closePath();
  ctx.fill();

  // 内側グラデーション面（10..118 = 108px）
  const bgGrad = ctx.createLinearGradient(0, 10, 0, s - 10);
  bgGrad.addColorStop(0, topCol);
  bgGrad.addColorStop(1, botCol);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(10, 10, s - 20, s - 20);
}

/**
 * 通常パワーアップ8種の 128x128 高精細フルカラーベクターテクスチャを生成・キャッシュ
 * @param {string} itemType
 * @returns {THREE.CanvasTexture}
 */
function getClassicItemPanelTexture(itemType) {
  const safeType = ITEM_META[itemType] ? itemType : ITEM_TYPES.FIRE;
  return getSharedTexture(`tex_item_panel_hd128_${safeType}`, () =>
    createProceduralCanvasTexture(128, (ctx, s) => {
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      if (safeType === ITEM_TYPES.BOMB) {
        // 1) 爆弾UP：クリームゴールド地 ＋ 艶あり濃紺ブラック爆弾 ＋ 銀口金 ＋ 赤黄星スパーク
        drawHighResPanelFrame(ctx, s, 'gold');

        // 導火線（斜め曲線）
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 10;
        ctx.beginPath();
        ctx.moveTo(74, 42);
        ctx.quadraticCurveTo(88, 22, 102, 24);
        ctx.stroke();
        ctx.strokeStyle = '#fef3c7';
        ctx.lineWidth = 5;
        ctx.stroke();

        // 口金（メタリックグレー）
        ctx.save();
        ctx.translate(72, 46);
        ctx.rotate(0.58);
        traceRoundedRect(ctx, -13, -10, 26, 16, 4);
        ctx.fillStyle = '#94a3b8';
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 5.5;
        ctx.stroke();
        ctx.restore();

        // 爆弾球体（艶あり濃紺ブラック）
        const bGrad = ctx.createRadialGradient(44, 62, 6, 56, 76, 42);
        bGrad.addColorStop(0, '#475569');
        bGrad.addColorStop(0.45, '#1e293b');
        bGrad.addColorStop(1, '#090d16');
        ctx.beginPath();
        ctx.arc(56, 76, 36, 0, Math.PI * 2);
        ctx.fillStyle = bGrad;
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 6;
        ctx.stroke();

        // 左上丸ハイライト
        ctx.fillStyle = '#f8fafc';
        ctx.beginPath();
        ctx.ellipse(42, 62, 10, 6.5, -0.65, 0, Math.PI * 2);
        ctx.fill();

        // 先端スパーク（赤×黄の星形火花）
        drawSparkleStar4(ctx, 102, 24, 18, 7.5, '#ef4444');
        drawSparkleStar4(ctx, 102, 24, 11, 4.5, '#fef08a');
        return;
      }

      if (safeType === ITEM_TYPES.FIRE) {
        // 2) 火力UP：クリームゴールド地 ＋ 公式モチーフ「にっこり顔付き3つ山メラメラ炎」
        drawHighResPanelFrame(ctx, s, 'gold');

        // 外炎（鮮やかな朱赤→オレンジ）
        const outerGrad = ctx.createLinearGradient(0, 14, 0, 114);
        outerGrad.addColorStop(0, '#ef4444');
        outerGrad.addColorStop(0.55, '#f97316');
        outerGrad.addColorStop(1, '#ea580c');
        ctx.beginPath();
        ctx.moveTo(64, 15);
        ctx.bezierCurveTo(79, 32, 80, 44, 86, 52);
        ctx.bezierCurveTo(96, 38, 103, 46, 103, 66);
        ctx.bezierCurveTo(105, 96, 88, 113, 64, 113);
        ctx.bezierCurveTo(40, 113, 23, 96, 25, 66);
        ctx.bezierCurveTo(25, 46, 33, 38, 42, 52);
        ctx.bezierCurveTo(48, 42, 50, 28, 64, 15);
        ctx.closePath();
        ctx.fillStyle = outerGrad;
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 6;
        ctx.stroke();

        // 内炎（明るい黄金イエロー）
        ctx.beginPath();
        ctx.moveTo(64, 42);
        ctx.bezierCurveTo(78, 56, 87, 68, 86, 84);
        ctx.bezierCurveTo(85, 100, 75, 107, 64, 107);
        ctx.bezierCurveTo(53, 107, 43, 100, 42, 84);
        ctx.bezierCurveTo(41, 68, 50, 56, 64, 42);
        ctx.closePath();
        ctx.fillStyle = '#fde047';
        ctx.fill();

        // にっこり顔（縦長黒目＋白ハイライト＋笑顔の口）
        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.ellipse(52, 74, 5.2, 8.5, 0, 0, Math.PI * 2);
        ctx.ellipse(76, 74, 5.2, 8.5, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(50.5, 70.5, 2.2, 0, Math.PI * 2);
        ctx.arc(74.5, 70.5, 2.2, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 4.5;
        ctx.beginPath();
        ctx.arc(64, 84, 11, 0.18 * Math.PI, 0.82 * Math.PI);
        ctx.stroke();
        return;
      }

      if (safeType === ITEM_TYPES.SPEED) {
        // 3) スピードUP：クリームゴールド地 ＋ 2輪付き青白ローラーシューズ ＋ スピード線
        drawHighResPanelFrame(ctx, s, 'gold');

        // 背後のスピード線（赤オレンジ）
        ctx.strokeStyle = '#ea580c';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(15, 42); ctx.lineTo(35, 42);
        ctx.moveTo(13, 56); ctx.lineTo(30, 56);
        ctx.moveTo(16, 70); ctx.lineTo(32, 70);
        ctx.stroke();

        // ブーツ本体（青×白ハイカット）
        ctx.beginPath();
        ctx.moveTo(46, 24);
        ctx.lineTo(78, 24);
        ctx.lineTo(76, 56);
        ctx.quadraticCurveTo(96, 58, 108, 70);
        ctx.quadraticCurveTo(114, 78, 108, 86);
        ctx.lineTo(34, 86);
        ctx.lineTo(38, 60);
        ctx.lineTo(44, 52);
        ctx.closePath();
        const shoeGrad = ctx.createLinearGradient(0, 24, 0, 86);
        shoeGrad.addColorStop(0, '#3b82f6');
        shoeGrad.addColorStop(0.55, '#2563eb');
        shoeGrad.addColorStop(1, '#1d4ed8');
        ctx.fillStyle = shoeGrad;
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 6;
        ctx.stroke();

        // 白履き口＆つま先＆赤ラインアクセント
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(48, 27, 27, 10);
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(38, 74, 68, 8);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(54, 46); ctx.lineTo(68, 46);
        ctx.moveTo(52, 56); ctx.lineTo(66, 56);
        ctx.stroke();

        // 前後2輪ローラー（オレンジ×黄ホイール）
        const wheelXs = [48, 92];
        for (let i = 0; i < wheelXs.length; i++) {
          const wx = wheelXs[i];
          ctx.beginPath();
          ctx.arc(wx, 99, 13.5, 0, Math.PI * 2);
          ctx.fillStyle = '#f97316';
          ctx.fill();
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 5.5;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(wx, 99, 5, 0, Math.PI * 2);
          ctx.fillStyle = '#fef08a';
          ctx.fill();
        }
        return;
      }

      if (safeType === ITEM_TYPES.REMOTE) {
        // 4) リモコン：アイスブルー地 ＋ 白＆濃グレー立体リモコン ＋ 赤起爆ボタン ＋ 電波アンテナ
        drawHighResPanelFrame(ctx, s, 'cyan');

        // 電波波紋アーク
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 5.5;
        ctx.beginPath();
        ctx.arc(64, 30, 15, Math.PI * 1.18, Math.PI * 1.82);
        ctx.stroke();
        ctx.strokeStyle = '#f97316';
        ctx.lineWidth = 4.5;
        ctx.beginPath();
        ctx.arc(64, 30, 26, Math.PI * 1.22, Math.PI * 1.78);
        ctx.stroke();

        // アンテナ棒
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.moveTo(64, 46);
        ctx.lineTo(64, 24);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(64, 24, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = '#ef4444';
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 3.5;
        ctx.stroke();

        // 本体ボディ（白×濃グレー）
        traceRoundedRect(ctx, 35, 44, 58, 69, 12);
        const bodyGrad = ctx.createLinearGradient(35, 44, 93, 113);
        bodyGrad.addColorStop(0, '#ffffff');
        bodyGrad.addColorStop(1, '#cbd5e1');
        ctx.fillStyle = bodyGrad;
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 6;
        ctx.stroke();

        // 内側ダークパネル
        traceRoundedRect(ctx, 43, 52, 42, 53, 6);
        ctx.fillStyle = '#334155';
        ctx.fill();

        // 中央の大きな赤い起爆ボタン
        ctx.beginPath();
        ctx.arc(64, 71, 14, 0, Math.PI * 2);
        ctx.fillStyle = '#ef4444';
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 4.5;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(59, 66, 4, 0, Math.PI * 2);
        ctx.fillStyle = '#fecaca';
        ctx.fill();

        // 下部スイッチLED 2個
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(49, 93, 12, 6);
        ctx.fillStyle = '#facc15';
        ctx.fillRect(67, 93, 12, 6);
        return;
      }

      if (safeType === ITEM_TYPES.WALLPASS) {
        // 5) 壁通過：アイスブルー地 ＋ 灰レンガ壁のシルエット ＋ 発光ホワイト＆シアンキャラがすり抜ける図柄
        drawHighResPanelFrame(ctx, s, 'cyan');

        // 左半分：シンプルな灰レンガ壁ブロック
        traceRoundedRect(ctx, 18, 22, 54, 84, 6);
        ctx.fillStyle = '#94a3b8';
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 5.5;
        ctx.stroke();

        // レンガ目地ライン（3段）
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(18, 50); ctx.lineTo(72, 50);
        ctx.moveTo(18, 78); ctx.lineTo(72, 78);
        ctx.moveTo(45, 22); ctx.lineTo(45, 50);
        ctx.moveTo(32, 50); ctx.lineTo(32, 78);
        ctx.moveTo(58, 50); ctx.lineTo(58, 78);
        ctx.moveTo(45, 78); ctx.lineTo(45, 106);
        ctx.stroke();

        // 右へすり抜ける発光ボンバーマンシルエット（白＋シアンオーラ）
        ctx.fillStyle = 'rgba(56, 189, 248, 0.55)';
        ctx.beginPath();
        ctx.arc(76, 44, 21, 0, Math.PI * 2);
        ctx.fill();

        // すり抜け矢印（シアン発光）
        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.moveTo(52, 68);
        ctx.lineTo(108, 68);
        ctx.moveTo(96, 56);
        ctx.lineTo(110, 68);
        ctx.lineTo(96, 80);
        ctx.stroke();

        // キャラ頭部＆胴体（くっきり白＋濃黒輪郭）
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 5.5;
        ctx.beginPath();
        ctx.arc(82, 44, 16, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        traceRoundedRect(ctx, 68, 60, 28, 32, 10);
        ctx.fillStyle = '#38bdf8';
        ctx.fill();
        ctx.stroke();

        // キャラの目（右向き進行）
        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.arc(88, 43, 3.2, 0, Math.PI * 2);
        ctx.fill();
        return;
      }

      if (safeType === ITEM_TYPES.BOMBPASS) {
        // 6) 爆弾通過：アイスブルー地 ＋ シアンオーラ爆弾 ＋ 左右に駆け抜ける高速ダッシュ線4本
        drawHighResPanelFrame(ctx, s, 'cyan');

        // 背後シアン透過オーラ
        ctx.beginPath();
        ctx.arc(76, 70, 38, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(14, 165, 233, 0.34)';
        ctx.fill();

        // 爆弾本体（右側寄り・半透過感のある濃青黒）
        ctx.beginPath();
        ctx.arc(76, 72, 29, 0, Math.PI * 2);
        ctx.fillStyle = '#1e293b';
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 6;
        ctx.stroke();

        // 爆弾口金＆小さな導火線
        ctx.fillStyle = '#94a3b8';
        ctx.fillRect(68, 35, 16, 10);
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 4.5;
        ctx.strokeRect(68, 35, 16, 10);

        ctx.fillStyle = '#e0f2fe';
        ctx.beginPath();
        ctx.arc(66, 62, 6, 0, Math.PI * 2);
        ctx.fill();

        // 左側から爆弾を貫通する鮮やかな高速ダッシュ線4本（白縁＋鮮烈シアン）
        const dashLines = [
          [16, 46, 74],
          [14, 62, 96],
          [18, 78, 94],
          [16, 94, 72]
        ];
        for (let i = 0; i < dashLines.length; i++) {
          const [x1, ly, x2] = dashLines[i];
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 10;
          ctx.beginPath();
          ctx.moveTo(x1, ly);
          ctx.lineTo(x2, ly);
          ctx.stroke();

          ctx.strokeStyle = i % 2 === 0 ? '#38bdf8' : '#fef08a';
          ctx.lineWidth = 5;
          ctx.beginPath();
          ctx.moveTo(x1, ly);
          ctx.lineTo(x2, ly);
          ctx.stroke();
        }
        return;
      }

      if (safeType === ITEM_TYPES.FIREMAN) {
        // 7) ファイヤーマン：アイスブルー地 ＋ 燃え盛る赤橙炎アーチ ＋ 炎を弾き返す青白耐火シールド
        drawHighResPanelFrame(ctx, s, 'cyan');

        // 周囲を囲む炎アーチ（赤→橙→黄）
        const flameGrad = ctx.createLinearGradient(0, 16, 0, 112);
        flameGrad.addColorStop(0, '#ef4444');
        flameGrad.addColorStop(0.55, '#f97316');
        flameGrad.addColorStop(1, '#facc15');
        ctx.beginPath();
        ctx.moveTo(64, 15);
        ctx.lineTo(79, 34);
        ctx.lineTo(104, 28);
        ctx.lineTo(100, 56);
        ctx.lineTo(114, 72);
        ctx.lineTo(98, 108);
        ctx.lineTo(30, 108);
        ctx.lineTo(14, 72);
        ctx.lineTo(28, 56);
        ctx.lineTo(24, 28);
        ctx.lineTo(49, 34);
        ctx.closePath();
        ctx.fillStyle = flameGrad;
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 5.5;
        ctx.stroke();

        // 中央の耐火シールド（鮮やかな青×白の盾・耐熱ベスト意匠）
        ctx.beginPath();
        ctx.moveTo(64, 34);
        ctx.lineTo(92, 46);
        ctx.lineTo(88, 80);
        ctx.quadraticCurveTo(84, 98, 64, 108);
        ctx.quadraticCurveTo(44, 98, 40, 80);
        ctx.lineTo(36, 46);
        ctx.closePath();
        const shieldGrad = ctx.createLinearGradient(36, 34, 92, 108);
        shieldGrad.addColorStop(0, '#ffffff');
        shieldGrad.addColorStop(0.45, '#38bdf8');
        shieldGrad.addColorStop(1, '#0284c7');
        ctx.fillStyle = shieldGrad;
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 6;
        ctx.stroke();

        // シールド中央の十字耐火マーク
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(59, 48, 10, 42);
        ctx.fillRect(46, 62, 36, 10);
        return;
      }

      // 8) パーフェクトマン：特別感のあるロイヤルネイビー地 ＋ 立体黄金「？」 ＋ 4つのキラキラ閃光スター
      drawHighResPanelFrame(ctx, s, 'navy');

      // 周囲4隅のキラキラ閃光スター
      drawSparkleStar4(ctx, 26, 28, 11, 4, '#ffffff');
      drawSparkleStar4(ctx, 102, 30, 12, 4.5, '#fef08a');
      drawSparkleStar4(ctx, 28, 98, 10, 3.8, '#38bdf8');
      drawSparkleStar4(ctx, 100, 96, 11, 4, '#ffffff');

      // 太く立体的な「？」マーク（濃黒縁取り＋黄金グラデ＋白ハイライト）
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 22;
      ctx.beginPath();
      ctx.arc(64, 46, 20, Math.PI * 1.02, Math.PI * 0.22, false);
      ctx.quadraticCurveTo(78, 68, 64, 72);
      ctx.lineTo(64, 80);
      ctx.stroke();

      const qGrad = ctx.createLinearGradient(0, 22, 0, 108);
      qGrad.addColorStop(0, '#fef08a');
      qGrad.addColorStop(0.5, '#facc15');
      qGrad.addColorStop(1, '#f97316');
      ctx.strokeStyle = qGrad;
      ctx.lineWidth = 12;
      ctx.beginPath();
      ctx.arc(64, 46, 20, Math.PI * 1.02, Math.PI * 0.22, false);
      ctx.quadraticCurveTo(78, 68, 64, 72);
      ctx.lineTo(64, 80);
      ctx.stroke();

      // 「？」のドット
      ctx.beginPath();
      ctx.arc(64, 101, 10, 0, Math.PI * 2);
      ctx.fillStyle = qGrad;
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 5;
      ctx.stroke();
    }, false, 4)
  );
}

/**
 * シークレットボーナス6種の 128x128 高精細フルカラーベクターテクスチャを生成・キャッシュ（白パール地＋カラフル図柄）
 * @param {string} secretType
 * @returns {THREE.CanvasTexture}
 */
function getSecretBonusPanelTexture(secretType) {
  const safeType = SECRET_META[secretType] ? secretType : SECRET_TYPES.B_MARK;
  return getSharedTexture(`tex_secret_panel_hd128_${safeType}`, () =>
    createProceduralCanvasTexture(128, (ctx, s) => {
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      drawHighResPanelFrame(ctx, s, 'pearl');

      if (safeType === SECRET_TYPES.B_MARK) {
        // 1) B MARK：赤×金の豪華立体エンブレム「B」
        traceRoundedRect(ctx, 20, 20, 88, 88, 16);
        const rGrad = ctx.createLinearGradient(20, 20, 108, 108);
        rGrad.addColorStop(0, '#f43f5e');
        rGrad.addColorStop(1, '#b91c1c');
        ctx.fillStyle = rGrad;
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 6;
        ctx.stroke();

        ctx.font = '900 72px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 8;
        ctx.strokeStyle = '#0f172a';
        ctx.strokeText('B', 64, 67);
        ctx.fillStyle = '#fde047';
        ctx.fillText('B', 64, 67);
        drawSparkleStar4(ctx, 96, 30, 10, 3.5, '#ffffff');
        return;
      }

      if (safeType === SECRET_TYPES.GODDESS) {
        // 2) GODDESS：黄金の女神像（後光付き）
        drawSparkleStar4(ctx, 64, 48, 42, 16, 'rgba(250, 204, 21, 0.35)');
        const gGrad = ctx.createLinearGradient(0, 18, 0, 112);
        gGrad.addColorStop(0, '#fef08a');
        gGrad.addColorStop(0.5, '#facc15');
        gGrad.addColorStop(1, '#d97706');

        // 台座
        traceRoundedRect(ctx, 30, 92, 68, 18, 5);
        ctx.fillStyle = '#b45309';
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 5.5;
        ctx.stroke();

        // ドレス胴体
        ctx.beginPath();
        ctx.moveTo(48, 52);
        ctx.lineTo(80, 52);
        ctx.lineTo(90, 92);
        ctx.lineTo(38, 92);
        ctx.closePath();
        ctx.fillStyle = gGrad;
        ctx.fill();
        ctx.stroke();

        // 広げた両腕
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 12;
        ctx.beginPath();
        ctx.moveTo(26, 46);
        ctx.quadraticCurveTo(64, 62, 102, 46);
        ctx.stroke();
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 6;
        ctx.stroke();

        // 頭部＆冠
        ctx.beginPath();
        ctx.arc(64, 38, 15, 0, Math.PI * 2);
        ctx.fillStyle = '#fde68a';
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 5.5;
        ctx.stroke();
        drawSparkleStar4(ctx, 64, 18, 11, 4, '#facc15');
        return;
      }

      if (safeType === SECRET_TYPES.FIZZ_CAN) {
        // 3) FIZZ CAN：水色＆白のソーダ缶＋しゅわしゅわ泡
        traceRoundedRect(ctx, 36, 24, 56, 84, 12);
        const cGrad = ctx.createLinearGradient(36, 0, 92, 0);
        cGrad.addColorStop(0, '#0284c7');
        cGrad.addColorStop(0.35, '#38bdf8');
        cGrad.addColorStop(0.65, '#bae6fd');
        cGrad.addColorStop(1, '#0369a1');
        ctx.fillStyle = cGrad;
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 6;
        ctx.stroke();

        // 缶トップ蓋
        ctx.fillStyle = '#cbd5e1';
        ctx.fillRect(42, 24, 44, 11);
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 4;
        ctx.strokeRect(42, 24, 44, 11);

        // 中央の白斜め帯＆赤波ライン
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(39, 52, 50, 26);
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(39, 61, 50, 8);

        // 泡バブル
        ctx.fillStyle = '#38bdf8';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 3.5;
        [[24, 38, 7], [104, 34, 8], [102, 56, 5.5]].forEach(([bx, by, br]) => {
          ctx.beginPath();
          ctx.arc(bx, by, br, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        });
        return;
      }

      if (safeType === SECRET_TYPES.RETRO_PAD) {
        // 4) RETRO PAD：赤×金×白の8bitコントローラ
        traceRoundedRect(ctx, 16, 36, 96, 56, 10);
        ctx.fillStyle = '#b91c1c';
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 6;
        ctx.stroke();

        // 内側ゴールドプレート
        traceRoundedRect(ctx, 24, 44, 80, 40, 5);
        ctx.fillStyle = '#facc15';
        ctx.fill();

        // 左十字キー
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(36, 51, 9, 26);
        ctx.fillRect(28, 59, 25, 9);

        // 中央セレクト／スタート
        ctx.fillStyle = '#334155';
        ctx.fillRect(57, 68, 12, 6);

        // 右AB丸ボタン（赤）
        [78, 94].forEach((bx) => {
          ctx.beginPath();
          ctx.arc(bx, 66, 7.5, 0, Math.PI * 2);
          ctx.fillStyle = '#ef4444';
          ctx.fill();
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 3.5;
          ctx.stroke();
        });
        return;
      }

      if (safeType === SECRET_TYPES.DEV_STAR) {
        // 5) DEV STAR：黄金の星＋クールなサングラス開発者バッジ
        ctx.beginPath();
        for (let i = 0; i < 10; i++) {
          const r = i % 2 === 0 ? 48 : 22;
          const a = -Math.PI * 0.5 + (i * Math.PI) / 5;
          const px = 64 + Math.cos(a) * r;
          const py = 66 + Math.sin(a) * r;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        const sGrad = ctx.createLinearGradient(0, 18, 0, 114);
        sGrad.addColorStop(0, '#fef08a');
        sGrad.addColorStop(0.55, '#facc15');
        sGrad.addColorStop(1, '#f97316');
        ctx.fillStyle = sGrad;
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 6;
        ctx.stroke();

        // クールな黒サングラス
        traceRoundedRect(ctx, 38, 54, 22, 16, 4);
        ctx.fillStyle = '#0f172a';
        ctx.fill();
        traceRoundedRect(ctx, 68, 54, 22, 16, 4);
        ctx.fill();
        ctx.fillRect(58, 58, 12, 5);
        // レンズ反射白線
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(42, 57, 7, 4);
        ctx.fillRect(72, 57, 7, 4);

        // ニヤリ笑顔
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 4.5;
        ctx.beginPath();
        ctx.arc(64, 75, 11, 0.15 * Math.PI, 0.85 * Math.PI);
        ctx.stroke();
        return;
      }

      // 6) MASTER CROWN：虹色宝石付き黄金王冠
      ctx.beginPath();
      ctx.moveTo(22, 92);
      ctx.lineTo(18, 40);
      ctx.lineTo(44, 62);
      ctx.lineTo(64, 24);
      ctx.lineTo(84, 62);
      ctx.lineTo(110, 40);
      ctx.lineTo(106, 92);
      ctx.closePath();
      const crownGrad = ctx.createLinearGradient(0, 24, 0, 96);
      crownGrad.addColorStop(0, '#fef08a');
      crownGrad.addColorStop(0.5, '#facc15');
      crownGrad.addColorStop(1, '#ea580c');
      ctx.fillStyle = crownGrad;
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 6;
      ctx.stroke();

      // 王冠下部バンド
      traceRoundedRect(ctx, 22, 86, 84, 18, 6);
      ctx.fillStyle = '#d97706';
      ctx.fill();
      ctx.stroke();

      // 3色の鮮やかな宝石（赤・シアン・ピンク）
      const gems = [
        [42, 74, '#38bdf8'],
        [64, 70, '#ef4444'],
        [86, 74, '#f472b6']
      ];
      for (let i = 0; i < gems.length; i++) {
        const [gx, gy, gCol] = gems[i];
        ctx.beginPath();
        ctx.arc(gx, gy, 7.5, 0, Math.PI * 2);
        ctx.fillStyle = gCol;
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 3.5;
        ctx.stroke();
      }
      drawSparkleStar4(ctx, 64, 22, 10, 3.5, '#ffffff');
    }, false, 4)
  );
}

/* ============================================================================
 * 2. パーティクル用共有ジオメトリ ＆ 色別マテリアル取得（ゼロリーク）
 * ========================================================================== */

/**
 * パーティクル共通キューブジオメトリを取得
 * @returns {THREE.BoxGeometry}
 */
export function getParticleGeometry() {
  return getSharedGeometry('particle_box_14', () => new THREE.BoxGeometry(0.14, 0.14, 0.14));
}

/**
 * パーティクル用の色別共有マテリアルを取得
 * @param {number} colorHex
 * @returns {THREE.MeshBasicMaterial}
 */
export function getParticleMaterial(colorHex) {
  const safeHex = Number.isFinite(colorHex) ? (colorHex >>> 0) : 0xfbbf24;
  return getSharedMaterial(`particle_mat_${safeHex}`, () => new THREE.MeshBasicMaterial({ color: safeHex }));
}

/* ============================================================================
 * 3. 爆弾・リモコンターゲットリング・初代ボンバーマン忠実 3D ギザギザ十字爆風メッシュ工場
 * ========================================================================== */

/**
 * 爆弾本体の共有マテリアル取得（通常: 艶あり濃紺鉄 / 爆発直前警告: 赤熱発光）
 * @param {boolean} isWarning
 * @returns {THREE.MeshStandardMaterial}
 */
export function getBombBodyMaterial(isWarning = false) {
  if (isWarning) {
    return getSharedStandardMat('bomb_body_warn', {
      color: 0xef4444,
      emissive: 0xf97316,
      emissiveIntensity: 0.78,
      metalness: 0.45,
      roughness: 0.22
    });
  }
  return getSharedStandardMat('bomb_body_normal', {
    color: 0x1e293b,
    emissive: 0x0f172a,
    emissiveIntensity: 0.20,
    metalness: 0.75,
    roughness: 0.24
  });
}

/**
 * 1) ボンバーマン爆弾メッシュ生成（プール事前確保用・全共有リソース）
 * @returns {THREE.Group}
 */
export function createBombMesh() {
  const group = new THREE.Group();

  // 本体球体（1マス 1.0u に対し直径 0.72u で視認性＆余裕クリアランス両立）
  const bodyGeo = getSharedGeometry('bomb_sphere_36', () => new THREE.SphereGeometry(0.36, 16, 14));
  const body = new THREE.Mesh(bodyGeo, getBombBodyMaterial(false));
  body.name = 'bomb-body';
  body.position.y = 0.36;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // 上部メタリック口金
  const capGeo = getSharedCylinderGeo(0.12, 0.14, 0.10, 12);
  const capMat = getSharedStandardMat('bomb_cap_metal', {
    color: 0x94a3b8,
    metalness: 0.85,
    roughness: 0.22
  });
  const cap = new THREE.Mesh(capGeo, capMat);
  cap.position.y = 0.72;
  group.add(cap);

  // 斜め導火線
  const wickGeo = getSharedCylinderGeo(0.032, 0.036, 0.22, 8);
  const wickMat = getSharedStandardMat('bomb_wick', {
    color: 0xfef3c7,
    roughness: 0.85
  });
  const wick = new THREE.Mesh(wickGeo, wickMat);
  wick.position.set(0.05, 0.83, 0.02);
  wick.rotation.z = -0.36;
  group.add(wick);

  // 導火線先端のチリチリ発光スパーク
  const sparkGeo = getSharedGeometry('bomb_spark_octa', () => new THREE.OctahedronGeometry(0.095, 0));
  const sparkMat = getSharedBasicMat('bomb_spark_basic', { color: 0xfde047 });
  const spark = new THREE.Mesh(sparkGeo, sparkMat);
  spark.name = 'bomb-spark';
  spark.position.set(0.10, 0.93, 0.03);
  group.add(spark);

  return group;
}

/**
 * 2) リモコン所持時の「次にBボタンで起爆される爆弾」シアン・ターゲットリング生成
 * @returns {THREE.Group}
 */
export function createRemoteTargetRingMesh() {
  const group = new THREE.Group();
  group.name = 'remote-target-ring';

  const ringGeo = getSharedGeometry('remote_ring_torus', () => {
    const g = new THREE.TorusGeometry(0.45, 0.036, 8, 24);
    g.rotateX(Math.PI / 2);
    return g;
  });
  const ringMat = getSharedBasicMat('remote_ring_cyan', {
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.92
  });
  group.add(new THREE.Mesh(ringGeo, ringMat));

  // 4方向の照準ティック
  const tickGeo = getSharedBoxGeo(0.06, 0.04, 0.14);
  const tickMat = getSharedBasicMat('remote_tick_white', { color: 0xe0f2fe });
  const tickOffsets = [
    [0, 0, -0.45, 0],
    [0, 0,  0.45, 0],
    [-0.45, 0, 0, Math.PI * 0.5],
    [ 0.45, 0, 0, Math.PI * 0.5]
  ];
  for (let i = 0; i < tickOffsets.length; i++) {
    const [tx, ty, tz, ry] = tickOffsets[i];
    const tick = new THREE.Mesh(tickGeo, tickMat);
    tick.position.set(tx, ty, tz);
    tick.rotation.y = ry;
    group.add(tick);
  }

  group.visible = false;
  return group;
}

/**
 * 2D Shape を上下対称（Y ∈ [-depth/2, +depth/2]）の水平 ExtrudeGeometry へ変換する内部ヘルパー
 * - shape.x → ローカル X（横幅）
 * - shape.y → ローカル +Z（進行方向）
 * - 押し出し厚み depth → ローカル Y 対称（rotation.z = Math.PI 反転でも上面段差・法線・det=+1 を完全維持）
 * @param {THREE.Shape} shape
 * @param {number} depth
 * @returns {THREE.ExtrudeGeometry}
 */
function extrudeSymmetricHorizontal(shape, depth) {
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: false,
    curveSegments: 1,
    steps: 1
  });
  g.translate(0, 0, -depth * 0.5);
  g.rotateX(Math.PI / 2);
  g.computeVertexNormals();
  return g;
}

/**
 * ① 中心クロスハブ用 2D ギザギザ十字シェイプを生成（反時計回り・自己交差ゼロ）
 * 第1/3象限と第2/4象限の斜め小スパイク長に微小非対称性を持たせ、rotation.y=π/2 で中心炎が躍動
 * @param {number} armHalf 腕の半幅（中間リボン根元と完全一致）
 * @param {number} armReach 腕の長さ（0.54u で隣セルと 0.08u オーバーラップ）
 * @param {number} cornerIn 内角位置
 * @param {number} cornerOut 斜め45度スパイク先端位置
 * @returns {THREE.Shape}
 */
function buildBlastCenterShape(armHalf, armReach, cornerIn, cornerOut) {
  const altOut = cornerOut * 0.88;
  const s = new THREE.Shape();
  s.moveTo(armReach, -armHalf);
  s.lineTo(armReach, armHalf);
  // 第1象限 (+X, +Y)
  s.lineTo(cornerIn, armHalf);
  s.lineTo(cornerOut, cornerOut);
  s.lineTo(armHalf, cornerIn);
  // 上腕
  s.lineTo(armHalf, armReach);
  s.lineTo(-armHalf, armReach);
  // 第2象限 (-X, +Y)
  s.lineTo(-armHalf, cornerIn);
  s.lineTo(-altOut, altOut);
  s.lineTo(-cornerIn, armHalf);
  // 左腕
  s.lineTo(-armReach, armHalf);
  s.lineTo(-armReach, -armHalf);
  // 第3象限 (-X, -Y)
  s.lineTo(-cornerIn, -armHalf);
  s.lineTo(-cornerOut, -cornerOut);
  s.lineTo(-armHalf, -cornerIn);
  // 下腕
  s.lineTo(-armHalf, -armReach);
  s.lineTo(armHalf, -armReach);
  // 第4象限 (+X, -Y)
  s.lineTo(armHalf, -cornerIn);
  s.lineTo(altOut, -altOut);
  s.lineTo(cornerIn, -armHalf);
  s.closePath();
  return s;
}

/**
 * ② 中間連続ギザギザリボン用 2D シェイプを生成（y ∈ [0, 1.08]・左右半周期ズレ鋸歯ヒレ）
 * rotation.z = Math.PI 反転時に左右のギザギザ炎ヒレが交互に波打つ初代ボンバーマン仕様
 * @param {number} baseHalf 根元・接続端の半幅
 * @param {number} spikeHalf 鋸歯の山の半幅
 * @param {number} valleyHalf 鋸歯の谷の半幅
 * @returns {THREE.Shape}
 */
function buildBlastMidShape(baseHalf, spikeHalf, valleyHalf) {
  const s = new THREE.Shape();
  s.moveTo(-baseHalf, 0);
  s.lineTo(baseHalf, 0);
  // 右辺（y 単調増加）
  s.lineTo(spikeHalf, 0.24);
  s.lineTo(valleyHalf, 0.48);
  s.lineTo(spikeHalf * 0.96, 0.72);
  s.lineTo(valleyHalf, 0.94);
  s.lineTo(baseHalf, 1.08);
  // 左辺（y 単調減少・右辺と半周期ズレ）
  s.lineTo(-baseHalf, 1.08);
  s.lineTo(-spikeHalf * 0.96, 0.88);
  s.lineTo(-valleyHalf, 0.64);
  s.lineTo(-spikeHalf, 0.40);
  s.lineTo(-valleyHalf, 0.16);
  s.closePath();
  return s;
}

/**
 * ③ 先端鋭角槍先チップ用 2D シェイプを生成（y ∈ [0, tipLen]・左右非対称鋸歯＋鋭角先端）
 * @param {number} baseHalf 根元接続端の半幅（中間リボンと完全一致）
 * @param {number} spikeHalf 鋸歯の山の半幅
 * @param {number} valleyHalf 鋸歯の谷の半幅
 * @param {number} tipLen 根元からの槍先到達長
 * @returns {THREE.Shape}
 */
function buildBlastTipShape(baseHalf, spikeHalf, valleyHalf, tipLen) {
  const s = new THREE.Shape();
  s.moveTo(-baseHalf, 0);
  s.lineTo(baseHalf, 0);
  // 右辺（鋭角槍先へ収束）
  s.lineTo(spikeHalf, tipLen * 0.24);
  s.lineTo(valleyHalf * 0.94, tipLen * 0.46);
  s.lineTo(spikeHalf * 0.74, tipLen * 0.66);
  s.lineTo(valleyHalf * 0.45, tipLen * 0.82);
  s.lineTo(0, tipLen);
  // 左辺（右辺と半周期ズレ）
  s.lineTo(-spikeHalf * 0.56, tipLen * 0.76);
  s.lineTo(-valleyHalf * 0.82, tipLen * 0.58);
  s.lineTo(-spikeHalf * 0.92, tipLen * 0.36);
  s.lineTo(-valleyHalf, tipLen * 0.16);
  s.closePath();
  return s;
}

/**
 * 3) 初代ボンバーマン忠実 3種切替式・不透明3層ギザギザ十字爆風1セル分メッシュ生成（全共有リソース）
 * - ① blast-center: 鋭角ギザギザクロスハブ（外・中・芯 3メッシュ）
 * - ② blast-mid:    ギザギザ鋸歯ヒレ付き連続リボン（根元ピボット z=-0.54 基準・長さ 1.08u・3メッシュ）
 * - ③ blast-tip:    ギザギザ鋸歯＋鋭角槍先チップ（根元ピボット z=-0.54 基準・3メッシュ）
 * - 全3層不透明（transparent:false）＋上下対称厚み段差（外 0.14 / 中 0.22 / 芯 0.28）により、
 *   半透明オーバードローゼロ ＆ rotation.z=π 反転（det=+1）時も上面段差（外<中<芯）と法線を完全保持
 *
 * @returns {THREE.Group}
 */
export function createBlastMesh() {
  const group = new THREE.Group();

  // --- 初代ファミコン忠実・不透明高コントラスト3層マテリアル（深緑床と一切濁らない発色） ---
  const outerMat = getSharedBasicMat('blast_v3_outer_red', {
    color: 0xf9411b,
    transparent: false
  });
  const midMat = getSharedBasicMat('blast_v3_mid_orange', {
    color: 0xfbbf24,
    transparent: false
  });
  const coreMat = getSharedBasicMat('blast_v3_core_cream', {
    color: 0xfffbeb,
    transparent: false
  });

  // 上下対称厚み（BEAM_Y=0.30 基準で上面高さ：外 0.37 / 中 0.41 / 芯 0.44）
  const BEAM_Y = 0.30;
  const DEPTH_OUTER = 0.14;
  const DEPTH_MID = 0.22;
  const DEPTH_CORE = 0.28;

  // --------------------------------------------------------------------------
  // ① 中心クロスハブ（dirIdx === -1：3メッシュのみ）
  // --------------------------------------------------------------------------
  const centerGroup = new THREE.Group();
  centerGroup.name = 'blast-center';
  centerGroup.position.set(0, BEAM_Y, 0);

  const centerOuterGeo = getSharedGeometry('blast_v3_c_o', () =>
    extrudeSymmetricHorizontal(buildBlastCenterShape(0.36, 0.54, 0.38, 0.48), DEPTH_OUTER)
  );
  const centerMidGeo = getSharedGeometry('blast_v3_c_m', () =>
    extrudeSymmetricHorizontal(buildBlastCenterShape(0.24, 0.54, 0.28, 0.37), DEPTH_MID)
  );
  const centerCoreGeo = getSharedGeometry('blast_v3_c_c', () =>
    extrudeSymmetricHorizontal(buildBlastCenterShape(0.12, 0.54, 0.16, 0.23), DEPTH_CORE)
  );

  centerGroup.add(new THREE.Mesh(centerOuterGeo, outerMat));
  centerGroup.add(new THREE.Mesh(centerMidGeo, midMat));
  centerGroup.add(new THREE.Mesh(centerCoreGeo, coreMat));
  group.add(centerGroup);

  // --------------------------------------------------------------------------
  // ② 中間連続ギザギザリボン（dirIdx >= 0 && !isEnd：根元ピボット z = -0.54・3メッシュのみ）
  // --------------------------------------------------------------------------
  const midGroup = new THREE.Group();
  midGroup.name = 'blast-mid';

  const midPivot = new THREE.Group();
  midPivot.name = 'blast-mid-pivot';
  midPivot.position.set(0, BEAM_Y, -0.54);

  const midOuterGeo = getSharedGeometry('blast_v3_m_o', () =>
    extrudeSymmetricHorizontal(buildBlastMidShape(0.36, 0.46, 0.28), DEPTH_OUTER)
  );
  const midMidGeo = getSharedGeometry('blast_v3_m_m', () =>
    extrudeSymmetricHorizontal(buildBlastMidShape(0.24, 0.33, 0.18), DEPTH_MID)
  );
  const midCoreGeo = getSharedGeometry('blast_v3_m_c', () =>
    extrudeSymmetricHorizontal(buildBlastMidShape(0.12, 0.16, 0.09), DEPTH_CORE)
  );

  midPivot.add(new THREE.Mesh(midOuterGeo, outerMat));
  midPivot.add(new THREE.Mesh(midMidGeo, midMat));
  midPivot.add(new THREE.Mesh(midCoreGeo, coreMat));

  midGroup.add(midPivot);
  midGroup.visible = false;
  group.add(midGroup);

  // --------------------------------------------------------------------------
  // ③ 先端鋭角槍先チップ（dirIdx >= 0 && isEnd：根元ピボット z = -0.54・3メッシュのみ）
  // --------------------------------------------------------------------------
  const tipGroup = new THREE.Group();
  tipGroup.name = 'blast-tip';

  const tipPivot = new THREE.Group();
  tipPivot.name = 'blast-tip-pivot';
  tipPivot.position.set(0, BEAM_Y, -0.54);

  const tipOuterGeo = getSharedGeometry('blast_v3_t_o', () =>
    extrudeSymmetricHorizontal(buildBlastTipShape(0.36, 0.45, 0.28, 1.00), DEPTH_OUTER)
  );
  const tipMidGeo = getSharedGeometry('blast_v3_t_m', () =>
    extrudeSymmetricHorizontal(buildBlastTipShape(0.24, 0.32, 0.18, 0.90), DEPTH_MID)
  );
  const tipCoreGeo = getSharedGeometry('blast_v3_t_c', () =>
    extrudeSymmetricHorizontal(buildBlastTipShape(0.12, 0.16, 0.09, 0.78), DEPTH_CORE)
  );

  tipPivot.add(new THREE.Mesh(tipOuterGeo, outerMat));
  tipPivot.add(new THREE.Mesh(tipMidGeo, midMat));
  tipPivot.add(new THREE.Mesh(tipCoreGeo, coreMat));

  tipGroup.add(tipPivot);
  tipGroup.visible = false;
  group.add(tipGroup);

  // 毎フレームのアニメーション更新を O(1)・ゼロ検索で行うための直接参照キャッシュ
  group.userData.blastRefs = {
    center: centerGroup,
    ring: null,
    mid: midGroup,
    midPivot,
    tip: tipGroup,
    tipPivot
  };
  group.userData.blastVariant = 'center';

  return group;
}

/**
 * プールから借り出した爆風メッシュの形状バリアント（中心／中間／先端）・向き・Zファイティング防止用
 * 向き別微小Yオフセット（中心 +0.006 / 縦 +0.002 / 横 0.000）を O(1) で設定
 * @param {THREE.Group|null} mesh
 * @param {number} [dirIdx=-1] -1:中心 / 0:上 / 1:下 / 2:左 / 3:右（DIRS_4 準拠）
 * @param {boolean} [isEnd=false] 爆風先端セルの場合 true
 */
export function configureBlastMeshVariant(mesh, dirIdx = -1, isEnd = false) {
  if (!mesh) return;
  const refs = mesh.userData && mesh.userData.blastRefs;
  if (!refs) return;

  const isCenter = !Number.isFinite(dirIdx) || dirIdx < 0;
  const isTip = !isCenter && Boolean(isEnd);
  const isMid = !isCenter && !isTip;

  refs.center.visible = isCenter;
  refs.mid.visible = isMid;
  refs.tip.visible = isTip;

  mesh.scale.set(1, 1, 1);
  refs.center.scale.set(1, 1, 1);
  refs.center.rotation.set(0, 0, 0);
  refs.midPivot.scale.set(1, 1, 1);
  refs.midPivot.rotation.set(0, 0, 0);
  refs.tipPivot.scale.set(1, 1, 1);
  refs.tipPivot.rotation.set(0, 0, 0);

  if (isCenter) {
    mesh.position.y = 0.006;
    mesh.rotation.set(0, 0, 0);
    mesh.userData.blastVariant = 'center';
  } else {
    const safeDirIdx = clamp(Math.floor(dirIdx), 0, DIRS_4.length - 1);
    const dir = DIRS_4[safeDirIdx] || DIRS_4[0];
    // 縦方向(0:上, 1:下)と横方向(2:左, 3:右)で微小Y段差を設け、十字交差・誘爆時の面競合をゼロ化
    mesh.position.y = (safeDirIdx === 0 || safeDirIdx === 1) ? 0.002 : 0.0;
    mesh.rotation.set(0, dir.rotY, 0);
    mesh.userData.blastVariant = isTip ? 'tip' : 'mid';
  }
}

/* ============================================================================
 * 4. 初代忠実 地形（ハードブロック・1メッシュシンプル3段レンガ・開閉木製ドア＆階段・プレッシャーブロック）
 * ========================================================================== */

/** 案B2 出口の扉：奥側ヒンジ開錠時の目標角度（約68度・隣マス干渉 0.000u・階段 100% 露出） */
const DOOR_OPEN_ANGLE_RAD = -1.18;

/**
 * 4a) 初代グレーベベル・ハードブロック用共有マテリアル取得（InstancedMesh 1本＆落下ブロック共用）
 * @param {number} [wallHex=0x9ea8b4]
 * @returns {THREE.MeshStandardMaterial}
 */
export function getHardWallMaterial(wallHex = 0x9ea8b4) {
  const safeHex = Number.isFinite(wallHex) ? (wallHex >>> 0) : 0x9ea8b4;
  return getSharedStandardMat(`classic_hard_wall_${safeHex}`, {
    color: 0xffffff,
    map: getHardWallTexture(safeHex),
    roughness: 0.38,
    metalness: 0.28
  });
}

/**
 * 4b) 元祖シンプル3段フラットグレーソフトレンガ用共有マテリアル取得（通常／ひび割れ崩壊切替対応・マット質感）
 * @param {number} [brickHex=0xc4c8ce]
 * @param {boolean} [cracked=false]
 * @returns {THREE.MeshStandardMaterial}
 */
export function getSoftBrickMaterial(brickHex = 0xc4c8ce, cracked = false) {
  const safeHex = Number.isFinite(brickHex) ? (brickHex >>> 0) : 0xc4c8ce;
  const suffix = cracked ? 'cracked' : 'normal';
  return getSharedStandardMat(`classic_soft_brick_simple_${safeHex}_${suffix}`, {
    color: 0xffffff,
    map: getSoftBrickTexture(safeHex, cracked),
    emissive: cracked ? 0xfffbeb : 0x000000,
    emissiveIntensity: cracked ? 0.28 : 0.0,
    roughness: 0.90,
    metalness: 0.02
  });
}

/**
 * 4c) ソフトレンガ崩壊アニメ用ひび割れマテリアル取得ショートカット
 * @param {number} [brickHex=0xc4c8ce]
 * @returns {THREE.MeshStandardMaterial}
 */
export function getSoftBrickCrackedMaterial(brickHex = 0xc4c8ce) {
  return getSoftBrickMaterial(brickHex, true);
}

/**
 * 4d) 元祖シンプル3段フラットグレーソフトブロック（レンガ）メッシュ生成（高さ 0.60u・1メッシュ軽量化）
 * @param {number} [brickHex=0xc4c8ce]
 * @returns {THREE.Group}
 */
export function createSoftBrickMesh(brickHex = 0xc4c8ce) {
  const safeHex = Number.isFinite(brickHex) ? (brickHex >>> 0) : 0xc4c8ce;
  const group = new THREE.Group();

  // 1メッシュ完結（盤面80レンガで -240 ドローコール削減・高さ 0.60u で57度カメラ壁裏視認性最適化）
  const baseGeo = getSharedBoxGeo(TILE_SIZE * 0.96, 0.60, TILE_SIZE * 0.96);
  const baseMat = getSoftBrickMaterial(safeHex, false);
  const base = new THREE.Mesh(baseGeo, baseMat);
  base.name = 'soft-brick-body';
  base.position.y = 0.30;
  base.castShadow = true;
  base.receiveShadow = true;
  group.add(base);

  group.userData.brickMesh = base;
  group.userData.brickHex = safeHex;
  return group;
}

/**
 * 5) 初代忠実・案B2 クラシック赤茶6パネル開閉木製ドア＋石造り地下階段メッシュ生成
 *    - 緑光柱・SFリング・緑色自己発光を完全撤去（半透明オーバードローゼロ）
 *    - 敵残存中：床にピタッと閉じた初代赤茶6パネル木製ドア
 *    - 敵全滅時：奥側ヒンジ（door-leaf-pivot）で木製ドア板が奥へパカッと開き（-1.18 rad）、地下階段が出現
 * @returns {THREE.Group}
 */
export function createDoorMesh() {
  const group = new THREE.Group();
  group.name = 'exit-door';

  // 1) 外枠こげ茶木フレーム
  const frameGeo = getSharedBoxGeo(0.86, 0.08, 0.86);
  const frameMat = getSharedStandardMat('door_frame_wood_v2', {
    color: 0x3b1502,
    roughness: 0.78,
    metalness: 0.06
  });
  const frame = new THREE.Mesh(frameGeo, frameMat);
  frame.name = 'door-frame';
  frame.position.y = 0.04;
  frame.receiveShadow = true;
  group.add(frame);

  // 2) 床下のクラシック石造り地下階段プレーン（開錠時にドア板が開いて露出）
  const stairsGeo = getSharedGeometry('door_stairs_plane', () => {
    const g = new THREE.PlaneGeometry(0.74, 0.74);
    g.rotateX(-Math.PI / 2);
    return g;
  });
  const stairsLockedMat = getSharedStandardMat('door_stairs_locked', {
    color: 0xffffff,
    map: getClassicDoorStairsTexture(),
    emissive: 0x000000,
    emissiveIntensity: 0.0,
    roughness: 0.84,
    metalness: 0.04
  });
  const stairs = new THREE.Mesh(stairsGeo, stairsLockedMat);
  stairs.name = 'door-stairs';
  stairs.position.y = 0.083;
  stairs.receiveShadow = true;
  group.add(stairs);

  // 3) 奥側ヒンジピボット（z = -0.37 基準で奥側へ立ち上がり、57度カメラから階段を 100% 露出）
  const leafPivot = new THREE.Group();
  leafPivot.name = 'door-leaf-pivot';
  leafPivot.position.set(0, 0.095, -0.37);

  const panelGeo = getSharedBoxGeo(0.74, 0.044, 0.74);
  const panelWoodMat = getSharedStandardMat('door_wood_classic_6panel', {
    color: 0xffffff,
    map: getClassicDoorTexture(),
    emissive: 0x000000,
    emissiveIntensity: 0.0,
    roughness: 0.66,
    metalness: 0.06
  });
  const panel = new THREE.Mesh(panelGeo, panelWoodMat);
  panel.name = 'door-panel';
  panel.position.set(0, 0.022, 0.37);
  panel.castShadow = true;
  panel.receiveShadow = true;
  leafPivot.add(panel);
  group.add(leafPivot);

  group.userData.doorRefs = {
    leafPivot,
    panel,
    stairs
  };
  group.userData.isOpen = false;
  group.userData.targetOpenAngle = 0;

  return group;
}

/**
 * 出口の扉の封印（閉じた初代赤茶6パネル木製ドア）／開錠（奥へ開いて地下階段露出）状態を更新
 * @param {THREE.Group|null} doorGroup
 * @param {boolean} isOpen
 * @param {boolean} [immediate=false] true で開閉アニメせず目標角度へ即時スナップ（初期構築・WebGL復帰用）
 */
export function applyDoorVisualState(doorGroup, isOpen, immediate = false) {
  if (!doorGroup) return;
  const open = Boolean(isOpen);
  const targetAngle = open ? DOOR_OPEN_ANGLE_RAD : 0;

  doorGroup.userData.isOpen = open;
  doorGroup.userData.targetOpenAngle = targetAngle;

  const refs = doorGroup.userData && doorGroup.userData.doorRefs;
  const leafPivot = (refs && refs.leafPivot) || doorGroup.getObjectByName('door-leaf-pivot');
  const stairs = (refs && refs.stairs) || doorGroup.getObjectByName('door-stairs');

  if (leafPivot && immediate) {
    leafPivot.rotation.x = targetAngle;
  }

  if (stairs) {
    stairs.material = open
      ? getSharedStandardMat('door_stairs_open', {
          color: 0xffffff,
          map: getClassicDoorStairsTexture(),
          emissive: 0xfef08a,
          emissiveIntensity: 0.12,
          roughness: 0.78,
          metalness: 0.04
        })
      : getSharedStandardMat('door_stairs_locked', {
          color: 0xffffff,
          map: getClassicDoorStairsTexture(),
          emissive: 0x000000,
          emissiveIntensity: 0.0,
          roughness: 0.84,
          metalness: 0.04
        });
  }
}

/**
 * 5b) マルチ・サドンデス用 プレッシャーブロック落下前の床面赤警告枠メッシュ（1メッシュ軽量設計）
 * @returns {THREE.Mesh}
 */
export function createPressureWarningMesh() {
  const geo = getSharedGeometry('pressure_warn_plane', () => {
    const g = new THREE.PlaneGeometry(TILE_SIZE * 0.92, TILE_SIZE * 0.92);
    g.rotateX(-Math.PI / 2);
    return g;
  });
  const mat = getSharedBasicMat('pressure_warn_mat', {
    map: getPressureWarningTexture(),
    transparent: true,
    opacity: 0.92,
    depthWrite: false
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'pressure-warning';
  mesh.position.y = 0.03;
  mesh.renderOrder = 2;
  return mesh;
}

/**
 * 5c) マルチ・サドンデス用 落下プレッシャーブロックメッシュ（ハード壁と統一高さ 0.68u・1メッシュ）
 * @param {number} [wallHex=0x9ea8b4]
 * @returns {THREE.Group}
 */
export function createPressureBlockMesh(wallHex = 0x9ea8b4) {
  const safeHex = Number.isFinite(wallHex) ? (wallHex >>> 0) : 0x9ea8b4;
  const group = new THREE.Group();
  const geo = getSharedBoxGeo(TILE_SIZE * 0.96, 0.68, TILE_SIZE * 0.96);
  const mat = getHardWallMaterial(safeHex);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'pressure-block-body';
  mesh.position.y = 0.34;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return group;
}

/* ============================================================================
 * 5. かわいいマスコット敵キャラクター全8種メッシュ工場（既存DNA継承・最適化）
 * ========================================================================== */

/**
 * 共通のかわいい大きな目（白目＋黒目＋ハイライト）を敵グループへ装着
 * @param {THREE.Group} group
 * @param {number} [yPos=0.52]
 * @param {number} [zPos=0.31]
 * @param {number} [spread=0.145]
 */
function addCuteMascotEyes(group, yPos = 0.52, zPos = 0.31, spread = 0.145) {
  const eyeWhiteGeo = getSharedGeometry('mascot_eye_w', () => new THREE.SphereGeometry(0.11, 10, 8));
  const eyePupilGeo = getSharedGeometry('mascot_eye_p', () => new THREE.SphereGeometry(0.062, 8, 8));
  const eyeSparkGeo = getSharedGeometry('mascot_eye_s', () => new THREE.SphereGeometry(0.026, 6, 6));
  const whiteMat = getSharedBasicMat('white', { color: 0xffffff });
  const pupilMat = getSharedBasicMat('dark_slate', { color: 0x0f172a });

  const offsets = [-spread, spread];
  for (let i = 0; i < offsets.length; i++) {
    const ex = offsets[i];
    const ew = new THREE.Mesh(eyeWhiteGeo, whiteMat);
    ew.position.set(ex, yPos, zPos);
    group.add(ew);

    const ep = new THREE.Mesh(eyePupilGeo, pupilMat);
    ep.position.set(ex, yPos + 0.01, zPos + 0.068);
    group.add(ep);

    const es = new THREE.Mesh(eyeSparkGeo, whiteMat);
    es.position.set(ex + 0.022, yPos + 0.036, zPos + 0.108);
    group.add(es);
  }
}

/**
 * 全8種のかわいい敵キャラクター3Dメッシュを生成（すべて共有リソース活用・Z軸正円化）
 * @param {string} enemyType ENEMY_TYPES のいずれか
 * @returns {THREE.Group}
 */
export function createEnemyMesh(enemyType = ENEMY_TYPES.BALLOM) {
  const meta = ENEMY_META[enemyType] || ENEMY_META[ENEMY_TYPES.BALLOM];
  const group = new THREE.Group();

  // --------------------------------------------------------------------------
  // A) ポンタン（既存 fireball 4層メラメラ炎マスコットDNA完全継承）
  // --------------------------------------------------------------------------
  if (enemyType === ENEMY_TYPES.PONTAN) {
    const coreGeo = getSharedGeometry('fireball_core_v2', () => new THREE.SphereGeometry(0.24, 12, 10));
    const coreMat = getSharedStandardMat('fireball_core_mat_v2', {
      color: 0xfffbeb,
      emissive: 0xfde047,
      emissiveIntensity: 1.0,
      roughness: 0.15
    });
    const core = new THREE.Mesh(coreGeo, coreMat);
    core.position.set(0, 0.34, 0.02);
    group.add(core);

    const bodyGeo = getSharedGeometry('fireball_body_v2', () => new THREE.SphereGeometry(0.36, 14, 12));
    const bodyMat = getSharedStandardMat('fireball_body_mat_v2', {
      color: 0xf97316,
      emissive: 0xea580c,
      emissiveIntensity: 0.72,
      transparent: true,
      opacity: 0.88,
      roughness: 0.25
    });
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.name = 'enemy-body';
    body.position.set(0, 0.36, 0);
    body.castShadow = true;
    group.add(body);

    const mainFlameGroup = new THREE.Group();
    mainFlameGroup.name = 'fireball-flame-main';
    mainFlameGroup.position.set(0, 0.36, -0.02);

    const mainOuterGeo = getSharedGeometry('fireball_flame_main_outer', () => {
      const g = new THREE.ConeGeometry(0.28, 0.68, 10);
      g.translate(0, 0.34, 0);
      return g;
    });
    const mainOuterMat = getSharedStandardMat('fireball_flame_main_outer_mat', {
      color: 0xf97316,
      emissive: 0xef4444,
      emissiveIntensity: 0.85,
      transparent: true,
      opacity: 0.88,
      roughness: 0.22
    });
    mainFlameGroup.add(new THREE.Mesh(mainOuterGeo, mainOuterMat));

    const mainInnerGeo = getSharedGeometry('fireball_flame_main_inner', () => {
      const g = new THREE.ConeGeometry(0.15, 0.44, 8);
      g.translate(0, 0.22, 0);
      return g;
    });
    const mainInnerMat = getSharedBasicMat('fireball_flame_main_inner_mat', { color: 0xfef08a });
    mainFlameGroup.add(new THREE.Mesh(mainInnerGeo, mainInnerMat));
    group.add(mainFlameGroup);

    const tongueGeo = getSharedGeometry('fireball_tongue_cone', () => {
      const g = new THREE.ConeGeometry(0.13, 0.40, 8);
      g.translate(0, 0.20, 0);
      return g;
    });
    const tongueRedMat = getSharedStandardMat('fireball_tongue_red_mat', {
      color: 0xef4444,
      emissive: 0xdc2626,
      emissiveIntensity: 0.85,
      transparent: true,
      opacity: 0.86,
      roughness: 0.22
    });
    const tongueAmberMat = getSharedStandardMat('fireball_tongue_amber_mat', {
      color: 0xfbbf24,
      emissive: 0xf97316,
      emissiveIntensity: 0.85,
      transparent: true,
      opacity: 0.88,
      roughness: 0.22
    });

    const tongueSpecs = [
      { name: 'fireball-tongue-0', x: -0.22, y: 0.32, z:  0.02, rx:  0.00, rz:  0.34, mat: tongueRedMat },
      { name: 'fireball-tongue-1', x:  0.22, y: 0.32, z:  0.02, rx:  0.00, rz: -0.34, mat: tongueAmberMat },
      { name: 'fireball-tongue-2', x:  0.00, y: 0.36, z: -0.20, rx: -0.30, rz:  0.00, mat: tongueRedMat }
    ];
    for (let i = 0; i < tongueSpecs.length; i++) {
      const sp = tongueSpecs[i];
      const tongue = new THREE.Mesh(tongueGeo, sp.mat);
      tongue.name = sp.name;
      tongue.position.set(sp.x, sp.y, sp.z);
      tongue.rotation.set(sp.rx, 0, sp.rz);
      group.add(tongue);
    }

    addCuteMascotEyes(group, 0.44, 0.29, 0.135);
    group.scale.setScalar(meta.scale);
    return group;
  }

  // --------------------------------------------------------------------------
  // B) 壁通過ゴースト系（コンドリア＝青アメーバ / オバピー＝ピンクオバケ）
  // --------------------------------------------------------------------------
  if (meta.visualFamily === 'ghost') {
    const isKondoria = enemyType === ENEMY_TYPES.KONDORIA;
    const domeGeo = getSharedGeometry('enemy_ghost_dome', () => new THREE.SphereGeometry(0.38, 14, 12));
    const ghostMat = getSharedStandardMat(`enemy_ghost_${enemyType}`, {
      color: meta.bodyHex,
      emissive: meta.bodyHex,
      emissiveIntensity: 0.42,
      transparent: true,
      opacity: 0.86,
      roughness: 0.25,
      metalness: 0.15
    });

    const body = new THREE.Mesh(domeGeo, ghostMat);
    body.name = 'enemy-body';
    body.position.y = 0.44;
    body.scale.set(1.0, isKondoria ? 0.88 : 1.06, 1.0);
    body.castShadow = true;
    group.add(body);

    // 浮遊オーラリング（壁通過中でも位置が一目で分かる輪郭ガイド）
    const auraGeo = getSharedGeometry('enemy_ghost_aura', () => {
      const g = new THREE.TorusGeometry(0.36, 0.04, 8, 20);
      g.rotateX(Math.PI / 2);
      return g;
    });
    const auraMat = getSharedBasicMat(`enemy_ghost_aura_${enemyType}`, {
      color: meta.accentHex,
      transparent: true,
      opacity: 0.78
    });
    const aura = new THREE.Mesh(auraGeo, auraMat);
    aura.position.y = 0.14;
    group.add(aura);

    // 頭上アクセント（コンドリア: ぷにっとした水滴冠 / オバピー: かわいいツノ2本）
    const accMat = getSharedStandardMat(`enemy_acc_${enemyType}`, {
      color: meta.accentHex,
      emissive: meta.bodyHex,
      emissiveIntensity: 0.30,
      roughness: 0.28
    });
    if (isKondoria) {
      const dropGeo = getSharedGeometry('enemy_kondoria_drop', () => new THREE.SphereGeometry(0.14, 10, 8));
      const drop = new THREE.Mesh(dropGeo, accMat);
      drop.position.y = 0.78;
      group.add(drop);
    } else {
      const hornGeo = getSharedGeometry('enemy_ovape_horn', () => new THREE.ConeGeometry(0.08, 0.22, 8));
      [-0.16, 0.16].forEach((hx) => {
        const horn = new THREE.Mesh(hornGeo, accMat);
        horn.position.set(hx, 0.84, 0);
        horn.rotation.z = hx < 0 ? 0.28 : -0.28;
        group.add(horn);
      });
    }

    addCuteMascotEyes(group, 0.50, 0.30, 0.14);
    group.scale.setScalar(meta.scale);
    return group;
  }

  // --------------------------------------------------------------------------
  // C) 地上マスコット系（バロム / オニール / ダル / ミンボー / パース）
  //    既存 walker / spiky のぷっくり丸造形DNAを Z正円化（1.0）して最適化
  // --------------------------------------------------------------------------
  const bodyGeo = getSharedGeometry('enemy_mascot_sphere', () => new THREE.SphereGeometry(0.40, 14, 12));
  const bodyMat = getSharedStandardMat(`enemy_body_${enemyType}`, {
    color: meta.bodyHex,
    emissive: meta.bodyHex,
    emissiveIntensity: 0.12,
    roughness: 0.34,
    metalness: 0.22
  });
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  body.name = 'enemy-body';
  body.position.y = 0.44;
  body.castShadow = true;
  group.add(body);

  // ちょこちょこ歩くかわいい足
  const footGeo = getSharedBoxGeo(0.17, 0.12, 0.20);
  const footMat = getSharedStandardMat(`enemy_foot_${enemyType}`, {
    color: meta.accentHex,
    roughness: 0.45
  });
  const footL = new THREE.Mesh(footGeo, footMat);
  footL.position.set(-0.17, 0.06, 0.02);
  group.add(footL);
  const footR = new THREE.Mesh(footGeo, footMat);
  footR.position.set(0.17, 0.06, 0.02);
  group.add(footR);

  // 種類ごとの特徴的な頭上アクセント（上から見下ろしても一瞬で8種識別可能）
  const accMat = getSharedStandardMat(`enemy_top_acc_${enemyType}`, {
    color: meta.accentHex,
    emissive: meta.accentHex,
    emissiveIntensity: 0.25,
    roughness: 0.30,
    metalness: 0.32
  });

  if (enemyType === ENEMY_TYPES.PASS) {
    // パース：既存 spiky 譲りの赤い5本トゲクラウン
    const spikeGeo = getSharedGeometry('enemy_spike_cone', () => new THREE.ConeGeometry(0.11, 0.30, 8));
    const spikeMat = getSharedStandardMat('enemy_spike_mat', {
      color: 0xf43f5e,
      emissive: 0xe11d48,
      emissiveIntensity: 0.38,
      metalness: 0.4,
      roughness: 0.28
    });
    const spikeOffsets = [
      [0, 0.90, 0, 0, 0],
      [-0.24, 0.80, 0, 0, 0.55],
      [ 0.24, 0.80, 0, 0, -0.55],
      [0, 0.80,  0.22,  0.50, 0],
      [0, 0.80, -0.22, -0.50, 0]
    ];
    for (let i = 0; i < spikeOffsets.length; i++) {
      const [sx, sy, sz, rx, rz] = spikeOffsets[i];
      const sp = new THREE.Mesh(spikeGeo, spikeMat);
      sp.position.set(sx, sy, sz);
      sp.rotation.set(rx, 0, rz);
      group.add(sp);
    }
  } else if (enemyType === ENEMY_TYPES.BALLOM) {
    // バロム：かわいい風船の結び目リボン＆てっぺんハイライト
    const knotGeo = getSharedGeometry('enemy_ballom_knot', () => new THREE.ConeGeometry(0.11, 0.16, 8));
    const knot = new THREE.Mesh(knotGeo, accMat);
    knot.position.y = 0.88;
    knot.rotation.x = Math.PI;
    group.add(knot);
  } else if (enemyType === ENEMY_TYPES.ONEAL) {
    // オニール：タマネギ風のツンとした芽（トップポイント）
    const tipGeo = getSharedGeometry('enemy_oneal_tip', () => new THREE.ConeGeometry(0.13, 0.30, 10));
    const tip = new THREE.Mesh(tipGeo, accMat);
    tip.position.y = 0.92;
    group.add(tip);
  } else if (enemyType === ENEMY_TYPES.DAHL) {
    // ダル：赤いダルマ／タル風の金帯ハチマキ
    const bandGeo = getSharedGeometry('enemy_dahl_band', () => {
      const g = new THREE.TorusGeometry(0.39, 0.055, 8, 20);
      g.rotateX(Math.PI / 2);
      return g;
    });
    const bandMat = getSharedStandardMat('enemy_dahl_gold', {
      color: 0xfacc15,
      emissive: 0xca8a04,
      emissiveIntensity: 0.32,
      metalness: 0.65,
      roughness: 0.25
    });
    const band = new THREE.Mesh(bandGeo, bandMat);
    band.position.y = 0.66;
    group.add(band);
  } else {
    // ミンボー：エメラルドマスコットの愛らしいツイン丸耳
    const earGeo = getSharedGeometry('enemy_minvo_ear', () => new THREE.SphereGeometry(0.12, 8, 8));
    [-0.24, 0.24].forEach((ex) => {
      const ear = new THREE.Mesh(earGeo, accMat);
      ear.position.set(ex, 0.78, -0.02);
      group.add(ear);
    });
  }

  addCuteMascotEyes(group, 0.52, 0.31, 0.145);
  group.scale.setScalar(meta.scale);
  return group;
}

/* ============================================================================
 * 6. 128x128 高精細フルカラー・パワーアップパネル全8種 ＆ 隠れボーナス6種メッシュ工場（各2メッシュ軽量）
 *    - 通常永続3種（火力/爆弾/スピード）：立体黄金ベベル台座＋128x128フルカラーアイコン
 *    - 通常一時5種（リモコン/壁通過/爆弾通過/耐火/無敵）：水色発光リム台座＋128x128フルカラーアイコン
 *    - シークレットボーナス6種：純白パール地128x128フルカラー＋発光リム（0.1秒識別差別化）
 * ========================================================================== */

/**
 * パワーアップパネル8種の3Dメッシュを生成（正面固定・128x128高精細フルカラー・全共有リソース）
 * @param {string} itemType ITEM_TYPES のいずれか
 * @returns {THREE.Group}
 */
export function createItemMesh(itemType = ITEM_TYPES.FIRE) {
  const meta = ITEM_META[itemType] || ITEM_META[ITEM_TYPES.FIRE];
  const isPersistent = Boolean(meta.persistent);
  const group = new THREE.Group();

  // 上下ボビング対象の統合パネルグループ（name = 'item-icon'）
  const icon = new THREE.Group();
  icon.name = 'item-icon';
  icon.position.y = 0.08;

  // 1) 正方形立体ベベル台座（1メッシュ：永続＝黄金枠 / 一時＝シアン発光枠）
  const baseGeo = getSharedBoxGeo(0.80, 0.14, 0.80);
  const baseMat = isPersistent
    ? getSharedStandardMat('item_classic_rim_gold', {
        color: 0xd97706,
        emissive: 0xb45309,
        emissiveIntensity: 0.36,
        metalness: 0.45,
        roughness: 0.28
      })
    : getSharedStandardMat('item_classic_rim_cyan', {
        color: 0x38bdf8,
        emissive: 0x0284c7,
        emissiveIntensity: 0.62,
        metalness: 0.40,
        roughness: 0.24
      });
  const baseMesh = new THREE.Mesh(baseGeo, baseMat);
  baseMesh.name = 'item-panel-base';
  baseMesh.position.y = 0.07;
  baseMesh.castShadow = true;
  baseMesh.receiveShadow = true;
  icon.add(baseMesh);

  // 2) 上面専用 128x128 高精細フルカラープレーン（1メッシュ：rotateX(-PI/2) で見下ろし100%正立）
  const faceGeo = getSharedGeometry('item_classic_face_plane', () => {
    const g = new THREE.PlaneGeometry(0.72, 0.72);
    g.rotateX(-Math.PI / 2);
    return g;
  });
  const faceMat = getSharedBasicMat(`item_hd128_face_${itemType}`, {
    map: getClassicItemPanelTexture(itemType),
    transparent: false
  });
  const faceMesh = new THREE.Mesh(faceGeo, faceMat);
  faceMesh.name = 'item-panel-face';
  faceMesh.position.y = 0.144;
  icon.add(faceMesh);

  group.add(icon);
  group.userData.isTemporaryItem = !isPersistent;
  return group;
}

/**
 * 初代オマージュ：ソロ通常面限定シークレットボーナス6種の3Dパネルを生成（白パール地128x128高精細フルカラー＋発光リム・2メッシュ軽量）
 * @param {string} [secretType=SECRET_TYPES.B_MARK] SECRET_TYPES のいずれか
 * @returns {THREE.Group}
 */
export function createSecretBonusMesh(secretType = SECRET_TYPES.B_MARK) {
  const safeType = SECRET_META[secretType] ? secretType : SECRET_TYPES.B_MARK;
  const meta = SECRET_META[safeType];
  const group = new THREE.Group();
  group.name = 'secret-bonus';

  // 上下ボビング・脈動対象の統合パネルグループ（name = 'secret-icon'）
  const icon = new THREE.Group();
  icon.name = 'secret-icon';
  icon.position.y = 0.08;

  // 1) 発光レア台座リム（1メッシュ：通常パネルよりわずかに大きく華やかに発光）
  const baseGeo = getSharedBoxGeo(0.84, 0.14, 0.84);
  const baseMat = getSharedStandardMat(`secret_rim_${safeType}`, {
    color: meta.accentHex,
    emissive: meta.iconHex,
    emissiveIntensity: 0.68,
    metalness: 0.45,
    roughness: 0.22
  });
  const baseMesh = new THREE.Mesh(baseGeo, baseMat);
  baseMesh.name = 'secret-panel-base';
  baseMesh.position.y = 0.07;
  baseMesh.castShadow = true;
  baseMesh.receiveShadow = true;
  icon.add(baseMesh);

  // 2) 上面専用 白パール地 128x128 高精細フルカラープレーン（1メッシュ：57度見下ろし100%正立）
  const faceGeo = getSharedGeometry('secret_face_plane', () => {
    const g = new THREE.PlaneGeometry(0.74, 0.74);
    g.rotateX(-Math.PI / 2);
    return g;
  });
  const faceMat = getSharedBasicMat(`secret_hd128_face_${safeType}`, {
    map: getSecretBonusPanelTexture(safeType),
    transparent: false
  });
  const faceMesh = new THREE.Mesh(faceGeo, faceMat);
  faceMesh.name = 'secret-panel-face';
  faceMesh.position.y = 0.145;
  icon.add(faceMesh);

  group.add(icon);
  group.userData.secretType = safeType;
  return group;
}

/* ============================================================================
 * 7. 無改造 3D ロボット補助（4色化・インプレース色変更・スリム楕円オーラ・3モーフ AnimController）
 * ========================================================================== */

/**
 * 無敵／パーフェクト／デバッグGOD MODE用ワイヤーフレームオーラ共有マテリアル取得
 * @param {'perfect'|'fireman'|'god'} [kind='perfect']
 * @returns {THREE.MeshBasicMaterial}
 */
export function getAuraMaterial(kind = 'perfect') {
  if (kind === 'fireman') {
    return getSharedBasicMat('player_aura_fireman', {
      color: 0xf97316,
      wireframe: true,
      transparent: true,
      opacity: 0.62
    });
  }
  if (kind === 'god') {
    return getSharedBasicMat('player_aura_god', {
      color: 0x38bdf8,
      wireframe: true,
      transparent: true,
      opacity: 0.56
    });
  }
  return getSharedBasicMat('player_aura_perfect', {
    color: 0xfacc15,
    wireframe: true,
    transparent: true,
    opacity: 0.78
  });
}

/**
 * プレイヤー周囲の発光ワイヤーフレームオーラ生成
 * （新ロボスケール 0.280 基準：半径 0.56 維持＋縦長スリム楕円 scale(0.92, 1.16, 0.92)・y=0.58 で壁貫通＆顔遮蔽防止）
 * @returns {THREE.Mesh}
 */
export function createPlayerAuraMesh() {
  const geo = getSharedGeometry('player_aura_ico_bm', () => new THREE.IcosahedronGeometry(0.56, 1));
  const aura = new THREE.Mesh(geo, getAuraMaterial('perfect'));
  aura.name = 'player-aura';
  aura.position.y = 0.58;
  aura.scale.set(0.92, 1.16, 0.92);
  aura.visible = false;
  return aura;
}

/**
 * GLTF 読み込み失敗／タイムアウト時でも確実に遊べる簡易フォールバックロボット生成（新4色対応）
 * @param {number} [colorIdx=0]
 * @returns {THREE.Group}
 */
export function createFallbackRobot(colorIdx = 0) {
  const pal = ROBOT_COLORS[clamp(Math.floor(safeFinite(colorIdx, 0)), 0, ROBOT_COLORS.length - 1)] || ROBOT_COLORS[0];
  const g = new THREE.Group();
  const mainMat = new THREE.MeshStandardMaterial({
    color: pal.mainHex,
    emissive: pal.emissiveHex,
    emissiveIntensity: 0.20,
    roughness: 0.35,
    metalness: 0.32
  });
  mainMat.userData.robotPart = 'main';

  const accMat = new THREE.MeshStandardMaterial({
    color: pal.greyHex,
    roughness: 0.40,
    metalness: 0.25
  });
  accMat.userData.robotPart = 'grey';

  const eyeMat = getSharedBasicMat('dark_slate', { color: 0x0f172a });

  const torso = new THREE.Mesh(getSharedBoxGeo(1.1, 1.3, 0.8), mainMat);
  torso.position.y = 1.6;
  torso.castShadow = true;
  g.add(torso);

  const head = new THREE.Mesh(getSharedBoxGeo(1.25, 0.95, 1.0), mainMat);
  head.position.y = 2.85;
  head.castShadow = true;
  g.add(head);

  const visor = new THREE.Mesh(getSharedBoxGeo(0.95, 0.35, 0.15), accMat);
  visor.position.set(0, 2.9, 0.48);
  g.add(visor);

  const eyeGeo = getSharedGeometry('fb_eye_sphere', () => new THREE.SphereGeometry(0.12, 8, 8));
  [-0.25, 0.25].forEach((ex) => {
    const eye = new THREE.Mesh(eyeGeo, eyeMat);
    eye.position.set(ex, 2.9, 0.56);
    g.add(eye);
  });

  const armGeo = getSharedBoxGeo(0.32, 1.1, 0.32);
  [-0.75, 0.75].forEach((ax) => {
    const arm = new THREE.Mesh(armGeo, accMat);
    arm.position.set(ax, 1.65, 0);
    g.add(arm);
  });

  const legGeo = getSharedBoxGeo(0.36, 0.95, 0.4);
  [-0.3, 0.3].forEach((lx) => {
    const leg = new THREE.Mesh(legGeo, accMat);
    leg.position.set(lx, 0.48, 0);
    g.add(leg);
  });

  return g;
}

/**
 * マテリアル名または初期色から robo_model.glb のパーツ種別（main / grey / black）を判定
 * @param {THREE.Material} mat
 * @returns {'main'|'grey'|'black'}
 */
function classifyRobotMaterial(mat) {
  if (!mat) return 'black';
  if (mat.userData && mat.userData.robotPart) {
    return mat.userData.robotPart;
  }
  const matName = (mat.name || '').toLowerCase();
  if (matName.includes('black')) return 'black';
  if (matName.includes('grey') || matName.includes('gray')) return 'grey';
  if (matName.includes('main') || matName.includes('yellow')) return 'main';
  if (mat.color && mat.color.r > 0.45 && mat.color.g > 0.20) return 'main';
  if (mat.color && mat.color.r > 0.18) return 'grey';
  return 'black';
}

/**
 * 1個のクローン済みロボットマテリアルへ指定カラーパレットをインプレース適用（新4色均一発色）
 * @param {THREE.Material} mat
 * @param {Readonly<typeof ROBOT_COLORS[0]>} pal
 */
function paintRobotMaterialInPlace(mat, pal) {
  if (!mat || !pal) return;
  const part = classifyRobotMaterial(mat);
  if (mat.userData) mat.userData.robotPart = part;

  if (part === 'main') {
    if (mat.color) mat.color.setHex(pal.mainHex);
    if (mat.emissive) {
      mat.emissive.setHex(pal.emissiveHex);
      mat.emissiveIntensity = 0.20;
    }
    if (typeof mat.roughness === 'number') mat.roughness = 0.34;
    if (typeof mat.metalness === 'number') mat.metalness = 0.28;
  } else if (part === 'grey') {
    if (mat.color) mat.color.setHex(pal.greyHex);
    if (mat.emissive) {
      mat.emissive.setHex(0x000000);
      mat.emissiveIntensity = 0;
    }
    if (typeof mat.roughness === 'number') mat.roughness = 0.36;
  }
}

/**
 * 無改造 robo_model.glb を高視認性4色パレット（0:黄 / 1:シアン / 2:ピンク / 3:ライム）へ初期クローン着色する
 * @param {THREE.Object3D} model
 * @param {number} [colorIdx=0]
 */
export function tintRobotModel(model, colorIdx = 0) {
  if (!model) return;
  const pal = ROBOT_COLORS[clamp(Math.floor(safeFinite(colorIdx, 0)), 0, ROBOT_COLORS.length - 1)] || ROBOT_COLORS[0];

  model.traverse((child) => {
    if (!child.isMesh || !child.material) return;
    child.castShadow = true;
    child.receiveShadow = true;

    const mats = Array.isArray(child.material) ? child.material : [child.material];
    const cloned = mats.map((m) => {
      const nm = m.clone();
      paintRobotMaterialInPlace(nm, pal);
      return nm;
    });
    child.material = Array.isArray(child.material) ? cloned : cloned[0];
  });
}

/**
 * 既に構築・着色済みのロボットモデルの色をゼロGCでインプレース変更（メニュー着せ替え用）
 * @param {THREE.Object3D} model
 * @param {number} [colorIdx=0]
 */
export function applyRobotColor(model, colorIdx = 0) {
  if (!model) return;
  const pal = ROBOT_COLORS[clamp(Math.floor(safeFinite(colorIdx, 0)), 0, ROBOT_COLORS.length - 1)] || ROBOT_COLORS[0];

  model.traverse((child) => {
    if (!child.isMesh || !child.material) return;
    const mats = Array.isArray(child.material) ? child.material : [child.material];
    for (let i = 0; i < mats.length; i++) {
      const m = mats[i];
      if (!m || sharedMaterialsSet.has(m)) continue;
      paintRobotMaterialInPlace(m, pal);
    }
  });
}

/**
 * GLTF ロボット用アニメーション ＆ 3種表情モーフ（Angry / Surprised / Sad）コントローラー
 */
export class AnimController {
  /**
   * @param {THREE.Object3D} model
   * @param {Array<THREE.AnimationClip>} animations
   */
  constructor(model, animations) {
    this.rootModel = model;
    this.mixer = new THREE.AnimationMixer(model);
    this.actions = Object.create(null);
    this.currentName = null;

    /** Head_2 / Head_3 / Head_4 に内蔵された表情モーフ対象メッシュ一覧 */
    this.morphMeshes = [];
    this.targetMorph = { Angry: 0, Surprised: 0, Sad: 0 };
    this.currentMorph = { Angry: 0, Surprised: 0, Sad: 0 };

    if (model && typeof model.traverse === 'function') {
      model.traverse((child) => {
        if (child.isMesh && child.morphTargetDictionary && Array.isArray(child.morphTargetInfluences)) {
          this.morphMeshes.push(child);
        }
      });
    }

    if (Array.isArray(animations)) {
      for (let i = 0; i < animations.length; i++) {
        const clip = animations[i];
        if (clip && clip.name) {
          this.actions[clip.name] = this.mixer.clipAction(clip);
        }
      }
    }
  }

  /**
   * 指定クリップが実在するか確認
   * @param {string} name
   * @returns {boolean}
   */
  hasClip(name) {
    return Boolean(name && this.actions[name]);
  }

  /**
   * クリップ名を指定してアニメーションをクロスフェード再生
   * @param {string} name
   * @param {{loop?: number, timeScale?: number, fade?: number, force?: boolean}} [options]
   */
  play(name, { loop = THREE.LoopRepeat, timeScale = 1.0, fade = 0.12, force = false } = {}) {
    const next = this.actions[name];
    if (!next) return;
    if (this.currentName === name && !force) {
      next.timeScale = timeScale;
      return;
    }
    const prev = this.currentName ? this.actions[this.currentName] : null;
    next.reset();
    next.setLoop(loop, loop === THREE.LoopOnce ? 1 : Infinity);
    next.clampWhenFinished = loop === THREE.LoopOnce;
    next.timeScale = timeScale;
    next.play();
    if (prev && prev !== next) {
      prev.crossFadeTo(next, fade, false);
    }
    this.currentName = name;
  }

  /**
   * 頭部の3種表情モーフ（'Angry' | 'Surprised' | 'Sad' | 'neutral'）目標ウェイトを設定
   * @param {'Angry'|'Surprised'|'Sad'|'neutral'|null} morphName
   * @param {number} [weight=1.0]
   */
  setMorph(morphName, weight = 1.0) {
    const w = clamp(safeFinite(weight, 1.0), 0, 1);
    this.targetMorph.Angry = morphName === 'Angry' ? w : 0;
    this.targetMorph.Surprised = morphName === 'Surprised' ? w : 0;
    this.targetMorph.Sad = morphName === 'Sad' ? w : 0;
  }

  /**
   * 全表情モーフを即座に 0（無表情）へリセット
   */
  resetMorphs() {
    this.targetMorph.Angry = 0;
    this.targetMorph.Surprised = 0;
    this.targetMorph.Sad = 0;
    this.currentMorph.Angry = 0;
    this.currentMorph.Surprised = 0;
    this.currentMorph.Sad = 0;
    this._applyMorphInfluences();
  }

  /**
   * 現在のモーフウェイトを全頭部メッシュへ反映（内部ヘルパー）
   */
  _applyMorphInfluences() {
    for (let i = 0; i < this.morphMeshes.length; i++) {
      const mesh = this.morphMeshes[i];
      const dict = mesh.morphTargetDictionary;
      const inf = mesh.morphTargetInfluences;
      if (!dict || !inf) continue;
      if (dict.Angry !== undefined) inf[dict.Angry] = this.currentMorph.Angry;
      if (dict.Surprised !== undefined) inf[dict.Surprised] = this.currentMorph.Surprised;
      if (dict.Sad !== undefined) inf[dict.Sad] = this.currentMorph.Sad;
    }
  }

  /**
   * アニメーションミキサーおよび表情モーフ補間を安全に更新
   * ※robo_model.glb 内のクリップがモーフウェイトを0上書きするため、mixer.update() の後に適用
   * @param {number} dt 秒
   */
  update(dt) {
    const safeDt = Math.max(0, safeFinite(dt, 0));
    if (this.mixer && safeDt > 0) {
      this.mixer.update(safeDt);
    }

    if (this.morphMeshes.length > 0) {
      const k = 1 - Math.exp(-14 * Math.min(safeDt, 0.05));
      this.currentMorph.Angry += (this.targetMorph.Angry - this.currentMorph.Angry) * k;
      this.currentMorph.Surprised += (this.targetMorph.Surprised - this.currentMorph.Surprised) * k;
      this.currentMorph.Sad += (this.targetMorph.Sad - this.currentMorph.Sad) * k;
      this._applyMorphInfluences();
    }
  }

  /**
   * ミキサー参照を解放
   */
  dispose() {
    if (this.mixer) {
      try {
        this.mixer.stopAllAction();
        if (this.rootModel) {
          this.mixer.uncacheRoot(this.rootModel);
        }
      } catch (_e) {}
    }
    this.actions = Object.create(null);
    this.morphMeshes.length = 0;
    this.currentName = null;
  }
}