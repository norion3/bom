/**
 * dom_ui.js
 * @version v2.2 (Main UI DOM Slimming after Debug & Lobby/Waiting Extraction + Lightweight Debug Bridge - Refactor Phase R4)
 * @changes
 *   - debug_tools.js (v1.0) へ移設済みのデバッグ専用SVG・buildDebugMarkup()・デバッグパネル関連 DOM参照および syncDebugPanelUI / openDebugPanel / closeDebugPanel を除去
 *   - lobby_ui.js (v1.0) へ移設済みのロビー＆待機室専用SVG・buildLobbyAndWaitingMarkup()・ロビー/待機室関連 DOM参照および showLobbyOverlay / hideLobbyOverlay / showWaitingOverlay / hideWaitingOverlay / updateWaitingMembersUI / setWaitingHostControls を除去
 *   - input.js（無修正保護）・debug_tools.js（動的 import()）・main.js 互換の軽量デバッグ状態ブリッジ（isDebugPanelOpen / setDebugPanelOpenState および uiRefs.btnDebug 参照枠）を残置
 *   - 本編上段30px HUD（ソロ＆マルチ対応）・上下オフスクリーン方向マーカー・30FPSレーダー枠・高空弾幕コンテナ・大型仮想ジョグ＆A/Bボタン・ボトムシートメニュー・開始/ソロ/マルチ1〜4位リザルトモーダル・3パスバッチDOMフローティング・updateLayout() を 100% 維持
 *
 * @history
 *   - v2.1 (Phase 32): Stage B マルチプレイロビー・マッチング待機室・マルチ1〜4位確定リザルトテーブル（showMultiResultModal）・スロット不変マルチHUD表示を追加
 *   - v2.0 (Phase 17): 縦型スクロールボンバーマン専用ゼロ絵文字SVG DOM・上段30px HUD差分更新・上下オフスクリーン方向マーカー・メニュー/レーダー/弾幕マウント・3パスバッチDOMフローティング・8イベント安全タップ・フル機能デバッグパネルを実装
 *
 * Tier 4 UIモジュール：本編DOM構築・カスタムSVG描画・HUD/オフスクリーン差分更新・モーダル＆レイアウト自動調節
 */

import {
  ENABLE_DEBUG_TOOLS,
  MAX_DPR,
  MAX_PLAYERS,
  PERFECT_MAN_DURATION_SEC,
  PERFECT_MAN_WARN_SEC,
  ROBOT_COLORS,
  ROBOT_COLOR_CSS,
  CHAT_QUICK_CHIPS,
  CHAT_MAX_CHARS,
  FIRE_MIN,
  FIRE_MAX,
  BOMB_MIN,
  BOMB_MAX,
  TOTAL_STAGES,
  PlatformDetector,
  escapeHTML,
  formatScore,
  clamp,
  safeFinite
} from './constants.js?v=1';

import {
  gridToWorldZ
} from './stages.js?v=1';

import {
  gameState,
  players,
  player,
  stageRuntime,
  entities,
  viewportState,
  pendingFloatTextQueue,
  clearFloatTextQueue
} from './world_state.js?v=1';

import { isSoundEnabled } from './audio.js?v=1';
import { world3D } from './world.js?v=1';
import {
  projectWorldToScreen,
  getVisibleZBounds
} from './camera.js?v=1';
import { NetworkManager } from './network.js?v=1';

/* ============================================================================
 * 1. カスタム SVG アイコン定義（絵文字・記号文字完全不使用・100%自前ベクター描画）
 * ========================================================================== */

/** 音量 OFF（デフォルト）：スピーカー本体 ＋ 右側に斜めクロス × */
const SVG_SOUND_OFF =
  '<svg class="util-btn-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M11 5L6 9H3v6h3l5 4V5z" fill="currentColor" fill-opacity="0.18"/>' +
    '<line x1="16" y1="9.5" x2="21" y2="14.5"/>' +
    '<line x1="21" y1="9.5" x2="16" y2="14.5"/>' +
  '</svg>';

/** 音量 ON：スピーカー本体 ＋ 2重音波アーク */
const SVG_SOUND_ON =
  '<svg class="util-btn-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M11 5L6 9H3v6h3l5 4V5z" fill="currentColor" fill-opacity="0.26"/>' +
    '<path d="M15.4 8.6a4.8 4.8 0 0 1 0 6.8"/>' +
    '<path d="M18.6 5.8a8.8 8.8 0 0 1 0 12.4"/>' +
  '</svg>';

/** MENU ボタン：クリーンな3本ハンバーガーアイコン */
const SVG_MENU =
  '<svg class="util-btn-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" aria-hidden="true">' +
    '<line x1="4" y1="7" x2="20" y2="7"/>' +
    '<line x1="4" y1="12" x2="20" y2="12"/>' +
    '<line x1="4" y1="17" x2="20" y2="17"/>' +
  '</svg>';

/** 30FPS 縦型ミニレーダー開閉ボタン：マップグリッドアイコン */
const SVG_RADAR =
  '<svg class="util-btn-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.0" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<rect x="5" y="3" width="14" height="18" rx="2.5" fill="currentColor" fill-opacity="0.14"/>' +
    '<line x1="5" y1="9" x2="19" y2="9"/>' +
    '<line x1="5" y1="15" x2="19" y2="15"/>' +
    '<circle cx="12" cy="12" r="1.8" fill="currentColor"/>' +
  '</svg>';

/** Aボタン（爆弾設置）：文字なし・導火線＆スパーク付きクラシックボム */
const SVG_BOMB_BTN =
  '<svg class="action-btn-svg" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<circle cx="15" cy="18.5" r="8.5" fill="currentColor" fill-opacity="0.26"/>' +
    '<path d="M12.2 15.2a4.6 4.6 0 0 1 3.8-2" stroke-width="2"/>' +
    '<path d="M18.2 10.6l2.4-2.8a2.2 2.2 0 0 1 3.2 0"/>' +
    '<path d="M24.8 6.2l2.2-1.2M25.4 9.2l2.2.8M22.2 4.6l-.4-2.2" stroke-width="2"/>' +
  '</svg>';

/** Bボタン（リモコン起爆）：文字なし・電波付きリモートスイッチ */
const SVG_REMOTE_BTN =
  '<svg class="action-btn-svg" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<rect x="10.5" y="11" width="11" height="16" rx="3" fill="currentColor" fill-opacity="0.24"/>' +
    '<circle cx="16" cy="17.5" r="2.6" fill="currentColor"/>' +
    '<line x1="16" y1="11" x2="16" y2="6.5"/>' +
    '<path d="M11.6 7.4a6.4 6.4 0 0 1 8.8 0"/>' +
    '<path d="M8.8 4.8a10.2 10.2 0 0 1 14.4 0" stroke-opacity="0.72"/>' +
  '</svg>';

/** HUD 残機アイコン：ロボットヘルメット */
const SVG_HUD_LIFE =
  '<svg class="hud-life-svg" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<rect x="3.5" y="5.5" width="13" height="10.5" rx="3.2" fill="currentColor" fill-opacity="0.22"/>' +
    '<circle cx="7.8" cy="10.8" r="1.3" fill="currentColor" stroke="none"/>' +
    '<circle cx="12.2" cy="10.8" r="1.3" fill="currentColor" stroke="none"/>' +
    '<line x1="10" y1="2.4" x2="10" y2="5.5"/>' +
  '</svg>';

/** HUD 火力ミニアイコン */
const SVG_MINI_FIRE =
  '<svg class="hud-mini-svg" viewBox="0 0 16 16" fill="#fb923c" aria-hidden="true">' +
    '<path d="M8.4 1.5c.8 2.4 3.4 3.6 3.4 6.8a3.8 3.8 0 1 1-7.6 0c0-1.9 1.1-3.4 2.2-4.6.2 1.2.9 1.8 1.4 1.8.3-1.5.2-2.7.6-4z"/>' +
  '</svg>';

/** HUD 爆弾数ミニアイコン */
const SVG_MINI_BOMB =
  '<svg class="hud-mini-svg" viewBox="0 0 16 16" fill="none" stroke="#7dd3fc" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">' +
    '<circle cx="7.4" cy="9.4" r="4.4" fill="#38bdf8" fill-opacity="0.28"/>' +
    '<path d="M10.2 5.4l2.2-2.2"/>' +
  '</svg>';

/** HUD 制限時間時計アイコン */
const SVG_TIMER =
  '<svg class="hud-timer-svg" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<circle cx="10" cy="11" r="6.8"/>' +
    '<path d="M10 7.6V11l2.4 1.6"/>' +
    '<line x1="7.5" y1="2.2" x2="12.5" y2="2.2"/>' +
  '</svg>';

/** 上下オフスクリーン矢印アイコン */
const SVG_ARROW_UP =
  '<svg class="offscreen-svg" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">' +
    '<path d="M6 1.5L11 9.5H1L6 1.5z"/>' +
  '</svg>';

const SVG_ARROW_DOWN =
  '<svg class="offscreen-svg" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">' +
    '<path d="M6 10.5L1 2.5H11L6 10.5z"/>' +
  '</svg>';

/** メニュータブ ＆ 閉じる ＆ リンクアイコン */
const SVG_TAB_CHAT =
  '<svg class="sheet-tab-svg" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M3.5 4.5h13a1.5 1.5 0 0 1 1.5 1.5v7.5a1.5 1.5 0 0 1-1.5 1.5H8l-4 3v-3H3.5A1.5 1.5 0 0 1 2 13.5V6a1.5 1.5 0 0 1 1.5-1.5z"/>' +
  '</svg>';

const SVG_TAB_CUSTOM =
  '<svg class="sheet-tab-svg" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<circle cx="10" cy="10" r="7"/>' +
    '<circle cx="7.5" cy="8" r="1.2" fill="currentColor" stroke="none"/>' +
    '<circle cx="12.5" cy="8" r="1.2" fill="currentColor" stroke="none"/>' +
    '<circle cx="10" cy="12.8" r="1.2" fill="currentColor" stroke="none"/>' +
  '</svg>';

const SVG_TAB_PLAYERS =
  '<svg class="sheet-tab-svg" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<circle cx="7.5" cy="7" r="2.8"/>' +
    '<path d="M2.8 16c0-2.5 2.1-4.2 4.7-4.2s4.7 1.7 4.7 4.2"/>' +
    '<circle cx="14" cy="7.8" r="2.1"/>' +
    '<path d="M13.6 12c2 .3 3.6 1.7 3.6 3.8"/>' +
  '</svg>';

const SVG_TAB_CREATOR =
  '<svg class="sheet-tab-svg" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<polygon points="10 2.5 12.3 7.3 17.5 8 13.7 11.7 14.6 16.9 10 14.4 5.4 16.9 6.3 11.7 2.5 8 7.7 7.3 10 2.5"/>' +
  '</svg>';

const SVG_CLOSE_X =
  '<svg class="sheet-close-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true">' +
    '<line x1="6" y1="6" x2="18" y2="18"/>' +
    '<line x1="18" y1="6" x2="6" y2="18"/>' +
  '</svg>';

const SVG_LINK_ARROW =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="display:block;pointer-events:none;">' +
    '<line x1="7" y1="17" x2="17" y2="7"/>' +
    '<polyline points="7 7 17 7 17 17"/>' +
  '</svg>';

/* ============================================================================
 * 2. 共有 DOM 参照キャッシュ ＆ 内部ステート
 * ========================================================================== */

export const uiRefs = {
  appRoot: null,
  canvasContainer: null,
  powerFrame: null,
  floatLayer: null,
  headerEl: null,
  hudStage: null,
  hudLives: null,
  hudFireVal: null,
  hudBombVal: null,
  hudScore: null,
  hudTime: null,
  powerBarWrap: null,
  powerBar: null,
  offscreenTop: null,
  offscreenTopLabel: null,
  offscreenBottom: null,
  offscreenBottomLabel: null,
  stageBanner: null,
  stageBannerCode: null,
  stageBannerSub: null,
  radarDock: null,
  btnRadar: null,
  radarBox: null,
  radarCanvas: null,
  danmakuContainer: null,
  controlsDeckEl: null,
  jogZone: null,
  jogBase: null,
  jogKnob: null,
  jogDotUp: null,
  jogDotDown: null,
  jogDotLeft: null,
  jogDotRight: null,
  rightControls: null,
  btnBomb: null,
  btnRemote: null,
  utilityDock: null,
  btnMenu: null,
  btnSound: null,
  overlayModal: null,
  modalCard: null,
  modalBadge: null,
  modalTitle: null,
  modalDesc: null,
  modalScoreBox: null,
  modalScoreVal: null,
  modalStageVal: null,
  modalMultiRanks: null,
  btnStart: null,
  btnModalLobby: null,

  // debug_tools.js 動的マウント時に登録される参照枠（updateHUD のマルチ時自動非表示と連動）
  btnDebug: null
};

/** HUD 前回値キャッシュ（変化フレームのみ DOM 更新：第7章 7.4 準拠） */
const hudCache = {
  stageText: '',
  isBonus: false,
  livesText: '',
  fireText: '',
  bombText: '',
  scoreText: '',
  timeText: '',
  timeLow: false,
  powerVisible: false,
  powerWarning: false,
  powerPct: -1,
  remoteDisabled: null,
  remoteReady: null,
  soundOn: null,
  debugBtnHidden: null
};

/** オフスクリーン方向マーカー前回値キャッシュ */
const offscreenCache = {
  topVisible: false,
  topExit: false,
  topText: '',
  botVisible: false,
  botExit: false,
  botText: ''
};

/** ジョグ方向ドット前回値キャッシュ */
const jogDotCache = {
  up: false,
  down: false,
  left: false,
  right: false
};

/** モーダル開閉・バナー・パルス・軽量デバッグ状態ブリッジ */
let isModalOpen = false;
let modalHideTimerId = null;
let modalCenterRafId = null;
let bannerHideTimerId = null;
let stagePulseTimerId = null;
let stagePulseRafId = null;
let soundHintTimerId = null;
let hasTriggeredSoundHint = false;
let isMounted = false;
let debugPanelOpen = false;

/** DOM 実測占有帯（topOccPx / botOccPx）の直前有効値キャッシュ */
let lastValidTopOccPx = 0;
let lastValidBotOccPx = 0;

/** レンダラー／カメラ同期の前回値キャッシュ */
const rendererLayoutCache = {
  renderer: null,
  camera: null,
  w: 0,
  h: 0,
  dpr: 0
};

/** 3パスバッチ DOM フローティング管理（GC ゼロ・タイマー残留ゼロ） */
const floatCleanupMap = new Map();
const pendingFloatBatch = [];
const recentScoreFloats = [];
const _floatProjOut = { x: 0, y: 0, visible: false };
const _visZOut = { zMin: -12, zMax: 12, lookZ: 0 };

const MAX_ACTIVE_FLOAT_NODES = 20;
const FLOAT_SCREEN_PAD_X = 10;
const FLOAT_MAX_SCALE_GUARD = 1.14;
const SCORE_STACK_WINDOW_MS = 850;
const SCORE_STACK_DX_PX = 52;
const SCORE_STACK_DY_PX = 26;
const SCORE_STACK_STEP_PX = 26;
const SCORE_STACK_MAX_LEVEL = 4;

/* ============================================================================
 * 3. 自律 DOM マウント（mountDOM：main.js 冒頭で injectStyles() 直後に同期実行）
 * ========================================================================== */

/**
 * ボトムシートメニュー ＆ 右上いいね誘導アンカーの HTML マークアップを構築（絵文字0・全自前SVG）
 * @returns {string}
 */
function buildMenuMarkup() {
  const chipsHtml = CHAT_QUICK_CHIPS
    .map((text) => `<div class="chat-chip" role="button" tabindex="0">${escapeHTML(text)}</div>`)
    .join('');

  const colorBtnsHtml = ROBOT_COLORS
    .map((c, idx) => (
      `<div class="custom-color-btn${idx === 0 ? ' selected' : ''}" data-color-idx="${c.id}" role="button" tabindex="0">` +
        `<span class="custom-color-swatch" style="background-color:${c.css};"></span>` +
        `<span class="custom-color-name">${escapeHTML(c.label)}</span>` +
      '</div>'
    ))
    .join('');

  return (
    '<div id="like-guide-anchor" aria-hidden="true">' +
      '<div class="like-guide-arrow"></div>' +
      '<div class="like-guide-bubble">右上の […] から<br>いいね で応援してね！</div>' +
    '</div>' +
    '<div id="menu-overlay">' +
      '<div id="bottom-sheet" role="dialog" aria-modal="true" aria-label="ゲームメニュー">' +
        '<div class="sheet-drag-handle"></div>' +
        '<div class="sheet-header">' +
          '<div class="sheet-title">MENU</div>' +
          '<div id="btn-close-menu" class="sheet-close-btn" role="button" tabindex="0" aria-label="閉じる">' +
            SVG_CLOSE_X +
          '</div>' +
        '</div>' +
        '<div class="sheet-tabs">' +
          `<div class="sheet-tab-btn active" data-tab="chat" role="button" tabindex="0">${SVG_TAB_CHAT}<span>チャット</span></div>` +
          `<div class="sheet-tab-btn" data-tab="custom" role="button" tabindex="0">${SVG_TAB_CUSTOM}<span>カスタム</span></div>` +
          `<div class="sheet-tab-btn" data-tab="players" role="button" tabindex="0">${SVG_TAB_PLAYERS}<span>プレイヤ</span><span id="players-tab-count">(1/1)</span></div>` +
          `<div class="sheet-tab-btn" data-tab="creator" role="button" tabindex="0">${SVG_TAB_CREATOR}<span>製作者</span></div>` +
        '</div>' +
        '<div id="tab-pane-chat" class="sheet-tab-content">' +
          '<div class="sheet-sub-label">ワンタップ定型チャット（上空へ弾幕表示）</div>' +
          `<div class="chat-chips-grid">${chipsHtml}</div>` +
          '<div class="chat-input-bar">' +
            `<input id="chat-input-text" class="chat-input-box" type="text" maxlength="${CHAT_MAX_CHARS}" placeholder="ひとこと入力 (${CHAT_MAX_CHARS}文字まで)">` +
            '<div id="btn-send-chat" class="chat-send-btn" role="button" tabindex="0">送信</div>' +
          '</div>' +
        '</div>' +
        '<div id="tab-pane-custom" class="sheet-tab-content" style="display:none;">' +
          '<div class="custom-panel">' +
            '<div>' +
              '<div class="sheet-sub-label">ロボットカラー選択（即時反映）</div>' +
              `<div class="custom-colors-grid">${colorBtnsHtml}</div>` +
            '</div>' +
            '<div id="btn-menu-restart" class="menu-restart-btn" role="button" tabindex="0">ステージ1からやり直す</div>' +
          '</div>' +
        '</div>' +
        '<div id="tab-pane-players" class="sheet-tab-content" style="display:none;">' +
          '<div class="sheet-sub-label">参加プレイヤ</div>' +
          '<div id="participants-list" class="participants-list"></div>' +
        '</div>' +
        '<div id="tab-pane-creator" class="sheet-tab-content" style="display:none;">' +
          '<div class="creator-notice-card">' +
            '遊んでいただきありがとうございます！<br>' +
            '感想やご要望はぜひプロフィールや開発お知らせまでお寄せください。' +
          '</div>' +
          '<div id="link-creator-profile" class="creator-link-row" role="button" tabindex="0">' +
            '<div class="creator-link-left"><span>製作者プロフィールを見る</span></div>' +
            SVG_LINK_ARROW +
          '</div>' +
          '<div id="link-dev-news" class="creator-link-row" role="button" tabindex="0">' +
            '<div class="creator-link-left"><span>開発お知らせ・アップデート情報</span></div>' +
            SVG_LINK_ARROW +
          '</div>' +
        '</div>' +
      '</div>' +
    '</div>'
  );
}

/**
 * ゲームの本編 UI・キャンバスコンテナを自律的に DOM へ構築する
 * @returns {typeof uiRefs}
 */
export function mountDOM() {
  if (isMounted && uiRefs.appRoot && uiRefs.appRoot.parentNode) {
    return uiRefs;
  }

  const existing = document.getElementById('app-root');
  if (existing && existing.parentNode) {
    existing.parentNode.removeChild(existing);
  }

  const appRoot = document.createElement('div');
  appRoot.id = 'app-root';

  appRoot.innerHTML =
    '<div id="game-canvas-container"></div>' +
    '<div id="power-frame" aria-hidden="true"></div>' +
    '<div id="float-layer" aria-hidden="true"></div>' +

    // 上段 HUD（高さ 30px・ステータス表示専用・操作ボタンなし）
    '<header id="game-header">' +
      '<div class="hud-bar">' +
        '<div class="hud-left">' +
          '<span id="hud-stage">ST 01</span>' +
          '<div id="hud-lives-wrap" aria-label="残機">' +
            SVG_HUD_LIFE +
            '<span id="hud-lives">x3</span>' +
          '</div>' +
          '<div id="hud-power-mini" aria-label="装備ステータス">' +
            `<span class="hud-mini-stat">${SVG_MINI_FIRE}<span id="hud-fire-val">1</span></span>` +
            `<span class="hud-mini-stat">${SVG_MINI_BOMB}<span id="hud-bomb-val">1</span></span>` +
          '</div>' +
        '</div>' +
        '<div id="hud-score-wrap">' +
          '<span id="hud-score">00000</span>' +
        '</div>' +
        '<div id="hud-time-wrap" aria-label="残り時間">' +
          SVG_TIMER +
          '<span id="hud-time">200</span>' +
        '</div>' +
      '</div>' +
      '<div id="power-bar-wrap">' +
        '<div id="power-bar"></div>' +
      '</div>' +
    '</header>' +

    // 上下オフスクリーン方向マーカー（画面外の敵数・開錠扉）
    `<div id="offscreen-top" class="offscreen-indicator" aria-hidden="true">${SVG_ARROW_UP}<span id="offscreen-top-label"></span></div>` +
    `<div id="offscreen-bottom" class="offscreen-indicator" aria-hidden="true">${SVG_ARROW_DOWN}<span id="offscreen-bottom-label"></span></div>` +

    // ステージ開始・切替バナー
    '<div id="stage-banner" aria-live="polite">' +
      '<span id="stage-banner-code">STAGE 01</span>' +
      '<span id="stage-banner-sub">すべての敵を倒して出口の扉を開けろ！</span>' +
    '</div>' +

    // 上段右 30FPS 縦型ミニレーダー（デフォルト OFF・1タップ開閉）
    '<div id="radar-dock">' +
      `<div id="btn-radar" role="button" tabindex="0" aria-label="ミニマップ切替">${SVG_RADAR}</div>` +
      '<div id="radar-box"><canvas id="radar-canvas" width="132" height="300"></canvas></div>' +
    '</div>' +

    // 高空4レーン弾幕チャットコンテナ
    '<div id="danmaku-container" aria-hidden="true"></div>' +

    // 下段操作デッキ（左：大型仮想ジョグ / 右：A爆弾設置 ＆ Bリモコン起爆）
    '<div id="controls-deck">' +
      '<div id="jog-zone">' +
        '<div id="jog-base">' +
          '<span class="jog-dot jog-dot-up" id="jog-dot-up"></span>' +
          '<span class="jog-dot jog-dot-down" id="jog-dot-down"></span>' +
          '<span class="jog-dot jog-dot-left" id="jog-dot-left"></span>' +
          '<span class="jog-dot jog-dot-right" id="jog-dot-right"></span>' +
          '<div id="jog-knob"></div>' +
        '</div>' +
      '</div>' +
      '<div id="right-controls">' +
        '<div id="btn-remote" class="action-btn is-disabled" role="button" tabindex="0" aria-label="リモコン起爆">' +
          SVG_REMOTE_BTN +
        '</div>' +
        '<div id="btn-bomb" class="action-btn" role="button" tabindex="0" aria-label="爆弾設置">' +
          SVG_BOMB_BTN +
        '</div>' +
      '</div>' +
    '</div>' +

    // 下段中央最下端ユーティリティドック（MENU・音量2ボタン構成・z-index: 60）
    '<div id="utility-dock">' +
      `<div id="btn-menu" class="util-btn" role="button" tabindex="0" aria-label="メニュー">${SVG_MENU}</div>` +
      `<div id="btn-sound" class="util-btn" role="button" tabindex="0" data-audio-toggle="true" aria-label="サウンド切替" aria-pressed="false">${SVG_SOUND_OFF}</div>` +
    '</div>' +

    // 開始待機 ＆ シンプル得点リザルト ＆ マルチ1〜4位確定リザルト（backdrop-filter 不使用）
    '<div id="overlay-modal" class="is-hidden" style="display:none;">' +
      '<div class="modal-card" id="modal-card">' +
        '<div id="modal-badge" class="modal-badge">VERTICAL BOMBER</div>' +
        '<h1 id="modal-title" class="modal-title">BOMBER VERTICAL</h1>' +
        '<p id="modal-desc" class="modal-desc">レンガを爆破してパワーアップ＆出口の扉を見つけ出せ！</p>' +
        '<div id="modal-score-box" class="modal-score-box is-hidden">' +
          '<span class="modal-score-label">SCORE</span>' +
          '<span id="modal-score-val">0</span>' +
          '<span id="modal-stage-val" class="modal-stage-sub">STAGE 01</span>' +
        '</div>' +
        '<div id="modal-multi-ranks" class="multi-rank-list is-hidden"></div>' +
        '<div id="btn-start" role="button" tabindex="0">ゲームスタート</div>' +
        '<div id="btn-modal-lobby" class="is-hidden" role="button" tabindex="0">ロビーへ戻る</div>' +
      '</div>' +
    '</div>' +

    buildMenuMarkup();

  document.body.appendChild(appRoot);

  // DOM 参照を一括キャッシュ
  uiRefs.appRoot = appRoot;
  uiRefs.canvasContainer = appRoot.querySelector('#game-canvas-container');
  uiRefs.powerFrame = appRoot.querySelector('#power-frame');
  uiRefs.floatLayer = appRoot.querySelector('#float-layer');
  uiRefs.headerEl = appRoot.querySelector('#game-header');
  uiRefs.hudStage = appRoot.querySelector('#hud-stage');
  uiRefs.hudLives = appRoot.querySelector('#hud-lives');
  uiRefs.hudFireVal = appRoot.querySelector('#hud-fire-val');
  uiRefs.hudBombVal = appRoot.querySelector('#hud-bomb-val');
  uiRefs.hudScore = appRoot.querySelector('#hud-score');
  uiRefs.hudTime = appRoot.querySelector('#hud-time');
  uiRefs.powerBarWrap = appRoot.querySelector('#power-bar-wrap');
  uiRefs.powerBar = appRoot.querySelector('#power-bar');
  uiRefs.offscreenTop = appRoot.querySelector('#offscreen-top');
  uiRefs.offscreenTopLabel = appRoot.querySelector('#offscreen-top-label');
  uiRefs.offscreenBottom = appRoot.querySelector('#offscreen-bottom');
  uiRefs.offscreenBottomLabel = appRoot.querySelector('#offscreen-bottom-label');
  uiRefs.stageBanner = appRoot.querySelector('#stage-banner');
  uiRefs.stageBannerCode = appRoot.querySelector('#stage-banner-code');
  uiRefs.stageBannerSub = appRoot.querySelector('#stage-banner-sub');
  uiRefs.radarDock = appRoot.querySelector('#radar-dock');
  uiRefs.btnRadar = appRoot.querySelector('#btn-radar');
  uiRefs.radarBox = appRoot.querySelector('#radar-box');
  uiRefs.radarCanvas = appRoot.querySelector('#radar-canvas');
  uiRefs.danmakuContainer = appRoot.querySelector('#danmaku-container');
  uiRefs.controlsDeckEl = appRoot.querySelector('#controls-deck');
  uiRefs.jogZone = appRoot.querySelector('#jog-zone');
  uiRefs.jogBase = appRoot.querySelector('#jog-base');
  uiRefs.jogKnob = appRoot.querySelector('#jog-knob');
  uiRefs.jogDotUp = appRoot.querySelector('#jog-dot-up');
  uiRefs.jogDotDown = appRoot.querySelector('#jog-dot-down');
  uiRefs.jogDotLeft = appRoot.querySelector('#jog-dot-left');
  uiRefs.jogDotRight = appRoot.querySelector('#jog-dot-right');
  uiRefs.rightControls = appRoot.querySelector('#right-controls');
  uiRefs.btnBomb = appRoot.querySelector('#btn-bomb');
  uiRefs.btnRemote = appRoot.querySelector('#btn-remote');
  uiRefs.utilityDock = appRoot.querySelector('#utility-dock');
  uiRefs.btnMenu = appRoot.querySelector('#btn-menu');
  uiRefs.btnSound = appRoot.querySelector('#btn-sound');
  uiRefs.overlayModal = appRoot.querySelector('#overlay-modal');
  uiRefs.modalCard = appRoot.querySelector('#modal-card');
  uiRefs.modalBadge = appRoot.querySelector('#modal-badge');
  uiRefs.modalTitle = appRoot.querySelector('#modal-title');
  uiRefs.modalDesc = appRoot.querySelector('#modal-desc');
  uiRefs.modalScoreBox = appRoot.querySelector('#modal-score-box');
  uiRefs.modalScoreVal = appRoot.querySelector('#modal-score-val');
  uiRefs.modalStageVal = appRoot.querySelector('#modal-stage-val');
  uiRefs.modalMultiRanks = appRoot.querySelector('#modal-multi-ranks');
  uiRefs.btnStart = appRoot.querySelector('#btn-start');
  uiRefs.btnModalLobby = appRoot.querySelector('#btn-modal-lobby');
  uiRefs.btnDebug = null;

  // モーダル背景での iOS ラバーバンドスクロール完全遮断（第7章 7.3 準拠）
  if (uiRefs.overlayModal) {
    uiRefs.overlayModal.addEventListener('touchmove', (e) => {
      if (e.cancelable) e.preventDefault();
    }, { passive: false });
  }

  // HUD・オフスクリーンキャッシュ初期化
  hudCache.stageText = '';
  hudCache.isBonus = false;
  hudCache.livesText = '';
  hudCache.fireText = '';
  hudCache.bombText = '';
  hudCache.scoreText = '';
  hudCache.timeText = '';
  hudCache.timeLow = false;
  hudCache.powerVisible = false;
  hudCache.powerWarning = false;
  hudCache.powerPct = -1;
  hudCache.remoteDisabled = null;
  hudCache.remoteReady = null;
  hudCache.soundOn = null;
  hudCache.debugBtnHidden = null;

  offscreenCache.topVisible = false;
  offscreenCache.topExit = false;
  offscreenCache.topText = '';
  offscreenCache.botVisible = false;
  offscreenCache.botExit = false;
  offscreenCache.botText = '';

  isMounted = true;
  isModalOpen = false;
  debugPanelOpen = false;
  syncSoundButtonUI(isSoundEnabled());
  updateHUD(true);

  return uiRefs;
}

/* ============================================================================
 * 4. 8イベント安全タップバインド規格（bindSafeTap：第7章 7.4 厳守）
 * ========================================================================== */

const TAP_MOVE_TOLERANCE_PX = 24;
const TAP_DEBOUNCE_MS = 350;

/**
 * UI ボタン（<div role="button"> 等）へ 8イベント安全タップ規格をバインドする
 * @param {HTMLElement|null} el
 * @param {(e: Event) => void} onTap
 * @param {{debounceMs?: number}} [options]
 */
export function bindSafeTap(el, onTap, options = {}) {
  if (!el || typeof onTap !== 'function') return;

  const debounceMs = Math.max(80, safeFinite(options.debounceMs, TAP_DEBOUNCE_MS));
  let trackingTouchId = null;
  let trackingMouse = false;
  let startX = 0;
  let startY = 0;
  let canceled = false;
  let lastFiredAt = 0;

  const clearPressState = () => {
    trackingTouchId = null;
    trackingMouse = false;
    canceled = false;
    el.classList.remove('pressed');
  };

  const triggerOnce = (e) => {
    const now = Date.now();
    if (now - lastFiredAt < debounceMs) return;
    lastFiredAt = now;
    onTap(e);
  };

  // --- タッチ系 4 イベント ---
  el.addEventListener('touchstart', (e) => {
    e.stopPropagation();
    if (!e.changedTouches || e.changedTouches.length === 0) return;
    if (trackingTouchId !== null) return;
    const t = e.changedTouches[0];
    trackingTouchId = t.identifier;
    startX = t.clientX;
    startY = t.clientY;
    canceled = false;
    el.classList.add('pressed');
  }, { passive: true });

  el.addEventListener('touchmove', (e) => {
    e.stopPropagation();
    if (trackingTouchId === null || !e.changedTouches) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === trackingTouchId) {
        const dx = t.clientX - startX;
        const dy = t.clientY - startY;
        if (dx * dx + dy * dy > TAP_MOVE_TOLERANCE_PX * TAP_MOVE_TOLERANCE_PX) {
          canceled = true;
          el.classList.remove('pressed');
        }
        break;
      }
    }
  }, { passive: true });

  el.addEventListener('touchend', (e) => {
    e.stopPropagation();
    if (trackingTouchId === null || !e.changedTouches) return;
    let matched = false;
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === trackingTouchId) {
        matched = true;
        break;
      }
    }
    if (!matched) return;
    const shouldFire = !canceled;
    clearPressState();
    if (shouldFire) {
      if (e.cancelable) e.preventDefault();
      triggerOnce(e);
    }
  }, { passive: false });

  el.addEventListener('touchcancel', (e) => {
    e.stopPropagation();
    clearPressState();
  }, { passive: true });

  // --- マウス系 4 イベント ---
  el.addEventListener('mousedown', (e) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    trackingMouse = true;
    startX = e.clientX;
    startY = e.clientY;
    canceled = false;
    el.classList.add('pressed');
  });

  el.addEventListener('mousemove', (e) => {
    e.stopPropagation();
    if (!trackingMouse) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (dx * dx + dy * dy > TAP_MOVE_TOLERANCE_PX * TAP_MOVE_TOLERANCE_PX) {
      canceled = true;
      el.classList.remove('pressed');
    }
  });

  el.addEventListener('mouseup', (e) => {
    e.stopPropagation();
    if (!trackingMouse) return;
    const shouldFire = !canceled;
    clearPressState();
    if (shouldFire) {
      triggerOnce(e);
    }
  });

  el.addEventListener('click', (e) => {
    e.stopPropagation();
    triggerOnce(e);
  });
}

/* ============================================================================
 * 5. 音量ボタン同期・ジョグ方向ドット・HUD 差分更新・上下オフスクリーンマーカー
 * ========================================================================== */

/**
 * 下段中央の音量ボタン（自前カスタムSVG）の ON/OFF 表示を同期
 * @param {boolean} enabled
 */
export function syncSoundButtonUI(enabled) {
  const isOn = Boolean(enabled);
  if (!uiRefs.btnSound) return;
  if (isOn) {
    if (soundHintTimerId !== null) {
      window.clearTimeout(soundHintTimerId);
      soundHintTimerId = null;
    }
    uiRefs.btnSound.classList.remove('is-hint-pulse');
  }
  if (hudCache.soundOn === isOn) return;
  hudCache.soundOn = isOn;
  uiRefs.btnSound.innerHTML = isOn ? SVG_SOUND_ON : SVG_SOUND_OFF;
  uiRefs.btnSound.classList.toggle('is-on', isOn);
  uiRefs.btnSound.setAttribute('aria-pressed', isOn ? 'true' : 'false');
}

/**
 * 音量ボタンが OFF の初回1回限定で 4.2秒間だけ淡い脈動案内を実行
 */
export function triggerSoundHintPulse() {
  if (hasTriggeredSoundHint) return;
  hasTriggeredSoundHint = true;
  if (!uiRefs.btnSound || isSoundEnabled()) return;

  if (soundHintTimerId !== null) {
    window.clearTimeout(soundHintTimerId);
    soundHintTimerId = null;
  }

  uiRefs.btnSound.classList.add('is-hint-pulse');
  soundHintTimerId = window.setTimeout(() => {
    soundHintTimerId = null;
    if (uiRefs.btnSound) {
      uiRefs.btnSound.classList.remove('is-hint-pulse');
    }
  }, 4200);
}

/**
 * 仮想ジョグ外周の4方向極小ドット（4px）の傾け方向発光を更新（差分のみ）
 * @param {number} mx -1..+1
 * @param {number} my -1..+1
 */
export function setJogDotsState(mx, my) {
  const up = my > 0.35;
  const down = my < -0.35;
  const left = mx < -0.35;
  const right = mx > 0.35;

  if (up !== jogDotCache.up) {
    jogDotCache.up = up;
    if (uiRefs.jogDotUp) uiRefs.jogDotUp.classList.toggle('is-lit', up);
  }
  if (down !== jogDotCache.down) {
    jogDotCache.down = down;
    if (uiRefs.jogDotDown) uiRefs.jogDotDown.classList.toggle('is-lit', down);
  }
  if (left !== jogDotCache.left) {
    jogDotCache.left = left;
    if (uiRefs.jogDotLeft) uiRefs.jogDotLeft.classList.toggle('is-lit', left);
  }
  if (right !== jogDotCache.right) {
    jogDotCache.right = right;
    if (uiRefs.jogDotRight) uiRefs.jogDotRight.classList.toggle('is-lit', right);
  }
}

/**
 * ステージ切替時に #hud-stage バッジを 0.55s さりげなくポップ発光させる
 */
function triggerHudStagePulse() {
  const el = uiRefs.hudStage;
  if (!el) return;

  if (stagePulseTimerId !== null) {
    window.clearTimeout(stagePulseTimerId);
    stagePulseTimerId = null;
  }
  if (stagePulseRafId !== null) {
    window.cancelAnimationFrame(stagePulseRafId);
    stagePulseRafId = null;
  }

  el.classList.remove('is-stage-pulse');
  stagePulseRafId = window.requestAnimationFrame(() => {
    stagePulseRafId = null;
    if (uiRefs.hudStage) {
      uiRefs.hudStage.classList.add('is-stage-pulse');
    }
  });
  stagePulseTimerId = window.setTimeout(() => {
    stagePulseTimerId = null;
    if (uiRefs.hudStage) {
      uiRefs.hudStage.classList.remove('is-stage-pulse');
    }
  }, 600);
}

/**
 * 現在のローカルプレイヤー参照を取得（ソロ: players[0]、マルチ: スロット不変 players[mySlot]）
 * @returns {typeof player}
 */
function resolveHudLocalPlayer() {
  if (gameState.mode === 'multi' && NetworkManager.isMultiplayerActive) {
    const slot = clamp(Math.floor(safeFinite(NetworkManager.mySlot, 0)), 0, MAX_PLAYERS - 1);
    return players[slot] || player;
  }
  return player;
}

/**
 * 上段 HUD・パーフェクト無敵ゲージ・リモコンBボタン・デバッグボタン表示状態を前回値キャッシュ比較で差分更新
 * @param {boolean} [force=false]
 */
export function updateHUD(force = false) {
  if (!isMounted) return;
  if (!force && !gameState.hudDirty) return;
  gameState.hudDirty = false;

  const isMulti = gameState.mode === 'multi';
  const lp = resolveHudLocalPlayer();

  // 0) マルチモード中はデバッグボタンを自動非表示化（ソロ検証専用・debug_tools.js 登録参照と連動）
  if (ENABLE_DEBUG_TOOLS && uiRefs.btnDebug) {
    const shouldHideDebug = isMulti;
    if (force || hudCache.debugBtnHidden !== shouldHideDebug) {
      hudCache.debugBtnHidden = shouldHideDebug;
      uiRefs.btnDebug.style.display = shouldHideDebug ? 'none' : 'flex';
    }
  }

  // 1) ステージ表記（マルチ: MULTI / ソロ通常: ST 01 / 2周目以降: L2-01 / ボーナス面: BONUS）
  const safeLoop = Math.max(1, Math.floor(safeFinite(gameState.loop, 1)));
  const safeStage = clamp(Math.floor(safeFinite(gameState.stageNum, 1)), 1, TOTAL_STAGES);
  const isBonus = !isMulti && Boolean(gameState.isBonusStage);
  const stageText = isMulti
    ? 'MULTI'
    : (isBonus
        ? `BONUS ${String(safeStage).padStart(2, '0')}`
        : (safeLoop > 1 ? `L${safeLoop}-${String(safeStage).padStart(2, '0')}` : `ST ${String(safeStage).padStart(2, '0')}`));

  const prevStageText = hudCache.stageText;
  if (force || prevStageText !== stageText) {
    hudCache.stageText = stageText;
    if (uiRefs.hudStage) uiRefs.hudStage.textContent = stageText;
    if (prevStageText !== '' && prevStageText !== stageText) {
      triggerHudStagePulse();
    }
  }
  if (force || hudCache.isBonus !== isBonus) {
    hudCache.isBonus = isBonus;
    if (uiRefs.hudStage) uiRefs.hudStage.classList.toggle('is-bonus', isBonus);
  }

  // 2) 残機（ソロ）または 生存人数（マルチ: alive/total）＆ スロット不変装備表示
  let livesText;
  if (isMulti) {
    let activeCount = 0;
    let aliveCount = 0;
    for (let s = 0; s < MAX_PLAYERS; s++) {
      const p = players[s];
      if (!p || !p.active) continue;
      activeCount++;
      if (p.alive && !p.isDead) aliveCount++;
    }
    livesText = `${aliveCount}/${Math.max(1, activeCount)}`;
  } else {
    livesText = `x${Math.max(0, Math.floor(safeFinite(gameState.lives, 0)))}`;
  }
  if (force || hudCache.livesText !== livesText) {
    hudCache.livesText = livesText;
    if (uiRefs.hudLives) uiRefs.hudLives.textContent = livesText;
  }

  const fireText = String(clamp(Math.floor(safeFinite(lp.fireRange, 1)), FIRE_MIN, FIRE_MAX));
  if (force || hudCache.fireText !== fireText) {
    hudCache.fireText = fireText;
    if (uiRefs.hudFireVal) uiRefs.hudFireVal.textContent = fireText;
  }

  const bombText = String(clamp(Math.floor(safeFinite(lp.maxBombs, 1)), BOMB_MIN, BOMB_MAX));
  if (force || hudCache.bombText !== bombText) {
    hudCache.bombText = bombText;
    if (uiRefs.hudBombVal) uiRefs.hudBombVal.textContent = bombText;
  }

  // 3) スコア（マルチ時はローカルスロットスコア、ソロ時は gameState.score）
  const rawScore = isMulti ? safeFinite(lp.score, 0) : safeFinite(gameState.score, 0);
  const scoreText = formatScore(rawScore, true);
  if (force || hudCache.scoreText !== scoreText) {
    hudCache.scoreText = scoreText;
    if (uiRefs.hudScore) uiRefs.hudScore.textContent = scoreText;
  }

  // 4) 残り時間（通常面/マルチ 20秒以下・ボーナス面 5秒以下で警告色）
  const remainSec = Math.max(0, Math.ceil(safeFinite(gameState.timeRemainingSec, 0)));
  const timeText = String(remainSec);
  const timeLow = isBonus ? (remainSec <= 5) : (remainSec <= 20);
  if (force || hudCache.timeText !== timeText) {
    hudCache.timeText = timeText;
    if (uiRefs.hudTime) uiRefs.hudTime.textContent = timeText;
  }
  if (force || hudCache.timeLow !== timeLow) {
    hudCache.timeLow = timeLow;
    if (uiRefs.hudTime) uiRefs.hudTime.classList.toggle('is-low', timeLow);
  }

  // 5) パーフェクト無敵3pxゲージ ＆ 発光フレーム
  const isPerfectActive = (lp.perfectTimer > 0 || isBonus) && gameState.phase === 'playing';
  const isPerfectWarn = isPerfectActive && !isBonus && lp.perfectTimer <= PERFECT_MAN_WARN_SEC;
  const powerPct = isPerfectActive
    ? (isBonus
        ? Math.round(clamp((gameState.timeRemainingSec / 30) * 100, 0, 100))
        : Math.round(clamp((lp.perfectTimer / PERFECT_MAN_DURATION_SEC) * 100, 0, 100)))
    : 0;

  if (force || hudCache.powerVisible !== isPerfectActive) {
    hudCache.powerVisible = isPerfectActive;
    if (uiRefs.powerBarWrap) uiRefs.powerBarWrap.classList.toggle('is-visible', isPerfectActive);
    if (uiRefs.powerFrame) uiRefs.powerFrame.classList.toggle('is-active', isPerfectActive);
  }
  if (force || hudCache.powerWarning !== isPerfectWarn) {
    hudCache.powerWarning = isPerfectWarn;
    if (uiRefs.powerFrame) uiRefs.powerFrame.classList.toggle('is-warning', isPerfectWarn);
  }
  if (isPerfectActive && (force || hudCache.powerPct !== powerPct)) {
    hudCache.powerPct = powerPct;
    if (uiRefs.powerBar) uiRefs.powerBar.style.width = `${powerPct}%`;
  }

  // 6) リモコンBボタン状態（スロット不変 lp.slot 基準で起爆待ち爆弾を判定）
  const hasRemote = Boolean(lp.hasRemote && lp.alive && !lp.isDead);
  let hasOwnBomb = false;
  if (hasRemote) {
    for (let i = 0; i < entities.bombs.length; i++) {
      const b = entities.bombs[i];
      if (b && b.alive && b.ownerSlot === lp.slot) {
        hasOwnBomb = true;
        break;
      }
    }
  }
  const remoteDisabled = !hasRemote;
  const remoteReady = hasRemote && hasOwnBomb;
  if (force || hudCache.remoteDisabled !== remoteDisabled) {
    hudCache.remoteDisabled = remoteDisabled;
    if (uiRefs.btnRemote) uiRefs.btnRemote.classList.toggle('is-disabled', remoteDisabled);
  }
  if (force || hudCache.remoteReady !== remoteReady) {
    hudCache.remoteReady = remoteReady;
    if (uiRefs.btnRemote) uiRefs.btnRemote.classList.toggle('is-ready', remoteReady);
  }
}

/**
 * 上下オフスクリーン方向マーカー（開錠扉優先・画面外敵数カウント）を差分更新
 */
export function updateOffscreenIndicators() {
  if (!isMounted) return;

  if (gameState.phase !== 'playing') {
    if (offscreenCache.topVisible) {
      offscreenCache.topVisible = false;
      if (uiRefs.offscreenTop) uiRefs.offscreenTop.classList.remove('is-visible');
    }
    if (offscreenCache.botVisible) {
      offscreenCache.botVisible = false;
      if (uiRefs.offscreenBottom) uiRefs.offscreenBottom.classList.remove('is-visible');
    }
    return;
  }

  const vis = getVisibleZBounds(_visZOut);
  const rows = stageRuntime.rows || 25;

  let topEnemies = 0;
  let botEnemies = 0;
  for (let i = 0; i < entities.enemies.length; i++) {
    const en = entities.enemies[i];
    if (!en || !en.alive) continue;
    if (en.z < vis.zMin) topEnemies++;
    else if (en.z > vis.zMax) botEnemies++;
  }

  let topExit = false;
  let botExit = false;
  const door = stageRuntime.door;
  if (door.exists && door.revealed && door.open) {
    const dz = gridToWorldZ(door.row, rows);
    if (dz < vis.zMin) topExit = true;
    else if (dz > vis.zMax) botExit = true;
  }

  const topVisible = topExit || topEnemies > 0;
  const topText = topExit ? 'EXIT OPEN' : (topEnemies > 0 ? `ENEMY x${topEnemies}` : '');

  const botVisible = botExit || botEnemies > 0;
  const botText = botExit ? 'EXIT OPEN' : (botEnemies > 0 ? `ENEMY x${botEnemies}` : '');

  if (offscreenCache.topVisible !== topVisible) {
    offscreenCache.topVisible = topVisible;
    if (uiRefs.offscreenTop) uiRefs.offscreenTop.classList.toggle('is-visible', topVisible);
  }
  if (offscreenCache.topExit !== topExit) {
    offscreenCache.topExit = topExit;
    if (uiRefs.offscreenTop) uiRefs.offscreenTop.classList.toggle('is-exit', topExit);
  }
  if (offscreenCache.topText !== topText) {
    offscreenCache.topText = topText;
    if (uiRefs.offscreenTopLabel) uiRefs.offscreenTopLabel.textContent = topText;
  }

  if (offscreenCache.botVisible !== botVisible) {
    offscreenCache.botVisible = botVisible;
    if (uiRefs.offscreenBottom) uiRefs.offscreenBottom.classList.toggle('is-visible', botVisible);
  }
  if (offscreenCache.botExit !== botExit) {
    offscreenCache.botExit = botExit;
    if (uiRefs.offscreenBottom) uiRefs.offscreenBottom.classList.toggle('is-exit', botExit);
  }
  if (offscreenCache.botText !== botText) {
    offscreenCache.botText = botText;
    if (uiRefs.offscreenBottomLabel) uiRefs.offscreenBottomLabel.textContent = botText;
  }
}

/* ============================================================================
 * 6. オプティカルセンター動的カード配置 ＆ 開始／リザルト／マルチ1〜4位モーダル・バナー制御
 * ========================================================================== */

/**
 * モーダルカードをヘッダー下端・下段ユーティリティ上端・実画面中央（75/25加重）から
 * オプティカルセンターへ動的縦配置する（rAF 多重予約デバウンス付き）
 */
export function scheduleModalCentering() {
  if (!uiRefs.overlayModal || !uiRefs.modalCard || !isModalOpen) return;
  if (modalCenterRafId !== null) return;

  modalCenterRafId = window.requestAnimationFrame(() => {
    modalCenterRafId = null;
    if (!isModalOpen || !uiRefs.overlayModal || !uiRefs.modalCard) return;

    const vh = Math.max(1, viewportState.h || window.innerHeight);
    const headerRect = uiRefs.headerEl ? uiRefs.headerEl.getBoundingClientRect() : null;
    const utilityRect = uiRefs.utilityDock ? uiRefs.utilityDock.getBoundingClientRect() : null;
    const cardRect = uiRefs.modalCard.getBoundingClientRect();

    const safeMinTop = Math.ceil((headerRect ? headerRect.bottom : (viewportState.safeTopPx + 30)) + 12);
    const safeMaxBottom = Math.floor((utilityRect ? utilityRect.top : (vh - viewportState.safeBottomPx - 48)) - 14);
    const cardH = Math.max(120, cardRect.height || 200);

    const visualBandCenter = (safeMinTop + safeMaxBottom) * 0.5;
    const screenCenter = vh * 0.5;
    const targetCenterY = visualBandCenter * 0.75 + screenCenter * 0.25;

    const idealTop = Math.round(targetCenterY - cardH * 0.5);
    const maxTop = Math.max(safeMinTop, safeMaxBottom - cardH);
    const clampedTop = clamp(idealTop, safeMinTop, maxTop);

    uiRefs.overlayModal.style.paddingTop = `${clampedTop}px`;
  });
}

/**
 * 初回起動時の開始待機モーダルを表示（自動開始禁止：第3章 3.4 準拠）
 */
export function showStartModal() {
  if (!uiRefs.overlayModal) return;

  if (modalHideTimerId !== null) {
    window.clearTimeout(modalHideTimerId);
    modalHideTimerId = null;
  }

  isModalOpen = true;
  uiRefs.overlayModal.style.display = 'flex';

  if (uiRefs.modalBadge) uiRefs.modalBadge.textContent = 'CLASSIC VERTICAL';
  if (uiRefs.modalTitle) {
    uiRefs.modalTitle.textContent = 'BOMBER VERTICAL';
    uiRefs.modalTitle.style.display = '';
  }
  if (uiRefs.modalDesc) {
    uiRefs.modalDesc.textContent = 'レンガを爆破してパワーアップ＆出口の扉を見つけ出せ！';
    uiRefs.modalDesc.style.display = '';
  }
  if (uiRefs.modalScoreBox) uiRefs.modalScoreBox.classList.add('is-hidden');
  if (uiRefs.modalMultiRanks) uiRefs.modalMultiRanks.classList.add('is-hidden');
  if (uiRefs.btnModalLobby) uiRefs.btnModalLobby.classList.add('is-hidden');
  if (uiRefs.btnStart) {
    uiRefs.btnStart.classList.remove('is-hidden');
    uiRefs.btnStart.textContent = 'スタート';
  }

  window.requestAnimationFrame(() => {
    if (!isModalOpen || !uiRefs.overlayModal) return;
    uiRefs.overlayModal.classList.remove('is-hidden');
    scheduleModalCentering();
  });
}

/**
 * ゲームオーバー時のシンプル得点リザルトモーダルを表示（ソロ専用・Stage A 完全互換）
 * @param {number} [score]
 * @param {number} [stageNum]
 * @param {number} [loopNum]
 * @param {boolean} [showLobbyBtn=false]
 */
export function showGameOverModal(
  score = gameState.score,
  stageNum = gameState.stageNum,
  loopNum = gameState.loop,
  showLobbyBtn = false
) {
  if (!uiRefs.overlayModal) return;

  if (modalHideTimerId !== null) {
    window.clearTimeout(modalHideTimerId);
    modalHideTimerId = null;
  }

  isModalOpen = true;
  uiRefs.overlayModal.style.display = 'flex';

  if (uiRefs.modalBadge) uiRefs.modalBadge.textContent = 'GAME OVER';
  if (uiRefs.modalTitle) uiRefs.modalTitle.style.display = 'none';
  if (uiRefs.modalDesc) uiRefs.modalDesc.style.display = 'none';
  if (uiRefs.modalScoreBox) uiRefs.modalScoreBox.classList.remove('is-hidden');
  if (uiRefs.modalMultiRanks) uiRefs.modalMultiRanks.classList.add('is-hidden');
  if (uiRefs.modalScoreVal) uiRefs.modalScoreVal.textContent = formatScore(score, false);

  if (uiRefs.modalStageVal) {
    const safeLoop = Math.max(1, Math.floor(safeFinite(loopNum, 1)));
    const safeStage = clamp(Math.floor(safeFinite(stageNum, 1)), 1, TOTAL_STAGES);
    uiRefs.modalStageVal.textContent = safeLoop > 1
      ? `LOOP ${safeLoop} · STAGE ${String(safeStage).padStart(2, '0')}`
      : `STAGE ${String(safeStage).padStart(2, '0')}`;
  }

  if (uiRefs.btnStart) {
    uiRefs.btnStart.classList.remove('is-hidden');
    uiRefs.btnStart.textContent = 'もう一度プレイ';
  }
  if (uiRefs.btnModalLobby) {
    uiRefs.btnModalLobby.classList.toggle('is-hidden', !showLobbyBtn);
  }

  window.requestAnimationFrame(() => {
    if (!isModalOpen || !uiRefs.overlayModal) return;
    uiRefs.overlayModal.classList.remove('is-hidden');
    scheduleModalCentering();
  });
}

/**
 * Stage B マルチプレイ決着時の1〜4位確定リザルトモーダルを表示
 * @param {Array<{rank: number, slot: number, score: number, kills: number, alive: boolean}>} ranks
 * @param {'survival'|'timeup'|string} [reason='timeup']
 * @param {boolean} [isHost=false] ホストのみ再戦（待機室/即時開始）CTA を活性化
 */
export function showMultiResultModal(ranks = [], reason = 'timeup', isHost = false) {
  if (!uiRefs.overlayModal) return;

  if (modalHideTimerId !== null) {
    window.clearTimeout(modalHideTimerId);
    modalHideTimerId = null;
  }

  isModalOpen = true;
  uiRefs.overlayModal.style.display = 'flex';

  const mySlot = clamp(Math.floor(safeFinite(NetworkManager.mySlot, 0)), 0, MAX_PLAYERS - 1);
  const sorted = Array.isArray(ranks) ? ranks.slice().sort((a, b) => a.rank - b.rank) : [];
  const winner = sorted[0] || null;
  const isMyWin = Boolean(winner && winner.slot === mySlot);

  if (uiRefs.modalBadge) {
    uiRefs.modalBadge.textContent = isMyWin ? 'VICTORY' : (reason === 'survival' ? 'MATCH FINISH' : 'TIME UP');
  }
  if (uiRefs.modalTitle) uiRefs.modalTitle.style.display = 'none';
  if (uiRefs.modalDesc) uiRefs.modalDesc.style.display = 'none';
  if (uiRefs.modalScoreBox) uiRefs.modalScoreBox.classList.add('is-hidden');

  if (uiRefs.modalMultiRanks) {
    uiRefs.modalMultiRanks.classList.remove('is-hidden');
    uiRefs.modalMultiRanks.innerHTML = sorted
      .map((entry) => {
        const s = clamp(Math.floor(safeFinite(entry.slot, 0)), 0, MAX_PLAYERS - 1);
        const netSlot = NetworkManager.slots[s];
        const pl = players[s];
        const rawName = (netSlot && netSlot.name) || (pl && pl.name) || `P${s + 1}`;
        const safeName = escapeHTML(rawName);
        const colorIdx = clamp(
          Math.floor(safeFinite(pl ? pl.colorIdx : (netSlot ? netSlot.colorIdx : s), s)),
          0,
          ROBOT_COLORS.length - 1
        );
        const colorCss = ROBOT_COLOR_CSS[colorIdx] || ROBOT_COLOR_CSS[0];
        const isMe = s === mySlot;
        const isFirst = entry.rank === 1;
        const rowClass = `multi-rank-row${isFirst ? ' is-rank-1' : ''}${isMe ? ' is-me' : ''}`;
        const metaText = `${entry.alive ? 'SURVIVE' : 'KO'} · ${Math.max(0, Math.floor(safeFinite(entry.kills, 0)))}K`;

        return (
          `<div class="${rowClass}">` +
            `<span class="multi-rank-pos">${entry.rank}位</span>` +
            `<span class="multi-rank-color" style="background-color:${colorCss};"></span>` +
            `<span class="multi-rank-name">${safeName}${isMe ? ' (あなた)' : ''}</span>` +
            `<span class="multi-rank-meta">${metaText}</span>` +
            `<span class="multi-rank-score">${formatScore(entry.score, false)}</span>` +
          '</div>'
        );
      })
      .join('');
  }

  if (uiRefs.btnStart) {
    uiRefs.btnStart.classList.toggle('is-hidden', !isHost);
    uiRefs.btnStart.textContent = 'もう一度対戦する';
  }
  if (uiRefs.btnModalLobby) {
    uiRefs.btnModalLobby.classList.remove('is-hidden');
    uiRefs.btnModalLobby.textContent = 'ロビーへ戻る';
  }

  window.requestAnimationFrame(() => {
    if (!isModalOpen || !uiRefs.overlayModal) return;
    uiRefs.overlayModal.classList.remove('is-hidden');
    scheduleModalCentering();
  });
}

/**
 * オーバーレイモーダルを競合安全に閉じる（第7章 7.3 準拠）
 * @param {boolean} [immediate=false]
 */
export function hideModal(immediate = false) {
  if (!uiRefs.overlayModal) return;

  if (modalHideTimerId !== null) {
    window.clearTimeout(modalHideTimerId);
    modalHideTimerId = null;
  }

  isModalOpen = false;
  uiRefs.overlayModal.classList.add('is-hidden');

  if (immediate) {
    uiRefs.overlayModal.style.display = 'none';
    return;
  }

  modalHideTimerId = window.setTimeout(() => {
    modalHideTimerId = null;
    if (!isModalOpen && uiRefs.overlayModal) {
      uiRefs.overlayModal.style.display = 'none';
    }
  }, 260);
}

/**
 * ステージ開始・切替・ボーナス突入時の短時間バナーを表示
 * @param {string} codeText
 * @param {string} [subText]
 */
export function showStageBanner(codeText, subText = '') {
  if (!uiRefs.stageBanner) return;

  if (bannerHideTimerId !== null) {
    window.clearTimeout(bannerHideTimerId);
    bannerHideTimerId = null;
  }

  if (uiRefs.stageBannerCode) {
    uiRefs.stageBannerCode.textContent = String(codeText || 'STAGE 01');
  }
  if (uiRefs.stageBannerSub) {
    uiRefs.stageBannerSub.textContent = String(subText || '');
  }

  uiRefs.stageBanner.classList.add('is-visible');
  bannerHideTimerId = window.setTimeout(() => {
    bannerHideTimerId = null;
    if (uiRefs.stageBanner) {
      uiRefs.stageBanner.classList.remove('is-visible');
    }
  }, 2000);
}

/**
 * ステージ遷移バナーを即時非表示
 */
export function hideStageBanner() {
  if (bannerHideTimerId !== null) {
    window.clearTimeout(bannerHideTimerId);
    bannerHideTimerId = null;
  }
  if (uiRefs.stageBanner) {
    uiRefs.stageBanner.classList.remove('is-visible');
  }
}

/* ============================================================================
 * 6.5 軽量デバッグパネル状態ブリッジ（input.js 無修正保護 ＆ debug_tools.js 遅延ロード連動）
 * ========================================================================== */

/**
 * デバッグパネルが開いているか返す（ENABLE_DEBUG_TOOLS=false 時は常に同期で false）
 * @returns {boolean}
 */
export function isDebugPanelOpen() {
  return ENABLE_DEBUG_TOOLS && debugPanelOpen;
}

/**
 * debug_tools.js 側からデバッグパネル開閉状態を同期通知するための軽量セッター
 * @param {boolean} open
 */
export function setDebugPanelOpenState(open) {
  debugPanelOpen = ENABLE_DEBUG_TOOLS && Boolean(open);
}

/* ============================================================================
 * 7. フローティング予約キュー消費描画（3パスバッチ・スタッキング・確実解放）
 * ========================================================================== */

/**
 * 近接スコア表示の Y 自動スタッキング座標（最大4段 -26px）を算出
 * @param {number} rawX
 * @param {number} rawY
 * @param {number} measuredW
 * @param {number} nowMs
 * @returns {number}
 */
function resolveStackedScoreY(rawX, rawY, measuredW, nowMs) {
  for (let i = recentScoreFloats.length - 1; i >= 0; i--) {
    if (nowMs - recentScoreFloats[i].createdAt > SCORE_STACK_WINDOW_MS) {
      recentScoreFloats.splice(i, 1);
    }
  }

  const safeW = Math.max(24, safeFinite(measuredW, 48));
  let stackedY = rawY;
  for (let level = 0; level < SCORE_STACK_MAX_LEVEL; level++) {
    let collided = false;
    for (let i = 0; i < recentScoreFloats.length; i++) {
      const r = recentScoreFloats[i];
      const minDx = Math.max(SCORE_STACK_DX_PX, (safeW + safeFinite(r.w, 48)) * 0.48);
      if (Math.abs(r.x - rawX) < minDx && Math.abs(r.y - stackedY) < SCORE_STACK_DY_PX) {
        collided = true;
        break;
      }
    }
    if (!collided) break;
    stackedY -= SCORE_STACK_STEP_PX;
  }

  return stackedY;
}

/**
 * Tier 3 が pendingFloatTextQueue へ予約したフローティング要素を 3 パスバッチで生成・描画
 */
export function flushFloatTextQueue() {
  const layer = uiRefs.floatLayer;
  const count = pendingFloatTextQueue.count;

  if (!layer) {
    if (count > 0) clearFloatTextQueue();
    return;
  }
  if (count <= 0) return;

  pendingFloatBatch.length = 0;
  const nowMs = Date.now();
  const vw = Math.max(1, safeFinite(viewportState.w, 390));
  const vh = Math.max(1, safeFinite(viewportState.h, 844));
  const topOcc = safeFinite(viewportState.topOccPx, 82);
  const botOcc = safeFinite(viewportState.botOccPx, 136);
  const minY = Math.max(40, topOcc + 18);
  const maxY = Math.max(minY, vh - botOcc - 18);

  // --- Pass 1: 全要素の生成・上限20間引き（cleanup 経由）・一括 appendChild ---
  for (let i = 0; i < count; i++) {
    const item = pendingFloatTextQueue.items[i];
    if (!item || !item.text) continue;

    const proj = projectWorldToScreen(item.wx, item.wy, item.wz, _floatProjOut);
    if (!proj.visible) continue;

    while (layer.childElementCount >= MAX_ACTIVE_FLOAT_NODES && layer.firstElementChild) {
      const oldest = layer.firstElementChild;
      const oldestCleanup = floatCleanupMap.get(oldest);
      if (oldestCleanup) {
        oldestCleanup();
      } else {
        layer.removeChild(oldest);
      }
    }

    const rawTone = String(item.tone || 'amber').toLowerCase().replace(/[^a-z]/g, '') || 'amber';
    const safeTone = escapeHTML(rawTone) || 'amber';

    const el = document.createElement('div');
    el.className = `float-text tone-${safeTone}`;
    el.textContent = item.text;

    const entry = {
      el,
      projX: proj.x,
      projY: proj.y,
      measuredW: 48,
      removed: false,
      fallbackTimerId: null,
      cleanup: null
    };

    const cleanup = () => {
      if (entry.removed) return;
      entry.removed = true;
      if (entry.fallbackTimerId !== null) {
        window.clearTimeout(entry.fallbackTimerId);
        entry.fallbackTimerId = null;
      }
      floatCleanupMap.delete(el);
      if (el.parentNode) el.parentNode.removeChild(el);
    };

    entry.cleanup = cleanup;
    floatCleanupMap.set(el, cleanup);
    layer.appendChild(el);
    pendingFloatBatch.push(entry);
  }

  // --- Pass 2: 一括 offsetWidth 計測（同期リフローを 1 回へ集約） ---
  for (let i = 0; i < pendingFloatBatch.length; i++) {
    const entry = pendingFloatBatch[i];
    if (entry.removed) continue;
    entry.measuredW = Math.max(24, entry.el.offsetWidth || 48);
  }

  // --- Pass 3: 一括座標適用（画面内クランプ＋4段自動スタッキング）＆ ライフサイクル登録 ---
  for (let i = 0; i < pendingFloatBatch.length; i++) {
    const entry = pendingFloatBatch[i];
    if (entry.removed) continue;

    const halfW = entry.measuredW * FLOAT_MAX_SCALE_GUARD * 0.5;
    const minX = FLOAT_SCREEN_PAD_X + halfW;
    const maxX = vw - FLOAT_SCREEN_PAD_X - halfW;
    const clampedX = minX <= maxX ? clamp(entry.projX, minX, maxX) : vw * 0.5;

    const stackedY = resolveStackedScoreY(clampedX, entry.projY, entry.measuredW, nowMs);
    const clampedY = clamp(stackedY, minY, maxY);

    const rx = Math.round(clampedX);
    const ry = Math.round(clampedY);
    entry.el.style.left = `${rx}px`;
    entry.el.style.top = `${ry}px`;

    recentScoreFloats.push({
      x: rx,
      y: ry,
      w: entry.measuredW,
      createdAt: nowMs
    });

    entry.el.addEventListener('animationend', (e) => {
      if (e.target !== entry.el) return;
      entry.cleanup();
    });
    entry.fallbackTimerId = window.setTimeout(entry.cleanup, 1220);
  }

  pendingFloatBatch.length = 0;
  clearFloatTextQueue();
}

/**
 * 表示中の全フローティングテキストをタイマーごと確実クリア（リトライ・ステージ切替用）
 */
export function clearFloatTexts() {
  clearFloatTextQueue();
  if (floatCleanupMap.size > 0) {
    const cleanups = Array.from(floatCleanupMap.values());
    for (let i = 0; i < cleanups.length; i++) {
      cleanups[i]();
    }
    floatCleanupMap.clear();
  }
  recentScoreFloats.length = 0;
  pendingFloatBatch.length = 0;
  if (uiRefs.floatLayer) {
    uiRefs.floatLayer.innerHTML = '';
  }
}

/* ============================================================================
 * 8. 画面サイズ自動取得・自動調節（updateLayout：第7章 7.2 厳守）
 * ========================================================================== */

/**
 * 画面サイズ・セーフエリア・HUD/操作部実測占有帯・3Dレンダラー・カメラを一括同期（完全機種非依存）
 * - キーボード展開中（INPUT / TEXTAREA フォーカス中）は Canvas 潰れ防止のため即スキップ
 * - #btn-debug は bottomCandidates から意図的に除外し、デバッグボタン有無でカメラ視野が変わらないことを保証
 * @param {{onAfterResize?: (sizeChanged: boolean) => void}} [options]
 * @returns {boolean} 画面サイズが変化した場合 true
 */
export function updateLayout(options = {}) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;

  // キーボード展開中は Canvas を潰さない（第7章 7.2 必須ガード）
  const activeTag = document.activeElement ? document.activeElement.tagName : '';
  if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return false;

  const vv = window.visualViewport;
  const vw = Math.max(1, Math.floor(vv ? vv.width : window.innerWidth));
  const vh = Math.max(1, Math.floor(vv ? vv.height : window.innerHeight));
  const offsetTop = Math.round(vv ? vv.offsetTop : 0);
  const offsetLeft = Math.round(vv ? vv.offsetLeft : 0);
  const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);

  const sizeChanged = Math.abs(vw - viewportState.w) > 1 || Math.abs(vh - viewportState.h) > 1;

  if (uiRefs.appRoot) {
    uiRefs.appRoot.style.width = `${vw}px`;
    uiRefs.appRoot.style.height = `${vh}px`;
    uiRefs.appRoot.style.top = `${offsetTop}px`;
    uiRefs.appRoot.style.left = `${offsetLeft}px`;
  }

  // --safe-top / --safe-bottom の環境分岐（GRAVITY WebView 52px vs 通常ブラウザ 8px）
  const rootEl = document.documentElement;
  const topAddPx = PlatformDetector.isInAppWebView ? 52 : 8;
  const safeBottomMin = vh >= 812 ? 24 : 14;
  rootEl.style.setProperty('--safe-top', `calc(env(safe-area-inset-top, 0px) + ${topAddPx}px)`);
  rootEl.style.setProperty('--safe-bottom', `max(${safeBottomMin}px, env(safe-area-inset-bottom, 0px))`);

  const rootRect = uiRefs.appRoot ? uiRefs.appRoot.getBoundingClientRect() : null;
  const rootTop = rootRect ? rootRect.top : offsetTop;

  const headerRect = uiRefs.headerEl ? uiRefs.headerEl.getBoundingClientRect() : null;
  const deckRect = uiRefs.controlsDeckEl ? uiRefs.controlsDeckEl.getBoundingClientRect() : null;

  // 上部占有帯（topOccPx）：HUD バー下端の実測位置
  let measuredTopOcc = 0;
  if (headerRect && headerRect.height > 0) {
    measuredTopOcc = Math.round(headerRect.bottom - rootTop);
  }
  const topFallbackPx = Math.round(clamp(topAddPx + 30, vh * 0.06, vh * 0.22));
  let topOccPx;
  if (measuredTopOcc > 0 && measuredTopOcc < vh * 0.45) {
    topOccPx = measuredTopOcc;
    lastValidTopOccPx = topOccPx;
  } else if (lastValidTopOccPx > 0 && lastValidTopOccPx < vh * 0.45) {
    topOccPx = lastValidTopOccPx;
  } else {
    topOccPx = topFallbackPx;
  }

  // 下部占有帯（botOccPx）：#btn-debug を除外した下部操作部の最上端を実測
  const bottomCandidates = [
    uiRefs.controlsDeckEl,
    uiRefs.jogZone,
    uiRefs.jogBase,
    uiRefs.rightControls,
    uiRefs.btnBomb,
    uiRefs.btnRemote,
    uiRefs.utilityDock
  ];
  let minBottomElTop = Infinity;
  for (let i = 0; i < bottomCandidates.length; i++) {
    const el = bottomCandidates[i];
    if (!el) continue;
    const rect = el.getBoundingClientRect();
    if (rect.height > 0 && rect.width > 0) {
      const relTop = rect.top - rootTop;
      if (relTop > vh * 0.45 && relTop < minBottomElTop) {
        minBottomElTop = relTop;
      }
    }
  }
  const measuredBotOcc = Number.isFinite(minBottomElTop) ? Math.round(vh - minBottomElTop) : 0;
  const botFallbackPx = Math.round(clamp(136 + safeBottomMin, vh * 0.14, vh * 0.25));
  let botOccPx;
  if (measuredBotOcc > 0 && measuredBotOcc < vh * 0.45) {
    botOccPx = measuredBotOcc;
    lastValidBotOccPx = botOccPx;
  } else if (lastValidBotOccPx > 0 && lastValidBotOccPx < vh * 0.45) {
    botOccPx = lastValidBotOccPx;
  } else {
    botOccPx = botFallbackPx;
  }

  viewportState.w = vw;
  viewportState.h = vh;
  viewportState.dpr = dpr;
  viewportState.topOccPx = topOccPx;
  viewportState.botOccPx = botOccPx;
  viewportState.safeTopPx = headerRect && headerRect.height > 0
    ? Math.max(0, Math.round(headerRect.top - rootTop))
    : topAddPx;
  viewportState.topHudH = headerRect && headerRect.height > 0 ? Math.round(headerRect.height) : 30;
  viewportState.bottomDeckH = deckRect && deckRect.height > 0 ? Math.round(deckRect.height) : 136;
  viewportState.safeBottomPx = safeBottomMin;

  // Three.js カメラ ＆ レンダラー同期（参照・サイズ・DPR 変化時のみ）
  if (world3D.renderer && world3D.camera) {
    const needRendererSync =
      rendererLayoutCache.renderer !== world3D.renderer ||
      rendererLayoutCache.camera !== world3D.camera ||
      rendererLayoutCache.w !== vw ||
      rendererLayoutCache.h !== vh ||
      rendererLayoutCache.dpr !== dpr;

    if (needRendererSync) {
      rendererLayoutCache.renderer = world3D.renderer;
      rendererLayoutCache.camera = world3D.camera;
      rendererLayoutCache.w = vw;
      rendererLayoutCache.h = vh;
      rendererLayoutCache.dpr = dpr;
      world3D.camera.aspect = vw / Math.max(1, vh);
      world3D.camera.updateProjectionMatrix();
      world3D.renderer.setPixelRatio(dpr);
      world3D.renderer.setSize(vw, vh, false);
    }
  }

  if (isModalOpen) {
    scheduleModalCentering();
  }

  if (typeof options.onAfterResize === 'function') {
    options.onAfterResize(sizeChanged);
  }

  return sizeChanged;
}