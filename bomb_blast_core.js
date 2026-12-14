/**
 * bomb_blast_core.js
 * @version v1.0 (Bomb & Cross-Blast SSOT Core: Unified Placement, Raycast with Tip Correction, Non-Blast Brick Destruction & Blast Visuals - Phase K1)
 * @changes
 *   - 爆弾・爆風ロジックの4ファイル分断および二重実装を解消するため、Tier 2.5 の単一責務コア（SSOT）として新規作成（constants / stages / world_state / audio / world / physics への厳密片方向 DAG・循環参照 0 件）
 *   - 爆弾管理コアとして countActiveBombsForSlot() / findOldestRemoteBombForSlot() / createBombEntityAtCell() を一元化し、player_ctrl.js と net_handlers.js（onBombReq / upsertAuthoritativeBomb / onRemoteReq）の重複実装および BOMB_EXIT_THRESHOLD マジックナンバーを撤廃
 *   - computeCrossBlastCells() を physics.js から移設し、①崩壊中ソフトレンガ遮蔽判定（brickBlastBlockUntil > simNow）を爆風セル追加前（HARD_WALL と同一位置）へ移動、②方向別 lastBlastSlot により壁・崩壊中レンガ・ソフトレンガ手前セルの isEnd = true（鋭角槍先 blast-tip）を安全に遡及補正
 *   - executeCrossBlast() にてレンガ破壊マス（hitBrick === true）へ実体爆風を生成せず崩壊演出＋炎スパーク6粒＋brickBlastBlockUntil 記録＋アイテム露出のみを実行するボンバーマン公式仕様を適用し、ブロック裏の敵・プレイヤー同時破壊バグを根治（ソロ/ホスト固有処理は hooks 経由で分離）
 *   - 初代ボンバーマン忠実の4段階キレ＆26Hz交互反転 animateBlastMesh() およびミス／ゲームオーバー余韻中の自然等速燃え尽き updateBlastsVisualOnly() を集約
 *
 * @history
 *   - v1.0 (Phase K1): 爆弾生成・所持数・リモコンFIFO・十字爆風レイキャスト・十字爆風＆レンガ破壊共通コア・爆風ビジュアル更新の SSOT モジュールを新規作成
 *
 * Tier 2.5 機構モジュール：爆弾生成・十字爆風レイキャスト＆展開・レンガ破壊・爆風ビジュアルの単一コア（SSOT）
 */

import {
  MAX_PLAYERS,
  CELL_TYPE,
  DIRS_4,
  BOMB_FUSE_SEC,
  BOMB_EXIT_THRESHOLD,
  BLAST_DURATION_SEC,
  BRICK_BLAST_BLOCK_SEC,
  REVEAL_PROTECT_SEC,
  FIRE_MIN,
  FIRE_MAX,
  clamp,
  safeFinite
} from './constants.js?v=1';

import {
  gridToWorldX,
  gridToWorldZ,
  gridIndex
} from './stages.js?v=1';

import {
  gameState,
  players,
  stageRuntime,
  entities,
  swapRemoveAt
} from './world_state.js?v=1';

import { sound } from './audio.js?v=1';

import {
  acquireBombMesh,
  acquireBlastMesh,
  releaseBlastMesh,
  destroySoftBrickVisual,
  revealItemVisual,
  spawnParticles
} from './world.js?v=1';

import {
  findBombAtCell
} from './physics.js?v=1';

/* ============================================================================
 * 1. 内部定数・事前確保ワークバッファ（GCスパイク根絶）
 * ========================================================================== */

/** 爆風の距離あたり展開ディレイ（秒：火力5先端でも 0.04s ≒ 2.4F で視覚と判定を両立） */
const BLAST_DIST_DELAY_SEC = 0.008;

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

/** computeCrossBlastCells() 返却用再利用コンテナ（ゼロアロケーション） */
const _raycastResult = { count: 0, cells: _defaultBlastRayCells };

/* ============================================================================
 * 2. 爆弾所持数カウント・リモコンFIFO検索・爆弾共通生成コア（全3箇所 SSOT）
 * ========================================================================== */

/**
 * 指定スロットが現在盤面上に設置している生存爆弾数を数える
 * @param {number} ownerSlot 0..3
 * @returns {number}
 */
export function countActiveBombsForSlot(ownerSlot) {
  let count = 0;
  const bombs = entities.bombs;
  for (let i = 0; i < bombs.length; i++) {
    const b = bombs[i];
    if (b && b.alive && b.ownerSlot === ownerSlot) {
      count += 1;
    }
  }
  return count;
}

/**
 * 指定スロットが設置した未起爆リモコン爆弾のうち最も古い1個（最小 bomb.id）を FIFO 順で返す
 * @param {number} ownerSlot 0..3
 * @param {{ignorePredicted?: boolean}} [opts={}]
 * @returns {object|null}
 */
export function findOldestRemoteBombForSlot(ownerSlot, opts = {}) {
  const ignorePredicted = Boolean(opts && opts.ignorePredicted);
  const bombs = entities.bombs;
  let oldest = null;
  let minId = Infinity;

  for (let i = 0; i < bombs.length; i++) {
    const b = bombs[i];
    if (!b || !b.alive || b.ownerSlot !== ownerSlot || b.remoteDetonated) continue;
    if (ignorePredicted && b.isPredicted) continue;
    if (b.id < minId) {
      minId = b.id;
      oldest = b;
    }
  }
  return oldest;
}

/**
 * 指定グリッド座標 (col, row) へ爆弾エンティティを1個生成し entities.bombs へ登録する単一生成コア
 * - player_ctrl.js（自機＆CPU設置）、net_handlers.js（ホスト BOMB_REQ 検証／ゲスト権威爆弾復元）の全3箇所で共用
 * - 全アクティブ生存プレイヤーに対する passThroughMask を BOMB_EXIT_THRESHOLD (0.83u) で統一算出
 *
 * @param {{
 *   ownerSlot: number,
 *   col: number,
 *   row: number,
 *   fireRange?: number,
 *   isRemote?: boolean,
 *   remoteDetonated?: boolean,
 *   fuseTimer?: number,
 *   forcedId?: number|null,
 *   isPredicted?: boolean,
 *   ensureOwnerPassThrough?: boolean,
 *   skipGridCheck?: boolean,
 *   popTimer?: number,
 *   lastNetSyncMs?: number
 * }} params
 * @returns {object|null} 生成した爆弾オブジェクト（設置不可またはプール枯渇時は null）
 */
export function createBombEntityAtCell(params) {
  if (!params || typeof params !== 'object') return null;

  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || (gameState.mode === 'multi' ? 19 : 35);
  const safeSlot = clamp(Math.floor(safeFinite(params.ownerSlot, 0)), 0, MAX_PLAYERS - 1);
  const col = clamp(Math.floor(safeFinite(params.col, 1)), 1, cols - 2);
  const row = clamp(Math.floor(safeFinite(params.row, 1)), 1, rows - 2);

  if (!params.skipGridCheck) {
    // 壁・レンガの中（壁通過で進入中含む）および既存爆弾セルには設置不可（初代忠実）
    const cell = stageRuntime.grid[gridIndex(col, row, cols)];
    if (cell !== CELL_TYPE.EMPTY) return null;
    if (findBombAtCell(col, row)) return null;
  }

  const bx = gridToWorldX(col, cols);
  const bz = gridToWorldZ(row, rows);
  const mesh = acquireBombMesh(bx, bz);
  if (!mesh) return null;

  const ensureOwner = params.ensureOwnerPassThrough !== false;
  let passMask = ensureOwner ? (1 << safeSlot) : 0;
  for (let s = 0; s < players.length; s++) {
    const p = players[s];
    if (!p || !p.active || !p.alive || p.isDead) continue;
    if (Math.abs(p.x - bx) < BOMB_EXIT_THRESHOLD && Math.abs(p.z - bz) < BOMB_EXIT_THRESHOLD) {
      passMask |= (1 << p.slot);
    }
  }

  const isPredicted = Boolean(params.isPredicted);
  let bombId;
  if (Number.isFinite(params.forcedId)) {
    bombId = Math.floor(params.forcedId);
    if (!isPredicted && bombId > 0) {
      stageRuntime.nextBombId = Math.max(stageRuntime.nextBombId, bombId + 1);
    }
  } else {
    bombId = isPredicted ? 0 : (stageRuntime.nextBombId++);
  }

  const bomb = {
    id: bombId,
    ownerSlot: safeSlot,
    col,
    row,
    x: bx,
    z: bz,
    fireRange: clamp(Math.floor(safeFinite(params.fireRange, FIRE_MIN)), FIRE_MIN, FIRE_MAX),
    isRemote: Boolean(params.isRemote),
    fuseTimer: clamp(safeFinite(params.fuseTimer, BOMB_FUSE_SEC), 0.05, BOMB_FUSE_SEC),
    chainId: 0,
    chainDepth: 0,
    remoteDetonated: Boolean(params.remoteDetonated),
    passThroughMask: passMask,
    popTimer: Math.max(0, safeFinite(params.popTimer, 0.16)),
    sparkTimer: 0.08,
    placedAtSimSec: gameState.simTimeSec,
    isPredicted,
    alive: true,
    mesh
  };

  if (Number.isFinite(params.lastNetSyncMs)) {
    bomb.lastNetSyncMs = params.lastNetSyncMs;
  }

  entities.bombs.push(bomb);
  return bomb;
}

/* ============================================================================
 * 3. 4方向十字爆風レイキャスト（崩壊中レンガ手前停止 ＆ 方向別槍先遡及補正）
 * ========================================================================== */

/**
 * 指定爆弾座標 (originCol, originRow) と火力 fireRange から4方向十字爆風の到達マス一覧を算出する
 * - ハードウォール・盤外：手前で停止（直前セルがあれば槍先 isEnd = true へ遡及補正）
 * - 崩壊中ソフトレンガ（brickBlastBlockUntil > simTimeSec）：手前で停止し直前セルを槍先化（2発目誘爆の貫通＆レンガ裏誤爆を物理遮断）
 * - ソフトブロック（レンガ）：直前の非レンガ爆風セルを槍先 isEnd = true へ遡及補正したうえで、レンガマスを hitBrick = true として1件追加して停止
 * - ゼロアロケーション：事前確保バッファ outCells へ書き込み、有効件数を返す
 *
 * @param {number} originCol
 * @param {number} originRow
 * @param {number} fireRange 1..5
 * @param {Array<object>} [outCells=_defaultBlastRayCells]
 * @returns {{count: number, cells: Array<object>}}
 */
export function computeCrossBlastCells(originCol, originRow, fireRange, outCells = _defaultBlastRayCells) {
  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || 35;
  const range = clamp(Math.floor(safeFinite(fireRange, FIRE_MIN)), FIRE_MIN, FIRE_MAX);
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
    /** 同一方向で直前に追加した非レンガ実体爆風スロット（中心セル・前方向セルの誤上書き防止） */
    let lastBlastSlot = null;

    for (let step = 1; step <= range; step++) {
      const c = originCol + dir.dc * step;
      const r = originRow + dir.dr * step;

      if (c < 0 || c >= cols || r < 0 || r >= rows) {
        if (lastBlastSlot) lastBlastSlot.isEnd = true;
        break;
      }

      const idx = gridIndex(c, r, cols);
      const cell = stageRuntime.grid[idx];

      // ハードウォールまたは崩壊中ソフトレンガ（0.24s）：手前マスを槍先化して即停止（実体爆風を生成しない）
      if (cell === CELL_TYPE.HARD_WALL || (blockUntilArr && blockUntilArr[idx] > simNow)) {
        if (lastBlastSlot) lastBlastSlot.isEnd = true;
        break;
      }

      if (count >= buf.length) break;
      const slot = buf[count++];
      slot.col = c;
      slot.row = r;
      slot.dirIdx = d;
      slot.dist = step;

      if (cell === CELL_TYPE.SOFT_BRICK) {
        // ソフトレンガマスは実体爆風を出さず崩壊演出のみ行うため、手前セルを鋭角槍先（blast-tip）へ遡及確定
        if (lastBlastSlot) lastBlastSlot.isEnd = true;
        slot.isEnd = true;
        slot.hitBrick = true;
        break;
      }

      slot.hitBrick = false;
      slot.isEnd = (step === range);
      lastBlastSlot = slot;
    }
  }

  _raycastResult.count = count;
  _raycastResult.cells = buf;
  return _raycastResult;
}

/* ============================================================================
 * 4. 十字爆風展開 ＆ レンガ破壊共通コア（ソロ・マルチホスト・ゲスト完全 SSOT）
 * ========================================================================== */

/**
 * 1個の爆弾起爆に伴う4方向十字爆風展開・レンガ破壊・崩壊中遮蔽記録・隠しアイテム露出を一元実行する
 * - レンガ破壊マス（hitBrick === true）には実体爆風を生成せず、崩壊アニメ＋炎スパーク6粒＋アイテム露出のみを実行
 *   （レンガ裏の地上敵・プレイヤーへの同時破壊バグを物理根絶し、レンガ崩壊と露出アイテムの視認性も向上）
 * - ソロ／ホスト固有の拡張処理（シークレット集計・扉露出・レンガ内壁通過敵撃破・誘爆予約・露出アイテム/扉誤爆）は hooks で分離
 *
 * @param {{
 *   originCol: number,
 *   originRow: number,
 *   fireRange: number,
 *   ownerSlot?: number,
 *   chainId?: number,
 *   chainDepth?: number,
 *   blastSeq?: number,
 *   soundKey?: string,
 *   brickSoundPrefix?: string,
 *   sparkAmberCount?: number,
 *   sparkOrangeCount?: number,
 *   shakeBase?: number,
 *   shakeChain?: number,
 *   isMulti?: boolean
 * }} params
 * @param {{
 *   onBrickBroken?: (col: number, row: number, wx: number, wz: number, blastSeq: number, chainId: number, simNow: number) => void,
 *   onBlastCell?: (col: number, row: number, wx: number, wz: number, cellInfo: object, blastSeq: number, chainId: number, simNow: number) => void
 * }|null} [hooks=null]
 * @returns {{blastSeq: number, chainId: number, rayCount: number}}
 */
export function executeCrossBlast(params, hooks = null) {
  const isMulti = Boolean(params && params.isMulti);
  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || (isMulti ? 19 : 35);
  const originCol = clamp(Math.floor(safeFinite(params && params.originCol, 1)), 1, cols - 2);
  const originRow = clamp(Math.floor(safeFinite(params && params.originRow, 1)), 1, rows - 2);
  const fireRange = clamp(Math.floor(safeFinite(params && params.fireRange, FIRE_MIN)), FIRE_MIN, FIRE_MAX);
  const ownerSlot = clamp(Math.floor(safeFinite(params && params.ownerSlot, 0)), 0, MAX_PLAYERS - 1);
  const chainId = Math.max(0, Math.floor(safeFinite(params && params.chainId, 0)));
  const chainDepth = Math.max(0, Math.floor(safeFinite(params && params.chainDepth, 0)));
  const blastSeq = Number.isFinite(params && params.blastSeq)
    ? Math.floor(params.blastSeq)
    : (stageRuntime.nextBlastSeq++);

  const originX = gridToWorldX(originCol, cols);
  const originZ = gridToWorldZ(originRow, rows);
  const soundKey = (params && params.soundKey) ? String(params.soundKey) : `blast_${blastSeq}`;
  const brickSoundPrefix = (params && params.brickSoundPrefix) ? String(params.brickSoundPrefix) : 'brick';
  const shakeBase = safeFinite(params && params.shakeBase, 0.14);
  const shakeChain = safeFinite(params && params.shakeChain, 0.19);
  const sparkAmber = Math.max(0, Math.floor(safeFinite(params && params.sparkAmberCount, 14)));
  const sparkOrange = Math.max(0, Math.floor(safeFinite(params && params.sparkOrangeCount, 10)));

  sound.playExplode(chainDepth, soundKey);
  gameState.shakeTimer = Math.max(gameState.shakeTimer, chainDepth > 0 ? shakeChain : shakeBase);

  // 中心スパークパーティクル
  if (sparkAmber > 0) spawnParticles(originX, 0.45, originZ, 0xfbbf24, sparkAmber, 5.8);
  if (sparkOrange > 0) spawnParticles(originX, 0.45, originZ, 0xf97316, sparkOrange, 5.2);

  // 4方向十字爆風レイキャスト（ゼロアロケーション）
  const ray = computeCrossBlastCells(originCol, originRow, fireRange);
  const simNow = safeFinite(gameState.simTimeSec, 0);
  const onBrickBroken = hooks && typeof hooks.onBrickBroken === 'function' ? hooks.onBrickBroken : null;
  const onBlastCell = hooks && typeof hooks.onBlastCell === 'function' ? hooks.onBlastCell : null;

  for (let i = 0; i < ray.count; i++) {
    const cellInfo = ray.cells[i];
    const c = cellInfo.col;
    const r = cellInfo.row;
    const wx = gridToWorldX(c, cols);
    const wz = gridToWorldZ(r, rows);

    // 1) ソフトブロック（レンガ）破壊マス：実体爆風を生成せず、崩壊演出＋炎スパーク＋アイテム露出のみ実行
    if (cellInfo.hitBrick) {
      const idx = gridIndex(c, r, cols);
      if (stageRuntime.grid[idx] === CELL_TYPE.SOFT_BRICK) {
        stageRuntime.grid[idx] = CELL_TYPE.EMPTY;
        if (stageRuntime.brickBlastBlockUntil) {
          stageRuntime.brickBlastBlockUntil[idx] = simNow + BRICK_BLAST_BLOCK_SEC;
        }
        stageRuntime.softBrickCount = Math.max(0, stageRuntime.softBrickCount - 1);
        destroySoftBrickVisual(c, r);
        spawnParticles(wx, 0.42, wz, 0xf97316, 6, 4.2);
        sound.playBrickBreak(`${brickSoundPrefix}_${c}_${r}`);

        // 隠しアイテムが埋まっていれば露出（同連鎖誘爆から守る保護タイマー付与）
        for (let k = 0; k < entities.items.length; k++) {
          const it = entities.items[k];
          if (it && !it.revealed && !it.collected && !it.destroyed && it.col === c && it.row === r) {
            it.revealed = true;
            it.revealProtectUntil = simNow + REVEAL_PROTECT_SEC;
            revealItemVisual(it);
            if (!isMulti) {
              spawnParticles(wx, 0.45, wz, 0xfef08a, 10, 4.4);
            }
          }
        }

        if (onBrickBroken) {
          onBrickBroken(c, r, wx, wz, blastSeq, chainId, simNow);
        }
      }
      continue;
    }

    // 2) 非レンガマス：O(1) プールから3種形状・向き設定付きで実体爆風エンティティを生成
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
      ownerSlot,
      alive: true,
      mesh: blastMesh
    });

    if (onBlastCell) {
      onBlastCell(c, r, wx, wz, cellInfo, blastSeq, chainId, simNow);
    }
  }

  return { blastSeq, chainId, rayCount: ray.count };
}

/* ============================================================================
 * 5. 初代ボンバーマン忠実 3D ギザギザ十字爆風アニメ ＆ ミス余韻中ビジュアル専念更新
 * ========================================================================== */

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
export function animateBlastMesh(bl, simTimeSec) {
  const mesh = bl && bl.mesh;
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
 * （main.js の phase === 'miss' / 'gameover' 描画分岐から entity.js 互換再エクスポート経由で呼び出し）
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