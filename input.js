/**
 * input.js
 * @version v2.0 (Vertical Bomberman Fixed-Center Soft-Follow Jog, Bomb A / Remote B Independent Multi-Touch & Keyboard Controls - Phase 18)
 * @changes
 *   - 既存の固定中心＋ステートレス GPU transform ソフト追従ジョグ（±12px・追従シフト逆補正 refreshInputRects()・毎タッチ同期リフロー撤廃）・幽霊タッチ ID 自己修復・550ms ゴーストマウス遮断・iOS ジェスチャーマスク・中断安全キャンセルを完全継承
 *   - 右下アクションボタンの独立指追跡をジャンプ／パンチから Aボタン（爆弾設置 #btn-bomb：bombPressed / bombHeld）および Bボタン（リモコン起爆 #btn-remote：remotePressed / remoteHeld）へ刷新
 *   - PC 確認用キーボード入力（矢印/WASD で移動、Space/Z/J で爆弾設置、X/K/Shift でリモコン起爆）とテキスト入力フォーカス中（チャット入力等）の完全非干渉ガードおよびデバッグパネル展開中の入力遮断（!isDebugPanelOpen()）を実装
 *   - resetInputState() による全タッチ追跡ID・マウス状態・キーボード状態・ジョグ視覚・A/B ボタン押下表示の一括安全リセットを刷新
 *
 * Tier 4 入力モジュール：iOS WebKit 最適化マルチタッチ入力・ジェスチャー遮断・安全キャンセル制御
 */

import { clamp, safeFinite } from './constants.js?v=1';
import {
  gameState,
  inputState,
  resetInputFields
} from './world_state.js?v=1';
import {
  uiRefs,
  setJogDotsState,
  isDebugPanelOpen
} from './dom_ui.js?v=1';

/* ============================================================================
 * 1. 定数・内部ステート・Rect キャッシュ（ドラッグ中リフロー撲滅：第7章 7.4）
 * ========================================================================== */

/** 仮想ジョグの円形デッドゾーン（px）・軸別クロストークデッドゾーン・有効ストローク・GPU ソフト追従上限 */
const JOG_DEADZONE_PX = 4.0;
const JOG_AXIS_DEADZONE = 0.14;
const JOG_EFFECTIVE_MAX_PX = 28.0;
const JOG_EFFECTIVE_RATIO = 0.70;
const JOG_SOFT_FOLLOW_MAX_PX = 12.0;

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

/** 仮想ジョグの現在出力・GPU ソフト追従シフト量 */
let jogShiftX = 0;
let jogShiftY = 0;
let jogMoveX = 0;
let jogMoveY = 0;

/** getBoundingClientRect() キャッシュ（リサイズ時および未初期化時のみ更新・毎タッチ同期リフロー撤廃） */
const jogRectCache = {
  left: 0,
  top: 0,
  width: 152,
  height: 140,
  baseCenterX: 76,
  baseCenterY: 72,
  baseSize: 106,
  knobSize: 46,
  visualMaxRadius: 32,
  effectiveRadius: 28,
  valid: false
};

/** PC 確認用キーボード押下状態 */
const keyPressedMap = Object.create(null);

/* ============================================================================
 * 2. 内部ヘルパー（プレイ可否・ゴーストマウス判定・方向合成）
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
 * 単位正方形成分へ軸別クロストーク・デッドゾーン（±0.14）を適用し [0..1] へ再正規化
 * @param {number} v -1..+1
 * @returns {number}
 */
function applyAxisDeadzone(v) {
  const av = Math.abs(v);
  if (av <= JOG_AXIS_DEADZONE) return 0;
  const scaled = (av - JOG_AXIS_DEADZONE) / (1 - JOG_AXIS_DEADZONE);
  return v < 0 ? -scaled : scaled;
}

/**
 * 仮想ジョグ値とキーボード値から最終的な inputState.moveX / moveY を同期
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

  if (jogTouchId !== null || jogMouseActive) {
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
  setJogDotsState(inputState.moveX, inputState.moveY);
}

/* ============================================================================
 * 3. getBoundingClientRect() キャッシュ更新（追従シフト逆補正付・第7章 7.4 厳守）
 * ========================================================================== */

/**
 * 仮想ジョグ領域の固定中心座標・半径キャッシュを更新する
 * ※リサイズ時（updateLayout 完了後）およびキャッシュ未初期化時のみ呼び出し、move 中および通常タッチ開始時は一切呼ばない
 */
export function refreshInputRects() {
  const zone = uiRefs.jogZone;
  if (!zone) {
    jogRectCache.valid = false;
    return;
  }

  const rect = zone.getBoundingClientRect();
  const baseEl = uiRefs.jogBase;
  const knobEl = uiRefs.jogKnob;
  const baseRect = baseEl ? baseEl.getBoundingClientRect() : null;

  const left = safeFinite(rect.left, 0);
  const top = safeFinite(rect.top, 0);
  const width = Math.max(60, safeFinite(rect.width, 152));
  const height = Math.max(60, safeFinite(rect.height, 140));

  const baseSize = (baseEl && baseEl.offsetWidth > 0)
    ? baseEl.offsetWidth
    : (baseRect && baseRect.width > 0 ? baseRect.width : 106);
  const knobSize = (knobEl && knobEl.offsetWidth > 0) ? knobEl.offsetWidth : 46;
  const rawMaxRadius = Math.max(24, (baseSize - knobSize) * 0.5 + 11);
  const effectiveRadius = Math.max(
    JOG_DEADZONE_PX + 8,
    Math.min(JOG_EFFECTIVE_MAX_PX, rawMaxRadius * JOG_EFFECTIVE_RATIO)
  );
  const visualMaxRadius = Math.min(rawMaxRadius, effectiveRadius + 4.0);

  // ドラッグ中のリサイズでも固定中心がズレないよう現在の追従シフト量 (jogShiftX, jogShiftY) を逆補正
  const hasBaseRect = Boolean(baseRect && baseRect.width > 0 && baseRect.height > 0);
  const baseCenterX = hasBaseRect
    ? safeFinite(baseRect.left + baseRect.width * 0.5 - jogShiftX, left + width * 0.5)
    : left + width * 0.5;
  const baseCenterY = hasBaseRect
    ? safeFinite(baseRect.top + baseRect.height * 0.5 - jogShiftY, top + height * 0.5)
    : top + height * 0.5;

  jogRectCache.left = left;
  jogRectCache.top = top;
  jogRectCache.width = width;
  jogRectCache.height = height;
  jogRectCache.baseCenterX = baseCenterX;
  jogRectCache.baseCenterY = baseCenterY;
  jogRectCache.baseSize = baseSize;
  jogRectCache.knobSize = knobSize;
  jogRectCache.visualMaxRadius = visualMaxRadius;
  jogRectCache.effectiveRadius = effectiveRadius;
  jogRectCache.valid = true;
}

/* ============================================================================
 * 4. 仮想ジョグ操作（固定中心ベース＋ステートレス GPU ソフト追従・安全キャンセル）
 * ========================================================================== */

/**
 * ジョグの見た目（ベース追従シフト・ノブ位置・4方向ドット）を CSS 基準のニュートラル位置へ戻す
 */
function resetJogVisual() {
  jogShiftX = 0;
  jogShiftY = 0;
  if (uiRefs.jogBase) {
    uiRefs.jogBase.style.transform = 'translate(-50%, -50%)';
  }
  if (uiRefs.jogKnob) {
    uiRefs.jogKnob.style.transform = 'translate(-50%, -50%)';
  }
  setJogDotsState(0, 0);
}

/**
 * 固定中心基準で方向・強度およびステートレス GPU transform ソフト追従（±12px）を計算適用（リフローゼロ）
 * @param {number} clientX
 * @param {number} clientY
 */
function updateJogFromClientPoint(clientX, clientY) {
  const visualMaxRadius = jogRectCache.visualMaxRadius;
  const effectiveRadius = jogRectCache.effectiveRadius;
  const centerX = jogRectCache.baseCenterX;
  const centerY = jogRectCache.baseCenterY;
  const safeClientX = safeFinite(clientX, centerX);
  const safeClientY = safeFinite(clientY, centerY);

  const dx = safeClientX - centerX;
  const dy = safeClientY - centerY;
  const dist = Math.hypot(dx, dy);

  // ステートレス GPU ソフト追従：visualMaxRadius を超えた分だけ最大 ±12px までベースを滑らか追従（原点ドリフト 0）
  if (dist > visualMaxRadius && dist > 0.0001) {
    const excess = dist - visualMaxRadius;
    const shiftDist = Math.min(JOG_SOFT_FOLLOW_MAX_PX, excess);
    const invDistShift = 1 / dist;
    jogShiftX = dx * invDistShift * shiftDist;
    jogShiftY = dy * invDistShift * shiftDist;
  } else {
    jogShiftX = 0;
    jogShiftY = 0;
  }

  if (uiRefs.jogBase) {
    if (jogShiftX === 0 && jogShiftY === 0) {
      uiRefs.jogBase.style.transform = 'translate(-50%, -50%)';
    } else {
      const rsx = Math.round(jogShiftX * 10) / 10;
      const rsy = Math.round(jogShiftY * 10) / 10;
      uiRefs.jogBase.style.transform = `translate(calc(-50% + ${rsx}px), calc(-50% + ${rsy}px))`;
    }
  }

  // ノブの視覚位置（ベース中心からの相対座標を visualMaxRadius 内へクランプ描画）
  let knobDx = dx - jogShiftX;
  let knobDy = dy - jogShiftY;
  const knobDist = Math.hypot(knobDx, knobDy);
  if (knobDist > visualMaxRadius && knobDist > 0.0001) {
    const scale = visualMaxRadius / knobDist;
    knobDx *= scale;
    knobDy *= scale;
  }

  if (uiRefs.jogKnob) {
    const rdx = Math.round(knobDx * 10) / 10;
    const rdy = Math.round(knobDy * 10) / 10;
    uiRefs.jogKnob.style.transform = `translate(calc(-50% + ${rdx}px), calc(-50% + ${rdy}px))`;
  }

  // 厳格計算順序：①円形デッドゾーン(4.0px) → ②完全リニア正規化(m^1.0) → ③正方形連続写像 → ④軸別デッドゾーン(±0.14) → ⑤大きさ乗算
  if (dist <= JOG_DEADZONE_PX) {
    jogMoveX = 0;
    jogMoveY = 0;
  } else {
    const effectiveSpan = Math.max(1, effectiveRadius - JOG_DEADZONE_PX);
    const clampedDist = Math.min(dist, effectiveRadius);
    const mag = clamp((clampedDist - JOG_DEADZONE_PX) / effectiveSpan, 0, 1);

    const invDist = 1 / Math.max(0.0001, dist);
    const nx = dx * invDist;
    const ny = -dy * invDist; // 上が +1
    const maxAxis = Math.max(Math.abs(nx), Math.abs(ny));
    const sx = maxAxis > 0.0001 ? nx / maxAxis : 0;
    const sy = maxAxis > 0.0001 ? ny / maxAxis : 0;

    const ax = applyAxisDeadzone(sx);
    const ay = applyAxisDeadzone(sy);

    jogMoveX = clamp(ax * mag, -1, 1);
    jogMoveY = clamp(ay * mag, -1, 1);
  }

  syncDirectionalInput();
}

/**
 * 固定中心ベース仮想ジョグの開始処理（キャッシュ未初期化時のみ計測・触れた瞬間 0ms で方向反映）
 * @param {number} clientX
 * @param {number} clientY
 */
function beginJogAt(clientX, clientY) {
  if (!jogRectCache.valid) {
    refreshInputRects();
  }
  const safeClientX = safeFinite(clientX, jogRectCache.baseCenterX);
  const safeClientY = safeFinite(clientY, jogRectCache.baseCenterY);
  updateJogFromClientPoint(safeClientX, safeClientY);
}

/**
 * 仮想ジョグの安全キャンセル／終了（誤入力・固着をゼロ化）
 */
function cancelJog() {
  jogTouchId = null;
  jogMouseActive = false;
  jogMoveX = 0;
  jogMoveY = 0;
  resetJogVisual();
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
  resetJogVisual();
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
 * 8. 仮想ジョグ・アクションボタン・キーボード・フェイルセーフ一括バインド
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
 * 仮想ジョグ（#jog-zone）へ単一指追跡タッチ＆マウスイベントをバインド（幽霊タッチ ID 自己修復付）
 */
function bindJogControls() {
  const zone = uiRefs.jogZone;
  if (!zone) return;

  zone.addEventListener('touchstart', (e) => {
    lastTouchTimeMs = Date.now();
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();

    if (!canAcceptGameplayInput()) return;
    // 単一操作指追跡＋幽霊タッチ ID 自己修復（画面上に存在しない ID は自動解放して新規タッチを受理）
    if (jogTouchId !== null) {
      if (findTouchById(e.touches, jogTouchId)) return;
      cancelJog();
    }
    if (!e.changedTouches || e.changedTouches.length === 0) return;

    const t = e.changedTouches[0];
    jogTouchId = t.identifier;
    beginJogAt(t.clientX, t.clientY);
  }, { passive: false });

  zone.addEventListener('touchmove', (e) => {
    if (jogTouchId === null) return;
    const t = findTouchById(e.changedTouches, jogTouchId);
    if (!t) return;
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
    updateJogFromClientPoint(t.clientX, t.clientY);
  }, { passive: false });

  zone.addEventListener('touchend', (e) => {
    lastTouchTimeMs = Date.now();
    if (jogTouchId === null) return;
    const t = findTouchById(e.changedTouches, jogTouchId);
    if (!t) return;
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
    cancelJog();
  }, { passive: false });

  zone.addEventListener('touchcancel', (e) => {
    lastTouchTimeMs = Date.now();
    if (jogTouchId === null) return;
    const t = findTouchById(e.changedTouches, jogTouchId);
    if (!t) return;
    e.stopPropagation();
    cancelJog();
  }, { passive: true });

  // PC ブラウザ確認用マウス操作
  zone.addEventListener('mousedown', (e) => {
    if (isGhostMouseEvent() || e.button !== 0) return;
    if (!canAcceptGameplayInput()) return;
    e.preventDefault();
    e.stopPropagation();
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
 * 全入力制御・iOS ジェスチャーマスク・Rect キャッシュを単一登録で初期化する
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