/**
 * camera.js
 * @version v2.4 (Miss/GameOver 62-Deg Elevation & Back-Fall Centroid +0.28u Look Shift - Phase N3)
 * @changes
 *   - ミス／ゲームオーバー演出ズームの仰角 FAIL_ELEV_RAD を 48度 → 62度 へ引き上げ、手前ハード壁（高さ 0.68u）による遮蔽長を 0.362u へ縮小して後ろ倒れ＆バラバラ全身の手前ブロック遮蔽 0.00u を保証
 *   - updateCamera() のミス／ゲームオーバー演出クローズアップ距離を clamp(baseDist * 0.38, 14.2, 23.5) → clamp(baseDist * 0.38, 15.0, 23.5) へ調整
 *   - 現行の逆向き注視バグ（desiredLookZ = pz + 0.25 固定）を解消し、lp.rotY から算出した背中方向ベクトル (-Math.sin(rotY), -Math.cos(rotY)) へ +0.28u 注視＆カメラ基準位置をシフトすることで、北・東・西・南どの空き通路へ後ろ倒れしてもバラバラ全身の重心を画面中央へ自動収容
 *   - 上記ミス／ゲームオーバー演出ズーム調整およびヘッダー来歴以外の64度望遠箱庭フレーミング・95%横幅フィット・フォグ＆far整合・クリア演出ズーム・シェイク減衰・getVisibleZBounds・projectWorldToScreen は v2.3 のまま 100% 維持
 *
 * @history
 *   - v2.3 (Phase S2): 望遠箱庭カメラ仕様（FOV 24° × 仰角 64°）に合わせて距離クランプ上限を 56.0 → 120.0 へ拡張・横幅 95% フィット・遠方フォグ／camera.far 整合・クリア／ミス演出ズーム距離の FOV 24° 整合を実施
 *   - v2.2 (Phase C5): 57度仰角および 0.68u ハード壁高さに合わせて WALL_TOP_Y: 0.84 → 0.68、BOARD_EDGE_EXTRA: 0.22 → 0.08、PLAYABLE_PAD_SIDE_PX: 4 → 2 へ最適化
 *   - v2.1 (Phase V4): 循環参照ゼロの resolveLocalPlayer() を追加し、縦スクロール追従対象およびクリア／ミス演出ズーム対象を Slot 0 固定から p.isLocal 基準のスロット不変ローカル自機へ修正
 *   - v2.0 (Phase 9): 縦型スクロールボンバーマン用 68度下端基準5回反復3D透視ソルバー・上方向先行注視縦スクロール追従・演出ズーム・getVisibleZBounds・ゼロアロケーション3D→2D投影を実装
 *
 * Tier 2 機構モジュール：64度望遠箱庭・縦スクロール自動フィットカメラワーク・演出ズーム制御・3D→2D投影ユーティリティ
 */

import {
  CAMERA_FOV,
  CAMERA_ELEVATION_DEG,
  CAMERA_LEAD_Z,
  GRID_COLS,
  SOLO_GRID_ROWS,
  TILE_SIZE,
  clamp,
  safeFinite
} from './constants.js?v=1';

import {
  gameState,
  players,
  player,
  stageRuntime,
  viewportState
} from './world_state.js?v=1';

import { THREE } from './materials.js?v=1';
import { world3D } from './world.js?v=1';

/* ============================================================================
 * 1. カメラ定数・内部ステート・事前確保ワークバッファ（GCスパイク根絶）
 * ========================================================================== */

/** 仰角（CAMERA_ELEVATION_DEG = 64度）の三角関数キャッシュ（通常プレイ用） */
const ELEV_RAD = THREE.MathUtils.degToRad(CAMERA_ELEVATION_DEG);
const SIN_ELEV = Math.sin(ELEV_RAD);
const COS_ELEV = Math.cos(ELEV_RAD);

/** 演出ズーム時（クリア：44度 / ミス・ゲームオーバー：62度で手前ブロック遮蔽0.00u）の仰角 */
const CLEAR_ELEV_RAD = THREE.MathUtils.degToRad(44);
const FAIL_ELEV_RAD = THREE.MathUtils.degToRad(62);

/** 盤面3D境界の物理基準値（外周壁 0.68u ＋ 最小土台縁込み） */
const BOARD_EDGE_EXTRA = 0.08;
const WALL_TOP_Y = 0.68;

/** 望遠箱庭カメラ用の横幅フィット上限（95%：左右2.5%ずつの清潔な余白＆右下ボタン干渉抑制）＆ 距離クランプ上限 */
const HORIZONTAL_FIT_RATIO = 0.95;
const CAMERA_MIN_DIST = 12.0;
const CAMERA_MAX_DIST = 120.0;

/** 実測可視バンド内の基本余白（CSS px） */
const PLAYABLE_PAD_TOP_PX = 8;
const PLAYABLE_PAD_BOT_PX = 8;
const PLAYABLE_PAD_SIDE_PX = 2;

const camState = {
  camX: 0,
  camY: 22,
  camZ: 14,
  lookX: 0,
  lookY: 0,
  lookZ: 4
};

/** getCameraFraming() 用再利用出力オブジェクト（毎フレーム生成ゼロ） */
const framingResult = {
  distance: 58.0,
  lookZMin: -2.0,
  lookZMax: 5.0,
  centerShiftZ: 0.0,
  frontSpanZ: 7.0,
  backSpanZ: 10.0,
  aspect: 390 / 844
};

/** フレーミング計算キャッシュ（入力同一時は反復計算スキップ） */
const framingCache = {
  vw: -1,
  vh: -1,
  topOcc: -1,
  botOcc: -1,
  cols: -1,
  rows: -1,
  fovDeg: -1
};

/** projectWorldToScreen() ＆ getVisibleZBounds() 用事前確保バッファ */
const _projVec = new THREE.Vector3();
const _defaultProjOut = { x: 0, y: 0, visible: false };
const _defaultVisZOut = { zMin: -12, zMax: 12, lookZ: 0 };

/**
 * スロット不変のローカル自機参照を O(4) で解決（マルチ Slot 1〜3 ゲスト追従対応・循環参照ゼロ）
 * @returns {typeof player}
 */
function resolveLocalPlayer() {
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    if (p && p.isLocal) return p;
  }
  return player;
}

/**
 * フレームレート非依存の指数補間係数を算出（30Hz / 60Hz / 120Hz 完全一致）
 * @param {number} rate 追従速度係数（1/秒）
 * @param {number} dt 秒
 * @returns {number}
 */
function expSmoothFactor(rate, dt) {
  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  return 1 - Math.exp(-Math.max(0.01, rate) * safeDt);
}

/**
 * 指定仰角カメラ（距離 D）において、指定 NDC Y とワールド高さ wy に対応する
 * 注視点からの Z オフセット（Δ = z - lookZ、手前側が正・奥側が負）を閉形式で算出
 * @param {number} ndcY 目標 NDC Y（+1:上端 / -1:下端）
 * @param {number} wy 対象点のワールド高さ Y
 * @param {number} dist カメラ距離 D
 * @param {number} tanHalfFov
 * @returns {number}
 */
function solveDeltaZForNdcY(ndcY, wy, dist, tanHalfFov) {
  const k = ndcY * tanHalfFov;
  const denom = Math.max(0.1, SIN_ELEV - k * COS_ELEV);
  const numer = wy * COS_ELEV - k * (dist - wy * SIN_ELEV);
  return numer / denom;
}

/**
 * 指定仰角カメラにおける点 (wx, wy, lookZ + deltaZ) の視線深度と NDC X を算出
 * @param {number} wx
 * @param {number} wy
 * @param {number} deltaZ
 * @param {number} dist
 * @param {number} tanHalfFov
 * @param {number} aspect
 * @returns {number}
 */
function projectEdgeNdcX(wx, wy, deltaZ, dist, tanHalfFov, aspect) {
  const depth = Math.max(0.1, dist - wy * SIN_ELEV - deltaZ * COS_ELEV);
  return wx / (depth * tanHalfFov * aspect);
}

/* ============================================================================
 * 2. 完全機種非依存・仰角64度望遠 下端基準5回反復3D透視フレーミング計算
 * ========================================================================== */

/**
 * 実測画面サイズ・上部HUD下端（topOccPx）・下部操作部上端（botOccPx）および
 * 現在盤面（cols × rows）から、最もカメラに近い可視帯下端で盤面11マス横幅が
 * 横幅95%フィット・見切れ 0px で収まるカメラ距離と、上下端見切れゼロの縦スクロール可動域を算出
 * @returns {typeof framingResult}
 */
export function getCameraFraming() {
  const vw = Math.max(1, safeFinite(viewportState.w, 390));
  const vh = Math.max(1, safeFinite(viewportState.h, 844));
  const aspect = clamp(vw / vh, 0.28, 3.0);

  const fovDeg = world3D.camera ? safeFinite(world3D.camera.fov, CAMERA_FOV) : CAMERA_FOV;
  const cols = Math.max(5, Math.floor(safeFinite(stageRuntime.cols, GRID_COLS)));
  const rows = Math.max(5, Math.floor(safeFinite(stageRuntime.rows, SOLO_GRID_ROWS)));

  const fallbackTop = safeFinite(viewportState.safeTopPx, 52) + safeFinite(viewportState.topHudH, 30);
  const fallbackBot = safeFinite(viewportState.bottomDeckH, 136);
  const topOcc = clamp(
    Number.isFinite(viewportState.topOccPx) ? viewportState.topOccPx : fallbackTop,
    0,
    vh * 0.42
  );
  const botOcc = clamp(
    Number.isFinite(viewportState.botOccPx) ? viewportState.botOccPx : fallbackBot,
    0,
    vh * 0.42
  );

  if (
    framingCache.vw === vw &&
    framingCache.vh === vh &&
    framingCache.topOcc === topOcc &&
    framingCache.botOcc === botOcc &&
    framingCache.cols === cols &&
    framingCache.rows === rows &&
    framingCache.fovDeg === fovDeg
  ) {
    return framingResult;
  }

  framingCache.vw = vw;
  framingCache.vh = vh;
  framingCache.topOcc = topOcc;
  framingCache.botOcc = botOcc;
  framingCache.cols = cols;
  framingCache.rows = rows;
  framingCache.fovDeg = fovDeg;

  const vFovRad = THREE.MathUtils.degToRad(fovDeg);
  const tanHalfFov = Math.max(0.05, Math.tan(vFovRad * 0.5));

  // 実プレイ可視バンドの目標 NDC 範囲（横幅 95% フィットで清潔な左右余白を確保）
  const playableTop = clamp(topOcc + PLAYABLE_PAD_TOP_PX, 0, vh * 0.46);
  const playableBot = clamp(vh - botOcc - PLAYABLE_PAD_BOT_PX, vh * 0.54, vh);
  const ndcTopTarget = 1.0 - 2.0 * (playableTop / vh);
  const ndcBotTarget = 1.0 - 2.0 * (playableBot / vh);
  const ndcMidV = 0.5 * (ndcTopTarget + ndcBotTarget);
  const ndcHalfH = Math.max(0.5, Math.min(HORIZONTAL_FIT_RATIO, 1.0 - 2.0 * (PLAYABLE_PAD_SIDE_PX / vw)));

  const boardHalfW = cols * TILE_SIZE * 0.5 + BOARD_EDGE_EXTRA;
  const boardHalfD = rows * TILE_SIZE * 0.5 + BOARD_EDGE_EXTRA;

  // 初期推定カメラ距離（横幅基準・望遠クランプ上限 120.0）
  let dist = clamp(boardHalfW / (ndcHalfH * tanHalfFov * aspect) + 3.0, CAMERA_MIN_DIST, CAMERA_MAX_DIST);

  // 下端基準5回反復収束：最も手前の壁上端（y = WALL_TOP_Y, ndcY = ndcBotTarget）での横幅を厳密収容
  for (let iter = 0; iter < 5; iter++) {
    const deltaBotWall = solveDeltaZForNdcY(ndcBotTarget, WALL_TOP_Y, dist, tanHalfFov);
    const ndcRightAtBot = projectEdgeNdcX(boardHalfW, WALL_TOP_Y, deltaBotWall, dist, tanHalfFov, aspect);
    const scaleReq = ndcRightAtBot / ndcHalfH;
    if (Math.abs(scaleReq - 1.0) > 0.0002) {
      dist = clamp(dist * scaleReq, CAMERA_MIN_DIST, CAMERA_MAX_DIST);
    }
  }

  // 収束後の距離 D における手前可視幅（底面/壁上端の安全側）および奥側可視幅を算出
  const frontDeltaFloor = solveDeltaZForNdcY(ndcBotTarget, 0, dist, tanHalfFov);
  const frontDeltaWall = solveDeltaZForNdcY(ndcBotTarget, WALL_TOP_Y, dist, tanHalfFov);
  const safeFrontSpan = Math.max(1.0, Math.min(frontDeltaFloor, frontDeltaWall));

  const backDeltaFloor = solveDeltaZForNdcY(ndcTopTarget, 0, dist, tanHalfFov);
  const backDeltaWall = solveDeltaZForNdcY(ndcTopTarget, WALL_TOP_Y, dist, tanHalfFov);
  const safeBackSpan = Math.max(1.0, -Math.max(backDeltaFloor, backDeltaWall));

  // 可視帯中央（ndcMidV）に床 y=0 の点を映すための注視点 Z オフセット
  const midDeltaZ = solveDeltaZForNdcY(ndcMidV, 0, dist, tanHalfFov);
  const centerShiftZ = -midDeltaZ;

  // 盤面の上下外壁（-boardHalfD 〜 +boardHalfD）が見切れ 0px となる注視点 Z 可動範囲
  const rawMinZ = -boardHalfD + safeBackSpan;
  const rawMaxZ = boardHalfD - safeFrontSpan;

  let lookZMin = rawMinZ;
  let lookZMax = rawMaxZ;
  if (lookZMin > lookZMax) {
    // 横長画面等で盤面全行が1画面に収まる場合は可視帯中央へ完全固定
    const fixedMid = clamp(centerShiftZ, -boardHalfD * 0.5, boardHalfD * 0.5);
    lookZMin = fixedMid;
    lookZMax = fixedMid;
  }

  framingResult.distance = dist;
  framingResult.lookZMin = lookZMin;
  framingResult.lookZMax = lookZMax;
  framingResult.centerShiftZ = centerShiftZ;
  framingResult.frontSpanZ = safeFrontSpan;
  framingResult.backSpanZ = safeBackSpan;
  framingResult.aspect = aspect;
  return framingResult;
}

/**
 * 現在のカメラ注視点におけるプレイ可視領域の Z 範囲をゼロアロケーションで返す
 * @param {{zMin: number, zMax: number, lookZ: number}} [outObj]
 * @returns {{zMin: number, zMax: number, lookZ: number}}
 */
export function getVisibleZBounds(outObj = _defaultVisZOut) {
  const out = outObj || _defaultVisZOut;
  const f = getCameraFraming();
  out.lookZ = camState.lookZ;
  out.zMin = camState.lookZ - f.backSpanZ + 0.35;
  out.zMax = camState.lookZ + f.frontSpanZ - 0.35;
  return out;
}

/* ============================================================================
 * 3. カメラ即時スナップ（ステージ開始・リトライ・リサイズ時のガタつき防止）
 * ========================================================================== */

/**
 * 通常プレイ時のプレイヤー追従目標 lookZ を算出（スロット不変ローカル自機追従＋上方向先行注視＋上下外壁安全クランプ）
 * @param {typeof framingResult} framing
 * @returns {number}
 */
function computeGameplayTargetLookZ(framing) {
  const lp = resolveLocalPlayer();
  const pz = safeFinite(lp.z, 0);
  const desired = pz + framing.centerShiftZ + CAMERA_LEAD_Z;
  return clamp(desired, framing.lookZMin, framing.lookZMax);
}

/**
 * カメラを現在ステージの理想位置へ補間なしで即時スナップ
 */
export function snapCameraToStage() {
  const camera = world3D.camera;
  if (!camera) return;

  const framing = getCameraFraming();
  const targetLookZ = computeGameplayTargetLookZ(framing);
  const dist = framing.distance;

  camState.lookX = 0;
  camState.lookY = 0;
  camState.lookZ = targetLookZ;
  camState.camX = 0;
  camState.camY = dist * SIN_ELEV;
  camState.camZ = targetLookZ + dist * COS_ELEV;

  camera.position.set(camState.camX, camState.camY, camState.camZ);
  camera.lookAt(camState.lookX, camState.lookY, camState.lookZ);

  if (world3D.scene && world3D.scene.fog) {
    world3D.scene.fog.near = Math.max(110, dist + 30);
    world3D.scene.fog.far = Math.max(190, dist + 100);
  }
  const desiredFar = Math.max(220, dist + 120);
  if (Math.abs(camera.far - desiredFar) > 1) {
    camera.far = desiredFar;
    camera.updateProjectionMatrix();
  }
}

/* ============================================================================
 * 4. 毎フレーム カメラ更新（縦スクロール追従・クリアズーム・被弾ズーム）
 * ========================================================================== */

/**
 * 現在の gameState.phase に応じた最適なカメラ位置・注視点・シェイク・霧範囲を更新
 * @param {number} dt 秒（クランプ済み経過時間）
 */
export function updateCamera(dt) {
  const camera = world3D.camera;
  if (!camera) return;

  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  const framing = getCameraFraming();
  const baseDist = framing.distance;

  // 望遠カメラ距離に応じて霧と描画遠クリップ面を自動最適化（プレイ盤面の霧かぶり 0%）
  if (world3D.scene && world3D.scene.fog) {
    world3D.scene.fog.near = Math.max(110, baseDist + 30);
    world3D.scene.fog.far = Math.max(190, baseDist + 100);
  }
  const desiredFar = Math.max(220, baseDist + 120);
  if (Math.abs(camera.far - desiredFar) > 1) {
    camera.far = desiredFar;
    camera.updateProjectionMatrix();
  }

  // 画面シェイク減衰（時間ベース・爆発＆被弾用）
  let shakeX = 0;
  let shakeZ = 0;
  if (gameState.shakeTimer > 0) {
    gameState.shakeTimer = Math.max(0, gameState.shakeTimer - safeDt);
    const amp = gameState.shakeTimer * (gameState.phase === 'gameover' || gameState.phase === 'miss' ? 0.45 : 0.72);
    shakeX = (Math.random() - 0.5) * amp;
    shakeZ = (Math.random() - 0.5) * amp;
  }

  const phase = gameState.phase;

  // --------------------------------------------------------------------------
  // A) ステージクリア ／ ボーナス終了 ／ 50面エンディング演出クローズアップ（FOV 24度整合）
  // --------------------------------------------------------------------------
  if (phase === 'stage_clear' || phase === 'bonus_clear' || phase === 'ending') {
    const lp = resolveLocalPlayer();
    const px = clamp(safeFinite(lp.x, 0), -3.8, 3.8);
    const pz = safeFinite(lp.z, 0);
    const zoomDist = clamp(baseDist * 0.36, 13.5, 22.5);
    const desiredCamX = px;
    const desiredCamY = zoomDist * Math.sin(CLEAR_ELEV_RAD) + 0.5;
    const desiredCamZ = pz + zoomDist * Math.cos(CLEAR_ELEV_RAD);
    const desiredLookY = 0.45;
    const desiredLookZ = pz + 0.15;

    const kPos = expSmoothFactor(4.2, safeDt);
    const kLook = expSmoothFactor(5.0, safeDt);

    camState.camX += (desiredCamX - camState.camX) * kPos;
    camState.camY += (desiredCamY - camState.camY) * kPos;
    camState.camZ += (desiredCamZ - camState.camZ) * kPos;

    camState.lookX += (px - camState.lookX) * kLook;
    camState.lookY += (desiredLookY - camState.lookY) * kLook;
    camState.lookZ += (desiredLookZ - camState.lookZ) * kLook;

    camera.position.set(camState.camX + shakeX, camState.camY, camState.camZ + shakeZ);
    camera.lookAt(camState.lookX, camState.lookY, camState.lookZ);
    return;
  }

  // --------------------------------------------------------------------------
  // B) ミス ／ ゲームオーバー演出クローズアップ（仰角62度・倒れ先重心 +0.28u 自動収容）
  // --------------------------------------------------------------------------
  if (phase === 'miss' || phase === 'gameover') {
    const lp = resolveLocalPlayer();
    const px = clamp(safeFinite(lp.x, 0), -4.0, 4.0);
    const pz = safeFinite(lp.z, 0);
    const rotY = safeFinite(lp.rotY, 0);
    const fallDirX = -Math.sin(rotY);
    const fallDirZ = -Math.cos(rotY);
    const failDist = clamp(baseDist * 0.38, 15.0, 23.5);
    const desiredLookX = clamp(px + fallDirX * 0.28, -4.2, 4.2);
    const desiredLookY = 0.30;
    const desiredLookZ = pz + fallDirZ * 0.28;
    const desiredCamX = desiredLookX;
    const desiredCamY = failDist * Math.sin(FAIL_ELEV_RAD) + 0.4;
    const desiredCamZ = desiredLookZ + failDist * Math.cos(FAIL_ELEV_RAD);

    const kPos = expSmoothFactor(4.8, safeDt);
    const kLook = expSmoothFactor(5.6, safeDt);

    camState.camX += (desiredCamX - camState.camX) * kPos;
    camState.camY += (desiredCamY - camState.camY) * kPos;
    camState.camZ += (desiredCamZ - camState.camZ) * kPos;

    camState.lookX += (desiredLookX - camState.lookX) * kLook;
    camState.lookY += (desiredLookY - camState.lookY) * kLook;
    camState.lookZ += (desiredLookZ - camState.lookZ) * kLook;

    camera.position.set(camState.camX + shakeX, camState.camY, camState.camZ + shakeZ);
    camera.lookAt(camState.lookX, camState.lookY, camState.lookZ);
    return;
  }

  // --------------------------------------------------------------------------
  // C) 通常プレイ ／ タイトル待機（64度望遠見下ろし・縦スクロール滑らか追従・横ブレ 0）
  // --------------------------------------------------------------------------
  const targetLookZ = computeGameplayTargetLookZ(framing);
  const targetCamY = baseDist * SIN_ELEV;
  const targetCamZ = targetLookZ + baseDist * COS_ELEV;

  const kZ = expSmoothFactor(5.8, safeDt);
  const kPos = expSmoothFactor(6.2, safeDt);

  camState.lookX += (0 - camState.lookX) * kPos;
  camState.lookY += (0 - camState.lookY) * kPos;
  camState.lookZ += (targetLookZ - camState.lookZ) * kZ;

  camState.camX += (0 - camState.camX) * kPos;
  camState.camY += (targetCamY - camState.camY) * kPos;
  camState.camZ += (targetCamZ - camState.camZ) * kZ;

  camera.position.set(camState.camX + shakeX, camState.camY, camState.camZ + shakeZ);
  camera.lookAt(camState.lookX, camState.lookY, camState.lookZ);
}

/* ============================================================================
 * 5. ゼロアロケーション 3D→2D 画面座標投影（フローティングスコア表示用）
 * ========================================================================== */

/**
 * 3D ワールド座標 (wx, wy, wz) を現在の画面 CSS ピクセル座標へ投影する（事前確保 Vector3 再利用）
 * @param {number} wx ワールドX
 * @param {number} wy ワールドY（高さ）
 * @param {number} [wz=0] ワールドZ（奥行き）
 * @param {{x: number, y: number, visible: boolean}} [outObj] 再利用出力オブジェクト
 * @returns {{x: number, y: number, visible: boolean}}
 */
export function projectWorldToScreen(wx, wy, wz = 0, outObj = _defaultProjOut) {
  const out = outObj || _defaultProjOut;
  const camera = world3D.camera;
  if (!camera) {
    out.x = 0;
    out.y = 0;
    out.visible = false;
    return out;
  }

  const sx = safeFinite(wx, 0);
  const sy = safeFinite(wy, 0.8);
  const sz = safeFinite(wz, 0);

  _projVec.set(sx, sy, sz);
  _projVec.project(camera);

  const vw = Math.max(1, safeFinite(viewportState.w, 390));
  const vh = Math.max(1, safeFinite(viewportState.h, 844));

  const px = (_projVec.x * 0.5 + 0.5) * vw;
  const py = (-_projVec.y * 0.5 + 0.5) * vh;

  out.x = clamp(safeFinite(px, vw * 0.5), 24, Math.max(24, vw - 24));
  out.y = clamp(safeFinite(py, vh * 0.5), 40, Math.max(40, vh - 40));
  out.visible = Number.isFinite(_projVec.z) && _projVec.z >= -1 && _projVec.z <= 1;
  return out;
}