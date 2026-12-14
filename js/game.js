/*
 * ゲーム本体：盤面・ピース・回転（壁蹴り）・得点・描画。
 */
(function () {
  'use strict';

  const COLS = 10;
  const ROWS = 40;          // 盤面全体（上 20 行はバッファ）
  const VISIBLE = 20;       // 表示する行数
  const HIDDEN = ROWS - VISIBLE;

  const DAS = 167;          // 横移動のリピート開始までの時間（ms）
  const ARR = 33;           // 横移動のリピート間隔（ms）
  const LOCK_DELAY = 500;   // 接地してから固定までの猶予（ms）
  const LOCK_RESETS = 15;   // 接地中の移動・回転による猶予リセット上限
  const CLEAR_DELAY = 250;  // ライン消去演出の時間（ms）
  const SOFT_DROP_FACTOR = 20;
  const NEXT_COUNT = 5;

  // ピース定義（回転状態 0 の形、バウンディングボックスの大きさ）
  const SHAPES = {
    I: { size: 4, cells: [[0, 1], [1, 1], [2, 1], [3, 1]] },
    O: { size: 4, cells: [[1, 0], [2, 0], [1, 1], [2, 1]] },
    T: { size: 3, cells: [[1, 0], [0, 1], [1, 1], [2, 1]] },
    S: { size: 3, cells: [[1, 0], [2, 0], [0, 1], [1, 1]] },
    Z: { size: 3, cells: [[0, 0], [1, 0], [1, 1], [2, 1]] },
    J: { size: 3, cells: [[0, 0], [0, 1], [1, 1], [2, 1]] },
    L: { size: 3, cells: [[2, 0], [0, 1], [1, 1], [2, 1]] },
  };
  const TYPES = Object.keys(SHAPES);

  // DADS のプリミティブカラーを基にした配色
  const COLORS = {
    I: '#00a3bf',
    O: '#ffc700',
    T: '#8843e1',
    S: '#259d63',
    Z: '#ec0000',
    J: '#3460fb',
    L: '#fb5b01',
    G: '#626264', // ゲームオーバー時の灰色
  };

  // 回転状態ごとのセル座標を事前計算
  const ROTATIONS = {};
  for (const t of TYPES) {
    const { size, cells } = SHAPES[t];
    const states = [cells];
    for (let r = 1; r < 4; r++) {
      states.push(states[r - 1].map(([x, y]) => [size - 1 - y, x]));
    }
    ROTATIONS[t] = t === 'O' ? [cells, cells, cells, cells] : states;
  }

  // 壁蹴りテーブル（x 右が正、y 上が正。盤面座標へは y を反転して適用）
  const KICKS_JLSTZ = {
    '0>1': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
    '1>0': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
    '1>2': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
    '2>1': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
    '2>3': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
    '3>2': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
    '3>0': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
    '0>3': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  };
  const KICKS_I = {
    '0>1': [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
    '1>0': [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]],
    '1>2': [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
    '2>1': [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
    '2>3': [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]],
    '3>2': [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
    '3>0': [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
    '0>3': [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
  };

  // T ピースの「前方」の角（回転状態ごと）
  const T_FRONT = [[[0, 0], [2, 0]], [[2, 0], [2, 2]], [[0, 2], [2, 2]], [[0, 0], [0, 2]]];
  const T_CORNERS = [[0, 0], [2, 0], [0, 2], [2, 2]];

  const LINE_NAMES = ['', 'SINGLE', 'DOUBLE', 'TRIPLE', 'QUAD'];

  /** 落下 1 行あたりの時間（ms） */
  function gravityMs(level) {
    return Math.pow(0.8 - (level - 1) * 0.007, level - 1) * 1000;
  }

  class Game {
    constructor(onEvent) {
      this.onEvent = onEvent || (() => {});
      this.state = 'title'; // title | playing | paused | over
      this.reset();
    }

    reset() {
      this.board = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
      this.bag = [];
      this.queue = [];
      this.hold = null;
      this.holdUsed = false;
      this.score = 0;
      this.lines = 0;
      this.level = 1;
      this.combo = -1;
      this.b2b = false;
      this.piece = null;
      this.clearing = null;
      this.dropTimer = 0;
      this.das = { dir: 0, timer: 0, charged: false };
      this.lastPressedDir = 0;
    }

    start() {
      this.reset();
      this.state = 'playing';
      this.fillQueue();
      this.spawn();
      this.onEvent('start');
    }

    // ---- ランダマイザ（7 種 1 巡） ----
    fillQueue() {
      while (this.queue.length < NEXT_COUNT + 1) {
        if (this.bag.length === 0) {
          this.bag = TYPES.slice();
          for (let i = this.bag.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [this.bag[i], this.bag[j]] = [this.bag[j], this.bag[i]];
          }
        }
        this.queue.push(this.bag.pop());
      }
    }

    spawn(type) {
      if (!type) {
        type = this.queue.shift();
        this.fillQueue();
      }
      const p = { type, rot: 0, x: 3, y: HIDDEN - 2 };
      this.piece = p;
      this.lockTimer = 0;
      this.lockResets = 0;
      this.lowestY = p.y;
      this.lastMoveWasRotate = false;
      this.lastKickIndex = 0;
      this.dropTimer = 0;
      if (this.collides(p.x, p.y, p.rot)) {
        this.gameOver();
        return;
      }
      // 出現直後に 1 行下へ（可能なら）
      if (!this.collides(p.x, p.y + 1, p.rot)) p.y += 1;
    }

    cells(p, x = p.x, y = p.y, rot = p.rot) {
      return ROTATIONS[p.type][rot].map(([cx, cy]) => [x + cx, y + cy]);
    }

    collides(x, y, rot, type = this.piece.type) {
      for (const [cx, cy] of ROTATIONS[type][rot]) {
        const bx = x + cx;
        const by = y + cy;
        if (bx < 0 || bx >= COLS || by >= ROWS) return true;
        if (by >= 0 && this.board[by][bx]) return true;
      }
      return false;
    }

    onGround() {
      const p = this.piece;
      return this.collides(p.x, p.y + 1, p.rot);
    }

    /** 接地中の操作による固定猶予のリセット */
    afterManipulation() {
      if (this.onGround()) {
        if (this.lockResets < LOCK_RESETS) {
          this.lockTimer = 0;
          this.lockResets++;
        }
      }
    }

    move(dx) {
      const p = this.piece;
      if (this.collides(p.x + dx, p.y, p.rot)) return false;
      p.x += dx;
      this.lastMoveWasRotate = false;
      this.afterManipulation();
      this.onEvent('move');
      return true;
    }

    rotate(dir) {
      const p = this.piece;
      if (p.type === 'O') { this.onEvent('rotate'); return false; }
      const from = p.rot;
      const to = (from + dir + 4) % 4;
      const table = p.type === 'I' ? KICKS_I : KICKS_JLSTZ;
      const kicks = table[`${from}>${to}`];
      for (let i = 0; i < kicks.length; i++) {
        const [kx, ky] = kicks[i];
        const nx = p.x + kx;
        const ny = p.y - ky;
        if (!this.collides(nx, ny, to)) {
          p.x = nx; p.y = ny; p.rot = to;
          this.lastMoveWasRotate = true;
          this.lastKickIndex = i;
          this.afterManipulation();
          this.onEvent('rotate');
          return true;
        }
      }
      return false;
    }

    /** 1 行落下。成功したら true */
    stepDown() {
      const p = this.piece;
      if (this.collides(p.x, p.y + 1, p.rot)) return false;
      p.y += 1;
      this.lastMoveWasRotate = false;
      if (p.y > this.lowestY) {
        this.lowestY = p.y;
        this.lockResets = 0;
        this.lockTimer = 0;
      }
      return true;
    }

    hardDrop() {
      let n = 0;
      while (this.stepDown()) n++;
      this.score += n * 2;
      this.onEvent('harddrop');
      this.lockPiece();
    }

    holdPiece() {
      if (this.holdUsed) return;
      const cur = this.piece.type;
      this.holdUsed = true;
      this.onEvent('hold');
      if (this.hold) {
        const t = this.hold;
        this.hold = cur;
        this.spawn(t);
      } else {
        this.hold = cur;
        this.spawn();
      }
    }

    ghostY() {
      const p = this.piece;
      let y = p.y;
      while (!this.collides(p.x, y + 1, p.rot)) y++;
      return y;
    }

    /** T スピン判定：'full' | 'mini' | null */
    detectSpin() {
      const p = this.piece;
      if (p.type !== 'T' || !this.lastMoveWasRotate) return null;
      const occ = ([cx, cy]) => {
        const x = p.x + cx;
        const y = p.y + cy;
        if (x < 0 || x >= COLS || y >= ROWS) return true;
        return y >= 0 && !!this.board[y][x];
      };
      const corners = T_CORNERS.filter(occ).length;
      if (corners < 3) return null;
      const front = T_FRONT[p.rot].filter(occ).length;
      if (front === 2 || this.lastKickIndex === 4) return 'full';
      return 'mini';
    }

    lockPiece() {
      const p = this.piece;
      const spin = this.detectSpin();
      let allHidden = true;
      for (const [x, y] of this.cells(p)) {
        if (y >= 0) this.board[y][x] = p.type;
        if (y >= HIDDEN) allHidden = false;
      }
      this.piece = null;
      if (allHidden) { this.gameOver(); return; }

      const full = [];
      for (let y = 0; y < ROWS; y++) {
        if (this.board[y].every((c) => c)) full.push(y);
      }
      this.scoreLock(full.length, spin);

      if (full.length > 0) {
        this.clearing = { rows: full, timer: 0 };
      } else {
        this.onEvent('lock');
        this.holdUsed = false;
        this.spawn();
      }
    }

    scoreLock(n, spin) {
      const lv = this.level;
      let base = 0;
      let label = '';
      let difficult = false;

      if (spin === 'full') {
        base = [400, 800, 1200, 1600][n];
        label = n ? `T-SPIN ${LINE_NAMES[n]}` : 'T-SPIN';
        difficult = n > 0;
      } else if (spin === 'mini') {
        base = [100, 200, 400][n] || 400;
        label = n ? `T-SPIN MINI ${LINE_NAMES[n]}` : 'T-SPIN MINI';
        difficult = n > 0;
      } else if (n > 0) {
        base = [0, 100, 300, 500, 800][n];
        label = LINE_NAMES[n];
        difficult = n === 4;
      }

      const texts = [];
      let points = base * lv;
      if (n > 0) {
        if (difficult && this.b2b) {
          points = Math.floor(points * 1.5);
          texts.push('BACK-TO-BACK');
        }
        if (difficult) this.b2b = true;
        else this.b2b = false;

        this.combo++;
        if (this.combo > 0) {
          points += 50 * this.combo * lv;
        }
      } else {
        this.combo = -1;
      }
      if (label) texts.unshift(label);
      if (this.combo > 0) texts.push(`${this.combo} COMBO`);

      // パーフェクトクリア（消去後に盤面が空になるか）
      if (n > 0) {
        const remaining = this.board.filter((row) => !row.every((c) => c));
        const empty = remaining.every((row) => row.every((c) => !c));
        if (empty) {
          const pc = [0, 800, 1200, 1800, 2000][n];
          points += (n === 4 && texts.includes('BACK-TO-BACK') ? 3200 : pc) * lv;
          texts.push('PERFECT CLEAR');
        }
      }

      this.score += points;
      if (spin) this.onEvent('spin');
      if (n === 4) this.onEvent('quad');
      else if (n > 0) this.onEvent('clear', n);
      if (texts.length) this.onEvent('action', texts.join('\n'));
    }

    finishClear() {
      const rows = this.clearing.rows;
      this.board = this.board.filter((_, y) => !rows.includes(y));
      while (this.board.length < ROWS) this.board.unshift(Array(COLS).fill(null));
      const before = this.level;
      this.lines += rows.length;
      this.level = Math.floor(this.lines / 10) + 1;
      if (this.level > before) this.onEvent('levelup', this.level);
      this.clearing = null;
      this.holdUsed = false;
      this.spawn();
    }

    gameOver() {
      this.state = 'over';
      // 盤面を灰色に
      for (const row of this.board) row.forEach((c, i) => { if (c) row[i] = 'G'; });
      this.onEvent('gameover');
    }

    togglePause() {
      if (this.state === 'playing') { this.state = 'paused'; this.onEvent('pause', true); }
      else if (this.state === 'paused') { this.state = 'playing'; this.onEvent('pause', false); }
    }

    /** 毎フレームの更新 */
    update(dt, input) {
      const { held, pressed } = input;
      if (pressed.has('pause')) {
        if (this.state === 'title' || this.state === 'over') { this.start(); return; }
        this.togglePause();
        return;
      }
      if (this.state !== 'playing') return;

      if (this.clearing) {
        this.clearing.timer += dt;
        if (this.clearing.timer >= CLEAR_DELAY) this.finishClear();
        // 消去中も横移動の溜め（DAS）は継続
        this.updateDas(dt, held, pressed, false);
        return;
      }
      if (!this.piece) return;

      if (pressed.has('hold')) { this.holdPiece(); if (!this.piece || this.state !== 'playing') return; }
      if (pressed.has('cw')) this.rotate(1);
      if (pressed.has('ccw')) this.rotate(-1);

      this.updateDas(dt, held, pressed, true);

      if (pressed.has('hard')) { this.hardDrop(); return; }

      // 落下
      let interval = gravityMs(this.level);
      const soft = held.has('soft');
      if (soft) interval = Math.min(interval, gravityMs(this.level) / SOFT_DROP_FACTOR);
      this.dropTimer += dt;
      while (this.dropTimer >= interval) {
        this.dropTimer -= interval;
        if (this.stepDown()) {
          if (soft) { this.score += 1; this.onEvent('softdrop'); }
        } else {
          this.dropTimer = 0;
          break;
        }
      }

      // 固定猶予
      if (this.onGround()) {
        this.lockTimer += dt;
        if (this.lockTimer >= LOCK_DELAY || this.lockResets >= LOCK_RESETS) {
          this.lockPiece();
        }
      } else {
        this.lockTimer = 0;
      }
    }

    updateDas(dt, held, pressed, canMove) {
      if (pressed.has('left')) this.lastPressedDir = -1;
      if (pressed.has('right')) this.lastPressedDir = 1;
      const l = held.has('left');
      const r = held.has('right');
      let dir = 0;
      if (l && r) dir = this.lastPressedDir;
      else if (l) dir = -1;
      else if (r) dir = 1;

      if (dir !== this.das.dir) {
        this.das = { dir, timer: 0, charged: false };
        if (dir !== 0 && canMove) this.move(dir);
        return;
      }
      if (dir === 0) return;
      this.das.timer += dt;
      if (!this.das.charged) {
        if (this.das.timer >= DAS) {
          this.das.charged = true;
          this.das.timer -= DAS;
          if (canMove) this.move(dir);
        }
      }
      if (this.das.charged && canMove) {
        while (this.das.timer >= ARR) {
          this.das.timer -= ARR;
          if (!this.move(dir)) { this.das.timer = 0; break; }
        }
      }
    }
  }

  // ---- 描画 ----
  function drawCell(ctx, x, y, size, color, alpha = 1) {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.fillRect(x + 1, y + 1, size - 2, size - 2);
    // 上・左のハイライト、下・右の影
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fillRect(x + 1, y + 1, size - 2, 3);
    ctx.fillRect(x + 1, y + 1, 3, size - 2);
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.fillRect(x + 1, y + size - 4, size - 2, 3);
    ctx.fillRect(x + size - 4, y + 1, 3, size - 2);
    ctx.globalAlpha = 1;
  }

  function renderField(ctx, game) {
    const W = ctx.canvas.width;
    const H = ctx.canvas.height;
    const s = W / COLS;
    ctx.fillStyle = '#1a1a1c';
    ctx.fillRect(0, 0, W, H);

    // グリッド
    ctx.strokeStyle = '#333336';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 1; x < COLS; x++) { ctx.moveTo(x * s + 0.5, 0); ctx.lineTo(x * s + 0.5, H); }
    for (let y = 1; y < VISIBLE; y++) { ctx.moveTo(0, y * s + 0.5); ctx.lineTo(W, y * s + 0.5); }
    ctx.stroke();

    const clearingRows = game.clearing ? game.clearing.rows : [];
    const flash = game.clearing ? Math.floor(game.clearing.timer / 50) % 2 === 0 : false;

    for (let y = HIDDEN; y < ROWS; y++) {
      const isClearing = clearingRows.includes(y);
      for (let x = 0; x < COLS; x++) {
        const c = game.board[y][x];
        if (!c) continue;
        if (isClearing) {
          ctx.fillStyle = flash ? '#ffffff' : '#ffd43d';
          ctx.fillRect(x * s, (y - HIDDEN) * s, s, s);
        } else {
          drawCell(ctx, x * s, (y - HIDDEN) * s, s, COLORS[c]);
        }
      }
    }

    const p = game.piece;
    if (p && (game.state === 'playing' || game.state === 'paused')) {
      // ゴースト
      const gy = game.ghostY();
      ctx.strokeStyle = COLORS[p.type];
      ctx.lineWidth = 2;
      for (const [x, y] of game.cells(p, p.x, gy)) {
        if (y < HIDDEN) continue;
        ctx.globalAlpha = 0.25;
        ctx.fillStyle = COLORS[p.type];
        ctx.fillRect(x * s + 2, (y - HIDDEN) * s + 2, s - 4, s - 4);
        ctx.globalAlpha = 0.9;
        ctx.strokeRect(x * s + 3, (y - HIDDEN) * s + 3, s - 6, s - 6);
        ctx.globalAlpha = 1;
      }
      // 操作中のピース（固定猶予中は少し暗く）
      const lockFade = game.onGround() ? 1 - 0.35 * (game.lockTimer / LOCK_DELAY) : 1;
      for (const [x, y] of game.cells(p)) {
        if (y < HIDDEN) continue;
        drawCell(ctx, x * s, (y - HIDDEN) * s, s, COLORS[p.type], lockFade);
      }
    }
  }

  function drawMini(ctx, type, cx, cy, size, dim) {
    const cells = ROTATIONS[type][0];
    const xs = cells.map((c) => c[0]);
    const ys = cells.map((c) => c[1]);
    const w = Math.max(...xs) - Math.min(...xs) + 1;
    const h = Math.max(...ys) - Math.min(...ys) + 1;
    const ox = cx - (w * size) / 2 - Math.min(...xs) * size;
    const oy = cy - (h * size) / 2 - Math.min(...ys) * size;
    for (const [x, y] of cells) {
      drawCell(ctx, ox + x * size, oy + y * size, size, dim ? COLORS.G : COLORS[type]);
    }
  }

  function renderHold(ctx, game) {
    const { width: W, height: H } = ctx.canvas;
    ctx.fillStyle = '#1a1a1c';
    ctx.fillRect(0, 0, W, H);
    if (game.hold) drawMini(ctx, game.hold, W / 2, H / 2, 22, game.holdUsed);
  }

  function renderNext(ctx, game) {
    const { width: W, height: H } = ctx.canvas;
    ctx.fillStyle = '#1a1a1c';
    ctx.fillRect(0, 0, W, H);
    if (game.state === 'title') return;
    const slot = H / NEXT_COUNT;
    for (let i = 0; i < NEXT_COUNT && i < game.queue.length; i++) {
      drawMini(ctx, game.queue[i], W / 2, slot * i + slot / 2, i === 0 ? 22 : 18, false);
    }
  }

  window.BlockGame = { Game, renderField, renderHold, renderNext };
})();
