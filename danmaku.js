/**
 * danmaku.js
 * @version v2.0 (Vertical Bomberman High-Sky 4-Lane Danmaku Engine & Timer-Safe Cleanup - Phase 14)
 * @changes
 *   - 文字列エスケープ・絵文字安全クランプ・文字数上限・デフォルトカラーを constants.js?v=1（escapeHTML / truncateEmojiSafe / DANMAKU_NAME_MAX_CHARS / CHAT_MAX_CHARS / ROBOT_COLOR_CSS）へ統一
 *   - 各弾幕DOM要素の回収時にフォールバックタイマーを確実に clearTimeout() する cleanup() 管理と、clear() 時の全残存タイマー一括解除（activeCleanups）を追加し旧セッション誤発火・リークを完全防止
 *   - バッジ色の安全なHEX検証（sanitizeBadgeColor）を追加し、style属性インジェクションを防ぎつつ4色カスタムカラー連動（20%半透明背景＋40%ネオン発光）を適用
 *   - 高空セーフ帯4分散レーン（高さゆらぎ±4%・1400ms間隔）・800ms同一メッセージ重複排除フィルター・animationend＋6.8秒タイマー二重回収を継承
 *
 * Tier 4 UIモジュール：高空セーフ帯4レーン弾幕チャットエンジン（Stage A 先行実装・Stage B マルチ共用）
 */

import {
  ROBOT_COLOR_CSS,
  CHAT_MAX_CHARS,
  DANMAKU_NAME_MAX_CHARS,
  escapeHTML,
  truncateEmojiSafe
} from './constants.js?v=1';

/* ============================================================================
 * 1. 定数・カラー安全サニタイザー
 * ========================================================================== */

const DEFAULT_BADGE_COLOR = ROBOT_COLOR_CSS[0] || '#38bdf8';
const DEDUP_WINDOW_MS = 800;
const LANE_COOLDOWN_MS = 1400;
const FALLBACK_REMOVE_MS = 6800;

/**
 * バッジ色として安全な3桁または6桁HEXカラーのみを通過させる（不正文字列・XSS遮断）
 * @param {unknown} rawColor
 * @returns {string} 6桁小文字HEX（例: '#38bdf8'）
 */
function sanitizeBadgeColor(rawColor) {
  const s = String(rawColor || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) {
    return s.toLowerCase();
  }
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    const r = s[1];
    const g = s[2];
    const b = s[3];
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return DEFAULT_BADGE_COLOR;
}

/* ============================================================================
 * 2. 高空4レーン弾幕チャットマネージャー（DanmakuManager）
 * ========================================================================== */

export class DanmakuManager {
  constructor() {
    /** @type {HTMLElement|null} */
    this.container = null;

    // 高空セーフ帯（#danmaku-container: 16vh）内の4分散レーン（自機中央に絶対に被らない）
    this.lanes = [
      { baseTop: 6,  busyUntil: 0 },
      { baseTop: 28, busyUntil: 0 },
      { baseTop: 52, busyUntil: 0 },
      { baseTop: 74, busyUntil: 0 }
    ];

    /** 直近同一メッセージ重複排除キャッシュ (sender:text -> 有効期限ms) */
    this.recentMessages = new Map();

    /** 表示中弾幕の個別 cleanup() 関数集合（clear() 時にタイマーごと確実回収） */
    this.activeCleanups = new Set();
  }

  /**
   * 弾幕コンテナDOMを取得して初期化
   */
  init() {
    if (typeof document === 'undefined') return;
    this.container = document.getElementById('danmaku-container');
  }

  /**
   * セッション切替・リセット時の残存弾幕およびタイマー完全パージ
   */
  clear() {
    this.activeCleanups.forEach((fn) => {
      try {
        fn();
      } catch (_e) {}
    });
    this.activeCleanups.clear();

    if (this.container) {
      this.container.innerHTML = '';
    }
    const now = Date.now();
    for (let i = 0; i < this.lanes.length; i++) {
      this.lanes[i].busyUntil = now;
    }
    this.recentMessages.clear();
  }

  /**
   * 弾幕メッセージを投入する
   * @param {string} senderName 送信者名
   * @param {string} text メッセージ本文
   * @param {string} [badgeColor=DEFAULT_BADGE_COLOR] バッジカラー（HEX）
   * @param {boolean} [isSystem=false] システム通知フラグ
   */
  push(senderName, text, badgeColor = DEFAULT_BADGE_COLOR, isSystem = false) {
    if (!this.container && typeof document !== 'undefined') {
      this.container = document.getElementById('danmaku-container');
    }
    if (!this.container) return;

    const rawText = String(text ?? '').trim();
    if (!rawText) return;

    const now = Date.now();

    // 1) 直近同一メッセージ重複排除フィルター（800ms）
    const dedupKey = `${senderName}:${rawText}`;
    const expireTime = this.recentMessages.get(dedupKey);
    if (expireTime && now < expireTime) {
      return;
    }
    this.recentMessages.set(dedupKey, now + DEDUP_WINDOW_MS);

    if (this.recentMessages.size > 20) {
      this.recentMessages.forEach((exp, k) => {
        if (now >= exp) {
          this.recentMessages.delete(k);
        }
      });
    }

    // 2) 最も早く空くレーンを探索
    let selectedLane = this.lanes[0];
    let minBusy = this.lanes[0].busyUntil;
    for (let i = 1; i < this.lanes.length; i++) {
      if (this.lanes[i].busyUntil < minBusy) {
        minBusy = this.lanes[i].busyUntil;
        selectedLane = this.lanes[i];
      }
    }
    selectedLane.busyUntil = Math.max(now, selectedLane.busyUntil) + LANE_COOLDOWN_MS;

    // 高空セーフ帯をはみ出さない微小な高さゆらぎ（±2%）
    const jitter = (Math.random() - 0.5) * 4;
    const computedTopPercent = Math.max(4, Math.min(84, selectedLane.baseTop + jitter));

    const item = document.createElement('div');
    item.className = isSystem ? 'danmaku-item danmaku-system' : 'danmaku-item';
    item.style.top = `${computedTopPercent}%`;

    if (isSystem) {
      item.innerHTML = `<span class="danmaku-sys-text">${escapeHTML(rawText)}</span>`;
    } else {
      // 送信者名（最大8文字＋「…」）・本文（最大15文字）を絵文字サロゲートペア安全クランプ
      const senderChars = Array.from(String(senderName || ''));
      const safeSenderName = senderChars.length > DANMAKU_NAME_MAX_CHARS
        ? `${truncateEmojiSafe(senderName, DANMAKU_NAME_MAX_CHARS)}…`
        : (senderName || '');
      const safeContent = truncateEmojiSafe(rawText, CHAT_MAX_CHARS);

      const safeColor = sanitizeBadgeColor(badgeColor);
      const bgAlpha = `${safeColor}33`;
      const shadowGlow = `${safeColor}66`;

      item.innerHTML =
        `<span class="danmaku-badge" style="background-color:${bgAlpha};border-color:${safeColor};color:#ffffff;box-shadow:0 0 8px ${shadowGlow};">${escapeHTML(safeSenderName)}</span>` +
        `<span class="danmaku-content">${escapeHTML(safeContent)}</span>`;
    }

    // 3) animationend ＋ フォールバックタイマーの確実二重回収（タイマー残留ゼロ）
    let removed = false;
    let fallbackTimerId = null;

    const cleanup = () => {
      if (removed) return;
      removed = true;
      if (fallbackTimerId !== null) {
        window.clearTimeout(fallbackTimerId);
        fallbackTimerId = null;
      }
      this.activeCleanups.delete(cleanup);
      if (item.parentNode) {
        item.parentNode.removeChild(item);
      }
    };

    this.activeCleanups.add(cleanup);
    item.addEventListener('animationend', cleanup, { once: true });
    fallbackTimerId = window.setTimeout(cleanup, FALLBACK_REMOVE_MS);

    this.container.appendChild(item);
  }
}

export const Danmaku = new DanmakuManager();