/**
 * input.js
 * @version v2.2 (Smart Diagonal Assist: Wide ±26-Deg Cardinal Sector, ±6-Deg Hysteresis Corner Pre-Turn & Primary-Axis Dot Feedback - Phase G4)
 * @changes
 *   - 仮想ジョイスティックの方向変換を従来の軸別デッドゾーン（±0.14 ≒ ±8°）から、ボンバーマン専用「角度3ゾーン＋ヒステリシス制御」へ刷新
 *   - 上下左右の中心から ±26°（合計 52° 幅）のワイド純4方向セクター（副軸 0）を導入し、片手親指の自然な傾きによる直進中の誤曲がりを 0% 化
 *   - 斜めコーナー予約ゾーン（26°〜64°）へ 45° 境界の ±6° ヒステリシス（39° / 51°・180°急反転は遊び 0° で即反応）および副軸曲がり予約出力（0.50 × mag）を導入し、45° 境界チャタリングを撲滅しつつ physics.js (Phase G5) の先行角曲がり・100%フルスピード滑走と連携
 *   - ジョグ操作時の4方向ドット点灯（setJogDotsState）を確定した主軸方向ベースへ更新し、現在の主進行方向を直感的にフィードバック
 *   - 上記斜めスマート補正以外のフリー位置動的アンカー追従（26px）・UI除外・ゼロリフローGPU translate3d・A/Bボタン独立3指追跡・幽霊タッチ自己修復・PCキーボード操作・中断安全キャンセルは v2.1 のまま 100% 維持
 *
 * @history
 *   - v2.1 (Phase V9): 固定 #jog-zone 依存を撤廃し、画面全域フリー位置フローティング仮想ジョイスティック（動的アンカー 26px 追従・UI除外・GPU translate3d ゼロリフロー）へ刷新
 *   - v2.0 (Phase 18): 縦型スクロールボンバーマン用 固定中心ソフト追従ジョグ（±12px）・爆弾A/リモコンB独立マルチタッチ・PCキーボード入力・テキスト入力非干渉＆デバッグ展開遮断・resetInputState() を実装
 *
 * Tier 4 入力モジュール：iOS WebKit 最適化マルチタッチ入力・ジェスチャー遮断・安全キャンセル制御
 */

import { clamp, safeFinite } from './constants.js?v=1';
import {
  gameState,
  inputState,
  viewportState,
  resetInputFields
} from './world_state.js?v=1';
import {
  uiRefs,
  setJogDotsState,
  isDebugPanelOpen
} from './dom_ui.js?v=1';

/* ============================================================================
 * 1. 定数・内部ステート・ジョグ寸法キャッシュ（ドラッグ中リフロー撲滅：第7章 7.4）
 * ========================================================================== */

/** フローティング仮想ジョグの円形デッドゾーン・動的アンカー追従半径（片手親指最適化） */
const JOG_DEADZONE_PX = 4.0;
const JOG_VISUAL_MAX_RADIUS_PX = 26.0;
const JOG_EFFECTIVE_RADIUS_PX = 22.0;

/** ボンバーマン専用 斜めスマート補正定数（ワイド純4方向 ±26°・45°境界ヒステリシス ±6°・副軸予約比 0.50） */
const JOG_CARDINAL_HALF_ANGLE_DEG = 26.0;
const JOG_HYSTERESIS_DEG = 6.0;
const JOG_SECONDARY_RATIO = 0.50;
const RAD_TO_DEG = 180 / Math.PI;

/** フローティングジョグ開始を除外する UI 要素セレクタ（ボタン・モーダル・メニュー・入力欄） */
const FLOATING_JOG_EXCLUDE_SELECTOR =
  '#btn-bomb, #btn-remote, #utility-dock, #btn-debug, #debug-panel, ' +
  '#menu-overlay, #bottom-sheet, #overlay-modal, #lobby-overlay, #waiting-overlay, #entry-shield, ' +
  'button, [role="button"], input, textarea, a';

/** タッチ直後のゴーストマウスイベント遮断窓（ms） */
const GHOST_MOUSE_GUARD_MS = 550;

/** 二重初期化防止フラグ */
let isInputInitialized = false;

/** 最後にタッチイベントを受け取った時刻（ゴーストマウス抑止用） */
let lastTouchTimeMs = 0;

/** 各操作系の独立アクティブ追跡ID（単一指追跡・マルチタッチ干渉防止） */
let jogTouchId = null;
let jogMouseActive = false;
let bombTouchId = null;
let bombMouseActive = false;
let remoteTouchId = null;
let remoteMouseActive = false;

/** フローティングジョグの動的アンカー中心座標（CSS px）・現在方向出力・ヒステリシス主軸保持 */
let jogAnchorX = 0;
let jogAnchorY = 0;
let jogMoveX = 0;
let jogMoveY = 0;
/** 現在ロックされている主軸（'x' | 'y' | null：45°境界チャタリング抑止用・180°反転には遊び 0°） */
let jogPrimaryAxis = null;

/** ジョグ寸法キャッシュ（リサイズ時および未初期化時のみ更新・毎タッチ同期リフロー撤廃） */
const jogMetricsCache = {
  baseSize: 92,
  halfBase: 46,
  knobSize: 40,
  visualMaxRadius: JOG_VISUAL_MAX_RADIUS_PX,
  effectiveRadius: JOG_EFFECTIVE_RADIUS_PX,
  valid: false
};

/** PC 確認用キーボード押下状態 */
const keyPressedMap = Object.create(null);

/* ============================================================================
 * 2. 内部ヘルパー（プレイ可否・UI除外判定・ゴーストマウス判定・方向合成）
 * ========================================================================== */

/**
 * 現在ゲーム操作を受け付けて良い状態か判定（第3章 3.4：開始待機・デバッグ展開時の進行停止原則）
 * @returns {boolean}
 */
function canAcceptGameplayInput() {
  return !gameState.isWaitingStart && gameState.phase === 'playing' && !isDebugPanelOpen();
}

/**
 * タッチ直後のゴーストマウスイベントかを判定
 * @returns {boolean}
 */
function isGhostMouseEvent() {
  return (Date.now() - lastTouchTimeMs) < GHOST_MOUSE_GUARD_MS;
}

/**
 * テキスト入力要素へフォーカス中か判定（チャット入力時のキーボード奪取防止）
 * @returns {boolean}
 */
function isTextInputFocused() {
  const active = document.activeElement;
  if (!active) return false;
  const tag = active.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || active.isContentEditable === true;
}

/**
 * 指定ターゲット／座標がフローティングジョグの開始除外対象（固定ボタン・メニュー・HUD上端等）かを判定
 * @param {EventTarget|null} target
 * @param {number} clientY
 * @returns {boolean} 除外対象なら true
 */
function shouldIgnoreFloatingJogStart(target, clientY) {
  const hudGuardBottom = safeFinite(viewportState.topOccPx, 82) + 4;
  if (safeFinite(clientY, 0) < hudGuardBottom) {
    return true;
  }
  if (target && typeof target.closest === 'function') {
    if (target.closest(FLOATING_JOG_EXCLUDE_SELECTOR)) {
      return true;
    }
  }
  return false;
}

/**
 * 仮想ジョグ値とキーボード値から最終的な inputState.moveX / moveY と4方向ドット表示を同期
 */
function syncDirectionalInput() {
  if (!canAcceptGameplayInput()) {
    inputState.moveX = 0;
    inputState.moveY = 0;
    setJogDotsState(0, 0);
    return;
  }

  let mx = 0;
  let my = 0;
  const usingJog = jogTouchId !== null || jogMouseActive;

  if (usingJog) {
    mx = jogMoveX;
    my = jogMoveY;
  } else {
    if (keyPressedMap.ArrowLeft || keyPressedMap.KeyA) mx -= 1;
    if (keyPressedMap.ArrowRight || keyPressedMap.KeyD) mx += 1;
    if (keyPressedMap.ArrowUp || keyPressedMap.KeyW) my += 1;
    if (keyPressedMap.ArrowDown || keyPressedMap.KeyS) my -= 1;
  }

  inputState.moveX = clamp(safeFinite(mx, 0), -1, 1);
  inputState.moveY = clamp(safeFinite(my, 0), -1, 1);

  // ジョグ操作時は確定した主軸ドットを明瞭に点灯させ、指先と主進行方向の一致感を高める
  if (usingJog) {
    if (jogPrimaryAxis === 'x') {
      setJogDotsState(inputState.moveX, 0);
    } else if (jogPrimaryAxis === 'y') {
      setJogDotsState(0, inputState.moveY);
    } else {
      setJogDotsState(0, 0);
    }
  } else {
    setJogDotsState(inputState.moveX, inputState.moveY);
  }
}

/* ============================================================================
 * 3. ジョグ寸法キャッシュ更新（リサイズ時のみ計測・ドラッグ中同期リフロー 0 回）
 * ========================================================================== */

/**
 * フローティング仮想ジョグのベース／ノブ寸法および有効半径キャッシュを更新する
 * ※リサイズ時（updateLayout 完了後）およびキャッシュ未初期化時のみ呼び出し、通常タッチ・ドラッグ中は一切呼ばない
 */
export function refreshInputRects() {
  const baseEl = uiRefs.jogBase;
  const knobEl = uiRefs.jogKnob;

  const baseSize = (baseEl && baseEl.offsetWidth > 0) ? baseEl.offsetWidth : 92;
  const knobSize = (knobEl && knobEl.offsetWidth > 0) ? knobEl.offsetWidth : 40;
  const rawMaxRadius = Math.max(20, (baseSize - knobSize) * 0.5 + 4);
  const visualMaxRadius = Math.min(JOG_VISUAL_MAX_RADIUS_PX, rawMaxRadius);
  const effectiveRadius = Math.max(
    JOG_DEADZONE_PX + 8,
    Math.min(JOG_EFFECTIVE_RADIUS_PX, visualMaxRadius - 2.0)
  );

  jogMetricsCache.baseSize = baseSize;
  jogMetricsCache.halfBase = baseSize * 0.5;
  jogMetricsCache.knobSize = knobSize;
  jogMetricsCache.visualMaxRadius = visualMaxRadius;
  jogMetricsCache.effectiveRadius = effectiveRadius;
  jogMetricsCache.valid = true;
}

/* ============================================================================
 * 4. フローティング仮想ジョグ操作（動的アンカー 26px 追従・斜めスマート補正・GPU translate3d 専用）
 * ========================================================================== */

/**
 * ジョグの見た目（ベース表示・ノブ位置・4方向ドット）を待機非表示状態へ戻す
 * @param {boolean} [parkOffscreen=false] true で完全に画面外へ退避（resetInputState 用）
 */
function resetJogVisual(parkOffscreen = false) {
  if (uiRefs.jogBase) {
    uiRefs.jogBase.classList.remove('is-active');
    if (parkOffscreen) {
      uiRefs.jogBase.style.transform = 'translate3d(-9999px, -9999px, 0)';
    }
  }
  if (uiRefs.jogKnob) {
    uiRefs.jogKnob.style.transform = 'translate3d(-50%, -50%, 0)';
  }
  setJogDotsState(0, 0);
}

/**
 * 動的アンカー座標 (jogAnchorX, jogAnchorY) を GPU translate3d でベース要素へ反映（リフローゼロ）
 */
function applyJogBaseTransform() {
  if (!uiRefs.jogBase) return;
  const bx = Math.round((jogAnchorX - jogMetricsCache.halfBase) * 10) / 10;
  const by = Math.round((jogAnchorY - jogMetricsCache.halfBase) * 10) / 10;
  uiRefs.jogBase.style.transform = `translate3d(${bx}px, ${by}px, 0)`;
}

/**
 * 動的アンカー基準で方向・強度（斜めスマート補正）およびベース追従を計算適用（同期リフロー 0 回）
 * - ① 円形デッドゾーン (4.0px) 判定
 * - ② 完全リニア強度正規化 (mag: 0..1)
 * - ③ 第1象限折りたたみ角度 qAngle ∈ [0°, 90°] による3ゾーン判定：
 *      - qAngle <= 26°  : ワイド純水平セクター（副軸 0・親指ブレ完全吸収）
 *      - qAngle >= 64°  : ワイド純垂直セクター（副軸 0・親指ブレ完全吸収）
 *      - 26° < qAngle < 64° : 斜めコーナー予約ゾーン（±6° ヒステリシスで主軸 1.0×mag、副軸 0.50×mag・180°急反転は遊び 0°）
 * @param {number} clientX
 * @param {number} clientY
 */
function updateJogFromClientPoint(clientX, clientY) {
  const visualMaxRadius = jogMetricsCache.visualMaxRadius;
  const effectiveRadius = jogMetricsCache.effectiveRadius;
  const safeClientX = safeFinite(clientX, jogAnchorX);
  const safeClientY = safeFinite(clientY, jogAnchorY);

  let dx = safeClientX - jogAnchorX;
  let dy = safeClientY - jogAnchorY;
  let dist = Math.hypot(dx, dy);

  // 動的アンカー追従：指が visualMaxRadius(26px) を超えた分だけアンカー中心を指へ滑らか追従（4px戻しで即反転）
  if (dist > visualMaxRadius && dist > 0.0001) {
    const excess = dist - visualMaxRadius;
    const invDistShift = 1 / dist;
    const vw = Math.max(1, safeFinite(viewportState.w, 390));
    const vh = Math.max(1, safeFinite(viewportState.h, 844));
    const topGuardY = safeFinite(viewportState.topOccPx, 82) + 4;

    jogAnchorX = clamp(jogAnchorX + dx * invDistShift * excess, 0, vw);
    jogAnchorY = clamp(jogAnchorY + dy * invDistShift * excess, topGuardY, vh);

    dx = safeClientX - jogAnchorX;
    dy = safeClientY - jogAnchorY;
    dist = Math.hypot(dx, dy);
  }

  applyJogBaseTransform();

  // ノブの視覚位置（ベース中心からの相対座標を visualMaxRadius 内へクランプ描画）
  let knobDx = dx;
  let knobDy = dy;
  if (dist > visualMaxRadius && dist > 0.0001) {
    const scale = visualMaxRadius / dist;
    knobDx *= scale;
    knobDy *= scale;
  }

  if (uiRefs.jogKnob) {
    const rdx = Math.round(knobDx * 10) / 10;
    const rdy = Math.round(knobDy * 10) / 10;
    uiRefs.jogKnob.style.transform = `translate3d(calc(-50% + ${rdx}px), calc(-50% + ${rdy}px), 0)`;
  }

  // 斜めスマート補正パイプライン
  if (dist <= JOG_DEADZONE_PX) {
    jogPrimaryAxis = null;
    jogMoveX = 0;
    jogMoveY = 0;
  } else {
    const effectiveSpan = Math.max(1, effectiveRadius - JOG_DEADZONE_PX);
    const clampedDist = Math.min(dist, effectiveRadius);
    const mag = clamp((clampedDist - JOG_DEADZONE_PX) / effectiveSpan, 0, 1);

    const nx = dx;
    const ny = -dy; // 上方向が +1
    const signX = nx >= 0 ? 1 : -1;
    const signY = ny >= 0 ? 1 : -1;
    const qAngleDeg = Math.atan2(Math.abs(ny), Math.abs(nx)) * RAD_TO_DEG;

    if (qAngleDeg <= JOG_CARDINAL_HALF_ANGLE_DEG) {
      // ワイド純水平セクター（左右 ±26°）：副軸完全ゼロで直進ブレを防止
      jogPrimaryAxis = 'x';
      jogMoveX = clamp(signX * mag, -1, 1);
      jogMoveY = 0;
    } else if (qAngleDeg >= (90.0 - JOG_CARDINAL_HALF_ANGLE_DEG)) {
      // ワイド純垂直セクター（上下 ±26°）：副軸完全ゼロで直進ブレを防止
      jogPrimaryAxis = 'y';
      jogMoveX = 0;
      jogMoveY = clamp(signY * mag, -1, 1);
    } else {
      // 斜めコーナー予約ゾーン（26°〜64°）：45°境界 ±6° ヒステリシスで主軸決定（180°反転は signX/signY 即時反映で遊び 0°）
      if (jogPrimaryAxis === 'x') {
        if (qAngleDeg > (45.0 + JOG_HYSTERESIS_DEG)) {
          jogPrimaryAxis = 'y';
        }
      } else if (jogPrimaryAxis === 'y') {
        if (qAngleDeg < (45.0 - JOG_HYSTERESIS_DEG)) {
          jogPrimaryAxis = 'x';
        }
      } else {
        jogPrimaryAxis = qAngleDeg <= 45.0 ? 'x' : 'y';
      }

      if (jogPrimaryAxis === 'x') {
        jogMoveX = clamp(signX * mag, -1, 1);
        jogMoveY = clamp(signY * JOG_SECONDARY_RATIO * mag, -1, 1);
      } else {
        jogMoveX = clamp(signX * JOG_SECONDARY_RATIO * mag, -1, 1);
        jogMoveY = clamp(signY * mag, -1, 1);
      }
    }
  }

  syncDirectionalInput();
}

/**
 * フローティング仮想ジョグの開始処理（触れた座標を原点に即出現・初期 dist=0 で誤移動ゼロ）
 * @param {number} clientX
 * @param {number} clientY
 */
function beginJogAt(clientX, clientY) {
  if (!jogMetricsCache.valid) {
    refreshInputRects();
  }
  jogAnchorX = safeFinite(clientX, 0);
  jogAnchorY = safeFinite(clientY, 0);
  jogPrimaryAxis = null;
  jogMoveX = 0;
  jogMoveY = 0;

  applyJogBaseTransform();
  if (uiRefs.jogKnob) {
    uiRefs.jogKnob.style.transform = 'translate3d(-50%, -50%, 0)';
  }
  if (uiRefs.jogBase) {
    uiRefs.jogBase.classList.add('is-active');
  }
  syncDirectionalInput();
}

/**
 * 仮想ジョグの安全キャンセル／終了（誤入力・固着をゼロ化）
 */
function cancelJog() {
  jogTouchId = null;
  jogMouseActive = false;
  jogPrimaryAxis = null;
  jogMoveX = 0;
  jogMoveY = 0;
  resetJogVisual(false);
  syncDirectionalInput();
}

/* ============================================================================
 * 5. 爆弾設置（A）＆ リモコン起爆（B）ボタン操作（独立指追跡・中断安全キャンセル）
 * ========================================================================== */

/**
 * Aボタン（爆弾設置）押下開始
 */
function pressBomb() {
  if (!canAcceptGameplayInput()) return;
  if (uiRefs.btnBomb) uiRefs.btnBomb.classList.add('pressed');
  inputState.bombPressed = true;
  inputState.bombHeld = true;
}

/**
 * Aボタン（爆弾設置）通常離脱
 */
function releaseBomb() {
  bombTouchId = null;
  bombMouseActive = false;
  if (uiRefs.btnBomb) uiRefs.btnBomb.classList.remove('pressed');
  inputState.bombHeld = false;
}

/**
 * Aボタン（爆弾設置）安全キャンセル（touchcancel / blur 時に先行予約も即破棄）
 */
function cancelBomb() {
  bombTouchId = null;
  bombMouseActive = false;
  if (uiRefs.btnBomb) uiRefs.btnBomb.classList.remove('pressed');
  inputState.bombHeld = false;
  inputState.bombPressed = false;
}

/**
 * Bボタン（リモコン起爆）押下開始
 */
function pressRemote() {
  if (!canAcceptGameplayInput()) return;
  if (uiRefs.btnRemote) uiRefs.btnRemote.classList.add('pressed');
  inputState.remotePressed = true;
  inputState.remoteHeld = true;
}

/**
 * Bボタン（リモコン起爆）通常離脱
 */
function releaseRemote() {
  remoteTouchId = null;
  remoteMouseActive = false;
  if (uiRefs.btnRemote) uiRefs.btnRemote.classList.remove('pressed');
  inputState.remoteHeld = false;
}

/**
 * Bボタン（リモコン起爆）安全キャンセル（touchcancel / blur 時に遅れ暴発を 0% に遮断）
 */
function cancelRemote() {
  remoteTouchId = null;
  remoteMouseActive = false;
  if (uiRefs.btnRemote) uiRefs.btnRemote.classList.remove('pressed');
  inputState.remoteHeld = false;
  inputState.remotePressed = false;
}

/* ============================================================================
 * 6. 一括状態リセット（resetInputState：第7章 7.4 必須規格）
 * ========================================================================== */

/**
 * すべてのタッチ追跡ID・マウス状態・キーボード状態・視覚状態・先行予約を完全初期化する
 * リトライ・ステージ遷移・ゲームオーバー・メニュー／デバッグ展開・リサイズ・BG離脱時に呼び出す
 */
export function resetInputState() {
  jogTouchId = null;
  jogMouseActive = false;
  jogPrimaryAxis = null;
  jogMoveX = 0;
  jogMoveY = 0;

  bombTouchId = null;
  bombMouseActive = false;
  remoteTouchId = null;
  remoteMouseActive = false;

  for (const code in keyPressedMap) {
    keyPressedMap[code] = false;
  }

  resetInputFields();
  resetJogVisual(true);
  if (uiRefs.btnBomb) uiRefs.btnBomb.classList.remove('pressed');
  if (uiRefs.btnRemote) uiRefs.btnRemote.classList.remove('pressed');
}

/* ============================================================================
 * 7. iPhone 誤拡大・長押し・300ms ダブルタップ遮断（第7章 7.1 厳守）
 * ========================================================================== */

/**
 * iOS WebKit の不要ジェスチャー（ピンチ・長押しコンテキスト・300ms ダブルタップ拡大）を遮断
 * ※ button, [role="button"], input, textarea, canvas は必ず除外して UI・連打競合を防ぐ
 */
function bindIOSGestureMask() {
  const prevent = (e) => {
    if (e && e.cancelable) e.preventDefault();
  };

  document.addEventListener('gesturestart', prevent, { passive: false });
  document.addEventListener('gesturechange', prevent, { passive: false });
  document.addEventListener('gestureend', prevent, { passive: false });
  window.addEventListener('contextmenu', prevent, { passive: false });

  let lastTouchEndAt = 0;
  document.addEventListener('touchend', (e) => {
    const now = Date.now();
    const target = e.target && typeof e.target.closest === 'function' ? e.target : null;
    if (
      now - lastTouchEndAt <= 300 &&
      (!target || !target.closest('button, [role="button"], input, textarea, canvas'))
    ) {
      if (e.cancelable) e.preventDefault();
    }
    lastTouchEndAt = now;
  }, { passive: false });
}

/* ============================================================================
 * 8. フローティング仮想ジョグ・アクションボタン・キーボード・フェイルセーフ一括バインド
 * ========================================================================== */

/**
 * TouchList 内から指定 identifier の Touch を高速検索
 * @param {TouchList|null|undefined} touchList
 * @param {number|null} id
 * @returns {Touch|null}
 */
function findTouchById(touchList, id) {
  if (!touchList || id === null) return null;
  for (let i = 0; i < touchList.length; i++) {
    if (touchList[i].identifier === id) {
      return touchList[i];
    }
  }
  return null;
}

/**
 * 画面全域フリー位置フローティング仮想ジョグ（#app-root バブリング段階）へ単一指追跡タッチ＆マウスをバインド
 * ※audio.js の復帰キャプチャ（window capture:true）および各ボタン（stopPropagation）と完全非干渉
 */
function bindJogControls() {
  const root = uiRefs.appRoot;
  if (!root) return;

  root.addEventListener('touchstart', (e) => {
    lastTouchTimeMs = Date.now();
    if (!canAcceptGameplayInput()) return;

    // 単一操作指追跡＋幽霊タッチ ID 自己修復（画面上に存在しない ID は自動解放して新規タッチを受理）
    if (jogTouchId !== null) {
      if (findTouchById(e.touches, jogTouchId)) return;
      cancelJog();
    }
    if (!e.changedTouches || e.changedTouches.length === 0) return;

    // A/Bボタン追跡中以外の最初の有効タッチを選出（除外UI・HUD上端は完全スキップ）
    let picked = null;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const cand = e.changedTouches[i];
      if (cand.identifier === bombTouchId || cand.identifier === remoteTouchId) continue;
      if (shouldIgnoreFloatingJogStart(cand.target || e.target, cand.clientY)) continue;
      picked = cand;
      break;
    }
    if (!picked) return;

    if (e.cancelable) e.preventDefault();
    jogTouchId = picked.identifier;
    beginJogAt(picked.clientX, picked.clientY);
  }, { passive: false });

  root.addEventListener('touchmove', (e) => {
    if (jogTouchId === null) return;
    const t = findTouchById(e.changedTouches, jogTouchId);
    if (!t) return;
    if (e.cancelable) e.preventDefault();
    updateJogFromClientPoint(t.clientX, t.clientY);
  }, { passive: false });

  root.addEventListener('touchend', (e) => {
    lastTouchTimeMs = Date.now();
    if (jogTouchId === null) return;
    const t = findTouchById(e.changedTouches, jogTouchId);
    if (!t) return;
    if (e.cancelable) e.preventDefault();
    cancelJog();
  }, { passive: false });

  root.addEventListener('touchcancel', (e) => {
    lastTouchTimeMs = Date.now();
    if (jogTouchId === null) return;
    const t = findTouchById(e.changedTouches, jogTouchId);
    if (!t) return;
    cancelJog();
  }, { passive: true });

  // PC ブラウザ確認用マウス操作（除外UI・HUD上端では開始しない）
  root.addEventListener('mousedown', (e) => {
    if (isGhostMouseEvent() || e.button !== 0) return;
    if (!canAcceptGameplayInput()) return;
    if (shouldIgnoreFloatingJogStart(e.target, e.clientY)) return;
    e.preventDefault();
    jogMouseActive = true;
    beginJogAt(e.clientX, e.clientY);
  });

  window.addEventListener('mousemove', (e) => {
    if (!jogMouseActive) return;
    if (e.buttons === 0) {
      cancelJog();
      return;
    }
    updateJogFromClientPoint(e.clientX, e.clientY);
  });

  window.addEventListener('mouseup', () => {
    if (jogMouseActive) {
      cancelJog();
    }
  });
}

/**
 * 爆弾設置（A）＆ リモコン起爆（B）ボタンへ独立指IDマルチタッチ＆マウスイベントをバインド（幽霊タッチ ID 自己修復付）
 */
function bindActionButtons() {
  const btnBomb = uiRefs.btnBomb;
  const btnRemote = uiRefs.btnRemote;

  if (btnBomb) {
    btnBomb.addEventListener('touchstart', (e) => {
      lastTouchTimeMs = Date.now();
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      if (!canAcceptGameplayInput()) return;
      if (bombTouchId !== null) {
        if (findTouchById(e.touches, bombTouchId)) return;
        cancelBomb();
      }
      if (!e.changedTouches || e.changedTouches.length === 0) return;
      bombTouchId = e.changedTouches[0].identifier;
      pressBomb();
    }, { passive: false });

    btnBomb.addEventListener('touchend', (e) => {
      lastTouchTimeMs = Date.now();
      if (bombTouchId === null) return;
      if (!findTouchById(e.changedTouches, bombTouchId)) return;
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      releaseBomb();
    }, { passive: false });

    btnBomb.addEventListener('touchcancel', (e) => {
      lastTouchTimeMs = Date.now();
      if (bombTouchId === null) return;
      if (!findTouchById(e.changedTouches, bombTouchId)) return;
      e.stopPropagation();
      cancelBomb();
    }, { passive: true });

    btnBomb.addEventListener('mousedown', (e) => {
      if (isGhostMouseEvent() || e.button !== 0) return;
      if (!canAcceptGameplayInput()) return;
      e.preventDefault();
      e.stopPropagation();
      bombMouseActive = true;
      pressBomb();
    });
  }

  if (btnRemote) {
    btnRemote.addEventListener('touchstart', (e) => {
      lastTouchTimeMs = Date.now();
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      if (!canAcceptGameplayInput()) return;
      if (remoteTouchId !== null) {
        if (findTouchById(e.touches, remoteTouchId)) return;
        cancelRemote();
      }
      if (!e.changedTouches || e.changedTouches.length === 0) return;
      remoteTouchId = e.changedTouches[0].identifier;
      pressRemote();
    }, { passive: false });

    btnRemote.addEventListener('touchend', (e) => {
      lastTouchTimeMs = Date.now();
      if (remoteTouchId === null) return;
      if (!findTouchById(e.changedTouches, remoteTouchId)) return;
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      releaseRemote();
    }, { passive: false });

    btnRemote.addEventListener('touchcancel', (e) => {
      lastTouchTimeMs = Date.now();
      if (remoteTouchId === null) return;
      if (!findTouchById(e.changedTouches, remoteTouchId)) return;
      e.stopPropagation();
      cancelRemote();
    }, { passive: true });

    btnRemote.addEventListener('mousedown', (e) => {
      if (isGhostMouseEvent() || e.button !== 0) return;
      if (!canAcceptGameplayInput()) return;
      e.preventDefault();
      e.stopPropagation();
      remoteMouseActive = true;
      pressRemote();
    });
  }

  // マウスボタン枠外離脱フェイルセーフ
  window.addEventListener('mouseup', () => {
    if (bombMouseActive) releaseBomb();
    if (remoteMouseActive) releaseRemote();
  });
}

/**
 * PC 確認用キーボード入力バインド（INPUT/TEXTAREA フォーカス中は完全非干渉）
 */
function bindKeyboardControls() {
  window.addEventListener('keydown', (e) => {
    if (isTextInputFocused()) return;

    const code = e.code;
    if (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space'
    ) {
      if (e.cancelable) e.preventDefault();
    }

    if (!canAcceptGameplayInput()) return;

    if (!keyPressedMap[code]) {
      if (code === 'Space' || code === 'KeyZ' || code === 'KeyJ') {
        inputState.bombPressed = true;
        inputState.bombHeld = true;
      } else if (code === 'KeyX' || code === 'KeyK' || code === 'ShiftLeft' || code === 'ShiftRight') {
        inputState.remotePressed = true;
        inputState.remoteHeld = true;
      }
    }

    keyPressedMap[code] = true;
    syncDirectionalInput();
  });

  window.addEventListener('keyup', (e) => {
    const code = e.code;
    keyPressedMap[code] = false;
    if (code === 'Space' || code === 'KeyZ' || code === 'KeyJ') {
      inputState.bombHeld = false;
    } else if (code === 'KeyX' || code === 'KeyK' || code === 'ShiftLeft' || code === 'ShiftRight') {
      inputState.remoteHeld = false;
    }
    syncDirectionalInput();
  });
}

/**
 * グローバル安全キャンセル＆フェイルセーフ監視（通知・アプリ切替・指0本検出で固着/誤発射根絶）
 */
function bindGlobalCancelFailsafes() {
  // 画面外で指を離した場合の個別指ID追尾解放（バブリング段階で受け、操作ボタン側の preventDefault を妨害しない）
  window.addEventListener('touchend', (e) => {
    lastTouchTimeMs = Date.now();
    if (jogTouchId !== null && findTouchById(e.changedTouches, jogTouchId)) {
      cancelJog();
    }
    if (bombTouchId !== null && findTouchById(e.changedTouches, bombTouchId)) {
      releaseBomb();
    }
    if (remoteTouchId !== null && findTouchById(e.changedTouches, remoteTouchId)) {
      releaseRemote();
    }
    // 画面上の指が 0 本になった瞬間の完全安全解放
    if (!e.touches || e.touches.length === 0) {
      if (jogTouchId !== null) cancelJog();
      if (bombTouchId !== null) releaseBomb();
      if (remoteTouchId !== null) releaseRemote();
    }
  }, { passive: true, capture: false });

  // 操作中断イベント（touchcancel）は必ず誤発射しない専用キャンセルへ委譲（バブリング段階）
  window.addEventListener('touchcancel', (e) => {
    lastTouchTimeMs = Date.now();
    if (jogTouchId !== null && findTouchById(e.changedTouches, jogTouchId)) {
      cancelJog();
    }
    if (bombTouchId !== null && findTouchById(e.changedTouches, bombTouchId)) {
      cancelBomb();
    }
    if (remoteTouchId !== null && findTouchById(e.changedTouches, remoteTouchId)) {
      cancelRemote();
    }
    if (!e.touches || e.touches.length === 0) {
      cancelJog();
      cancelBomb();
      cancelRemote();
    }
  }, { passive: true, capture: false });

  // アプリ切替・通知割り込み・タブ非表示時は全入力を安全キャンセル（誤発射ゼロ）
  window.addEventListener('blur', resetInputState);
  window.addEventListener('pagehide', resetInputState);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      resetInputState();
    }
  });
}

/* ============================================================================
 * 9. 公開初期化 API（main.js から mountDOM() 完了後に1回だけ呼び出し）
 * ========================================================================== */

/**
 * 全入力制御・iOS ジェスチャーマスク・ジョグ寸法キャッシュを単一登録で初期化する
 */
export function initInput() {
  if (isInputInitialized) return;
  isInputInitialized = true;

  bindIOSGestureMask();
  bindJogControls();
  bindActionButtons();
  bindKeyboardControls();
  bindGlobalCancelFailsafes();
  refreshInputRects();
}