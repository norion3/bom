/**
 * materials.js
 * @version v2.9 (Classic FC Red-Hot Soft Brick Emissive Material & Stage-2 AlphaTest Cutout Shatter Material - Phase C12)
 * @changes
 *   - textures.js (v1.3) から崩壊段階2用の透過ドット抜き破片テクスチャ getSoftBrickShatterTexture をインポート
 *   - getSoftBrickMaterial(brickHex, true)（getSoftBrickCrackedMaterial 互換維持）を灰色ヒビ発光から初代FC実機忠実の赤熱発光マテリアル（emissive: 0xef4444, emissiveIntensity: 0.65, roughness: 0.65）へ刷新（通常時 cracked = false は v2.8 のまま 100% 維持）
 *   - 崩壊段階2（0.12〜0.24s）用の不透明カットアウト共有マテリアル getSoftBrickShatterMaterial()（alphaTest: 0.45, transparent: false, side: THREE.DoubleSide, emissive: 0xf97316, emissiveIntensity: 0.72・sharedMaterialsSet 自動保護・オーバードロー負荷 0）を export 追加
 *   - 上記ソフトレンガ崩壊マテリアル刷新およびヘッダー来歴以外の共有キャッシュ・disposeHierarchy・パーティクル・爆弾・ターゲットリング・初代3Dギザギザ十字爆風・ハード壁・案C完全収納ドア＆100%地下階段・プレッシャーブロック・拡大アイテム＆シークレットパネル工場は v2.8 のまま 100% 維持
 *
 * @history
 *   - v2.8 (Phase S6): 出口の扉を案C（完全収納＋100%高コントラスト地下階段＋ゴールド石枠＋黒縁黄金 ▼ ガイド）へ刷新し、アイテム・シークレット上面パネルを 0.78u（台座 0.84u）へ微拡大
 *   - v2.7 (Refactor Phase RF6): textures.js / item_textures.js へテクスチャ部を委譲＆互換再エクスポート維持、actor_meshes.js へ分離済みの敵8種＆4色ロボ＆AnimController を除去して4分割スリム化
 *   - v2.6 (Phase P3): 通常パワーアップ8種＆シークレット6種を 128x128 高精細フルカラーベクターアイコンへ刷新、ソフトブロックを元祖シンプル3段フラットグレーレンガへ刷新、無敵オーラを縦長スリム楕円フィットへ整合
 *   - v2.5 (Phase G1): 出口の扉から緑光柱・SFリング・緑発光を完全撤去し、初代赤茶6パネル木製ドアテクスチャ＋クラシック石造り地下階段テクスチャおよび奥側ヒンジ開閉構造（door-leaf-pivot: 0 ↔ -1.18 rad）へ刷新
 *   - v2.4 (Phase F5): 初代オマージュ 16x16 ドット絵シークレットボーナス6種パネル createSecretBonusMesh()（白パール地＋カラフルドット絵＋発光リム・SRGBColorSpace・NearestFilter・2メッシュ軽量）を追加
 *   - v2.3 (Phase C3): 共有プロシージャル CanvasTexture キャッシュ（SRGBColorSpace・markSharedTexturesForRestore）・初代ベベルハード壁・1メッシュ3段白灰レンガ（高さ 0.60u）＆ひび割れ崩壊マテリアル・初代木製縦格子ドア・添付画像忠実16x16ドット絵8種パネル・プレッシャーブロック赤警告枠＆落下ブロック（高さ 0.68u）・オーラ中心高さ 0.52 調整を実装
 *   - v2.2 (Phase V3): 初代ボンバーマン忠実 3D ギザギザ十字火炎（ExtrudeGeometry・上下対称不透明3層・全バリアント3メッシュ・det=+1 反転対応）・向き別微小Yオフセット・新4色ロボ emissiveIntensity 0.20 均一化を実装
 *   - v2.1 (Phase U2): ボンバーマン風3種切替式丸み3層十字爆風（中心ハブ＋衝撃リング／中間連続丸みビーム／先端丸み穂先チップ）および configureBlastMeshVariant() を実装
 *   - v2.0 (Phase 6): Three.js 単一エントリ・共有キャッシュ・disposeHierarchy・無改造 robo_model.glb 4色化＆3モーフ AnimController・かわいい敵8種・2層台座アイテム8種・爆弾/爆風/レンガ/扉工場を実装
 *
 * Tier 2 機構モジュール：GPUリソース共有キャッシュ・地形/扉/爆弾/爆風/アイテム3Dメッシュ生成工場
 */

import {
  DIRS_4,
  ITEM_TYPES,
  ITEM_META,
  SECRET_TYPES,
  SECRET_META,
  TILE_SIZE,
  clamp,
  safeFinite
} from './constants.js?v=1';

import {
  THREE,
  sharedTexturesSet,
  getSharedTexture,
  markSharedTexturesForRestore,
  getHardWallTexture,
  getSoftBrickTexture,
  getSoftBrickShatterTexture,
  getClassicDoorTexture,
  getClassicDoorStairsTexture,
  getClassicDoorOpenStairsTexture,
  getPressureWarningTexture
} from './textures.js?v=1';

import {
  getClassicItemPanelTexture,
  getSecretBonusPanelTexture
} from './item_textures.js?v=1';

// 他モジュール（actor_meshes.js / world.js / camera.js / presentation.js 等）が必ず同一 Three.js インスタンスおよび共有テクスチャ保護APIを共有するための互換再エクスポート
export {
  THREE,
  sharedTexturesSet,
  getSharedTexture,
  markSharedTexturesForRestore
};

/* ============================================================================
 * 1. 共有ジオメトリ・マテリアルキャッシュ（第5章 5.3 準拠）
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
 * 階層内の非共有ジオメトリ・マテリアル・テクスチャおよび InstancedMesh バッファを安全に解放（共有キャッシュは完全保護）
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
            if (m.map && !sharedTexturesSet.has(m.map)) {
              try {
                m.map.dispose();
              } catch (_e) {}
            }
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
 * 3. 爆弾・リモコンターゲットリング・初代ボンバーマン忠実 3D ギザギザ十字爆風メッシュ工場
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
 * 2D Shape を上下対称（Y ∈ [-depth/2, +depth/2]）の水平 ExtrudeGeometry へ変換する内部ヘルパー
 * - shape.x → ローカル X（横幅）
 * - shape.y → ローカル +Z（進行方向）
 * - 押し出し厚み depth → ローカル Y 対称（rotation.z = Math.PI 反転でも上面段差・法線・det=+1 を完全維持）
 * @param {THREE.Shape} shape
 * @param {number} depth
 * @returns {THREE.ExtrudeGeometry}
 */
function extrudeSymmetricHorizontal(shape, depth) {
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: false,
    curveSegments: 1,
    steps: 1
  });
  g.translate(0, 0, -depth * 0.5);
  g.rotateX(Math.PI / 2);
  g.computeVertexNormals();
  return g;
}

/**
 * ① 中心クロスハブ用 2D ギザギザ十字シェイプを生成（反時計回り・自己交差ゼロ）
 * 第1/3象限と第2/4象限の斜め小スパイク長に微小非対称性を持たせ、rotation.y=π/2 で中心炎が躍動
 * @param {number} armHalf 腕の半幅（中間リボン根元と完全一致）
 * @param {number} armReach 腕の長さ（0.54u で隣セルと 0.08u オーバーラップ）
 * @param {number} cornerIn 内角位置
 * @param {number} cornerOut 斜め45度スパイク先端位置
 * @returns {THREE.Shape}
 */
function buildBlastCenterShape(armHalf, armReach, cornerIn, cornerOut) {
  const altOut = cornerOut * 0.88;
  const s = new THREE.Shape();
  s.moveTo(armReach, -armHalf);
  s.lineTo(armReach, armHalf);
  // 第1象限 (+X, +Y)
  s.lineTo(cornerIn, armHalf);
  s.lineTo(cornerOut, cornerOut);
  s.lineTo(armHalf, cornerIn);
  // 上腕
  s.lineTo(armHalf, armReach);
  s.lineTo(-armHalf, armReach);
  // 第2象限 (-X, +Y)
  s.lineTo(-armHalf, cornerIn);
  s.lineTo(-altOut, altOut);
  s.lineTo(-cornerIn, armHalf);
  // 左腕
  s.lineTo(-armReach, armHalf);
  s.lineTo(-armReach, -armHalf);
  // 第3象限 (-X, -Y)
  s.lineTo(-cornerIn, -armHalf);
  s.lineTo(-cornerOut, -cornerOut);
  s.lineTo(-armHalf, -cornerIn);
  // 下腕
  s.lineTo(-armHalf, -armReach);
  s.lineTo(armHalf, -armReach);
  // 第4象限 (+X, -Y)
  s.lineTo(armHalf, -cornerIn);
  s.lineTo(altOut, -altOut);
  s.lineTo(cornerIn, -armHalf);
  s.closePath();
  return s;
}

/**
 * ② 中間連続ギザギザリボン用 2D シェイプを生成（y ∈ [0, 1.08]・左右半周期ズレ鋸歯ヒレ）
 * rotation.z = Math.PI 反転時に左右のギザギザ炎ヒレが交互に波打つ初代ボンバーマン仕様
 * @param {number} baseHalf 根元・接続端の半幅
 * @param {number} spikeHalf 鋸歯の山の半幅
 * @param {number} valleyHalf 鋸歯の谷の半幅
 * @returns {THREE.Shape}
 */
function buildBlastMidShape(baseHalf, spikeHalf, valleyHalf) {
  const s = new THREE.Shape();
  s.moveTo(-baseHalf, 0);
  s.lineTo(baseHalf, 0);
  // 右辺（y 単調増加）
  s.lineTo(spikeHalf, 0.24);
  s.lineTo(valleyHalf, 0.48);
  s.lineTo(spikeHalf * 0.96, 0.72);
  s.lineTo(valleyHalf, 0.94);
  s.lineTo(baseHalf, 1.08);
  // 左辺（y 単調減少・右辺と半周期ズレ）
  s.lineTo(-baseHalf, 1.08);
  s.lineTo(-spikeHalf * 0.96, 0.88);
  s.lineTo(-valleyHalf, 0.64);
  s.lineTo(-spikeHalf, 0.40);
  s.lineTo(-valleyHalf, 0.16);
  s.closePath();
  return s;
}

/**
 * ③ 先端鋭角槍先チップ用 2D シェイプを生成（y ∈ [0, tipLen]・左右非対称鋸歯＋鋭角先端）
 * @param {number} baseHalf 根元接続端の半幅（中間リボンと完全一致）
 * @param {number} spikeHalf 鋸歯の山の半幅
 * @param {number} valleyHalf 鋸歯の谷の半幅
 * @param {number} tipLen 根元からの槍先到達長
 * @returns {THREE.Shape}
 */
function buildBlastTipShape(baseHalf, spikeHalf, valleyHalf, tipLen) {
  const s = new THREE.Shape();
  s.moveTo(-baseHalf, 0);
  s.lineTo(baseHalf, 0);
  // 右辺（鋭角槍先へ収束）
  s.lineTo(spikeHalf, tipLen * 0.24);
  s.lineTo(valleyHalf * 0.94, tipLen * 0.46);
  s.lineTo(spikeHalf * 0.74, tipLen * 0.66);
  s.lineTo(valleyHalf * 0.45, tipLen * 0.82);
  s.lineTo(0, tipLen);
  // 左辺（右辺と半周期ズレ）
  s.lineTo(-spikeHalf * 0.56, tipLen * 0.76);
  s.lineTo(-valleyHalf * 0.82, tipLen * 0.58);
  s.lineTo(-spikeHalf * 0.92, tipLen * 0.36);
  s.lineTo(-valleyHalf, tipLen * 0.16);
  s.closePath();
  return s;
}

/**
 * 3) 初代ボンバーマン忠実 3種切替式・不透明3層ギザギザ十字爆風1セル分メッシュ生成（全共有リソース）
 * - ① blast-center: 鋭角ギザギザクロスハブ（外・中・芯 3メッシュ）
 * - ② blast-mid:    ギザギザ鋸歯ヒレ付き連続リボン（根元ピボット z=-0.54 基準・長さ 1.08u・3メッシュ）
 * - ③ blast-tip:    ギザギザ鋸歯＋鋭角槍先チップ（根元ピボット z=-0.54 基準・3メッシュ）
 * - 全3層不透明（transparent:false）＋上下対称厚み段差（外 0.14 / 中 0.22 / 芯 0.28）により、
 *   半透明オーバードローゼロ ＆ rotation.z=π 反転（det=+1）時も上面段差（外<中<芯）と法線を完全保持
 *
 * @returns {THREE.Group}
 */
export function createBlastMesh() {
  const group = new THREE.Group();

  // --- 初代ファミコン忠実・不透明高コントラスト3層マテリアル（深緑床と一切濁らない発色） ---
  const outerMat = getSharedBasicMat('blast_v3_outer_red', {
    color: 0xf9411b,
    transparent: false
  });
  const midMat = getSharedBasicMat('blast_v3_mid_orange', {
    color: 0xfbbf24,
    transparent: false
  });
  const coreMat = getSharedBasicMat('blast_v3_core_cream', {
    color: 0xfffbeb,
    transparent: false
  });

  // 上下対称厚み（BEAM_Y=0.30 基準で上面高さ：外 0.37 / 中 0.41 / 芯 0.44）
  const BEAM_Y = 0.30;
  const DEPTH_OUTER = 0.14;
  const DEPTH_MID = 0.22;
  const DEPTH_CORE = 0.28;

  // --------------------------------------------------------------------------
  // ① 中心クロスハブ（dirIdx === -1：3メッシュのみ）
  // --------------------------------------------------------------------------
  const centerGroup = new THREE.Group();
  centerGroup.name = 'blast-center';
  centerGroup.position.set(0, BEAM_Y, 0);

  const centerOuterGeo = getSharedGeometry('blast_v3_c_o', () =>
    extrudeSymmetricHorizontal(buildBlastCenterShape(0.36, 0.54, 0.38, 0.48), DEPTH_OUTER)
  );
  const centerMidGeo = getSharedGeometry('blast_v3_c_m', () =>
    extrudeSymmetricHorizontal(buildBlastCenterShape(0.24, 0.54, 0.28, 0.37), DEPTH_MID)
  );
  const centerCoreGeo = getSharedGeometry('blast_v3_c_c', () =>
    extrudeSymmetricHorizontal(buildBlastCenterShape(0.12, 0.54, 0.16, 0.23), DEPTH_CORE)
  );

  centerGroup.add(new THREE.Mesh(centerOuterGeo, outerMat));
  centerGroup.add(new THREE.Mesh(centerMidGeo, midMat));
  centerGroup.add(new THREE.Mesh(centerCoreGeo, coreMat));
  group.add(centerGroup);

  // --------------------------------------------------------------------------
  // ② 中間連続ギザギザリボン（dirIdx >= 0 && !isEnd：根元ピボット z = -0.54・3メッシュのみ）
  // --------------------------------------------------------------------------
  const midGroup = new THREE.Group();
  midGroup.name = 'blast-mid';

  const midPivot = new THREE.Group();
  midPivot.name = 'blast-mid-pivot';
  midPivot.position.set(0, BEAM_Y, -0.54);

  const midOuterGeo = getSharedGeometry('blast_v3_m_o', () =>
    extrudeSymmetricHorizontal(buildBlastMidShape(0.36, 0.46, 0.28), DEPTH_OUTER)
  );
  const midMidGeo = getSharedGeometry('blast_v3_m_m', () =>
    extrudeSymmetricHorizontal(buildBlastMidShape(0.24, 0.33, 0.18), DEPTH_MID)
  );
  const midCoreGeo = getSharedGeometry('blast_v3_m_c', () =>
    extrudeSymmetricHorizontal(buildBlastMidShape(0.12, 0.16, 0.09), DEPTH_CORE)
  );

  midPivot.add(new THREE.Mesh(midOuterGeo, outerMat));
  midPivot.add(new THREE.Mesh(midMidGeo, midMat));
  midPivot.add(new THREE.Mesh(midCoreGeo, coreMat));

  midGroup.add(midPivot);
  midGroup.visible = false;
  group.add(midGroup);

  // --------------------------------------------------------------------------
  // ③ 先端鋭角槍先チップ（dirIdx >= 0 && isEnd：根元ピボット z = -0.54・3メッシュのみ）
  // --------------------------------------------------------------------------
  const tipGroup = new THREE.Group();
  tipGroup.name = 'blast-tip';

  const tipPivot = new THREE.Group();
  tipPivot.name = 'blast-tip-pivot';
  tipPivot.position.set(0, BEAM_Y, -0.54);

  const tipOuterGeo = getSharedGeometry('blast_v3_t_o', () =>
    extrudeSymmetricHorizontal(buildBlastTipShape(0.36, 0.45, 0.28, 1.00), DEPTH_OUTER)
  );
  const tipMidGeo = getSharedGeometry('blast_v3_t_m', () =>
    extrudeSymmetricHorizontal(buildBlastTipShape(0.24, 0.32, 0.18, 0.90), DEPTH_MID)
  );
  const tipCoreGeo = getSharedGeometry('blast_v3_t_c', () =>
    extrudeSymmetricHorizontal(buildBlastTipShape(0.12, 0.16, 0.09, 0.78), DEPTH_CORE)
  );

  tipPivot.add(new THREE.Mesh(tipOuterGeo, outerMat));
  tipPivot.add(new THREE.Mesh(tipMidGeo, midMat));
  tipPivot.add(new THREE.Mesh(tipCoreGeo, coreMat));

  tipGroup.add(tipPivot);
  tipGroup.visible = false;
  group.add(tipGroup);

  // 毎フレームのアニメーション更新を O(1)・ゼロ検索で行うための直接参照キャッシュ
  group.userData.blastRefs = {
    center: centerGroup,
    ring: null,
    mid: midGroup,
    midPivot,
    tip: tipGroup,
    tipPivot
  };
  group.userData.blastVariant = 'center';

  return group;
}

/**
 * プールから借り出した爆風メッシュの形状バリアント（中心／中間／先端）・向き・Zファイティング防止用
 * 向き別微小Yオフセット（中心 +0.006 / 縦 +0.002 / 横 0.000）を O(1) で設定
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
  refs.center.rotation.set(0, 0, 0);
  refs.midPivot.scale.set(1, 1, 1);
  refs.midPivot.rotation.set(0, 0, 0);
  refs.tipPivot.scale.set(1, 1, 1);
  refs.tipPivot.rotation.set(0, 0, 0);

  if (isCenter) {
    mesh.position.y = 0.006;
    mesh.rotation.set(0, 0, 0);
    mesh.userData.blastVariant = 'center';
  } else {
    const safeDirIdx = clamp(Math.floor(dirIdx), 0, DIRS_4.length - 1);
    const dir = DIRS_4[safeDirIdx] || DIRS_4[0];
    // 縦方向(0:上, 1:下)と横方向(2:左, 3:右)で微小Y段差を設け、十字交差・誘爆時の面競合をゼロ化
    mesh.position.y = (safeDirIdx === 0 || safeDirIdx === 1) ? 0.002 : 0.0;
    mesh.rotation.set(0, dir.rotY, 0);
    mesh.userData.blastVariant = isTip ? 'tip' : 'mid';
  }
}

/* ============================================================================
 * 4. 初代忠実 地形（ハードブロック・1メッシュシンプル3段レンガ・赤熱崩壊＆透過ドット破片・案C完全収納ドア＆100%地下階段・プレッシャーブロック）
 * ========================================================================== */

/** 案C 出口の扉：黒縁取り黄金 ▼ ガイドの基準高さ（y = 0.68..0.80 ボビング・北マス侵入 0.00u） */
const DOOR_GUIDE_BASE_Y = 0.74;

/**
 * 案C 開錠ガイド用の下向き逆三角形 2D Shape を生成（CCW・表面法線 +Z）
 * @param {number} halfW
 * @param {number} halfH
 * @returns {THREE.Shape}
 */
function buildDoorGuideTriangleShape(halfW, halfH) {
  const s = new THREE.Shape();
  s.moveTo(-halfW, halfH);
  s.lineTo(0, -halfH);
  s.lineTo(halfW, halfH);
  s.closePath();
  return s;
}

/**
 * 案C 開錠ガイド用の共有 ExtrudeGeometry を生成
 * @param {string} key
 * @param {number} halfW
 * @param {number} halfH
 * @param {number} depth
 * @returns {THREE.ExtrudeGeometry}
 */
function getDoorGuideTriangleGeo(key, halfW, halfH, depth) {
  return getSharedGeometry(key, () => {
    const g = new THREE.ExtrudeGeometry(buildDoorGuideTriangleShape(halfW, halfH), {
      depth,
      bevelEnabled: false,
      curveSegments: 1,
      steps: 1
    });
    g.translate(0, 0, -depth * 0.5);
    g.computeVertexNormals();
    return g;
  });
}

/**
 * 4a) 初代グレーベベル・ハードブロック用共有マテリアル取得（InstancedMesh 1本＆落下ブロック共用）
 * @param {number} [wallHex=0x9ea8b4]
 * @returns {THREE.MeshStandardMaterial}
 */
export function getHardWallMaterial(wallHex = 0x9ea8b4) {
  const safeHex = Number.isFinite(wallHex) ? (wallHex >>> 0) : 0x9ea8b4;
  return getSharedStandardMat(`classic_hard_wall_${safeHex}`, {
    color: 0xffffff,
    map: getHardWallTexture(safeHex),
    roughness: 0.38,
    metalness: 0.28
  });
}

/**
 * 4b) 元祖シンプル3段ソフトレンガ用共有マテリアル取得（通常マット質感 ／ 崩壊段階1 初代FC赤熱発光）
 * @param {number} [brickHex=0xc4c8ce]
 * @param {boolean} [cracked=false]
 * @returns {THREE.MeshStandardMaterial}
 */
export function getSoftBrickMaterial(brickHex = 0xc4c8ce, cracked = false) {
  const safeHex = Number.isFinite(brickHex) ? (brickHex >>> 0) : 0xc4c8ce;
  if (cracked) {
    return getSharedStandardMat('classic_soft_brick_redhot_v1', {
      color: 0xffffff,
      map: getSoftBrickTexture(safeHex, true),
      emissive: 0xef4444,
      emissiveIntensity: 0.65,
      roughness: 0.65,
      metalness: 0.02
    });
  }
  return getSharedStandardMat(`classic_soft_brick_simple_${safeHex}_normal`, {
    color: 0xffffff,
    map: getSoftBrickTexture(safeHex, false),
    emissive: 0x000000,
    emissiveIntensity: 0.0,
    roughness: 0.90,
    metalness: 0.02
  });
}

/**
 * 4c) ソフトレンガ崩壊段階1（初代FC赤熱発光）マテリアル取得ショートカット（既存呼び出し互換維持）
 * @param {number} [brickHex=0xc4c8ce]
 * @returns {THREE.MeshStandardMaterial}
 */
export function getSoftBrickCrackedMaterial(brickHex = 0xc4c8ce) {
  return getSoftBrickMaterial(brickHex, true);
}

/**
 * 4c-2) ソフトレンガ崩壊段階2（透過ドット抜き赤熱破片）用カットアウト共有マテリアル取得
 * - alphaTest: 0.45 / transparent: false / side: THREE.DoubleSide により、半透明オーバードロー負荷 0 のまま
 *   赤熱破片の隙間から下に隠れたアイテムや出口の扉が自然に透けて見える初代FC実機表現を再現
 * @returns {THREE.MeshStandardMaterial}
 */
export function getSoftBrickShatterMaterial() {
  return getSharedStandardMat('classic_soft_brick_shatter_v1', {
    color: 0xffffff,
    map: getSoftBrickShatterTexture(),
    emissive: 0xf97316,
    emissiveIntensity: 0.72,
    alphaTest: 0.45,
    transparent: false,
    side: THREE.DoubleSide,
    roughness: 0.60,
    metalness: 0.02
  });
}

/**
 * 4d) 元祖シンプル3段フラットグレーソフトブロック（レンガ）メッシュ生成（高さ 0.60u・1メッシュ軽量化）
 * @param {number} [brickHex=0xc4c8ce]
 * @returns {THREE.Group}
 */
export function createSoftBrickMesh(brickHex = 0xc4c8ce) {
  const safeHex = Number.isFinite(brickHex) ? (brickHex >>> 0) : 0xc4c8ce;
  const group = new THREE.Group();

  // 1メッシュ完結（盤面80レンガで -240 ドローコール削減・高さ 0.60u で見下ろし壁裏視認性最適化）
  const baseGeo = getSharedBoxGeo(TILE_SIZE * 0.96, 0.60, TILE_SIZE * 0.96);
  const baseMat = getSoftBrickMaterial(safeHex, false);
  const base = new THREE.Mesh(baseGeo, baseMat);
  base.name = 'soft-brick-body';
  base.position.y = 0.30;
  base.castShadow = true;
  base.receiveShadow = true;
  group.add(base);

  group.userData.brickMesh = base;
  group.userData.brickHex = safeHex;
  return group;
}

/**
 * 5) 案C：初代赤茶6パネル木製ドア（封印時）⇔ 完全収納＆100%高コントラスト地下階段＋ゴールド石枠＋黒縁黄金 ▼ ガイド（開錠時）
 *    - 敵残存中（封印）：こげ茶木枠＋床にピタッと閉じた赤茶6パネル木製ドア（ガイド非表示）
 *    - 敵全滅時（開錠）：ドア板が奥側へサッとスライド縮小して完全消滅（visible = false・ノイズ 0%・北マス干渉 0.00u）、
 *      1マス全面に高コントラスト地下階段＋ゴールド石枠＋控えめな黒縁黄金 ▼ ガイドが出現
 * @returns {THREE.Group}
 */
export function createDoorMesh() {
  const group = new THREE.Group();
  group.name = 'exit-door';

  // 1) 外枠フレーム（封印時：こげ茶木枠 / 開錠時：明るいゴールド石枠へ切替）
  const frameGeo = getSharedBoxGeo(0.88, 0.08, 0.88);
  const frameLockedMat = getSharedStandardMat('door_frame_wood_v2', {
    color: 0x3b1502,
    roughness: 0.78,
    metalness: 0.06
  });
  const frame = new THREE.Mesh(frameGeo, frameLockedMat);
  frame.name = 'door-frame';
  frame.position.y = 0.04;
  frame.receiveShadow = true;
  group.add(frame);

  // 2) 床下のクラシック地下階段プレーン（1マス全面 0.80u：開錠時は 128x128 高コントラスト版へ切替）
  const stairsGeo = getSharedGeometry('door_stairs_plane_v2', () => {
    const g = new THREE.PlaneGeometry(0.80, 0.80);
    g.rotateX(-Math.PI / 2);
    return g;
  });
  const stairsLockedMat = getSharedStandardMat('door_stairs_locked', {
    color: 0xffffff,
    map: getClassicDoorStairsTexture(),
    emissive: 0x000000,
    emissiveIntensity: 0.0,
    roughness: 0.84,
    metalness: 0.04
  });
  const stairs = new THREE.Mesh(stairsGeo, stairsLockedMat);
  stairs.name = 'door-stairs';
  stairs.position.y = 0.083;
  stairs.receiveShadow = true;
  group.add(stairs);

  // 3) 奥側基準ドア板ピボット（z = -0.39 基準：scale.z を 1→0 へ縮めることで奥へスライド収納＆完全非表示化）
  const leafPivot = new THREE.Group();
  leafPivot.name = 'door-leaf-pivot';
  leafPivot.position.set(0, 0.095, -0.39);

  const panelGeo = getSharedBoxGeo(0.78, 0.044, 0.78);
  const panelWoodMat = getSharedStandardMat('door_wood_classic_6panel', {
    color: 0xffffff,
    map: getClassicDoorTexture(),
    emissive: 0x000000,
    emissiveIntensity: 0.0,
    roughness: 0.66,
    metalness: 0.06
  });
  const panel = new THREE.Mesh(panelGeo, panelWoodMat);
  panel.name = 'door-panel';
  panel.position.set(0, 0.022, 0.39);
  panel.castShadow = true;
  panel.receiveShadow = true;
  leafPivot.add(panel);
  group.add(leafPivot);

  // 4) 開錠中専用・黒縁取り付き黄金 ▼ ガイド（階段中央上空 y = 0.68..0.80・北マス侵入 0.00u・64°カメラ正立チルト）
  const guide = new THREE.Group();
  guide.name = 'door-guide';
  guide.position.set(0, DOOR_GUIDE_BASE_Y, 0);
  guide.rotation.x = -0.45;
  guide.visible = false;

  const guideOutlineGeo = getDoorGuideTriangleGeo('door_guide_outline_tri', 0.175, 0.142, 0.036);
  const guideOutlineMat = getSharedBasicMat('door_guide_outline_black', {
    color: 0x0f172a,
    transparent: false
  });
  const guideOutline = new THREE.Mesh(guideOutlineGeo, guideOutlineMat);
  guideOutline.position.z = -0.008;
  guideOutline.renderOrder = 3;
  guide.add(guideOutline);

  const guideFillGeo = getDoorGuideTriangleGeo('door_guide_fill_tri', 0.145, 0.115, 0.048);
  const guideFillMat = getSharedBasicMat('door_guide_fill_gold', {
    color: 0xfde047,
    transparent: false
  });
  const guideFill = new THREE.Mesh(guideFillGeo, guideFillMat);
  guideFill.position.z = 0.004;
  guideFill.renderOrder = 4;
  guide.add(guideFill);

  group.add(guide);

  group.userData.doorRefs = {
    frame,
    leafPivot,
    panel,
    stairs,
    guide
  };
  group.userData.isOpen = false;
  group.userData.openProgress = 0;
  group.userData.targetOpenProgress = 0;
  group.userData.targetOpenAngle = 0;

  return group;
}

/**
 * 出口の扉の封印（閉じた赤茶6パネル木製ドア＋こげ茶枠）／開錠（ドア板完全収納＋ゴールド枠＋100%地下階段＋黄金 ▼ ガイド）状態を一括同期
 * @param {THREE.Group|null} doorGroup
 * @param {boolean} isOpen
 * @param {boolean} [immediate=false] true でスライドアニメせず目標状態へ即時スナップ（初期構築・扉露出・WebGL復帰用）
 */
export function applyDoorVisualState(doorGroup, isOpen, immediate = false) {
  if (!doorGroup) return;
  const open = Boolean(isOpen);
  const targetProgress = open ? 1 : 0;

  doorGroup.userData.isOpen = open;
  doorGroup.userData.targetOpenProgress = targetProgress;
  doorGroup.userData.targetOpenAngle = 0;

  const refs = doorGroup.userData && doorGroup.userData.doorRefs;
  const frame = (refs && refs.frame) || doorGroup.getObjectByName('door-frame');
  const leafPivot = (refs && refs.leafPivot) || doorGroup.getObjectByName('door-leaf-pivot');
  const stairs = (refs && refs.stairs) || doorGroup.getObjectByName('door-stairs');
  const guide = (refs && refs.guide) || doorGroup.getObjectByName('door-guide');

  if (leafPivot) {
    leafPivot.rotation.x = 0;
    if (immediate) {
      doorGroup.userData.openProgress = targetProgress;
      leafPivot.visible = !open;
      leafPivot.scale.set(1, 1, open ? 0.01 : 1);
    } else {
      // 開錠／再封印の 0.18s スライド遷移開始のため可視化（完了時の非表示化は world_fx.js が担当）
      leafPivot.visible = true;
    }
  } else if (immediate) {
    doorGroup.userData.openProgress = targetProgress;
  }

  if (frame) {
    frame.material = open
      ? getSharedStandardMat('door_frame_gold_open', {
          color: 0xfacc15,
          emissive: 0xd97706,
          emissiveIntensity: 0.34,
          roughness: 0.36,
          metalness: 0.45
        })
      : getSharedStandardMat('door_frame_wood_v2', {
          color: 0x3b1502,
          roughness: 0.78,
          metalness: 0.06
        });
  }

  if (stairs) {
    stairs.material = open
      ? getSharedStandardMat('door_stairs_open_v2', {
          color: 0xffffff,
          map: getClassicDoorOpenStairsTexture(),
          emissive: 0xfef08a,
          emissiveIntensity: 0.14,
          roughness: 0.65,
          metalness: 0.04
        })
      : getSharedStandardMat('door_stairs_locked', {
          color: 0xffffff,
          map: getClassicDoorStairsTexture(),
          emissive: 0x000000,
          emissiveIntensity: 0.0,
          roughness: 0.84,
          metalness: 0.04
        });
  }

  if (guide) {
    guide.visible = open;
    if (immediate || !open) {
      guide.position.y = DOOR_GUIDE_BASE_Y;
    }
  }
}

/**
 * 5b) マルチ・サドンデス用 プレッシャーブロック落下前の床面赤警告枠メッシュ（1メッシュ軽量設計）
 * @returns {THREE.Mesh}
 */
export function createPressureWarningMesh() {
  const geo = getSharedGeometry('pressure_warn_plane', () => {
    const g = new THREE.PlaneGeometry(TILE_SIZE * 0.92, TILE_SIZE * 0.92);
    g.rotateX(-Math.PI / 2);
    return g;
  });
  const mat = getSharedBasicMat('pressure_warn_mat', {
    map: getPressureWarningTexture(),
    transparent: true,
    opacity: 0.92,
    depthWrite: false
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'pressure-warning';
  mesh.position.y = 0.03;
  mesh.renderOrder = 2;
  return mesh;
}

/**
 * 5c) マルチ・サドンデス用 落下プレッシャーブロックメッシュ（ハード壁と統一高さ 0.68u・1メッシュ）
 * @param {number} [wallHex=0x9ea8b4]
 * @returns {THREE.Group}
 */
export function createPressureBlockMesh(wallHex = 0x9ea8b4) {
  const safeHex = Number.isFinite(wallHex) ? (wallHex >>> 0) : 0x9ea8b4;
  const group = new THREE.Group();
  const geo = getSharedBoxGeo(TILE_SIZE * 0.96, 0.68, TILE_SIZE * 0.96);
  const mat = getHardWallMaterial(safeHex);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'pressure-block-body';
  mesh.position.y = 0.34;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return group;
}

/* ============================================================================
 * 5. 128x128 高精細フルカラー・パワーアップパネル全8種 ＆ 隠れボーナス6種メッシュ工場（各2メッシュ軽量）
 *    - 通常永続3種（火力/爆弾/スピード）：立体黄金ベベル台座＋128x128フルカラーアイコン（上面 0.78u）
 *    - 通常一時5種（リモコン/壁通過/爆弾通過/耐火/無敵）：水色発光リム台座＋128x128フルカラーアイコン（上面 0.78u）
 *    - シークレットボーナス6種：濃紺星屑地128x128フルカラー＋発光リム（上面 0.78u・0.1秒識別差別化）
 * ========================================================================== */

/**
 * パワーアップパネル8種の3Dメッシュを生成（正面固定・128x128高精細フルカラー・全共有リソース）
 * @param {string} [itemType=ITEM_TYPES.FIRE] ITEM_TYPES のいずれか
 * @returns {THREE.Group}
 */
export function createItemMesh(itemType = ITEM_TYPES.FIRE) {
  const meta = ITEM_META[itemType] || ITEM_META[ITEM_TYPES.FIRE];
  const isPersistent = Boolean(meta.persistent);
  const group = new THREE.Group();

  // 上下ボビング対象の統合パネルグループ（name = 'item-icon'）
  const icon = new THREE.Group();
  icon.name = 'item-icon';
  icon.position.y = 0.08;

  // 1) 正方形立体ベベル台座（1メッシュ：0.84u・永続＝黄金枠 / 一時＝シアン発光枠）
  const baseGeo = getSharedBoxGeo(0.84, 0.14, 0.84);
  const baseMat = isPersistent
    ? getSharedStandardMat('item_classic_rim_gold', {
        color: 0xd97706,
        emissive: 0xb45309,
        emissiveIntensity: 0.36,
        metalness: 0.45,
        roughness: 0.28
      })
    : getSharedStandardMat('item_classic_rim_cyan', {
        color: 0x38bdf8,
        emissive: 0x0284c7,
        emissiveIntensity: 0.62,
        metalness: 0.40,
        roughness: 0.24
      });
  const baseMesh = new THREE.Mesh(baseGeo, baseMat);
  baseMesh.name = 'item-panel-base';
  baseMesh.position.y = 0.07;
  baseMesh.castShadow = true;
  baseMesh.receiveShadow = true;
  icon.add(baseMesh);

  // 2) 上面専用 128x128 高精細フルカラープレーン（1メッシュ：0.78u・rotateX(-PI/2) で見下ろし100%正立）
  const faceGeo = getSharedGeometry('item_classic_face_plane_78', () => {
    const g = new THREE.PlaneGeometry(0.78, 0.78);
    g.rotateX(-Math.PI / 2);
    return g;
  });
  const faceMat = getSharedBasicMat(`item_hd128_face_${itemType}`, {
    map: getClassicItemPanelTexture(itemType),
    transparent: false
  });
  const faceMesh = new THREE.Mesh(faceGeo, faceMat);
  faceMesh.name = 'item-panel-face';
  faceMesh.position.y = 0.144;
  icon.add(faceMesh);

  group.add(icon);
  group.userData.isTemporaryItem = !isPersistent;
  return group;
}

/**
 * 初代オマージュ：ソロ通常面限定シークレットボーナス6種の3Dパネルを生成（濃紺星屑地128x128高精細フルカラー＋発光リム・2メッシュ軽量）
 * @param {string} [secretType=SECRET_TYPES.B_MARK] SECRET_TYPES のいずれか
 * @returns {THREE.Group}
 */
export function createSecretBonusMesh(secretType = SECRET_TYPES.B_MARK) {
  const safeType = SECRET_META[secretType] ? secretType : SECRET_TYPES.B_MARK;
  const meta = SECRET_META[safeType];
  const group = new THREE.Group();
  group.name = 'secret-bonus';

  // 上下ボビング・脈動対象の統合パネルグループ（name = 'secret-icon'）
  const icon = new THREE.Group();
  icon.name = 'secret-icon';
  icon.position.y = 0.08;

  // 1) 発光レア台座リム（1メッシュ：0.84u・華やかに発光）
  const baseGeo = getSharedBoxGeo(0.84, 0.14, 0.84);
  const baseMat = getSharedStandardMat(`secret_rim_${safeType}`, {
    color: meta.accentHex,
    emissive: meta.iconHex,
    emissiveIntensity: 0.68,
    metalness: 0.45,
    roughness: 0.22
  });
  const baseMesh = new THREE.Mesh(baseGeo, baseMat);
  baseMesh.name = 'secret-panel-base';
  baseMesh.position.y = 0.07;
  baseMesh.castShadow = true;
  baseMesh.receiveShadow = true;
  icon.add(baseMesh);

  // 2) 上面専用 128x128 高精細フルカラープレーン（1メッシュ：0.78u・64°見下ろし100%正立）
  const faceGeo = getSharedGeometry('secret_face_plane_78', () => {
    const g = new THREE.PlaneGeometry(0.78, 0.78);
    g.rotateX(-Math.PI / 2);
    return g;
  });
  const faceMat = getSharedBasicMat(`secret_hd128_face_${safeType}`, {
    map: getSecretBonusPanelTexture(safeType),
    transparent: false
  });
  const faceMesh = new THREE.Mesh(faceGeo, faceMat);
  faceMesh.name = 'secret-panel-face';
  faceMesh.position.y = 0.145;
  icon.add(faceMesh);

  group.add(icon);
  group.userData.secretType = safeType;
  return group;
}