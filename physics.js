/**
 * physics.js
 * @version v2.2 (Crumbling Soft-Brick Blast Raycast Blocking for Chain Detonation Safety - Phase B4)
 * @changes
 *   - computeCrossBlastCells() へ崩壊中ソフトレンガの爆風遮蔽判定（stageRuntime.brickBlastBlockUntil[idx] > gameState.simTimeSec）を追加し、論理盤面が EMPTY でも崩壊中（0.24s）のセルに到達した場合は爆風先端（isEnd = true, hitBrick = false）として停止させることで、同連鎖誘爆による2ブロック貫通およびレンガ陰即死を物理遮断
 *   - 上記 computeCrossBlastCells() の崩壊中レンガ遮蔽およびヘッダー来歴以外の 60Hz 固定タイムステップ・補間ユーティリティ・爆弾脱出マスク・Wall-Aware Smart Axis Resolver・0.42u 角スライド移動・AABB/円判定は v2.1 のまま 100% 維持
 *
 * @history
 *   - v2.1 (Phase G5): moveGridActor() をボンバーマン専用「Wall-Aware Smart Axis Resolver」へ刷新し、斜め入力時の単一軸 100% フルスピード移動・先行斜め曲がり・常時稼働 0.42u 角自動スライド補正を実装
 *   - v2.0 (Phase 7): 縦型スクロールボンバーマン用 60Hz固定タイムステップ＆仮想時計・盤面寸法クランプ・爆弾脱出マスク（0.83u）・2軸独立フォールバック＆0.40u角スライド移動・ゼロアロケーション4方向十字爆風レイキャストを実装
 *
 * Tier 2 機構モジュール：固定刻み物理ループ駆動・仮想時計保護・グリッド移動＆角補正・爆風レイキャスト
 */

import {
  FIXED_FPS,
  FIXED_FRAME_MS,
  MAX_FRAME_DELTA_MS,
  PHYSICS_SUBSTEPS,
  TILE_SIZE,
  CELL_TYPE,
  DIRS_4,
  PLAYER_RADIUS,
  CORNER_ASSIST_THRESHOLD,
  BOMB_EXIT_THRESHOLD,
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
  stageRuntime,
  entities,
  workBuffers
} from './world_state.js?v=1';

/* ============================================================================
 * 1. 固定タイムステップ・アキュムレータ内部状態（第4章 4.2 準拠）
 * ========================================================================== */

/** 未消化の経過時間アキュムレータ（ms） */
let physicsAccumulatorMs = 0;

/** 同座標 NaN 防護用の事前確保出力バッファ（ゼロアロケーション） */
const _defaultDirOut = { nx: 1, ny: 0, dist: 1 };

/** 爆弾セルの衝突AABB半幅（0.485 + PLAYER_RADIUS 0.34 = 0.825 < BOMB_EXIT_THRESHOLD 0.83 で解除直後スタック 0%） */
const BOMB_COLLISION_HALF = 0.485;

/** 壁・レンガセルの衝突AABB半幅 */
const WALL_COLLISION_HALF = TILE_SIZE * 0.5;

/** 斜めスマート補正対応の角自動スライド補正幅（0.42u：隣柱領域 0.50u に対して 0.08u 安全マージン保持） */
const SMART_CORNER_ASSIST_THRESHOLD = Math.max(CORNER_ASSIST_THRESHOLD, 0.42);

/** 副軸（先行曲がり予約）を有効とみなす最小入力閾値 */
const SECONDARY_AXIS_THRESHOLD = 0.12;

/**
 * 物理アキュムレータを 0 リセット
 * リトライ・ステージ切替・ポーズ復帰・WebGL ロスト復帰時に呼び出してスパイクを防止する
 */
export function resetPhysicsAccumulator() {
  physicsAccumulatorMs = 0;
}

/**
 * 現在のアキュムレータ残量（ms）を取得
 * @returns {number}
 */
export function getPhysicsAccumulatorMs() {
  return physicsAccumulatorMs;
}

/* ============================================================================
 * 2. 60Hz 基準 固定タイムステップ＆サブステップ駆動 ＋ 仮想時計進行（第4章 4.2〜4.3）
 * ========================================================================== */

/**
 * 60Hz 基準の固定タイムステップ・アキュムレータで物理サブステップを実行する
 * - 30Hz / 60Hz / 120Hz ProMotion いずれの端末でも 100% 同一の物理軌道・移動量を保証
 * - iPhone バックグラウンド復帰時の巨大な deltaMs を MAX_FRAME_DELTA_MS (33.33ms) へクランプ
 * - 実実行した物理サブステップ分のみ gameState.simTimeSec（仮想時計）を進めることで壁時計破壊を根絶
 *
 * @param {number} deltaMs 前フレームからの経過時間（ミリ秒）
 * @param {(subDtSec: number, stepIndex: number, subDeltaMs: number) => void} onSubStep サブステップ更新コールバック
 * @param {number} [substeps=PHYSICS_SUBSTEPS] 1固定フレーム(1/60s)あたりのサブステップ分割数
 * @param {boolean} [advanceSimClock=true] gameState.simTimeSec を実物理進捗分だけ進めるか
 * @returns {number} このフレームで実際に実行された物理総時間（秒）
 */
export function stepFixedPhysics(
  deltaMs,
  onSubStep,
  substeps = PHYSICS_SUBSTEPS,
  advanceSimClock = true
) {
  const safeSubsteps = Math.max(1, Math.min(8, Math.floor(safeFinite(substeps, PHYSICS_SUBSTEPS))));
  const fixedSubDeltaMs = FIXED_FRAME_MS / safeSubsteps;
  const fixedSubDtSec = fixedSubDeltaMs * 0.001;

  // 復帰時スパイク・NaN・負の経過時間を完全クランプ
  const rawMs = safeFinite(deltaMs, FIXED_FRAME_MS);
  const clampedMs = clamp(rawMs, 0, MAX_FRAME_DELTA_MS);
  physicsAccumulatorMs = Math.min(physicsAccumulatorMs + clampedMs, MAX_FRAME_DELTA_MS);

  // スパイラル・オブ・デス防止の最大サブステップ回数キャップ
  const maxSteps = safeSubsteps * 2;
  let executed = 0;

  while (executed < maxSteps && physicsAccumulatorMs >= fixedSubDeltaMs) {
    if (advanceSimClock) {
      gameState.simTimeSec += fixedSubDtSec;
    }
    if (typeof onSubStep === 'function') {
      onSubStep(fixedSubDtSec, executed, fixedSubDeltaMs);
    }
    physicsAccumulatorMs -= fixedSubDeltaMs;
    executed++;
  }

  return executed * fixedSubDtSec;
}

/* ============================================================================
 * 3. フレームレート非依存の減衰・補間・角度ユーティリティ（第4章 4.2 準拠）
 * ========================================================================== */

/**
 * 60Hz 1フレーム基準の減衰係数 d_frame をサブステップ数 S へ等価変換する（d_step = d_frame^(1/S)）
 * @param {number} frameDecay60Hz 60Hz 1フレームあたりの減衰係数 (0〜1)
 * @param {number} [substeps=PHYSICS_SUBSTEPS] サブステップ数
 * @returns {number}
 */
export function substepDecayFactor(frameDecay60Hz, substeps = PHYSICS_SUBSTEPS) {
  const d = clamp(safeFinite(frameDecay60Hz, 1), 0.0001, 1);
  const s = Math.max(1, safeFinite(substeps, PHYSICS_SUBSTEPS));
  return Math.pow(d, 1 / s);
}

/**
 * 任意 dt（秒）に対して 60Hz 基準減衰係数を等価適用する指数減衰（v ← v * d^(60 * dt)）
 * @param {number} value 対象値（速度等）
 * @param {number} frameDecay60Hz 60Hz 1フレーム基準の減衰係数 (0〜1)
 * @param {number} dtSec 経過時間（秒）
 * @returns {number}
 */
export function expDamp(value, frameDecay60Hz, dtSec) {
  const v = safeFinite(value, 0);
  const d = clamp(safeFinite(frameDecay60Hz, 1), 0.0001, 1);
  const dt = clamp(safeFinite(dtSec, 0), 0, 0.1);
  if (dt <= 0) return v;
  return v * Math.pow(d, FIXED_FPS * dt);
}

/**
 * フレームレート非依存の指数補間係数（1 - exp(-rate * dt)）を算出
 * @param {number} ratePerSec 追従速度係数（1/秒）
 * @param {number} dtSec 経過時間（秒）
 * @returns {number}
 */
export function expLerpFactor(ratePerSec, dtSec) {
  const rate = Math.max(0.001, safeFinite(ratePerSec, 1));
  const dt = clamp(safeFinite(dtSec, 0), 0, 0.1);
  if (dt <= 0) return 0;
  return 1 - Math.exp(-rate * dt);
}

/**
 * 指数補間（現在値 → 目標値）
 * @param {number} current
 * @param {number} target
 * @param {number} ratePerSec
 * @param {number} dtSec
 * @returns {number}
 */
export function expLerp(current, target, ratePerSec, dtSec) {
  const c = safeFinite(current, 0);
  const t = safeFinite(target, c);
  return c + (t - c) * expLerpFactor(ratePerSec, dtSec);
}

/**
 * 角度差分を [-PI, +PI] へ正規化（最短回転方向を保証）
 * @param {number} deltaRad
 * @returns {number}
 */
export function normalizeAngleDelta(deltaRad) {
  let d = safeFinite(deltaRad, 0);
  const twoPi = Math.PI * 2;
  d = ((d + Math.PI) % twoPi + twoPi) % twoPi - Math.PI;
  return d;
}

/**
 * 最短経路での角度指数補間（ロボットの向き回転等で使用）
 * @param {number} currentRad
 * @param {number} targetRad
 * @param {number} ratePerSec
 * @param {number} dtSec
 * @returns {number}
 */
export function expLerpAngle(currentRad, targetRad, ratePerSec, dtSec) {
  const c = safeFinite(currentRad, 0);
  const t = safeFinite(targetRad, c);
  const diff = normalizeAngleDelta(t - c);
  return c + diff * expLerpFactor(ratePerSec, dtSec);
}

/* ============================================================================
 * 4. 判定タイマー高速減衰・NaN防護・盤面クランプ・基本衝突判定（第4章 4.6 準拠）
 * ========================================================================== */

/**
 * 判定タイマーの高速減衰ヘルパー（1フレーム即0リセット禁止・微振動ブレ防止）
 * @param {number} timerSec 現在のタイマー値（秒）
 * @param {number} dtSec 経過時間（秒）
 * @param {number} [decayRate=2.5] 減衰倍率
 * @returns {number}
 */
export function decayJudgeTimer(timerSec, dtSec, decayRate = 2.5) {
  const cur = Math.max(0, safeFinite(timerSec, 0));
  const dt = Math.max(0, safeFinite(dtSec, 0));
  const rate = Math.max(0.1, safeFinite(decayRate, 2.5));
  return Math.max(0, cur - dt * rate);
}

/**
 * ワールド X 座標を盤面内側通行可能領域へ安全クランプ
 * @param {number} wx
 * @param {number} [radius=PLAYER_RADIUS]
 * @returns {number}
 */
export function clampBoardX(wx, radius = PLAYER_RADIUS) {
  const cols = stageRuntime.cols || 11;
  const minX = gridToWorldX(1, cols) - (WALL_COLLISION_HALF - radius);
  const maxX = gridToWorldX(cols - 2, cols) + (WALL_COLLISION_HALF - radius);
  return clamp(safeFinite(wx, 0), minX, maxX);
}

/**
 * ワールド Z 座標を盤面内側通行可能領域へ安全クランプ
 * @param {number} wz
 * @param {number} [radius=PLAYER_RADIUS]
 * @returns {number}
 */
export function clampBoardZ(wz, radius = PLAYER_RADIUS) {
  const rows = stageRuntime.rows || 25;
  const minZ = gridToWorldZ(1, rows) - (WALL_COLLISION_HALF - radius);
  const maxZ = gridToWorldZ(rows - 2, rows) + (WALL_COLLISION_HALF - radius);
  return clamp(safeFinite(wz, 0), minZ, maxZ);
}

/**
 * 速度成分の NaN / Infinity 遮断 ＆ 絶対値上限クランプ
 * @param {number} v
 * @param {number} [maxAbs=12.0]
 * @returns {number}
 */
export function sanitizeVelocity(v, maxAbs = 12.0) {
  const lim = Math.max(0.1, safeFinite(maxAbs, 12.0));
  return clamp(safeFinite(v, 0), -lim, lim);
}

/**
 * 同座標 NaN ガード付き 2D 単位方向ベクトル算出（距離 < 0.001 時はフォールバック適用）
 * @param {number} dx
 * @param {number} dy
 * @param {{nx: number, ny: number, dist: number}} [outVec] 再利用出力オブジェクト
 * @returns {{nx: number, ny: number, dist: number}}
 */
export function safeUnitDirection2D(dx, dy, outVec = _defaultDirOut) {
  const out = outVec || _defaultDirOut;
  const sdx = safeFinite(dx, 0);
  const sdy = safeFinite(dy, 0);
  const distSq = sdx * sdx + sdy * sdy;
  if (distSq < 0.000001) {
    out.nx = 1;
    out.ny = 0;
    out.dist = 1.0;
    return out;
  }
  const dist = Math.sqrt(distSq);
  out.nx = sdx / dist;
  out.ny = sdy / dist;
  out.dist = dist;
  return out;
}

/**
 * 2D 中心座標＋半幅によるゼロアロケーション AABB 衝突判定
 * @param {number} ax
 * @param {number} ay
 * @param {number} arx
 * @param {number} ary
 * @param {number} bx
 * @param {number} by
 * @param {number} brx
 * @param {number} bry
 * @returns {boolean}
 */
export function intersectsAABB2D(ax, ay, arx, ary, bx, by, brx, bry) {
  return (
    Math.abs(ax - bx) < (arx + brx) &&
    Math.abs(ay - by) < (ary + bry)
  );
}

/**
 * 2D 点（または中心）が指定ボックス内にあるか判定
 * @param {number} px
 * @param {number} py
 * @param {number} bx
 * @param {number} by
 * @param {number} brx
 * @param {number} bry
 * @returns {boolean}
 */
export function intersectsPointBox2D(px, py, bx, by, brx, bry) {
  return (
    Math.abs(px - bx) < brx &&
    Math.abs(py - by) < bry
  );
}

/* ============================================================================
 * 5. ボンバーマン専用 グリッド衝突・爆弾脱出管理・スマート軸解決＆角自動スライド移動
 * ========================================================================== */

/**
 * 円 (cx, cz, radius) と中心 (rx, rz) 半幅 halfW の正方形が重なるか厳密判定（ゼロアロケーション）
 * @param {number} cx
 * @param {number} cz
 * @param {number} radius
 * @param {number} rx
 * @param {number} rz
 * @param {number} halfW
 * @returns {boolean}
 */
export function circleIntersectsSquareXZ(cx, cz, radius, rx, rz, halfW) {
  const nearestX = clamp(cx, rx - halfW, rx + halfW);
  const nearestZ = clamp(cz, rz - halfW, rz + halfW);
  const dx = cx - nearestX;
  const dz = cz - nearestZ;
  return (dx * dx + dz * dz) < (radius * radius);
}

/**
 * 指定マスに生存中の爆弾が存在する場合、その爆弾オブジェクトを返す（ゼロアロケーション）
 * @param {number} col
 * @param {number} row
 * @returns {object|null}
 */
export function findBombAtCell(col, row) {
  const bombs = entities.bombs;
  for (let i = 0; i < bombs.length; i++) {
    const b = bombs[i];
    if (b && b.alive && b.col === col && b.row === row) {
      return b;
    }
  }
  return null;
}

/**
 * 指定マスが対象アクターにとって通行不可（障害物）かを判定
 * @param {number} col
 * @param {number} row
 * @param {{slot?: number, wallPass?: boolean, bombPass?: boolean, ignoreBombs?: boolean}} [opts]
 * @returns {boolean} 通行不可なら true
 */
export function isCellBlockedForActor(col, row, opts = {}) {
  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || 25;
  if (col < 0 || col >= cols || row < 0 || row >= rows) return true;

  const cell = stageRuntime.grid[gridIndex(col, row, cols)];
  if (cell === CELL_TYPE.HARD_WALL) return true;
  if (cell === CELL_TYPE.SOFT_BRICK && !opts.wallPass) return true;

  if (!opts.ignoreBombs && !opts.bombPass) {
    const bomb = findBombAtCell(col, row);
    if (bomb) {
      const slot = Number.isFinite(opts.slot) ? Math.floor(opts.slot) : -1;
      const canPass = slot >= 0 && ((bomb.passThroughMask & (1 << slot)) !== 0);
      if (!canPass) return true;
    }
  }

  return false;
}

/**
 * プレイヤーが設置直後に爆弾の上から抜け切ったか判定し、BOMB_EXIT_THRESHOLD (0.83u) 以上
 * 離れた瞬間に passThroughMask の該当スロットビットを解除して再侵入ブロックを有効化する
 * @param {{slot: number, x: number, z: number}} actor
 */
export function updateBombPassThroughMasks(actor) {
  if (!actor || !Number.isFinite(actor.slot)) return;
  const bit = 1 << actor.slot;
  const bombs = entities.bombs;

  for (let i = 0; i < bombs.length; i++) {
    const b = bombs[i];
    if (!b || !b.alive) continue;
    if ((b.passThroughMask & bit) === 0) continue;

    const dx = Math.abs(actor.x - b.x);
    const dz = Math.abs(actor.z - b.z);
    if (dx >= BOMB_EXIT_THRESHOLD || dz >= BOMB_EXIT_THRESHOLD) {
      b.passThroughMask &= ~bit;
    }
  }
}

/**
 * 円形アクター (cx, cz, radius) が盤面上の壁・レンガ・爆弾と衝突しているか判定
 * @param {number} cx
 * @param {number} cz
 * @param {number} radius
 * @param {{slot?: number, wallPass?: boolean, bombPass?: boolean, ignoreBombs?: boolean}} [opts]
 * @returns {boolean} 衝突していれば true
 */
export function isActorCollidingAt(cx, cz, radius, opts = {}) {
  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || 25;
  const centerCol = worldToGridCol(cx, cols);
  const centerRow = worldToGridRow(cz, rows);
  const wallPass = Boolean(opts.wallPass);
  const bombPass = Boolean(opts.bombPass);
  const ignoreBombs = Boolean(opts.ignoreBombs);
  const slot = Number.isFinite(opts.slot) ? Math.floor(opts.slot) : -1;
  const slotBit = slot >= 0 ? (1 << slot) : 0;

  // 1) 周囲 3x3 セルのハードウォール／ソフトレンガ判定
  for (let dr = -1; dr <= 1; dr++) {
    const r = centerRow + dr;
    for (let dc = -1; dc <= 1; dc++) {
      const c = centerCol + dc;
      if (c < 0 || c >= cols || r < 0 || r >= rows) {
        const wx = gridToWorldX(c, cols);
        const wz = gridToWorldZ(r, rows);
        if (circleIntersectsSquareXZ(cx, cz, radius, wx, wz, WALL_COLLISION_HALF)) {
          return true;
        }
        continue;
      }

      const cell = stageRuntime.grid[gridIndex(c, r, cols)];
      if (cell === CELL_TYPE.HARD_WALL || (cell === CELL_TYPE.SOFT_BRICK && !wallPass)) {
        const wx = gridToWorldX(c, cols);
        const wz = gridToWorldZ(r, rows);
        if (circleIntersectsSquareXZ(cx, cz, radius, wx, wz, WALL_COLLISION_HALF)) {
          return true;
        }
      }
    }
  }

  // 2) 生存中の爆弾との判定（passThroughMask 保護中はすり抜け許可）
  if (!ignoreBombs && !bombPass && entities.bombs.length > 0) {
    const bombs = entities.bombs;
    for (let i = 0; i < bombs.length; i++) {
      const b = bombs[i];
      if (!b || !b.alive) continue;
      if (slotBit !== 0 && (b.passThroughMask & slotBit) !== 0) continue;
      if (circleIntersectsSquareXZ(cx, cz, radius, b.x, b.z, BOMB_COLLISION_HALF)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * 1軸方向の安全な位置移動を試行（衝突時は可能範囲まで寄せるバイナリ/スナップ補正）
 * @param {number} x
 * @param {number} z
 * @param {number} delta
 * @param {'x'|'z'} axis
 * @param {number} radius
 * @param {object} opts
 * @returns {{pos: number, blocked: boolean}}
 */
const _axisStepOut = { pos: 0, blocked: false };

function tryAxisMove(x, z, delta, axis, radius, opts) {
  const start = axis === 'x' ? x : z;
  if (Math.abs(delta) < 0.000001) {
    _axisStepOut.pos = start;
    _axisStepOut.blocked = false;
    return _axisStepOut;
  }

  const target = start + delta;
  const hit = axis === 'x'
    ? isActorCollidingAt(target, z, radius, opts)
    : isActorCollidingAt(x, target, radius, opts);

  if (!hit) {
    _axisStepOut.pos = target;
    _axisStepOut.blocked = false;
    return _axisStepOut;
  }

  // 衝突時は4回二分探索で壁面ギリギリまで滑らかに寄せる（隙間ガタつきゼロ）
  let lo = 0;
  let hi = 1;
  for (let iter = 0; iter < 4; iter++) {
    const mid = (lo + hi) * 0.5;
    const cand = start + delta * mid;
    const midHit = axis === 'x'
      ? isActorCollidingAt(cand, z, radius, opts)
      : isActorCollidingAt(x, cand, radius, opts);
    if (midHit) {
      hi = mid;
    } else {
      lo = mid;
    }
  }

  _axisStepOut.pos = start + delta * lo;
  _axisStepOut.blocked = true;
  return _axisStepOut;
}

/** 角自動スライド補正用事前確保出力バッファ（ゼロアロケーション） */
const _cornerAssistOut = { x: 0, z: 0, slid: false };

/**
 * 指定進行軸（x または z）が柱の角に引っかかった際、進行先セルが空いていて
 * 通路中心からのズレが SMART_CORNER_ASSIST_THRESHOLD (0.42u) 以内なら直交方向へ自動スライドする
 * @param {number} nx
 * @param {number} nz
 * @param {'x'|'z'} axis
 * @param {number} dirSign -1 または +1
 * @param {number} maxSlideDist
 * @param {number} radius
 * @param {object} opts
 * @param {number} cols
 * @param {number} rows
 * @returns {{x: number, z: number, slid: boolean}}
 */
function tryCornerSlideAssist(nx, nz, axis, dirSign, maxSlideDist, radius, opts, cols, rows) {
  _cornerAssistOut.x = nx;
  _cornerAssistOut.z = nz;
  _cornerAssistOut.slid = false;

  const curCol = worldToGridCol(nx, cols);
  const curRow = worldToGridRow(nz, rows);

  if (axis === 'x') {
    const nextCol = curCol + dirSign;
    if (!isCellBlockedForActor(nextCol, curRow, opts)) {
      const targetZ = gridToWorldZ(curRow, rows);
      const diffZ = targetZ - nz;
      const absDiffZ = Math.abs(diffZ);
      if (absDiffZ > 0.002 && absDiffZ <= SMART_CORNER_ASSIST_THRESHOLD) {
        const assistDeltaZ = Math.sign(diffZ) * Math.min(absDiffZ, maxSlideDist);
        const ar = tryAxisMove(nx, nz, assistDeltaZ, 'z', radius, opts);
        if (Math.abs(ar.pos - nz) > 0.0002) {
          _cornerAssistOut.z = ar.pos;
          _cornerAssistOut.slid = true;
        }
      }
    }
  } else {
    const nextRow = curRow + dirSign;
    if (!isCellBlockedForActor(curCol, nextRow, opts)) {
      const targetX = gridToWorldX(curCol, cols);
      const diffX = targetX - nx;
      const absDiffX = Math.abs(diffX);
      if (absDiffX > 0.002 && absDiffX <= SMART_CORNER_ASSIST_THRESHOLD) {
        const assistDeltaX = Math.sign(diffX) * Math.min(absDiffX, maxSlideDist);
        const ar = tryAxisMove(nx, nz, assistDeltaX, 'x', radius, opts);
        if (Math.abs(ar.pos - nx) > 0.0002) {
          _cornerAssistOut.x = ar.pos;
          _cornerAssistOut.slid = true;
        }
      }
    }
  }

  return _cornerAssistOut;
}

/**
 * ボンバーマン専用 グリッド移動（Wall-Aware Smart Axis Resolver ＋ 常時稼働 0.42u 自動コーナースライド補正）
 * - 状況A（主軸P通行可・副軸S壁ブロック）：主軸Pへ 100% フルスピード直進（斜め減速 0%）
 * - 状況B（主軸P壁ブロック・副軸S通行可）：主軸角補正を優先評価し、まだ角手前なら副軸Sへ 100% フルスピード自動迂回（角到来で主軸へ自動吸い込み）
 * - 状況C（十字路・広場でP/S両方通行可）：ヒステリシス確定済みの主軸Pへ 100% フルスピード直進（勝手な曲がり 0%）
 * - 状況D（柱角接触）：斜め入力中でも 0.42u 角自動スライド補正を常時稼働（主軸→副軸の順で安全解決）
 *
 * @param {{x: number, z: number, slot?: number}} actor
 * @param {number} inputX -1..+1（右が +1）
 * @param {number} inputZ -1..+1（下が +1、上が -1）
 * @param {number} speed 移動速度（ユニット/秒）
 * @param {number} dtSec 固定サブステップ秒
 * @param {{slot?: number, radius?: number, wallPass?: boolean, bombPass?: boolean, cornerAssist?: boolean}} [opts]
 * @param {{x: number, z: number, moved: boolean}} [outTarget] 再利用出力オブジェクト
 * @returns {{x: number, z: number, moved: boolean}}
 */
export function moveGridActor(actor, inputX, inputZ, speed, dtSec, opts = {}, outTarget = workBuffers.moveOut) {
  const out = outTarget || workBuffers.moveOut;
  const curX = safeFinite(actor.x, 0);
  const curZ = safeFinite(actor.z, 0);
  const safeDt = clamp(safeFinite(dtSec, 0), 0, 0.05);
  const safeSpeed = Math.max(0, safeFinite(speed, 0));
  const radius = safeFinite(opts.radius, PLAYER_RADIUS);
  const enableAssist = opts.cornerAssist !== false;

  const ix = clamp(safeFinite(inputX, 0), -1, 1);
  const iz = clamp(safeFinite(inputZ, 0), -1, 1);
  const absX = Math.abs(ix);
  const absZ = Math.abs(iz);
  const driveMag = Math.max(absX, absZ);

  if (driveMag < 0.001 || safeSpeed <= 0 || safeDt <= 0) {
    out.x = curX;
    out.z = curZ;
    out.moved = false;
    return out;
  }

  // 単一進行軸 100% フルスピード（斜め入力でも √2 減速ゼロ）
  const stepDist = safeSpeed * safeDt * driveMag;
  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || 25;

  const primaryIsX = absX >= absZ;
  const primaryAxis = primaryIsX ? 'x' : 'z';
  const primaryDir = primaryIsX ? (ix >= 0 ? 1 : -1) : (iz >= 0 ? 1 : -1);

  const secondaryAxis = primaryIsX ? 'z' : 'x';
  const secondaryAbs = primaryIsX ? absZ : absX;
  const hasSecondary = secondaryAbs >= SECONDARY_AXIS_THRESHOLD;
  const secondaryDir = primaryIsX ? (iz >= 0 ? 1 : -1) : (ix >= 0 ? 1 : -1);

  let nx = curX;
  let nz = curZ;

  // 1) 主軸（P）へ 100% フルスピード移動を試行
  const pStart = primaryIsX ? nx : nz;
  const pr = tryAxisMove(nx, nz, primaryDir * stepDist, primaryAxis, radius, opts);
  if (primaryIsX) {
    nx = pr.pos;
  } else {
    nz = pr.pos;
  }

  const pMoved = Math.abs(pr.pos - pStart);
  const remainDist = Math.max(0, stepDist - pMoved);

  // 2) 主軸（P）がブロックされた場合：主軸角自動スライド優先 → 不成立なら副軸（S）自動迂回＆副軸角補正
  if (pr.blocked && remainDist > 0.0005) {
    let resolvedByPrimaryAssist = false;

    if (enableAssist) {
      const ca = tryCornerSlideAssist(nx, nz, primaryAxis, primaryDir, remainDist, radius, opts, cols, rows);
      if (ca.slid) {
        nx = ca.x;
        nz = ca.z;
        resolvedByPrimaryAssist = true;
      }
    }

    if (!resolvedByPrimaryAssist && hasSecondary) {
      const sStart = secondaryAxis === 'x' ? nx : nz;
      const sr = tryAxisMove(nx, nz, secondaryDir * remainDist, secondaryAxis, radius, opts);
      if (secondaryAxis === 'x') {
        nx = sr.pos;
      } else {
        nz = sr.pos;
      }

      const sMoved = Math.abs(sr.pos - sStart);
      const sRemain = Math.max(0, remainDist - sMoved);

      if (sr.blocked && enableAssist && sRemain > 0.0005) {
        const sca = tryCornerSlideAssist(nx, nz, secondaryAxis, secondaryDir, sRemain, radius, opts, cols, rows);
        if (sca.slid) {
          nx = sca.x;
          nz = sca.z;
        }
      }
    }
  }

  nx = clampBoardX(nx, radius);
  nz = clampBoardZ(nz, radius);

  out.x = nx;
  out.z = nz;
  out.moved = Math.hypot(nx - curX, nz - curZ) > 0.0005;
  return out;
}

/* ============================================================================
 * 6. 4方向十字爆風レイキャスト（ゼロアロケーション・ハード壁停止・レンガ1枚＆崩壊中遮蔽停止）
 * ========================================================================== */

/** 事前確保した爆風レイキャスト再利用スロット（最大中心1＋4方向×最大火力5 = 21マス） */
const MAX_RAYCAST_CELLS = 25;
const _defaultBlastRayCells = Array.from({ length: MAX_RAYCAST_CELLS }, () => ({
  col: 0,
  row: 0,
  dirIdx: -1,
  dist: 0,
  isEnd: false,
  hitBrick: false
}));

/**
 * 指定爆弾座標 (originCol, originRow) と火力 fireRange から4方向十字爆風の到達マス一覧を算出する
 * - ハードウォール：手前で停止（マスを含まない）
 * - ソフトブロック（レンガ）：その1マスを hitBrick=true で含めて停止（貫通しない：初代忠実）
 * - 崩壊中ソフトレンガ（brickBlastBlockUntil > simTimeSec）：歩行は即通行可のまま爆風のみ先端停止（同連鎖誘爆貫通遮断）
 * - ゼロアロケーション：事前確保バッファ outCells へ書き込み、有効件数を返す
 *
 * @param {number} originCol
 * @param {number} originRow
 * @param {number} fireRange 1..5
 * @param {Array<object>} [outCells=_defaultBlastRayCells]
 * @returns {{count: number, cells: Array<object>}}
 */
const _raycastResult = { count: 0, cells: _defaultBlastRayCells };

export function computeCrossBlastCells(originCol, originRow, fireRange, outCells = _defaultBlastRayCells) {
  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || 25;
  const range = clamp(Math.floor(safeFinite(fireRange, 1)), 1, 5);
  const buf = outCells || _defaultBlastRayCells;
  const simNow = safeFinite(gameState.simTimeSec, 0);
  const blockUntilArr = stageRuntime.brickBlastBlockUntil;
  let count = 0;

  // 中心マス
  if (count < buf.length) {
    const slot = buf[count++];
    slot.col = originCol;
    slot.row = originRow;
    slot.dirIdx = -1;
    slot.dist = 0;
    slot.isEnd = false;
    slot.hitBrick = false;
  }

  // 4方向（上・下・左・右）レイキャスト
  for (let d = 0; d < DIRS_4.length; d++) {
    const dir = DIRS_4[d];
    for (let step = 1; step <= range; step++) {
      const c = originCol + dir.dc * step;
      const r = originRow + dir.dr * step;

      if (c < 0 || c >= cols || r < 0 || r >= rows) break;

      const idx = gridIndex(c, r, cols);
      const cell = stageRuntime.grid[idx];
      if (cell === CELL_TYPE.HARD_WALL) {
        break;
      }

      if (count >= buf.length) break;
      const slot = buf[count++];
      slot.col = c;
      slot.row = r;
      slot.dirIdx = d;
      slot.dist = step;

      if (cell === CELL_TYPE.SOFT_BRICK) {
        slot.isEnd = true;
        slot.hitBrick = true;
        break; // ソフトブロックは1枚で爆風停止（初代公式仕様）
      }

      if (blockUntilArr && blockUntilArr[idx] > simNow) {
        slot.hitBrick = false;
        slot.isEnd = true;
        break; // 崩壊中ソフトレンガ（0.24s）は歩行即通行可・同連鎖誘爆の爆風のみ遮蔽
      }

      slot.hitBrick = false;
      slot.isEnd = (step === range);
    }
  }

  _raycastResult.count = count;
  _raycastResult.cells = buf;
  return _raycastResult;
}