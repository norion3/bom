/**
 * world.js
 * @version v2.2 (Slot-Invariant Local Player Shadow & Remote Target Ring Tracking Fix - Phase V5)
 * @changes
 *   - 循環参照ゼロの resolveLocalPlayer()（world_state.js の players から p.isLocal === true を O(4) 解決、未検出時は player フォールバック）を追加
 *   - updateShadowCameraFollow() のシャドウカメラ追従中心および updateStageVisuals() 内のリモコン次起爆ターゲットリング参照対象を Slot 0 固定の player（ownerSlot === 0）から resolveLocalPlayer()（lp.slot）へ修正し、マルチプレイ時のゲスト（Slot 1〜3）でも影とターゲットリングが正確に自機基準で動作するよう改善
 *   - 上記以外の3Dシーン・InstancedMesh・4色ロボ・O(1)プール・地形・エンティティスポナー・WebGLコンテキストロスト非破壊再構築は v2.1 のまま 100% 維持
 *
 * @history
 *   - v2.1 (Phase U3): materials.js (v2.1) の configureBlastMeshVariant() と連動し、acquireBlastMesh(wx, wz, dirIdx, isEnd)・clearBlasts()・releaseBlastMesh()・rebuildStageAfterContextRestore() を3種十字爆風バリアントへ整合
 *   - v2.0 (Phase 8): 縦型スクロールボンバーマン用 3Dグリッドワールド・InstancedMesh・無改造 robo_model.glb 4色構築・全確保配列基準 O(1) 粒子(96)/爆風(64)/爆弾(24)プール・WebGL コンテキストロスト非破壊再構築を実装
 *
 * Tier 2 機構モジュール：3Dワールド構築・ステージ切替・4色ロボ管理・O(1)プール＆エンティティ生成
 */

import {
  ROBOT_GLTF_URL,
  CAMERA_FOV,
  MAX_DPR,
  MAX_PLAYERS,
  ROBOT_MODEL_SCALE,
  TILE_SIZE,
  CELL_TYPE,
  MAX_PARTICLES,
  MAX_BLAST_POOL,
  MAX_BOMB_POOL,
  ENEMY_META,
  ENEMY_BASE_FLOAT_Y,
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
  viewportState,
  entities,
  isDebugGodModeActive,
  swapRemoveAt
} from './world_state.js?v=1';

import {
  THREE,
  getSharedBoxGeo,
  getSharedStandardMat,
  getSharedBasicMat,
  disposeHierarchy,
  getParticleGeometry,
  getParticleMaterial,
  createBombMesh,
  getBombBodyMaterial,
  createRemoteTargetRingMesh,
  createBlastMesh,
  configureBlastMeshVariant,
  createSoftBrickMesh,
  createDoorMesh,
  applyDoorVisualState,
  createEnemyMesh,
  createItemMesh,
  createPlayerAuraMesh,
  getAuraMaterial,
  createFallbackRobot,
  tintRobotModel,
  applyRobotColor,
  AnimController
} from './materials.js?v=1';

import { GLTFLoader } from 'https://esm.sh/three@0.160.0/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'https://esm.sh/three@0.160.0/examples/jsm/environments/RoomEnvironment.js';
import * as SkeletonUtils from 'https://esm.sh/three@0.160.0/examples/jsm/utils/SkeletonUtils.js';

/* ============================================================================
 * 1. 共有 3D ワールド参照（単一オブジェクトへ集約・他モジュールから安全参照）
 * ========================================================================== */

export const world3D = {
  scene: null,
  camera: null,
  renderer: null,
  containerEl: null,
  dirLight: null,
  pmremGenerator: null,
  envRenderTarget: null,
  envTexture: null,

  /** ルートシーングループ */
  stageGroup: null,
  entityGroup: null,
  bombPoolGroup: null,
  blastPoolGroup: null,
  particleGroup: null,

  /** 4色プレイヤーロボット配列（Stage A はスロット0のみ表示、Stage B で最大4体同時表示） */
  playerGroups: [null, null, null, null],
  playerAnims: [null, null, null, null],
  playerAuras: [null, null, null, null],
  playerModels: [null, null, null, null],

  /** ローカル自機（スロット0）ショートカット参照 */
  playerGroup: null,
  playerAnim: null,
  playerAura: null,

  /** ロード済み GLTF キャッシュ（コンテキスト復帰・フォールバック兼用） */
  cachedGltf: null,

  /** ステージ動的ビジュアル参照 */
  softBrickMap: new Map(), // cellIdx -> THREE.Group
  doorMesh: null,
  remoteTargetRing: null
};

let isWorldInitialized = false;
let contextLostCallback = null;
let contextRestoredCallback = null;

/** InstancedMesh 行列生成用の事前確保ダミーオブジェクト（ゼロアロケーション） */
const _instDummy = new THREE.Object3D();

/** シャドウマップ（1024x1024・範囲 20x20）の1テクセル刻み幅（影泳ぎ防止） */
const SHADOW_RANGE = 20;
const SHADOW_TEXEL = SHADOW_RANGE / 1024;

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

/* ============================================================================
 * 2. 全確保配列基準の冪等 O(1) メッシュプール（粒子96・爆風64・爆弾24）
 *    ※第5章 5.1 厳守：全クリア時は論理配列ではなく allMeshes 全件を走査して
 *      強制非表示＋Free List 全件再構築（残留ゴミ・プール目減りを物理根絶）
 * ========================================================================== */

const particleAllMeshes = [];
const particleFreeList = [];

const blastAllMeshes = [];
const blastFreeList = [];

const bombAllMeshes = [];
const bombFreeList = [];

/**
 * パーティクル(96)・爆風(64)・爆弾(24)の事前確保プールを一括初期化（初回起動時のみ生成）
 */
function initAllMeshPools() {
  // 1) パーティクルプール（96）
  particleAllMeshes.length = 0;
  particleFreeList.length = 0;
  if (world3D.particleGroup) {
    const pGeo = getParticleGeometry();
    const pMat = getParticleMaterial(0xfbbf24);
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const m = new THREE.Mesh(pGeo, pMat);
      m.visible = false;
      world3D.particleGroup.add(m);
      particleAllMeshes.push(m);
      particleFreeList.push(m);
    }
  }

  // 2) 爆風プール（64）
  blastAllMeshes.length = 0;
  blastFreeList.length = 0;
  if (world3D.blastPoolGroup) {
    for (let i = 0; i < MAX_BLAST_POOL; i++) {
      const g = createBlastMesh();
      g.visible = false;
      world3D.blastPoolGroup.add(g);
      blastAllMeshes.push(g);
      blastFreeList.push(g);
    }
  }

  // 3) 爆弾プール（24）
  bombAllMeshes.length = 0;
  bombFreeList.length = 0;
  if (world3D.bombPoolGroup) {
    for (let i = 0; i < MAX_BOMB_POOL; i++) {
      const g = createBombMesh();
      g.visible = false;
      world3D.bombPoolGroup.add(g);
      bombAllMeshes.push(g);
      bombFreeList.push(g);
    }
  }
}

/**
 * 全96個の事前確保パーティクルメッシュを強制非表示化し空きプールを完全再構築（冪等クリア）
 */
export function clearParticles() {
  for (let i = 0; i < entities.particles.length; i++) {
    const p = entities.particles[i];
    if (p && typeof p === 'object' && 'mesh' in p) {
      p.mesh = null;
    }
  }
  entities.particles.length = 0;

  particleFreeList.length = 0;
  for (let i = 0; i < particleAllMeshes.length; i++) {
    const m = particleAllMeshes[i];
    if (!m) continue;
    m.visible = false;
    particleFreeList.push(m);
  }
}

/**
 * 全64個の事前確保爆風メッシュを強制非表示化し空きプールを完全再構築（冪等クリア）
 */
export function clearBlasts() {
  for (let i = 0; i < entities.blasts.length; i++) {
    const bl = entities.blasts[i];
    if (bl && typeof bl === 'object' && 'mesh' in bl) {
      bl.mesh = null;
    }
  }

  blastFreeList.length = 0;
  for (let i = 0; i < blastAllMeshes.length; i++) {
    const g = blastAllMeshes[i];
    if (!g) continue;
    g.visible = false;
    configureBlastMeshVariant(g, -1, false);
    blastFreeList.push(g);
  }
}

/**
 * 全24個の事前確保爆弾メッシュを強制非表示化し空きプールを完全再構築（冪等クリア）
 */
export function clearBombs() {
  for (let i = 0; i < entities.bombs.length; i++) {
    const b = entities.bombs[i];
    if (b && typeof b === 'object' && 'mesh' in b) {
      b.mesh = null;
    }
  }

  const normalMat = getBombBodyMaterial(false);
  bombFreeList.length = 0;
  for (let i = 0; i < bombAllMeshes.length; i++) {
    const g = bombAllMeshes[i];
    if (!g) continue;
    g.visible = false;
    g.scale.set(1, 1, 1);
    const body = g.getObjectByName('bomb-body');
    if (body) body.material = normalMat;
    bombFreeList.push(g);
  }
}

/**
 * 爆弾プールから O(1) で1メッシュ借り出す
 * @param {number} wx
 * @param {number} wz
 * @returns {THREE.Group|null}
 */
export function acquireBombMesh(wx, wz) {
  const g = bombFreeList.pop() || null;
  if (!g) return null;
  const body = g.getObjectByName('bomb-body');
  if (body) body.material = getBombBodyMaterial(false);
  g.position.set(safeFinite(wx, 0), 0, safeFinite(wz, 0));
  g.rotation.set(0, 0, 0);
  g.scale.set(1, 1, 1);
  g.visible = true;
  return g;
}

/**
 * 爆弾メッシュを安全にプールへ返却（重複返却ガード付）
 * @param {THREE.Group|null} mesh
 */
export function releaseBombMesh(mesh) {
  if (!mesh) return;
  mesh.visible = false;
  mesh.scale.set(1, 1, 1);
  const body = mesh.getObjectByName('bomb-body');
  if (body) body.material = getBombBodyMaterial(false);
  if (!bombFreeList.includes(mesh)) {
    bombFreeList.push(mesh);
  }
}

/**
 * 爆風プールから O(1) で1メッシュ借り出し、形状（中心／中間／先端）と向きを設定する
 * @param {number} wx
 * @param {number} wz
 * @param {number} [dirIdx=-1] -1:中心 / 0:上 / 1:下 / 2:左 / 3:右
 * @param {boolean} [isEnd=false] 爆風先端セルの場合 true
 * @returns {THREE.Group|null}
 */
export function acquireBlastMesh(wx, wz, dirIdx = -1, isEnd = false) {
  const g = blastFreeList.pop() || null;
  if (!g) return null;
  g.position.set(safeFinite(wx, 0), 0, safeFinite(wz, 0));
  configureBlastMeshVariant(g, dirIdx, isEnd);
  g.visible = true;
  return g;
}

/**
 * 爆風メッシュを安全にプールへ返却（重複返却ガード・バリアント初期化付）
 * @param {THREE.Group|null} mesh
 */
export function releaseBlastMesh(mesh) {
  if (!mesh) return;
  mesh.visible = false;
  configureBlastMeshVariant(mesh, -1, false);
  if (!blastFreeList.includes(mesh)) {
    blastFreeList.push(mesh);
  }
}

/**
 * パーティクルを O(1) プールから放出（ゼロメッシュ新規生成）
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @param {number} colorHex
 * @param {number} [count=10]
 * @param {number} [speed=4.6]
 */
export function spawnParticles(x, y, z, colorHex, count = 10, speed = 4.6) {
  if (!world3D.particleGroup) return;
  const sx = safeFinite(x, 0);
  const sy = safeFinite(y, 0.35);
  const sz = safeFinite(z, 0);
  const spdBase = Math.max(0.5, safeFinite(speed, 4.6));
  const mat = getParticleMaterial(colorHex);
  const spawnNum = Math.min(Math.max(1, Math.floor(count)), particleFreeList.length);

  for (let i = 0; i < spawnNum; i++) {
    const mesh = particleFreeList.pop();
    if (!mesh) break;

    mesh.material = mat;
    mesh.position.set(sx, sy, sz);
    mesh.rotation.set(0, 0, 0);
    mesh.scale.setScalar(1);
    mesh.visible = true;

    const angle = Math.random() * Math.PI * 2;
    const spd = (0.35 + Math.random() * 0.85) * spdBase;
    const maxLife = 0.34 + Math.random() * 0.26;

    entities.particles.push({
      mesh,
      vx: Math.cos(angle) * spd,
      vy: 2.2 + Math.random() * spd * 0.85,
      vz: Math.sin(angle) * spd,
      life: maxLife,
      maxLife
    });
  }
}

/**
 * 全パーティクルをステップ更新し、寿命切れを O(1) スワップ削除でプール返却
 * @param {number} dt 秒
 */
export function updateParticles(dt) {
  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  if (safeDt <= 0 || entities.particles.length === 0) return;

  for (let i = entities.particles.length - 1; i >= 0; i--) {
    const p = entities.particles[i];
    p.life -= safeDt;
    if (p.life <= 0) {
      if (p.mesh) {
        p.mesh.visible = false;
        particleFreeList.push(p.mesh);
      }
      swapRemoveAt(entities.particles, i);
      continue;
    }

    p.vy -= 15.0 * safeDt;
    const m = p.mesh;
    if (m) {
      m.position.x += p.vx * safeDt;
      m.position.y = Math.max(0.05, m.position.y + p.vy * safeDt);
      m.position.z += p.vz * safeDt;
      m.rotation.x += safeDt * 9.0;
      m.rotation.y += safeDt * 7.0;
      const s = Math.max(0.02, p.life / p.maxLife);
      m.scale.setScalar(s);
    }
  }
}

/* ============================================================================
 * 3. Three.js シーン・ライティング・WebGLコンテキストロスト防護（第4章 4.1）
 * ========================================================================== */

/**
 * 環境マップ（RoomEnvironment）を安全に構築・適用（旧 PMREM / WebGLRenderTarget を確実に dispose）
 */
function buildSceneEnvironment() {
  if (!world3D.renderer || !world3D.scene) return;
  try {
    if (world3D.envRenderTarget) {
      world3D.envRenderTarget.dispose();
      world3D.envRenderTarget = null;
      world3D.envTexture = null;
    } else if (world3D.envTexture) {
      world3D.envTexture.dispose();
      world3D.envTexture = null;
    }
    if (world3D.pmremGenerator) {
      world3D.pmremGenerator.dispose();
      world3D.pmremGenerator = null;
    }
    const pmrem = new THREE.PMREMGenerator(world3D.renderer);
    const roomEnv = new RoomEnvironment();
    const rt = pmrem.fromScene(roomEnv, 0.04);
    world3D.pmremGenerator = pmrem;
    world3D.envRenderTarget = rt;
    world3D.envTexture = rt.texture;
    world3D.scene.environment = rt.texture;
    roomEnv.dispose();
  } catch (err) {
    console.warn('[World] RoomEnvironment skipped:', err);
  }
}

/**
 * Three.js ワールドを一括初期化してコンテナへ Canvas をマウント
 * @param {HTMLElement} containerEl
 * @param {{onContextLost?: () => void, onContextRestored?: () => void}} [callbacks]
 * @returns {typeof world3D}
 */
export function initWorld(containerEl, callbacks = {}) {
  if (isWorldInitialized) return world3D;
  isWorldInitialized = true;

  world3D.containerEl = containerEl;
  contextLostCallback = typeof callbacks.onContextLost === 'function' ? callbacks.onContextLost : null;
  contextRestoredCallback = typeof callbacks.onContextRestored === 'function' ? callbacks.onContextRestored : null;

  const w = Math.max(1, viewportState.w || window.innerWidth || 390);
  const h = Math.max(1, viewportState.h || window.innerHeight || 844);
  const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b1a16);
  scene.fog = new THREE.Fog(0x0b1a16, 36, 86);

  const camera = new THREE.PerspectiveCamera(CAMERA_FOV, w / Math.max(1, h), 0.1, 140);
  camera.position.set(0, 18, 12);
  camera.lookAt(0, 0, 5);

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
    alpha: false
  });
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.id = 'game-canvas';

  if (containerEl) {
    containerEl.innerHTML = '';
    containerEl.appendChild(renderer.domElement);
  }

  // ライティング（見下ろし盤面の立体感・ロボットの可愛さ・アイテム視認性が際立つ3点構成）
  const hemiLight = new THREE.HemisphereLight(0xe0f2fe, 0x1e293b, 1.35);
  scene.add(hemiLight);

  const dirLight = new THREE.DirectionalLight(0xffffff, 2.05);
  dirLight.position.set(6, 18, 9);
  dirLight.castShadow = true;
  dirLight.shadow.mapSize.set(1024, 1024);
  const halfRange = SHADOW_RANGE * 0.5;
  dirLight.shadow.camera.left = -halfRange;
  dirLight.shadow.camera.right = halfRange;
  dirLight.shadow.camera.top = halfRange;
  dirLight.shadow.camera.bottom = -halfRange;
  dirLight.shadow.camera.near = 2;
  dirLight.shadow.camera.far = 42;
  dirLight.shadow.bias = -0.0005;
  scene.add(dirLight);
  scene.add(dirLight.target);

  const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.72);
  rimLight.position.set(-8, 12, -10);
  scene.add(rimLight);

  // 構造グループ生成
  const stageGroup = new THREE.Group();
  const entityGroup = new THREE.Group();
  const bombPoolGroup = new THREE.Group();
  const blastPoolGroup = new THREE.Group();
  const particleGroup = new THREE.Group();

  scene.add(stageGroup);
  scene.add(entityGroup);
  scene.add(bombPoolGroup);
  scene.add(blastPoolGroup);
  scene.add(particleGroup);

  // 4スロット分プレイヤーグループ生成
  for (let s = 0; s < MAX_PLAYERS; s++) {
    const pg = new THREE.Group();
    pg.visible = s === 0;
    scene.add(pg);
    world3D.playerGroups[s] = pg;
  }
  world3D.playerGroup = world3D.playerGroups[0];

  // リモコン次起爆ターゲットリング（常設1個）
  const targetRing = createRemoteTargetRingMesh();
  scene.add(targetRing);
  world3D.remoteTargetRing = targetRing;

  world3D.scene = scene;
  world3D.camera = camera;
  world3D.renderer = renderer;
  world3D.dirLight = dirLight;
  world3D.stageGroup = stageGroup;
  world3D.entityGroup = entityGroup;
  world3D.bombPoolGroup = bombPoolGroup;
  world3D.blastPoolGroup = blastPoolGroup;
  world3D.particleGroup = particleGroup;

  buildSceneEnvironment();
  initAllMeshPools();

  // WebGL コンテキストロスト防護（第4章 4.1：iOS バックグラウンド復帰時の黒画面対策）
  const canvasEl = renderer.domElement;
  canvasEl.addEventListener('webglcontextlost', (e) => {
    if (e && typeof e.preventDefault === 'function') {
      e.preventDefault();
    }
    gameState.isContextLost = true;
    console.warn('[World] WebGL context lost detected.');
    if (contextLostCallback) contextLostCallback();
  }, false);

  canvasEl.addEventListener('webglcontextrestored', () => {
    gameState.isContextLost = false;
    console.info('[World] WebGL context restored. Rebuilding environment & meshes.');
    buildSceneEnvironment();
    if (contextRestoredCallback) {
      contextRestoredCallback();
    } else if (stageRuntime.stageDef) {
      rebuildStageAfterContextRestore();
    }
  }, false);

  return world3D;
}

/**
 * DirectionalLight のシャドウカメラをローカル自機周辺（X-Z 平面・スロット不変）へ毎フレーム追従させる（第5章 5.3）
 * 1テクセル幅（SHADOW_TEXEL）刻みへスナップ丸めすることで縦スクロール時の影泳ぎを完全防止
 */
export function updateShadowCameraFollow() {
  const light = world3D.dirLight;
  if (!light) return;
  const lp = resolveLocalPlayer();
  const px = Math.round(safeFinite(lp.x, 0) / SHADOW_TEXEL) * SHADOW_TEXEL;
  const pz = Math.round(safeFinite(lp.z, 0) / SHADOW_TEXEL) * SHADOW_TEXEL;
  light.position.set(px + 6.0, 18.0, pz + 8.5);
  light.target.position.set(px, 0, pz);
  light.target.updateMatrixWorld();
}

/**
 * 1フレーム分の 3D シーン描画を実行（コンテキストロスト時は安全スキップ）
 */
export function renderScene() {
  if (gameState.isContextLost) return;
  if (!world3D.renderer || !world3D.scene || !world3D.camera) return;
  try {
    world3D.renderer.render(world3D.scene, world3D.camera);
  } catch (err) {
    console.warn('[World] Render error:', err);
  }
}

/* ============================================================================
 * 4. 無改造 robo_model.glb 4色構築 ＆ 非同期ロード（8.5秒タイムアウト保証）
 * ========================================================================== */

/**
 * 全4スロット分のロボットモデルを構築（無改造 robo_model.glb・Root_Scene 0.35正規化・scale 0.22）
 * @param {object|null} gltf
 */
export function setupCharactersFromGltf(gltf) {
  world3D.cachedGltf = gltf || null;

  // Root_Scene の 0.35 焼き込みスケールを (1, 1, 1) へ1回正規化
  if (gltf && gltf.scene) {
    const rootSceneNode = gltf.scene.getObjectByName('Root_Scene');
    if (rootSceneNode) {
      rootSceneNode.scale.set(1, 1, 1);
      gltf.scene.updateMatrixWorld(true);
    }
  }

  for (let s = 0; s < MAX_PLAYERS; s++) {
    const pg = world3D.playerGroups[s];
    if (!pg) continue;

    if (world3D.playerAnims[s]) {
      world3D.playerAnims[s].dispose();
      world3D.playerAnims[s] = null;
    }
    disposeHierarchy(pg);
    pg.clear();

    const colorIdx = players[s] ? players[s].colorIdx : s;
    let model = null;

    if (gltf && gltf.scene) {
      model = SkeletonUtils.clone(gltf.scene);
      model.scale.setScalar(ROBOT_MODEL_SCALE);
      tintRobotModel(model, colorIdx);
      pg.add(model);

      const anim = new AnimController(model, gltf.animations || []);
      anim.play('Idle', { force: true });
      world3D.playerAnims[s] = anim;
    } else {
      model = createFallbackRobot(colorIdx);
      model.scale.setScalar(ROBOT_MODEL_SCALE);
      pg.add(model);
      world3D.playerAnims[s] = null;
    }

    world3D.playerModels[s] = model;

    const aura = createPlayerAuraMesh();
    pg.add(aura);
    world3D.playerAuras[s] = aura;
    pg.visible = Boolean(players[s] && players[s].active && !players[s].isDead);
  }

  // ローカル自機ショートカット同期
  world3D.playerGroup = world3D.playerGroups[0];
  world3D.playerAnim = world3D.playerAnims[0];
  world3D.playerAura = world3D.playerAuras[0];
}

/**
 * 指定スロットのロボット色をメニュー着せ替え時にゼロGCでインプレース変更
 * @param {number} slot 0..3
 * @param {number} colorIdx 0..3
 */
export function setPlayerRobotColor(slot, colorIdx) {
  const s = clamp(Math.floor(safeFinite(slot, 0)), 0, MAX_PLAYERS - 1);
  const cIdx = clamp(Math.floor(safeFinite(colorIdx, 0)), 0, 3);
  if (players[s]) {
    players[s].colorIdx = cIdx;
  }
  const model = world3D.playerModels[s];
  if (model) {
    applyRobotColor(model, cIdx);
  }
}

/**
 * GLTF ロボットモデルを非同期ロード（8.5秒タイムアウト＋フォールバック完全保護）
 * @param {(usedFallback: boolean) => void} onComplete
 */
export function loadRobotCharacters(onComplete) {
  let finished = false;
  const finishOnce = (gltf, usedFallback) => {
    if (finished) return;
    finished = true;
    window.clearTimeout(fallbackTimer);
    setupCharactersFromGltf(gltf);
    if (typeof onComplete === 'function') {
      onComplete(usedFallback);
    }
  };

  const fallbackTimer = window.setTimeout(() => {
    console.warn('[World] GLTF load timeout, using fallback robot.');
    finishOnce(null, true);
  }, 8500);

  try {
    const loader = new GLTFLoader();
    loader.load(
      ROBOT_GLTF_URL,
      (gltf) => finishOnce(gltf, false),
      undefined,
      (err) => {
        console.warn('[World] GLTF load failed, using fallback robot:', err);
        finishOnce(null, true);
      }
    );
  } catch (err) {
    console.warn('[World] GLTF loader exception, using fallback robot:', err);
    finishOnce(null, true);
  }
}

/**
 * 全アクティブプレイヤーロボットのアニメーションミキサー＆モーフを更新
 * @param {number} dt 秒
 */
export function updateCharacterAnimations(dt) {
  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  for (let s = 0; s < MAX_PLAYERS; s++) {
    const anim = world3D.playerAnims[s];
    if (anim && players[s] && players[s].active) {
      anim.update(safeDt);
    }
  }
}

/**
 * 全アクティブプレイヤーの3Dトランスフォームと初期モーションを即時同期
 */
export function syncInitialCharacterTransforms() {
  for (let s = 0; s < MAX_PLAYERS; s++) {
    const p = players[s];
    const pg = world3D.playerGroups[s];
    const aura = world3D.playerAuras[s];
    const anim = world3D.playerAnims[s];

    if (!p || !pg) continue;
    pg.visible = Boolean(p.active && !p.isDead);
    pg.position.set(safeFinite(p.x, 0), safeFinite(p.y, 0), safeFinite(p.z, 0));
    pg.rotation.set(0, safeFinite(p.rotY, Math.PI), 0);
    if (aura) aura.visible = false;
    if (anim) {
      anim.resetMorphs();
      anim.play('Idle', { force: true });
    }
  }
}

/* ============================================================================
 * 5. 縦型スクロール迷路 3D 地形構築（InstancedMesh バッチ＋ソフトレンガ＋扉）
 * ========================================================================== */

/**
 * 既存のステージ地形・エンティティ・3種プールをすべて安全解放（冪等クリア）
 */
export function clearStageWorld() {
  clearParticles();
  clearBlasts();
  clearBombs();

  if (world3D.remoteTargetRing) {
    world3D.remoteTargetRing.visible = false;
  }

  if (world3D.entityGroup) {
    disposeHierarchy(world3D.entityGroup);
    world3D.entityGroup.clear();
  }
  if (world3D.stageGroup) {
    disposeHierarchy(world3D.stageGroup);
    world3D.stageGroup.clear();
  }

  world3D.softBrickMap.clear();
  world3D.doorMesh = null;
}

/**
 * 現在の stageRuntime（grid / cols / rows / stageDef / door）から 3D 地形を一括構築する
 * - 静的床（チェッカー2色）とハードウォール（外周壁＋格子柱）は InstancedMesh(frustumCulled=false) で極限省ドローコール
 * - ソフトレンガは破壊時に個別消去するため softBrickMap で個別管理
 */
export function buildStageWorld() {
  if (!world3D.stageGroup || !world3D.scene) return;
  const stageDef = stageRuntime.stageDef;
  if (!stageDef) return;

  clearStageWorld();

  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || 25;
  const theme = stageDef.theme || {
    bgHex: 0x0b1a16,
    floorA: 0x164e3f,
    floorB: 0x134436,
    wallHex: 0x64748b,
    brickHex: 0xb45309
  };

  // 1) 背景色＆霧色（テーマ準拠のフラット暗色）
  world3D.scene.background.setHex(theme.bgHex);
  if (world3D.scene.fog) {
    world3D.scene.fog.color.setHex(theme.bgHex);
  }

  // 2) 外周周囲のフラット背景プレート（MeshBasicMaterial({ fog: false }) で IBL 色ムラ完全防止：第5章 5.3）
  const boardW = cols * TILE_SIZE;
  const boardD = rows * TILE_SIZE;
  const bgPlaneMat = getSharedBasicMat(`board_bg_flat_${theme.bgHex}`, {
    color: theme.bgHex,
    fog: false
  });
  const bgPlate = new THREE.Mesh(getSharedBoxGeo(boardW + 24, 0.2, boardD + 24), bgPlaneMat);
  bgPlate.position.set(0, -0.32, 0);
  world3D.stageGroup.add(bgPlate);

  // 3) 盤面ベース土台（枠縁の引き締め）
  const underBaseMat = getSharedStandardMat('board_under_base', {
    color: 0x0f172a,
    roughness: 0.85,
    metalness: 0.25
  });
  const underBase = new THREE.Mesh(getSharedBoxGeo(boardW + 0.36, 0.28, boardD + 0.36), underBaseMat);
  underBase.position.set(0, -0.15, 0);
  underBase.receiveShadow = true;
  world3D.stageGroup.add(underBase);

  // 4) チェッカー床タイル ＆ ハードウォール（外周壁＋格子柱）を InstancedMesh 収集
  const floorAPositions = [];
  const floorBPositions = [];
  const wallPositions = [];

  for (let r = 0; r < rows; r++) {
    const wz = gridToWorldZ(r, rows);
    for (let c = 0; c < cols; c++) {
      const wx = gridToWorldX(c, cols);
      if ((c + r) % 2 === 0) {
        floorAPositions.push(wx, wz);
      } else {
        floorBPositions.push(wx, wz);
      }

      const cell = stageRuntime.grid[gridIndex(c, r, cols)];
      if (cell === CELL_TYPE.HARD_WALL || isHardWallCell(c, r, cols, rows)) {
        wallPositions.push(wx, wz);
      } else if (cell === CELL_TYPE.SOFT_BRICK) {
        const brick = createSoftBrickMesh(theme.brickHex);
        brick.position.set(wx, 0, wz);
        world3D.stageGroup.add(brick);
        world3D.softBrickMap.set(gridIndex(c, r, cols), brick);
      }
    }
  }

  // 4a) チェッカー床 InstancedMesh×2（frustumCulled = false）
  const tileGeo = getSharedBoxGeo(TILE_SIZE * 0.99, 0.08, TILE_SIZE * 0.99);
  const floorAMat = getSharedStandardMat(`floor_a_${theme.floorA}`, {
    color: theme.floorA,
    roughness: 0.78,
    metalness: 0.08
  });
  const floorBMat = getSharedStandardMat(`floor_b_${theme.floorB}`, {
    color: theme.floorB,
    roughness: 0.80,
    metalness: 0.08
  });

  const buildFloorInstances = (posArr, mat) => {
    const count = posArr.length / 2;
    if (count <= 0) return;
    const inst = new THREE.InstancedMesh(tileGeo, mat, count);
    inst.receiveShadow = true;
    inst.frustumCulled = false;
    _instDummy.rotation.set(0, 0, 0);
    _instDummy.scale.set(1, 1, 1);
    for (let i = 0; i < count; i++) {
      _instDummy.position.set(posArr[i * 2], -0.04, posArr[i * 2 + 1]);
      _instDummy.updateMatrix();
      inst.setMatrixAt(i, _instDummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
    world3D.stageGroup.add(inst);
  };
  buildFloorInstances(floorAPositions, floorAMat);
  buildFloorInstances(floorBPositions, floorBMat);

  // 4b) ハードウォール（外周壁＋格子柱）InstancedMesh（本体＋上面メタリックキャップ計2個）
  const wallCount = wallPositions.length / 2;
  if (wallCount > 0) {
    const wallBodyGeo = getSharedBoxGeo(TILE_SIZE * 0.96, 0.78, TILE_SIZE * 0.96);
    const wallBodyMat = getSharedStandardMat(`hard_wall_body_${theme.wallHex}`, {
      color: theme.wallHex,
      roughness: 0.42,
      metalness: 0.48
    });
    const wallBodyInst = new THREE.InstancedMesh(wallBodyGeo, wallBodyMat, wallCount);
    wallBodyInst.castShadow = true;
    wallBodyInst.receiveShadow = true;
    wallBodyInst.frustumCulled = false;

    const wallCapGeo = getSharedBoxGeo(TILE_SIZE * 0.86, 0.08, TILE_SIZE * 0.86);
    const wallCapMat = getSharedStandardMat('hard_wall_cap_bright', {
      color: 0xcbd5e1,
      roughness: 0.30,
      metalness: 0.55
    });
    const wallCapInst = new THREE.InstancedMesh(wallCapGeo, wallCapMat, wallCount);
    wallCapInst.receiveShadow = true;
    wallCapInst.frustumCulled = false;

    _instDummy.rotation.set(0, 0, 0);
    _instDummy.scale.set(1, 1, 1);
    for (let i = 0; i < wallCount; i++) {
      const wx = wallPositions[i * 2];
      const wz = wallPositions[i * 2 + 1];
      _instDummy.position.set(wx, 0.39, wz);
      _instDummy.updateMatrix();
      wallBodyInst.setMatrixAt(i, _instDummy.matrix);

      _instDummy.position.set(wx, 0.80, wz);
      _instDummy.updateMatrix();
      wallCapInst.setMatrixAt(i, _instDummy.matrix);
    }
    wallBodyInst.instanceMatrix.needsUpdate = true;
    wallCapInst.instanceMatrix.needsUpdate = true;
    world3D.stageGroup.add(wallBodyInst);
    world3D.stageGroup.add(wallCapInst);
  }

  // 5) 出口の扉構築（ソロ通常面のみ存在・未露出時はレンガ下で非表示待機）
  if (stageRuntime.door.exists) {
    const doorMesh = createDoorMesh();
    const dx = gridToWorldX(stageRuntime.door.col, cols);
    const dz = gridToWorldZ(stageRuntime.door.row, rows);
    doorMesh.position.set(dx, 0, dz);
    doorMesh.visible = Boolean(stageRuntime.door.revealed);
    applyDoorVisualState(doorMesh, Boolean(stageRuntime.door.open));
    world3D.stageGroup.add(doorMesh);
    world3D.doorMesh = doorMesh;
  }
}

/**
 * 指定マスのソフトブロック（レンガ）3Dメッシュを破壊除去し破片パーティクルを放出
 * @param {number} col
 * @param {number} row
 */
export function destroySoftBrickVisual(col, row) {
  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || 25;
  const idx = gridIndex(col, row, cols);
  const brick = world3D.softBrickMap.get(idx);
  if (brick) {
    if (brick.parent) brick.parent.remove(brick);
    disposeHierarchy(brick);
    world3D.softBrickMap.delete(idx);
  }

  const wx = gridToWorldX(col, cols);
  const wz = gridToWorldZ(row, rows);
  const brickHex = (stageRuntime.stageDef && stageRuntime.stageDef.theme)
    ? stageRuntime.stageDef.theme.brickHex
    : 0xb45309;
  spawnParticles(wx, 0.42, wz, brickHex, 10, 4.4);
}

/**
 * 出口の扉がレンガ下から露出した瞬間に3Dメッシュを可視化
 */
export function revealDoorVisual() {
  if (!world3D.doorMesh) return;
  world3D.doorMesh.visible = true;
  applyDoorVisualState(world3D.doorMesh, Boolean(stageRuntime.door.open));
}

/**
 * 出口の扉の開錠状態（赤封印 ⇔ エメラルドグリーン発光＋緑光柱）を同期
 * @param {boolean} isOpen
 */
export function setDoorOpenVisual(isOpen) {
  if (!world3D.doorMesh) return;
  applyDoorVisualState(world3D.doorMesh, Boolean(isOpen));
}

/* ============================================================================
 * 6. エンティティ個別スポナー ＆ メッシュ安全削除（インプレース配列更新）
 * ========================================================================== */

/**
 * エンティティグループから対象メッシュを取り除き非共有リソースのみ解放
 * @param {THREE.Object3D|null|undefined} mesh
 */
export function removeEntityMesh(mesh) {
  if (!mesh) return;
  if (world3D.entityGroup && mesh.parent === world3D.entityGroup) {
    world3D.entityGroup.remove(mesh);
  } else if (mesh.parent) {
    mesh.parent.remove(mesh);
  }
  disposeHierarchy(mesh);
}

/**
 * 敵キャラクターを1体生成して entities.enemies へ登録
 * @param {string} enemyType ENEMY_TYPES のいずれか
 * @param {number} col
 * @param {number} row
 * @param {{fromDoorPenalty?: boolean, dirIdx?: number}} [options]
 * @returns {object|null}
 */
export function spawnEnemyEntity(enemyType, col, row, options = {}) {
  if (!world3D.entityGroup) return null;
  const meta = ENEMY_META[enemyType] || ENEMY_META.ballom;
  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || 25;
  const wx = gridToWorldX(col, cols);
  const wz = gridToWorldZ(row, rows);
  const baseY = meta.wallPass ? ENEMY_BASE_FLOAT_Y : 0;

  const mesh = createEnemyMesh(meta.id);
  mesh.position.set(wx, baseY, wz);
  world3D.entityGroup.add(mesh);

  const initDir = Number.isFinite(options.dirIdx)
    ? clamp(Math.floor(options.dirIdx), 0, 3)
    : Math.floor(Math.random() * 4);

  const item = {
    id: stageRuntime.nextEnemyId++,
    type: meta.id,
    col,
    row,
    x: wx,
    y: baseY,
    z: wz,
    dirIdx: initDir,
    speed: meta.speed,
    wallPass: meta.wallPass,
    chaseLevel: meta.chaseLevel,
    turnProb: meta.turnProb,
    score: meta.score,
    decisionCooldown: 0.08,
    inSoftBrick: false,
    fromDoorPenalty: Boolean(options.fromDoorPenalty),
    lastHitBlastSeq: -1,
    alive: true,
    mesh,
    _flameRefs: null
  };
  entities.enemies.push(item);
  return item;
}

/**
 * 露出済みアイテム（または隠しアイテム）を1個生成して entities.items へ登録（デバッグドロップ等でも利用）
 * @param {string} itemType ITEM_TYPES のいずれか
 * @param {number} col
 * @param {number} row
 * @param {boolean} [revealed=true]
 * @param {number} [protectUntil=0]
 * @returns {object|null}
 */
export function spawnItemEntity(itemType, col, row, revealed = true, protectUntil = 0) {
  if (!world3D.entityGroup) return null;
  const cols = stageRuntime.cols || 11;
  const rows = stageRuntime.rows || 25;
  const wx = gridToWorldX(col, cols);
  const wz = gridToWorldZ(row, rows);

  const mesh = createItemMesh(itemType);
  mesh.position.set(wx, 0, wz);
  mesh.visible = Boolean(revealed);
  world3D.entityGroup.add(mesh);

  const item = {
    id: stageRuntime.nextItemId++,
    type: itemType,
    col,
    row,
    x: wx,
    z: wz,
    revealed: Boolean(revealed),
    collected: false,
    destroyed: false,
    revealProtectUntil: safeFinite(protectUntil, 0),
    mesh
  };
  entities.items.push(item);
  return item;
}

/**
 * 事前登録された隠しアイテムがレンガ破壊で露出した際に3Dメッシュを可視化
 * @param {object} item
 */
export function revealItemVisual(item) {
  if (!item || !world3D.entityGroup) return;
  if (!item.mesh) {
    const mesh = createItemMesh(item.type);
    mesh.position.set(item.x, 0, item.z);
    world3D.entityGroup.add(mesh);
    item.mesh = mesh;
  }
  item.mesh.visible = true;
}

/**
 * ステージレイアウトに従い、初期配置の敵および事前登録済みアイテムの3Dメッシュを一括生成
 * @param {object} layout generateStageLayout() の返却オブジェクト
 */
export function populateStageEntities(layout) {
  if (!layout || !world3D.entityGroup) return;

  // 1) prepareStageState() で entities.items へ事前登録済みの隠しアイテムへ3Dメッシュを装着
  for (let i = 0; i < entities.items.length; i++) {
    const it = entities.items[i];
    if (!it || it.collected || it.destroyed) continue;
    if (!it.mesh) {
      const mesh = createItemMesh(it.type);
      mesh.position.set(it.x, 0, it.z);
      mesh.visible = Boolean(it.revealed);
      world3D.entityGroup.add(mesh);
      it.mesh = mesh;
    }
  }

  // 2) 初期敵キャラクター一括スポーン
  const spawns = layout.enemySpawns || [];
  for (let i = 0; i < spawns.length; i++) {
    const sp = spawns[i];
    spawnEnemyEntity(sp.type, sp.col, sp.row);
  }
}

/* ============================================================================
 * 7. WebGL コンテキストロスト非破壊再構築（第4章 4.1 厳守）
 * ========================================================================== */

/**
 * 進行中の論理配列（stageRuntime.grid / entities.bombs / blasts / enemies / items / door）を
 * 一切消去せず、3D地形および生存中全エンティティのメッシュのみをシームレス再構築する
 */
export function rebuildStageAfterContextRestore() {
  if (!stageRuntime.stageDef || !world3D.stageGroup || !world3D.entityGroup) return;

  // 1) 地形（床・外周壁・格子柱・残存レンガ・扉）を再構築
  buildStageWorld();

  // 2) 生存中ボムへプールからメッシュ再割当
  for (let i = 0; i < entities.bombs.length; i++) {
    const b = entities.bombs[i];
    if (!b || !b.alive) {
      if (b) b.mesh = null;
      continue;
    }
    b.mesh = acquireBombMesh(b.x, b.z);
  }

  // 3) 継続中爆風へプールからメッシュ再割当（3種形状・向きバリアント整合）
  for (let i = 0; i < entities.blasts.length; i++) {
    const bl = entities.blasts[i];
    if (!bl || !bl.alive) {
      if (bl) bl.mesh = null;
      continue;
    }
    bl.mesh = acquireBlastMesh(bl.x, bl.z, bl.dirIdx, bl.isEnd);
  }

  // 4) 生存中敵キャラクターのメッシュ再生成
  for (let i = 0; i < entities.enemies.length; i++) {
    const en = entities.enemies[i];
    if (!en || !en.alive) {
      if (en) {
        en.mesh = null;
        en._flameRefs = null;
      }
      continue;
    }
    const mesh = createEnemyMesh(en.type);
    mesh.position.set(safeFinite(en.x, 0), safeFinite(en.y, 0), safeFinite(en.z, 0));
    world3D.entityGroup.add(mesh);
    en.mesh = mesh;
    en._flameRefs = null;
  }

  // 5) 未回収アイテムのメッシュ再生成
  for (let i = 0; i < entities.items.length; i++) {
    const it = entities.items[i];
    if (!it || it.collected || it.destroyed) {
      if (it) it.mesh = null;
      continue;
    }
    const mesh = createItemMesh(it.type);
    mesh.position.set(safeFinite(it.x, 0), 0, safeFinite(it.z, 0));
    mesh.visible = Boolean(it.revealed);
    world3D.entityGroup.add(mesh);
    it.mesh = mesh;
  }

  // 6) 4スロットロボットの現在トランスフォーム再同期
  for (let s = 0; s < MAX_PLAYERS; s++) {
    const p = players[s];
    const pg = world3D.playerGroups[s];
    if (!p || !pg) continue;
    pg.visible = Boolean(p.active && !p.isDead);
    pg.position.set(safeFinite(p.x, 0), safeFinite(p.y, 0), safeFinite(p.z, 0));
    pg.rotation.y = safeFinite(p.rotY, Math.PI);
  }

  updateShadowCameraFollow();
}

/* ============================================================================
 * 8. 時間ベース動的ビジュアル更新（120Hz 倍速防止：第5章 5.2 準拠）
 * ========================================================================== */

/**
 * 扉の開錠リング＆光柱・露出アイテム回転＆ボビング・リモコンターゲットリング・
 * プレイヤー無敵／耐火／デバッグGODオーラを秒ベースで滑らかに更新する
 * @param {number} dt 秒
 * @param {number} simTimeSec 仮想時計（秒）
 */
export function updateStageVisuals(dt, simTimeSec) {
  const safeDt = clamp(safeFinite(dt, 0), 0, 0.05);
  const t = safeFinite(simTimeSec, 0);

  // 1) 出口の扉：開錠時のリング回転＆緑光柱の穏やかな呼吸脈動
  if (world3D.doorMesh && world3D.doorMesh.visible && stageRuntime.door.open) {
    const rim = world3D.doorMesh.getObjectByName('door-rim');
    if (rim) {
      rim.rotation.z = t * 2.4;
    }
    const pillar = world3D.doorMesh.getObjectByName('door-pillar');
    if (pillar && pillar.visible) {
      const pulse = 0.90 + Math.sin(t * 5.2) * 0.12;
      pillar.scale.set(pulse, 1.0, pulse);
    }
  }

  // 2) 露出済みアイテムの回転＆上下ボビング
  for (let i = 0; i < entities.items.length; i++) {
    const it = entities.items[i];
    if (!it || !it.revealed || it.collected || it.destroyed || !it.mesh) continue;
    const icon = it.mesh.getObjectByName('item-icon');
    if (icon) {
      icon.rotation.y = t * 2.4 + it.id * 0.7;
      icon.position.y = 0.46 + Math.sin(t * 4.2 + it.id) * 0.06;
    }
  }

  // 3) リモコン所持時の「次にBボタンで起爆される爆弾」シアン・ターゲットリング追従（スロット不変ローカル自機基準）
  const targetRing = world3D.remoteTargetRing;
  if (targetRing) {
    const lp = resolveLocalPlayer();
    let nextRemoteBomb = null;
    if (gameState.phase === 'playing' && lp && lp.alive && !lp.isDead && lp.hasRemote) {
      for (let i = 0; i < entities.bombs.length; i++) {
        const b = entities.bombs[i];
        if (b && b.alive && b.ownerSlot === lp.slot) {
          nextRemoteBomb = b;
          break;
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