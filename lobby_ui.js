/**
 * lobby_ui.js
 * @version v1.2 (Remove 2-Line Lobby Title, Large 2-Row Welcome Header with 0px CLS & Unified setLobbyWelcomeName API - Phase K8)
 * @changes
 *   - ロビーカード最上部のタイトル2行（.lobby-badge「CLASSIC VERTICAL」および .lobby-title「BOMBER VERTICAL」）を DOM・CSS から完全削除
 *   - #lobby-greeting 内部を2段構成の大型ウェルカムヘッダー（上段「ようこそ」15px 太字 ＋ 下段 CLS 0.0px 固定高の #lobby-welcome-name 24px 極太ゴールド＋「さん」16px・長名＆絵文字安全省略対応）へ刷新
 *   - boot.js との HTML 二重管理および XSS リスクを根絶する一元更新 API export function setLobbyWelcomeName(name)（textContent 差分更新のみ・空文字時「ゲスト」フォールバック）および lobbyRefs.lobbyWelcomeName 参照キャッシュを追加
 *   - 上記ロビーウェルカム刷新およびヘッダー来歴以外の EntryShield・ロビー操作ボタン＆公開ルーム一覧・マッチング待機室4スロット表示・updateWaitingMembersUI()・iOS ラバーバンド遮断は v1.1 のまま 100% 維持
 *
 * @history
 *   - v1.1 (Phase V10): updateWaitingMembersUI() の待機室スロット表示用カラー名フォールバックを新4色パレット先頭に合わせて 'WHITE' → 'YELLOW' へ整合
 *   - v1.0 (Refactor Phase R2): style.js / dom_ui.js に混在していた EntryShield・ロビー・待機室UI（#bomber-lobby-styles・小画面@media順序是正・DOMマークアップ・mountLobbyUI・表示切替＆4スロット差分更新API）を独立モジュールへ抽出
 *
 * Tier 4 UIモジュール：マルチプレイ対応ロビー・マッチング待機室・EntryShieldスタイル一元管理
 */

import {
  MAX_PLAYERS,
  ROBOT_COLORS,
  ROBOT_COLOR_CSS,
  escapeHTML,
  clamp,
  safeFinite
} from './constants.js?v=1';

import { NetworkManager } from './network.js?v=1';
import {
  uiRefs,
  hideModal
} from './dom_ui.js?v=1';

/* ============================================================================
 * 1. 定数・カスタム SVG 定義・ロビー／待機室専用 CSS（backdrop-filter 完全禁止）
 * ========================================================================== */

/** 注入するロビー／待機室専用 <style> 要素の一意ID（多重注入防止） */
export const LOBBY_STYLE_ELEMENT_ID = 'bomber-lobby-styles';

/** ロビー開始ボタン・待機室開始ボタン用 再生トライアングル自前SVG（絵文字不使用） */
const SVG_PLAY_TRIANGLE =
  '<svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" style="display:block;pointer-events:none;flex-shrink:0;">' +
    '<path d="M4 2.6L13.2 8 4 13.4V2.6z"/>' +
  '</svg>';

/**
 * EntryShield・ロビー画面・待機室画面の自己完結スタイルシート
 * ※小画面用 @media ルールを通常定義の末尾へ配置し、iPhone SE / 低高画面で正しく縮小適用されるよう是正
 */
const LOBBY_CSS = `
/* --------------------------------------------------------------------------
 * 1) 通信保護シールド（EntryShield）
 * -------------------------------------------------------------------------- */
#entry-shield {
  position: fixed;
  inset: 0;
  z-index: 9990;
  display: none;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background-color: rgba(7, 18, 15, 0.88);
  text-align: center;
  color: #f8fafc;
  pointer-events: auto;
  touch-action: none;
  overscroll-behavior: none;
}

#entry-shield.is-hidden {
  display: none;
}

.entry-shield-spinner {
  width: 42px;
  height: 42px;
  border-radius: 9999px;
  border: 3px solid rgba(56, 189, 248, 0.22);
  border-top-color: #38bdf8;
  animation: bomberEntryShieldSpin 0.85s linear infinite;
  margin-bottom: 14px;
}

@keyframes bomberEntryShieldSpin {
  to { transform: rotate(360deg); }
}

#entry-shield-title {
  font-size: 15px;
  font-weight: 900;
  color: #38bdf8;
  letter-spacing: 0.08em;
}

#entry-shield-sub {
  font-size: 12px;
  font-weight: 700;
  color: #cbd5e1;
  margin-top: 6px;
}

/* --------------------------------------------------------------------------
 * 2) マルチプレイ ロビー画面（#lobby-overlay）
 * -------------------------------------------------------------------------- */
#lobby-overlay {
  position: absolute;
  inset: 0;
  z-index: 90;
  background-color: rgba(7, 16, 22, 0.82);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: calc(var(--safe-top) + 14px) 16px calc(var(--safe-bottom) + 52px);
  touch-action: none;
  overscroll-behavior: none;
}

#lobby-overlay.is-hidden {
  display: none;
}

.lobby-card {
  width: 100%;
  max-width: 332px;
  max-height: 100%;
  background: linear-gradient(180deg, rgba(20, 36, 56, 0.97) 0%, rgba(11, 20, 34, 0.99) 100%);
  border: 1.5px solid rgba(56, 189, 248, 0.34);
  border-radius: 22px;
  padding: 18px 16px 16px;
  box-shadow: 0 20px 48px rgba(0, 0, 0, 0.68);
  text-align: center;
  display: flex;
  flex-direction: column;
  gap: 10px;
  overflow: hidden;
  touch-action: none;
}

/* 大型2段ウェルカムヘッダー（認証切替時の CLS 0.0px 固定高・長名安全省略） */
#lobby-greeting {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  padding: 2px 4px 4px;
  min-width: 0;
  width: 100%;
}

.lobby-welcome-lead {
  font-size: 15px;
  font-weight: 800;
  color: #cbd5e1;
  letter-spacing: 0.10em;
  line-height: 1.25;
}

.lobby-welcome-user-row {
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 5px;
  width: 100%;
  max-width: 100%;
  min-height: 32px;
  line-height: 1.25;
  overflow: hidden;
}

.lobby-welcome-name {
  font-size: 24px;
  font-weight: 900;
  color: #fde047;
  letter-spacing: 0.02em;
  line-height: 1.2;
  text-shadow: 0 2px 10px rgba(250, 204, 21, 0.28);
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lobby-welcome-honorific {
  font-size: 16px;
  font-weight: 800;
  color: #e2e8f0;
  line-height: 1.2;
  flex-shrink: 0;
}

.btn-lobby-hero {
  width: 100%;
  padding: 13px 16px;
  border-radius: 15px;
  background: linear-gradient(90deg, #fbbf24 0%, #f97316 52%, #f43f5e 100%);
  border: 1.5px solid rgba(255, 255, 255, 0.34);
  box-shadow: 0 8px 20px rgba(249, 115, 22, 0.34);
  color: #ffffff;
  font-size: 14.5px;
  font-weight: 900;
  letter-spacing: 0.04em;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  cursor: pointer;
  touch-action: none;
  transition: transform 0.08s ease, filter 0.10s ease;
}

.btn-lobby-hero.pressed {
  transform: scale(0.96);
  filter: brightness(1.1);
}

.lobby-btn-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.btn-lobby-sub {
  padding: 11px 8px;
  border-radius: 13px;
  border: 1.5px solid rgba(255, 255, 255, 0.24);
  color: #ffffff;
  font-size: 12px;
  font-weight: 900;
  letter-spacing: 0.02em;
  text-align: center;
  cursor: pointer;
  touch-action: none;
  transition: transform 0.08s ease, filter 0.10s ease;
}

.btn-lobby-sub.btn-public {
  background: linear-gradient(180deg, #10b981 0%, #059669 100%);
  box-shadow: 0 5px 14px rgba(16, 185, 129, 0.28);
}

.btn-lobby-sub.btn-private {
  background: linear-gradient(180deg, #0ea5e9 0%, #0284c7 100%);
  box-shadow: 0 5px 14px rgba(14, 165, 233, 0.28);
}

.btn-lobby-sub.pressed {
  transform: scale(0.96);
  filter: brightness(1.1);
}

.room-list-box {
  background-color: rgba(2, 6, 23, 0.54);
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 14px;
  padding: 10px 10px 8px;
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.room-list-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.04em;
  color: #94a3b8;
}

.btn-refresh-mini {
  padding: 4px 10px;
  border-radius: 9999px;
  background-color: rgba(56, 189, 248, 0.16);
  border: 1px solid rgba(56, 189, 248, 0.48);
  color: #7dd3fc;
  font-size: 10.5px;
  font-weight: 900;
  cursor: pointer;
  touch-action: none;
}

.btn-refresh-mini.pressed {
  transform: scale(0.94);
  background-color: rgba(56, 189, 248, 0.30);
}

.room-list-container {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 152px;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  touch-action: pan-y;
  overscroll-behavior: contain;
}

.room-list-empty {
  padding: 16px 8px;
  font-size: 11.5px;
  font-weight: 700;
  color: #64748b;
  text-align: center;
}

.room-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 10px;
  background-color: rgba(30, 41, 59, 0.78);
  border: 1px solid rgba(148, 163, 184, 0.22);
}

.room-item-info {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  min-width: 0;
}

.room-item-id {
  font-size: 12px;
  font-weight: 900;
  color: #f8fafc;
  letter-spacing: 0.04em;
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum";
}

.room-item-count {
  font-size: 10.5px;
  font-weight: 800;
  color: #7dd3fc;
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum";
}

.btn-join-room {
  padding: 6px 14px;
  border-radius: 10px;
  background: linear-gradient(90deg, #38bdf8 0%, #0284c7 100%);
  border: 1px solid rgba(255, 255, 255, 0.28);
  color: #ffffff;
  font-size: 11.5px;
  font-weight: 900;
  cursor: pointer;
  flex-shrink: 0;
  touch-action: none;
}

.btn-join-room.pressed {
  transform: scale(0.94);
}

/* --------------------------------------------------------------------------
 * 3) マッチング待機室画面（#waiting-overlay：4スロット固定枠）
 * -------------------------------------------------------------------------- */
#waiting-overlay {
  position: absolute;
  inset: 0;
  z-index: 95;
  background-color: rgba(7, 16, 22, 0.84);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: calc(var(--safe-top) + 14px) 16px calc(var(--safe-bottom) + 52px);
  touch-action: none;
  overscroll-behavior: none;
}

#waiting-overlay.is-hidden {
  display: none;
}

.waiting-card {
  width: 100%;
  max-width: 332px;
  background: linear-gradient(180deg, rgba(20, 36, 56, 0.97) 0%, rgba(11, 20, 34, 0.99) 100%);
  border: 1.5px solid rgba(56, 189, 248, 0.38);
  border-radius: 22px;
  padding: 18px 16px 16px;
  box-shadow: 0 20px 48px rgba(0, 0, 0, 0.70);
  text-align: center;
  display: flex;
  flex-direction: column;
  gap: 10px;
  touch-action: none;
}

#waiting-room-tag {
  align-self: center;
  display: inline-block;
  padding: 4px 14px;
  border-radius: 9999px;
  background-color: rgba(56, 189, 248, 0.16);
  border: 1px solid rgba(56, 189, 248, 0.50);
  color: #7dd3fc;
  font-size: 11.5px;
  font-weight: 900;
  letter-spacing: 0.08em;
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum";
}

.waiting-title {
  margin: 0;
  font-size: 18px;
  font-weight: 900;
  color: #ffffff;
  letter-spacing: 0.04em;
}

.waiting-invite-hint {
  font-size: 11px;
  font-weight: 700;
  color: #bae6fd;
  line-height: 1.4;
  background-color: rgba(14, 165, 233, 0.12);
  border: 1px solid rgba(56, 189, 248, 0.28);
  border-radius: 10px;
  padding: 7px 10px;
}

.waiting-divider {
  width: 100%;
  height: 1px;
  background-color: rgba(255, 255, 255, 0.10);
}

#waiting-members-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.waiting-member-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 12px;
  background-color: rgba(30, 41, 59, 0.78);
  border: 1px solid rgba(148, 163, 184, 0.22);
  text-align: left;
}

.waiting-member-row.is-me {
  border-color: rgba(56, 189, 248, 0.62);
  background-color: rgba(14, 52, 82, 0.72);
}

.waiting-member-row.is-empty {
  opacity: 0.65;
  background-color: rgba(15, 23, 42, 0.55);
}

.waiting-member-avatar {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12.5px;
  font-weight: 900;
  color: #ffffff;
  flex-shrink: 0;
  border: 2px solid rgba(255, 255, 255, 0.5);
  overflow: hidden;
}

.waiting-member-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.waiting-member-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.waiting-member-name {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 12.5px;
  font-weight: 800;
  color: #f8fafc;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.waiting-member-status {
  font-size: 10.5px;
  font-weight: 700;
  color: #94a3b8;
}

.waiting-badge-host {
  font-size: 9.5px;
  font-weight: 900;
  color: #fde047;
  background-color: rgba(250, 204, 21, 0.18);
  border: 1px solid rgba(250, 204, 21, 0.50);
  padding: 1px 5px;
  border-radius: 4px;
  flex-shrink: 0;
}

.waiting-badge-me {
  font-size: 9.5px;
  font-weight: 900;
  color: #7dd3fc;
  flex-shrink: 0;
}

.waiting-badge-cpu {
  font-size: 9.5px;
  font-weight: 900;
  color: #94a3b8;
  background-color: rgba(148, 163, 184, 0.16);
  border: 1px solid rgba(148, 163, 184, 0.30);
  padding: 1px 5px;
  border-radius: 4px;
  flex-shrink: 0;
}

#btn-waiting-start.is-hidden {
  display: none;
}

.waiting-guest-note {
  font-size: 11.5px;
  font-weight: 800;
  color: #fde047;
  padding: 8px 10px;
  border-radius: 10px;
  background-color: rgba(250, 204, 21, 0.10);
  border: 1px solid rgba(250, 204, 21, 0.28);
}

.waiting-guest-note.is-hidden {
  display: none;
}

.btn-waiting-exit {
  width: 100%;
  padding: 10px 14px;
  border-radius: 12px;
  background-color: rgba(148, 163, 184, 0.14);
  border: 1px solid rgba(148, 163, 184, 0.34);
  color: #cbd5e1;
  font-size: 12.5px;
  font-weight: 800;
  text-align: center;
  cursor: pointer;
  touch-action: none;
}

.btn-waiting-exit.pressed {
  transform: scale(0.96);
  background-color: rgba(148, 163, 184, 0.26);
}

/* --------------------------------------------------------------------------
 * 4) 小画面レスポンシブ最適化（通常定義の末尾配置で確実にカスケード適用）
 * -------------------------------------------------------------------------- */
@media (max-width: 380px) {
  .lobby-card,
  .waiting-card {
    padding: 14px 14px 13px;
  }

  .lobby-welcome-lead {
    font-size: 14px;
  }

  .lobby-welcome-user-row {
    min-height: 29px;
  }

  .lobby-welcome-name {
    font-size: 22px;
  }

  .lobby-welcome-honorific {
    font-size: 15px;
  }

  .room-list-container {
    max-height: 126px;
  }
}

@media (max-height: 560px) {
  .lobby-card,
  .waiting-card {
    padding: 12px 13px 11px;
  }

  .lobby-welcome-name {
    font-size: 21px;
  }

  .room-list-container {
    max-height: 98px;
  }

  .waiting-member-row {
    padding: 6px 9px;
  }
}
`;

/* ============================================================================
 * 2. 共有 DOM 参照キャッシュ ＆ 内部ステート
 * ========================================================================== */

/** ロビー・待機室 DOM 参照キャッシュ */
export const lobbyRefs = {
  lobbyOverlay: null,
  lobbyGreeting: null,
  lobbyWelcomeName: null,
  btnLobbySolo: null,
  btnLobbyPublic: null,
  btnLobbyPrivate: null,
  btnRefreshRooms: null,
  roomListContainer: null,
  waitingOverlay: null,
  waitingRoomTag: null,
  waitingMembersList: null,
  btnWaitingStart: null,
  waitingGuestNote: null,
  btnWaitingExit: null
};

/** 待機室4スロット表示の差分キャッシュ署名（不要な innerHTML 再構築を抑止） */
let lastWaitingMembersSig = '';

/** 多重マウント防止フラグ */
let isLobbyMounted = false;

/* ============================================================================
 * 3. スタイル注入 ＆ 自律 DOM マウント（main.js で mountDOM() 直後に同期実行）
 * ========================================================================== */

/**
 * ロビー・待機室・EntryShield 用スタイルシートを <head> へ同期注入（多重注入防止）
 * @returns {boolean} 新規注入した場合 true
 */
export function injectLobbyStyles() {
  if (typeof document === 'undefined' || !document.head) return false;
  if (document.getElementById(LOBBY_STYLE_ELEMENT_ID)) return false;

  const styleEl = document.createElement('style');
  styleEl.id = LOBBY_STYLE_ELEMENT_ID;
  styleEl.textContent = LOBBY_CSS;
  document.head.appendChild(styleEl);
  return true;
}

/**
 * マルチプレイ ロビー画面 ＆ マッチング待機室マークアップを構築（絵文字0・全<div role="button">）
 * @returns {string}
 */
function buildLobbyAndWaitingMarkup() {
  return (
    // マルチプレイ対応ロビー画面（#lobby-overlay：タイトル2行撤去・大型2段ウェルカムヘッダー）
    '<div id="lobby-overlay" class="is-hidden" role="dialog" aria-modal="true" aria-label="モード選択ロビー">' +
      '<div class="lobby-card">' +
        '<div id="lobby-greeting">' +
          '<span class="lobby-welcome-lead">ようこそ</span>' +
          '<div class="lobby-welcome-user-row">' +
            '<span id="lobby-welcome-name" class="lobby-welcome-name">ゲスト</span>' +
            '<span class="lobby-welcome-honorific">さん</span>' +
          '</div>' +
        '</div>' +
        `<div id="btn-lobby-solo" class="btn-lobby-hero" role="button" tabindex="0">${SVG_PLAY_TRIANGLE}<span>1人で遊ぶ（全50面ソロ）</span></div>` +
        '<div class="lobby-btn-row">' +
          '<div id="btn-lobby-public" class="btn-lobby-sub btn-public" role="button" tabindex="0">公開ルーム作成</div>' +
          '<div id="btn-lobby-private" class="btn-lobby-sub btn-private" role="button" tabindex="0">プライベート作成</div>' +
        '</div>' +
        '<div class="room-list-box">' +
          '<div class="room-list-header">' +
            '<span>公開ルーム一覧（最大4名）</span>' +
            '<div id="btn-refresh-rooms" class="btn-refresh-mini" role="button" tabindex="0">更新</div>' +
          '</div>' +
          '<div id="room-list-container" class="room-list-container">' +
            '<div class="room-list-empty">参加できる公開ルームはありません</div>' +
          '</div>' +
        '</div>' +
      '</div>' +
    '</div>' +

    // マッチング待機室画面（#waiting-overlay：4スロット固定枠）
    '<div id="waiting-overlay" class="is-hidden" role="dialog" aria-modal="true" aria-label="マッチング待機室">' +
      '<div class="waiting-card">' +
        '<span id="waiting-room-tag">ROOM #-----</span>' +
        '<h2 class="waiting-title">マッチング待機中</h2>' +
        '<div class="waiting-invite-hint">画面右側の「ルーム招待」ボタンから友達を呼べます</div>' +
        '<div class="waiting-divider"></div>' +
        '<div id="waiting-members-list"></div>' +
        `<div id="btn-waiting-start" class="btn-lobby-hero is-hidden" role="button" tabindex="0">${SVG_PLAY_TRIANGLE}<span>バトル開始</span></div>` +
        '<div id="waiting-guest-note" class="waiting-guest-note is-hidden">ホストの開始を待っています...</div>' +
        '<div id="btn-waiting-exit" class="btn-waiting-exit" role="button" tabindex="0">ロビーへ戻る</div>' +
      '</div>' +
    '</div>'
  );
}

/**
 * ロビー＆待機室のスタイルと DOM を #app-root へ自律マウントし参照キャッシュを返す
 * @param {HTMLElement|null} [appRoot]
 * @returns {typeof lobbyRefs}
 */
export function mountLobbyUI(appRoot = null) {
  injectLobbyStyles();

  const root = appRoot || (uiRefs && uiRefs.appRoot) || (typeof document !== 'undefined' ? document.getElementById('app-root') : null);
  if (!root) return lobbyRefs;

  if (
    isLobbyMounted &&
    lobbyRefs.lobbyOverlay &&
    lobbyRefs.lobbyOverlay.parentNode === root &&
    lobbyRefs.waitingOverlay &&
    lobbyRefs.waitingOverlay.parentNode === root
  ) {
    return lobbyRefs;
  }

  // 多重生成防止：既存ノードがあれば先行除去
  const oldLobby = document.getElementById('lobby-overlay');
  if (oldLobby && oldLobby.parentNode) oldLobby.parentNode.removeChild(oldLobby);
  const oldWaiting = document.getElementById('waiting-overlay');
  if (oldWaiting && oldWaiting.parentNode) oldWaiting.parentNode.removeChild(oldWaiting);

  const tpl = document.createElement('template');
  tpl.innerHTML = buildLobbyAndWaitingMarkup();
  root.appendChild(tpl.content);

  // DOM 参照を一括キャッシュ
  lobbyRefs.lobbyOverlay = root.querySelector('#lobby-overlay');
  lobbyRefs.lobbyGreeting = root.querySelector('#lobby-greeting');
  lobbyRefs.lobbyWelcomeName = root.querySelector('#lobby-welcome-name');
  lobbyRefs.btnLobbySolo = root.querySelector('#btn-lobby-solo');
  lobbyRefs.btnLobbyPublic = root.querySelector('#btn-lobby-public');
  lobbyRefs.btnLobbyPrivate = root.querySelector('#btn-lobby-private');
  lobbyRefs.btnRefreshRooms = root.querySelector('#btn-refresh-rooms');
  lobbyRefs.roomListContainer = root.querySelector('#room-list-container');
  lobbyRefs.waitingOverlay = root.querySelector('#waiting-overlay');
  lobbyRefs.waitingRoomTag = root.querySelector('#waiting-room-tag');
  lobbyRefs.waitingMembersList = root.querySelector('#waiting-members-list');
  lobbyRefs.btnWaitingStart = root.querySelector('#btn-waiting-start');
  lobbyRefs.waitingGuestNote = root.querySelector('#waiting-guest-note');
  lobbyRefs.btnWaitingExit = root.querySelector('#btn-waiting-exit');

  // iOS ラバーバンドスクロール完全遮断（.room-list-container 内のみ縦スクロールを許可）
  if (lobbyRefs.lobbyOverlay) {
    lobbyRefs.lobbyOverlay.addEventListener('touchmove', (e) => {
      const target = e.target && typeof e.target.closest === 'function' ? e.target : null;
      if (target && target.closest('.room-list-container')) {
        e.stopPropagation();
        return;
      }
      if (e.cancelable) e.preventDefault();
    }, { passive: false });
  }

  if (lobbyRefs.waitingOverlay) {
    lobbyRefs.waitingOverlay.addEventListener('touchmove', (e) => {
      if (e.cancelable) e.preventDefault();
    }, { passive: false });
  }

  lastWaitingMembersSig = '';
  isLobbyMounted = true;
  return lobbyRefs;
}

/* ============================================================================
 * 4. ロビー ＆ マッチング待機室 表示切替・ウェルカム名一元更新・4スロット差分更新 API
 * ========================================================================== */

/**
 * ロビー画面の大型2段ウェルカムヘッダーに表示するユーザー名を一元更新する
 * - textContent 差分更新のみのため XSS 物理不能・HTML 再構築ゼロ・認証切替時 CLS 0.0px
 * @param {string|null|undefined} name
 */
export function setLobbyWelcomeName(name) {
  const nameEl =
    lobbyRefs.lobbyWelcomeName ||
    (typeof document !== 'undefined' ? document.getElementById('lobby-welcome-name') : null);
  if (!nameEl) return;

  const trimmed = typeof name === 'string' ? name.trim() : '';
  const displayName = trimmed || 'ゲスト';
  if (nameEl.textContent !== displayName) {
    nameEl.textContent = displayName;
  }
}

/**
 * マルチプレイ対応ロビー画面を表示（待機室・リザルトモーダルは自動閉塞）
 */
export function showLobbyOverlay() {
  hideModal(true);
  hideWaitingOverlay();
  if (lobbyRefs.lobbyOverlay) {
    lobbyRefs.lobbyOverlay.classList.remove('is-hidden');
  }
}

/**
 * マルチプレイ対応ロビー画面を非表示
 */
export function hideLobbyOverlay() {
  if (lobbyRefs.lobbyOverlay) {
    lobbyRefs.lobbyOverlay.classList.add('is-hidden');
  }
}

/**
 * 待機室のホスト専用開始ボタン／ゲスト待機表示を切り替え
 * @param {boolean} isHost
 */
export function setWaitingHostControls(isHost) {
  const host = Boolean(isHost);
  if (lobbyRefs.btnWaitingStart) {
    lobbyRefs.btnWaitingStart.classList.toggle('is-hidden', !host);
  }
  if (lobbyRefs.waitingGuestNote) {
    lobbyRefs.waitingGuestNote.classList.toggle('is-hidden', host);
  }
}

/**
 * マッチング待機室の4スロットメンバー一覧を差分更新（XSS防護・絵文字0・4色連動）
 * @param {Array<object>} [slots=NetworkManager.slots]
 */
export function updateWaitingMembersUI(slots = NetworkManager.slots) {
  const listEl = lobbyRefs.waitingMembersList;
  if (!listEl || !Array.isArray(slots)) return;

  const mySlot = clamp(Math.floor(safeFinite(NetworkManager.mySlot, 0)), 0, MAX_PLAYERS - 1);
  const hostSlot = clamp(Math.floor(safeFinite(NetworkManager.hostSlot, 0)), 0, MAX_PLAYERS - 1);
  const isHost = Boolean(NetworkManager.isHost);

  setWaitingHostControls(isHost);

  let sig = `ms:${mySlot}_hs:${hostSlot}_ih:${isHost}`;
  for (let i = 0; i < MAX_PLAYERS; i++) {
    const s = slots[i];
    if (!s) {
      sig += '|empty';
    } else {
      const cIdx = clamp(Math.floor(safeFinite(s.colorIdx, i)), 0, ROBOT_COLORS.length - 1);
      sig += `|${i}:${s.name || ''}:${s.portrait || ''}:${cIdx}:${Boolean(s.isAI)}:${Boolean(s.isHost)}`;
    }
  }

  if (sig === lastWaitingMembersSig && listEl.children.length === MAX_PLAYERS) {
    return;
  }
  lastWaitingMembersSig = sig;

  const rowsHtml = [];
  for (let i = 0; i < MAX_PLAYERS; i++) {
    const s = slots[i] || null;
    const isHuman = Boolean(s && !s.isAI);
    const isMe = isHuman && i === mySlot;
    const isSlotHost = isHuman && (i === hostSlot || Boolean(s && s.isHost));
    const colorIdx = clamp(Math.floor(safeFinite(s && s.colorIdx, i)), 0, ROBOT_COLORS.length - 1);
    const colorCss = ROBOT_COLOR_CSS[colorIdx] || ROBOT_COLOR_CSS[0];
    const colorLabel = (ROBOT_COLORS[colorIdx] && ROBOT_COLORS[colorIdx].label) || 'YELLOW';

    const rawName = isHuman ? (s.name || `P${i + 1}`) : `空き枠（CPU ${i + 1} 補完）`;
    const safeName = escapeHTML(rawName);
    const initialChar = escapeHTML(Array.from(rawName)[0] || String(i + 1));
    const portraitUrl = isHuman && s && typeof s.portrait === 'string' ? s.portrait.trim() : '';

    const avatarInner = portraitUrl
      ? `<img src="${escapeHTML(portraitUrl)}" alt="Avatar">`
      : initialChar;

    const badgesHtml =
      (isMe ? '<span class="waiting-badge-me">(あなた)</span>' : '') +
      (isSlotHost ? '<span class="waiting-badge-host">HOST</span>' : '') +
      (!isHuman ? '<span class="waiting-badge-cpu">CPU</span>' : '');

    const rowClass = `waiting-member-row${isMe ? ' is-me' : ''}${!isHuman ? ' is-empty' : ''}`;
    const statusText = isHuman ? `${colorLabel} · 準備完了` : `${colorLabel} · 参加待ち`;

    rowsHtml.push(
      `<div class="${rowClass}">` +
        `<div class="waiting-member-avatar" style="background-color:${isHuman ? colorCss : 'rgba(255,255,255,0.08)'};border-color:${colorCss};">${avatarInner}</div>` +
        '<div class="waiting-member-info">' +
          `<div class="waiting-member-name"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${safeName}</span>${badgesHtml}</div>` +
          `<div class="waiting-member-status">${statusText}</div>` +
        '</div>' +
      '</div>'
    );
  }

  listEl.innerHTML = rowsHtml.join('');
}

/**
 * マッチング待機室を表示（ROOM 番号・4スロット・ホスト制御を同期）
 * @param {string|number} [roomId='']
 */
export function showWaitingOverlay(roomId = '') {
  hideModal(true);
  hideLobbyOverlay();

  const rawId = String(roomId || NetworkManager.currentRoomId || '').trim();
  const shortId = rawId.length > 5 ? rawId.slice(-5) : (rawId || '-----');
  if (lobbyRefs.waitingRoomTag) {
    lobbyRefs.waitingRoomTag.textContent = `ROOM #${shortId}`;
  }

  lastWaitingMembersSig = '';
  updateWaitingMembersUI(NetworkManager.slots);

  if (lobbyRefs.waitingOverlay) {
    lobbyRefs.waitingOverlay.classList.remove('is-hidden');
  }
}

/**
 * マッチング待機室を非表示
 */
export function hideWaitingOverlay() {
  if (lobbyRefs.waitingOverlay) {
    lobbyRefs.waitingOverlay.classList.add('is-hidden');
  }
}