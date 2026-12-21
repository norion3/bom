/**
 * world_fx.js
 * @version v1.6 (Cache Item & Secret Icon Refs in Mesh userData - Phase F6)
 * @changes
 *   - 全コード監査（2026-12-21）の描画是正 D8：updateStageVisuals() のアイテム／シークレット演出で毎描画フレーム実行していた getObjectByName('item-icon' / 'secret-icon') を、扉（doorRefs）と同型のメッシュ userData キャッシュ（itemIconRef / secretIconRef）へ置換。メッシュが再生成されれば userData ごと新規になるため陳腐化せず、表示内容は v1.5 のまま 100% 不変
 *   - 上記およびヘッダー来歴以外のコンテキスト注入・案Cドア 0.18s スライド収納＆黄金 ▼ ガイド・初代FC忠実ソフトレンガ3段階赤熱崩壊（0.32s）・敵撃破3拍子（0.66s）・マルチサドンデス・シークレット3D管理・マルチ敗者ドロップ・アイテムボビング・オーラ更新は v1.5 のまま 100% 維持
 *
 * @history
 *   - v1.5 (Bugfix): リモコンターゲットリングの探索を findOldestRemoteBombForSlot() と同一の最小 b.id 探索へ修正し、2発目以降も「次に起爆される爆弾」と100%一致させた
 *   - v1.4 (Phase C14): 初代FC実機動画忠実のソフトブロック3段階赤熱崩壊（0.00〜0.12s 赤熱レンガ → 0.12〜0.24s 透過ドット破片 getSoftBrickShatterMaterial 切替 → 0.24〜0.32s 火の粉霧散）および赤熱＆橙黄パーティクル（計8粒）へ刷新
 *   - v1.3 (Phase Q4): 敵撃破演出を膨張ゼロ・総尺 0.66s の3拍子（0.32s body単体白点滅＆1.65x目見開き → 0.22s 爆風晴れギョッ顔見せ → 0.12s 縮小消滅＆14粒放射）へ刷新
 *   - v1.2 (Phase N4): 敵撃破演出を正面 1.45倍目見開き静止（0.36s）→ スッと縮小消滅（0.14s）の自然2拍子（計 0.50s）へ刷新
 *   - v1.1 (Phase S7): updateStageVisuals() の出口の扉更新を案C（0.18s 奥側スライド収納→完全非表示／再封印時スライド復帰・黒縁取り黄金 ▼ ガイド y=0.68..0.80 ボビング・控えめな黄金光の粒）へ刷新
 *   - v1.0 (Refactor Phase RF7): world.js (v2.5) の2分割リファクタリング第1弾として、動的ビジュアル演出・サドンデスギミック・シークレット3D管理・マルチ敗者ドロップを分離
 *
 * Tier 2 機構モジュール：ステージ動的ビジュアル更新・短期破壊/撃破演出・サドンデスギミック・敗者アイテムドロップ
 */

import {
  MAX_PLAYERS,
  CELL_TYPE,
  FIRE_MIN,
  BOMB_MIN,
  ITEM_TYPES,
  ITEM_META,
  SECRET_META,
  PERFECT_MAN_WARN_SEC,
  safeFinite,
  clamp
} from './constants.js?v=1';

import {
  gridToWorldX,
  gridToWorldZ,
  gridIndex,
  isHardWallCell
} from './stages.js?v=1';

import {
  gameState,
  players,
  player,
  stageRuntime,
  entities,
  isDebugGodModeActive,
  swapRemoveAt
} from './world_state.js?v=1';

import {
  disposeHierarchy,
  getSoftBrickCrackedMaterial,
  getSoftBrickShatterMaterial,
  createPressureWarningMesh,
  createPressureBlockMesh,
  createSecretBonusMesh
} from './materials.js?v=1';

import {
  getAuraMaterial,
  getEnemyShockMaterial
} from './actor_meshes.js?v=1';

/* ============================================================================
 * 1. コンテキスト注入ブリッジ（world.js との循環参照ゼロ保証）＆ 内部ステート
 * ========================================================================== */

/** world.js モジュール読み込み時に束縛される外部ワールド参照ブリッジ */
const fxCtx = {
  world3D: null,
  spawnParticles: null,
  removeEntityMesh: null,
  spawnItemEntity: null
};

/**
 * world.js から共有ワールド参照およびスポナー関数を1回束縛する（循環参照ゼロ設計）
 * @param {{
 *   world3D?: object|null,
 *   spawnParticles?: (x: number, y: number, z: number, colorHex: number, count?: number, speed?: number) => void,
 *   removeEntityMesh?: (mesh: object|null|undefined) => void,
 *   spawnItemEntity?: (itemType: string, col: number, row: number, revealed?: boolean, protectUntil?: number) => object|null
 * }} ctx
 */
export function bindWorldFxContext(ctx = {}) {
  if (!ctx || typeof ctx !== 'object') return;
  if (ctx.world3D) fxCtx.world3D = ctx.world3D;
  if (typeof ctx.spawnParticles === 'function') fxCtx.spawnParticles = ctx.spawnParticles;
  if (typeof ctx.removeEntityMesh === 'function') fxCtx.removeEntityMesh = ctx.removeEntityMesh;
  if (typeof ctx.spawnItemEntity === 'function') fxCtx.spawnItemEntity = ctx.spawnItemEntity;
}

/** 短期演出＆サドンデス プレッシャーブロック・案C扉アニメ管理定数・ステート（clearStageFx() で全冪等クリア） */
const BRICK_REDHOT_STAGE_SEC = 0.12;
const BRICK_SHATTER_STAGE_SEC = 0.24;
const BRICK_CRUMBLE_DURATION_SEC = 0.32;
const ENEMY_DEATH_HIT_SEC = 0.32;
const ENEMY_DEATH_HOLD_SEC = 0.22;
const ENEMY_DEATH_VANISH_SEC = 0.12;
const ENEMY_DEATH_DURATION_SEC = ENEMY_DEATH_HIT_SEC + ENEMY_DEATH_HOLD_SEC + ENEMY_DEATH_VANISH_SEC;
const ENEMY_DEATH_FLASH_INTERVAL_SEC = 0.075;
const PRESSURE_DROP_START_Y = 6.5;
const PRESSURE_DROP_DURATION_SEC = 0.18;
const DOOR_SLIDE_DURATION_SEC = 0.18;
const DOOR_GUIDE_BASE_Y = 0.74;
const DOOR_GUIDE_BOB_AMP = 0.06;
const DOOR_SPARKLE_INTERVAL_SEC = 0.42;

const crumblingBricks = [];            // { mesh, bodyMesh, swappedShatter, x, z, life, maxLife }
const dyingEnemyAnims = [];            // { mesh, bodyMesh, origBodyMat, startX, startY, startZ, baseScale, colorHex, elapsed, maxLife }
const pressureWarningsMap = new Map(); // cellIdx -> THREE.Mesh
const pressureBlocksMap = new Map();   // cellIdx -> THREE.Group
const fallingPressureBlocks = [];      // { mesh, x, z, elapsed, duration, wallHex }

/** シークレットボーナス＆開錠済み扉の定期スパークル演出タイマー（clearStageFx() でリセット） */
let secretSparkleTimer = 0;
let doorSparkleTimer = 0;

/** マルチ敗者ドロップ用の近傍空きセル探索オフセット（距離順・ゼロアロケーション） */
const _dropSearchOffsets = Object.freeze([
  [0, 0], [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [-1, 1], [1, -1], [-1, -1],
  [2, 0], [-2, 0], [0, 2], [0, -2],
  [2, 1], [-2, 1], [2, -1], [-2, -1],
  [1, 2], [-1, 2], [1, -2], [-1, -2]
]);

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
 * パーティクル放出の安全ブリッジ呼び出し
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @param {number} colorHex
 * @param {number} [count=10]
 * @param {number} [speed=4.6]
 */
function emitParticles(x, y, z, colorHex, count = 10, speed = 4.6) {
  if (fxCtx.spawnParticles) {
    fxCtx.spawnParticles(x, y, z, colorHex, count, speed);
  }
}

/**
 * エンティティメッシュ安全除去のブリッジ呼び出し
 * @param {object|null|undefined} mesh
 */
function removeMeshSafe(mesh) {
  if (!mesh) return;
  if (fxCtx.removeEntityMesh) {
    fxCtx.removeEntityMesh(mesh);
  } else {
    if (mesh.parent) mesh.parent.remove(mesh);
    disposeHierarchy(mesh);
  }
}

/* ============================================================================
 * 2. 冪等クリア（clearStageWorld() 連携）＆ WebGL コンテキスト復帰整合
 * ========================================================================== */

/**
 * 崩壊中レンガ・敵やられ3拍子演出・シークレットボーナス3D参照・サドンデス警告枠＆落下ブロックを
 * すべて安全解放・インプレース空化する（clearStageWorld() 冒頭から呼び出し）
 */
export function clearStageFx() {
  // 1) 崩壊中レンガ演出の確実解放
  for (let i = 0; i < crumblingBricks.length; i++) {
    const item = crumblingBricks[i];
    if (!item) continue;
    item.bodyMesh = null;
    if (item.mesh) {
      if (item.mesh.parent) item.mesh.parent.remove(item.mesh);
      disposeHierarchy(item.mesh);
      item.mesh = null;
    }
  }
  crumblingBricks.length = 0;

  // 2) 敵やられ3拍子演出の確実解放（スワップ中の bodyMesh を元マテリアルへ戻してから破棄）
  for (let i = 0; i < dyingEnemyAnims.length; i++) {
    const item = dyingEnemyAnims[i];
    if (!item) continue;
    if (item.bodyMesh && item.origBodyMat) {
      item.bodyMesh.material = item.origBodyMat;
    }
    item.bodyMesh = null;
    item.origBodyMat = null;
    if (item.mesh) {
      if (item.mesh.parent) item.mesh.parent.remove(item.mesh);
      disposeHierarchy(item.mesh);
      item.mesh = null;
    }
  }
  dyingEnemyAnims.length = 0;

  // 3) シークレットボーナス3Dメッシュ参照＆スパークルタイマーの確実解放
  if (stageRuntime.secret && stageRuntime.secret.mesh) {
    removeMeshSafe(stageRuntime.secret.mesh);
    stageRuntime.secret.mesh = null;
  }
  secretSparkleTimer = 0;
  doorSparkleTimer = 0;

  // 4) サドンデス プレッシャーブロック予告＆落下ブロックの確実解放
  pressureWarningsMap.forEach((mesh) => {
    if (mesh) {
      if (mesh.parent) mesh.parent.remove(mesh);
      disposeHierarchy(mesh);
    }
  });
  pressureWarningsMap.clear();

  pressureBlocksMap.forEach((mesh) => {
    if (mesh) {
      if (mesh.parent) mesh.parent.remove(mesh);
      disposeHierarchy(mesh);
    }
  });
  pressureBlocksMap.clear();
  fallingPressureBlocks.length = 0;
}

/**
 * WebGL コンテキストロスト復帰時に出現済み未回収シークレットボーナスの3Dメッシュと
 * スパークル演出タイマーを非破壊で再構築する（rebuildStageAfterContextRestore() 連携）
 */
export function restoreSecretBonusAfterContextRestore() {
  const world3D = fxCtx.world3D;
  const sec = stageRuntime.secret;
  if (!sec) return;

  if (world3D && world3D.entityGroup && sec.type && sec.spawned && !sec.collected) {
    const secMesh = createSecretBonusMesh(sec.type);
    secMesh.position.set(safeFinite(sec.x, 0), 0, safeFinite(sec.z, 0));
    world3D.entityGroup.add(secMesh);
    sec.mesh = secMesh;
    secretSparkleTimer = 0.25;
  } else {
    sec.mesh = null;
    secretSparkleTimer = 0;
  }
}

/* ============================================================================
 * 3. ソフトレンガ3段階赤熱崩壊・敵やられ3拍子・マルチサドンデス プレッシャーブロック管理
 * ========================================================================== */

/**
 * 指定マスのソフトブロック（レンガ）を初代FC実機忠実の3段階赤熱崩壊アニメ（0.32s）へ移行し赤熱＆橙黄パーティクルを放出
 * ※論理上の空きマス化・物理遮蔽（0.24s）・アイテム露出は呼び出し元で即時完了済み（当たり判定・テンポ遅延ゼロ）
 * @param {number} col
 * @param {number} row
 */
export function destroySoftBrickVisual(col, row) {
  const world3D = fxCtx.world3D;
  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || 25;
  const idx = gridIndex(col, row, cols);
  const wx = gridToWorldX(col, cols);
  const wz = gridToWorldZ(row, rows);
  const themeBrickHex = (stageRuntime.stageDef && stageRuntime.stageDef.theme)
    ? stageRuntime.stageDef.theme.brickHex
    : 0xdedad2;

  const brick = (world3D && world3D.softBrickMap) ? world3D.softBrickMap.get(idx) : null;
  if (brick) {
    world3D.softBrickMap.delete(idx);
    const brickBody = (brick.userData && brick.userData.brickMesh) || brick.getObjectByName('soft-brick-body');
    const safeHex = (brick.userData && Number.isFinite(brick.userData.brickHex))
      ? brick.userData.brickHex
      : themeBrickHex;
    if (brickBody) {
      brickBody.material = getSoftBrickCrackedMaterial(safeHex);
    }
    crumblingBricks.push({
      mesh: brick,
      bodyMesh: brickBody || null,
      swappedShatter: false,
      x: wx,
      z: wz,
      life: BRICK_CRUMBLE_DURATION_SEC,
      maxLife: BRICK_CRUMBLE_DURATION_SEC
    });
  }

  emitParticles(wx, 0.36, wz, 0xef4444, 4, 4.4);
  emitParticles(wx, 0.38, wz, 0xfbbf24, 4, 4.6);
}

/**
 * 撃破された敵キャラクターの3Dメッシュを「拍1 (0.32s): 正面＋1.65倍ギョッ目見開き＆body白点滅 → 拍2 (0.22s): 爆風晴れギョッ顔見せ＆ぷるっと小揺れ → 拍3 (0.12s): 膨張ゼロ縮小消滅＆14粒放射（計 0.66s）」へ移行
 * ※論理配列 entities.enemies からは即時除外済みのため当たり判定・扉開錠への遅延はゼロ
 * @param {object|null|undefined} mesh
 * @param {number} [colorHex] 消滅時パーティクル用の本体色（省略時は enemy-body マテリアル色から自動解決）
 */
export function startEnemyDeathAnimation(mesh, colorHex) {
  if (!mesh) return;
  const world3D = fxCtx.world3D;
  if (!mesh.parent && world3D && world3D.entityGroup) {
    world3D.entityGroup.add(mesh);
  }
  mesh.visible = true;
  mesh.rotation.set(0, 0, 0);

  // 左右の目グループ（enemy-eye-l / enemy-eye-r）を 1.65倍へギョッと見開く
  const eyeL = typeof mesh.getObjectByName === 'function' ? mesh.getObjectByName('enemy-eye-l') : null;
  const eyeR = typeof mesh.getObjectByName === 'function' ? mesh.getObjectByName('enemy-eye-r') : null;
  if (eyeL) eyeL.scale.setScalar(1.65);
  if (eyeR) eyeR.scale.setScalar(1.65);

  // ボディ単体参照＆元マテリアルを保存（共有白フラッシュスワップ時に目玉を塗り潰さず・同種敵の色を汚染しない）
  const bodyMesh = typeof mesh.getObjectByName === 'function' ? mesh.getObjectByName('enemy-body') : null;
  const origBodyMat = bodyMesh ? bodyMesh.material : null;

  let resolvedColorHex = Number.isFinite(colorHex) ? (colorHex >>> 0) : 0xf97316;
  if (!Number.isFinite(colorHex) && origBodyMat && origBodyMat.color && typeof origBodyMat.color.getHex === 'function') {
    resolvedColorHex = origBodyMat.color.getHex();
  }

  dyingEnemyAnims.push({
    mesh,
    bodyMesh,
    origBodyMat,
    startX: safeFinite(mesh.position.x, 0),
    startY: safeFinite(mesh.position.y, 0),
    startZ: safeFinite(mesh.position.z, 0),
    baseScale: Math.max(0.2, safeFinite(mesh.scale.x, 0.88)),
    colorHex: resolvedColorHex,
    elapsed: 0,
    maxLife: ENEMY_DEATH_DURATION_SEC
  });
}

/**
 * マルチ・サドンデス用：指定マス床面へ赤警告枠を表示（重複生成防止）
 * @param {number} col
 * @param {number} row
 */
export function showPressureWarningVisual(col, row) {
  const world3D = fxCtx.world3D;
  if (!world3D || !world3D.stageGroup) return;
  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || 19;
  const idx = gridIndex(col, row, cols);
  if (pressureWarningsMap.has(idx) || pressureBlocksMap.has(idx)) return;

  const warnMesh = createPressureWarningMesh();
  warnMesh.position.set(gridToWorldX(col, cols), 0.03, gridToWorldZ(row, rows));
  world3D.stageGroup.add(warnMesh);
  pressureWarningsMap.set(idx, warnMesh);
}

/**
 * マルチ・サドンデス用：指定マスの赤警告枠を安全除去
 * @param {number} col
 * @param {number} row
 */
export function hidePressureWarningVisual(col, row) {
  const cols = stageRuntime.cols || 11;
  const idx = gridIndex(col, row, cols);
  const warnMesh = pressureWarningsMap.get(idx);
  if (!warnMesh) return;
  if (warnMesh.parent) warnMesh.parent.remove(warnMesh);
  disposeHierarchy(warnMesh);
  pressureWarningsMap.delete(idx);
}

/**
 * マルチ・サドンデス用：指定マスへ落下ハードブロック（高さ 0.68u）を配置
 * @param {number} col
 * @param {number} row
 * @param {boolean} [immediate=false] true で落下演出なし即時設置（Late Join / 復帰追いつき用）
 */
export function spawnPressureBlockVisual(col, row, immediate = false) {
  const world3D = fxCtx.world3D;
  if (!world3D || !world3D.stageGroup) return;
  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || 19;
  const idx = gridIndex(col, row, cols);

  hidePressureWarningVisual(col, row);
  if (pressureBlocksMap.has(idx)) return;

  const wx = gridToWorldX(col, cols);
  const wz = gridToWorldZ(row, rows);
  const wallHex = (stageRuntime.stageDef && stageRuntime.stageDef.theme)
    ? stageRuntime.stageDef.theme.wallHex
    : 0x9ea8b4;

  const blockMesh = createPressureBlockMesh(wallHex);
  blockMesh.position.set(wx, immediate ? 0 : PRESSURE_DROP_START_Y, wz);
  world3D.stageGroup.add(blockMesh);
  pressureBlocksMap.set(idx, blockMesh);

  if (!immediate) {
    fallingPressureBlocks.push({
      mesh: blockMesh,
      x: wx,
      z: wz,
      elapsed: 0,
      duration: PRESSURE_DROP_DURATION_SEC,
      wallHex
    });
  }
}

/* ============================================================================
 * 4. シークレットボーナス3Dビジュアル管理（ソロ通常面限定・SSOT 連動）
 * ========================================================================== */

/**
 * シークレットボーナス6種の3Dパネルを指定空きマスへ出現させ stageRuntime.secret へ登録する
 * @param {string} secretType SECRET_TYPES のいずれか
 * @param {number} col
 * @param {number} row
 * @returns {object|null}
 */
export function spawnSecretBonusVisual(secretType, col, row) {
  const world3D = fxCtx.world3D;
  if (!world3D || !world3D.entityGroup || !stageRuntime.secret) return null;
  const meta = SECRET_META[secretType];
  if (!meta) return null;

  // 多重出現防止のため既存メッシュがあれば先行解放
  removeSecretBonusVisual();

  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || 35;
  const wx = gridToWorldX(col, cols);
  const wz = gridToWorldZ(row, rows);

  const mesh = createSecretBonusMesh(meta.id);
  mesh.position.set(wx, 0, wz);
  world3D.entityGroup.add(mesh);

  const sec = stageRuntime.secret;
  sec.type = meta.id;
  sec.spawned = true;
  sec.col = col;
  sec.row = row;
  sec.x = wx;
  sec.z = wz;
  sec.mesh = mesh;
  secretSparkleTimer = 0.25;

  emitParticles(wx, 0.48, wz, meta.accentHex, 14, 5.0);
  emitParticles(wx, 0.48, wz, meta.iconHex, 10, 4.6);
  return mesh;
}

/**
 * シークレットボーナスの3Dメッシュをシーンから安全に除去・解放する
 */
export function removeSecretBonusVisual() {
  if (stageRuntime.secret && stageRuntime.secret.mesh) {
    removeMeshSafe(stageRuntime.secret.mesh);
    stageRuntime.secret.mesh = null;
  }
  secretSparkleTimer = 0;
}

/* ============================================================================
 * 5. マルチ敗者アイテムドロップ（ホスト権威呼び出し用・循環参照ゼロ）
 * ========================================================================== */

/**
 * 【マルチ対戦限定・ホスト権威呼び出し用】撃破されたプレイヤーの永続強化アイテム（火力・爆弾・スピード）を
 * 周囲の安全な空きマスへ最大3個までドロップする（循環参照ゼロ・ソロ時完全無動作）
 * @param {number} victimSlot 0..3
 * @returns {number} 実際にドロップされたアイテム個数（0..3）
 */
export function dropDefeatedPlayerItems(victimSlot) {
  if (gameState.mode !== 'multi' || gameState.phase !== 'playing') return 0;
  if (!fxCtx.spawnItemEntity) return 0;

  const s = clamp(Math.floor(safeFinite(victimSlot, 0)), 0, MAX_PLAYERS - 1);
  const victim = players[s];
  if (!victim) return 0;

  const dropTypes = [];
  let fireExtra = Math.max(0, Math.floor(safeFinite(victim.fireRange, FIRE_MIN)) - FIRE_MIN);
  let bombExtra = Math.max(0, Math.floor(safeFinite(victim.maxBombs, BOMB_MIN)) - BOMB_MIN);
  let hasSpeed = Boolean(victim.hasSpeedUp);

  // 最大3個をバランス良く抽出（スピード優先＋火力・爆弾交互）
  if (hasSpeed && dropTypes.length < 3) {
    dropTypes.push(ITEM_TYPES.SPEED);
    hasSpeed = false;
  }
  while (dropTypes.length < 3 && (fireExtra > 0 || bombExtra > 0)) {
    if (fireExtra > 0 && dropTypes.length < 3) {
      dropTypes.push(ITEM_TYPES.FIRE);
      fireExtra -= 1;
    }
    if (bombExtra > 0 && dropTypes.length < 3) {
      dropTypes.push(ITEM_TYPES.BOMB);
      bombExtra -= 1;
    }
  }

  // 二重ドロップ防止のため対象プレイヤーの永続強化値を初期値へクリア
  victim.fireRange = FIRE_MIN;
  victim.maxBombs = BOMB_MIN;
  victim.hasSpeedUp = false;

  if (dropTypes.length === 0) return 0;

  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || 19;
  const baseCol = clamp(Math.floor(safeFinite(victim.col, 1)), 1, cols - 2);
  const baseRow = clamp(Math.floor(safeFinite(victim.row, 1)), 1, rows - 2);
  const protectUntil = gameState.simTimeSec + 0.65;

  // 周囲空きセルから既存アイテム・生存爆弾と重複しない候補を選出
  const usedCellKeys = new Set();
  for (let i = 0; i < entities.items.length; i++) {
    const it = entities.items[i];
    if (it && !it.collected && !it.destroyed) {
      usedCellKeys.add(gridIndex(it.col, it.row, cols));
    }
  }
  for (let i = 0; i < entities.bombs.length; i++) {
    const b = entities.bombs[i];
    if (b && b.alive) {
      usedCellKeys.add(gridIndex(b.col, b.row, cols));
    }
  }

  let droppedCount = 0;
  for (let o = 0; o < _dropSearchOffsets.length && droppedCount < dropTypes.length; o++) {
    const c = baseCol + _dropSearchOffsets[o][0];
    const r = baseRow + _dropSearchOffsets[o][1];
    if (c <= 0 || c >= cols - 1 || r <= 0 || r >= rows - 1) continue;
    if (isHardWallCell(c, r, cols, rows)) continue;

    const idx = gridIndex(c, r, cols);
    if (stageRuntime.grid[idx] !== CELL_TYPE.EMPTY) continue;
    if (usedCellKeys.has(idx)) continue;

    const itemType = dropTypes[droppedCount];
    const spawned = fxCtx.spawnItemEntity(itemType, c, r, true, protectUntil);
    if (spawned) {
      usedCellKeys.add(idx);
      const meta = ITEM_META[itemType] || ITEM_META[ITEM_TYPES.FIRE];
      emitParticles(spawned.x, 0.35, spawned.z, meta.iconHex, 8, 4.0);
      droppedCount += 1;
    }
  }

  return droppedCount;
}

/* ============================================================================
 * 6. 時間ベース動的ビジュアル更新（120Hz 倍速防止：第5章 5.2 準拠）
 * ========================================================================== */

/**
 * 扉ドア板 0.18s 奥側スライド収納＆黄金 ▼ ガイド（案C）・正面固定アイテム＆シークレットパネルボビング・
 * 初代FC忠実ソフトレンガ3段階赤熱崩壊（0.32s）・敵やられ3拍子（0.32s白点滅→0.22s爆風晴れギョッ顔→0.12s縮小＆14粒放射）・
 * プレッシャーブロック予告＆落下・リモコンターゲットリング・プレイヤー発光オーラを秒ベースで滑らかに更新する
 * @param {number} dt 秒
 * @param {number} simTimeSec 仮想時計（秒）
 */
export function updateStageVisuals(dt, simTimeSec) {
  const world3D = fxCtx.world3D;
  if (!world3D) return;

  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  const t = safeFinite(simTimeSec, 0);

  // 1) 出口の扉（案C）：ドア板の 0.18s 奥側スライド収納→完全非表示／再封印時スライド復帰・黄金 ▼ ガイドボビング・控えめ光の粒
  if (world3D.doorMesh && world3D.doorMesh.visible) {
    const ud = world3D.doorMesh.userData || (world3D.doorMesh.userData = {});
    const refs = ud.doorRefs;
    const leafPivot = (refs && refs.leafPivot) || world3D.doorMesh.getObjectByName('door-leaf-pivot');
    const stairs = (refs && refs.stairs) || world3D.doorMesh.getObjectByName('door-stairs');
    const guide = (refs && refs.guide) || world3D.doorMesh.getObjectByName('door-guide');

    const isOpen = Boolean(stageRuntime.door.open);
    const targetProg = Number.isFinite(ud.targetOpenProgress)
      ? ud.targetOpenProgress
      : (isOpen ? 1 : 0);
    let curProg = Number.isFinite(ud.openProgress) ? ud.openProgress : targetProg;

    const slideStep = safeDt / DOOR_SLIDE_DURATION_SEC;
    if (curProg < targetProg) {
      curProg = Math.min(targetProg, curProg + slideStep);
    } else if (curProg > targetProg) {
      curProg = Math.max(targetProg, curProg - slideStep);
    }
    ud.openProgress = curProg;

    if (leafPivot) {
      leafPivot.rotation.x = 0;
      if (curProg >= 0.999 && targetProg >= 1) {
        // 開錠完了：ドア板を完全非表示にして視覚ノイズ 0%・100% 地下階段を露出
        leafPivot.visible = false;
        leafPivot.scale.set(1, 1, 0.01);
      } else {
        leafPivot.visible = true;
        const eased = curProg * curProg * (3 - 2 * curProg);
        const scaleZ = Math.max(0.01, 1.0 - eased);
        leafPivot.scale.set(1, 1, scaleZ);
      }
    }

    if (stairs && stairs.material && 'emissiveIntensity' in stairs.material) {
      if (isOpen) {
        stairs.material.emissiveIntensity = 0.14 + Math.sin(t * 3.4) * 0.04;
      } else if (stairs.material.emissiveIntensity !== 0) {
        stairs.material.emissiveIntensity = 0;
      }
    }

    if (guide) {
      guide.visible = isOpen;
      if (isOpen) {
        guide.position.y = DOOR_GUIDE_BASE_Y + Math.sin(t * 5.2) * DOOR_GUIDE_BOB_AMP;
      }
    }

    if (isOpen) {
      doorSparkleTimer -= safeDt;
      if (doorSparkleTimer <= 0) {
        doorSparkleTimer = DOOR_SPARKLE_INTERVAL_SEC;
        const dx = safeFinite(world3D.doorMesh.position.x, 0) + (Math.random() - 0.5) * 0.44;
        const dz = safeFinite(world3D.doorMesh.position.z, 0) + (Math.random() - 0.5) * 0.44;
        emitParticles(dx, 0.18, dz, 0xfef08a, 1, 1.6);
      }
    } else {
      doorSparkleTimer = 0;
    }
  }

  // 2) 露出済みアイテムパネル：正面見下ろし固定（回転なし）＋穏やか上下ボビング＆控えめ脈動
  for (let i = 0; i < entities.items.length; i++) {
    const it = entities.items[i];
    if (!it || !it.revealed || it.collected || it.destroyed || !it.mesh) continue;
    const itUd = it.mesh.userData || (it.mesh.userData = {});
    const icon = itUd.itemIconRef || (itUd.itemIconRef = it.mesh.getObjectByName('item-icon'));
    if (icon) {
      const isTemp = Boolean(it.mesh.userData && it.mesh.userData.isTemporaryItem);
      icon.rotation.y = 0;
      icon.position.y = 0.06 + Math.sin(t * 3.8 + it.id) * 0.045;
      const pulseSpeed = isTemp ? 6.8 : 4.2;
      const pulseAmp = isTemp ? 0.045 : 0.025;
      const s = 1.0 + Math.sin(t * pulseSpeed + it.id) * pulseAmp;
      icon.scale.set(s, 1.0, s);
    }
  }

  // 2.2) 出現済みシークレットボーナス6種パネル：正面見下ろし固定ボビング＆華やか脈動＆定期スパークル
  const sec = stageRuntime.secret;
  if (sec && sec.spawned && !sec.collected && sec.mesh) {
    const secUd = sec.mesh.userData || (sec.mesh.userData = {});
    const secIcon = secUd.secretIconRef || (secUd.secretIconRef = sec.mesh.getObjectByName('secret-icon'));
    if (secIcon) {
      secIcon.rotation.y = 0;
      secIcon.position.y = 0.08 + Math.sin(t * 4.6) * 0.055;
      const s = 1.0 + Math.sin(t * 7.4) * 0.05;
      secIcon.scale.set(s, 1.0, s);
    }
    secretSparkleTimer -= safeDt;
    if (secretSparkleTimer <= 0) {
      secretSparkleTimer = 0.34;
      const meta = SECRET_META[sec.type];
      const sparkHex = meta ? meta.accentHex : 0xfde047;
      const ox = (Math.random() - 0.5) * 0.55;
      const oz = (Math.random() - 0.5) * 0.55;
      emitParticles(sec.x + ox, 0.32, sec.z + oz, sparkHex, 1, 2.2);
    }
  }

  // 2.5) 初代FC忠実 ソフトブロック3段階赤熱崩壊アニメ更新（0.00〜0.12s 赤熱レンガ → 0.12〜0.24s 透過ドット破片散開 → 0.24〜0.32s 火の粉霧散）
  const shatterMat = crumblingBricks.length > 0 ? getSoftBrickShatterMaterial() : null;
  for (let i = crumblingBricks.length - 1; i >= 0; i--) {
    const cb = crumblingBricks[i];
    cb.life -= safeDt;
    if (cb.life <= 0) {
      cb.bodyMesh = null;
      if (cb.mesh) {
        if (cb.mesh.parent) cb.mesh.parent.remove(cb.mesh);
        disposeHierarchy(cb.mesh);
        cb.mesh = null;
      }
      swapRemoveAt(crumblingBricks, i);
      continue;
    }

    const elapsed = clamp(cb.maxLife - cb.life, 0, cb.maxLife);
    if (cb.mesh) {
      if (elapsed < BRICK_REDHOT_STAGE_SEC) {
        // 段階1（0.00〜0.12s）：真っ赤な3段赤熱レンガのまま微膨張（1.00→1.04）＆小振動（±0.025u）
        const u = clamp(elapsed / BRICK_REDHOT_STAGE_SEC, 0, 1);
        const vib = Math.sin(u * Math.PI * 5.0) * 0.025;
        const pop = 1.0 + u * 0.04;
        cb.mesh.position.set(cb.x + vib, 0, cb.z);
        cb.mesh.scale.set(pop, pop, pop);
      } else {
        // 段階2・3突入時に1回だけ透過ドット抜き破片マテリアル（alphaTest: 0.45）へ切替
        if (!cb.swappedShatter && cb.bodyMesh && shatterMat) {
          cb.bodyMesh.material = shatterMat;
          cb.swappedShatter = true;
        }

        if (elapsed < BRICK_SHATTER_STAGE_SEC) {
          // 段階2（0.12〜0.24s）：赤熱ドット破片がわずかに散開（sXZ 1.00→1.08, sY 1.00→0.72）し隙間から下のアイテム・扉が透けて見える
          const u = clamp((elapsed - BRICK_REDHOT_STAGE_SEC) / (BRICK_SHATTER_STAGE_SEC - BRICK_REDHOT_STAGE_SEC), 0, 1);
          const sXZ = 1.00 + u * 0.08;
          const sY = 1.00 - u * 0.28;
          cb.mesh.position.set(cb.x, 0, cb.z);
          cb.mesh.scale.set(sXZ, sY, sXZ);
        } else {
          // 段階3（0.24〜0.32s）：赤熱ドットが火の粉状にスッと縮小霧散（sXZ 1.08→0.55, sY 0.72→0.15）
          const stage3Dur = Math.max(0.01, cb.maxLife - BRICK_SHATTER_STAGE_SEC);
          const u = clamp((elapsed - BRICK_SHATTER_STAGE_SEC) / stage3Dur, 0, 1);
          const sXZ = Math.max(0.05, 1.08 - u * 0.53);
          const sY = Math.max(0.04, 0.72 - u * 0.57);
          cb.mesh.position.set(cb.x, 0, cb.z);
          cb.mesh.scale.set(sXZ, sY, sXZ);
        }
      }
    }
  }

  // 2.6) 敵やられ膨張ゼロ3拍子演出更新（拍1 0.32s: 白点滅＆微震え → 拍2 0.22s: 爆風晴れギョッ顔＆ぷるっと小揺れ → 拍3 0.12s: 縮小消滅＆14粒放射）
  const shockMat = dyingEnemyAnims.length > 0 ? getEnemyShockMaterial() : null;
  const holdEndSec = ENEMY_DEATH_HIT_SEC + ENEMY_DEATH_HOLD_SEC;

  for (let i = dyingEnemyAnims.length - 1; i >= 0; i--) {
    const de = dyingEnemyAnims[i];
    de.elapsed += safeDt;
    if (de.elapsed >= de.maxLife) {
      const ey = Math.max(0.35, de.startY + 0.44);
      emitParticles(de.startX, ey, de.startZ, de.colorHex || 0xf97316, 8, 5.4);
      emitParticles(de.startX, ey, de.startZ, 0xfef08a, 6, 4.6);
      if (de.bodyMesh && de.origBodyMat) {
        de.bodyMesh.material = de.origBodyMat;
      }
      de.bodyMesh = null;
      de.origBodyMat = null;
      if (de.mesh) {
        removeMeshSafe(de.mesh);
        de.mesh = null;
      }
      swapRemoveAt(dyingEnemyAnims, i);
      continue;
    }

    if (de.mesh) {
      de.mesh.rotation.set(0, 0, 0);

      if (de.elapsed < ENEMY_DEATH_HIT_SEC) {
        // 拍1（0.00〜0.32s）：正面＋+0.12u浮き＋微震え（±0.030u）＋enemy-body のみ 75ms 周期白点滅
        const liftU = clamp(de.elapsed / 0.08, 0, 1);
        const vibX = Math.sin(de.elapsed * 95.0) * 0.030;
        const vibZ = Math.cos(de.elapsed * 83.0) * 0.022;
        de.mesh.position.set(de.startX + vibX, de.startY + 0.12 * liftU, de.startZ + vibZ);
        de.mesh.scale.setScalar(de.baseScale);

        if (de.bodyMesh && de.origBodyMat && shockMat) {
          const flashOn = (Math.floor(de.elapsed / ENEMY_DEATH_FLASH_INTERVAL_SEC) % 2) === 0;
          de.bodyMesh.material = flashOn ? shockMat : de.origBodyMat;
        }
      } else if (de.elapsed < holdEndSec) {
        // 拍2（0.32〜0.54s）：元の体色へ戻し、爆風晴れ後の 1.65倍ギョッ顔見せ＆ぷるっと小揺れ（1.04 ⇔ 0.96）
        if (de.bodyMesh && de.origBodyMat && de.bodyMesh.material !== de.origBodyMat) {
          de.bodyMesh.material = de.origBodyMat;
        }
        const u = clamp((de.elapsed - ENEMY_DEATH_HIT_SEC) / ENEMY_DEATH_HOLD_SEC, 0, 1);
        const wobble = 1.0 + Math.sin(u * Math.PI * 4.0) * 0.04;
        de.mesh.position.set(de.startX, de.startY + 0.12, de.startZ);
        de.mesh.scale.setScalar(de.baseScale * wobble);
      } else {
        // 拍3（0.54〜0.66s）：膨張ゼロのままその場でキュッと縮小消滅（1.0 → 0.15）
        if (de.bodyMesh && de.origBodyMat && de.bodyMesh.material !== de.origBodyMat) {
          de.bodyMesh.material = de.origBodyMat;
        }
        const u = clamp((de.elapsed - holdEndSec) / ENEMY_DEATH_VANISH_SEC, 0, 1);
        const shrink = Math.max(0.15, 1.0 - u * 0.85);
        de.mesh.position.set(de.startX, de.startY + 0.12, de.startZ);
        de.mesh.scale.setScalar(de.baseScale * shrink);
      }
    }
  }

  // 2.7) マルチ・サドンデス 赤警告枠の高速脈動＆落下プレッシャーブロック着地アニメ更新
  if (pressureWarningsMap.size > 0) {
    const warnPulse = 0.92 + Math.abs(Math.sin(t * 16.0)) * 0.10;
    const warnVisible = (Math.floor(t * 14.0) % 2) === 0;
    pressureWarningsMap.forEach((warnMesh) => {
      if (!warnMesh) return;
      warnMesh.visible = warnVisible;
      warnMesh.scale.set(warnPulse, 1.0, warnPulse);
    });
  }

  for (let i = fallingPressureBlocks.length - 1; i >= 0; i--) {
    const fb = fallingPressureBlocks[i];
    fb.elapsed += safeDt;
    const u = clamp(fb.elapsed / Math.max(0.01, fb.duration), 0, 1);
    if (fb.mesh) {
      // 重力加速落下（ease-in 2乗）でドスンと着地
      fb.mesh.position.y = PRESSURE_DROP_START_Y * (1.0 - u * u);
    }
    if (u >= 1.0) {
      if (fb.mesh) {
        fb.mesh.position.y = 0;
      }
      emitParticles(fb.x, 0.22, fb.z, fb.wallHex, 6, 3.6);
      swapRemoveAt(fallingPressureBlocks, i);
    }
  }

  // 3) リモコン所持時の「次にBボタンで起爆される爆弾」シアン・ターゲットリング追従（最小 b.id FIFO 一致・スロット不変ローカル自機基準）
  const targetRing = world3D.remoteTargetRing;
  if (targetRing) {
    const lp = resolveLocalPlayer();
    let nextRemoteBomb = null;
    if (gameState.phase === 'playing' && lp && lp.alive && !lp.isDead && lp.hasRemote) {
      let minId = Infinity;
      for (let i = 0; i < entities.bombs.length; i++) {
        const b = entities.bombs[i];
        if (!b || !b.alive || b.ownerSlot !== lp.slot || b.remoteDetonated || b.isPredicted) continue;
        if (b.id < minId) {
          minId = b.id;
          nextRemoteBomb = b;
        }
      }
    }
    if (nextRemoteBomb) {
      targetRing.visible = true;
      const pulse = 0.94 + Math.sin(t * 10.0) * 0.08;
      targetRing.position.set(nextRemoteBomb.x, 0.08, nextRemoteBomb.z);
      targetRing.rotation.y = t * 3.0;
      targetRing.scale.set(pulse, 1.0, pulse);
    } else {
      targetRing.visible = false;
    }
  }

  // 4) プレイヤー発光オーラ（パーフェクトマン／ボーナス無敵／ファイヤーマン／デバッグGOD MODE）
  const godMode = isDebugGodModeActive();
  for (let s = 0; s < MAX_PLAYERS; s++) {
    const p = players[s];
    const aura = world3D.playerAuras[s];
    if (!p || !aura) continue;

    if (!p.active || p.isDead) {
      aura.visible = false;
      continue;
    }

    const isPerfect = p.perfectTimer > 0 || gameState.isBonusStage;
    const isFireMan = Boolean(p.hasFireMan);
    const isGod = s === 0 && godMode;

    if (isPerfect) {
      const isWarn = !gameState.isBonusStage && p.perfectTimer <= PERFECT_MAN_WARN_SEC;
      aura.material = getAuraMaterial('perfect');
      aura.visible = isWarn ? (Math.floor(p.perfectTimer * 12) % 2 === 0) : true;
      aura.rotation.y += safeDt * 4.2;
      aura.rotation.x += safeDt * 2.2;
    } else if (isFireMan) {
      aura.material = getAuraMaterial('fireman');
      aura.visible = true;
      aura.rotation.y += safeDt * 2.6;
      aura.rotation.x = 0;
    } else if (isGod) {
      aura.material = getAuraMaterial('god');
      aura.visible = true;
      aura.rotation.y += safeDt * 2.2;
      aura.rotation.x = 0;
    } else {
      aura.visible = false;
    }
  }
}