/**
 * audio.js
 * @version v2.3 (FC 40th Authentic 0.88-1.02s Long-Tail Blast, Pure 3ch Normal/Bonus BGM, Dual-Axis Footstep, 0.42s Burst Miss & Secret Jingles - Phase F4)
 * @changes
 *   - explosionLfsrBuffer を 0.85s → 1.15s へ延長し、playExplode() を単発 0.88s／連爆 1.02s の超ロング残響爆発音へ進化（2ボイス 32ms クロスフェード上書き・380ms 適正ダッキング・BGM ダッキング下限 0.38 倍）
 *   - normal（142 BPM）および bonus（160 BPM）BGM を初代FC実機準拠の純3チャンネル構成（Ch4 ノイズドラム解放）へ変更し、爆発残響との帯域干渉を排除して抜けを最大化（invincible / hurry は疾走感のため 4ch 維持）
 *   - playStep(isVertical = false) を横移動（220/255Hz）と縦移動（290/330Hz）で音程が変わる明瞭なコツコツ足音（gain: 0.088・duration: 0.026s）へ強化
 *   - playMiss() を「下降ワブル → 強烈『ブーッ！』破裂音（総尺 0.42s：0.00〜0.42s で playGameOver(0.46) と音被りゼロ）」へ刷新
 *   - 初代オマージュ シークレットボーナス6種用の出現ジングル playSecretSpawn() および取得ファンファーレ playSecretPickup() を追加（sound エクスポート登録）
 *   - 上記5点以外の iOS WebKit 5経路自動復旧・デフォルトOFF・300msグレース・15msフェードミュート・PeriodicWaveキャッシュ・他効果音は v2.2 のまま 100% 維持
 *
 * @history
 *   - v2.2 (Phase V2): NES 2A03 15-bit LFSR 低クロック階段轟音バッファ（0.85s）・DPCM風ミッシングファンダメンタル4層重爆音・2ボイス28msクロスフェード上書き・連鎖時低音深化を実装
 *   - v2.1 (Phase U1): NES 2A03 準拠の真の 25%/12.5% デューティパルス波 PeriodicWave・4チャンネル64ステップ8小節全4曲BGM・4100Hz 帯域再最適化・SE 音色 FC 統一を実装
 *   - v2.0 (Phase 4): 縦型スクロールボンバーマン専用 4曲8bit BGM（32ステップ・50%矩形波）＆ 18種効果音エンジン・iOS WebKit 5経路自動復旧基盤を実装
 *
 * Tier 1 基盤モジュール：GRAVITY iOS WebKit 最適化 Pure Web Audio API 動的音響エンジン
 */

import { clamp, safeFinite } from './constants.js?v=1';

/* ============================================================================
 * 1. 定数・音量設計・iPhone 内蔵スピーカー帯域チューニング（NES 2A03 最適化）
 * ========================================================================== */

const MASTER_GAIN_TARGET = 0.78;
const SAFE_EXP_FLOOR = 0.0001;
const CONTEXT_GRACE_MS = 300;
const ZOMBIE_WALL_WINDOW_MS = 180;
const ZOMBIE_MIN_AUDIO_ADVANCE_SEC = 0.001;
const MUTE_FADE_SEC = 0.015;
const MUTE_SUSPEND_DELAY_MS = 25;

/** iPhone 内蔵スピーカー最適化：5kHz+の耳障りな金属ノイズだけを抑え 2.5〜4.1kHz のFC倍音を解放 */
const MASTER_LOWPASS_HZ = 4100;

/** FC パルス波の個別フィルタ帯域（明るさと滑らかさを両立） */
const PULSE_FILTER_HZ = 3600;

/** PeriodicWave 生成時の高調波次数（NES 2A03 の倍音構造を忠実再現） */
const PULSE_HARMONICS = 24;

/** 爆発専用 2A03 LFSR 轟音バッファ長（1.15s）・同時発音上限・上書きクロスフェード（32ms） */
const EXPLOSION_LFSR_DURATION_SEC = 1.15;
const MAX_EXPLOSION_VOICES = 2;
const EXPLOSION_STEAL_FADE_SEC = 0.032;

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
  explode: 26,
  remoteClick: 55,
  brickBreak: 40,
  enemyKill: 45,
  itemPickup: 110,
  itemBlast: 160,
  secretSpawn: 180,
  secretPickup: 180,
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
 * NES 2A03 準拠 8bit BGM シーケンス定義（8分音符×64ステップ＝8小節展開）
 * - normal / bonus: 初代FC実機準拠の純3ch（Ch1: pulse25 / Ch2: pulse125 / Ch3: triangle・Ch4ノイズ解放で爆発残響の抜けを最大化）
 * - invincible / hurry: 疾走感＆切迫感を際立たせる4ch構成（Ch4: 1=キック / 2=スネア / 3=ハイハット）
 *
 * 各トラック 8ステップ × 8小節 = 厳密 64 ステップ構成
 */
const BGM_TRACKS = Object.freeze({
  // 1) 通常面（142 BPM・Fメジャー系・純3ch：明るく跳ねる王道パズルアクション・マーチ）
  normal: Object.freeze({
    bpm: 142,
    leadGain: 0.056,
    subGain: 0.036,
    bassGain: 0.098,
    drumGain: 0,
    leadType: 'pulse25',
    subType: 'pulse125',
    bassType: 'triangle',
    lead: Object.freeze([
      // Aメロ 1〜4小節（キャッチーな8分スタッカート反復モチーフ）
      698.46, 0, 880.00, 698.46, 1046.50, 0, 880.00, 783.99,
      932.33, 0, 880.00, 783.99, 698.46, 0, 659.25, 0,
      698.46, 0, 880.00, 1046.50, 1174.66, 0, 1046.50, 880.00,
      783.99, 880.00, 932.33, 783.99, 659.25, 0, 523.25, 0,
      // Bメロ 5〜8小節（軽快な展開 → 頭へ気持ちよく帰着）
      932.33, 0, 1174.66, 932.33, 1046.50, 0, 880.00, 0,
      783.99, 0, 880.00, 932.33, 880.00, 0, 698.46, 0,
      783.99, 932.33, 1174.66, 0, 1046.50, 880.00, 698.46, 0,
      659.25, 783.99, 932.33, 783.99, 698.46, 0, 0, 0
    ]),
    sub: Object.freeze([
      // Ch2: 3度/6度の追っかけハモり ＆ 裏拍コード刻み
      0, 523.25, 698.46, 0, 880.00, 523.25, 698.46, 0,
      587.33, 0, 698.46, 587.33, 523.25, 0, 523.25, 392.00,
      0, 523.25, 698.46, 880.00, 932.33, 0, 880.00, 698.46,
      523.25, 659.25, 783.99, 659.25, 523.25, 0, 392.00, 0,
      587.33, 0, 932.33, 587.33, 698.46, 0, 523.25, 698.46,
      587.33, 0, 698.46, 587.33, 523.25, 0, 440.00, 523.25,
      587.33, 783.99, 932.33, 0, 880.00, 698.46, 523.25, 0,
      523.25, 659.25, 783.99, 659.25, 523.25, 0, 440.00, 0
    ]),
    bass: Object.freeze([
      174.61, 0, 261.63, 0, 220.00, 0, 261.63, 0,
      233.08, 0, 349.23, 0, 261.63, 0, 196.00, 0,
      174.61, 0, 261.63, 0, 233.08, 0, 293.66, 0,
      261.63, 0, 196.00, 0, 261.63, 293.66, 329.63, 0,
      233.08, 0, 349.23, 0, 220.00, 0, 349.23, 0,
      196.00, 0, 293.66, 0, 174.61, 0, 261.63, 0,
      196.00, 0, 293.66, 0, 220.00, 0, 293.66, 0,
      261.63, 0, 196.00, 233.08, 174.61, 0, 261.63, 0
    ]),
    drum: null
  }),

  // 2) ボーナス面（160 BPM・Cメジャー・純3ch：30秒無敵のお祭り高速アルペジオ曲）
  bonus: Object.freeze({
    bpm: 160,
    leadGain: 0.056,
    subGain: 0.036,
    bassGain: 0.098,
    drumGain: 0,
    leadType: 'pulse25',
    subType: 'pulse125',
    bassType: 'triangle',
    lead: Object.freeze([
      523.25, 659.25, 783.99, 1046.50, 783.99, 1046.50, 1318.51, 0,
      1174.66, 987.77, 783.99, 1174.66, 987.77, 0, 783.99, 0,
      880.00, 1046.50, 1318.51, 1046.50, 987.77, 880.00, 783.99, 0,
      698.46, 880.00, 1046.50, 880.00, 783.99, 0, 987.77, 0,
      1046.50, 0, 1318.51, 1046.50, 1174.66, 0, 1046.50, 880.00,
      698.46, 880.00, 1046.50, 1396.91, 1318.51, 0, 1046.50, 0,
      1174.66, 1046.50, 987.77, 880.00, 783.99, 987.77, 1174.66, 0,
      1318.51, 1174.66, 1046.50, 783.99, 1046.50, 0, 0, 0
    ]),
    sub: Object.freeze([
      0, 523.25, 659.25, 783.99, 659.25, 783.99, 1046.50, 0,
      987.77, 783.99, 587.33, 987.77, 783.99, 0, 587.33, 0,
      659.25, 880.00, 1046.50, 880.00, 783.99, 659.25, 587.33, 0,
      523.25, 698.46, 880.00, 698.46, 587.33, 0, 783.99, 0,
      783.99, 0, 1046.50, 783.99, 880.00, 0, 783.99, 659.25,
      523.25, 698.46, 880.00, 1046.50, 1046.50, 0, 783.99, 0,
      880.00, 783.99, 698.46, 659.25, 587.33, 783.99, 987.77, 0,
      1046.50, 987.77, 783.99, 659.25, 783.99, 0, 523.25, 0
    ]),
    bass: Object.freeze([
      261.63, 0, 392.00, 0, 329.63, 0, 392.00, 0,
      196.00, 0, 293.66, 0, 246.94, 0, 293.66, 0,
      220.00, 0, 329.63, 0, 261.63, 0, 329.63, 0,
      174.61, 0, 261.63, 0, 196.00, 0, 293.66, 0,
      261.63, 0, 392.00, 0, 329.63, 0, 261.63, 0,
      174.61, 0, 261.63, 0, 220.00, 0, 261.63, 0,
      293.66, 0, 220.00, 0, 196.00, 0, 293.66, 0,
      261.63, 0, 196.00, 246.94, 261.63, 0, 196.00, 0
    ]),
    drum: null
  }),

  // 3) 無敵専用曲（172 BPM・Gメジャー：パーフェクトマン取得時の疾走パルス連打曲）
  invincible: Object.freeze({
    bpm: 172,
    leadGain: 0.058,
    subGain: 0.036,
    bassGain: 0.096,
    drumGain: 0.040,
    leadType: 'pulse25',
    subType: 'pulse125',
    bassType: 'triangle',
    lead: Object.freeze([
      783.99, 987.77, 1174.66, 987.77, 1318.51, 1174.66, 987.77, 783.99,
      1174.66, 1174.66, 1046.50, 987.77, 880.00, 987.77, 1174.66, 0,
      783.99, 987.77, 1174.66, 1318.51, 1567.98, 1318.51, 1174.66, 987.77,
      1046.50, 987.77, 880.00, 783.99, 880.00, 0, 1174.66, 0,
      1567.98, 1318.51, 1174.66, 1567.98, 1318.51, 1174.66, 987.77, 783.99,
      1046.50, 1318.51, 1567.98, 1318.51, 1174.66, 0, 1046.50, 0,
      880.00, 1046.50, 1318.51, 1046.50, 1174.66, 1046.50, 987.77, 880.00,
      783.99, 987.77, 1174.66, 1567.98, 1567.98, 0, 1174.66, 0
    ]),
    sub: Object.freeze([
      587.33, 783.99, 987.77, 783.99, 1046.50, 987.77, 783.99, 587.33,
      880.00, 880.00, 783.99, 739.99, 659.25, 739.99, 880.00, 0,
      659.25, 783.99, 987.77, 1046.50, 1174.66, 1046.50, 987.77, 783.99,
      783.99, 739.99, 659.25, 587.33, 659.25, 0, 880.00, 0,
      1174.66, 987.77, 783.99, 1174.66, 987.77, 783.99, 659.25, 587.33,
      783.99, 1046.50, 1318.51, 1046.50, 987.77, 0, 783.99, 0,
      659.25, 783.99, 1046.50, 783.99, 880.00, 783.99, 739.99, 659.25,
      587.33, 783.99, 987.77, 1174.66, 1174.66, 0, 880.00, 0
    ]),
    bass: Object.freeze([
      196.00, 0, 293.66, 0, 246.94, 0, 293.66, 0,
      293.66, 0, 220.00, 0, 293.66, 0, 369.99, 0,
      164.81, 0, 246.94, 0, 196.00, 0, 246.94, 0,
      261.63, 0, 329.63, 0, 293.66, 0, 220.00, 0,
      196.00, 0, 293.66, 0, 246.94, 0, 196.00, 0,
      261.63, 0, 392.00, 0, 329.63, 0, 261.63, 0,
      220.00, 0, 329.63, 0, 293.66, 0, 369.99, 0,
      196.00, 0, 246.94, 293.66, 196.00, 0, 293.66, 0
    ]),
    drum: Object.freeze([
      1, 3, 2, 3, 1, 3, 2, 3,
      1, 3, 2, 3, 1, 1, 2, 3,
      1, 3, 2, 3, 1, 3, 2, 3,
      1, 3, 2, 1, 2, 3, 2, 2,
      1, 3, 2, 3, 1, 3, 2, 3,
      1, 3, 2, 3, 1, 1, 2, 3,
      1, 3, 2, 3, 1, 3, 2, 3,
      1, 1, 2, 1, 2, 2, 2, 3
    ])
  }),

  // 4) 残り時間切迫＆ポンタン襲来（164 BPM・Dマイナー：緊迫クロマチック上昇リフ＆高速ドラム）
  hurry: Object.freeze({
    bpm: 164,
    leadGain: 0.056,
    subGain: 0.036,
    bassGain: 0.096,
    drumGain: 0.040,
    leadType: 'pulse25',
    subType: 'pulse125',
    bassType: 'triangle',
    lead: Object.freeze([
      587.33, 0, 698.46, 587.33, 880.00, 0, 830.61, 0,
      783.99, 0, 698.46, 659.25, 554.37, 0, 440.00, 0,
      587.33, 698.46, 880.00, 0, 932.33, 880.00, 783.99, 0,
      880.00, 0, 830.61, 880.00, 1108.73, 0, 880.00, 0,
      587.33, 622.25, 659.25, 698.46, 739.99, 783.99, 880.00, 0,
      932.33, 0, 783.99, 932.33, 1046.50, 0, 783.99, 0,
      932.33, 880.00, 783.99, 698.46, 659.25, 587.33, 554.37, 0,
      587.33, 0, 880.00, 587.33, 1174.66, 0, 0, 0
    ]),
    sub: Object.freeze([
      0, 440.00, 523.25, 0, 698.46, 0, 659.25, 0,
      587.33, 0, 523.25, 493.88, 440.00, 0, 329.63, 0,
      440.00, 523.25, 698.46, 0, 783.99, 698.46, 587.33, 0,
      659.25, 0, 554.37, 659.25, 880.00, 0, 659.25, 0,
      440.00, 466.16, 493.88, 523.25, 554.37, 587.33, 698.46, 0,
      783.99, 0, 587.33, 783.99, 880.00, 0, 587.33, 0,
      783.99, 698.46, 587.33, 523.25, 493.88, 440.00, 440.00, 0,
      440.00, 0, 698.46, 440.00, 880.00, 0, 659.25, 0
    ]),
    bass: Object.freeze([
      146.83, 146.83, 0, 174.61, 220.00, 0, 174.61, 0,
      233.08, 0, 174.61, 0, 220.00, 0, 164.81, 0,
      146.83, 146.83, 0, 220.00, 196.00, 0, 233.08, 0,
      220.00, 0, 277.18, 0, 329.63, 0, 220.00, 0,
      146.83, 155.56, 164.81, 174.61, 185.00, 196.00, 220.00, 0,
      196.00, 0, 293.66, 0, 261.63, 0, 196.00, 0,
      233.08, 0, 196.00, 0, 220.00, 0, 277.18, 0,
      146.83, 0, 220.00, 174.61, 146.83, 0, 220.00, 0
    ]),
    drum: Object.freeze([
      1, 3, 1, 3, 2, 3, 3, 1,
      1, 3, 2, 3, 1, 1, 2, 3,
      1, 3, 1, 3, 2, 3, 3, 1,
      1, 3, 2, 1, 2, 1, 2, 3,
      1, 3, 1, 3, 2, 3, 1, 3,
      1, 3, 2, 3, 1, 1, 2, 3,
      1, 3, 1, 3, 2, 3, 2, 1,
      1, 2, 1, 2, 1, 2, 2, 0
    ])
  })
});

/* ============================================================================
 * 2. 内部ステート（単一 AudioContext ＆ PeriodicWave / LFSR キャッシュ ＆ 5経路復旧監視）
 * ========================================================================== */

let audioCtx = null;
let masterGain = null;
let masterFilter = null;
let masterCompressor = null;
let noiseBuffer = null;
let explosionLfsrBuffer = null;
let silentUnlockBuffer = null;

/** NES 2A03 パルス波 PeriodicWave キャッシュ（AudioContext 再構築時に必ず null リセット） */
let pulse25Wave = null;
let pulse125Wave = null;

/** 爆発専用アクティブボイス管理（上限2ボイス・32msクロスフェード上書き用） */
const activeExplosionVoices = [];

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
 * 3. 低レベル Web Audio ヘルパー（PeriodicWave・LFSR轟音キャッシュ・安全ランプ）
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
 * フーリエ級数 b_k = (2 / (k * pi)) * sin(k * pi * D) から NES 2A03 パルス波を生成
 * @param {AudioContext} ctx
 * @param {number} duty デューティ比（0.25 または 0.125）
 * @returns {PeriodicWave|null}
 */
function buildPulsePeriodicWave(ctx, duty) {
  if (!ctx || typeof ctx.createPeriodicWave !== 'function') return null;
  try {
    const real = new Float32Array(PULSE_HARMONICS + 1);
    const imag = new Float32Array(PULSE_HARMONICS + 1);
    for (let k = 1; k <= PULSE_HARMONICS; k++) {
      imag[k] = (2 / (k * Math.PI)) * Math.sin(k * Math.PI * duty);
    }
    return ctx.createPeriodicWave(real, imag);
  } catch (_err) {
    return null;
  }
}

/**
 * キャッシュ済みの FC パルス波（pulse25 / pulse125）を取得（GCゼロ）
 * @param {AudioContext} ctx
 * @param {'pulse25'|'pulse125'} kind
 * @returns {PeriodicWave|null}
 */
function getCachedPulseWave(ctx, kind) {
  if (!ctx) return null;
  if (kind === 'pulse25') {
    if (!pulse25Wave) {
      pulse25Wave = buildPulsePeriodicWave(ctx, 0.25);
    }
    return pulse25Wave;
  }
  if (kind === 'pulse125') {
    if (!pulse125Wave) {
      pulse125Wave = buildPulsePeriodicWave(ctx, 0.125);
    }
    return pulse125Wave;
  }
  return null;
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
 * NES 2A03 15-bit LFSR（bit0 ^ bit1 -> bit14）低クロック階段降下轟音バッファ（1.15s）を生成・キャッシュ
 * 前半（0〜0.14s: 3523Hz）→ 中盤（0.14〜0.38s: 1761Hz）→ 後半（0.38〜0.72s: 880Hz）→ 余韻（0.72〜1.15s: 520Hz）へ階段降下
 * @param {AudioContext} ctx
 * @returns {AudioBuffer|null}
 */
function getCachedExplosionLfsrBuffer(ctx) {
  if (!ctx) return null;
  if (explosionLfsrBuffer && explosionLfsrBuffer.sampleRate === ctx.sampleRate) {
    return explosionLfsrBuffer;
  }
  try {
    const sampleRate = ctx.sampleRate || 44100;
    const length = Math.floor(sampleRate * EXPLOSION_LFSR_DURATION_SEC);
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);

    let lfsr = 0x7fff;
    let phaseAccum = 0;
    let heldSample = 1.0;

    for (let i = 0; i < length; i++) {
      const sec = i / sampleRate;
      let clockHz;
      if (sec < 0.14) {
        clockHz = 3523;
      } else if (sec < 0.38) {
        clockHz = 1761;
      } else if (sec < 0.72) {
        clockHz = 880;
      } else {
        clockHz = 520;
      }

      phaseAccum += clockHz / sampleRate;
      if (phaseAccum >= 1.0) {
        const steps = Math.floor(phaseAccum);
        phaseAccum -= steps;
        for (let s = 0; s < steps; s++) {
          const feedback = (lfsr & 1) ^ ((lfsr >> 1) & 1);
          lfsr = ((lfsr >> 1) | (feedback << 14)) & 0x7fff;
          if (lfsr === 0) lfsr = 0x7fff;
        }
        heldSample = (lfsr & 1) ? 0.96 : -0.96;
      }
      data[i] = heldSample;
    }

    explosionLfsrBuffer = buffer;
    return explosionLfsrBuffer;
  } catch (_err) {
    return null;
  }
}

/**
 * 稼働中の爆発ボイスをすべて安全に停止・解放する（離脱・ミュート・コンテキスト再構築用）
 */
function stopAllExplosionVoices() {
  for (let i = activeExplosionVoices.length - 1; i >= 0; i--) {
    const voice = activeExplosionVoices[i];
    if (voice && typeof voice.forceStop === 'function') {
      voice.forceStop();
    }
  }
  activeExplosionVoices.length = 0;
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
 * 単発オシレータ発音ヘルパー（NES 2A03 pulse25 / pulse125 PeriodicWave 対応・自動 disconnect）
 * @param {AudioContext} ctx
 * @param {AudioNode} dest
 * @param {object} opts
 */
function scheduleTone(ctx, dest, opts) {
  const startTime = Math.max(ctx.currentTime, safeFinite(opts.startTime, ctx.currentTime));
  const duration = Math.max(0.015, safeFinite(opts.duration, 0.12));
  const attack = Math.min(duration * 0.4, Math.max(0.002, safeFinite(opts.attack, 0.003)));
  const peakGain = clamp(safeFinite(opts.gain, 0.2), SAFE_EXP_FLOOR, 1.0);
  const startFreq = Math.max(40, safeFinite(opts.freq, 440));
  const endFreq = opts.endFreq !== undefined ? Math.max(40, safeFinite(opts.endFreq, startFreq)) : startFreq;

  const osc = ctx.createOscillator();
  const gainNode = ctx.createGain();
  const waveType = opts.type || 'triangle';

  if (waveType === 'pulse25' || waveType === 'pulse125') {
    const customWave = getCachedPulseWave(ctx, waveType);
    if (customWave) {
      osc.setPeriodicWave(customWave);
    } else {
      osc.type = 'square';
    }
  } else {
    osc.type = waveType;
  }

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
  const fStart = clamp(safeFinite(opts.freq, 1200), 150, 5500);
  const fEnd = opts.endFreq !== undefined ? clamp(safeFinite(opts.endFreq, fStart), 150, 5500) : fStart;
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
 * 3.5 NES 2A03 8bit BGM Lookahead スケジューラ（64ステップ全4曲・通常/ボーナス純3ch）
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
 * 1ステップ分の NES チャンネル（Ch1主旋律 / Ch2対旋律 / Ch3三角波ベース / Ch4ドラム［対応曲のみ］）を先行予約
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
  const duckScale = Math.max(0.38, getSupportDuckingScale());
  const stepLen = track.bass.length;
  const nextIdx = (stepIdx + 1) % stepLen;

  // Ch3: FC 三角波ベース（ルート⇔5度⇔オクターブの弾むウォーキングベース）
  const bassFreq = track.bass[stepIdx] || 0;
  if (bassFreq > 0) {
    const nextBass = track.bass[nextIdx] || 0;
    const bassDurMul = nextBass === 0 ? 0.86 : 0.68;
    scheduleTone(ctx, dest, {
      type: track.bassType || 'triangle',
      freq: bassFreq * pitchMul,
      endFreq: bassFreq * pitchMul,
      duration: Math.max(0.05, stepDur * bassDurMul),
      attack: 0.004,
      gain: track.bassGain * duckScale,
      filterFreq: 1650,
      startTime: noteTime
    });
  }

  // Ch1: 主旋律（pulse25・次が休符なら歌う余韻、連続音は歯切れよいFCスタッカート）
  const leadFreq = track.lead[stepIdx] || 0;
  if (leadFreq > 0) {
    const nextLead = track.lead[nextIdx] || 0;
    const leadDurMul = nextLead === 0
      ? 0.88
      : (bgmState.mode === 'invincible' ? 0.56 : 0.64);
    scheduleTone(ctx, dest, {
      type: track.leadType || 'pulse25',
      freq: leadFreq * pitchMul,
      endFreq: leadFreq * pitchMul,
      duration: Math.max(0.042, stepDur * leadDurMul),
      attack: 0.003,
      gain: track.leadGain * duckScale,
      filterFreq: PULSE_FILTER_HZ,
      startTime: noteTime
    });
  }

  // Ch2: 対旋律・3度/6度ハモり（pulse125・軽快な掛け合い）
  const subFreq = track.sub ? (track.sub[stepIdx] || 0) : 0;
  if (subFreq > 0) {
    const nextSub = track.sub[nextIdx] || 0;
    const subDurMul = nextSub === 0 ? 0.80 : 0.54;
    scheduleTone(ctx, dest, {
      type: track.subType || 'pulse125',
      freq: subFreq * pitchMul,
      endFreq: subFreq * pitchMul,
      duration: Math.max(0.038, stepDur * subDurMul),
      attack: 0.003,
      gain: safeFinite(track.subGain, 0.036) * duckScale,
      filterFreq: PULSE_FILTER_HZ,
      startTime: noteTime
    });
  }

  // Ch4: 乾いた FC ノイズドラム＆タイトキック（normal / bonus は純3chのためスキップ）
  const drumHit = (track.drum && track.drumGain > 0) ? (track.drum[stepIdx] || 0) : 0;
  if (drumHit > 0) {
    const drumBaseGain = safeFinite(track.drumGain, 0.036) * duckScale;
    if (drumHit === 1) {
      scheduleTone(ctx, dest, {
        type: 'triangle',
        freq: 185,
        endFreq: 76,
        duration: 0.048,
        attack: 0.002,
        gain: drumBaseGain * 1.48,
        filterFreq: 800,
        startTime: noteTime
      });
    } else if (drumHit === 2) {
      scheduleNoise(ctx, dest, {
        filterType: 'bandpass',
        freq: 2400,
        endFreq: 1150,
        q: 1.2,
        duration: 0.044,
        attack: 0.002,
        gain: drumBaseGain * 1.10,
        startTime: noteTime
      });
    } else if (drumHit === 3) {
      scheduleNoise(ctx, dest, {
        filterType: 'highpass',
        freq: 3100,
        endFreq: 3100,
        q: 0.9,
        duration: 0.018,
        attack: 0.002,
        gain: drumBaseGain * 0.56,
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
 * 稼働中の持続音ループおよび爆発ボイスをすべて即座に停止・解放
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
  stopAllExplosionVoices();
}

/**
 * 同期ハード初期化：旧 AudioContext と PeriodicWave / LFSR キャッシュを安全破棄し、新規マスターバスを同期構築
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
  explosionLfsrBuffer = null;
  silentUnlockBuffer = null;
  // 旧 AudioContext に紐づく PeriodicWave を確実に破棄（復帰時 InvalidStateError 完全防止）
  pulse25Wave = null;
  pulse125Wave = null;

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

    // 新規 AudioContext 用の 25% / 12.5% パルス波および 1.15s 2A03 LFSR 爆発轟音バッファを1回だけ事前キャッシュ生成
    pulse25Wave = buildPulsePeriodicWave(ctx, 0.25);
    pulse125Wave = buildPulsePeriodicWave(ctx, 0.125);
    getCachedExplosionLfsrBuffer(ctx);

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
      scheduleTone(ctx, gain, { type: 'pulse25', freq: 587.33, endFreq: 587.33, duration: 0.065, gain: 0.14, filterFreq: PULSE_FILTER_HZ, startTime: t });
      scheduleTone(ctx, gain, { type: 'pulse25', freq: 880.0, endFreq: 880.0, duration: 0.11, gain: 0.16, filterFreq: PULSE_FILTER_HZ, startTime: t + 0.055 });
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
 * 7. 縦型ボンバーマン専用 20種 FC音色統一 効果音（iPhoneスピーカー最適化）
 * ========================================================================== */

/** 1) 爆弾設置（小気味よいFC三角波＋パルス低域ポップ音） */
export function playBombPlace() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('bombPlace')) return;
  const t = a.ctx.currentTime;
  const scale = computeDensityGainScale();
  scheduleTone(a.ctx, a.dest, { type: 'triangle', freq: 220, endFreq: 112, duration: 0.08, attack: 0.002, gain: 0.24 * scale, filterFreq: 1400, startTime: t });
  scheduleTone(a.ctx, a.dest, { type: 'pulse25', freq: 340, endFreq: 210, duration: 0.048, attack: 0.002, gain: 0.11 * scale, filterFreq: 2200, startTime: t + 0.008 });
}

/** 2) 導火線チリチリ／爆発直前チック音（脇役音・ペア別CD＆ダッキング対応） */
export function playFuseTick(sourceKey = null) {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('fuseTick') || !allowByPairCooldown(sourceKey, 240)) return;
  const t = a.ctx.currentTime;
  const mul = getSupportDuckingScale();
  scheduleNoise(a.ctx, a.dest, { filterType: 'bandpass', freq: 2600, endFreq: 1700, q: 2.0, duration: 0.030, attack: 0.002, gain: 0.085 * mul, startTime: t });
}

/**
 * 3) 爆弾爆発（NES 2A03 15-bit LFSR 階段轟音＋DPCM風倍音補完重低音・単発0.88s/連爆1.02s超ロング残響・2ボイス32ms上書き制御）
 *    ※共通 collisionDensity 減衰から完全独立し、10連ドミノ誘爆でも爆竹化・コンプレッサー潰れゼロ
 * @param {number} [chainDepth=0] 誘爆連鎖深度（深いほど低音深化＆超ロング残響延長）
 * @param {string|null} [sourceKey=null] 同一爆弾の重複発音防止キー
 */
export function playExplode(chainDepth = 0, sourceKey = null) {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('explode') || !allowByPairCooldown(sourceKey, 120)) return;

  const ctx = a.ctx;
  const lfsrBuf = getCachedExplosionLfsrBuffer(ctx) || getCachedNoiseBuffer(ctx);
  if (!lfsrBuf) return;

  // アタック〜中盤の 380ms のみ適正ダッキングし、後半残響は純3ch BGMの背後で響かせる
  triggerLeadDucking(380);

  // 2ボイス上限制御：3発目発火時は最古ボイスを 32ms リニアクロスフェードで安全上書き
  while (activeExplosionVoices.length >= MAX_EXPLOSION_VOICES) {
    const oldest = activeExplosionVoices.shift();
    if (oldest && typeof oldest.steal === 'function') {
      oldest.steal(EXPLOSION_STEAL_FADE_SEC);
    }
  }

  const t = ctx.currentTime;
  const depth = clamp(Math.floor(safeFinite(chainDepth, 0)), 0, 6);
  // Layer 4: 連鎖するほどピッチを低く太く（1.00 -> 0.86）、超ロング残響を延長（単発 0.88s -> 連爆 1.02s）
  const pitchMul = 1.0 - depth * 0.0233;
  const tailDur = 0.88 + Math.min(depth, 5) * 0.028;
  const voiceLevel = depth > 0 ? 0.94 : 1.0;

  const voiceGain = ctx.createGain();
  voiceGain.gain.setValueAtTime(voiceLevel, t);
  voiceGain.connect(a.dest);

  const voiceNodes = [voiceGain];
  const voiceSources = [];

  // --------------------------------------------------------------------------
  // Layer 1: DPCM風重低音ボディ ＋ ミッシング・ファンダメンタル2倍音（iPhone小型スピーカー対応）
  // --------------------------------------------------------------------------
  const bodyDur = 0.56; // 3ms attack + 75ms hold + 0.482s tail
  const bodyEnd = t + bodyDur;

  const subOsc = ctx.createOscillator();
  subOsc.type = 'triangle';
  subOsc.frequency.setValueAtTime(Math.max(40, 145 * pitchMul), t);
  subOsc.frequency.exponentialRampToValueAtTime(Math.max(40, 50 * pitchMul), bodyEnd);

  const subGain = ctx.createGain();
  subGain.gain.setValueAtTime(SAFE_EXP_FLOOR, t);
  subGain.gain.linearRampToValueAtTime(0.36, t + 0.003);
  subGain.gain.setValueAtTime(0.34, t + 0.078);
  subGain.gain.exponentialRampToValueAtTime(SAFE_EXP_FLOOR, bodyEnd);

  const subFilter = ctx.createBiquadFilter();
  subFilter.type = 'lowpass';
  subFilter.frequency.setValueAtTime(680, t);
  subFilter.Q.setValueAtTime(0.9, t);

  subOsc.connect(subFilter);
  subFilter.connect(subGain);
  subGain.connect(voiceGain);
  voiceNodes.push(subOsc, subFilter, subGain);
  voiceSources.push(subOsc);

  // 2倍音（290 -> 100Hz・pulse25）：小型スピーカー上で豊かな低音錯覚（Missing Fundamental）を生成
  const harmOsc = ctx.createOscillator();
  const p25 = getCachedPulseWave(ctx, 'pulse25');
  if (p25) {
    harmOsc.setPeriodicWave(p25);
  } else {
    harmOsc.type = 'square';
  }
  harmOsc.frequency.setValueAtTime(Math.max(80, 290 * pitchMul), t);
  harmOsc.frequency.exponentialRampToValueAtTime(Math.max(60, 100 * pitchMul), bodyEnd);

  const harmFilter = ctx.createBiquadFilter();
  harmFilter.type = 'lowpass';
  harmFilter.frequency.setValueAtTime(680, t);
  harmFilter.Q.setValueAtTime(0.85, t);

  const harmGain = ctx.createGain();
  harmGain.gain.setValueAtTime(SAFE_EXP_FLOOR, t);
  harmGain.gain.linearRampToValueAtTime(0.22, t + 0.003);
  harmGain.gain.setValueAtTime(0.20, t + 0.078);
  harmGain.gain.exponentialRampToValueAtTime(SAFE_EXP_FLOOR, bodyEnd);

  harmOsc.connect(harmFilter);
  harmFilter.connect(harmGain);
  harmGain.connect(voiceGain);
  voiceNodes.push(harmOsc, harmFilter, harmGain);
  voiceSources.push(harmOsc);

  // --------------------------------------------------------------------------
  // Layer 2: NES 2A03 15-bit LFSR 超ロング残響轟音本体（LPF 2800 -> 220Hz, Q=1.65, 110msホールド＋0.88〜1.02s残響）
  // --------------------------------------------------------------------------
  const roarEnd = t + tailDur;
  const roarSrc = ctx.createBufferSource();
  roarSrc.buffer = lfsrBuf;
  const rateJitter = (Math.random() - 0.5) * 0.06;
  roarSrc.playbackRate.setValueAtTime(clamp(1.01 - depth * 0.014 + rateJitter, 0.90, 1.05), t);

  const roarFilter = ctx.createBiquadFilter();
  roarFilter.type = 'lowpass';
  roarFilter.frequency.setValueAtTime(2800, t);
  roarFilter.frequency.exponentialRampToValueAtTime(220, roarEnd);
  roarFilter.Q.setValueAtTime(1.65, t);

  const roarGain = ctx.createGain();
  const roarPeak = 0.40 + Math.min(depth, 4) * 0.015;
  roarGain.gain.setValueAtTime(SAFE_EXP_FLOOR, t);
  roarGain.gain.linearRampToValueAtTime(roarPeak, t + 0.003);
  roarGain.gain.setValueAtTime(roarPeak * 0.92, t + 0.113);
  roarGain.gain.exponentialRampToValueAtTime(SAFE_EXP_FLOOR, roarEnd);

  roarSrc.connect(roarFilter);
  roarFilter.connect(roarGain);
  roarGain.connect(voiceGain);
  voiceNodes.push(roarSrc, roarFilter, roarGain);
  voiceSources.push(roarSrc);

  // --------------------------------------------------------------------------
  // Layer 3: 初期炸裂クラック（LFSR 先頭 45ms・BPF 1550Hz・Q=0.9：1発ごとのキレと輪郭分離）
  // --------------------------------------------------------------------------
  const crackDur = 0.052;
  const crackEnd = t + crackDur;
  const crackSrc = ctx.createBufferSource();
  crackSrc.buffer = lfsrBuf;
  crackSrc.playbackRate.setValueAtTime(clamp(1.05 + (Math.random() - 0.5) * 0.08, 0.96, 1.12), t);

  const crackFilter = ctx.createBiquadFilter();
  crackFilter.type = 'bandpass';
  crackFilter.frequency.setValueAtTime(1550, t);
  crackFilter.Q.setValueAtTime(0.9, t);

  const crackGain = ctx.createGain();
  crackGain.gain.setValueAtTime(SAFE_EXP_FLOOR, t);
  crackGain.gain.linearRampToValueAtTime(0.28, t + 0.002);
  crackGain.gain.exponentialRampToValueAtTime(SAFE_EXP_FLOOR, crackEnd);

  crackSrc.connect(crackFilter);
  crackFilter.connect(crackGain);
  crackGain.connect(voiceGain);
  voiceNodes.push(crackSrc, crackFilter, crackGain);
  voiceSources.push(crackSrc);

  // --------------------------------------------------------------------------
  // ボイスライフサイクル管理（通常終了・32ms上書き終了・強制終了すべてで確実 disconnect）
  // --------------------------------------------------------------------------
  let cleaned = false;
  let stealTimerId = null;

  const cleanupVoice = () => {
    if (cleaned) return;
    cleaned = true;
    if (stealTimerId !== null) {
      window.clearTimeout(stealTimerId);
      stealTimerId = null;
    }
    const idx = activeExplosionVoices.indexOf(voiceHandle);
    if (idx !== -1) {
      activeExplosionVoices.splice(idx, 1);
    }
    for (let i = 0; i < voiceNodes.length; i++) {
      try {
        if (voiceNodes[i] && typeof voiceNodes[i].disconnect === 'function') {
          voiceNodes[i].disconnect();
        }
      } catch (_e) {}
    }
  };

  const stopSourcesAt = (stopTime) => {
    for (let i = 0; i < voiceSources.length; i++) {
      try {
        voiceSources[i].stop(stopTime);
      } catch (_e) {}
    }
  };

  const voiceHandle = {
    steal(fadeSec = EXPLOSION_STEAL_FADE_SEC) {
      if (cleaned) return;
      const now = ctx.currentTime;
      const dur = Math.max(0.01, safeFinite(fadeSec, EXPLOSION_STEAL_FADE_SEC));
      try {
        const curGain = Math.max(SAFE_EXP_FLOOR, safeFinite(voiceGain.gain.value, voiceLevel));
        voiceGain.gain.cancelScheduledValues(now);
        voiceGain.gain.setValueAtTime(curGain, now);
        voiceGain.gain.linearRampToValueAtTime(SAFE_EXP_FLOOR, now + dur);
        stopSourcesAt(now + dur + 0.008);
      } catch (_e) {}
      if (stealTimerId === null && typeof window !== 'undefined') {
        stealTimerId = window.setTimeout(cleanupVoice, Math.ceil((dur + 0.02) * 1000));
      }
    },
    forceStop() {
      if (cleaned) return;
      try {
        stopSourcesAt(ctx.currentTime);
      } catch (_e) {}
      cleanupVoice();
    }
  };

  activeExplosionVoices.push(voiceHandle);

  // 最長ノード（Layer 2 roarSrc）終了時に全ノードを一括解放
  roarSrc.onended = cleanupVoice;

  subOsc.start(t);
  subOsc.stop(bodyEnd + 0.012);
  harmOsc.start(t);
  harmOsc.stop(bodyEnd + 0.012);
  roarSrc.start(t);
  roarSrc.stop(roarEnd + 0.014);
  crackSrc.start(t);
  crackSrc.stop(crackEnd + 0.010);
}

/** 4) リモコン起爆クリック音（鋭いFC 12.5%パルス電子スイッチ音） */
export function playRemoteClick() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('remoteClick')) return;
  const t = a.ctx.currentTime;
  scheduleTone(a.ctx, a.dest, { type: 'pulse125', freq: 1174.66, endFreq: 1567.98, duration: 0.048, attack: 0.002, gain: 0.14, filterFreq: PULSE_FILTER_HZ, startTime: t });
}

/** 5) ソフトブロック（レンガ）破壊音（脇役音・ペア別CD対応） */
export function playBrickBreak(sourceKey = null) {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('brickBreak') || !allowByPairCooldown(sourceKey, 180)) return;
  const t = a.ctx.currentTime;
  const mul = computeDensityGainScale() * Math.max(0.55, getSupportDuckingScale());
  scheduleNoise(a.ctx, a.dest, { filterType: 'bandpass', freq: 1350, endFreq: 420, q: 1.1, duration: 0.09, attack: 0.002, gain: 0.17 * mul, startTime: t });
  scheduleTone(a.ctx, a.dest, { type: 'triangle', freq: 240, endFreq: 120, duration: 0.068, attack: 0.003, gain: 0.13 * mul, startTime: t });
}

/** 6) 敵撃破（FC pulse25＋triangle・同時撃破/誘爆連鎖数に応じて音程UP：x1→x2→x4→x8） */
export function playEnemyKill(chainKillIndex = 1) {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('enemyKill')) return;
  triggerLeadDucking(200);
  const t = a.ctx.currentTime;
  const step = clamp(Math.floor(safeFinite(chainKillIndex, 1)) - 1, 0, 5);
  const pitchMul = Math.pow(1.12246, step); // 1体ごとに全音（2半音）上昇
  const scale = computeDensityGainScale();

  scheduleTone(a.ctx, a.dest, {
    type: 'pulse25',
    freq: 440 * pitchMul,
    endFreq: 660 * pitchMul,
    duration: 0.075,
    attack: 0.002,
    gain: 0.16 * scale,
    filterFreq: PULSE_FILTER_HZ,
    startTime: t
  });
  scheduleTone(a.ctx, a.dest, {
    type: 'pulse125',
    freq: 660 * pitchMul,
    endFreq: 987.77 * pitchMul,
    duration: 0.115,
    attack: 0.002,
    gain: 0.14 * scale,
    filterFreq: PULSE_FILTER_HZ,
    startTime: t + 0.042
  });
}

/** 7) パワーアップアイテム取得（FC pulse25 爽快アルペジオ / 特殊5種リッチファンファーレ：主役音） */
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
      type: 'pulse25',
      freq: freqs[i],
      endFreq: freqs[i],
      duration: isLast ? 0.18 : 0.068,
      attack: 0.002,
      gain: isLast ? 0.17 : 0.15,
      filterFreq: PULSE_FILTER_HZ,
      startTime: t + i * 0.050
    });
  }
}

/** 8) アイテム／扉への爆風誤爆（敵8体出現アラート：FC pulse125＋pulse25 主役音） */
export function playItemBlast() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('itemBlast')) return;
  triggerLeadDucking(240);
  const t = a.ctx.currentTime;
  scheduleTone(a.ctx, a.dest, { type: 'pulse125', freq: 520, endFreq: 240, duration: 0.11, gain: 0.16, filterFreq: 2200, startTime: t });
  scheduleTone(a.ctx, a.dest, { type: 'pulse25', freq: 440, endFreq: 196, duration: 0.14, gain: 0.15, filterFreq: 2000, startTime: t + 0.08 });
}

/** 9) 出口の扉発見チャイム（レンガから露出した瞬間） */
export function playDoorReveal() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('doorReveal')) return;
  const t = a.ctx.currentTime;
  scheduleTone(a.ctx, a.dest, { type: 'pulse25', freq: 659.25, endFreq: 659.25, duration: 0.075, gain: 0.14, filterFreq: PULSE_FILTER_HZ, startTime: t });
  scheduleTone(a.ctx, a.dest, { type: 'pulse25', freq: 987.77, endFreq: 987.77, duration: 0.135, gain: 0.16, filterFreq: PULSE_FILTER_HZ, startTime: t + 0.058 });
}

/** 10) 敵全滅による出口の扉開錠チャイム（FC pulse25＋triangle 主役音・クロック遅延分離対応） */
export function playDoorUnlock(delaySec = 0) {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('doorUnlock')) return;
  triggerLeadDucking(300);
  const safeDelay = clamp(safeFinite(delaySec, 0), 0, 2.0);
  const t = a.ctx.currentTime + safeDelay;
  const notes = [
    [523.25, 0.00, 0.075],
    [659.25, 0.058, 0.075],
    [783.99, 0.116, 0.085],
    [1046.50, 0.175, 0.22]
  ];
  for (let i = 0; i < notes.length; i++) {
    const [freq, off, dur] = notes[i];
    scheduleTone(a.ctx, a.dest, {
      type: 'pulse25',
      freq,
      endFreq: freq,
      duration: dur,
      attack: 0.003,
      gain: 0.16,
      filterFreq: PULSE_FILTER_HZ,
      startTime: t + off
    });
  }
}

/** 11) 200秒タイムアップ・ポンタン10体出現警報（FC pulse125 主役音） */
export function playPontanAlert() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('pontanAlert')) return;
  triggerLeadDucking(360);
  const t = a.ctx.currentTime;
  for (let i = 0; i < 3; i++) {
    const off = i * 0.11;
    scheduleTone(a.ctx, a.dest, { type: 'pulse125', freq: 880, endFreq: 622.25, duration: 0.09, gain: 0.16, filterFreq: PULSE_FILTER_HZ, startTime: t + off });
  }
}

/**
 * 12) ミス（敵接触・自爆：初代FC風の「下降ワブル → 強烈『ブーッ！』破裂音」・総尺 0.42s で playGameOver(0.46) と完全非干渉）
 * @param {number} [delaySec=0]
 */
export function playMiss(delaySec = 0) {
  pauseBgm();
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('miss')) return;
  triggerLeadDucking(420);
  const safeDelay = clamp(safeFinite(delaySec, 0), 0, 2.0);
  const t = a.ctx.currentTime + safeDelay;

  // 前半（0.00〜0.17s）：初代風の急降下ワブル（パルス2声デチューン）
  scheduleTone(a.ctx, a.dest, { type: 'pulse25', freq: 493.88, endFreq: 215.0, duration: 0.165, attack: 0.002, gain: 0.18, filterFreq: 2600, startTime: t });
  scheduleTone(a.ctx, a.dest, { type: 'pulse125', freq: 466.16, endFreq: 196.0, duration: 0.155, attack: 0.002, gain: 0.13, filterFreq: 2400, startTime: t + 0.01 });

  // 後半（0.16〜0.42s）：ビクッと震える強烈な「ブーッ！」破裂ブザー＋低域ノイズ破裂
  scheduleTone(a.ctx, a.dest, { type: 'sawtooth', freq: 122.0, endFreq: 78.0, duration: 0.255, attack: 0.003, gain: 0.28, filterFreq: 1350, filterQ: 1.4, startTime: t + 0.16 });
  scheduleTone(a.ctx, a.dest, { type: 'pulse125', freq: 244.0, endFreq: 156.0, duration: 0.245, attack: 0.003, gain: 0.20, filterFreq: 2200, startTime: t + 0.16 });
  scheduleNoise(a.ctx, a.dest, { filterType: 'bandpass', freq: 1180, endFreq: 260, q: 1.0, duration: 0.24, attack: 0.002, gain: 0.26, startTime: t + 0.17 });
}

/** 13) ステージクリア／50面完全クリアファンファーレ（FC 2声ハーモニー・BGM即停止・クロック遅延分離対応） */
export function playClear(isLoopClear = false, delaySec = 0) {
  pauseBgm();
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('clear')) return;
  triggerLeadDucking(360);
  const safeDelay = clamp(safeFinite(delaySec, 0), 0, 2.0);
  const t = a.ctx.currentTime + safeDelay;
  const notes = isLoopClear
    ? [
        [523.25, 392.00, 0.00, 0.095],
        [659.25, 523.25, 0.09, 0.095],
        [783.99, 659.25, 0.18, 0.095],
        [1046.50, 783.99, 0.28, 0.135],
        [783.99, 659.25, 0.43, 0.095],
        [1046.50, 783.99, 0.54, 0.155],
        [1318.51, 1046.50, 0.70, 0.28]
      ]
    : [
        [523.25, 392.00, 0.00, 0.095],
        [659.25, 523.25, 0.10, 0.095],
        [783.99, 659.25, 0.20, 0.095],
        [1046.50, 783.99, 0.32, 0.135],
        [783.99, 659.25, 0.46, 0.095],
        [1046.50, 783.99, 0.58, 0.24]
      ];

  for (let i = 0; i < notes.length; i++) {
    const [freq, subFreq, offset, dur] = notes[i];
    scheduleTone(a.ctx, a.dest, {
      type: 'pulse25',
      freq,
      endFreq: freq,
      duration: dur,
      gain: 0.16,
      filterFreq: PULSE_FILTER_HZ,
      startTime: t + offset
    });
    scheduleTone(a.ctx, a.dest, {
      type: 'triangle',
      freq: subFreq,
      endFreq: subFreq,
      duration: dur,
      gain: 0.18,
      filterFreq: 1800,
      startTime: t + offset
    });
  }
}

/** 14) ゲームオーバー終幕音（FC pulse25＋triangle・主役音・BGM即停止・クロック遅延分離対応） */
export function playGameOver(delaySec = 0) {
  pauseBgm();
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('gameOver')) return;
  triggerLeadDucking(360);
  const safeDelay = clamp(safeFinite(delaySec, 0), 0, 2.0);
  const t = a.ctx.currentTime + safeDelay;
  const notes = [
    [392.00, 293.66, 0.00, 0.15],
    [369.99, 277.18, 0.16, 0.15],
    [349.23, 261.63, 0.32, 0.16],
    [329.63, 246.94, 0.50, 0.34]
  ];
  for (let i = 0; i < notes.length; i++) {
    const [freq, subFreq, offset, dur] = notes[i];
    const isLast = i === notes.length - 1;
    scheduleTone(a.ctx, a.dest, {
      type: 'pulse25',
      freq,
      endFreq: isLast ? freq * 0.94 : freq,
      duration: dur,
      gain: 0.15,
      filterFreq: 2600,
      startTime: t + offset
    });
    scheduleTone(a.ctx, a.dest, {
      type: 'triangle',
      freq: subFreq,
      endFreq: isLast ? subFreq * 0.94 : subFreq,
      duration: dur,
      gain: 0.18,
      filterFreq: 1600,
      startTime: t + offset
    });
  }
}

/**
 * 15) 歩行のリズミカル縦横2音コツコツ足音（初代FC風の明瞭な歩幅フィードバック・ダッキング対象）
 * @param {boolean} [isVertical=false] 縦移動（上下）時 true、横移動（左右）時 false
 */
export function playStep(isVertical = false) {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('step')) return;
  const t = a.ctx.currentTime;
  const mul = getSupportDuckingScale();
  stepParity = (stepParity + 1) & 1;

  // 横移動：ポコ・ポコ（220/255Hz） / 縦移動：ピコ・ピコ（290/330Hz）
  const baseFreq = isVertical
    ? (stepParity === 0 ? 290 : 330)
    : (stepParity === 0 ? 220 : 255);

  scheduleTone(a.ctx, a.dest, {
    type: 'triangle',
    freq: baseFreq,
    endFreq: baseFreq * 0.78,
    duration: 0.026,
    attack: 0.002,
    gain: 0.088 * mul,
    filterFreq: 1600,
    startTime: t
  });
}

/** 16) 残り時間切迫の控えめ警告ビープ（FC pulse125・脇役音・ダッキング対象） */
export function playTimeWarn() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('timeWarn')) return;
  const t = a.ctx.currentTime;
  const mul = getSupportDuckingScale();
  scheduleTone(a.ctx, a.dest, {
    type: 'pulse125',
    freq: 987.77,
    endFreq: 987.77,
    duration: 0.045,
    attack: 0.003,
    gain: 0.072 * mul,
    filterFreq: PULSE_FILTER_HZ,
    startTime: t
  });
  scheduleTone(a.ctx, a.dest, {
    type: 'pulse25',
    freq: 1174.66,
    endFreq: 1174.66,
    duration: 0.055,
    attack: 0.003,
    gain: 0.068 * mul,
    filterFreq: PULSE_FILTER_HZ,
    startTime: t + 0.055
  });
}

/** 17) 弾幕チャット送信・受信の軽快ポップ音（脇役音） */
export function playChat() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('chat')) return;
  const t = a.ctx.currentTime;
  const mul = Math.max(0.6, getSupportDuckingScale());
  scheduleTone(a.ctx, a.dest, { type: 'pulse25', freq: 783.99, endFreq: 1046.50, duration: 0.062, attack: 0.002, gain: 0.095 * mul, filterFreq: PULSE_FILTER_HZ, startTime: t });
}

/** 18) UI・デバッグ操作用の控えめタップ音 */
export function playUiTap() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('uiTap')) return;
  const t = a.ctx.currentTime;
  scheduleTone(a.ctx, a.dest, { type: 'pulse25', freq: 640, endFreq: 760, duration: 0.036, attack: 0.002, gain: 0.075, filterFreq: PULSE_FILTER_HZ, startTime: t });
}

/** 19) 初代オマージュ シークレットボーナス出現ジングル（キラキラ上昇FCアルペジオ・主役音） */
export function playSecretSpawn() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('secretSpawn')) return;
  triggerLeadDucking(320);
  const t = a.ctx.currentTime;
  const freqs = [783.99, 987.77, 1174.66, 1479.98, 1567.98];
  for (let i = 0; i < freqs.length; i++) {
    const isLast = i === freqs.length - 1;
    scheduleTone(a.ctx, a.dest, {
      type: i % 2 === 0 ? 'pulse125' : 'pulse25',
      freq: freqs[i],
      endFreq: freqs[i],
      duration: isLast ? 0.22 : 0.062,
      attack: 0.002,
      gain: isLast ? 0.16 : 0.14,
      filterFreq: PULSE_FILTER_HZ,
      startTime: t + i * 0.048
    });
  }
}

/** 20) 初代オマージュ シークレットボーナス取得ファンファーレ（豪華2声FCハーモニー・主役音） */
export function playSecretPickup() {
  const a = getPlayableAudio();
  if (!a || !allowByTypeInterval('secretPickup')) return;
  triggerLeadDucking(360);
  const t = a.ctx.currentTime;
  const notes = [
    [523.25, 392.00, 0.00, 0.065],
    [659.25, 523.25, 0.055, 0.065],
    [783.99, 659.25, 0.110, 0.065],
    [1046.50, 783.99, 0.165, 0.075],
    [1318.51, 1046.50, 0.230, 0.085],
    [1567.98, 1318.51, 0.300, 0.24]
  ];
  for (let i = 0; i < notes.length; i++) {
    const [freq, subFreq, offset, dur] = notes[i];
    scheduleTone(a.ctx, a.dest, {
      type: 'pulse25',
      freq,
      endFreq: freq,
      duration: dur,
      attack: 0.002,
      gain: 0.17,
      filterFreq: PULSE_FILTER_HZ,
      startTime: t + offset
    });
    scheduleTone(a.ctx, a.dest, {
      type: 'triangle',
      freq: subFreq,
      endFreq: subFreq,
      duration: dur,
      attack: 0.002,
      gain: 0.16,
      filterFreq: 1800,
      startTime: t + offset
    });
  }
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
  playUiTap,
  playSecretSpawn,
  playSecretPickup
});