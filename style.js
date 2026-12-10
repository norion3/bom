/**
 * style.js
 * @version v2.2 (Main UI Styles Slimming after Debug & Lobby/Waiting CSS Extraction - Refactor Phase R3)
 * @changes
 *   - debug_tools.js (v1.0) へ移設済みの旧セクション13（フル機能デバッグ UI CSS）を除去
 *   - lobby_ui.js (v1.0) へ移設済みの旧セクション15-1〜15-3（EntryShield / ロビー / 待機室 CSS）およびセクション14内のロビー・待機室向け @media 記述を除去
 *   - 本編 UI 全スタイル（セクション1〜12・14）および #overlay-modal 内マルチ1〜4位確定リザルトテーブル CSS（セクション13へ整理）のみを残置しスリム化
 *
 * @history
 *   - v2.1 (Phase 31): Stage B EntryShield・マルチプレイロビー・マッチング待機室・マルチ1〜4位確定リザルトテーブル（.multi-rank-list / #btn-modal-lobby）のスタイルを追加
 *   - v2.0 (Phase 13): 縦型スクロールボンバーマン専用自己完結スタイルシート（iOS WebKit完全マスク・上段30px HUD・オフスクリーンマーカー・30FPSレーダー・高空4レーン弾幕・大型仮想ジョグ＆招待帯非干渉A/Bボタン・ボトムシートメニュー・SE対応フル機能デバッグパネル）を実装
 *
 * Tier 4 UIモジュール：外部CSSフレームワーク非依存の自己完結スタイルシート注入
 */

/* ============================================================================
 * 1. 定数
 * ========================================================================== */

/** 注入する <style> 要素の一意ID（多重注入防止） */
export const STYLE_ELEMENT_ID = 'bomber-injected-styles';

/* ============================================================================
 * 2. 自己完結 CSS 本文（backdrop-filter 完全禁止・iOS WebKit 最適化済み）
 * ========================================================================== */

const APP_CSS = `
/* --------------------------------------------------------------------------
 * 1) iOS WebKit 完全マスク ＆ ルート固定（第7章 7.1 厳守）
 * -------------------------------------------------------------------------- */
:root {
  --safe-top: calc(env(safe-area-inset-top, 0px) + 52px);
  --safe-bottom: max(20px, env(safe-area-inset-bottom, 0px));
  --hud-height: 30px;
  --deck-height: 112px;
  --accent-amber: #fbbf24;
  --accent-orange: #f97316;
  --accent-cyan: #38bdf8;
  --accent-pink: #f472b6;
  --accent-rose: #fb7185;
  --accent-emerald: #34d399;
}

*, *::before, *::after {
  box-sizing: border-box;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  -webkit-tap-highlight-color: transparent;
}

input, textarea {
  user-select: text;
  -webkit-user-select: text;
  touch-action: manipulation;
  font-size: 16px;
}

html, body {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  position: fixed;
  top: 0;
  left: 0;
  overscroll-behavior: none;
  -webkit-overscroll-behavior: none;
  background-color: #0b1a16;
  color: #f8fafc;
  font-family: -apple-system, BlinkMacSystemFont, "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic", system-ui, sans-serif;
  -webkit-font-smoothing: antialiased;
}

/* --------------------------------------------------------------------------
 * 2) アプリルートコンテナ ＆ 3D キャンバス
 * -------------------------------------------------------------------------- */
#app-root {
  position: fixed;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background-color: #0b1a16;
  touch-action: none;
}

#game-canvas-container {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  z-index: 1;
  touch-action: none;
}

#game-canvas {
  display: block;
  width: 100%;
  height: 100%;
  touch-action: none;
  outline: none;
}

/* --------------------------------------------------------------------------
 * 3) 無敵／ボーナス発光フレーム ＆ フローティングスコアレイヤー
 * -------------------------------------------------------------------------- */
#power-frame {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 10;
  opacity: 0;
  transition: opacity 0.25s ease;
  box-shadow: inset 0 0 32px rgba(250, 204, 21, 0.52);
}

#power-frame.is-active {
  opacity: 1;
}

#power-frame.is-active.is-warning {
  box-shadow: inset 0 0 36px rgba(251, 146, 60, 0.72);
  animation: bomberPowerWarn 0.34s ease-in-out infinite alternate;
}

@keyframes bomberPowerWarn {
  0%   { opacity: 0.95; }
  100% { opacity: 0.28; }
}

#float-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 35;
  overflow: hidden;
}

.float-text {
  --tx: -50%;
  position: absolute;
  pointer-events: none;
  font-weight: 900;
  font-size: 16px;
  letter-spacing: 0.02em;
  line-height: 1;
  white-space: nowrap;
  text-shadow:
    0 2px 0 rgba(2, 6, 23, 0.95),
    0 -1px 0 rgba(2, 6, 23, 0.85),
    1px 0 0 rgba(2, 6, 23, 0.85),
    -1px 0 0 rgba(2, 6, 23, 0.85),
    0 3px 8px rgba(0, 0, 0, 0.80);
  transform-origin: center center;
  transform: translate(var(--tx), -50%);
  animation: bomberFloatUp 1.15s cubic-bezier(0.16, 1, 0.3, 1) forwards;
  will-change: transform, opacity;
}

.float-text.tone-amber   { color: #fcd34d; font-size: 17px; }
.float-text.tone-sky     { color: #7dd3fc; font-size: 15px; }
.float-text.tone-yellow  { color: #fef08a; font-size: 18px; }
.float-text.tone-rose    { color: #fda4af; font-size: 18px; }
.float-text.tone-emerald { color: #6ee7b7; font-size: 18px; }
.float-text.tone-pink    { color: #f9a8d4; font-size: 19px; }
.float-text.tone-purple  { color: #d8b4fe; font-size: 15px; }

@keyframes bomberFloatUp {
  0%   { opacity: 0; transform: translate(var(--tx, -50%), -25%) scale(0.68); }
  16%  { opacity: 1; transform: translate(var(--tx, -50%), -62%) scale(1.10); }
  26%  { opacity: 1; transform: translate(var(--tx, -50%), -66%) scale(1.0); }
  68%  { opacity: 1; transform: translate(var(--tx, -50%), -98%) scale(1.0); }
  100% { opacity: 0; transform: translate(var(--tx, -50%), -152%) scale(0.96); }
}

/* --------------------------------------------------------------------------
 * 4) 上段 HUD（高さ 30px・スコア等表示専用・操作ボタンなし）
 * -------------------------------------------------------------------------- */
#game-header {
  position: absolute;
  top: var(--safe-top);
  left: 0;
  right: 0;
  z-index: 50;
  padding: 0 10px;
  pointer-events: none;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.hud-bar {
  width: 100%;
  max-width: 440px;
  height: var(--hud-height);
  padding: 0 10px;
  border-radius: 15px;
  background-color: rgba(15, 23, 42, 0.80);
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.35);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.hud-left {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex-shrink: 0;
}

#hud-stage {
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.04em;
  color: #fbbf24;
  background-color: rgba(251, 191, 36, 0.14);
  border: 1px solid rgba(251, 191, 36, 0.30);
  padding: 2px 6px;
  border-radius: 8px;
  line-height: 1.1;
  white-space: nowrap;
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum";
}

#hud-stage.is-bonus {
  color: #f9a8d4;
  background-color: rgba(244, 114, 182, 0.18);
  border-color: rgba(244, 114, 182, 0.45);
}

#hud-stage.is-stage-pulse {
  animation: bomberHudStagePulse 0.55s cubic-bezier(0.22, 1, 0.36, 1) forwards;
}

@keyframes bomberHudStagePulse {
  0% {
    transform: scale(1);
    box-shadow: 0 0 0 rgba(251, 191, 36, 0);
  }
  32% {
    transform: scale(1.14);
    box-shadow: 0 0 12px rgba(251, 191, 36, 0.55);
  }
  100% {
    transform: scale(1);
    box-shadow: 0 0 0 rgba(251, 191, 36, 0);
  }
}

#hud-lives-wrap {
  display: flex;
  align-items: center;
  gap: 3px;
  flex-shrink: 0;
}

.hud-life-svg {
  width: 14px;
  height: 14px;
  display: block;
  color: #38bdf8;
  flex-shrink: 0;
}

#hud-lives {
  font-size: 12px;
  font-weight: 900;
  color: #e2e8f0;
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum";
  white-space: nowrap;
}

#hud-power-mini {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
  font-size: 10px;
  font-weight: 800;
  color: #cbd5e1;
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum";
}

.hud-mini-stat {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.hud-mini-svg {
  width: 11px;
  height: 11px;
  display: block;
  flex-shrink: 0;
}

#hud-score-wrap {
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 3px;
  min-width: 0;
  flex: 1;
}

#hud-score {
  font-size: 15px;
  font-weight: 900;
  color: #ffffff;
  letter-spacing: 0.02em;
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum";
  white-space: nowrap;
}

#hud-time-wrap {
  display: flex;
  align-items: center;
  gap: 3px;
  flex-shrink: 0;
}

.hud-timer-svg {
  width: 13px;
  height: 13px;
  display: block;
  color: #38bdf8;
  flex-shrink: 0;
}

#hud-time {
  font-size: 12px;
  font-weight: 900;
  color: #7dd3fc;
  min-width: 26px;
  text-align: right;
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum";
  white-space: nowrap;
}

#hud-time.is-low {
  color: #fb7185;
}

/* パーフェクトマン無敵 3px 極細ゲージ（HUDバー直下） */
#power-bar-wrap {
  width: calc(100% - 24px);
  max-width: 416px;
  height: 3px;
  margin-top: 3px;
  border-radius: 9999px;
  background-color: rgba(15, 23, 42, 0.85);
  overflow: hidden;
  opacity: 0;
  transition: opacity 0.16s ease;
}

#power-bar-wrap.is-visible {
  opacity: 1;
}

#power-bar {
  width: 100%;
  height: 100%;
  border-radius: 9999px;
  background: linear-gradient(90deg, #fef08a 0%, #fbbf24 55%, #f97316 100%);
  transform-origin: left center;
}

/* --------------------------------------------------------------------------
 * 5) 上下オフスクリーン方向マーカー ＆ ステージ遷移バナー（非遮蔽）
 * -------------------------------------------------------------------------- */
.offscreen-indicator {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  z-index: 32;
  pointer-events: none;
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 2px 9px;
  border-radius: 9999px;
  background-color: rgba(15, 23, 42, 0.78);
  border: 1px solid rgba(251, 113, 133, 0.55);
  color: #fda4af;
  font-size: 10px;
  font-weight: 900;
  letter-spacing: 0.04em;
  white-space: nowrap;
  opacity: 0;
  transition: opacity 0.16s ease;
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum";
}

.offscreen-indicator.is-visible {
  opacity: 1;
}

.offscreen-indicator.is-exit {
  border-color: rgba(52, 211, 153, 0.75);
  color: #6ee7b7;
  background-color: rgba(6, 78, 59, 0.82);
}

#offscreen-top {
  top: calc(var(--safe-top) + var(--hud-height) + 8px);
}

#offscreen-bottom {
  bottom: calc(var(--deck-height) + var(--safe-bottom) + 6px);
}

.offscreen-svg {
  width: 10px;
  height: 10px;
  display: block;
  flex-shrink: 0;
}

#stage-banner {
  position: absolute;
  top: calc(var(--safe-top) + var(--hud-height) + 28px);
  left: 50%;
  transform: translateX(-50%) translateY(-8px);
  z-index: 40;
  pointer-events: none;
  padding: 6px 14px;
  border-radius: 9999px;
  background-color: rgba(15, 23, 42, 0.88);
  border: 1px solid rgba(251, 191, 36, 0.45);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.45);
  text-align: center;
  opacity: 0;
  transition: opacity 0.24s ease, transform 0.24s ease;
  white-space: nowrap;
}

#stage-banner.is-visible {
  opacity: 1;
  transform: translateX(-50%) translateY(0);
}

#stage-banner-code {
  display: block;
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0.08em;
  color: #fde047;
  line-height: 1.15;
}

#stage-banner-sub {
  display: block;
  font-size: 10px;
  font-weight: 700;
  color: #cbd5e1;
  margin-top: 2px;
}

/* --------------------------------------------------------------------------
 * 6) 30FPS 縦型ミニレーダー（上段右・デフォルトOFF・1タップ開閉）
 * -------------------------------------------------------------------------- */
#radar-dock {
  position: absolute;
  top: calc(var(--safe-top) + var(--hud-height) + 8px);
  right: 10px;
  z-index: 52;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
  pointer-events: none;
}

#btn-radar {
  position: relative;
  width: 32px;
  height: 32px;
  border-radius: 9999px;
  background-color: rgba(15, 23, 42, 0.78);
  border: 1.5px solid rgba(148, 163, 184, 0.34);
  color: #94a3b8;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  pointer-events: auto;
  touch-action: none;
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.40);
  transition: transform 0.08s ease, border-color 0.14s ease, color 0.14s ease, background-color 0.14s ease;
}

#btn-radar::after {
  content: "";
  position: absolute;
  inset: -4px;
  border-radius: 9999px;
}

#btn-radar.pressed {
  transform: scale(0.90);
}

#btn-radar.is-on {
  color: #38bdf8;
  border-color: rgba(56, 189, 248, 0.72);
  background-color: rgba(12, 34, 58, 0.88);
}

#radar-box {
  display: none;
  padding: 4px;
  border-radius: 10px;
  background-color: rgba(8, 15, 30, 0.80);
  border: 1.5px solid rgba(56, 189, 248, 0.45);
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.48);
  pointer-events: none;
}

#radar-box.is-open {
  display: block;
}

#radar-canvas {
  display: block;
  width: 66px;
  height: 150px;
  border-radius: 6px;
}

/* --------------------------------------------------------------------------
 * 7) 高空4レーン弾幕チャット（アプリB抽出・自機中央非干渉）
 * -------------------------------------------------------------------------- */
#danmaku-container {
  position: absolute;
  top: calc(var(--safe-top) + var(--hud-height) + 10px);
  left: 0;
  width: 100%;
  height: 16vh;
  pointer-events: none;
  overflow: hidden;
  z-index: 42;
}

.danmaku-item {
  position: absolute;
  right: -100%;
  white-space: nowrap;
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 13px;
  font-weight: 800;
  color: #ffffff;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.98), 0 0 5px #000000;
  animation: bomberDanmakuFly 6.2s linear forwards;
  pointer-events: none;
  will-change: transform;
}

.danmaku-badge {
  font-size: 10.5px;
  font-weight: 900;
  padding: 2px 8px;
  border-radius: 12px;
  background-color: rgba(11, 18, 34, 0.72);
  border: 1.5px solid currentColor;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.5);
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.98);
  letter-spacing: 0.3px;
  max-width: 110px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.danmaku-content {
  letter-spacing: 0.2px;
}

.danmaku-sys-text {
  color: #38bdf8;
  font-size: 12px;
  background-color: rgba(11, 18, 34, 0.78);
  padding: 2px 8px;
  border-radius: 8px;
  border: 1px solid rgba(56, 189, 248, 0.45);
}

@keyframes bomberDanmakuFly {
  0%   { transform: translateX(0); left: 100%; }
  100% { transform: translateX(-200%); left: -50%; }
}

/* --------------------------------------------------------------------------
 * 8) 下段操作デッキ（大型仮想ジョグ ＆ 右辺招待帯非干渉 A/B ボタン）
 * -------------------------------------------------------------------------- */
#controls-deck {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 25;
  height: calc(var(--deck-height) + var(--safe-bottom));
  padding-bottom: var(--safe-bottom);
  background: linear-gradient(to top, rgba(2, 6, 23, 0.88) 0%, rgba(15, 23, 42, 0.46) 68%, rgba(15, 23, 42, 0) 100%);
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  pointer-events: none;
}

/* 左手エリア：上端位置 0.0px 完全固定・大型ジョグ・下側/左側空振り余白拡張 */
#jog-zone {
  position: relative;
  width: 152px;
  height: calc(var(--deck-height) + 28px);
  margin-left: 0;
  margin-bottom: -10px;
  flex-shrink: 0;
  pointer-events: auto;
  touch-action: none;
}

#jog-base {
  position: absolute;
  left: 50%;
  top: calc(50% + 2px);
  width: 106px;
  height: 106px;
  border-radius: 9999px;
  transform: translate(-50%, -50%);
  background: radial-gradient(circle at 35% 35%, rgba(255, 255, 255, 0.12), rgba(15, 23, 42, 0.48));
  border: 1.5px solid rgba(255, 255, 255, 0.24);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.38), inset 0 0 14px rgba(56, 189, 248, 0.12);
  pointer-events: none;
  will-change: transform;
}

#jog-base::before {
  content: "";
  position: absolute;
  left: 50%;
  top: 50%;
  width: 4px;
  height: 4px;
  border-radius: 9999px;
  transform: translate(-50%, -50%);
  background-color: rgba(255, 255, 255, 0.24);
  pointer-events: none;
}

#jog-knob {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 46px;
  height: 46px;
  border-radius: 9999px;
  transform: translate(-50%, -50%);
  background: radial-gradient(circle at 32% 30%, rgba(248, 250, 252, 0.92), rgba(148, 163, 184, 0.86) 68%, rgba(71, 85, 105, 0.92));
  border: 1.5px solid rgba(255, 255, 255, 0.78);
  box-shadow: 0 4px 10px rgba(0, 0, 0, 0.55);
  pointer-events: none;
}

.jog-dot {
  position: absolute;
  width: 4px;
  height: 4px;
  border-radius: 9999px;
  background-color: rgba(255, 255, 255, 0.28);
  pointer-events: none;
  transition: background-color 0.08s ease, transform 0.08s ease;
}

.jog-dot-up    { top: 7px;    left: 50%; transform: translateX(-50%); }
.jog-dot-down  { bottom: 7px; left: 50%; transform: translateX(-50%); }
.jog-dot-left  { left: 7px;   top: 50%;  transform: translateY(-50%); }
.jog-dot-right { right: 7px;  top: 50%;  transform: translateY(-50%); }

.jog-dot.is-lit {
  background-color: #7dd3fc;
  box-shadow: 0 0 6px rgba(56, 189, 248, 0.9);
}

/* 右手エリア：A（爆弾設置 70px）＆ B（リモコン起爆 58px）・右辺「ルーム招待 ⇧」帯と完全絶縁 */
#right-controls {
  position: relative;
  width: 162px;
  height: var(--deck-height);
  flex-shrink: 0;
  pointer-events: none;
  touch-action: none;
}

.action-btn {
  position: absolute;
  border-radius: 9999px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  cursor: pointer;
  pointer-events: auto;
  touch-action: none;
  transition: transform 0.06s ease, box-shadow 0.06s ease, filter 0.08s ease, opacity 0.16s ease;
  box-shadow: 0 5px 0 rgba(0, 0, 0, 0.42), 0 8px 16px rgba(0, 0, 0, 0.34), inset 0 1.5px 2px rgba(255, 255, 255, 0.42);
}

.action-btn::after {
  content: "";
  position: absolute;
  inset: -4px;
  border-radius: 9999px;
}

.action-btn.pressed {
  transform: translateY(3px) scale(0.93);
  box-shadow: 0 2px 0 rgba(0, 0, 0, 0.42), 0 4px 8px rgba(0, 0, 0, 0.32), inset 0 2px 4px rgba(0, 0, 0, 0.25);
  filter: brightness(1.16);
}

/* Aボタン：爆弾設置（右端下・上端が招待帯 bottom 110px 未満で完全絶縁） */
#btn-bomb {
  right: 18px;
  bottom: 10px;
  width: 70px;
  height: 70px;
  background: radial-gradient(circle at 30% 28%, rgba(251, 191, 36, 0.94), rgba(234, 88, 12, 0.90) 72%, rgba(185, 28, 28, 0.92));
  border: 2px solid rgba(254, 243, 199, 0.82);
  color: #ffffff;
}

/* Bボタン：リモコン起爆（左横配置・招待帯＆ジョグと完全絶縁） */
#btn-remote {
  right: 98px;
  bottom: 24px;
  width: 58px;
  height: 58px;
  background: radial-gradient(circle at 30% 28%, rgba(56, 189, 248, 0.92), rgba(2, 132, 199, 0.88) 72%, rgba(30, 64, 175, 0.92));
  border: 2px solid rgba(224, 242, 254, 0.82);
  color: #ffffff;
}

#btn-remote.is-disabled {
  opacity: 0.30;
  filter: grayscale(0.65);
  box-shadow: 0 3px 0 rgba(0, 0, 0, 0.32);
}

#btn-remote.is-ready {
  border-color: #fde047;
  box-shadow: 0 5px 0 rgba(0, 0, 0, 0.42), 0 0 16px rgba(56, 189, 248, 0.65), inset 0 1.5px 2px rgba(255, 255, 255, 0.45);
}

.action-btn-svg {
  pointer-events: none;
  display: block;
}

#btn-bomb .action-btn-svg {
  width: 32px;
  height: 32px;
}

#btn-remote .action-btn-svg {
  width: 26px;
  height: 26px;
}

/* --------------------------------------------------------------------------
 * 9) 下段中央ユーティリティドック（MENU・音量の2ボタン構成でSEでも完全絶縁）
 * -------------------------------------------------------------------------- */
#utility-dock {
  position: absolute;
  left: 50%;
  bottom: calc(var(--safe-bottom) + 6px);
  transform: translateX(-50%);
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  pointer-events: auto;
  touch-action: none;
}

.util-btn {
  position: relative;
  width: 34px;
  height: 34px;
  border-radius: 9999px;
  background-color: rgba(15, 23, 42, 0.80);
  border: 1.5px solid rgba(148, 163, 184, 0.34);
  color: #94a3b8;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  touch-action: none;
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.40);
  transition: transform 0.08s ease, border-color 0.14s ease, color 0.14s ease, background-color 0.14s ease;
}

.util-btn::after {
  content: "";
  position: absolute;
  inset: -3px;
  border-radius: 9999px;
}

.util-btn.pressed {
  transform: scale(0.90);
  background-color: rgba(30, 41, 59, 0.92);
}

#btn-menu {
  color: #38bdf8;
  border-color: rgba(56, 189, 248, 0.48);
}

#btn-sound.is-on {
  color: #38bdf8;
  border-color: rgba(56, 189, 248, 0.65);
  background-color: rgba(12, 34, 58, 0.86);
  box-shadow: 0 0 12px rgba(56, 189, 248, 0.28), 0 3px 10px rgba(0, 0, 0, 0.40);
}

#btn-sound.is-hint-pulse {
  animation: bomberSoundHintPulse 1.35s ease-in-out 3;
}

@keyframes bomberSoundHintPulse {
  0%, 100% {
    border-color: rgba(148, 163, 184, 0.34);
    color: #94a3b8;
    box-shadow: 0 3px 10px rgba(0, 0, 0, 0.40);
  }
  50% {
    border-color: rgba(56, 189, 248, 0.82);
    color: #7dd3fc;
    box-shadow: 0 0 14px rgba(56, 189, 248, 0.52), 0 3px 10px rgba(0, 0, 0, 0.40);
  }
}

.util-btn-svg {
  width: 17px;
  height: 17px;
  display: block;
  pointer-events: none;
}

/* --------------------------------------------------------------------------
 * 10) 右上公式 […] 直下 分離型いいね誘導アンカー（backdrop-filter 完全禁止）
 * -------------------------------------------------------------------------- */
#like-guide-anchor {
  position: fixed;
  top: max(56px, env(safe-area-inset-top, 24px) + 46px);
  right: 14px;
  z-index: 220;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  pointer-events: none;
  opacity: 0;
  transform: translateY(-8px) scale(0.95);
  transition: opacity 0.24s cubic-bezier(0.16, 1, 0.3, 1), transform 0.24s cubic-bezier(0.16, 1, 0.3, 1);
}

#like-guide-anchor.show {
  opacity: 1;
  transform: translateY(0) scale(1);
}

.like-guide-arrow {
  width: 0;
  height: 0;
  border-left: 8px solid transparent;
  border-right: 8px solid transparent;
  border-bottom: 10px solid #38bdf8;
  margin-right: 18px;
  margin-bottom: 4px;
  animation: bomberLikeArrowBounce 0.75s ease-in-out infinite alternate;
}

@keyframes bomberLikeArrowBounce {
  0%   { transform: translateY(0); }
  100% { transform: translateY(-5px); }
}

.like-guide-bubble {
  background-color: rgba(11, 18, 34, 0.95);
  border: 1.5px solid #38bdf8;
  border-radius: 14px;
  padding: 10px 14px;
  color: #ffffff;
  font-size: 12.5px;
  font-weight: 800;
  letter-spacing: 0.03em;
  line-height: 1.45;
  text-align: right;
  white-space: nowrap;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.85), 0 0 14px rgba(56, 189, 248, 0.32);
}

/* --------------------------------------------------------------------------
 * 11) ボトムシートメニュー（CHAT / CUSTOM / PLAYERS / 製作者・下部84pxスペーサー）
 * -------------------------------------------------------------------------- */
#menu-overlay {
  display: none;
  position: absolute;
  inset: 0;
  background-color: rgba(2, 6, 23, 0.45);
  z-index: 150;
  pointer-events: none;
  touch-action: none;
  overscroll-behavior: none;
  -webkit-overscroll-behavior: none;
}

#bottom-sheet {
  position: absolute;
  bottom: 0;
  left: 0;
  width: 100%;
  max-height: 76vh;
  background: linear-gradient(180deg, rgba(15, 36, 62, 0.97) 0%, rgba(10, 22, 42, 0.99) 100%);
  border-top: 1.5px solid rgba(56, 189, 248, 0.38);
  border-top-left-radius: 20px;
  border-top-right-radius: 20px;
  box-shadow: 0 -10px 32px rgba(0, 0, 0, 0.68);
  transform: translateY(100%);
  transition: transform 0.26s cubic-bezier(0.2, 0.9, 0.3, 1);
  display: flex;
  flex-direction: column;
  padding: 10px 16px calc(var(--safe-bottom) + 84px);
  z-index: 160;
  pointer-events: auto;
  touch-action: none;
  overscroll-behavior: none;
}

#bottom-sheet.open {
  transform: translateY(0);
}

.sheet-drag-handle {
  width: 38px;
  height: 4px;
  background-color: rgba(255, 255, 255, 0.32);
  border-radius: 2px;
  margin: 0 auto 10px;
}

.sheet-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 10px;
}

.sheet-title {
  color: #ffffff;
  font-size: 15px;
  font-weight: 900;
  letter-spacing: 0.06em;
}

.sheet-close-btn {
  position: relative;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background-color: rgba(255, 255, 255, 0.16);
  color: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  touch-action: none;
}

.sheet-close-btn::after {
  content: "";
  position: absolute;
  inset: -6px;
  border-radius: 50%;
}

.sheet-close-svg {
  width: 14px;
  height: 14px;
  display: block;
  pointer-events: none;
}

.sheet-tabs {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 5px;
  background-color: rgba(0, 0, 0, 0.28);
  padding: 4px;
  border-radius: 10px;
  margin-bottom: 12px;
}

.sheet-tab-btn {
  background-color: transparent;
  border: none;
  color: rgba(226, 232, 240, 0.72);
  font-size: 11px;
  font-weight: 800;
  padding: 8px 4px;
  border-radius: 8px;
  cursor: pointer;
  text-align: center;
  white-space: nowrap;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  touch-action: none;
  transition: background-color 0.14s ease, color 0.14s ease;
}

.sheet-tab-btn.active {
  background-color: #0284c7;
  color: #ffffff;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.32);
}

.sheet-tab-svg {
  width: 13px;
  height: 13px;
  display: block;
  flex-shrink: 0;
  pointer-events: none;
}

.sheet-tab-content {
  width: 100%;
}

.sheet-sub-label {
  font-size: 11px;
  font-weight: 700;
  color: rgba(203, 213, 225, 0.85);
  text-align: left;
  margin-bottom: 8px;
}

.chat-chips-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 7px;
  margin-bottom: 12px;
}

.chat-chip {
  background-color: rgba(255, 255, 255, 0.10);
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 8px;
  padding: 9px 8px;
  color: #ffffff;
  font-size: 12.5px;
  font-weight: 700;
  text-align: center;
  cursor: pointer;
  touch-action: none;
  transition: background-color 0.12s ease, transform 0.08s ease;
}

.chat-chip.pressed {
  background-color: rgba(56, 189, 248, 0.28);
  transform: scale(0.96);
}

.chat-input-bar {
  display: flex;
  gap: 8px;
}

.chat-input-box {
  flex: 1;
  min-width: 0;
  background-color: rgba(2, 6, 23, 0.55);
  border: 1px solid rgba(255, 255, 255, 0.24);
  border-radius: 8px;
  padding: 9px 11px;
  color: #ffffff;
  font-size: 16px;
  outline: none;
}

.chat-send-btn {
  background-color: #0ea5e9;
  color: #ffffff;
  border: none;
  border-radius: 8px;
  padding: 0 16px;
  font-size: 13px;
  font-weight: 800;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  touch-action: none;
}

.chat-send-btn.pressed {
  background-color: #0284c7;
  transform: scale(0.96);
}

.participants-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
  max-height: 36vh;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  touch-action: pan-y;
  overscroll-behavior: contain;
}

.participant-row {
  display: flex;
  align-items: center;
  background-color: rgba(255, 255, 255, 0.10);
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 10px;
  padding: 8px 11px;
  gap: 10px;
}

.participant-avatar {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #ffffff;
  font-weight: 900;
  font-size: 13px;
  flex-shrink: 0;
}

.participant-info {
  flex: 1;
  min-width: 0;
  text-align: left;
}

.participant-name {
  color: #ffffff;
  font-size: 13px;
  font-weight: 800;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.participant-status {
  color: #34d399;
  font-size: 11px;
  margin-top: 2px;
}

.custom-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.custom-colors-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

.custom-color-btn {
  padding: 10px 6px;
  border-radius: 12px;
  background-color: rgba(2, 6, 23, 0.45);
  border: 2px solid rgba(255, 255, 255, 0.16);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  touch-action: none;
  transition: transform 0.10s ease, border-color 0.14s ease;
}

.custom-color-btn.selected {
  border-color: #ffffff;
  background-color: rgba(56, 189, 248, 0.18);
  transform: scale(1.04);
}

.custom-color-swatch {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  border: 2px solid rgba(255, 255, 255, 0.72);
}

.custom-color-name {
  font-size: 10px;
  font-weight: 900;
  color: #e2e8f0;
  letter-spacing: 0.04em;
}

.menu-restart-btn {
  width: 100%;
  padding: 11px 14px;
  border-radius: 12px;
  background-color: rgba(244, 63, 94, 0.22);
  border: 1.5px solid rgba(251, 113, 133, 0.55);
  color: #fecdd3;
  font-size: 13px;
  font-weight: 900;
  text-align: center;
  cursor: pointer;
  touch-action: none;
}

.menu-restart-btn.pressed {
  transform: scale(0.97);
  background-color: rgba(244, 63, 94, 0.38);
}

.creator-notice-card {
  background-color: rgba(2, 6, 23, 0.45);
  border: 1px solid rgba(255, 255, 255, 0.15);
  border-radius: 10px;
  padding: 12px;
  color: #ffffff;
  font-size: 12px;
  line-height: 1.6;
  text-align: left;
  margin-bottom: 10px;
}

.creator-link-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  background-color: rgba(255, 255, 255, 0.10);
  border: 1px solid rgba(255, 255, 255, 0.20);
  border-radius: 10px;
  padding: 11px 12px;
  margin-bottom: 8px;
  color: #ffffff;
  font-size: 13px;
  font-weight: 800;
  cursor: pointer;
  touch-action: none;
}

.creator-link-row.pressed {
  background-color: rgba(56, 189, 248, 0.24);
}

.creator-link-left {
  display: flex;
  align-items: center;
  gap: 8px;
}

/* --------------------------------------------------------------------------
 * 12) 開始待機 ＆ シンプル得点リザルト オーバーレイモーダル（第7章 7.4 準拠）
 * -------------------------------------------------------------------------- */
#overlay-modal {
  position: absolute;
  inset: 0;
  z-index: 45;
  background-color: rgba(8, 13, 26, 0.72);
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: calc(var(--safe-top) + 52px) 18px calc(var(--safe-bottom) + 54px);
  opacity: 1;
  transition: opacity 0.24s ease;
  touch-action: none;
  overscroll-behavior: none;
}

#overlay-modal.is-hidden {
  opacity: 0;
  pointer-events: none;
}

.modal-card {
  width: 100%;
  max-width: 300px;
  background: linear-gradient(180deg, rgba(24, 38, 58, 0.96) 0%, rgba(12, 20, 36, 0.98) 100%);
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 22px;
  padding: 18px 18px 16px;
  box-shadow: 0 18px 44px rgba(0, 0, 0, 0.62);
  text-align: center;
  position: relative;
  overflow: hidden;
  touch-action: none;
}

.modal-badge {
  display: inline-block;
  padding: 3px 12px;
  border-radius: 9999px;
  background-color: rgba(251, 191, 36, 0.16);
  border: 1px solid rgba(251, 191, 36, 0.42);
  color: #fcd34d;
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.12em;
  margin-bottom: 10px;
}

.modal-title {
  font-size: 20px;
  font-weight: 900;
  color: #ffffff;
  letter-spacing: 0.04em;
  margin: 0 0 6px;
}

.modal-desc {
  font-size: 11.5px;
  font-weight: 600;
  color: #cbd5e1;
  line-height: 1.5;
  margin: 0 0 14px;
}

.modal-score-box {
  background-color: rgba(2, 6, 23, 0.62);
  border: 1px solid rgba(255, 255, 255, 0.10);
  border-radius: 16px;
  padding: 12px 14px 14px;
  margin-bottom: 14px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}

.modal-score-box.is-hidden {
  display: none;
}

.modal-score-label {
  font-size: 10px;
  font-weight: 800;
  letter-spacing: 0.12em;
  color: #94a3b8;
  line-height: 1.1;
}

#modal-score-val {
  font-size: 36px;
  font-weight: 900;
  color: #fbbf24;
  line-height: 1.08;
  letter-spacing: 0.02em;
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum";
}

.modal-stage-sub {
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.08em;
  color: #cbd5e1;
  margin-top: 2px;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum";
}

#btn-start {
  width: 100%;
  padding: 13px 18px;
  border-radius: 16px;
  background: linear-gradient(90deg, #fbbf24 0%, #f97316 52%, #f43f5e 100%);
  border: 1.5px solid rgba(255, 255, 255, 0.32);
  box-shadow: 0 8px 20px rgba(249, 115, 22, 0.34);
  color: #ffffff;
  font-size: 15px;
  font-weight: 900;
  letter-spacing: 0.05em;
  text-align: center;
  cursor: pointer;
  touch-action: none;
  transition: transform 0.08s ease, filter 0.10s ease;
}

#btn-start.pressed {
  transform: scale(0.96);
  filter: brightness(1.1);
}

#btn-start.is-hidden {
  display: none;
}

/* --------------------------------------------------------------------------
 * 13) マルチ1〜4位確定リザルトテーブル（#overlay-modal 内共通カード拡張）
 * -------------------------------------------------------------------------- */
.multi-rank-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 12px;
  text-align: left;
}

.multi-rank-list.is-hidden {
  display: none;
}

.multi-rank-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 12px;
  background-color: rgba(2, 6, 23, 0.62);
  border: 1px solid rgba(255, 255, 255, 0.12);
}

.multi-rank-row.is-rank-1 {
  background-color: rgba(120, 53, 15, 0.42);
  border-color: rgba(251, 191, 36, 0.65);
}

.multi-rank-row.is-me {
  border-color: rgba(56, 189, 248, 0.78);
  box-shadow: inset 0 0 0 1px rgba(56, 189, 248, 0.28);
}

.multi-rank-pos {
  width: 24px;
  font-size: 13px;
  font-weight: 900;
  color: #cbd5e1;
  text-align: center;
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum";
}

.multi-rank-row.is-rank-1 .multi-rank-pos {
  color: #fde047;
}

.multi-rank-color {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  border: 1.5px solid rgba(255, 255, 255, 0.75);
  flex-shrink: 0;
}

.multi-rank-name {
  flex: 1;
  min-width: 0;
  font-size: 12.5px;
  font-weight: 800;
  color: #f8fafc;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.multi-rank-meta {
  font-size: 10px;
  font-weight: 800;
  color: #94a3b8;
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum";
}

.multi-rank-score {
  font-size: 13px;
  font-weight: 900;
  color: #fbbf24;
  text-align: right;
  min-width: 48px;
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum";
}

#btn-modal-lobby {
  width: 100%;
  margin-top: 8px;
  padding: 10px 14px;
  border-radius: 13px;
  background-color: rgba(148, 163, 184, 0.14);
  border: 1px solid rgba(148, 163, 184, 0.34);
  color: #cbd5e1;
  font-size: 13px;
  font-weight: 800;
  text-align: center;
  cursor: pointer;
  touch-action: none;
}

#btn-modal-lobby.pressed {
  transform: scale(0.96);
  background-color: rgba(148, 163, 184, 0.26);
}

#btn-modal-lobby.is-hidden {
  display: none;
}

/* --------------------------------------------------------------------------
 * 14) 端末サイズ別レスポンシブ最適化（iPhone SE 375px / Pro Max 430px / 低高画面）
 * -------------------------------------------------------------------------- */
@media (max-width: 380px) {
  :root {
    --deck-height: 98px;
  }

  #jog-zone {
    width: 144px;
    height: calc(var(--deck-height) + 24px);
    margin-left: 0;
    margin-bottom: -6px;
  }

  #jog-base {
    top: calc(50% + 3px);
    width: 98px;
    height: 98px;
  }

  #jog-knob {
    width: 42px;
    height: 42px;
  }

  #right-controls {
    width: 150px;
  }

  #btn-bomb {
    right: 16px;
    bottom: 8px;
    width: 66px;
    height: 66px;
  }

  #btn-remote {
    right: 90px;
    bottom: 20px;
    width: 54px;
    height: 54px;
  }

  #hud-power-mini {
    display: none;
  }
}

@media (min-width: 420px) {
  #jog-zone {
    width: 162px;
    height: calc(var(--deck-height) + 28px);
    margin-left: 0;
    margin-bottom: -10px;
  }

  #jog-base {
    top: calc(50% + 2px);
    width: 112px;
    height: 112px;
  }

  #jog-knob {
    width: 48px;
    height: 48px;
  }

  #right-controls {
    width: 174px;
  }

  #btn-bomb {
    right: 22px;
    bottom: 10px;
    width: 72px;
    height: 72px;
  }

  #btn-remote {
    right: 106px;
    bottom: 24px;
    width: 60px;
    height: 60px;
  }
}

@media (max-height: 560px) {
  :root {
    --deck-height: 88px;
  }

  #jog-zone {
    width: 134px;
    height: calc(var(--deck-height) + 18px);
    margin-left: 0;
    margin-bottom: -4px;
  }

  #jog-base {
    top: calc(50% + 2px);
    width: 86px;
    height: 86px;
  }

  #jog-knob {
    width: 38px;
    height: 38px;
  }

  #right-controls {
    width: 138px;
  }

  #btn-bomb {
    right: 14px;
    bottom: 6px;
    width: 58px;
    height: 58px;
  }

  #btn-remote {
    right: 80px;
    bottom: 16px;
    width: 48px;
    height: 48px;
  }

  #btn-bomb .action-btn-svg {
    width: 26px;
    height: 26px;
  }

  #btn-remote .action-btn-svg {
    width: 22px;
    height: 22px;
  }

  .modal-card {
    padding: 14px 14px 12px;
  }

  #modal-score-val {
    font-size: 30px;
  }
}
`;

/* ============================================================================
 * 3. スタイル同期注入 API（main.js 冒頭で mountDOM() より前に必ず実行）
 * ========================================================================== */

/**
 * アプリケーション用自己完結スタイルシートを <head> へ同期注入する
 * 既に注入済みの場合は安全にスキップする
 * @returns {boolean} 新規注入した場合 true
 */
export function injectStyles() {
  if (typeof document === 'undefined' || !document.head) return false;
  if (document.getElementById(STYLE_ELEMENT_ID)) return false;

  const styleEl = document.createElement('style');
  styleEl.id = STYLE_ELEMENT_ID;
  styleEl.textContent = APP_CSS;
  document.head.appendChild(styleEl);
  return true;
}