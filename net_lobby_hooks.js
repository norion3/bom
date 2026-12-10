/**
 * net_lobby_hooks.js
 * @version v2.0 (Vertical Bomberman Lobby/Waiting-Room Hooks, 4-Player Room List, 8-Event Safe Tap & Host Start/Exit Controls - Phase 27)
 * @changes
 *   - 旧アプリB v25.0.0 の dom.js 依存・MAX_PLAYERS(6)・<button type="button">・touchend/click 簡易バインドを撤廃し、縦型スクロールボンバーマン規約（?v=1・最大4人・<div role="button">・8イベント安全タップ bindSafeTap・XSS防護 escapeHTML・絵文字0・自前SVG）へ刷新
 *   - 公開ルーム作成（#btn-lobby-public）・プライベートルーム作成（#btn-lobby-private）・公開ルーム一覧更新（#btn-refresh-rooms・1秒デバウンス・ゴースト部屋除外済みの一覧反映）・各ルーム参加（.btn-join-room・1秒デバウンス・先行待機室起動＆失敗時ロビー復帰）を実装
 *   - 待機室のホスト開始ボタン（#btn-waiting-start：ホスト権威検証＋NetworkManager.broadcastStartGame() 3連バースト送出＋ローカル開始通知）および退出ボタン（#btn-waiting-exit：NetworkManager.exitRoom() 安全退室＋ロビー復帰）を追加
 *   - EntryShield および画面遷移（showWaitingRoom / showLobby / onHostStartMatch）をコールバック注入＋DOMフォールバックで疎結合化し、Phase 28 (boot.js) / Phase 32 (dom_ui.js) と循環参照ゼロで連携
 *
 * Tier 4 UIモジュール：ロビー＆待機室ネットワーク操作の安全バインド・1秒デバウンス・先行待機室起動制御
 */

import {
  MAX_PLAYERS,
  escapeHTML
} from './constants.js?v=1';

import { sound } from './audio.js?v=1';
import { NetworkManager } from './network.js?v=1';
import { bindSafeTap } from './dom_ui.js?v=1';

/* ============================================================================
 * 1. 定数・デバウンス制御・コンテキスト参照
 * ========================================================================== */

/** ロビー操作の連打抑止デバウンス時間（ms） */
const LOBBY_ACTION_DEBOUNCE_MS = 1000;

/** 各種アクションの最終実行時刻（ms） */
let lastCreateActionTime = 0;
let lastRefreshActionTime = 0;
let lastStartActionTime = 0;
let lastExitActionTime = 0;

/** 二重実行防止用トランザクションロック */
let isLobbyBusy = false;

/** Tier 4（boot.js / dom_ui.js / main.js）から注入される画面制御コールバック */
const lobbyCtx = {
  showShield: null,
  hideShield: null,
  showWaitingRoom: null,
  showLobby: null,
  onHostStartMatch: null
};

/* ============================================================================
 * 2. シールド表示 ＆ 画面遷移ブリッジ（コールバック優先＋安全フォールバック）
 * ========================================================================== */

/**
 * 最前面ローディングシールド（EntryShield）を表示
 * @param {string} title
 * @param {string} sub
 */
function showShieldSafe(title, sub) {
  if (typeof lobbyCtx.showShield === 'function') {
    lobbyCtx.showShield(title, sub);
    return;
  }
  if (typeof window !== 'undefined' && window.EntryShield && typeof window.EntryShield.show === 'function') {
    window.EntryShield.show(title, sub);
    return;
  }
  const el = document.getElementById('entry-shield');
  if (!el) return;
  const titleEl = document.getElementById('entry-shield-title');
  const subEl = document.getElementById('entry-shield-sub');
  if (titleEl) titleEl.textContent = String(title || 'CONNECTING...');
  if (subEl) subEl.textContent = String(sub || '');
  el.classList.remove('is-hidden');
  el.style.display = 'flex';
}

/**
 * 最前面ローディングシールド（EntryShield）を非表示
 */
function hideShieldSafe() {
  if (typeof lobbyCtx.hideShield === 'function') {
    lobbyCtx.hideShield();
    return;
  }
  if (typeof window !== 'undefined' && window.EntryShield && typeof window.EntryShield.hide === 'function') {
    window.EntryShield.hide();
    return;
  }
  const el = document.getElementById('entry-shield');
  if (!el) return;
  el.classList.add('is-hidden');
  el.style.display = 'none';
}

/**
 * 待機室画面へ遷移（先行待機室起動対応）
 * @param {string} roomId
 */
function showWaitingRoomSafe(roomId) {
  if (typeof lobbyCtx.showWaitingRoom === 'function') {
    lobbyCtx.showWaitingRoom(roomId);
    return;
  }
  if (typeof window !== 'undefined' && window.UIController && typeof window.UIController.showWaitingRoom === 'function') {
    window.UIController.showWaitingRoom(roomId);
  }
}

/**
 * ロビー画面へ遷移・復帰
 */
function showLobbySafe() {
  if (typeof lobbyCtx.showLobby === 'function') {
    lobbyCtx.showLobby();
    return;
  }
  if (typeof window !== 'undefined' && window.UIController && typeof window.UIController.showLobby === 'function') {
    window.UIController.showLobby();
  }
}

/* ============================================================================
 * 3. 公開ルーム一覧取得・描画・参加ボタンバインド（最大4名・絵文字0・XSS安全）
 * ========================================================================== */

/**
 * ルーム一覧表示用：ルームID末尾5桁を安全抽出
 * @param {string|number} roomId
 * @returns {string}
 */
function formatShortRoomId(roomId) {
  const s = String(roomId ?? '').trim();
  return s.length > 5 ? s.slice(-5) : s;
}

/**
 * 指定ルームへの入室を実行（先行待機室起動＋EntryShield＋失敗時ロビー復帰）
 * @param {string} rawRoomId
 */
async function executeJoinRoom(rawRoomId) {
  const rid = String(rawRoomId || '').trim();
  if (!rid || isLobbyBusy) return;
  isLobbyBusy = true;

  try {
    sound.playUiTap();
    const shortId = formatShortRoomId(rid);

    // 先行待機室起動 ＆ シールド表示で無反応感をゼロ化
    showShieldSafe(`ROOM #${shortId}`, 'ルームへ合流中...');
    showWaitingRoomSafe(rid);

    const res = await NetworkManager.joinRoom(rid);
    hideShieldSafe();

    if (!res || !res.success) {
      showLobbySafe();
    }
  } catch (err) {
    console.warn('[NetLobbyHooks] executeJoinRoom error:', err);
    hideShieldSafe();
    showLobbySafe();
  } finally {
    isLobbyBusy = false;
  }
}

/**
 * 公開ルーム一覧を最新取得し #room-list-container を再描画する（ゴースト部屋除外済み）
 * @param {boolean} [forceBypassDebounce=false] ロビー表示直後の自動更新用フラグ
 * @returns {Promise<Array<object>>}
 */
export async function refreshPublicRooms(forceBypassDebounce = false) {
  const now = Date.now();
  if (!forceBypassDebounce && (now - lastRefreshActionTime < LOBBY_ACTION_DEBOUNCE_MS)) {
    return [];
  }
  lastRefreshActionTime = now;

  const btnRefresh = document.getElementById('btn-refresh-rooms');
  const container = document.getElementById('room-list-container');
  const prevBtnText = btnRefresh ? btnRefresh.textContent : '更新';

  if (btnRefresh) {
    btnRefresh.textContent = '更新中...';
  }

  let rooms = [];
  try {
    rooms = await NetworkManager.getPublicRooms();
  } catch (err) {
    console.warn('[NetLobbyHooks] refreshPublicRooms failed:', err);
    rooms = [];
  } finally {
    if (btnRefresh) {
      btnRefresh.textContent = prevBtnText && prevBtnText !== '更新中...' ? prevBtnText : '更新';
    }
  }

  if (!container) return rooms;

  if (!Array.isArray(rooms) || rooms.length === 0) {
    container.innerHTML = '<div class="room-list-empty">参加できる公開ルームはありません</div>';
    return [];
  }

  // XSS 完全防止（escapeHTML）・絵文字0・<div role="button"> 統一・最大4人（MAX_PLAYERS）表示
  container.innerHTML = rooms
    .map((r) => {
      const rid = String(r.room_id ?? r.roomId ?? '').trim();
      const safeRidAttr = escapeHTML(rid);
      const shortId = escapeHTML(formatShortRoomId(rid));
      const curNum = Math.max(1, Number(r.gamer_num ?? r.gamerNum ?? 1));
      const maxNum = Math.min(MAX_PLAYERS, Math.max(2, Number(r.max_players ?? r.maxPlayers ?? MAX_PLAYERS)));

      return (
        '<div class="room-item">' +
          '<div class="room-item-info">' +
            `<span class="room-item-id">ROOM #${shortId}</span>` +
            `<span class="room-item-count">${curNum} / ${maxNum} 名</span>` +
          '</div>' +
          `<div class="btn-join-room" role="button" tabindex="0" data-room="${safeRidAttr}">参加</div>` +
        '</div>'
      );
    })
    .join('');

  // 各ルーム参加ボタンへ8イベント安全タップ規格＋1秒デバウンスをバインド
  const joinBtns = container.querySelectorAll('.btn-join-room');
  for (let i = 0; i < joinBtns.length; i++) {
    const btn = joinBtns[i];
    bindSafeTap(
      btn,
      () => {
        const targetRoomId = btn.dataset.room || '';
        executeJoinRoom(targetRoomId);
      },
      { debounceMs: LOBBY_ACTION_DEBOUNCE_MS }
    );
  }

  return rooms;
}

/* ============================================================================
 * 4. ルーム作成・待機室開始（3連バースト）・安全退出ハンドラ一括フック
 * ========================================================================== */

/**
 * 公開／プライベートルーム作成の共通実行処理（1秒デバウンス＋二重実行防止）
 * @param {boolean} isPrivate
 */
async function executeCreateRoom(isPrivate) {
  const now = Date.now();
  if (isLobbyBusy || (now - lastCreateActionTime < LOBBY_ACTION_DEBOUNCE_MS)) return;
  lastCreateActionTime = now;
  isLobbyBusy = true;

  try {
    sound.playUiTap();
    showShieldSafe('CONNECTING...', isPrivate ? 'プライベートルームを作成中...' : '公開ルームを作成中...');

    const roomId = await NetworkManager.createRoom(isPrivate);
    hideShieldSafe();

    if (roomId) {
      showWaitingRoomSafe(roomId);
    }
  } catch (err) {
    console.warn('[NetLobbyHooks] executeCreateRoom error:', err);
    hideShieldSafe();
  } finally {
    isLobbyBusy = false;
  }
}

/**
 * ホストによる待機室からの試合開始処理（3連バースト送出 0/60/150ms ＋ ローカル開始）
 */
function executeHostStartMatch() {
  const now = Date.now();
  if (isLobbyBusy || (now - lastStartActionTime < LOBBY_ACTION_DEBOUNCE_MS)) return;
  if (!NetworkManager.isMultiplayerActive || !NetworkManager.isHost) return;
  lastStartActionTime = now;

  sound.playUiTap();

  // 1) ゲスト全員へ 0ms / 60ms / 150ms の3連バースト開始合図を送出
  NetworkManager.broadcastStartGame();

  // 2) ローカル（ホスト自身）のマルチ試合を即時開始
  if (typeof lobbyCtx.onHostStartMatch === 'function') {
    lobbyCtx.onHostStartMatch({
      seed: NetworkManager.currentSeed,
      hostSlot: NetworkManager.mySlot,
      isLateJoin: false
    });
  } else if (NetworkManager.callbacks && typeof NetworkManager.callbacks.onGameStart === 'function') {
    NetworkManager.callbacks.onGameStart({
      seed: NetworkManager.currentSeed,
      hostSlot: NetworkManager.mySlot,
      isLateJoin: false
    });
  }
}

/**
 * 待機室からの安全なルーム退出処理（exitRoom 完了後にロビーへ復帰）
 */
async function executeExitWaitingRoom() {
  const now = Date.now();
  if (isLobbyBusy || (now - lastExitActionTime < LOBBY_ACTION_DEBOUNCE_MS)) return;
  lastExitActionTime = now;
  isLobbyBusy = true;

  try {
    sound.playUiTap();
    showShieldSafe('LEAVING...', 'ルームから退出しています...');
    await NetworkManager.exitRoom();
    hideShieldSafe();
    showLobbySafe();
  } catch (err) {
    console.warn('[NetLobbyHooks] executeExitWaitingRoom error:', err);
    hideShieldSafe();
    showLobbySafe();
  } finally {
    isLobbyBusy = false;
  }
}

/**
 * ロビー＆待機室の全ネットワーク関連ボタンへ8イベント安全タップ＋1秒デバウンスを一括フックする
 * （冪等設計：何度呼ばれてもコールバック参照だけを更新し、イベントリスナーの多重登録を完全防止）
 *
 * @param {{
 *   showShield?: (title: string, sub: string) => void,
 *   hideShield?: () => void,
 *   showWaitingRoom?: (roomId: string) => void,
 *   showLobby?: () => void,
 *   onHostStartMatch?: (info: {seed: number, hostSlot: number, isLateJoin: boolean}) => void
 * }} [ctx={}]
 */
export function hookLobbyNetworkEvents(ctx = {}) {
  if (ctx && typeof ctx === 'object') {
    if (typeof ctx.showShield === 'function') lobbyCtx.showShield = ctx.showShield;
    if (typeof ctx.hideShield === 'function') lobbyCtx.hideShield = ctx.hideShield;
    if (typeof ctx.showWaitingRoom === 'function') lobbyCtx.showWaitingRoom = ctx.showWaitingRoom;
    if (typeof ctx.showLobby === 'function') lobbyCtx.showLobby = ctx.showLobby;
    if (typeof ctx.onHostStartMatch === 'function') lobbyCtx.onHostStartMatch = ctx.onHostStartMatch;
  }

  if (typeof document === 'undefined') return;

  // 1) 公開ルーム作成ボタン
  const btnCreatePublic = document.getElementById('btn-lobby-public');
  if (btnCreatePublic && !btnCreatePublic._hasNetHook) {
    btnCreatePublic._hasNetHook = true;
    bindSafeTap(
      btnCreatePublic,
      () => {
        executeCreateRoom(false);
      },
      { debounceMs: LOBBY_ACTION_DEBOUNCE_MS }
    );
  }

  // 2) プライベートルーム作成ボタン
  const btnCreatePrivate = document.getElementById('btn-lobby-private');
  if (btnCreatePrivate && !btnCreatePrivate._hasNetHook) {
    btnCreatePrivate._hasNetHook = true;
    bindSafeTap(
      btnCreatePrivate,
      () => {
        executeCreateRoom(true);
      },
      { debounceMs: LOBBY_ACTION_DEBOUNCE_MS }
    );
  }

  // 3) 公開ルーム一覧更新ボタン
  const btnRefresh = document.getElementById('btn-refresh-rooms');
  if (btnRefresh && !btnRefresh._hasNetHook) {
    btnRefresh._hasNetHook = true;
    bindSafeTap(
      btnRefresh,
      () => {
        sound.playUiTap();
        refreshPublicRooms(false);
      },
      { debounceMs: LOBBY_ACTION_DEBOUNCE_MS }
    );
  }

  // 4) 待機室ホスト開始ボタン（3連バースト送出）
  const btnWaitingStart = document.getElementById('btn-waiting-start');
  if (btnWaitingStart && !btnWaitingStart._hasNetHook) {
    btnWaitingStart._hasNetHook = true;
    bindSafeTap(
      btnWaitingStart,
      () => {
        executeHostStartMatch();
      },
      { debounceMs: LOBBY_ACTION_DEBOUNCE_MS }
    );
  }

  // 5) 待機室退出ボタン（安全退室＆ロビー復帰）
  const btnWaitingExit = document.getElementById('btn-waiting-exit');
  if (btnWaitingExit && !btnWaitingExit._hasNetHook) {
    btnWaitingExit._hasNetHook = true;
    bindSafeTap(
      btnWaitingExit,
      () => {
        executeExitWaitingRoom();
      },
      { debounceMs: LOBBY_ACTION_DEBOUNCE_MS }
    );
  }
}

if (typeof window !== 'undefined') {
  window.hookLobbyNetworkEvents = hookLobbyNetworkEvents;
}