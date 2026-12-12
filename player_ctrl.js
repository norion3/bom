/**
 * player_ctrl.js
 * @version v2.5 (Delegation to secret_bonus.js & CPU Bot Extraction Preparation for multi_match.js - Refactor Phase RF10)
 * @changes
 *   - ソロ通常面限定シークレットボーナス関連ロジック（trySpawnStageSecret / updatePlayerSecretConditions / checkSecretBonusPickup）を Phase RF9 で一元集約した ./secret_bonus.js?v=1（updatePlayerSecretProgress）へ委譲
 *   - Phase RF11（multi_match.js）へ分離するマルチ専用空き枠CPUボット制御（_cpuDirCandidates / _cpuCheckOpts / isCellInDangerZone / updateMultiCpuBots）および不要となった import 参照を除去してスリム化
 *   - multi_match.js の空き枠CPUボットから共用する内部ヘルパー2関数（placeBombForActor / checkActorItemPickups）を export 化
 *   - 上記構造リファクタリング以外のローカル自機移動・実速度向き追従（カニ歩き解消）・縦横2音足音・爆弾設置/リモコンFIFO・350ms予測同期・アイテム8種・対人自己判定被弾/0.46sゲームオーバー遅延・敗者アイテムドロップ・扉クリア/ボーナス面/50面ED遷移は v2.4 のまま 100% 維持
 *
 * @history
 *   - v2.4 (Phase G6): updatePlayer() 内の移動中（actualSpeed > 0.35）の向き更新を実移動方向 Math.atan2(lp.vx, lp.vz) へ追従させ、斜め先行入力による壁沿い滑走時のカニ歩きを完全解消
 *   - v2.3 (Phase F7): 移動方向連動の縦横2音足音 sound.playStep(isVertical)・ゲームオーバー開始遅延 0.26 → 0.46 調整・ソロ通常面限定シークレットボーナス出現ヘルパー trySpawnStageSecret() ＆行動条件追跡（B MARK / GODDESS / FIZZ CAN）＆取得処理を統合
 *   - v2.2 (Phase C7): マルチプレイでホスト自機（hurtPlayer）またはホスト管理CPU（hurtPlayerSlot）が撃破された際、world.js の dropDefeatedPlayerItems() で永続強化アイテム（最大3個）を盤面ドロップするよう統合
 *   - v2.1 (Phase 29): Stage B マルチプレイのスロット不変制御（getLocalPlayer）・ホスト管理CPUボット（updateMultiCpuBots）・350ms予測爆弾/リモコン同期・対人自己判定主義被弾申告（hurtPlayer / hurtPlayerSlot）を実装
 *   - v2.0 (Phase 11): 縦型スクロールボンバーマン専用の X-Z グリッド移動（0.40u 自動コーナースライド・0.83u 爆弾脱出）、爆弾設置/リモコンFIFO、初代8アイテム、GOD MODE、扉クリア・ボーナス面・50面ED・ゲームオーバー遷移を実装
 *
 * Tier 3 業務モジュール：ローカルプレイヤー移動・爆弾設置/リモコン起爆・アイテム取得・被弾/勝敗確定遷移
 */

import {
  MAX_PLAYERS,
  PLAYER_RADIUS,
  PLAYER_BASE_SPEED,
  PLAYER_SPEED_UP_VALUE,
  PERFECT_MAN_DURATION_SEC,
  BOMB_INPUT_BUFFER_SEC,
  BOMB_PLACE_COOLDOWN_SEC,
  BOMB_FUSE_SEC,
  BOMB_EXIT_THRESHOLD,
  FIRE_MIN,
  FIRE_MAX,
  BOMB_MIN,
  BOMB_MAX,
  CELL_TYPE,
  ITEM_TYPES,
  ITEM_META,
  TOTAL_STAGES,
  SCORE_VALUES,
  AFTERGLOW_MISS_MS,
  AFTERGLOW_GAMEOVER_MS,
  AFTERGLOW_CLEAR_MS,
  AFTERGLOW_BONUS_END_MS,
  AFTERGLOW_ENDING_MS,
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
  player,
  stageRuntime,
  inputState,
  entities,
  workBuffers,
  isDebugGodModeActive,
  reportFinalScoreOnce,
  resetInputFields,
  addScore,
  enqueueFloatText,
  resetPlayerTemporaryPowers,
  grantStageClearExtraLife
} from './world_state.js?v=1';

import { sound } from './audio.js?v=1';
import {
  world3D,
  acquireBombMesh,
  dropDefeatedPlayerItems,
  removeEntityMesh,
  spawnParticles
} from './world.js?v=1';

import {
  moveGridActor,
  updateBombPassThroughMasks,
  findBombAtCell,
  expLerpAngle
} from './physics.js?v=1';

import {
  triggerBombPlaceMotion,
  triggerItemPickupReaction,
  updatePlayerLocomotionPresentation,
  initStageClearPresentation,
  initBonusClearPresentation,
  initEndingPresentation,
  initMissPresentation
} from './presentation.js?v=1';

import {
  updatePlayerSecretProgress
} from './secret_bonus.js?v=1';

import { NetworkManager } from './network.js?v=1';
import { NetBroadcaster } from './net_broadcaster.js?v=1';
import {
  allocateBombReqId,
  registerPredictedBomb
} from './net_handlers.js?v=1';

/* ============================================================================
 * 1. Tier 4 連携コールバック登録 ＆ ローカル自機スロット解決（スロット不変原則）
 * ========================================================================== */

const callbacks = {
  onForceReleaseInput: null,
  onRemoteDetonate: null,
  onCheckMultiMatchEnd: null
};

/** 歩行足音の発火周期タイマー（0.18 秒間隔） */
const STEP_SOUND_INTERVAL_SEC = 0.18;
let stepSoundTimer = 0;

/** 移動オプション用事前確保ワークオブジェクト（ゼロアロケーション） */
const _moveOpts = {
  slot: 0,
  radius: PLAYER_RADIUS,
  wallPass: false,
  bombPass: false,
  cornerAssist: true
};

/** ステージ開始・即リトライ・デバッグワープ検知用ガード（gameState.sessionId 一本化） */
let lastPlayerSessionId = -1;

/**
 * 現在のローカル自機オブジェクトを取得（ソロ時は players[0]、マルチ時はスロット不変 players[mySlot]）
 * @returns {typeof player}
 */
export function getLocalPlayer() {
  if (gameState.mode === 'multi' && NetworkManager.isMultiplayerActive) {
    const slot = clamp(Math.floor(safeFinite(NetworkManager.mySlot, 0)), 0, MAX_PLAYERS - 1);
    return players[slot] || player;
  }
  return player;
}

/**
 * Tier 4（main.js）から入力解放・リモコン即起爆・マルチ決着判定用コールバックを登録
 * @param {object} nextCallbacks
 */
export function registerPlayerCallbacks(nextCallbacks = {}) {
  callbacks.onForceReleaseInput =
    typeof nextCallbacks.onForceReleaseInput === 'function' ? nextCallbacks.onForceReleaseInput : null;
  callbacks.onRemoteDetonate =
    typeof nextCallbacks.onRemoteDetonate === 'function' ? nextCallbacks.onRemoteDetonate : null;
  callbacks.onCheckMultiMatchEnd =
    typeof nextCallbacks.onCheckMultiMatchEnd === 'function' ? nextCallbacks.onCheckMultiMatchEnd : null;
}

/**
 * 入力を安全に全解放（Tier 4 の input.js 登録済み関数＋共有フィールド両方リセット）
 */
function releaseAllInputsSafe() {
  resetInputFields();
  if (callbacks.onForceReleaseInput) {
    callbacks.onForceReleaseInput();
  }
}

/* ============================================================================
 * 2. 爆弾設置（Aボタン / CPU共通）＆ リモコン FIFO 起爆（Bボタン）
 * ========================================================================== */

/**
 * 指定スロットが現在盤面上に設置している生存爆弾数を数える
 * @param {number} ownerSlot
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
 * 指定アクター（ローカル自機またはホスト管理CPUボット）の現在セルへ爆弾を1個設置する共通処理
 * @param {typeof player} actor
 * @param {boolean} isLocalActor
 * @returns {boolean}
 */
export function placeBombForActor(actor, isLocalActor) {
  if (gameState.phase !== 'playing' || !actor || !actor.alive || actor.isDead) return false;
  if (actor.bombCooldown > 0) return false;

  const activeCount = countActiveBombsForSlot(actor.slot);
  if (activeCount >= actor.maxBombs) return false;

  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || (gameState.mode === 'multi' ? 19 : 35);
  const col = worldToGridCol(actor.x, cols);
  const row = worldToGridRow(actor.z, rows);

  // 壁・レンガの中（壁通過で進入中含む）には設置不可（初代忠実）
  const cell = stageRuntime.grid[gridIndex(col, row, cols)];
  if (cell !== CELL_TYPE.EMPTY) return false;

  // 同一セルにすでに爆弾がある場合は設置不可
  if (findBombAtCell(col, row)) return false;

  const bx = gridToWorldX(col, cols);
  const bz = gridToWorldZ(row, rows);
  const mesh = acquireBombMesh(bx, bz);
  if (!mesh) return false;

  // 設置瞬間にその爆弾へ重なっている全アクティブプレイヤーへ一時すり抜け許可を付与
  let passMask = 1 << actor.slot;
  for (let s = 0; s < players.length; s++) {
    const p = players[s];
    if (!p || !p.active || !p.alive || p.isDead) continue;
    if (Math.abs(p.x - bx) < BOMB_EXIT_THRESHOLD && Math.abs(p.z - bz) < BOMB_EXIT_THRESHOLD) {
      passMask |= (1 << p.slot);
    }
  }

  const isMulti = gameState.mode === 'multi' && NetworkManager.isMultiplayerActive;
  const isGuestPredict = isMulti && !NetworkManager.isHost && isLocalActor;

  const bomb = {
    id: isGuestPredict ? 0 : (stageRuntime.nextBombId++),
    ownerSlot: actor.slot,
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
    isPredicted: isGuestPredict,
    alive: true,
    mesh
  };

  entities.bombs.push(bomb);
  actor.bombCooldown = BOMB_PLACE_COOLDOWN_SEC;
  actor.placeAnimTimer = 0.20;
  gameState.hudDirty = true;

  sound.playBombPlace();
  if (isLocalActor) {
    if (actor.slot === 0) {
      triggerBombPlaceMotion();
    } else {
      const anim = world3D.playerAnims[actor.slot];
      if (anim) {
        anim.play(anim.hasClip('Punch') ? 'Punch' : 'Yes', {
          loop: 2200, // THREE.LoopOnce
          timeScale: 2.1,
          fade: 0.05,
          force: true
        });
      }
    }
  }

  // Stage B マルチ通信同期（ゲスト: 350ms予測登録＋BOMB_REQ / ホスト: 即時確定BOMB_ACK）
  if (isMulti) {
    if (isGuestPredict) {
      const reqId = allocateBombReqId();
      registerPredictedBomb(reqId, bomb);
      NetworkManager.sendBombReq(reqId, col, row);
    } else if (NetworkManager.isHost) {
      NetworkManager.sendBombAck(0, true, bomb);
    }
  }

  return true;
}

/**
 * ローカル自機の現在セルへ爆弾を1個設置する（先行入力・クールダウン・上限・レンガ内ガード付）
 * @returns {boolean} 設置に成功した場合 true
 */
export function tryPlacePlayerBomb() {
  const lp = getLocalPlayer();
  return placeBombForActor(lp, true);
}

/**
 * リモコン所持時：Bボタンで最も古く置かれた自機爆弾（最小 bomb.id）を FIFO 順で起爆
 * マルチ・ゲスト時はホストへ REMOTE_REQ を送信し、ホスト権威の DETONATE で同期起爆する
 * @returns {boolean} 起爆対象があった場合 true
 */
export function tryRemoteDetonateOldestBomb() {
  const lp = getLocalPlayer();
  if (gameState.phase !== 'playing' || !lp.alive || lp.isDead) return false;
  if (!lp.hasRemote) return false;

  const isMulti = gameState.mode === 'multi' && NetworkManager.isMultiplayerActive;

  let oldestBomb = null;
  let minId = Infinity;
  const bombs = entities.bombs;

  for (let i = 0; i < bombs.length; i++) {
    const b = bombs[i];
    if (!b || !b.alive || b.ownerSlot !== lp.slot) continue;
    if (b.remoteDetonated || b.isPredicted) continue;
    if (b.id < minId) {
      minId = b.id;
      oldestBomb = b;
    }
  }

  if (!oldestBomb) return false;

  sound.playRemoteClick();

  if (isMulti && !NetworkManager.isHost) {
    // ゲスト端末：ホスト権威へリモコン FIFO 起爆要求を即時送信
    NetworkManager.sendRemoteReq();
    return true;
  }

  oldestBomb.remoteDetonated = true;
  oldestBomb.fuseTimer = 0;

  if (callbacks.onRemoteDetonate) {
    callbacks.onRemoteDetonate(oldestBomb);
  }
  return true;
}

/* ============================================================================
 * 3. 初代ボンバーマン忠実：パワーアップアイテム8種取得チェック（自機＆CPU共通）
 * ========================================================================== */

/**
 * 指定アクター（ローカル自機またはホスト管理CPU）の露出済みアイテム取得をチェック・適用する
 * @param {typeof player} actor
 * @param {boolean} isLocalActor
 */
export function checkActorItemPickups(actor, isLocalActor) {
  if (gameState.phase !== 'playing' || !actor || !actor.alive || actor.isDead) return;
  const items = entities.items;
  if (items.length === 0) return;

  const px = actor.x;
  const pz = actor.z;
  const pickupRadiusSq = 0.56 * 0.56;
  const isMulti = gameState.mode === 'multi' && NetworkManager.isMultiplayerActive;

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it || !it.revealed || it.collected || it.destroyed) continue;

    const dx = px - it.x;
    const dz = pz - it.z;
    if ((dx * dx + dz * dz) > pickupRadiusSq) continue;

    it.collected = true;
    if (it.mesh) {
      removeEntityMesh(it.mesh);
      it.mesh = null;
    }

    const meta = ITEM_META[it.type] || ITEM_META[ITEM_TYPES.FIRE];

    switch (it.type) {
      case ITEM_TYPES.FIRE:
        actor.fireRange = clamp(actor.fireRange + 1, FIRE_MIN, FIRE_MAX);
        break;
      case ITEM_TYPES.BOMB:
        actor.maxBombs = clamp(actor.maxBombs + 1, BOMB_MIN, BOMB_MAX);
        break;
      case ITEM_TYPES.SPEED:
        actor.hasSpeedUp = true;
        break;
      case ITEM_TYPES.REMOTE:
        actor.hasRemote = true;
        break;
      case ITEM_TYPES.WALLPASS:
        actor.hasWallPass = true;
        break;
      case ITEM_TYPES.BOMBPASS:
        actor.hasBombPass = true;
        break;
      case ITEM_TYPES.FIREMAN:
        actor.hasFireMan = true;
        break;
      case ITEM_TYPES.PERFECT:
        actor.perfectTimer = PERFECT_MAN_DURATION_SEC;
        break;
      default:
        break;
    }

    const isSpecial = !meta.persistent;
    spawnParticles(it.x, 0.45, it.z, meta.iconHex, 14, 4.8);
    spawnParticles(it.x, 0.45, it.z, meta.accentHex, 8, 4.2);

    if (isLocalActor) {
      sound.playItemPickup(isSpecial);
      if (actor.slot === 0) {
        triggerItemPickupReaction(isSpecial);
      }
      addScore(
        meta.score || SCORE_VALUES.ITEM_PICKUP,
        it.x,
        1.05,
        it.z,
        `${meta.shortLabel} +${meta.score || SCORE_VALUES.ITEM_PICKUP}`,
        isSpecial ? 'sky' : 'yellow',
        actor.slot
      );
    } else {
      addScore(
        meta.score || SCORE_VALUES.ITEM_PICKUP,
        undefined,
        undefined,
        undefined,
        undefined,
        'sky',
        actor.slot
      );
    }

    // Stage B マルチ：アイテム取得イベントを全端末へ同期送信
    if (isMulti) {
      if (isLocalActor) {
        NetworkManager.sendItemPick(it.id, it.col, it.row);
        NetworkManager.forceImmediateSync();
      } else if (NetworkManager.isHost) {
        NetBroadcaster.sendItemPick(it.id, actor.slot, it.col, it.row);
      }
    }

    gameState.hudDirty = true;
  }
}

/* ============================================================================
 * 4. 被弾・ミス・ゲームオーバー確定（ソロ無傷維持 ＆ マルチ対人自己判定主義）
 * ========================================================================== */

/**
 * ローカルプレイヤーの被弾処理（爆風／敵接触共通）
 * - ソロ時：v2.0 完全互換（5重無敵判定・一時5種消失・残機消費・ミス/ゲームオーバー遷移・GRAVITY公式スコア確定瞬間1回送信）
 * - マルチ時：対人自己判定主義に基づき自機脱落確定＋ホスト権威アイテムドロップ＋NetworkManager.sendPlayerHit() 申告（観戦継続）
 *
 * @param {'blast'|'enemy'} [reason='enemy']
 * @param {number} [killerSlot=-1] マルチ時の攻撃者スロット（-1: 敵・自爆・環境）
 * @returns {boolean} 実際に被弾・脱落が成立した場合 true
 */
export function hurtPlayer(reason = 'enemy', killerSlot = -1) {
  const lp = getLocalPlayer();
  if (gameState.phase !== 'playing' || !lp || !lp.alive || lp.isDead) return false;

  // 1) デバッグ無敵モード（GOD MODE：ソロ検証専用）
  if (gameState.mode === 'solo' && isDebugGodModeActive()) return false;
  // 2) ボーナス面30秒完全無敵
  if (gameState.isBonusStage) return false;
  // 3) パーフェクトマン30秒完全無敵
  if (lp.perfectTimer > 0) return false;
  // 4) スポーン直後の安全無敵
  if (lp.invulnTimer > 0) return false;
  // 5) ファイヤーマン所持中は爆風ダメージのみ完全無効（敵接触はミス）
  if (reason === 'blast' && lp.hasFireMan) return false;

  stageRuntime.tookDamageInStage = true;
  lp.alive = false;
  lp.isDead = true;
  lp._hasBeenKilled = true;
  lp.vx = 0;
  lp.vz = 0;
  lp.bombBufferTimer = 0;
  lp.remoteBufferTimer = 0;
  stepSoundTimer = 0;

  // --------------------------------------------------------------------------
  // A) Stage B マルチプレイモード：対人自己判定主義による被弾申告 ＆ 観戦継続
  // --------------------------------------------------------------------------
  if (gameState.mode === 'multi') {
    const safeKiller = Number.isFinite(killerSlot) && killerSlot !== lp.slot
      ? clamp(Math.floor(killerSlot), -1, MAX_PLAYERS - 1)
      : -1;

    gameState.shakeTimer = 0.28;
    gameState.hudDirty = true;
    releaseAllInputsSafe();
    sound.playMiss();

    const pg = world3D.playerGroups[lp.slot];
    if (pg) pg.visible = false;
    const aura = world3D.playerAuras[lp.slot];
    if (aura) aura.visible = false;

    spawnParticles(lp.x, 0.55, lp.z, 0xf43f5e, 18, 5.4);
    spawnParticles(lp.x, 0.55, lp.z, 0xfbbf24, 12, 4.8);
    enqueueFloatText(lp.x, 1.30, lp.z, 'KO!', 'rose');

    // ホスト自機撃破時：所持中の永続強化アイテム（最大3個）を周囲空きマスへドロップ
    if (NetworkManager.isHost) {
      dropDefeatedPlayerItems(lp.slot);
    }

    if (NetworkManager.isMultiplayerActive) {
      NetworkManager.sendPlayerHit(safeKiller, reason);
      NetworkManager.forceImmediateSync();
    }

    if (NetworkManager.isHost && callbacks.onCheckMultiMatchEnd) {
      callbacks.onCheckMultiMatchEnd();
    }
    return true;
  }

  // --------------------------------------------------------------------------
  // B) Stage A ソロプレイモード（v2.0 完全無傷維持＋破裂ミス音 0.42s 非干渉遅延）
  // --------------------------------------------------------------------------
  // 初代忠実：永続3種（火力・爆弾数・スピード）維持、一時5種のみリセット
  resetPlayerTemporaryPowers(lp);

  gameState.lives = Math.max(0, gameState.lives - 1);
  gameState.shakeTimer = 0.28;
  gameState.hudDirty = true;

  releaseAllInputsSafe();

  if (gameState.lives <= 0) {
    // ゲームオーバー確定：余韻演出を待たず確定瞬間にスナップショットスコアを1回だけ即時送信
    gameState.phase = 'gameover';
    gameState.isWaitingStart = false;
    gameState.isResultSettled = false;
    gameState.resultSettleTimer = 0;
    reportFinalScoreOnce();

    sound.playMiss();
    sound.playGameOver(0.46);
    initMissPresentation(true);
    gameState.afterglowTimer = AFTERGLOW_GAMEOVER_MS * 0.001;
  } else {
    // 残機あり：ミス余韻後に同ステージを再挑戦（盤面再配置・一時5種なし）
    gameState.phase = 'miss';
    gameState.isWaitingStart = false;

    sound.playMiss();
    initMissPresentation(false);
    gameState.afterglowTimer = AFTERGLOW_MISS_MS * 0.001;
  }

  return true;
}

/**
 * 指定スロット（ローカル自機またはホスト管理の空き枠CPUボット）への被弾判定・脱落処理
 * - ローカル自機スロットなら hurtPlayer() へ委譲
 * - マルチ・ホスト管理下の CPU ボットならホスト権威で脱落確定・永続アイテムドロップし全ゲストへ PLAYER_HIT 通知
 * - 他人間プレイヤーの被弾は対人自己判定主義に従い、相手端末からの申告（onPlayerHit）に委ねる
 *
 * @param {number} slot 0..3
 * @param {'blast'|'enemy'} [reason='blast']
 * @param {number} [killerSlot=-1]
 * @returns {boolean}
 */
export function hurtPlayerSlot(slot, reason = 'blast', killerSlot = -1) {
  const safeSlot = clamp(Math.floor(safeFinite(slot, 0)), 0, MAX_PLAYERS - 1);
  const lp = getLocalPlayer();
  if (lp && safeSlot === lp.slot) {
    return hurtPlayer(reason, killerSlot);
  }

  if (gameState.mode !== 'multi' || !NetworkManager.isHost) return false;
  if (gameState.phase !== 'playing') return false;

  const cpu = players[safeSlot];
  if (!cpu || !cpu.active || !cpu.isAI || !cpu.alive || cpu.isDead) return false;

  if (cpu.perfectTimer > 0 || cpu.invulnTimer > 0) return false;
  if (reason === 'blast' && cpu.hasFireMan) return false;

  cpu.alive = false;
  cpu.isDead = true;
  cpu._hasBeenKilled = true;
  cpu.vx = 0;
  cpu.vz = 0;

  const pg = world3D.playerGroups[safeSlot];
  if (pg) pg.visible = false;
  const aura = world3D.playerAuras[safeSlot];
  if (aura) aura.visible = false;

  spawnParticles(cpu.x, 0.55, cpu.z, 0xf43f5e, 16, 5.2);

  // ホスト管理CPU撃破時：所持中の永続強化アイテム（最大3個）を周囲空きマスへドロップ
  dropDefeatedPlayerItems(safeSlot);

  const safeKiller = Number.isFinite(killerSlot) && killerSlot !== safeSlot
    ? clamp(Math.floor(killerSlot), -1, MAX_PLAYERS - 1)
    : -1;

  if (safeKiller >= 0 && players[safeKiller]) {
    players[safeKiller].kills = (players[safeKiller].kills || 0) + 1;
    addScore(500, cpu.x, 1.15, cpu.z, 'KO +500', 'yellow', safeKiller);
  }

  if (NetworkManager.isMultiplayerActive) {
    NetBroadcaster.sendPlayerHit(safeSlot, safeKiller, reason);
  }

  gameState.hudDirty = true;

  if (callbacks.onCheckMultiMatchEnd) {
    callbacks.onCheckMultiMatchEnd();
  }
  return true;
}

/* ============================================================================
 * 5. 出口の扉クリア ＆ 50面エンディング ＆ ボーナス面30秒完走遷移（ソロ専用）
 * ========================================================================== */

/**
 * ソロ通常面クリア確定処理（残機+1・タイム/無傷ボーナス・50面ならエンディングへ）
 */
export function triggerStageClear() {
  if (gameState.phase !== 'playing' || gameState.mode !== 'solo') return;

  const isFinalStage50 = gameState.stageNum >= TOTAL_STAGES;
  gameState.phase = isFinalStage50 ? 'ending' : 'stage_clear';
  gameState.isWaitingStart = false;
  gameState.hudDirty = true;

  player.vx = 0;
  player.vz = 0;
  player.bombBufferTimer = 0;
  player.remoteBufferTimer = 0;
  stepSoundTimer = 0;
  releaseAllInputsSafe();

  // 初代公式ルール：ステージクリアごとに残機 +1
  grantStageClearExtraLife();

  // クリア基礎点 ＋ 残タイムボーナス
  const remainSec = Math.max(0, Math.floor(safeFinite(gameState.timeRemainingSec, 0)));
  const timeBonus = remainSec * SCORE_VALUES.TIME_BONUS_PER_SEC;
  const clearPts = SCORE_VALUES.STAGE_CLEAR_BASE + timeBonus;
  addScore(clearPts, player.x, 1.10, player.z, `CLEAR +${clearPts}`, 'emerald', player.slot);

  if (!stageRuntime.tookDamageInStage) {
    addScore(
      SCORE_VALUES.NO_DAMAGE_BONUS,
      player.x,
      1.60,
      player.z,
      `NO DAMAGE +${SCORE_VALUES.NO_DAMAGE_BONUS}`,
      'yellow',
      player.slot
    );
  }

  if (isFinalStage50) {
    addScore(
      SCORE_VALUES.LOOP_CLEAR_BONUS,
      player.x,
      2.05,
      player.z,
      `ALL CLEAR +${SCORE_VALUES.LOOP_CLEAR_BONUS}`,
      'yellow',
      player.slot
    );
    sound.playClear(true);
    initEndingPresentation();
    gameState.afterglowTimer = AFTERGLOW_ENDING_MS * 0.001;
  } else {
    sound.playClear(false);
    initStageClearPresentation();
    gameState.afterglowTimer = AFTERGLOW_CLEAR_MS * 0.001;
  }
}

/**
 * ボーナス面（30秒無敵）タイムアップ完了遷移
 */
export function triggerBonusStageClear() {
  if (gameState.phase !== 'playing' || !gameState.isBonusStage || gameState.mode !== 'solo') return;

  gameState.phase = 'bonus_clear';
  gameState.isWaitingStart = false;
  gameState.hudDirty = true;

  player.vx = 0;
  player.vz = 0;
  player.bombBufferTimer = 0;
  player.remoteBufferTimer = 0;
  stepSoundTimer = 0;
  releaseAllInputsSafe();

  sound.playClear(false);
  initBonusClearPresentation();
  gameState.afterglowTimer = AFTERGLOW_BONUS_END_MS * 0.001;
}

/**
 * 開錠済み出口扉への到達判定
 */
function checkExitDoorGoal() {
  if (gameState.phase !== 'playing' || gameState.isBonusStage || gameState.mode !== 'solo') return;
  const door = stageRuntime.door;
  if (!door.exists || !door.revealed || !door.open) return;

  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || 35;
  const dx = player.x - gridToWorldX(door.col, cols);
  const dz = player.z - gridToWorldZ(door.row, rows);
  if ((dx * dx + dz * dz) <= (0.42 * 0.42)) {
    triggerStageClear();
  }
}

/* ============================================================================
 * 6. ローカルプレイヤー固定物理ステップ更新（updatePlayer）
 * ========================================================================== */

/**
 * ローカル自機の移動・爆弾設置/リモコン起爆・アイテム/シークレット取得・扉クリアを固定サブステップで更新
 * ※マルチ・ホスト時の空き枠CPUボット駆動は multi_match.js（updateMultiCpuBots）へ分離し main.js から直後実行
 * @param {number} dt 秒（固定サブステップ幅）
 */
export function updatePlayer(dt) {
  if (gameState.phase !== 'playing') return;

  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  if (safeDt <= 0) return;

  // セッション切替時にローカルタイマーを自己修復リセット
  const curSessionId = Math.floor(safeFinite(gameState.sessionId, 0));
  if (curSessionId !== lastPlayerSessionId) {
    lastPlayerSessionId = curSessionId;
    stepSoundTimer = 0;
  }

  const lp = getLocalPlayer();
  const isLocalAlive = Boolean(lp && lp.active && lp.alive && !lp.isDead);
  if (!isLocalAlive) return;

  // 1) 各種プレイヤータイマー減算
  if (lp.invulnTimer > 0) lp.invulnTimer = Math.max(0, lp.invulnTimer - safeDt);
  if (lp.bombCooldown > 0) lp.bombCooldown = Math.max(0, lp.bombCooldown - safeDt);
  if (lp.bombBufferTimer > 0) lp.bombBufferTimer = Math.max(0, lp.bombBufferTimer - safeDt);
  if (lp.remoteBufferTimer > 0) lp.remoteBufferTimer = Math.max(0, lp.remoteBufferTimer - safeDt);
  if (lp.placeAnimTimer > 0) lp.placeAnimTimer = Math.max(0, lp.placeAnimTimer - safeDt);

  if (lp.perfectTimer > 0) {
    const prevInt = Math.ceil(lp.perfectTimer);
    lp.perfectTimer = Math.max(0, lp.perfectTimer - safeDt);
    if (Math.ceil(lp.perfectTimer) !== prevInt || lp.perfectTimer <= 0) {
      gameState.hudDirty = true;
    }
  }

  // 2) Aボタン（爆弾設置）・Bボタン（リモコン起爆）の先行入力取り込み
  if (inputState.bombPressed) {
    inputState.bombPressed = false;
    lp.bombBufferTimer = BOMB_INPUT_BUFFER_SEC;
  }
  if (inputState.remotePressed) {
    inputState.remotePressed = false;
    lp.remoteBufferTimer = BOMB_INPUT_BUFFER_SEC;
  }

  // 3) 仮想ジョグ入力（moveX: 右+1 / moveY: 上+1, 下-1）→ X-Z 平面入力（inputZ: 上-1, 下+1）へ変換
  const mx = clamp(safeFinite(inputState.moveX, 0), -1, 1);
  const my = clamp(safeFinite(inputState.moveY, 0), -1, 1);
  const inputZ = -my;

  const moveSpeed = lp.hasSpeedUp ? PLAYER_SPEED_UP_VALUE : PLAYER_BASE_SPEED;
  _moveOpts.slot = lp.slot;
  _moveOpts.radius = PLAYER_RADIUS;
  _moveOpts.wallPass = Boolean(lp.hasWallPass);
  _moveOpts.bombPass = Boolean(lp.hasBombPass);
  _moveOpts.cornerAssist = true;

  const prevX = lp.x;
  const prevZ = lp.z;
  const res = moveGridActor(lp, mx, inputZ, moveSpeed, safeDt, _moveOpts, workBuffers.moveOut);

  lp.x = res.x;
  lp.z = res.z;
  lp.vx = (lp.x - prevX) / safeDt;
  lp.vz = (lp.z - prevZ) / safeDt;

  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || (gameState.mode === 'multi' ? 19 : 35);
  lp.col = worldToGridCol(lp.x, cols);
  lp.row = worldToGridRow(lp.z, rows);

  // 爆弾設置直後の脱出判定更新（0.83u 離脱で再侵入ブロック有効化）
  updateBombPassThroughMasks(lp);

  // 4) 向き（移動中は実移動方向へ追従して壁沿い滑走時のカニ歩き完全解消・静止時のみ入力方向）・縦横2音足音・モーション＆モーフ同期
  const actualSpeed = Math.hypot(lp.vx, lp.vz);
  const inputMag = Math.hypot(mx, inputZ);
  if (actualSpeed > 0.35) {
    const targetAngle = Math.atan2(lp.vx, lp.vz);
    lp.rotY = expLerpAngle(lp.rotY, targetAngle, 18, safeDt);
    if (Math.abs(lp.vx) >= Math.abs(lp.vz)) {
      lp.facingDir = lp.vx > 0 ? 3 : 2;
    } else {
      lp.facingDir = lp.vz < 0 ? 0 : 1;
    }
  } else if (inputMag > 0.14) {
    const targetAngle = Math.atan2(mx, inputZ);
    lp.rotY = expLerpAngle(lp.rotY, targetAngle, 18, safeDt);
    if (Math.abs(mx) >= Math.abs(inputZ)) {
      lp.facingDir = mx > 0 ? 3 : 2;
    } else {
      lp.facingDir = inputZ < 0 ? 0 : 1;
    }
  }

  if (actualSpeed > 0.45) {
    stepSoundTimer -= safeDt;
    if (stepSoundTimer <= 0) {
      stepSoundTimer = lp.hasSpeedUp ? STEP_SOUND_INTERVAL_SEC * 0.82 : STEP_SOUND_INTERVAL_SEC;
      const isVertical = Math.abs(lp.vz) > Math.abs(lp.vx);
      sound.playStep(isVertical);
    }
  } else {
    stepSoundTimer = Math.min(stepSoundTimer, 0.04);
  }

  if (lp.slot === 0) {
    updatePlayerLocomotionPresentation(safeDt, actualSpeed);
  } else {
    const anim = world3D.playerAnims[lp.slot];
    if (anim && lp.placeAnimTimer <= 0) {
      if (actualSpeed > 0.25) {
        const useRun = Boolean(lp.hasSpeedUp || lp.perfectTimer > 0);
        anim.play(useRun && anim.hasClip('Running') ? 'Running' : 'Walking', {
          timeScale: clamp(actualSpeed / 2.4, 0.95, 1.6),
          fade: 0.08
        });
      } else {
        anim.play('Idle', { timeScale: 1.0, fade: 0.12 });
      }
    }
  }

  // 5) 3D プレイヤーメッシュ位置・無敵点滅同期（スロット不変）
  const pg = world3D.playerGroups[lp.slot] || world3D.playerGroup;
  if (pg) {
    pg.position.set(lp.x, 0, lp.z);
    pg.rotation.set(0, lp.rotY, 0);
    if (lp.invulnTimer > 0 && !gameState.isBonusStage && lp.perfectTimer <= 0) {
      pg.visible = Math.floor(lp.invulnTimer * 18) % 2 === 0;
    } else {
      pg.visible = true;
    }
  }

  // 6) 先行入力バッファによる爆弾設置＆リモコン起爆実行
  if (lp.bombBufferTimer > 0 && lp.bombCooldown <= 0) {
    if (tryPlacePlayerBomb()) {
      lp.bombBufferTimer = 0;
    }
  }
  if (lp.remoteBufferTimer > 0 && lp.hasRemote) {
    if (tryRemoteDetonateOldestBomb()) {
      lp.remoteBufferTimer = 0;
    }
  }

  // 7) パワーアップアイテム取得・シークレット条件追跡＆取得・（ソロ時のみ）開錠済み出口扉クリアチェック
  checkActorItemPickups(lp, true);
  if (gameState.phase !== 'playing') return;

  updatePlayerSecretProgress(lp, safeDt, actualSpeed);
  if (gameState.phase !== 'playing') return;

  checkExitDoorGoal();
}

/* ============================================================================
 * 7. 余韻（Afterglow）専用アニメーション再エクスポート（main.js 互換維持）
 * ========================================================================== */

export {
  updateClearPresentation,
  updateMissPresentation
} from './presentation.js?v=1';