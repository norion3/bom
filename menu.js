/**
 * menu.js
 * @version v2.1 (Inline Merge of gravity_router.js with Full GravityRouter Export Compatibility - Refactor Phase RF14)
 * @changes
 *   - 単独95行ファイルだった gravity_router.js (v2.0) の GRAVITY ネイティブ画面安全起動ルーター（ROUTER_DEBOUNCE_MS / DEEPLINK_IFRAME_ID / IFRAME_CLEANUP_DELAY_MS / GravityRouter）をロジック無改変で menu.js 内部へ結合し、外部参照互換の export const GravityRouter を維持（HTTP リクエスト 1 本削減）
 *   - 上記 gravity_router.js 結合およびヘッダー来歴以外のボトムシートメニュー（CHAT / CUSTOM / PLAYERS / CREATOR）・ゼロ絵文字SVG・4色ロボット着せ替え・チャット弾幕・参加者一覧・いいね誘導アンカー・ネイティブ遷移バインドの全ロジックは v2.0 のまま 100% 維持
 *
 * @history
 *   - v2.0 (Phase 16): 縦型スクロールボンバーマン用ボトムシートメニュー（4色ロボット着せ替え・リスタート・ゼロ絵文字SVG・チャット定型8種＆自由入力15文字・参加者一覧・製作者リンク・強制クローズ forceClose・開閉コールバック）を実装
 *
 * Tier 4 UIモジュール：ボトムシートメニュー（CHAT / CUSTOM / PLAYERS / CREATOR）・いいね誘導アンカー・GRAVITY ネイティブルーティング管理
 */

import {
  CREATOR_MAIN_INTERNAL_UID,
  CREATOR_SUB_INTERNAL_UID,
  ROBOT_COLORS,
  ROBOT_COLOR_CSS,
  MAX_PLAYERS,
  CHAT_MAX_CHARS,
  escapeHTML,
  truncateEmojiSafe,
  clamp,
  safeFinite
} from './constants.js?v=1';

import {
  gameState,
  players,
  player
} from './world_state.js?v=1';

import { sound } from './audio.js?v=1';
import { Danmaku } from './danmaku.js?v=1';

/* ============================================================================
 * 0. GRAVITY 内部ネイティブ画面安全起動ルーター（旧 gravity_router.js v2.0 統合）
 *    ※呼び出し元トリガーは必ず <div role="button"> ＋ e.stopPropagation() のみ（preventDefault 禁止）とする
 * ========================================================================== */

/** 連続タップによる多重起動を防ぐデバウンス間隔（ms） */
const ROUTER_DEBOUNCE_MS = 800;

/** シングルトン非表示 iframe の一意 DOM ID */
const DEEPLINK_IFRAME_ID = 'gravity-deeplink-frame';

/** ネイティブ捕捉後の非表示 iframe 安全破棄遅延（ms） */
const IFRAME_CLEANUP_DELAY_MS = 1000;

/**
 * GRAVITY 内部ネイティブ画面安全起動ルーター（404黒画面クラッシュ3大対策準拠）
 */
export const GravityRouter = {
  /** 最終キック時刻（ms） */
  _lastKickTime: 0,

  /**
   * 指定された内部 user_id のプロフィール画面をアプリ内ネイティブで開く
   * @param {string|number} internalUid GRAVITY システム内部の真の user_id（表示用 Gravity ID は不可）
   * @returns {boolean} 実際にキックを実行した場合 true
   */
  openProfile(internalUid) {
    if (typeof document === 'undefined' || !document.body) return false;

    const now = Date.now();
    if (now - this._lastKickTime < ROUTER_DEBOUNCE_MS) return false;

    if (
      internalUid === null ||
      internalUid === undefined ||
      internalUid === 'local_user' ||
      internalUid === 'null'
    ) {
      return false;
    }

    // 真の内部 user_id から数字のみを厳格抽出
    const cleanId = String(internalUid).replace(/[^0-9]/g, '');
    if (!cleanId) return false;

    this._lastKickTime = now;

    try {
      const paramObj = {
        uid: Number(cleanId),
        selectedIndex: 0,
        web_url: `https://www.gravity.place/user/${cleanId}`,
        s: 'web',
        b: 'user'
      };
      const innerUrl = `usercenter?0=${encodeURIComponent(JSON.stringify(paramObj))}`;
      const deepLink = `slme://internal?type=5&ani=1&url=${encodeURIComponent(innerUrl)}`;

      // シングルトン非表示 iframe キック方式（既存フレームがあれば先行除去）
      const existing = document.getElementById(DEEPLINK_IFRAME_ID);
      if (existing && existing.parentNode) {
        existing.parentNode.removeChild(existing);
      }

      const iframe = document.createElement('iframe');
      iframe.id = DEEPLINK_IFRAME_ID;
      iframe.style.cssText =
        'position:absolute;width:0;height:0;opacity:0;pointer-events:none;border:none;display:none;';
      iframe.src = deepLink;
      document.body.appendChild(iframe);

      // ネイティブ捕捉後に安全に DOM から破棄（メモリリーク防止）
      window.setTimeout(() => {
        if (iframe.parentNode) {
          iframe.parentNode.removeChild(iframe);
        }
      }, IFRAME_CLEANUP_DELAY_MS);

      return true;
    } catch (err) {
      console.warn('[GravityRouter] openProfile failed:', err);
      return false;
    }
  }
};

/* ============================================================================
 * 1. 自前 SVG アイコン ＆ 安全タップ補助ヘルパー（絵文字完全不使用）
 * ========================================================================== */

const SVG_EXTERNAL_ARROW =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" style="display:block;pointer-events:none;">' +
    '<line x1="7" y1="17" x2="17" y2="7"></line>' +
    '<polyline points="7 7 17 7 17 17"></polyline>' +
  '</svg>';

const SVG_PLUS_ICON =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" style="display:block;pointer-events:none;">' +
    '<line x1="12" y1="5" x2="12" y2="19"></line>' +
    '<line x1="5" y1="12" x2="19" y2="12"></line>' +
  '</svg>';

/**
 * メニュー内一般UIボタン用の安全タップバインド（350ms二重発火防止・touchstart伝播遮断・pressed演出）
 * ※ネイティブ遷移リンク（slme://internal）には使用せず、click + stopPropagation() のみを使用する
 * @param {HTMLElement|null} el
 * @param {() => void} handler
 */
function bindMenuSafeTap(el, handler) {
  if (!el || el._bomberMenuTapBound) return;
  el._bomberMenuTapBound = true;

  let touchActive = false;
  let startX = 0;
  let startY = 0;
  let lastFireMs = 0;

  const fire = () => {
    const now = Date.now();
    if (now - lastFireMs < 260) return;
    lastFireMs = now;
    if (typeof handler === 'function') handler();
  };

  el.addEventListener('touchstart', (e) => {
    e.stopPropagation();
    const t = e.changedTouches && e.changedTouches[0];
    if (t) {
      touchActive = true;
      startX = t.clientX;
      startY = t.clientY;
    }
    el.classList.add('pressed');
  }, { passive: true });

  el.addEventListener('touchmove', (e) => {
    e.stopPropagation();
    if (!touchActive) return;
    const t = e.changedTouches && e.changedTouches[0];
    if (t && Math.hypot(t.clientX - startX, t.clientY - startY) > 24) {
      touchActive = false;
      el.classList.remove('pressed');
    }
  }, { passive: true });

  el.addEventListener('touchend', (e) => {
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
    el.classList.remove('pressed');
    if (touchActive) {
      touchActive = false;
      fire();
    }
  }, { passive: false });

  el.addEventListener('touchcancel', (e) => {
    e.stopPropagation();
    touchActive = false;
    el.classList.remove('pressed');
  }, { passive: true });

  el.addEventListener('mousedown', (e) => {
    e.stopPropagation();
    el.classList.add('pressed');
  });

  el.addEventListener('mouseup', (e) => {
    e.stopPropagation();
    el.classList.remove('pressed');
  });

  el.addEventListener('mouseleave', (e) => {
    e.stopPropagation();
    el.classList.remove('pressed');
  });

  el.addEventListener('click', (e) => {
    e.stopPropagation();
    el.classList.remove('pressed');
    fire();
  });
}

/* ============================================================================
 * 2. ボトムシートメニューマネージャー（MenuManager）
 * ========================================================================== */

export class MenuManager {
  constructor() {
    this.isOpen = false;
    this.currentTab = 'chat'; // 'chat' | 'custom' | 'players' | 'creator'
    this.selectedColorIdx = 0;

    /** コールバック群（Tier 4 main.js から注入） */
    this.onColorChange = null;  // (colorIdx: number) => void
    this.onRestart = null;      // () => void
    this.onChatSend = null;     // (cleanText: string) => void
    this.onOpenChange = null;   // (isOpen: boolean) => void
    this.onInputBlur = null;    // () => void

    /** 閉じアニメーション待機タイマー（排他管理） */
    this._closeTimerId = null;

    /** 参加者一覧 DOM 差分キャッシュ署名 */
    this._lastParticipantSignature = '';

    /** 多重初期化防止フラグ */
    this._initialized = false;
  }

  /**
   * ボトムシートメニューを初期化し全イベントをバインド
   * @param {{
   *   onColorChange?: (colorIdx: number) => void,
   *   onRestart?: () => void,
   *   onChatSend?: (text: string) => void,
   *   onOpenChange?: (isOpen: boolean) => void,
   *   onInputBlur?: () => void
   * }} [options]
   */
  init(options = {}) {
    if (typeof options === 'function') {
      // 後方互換：単一コールバック渡しにも対応
      this.onColorChange = options;
    } else if (options && typeof options === 'object') {
      this.onColorChange = typeof options.onColorChange === 'function' ? options.onColorChange : null;
      this.onRestart = typeof options.onRestart === 'function' ? options.onRestart : null;
      this.onChatSend = typeof options.onChatSend === 'function' ? options.onChatSend : null;
      this.onOpenChange = typeof options.onOpenChange === 'function' ? options.onOpenChange : null;
      this.onInputBlur = typeof options.onInputBlur === 'function' ? options.onInputBlur : null;
    }

    if (this._initialized || typeof document === 'undefined') {
      this.syncColorSelectionUI(player ? player.colorIdx : 0);
      return;
    }
    this._initialized = true;

    const btnMenu = document.getElementById('btn-menu');
    const btnClose = document.getElementById('btn-close-menu');
    const overlay = document.getElementById('menu-overlay');
    const sheet = document.getElementById('bottom-sheet');

    if (btnMenu) {
      bindMenuSafeTap(btnMenu, () => {
        sound.playUiTap();
        this.toggle();
      });
    }

    if (btnClose) {
      bindMenuSafeTap(btnClose, () => {
        sound.playUiTap();
        this.close();
      });
    }

    // メニュー外（背景オーバーレイ）タップで即クローズ＆余白ドラッグのラバーバンド完全遮断
    if (overlay) {
      let lastDismissMs = 0;
      const handleOverlayDismiss = (e) => {
        if (e.target !== overlay) return;
        if (e.cancelable) e.preventDefault();
        e.stopPropagation();
        const now = Date.now();
        if (now - lastDismissMs < 260) return;
        lastDismissMs = now;
        this.close();
      };

      overlay.addEventListener('click', handleOverlayDismiss);
      overlay.addEventListener('touchend', handleOverlayDismiss, { passive: false });
      overlay.addEventListener('touchmove', (e) => {
        if (e.target === overlay) {
          if (e.cancelable) e.preventDefault();
          e.stopPropagation();
        }
      }, { passive: false });
    }

    // ボトムシート内部の操作がオーバーレイ背景へ貫通して誤閉塞するのを完全ガード
    if (sheet) {
      const stopBubble = (e) => {
        e.stopPropagation();
      };
      sheet.addEventListener('click', stopBubble);
      sheet.addEventListener('touchstart', stopBubble, { passive: true });
      sheet.addEventListener('touchend', stopBubble, { passive: true });
      sheet.addEventListener('touchmove', stopBubble, { passive: true });
    }

    this.selectedColorIdx = clamp(Math.floor(safeFinite(player && player.colorIdx, 0)), 0, ROBOT_COLORS.length - 1);

    this.bindTabs();
    this.bindChatChips();
    this.bindChatInput();
    this.bindCustomPicker();
    this.bindRestartButton();
    this.bindCreatorLinks();
    this.syncColorSelectionUI(this.selectedColorIdx);
    this.updateParticipants();
  }

  /**
   * メニュー開閉トグル
   */
  toggle() {
    if (this.isOpen) {
      this.close();
    } else {
      this.open();
    }
  }

  /**
   * ボトムシートメニューを展開
   */
  open() {
    if (this._closeTimerId !== null) {
      window.clearTimeout(this._closeTimerId);
      this._closeTimerId = null;
    }

    this.isOpen = true;
    this.syncColorSelectionUI(player ? player.colorIdx : this.selectedColorIdx);
    this.syncRestartVisibility();
    this.updateParticipants();

    const overlay = document.getElementById('menu-overlay');
    const sheet = document.getElementById('bottom-sheet');

    if (overlay) {
      overlay.style.display = 'block';
      overlay.style.pointerEvents = 'auto';
    }
    if (sheet) {
      window.requestAnimationFrame(() => {
        if (this.isOpen) {
          sheet.classList.add('open');
        }
      });
    }

    // 「製作者」タブが開かれたまま再展開された場合はいいね誘導アンカーも同期表示
    const likeAnchor = document.getElementById('like-guide-anchor');
    if (likeAnchor) {
      likeAnchor.classList.toggle('show', this.currentTab === 'creator');
    }

    if (this.onOpenChange) {
      this.onOpenChange(true);
    }
  }

  /**
   * ボトムシートメニューを閉じる（閉じアニメーション競合防止ガード付き）
   */
  close() {
    const wasOpen = this.isOpen;
    this.isOpen = false;

    const inputEl = document.getElementById('chat-input-text');
    if (inputEl && document.activeElement === inputEl) {
      inputEl.blur();
    }

    const sheet = document.getElementById('bottom-sheet');
    const overlay = document.getElementById('menu-overlay');
    const likeAnchor = document.getElementById('like-guide-anchor');

    if (sheet) sheet.classList.remove('open');
    if (likeAnchor) likeAnchor.classList.remove('show');

    if (this._closeTimerId !== null) {
      window.clearTimeout(this._closeTimerId);
    }
    this._closeTimerId = window.setTimeout(() => {
      this._closeTimerId = null;
      if (!this.isOpen && overlay) {
        overlay.style.display = 'none';
        overlay.style.pointerEvents = 'none';
      }
    }, 280);

    if (wasOpen && this.onOpenChange) {
      this.onOpenChange(false);
    }
  }

  /**
   * 状態遷移（ミス・クリア・ゲームオーバー・リスタート等）時の即時強制クローズ
   */
  forceClose() {
    const wasOpen = this.isOpen;
    this.isOpen = false;

    if (this._closeTimerId !== null) {
      window.clearTimeout(this._closeTimerId);
      this._closeTimerId = null;
    }

    const inputEl = document.getElementById('chat-input-text');
    if (inputEl && document.activeElement === inputEl) {
      inputEl.blur();
    }

    const sheet = document.getElementById('bottom-sheet');
    const overlay = document.getElementById('menu-overlay');
    const likeAnchor = document.getElementById('like-guide-anchor');

    if (sheet) sheet.classList.remove('open');
    if (likeAnchor) likeAnchor.classList.remove('show');
    if (overlay) {
      overlay.style.display = 'none';
      overlay.style.pointerEvents = 'none';
    }

    if (wasOpen && this.onOpenChange) {
      this.onOpenChange(false);
    }
  }

  /**
   * タブ切替（chat / custom / players / creator）
   * @param {'chat'|'custom'|'players'|'creator'} tabName
   */
  switchTab(tabName) {
    this.currentTab = tabName;

    const tabs = document.querySelectorAll('.sheet-tab-btn');
    for (let i = 0; i < tabs.length; i++) {
      tabs[i].classList.toggle('active', tabs[i].dataset.tab === tabName);
    }

    const panes = document.querySelectorAll('.sheet-tab-content');
    for (let i = 0; i < panes.length; i++) {
      panes[i].style.display = panes[i].id === `tab-pane-${tabName}` ? 'block' : 'none';
    }

    if (tabName === 'players') {
      this.updateParticipants();
    } else if (tabName === 'custom') {
      this.syncColorSelectionUI(player ? player.colorIdx : this.selectedColorIdx);
      this.syncRestartVisibility();
    }

    // 「製作者」タブ展開中のみ、右上公式 […] 直下に分離型いいね誘導アンカーを表示
    const likeAnchor = document.getElementById('like-guide-anchor');
    if (likeAnchor) {
      likeAnchor.classList.toggle('show', this.isOpen && tabName === 'creator');
    }
  }

  bindTabs() {
    const tabs = document.querySelectorAll('.sheet-tab-btn');
    for (let i = 0; i < tabs.length; i++) {
      const tab = tabs[i];
      bindMenuSafeTap(tab, () => {
        sound.playUiTap();
        const targetTab = tab.dataset.tab || 'chat';
        this.switchTab(targetTab);
      });
    }
  }

  /**
   * 現在の自機バッジカラー（4色パレット連動）を解決
   * @returns {string}
   */
  _resolveMyBadgeColor() {
    const idx = clamp(
      Math.floor(safeFinite(player ? player.colorIdx : this.selectedColorIdx, 0)),
      0,
      ROBOT_COLOR_CSS.length - 1
    );
    return ROBOT_COLOR_CSS[idx] || '#38bdf8';
  }

  /**
   * 現在の自機表示名を解決
   * @returns {string}
   */
  _resolveMyDisplayName() {
    if (typeof window !== 'undefined' && typeof window.GRAVITY_USER_NAME === 'string' && window.GRAVITY_USER_NAME.trim()) {
      return window.GRAVITY_USER_NAME.trim();
    }
    if (player && typeof player.name === 'string' && player.name.trim()) {
      return player.name.trim();
    }
    return 'あなた';
  }

  /**
   * チャット1件を安全に送信（絵文字安全15文字カット・自画面弾幕単一発火・Stage B マルチ送信フック）
   * @param {string} rawText
   */
  _dispatchChatMessage(rawText) {
    const trimmed = String(rawText ?? '').trim();
    if (!trimmed) return;

    const cleanText = truncateEmojiSafe(trimmed, CHAT_MAX_CHARS);
    if (!cleanText) return;

    const myName = this._resolveMyDisplayName();
    const badgeColor = this._resolveMyBadgeColor();

    // 1) 自画面へカスタムカラーバッジで弾幕を単一発火
    Danmaku.push(myName, cleanText, badgeColor, false);
    sound.playChat();

    // 2) Stage B マルチプレイ送信フック（引数1個：cleanText のみで破損防止）
    if (this.onChatSend) {
      this.onChatSend(cleanText);
    } else if (
      typeof window !== 'undefined' &&
      window.NetworkManager &&
      window.NetworkManager.isMultiplayerActive &&
      typeof window.NetworkManager.queueChat === 'function'
    ) {
      window.NetworkManager.queueChat(cleanText);
    }
  }

  bindChatChips() {
    const chips = document.querySelectorAll('.chat-chip');
    for (let i = 0; i < chips.length; i++) {
      const chip = chips[i];
      bindMenuSafeTap(chip, () => {
        const text = (chip.textContent || '').trim();
        if (!text) return;
        this._dispatchChatMessage(text);
        this.close();
      });
    }
  }

  bindChatInput() {
    const inputEl = document.getElementById('chat-input-text');
    const btnSend = document.getElementById('btn-send-chat');

    const submit = () => {
      if (!inputEl) return;
      const text = inputEl.value.trim();
      if (!text) return;
      this._dispatchChatMessage(text);
      inputEl.value = '';
      inputEl.blur();
      this.close();
    };

    if (btnSend) {
      bindMenuSafeTap(btnSend, submit);
    }

    if (inputEl && !inputEl._bomberInputBound) {
      inputEl._bomberInputBound = true;
      inputEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          submit();
        }
      });

      // iOS キーボード展開後のスクロールズレを blur 時に完全復帰（第7章 7.2 / 第10章 10.4 準拠）
      inputEl.addEventListener('blur', () => {
        window.setTimeout(() => {
          window.scrollTo(0, 0);
          if (this.onInputBlur) {
            this.onInputBlur();
          }
        }, 60);
      });
    }
  }

  /**
   * CUSTOMタブの4色ロボットボタン選択状態を同期
   * @param {number} colorIdx 0..3
   */
  syncColorSelectionUI(colorIdx) {
    const safeIdx = clamp(Math.floor(safeFinite(colorIdx, 0)), 0, ROBOT_COLORS.length - 1);
    this.selectedColorIdx = safeIdx;
    const colorBtns = document.querySelectorAll('.custom-color-btn');
    for (let i = 0; i < colorBtns.length; i++) {
      const btnIdx = Number(colorBtns[i].dataset.colorIdx);
      colorBtns[i].classList.toggle('selected', btnIdx === safeIdx);
    }
  }

  bindCustomPicker() {
    const colorBtns = document.querySelectorAll('.custom-color-btn');
    for (let i = 0; i < colorBtns.length; i++) {
      const btn = colorBtns[i];
      bindMenuSafeTap(btn, () => {
        const nextIdx = clamp(Number(btn.dataset.colorIdx) || 0, 0, ROBOT_COLORS.length - 1);
        this.syncColorSelectionUI(nextIdx);
        sound.playUiTap();
        if (this.onColorChange) {
          this.onColorChange(nextIdx);
        }
        this.updateParticipants();
      });
    }
  }

  /**
   * メニュー内リスタートボタンの表示制御（ソロプレイ時のみ表示、Stage B マルチ時は非表示）
   */
  syncRestartVisibility() {
    const btnRestart = document.getElementById('btn-menu-restart');
    if (!btnRestart) return;
    const isMulti = gameState.mode === 'multi';
    btnRestart.style.display = isMulti ? 'none' : 'block';
  }

  bindRestartButton() {
    const btnRestart = document.getElementById('btn-menu-restart');
    if (!btnRestart) return;
    bindMenuSafeTap(btnRestart, () => {
      if (gameState.mode === 'multi') return;
      sound.playUiTap();
      this.forceClose();
      if (this.onRestart) {
        this.onRestart();
      }
    });
  }

  /**
   * 製作者プロフィール遷移リンクのバインド
   * ※第2章 2.3 絶対厳守：<div role="button"> に対し click + e.stopPropagation() のみ（preventDefault 禁止）
   */
  bindCreatorLinks() {
    const linkCreator = document.getElementById('link-creator-profile');
    const linkDev = document.getElementById('link-dev-news');

    if (linkCreator && !linkCreator._bomberLinkBound) {
      linkCreator._bomberLinkBound = true;
      linkCreator.addEventListener('click', (e) => {
        e.stopPropagation();
        GravityRouter.openProfile(CREATOR_MAIN_INTERNAL_UID);
      });
    }

    if (linkDev && !linkDev._bomberLinkBound) {
      linkDev._bomberLinkBound = true;
      linkDev.addEventListener('click', (e) => {
        e.stopPropagation();
        GravityRouter.openProfile(CREATOR_SUB_INTERNAL_UID);
      });
    }
  }

  /**
   * プレイヤ一覧タブの更新（ソロ時＝自機1行 / Stage B マルチ時＝最大4スロット・XSS完全防護・絵文字0）
   * @param {Array<object>|null} [externalSlots=null]
   */
  updateParticipants(externalSlots = null) {
    const listContainer = document.getElementById('participants-list');
    const countSpan = document.getElementById('players-tab-count');
    if (!listContainer) return;

    const netMgr = (typeof window !== 'undefined' && window.NetworkManager) ? window.NetworkManager : null;
    const isMulti = Boolean(gameState.mode === 'multi' || (netMgr && netMgr.isMultiplayerActive));
    const targetSlotCount = isMulti ? MAX_PLAYERS : 1;

    const slotsSource = Array.isArray(externalSlots)
      ? externalSlots
      : ((netMgr && Array.isArray(netMgr.slots)) ? netMgr.slots : players);

    let humanCount = 0;
    if (isMulti) {
      for (let i = 0; i < MAX_PLAYERS; i++) {
        const s = slotsSource[i];
        if (s && !s.isAI && s.active !== false) {
          humanCount++;
        }
      }
      if (humanCount === 0) humanCount = 1;
    } else {
      humanCount = 1;
    }

    // タブ人数バッジのみ差分更新（タブ内の自前SVGアイコンを壊さない）
    if (countSpan) {
      const nextCountText = isMulti ? `(${humanCount}/${MAX_PLAYERS})` : '(1/1)';
      if (countSpan.textContent !== nextCountText) {
        countSpan.textContent = nextCountText;
      }
    }

    const mySlot = netMgr ? safeFinite(netMgr.mySlot, 0) : 0;
    const isNetHost = netMgr ? Boolean(netMgr.isHost) : false;
    const myColorIdx = clamp(Math.floor(safeFinite(player ? player.colorIdx : this.selectedColorIdx, 0)), 0, ROBOT_COLORS.length - 1);
    const myName = this._resolveMyDisplayName();

    // 差分署名による不要DOM再構築スキップ
    let sig = `m:${isMulti}_ms:${mySlot}_h:${isNetHost}_mc:${myColorIdx}_mn:${myName}`;
    for (let i = 0; i < targetSlotCount; i++) {
      const s = slotsSource[i];
      if (!s) {
        sig += '|empty';
      } else {
        const cIdx = Number.isFinite(s.colorIdx) ? s.colorIdx : i;
        sig += `|${i}:${s.userId || ''}:${s.name || ''}:${s.portrait || ''}:${cIdx}:${Boolean(s.isAI)}:${Boolean(s.isHost)}`;
      }
    }

    if (sig === this._lastParticipantSignature && listContainer.children.length === targetSlotCount) {
      return;
    }
    this._lastParticipantSignature = sig;
    listContainer.innerHTML = '';

    for (let i = 0; i < targetSlotCount; i++) {
      const s = slotsSource[i] || null;
      const isAssigned = isMulti ? Boolean(s && !s.isAI) : true;
      const isMe = isMulti ? (isAssigned && i === mySlot) : true;

      const isCurrentHost = isMulti && isAssigned && (
        isMe ? isNetHost : Boolean(s && s.isHost)
      );

      const colorIdx = isMe
        ? myColorIdx
        : clamp(Math.floor(safeFinite(s && s.colorIdx, i)), 0, ROBOT_COLORS.length - 1);
      const slotColor = ROBOT_COLOR_CSS[colorIdx] || ROBOT_COLOR_CSS[0];

      const rawName = isMe
        ? myName
        : (isAssigned ? ((s && s.name) || `プレイヤ ${i + 1}`) : `プレイヤ ${i + 1} (空き枠)`);
      const safeName = escapeHTML(rawName);
      const initialChar = escapeHTML(Array.from(rawName)[0] || 'P');

      const portraitUrl = isAssigned && s && typeof s.portrait === 'string' ? s.portrait.trim() : '';
      const targetUid = isAssigned && s && s.userId ? String(s.userId).trim() : '';
      const canOpenProfile = Boolean(
        isAssigned &&
        targetUid &&
        targetUid !== 'local_user' &&
        targetUid !== 'null' &&
        /^[0-9]+$/.test(targetUid.replace(/[^0-9]/g, ''))
      );

      const row = document.createElement('div');
      row.className = 'participant-row';
      if (canOpenProfile) {
        row.setAttribute('role', 'button');
        row.style.cursor = 'pointer';
      } else {
        row.style.cursor = 'default';
      }
      if (!isAssigned) {
        row.style.opacity = '0.62';
      }

      const avatarHtml = portraitUrl
        ? `<img src="${escapeHTML(portraitUrl)}" alt="Avatar" style="width:34px;height:34px;border-radius:50%;object-fit:cover;border:2px solid ${slotColor};flex-shrink:0;">`
        : `<div class="participant-avatar" style="background-color:${isAssigned ? slotColor : 'rgba(255,255,255,0.08)'};border:2px solid ${isAssigned ? slotColor : 'rgba(56,189,248,0.38)'};color:${isAssigned ? '#ffffff' : '#38bdf8'};">${isAssigned ? initialChar : SVG_PLUS_ICON}</div>`;

      const meBadge = isMe
        ? '<span style="font-size:10px;font-weight:800;color:#38bdf8;margin-left:5px;flex-shrink:0;">(あなた)</span>'
        : '';

      const hostBadge = isCurrentHost
        ? '<span style="font-size:10px;font-weight:900;color:#fde047;background-color:rgba(250,204,21,0.18);border:1px solid rgba(250,204,21,0.52);padding:1px 5px;border-radius:4px;margin-left:6px;flex-shrink:0;">HOST</span>'
        : '';

      const statusDotColor = isAssigned ? '#34d399' : '#94a3b8';
      const statusLabel = isAssigned ? 'プレイ中' : '募集中';

      const rightArrow = canOpenProfile
        ? `<div style="color:#38bdf8;margin-left:6px;flex-shrink:0;">${SVG_EXTERNAL_ARROW}</div>`
        : '';

      row.innerHTML =
        avatarHtml +
        '<div class="participant-info">' +
          '<div class="participant-name" style="display:flex;align-items:center;">' +
            `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${safeName}</span>` +
            meBadge +
            hostBadge +
          '</div>' +
          `<div class="participant-status" style="display:flex;align-items:center;gap:5px;color:${statusDotColor};">` +
            `<span style="width:6px;height:6px;border-radius:50%;background-color:${statusDotColor};display:inline-block;flex-shrink:0;"></span>` +
            `<span>${statusLabel}</span>` +
          '</div>' +
        '</div>' +
        rightArrow;

      // 第2章 2.3 準拠：ネイティブプロフィール遷移は click + stopPropagation() のみ（preventDefault 禁止）
      if (canOpenProfile) {
        row.addEventListener('click', (e) => {
          e.stopPropagation();
          GravityRouter.openProfile(targetUid);
        });
      }

      listContainer.appendChild(row);
    }
  }
}

export const Menu = new MenuManager();