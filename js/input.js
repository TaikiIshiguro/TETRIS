/*
 * 入力：キーボードとゲームパッド（Gamepad API の standard マッピング）を
 * 共通の「アクション」に変換する。
 */
(function () {
  'use strict';

  const ACTIONS = ['left', 'right', 'soft', 'hard', 'cw', 'ccw', 'hold', 'pause'];

  const KEYMAP = {
    ArrowLeft: 'left',
    ArrowRight: 'right',
    ArrowDown: 'soft',
    Space: 'hard',
    ArrowUp: 'cw',
    KeyX: 'cw',
    KeyZ: 'ccw',
    ControlLeft: 'ccw',
    ControlRight: 'ccw',
    KeyC: 'hold',
    ShiftLeft: 'hold',
    ShiftRight: 'hold',
    Escape: 'pause',
    F1: 'pause',
    Enter: 'pause',
  };

  // standard マッピングのボタン番号
  const PADMAP = {
    0: 'cw',    // A / ×
    2: 'cw',    // X / □
    1: 'ccw',   // B / ○
    3: 'ccw',   // Y / △
    4: 'hold',  // LB
    5: 'hold',  // RB
    9: 'pause', // START
    12: 'hard', // 十字上
    13: 'soft', // 十字下
    14: 'left', // 十字左
    15: 'right',// 十字右
  };
  const STICK_THRESHOLD = 0.5;

  const keyHeld = new Set();      // 押下中のアクション（キーボード）
  const keyPressedQueue = [];     // このフレームで新たに押されたアクション
  const padPrev = {};

  const listeners = { padchange: [] };

  window.addEventListener('keydown', (e) => {
    const action = KEYMAP[e.code];
    if (!action) return;
    e.preventDefault();
    if (e.repeat) return;
    if (!keyHeld.has(e.code)) {
      keyHeld.add(e.code);
      keyPressedQueue.push(action);
    }
  });
  window.addEventListener('keyup', (e) => {
    if (KEYMAP[e.code]) {
      e.preventDefault();
      keyHeld.delete(e.code);
    }
  });
  window.addEventListener('blur', () => keyHeld.clear());

  window.addEventListener('gamepadconnected', (e) => listeners.padchange.forEach((f) => f(e.gamepad)));
  window.addEventListener('gamepaddisconnected', () => listeners.padchange.forEach((f) => f(null)));

  function readPad() {
    const held = new Set();
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const pad of pads) {
      if (!pad) continue;
      pad.buttons.forEach((b, i) => {
        if (PADMAP[i] && (b.pressed || b.value > 0.5)) held.add(PADMAP[i]);
      });
      const x = pad.axes[0] || 0;
      const y = pad.axes[1] || 0;
      if (x < -STICK_THRESHOLD) held.add('left');
      if (x > STICK_THRESHOLD) held.add('right');
      if (y > STICK_THRESHOLD) held.add('soft');
    }
    return held;
  }

  /**
   * 1 フレーム分の入力状態を返す。
   * held: 押下中のアクション, pressed: このフレームで押されたアクション
   */
  function poll() {
    const held = new Set();
    for (const code of keyHeld) held.add(KEYMAP[code]);
    const pressed = new Set(keyPressedQueue);
    keyPressedQueue.length = 0;

    const padHeld = readPad();
    for (const a of ACTIONS) {
      const now = padHeld.has(a);
      if (now) {
        held.add(a);
        if (!padPrev[a]) pressed.add(a);
      }
      padPrev[a] = now;
    }
    return { held, pressed };
  }

  window.GameInput = {
    poll,
    onPadChange(fn) { listeners.padchange.push(fn); },
  };
})();
