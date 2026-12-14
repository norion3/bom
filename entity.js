/**
 * entity.js
 * @version v3.0 (Blast-Clear Trap Spawn Queue, Center Sequential Pop-Up with 0.38s Full Grace & Instant Door Reseal - Phase T3)
 * @changes
 *   - constants.js (v2.8) から TRAP_SPAWN_INTERVAL_SEC / TRAP_ENEMY_SPAWN_GRACE_SEC をインポート
 *   - 従来の即時・広範囲ワープ関数 spawnTrapEnemiesAround() を廃止し、爆風クリア待機キュー登録 enqueueTrapEnemyWave()（同一セル重複登録防止・開錠済み扉の 0.000s 即時再封印付き）および固定物理更新 updatePendingTrapSpawns(dt)（対象マス上の爆風完全消滅から 0.04s 後に 0.22s 間隔で扉／アイテム跡地中心から1体ずつ空き方向ラウンドロビン選出でポップアップ出現）へ刷新
 *   - 出現ポップアップ猶予 en.spawnGraceTimer（0.38s）中は移動なし・自機接触なし・爆風無敵（スポーンキル稼ぎ＆極小サイズ撃破演出バグを物理防止）＋床下弧ポップアップアニメ＆終了時の正規 meta.scale 確定復元を実装
 *   - updateStageTimeAndDoor() の扉開錠判定へ stageRuntime.pendingTrapSpawns.length === 0 条件を追加し、triggerTimeoutPontanWave() / debugClearAllEnemies() でのキュー確実クリアおよびフローティング表記の定数連動（DOOR TRAP! x4 / ITEM TRAP! x4）を統合
 *   - 上記扉／アイテム誤爆トラップ刷新およびヘッダー来歴以外の崩壊中ソフトレンガ爆風遮蔽記録・直前爆弾すり抜け防止・0.56u接触＆爆弾シールド・自然等速爆風 updateBlastsVisualOnly()・ソロ制限時間＆ポンタン襲来・ボーナス面30秒進行・爆弾起爆＆ドミノ誘爆・初代3Dギザギザ十字爆風4段階キレ＆26Hz反転アニメ・敵8種AI・デバッグ検証ヘルパーは v2.9 のまま 100% 維持
 *
 * @history
 *   - v2.9 (Phase B5): constants.js (v2.7) の BRICK_BLAST_BLOCK_SEC をインポートし、detonateBomb() でソフトレンガ破壊瞬間に stageRuntime.brickBlastBlockUntil[idx] = simNow + BRICK_BLAST_BLOCK_SEC を記録して崩壊中レンガ誘爆貫通を物理遮断
 *   - v2.8 (Phase N5): 敵移動の forwardOffset ガード＆滑らか反転押し戻し・0.56u接触＆別セル爆弾シールド保護・敵撃破時過剰粒子削減＆colorHex委譲・自然等速爆風 updateBlastsVisualOnly(dt) 追加を実装
 *   - v2.7 (Refactor Phase RF12): ソロ通常面限定シークレットボーナス3種の集計を secret_bonus.js へ、マルチ対戦専用ルール一式を multi_match.js へ委譲してスリム化
 *   - v2.6 (Phase G3): 案B2（奥側ヒンジ開閉木製ドア）に合わせて敵全滅開錠瞬間およびデバッグ全滅開錠時のパーティクル色をエメラルド緑（0x34d399）からクラシック暖金（0xfef08a）へ統一
 *   - v2.5 (Phase F8): ソロ通常面限定シークレットボーナス3種（RETRO PAD: 誘爆6回 OR 炸裂18発 / DEV STAR: レンガ無破壊3体撃破 / MASTER CROWN: 全ソフトレンガ100%破壊）の条件トリガーを detonateBomb() / updateBlasts() へ統合
 *   - v2.4 (Phase C6): 敵撃破時の3Dメッシュ処理を startEnemyDeathAnimation(en.mesh) へ接続し、マルチ残り45秒以下のサドンデス・プレッシャーブロック進行（0.85s間隔・0.65s赤警告予告・決定論的追いつき整合・圧壊処理）を統合
 *   - v2.3 (Phase V6): animateBlastMesh() を初代ボンバーマン実機リズム（4段階キレ＋約26Hz det=+1 ギザギザ交互位相反転フリッカー＋長さ固定1本線細絞り収束）へ刷新
 *   - v2.2 (Phase U4): 3種3層十字爆風バリアント連動（acquireBlastMesh へ dirIdx / isEnd 渡し）・3フェーズ熱波＆中心衝撃リングアニメ刷新・ヒント系フローティング文字3種（EXIT FOUND! / EXIT OPEN! / TIME UP! PONTAN x10!）撤去を実装
 *   - v2.1 (Phase 30): Stage B マルチプレイ ホスト権威／ゲスト描画分岐・対人自己判定主義（hurtPlayerSlot / killerSlot 伝播）・マルチ敵最寄り追跡・180秒サバイバル/スコア1〜4位決着判定を実装
 *   - v2.0 (Phase 12): 縦型スクロールボンバーマン専用の爆弾・0.05sドミノ誘爆・十字爆風・ソフトレンガ・出口扉・敵8種AI（壁通過リフトアップ・ポンタン炎）・200秒ポンタン襲来・30秒無敵ボーナス面・デバッグ検証ヘルパー3種を実装
 *
 * Tier 3 業務モジュール：爆弾・十字爆風・敵8種AI・ソロ扉＆制限時間進行・デバッグ検証アクション管理
 */

import {
  ENABLE_DEBUG_TOOLS,
  MAX_PLAYERS,
  TILE_SIZE,
  CELL_TYPE,
  DIRS_4,
  PLAYER_RADIUS,
  BOMB_FUSE_SEC,
  BOMB_WARN_SEC,
  BOMB_CHAIN_DELAY_SEC,
  BLAST_DURATION_SEC,
  BRICK_BLAST_BLOCK_SEC,
  REVEAL_PROTECT_SEC,
  DOOR_BLAST_COOLDOWN_SEC,
  DOOR_BLAST_SPAWN_COUNT,
  DOOR_BONUS_ENEMY_SCORE_CAP,
  TRAP_SPAWN_INTERVAL_SEC,
  TRAP_ENEMY_SPAWN_GRACE_SEC,
  ITEM_META,
  ENEMY_TYPES,
  ENEMY_META,
  ENEMY_BASE_FLOAT_Y,
  ENEMY_WALL_LIFT_Y,
  PONTAN_TIMEOUT_COUNT,
  clamp,
  safeFinite
} from './constants.js?v=1';

import {
  gridToWorldX,
  gridToWorldZ,
  worldToGridCol,
  worldToGridRow,
  gridIndex,
  isHardWallCell
} from './stages.js?v=1';

import {
  gameState,
  players,
  player,
  stageRuntime,
  entities,
  swapRemoveAt,
  awardChainKillScore,
  enqueueFloatText
} from './world_state.js?v=1';

import { sound } from './audio.js?v=1';
import { getBombBodyMaterial } from './materials.js?v=1';
import {
  acquireBlastMesh,
  releaseBlastMesh,
  releaseBombMesh,
  destroySoftBrickVisual,
  startEnemyDeathAnimation,
  revealDoorVisual,
  setDoorOpenVisual,
  spawnEnemyEntity,
  spawnItemEntity,
  revealItemVisual,
  removeEntityMesh,
  spawnParticles
} from './world.js?v=1';

import {
  computeCrossBlastCells,
  isCellBlockedForActor,
  expLerp,
  expLerpAngle,
  circleIntersectsSquareXZ
} from './physics.js?v=1';

import {
  triggerHazardReaction
} from './presentation.js?v=1';

import {
  getLocalPlayer,
  hurtPlayer,
  hurtPlayerSlot,
  triggerBonusStageClear
} from './player_ctrl.js?v=1';

import {
  recordSecretBombDetonation,
  recordSecretBrickBroken,
  recordSecretEnemyKilled
} from './secret_bonus.js?v=1';

import {
  updateMultiMatchTick
} from './multi_match.js?v=1';

import { NetworkManager } from './network.js?v=1';

/* ============================================================================
 * 1. 内部定数・事前確保ワークバッファ（GCスパイク根絶）
 * ========================================================================== */

/** 敵キャラクターの爆風当たり判定半径 */
const ENEMY_HIT_RADIUS = 0.34;

/** プレイヤーと敵の接触判定距離（0.56u：ボディ同士の見た目と一致・角かすり＆爆弾越し理不尽死を防止） */
const ENEMY_CONTACT_DIST = 0.56;

/** 別セル爆弾シールド保護の敵外側距離閾値（0.50u 以上外側なら爆弾が盾として機能） */
const BOMB_SHIELD_OUTER_DIST_SQ = 0.50 * 0.50;

/** 敵Uターン反転時の中心超過クランプ上限（0.14u：瞬間ワープ違和感防止＆爆弾非重なり） */
const ENEMY_UTURN_OFFSET_CLAMP = 0.14;

/** 爆風セルの当たり判定半幅（1.0u マスよりわずかに絞り角かすり理不尽死を防止） */
const BLAST_HIT_HALF = 0.41;

/** 爆風の距離あたり展開ディレイ（秒：火力5先端でも 0.04s ≒ 2.4F で視覚と判定を両立） */
const BLAST_DIST_DELAY_SEC = 0.008;

/** 扉／アイテム誤爆トラップの爆風消滅後マージン（秒）および床下ポップアップ弧高さ */
const TRAP_BLAST_CLEAR_MARGIN_SEC = 0.04;
const TRAP_POPUP_ARC_HEIGHT = 0.36;

/** 敵AI方向選択・トラップ空き方向選出用の事前確保候補バッファ（ゼロアロケーション） */
const _dirCandidates = [0, 0, 0, 0];
const _dirWeights = [0, 0, 0, 0];
const _openTrapDirs = [0, 0, 0, 0];

/** 敵移動判定用の事前確保オプションオブジェクト */
const _enemyMoveOpts = {
  slot: -1,
  wallPass: false,
  bombPass: false,
  ignoreBombs: false
};

/* ============================================================================
 * 2. ソロ制限時間・200秒ポンタン襲来・ボーナス面30秒進行・出口扉自動開錠
 * ========================================================================== */

/**
 * 200秒タイムアップ時（またはデバッグ即召喚時）に既存敵を消去しポンタン10体を盤面へ出現させる（ソロ専用）
 */
function triggerTimeoutPontanWave() {
  gameState.pontanSpawned = true;
  gameState.hudDirty = true;

  // 待機中のトラップ出現キューを確実に破棄（ポンタン襲来との競合防止）
  if (stageRuntime.pendingTrapSpawns) {
    stageRuntime.pendingTrapSpawns.length = 0;
  }

  // 1) 既存の生存敵をすべて消去（初代公式仕様：入れ替わりで消滅）
  for (let i = entities.enemies.length - 1; i >= 0; i--) {
    const en = entities.enemies[i];
    if (en && en.alive) {
      spawnParticles(en.x, Math.max(0.3, en.y + 0.3), en.z, 0xf97316, 6, 4.0);
    }
    if (en && en.mesh) {
      removeEntityMesh(en.mesh);
    }
    swapRemoveAt(entities.enemies, i);
  }

  // 2) 安全な空きマス（ハードウォール・ソフトレンガ・爆弾セル・自機直上を除外）を収集
  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || 25;
  const safeCells = [];
  const fallbackCells = [];

  for (let r = 1; r < rows - 1; r++) {
    for (let c = 1; c < cols - 1; c++) {
      const idx = gridIndex(c, r, cols);
      if (stageRuntime.grid[idx] !== CELL_TYPE.EMPTY) continue;

      // 爆弾が置かれているマスは除外（初代テクニック：爆弾の上で待機すれば出現回避）
      let hasBomb = false;
      for (let b = 0; b < entities.bombs.length; b++) {
        const bomb = entities.bombs[b];
        if (bomb && bomb.alive && bomb.col === c && bomb.row === r) {
          hasBomb = true;
          break;
        }
      }
      if (hasBomb) continue;

      const distToPlayer = Math.abs(c - player.col) + Math.abs(r - player.row);
      if (distToPlayer >= 3) {
        safeCells.push({ col: c, row: r });
      } else if (distToPlayer >= 1) {
        fallbackCells.push({ col: c, row: r });
      }
    }
  }

  // Fisher-Yates シャッフル
  const shuffle = (arr) => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
  };
  shuffle(safeCells);
  shuffle(fallbackCells);

  const pool = safeCells.length >= PONTAN_TIMEOUT_COUNT ? safeCells : safeCells.concat(fallbackCells);
  const spawnCount = Math.min(PONTAN_TIMEOUT_COUNT, pool.length);

  for (let i = 0; i < spawnCount; i++) {
    const cell = pool[i];
    const spawned = spawnEnemyEntity(ENEMY_TYPES.PONTAN, cell.col, cell.row);
    if (spawned) {
      spawnParticles(spawned.x, 0.45, spawned.z, 0xfde047, 8, 4.6);
    }
  }

  sound.playPontanAlert();
  triggerHazardReaction('angry');
}

/**
 * ソロステージの制限時間・ボーナス面無限湧き・出口扉の自動開錠を更新
 * @param {number} dt 秒（固定サブステップ）
 * @param {boolean} inReadyGrace 開始直後 0.65s 初手猶予中か
 */
function updateStageTimeAndDoor(dt, inReadyGrace) {
  gameState.elapsedStageSec += dt;

  if (stageRuntime.door.blastCooldown > 0) {
    stageRuntime.door.blastCooldown = Math.max(0, stageRuntime.door.blastCooldown - dt);
  }

  // 1) ボーナス面（30秒完全無敵・制限時間0でクリア遷移・敵8体まで無限補充）
  if (gameState.isBonusStage) {
    if (!inReadyGrace) {
      const prevSec = Math.ceil(gameState.timeRemainingSec);
      gameState.timeRemainingSec = Math.max(0, gameState.timeRemainingSec - dt);
      const curSec = Math.ceil(gameState.timeRemainingSec);
      if (curSec !== prevSec) {
        gameState.hudDirty = true;
        if (curSec > 0 && curSec <= 5) {
          sound.playTimeWarn();
        }
      }

      if (gameState.timeRemainingSec <= 0) {
        triggerBonusStageClear();
        return;
      }

      // ボーナス面敵補充（maxAlive 未満ならプレイヤーから離れた空きマスへ出現）
      const def = stageRuntime.stageDef;
      const maxAlive = (def && def.bonusMaxAlive) ? def.bonusMaxAlive : 8;
      const bonusType = (def && def.bonusEnemyType) ? def.bonusEnemyType : ENEMY_TYPES.BALLOM;

      stageRuntime.bonusSpawnTimer -= dt;
      if (stageRuntime.bonusSpawnTimer <= 0) {
        stageRuntime.bonusSpawnTimer = 0.75;
        if (entities.enemies.length < maxAlive) {
          const cols = stageRuntime.cols || 11;
          const rows = stageRuntime.rows || 25;
          for (let attempt = 0; attempt < 18; attempt++) {
            const c = 1 + Math.floor(Math.random() * (cols - 2));
            const r = 1 + Math.floor(Math.random() * (rows - 2));
            if (isHardWallCell(c, r, cols, rows)) continue;
            if (Math.abs(c - player.col) + Math.abs(r - player.row) < 4) continue;
            const spawned = spawnEnemyEntity(bonusType, c, r);
            if (spawned) {
              spawnParticles(spawned.x, 0.42, spawned.z, 0xfacc15, 6, 3.8);
            }
            break;
          }
        }
      }
    }
    return;
  }

  // 2) 通常ステージ：制限時間 200秒カウントダウン（0秒でポンタン10体出現）
  if (!inReadyGrace && gameState.timeRemainingSec > 0) {
    const prevSec = Math.ceil(gameState.timeRemainingSec);
    gameState.timeRemainingSec = Math.max(0, gameState.timeRemainingSec - dt);
    const curSec = Math.ceil(gameState.timeRemainingSec);

    if (curSec !== prevSec) {
      gameState.hudDirty = true;
      if (curSec > 0 && curSec <= 10) {
        sound.playTimeWarn();
      }
    }

    if (gameState.timeRemainingSec <= 0 && !gameState.pontanSpawned) {
      triggerTimeoutPontanWave();
    }
  }

  // 3) 出口の扉：露出済みかつ生存敵が 0 体・待機トラップキューが空になった瞬間に自動開錠
  const door = stageRuntime.door;
  if (door.exists && door.revealed) {
    let aliveEnemies = 0;
    for (let i = 0; i < entities.enemies.length; i++) {
      if (entities.enemies[i] && entities.enemies[i].alive) {
        aliveEnemies++;
      }
    }
    const hasPendingTraps = Boolean(stageRuntime.pendingTrapSpawns && stageRuntime.pendingTrapSpawns.length > 0);
    const shouldOpen = aliveEnemies === 0 && !hasPendingTraps;
    if (door.open !== shouldOpen) {
      door.open = shouldOpen;
      setDoorOpenVisual(shouldOpen);
      gameState.hudDirty = true;
      if (shouldOpen) {
        const cols = stageRuntime.cols || 11;
        const rows = stageRuntime.rows || 25;
        const dx = gridToWorldX(door.col, cols);
        const dz = gridToWorldZ(door.row, rows);
        sound.playDoorUnlock();
        spawnParticles(dx, 0.45, dz, 0xfef08a, 16, 5.2);
      }
    }
  }
}

/* ============================================================================
 * 3. 扉／アイテム誤爆トラップ：爆風クリア待機キュー ＆ 中心順次ポップアップ出現
 * ========================================================================== */

/**
 * 指定マスに現在も生存中の爆風が存在するか判定（ゼロアロケーション）
 * @param {number} col
 * @param {number} row
 * @returns {boolean}
 */
function hasActiveBlastAtCell(col, row) {
  const blasts = entities.blasts;
  for (let i = 0; i < blasts.length; i++) {
    const bl = blasts[i];
    if (bl && bl.alive && bl.col === col && bl.row === row) {
      return true;
    }
  }
  return false;
}

/**
 * トラップ出現マスの周囲4方向から通行可能な空き方向を収集し、ラウンドロビンで初期向きを決定（ゼロアロケーション）
 * @param {number} col
 * @param {number} row
 * @param {boolean} wallPass
 * @param {number} spawnedIdx
 * @returns {number} 0..3
 */
function pickOpenTrapDirection(col, row, wallPass, spawnedIdx) {
  _enemyMoveOpts.slot = -1;
  _enemyMoveOpts.wallPass = Boolean(wallPass);
  _enemyMoveOpts.bombPass = false;
  _enemyMoveOpts.ignoreBombs = false;

  let openCount = 0;
  for (let d = 0; d < 4; d++) {
    const nc = col + DIRS_4[d].dc;
    const nr = row + DIRS_4[d].dr;
    if (!isCellBlockedForActor(nc, nr, _enemyMoveOpts)) {
      _openTrapDirs[openCount++] = d;
    }
  }

  if (openCount > 0) {
    return _openTrapDirs[spawnedIdx % openCount];
  }
  return spawnedIdx % 4;
}

/**
 * 扉／アイテム誤爆時の敵出現ウェーブを爆風クリア待機キューへ登録する
 * - 同一セルの重複キュー登録を防止
 * - 開錠済み扉を誤爆した瞬間は 0.000s で即座に扉を再封印し、駆け込みクリア抜け穴を物理遮断
 * @param {string} enemyType
 * @param {number} centerCol
 * @param {number} centerRow
 * @param {number} [count=DOOR_BLAST_SPAWN_COUNT]
 * @param {boolean} [isDoorPenalty=false] 扉誤爆由来の場合 true（1ステージ8体得点上限対象）
 */
function enqueueTrapEnemyWave(enemyType, centerCol, centerRow, count = DOOR_BLAST_SPAWN_COUNT, isDoorPenalty = false) {
  const queue = stageRuntime.pendingTrapSpawns;
  if (!queue) return;

  // 開錠中扉を誤爆した同一サブステップで即座に再封印（駆け込みクリア隙間 0.000s）
  if (isDoorPenalty && stageRuntime.door && stageRuntime.door.open) {
    stageRuntime.door.open = false;
    setDoorOpenVisual(false);
    gameState.hudDirty = true;
  }

  // 同一マスへの重複キュー登録を防止
  for (let i = 0; i < queue.length; i++) {
    const existing = queue[i];
    if (existing && existing.col === centerCol && existing.row === centerRow) {
      return;
    }
  }

  const safeCount = Math.max(1, Math.floor(safeFinite(count, DOOR_BLAST_SPAWN_COUNT)));
  queue.push({
    enemyType,
    col: centerCol,
    row: centerRow,
    remaining: safeCount,
    spawnedCount: 0,
    isDoorPenalty: Boolean(isDoorPenalty),
    clearWaitTimer: TRAP_BLAST_CLEAR_MARGIN_SEC,
    nextSpawnTimer: 0
  });
}

/**
 * 待機中の扉／アイテム誤爆トラップキューを固定物理ステップで進行させる
 * - 対象マス上に生存中の爆風が残っている間は出現待機（爆風即死 0%・棚ぼた稼ぎ 0%）
 * - 爆風完全消滅から 0.04s 後に 0.22s 間隔で対象マス中心から1体ずつ空き方向ラウンドロビンでポップアップ出現
 * @param {number} dt 秒（固定サブステップ）
 */
function updatePendingTrapSpawns(dt) {
  const queue = stageRuntime.pendingTrapSpawns;
  if (!queue || queue.length === 0) return;

  for (let i = queue.length - 1; i >= 0; i--) {
    const wave = queue[i];
    if (!wave || wave.remaining <= 0) {
      swapRemoveAt(queue, i);
      continue;
    }

    // 対象マス上に爆風が残っている間は出現を保留（連続誘爆中も完全に待機）
    if (hasActiveBlastAtCell(wave.col, wave.row)) {
      wave.clearWaitTimer = TRAP_BLAST_CLEAR_MARGIN_SEC;
      continue;
    }

    // 爆風消滅後の短いマージン（0.04s）消化
    if (wave.clearWaitTimer > 0) {
      wave.clearWaitTimer = Math.max(0, wave.clearWaitTimer - dt);
      if (wave.clearWaitTimer > 0) continue;
    }

    // 2体目以降の順次出現間隔（0.22s）消化
    if (wave.nextSpawnTimer > 0) {
      wave.nextSpawnTimer = Math.max(0, wave.nextSpawnTimer - dt);
      if (wave.nextSpawnTimer > 0) continue;
    }

    const meta = ENEMY_META[wave.enemyType] || ENEMY_META[ENEMY_TYPES.BALLOM];
    const dirIdx = pickOpenTrapDirection(wave.col, wave.row, Boolean(meta.wallPass), wave.spawnedCount);
    const spawned = spawnEnemyEntity(wave.enemyType, wave.col, wave.row, {
      fromDoorPenalty: wave.isDoorPenalty,
      dirIdx
    });

    if (spawned) {
      const baseScale = safeFinite(meta.scale, 0.88);
      spawned.spawnGraceTimer = TRAP_ENEMY_SPAWN_GRACE_SEC;
      spawned.spawnGraceMax = TRAP_ENEMY_SPAWN_GRACE_SEC;
      spawned.baseScale = baseScale;

      if (spawned.mesh) {
        const initDir = DIRS_4[dirIdx] || DIRS_4[0];
        spawned.mesh.scale.setScalar(baseScale * 0.25);
        spawned.mesh.position.set(spawned.x, spawned.y, spawned.z);
        spawned.mesh.rotation.y = initDir.rotY;
      }
      spawnParticles(spawned.x, 0.35, spawned.z, meta.bodyHex || 0xf43f5e, 6, 3.8);
    }

    wave.spawnedCount += 1;
    wave.remaining -= 1;

    if (wave.remaining <= 0) {
      swapRemoveAt(queue, i);
    } else {
      wave.nextSpawnTimer = TRAP_SPAWN_INTERVAL_SEC;
    }
  }
}

/* ============================================================================
 * 4. 爆弾起爆 ＆ ドミノ誘爆 ＆ 爆風更新（マルチ：ホスト権威／ゲスト描画分岐）
 * ========================================================================== */

/**
 * 1個の爆弾を起爆し、4方向十字爆風生成・レンガ破壊・崩壊中爆風遮蔽記録・アイテム/扉露出・誘爆予約・ソロシークレット条件判定を実行
 * ※マルチモードではホスト権威のみが実行し、NetworkManager.sendDetonate() で全ゲストへ即時通知
 * @param {object} bomb
 * @param {boolean} isMulti
 */
function detonateBomb(bomb, isMulti) {
  if (!bomb || !bomb.alive) return;

  bomb.alive = false;
  if (bomb.mesh) {
    releaseBombMesh(bomb.mesh);
    bomb.mesh = null;
  }
  gameState.hudDirty = true;

  const chainId = bomb.chainId > 0 ? bomb.chainId : (stageRuntime.nextChainId++);
  const chainDepth = Math.max(0, Math.floor(safeFinite(bomb.chainDepth, 0)));
  const blastSeq = stageRuntime.nextBlastSeq++;
  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || (isMulti ? 19 : 25);

  // Stage B マルチ・ホスト権威：起爆イベントを全ゲストへ即時バイパス送信
  if (isMulti && NetworkManager.isHost) {
    NetworkManager.sendDetonate(bomb, chainId, chainDepth);
  }

  sound.playExplode(chainDepth, `bomb_${bomb.id}`);
  gameState.shakeTimer = Math.max(gameState.shakeTimer, chainDepth > 0 ? 0.19 : 0.14);

  // 中心スパークパーティクル
  spawnParticles(bomb.x, 0.45, bomb.z, 0xfbbf24, 14, 5.8);
  spawnParticles(bomb.x, 0.45, bomb.z, 0xf97316, 10, 5.2);

  // ソロ通常面限定シークレット（RETRO PAD）：爆弾炸裂回数＆ドミノ誘爆回数の集計（secret_bonus.js 委譲）
  if (!isMulti) {
    recordSecretBombDetonation(chainDepth);
  }

  // 4方向十字爆風レイキャスト（ゼロアロケーション）
  const ray = computeCrossBlastCells(bomb.col, bomb.row, bomb.fireRange);
  const simNow = gameState.simTimeSec;

  for (let i = 0; i < ray.count; i++) {
    const cellInfo = ray.cells[i];
    const c = cellInfo.col;
    const r = cellInfo.row;
    const wx = gridToWorldX(c, cols);
    const wz = gridToWorldZ(r, rows);

    // 1) 爆風エンティティ生成（O(1) プールから3種形状・向き設定付きで借り出し）
    const blastMesh = acquireBlastMesh(wx, wz, cellInfo.dirIdx, cellInfo.isEnd);
    entities.blasts.push({
      col: c,
      row: r,
      x: wx,
      z: wz,
      dirIdx: cellInfo.dirIdx,
      dist: cellInfo.dist,
      isEnd: cellInfo.isEnd,
      life: BLAST_DURATION_SEC,
      maxLife: BLAST_DURATION_SEC,
      blastSeq,
      chainId,
      ownerSlot: bomb.ownerSlot,
      alive: true,
      mesh: blastMesh
    });

    // 2) ソフトブロック（レンガ）破壊 ＆ 隠しアイテム・出口扉の露出
    if (cellInfo.hitBrick) {
      const idx = gridIndex(c, r, cols);
      if (stageRuntime.grid[idx] === CELL_TYPE.SOFT_BRICK) {
        stageRuntime.grid[idx] = CELL_TYPE.EMPTY;
        if (stageRuntime.brickBlastBlockUntil) {
          stageRuntime.brickBlastBlockUntil[idx] = simNow + BRICK_BLAST_BLOCK_SEC;
        }
        stageRuntime.softBrickCount = Math.max(0, stageRuntime.softBrickCount - 1);
        destroySoftBrickVisual(c, r);
        sound.playBrickBreak(`brick_${c}_${r}`);

        // ソロ通常面限定シークレット（DEV STAR 無破壊判定＆MASTER CROWN 全破壊トリガー：secret_bonus.js 委譲）
        if (!isMulti) {
          recordSecretBrickBroken();
        }

        // 隠しアイテムが埋まっていれば露出（同連鎖誘爆から守る保護タイマー付与）
        for (let k = 0; k < entities.items.length; k++) {
          const it = entities.items[k];
          if (it && !it.revealed && !it.collected && !it.destroyed && it.col === c && it.row === r) {
            it.revealed = true;
            it.revealProtectUntil = simNow + REVEAL_PROTECT_SEC;
            revealItemVisual(it);
            spawnParticles(wx, 0.45, wz, 0xfef08a, 10, 4.4);
          }
        }

        // 出口の扉が埋まっていれば露出（ソロ通常面のみ）
        const door = stageRuntime.door;
        if (!isMulti && door.exists && !door.revealed && door.col === c && door.row === r) {
          door.revealed = true;
          door.revealProtectUntil = simNow + REVEAL_PROTECT_SEC;
          revealDoorVisual();
          sound.playDoorReveal();
          spawnParticles(wx, 0.35, wz, 0x38bdf8, 12, 4.6);
        }
      }
      continue;
    }

    // 3) 爆風到達マス上の他の生存爆弾へドミノ誘爆を予約
    for (let b = 0; b < entities.bombs.length; b++) {
      const other = entities.bombs[b];
      if (!other || !other.alive) continue;
      if (other.col === c && other.row === r) {
        if (other.chainId === 0) {
          other.chainId = chainId;
        }
        other.chainDepth = Math.max(other.chainDepth || 0, chainDepth + 1);
        other.fuseTimer = Math.min(other.fuseTimer, BOMB_CHAIN_DELAY_SEC);
      }
    }

    // 4) すでに露出済みのパワーアップアイテムへの爆風誤爆
    for (let k = 0; k < entities.items.length; k++) {
      const it = entities.items[k];
      if (!it || !it.revealed || it.collected || it.destroyed) continue;
      if (it.col === c && it.row === r && simNow >= it.revealProtectUntil) {
        it.destroyed = true;
        if (it.mesh) {
          removeEntityMesh(it.mesh);
          it.mesh = null;
        }
        sound.playItemBlast();
        spawnParticles(wx, 0.50, wz, 0xf43f5e, 14, 5.2);
        if (!isMulti) {
          // ソロ：アイテム消滅＋爆風クリア後に跡地中心から4体順次ポップアップ出現
          const itemMeta = ITEM_META[it.type];
          const penaltyEnemy = (itemMeta && itemMeta.blastEnemy) ? itemMeta.blastEnemy : ENEMY_TYPES.BALLOM;
          triggerHazardReaction('surprised');
          enqueueFloatText(wx, 1.30, wz, `ITEM TRAP! x${DOOR_BLAST_SPAWN_COUNT}`, 'rose');
          enqueueTrapEnemyWave(penaltyEnemy, c, r, DOOR_BLAST_SPAWN_COUNT, false);
        }
      }
    }

    // 5) すでに露出済みの出口扉への爆風誤爆（ソロ通常面のみ：爆風クリア後に扉中心から4体順次ポップアップ出現・クールダウン3.0s付き）
    const door = stageRuntime.door;
    if (
      !isMulti &&
      door.exists &&
      door.revealed &&
      door.col === c &&
      door.row === r &&
      simNow >= door.revealProtectUntil &&
      door.blastCooldown <= 0
    ) {
      door.blastCooldown = DOOR_BLAST_COOLDOWN_SEC;
      const stageItemType = stageRuntime.stageDef ? stageRuntime.stageDef.itemType : null;
      const stageItemMeta = stageItemType ? ITEM_META[stageItemType] : null;
      const doorEnemy = (stageItemMeta && stageItemMeta.blastEnemy) ? stageItemMeta.blastEnemy : ENEMY_TYPES.BALLOM;

      sound.playItemBlast();
      triggerHazardReaction('surprised');
      spawnParticles(wx, 0.45, wz, 0xf43f5e, 14, 5.2);
      enqueueFloatText(wx, 1.35, wz, `DOOR TRAP! x${DOOR_BLAST_SPAWN_COUNT}`, 'rose');
      enqueueTrapEnemyWave(doorEnemy, c, r, DOOR_BLAST_SPAWN_COUNT, true);
    }
  }
}

/**
 * 盤面上の全生存爆弾を更新（着地スカッシュ・火花・警告脈動・導火線タイムアウト起爆）
 * ※マルチ・ゲスト端末はビジュアル更新のみ担当し、独自起爆は行わない（ホスト DETONATE に完全委譲）
 * @param {number} dt 秒
 * @param {boolean} isMulti
 * @param {boolean} isMultiGuest
 */
function updateBombs(dt, isMulti, isMultiGuest) {
  if (entities.bombs.length === 0) return;
  const t = gameState.simTimeSec;

  for (let i = entities.bombs.length - 1; i >= 0; i--) {
    const b = entities.bombs[i];
    if (!b || !b.alive) {
      if (b && b.mesh) releaseBombMesh(b.mesh);
      swapRemoveAt(entities.bombs, i);
      continue;
    }

    // リモコン爆弾は自動カウントダウンせず、リモコン起爆または誘爆（chainId > 0）時のみカウントダウン
    const shouldCountDown = !b.isRemote || b.remoteDetonated || b.chainId > 0;
    if (shouldCountDown) {
      if (isMultiGuest) {
        // ゲスト端末：視覚脈動用に0.02s下限で減算し、実起爆はホストの DETONATE パケットを待つ
        b.fuseTimer = Math.max(0.02, b.fuseTimer - dt);
      } else {
        b.fuseTimer -= dt;
      }
    }

    // 設置直後の着地スカッシュ＆ストレッチ演出
    if (b.popTimer > 0) {
      b.popTimer = Math.max(0, b.popTimer - dt);
    }

    // 導火線火花パーティクル
    b.sparkTimer -= dt;
    if (b.sparkTimer <= 0) {
      b.sparkTimer = (shouldCountDown && b.fuseTimer <= BOMB_WARN_SEC) ? 0.08 : 0.22;
      spawnParticles(b.x + 0.10, 0.94, b.z + 0.03, 0xfde047, 1, 2.4);
    }

    // 3D ビジュアル更新（警告赤発光・脈動・着地ポヨン）
    if (b.mesh) {
      const body = b.mesh.getObjectByName('bomb-body');
      const spark = b.mesh.getObjectByName('bomb-spark');
      const isWarn = shouldCountDown && b.fuseTimer <= BOMB_WARN_SEC;

      if (body) {
        const useRedMat = isWarn && (Math.floor(t * 18) % 2 === 0);
        body.material = getBombBodyMaterial(useRedMat);
      }
      if (spark) {
        spark.rotation.y = t * 14.0;
        const spScale = 0.85 + Math.sin(t * 28.0 + b.id) * 0.35;
        spark.scale.setScalar(spScale);
      }

      if (b.popTimer > 0) {
        const u = 1.0 - (b.popTimer / 0.16);
        const squash = Math.sin(u * Math.PI * 2.0) * 0.18 * (1.0 - u);
        b.mesh.scale.set(1.0 + squash, Math.max(0.75, 1.0 - squash), 1.0 + squash);
      } else if (isWarn) {
        const pulse = 1.0 + Math.abs(Math.sin(t * 20.0)) * 0.13;
        b.mesh.scale.set(pulse, pulse, pulse);
      } else {
        const breath = 1.0 + Math.sin(t * 6.0 + b.id) * 0.035;
        b.mesh.scale.set(breath, 2.0 - breath, breath);
      }
    }

    // 起爆判定（ソロおよびマルチ・ホスト権威のみ）
    if (!isMultiGuest && b.fuseTimer <= 0) {
      detonateBomb(b, isMulti);
      swapRemoveAt(entities.bombs, i);
    }
  }
}

/**
 * 1セル分の初代ボンバーマン忠実 3D ギザギザ十字爆風メッシュへ、実機リズムの4段階キレ＆約26Hz交互反転を適用（ゼロアロケーション）
 * - 段階1 (p < 0.14): 距離ディレイ 0.008s 後に根元ピボット基準で鋭く突き抜け（len 0.50→1.00, thick 0.62→1.08）
 * - 段階2 (p < 0.44): 極太ピーク＆約26Hz交互位相反転フリッカー（thick 1.12 / 1.04）
 * - 段階3 (p < 0.72): 中太ホールド＆交互位相反転フリッカー（thick 0.86 / 0.78）
 * - 段階4 (p >= 0.72): 長さ 1.00 固定のまま太さ軸のみを 1本線（0.12）へ鋭く細絞り収束（千切れ 0.000u）
 * - 全反転を det=+1 回転（中間/先端: rotation.z = 0/π、中心: rotation.y = 0/π/2）で行い、裏面カリング消滅と上面段差崩れを完全防止
 *
 * @param {object} bl
 * @param {number} simTimeSec
 */
function animateBlastMesh(bl, simTimeSec) {
  const mesh = bl.mesh;
  if (!mesh) return;

  const maxLife = Math.max(0.01, safeFinite(bl.maxLife, BLAST_DURATION_SEC));
  const elapsed = Math.max(0, maxLife - safeFinite(bl.life, 0));
  const dist = Math.max(0, safeFinite(bl.dist, 0));
  const delay = dist * BLAST_DIST_DELAY_SEC;
  const effDuration = Math.max(0.05, maxLife - delay);
  const p = clamp((elapsed - delay) / effDuration, 0, 1);

  // 初代実機風の約26Hz交互位相反転フラグ（セル位置ごとに位相をずらし生き生きと波打たせる）
  const flipPhase = (Math.floor(simTimeSec * 26.0) + Math.floor(dist) + bl.col + bl.row) & 1;

  let thickScale = 1.0;
  let lenScale = 1.0;

  if (p < 0.14) {
    // ① 鋭い展開・突き抜け（出現0フレーム目から中太で描画し判定と視覚を同期）
    const u = p / 0.14;
    thickScale = 0.62 + u * 0.46; // 0.62 -> 1.08
    lenScale = 0.50 + u * 0.50;   // 0.50 -> 1.00
  } else if (p < 0.44) {
    // ② 極太ピーク（初代最大膨張フレーム＋バチバチ反転脈動）
    thickScale = flipPhase ? 1.12 : 1.04;
    lenScale = 1.00;
  } else if (p < 0.72) {
    // ③ 中太ホールド（キレのある段差減衰＋バチバチ反転）
    thickScale = flipPhase ? 0.86 : 0.78;
    lenScale = 1.00;
  } else {
    // ④ 連結維持（長さ 1.00 固定）・太さ軸のみを1本線（0.12）へ鋭く細絞り収束
    const u = (p - 0.72) / 0.28;
    thickScale = 0.12 + (1.0 - u) * 0.60; // 0.72 -> 0.12
    lenScale = 1.00;
  }

  // 不透明3層上下対称段差（外 0.14 / 中 0.22 / 芯 0.28）が潰れない厚みスケール下限（0.45）を厳守
  const heightScale = clamp(0.68 + thickScale * 0.32, 0.45, 1.12);
  const refs = mesh.userData && mesh.userData.blastRefs;

  if (!refs) {
    mesh.scale.set(thickScale, heightScale, lenScale);
    return;
  }

  const variant = mesh.userData.blastVariant || 'center';

  if (variant === 'center') {
    refs.center.scale.set(thickScale, heightScale, thickScale);
    refs.center.rotation.y = flipPhase ? Math.PI * 0.5 : 0;
  } else if (variant === 'tip') {
    refs.tipPivot.scale.set(thickScale, heightScale, lenScale);
    refs.tipPivot.rotation.z = flipPhase ? Math.PI : 0;
  } else {
    refs.midPivot.scale.set(thickScale, heightScale, lenScale);
    refs.midPivot.rotation.z = flipPhase ? Math.PI : 0;
  }
}

/**
 * ミス／ゲームオーバー余韻中に当たり判定を一切行わず、残存爆風を自然等速（1.0x）で燃え尽きさせプールへ返却する
 * （main.js の phase === 'miss' / 'gameover' 描画分岐から呼び出し、爆風凍結バグを解消）
 * @param {number} dt 秒（描画経過時間）
 */
export function updateBlastsVisualOnly(dt) {
  if (entities.blasts.length === 0) return;

  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  if (safeDt <= 0) return;

  const baseSimSec = safeFinite(gameState.simTimeSec, 0);

  for (let i = entities.blasts.length - 1; i >= 0; i--) {
    const bl = entities.blasts[i];
    if (!bl || !bl.alive) {
      if (bl && bl.mesh) releaseBlastMesh(bl.mesh);
      swapRemoveAt(entities.blasts, i);
      continue;
    }

    bl.life -= safeDt;
    if (bl.life <= 0) {
      bl.alive = false;
      if (bl.mesh) {
        releaseBlastMesh(bl.mesh);
        bl.mesh = null;
      }
      swapRemoveAt(entities.blasts, i);
      continue;
    }

    const maxLife = Math.max(0.01, safeFinite(bl.maxLife, BLAST_DURATION_SEC));
    const elapsed = Math.max(0, maxLife - safeFinite(bl.life, 0));
    animateBlastMesh(bl, baseSimSec + elapsed);
  }
}

/**
 * 継続中の全十字爆風を更新（敵撃破＆連鎖倍率＆自然演出・ポップアップ猶予中無敵・DEV STAR 判定・対人自己判定主義プレイヤー被弾・初代実機4段階キレ＆26Hz反転アニメ＆プール返却）
 * @param {number} dt 秒
 * @param {boolean} isMulti
 * @param {boolean} isMultiGuest
 */
function updateBlasts(dt, isMulti, isMultiGuest) {
  if (entities.blasts.length === 0) return;

  const lp = getLocalPlayer();
  const simTimeSec = gameState.simTimeSec;

  for (let i = entities.blasts.length - 1; i >= 0; i--) {
    const bl = entities.blasts[i];
    if (!bl || !bl.alive) {
      if (bl && bl.mesh) releaseBlastMesh(bl.mesh);
      swapRemoveAt(entities.blasts, i);
      continue;
    }

    bl.life -= dt;
    if (bl.life <= 0) {
      bl.alive = false;
      if (bl.mesh) {
        releaseBlastMesh(bl.mesh);
        bl.mesh = null;
      }
      swapRemoveAt(entities.blasts, i);
      continue;
    }

    // 1) 敵キャラクターとの当たり判定（ソロおよびマルチ・ホスト権威のみ：blastSeq で1ヒット保証・ポップアップ猶予中は爆風無敵）
    if (!isMultiGuest) {
      for (let e = entities.enemies.length - 1; e >= 0; e--) {
        const en = entities.enemies[e];
        if (!en || !en.alive) continue;
        if (en.spawnGraceTimer > 0) continue;
        if (en.lastHitBlastSeq === bl.blastSeq) continue;

        if (circleIntersectsSquareXZ(en.x, en.z, ENEMY_HIT_RADIUS, bl.x, bl.z, BLAST_HIT_HALF)) {
          en.lastHitBlastSeq = bl.blastSeq;
          en.alive = false;
          const ex = en.x;
          const ez = en.z;
          const baseScore = en.score || 100;
          const isDoorPenalty = Boolean(en.fromDoorPenalty);
          const enemyMeta = ENEMY_META[en.type];
          const colorHex = enemyMeta ? enemyMeta.bodyHex : 0xf97316;

          // 消滅時の既存粒子1回へ演出を集約するため、撃破 0.00s 目の過剰粒子は出さず colorHex を委譲
          if (en.mesh) {
            startEnemyDeathAnimation(en.mesh, colorHex);
            en.mesh = null;
          }
          swapRemoveAt(entities.enemies, e);

          if (!isMulti && isDoorPenalty && stageRuntime.doorBonusScoreCount >= DOOR_BONUS_ENEMY_SCORE_CAP) {
            sound.playEnemyKill(1);
            enqueueFloatText(ex, 0.95, ez, 'KO!', 'sky');
          } else {
            if (!isMulti && isDoorPenalty) {
              stageRuntime.doorBonusScoreCount += 1;
            }
            const res = awardChainKillScore(bl.chainId, baseScore, ex, 0.95, ez, bl.ownerSlot);
            sound.playEnemyKill(res.killIndex);
          }

          // ソロ通常面限定シークレット（DEV STAR）：ソフトレンガ無破壊のまま敵3体撃破で出現（secret_bonus.js 委譲）
          if (!isMulti) {
            recordSecretEnemyKilled();
          }
        }
      }
    }

    // 2) ローカル自機との当たり判定（対人自己判定主義：killerSlot = bl.ownerSlot を正確伝播）
    if (lp && lp.alive && !lp.isDead) {
      if (circleIntersectsSquareXZ(lp.x, lp.z, PLAYER_RADIUS * 0.85, bl.x, bl.z, BLAST_HIT_HALF)) {
        if (isMulti) {
          hurtPlayerSlot(lp.slot, 'blast', bl.ownerSlot);
        } else {
          hurtPlayer('blast');
        }
        if (gameState.phase !== 'playing') return;
      }
    }

    // 3) マルチ・ホスト権威：ホスト管理下の空き枠CPUボットへの爆風当たり判定
    if (isMulti && NetworkManager.isHost) {
      for (let s = 0; s < MAX_PLAYERS; s++) {
        const cpu = players[s];
        if (!cpu || !cpu.active || !cpu.isAI || !cpu.alive || cpu.isDead) continue;
        if (circleIntersectsSquareXZ(cpu.x, cpu.z, PLAYER_RADIUS * 0.85, bl.x, bl.z, BLAST_HIT_HALF)) {
          hurtPlayerSlot(s, 'blast', bl.ownerSlot);
          if (gameState.phase !== 'playing') return;
        }
      }
    }

    // 4) 初代ボンバーマン忠実 3D ギザギザ十字爆風の4段階キレ＆26Hz交互反転アニメーション
    animateBlastMesh(bl, simTimeSec);
  }
}

/* ============================================================================
 * 5. 初代ボンバーマン忠実：敵キャラクター8種 AI ＆ 壁通過リフトアップ
 * ========================================================================== */

/**
 * 敵の追跡対象プレイヤーを取得（ソロ時は自機 player、マルチ時は最も近い生存プレイヤー）
 * @param {object} en
 * @param {boolean} isMulti
 * @returns {typeof player}
 */
function resolveNearestChaseTarget(en, isMulti) {
  if (!isMulti) return player;

  let best = null;
  let bestDistSq = Infinity;
  for (let s = 0; s < MAX_PLAYERS; s++) {
    const p = players[s];
    if (!p || !p.active || !p.alive || p.isDead) continue;
    const dx = p.x - en.x;
    const dz = p.z - en.z;
    const dSq = dx * dx + dz * dz;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      best = p;
    }
  }
  return best || player;
}

/**
 * 自機（またはCPU）と敵が別セルにおり、自機セルまたは両者の中間セルに生存爆弾が存在し、
 * 敵が爆弾中心から 0.50u 以上外側にいる場合に「爆弾シールド」として接触保護を返す
 * ※同一セル内へ敵が進入済みの場合は false（後出し無敵ズル完全不可）
 * @param {object} actor
 * @param {object} en
 * @returns {boolean}
 */
function isProtectedByBombShield(actor, en) {
  if (!actor || !en || entities.bombs.length === 0) return false;
  if (actor.col === en.col && actor.row === en.row) return false;

  const hasMidCell =
    (actor.col === en.col && Math.abs(actor.row - en.row) === 2) ||
    (actor.row === en.row && Math.abs(actor.col - en.col) === 2);
  const midCol = hasMidCell ? ((actor.col + en.col) >> 1) : -1;
  const midRow = hasMidCell ? ((actor.row + en.row) >> 1) : -1;

  for (let i = 0; i < entities.bombs.length; i++) {
    const b = entities.bombs[i];
    if (!b || !b.alive) continue;
    const onActorCell = b.col === actor.col && b.row === actor.row;
    const onMidCell = hasMidCell && b.col === midCol && b.row === midRow;
    if (!onActorCell && !onMidCell) continue;

    const dx = en.x - b.x;
    const dz = en.z - b.z;
    if ((dx * dx + dz * dz) >= BOMB_SHIELD_OUTER_DIST_SQ) {
      return true;
    }
  }
  return false;
}

/**
 * 交差点・袋小路で敵の次の進行方向インデックス (0..3) をAI特性に応じて決定（ゼロアロケーション）
 * @param {object} en
 * @param {number} col
 * @param {number} row
 * @param {boolean} forceTurn
 * @param {boolean} isMulti
 * @returns {number}
 */
function chooseEnemyNextDirection(en, col, row, forceTurn, isMulti) {
  _enemyMoveOpts.slot = -1;
  _enemyMoveOpts.wallPass = Boolean(en.wallPass);
  _enemyMoveOpts.bombPass = false;
  _enemyMoveOpts.ignoreBombs = false;

  const reverseDir = en.dirIdx ^ 1; // 0<->1, 2<->3
  let candCount = 0;

  for (let d = 0; d < 4; d++) {
    const nc = col + DIRS_4[d].dc;
    const nr = row + DIRS_4[d].dr;
    if (!isCellBlockedForActor(nc, nr, _enemyMoveOpts)) {
      _dirCandidates[candCount++] = d;
    }
  }

  if (candCount === 0) {
    return reverseDir;
  }
  if (candCount === 1) {
    return _dirCandidates[0];
  }

  // 袋小路以外では原則として逆走（Uターン）を除外して滑らかに巡回させる
  let nonReverseCount = 0;
  for (let i = 0; i < candCount; i++) {
    if (_dirCandidates[i] !== reverseDir) {
      nonReverseCount++;
    }
  }

  const canContinueForward = !forceTurn && _dirCandidates.includes(en.dirIdx);
  if (canContinueForward && Math.random() > en.turnProb) {
    return en.dirIdx;
  }

  const targetPlayer = resolveNearestChaseTarget(en, isMulti);
  const dxPlayer = targetPlayer.x - en.x;
  const dzPlayer = targetPlayer.z - en.z;
  const chase = Math.max(0, Math.floor(safeFinite(en.chaseLevel, 0)));

  let totalWeight = 0;
  for (let i = 0; i < candCount; i++) {
    const d = _dirCandidates[i];
    if (nonReverseCount > 0 && d === reverseDir) {
      _dirWeights[i] = 0;
      continue;
    }

    let w = 1.0;
    if (chase > 0) {
      const align = DIRS_4[d].dc * dxPlayer + DIRS_4[d].dr * dzPlayer;
      if (align > 0.25) {
        w += chase * 1.45;
      } else if (align < -0.25) {
        w = Math.max(0.25, w - chase * 0.2);
      }
      // パース・ポンタン（chaseLevel >= 3）は対象プレイヤーと行または列が一致すると鋭く軸合わせ追跡
      if (chase >= 3) {
        if ((col === targetPlayer.col && DIRS_4[d].dc === 0 && Math.sign(dzPlayer) === DIRS_4[d].dr) ||
            (row === targetPlayer.row && DIRS_4[d].dr === 0 && Math.sign(dxPlayer) === DIRS_4[d].dc)) {
          w += 4.5;
        }
      }
    }

    _dirWeights[i] = w;
    totalWeight += w;
  }

  if (totalWeight <= 0) {
    return _dirCandidates[0];
  }

  let pick = Math.random() * totalWeight;
  for (let i = 0; i < candCount; i++) {
    pick -= _dirWeights[i];
    if (pick <= 0) {
      return _dirCandidates[i];
    }
  }
  return _dirCandidates[0];
}

/**
 * 全8種敵キャラクターの移動・壁通過リフトアップ・ポップアップ出現猶予・アニメーション・プレイヤー接触を更新
 * ※マルチ・ゲスト端末は独自AI進行を行わず（net_handlers.js の補間に委譲）、自機接触判定のみ実行
 * @param {number} dt 秒
 * @param {boolean} isMulti
 * @param {boolean} isMultiGuest
 */
function updateEnemies(dt, isMulti, isMultiGuest) {
  if (entities.enemies.length === 0) return;

  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || (isMulti ? 19 : 25);
  const t = gameState.simTimeSec;
  const lp = getLocalPlayer();
  const hitDistSq = ENEMY_CONTACT_DIST * ENEMY_CONTACT_DIST;

  for (let i = entities.enemies.length - 1; i >= 0; i--) {
    const en = entities.enemies[i];
    if (!en || !en.alive) {
      if (en && en.mesh) removeEntityMesh(en.mesh);
      swapRemoveAt(entities.enemies, i);
      continue;
    }

    // マルチ・ゲスト端末：AI進行はホスト権威へ委譲し、ローカル自機との接触判定のみ実行
    if (isMultiGuest) {
      if (lp && lp.alive && !lp.isDead) {
        const dx = lp.x - en.x;
        const dz = lp.z - en.z;
        if ((dx * dx + dz * dz) < hitDistSq && !isProtectedByBombShield(lp, en)) {
          hurtPlayerSlot(lp.slot, 'enemy', -1);
          if (gameState.phase !== 'playing') return;
        }
      }
      continue;
    }

    // トラップ出現ポップアップ猶予（0.38s）：床下弧ポップアップ演出のみ実行し、移動なし・接触なし・爆風無敵（猶予終了時に正規スケールへ確定復元）
    if (en.spawnGraceTimer > 0) {
      en.spawnGraceTimer = Math.max(0, en.spawnGraceTimer - dt);
      const meta = ENEMY_META[en.type];
      const baseScale = safeFinite(en.baseScale, (meta && meta.scale) || 0.88);
      const baseY = en.wallPass ? ENEMY_BASE_FLOAT_Y : 0;

      if (en.spawnGraceTimer <= 0) {
        en.y = baseY;
        if (en.mesh) {
          en.mesh.scale.setScalar(baseScale);
          en.mesh.position.set(en.x, baseY, en.z);
        }
      } else {
        const graceMax = Math.max(0.01, safeFinite(en.spawnGraceMax, TRAP_ENEMY_SPAWN_GRACE_SEC));
        const p = clamp(1.0 - (en.spawnGraceTimer / graceMax), 0, 1);
        const scaleMul = 0.25 + 0.75 * Math.min(1, p / 0.75);
        const arcY = Math.sin(p * Math.PI) * TRAP_POPUP_ARC_HEIGHT;
        en.y = baseY + arcY;
        if (en.mesh) {
          const activeDir = DIRS_4[en.dirIdx] || DIRS_4[0];
          en.mesh.scale.setScalar(baseScale * scaleMul);
          en.mesh.position.set(en.x, en.y, en.z);
          en.mesh.rotation.y = activeDir.rotY;
        }
      }
      continue;
    }

    if (en.decisionCooldown > 0) {
      en.decisionCooldown = Math.max(0, en.decisionCooldown - dt);
    }

    const curCol = worldToGridCol(en.x, cols);
    const curRow = worldToGridRow(en.z, rows);
    en.col = curCol;
    en.row = curRow;

    const centerX = gridToWorldX(curCol, cols);
    const centerZ = gridToWorldZ(curRow, rows);
    const dir = DIRS_4[en.dirIdx] || DIRS_4[0];
    const step = en.speed * dt;

    _enemyMoveOpts.slot = -1;
    _enemyMoveOpts.wallPass = Boolean(en.wallPass);
    _enemyMoveOpts.bombPass = false;
    _enemyMoveOpts.ignoreBombs = false;

    const nextCol = curCol + dir.dc;
    const nextRow = curRow + dir.dr;
    const nextBlocked = isCellBlockedForActor(nextCol, nextRow, _enemyMoveOpts);

    // 現在セル中心との距離および進行方向への進出量（正＝中心超過して次セル側へ乗り出し）
    const toCenterX = centerX - en.x;
    const toCenterZ = centerZ - en.z;
    const distToCenter = Math.hypot(toCenterX, toCenterZ);
    const forwardOffset = (en.x - centerX) * dir.dc + (en.z - centerZ) * dir.dr;

    if (nextBlocked && forwardOffset >= -(step + 0.04)) {
      // 行き止まり・壁・直前設置爆弾の手前（または中心超過済み）で確実に方向転換（爆弾すり抜け 0%）
      const prevDirIdx = en.dirIdx;
      const nextDirIdx = chooseEnemyNextDirection(en, curCol, curRow, true, isMulti);
      en.dirIdx = nextDirIdx;
      en.decisionCooldown = 0.16;

      if (nextDirIdx === (prevDirIdx ^ 1)) {
        // Uターン反転時：最大 0.14u へ滑らかクランプ押し戻し（瞬間ワープ違和感ゼロ＆爆弾非重なり）
        const clampedOffset = Math.min(forwardOffset, ENEMY_UTURN_OFFSET_CLAMP);
        if (dir.dc !== 0) {
          en.x = centerX + dir.dc * clampedOffset;
          en.z = expLerp(en.z, centerZ, 18, dt);
        } else {
          en.z = centerZ + dir.dr * clampedOffset;
          en.x = expLerp(en.x, centerX, 18, dt);
        }
      } else {
        // 直交方向転換時：通路中心へ整列して角めり込みゼロ化
        en.x = centerX;
        en.z = centerZ;
      }
    } else if (!nextBlocked && distToCenter <= step + 0.02 && en.decisionCooldown <= 0) {
      // 交差点のセル中心通過時に確率で方向転換
      en.x = centerX;
      en.z = centerZ;
      en.dirIdx = chooseEnemyNextDirection(en, curCol, curRow, false, isMulti);
      en.decisionCooldown = 0.22;
    } else {
      // 直進＋直交軸の通路中心へ緩やかにセンタリング補正（角引っかかりゼロ）
      const activeDir = DIRS_4[en.dirIdx] || dir;
      en.x += activeDir.dc * step;
      en.z += activeDir.dr * step;

      if (activeDir.dc !== 0) {
        en.z = expLerp(en.z, centerZ, 18, dt);
      } else {
        en.x = expLerp(en.x, centerX, 18, dt);
      }
    }

    // 壁通過敵（コンドリア・オバピー・ポンタン）のレンガ進入時リフトアップ（埋もれ防止）
    const cellNow = stageRuntime.grid[gridIndex(worldToGridCol(en.x, cols), worldToGridRow(en.z, rows), cols)];
    en.inSoftBrick = Boolean(en.wallPass && cellNow === CELL_TYPE.SOFT_BRICK);
    const targetFloatY = en.inSoftBrick
      ? ENEMY_WALL_LIFT_Y
      : (en.wallPass ? ENEMY_BASE_FLOAT_Y : 0);
    en.y = expLerp(safeFinite(en.y, targetFloatY), targetFloatY, 16, dt);

    // 3D ビジュアル更新（ポンタン4層炎アニメーション vs マスコット歩行ボビング）
    if (en.mesh) {
      const activeDir = DIRS_4[en.dirIdx] || DIRS_4[0];
      const bob = en.type === ENEMY_TYPES.PONTAN
        ? Math.sin(t * 8.5 + en.id) * 0.06
        : Math.abs(Math.sin(t * 9.0 + en.id)) * 0.07;
      en.mesh.position.set(en.x, en.y + bob, en.z);
      en.mesh.rotation.y = expLerpAngle(en.mesh.rotation.y, activeDir.rotY, 16, dt);

      if (en.type === ENEMY_TYPES.PONTAN) {
        if (!en._flameRefs) {
          en._flameRefs = {
            main: en.mesh.getObjectByName('fireball-flame-main'),
            t0: en.mesh.getObjectByName('fireball-tongue-0'),
            t1: en.mesh.getObjectByName('fireball-tongue-1'),
            t2: en.mesh.getObjectByName('fireball-tongue-2')
          };
        }
        const seed = en.id * 1.61;
        const mainFlame = en._flameRefs.main;
        if (mainFlame) {
          const sy = clamp(1.04 + Math.sin(t * 16.0 + seed) * 0.16, 0.82, 1.28);
          const sxz = 1 / Math.sqrt(sy);
          mainFlame.scale.set(sxz, sy, sxz);
          mainFlame.rotation.z = Math.sin(t * 13.5 + seed) * 0.12;
        }
        const t0 = en._flameRefs.t0;
        if (t0) {
          t0.rotation.z = 0.34 + Math.sin(t * 17.0 + seed) * 0.16;
        }
        const t1 = en._flameRefs.t1;
        if (t1) {
          t1.rotation.z = -0.34 + Math.sin(t * 17.8 + seed + 2.0) * 0.16;
        }
        const t2 = en._flameRefs.t2;
        if (t2) {
          t2.rotation.x = -0.30 + Math.sin(t * 15.2 + seed + 4.0) * 0.14;
        }
      }
    }

    // ローカル自機との接触判定（ボーナス面・無敵中はノーダメージ通過・別セル爆弾シールド保護付き）
    if (lp && lp.alive && !lp.isDead) {
      const dx = lp.x - en.x;
      const dz = lp.z - en.z;
      if ((dx * dx + dz * dz) < hitDistSq && !isProtectedByBombShield(lp, en)) {
        if (isMulti) {
          hurtPlayerSlot(lp.slot, 'enemy', -1);
        } else {
          hurtPlayer('enemy');
        }
        if (gameState.phase !== 'playing') return;
      }
    }

    // マルチ・ホスト権威：ホスト管理下の空き枠CPUボットとの接触判定
    if (isMulti && NetworkManager.isHost) {
      for (let s = 0; s < MAX_PLAYERS; s++) {
        const cpu = players[s];
        if (!cpu || !cpu.active || !cpu.isAI || !cpu.alive || cpu.isDead) continue;
        const dx = cpu.x - en.x;
        const dz = cpu.z - en.z;
        if ((dx * dx + dz * dz) < hitDistSq && !isProtectedByBombShield(cpu, en)) {
          hurtPlayerSlot(s, 'enemy', -1);
          if (gameState.phase !== 'playing') return;
        }
      }
    }
  }
}

/* ============================================================================
 * 6. デバッグ専用 即時検証ヘルパー群（ENABLE_DEBUG_TOOLS 3層遮断ロジック層・ソロ限定）
 * ========================================================================== */

/**
 * 【デバッグ専用】残り時間を 0 にしてポンタン10体入れ替え出現を即座に発火させる
 * @returns {boolean}
 */
export function debugSpawnPontanWave() {
  if (!ENABLE_DEBUG_TOOLS || gameState.phase !== 'playing' || gameState.mode !== 'solo') return false;
  if (gameState.isBonusStage) return false;
  gameState.timeRemainingSec = 0;
  gameState.pontanSpawned = false;
  triggerTimeoutPontanWave();
  return true;
}

/**
 * 【デバッグ専用】現在の生存敵を一掃し、出口の扉が隠れていれば露出させて即開錠する
 * @returns {boolean}
 */
export function debugClearAllEnemies() {
  if (!ENABLE_DEBUG_TOOLS || gameState.phase !== 'playing' || gameState.mode !== 'solo') return false;

  // 待機中のトラップ出現キューも確実にクリアして即開錠を保証
  if (stageRuntime.pendingTrapSpawns) {
    stageRuntime.pendingTrapSpawns.length = 0;
  }

  for (let i = entities.enemies.length - 1; i >= 0; i--) {
    const en = entities.enemies[i];
    if (en && en.alive) {
      spawnParticles(en.x, Math.max(0.3, en.y + 0.3), en.z, 0xfef08a, 8, 4.2);
    }
    if (en && en.mesh) {
      removeEntityMesh(en.mesh);
    }
    swapRemoveAt(entities.enemies, i);
  }

  const door = stageRuntime.door;
  if (door.exists) {
    const cols = stageRuntime.cols || 11;
    const rows = stageRuntime.rows || 25;
    if (!door.revealed) {
      const idx = gridIndex(door.col, door.row, cols);
      if (stageRuntime.grid[idx] === CELL_TYPE.SOFT_BRICK) {
        stageRuntime.grid[idx] = CELL_TYPE.EMPTY;
        stageRuntime.softBrickCount = Math.max(0, stageRuntime.softBrickCount - 1);
        destroySoftBrickVisual(door.col, door.row);
      }
      door.revealed = true;
      revealDoorVisual();
    }
    door.open = true;
    setDoorOpenVisual(true);
    const dx = gridToWorldX(door.col, cols);
    const dz = gridToWorldZ(door.row, rows);
    sound.playDoorUnlock();
    spawnParticles(dx, 0.45, dz, 0xfef08a, 16, 5.2);
    enqueueFloatText(dx, 1.35, dz, 'DEBUG: EXIT OPEN!', 'yellow');
  }

  gameState.hudDirty = true;
  return true;
}

/**
 * 【デバッグ専用】自機の現在位置（または最寄り空きマス）へ指定アイテムを即座に出現させる
 * @param {string} itemType
 * @returns {boolean}
 */
export function debugDropItemAtPlayer(itemType) {
  if (!ENABLE_DEBUG_TOOLS || gameState.phase !== 'playing' || gameState.mode !== 'solo') return false;
  const meta = ITEM_META[itemType];
  if (!meta) return false;

  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || 25;
  let targetCol = player.col;
  let targetRow = player.row;

  // まず隣接する空きマス（すぐ歩いて拾える位置）を探し、なければ足元に置く
  for (let d = 0; d < 4; d++) {
    const nc = player.col + DIRS_4[d].dc;
    const nr = player.row + DIRS_4[d].dr;
    if (nc <= 0 || nc >= cols - 1 || nr <= 0 || nr >= rows - 1) continue;
    if (stageRuntime.grid[gridIndex(nc, nr, cols)] === CELL_TYPE.EMPTY) {
      targetCol = nc;
      targetRow = nr;
      break;
    }
  }

  const item = spawnItemEntity(meta.id, targetCol, targetRow, true, gameState.simTimeSec + 1.0);
  if (item) {
    spawnParticles(item.x, 0.45, item.z, meta.iconHex, 10, 4.4);
    enqueueFloatText(item.x, 1.15, item.z, `DROP: ${meta.name}`, 'sky');
    return true;
  }
  return false;
}

/* ============================================================================
 * 7. 統合更新エントリ（固定物理サブステップから毎ステップ呼び出し）
 * ========================================================================== */

/**
 * 縦型スクロールボンバーマンの時間進行・サドンデス・扉・爆弾・十字爆風・トラップ順次出現・8種敵AIを一括更新
 * @param {number} dt 秒（固定サブステップ幅）
 */
export function updateAllEntities(dt) {
  if (gameState.phase !== 'playing') return;

  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  if (safeDt <= 0) return;

  const isMulti = gameState.mode === 'multi' && NetworkManager.isMultiplayerActive;
  const isMultiGuest = isMulti && !NetworkManager.isHost;

  const inReadyGrace = stageRuntime.readyGraceTimer > 0;
  if (inReadyGrace) {
    stageRuntime.readyGraceTimer = Math.max(0, stageRuntime.readyGraceTimer - safeDt);
  }

  if (isMulti) {
    updateMultiMatchTick(safeDt, inReadyGrace, isMultiGuest);
  } else {
    updateStageTimeAndDoor(safeDt, inReadyGrace);
  }
  if (gameState.phase !== 'playing') return;

  updateBombs(safeDt, isMulti, isMultiGuest);
  if (gameState.phase !== 'playing') return;

  updateBlasts(safeDt, isMulti, isMultiGuest);
  if (gameState.phase !== 'playing') return;

  if (!isMulti) {
    updatePendingTrapSpawns(safeDt);
  }

  updateEnemies(safeDt, isMulti, isMultiGuest);
}