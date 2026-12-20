/**
 * actor_meshes.js
 * @version v1.4 (Dahl Gold Cone Top Accent Replacing Torus Band for Top-Down Readability - Phase L3)
 * @changes
 *   - ダルの頭上アクセントを金帯トーラス（外径0.445で体半径0.40を超えてはみ出し、上から見ると輪っかに見える）から、オニールの芽と同系の金の円錐（半径0.13・高さ0.28・中心y=0.92）へ置換。金色はダル固有の目印として維持し、8種の頭上アクセント体系と上からの一瞬識別を保つ
 *   - 上記ダルのアクセント置換およびヘッダー来歴以外の getEnemyShockMaterial()・addCuteMascotEyes()・敵キャラクター全8種メッシュ工場（ダル以外）・4色ロボット着色・スリム楕円オーラ・インプレース色変更・3モーフ AnimController は v1.3 のまま 100% 維持
 *
 * @history
 *   - v1.3 (Phase C13): 64°見下ろし強照明下でのロボット頭頂部の白飛び対策として装甲質感をセミマット化（roughness: 0.56 / metalness: 0.08 / emissiveIntensity: 0.16）
 *   - v1.2 (Phase Q3): 敵撃破ヒット時のボディ白フラッシュ用共有マテリアル getEnemyShockMaterial() を追加
 *   - v1.1 (Phase N2): addCuteMascotEyes() で左右の目パーツをグループ化して enemy-eye-l / enemy-eye-r 名を付与
 *   - v1.0 (Refactor Phase RF5): materials.js (v2.6) の4分割リファクタリング第3弾として、敵8種・4色ロボ・オーラ・AnimController を分離
 *
 * Tier 2 機構モジュール：敵キャラクター8種メッシュ工場・4色ロボット着色・発光オーラ・アニメーション/表情モーフ制御
 */

import {
  ROBOT_COLORS,
  ENEMY_TYPES,
  ENEMY_META,
  clamp,
  safeFinite
} from './constants.js?v=1';

import {
  THREE,
  sharedMaterialsSet,
  getSharedGeometry,
  getSharedBoxGeo,
  getSharedStandardMat,
  getSharedBasicMat
} from './materials.js?v=1';

/* ============================================================================
 * 1. かわいいマスコット敵キャラクター全8種メッシュ工場（既存DNA継承・最適化）
 * ========================================================================== */

/**
 * 敵撃破ヒット時のボディ（enemy-body）白フラッシュ専用共有マテリアルを取得
 * （getSharedBasicMat 経由で sharedMaterialsSet 自動保護・同種敵への色汚染ゼロ・目玉塗り潰しゼロ）
 * @returns {THREE.MeshBasicMaterial}
 */
export function getEnemyShockMaterial() {
  return getSharedBasicMat('enemy_shock_white', {
    color: 0xfffbeb,
    transparent: false
  });
}

/**
 * 共通のかわいい大きな目（白目＋黒目＋ハイライト）を左右独立グループ（enemy-eye-l / enemy-eye-r）で敵グループへ装着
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
    const eyeGroup = new THREE.Group();
    eyeGroup.name = i === 0 ? 'enemy-eye-l' : 'enemy-eye-r';
    eyeGroup.position.set(ex, yPos, zPos);

    const ew = new THREE.Mesh(eyeWhiteGeo, whiteMat);
    ew.position.set(0, 0, 0);
    eyeGroup.add(ew);

    const ep = new THREE.Mesh(eyePupilGeo, pupilMat);
    ep.position.set(0, 0.01, 0.068);
    eyeGroup.add(ep);

    const es = new THREE.Mesh(eyeSparkGeo, whiteMat);
    es.position.set(0.022, 0.036, 0.108);
    eyeGroup.add(es);

    group.add(eyeGroup);
  }
}

/**
 * 全8種のかわいい敵キャラクター3Dメッシュを生成（すべて共有リソース活用・Z軸正円化）
 * @param {string} [enemyType=ENEMY_TYPES.BALLOM] ENEMY_TYPES のいずれか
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
  //    既存 walker / spiky のぷっくり丸造形DNAを Z正円化（1.0）して最適化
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
    // ダル：赤いダルマ風の金のとんがり（オニールの芽と同系の円錐を金色で差別化・上からは金の点に見える）
    const coneGeo = getSharedGeometry('enemy_dahl_cone', () => new THREE.ConeGeometry(0.13, 0.28, 10));
    const coneMat = getSharedStandardMat('enemy_dahl_gold', {
      color: 0xfacc15,
      emissive: 0xca8a04,
      emissiveIntensity: 0.32,
      metalness: 0.65,
      roughness: 0.25
    });
    const cone = new THREE.Mesh(coneGeo, coneMat);
    cone.position.y = 0.92;
    group.add(cone);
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
 * 2. 無改造 3D ロボット補助（4色化・インプレース色変更・スリム楕円オーラ・3モーフ AnimController）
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
 * （新ロボスケール 0.280 基準：半径 0.56 維持＋縦長スリム楕円 scale(0.92, 1.16, 0.92)・y=0.58 で壁貫通＆顔遮蔽防止）
 * @returns {THREE.Mesh}
 */
export function createPlayerAuraMesh() {
  const geo = getSharedGeometry('player_aura_ico_bm', () => new THREE.IcosahedronGeometry(0.56, 1));
  const aura = new THREE.Mesh(geo, getAuraMaterial('perfect'));
  aura.name = 'player-aura';
  aura.position.y = 0.58;
  aura.scale.set(0.92, 1.16, 0.92);
  aura.visible = false;
  return aura;
}

/**
 * GLTF 読み込み失敗／タイムアウト時でも確実に遊べる簡易フォールバックロボット生成（新4色・セミマット対応）
 * @param {number} [colorIdx=0]
 * @returns {THREE.Group}
 */
export function createFallbackRobot(colorIdx = 0) {
  const pal = ROBOT_COLORS[clamp(Math.floor(safeFinite(colorIdx, 0)), 0, ROBOT_COLORS.length - 1)] || ROBOT_COLORS[0];
  const g = new THREE.Group();
  const mainMat = new THREE.MeshStandardMaterial({
    color: pal.mainHex,
    emissive: pal.emissiveHex,
    emissiveIntensity: 0.16,
    roughness: 0.56,
    metalness: 0.08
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
 * 1個のクローン済みロボットマテリアルへ指定カラーパレットをインプレース適用（白飛び防止セミマット調・新4色均一発色）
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
      mat.emissiveIntensity = 0.16;
    }
    if (typeof mat.roughness === 'number') mat.roughness = 0.56;
    if (typeof mat.metalness === 'number') mat.metalness = 0.08;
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
 * 無改造 robo_model.glb を高視認性4色パレット（0:黄 / 1:シアン / 2:ピンク / 3:パープル）へ初期クローン着色する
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