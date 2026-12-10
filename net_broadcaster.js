/**
 * net_broadcaster.js
 * @version v2.0 (Vertical Bomberman 10Hz 1KB Pre-Budget Broadcaster, Single-Key { message } Envelope & Priority Event Bypass - Phase 23)
 * @changes
 *   - v36.0.0 の二重キー送信（{ msg_data, message }）を撤廃し、汎用マスター設計書 v5.2.0 準拠の単一キー { message: rawString } へ完全是正
 *   - 旧スネーク用キュー（FoodPick / DropFood / DropCluster / Leaderboard）を、縦型スクロールボンバーマン4人マルチ専用の優先度キュー（爆弾要求/確定・リモコン要求・起爆・アイテム取得・被弾申告・チャット・209bit盤面スナップショット・試合決着順位）へ刷新
 *   - 10Hz 定期 TICK 送信の事前バジェット配分（SAFE_PACKET_BUDGET_BYTES = 920B）を「4人プレイヤー → 残り時間 tl → 未送信イベント → 爆弾 → 敵8種（ローテーション） → 露出アイテム補完」の優先度順パッキングへ再構築
 *   - 重要イベント（START / BOMB_REQ / BOMB_ACK / REMOTE_REQ / DETONATE / ITEM_PICK / PLAYER_HIT / CHAT / BOARD_SYNC / HOST_CLAIM / MATCH_END / JOIN）のレートリミット即時バイパス送信と、通常 TICK の 25ms レートリミット／1KB 超過フェイルセーフ時の安全なキュー差し戻し保護を実装
 *
 * Tier 3 通信モジュール：10Hz 1KB 事前バジェット制ブロードキャスター・重要イベント即時バイパス送信・キュー管理
 */

import {
  MAX_PLAYERS,
  safeFinite
} from './constants.js?v=1';

import {
  PROTOCOL_VERSION,
  NET_MSG_TYPE,
  SAFE_PACKET_BUDGET_BYTES,
  MAX_PACKET_BYTES,
  round1,
  getUtf8ByteLength,
  encodePlayerToTuple,
  encodeBombToTuple,
  encodeEnemyToTuple,
  encodeItemToTuple,
  packBombReqTuple,
  packBombAckTuple,
  packDetonateTuple,
  packItemPickTuple,
  packPlayerHitTuple,
  packChatTuple,
  packBoardSnapshot
} from './net_protocol.js?v=1';

import {
  gameState,
  players,
  stageRuntime,
  entities
} from './world_state.js?v=1';

/* ============================================================================
 * 1. 定数（10Hz送信周期・事前バジェット見積もり単価・キュー上限）
 * ========================================================================== */

/** 定期状態ブロードキャスト間隔（100ms = 10Hz） */
const TICK_INTERVAL_MS = 100;

/** 通常 TICK パケットの最小送信間隔（レートリミット防護） */
const NORMAL_RATE_LIMIT_MS = 25;

/** 1024B 上限に対するフェイルセーフ発火閾値（UTF-8 バイト） */
const FAILSAFE_BYTE_LIMIT = MAX_PACKET_BYTES - 14; // 1010B

/** 各種タプルの保守的な事前バジェット見積もり単価（UTF-8 バイト） */
const COST_TICK_HEADER = 78;
const COST_PLAYER_TUPLE = 54;
const COST_TIME_LEFT = 14;
const COST_BOMB_TUPLE = 30;
const COST_ENEMY_TUPLE = 28;
const COST_ITEM_TUPLE = 20;
const COST_CHAT_TUPLE = 42;
const COST_DETONATE_TUPLE = 30;
const COST_ITEM_PICK_TUPLE = 22;
const COST_PLAYER_HIT_TUPLE = 16;
const COST_BOMB_ACK_TUPLE = 40;

/** 各種キューの肥大化防止上限 */
const MAX_PENDING_DETONATES = 16;
const MAX_PENDING_ITEM_PICKS = 16;
const MAX_PENDING_PLAYER_HITS = 8;
const MAX_PENDING_BOMB_ACKS = 16;
const MAX_PENDING_CHATS = 10;

/* ============================================================================
 * 2. ブロードキャスター本体（NetBroadcaster）
 * ========================================================================== */

export const NetBroadcaster = {
  _syncIntervalId: null,
  _enemySliceIndex: 0,
  _itemSyncCounter: 0,
  _lastSentTime: 0,
  _netManagerRef: null,

  /** 差し戻し＆バッチ送信用イベントキュー（配列インプレース管理） */
  _pendingDetonates: [],
  _pendingItemPicks: [],
  _pendingPlayerHits: [],
  _pendingBombAcks: [],
  _pendingChats: [],

  /**
   * 送信元クライアントIDおよびプロトコルバージョンをパケットへ付与する内部ヘルパー
   * @param {object} msgObj
   * @param {object|null} [netManager]
   * @returns {object}
   */
  _decorateEnvelope(msgObj, netManager = null) {
    const nm = netManager || this._netManagerRef;
    if (!msgObj || typeof msgObj !== 'object') return msgObj;
    if (msgObj.v === undefined) {
      msgObj.v = PROTOCOL_VERSION;
    }
    if (msgObj.cid === undefined && nm && nm.clientId) {
      msgObj.cid = nm.clientId;
    }
    return msgObj;
  },

  /* ------------------------------------------------------------------------
   * 2.1 重要イベント即時バイパス送信 ＆ キューイング API
   * ---------------------------------------------------------------------- */

  /**
   * ゲスト→ホスト：爆弾設置要求を即時バイパス送信（350ms 予測ロールバック用 reqId 付）
   * @param {number} reqId
   * @param {number} slot
   * @param {number} col
   * @param {number} row
   */
  sendBombReq(reqId, slot, col, row) {
    this.sendCustomMessage({
      t: NET_MSG_TYPE.BOMB_REQ,
      br: packBombReqTuple(reqId, slot, col, row),
      immediate: true
    });
  },

  /**
   * ホスト→全端末：爆弾設置確定／却下通知を即時バイパス送信
   * @param {number} reqId
   * @param {boolean} accepted
   * @param {object|null} [bomb=null]
   */
  sendBombAck(reqId, accepted, bomb = null) {
    const tuple = packBombAckTuple(reqId, accepted, bomb);
    const ok = this.sendCustomMessage({
      t: NET_MSG_TYPE.BOMB_ACK,
      ba: [tuple],
      immediate: true
    });
    if (!ok) {
      this._pendingBombAcks.push(tuple);
      if (this._pendingBombAcks.length > MAX_PENDING_BOMB_ACKS) {
        this._pendingBombAcks.length = MAX_PENDING_BOMB_ACKS;
      }
    }
  },

  /**
   * ゲスト→ホスト：リモコン FIFO 起爆要求を即時バイパス送信
   * @param {number} slot
   */
  sendRemoteReq(slot) {
    this.sendCustomMessage({
      t: NET_MSG_TYPE.REMOTE_REQ,
      sl: Math.floor(safeFinite(slot, 0)),
      immediate: true
    });
  },

  /**
   * ホスト→全端末：爆弾起爆・連鎖ID通知を即時バイパス送信（失敗時キュー保持）
   * @param {object} bomb
   * @param {number} chainId
   * @param {number} [chainDepth=0]
   */
  sendDetonate(bomb, chainId, chainDepth = 0) {
    const tuple = packDetonateTuple(bomb, chainId, chainDepth);
    const ok = this.sendCustomMessage({
      t: NET_MSG_TYPE.DETONATE,
      dt: [tuple],
      immediate: true
    });
    if (!ok) {
      this._pendingDetonates.push(tuple);
      if (this._pendingDetonates.length > MAX_PENDING_DETONATES) {
        this._pendingDetonates.length = MAX_PENDING_DETONATES;
      }
    }
  },

  /**
   * アイテム取得イベントを即時バイパス送信（失敗時キュー保持）
   * @param {number} itemId
   * @param {number} slot
   * @param {number} col
   * @param {number} row
   */
  sendItemPick(itemId, slot, col, row) {
    const tuple = packItemPickTuple(itemId, slot, col, row);
    const ok = this.sendCustomMessage({
      t: NET_MSG_TYPE.ITEM_PICK,
      ip: [tuple],
      immediate: true
    });
    if (!ok) {
      this._pendingItemPicks.push(tuple);
      if (this._pendingItemPicks.length > MAX_PENDING_ITEM_PICKS) {
        this._pendingItemPicks.length = MAX_PENDING_ITEM_PICKS;
      }
    }
  },

  /**
   * 対人自己判定主義：自機被弾／撃破申告を即時バイパス送信（失敗時キュー保持）
   * @param {number} victimSlot
   * @param {number} [killerSlot=-1]
   * @param {'blast'|'enemy'} [reason='blast']
   */
  sendPlayerHit(victimSlot, killerSlot = -1, reason = 'blast') {
    const tuple = packPlayerHitTuple(victimSlot, killerSlot, reason);
    const ok = this.sendCustomMessage({
      t: NET_MSG_TYPE.PLAYER_HIT,
      ph: [tuple],
      immediate: true
    });
    if (!ok) {
      this._pendingPlayerHits.push(tuple);
      if (this._pendingPlayerHits.length > MAX_PENDING_PLAYER_HITS) {
        this._pendingPlayerHits.length = MAX_PENDING_PLAYER_HITS;
      }
    }
  },

  /**
   * 高空弾幕チャットを即時バイパス送信（失敗時キュー保持・menu.js / network.js 互換）
   * @param {number} slot
   * @param {string} text
   */
  queueChat(slot, text) {
    const tuple = packChatTuple(slot, text);
    if (!tuple[1]) return;
    const ok = this.sendCustomMessage({
      t: NET_MSG_TYPE.CHAT,
      ch: [tuple],
      immediate: true
    });
    if (!ok) {
      this._pendingChats.push(tuple);
      if (this._pendingChats.length > MAX_PENDING_CHATS) {
        this._pendingChats.length = MAX_PENDING_CHATS;
      }
    }
  },

  /**
   * Late Join / ホスト移譲用：209bit 盤面圧縮スナップショットを1KB内で即時送信
   * @param {object|null} [netManager]
   */
  sendBoardSnapshot(netManager = null) {
    const nm = netManager || this._netManagerRef;
    if (!nm || !nm.isMultiplayerActive || !nm.isSDKAvailable) return;

    const snap = packBoardSnapshot(
      stageRuntime.grid,
      stageRuntime.cols,
      stageRuntime.rows,
      stageRuntime.seed,
      gameState.timeRemainingSec
    );

    const revealedItems = [];
    for (let i = 0; i < entities.items.length; i++) {
      const it = entities.items[i];
      if (it && !it.collected && !it.destroyed) {
        revealedItems.push(encodeItemToTuple(it));
        if (revealedItems.length >= 12) break;
      }
    }

    const packet = {
      t: NET_MSG_TYPE.BOARD_SYNC,
      bs: snap,
      it: revealedItems,
      immediate: true
    };

    // 1KB 安全予算を超える場合はアイテム配列を間引いて盤面ビットマスクを死守
    while (packet.it.length > 0) {
      const len = getUtf8ByteLength(JSON.stringify(this._decorateEnvelope(packet, nm)));
      if (len <= SAFE_PACKET_BUDGET_BYTES) break;
      packet.it.pop();
    }

    this.sendCustomMessage(packet, nm);
  },

  /**
   * 試合決着時の1〜4位確定順位通知を即時バイパス送信
   * @param {Array<Array<number>>} rankTuples packRankTuple() の配列
   * @param {string} [reason='timeup']
   */
  sendMatchEnd(rankTuples, reason = 'timeup') {
    this.sendCustomMessage({
      t: NET_MSG_TYPE.MATCH_END,
      rk: Array.isArray(rankTuples) ? rankTuples : [],
      rs: String(reason || 'timeup'),
      immediate: true
    });
  },

  /**
   * 状態変化時（被弾・色変更・スポーン等）の自機タプル即時割り込み送信
   * @param {object|null} [netManager]
   */
  forceImmediateSync(netManager = null) {
    const nm = netManager || this._netManagerRef;
    if (!nm || !nm.isMultiplayerActive || !nm.isSDKAvailable) return;

    const mySlot = Math.max(0, Math.min(MAX_PLAYERS - 1, Math.floor(safeFinite(nm.mySlot, 0))));
    const myPlayer = players[mySlot];
    if (!myPlayer) return;

    const isPlaying = gameState.phase === 'playing' && !gameState.isWaitingStart;
    const myTuple = encodePlayerToTuple(myPlayer, mySlot, Boolean(nm.isHost));

    this.sendCustomMessage(
      {
        t: NET_MSG_TYPE.TICK,
        p: [myTuple],
        act: isPlaying ? 1 : 0,
        immediate: true
      },
      nm
    );
  },

  /* ------------------------------------------------------------------------
   * 2.2 10Hz 定期ブロードキャストループ（1KB 事前バジェット配分・優先度順パッキング）
   * ---------------------------------------------------------------------- */

  /**
   * 10Hz（100ms 周期）の定期状態ブロードキャストを開始
   * @param {object} netManager NetworkManager インスタンス
   */
  start(netManager) {
    this.stop();
    this._netManagerRef = netManager || null;

    this._syncIntervalId = window.setInterval(() => {
      const nm = this._netManagerRef;
      if (!nm || !nm.isMultiplayerActive || !nm.isSDKAvailable) return;
      if (gameState.mode !== 'multi') return;

      const mySlot = Math.max(0, Math.min(MAX_PLAYERS - 1, Math.floor(safeFinite(nm.mySlot, 0))));
      const myPlayer = players[mySlot];
      if (!myPlayer) return;

      const isHost = Boolean(nm.isHost);
      const isPlaying = gameState.phase === 'playing' && !gameState.isWaitingStart;

      // 1) 基本パケットと事前容量予算（SAFE_PACKET_BUDGET_BYTES = 920B）初期化
      let budget = SAFE_PACKET_BUDGET_BYTES - COST_TICK_HEADER;
      const playerTuples = [];

      // 2) 【最優先】プレイヤー配列 p のパッキング
      //    - ホスト：自機 ＋ アクティブな空き枠CPUボット ＋ 他人間スロットの確定スコア同期（最大4枠）
      //    - ゲスト：自機スロット1件のみ
      if (isHost) {
        for (let s = 0; s < MAX_PLAYERS; s++) {
          const pl = players[s];
          if (!pl || !pl.active) continue;
          if (s === mySlot || pl.isAI) {
            playerTuples.push(encodePlayerToTuple(pl, s, s === mySlot));
            budget -= COST_PLAYER_TUPLE;
          }
        }
      } else {
        playerTuples.push(encodePlayerToTuple(myPlayer, mySlot, false));
        budget -= COST_PLAYER_TUPLE;
      }

      const packet = {
        t: NET_MSG_TYPE.TICK,
        p: playerTuples,
        act: isPlaying ? 1 : 0
      };

      // 3) ホスト権威の残り時間 tl 同梱（ゲスト側で平滑追従同期）
      if (isHost && isPlaying) {
        packet.tl = Math.max(0, round1(gameState.timeRemainingSec));
        budget -= COST_TIME_LEFT;
      }

      // 4) 差し戻し等で未送信の重要イベントキューを優先投入
      if (this._pendingChats.length > 0 && budget >= COST_CHAT_TUPLE) {
        const take = Math.min(2, Math.floor(budget / COST_CHAT_TUPLE), this._pendingChats.length);
        if (take > 0) {
          packet.ch = this._pendingChats.splice(0, take);
          budget -= take * COST_CHAT_TUPLE;
        }
      }

      if (this._pendingPlayerHits.length > 0 && budget >= COST_PLAYER_HIT_TUPLE) {
        const take = Math.min(4, Math.floor(budget / COST_PLAYER_HIT_TUPLE), this._pendingPlayerHits.length);
        if (take > 0) {
          packet.ph = this._pendingPlayerHits.splice(0, take);
          budget -= take * COST_PLAYER_HIT_TUPLE;
        }
      }

      if (this._pendingItemPicks.length > 0 && budget >= COST_ITEM_PICK_TUPLE) {
        const take = Math.min(4, Math.floor(budget / COST_ITEM_PICK_TUPLE), this._pendingItemPicks.length);
        if (take > 0) {
          packet.ip = this._pendingItemPicks.splice(0, take);
          budget -= take * COST_ITEM_PICK_TUPLE;
        }
      }

      if (isHost && this._pendingBombAcks.length > 0 && budget >= COST_BOMB_ACK_TUPLE) {
        const take = Math.min(4, Math.floor(budget / COST_BOMB_ACK_TUPLE), this._pendingBombAcks.length);
        if (take > 0) {
          packet.ba = this._pendingBombAcks.splice(0, take);
          budget -= take * COST_BOMB_ACK_TUPLE;
        }
      }

      if (isHost && this._pendingDetonates.length > 0 && budget >= COST_DETONATE_TUPLE) {
        const take = Math.min(4, Math.floor(budget / COST_DETONATE_TUPLE), this._pendingDetonates.length);
        if (take > 0) {
          packet.dt = this._pendingDetonates.splice(0, take);
          budget -= take * COST_DETONATE_TUPLE;
        }
      }

      // 5) 【ホスト専用】生存爆弾配列 b の優先パッキング（全端末の爆弾位置・導火線一致保証）
      if (isHost && isPlaying && entities.bombs.length > 0 && budget >= COST_BOMB_TUPLE) {
        const bombTuples = [];
        for (let i = 0; i < entities.bombs.length; i++) {
          if (budget < COST_BOMB_TUPLE) break;
          const b = entities.bombs[i];
          if (!b || !b.alive) continue;
          bombTuples.push(encodeBombToTuple(b));
          budget -= COST_BOMB_TUPLE;
        }
        if (bombTuples.length > 0) {
          packet.b = bombTuples;
        }
      }

      // 6) 【ホスト専用】生存敵キャラクター配列 en のバジェット内ローテーションパッキング
      if (isHost && isPlaying && entities.enemies.length > 0 && budget >= COST_ENEMY_TUPLE) {
        const aliveEnemies = [];
        for (let i = 0; i < entities.enemies.length; i++) {
          const en = entities.enemies[i];
          if (en && en.alive) aliveEnemies.push(en);
        }

        const totalAlive = aliveEnemies.length;
        if (totalAlive > 0) {
          const maxCanFit = Math.min(totalAlive, Math.floor(budget / COST_ENEMY_TUPLE), 10);
          const enemyTuples = [];
          const startIdx = this._enemySliceIndex % totalAlive;

          for (let k = 0; k < maxCanFit; k++) {
            const target = aliveEnemies[(startIdx + k) % totalAlive];
            enemyTuples.push(encodeEnemyToTuple(target));
            budget -= COST_ENEMY_TUPLE;
          }

          this._enemySliceIndex = (startIdx + maxCanFit) % totalAlive;
          if (enemyTuples.length > 0) {
            packet.en = enemyTuples;
          }
        }
      }

      // 7) 【ホスト専用】5フレームに1回、残余バジェット内で露出未回収アイテムを補完同期
      this._itemSyncCounter = (this._itemSyncCounter + 1) % 5;
      if (isHost && isPlaying && this._itemSyncCounter === 0 && budget >= COST_ITEM_TUPLE * 2) {
        const itemTuples = [];
        for (let i = 0; i < entities.items.length; i++) {
          if (budget < COST_ITEM_TUPLE) break;
          const it = entities.items[i];
          if (!it || !it.revealed || it.collected || it.destroyed) continue;
          itemTuples.push(encodeItemToTuple(it));
          budget -= COST_ITEM_TUPLE;
          if (itemTuples.length >= 6) break;
        }
        if (itemTuples.length > 0) {
          packet.it = itemTuples;
        }
      }

      // 8) 事前バジェットにより 1KB 未満に収束済みのため1回のシリアライズで送信
      this.sendCustomMessage(packet, nm);
    }, TICK_INTERVAL_MS);
  },

  /**
   * 定期ブロードキャストタイマー停止
   */
  stop() {
    if (this._syncIntervalId !== null) {
      window.clearInterval(this._syncIntervalId);
      this._syncIntervalId = null;
    }
  },

  /**
   * セッション終了・退出時の全タイマー＆キュー完全パージ
   */
  purge() {
    this.stop();
    this._netManagerRef = null;
    this._enemySliceIndex = 0;
    this._itemSyncCounter = 0;
    this._lastSentTime = 0;
    this._pendingDetonates.length = 0;
    this._pendingItemPicks.length = 0;
    this._pendingPlayerHits.length = 0;
    this._pendingBombAcks.length = 0;
    this._pendingChats.length = 0;
  },

  /* ------------------------------------------------------------------------
   * 2.3 低レベル単一キー { message } 送出エンジン（バイパス・差し戻し・1KBフェイルセーフ）
   * ---------------------------------------------------------------------- */

  /**
   * 同梱済みキュー配列をレートリミット／1KB超過時に安全に先頭差し戻しする内部ヘルパー
   * @param {object} msgObj
   */
  _requeueDroppedEvents(msgObj) {
    if (!msgObj || typeof msgObj !== 'object') return;

    if (Array.isArray(msgObj.ch) && msgObj.ch.length > 0) {
      this._pendingChats.unshift(...msgObj.ch);
      if (this._pendingChats.length > MAX_PENDING_CHATS) this._pendingChats.length = MAX_PENDING_CHATS;
    }
    if (Array.isArray(msgObj.ph) && msgObj.ph.length > 0) {
      this._pendingPlayerHits.unshift(...msgObj.ph);
      if (this._pendingPlayerHits.length > MAX_PENDING_PLAYER_HITS) this._pendingPlayerHits.length = MAX_PENDING_PLAYER_HITS;
    }
    if (Array.isArray(msgObj.ip) && msgObj.ip.length > 0) {
      this._pendingItemPicks.unshift(...msgObj.ip);
      if (this._pendingItemPicks.length > MAX_PENDING_ITEM_PICKS) this._pendingItemPicks.length = MAX_PENDING_ITEM_PICKS;
    }
    if (Array.isArray(msgObj.ba) && msgObj.ba.length > 0) {
      this._pendingBombAcks.unshift(...msgObj.ba);
      if (this._pendingBombAcks.length > MAX_PENDING_BOMB_ACKS) this._pendingBombAcks.length = MAX_PENDING_BOMB_ACKS;
    }
    if (Array.isArray(msgObj.dt) && msgObj.dt.length > 0) {
      this._pendingDetonates.unshift(...msgObj.dt);
      if (this._pendingDetonates.length > MAX_PENDING_DETONATES) this._pendingDetonates.length = MAX_PENDING_DETONATES;
    }
  },

  /**
   * AgentSDK.room.sendMessage({ message: rawString }) へ単一キーで安全送出
   * @param {object} msgObj
   * @param {object|null} [netManager=null]
   * @returns {boolean} 送信成功時 true
   */
  sendCustomMessage(msgObj, netManager = null) {
    if (
      typeof window === 'undefined' ||
      !window.AgentSDK ||
      !window.AgentSDK.room ||
      typeof window.AgentSDK.room.sendMessage !== 'function'
    ) {
      return false;
    }
    if (!msgObj || typeof msgObj !== 'object') return false;

    this._decorateEnvelope(msgObj, netManager);

    const msgType = msgObj.t || msgObj.e || msgObj.event || '';

    // 重要システム・ゲームプレイイベントはレートリミットを即時バイパス
    const isPriorityPacket = Boolean(
      msgObj.immediate ||
      msgType === NET_MSG_TYPE.START ||
      msgType === NET_MSG_TYPE.JOIN ||
      msgType === NET_MSG_TYPE.BOMB_REQ ||
      msgType === NET_MSG_TYPE.BOMB_ACK ||
      msgType === NET_MSG_TYPE.REMOTE_REQ ||
      msgType === NET_MSG_TYPE.DETONATE ||
      msgType === NET_MSG_TYPE.ITEM_PICK ||
      msgType === NET_MSG_TYPE.PLAYER_HIT ||
      msgType === NET_MSG_TYPE.CHAT ||
      msgType === NET_MSG_TYPE.BOARD_SYNC ||
      msgType === NET_MSG_TYPE.HOST_CLAIM ||
      msgType === NET_MSG_TYPE.MATCH_END ||
      msgType === 'START_GAME' ||
      msgType === 'SYS_ALERT' ||
      msgType === 'ROOM_MEMBERS_SYNC'
    );

    const now = (typeof performance !== 'undefined' && typeof performance.now === 'function')
      ? performance.now()
      : Date.now();

    // 通常 TICK のみ 25ms レートリミットを適用（スキップ時は同梱イベントを確実に差し戻し保護）
    if (!isPriorityPacket && (now - this._lastSentTime < NORMAL_RATE_LIMIT_MS)) {
      this._requeueDroppedEvents(msgObj);
      return false;
    }
    this._lastSentTime = now;

    try {
      let rawString = JSON.stringify(msgObj);
      let byteLength = getUtf8ByteLength(rawString);

      // 1KB 超過フェイルセーフ（低優先度配列から段階トリミング＆重要イベントは安全差し戻し）
      if (byteLength >= FAILSAFE_BYTE_LIMIT) {
        if (msgObj.it) {
          delete msgObj.it;
          rawString = JSON.stringify(msgObj);
          byteLength = getUtf8ByteLength(rawString);
        }
        if (byteLength >= FAILSAFE_BYTE_LIMIT && msgObj.en) {
          delete msgObj.en;
          rawString = JSON.stringify(msgObj);
          byteLength = getUtf8ByteLength(rawString);
        }
        if (byteLength >= FAILSAFE_BYTE_LIMIT && Array.isArray(msgObj.b) && msgObj.b.length > 4) {
          msgObj.b.length = 4;
          rawString = JSON.stringify(msgObj);
          byteLength = getUtf8ByteLength(rawString);
        }
        if (byteLength >= FAILSAFE_BYTE_LIMIT && msgObj.ch) {
          this._pendingChats.unshift(...msgObj.ch);
          if (this._pendingChats.length > MAX_PENDING_CHATS) this._pendingChats.length = MAX_PENDING_CHATS;
          delete msgObj.ch;
          rawString = JSON.stringify(msgObj);
          byteLength = getUtf8ByteLength(rawString);
        }
        if (byteLength >= FAILSAFE_BYTE_LIMIT && Array.isArray(msgObj.p) && msgObj.p.length > 1) {
          msgObj.p.length = 1;
          rawString = JSON.stringify(msgObj);
          byteLength = getUtf8ByteLength(rawString);
        }
        if (byteLength > MAX_PACKET_BYTES) {
          console.warn('[NetBroadcaster] Packet dropped after failsafe trim:', byteLength);
          return false;
        }
      }

      // 第9章 9.2 絶対厳守：単一キー { message } のみで送出（旧 msg_data 重複送信を完全排除）
      window.AgentSDK.room.sendMessage({ message: rawString });
      return true;
    } catch (err) {
      console.warn('[NetBroadcaster] sendMessage error:', err);
      this._requeueDroppedEvents(msgObj);
      return false;
    }
  }
};