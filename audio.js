/**
 * audio.js
 * @version v2.0 (Vertical Bomberman 4-Track 8bit BGM & 18 Classic SFX Engine - Phase 4)
 * @changes
 *   - 既存の iOS WebKit 最適化基盤（デフォルトOFF・離脱時 stopAllLoops() ＆復帰初回操作2段キャプチャ先行ハード初期化・5経路復旧＋300msグレース・state!=='running'発音遮断・BGM復帰バーストスナップ・クロック遅延分離・ペア別CD＆密度減衰＆ダッキング・15msフェードミュート）を完全継承
 *   - 8bit BGM トラック定義をボンバーマン専用4曲（normal: 通常面ミニマル軽快ループ / bonus: 30秒無敵ボーナス面 / invincible: パーフェクト＆ファイヤーマン専用 / hurry: 残り時間切迫＆ポンタン襲来）へ刷新し、syncBgm({ active, mode, isWarn }) へ対応
 *   - 効果音群をボンバーマン専用18種（爆弾設置・導火線・爆発重低音直接設計・リモコンクリック・レンガ破壊・敵撃破＆連鎖同時撃破音程UP・アイテム取得・アイテム/扉誤爆・扉発見・扉開錠・ポンタン警報・ミス・クリア・ゲームオーバー・足音・時間警告・チャット通知・UIタップ）へ刷新
 *
 * Tier 1 基盤モジュール：GRAVITY iOS WebKit 最適化 Pure Web Audio API 動的音響エンジン
 */

import { clamp, safeFinite } from './constants.js?v=1';

/* ============================================================================
 * 1. 定数・音量設計・iPhone 内蔵スピーカー帯域チューニング
 * ========================================================================== */

const MASTER_GAIN_TARGET = 0.78;
const SAFE_EXP_FLOOR = 0.0001;
const CONTEXT_GRACE_MS = 300;
const ZOMBIE_WALL_WINDOW_MS = 180;
const ZOMBIE_MIN_AUDIO_ADVANCE_SEC = 0.001;
const MUTE_FADE_SEC = 0.015;
const MUTE_SUSPEND_DELAY_MS = 25;

/** iPhone 内蔵スピーカー最適化：耳障りな 2.5〜4kHz のピークを和らげるマスターローパス */
const MASTER_LOWPASS_HZ = 2850;

/** ペア／ソース別クールダウン（同時破壊・微振動連打の飽和を根絶） */
const PAIR_COOLDOWN_MS = 650;
const PAIR_MAP_PURGE_THRESHOLD = 200;

/** 連続発音密度の指数減衰時定数（ms） */
const DENSITY_DECAY_MS = 450;

/** 主役音発生後の脇役音ダッキング係数 */
const DUCKING_GAIN_MUL = 0.35;

/** 8bit BGM Lookahead スケジューラ定数（バックグラウンド復帰バースト防止ガード付） */
const BGM_SCHEDULER_TICK_MS = 40;
const BGM_LOOKAHEAD_SEC = 0.12;
const BGM_CATCHUP_THRESHOLD_SEC = 0.15;
const BGM_CATCHUP_SNAP_SEC = 0.04;
const BGM_WARN_TEMPO_MUL = 1.08;
const BGM_WARN_PITCH_MUL = 1.059463; // 半音上げ予告（2^(1/12)）

/** 種別最小発音間隔（ms） */
const MIN_INTERVAL_MS = Object.freeze({
  bombPlace: 45,
  fuseTick: 90,
  explode: 40,
  remoteClick: 55,
  brickBreak: 40,
  enemyKill: 45,
  itemPickup: 110,
  itemBlast: 160,
  doorReveal: 140,
  doorUnlock: 200,
  pontanAlert: 300,
  miss: 200,
  clear: 200,
  gameOver: 200,
  step: 95,
  timeWarn: 240,
  chat: 90,
  uiTap: 55
});

/**
 * 完全オリジナル 初代FC風 8bit BGM シーケンス定義（8分音符×32ステップ＝4小節展開）
 * - normal:     通常面（軽快なミニマル・マーチ調 136 BPM）
 * - bonus:      ボーナス面（30秒無敵の明るいお祭りループ 156 BPM）
 * - invincible: パーフェクトマン／ファイヤーマン専用（高揚ドライブ 166 BPM・切れ際5秒で半音＆テンポ上昇）
 * - hurry:      残り時間切迫＆ポンタン襲来（緊迫マイナーリフ 152 BPM）
 * - drum 定義：0=休符 / 1=キック / 2=スネア / 3=ハイハット
 */
const BGM_TRACKS = Object.freeze({
  // 1) 通常面（136 BPM：弾むベースライン＋親しみやすいミニマル8bitメロディ）
  normal: Object.freeze({
    bpm: 136,
    bassGain: 0.088,
    leadGain: 0.048,
    drumGain: 0.040,
    bassType: 'triangle',
    leadType: 'square',
    bass: Object.freeze([
      196.00, 0, 293.66, 0, 246.94, 0, 293.66, 0,
      220.00, 0, 329.63, 0, 261.63, 0, 329.63, 0,
      196.00, 0, 293.66, 0, 246.94, 0, 293.66, 0,
      261.63, 0, 293.66, 0, 246.94, 0, 196.00, 0
    ]),
    lead: Object.freeze([
      587.33, 0, 659.25, 587.33, 493.88, 0, 392.00, 0,
      440.00, 0, 523.25, 440.00, 392.00, 0, 0, 0,
      587.33, 0, 659.25, 783.99, 659.25, 0, 587.33, 0,
      523.25, 0, 493.88, 440.00, 392.00, 0, 0, 0
    ]),
    drum: Object.freeze([
      1, 0, 3, 0, 2, 0, 3, 0,
      1, 0, 3, 0, 2, 0, 3, 3,
      1, 0, 3, 0, 2, 0, 3, 0,
      1, 0, 1, 0, 2, 0, 2, 0
    ])
  }),

  // 2) ボーナス面（156 BPM：30秒無敵ステージ用・明るく跳ねるカーニバル調）
  bonus: Object.freeze({
    bpm: 156,
    bassGain: 0.092,
    leadGain: 0.052,
    drumGain: 0.044,
    bassType: 'triangle',
    leadType: 'square',
    bass: Object.freeze([
      261.63, 0, 392.00, 0, 329.63, 0, 392.00, 0,
      293.66, 0, 440.00, 0, 349.23, 0, 440.00, 0,
      261.63, 0, 392.00, 0, 329.63, 0, 392.00, 0,
      349.23, 0, 392.00, 0, 329.63, 0, 261.63, 0
    ]),
    lead: Object.freeze([
      523.25, 659.25, 783.99, 0, 1046.50, 0, 783.99, 0,
      880.00, 783.99, 698.46, 0, 659.25, 0, 587.33, 0,
      523.25, 659.25, 783.99, 0, 1046.50, 0, 1174.66, 0,
      1046.50, 880.00, 783.99, 659.25, 523.25, 0, 0, 0
    ]),
    drum: Object.freeze([
      1, 3, 2, 3, 1, 3, 2, 3,
      1, 3, 2, 3, 1, 0, 2, 3,
      1, 3, 2, 3, 1, 3, 2, 3,
      1, 1, 2, 3, 1, 3, 2, 0
    ])
  }),

  // 3) 無敵専用曲（166 BPM：パーフェクトマン／ファイヤーマン取得時・高揚アルペジオ）
  invincible: Object.freeze({
    bpm: 166,
    bassGain: 0.095,
    leadGain: 0.055,
    drumGain: 0.048,
    bassType: 'triangle',
    leadType: 'square',
    bass: Object.freeze([
      261.63, 0, 329.63, 0, 392.00, 0, 329.63, 0,
      293.66, 0, 349.23, 0, 392.00, 0, 329.63, 0,
      261.63, 0, 329.63, 0, 392.00, 0, 440.00, 0,
      392.00, 0, 349.23, 0, 329.63, 0, 293.66, 0
    ]),
    lead: Object.freeze([
      523.25, 659.25, 783.99, 659.25, 880.00, 783.99, 659.25, 587.33,
      587.33, 698.46, 880.00, 698.46, 783.99, 659.25, 587.33, 659.25,
      523.25, 659.25, 783.99, 880.00, 1046.50, 880.00, 783.99, 659.25,
      880.00, 783.99, 698.46, 659.25, 587.33, 659.25, 783.99, 659.25
    ]),
    drum: Object.freeze([
      1, 3, 2, 3, 1, 3, 2, 3,
      1, 3, 2, 3, 1, 1, 2, 3,
      1, 3, 2, 3, 1, 3, 2, 3,
      1, 3, 2, 1, 2, 3, 2, 2
    ])
  }),

  // 4) 残り時間切迫＆ポンタン襲来（152 BPM：切迫感のあるマイナー・チェイス）
  hurry: Object.freeze({
    bpm: 152,
    bassGain: 0.094,
    leadGain: 0.052,
    drumGain: 0.046,
    bassType: 'triangle',
    leadType: 'square',
    bass: Object.freeze([
      220.00, 220.00, 0, 233.08, 261.63, 0, 233.08, 0,
      220.00, 0, 196.00, 220.00, 293.66, 0, 261.63, 0,
      220.00, 220.00, 0, 261.63, 293.66, 0, 261.63, 0,
      246.94, 0, 220.00, 196.00, 185.00, 0, 196.00, 0
    ]),
    lead: Object.freeze([
      0, 0, 523.25, 0, 0, 493.88, 0, 0,
      440.00, 0, 0, 0, 587.33, 0, 523.25, 0,
      0, 0, 659.25, 0, 0, 587.33, 0, 0,
      523.25, 0, 493.88, 0, 440.00, 0, 392.00, 0
    ]),
    drum: Object.freeze([
      1, 3, 1, 3, 2, 0, 3, 1,
      1, 3, 0, 3, 2, 0, 3, 3,
      1, 3, 1, 3, 2, 0, 3, 1,
      1, 0, 2, 3, 2, 1, 2, 0
    ])
  })
});

/* ============================================================================
 * 2. 内部ステート（単一 AudioContext ＆ 5経路復旧監視 ＆ BGM スケジューラ）
 * ========================================================================== */

let audioCtx = null;
let masterGain = null;
let masterFilter = null;
let masterCompressor = null;
let noiseBuffer = null;
let silentUnlockBuffer = null;

let soundEnabled = false; // 第6章 6.1 厳守：起動時デフォルト OFF（未生成維持）
let needsAudioRecovery = false;
let pendingTouchendUnlock = false;
let contextCreatedAtMs = 0;
let muteFadeToken = 0;

/** ゾンビ AudioContext 監視（経路 5） */
let lastZombieCheckWallMs = 0;
let lastZombieAudioTimeSec = 0;

/** スロットリング・密度・ダッキング状態 */
const lastPlayedByType = Object.create(null);
const pairCooldownMap = new Map();
let collisionDensity = 0;
let lastDensityWallMs = 0;
let duckingUntilWallMs = 0;
let stepParity = 0;

/** 持続ループ管理用セット（離脱時一括停止用） */
const activeLoopHandles = new Set();

/** 8bit BGM スケジューラ内部ステート */
const bgmState = {
  desiredActive: false,
  mode: 'normal', // 'normal' | 'bonus' | 'invincible' | 'hurry'
  isWarn: false,
  currentTrackKey: null,
  stepIndex: 0,
  nextNoteTime: 0,
  timerId: null
};

/** 外部リスナー多重登録防止フラグ */
let recoveryListenersBound = false;

/* ============================================================================
 * 3. 低レベル Web Audio ヘルパー（バッファキャッシュ・安全ランプ・ノード解放）
 * ========================================================================== */

/**
 * AudioContext コンストラクタ取得
 * @returns {typeof AudioContext|null}
 */
function getAudioContextCtor() {
  if (typeof window === 'undefined') return null;
  return window.AudioContext || window.webkitAudioContext || null;
}

/**
 * 現在時刻（ms）を安全に取得
 * @returns {number}
 */
function nowWallMs() {
  return (typeof performance !== 'undefined' && typeof performance.now === 'function')
    ? performance.now()
    : Date.now();
}

/**
 * 1 サンプル無音バッファをキャッシュ生成し同期再生（iOS WebKit ハードアンロック）
 * @param {AudioContext} ctx
 */
function playSilentUnlockBuffer(ctx) {
  if (!ctx) return;
  try {
    if (!silentUnlockBuffer || silentUnlockBuffer.sampleRate !== ctx.sampleRate) {
      silentUnlockBuffer = ctx.createBuffer(1, 1, ctx.sampleRate || 44100);
    }
    const src = ctx.createBufferSource();
    src.buffer = silentUnlockBuffer;
    src.connect(ctx.destination);
    src.onended = () => {
      try { src.disconnect(); } catch (_e) {}
    };
    src.start(0);
  } catch (_err) {
    // 非対応・状態異常時は無視して継続
  }
}

/**
 * ホワイトノイズ AudioBuffer を AudioContext ごとに1回だけ生成して再利用
 * @param {AudioContext} ctx
 * @returns {AudioBuffer|null}
 */
function getCachedNoiseBuffer(ctx) {
  if (!ctx) return null;
  if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) {
    return noiseBuffer;
  }
  try {
    const sampleRate = ctx.sampleRate || 44100;
    const length = Math.floor(sampleRate * 0.6);
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    noiseBuffer = buffer;
    return noiseBuffer;
  } catch (_err) {
    return null;
  }
}

/**
 * 指数ランプの安全目標値ガード（0以下による RangeError を完全防止）
 * @param {number} val
 * @returns {number}
 */
function safeExpVal(val) {
  const v = safeFinite(val, SAFE_EXP_FLOOR);
  return v < SAFE_EXP_FLOOR ? SAFE_EXP_FLOOR : v;
}

/**
 * 複数ノードをまとめて安全に disconnect する終了コールバック生成
 * @param {Array<AudioNode>} nodes
 * @returns {() => void}
 */
function createDisconnectHandler(nodes) {
  return () => {
    for (let i = 0; i < nodes.length; i++) {
      try {
        if (nodes[i] && typeof nodes[i].disconnect === 'function') {
          nodes[i].disconnect();
        }
      } catch (_e) {}
    }
  };
}

/**
 * 単発オシレータ発音ヘルパー（自動 disconnect・指数ランプ安全ガード付き）
 * @param {AudioContext} ctx
 * @param {AudioNode} dest
 * @param {object} opts
 */
function scheduleTone(ctx, dest, opts) {
  const startTime = Math.max(ctx.currentTime, safeFinite(opts.startTime, ctx.currentTime));
  const duration = Math.max(0.015, safeFinite(opts.duration, 0.12));
  const attack = Math.min(duration * 0.4, Math.max(0.002, safeFinite(opts.attack, 0.004)));
  const peakGain = clamp(safeFinite(opts.gain, 0.2), SAFE_EXP_FLOOR, 1.0);
  const startFreq = Math.max(40, safeFinite(opts.freq, 440));
  const endFreq = opts.endFreq !== undefined ? Math.max(40, safeFinite(opts.endFreq, startFreq)) : startFreq;

  const osc = ctx.createOscillator();
  const gainNode = ctx.createGain();
  osc.type = opts.type || 'triangle';

  osc.frequency.setValueAtTime(startFreq, startTime);
  if (Math.abs(endFreq - startFreq) > 0.5) {
    osc.frequency.exponentialRampToValueAtTime(safeExpVal(endFreq), startTime + duration);
  }

  gainNode.gain.setValueAtTime(SAFE_EXP_FLOOR, startTime);
  gainNode.gain.linearRampToValueAtTime(peakGain, startTime + attack);
  gainNode.gain.exponentialRampToValueAtTime(SAFE_EXP_FLOOR, startTime + duration);

  const nodes = [osc, gainNode];
  if (opts.filterFreq && opts.filterFreq > 0) {
    const filter = ctx.createBiquadFilter();
    filter.type = opts.filterType || 'lowpass';
    filter.frequency.setValueAtTime(clamp(opts.filterFreq, 120, 8000), startTime);
    if (opts.filterQ) filter.Q.setValueAtTime(clamp(opts.filterQ, 0.2, 12), startTime);
    osc.connect(filter);
    filter.connect(gainNode);
    nodes.push(filter);
  } else {
    osc.connect(gainNode);
  }

  gainNode.connect(dest);
  osc.onended = createDisconnectHandler(nodes);
  osc.start(startTime);
  osc.stop(startTime + duration + 0.012);
}

/**
 * 単発ノイズバースト発音ヘルパー（キャッシュ済みノイズバッファ使用・自動 disconnect）
 * @param {AudioContext} ctx
 * @param {AudioNode} dest
 * @param {object} opts
 */
function scheduleNoise(ctx, dest, opts) {
  const buf = getCachedNoiseBuffer(ctx);
  if (!buf) return;

  const startTime = Math.max(ctx.currentTime, safeFinite(opts.startTime, ctx.currentTime));
  const duration = Math.max(0.015, Math.min(0.55, safeFinite(opts.duration, 0.12)));
  const attack = Math.min(duration * 0.35, Math.max(0.002, safeFinite(opts.attack, 0.003)));
  const peakGain = clamp(safeFinite(opts.gain, 0.18), SAFE_EXP_FLOOR, 1.0);

  const src = ctx.createBufferSource();
  src.buffer = buf;

  const filter = ctx.createBiquadFilter();
  filter.type = opts.filterType || 'bandpass';
  const fStart = clamp(safeFinite(opts.freq, 1200), 150, 5000);
  const fEnd = opts.endFreq !== undefined ? clamp(safeFinite(opts.endFreq, fStart), 150, 5000) : fStart;
  filter.frequency.setValueAtTime(fStart, startTime);
  if (Math.abs(fEnd - fStart) > 1) {
    filter.frequency.exponentialRampToValueAtTime(safeExpVal(fEnd), startTime + duration);
  }
  filter.Q.setValueAtTime(clamp(safeFinite(opts.q, 1.2), 0.3, 10), startTime);

  const gainNode = ctx.createGain();
  gainNode.gain.setValueAtTime(SAFE_EXP_FLOOR, startTime);
  gainNode.gain.linearRampToValueAtTime(peakGain, startTime + attack);
  gainNode.gain.exponentialRampToValueAtTime(SAFE_EXP_FLOOR, startTime + duration);

  src.connect(filter);
  filter.connect(gainNode);
  gainNode.connect(dest);

  const nodes = [src, filter, gainNode];
  src.onended = createDisconnectHandler(nodes);
  src.start(startTime);
  src.stop(startTime + duration + 0.012);
}

/* ============================================================================
 * 3.5 8bit オリジナル BGM Lookahead スケジューラ（ボンバーマン4曲対応）
 * ========================================================================== */

/**
 * BGM スケジューラタイマーを安全停止する内部ヘルパー
 * @param {boolean} [resetDesired=false] true で再生希望フラグも降ろす
 */
function stopBgmScheduler(resetDesired = false) {
  if (bgmState.timerId !== null && typeof window !== 'undefined') {
    window.clearInterval(bgmState.timerId);
    bgmState.timerId = null;
  }
  activeLoopHandles.delete(bgmLoopHandle);
  bgmState.nextNoteTime = 0;
  if (resetDesired) {
    bgmState.desiredActive = false;
  }
}

/** activeLoopHandles 登録用ハンドル（離脱・ミュート・コンテキスト再構築時に自動停止） */
const bgmLoopHandle = Object.freeze({
  stop() {
    stopBgmScheduler(false);
  }
});

/**
 * 1ステップ分の 8bit BGM ノート（ベース・リード・軽量8bitドラム）を Web Audio クロックへ先行予約
 * @param {AudioContext} ctx
 * @param {AudioNode} dest
 * @param {object} track
 * @param {number} stepIdx
 * @param {number} noteTime
 * @param {number} stepDur
 * @param {boolean} isWarn
 */
function scheduleBgmStep(ctx, dest, track, stepIdx, noteTime, stepDur, isWarn) {
  const pitchMul = isWarn ? BGM_WARN_PITCH_MUL : 1.0;
  const duckScale = Math.max(0.45, getSupportDuckingScale());

  const bassFreq = track.bass[stepIdx] || 0;
  if (bassFreq > 0) {
    scheduleTone(ctx, dest, {
      type: track.bassType || 'triangle',
      freq: bassFreq * pitchMul,
      endFreq: bassFreq * pitchMul,
      duration: Math.max(0.05, stepDur * 0.72),
      attack: 0.005,
      gain: track.bassGain * duckScale,
      filterFreq: 1450,
      startTime: noteTime
    });
  }

  const leadFreq = track.lead[stepIdx] || 0;
  if (leadFreq > 0) {
    scheduleTone(ctx, dest, {
      type: track.leadType || 'square',
      freq: leadFreq * pitchMul,
      endFreq: leadFreq * pitchMul,
      duration: Math.max(0.045, stepDur * (bgmState.mode === 'invincible' ? 0.58 : 0.64)),
      attack: 0.004,
      gain: track.leadGain * duckScale,
      filterFreq: 2100,
      startTime: noteTime
    });
  }

  const drumHit = track.drum ? (track.drum[stepIdx] || 0) : 0;
  if (drumHit > 0) {
    const drumBaseGain = safeFinite(track.drumGain, 0.042) * duckScale;
    if (drumHit === 1) {
      scheduleTone(ctx, dest, {
        type: 'triangle',
        freq: 175,
        endFreq: 82,
        duration: 0.055,
        attack: 0.002,
        gain: drumBaseGain * 1.45,
        filterFreq: 750,
        startTime: noteTime
      });
    } else if (drumHit === 2) {
      scheduleNoise(ctx, dest, {
        filterType: 'bandpass',
        freq: 1850,
        endFreq: 900,
        q: 1.1,
        duration: 0.048,
        attack: 0.002,
        gain: drumBaseGain * 1.05,
        startTime: noteTime
      });
    } else if (drumHit === 3) {
      scheduleNoise(ctx, dest, {
        filterType: 'highpass',
        freq: 2350,
        endFreq: 2350,
        q: 0.8,
        duration: 0.022,
        attack: 0.002,
        gain: drumBaseGain * 0.52,
        startTime: noteTime
      });
    }
  }
}

/**
 * 40ms 周期の Lookahead スケジューラ本体（バックグラウンド復帰バースト防止ガード付）
 */
function tickBgmScheduler() {
  if (!bgmState.desiredActive || !soundEnabled || (typeof document !== 'undefined' && document.hidden)) {
    stopBgmScheduler(false);
    return;
  }

  const a = getPlayableAudio();
  if (!a) {
    stopBgmScheduler(false);
    return;
  }

  const track = BGM_TRACKS[bgmState.mode] || BGM_TRACKS.normal;
  const isWarn = Boolean(bgmState.isWarn);
  const effectiveBpm = track.bpm * (isWarn ? BGM_WARN_TEMPO_MUL : 1.0);
  const stepDur = (60.0 / effectiveBpm) * 0.5;

  const now = a.ctx.currentTime;
  // iOS バックグラウンド復帰時の遅延溜め込み同時発音（爆音バースト）を物理遮断
  if (!Number.isFinite(bgmState.nextNoteTime) || bgmState.nextNoteTime < now - BGM_CATCHUP_THRESHOLD_SEC) {
    bgmState.nextNoteTime = now + BGM_CATCHUP_SNAP_SEC;
  }

  let guardSteps = 0;
  while (bgmState.nextNoteTime < now + BGM_LOOKAHEAD_SEC && guardSteps < 4) {
    const stepLen = track.bass.length;
    const idx = ((bgmState.stepIndex % stepLen) + stepLen) % stepLen;
    scheduleBgmStep(a.ctx, a.dest, track, idx, bgmState.nextNoteTime, stepDur, isWarn);
    bgmState.stepIndex = (idx + 1) % stepLen;
    bgmState.nextNoteTime += stepDur;
    guardSteps += 1;
  }
}

/**
 * 8bit BGM を即座に一時停止・解放する（デバッグ一時停止・クリア・ミス・ゲームオーバー用）
 */
export function pauseBgm() {
  stopBgmScheduler(true);
}

/**
 * プレイ状態に応じて 8bit BGM（normal / bonus / invincible / hurry ＋ 警告ピッチ上昇）を同期制御する
 * @param {{active?: boolean, mode?: 'normal'|'bonus'|'invincible'|'hurry', isWarn?: boolean}} [opts]
 */
export function syncBgm(opts = {}) {
  const active = Boolean(opts && opts.active);
  const rawMode = opts && typeof opts.mode === 'string' ? opts.mode : 'normal';
  const nextMode = BGM_TRACKS[rawMode] ? rawMode : 'normal';
  const isWarn = Boolean(opts && opts.isWarn);

  bgmState.desiredActive = active;
  bgmState.mode = nextMode;
  bgmState.isWarn = isWarn;

  if (!active || !soundEnabled || (typeof document !== 'undefined' && document.hidden)) {
    stopBgmScheduler(false);
    return;
  }

  const a = getPlayableAudio();
  if (!a) {
    stopBgmScheduler(false);
    return;
  }

  if (bgmState.currentTrackKey !== nextMode) {
    bgmState.currentTrackKey = nextMode;
    bgmState.stepIndex = 0;
    bgmState.nextNoteTime = a.ctx.currentTime + 0.03;
  }

  if (bgmState.timerId === null && typeof window !== 'undefined') {
    bgmState.nextNoteTime = a.ctx.currentTime + BGM_CATCHUP_SNAP_SEC;
    activeLoopHandles.add(bgmLoopHandle);
    bgmState.timerId = window.setInterval(tickBgmScheduler, BGM_SCHEDULER_TICK_MS);
    tickBgmScheduler();
  }
}

/* ============================================================================
 * 4. 同期ハード初期化 ＆ マスターバス構築 ＆ 5経路自動復旧（第6章 6.1〜6.2）
 * ========================================================================== */

/**
 * 稼働中の持続音ループをすべて即座に停止・解放
 */
export function stopAllLoops() {
  activeLoopHandles.forEach((handle) => {
    try {
      if (handle && typeof handle.stop === 'function') {
        handle.stop();
      }
    } catch (_e) {}
  });
  activeLoopHandles.clear();
}

/**
 * 同期ハード初期化：旧 AudioContext を非同期破棄し、新規コンテキスト＋マスターバスを同期構築
 * ※必ずユーザー操作（touchstart / mousedown / click）の同期スタック内から呼ぶこと
 * @param {boolean} playConfirmTone ON ボタン押下時の専用確認音を鳴らすか
 * @returns {boolean}
 */
function hardInitAudioContext(playConfirmTone = false) {
  const Ctor = getAudioContextCtor();
  if (!Ctor) return false;

  muteFadeToken += 1;
  stopAllLoops();

  const oldCtx = audioCtx;
  audioCtx = null;
  masterGain = null;
  masterFilter = null;
  masterCompressor = null;
  noiseBuffer = null;
  silentUnlockBuffer = null;

  if (oldCtx) {
    try {
      oldCtx.onstatechange = null;
      if (oldCtx.state !== 'closed') {
        oldCtx.close().catch(() => {});
      }
    } catch (_e) {}
  }

  try {
    const ctx = new Ctor();
    const gain = ctx.createGain();
    const lowpass = ctx.createBiquadFilter();
    const compressor = ctx.createDynamicsCompressor();

    gain.gain.setValueAtTime(MASTER_GAIN_TARGET, ctx.currentTime);

    lowpass.type = 'lowpass';
    lowpass.frequency.setValueAtTime(MASTER_LOWPASS_HZ, ctx.currentTime);
    lowpass.Q.setValueAtTime(0.7, ctx.currentTime);

    compressor.threshold.setValueAtTime(-10, ctx.currentTime);
    compressor.knee.setValueAtTime(14, ctx.currentTime);
    compressor.ratio.setValueAtTime(6, ctx.currentTime);
    compressor.attack.setValueAtTime(0.004, ctx.currentTime);
    compressor.release.setValueAtTime(0.14, ctx.currentTime);

    gain.connect(lowpass);
    lowpass.connect(compressor);
    compressor.connect(ctx.destination);

    audioCtx = ctx;
    masterGain = gain;
    masterFilter = lowpass;
    masterCompressor = compressor;

    const nowMs = nowWallMs();
    contextCreatedAtMs = nowMs;
    lastZombieCheckWallMs = nowMs;
    lastZombieAudioTimeSec = ctx.currentTime;
    needsAudioRecovery = false;

    // 経路 4：onstatechange による interrupted / suspended 即検知（300ms グレース保護付き）
    ctx.onstatechange = () => {
      if (audioCtx !== ctx || !soundEnabled) return;
      const elapsedSinceCreate = nowWallMs() - contextCreatedAtMs;
      if (elapsedSinceCreate < CONTEXT_GRACE_MS) return;
      if (ctx.state === 'interrupted' || ctx.state === 'suspended') {
        needsAudioRecovery = true;
      }
    };

    if (ctx.state !== 'running') {
      ctx.resume().catch(() => {});
    }
    playSilentUnlockBuffer(ctx);

    if (playConfirmTone) {
      const t = ctx.currentTime + 0.005;
      scheduleTone(ctx, gain, { type: 'triangle', freq: 587.33, endFreq: 587.33, duration: 0.07, gain: 0.22, startTime: t });
      scheduleTone(ctx, gain, { type: 'triangle', freq: 880.0, endFreq: 880.0, duration: 0.11, gain: 0.24, startTime: t + 0.055 });
    }

    return true;
  } catch (err) {
    console.warn('[Audio] Hard init failed:', err);
    return false;
  }
}

/**
 * ゾンビ AudioContext 監視（経路 5：running 扱いなのに currentTime が進まない無音バグ検知）
 */
function checkZombieContext() {
  if (!audioCtx || !soundEnabled) return;
  const nowMs = nowWallMs();
  if (nowMs - contextCreatedAtMs < CONTEXT_GRACE_MS) {
    lastZombieCheckWallMs = nowMs;
    lastZombieAudioTimeSec = audioCtx.currentTime;
    return;
  }

  if (audioCtx.state !== 'running') return;

  const wallElapsed = nowMs - lastZombieCheckWallMs;
  if (wallElapsed >= ZOMBIE_WALL_WINDOW_MS) {
    const audioAdvance = audioCtx.currentTime - lastZombieAudioTimeSec;
    lastZombieCheckWallMs = nowMs;
    lastZombieAudioTimeSec = audioCtx.currentTime;
    if (audioAdvance < ZOMBIE_MIN_AUDIO_ADVANCE_SEC) {
      needsAudioRecovery = true;
    }
  }
}

/**
 * 通常効果音用の発音可能ゲート（第6章 6.1 厳守）
 * suspended / interrupted 中は resume() を試行しつつ必ず null を返して発音予約を完全遮断する
 * @returns {{ctx: AudioContext, dest: GainNode}|null}
 */
function getPlayableAudio() {
  if (!soundEnabled || !audioCtx || !masterGain) return null;

  checkZombieContext();
  if (needsAudioRecovery) return null;

  if (audioCtx.state !== 'running') {
    const elapsedSinceCreate = nowWallMs() - contextCreatedAtMs;
    if (elapsedSinceCreate >= CONTEXT_GRACE_MS) {
      needsAudioRecovery = true;
    }
    try {
      audioCtx.resume().catch(() => {});
    } catch (_e) {}
    return null;
  }

  return { ctx: audioCtx, dest: masterGain };
}

/**
 * 1段目キャプチャ先行リカバリ（touchstart / mousedown）
 * @param {Event} e
 */
function handleCapturePointerStart(e) {
  if (!soundEnabled) return;
  const target = e && e.target && typeof e.target.closest === 'function' ? e.target : null;
  if (target && target.closest('[data-audio-toggle="true"]')) return;

  const nowMs = nowWallMs();
  const inGrace = (nowMs - contextCreatedAtMs) < CONTEXT_GRACE_MS;

  if (!audioCtx || needsAudioRecovery || (!inGrace && audioCtx.state !== 'running')) {
    hardInitAudioContext(false);
    pendingTouchendUnlock = true;
  } else if (audioCtx.state !== 'running') {
    try { audioCtx.resume().catch(() => {}); } catch (_e) {}
    pendingTouchendUnlock = true;
  }
}

/**
 * 2段目キャプチャ先行リカバリ（touchend / click）
 * @param {Event} e
 */
function handleCapturePointerEnd(e) {
  if (!soundEnabled || !pendingTouchendUnlock) return;
  const target = e && e.target && typeof e.target.closest === 'function' ? e.target : null;
  if (target && target.closest('[data-audio-toggle="true"]')) return;

  pendingTouchendUnlock = false;
  if (!audioCtx) return;
  try {
    if (audioCtx.state !== 'running') {
      audioCtx.resume().catch(() => {});
    }
    playSilentUnlockBuffer(audioCtx);
    if (masterGain) {
      masterGain.gain.cancelScheduledValues(audioCtx.currentTime);
      masterGain.gain.setValueAtTime(MASTER_GAIN_TARGET, audioCtx.currentTime);
    }
  } catch (_err) {}
}

/**
 * 経路 1〜3：離脱（hidden / pagehide / blur）と復帰（visible / pageshow / focus）の監視
 */
function markBackgroundSuspended() {
  stopAllLoops();
  if (soundEnabled) {
    needsAudioRecovery = true;
  }
}

function attemptForegroundResume() {
  if (!soundEnabled || !audioCtx) return;
  try {
    if (audioCtx.state !== 'running') {
      audioCtx.resume().catch(() => {});
    }
  } catch (_e) {}
}

/**
 * iOS WebKit 5経路自動復旧イベントを単一登録
 */
export function bindAudioRecoveryEvents() {
  if (recoveryListenersBound || typeof window === 'undefined' || typeof document === 'undefined') return;
  recoveryListenersBound = true;

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      markBackgroundSuspended();
    } else {
      attemptForegroundResume();
    }
  });

  window.addEventListener('pagehide', markBackgroundSuspended);
  window.addEventListener('pageshow', attemptForegroundResume);

  window.addEventListener('blur', markBackgroundSuspended);
  window.addEventListener('focus', attemptForegroundResume);

  window.addEventListener('touchstart', handleCapturePointerStart, { capture: true, passive: true });
  window.addEventListener('mousedown', handleCapturePointerStart, { capture: true, passive: true });
  window.addEventListener('touchend', handleCapturePointerEnd, { capture: true, passive: true });
  window.addEventListener('click', handleCapturePointerEnd, { capture: true, passive: true });
}

/* ============================================================================
 * 5. スロットリング・ペア別クールダウン・密度減衰・主役優先ダッキング（第6章 6.3）
 * ========================================================================== */

function allowByTypeInterval(type) {
  const nowMs = nowWallMs();
  const minGap = MIN_INTERVAL_MS[type] || 50;
  const prev = lastPlayedByType[type] || 0;
  if (nowMs - prev < minGap) return false;
  lastPlayedByType[type] = nowMs;
  return true;
}

function allowByPairCooldown(pairKey, cooldownMs = PAIR_COOLDOWN_MS) {
  if (!pairKey) return true;
  const nowMs = nowWallMs();

  if (pairCooldownMap.size > PAIR_MAP_PURGE_THRESHOLD) {
    pairCooldownMap.forEach((expireMs, key) => {
      if (expireMs <= nowMs) {
        pairCooldownMap.delete(key);
      }
    });
  }

  const until = pairCooldownMap.get(pairKey) || 0;
  if (nowMs < until) return false;
  pairCooldownMap.set(pairKey, nowMs + cooldownMs);
  return true;
}

function computeDensityGainScale() {
  const nowMs = nowWallMs();
  const dtMs = Math.max(0, nowMs - lastDensityWallMs);
  lastDensityWallMs = nowMs;
  collisionDensity = collisionDensity * Math.exp(-dtMs / DENSITY_DECAY_MS) + 1;
  return clamp(1 / (1 + Math.max(0, collisionDensity - 1.5) * 0.22), 0.45, 1.0);
}

function triggerLeadDucking(durationMs = 240) {
  const target = nowWallMs() + durationMs;
  if (target > duckingUntilWallMs) {
    duckingUntilWallMs = target;
  }
}

function getSupportDuckingScale() {
  return nowWallMs() < duckingUntilWallMs ? DUCKING_GAIN_MUL : 1.0;
}

/* ============================================================================
 * 6. 公開コントロール API（初期OFF・15msフェードミュート・切替）
 * ========================================================================== */

export function isSoundEnabled() {
  return soundEnabled;
}

export function setSoundEnabled(enabled) {
  const next = Boolean(enabled);
  if (next === soundEnabled) {
    if (next && (!audioCtx || needsAudioRecovery || audioCtx.state !== 'running')) {
      hardInitAudioContext(false);
    }
    return soundEnabled;
  }

  soundEnabled = next;
  muteFadeToken += 1;
  const currentToken = muteFadeToken;

  if (soundEnabled) {
    needsAudioRecovery = false;
    pendingTouchendUnlock = false;
    hardInitAudioContext(true);
  } else {
    stopAllLoops();
    needsAudioRecovery = false;
    pendingTouchendUnlock = false;
    const ctx = audioCtx;
    const gain = masterGain;
    if (ctx && gain) {
      try {
        const now = ctx.currentTime;
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(Math.max(SAFE_EXP_FLOOR, gain.gain.value), now);
        gain.gain.linearRampToValueAtTime(SAFE_EXP_FLOOR, now + MUTE_FADE_SEC);
      } catch (_e) {}

      window.setTimeout(() => {
        if (muteFadeToken !== currentToken || soundEnabled) return;
        if (audioCtx === ctx && ctx.state === 'running') {
          try {
            ctx.suspend().catch(() => {});
          } catch (_e) {}
        }
      }, MUTE_SUSPEND_DELAY_MS);
    }
  }

  return soundEnabled;
}

export function toggleSound() {
  return setSoundEnabled(!soundEnabled);
}

export function resetAudioRuntime() {
  stopAllLoops();
  bgmState.currentTrackKey = null;
  bgmState.stepIndex = 0;
  bgmState.nextNoteTime = 0;
  pairCooldownMap.clear();
  collisionDensity = 0;
  duckingUntilWallMs = 0;
  stepParity = 0;
}

/* ============================================================================
 * 7. 縦型ボンバーマン専用 18種 動的波形合成効果音（iPhoneスピーカー最適化）
 * ========================================================================== */

/** 1) 爆弾設置（小気味よい中低域ポップ音） */
export function playBombPlace() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('bombPlace')) return;
  const t = a.ctx.currentTime;
  const scale = computeDensityGainScale();
  scheduleTone(a.ctx, a.dest, { type: 'triangle', freq: 210, endFreq: 118, duration: 0.085, attack: 0.003, gain: 0.24 * scale, filterFreq: 1200, startTime: t });
  scheduleTone(a.ctx, a.dest, { type: 'sine', freq: 360, endFreq: 240, duration: 0.055, attack: 0.002, gain: 0.14 * scale, startTime: t + 0.01 });
}

/** 2) 導火線チリチリ／爆発直前チック音（脇役音・ペア別CD＆ダッキング対応） */
export function playFuseTick(sourceKey = null) {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('fuseTick') || !allowByPairCooldown(sourceKey, 240)) return;
  const t = a.ctx.currentTime;
  const mul = getSupportDuckingScale();
  scheduleNoise(a.ctx, a.dest, { filterType: 'bandpass', freq: 2100, endFreq: 1450, q: 2.2, duration: 0.032, attack: 0.002, gain: 0.085 * mul, startTime: t });
}

/** 3) 爆弾爆発（重低音直接設計：三角波 132→58Hz＋矩形波倍音＋ローパスノイズ・連鎖音程アクセント） */
export function playExplode(chainDepth = 0, sourceKey = null) {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('explode') || !allowByPairCooldown(sourceKey, 120)) return;
  triggerLeadDucking(240);
  const t = a.ctx.currentTime;
  const scale = computeDensityGainScale();
  const depthBoost = 1 + clamp(safeFinite(chainDepth, 0), 0, 5) * 0.045;

  // 実効低音ボディ（高音折り返しなしの重厚設計）
  scheduleTone(a.ctx, a.dest, {
    type: 'triangle',
    freq: 132 * depthBoost,
    endFreq: 58,
    duration: 0.26,
    attack: 0.003,
    gain: 0.30 * scale,
    filterFreq: 860,
    startTime: t
  });
  // 倍音アタックパンチ
  scheduleTone(a.ctx, a.dest, {
    type: 'square',
    freq: 196 * depthBoost,
    endFreq: 78,
    duration: 0.15,
    attack: 0.003,
    gain: 0.16 * scale,
    filterFreq: 720,
    startTime: t
  });
  // 爆風ローパスノイズ
  scheduleNoise(a.ctx, a.dest, {
    filterType: 'lowpass',
    freq: 1450,
    endFreq: 240,
    q: 0.85,
    duration: 0.24,
    attack: 0.002,
    gain: 0.28 * scale,
    startTime: t
  });
}

/** 4) リモコン起爆クリック音（鋭い電子スイッチ音） */
export function playRemoteClick() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('remoteClick')) return;
  const t = a.ctx.currentTime;
  scheduleTone(a.ctx, a.dest, { type: 'square', freq: 1174.66, endFreq: 1567.98, duration: 0.048, attack: 0.002, gain: 0.15, filterFreq: 2400, startTime: t });
}

/** 5) ソフトブロック（レンガ）破壊音（脇役音・ペア別CD対応） */
export function playBrickBreak(sourceKey = null) {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('brickBreak') || !allowByPairCooldown(sourceKey, 180)) return;
  const t = a.ctx.currentTime;
  const mul = computeDensityGainScale() * Math.max(0.55, getSupportDuckingScale());
  scheduleNoise(a.ctx, a.dest, { filterType: 'bandpass', freq: 1100, endFreq: 380, q: 1.1, duration: 0.095, attack: 0.002, gain: 0.18 * mul, startTime: t });
  scheduleTone(a.ctx, a.dest, { type: 'triangle', freq: 240, endFreq: 120, duration: 0.07, attack: 0.003, gain: 0.13 * mul, startTime: t });
}

/** 6) 敵撃破（同時撃破・誘爆連鎖数に応じて音程UP：x1→x2→x4→x8） */
export function playEnemyKill(chainKillIndex = 1) {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('enemyKill')) return;
  triggerLeadDucking(200);
  const t = a.ctx.currentTime;
  const step = clamp(Math.floor(safeFinite(chainKillIndex, 1)) - 1, 0, 5);
  const pitchMul = Math.pow(1.12246, step); // 1体ごとに全音（2半音）上昇
  const scale = computeDensityGainScale();

  scheduleTone(a.ctx, a.dest, {
    type: 'triangle',
    freq: 440 * pitchMul,
    endFreq: 660 * pitchMul,
    duration: 0.08,
    attack: 0.003,
    gain: 0.22 * scale,
    startTime: t
  });
  scheduleTone(a.ctx, a.dest, {
    type: 'square',
    freq: 660 * pitchMul,
    endFreq: 987.77 * pitchMul,
    duration: 0.12,
    attack: 0.003,
    gain: 0.14 * scale,
    filterFreq: 2400,
    startTime: t + 0.045
  });
}

/** 7) パワーアップアイテム取得（永続3種＝爽快アルペジオ / 一時特殊5種＝リッチファンファーレ：主役音） */
export function playItemPickup(isSpecial = false) {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('itemPickup')) return;
  triggerLeadDucking(300);
  const t = a.ctx.currentTime;
  const freqs = isSpecial
    ? [523.25, 659.25, 783.99, 1046.50, 1318.51]
    : [587.33, 783.99, 1174.66];

  for (let i = 0; i < freqs.length; i++) {
    const isLast = i === freqs.length - 1;
    scheduleTone(a.ctx, a.dest, {
      type: isLast && isSpecial ? 'square' : 'triangle',
      freq: freqs[i],
      endFreq: freqs[i],
      duration: isLast ? 0.18 : 0.075,
      attack: 0.003,
      gain: isLast && isSpecial ? 0.17 : 0.22,
      filterFreq: 2450,
      startTime: t + i * 0.052
    });
  }
}

/** 8) アイテム／扉への爆風誤爆（敵8体出現アラート：主役音） */
export function playItemBlast() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('itemBlast')) return;
  triggerLeadDucking(240);
  const t = a.ctx.currentTime;
  scheduleTone(a.ctx, a.dest, { type: 'sawtooth', freq: 520, endFreq: 240, duration: 0.11, gain: 0.18, filterFreq: 1500, startTime: t });
  scheduleTone(a.ctx, a.dest, { type: 'square', freq: 440, endFreq: 200, duration: 0.14, gain: 0.16, filterFreq: 1300, startTime: t + 0.08 });
}

/** 9) 出口の扉発見チャイム（レンガから露出した瞬間） */
export function playDoorReveal() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('doorReveal')) return;
  const t = a.ctx.currentTime;
  scheduleTone(a.ctx, a.dest, { type: 'triangle', freq: 659.25, endFreq: 659.25, duration: 0.08, gain: 0.18, startTime: t });
  scheduleTone(a.ctx, a.dest, { type: 'triangle', freq: 987.77, endFreq: 987.77, duration: 0.14, gain: 0.20, startTime: t + 0.06 });
}

/** 10) 敵全滅による出口の扉開錠チャイム（主役音・クロック遅延分離対応） */
export function playDoorUnlock(delaySec = 0) {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('doorUnlock')) return;
  triggerLeadDucking(300);
  const safeDelay = clamp(safeFinite(delaySec, 0), 0, 2.0);
  const t = a.ctx.currentTime + safeDelay;
  const notes = [
    [523.25, 0.00, 0.08],
    [659.25, 0.06, 0.08],
    [783.99, 0.12, 0.09],
    [1046.50, 0.18, 0.22]
  ];
  for (let i = 0; i < notes.length; i++) {
    const [freq, off, dur] = notes[i];
    scheduleTone(a.ctx, a.dest, {
      type: 'triangle',
      freq,
      endFreq: freq,
      duration: dur,
      attack: 0.004,
      gain: 0.22,
      filterFreq: 2600,
      startTime: t + off
    });
  }
}

/** 11) 200秒タイムアップ・ポンタン10体出現警報（主役音） */
export function playPontanAlert() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('pontanAlert')) return;
  triggerLeadDucking(360);
  const t = a.ctx.currentTime;
  for (let i = 0; i < 3; i++) {
    const off = i * 0.11;
    scheduleTone(a.ctx, a.dest, { type: 'square', freq: 880, endFreq: 622.25, duration: 0.09, gain: 0.16, filterFreq: 2100, startTime: t + off });
  }
}

/** 12) ミス（敵接触・自爆：主役音・BGM即停止・クロック遅延分離対応） */
export function playMiss(delaySec = 0) {
  pauseBgm();
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('miss')) return;
  triggerLeadDucking(340);
  const safeDelay = clamp(safeFinite(delaySec, 0), 0, 2.0);
  const t = a.ctx.currentTime + safeDelay;
  scheduleTone(a.ctx, a.dest, { type: 'sawtooth', freq: 440, endFreq: 220, duration: 0.15, gain: 0.20, filterFreq: 1500, startTime: t });
  scheduleTone(a.ctx, a.dest, { type: 'triangle', freq: 330, endFreq: 130, duration: 0.24, gain: 0.22, filterFreq: 1200, startTime: t + 0.12 });
  scheduleNoise(a.ctx, a.dest, { filterType: 'lowpass', freq: 900, endFreq: 240, q: 0.9, duration: 0.16, gain: 0.18, startTime: t + 0.18 });
}

/** 13) ステージクリア／50面完全クリアファンファーレ（主役音・BGM即停止・クロック遅延分離対応） */
export function playClear(isLoopClear = false, delaySec = 0) {
  pauseBgm();
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('clear')) return;
  triggerLeadDucking(360);
  const safeDelay = clamp(safeFinite(delaySec, 0), 0, 2.0);
  const t = a.ctx.currentTime + safeDelay;
  const notes = isLoopClear
    ? [
        [523.25, 0.00, 0.10],
        [659.25, 0.09, 0.10],
        [783.99, 0.18, 0.10],
        [1046.50, 0.28, 0.14],
        [783.99, 0.43, 0.10],
        [1046.50, 0.54, 0.16],
        [1318.51, 0.70, 0.28]
      ]
    : [
        [523.25, 0.00, 0.10],
        [659.25, 0.10, 0.10],
        [783.99, 0.20, 0.10],
        [1046.50, 0.32, 0.14],
        [783.99, 0.46, 0.10],
        [1046.50, 0.58, 0.24]
      ];

  for (let i = 0; i < notes.length; i++) {
    const [freq, offset, dur] = notes[i];
    scheduleTone(a.ctx, a.dest, {
      type: 'triangle',
      freq,
      endFreq: freq,
      duration: dur,
      gain: 0.24,
      startTime: t + offset
    });
  }
}

/** 14) ゲームオーバー終幕音（主役音・BGM即停止・クロック遅延分離対応） */
export function playGameOver(delaySec = 0) {
  pauseBgm();
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('gameOver')) return;
  triggerLeadDucking(360);
  const safeDelay = clamp(safeFinite(delaySec, 0), 0, 2.0);
  const t = a.ctx.currentTime + safeDelay;
  const notes = [
    [392.00, 0.00, 0.15],
    [369.99, 0.16, 0.15],
    [349.23, 0.32, 0.16],
    [329.63, 0.50, 0.34]
  ];
  for (let i = 0; i < notes.length; i++) {
    const [freq, offset, dur] = notes[i];
    scheduleTone(a.ctx, a.dest, {
      type: 'triangle',
      freq,
      endFreq: i === notes.length - 1 ? freq * 0.94 : freq,
      duration: dur,
      gain: 0.23,
      startTime: t + offset
    });
  }
}

/** 15) 歩行のリズミカル足音（脇役音・ダッキング対象） */
export function playStep() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('step')) return;
  const t = a.ctx.currentTime;
  const mul = getSupportDuckingScale();
  stepParity = (stepParity + 1) & 1;
  const f = stepParity === 0 ? 195 : 228;
  scheduleTone(a.ctx, a.dest, {
    type: 'triangle',
    freq: f,
    endFreq: f * 0.82,
    duration: 0.036,
    attack: 0.003,
    gain: 0.042 * mul,
    filterFreq: 1200,
    startTime: t
  });
}

/** 16) 残り時間切迫の控えめ警告ビープ（脇役音・ダッキング対象） */
export function playTimeWarn() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('timeWarn')) return;
  const t = a.ctx.currentTime;
  const mul = getSupportDuckingScale();
  scheduleTone(a.ctx, a.dest, {
    type: 'square',
    freq: 987.77,
    endFreq: 987.77,
    duration: 0.045,
    attack: 0.003,
    gain: 0.075 * mul,
    filterFreq: 2050,
    startTime: t
  });
  scheduleTone(a.ctx, a.dest, {
    type: 'triangle',
    freq: 1174.66,
    endFreq: 1174.66,
    duration: 0.055,
    attack: 0.003,
    gain: 0.072 * mul,
    filterFreq: 2150,
    startTime: t + 0.055
  });
}

/** 17) 弾幕チャット送信・受信の軽快ポップ音（脇役音） */
export function playChat() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('chat')) return;
  const t = a.ctx.currentTime;
  const mul = Math.max(0.6, getSupportDuckingScale());
  scheduleTone(a.ctx, a.dest, { type: 'sine', freq: 783.99, endFreq: 1046.50, duration: 0.065, attack: 0.003, gain: 0.11 * mul, startTime: t });
}

/** 18) UI・デバッグ操作用の控えめタップ音 */
export function playUiTap() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('uiTap')) return;
  const t = a.ctx.currentTime;
  scheduleTone(a.ctx, a.dest, { type: 'triangle', freq: 640, endFreq: 760, duration: 0.036, attack: 0.002, gain: 0.09, startTime: t });
}

/* ============================================================================
 * 8. 統合オブジェクトエクスポート（既存呼び出し規約との親和性確保）
 * ========================================================================== */

export const sound = Object.freeze({
  isEnabled: isSoundEnabled,
  setEnabled: setSoundEnabled,
  toggle: toggleSound,
  bindRecovery: bindAudioRecoveryEvents,
  stopAllLoops,
  resetRuntime: resetAudioRuntime,
  syncBgm,
  pauseBgm,
  playBombPlace,
  playFuseTick,
  playExplode,
  playRemoteClick,
  playBrickBreak,
  playEnemyKill,
  playItemPickup,
  playItemBlast,
  playDoorReveal,
  playDoorUnlock,
  playPontanAlert,
  playMiss,
  playClear,
  playGameOver,
  playStep,
  playTimeWarn,
  playChat,
  playUiTap
});