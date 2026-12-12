/**
 * debug_gallery.js
 * @version v1.0 (Debug-Only Design Gallery Overlay: Shared WebGL Renderer/IBL, 8 Enemies 360deg/64deg Viewer, 14 Items 96px+32px Native Canvas Comparison & Plan C Door Toggle - Phase S8)
 * @changes
 *   - 新規 WebGL コンテキストを一切生成せず既存 world3D.renderer および world3D.envTexture を安全共用するデバッグ専用デザイン図鑑別画面を新規実装（setViewport / setScissor 非汚染の camera.setViewOffset 全画面描画方式により本編復帰時の画面欠けゼロ）
 *   - 4カテゴリ（敵キャラ8種［360°スワイプ回転・仰角26°/64°実機視点切替・ポンタン4層炎＆ボビング］／アイテム8種［64°初期視点・96px拡大＋32px原寸比較・プレイ中限定足元即出現］／シークレット6種［64°初期視点・96px＋32px比較・出現条件一覧］／扉＆ブロック［案C閉鎖赤茶ドア⇔開錠100%地下階段0.18sスライド収納＆黄金▼ボビング切替・ハード壁・元祖シンプル3段レンガ通常/ひび割れ・爆弾］）を搭載
 *   - 背景切替（実機緑チェッカー床 ⇔ ダークスタジオ）、上半分透明スワイプ専有層（iOSラバーバンド＆背後誤爆完全遮断）、閉鎖時1フレーム本編即復元フック（onAfterClose）、および ENABLE_DEBUG_TOOLS === false 時の完全遮断ガードを実装
 *
 * @history
 *   - v1.0 (Phase S8): デバッグ専用の敵・アイテム・シークレット・扉＆ブロック デザイン確認別画面を新規作成
 *
 * Tier 4 デバッグ専用モジュール（本番公開時 ENABLE_DEBUG_TOOLS = false で未ロード・0バイト完全遮断）
 */

import {
  ENABLE_DEBUG_TOOLS,
  CAMERA_ELEVATION_DEG,
  ITEM_TYPES,
  ITEM_META,
  SECRET_TYPES,
  SECRET_META,
  ENEMY_TYPES,
  ENEMY_META,
  ENEMY_BASE_FLOAT_Y,
  TILE_SIZE,
  escapeHTML,
  clamp,
  safeFinite
} from './constants.js?v=1';

import {
  gameState,
  viewportState
} from './world_state.js?v=1';

import { sound } from './audio.js?v=1';

import {
  getClassicItemPanelTexture,
  getSecretBonusPanelTexture
} from './item_textures.js?v=1';

import {
  THREE,
  disposeHierarchy,
  getSharedBoxGeo,
  getSharedStandardMat,
  getHardWallMaterial,
  getSoftBrickCrackedMaterial,
  createSoftBrickMesh,
  createDoorMesh,
  applyDoorVisualState,
  createBombMesh,
  createItemMesh,
  createSecretBonusMesh
} from './materials.js?v=1';

import {
  createEnemyMesh
} from './actor_meshes.js?v=1';

import {
  world3D,
  renderScene
} from './world.js?v=1';

import {
  uiRefs,
  bindSafeTap
} from './dom_ui.js?v=1';

/* ============================================================================
 * 1. 定数・カタログ定義・自前SVG・スタイルシート（backdrop-filter 完全禁止）
 * ========================================================================== */

/** 注入する図鑑専用 <style> 要素の一意ID */
export const DEBUG_GALLERY_STYLE_ID = 'bomber-debug-gallery-styles';

/** 視点プリセット仰角（度） */
const ANGLE_FRONT_DEG = 26;
const ANGLE_GAME_DEG = CAMERA_ELEVATION_DEG; // 64° 実機カメラ仰角

/** 案C 扉スライド＆ガイド定数（world_fx.js v1.1 と完全同期） */
const GALLERY_DOOR_SLIDE_SEC = 0.18;
const GALLERY_DOOR_GUIDE_BASE_Y = 0.74;
const GALLERY_DOOR_GUIDE_BOB_AMP = 0.06;

/** 閉じる×自前SVG（絵文字不使用） */
const SVG_CLOSE_X =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true" style="display:block;pointer-events:none;">' +
    '<line x1="6" y1="6" x2="18" y2="18"/>' +
    '<line x1="18" y1="6" x2="6" y2="18"/>' +
  '</svg>';

/** 敵8種一覧 */
const ENEMY_LIST = Object.freeze([
  ENEMY_TYPES.BALLOM,
  ENEMY_TYPES.ONEAL,
  ENEMY_TYPES.DAHL,
  ENEMY_TYPES.MINVO,
  ENEMY_TYPES.KONDORIA,
  ENEMY_TYPES.OVAPE,
  ENEMY_TYPES.PASS,
  ENEMY_TYPES.PONTAN
]);

/** 通常アイテム8種一覧 */
const ITEM_LIST = Object.freeze([
  ITEM_TYPES.FIRE,
  ITEM_TYPES.BOMB,
  ITEM_TYPES.SPEED,
  ITEM_TYPES.REMOTE,
  ITEM_TYPES.WALLPASS,
  ITEM_TYPES.BOMBPASS,
  ITEM_TYPES.FIREMAN,
  ITEM_TYPES.PERFECT
]);

/** シークレットボーナス6種一覧＋出現条件メモ */
const SECRET_LIST = Object.freeze([
  { id: SECRET_TYPES.GODDESS,      stages: '1, 7, 13...',  cond: '敵全滅後に四隅のうち3箇所を踏む' },
  { id: SECRET_TYPES.DEV_STAR,     stages: '2, 8, 14...',  cond: 'レンガ無破壊で敵3体撃破' },
  { id: SECRET_TYPES.RETRO_PAD,    stages: '3, 9, 15...',  cond: '誘爆6回 OR 爆弾炸裂18発' },
  { id: SECRET_TYPES.FIZZ_CAN,     stages: '4, 10, 16...', cond: '敵残存で扉通過後3秒連続走行' },
  { id: SECRET_TYPES.MASTER_CROWN, stages: '5, 11, 17...', cond: '全ソフトレンガ100%破壊' },
  { id: SECRET_TYPES.B_MARK,       stages: '6, 12, 18...', cond: '敵残存で露出済みの扉を通過' }
]);

/** 扉＆ブロック比較カテゴリ定義 */
const PROP_LIST = Object.freeze([
  { id: 'door',               label: '出口ドア (開閉)',  desc: '封印（赤茶6パネル）⇔ 開錠（100%地下階段＋金枠＋黄金▼）を切替確認' },
  { id: 'hard_wall',          label: 'ハード壁',         desc: '破壊不可の初代グレー立体ベベル石ブロック（高さ 0.68u）' },
  { id: 'soft_brick',         label: 'ソフトレンガ',     desc: '元祖シンプル3段フラットグレーレンガ（高さ 0.60u・4px黒目地）' },
  { id: 'soft_brick_cracked', label: 'ひび割れレンガ',   desc: '爆風破壊直後の 0.24s ひび割れ崩壊フェーズ表現' },
  { id: 'bomb',               label: '爆弾',             desc: '艶あり濃紺鉄球＋銀口金＋導火線スパーク（直径 0.72u）' }
]);

/** 図鑑専用 CSS（上半分完全透明スワイプ層＋下半分不透明ダークシート・backdrop-filter 禁止） */
const GALLERY_CSS = `
#debug-gallery-overlay {
  position: absolute;
  inset: 0;
  z-index: 195;
  display: flex;
  flex-direction: column;
  pointer-events: auto;
  touch-action: none;
  overscroll-behavior: none;
}

#debug-gallery-overlay.is-hidden {
  display: none;
}

/* 上半分：3Dモデル確認エリア（完全透明で色味劣化ゼロ・スワイプ回転完全専有） */
.dg-stage-area {
  position: relative;
  flex: 1 1 46%;
  min-height: 200px;
  width: 100%;
  background: transparent;
  touch-action: none;
  overflow: hidden;
}

.dg-topbar {
  position: absolute;
  top: calc(var(--safe-top, 52px) + 4px);
  left: 10px;
  right: 10px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  pointer-events: none;
}

.dg-top-left {
  display: flex;
  align-items: center;
  gap: 6px;
  pointer-events: auto;
}

.dg-pill-btn {
  padding: 6px 10px;
  border-radius: 9999px;
  background-color: rgba(15, 23, 42, 0.88);
  border: 1.5px solid rgba(148, 163, 184, 0.45);
  color: #f8fafc;
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.03em;
  cursor: pointer;
  touch-action: none;
  white-space: nowrap;
}

.dg-pill-btn.is-active {
  background-color: rgba(2, 132, 199, 0.88);
  border-color: #7dd3fc;
  color: #ffffff;
}

.dg-pill-btn.pressed {
  transform: scale(0.94);
}

.dg-close-btn {
  position: relative;
  width: 32px;
  height: 32px;
  border-radius: 9999px;
  background-color: rgba(15, 23, 42, 0.90);
  border: 1.5px solid rgba(251, 191, 36, 0.65);
  color: #fde047;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  pointer-events: auto;
  touch-action: none;
}

.dg-close-btn::after {
  content: "";
  position: absolute;
  inset: -6px;
  border-radius: 9999px;
}

.dg-close-btn.pressed {
  transform: scale(0.92);
}

.dg-stage-hint {
  position: absolute;
  left: 50%;
  bottom: 8px;
  transform: translateX(-50%);
  padding: 3px 10px;
  border-radius: 9999px;
  background-color: rgba(15, 23, 42, 0.72);
  border: 1px solid rgba(255, 255, 255, 0.16);
  color: #cbd5e1;
  font-size: 10px;
  font-weight: 800;
  white-space: nowrap;
  pointer-events: none;
}

/* 下半分：不透明ダーク操作シート */
.dg-sheet {
  flex: 0 0 54%;
  max-height: 56%;
  width: 100%;
  background: linear-gradient(180deg, rgba(15, 23, 42, 0.98) 0%, rgba(9, 14, 28, 0.99) 100%);
  border-top: 2px solid rgba(251, 191, 36, 0.55);
  border-top-left-radius: 18px;
  border-top-right-radius: 18px;
  padding: 10px 12px calc(var(--safe-bottom, 20px) + 8px);
  display: flex;
  flex-direction: column;
  gap: 8px;
  overflow: hidden;
  touch-action: none;
}

.dg-tabs {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 5px;
  flex-shrink: 0;
}

.dg-tab-btn {
  padding: 7px 4px;
  border-radius: 10px;
  background-color: rgba(30, 41, 59, 0.88);
  border: 1.5px solid rgba(148, 163, 184, 0.28);
  color: #cbd5e1;
  font-size: 11px;
  font-weight: 900;
  text-align: center;
  cursor: pointer;
  touch-action: none;
  white-space: nowrap;
}

.dg-tab-btn.is-active {
  background-color: rgba(217, 119, 6, 0.42);
  border-color: #fbbf24;
  color: #fef08a;
}

.dg-tab-btn.pressed {
  transform: scale(0.95);
}

/* 選択中アイテム情報 ＋ 2D拡大/実機32px比較バー */
.dg-info-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 12px;
  background-color: rgba(2, 6, 23, 0.65);
  border: 1px solid rgba(255, 255, 255, 0.12);
  flex-shrink: 0;
}

.dg-info-main {
  flex: 1;
  min-width: 0;
  text-align: left;
}

.dg-info-title {
  font-size: 13.5px;
  font-weight: 900;
  color: #ffffff;
  line-height: 1.2;
}

.dg-info-meta {
  font-size: 10.5px;
  font-weight: 700;
  color: #94a3b8;
  margin-top: 3px;
  line-height: 1.35;
}

.dg-compare-box {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  flex-shrink: 0;
}

.dg-compare-box.is-hidden {
  display: none;
}

.dg-preview-slot {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
}

.dg-preview-slot span {
  font-size: 9px;
  font-weight: 800;
  color: #94a3b8;
}

.dg-canvas-lg {
  width: 56px;
  height: 56px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.22);
  background-color: #125e16;
  display: block;
}

.dg-canvas-sm {
  width: 32px;
  height: 32px;
  border-radius: 4px;
  border: 1px solid rgba(255, 255, 255, 0.22);
  background-color: #125e16;
  display: block;
}

.dg-action-btn {
  padding: 8px 11px;
  border-radius: 10px;
  background: linear-gradient(90deg, #0ea5e9 0%, #0284c7 100%);
  border: 1.5px solid rgba(255, 255, 255, 0.30);
  color: #ffffff;
  font-size: 11px;
  font-weight: 900;
  text-align: center;
  cursor: pointer;
  touch-action: none;
  white-space: nowrap;
  flex-shrink: 0;
}

.dg-action-btn.is-gold {
  background: linear-gradient(90deg, #fbbf24 0%, #f97316 100%);
}

.dg-action-btn.is-disabled {
  background: rgba(51, 65, 85, 0.72);
  border-color: rgba(148, 163, 184, 0.25);
  color: #64748b;
  cursor: default;
}

.dg-action-btn.is-hidden {
  display: none;
}

.dg-action-btn.pressed {
  transform: scale(0.95);
}

/* サムネイル一覧スクロールグリッド */
.dg-grid {
  flex: 1;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  touch-action: pan-y;
  overscroll-behavior: contain;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
  align-content: start;
  padding-bottom: 4px;
}

.dg-grid.is-cols-3 {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.dg-card {
  padding: 7px 4px;
  border-radius: 10px;
  background-color: rgba(30, 41, 59, 0.86);
  border: 1.5px solid rgba(148, 163, 184, 0.26);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  cursor: pointer;
  touch-action: pan-y;
  text-align: center;
}

.dg-card.is-selected {
  background-color: rgba(217, 119, 6, 0.36);
  border-color: #fbbf24;
  box-shadow: 0 0 10px rgba(251, 191, 36, 0.25);
}

.dg-card.pressed {
  transform: scale(0.95);
}

.dg-card-thumb {
  width: 38px;
  height: 38px;
  border-radius: 6px;
  display: block;
  pointer-events: none;
}

.dg-card-swatch {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  border: 2px solid rgba(255, 255, 255, 0.72);
  pointer-events: none;
}

.dg-card-name {
  font-size: 10px;
  font-weight: 800;
  color: #f8fafc;
  line-height: 1.15;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
  pointer-events: none;
}

.dg-card-sub {
  font-size: 9px;
  font-weight: 700;
  color: #94a3b8;
  line-height: 1;
  pointer-events: none;
}
`;

/* ============================================================================
 * 2. 内部ステート・専用3Dシーン（既存 world3D.renderer 共用・新規コンテキスト 0）
 * ========================================================================== */

let isOpen = false;
let isMounted = false;

/** 外部コールバック（debug_tools.js / main.js から注入） */
const galleryCallbacks = {
  onDropItem: null,
  onAfterClose: null
};

/** 現在の表示選択状態 */
const state = {
  tab: 'enemies', // 'enemies' | 'items' | 'secrets' | 'props'
  selectedId: ENEMY_TYPES.BALLOM,
  useGreenBg: true,
  isGameAngle: false,
  doorOpen: false,
  yawRad: 0.35,
  pitchDeg: ANGLE_FRONT_DEG,
  animTime: 0,
  isDragging: false,
  dragPointerId: null,
  lastDragX: 0,
  lastDragY: 0
};

/** 3D 専用シーン参照（既存 world3D.renderer を使って描画） */
const g3d = {
  scene: null,
  camera: null,
  floorGreenGroup: null,
  floorDarkMesh: null,
  modelRoot: null,
  activeMesh: null,
  flameRefs: null
};

/** DOM 参照キャッシュ */
const dom = {
  overlay: null,
  stageArea: null,
  btnAngle: null,
  btnBg: null,
  btnClose: null,
  stageHint: null,
  tabBtns: [],
  infoTitle: null,
  infoMeta: null,
  compareBox: null,
  canvasLg: null,
  canvasSm: null,
  actionBtn: null,
  grid: null
};

/* ============================================================================
 * 3. 専用3Dシーン構築 ＆ 展示モデル切替（共有リソース完全保護）
 * ========================================================================== */

/**
 * 図鑑専用の軽量 3D シーン・ライト・3x3実機緑チェッカー床・カメラを1回構築
 */
function ensureGallery3DScene() {
  if (g3d.scene) return;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x125e16);

  // 本編 world.js と同一の3点照明で色味を100%一致
  const hemi = new THREE.HemisphereLight(0xe0f2fe, 0x1e293b, 1.35);
  scene.add(hemi);

  const dir = new THREE.DirectionalLight(0xffffff, 2.05);
  dir.position.set(4, 10, 6);
  scene.add(dir);

  const rim = new THREE.DirectionalLight(0x38bdf8, 0.72);
  rim.position.set(-6, 8, -6);
  scene.add(rim);

  // 1) 実機緑チェッカー床台座（3x3 マス）
  const greenGroup = new THREE.Group();
  const tileGeo = getSharedBoxGeo(TILE_SIZE * 0.99, 0.08, TILE_SIZE * 0.99);
  const floorAMat = getSharedStandardMat('floor_a_1469978', {
    color: 0x166e1a,
    roughness: 0.78,
    metalness: 0.08
  });
  const floorBMat = getSharedStandardMat('floor_b_1203734', {
    color: 0x125e16,
    roughness: 0.80,
    metalness: 0.08
  });
  for (let r = -1; r <= 1; r++) {
    for (let c = -1; c <= 1; c++) {
      const m = new THREE.Mesh(tileGeo, ((c + r) & 1) === 0 ? floorAMat : floorBMat);
      m.position.set(c * TILE_SIZE, -0.04, r * TILE_SIZE);
      greenGroup.add(m);
    }
  }
  scene.add(greenGroup);

  // 2) ダークスタジオ用台座プレート
  const darkMat = getSharedStandardMat('dg_dark_pedestal', {
    color: 0x1e293b,
    roughness: 0.65,
    metalness: 0.25
  });
  const darkMesh = new THREE.Mesh(getSharedBoxGeo(2.6, 0.08, 2.6), darkMat);
  darkMesh.position.y = -0.04;
  darkMesh.visible = false;
  scene.add(darkMesh);

  // 展示モデル格納ルート
  const modelRoot = new THREE.Group();
  scene.add(modelRoot);

  const w = Math.max(1, viewportState.w || window.innerWidth || 390);
  const h = Math.max(1, viewportState.h || window.innerHeight || 844);
  const camera = new THREE.PerspectiveCamera(28, w / h, 0.5, 60);

  g3d.scene = scene;
  g3d.camera = camera;
  g3d.floorGreenGroup = greenGroup;
  g3d.floorDarkMesh = darkMesh;
  g3d.modelRoot = modelRoot;
}

/**
 * 現在の展示モデルを安全に除去・解放（共有リソースは disposeHierarchy で自動保護）
 */
function clearActiveGalleryMesh() {
  if (!g3d.modelRoot) return;
  if (g3d.activeMesh) {
    g3d.modelRoot.remove(g3d.activeMesh);
    disposeHierarchy(g3d.activeMesh);
    g3d.activeMesh = null;
  }
  g3d.flameRefs = null;
}

/**
 * 背景モード（実機緑床 ⇔ ダークスタジオ）を 3D シーン＆ボタンへ反映
 */
function syncGalleryBackground() {
  if (g3d.scene) {
    g3d.scene.background.setHex(state.useGreenBg ? 0x125e16 : 0x0f172a);
  }
  if (g3d.floorGreenGroup) g3d.floorGreenGroup.visible = state.useGreenBg;
  if (g3d.floorDarkMesh) g3d.floorDarkMesh.visible = !state.useGreenBg;
  if (dom.btnBg) {
    dom.btnBg.textContent = state.useGreenBg ? '背景: 緑床' : '背景: 黒';
    dom.btnBg.classList.toggle('is-active', state.useGreenBg);
  }
  if (dom.canvasLg) dom.canvasLg.style.backgroundColor = state.useGreenBg ? '#125e16' : '#0f172a';
  if (dom.canvasSm) dom.canvasSm.style.backgroundColor = state.useGreenBg ? '#125e16' : '#0f172a';
}

/**
 * 視点ボタン表示（64°実機視点 ⇔ 26°正面視点）を同期
 */
function syncAngleButtonUI() {
  if (!dom.btnAngle) return;
  dom.btnAngle.textContent = state.isGameAngle ? `視点: 実機${ANGLE_GAME_DEG}°` : `視点: 図鑑${ANGLE_FRONT_DEG}°`;
  dom.btnAngle.classList.toggle('is-active', state.isGameAngle);
}

/**
 * 選択中のカテゴリ・ID に対応する本物の 3D メッシュを生成・配置する
 */
function rebuildActiveGalleryMesh() {
  ensureGallery3DScene();
  clearActiveGalleryMesh();

  let mesh = null;
  if (state.tab === 'enemies') {
    mesh = createEnemyMesh(state.selectedId);
    const meta = ENEMY_META[state.selectedId];
    const baseY = (meta && meta.wallPass) ? ENEMY_BASE_FLOAT_Y : 0;
    mesh.position.set(0, baseY, 0);
    mesh.scale.multiplyScalar(1.35);
    if (state.selectedId === ENEMY_TYPES.PONTAN) {
      g3d.flameRefs = {
        main: mesh.getObjectByName('fireball-flame-main'),
        t0: mesh.getObjectByName('fireball-tongue-0'),
        t1: mesh.getObjectByName('fireball-tongue-1'),
        t2: mesh.getObjectByName('fireball-tongue-2')
      };
    }
  } else if (state.tab === 'items') {
    mesh = createItemMesh(state.selectedId);
    mesh.scale.setScalar(1.55);
  } else if (state.tab === 'secrets') {
    mesh = createSecretBonusMesh(state.selectedId);
    mesh.scale.setScalar(1.55);
  } else if (state.tab === 'props') {
    if (state.selectedId === 'door') {
      mesh = createDoorMesh();
      mesh.scale.setScalar(1.45);
      applyDoorVisualState(mesh, state.doorOpen, true);
    } else if (state.selectedId === 'hard_wall') {
      const grp = new THREE.Group();
      const m = new THREE.Mesh(getSharedBoxGeo(TILE_SIZE * 0.96, 0.68, TILE_SIZE * 0.96), getHardWallMaterial(0x9ea8b4));
      m.position.y = 0.34;
      grp.add(m);
      grp.scale.setScalar(1.35);
      mesh = grp;
    } else if (state.selectedId === 'soft_brick') {
      mesh = createSoftBrickMesh(0xc4c8ce);
      mesh.scale.setScalar(1.35);
    } else if (state.selectedId === 'soft_brick_cracked') {
      mesh = createSoftBrickMesh(0xc4c8ce);
      const body = mesh.getObjectByName('soft-brick-body');
      if (body) body.material = getSoftBrickCrackedMaterial(0xc4c8ce);
      mesh.scale.setScalar(1.35);
    } else {
      mesh = createBombMesh();
      mesh.scale.setScalar(1.50);
    }
  }

  if (mesh && g3d.modelRoot) {
    g3d.modelRoot.add(mesh);
    g3d.activeMesh = mesh;
  }
}

/* ============================================================================
 * 4. 2D 拡大(96px内部)/原寸(32px)比較転写 ＆ 情報バー・カードグリッド更新
 * ========================================================================== */

/**
 * Three.js CanvasTexture の元 <canvas>（128x128）を2D比較キャンバスへ直接転写（追加生成0・完全実物一致）
 * @param {THREE.CanvasTexture|null} tex
 */
function paintComparisonCanvases(tex) {
  const srcImg = tex && tex.image ? tex.image : null;
  if (!srcImg) return;

  const drawTo = (canvasEl, size) => {
    if (!canvasEl) return;
    if (canvasEl.width !== size || canvasEl.height !== size) {
      canvasEl.width = size;
      canvasEl.height = size;
    }
    const ctx = canvasEl.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, size, size);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(srcImg, 0, 0, size, size);
  };

  drawTo(dom.canvasLg, 96);
  drawTo(dom.canvasSm, 32);
}

/**
 * 現在選択中アイテムの情報バー・2D比較バー・アクションボタン（足元出現／扉開閉）を同期
 */
function syncInfoAndActionBar() {
  if (!dom.infoTitle || !dom.infoMeta) return;

  const canDropNow = gameState.mode === 'solo' && gameState.phase === 'playing';

  if (state.tab === 'enemies') {
    const meta = ENEMY_META[state.selectedId] || ENEMY_META[ENEMY_TYPES.BALLOM];
    dom.infoTitle.textContent = `${meta.name} (${meta.score}pts)`;
    dom.infoMeta.textContent = `速度 ${meta.speed.toFixed(2)} · 追跡Lv ${meta.chaseLevel} · ${meta.wallPass ? '壁通過あり' : '地上移動'}`;
    if (dom.compareBox) dom.compareBox.classList.add('is-hidden');
    if (dom.actionBtn) dom.actionBtn.classList.add('is-hidden');
    return;
  }

  if (state.tab === 'items') {
    const meta = ITEM_META[state.selectedId] || ITEM_META[ITEM_TYPES.FIRE];
    const kindText = meta.persistent ? '永続強化（金枠）' : '一時強化（シアン枠）';
    const blastMeta = ENEMY_META[meta.blastEnemy];
    dom.infoTitle.textContent = `${meta.name} · ${kindText}`;
    dom.infoMeta.textContent = `+${meta.score}pts · 誤爆出現: ${blastMeta ? blastMeta.name : meta.blastEnemy} x8`;
    if (dom.compareBox) dom.compareBox.classList.remove('is-hidden');
    paintComparisonCanvases(getClassicItemPanelTexture(meta.id));

    if (dom.actionBtn) {
      dom.actionBtn.classList.remove('is-hidden', 'is-gold');
      dom.actionBtn.classList.toggle('is-disabled', !canDropNow);
      dom.actionBtn.textContent = canDropNow ? '足元へ出現' : 'プレイ中のみ出現可';
    }
    return;
  }

  if (state.tab === 'secrets') {
    const meta = SECRET_META[state.selectedId] || SECRET_META[SECRET_TYPES.GODDESS];
    const entry = SECRET_LIST.find((s) => s.id === meta.id) || SECRET_LIST[0];
    dom.infoTitle.textContent = `${meta.name} (+${meta.score}pts)`;
    dom.infoMeta.textContent = `対象面 ${entry.stages} · ${entry.cond}`;
    if (dom.compareBox) dom.compareBox.classList.remove('is-hidden');
    paintComparisonCanvases(getSecretBonusPanelTexture(meta.id));
    if (dom.actionBtn) dom.actionBtn.classList.add('is-hidden');
    return;
  }

  // props（扉＆ブロック）
  const prop = PROP_LIST.find((p) => p.id === state.selectedId) || PROP_LIST[0];
  dom.infoTitle.textContent = prop.id === 'door'
    ? (state.doorOpen ? '出口ドア：開錠中（100%地下階段）' : '出口ドア：封印中（赤茶6パネル）')
    : prop.label;
  dom.infoMeta.textContent = prop.desc;
  if (dom.compareBox) dom.compareBox.classList.add('is-hidden');

  if (dom.actionBtn) {
    if (prop.id === 'door') {
      dom.actionBtn.classList.remove('is-hidden', 'is-disabled');
      dom.actionBtn.classList.add('is-gold');
      dom.actionBtn.textContent = state.doorOpen ? '扉を閉じる' : '扉を開く';
    } else {
      dom.actionBtn.classList.add('is-hidden');
    }
  }
}

/**
 * 下部グリッドのカード一覧を再構築し、アイテム／シークレットは実テクスチャサムネイルを直接描画
 */
function rebuildGalleryGrid() {
  const grid = dom.grid;
  if (!grid) return;

  grid.innerHTML = '';
  grid.classList.toggle('is-cols-3', state.tab === 'secrets' || state.tab === 'props');

  const createCard = (id, title, sub, visualBuilder) => {
    const card = document.createElement('div');
    card.className = `dg-card${state.selectedId === id ? ' is-selected' : ''}`;
    card.setAttribute('role', 'button');
    card.setAttribute('tabindex', '0');

    if (typeof visualBuilder === 'function') {
      visualBuilder(card);
    }

    const nameEl = document.createElement('div');
    nameEl.className = 'dg-card-name';
    nameEl.textContent = title;
    card.appendChild(nameEl);

    if (sub) {
      const subEl = document.createElement('div');
      subEl.className = 'dg-card-sub';
      subEl.textContent = sub;
      card.appendChild(subEl);
    }

    bindSafeTap(card, () => {
      if (!ENABLE_DEBUG_TOOLS) return;
      sound.playUiTap();
      state.selectedId = id;
      rebuildActiveGalleryMesh();
      syncInfoAndActionBar();
      const allCards = grid.querySelectorAll('.dg-card');
      for (let i = 0; i < allCards.length; i++) {
        allCards[i].classList.toggle('is-selected', allCards[i] === card);
      }
    }, { debounceMs: 100 });

    grid.appendChild(card);
  };

  const appendTextureThumb = (card, tex) => {
    const cv = document.createElement('canvas');
    cv.className = 'dg-card-thumb';
    cv.width = 48;
    cv.height = 48;
    const ctx = cv.getContext('2d');
    if (ctx && tex && tex.image) {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(tex.image, 0, 0, 48, 48);
    }
    card.appendChild(cv);
  };

  if (state.tab === 'enemies') {
    for (let i = 0; i < ENEMY_LIST.length; i++) {
      const id = ENEMY_LIST[i];
      const meta = ENEMY_META[id];
      const cssHex = `#${(meta.bodyHex >>> 0).toString(16).padStart(6, '0')}`;
      createCard(id, meta.name, `${meta.score}`, (card) => {
        const sw = document.createElement('div');
        sw.className = 'dg-card-swatch';
        sw.style.backgroundColor = cssHex;
        card.appendChild(sw);
      });
    }
  } else if (state.tab === 'items') {
    for (let i = 0; i < ITEM_LIST.length; i++) {
      const id = ITEM_LIST[i];
      const meta = ITEM_META[id];
      const tex = getClassicItemPanelTexture(id);
      createCard(id, meta.name, meta.persistent ? '永続' : '一時', (card) => appendTextureThumb(card, tex));
    }
  } else if (state.tab === 'secrets') {
    for (let i = 0; i < SECRET_LIST.length; i++) {
      const entry = SECRET_LIST[i];
      const meta = SECRET_META[entry.id];
      const tex = getSecretBonusPanelTexture(entry.id);
      createCard(entry.id, meta.name, `+${meta.score}`, (card) => appendTextureThumb(card, tex));
    }
  } else {
    for (let i = 0; i < PROP_LIST.length; i++) {
      const p = PROP_LIST[i];
      createCard(p.id, p.label, p.id === 'door' ? '案C開閉' : '3D実物', null);
    }
  }
}

/**
 * タブ切替（カテゴリに応じた最適初期仰角へ自動セット）
 * - 敵8種：26°（顔・足・炎がよく見える図鑑角度）
 * - アイテム/シークレット/扉＆ブロック：64°（実機と同じ見下ろし角度）
 * @param {'enemies'|'items'|'secrets'|'props'} nextTab
 */
function switchGalleryTab(nextTab) {
  state.tab = nextTab;

  if (nextTab === 'enemies') {
    state.selectedId = ENEMY_TYPES.BALLOM;
    state.isGameAngle = false;
    state.pitchDeg = ANGLE_FRONT_DEG;
    state.yawRad = 0.35;
  } else if (nextTab === 'items') {
    state.selectedId = ITEM_TYPES.FIRE;
    state.isGameAngle = true;
    state.pitchDeg = ANGLE_GAME_DEG;
    state.yawRad = 0;
  } else if (nextTab === 'secrets') {
    state.selectedId = SECRET_TYPES.GODDESS;
    state.isGameAngle = true;
    state.pitchDeg = ANGLE_GAME_DEG;
    state.yawRad = 0;
  } else {
    state.selectedId = 'door';
    state.isGameAngle = true;
    state.pitchDeg = ANGLE_GAME_DEG;
    state.yawRad = 0;
  }

  for (let i = 0; i < dom.tabBtns.length; i++) {
    const btn = dom.tabBtns[i];
    btn.classList.toggle('is-active', btn.dataset.dgTab === nextTab);
  }

  syncAngleButtonUI();
  rebuildActiveGalleryMesh();
  syncInfoAndActionBar();
  rebuildGalleryGrid();
}

/* ============================================================================
 * 5. DOM マウント ＆ 上半分透明スワイプ専有層バインド
 * ========================================================================== */

/**
 * 図鑑スタイル注入（多重注入防止）
 */
function injectGalleryStyles() {
  if (!ENABLE_DEBUG_TOOLS || typeof document === 'undefined' || !document.head) return;
  if (document.getElementById(DEBUG_GALLERY_STYLE_ID)) return;
  const st = document.createElement('style');
  st.id = DEBUG_GALLERY_STYLE_ID;
  st.textContent = GALLERY_CSS;
  document.head.appendChild(st);
}

/**
 * 図鑑オーバーレイ DOM を #app-root へ1回マウントしイベント結線
 */
function mountGalleryDOM() {
  if (!ENABLE_DEBUG_TOOLS || isMounted) return;
  const appRoot = (uiRefs && uiRefs.appRoot) || document.getElementById('app-root');
  if (!appRoot) return;

  injectGalleryStyles();

  const existing = document.getElementById('debug-gallery-overlay');
  if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

  const tpl = document.createElement('template');
  tpl.innerHTML =
    '<div id="debug-gallery-overlay" class="is-hidden" role="dialog" aria-modal="true" aria-label="デザイン図鑑">' +
      '<div class="dg-stage-area" id="dg-stage-area">' +
        '<div class="dg-topbar">' +
          '<div class="dg-top-left">' +
            `<div id="dg-btn-angle" class="dg-pill-btn" role="button" tabindex="0">視点: 図鑑${ANGLE_FRONT_DEG}°</div>` +
            '<div id="dg-btn-bg" class="dg-pill-btn is-active" role="button" tabindex="0">背景: 緑床</div>' +
          '</div>' +
          `<div id="dg-btn-close" class="dg-close-btn" role="button" tabindex="0" aria-label="図鑑を閉じる">${SVG_CLOSE_X}</div>` +
        '</div>' +
        '<div id="dg-stage-hint" class="dg-stage-hint">スワイプで360°回転・上下チルト確認</div>' +
      '</div>' +
      '<div class="dg-sheet">' +
        '<div class="dg-tabs">' +
          '<div class="dg-tab-btn is-active" data-dg-tab="enemies" role="button" tabindex="0">敵 8種</div>' +
          '<div class="dg-tab-btn" data-dg-tab="items" role="button" tabindex="0">アイテム 8種</div>' +
          '<div class="dg-tab-btn" data-dg-tab="secrets" role="button" tabindex="0">隠れ 6種</div>' +
          '<div class="dg-tab-btn" data-dg-tab="props" role="button" tabindex="0">扉＆壁</div>' +
        '</div>' +
        '<div class="dg-info-bar">' +
          '<div class="dg-info-main">' +
            '<div id="dg-info-title" class="dg-info-title">-</div>' +
            '<div id="dg-info-meta" class="dg-info-meta">-</div>' +
          '</div>' +
          '<div id="dg-compare-box" class="dg-compare-box is-hidden">' +
            '<div class="dg-preview-slot"><canvas id="dg-canvas-lg" class="dg-canvas-lg"></canvas><span>拡大</span></div>' +
            '<div class="dg-preview-slot"><canvas id="dg-canvas-sm" class="dg-canvas-sm"></canvas><span>実機32px</span></div>' +
          '</div>' +
          '<div id="dg-action-btn" class="dg-action-btn is-hidden" role="button" tabindex="0">実行</div>' +
        '</div>' +
        '<div id="dg-grid" class="dg-grid"></div>' +
      '</div>' +
    '</div>';

  appRoot.appendChild(tpl.content);

  dom.overlay = appRoot.querySelector('#debug-gallery-overlay');
  dom.stageArea = appRoot.querySelector('#dg-stage-area');
  dom.btnAngle = appRoot.querySelector('#dg-btn-angle');
  dom.btnBg = appRoot.querySelector('#dg-btn-bg');
  dom.btnClose = appRoot.querySelector('#dg-btn-close');
  dom.stageHint = appRoot.querySelector('#dg-stage-hint');
  dom.tabBtns = Array.from(appRoot.querySelectorAll('[data-dg-tab]'));
  dom.infoTitle = appRoot.querySelector('#dg-info-title');
  dom.infoMeta = appRoot.querySelector('#dg-info-meta');
  dom.compareBox = appRoot.querySelector('#dg-compare-box');
  dom.canvasLg = appRoot.querySelector('#dg-canvas-lg');
  dom.canvasSm = appRoot.querySelector('#dg-canvas-sm');
  dom.actionBtn = appRoot.querySelector('#dg-action-btn');
  dom.grid = appRoot.querySelector('#dg-grid');

  // オーバーレイ全体の背景ラバーバンド遮断（.dg-grid 内のみ縦スクロール許可）
  if (dom.overlay) {
    dom.overlay.addEventListener('touchmove', (e) => {
      const target = e.target && typeof e.target.closest === 'function' ? e.target : null;
      if (target && target.closest('.dg-grid')) {
        e.stopPropagation();
        return;
      }
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
    }, { passive: false });
  }

  // 上半分透明エリア：指スワイプ360°回転＆上下仰角チルト専有（背後誤爆ゼロ）
  if (dom.stageArea) {
    const startDrag = (clientX, clientY, pid) => {
      state.isDragging = true;
      state.dragPointerId = pid;
      state.lastDragX = clientX;
      state.lastDragY = clientY;
    };
    const moveDrag = (clientX, clientY) => {
      if (!state.isDragging) return;
      const dx = clientX - state.lastDragX;
      const dy = clientY - state.lastDragY;
      state.lastDragX = clientX;
      state.lastDragY = clientY;
      state.yawRad += dx * 0.013;
      state.pitchDeg = clamp(state.pitchDeg + dy * 0.36, 15, 85);
    };
    const endDrag = () => {
      state.isDragging = false;
      state.dragPointerId = null;
    };

    dom.stageArea.addEventListener('touchstart', (e) => {
      const target = e.target && typeof e.target.closest === 'function' ? e.target : null;
      if (target && target.closest('[role="button"]')) return;
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      const t = e.changedTouches && e.changedTouches[0];
      if (t) startDrag(t.clientX, t.clientY, t.identifier);
    }, { passive: false });

    dom.stageArea.addEventListener('touchmove', (e) => {
      if (!state.isDragging) return;
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      const touches = e.changedTouches || [];
      for (let i = 0; i < touches.length; i++) {
        if (touches[i].identifier === state.dragPointerId) {
          moveDrag(touches[i].clientX, touches[i].clientY);
          break;
        }
      }
    }, { passive: false });

    dom.stageArea.addEventListener('touchend', (e) => {
      if (!state.isDragging) return;
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      endDrag();
    }, { passive: false });

    dom.stageArea.addEventListener('touchcancel', (e) => {
      e.stopPropagation();
      endDrag();
    }, { passive: true });

    // PC ブラウザ確認用マウスドラッグ
    dom.stageArea.addEventListener('mousedown', (e) => {
      const target = e.target && typeof e.target.closest === 'function' ? e.target : null;
      if (target && target.closest('[role="button"]')) return;
      e.preventDefault();
      e.stopPropagation();
      startDrag(e.clientX, e.clientY, -1);
    });
    window.addEventListener('mousemove', (e) => {
      if (!isOpen || !state.isDragging || state.dragPointerId !== -1) return;
      if (e.buttons === 0) {
        endDrag();
        return;
      }
      moveDrag(e.clientX, e.clientY);
    });
    window.addEventListener('mouseup', () => {
      if (state.isDragging && state.dragPointerId === -1) {
        endDrag();
      }
    });
  }

  // ボタンイベント結線
  bindSafeTap(dom.btnClose, () => {
    sound.playUiTap();
    closeDebugGallery();
  }, { debounceMs: 220 });

  bindSafeTap(dom.btnAngle, () => {
    sound.playUiTap();
    state.isGameAngle = !state.isGameAngle;
    state.pitchDeg = state.isGameAngle ? ANGLE_GAME_DEG : ANGLE_FRONT_DEG;
    if (state.isGameAngle) {
      state.yawRad = 0;
    }
    syncAngleButtonUI();
  }, { debounceMs: 140 });

  bindSafeTap(dom.btnBg, () => {
    sound.playUiTap();
    state.useGreenBg = !state.useGreenBg;
    syncGalleryBackground();
  }, { debounceMs: 140 });

  for (let i = 0; i < dom.tabBtns.length; i++) {
    const btn = dom.tabBtns[i];
    bindSafeTap(btn, () => {
      sound.playUiTap();
      switchGalleryTab(btn.dataset.dgTab || 'enemies');
    }, { debounceMs: 120 });
  }

  bindSafeTap(dom.actionBtn, () => {
    if (!ENABLE_DEBUG_TOOLS) return;
    if (state.tab === 'props' && state.selectedId === 'door') {
      sound.playUiTap();
      state.doorOpen = !state.doorOpen;
      if (g3d.activeMesh) {
        applyDoorVisualState(g3d.activeMesh, state.doorOpen, false);
      }
      syncInfoAndActionBar();
      return;
    }

    if (state.tab === 'items') {
      if (gameState.mode !== 'solo' || gameState.phase !== 'playing') return;
      sound.playUiTap();
      const targetType = state.selectedId;
      closeDebugGallery();
      if (typeof galleryCallbacks.onDropItem === 'function') {
        galleryCallbacks.onDropItem(targetType);
      }
    }
  }, { debounceMs: 200 });

  isMounted = true;
}

/* ============================================================================
 * 6. 公開制御 API ＆ main.js 一時停止ブロック連携フレーム描画
 * ========================================================================== */

/**
 * デザイン図鑑が開いているか返す
 * @returns {boolean}
 */
export function isDebugGalleryOpen() {
  return ENABLE_DEBUG_TOOLS && isOpen;
}

/**
 * デバッグ専用デザイン図鑑別画面を開く
 * @param {{onDropItem?: (itemType: string) => void, onAfterClose?: () => void}} [opts={}]
 * @returns {boolean}
 */
export function openDebugGallery(opts = {}) {
  if (!ENABLE_DEBUG_TOOLS) return false;

  if (opts && typeof opts === 'object') {
    if (typeof opts.onDropItem === 'function') galleryCallbacks.onDropItem = opts.onDropItem;
    if (typeof opts.onAfterClose === 'function') galleryCallbacks.onAfterClose = opts.onAfterClose;
  }

  mountGalleryDOM();
  if (!dom.overlay) return false;

  ensureGallery3DScene();
  isOpen = true;
  state.animTime = 0;
  state.isDragging = false;
  state.doorOpen = false;
  dom.overlay.classList.remove('is-hidden');

  syncGalleryBackground();
  switchGalleryTab(state.tab || 'enemies');
  renderDebugGalleryFrame(0.016);
  return true;
}

/**
 * デザイン図鑑別画面を閉じ、展示メッシュを解放して本編シーンを1フレーム即時復元（焼き付き防止）
 */
export function closeDebugGallery() {
  if (!ENABLE_DEBUG_TOOLS) return;
  const wasOpen = isOpen;
  isOpen = false;
  state.isDragging = false;
  state.dragPointerId = null;

  if (dom.overlay) {
    dom.overlay.classList.add('is-hidden');
  }
  clearActiveGalleryMesh();

  if (wasOpen) {
    // 図鑑描画による本編キャンバス焼き付きを防止するため必ず1フレーム即時再描画
    if (typeof galleryCallbacks.onAfterClose === 'function') {
      galleryCallbacks.onAfterClose();
    } else {
      renderScene();
    }
  }
}

/**
 * 1フレーム分の図鑑 3D シーン更新＆描画（main.js のデバッグ一時停止ブロックから 60fps で呼び出し）
 * - 既存 world3D.renderer をそのまま流用し、camera.setViewOffset() で上半分中央へ正確投影（setViewport / setScissor 汚染ゼロ）
 * @param {number} visDt 秒
 */
export function renderDebugGalleryFrame(visDt) {
  if (!ENABLE_DEBUG_TOOLS || !isOpen) return;
  if (gameState.isContextLost) return;
  if (!world3D.renderer || !g3d.scene || !g3d.camera) return;

  const safeDt = clamp(safeFinite(visDt, 0.016), 0, 0.05);
  state.animTime += safeDt;
  const t = state.animTime;

  // 環境マップ（IBL）を本編と完全共有（WebGL復帰後も自動追従）
  if (world3D.envTexture && g3d.scene.environment !== world3D.envTexture) {
    g3d.scene.environment = world3D.envTexture;
  }

  // 非ドラッグ時は敵8種のみゆったり自動回転（アイテム・扉は正面見下ろしで判読しやすい角度を維持）
  if (!state.isDragging && state.tab === 'enemies' && !state.isGameAngle) {
    state.yawRad += safeDt * 0.55;
  }

  // 選択中モデルのライブアニメーション更新
  if (g3d.activeMesh) {
    if (state.tab === 'enemies') {
      const meta = ENEMY_META[state.selectedId];
      const baseY = (meta && meta.wallPass) ? ENEMY_BASE_FLOAT_Y : 0;
      const bob = state.selectedId === ENEMY_TYPES.PONTAN
        ? Math.sin(t * 8.5) * 0.06
        : Math.abs(Math.sin(t * 9.0)) * 0.07;
      g3d.activeMesh.position.y = baseY + bob;

      if (state.selectedId === ENEMY_TYPES.PONTAN && g3d.flameRefs) {
        const mf = g3d.flameRefs.main;
        if (mf) {
          const sy = clamp(1.04 + Math.sin(t * 16.0) * 0.16, 0.82, 1.28);
          const sxz = 1 / Math.sqrt(sy);
          mf.scale.set(sxz, sy, sxz);
          mf.rotation.z = Math.sin(t * 13.5) * 0.12;
        }
        if (g3d.flameRefs.t0) g3d.flameRefs.t0.rotation.z = 0.34 + Math.sin(t * 17.0) * 0.16;
        if (g3d.flameRefs.t1) g3d.flameRefs.t1.rotation.z = -0.34 + Math.sin(t * 17.8 + 2.0) * 0.16;
        if (g3d.flameRefs.t2) g3d.flameRefs.t2.rotation.x = -0.30 + Math.sin(t * 15.2 + 4.0) * 0.14;
      }
    } else if (state.tab === 'items') {
      const icon = g3d.activeMesh.getObjectByName('item-icon');
      if (icon) {
        icon.rotation.y = 0;
        icon.position.y = 0.06 + Math.sin(t * 3.8) * 0.04;
      }
    } else if (state.tab === 'secrets') {
      const icon = g3d.activeMesh.getObjectByName('secret-icon');
      if (icon) {
        icon.rotation.y = 0;
        icon.position.y = 0.08 + Math.sin(t * 4.6) * 0.05;
      }
    } else if (state.tab === 'props' && state.selectedId === 'door') {
      // 案C ドアの 0.18s スライド収納／復帰 ＆ 黄金 ▼ ガイドボビングを図鑑内でも完全再現
      const ud = g3d.activeMesh.userData || {};
      const refs = ud.doorRefs;
      const leafPivot = refs && refs.leafPivot;
      const guide = refs && refs.guide;
      const stairs = refs && refs.stairs;

      const targetProg = state.doorOpen ? 1 : 0;
      let curProg = Number.isFinite(ud.openProgress) ? ud.openProgress : targetProg;
      const step = safeDt / GALLERY_DOOR_SLIDE_SEC;
      if (curProg < targetProg) curProg = Math.min(targetProg, curProg + step);
      else if (curProg > targetProg) curProg = Math.max(targetProg, curProg - step);
      ud.openProgress = curProg;

      if (leafPivot) {
        if (curProg >= 0.999 && targetProg >= 1) {
          leafPivot.visible = false;
          leafPivot.scale.set(1, 1, 0.01);
        } else {
          leafPivot.visible = true;
          const eased = curProg * curProg * (3 - 2 * curProg);
          leafPivot.scale.set(1, 1, Math.max(0.01, 1.0 - eased));
        }
      }
      if (guide) {
        guide.visible = state.doorOpen;
        if (state.doorOpen) {
          guide.position.y = GALLERY_DOOR_GUIDE_BASE_Y + Math.sin(t * 5.2) * GALLERY_DOOR_GUIDE_BOB_AMP;
        }
      }
      if (stairs && stairs.material && 'emissiveIntensity' in stairs.material) {
        stairs.material.emissiveIntensity = state.doorOpen ? (0.14 + Math.sin(t * 3.4) * 0.04) : 0;
      }
    } else if (state.tab === 'props' && state.selectedId === 'bomb') {
      const spark = g3d.activeMesh.getObjectByName('bomb-spark');
      if (spark) {
        spark.rotation.y = t * 14.0;
        spark.scale.setScalar(0.85 + Math.sin(t * 28.0) * 0.35);
      }
    }
  }

  // カメラ配置 ＆ 上半分透明エリア中央への厳密オフセット投影（setViewport/setScissor 非使用）
  const vw = Math.max(1, viewportState.w || window.innerWidth || 390);
  const vh = Math.max(1, viewportState.h || window.innerHeight || 844);
  const stageRect = dom.stageArea ? dom.stageArea.getBoundingClientRect() : null;
  const stageCenterY = (stageRect && stageRect.height > 40)
    ? (stageRect.top + stageRect.height * 0.54)
    : (vh * 0.26);
  const viewOffsetY = Math.round(vh * 0.5 - stageCenterY);

  g3d.camera.aspect = vw / vh;
  g3d.camera.setViewOffset(vw, vh, 0, viewOffsetY, vw, vh);

  const pitchRad = THREE.MathUtils.degToRad(clamp(state.pitchDeg, 15, 85));
  const dist = (state.tab === 'enemies') ? 6.4 : 6.0;
  const lookY = (state.tab === 'enemies') ? 0.62 : 0.32;

  const horiz = dist * Math.cos(pitchRad);
  g3d.camera.position.set(
    Math.sin(state.yawRad) * horiz,
    lookY + dist * Math.sin(pitchRad),
    Math.cos(state.yawRad) * horiz
  );
  g3d.camera.lookAt(0, lookY, 0);

  try {
    world3D.renderer.render(g3d.scene, g3d.camera);
  } catch (err) {
    console.warn('[DebugGallery] Render error:', err);
  }
}