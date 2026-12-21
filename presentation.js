/**
 * presentation.js
 * @version v2.3 (Enemy-Avoiding Death Fall Solver with Anti-Overlap Centering Shift - Phase L4)
 * @changes
 *   - 敵接触死で倒れた自機が敵キャラと被る問題への対策として、Smart Fall-Direction Solver（resolveSafeDeathFallPose）に敵回避を組み込んだ。死亡時点で最寄りの生存敵が MISS_ENEMY_AVOID_DIST = 1.2u 以内にいる場合のみ発動し、(1) 敵が隣接マス中心から MISS_ENEMY_DIR_EXCLUDE_DIST = 0.9u 以内にある方向を倒れ先候補から除外、(2) 残候補では敵方向との内積が最小（＝最も反対）の方向を優先し同点は従来優先順（北→東/西→南）で決定、(3) センタリング目標へ敵と反対方向の追加シフトを中心間距離に応じて最大 MISS_ENEMY_AVOID_SHIFT_MAX = +0.16u 加え、目標の自マス中心からの総オフセットを MISS_TARGET_OFFSET_MAX = 0.30u にクランプする
 *   - 最寄り敵が 1.2u より遠い／存在しない場合（爆風死を含む）は敵回避が一切発動せず、倒れ方向・センタリング目標とも v2.2 の選定結果と完全一致する。四方封鎖時の天面リフトも従来どおり維持し、残候補がゼロの場合は従来選定へフォールバックする
 *   - 上記ソルバー拡張と新規定数（MISS_ENEMY_AVOID_DIST / MISS_ENEMY_DIR_EXCLUDE_DIST / MISS_ENEMY_AVOID_SHIFT_MAX / MISS_TARGET_OFFSET_MAX / MISS_FALL_DIRS）以外の第1拍ビクッ反応・等速爆風同期ディレイ・頭上テキスト撤去・全14モーション＆3表情モーフ制御・祝福シャッフルバッグ・タイトル待機・クリア／ボーナス／50面エンディング演出は v2.2 のまま 100% 維持
 *
 * @history
 *   - v2.2 (Phase Q5): 自機被弾第1拍の描画メッシュ限定ビクッ震え（±0.028u）と軽い仰け反り（最大 -0.14 rad）を実装し、論理座標・カメラを一切揺らさず既存 Death へ接続
 *   - v2.1 (Phase N6): ミス／ゲームオーバー時の頭上フローティングテキストを完全撤去し、既存 Death（後ろ倒れ＋バラバラ）を最大活用する Smart Fall-Direction Solver および等速爆風同期ディレイ（0.18〜0.42s）を実装
 *   - v2.0 (Phase 10): 縦型スクロールボンバーマン専用の全14モーション＆3表情モーフ統合制御・境界連続禁止シャッフルバッグ祝福2段コンボ・各種余韻アニメーション管理を実装
 *
 * Tier 3 演出モジュール：全14モーション＆3表情モーフ統合・祝福コンボ・各種余韻アニメーション管理（循環参照ゼロ）
 */

import {
  BOMB_WARN_SEC,
  CELL_TYPE,
  clamp,
  safeFinite
} from './constants.js?v=1';

import {
  gridToWorldX,
  gridToWorldZ,
  worldToGridCol,
  worldToGridRow,
  gridIndex
} from './stages.js?v=1';

import {
  gameState,
  player,
  stageRuntime,
  entities,
  enqueueFloatText
} from './world_state.js?v=1';

import { THREE } from './materials.js?v=1';
import {
  world3D,
  spawnParticles
} from './world.js?v=1';

import {
  expLerp,
  expLerpAngle
} from './physics.js?v=1';

/* ============================================================================
 * 1. 定数定義（祝福コンボパターン・祝福英語フレーズ・演出タイムライン）
 * ========================================================================== */

/** クリア時ランダム祝福演出パターン（単独3種＋2段コンボ4種・全14クリップから活用） */
const CLEAR_GESTURE_PATTERNS = Object.freeze([
  // 単独パターン（3種）
  Object.freeze({
    id: 'solo_dance',
    steps: Object.freeze([
      Object.freeze({ clip: 'Dance', timeScale: 1.05, loop: THREE.LoopRepeat, duration: 0 })
    ])
  }),
  Object.freeze({
    id: 'solo_wave',
    steps: Object.freeze([
      Object.freeze({ clip: 'Wave', timeScale: 1.1, loop: THREE.LoopRepeat, duration: 0 })
    ])
  }),
  Object.freeze({
    id: 'solo_thumbs',
    steps: Object.freeze([
      Object.freeze({ clip: 'ThumbsUp', timeScale: 1.05, loop: THREE.LoopRepeat, duration: 0 })
    ])
  }),
  // 2段コンボパターン（4種）
  Object.freeze({
    id: 'combo_jump_wave',
    steps: Object.freeze([
      Object.freeze({ clip: 'Jump', timeScale: 1.15, loop: THREE.LoopOnce, duration: 0.62 }),
      Object.freeze({ clip: 'Wave', timeScale: 1.05, loop: THREE.LoopRepeat, duration: 0 })
    ])
  }),
  Object.freeze({
    id: 'combo_yes_dance',
    steps: Object.freeze([
      Object.freeze({ clip: 'Yes', timeScale: 1.1, loop: THREE.LoopOnce, duration: 0.65 }),
      Object.freeze({ clip: 'Dance', timeScale: 1.08, loop: THREE.LoopRepeat, duration: 0 })
    ])
  }),
  Object.freeze({
    id: 'combo_thumbs_dance',
    steps: Object.freeze([
      Object.freeze({ clip: 'ThumbsUp', timeScale: 1.1, loop: THREE.LoopOnce, duration: 0.78 }),
      Object.freeze({ clip: 'Dance', timeScale: 1.08, loop: THREE.LoopRepeat, duration: 0 })
    ])
  }),
  Object.freeze({
    id: 'combo_walkjump_thumbs',
    steps: Object.freeze([
      Object.freeze({ clip: 'WalkJump', timeScale: 1.15, loop: THREE.LoopOnce, duration: 0.68 }),
      Object.freeze({ clip: 'ThumbsUp', timeScale: 1.0, loop: THREE.LoopRepeat, duration: 0 })
    ])
  })
]);

/** ステージクリア時の祝福英語フレーズ候補（境界連続禁止シャッフルバッグ） */
const STAGE_CLEAR_QUIPS = Object.freeze([
  'STAGE CLEAR!',
  'GREAT JOB!',
  'AWESOME!',
  'NICE BLAST!',
  'PERFECT!'
]);

/** ボーナス面終了時の祝福英語フレーズ候補 */
const BONUS_CLEAR_QUIPS = Object.freeze([
  'BONUS FINISH!',
  'SUPER SCORE!',
  'FANTASTIC!'
]);

/** 待機中（title）のランダムアイドルジェスチャー候補 */
const IDLE_SHOWCASE_CLIPS = Object.freeze(['Wave', 'ThumbsUp', 'Yes', 'Dance', 'Sitting']);

/** 爆弾至近距離で Surprised モーフを発火させる二乗距離閾値（1.55u） */
const DANGER_BOMB_DIST_SQ = 1.55 * 1.55;

/** 敵至近距離で Angry モーフを発火させる二乗距離閾値（2.20u） */
const DANGER_ENEMY_DIST_SQ = 2.20 * 2.20;

/** ミス／ゲームオーバー演出の等速爆風同期ディレイ範囲＆四方封鎖時天面リフト＆第1拍ビクッ反応定数 */
const MISS_DEATH_MIN_DELAY_SEC = 0.18;
const MISS_DEATH_MAX_DELAY_SEC = 0.42;
const MISS_NEAR_BLAST_DIST_SQ = 1.65 * 1.65;
const MISS_FRONT_SHIFT_OPEN = 0.14;
const MISS_FRONT_SHIFT_WALL = 0.10;
const MISS_BOXED_IN_LIFT_Y = 0.62;
const MISS_HIT_FLINCH_SEC = 0.22;
const MISS_HIT_SHAKE_AMP = 0.028;
const MISS_HIT_TILT_RAD = -0.14;

/** 死亡時被り回避（敵接触死で倒れた自機が敵と重なる問題への対策）用定数群 */
const MISS_ENEMY_AVOID_DIST = 1.2;
const MISS_ENEMY_DIR_EXCLUDE_DIST = 0.9;
const MISS_ENEMY_DIR_EXCLUDE_DIST_SQ = MISS_ENEMY_DIR_EXCLUDE_DIST * MISS_ENEMY_DIR_EXCLUDE_DIST;
const MISS_ENEMY_AVOID_SHIFT_MAX = 0.16;
const MISS_TARGET_OFFSET_MAX = 0.30;

/** 死亡時倒れ方向テーブル（従来優先順の北・東・西・南。各方向の単位ベクトルと目標 rotY） */
const MISS_FALL_DIRS = Object.freeze([
  Object.freeze({ x: 0, z: -1, rotY: 0 }),
  Object.freeze({ x: 1, z: 0, rotY: -Math.PI * 0.5 }),
  Object.freeze({ x: -1, z: 0, rotY: Math.PI * 0.5 }),
  Object.freeze({ x: 0, z: 1, rotY: Math.PI })
]);

/* ============================================================================
 * 2. モジュール内部ステート（永続シャッフルバッグ ＋ 一時演出ステート）
 * ========================================================================== */

/** セッション永続シャッフルバッグ群（ステージ切替・リトライでもリセットせず偏り防止） */
const clearGestureBagState = { bag: [], lastKey: null, sig: '' };
const clearQuipBagState = { bag: [], lastKey: null, sig: '' };
const bonusQuipBagState = { bag: [], lastKey: null, sig: '' };
const idleShowcaseBagState = { bag: [], lastKey: null, sig: '' };

/** クリア祝福シーケンサー実行ステート */
const clearGestureSeq = {
  pattern: null,
  stepIdx: 0,
  elapsed: 0
};

/** プレイ中の一時モーション・表情リアクション制御ステート */
const reactionState = {
  /** 一時強制クリップ（アイテム取得の WalkJump/Yes、誤爆時の No、開始時の Standing 等） */
  overrideClip: null,
  overrideTimer: 0,
  /** 一時強制モーフ（'Angry' | 'Surprised' | 'Sad' | 'neutral' | null） */
  overrideMorph: null,
  overrideMorphTimer: 0,
  /** タイトル待機中のランダムジェスチャータイマー */
  idleShowcaseTimer: 3.5,
  /** ボーナス面開始時の祝福パーティクル制御 */
  bonusIntroSparkTimer: 0
};

/** 余韻（Afterglow）専用アニメーションステート */
const afterglowAnimState = {
  elapsed: 0,
  sparkTimer: 0,
  deathStarted: false,
  quipSent: false,
  isGameOver: false,
  deathDelaySec: MISS_DEATH_MIN_DELAY_SEC,
  targetX: 0,
  targetZ: 0,
  targetRotY: 0,
  liftOnDeath: false
};

/** 自己修復ライフサイクルガード（gameState.sessionId 一本化で即リトライ／ワープも 100% 検知） */
const lifecycleGuard = {
  initialized: false,
  sessionId: -1
};

/* ============================================================================
 * 3. 自己修復ステートガード ＆ 共通ユーティリティ（クリップ確認・シャッフルバッグ）
 * ========================================================================== */

/**
 * 一時演出ステートのみを安全初期化する（永続シャッフルバッグは一切クリアしない）
 */
function resetTransientStates() {
  clearGestureSeq.pattern = null;
  clearGestureSeq.stepIdx = 0;
  clearGestureSeq.elapsed = 0;

  reactionState.overrideClip = null;
  reactionState.overrideTimer = 0;
  reactionState.overrideMorph = null;
  reactionState.overrideMorphTimer = 0;
  reactionState.idleShowcaseTimer = 3.2;
  reactionState.bonusIntroSparkTimer = 0;

  afterglowAnimState.elapsed = 0;
  afterglowAnimState.sparkTimer = 0;
  afterglowAnimState.deathStarted = false;
  afterglowAnimState.quipSent = false;
  afterglowAnimState.isGameOver = false;
  afterglowAnimState.deathDelaySec = MISS_DEATH_MIN_DELAY_SEC;
  afterglowAnimState.targetX = 0;
  afterglowAnimState.targetZ = 0;
  afterglowAnimState.targetRotY = 0;
  afterglowAnimState.liftOnDeath = false;
}

/**
 * gameState.sessionId の更新を自動検知し、残留した一時演出ステートを自己修復リセットする
 */
function ensureLifecycleSync() {
  const curSessionId = Math.floor(safeFinite(gameState.sessionId, 0));
  if (!lifecycleGuard.initialized) {
    lifecycleGuard.initialized = true;
    lifecycleGuard.sessionId = curSessionId;
    return;
  }
  if (curSessionId !== lifecycleGuard.sessionId) {
    resetTransientStates();
    lifecycleGuard.sessionId = curSessionId;
  }
}

/**
 * AnimController 内に指定クリップが実在するか安全判定
 * @param {object|null} animCtrl
 * @param {string} clipName
 * @returns {boolean}
 */
export function hasAnimClip(animCtrl, clipName) {
  if (!animCtrl || !clipName) return false;
  if (typeof animCtrl.hasClip === 'function') {
    return animCtrl.hasClip(clipName);
  }
  if (!animCtrl.actions) return false;
  return Object.prototype.hasOwnProperty.call(animCtrl.actions, clipName) && Boolean(animCtrl.actions[clipName]);
}

/**
 * Fisher-Yates シャッフル＋境界連続禁止付きシャッフルバッグから 1 要素を抽選
 * @template T
 * @param {{bag: T[], lastKey: string|null, sig: string}} bagState
 * @param {readonly T[] | T[]} validItems
 * @param {(item: T) => string} [getKey]
 * @returns {T|null}
 */
export function drawFromShuffleBag(bagState, validItems, getKey) {
  if (!bagState || !Array.isArray(validItems) || validItems.length === 0) return null;
  const keyOf = typeof getKey === 'function' ? getKey : (item) => String(item);

  let sig = '';
  for (let i = 0; i < validItems.length; i++) {
    sig += (i > 0 ? '|' : '') + keyOf(validItems[i]);
  }
  if (bagState.sig !== sig) {
    bagState.sig = sig;
    bagState.bag.length = 0;
  }

  if (bagState.bag.length === 0) {
    for (let i = 0; i < validItems.length; i++) {
      bagState.bag.push(validItems[i]);
    }
    for (let i = bagState.bag.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = bagState.bag[i];
      bagState.bag[i] = bagState.bag[j];
      bagState.bag[j] = tmp;
    }
    const topIdx = bagState.bag.length - 1;
    if (bagState.bag.length > 1 && bagState.lastKey !== null && keyOf(bagState.bag[topIdx]) === bagState.lastKey) {
      const swapIdx = Math.floor(Math.random() * topIdx);
      const tmp = bagState.bag[topIdx];
      bagState.bag[topIdx] = bagState.bag[swapIdx];
      bagState.bag[swapIdx] = tmp;
    }
  }

  const picked = bagState.bag.pop();
  bagState.lastKey = keyOf(picked);
  return picked;
}

/* ============================================================================
 * 4. プレイ中の14モーション ＆ 3表情モーフ統合制御
 * ========================================================================== */

/**
 * ステージ開始時の導入リアクションを再生（通常面: Standing → Idle / ボーナス面: Jump + パーティクル）
 * @param {boolean} [isBonus=false]
 */
export function triggerStageStartPresentation(isBonus = false) {
  ensureLifecycleSync();
  resetTransientStates();

  const anim = world3D.playerAnim;
  if (isBonus) {
    reactionState.bonusIntroSparkTimer = 0.85;
    if (anim) {
      anim.resetMorphs();
      const clip = hasAnimClip(anim, 'Jump') ? 'Jump' : (hasAnimClip(anim, 'Wave') ? 'Wave' : 'Idle');
      anim.play(clip, { loop: THREE.LoopOnce, timeScale: 1.25, fade: 0.06, force: true });
      reactionState.overrideClip = clip;
      reactionState.overrideTimer = 0.55;
    }
    spawnParticles(player.x, 0.55, player.z, 0xfacc15, 16, 5.2);
    spawnParticles(player.x, 0.55, player.z, 0xf472b6, 12, 4.8);
    enqueueFloatText(player.x, 1.35, player.z, 'BONUS 30s! INVINCIBLE!', 'yellow');
  } else if (anim) {
    anim.resetMorphs();
    if (hasAnimClip(anim, 'Standing')) {
      anim.play('Standing', { loop: THREE.LoopOnce, timeScale: 1.5, fade: 0.05, force: true });
      reactionState.overrideClip = 'Standing';
      reactionState.overrideTimer = 0.35;
    } else {
      anim.play('Idle', { force: true });
    }
  }
}

/**
 * 爆弾設置瞬間のモーション（Punch）を発火
 */
export function triggerBombPlaceMotion() {
  ensureLifecycleSync();
  const anim = world3D.playerAnim;
  if (!anim) return;
  const clip = hasAnimClip(anim, 'Punch') ? 'Punch' : 'Yes';
  anim.play(clip, { loop: THREE.LoopOnce, timeScale: 2.1, fade: 0.05, force: true });
  reactionState.overrideClip = clip;
  reactionState.overrideTimer = 0.22;
}

/**
 * アイテム取得時の歓喜リアクション（特殊アイテム: ThumbsUp/WalkJump、通常: Yes）
 * @param {boolean} [isSpecial=false]
 */
export function triggerItemPickupReaction(isSpecial = false) {
  ensureLifecycleSync();
  const anim = world3D.playerAnim;
  if (!anim) return;

  if (isSpecial && hasAnimClip(anim, 'WalkJump')) {
    anim.play('WalkJump', { loop: THREE.LoopOnce, timeScale: 1.45, fade: 0.06, force: true });
    reactionState.overrideClip = 'WalkJump';
    reactionState.overrideTimer = 0.36;
  } else if (hasAnimClip(anim, 'Yes')) {
    anim.play('Yes', { loop: THREE.LoopOnce, timeScale: 1.4, fade: 0.06, force: true });
    reactionState.overrideClip = 'Yes';
    reactionState.overrideTimer = 0.28;
  }
  reactionState.overrideMorph = 'neutral';
  reactionState.overrideMorphTimer = 0.45;
}

/**
 * ポンタン襲来・アイテム/扉誤爆時のピンチ表情＆リアクション（Surprised/No）
 * @param {'surprised'|'angry'|'sad'} [kind='surprised']
 */
export function triggerHazardReaction(kind = 'surprised') {
  ensureLifecycleSync();
  const anim = world3D.playerAnim;
  const morphName = kind === 'angry' ? 'Angry' : (kind === 'sad' ? 'Sad' : 'Surprised');
  reactionState.overrideMorph = morphName;
  reactionState.overrideMorphTimer = 0.95;

  if (anim && kind === 'surprised' && hasAnimClip(anim, 'No')) {
    anim.play('No', { loop: THREE.LoopOnce, timeScale: 1.5, fade: 0.06, force: true });
    reactionState.overrideClip = 'No';
    reactionState.overrideTimer = 0.30;
  }
}

/**
 * 現在の盤面状況（至近爆弾・残り時間・敵接近）から自機の自然な表情モーフを評価・適用
 * @param {number} dt 秒
 */
function updateContextualPlayerMorph(dt) {
  const anim = world3D.playerAnim;
  if (!anim) return;

  if (reactionState.overrideMorphTimer > 0) {
    reactionState.overrideMorphTimer = Math.max(0, reactionState.overrideMorphTimer - dt);
    const active = reactionState.overrideMorph || 'neutral';
    player.morphState = active.toLowerCase();
    anim.setMorph(active, 1.0);
    return;
  }

  // ボーナス無敵／パーフェクト無敵中は堂々と無表情（笑顔基調）
  if (gameState.isBonusStage || player.perfectTimer > 0) {
    player.morphState = 'neutral';
    anim.setMorph('neutral', 0);
    return;
  }

  // 1) 爆発直前または至近爆弾が近くにある → Surprised
  const px = safeFinite(player.x, 0);
  const pz = safeFinite(player.z, 0);
  let nearDangerBomb = false;
  for (let i = 0; i < entities.bombs.length; i++) {
    const b = entities.bombs[i];
    if (!b || !b.alive) continue;
    const dx = b.x - px;
    const dz = b.z - pz;
    if ((dx * dx + dz * dz) < DANGER_BOMB_DIST_SQ && (b.fuseTimer <= BOMB_WARN_SEC + 0.5 || b.isRemote)) {
      nearDangerBomb = true;
      break;
    }
  }
  if (nearDangerBomb) {
    player.morphState = 'surprised';
    anim.setMorph('Surprised', 0.92);
    return;
  }

  // 2) ポンタン襲来中・残り30秒以下・敵が至近距離 → Angry
  let tenseSituation = Boolean(gameState.pontanSpawned) || gameState.timeRemainingSec <= 30;
  if (!tenseSituation) {
    for (let i = 0; i < entities.enemies.length; i++) {
      const en = entities.enemies[i];
      if (!en || !en.alive) continue;
      const dx = en.x - px;
      const dz = en.z - pz;
      if ((dx * dx + dz * dz) < DANGER_ENEMY_DIST_SQ) {
        tenseSituation = true;
        break;
      }
    }
  }

  if (tenseSituation) {
    player.morphState = 'angry';
    anim.setMorph('Angry', 0.85);
    return;
  }

  player.morphState = 'neutral';
  anim.setMorph('neutral', 0);
}

/**
 * 通常プレイ中の自機移動モーション＆表情モーフを同期更新（player_ctrl.js から毎ステップ呼び出し）
 * @param {number} dt 秒
 * @param {number} moveSpeed 現在の移動速さ（ユニット/秒）
 */
export function updatePlayerLocomotionPresentation(dt, moveSpeed) {
  ensureLifecycleSync();
  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  const anim = world3D.playerAnim;

  if (reactionState.bonusIntroSparkTimer > 0) {
    reactionState.bonusIntroSparkTimer = Math.max(0, reactionState.bonusIntroSparkTimer - safeDt);
  }

  updateContextualPlayerMorph(safeDt);

  if (!anim) return;

  if (reactionState.overrideTimer > 0) {
    reactionState.overrideTimer = Math.max(0, reactionState.overrideTimer - safeDt);
    // 移動開始時は長い待機系オーバーライド（Standing/Yes/No）のみ即時キャンセルしてキビキビ動かす
    if (moveSpeed > 0.45 && reactionState.overrideClip !== 'Punch') {
      reactionState.overrideTimer = 0;
      reactionState.overrideClip = null;
    } else {
      return;
    }
  }

  if (moveSpeed > 0.25) {
    const useRun = Boolean(player.hasSpeedUp || player.perfectTimer > 0 || gameState.isBonusStage);
    if (useRun && hasAnimClip(anim, 'Running')) {
      const ts = clamp(moveSpeed / 3.4, 0.9, 1.55);
      anim.play('Running', { timeScale: ts, fade: 0.08 });
    } else {
      const ts = clamp(moveSpeed / 2.2, 0.95, 1.75);
      anim.play('Walking', { timeScale: ts, fade: 0.08 });
    }
  } else {
    anim.play('Idle', { timeScale: 1.0, fade: 0.12 });
  }
}

/**
 * タイトル待機中（isWaitingStart === true）の自機アイドルショーケース更新
 * 時折 Wave / ThumbsUp / Dance / Sitting 等を披露して生き生きとした導入画面を演出
 * @param {number} dt 秒
 */
export function updateTitleIdlePresentation(dt) {
  ensureLifecycleSync();
  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  const pg = world3D.playerGroup;
  const anim = world3D.playerAnim;

  if (pg) {
    pg.rotation.y = expLerpAngle(pg.rotation.y, 0, 6, safeDt);
  }
  if (!anim) return;

  reactionState.idleShowcaseTimer -= safeDt;
  if (reactionState.idleShowcaseTimer <= 0) {
    reactionState.idleShowcaseTimer = 4.2 + Math.random() * 2.4;
    const valid = [];
    for (let i = 0; i < IDLE_SHOWCASE_CLIPS.length; i++) {
      if (hasAnimClip(anim, IDLE_SHOWCASE_CLIPS[i])) valid.push(IDLE_SHOWCASE_CLIPS[i]);
    }
    const chosen = drawFromShuffleBag(idleShowcaseBagState, valid);
    if (chosen) {
      const isOnce = chosen === 'Sitting' || chosen === 'ThumbsUp';
      anim.play(chosen, {
        loop: isOnce ? THREE.LoopOnce : THREE.LoopRepeat,
        timeScale: 1.0,
        fade: 0.14,
        force: true
      });
    }
  }
}

/* ============================================================================
 * 5. クリア祝福コンボシーケンサー（単独3種＋2段コンボ4種）
 * ========================================================================== */

/**
 * 祝福シーケンサーの指定ステップを再生
 * @param {object} pattern
 * @param {number} stepIdx
 */
function playClearStep(pattern, stepIdx) {
  const anim = world3D.playerAnim;
  if (!pattern || !anim) return;
  const step = pattern.steps[stepIdx];
  if (!step) return;
  anim.play(step.clip, {
    loop: step.loop,
    timeScale: step.timeScale,
    fade: stepIdx === 0 ? 0.08 : 0.12,
    force: true
  });
}

/**
 * 実在クリップのみを含む祝福パターンから偏りなく1種を抽選して再生開始
 */
function startClearGestureSequence() {
  clearGestureSeq.pattern = null;
  clearGestureSeq.stepIdx = 0;
  clearGestureSeq.elapsed = 0;

  const anim = world3D.playerAnim;
  if (!anim) return;

  const validPatterns = [];
  for (let i = 0; i < CLEAR_GESTURE_PATTERNS.length; i++) {
    const pat = CLEAR_GESTURE_PATTERNS[i];
    let ok = true;
    for (let j = 0; j < pat.steps.length; j++) {
      if (!hasAnimClip(anim, pat.steps[j].clip)) {
        ok = false;
        break;
      }
    }
    if (ok) validPatterns.push(pat);
  }

  const chosen = drawFromShuffleBag(clearGestureBagState, validPatterns, (p) => p.id);
  if (!chosen) return;

  clearGestureSeq.pattern = chosen;
  clearGestureSeq.stepIdx = 0;
  clearGestureSeq.elapsed = 0;
  playClearStep(chosen, 0);
}

/**
 * 祝福2段コンボ遷移を時間更新
 * @param {number} dt 秒
 */
function updateClearGestureSequence(dt) {
  const pat = clearGestureSeq.pattern;
  if (!pat) return;
  const idx = clearGestureSeq.stepIdx;
  if (idx + 1 >= pat.steps.length) return;

  const holdSec = safeFinite(pat.steps[idx] && pat.steps[idx].duration, 0);
  if (holdSec <= 0) return;

  clearGestureSeq.elapsed += dt;
  if (clearGestureSeq.elapsed >= holdSec) {
    clearGestureSeq.stepIdx = idx + 1;
    clearGestureSeq.elapsed = 0;
    playClearStep(pat, clearGestureSeq.stepIdx);
  }
}

/* ============================================================================
 * 6. 余韻（Afterglow）専用アニメーション群（クリア・ボーナス終了・50面ED・ミス・ゲームオーバー）
 * ========================================================================== */

/**
 * 指定グリッド座標が後ろ倒れ先として空いているか判定する内部ヘルパー
 * @param {number} col
 * @param {number} row
 * @param {number} cols
 * @param {number} rows
 * @returns {boolean}
 */
function isCellEmptyForFall(col, row, cols, rows) {
  if (col <= 0 || col >= cols - 1 || row <= 0 || row >= rows - 1) return false;
  return stageRuntime.grid[gridIndex(col, row, cols)] === CELL_TYPE.EMPTY;
}

/**
 * Smart Fall-Direction Solver：被弾位置から後ろ倒れ＆バラバラ（Death）が一切ブロックに隠れない
 * 安全な倒れ方向（北→東/西→南・四方封鎖時のみ天面リフト）と通路内センタリング目標座標を算出する
 * v2.3 追加：死亡時点で最寄りの生存敵が MISS_ENEMY_AVOID_DIST 以内にいる場合のみ敵回避を適用し、
 * 敵がいる隣接方向を倒れ先から除外＋残候補では敵と最も反対の方向を優先＋センタリング目標を
 * 敵と反対方向へ追加シフトする。敵が遠い／いない場合（爆風死を含む）は従来選定と完全一致する
 */
function resolveSafeDeathFallPose() {
  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || 35;
  const px = safeFinite(player.x, 0);
  const pz = safeFinite(player.z, 0);
  const col = worldToGridCol(px, cols);
  const row = worldToGridRow(pz, rows);
  const centerX = gridToWorldX(col, cols);
  const centerZ = gridToWorldZ(row, rows);

  const openNorth = isCellEmptyForFall(col, row - 1, cols, rows);
  const openEast = isCellEmptyForFall(col + 1, row, cols, rows);
  const openWest = isCellEmptyForFall(col - 1, row, cols, rows);
  const openSouth = isCellEmptyForFall(col, row + 1, cols, rows);
  const openFlags = [openNorth, openEast, openWest, openSouth];

  // 許可方向集合から従来優先順（北→東/西→南）で1方向を選ぶ内部ヘルパー
  // 東/西の両方が許可されている場合は従来どおり2マス先の広さ→自機位置の順で決定する
  // 戻り値は MISS_FALL_DIRS のインデックス（許可方向が1つもなければ -1）
  const chooseByPriority = (allowN, allowE, allowW, allowS) => {
    if (allowN) return 0;
    if (allowE || allowW) {
      let chooseEast = allowE;
      if (allowE && allowW) {
        const openEast2 = isCellEmptyForFall(col + 2, row, cols, rows);
        const openWest2 = isCellEmptyForFall(col - 2, row, cols, rows);
        if (openEast2 !== openWest2) {
          chooseEast = openEast2;
        } else {
          chooseEast = px <= centerX;
        }
      }
      return chooseEast ? 1 : 2;
    }
    if (allowS) return 3;
    return -1;
  };

  // 従来選定（敵回避なし）。空き方向が1つもなければ四方封鎖フォールバック（北＋天面リフト）
  let chosenIdx = chooseByPriority(openNorth, openEast, openWest, openSouth);
  let liftOnDeath = false;
  if (chosenIdx < 0) {
    chosenIdx = 0;
    liftOnDeath = true;
  }

  // 敵回避の対象特定：死亡時点で最寄りの生存敵が MISS_ENEMY_AVOID_DIST 以内にいる場合のみ有効
  // （それ以外は avoidEnemy = null のままとなり、以下の再選定・追加シフトは一切行われない）
  let avoidEnemy = null;
  let avoidDist = Infinity;
  for (let i = 0; i < entities.enemies.length; i++) {
    const en = entities.enemies[i];
    if (!en || !en.alive) continue;
    const edx = safeFinite(en.x, 0) - px;
    const edz = safeFinite(en.z, 0) - pz;
    const d = Math.sqrt(edx * edx + edz * edz);
    if (d < avoidDist) {
      avoidDist = d;
      avoidEnemy = en;
    }
  }
  if (!avoidEnemy || avoidDist > MISS_ENEMY_AVOID_DIST) {
    avoidEnemy = null;
  }

  // 敵回避が有効で四方封鎖でない場合のみ、倒れ先の再選定とセンタリング追加シフトを行う
  let avoidShiftX = 0;
  let avoidShiftZ = 0;
  if (avoidEnemy && !liftOnDeath) {
    const ex = safeFinite(avoidEnemy.x, 0);
    const ez = safeFinite(avoidEnemy.z, 0);

    // 自マス中心から見た敵方向の単位ベクトル（内積評価用）
    // 敵がマス中心とほぼ重なる場合は自機位置基準のベクトルへフォールバックする
    let ux = ex - centerX;
    let uz = ez - centerZ;
    let ulen = Math.sqrt(ux * ux + uz * uz);
    if (ulen < 1e-6) {
      ux = ex - px;
      uz = ez - pz;
      ulen = Math.sqrt(ux * ux + uz * uz);
    }
    if (ulen >= 1e-6) {
      ux /= ulen;
      uz /= ulen;
    } else {
      ux = 0;
      uz = 0;
    }

    // 敵が隣接マス中心から MISS_ENEMY_DIR_EXCLUDE_DIST 以内にある方向を倒れ先候補から除外する
    const allowed = [false, false, false, false];
    let anyAllowed = false;
    for (let i = 0; i < 4; i++) {
      if (!openFlags[i]) continue;
      const adjX = gridToWorldX(col + MISS_FALL_DIRS[i].x, cols);
      const adjZ = gridToWorldZ(row + MISS_FALL_DIRS[i].z, rows);
      const ddx = ex - adjX;
      const ddz = ez - adjZ;
      if ((ddx * ddx + ddz * ddz) <= MISS_ENEMY_DIR_EXCLUDE_DIST_SQ) continue;
      allowed[i] = true;
      anyAllowed = true;
    }

    if (anyAllowed) {
      // 残候補の中で敵と最も反対（内積最小）の方向群へ絞り、同点は従来優先順で決める
      // 残候補がゼロの場合（anyAllowed = false）は従来選定へフォールバックし、壁へは倒れない
      let bestDot = Infinity;
      const dots = [0, 0, 0, 0];
      for (let i = 0; i < 4; i++) {
        if (!allowed[i]) continue;
        dots[i] = MISS_FALL_DIRS[i].x * ux + MISS_FALL_DIRS[i].z * uz;
        if (dots[i] < bestDot) bestDot = dots[i];
      }
      const minFlags = [
        allowed[0] && Math.abs(dots[0] - bestDot) <= 1e-9,
        allowed[1] && Math.abs(dots[1] - bestDot) <= 1e-9,
        allowed[2] && Math.abs(dots[2] - bestDot) <= 1e-9,
        allowed[3] && Math.abs(dots[3] - bestDot) <= 1e-9
      ];
      const picked = chooseByPriority(minFlags[0], minFlags[1], minFlags[2], minFlags[3]);
      if (picked >= 0) chosenIdx = picked;
    }

    // センタリング追加シフト：敵と反対方向へ、中心間距離に応じて最大 MISS_ENEMY_AVOID_SHIFT_MAX
    const awayX = centerX - ex;
    const awayZ = centerZ - ez;
    const awayLen = Math.sqrt(awayX * awayX + awayZ * awayZ);
    if (awayLen >= 1e-6) {
      const extra = MISS_ENEMY_AVOID_SHIFT_MAX * clamp(1 - avoidDist / MISS_ENEMY_AVOID_DIST, 0, 1);
      avoidShiftX = (awayX / awayLen) * extra;
      avoidShiftZ = (awayZ / awayLen) * extra;
    }
  }

  const fallDirX = MISS_FALL_DIRS[chosenIdx].x;
  const fallDirZ = MISS_FALL_DIRS[chosenIdx].z;
  const targetRotY = MISS_FALL_DIRS[chosenIdx].rotY;

  let targetX = centerX;
  let targetZ = centerZ;
  if (!liftOnDeath) {
    const frontOpen = isCellEmptyForFall(col - fallDirX, row - fallDirZ, cols, rows);
    const frontShift = frontOpen ? MISS_FRONT_SHIFT_OPEN : MISS_FRONT_SHIFT_WALL;
    targetX = centerX - fallDirX * frontShift + avoidShiftX;
    targetZ = centerZ - fallDirZ * frontShift + avoidShiftZ;
    // 目標の自マス中心からの総オフセットを MISS_TARGET_OFFSET_MAX にクランプする
    const offX = targetX - centerX;
    const offZ = targetZ - centerZ;
    const offLen = Math.sqrt(offX * offX + offZ * offZ);
    if (offLen > MISS_TARGET_OFFSET_MAX) {
      const scale = MISS_TARGET_OFFSET_MAX / offLen;
      targetX = centerX + offX * scale;
      targetZ = centerZ + offZ * scale;
    }
  }

  afterglowAnimState.targetX = targetX;
  afterglowAnimState.targetZ = targetZ;
  afterglowAnimState.targetRotY = targetRotY;
  afterglowAnimState.liftOnDeath = liftOnDeath;
}

/**
 * 被弾瞬間の自機周辺爆風（等速 1.0x 収束）の最大残り寿命から、Death 発動ディレイ（0.18〜0.42s）を算出する
 * @returns {number}
 */
function resolveDeathDelayFromNearbyBlasts() {
  const px = safeFinite(player.x, 0);
  const pz = safeFinite(player.z, 0);
  let maxRemain = 0;

  for (let i = 0; i < entities.blasts.length; i++) {
    const bl = entities.blasts[i];
    if (!bl || !bl.alive) continue;
    const dx = bl.x - px;
    const dz = bl.z - pz;
    if ((dx * dx + dz * dz) <= MISS_NEAR_BLAST_DIST_SQ) {
      const life = safeFinite(bl.life, 0);
      if (life > maxRemain) maxRemain = life;
    }
  }

  if (maxRemain <= 0.01) {
    return MISS_DEATH_MIN_DELAY_SEC;
  }
  return clamp(maxRemain, MISS_DEATH_MIN_DELAY_SEC, MISS_DEATH_MAX_DELAY_SEC);
}

/**
 * ステージクリア余韻演出を初期化
 */
export function initStageClearPresentation() {
  ensureLifecycleSync();
  afterglowAnimState.elapsed = 0;
  afterglowAnimState.sparkTimer = 0.28;
  afterglowAnimState.deathStarted = false;
  afterglowAnimState.quipSent = false;

  if (world3D.playerGroup) {
    world3D.playerGroup.visible = true;
    world3D.playerGroup.rotation.x = 0;
    world3D.playerGroup.rotation.z = 0;
  }
  if (world3D.playerAnim) {
    world3D.playerAnim.resetMorphs();
  }

  startClearGestureSequence();
  spawnParticles(player.x, 0.75, player.z, 0x34d399, 18, 5.6);
  spawnParticles(player.x, 0.75, player.z, 0xfacc15, 16, 5.4);

  const phrase = drawFromShuffleBag(clearQuipBagState, STAGE_CLEAR_QUIPS) || 'STAGE CLEAR!';
  enqueueFloatText(player.x, 1.40, player.z, phrase, 'emerald');
  afterglowAnimState.quipSent = true;
}

/**
 * ボーナス面終了余韻演出を初期化
 */
export function initBonusClearPresentation() {
  ensureLifecycleSync();
  afterglowAnimState.elapsed = 0;
  afterglowAnimState.sparkTimer = 0.25;
  afterglowAnimState.deathStarted = false;
  afterglowAnimState.quipSent = false;

  if (world3D.playerGroup) {
    world3D.playerGroup.visible = true;
    world3D.playerGroup.rotation.x = 0;
    world3D.playerGroup.rotation.z = 0;
  }
  if (world3D.playerAnim) {
    world3D.playerAnim.resetMorphs();
  }

  startClearGestureSequence();
  spawnParticles(player.x, 0.75, player.z, 0xfacc15, 22, 6.0);
  const phrase = drawFromShuffleBag(bonusQuipBagState, BONUS_CLEAR_QUIPS) || 'BONUS FINISH!';
  enqueueFloatText(player.x, 1.42, player.z, phrase, 'yellow');
  afterglowAnimState.quipSent = true;
}

/**
 * 50面完全クリア（エンディング）余韻演出を初期化
 */
export function initEndingPresentation() {
  ensureLifecycleSync();
  afterglowAnimState.elapsed = 0;
  afterglowAnimState.sparkTimer = 0.22;
  afterglowAnimState.deathStarted = false;
  afterglowAnimState.quipSent = false;

  if (world3D.playerGroup) {
    world3D.playerGroup.visible = true;
    world3D.playerGroup.rotation.x = 0;
    world3D.playerGroup.rotation.z = 0;
  }
  if (world3D.playerAnim) {
    world3D.playerAnim.resetMorphs();
    const danceClip = hasAnimClip(world3D.playerAnim, 'Dance') ? 'Dance' : 'Wave';
    world3D.playerAnim.play(danceClip, { loop: THREE.LoopRepeat, timeScale: 1.15, fade: 0.08, force: true });
  }

  spawnParticles(player.x, 0.85, player.z, 0xfacc15, 24, 6.5);
  spawnParticles(player.x, 0.85, player.z, 0xf472b6, 20, 6.2);
  enqueueFloatText(player.x, 1.50, player.z, `LOOP ${gameState.loop} ALL CLEAR!`, 'yellow');
  afterglowAnimState.quipSent = true;
}

/**
 * ステージクリア ／ ボーナス終了 ／ 50面エンディング余韻中のフレーム更新
 * @param {number} dt 秒
 */
export function updateClearPresentation(dt) {
  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  ensureLifecycleSync();
  afterglowAnimState.elapsed += safeDt;

  const pg = world3D.playerGroup;
  if (pg) {
    pg.visible = true;
    // カメラ正面（+Z 方向: rotY = 0）へ滑らかに振り向いて喜びをアピール
    pg.rotation.y = expLerpAngle(pg.rotation.y, 0, 9, safeDt);
    pg.position.set(safeFinite(player.x, 0), 0, safeFinite(player.z, 0));
  }

  updateClearGestureSequence(safeDt);

  // お祝いスパークル粒子を控えめ間隔で放出
  afterglowAnimState.sparkTimer -= safeDt;
  if (afterglowAnimState.sparkTimer <= 0) {
    const isEnding = gameState.phase === 'ending';
    afterglowAnimState.sparkTimer = isEnding ? 0.32 : 0.52;
    const color = Math.random() < 0.5 ? 0xfacc15 : (isEnding ? 0xf472b6 : 0x34d399);
    spawnParticles(
      player.x + (Math.random() - 0.5) * 0.9,
      0.85 + Math.random() * 0.35,
      player.z + (Math.random() - 0.5) * 0.9,
      color,
      isEnding ? 6 : 4,
      4.2
    );
  }
}

/**
 * ミス（残機あり）およびゲームオーバー（残機0）余韻演出を初期化
 * - 頭上フローティングテキスト（MISS! / GAME OVER）は完全撤去し、視界100%クリアでロボット自身の動きを見せる
 * - 第1拍（0.18〜0.42s の間）：等速爆風が自然に消え切るまで Idle ＋ Surprised で空き倒れ方向へ整列＋描画メッシュ限定ビクッ反応
 * - 第2拍（爆風消滅直後）：既存の Death（後ろ倒れ＋バラバラ）を空き通路方向へ発動
 * @param {boolean} [isGameOver=false]
 */
export function initMissPresentation(isGameOver = false) {
  ensureLifecycleSync();
  afterglowAnimState.elapsed = 0;
  afterglowAnimState.sparkTimer = 0;
  afterglowAnimState.deathStarted = false;
  afterglowAnimState.quipSent = false;
  afterglowAnimState.isGameOver = Boolean(isGameOver);
  afterglowAnimState.deathDelaySec = resolveDeathDelayFromNearbyBlasts();

  resolveSafeDeathFallPose();

  player.y = 0;

  if (world3D.playerGroup) {
    world3D.playerGroup.visible = true;
    world3D.playerGroup.rotation.x = 0;
    world3D.playerGroup.rotation.z = 0;
    world3D.playerGroup.position.set(safeFinite(player.x, 0), 0, safeFinite(player.z, 0));
  }
  if (world3D.playerAura) {
    world3D.playerAura.visible = false;
  }

  const anim = world3D.playerAnim;
  if (anim) {
    player.morphState = 'surprised';
    anim.setMorph('Surprised', 1.0);
    anim.play('Idle', { loop: THREE.LoopRepeat, timeScale: 1.0, fade: 0.05, force: true });
  }

  spawnParticles(player.x, 0.50, player.z, 0xf43f5e, 18, 5.2);
  spawnParticles(player.x, 0.50, player.z, 0xfbbf24, 12, 4.6);
}

/**
 * ミス ／ ゲームオーバー余韻中の更新（空き通路センタリング・第1拍ビクッ描画オフセット・動的ディレイ後の Death 後ろ倒れ＆バラバラ発動）
 * @param {number} dt 秒
 */
export function updateMissPresentation(dt) {
  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  ensureLifecycleSync();
  afterglowAnimState.elapsed += safeDt;

  // 通路中心センタリング＋安全な空き倒れ方向へ滑らか補間（論理座標は一切揺らさず camera.js の背中重心注視ガタつき 0px）
  player.x = expLerp(safeFinite(player.x, 0), afterglowAnimState.targetX, 12, safeDt);
  player.z = expLerp(safeFinite(player.z, 0), afterglowAnimState.targetZ, 12, safeDt);
  player.rotY = expLerpAngle(safeFinite(player.rotY, 0), afterglowAnimState.targetRotY, 14, safeDt);

  // 第2拍：等速爆風が自然に消え切るタイミングで既存 Death（後ろ倒れ＆バラバラ）を発動
  if (!afterglowAnimState.deathStarted && afterglowAnimState.elapsed >= afterglowAnimState.deathDelaySec) {
    afterglowAnimState.deathStarted = true;
    const anim = world3D.playerAnim;
    if (anim) {
      player.morphState = 'sad';
      anim.setMorph('Sad', 1.0);
      if (hasAnimClip(anim, 'Death')) {
        anim.play('Death', { loop: THREE.LoopOnce, timeScale: 1.05, fade: 0.06, force: true });
      } else if (hasAnimClip(anim, 'Sitting')) {
        anim.play('Sitting', { loop: THREE.LoopOnce, timeScale: 1.0, fade: 0.06, force: true });
      }
    }
  }

  // 四方完全封鎖時のみ Death 開始と同時にブロック天面（y = 0.62）へリフトして埋もれを回避
  const desiredY = (afterglowAnimState.deathStarted && afterglowAnimState.liftOnDeath)
    ? MISS_BOXED_IN_LIFT_Y
    : 0;
  player.y = expLerp(safeFinite(player.y, 0), desiredY, 16, safeDt);

  const pg = world3D.playerGroup;
  if (!pg) return;

  // 第1拍初動（0.00〜0.22s）のみ描画メッシュへ減衰ビクッ震え（±0.028u）と軽い仰け反り（最大 -0.14 rad）を適用
  const inFlinch = !afterglowAnimState.deathStarted && afterglowAnimState.elapsed < MISS_HIT_FLINCH_SEC;
  let shakeX = 0;
  let shakeZ = 0;
  if (inFlinch) {
    const flinchRatio = clamp(1.0 - afterglowAnimState.elapsed / MISS_HIT_FLINCH_SEC, 0, 1);
    shakeX = Math.sin(afterglowAnimState.elapsed * 92.0) * MISS_HIT_SHAKE_AMP * flinchRatio;
    shakeZ = Math.cos(afterglowAnimState.elapsed * 78.0) * (MISS_HIT_SHAKE_AMP * 0.72) * flinchRatio;
  }

  pg.visible = true;
  pg.position.set(player.x + shakeX, player.y, player.z + shakeZ);
  pg.rotation.y = player.rotY;

  if (world3D.playerAnim) {
    const targetTiltX = inFlinch
      ? MISS_HIT_TILT_RAD * Math.sin(clamp(afterglowAnimState.elapsed / MISS_HIT_FLINCH_SEC, 0, 1) * Math.PI)
      : 0;
    pg.rotation.x = expLerp(pg.rotation.x, targetTiltX, 24, safeDt);
  } else if (afterglowAnimState.deathStarted) {
    // フォールバックモデル使用時は Death 発動後に安全方向へ後ろ倒れする
    pg.rotation.x = expLerp(pg.rotation.x, -Math.PI * 0.46, 8, safeDt);
  } else {
    const targetTiltX = inFlinch
      ? MISS_HIT_TILT_RAD * Math.sin(clamp(afterglowAnimState.elapsed / MISS_HIT_FLINCH_SEC, 0, 1) * Math.PI)
      : 0;
    pg.rotation.x = expLerp(pg.rotation.x, targetTiltX, 24, safeDt);
  }
}