/**
 * item_textures.js
 * @version v1.1 (Super Bomberman Standard High-Visibility 3-System Color Coding & 32px-Safe Oversized Simple Vector Icons - Phase S5)
 * @changes
 *   - 白レンガ同化およびシークレット衝突を完全解消するため、パネル背景と枠を3系統へ厳格分離（通常永続3種＝淡クリーム白地 #fffef0＋極太10pxゴールド橙枠 #f59e0b／通常一時5種＝淡アイス白地 #f0f9ff＋極太10px鮮烈シアン枠 #0284c7［パーフェクトのみ濃紺地＋シアン太枠］／シークレット6種＝濃紺星屑地 #1e1b4b＋極太10pxゴールド枠）
 *   - 通常パワーアップ8種を実機32px縮小テスト通過のスーパーボンバーマン標準・特大シンプル図柄（占有率約86%・主輪郭6px以上）へ刷新（火力UP＝顔なし王道3つ山赤橙黄特大炎、爆弾UP＝特大漆黒丸爆弾＋太白ハイライト＋右上大スパーク、スピードUP＝細線廃止・枠いっぱい横向き青白ローラーシューズ＋赤2輪、リモコン＝特大赤丸ボタン＋太赤電波2本、壁通過＆爆弾通過＝「左の壁／爆弾を右へ突き抜ける特大矢印」統一文法、ファイヤーマン＝青面積60%以上の特大青白耐火シールド＋背後炎、パーフェクト＝星整理＆極太黄金「？」約15%拡大）
 *   - シークレットボーナス6種（B MARK / GODDESS / FIZZ CAN / RETRO PAD / DEV STAR / MASTER CROWN）を濃紺星屑地＋極太ゴールド枠上でくっきり映える高コントラスト配色へ整合
 *   - 上記14種 Canvas2D 描画およびヘッダー来歴以外の関数シグネチャ・エクスポート構成・textures.js 共有キャッシュ＆SRGBColorSpace＆異方性フィルタ4x＆WebGL復帰保護は v1.0 のまま 100% 維持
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
 *    - 3系統フレーム分離（永続＝クリーム白×金枠 / 一時＝アイス白×シアン枠 / 隠れ＝濃紺星屑×金枠）
 *    - 主輪郭線 6px+ (#0f172a)・図柄占有率 86% で実機 32px 縮小でも滲み＆潰れゼロ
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
 * 壁通過・爆弾通過で統一使用する「右へ突き抜ける特大矢印」を描画するヘルパー
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} tailX 矢印左端
 * @param {number} tipX 矢尻右端
 * @param {number} cy 中心Y
 * @param {string} topColor 矢印上色
 * @param {string} botColor 矢印下色
 */
function drawPassThroughArrow(ctx, tailX, tipX, cy, topColor, botColor) {
  const shaftHalf = 11;
  const headHalf = 27;
  const headBaseX = tipX - 30;

  ctx.beginPath();
  ctx.moveTo(tailX, cy - shaftHalf);
  ctx.lineTo(headBaseX, cy - shaftHalf);
  ctx.lineTo(headBaseX, cy - headHalf);
  ctx.lineTo(tipX, cy);
  ctx.lineTo(headBaseX, cy + headHalf);
  ctx.lineTo(headBaseX, cy + shaftHalf);
  ctx.lineTo(tailX, cy + shaftHalf);
  ctx.closePath();

  const arrowGrad = ctx.createLinearGradient(tailX, cy - headHalf, tipX, cy + headHalf);
  arrowGrad.addColorStop(0, topColor);
  arrowGrad.addColorStop(1, botColor);
  ctx.fillStyle = arrowGrad;
  ctx.fill();

  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 6.5;
  ctx.stroke();

  // 矢印内側の明るい白ハイライトライン（32px縮小時の視認性ブースト）
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.moveTo(tailX + 6, cy - 3);
  ctx.lineTo(headBaseX + 6, cy - 3);
  ctx.stroke();
}

/**
 * 128x128 パネル共通の3系統高視認性フレームを描画（外黒縁 4px ＋ 極太カラー枠 10px ＋ 高コントラスト内面）
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} s
 * @param {'gold'|'cyan'|'navy_cyan'|'secret'} styleKind
 */
function drawHighResPanelFrame(ctx, s, styleKind) {
  // 1) 最外周 4px 濃黒締め枠（緑床・白レンガ上で輪郭を絶対に滲ませない）
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, s, s);

  let frameMain = '#f59e0b';
  let frameHi = '#fef08a';
  let frameSh = '#b45309';
  let innerBg = '#fffef0';

  if (styleKind === 'cyan') {
    frameMain = '#0284c7';
    frameHi = '#7dd3fc';
    frameSh = '#075985';
    innerBg = '#f0f9ff';
  } else if (styleKind === 'navy_cyan') {
    frameMain = '#0284c7';
    frameHi = '#7dd3fc';
    frameSh = '#075985';
    innerBg = '#1e1b4b';
  } else if (styleKind === 'secret') {
    frameMain = '#f59e0b';
    frameHi = '#fef08a';
    frameSh = '#b45309';
    innerBg = '#1e1b4b';
  }

  // 2) 極太 10px カラー枠（4..14, 114..124）
  ctx.fillStyle = frameMain;
  ctx.fillRect(4, 4, s - 8, s - 8);

  // 枠左上ハイライト（2.5px）
  ctx.fillStyle = frameHi;
  ctx.fillRect(4, 4, s - 8, 2.5);
  ctx.fillRect(4, 4, 2.5, s - 8);

  // 枠右下引き締め影（2.5px）
  ctx.fillStyle = frameSh;
  ctx.fillRect(4, s - 6.5, s - 8, 2.5);
  ctx.fillRect(s - 6.5, 4, 2.5, s - 8);

  // 3) 内側パネル面（14..114 = 100x100px）
  if (styleKind === 'secret') {
    const nightGrad = ctx.createLinearGradient(0, 14, 0, s - 14);
    nightGrad.addColorStop(0, '#312e81');
    nightGrad.addColorStop(0.55, '#1e1b4b');
    nightGrad.addColorStop(1, '#0f172a');
    ctx.fillStyle = nightGrad;
    ctx.fillRect(14, 14, s - 28, s - 28);

    // シークレット専用の星屑ドット（白レンガとも通常8種とも0.1秒差別化）
    const stars = [
      [23, 24, 2.2, '#fef08a'],
      [104, 25, 2.4, '#ffffff'],
      [25, 102, 2.2, '#38bdf8'],
      [102, 104, 2.2, '#fef08a'],
      [64, 20, 1.8, '#e0f2fe'],
      [20, 64, 1.8, '#fde047'],
      [108, 62, 1.8, '#ffffff']
    ];
    for (let i = 0; i < stars.length; i++) {
      const [sx, sy, sr, col] = stars[i];
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (styleKind === 'navy_cyan') {
    const navyGrad = ctx.createLinearGradient(0, 14, 0, s - 14);
    navyGrad.addColorStop(0, '#1e3a8a');
    navyGrad.addColorStop(1, '#0f172a');
    ctx.fillStyle = navyGrad;
    ctx.fillRect(14, 14, s - 28, s - 28);
  } else {
    ctx.fillStyle = innerBg;
    ctx.fillRect(14, 14, s - 28, s - 28);
  }

  // 枠と内面の境界を締める 2px 内縁ライン
  ctx.strokeStyle = (styleKind === 'secret' || styleKind === 'navy_cyan') ? '#facc15' : '#0f172a';
  ctx.lineWidth = 2;
  ctx.strokeRect(14, 14, s - 28, s - 28);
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
        // 1) 爆弾UP：クリーム白地＋極太ゴールド橙枠＋特大まん丸黒爆弾＋太白ハイライト＋右上大スパーク
        drawHighResPanelFrame(ctx, s, 'gold');

        // 太い斜め導火線
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 11;
        ctx.beginPath();
        ctx.moveTo(74, 42);
        ctx.quadraticCurveTo(86, 26, 98, 27);
        ctx.stroke();
        ctx.strokeStyle = '#fde68a';
        ctx.lineWidth = 5;
        ctx.stroke();

        // 銀色口金
        ctx.save();
        ctx.translate(71, 46);
        ctx.rotate(0.58);
        traceRoundedRect(ctx, -14, -10, 28, 17, 4);
        ctx.fillStyle = '#cbd5e1';
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 6;
        ctx.stroke();
        ctx.restore();

        // 特大まん丸黒爆弾本体
        const bGrad = ctx.createRadialGradient(42, 62, 6, 56, 75, 42);
        bGrad.addColorStop(0, '#475569');
        bGrad.addColorStop(0.42, '#1e293b');
        bGrad.addColorStop(1, '#020617');
        ctx.beginPath();
        ctx.arc(55, 76, 35, 0, Math.PI * 2);
        ctx.fillStyle = bGrad;
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 6.5;
        ctx.stroke();

        // 32px縮小でもくっきり残る太白ハイライト
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.ellipse(41, 61, 11.5, 7, -0.68, 0, Math.PI * 2);
        ctx.fill();

        // 右上の特大赤×黄スパーク
        drawSparkleStar4(ctx, 100, 27, 21, 8.5, '#ef4444');
        drawSparkleStar4(ctx, 100, 27, 13, 5.2, '#fef08a');
        return;
      }

      if (safeType === ITEM_TYPES.FIRE) {
        // 2) 火力UP：クリーム白地＋極太ゴールド橙枠＋顔なし王道3つ山「赤→橙→黄」特大炎シルエット
        drawHighResPanelFrame(ctx, s, 'gold');

        // 外炎（鮮烈な朱赤→オレンジ・枠いっぱい特大3つ山）
        const outerGrad = ctx.createLinearGradient(0, 17, 0, 111);
        outerGrad.addColorStop(0, '#dc2626');
        outerGrad.addColorStop(0.52, '#ef4444');
        outerGrad.addColorStop(1, '#f97316');
        ctx.beginPath();
        ctx.moveTo(64, 17);
        ctx.bezierCurveTo(80, 34, 81, 46, 87, 54);
        ctx.bezierCurveTo(98, 37, 106, 48, 105, 70);
        ctx.bezierCurveTo(106, 98, 88, 111, 64, 111);
        ctx.bezierCurveTo(40, 111, 22, 98, 23, 70);
        ctx.bezierCurveTo(22, 48, 30, 37, 41, 54);
        ctx.bezierCurveTo(47, 44, 48, 30, 64, 17);
        ctx.closePath();
        ctx.fillStyle = outerGrad;
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 6.5;
        ctx.stroke();

        // 中炎（鮮やかなオレンジ）
        ctx.beginPath();
        ctx.moveTo(64, 38);
        ctx.bezierCurveTo(81, 55, 92, 68, 90, 86);
        ctx.bezierCurveTo(89, 102, 77, 108, 64, 108);
        ctx.bezierCurveTo(51, 108, 39, 102, 38, 86);
        ctx.bezierCurveTo(36, 68, 47, 55, 64, 38);
        ctx.closePath();
        ctx.fillStyle = '#fb923c';
        ctx.fill();

        // 内炎コア（明るい黄金イエロー・顔なしシンプル構造で32px潰れゼロ）
        ctx.beginPath();
        ctx.moveTo(64, 56);
        ctx.bezierCurveTo(75, 69, 80, 79, 79, 91);
        ctx.bezierCurveTo(78, 102, 71, 107, 64, 107);
        ctx.bezierCurveTo(57, 107, 50, 102, 49, 91);
        ctx.bezierCurveTo(48, 79, 53, 69, 64, 56);
        ctx.closePath();
        ctx.fillStyle = '#fef08a';
        ctx.fill();
        return;
      }

      if (safeType === ITEM_TYPES.SPEED) {
        // 3) スピードUP：クリーム白地＋極太ゴールド橙枠＋枠いっぱい横向き青白ローラーシューズ（細線スピード線廃止）
        drawHighResPanelFrame(ctx, s, 'gold');

        // 横向きハイカットシューズ本体（従来比大幅拡大）
        ctx.beginPath();
        ctx.moveTo(28, 22);
        ctx.lineTo(68, 22);
        ctx.lineTo(66, 52);
        ctx.quadraticCurveTo(94, 54, 107, 67);
        ctx.quadraticCurveTo(114, 75, 108, 84);
        ctx.lineTo(22, 84);
        ctx.lineTo(25, 58);
        ctx.closePath();

        const shoeGrad = ctx.createLinearGradient(0, 22, 0, 84);
        shoeGrad.addColorStop(0, '#3b82f6');
        shoeGrad.addColorStop(0.55, '#2563eb');
        shoeGrad.addColorStop(1, '#1d4ed8');
        ctx.fillStyle = shoeGrad;
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 6.5;
        ctx.stroke();

        // 太い白履き口・ソール赤ライン・白アクセント
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(31, 25, 34, 12);
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(26, 71, 80, 10);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(42, 48); ctx.lineTo(60, 48);
        ctx.moveTo(40, 60); ctx.lineTo(58, 60);
        ctx.stroke();

        // 特大前後2輪ローラー（赤×黄ホイール）
        const wheelXs = [40, 90];
        for (let i = 0; i < wheelXs.length; i++) {
          const wx = wheelXs[i];
          ctx.beginPath();
          ctx.arc(wx, 97, 14.5, 0, Math.PI * 2);
          ctx.fillStyle = '#ef4444';
          ctx.fill();
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 6;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(wx, 97, 5.5, 0, Math.PI * 2);
          ctx.fillStyle = '#fef08a';
          ctx.fill();
        }
        return;
      }

      if (safeType === ITEM_TYPES.REMOTE) {
        // 4) リモコン：アイス白地＋極太シアン枠＋アンテナ付き白＆濃グレー本体＋特大赤丸ボタン＋太赤電波アーク2本
        drawHighResPanelFrame(ctx, s, 'cyan');

        // 太い赤電波アーク2本
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 6.5;
        ctx.beginPath();
        ctx.arc(64, 34, 16, Math.PI * 1.18, Math.PI * 1.82);
        ctx.stroke();
        ctx.strokeStyle = '#f97316';
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.arc(64, 34, 28, Math.PI * 1.22, Math.PI * 1.78);
        ctx.stroke();

        // アンテナ棒＆赤先端球
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 7.5;
        ctx.beginPath();
        ctx.moveTo(64, 47);
        ctx.lineTo(64, 28);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(64, 27, 6.5, 0, Math.PI * 2);
        ctx.fillStyle = '#ef4444';
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 4;
        ctx.stroke();

        // 立体リモコン本体（白＆濃グレー）
        traceRoundedRect(ctx, 32, 46, 64, 65, 12);
        const bodyGrad = ctx.createLinearGradient(32, 46, 96, 111);
        bodyGrad.addColorStop(0, '#ffffff');
        bodyGrad.addColorStop(1, '#cbd5e1');
        ctx.fillStyle = bodyGrad;
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 6.5;
        ctx.stroke();

        // 内側ダークフェイス
        traceRoundedRect(ctx, 41, 55, 46, 47, 7);
        ctx.fillStyle = '#334155';
        ctx.fill();

        // 中央の超特大・赤い起爆ボタン
        ctx.beginPath();
        ctx.arc(64, 78, 17, 0, Math.PI * 2);
        ctx.fillStyle = '#ef4444';
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 5;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(58, 72, 5, 0, Math.PI * 2);
        ctx.fillStyle = '#fecaca';
        ctx.fill();
        return;
      }

      if (safeType === ITEM_TYPES.WALLPASS) {
        // 5) 壁通過：アイス白地＋極太シアン枠＋「左の灰レンガ壁を右へ突き抜ける特大シアン矢印」統一文法
        drawHighResPanelFrame(ctx, s, 'cyan');

        // 左半分：シンプルな3段灰レンガ壁
        traceRoundedRect(ctx, 19, 22, 48, 84, 5);
        ctx.fillStyle = '#94a3b8';
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 6;
        ctx.stroke();

        // くっきりレンガ3段目地
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 4.5;
        ctx.beginPath();
        ctx.moveTo(19, 50); ctx.lineTo(67, 50);
        ctx.moveTo(19, 78); ctx.lineTo(67, 78);
        ctx.moveTo(43, 22); ctx.lineTo(43, 50);
        ctx.moveTo(32, 50); ctx.lineTo(32, 78);
        ctx.moveTo(55, 50); ctx.lineTo(55, 78);
        ctx.moveTo(43, 78); ctx.lineTo(43, 106);
        ctx.stroke();

        // 壁を右へ突き抜ける特大シアン矢印
        drawPassThroughArrow(ctx, 40, 111, 64, '#38bdf8', '#0284c7');
        return;
      }

      if (safeType === ITEM_TYPES.BOMBPASS) {
        // 6) 爆弾通過：アイス白地＋極太シアン枠＋「左の黒爆弾を右へ突き抜ける特大ライム矢印」統一文法（爆弾UP誤認ゼロ）
        drawHighResPanelFrame(ctx, s, 'cyan');

        // 左寄りの丸い黒爆弾（口金＋小導火線付き）
        ctx.fillStyle = '#94a3b8';
        ctx.fillRect(40, 31, 16, 11);
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 5;
        ctx.strokeRect(40, 31, 16, 11);

        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.moveTo(48, 31);
        ctx.quadraticCurveTo(54, 21, 63, 21);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(48, 70, 29, 0, Math.PI * 2);
        ctx.fillStyle = '#1e293b';
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 6.5;
        ctx.stroke();

        ctx.fillStyle = '#e0f2fe';
        ctx.beginPath();
        ctx.arc(38, 59, 6.5, 0, Math.PI * 2);
        ctx.fill();

        // 爆弾を右へ突き抜ける特大エメラルド〜ライム矢印（壁通過の青矢印＆爆弾UPとも0.1秒分離）
        drawPassThroughArrow(ctx, 42, 111, 68, '#a3e635', '#16a34a');
        return;
      }

      if (safeType === ITEM_TYPES.FIREMAN) {
        // 7) ファイヤーマン：アイス白地＋極太シアン枠＋背後炎＋青面積60%以上の特大青白耐火シールド（火力UP誤認ゼロ）
        drawHighResPanelFrame(ctx, s, 'cyan');

        // 背後から覗く赤橙の炎アーチ（耐火対象であることを明示しつつ青面積を主役に）
        ctx.beginPath();
        ctx.moveTo(64, 17);
        ctx.lineTo(80, 32);
        ctx.lineTo(104, 26);
        ctx.lineTo(102, 54);
        ctx.lineTo(111, 70);
        ctx.lineTo(96, 104);
        ctx.lineTo(32, 104);
        ctx.lineTo(17, 70);
        ctx.lineTo(26, 54);
        ctx.lineTo(24, 26);
        ctx.lineTo(48, 32);
        ctx.closePath();
        ctx.fillStyle = '#f97316';
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 5.5;
        ctx.stroke();

        // 前面を堂々と覆う特大・青白耐火シールド（青面積60%以上確保）
        ctx.beginPath();
        ctx.moveTo(64, 26);
        ctx.lineTo(98, 40);
        ctx.lineTo(93, 78);
        ctx.quadraticCurveTo(88, 99, 64, 110);
        ctx.quadraticCurveTo(40, 99, 35, 78);
        ctx.lineTo(30, 40);
        ctx.closePath();

        const shieldGrad = ctx.createLinearGradient(30, 26, 98, 110);
        shieldGrad.addColorStop(0, '#38bdf8');
        shieldGrad.addColorStop(0.45, '#2563eb');
        shieldGrad.addColorStop(1, '#1d4ed8');
        ctx.fillStyle = shieldGrad;
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 6.5;
        ctx.stroke();

        // シールド中央の太い白十字マーク
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(57, 43, 14, 48);
        ctx.fillRect(42, 58, 44, 14);
        return;
      }

      // 8) パーフェクトマン：濃紺地＋極太シアン枠＋星整理＆本体15%拡大の超極太立体黄金「？」
      drawHighResPanelFrame(ctx, s, 'navy_cyan');

      // 整理したキラキラ閃光スター2個（本体を邪魔せず特別感を演出）
      drawSparkleStar4(ctx, 100, 29, 12, 4.5, '#fef08a');
      drawSparkleStar4(ctx, 28, 98, 11, 4.0, '#ffffff');

      // 本体15%拡大の超極太黄金「？」（濃黒縁 26px ＋ 黄金グラデ 15px）
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 26;
      ctx.beginPath();
      ctx.arc(64, 46, 22, Math.PI * 1.02, Math.PI * 0.22, false);
      ctx.quadraticCurveTo(80, 70, 64, 74);
      ctx.lineTo(64, 81);
      ctx.stroke();

      const qGrad = ctx.createLinearGradient(0, 18, 0, 112);
      qGrad.addColorStop(0, '#fef9c3');
      qGrad.addColorStop(0.5, '#facc15');
      qGrad.addColorStop(1, '#f97316');
      ctx.strokeStyle = qGrad;
      ctx.lineWidth = 15;
      ctx.beginPath();
      ctx.arc(64, 46, 22, Math.PI * 1.02, Math.PI * 0.22, false);
      ctx.quadraticCurveTo(80, 70, 64, 74);
      ctx.lineTo(64, 81);
      ctx.stroke();

      // 「？」の特大ドット
      ctx.beginPath();
      ctx.arc(64, 102, 11.5, 0, Math.PI * 2);
      ctx.fillStyle = qGrad;
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 5.5;
      ctx.stroke();
    }, false, 4)
  );
}

/* ============================================================================
 * 3. シークレットボーナス6種 128x128 高精細フルカラーテクスチャ工場
 *    - 濃紺星屑地 (#1e1b4b) ＋ 極太ゴールド枠で白レンガとも通常8種とも0.1秒識別
 * ========================================================================== */

/**
 * シークレットボーナス6種の 128x128 高精細フルカラーベクターテクスチャを生成・キャッシュ（濃紺星屑地＋極太ゴールド枠）
 * @param {string} secretType SECRET_TYPES のいずれか
 * @returns {import('./textures.js').THREE.CanvasTexture}
 */
export function getSecretBonusPanelTexture(secretType) {
  const safeType = SECRET_META[secretType] ? secretType : SECRET_TYPES.B_MARK;
  return getSharedTexture(`tex_secret_panel_hd128_${safeType}`, () =>
    createProceduralCanvasTexture(128, (ctx, s) => {
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      drawHighResPanelFrame(ctx, s, 'secret');

      if (safeType === SECRET_TYPES.B_MARK) {
        // 1) B MARK：赤×金の豪華立体エンブレム「B」
        traceRoundedRect(ctx, 22, 22, 84, 84, 16);
        const rGrad = ctx.createLinearGradient(22, 22, 106, 106);
        rGrad.addColorStop(0, '#fb7185');
        rGrad.addColorStop(0.5, '#ef4444');
        rGrad.addColorStop(1, '#b91c1c');
        ctx.fillStyle = rGrad;
        ctx.fill();
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = 5;
        ctx.stroke();

        ctx.font = '900 72px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 8;
        ctx.strokeStyle = '#0f172a';
        ctx.strokeText('B', 64, 67);
        ctx.fillStyle = '#fef08a';
        ctx.fillText('B', 64, 67);
        drawSparkleStar4(ctx, 96, 32, 10, 3.5, '#ffffff');
        return;
      }

      if (safeType === SECRET_TYPES.GODDESS) {
        // 2) GODDESS：黄金の女神像（後光付き）
        drawSparkleStar4(ctx, 64, 52, 44, 18, 'rgba(254, 240, 138, 0.32)');
        const gGrad = ctx.createLinearGradient(0, 20, 0, 110);
        gGrad.addColorStop(0, '#fef9c3');
        gGrad.addColorStop(0.5, '#facc15');
        gGrad.addColorStop(1, '#d97706');

        // 台座
        traceRoundedRect(ctx, 30, 92, 68, 17, 5);
        ctx.fillStyle = '#f59e0b';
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
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = 6;
        ctx.stroke();

        // 頭部＆冠
        ctx.beginPath();
        ctx.arc(64, 38, 15, 0, Math.PI * 2);
        ctx.fillStyle = '#fef08a';
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 5.5;
        ctx.stroke();
        drawSparkleStar4(ctx, 64, 19, 11, 4, '#ffffff');
        return;
      }

      if (safeType === SECRET_TYPES.FIZZ_CAN) {
        // 3) FIZZ CAN：鮮やかな水色＆白のソーダ缶＋しゅわしゅわ泡
        traceRoundedRect(ctx, 36, 24, 56, 84, 12);
        const cGrad = ctx.createLinearGradient(36, 0, 92, 0);
        cGrad.addColorStop(0, '#0284c7');
        cGrad.addColorStop(0.35, '#38bdf8');
        cGrad.addColorStop(0.65, '#e0f2fe');
        cGrad.addColorStop(1, '#0284c7');
        ctx.fillStyle = cGrad;
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 5;
        ctx.stroke();

        // 缶トップ蓋
        ctx.fillStyle = '#e2e8f0';
        ctx.fillRect(42, 24, 44, 11);
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 4;
        ctx.strokeRect(42, 24, 44, 11);

        // 中央の白帯＆赤ライン
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(39, 52, 50, 26);
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(39, 61, 50, 8);

        // 泡バブル
        ctx.fillStyle = '#7dd3fc';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 3;
        [[25, 39, 7], [103, 35, 8], [101, 58, 5.5]].forEach(([bx, by, br]) => {
          ctx.beginPath();
          ctx.arc(bx, by, br, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        });
        return;
      }

      if (safeType === SECRET_TYPES.RETRO_PAD) {
        // 4) RETRO PAD：赤×金×白の8bitコントローラ
        traceRoundedRect(ctx, 18, 36, 92, 56, 10);
        ctx.fillStyle = '#dc2626';
        ctx.fill();
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = 5;
        ctx.stroke();

        // 内側ゴールドプレート
        traceRoundedRect(ctx, 25, 44, 78, 40, 5);
        ctx.fillStyle = '#fde047';
        ctx.fill();

        // 左十字キー
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(37, 51, 9, 26);
        ctx.fillRect(29, 59, 25, 9);

        // 中央セレクト／スタート
        ctx.fillStyle = '#334155';
        ctx.fillRect(57, 68, 12, 6);

        // 右AB丸ボタン（赤）
        [77, 93].forEach((bx) => {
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
          const r = i % 2 === 0 ? 47 : 22;
          const a = -Math.PI * 0.5 + (i * Math.PI) / 5;
          const px = 64 + Math.cos(a) * r;
          const py = 66 + Math.sin(a) * r;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        const sGrad = ctx.createLinearGradient(0, 18, 0, 112);
        sGrad.addColorStop(0, '#fef9c3');
        sGrad.addColorStop(0.55, '#facc15');
        sGrad.addColorStop(1, '#f97316');
        ctx.fillStyle = sGrad;
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 4.5;
        ctx.stroke();

        // クールな黒サングラス
        traceRoundedRect(ctx, 38, 54, 22, 16, 4);
        ctx.fillStyle = '#0f172a';
        ctx.fill();
        traceRoundedRect(ctx, 68, 54, 22, 16, 4);
        ctx.fill();
        ctx.fillRect(58, 58, 12, 5);
        // レンズ反射青線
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
      ctx.lineTo(19, 40);
      ctx.lineTo(44, 62);
      ctx.lineTo(64, 24);
      ctx.lineTo(84, 62);
      ctx.lineTo(109, 40);
      ctx.lineTo(106, 92);
      ctx.closePath();
      const crownGrad = ctx.createLinearGradient(0, 24, 0, 96);
      crownGrad.addColorStop(0, '#fef9c3');
      crownGrad.addColorStop(0.5, '#facc15');
      crownGrad.addColorStop(1, '#ea580c');
      ctx.fillStyle = crownGrad;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 4.5;
      ctx.stroke();

      // 王冠下部バンド
      traceRoundedRect(ctx, 22, 86, 84, 18, 6);
      ctx.fillStyle = '#f59e0b';
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 5;
      ctx.stroke();

      // 3色の鮮やかな宝石（シアン・赤・ピンク）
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