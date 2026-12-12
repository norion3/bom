/**
 * debug_tools.js
 * @version v1.2 (Design Gallery Launcher, Lazy Dynamic Import, Panel Hide/Restore & Frame Render Bridge - Phase S9)
 * @changes
 *   - デバッグパネル最上部へ「デザイン図鑑（敵・アイテム・扉確認）」起動ボタン（#btn-debug-gallery）を追加し、タップ時に完全絶対 URL（${ASSET_BASE_URL}debug_gallery.js?v=${MODULE_VERSION}）で debug_gallery.js を遅延ロード＆起動する機能を追加
 *   - 図鑑展開中は一時停止状態（panelOpen = true）を維持したまま #debug-panel を一時非表示にして上半分3Dプレビューの暗幕遮蔽を防止し、図鑑閉鎖時に #debug-panel 復帰および本編1フレーム即時復元（onRenderMainScene）を実行
 *   - main.js の一時停止ループから図鑑3Dプレビューを 60fps 駆動するための renderGalleryFrame(visDt) ブリッジを export 追加し、closeDebugTools() 時に図鑑も確実に連動クローズするよう整合
 *   - 上記デザイン図鑑結線およびヘッダー来歴以外のデバッグCSS・DOM・全6セクションUI同期・8イベント安全タップ・一時停止/再開制御は v1.1 のまま 100% 維持
 *
 * @history
 *   - v1.1 (Phase U9): 不要となった RadarHUD（./hud.js?v=1）のインポートおよび3箇所の RadarHUD.markDirty() 呼び出しを撤去
 *   - v1.0 (Refactor Phase R1): style.js / dom_ui.js / main.js に分散していたフル機能デバッグ一式（#bomber-debug-styles・自前SVG・#btn-debug/#debug-panel・全6セクションUI＆アクション・ENABLE_DEBUG_TOOLS 動的ロード対応）を独立モジュールへ抽出
 *
 * Tier 4 デバッグ専用モジュール（本番公開時 ENABLE_DEBUG_TOOLS = false で未ロード・3層完全遮断）
 */

import {
  ASSET_BASE_URL,
  MODULE_VERSION,
  ENABLE_DEBUG_TOOLS,
  TOTAL_STAGES,
  FIRE_MIN,
  FIRE_MAX,
  BOMB_MIN,
  BOMB_MAX,
  PLAYER_MAX_LIVES,
  ITEM_TYPES,
  clamp,
  safeFinite
} from './constants.js?v=1';

import {
  gameState,
  player,
  debugConfig,
  applyDebugLoadout
} from './world_state.js?v=1';

import { sound } from './audio.js?v=1';
import { resetPhysicsAccumulator } from './physics.js?v=1';
import {
  debugSpawnPontanWave,
  debugClearAllEnemies,
  debugDropItemAtPlayer
} from './entity.js?v=1';

import { Menu } from './menu.js?v=1';
import * as DomUI from './dom_ui.js?v=1';
import { resetInputState } from './input.js?v=1';

/* ============================================================================
 * 1. 定数・デバッグ専用スタイル定義（backdrop-filter 完全不使用）
 * ========================================================================== */

/** 注入するデバッグ専用 <style> 要素の一意ID */
export const DEBUG_STYLE_ELEMENT_ID = 'bomber-debug-styles';

/** デバッグ UI 専用カスタム SVG（歯車 / 閉じる×・絵文字完全不使用） */
const SVG_DEBUG_GEAR =
  '<svg class="debug-gear-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="3.2"/>' +
    '<path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>' +
  '</svg>';

const SVG_DEBUG_CLOSE =
  '<svg class="debug-close-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<line x1="6" y1="6" x2="18" y2="18"/>' +
    '<line x1="18" y1="6" x2="6" y2="18"/>' +
  '</svg>';

/**
 * フル機能デバッグ UI 専用 CSS（style.js v2.1 セクション13 から完全抽出）
 * ※ SE 画面でも快適スクロールできる max-height: 78vh / touch-action: pan-y
 */
const DEBUG_CSS = `
#btn-debug {
  position: absolute;
  left: 50%;
  bottom: calc(var(--safe-bottom) + 46px);
  transform: translateX(-50%);
  z-index: 60;
  width: 54px;
  height: 26px;
  border-radius: 13px;
  background-color: rgba(15, 23, 42, 0.84);
  border: 1px solid rgba(251, 191, 36, 0.48);
  color: #fcd34d;
  font-size: 10px;
  font-weight: 900;
  letter-spacing: 0.05em;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  cursor: pointer;
  pointer-events: auto;
  touch-action: none;
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.42);
  transition: transform 0.08s ease, background-color 0.14s ease, border-color 0.14s ease;
}

#btn-debug::after {
  content: "";
  position: absolute;
  top: -4px;
  right: -1px;
  bottom: 0;
  left: -1px;
  border-radius: 16px;
}

#btn-debug.pressed {
  transform: translateX(-50%) scale(0.92);
  background-color: rgba(30, 41, 59, 0.96);
}

#btn-debug.is-active {
  background-color: rgba(120, 53, 15, 0.92);
  border-color: rgba(253, 224, 71, 0.88);
  color: #fef08a;
}

.debug-gear-svg {
  width: 12px;
  height: 12px;
  display: block;
  pointer-events: none;
  flex-shrink: 0;
}

#debug-panel {
  position: absolute;
  inset: 0;
  z-index: 180;
  background-color: rgba(2, 6, 23, 0.74);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: calc(var(--safe-top) + 10px) 14px calc(var(--safe-bottom) + 10px);
  touch-action: none;
  overscroll-behavior: none;
}

#debug-panel.is-hidden {
  display: none;
}

.debug-card {
  width: 100%;
  max-width: 344px;
  max-height: 78vh;
  background-color: rgba(15, 23, 42, 0.96);
  border: 1.5px solid rgba(251, 191, 36, 0.48);
  border-radius: 20px;
  padding: 12px 12px 14px;
  box-shadow: 0 18px 42px rgba(0, 0, 0, 0.72);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  touch-action: none;
}

.debug-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
  padding-bottom: 8px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.10);
  flex-shrink: 0;
}

.debug-title-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  color: #fcd34d;
  font-size: 12px;
  font-weight: 900;
  letter-spacing: 0.06em;
}

.debug-title-wrap .debug-gear-svg {
  width: 15px;
  height: 15px;
}

#btn-debug-close {
  position: relative;
  width: 28px;
  height: 28px;
  border-radius: 9999px;
  background-color: rgba(30, 41, 59, 0.90);
  border: 1px solid rgba(148, 163, 184, 0.34);
  color: #cbd5e1;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  touch-action: none;
}

#btn-debug-close::after {
  content: "";
  position: absolute;
  inset: -6px;
  border-radius: 9999px;
}

.debug-close-svg {
  width: 14px;
  height: 14px;
  display: block;
  pointer-events: none;
}

.debug-body {
  flex: 1;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  touch-action: pan-y;
  overscroll-behavior: contain;
  padding-right: 2px;
}

.debug-section {
  margin-bottom: 11px;
  padding-bottom: 9px;
  border-bottom: 1px dashed rgba(255, 255, 255, 0.10);
}

.debug-section:last-child {
  margin-bottom: 0;
  padding-bottom: 0;
  border-bottom: none;
}

.debug-section-label {
  font-size: 10px;
  font-weight: 900;
  letter-spacing: 0.08em;
  color: #94a3b8;
  margin-bottom: 6px;
  text-align: left;
}

.debug-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  margin-bottom: 6px;
}

.debug-row:last-child {
  margin-bottom: 0;
}

.debug-stepper-val {
  min-width: 56px;
  text-align: center;
  font-size: 13px;
  font-weight: 900;
  color: #fde047;
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum";
}

.debug-grid-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}

.debug-grid-3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 5px;
}

.debug-grid-4 {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 5px;
}

.debug-opt-btn {
  padding: 7px 5px;
  border-radius: 10px;
  background-color: rgba(30, 41, 59, 0.86);
  border: 1.5px solid rgba(148, 163, 184, 0.26);
  color: #e2e8f0;
  font-size: 11px;
  font-weight: 800;
  text-align: center;
  cursor: pointer;
  touch-action: none;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum";
  transition: transform 0.07s ease, border-color 0.12s ease, background-color 0.12s ease;
}

.debug-opt-btn.pressed {
  transform: scale(0.94);
}

.debug-opt-btn.is-selected {
  background-color: rgba(217, 119, 6, 0.36);
  border-color: #fbbf24;
  color: #fef08a;
  box-shadow: 0 0 10px rgba(251, 191, 36, 0.26);
}

.debug-opt-btn.is-god-on {
  background-color: rgba(2, 132, 199, 0.36);
  border-color: #38bdf8;
  color: #e0f2fe;
}

.debug-opt-btn.is-danger {
  background-color: rgba(190, 18, 60, 0.30);
  border-color: rgba(251, 113, 133, 0.55);
  color: #fecdd3;
}

.debug-opt-btn.is-emerald {
  background-color: rgba(5, 150, 105, 0.30);
  border-color: rgba(52, 211, 153, 0.55);
  color: #a7f3d0;
}

.debug-opt-btn.is-gallery-launch {
  padding: 9px 10px;
  background: linear-gradient(90deg, rgba(14, 165, 233, 0.34) 0%, rgba(217, 119, 6, 0.36) 100%);
  border-color: rgba(251, 191, 36, 0.72);
  color: #fef08a;
  font-size: 11.5px;
  font-weight: 900;
  letter-spacing: 0.03em;
}

.debug-footer {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid rgba(255, 255, 255, 0.10);
  flex-shrink: 0;
}

.debug-apply-btn {
  padding: 10px 8px;
  border-radius: 12px;
  font-size: 12px;
  font-weight: 900;
  text-align: center;
  cursor: pointer;
  touch-action: none;
  color: #ffffff;
  border: 1.5px solid rgba(255, 255, 255, 0.28);
}

.debug-apply-btn.is-live {
  background: linear-gradient(90deg, #0ea5e9 0%, #0284c7 100%);
}

.debug-apply-btn.is-start {
  background: linear-gradient(90deg, #fbbf24 0%, #f97316 100%);
}

.debug-apply-btn.pressed {
  transform: scale(0.96);
}
`;

/* ============================================================================
 * 2. 内部ステート・DOM 参照キャッシュ・main.js コールバックブリッジ
 * ========================================================================== */

let isDebugInitialized = false;
let panelOpen = false;

/** 遅延ロードされた debug_gallery.js モジュール参照（図鑑初回起動時のみ読込） */
let galleryApi = null;
let galleryLoadPromise = null;

/** デバッグ UI DOM 参照キャッシュ */
const refs = {
  btnDebug: null,
  debugPanel: null,
  btnDebugClose: null,
  btnDebugGallery: null,
  btnDebugGod: null,
  debugStageVal: null,
  debugStageStepBtns: [],
  debugQuickStageBtns: [],
  debugBonusBtns: [],
  debugFireVal: null,
  btnDebugFireDec: null,
  btnDebugFireInc: null,
  debugBombVal: null,
  btnDebugBombDec: null,
  btnDebugBombInc: null,
  debugToggleBtns: [],
  btnDebugPresetMax: null,
  btnDebugPresetInit: null,
  btnDebugPontan: null,
  btnDebugClearEnemies: null,
  btnDebugLivesMax: null,
  btnDebugDropItem: null,
  debugDropTypeBtns: [],
  btnDebugApplyLive: null,
  btnDebugApplyStart: null
};

/** デバッグパネル編集用ドラフト状態 */
const debugDraft = {
  godMode: false,
  stageNum: 1,
  isBonus: false,
  bonusAfter: 5,
  fireRange: FIRE_MIN,
  maxBombs: BOMB_MIN,
  hasSpeedUp: false,
  hasRemote: false,
  hasWallPass: false,
  hasBombPass: false,
  hasFireMan: false,
  hasPerfect: false,
  dropItemType: ITEM_TYPES.FIRE
};

/** main.js から注入される連携コールバック */
const hostCtx = {
  isModelReady: null,
  onResumeAfterClose: null,
  onEnsurePlayingFromTitle: null,
  onLaunchDebugStage: null,
  onSyncBgm: null,
  onRenderMainScene: null
};

/* ============================================================================
 * 3. スタイル注入 ＆ DOM 自律マウント
 * ========================================================================== */

/**
 * デバッグ専用スタイルシートを <head> へ注入（多重注入防止）
 * @returns {boolean}
 */
function injectDebugStyles() {
  if (!ENABLE_DEBUG_TOOLS) return false;
  if (typeof document === 'undefined' || !document.head) return false;
  if (document.getElementById(DEBUG_STYLE_ELEMENT_ID)) return false;

  const styleEl = document.createElement('style');
  styleEl.id = DEBUG_STYLE_ELEMENT_ID;
  styleEl.textContent = DEBUG_CSS;
  document.head.appendChild(styleEl);
  return true;
}

/**
 * フル機能デバッグパネルの HTML マークアップを構築（図鑑起動＋全6セクション完備・絵文字0）
 * @returns {string}
 */
function buildDebugMarkup() {
  const quickStages = [
    { num: 1,  label: 'ST 01' },
    { num: 4,  label: 'ST 04(靴)' },
    { num: 10, label: 'ST 10(壁)' },
    { num: 26, label: 'ST 26(無)' },
    { num: 30, label: 'ST 30(耐)' },
    { num: 50, label: 'ST 50(終)' }
  ];
  const bonusList = [
    { after: 5,  label: 'B05' },
    { after: 10, label: 'B10' },
    { after: 15, label: 'B15' },
    { after: 20, label: 'B20' },
    { after: 25, label: 'B25' },
    { after: 30, label: 'B30' },
    { after: 35, label: 'B35' },
    { after: 39, label: 'B39' }
  ];
  const specialToggles = [
    { key: 'speed',    label: '靴(速度)' },
    { key: 'remote',   label: 'リモコン' },
    { key: 'wallpass', label: '壁通過' },
    { key: 'bombpass', label: '爆弾通過' },
    { key: 'fireman',  label: '耐火' },
    { key: 'perfect',  label: '無敵30s' }
  ];
  const dropItems = [
    { type: ITEM_TYPES.FIRE,     label: '火' },
    { type: ITEM_TYPES.BOMB,     label: '爆' },
    { type: ITEM_TYPES.SPEED,    label: '靴' },
    { type: ITEM_TYPES.REMOTE,   label: 'リ' },
    { type: ITEM_TYPES.WALLPASS, label: '壁' },
    { type: ITEM_TYPES.BOMBPASS, label: '通' },
    { type: ITEM_TYPES.FIREMAN,  label: '耐' },
    { type: ITEM_TYPES.PERFECT,  label: '無' }
  ];

  const quickHtml = quickStages
    .map((q) => `<div class="debug-opt-btn" data-debug-quick-stage="${q.num}" role="button" tabindex="0">${q.label}</div>`)
    .join('');

  const bonusHtml = bonusList
    .map((b) => `<div class="debug-opt-btn" data-debug-bonus="${b.after}" role="button" tabindex="0">${b.label}</div>`)
    .join('');

  const toggleHtml = specialToggles
    .map((t) => `<div class="debug-opt-btn" data-debug-toggle="${t.key}" role="button" tabindex="0">${t.label}</div>`)
    .join('');

  const dropHtml = dropItems
    .map((d, idx) => `<div class="debug-opt-btn${idx === 0 ? ' is-selected' : ''}" data-debug-drop-type="${d.type}" role="button" tabindex="0">${d.label}</div>`)
    .join('');

  return (
    '<div id="btn-debug" role="button" tabindex="0" aria-label="デバッグメニュー" aria-expanded="false">' +
      SVG_DEBUG_GEAR +
      '<span>DBG</span>' +
    '</div>' +
    '<div id="debug-panel" class="is-hidden" role="dialog" aria-modal="true" aria-label="デバッグ設定パネル">' +
      '<div class="debug-card">' +
        '<div class="debug-header">' +
          '<div class="debug-title-wrap">' +
            SVG_DEBUG_GEAR +
            '<span>DEBUG TOOLS (NON-RANKED)</span>' +
          '</div>' +
          '<div id="btn-debug-close" role="button" tabindex="0" aria-label="閉じる">' +
            SVG_DEBUG_CLOSE +
          '</div>' +
        '</div>' +
        '<div class="debug-body">' +
          '<div class="debug-section">' +
            '<div class="debug-section-label">0. DESIGN GALLERY（別画面デザイン確認）</div>' +
            '<div id="btn-debug-gallery" class="debug-opt-btn is-gallery-launch" role="button" tabindex="0">デザイン図鑑（敵・アイテム・扉確認）</div>' +
          '</div>' +
          '<div class="debug-section">' +
            '<div class="debug-section-label">1. GOD MODE（無敵検証）</div>' +
            '<div id="btn-debug-god" class="debug-opt-btn" role="button" tabindex="0">GOD MODE: OFF</div>' +
          '</div>' +
          '<div class="debug-section">' +
            '<div class="debug-section-label">2. ステージ (1-50) ＆ ボーナス面</div>' +
            '<div class="debug-row">' +
              '<div class="debug-opt-btn" data-debug-stage-step="-10" role="button" tabindex="0">-10</div>' +
              '<div class="debug-opt-btn" data-debug-stage-step="-1" role="button" tabindex="0">-1</div>' +
              '<span id="debug-stage-val" class="debug-stepper-val">ST 01</span>' +
              '<div class="debug-opt-btn" data-debug-stage-step="1" role="button" tabindex="0">+1</div>' +
              '<div class="debug-opt-btn" data-debug-stage-step="10" role="button" tabindex="0">+10</div>' +
            '</div>' +
            `<div class="debug-grid-3" style="margin-bottom:6px;">${quickHtml}</div>` +
            `<div class="debug-grid-4">${bonusHtml}</div>` +
          '</div>' +
          '<div class="debug-section">' +
            '<div class="debug-section-label">3. アイテム自由選択</div>' +
            '<div class="debug-row">' +
              '<span style="font-size:11px;font-weight:800;color:#cbd5e1;min-width:56px;text-align:left;">火力 (1-5)</span>' +
              '<div id="btn-debug-fire-dec" class="debug-opt-btn" style="flex:1;" role="button" tabindex="0">-</div>' +
              '<span id="debug-fire-val" class="debug-stepper-val">1</span>' +
              '<div id="btn-debug-fire-inc" class="debug-opt-btn" style="flex:1;" role="button" tabindex="0">+</div>' +
            '</div>' +
            '<div class="debug-row">' +
              '<span style="font-size:11px;font-weight:800;color:#cbd5e1;min-width:56px;text-align:left;">爆弾 (1-10)</span>' +
              '<div id="btn-debug-bomb-dec" class="debug-opt-btn" style="flex:1;" role="button" tabindex="0">-</div>' +
              '<span id="debug-bomb-val" class="debug-stepper-val">1</span>' +
              '<div id="btn-debug-bomb-inc" class="debug-opt-btn" style="flex:1;" role="button" tabindex="0">+</div>' +
            '</div>' +
            `<div class="debug-grid-3">${toggleHtml}</div>` +
          '</div>' +
          '<div class="debug-section">' +
            '<div class="debug-section-label">4. ワンタップ装備プリセット</div>' +
            '<div class="debug-grid-2">' +
              '<div id="btn-debug-preset-max" class="debug-opt-btn is-selected" role="button" tabindex="0">MAX全装備</div>' +
              '<div id="btn-debug-preset-init" class="debug-opt-btn" role="button" tabindex="0">初期状態</div>' +
            '</div>' +
          '</div>' +
          '<div class="debug-section">' +
            '<div class="debug-section-label">5. リアルタイム特殊検証</div>' +
            '<div class="debug-grid-2" style="margin-bottom:6px;">' +
              '<div id="btn-debug-pontan" class="debug-opt-btn is-danger" role="button" tabindex="0">ポンタン10体召喚</div>' +
              '<div id="btn-debug-clear-enemies" class="debug-opt-btn is-emerald" role="button" tabindex="0">敵全滅＆扉開錠</div>' +
            '</div>' +
            '<div class="debug-grid-2" style="margin-bottom:6px;">' +
              '<div id="btn-debug-lives-max" class="debug-opt-btn" role="button" tabindex="0">残機MAX (9)</div>' +
              '<div id="btn-debug-drop-item" class="debug-opt-btn is-god-on" role="button" tabindex="0">足元アイテム出現</div>' +
            '</div>' +
            `<div class="debug-grid-4">${dropHtml}</div>` +
          '</div>' +
        '</div>' +
        '<div class="debug-footer">' +
          '<div id="btn-debug-apply-live" class="debug-apply-btn is-live" role="button" tabindex="0">現在盤面へ即時反映</div>' +
          '<div id="btn-debug-apply-start" class="debug-apply-btn is-start" role="button" tabindex="0">選択ステージで開始</div>' +
        '</div>' +
      '</div>' +
    '</div>'
  );
}

/**
 * #btn-debug および #debug-panel を #app-root へマウントし参照をキャッシュ
 * @param {HTMLElement|null} appRoot
 * @returns {boolean}
 */
function mountDebugDOM(appRoot) {
  if (!ENABLE_DEBUG_TOOLS || !appRoot) return false;

  // 多重生成防止：既存ノードが残っていれば先行除去
  const oldBtn = document.getElementById('btn-debug');
  if (oldBtn && oldBtn.parentNode) oldBtn.parentNode.removeChild(oldBtn);
  const oldPanel = document.getElementById('debug-panel');
  if (oldPanel && oldPanel.parentNode) oldPanel.parentNode.removeChild(oldPanel);

  const tpl = document.createElement('template');
  tpl.innerHTML = buildDebugMarkup();
  appRoot.appendChild(tpl.content);

  refs.btnDebug = appRoot.querySelector('#btn-debug');
  refs.debugPanel = appRoot.querySelector('#debug-panel');
  refs.btnDebugClose = appRoot.querySelector('#btn-debug-close');
  refs.btnDebugGallery = appRoot.querySelector('#btn-debug-gallery');
  refs.btnDebugGod = appRoot.querySelector('#btn-debug-god');
  refs.debugStageVal = appRoot.querySelector('#debug-stage-val');
  refs.debugStageStepBtns = Array.from(appRoot.querySelectorAll('[data-debug-stage-step]'));
  refs.debugQuickStageBtns = Array.from(appRoot.querySelectorAll('[data-debug-quick-stage]'));
  refs.debugBonusBtns = Array.from(appRoot.querySelectorAll('[data-debug-bonus]'));
  refs.debugFireVal = appRoot.querySelector('#debug-fire-val');
  refs.btnDebugFireDec = appRoot.querySelector('#btn-debug-fire-dec');
  refs.btnDebugFireInc = appRoot.querySelector('#btn-debug-fire-inc');
  refs.debugBombVal = appRoot.querySelector('#debug-bomb-val');
  refs.btnDebugBombDec = appRoot.querySelector('#btn-debug-bomb-dec');
  refs.btnDebugBombInc = appRoot.querySelector('#btn-debug-bomb-inc');
  refs.debugToggleBtns = Array.from(appRoot.querySelectorAll('[data-debug-toggle]'));
  refs.btnDebugPresetMax = appRoot.querySelector('#btn-debug-preset-max');
  refs.btnDebugPresetInit = appRoot.querySelector('#btn-debug-preset-init');
  refs.btnDebugPontan = appRoot.querySelector('#btn-debug-pontan');
  refs.btnDebugClearEnemies = appRoot.querySelector('#btn-debug-clear-enemies');
  refs.btnDebugLivesMax = appRoot.querySelector('#btn-debug-lives-max');
  refs.btnDebugDropItem = appRoot.querySelector('#btn-debug-drop-item');
  refs.debugDropTypeBtns = Array.from(appRoot.querySelectorAll('[data-debug-drop-type]'));
  refs.btnDebugApplyLive = appRoot.querySelector('#btn-debug-apply-live');
  refs.btnDebugApplyStart = appRoot.querySelector('#btn-debug-apply-start');

  // dom_ui.js 側の updateHUD() マルチ時自動非表示と連動するため uiRefs.btnDebug へ参照を登録
  if (DomUI.uiRefs) {
    DomUI.uiRefs.btnDebug = refs.btnDebug;
  }

  // .debug-body 内のみ縦スクロールを許可し、パネル外背景の iOS ラバーバンドを完全遮断
  if (refs.debugPanel) {
    refs.debugPanel.addEventListener('touchmove', (e) => {
      const target = e.target && typeof e.target.closest === 'function' ? e.target : null;
      if (target && target.closest('.debug-body')) {
        e.stopPropagation();
        return;
      }
      if (e.cancelable) e.preventDefault();
    }, { passive: false });
  }

  // 非同期ロード完了タイミング競合防護：現在のゲームモードに合わせて即座に初期表示を同期
  syncDebugToolsVisibility();
  return true;
}

/* ============================================================================
 * 4. デザイン図鑑遅延ロード・状態ブリッジ・UI同期・開閉・一時停止制御
 * ========================================================================== */

/**
 * debug_gallery.js を完全絶対URLで遅延ロードしてキャッシュ取得（本番公開時は未到達）
 * @returns {Promise<object|null>}
 */
function ensureDebugGalleryLoaded() {
  if (!ENABLE_DEBUG_TOOLS) return Promise.resolve(null);
  if (galleryApi) return Promise.resolve(galleryApi);
  if (galleryLoadPromise) return galleryLoadPromise;

  const galleryUrl = `${ASSET_BASE_URL}debug_gallery.js?v=${MODULE_VERSION}`;
  galleryLoadPromise = import(galleryUrl)
    .then((mod) => {
      if (mod && typeof mod.openDebugGallery === 'function') {
        galleryApi = mod;
        return galleryApi;
      }
      return null;
    })
    .catch((err) => {
      console.warn('[DebugTools] Failed to load debug_gallery.js:', err);
      return null;
    })
    .finally(() => {
      galleryLoadPromise = null;
    });

  return galleryLoadPromise;
}

/**
 * デバッグパネルからデザイン図鑑別画面を起動する
 * - 一時停止状態（panelOpen=true）を維持したまま #debug-panel を一時非表示にして上半分3Dプレビューを鮮明表示
 */
function launchDebugGallery() {
  if (!ENABLE_DEBUG_TOOLS || gameState.mode !== 'solo') return;
  if (hostCtx.isModelReady && !hostCtx.isModelReady()) return;

  ensureDebugGalleryLoaded().then((mod) => {
    if (!mod || !panelOpen) return;

    if (refs.debugPanel) {
      refs.debugPanel.classList.add('is-hidden');
    }

    mod.openDebugGallery({
      onDropItem: (itemType) => {
        if (!ENABLE_DEBUG_TOOLS || gameState.mode !== 'solo') return;
        applyDebugLoadout(debugDraft);
        closeDebugTools(true);
        if (gameState.phase === 'title' && typeof hostCtx.onEnsurePlayingFromTitle === 'function') {
          hostCtx.onEnsurePlayingFromTitle();
        }
        debugDropItemAtPlayer(itemType);
      },
      onAfterClose: () => {
        if (typeof hostCtx.onRenderMainScene === 'function') {
          hostCtx.onRenderMainScene();
        }
        if (panelOpen && refs.debugPanel) {
          refs.debugPanel.classList.remove('is-hidden');
        }
      }
    });
  });
}

/**
 * main.js のデバッグ一時停止ブロックから呼び出す図鑑フレーム描画ブリッジ
 * @param {number} visDt 秒
 * @returns {boolean} 図鑑が展開中で描画を実行した場合 true
 */
export function renderGalleryFrame(visDt) {
  if (!ENABLE_DEBUG_TOOLS || !galleryApi) return false;
  if (typeof galleryApi.isDebugGalleryOpen === 'function' && galleryApi.isDebugGalleryOpen()) {
    if (typeof galleryApi.renderDebugGalleryFrame === 'function') {
      galleryApi.renderDebugGalleryFrame(visDt);
    }
    return true;
  }
  return false;
}

/**
 * dom_ui.js 側の軽量ブリッジ（input.js / main.js 共通参照）へ展開状態を同期通知
 * @param {boolean} isOpen
 */
function notifyOpenStateBridge(isOpen) {
  panelOpen = Boolean(isOpen);
  if (typeof DomUI.setDebugPanelOpenState === 'function') {
    DomUI.setDebugPanelOpenState(panelOpen);
  }
}

/**
 * デバッグパネルが開いているか返す
 * @returns {boolean}
 */
export function isDebugToolsOpen() {
  return ENABLE_DEBUG_TOOLS && panelOpen;
}

/**
 * 現在のゲームモードに応じて #btn-debug の表示（ソロ: flex / マルチ: none）を同期
 */
export function syncDebugToolsVisibility() {
  if (!ENABLE_DEBUG_TOOLS || !refs.btnDebug) return;
  const shouldHide = gameState.mode === 'multi';
  refs.btnDebug.style.display = shouldHide ? 'none' : 'flex';
}

/**
 * 現在のプレイ状態から debugDraft を取り込む
 */
function captureCurrentStateToDebugDraft() {
  debugDraft.godMode = Boolean(debugConfig.godMode);
  debugDraft.stageNum = clamp(Math.floor(safeFinite(gameState.stageNum, 1)), 1, TOTAL_STAGES);
  debugDraft.isBonus = Boolean(gameState.isBonusStage);
  debugDraft.bonusAfter = gameState.isBonusStage
    ? debugDraft.stageNum
    : Math.floor(safeFinite(debugConfig.selectedBonusAfter, 5));
  debugDraft.fireRange = clamp(Math.floor(safeFinite(player.fireRange, FIRE_MIN)), FIRE_MIN, FIRE_MAX);
  debugDraft.maxBombs = clamp(Math.floor(safeFinite(player.maxBombs, BOMB_MIN)), BOMB_MIN, BOMB_MAX);
  debugDraft.hasSpeedUp = Boolean(player.hasSpeedUp);
  debugDraft.hasRemote = Boolean(player.hasRemote);
  debugDraft.hasWallPass = Boolean(player.hasWallPass);
  debugDraft.hasBombPass = Boolean(player.hasBombPass);
  debugDraft.hasFireMan = Boolean(player.hasFireMan);
  debugDraft.hasPerfect = player.perfectTimer > 0;
  debugDraft.dropItemType = debugConfig.selectedDropItem || ITEM_TYPES.FIRE;
}

/**
 * デバッグパネル内の全コントロール表示を現在の debugDraft へ同期
 * @param {object} [draft=debugDraft]
 */
export function syncDebugToolsUI(draft = debugDraft) {
  if (!ENABLE_DEBUG_TOOLS || !draft) return;

  const godOn = Boolean(draft.godMode);
  if (refs.btnDebugGod) {
    refs.btnDebugGod.textContent = godOn ? 'GOD MODE: ON (無敵中)' : 'GOD MODE: OFF';
    refs.btnDebugGod.classList.toggle('is-god-on', godOn);
  }

  const isBonus = Boolean(draft.isBonus);
  const safeStage = clamp(Math.floor(safeFinite(draft.stageNum, 1)), 1, TOTAL_STAGES);
  const safeBonusAfter = Math.floor(safeFinite(draft.bonusAfter, 5));

  if (refs.debugStageVal) {
    refs.debugStageVal.textContent = isBonus
      ? `B${String(safeBonusAfter).padStart(2, '0')}`
      : `ST ${String(safeStage).padStart(2, '0')}`;
  }

  for (let i = 0; i < refs.debugQuickStageBtns.length; i++) {
    const btn = refs.debugQuickStageBtns[i];
    const num = parseInt(btn.dataset.debugQuickStage || '1', 10);
    btn.classList.toggle('is-selected', !isBonus && num === safeStage);
  }

  for (let i = 0; i < refs.debugBonusBtns.length; i++) {
    const btn = refs.debugBonusBtns[i];
    const after = parseInt(btn.dataset.debugBonus || '5', 10);
    btn.classList.toggle('is-selected', isBonus && after === safeBonusAfter);
  }

  if (refs.debugFireVal) {
    refs.debugFireVal.textContent = String(clamp(Math.floor(safeFinite(draft.fireRange, 1)), FIRE_MIN, FIRE_MAX));
  }
  if (refs.debugBombVal) {
    refs.debugBombVal.textContent = String(clamp(Math.floor(safeFinite(draft.maxBombs, 1)), BOMB_MIN, BOMB_MAX));
  }

  const toggleMap = {
    speed: Boolean(draft.hasSpeedUp),
    remote: Boolean(draft.hasRemote),
    wallpass: Boolean(draft.hasWallPass),
    bombpass: Boolean(draft.hasBombPass),
    fireman: Boolean(draft.hasFireMan),
    perfect: Boolean(draft.hasPerfect)
  };
  for (let i = 0; i < refs.debugToggleBtns.length; i++) {
    const btn = refs.debugToggleBtns[i];
    const key = btn.dataset.debugToggle || '';
    btn.classList.toggle('is-selected', Boolean(toggleMap[key]));
  }

  const dropType = draft.dropItemType || ITEM_TYPES.FIRE;
  for (let i = 0; i < refs.debugDropTypeBtns.length; i++) {
    const btn = refs.debugDropTypeBtns[i];
    btn.classList.toggle('is-selected', btn.dataset.debugDropType === dropType);
  }
}

/**
 * デバッグパネルを開く（メニュー閉塞・入力解放・物理/BGM一時停止）
 */
export function openDebugTools() {
  if (!ENABLE_DEBUG_TOOLS || !refs.debugPanel) return;
  if (hostCtx.isModelReady && !hostCtx.isModelReady()) return;
  if (gameState.mode !== 'solo') return;

  Menu.forceClose();
  resetInputState();
  resetPhysicsAccumulator();
  sound.pauseBgm();
  captureCurrentStateToDebugDraft();
  syncDebugToolsUI(debugDraft);

  notifyOpenStateBridge(true);
  refs.debugPanel.classList.remove('is-hidden');
  if (refs.btnDebug) {
    refs.btnDebug.classList.add('is-active');
    refs.btnDebug.setAttribute('aria-expanded', 'true');
  }
}

/**
 * デバッグパネルを閉じる（展開中のデザイン図鑑も連動閉鎖・resumeLoop=true で通常ループ＆BGMを安全再開）
 * @param {boolean} [resumeLoop=false]
 */
export function closeDebugTools(resumeLoop = false) {
  if (!ENABLE_DEBUG_TOOLS) return;

  notifyOpenStateBridge(false);

  if (galleryApi && typeof galleryApi.closeDebugGallery === 'function') {
    galleryApi.closeDebugGallery();
  }

  if (refs.debugPanel) {
    refs.debugPanel.classList.add('is-hidden');
  }
  if (refs.btnDebug) {
    refs.btnDebug.classList.remove('is-active');
    refs.btnDebug.setAttribute('aria-expanded', 'false');
  }

  if (resumeLoop) {
    resetPhysicsAccumulator();
    if (typeof hostCtx.onResumeAfterClose === 'function') {
      hostCtx.onResumeAfterClose();
    } else {
      if (typeof DomUI.updateHUD === 'function') DomUI.updateHUD(true);
      if (typeof hostCtx.onSyncBgm === 'function') hostCtx.onSyncBgm();
    }
  }
}

/**
 * デバッグパネルの開閉トグル
 */
export function toggleDebugTools() {
  if (!ENABLE_DEBUG_TOOLS || gameState.mode !== 'solo') return;
  if (hostCtx.isModelReady && !hostCtx.isModelReady()) return;

  if (panelOpen) {
    closeDebugTools(true);
  } else {
    openDebugTools();
  }
}

/* ============================================================================
 * 5. 全セクション 8イベント安全タップ結線
 * ========================================================================== */

/**
 * デバッグパネル全ボタンへ8イベント安全タップを接続
 */
function bindAllDebugControls() {
  if (!ENABLE_DEBUG_TOOLS || typeof DomUI.bindSafeTap !== 'function') return;
  const tap = DomUI.bindSafeTap;

  tap(refs.btnDebug, toggleDebugTools, { debounceMs: 300 });
  tap(refs.btnDebugClose, () => closeDebugTools(true), { debounceMs: 300 });

  // 0) デザイン図鑑（別画面）起動ボタン
  tap(
    refs.btnDebugGallery,
    () => {
      if (!ENABLE_DEBUG_TOOLS) return;
      sound.playUiTap();
      launchDebugGallery();
    },
    { debounceMs: 280 }
  );

  // 1) GOD MODE トグル
  tap(
    refs.btnDebugGod,
    () => {
      if (!ENABLE_DEBUG_TOOLS) return;
      debugDraft.godMode = !debugDraft.godMode;
      sound.playUiTap();
      syncDebugToolsUI(debugDraft);
    },
    { debounceMs: 120 }
  );

  // 2) ステージステッパー（-10 / -1 / +1 / +10）
  for (let i = 0; i < refs.debugStageStepBtns.length; i++) {
    const btn = refs.debugStageStepBtns[i];
    tap(
      btn,
      () => {
        if (!ENABLE_DEBUG_TOOLS) return;
        const delta = parseInt(btn.dataset.debugStageStep || '0', 10);
        debugDraft.isBonus = false;
        debugDraft.stageNum = clamp(debugDraft.stageNum + delta, 1, TOTAL_STAGES);
        sound.playUiTap();
        syncDebugToolsUI(debugDraft);
      },
      { debounceMs: 100 }
    );
  }

  // クイックステージジャンプ
  for (let i = 0; i < refs.debugQuickStageBtns.length; i++) {
    const btn = refs.debugQuickStageBtns[i];
    tap(
      btn,
      () => {
        if (!ENABLE_DEBUG_TOOLS) return;
        const num = parseInt(btn.dataset.debugQuickStage || '1', 10);
        debugDraft.isBonus = false;
        debugDraft.stageNum = clamp(num, 1, TOTAL_STAGES);
        sound.playUiTap();
        syncDebugToolsUI(debugDraft);
      },
      { debounceMs: 100 }
    );
  }

  // 全8種ボーナス面選択
  for (let i = 0; i < refs.debugBonusBtns.length; i++) {
    const btn = refs.debugBonusBtns[i];
    tap(
      btn,
      () => {
        if (!ENABLE_DEBUG_TOOLS) return;
        const after = parseInt(btn.dataset.debugBonus || '5', 10);
        debugDraft.isBonus = true;
        debugDraft.bonusAfter = after;
        sound.playUiTap();
        syncDebugToolsUI(debugDraft);
      },
      { debounceMs: 100 }
    );
  }

  // 3) 火力・爆弾数ステッパー
  tap(
    refs.btnDebugFireDec,
    () => {
      if (!ENABLE_DEBUG_TOOLS) return;
      debugDraft.fireRange = clamp(debugDraft.fireRange - 1, FIRE_MIN, FIRE_MAX);
      sound.playUiTap();
      syncDebugToolsUI(debugDraft);
    },
    { debounceMs: 100 }
  );
  tap(
    refs.btnDebugFireInc,
    () => {
      if (!ENABLE_DEBUG_TOOLS) return;
      debugDraft.fireRange = clamp(debugDraft.fireRange + 1, FIRE_MIN, FIRE_MAX);
      sound.playUiTap();
      syncDebugToolsUI(debugDraft);
    },
    { debounceMs: 100 }
  );
  tap(
    refs.btnDebugBombDec,
    () => {
      if (!ENABLE_DEBUG_TOOLS) return;
      debugDraft.maxBombs = clamp(debugDraft.maxBombs - 1, BOMB_MIN, BOMB_MAX);
      sound.playUiTap();
      syncDebugToolsUI(debugDraft);
    },
    { debounceMs: 100 }
  );
  tap(
    refs.btnDebugBombInc,
    () => {
      if (!ENABLE_DEBUG_TOOLS) return;
      debugDraft.maxBombs = clamp(debugDraft.maxBombs + 1, BOMB_MIN, BOMB_MAX);
      sound.playUiTap();
      syncDebugToolsUI(debugDraft);
    },
    { debounceMs: 100 }
  );

  // 特殊アイテム6種個別トグル
  for (let i = 0; i < refs.debugToggleBtns.length; i++) {
    const btn = refs.debugToggleBtns[i];
    tap(
      btn,
      () => {
        if (!ENABLE_DEBUG_TOOLS) return;
        const key = btn.dataset.debugToggle || '';
        if (key === 'speed') debugDraft.hasSpeedUp = !debugDraft.hasSpeedUp;
        else if (key === 'remote') debugDraft.hasRemote = !debugDraft.hasRemote;
        else if (key === 'wallpass') debugDraft.hasWallPass = !debugDraft.hasWallPass;
        else if (key === 'bombpass') debugDraft.hasBombPass = !debugDraft.hasBombPass;
        else if (key === 'fireman') debugDraft.hasFireMan = !debugDraft.hasFireMan;
        else if (key === 'perfect') debugDraft.hasPerfect = !debugDraft.hasPerfect;
        sound.playUiTap();
        syncDebugToolsUI(debugDraft);
      },
      { debounceMs: 100 }
    );
  }

  // 4) ワンタッププリセット（MAX全装備 / 初期状態）
  tap(
    refs.btnDebugPresetMax,
    () => {
      if (!ENABLE_DEBUG_TOOLS) return;
      debugDraft.fireRange = FIRE_MAX;
      debugDraft.maxBombs = BOMB_MAX;
      debugDraft.hasSpeedUp = true;
      debugDraft.hasRemote = true;
      debugDraft.hasWallPass = true;
      debugDraft.hasBombPass = true;
      debugDraft.hasFireMan = true;
      debugDraft.hasPerfect = true;
      sound.playUiTap();
      syncDebugToolsUI(debugDraft);
    },
    { debounceMs: 120 }
  );

  tap(
    refs.btnDebugPresetInit,
    () => {
      if (!ENABLE_DEBUG_TOOLS) return;
      debugDraft.fireRange = FIRE_MIN;
      debugDraft.maxBombs = BOMB_MIN;
      debugDraft.hasSpeedUp = false;
      debugDraft.hasRemote = false;
      debugDraft.hasWallPass = false;
      debugDraft.hasBombPass = false;
      debugDraft.hasFireMan = false;
      debugDraft.hasPerfect = false;
      sound.playUiTap();
      syncDebugToolsUI(debugDraft);
    },
    { debounceMs: 120 }
  );

  // 5) リアルタイム特殊検証アクション
  tap(
    refs.btnDebugPontan,
    () => {
      if (!ENABLE_DEBUG_TOOLS || gameState.mode !== 'solo') return;
      applyDebugLoadout(debugDraft);
      closeDebugTools(true);
      if (gameState.phase === 'title' && typeof hostCtx.onEnsurePlayingFromTitle === 'function') {
        hostCtx.onEnsurePlayingFromTitle();
      }
      debugSpawnPontanWave();
      if (typeof hostCtx.onSyncBgm === 'function') hostCtx.onSyncBgm();
    },
    { debounceMs: 250 }
  );

  tap(
    refs.btnDebugClearEnemies,
    () => {
      if (!ENABLE_DEBUG_TOOLS || gameState.mode !== 'solo') return;
      applyDebugLoadout(debugDraft);
      closeDebugTools(true);
      if (gameState.phase === 'title' && typeof hostCtx.onEnsurePlayingFromTitle === 'function') {
        hostCtx.onEnsurePlayingFromTitle();
      }
      debugClearAllEnemies();
    },
    { debounceMs: 250 }
  );

  tap(
    refs.btnDebugLivesMax,
    () => {
      if (!ENABLE_DEBUG_TOOLS || gameState.mode !== 'solo') return;
      applyDebugLoadout({ lives: PLAYER_MAX_LIVES });
      sound.playUiTap();
      if (typeof DomUI.updateHUD === 'function') DomUI.updateHUD(true);
    },
    { debounceMs: 150 }
  );

  for (let i = 0; i < refs.debugDropTypeBtns.length; i++) {
    const btn = refs.debugDropTypeBtns[i];
    tap(
      btn,
      () => {
        if (!ENABLE_DEBUG_TOOLS) return;
        debugDraft.dropItemType = btn.dataset.debugDropType || ITEM_TYPES.FIRE;
        debugConfig.selectedDropItem = debugDraft.dropItemType;
        sound.playUiTap();
        syncDebugToolsUI(debugDraft);
      },
      { debounceMs: 100 }
    );
  }

  tap(
    refs.btnDebugDropItem,
    () => {
      if (!ENABLE_DEBUG_TOOLS || gameState.mode !== 'solo') return;
      applyDebugLoadout(debugDraft);
      closeDebugTools(true);
      if (gameState.phase === 'title' && typeof hostCtx.onEnsurePlayingFromTitle === 'function') {
        hostCtx.onEnsurePlayingFromTitle();
      }
      debugDropItemAtPlayer(debugDraft.dropItemType);
    },
    { debounceMs: 250 }
  );

  // 6) 現在盤面へ即時反映 ／ 選択ステージで開始
  tap(
    refs.btnDebugApplyLive,
    () => {
      if (!ENABLE_DEBUG_TOOLS || gameState.mode !== 'solo') return;
      applyDebugLoadout(debugDraft);
      closeDebugTools(true);
      if (gameState.phase === 'title' && typeof hostCtx.onEnsurePlayingFromTitle === 'function') {
        hostCtx.onEnsurePlayingFromTitle();
      }
    },
    { debounceMs: 250 }
  );

  tap(
    refs.btnDebugApplyStart,
    () => {
      if (!ENABLE_DEBUG_TOOLS || gameState.mode !== 'solo') return;
      if (hostCtx.isModelReady && !hostCtx.isModelReady()) return;

      debugConfig.selectedBonusAfter = debugDraft.bonusAfter;
      debugConfig.selectedDropItem = debugDraft.dropItemType;
      closeDebugTools(false);
      Menu.forceClose();

      if (typeof hostCtx.onLaunchDebugStage === 'function') {
        hostCtx.onLaunchDebugStage({
          targetStage: debugDraft.isBonus ? debugDraft.bonusAfter : debugDraft.stageNum,
          isBonus: debugDraft.isBonus,
          draft: { ...debugDraft }
        });
      }
    },
    { debounceMs: 300 }
  );
}

/* ============================================================================
 * 6. 公開初期化エントリ（main.js から ENABLE_DEBUG_TOOLS === true 時のみ呼び出し）
 * ========================================================================== */

/**
 * デバッグ専用CSS注入・DOMマウント・全イベント結線を単一実行する
 * @param {{
 *   appRoot?: HTMLElement|null,
 *   isModelReady?: () => boolean,
 *   onResumeAfterClose?: () => void,
 *   onEnsurePlayingFromTitle?: () => void,
 *   onLaunchDebugStage?: (cfg: {targetStage: number, isBonus: boolean, draft: object}) => void,
 *   onSyncBgm?: () => void,
 *   onRenderMainScene?: () => void
 * }} [ctx={}]
 * @returns {boolean}
 */
export function initDebugTools(ctx = {}) {
  if (!ENABLE_DEBUG_TOOLS) return false;

  if (ctx && typeof ctx === 'object') {
    if (typeof ctx.isModelReady === 'function') hostCtx.isModelReady = ctx.isModelReady;
    if (typeof ctx.onResumeAfterClose === 'function') hostCtx.onResumeAfterClose = ctx.onResumeAfterClose;
    if (typeof ctx.onEnsurePlayingFromTitle === 'function') hostCtx.onEnsurePlayingFromTitle = ctx.onEnsurePlayingFromTitle;
    if (typeof ctx.onLaunchDebugStage === 'function') hostCtx.onLaunchDebugStage = ctx.onLaunchDebugStage;
    if (typeof ctx.onSyncBgm === 'function') hostCtx.onSyncBgm = ctx.onSyncBgm;
    if (typeof ctx.onRenderMainScene === 'function') hostCtx.onRenderMainScene = ctx.onRenderMainScene;
  }

  if (isDebugInitialized) {
    syncDebugToolsVisibility();
    return true;
  }

  const root = (ctx && ctx.appRoot) || (DomUI.uiRefs && DomUI.uiRefs.appRoot) || document.getElementById('app-root');
  if (!root) return false;

  isDebugInitialized = true;
  injectDebugStyles();
  mountDebugDOM(root);
  bindAllDebugControls();
  captureCurrentStateToDebugDraft();
  syncDebugToolsUI(debugDraft);
  return true;
}