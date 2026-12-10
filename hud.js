/**
 * hud.js
 * @version v2.0 (Vertical Bomberman 30FPS Offscreen Vertical Mini-Radar, Default-OFF & Camera Band Highlight - Phase 15)
 * @changes
 *   - 旧アプリBのランキングパネル・相対追従円形レーダーを、縦型スクロールボンバーマン専用の「30FPS Offscreen Canvas 縦型ミニレーダー（VerticalRadarManager）」へ刷新
 *   - 盤面右列の視界を塞がないようデフォルト OFF（isOpen = false）とし、#btn-radar の1タップで #radar-box（.is-open）を開閉する省スペース設計へ統一（OFF時は描画を完全スキップし負荷ゼロ）
 *   - 2フレームに1回（30FPS）の Offscreen Canvas 描画キャッシュ・try-finally ＋ ctx.save()/ctx.restore() 保護・shadowBlur 不使用の設計を完全継承
 *   - ソロ 11x25 / 将来マルチ 11x19 の盤面寸法へ動的フィットし、ハードウォール・ソフトレンガ・露出アイテム・封印/開錠扉・爆弾・爆風・敵・最大4人プレイヤー（4色パレット連動）・現在カメラ可視帯（getVisibleZBounds）を高視認性描画
 *
 * Tier 4 UIモジュール：30FPS Offscreen Canvas 縦型ミニレーダー描画・開閉マネージャー
 */

import {
  CELL_TYPE,
  GRID_COLS,
  SOLO_GRID_ROWS,
  MAX_PLAYERS,
  ROBOT_COLOR_CSS,
  ENEMY_TYPES,
  clamp,
  safeFinite
} from './constants.js?v=1';

import {
  gridIndex,
  worldToGridRow
} from './stages.js?v=1';

import {
  stageRuntime,
  players,
  entities
} from './world_state.js?v=1';

import {
  getVisibleZBounds
} from './camera.js?v=1';

/* ============================================================================
 * 1. 定数・事前確保ワークバッファ（GCスパイク根絶）
 * ========================================================================== */

/** レーダーキャンバス内部論理解像度（CSS 66x150px に対し 2x 鮮明描画） */
const RADAR_CANVAS_W = 132;
const RADAR_CANVAS_H = 300;

/** 盤面描画パディング（内部ピクセル） */
const RADAR_PAD_X = 6;
const RADAR_PAD_Y = 6;

/** getVisibleZBounds() 用事前確保バッファ（毎フレーム生成ゼロ） */
const _visZBounds = { zMin: -12, zMax: 12, lookZ: 0 };

/* ============================================================================
 * 2. 30FPS Offscreen 縦型ミニレーダーマネージャー（VerticalRadarManager）
 * ========================================================================== */

export class VerticalRadarManager {
  constructor() {
    /** デフォルト OFF（通常プレイ時の盤面視界 100% クリア確保） */
    this.isOpen = false;

    /** 表示先DOM参照 */
    this.boxEl = null;
    this.btnEl = null;
    this.canvasEl = null;
    this.ctx = null;

    /** 30FPS キャッシュ用 Offscreen 内部キャンバス */
    this.offscreenCanvas = null;
    this.offscreenCtx = null;

    /** スロットリング用フレームカウンタ（2フレームに1回＝30FPS更新） */
    this.frameCount = 0;

    /** 開いた直後の初回フレームは即座に最新描画するための強制フラグ */
    this.forceDirty = true;
  }

  /**
   * レーダーDOM参照と Offscreen Canvas を初期化
   */
  init() {
    if (typeof document === 'undefined') return;

    this.boxEl = document.getElementById('radar-box');
    this.btnEl = document.getElementById('btn-radar');
    this.canvasEl = document.getElementById('radar-canvas');

    if (this.canvasEl) {
      this.canvasEl.width = RADAR_CANVAS_W;
      this.canvasEl.height = RADAR_CANVAS_H;
      this.ctx = this.canvasEl.getContext('2d', { alpha: false });
    }

    if (!this.offscreenCanvas) {
      this.offscreenCanvas = document.createElement('canvas');
      this.offscreenCanvas.width = RADAR_CANVAS_W;
      this.offscreenCanvas.height = RADAR_CANVAS_H;
      this.offscreenCtx = this.offscreenCanvas.getContext('2d', { alpha: false });
    }

    this.applyVisibilityDOM();
  }

  /**
   * 現在の開閉状態を DOM クラスへ同期
   */
  applyVisibilityDOM() {
    if (this.boxEl) {
      this.boxEl.classList.toggle('is-open', this.isOpen);
    }
    if (this.btnEl) {
      this.btnEl.classList.toggle('is-on', this.isOpen);
    }
  }

  /**
   * レーダー開閉を明示設定
   * @param {boolean} open
   * @returns {boolean}
   */
  setOpen(open) {
    const next = Boolean(open);
    if (this.isOpen === next) return this.isOpen;
    this.isOpen = next;
    if (this.isOpen) {
      this.forceDirty = true;
    }
    this.applyVisibilityDOM();
    return this.isOpen;
  }

  /**
   * レーダー表示の ON / OFF トグル（#btn-radar タップから呼び出し）
   * @returns {boolean} 切替後の isOpen
   */
  toggle() {
    return this.setOpen(!this.isOpen);
  }

  /**
   * ステージ切替・リトライ時の再描画予約
   */
  markDirty() {
    this.forceDirty = true;
  }

  /**
   * Offscreen Canvas へ現在盤面・カメラ可視帯・エンティティを描画（shadowBlur 不使用・try-finally 保護）
   */
  _renderOffscreen() {
    const rCtx = this.offscreenCtx;
    if (!rCtx) return;

    const cols = Math.max(5, Math.floor(safeFinite(stageRuntime.cols, GRID_COLS)));
    const rows = Math.max(5, Math.floor(safeFinite(stageRuntime.rows, SOLO_GRID_ROWS)));
    const grid = stageRuntime.grid;

    const availW = RADAR_CANVAS_W - RADAR_PAD_X * 2;
    const availH = RADAR_CANVAS_H - RADAR_PAD_Y * 2;
    const cellSize = Math.min(availW / cols, availH / rows);
    const boardW = cellSize * cols;
    const boardH = cellSize * rows;
    const originX = (RADAR_CANVAS_W - boardW) * 0.5;
    const originY = (RADAR_CANVAS_H - boardH) * 0.5;

    try {
      rCtx.save();

      // 1) 背景クリア（暗色ネイビー）
      rCtx.fillStyle = '#07101f';
      rCtx.fillRect(0, 0, RADAR_CANVAS_W, RADAR_CANVAS_H);

      // 盤面フロアベース
      rCtx.fillStyle = '#112b26';
      rCtx.fillRect(originX, originY, boardW, boardH);

      // 2) ハードウォール（外周壁・柱）＆ ソフトレンガの一括色別描画
      rCtx.fillStyle = '#475569';
      for (let r = 0; r < rows; r++) {
        const py = originY + r * cellSize;
        for (let c = 0; c < cols; c++) {
          if (grid[gridIndex(c, r, cols)] === CELL_TYPE.HARD_WALL) {
            rCtx.fillRect(originX + c * cellSize, py, cellSize - 0.5, cellSize - 0.5);
          }
        }
      }

      rCtx.fillStyle = '#b45309';
      for (let r = 0; r < rows; r++) {
        const py = originY + r * cellSize;
        for (let c = 0; c < cols; c++) {
          if (grid[gridIndex(c, r, cols)] === CELL_TYPE.SOFT_BRICK) {
            rCtx.fillRect(originX + c * cellSize + 0.5, py + 0.5, cellSize - 1.2, cellSize - 1.2);
          }
        }
      }

      // 3) 露出済みアイテム（ゴールドドット）
      const items = entities.items;
      if (items.length > 0) {
        rCtx.fillStyle = '#fde047';
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          if (!it || !it.revealed || it.collected || it.destroyed) continue;
          const ix = originX + (it.col + 0.5) * cellSize;
          const iy = originY + (it.row + 0.5) * cellSize;
          rCtx.fillRect(ix - 2.4, iy - 2.4, 4.8, 4.8);
        }
      }

      // 4) 露出済み出口の扉（封印＝赤 / 開錠＝エメラルド発光四角）
      const door = stageRuntime.door;
      if (door.exists && door.revealed) {
        const dx = originX + door.col * cellSize;
        const dy = originY + door.row * cellSize;
        rCtx.fillStyle = door.open ? '#34d399' : '#f43f5e';
        rCtx.fillRect(dx + 0.5, dy + 0.5, cellSize - 1, cellSize - 1);
        rCtx.strokeStyle = '#ffffff';
        rCtx.lineWidth = 1.4;
        rCtx.strokeRect(dx + 0.8, dy + 0.8, cellSize - 1.6, cellSize - 1.6);
      }

      // 5) 爆風セル（鮮烈オレンジ・黄）
      const blasts = entities.blasts;
      if (blasts.length > 0) {
        rCtx.fillStyle = '#fb923c';
        for (let i = 0; i < blasts.length; i++) {
          const bl = blasts[i];
          if (!bl || !bl.alive) continue;
          rCtx.fillRect(
            originX + bl.col * cellSize + 0.5,
            originY + bl.row * cellSize + 0.5,
            cellSize - 1,
            cellSize - 1
          );
        }
      }

      // 6) 設置中の爆弾（黒コア＋アンバー枠円）
      const bombs = entities.bombs;
      if (bombs.length > 0) {
        for (let i = 0; i < bombs.length; i++) {
          const b = bombs[i];
          if (!b || !b.alive) continue;
          const bx = originX + (b.col + 0.5) * cellSize;
          const by = originY + (b.row + 0.5) * cellSize;
          rCtx.fillStyle = '#0f172a';
          rCtx.beginPath();
          rCtx.arc(bx, by, Math.max(2.5, cellSize * 0.34), 0, Math.PI * 2);
          rCtx.fill();
          rCtx.strokeStyle = '#fbbf24';
          rCtx.lineWidth = 1.4;
          rCtx.stroke();
        }
      }

      // 7) 敵キャラクター（通常＝鮮烈ローズレッド / ポンタン＝アンバーオレンジ＋白点）
      const enemies = entities.enemies;
      if (enemies.length > 0) {
        const enemyR = Math.max(2.6, cellSize * 0.34);
        for (let i = 0; i < enemies.length; i++) {
          const en = enemies[i];
          if (!en || !en.alive) continue;
          const ex = originX + (safeFinite(en.x, 0) + cols * 0.5) * cellSize;
          const ey = originY + (safeFinite(en.z, 0) + rows * 0.5) * cellSize;
          if (!Number.isFinite(ex) || !Number.isFinite(ey)) continue;

          rCtx.fillStyle = en.type === ENEMY_TYPES.PONTAN ? '#f97316' : '#fb7185';
          rCtx.beginPath();
          rCtx.arc(ex, ey, enemyR, 0, Math.PI * 2);
          rCtx.fill();

          rCtx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
          rCtx.lineWidth = 0.9;
          rCtx.stroke();
        }
      }

      // 8) 現在のカメラ可視帯ハイライト（縦スクロール現在位置を一目で把握）
      const vis = getVisibleZBounds(_visZBounds);
      const topRow = clamp(worldToGridRow(vis.zMin, rows), 0, rows - 1);
      const botRow = clamp(worldToGridRow(vis.zMax, rows), topRow, rows - 1);
      const bandTopY = originY + topRow * cellSize;
      const bandH = Math.max(cellSize, (botRow - topRow + 1) * cellSize);

      rCtx.fillStyle = 'rgba(56, 189, 248, 0.08)';
      rCtx.fillRect(originX, bandTopY, boardW, bandH);
      rCtx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
      rCtx.lineWidth = 1.4;
      rCtx.strokeRect(originX + 0.7, bandTopY + 0.7, boardW - 1.4, bandH - 1.4);

      // 9) アクティブプレイヤー（最大4色対応・自機は白輪郭強調）
      const playerR = Math.max(3.2, cellSize * 0.42);
      for (let s = MAX_PLAYERS - 1; s >= 0; s--) {
        const p = players[s];
        if (!p || !p.active || !p.alive || p.isDead) continue;
        const px = originX + (safeFinite(p.x, 0) + cols * 0.5) * cellSize;
        const py = originY + (safeFinite(p.z, 0) + rows * 0.5) * cellSize;
        if (!Number.isFinite(px) || !Number.isFinite(py)) continue;

        const colorCss = ROBOT_COLOR_CSS[p.colorIdx % ROBOT_COLOR_CSS.length] || '#38bdf8';

        rCtx.fillStyle = colorCss;
        rCtx.beginPath();
        rCtx.arc(px, py, playerR, 0, Math.PI * 2);
        rCtx.fill();

        rCtx.strokeStyle = p.isLocal ? '#ffffff' : 'rgba(15, 23, 42, 0.95)';
        rCtx.lineWidth = p.isLocal ? 1.8 : 1.1;
        rCtx.stroke();
      }
    } catch (err) {
      console.warn('[HUD] Radar offscreen draw error intercepted:', err);
    } finally {
      rCtx.restore();
    }
  }

  /**
   * メイン描画ループから毎フレーム呼び出す更新メソッド
   * - OFF 時は完全スキップ（CPU/GPU 負荷 0）
   * - ON 時は 2フレームに1回（30FPS）Offscreen Canvas を更新して本キャンバスへ転送
   */
  update() {
    if (!this.isOpen || !this.ctx || !this.offscreenCanvas) return;

    const shouldRedraw = this.forceDirty || (this.frameCount % 2 === 0);
    if (shouldRedraw) {
      this.forceDirty = false;
      this._renderOffscreen();
      try {
        this.ctx.drawImage(this.offscreenCanvas, 0, 0);
      } catch (err) {
        console.warn('[HUD] Radar blit error intercepted:', err);
      }
    }

    this.frameCount = (this.frameCount + 1) & 0x3fffffff;
  }
}

export const RadarHUD = new VerticalRadarManager();