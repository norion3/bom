/**
 * boot.js
 * @version v2.0 (Vertical Bomberman Boot Orchestrator, EntryShield, DM-Invite Auto-Join & Solo/Multi Branching - Phase 28)
 * @changes
 *   - 旧アプリB v1.0.0 のスネーク用 boot.js および dom.js 由来の EntryShield / updateLobbyGreeting を統合し、縦型スクロールボンバーマン仕様（?v=1 統一・絵文字0・backdrop-filter 0・XSS防護 escapeHTML・#0b1a16 基調）へ刷新
 *   - EntryShield（#entry-shield・多重DOM/スタイル生成防止・iOSラバーバンド遮断・window.EntryShield 登録）を独立カプセル化し、net_lobby_hooks.js のフォールバックIDと完全統一
 *   - DM招待リンク検知 detectInvitedRoomId() を追加し、AgentSDK.room.getRoomId() の型揺らぎ（room_id / roomId / dataネスト / 数値ID）吸収と 2500ms タイムアウト保護を実装
 *   - runBootSequence() にて GRAVITY ユーザー認証 → player ＆ ロビー挨拶反映 → hookLobbyNetworkEvents() 結線 → DM招待自動合流（先行待機室起動＆失敗時安全復帰）→ AgentSDK 有無に応じたロビー／ソロ起動分岐および公開ルーム初回自動更新を実装
 *
 * Tier 4 起動モジュール：GRAVITY認証・DM招待自動合流（Auto-Join）・EntryShield制御・ソロ/マルチ起動オーケストレーター
 */

import {
  PlatformDetector,
  escapeHTML
} from './constants.js?v=1';

import {
  gameState,
  player
} from './world_state.js?v=1';

import { NetworkManager } from './network.js?v=1';
import {
  hookLobbyNetworkEvents,
  refreshPublicRooms
} from './net_lobby_hooks.js?v=1';
import { Danmaku } from './danmaku.js?v=1';
import { Menu } from './menu.js?v=1';

/* ============================================================================
 * 1. 定数・内部ガード
 * ========================================================================== */

/** DM招待ルームID問い合わせのハング防止タイムアウト（ms） */
const ROOM_ID_QUERY_TIMEOUT_MS = 2500;

/** 起動シーケンスの多重実行防止フラグ */
let isBootSequenceRunning = false;

/* ============================================================================
 * 2. 最前面通信保護オーバーレイ（EntryShield：backdrop-filter 不使用）
 * ========================================================================== */

export const EntryShield = {
  el: null,
  titleEl: null,
  subEl: null,

  /**
   * #entry-shield 要素を安全に取得または生成（多重生成・ラバーバンド完全防止）
   */
  ensure() {
    if (typeof document === 'undefined' || !document.body) return;

    if (!this.el || !this.el.parentNode) {
      const existing = document.getElementById('entry-shield');
      if (existing) {
        this.el = existing;
      } else {
        // インライン回転アニメーション定義（style.js 適用前でも単独動作可能）
        if (!document.getElementById('bomber-entry-shield-keyframes') && document.head) {
          const st = document.createElement('style');
          st.id = 'bomber-entry-shield-keyframes';
          st.textContent = '@keyframes bomberEntrySpin { to { transform: rotate(360deg); } }';
          document.head.appendChild(st);
        }

        const overlay = document.createElement('div');
        overlay.id = 'entry-shield';
        overlay.className = 'is-hidden';
        overlay.style.cssText =
          'display:none;position:fixed;inset:0;z-index:9990;' +
          'background-color:rgba(7,18,15,0.88);' +
          'flex-direction:column;align-items:center;justify-content:center;' +
          'padding:24px;text-align:center;color:#f8fafc;' +
          'pointer-events:auto;touch-action:none;overscroll-behavior:none;';

        overlay.innerHTML =
          '<div style="width:42px;height:42px;border-radius:9999px;' +
            'border:3px solid rgba(56,189,248,0.22);border-top-color:#38bdf8;' +
            'animation:bomberEntrySpin 0.85s linear infinite;margin-bottom:14px;" aria-hidden="true"></div>' +
          '<div id="entry-shield-title" style="font-size:15px;font-weight:900;color:#38bdf8;letter-spacing:0.08em;">CONNECTING...</div>' +
          '<div id="entry-shield-sub" style="font-size:12px;font-weight:700;color:#cbd5e1;margin-top:6px;">通信処理中...</div>';

        // iOS ラバーバンドスクロール完全遮断
        overlay.addEventListener('touchmove', (e) => {
          if (e.cancelable) e.preventDefault();
          e.stopPropagation();
        }, { passive: false });

        document.body.appendChild(overlay);
        this.el = overlay;
      }
    }

    this.titleEl = document.getElementById('entry-shield-title');
    this.subEl = document.getElementById('entry-shield-sub');
  },

  /**
   * 通信保護シールドを表示
   * @param {string} [title='CONNECTING...']
   * @param {string} [sub='通信処理中...']
   */
  show(title = 'CONNECTING...', sub = '通信処理中...') {
    this.ensure();
    if (this.titleEl) this.titleEl.textContent = String(title || 'CONNECTING...');
    if (this.subEl) this.subEl.textContent = String(sub || '');
    if (this.el) {
      this.el.classList.remove('is-hidden');
      this.el.style.display = 'flex';
    }
  },

  /**
   * 通信保護シールドを非表示
   */
  hide() {
    if (!this.el && typeof document !== 'undefined') {
      this.el = document.getElementById('entry-shield');
    }
    if (this.el) {
      this.el.classList.add('is-hidden');
      this.el.style.display = 'none';
    }
  }
};

if (typeof window !== 'undefined') {
  window.EntryShield = EntryShield;
}

/* ============================================================================
 * 3. ロビー挨拶安全更新 ＆ DM招待ルームID検知ヘルパー
 * ========================================================================== */

/**
 * ロビー画面のユーザー挨拶テキストを XSS 安全に更新
 * @param {string} userName
 */
export function updateLobbyGreeting(userName) {
  if (typeof document === 'undefined') return;
  const greetingEl = document.getElementById('lobby-greeting');
  if (!greetingEl) return;

  const trimmed = String(userName || '').trim();
  if (trimmed && trimmed !== 'あなた') {
    greetingEl.innerHTML = `ようこそ <strong style="color:#fde047;">${escapeHTML(trimmed)}</strong> さん`;
  } else {
    greetingEl.textContent = 'ソロ攻略 または 最大4人マルチ対戦を選べます';
  }
}

/**
 * GRAVITY DM招待リンク等から渡されたルームIDを安全に検知（型揺らぎ吸収＋2500msタイムアウト）
 * @returns {Promise<string>} 検知されたルームID（未招待時は空文字）
 */
export async function detectInvitedRoomId() {
  if (
    typeof window === 'undefined' ||
    !window.AgentSDK ||
    !window.AgentSDK.room ||
    typeof window.AgentSDK.room.getRoomId !== 'function'
  ) {
    return '';
  }

  try {
    const queryPromise = window.AgentSDK.room.getRoomId();
    const timeoutPromise = new Promise((resolve) => {
      window.setTimeout(() => resolve(null), ROOM_ID_QUERY_TIMEOUT_MS);
    });
    const res = await Promise.race([queryPromise, timeoutPromise]);
    if (!res) return '';

    const rawId =
      (res.room_id ?? res.roomId) ??
      (res.data && (res.data.room_id ?? res.data.roomId));

    if (rawId === undefined || rawId === null) return '';
    const clean = String(rawId).trim();
    if (!clean || clean === '0' || clean === 'null' || clean === 'undefined') {
      return '';
    }
    return clean;
  } catch (err) {
    console.warn('[Boot] detectInvitedRoomId error:', err);
    return '';
  }
}

/* ============================================================================
 * 4. 初期起動 ＆ DM招待自動合流 ＆ ソロ/マルチ分岐オーケストレーター
 * ========================================================================== */

/**
 * ゲーム初期起動シーケンスを実行する
 * 1) GRAVITY ユーザー認証（名前・内部user_id・アバター）＆ロビー挨拶・メニュー同期
 * 2) ロビー／待機室ネットワーク操作の安全バインド（hookLobbyNetworkEvents）
 * 3) DM招待リンク（getRoomId）検知時の先行待機室起動＆自動合流（Auto-Join）
 * 4) 通常起動時のマルチ対応ロビー表示（または非SDK環境でのソロ起動待機分岐）
 *
 * @param {{
 *   showLobby?: () => void,
 *   showWaitingRoom?: (roomId: string) => void,
 *   showSoloTitle?: () => void,
 *   onHostStartMatch?: (info: {seed: number, hostSlot: number, isLateJoin: boolean}) => void,
 *   getPhase?: () => string
 * }} [ctx={}]
 * @returns {Promise<{mode: 'multi'|'lobby'|'solo', autoJoined: boolean, roomId?: string}>}
 */
export async function runBootSequence(ctx = {}) {
  if (isBootSequenceRunning) {
    return { mode: 'lobby', autoJoined: false };
  }
  isBootSequenceRunning = true;

  const showLobbyFn = typeof ctx.showLobby === 'function'
    ? ctx.showLobby
    : () => {
        if (typeof window !== 'undefined' && window.UIController && typeof window.UIController.showLobby === 'function') {
          window.UIController.showLobby();
        }
      };

  const showWaitingRoomFn = typeof ctx.showWaitingRoom === 'function'
    ? ctx.showWaitingRoom
    : (roomId) => {
        if (typeof window !== 'undefined' && window.UIController && typeof window.UIController.showWaitingRoom === 'function') {
          window.UIController.showWaitingRoom(roomId);
        }
      };

  const showSoloTitleFn = typeof ctx.showSoloTitle === 'function' ? ctx.showSoloTitle : null;
  const getPhaseFn = typeof ctx.getPhase === 'function' ? ctx.getPhase : () => gameState.phase;

  try {
    // 1) GRAVITY ユーザー認証＆ローカルプレイヤー情報同期
    const userInfo = await NetworkManager.init();
    if (userInfo) {
      if (userInfo.name && userInfo.name !== 'あなた') {
        player.name = userInfo.name;
      }
      if (userInfo.user_id) {
        player.userId = userInfo.user_id;
      }
      if (userInfo.portrait) {
        player.portrait = userInfo.portrait;
      }
    }

    updateLobbyGreeting(player.name);
    Menu.updateParticipants(NetworkManager.slots);

    // 2) ロビー・待機室ボタンへ安全タップ＆1秒デバウンスを一括結線
    hookLobbyNetworkEvents({
      showShield: (title, sub) => EntryShield.show(title, sub),
      hideShield: () => EntryShield.hide(),
      showWaitingRoom: showWaitingRoomFn,
      showLobby: showLobbyFn,
      onHostStartMatch: ctx.onHostStartMatch
    });

    // 3) GRAVITY DM招待リンク / ルームID検知による自動合流（Auto-Join）
    const targetRoomId = await detectInvitedRoomId();
    if (targetRoomId) {
      const shortId = targetRoomId.length > 5 ? targetRoomId.slice(-5) : targetRoomId;
      console.info(`[Boot] DM invite detected. Auto-joining Room #${targetRoomId}`);

      // 先行待機室起動 ＆ シールド表示
      EntryShield.show(`ROOM #${shortId}`, '招待ルームへ合流中...');
      showWaitingRoomFn(targetRoomId);

      const joinRes = await NetworkManager.joinRoom(targetRoomId);
      EntryShield.hide();

      if (joinRes && joinRes.success) {
        if (getPhaseFn() !== 'playing') {
          showWaitingRoomFn(targetRoomId);
        }
        return { mode: 'multi', autoJoined: true, roomId: targetRoomId };
      }

      console.warn('[Boot] Auto-join failed. Falling back to lobby.');
      Danmaku.push('エラー', (joinRes && joinRes.msg) || '招待ルームへ入室できませんでした', '#f43f5e', true);
      showLobbyFn();
      refreshPublicRooms(true).catch(() => {});
      return { mode: 'lobby', autoJoined: false };
    }

    // 4) 通常起動分岐：マルチ対応ロビー（AgentSDK 利用可能時または showSoloTitle 未指定時）
    const canShowMultiLobby = Boolean(PlatformDetector.hasAgentSDK || NetworkManager.isSDKAvailable || !showSoloTitleFn);
    if (canShowMultiLobby) {
      showLobbyFn();
      if (NetworkManager.isSDKAvailable) {
        refreshPublicRooms(true).catch(() => {});
      }
      return { mode: 'lobby', autoJoined: false };
    }

    showSoloTitleFn();
    return { mode: 'solo', autoJoined: false };
  } catch (err) {
    console.warn('[Boot] runBootSequence error:', err);
    EntryShield.hide();
    showLobbyFn();
    return { mode: 'lobby', autoJoined: false };
  } finally {
    EntryShield.hide();
    isBootSequenceRunning = false;
  }
}