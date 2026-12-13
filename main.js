/**
 * main.js
 * @version v2.6 (Natural-Speed Visual Blasts & Stage FX Continuation during Miss/GameOver Afterglow - Phase N9)
 * @changes
 *   - entity.js (v2.8) から当たり判定なしで残存爆風を自然等速（1.0x）で燃え尽きさせプール返却する updateBlastsVisualOnly をインポート
 *   - mainLoop() の phase === 'miss' および phase === 'gameover' 描画分岐で updateBlastsVisualOnly(visDt) と updateStageVisuals(visDt, gameState.simTimeSec + idleVisualSec) を継続駆動するよう接続し、被弾時の爆風凍結バグおよびレンガ崩壊・敵撃破演出の途中フリーズを物理根絶
 *   - 上記ミス／ゲームオーバー余韻中の爆風＆ステージ演出継続駆動およびヘッダー来歴以外のソロ全50面・ボーナス面・2周目ループ・マルチ180秒対戦・デザイン図鑑一時停止描画＆復帰復元・60fps描画アキュムレータ・WebGLコンテキストロスト非破壊復帰の全挙動は v2.5 のまま 100% 維持
 *
 * @history
 *   - v2.5 (Phase S9): mainLoop() のデバッグ一時停止ブロック内へデザイン図鑑展開中のみ 60fps アキュムレータ経由で renderGalleryFrame() を実行するフックおよび閉鎖時 renderScene() 即復元コールバックを追加
 *   - v2.4 (Refactor Phase RF13): multi_match.js から registerMultiMatchCallbacks / checkMultiMatchEnd / updateMultiCpuBots をインポートし、runPhysicsSubStep() で updatePlayer() 直後に updateMultiCpuBots() を実行するよう結線
 *   - v2.3 (Phase U8): 不要となった RadarHUD（./hud.js?v=1）および updateOffscreenIndicators（./dom_ui.js?v=1）の全呼び出し＆#btn-radar バインドを撤去し、ステージ開始バナーを見出し1行へ統一
 *   - v2.2 (Refactor Phase R5): デバッグコントローラーを debug_tools.js の完全絶対URL動的 import() へ分離し、ロビー・待機室UI参照を lobby_ui.js へ切り替えてスリム化
 *   - v2.1 (Phase 33): Stage B マルチプレイ統合結線（boot.js・NetworkManager・net_handlers.js・net_lobby_hooks.js・180秒マルチ対戦・リモート補間・1〜4位決着・ホスト再戦・Menu 4色＆チャット同期・window.UIController）を実装
 *   - v2.0 (Phase 19): 縦型スクロールボンバーマン進行（全50面・ボーナス面・2周目ループ・ミス/ゲームオーバー余韻）・4曲8bit BGM・30FPSミニレーダー・高空弾幕・ボトムシートメニュー・フル機能デバッグコントローラーを実装
 *
 * Tier 4 統合エントリモジュール：全モジュール結線・メインゲームループ・ソロ/マルチ進行管理
 */

import {
  ASSET_BASE_URL,
  MODULE_VERSION,
  MAX_PLAYERS,
  ROBOT_COLORS,
  PHYSICS_SUBSTEPS,
  RENDER_MIN_INTERVAL_MS,
  ENABLE_DEBUG_TOOLS,
  TOTAL_STAGES,
  PLAYER_INITIAL_LIVES,
  PERFECT_MAN_WARN_SEC,
  STAGE_READY_GRACE_SEC,
  clamp,
  safeFinite
} from './constants.js?v=1';

import {
  getBonusStageAfter
} from './stages.js?v=1';

import {
  gameState,
  players,
  player,
  stageRuntime,
  entities,
  prepareStageState,
  initNewRunState,
  resetPlayerAllPowers,
  applyDebugLoadout
} from './world_state.js?v=1';

import { sound } from './audio.js?v=1';

import {
  initWorld,
  loadRobotCharacters,
  buildStageWorld,
  rebuildStageAfterContextRestore,
  populateStageEntities,
  syncInitialCharacterTransforms,
  setPlayerRobotColor,
  updateStageVisuals,
  updateParticles,
  updateCharacterAnimations,
  updateShadowCameraFollow,
  renderScene
} from './world.js?v=1';

import {
  snapCameraToStage,
  updateCamera
} from './camera.js?v=1';

import {
  stepFixedPhysics,
  resetPhysicsAccumulator
} from './physics.js?v=1';

import {
  triggerStageStartPresentation,
  updateTitleIdlePresentation,
  updateClearPresentation,
  updateMissPresentation
} from './presentation.js?v=1';

import {
  registerPlayerCallbacks,
  getLocalPlayer,
  updatePlayer
} from './player_ctrl.js?v=1';

import {
  registerMultiMatchCallbacks,
  checkMultiMatchEnd,
  updateMultiCpuBots
} from './multi_match.js?v=1';

import {
  updateAllEntities,
  updateBlastsVisualOnly
} from './entity.js?v=1';

import { NetworkManager } from './network.js?v=1';
import {
  setupNetworkHandlers,
  updateRemoteInterpolation,
  resetNetHandlersState
} from './net_handlers.js?v=1';
import { refreshPublicRooms } from './net_lobby_hooks.js?v=1';
import {
  EntryShield,
  updateLobbyGreeting,
  runBootSequence
} from './boot.js?v=1';

import { injectStyles } from './style.js?v=1';
import { Danmaku } from './danmaku.js?v=1';
import { Menu } from './menu.js?v=1';

import {
  uiRefs,
  mountDOM,
  bindSafeTap,
  syncSoundButtonUI,
  triggerSoundHintPulse,
  updateHUD,
  showStartModal,
  showGameOverModal,
  showMultiResultModal,
  hideModal,
  showStageBanner,
  hideStageBanner,
  isDebugPanelOpen,
  flushFloatTextQueue,
  clearFloatTexts,
  updateLayout
} from './dom_ui.js?v=1';

import {
  lobbyRefs,
  mountLobbyUI,
  showLobbyOverlay,
  hideLobbyOverlay,
  showWaitingOverlay,
  hideWaitingOverlay,
  updateWaitingMembersUI,
  setWaitingHostControls
} from './lobby_ui.js?v=1';

import {
  initInput,
  refreshInputRects,
  resetInputState
} from './input.js?v=1';

/* ============================================================================
 * 1. ループ・起動制御ステート（rAF 単一保証 ＆ 60fps描画省電力 ＆ リザルト静止）
 * ========================================================================== */

let isAppBooted = false;
let isModelReady = false;
let animFrameId = null;
let lastFrameWallMs = 0;
let idleVisualSec = 0;
let isGameOverModalShown = false;
let isReturningToLobby = false;
let orientationTimerId = null;

/** 動的ロードされた debug_tools.js モジュール参照（ENABLE_DEBUG_TOOLS=false 時は常時 null） */
let debugToolsApi = null;

/** マルチプレイ 11x19 対戦の制限時間（秒） */
const MULTI_MATCH_TIME_SEC = 180;

/** 120Hz ProMotion 端末向け 60fps 上限描画アキュムレータ（12.0ms 閾値） */
let renderAccumMs = RENDER_MIN_INTERVAL_MS;

/** リザルト表示後に省電力静止へ移行するまでの安定待ち時間（秒） */
const RESULT_SETTLE_DELAY_SEC = 0.85;

/**
 * 現在時刻（ms）を安全に取得
 * @returns {number}
 */
function getNowMs() {
  return (typeof performance !== 'undefined' && typeof performance.now === 'function')
    ? performance.now()
    : Date.now();
}

/**
 * 展開中のデバッグパネルがあれば安全に閉じる（非同期ロード前・本番OFF時も無害）
 */
function closeDebugPanelIfOpen() {
  if (!ENABLE_DEBUG_TOOLS) return;
  if (isDebugPanelOpen() && debugToolsApi && typeof debugToolsApi.closeDebugTools === 'function') {
    debugToolsApi.closeDebugTools(false);
  }
}

/**
 * 現在のゲーム状態・デバッグ一時停止・コンテキスト状態に応じて4曲 8bit BGM を同期制御
 */
function syncCurrentBgm() {
  const isPlaying = gameState.phase === 'playing' && !gameState.isWaitingStart;
  const isPaused = ENABLE_DEBUG_TOOLS && isDebugPanelOpen();

  if (!isPlaying || isPaused || gameState.isContextLost) {
    sound.pauseBgm();
    return;
  }

  const lp = getLocalPlayer();
  let bgmMode = 'normal';
  let isWarn = false;

  if (gameState.mode === 'solo' && gameState.isBonusStage) {
    bgmMode = 'bonus';
    isWarn = gameState.timeRemainingSec <= 5;
  } else if (lp && lp.perfectTimer > 0) {
    bgmMode = 'invincible';
    isWarn = lp.perfectTimer <= PERFECT_MAN_WARN_SEC;
  } else if (gameState.pontanSpawned || gameState.timeRemainingSec <= 20) {
    bgmMode = 'hurry';
    isWarn = Boolean(gameState.pontanSpawned);
  }

  sound.syncBgm({
    active: true,
    mode: bgmMode,
    isWarn
  });
}

/* ============================================================================
 * 2. Layer 1 初期スピナーの 250ms フェードアウト除去（第1章 1.4 準拠）
 * ========================================================================== */

/**
 * Layer 1（gravity_loader.html / index.html）の初期ローディングオーバーレイを安全にフェードアウト除去
 */
function dismissLoaderSplash() {
  if (typeof document === 'undefined') return;
  const splash =
    document.getElementById('loader-screen') ||
    document.getElementById('gravity-loader-splash');
  if (!splash || splash.dataset.dismissed === 'true') return;

  splash.dataset.dismissed = 'true';
  splash.style.transition = 'opacity 0.25s ease';
  splash.style.opacity = '0';
  splash.style.pointerEvents = 'none';

  window.setTimeout(() => {
    if (splash && splash.parentNode) {
      splash.parentNode.removeChild(splash);
    }
  }, 260);
}

/* ============================================================================
 * 3. ステージ 3D 構築・ソロ全50面＆ボーナス面＆周回進行・マルチ180秒対戦進行
 * ========================================================================== */

/**
 * ステージバナー用の見出し1行を表示する（ソロ用・ヒント／ネタバレ文なし）
 */
function showCurrentStageBanner() {
  if (gameState.isBonusStage) {
    showStageBanner('BONUS STAGE');
    return;
  }

  const loopPrefix = gameState.loop > 1 ? `LOOP ${gameState.loop} · ` : '';
  const codeText = `${loopPrefix}STAGE ${String(gameState.stageNum).padStart(2, '0')}`;
  showStageBanner(codeText);
}

/**
 * 状態初期化済みの現在ステージに対して 3D 地形・エンティティ・キャラ・カメラを一括構築
 * @param {object} layout prepareStageState / initNewRunState の返却レイアウト
 * @param {boolean} [showBanner=true]
 */
function buildActiveStageScene(layout, showBanner = true) {
  resetPhysicsAccumulator();
  renderAccumMs = RENDER_MIN_INTERVAL_MS;
  resetInputState();
  clearFloatTexts();
  sound.resetRuntime();

  buildStageWorld();
  if (layout) {
    populateStageEntities(layout);
  }
  syncInitialCharacterTransforms();

  if (gameState.phase === 'playing' && gameState.mode === 'solo') {
    triggerStageStartPresentation(gameState.isBonusStage);
  }

  updateLayout();
  snapCameraToStage();
  updateShadowCameraFollow();
  updateHUD(true);

  if (showBanner && gameState.phase === 'playing') {
    if (gameState.mode === 'multi') {
      showStageBanner('MULTI BATTLE');
    } else {
      showCurrentStageBanner();
    }
  } else {
    hideStageBanner();
  }

  syncCurrentBgm();
}

/**
 * タイトル待機中の1面盤面からそのままシームレスにソロプレイ開始する
 */
function beginPlayFromTitle() {
  hideLobbyOverlay();
  hideWaitingOverlay();
  hideModal(false);
  gameState.mode = 'solo';
  gameState.phase = 'playing';
  gameState.isWaitingStart = false;
  gameState.hudDirty = true;
  stageRuntime.readyGraceTimer = STAGE_READY_GRACE_SEC;

  resetInputState();
  resetPhysicsAccumulator();
  renderAccumMs = RENDER_MIN_INTERVAL_MS;
  lastFrameWallMs = getNowMs();

  triggerStageStartPresentation(false);
  showCurrentStageBanner();
  updateHUD(true);
  syncCurrentBgm();
  triggerSoundHintPulse();

  if (animFrameId === null && !gameState.isContextLost) {
    startMainLoop();
  }
}

/**
 * 新規ソロラン（スコア0・残機3・ステージ1・初期装備）を開始またはタイトル待機背景を構築
 * @param {boolean} [startPlaying=true]
 */
function startNewGame(startPlaying = true) {
  Menu.forceClose();
  closeDebugPanelIfOpen();
  hideLobbyOverlay();
  hideWaitingOverlay();
  isGameOverModalShown = false;
  Danmaku.clear();

  const layout = initNewRunState(startPlaying);

  if (startPlaying) {
    hideModal(false);
  }

  buildActiveStageScene(layout, startPlaying);
  Menu.syncColorSelectionUI(player.colorIdx);
  Menu.updateParticipants();

  if (startPlaying) {
    lastFrameWallMs = getNowMs();
    triggerSoundHintPulse();
    if (animFrameId === null && !gameState.isContextLost) {
      startMainLoop();
    }
  }
}

/**
 * 指定ステージまたはボーナス面へシームレス遷移（ソロ専用：能力・スコア・残機は維持）
 * @param {number} nextStageNum 1..50
 * @param {boolean} isBonus
 * @param {number} nextLoop 1..N
 */
function advanceToStage(nextStageNum, isBonus, nextLoop) {
  Menu.forceClose();
  isGameOverModalShown = false;
  hideModal(true);

  const layout = prepareStageState({
    mode: 'solo',
    stageNum: nextStageNum,
    isBonus,
    loopNum: nextLoop,
    targetPhase: 'playing'
  });

  buildActiveStageScene(layout, true);
  lastFrameWallMs = getNowMs();
}

/**
 * Stage B：4人マルチプレイ試合（11x19・180秒サバイバル）を開始する
 * @param {{seed?: number, hostSlot?: number, isLateJoin?: boolean}} [info={}]
 */
function startMultiMatch(info = {}) {
  if (!isModelReady) return;

  Menu.forceClose();
  closeDebugPanelIfOpen();
  hideLobbyOverlay();
  hideWaitingOverlay();
  hideModal(true);
  isGameOverModalShown = false;
  resetNetHandlersState();
  Danmaku.clear();

  const matchSeed = Number.isFinite(info.seed)
    ? (Math.floor(info.seed) >>> 0)
    : (Math.floor(safeFinite(NetworkManager.currentSeed, 12345678)) >>> 0);

  // 全4スロットのスコア・撃破数・パワーアップを試合開始用にリセット
  for (let s = 0; s < MAX_PLAYERS; s++) {
    players[s].score = 0;
    players[s].kills = 0;
    resetPlayerAllPowers(players[s]);
  }
  gameState.score = 0;
  gameState.hasReportedScore = false;
  gameState.simTimeSec = 0;

  const layout = prepareStageState({
    mode: 'multi',
    stageNum: 1,
    isBonus: false,
    loopNum: 1,
    worldSeed: matchSeed,
    targetPhase: 'playing'
  });

  // マルチプレイ規定時間（180秒）を設定
  gameState.timeRemainingSec = MULTI_MATCH_TIME_SEC;

  // 4スロットの役割（人間／CPU）・名前・4色カラーを NetworkManager.slots から同期
  const mySlot = clamp(Math.floor(safeFinite(NetworkManager.mySlot, 0)), 0, MAX_PLAYERS - 1);
  for (let s = 0; s < MAX_PLAYERS; s++) {
    const p = players[s];
    const slotData = NetworkManager.slots[s] || null;
    const isLocal = (s === mySlot);
    const isAI = isLocal ? false : Boolean(!slotData || slotData.isAI);
    const colorIdx = clamp(
      Math.floor(safeFinite(slotData ? slotData.colorIdx : s, s)),
      0,
      ROBOT_COLORS.length - 1
    );

    p.slot = s;
    p.active = true;
    p.isLocal = isLocal;
    p.isAI = isAI;
    p.isHumanPlayer = !isAI;
    p.name = isLocal
      ? ((typeof window !== 'undefined' && window.GRAVITY_USER_NAME) || NetworkManager.myUser.name || 'あなた')
      : ((slotData && slotData.name) || `CPU ${s + 1}`);
    p.userId = isAI ? null : (slotData ? slotData.userId : (isLocal ? NetworkManager.myUser.user_id : null));
    p.portrait = isAI ? '' : (slotData ? (slotData.portrait || '') : '');
    p.colorIdx = colorIdx;
    p.lastPacketTime = 0;

    if (isAI) {
      p.aiDecisionTimer = 0.2 + s * 0.08;
      p.aiDirIdx = s % 4;
      p.aiBombCooldown = 1.4 + s * 0.25;
    }

    setPlayerRobotColor(s, colorIdx);
  }

  buildActiveStageScene(layout, true);

  const localP = players[mySlot];
  if (localP) {
    Menu.syncColorSelectionUI(localP.colorIdx);
  }
  Menu.updateParticipants(NetworkManager.slots);

  if (NetworkManager.isMultiplayerActive) {
    NetworkManager.forceImmediateSync();
    if (NetworkManager.isHost && info.isLateJoin) {
      NetworkManager.sendBoardSnapshot();
    }
  }

  lastFrameWallMs = getNowMs();
  triggerSoundHintPulse();
  if (animFrameId === null && !gameState.isContextLost) {
    startMainLoop();
  }
}

/**
 * Stage B：ホストによるマルチ再戦（新シード生成 → 3連バースト送出 → ローカル開始）
 */
function restartMultiMatchAsHost() {
  if (!NetworkManager.isMultiplayerActive || !NetworkManager.isHost) return;
  NetworkManager.currentSeed = (Math.floor(Math.random() * 89999999) + 10000000) >>> 0;
  NetworkManager.broadcastStartGame();
  startMultiMatch({
    seed: NetworkManager.currentSeed,
    hostSlot: NetworkManager.mySlot,
    isLateJoin: false
  });
}

/**
 * Stage B：マルチプレイ決着（1〜4位確定リザルト表示・公式スコア送信なし）
 * @param {Array<object>} ranks
 * @param {string} reason
 */
function handleMultiMatchEnd(ranks, reason) {
  if (gameState.phase === 'gameover') return;

  gameState.phase = 'gameover';
  gameState.isWaitingStart = false;
  gameState.isResultSettled = false;
  gameState.resultSettleTimer = 0;
  gameState.hudDirty = true;

  Menu.forceClose();
  resetInputState();
  sound.pauseBgm();

  const mySlot = clamp(Math.floor(safeFinite(NetworkManager.mySlot, 0)), 0, MAX_PLAYERS - 1);
  const top = Array.isArray(ranks) && ranks.length > 0 ? ranks[0] : null;
  if (top && top.slot === mySlot) {
    sound.playClear(false);
  } else {
    sound.playGameOver(0.15);
  }

  isGameOverModalShown = true;
  showMultiResultModal(ranks, reason, NetworkManager.isHost);
}

/**
 * ロビー画面を表示し、ゲーム進行を安全な待機状態へ戻す
 */
function enterLobbyScreen() {
  Menu.forceClose();
  closeDebugPanelIfOpen();
  hideModal(true);
  hideWaitingOverlay();
  hideStageBanner();
  resetInputState();
  sound.pauseBgm();

  gameState.mode = 'solo';
  gameState.phase = 'title';
  gameState.isWaitingStart = true;
  gameState.isResultSettled = false;
  gameState.hudDirty = true;

  updateLobbyGreeting(player.name);
  showLobbyOverlay();
  updateHUD(true);

  if (animFrameId === null && !gameState.isContextLost) {
    startMainLoop();
  }
}

/**
 * マッチング待機室画面へ移行（進行停止・4スロット同期）
 * @param {string|number} [roomId='']
 */
function enterWaitingRoomScreen(roomId = '') {
  Menu.forceClose();
  closeDebugPanelIfOpen();
  hideModal(true);
  hideLobbyOverlay();
  hideStageBanner();
  resetInputState();
  sound.pauseBgm();

  gameState.mode = 'multi';
  gameState.phase = 'waiting';
  gameState.isWaitingStart = true;
  gameState.isResultSettled = false;
  gameState.hudDirty = true;

  showWaitingOverlay(roomId);
  updateHUD(true);

  if (animFrameId === null && !gameState.isContextLost) {
    startMainLoop();
  }
}

/**
 * リザルト等から安全にルームを退出してロビーへ復帰する
 */
async function returnToLobby() {
  if (isReturningToLobby) return;
  isReturningToLobby = true;

  try {
    Menu.forceClose();
    closeDebugPanelIfOpen();
    hideModal(true);
    resetInputState();
    sound.pauseBgm();

    if (NetworkManager.isMultiplayerActive) {
      EntryShield.show('LEAVING...', 'ロビーへ戻っています...');
      await NetworkManager.exitRoom();
      EntryShield.hide();
    }

    resetNetHandlersState();
    Danmaku.clear();

    const layout = initNewRunState(false);
    buildActiveStageScene(layout, false);
    enterLobbyScreen();
    if (NetworkManager.isSDKAvailable) {
      refreshPublicRooms(true).catch(() => {});
    }
  } catch (err) {
    console.warn('[Main] returnToLobby error:', err);
    EntryShield.hide();
    enterLobbyScreen();
  } finally {
    isReturningToLobby = false;
  }
}

/**
 * ミス余韻完了後：残機が残っているため同一ステージを盤面再配置で再挑戦
 */
function handleMissAfterglow() {
  if (gameState.phase !== 'miss') return;
  advanceToStage(gameState.stageNum, false, gameState.loop);
}

/**
 * 通常ステージクリア余韻完了後：対象面なら30秒ボーナス面へ、そうでなければ次ステージへ遷移
 */
function handleStageClearAfterglow() {
  if (gameState.phase !== 'stage_clear') return;

  const bonusDef = getBonusStageAfter(gameState.stageNum);
  if (bonusDef) {
    advanceToStage(bonusDef.afterStage, true, gameState.loop);
    return;
  }

  const nextStage = gameState.stageNum + 1;
  if (nextStage <= TOTAL_STAGES) {
    advanceToStage(nextStage, false, gameState.loop);
  } else {
    advanceToStage(1, false, gameState.loop + 1);
  }
}

/**
 * ボーナス面（30秒無敵）完走余韻完了後：次の通常ステージへ遷移
 */
function handleBonusClearAfterglow() {
  if (gameState.phase !== 'bonus_clear') return;
  const nextStage = clamp(gameState.stageNum + 1, 1, TOTAL_STAGES);
  advanceToStage(nextStage, false, gameState.loop);
}

/**
 * 50面エンディング余韻完了後：次周回（LOOP + 1）ステージ1へ突入
 */
function handleEndingAfterglow() {
  if (gameState.phase !== 'ending') return;
  advanceToStage(1, false, gameState.loop + 1);
}

/**
 * ゲームオーバー余韻完了後：シンプル得点リザルトモーダルを表示（ソロ用・ロビー復帰ボタン付き）
 */
function handleGameOverAfterglow() {
  if (gameState.phase !== 'gameover' || gameState.mode !== 'solo') return;
  Menu.forceClose();
  isGameOverModalShown = true;
  gameState.resultSettleTimer = 0;

  showGameOverModal(gameState.score, gameState.stageNum, gameState.loop, true);
}

/* ============================================================================
 * 3.5 デバッグモジュール動的ロード ＆ ステージ開始ブリッジ（ENABLE_DEBUG_TOOLS === true 専用）
 * ========================================================================== */

/**
 * debug_tools.js の「選択ステージで開始」コールバックを受け、指定条件でソロステージを開始する
 * @param {{targetStage: number, isBonus: boolean, draft: object}} cfg
 */
function launchFromDebugSelection(cfg) {
  if (!ENABLE_DEBUG_TOOLS || !isModelReady || gameState.mode !== 'solo' || !cfg) return;

  hideLobbyOverlay();
  hideWaitingOverlay();
  isGameOverModalShown = false;
  hideModal(true);

  if (gameState.lives <= 0) {
    gameState.lives = PLAYER_INITIAL_LIVES;
  }
  gameState.hasReportedScore = false;

  const layout = prepareStageState({
    mode: 'solo',
    stageNum: cfg.targetStage,
    isBonus: Boolean(cfg.isBonus),
    loopNum: gameState.loop,
    targetPhase: 'playing'
  });

  if (cfg.draft) {
    applyDebugLoadout(cfg.draft);
  }
  buildActiveStageScene(layout, true);

  lastFrameWallMs = getNowMs();
  if (animFrameId === null && !gameState.isContextLost) {
    startMainLoop();
  }
}

/**
 * ENABLE_DEBUG_TOOLS === true 時のみ完全絶対URLで debug_tools.js を遅延ロードして結線する
 * （本番公開時は ENABLE_DEBUG_TOOLS = false により通信・パース自体を 0 バイトへ完全遮断）
 */
function loadDebugToolsIfEnabled() {
  if (!ENABLE_DEBUG_TOOLS) return;

  const debugModuleUrl = `${ASSET_BASE_URL}debug_tools.js?v=${MODULE_VERSION}`;
  import(debugModuleUrl)
    .then((mod) => {
      if (!mod || typeof mod.initDebugTools !== 'function') return;
      debugToolsApi = mod;
      mod.initDebugTools({
        appRoot: uiRefs.appRoot,
        isModelReady: () => isModelReady,
        onResumeAfterClose: () => {
          renderAccumMs = RENDER_MIN_INTERVAL_MS;
          lastFrameWallMs = getNowMs();
          updateHUD(true);
          syncCurrentBgm();
          renderScene();
        },
        onEnsurePlayingFromTitle: beginPlayFromTitle,
        onLaunchDebugStage: launchFromDebugSelection,
        onSyncBgm: syncCurrentBgm,
        onRenderMainScene: renderScene
      });
    })
    .catch((err) => {
      console.warn('[Main] Failed to load debug_tools.js:', err);
    });
}

/* ============================================================================
 * 4. 固定サブステップ実行 ＆ 単一 rAF メインループ（第4章 4.1〜4.2 厳守）
 * ========================================================================== */

/**
 * 60Hz 基準の固定物理サブステップ（ローカルプレイヤー → マルチ空き枠CPU → 爆弾/爆風/敵8種AI/時間進行）
 * @param {number} subDtSec 固定サブステップ秒
 */
function runPhysicsSubStep(subDtSec) {
  if (gameState.phase !== 'playing' || gameState.isWaitingStart) return;
  updatePlayer(subDtSec);
  if (gameState.phase !== 'playing') return;
  updateMultiCpuBots(subDtSec);
  if (gameState.phase !== 'playing') return;
  updateAllEntities(subDtSec);
}

/**
 * 単一 requestAnimationFrame ループ本体
 * - 固定物理ステップ・BGM 同期は毎 rAF で実行
 * - 描画更新は 12.0ms アキュムレータで 60fps 上限へ制御し 120Hz 端末の重複描画負荷を半減
 * @param {number} nowMs
 */
function mainLoop(nowMs) {
  animFrameId = null;

  if (gameState.isContextLost) {
    return;
  }

  animFrameId = window.requestAnimationFrame(mainLoop);

  const safeNow = safeFinite(nowMs, getNowMs());
  if (lastFrameWallMs <= 0) {
    lastFrameWallMs = safeNow;
  }
  const deltaMs = Math.max(0, safeNow - lastFrameWallMs);
  lastFrameWallMs = safeNow;

  // デバッグパネル展開中は物理・制限時間・余韻タイマー・本編アニメーション・BGM を完全一時停止
  // ※デザイン図鑑展開中のみ 60fps 上限アキュムレータ経由で図鑑3Dプレビューを描画する
  if (ENABLE_DEBUG_TOOLS && isDebugPanelOpen()) {
    sound.pauseBgm();
    if (debugToolsApi && typeof debugToolsApi.renderGalleryFrame === 'function') {
      renderAccumMs += deltaMs;
      if (renderAccumMs >= RENDER_MIN_INTERVAL_MS) {
        const galleryVisDt = clamp(renderAccumMs * 0.001, 0, 0.05);
        renderAccumMs = 0;
        debugToolsApi.renderGalleryFrame(galleryVisDt);
      }
    }
    return;
  }

  // リザルト完全静止省電力モード（第5章 5.2 準拠）
  if (gameState.phase === 'gameover' && gameState.isResultSettled) {
    return;
  }

  // ヒットストップ中は実経過時間で減算しつつ物理進行を止め、60fps 上限で描画のみ維持
  if (gameState.hitstopTimer > 0) {
    const rawDt = clamp(deltaMs * 0.001, 0, 0.05);
    gameState.hitstopTimer = Math.max(0, gameState.hitstopTimer - rawDt);
    renderAccumMs += deltaMs;
    if (renderAccumMs < RENDER_MIN_INTERVAL_MS) {
      return;
    }
    const hitVisDt = clamp(renderAccumMs * 0.001, 0, 0.05);
    renderAccumMs = 0;
    updateCamera(hitVisDt * 0.35);
    renderScene();
    return;
  }

  // 60Hz 基準固定タイムステップ駆動（仮想時計 simTimeSec を実実行分のみ毎 rAF で進行）
  if (gameState.phase === 'playing' && !gameState.isWaitingStart) {
    stepFixedPhysics(deltaMs, runPhysicsSubStep, PHYSICS_SUBSTEPS, true);
  }

  // 8bit BGM 状態同期
  syncCurrentBgm();

  // 12.0ms 描画アキュムレータによる 120Hz→60fps 描画省電力制御
  renderAccumMs += deltaMs;
  if (renderAccumMs < RENDER_MIN_INTERVAL_MS) {
    return;
  }
  const visDt = clamp(renderAccumMs * 0.001, 0, 0.05);
  renderAccumMs = 0;

  // --------------------------------------------------------------------------
  // フェーズ別ビジュアル＆余韻進行ディスパッチ
  // --------------------------------------------------------------------------
  const phase = gameState.phase;

  if (phase === 'playing' && !gameState.isWaitingStart) {
    if (gameState.mode === 'multi') {
      updateRemoteInterpolation(visDt);
    }
    updateStageVisuals(visDt, gameState.simTimeSec);
    updateParticles(visDt);
    updateCharacterAnimations(visDt);
    updateCamera(visDt);
  } else if (gameState.isWaitingStart || phase === 'title' || phase === 'loading' || phase === 'waiting') {
    // 開始待機・ロビー・待機室での進行停止原則（第3章 3.4）：物理・入力・タイマー停止、背景アイドルのみ描画
    idleVisualSec += visDt;
    updateTitleIdlePresentation(visDt);
    updateStageVisuals(visDt, idleVisualSec);
    updateCharacterAnimations(visDt);
    updateCamera(visDt);
  } else if (phase === 'stage_clear' || phase === 'bonus_clear' || phase === 'ending') {
    idleVisualSec += visDt;
    updateClearPresentation(visDt);
    updateStageVisuals(visDt, gameState.simTimeSec + idleVisualSec);
    updateParticles(visDt);
    updateCharacterAnimations(visDt);
    updateCamera(visDt);

    if (gameState.afterglowTimer > 0) {
      gameState.afterglowTimer = Math.max(0, gameState.afterglowTimer - visDt);
      if (gameState.afterglowTimer <= 0) {
        if (phase === 'stage_clear') handleStageClearAfterglow();
        else if (phase === 'bonus_clear') handleBonusClearAfterglow();
        else if (phase === 'ending') handleEndingAfterglow();
      }
    }
  } else if (phase === 'miss') {
    idleVisualSec += visDt;
    updateBlastsVisualOnly(visDt);
    updateStageVisuals(visDt, gameState.simTimeSec + idleVisualSec);
    updateMissPresentation(visDt);
    updateParticles(visDt);
    updateCharacterAnimations(visDt);
    updateCamera(visDt);

    if (gameState.afterglowTimer > 0) {
      gameState.afterglowTimer = Math.max(0, gameState.afterglowTimer - visDt);
      if (gameState.afterglowTimer <= 0) {
        handleMissAfterglow();
      }
    }
  } else if (phase === 'gameover') {
    idleVisualSec += visDt;
    updateBlastsVisualOnly(visDt);
    updateStageVisuals(visDt, gameState.simTimeSec + idleVisualSec);
    if (gameState.mode === 'solo') {
      updateMissPresentation(visDt);
    }
    updateParticles(visDt);
    updateCharacterAnimations(visDt);
    updateCamera(visDt);

    if (gameState.mode === 'solo' && !isGameOverModalShown && gameState.afterglowTimer > 0) {
      gameState.afterglowTimer = Math.max(0, gameState.afterglowTimer - visDt);
      if (gameState.afterglowTimer <= 0) {
        handleGameOverAfterglow();
      }
    }

    // リザルト表示済みかつパーティクル消滅後に完全静止省電力へ移行
    if (isGameOverModalShown && entities.particles.length === 0) {
      gameState.resultSettleTimer += visDt;
      if (gameState.resultSettleTimer >= RESULT_SETTLE_DELAY_SEC) {
        gameState.isResultSettled = true;
      }
    }
  }

  updateShadowCameraFollow();
  flushFloatTextQueue();
  updateHUD(false);
  renderScene();
}

/**
 * 単一保証されたメインループを停止
 */
function stopMainLoop() {
  if (animFrameId !== null) {
    window.cancelAnimationFrame(animFrameId);
    animFrameId = null;
  }
}

/**
 * 単一保証されたメインループを開始（二重起動を物理遮断）
 */
function startMainLoop() {
  stopMainLoop();
  lastFrameWallMs = getNowMs();
  renderAccumMs = RENDER_MIN_INTERVAL_MS;
  animFrameId = window.requestAnimationFrame(mainLoop);
}

/* ============================================================================
 * 5. リサイズ ＆ レイアウト同期監視（第7章 7.2 準拠）
 * ========================================================================== */

/**
 * レイアウト再計算＋入力Rectキャッシュ更新＋省電力静止中／一時停止中の1フレーム再描画
 */
function handleLayoutResize() {
  updateLayout({
    onAfterResize: (sizeChanged) => {
      refreshInputRects();
      if (sizeChanged) {
        resetInputState();
      }
      if ((gameState.isResultSettled || isDebugPanelOpen()) && !gameState.isContextLost) {
        if (
          ENABLE_DEBUG_TOOLS &&
          isDebugPanelOpen() &&
          debugToolsApi &&
          typeof debugToolsApi.renderGalleryFrame === 'function' &&
          debugToolsApi.renderGalleryFrame(0.016)
        ) {
          return;
        }
        updateCamera(0.016);
        renderScene();
      }
    }
  });
}

/**
 * 画面リサイズ・回転・visualViewport・キーボード blur の監視を単一登録
 */
function bindLayoutListeners() {
  window.addEventListener('resize', handleLayoutResize);

  window.addEventListener('orientationchange', () => {
    if (orientationTimerId !== null) {
      window.clearTimeout(orientationTimerId);
    }
    orientationTimerId = window.setTimeout(() => {
      orientationTimerId = null;
      handleLayoutResize();
    }, 150);
  });

  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', handleLayoutResize);
    window.visualViewport.addEventListener('scroll', handleLayoutResize);
  }

  // テキスト入力（チャット）終了時の iOS スクロールズレ復帰（第7章 7.2 準拠）
  window.addEventListener('focusout', () => {
    window.scrollTo(0, 0);
    handleLayoutResize();
  });

  // WebView 起動直後のレイアウト確定ズレ対策：次フレームで1回追加同期
  window.requestAnimationFrame(handleLayoutResize);
}

/* ============================================================================
 * 6. アプリケーション起動シーケンス（自律 DOM マウント順序厳守 ＆ Stage B 結線）
 * ========================================================================== */

/**
 * アプリ全体を同期初期化し、GLTF ロード完了後に boot.js 経由で認証・DM招待Auto-Join・ロビー／ソロ待機を起動する
 */
function bootApplication() {
  if (isAppBooted) return;
  isAppBooted = true;

  if (ENABLE_DEBUG_TOOLS) {
    console.info('[Main] Debug tools enabled (official GRAVITY score submission suppressed).');
  }

  // 1) 最優先同期マウント：injectStyles() → mountDOM() → mountLobbyUI() の順で確実に同期実行
  injectStyles();
  mountDOM();
  mountLobbyUI(uiRefs.appRoot);

  // 2) 画面レイアウト初期同期
  handleLayoutResize();

  // 3) 3D ワールド構築（WebGL コンテキストロスト非破壊防護コールバック接続）
  initWorld(uiRefs.canvasContainer, {
    onContextLost: () => {
      stopMainLoop();
      resetInputState();
      sound.pauseBgm();
      sound.stopAllLoops();
    },
    onContextRestored: () => {
      resetPhysicsAccumulator();
      renderAccumMs = RENDER_MIN_INTERVAL_MS;
      handleLayoutResize();
      if (stageRuntime.stageDef) {
        rebuildStageAfterContextRestore();
      }
      snapCameraToStage();
      updateShadowCameraFollow();
      updateHUD(true);
      syncCurrentBgm();
      startMainLoop();
    }
  });

  // 4) 入力・弾幕・ボトムシートメニュー・Web Audio 5経路自動復旧バインド
  initInput();
  Danmaku.init();
  Menu.init({
    onColorChange: (colorIdx) => {
      const targetSlot = (gameState.mode === 'multi' && NetworkManager.isMultiplayerActive)
        ? clamp(Math.floor(safeFinite(NetworkManager.mySlot, 0)), 0, MAX_PLAYERS - 1)
        : 0;
      setPlayerRobotColor(targetSlot, colorIdx);
      if (NetworkManager.isMultiplayerActive) {
        NetworkManager.updateMyColor(colorIdx);
      }
    },
    onRestart: () => {
      if (gameState.mode === 'solo') {
        startNewGame(true);
      }
    },
    onChatSend: (cleanText) => {
      if (NetworkManager.isMultiplayerActive) {
        NetworkManager.queueChat(cleanText);
      }
    },
    onOpenChange: (opened) => {
      if (opened) {
        resetInputState();
      }
    },
    onInputBlur: () => {
      handleLayoutResize();
    }
  });

  sound.bindRecovery();
  syncSoundButtonUI(sound.isEnabled());

  // 5) プレイヤー ＆ マルチ決着 ＆ ネットワーク受信コールバック一括結線
  registerPlayerCallbacks({
    onForceReleaseInput: resetInputState,
    onCheckMultiMatchEnd: checkMultiMatchEnd
  });

  registerMultiMatchCallbacks({
    onMultiMatchDecided: handleMultiMatchEnd
  });

  setupNetworkHandlers({
    onUserInfoUpdated: (user) => {
      if (user && user.name) {
        updateLobbyGreeting(user.name);
      }
    },
    onSlotsUpdated: (slots) => {
      updateWaitingMembersUI(slots);
    },
    onGameStart: (info) => {
      startMultiMatch(info);
    },
    onBoardSnapshotApplied: () => {
      updateHUD(true);
    },
    onCheckMultiMatchEnd: () => {
      checkMultiMatchEnd();
    },
    onMatchEnd: (ranks, reason) => {
      handleMultiMatchEnd(ranks, reason);
    },
    onHostUIUpdate: (isHost) => {
      setWaitingHostControls(isHost);
      if (gameState.phase === 'gameover' && gameState.mode === 'multi' && uiRefs.btnStart) {
        uiRefs.btnStart.classList.toggle('is-hidden', !isHost);
      }
    },
    updateWaitingUI: () => {
      updateWaitingMembersUI(NetworkManager.slots);
    },
    onWorldPurged: () => {
      resetInputState();
      clearFloatTexts();
    }
  });

  // boot.js / net_lobby_hooks.js 向け window.UIController 互換窓口を登録
  if (typeof window !== 'undefined') {
    window.UIController = {
      showLobby: enterLobbyScreen,
      showWaitingRoom: enterWaitingRoomScreen,
      updateWaitingMembersList: () => updateWaitingMembersUI(NetworkManager.slots),
      refreshLobbyGreeting: () => updateLobbyGreeting(player.name)
    };
  }

  // 6) UI ボタンへ 8イベント安全タップ規格を接続
  bindSafeTap(
    uiRefs.btnSound,
    () => {
      const nextOn = sound.toggle();
      syncSoundButtonUI(nextOn);
      syncCurrentBgm();
    },
    { debounceMs: 350 }
  );

  // ロビーの「1人で遊ぶ（全50面ソロ）」ボタン（lobby_ui.js マウント参照）
  bindSafeTap(lobbyRefs.btnLobbySolo, () => {
    if (!isModelReady) return;
    sound.playUiTap();
    startNewGame(true);
  });

  // モーダル主CTA（ソロ開始／リトライ、またはマルチ・ホスト再戦）
  bindSafeTap(uiRefs.btnStart, () => {
    if (!isModelReady) return;
    sound.playUiTap();
    if (gameState.mode === 'multi') {
      restartMultiMatchAsHost();
      return;
    }
    if (gameState.phase === 'title' && gameState.isWaitingStart) {
      beginPlayFromTitle();
    } else {
      startNewGame(true);
    }
  });

  // モーダル「ロビーへ戻る」サブボタン（ソロ・マルチ両対応）
  bindSafeTap(uiRefs.btnModalLobby, () => {
    sound.playUiTap();
    returnToLobby();
  });

  // デバッグモジュール動的ロード（ENABLE_DEBUG_TOOLS === true の場合のみ実行）
  loadDebugToolsIfEnabled();

  // 7) レスポンシブリサイズ監視開始
  bindLayoutListeners();

  // 8) ロード完了まで進行停止状態でステージ1を先行構築し、Layer 1 スピナーを維持したままループ開始
  const initialLayout = initNewRunState(false);
  buildActiveStageScene(initialLayout, false);
  startMainLoop();

  // 9) 無改造 3D ロボットモデル（GLTF）を非同期ロードし、完了後に boot.js 起動シーケンスを実行
  loadRobotCharacters(() => {
    isModelReady = true;
    syncInitialCharacterTransforms();
    handleLayoutResize();
    snapCameraToStage();
    renderScene();
    dismissLoaderSplash();

    runBootSequence({
      showLobby: enterLobbyScreen,
      showWaitingRoom: enterWaitingRoomScreen,
      showSoloTitle: showStartModal,
      onHostStartMatch: startMultiMatch,
      getPhase: () => gameState.phase
    });
  });
}

// 動的 import() 経由では DOMContentLoaded 発火済みのため readyState で即時起動（第1章 1.4 厳守）
if (typeof document !== 'undefined') {
  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    bootApplication();
  } else {
    document.addEventListener('DOMContentLoaded', bootApplication, { once: true });
  }
}