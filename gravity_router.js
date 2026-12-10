/**
 * gravity_router.js
 * @version v2.0 (Singleton Hidden-Iframe Kick, 800ms Debounce & Safe DOM Guard - Phase 5)
 * @changes
 *   - 800ms の連打デバウンス（_lastKickTime）を追加し、短時間連続タップによる多重ネイティブ遷移を防止
 *   - シングルトン非表示 iframe（#gravity-deeplink-frame）方式へ刷新し、既存フレームが残存している場合は生成前に確実に除去
 *   - document.body 不在時ガードおよび try/catch 例外防護を追加し、1000ms 後の破棄を iframe.parentNode 基準の安全削除へ統一
 *
 * Tier 2 機構モジュール：GRAVITY 内部ネイティブルーティング（slme://internal 安全起動）
 */

/* ============================================================================
 * 1. 定数
 * ========================================================================== */

/** 連続タップによる多重起動を防ぐデバウンス間隔（ms） */
const ROUTER_DEBOUNCE_MS = 800;

/** シングルトン非表示 iframe の一意 DOM ID */
const DEEPLINK_IFRAME_ID = 'gravity-deeplink-frame';

/** ネイティブ捕捉後の非表示 iframe 安全破棄遅延（ms） */
const IFRAME_CLEANUP_DELAY_MS = 1000;

/* ============================================================================
 * 2. GRAVITY ネイティブ画面安全起動ルーター（404黒画面クラッシュ3大対策準拠）
 * ========================================================================== */

/**
 * GRAVITY 内部ネイティブ画面安全起動ルーター
 * ※呼び出し元トリガーは必ず <div role="button"> ＋ e.stopPropagation() のみ（preventDefault 禁止）とする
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