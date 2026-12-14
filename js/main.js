/*
 * 起動処理：ゲームループ、UI 更新、音声・入力との接続。
 */
(function () {
  'use strict';

  const { Game, renderField, renderHold, renderNext } = window.BlockGame;
  const Audio = window.GameAudio;
  const Input = window.GameInput;

  const $ = (id) => document.getElementById(id);
  const fieldCtx = $('field').getContext('2d');
  const holdCtx = $('hold').getContext('2d');
  const nextCtx = $('next').getContext('2d');

  const HS_KEY = 'blockdrop.highscore';
  let highScore = Number(localStorage.getItem(HS_KEY) || 0);
  $('highscore').textContent = highScore.toLocaleString();

  let actionTimer = null;
  function showAction(text) {
    $('action-text').textContent = text;
    clearTimeout(actionTimer);
    actionTimer = setTimeout(() => { $('action-text').textContent = ''; }, 1800);
  }

  function showOverlay(title, text, button) {
    $('overlay-title').textContent = title;
    $('overlay-text').textContent = text;
    const btn = $('start-btn');
    btn.hidden = !button;
    if (button) btn.textContent = button;
    $('overlay').hidden = false;
  }
  function hideOverlay() { $('overlay').hidden = true; }

  const game = new Game((type, data) => {
    switch (type) {
      case 'start':
        hideOverlay();
        Audio.setTempo(1);
        Audio.startBgm();
        $('action-text').textContent = '';
        break;
      case 'move': Audio.play('move'); break;
      case 'rotate': Audio.play('rotate'); break;
      case 'softdrop': Audio.play('softdrop'); break;
      case 'harddrop': Audio.play('harddrop'); break;
      case 'lock': Audio.play('lock'); break;
      case 'hold': Audio.play('hold'); break;
      case 'clear': Audio.play('clear', data); break;
      case 'quad': Audio.play('quad'); break;
      case 'spin': Audio.play('spin'); break;
      case 'action': showAction(data); break;
      case 'levelup':
        Audio.play('levelup');
        Audio.setTempo(data);
        showAction(`LEVEL ${data}`);
        break;
      case 'pause':
        Audio.play('pause');
        if (data) {
          Audio.pauseBgm();
          showOverlay('一時停止中', 'Esc / Enter / START で再開', '再開');
        } else {
          Audio.resumeBgm();
          hideOverlay();
        }
        break;
      case 'gameover':
        Audio.stopBgm();
        Audio.play('gameover');
        if (game.score > highScore) {
          highScore = game.score;
          try { localStorage.setItem(HS_KEY, String(highScore)); } catch (e) { /* 保存不可は無視 */ }
        }
        showOverlay('GAME OVER', `スコア ${game.score.toLocaleString()}\nEnter / START でもう一度`, 'もう一度遊ぶ');
        break;
      default: break;
    }
  });

  // ---- UI ----
  $('start-btn').addEventListener('click', () => {
    Audio.unlock();
    if (game.state === 'paused') game.togglePause();
    else game.start();
    $('start-btn').blur();
  });

  // 最初のユーザー操作で音声を有効化
  ['keydown', 'pointerdown'].forEach((ev) => window.addEventListener(ev, () => Audio.unlock()));

  // ページが非表示になったら自動で一時停止
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && game.state === 'playing') game.togglePause();
  });

  // 音量
  const s = Audio.settings;
  const bgm = $('vol-bgm');
  const se = $('vol-se');
  const mute = $('mute-btn');
  bgm.value = s.bgm; $('vol-bgm-out').textContent = s.bgm;
  se.value = s.se; $('vol-se-out').textContent = s.se;
  const setMuteUi = (m) => {
    mute.setAttribute('aria-pressed', String(m));
    mute.textContent = m ? 'ミュート解除' : 'ミュート';
  };
  setMuteUi(s.muted);
  bgm.addEventListener('input', () => { Audio.setBgmVolume(Number(bgm.value)); $('vol-bgm-out').textContent = bgm.value; });
  se.addEventListener('input', () => {
    Audio.unlock();
    Audio.setSeVolume(Number(se.value));
    $('vol-se-out').textContent = se.value;
    Audio.play('move');
  });
  mute.addEventListener('click', () => {
    const m = mute.getAttribute('aria-pressed') !== 'true';
    Audio.setMuted(m);
    setMuteUi(m);
  });
  // 音量スライダーにフォーカスがあると矢印キーが奪われるため、ゲーム中はフォーカスを外す
  [bgm, se].forEach((el) => el.addEventListener('change', () => el.blur()));

  Input.onPadChange((pad) => {
    $('pad-status').textContent = pad ? `ゲームパッド：接続中（${pad.id.slice(0, 24)}）` : 'ゲームパッド：未接続';
  });

  // ---- ゲームループ ----
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(now - last, 100);
    last = now;
    const input = Input.poll();
    if (input.pressed.size) Audio.unlock();
    game.update(dt, input);

    renderField(fieldCtx, game);
    renderHold(holdCtx, game);
    renderNext(nextCtx, game);
    $('score').textContent = game.score.toLocaleString();
    $('level').textContent = game.level;
    $('lines').textContent = game.lines;
    $('highscore').textContent = Math.max(highScore, game.score).toLocaleString();

    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
