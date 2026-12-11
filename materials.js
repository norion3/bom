/**
 * materials.js
 * @version v2.1 (Bomberman 3-Variant Rounded 3-Layer Cross Blast Mesh, Depth-Safe RenderOrder & O(1) Variant Configurator - Phase U2)
 * @changes
 *   - createBlastMesh() を従来の単一立方体から「①中心クロスハブ＋白熱衝撃リング（blast-center / blast-ring）」「②中間連続丸みビーム（blast-mid / 根元ピボット blast-mid-pivot・長さ 1.08u オーバーラップ）」「③先端丸み穂先チップ（blast-tip / 根元ピボット blast-tip-pivot）」の3種切替式へ刷新
 *   - 3層炎カラーを高コントラスト設計（外炎: 鮮烈紅赤 #ef4444 opacity 0.56・depthWrite:false・renderOrder 1 / 中炎: 鮮烈黄橙 #fbbf24 opacity 0.88・depthWrite:false・renderOrder 2 / 芯炎: 純白 #fffbeb 不透明・renderOrder 3）へ刷新し、十字交差・オーバーラップ部の Z ファイティングを完全防止
 *   - プール借り出し／返却時に O(1) で形状切替・DIRS_4[dirIdx].rotY 回転・ピボット＆衝撃リング初期化を行う configureBlastMeshVariant(mesh, dirIdx, isEnd) を追加
 *   - 上記爆風メッシュ刷新以外の全リソース・ロボット・敵8種・アイテム8種・爆弾・レンガ・扉・AnimController は v2.0 のまま 100% 維持
 *
 * @history
 *   - v2.0 (Phase 6): Three.js 単一エントリ・共有キャッシュ・disposeHierarchy・無改造 robo_model.glb 4色化＆3モーフ AnimController・かわいい敵8種・2層台座アイテム8種・爆弾/爆風/レンガ/扉工場を実装
 *
 * Tier 2 機構モジュール：Three.js 単一エントリ・GPUリソース共有キャッシュ・全3Dメッシュ生成工場
 */

import * as THREE from 'https://esm.sh/three@0.160.0';
import {
  DIRS_4,
  ROBOT_COLORS,
  ENEMY_TYPES,
  ENEMY_META,
  ITEM_TYPES,
  ITEM_META,
  TILE_SIZE,
  clamp,
  safeFinite
} from './constants.js?v=1';

// 他モジュール（world.js / camera.js / entity.js / presentation.js 等）が必ず同一 Three.js インスタンスを共有するための再エクスポート
export { THREE };

/* ============================================================================
 * 1. 共有ジオメトリ ＆ マテリアルキャッシュ（第5章 5.3 3D WebGL 最適化準拠）
 * ========================================================================== */

/** パラメータキー → 共有 Geometry */
const geometryCache = new Map();
/** パラメータキー → 共有 Material */
const materialCache = new Map();

/** disposeHierarchy() で誤破棄しないよう保護する共有リソース集合 */
export const sharedGeometriesSet = new Set();
export const sharedMaterialsSet = new Set();

/**
 * 共有ジオメトリをキャッシュ取得（未登録時のみ生成して sharedGeometriesSet へ登録）
 * @param {string} key キャッシュ一意キー
 * @param {() => THREE.BufferGeometry} factory 生成関数
 * @returns {THREE.BufferGeometry}
 */
export function getSharedGeometry(key, factory) {
  let geo = geometryCache.get(key);
  if (!geo) {
    geo = factory();
    geometryCache.set(key, geo);
    sharedGeometriesSet.add(geo);
  }
  return geo;
}

/**
 * 共有マテリアルをキャッシュ取得（未登録時のみ生成して sharedMaterialsSet へ登録）
 * @param {string} key キャッシュ一意キー
 * @param {() => THREE.Material} factory 生成関数
 * @returns {THREE.Material}
 */
export function getSharedMaterial(key, factory) {
  let mat = materialCache.get(key);
  if (!mat) {
    mat = factory();
    materialCache.set(key, mat);
    sharedMaterialsSet.add(mat);
  }
  return mat;
}

/**
 * よく使う BoxGeometry のパラメータキー共有取得
 * @param {number} w
 * @param {number} h
 * @param {number} d
 * @returns {THREE.BoxGeometry}
 */
export function getSharedBoxGeo(w, h, d) {
  const rw = Math.round(safeFinite(w, 1) * 1000);
  const rh = Math.round(safeFinite(h, 1) * 1000);
  const rd = Math.round(safeFinite(d, 1) * 1000);
  return getSharedGeometry(`box_${rw}_${rh}_${rd}`, () => new THREE.BoxGeometry(w, h, d));
}

/**
 * よく使う CylinderGeometry のパラメータキー共有取得
 * @param {number} rt
 * @param {number} rb
 * @param {number} h
 * @param {number} [seg=8]
 * @returns {THREE.CylinderGeometry}
 */
export function getSharedCylinderGeo(rt, rb, h, seg = 8) {
  const k = `cyl_${Math.round(rt * 1000)}_${Math.round(rb * 1000)}_${Math.round(h * 1000)}_${seg}`;
  return getSharedGeometry(k, () => new THREE.CylinderGeometry(rt, rb, h, seg));
}

/**
 * よく使う MeshStandardMaterial のキャッシュ取得
 * @param {string} key
 * @param {object} params
 * @returns {THREE.MeshStandardMaterial}
 */
export function getSharedStandardMat(key, params) {
  return getSharedMaterial(`std_${key}`, () => new THREE.MeshStandardMaterial(params));
}

/**
 * よく使う MeshBasicMaterial のキャッシュ取得
 * @param {string} key
 * @param {object} params
 * @returns {THREE.MeshBasicMaterial}
 */
export function getSharedBasicMat(key, params) {
  return getSharedMaterial(`bas_${key}`, () => new THREE.MeshBasicMaterial(params));
}

/**
 * 階層内の非共有ジオメトリ・マテリアルおよび InstancedMesh バッファを安全に解放する（共有キャッシュは完全保護）
 * ステージ切替・エンティティ一括破棄時に呼び出すことで GPU メモリリークを防止
 * @param {THREE.Object3D|null|undefined} root
 */
export function disposeHierarchy(root) {
  if (!root || typeof root.traverse !== 'function') return;
  try {
    root.traverse((obj) => {
      if (obj.isInstancedMesh && typeof obj.dispose === 'function') {
        try {
          obj.dispose();
        } catch (_e) {}
      }
      if (obj.geometry && !sharedGeometriesSet.has(obj.geometry)) {
        try {
          obj.geometry.dispose();
        } catch (_e) {}
      }
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (let i = 0; i < mats.length; i++) {
          const m = mats[i];
          if (m && !sharedMaterialsSet.has(m)) {
            try {
              m.dispose();
            } catch (_e) {}
          }
        }
      }
    });
  } catch (err) {
    console.warn('[Materials] disposeHierarchy error:', err);
  }
}

/* ============================================================================
 * 2. パーティクル用共有ジオメトリ ＆ 色別マテリアル取得（ゼロリーク）
 * ========================================================================== */

/**
 * パーティクル共通キューブジオメトリを取得
 * @returns {THREE.BoxGeometry}
 */
export function getParticleGeometry() {
  return getSharedGeometry('particle_box_14', () => new THREE.BoxGeometry(0.14, 0.14, 0.14));
}

/**
 * パーティクル用の色別共有マテリアルを取得
 * @param {number} colorHex
 * @returns {THREE.MeshBasicMaterial}
 */
export function getParticleMaterial(colorHex) {
  const safeHex = Number.isFinite(colorHex) ? (colorHex >>> 0) : 0xfbbf24;
  return getSharedMaterial(`particle_mat_${safeHex}`, () => new THREE.MeshBasicMaterial({ color: safeHex }));
}

/* ============================================================================
 * 3. 爆弾・リモコンターゲットリング・ボンバーマン風 3種3層十字爆風メッシュ工場
 * ========================================================================== */

/**
 * 爆弾本体の共有マテリアル取得（通常: 艶あり濃紺鉄 / 爆発直前警告: 赤熱発光）
 * @param {boolean} isWarning
 * @returns {THREE.MeshStandardMaterial}
 */
export function getBombBodyMaterial(isWarning = false) {
  if (isWarning) {
    return getSharedStandardMat('bomb_body_warn', {
      color: 0xef4444,
      emissive: 0xf97316,
      emissiveIntensity: 0.78,
      metalness: 0.45,
      roughness: 0.22
    });
  }
  return getSharedStandardMat('bomb_body_normal', {
    color: 0x1e293b,
    emissive: 0x0f172a,
    emissiveIntensity: 0.20,
    metalness: 0.75,
    roughness: 0.24
  });
}

/**
 * 1) ボンバーマン爆弾メッシュ生成（プール事前確保用・全共有リソース）
 * @returns {THREE.Group}
 */
export function createBombMesh() {
  const group = new THREE.Group();

  // 本体球体（1マス 1.0u に対し直径 0.72u で視認性＆余裕クリアランス両立）
  const bodyGeo = getSharedGeometry('bomb_sphere_36', () => new THREE.SphereGeometry(0.36, 16, 14));
  const body = new THREE.Mesh(bodyGeo, getBombBodyMaterial(false));
  body.name = 'bomb-body';
  body.position.y = 0.36;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // 上部メタリック口金
  const capGeo = getSharedCylinderGeo(0.12, 0.14, 0.10, 12);
  const capMat = getSharedStandardMat('bomb_cap_metal', {
    color: 0x94a3b8,
    metalness: 0.85,
    roughness: 0.22
  });
  const cap = new THREE.Mesh(capGeo, capMat);
  cap.position.y = 0.72;
  group.add(cap);

  // 斜め導火線
  const wickGeo = getSharedCylinderGeo(0.032, 0.036, 0.22, 8);
  const wickMat = getSharedStandardMat('bomb_wick', {
    color: 0xfef3c7,
    roughness: 0.85
  });
  const wick = new THREE.Mesh(wickGeo, wickMat);
  wick.position.set(0.05, 0.83, 0.02);
  wick.rotation.z = -0.36;
  group.add(wick);

  // 導火線先端のチリチリ発光スパーク
  const sparkGeo = getSharedGeometry('bomb_spark_octa', () => new THREE.OctahedronGeometry(0.095, 0));
  const sparkMat = getSharedBasicMat('bomb_spark_basic', { color: 0xfde047 });
  const spark = new THREE.Mesh(sparkGeo, sparkMat);
  spark.name = 'bomb-spark';
  spark.position.set(0.10, 0.93, 0.03);
  group.add(spark);

  return group;
}

/**
 * 2) リモコン所持時の「次にBボタンで起爆される爆弾」シアン・ターゲットリング生成
 * @returns {THREE.Group}
 */
export function createRemoteTargetRingMesh() {
  const group = new THREE.Group();
  group.name = 'remote-target-ring';

  const ringGeo = getSharedGeometry('remote_ring_torus', () => {
    const g = new THREE.TorusGeometry(0.45, 0.036, 8, 24);
    g.rotateX(Math.PI / 2);
    return g;
  });
  const ringMat = getSharedBasicMat('remote_ring_cyan', {
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.92
  });
  group.add(new THREE.Mesh(ringGeo, ringMat));

  // 4方向の照準ティック
  const tickGeo = getSharedBoxGeo(0.06, 0.04, 0.14);
  const tickMat = getSharedBasicMat('remote_tick_white', { color: 0xe0f2fe });
  const tickOffsets = [
    [0, 0, -0.45, 0],
    [0, 0,  0.45, 0],
    [-0.45, 0, 0, Math.PI * 0.5],
    [ 0.45, 0, 0, Math.PI * 0.5]
  ];
  for (let i = 0; i < tickOffsets.length; i++) {
    const [tx, ty, tz, ry] = tickOffsets[i];
    const tick = new THREE.Mesh(tickGeo, tickMat);
    tick.position.set(tx, ty, tz);
    tick.rotation.y = ry;
    group.add(tick);
  }

  group.visible = false;
  return group;
}

/**
 * 3) ボンバーマン風 3種切替式・高コントラスト3層十字爆風1セル分メッシュ生成（プール64枠用・全共有リソース）
 * - ① blast-center: 中心クロスハブ（丸み3層爆発コア球＋4方向極太ジョイント＋白熱衝撃リング）
 * - ② blast-mid:    中間連続丸みビーム（根元ピボット z=-0.54 基準・長さ 1.08u オーバーラップで隙間 0.000u）
 * - ③ blast-tip:    先端丸み穂先チップ（根元ピボット z=-0.54 基準・テーパー円筒＋丸み先端球）
 * - 全透過層へ depthWrite:false ＆ renderOrder（外1→中2→芯3→衝撃リング4）を設定し Z ファイティング完全防止
 *
 * @returns {THREE.Group}
 */
export function createBlastMesh() {
  const group = new THREE.Group();

  // --- 3層高コントラスト共有マテリアル（レンガ色と明確分離＋深度競合ゼロ） ---
  const outerMat = getSharedBasicMat('blast_v2_outer_red', {
    color: 0xef4444,
    transparent: true,
    opacity: 0.56,
    depthWrite: false
  });
  const midMat = getSharedBasicMat('blast_v2_mid_amber', {
    color: 0xfbbf24,
    transparent: true,
    opacity: 0.88,
    depthWrite: false
  });
  const coreMat = getSharedBasicMat('blast_v2_core_white', {
    color: 0xfffbeb,
    transparent: false,
    depthWrite: true
  });
  const ringMat = getSharedBasicMat('blast_v2_shock_ring', {
    color: 0xfffbeb,
    transparent: true,
    opacity: 0.84,
    depthWrite: false
  });

  const addLayerMesh = (parent, geo, mat, order, yPos = 0, zPos = 0, sy = 0.78) => {
    const m = new THREE.Mesh(geo, mat);
    m.renderOrder = order;
    m.position.set(0, yPos, zPos);
    m.scale.set(1, sy, 1);
    parent.add(m);
    return m;
  };

  const BEAM_Y = 0.36;

  // --------------------------------------------------------------------------
  // ① 中心クロスハブ（dirIdx === -1）
  // --------------------------------------------------------------------------
  const centerGroup = new THREE.Group();
  centerGroup.name = 'blast-center';

  const coreSphereOuter = getSharedGeometry('blast_c_sph_o', () => new THREE.SphereGeometry(0.48, 14, 10));
  const coreSphereMid = getSharedGeometry('blast_c_sph_m', () => new THREE.SphereGeometry(0.35, 12, 10));
  const coreSphereIn = getSharedGeometry('blast_c_sph_c', () => new THREE.SphereGeometry(0.21, 10, 8));

  addLayerMesh(centerGroup, coreSphereOuter, outerMat, 1, BEAM_Y, 0, 0.78);
  addLayerMesh(centerGroup, coreSphereMid, midMat, 2, BEAM_Y, 0, 0.78);
  addLayerMesh(centerGroup, coreSphereIn, coreMat, 3, BEAM_Y, 0, 0.78);

  // 4方向の根元を隙間なく繋ぐ極太クロスジョイント（Z軸＆X軸）
  const jointZOuter = getSharedGeometry('blast_j_z_o', () => {
    const g = new THREE.CylinderGeometry(0.43, 0.43, 1.06, 12);
    g.rotateX(Math.PI / 2);
    return g;
  });
  const jointZMid = getSharedGeometry('blast_j_z_m', () => {
    const g = new THREE.CylinderGeometry(0.31, 0.31, 1.06, 10);
    g.rotateX(Math.PI / 2);
    return g;
  });
  const jointZCore = getSharedGeometry('blast_j_z_c', () => {
    const g = new THREE.CylinderGeometry(0.17, 0.17, 1.06, 8);
    g.rotateX(Math.PI / 2);
    return g;
  });
  const jointXOuter = getSharedGeometry('blast_j_x_o', () => {
    const g = new THREE.CylinderGeometry(0.43, 0.43, 1.06, 12);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const jointXMid = getSharedGeometry('blast_j_x_m', () => {
    const g = new THREE.CylinderGeometry(0.31, 0.31, 1.06, 10);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const jointXCore = getSharedGeometry('blast_j_x_c', () => {
    const g = new THREE.CylinderGeometry(0.17, 0.17, 1.06, 8);
    g.rotateZ(Math.PI / 2);
    return g;
  });

  addLayerMesh(centerGroup, jointZOuter, outerMat, 1, BEAM_Y, 0, 0.78);
  addLayerMesh(centerGroup, jointXOuter, outerMat, 1, BEAM_Y, 0, 0.78);
  addLayerMesh(centerGroup, jointZMid, midMat, 2, BEAM_Y, 0, 0.78);
  addLayerMesh(centerGroup, jointXMid, midMat, 2, BEAM_Y, 0, 0.78);
  addLayerMesh(centerGroup, jointZCore, coreMat, 3, BEAM_Y, 0, 0.78);
  addLayerMesh(centerGroup, jointXCore, coreMat, 3, BEAM_Y, 0, 0.78);

  // 起爆瞬間のみ広がる白熱衝撃波リング
  const shockRingGeo = getSharedGeometry('blast_shock_torus', () => {
    const g = new THREE.TorusGeometry(0.44, 0.058, 8, 24);
    g.rotateX(Math.PI / 2);
    return g;
  });
  const ringMesh = new THREE.Mesh(shockRingGeo, ringMat);
  ringMesh.name = 'blast-ring';
  ringMesh.renderOrder = 4;
  ringMesh.position.y = BEAM_Y;
  centerGroup.add(ringMesh);

  group.add(centerGroup);

  // --------------------------------------------------------------------------
  // ② 中間連続丸みビーム（dirIdx >= 0 && !isEnd：根元ピボット z = -0.54 基準）
  // --------------------------------------------------------------------------
  const midGroup = new THREE.Group();
  midGroup.name = 'blast-mid';

  const midPivot = new THREE.Group();
  midPivot.name = 'blast-mid-pivot';
  midPivot.position.set(0, BEAM_Y, -0.54);

  const midCylOuter = getSharedGeometry('blast_m_cyl_o', () => {
    const g = new THREE.CylinderGeometry(0.43, 0.43, 1.08, 12);
    g.rotateX(Math.PI / 2);
    g.translate(0, 0, 0.54);
    return g;
  });
  const midCylMid = getSharedGeometry('blast_m_cyl_m', () => {
    const g = new THREE.CylinderGeometry(0.31, 0.31, 1.08, 10);
    g.rotateX(Math.PI / 2);
    g.translate(0, 0, 0.54);
    return g;
  });
  const midCylCore = getSharedGeometry('blast_m_cyl_c', () => {
    const g = new THREE.CylinderGeometry(0.17, 0.17, 1.08, 8);
    g.rotateX(Math.PI / 2);
    g.translate(0, 0, 0.54);
    return g;
  });

  addLayerMesh(midPivot, midCylOuter, outerMat, 1, 0, 0, 0.78);
  addLayerMesh(midPivot, midCylMid, midMat, 2, 0, 0, 0.78);
  addLayerMesh(midPivot, midCylCore, coreMat, 3, 0, 0, 0.78);

  midGroup.add(midPivot);
  midGroup.visible = false;
  group.add(midGroup);

  // --------------------------------------------------------------------------
  // ③ 先端丸み穂先チップ（dirIdx >= 0 && isEnd：根元ピボット z = -0.54 基準）
  //    根元断面は中間ビームと完全一致（0.43 / 0.31 / 0.17）→ 先端へ丸く収束
  // --------------------------------------------------------------------------
  const tipGroup = new THREE.Group();
  tipGroup.name = 'blast-tip';

  const tipPivot = new THREE.Group();
  tipPivot.name = 'blast-tip-pivot';
  tipPivot.position.set(0, BEAM_Y, -0.54);

  // テーパー本体（+Y=top が rotateX(+PI/2) で +Z=先端、-Y=bottom が -Z=根元へ一致）
  const tipBodyOuter = getSharedGeometry('blast_t_cyl_o', () => {
    const g = new THREE.CylinderGeometry(0.28, 0.43, 0.64, 12);
    g.rotateX(Math.PI / 2);
    g.translate(0, 0, 0.32);
    return g;
  });
  const tipCapOuter = getSharedGeometry('blast_t_cap_o', () => {
    const g = new THREE.SphereGeometry(0.28, 12, 10);
    g.translate(0, 0, 0.64);
    return g;
  });

  const tipBodyMid = getSharedGeometry('blast_t_cyl_m', () => {
    const g = new THREE.CylinderGeometry(0.19, 0.31, 0.64, 10);
    g.rotateX(Math.PI / 2);
    g.translate(0, 0, 0.32);
    return g;
  });
  const tipCapMid = getSharedGeometry('blast_t_cap_m', () => {
    const g = new THREE.SphereGeometry(0.19, 10, 8);
    g.translate(0, 0, 0.64);
    return g;
  });

  const tipBodyCore = getSharedGeometry('blast_t_cyl_c', () => {
    const g = new THREE.CylinderGeometry(0.10, 0.17, 0.58, 8);
    g.rotateX(Math.PI / 2);
    g.translate(0, 0, 0.29);
    return g;
  });
  const tipCapCore = getSharedGeometry('blast_t_cap_c', () => {
    const g = new THREE.SphereGeometry(0.10, 8, 8);
    g.translate(0, 0, 0.58);
    return g;
  });

  addLayerMesh(tipPivot, tipBodyOuter, outerMat, 1, 0, 0, 0.78);
  addLayerMesh(tipPivot, tipCapOuter, outerMat, 1, 0, 0, 0.78);
  addLayerMesh(tipPivot, tipBodyMid, midMat, 2, 0, 0, 0.78);
  addLayerMesh(tipPivot, tipCapMid, midMat, 2, 0, 0, 0.78);
  addLayerMesh(tipPivot, tipBodyCore, coreMat, 3, 0, 0, 0.78);
  addLayerMesh(tipPivot, tipCapCore, coreMat, 3, 0, 0, 0.78);

  tipGroup.add(tipPivot);
  tipGroup.visible = false;
  group.add(tipGroup);

  // 毎フレームのアニメーション更新を O(1)・ゼロ検索で行うための直接参照キャッシュ
  group.userData.blastRefs = {
    center: centerGroup,
    ring: ringMesh,
    mid: midGroup,
    midPivot,
    tip: tipGroup,
    tipPivot
  };
  group.userData.blastVariant = 'center';

  return group;
}

/**
 * プールから借り出した爆風メッシュの形状バリアント（中心／中間／先端）と向きを O(1) で設定
 * @param {THREE.Group|null} mesh
 * @param {number} [dirIdx=-1] -1:中心 / 0:上 / 1:下 / 2:左 / 3:右（DIRS_4 準拠）
 * @param {boolean} [isEnd=false] 爆風先端セルの場合 true
 */
export function configureBlastMeshVariant(mesh, dirIdx = -1, isEnd = false) {
  if (!mesh) return;
  const refs = mesh.userData && mesh.userData.blastRefs;
  if (!refs) return;

  const isCenter = !Number.isFinite(dirIdx) || dirIdx < 0;
  const isTip = !isCenter && Boolean(isEnd);
  const isMid = !isCenter && !isTip;

  refs.center.visible = isCenter;
  refs.mid.visible = isMid;
  refs.tip.visible = isTip;

  mesh.scale.set(1, 1, 1);
  refs.center.scale.set(1, 1, 1);
  refs.midPivot.scale.set(1, 1, 1);
  refs.tipPivot.scale.set(1, 1, 1);

  if (refs.ring) {
    refs.ring.visible = isCenter;
    refs.ring.scale.set(0.4, 1, 0.4);
  }

  if (isCenter) {
    mesh.rotation.set(0, 0, 0);
    mesh.userData.blastVariant = 'center';
  } else {
    const dir = DIRS_4[clamp(Math.floor(dirIdx), 0, DIRS_4.length - 1)] || DIRS_4[0];
    mesh.rotation.set(0, dir.rotY, 0);
    mesh.userData.blastVariant = isTip ? 'tip' : 'mid';
  }
}

/* ============================================================================
 * 4. 地形（破壊可能ソフトレンガ）・出口の扉＆緑光柱メッシュ工場
 * ========================================================================== */

/**
 * 4) 破壊可能ソフトブロック（レンガ）メッシュ生成（68度見下ろしで上面の目地がくっきり見える設計）
 * @param {number} [brickHex=0xb45309]
 * @returns {THREE.Group}
 */
export function createSoftBrickMesh(brickHex = 0xb45309) {
  const safeHex = Number.isFinite(brickHex) ? (brickHex >>> 0) : 0xb45309;
  const group = new THREE.Group();

  // レンガ本体ブロック（1マス 1.0u に対し 0.94u でマス境界を鮮明化）
  const baseGeo = getSharedBoxGeo(TILE_SIZE * 0.94, 0.72, TILE_SIZE * 0.94);
  const baseMat = getSharedStandardMat(`soft_brick_body_${safeHex}`, {
    color: safeHex,
    roughness: 0.76,
    metalness: 0.08
  });
  const base = new THREE.Mesh(baseGeo, baseMat);
  base.position.y = 0.36;
  base.castShadow = true;
  base.receiveShadow = true;
  group.add(base);

  // 上面目地ライン（十字＋段違いレンガ感を最小メッシュで表現）
  const mortarMat = getSharedStandardMat('soft_brick_mortar', {
    color: 0x451a03,
    roughness: 0.9
  });
  const lineZGeo = getSharedBoxGeo(TILE_SIZE * 0.95, 0.04, 0.07);
  const lineZ = new THREE.Mesh(lineZGeo, mortarMat);
  lineZ.position.set(0, 0.715, 0);
  group.add(lineZ);

  const lineXGeo = getSharedBoxGeo(0.07, 0.04, TILE_SIZE * 0.48);
  const lineXTop = new THREE.Mesh(lineXGeo, mortarMat);
  lineXTop.position.set(-0.20, 0.715, -0.22);
  group.add(lineXTop);

  const lineXBot = new THREE.Mesh(lineXGeo, mortarMat);
  lineXBot.position.set(0.20, 0.715, 0.22);
  group.add(lineXBot);

  return group;
}

/**
 * 5) 出口の扉メッシュ生成（封印中＝赤ロック / 全敵撃破で開錠＝エメラルドグリーン発光＋緑光柱）
 * @returns {THREE.Group}
 */
export function createDoorMesh() {
  const group = new THREE.Group();
  group.name = 'exit-door';

  // 外枠スチールフレーム
  const frameGeo = getSharedBoxGeo(0.84, 0.10, 0.84);
  const frameMat = getSharedStandardMat('door_frame_steel', {
    color: 0x334155,
    metalness: 0.72,
    roughness: 0.28
  });
  const frame = new THREE.Mesh(frameGeo, frameMat);
  frame.position.y = 0.05;
  frame.receiveShadow = true;
  group.add(frame);

  // 中央ハッチパネル（開錠時に赤→エメラルドへ切替）
  const panelGeo = getSharedBoxGeo(0.64, 0.12, 0.64);
  const panelLockedMat = getSharedStandardMat('door_panel_locked', {
    color: 0x9f1239,
    emissive: 0xe11d48,
    emissiveIntensity: 0.32,
    metalness: 0.45,
    roughness: 0.32
  });
  const panel = new THREE.Mesh(panelGeo, panelLockedMat);
  panel.name = 'door-panel';
  panel.position.y = 0.065;
  group.add(panel);

  // 周囲ステータスグローリング
  const rimGeo = getSharedGeometry('door_status_ring', () => {
    const g = new THREE.TorusGeometry(0.42, 0.042, 8, 24);
    g.rotateX(Math.PI / 2);
    return g;
  });
  const rimLockedMat = getSharedBasicMat('door_rim_locked', {
    color: 0xf43f5e,
    transparent: true,
    opacity: 0.86
  });
  const rim = new THREE.Mesh(rimGeo, rimLockedMat);
  rim.name = 'door-rim';
  rim.position.y = 0.13;
  group.add(rim);

  // 開錠時のみ立ち上がるエメラルド光の柱
  const pillarGeo = getSharedCylinderGeo(0.32, 0.38, 2.6, 16);
  const pillarMat = getSharedBasicMat('door_light_pillar', {
    color: 0x34d399,
    transparent: true,
    opacity: 0.34,
    depthWrite: false
  });
  const pillar = new THREE.Mesh(pillarGeo, pillarMat);
  pillar.name = 'door-pillar';
  pillar.position.y = 1.38;
  pillar.visible = false;
  group.add(pillar);

  return group;
}

/**
 * 出口の扉の封印（赤）／開錠（エメラルド発光＋光柱）ビジュアルを共有マテリアルで即時切替
 * @param {THREE.Group|null} doorGroup
 * @param {boolean} isOpen
 */
export function applyDoorVisualState(doorGroup, isOpen) {
  if (!doorGroup) return;
  const panel = doorGroup.getObjectByName('door-panel');
  const rim = doorGroup.getObjectByName('door-rim');
  const pillar = doorGroup.getObjectByName('door-pillar');

  if (panel) {
    panel.material = isOpen
      ? getSharedStandardMat('door_panel_open', {
          color: 0x10b981,
          emissive: 0x34d399,
          emissiveIntensity: 0.82,
          metalness: 0.35,
          roughness: 0.22
        })
      : getSharedStandardMat('door_panel_locked', {
          color: 0x9f1239,
          emissive: 0xe11d48,
          emissiveIntensity: 0.32,
          metalness: 0.45,
          roughness: 0.32
        });
  }

  if (rim) {
    rim.material = isOpen
      ? getSharedBasicMat('door_rim_open', {
          color: 0x6ee7b7,
          transparent: true,
          opacity: 0.96
        })
      : getSharedBasicMat('door_rim_locked', {
          color: 0xf43f5e,
          transparent: true,
          opacity: 0.86
        });
  }

  if (pillar) {
    pillar.visible = Boolean(isOpen);
  }
}

/* ============================================================================
 * 5. かわいいマスコット敵キャラクター全8種メッシュ工場（既存DNA継承・68度最適化）
 * ========================================================================== */

/**
 * 共通のかわいい大きな目（白目＋黒目＋ハイライト）を敵グループへ装着
 * 68度見下ろしカメラでも表情がくっきり見えるようやや上寄り前面（y=0.52, z=0.30）へ配置
 * @param {THREE.Group} group
 * @param {number} [yPos=0.52]
 * @param {number} [zPos=0.31]
 * @param {number} [spread=0.145]
 */
function addCuteMascotEyes(group, yPos = 0.52, zPos = 0.31, spread = 0.145) {
  const eyeWhiteGeo = getSharedGeometry('mascot_eye_w', () => new THREE.SphereGeometry(0.11, 10, 8));
  const eyePupilGeo = getSharedGeometry('mascot_eye_p', () => new THREE.SphereGeometry(0.062, 8, 8));
  const eyeSparkGeo = getSharedGeometry('mascot_eye_s', () => new THREE.SphereGeometry(0.026, 6, 6));
  const whiteMat = getSharedBasicMat('white', { color: 0xffffff });
  const pupilMat = getSharedBasicMat('dark_slate', { color: 0x0f172a });

  const offsets = [-spread, spread];
  for (let i = 0; i < offsets.length; i++) {
    const ex = offsets[i];
    const ew = new THREE.Mesh(eyeWhiteGeo, whiteMat);
    ew.position.set(ex, yPos, zPos);
    group.add(ew);

    const ep = new THREE.Mesh(eyePupilGeo, pupilMat);
    ep.position.set(ex, yPos + 0.01, zPos + 0.068);
    group.add(ep);

    const es = new THREE.Mesh(eyeSparkGeo, whiteMat);
    es.position.set(ex + 0.022, yPos + 0.036, zPos + 0.108);
    group.add(es);
  }
}

/**
 * 全8種のかわいい敵キャラクター3Dメッシュを生成（すべて共有リソース活用・Z軸正円化）
 * @param {string} enemyType ENEMY_TYPES のいずれか
 * @returns {THREE.Group}
 */
export function createEnemyMesh(enemyType = ENEMY_TYPES.BALLOM) {
  const meta = ENEMY_META[enemyType] || ENEMY_META[ENEMY_TYPES.BALLOM];
  const group = new THREE.Group();

  // --------------------------------------------------------------------------
  // A) ポンタン（既存 fireball 4層メラメラ炎マスコットDNA完全継承）
  // --------------------------------------------------------------------------
  if (enemyType === ENEMY_TYPES.PONTAN) {
    const coreGeo = getSharedGeometry('fireball_core_v2', () => new THREE.SphereGeometry(0.24, 12, 10));
    const coreMat = getSharedStandardMat('fireball_core_mat_v2', {
      color: 0xfffbeb,
      emissive: 0xfde047,
      emissiveIntensity: 1.0,
      roughness: 0.15
    });
    const core = new THREE.Mesh(coreGeo, coreMat);
    core.position.set(0, 0.34, 0.02);
    group.add(core);

    const bodyGeo = getSharedGeometry('fireball_body_v2', () => new THREE.SphereGeometry(0.36, 14, 12));
    const bodyMat = getSharedStandardMat('fireball_body_mat_v2', {
      color: 0xf97316,
      emissive: 0xea580c,
      emissiveIntensity: 0.72,
      transparent: true,
      opacity: 0.88,
      roughness: 0.25
    });
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.name = 'enemy-body';
    body.position.set(0, 0.36, 0);
    body.castShadow = true;
    group.add(body);

    const mainFlameGroup = new THREE.Group();
    mainFlameGroup.name = 'fireball-flame-main';
    mainFlameGroup.position.set(0, 0.36, -0.02);

    const mainOuterGeo = getSharedGeometry('fireball_flame_main_outer', () => {
      const g = new THREE.ConeGeometry(0.28, 0.68, 10);
      g.translate(0, 0.34, 0);
      return g;
    });
    const mainOuterMat = getSharedStandardMat('fireball_flame_main_outer_mat', {
      color: 0xf97316,
      emissive: 0xef4444,
      emissiveIntensity: 0.85,
      transparent: true,
      opacity: 0.88,
      roughness: 0.22
    });
    mainFlameGroup.add(new THREE.Mesh(mainOuterGeo, mainOuterMat));

    const mainInnerGeo = getSharedGeometry('fireball_flame_main_inner', () => {
      const g = new THREE.ConeGeometry(0.15, 0.44, 8);
      g.translate(0, 0.22, 0);
      return g;
    });
    const mainInnerMat = getSharedBasicMat('fireball_flame_main_inner_mat', { color: 0xfef08a });
    mainFlameGroup.add(new THREE.Mesh(mainInnerGeo, mainInnerMat));
    group.add(mainFlameGroup);

    const tongueGeo = getSharedGeometry('fireball_tongue_cone', () => {
      const g = new THREE.ConeGeometry(0.13, 0.40, 8);
      g.translate(0, 0.20, 0);
      return g;
    });
    const tongueRedMat = getSharedStandardMat('fireball_tongue_red_mat', {
      color: 0xef4444,
      emissive: 0xdc2626,
      emissiveIntensity: 0.85,
      transparent: true,
      opacity: 0.86,
      roughness: 0.22
    });
    const tongueAmberMat = getSharedStandardMat('fireball_tongue_amber_mat', {
      color: 0xfbbf24,
      emissive: 0xf97316,
      emissiveIntensity: 0.85,
      transparent: true,
      opacity: 0.88,
      roughness: 0.22
    });

    const tongueSpecs = [
      { name: 'fireball-tongue-0', x: -0.22, y: 0.32, z:  0.02, rx:  0.00, rz:  0.34, mat: tongueRedMat },
      { name: 'fireball-tongue-1', x:  0.22, y: 0.32, z:  0.02, rx:  0.00, rz: -0.34, mat: tongueAmberMat },
      { name: 'fireball-tongue-2', x:  0.00, y: 0.36, z: -0.20, rx: -0.30, rz:  0.00, mat: tongueRedMat }
    ];
    for (let i = 0; i < tongueSpecs.length; i++) {
      const sp = tongueSpecs[i];
      const tongue = new THREE.Mesh(tongueGeo, sp.mat);
      tongue.name = sp.name;
      tongue.position.set(sp.x, sp.y, sp.z);
      tongue.rotation.set(sp.rx, 0, sp.rz);
      group.add(tongue);
    }

    addCuteMascotEyes(group, 0.44, 0.29, 0.135);
    group.scale.setScalar(meta.scale);
    return group;
  }

  // --------------------------------------------------------------------------
  // B) 壁通過ゴースト系（コンドリア＝青アメーバ / オバピー＝ピンクオバケ）
  // --------------------------------------------------------------------------
  if (meta.visualFamily === 'ghost') {
    const isKondoria = enemyType === ENEMY_TYPES.KONDORIA;
    const domeGeo = getSharedGeometry('enemy_ghost_dome', () => new THREE.SphereGeometry(0.38, 14, 12));
    const ghostMat = getSharedStandardMat(`enemy_ghost_${enemyType}`, {
      color: meta.bodyHex,
      emissive: meta.bodyHex,
      emissiveIntensity: 0.42,
      transparent: true,
      opacity: 0.86,
      roughness: 0.25,
      metalness: 0.15
    });

    const body = new THREE.Mesh(domeGeo, ghostMat);
    body.name = 'enemy-body';
    body.position.y = 0.44;
    body.scale.set(1.0, isKondoria ? 0.88 : 1.06, 1.0);
    body.castShadow = true;
    group.add(body);

    // 浮遊オーラリング（壁通過中でも位置が一目で分かる輪郭ガイド）
    const auraGeo = getSharedGeometry('enemy_ghost_aura', () => {
      const g = new THREE.TorusGeometry(0.36, 0.04, 8, 20);
      g.rotateX(Math.PI / 2);
      return g;
    });
    const auraMat = getSharedBasicMat(`enemy_ghost_aura_${enemyType}`, {
      color: meta.accentHex,
      transparent: true,
      opacity: 0.78
    });
    const aura = new THREE.Mesh(auraGeo, auraMat);
    aura.position.y = 0.14;
    group.add(aura);

    // 頭上アクセント（コンドリア: ぷにっとした水滴冠 / オバピー: かわいいツノ2本）
    const accMat = getSharedStandardMat(`enemy_acc_${enemyType}`, {
      color: meta.accentHex,
      emissive: meta.bodyHex,
      emissiveIntensity: 0.30,
      roughness: 0.28
    });
    if (isKondoria) {
      const dropGeo = getSharedGeometry('enemy_kondoria_drop', () => new THREE.SphereGeometry(0.14, 10, 8));
      const drop = new THREE.Mesh(dropGeo, accMat);
      drop.position.y = 0.78;
      group.add(drop);
    } else {
      const hornGeo = getSharedGeometry('enemy_ovape_horn', () => new THREE.ConeGeometry(0.08, 0.22, 8));
      [-0.16, 0.16].forEach((hx) => {
        const horn = new THREE.Mesh(hornGeo, accMat);
        horn.position.set(hx, 0.84, 0);
        horn.rotation.z = hx < 0 ? 0.28 : -0.28;
        group.add(horn);
      });
    }

    addCuteMascotEyes(group, 0.50, 0.30, 0.14);
    group.scale.setScalar(meta.scale);
    return group;
  }

  // --------------------------------------------------------------------------
  // C) 地上マスコット系（バロム / オニール / ダル / ミンボー / パース）
  //    既存 walker / spiky のぷっくり丸造形DNAを Z正円化（1.0）して68度最適化
  // --------------------------------------------------------------------------
  const bodyGeo = getSharedGeometry('enemy_mascot_sphere', () => new THREE.SphereGeometry(0.40, 14, 12));
  const bodyMat = getSharedStandardMat(`enemy_body_${enemyType}`, {
    color: meta.bodyHex,
    emissive: meta.bodyHex,
    emissiveIntensity: 0.12,
    roughness: 0.34,
    metalness: 0.22
  });
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  body.name = 'enemy-body';
  body.position.y = 0.44;
  body.castShadow = true;
  group.add(body);

  // ちょこちょこ歩くかわいい足
  const footGeo = getSharedBoxGeo(0.17, 0.12, 0.20);
  const footMat = getSharedStandardMat(`enemy_foot_${enemyType}`, {
    color: meta.accentHex,
    roughness: 0.45
  });
  const footL = new THREE.Mesh(footGeo, footMat);
  footL.position.set(-0.17, 0.06, 0.02);
  group.add(footL);
  const footR = new THREE.Mesh(footGeo, footMat);
  footR.position.set(0.17, 0.06, 0.02);
  group.add(footR);

  // 種類ごとの特徴的な頭上アクセント（上から見下ろしても一瞬で8種識別可能）
  const accMat = getSharedStandardMat(`enemy_top_acc_${enemyType}`, {
    color: meta.accentHex,
    emissive: meta.accentHex,
    emissiveIntensity: 0.25,
    roughness: 0.30,
    metalness: 0.32
  });

  if (enemyType === ENEMY_TYPES.PASS) {
    // パース：既存 spiky 譲りの赤い5本トゲクラウン
    const spikeGeo = getSharedGeometry('enemy_spike_cone', () => new THREE.ConeGeometry(0.11, 0.30, 8));
    const spikeMat = getSharedStandardMat('enemy_spike_mat', {
      color: 0xf43f5e,
      emissive: 0xe11d48,
      emissiveIntensity: 0.38,
      metalness: 0.4,
      roughness: 0.28
    });
    const spikeOffsets = [
      [0, 0.90, 0, 0, 0],
      [-0.24, 0.80, 0, 0, 0.55],
      [ 0.24, 0.80, 0, 0, -0.55],
      [0, 0.80,  0.22,  0.50, 0],
      [0, 0.80, -0.22, -0.50, 0]
    ];
    for (let i = 0; i < spikeOffsets.length; i++) {
      const [sx, sy, sz, rx, rz] = spikeOffsets[i];
      const sp = new THREE.Mesh(spikeGeo, spikeMat);
      sp.position.set(sx, sy, sz);
      sp.rotation.set(rx, 0, rz);
      group.add(sp);
    }
  } else if (enemyType === ENEMY_TYPES.BALLOM) {
    // バロム：かわいい風船の結び目リボン＆てっぺんハイライト
    const knotGeo = getSharedGeometry('enemy_ballom_knot', () => new THREE.ConeGeometry(0.11, 0.16, 8));
    const knot = new THREE.Mesh(knotGeo, accMat);
    knot.position.y = 0.88;
    knot.rotation.x = Math.PI;
    group.add(knot);
  } else if (enemyType === ENEMY_TYPES.ONEAL) {
    // オニール：タマネギ風のツンとした芽（トップポイント）
    const tipGeo = getSharedGeometry('enemy_oneal_tip', () => new THREE.ConeGeometry(0.13, 0.30, 10));
    const tip = new THREE.Mesh(tipGeo, accMat);
    tip.position.y = 0.92;
    group.add(tip);
  } else if (enemyType === ENEMY_TYPES.DAHL) {
    // ダル：赤いダルマ／タル風の金帯ハチマキ
    const bandGeo = getSharedGeometry('enemy_dahl_band', () => {
      const g = new THREE.TorusGeometry(0.39, 0.055, 8, 20);
      g.rotateX(Math.PI / 2);
      return g;
    });
    const bandMat = getSharedStandardMat('enemy_dahl_gold', {
      color: 0xfacc15,
      emissive: 0xca8a04,
      emissiveIntensity: 0.32,
      metalness: 0.65,
      roughness: 0.25
    });
    const band = new THREE.Mesh(bandGeo, bandMat);
    band.position.y = 0.66;
    group.add(band);
  } else {
    // ミンボー：エメラルドマスコットの愛らしいツイン丸耳
    const earGeo = getSharedGeometry('enemy_minvo_ear', () => new THREE.SphereGeometry(0.12, 8, 8));
    [-0.24, 0.24].forEach((ex) => {
      const ear = new THREE.Mesh(earGeo, accMat);
      ear.position.set(ex, 0.78, -0.02);
      group.add(ear);
    });
  }

  addCuteMascotEyes(group, 0.52, 0.31, 0.145);
  group.scale.setScalar(meta.scale);
  return group;
}

/* ============================================================================
 * 6. 初代忠実・見やすくわかりやすい 2層台座＋3D立体アイテム8種メッシュ工場
 *    - 永続3種（火力/爆弾/靴）：金枠四角台座
 *    - 一時5種（リモコン/壁通過/爆弾通過/耐火/無敵）：水色枠八角台座
 * ========================================================================== */

/**
 * パワーアップパネル8種の3Dメッシュを生成（0.2秒識別設計・全共有リソース）
 * @param {string} itemType ITEM_TYPES のいずれか
 * @returns {THREE.Group}
 */
export function createItemMesh(itemType = ITEM_TYPES.FIRE) {
  const meta = ITEM_META[itemType] || ITEM_META[ITEM_TYPES.FIRE];
  const group = new THREE.Group();

  // 1) ベース台座（永続3種＝金枠四角 / 一時5種＝水色枠八角）
  if (meta.pedestalKind === 'gold_square') {
    const rimGeo = getSharedBoxGeo(0.76, 0.11, 0.76);
    const rimMat = getSharedStandardMat('item_pedestal_gold', {
      color: 0xfacc15,
      emissive: 0xca8a04,
      emissiveIntensity: 0.55,
      metalness: 0.65,
      roughness: 0.22
    });
    const rim = new THREE.Mesh(rimGeo, rimMat);
    rim.position.y = 0.055;
    group.add(rim);

    const plateGeo = getSharedBoxGeo(0.62, 0.125, 0.62);
    const plateMat = getSharedStandardMat('item_plate_navy', {
      color: 0x0f172a,
      roughness: 0.45,
      metalness: 0.25
    });
    const plate = new THREE.Mesh(plateGeo, plateMat);
    plate.position.y = 0.062;
    group.add(plate);
  } else {
    const rimGeo = getSharedCylinderGeo(0.42, 0.42, 0.11, 8);
    const rimMat = getSharedStandardMat('item_pedestal_cyan', {
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.58,
      metalness: 0.55,
      roughness: 0.22
    });
    const rim = new THREE.Mesh(rimGeo, rimMat);
    rim.position.y = 0.055;
    group.add(rim);

    const plateGeo = getSharedCylinderGeo(0.34, 0.34, 0.125, 8);
    const plateMat = getSharedStandardMat('item_plate_slate', {
      color: 0x0f172a,
      roughness: 0.45,
      metalness: 0.25
    });
    const plate = new THREE.Mesh(plateGeo, plateMat);
    plate.position.y = 0.062;
    group.add(plate);
  }

  // 2) 上部に浮かぶ大胆な3D立体アイコン（name = 'item-icon' で回転＆上下ボビング対象）
  const icon = new THREE.Group();
  icon.name = 'item-icon';
  icon.position.y = 0.46;

  const mainMat = getSharedStandardMat(`item_icon_main_${itemType}`, {
    color: meta.iconHex,
    emissive: meta.iconHex,
    emissiveIntensity: 0.45,
    roughness: 0.24,
    metalness: 0.38
  });
  const accMat = getSharedStandardMat(`item_icon_acc_${itemType}`, {
    color: meta.accentHex,
    emissive: meta.accentHex,
    emissiveIntensity: 0.62,
    roughness: 0.20,
    metalness: 0.35
  });

  switch (itemType) {
    case ITEM_TYPES.FIRE: {
      // 燃え上がる炎（外炎コーン＋内炎イエローコア）
      const flameOuter = new THREE.Mesh(
        getSharedGeometry('item_fire_outer', () => new THREE.ConeGeometry(0.24, 0.52, 10)),
        mainMat
      );
      flameOuter.position.y = 0.04;
      icon.add(flameOuter);

      const flameBase = new THREE.Mesh(
        getSharedGeometry('item_fire_base', () => new THREE.SphereGeometry(0.22, 10, 8)),
        mainMat
      );
      flameBase.position.y = -0.10;
      icon.add(flameBase);

      const flameCore = new THREE.Mesh(
        getSharedGeometry('item_fire_core', () => new THREE.ConeGeometry(0.13, 0.34, 8)),
        accMat
      );
      flameCore.position.set(0, 0.02, 0.06);
      icon.add(flameCore);
      break;
    }

    case ITEM_TYPES.BOMB: {
      // 爆弾球＋輝くシアン「＋」マーク
      const orb = new THREE.Mesh(
        getSharedGeometry('item_bomb_orb', () => new THREE.SphereGeometry(0.24, 12, 10)),
        mainMat
      );
      icon.add(orb);

      const plusH = new THREE.Mesh(getSharedBoxGeo(0.28, 0.08, 0.08), accMat);
      plusH.position.set(0, 0.24, 0.06);
      icon.add(plusH);

      const plusV = new THREE.Mesh(getSharedBoxGeo(0.08, 0.28, 0.08), accMat);
      plusV.position.set(0, 0.24, 0.06);
      icon.add(plusV);
      break;
    }

    case ITEM_TYPES.SPEED: {
      // ローラーシューズ（シアンブーツ＋黄色2輪＋羽根）
      const bootBody = new THREE.Mesh(getSharedBoxGeo(0.36, 0.20, 0.22), mainMat);
      bootBody.position.set(0.02, -0.02, 0);
      icon.add(bootBody);

      const bootAnkle = new THREE.Mesh(getSharedBoxGeo(0.18, 0.24, 0.20), mainMat);
      bootAnkle.position.set(-0.08, 0.14, 0);
      icon.add(bootAnkle);

      const wheelGeo = getSharedGeometry('item_speed_wheel', () => {
        const g = new THREE.CylinderGeometry(0.08, 0.08, 0.24, 10);
        g.rotateX(Math.PI / 2);
        return g;
      });
      [-0.11, 0.11].forEach((wx) => {
        const w = new THREE.Mesh(wheelGeo, accMat);
        w.position.set(wx, -0.17, 0);
        icon.add(w);
      });
      break;
    }

    case ITEM_TYPES.REMOTE: {
      // リモコン送信機（白銀ボディ＋鮮烈赤起爆ボタン＋アンテナ）
      const pad = new THREE.Mesh(getSharedBoxGeo(0.36, 0.42, 0.16), accMat);
      icon.add(pad);

      const redBtn = new THREE.Mesh(
        getSharedGeometry('item_remote_btn', () => new THREE.CylinderGeometry(0.11, 0.11, 0.12, 12)),
        mainMat
      );
      redBtn.rotation.x = Math.PI / 2;
      redBtn.position.set(0, -0.02, 0.09);
      icon.add(redBtn);

      const ant = new THREE.Mesh(getSharedCylinderGeo(0.025, 0.025, 0.20, 6), mainMat);
      ant.position.set(0.10, 0.28, 0);
      icon.add(ant);
      break;
    }

    case ITEM_TYPES.WALLPASS: {
      // 半透明レンガを貫くシアン矢印
      const ghostBrickMat = getSharedStandardMat('item_wallpass_brick', {
        color: 0xd97706,
        transparent: true,
        opacity: 0.52,
        roughness: 0.4
      });
      const brick = new THREE.Mesh(getSharedBoxGeo(0.38, 0.34, 0.22), ghostBrickMat);
      icon.add(brick);

      const shaft = new THREE.Mesh(getSharedBoxGeo(0.10, 0.10, 0.44), accMat);
      icon.add(shaft);

      const head = new THREE.Mesh(
        getSharedGeometry('item_pass_arrow', () => {
          const g = new THREE.ConeGeometry(0.14, 0.22, 8);
          g.rotateX(Math.PI / 2);
          return g;
        }),
        accMat
      );
      head.position.z = 0.24;
      icon.add(head);
      break;
    }

    case ITEM_TYPES.BOMBPASS: {
      // 半透明爆弾を貫くエメラルド矢印
      const ghostBombMat = getSharedStandardMat('item_bombpass_orb', {
        color: 0x334155,
        transparent: true,
        opacity: 0.55,
        roughness: 0.3
      });
      const orb = new THREE.Mesh(
        getSharedGeometry('item_bomb_orb', () => new THREE.SphereGeometry(0.24, 12, 10)),
        ghostBombMat
      );
      icon.add(orb);

      const shaft = new THREE.Mesh(getSharedBoxGeo(0.10, 0.10, 0.48), accMat);
      icon.add(shaft);

      const head = new THREE.Mesh(
        getSharedGeometry('item_pass_arrow', () => {
          const g = new THREE.ConeGeometry(0.14, 0.22, 8);
          g.rotateX(Math.PI / 2);
          return g;
        }),
        accMat
      );
      head.position.z = 0.26;
      icon.add(head);
      break;
    }

    case ITEM_TYPES.FIREMAN: {
      // 耐火シールド（六角シールドプレート＋中央白熱耐火エンブレム）
      const shieldGeo = getSharedGeometry('item_fireman_shield', () => {
        const g = new THREE.CylinderGeometry(0.28, 0.22, 0.12, 6);
        g.rotateX(Math.PI / 2);
        return g;
      });
      const shield = new THREE.Mesh(shieldGeo, mainMat);
      icon.add(shield);

      const core = new THREE.Mesh(
        getSharedGeometry('item_fireman_core', () => new THREE.OctahedronGeometry(0.15, 0)),
        accMat
      );
      core.position.z = 0.08;
      icon.add(core);
      break;
    }

    case ITEM_TYPES.PERFECT:
    default: {
      // パーフェクトマン：輝く黄金スタークリスタル＋マゼンタ無敵リング
      const starA = new THREE.Mesh(
        getSharedGeometry('item_perfect_octa', () => new THREE.OctahedronGeometry(0.24, 0)),
        mainMat
      );
      icon.add(starA);

      const starB = new THREE.Mesh(
        getSharedGeometry('item_perfect_octa', () => new THREE.OctahedronGeometry(0.24, 0)),
        mainMat
      );
      starB.rotation.set(Math.PI / 4, Math.PI / 4, 0);
      icon.add(starB);

      const halo = new THREE.Mesh(
        getSharedGeometry('item_perfect_halo', () => new THREE.TorusGeometry(0.32, 0.036, 8, 20)),
        accMat
      );
      icon.add(halo);
      break;
    }
  }

  group.add(icon);
  return group;
}

/* ============================================================================
 * 7. 無改造 3D ロボット補助（4色化・インプレース色変更・オーラ・3モーフ AnimController）
 * ========================================================================== */

/**
 * 無敵／パーフェクト／デバッグGOD MODE用ワイヤーフレームオーラ共有マテリアル取得
 * @param {'perfect'|'fireman'|'god'} [kind='perfect']
 * @returns {THREE.MeshBasicMaterial}
 */
export function getAuraMaterial(kind = 'perfect') {
  if (kind === 'fireman') {
    return getSharedBasicMat('player_aura_fireman', {
      color: 0xf97316,
      wireframe: true,
      transparent: true,
      opacity: 0.62
    });
  }
  if (kind === 'god') {
    return getSharedBasicMat('player_aura_god', {
      color: 0x38bdf8,
      wireframe: true,
      transparent: true,
      opacity: 0.56
    });
  }
  return getSharedBasicMat('player_aura_perfect', {
    color: 0xfacc15,
    wireframe: true,
    transparent: true,
    opacity: 0.78
  });
}

/**
 * プレイヤー周囲の発光ワイヤーフレームオーラ生成
 * @returns {THREE.Mesh}
 */
export function createPlayerAuraMesh() {
  const geo = getSharedGeometry('player_aura_ico_bm', () => new THREE.IcosahedronGeometry(0.56, 1));
  const aura = new THREE.Mesh(geo, getAuraMaterial('perfect'));
  aura.name = 'player-aura';
  aura.position.y = 0.48;
  aura.visible = false;
  return aura;
}

/**
 * GLTF 読み込み失敗／タイムアウト時でも確実に遊べる簡易フォールバックロボット生成（4色対応）
 * @param {number} [colorIdx=0]
 * @returns {THREE.Group}
 */
export function createFallbackRobot(colorIdx = 0) {
  const pal = ROBOT_COLORS[clamp(Math.floor(safeFinite(colorIdx, 0)), 0, ROBOT_COLORS.length - 1)] || ROBOT_COLORS[0];
  const g = new THREE.Group();
  const mainMat = new THREE.MeshStandardMaterial({
    color: pal.mainHex,
    emissive: pal.emissiveHex,
    emissiveIntensity: 0.14,
    roughness: 0.35,
    metalness: 0.32
  });
  mainMat.userData.robotPart = 'main';

  const accMat = new THREE.MeshStandardMaterial({
    color: pal.greyHex,
    roughness: 0.40,
    metalness: 0.25
  });
  accMat.userData.robotPart = 'grey';

  const eyeMat = getSharedBasicMat('dark_slate', { color: 0x0f172a });

  const torso = new THREE.Mesh(getSharedBoxGeo(1.1, 1.3, 0.8), mainMat);
  torso.position.y = 1.6;
  torso.castShadow = true;
  g.add(torso);

  const head = new THREE.Mesh(getSharedBoxGeo(1.25, 0.95, 1.0), mainMat);
  head.position.y = 2.85;
  head.castShadow = true;
  g.add(head);

  const visor = new THREE.Mesh(getSharedBoxGeo(0.95, 0.35, 0.15), accMat);
  visor.position.set(0, 2.9, 0.48);
  g.add(visor);

  const eyeGeo = getSharedGeometry('fb_eye_sphere', () => new THREE.SphereGeometry(0.12, 8, 8));
  [-0.25, 0.25].forEach((ex) => {
    const eye = new THREE.Mesh(eyeGeo, eyeMat);
    eye.position.set(ex, 2.9, 0.56);
    g.add(eye);
  });

  const armGeo = getSharedBoxGeo(0.32, 1.1, 0.32);
  [-0.75, 0.75].forEach((ax) => {
    const arm = new THREE.Mesh(armGeo, accMat);
    arm.position.set(ax, 1.65, 0);
    g.add(arm);
  });

  const legGeo = getSharedBoxGeo(0.36, 0.95, 0.4);
  [-0.3, 0.3].forEach((lx) => {
    const leg = new THREE.Mesh(legGeo, accMat);
    leg.position.set(lx, 0.48, 0);
    g.add(leg);
  });

  return g;
}

/**
 * マテリアル名または初期色から robo_model.glb のパーツ種別（main / grey / black）を判定
 * @param {THREE.Material} mat
 * @returns {'main'|'grey'|'black'}
 */
function classifyRobotMaterial(mat) {
  if (!mat) return 'black';
  if (mat.userData && mat.userData.robotPart) {
    return mat.userData.robotPart;
  }
  const matName = (mat.name || '').toLowerCase();
  if (matName.includes('black')) return 'black';
  if (matName.includes('grey') || matName.includes('gray')) return 'grey';
  if (matName.includes('main') || matName.includes('yellow')) return 'main';
  if (mat.color && mat.color.r > 0.45 && mat.color.g > 0.20) return 'main';
  if (mat.color && mat.color.r > 0.18) return 'grey';
  return 'black';
}

/**
 * 1個のクローン済みロボットマテリアルへ指定カラーパレットをインプレース適用
 * @param {THREE.Material} mat
 * @param {Readonly<typeof ROBOT_COLORS[0]>} pal
 */
function paintRobotMaterialInPlace(mat, pal) {
  if (!mat || !pal) return;
  const part = classifyRobotMaterial(mat);
  if (mat.userData) mat.userData.robotPart = part;

  if (part === 'main') {
    if (mat.color) mat.color.setHex(pal.mainHex);
    if (mat.emissive) {
      mat.emissive.setHex(pal.emissiveHex);
      mat.emissiveIntensity = pal.id === 0 ? 0.12 : 0.18;
    }
    if (typeof mat.roughness === 'number') mat.roughness = 0.34;
    if (typeof mat.metalness === 'number') mat.metalness = 0.28;
  } else if (part === 'grey') {
    if (mat.color) mat.color.setHex(pal.greyHex);
    if (mat.emissive) {
      mat.emissive.setHex(0x000000);
      mat.emissiveIntensity = 0;
    }
    if (typeof mat.roughness === 'number') mat.roughness = 0.36;
  }
}

/**
 * 無改造 robo_model.glb を4色パレット（0:白 / 1:赤 / 2:青 / 3:緑）へ初期クローン着色する
 * @param {THREE.Object3D} model
 * @param {number} [colorIdx=0]
 */
export function tintRobotModel(model, colorIdx = 0) {
  if (!model) return;
  const pal = ROBOT_COLORS[clamp(Math.floor(safeFinite(colorIdx, 0)), 0, ROBOT_COLORS.length - 1)] || ROBOT_COLORS[0];

  model.traverse((child) => {
    if (!child.isMesh || !child.material) return;
    child.castShadow = true;
    child.receiveShadow = true;

    const mats = Array.isArray(child.material) ? child.material : [child.material];
    const cloned = mats.map((m) => {
      const nm = m.clone();
      paintRobotMaterialInPlace(nm, pal);
      return nm;
    });
    child.material = Array.isArray(child.material) ? cloned : cloned[0];
  });
}

/**
 * 既に構築・着色済みのロボットモデルの色をゼロGCでインプレース変更（メニュー着せ替え用）
 * @param {THREE.Object3D} model
 * @param {number} [colorIdx=0]
 */
export function applyRobotColor(model, colorIdx = 0) {
  if (!model) return;
  const pal = ROBOT_COLORS[clamp(Math.floor(safeFinite(colorIdx, 0)), 0, ROBOT_COLORS.length - 1)] || ROBOT_COLORS[0];

  model.traverse((child) => {
    if (!child.isMesh || !child.material) return;
    const mats = Array.isArray(child.material) ? child.material : [child.material];
    for (let i = 0; i < mats.length; i++) {
      const m = mats[i];
      if (!m || sharedMaterialsSet.has(m)) continue;
      paintRobotMaterialInPlace(m, pal);
    }
  });
}

/**
 * GLTF ロボット用アニメーション ＆ 3種表情モーフ（Angry / Surprised / Sad）コントローラー
 */
export class AnimController {
  /**
   * @param {THREE.Object3D} model
   * @param {Array<THREE.AnimationClip>} animations
   */
  constructor(model, animations) {
    this.rootModel = model;
    this.mixer = new THREE.AnimationMixer(model);
    this.actions = Object.create(null);
    this.currentName = null;

    /** Head_2 / Head_3 / Head_4 に内蔵された表情モーフ対象メッシュ一覧 */
    this.morphMeshes = [];
    this.targetMorph = { Angry: 0, Surprised: 0, Sad: 0 };
    this.currentMorph = { Angry: 0, Surprised: 0, Sad: 0 };

    if (model && typeof model.traverse === 'function') {
      model.traverse((child) => {
        if (child.isMesh && child.morphTargetDictionary && Array.isArray(child.morphTargetInfluences)) {
          this.morphMeshes.push(child);
        }
      });
    }

    if (Array.isArray(animations)) {
      for (let i = 0; i < animations.length; i++) {
        const clip = animations[i];
        if (clip && clip.name) {
          this.actions[clip.name] = this.mixer.clipAction(clip);
        }
      }
    }
  }

  /**
   * 指定クリップが実在するか確認
   * @param {string} name
   * @returns {boolean}
   */
  hasClip(name) {
    return Boolean(name && this.actions[name]);
  }

  /**
   * クリップ名を指定してアニメーションをクロスフェード再生
   * @param {string} name
   * @param {{loop?: number, timeScale?: number, fade?: number, force?: boolean}} [options]
   */
  play(name, { loop = THREE.LoopRepeat, timeScale = 1.0, fade = 0.12, force = false } = {}) {
    const next = this.actions[name];
    if (!next) return;
    if (this.currentName === name && !force) {
      next.timeScale = timeScale;
      return;
    }
    const prev = this.currentName ? this.actions[this.currentName] : null;
    next.reset();
    next.setLoop(loop, loop === THREE.LoopOnce ? 1 : Infinity);
    next.clampWhenFinished = loop === THREE.LoopOnce;
    next.timeScale = timeScale;
    next.play();
    if (prev && prev !== next) {
      prev.crossFadeTo(next, fade, false);
    }
    this.currentName = name;
  }

  /**
   * 頭部の3種表情モーフ（'Angry' | 'Surprised' | 'Sad' | 'neutral'）目標ウェイトを設定
   * @param {'Angry'|'Surprised'|'Sad'|'neutral'|null} morphName
   * @param {number} [weight=1.0]
   */
  setMorph(morphName, weight = 1.0) {
    const w = clamp(safeFinite(weight, 1.0), 0, 1);
    this.targetMorph.Angry = morphName === 'Angry' ? w : 0;
    this.targetMorph.Surprised = morphName === 'Surprised' ? w : 0;
    this.targetMorph.Sad = morphName === 'Sad' ? w : 0;
  }

  /**
   * 全表情モーフを即座に 0（無表情）へリセット
   */
  resetMorphs() {
    this.targetMorph.Angry = 0;
    this.targetMorph.Surprised = 0;
    this.targetMorph.Sad = 0;
    this.currentMorph.Angry = 0;
    this.currentMorph.Surprised = 0;
    this.currentMorph.Sad = 0;
    this._applyMorphInfluences();
  }

  /**
   * 現在のモーフウェイトを全頭部メッシュへ反映（内部ヘルパー）
   */
  _applyMorphInfluences() {
    for (let i = 0; i < this.morphMeshes.length; i++) {
      const mesh = this.morphMeshes[i];
      const dict = mesh.morphTargetDictionary;
      const inf = mesh.morphTargetInfluences;
      if (!dict || !inf) continue;
      if (dict.Angry !== undefined) inf[dict.Angry] = this.currentMorph.Angry;
      if (dict.Surprised !== undefined) inf[dict.Surprised] = this.currentMorph.Surprised;
      if (dict.Sad !== undefined) inf[dict.Sad] = this.currentMorph.Sad;
    }
  }

  /**
   * アニメーションミキサーおよび表情モーフ補間を安全に更新
   * ※robo_model.glb 内のクリップがモーフウェイトを0上書きするため、mixer.update() の後に適用
   * @param {number} dt 秒
   */
  update(dt) {
    const safeDt = Math.max(0, safeFinite(dt, 0));
    if (this.mixer && safeDt > 0) {
      this.mixer.update(safeDt);
    }

    if (this.morphMeshes.length > 0) {
      const k = 1 - Math.exp(-14 * Math.min(safeDt, 0.05));
      this.currentMorph.Angry += (this.targetMorph.Angry - this.currentMorph.Angry) * k;
      this.currentMorph.Surprised += (this.targetMorph.Surprised - this.currentMorph.Surprised) * k;
      this.currentMorph.Sad += (this.targetMorph.Sad - this.currentMorph.Sad) * k;
      this._applyMorphInfluences();
    }
  }

  /**
   * ミキサー参照を解放
   */
  dispose() {
    if (this.mixer) {
      try {
        this.mixer.stopAllAction();
        if (this.rootModel) {
          this.mixer.uncacheRoot(this.rootModel);
        }
      } catch (_e) {}
    }
    this.actions = Object.create(null);
    this.morphMeshes.length = 0;
    this.currentName = null;
  }
}