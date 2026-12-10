/**
 * network.js
 * @version v2.0 (Vertical Bomberman AgentSDK v1.0.2 Manager, 2000ms Fake-Exit Guard, Slot-Invariant Host Promotion & 2-Stage Split-Brain Arbitration - Phase 24)
 * @changes
 *   - 旧アプリB v40.0.0 のスネーク用API（queueFoodPick / queueDropFood / broadcastKill / sendAIKill / dom.js 依存）を縦型スクロールボンバーマン4人マルチ専用の NetBroadcaster / net_protocol.js（単一キー { message } ＆ 極小タプル）へ完全刷新
 *   - 入室・作成直後の AgentSDK 偽退室エコーによる誤切断・誤リセットを防ぐ「入室後2000ms偽退室ガード（FAKE_EXIT_GUARD_MS）」を導入
 *   - 旧来の「Slot 0 引越し昇格」を撤廃し、汎用マスター設計書 v5.2.0 準拠の「スロット番号（0..3）不変の自律ホスト昇格（promoteToHost）」へ刷新（座標・色・IDねじれを物理根絶）
 *   - 2段階スプリットブレイン調停（第1段階: 若番スロット優先、第2段階: clientId 辞書順タイブレーカー）および降格時送信ロックアウト（_isSurrenderLocked）＋新ホスト同期受信による自律送信復帰を実装
 *   - safeExitCurrentRoom（型揺らぎ吸収・タイムアウト・250ms安定待機）・ゴースト部屋20件ローテーション除外・開始合図3連バースト（0/60/150ms）・4色ロボットパレット（ROBOT_COLORS）同期・チャット送信二重弾幕防止（net_handlers.js 表示責務一元化）を実装
 *
 * Tier 3 通信モジュール：AgentSDK v1.0.2 ルーム入退室管理・ホスト監視＆自律昇格・マルチイベント配送
 */

import {
  MAX_PLAYERS,
  ROBOT_COLORS,
  ROBOT_COLOR_CSS,
  CHAT_MAX_CHARS,
  truncateEmojiSafe,
  clamp,
  safeFinite
} from './constants.js?v=1';

import {
  gameState,
  players
} from './world_state.js?v=1';

import {
  NET_MSG_TYPE,
  generateClientId,
  parseNetEnvelope,
  decodeTupleToPlayer,
  decodeTupleToBomb,
  decodeTupleToEnemy,
  decodeTupleToItem,
  unpackBombReqTuple,
  unpackBombAckTuple,
  unpackDetonateTuple,
  unpackItemPickTuple,
  unpackPlayerHitTuple,
  unpackRankTuple,
  unpackChatTuple
} from './net_protocol.js?v=1';

import { NetBroadcaster } from './net_broadcaster.js?v=1';
import { Danmaku } from './danmaku.js?v=1';
import { Menu } from './menu.js?v=1';

/* ============================================================================
 * 1. 定数・ゴースト部屋除外キャッシュ・安全退室ヘルパー
 * ========================================================================== */

/** 直前に退出・解散したルームIDのキャッシュ上限（メモリリーク防止） */
const MAX_RECENT_ROOM_CACHE = 20;

/** 入室・作成直後に発生する AgentSDK 偽退室イベントの遮断保護窓（ms） */
const FAKE_EXIT_GUARD_MS = 2000;

/** ホストパケット途絶検知のタイムアウト閾値（初回受信後 / 初回受信前） */
const HOST_TIMEOUT_AFTER_FIRST_MS = 5000;
const HOST_TIMEOUT_BEFORE_FIRST_MS = 8000;

/** 直前に退出・解散したルームIDのローテーション集合 */
const _recentlyExitedRoomIds = new Set();

/**
 * 退出済みルームIDを上限20件ローテーション付きで記録
 * @param {string|number|null} roomId
 */
function addRecentlyExitedRoomId(roomId) {
  if (roomId === null || roomId === undefined) return;
  const strId = String(roomId).trim();
  if (!strId) return;

  if (_recentlyExitedRoomIds.size >= MAX_RECENT_ROOM_CACHE) {
    const oldest = _recentlyExitedRoomIds.values().next().value;
    if (oldest !== undefined) {
      _recentlyExitedRoomIds.delete(oldest);
    }
  }
  _recentlyExitedRoomIds.add(strId);
}

/**
 * 安全かつ確実に現在ルームを脱出・解散するヘルパー
 * レスポンス型揺らぎ（room_id / roomId / dataネスト）を吸収し、最大800ms＋250ms安定待機で完了させる
 * @param {string|null} [targetRoomId=null] これから入る予定の目標ルームID（一致時は不要 exit をスキップ）
 */
async function safeExitCurrentRoom(targetRoomId = null) {
  if (typeof window === 'undefined' || !window.AgentSDK || !window.AgentSDK.room) return;

  try {
    let activeRoomId = null;

    if (typeof window.AgentSDK.room.getRoomId === 'function') {
      try {
        const res = await window.AgentSDK.room.getRoomId();
        const rawId =
          (res && (res.room_id ?? res.roomId)) ??
          (res && res.data && (res.data.room_id ?? res.data.roomId));
        if (rawId !== undefined && rawId !== null && String(rawId).trim() !== '') {
          activeRoomId = String(rawId).trim();
        }
      } catch (idErr) {
        console.warn('[NetworkManager] getRoomId query error:', idErr);
      }
    }

    if (targetRoomId && activeRoomId && String(activeRoomId) === String(targetRoomId)) {
      return;
    }

    if (activeRoomId) {
      addRecentlyExitedRoomId(activeRoomId);
    }

    if (typeof window.AgentSDK.room.exit === 'function') {
      const exitPromise = window.AgentSDK.room.exit();
      const timeoutPromise = new Promise((resolve) => window.setTimeout(() => resolve({ timeout: true }), 800));
      await Promise.race([exitPromise, timeoutPromise]);
      await new Promise((resolve) => window.setTimeout(resolve, 250));
    }
  } catch (err) {
    console.warn('[NetworkManager] safeExitCurrentRoom caught:', err);
  }
}

/**
 * 現在時刻（ms）を安全取得
 * @returns {number}
 */
function nowMs() {
  return (typeof performance !== 'undefined' && typeof performance.now === 'function')
    ? performance.now()
    : Date.now();
}

/**
 * 初期空きスロットデータを生成（4色ロボットパレット連動）
 * @param {number} slotIdx 0..3
 * @param {boolean} isHostSlot
 * @returns {object}
 */
function createDefaultSlot(slotIdx, isHostSlot = false) {
  const safeIdx = clamp(Math.floor(safeFinite(slotIdx, 0)), 0, MAX_PLAYERS - 1);
  return {
    slot: safeIdx,
    clientId: null,
    userId: null,
    name: isHostSlot ? 'ホスト' : `CPU ${safeIdx + 1}`,
    colorIdx: safeIdx % ROBOT_COLORS.length,
    color: ROBOT_COLOR_CSS[safeIdx % ROBOT_COLOR_CSS.length],
    portrait: '',
    isAI: !isHostSlot,
    isHost: isHostSlot,
    joinTime: 0
  };
}

/* ============================================================================
 * 2. AgentSDK v1.0.2 マルチプレイ通信マネージャー（NetworkManager）
 * ========================================================================== */

export const NetworkManager = {
  isSDKAvailable: typeof window !== 'undefined' && Boolean(window.AgentSDK),
  currentRoomId: null,
  clientId: generateClientId(),
  myUser: { name: 'あなた', user_id: 'local_user', portrait: '' },

  /** 全4スロット（0..3）メンバー状態配列 */
  slots: Array.from({ length: MAX_PLAYERS }, (_, i) => createDefaultSlot(i, i === 0)),

  isHost: false,
  hostSlot: 0,
  isMultiplayerActive: false,
  mySlot: 0,
  currentSeed: 12345678,

  _isCreatingRoom: false,
  _isJoiningRoom: false,
  _joinedAtMs: 0,

  _hasRegisteredListener: false,
  _watchdogIntervalId: null,
  _lastHostPacketTime: 0,
  _hasReceivedFirstHostPacket: false,
  _isPromoting: false,
  _isSurrenderLocked: false,

  /** Tier 3/4 連携コールバック群（net_handlers.js / host_migration.js / main.js から登録） */
  callbacks: {
    onUserInfoUpdated: null,
    onSlotsUpdated: null,
    onSeedReceived: null,
    onGameStart: null,
    onRemotePlayerUpdate: null,
    onTimeLeftSync: null,
    onBombsSync: null,
    onEnemiesSync: null,
    onItemsSync: null,
    onBombReq: null,
    onBombAck: null,
    onRemoteReq: null,
    onDetonate: null,
    onItemPicked: null,
    onPlayerHit: null,
    onBoardSnapshot: null,
    onMatchEnd: null,
    onChatReceived: null,
    onHostPromoted: null,
    onSurrenderedAsHost: null,
    onUserExited: null,
    onWorldPurged: null
  },

  /**
   * 受信・状態遷移コールバックを一括登録（既存コールバックとマージ）
   * @param {object} cb
   */
  setCallbacks(cb) {
    if (!cb || typeof cb !== 'object') return;
    this.callbacks = { ...this.callbacks, ...cb };
  },

  /* ------------------------------------------------------------------------
   * 2.1 送信ブリッジ API（サレンダーロック中は送出を完全遮断）
   * ---------------------------------------------------------------------- */

  /**
   * 高空弾幕チャット送信（menu.js 側で自画面表示済みのため、ここでは通信送出のみ実行）
   * @param {string} messageText
   */
  queueChat(messageText) {
    if (!messageText) return;
    if (!this.isMultiplayerActive || this._isSurrenderLocked) return;

    const cleanText = truncateEmojiSafe(String(messageText).trim(), CHAT_MAX_CHARS);
    if (!cleanText) return;

    NetBroadcaster.queueChat(this.mySlot, cleanText);
  },

  /**
   * ゲスト→ホスト 爆弾設置要求
   * @param {number} reqId
   * @param {number} col
   * @param {number} row
   */
  sendBombReq(reqId, col, row) {
    if (!this.isMultiplayerActive || this._isSurrenderLocked) return;
    NetBroadcaster.sendBombReq(reqId, this.mySlot, col, row);
  },

  /**
   * ホスト→全端末 爆弾設置確定／却下
   * @param {number} reqId
   * @param {boolean} accepted
   * @param {object|null} [bomb=null]
   */
  sendBombAck(reqId, accepted, bomb = null) {
    if (!this.isMultiplayerActive || !this.isHost || this._isSurrenderLocked) return;
    NetBroadcaster.sendBombAck(reqId, accepted, bomb);
  },

  /**
   * ゲスト→ホスト リモコン FIFO 起爆要求
   */
  sendRemoteReq() {
    if (!this.isMultiplayerActive || this._isSurrenderLocked) return;
    NetBroadcaster.sendRemoteReq(this.mySlot);
  },

  /**
   * ホスト→全端末 爆弾起爆通知
   * @param {object} bomb
   * @param {number} chainId
   * @param {number} [chainDepth=0]
   */
  sendDetonate(bomb, chainId, chainDepth = 0) {
    if (!this.isMultiplayerActive || !this.isHost || this._isSurrenderLocked) return;
    NetBroadcaster.sendDetonate(bomb, chainId, chainDepth);
  },

  /**
   * アイテム取得通知
   * @param {number} itemId
   * @param {number} col
   * @param {number} row
   */
  sendItemPick(itemId, col, row) {
    if (!this.isMultiplayerActive || this._isSurrenderLocked) return;
    NetBroadcaster.sendItemPick(itemId, this.mySlot, col, row);
  },

  /**
   * 対人自己判定主義：自機被弾／撃破申告
   * @param {number} [killerSlot=-1]
   * @param {'blast'|'enemy'} [reason='blast']
   */
  sendPlayerHit(killerSlot = -1, reason = 'blast') {
    if (!this.isMultiplayerActive || this._isSurrenderLocked) return;
    NetBroadcaster.sendPlayerHit(this.mySlot, killerSlot, reason);
  },

  /**
   * 209bit 盤面スナップショット送信（ホスト専用）
   */
  sendBoardSnapshot() {
    if (!this.isMultiplayerActive || !this.isHost || this._isSurrenderLocked) return;
    NetBroadcaster.sendBoardSnapshot(this);
  },

  /**
   * 試合決着・1〜4位順位通知（ホスト専用）
   * @param {Array<Array<number>>} rankTuples
   * @param {string} [reason='timeup']
   */
  sendMatchEnd(rankTuples, reason = 'timeup') {
    if (!this.isMultiplayerActive || !this.isHost || this._isSurrenderLocked) return;
    NetBroadcaster.sendMatchEnd(rankTuples, reason);
  },

  /**
   * 自機状態の即時割り込み送信（着せ替え色変更・被弾・スポーン等）
   */
  forceImmediateSync() {
    if (!this.isMultiplayerActive || this._isSurrenderLocked) return;
    NetBroadcaster.forceImmediateSync(this);
  },

  /**
   * 自機4色パレット変更をスロット情報へ反映し即座に同期通知する
   * @param {number} colorIdx 0..3
   */
  updateMyColor(colorIdx) {
    const safeIdx = clamp(Math.floor(safeFinite(colorIdx, 0)), 0, ROBOT_COLORS.length - 1);
    const css = ROBOT_COLOR_CSS[safeIdx] || ROBOT_COLOR_CSS[0];
    if (this.slots[this.mySlot]) {
      this.slots[this.mySlot].colorIdx = safeIdx;
      this.slots[this.mySlot].color = css;
    }
    if (players[this.mySlot]) {
      players[this.mySlot].colorIdx = safeIdx;
    }
    if (this.isMultiplayerActive && !this._isSurrenderLocked) {
      this.forceImmediateSync();
    }
  },

  /**
   * 開始合図 3連バースト送信（0ms / 60ms / 150ms：パケットロス・レートリミット完全救済）
   */
  broadcastStartGame() {
    if (!this.isMultiplayerActive || !this.isHost || this._isSurrenderLocked) return;

    const packet = {
      t: NET_MSG_TYPE.START,
      sd: this.currentSeed,
      hs: this.mySlot,
      immediate: true
    };

    this._sendCustomMessage(packet);

    window.setTimeout(() => {
      if (this.isMultiplayerActive && this.isHost && !this._isSurrenderLocked) {
        this._sendCustomMessage(packet);
      }
    }, 60);

    window.setTimeout(() => {
      if (this.isMultiplayerActive && this.isHost && !this._isSurrenderLocked) {
        this._sendCustomMessage(packet);
      }
    }, 150);
  },

  /* ------------------------------------------------------------------------
   * 2.2 GRAVITY ユーザー認証 ＆ AgentSDK 受信リスナー単一登録
   * ---------------------------------------------------------------------- */

  /**
   * GRAVITY AgentSDK からユーザー情報（真の内部 user_id / 名前 / アバター）を取得（最大3回リトライ）
   * @returns {Promise<{user_id: string, name: string, portrait: string}>}
   */
  async init() {
    this.isSDKAvailable = typeof window !== 'undefined' && Boolean(window.AgentSDK);
    if (!this.isSDKAvailable || !window.AgentSDK.user || typeof window.AgentSDK.user.getMyUserInfo !== 'function') {
      return this.myUser;
    }

    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const res = await window.AgentSDK.user.getMyUserInfo();
        const uData = res && res.data ? res.data : res;
        if (uData && (uData.name || uData.user_name || uData.nickname)) {
          const resolvedName = String(uData.name || uData.user_name || uData.nickname).trim() || 'あなた';
          const portraitUrl = String(uData.portrait || uData.portait || uData.avatar || '').trim();
          const uid = String(uData.user_id || uData.uid || 'local_user').trim();

          this.myUser = {
            user_id: uid,
            name: resolvedName,
            portrait: portraitUrl
          };
          window.GRAVITY_USER_NAME = resolvedName;

          if (players[this.mySlot]) {
            players[this.mySlot].name = resolvedName;
            players[this.mySlot].userId = uid;
            players[this.mySlot].portrait = portraitUrl;
          }
          if (this.slots[this.mySlot]) {
            this.slots[this.mySlot].name = resolvedName;
            this.slots[this.mySlot].userId = uid;
            this.slots[this.mySlot].portrait = portraitUrl;
          }

          if (this.callbacks.onUserInfoUpdated) {
            this.callbacks.onUserInfoUpdated(this.myUser);
          }
          return this.myUser;
        }
      } catch (err) {
        console.warn(`[NetworkManager] getMyUserInfo failed (${attempt}/3):`, err);
        await new Promise((resolve) => window.setTimeout(resolve, 400));
      }
    }
    return this.myUser;
  },

  /**
   * AgentSDK.room.receiveMessage を単一登録
   */
  ensureMessageListener() {
    if (!this.isSDKAvailable || this._hasRegisteredListener) return;
    if (!window.AgentSDK || !window.AgentSDK.room || typeof window.AgentSDK.room.receiveMessage !== 'function') return;
    this._hasRegisteredListener = true;

    try {
      window.AgentSDK.room.receiveMessage((payload) => {
        if (!payload) return;
        const type = payload.type || (payload.data && payload.data.type);
        const data = payload.data !== undefined ? payload.data : payload;

        switch (type) {
          case 'aitools_game_joinroom':
            this._handleUserJoined(data);
            break;
          case 'aitools_game_exitroom':
            this._handleUserExited(data);
            break;
          case 'aitools_game_sendmsg':
            this._handleCustomMessage(payload);
            break;
          default:
            if (
              payload.message ||
              payload.msg_data ||
              payload.t ||
              payload.e ||
              payload.event ||
              (payload.data && (payload.data.message || payload.data.msg_data))
            ) {
              this._handleCustomMessage(payload);
            }
            break;
        }
      });
    } catch (err) {
      console.warn('[NetworkManager] receiveMessage setup failed:', err);
    }
  },

  /* ------------------------------------------------------------------------
   * 2.3 ルーム作成・入室・公開一覧取得・退室
   * ---------------------------------------------------------------------- */

  /**
   * 公開／プライベートルームを作成し、Slot 0 ホストとして開始待機状態へ入る
   * @param {boolean} [isPrivate=false]
   * @returns {Promise<string|null>}
   */
  async createRoom(isPrivate = false) {
    this.isSDKAvailable = typeof window !== 'undefined' && Boolean(window.AgentSDK);
    if (!this.isSDKAvailable || !window.AgentSDK.room) {
      Danmaku.push('システム', 'マルチプレイはGRAVITYアプリ内で利用できます', '#f43f5e', true);
      return null;
    }

    if (this._isCreatingRoom || this._isJoiningRoom) return null;
    this._isCreatingRoom = true;

    try {
      await this.init();

      if (this.currentRoomId) {
        addRecentlyExitedRoomId(this.currentRoomId);
      }
      await safeExitCurrentRoom(null);
      this.purgeLocalWorldState();

      const permission = isPrivate ? 1 : 0;
      const res = await window.AgentSDK.room.create({
        max_players: MAX_PLAYERS,
        room_permission: permission
      });

      const createdRoomIdRaw =
        (res && res.data && (res.data.room_id ?? res.data.roomId)) ??
        (res && (res.room_id ?? res.roomId));
      const isOkCode =
        res &&
        (res.errno === 0 || res.errno === '0' || res.code === 0 || res.code === '0' || Boolean(createdRoomIdRaw));

      if (!isOkCode || !createdRoomIdRaw) {
        const errMsg = (res && (res.errmsg || res.msg || res.message)) || 'ルームを作成できませんでした';
        Danmaku.push('作成失敗', errMsg, '#f43f5e', true);
        return null;
      }

      const createdRoomId = String(createdRoomIdRaw).trim();
      this.currentRoomId = createdRoomId;
      _recentlyExitedRoomIds.delete(createdRoomId);

      this.clientId = generateClientId();
      this.ensureMessageListener();

      this.isHost = true;
      this.hostSlot = 0;
      this.mySlot = 0;
      this.isMultiplayerActive = true;
      this._isSurrenderLocked = false;
      this._joinedAtMs = nowMs();
      this.currentSeed = (Math.floor(Math.random() * 89999999) + 10000000) >>> 0;

      const myName = (typeof window !== 'undefined' && window.GRAVITY_USER_NAME) || this.myUser.name;
      const myColorIdx = clamp(Math.floor(safeFinite(players[0] && players[0].colorIdx, 0)), 0, ROBOT_COLORS.length - 1);

      this.slots[0] = {
        slot: 0,
        clientId: this.clientId,
        userId: this.myUser.user_id,
        name: myName,
        colorIdx: myColorIdx,
        color: ROBOT_COLOR_CSS[myColorIdx],
        portrait: this.myUser.portrait || '',
        isAI: false,
        isHost: true,
        joinTime: this._joinedAtMs
      };
      for (let i = 1; i < MAX_PLAYERS; i++) {
        this.slots[i] = createDefaultSlot(i, false);
      }

      this._stopHostWatchdog();
      this._startBroadcasting();
      this._notifySlotsChanged();

      return this.currentRoomId;
    } catch (err) {
      console.error('[NetworkManager] createRoom exception:', err);
      Danmaku.push('通信エラー', 'ルーム作成中にエラーが発生しました', '#f43f5e', true);
      return null;
    } finally {
      window.setTimeout(() => {
        this._isCreatingRoom = false;
      }, 600);
    }
  },

  /**
   * 指定ルームIDへゲスト参加する（入室後2000ms偽退室ガード開始）
   * @param {string|number} roomId
   * @returns {Promise<{success: boolean, msg?: string}>}
   */
  async joinRoom(roomId) {
    this.isSDKAvailable = typeof window !== 'undefined' && Boolean(window.AgentSDK);
    if (!this.isSDKAvailable || !window.AgentSDK.room || !roomId) {
      return { success: false, msg: '無効な操作です' };
    }

    if (this._isCreatingRoom || this._isJoiningRoom) {
      return { success: false, msg: '処理中です' };
    }
    this._isJoiningRoom = true;
    const safeRoomId = String(roomId).trim();

    try {
      await this.init();

      if (this.currentRoomId && String(this.currentRoomId) !== safeRoomId) {
        addRecentlyExitedRoomId(this.currentRoomId);
      }
      await safeExitCurrentRoom(safeRoomId);
      this.purgeLocalWorldState();

      const res = await window.AgentSDK.room.join({ room_id: safeRoomId });
      const joinedId =
        (res && res.data && (res.data.room_id ?? res.data.roomId)) ??
        (res && (res.room_id ?? res.roomId));
      const isSuccess =
        res &&
        (res.errno === 0 || res.errno === '0' || res.code === 0 || res.code === '0' || Boolean(joinedId));

      if (!isSuccess && res && (res.errno !== undefined || res.code !== undefined)) {
        const errMsg = res.errmsg || res.msg || res.message || '入室できませんでした';
        Danmaku.push('エラー', errMsg, '#f43f5e', true);
        return { success: false, msg: errMsg };
      }

      this.currentRoomId = safeRoomId;
      _recentlyExitedRoomIds.delete(safeRoomId);

      this.clientId = generateClientId();
      this.ensureMessageListener();

      this.isHost = false;
      this.hostSlot = 0;
      this.mySlot = 1; // ホストからの ROOM_MEMBERS_SYNC で正式スロットへ確定更新される
      this.isMultiplayerActive = true;
      this._isSurrenderLocked = false;
      this._joinedAtMs = nowMs();

      const myName = (typeof window !== 'undefined' && window.GRAVITY_USER_NAME) || this.myUser.name;
      const myColorIdx = clamp(Math.floor(safeFinite(players[0] && players[0].colorIdx, 1)), 0, ROBOT_COLORS.length - 1);

      for (let i = 0; i < MAX_PLAYERS; i++) {
        this.slots[i] = createDefaultSlot(i, i === 0);
      }
      this.slots[1] = {
        slot: 1,
        clientId: this.clientId,
        userId: this.myUser.user_id,
        name: myName,
        colorIdx: myColorIdx,
        color: ROBOT_COLOR_CSS[myColorIdx],
        portrait: this.myUser.portrait || '',
        isAI: false,
        isHost: false,
        joinTime: this._joinedAtMs
      };

      this._startHostWatchdog();
      this._startBroadcasting();
      this._notifySlotsChanged();

      // ホストへ正式入室リクエストを送信
      window.setTimeout(() => {
        if (!this.isMultiplayerActive) return;
        this._sendCustomMessage({
          t: NET_MSG_TYPE.JOIN,
          uid: this.myUser.user_id,
          nm: myName,
          pt: this.myUser.portrait || '',
          ci: myColorIdx,
          immediate: true
        });
      }, 100);

      return { success: true };
    } catch (err) {
      console.error('[NetworkManager] joinRoom exception:', err);
      Danmaku.push('通信エラー', '入室中にエラーが発生しました', '#f43f5e', true);
      return { success: false, msg: 'ネットワーク通信例外' };
    } finally {
      window.setTimeout(() => {
        this._isJoiningRoom = false;
      }, 600);
    }
  },

  /**
   * 参加可能な公開ルーム一覧を取得（退出済みゴースト部屋＆満室を除外）
   * @returns {Promise<Array<object>>}
   */
  async getPublicRooms() {
    this.isSDKAvailable = typeof window !== 'undefined' && Boolean(window.AgentSDK);
    if (!this.isSDKAvailable || !window.AgentSDK.room || typeof window.AgentSDK.room.getPublicRoomList !== 'function') {
      return [];
    }
    try {
      const res = await window.AgentSDK.room.getPublicRoomList();
      let list = null;
      if (res) {
        if (Array.isArray(res)) list = res;
        else if (res.data && Array.isArray(res.data.list)) list = res.data.list;
        else if (res.data && Array.isArray(res.data)) list = res.data;
        else if (Array.isArray(res.list)) list = res.list;
      }
      if (Array.isArray(list)) {
        return list.filter((r) => {
          const rId = String(r.room_id ?? r.roomId ?? '').trim();
          if (!rId) return false;
          if (_recentlyExitedRoomIds.has(rId)) return false;
          if (this.currentRoomId && String(this.currentRoomId) === rId) return false;
          const num = Number(r.gamer_num ?? r.gamerNum ?? 0);
          return num > 0 && num < MAX_PLAYERS;
        });
      }
    } catch (err) {
      console.warn('[NetworkManager] getPublicRoomList failed:', err);
    }
    return [];
  },

  /**
   * ルームから安全に退出して通信状態を完全リセット
   */
  async exitRoom() {
    if (this.currentRoomId) {
      addRecentlyExitedRoomId(this.currentRoomId);
    }
    this.purgeLocalWorldState();
    await safeExitCurrentRoom(null);

    this.currentRoomId = null;
    this.isHost = false;
    this.hostSlot = 0;
    this.isMultiplayerActive = false;
    this.mySlot = 0;
    this._isSurrenderLocked = false;
    this._joinedAtMs = 0;
    for (let i = 0; i < MAX_PLAYERS; i++) {
      this.slots[i] = createDefaultSlot(i, i === 0);
    }
    this._notifySlotsChanged();
  },

  /* ------------------------------------------------------------------------
   * 2.4 入退室ハンドリング（2000ms 偽退室ガード ＆ Late Join 盤面同期）
   * ---------------------------------------------------------------------- */

  _notifySlotsChanged() {
    if (this.callbacks.onSlotsUpdated) {
      try {
        this.callbacks.onSlotsUpdated(this.slots);
      } catch (err) {
        console.warn('[NetworkManager] onSlotsUpdated error:', err);
      }
    }
    Menu.updateParticipants(this.slots);
  },

  _broadcastMembersSync(isPlaying) {
    this._sendCustomMessage({
      e: 'ROOM_MEMBERS_SYNC',
      hs: this.hostSlot,
      hcid: this.clientId,
      slots: this.slots,
      seed: this.currentSeed,
      act: isPlaying ? 1 : 0,
      immediate: true
    });
  },

  _handleUserJoined(data) {
    if (!this.isHost || !data) return;

    const userId = String(data.uid || data.user_id || data.userId || '').trim();
    const remoteCid = data.cid || data.clientId || null;
    if (!userId || userId === String(this.myUser.user_id)) return;

    const guestName = String(data.nm || data.name || data.user_name || 'ゲスト').trim() || 'ゲスト';
    const guestPortrait = String(data.pt || data.portrait || data.portait || data.avatar || '').trim();

    let targetSlot = this.slots.findIndex((s) => s.userId && String(s.userId) === userId);
    if (targetSlot === -1) {
      for (let i = 0; i < MAX_PLAYERS; i++) {
        if (i === this.mySlot) continue;
        if (this.slots[i].isAI) {
          targetSlot = i;
          break;
        }
      }
    }
    if (targetSlot === -1) return;

    const requestedColorIdx = Number.isFinite(data.ci)
      ? clamp(Math.floor(data.ci), 0, ROBOT_COLORS.length - 1)
      : (targetSlot % ROBOT_COLORS.length);

    this.slots[targetSlot] = {
      slot: targetSlot,
      clientId: remoteCid,
      userId,
      name: guestName,
      colorIdx: requestedColorIdx,
      color: ROBOT_COLOR_CSS[requestedColorIdx],
      portrait: guestPortrait,
      isAI: false,
      isHost: false,
      joinTime: nowMs()
    };

    const isPlaying = gameState.phase === 'playing' && !gameState.isWaitingStart;
    this._broadcastMembersSync(isPlaying);

    this._sendCustomMessage({
      e: 'SYS_ALERT',
      sender: guestName,
      text: '入室しました',
      col: ROBOT_COLOR_CSS[requestedColorIdx],
      immediate: true
    });

    // 対戦中の途中参加（Late Join）の場合は開始通知＋209bit盤面スナップショットを即時追送
    if (isPlaying) {
      this._sendCustomMessage({
        t: NET_MSG_TYPE.START,
        sd: this.currentSeed,
        hs: this.hostSlot,
        late: 1,
        immediate: true
      });
      window.setTimeout(() => {
        if (this.isMultiplayerActive && this.isHost && !this._isSurrenderLocked) {
          NetBroadcaster.sendBoardSnapshot(this);
        }
      }, 120);
    }

    this._notifySlotsChanged();
    Danmaku.push(guestName, '入室しました', ROBOT_COLOR_CSS[requestedColorIdx], false);
  },

  _handleUserExited(data) {
    if (!data || !this.isMultiplayerActive) return;

    const userId = String(data.user_id || data.userId || data.uid || '').trim();
    const now = nowMs();

    // 【2000ms 偽退室ガード】入室・作成直後 2000ms 以内の自己偽退室エコーを完全遮断
    if (userId && userId === String(this.myUser.user_id)) {
      if ((now - this._joinedAtMs) < FAKE_EXIT_GUARD_MS) {
        return;
      }
      return;
    }

    const slotIdx = this.slots.findIndex((s) => s.userId && String(s.userId) === userId);
    if (slotIdx === -1) return;

    // 対象プレイヤーの入室直後 2000ms 以内の不安定エコーも遮断
    const slotJoinTime = safeFinite(this.slots[slotIdx].joinTime, 0);
    if (slotJoinTime > 0 && (now - slotJoinTime) < FAKE_EXIT_GUARD_MS) {
      return;
    }

    const exitedName = this.slots[slotIdx].name || `P${slotIdx + 1}`;
    const wasHostExited = (slotIdx === this.hostSlot && !this.isHost);
    const isPlaying = gameState.phase === 'playing' && !gameState.isWaitingStart;

    // 抜けたスロットを空き枠（CPUボット枠）へ安全リセット（他プレイヤーのスロット番号は不変）
    this.slots[slotIdx] = createDefaultSlot(slotIdx, false);

    if (this.callbacks.onUserExited) {
      this.callbacks.onUserExited(slotIdx);
    }

    Danmaku.push(exitedName, '退室しました', '#64748b', false);

    if (this.isHost) {
      this._sendCustomMessage({
        e: 'SYS_ALERT',
        sender: exitedName,
        text: '退室しました',
        col: '#64748b',
        immediate: true
      });
      this._broadcastMembersSync(isPlaying);
    }

    this._notifySlotsChanged();

    // ホスト退室時はスロット不変のまま最も若い人間スロットが自律ホスト昇格
    if (wasHostExited) {
      this._evaluateHostPromotion();
    }
  },

  /* ------------------------------------------------------------------------
   * 2.5 ホスト監視ウォッチドッグ ＆ スロット不変自律昇格 ＆ 2段階調停
   * ---------------------------------------------------------------------- */

  _startHostWatchdog() {
    this._stopHostWatchdog();
    this._lastHostPacketTime = nowMs();
    this._hasReceivedFirstHostPacket = false;

    this._watchdogIntervalId = window.setInterval(() => {
      if (!this.isMultiplayerActive || this.isHost) {
        this._stopHostWatchdog();
        return;
      }

      const elapsed = nowMs() - this._lastHostPacketTime;
      const threshold = this._hasReceivedFirstHostPacket
        ? HOST_TIMEOUT_AFTER_FIRST_MS
        : HOST_TIMEOUT_BEFORE_FIRST_MS;

      if (elapsed > threshold) {
        console.warn(`[NetworkManager] Host packet timeout (${Math.round(elapsed)}ms). Promoting to host.`);
        this.promoteToHost();
      }
    }, 500);
  },

  _stopHostWatchdog() {
    if (this._watchdogIntervalId !== null) {
      window.clearInterval(this._watchdogIntervalId);
      this._watchdogIntervalId = null;
    }
  },

  /**
   * 生存中の最若番人間スロットを確認し、自分が最若番なら即時昇格、それ以外は少し待ってウォッチドッグへ委ねる
   */
  _evaluateHostPromotion() {
    let lowestHumanSlot = this.mySlot;
    for (let i = 0; i < MAX_PLAYERS; i++) {
      const s = this.slots[i];
      if (s && !s.isAI) {
        lowestHumanSlot = i;
        break;
      }
    }
    if (lowestHumanSlot === this.mySlot) {
      this.promoteToHost();
    } else {
      // 最若番候補からの HOST_CLAIM を待つためウォッチドッグを継続
      this._lastHostPacketTime = nowMs() - (HOST_TIMEOUT_AFTER_FIRST_MS - 1800);
    }
  },

  /**
   * スロット番号（0..3）不変の自律ホスト昇格
   * ※旧来の Slot 0 引越しを完全廃止し、mySlot を一切変更せず hostSlot = mySlot として権威を引き継ぐ
   */
  promoteToHost() {
    if (this._isPromoting || this.isHost || !this.isMultiplayerActive) return;
    this._isPromoting = true;
    this._stopHostWatchdog();

    this.isHost = true;
    this.hostSlot = this.mySlot;
    this._isSurrenderLocked = false;

    for (let i = 0; i < MAX_PLAYERS; i++) {
      if (this.slots[i]) {
        this.slots[i].isHost = (i === this.mySlot);
      }
    }
    if (this.slots[this.mySlot]) {
      this.slots[this.mySlot].clientId = this.clientId;
      this.slots[this.mySlot].userId = this.myUser.user_id;
      this.slots[this.mySlot].isAI = false;
      this.slots[this.mySlot].isHost = true;
    }

    const isPlaying = gameState.phase === 'playing' && !gameState.isWaitingStart;

    // 1) ホスト権威宣言（2段階スプリットブレイン調停対応）
    this._sendCustomMessage({
      t: NET_MSG_TYPE.HOST_CLAIM,
      hs: this.mySlot,
      sd: this.currentSeed,
      act: isPlaying ? 1 : 0,
      immediate: true
    });

    // 2) 最新メンバーリスト同期
    this._broadcastMembersSync(isPlaying);

    // 3) ホスト移譲コールバック（Phase 25 host_migration.js が盤面・爆弾・敵・CPU制御を引き継ぐ）
    if (this.callbacks.onHostPromoted) {
      try {
        this.callbacks.onHostPromoted(this.mySlot);
      } catch (err) {
        console.warn('[NetworkManager] onHostPromoted error:', err);
      }
    }

    this._notifySlotsChanged();
    this._isPromoting = false;
  },

  /**
   * 2段階スプリットブレイン調停（第1段階: 若番スロット勝利 / 第2段階: clientId 辞書順タイブレーカー）
   * 敗北時は即座にサレンダー降格＋送信ロックアウト（_isSurrenderLocked = true）を実行
   * @param {number} remoteHostSlot
   * @param {string} remoteClientId
   * @returns {boolean} サレンダー降格した場合 true
   */
  _arbitrateSplitBrain(remoteHostSlot, remoteClientId) {
    if (!this.isHost) return false;
    if (remoteClientId && remoteClientId === this.clientId) return false;

    let shouldSurrender = false;
    if (remoteHostSlot !== this.mySlot) {
      // 第1段階：より若いスロット番号を持つホストが優先権を持つ
      if (this.mySlot > remoteHostSlot) {
        shouldSurrender = true;
      }
    } else if (remoteClientId && this.clientId > remoteClientId) {
      // 第2段階：同一スロット衝突時は clientId の辞書順比較で決定的勝敗を確定
      shouldSurrender = true;
    }

    if (!shouldSurrender) return false;

    console.warn(
      `[NetworkManager] Split-brain resolved -> surrendering to slot ${remoteHostSlot} (${remoteClientId || 'unknown'})`
    );

    this.isHost = false;
    this.hostSlot = clamp(Math.floor(safeFinite(remoteHostSlot, 0)), 0, MAX_PLAYERS - 1);
    if (this.slots[this.mySlot]) {
      this.slots[this.mySlot].isHost = false;
    }

    // サレンダーロック：新ホストからの正規メンバー同期を受け取るまで送信を一時遮断
    this._isSurrenderLocked = true;
    NetBroadcaster.stop();
    this._startHostWatchdog();

    if (this.callbacks.onSurrenderedAsHost) {
      try {
        this.callbacks.onSurrenderedAsHost();
      } catch (err) {
        console.warn('[NetworkManager] onSurrenderedAsHost error:', err);
      }
    }
    this._notifySlotsChanged();
    return true;
  },

  _startBroadcasting() {
    NetBroadcaster.start(this);
  },

  /* ------------------------------------------------------------------------
   * 2.6 カスタムメッセージ受信ディスパッチャー（単一キー { message } 完全対応）
   * ---------------------------------------------------------------------- */

  _handleCustomMessage(rawPayload) {
    if (!rawPayload) return;

    try {
      let packet = null;
      if (rawPayload.data !== undefined) {
        packet = parseNetEnvelope(rawPayload.data);
      }
      if (!packet) {
        packet = parseNetEnvelope(rawPayload);
      }
      if (!packet || typeof packet !== 'object') return;

      // 自己送信エコーバックの完全除外
      const senderCid = packet.cid || packet.senderId || '';
      if (senderCid && senderCid === this.clientId) {
        return;
      }

      const msgType = packet.t || packet.e || packet.event || '';

      // 1) ホスト権威宣言（HOST_CLAIM）
      if (msgType === NET_MSG_TYPE.HOST_CLAIM) {
        const remoteHostSlot = clamp(Math.floor(safeFinite(packet.hs, 0)), 0, MAX_PLAYERS - 1);
        this._lastHostPacketTime = nowMs();
        this._hasReceivedFirstHostPacket = true;

        if (this.isHost) {
          this._arbitrateSplitBrain(remoteHostSlot, senderCid);
        } else {
          this.hostSlot = remoteHostSlot;
          for (let i = 0; i < MAX_PLAYERS; i++) {
            if (this.slots[i]) this.slots[i].isHost = (i === remoteHostSlot);
          }
          if (this._isSurrenderLocked) {
            this._isSurrenderLocked = false;
            this._startBroadcasting();
          }
          this._notifySlotsChanged();
        }
        return;
      }

      // 2) システム入退室通知（SYS_ALERT）
      if (msgType === 'SYS_ALERT') {
        if (packet.sender && packet.text) {
          Danmaku.push(packet.sender, packet.text, packet.col || '#38bdf8', false);
        }
        return;
      }

      // 3) 試合開始通知（START / 3連バースト受信・ゲームオーバー中は完全遮断）
      if (msgType === NET_MSG_TYPE.START || msgType === 'START_GAME') {
        this._lastHostPacketTime = nowMs();
        this._hasReceivedFirstHostPacket = true;

        if (gameState.phase === 'gameover') {
          return;
        }
        const incomingSeed = packet.sd !== undefined ? packet.sd : packet.seed;
        if (Number.isFinite(incomingSeed) && incomingSeed !== this.currentSeed) {
          this.currentSeed = incomingSeed >>> 0;
        }
        if (Number.isFinite(packet.hs)) {
          this.hostSlot = clamp(Math.floor(packet.hs), 0, MAX_PLAYERS - 1);
        }
        if (this.callbacks.onGameStart) {
          this.callbacks.onGameStart({
            seed: this.currentSeed,
            hostSlot: this.hostSlot,
            isLateJoin: Boolean(packet.late)
          });
        }
        return;
      }

      // 4) ゲスト入室リクエスト（ホスト専用）
      if (msgType === NET_MSG_TYPE.JOIN || msgType === 'USER_JOIN') {
        if (this.isHost) {
          this._handleUserJoined(packet);
        }
        return;
      }

      // 5) メンバーリスト同期（ROOM_MEMBERS_SYNC）
      if (msgType === 'ROOM_MEMBERS_SYNC' || msgType === 'SYNC_MEMBERS') {
        this._lastHostPacketTime = nowMs();
        this._hasReceivedFirstHostPacket = true;

        const remoteHostSlot = Number.isFinite(packet.hs) ? clamp(Math.floor(packet.hs), 0, MAX_PLAYERS - 1) : 0;
        const remoteHostCid = packet.hcid || senderCid || (Array.isArray(packet.slots) && packet.slots[remoteHostSlot] && packet.slots[remoteHostSlot].clientId) || '';

        if (this.isHost) {
          const surrendered = this._arbitrateSplitBrain(remoteHostSlot, remoteHostCid);
          if (!surrendered) {
            // 自分が勝者ホストなら相手の古いメンバーリストは無視し、正規リストを押し戻す
            this._broadcastMembersSync(gameState.phase === 'playing' && !gameState.isWaitingStart);
            return;
          }
        }

        if (Array.isArray(packet.slots) && packet.slots.length > 0) {
          this.hostSlot = remoteHostSlot;
          for (let i = 0; i < MAX_PLAYERS; i++) {
            const incoming = packet.slots[i];
            if (incoming) {
              const cIdx = clamp(Math.floor(safeFinite(incoming.colorIdx, i)), 0, ROBOT_COLORS.length - 1);
              this.slots[i] = {
                slot: i,
                clientId: incoming.clientId || null,
                userId: incoming.userId || null,
                name: incoming.name || (i === remoteHostSlot ? 'ホスト' : `CPU ${i + 1}`),
                colorIdx: cIdx,
                color: ROBOT_COLOR_CSS[cIdx],
                portrait: incoming.portrait || '',
                isAI: Boolean(incoming.isAI),
                isHost: (i === remoteHostSlot),
                joinTime: safeFinite(incoming.joinTime, 0)
              };
            } else {
              this.slots[i] = createDefaultSlot(i, i === remoteHostSlot);
            }
          }

          // 自分の正式スロット番号を userId / clientId で照合確定（初回入室時またはサレンダー復帰時）
          const mySlotData = this.slots.find(
            (s) =>
              (s.clientId && s.clientId === this.clientId) ||
              (s.userId && String(s.userId) === String(this.myUser.user_id))
          );
          if (mySlotData) {
            this.mySlot = mySlotData.slot;
            if (this._isSurrenderLocked) {
              this._isSurrenderLocked = false;
              this._startBroadcasting();
            }
          }
          this._notifySlotsChanged();
        }

        if (Number.isFinite(packet.seed) && packet.seed !== this.currentSeed) {
          this.currentSeed = packet.seed >>> 0;
          if (this.callbacks.onSeedReceived) {
            this.callbacks.onSeedReceived(this.currentSeed);
          }
        }

        // 待機室に居てホストがすでに対戦中なら自律合流（リザルト中・gameover中は絶対無視）
        if (!this.isHost && (packet.act === 1 || packet.act === true) && gameState.phase === 'waiting') {
          if (this.callbacks.onGameStart) {
            this.callbacks.onGameStart({ seed: this.currentSeed, hostSlot: this.hostSlot, isLateJoin: true });
          }
        }
        return;
      }

      // 6) 10Hz 定期同期パケット（TICK）
      if (msgType === NET_MSG_TYPE.TICK) {
        // 待機室からの自律脱出セーフティネット
        if (!this.isHost && gameState.phase === 'waiting' && packet.act === 1) {
          if (this.callbacks.onGameStart) {
            this.callbacks.onGameStart({ seed: this.currentSeed, hostSlot: this.hostSlot, isLateJoin: false });
          }
        }

        if (Array.isArray(packet.p)) {
          for (let i = 0; i < packet.p.length; i++) {
            const decoded = decodeTupleToPlayer(packet.p[i]);
            if (!decoded) continue;

            if (decoded.isHost) {
              this._lastHostPacketTime = nowMs();
              this._hasReceivedFirstHostPacket = true;
              if (this.isHost) {
                this._arbitrateSplitBrain(decoded.slot, senderCid);
              }
            }

            if (decoded.slot !== this.mySlot && this.callbacks.onRemotePlayerUpdate) {
              this.callbacks.onRemotePlayerUpdate(decoded);
            }
          }
        }

        if (Number.isFinite(packet.tl) && !this.isHost && this.callbacks.onTimeLeftSync) {
          this.callbacks.onTimeLeftSync(packet.tl);
        }

        if (Array.isArray(packet.b) && !this.isHost && this.callbacks.onBombsSync) {
          const decodedBombs = [];
          for (let i = 0; i < packet.b.length; i++) {
            const db = decodeTupleToBomb(packet.b[i]);
            if (db) decodedBombs.push(db);
          }
          this.callbacks.onBombsSync(decodedBombs);
        }

        if (Array.isArray(packet.en) && !this.isHost && this.callbacks.onEnemiesSync) {
          const decodedEnemies = [];
          for (let i = 0; i < packet.en.length; i++) {
            const de = decodeTupleToEnemy(packet.en[i]);
            if (de) decodedEnemies.push(de);
          }
          this.callbacks.onEnemiesSync(decodedEnemies);
        }

        if (Array.isArray(packet.it) && !this.isHost && this.callbacks.onItemsSync) {
          const decodedItems = [];
          for (let i = 0; i < packet.it.length; i++) {
            const di = decodeTupleToItem(packet.it[i]);
            if (di) decodedItems.push(di);
          }
          this.callbacks.onItemsSync(decodedItems);
        }

        // TICK に相乗りしたイベントキューも漏れなく配送
        this._dispatchBundledEvents(packet);
        return;
      }

      // 7) 重要即時イベント群
      if (msgType === NET_MSG_TYPE.BOMB_REQ) {
        if (this.isHost && packet.br && this.callbacks.onBombReq) {
          const req = unpackBombReqTuple(packet.br);
          if (req) this.callbacks.onBombReq(req);
        }
        return;
      }

      if (msgType === NET_MSG_TYPE.REMOTE_REQ) {
        if (this.isHost && Number.isFinite(packet.sl) && this.callbacks.onRemoteReq) {
          this.callbacks.onRemoteReq(clamp(Math.floor(packet.sl), 0, MAX_PLAYERS - 1));
        }
        return;
      }

      if (msgType === NET_MSG_TYPE.BOARD_SYNC) {
        this._lastHostPacketTime = nowMs();
        this._hasReceivedFirstHostPacket = true;
        if (!this.isHost && packet.bs && this.callbacks.onBoardSnapshot) {
          const decodedItems = [];
          if (Array.isArray(packet.it)) {
            for (let i = 0; i < packet.it.length; i++) {
              const di = decodeTupleToItem(packet.it[i]);
              if (di) decodedItems.push(di);
            }
          }
          this.callbacks.onBoardSnapshot(packet.bs, decodedItems);
        }
        return;
      }

      if (msgType === NET_MSG_TYPE.MATCH_END) {
        this._lastHostPacketTime = nowMs();
        this._hasReceivedFirstHostPacket = true;
        if (Array.isArray(packet.rk) && this.callbacks.onMatchEnd) {
          const ranks = [];
          for (let i = 0; i < packet.rk.length; i++) {
            const rk = unpackRankTuple(packet.rk[i]);
            if (rk) ranks.push(rk);
          }
          this.callbacks.onMatchEnd(ranks, packet.rs || 'timeup');
        }
        return;
      }

      if (
        msgType === NET_MSG_TYPE.BOMB_ACK ||
        msgType === NET_MSG_TYPE.DETONATE ||
        msgType === NET_MSG_TYPE.ITEM_PICK ||
        msgType === NET_MSG_TYPE.PLAYER_HIT ||
        msgType === NET_MSG_TYPE.CHAT
      ) {
        if (msgType === NET_MSG_TYPE.BOMB_ACK || msgType === NET_MSG_TYPE.DETONATE) {
          this._lastHostPacketTime = nowMs();
          this._hasReceivedFirstHostPacket = true;
        }
        this._dispatchBundledEvents(packet);
      }
    } catch (err) {
      console.warn('[NetworkManager] handleCustomMessage error:', err);
    }
  },

  /**
   * 単独・相乗り共通のイベント配列（ba / dt / ip / ph / ch）を各コールバックへ配送
   * @param {object} packet
   */
  _dispatchBundledEvents(packet) {
    if (Array.isArray(packet.ba) && this.callbacks.onBombAck) {
      for (let i = 0; i < packet.ba.length; i++) {
        const ack = unpackBombAckTuple(packet.ba[i]);
        if (ack) this.callbacks.onBombAck(ack);
      }
    }

    if (Array.isArray(packet.dt) && this.callbacks.onDetonate) {
      for (let i = 0; i < packet.dt.length; i++) {
        const det = unpackDetonateTuple(packet.dt[i]);
        if (det) this.callbacks.onDetonate(det);
      }
    }

    if (Array.isArray(packet.ip) && this.callbacks.onItemPicked) {
      for (let i = 0; i < packet.ip.length; i++) {
        const pick = unpackItemPickTuple(packet.ip[i]);
        if (pick) this.callbacks.onItemPicked(pick);
      }
    }

    if (Array.isArray(packet.ph) && this.callbacks.onPlayerHit) {
      for (let i = 0; i < packet.ph.length; i++) {
        const hit = unpackPlayerHitTuple(packet.ph[i]);
        if (hit) this.callbacks.onPlayerHit(hit);
      }
    }

    // チャット表示責務は net_handlers.js 側（onChatReceived）へ一本化し二重発火を根絶
    if (Array.isArray(packet.ch) && this.callbacks.onChatReceived) {
      for (let i = 0; i < packet.ch.length; i++) {
        const chat = unpackChatTuple(packet.ch[i]);
        if (chat && chat.message) {
          this.callbacks.onChatReceived(chat);
        }
      }
    }
  },

  _sendCustomMessage(msgObj) {
    return NetBroadcaster.sendCustomMessage(msgObj, this);
  },

  /**
   * ルーム遷移・再入室時のタイマー・キュー・ローカルゴースト完全パージ
   */
  purgeLocalWorldState() {
    this._stopHostWatchdog();
    NetBroadcaster.purge();
    this._lastHostPacketTime = 0;
    this._hasReceivedFirstHostPacket = false;
    this._isPromoting = false;
    this._isSurrenderLocked = false;

    if (this.callbacks.onWorldPurged) {
      try {
        this.callbacks.onWorldPurged();
      } catch (err) {
        console.warn('[NetworkManager] onWorldPurged error:', err);
      }
    }
  }
};

if (typeof window !== 'undefined') {
  window.NetworkManager = NetworkManager;
}