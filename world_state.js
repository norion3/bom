/**
 * world_state.js
 * @version v2.4 (Item Trap Score Counter, Stage-Start Score Snapshot & Chain Multiplier Comment Fix - Phase F2)
 * @changes
 *   - 全コード監査（2026-12-21）のバランス是正として、アイテム誤爆トラップ敵の得点封鎖カウンタ stageRuntime.itemBonusScoreCount を追加し、purgeWorldState() / prepareStageState() の既存リセット箇所（doorBonusScoreCount と同一箇所）で 0 初期化
 *   - ミス再挑戦ファーム是正として、prepareStageState() で試行開始時点のスコア（gameState.score / players[0].score）とシークレット取得済みキーのスナップショット（stageRuntime.scoreAtStageStart / playerScoreAtStageStart / secretKeysAtStageStart）を記録し、ミス時に試行開始時点へ巻き戻す rollbackScoreForStageRetry() を追加（盤面・敵が全復活する再挑戦仕様と整合）
 *   - 連鎖倍率のコメントを実テーブル CHAIN_KILL_MULTIPLIERS = [1, 2, 3, 4] に一致させた（従来コメントの x1→x2→x4→x8 は実装と不一致だった。倍率の値そのものは不変）
 *   - 上記およびヘッダー来歴以外の全状態・スコア送信ガード・シークレットSSOT＆無限稼ぎ封鎖・崩壊中レンガ爆風遮蔽配列・1周目1-2面補助アイテム判定・配列インプレース管理・連鎖倍率・デバッグ適用・フローティング予約キューは v2.3 のまま 100% 維持
 *
 * @history
 *   - v2.3 (Phase T2): 扉／アイテム誤爆時の爆風クリア待機キュー stageRuntime.pendingTrapSpawns を追加し、purgeWorldState() へインプレース冪等クリアを統合
 *   - v2.2 (Phase B3): 崩壊中ソフトレンガの爆風遮蔽用固定配列 stageRuntime.brickBlastBlockUntil（Float32Array）追加＆冪等クリア、および prepareStageState() における1周目1・2面補助アイテム許可判定（allowEarlySubItem）の generateStageLayout() 連携を実装
 *   - v2.1 (Phase F3): 同一ラン内でのシークレット無限稼ぎを封鎖する gameState.claimedSecretKeys / markCurrentStageSecretClaimed() および単一状態ストア stageRuntime.secret を追加
 *   - v2.0 (Phase 3): 縦型スクロールボンバーマン単一状態ストア（4スロットプレイヤー・全50面＆ボーナス面ランタイム・事前確保 Uint8Array 盤面・初代永続3種/一時5種・連鎖倍率x1〜x8・ソロ＆非デバッグ限定GRAVITY公式スコア確定瞬間1回送信・3パスDOMフローティング予約キュー・デバッグ装備適用）を実装
 *
 * Tier 1 基盤モジュール：全モジュールが共有する単一状態ストア（SSOT）・配列インプレース管理・スコア連携
 */

import {
  ENABLE_DEBUG_TOOLS,
  GRID_COLS,
  SOLO_GRID_ROWS,
  MAX_PLAYERS,
  ROBOT_COLORS,
  PLAYER_INITIAL_LIVES,
  PLAYER_MAX_LIVES,
  PLAYER_SPAWN_INVULN_SEC,
  PERFECT_MAN_DURATION_SEC,
  FIRE_MIN,
  FIRE_MAX,
  BOMB_MIN,
  BOMB_MAX,
  STAGE_TIME_LIMIT_SEC,
  STAGE_READY_GRACE_SEC,
  TOTAL_STAGES,
  CHAIN_KILL_MULTIPLIERS,
  CELL_TYPE,
  clamp,
  safeFinite
} from './constants.js?v=1';

import {
  gridToWorldX,
  gridToWorldZ,
  generateStageLayout,
  getStageDef
} from './stages.js?v=1';

/* ============================================================================
 * 1. GRAVITY 公式スコア送信（第2章 2.2 準拠：ソロ限定・非デバッグ・確定瞬間1回）
 * ========================================================================== */

/**
 * GRAVITY プラットフォーム親枠へ最終スコアを送信
 * @param {number} score
 */
export function submitGravityScore(score) {
  const numeric = Number(score);
  const safeScore = Number.isFinite(numeric) ? Math.max(0, Math.floor(numeric)) : 0;
  try {
    if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
      window.parent.postMessage({ type: 'gameOver', score: safeScore }, '*');
    }
  } catch (err) {
    console.warn('[GravityScore] Failed to submit score:', err);
  }
}

/**
 * 1プレイにつき厳格に1回だけ、確定瞬間のスナップショットスコアを送信
 * ※デバッグ有効時およびマルチプレイ時（mode !== 'solo'）は公式ランキング保護のため完全遮断
 * @returns {boolean} 実際に送信された場合 true
 */
export function reportFinalScoreOnce() {
  if (ENABLE_DEBUG_TOOLS) return false;
  if (gameState.mode !== 'solo') return false;
  if (gameState.hasReportedScore) return false;
  gameState.hasReportedScore = true;
  const snapshot = Number.isFinite(gameState.score) ? Math.max(0, Math.floor(gameState.score)) : 0;
  submitGravityScore(snapshot);
  return true;
}

/* ============================================================================
 * 2. 共有状態オブジェクト（単一参照を維持しプロパティをインプレース更新）
 * ========================================================================== */

/** ゲーム全体進行状態 */
export const gameState = {
  /** 'solo' | 'multi'（Stage A は 'solo' 専用、Stage B で 'multi' 有効化） */
  mode: 'solo',
  /** 'loading' | 'title' | 'playing' | 'miss' | 'stage_clear' | 'bonus_clear' | 'ending' | 'gameover' */
  phase: 'loading',
  /** 初回起動・タイトル待機中の進行停止ガード（第3章 3.4 準拠） */
  isWaitingStart: true,
  /** リザルト完全静止後の省電力スキップフラグ（第5章 5.2 準拠） */
  isResultSettled: false,
  resultSettleTimer: 0,
  /** WebGL コンテキストロスト中フラグ（第4章 4.1 準拠） */
  isContextLost: false,
  /** セッション世代ID（リトライ・ステージ切替ごとにインクリメントして旧タイマーを無効化） */
  sessionId: 0,

  /** スコア・残機・ステージ進行 */
  score: 0,
  lives: PLAYER_INITIAL_LIVES,
  stageNum: 1,
  isBonusStage: false,
  loop: 1,

  /** 制限時間（通常面 200秒・0秒でポンタン10体出現／ボーナス面 30秒無敵） */
  timeRemainingSec: STAGE_TIME_LIMIT_SEC,
  pontanSpawned: false,

  /** 仮想時計（固定物理ステップの実進捗分のみ加算・BG復帰時破壊防止） */
  simTimeSec: 0,
  elapsedStageSec: 0,

  /** 演出タイマー（メインループ dt 駆動） */
  hitstopTimer: 0,
  shakeTimer: 0,
  afterglowTimer: 0,

  /** GRAVITY公式スコア送信済みガード */
  hasReportedScore: false,

  /** 同一ラン内のシークレットボーナス取得済みキー集合（`${loop}_${stageNum}`：ミス再挑戦による無限稼ぎ物理封鎖） */
  claimedSecretKeys: new Set(),

  /** HUD ダーティフラグ（変化フレームのみDOM更新するための合図） */
  hudDirty: true
};

/** デバッグ設定ストア（ENABLE_DEBUG_TOOLS === false 時はロジック層でも常時無効化） */
export const debugConfig = {
  godMode: false,
  selectedStageNum: 1,
  selectedIsBonus: false,
  selectedBonusAfter: 5,
  selectedDropItem: 'fire'
};

/**
 * デバッグ無敵モードが有効か判定（3層遮断のロジック層ガード）
 * @returns {boolean}
 */
export function isDebugGodModeActive() {
  return ENABLE_DEBUG_TOOLS && Boolean(debugConfig.godMode);
}

/**
 * プレイヤー1スロット分の初期オブジェクトを生成（4スロット固定配列用）
 * @param {number} slot 0..3
 * @returns {object}
 */
function createPlayerSlot(slot) {
  const safeSlot = clamp(Math.floor(safeFinite(slot, 0)), 0, MAX_PLAYERS - 1);
  return {
    slot: safeSlot,
    active: safeSlot === 0,
    isLocal: safeSlot === 0,
    isHumanPlayer: safeSlot === 0,
    isAI: false,
    name: safeSlot === 0 ? 'あなた' : `P${safeSlot + 1}`,
    userId: safeSlot === 0 ? 'local_user' : null,
    portrait: '',
    colorIdx: safeSlot % ROBOT_COLORS.length,

    /** 3D ワールド位置・速度・グリッド座標 */
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vz: 0,
    rotY: Math.PI,
    facingDir: 0, // 0:up, 1:down, 2:left, 3:right
    col: 1,
    row: SOLO_GRID_ROWS - 2,

    /** 生存・戦績 */
    alive: safeSlot === 0,
    isDead: false,
    _hasBeenKilled: false,
    score: 0,
    kills: 0,

    /** 初代ボンバーマン忠実パワーアップ：永続3種（ミス後も維持） */
    fireRange: FIRE_MIN,
    maxBombs: BOMB_MIN,
    hasSpeedUp: false,

    /** 初代ボンバーマン忠実パワーアップ：一時5種（ミス時に消失） */
    hasRemote: false,
    hasWallPass: false,
    hasBombPass: false,
    hasFireMan: false,
    perfectTimer: 0,

    /** 操作補助・アクション・演出タイマー */
    invulnTimer: 0,
    bombCooldown: 0,
    bombBufferTimer: 0,
    remoteBufferTimer: 0,
    placeAnimTimer: 0,
    morphState: 'neutral', // 'neutral' | 'angry' | 'surprised' | 'sad'

    /** Stage B マルチ同期用補間ターゲット */
    targetNetX: 0,
    targetNetZ: 0,
    targetRotY: Math.PI,
    lastPacketTime: 0
  };
}

/** 全4スロット固定プレイヤー配列（Stage A は players[0] のみアクティブ） */
export const players = Object.freeze([
  createPlayerSlot(0),
  createPlayerSlot(1),
  createPlayerSlot(2),
  createPlayerSlot(3)
]);

/** ローカル自機（players[0]）の直接エイリアス */
export const player = players[0];

/** 事前確保した最大盤面サイズ（11x35 = 385 セル）の固定 Uint8Array */
const MAX_GRID_CELLS = GRID_COLS * SOLO_GRID_ROWS;

/** 現在のステージ動的ギミック・盤面ランタイム状態 */
export const stageRuntime = {
  mode: 'solo',
  cols: GRID_COLS,
  rows: SOLO_GRID_ROWS,
  stageNum: 1,
  isBonus: false,
  loop: 1,
  seed: 12345678,
  stageDef: getStageDef(1),
  lastLayout: null,

  /** 盤面セル配列（インプレース更新・絶対に再代入しない） */
  grid: new Uint8Array(MAX_GRID_CELLS),
  /** 崩壊中ソフトレンガの誘爆爆風遮蔽終了仮想時刻（秒・インプレース更新・絶対に再代入しない） */
  brickBlastBlockUntil: new Float32Array(MAX_GRID_CELLS),
  softBrickCount: 0,

  /** 出口の扉状態（ソロ通常面のみ exists = true） */
  door: {
    exists: false,
    col: 1,
    row: 1,
    revealed: false,
    open: false,
    blastCooldown: 0,
    revealProtectUntil: 0
  },

  /** 扉／アイテム誤爆時の爆風クリア待機＆順次出現トラップキュー（インプレース更新・絶対に再代入しない） */
  pendingTrapSpawns: [],

  /** 初代オマージュ・シークレットボーナス単一状態ストア（ソロ通常面限定・循環参照ゼロ SSOT） */
  secret: {
    type: null,
    claimed: false,
    spawned: false,
    collected: false,
    col: 1,
    row: 1,
    x: 0,
    z: 0,
    mesh: null,

    /** 条件トラッキング用ステート（全6種共通・ステージ単位でリセット） */
    doorPassedWhileEnemiesAlive: false,
    runTimerAfterDoor: 0,
    cornersMask: 0,
    chainDetonateCount: 0,
    totalDetonateCount: 0,
    bricksBrokenCount: 0,
    killsWithoutBrickBreak: 0
  },

  /** ノーダメージ判定・初手猶予・扉／アイテム誤爆敵スコア上限カウンタ */
  tookDamageInStage: false,
  readyGraceTimer: 0,
  doorBonusScoreCount: 0,
  itemBonusScoreCount: 0,
  bonusSpawnTimer: 0,

  /** ミス再挑戦時のスコア巻き戻し用スナップショット（prepareStageState で試行開始時点を記録） */
  scoreAtStageStart: 0,
  playerScoreAtStageStart: 0,
  secretKeysAtStageStart: [],

  /** 連鎖・1ヒット保証・個体識別用の単調増加シーケンスID */
  nextChainId: 1,
  nextBlastSeq: 1,
  nextBombId: 1,
  nextEnemyId: 1,
  nextItemId: 1,

  /** 同一 chainId における同時撃破カウント管理（x1→x2→x3→x4） */
  chainKillCounts: new Map()
};

/** 入力共有スナップショット（Tier 4 input.js が書き込み、Tier 3 player_ctrl.js が読む） */
export const inputState = {
  moveX: 0,
  moveY: 0,
  bombPressed: false,
  bombHeld: false,
  remotePressed: false,
  remoteHeld: false
};

/** 画面・セーフエリア・DOM実測占有帯スナップショット（dom_ui.js が更新、camera.js 等が読む） */
export const viewportState = {
  w: 390,
  h: 844,
  dpr: 2,
  topOccPx: 82,
  botOccPx: 136,
  topHudH: 30,
  bottomDeckH: 136,
  safeTopPx: 52,
  safeBottomPx: 28
};

/* ============================================================================
 * 3. 共有エンティティ配列（配列インプレース更新原則：絶対に再代入しない）
 * ========================================================================== */

export const entities = Object.freeze({
  bombs: [],
  blasts: [],
  enemies: [],
  items: [],
  particles: []
});

/** 事前確保ワークバッファ（毎フレームのオブジェクト生成をゼロ化） */
export const workBuffers = Object.freeze({
  moveOut: { x: 0, z: 0, moved: false },
  projOut: { x: 0, y: 0, visible: false }
});

/**
 * Tier 3 → Tier 4 フローティングテキスト通知用 事前確保キュー（ゼロアロケーション）
 * 3D X-Z 縦スクロール空間の任意点 (wx, wy, wz) をそのまま 3パスバッチ投影へ引き渡す
 */
const MAX_PENDING_FLOAT_TEXTS = 24;
export const pendingFloatTextQueue = {
  count: 0,
  items: Array.from({ length: MAX_PENDING_FLOAT_TEXTS }, () => ({
    wx: 0,
    wy: 0,
    wz: 0,
    text: '',
    tone: 'amber'
  }))
};

/**
 * フローティングテキスト表示リクエストをゼロアロケーションで予約
 * @param {number} wx ワールドX座標
 * @param {number} wy ワールドY座標（高さ）
 * @param {number} wz ワールドZ座標（奥行き）
 * @param {string} text 表示テキスト
 * @param {'amber'|'sky'|'yellow'|'rose'|'emerald'|'pink'|'purple'} [tone='amber'] 色トーン識別子
 */
export function enqueueFloatText(wx, wy, wz, text, tone = 'amber') {
  if (pendingFloatTextQueue.count >= MAX_PENDING_FLOAT_TEXTS) return;
  const slot = pendingFloatTextQueue.items[pendingFloatTextQueue.count];
  slot.wx = safeFinite(wx, 0);
  slot.wy = safeFinite(wy, 0.8);
  slot.wz = safeFinite(wz, 0);
  slot.text = String(text ?? '');
  slot.tone = tone;
  pendingFloatTextQueue.count++;
}

/**
 * フローティングテキスト予約キューを消費完了リセット
 */
export function clearFloatTextQueue() {
  for (let i = 0; i < pendingFloatTextQueue.count; i++) {
    pendingFloatTextQueue.items[i].text = '';
  }
  pendingFloatTextQueue.count = 0;
}

/* ============================================================================
 * 4. インプレース配列操作 ＆ O(1) スワップ削除ユーティリティ
 * ========================================================================== */

/**
 * 単一エンティティ内の強参照を安全に切断する内部ヘルパー
 * @param {object} item
 */
function releaseEntityRefs(item) {
  if (!item || typeof item !== 'object') return;
  if ('mesh' in item) item.mesh = null;
  if ('ringMesh' in item) item.ringMesh = null;
  if ('ref' in item) item.ref = null;
  if ('owner' in item) item.owner = null;
  if ('_flameRefs' in item) item._flameRefs = null;
  if ('_hitEnemyIds' in item && item._hitEnemyIds instanceof Set) {
    item._hitEnemyIds.clear();
  }
}

/**
 * 配列要素内の強参照を切ってからインプレースで空にする（参照乖離ゼロ）
 * @param {Array<object>} arr
 */
export function clearArrayInPlace(arr) {
  if (!Array.isArray(arr)) return;
  for (let i = 0; i < arr.length; i++) {
    releaseEntityRefs(arr[i]);
  }
  arr.length = 0;
}

/**
 * 順序不要なエンティティ配列からの O(1) スワップ POP 削除（GCゼロ）
 * @param {Array<object>} arr
 * @param {number} index
 */
export function swapRemoveAt(arr, index) {
  const lastIdx = arr.length - 1;
  if (index < 0 || index > lastIdx) return;
  releaseEntityRefs(arr[index]);
  if (index !== lastIdx) {
    arr[index] = arr[lastIdx];
  }
  arr.pop();
}

/* ============================================================================
 * 5. 非同期タイマー完全解放 ＆ 世代管理（第3章 3.3 準拠）
 * ========================================================================== */

const activeTimers = new Set();

/**
 * 現在のセッション世代に紐づいた setTimeout を登録
 * リトライやステージ切替で sessionId が進んだ場合、コールバックは自動無効化される
 * @param {() => void} callback
 * @param {number} delayMs
 * @returns {number}
 */
export function scheduleSessionTimer(callback, delayMs) {
  const capturedSession = gameState.sessionId;
  const safeDelay = Math.max(0, safeFinite(delayMs, 0));
  const id = window.setTimeout(() => {
    activeTimers.delete(id);
    if (gameState.sessionId !== capturedSession) return;
    if (typeof callback === 'function') {
      callback();
    }
  }, safeDelay);
  activeTimers.add(id);
  return id;
}

/**
 * 登録済みの全セッションタイマーを即時解除
 */
export function clearAllSessionTimers() {
  activeTimers.forEach((id) => {
    window.clearTimeout(id);
  });
  activeTimers.clear();
}

/* ============================================================================
 * 6. 入力リセット・スコア加算・連鎖同時撃破倍率・能力リセット・シークレット確定＆デバッグ適用
 * ========================================================================== */

/**
 * 共有入力フィールドを完全初期化（input.js の resetInputState からも呼び出す）
 */
export function resetInputFields() {
  inputState.moveX = 0;
  inputState.moveY = 0;
  inputState.bombPressed = false;
  inputState.bombHeld = false;
  inputState.remotePressed = false;
  inputState.remoteHeld = false;
}

/**
 * stageRuntime.secret の全フィールドを安全にインプレース初期化する内部ヘルパー
 */
function resetStageSecretState() {
  const sec = stageRuntime.secret;
  sec.type = null;
  sec.claimed = false;
  sec.spawned = false;
  sec.collected = false;
  sec.col = 1;
  sec.row = 1;
  sec.x = 0;
  sec.z = 0;
  sec.mesh = null;
  sec.doorPassedWhileEnemiesAlive = false;
  sec.runTimerAfterDoor = 0;
  sec.cornersMask = 0;
  sec.chainDetonateCount = 0;
  sec.totalDetonateCount = 0;
  sec.bricksBrokenCount = 0;
  sec.killsWithoutBrickBreak = 0;
}

/**
 * 現在の周回・ステージのシークレットボーナスを取得済みとして gameState.claimedSecretKeys へ確定登録
 * （同一ラン内のミス再挑戦による無限稼ぎを物理封鎖）
 * @returns {boolean} 初回確定登録に成功した場合 true
 */
export function markCurrentStageSecretClaimed() {
  if (gameState.mode !== 'solo' || gameState.isBonusStage) return false;
  const key = `${Math.max(1, Math.floor(safeFinite(gameState.loop, 1)))}_${clamp(Math.floor(safeFinite(gameState.stageNum, 1)), 1, TOTAL_STAGES)}`;
  if (gameState.claimedSecretKeys.has(key)) {
    stageRuntime.secret.claimed = true;
    stageRuntime.secret.collected = true;
    return false;
  }
  gameState.claimedSecretKeys.add(key);
  stageRuntime.secret.claimed = true;
  stageRuntime.secret.collected = true;
  return true;
}

/**
 * スコア加算（NaN防護・ローカルプレイヤー同期・フローティング予約）
 * @param {number} points 加算点
 * @param {number|undefined} [wx] ワールドX
 * @param {number|undefined} [wy] ワールドY
 * @param {number|undefined} [wz] ワールドZ
 * @param {string|undefined} [label] 表示ラベル
 * @param {'amber'|'sky'|'yellow'|'rose'|'emerald'|'pink'|'purple'} [tone='amber']
 * @param {number} [ownerSlot=0] スコア加算先スロット
 * @returns {number} 実際に加算されたスコア
 */
export function addScore(points, wx, wy, wz, label, tone = 'amber', ownerSlot = 0) {
  const safePts = Number.isFinite(points) ? Math.max(0, Math.floor(points)) : 0;
  if (safePts <= 0) return 0;

  const slotIdx = clamp(Math.floor(safeFinite(ownerSlot, 0)), 0, MAX_PLAYERS - 1);
  if (players[slotIdx]) {
    players[slotIdx].score += safePts;
  }
  if (slotIdx === 0) {
    gameState.score += safePts;
    gameState.hudDirty = true;
  }

  if (Number.isFinite(wx) && Number.isFinite(wz)) {
    const finalText = label || `+${safePts}`;
    enqueueFloatText(wx, safeFinite(wy, 0.9), wz, finalText, tone);
  }
  return safePts;
}

/**
 * 同一 chainId（同時爆破・誘爆連鎖）の敵撃破スコアを倍率テーブル CHAIN_KILL_MULTIPLIERS（x1 → x2 → x3 → x4）で加算
 * @param {number} chainId 連鎖グループID
 * @param {number} basePoints 敵の基本得点
 * @param {number} wx ワールドX
 * @param {number} wy ワールドY
 * @param {number} wz ワールドZ
 * @param {number} [ownerSlot=0] 撃破者スロット
 * @returns {{points: number, mult: number, killIndex: number}}
 */
export function awardChainKillScore(chainId, basePoints, wx, wy, wz, ownerSlot = 0) {
  const safeId = Math.floor(safeFinite(chainId, 0));
  const prevCount = stageRuntime.chainKillCounts.get(safeId) || 0;
  const killIndex = prevCount + 1;
  stageRuntime.chainKillCounts.set(safeId, killIndex);

  // マップ肥大化防止（通常は1ステージ数十件未満）
  if (stageRuntime.chainKillCounts.size > 128) {
    const oldestKey = stageRuntime.chainKillCounts.keys().next().value;
    if (oldestKey !== undefined) {
      stageRuntime.chainKillCounts.delete(oldestKey);
    }
  }

  const multIdx = clamp(killIndex - 1, 0, CHAIN_KILL_MULTIPLIERS.length - 1);
  const mult = CHAIN_KILL_MULTIPLIERS[multIdx];
  const finalPoints = Math.max(0, Math.floor(safeFinite(basePoints, 100) * mult));
  const tone = mult >= 4 ? 'yellow' : (mult >= 2 ? 'amber' : 'sky');
  const label = mult >= 2 ? `+${finalPoints} x${mult}!` : `+${finalPoints}`;

  addScore(finalPoints, wx, wy, wz, label, tone, ownerSlot);
  if (players[ownerSlot]) {
    players[ownerSlot].kills += 1;
  }

  return { points: finalPoints, mult, killIndex };
}

/**
 * ミス再挑戦時のスコア巻き戻し（ソロ専用）
 * - 再挑戦では盤面・敵編成が全復活するため、その試行で得たスコアを試行開始時点へ戻し、
 *   残機を燃料に同一面でスコアを繰り返し稼ぐファームを封鎖する
 * - シークレット取得済みキーも試行開始時点へ戻す（巻き戻しで消えた得点分を再取得可能にし、
 *   claimedSecretKeys の再取得封鎖との不整合＝永久損失を防止）
 */
export function rollbackScoreForStageRetry() {
  gameState.score = stageRuntime.scoreAtStageStart;
  if (players[0]) {
    players[0].score = stageRuntime.playerScoreAtStageStart;
  }
  gameState.claimedSecretKeys.clear();
  for (let i = 0; i < stageRuntime.secretKeysAtStageStart.length; i++) {
    gameState.claimedSecretKeys.add(stageRuntime.secretKeysAtStageStart[i]);
  }
  gameState.hudDirty = true;
}

/**
 * 初代ボンバーマン忠実：ミス時に永続3種（火力・爆弾数・スピード）を維持し、一時5種のみをリセット
 * @param {object} [targetPlayer=player]
 */
export function resetPlayerTemporaryPowers(targetPlayer = player) {
  if (!targetPlayer) return;
  targetPlayer.hasRemote = false;
  targetPlayer.hasWallPass = false;
  targetPlayer.hasBombPass = false;
  targetPlayer.hasFireMan = false;
  targetPlayer.perfectTimer = 0;
  gameState.hudDirty = true;
}

/**
 * プレイヤーのパワーアップ8種をすべて初期状態（火力1・爆弾1・特殊全OFF）へリセット
 * @param {object} [targetPlayer=player]
 */
export function resetPlayerAllPowers(targetPlayer = player) {
  if (!targetPlayer) return;
  targetPlayer.fireRange = FIRE_MIN;
  targetPlayer.maxBombs = BOMB_MIN;
  targetPlayer.hasSpeedUp = false;
  resetPlayerTemporaryPowers(targetPlayer);
}

/**
 * ステージクリア時の残機 +1（初代公式ルール・上限 PLAYER_MAX_LIVES）
 */
export function grantStageClearExtraLife() {
  gameState.lives = clamp(gameState.lives + 1, 1, PLAYER_MAX_LIVES);
  gameState.hudDirty = true;
}

/**
 * デバッグパネルからの装備・無敵・残機設定を自機へ即時適用（3層遮断のロジック層ガード付き）
 * @param {{
 *   godMode?: boolean,
 *   fireRange?: number,
 *   maxBombs?: number,
 *   hasSpeedUp?: boolean,
 *   hasRemote?: boolean,
 *   hasWallPass?: boolean,
 *   hasBombPass?: boolean,
 *   hasFireMan?: boolean,
 *   hasPerfect?: boolean,
 *   lives?: number
 * }} cfg
 * @returns {boolean}
 */
export function applyDebugLoadout(cfg = {}) {
  if (!ENABLE_DEBUG_TOOLS) return false;
  if (typeof cfg.godMode === 'boolean') {
    debugConfig.godMode = cfg.godMode;
  }
  if (Number.isFinite(cfg.fireRange)) {
    player.fireRange = clamp(Math.floor(cfg.fireRange), FIRE_MIN, FIRE_MAX);
  }
  if (Number.isFinite(cfg.maxBombs)) {
    player.maxBombs = clamp(Math.floor(cfg.maxBombs), BOMB_MIN, BOMB_MAX);
  }
  if (typeof cfg.hasSpeedUp === 'boolean') player.hasSpeedUp = cfg.hasSpeedUp;
  if (typeof cfg.hasRemote === 'boolean') player.hasRemote = cfg.hasRemote;
  if (typeof cfg.hasWallPass === 'boolean') player.hasWallPass = cfg.hasWallPass;
  if (typeof cfg.hasBombPass === 'boolean') player.hasBombPass = cfg.hasBombPass;
  if (typeof cfg.hasFireMan === 'boolean') player.hasFireMan = cfg.hasFireMan;
  if (typeof cfg.hasPerfect === 'boolean') {
    player.perfectTimer = cfg.hasPerfect ? PERFECT_MAN_DURATION_SEC : 0;
  }
  if (Number.isFinite(cfg.lives)) {
    gameState.lives = clamp(Math.floor(cfg.lives), 1, PLAYER_MAX_LIVES);
  }
  gameState.hudDirty = true;
  return true;
}

/* ============================================================================
 * 7. 一元パージ ＆ ステージ／ラン初期化関数（第3章 3.3 準拠）
 * ========================================================================== */

/**
 * 全エンティティ配列・連鎖マップ・トラップ待機キュー・シークレット一時状態・タイマー・キューを一元パージ（参照乖離ゼロ）
 * ※3Dシーンからのメッシュ除去は呼び出し元（world.js の clearStageWorld）と連携して行う
 * ※gameState.claimedSecretKeys は同一ラン内の無限稼ぎ封鎖のためここではクリアしない（initNewRunState のみでクリア）
 */
export function purgeWorldState() {
  gameState.sessionId += 1;
  gameState.afterglowTimer = 0;
  gameState.hitstopTimer = 0;
  gameState.shakeTimer = 0;

  stageRuntime.readyGraceTimer = 0;
  stageRuntime.doorBonusScoreCount = 0;
  stageRuntime.itemBonusScoreCount = 0;
  stageRuntime.bonusSpawnTimer = 0;
  stageRuntime.chainKillCounts.clear();
  stageRuntime.brickBlastBlockUntil.fill(0);
  stageRuntime.pendingTrapSpawns.length = 0;
  resetStageSecretState();

  clearAllSessionTimers();
  resetInputFields();
  clearFloatTextQueue();

  clearArrayInPlace(entities.bombs);
  clearArrayInPlace(entities.blasts);
  clearArrayInPlace(entities.enemies);
  clearArrayInPlace(entities.items);
  clearArrayInPlace(entities.particles);
}

/**
 * 指定ステージ（通常1..50／ボーナス面／マルチ）の動的状態を決定論的に構築・初期化
 * @param {{
 *   mode?: 'solo'|'multi',
 *   stageNum?: number,
 *   isBonus?: boolean,
 *   loopNum?: number,
 *   worldSeed?: number,
 *   targetPhase?: 'title'|'playing'
 * }} [options]
 * @returns {ReturnType<typeof generateStageLayout>}
 */
export function prepareStageState(options = {}) {
  purgeWorldState();

  const mode = options.mode === 'multi' ? 'multi' : 'solo';
  const isBonus = mode === 'solo' && Boolean(options.isBonus);
  const stageNum = clamp(Math.floor(safeFinite(options.stageNum, 1)), 1, TOTAL_STAGES);
  const loopNum = Math.max(1, Math.floor(safeFinite(options.loopNum, 1)));
  const targetPhase = options.targetPhase || 'playing';
  const worldSeed = Number.isFinite(options.worldSeed)
    ? (Math.floor(options.worldSeed) >>> 0)
    : ((Math.floor(Math.random() * 89999999) + 10000000) >>> 0);

  // 1周目1・2面の補助アイテム追加可否を自機現在能力で判定（ミス再挑戦による過剰増殖を防止）
  const allowEarlySubItem =
    mode === 'solo' &&
    !isBonus &&
    loopNum === 1 &&
    ((stageNum === 1 && player.maxBombs <= BOMB_MIN) ||
     (stageNum === 2 && player.fireRange <= FIRE_MIN));

  const layout = generateStageLayout({
    mode,
    stageNum,
    isBonus,
    loopNum,
    worldSeed,
    allowEarlySubItem
  });

  // 1) gameState 更新
  gameState.mode = mode;
  gameState.stageNum = stageNum;
  gameState.isBonusStage = isBonus;
  gameState.loop = loopNum;
  gameState.phase = targetPhase;
  gameState.isWaitingStart = (targetPhase !== 'playing');
  gameState.isResultSettled = false;
  gameState.resultSettleTimer = 0;
  gameState.timeRemainingSec = layout.stageDef.timeLimitSec || STAGE_TIME_LIMIT_SEC;
  gameState.pontanSpawned = false;
  gameState.elapsedStageSec = 0;
  gameState.hitstopTimer = 0;
  gameState.shakeTimer = 0;
  gameState.afterglowTimer = 0;
  gameState.hudDirty = true;

  // 2) stageRuntime 盤面インプレース同期（Uint8Array / Float32Array 再代入禁止）
  stageRuntime.mode = mode;
  stageRuntime.cols = layout.cols;
  stageRuntime.rows = layout.rows;
  stageRuntime.stageNum = stageNum;
  stageRuntime.isBonus = isBonus;
  stageRuntime.loop = loopNum;
  stageRuntime.seed = layout.seed;
  stageRuntime.stageDef = layout.stageDef;
  stageRuntime.lastLayout = layout;
  stageRuntime.tookDamageInStage = false;
  stageRuntime.readyGraceTimer = (targetPhase === 'playing') ? STAGE_READY_GRACE_SEC : 0;
  stageRuntime.doorBonusScoreCount = 0;
  stageRuntime.itemBonusScoreCount = 0;
  stageRuntime.bonusSpawnTimer = 0;

  // ミス再挑戦時の巻き戻し基準：この試行の開始時点スコアとシークレット取得済みキーを記録
  stageRuntime.scoreAtStageStart = gameState.score;
  stageRuntime.playerScoreAtStageStart = players[0] ? players[0].score : 0;
  stageRuntime.secretKeysAtStageStart = Array.from(gameState.claimedSecretKeys);

  stageRuntime.grid.fill(CELL_TYPE.EMPTY);
  stageRuntime.grid.set(layout.grid);
  stageRuntime.brickBlastBlockUntil.fill(0);

  let brickCount = 0;
  for (let i = 0; i < layout.grid.length; i++) {
    if (layout.grid[i] === CELL_TYPE.SOFT_BRICK) brickCount++;
  }
  stageRuntime.softBrickCount = brickCount;

  // 3) 出口の扉ランタイム初期化
  if (layout.door) {
    stageRuntime.door.exists = true;
    stageRuntime.door.col = layout.door.col;
    stageRuntime.door.row = layout.door.row;
    stageRuntime.door.revealed = false;
    stageRuntime.door.open = false;
    stageRuntime.door.blastCooldown = 0;
    stageRuntime.door.revealProtectUntil = 0;
  } else {
    stageRuntime.door.exists = false;
    stageRuntime.door.col = 1;
    stageRuntime.door.row = 1;
    stageRuntime.door.revealed = false;
    stageRuntime.door.open = false;
    stageRuntime.door.blastCooldown = 0;
    stageRuntime.door.revealProtectUntil = 0;
  }

  // 3.5) シークレットボーナス状態ストア初期化（ソロ通常面かつ今ラン未取得時のみ有効）
  resetStageSecretState();
  if (mode === 'solo' && !isBonus && layout.stageDef && layout.stageDef.secretType) {
    const claimKey = `${loopNum}_${stageNum}`;
    const alreadyClaimed = gameState.claimedSecretKeys.has(claimKey);
    stageRuntime.secret.claimed = alreadyClaimed;
    stageRuntime.secret.collected = alreadyClaimed;
    stageRuntime.secret.type = alreadyClaimed ? null : layout.stageDef.secretType;
  }

  // 4) 隠しアイテムを entities.items へ事前登録（レンガ破壊で revealed = true 化）
  for (let i = 0; i < layout.hiddenItems.length; i++) {
    const hi = layout.hiddenItems[i];
    const id = stageRuntime.nextItemId++;
    entities.items.push({
      id,
      type: hi.type,
      col: hi.col,
      row: hi.row,
      x: gridToWorldX(hi.col, layout.cols),
      z: gridToWorldZ(hi.row, layout.rows),
      revealed: false,
      collected: false,
      destroyed: false,
      revealProtectUntil: 0,
      mesh: null
    });
  }

  // 5) プレイヤー4スロットの初期位置同期（パワーアップ・選択カラーは維持）
  for (let s = 0; s < MAX_PLAYERS; s++) {
    const p = players[s];
    const sp = layout.playerSpawns.find((item) => item.slot === s) || null;
    if (sp) {
      p.active = true;
      p.alive = true;
      p.isDead = false;
      p._hasBeenKilled = false;
      p.col = sp.col;
      p.row = sp.row;
      p.x = gridToWorldX(sp.col, layout.cols);
      p.y = 0;
      p.z = gridToWorldZ(sp.row, layout.rows);
      p.vx = 0;
      p.vz = 0;
      p.facingDir = sp.row <= 2 ? 1 : 0; // 上端スポーンは下向き、下端スポーンは上向き
      p.rotY = p.facingDir === 1 ? 0 : Math.PI;
      p.invulnTimer = PLAYER_SPAWN_INVULN_SEC;
      p.bombCooldown = 0;
      p.bombBufferTimer = 0;
      p.remoteBufferTimer = 0;
      p.placeAnimTimer = 0;
      p.morphState = 'neutral';
      p.targetNetX = p.x;
      p.targetNetZ = p.z;
      p.targetRotY = p.rotY;
      // ボーナス面は30秒間完全無敵だが、通常パーフェクトタイマーとは独立に isBonusStage で保護
    } else {
      p.active = false;
      p.alive = false;
      p.isDead = true;
    }
  }

  return layout;
}

/**
 * 新規ソロラン（スコア0・残機3・ステージ1・初期能力・シークレット取得履歴リセット）を完全初期化
 * @param {boolean} [startPlaying=true] true で即時プレイ開始、false でタイトル待機状態
 * @returns {ReturnType<typeof generateStageLayout>}
 */
export function initNewRunState(startPlaying = true) {
  gameState.mode = 'solo';
  gameState.score = 0;
  gameState.lives = PLAYER_INITIAL_LIVES;
  gameState.stageNum = 1;
  gameState.isBonusStage = false;
  gameState.loop = 1;
  gameState.hasReportedScore = false;
  gameState.simTimeSec = 0;
  gameState.claimedSecretKeys.clear();

  for (let s = 0; s < MAX_PLAYERS; s++) {
    players[s].score = 0;
    players[s].kills = 0;
    resetPlayerAllPowers(players[s]);
  }

  return prepareStageState({
    mode: 'solo',
    stageNum: 1,
    isBonus: false,
    loopNum: 1,
    targetPhase: startPlaying ? 'playing' : 'title'
  });
}