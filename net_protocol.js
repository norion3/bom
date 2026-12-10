/**
 * net_protocol.js
 * @version v2.0 (Vertical Bomberman 4-Player Compact Tuple Protocol, 209bit Board Snapshot, Bomb/Enemy/Item/Rank Packers & UTF-8 Budget Guard - Phase 22)
 * @changes
 *   - 旧アプリBのスネーク用タプル（encodeSnakeToTuple / FoodPick / DropCluster）を、縦型スクロールボンバーマン4人マルチ専用の極小タプルプロトコルへ刷新（クライアントID生成 generateClientId()・UTF-8厳密バイト長計算 getUtf8ByteLength()・純粋算術丸め round1/round2 は完全継承）
 *   - 4人プレイヤー座標・回転・スコア・撃破数・状態フラグ（生存/死亡/ホスト/AI/スポーン無敵/パーフェクト無敵）・能力ビットマスク（靴/リモコン/壁通過/爆弾通過/耐火）・火力＆爆弾数ビットパッキング・4色インデックス・3種表情モーフ（neutral/angry/surprised/sad）を11要素極小タプルへ圧縮する encodePlayerToTuple() / decodeTupleToPlayer() を実装
 *   - 爆弾（encodeBombToTuple / packBombReqTuple / packBombAckTuple）、敵8種（encodeEnemyToTuple）、アイテム8種（encodeItemToTuple / packItemPickTuple）、1〜4位順位決着（packRankTuple）、209bit盤面圧縮スナップショット（packBoardSnapshot / unpackBoardSnapshot）を実装
 *   - チャット圧縮 packChatTuple() / unpackChatTuple() を constants.js?v=1 の truncateEmojiSafe(str, CHAT_MAX_CHARS) へ統一し絵文字サロゲートペア分断を完全防止
 *   - 汎用マスター設計書 v5.2.0 準拠の単一キー { message } 1KB 事前バジェット検証ヘルパー（serializeNetEnvelope / parseNetEnvelope）を追加
 *
 * Tier 1 基盤モジュール：4人マルチプレイ通信プロトコル・極小タプルシリアライザー・UTF-8バイト長計測
 */

import {
  MAX_PLAYERS,
  ROBOT_COLORS,
  ENEMY_TYPES,
  ITEM_TYPES,
  CHAT_MAX_CHARS,
  FIRE_MIN,
  FIRE_MAX,
  BOMB_MIN,
  BOMB_MAX,
  truncateEmojiSafe,
  clamp,
  safeFinite,
  round1,
  round2
} from './constants.js?v=1';

import {
  packSoftBricksToBitMask,
  unpackSoftBricksFromBitMask
} from './stages.js?v=1';

// 呼び出し側互換のため純粋算術丸めヘルパーを再エクスポート
export { round1, round2 };

/* ============================================================================
 * 1. プロトコルバージョン・1KBバジェット定数・パケット種別・列挙テーブル
 * ========================================================================== */

/** 通信プロトコルバージョン（非互換パケット混入防止） */
export const PROTOCOL_VERSION = 1;

/** GRAVITY AgentSDK 1メッセージあたりの物理上限（UTF-8 1024 バイト） */
export const MAX_PACKET_BYTES = 1024;

/** 外枠 { message } ラッパー＆安全余白を差し引いた事前バジェット上限（バイト） */
export const SAFE_PACKET_BUDGET_BYTES = 920;

/** パケット種別ショートコード（極小キー長で帯域節約） */
export const NET_MSG_TYPE = Object.freeze({
  JOIN: 'J',         // プレイヤー入室・スロット同期
  START: 'S',        // 試合開始3連バースト（シード・盤面・開始時刻）
  TICK: 'T',         // 10Hz 定期状態ブロードキャスト（プレイヤー・爆弾・敵・残り時間）
  BOMB_REQ: 'BR',    // ゲスト→ホスト：爆弾設置要求（予測ロールバック用 reqId 付）
  BOMB_ACK: 'BA',    // ホスト→全端末：爆弾設置確定／却下通知
  REMOTE_REQ: 'RR',  // ゲスト→ホスト：リモコン FIFO 起爆要求
  DETONATE: 'D',     // ホスト→全端末：爆弾起爆・連鎖ID・破壊レンガ同期
  ITEM_PICK: 'IP',   // アイテム取得同期
  PLAYER_HIT: 'PH',  // 対人自己判定主義：自機被弾／撃破申告
  CHAT: 'C',         // 高空弾幕チャット
  BOARD_SYNC: 'BS',  // Late Join / ホスト引継ぎ用 209bit 盤面スナップショット
  HOST_CLAIM: 'HC',  // スロット不変自律ホスト昇格＆2段階スプリットブレイン調停
  MATCH_END: 'ME'    // 試合決着・1〜4位確定順位通知
});

/** ロボット頭部モーフ種別テーブル（インデックス 0..3 で極小圧縮） */
export const MORPH_TYPES = Object.freeze(['neutral', 'angry', 'surprised', 'sad']);

/** 敵キャラクター8種テーブル（インデックス 0..7 で1桁圧縮） */
export const ENEMY_TYPE_LIST = Object.freeze([
  ENEMY_TYPES.BALLOM,
  ENEMY_TYPES.ONEAL,
  ENEMY_TYPES.DAHL,
  ENEMY_TYPES.MINVO,
  ENEMY_TYPES.KONDORIA,
  ENEMY_TYPES.OVAPE,
  ENEMY_TYPES.PASS,
  ENEMY_TYPES.PONTAN
]);

/** パワーアップアイテム8種テーブル（インデックス 0..7 で1桁圧縮） */
export const ITEM_TYPE_LIST = Object.freeze([
  ITEM_TYPES.FIRE,
  ITEM_TYPES.BOMB,
  ITEM_TYPES.SPEED,
  ITEM_TYPES.REMOTE,
  ITEM_TYPES.WALLPASS,
  ITEM_TYPES.BOMBPASS,
  ITEM_TYPES.FIREMAN,
  ITEM_TYPES.PERFECT
]);

/* ============================================================================
 * 2. クライアントID生成 ＆ UTF-8 厳密バイト長計測（1KB制限超過防止）
 * ========================================================================== */

/**
 * クライアント固有の一意IDを生成（ホスト調停・エコーバック自己除外用）
 * @returns {string}
 */
export function generateClientId() {
  return 'bom_' + Math.random().toString(36).substring(2, 9) + '_' + Date.now();
}

/**
 * 文字列の UTF-8 厳密バイト長をゼロアロケーションで高速計算（1024バイト制限判定用）
 * @param {string} str 対象文字列
 * @returns {number} UTF-8 バイト数
 */
export function getUtf8ByteLength(str) {
  if (!str) return 0;
  let bytes = 0;
  const len = str.length;
  for (let i = 0; i < len; i++) {
    const code = str.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i++; // サロゲートペアスキップ
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/* ============================================================================
 * 3. 4人プレイヤー極小タプル（11要素：座標・回転・スコア・状態・能力・色・モーフ）
 *    形式: [slot, x, z, rotY, score, kills, flags, powerMask, fireBombByte, colorIdx, morphIdx]
 * ========================================================================== */

/**
 * プレイヤーオブジェクトを11要素の極小タプル配列へエンコード
 * @param {object} p プレイヤー状態（players[slot]）
 * @param {number} [slotOverride] スロット番号上書き
 * @param {boolean} [isHost=false] ルームホストフラグ
 * @returns {Array<number>} 11要素タプル配列
 */
export function encodePlayerToTuple(p, slotOverride, isHost = false) {
  const slot = clamp(
    Math.floor(safeFinite(slotOverride !== undefined ? slotOverride : (p && p.slot), 0)),
    0,
    MAX_PLAYERS - 1
  );

  let flags = 0;
  if (p && p.alive) flags |= 1;                    // Bit 0: 生存
  if (!p || p.isDead) flags |= 2;                  // Bit 1: 死亡
  if (isHost) flags |= 4;                          // Bit 2: ルームホスト
  if (p && p.isAI) flags |= 8;                     // Bit 3: CPUボット
  if (p && p.invulnTimer > 0) flags |= 16;         // Bit 4: スポーン無敵中
  if (p && p.perfectTimer > 0) flags |= 32;        // Bit 5: パーフェクト無敵中

  let powerMask = 0;
  if (p && p.hasSpeedUp) powerMask |= 1;           // Bit 0: ローラーシューズ
  if (p && p.hasRemote) powerMask |= 2;            // Bit 1: リモコン
  if (p && p.hasWallPass) powerMask |= 4;          // Bit 2: 壁通過
  if (p && p.hasBombPass) powerMask |= 8;          // Bit 3: 爆弾通過
  if (p && p.hasFireMan) powerMask |= 16;          // Bit 4: ファイヤーマン

  const fire = clamp(Math.floor(safeFinite(p && p.fireRange, FIRE_MIN)), FIRE_MIN, FIRE_MAX);
  const bombs = clamp(Math.floor(safeFinite(p && p.maxBombs, BOMB_MIN)), BOMB_MIN, BOMB_MAX);
  const fireBombByte = (fire & 0x0f) | ((bombs & 0x0f) << 4);

  const colorIdx = clamp(
    Math.floor(safeFinite(p && p.colorIdx, slot % ROBOT_COLORS.length)),
    0,
    ROBOT_COLORS.length - 1
  );

  const rawMorph = p && typeof p.morphState === 'string' ? p.morphState : 'neutral';
  let morphIdx = MORPH_TYPES.indexOf(rawMorph);
  if (morphIdx === -1) morphIdx = 0;

  return [
    slot,
    round2(p ? p.x : 0),
    round2(p ? p.z : 0),
    round2(p ? p.rotY : Math.PI),
    Math.max(0, Math.floor(safeFinite(p && p.score, 0))),
    Math.max(0, Math.floor(safeFinite(p && p.kills, 0))),
    flags,
    powerMask,
    fireBombByte,
    colorIdx,
    morphIdx
  ];
}

/**
 * 11要素プレイヤータプルを受信側オブジェクトへデコード
 * @param {Array<number>|object} tuple
 * @returns {object|null}
 */
export function decodeTupleToPlayer(tuple) {
  if (!tuple) return null;
  if (!Array.isArray(tuple)) return tuple;

  const slot = clamp(Math.floor(safeFinite(tuple[0], 0)), 0, MAX_PLAYERS - 1);
  const flags = Math.floor(safeFinite(tuple[6], 0));
  const powerMask = Math.floor(safeFinite(tuple[7], 0));
  const fireBombByte = Math.floor(safeFinite(tuple[8], (FIRE_MIN & 0x0f) | ((BOMB_MIN & 0x0f) << 4)));
  const colorIdx = clamp(Math.floor(safeFinite(tuple[9], slot % ROBOT_COLORS.length)), 0, ROBOT_COLORS.length - 1);
  const morphIdx = clamp(Math.floor(safeFinite(tuple[10], 0)), 0, MORPH_TYPES.length - 1);

  return {
    slot,
    x: safeFinite(tuple[1], 0),
    z: safeFinite(tuple[2], 0),
    rotY: safeFinite(tuple[3], Math.PI),
    score: Math.max(0, Math.floor(safeFinite(tuple[4], 0))),
    kills: Math.max(0, Math.floor(safeFinite(tuple[5], 0))),
    alive: Boolean(flags & 1),
    isDead: Boolean(flags & 2),
    isHost: Boolean(flags & 4),
    isAI: Boolean(flags & 8),
    isInvulnerable: Boolean(flags & 16),
    isPerfect: Boolean(flags & 32),
    hasSpeedUp: Boolean(powerMask & 1),
    hasRemote: Boolean(powerMask & 2),
    hasWallPass: Boolean(powerMask & 4),
    hasBombPass: Boolean(powerMask & 8),
    hasFireMan: Boolean(powerMask & 16),
    fireRange: clamp(fireBombByte & 0x0f, FIRE_MIN, FIRE_MAX),
    maxBombs: clamp((fireBombByte >> 4) & 0x0f, BOMB_MIN, BOMB_MAX),
    colorIdx,
    morphState: MORPH_TYPES[morphIdx] || 'neutral'
  };
}

/* ============================================================================
 * 4. 爆弾・設置要求（予測ロールバック対応）・起爆イベント極小タプル
 * ========================================================================== */

/**
 * 爆弾オブジェクトを7要素の極小タプルへエンコード
 * 形式: [id, ownerSlot, col, row, fireRange, fuseCentiSec, flags]
 * @param {object} bomb
 * @returns {Array<number>}
 */
export function encodeBombToTuple(bomb) {
  let flags = 0;
  if (bomb && bomb.isRemote) flags |= 1;
  if (bomb && bomb.remoteDetonated) flags |= 2;

  return [
    Math.max(0, Math.floor(safeFinite(bomb && bomb.id, 0))),
    clamp(Math.floor(safeFinite(bomb && bomb.ownerSlot, 0)), 0, MAX_PLAYERS - 1),
    Math.floor(safeFinite(bomb && bomb.col, 1)),
    Math.floor(safeFinite(bomb && bomb.row, 1)),
    clamp(Math.floor(safeFinite(bomb && bomb.fireRange, FIRE_MIN)), FIRE_MIN, FIRE_MAX),
    Math.max(0, Math.round(safeFinite(bomb && bomb.fuseTimer, 2.6) * 100)),
    flags
  ];
}

/**
 * 7要素爆弾タプルを受信側オブジェクトへデコード
 * @param {Array<number>|object} tuple
 * @returns {object|null}
 */
export function decodeTupleToBomb(tuple) {
  if (!tuple) return null;
  if (!Array.isArray(tuple)) return tuple;

  const flags = Math.floor(safeFinite(tuple[6], 0));
  return {
    id: Math.max(0, Math.floor(safeFinite(tuple[0], 0))),
    ownerSlot: clamp(Math.floor(safeFinite(tuple[1], 0)), 0, MAX_PLAYERS - 1),
    col: Math.floor(safeFinite(tuple[2], 1)),
    row: Math.floor(safeFinite(tuple[3], 1)),
    fireRange: clamp(Math.floor(safeFinite(tuple[4], FIRE_MIN)), FIRE_MIN, FIRE_MAX),
    fuseTimer: Math.max(0, safeFinite(tuple[5], 260) * 0.01),
    isRemote: Boolean(flags & 1),
    remoteDetonated: Boolean(flags & 2)
  };
}

/**
 * ゲスト→ホスト 爆弾設置要求タプル（予測ロールバック識別子 reqId 付）
 * 形式: [reqId, slot, col, row]
 * @param {number} reqId
 * @param {number} slot
 * @param {number} col
 * @param {number} row
 * @returns {Array<number>}
 */
export function packBombReqTuple(reqId, slot, col, row) {
  return [
    Math.max(0, Math.floor(safeFinite(reqId, 0))),
    clamp(Math.floor(safeFinite(slot, 0)), 0, MAX_PLAYERS - 1),
    Math.floor(safeFinite(col, 1)),
    Math.floor(safeFinite(row, 1))
  ];
}

/**
 * 爆弾設置要求タプルをデコード
 * @param {Array<number>|object} tuple
 * @returns {object|null}
 */
export function unpackBombReqTuple(tuple) {
  if (!tuple) return null;
  if (!Array.isArray(tuple)) return tuple;
  return {
    reqId: Math.max(0, Math.floor(safeFinite(tuple[0], 0))),
    slot: clamp(Math.floor(safeFinite(tuple[1], 0)), 0, MAX_PLAYERS - 1),
    col: Math.floor(safeFinite(tuple[2], 1)),
    row: Math.floor(safeFinite(tuple[3], 1))
  };
}

/**
 * ホスト→全端末 爆弾設置確定／却下（ロールバック）タプル
 * 形式: [reqId, accepted(1|0), bombTuple|0]
 * @param {number} reqId
 * @param {boolean} accepted
 * @param {object|null} [bomb=null]
 * @returns {Array}
 */
export function packBombAckTuple(reqId, accepted, bomb = null) {
  return [
    Math.max(0, Math.floor(safeFinite(reqId, 0))),
    accepted ? 1 : 0,
    (accepted && bomb) ? encodeBombToTuple(bomb) : 0
  ];
}

/**
 * 爆弾設置確定／却下タプルをデコード
 * @param {Array|object} tuple
 * @returns {object|null}
 */
export function unpackBombAckTuple(tuple) {
  if (!tuple) return null;
  if (!Array.isArray(tuple)) return tuple;
  const accepted = Boolean(tuple[1]);
  return {
    reqId: Math.max(0, Math.floor(safeFinite(tuple[0], 0))),
    accepted,
    bomb: (accepted && Array.isArray(tuple[2])) ? decodeTupleToBomb(tuple[2]) : null
  };
}

/**
 * 爆弾起爆通知タプル
 * 形式: [bombId, ownerSlot, col, row, fireRange, chainId, chainDepth]
 * @param {object} bomb
 * @param {number} chainId
 * @param {number} [chainDepth=0]
 * @returns {Array<number>}
 */
export function packDetonateTuple(bomb, chainId, chainDepth = 0) {
  return [
    Math.max(0, Math.floor(safeFinite(bomb && bomb.id, 0))),
    clamp(Math.floor(safeFinite(bomb && bomb.ownerSlot, 0)), 0, MAX_PLAYERS - 1),
    Math.floor(safeFinite(bomb && bomb.col, 1)),
    Math.floor(safeFinite(bomb && bomb.row, 1)),
    clamp(Math.floor(safeFinite(bomb && bomb.fireRange, FIRE_MIN)), FIRE_MIN, FIRE_MAX),
    Math.max(0, Math.floor(safeFinite(chainId, 0))),
    Math.max(0, Math.floor(safeFinite(chainDepth, 0)))
  ];
}

/**
 * 爆弾起爆通知タプルをデコード
 * @param {Array<number>|object} tuple
 * @returns {object|null}
 */
export function unpackDetonateTuple(tuple) {
  if (!tuple) return null;
  if (!Array.isArray(tuple)) return tuple;
  return {
    bombId: Math.max(0, Math.floor(safeFinite(tuple[0], 0))),
    ownerSlot: clamp(Math.floor(safeFinite(tuple[1], 0)), 0, MAX_PLAYERS - 1),
    col: Math.floor(safeFinite(tuple[2], 1)),
    row: Math.floor(safeFinite(tuple[3], 1)),
    fireRange: clamp(Math.floor(safeFinite(tuple[4], FIRE_MIN)), FIRE_MIN, FIRE_MAX),
    chainId: Math.max(0, Math.floor(safeFinite(tuple[5], 0))),
    chainDepth: Math.max(0, Math.floor(safeFinite(tuple[6], 0)))
  };
}

/* ============================================================================
 * 5. 敵キャラクター8種 ＆ パワーアップアイテム8種 極小タプル
 * ========================================================================== */

/**
 * 敵キャラクターを6要素の極小タプルへエンコード
 * 形式: [id, typeIdx, x, z, dirIdx, flags]
 * @param {object} en
 * @returns {Array<number>}
 */
export function encodeEnemyToTuple(en) {
  let typeIdx = ENEMY_TYPE_LIST.indexOf(en && en.type);
  if (typeIdx === -1) typeIdx = 0;

  let flags = 0;
  if (en && en.alive) flags |= 1;
  if (en && en.inSoftBrick) flags |= 2;

  return [
    Math.max(0, Math.floor(safeFinite(en && en.id, 0))),
    typeIdx,
    round2(en ? en.x : 0),
    round2(en ? en.z : 0),
    clamp(Math.floor(safeFinite(en && en.dirIdx, 0)), 0, 3),
    flags
  ];
}

/**
 * 6要素敵タプルを受信側オブジェクトへデコード
 * @param {Array<number>|object} tuple
 * @returns {object|null}
 */
export function decodeTupleToEnemy(tuple) {
  if (!tuple) return null;
  if (!Array.isArray(tuple)) return tuple;

  const typeIdx = clamp(Math.floor(safeFinite(tuple[1], 0)), 0, ENEMY_TYPE_LIST.length - 1);
  const flags = Math.floor(safeFinite(tuple[5], 0));
  return {
    id: Math.max(0, Math.floor(safeFinite(tuple[0], 0))),
    type: ENEMY_TYPE_LIST[typeIdx] || ENEMY_TYPES.BALLOM,
    x: safeFinite(tuple[2], 0),
    z: safeFinite(tuple[3], 0),
    dirIdx: clamp(Math.floor(safeFinite(tuple[4], 0)), 0, 3),
    alive: Boolean(flags & 1),
    inSoftBrick: Boolean(flags & 2)
  };
}

/**
 * アイテムオブジェクトを5要素の極小タプルへエンコード
 * 形式: [id, typeIdx, col, row, flags]
 * @param {object} it
 * @returns {Array<number>}
 */
export function encodeItemToTuple(it) {
  let typeIdx = ITEM_TYPE_LIST.indexOf(it && it.type);
  if (typeIdx === -1) typeIdx = 0;

  let flags = 0;
  if (it && it.revealed) flags |= 1;
  if (it && it.collected) flags |= 2;
  if (it && it.destroyed) flags |= 4;

  return [
    Math.max(0, Math.floor(safeFinite(it && it.id, 0))),
    typeIdx,
    Math.floor(safeFinite(it && it.col, 1)),
    Math.floor(safeFinite(it && it.row, 1)),
    flags
  ];
}

/**
 * 5要素アイテムタプルを受信側オブジェクトへデコード
 * @param {Array<number>|object} tuple
 * @returns {object|null}
 */
export function decodeTupleToItem(tuple) {
  if (!tuple) return null;
  if (!Array.isArray(tuple)) return tuple;

  const typeIdx = clamp(Math.floor(safeFinite(tuple[1], 0)), 0, ITEM_TYPE_LIST.length - 1);
  const flags = Math.floor(safeFinite(tuple[4], 0));
  return {
    id: Math.max(0, Math.floor(safeFinite(tuple[0], 0))),
    type: ITEM_TYPE_LIST[typeIdx] || ITEM_TYPES.FIRE,
    col: Math.floor(safeFinite(tuple[2], 1)),
    row: Math.floor(safeFinite(tuple[3], 1)),
    revealed: Boolean(flags & 1),
    collected: Boolean(flags & 2),
    destroyed: Boolean(flags & 4)
  };
}

/**
 * アイテム取得イベントを4要素タプルへエンコード
 * 形式: [itemId, slot, col, row]
 * @param {number} itemId
 * @param {number} slot
 * @param {number} col
 * @param {number} row
 * @returns {Array<number>}
 */
export function packItemPickTuple(itemId, slot, col, row) {
  return [
    Math.max(0, Math.floor(safeFinite(itemId, 0))),
    clamp(Math.floor(safeFinite(slot, 0)), 0, MAX_PLAYERS - 1),
    Math.floor(safeFinite(col, 1)),
    Math.floor(safeFinite(row, 1))
  ];
}

/**
 * アイテム取得タプルをデコード
 * @param {Array<number>|object} tuple
 * @returns {object|null}
 */
export function unpackItemPickTuple(tuple) {
  if (!tuple) return null;
  if (!Array.isArray(tuple)) return tuple;
  return {
    itemId: Math.max(0, Math.floor(safeFinite(tuple[0], 0))),
    slot: clamp(Math.floor(safeFinite(tuple[1], 0)), 0, MAX_PLAYERS - 1),
    col: Math.floor(safeFinite(tuple[2], 1)),
    row: Math.floor(safeFinite(tuple[3], 1))
  };
}

/* ============================================================================
 * 6. 209bit 盤面スナップショット ＆ 1〜4位順位 ＆ 対人被弾 ＆ チャットタプル
 * ========================================================================== */

/**
 * 盤面ソフトブロック状態を209bit圧縮スナップショットオブジェクトへ変換（Late Join / ホスト移譲用）
 * @param {Uint8Array} grid
 * @param {number} cols
 * @param {number} rows
 * @param {number} seed
 * @param {number} timeLeftSec
 * @returns {{c: number, r: number, sd: number, tl: number, bm: number[]}}
 */
export function packBoardSnapshot(grid, cols, rows, seed, timeLeftSec) {
  return {
    c: Math.floor(safeFinite(cols, 11)),
    r: Math.floor(safeFinite(rows, 19)),
    sd: Math.floor(safeFinite(seed, 12345678)) >>> 0,
    tl: Math.max(0, round1(timeLeftSec)),
    bm: packSoftBricksToBitMask(grid, cols, rows)
  };
}

/**
 * 受信した209bit盤面スナップショットを対象 Uint8Array へインプレース復元
 * @param {Uint8Array} targetGrid
 * @param {{c: number, r: number, sd: number, tl: number, bm: number[]}} snap
 * @returns {{cols: number, rows: number, seed: number, timeLeftSec: number}|null}
 */
export function unpackBoardSnapshot(targetGrid, snap) {
  if (!targetGrid || !snap || !Array.isArray(snap.bm)) return null;
  const cols = Math.floor(safeFinite(snap.c, 11));
  const rows = Math.floor(safeFinite(snap.r, 19));
  unpackSoftBricksFromBitMask(targetGrid, cols, rows, snap.bm);
  return {
    cols,
    rows,
    seed: Math.floor(safeFinite(snap.sd, 12345678)) >>> 0,
    timeLeftSec: Math.max(0, safeFinite(snap.tl, 180))
  };
}

/**
 * 対人自己判定主義：被弾／撃破申告を3要素タプルへエンコード
 * 形式: [victimSlot, killerSlot(-1=環境/自爆/敵), reasonCode(0=blast,1=enemy)]
 * @param {number} victimSlot
 * @param {number} [killerSlot=-1]
 * @param {'blast'|'enemy'} [reason='blast']
 * @returns {Array<number>}
 */
export function packPlayerHitTuple(victimSlot, killerSlot = -1, reason = 'blast') {
  return [
    clamp(Math.floor(safeFinite(victimSlot, 0)), 0, MAX_PLAYERS - 1),
    Number.isFinite(killerSlot) ? clamp(Math.floor(killerSlot), -1, MAX_PLAYERS - 1) : -1,
    reason === 'enemy' ? 1 : 0
  ];
}

/**
 * 被弾／撃破申告タプルをデコード
 * @param {Array<number>|object} tuple
 * @returns {object|null}
 */
export function unpackPlayerHitTuple(tuple) {
  if (!tuple) return null;
  if (!Array.isArray(tuple)) return tuple;
  return {
    victimSlot: clamp(Math.floor(safeFinite(tuple[0], 0)), 0, MAX_PLAYERS - 1),
    killerSlot: clamp(Math.floor(safeFinite(tuple[1], -1)), -1, MAX_PLAYERS - 1),
    reason: tuple[2] === 1 ? 'enemy' : 'blast'
  };
}

/**
 * 試合決着時の1〜4位順位1件を5要素タプルへエンコード
 * 形式: [rank(1..4), slot(0..3), score, kills, alive(1|0)]
 * @param {number} rank
 * @param {number} slot
 * @param {number} score
 * @param {number} kills
 * @param {boolean} alive
 * @returns {Array<number>}
 */
export function packRankTuple(rank, slot, score, kills, alive) {
  return [
    clamp(Math.floor(safeFinite(rank, 1)), 1, MAX_PLAYERS),
    clamp(Math.floor(safeFinite(slot, 0)), 0, MAX_PLAYERS - 1),
    Math.max(0, Math.floor(safeFinite(score, 0))),
    Math.max(0, Math.floor(safeFinite(kills, 0))),
    alive ? 1 : 0
  ];
}

/**
 * 1〜4位順位タプルをデコード
 * @param {Array<number>|object} tuple
 * @returns {object|null}
 */
export function unpackRankTuple(tuple) {
  if (!tuple) return null;
  if (!Array.isArray(tuple)) return tuple;
  return {
    rank: clamp(Math.floor(safeFinite(tuple[0], 1)), 1, MAX_PLAYERS),
    slot: clamp(Math.floor(safeFinite(tuple[1], 0)), 0, MAX_PLAYERS - 1),
    score: Math.max(0, Math.floor(safeFinite(tuple[2], 0))),
    kills: Math.max(0, Math.floor(safeFinite(tuple[3], 0))),
    alive: Boolean(tuple[4])
  };
}

/**
 * チャットパケットを2要素タプルへエンコード（絵文字サロゲートペア安全クランプ付）
 * 形式: [slot, message]
 * @param {number} slot
 * @param {string} message
 * @returns {Array}
 */
export function packChatTuple(slot, message) {
  const safeSlot = clamp(Math.floor(safeFinite(slot, 0)), 0, MAX_PLAYERS - 1);
  const cleanMsg = truncateEmojiSafe(String(message ?? '').trim(), CHAT_MAX_CHARS);
  return [safeSlot, cleanMsg];
}

/**
 * チャットタプルを受信側形式へデコード
 * @param {Array|object} tuple
 * @returns {{slot: number, message: string}|null}
 */
export function unpackChatTuple(tuple) {
  if (!tuple) return null;
  if (!Array.isArray(tuple)) return tuple;
  return {
    slot: clamp(Math.floor(safeFinite(tuple[0], 0)), 0, MAX_PLAYERS - 1),
    message: truncateEmojiSafe(String(tuple[1] ?? '').trim(), CHAT_MAX_CHARS)
  };
}

/* ============================================================================
 * 7. 単一キー { message } エンベロープ構築・厳密バイト長検証・安全パース
 * ========================================================================== */

/**
 * ペイロードオブジェクトを JSON 文字列化し、UTF-8 厳密バイト長と1KBバジェット適合を判定する
 * （v5.2.0 準拠：AgentSDK.sendRoomMessage({ message: jsonStr }) の単一キー専用）
 * @param {object} payloadObj
 * @returns {{jsonStr: string, byteLength: number, fitsBudget: boolean}}
 */
export function serializeNetEnvelope(payloadObj) {
  try {
    const jsonStr = JSON.stringify(payloadObj);
    const byteLength = getUtf8ByteLength(jsonStr);
    return {
      jsonStr,
      byteLength,
      fitsBudget: byteLength > 0 && byteLength <= SAFE_PACKET_BUDGET_BYTES
    };
  } catch (err) {
    console.warn('[NetProtocol] serializeNetEnvelope failed:', err);
    return { jsonStr: '', byteLength: 0, fitsBudget: false };
  }
}

/**
 * AgentSDK 受信データ（文字列または { message } ラッパー）を安全に JSON パースして返す
 * @param {unknown} raw
 * @returns {object|null}
 */
export function parseNetEnvelope(raw) {
  if (raw === null || raw === undefined) return null;
  try {
    if (typeof raw === 'string') {
      const parsed = JSON.parse(raw);
      return (parsed && typeof parsed === 'object') ? parsed : null;
    }
    if (typeof raw === 'object') {
      if (typeof raw.message === 'string') {
        const inner = JSON.parse(raw.message);
        return (inner && typeof inner === 'object') ? inner : null;
      }
      if (raw.message && typeof raw.message === 'object') {
        return raw.message;
      }
      return raw;
    }
  } catch (_err) {
    return null;
  }
  return null;
}