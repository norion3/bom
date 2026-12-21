/**
 * stages.js
 * @version v2.7 (Solo Balance Ease: Near-Item Placement Stages 1-10 / Growth Item Rebalance / Roster Smoothing 4,5,14 - Phase E1)
 * @changes
 *   - ソロバランス優しめ調整（Phase E1）として、主アイテムの手前優先配置（近傍配置緩和）の対象を1周目1・2面から1周目1〜10面へ延長（補助アイテムの追加配置は従来どおり1・2面のみ・allowEarlySubItem 制御も維持）
 *   - 固定アイテム表 STAGE_FIXED_ITEMS の REMOTE 6件を成長アイテムへ差し替え（8面 REMOTE→BOMB / 13面 REMOTE→SPEED / 20面 REMOTE→FIRE / 22面 REMOTE→BOMB / 33面 REMOTE→SPEED / 41面 REMOTE→FIRE）：成長アイテム 16/50面→22/50面、SPEED 供給は 4面のみ→4・13・33面
 *   - 敵編成 STAGE_ENEMY_ROSTER の段差を最小限平滑化（敵総数は不変）：4面 ミンボー 2→1＆ダル 2→3 / 5面 オニール 4→3＆バロム 1 を復帰 / 14面 コンドリア 7→5＆オバピー 2 を追加
 *   - 上記以外の2周目以降・1周目11〜50面の主アイテム1個ランダム配置・ボーナス面 11x19 固定・マルチ6体＆10アイテム構成・ウォームストーン灰テーマ配色・縦3ゾーン分散スポーン・座標変換・209bit圧縮/復元・buildPressureSpiralCells() は v2.6 のまま 100% 維持
 *
 * @history
 *   - v2.6 (Phase B2): 1周目1・2面のミス再挑戦による2個目補助アイテムの過剰増殖を防止するため、generateStageLayout(options) へ任意の allowEarlySubItem（既定 true：options.allowEarlySubItem !== false）オプションを追加し、allowEarlySubItem が有効な場合のみ補助アイテム（1面 BOMB / 2面 FIRE）を配置するよう制御
 *   - v2.5 (Phase L1): ソロ通常面かつ1周目1・2面限定で、主アイテム（1面 FIRE / 2面 BOMB）の手前優先配置および補助アイテム（1面 BOMB / 2面 FIRE）の中盤追加配置（同時誤爆回避・段階フォールバック付き）を実装
 *   - v2.4 (Phase Q1): 全5テーマおよびボーナス面のソフトブロック色 brickHex を、ハード壁（クール青灰）と色温度＆明度で明確分離しつつ白飛びを解消するウォームストーン灰（0xb4b0a8 系）へ是正
 *   - v2.3 (Phase P2): 全5テーマおよびボーナス面のソフトブロック色 brickHex を真っ白系（0xdedad2 等）から落ち着いたクラシック・ライトグレー（0xc4c8ce 等）へ調整
 *   - v2.2 (Phase F2): 全50面 STAGE_ENEMY_ROSTER の初代FC公式データ100%忠実是正、ボーナス面 11x19 固定、ソロ 11x35 レンガ密度 0.28〜0.44＆扉上半分配置＆縦3ゾーン均等分散スポーン、マルチ6体最適化、getStageSecretType() を実装
 *   - v2.1 (Phase C2): 初代ボンバーマン忠実カラーテーマ刷新（深緑床・クール石柱・白灰レンガ）およびマルチ・サドンデス用決定論的螺旋座標配列ヘルパー buildPressureSpiralCells() を追加
 *   - v2.0 (Phase 2): 初代ボンバーマン忠実の全50面固定アイテム＆敵編成テーブル・全10箇所30秒無敵ボーナス面・Math.imul 決定論的縦型盤面生成（6マス安全保証/マルチ4隅安全保証）・グリッド⇔ワールド変換・209bit盤面圧縮/復元ヘルパーを実装
 *
 * Tier 1 基盤モジュール：全50面＋ボーナス面の静的定義・決定論的縦型盤面生成・グリッド座標ヘルパー
 */

import {
  GRID_COLS,
  SOLO_GRID_ROWS,
  MULTI_GRID_ROWS,
  TILE_SIZE,
  CELL_TYPE,
  ITEM_TYPES,
  SECRET_TYPES,
  ENEMY_TYPES,
  TOTAL_STAGES,
  BONUS_AFTER_STAGES,
  STAGE_TIME_LIMIT_SEC,
  BONUS_STAGE_TIME_SEC,
  clamp,
  safeFinite
} from './constants.js?v=1';

/* ============================================================================
 * 1. 決定論的疑似乱数生成器（Math.imul 厳密32bit LCG：第10章 10.1準拠）
 * ========================================================================== */

/**
 * シード値とステージ番号から全端末で100%一致する乱数列生成器を生成
 * @param {number} baseSeed
 * @param {number} saltA
 * @param {number} saltB
 * @returns {() => number} 0.0 以上 1.0 未満の浮動小数点数
 */
export function createDeterministicPRNG(baseSeed, saltA = 1, saltB = 1) {
  let s = (
    (Math.floor(safeFinite(baseSeed, 12345678)) >>> 0) ^
    Math.imul(Math.floor(safeFinite(saltA, 1)), 73856093) ^
    Math.imul(Math.floor(safeFinite(saltB, 1)), 19349663)
  ) >>> 0;
  if (s === 0) s = 12345678;
  return function nextRand() {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/* ============================================================================
 * 2. グリッド ⇔ 3D ワールド座標変換ヘルパー（純粋関数・ゼロアロケーション）
 * ========================================================================== */

/**
 * 列インデックス (0..cols-1) をワールド X 座標へ変換
 * @param {number} col
 * @param {number} [cols=GRID_COLS]
 * @returns {number}
 */
export function gridToWorldX(col, cols = GRID_COLS) {
  return (safeFinite(col, 0) - (cols - 1) * 0.5) * TILE_SIZE;
}

/**
 * 行インデックス (0..rows-1) をワールド Z 座標へ変換（row=0 が画面上端・奥側 -Z）
 * @param {number} row
 * @param {number} [rows=SOLO_GRID_ROWS]
 * @returns {number}
 */
export function gridToWorldZ(row, rows = SOLO_GRID_ROWS) {
  return (safeFinite(row, 0) - (rows - 1) * 0.5) * TILE_SIZE;
}

/**
 * ワールド X 座標を最寄り列インデックスへ逆変換
 * @param {number} wx
 * @param {number} [cols=GRID_COLS]
 * @returns {number}
 */
export function worldToGridCol(wx, cols = GRID_COLS) {
  return clamp(Math.round(safeFinite(wx, 0) / TILE_SIZE + (cols - 1) * 0.5), 0, cols - 1);
}

/**
 * ワールド Z 座標を最寄り行インデックスへ逆変換
 * @param {number} wz
 * @param {number} [rows=SOLO_GRID_ROWS]
 * @returns {number}
 */
export function worldToGridRow(wz, rows = SOLO_GRID_ROWS) {
  return clamp(Math.round(safeFinite(wz, 0) / TILE_SIZE + (rows - 1) * 0.5), 0, rows - 1);
}

/**
 * 2次元グリッド座標を1次元 Uint8Array インデックスへ変換
 * @param {number} col
 * @param {number} row
 * @param {number} [cols=GRID_COLS]
 * @returns {number}
 */
export function gridIndex(col, row, cols = GRID_COLS) {
  return row * cols + col;
}

/**
 * 指定マスが固定ハードウォール（外周壁または内側格子柱）かを純粋判定
 * @param {number} col
 * @param {number} row
 * @param {number} [cols=GRID_COLS]
 * @param {number} [rows=SOLO_GRID_ROWS]
 * @returns {boolean}
 */
export function isHardWallCell(col, row, cols = GRID_COLS, rows = SOLO_GRID_ROWS) {
  if (col <= 0 || col >= cols - 1 || row <= 0 || row >= rows - 1) return true;
  return (col % 2 === 0) && (row % 2 === 0);
}

/* ============================================================================
 * 3. 初代ボンバーマン忠実：全50面固定アイテム ＆ 隠れボーナス6種 ＆ 公式敵編成テーブル
 * ========================================================================== */

const I = ITEM_TYPES;
const E = ENEMY_TYPES;

/**
 * 初代FC版準拠を基礎に v2.7 ソロバランス調整で REMOTE 6件を成長アイテムへ差し替え：
 * ステージ 1〜50（インデックス 0〜49）の固定パワーアップパネル一覧
 * - 火力(7面): 1, 7, 15, 20, 27, 38, 41
 * - 爆弾(12面): 2, 5, 6, 8, 11, 12, 17, 19, 22, 23, 28, 32
 * - リモコン(6面): 3, 24, 29, 37, 44, 48
 * - スピード(3面): 4, 13, 33
 * - 爆弾通過(8面): 9, 14, 18, 21, 25, 35, 43, 47
 * - 壁通過(6面): 10, 16, 31, 39, 42, 46
 * - パーフェクト(5面): 26, 34, 40, 45, 50
 * - ファイヤーマン(3面): 30, 36, 49
 */
export const STAGE_FIXED_ITEMS = Object.freeze([
  I.FIRE,     I.BOMB,     I.REMOTE,   I.SPEED,    I.BOMB,      // 1..5
  I.BOMB,     I.FIRE,     I.BOMB,     I.BOMBPASS, I.WALLPASS,  // 6..10
  I.BOMB,     I.BOMB,     I.SPEED,    I.BOMBPASS, I.FIRE,      // 11..15
  I.WALLPASS, I.BOMB,     I.BOMBPASS, I.BOMB,     I.FIRE,      // 16..20
  I.BOMBPASS, I.BOMB,     I.BOMB,     I.REMOTE,   I.BOMBPASS,  // 21..25
  I.PERFECT,  I.FIRE,     I.BOMB,     I.REMOTE,   I.FIREMAN,   // 26..30
  I.WALLPASS, I.BOMB,     I.SPEED,    I.PERFECT,  I.BOMBPASS,  // 31..35
  I.FIREMAN,  I.REMOTE,   I.FIRE,     I.WALLPASS, I.PERFECT,   // 36..40
  I.FIRE,     I.WALLPASS, I.BOMBPASS, I.REMOTE,   I.PERFECT,   // 41..45
  I.WALLPASS, I.BOMBPASS, I.REMOTE,   I.FIREMAN,  I.PERFECT    // 46..50
]);

/**
 * ステージ番号（mod 6）に対応する初代オマージュ・シークレットボーナス6種テーブル
 * - 1, 7, 13.. (mod 6 === 1): GODDESS
 * - 2, 8, 14.. (mod 6 === 2): DEV_STAR
 * - 3, 9, 15.. (mod 6 === 3): RETRO_PAD
 * - 4, 10, 16.. (mod 6 === 4): FIZZ_CAN
 * - 5, 11, 17.. (mod 6 === 5): MASTER_CROWN
 * - 6, 12, 18.. (mod 6 === 0): B_MARK
 */
const SECRET_STAGE_ROTATION = Object.freeze([
  SECRET_TYPES.B_MARK,       // mod 6 === 0 (6, 12, 18...)
  SECRET_TYPES.GODDESS,      // mod 6 === 1 (1, 7, 13...)
  SECRET_TYPES.DEV_STAR,     // mod 6 === 2 (2, 8, 14...)
  SECRET_TYPES.RETRO_PAD,    // mod 6 === 3 (3, 9, 15...)
  SECRET_TYPES.FIZZ_CAN,     // mod 6 === 4 (4, 10, 16...)
  SECRET_TYPES.MASTER_CROWN  // mod 6 === 5 (5, 11, 17...)
]);

/**
 * 指定ステージ番号（1..50）に割り当てられたシークレットボーナス種別を返す
 * @param {number} stageNum 1..50
 * @returns {string} SECRET_TYPES のいずれか
 */
export function getStageSecretType(stageNum) {
  const safeNum = clamp(Math.floor(safeFinite(stageNum, 1)), 1, TOTAL_STAGES);
  return SECRET_STAGE_ROTATION[safeNum % 6] || SECRET_TYPES.GODDESS;
}

/**
 * ステージ1〜50の敵編成テーブル（初代FC版公式ROMデータ準拠。
 * v2.7 で 4・5・14面のみ段差平滑化のため内訳を入替（敵総数は不変））
 * 各エントリは [enemyType, count] ペア配列
 */
const STAGE_ENEMY_ROSTER = Object.freeze([
  [[E.BALLOM, 6]],                                                               // 1 (6)
  [[E.BALLOM, 3], [E.ONEAL, 3]],                                                 // 2 (6)
  [[E.BALLOM, 2], [E.ONEAL, 2], [E.DAHL, 2]],                                    // 3 (6)
  [[E.BALLOM, 1], [E.ONEAL, 1], [E.DAHL, 3], [E.MINVO, 1]],                      // 4 (6) ※v2.7: ミンボー 2→1・ダル 2→3
  [[E.BALLOM, 1], [E.ONEAL, 3], [E.DAHL, 3]],                                     // 5 (7) ※v2.7: オニール 4→3・バロム 1 復帰
  [[E.ONEAL, 2], [E.DAHL, 3], [E.MINVO, 2]],                                     // 6 (7)
  [[E.ONEAL, 2], [E.DAHL, 3], [E.OVAPE, 2]],                                     // 7 (7)
  [[E.ONEAL, 1], [E.DAHL, 2], [E.MINVO, 4]],                                     // 8 (7)
  [[E.ONEAL, 1], [E.DAHL, 1], [E.MINVO, 4], [E.OVAPE, 1]],                       // 9 (7)
  [[E.ONEAL, 1], [E.DAHL, 1], [E.MINVO, 1], [E.KONDORIA, 1], [E.OVAPE, 3]],      // 10 (7)
  [[E.ONEAL, 1], [E.DAHL, 2], [E.MINVO, 3], [E.KONDORIA, 1], [E.OVAPE, 1]],      // 11 (8)
  [[E.ONEAL, 1], [E.DAHL, 1], [E.MINVO, 1], [E.KONDORIA, 1], [E.OVAPE, 4]],      // 12 (8)
  [[E.DAHL, 3], [E.MINVO, 3], [E.OVAPE, 3]],                                     // 13 (9)
  [[E.KONDORIA, 5], [E.OVAPE, 2], [E.PASS, 1]],                                  // 14 (8) ※v2.7: コンドリア 7→5・オバピー 2 追加
  [[E.DAHL, 1], [E.MINVO, 3], [E.OVAPE, 3], [E.PASS, 1]],                        // 15 (8)
  [[E.MINVO, 3], [E.OVAPE, 4], [E.PASS, 1]],                                     // 16 (8)
  [[E.DAHL, 5], [E.OVAPE, 2], [E.PASS, 1]],                                      // 17 (8)
  [[E.BALLOM, 3], [E.ONEAL, 3], [E.PASS, 2]],                                    // 18 (8)
  [[E.BALLOM, 1], [E.ONEAL, 1], [E.DAHL, 3], [E.KONDORIA, 1], [E.PASS, 2]],      // 19 (8)
  [[E.ONEAL, 1], [E.DAHL, 1], [E.MINVO, 1], [E.KONDORIA, 1], [E.OVAPE, 2], [E.PASS, 2]], // 20 (8)
  [[E.KONDORIA, 3], [E.OVAPE, 4], [E.PASS, 2]],                                  // 21 (9)
  [[E.DAHL, 4], [E.MINVO, 3], [E.OVAPE, 1], [E.PASS, 1]],                        // 22 (9)
  [[E.DAHL, 2], [E.MINVO, 2], [E.KONDORIA, 2], [E.OVAPE, 2], [E.PASS, 1]],       // 23 (9)
  [[E.DAHL, 1], [E.MINVO, 1], [E.KONDORIA, 2], [E.OVAPE, 4], [E.PASS, 1]],       // 24 (9)
  [[E.ONEAL, 2], [E.DAHL, 1], [E.MINVO, 1], [E.KONDORIA, 2], [E.OVAPE, 2], [E.PASS, 1]], // 25 (9)
  [[E.BALLOM, 1], [E.ONEAL, 1], [E.DAHL, 1], [E.MINVO, 1], [E.KONDORIA, 1], [E.OVAPE, 2], [E.PASS, 1]], // 26 (8)
  [[E.BALLOM, 1], [E.ONEAL, 1], [E.KONDORIA, 1], [E.OVAPE, 5], [E.PASS, 1]],     // 27 (9)
  [[E.ONEAL, 1], [E.DAHL, 3], [E.MINVO, 3], [E.OVAPE, 1], [E.PASS, 1]],          // 28 (9)
  [[E.KONDORIA, 5], [E.OVAPE, 2], [E.PASS, 2]],                                  // 29 (9)
  [[E.DAHL, 3], [E.MINVO, 2], [E.KONDORIA, 2], [E.OVAPE, 1], [E.PASS, 1]],       // 30 (9)
  [[E.ONEAL, 2], [E.DAHL, 2], [E.MINVO, 2], [E.KONDORIA, 2], [E.OVAPE, 2]],      // 31 (10)
  [[E.ONEAL, 1], [E.DAHL, 1], [E.MINVO, 3], [E.OVAPE, 4], [E.PASS, 1]],          // 32 (10)
  [[E.DAHL, 2], [E.MINVO, 2], [E.KONDORIA, 1], [E.OVAPE, 3], [E.PASS, 2]],       // 33 (10)
  [[E.DAHL, 2], [E.MINVO, 3], [E.OVAPE, 3], [E.PASS, 2]],                        // 34 (10)
  [[E.DAHL, 2], [E.MINVO, 1], [E.KONDORIA, 1], [E.OVAPE, 3], [E.PASS, 2]],       // 35 (9)
  [[E.DAHL, 2], [E.MINVO, 2], [E.OVAPE, 3], [E.PASS, 3]],                        // 36 (10)
  [[E.DAHL, 2], [E.MINVO, 1], [E.KONDORIA, 1], [E.OVAPE, 3], [E.PASS, 3]],       // 37 (10)
  [[E.DAHL, 2], [E.MINVO, 2], [E.OVAPE, 3], [E.PASS, 3]],                        // 38 (10)
  [[E.DAHL, 1], [E.MINVO, 1], [E.KONDORIA, 2], [E.OVAPE, 2], [E.PASS, 4]],       // 39 (10)
  [[E.DAHL, 1], [E.MINVO, 2], [E.OVAPE, 3], [E.PASS, 4]],                        // 40 (10)
  [[E.DAHL, 1], [E.MINVO, 1], [E.KONDORIA, 1], [E.OVAPE, 3], [E.PASS, 4]],       // 41 (10)
  [[E.MINVO, 1], [E.KONDORIA, 1], [E.OVAPE, 3], [E.PASS, 5]],                    // 42 (10)
  [[E.MINVO, 1], [E.KONDORIA, 1], [E.OVAPE, 2], [E.PASS, 6]],                    // 43 (10)
  [[E.MINVO, 1], [E.KONDORIA, 1], [E.OVAPE, 2], [E.PASS, 6]],                    // 44 (10)
  [[E.KONDORIA, 2], [E.OVAPE, 2], [E.PASS, 6]],                                  // 45 (10)
  [[E.KONDORIA, 2], [E.OVAPE, 2], [E.PASS, 6]],                                  // 46 (10)
  [[E.KONDORIA, 2], [E.OVAPE, 2], [E.PASS, 6]],                                  // 47 (10)
  [[E.KONDORIA, 1], [E.OVAPE, 2], [E.PASS, 6], [E.PONTAN, 1]],                   // 48 (10)
  [[E.KONDORIA, 2], [E.OVAPE, 1], [E.PASS, 6], [E.PONTAN, 1]],                   // 49 (10)
  [[E.KONDORIA, 2], [E.OVAPE, 1], [E.PASS, 5], [E.PONTAN, 2]]                    // 50 (10)
]);

/** 10面ごとのテーマ背景＆床色パレット（クール青灰ハード壁 × 白飛び解消ウォームストーン灰レンガの4重識別） */
const STAGE_THEMES = Object.freeze([
  Object.freeze({ name: 'GREEN FIELD',   bgHex: 0x09240b, floorA: 0x166e1a, floorB: 0x125e16, wallHex: 0x9ea8b4, brickHex: 0xb4b0a8 }), // 1..10 & マルチ基本
  Object.freeze({ name: 'BLUE FACTORY',  bgHex: 0x0a1628, floorA: 0x183a63, floorB: 0x133054, wallHex: 0x9aa6b5, brickHex: 0xb0aea8 }), // 11..20
  Object.freeze({ name: 'AMBER RUINS',   bgHex: 0x17120a, floorA: 0x3f2e18, floorB: 0x342513, wallHex: 0x9aa2aa, brickHex: 0xb8b1a4 }), // 21..30
  Object.freeze({ name: 'PURPLE CRYPT',  bgHex: 0x140e24, floorA: 0x2c1d4f, floorB: 0x231640, wallHex: 0x9ca0b4, brickHex: 0xb3aeb2 }), // 31..40
  Object.freeze({ name: 'CRIMSON CORE',  bgHex: 0x1e0b11, floorA: 0x471725, floorB: 0x39121d, wallHex: 0xa09aa4, brickHex: 0xb7afa8 })  // 41..50
]);

/** ボーナス面専用テーマ（高揚感のあるロイヤルパープル床×ウォームストーン灰レンガ） */
const BONUS_THEME = Object.freeze({
  name: 'BONUS STAGE',
  bgHex: 0x160e2e,
  floorA: 0x2e2a78,
  floorB: 0x242063,
  wallHex: 0xa3aebc,
  brickHex: 0xb6b2aa
});

/* ============================================================================
 * 4. ボーナス面定義（5/10/15/20/25/30/35/39/44/49面クリア後の10箇所・全8種）
 * ========================================================================== */

export const BONUS_STAGE_DEFS = Object.freeze([
  Object.freeze({ afterStage:  5, enemyType: E.BALLOM,   maxAlive: 8, title: 'BONUS B05 · BALLOM'   }),
  Object.freeze({ afterStage: 10, enemyType: E.ONEAL,    maxAlive: 8, title: 'BONUS B10 · ONEAL'    }),
  Object.freeze({ afterStage: 15, enemyType: E.DAHL,     maxAlive: 8, title: 'BONUS B15 · DAHL'     }),
  Object.freeze({ afterStage: 20, enemyType: E.MINVO,    maxAlive: 8, title: 'BONUS B20 · MINVO'    }),
  Object.freeze({ afterStage: 25, enemyType: E.KONDORIA, maxAlive: 8, title: 'BONUS B25 · KONDORIA' }),
  Object.freeze({ afterStage: 30, enemyType: E.OVAPE,    maxAlive: 8, title: 'BONUS B30 · OVAPE'    }),
  Object.freeze({ afterStage: 35, enemyType: E.PASS,     maxAlive: 8, title: 'BONUS B35 · PASS'     }),
  Object.freeze({ afterStage: 39, enemyType: E.PONTAN,   maxAlive: 8, title: 'BONUS B39 · PONTAN'   }),
  Object.freeze({ afterStage: 44, enemyType: E.PONTAN,   maxAlive: 8, title: 'BONUS B44 · PONTAN'   }),
  Object.freeze({ afterStage: 49, enemyType: E.PONTAN,   maxAlive: 8, title: 'BONUS B49 · PONTAN'   })
]);

/**
 * 指定ステージ番号（1..50）クリア後にボーナス面が存在するか判定し、あれば定義を返す
 * @param {number} clearedStageNum 1..50
 * @returns {object|null}
 */
export function getBonusStageAfter(clearedStageNum) {
  const num = Math.floor(safeFinite(clearedStageNum, 0));
  if (!BONUS_AFTER_STAGES.includes(num)) return null;
  for (let i = 0; i < BONUS_STAGE_DEFS.length; i++) {
    if (BONUS_STAGE_DEFS[i].afterStage === num) {
      return BONUS_STAGE_DEFS[i];
    }
  }
  return null;
}

/**
 * ステージ番号（1..50）から通常ステージ定義オブジェクトを取得
 * @param {number} stageNum 1..50
 * @returns {object}
 */
export function getStageDef(stageNum) {
  const safeNum = clamp(Math.floor(safeFinite(stageNum, 1)), 1, TOTAL_STAGES);
  const idx = safeNum - 1;
  const themeIdx = clamp(Math.floor(idx / 10), 0, STAGE_THEMES.length - 1);
  // 11x35 縦長迷路（233通路セル）向け最適ソフトレンガ密度：1面 0.28（約64個）→ 50面 0.44（約100個）
  const brickDensity = clamp(0.28 + (idx / Math.max(1, TOTAL_STAGES - 1)) * 0.16, 0.28, 0.44);

  return Object.freeze({
    stageNum: safeNum,
    isBonus: false,
    code: `ST ${String(safeNum).padStart(2, '0')}`,
    title: `STAGE ${safeNum}`,
    itemType: STAGE_FIXED_ITEMS[idx] || I.FIRE,
    secretType: getStageSecretType(safeNum),
    enemies: STAGE_ENEMY_ROSTER[idx] || STAGE_ENEMY_ROSTER[0],
    brickDensity,
    timeLimitSec: STAGE_TIME_LIMIT_SEC,
    theme: STAGE_THEMES[themeIdx]
  });
}

/**
 * ボーナス面用のステージ定義オブジェクトを構築（デバッグ選択＆通常クリア遷移共通）
 * @param {number} afterStageNum 5,10,15,20,25,30,35,39,44,49 のいずれか
 * @returns {object}
 */
export function getBonusStageDef(afterStageNum) {
  const found = getBonusStageAfter(afterStageNum) || BONUS_STAGE_DEFS[0];
  return Object.freeze({
    stageNum: found.afterStage,
    afterStage: found.afterStage,
    isBonus: true,
    code: `BONUS ${String(found.afterStage).padStart(2, '0')}`,
    title: found.title,
    itemType: null,
    secretType: null,
    bonusEnemyType: found.enemyType,
    bonusMaxAlive: found.maxAlive,
    enemies: Object.freeze([Object.freeze([found.enemyType, found.maxAlive])]),
    brickDensity: 0,
    timeLimitSec: BONUS_STAGE_TIME_SEC,
    theme: BONUS_THEME
  });
}

/* ============================================================================
 * 5. 安全スタート領域 ＆ 決定論的縦型盤面生成（generateStageLayout）
 * ========================================================================== */

/**
 * ソロプレイ用 6マス安全領域判定（下部左端 (1, rows-2) から柱 (2, rows-3) を回り込める6マス保証）
 * 開幕1手目で火力1〜5の全条件において回避不能な詰みを 0% 化
 * @param {number} col
 * @param {number} row
 * @param {number} rows
 * @returns {boolean}
 */
function isSoloSafeStartCell(col, row, rows) {
  const startRow = rows - 2;
  if (row === startRow && (col === 1 || col === 2 || col === 3)) return true;
  if (row === startRow - 1 && (col === 1 || col === 3)) return true;
  if (row === startRow - 2 && col === 1) return true;
  return false;
}

/**
 * マルチプレイ用 4隅 L字3マス安全領域判定（Stage B 拡張対応）
 * @param {number} col
 * @param {number} row
 * @param {number} cols
 * @param {number} rows
 * @returns {boolean}
 */
function isMultiSafeStartCell(col, row, cols, rows) {
  const maxC = cols - 2;
  const maxR = rows - 2;
  // 左下 (Slot 0)
  if ((col === 1 && row === maxR) || (col === 2 && row === maxR) || (col === 1 && row === maxR - 1)) return true;
  // 右下 (Slot 1)
  if ((col === maxC && row === maxR) || (col === maxC - 1 && row === maxR) || (col === maxC && row === maxR - 1)) return true;
  // 左上 (Slot 2)
  if ((col === 1 && row === 1) || (col === 2 && row === 1) || (col === 1 && row === 2)) return true;
  // 右上 (Slot 3)
  if ((col === maxC && row === 1) || (col === maxC - 1 && row === 1) || (col === maxC && row === 2)) return true;
  return false;
}

/**
 * 決定論的 PRNG を用いて Fisher-Yates シャッフル（インプレース）
 * @template T
 * @param {T[]} arr
 * @param {() => number} rand
 */
function shuffleWithPRNG(arr, rand) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
}

/**
 * 複数段階の候補プール配列から最初に非空となるプールを選び、決定論的 PRNG で1要素を返す
 * @template T
 * @param {T[][]} tiers
 * @param {() => number} rand
 * @returns {T|null}
 */
function pickFromTieredPools(tiers, rand) {
  for (let i = 0; i < tiers.length; i++) {
    const pool = tiers[i];
    if (pool && pool.length > 0) {
      return pool[Math.floor(rand() * pool.length)];
    }
  }
  return null;
}

/**
 * ソロ／マルチ／ボーナス面の盤面レイアウトを決定論的に一括生成する
 * @param {{
 *   mode?: 'solo'|'multi',
 *   stageNum?: number,
 *   isBonus?: boolean,
 *   worldSeed?: number,
 *   loopNum?: number,
 *   allowEarlySubItem?: boolean
 * }} options
 * @returns {{
 *   mode: 'solo'|'multi',
 *   cols: number,
 *   rows: number,
 *   stageDef: object,
 *   seed: number,
 *   grid: Uint8Array,
 *   playerSpawns: Array<{slot: number, col: number, row: number}>,
 *   door: {col: number, row: number}|null,
 *   hiddenItems: Array<{col: number, row: number, type: string}>,
 *   enemySpawns: Array<{type: string, col: number, row: number}>
 * }}
 */
export function generateStageLayout(options = {}) {
  const mode = options.mode === 'multi' ? 'multi' : 'solo';
  const isBonus = mode === 'solo' && Boolean(options.isBonus);
  const stageNum = clamp(Math.floor(safeFinite(options.stageNum, 1)), 1, TOTAL_STAGES);
  const loopNum = Math.max(1, Math.floor(safeFinite(options.loopNum, 1)));
  const seed = Math.floor(safeFinite(options.worldSeed, 12345678)) >>> 0;
  const allowEarlySubItem = options.allowEarlySubItem !== false;

  const cols = GRID_COLS;
  // マルチ対戦および30秒ボーナス面は濃密アリーナ 11x19 固定、通常ソロ面は初代同等面積の 11x35 縦長迷路
  const rows = (mode === 'multi' || isBonus) ? MULTI_GRID_ROWS : SOLO_GRID_ROWS;
  const stageDef = isBonus ? getBonusStageDef(stageNum) : getStageDef(stageNum);

  const rand = createDeterministicPRNG(seed, stageNum + (isBonus ? 100 : 0), loopNum + (mode === 'multi' ? 50 : 0));
  const grid = new Uint8Array(cols * rows);

  // 1) 外壁・格子柱ハードウォール配置 ＆ 候補マス収集
  const brickCandidates = [];
  const emptyCells = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      if (isHardWallCell(c, r, cols, rows)) {
        grid[idx] = CELL_TYPE.HARD_WALL;
        continue;
      }

      const isSafe = mode === 'multi'
        ? isMultiSafeStartCell(c, r, cols, rows)
        : isSoloSafeStartCell(c, r, rows);

      if (isSafe) {
        grid[idx] = CELL_TYPE.EMPTY;
      } else {
        brickCandidates.push({ col: c, row: r, idx });
      }
    }
  }

  // 2) ソフトブロック（破壊可能レンガ）配置
  const placedBricks = [];
  if (!isBonus) {
    const density = mode === 'multi' ? 0.56 : stageDef.brickDensity;
    shuffleWithPRNG(brickCandidates, rand);
    const minBricks = mode === 'multi' ? 16 : 6;
    const targetBricks = Math.max(minBricks, Math.round(brickCandidates.length * density));

    for (let i = 0; i < brickCandidates.length; i++) {
      const cell = brickCandidates[i];
      if (i < targetBricks) {
        grid[cell.idx] = CELL_TYPE.SOFT_BRICK;
        placedBricks.push(cell);
      } else {
        grid[cell.idx] = CELL_TYPE.EMPTY;
        emptyCells.push(cell);
      }
    }
  } else {
    // ボーナス面：ソフトブロック 0 個、全非柱マスが通行可能
    for (let i = 0; i < brickCandidates.length; i++) {
      const cell = brickCandidates[i];
      grid[cell.idx] = CELL_TYPE.EMPTY;
      emptyCells.push(cell);
    }
  }

  // 3) プレイヤー初期スポーン座標
  const playerSpawns = mode === 'multi'
    ? [
        { slot: 0, col: 1,        row: rows - 2 },
        { slot: 1, col: cols - 2, row: rows - 2 },
        { slot: 2, col: 1,        row: 1 },
        { slot: 3, col: cols - 2, row: 1 }
      ]
    : [
        { slot: 0, col: 1, row: rows - 2 }
      ];

  // 4) 出口の扉 ＆ 隠しアイテム配置
  let door = null;
  const hiddenItems = [];

  if (!isBonus && placedBricks.length >= 2) {
    if (mode === 'solo') {
      // ソロ：11x35 縦スクロール探索のワクワク感を最大化するため、扉は上半分（row <= rows * 0.52）から優先選出
      const upperCutoff = Math.floor(rows * 0.52);
      const upperBricks = placedBricks.filter((b) => b.row <= upperCutoff);
      const doorPool = upperBricks.length > 0 ? upperBricks : placedBricks;
      const doorCell = doorPool[Math.floor(rand() * doorPool.length)];
      door = { col: doorCell.col, row: doorCell.row };

      // 扉以外のレンガからステージ固定アイテムを隠す
      const itemPool = placedBricks.filter((b) => b.idx !== doorCell.idx);
      // v2.7: 主アイテムの手前優先配置（近傍配置緩和）は1周目1〜10面へ延長。補助アイテム追加配置は従来どおり1・2面のみ
      const isNearPlacementStage = (loopNum === 1 && stageNum >= 1 && stageNum <= 10);
      const isEarlyRelaxStage = (loopNum === 1 && (stageNum === 1 || stageNum === 2));

      if (itemPool.length > 0 && stageDef.itemType) {
        if (isNearPlacementStage) {
          // 1周目1〜10面：ライトユーザー向け取得率緩和（手前主アイテム＋1・2面のみ条件付き中盤補助アイテム）
          const startCol = playerSpawns[0].col;
          const startRow = playerSpawns[0].row;
          const distFromStart = (b) => Math.abs(b.col - startCol) + Math.abs(b.row - startRow);
          const distFromDoor = (b) => Math.abs(b.col - doorCell.col) + Math.abs(b.row - doorCell.row);

          // ① 主アイテム（1面 FIRE / 2面 BOMB）：スタート近傍のソフトレンガへ優先配置（3段階フォールバック）
          const mainTier1 = itemPool.filter((b) => {
            const d = distFromStart(b);
            return d >= 3 && d <= 6 && b.row >= 26;
          });
          const mainTier2 = itemPool.filter((b) => {
            const d = distFromStart(b);
            return d >= 3 && d <= 9 && b.row >= 23;
          });
          const mainItemCell = pickFromTieredPools([mainTier1, mainTier2, itemPool], rand);
          if (mainItemCell) {
            hiddenItems.push({ col: mainItemCell.col, row: mainItemCell.row, type: stageDef.itemType });

            // ② 補助アイテム（1面 BOMB / 2面 FIRE）：1・2面限定かつ allowEarlySubItem 有効時のみ中盤ソフトレンガへ追加配置（ミス再挑戦時の過剰増殖防止＆同時誤爆回避）
            if (isEarlyRelaxStage && allowEarlySubItem) {
              const subItemType = stageNum === 1 ? I.BOMB : I.FIRE;
              const subPool = itemPool.filter((b) => b.idx !== mainItemCell.idx);
              if (subPool.length > 0) {
                const distFromMain = (b) => Math.abs(b.col - mainItemCell.col) + Math.abs(b.row - mainItemCell.row);
                const notSameLineAsMain = (b) => b.col !== mainItemCell.col && b.row !== mainItemCell.row;

                const subTier1 = subPool.filter((b) => {
                  const ds = distFromStart(b);
                  return (
                    ds >= 7 && ds <= 14 &&
                    b.row >= 18 && b.row <= 28 &&
                    distFromMain(b) >= 5 &&
                    notSameLineAsMain(b) &&
                    distFromDoor(b) >= 3
                  );
                });
                const subTier2 = subPool.filter((b) => {
                  const ds = distFromStart(b);
                  return (
                    ds >= 6 && ds <= 18 &&
                    b.row >= 14 && b.row <= 30 &&
                    distFromMain(b) >= 4 &&
                    notSameLineAsMain(b) &&
                    distFromDoor(b) >= 2
                  );
                });
                const subTier3 = subPool.filter((b) => distFromMain(b) >= 3 && notSameLineAsMain(b));
                const subItemCell = pickFromTieredPools([subTier1, subTier2, subTier3, subPool], rand);
                if (subItemCell) {
                  hiddenItems.push({ col: subItemCell.col, row: subItemCell.row, type: subItemType });
                }
              }
            }
          }
        } else {
          // 1周目11〜50面・2周目以降：従来通りの1個ランダム配置（100%無変更）
          const itemCell = itemPool[Math.floor(rand() * itemPool.length)];
          hiddenItems.push({ col: itemCell.col, row: itemCell.row, type: stageDef.itemType });
        }
      }
    } else {
      // マルチ（Stage B）：扉なし、火力/爆弾/スピード/リモコン等を均等バランスで10個隠す
      const multiItemBag = [
        I.FIRE, I.FIRE, I.FIRE,
        I.BOMB, I.BOMB, I.BOMB,
        I.SPEED, I.SPEED,
        I.REMOTE, I.BOMBPASS
      ];
      const shuffledBricks = placedBricks.slice();
      shuffleWithPRNG(shuffledBricks, rand);
      const count = Math.min(multiItemBag.length, shuffledBricks.length);
      for (let i = 0; i < count; i++) {
        hiddenItems.push({
          col: shuffledBricks[i].col,
          row: shuffledBricks[i].row,
          type: multiItemBag[i]
        });
      }
    }
  }

  // 5) 敵キャラクター初期スポーン配置（マルチ6体最適化・ソロ 11x35 縦3ゾーン均等分散＆距離6以上優先）
  const enemySpawns = [];
  const roster = mode === 'multi'
    ? [[E.BALLOM, 2], [E.ONEAL, 2], [E.DAHL, 1], [E.MINVO, 1]]
    : stageDef.enemies;

  const flatEnemyTypes = [];
  for (let i = 0; i < roster.length; i++) {
    const [eType, count] = roster[i];
    for (let k = 0; k < count; k++) {
      flatEnemyTypes.push(eType);
    }
  }

  const distToNearestPlayer = (c, r) => {
    let best = Infinity;
    for (let p = 0; p < playerSpawns.length; p++) {
      const d = Math.abs(c - playerSpawns[p].col) + Math.abs(r - playerSpawns[p].row);
      if (d < best) best = d;
    }
    return best;
  };

  shuffleWithPRNG(emptyCells, rand);
  const usedCellIdx = new Set();

  const useThreeZones = (mode === 'solo' && !isBonus && rows >= 30);
  const zoneCut1 = Math.floor(rows / 3);
  const zoneCut2 = Math.floor((rows * 2) / 3);
  const getRowZone = (r) => (r <= zoneCut1 ? 0 : (r <= zoneCut2 ? 1 : 2));

  // 縦3ゾーン優先＋距離閾値段階緩和（ソロ 11x35: 6→5→4→3→2 / マルチ＆ボーナス: 5→4→3→2）
  const pickSpawnCell = (preferredZone) => {
    const thresholds = useThreeZones ? [6, 5, 4, 3, 2] : [5, 4, 3, 2];

    if (useThreeZones && preferredZone >= 0) {
      for (let t = 0; t < thresholds.length; t++) {
        const minD = thresholds[t];
        for (let i = 0; i < emptyCells.length; i++) {
          const cell = emptyCells[i];
          if (usedCellIdx.has(cell.idx)) continue;
          if (getRowZone(cell.row) !== preferredZone) continue;
          if (distToNearestPlayer(cell.col, cell.row) >= minD) {
            usedCellIdx.add(cell.idx);
            return cell;
          }
        }
      }
    }

    for (let t = 0; t < thresholds.length; t++) {
      const minD = thresholds[t];
      for (let i = 0; i < emptyCells.length; i++) {
        const cell = emptyCells[i];
        if (usedCellIdx.has(cell.idx)) continue;
        if (distToNearestPlayer(cell.col, cell.row) >= minD) {
          usedCellIdx.add(cell.idx);
          return cell;
        }
      }
    }

    // 極端な高密度時は未使用空きマスから選定
    for (let i = 0; i < emptyCells.length; i++) {
      const cell = emptyCells[i];
      if (!usedCellIdx.has(cell.idx)) {
        usedCellIdx.add(cell.idx);
        return cell;
      }
    }
    return emptyCells[0] || { col: cols - 2, row: 1 };
  };

  for (let i = 0; i < flatEnemyTypes.length; i++) {
    const preferredZone = useThreeZones ? (i % 3) : -1;
    const cell = pickSpawnCell(preferredZone);
    enemySpawns.push({
      type: flatEnemyTypes[i],
      col: cell.col,
      row: cell.row
    });
  }

  return {
    mode,
    cols,
    rows,
    stageDef,
    seed,
    grid,
    playerSpawns,
    door,
    hiddenItems,
    enemySpawns
  };
}

/* ============================================================================
 * 6. 209bit 盤面ソフトブロック圧縮・復元ヘルパー（Stage B Late Join 同期用）
 * ========================================================================== */

/**
 * 盤面上の非ハードウォール全マスのソフトブロック存在状態を 32bit 整数配列へ圧縮
 * （11x19 盤面で最大 121bit = Uint32×4、11x35 盤面で最大 233bit = Uint32×8）
 * @param {Uint8Array} grid
 * @param {number} cols
 * @param {number} rows
 * @returns {number[]}
 */
export function packSoftBricksToBitMask(grid, cols, rows) {
  const words = [];
  let bitPos = 0;
  let currentWord = 0;

  for (let r = 1; r < rows - 1; r++) {
    for (let c = 1; c < cols - 1; c++) {
      if (isHardWallCell(c, r, cols, rows)) continue;
      if (grid[r * cols + c] === CELL_TYPE.SOFT_BRICK) {
        currentWord |= (1 << (bitPos & 31));
      }
      bitPos++;
      if ((bitPos & 31) === 0) {
        words.push(currentWord >>> 0);
        currentWord = 0;
      }
    }
  }
  if ((bitPos & 31) !== 0) {
    words.push(currentWord >>> 0);
  }
  return words;
}

/**
 * 圧縮された 32bit ビットマスク配列から盤面のソフトブロック状態を一括復元（インプレース）
 * @param {Uint8Array} grid
 * @param {number} cols
 * @param {number} rows
 * @param {number[]} words
 */
export function unpackSoftBricksFromBitMask(grid, cols, rows, words) {
  if (!grid || !Array.isArray(words)) return;
  let bitPos = 0;

  for (let r = 1; r < rows - 1; r++) {
    for (let c = 1; c < cols - 1; c++) {
      if (isHardWallCell(c, r, cols, rows)) continue;
      const wordIdx = bitPos >>> 5;
      const mask = 1 << (bitPos & 31);
      const hasBrick = wordIdx < words.length && ((words[wordIdx] & mask) !== 0);
      grid[r * cols + c] = hasBrick ? CELL_TYPE.SOFT_BRICK : CELL_TYPE.EMPTY;
      bitPos++;
    }
  }
}

/* ============================================================================
 * 7. マルチ・サドンデス プレッシャーブロック用 決定論的時計回り螺旋座標配列
 * ========================================================================== */

/**
 * マルチプレイ終盤サドンデス用の時計回り螺旋落下座標列を決定論的に生成する
 * - 外周1周目（1..cols-2, 1..rows-2）から内側へ時計回り（上辺→右辺→下辺→左辺）に走査
 * - 既設ハードウォール（格子柱）を自動スキップ
 * - 盤面中央 3x3（11x19 時は col:4..6, row:8..10）を最終決戦アリーナとして保護除外
 * @param {number} [cols=GRID_COLS]
 * @param {number} [rows=MULTI_GRID_ROWS]
 * @returns {Array<{col: number, row: number}>}
 */
export function buildPressureSpiralCells(cols = GRID_COLS, rows = MULTI_GRID_ROWS) {
  const safeCols = Math.max(5, Math.floor(safeFinite(cols, GRID_COLS)));
  const safeRows = Math.max(5, Math.floor(safeFinite(rows, MULTI_GRID_ROWS)));
  const centerCol = Math.floor(safeCols * 0.5);
  const centerRow = Math.floor(safeRows * 0.5);

  const result = [];
  let left = 1;
  let right = safeCols - 2;
  let top = 1;
  let bottom = safeRows - 2;

  const tryPush = (c, r) => {
    if (isHardWallCell(c, r, safeCols, safeRows)) return;
    if (Math.abs(c - centerCol) <= 1 && Math.abs(r - centerRow) <= 1) return;
    result.push({ col: c, row: r });
  };

  while (left <= right && top <= bottom) {
    // 上辺（左 → 右）
    for (let c = left; c <= right; c++) {
      tryPush(c, top);
    }
    // 右辺（上+1 → 下）
    for (let r = top + 1; r <= bottom; r++) {
      tryPush(right, r);
    }
    // 下辺（右-1 → 左）
    if (top < bottom) {
      for (let c = right - 1; c >= left; c--) {
        tryPush(c, bottom);
      }
    }
    // 左辺（下-1 → 上+1）
    if (left < right) {
      for (let r = bottom - 1; r > top; r--) {
        tryPush(left, r);
      }
    }
    left++;
    right--;
    top++;
    bottom--;
  }

  return result;
}