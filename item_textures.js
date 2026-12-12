/**
 * item_textures.js
 * @version v1.0 (128x128 High-Res Full-Color Vector Item & Secret Bonus Panel Textures - Refactor Phase RF4)
 * @changes
 *   - materials.js (v2.6) から 128x128 高精細フルカラー Canvas2D ベクター描画14種（通常パワーアップ8種 getClassicItemPanelTexture およびシークレットボーナス6種 getSecretBonusPanelTexture）と共通描画ヘルパー（traceRoundedRect / drawSparkleStar4 / drawHighResPanelFrame）を独立モジュールへ新規分離
 *   - textures.js (v1.0) の共有テクスチャ保護キャッシュ（getSharedTexture / createProceduralCanvasTexture）へ片方向接続し、SRGBColorSpace・ミップマップ・異方性フィルタ 4x・WebGL復帰保護を 1 ピクセルも改変せず完全維持（純粋構造リファクタリング）
 *
 * @history
 *   - v1.0 (Refactor Phase RF4): materials.js (v2.6) の4分割リファクタリング第2弾として、128x128 高精細アイテム＆シークレット図柄描画14種を専用分離
 *
 * Tier 2 機構モジュール：128x128 高精細フルカラー パワーアップ8種 ＆ シークレットボーナス6種テクスチャ工場
 */

import {
  ITEM_TYPES,
  ITEM_META,
  SECRET_TYPES,
  SECRET_META
} from './constants.js?v=1';

import {
  getSharedTexture,
  createProceduralCanvasTexture
} from './textures.js?v=1';

/* ============================================================================
 * 1. 128x128 高精細フルカラーベクター共通描画ヘルパー
 *    - 主輪郭線 5〜6px (#0f172a)・図柄占有率 76%+ で iPhone SE でも滲みゼロ＆0.1秒識別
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

/* ============================================================================
 * 2. 通常パワーアップ8種 128x128 高精細フルカラーテクスチャ工場
 * ========================================================================== */

/**
 * 通常パワーアップ8種の 128x128 高精細フルカラーベクターテクスチャを生成・キャッシュ
 * @param {string} itemType ITEM_TYPES のいずれか
 * @returns {import('./textures.js').THREE.CanvasTexture}
 */
export function getClassicItemPanelTexture(itemType) {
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

/* ============================================================================
 * 3. シークレットボーナス6種 128x128 高精細フルカラーテクスチャ工場
 * ========================================================================== */

/**
 * シークレットボーナス6種の 128x128 高精細フルカラーベクターテクスチャを生成・キャッシュ（白パール地＋カラフル図柄）
 * @param {string} secretType SECRET_TYPES のいずれか
 * @returns {import('./textures.js').THREE.CanvasTexture}
 */
export function getSecretBonusPanelTexture(secretType) {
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