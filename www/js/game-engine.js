/**
 * game-engine.js - Core Ludo Game Engine
 * Handles board state, rules, token movement, win detection
 */

// ============================================================
// BOARD CONSTANTS
// ============================================================

export const COLORS = ['red', 'blue', 'green', 'yellow'];

export const COLOR_HEX = {
  red:    '#e74c3c',
  blue:   '#3498db',
  green:  '#2ecc71',
  yellow: '#f1c40f',
};

// Number of cells in the main path
export const TOTAL_PATH_CELLS = 52;
export const HOME_STRETCH = 5; // cells in home column
export const TOKENS_PER_PLAYER = 4;

/**
 * Starting cell index (on main path) for each color.
 * The board path is 0-51 going clockwise.
 */
export const START_CELL = {
  red:    0,
  blue:   13,
  green:  26,
  yellow: 39,
};

/**
 * Safe cells on the main path (star cells + start cells)
 */
export const SAFE_CELLS = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

/**
 * Entry cell to home stretch for each color
 */
export const HOME_ENTRY = {
  red:    51,
  blue:   12,
  green:  25,
  yellow: 38,
};

// Token states
export const TOKEN_STATE = {
  HOME:    'home',    // in home base
  ACTIVE:  'active',  // on main path
  STRETCH: 'stretch', // in home stretch
  DONE:    'done',    // finished
};

// ============================================================
// TOKEN CLASS
// ============================================================

export class Token {
  constructor(color, index) {
    this.color = color;
    this.index = index;             // token index 0-3
    this.id = `${color}_${index}`;
    this.state = TOKEN_STATE.HOME;
    this.pathPos = -1;              // position on main path (0-51)
    this.stretchPos = -1;           // position in home stretch (0-5)
    this.x = 0;                     // canvas X for rendering
    this.y = 0;                     // canvas Y for rendering
    this.targetX = 0;
    this.targetY = 0;
    this.animating = false;
  }

  reset() {
    this.state = TOKEN_STATE.HOME;
    this.pathPos = -1;
    this.stretchPos = -1;
    this.animating = false;
  }

  isHome() { return this.state === TOKEN_STATE.HOME; }
  isActive() { return this.state === TOKEN_STATE.ACTIVE; }
  isStretch() { return this.state === TOKEN_STATE.STRETCH; }
  isDone() { return this.state === TOKEN_STATE.DONE; }

  // Returns absolute board position for collision detection
  getAbsolutePos() {
    if (this.state === TOKEN_STATE.ACTIVE) return `path_${this.pathPos}`;
    if (this.state === TOKEN_STATE.STRETCH) return `stretch_${this.color}_${this.stretchPos}`;
    return null;
  }
}

// ============================================================
// PLAYER CLASS
// ============================================================

export class Player {
  constructor(color, isAI = false, aiDifficulty = 'medium') {
    this.color = color;
    this.isAI = isAI;
    this.aiDifficulty = aiDifficulty;
    this.tokens = Array.from({ length: TOKENS_PER_PLAYER }, (_, i) => new Token(color, i));
    this.consecutiveSixes = 0;
    this.finishedTokens = 0;
    this.isConnected = true;
    this.uid = null;
    this.name = isAI ? `AI (${aiDifficulty})` : color;
    this.avatar = null;
    this.xp = 0;
    this.level = 1;
  }

  getActiveTokens() {
    return this.tokens.filter(t => t.isActive());
  }

  getHomeTokens() {
    return this.tokens.filter(t => t.isHome());
  }

  getMovableTokens(dice) {
    const movable = [];
    for (const token of this.tokens) {
      if (token.isDone()) continue;
      if (token.isHome() && dice === 6) {
        movable.push(token);
      } else if (token.isActive()) {
        // Check if move would overshoot home stretch
        const entry = HOME_ENTRY[this.color];
        const remaining = this.getRemainingPath(token, dice);
        if (remaining !== null) movable.push(token);
      } else if (token.isStretch()) {
        const newPos = token.stretchPos + dice;
        if (newPos <= HOME_STRETCH) movable.push(token);
      }
    }
    return movable;
  }

  /**
   * Calculate remaining steps to complete for active token
   * Returns null if move is invalid
   */
  getRemainingPath(token, steps) {
    if (!token.isActive()) return null;
    const start = START_CELL[this.color];
    const entry = HOME_ENTRY[this.color];

    // Current relative position from start
    let relPos = (token.pathPos - start + TOTAL_PATH_CELLS) % TOTAL_PATH_CELLS;
    let entryRel = (entry - start + TOTAL_PATH_CELLS) % TOTAL_PATH_CELLS;

    const newRel = relPos + steps;

    if (newRel <= entryRel) {
      return newRel; // still on main path
    } else {
      // entering home stretch
      const overshoot = newRel - entryRel;
      if (overshoot <= HOME_STRETCH) return null; // valid but entering stretch
      return null; // overshoot - invalid
    }
  }

  allDone() {
    return this.tokens.every(t => t.isDone());
  }
}

// ============================================================
// GAME ENGINE
// ============================================================

export class GameEngine {
  constructor(audioManager, settingsManager) {
    this.audio = audioManager;
    this.settings = settingsManager;

    this.players = [];
    this.currentPlayerIndex = 0;
    this.diceValue = 0;
    this.diceRolled = false;
    this.gameMode = null; // 'ai' | 'online' | 'private'
    this.myColor = null;   // local player's color in online mode
    this.gameState = 'idle'; // idle | rolling | moving | waiting | finished
    this.turnTimer = null;
    this.turnTimeLeft = 30;
    this.TURN_DURATION = 30;

    this.canvas = null;
    this.ctx = null;
    this.boardRenderer = null;
    this.animationFrameId = null;

    this.moveHistory = [];
    this.onStateChange = null;  // callback for multiplayer sync
    this.onGameOver = null;

    this.theme = 'dark';
    this.skins = { tokens: 'classic', dice: 'classic' };
  }

  /**
   * Initialize a new game
   * @param {Object} config - { mode, playerColors, aiDifficulty, playerCount }
   */
  initGame(config) {
    this.gameMode = config.mode;
    this.players = [];
    this.moveHistory = [];
    this.currentPlayerIndex = 0;
    this.diceValue = 0;
    this.diceRolled = false;
    this.gameState = 'rolling';

    const { playerColors, aiDifficulty, playerCount } = config;

    for (let i = 0; i < playerCount; i++) {
      const color = playerColors[i] || COLORS[i];
      const isAI = config.mode === 'ai' && i > 0;
      const player = new Player(color, isAI, aiDifficulty || 'medium');
      if (config.playerData && config.playerData[i]) {
        player.uid = config.playerData[i].uid;
        player.name = config.playerData[i].name;
        player.avatar = config.playerData[i].avatar;
      }
      this.players.push(player);
    }

    // Setup canvas
    this.canvas = document.getElementById('game-canvas');
    if (this.canvas) {
      this.ctx = this.canvas.getContext('2d');
      // Defer resize until the game screen is actually visible in the DOM
      const doResize = () => {
        this.resizeCanvas();
        if (this.canvas.width === 0) {
          // Screen not laid out yet — retry next frame
          requestAnimationFrame(doResize);
        } else {
          this.startRenderLoop();
          this.placeTokensOnBoard(); // re-place now that canvas has correct size & position
        }
      };
      requestAnimationFrame(doResize);
      // Also re-draw on window resize
      if (this._resizeObserver) this._resizeObserver.disconnect();
      this._resizeObserver = new ResizeObserver(() => {
        this.resizeCanvas();
        // render loop will pick up the new size automatically
      });
      const container = document.getElementById('board-container');
      if (container) this._resizeObserver.observe(container);
    }

    // (placeTokensOnBoard is called inside the requestAnimationFrame callback
    //  above, after the canvas has been sized and positioned in the DOM)

    // Enable dice for first player
    this.updateDiceButton();
    this.updateTurnLabel(this.players[0]);

    console.log(`[GameEngine] Game started: ${config.mode}, ${playerCount} players`);
  }

  resizeCanvas() {
    const container = document.getElementById('board-container');
    if (!container || !this.canvas) return;
    const w = container.clientWidth  || container.offsetWidth  || window.innerWidth;
    const h = container.clientHeight || container.offsetHeight || window.innerHeight;
    const size = Math.min(w, h, 600) || 400; // 400 hard fallback
    this.canvas.width = size;
    this.canvas.height = size;
    this.cellSize = size / 15; // 15x15 grid
  }

  // ============================================================
  // TOKEN PLACEMENT
  // ============================================================

  placeTokensOnBoard() {
    // Home base positions — centered inside the 4×4 inner circle of each zone.
    // Each zone inner rect starts at (zone.row+1, zone.col+1) and is 4 cells wide/tall.
    // The 4 token slots are the centre 2×2 of that rect.
    const homeBasePositions = {
      red:    [[2,2],[2,3],[3,2],[3,3]],
      blue:   [[2,11],[2,12],[3,11],[3,12]],
      green:  [[11,11],[11,12],[12,11],[12,12]],
      yellow: [[11,2],[11,3],[12,2],[12,3]],
    };

    for (const player of this.players) {
      const basePos = homeBasePositions[player.color];
      player.tokens.forEach((token, i) => {
        const [row, col] = basePos[i];
        const { x, y } = this.gridToCanvas(row, col);
        token.x = x;
        token.y = y;
        token.targetX = x;
        token.targetY = y;
        // Sync DOM element position (may already exist from _buildTokenDOM)
        const el = document.getElementById(`token-${token.id}`);
        if (el) {
          el.style.left = `${x}px`;
          el.style.top  = `${y}px`;
        }
      });
    }
  }

  gridToCanvas(row, col) {
    const size = this.canvas ? this.canvas.width : 600;
    const cell = size / 15;
    // Offset: canvas may be centered inside board-container while
    // tokens-layer is position:absolute with inset:10px from container.
    let offsetX = 0, offsetY = 0;
    const layer = document.getElementById('tokens-layer');
    if (this.canvas && layer) {
      const cr = this.canvas.getBoundingClientRect();
      const lr = layer.getBoundingClientRect();
      offsetX = cr.left - lr.left;
      offsetY = cr.top  - lr.top;
    }
    return {
      x: offsetX + col * cell + cell / 2,
      y: offsetY + row * cell + cell / 2,
    };
  }

  // ============================================================
  // PATH MAPPING - Maps path positions to grid coordinates
  // ============================================================

  getPathCoords(pathPos) {
    // 52-cell main path mapped to 15x15 grid
    const path = this._buildPath();
    return path[pathPos] || { row: 7, col: 7 };
  }

  _buildPath() {
    if (this._cachedPath) return this._cachedPath;

    // Classic Ludo path coordinates on 15x15 grid
    // Starting from red's start (row 6, col 1) going clockwise
    const path = [
      // Red column going down (col 1, rows 6 down)
      {row:6,col:1},{row:7,col:1},{row:8,col:1},
      // Bottom-left corner
      {row:8,col:2},{row:8,col:3},{row:8,col:4},{row:8,col:5},
      // Going down col 6
      {row:9,col:6},{row:10,col:6},{row:11,col:6},{row:12,col:6},{row:13,col:6},
      // Bottom row going right
      {row:14,col:6},{row:14,col:7},
      // Blue start
      {row:14,col:8},{row:13,col:8},{row:12,col:8},{row:11,col:8},{row:10,col:8},
      {row:9,col:8},{row:8,col:9},{row:8,col:10},{row:8,col:11},{row:8,col:12},
      {row:8,col:13},
      // Green start area
      {row:8,col:14},{row:7,col:14},
      {row:6,col:14},{row:6,col:13},{row:6,col:12},{row:6,col:11},{row:6,col:10},
      {row:6,col:9},{row:5,col:8},{row:4,col:8},{row:3,col:8},{row:2,col:8},
      {row:1,col:8},
      // Yellow start area
      {row:0,col:8},{row:0,col:7},
      {row:0,col:6},{row:1,col:6},{row:2,col:6},{row:3,col:6},{row:4,col:6},
      {row:5,col:6},{row:6,col:5},{row:6,col:4},{row:6,col:3},{row:6,col:2},
      {row:6,col:1}, // back to start (but cell 51 is before 0)
    ];
    // Fix: last path cell before red start
    path[51] = {row:6,col:0};

    this._cachedPath = path;
    return path;
  }

  getStretchCoords(color, stretchPos) {
    // Home stretch positions (6 cells leading to center)
    const stretches = {
      red:    [{row:7,col:1},{row:7,col:2},{row:7,col:3},{row:7,col:4},{row:7,col:5},{row:7,col:6}],
      blue:   [{row:13,col:7},{row:12,col:7},{row:11,col:7},{row:10,col:7},{row:9,col:7},{row:8,col:7}],
      green:  [{row:7,col:13},{row:7,col:12},{row:7,col:11},{row:7,col:10},{row:7,col:9},{row:7,col:8}],
      yellow: [{row:1,col:7},{row:2,col:7},{row:3,col:7},{row:4,col:7},{row:5,col:7},{row:6,col:7}],
    };
    return stretches[color][stretchPos] || { row: 7, col: 7 };
  }

  // ============================================================
  // DICE
  // ============================================================

  rollDice() {
    if (this.gameState !== 'rolling') return null;
    if (this.diceRolled) return null;

    // In online mode, only allow roll on local player's turn
    if (this.gameMode === 'online' && this.myColor) {
      if (this.getCurrentPlayer().color !== this.myColor) return null;
    }

    const value = Math.floor(Math.random() * 6) + 1;
    this.diceValue = value;
    this.diceRolled = true;

    this.audio?.play('dice');

    // Update dice face for ALL rolls (player + AI)
    const faces = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
    const faceEl = document.getElementById('dice-face');
    if (faceEl) faceEl.textContent = faces[value] || value;
    const diceEl = document.getElementById('dice-3d');
    if (diceEl) {
      diceEl.classList.add('rolling');
      setTimeout(() => diceEl.classList.remove('rolling'), 600);
    }

    // Check if current player has any valid moves
    const currentPlayer = this.getCurrentPlayer();
    const movable = currentPlayer.getMovableTokens(value);

    if (movable.length === 0) {
      // No moves — check for consecutive sixes
      if (value === 6) {
        currentPlayer.consecutiveSixes++;
        if (currentPlayer.consecutiveSixes >= 3) {
          // Three consecutive sixes: skip turn
          this.showToast('Three sixes! Turn lost!');
          currentPlayer.consecutiveSixes = 0;
          this.nextTurn();
          return value;
        }
        // Roll again on six with no movable tokens (unusual edge case)
        this.diceRolled = false;
        return value;
      }
      // No moves available, next turn
      this.scheduleNextTurn(1200);
    } else {
      this.gameState = 'moving';
      if (currentPlayer.isAI) {
        this.scheduleAIMove(800);
      } else {
        // Highlight movable tokens
        this.highlightMovableTokens(movable);
        this.updateDiceButton();
      }
    }

    // Record dice roll for anti-cheat validation
    this.moveHistory.push({ type: 'roll', value, player: currentPlayer.color, time: Date.now() });

    if (this.onStateChange) {
      this.onStateChange({ type: 'roll', value, playerColor: currentPlayer.color });
    }

    return value;
  }

  scheduleNextTurn(delay = 0) {
    setTimeout(() => this.nextTurn(), delay);
  }

  scheduleAIMove(delay = 800) {
    setTimeout(() => {
      const ai = window.App.modules?.ai;
      if (ai) {
        const currentPlayer = this.getCurrentPlayer();
        const movable = currentPlayer.getMovableTokens(this.diceValue);
        if (movable.length > 0) {
          const chosenToken = ai.chooseMove(currentPlayer, movable, this.players, this.diceValue);
          this.moveToken(chosenToken);
        }
      }
    }, delay);
  }

  // ============================================================
  // TOKEN MOVEMENT
  // ============================================================

  moveToken(token) {
    const player = this.getPlayerByColor(token.color);
    if (!player) return false;

    const dice = this.diceValue;
    let moved = false;

    if (token.isHome() && dice === 6) {
      // Launch from home
      token.state = TOKEN_STATE.ACTIVE;
      token.pathPos = START_CELL[player.color];
      this.audio?.play('token-move');
      moved = true;
    } else if (token.isActive()) {
      moved = this._moveActiveToken(token, player, dice);
    } else if (token.isStretch()) {
      const newPos = token.stretchPos + dice;
      if (newPos < HOME_STRETCH) {
        token.stretchPos = newPos;
        this.audio?.play('token-move');
        moved = true;
      } else if (newPos === HOME_STRETCH) {
        // Token reaches home!
        token.state = TOKEN_STATE.DONE;
        token.stretchPos = HOME_STRETCH;
        player.finishedTokens++;
        this.audio?.play('token-home');
        moved = true;

        // Check win
        if (player.allDone()) {
          this.endGame(player);
          return true;
        }
      }
    }

    if (!moved) return false;

    // Animate token to new position
    this.animateToken(token);

    // Check for captures
    if (token.isActive()) {
      this.checkCaptures(token, player);
    }

    // Record move
    this.moveHistory.push({
      type: 'move',
      tokenId: token.id,
      player: player.color,
      dice,
      time: Date.now()
    });

    if (this.onStateChange) {
      this.onStateChange({ type: 'move', tokenId: token.id, playerColor: player.color, dice });
    }

    // Remove highlights
    this.clearHighlights();

    // Six = roll again, otherwise next turn
    if (dice === 6 && !player.allDone()) {
      player.consecutiveSixes++;
      if (player.consecutiveSixes < 3) {
        this.diceRolled = false;
        this.gameState = 'rolling';
        this.showToast('Six! Roll again!');
        this.audio?.play('six');
        if (player.isAI) {
          setTimeout(() => this.aiRollDice(), 1000);
        }
      } else {
        player.consecutiveSixes = 0;
        this.scheduleNextTurn(1000);
      }
    } else {
      player.consecutiveSixes = 0;
      this.scheduleNextTurn(800);
    }

    this.updateDiceButton();
    return true;
  }

  _moveActiveToken(token, player, steps) {
    const start = START_CELL[player.color];
    const entry = HOME_ENTRY[player.color];

    let relPos = (token.pathPos - start + TOTAL_PATH_CELLS) % TOTAL_PATH_CELLS;
    let entryRel = (entry - start + TOTAL_PATH_CELLS) % TOTAL_PATH_CELLS;

    const newRel = relPos + steps;

    if (newRel < entryRel) {
      // Still on main path
      token.pathPos = (start + newRel) % TOTAL_PATH_CELLS;
      this.audio?.play('token-move');
      return true;
    } else if (newRel === entryRel) {
      // Lands exactly on entry cell
      token.pathPos = entry;
      this.audio?.play('token-move');
      return true;
    } else {
      // Entering home stretch
      const stretchSteps = newRel - entryRel;
      if (stretchSteps <= HOME_STRETCH) {
        token.state = TOKEN_STATE.STRETCH;
        token.pathPos = -1;
        token.stretchPos = stretchSteps - 1;
        this.audio?.play('token-move');
        return true;
      }
      // Overshoot — invalid
      return false;
    }
  }

  aiRollDice() {
    const result = this.rollDice();
    return result;
  }

  // ============================================================
  // ONLINE REMOTE ACTIONS
  // ============================================================

  /**
   * Apply an opponent's dice roll received from Firebase
   */
  applyRemoteDice(value, playerColor) {
    const player = this.getPlayerByColor(playerColor);
    if (!player) return;
    this.diceValue = value;
    this.diceRolled = true;
    this.gameState = 'moving';

    // Show dice face + animation
    const faces = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
    const faceEl = document.getElementById('dice-face');
    if (faceEl) faceEl.textContent = faces[value] || value;
    const diceEl = document.getElementById('dice-3d');
    if (diceEl) {
      diceEl.classList.add('rolling');
      setTimeout(() => diceEl.classList.remove('rolling'), 600);
    }
    this.audio?.play('dice');
    this.updateDiceButton();
  }

  /**
   * Apply an opponent's token move received from Firebase
   */
  applyRemoteMove(tokenId, playerColor, diceValue) {
    const [color, idx] = tokenId.split('_');
    const player = this.getPlayerByColor(color);
    if (!player) return;
    const token = player.tokens[parseInt(idx)];
    if (!token) return;

    if (diceValue) this.diceValue = diceValue;
    this.gameState = 'moving';

    // Apply the move while suppressing onStateChange to avoid re-syncing
    const savedCb = this.onStateChange;
    this.onStateChange = null;
    this.moveToken(token);
    this.onStateChange = savedCb;
  }

  /**
   * Apply an authoritative turn change from Firebase (multiplayer).
   * Forces the local game to the specified currentPlayerIndex.
   */
  applyRemoteTurn(newIndex) {
    if (typeof newIndex !== 'number') return;
    if (newIndex === this.currentPlayerIndex && this.gameState === 'rolling' && !this.diceRolled) return;

    this.currentPlayerIndex = newIndex;
    this.diceRolled = false;
    this.gameState = 'rolling';
    this.diceValue = 0;
    this.clearHighlights();
    this.stopTurnTimer();

    const current = this.getCurrentPlayer();
    if (!current) return;

    this.startTurnTimer();
    this.updateTurnLabel(current);
    this.updateDiceButton();
  }

  checkCaptures(movedToken, movingPlayer) {
    if (SAFE_CELLS.has(movedToken.pathPos)) return; // safe cell

    for (const opponent of this.players) {
      if (opponent.color === movingPlayer.color) continue;
      for (const token of opponent.tokens) {
        if (token.isActive() && token.pathPos === movedToken.pathPos) {
          // Capture!
          token.reset();
          this.audio?.play('capture');
          this.showToast(`${movingPlayer.name} captured ${opponent.name}'s token!`);

          // Animate token back to home
          this.animateTokenHome(token, opponent.color);

          // Reward extra roll on capture
          this.diceRolled = false;
          this.gameState = 'rolling';
          this.showToast('Capture! Roll again!');
          if (movingPlayer.isAI) {
            setTimeout(() => this.aiRollDice(), 1000);
          }
        }
      }
    }
  }

  // ============================================================
  // TURN MANAGEMENT
  // ============================================================

  nextTurn() {
    this.diceRolled = false;
    this.gameState = 'rolling';
    this.diceValue = 0;
    this.clearHighlights();
    this.stopTurnTimer();

    do {
      this.currentPlayerIndex = (this.currentPlayerIndex + 1) % this.players.length;
    } while (!this.getCurrentPlayer().isConnected);

    const current = this.getCurrentPlayer();
    this.startTurnTimer();
    this.updateTurnLabel(current);
    this.updateDiceButton();

    if (current.isAI) {
      setTimeout(() => this.aiRollDice(), 800);
    }

    if (this.onStateChange) {
      this.onStateChange({ type: 'nextTurn', playerColor: current.color });
    }
  }

  getCurrentPlayer() {
    return this.players[this.currentPlayerIndex];
  }

  getPlayerByColor(color) {
    return this.players.find(p => p.color === color);
  }

  startTurnTimer() {
    this.turnTimeLeft = this.TURN_DURATION;
    this.updateTimerDisplay();
    this.turnTimer = setInterval(() => {
      this.turnTimeLeft--;
      this.updateTimerDisplay();
      if (this.turnTimeLeft <= 0) {
        this.stopTurnTimer();
        // Auto-skip turn on timeout
        this.nextTurn();
      }
    }, 1000);
  }

  stopTurnTimer() {
    if (this.turnTimer) {
      clearInterval(this.turnTimer);
      this.turnTimer = null;
    }
  }

  updateTimerDisplay() {
    const el = document.getElementById('timer-value');
    const progress = document.getElementById('timer-progress');
    if (el) el.textContent = this.turnTimeLeft;
    if (progress) {
      const pct = this.turnTimeLeft / this.TURN_DURATION;
      const circumference = 2 * Math.PI * 15.9;
      progress.style.strokeDasharray = circumference;
      progress.style.strokeDashoffset = circumference * (1 - pct);
      progress.style.stroke = pct > 0.33 ? '#2ecc71' : '#e74c3c';
    }
  }

  updateTurnLabel(player) {
    const el = document.getElementById('turn-label');
    if (el) {
      let isMe;
      if (this.gameMode === 'online') {
        isMe = player.color === this.myColor;
      } else {
        isMe = !player.isAI && player.color === this.players.find(p => !p.isAI)?.color;
      }
      el.textContent = isMe ? 'Your Turn' : `${player.name}'s Turn`;
      el.style.color = COLOR_HEX[player.color];
    }
    // Dice color
    const diceEl = document.getElementById('dice-3d');
    if (diceEl) {
      diceEl.className = diceEl.className.replace(/dice-player-\w+/g, '').trim();
      diceEl.classList.add(`dice-player-${player.color}`);
    }
    // Roll button color
    const btn = document.getElementById('btn-roll-dice');
    if (btn) {
      btn.className = btn.className.replace(/player-\w+/g, '').trim();
      btn.classList.add(`player-${player.color}`);
    }
    // HUD top accent bar
    const hud = document.querySelector('.game-hud-top');
    if (hud) {
      hud.className = hud.className.replace(/hud-\w+/g, '').trim();
      hud.classList.add(`hud-${player.color}`);
    }
  }

  updateDiceButton() {
    const btn = document.getElementById('btn-roll-dice');
    if (!btn) return;
    const current = this.getCurrentPlayer();
    let canRoll;
    if (this.gameMode === 'online') {
      canRoll = current.color === this.myColor && this.gameState === 'rolling' && !this.diceRolled;
    } else {
      canRoll = !current.isAI && this.gameState === 'rolling' && !this.diceRolled;
    }
    btn.disabled = !canRoll;
  }

  // ============================================================
  // HIGHLIGHTS
  // ============================================================

  highlightMovableTokens(tokens) {
    // Remove existing highlights
    this.clearHighlights();
    // Add highlight class to token DOM elements
    tokens.forEach(token => {
      const el = document.getElementById(`token-${token.id}`);
      if (el) el.classList.add('token-highlight');
    });
  }

  clearHighlights() {
    document.querySelectorAll('.token-highlight').forEach(el => {
      el.classList.remove('token-highlight');
    });
  }

  // ============================================================
  // ANIMATION
  // ============================================================

  animateToken(token) {
    let targetPos;
    if (token.isDone()) {
      // Center of home (7,7)
      targetPos = this.gridToCanvas(7, 7);
    } else if (token.isStretch()) {
      const coords = this.getStretchCoords(token.color, token.stretchPos);
      targetPos = this.gridToCanvas(coords.row, coords.col);
    } else if (token.isActive()) {
      const coords = this.getPathCoords(token.pathPos);
      targetPos = this.gridToCanvas(coords.row, coords.col);
    } else {
      return; // home - already placed
    }

    token.targetX = targetPos.x;
    token.targetY = targetPos.y;
    token.animating = true;

    // Update DOM element position
    const el = document.getElementById(`token-${token.id}`);
    if (el) {
      el.style.transition = 'left 0.3s ease, top 0.3s ease';
      el.style.left = `${targetPos.x}px`;
      el.style.top = `${targetPos.y}px`;
    }
  }

  animateTokenHome(token, color) {
    // Animate back to home base position
    // Home positions are set at game start
    const el = document.getElementById(`token-${token.id}`);
    if (el) {
      el.classList.add('token-captured');
      setTimeout(() => {
        el.classList.remove('token-captured');
        el.style.left = `${token.x}px`;
        el.style.top = `${token.y}px`;
      }, 500);
    }
  }

  // ============================================================
  // RENDERING
  // ============================================================

  startRenderLoop() {
    if (this.animationFrameId) cancelAnimationFrame(this.animationFrameId);
    const loop = () => {
      this.render();
      this.animationFrameId = requestAnimationFrame(loop);
    };
    this.animationFrameId = requestAnimationFrame(loop);
  }

  stopRenderLoop() {
    if (this.animationFrameId) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
  }

  render() {
    if (!this.ctx || !this.canvas) return;
    const ctx = this.ctx;
    const size = this.canvas.width;
    ctx.clearRect(0, 0, size, size);
    this.drawBoard(ctx, size);
  }

  drawBoard(ctx, size) {
    const cell = size / 15;
    this.cellSize = cell;

    // Background
    ctx.fillStyle = this.theme === 'dark' ? '#1a0533' : '#f5f0ff';
    ctx.fillRect(0, 0, size, size);

    // Draw board grid cells
    this._drawHomeZones(ctx, cell);
    this._drawPathCells(ctx, cell);
    this._drawHomeStretches(ctx, cell);
    this._drawCenterZone(ctx, cell);
    this._drawStarMarkers(ctx, cell);
  }

  _drawHomeZones(ctx, cell) {
    const zones = {
      red:    { row: 0, col: 0,  color: '#e74c3c', slots: [[2,2],[2,3],[3,2],[3,3]] },
      blue:   { row: 0, col: 9,  color: '#3498db', slots: [[2,11],[2,12],[3,11],[3,12]] },
      green:  { row: 9, col: 9,  color: '#2ecc71', slots: [[11,11],[11,12],[12,11],[12,12]] },
      yellow: { row: 9, col: 0,  color: '#f1c40f', slots: [[11,2],[11,3],[12,2],[12,3]] },
    };

    for (const [, zone] of Object.entries(zones)) {
      // Outer zone bg
      ctx.fillStyle = zone.color + '33';
      ctx.fillRect(zone.col * cell, zone.row * cell, 6 * cell, 6 * cell);

      // Inner base rounded rect
      ctx.fillStyle = zone.color + 'aa';
      this._roundRect(ctx, (zone.col + 1) * cell, (zone.row + 1) * cell, 4 * cell, 4 * cell, cell * 0.5);
      ctx.fill();

      // 4 token-slot circles with Google Play ▶ icon inside
      const r = cell * 0.42;
      for (const [row, col] of zone.slots) {
        const cx = col * cell + cell / 2;
        const cy = row * cell + cell / 2;

        // Slot circle — slightly darker fill
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fillStyle = zone.color + 'dd';
        ctx.fill();
        ctx.strokeStyle = '#ffffff44';
        ctx.lineWidth = cell * 0.04;
        ctx.stroke();

      }
    }
  }

  _drawPathCells(ctx, cell) {
    const path = this._buildPath();
    path.forEach((pos, i) => {
      const x = pos.col * cell;
      const y = pos.row * cell;

      // Cell background
      ctx.fillStyle = this.theme === 'dark' ? '#2d1b4e' : '#ffffff';
      ctx.fillRect(x, y, cell, cell);
      ctx.strokeStyle = this.theme === 'dark' ? '#3d2b5e' : '#ddd';
      ctx.lineWidth = 0.5;
      ctx.strokeRect(x, y, cell, cell);

      // Safe cells get star color
      if (SAFE_CELLS.has(i)) {
        ctx.fillStyle = '#f1c40f33';
        ctx.fillRect(x, y, cell, cell);
      }

      // Start cells get color tint
      const startColor = Object.entries(START_CELL).find(([, v]) => v === i);
      if (startColor) {
        ctx.fillStyle = COLOR_HEX[startColor[0]] + '44';
        ctx.fillRect(x, y, cell, cell);
      }
    });
  }

  _drawHomeStretches(ctx, cell) {
    const stretchColors = {
      red:    '#e74c3c',
      blue:   '#3498db',
      green:  '#2ecc71',
      yellow: '#f1c40f',
    };

    for (const color of COLORS) {
      const stretch = [];
      for (let i = 0; i < HOME_STRETCH; i++) {
        stretch.push(this.getStretchCoords(color, i));
      }
      stretch.forEach((pos, i) => {
        const x = pos.col * cell;
        const y = pos.row * cell;
        const alpha = 0.3 + (i / HOME_STRETCH) * 0.7;
        ctx.fillStyle = stretchColors[color] + Math.floor(alpha * 255).toString(16).padStart(2, '0');
        ctx.fillRect(x, y, cell, cell);
        ctx.strokeStyle = '#ffffff22';
        ctx.lineWidth = 0.5;
        ctx.strokeRect(x, y, cell, cell);
      });
    }
  }

  _drawCenterZone(ctx, cell) {
    const cx = 6 * cell;
    const cy = 6 * cell;
    const size = 3 * cell;

    // Draw four triangles converging to center
    const colors = { red: '#e74c3c', blue: '#3498db', green: '#2ecc71', yellow: '#f1c40f' };
    const triangles = [
      { color: colors.red,    points: [[cx,cy+size],[cx+size/2,cy+size/2],[cx+size,cy+size]] }, // bottom
      { color: colors.blue,   points: [[cx,cy],[cx+size/2,cy+size/2],[cx,cy+size]] },            // left
      { color: colors.green,  points: [[cx,cy],[cx+size,cy],[cx+size/2,cy+size/2]] },            // top
      { color: colors.yellow, points: [[cx+size,cy],[cx+size,cy+size],[cx+size/2,cy+size/2]] }, // right
    ];

    for (const tri of triangles) {
      ctx.beginPath();
      ctx.moveTo(tri.points[0][0], tri.points[0][1]);
      tri.points.slice(1).forEach(([x, y]) => ctx.lineTo(x, y));
      ctx.closePath();
      ctx.fillStyle = tri.color;
      ctx.fill();
    }

    // Center star
    ctx.fillStyle = '#ffffff';
    ctx.font = `${cell * 1.5}px Arial`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('⭐', cx + size / 2, cy + size / 2);
  }

  _drawStarMarkers(ctx, cell) {
    // Draw ★ on safe cells
    SAFE_CELLS.forEach(i => {
      const path = this._buildPath();
      if (!path[i]) return;
      const x = path[i].col * cell + cell / 2;
      const y = path[i].row * cell + cell / 2;
      ctx.fillStyle = '#f1c40f88';
      ctx.font = `${cell * 0.7}px Arial`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('★', x, y);
    });
  }

  _roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  // ============================================================
  // GAME OVER
  // ============================================================

  endGame(winner) {
    this.gameState = 'finished';
    this.stopTurnTimer();
    this.stopRenderLoop();

    const isHuman = !winner.isAI;
    const humanPlayer = this.players.find(p => !p.isAI);

    const winTitle = document.getElementById('win-title');
    if (winTitle) {
      winTitle.textContent = isHuman ? '🎉 You Win!' : `${winner.name} Wins!`;
      winTitle.style.color = COLOR_HEX[winner.color];
    }

    // Show win overlay
    const overlay = document.getElementById('win-overlay');
    if (overlay) {
      overlay.style.display = 'flex';
      this.startConfetti();
    }

    // Award XP and coins
    if (humanPlayer) {
      const xpGain = isHuman ? 100 : 25;
      const coinGain = isHuman ? 50 : 10;
      window.App.modules?.player?.addXP(xpGain);
      window.App.modules?.player?.addCoins(coinGain);

      // Show rewarded ad option
      const adSlot = document.getElementById('win-ad-slot');
      if (adSlot && !isHuman) {
        adSlot.innerHTML = '<button class="btn btn-accent" id="btn-double-reward">📺 Watch Ad → Double Coins</button>';
        document.getElementById('btn-double-reward')?.addEventListener('click', () => {
          window.App.modules?.ads?.showRewardedAd(() => {
            window.App.modules?.player?.addCoins(coinGain);
            window.App.modules?.ui?.showToast(`+${coinGain} bonus coins!`);
          });
        });
      }
    }

    if (this.onGameOver) this.onGameOver(winner);
    window.App.modules?.achievements?.checkGameEnd(this, winner);
  }

  startConfetti() {
    const canvas = document.getElementById('confetti-canvas');
    if (!canvas) return;
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const ctx = canvas.getContext('2d');
    const particles = [];
    const colors = ['#e74c3c','#3498db','#2ecc71','#f1c40f','#9b59b6','#e67e22'];

    for (let i = 0; i < 150; i++) {
      particles.push({
        x: Math.random() * canvas.width,
        y: -10,
        vx: (Math.random() - 0.5) * 4,
        vy: 2 + Math.random() * 4,
        color: colors[Math.floor(Math.random() * colors.length)],
        size: 6 + Math.random() * 8,
        rotation: Math.random() * 360,
        rotSpeed: (Math.random() - 0.5) * 10,
      });
    }

    const animate = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      let alive = false;
      particles.forEach(p => {
        if (p.y < canvas.height) alive = true;
        p.x += p.vx;
        p.y += p.vy;
        p.rotation += p.rotSpeed;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate((p.rotation * Math.PI) / 180);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6);
        ctx.restore();
      });
      if (alive) requestAnimationFrame(animate);
    };
    requestAnimationFrame(animate);
  }

  showToast(msg) {
    window.App.modules?.ui?.showToast(msg);
  }

  destroyGame() {
    this.stopTurnTimer();
    this.stopRenderLoop();
    this.gameState = 'idle';
    this.players = [];
  }
}
