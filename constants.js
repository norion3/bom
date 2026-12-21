/**
 * constants.js
 * @version v2.11 (Penalty Score Caps for Item Trap & Timeout Pontan - Phase F1)
 * @changes
 *   - 全コード監査（2026-12-21）のバランス是正として、ペナルティ出現敵の得点上限を扉側の既存設計と揃える新定数 ITEM_BONUS_ENEMY_SCORE_CAP = 8（アイテム誤爆トラップ敵の得点封鎖上限・1ステージあたり8体まで）と TIMEOUT_PONTAN_SCORE_CAP = 100（時間切れポンタン襲来敵の素点上限・最弱通常敵バロムの素点 100点と同額）を追加
 *   - 上記2定数の追加およびヘッダー来歴以外の全定数は v2.10 のまま 100% 維持（既存定数の値変更は一切なし）
 *
 * @history
 *   - v2.10 (Phase E2): 扉／アイテム誤爆トラップの出現数を分離（扉 DOOR_BLAST_SPAWN_COUNT = 3／アイテム ITEM_BLAST_SPAWN_COUNT = 2）、制限時間 STAGE_TIME_LIMIT_SEC = 200 は全50面一律のまま維持
 *   - v2.9 (Phase C10): 緑床との同化および YELLOW との色相近接（33°）による視認性低下を解消するため、ROBOT_COLORS の4色パレットを推奨案1（YELLOW / CYAN / PINK / PURPLE・最小色相差 67°）の高彩度カラーへ更新（3D装甲・カスタムUI・待機室・リザルト・弾幕バッジへ SSOT 自動連動）
 *   - v2.8 (Phase T1): 縦長盤面向けに DOOR_BLAST_SPAWN_COUNT を 8 → 4、DOOR_BONUS_ENEMY_SCORE_CAP を 10 → 8 へ更新し、TRAP_SPAWN_INTERVAL_SEC = 0.22 / TRAP_ENEMY_SPAWN_GRACE_SEC = 0.38 を追加
 *   - v2.7 (Phase B1): BOMB_CHAIN_DELAY_SEC を 0.05 → 0.09 へ更新し、崩壊中ソフトレンガの誘爆貫通遮蔽時間定数 BRICK_BLAST_BLOCK_SEC = 0.24 を追加
 *   - v2.6 (Phase N1): GRAVITYランキング向け新スコアバランス定数（敵8種 100〜1000・連鎖倍率 [1,2,3,4]・アイテム 300・クリア/タイム/ノーダメ/50面・シークレット 500〜3000）へ更新し、formatScore() を 9,999,999 まで K なしフル生数字表示へ変更
 *   - v2.5 (Phase S1): 3Dカメラ定数を望遠箱庭カメラ最適化仕様（CAMERA_FOV: 39 → 24、CAMERA_ELEVATION_DEG: 57 → 64）へ更新し、縦長画面上端の台形すぼみと1マス縮小を解消
 *   - v2.4 (Phase P1): ゲームバランス（当たり判定 PLAYER_RADIUS=0.34・速度・角補正・カメラ距離）を一切変更せずロボットの視認性を最大安全サイズまで引き上げるため、ROBOT_MODEL_SCALE を 0.245 → 0.280（身長 1.25u・壁 0.68u の 1.84倍・投影面積 +30.6%・壁際走行めり込みなし）へ更新
 *   - v2.3 (Phase F1): SOLO_GRID_ROWS を 25 → 35 へ拡張し、初代オマージュのソロ通常面限定シークレットボーナス6種定数（SECRET_TYPES / SECRET_META）を追加
 *   - v2.2 (Phase C1): ロボ視認性最適化のため 3D カメラ定数（CAMERA_FOV: 44 → 39、CAMERA_ELEVATION_DEG: 68 → 57、CAMERA_LEAD_Z: -1.8 → -1.2）および ROBOT_MODEL_SCALE（0.22 → 0.245）を黄金比へ更新
 *   - v2.1 (Phase V1): ROBOT_COLORS を高視認性新4色パレット（YELLOW / CYAN / PINK / LIME）へ刷新し、MAX_BLAST_POOL を 64 → 112 へ拡張
 *   - v2.0 (Phase 1): 縦型スクロールボンバーマン用コア定数（https://norion3.github.io/bom/・グリッド寸法・仰角68度カメラ・60fps描画上限・プール上限・4色パレット・初代8アイテム＆8敵・連鎖倍率・PlatformDetector / SafeStorage / 安全ユーティリティ）を実装
 *
 * Tier 1 基盤モジュール：アプリケーション全体で共有する不変定数・環境判定・安全ユーティリティ
 */

/* ============================================================================
 * 1. 配信・キャッシュ統一・デバッグ遮断・製作者UID定数
 * ========================================================================== */

/** ESModule の ?v= クエリ統一バージョン（全モジュールで必ず同一値を使用） */
export const MODULE_VERSION = '1';

/** GitHub Pages 公開ベースURL（完全絶対URL・末尾スラッシュ必須） */
export const ASSET_BASE_URL = 'https://norion3.github.io/bom/';

/** 3Dロボットモデル GLTF URL（無改造ロボをそのまま使用・ルート直下配置） */
export const ROBOT_GLTF_URL = `${ASSET_BASE_URL}robo_model.glb?v=${MODULE_VERSION}`;

/** デバッグ機能の3層遮断フラグ（開発検証中は true、本番公開前に false へ切替） */
export const ENABLE_DEBUG_TOOLS = true;

/** GRAVITY公式製作者 内部 user_id 定数（slme://internal 遷移専用・アプリB資産継承） */
export const CREATOR_MAIN_INTERNAL_UID = '1540889251';
export const CREATOR_SUB_INTERNAL_UID = '1542253108';

/* ============================================================================
 * 2. 縦スクロール盤面・グリッド・カメラ・描画設定（iPhone縦画面 黄金比最適化）
 * ========================================================================== */

/** 1マスのワールド寸法（1.0 ユニット） */
export const TILE_SIZE = 1.0;

/** ソロ通常面用 縦長迷路サイズ（外壁含む 11列 × 35行、内壁 9×33・通行可能 233 セル） */
export const GRID_COLS = 11;
export const SOLO_GRID_ROWS = 35;

/** マルチプレイ ＆ ボーナス面用 アリーナ盤面行数（11列 × 19行） */
export const MULTI_GRID_ROWS = 19;

/** セル種別列挙（ゼロアロケーション Uint8Array 盤面表現） */
export const CELL_TYPE = Object.freeze({
  EMPTY: 0,
  HARD_WALL: 1,
  SOFT_BRICK: 2
});

/** 4方向移動・レイキャスト用基底ベクトル（上/下/左/右：上方向は -Z） */
export const DIRS_4 = Object.freeze([
  Object.freeze({ name: 'up',    dc:  0, dr: -1, rotY: Math.PI }),
  Object.freeze({ name: 'down',  dc:  0, dr:  1, rotY: 0 }),
  Object.freeze({ name: 'left',  dc: -1, dr:  0, rotY: -Math.PI * 0.5 }),
  Object.freeze({ name: 'right', dc:  1, dr:  0, rotY:  Math.PI * 0.5 })
]);

/** 3Dカメラ設計定数（望遠箱庭カメラ：仰角 64度・FOV 24度・下端基準手前外壁見切れ 0px・上方向先行注視） */
export const CAMERA_FOV = 24;
export const CAMERA_ELEVATION_DEG = 64;
export const CAMERA_LEAD_Z = -1.2;

/** Retina DPR 上限（3D WebGL 最大 2x 制限） */
export const MAX_DPR = 2;

/** 120Hz ProMotion 端末向け 60fps 上限描画アキュムレータ閾値（ms） */
export const RENDER_MIN_INTERVAL_MS = 12.0;

/** 事前確保 O(1) メッシュプール上限（全確保配列基準冪等クリア対象） */
export const MAX_PARTICLES = 96;
export const MAX_BLAST_POOL = 112;
export const MAX_BOMB_POOL = 24;

/* ============================================================================
 * 3. ゲームループ・60Hz 固定タイムステップ定数
 * ========================================================================== */

export const FIXED_FPS = 60;
export const FIXED_FRAME_MS = 1000 / FIXED_FPS;
export const FIXED_DT = 1 / FIXED_FPS;

/** 復帰時・スパイク時のフレームデルタ上限（33.33ms = 2フレーム分） */
export const MAX_FRAME_DELTA_MS = FIXED_FRAME_MS * 2;

/** 1固定フレームあたりの物理サブステップ数 */
export const PHYSICS_SUBSTEPS = 2;

/* ============================================================================
 * 4. 4色ロボット設定・プレイヤー物理・アクション定数
 * ========================================================================== */

/** 最大プレイ人数（Stage A はスロット0のソロ専用、Stage B で最大4人対応） */
export const MAX_PLAYERS = 4;

/** 無改造 robo_model.glb の最大安全スケール（身長 1.25u・壁 0.68u の 1.84倍・投影面積 +30.6%・静止横半幅 0.353u < 壁隙間 0.360u・当たり判定 PLAYER_RADIUS=0.34 完全不変） */
export const ROBOT_MODEL_SCALE = 0.280;

/** 高視認性4色ロボットカラーパレット（黄・シアン・ピンク・パープル：3D装甲＆UI＆弾幕バッジ統一SSOT） */
export const ROBOT_COLORS = Object.freeze([
  Object.freeze({
    id: 0,
    key: 'yellow',
    label: 'YELLOW',
    mainHex: 0xf5c400,
    greyHex: 0x1d4ed8,
    emissiveHex: 0xb45309,
    css: '#facc15'
  }),
  Object.freeze({
    id: 1,
    key: 'cyan',
    label: 'CYAN',
    mainHex: 0x06b6d4,
    greyHex: 0x0f172a,
    emissiveHex: 0x0e7490,
    css: '#22d3ee'
  }),
  Object.freeze({
    id: 2,
    key: 'pink',
    label: 'PINK',
    mainHex: 0xec4899,
    greyHex: 0xfef08a,
    emissiveHex: 0xbe185d,
    css: '#f472b6'
  }),
  Object.freeze({
    id: 3,
    key: 'purple',
    label: 'PURPLE',
    mainHex: 0x7c3aed,
    greyHex: 0xe9d5ff,
    emissiveHex: 0x5b21b6,
    css: '#a855f7'
  })
]);

/** CSS カラー配列（メニューカスタム＆弾幕バッジ用ショートカット） */
export const ROBOT_COLOR_CSS = Object.freeze(ROBOT_COLORS.map((c) => c.css));

/** プレイヤー残機・判定・移動速度定数 */
export const PLAYER_INITIAL_LIVES = 3;
export const PLAYER_MAX_LIVES = 9;
export const PLAYER_RADIUS = 0.34;
export const PLAYER_BASE_SPEED = 3.4;
export const PLAYER_SPEED_UP_VALUE = 4.6;

/** スマホ仮想ジョグ快適化：柱の角自動スライド補正幅・爆弾脱出境界 */
export const CORNER_ASSIST_THRESHOLD = 0.40;
export const BOMB_EXIT_THRESHOLD = 0.83;

/** 無敵・パーフェクトマン持続時間（秒） */
export const PLAYER_SPAWN_INVULN_SEC = 2.0;
export const PERFECT_MAN_DURATION_SEC = 30.0;
export const PERFECT_MAN_WARN_SEC = 5.0;

/** 爆弾設置時の先行入力バッファ・クールダウン（秒） */
export const BOMB_INPUT_BUFFER_SEC = 0.14;
export const BOMB_PLACE_COOLDOWN_SEC = 0.12;

/* ============================================================================
 * 5. 爆弾・爆風・連鎖誘爆・扉誤爆保護定数（初代忠実＋快適化）
 * ========================================================================== */

export const BOMB_FUSE_SEC = 2.60;
export const BOMB_WARN_SEC = 0.60;
export const BOMB_CHAIN_DELAY_SEC = 0.09;
export const BLAST_DURATION_SEC = 0.45;

/** 崩壊中ソフトレンガ（0.24s）が同連鎖誘爆の爆風貫通を遮蔽する時間（秒） */
export const BRICK_BLAST_BLOCK_SEC = 0.24;

/** 掘り出し直後のアイテム・扉が同連鎖0.05s誘爆で誤爆されないための保護時間（秒） */
export const REVEAL_PROTECT_SEC = 0.55;

/** 扉／アイテム誤爆時の敵出現クールダウン（秒）・出現数（扉 3体／アイテム 2体・v2.10 で分離）・扉誤爆敵の得点封鎖上限（8体）・順次出現＆ポップアップ猶予 */
export const DOOR_BLAST_COOLDOWN_SEC = 3.0;
export const DOOR_BLAST_SPAWN_COUNT = 3;
export const ITEM_BLAST_SPAWN_COUNT = 2;
export const DOOR_BONUS_ENEMY_SCORE_CAP = 8;
/** アイテム誤爆トラップ敵の得点封鎖上限（1ステージあたり・扉側 DOOR_BONUS_ENEMY_SCORE_CAP と同値 8体） */
export const ITEM_BONUS_ENEMY_SCORE_CAP = 8;
/** 時間切れポンタン襲来敵の得点上限（素点・最弱通常敵バロムの素点 100点と同額へ抑制） */
export const TIMEOUT_PONTAN_SCORE_CAP = 100;
export const TRAP_SPAWN_INTERVAL_SEC = 0.22;
export const TRAP_ENEMY_SPAWN_GRACE_SEC = 0.38;

/** 火力・爆弾所持数の上限下限（初代公式準拠） */
export const FIRE_MIN = 1;
export const FIRE_MAX = 5;
export const BOMB_MIN = 1;
export const BOMB_MAX = 10;

/* ============================================================================
 * 6. 初代ボンバーマン忠実：パワーアップパネル8種 ＆ 隠れボーナス6種 ＆ 敵キャラクター8種定義
 * ========================================================================== */

export const ITEM_TYPES = Object.freeze({
  FIRE: 'fire',
  BOMB: 'bomb',
  SPEED: 'speed',
  REMOTE: 'remote',
  WALLPASS: 'wallpass',
  BOMBPASS: 'bombpass',
  FIREMAN: 'fireman',
  PERFECT: 'perfect'
});

/** 全8種パワーアップパネル定義（永続3種＝金枠四角台座／一時5種＝水色枠八角台座・GRAVITYランキング適正配点） */
export const ITEM_META = Object.freeze({
  [ITEM_TYPES.FIRE]: Object.freeze({
    id: ITEM_TYPES.FIRE,
    name: '火力UP',
    shortLabel: 'FIRE UP!',
    persistent: true,
    pedestalKind: 'gold_square',
    iconHex: 0xf97316,
    accentHex: 0xfef08a,
    score: 300,
    blastEnemy: 'oneal'
  }),
  [ITEM_TYPES.BOMB]: Object.freeze({
    id: ITEM_TYPES.BOMB,
    name: '爆弾UP',
    shortLabel: 'BOMB UP!',
    persistent: true,
    pedestalKind: 'gold_square',
    iconHex: 0x334155,
    accentHex: 0x38bdf8,
    score: 300,
    blastEnemy: 'ballom'
  }),
  [ITEM_TYPES.SPEED]: Object.freeze({
    id: ITEM_TYPES.SPEED,
    name: 'スピードUP',
    shortLabel: 'SPEED UP!',
    persistent: true,
    pedestalKind: 'gold_square',
    iconHex: 0x38bdf8,
    accentHex: 0xfacc15,
    score: 300,
    blastEnemy: 'dahl'
  }),
  [ITEM_TYPES.REMOTE]: Object.freeze({
    id: ITEM_TYPES.REMOTE,
    name: 'リモコン',
    shortLabel: 'REMOTE!',
    persistent: false,
    pedestalKind: 'cyan_octagon',
    iconHex: 0xef4444,
    accentHex: 0xf8fafc,
    score: 300,
    blastEnemy: 'kondoria'
  }),
  [ITEM_TYPES.WALLPASS]: Object.freeze({
    id: ITEM_TYPES.WALLPASS,
    name: '壁通過',
    shortLabel: 'WALL PASS!',
    persistent: false,
    pedestalKind: 'cyan_octagon',
    iconHex: 0xd97706,
    accentHex: 0x67e8f9,
    score: 300,
    blastEnemy: 'minvo'
  }),
  [ITEM_TYPES.BOMBPASS]: Object.freeze({
    id: ITEM_TYPES.BOMBPASS,
    name: '爆弾通過',
    shortLabel: 'BOMB PASS!',
    persistent: false,
    pedestalKind: 'cyan_octagon',
    iconHex: 0x475569,
    accentHex: 0x34d399,
    score: 300,
    blastEnemy: 'ovape'
  }),
  [ITEM_TYPES.FIREMAN]: Object.freeze({
    id: ITEM_TYPES.FIREMAN,
    name: 'ファイヤーマン',
    shortLabel: 'FIRE MAN!',
    persistent: false,
    pedestalKind: 'cyan_octagon',
    iconHex: 0xfb923c,
    accentHex: 0xfef08a,
    score: 300,
    blastEnemy: 'pass'
  }),
  [ITEM_TYPES.PERFECT]: Object.freeze({
    id: ITEM_TYPES.PERFECT,
    name: 'パーフェクト',
    shortLabel: 'PERFECT!',
    persistent: false,
    pedestalKind: 'cyan_octagon',
    iconHex: 0xfde047,
    accentHex: 0xf472b6,
    score: 300,
    blastEnemy: 'pontan'
  })
});

/** 初代オマージュ：ソロ通常面限定のシークレットボーナス（隠れキャラ）6種種別 */
export const SECRET_TYPES = Object.freeze({
  B_MARK: 'b_mark',
  GODDESS: 'goddess',
  FIZZ_CAN: 'fizz_can',
  RETRO_PAD: 'retro_pad',
  DEV_STAR: 'dev_star',
  MASTER_CROWN: 'master_crown'
});

/** シークレットボーナス6種メタ定義（各ステージ1回限定・GRAVITYランキング適正レンジ） */
export const SECRET_META = Object.freeze({
  [SECRET_TYPES.B_MARK]: Object.freeze({
    id: SECRET_TYPES.B_MARK,
    name: 'B MARK',
    shortLabel: 'SECRET B MARK!',
    score: 500,
    iconHex: 0xef4444,
    accentHex: 0xfacc15
  }),
  [SECRET_TYPES.GODDESS]: Object.freeze({
    id: SECRET_TYPES.GODDESS,
    name: 'GODDESS',
    shortLabel: 'SECRET GODDESS!',
    score: 800,
    iconHex: 0xfacc15,
    accentHex: 0xfef08a
  }),
  [SECRET_TYPES.FIZZ_CAN]: Object.freeze({
    id: SECRET_TYPES.FIZZ_CAN,
    name: 'FIZZ CAN',
    shortLabel: 'SECRET FIZZ CAN!',
    score: 1000,
    iconHex: 0x38bdf8,
    accentHex: 0xe0f2fe
  }),
  [SECRET_TYPES.RETRO_PAD]: Object.freeze({
    id: SECRET_TYPES.RETRO_PAD,
    name: 'RETRO PAD',
    shortLabel: 'SECRET RETRO PAD!',
    score: 1500,
    iconHex: 0xef4444,
    accentHex: 0xf8fafc
  }),
  [SECRET_TYPES.DEV_STAR]: Object.freeze({
    id: SECRET_TYPES.DEV_STAR,
    name: 'DEV STAR',
    shortLabel: 'SECRET DEV STAR!',
    score: 2000,
    iconHex: 0xf59e0b,
    accentHex: 0xfde047
  }),
  [SECRET_TYPES.MASTER_CROWN]: Object.freeze({
    id: SECRET_TYPES.MASTER_CROWN,
    name: 'MASTER CROWN',
    shortLabel: 'SECRET CROWN!',
    score: 3000,
    iconHex: 0xf472b6,
    accentHex: 0xfef08a
  })
});

export const ENEMY_TYPES = Object.freeze({
  BALLOM: 'ballom',
  ONEAL: 'oneal',
  DAHL: 'dahl',
  MINVO: 'minvo',
  KONDORIA: 'kondoria',
  OVAPE: 'ovape',
  PASS: 'pass',
  PONTAN: 'pontan'
});

/** 壁通過敵の通常浮遊Y・レンガ進入時リフトアップY（埋もれ防止） */
export const ENEMY_BASE_FLOAT_Y = 0.16;
export const ENEMY_WALL_LIFT_Y = 0.42;

/** 全8種敵キャラクター定義（GRAVITYランキング向け10倍カーブ適正得点・行動AI＋かわいいマスコット造形） */
export const ENEMY_META = Object.freeze({
  [ENEMY_TYPES.BALLOM]: Object.freeze({
    id: ENEMY_TYPES.BALLOM,
    name: 'バロム',
    score: 100,
    speed: 1.75,
    wallPass: false,
    chaseLevel: 0,
    turnProb: 0.28,
    visualFamily: 'walker',
    bodyHex: 0xfb923c,
    accentHex: 0xfed7aa,
    scale: 0.88
  }),
  [ENEMY_TYPES.ONEAL]: Object.freeze({
    id: ENEMY_TYPES.ONEAL,
    name: 'オニール',
    score: 150,
    speed: 2.30,
    wallPass: false,
    chaseLevel: 1,
    turnProb: 0.42,
    visualFamily: 'walker',
    bodyHex: 0x38bdf8,
    accentHex: 0xbae6fd,
    scale: 0.88
  }),
  [ENEMY_TYPES.DAHL]: Object.freeze({
    id: ENEMY_TYPES.DAHL,
    name: 'ダル',
    score: 200,
    speed: 2.80,
    wallPass: false,
    chaseLevel: 0,
    turnProb: 0.12,
    visualFamily: 'walker',
    bodyHex: 0xf43f5e,
    accentHex: 0xfecdd3,
    scale: 0.88
  }),
  [ENEMY_TYPES.MINVO]: Object.freeze({
    id: ENEMY_TYPES.MINVO,
    name: 'ミンボー',
    score: 300,
    speed: 3.30,
    wallPass: false,
    chaseLevel: 2,
    turnProb: 0.55,
    visualFamily: 'walker',
    bodyHex: 0x10b981,
    accentHex: 0xa7f3d0,
    scale: 0.88
  }),
  [ENEMY_TYPES.KONDORIA]: Object.freeze({
    id: ENEMY_TYPES.KONDORIA,
    name: 'コンドリア',
    score: 400,
    speed: 1.25,
    wallPass: true,
    chaseLevel: 2,
    turnProb: 0.50,
    visualFamily: 'ghost',
    bodyHex: 0x2563eb,
    accentHex: 0x93c5fd,
    scale: 0.88
  }),
  [ENEMY_TYPES.OVAPE]: Object.freeze({
    id: ENEMY_TYPES.OVAPE,
    name: 'オバピー',
    score: 500,
    speed: 2.15,
    wallPass: true,
    chaseLevel: 0,
    turnProb: 0.40,
    visualFamily: 'ghost',
    bodyHex: 0xec4899,
    accentHex: 0xfbcfe8,
    scale: 0.88
  }),
  [ENEMY_TYPES.PASS]: Object.freeze({
    id: ENEMY_TYPES.PASS,
    name: 'パース',
    score: 700,
    speed: 3.60,
    wallPass: false,
    chaseLevel: 3,
    turnProb: 0.65,
    visualFamily: 'spiky',
    bodyHex: 0x9333ea,
    accentHex: 0xf43f5e,
    scale: 0.86
  }),
  [ENEMY_TYPES.PONTAN]: Object.freeze({
    id: ENEMY_TYPES.PONTAN,
    name: 'ポンタン',
    score: 1000,
    speed: 3.70,
    wallPass: true,
    chaseLevel: 3,
    turnProb: 0.72,
    visualFamily: 'fireball',
    bodyHex: 0xf97316,
    accentHex: 0xfde047,
    scale: 0.90
  })
});

/* ============================================================================
 * 7. ステージ進行・制限時間・余韻（Afterglow）・スコア倍率定数
 * ========================================================================== */

/** 全50面＋初代準拠ボーナス面出現タイミング（クリア後に突入するステージ番号） */
export const TOTAL_STAGES = 50;
export const BONUS_AFTER_STAGES = Object.freeze([5, 10, 15, 20, 25, 30, 35, 39, 44, 49]);

/** 制限時間（通常面 200秒・0秒でポンタン10体入れ替え／ボーナス面 30秒無敵） */
export const STAGE_TIME_LIMIT_SEC = 200;
export const BONUS_STAGE_TIME_SEC = 30;
export const PONTAN_TIMEOUT_COUNT = 10;
export const STAGE_READY_GRACE_SEC = 0.65;

/** 同時撃破・誘爆連鎖スコア倍率テーブル（1体目x1 → 2体目x2 → 3体目x3 → 4体目以降x4） */
export const CHAIN_KILL_MULTIPLIERS = Object.freeze([1, 2, 3, 4]);

/** ボーナス・クリア得点定数（GRAVITYランキング適正バランス） */
export const SCORE_VALUES = Object.freeze({
  ITEM_PICKUP: 300,
  NO_DAMAGE_BONUS: 300,
  TIME_BONUS_PER_SEC: 2,
  STAGE_CLEAR_BASE: 200,
  LOOP_CLEAR_BONUS: 5000
});

/** 余韻（Afterglow）時間定数（ms・メインループ visDt 駆動） */
export const AFTERGLOW_MISS_MS = 1600;
export const AFTERGLOW_GAMEOVER_MS = 2200;
export const AFTERGLOW_CLEAR_MS = 2800;
export const AFTERGLOW_BONUS_END_MS = 2000;
export const AFTERGLOW_ENDING_MS = 4500;

/** ボトムシートメニュー定型文8種＆弾幕クランプ上限（アプリB抽出） */
export const CHAT_QUICK_CHIPS = Object.freeze([
  'よろしく！',
  'ナイス！',
  'ありがとう！',
  'ごめんね！',
  'まってー！',
  'おつかれさま！',
  'ドンマイ！',
  'もう1回！'
]);
export const CHAT_MAX_CHARS = 15;
export const DANMAKU_NAME_MAX_CHARS = 8;

/* ============================================================================
 * 8. 環境判定（isInAppWebView vs hasAgentSDK の厳格分離：第2章 2.1準拠）
 * ========================================================================== */

export const PlatformDetector = (() => {
  const hasWindow = typeof window !== 'undefined';
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
  const hasAgentSDK = hasWindow && typeof window.AgentSDK !== 'undefined';
  const isGravityUA = /gravity/i.test(ua);
  const isIOS = /(iPhone|iPad|iPod)/i.test(ua);
  const isIOSWebView = isIOS && !/Safari\//i.test(ua);
  const isInAppWebView = hasAgentSDK || isGravityUA || isIOSWebView;
  return Object.freeze({ hasAgentSDK, isInAppWebView, isIOS });
})();

/* ============================================================================
 * 9. SafeStorage（iOS WebView localStorage 例外防護：第3章 3.3準拠）
 * ========================================================================== */

export const SafeStorage = {
  _mem: new Map(),

  /**
   * 値を安全に取得
   * @param {string} key
   * @param {string|null} fallback
   * @returns {string|null}
   */
  get(key, fallback = null) {
    try {
      const v = window.localStorage.getItem(key);
      return v !== null ? v : fallback;
    } catch (_err) {
      return this._mem.has(key) ? this._mem.get(key) : fallback;
    }
  },

  /**
   * 値を安全に保存
   * @param {string} key
   * @param {string|number} val
   */
  set(key, val) {
    const strVal = String(val);
    this._mem.set(key, strVal);
    try {
      window.localStorage.setItem(key, strVal);
    } catch (_err) {
      // プライベートモードや容量制限時はメモリフォールバックのみで継続
    }
  }
};

/* ============================================================================
 * 10. 安全文字列・数値・丸めユーティリティ（第3章・第5章・第7章準拠）
 * ========================================================================== */

/**
 * XSS完全防止用 HTML エスケープ
 * @param {unknown} str
 * @returns {string}
 */
export function escapeHTML(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * サロゲートペア・絵文字を壊さない安全な文字列切り詰め
 * @param {unknown} str
 * @param {number} maxLen
 * @returns {string}
 */
export function truncateEmojiSafe(str, maxLen) {
  const chars = Array.from(String(str ?? ''));
  if (chars.length <= maxLen) return chars.join('');
  return chars.slice(0, Math.max(0, maxLen)).join('');
}

/**
 * スコア表示フォーマット（9,999,999 まで単位なしの1の位フル表示・10,000,000 以上のみ桁溢れ防護の M 短縮表記）
 * @param {number} score
 * @param {boolean} padZero
 * @returns {string}
 */
export function formatScore(score, padZero = false) {
  const safe = Number.isFinite(score) ? Math.max(0, Math.floor(score)) : 0;
  if (safe >= 10000000) {
    return `${Math.floor(safe / 100000) / 10}M`;
  }
  if (padZero) {
    return String(safe).padStart(5, '0');
  }
  return safe.toLocaleString('en-US');
}

/**
 * NaN / Infinity を完全に遮断する有限数ガード
 * @param {number} value
 * @param {number} fallback
 * @returns {number}
 */
export function safeFinite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

/**
 * 数値クランプ（NaN防護付き）
 * @param {number} val
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
export function clamp(val, min, max) {
  if (!Number.isFinite(val)) return min;
  return val < min ? min : (val > max ? max : val);
}

/**
 * 線形補間
 * @param {number} a
 * @param {number} b
 * @param {number} t
 * @returns {number}
 */
export function lerp(a, b, t) {
  return a + (b - a) * clamp(t, 0, 1);
}

/** 純粋算術丸め（toFixed 文字列生成によるGC防止） */
export function round1(v) {
  return Math.round(v * 10) / 10;
}

export function round2(v) {
  return Math.round(v * 100) / 100;
}