/**
 * secret_bonus.js
 * @version v1.0 (Solo Stage Secret Bonus 6-Type Unified Condition, Spawn & Pickup Manager - Refactor Phase RF9)
 * @changes
 *   - player_ctrl.js (v2.4) と entity.js (v2.6) に分散していた初代オマージュ・ソロ通常面限定シークレットボーナス6種（B MARK / GODDESS / FIZZ CAN / RETRO PAD / DEV STAR / MASTER CROWN）の出現・条件追跡・集計・取得処理を一元集約モジュールとして新規分離
 *   - 監査是正仕様に基づき、全公開関数（trySpawnStageSecret / updatePlayerSecretProgress / recordSecretBombDetonation / recordSecretBrickBroken / recordSecretEnemyKilled）の先頭へソロ通常面二重ガード（mode === 'solo' && !isBonusStage）を統一実装し、マルチ対戦およびボーナス面への誤干渉を物理封鎖
 *   - 依存先を constants.js / stages.js / world_state.js / audio.js / world.js / presentation.js のみへ限定した完全片方向 DAG とし、出現判定・距離2〜8可視帯優先配置・claimedSecretKeys 無限稼ぎ封鎖・スコア加算＆演出は現行ロジックから 1 数値も改変せず 100% 維持（純粋構造リファクタリング）
 *
 * @history
 *   - v1.0 (Refactor Phase RF9): player_ctrl.js (v2.4) および entity.js (v2.6) からソロ通常面限定シークレットボーナス6種の全ロジックを独立モジュールへ集約分離
 *
 * Tier 3 業務モジュール：ソロ通常面限定シークレットボーナス6種 出現・条件追跡・集計・取得管理
 */

import {
  CELL_TYPE,
  SECRET_TYPES,
  SECRET_META,
  clamp,
  safeFinite
} from './constants.js?v=1';

import {
  gridIndex,
  isHardWallCell
} from './stages.js?v=1';

import {
  gameState,
  player,
  stageRuntime,
  entities,
  markCurrentStageSecretClaimed,
  addScore,
  enqueueFloatText
} from './world_state.js?v=1';

import { sound } from './audio.js?v=1';

import {
  spawnSecretBonusVisual,
  removeSecretBonusVisual,
  spawnParticles
} from './world.js?v=1';

import {
  triggerItemPickupReaction
} from './presentation.js?v=1';

/* ============================================================================
 * 1. 共通ソロ通常面二重ガード（マルチ対戦・ボーナス面への誤干渉を物理封鎖）
 * ========================================================================== */

/**
 * 現在ソロ通常面のプレイ中か判定する共通ガード
 * @returns {boolean}
 */
function isSoloNormalPlaying() {
  return (
    gameState.phase === 'playing' &&
    gameState.mode === 'solo' &&
    !gameState.isBonusStage
  );
}

/* ============================================================================
 * 2. シークレットボーナス安全出現窓口（距離2〜8可視帯優先・重複回避）
 * ========================================================================== */

/**
 * ソロ通常面で条件達成したシークレットボーナスを、自機から距離2〜8マス（画面可視帯優先）の安全な空きマスへ出現させる
 * @param {string|null} [expectedType=null] 指定時は stageRuntime.secret.type と一致する場合のみ出現
 * @returns {boolean} 出現に成功した場合 true
 */
export function trySpawnStageSecret(expectedType = null) {
  if (!isSoloNormalPlaying()) return false;

  const sec = stageRuntime.secret;
  if (!sec || !sec.type || sec.claimed || sec.spawned || sec.collected) return false;
  if (expectedType && sec.type !== expectedType) return false;

  const meta = SECRET_META[sec.type];
  if (!meta) return false;

  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || 35;
  const pCol = clamp(Math.floor(safeFinite(player.col, 1)), 1, cols - 2);
  const pRow = clamp(Math.floor(safeFinite(player.row, rows - 2)), 1, rows - 2);
  const door = stageRuntime.door;

  // 既存アイテム・生存爆弾・扉セルとの重複を回避
  const blockedCells = new Set();
  if (door && door.exists) {
    blockedCells.add(gridIndex(door.col, door.row, cols));
  }
  for (let i = 0; i < entities.items.length; i++) {
    const it = entities.items[i];
    if (it && !it.collected && !it.destroyed) {
      blockedCells.add(gridIndex(it.col, it.row, cols));
    }
  }
  for (let i = 0; i < entities.bombs.length; i++) {
    const b = entities.bombs[i];
    if (b && b.alive) {
      blockedCells.add(gridIndex(b.col, b.row, cols));
    }
  }

  const nearCells = [];
  const fallbackCells = [];

  for (let r = 1; r < rows - 1; r++) {
    for (let c = 1; c < cols - 1; c++) {
      if (isHardWallCell(c, r, cols, rows)) continue;
      const idx = gridIndex(c, r, cols);
      if (stageRuntime.grid[idx] !== CELL_TYPE.EMPTY) continue;
      if (blockedCells.has(idx)) continue;

      const dist = Math.abs(c - pCol) + Math.abs(r - pRow);
      if (dist >= 2 && dist <= 8) {
        nearCells.push({ col: c, row: r });
      } else if (dist >= 1) {
        fallbackCells.push({ col: c, row: r });
      }
    }
  }

  const pool = nearCells.length > 0 ? nearCells : fallbackCells;
  const picked = pool.length > 0
    ? pool[Math.floor(Math.random() * pool.length)]
    : { col: pCol, row: pRow };

  const mesh = spawnSecretBonusVisual(sec.type, picked.col, picked.row);
  if (!mesh) return false;

  sound.playSecretSpawn();
  enqueueFloatText(sec.x, 1.35, sec.z, 'SECRET!', 'yellow');
  return true;
}

/* ============================================================================
 * 3. プレイヤー行動系シークレット条件追跡（B MARK / GODDESS / FIZZ CAN）＆ 取得処理
 * ========================================================================== */

/**
 * ソロ通常面におけるプレイヤー行動系シークレット条件（B MARK / GODDESS / FIZZ CAN）を追跡する
 * @param {typeof player} lp
 * @param {number} dt 秒
 * @param {number} actualSpeed 現在移動速さ
 */
function updatePlayerSecretConditions(lp, dt, actualSpeed) {
  if (!isSoloNormalPlaying() || !lp) return;

  const sec = stageRuntime.secret;
  if (!sec || !sec.type || sec.claimed || sec.spawned || sec.collected) return;

  let hasAliveEnemy = false;
  for (let i = 0; i < entities.enemies.length; i++) {
    if (entities.enemies[i] && entities.enemies[i].alive) {
      hasAliveEnemy = true;
      break;
    }
  }

  // 1) B MARK（6, 12, 18...面）：敵が1体以上残っている状態で露出済みの扉の上を通過する
  if (sec.type === SECRET_TYPES.B_MARK) {
    const door = stageRuntime.door;
    if (hasAliveEnemy && door.exists && door.revealed && lp.col === door.col && lp.row === door.row) {
      trySpawnStageSecret(SECRET_TYPES.B_MARK);
    }
    return;
  }

  // 2) GODDESS（1, 7, 13...面）：敵を全滅させた後、盤面四隅の角マス（4箇所）のうち3箇所を踏む
  if (sec.type === SECRET_TYPES.GODDESS) {
    if (hasAliveEnemy) return;
    const cols = stageRuntime.cols || 11;
    const rows = stageRuntime.rows || 35;
    const maxC = cols - 2;
    const maxR = rows - 2;

    if (lp.col === 1 && lp.row === 1) sec.cornersMask |= 1;
    else if (lp.col === maxC && lp.row === 1) sec.cornersMask |= 2;
    else if (lp.col === 1 && lp.row === maxR) sec.cornersMask |= 4;
    else if (lp.col === maxC && lp.row === maxR) sec.cornersMask |= 8;

    const m = sec.cornersMask;
    const visitedCount = (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1) + ((m >> 3) & 1);
    if (visitedCount >= 3) {
      trySpawnStageSecret(SECRET_TYPES.GODDESS);
    }
    return;
  }

  // 3) FIZZ CAN（4, 10, 16...面）：敵を残したまま扉を通過し、その後3秒間止まらずに走り続ける
  if (sec.type === SECRET_TYPES.FIZZ_CAN) {
    const door = stageRuntime.door;
    if (!sec.doorPassedWhileEnemiesAlive) {
      if (hasAliveEnemy && door.exists && door.revealed && lp.col === door.col && lp.row === door.row) {
        sec.doorPassedWhileEnemiesAlive = true;
        sec.runTimerAfterDoor = 0;
      }
      return;
    }

    if (actualSpeed > 0.45) {
      sec.runTimerAfterDoor += dt;
      if (sec.runTimerAfterDoor >= 3.0) {
        trySpawnStageSecret(SECRET_TYPES.FIZZ_CAN);
      }
    } else {
      sec.runTimerAfterDoor = 0;
    }
  }
}

/**
 * 出現済みシークレットボーナスの取得判定・確定登録（無限稼ぎ封鎖）・スコア加算＆豪華演出
 * @param {typeof player} lp
 */
function checkSecretBonusPickup(lp) {
  if (!isSoloNormalPlaying() || !lp) return;

  const sec = stageRuntime.secret;
  if (!sec || !sec.type || !sec.spawned || sec.collected || sec.claimed) return;

  const dx = lp.x - sec.x;
  const dz = lp.z - sec.z;
  const pickupRadiusSq = 0.58 * 0.58;
  if ((dx * dx + dz * dz) > pickupRadiusSq) return;

  const meta = SECRET_META[sec.type];
  removeSecretBonusVisual();

  if (!markCurrentStageSecretClaimed()) return;

  const pts = meta ? meta.score : 2000;
  const label = meta ? `${meta.shortLabel} +${pts}` : `SECRET! +${pts}`;

  sound.playSecretPickup();
  if (lp.slot === 0) {
    triggerItemPickupReaction(true);
  }
  spawnParticles(sec.x, 0.52, sec.z, meta ? meta.iconHex : 0xfacc15, 18, 5.4);
  spawnParticles(sec.x, 0.52, sec.z, meta ? meta.accentHex : 0xfef08a, 14, 5.0);
  addScore(pts, sec.x, 1.18, sec.z, label, 'yellow', lp.slot);
  gameState.hudDirty = true;
}

/**
 * プレイヤー固定物理ステップから呼び出す統合窓口（行動系3種条件追跡 → 出現済みパネル取得判定）
 * @param {typeof player} lp
 * @param {number} dt 秒
 * @param {number} actualSpeed 現在移動速さ
 */
export function updatePlayerSecretProgress(lp, dt, actualSpeed) {
  if (!isSoloNormalPlaying() || !lp) return;
  updatePlayerSecretConditions(lp, dt, actualSpeed);
  checkSecretBonusPickup(lp);
}

/* ============================================================================
 * 4. 爆弾・レンガ・敵撃破イベント系シークレット集計（RETRO PAD / DEV STAR / MASTER CROWN）
 * ========================================================================== */

/**
 * 爆弾炸裂イベントを記録し、RETRO PAD（誘爆6回 OR 累計爆弾炸裂18発）の出現条件を判定する
 * @param {number} [chainDepth=0] 誘爆連鎖深度（1以上でドミノ誘爆カウント）
 */
export function recordSecretBombDetonation(chainDepth = 0) {
  if (!isSoloNormalPlaying()) return;

  const sec = stageRuntime.secret;
  if (!sec || !sec.type || sec.claimed || sec.spawned || sec.collected) return;

  sec.totalDetonateCount += 1;
  if (safeFinite(chainDepth, 0) >= 1) {
    sec.chainDetonateCount += 1;
  }

  if (
    sec.type === SECRET_TYPES.RETRO_PAD &&
    (sec.chainDetonateCount >= 6 || sec.totalDetonateCount >= 18)
  ) {
    trySpawnStageSecret(SECRET_TYPES.RETRO_PAD);
  }
}

/**
 * ソフトレンガ破壊イベントを記録し、DEV STAR の無破壊判定更新および MASTER CROWN（全レンガ100%破壊）を判定する
 */
export function recordSecretBrickBroken() {
  if (!isSoloNormalPlaying()) return;

  const sec = stageRuntime.secret;
  if (!sec) return;

  sec.bricksBrokenCount += 1;
  if (
    sec.type === SECRET_TYPES.MASTER_CROWN &&
    !sec.claimed &&
    !sec.spawned &&
    !sec.collected &&
    stageRuntime.softBrickCount === 0
  ) {
    trySpawnStageSecret(SECRET_TYPES.MASTER_CROWN);
  }
}

/**
 * 爆風による敵撃破イベントを記録し、DEV STAR（ソフトレンガ無破壊のまま敵3体撃破）の出現条件を判定する
 */
export function recordSecretEnemyKilled() {
  if (!isSoloNormalPlaying()) return;

  const sec = stageRuntime.secret;
  if (
    !sec ||
    sec.type !== SECRET_TYPES.DEV_STAR ||
    sec.claimed ||
    sec.spawned ||
    sec.collected ||
    sec.bricksBrokenCount !== 0
  ) {
    return;
  }

  sec.killsWithoutBrickBreak += 1;
  if (sec.killsWithoutBrickBreak >= 3) {
    trySpawnStageSecret(SECRET_TYPES.DEV_STAR);
  }
}