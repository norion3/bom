/**
 * net_handlers.js
 * @version v2.3 (Guest-Side Crumbling Soft-Brick Blast-Block Timestamp Alignment in replayRemoteDetonation - Phase B6)
 * @changes
 *   - constants.js (v2.7) から崩壊中ソフトレンガの爆風遮蔽時間定数 BRICK_BLAST_BLOCK_SEC をインポート
 *   - ゲスト側 replayRemoteDetonation() でソフトレンガ破壊時に stageRuntime.brickBlastBlockUntil[idx] = simNow + BRICK_BLAST_BLOCK_SEC を記録し、マルチプレイ時のホスト・ゲスト盤面および同連鎖誘爆の爆風遮蔽判定を 100% 完全整合
 *   - 上記1点およびヘッダー来歴以外のマルチ敗者アイテムドロップ・ゲスト敵撃破演出統一・3種十字爆風バリアント連動・350ms予測爆弾ロールバック・補間・209bit盤面復元・チャット弾幕受信ロジックは v2.2 のまま 100% 維持
 *
 * @history
 *   - v2.2 (Phase C8): ホスト側ゲスト被弾申告時の永続強化アイテムドロップ（dropDefeatedPlayerItems）およびゲスト側敵撃破時の startEnemyDeathAnimation() 接続を統合
 *   - v2.1 (Phase U5): ゲスト側 replayRemoteDetonation() の acquireBlastMesh() へ (cellInfo.dirIdx, cellInfo.isEnd) を追加して3種十字爆風バリアントをホスト側と完全整合
 *   - v2.0 (Phase 26): 縦型スクロールボンバーマン専用マルチ受信ハンドラ一元結線・リモートプレイヤー＆敵補間・ホスト権威 BOMB_REQ / REMOTE_REQ 検証＆ゲスト 350ms 予測爆弾ロールバック・起爆リモート再現・残り時間 tl 平滑同期・Late Join 209bit盤面復元・対人自己判定被弾申告・1〜4位決着受信・4色連動チャット弾幕受信を実装
 *
 * Tier 3 通信モジュール：マルチプレイ全受信パケットのゲーム世界反映・予測ロールバック・補間エンジン
 */

import {
  MAX_PLAYERS,
  ROBOT_COLORS,
  ROBOT_COLOR_CSS,
  CELL_TYPE,
  BOMB_FUSE_SEC,
  BLAST_DURATION_SEC,
  BRICK_BLAST_BLOCK_SEC,
  REVEAL_PROTECT_SEC,
  FIRE_MIN,
  FIRE_MAX,
  BOMB_MIN,
  BOMB_MAX,
  ENEMY_META,
  ENEMY_BASE_FLOAT_Y,
  ENEMY_WALL_LIFT_Y,
  ITEM_TYPES,
  ITEM_META,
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
  entities,
  swapRemoveAt,
  addScore,
  enqueueFloatText
} from './world_state.js?v=1';

import { sound } from './audio.js?v=1';

import {
  world3D,
  buildStageWorld,
  setPlayerRobotColor,
  acquireBombMesh,
  releaseBombMesh,
  acquireBlastMesh,
  destroySoftBrickVisual,
  startEnemyDeathAnimation,
  dropDefeatedPlayerItems,
  spawnEnemyEntity,
  spawnItemEntity,
  revealItemVisual,
  removeEntityMesh,
  spawnParticles
} from './world.js?v=1';

import {
  findBombAtCell,
  computeCrossBlastCells,
  expLerp,
  expLerpAngle
} from './physics.js?v=1';

import { unpackBoardSnapshot } from './net_protocol.js?v=1';
import { NetworkManager } from './network.js?v=1';
import {
  handleHostMigration,
  handleHostSurrender
} from './host_migration.js?v=1';
import { Danmaku } from './danmaku.js?v=1';
import { Menu } from './menu.js?v=1';

/* ============================================================================
 * 1. 定数・内部ステート（350ms 予測爆弾・二重起爆防止キャッシュ）
 * ========================================================================== */

/** ゲスト側予測爆弾のロールバックタイムアウト（ms） */
const PREDICT_BOMB_TIMEOUT_MS = 350;

/** 二重起爆防止キャッシュ上限（ローテーション破棄でメモリリークゼロ） */
const MAX_PROCESSED_DETONATES = 64;

/** 残り時間同期で即時スナップさせる乖離閾値（秒） */
const TIME_SNAP_THRESHOLD_SEC = 1.5;

/** 予測爆弾マップ：reqId -> { reqId, bomb, createdAtMs } */
const pendingPredictedBombs = new Map();

/** 処理済み起爆ID集合（ホスト再送や TICK 相乗りによる二重爆風を防止） */
const processedDetonateIds = new Set();

/** ゲスト側リクエストID採番カウンタ */
let nextBombReqId = 1;

/**
 * 現在時刻（ms）を安全取得
 * @returns {number}
 */
function nowMs() {
  return (typeof performance !== 'undefined' && typeof performance.now === 'function')
    ? performance.now()
    : Date.now();
}

/**
 * 起爆IDをローテーション集合へ記録（すでに処理済みなら false を返す）
 * @param {number} bombId
 * @returns {boolean} 初回処理なら true
 */
function markDetonateProcessed(bombId) {
  if (!Number.isFinite(bombId) || bombId <= 0) return true;
  if (processedDetonateIds.has(bombId)) return false;

  if (processedDetonateIds.size >= MAX_PROCESSED_DETONATES) {
    const oldest = processedDetonateIds.values().next().value;
    if (oldest !== undefined) {
      processedDetonateIds.delete(oldest);
    }
  }
  processedDetonateIds.add(bombId);
  return true;
}

/* ============================================================================
 * 2. 予測爆弾（350ms ロールバック）公開管理 API
 * ========================================================================== */

/**
 * 次の爆弾設置要求用 reqId を採番して返す
 * @returns {number}
 */
export function allocateBombReqId() {
  const id = nextBombReqId;
  nextBombReqId = (nextBombReqId >= 0x7fffffff) ? 1 : (nextBombReqId + 1);
  return id;
}

/**
 * ゲスト側が仮配置した予測爆弾を 350ms ロールバック監視マップへ登録
 * @param {number} reqId
 * @param {object} bomb entities.bombs へ投入済みの予測爆弾オブジェクト
 */
export function registerPredictedBomb(reqId, bomb) {
  if (!Number.isFinite(reqId) || !bomb) return;
  bomb.isPredicted = true;
  bomb.reqId = reqId;
  pendingPredictedBombs.set(reqId, {
    reqId,
    bomb,
    createdAtMs: nowMs()
  });
}

/**
 * 350ms 以内にホストから BOMB_ACK が届かなかった予測爆弾を安全にロールバック除去
 */
export function pruneExpiredPredictedBombs() {
  if (pendingPredictedBombs.size === 0) return;
  const now = nowMs();

  pendingPredictedBombs.forEach((entry, reqId) => {
    if ((now - entry.createdAtMs) < PREDICT_BOMB_TIMEOUT_MS) return;

    pendingPredictedBombs.delete(reqId);
    const bomb = entry.bomb;
    if (!bomb) return;

    const idx = entities.bombs.indexOf(bomb);
    if (idx !== -1) {
      if (bomb.mesh) {
        releaseBombMesh(bomb.mesh);
        bomb.mesh = null;
      }
      bomb.alive = false;
      swapRemoveAt(entities.bombs, idx);
      gameState.hudDirty = true;
    }
  });
}

/**
 * セッション切替・ルーム退出・新規試合開始時に全ハンドラ内部キャッシュを完全クリア
 */
export function resetNetHandlersState() {
  pendingPredictedBombs.forEach((entry) => {
    if (entry && entry.bomb && entry.bomb.mesh) {
      releaseBombMesh(entry.bomb.mesh);
      entry.bomb.mesh = null;
    }
  });
  pendingPredictedBombs.clear();
  processedDetonateIds.clear();
}

/* ============================================================================
 * 3. リモートプレイヤー ＆ ゲスト側リモート敵の滑らか補間更新
 * ========================================================================== */

/**
 * 毎描画／物理フレームでリモートプレイヤー（自機以外）とゲスト側リモート敵を滑らかに補間更新
 * 同時に 350ms 期限切れ予測爆弾のロールバック監視も実行する
 * @param {number} dt 秒
 */
export function updateRemoteInterpolation(dt) {
  if (gameState.mode !== 'multi' || !NetworkManager.isMultiplayerActive) return;
  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  if (safeDt <= 0) return;

  pruneExpiredPredictedBombs();

  const mySlot = clamp(Math.floor(safeFinite(NetworkManager.mySlot, 0)), 0, MAX_PLAYERS - 1);
  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || 19;

  // 1) 非ローカルプレイヤー（他人間＋ゲスト時のCPU）を滑らか補間
  for (let s = 0; s < MAX_PLAYERS; s++) {
    if (s === mySlot) continue;
    const p = players[s];
    if (!p || !p.active) continue;
    // ホスト時は自分の管理下にある空き枠CPUはローカル物理で動かすため補間しない
    if (NetworkManager.isHost && p.isAI) continue;

    if (!p.alive || p.isDead) {
      const pg = world3D.playerGroups[s];
      if (pg) pg.visible = false;
      continue;
    }

    const tx = safeFinite(p.targetNetX, p.x);
    const tz = safeFinite(p.targetNetZ, p.z);
    const distSq = (tx - p.x) * (tx - p.x) + (tz - p.z) * (tz - p.z);

    if (distSq > 9.0) {
      // 3マス超の大幅乖離は即時スナップ
      p.x = tx;
      p.z = tz;
    } else {
      p.x = expLerp(p.x, tx, 16, safeDt);
      p.z = expLerp(p.z, tz, 16, safeDt);
    }

    p.rotY = expLerpAngle(safeFinite(p.rotY, Math.PI), safeFinite(p.targetRotY, p.rotY), 16, safeDt);
    p.col = worldToGridCol(p.x, cols);
    p.row = worldToGridRow(p.z, rows);

    const pg = world3D.playerGroups[s];
    if (pg) {
      pg.visible = true;
      pg.position.set(p.x, safeFinite(p.y, 0), p.z);
      pg.rotation.set(0, p.rotY, 0);
    }

    const anim = world3D.playerAnims[s];
    if (anim) {
      const moving = distSq > 0.0025;
      anim.play(moving ? (p.hasSpeedUp ? 'Running' : 'Walking') : 'Idle', {
        timeScale: moving ? 1.25 : 1.0,
        fade: 0.10
      });
      const morphKey = p.morphState === 'angry'
        ? 'Angry'
        : (p.morphState === 'surprised' ? 'Surprised' : (p.morphState === 'sad' ? 'Sad' : 'neutral'));
      anim.setMorph(morphKey, morphKey === 'neutral' ? 0 : 0.9);
    }
  }

  // 2) ゲスト端末時：ホスト権威の敵キャラクターを補間追従
  if (!NetworkManager.isHost) {
    const t = gameState.simTimeSec;
    for (let i = 0; i < entities.enemies.length; i++) {
      const en = entities.enemies[i];
      if (!en || !en.alive) continue;

      const tx = safeFinite(en.targetNetX, en.x);
      const tz = safeFinite(en.targetNetZ, en.z);
      const dSq = (tx - en.x) * (tx - en.x) + (tz - en.z) * (tz - en.z);

      if (dSq > 9.0) {
        en.x = tx;
        en.z = tz;
      } else {
        en.x = expLerp(en.x, tx, 14, safeDt);
        en.z = expLerp(en.z, tz, 14, safeDt);
      }

      en.col = worldToGridCol(en.x, cols);
      en.row = worldToGridRow(en.z, rows);

      const targetY = en.inSoftBrick
        ? ENEMY_WALL_LIFT_Y
        : (en.wallPass ? ENEMY_BASE_FLOAT_Y : 0);
      en.y = expLerp(safeFinite(en.y, targetY), targetY, 16, safeDt);

      if (en.mesh) {
        const bob = Math.abs(Math.sin(t * 9.0 + en.id)) * 0.07;
        en.mesh.position.set(en.x, en.y + bob, en.z);
        const targetRot = en.dirIdx === 0
          ? Math.PI
          : (en.dirIdx === 1 ? 0 : (en.dirIdx === 2 ? -Math.PI * 0.5 : Math.PI * 0.5));
        en.mesh.rotation.y = expLerpAngle(en.mesh.rotation.y, targetRot, 16, safeDt);
      }
    }
  }
}

/* ============================================================================
 * 4. 内部同期ヘルパー（爆弾生成・アイテム再構築・プレイヤー名/色解決）
 * ========================================================================== */

/**
 * 指定スロットの表示名と4色カスタムカラーCSSを解決
 * @param {number} slot
 * @returns {{name: string, colorCss: string}}
 */
function resolveSlotIdentity(slot) {
  const s = clamp(Math.floor(safeFinite(slot, 0)), 0, MAX_PLAYERS - 1);
  const netSlot = NetworkManager.slots[s];
  const pl = players[s];

  const name =
    (netSlot && netSlot.name) ||
    (pl && pl.name) ||
    `P${s + 1}`;

  const colorIdx = clamp(
    Math.floor(safeFinite(pl ? pl.colorIdx : (netSlot ? netSlot.colorIdx : s), s)),
    0,
    ROBOT_COLORS.length - 1
  );
  const colorCss = ROBOT_COLOR_CSS[colorIdx] || ROBOT_COLOR_CSS[0];
  return { name, colorCss };
}

/**
 * ホスト確定爆弾データを entities.bombs へ反映（既存ID更新または新規プール生成）
 * @param {object} bData decodeTupleToBomb 済みオブジェクト
 * @param {boolean} [playSound=false]
 * @returns {object|null}
 */
function upsertAuthoritativeBomb(bData, playSound = false) {
  if (!bData) return null;
  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || 19;

  for (let i = 0; i < entities.bombs.length; i++) {
    const existing = entities.bombs[i];
    if (!existing || !existing.alive) continue;
    if (existing.id === bData.id) {
      existing.fuseTimer = clamp(safeFinite(bData.fuseTimer, existing.fuseTimer), 0, BOMB_FUSE_SEC);
      existing.fireRange = clamp(bData.fireRange, FIRE_MIN, FIRE_MAX);
      existing.isRemote = Boolean(bData.isRemote);
      existing.remoteDetonated = Boolean(bData.remoteDetonated);
      existing.isPredicted = false;
      existing.lastNetSyncMs = nowMs();
      return existing;
    }
  }

  const col = clamp(Math.floor(safeFinite(bData.col, 1)), 1, cols - 2);
  const row = clamp(Math.floor(safeFinite(bData.row, 1)), 1, rows - 2);
  const bx = gridToWorldX(col, cols);
  const bz = gridToWorldZ(row, rows);
  const mesh = acquireBombMesh(bx, bz);
  if (!mesh) return null;

  let passMask = 0;
  for (let s = 0; s < MAX_PLAYERS; s++) {
    const p = players[s];
    if (!p || !p.active || !p.alive || p.isDead) continue;
    if (Math.abs(p.x - bx) < 0.83 && Math.abs(p.z - bz) < 0.83) {
      passMask |= (1 << s);
    }
  }

  const bomb = {
    id: bData.id,
    ownerSlot: clamp(bData.ownerSlot, 0, MAX_PLAYERS - 1),
    col,
    row,
    x: bx,
    z: bz,
    fireRange: clamp(bData.fireRange, FIRE_MIN, FIRE_MAX),
    isRemote: Boolean(bData.isRemote),
    fuseTimer: clamp(safeFinite(bData.fuseTimer, BOMB_FUSE_SEC), 0.05, BOMB_FUSE_SEC),
    chainId: 0,
    chainDepth: 0,
    remoteDetonated: Boolean(bData.remoteDetonated),
    passThroughMask: passMask,
    popTimer: 0.14,
    sparkTimer: 0.08,
    placedAtSimSec: gameState.simTimeSec,
    lastNetSyncMs: nowMs(),
    isPredicted: false,
    alive: true,
    mesh
  };

  entities.bombs.push(bomb);
  stageRuntime.nextBombId = Math.max(stageRuntime.nextBombId, bomb.id + 1);
  if (playSound) {
    sound.playBombPlace();
  }
  gameState.hudDirty = true;
  return bomb;
}

/**
 * ゲスト端末側でホストからの DETONATE パケットを十字爆風＆レンガ破壊として再現
 * @param {object} det unpackDetonateTuple 済みオブジェクト
 */
function replayRemoteDetonation(det) {
  if (!det) return;
  if (!markDetonateProcessed(det.bombId)) return;

  // 該当爆弾を除去
  for (let i = entities.bombs.length - 1; i >= 0; i--) {
    const b = entities.bombs[i];
    if (!b) continue;
    if (b.id === det.bombId || (b.col === det.col && b.row === det.row)) {
      if (b.mesh) {
        releaseBombMesh(b.mesh);
        b.mesh = null;
      }
      b.alive = false;
      swapRemoveAt(entities.bombs, i);
    }
  }

  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || 19;
  const bx = gridToWorldX(det.col, cols);
  const bz = gridToWorldZ(det.row, rows);
  const blastSeq = stageRuntime.nextBlastSeq++;
  const simNow = gameState.simTimeSec;

  sound.playExplode(det.chainDepth || 0, `det_${det.bombId}`);
  gameState.shakeTimer = Math.max(gameState.shakeTimer, det.chainDepth > 0 ? 0.18 : 0.13);
  spawnParticles(bx, 0.45, bz, 0xfbbf24, 12, 5.4);
  spawnParticles(bx, 0.45, bz, 0xf97316, 8, 4.8);

  const ray = computeCrossBlastCells(det.col, det.row, det.fireRange);
  for (let i = 0; i < ray.count; i++) {
    const cellInfo = ray.cells[i];
    const c = cellInfo.col;
    const r = cellInfo.row;
    const wx = gridToWorldX(c, cols);
    const wz = gridToWorldZ(r, rows);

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
      chainId: det.chainId || 0,
      ownerSlot: det.ownerSlot,
      alive: true,
      mesh: blastMesh
    });

    if (cellInfo.hitBrick) {
      const idx = gridIndex(c, r, cols);
      if (stageRuntime.grid[idx] === CELL_TYPE.SOFT_BRICK) {
        stageRuntime.grid[idx] = CELL_TYPE.EMPTY;
        if (stageRuntime.brickBlastBlockUntil) {
          stageRuntime.brickBlastBlockUntil[idx] = simNow + BRICK_BLAST_BLOCK_SEC;
        }
        stageRuntime.softBrickCount = Math.max(0, stageRuntime.softBrickCount - 1);
        destroySoftBrickVisual(c, r);
        sound.playBrickBreak(`rbrick_${c}_${r}`);

        for (let k = 0; k < entities.items.length; k++) {
          const it = entities.items[k];
          if (it && !it.revealed && !it.collected && !it.destroyed && it.col === c && it.row === r) {
            it.revealed = true;
            it.revealProtectUntil = simNow + REVEAL_PROTECT_SEC;
            revealItemVisual(it);
          }
        }
      }
    }
  }

  gameState.hudDirty = true;
}

/**
 * 受信アイテムタプル配列を entities.items へ安全に同期反映
 * @param {Array<object>} decodedItems
 */
function syncItemsList(decodedItems) {
  if (!Array.isArray(decodedItems)) return;
  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || 19;

  for (let i = 0; i < decodedItems.length; i++) {
    const di = decodedItems[i];
    if (!di) continue;

    let found = null;
    for (let k = 0; k < entities.items.length; k++) {
      const it = entities.items[k];
      if (it && (it.id === di.id || (it.col === di.col && it.row === di.row))) {
        found = it;
        break;
      }
    }

    if (di.collected || di.destroyed) {
      if (found) {
        found.collected = Boolean(di.collected);
        found.destroyed = Boolean(di.destroyed);
        if (found.mesh) {
          removeEntityMesh(found.mesh);
          found.mesh = null;
        }
      }
      continue;
    }

    if (found) {
      found.id = di.id;
      found.type = di.type;
      if (di.revealed && !found.revealed) {
        found.revealed = true;
        revealItemVisual(found);
      }
    } else {
      const spawned = spawnItemEntity(
        di.type,
        clamp(di.col, 1, cols - 2),
        clamp(di.row, 1, rows - 2),
        Boolean(di.revealed),
        0
      );
      if (spawned) {
        spawned.id = di.id;
        stageRuntime.nextItemId = Math.max(stageRuntime.nextItemId, di.id + 1);
      }
    }
  }
}

/* ============================================================================
 * 5. NetworkManager 全受信コールバック一元結線（setupNetworkHandlers）
 * ========================================================================== */

/**
 * NetworkManager の全受信コールバックを縦型ボンバーマン世界へ一元結線する
 * @param {{
 *   onUserInfoUpdated?: (user: object) => void,
 *   onSlotsUpdated?: (slots: Array<object>) => void,
 *   onGameStart?: (info: {seed: number, hostSlot: number, isLateJoin: boolean}) => void,
 *   onHostBombRequest?: (req: {reqId: number, slot: number, col: number, row: number}) => void,
 *   onHostRemoteRequest?: (slot: number) => void,
 *   onBoardSnapshotApplied?: () => void,
 *   onCheckMultiMatchEnd?: () => void,
 *   onMatchEnd?: (ranks: Array<object>, reason: string) => void,
 *   onHostUIUpdate?: (isHost: boolean) => void,
 *   updateWaitingUI?: () => void,
 *   onWorldPurged?: () => void
 * }} [ctx={}]
 */
export function setupNetworkHandlers(ctx = {}) {
  NetworkManager.setCallbacks({
    /** ユーザー情報認証完了 */
    onUserInfoUpdated(user) {
      if (typeof ctx.onUserInfoUpdated === 'function') {
        ctx.onUserInfoUpdated(user);
      }
    },

    /** メンバーリスト（4スロット）更新 */
    onSlotsUpdated(slots) {
      if (typeof ctx.onSlotsUpdated === 'function') {
        ctx.onSlotsUpdated(slots);
      }
      if (typeof ctx.updateWaitingUI === 'function') {
        ctx.updateWaitingUI();
      }
    },

    /** シード同期 */
    onSeedReceived(seed) {
      stageRuntime.seed = Math.floor(safeFinite(seed, 12345678)) >>> 0;
    },

    /** ホストからの試合開始合図（3連バースト受信・ゲームオーバー中は遮断） */
    onGameStart(info) {
      if (gameState.phase === 'gameover') return;
      resetNetHandlersState();
      if (typeof ctx.onGameStart === 'function') {
        ctx.onGameStart(info);
      }
    },

    /** リモートプレイヤー（他人間・ゲスト時CPU）の10Hz状態反映 */
    onRemotePlayerUpdate(data) {
      if (!data) return;
      const s = clamp(Math.floor(safeFinite(data.slot, 0)), 0, MAX_PLAYERS - 1);
      if (s === NetworkManager.mySlot) return;

      const p = players[s];
      if (!p) return;

      // ホスト権威で自分が駆動中の空き枠CPUは外部パケットで上書きしない
      if (NetworkManager.isHost && p.isAI) return;

      const firstPacket = !p.active || p.lastPacketTime === 0;
      p.active = true;
      p.isLocal = false;
      p.isAI = Boolean(data.isAI);
      p.isHumanPlayer = !p.isAI;

      const netSlot = NetworkManager.slots[s];
      if (netSlot && netSlot.name) {
        p.name = netSlot.name;
      }

      // 4色ロボットカラー同期（変更時のみゼロGCインプレース反映＋メニュー更新）
      const nextColorIdx = clamp(Math.floor(safeFinite(data.colorIdx, s)), 0, ROBOT_COLORS.length - 1);
      if (p.colorIdx !== nextColorIdx) {
        p.colorIdx = nextColorIdx;
        setPlayerRobotColor(s, nextColorIdx);
        if (netSlot) {
          netSlot.colorIdx = nextColorIdx;
          netSlot.color = ROBOT_COLOR_CSS[nextColorIdx];
        }
        Menu.updateParticipants(NetworkManager.slots);
      }

      p.targetNetX = safeFinite(data.x, p.x);
      p.targetNetZ = safeFinite(data.z, p.z);
      p.targetRotY = safeFinite(data.rotY, p.rotY);

      if (firstPacket) {
        p.x = p.targetNetX;
        p.z = p.targetNetZ;
        p.rotY = p.targetRotY;
      }

      p.alive = Boolean(data.alive);
      p.isDead = Boolean(data.isDead);
      p.score = Math.max(0, Math.floor(safeFinite(data.score, p.score)));
      p.kills = Math.max(0, Math.floor(safeFinite(data.kills, p.kills)));
      p.fireRange = clamp(Math.floor(safeFinite(data.fireRange, FIRE_MIN)), FIRE_MIN, FIRE_MAX);
      p.maxBombs = clamp(Math.floor(safeFinite(data.maxBombs, BOMB_MIN)), BOMB_MIN, BOMB_MAX);
      p.hasSpeedUp = Boolean(data.hasSpeedUp);
      p.hasRemote = Boolean(data.hasRemote);
      p.hasWallPass = Boolean(data.hasWallPass);
      p.hasBombPass = Boolean(data.hasBombPass);
      p.hasFireMan = Boolean(data.hasFireMan);
      p.invulnTimer = data.isInvulnerable ? Math.max(p.invulnTimer, 0.35) : 0;
      p.perfectTimer = data.isPerfect ? Math.max(p.perfectTimer, 0.5) : 0;
      p.morphState = data.morphState || 'neutral';
      p.lastPacketTime = nowMs();

      const pg = world3D.playerGroups[s];
      if (pg) {
        pg.visible = Boolean(p.active && p.alive && !p.isDead);
        if (firstPacket) {
          pg.position.set(p.x, 0, p.z);
          pg.rotation.set(0, p.rotY, 0);
        }
      }
    },

    /** ホスト残り時間 tl の平滑追従同期（ゲスト専用） */
    onTimeLeftSync(serverTimeLeft) {
      if (NetworkManager.isHost) return;
      const safeServer = Math.max(0, safeFinite(serverTimeLeft, gameState.timeRemainingSec));
      const diff = safeServer - gameState.timeRemainingSec;
      const prevCeil = Math.ceil(gameState.timeRemainingSec);

      if (Math.abs(diff) > TIME_SNAP_THRESHOLD_SEC) {
        gameState.timeRemainingSec = safeServer;
      } else if (Math.abs(diff) > 0.12) {
        gameState.timeRemainingSec = Math.max(0, gameState.timeRemainingSec + diff * 0.35);
      }

      if (Math.ceil(gameState.timeRemainingSec) !== prevCeil) {
        gameState.hudDirty = true;
      }
    },

    /** ホスト権威の爆弾設置要求検証（BOMB_REQ） */
    onBombReq(req) {
      if (!NetworkManager.isHost || gameState.phase !== 'playing' || !req) return;

      if (typeof ctx.onHostBombRequest === 'function') {
        ctx.onHostBombRequest(req);
        return;
      }

      const slot = clamp(Math.floor(safeFinite(req.slot, 0)), 0, MAX_PLAYERS - 1);
      const actor = players[slot];
      if (!actor || !actor.active || !actor.alive || actor.isDead) {
        NetworkManager.sendBombAck(req.reqId, false, null);
        return;
      }

      const cols = stageRuntime.cols || 11;
      const rows = stageRuntime.rows || 19;
      const col = clamp(Math.floor(safeFinite(req.col, 1)), 1, cols - 2);
      const row = clamp(Math.floor(safeFinite(req.row, 1)), 1, rows - 2);

      // 爆弾所持数・空きマス・重複セルチェック
      let activeCount = 0;
      for (let i = 0; i < entities.bombs.length; i++) {
        const b = entities.bombs[i];
        if (b && b.alive && b.ownerSlot === slot) activeCount++;
      }
      const cell = stageRuntime.grid[gridIndex(col, row, cols)];
      if (activeCount >= actor.maxBombs || cell !== CELL_TYPE.EMPTY || findBombAtCell(col, row)) {
        NetworkManager.sendBombAck(req.reqId, false, null);
        return;
      }

      const bx = gridToWorldX(col, cols);
      const bz = gridToWorldZ(row, rows);
      const mesh = acquireBombMesh(bx, bz);
      if (!mesh) {
        NetworkManager.sendBombAck(req.reqId, false, null);
        return;
      }

      let passMask = 1 << slot;
      for (let s = 0; s < MAX_PLAYERS; s++) {
        const p = players[s];
        if (!p || !p.active || !p.alive || p.isDead) continue;
        if (Math.abs(p.x - bx) < 0.83 && Math.abs(p.z - bz) < 0.83) {
          passMask |= (1 << s);
        }
      }

      const bomb = {
        id: stageRuntime.nextBombId++,
        ownerSlot: slot,
        col,
        row,
        x: bx,
        z: bz,
        fireRange: clamp(actor.fireRange, FIRE_MIN, FIRE_MAX),
        isRemote: Boolean(actor.hasRemote),
        fuseTimer: BOMB_FUSE_SEC,
        chainId: 0,
        chainDepth: 0,
        remoteDetonated: false,
        passThroughMask: passMask,
        popTimer: 0.16,
        sparkTimer: 0.08,
        placedAtSimSec: gameState.simTimeSec,
        alive: true,
        mesh
      };

      entities.bombs.push(bomb);
      sound.playBombPlace();
      NetworkManager.sendBombAck(req.reqId, true, bomb);
    },

    /** ホストからの爆弾設置確定／却下（BOMB_ACK：350ms 予測爆弾昇格・ロールバック） */
    onBombAck(ack) {
      if (!ack) return;

      const predictedEntry = pendingPredictedBombs.get(ack.reqId) || null;
      if (predictedEntry) {
        pendingPredictedBombs.delete(ack.reqId);
      }

      if (ack.accepted && ack.bomb) {
        if (predictedEntry && predictedEntry.bomb && predictedEntry.bomb.alive) {
          // 予測爆弾をホスト確定ID・導火線へシームレス昇格（二重表示ゼロ）
          const pb = predictedEntry.bomb;
          pb.id = ack.bomb.id;
          pb.col = ack.bomb.col;
          pb.row = ack.bomb.row;
          pb.x = gridToWorldX(pb.col, stageRuntime.cols || 11);
          pb.z = gridToWorldZ(pb.row, stageRuntime.rows || 19);
          pb.fireRange = ack.bomb.fireRange;
          pb.fuseTimer = ack.bomb.fuseTimer;
          pb.isRemote = ack.bomb.isRemote;
          pb.isPredicted = false;
          pb.lastNetSyncMs = nowMs();
          if (pb.mesh) pb.mesh.position.set(pb.x, 0, pb.z);
          stageRuntime.nextBombId = Math.max(stageRuntime.nextBombId, pb.id + 1);
        } else {
          upsertAuthoritativeBomb(ack.bomb, true);
        }
      } else if (predictedEntry && predictedEntry.bomb) {
        // ホスト却下：予測爆弾を即時ロールバック除去
        const pb = predictedEntry.bomb;
        const idx = entities.bombs.indexOf(pb);
        if (idx !== -1) {
          if (pb.mesh) {
            releaseBombMesh(pb.mesh);
            pb.mesh = null;
          }
          pb.alive = false;
          swapRemoveAt(entities.bombs, idx);
          gameState.hudDirty = true;
        }
      }
    },

    /** ホスト権威のリモコン FIFO 起爆要求（REMOTE_REQ） */
    onRemoteReq(slot) {
      if (!NetworkManager.isHost || gameState.phase !== 'playing') return;

      if (typeof ctx.onHostRemoteRequest === 'function') {
        ctx.onHostRemoteRequest(slot);
        return;
      }

      const actor = players[slot];
      if (!actor || !actor.active || !actor.alive || actor.isDead || !actor.hasRemote) return;

      let oldest = null;
      let minId = Infinity;
      for (let i = 0; i < entities.bombs.length; i++) {
        const b = entities.bombs[i];
        if (!b || !b.alive || b.ownerSlot !== slot || b.remoteDetonated) continue;
        if (b.id < minId) {
          minId = b.id;
          oldest = b;
        }
      }
      if (oldest) {
        oldest.remoteDetonated = true;
        oldest.fuseTimer = 0;
      }
    },

    /** ホストからの爆弾起爆通知（DETONATE：ゲスト側で十字爆風＆レンガ破壊を再現） */
    onDetonate(det) {
      if (NetworkManager.isHost || !det) return;
      replayRemoteDetonation(det);
    },

    /** ホスト 10Hz TICK の爆弾リスト補完同期（ゲスト専用） */
    onBombsSync(decodedBombs) {
      if (NetworkManager.isHost || !Array.isArray(decodedBombs)) return;
      const now = nowMs();
      const seenIds = new Set();

      for (let i = 0; i < decodedBombs.length; i++) {
        const bData = decodedBombs[i];
        if (!bData) continue;
        seenIds.add(bData.id);
        upsertAuthoritativeBomb(bData, false);
      }

      // ホスト側の一覧から消えた確定爆弾で 400ms 以上未同期のものをクリーンアップ（予測中は保護）
      for (let i = entities.bombs.length - 1; i >= 0; i--) {
        const b = entities.bombs[i];
        if (!b || b.isPredicted) continue;
        if (!seenIds.has(b.id) && b.lastNetSyncMs && (now - b.lastNetSyncMs) > 400) {
          if (b.mesh) {
            releaseBombMesh(b.mesh);
            b.mesh = null;
          }
          b.alive = false;
          swapRemoveAt(entities.bombs, i);
        }
      }
    },

    /** ホスト 10Hz TICK の敵8種ローテーション同期（ゲスト専用） */
    onEnemiesSync(decodedEnemies) {
      if (NetworkManager.isHost || !Array.isArray(decodedEnemies)) return;
      const cols = stageRuntime.cols || 11;
      const rows = stageRuntime.rows || 19;

      for (let i = 0; i < decodedEnemies.length; i++) {
        const de = decodedEnemies[i];
        if (!de) continue;

        let foundIdx = -1;
        for (let k = 0; k < entities.enemies.length; k++) {
          if (entities.enemies[k] && entities.enemies[k].id === de.id) {
            foundIdx = k;
            break;
          }
        }

        if (!de.alive) {
          if (foundIdx !== -1) {
            const target = entities.enemies[foundIdx];
            if (target.mesh) {
              startEnemyDeathAnimation(target.mesh);
              target.mesh = null;
            }
            target.alive = false;
            swapRemoveAt(entities.enemies, foundIdx);
          }
          continue;
        }

        if (foundIdx !== -1) {
          const en = entities.enemies[foundIdx];
          en.targetNetX = de.x;
          en.targetNetZ = de.z;
          en.dirIdx = de.dirIdx;
          en.inSoftBrick = Boolean(de.inSoftBrick);
        } else {
          const col = worldToGridCol(de.x, cols);
          const row = worldToGridRow(de.z, rows);
          const spawned = spawnEnemyEntity(de.type, col, row, { dirIdx: de.dirIdx });
          if (spawned) {
            spawned.id = de.id;
            spawned.x = de.x;
            spawned.z = de.z;
            spawned.targetNetX = de.x;
            spawned.targetNetZ = de.z;
            spawned.inSoftBrick = Boolean(de.inSoftBrick);
            if (spawned.mesh) {
              spawned.mesh.position.set(de.x, spawned.y, de.z);
            }
            stageRuntime.nextEnemyId = Math.max(stageRuntime.nextEnemyId, de.id + 1);
          }
        }
      }
    },

    /** ホスト 10Hz TICK の露出アイテム補完同期 */
    onItemsSync(decodedItems) {
      if (NetworkManager.isHost) return;
      syncItemsList(decodedItems);
    },

    /** アイテム取得イベント反映（他プレイヤーが拾ったアイテムを即消去） */
    onItemPicked(pick) {
      if (!pick) return;
      for (let i = 0; i < entities.items.length; i++) {
        const it = entities.items[i];
        if (!it || it.collected || it.destroyed) continue;
        if (it.id === pick.itemId || (it.col === pick.col && it.row === pick.row)) {
          it.collected = true;
          if (it.mesh) {
            removeEntityMesh(it.mesh);
            it.mesh = null;
          }
          const meta = ITEM_META[it.type] || ITEM_META[ITEM_TYPES.FIRE];
          spawnParticles(it.x, 0.45, it.z, meta.iconHex, 8, 3.8);
          break;
        }
      }
    },

    /** Late Join / ホスト移譲用 209bit 盤面スナップショット復元 */
    onBoardSnapshot(snap, decodedItems) {
      if (NetworkManager.isHost || !snap) return;

      const meta = unpackBoardSnapshot(stageRuntime.grid, snap);
      if (!meta) return;

      stageRuntime.cols = meta.cols;
      stageRuntime.rows = meta.rows;
      stageRuntime.seed = meta.seed;
      gameState.timeRemainingSec = meta.timeLeftSec;

      let brickCount = 0;
      const total = meta.cols * meta.rows;
      for (let i = 0; i < total && i < stageRuntime.grid.length; i++) {
        if (stageRuntime.grid[i] === CELL_TYPE.SOFT_BRICK) brickCount++;
      }
      stageRuntime.softBrickCount = brickCount;

      // 3D 盤面（壁・床・残存ソフトレンガ）をスナップショット通りに再構築
      buildStageWorld();

      // 生存中爆弾・敵・アイテムの 3D メッシュを再配置して整合性維持
      for (let i = 0; i < entities.bombs.length; i++) {
        const b = entities.bombs[i];
        if (b && b.alive && !b.mesh) {
          b.mesh = acquireBombMesh(b.x, b.z);
        }
      }
      if (Array.isArray(decodedItems)) {
        syncItemsList(decodedItems);
      }

      gameState.hudDirty = true;
      if (typeof ctx.onBoardSnapshotApplied === 'function') {
        ctx.onBoardSnapshotApplied();
      }
    },

    /** 対人自己判定主義：相手端末からの被弾／撃破申告反映 */
    onPlayerHit(hit) {
      if (!hit) return;
      const vSlot = clamp(Math.floor(safeFinite(hit.victimSlot, 0)), 0, MAX_PLAYERS - 1);
      const kSlot = Number.isFinite(hit.killerSlot)
        ? clamp(Math.floor(hit.killerSlot), -1, MAX_PLAYERS - 1)
        : -1;

      const victim = players[vSlot];
      if (!victim || victim.isDead) return;

      victim.alive = false;
      victim.isDead = true;
      victim._hasBeenKilled = true;

      const vGroup = world3D.playerGroups[vSlot];
      if (vGroup) vGroup.visible = false;

      spawnParticles(victim.x, 0.55, victim.z, 0xf43f5e, 16, 5.2);

      // ホスト権威で撃破されたゲストプレイヤーの永続強化アイテム（最大3個）を周囲空きマスへドロップ
      if (NetworkManager.isHost) {
        dropDefeatedPlayerItems(vSlot);
      }

      const victimInfo = resolveSlotIdentity(vSlot);

      if (kSlot >= 0 && kSlot !== vSlot) {
        const killerInfo = resolveSlotIdentity(kSlot);
        const killer = players[kSlot];
        if (killer) {
          killer.kills = (killer.kills || 0) + 1;
          addScore(500, victim.x, 1.15, victim.z, `KO +500`, 'yellow', kSlot);
        }
        Danmaku.push(killerInfo.name, `${victimInfo.name} を撃破！`, killerInfo.colorCss, false);
      } else {
        Danmaku.push(victimInfo.name, '脱落！', victimInfo.colorCss, false);
      }

      gameState.hudDirty = true;

      if (NetworkManager.isHost && typeof ctx.onCheckMultiMatchEnd === 'function') {
        ctx.onCheckMultiMatchEnd();
      }
    },

    /** 試合決着・1〜4位確定順位通知受信 */
    onMatchEnd(ranks, reason) {
      if (!Array.isArray(ranks)) return;
      const sorted = ranks.slice().sort((a, b) => a.rank - b.rank);
      if (typeof ctx.onMatchEnd === 'function') {
        ctx.onMatchEnd(sorted, reason || 'timeup');
      }
    },

    /** 高空4レーン弾幕チャット受信一元化（4色カスタムカラー完全連動） */
    onChatReceived(chat) {
      if (!chat || !chat.message) return;
      const slot = clamp(Math.floor(safeFinite(chat.slot, 0)), 0, MAX_PLAYERS - 1);
      // 自分の送信チャットは menu.js 側で即時表示済みのため重複表示を防止
      if (slot === NetworkManager.mySlot) return;

      const { name, colorCss } = resolveSlotIdentity(slot);
      Danmaku.push(name, chat.message, colorCss, false);
      sound.playChat();
    },

    /** スロット不変の自律ホスト昇格ハンドラ結線（host_migration.js 委譲） */
    onHostPromoted(mySlot) {
      handleHostMigration({
        NetworkManager,
        mySlot,
        onHostUIUpdate: ctx.onHostUIUpdate,
        updateWaitingUI: ctx.updateWaitingUI
      });
    },

    /** 2段階スプリットブレイン調停敗北時のサレンダー降格ハンドラ結線 */
    onSurrenderedAsHost() {
      handleHostSurrender({
        NetworkManager,
        onHostUIUpdate: ctx.onHostUIUpdate,
        updateWaitingUI: ctx.updateWaitingUI
      });
    },

    /** メンバー退室時の空き枠CPU化／表示同期 */
    onUserExited(slotIdx) {
      const s = clamp(Math.floor(safeFinite(slotIdx, 0)), 0, MAX_PLAYERS - 1);
      const p = players[s];
      if (p) {
        p.isAI = true;
        p.isHumanPlayer = false;
        p.userId = null;
        p.portrait = '';
        p.name = `CPU ${s + 1}`;
      }
      if (typeof ctx.updateWaitingUI === 'function') {
        ctx.updateWaitingUI();
      }
    },

    /** ルーム遷移・再入室時のローカルゴースト＆ハンドラキャッシュ完全パージ */
    onWorldPurged() {
      resetNetHandlersState();
      if (typeof ctx.onWorldPurged === 'function') {
        ctx.onWorldPurged();
      }
    }
  });
}