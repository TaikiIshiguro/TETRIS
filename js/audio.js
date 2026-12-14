/*
 * 音声：Web Audio API でブラウザ内合成する。
 * 外部音源ファイルは使わないため、著作権上の問題がない（BGM はこのプロジェクト用のオリジナル曲）。
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'blockdrop.audio';

  let ctx = null;
  let master = null;
  let bgmGain = null;
  let seGain = null;

  const settings = { bgm: 50, se: 70, muted: false };
  try {
    Object.assign(settings, JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'));
  } catch (e) { /* 破損した設定は無視 */ }

  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)); } catch (e) { /* 保存不可は無視 */ }
  }

  // 音量 0–100 を聴感に近いカーブに変換
  const curve = (v) => Math.pow(v / 100, 2);

  function applyVolumes() {
    if (!ctx) return;
    const t = ctx.currentTime;
    master.gain.setTargetAtTime(settings.muted ? 0 : 1, t, 0.02);
    bgmGain.gain.setTargetAtTime(curve(settings.bgm) * 0.5, t, 0.02);
    seGain.gain.setTargetAtTime(curve(settings.se) * 0.8, t, 0.02);
  }

  /** ユーザー操作を契機に AudioContext を生成・再開する */
  function unlock() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
      master = ctx.createGain();
      master.connect(ctx.destination);
      bgmGain = ctx.createGain();
      bgmGain.connect(master);
      seGain = ctx.createGain();
      seGain.connect(master);
      applyVolumes();
    }
    if (ctx.state === 'suspended') ctx.resume();
  }

  const midiToFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);

  /** 単音を鳴らす */
  function tone(dest, { freq, start, dur, type = 'square', vol = 0.3, slideTo = null, attack = 0.005, release = 0.05 }) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, start + dur);
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(vol, start + attack);
    g.gain.setValueAtTime(vol, start + Math.max(attack, dur - release));
    g.gain.linearRampToValueAtTime(0, start + dur);
    osc.connect(g);
    g.connect(dest);
    osc.start(start);
    osc.stop(start + dur + 0.02);
  }

  function noise(dest, start, dur, vol) {
    const len = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.value = vol;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 1800;
    src.connect(f); f.connect(g); g.connect(dest);
    src.start(start);
  }

  // ---- 効果音 ----
  const SE = {
    move(t) { tone(seGain, { freq: 520, start: t, dur: 0.03, type: 'square', vol: 0.08 }); },
    rotate(t) { tone(seGain, { freq: 700, slideTo: 900, start: t, dur: 0.05, type: 'square', vol: 0.08 }); },
    softdrop(t) { tone(seGain, { freq: 300, start: t, dur: 0.02, type: 'triangle', vol: 0.06 }); },
    harddrop(t) {
      tone(seGain, { freq: 220, slideTo: 60, start: t, dur: 0.12, type: 'triangle', vol: 0.5 });
      noise(seGain, t, 0.08, 0.25);
    },
    lock(t) { tone(seGain, { freq: 180, slideTo: 120, start: t, dur: 0.07, type: 'triangle', vol: 0.35 }); },
    hold(t) {
      tone(seGain, { freq: 440, start: t, dur: 0.05, type: 'sine', vol: 0.25 });
      tone(seGain, { freq: 660, start: t + 0.05, dur: 0.06, type: 'sine', vol: 0.25 });
    },
    clear(t, lines) {
      const base = [72, 76, 79, 84];
      for (let i = 0; i < lines; i++) {
        tone(seGain, { freq: midiToFreq(base[i]), start: t + i * 0.06, dur: 0.12, type: 'square', vol: 0.15 });
      }
      noise(seGain, t, 0.2, 0.12);
    },
    quad(t) {
      [72, 76, 79, 84, 88].forEach((m, i) => {
        tone(seGain, { freq: midiToFreq(m), start: t + i * 0.05, dur: 0.18, type: 'square', vol: 0.15 });
      });
      tone(seGain, { freq: midiToFreq(96), start: t + 0.25, dur: 0.3, type: 'triangle', vol: 0.25 });
    },
    spin(t) {
      tone(seGain, { freq: 400, slideTo: 1600, start: t, dur: 0.18, type: 'sawtooth', vol: 0.08 });
    },
    levelup(t) {
      [67, 71, 74, 79].forEach((m, i) => {
        tone(seGain, { freq: midiToFreq(m), start: t + i * 0.08, dur: 0.1, type: 'triangle', vol: 0.3 });
      });
    },
    gameover(t) {
      [64, 60, 57, 52].forEach((m, i) => {
        tone(seGain, { freq: midiToFreq(m), start: t + i * 0.22, dur: 0.24, type: 'square', vol: 0.15 });
      });
    },
    pause(t) { tone(seGain, { freq: 880, start: t, dur: 0.08, type: 'sine', vol: 0.25 }); },
  };

  function play(name, arg) {
    if (!ctx || !SE[name]) return;
    SE[name](ctx.currentTime, arg);
  }

  // ---- BGM（オリジナル曲：A マイナー、8 小節ループ） ----
  // 1 要素 = [MIDI ノート番号（null は休符）, 長さ（8 分音符単位）]
  const N = { E4: 64, F4: 65, G4: 67, Gs4: 68, A4: 69, B4: 71, C5: 72, D5: 74, E5: 76, F5: 77, G5: 79, A5: 81 };
  const MELODY = [
    [N.A4, 2], [N.C5, 1], [N.E5, 1], [N.D5, 2], [N.C5, 1], [N.B4, 1],
    [N.A4, 3], [N.E4, 1], [N.A4, 2], [N.B4, 2],
    [N.C5, 2], [N.B4, 1], [N.A4, 1], [N.G4, 2], [N.A4, 1], [N.B4, 1],
    [N.E4, 6], [null, 2],
    [N.F4, 2], [N.A4, 1], [N.C5, 1], [N.B4, 2], [N.A4, 1], [N.G4, 1],
    [N.A4, 2], [N.C5, 2], [N.E5, 2], [N.D5, 2],
    [N.C5, 1], [N.B4, 1], [N.A4, 1], [N.Gs4, 1], [N.A4, 2], [N.B4, 2],
    [N.A4, 6], [null, 2],
    // 後半（展開）
    [N.E5, 2], [N.F5, 1], [N.E5, 1], [N.D5, 2], [N.C5, 2],
    [N.D5, 2], [N.E5, 1], [N.D5, 1], [N.C5, 2], [N.B4, 2],
    [N.C5, 2], [N.D5, 1], [N.C5, 1], [N.B4, 2], [N.A4, 2],
    [N.B4, 2], [N.Gs4, 2], [N.E4, 4],
    [N.A4, 1], [N.B4, 1], [N.C5, 1], [N.D5, 1], [N.E5, 2], [N.A5, 2],
    [N.G5, 2], [N.F5, 1], [N.E5, 1], [N.D5, 2], [N.F5, 2],
    [N.E5, 2], [N.C5, 1], [N.B4, 1], [N.A4, 2], [N.Gs4, 2],
    [N.A4, 6], [null, 2],
  ];
  // 小節ごとのベース根音（MIDI）
  const BASS = [45, 45, 41, 40, 41, 45, 38, 45, 48, 43, 45, 40, 41, 43, 40, 45];

  const bgm = { playing: false, timer: null, nextTime: 0, step: 0, tempo: 1 };
  const BASE_BPM = 144;

  function eighthDur() { return 60 / (BASE_BPM * bgm.tempo) / 2; }

  // メロディを 8 分音符単位の配列に展開
  const melodyEvents = [];
  (function build() {
    let pos = 0;
    for (const [note, len] of MELODY) {
      melodyEvents.push({ pos, note, len });
      pos += len;
    }
  })();
  const LOOP_EIGHTHS = BASS.length * 8;

  function scheduleStep(step, time) {
    const e = eighthDur();
    // メロディ
    for (const ev of melodyEvents) {
      if (ev.pos === step && ev.note !== null) {
        tone(bgmGain, { freq: midiToFreq(ev.note), start: time, dur: ev.len * e * 0.92, type: 'square', vol: 0.12, release: 0.04 });
      }
    }
    // ベース（8 分で根音とオクターブを交互に）
    const bar = Math.floor(step / 8);
    const root = BASS[bar];
    const n = step % 2 === 0 ? root : root + 12;
    tone(bgmGain, { freq: midiToFreq(n), start: time, dur: e * 0.8, type: 'triangle', vol: 0.3 });
    // ハイハット風
    if (step % 2 === 1) noise(bgmGain, time, 0.03, 0.05);
  }

  function scheduler() {
    while (bgm.nextTime < ctx.currentTime + 0.15) {
      scheduleStep(bgm.step, bgm.nextTime);
      bgm.nextTime += eighthDur();
      bgm.step = (bgm.step + 1) % LOOP_EIGHTHS;
    }
  }

  function startBgm() {
    if (!ctx) return;
    stopBgm();
    bgm.playing = true;
    bgm.step = 0;
    bgm.nextTime = ctx.currentTime + 0.1;
    bgm.timer = setInterval(scheduler, 25);
  }

  function stopBgm() {
    bgm.playing = false;
    if (bgm.timer) clearInterval(bgm.timer);
    bgm.timer = null;
  }

  function pauseBgm() { if (bgm.timer) { clearInterval(bgm.timer); bgm.timer = null; } }
  function resumeBgm() {
    if (!ctx || !bgm.playing || bgm.timer) return;
    bgm.nextTime = ctx.currentTime + 0.1;
    bgm.timer = setInterval(scheduler, 25);
  }

  /** レベルに応じてテンポを少し上げる */
  function setTempo(level) { bgm.tempo = 1 + Math.min(level - 1, 14) * 0.025; }

  window.GameAudio = {
    unlock,
    play,
    startBgm,
    stopBgm,
    pauseBgm,
    resumeBgm,
    setTempo,
    get settings() { return { ...settings }; },
    setBgmVolume(v) { settings.bgm = v; save(); applyVolumes(); },
    setSeVolume(v) { settings.se = v; save(); applyVolumes(); },
    setMuted(m) { settings.muted = m; save(); applyVolumes(); },
  };
})();
