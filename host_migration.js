/**
 * host_migration.js
 * @version v2.0 (Vertical Bomberman Slot-Invariant Host Migration, Board/Bomb/Enemy/Score/CPU Takeover & 209bit Snapshot Sync - Phase 25)
 * @changes
 *   - 旧アプリB v1.2.0 のスネーク胴体シフト（shiftHistory / Snake / aiManager / 肉片クラスタ）を、縦型スクロールボンバーマン4人マルチ専用の盤面・エンティティ・CPU引継ぎエンジンへ完全刷新
 *   - スロット不変原則（mySlot 維持・Slot 0 引越し廃止）に基づき、players[0..3] のスコア・撃破数・生存状態・パワーアップ8種・現在座標を一切損なわず新ホストへ継承し、空き枠および離脱した旧ホスト枠を安全にローカル駆動CPUボットへ切替
 *   - stageRuntime.grid のソフトレンガ残数再集計、生存爆弾（残導火線・火力・リモコン属性・3Dメッシュ補完・nextBombId 引継ぎ）、生存敵8種（位置・方向・AI特性・壁通過リフト高さ・nextEnemyId 引継ぎ）、露出/未露出アイテム（nextItemId 引継ぎ）、および残り時間の完全継承を実装
 *   - 引継ぎ完了直後に NetBroadcaster.sendBoardSnapshot() および forceImmediateSync() を送出して全残存ゲストへ209bit盤面＆最新状態を確定同期するフローを実装
 *   - スプリットブレイン調停で敗北降格した際のローカルCPU制御権返還ハンドラ handleHostSurrender() を追加
 *
 * Tier 3 通信モジュール：ホスト離脱時のスロット不変世界線引継ぎ・209bit盤面確定同期・降格時権限解放
 */

import {
  MAX_PLAYERS,
  ROBOT_COLORS,
  CELL_TYPE,
  BOMB_FUSE_SEC,
  FIRE_MIN,
  FIRE_MAX,
  ENEMY_META,
  ENEMY_BASE_FLOAT_Y,
  ENEMY_WALL_LIFT_Y,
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
  players,
  stageRuntime,
  entities
} from './world_state.js?v=1';

import {
  world3D,
  setPlayerRobotColor,
  acquireBombMesh,
  spawnParticles
} from './world.js?v=1';

import { NetBroadcaster } from './net_broadcaster.js?v=1';
import { Danmaku } from './danmaku.js?v=1';

/* ============================================================================
 * 1. 内部ヘルパー（盤面・爆弾・敵・アイテム・CPU枠の無欠損正規化）
 * ========================================================================== */

/**
 * 現在の stageRuntime.grid からソフトブロック残数を正確に再集計する
 * @returns {number}
 */
function recountSoftBricks() {
  const cols = Math.max(5, Math.floor(safeFinite(stageRuntime.cols, 11)));
  const rows = Math.max(5, Math.floor(safeFinite(stageRuntime.rows, 19)));
  const totalCells = cols * rows;
  const grid = stageRuntime.grid;
  let count = 0;

  for (let i = 0; i < totalCells && i < grid.length; i++) {
    if (grid[i] === CELL_TYPE.SOFT_BRICK) {
      count += 1;
    }
  }
  stageRuntime.softBrickCount = count;
  return count;
}

/**
 * 生存中の全爆弾（残導火線・火力・リモコン属性・メッシュ・ID採番）を新ホスト権威へ引き継ぐ
 * @param {number} cols
 * @param {number} rows
 */
function migrateActiveBombs(cols, rows) {
  let maxBombId = stageRuntime.nextBombId - 1;
  const bombs = entities.bombs;

  for (let i = 0; i < bombs.length; i++) {
    const b = bombs[i];
    if (!b || !b.alive) continue;

    if (Number.isFinite(b.id) && b.id > maxBombId) {
      maxBombId = Math.floor(b.id);
    }

    b.ownerSlot = clamp(Math.floor(safeFinite(b.ownerSlot, 0)), 0, MAX_PLAYERS - 1);
    b.col = clamp(Math.floor(safeFinite(b.col, worldToGridCol(b.x, cols))), 1, cols - 2);
    b.row = clamp(Math.floor(safeFinite(b.row, worldToGridRow(b.z, rows))), 1, rows - 2);
    b.x = gridToWorldX(b.col, cols);
    b.z = gridToWorldZ(b.row, rows);
    b.fireRange = clamp(Math.floor(safeFinite(b.fireRange, FIRE_MIN)), FIRE_MIN, FIRE_MAX);
    b.isRemote = Boolean(b.isRemote);
    b.remoteDetonated = Boolean(b.remoteDetonated);

    // 導火線残時間が異常値にならないよう安全クランプ（通常爆弾は 0.05s〜BOMB_FUSE_SEC）
    if (b.isRemote && !b.remoteDetonated && b.chainId === 0) {
      b.fuseTimer = clamp(safeFinite(b.fuseTimer, BOMB_FUSE_SEC), 0.1, BOMB_FUSE_SEC);
    } else {
      b.fuseTimer = clamp(safeFinite(b.fuseTimer, 0.5), 0.05, BOMB_FUSE_SEC);
    }

    if (!Number.isFinite(b.chainId)) b.chainId = 0;
    if (!Number.isFinite(b.chainDepth)) b.chainDepth = 0;
    if (!Number.isFinite(b.passThroughMask)) b.passThroughMask = 0;
    if (!Number.isFinite(b.popTimer)) b.popTimer = 0;
    if (!Number.isFinite(b.sparkTimer)) b.sparkTimer = 0.08;

    // 3D メッシュが欠落していた場合は O(1) 爆弾プールから補完
    if (!b.mesh) {
      b.mesh = acquireBombMesh(b.x, b.z);
    } else {
      b.mesh.position.set(b.x, 0, b.z);
      b.mesh.visible = true;
    }
  }

  stageRuntime.nextBombId = Math.max(stageRuntime.nextBombId, maxBombId + 1);
}

/**
 * 生存中の全敵キャラクター（8種AIパラメータ・壁通過リフト高さ・位置/方向・ID採番）を引き継ぐ
 * @param {number} cols
 * @param {number} rows
 */
function migrateActiveEnemies(cols, rows) {
  let maxEnemyId = stageRuntime.nextEnemyId - 1;
  const enemies = entities.enemies;
  const grid = stageRuntime.grid;

  for (let i = 0; i < enemies.length; i++) {
    const en = enemies[i];
    if (!en || !en.alive) continue;

    if (Number.isFinite(en.id) && en.id > maxEnemyId) {
      maxEnemyId = Math.floor(en.id);
    }

    const meta = ENEMY_META[en.type] || ENEMY_META.ballom;
    en.type = meta.id;
    en.speed = safeFinite(en.speed, meta.speed);
    en.wallPass = Boolean(meta.wallPass);
    en.chaseLevel = meta.chaseLevel;
    en.turnProb = meta.turnProb;
    en.score = safeFinite(en.score, meta.score);

    en.col = clamp(Math.floor(safeFinite(en.col, worldToGridCol(en.x, cols))), 1, cols - 2);
    en.row = clamp(Math.floor(safeFinite(en.row, worldToGridRow(en.z, rows))), 1, rows - 2);
    en.x = safeFinite(en.x, gridToWorldX(en.col, cols));
    en.z = safeFinite(en.z, gridToWorldZ(en.row, rows));
    en.dirIdx = clamp(Math.floor(safeFinite(en.dirIdx, 0)), 0, 3);
    en.decisionCooldown = clamp(safeFinite(en.decisionCooldown, 0.12), 0.05, 0.25);

    const cellNow = grid[gridIndex(en.col, en.row, cols)];
    en.inSoftBrick = Boolean(en.wallPass && cellNow === CELL_TYPE.SOFT_BRICK);
    en.y = en.inSoftBrick
      ? ENEMY_WALL_LIFT_Y
      : (en.wallPass ? ENEMY_BASE_FLOAT_Y : 0);

    if (en.mesh) {
      en.mesh.position.set(en.x, en.y, en.z);
      en.mesh.visible = true;
    }
  }

  stageRuntime.nextEnemyId = Math.max(stageRuntime.nextEnemyId, maxEnemyId + 1);
}

/**
 * 盤面上の露出／未露出アイテムの座標整合性と ID 採番を引き継ぐ
 * @param {number} cols
 * @param {number} rows
 */
function migrateStageItems(cols, rows) {
  let maxItemId = stageRuntime.nextItemId - 1;
  const items = entities.items;

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it) continue;

    if (Number.isFinite(it.id) && it.id > maxItemId) {
      maxItemId = Math.floor(it.id);
    }

    it.col = clamp(Math.floor(safeFinite(it.col, 1)), 1, cols - 2);
    it.row = clamp(Math.floor(safeFinite(it.row, 1)), 1, rows - 2);
    it.x = gridToWorldX(it.col, cols);
    it.z = gridToWorldZ(it.row, rows);
    if (!Number.isFinite(it.revealProtectUntil)) {
      it.revealProtectUntil = 0;
    }
    if (it.mesh) {
      it.mesh.position.set(it.x, 0, it.z);
      it.mesh.visible = Boolean(it.revealed && !it.collected && !it.destroyed);
    }
  }

  stageRuntime.nextItemId = Math.max(stageRuntime.nextItemId, maxItemId + 1);
}

/**
 * 4スロット分のプレイヤー状態（スコア・装備・現在位置）を無欠損継承し、
 * 空き枠および離脱済み旧ホスト枠を新ホスト権威の CPU ボット駆動へ切り替える
 * @param {object|null} netManager
 * @param {number} cols
 * @param {number} rows
 */
function migratePlayerSlotsAndCpuControl(netManager, cols, rows) {
  const mySlot = clamp(Math.floor(safeFinite(netManager && netManager.mySlot, 0)), 0, MAX_PLAYERS - 1);
  const netSlots = (netManager && Array.isArray(netManager.slots)) ? netManager.slots : [];

  for (let s = 0; s < MAX_PLAYERS; s++) {
    const p = players[s];
    if (!p) continue;

    const slotData = netSlots[s] || null;
    const isLocal = (s === mySlot);
    const isAI = isLocal ? false : Boolean(!slotData || slotData.isAI);

    // スロット番号は完全不変（0..3）のまま役割と名前・色のみ最新同期
    p.slot = s;
    p.isLocal = isLocal;
    p.isAI = isAI;
    p.isHumanPlayer = !isAI;

    if (slotData) {
      if (slotData.name) p.name = slotData.name;
      p.userId = isAI ? null : (slotData.userId || p.userId);
      p.portrait = isAI ? '' : (slotData.portrait || p.portrait || '');

      const cIdx = clamp(Math.floor(safeFinite(slotData.colorIdx, p.colorIdx)), 0, ROBOT_COLORS.length - 1);
      if (p.colorIdx !== cIdx) {
        p.colorIdx = cIdx;
        setPlayerRobotColor(s, cIdx);
      }
    }

    // 現在座標・スコア・装備を NaN 防護しつつそのまま継承（テレポート・初期化一切なし）
    p.x = safeFinite(p.x, gridToWorldX(p.col || 1, cols));
    p.z = safeFinite(p.z, gridToWorldZ(p.row || 1, rows));
    p.col = clamp(worldToGridCol(p.x, cols), 1, cols - 2);
    p.row = clamp(worldToGridRow(p.z, rows), 1, rows - 2);
    p.score = Math.max(0, Math.floor(safeFinite(p.score, 0)));
    p.kills = Math.max(0, Math.floor(safeFinite(p.kills, 0)));
    p.targetNetX = p.x;
    p.targetNetZ = p.z;
    p.targetRotY = safeFinite(p.rotY, Math.PI);

    // 空き枠／離脱枠 CPU ボットの自律制御パラメータを安全初期化（現在位置・現在スコアから継続行動）
    if (isAI && p.active && p.alive && !p.isDead) {
      p.aiDecisionTimer = clamp(safeFinite(p.aiDecisionTimer, 0.25), 0.10, 0.60);
      p.aiDirIdx = clamp(Math.floor(safeFinite(p.aiDirIdx, s % 4)), 0, 3);
      p.aiBombCooldown = Math.max(0.8, safeFinite(p.aiBombCooldown, 1.2));
    }

    // 3D ロボット表示同期
    const pg = world3D.playerGroups ? world3D.playerGroups[s] : null;
    if (pg) {
      pg.visible = Boolean(p.active && p.alive && !p.isDead);
      pg.position.set(p.x, safeFinite(p.y, 0), p.z);
      pg.rotation.y = safeFinite(p.rotY, Math.PI);
    }
  }
}

/* ============================================================================
 * 2. 公開マイグレーション API（自律ホスト昇格 ＆ スプリットブレイン降格）
 * ========================================================================== */

/**
 * ホスト離脱によるスロット不変の自律ホスト昇格時に、現在の盤面・爆弾・敵8種・
 * 残り時間・4人スコア＆装備・空き枠CPU制御を新ホストへ欠損なく引き継ぎ、
 * 全残存ゲストへ209bit盤面スナップショットを確定同期する
 *
 * @param {{
 *   NetworkManager?: object,
 *   mySlot?: number,
 *   onHostUIUpdate?: (isHost: boolean) => void,
 *   updateWaitingUI?: () => void
 * }} [ctx={}]
 */
export function handleHostMigration(ctx = {}) {
  const netManager = ctx.NetworkManager || (typeof window !== 'undefined' ? window.NetworkManager : null);
  const cols = Math.max(5, Math.floor(safeFinite(stageRuntime.cols, 11)));
  const rows = Math.max(5, Math.floor(safeFinite(stageRuntime.rows, 19)));

  console.info('[HostMigration] Promoted to authoritative host. Taking over board, bombs, enemies & CPU bots.');

  // 1) 盤面ソフトレンガ残数・残り時間・HUDダーティを整合
  recountSoftBricks();
  gameState.timeRemainingSec = Math.max(0, safeFinite(gameState.timeRemainingSec, 180));
  gameState.hudDirty = true;

  // 2) 生存爆弾・生存敵8種・アイテム・4人スコア＆空き枠CPU制御を無欠損で引継ぎ
  migrateActiveBombs(cols, rows);
  migrateActiveEnemies(cols, rows);
  migrateStageItems(cols, rows);
  migratePlayerSlotsAndCpuControl(netManager, cols, rows);

  // 3) 昇格エフェクト（自機位置に控えめなシアン粒子）とシステム弾幕通知
  const mySlot = clamp(
    Math.floor(safeFinite(ctx.mySlot !== undefined ? ctx.mySlot : (netManager && netManager.mySlot), 0)),
    0,
    MAX_PLAYERS - 1
  );
  const myPlayer = players[mySlot];
  if (myPlayer && myPlayer.active && myPlayer.alive && gameState.phase === 'playing') {
    spawnParticles(myPlayer.x, 0.55, myPlayer.z, 0x38bdf8, 10, 4.0);
  }
  Danmaku.push('システム', 'ホストを引き継ぎました', '#38bdf8', true);

  // 4) プレイ中であれば即座に209bit盤面スナップショット＆自機状態を全ゲストへ確定同期
  if (netManager && netManager.isMultiplayerActive && netManager.isHost) {
    NetBroadcaster.start(netManager);
    if (gameState.phase === 'playing' && !gameState.isWaitingStart) {
      NetBroadcaster.sendBoardSnapshot(netManager);
    }
    NetBroadcaster.forceImmediateSync(netManager);
  }

  // 5) 待機室ホスト専用ボタン（開始ボタン等）の UI 再同期コールバック
  if (typeof ctx.onHostUIUpdate === 'function') {
    ctx.onHostUIUpdate(true);
  }
  if (typeof ctx.updateWaitingUI === 'function') {
    ctx.updateWaitingUI();
  }
}

/**
 * スプリットブレイン調停によるサレンダー降格時に、ローカルで一時保持していた
 * ホスト専用UIやCPU駆動権限を安全に手放し、勝者ホストの権威同期を受け入れる状態へ戻す
 *
 * @param {{
 *   NetworkManager?: object,
 *   onHostUIUpdate?: (isHost: boolean) => void,
 *   updateWaitingUI?: () => void
 * }} [ctx={}]
 */
export function handleHostSurrender(ctx = {}) {
  const netManager = ctx.NetworkManager || (typeof window !== 'undefined' ? window.NetworkManager : null);
  const mySlot = clamp(Math.floor(safeFinite(netManager && netManager.mySlot, 0)), 0, MAX_PLAYERS - 1);

  console.warn('[HostMigration] Surrendered host authority after split-brain arbitration.');

  // 非ローカルスロットのローカルCPU駆動タイマーを停止し、新ホストからの補間受信へ戻す
  for (let s = 0; s < MAX_PLAYERS; s++) {
    const p = players[s];
    if (!p || s === mySlot) continue;
    p.isLocal = false;
    p.aiDecisionTimer = 0;
  }

  gameState.hudDirty = true;

  if (typeof ctx.onHostUIUpdate === 'function') {
    ctx.onHostUIUpdate(false);
  }
  if (typeof ctx.updateWaitingUI === 'function') {
    ctx.updateWaitingUI();
  }
}