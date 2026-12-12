/**
 * multi_match.js
 * @version v1.0 (Multi-Player Unified Match Rules, Host CPU Bots, 180s Timer, 45s Sudden-Death Pressure Blocks & 1-4th Ranking - Refactor Phase RF11)
 * @changes
 *   - player_ctrl.js (v2.4) からホスト権威の空き枠CPUボット自律制御（isCellInDangerZone / updateMultiCpuBots）を分離集約し、player_ctrl.js (v2.5) の共通ヘルパー（placeBombForActor / checkActorItemPickups / countActiveBombsForSlot）へ片方向接続
 *   - entity.js (v2.6) からマルチ対戦専用ルール一式（registerMultiMatchCallbacks / finalizeMultiMatch / checkMultiMatchEnd / applyPressureBlockDrop / updateMultiSuddenDeath）を分離集約し、inReadyGrace 保護および即時リターン順序を現行と1ビットも違わず再現する updateMultiMatchTick() を実装
 *   - player_ctrl.js / entity.js / main.js との循環参照を完全排除した片方向 DAG 構造とし、マルチ対戦の物理・AI・サドンデス・順位決着ロジックおよび数値パラメータはすべて現行から無改変で 100% 維持（純粋構造リファクタリング）
 *
 * @history
 *   - v1.0 (Refactor Phase RF11): player_ctrl.js (v2.4) の空き枠CPUボット制御と entity.js (v2.6) のマルチ180秒管理・サドンデス・1〜4位決着を一元集約モジュールへ新規分離
 *
 * Tier 3 業務モジュール：マルチプレイ専用 180秒進行・空き枠CPUボット・残り45秒サドンデス・1〜4位順位決着管理
 */

import {
  MAX_PLAYERS,
  DIRS_4,
  PLAYER_RADIUS,
  PLAYER_BASE_SPEED,
  PLAYER_SPEED_UP_VALUE,
  FIRE_MIN,
  FIRE_MAX,
  CELL_TYPE,
  clamp,
  safeFinite
} from './constants.js?v=1';

import {
  gridToWorldX,
  gridToWorldZ,
  worldToGridCol,
  worldToGridRow,
  gridIndex,
  buildPressureSpiralCells
} from './stages.js?v=1';

import {
  gameState,
  players,
  stageRuntime,
  entities,
  workBuffers,
  swapRemoveAt
} from './world_state.js?v=1';

import { sound } from './audio.js?v=1';

import {
  world3D,
  releaseBombMesh,
  destroySoftBrickVisual,
  startEnemyDeathAnimation,
  showPressureWarningVisual,
  spawnPressureBlockVisual,
  removeEntityMesh
} from './world.js?v=1';

import {
  moveGridActor,
  updateBombPassThroughMasks,
  isCellBlockedForActor,
  expLerpAngle,
  circleIntersectsSquareXZ
} from './physics.js?v=1';

import {
  getLocalPlayer,
  countActiveBombsForSlot,
  placeBombForActor,
  checkActorItemPickups,
  hurtPlayerSlot
} from './player_ctrl.js?v=1';

import { NetworkManager } from './network.js?v=1';
import {
  packRankTuple,
  unpackRankTuple
} from './net_protocol.js?v=1';

/* ============================================================================
 * 1. 定数・コールバック登録・事前確保ワークバッファ（GCスパイク根絶）
 * ========================================================================== */

/** 敵キャラクターの当たり判定半径（サドンデス圧死判定用） */
const ENEMY_HIT_RADIUS = 0.34;

/** マルチ・サドンデス プレッシャーブロック定数（残り45秒開始・0.85秒間隔・0.65秒赤警告予告） */
const SUDDEN_DEATH_START_SEC = 45.0;
const PRESSURE_DROP_INTERVAL_SEC = 0.85;
const PRESSURE_WARN_LEAD_SEC = 0.65;

/** サドンデス進行管理ステート（gameState.sessionId 連動で自動リセット） */
const pressureState = {
  sessionId: -1,
  spiralCells: [],
  droppedCount: 0,
  warnedIdx: -1
};

/** Tier 4（main.js）連携コールバック */
const multiMatchCallbacks = {
  onMultiMatchDecided: null
};

/** マルチ決着の二重発火防止ガード（gameState.sessionId 連動自動リセット） */
let multiMatchEndedSessionId = -1;

/** CPU ボット方向候補・判定・移動オプション用の事前確保ワークバッファ（ゼロアロケーション） */
const _cpuDirCandidates = [0, 0, 0, 0];
const _cpuCheckOpts = {
  slot: 0,
  wallPass: false,
  bombPass: false,
  ignoreBombs: false
};
const _cpuMoveOpts = {
  slot: 0,
  radius: PLAYER_RADIUS,
  wallPass: false,
  bombPass: false,
  cornerAssist: true
};

/**
 * Tier 4（main.js）からマルチ決着通知コールバックを登録
 * @param {{onMultiMatchDecided?: (ranks: Array<object>, reason: string) => void}} [nextCallbacks]
 */
export function registerMultiMatchCallbacks(nextCallbacks = {}) {
  multiMatchCallbacks.onMultiMatchDecided =
    typeof nextCallbacks.onMultiMatchDecided === 'function' ? nextCallbacks.onMultiMatchDecided : null;
}

/* ============================================================================
 * 2. マルチプレイ 1〜4位順位算出 ＆ サバイバル／タイムアップ決着判定
 * ========================================================================== */

/**
 * ホスト権威でマルチ試合の1〜4位確定順位を算出し、全ゲストへ MATCH_END を送出＋ローカル通知を実行
 * @param {'survival'|'timeup'} [reason='timeup']
 * @returns {boolean} 実際に決着を発火した場合 true
 */
function finalizeMultiMatch(reason = 'timeup') {
  if (gameState.mode !== 'multi' || !NetworkManager.isHost) return false;
  if (gameState.phase !== 'playing') return false;

  const curSession = Math.floor(safeFinite(gameState.sessionId, 0));
  if (multiMatchEndedSessionId === curSession) return false;
  multiMatchEndedSessionId = curSession;

  // アクティブ全スロットを収集（生存優先 → スコア降順 → 撃破数降順 → スロット若番順）
  const entries = [];
  for (let s = 0; s < MAX_PLAYERS; s++) {
    const p = players[s];
    if (!p || !p.active) continue;
    entries.push({
      slot: s,
      score: Math.max(0, Math.floor(safeFinite(p.score, 0))),
      kills: Math.max(0, Math.floor(safeFinite(p.kills, 0))),
      alive: Boolean(p.alive && !p.isDead)
    });
  }

  entries.sort((a, b) => {
    if (a.alive !== b.alive) return a.alive ? -1 : 1;
    if (b.score !== a.score) return b.score - a.score;
    if (b.kills !== a.kills) return b.kills - a.kills;
    return a.slot - b.slot;
  });

  const rankTuples = [];
  const decodedRanks = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const rankNum = i + 1;
    const tuple = packRankTuple(rankNum, e.slot, e.score, e.kills, e.alive);
    rankTuples.push(tuple);
    const decoded = unpackRankTuple(tuple);
    if (decoded) decodedRanks.push(decoded);
  }

  if (NetworkManager.isMultiplayerActive) {
    NetworkManager.sendMatchEnd(rankTuples, reason);
  }

  if (multiMatchCallbacks.onMultiMatchDecided) {
    multiMatchCallbacks.onMultiMatchDecided(decodedRanks, reason);
  } else if (NetworkManager.callbacks && typeof NetworkManager.callbacks.onMatchEnd === 'function') {
    NetworkManager.callbacks.onMatchEnd(decodedRanks, reason);
  }

  return true;
}

/**
 * マルチモード・ホスト権威のサバイバル決着チェック（生存プレイヤーが1名以下で即決着）
 * player_ctrl.js / net_handlers.js からも main.js コールバック経由で呼び出し可能
 * @returns {boolean} 決着した場合 true
 */
export function checkMultiMatchEnd() {
  if (gameState.mode !== 'multi' || !NetworkManager.isHost) return false;
  if (gameState.phase !== 'playing') return false;

  let activeCount = 0;
  let aliveCount = 0;
  for (let s = 0; s < MAX_PLAYERS; s++) {
    const p = players[s];
    if (!p || !p.active) continue;
    activeCount += 1;
    if (p.alive && !p.isDead) {
      aliveCount += 1;
    }
  }

  if (activeCount >= 2 && aliveCount <= 1) {
    return finalizeMultiMatch('survival');
  }
  return false;
}

/* ============================================================================
 * 3. マルチ専用 サドンデス・プレッシャーブロック進行（残り45秒〜0秒・決定論的同期）
 * ========================================================================== */

/**
 * 指定セルへプレッシャーブロックを落下・ハードウォール化し、セル上の全対象（レンガ/爆弾/アイテム/敵/自機/CPU）を圧壊処理する
 * @param {number} col
 * @param {number} row
 * @param {boolean} immediate Late Join 等の追いつき設置時は true（落下アニメ・着地音省略）
 * @param {boolean} isMultiGuest
 */
function applyPressureBlockDrop(col, row, immediate, isMultiGuest) {
  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || 19;
  const idx = gridIndex(col, row, cols);
  const wx = gridToWorldX(col, cols);
  const wz = gridToWorldZ(row, rows);

  // 1) 既存ソフトレンガを除去し、ハードウォールへ確定変換
  if (stageRuntime.grid[idx] === CELL_TYPE.SOFT_BRICK) {
    stageRuntime.softBrickCount = Math.max(0, stageRuntime.softBrickCount - 1);
    destroySoftBrickVisual(col, row);
  }
  stageRuntime.grid[idx] = CELL_TYPE.HARD_WALL;

  // 2) 3D 落下ハードブロック配置＆着地フィードバック
  spawnPressureBlockVisual(col, row, immediate);
  if (!immediate) {
    sound.playBrickBreak(`pblock_${col}_${row}`);
    gameState.shakeTimer = Math.max(gameState.shakeTimer, 0.08);
  }

  // 3) 対象セル上の生存爆弾を圧壊消去
  for (let i = entities.bombs.length - 1; i >= 0; i--) {
    const b = entities.bombs[i];
    if (!b || !b.alive) continue;
    if (b.col === col && b.row === row) {
      b.alive = false;
      if (b.mesh) {
        releaseBombMesh(b.mesh);
        b.mesh = null;
      }
      swapRemoveAt(entities.bombs, i);
    }
  }

  // 4) 対象セル上の未回収アイテムを圧壊消去
  for (let i = 0; i < entities.items.length; i++) {
    const it = entities.items[i];
    if (!it || it.collected || it.destroyed) continue;
    if (it.col === col && it.row === row) {
      it.destroyed = true;
      if (it.mesh) {
        removeEntityMesh(it.mesh);
        it.mesh = null;
      }
    }
  }

  // 5) 対象セル上の生存敵を圧死消去（ホスト権威のみ）
  if (!isMultiGuest) {
    for (let e = entities.enemies.length - 1; e >= 0; e--) {
      const en = entities.enemies[e];
      if (!en || !en.alive) continue;
      if (
        (en.col === col && en.row === row) ||
        circleIntersectsSquareXZ(en.x, en.z, ENEMY_HIT_RADIUS * 0.75, wx, wz, 0.44)
      ) {
        en.alive = false;
        if (en.mesh) {
          startEnemyDeathAnimation(en.mesh);
          en.mesh = null;
        }
        swapRemoveAt(entities.enemies, e);
      }
    }
  }

  // 6) ローカル自機との圧死判定（対人自己判定主義・reason='enemy' で耐火所持中でも確実に圧死）
  const lp = getLocalPlayer();
  if (lp && lp.alive && !lp.isDead) {
    if (
      (lp.col === col && lp.row === row) ||
      circleIntersectsSquareXZ(lp.x, lp.z, PLAYER_RADIUS * 0.72, wx, wz, 0.44)
    ) {
      hurtPlayerSlot(lp.slot, 'enemy', -1);
      if (gameState.phase !== 'playing') return;
    }
  }

  // 7) マルチ・ホスト権威：ホスト管理下の空き枠CPUボットの圧死判定
  if (NetworkManager.isHost) {
    for (let s = 0; s < MAX_PLAYERS; s++) {
      const cpu = players[s];
      if (!cpu || !cpu.active || !cpu.isAI || !cpu.alive || cpu.isDead) continue;
      if (
        (cpu.col === col && cpu.row === row) ||
        circleIntersectsSquareXZ(cpu.x, cpu.z, PLAYER_RADIUS * 0.72, wx, wz, 0.44)
      ) {
        hurtPlayerSlot(s, 'enemy', -1);
        if (gameState.phase !== 'playing') return;
      }
    }
  }
}

/**
 * マルチモード残り 45 秒以下のサドンデス・プレッシャーブロックを決定論的に進行させる
 * ※ホスト・ゲスト双方が timeRemainingSec 基準で同一計算するため、追加通信量 0 バイトで完全同期＆Late Join 自動追いつき対応
 * @param {boolean} isMulti
 * @param {boolean} isMultiGuest
 */
function updateMultiSuddenDeath(isMulti, isMultiGuest) {
  if (!isMulti || gameState.phase !== 'playing') return;

  const curSession = Math.floor(safeFinite(gameState.sessionId, 0));
  if (pressureState.sessionId !== curSession) {
    pressureState.sessionId = curSession;
    pressureState.spiralCells = buildPressureSpiralCells(
      stageRuntime.cols || 11,
      stageRuntime.rows || 19
    );
    pressureState.droppedCount = 0;
    pressureState.warnedIdx = -1;
  }

  const remainSec = Math.max(0, safeFinite(gameState.timeRemainingSec, 180));
  if (remainSec > SUDDEN_DEATH_START_SEC) return;

  const cells = pressureState.spiralCells;
  if (!cells || cells.length === 0) return;

  const elapsedSD = SUDDEN_DEATH_START_SEC - remainSec;
  const expectedDrops = clamp(
    Math.floor(elapsedSD / PRESSURE_DROP_INTERVAL_SEC),
    0,
    cells.length
  );

  // 1) 落下時刻到達分を決定論的に順次実行（Late Join 等で2個以上遅れている場合は即時設置で追いつき）
  while (pressureState.droppedCount < expectedDrops) {
    const idx = pressureState.droppedCount;
    pressureState.droppedCount += 1;
    const cell = cells[idx];
    if (!cell) continue;
    const isCatchUp = (expectedDrops - pressureState.droppedCount) >= 2;
    applyPressureBlockDrop(cell.col, cell.row, isCatchUp, isMultiGuest);
    if (gameState.phase !== 'playing') return;
  }

  // 2) 次に落下予定の1セルへ 0.65 秒前から床面赤警告枠を表示
  const nextIdx = pressureState.droppedCount;
  if (nextIdx < cells.length) {
    const nextDropElapsed = (nextIdx + 1) * PRESSURE_DROP_INTERVAL_SEC;
    if (elapsedSD >= (nextDropElapsed - PRESSURE_WARN_LEAD_SEC) && pressureState.warnedIdx < nextIdx) {
      pressureState.warnedIdx = nextIdx;
      const nextCell = cells[nextIdx];
      if (nextCell) {
        showPressureWarningVisual(nextCell.col, nextCell.row);
      }
    }
  }
}

/**
 * マルチプレイ固定物理ステップの時間進行（180秒管理＆決着判定）とサドンデスを一括更新する
 * - 監査是正厳守：inReadyGrace 保護および決着時の即時リターン順序を現行 entity.js (v2.6) と完全一致させる
 * @param {number} dt 秒（固定サブステップ幅）
 * @param {boolean} inReadyGrace 開始直後 0.65s 初手猶予中か
 * @param {boolean} isMultiGuest マルチ・ゲスト端末か
 */
export function updateMultiMatchTick(dt, inReadyGrace, isMultiGuest) {
  if (gameState.mode !== 'multi' || gameState.phase !== 'playing') return;

  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  if (safeDt <= 0) return;

  gameState.elapsedStageSec += safeDt;

  // 1) ホスト権威：サバイバル決着＆180秒タイムアップ管理（ゲストの残り時間は 10Hz tl 平滑同期へ委譲）
  if (!isMultiGuest && !inReadyGrace) {
    if (checkMultiMatchEnd()) return;

    if (gameState.timeRemainingSec > 0) {
      const prevSec = Math.ceil(gameState.timeRemainingSec);
      gameState.timeRemainingSec = Math.max(0, gameState.timeRemainingSec - safeDt);
      const curSec = Math.ceil(gameState.timeRemainingSec);

      if (curSec !== prevSec) {
        gameState.hudDirty = true;
        if (curSec > 0 && curSec <= 10) {
          sound.playTimeWarn();
        }
      }

      if (gameState.timeRemainingSec <= 0) {
        finalizeMultiMatch('timeup');
      }
    }
  }

  if (gameState.phase !== 'playing') return;

  // 2) ホスト・ゲスト共通：残り45秒以下の決定論的サドンデス・プレッシャーブロック進行
  if (!inReadyGrace) {
    updateMultiSuddenDeath(true, Boolean(isMultiGuest));
  }
}

/* ============================================================================
 * 4. ホスト権威 空き枠CPUボット簡易自律制御（安全移動・爆風回避・爆弾設置）
 * ========================================================================== */

/**
 * 指定セルが現在の爆弾ラインまたは継続中爆風の危険圏にあるか簡易判定
 * @param {number} col
 * @param {number} row
 * @returns {boolean}
 */
function isCellInDangerZone(col, row) {
  const blasts = entities.blasts;
  for (let i = 0; i < blasts.length; i++) {
    const bl = blasts[i];
    if (bl && bl.alive && bl.col === col && bl.row === row) {
      return true;
    }
  }

  const bombs = entities.bombs;
  for (let i = 0; i < bombs.length; i++) {
    const b = bombs[i];
    if (!b || !b.alive) continue;
    const range = clamp(b.fireRange, FIRE_MIN, FIRE_MAX);
    if (b.col === col && Math.abs(b.row - row) <= range) return true;
    if (b.row === row && Math.abs(b.col - col) <= range) return true;
  }
  return false;
}

/**
 * ホスト管理下の空き枠 CPU ボット（p.isAI === true）を安全移動＆爆弾設置で駆動する
 * ※ホスト観戦中（ホスト自機撃破後）も継続稼働する
 * @param {number} dt 秒（固定サブステップ幅）
 */
export function updateMultiCpuBots(dt) {
  if (gameState.mode !== 'multi' || !NetworkManager.isHost) return;
  if (gameState.phase !== 'playing') return;

  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  if (safeDt <= 0) return;

  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || 19;

  for (let s = 0; s < MAX_PLAYERS; s++) {
    const cpu = players[s];
    if (!cpu || !cpu.active || !cpu.isAI || !cpu.alive || cpu.isDead) continue;

    if (cpu.invulnTimer > 0) cpu.invulnTimer = Math.max(0, cpu.invulnTimer - safeDt);
    if (cpu.bombCooldown > 0) cpu.bombCooldown = Math.max(0, cpu.bombCooldown - safeDt);
    if (cpu.perfectTimer > 0) cpu.perfectTimer = Math.max(0, cpu.perfectTimer - safeDt);

    cpu.aiDecisionTimer = Math.max(0, safeFinite(cpu.aiDecisionTimer, 0) - safeDt);
    cpu.aiBombCooldown = Math.max(0, safeFinite(cpu.aiBombCooldown, 0) - safeDt);

    const curCol = worldToGridCol(cpu.x, cols);
    const curRow = worldToGridRow(cpu.z, rows);
    cpu.col = curCol;
    cpu.row = curRow;

    _cpuCheckOpts.slot = cpu.slot;
    _cpuCheckOpts.wallPass = Boolean(cpu.hasWallPass);
    _cpuCheckOpts.bombPass = Boolean(cpu.hasBombPass);
    _cpuCheckOpts.ignoreBombs = false;

    const inDangerNow = isCellInDangerZone(curCol, curRow);
    let dirIdx = clamp(Math.floor(safeFinite(cpu.aiDirIdx, s % 4)), 0, 3);
    const curDir = DIRS_4[dirIdx];
    const nextBlocked = isCellBlockedForActor(curCol + curDir.dc, curRow + curDir.dr, _cpuCheckOpts);

    // 1) 進路再評価（壁衝突・危険回避・定期判断）
    if (nextBlocked || inDangerNow || cpu.aiDecisionTimer <= 0) {
      let safeCount = 0;
      let passCount = 0;

      for (let d = 0; d < 4; d++) {
        const nc = curCol + DIRS_4[d].dc;
        const nr = curRow + DIRS_4[d].dr;
        if (isCellBlockedForActor(nc, nr, _cpuCheckOpts)) continue;
        _cpuDirCandidates[passCount++] = d;
        if (!isCellInDangerZone(nc, nr)) {
          safeCount++;
        }
      }

      if (passCount > 0) {
        if (safeCount > 0) {
          // 危険圏外の安全な方向を優先選択
          let pickIdx = Math.floor(Math.random() * safeCount);
          for (let i = 0; i < passCount; i++) {
            const d = _cpuDirCandidates[i];
            const nc = curCol + DIRS_4[d].dc;
            const nr = curRow + DIRS_4[d].dr;
            if (!isCellInDangerZone(nc, nr)) {
              if (pickIdx === 0) {
                dirIdx = d;
                break;
              }
              pickIdx--;
            }
          }
        } else {
          dirIdx = _cpuDirCandidates[Math.floor(Math.random() * passCount)];
        }
      }

      cpu.aiDirIdx = dirIdx;
      cpu.aiDecisionTimer = inDangerNow ? 0.16 : (0.35 + Math.random() * 0.45);
    }

    // 2) 安全時：隣接レンガまたは敵・他プレイヤーが近く、かつ逃げ道が2方向以上ある場合のみ爆弾設置
    if (
      !inDangerNow &&
      cpu.aiBombCooldown <= 0 &&
      cpu.bombCooldown <= 0 &&
      countActiveBombsForSlot(cpu.slot) < cpu.maxBombs
    ) {
      let hasTargetNear = false;
      let escapePaths = 0;

      for (let d = 0; d < 4; d++) {
        const nc = curCol + DIRS_4[d].dc;
        const nr = curRow + DIRS_4[d].dr;
        if (nc <= 0 || nc >= cols - 1 || nr <= 0 || nr >= rows - 1) continue;
        const cType = stageRuntime.grid[gridIndex(nc, nr, cols)];
        if (cType === CELL_TYPE.SOFT_BRICK) {
          hasTargetNear = true;
        } else if (!isCellBlockedForActor(nc, nr, _cpuCheckOpts)) {
          escapePaths++;
        }
      }

      if (hasTargetNear && escapePaths >= 2 && Math.random() < 0.25) {
        if (placeBombForActor(cpu, false)) {
          cpu.aiBombCooldown = 2.4 + Math.random() * 1.4;
          cpu.aiDecisionTimer = 0; // 直ちに退避方向を選択
        }
      } else {
        cpu.aiBombCooldown = 0.6;
      }
    }

    // 3) 共通グリッド移動＋角自動スライド＋爆弾脱出マスク更新
    const activeDir = DIRS_4[dirIdx] || DIRS_4[0];
    const speed = (cpu.hasSpeedUp ? PLAYER_SPEED_UP_VALUE : PLAYER_BASE_SPEED) * 0.88;
    _cpuMoveOpts.slot = cpu.slot;
    _cpuMoveOpts.radius = PLAYER_RADIUS;
    _cpuMoveOpts.wallPass = Boolean(cpu.hasWallPass);
    _cpuMoveOpts.bombPass = Boolean(cpu.hasBombPass);
    _cpuMoveOpts.cornerAssist = true;

    const prevX = cpu.x;
    const prevZ = cpu.z;
    const res = moveGridActor(cpu, activeDir.dc, activeDir.dr, speed, safeDt, _cpuMoveOpts, workBuffers.moveOut);
    cpu.x = res.x;
    cpu.z = res.z;
    cpu.vx = (cpu.x - prevX) / safeDt;
    cpu.vz = (cpu.z - prevZ) / safeDt;
    cpu.col = worldToGridCol(cpu.x, cols);
    cpu.row = worldToGridRow(cpu.z, rows);
    cpu.rotY = expLerpAngle(safeFinite(cpu.rotY, Math.PI), activeDir.rotY, 16, safeDt);
    cpu.morphState = inDangerNow ? 'surprised' : 'neutral';

    updateBombPassThroughMasks(cpu);
    checkActorItemPickups(cpu, false);

    // 4) 3D 位置・アニメーション更新
    const pg = world3D.playerGroups[s];
    if (pg) {
      pg.visible = cpu.invulnTimer > 0 ? (Math.floor(cpu.invulnTimer * 18) % 2 === 0) : true;
      pg.position.set(cpu.x, 0, cpu.z);
      pg.rotation.set(0, cpu.rotY, 0);
    }

    const anim = world3D.playerAnims[s];
    if (anim) {
      const actualSpeed = Math.hypot(cpu.vx, cpu.vz);
      anim.play(actualSpeed > 0.25 ? (cpu.hasSpeedUp ? 'Running' : 'Walking') : 'Idle', {
        timeScale: actualSpeed > 0.25 ? 1.25 : 1.0,
        fade: 0.10
      });
      anim.setMorph(inDangerNow ? 'Surprised' : 'neutral', inDangerNow ? 0.85 : 0);
    }
  }
}