import { ThreeBoard } from './three-board.js';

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
export const HOME_STRETCH = 4; // one finishing position for each token
export const TOKENS_PER_PLAYER = 4;

/**
 * Starting cell index (on main path) for each color.
 * The board path is 0-51 going clockwise.
 */
export const START_CELL = {
  red:    0,
  blue:   39,
  green:  26,
  yellow: 13,
};

/**
 * Safe cells on the main path (star cells + start cells)
 */
export const SAFE_CELLS = new Set([0, 8, 13, 21, 26, 34, 39, 47]);
export const STAR_SURPRISE_CELLS = new Set([8, 21, 34, 47]);

/**
 * Entry cell to home stretch for each color
 */
export const HOME_ENTRY = {
  red:    51,
  blue:   38,
  green:  25,
  yellow: 12,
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

  isHomeStretchOccupied(stretchPos, exceptToken = null) {
    return this.tokens.some(t =>
      t !== exceptToken &&
      (t.isStretch() || t.isDone()) &&
      t.stretchPos === stretchPos
    );
  }

  getMovableTokens(dice) {
    const movable = [];
    for (const token of this.tokens) {
      if (token.isDone()) continue;
      if (token.isHome() && dice === 6) {
        movable.push(token);
      } else if (token.isActive()) {
        // Check if move would overshoot home stretch
        const remaining = this.getRemainingPath(token, dice);
        if (remaining !== null) movable.push(token);
      } else if (token.isStretch()) {
        const newPos = token.stretchPos + dice;
        if (newPos < HOME_STRETCH && !this.isHomeStretchOccupied(newPos, token)) {
          movable.push(token);
        } else if (newPos === HOME_STRETCH) {
          const finishPos = HOME_STRETCH - 1;
          if (!this.isHomeStretchOccupied(finishPos, token)) movable.push(token);
        }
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
      const stretchSteps = newRel - entryRel;
      if (stretchSteps <= HOME_STRETCH) {
        const targetStretchPos = stretchSteps - 1;
        if (this.isHomeStretchOccupied(targetStretchPos, token)) return null;
        return newRel; // valid: enters the colored home stretch
      }
      return null; // overshoot - invalid
    }
  }

  allDone() {
    return this.tokens.every(t => t.isDone() || t.isStretch());
  }

  getFinishSlot(token) {
    if (!token) return null;
    if (token.isDone()) return token.stretchPos;
    const finishPos = HOME_STRETCH - 1;
    return this.isHomeStretchOccupied(finishPos, token) ? null : finishPos;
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
    this.threeBoard = null;
  }

  /**
   * Initialize a new game
   * @param {Object} config - { mode, playerColors, aiDifficulty, playerCount }
   */
  initGame(config) {
    this.threeBoard?.dispose();
    this.threeBoard = null;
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
        this.placeTokensOnBoard();
        // render loop will pick up the new size automatically
      });
      const container = document.getElementById('board-container');
      if (container) {
        this._resizeObserver.observe(container);
        try {
          this.threeBoard = new ThreeBoard(container, this);
          this.threeBoard.init();
          container.classList.add('three-board-active');
        } catch (err) {
          console.warn('[GameEngine] 3D renderer unavailable, using 2D fallback', err);
          container.classList.remove('three-board-active');
        }
      }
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
    this.threeBoard?.syncTokens();
  }

  gridToCanvas(row, col) {
    // Offset: canvas may be centered inside board-container while
    // tokens-layer is position:absolute with inset:10px from container.
    let offsetX = 0, offsetY = 0;
    let cellWidth = (this.canvas ? this.canvas.width : 600) / 15;
    let cellHeight = cellWidth;
    const layer = document.getElementById('tokens-layer');
    if (this.canvas && layer) {
      const cr = this.canvas.getBoundingClientRect();
      const lr = layer.getBoundingClientRect();
      const styles = getComputedStyle(this.canvas);
      offsetX = cr.left - lr.left + (parseFloat(styles.borderLeftWidth) || 0);
      offsetY = cr.top - lr.top + (parseFloat(styles.borderTopWidth) || 0);
      cellWidth = this.canvas.clientWidth / 15;
      cellHeight = this.canvas.clientHeight / 15;
    }
    return {
      x: offsetX + (col + 0.5) * cellWidth,
      y: offsetY + (row + 0.5) * cellHeight,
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
      // Red starts on the outer middle cell and moves down toward yellow.
      {row:7,col:0},{row:8,col:0},{row:8,col:1},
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
    // Last path cell leads straight down into the red start.
    path[51] = {row:6,col:0};

    this._cachedPath = path;
    return path;
  }

  getStretchCoords(color, stretchPos) {
    // Four finishing cells per color, leading into the center.
    const stretches = {
      red:    [{row:7,col:2},{row:7,col:3},{row:7,col:4},{row:7,col:5}],
      blue:   [{row:2,col:7},{row:3,col:7},{row:4,col:7},{row:5,col:7}],
      green:  [{row:7,col:12},{row:7,col:11},{row:7,col:10},{row:7,col:9}],
      yellow: [{row:12,col:7},{row:11,col:7},{row:10,col:7},{row:9,col:7}],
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
    const currentPlayer = this.getCurrentPlayer();
    this._setDiceFace(value, true);
    this.threeBoard?.animateDice(value);
    const diceEl = document.getElementById('dice-3d');
    if (diceEl) {
      diceEl.classList.add('rolling');
      setTimeout(() => diceEl.classList.remove('rolling'), 900);
    }

    // Check if current player has any valid moves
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
        this.gameState = 'rolling';
        this.updateDiceButton();
        if (currentPlayer.isAI) {
          setTimeout(() => this.aiRollDice(), 650);
        }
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
    const movementPath = this._getMovementPath(token, player, dice);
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
        if (player.isHomeStretchOccupied(newPos, token)) return false;
        token.stretchPos = newPos;
        this.audio?.play('token-move');
        moved = true;
      } else if (newPos === HOME_STRETCH) {
        // Token reaches home!
        const finishPos = player.getFinishSlot(token);
        if (finishPos === null) return false;
        token.state = TOKEN_STATE.DONE;
        token.stretchPos = finishPos;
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
    this.animateToken(token, movementPath);

    // If all four tokens are now inside the home area, the player wins.
    if (player.allDone()) {
      this.endGame(player);
      return true;
    }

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

    if (token.isActive() && STAR_SURPRISE_CELLS.has(token.pathPos)) {
      this.gameState = 'surprise';
      this.updateDiceButton();
      const animationDelay = Math.max(250, movementPath.length * 210);
      setTimeout(() => {
        this._offerStarSurprise(token, player).then(() => {
          this._finishTurnAfterMove(player, dice, movementPath);
        });
      }, animationDelay);
      return true;
    }

    this._finishTurnAfterMove(player, dice, movementPath);
    return true;
  }

  _finishTurnAfterMove(player, dice, movementPath) {
    // Six = roll again, otherwise next turn
    if (dice === 6 && !player.allDone()) {
      player.consecutiveSixes++;
      if (player.consecutiveSixes < 3) {
        this.diceRolled = false;
        this.gameState = 'rolling';
        this.showToast('Six! Roll again!');
        this.audio?.play('six');
        if (player.isAI) {
          setTimeout(() => this.aiRollDice(), Math.max(1000, movementPath.length * 230));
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
  }

  _offerStarSurprise(token, player) {
    if (player.isAI) {
      return new Promise(resolve => {
        setTimeout(async () => {
          if (Math.random() < 0.7) await this._applyStarSurprise(token, player);
          resolve();
        }, 500);
      });
    }

    return new Promise(resolve => {
      const overlay = document.getElementById('surprise-overlay');
      const title = document.getElementById('surprise-title');
      const message = document.getElementById('surprise-message');
      const actions = document.getElementById('surprise-actions');
      const yes = document.getElementById('btn-surprise-yes');
      const no = document.getElementById('btn-surprise-no');
      if (!overlay || !yes || !no || !message || !actions) {
        resolve();
        return;
      }

      title.textContent = 'Star Surprise';
      message.textContent = 'Do you want to draw a surprise?';
      actions.style.display = 'grid';
      overlay.style.display = 'flex';

      const close = () => {
        overlay.style.display = 'none';
        yes.onclick = null;
        no.onclick = null;
        resolve();
      };
      no.onclick = close;
      yes.onclick = async () => {
        actions.style.display = 'none';
        message.textContent = await this._applyStarSurprise(token, player);
        setTimeout(close, 1800);
      };
    });
  }

  async _applyStarSurprise(token, player) {
    const surprises = [
      'forward',
      'back',
      'restart',
      'inside',
      'forward10',
      'chooseBack10',
      'chooseForward10',
      'newToken',
    ];
    const surprise = surprises[Math.floor(Math.random() * surprises.length)];

    if (surprise === 'forward') {
      const path = this._getMovementPath(token, player, 3);
      this._moveActiveToken(token, player, 3);
      this.animateToken(token, path);
      return 'Lucky! Move 3 steps forward.';
    }

    if (surprise === 'forward10') {
      const moved = this._moveTokenForwardFromSurprise(token, player, 10);
      return moved ? 'Super lucky! Move 10 steps forward.' : 'No space ahead — surprise skipped.';
    }

    if (surprise === 'chooseBack10') {
      const targetPlayer = await this._chooseSurprisePlayer(player, {
        title: 'Choose player',
        message: 'Choose which player goes 10 fields back.',
        includeSelf: false,
        needsActiveToken: true,
      });
      if (!targetPlayer) return 'No player can be moved back.';
      const targetToken = this._pickBestActiveToken(targetPlayer, 'advanced');
      if (!targetToken) return `${targetPlayer.name} has no active token.`;
      this._moveTokenBackFromSurprise(targetToken, targetPlayer, 10);
      return `${targetPlayer.name} goes 10 fields back.`;
    }

    if (surprise === 'chooseForward10') {
      const targetPlayer = await this._chooseSurprisePlayer(player, {
        title: 'Choose player',
        message: 'Choose which player goes 10 fields forward.',
        includeSelf: true,
        needsActiveToken: true,
      });
      if (!targetPlayer) return 'No player can be moved forward.';
      const targetToken = this._pickBestActiveToken(targetPlayer, 'advanced');
      if (!targetToken) return `${targetPlayer.name} has no active token.`;
      const moved = this._moveTokenForwardFromSurprise(targetToken, targetPlayer, 10);
      return moved ? `${targetPlayer.name} goes 10 fields forward.` : `${targetPlayer.name} cannot move 10 fields forward.`;
    }

    if (surprise === 'newToken') {
      const homeToken = player.tokens.find(t => t.isHome());
      if (!homeToken) return 'All your tokens are already in play.';
      homeToken.state = TOKEN_STATE.ACTIVE;
      homeToken.pathPos = START_CELL[player.color];
      this.animateToken(homeToken, [this.getPathCoords(homeToken.pathPos)]);
      this.checkCaptures(homeToken, player);
      return 'Excellent! You can place a new token on the board.';
    }

    if (surprise === 'back') {
      const path = [];
      for (let step = 1; step <= 2; step++) {
        path.push(this.getPathCoords((token.pathPos - step + TOTAL_PATH_CELLS) % TOTAL_PATH_CELLS));
      }
      token.pathPos = (token.pathPos - 2 + TOTAL_PATH_CELLS) % TOTAL_PATH_CELLS;
      this.animateToken(token, path);
      return 'Oops! Go 2 steps back.';
    }

    if (surprise === 'restart') {
      token.reset();
      this.animateTokenHome(token, player.color);
      return 'Back to the starting base!';
    }

    const freeStretchPos = Array.from({ length: HOME_STRETCH }, (_, i) => i)
      .find(pos => !player.isHomeStretchOccupied(pos, token));
    if (freeStretchPos === undefined) return 'No free home field — surprise skipped.';
    token.state = TOKEN_STATE.STRETCH;
    token.pathPos = -1;
    token.stretchPos = freeStretchPos;
    this.animateToken(token, [this.getStretchCoords(player.color, freeStretchPos)]);
    return 'Jackpot! Your token goes inside.';
  }

  _moveTokenForwardFromSurprise(token, player, steps) {
    if (!token?.isActive()) return false;
    const path = this._getMovementPath(token, player, steps);
    const moved = this._moveActiveToken(token, player, steps);
    if (!moved) return false;
    this.animateToken(token, path);
    if (token.isActive()) this.checkCaptures(token, player);
    return true;
  }

  _moveTokenBackFromSurprise(token, player, steps) {
    if (!token?.isActive()) return false;
    const start = START_CELL[player.color];
    const relative = (token.pathPos - start + TOTAL_PATH_CELLS) % TOTAL_PATH_CELLS;
    const actualSteps = Math.min(steps, relative);
    if (actualSteps <= 0) return false;

    const path = [];
    for (let step = 1; step <= actualSteps; step++) {
      path.push(this.getPathCoords((token.pathPos - step + TOTAL_PATH_CELLS) % TOTAL_PATH_CELLS));
    }
    token.pathPos = (token.pathPos - actualSteps + TOTAL_PATH_CELLS) % TOTAL_PATH_CELLS;
    this.animateToken(token, path);
    return true;
  }

  _pickBestActiveToken(player, mode = 'advanced') {
    const active = player.tokens.filter(t => t.isActive());
    if (!active.length) return null;
    const start = START_CELL[player.color];
    const score = t => (t.pathPos - start + TOTAL_PATH_CELLS) % TOTAL_PATH_CELLS;
    return active.sort((a, b) => mode === 'advanced' ? score(b) - score(a) : score(a) - score(b))[0];
  }

  _chooseSurprisePlayer(currentPlayer, { title, message, includeSelf = true, needsActiveToken = true } = {}) {
    const candidates = this.players.filter(p => {
      if (!includeSelf && p.color === currentPlayer.color) return false;
      if (needsActiveToken && !p.tokens.some(t => t.isActive())) return false;
      return true;
    });

    if (!candidates.length) return Promise.resolve(null);
    if (currentPlayer.isAI) {
      return Promise.resolve(candidates[Math.floor(Math.random() * candidates.length)]);
    }

    return new Promise(resolve => {
      const overlay = document.getElementById('surprise-overlay');
      const titleEl = document.getElementById('surprise-title');
      const messageEl = document.getElementById('surprise-message');
      const actions = document.getElementById('surprise-actions');
      if (!overlay || !titleEl || !messageEl || !actions) {
        resolve(candidates[0]);
        return;
      }

      titleEl.textContent = title || 'Choose player';
      messageEl.textContent = message || 'Choose a player.';
      actions.style.display = 'grid';
      actions.innerHTML = candidates.map(p =>
        `<button class="btn btn-primary" data-surprise-player="${p.color}">${p.name || p.color}</button>`
      ).join('') + '<button class="btn btn-secondary" data-surprise-cancel="1">Cancel</button>';
      overlay.style.display = 'flex';

      const finish = selected => {
        actions.innerHTML = '<button class="btn btn-primary" id="btn-surprise-yes">Yes</button><button class="btn btn-secondary" id="btn-surprise-no">No</button>';
        actions.style.display = 'none';
        resolve(selected);
      };

      actions.querySelectorAll('[data-surprise-player]').forEach(btn => {
        btn.addEventListener('click', () => finish(this.getPlayerByColor(btn.dataset.surprisePlayer)));
      });
      actions.querySelector('[data-surprise-cancel]')?.addEventListener('click', () => finish(null));
    });
  }

  _getMovementPath(token, player, steps) {
    if (token.isHome()) return [this.getPathCoords(START_CELL[player.color])];

    const positions = [];
    if (token.isStretch()) {
      const finishPos = player.getFinishSlot(token);
      for (let step = 1; step <= steps; step++) {
        const next = token.stretchPos + step;
        positions.push(next >= HOME_STRETCH
          ? this.getStretchCoords(player.color, finishPos ?? token.stretchPos)
          : this.getStretchCoords(player.color, next));
      }
      return positions;
    }

    const start = START_CELL[player.color];
    const entry = HOME_ENTRY[player.color];
    const relative = (token.pathPos - start + TOTAL_PATH_CELLS) % TOTAL_PATH_CELLS;
    const entryRelative = (entry - start + TOTAL_PATH_CELLS) % TOTAL_PATH_CELLS;
    for (let step = 1; step <= steps; step++) {
      const next = relative + step;
      positions.push(next <= entryRelative
        ? this.getPathCoords((start + next) % TOTAL_PATH_CELLS)
        : this.getStretchCoords(player.color, next - entryRelative - 1));
    }
    return positions;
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
        const targetStretchPos = stretchSteps - 1;
        if (player.isHomeStretchOccupied(targetStretchPos, token)) return false;
        token.state = TOKEN_STATE.STRETCH;
        token.pathPos = -1;
        token.stretchPos = targetStretchPos;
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

  _setDiceFace(value, usePips) {
    const faceEl = document.getElementById('dice-face');
    if (!faceEl) return;
    faceEl.classList.toggle('dice-face-pips', usePips);

    if (!usePips) {
      faceEl.textContent = String(value);
      return;
    }

    const positions = {
      1: [5], 2: [1, 9], 3: [1, 5, 9],
      4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9],
      6: [1, 3, 4, 6, 7, 9],
    };
    const visible = new Set(positions[value] || []);
    faceEl.innerHTML = Array.from({ length: 9 }, (_, index) =>
      `<span class="dice-pip${visible.has(index + 1) ? ' visible' : ''}"></span>`
    ).join('');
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
    this._setDiceFace(value, true);
    const diceEl = document.getElementById('dice-3d');
    if (diceEl) {
      diceEl.classList.add('rolling');
      setTimeout(() => diceEl.classList.remove('rolling'), 900);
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
    for (const opponent of this.players) {
      if (opponent.color === movingPlayer.color) continue;
      for (const token of opponent.tokens) {
        if (token.isActive() && token.pathPos === movedToken.pathPos) {
          // Capture!
          token.reset();
          this.audio?.play('capture');
          this.showToast(`${movingPlayer.name} captured ${opponent.name}'s token!`);

          if (this.onStateChange) {
            this.onStateChange({
              type: 'capture',
              tokenId: token.id,
              playerColor: opponent.color,
              capturedByColor: movingPlayer.color,
            });
          }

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
      const displayName = player.name || player.color;
      el.innerHTML = `
        <span class="turn-player-name">${displayName}</span>
        <span class="turn-player-status">${isMe ? 'Your turn' : 'is playing'}</span>
      `;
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
    canRoll = canRoll && !this.players.some(player => player.tokens.some(token => token.animating));
    btn.disabled = !canRoll;
  }

  // ============================================================
  // HIGHLIGHTS
  // ============================================================

  highlightMovableTokens(tokens) {
    // Remove existing highlights
    this.clearHighlights();
    this.threeBoard?.setHighlights(tokens);
    // Add highlight class to token DOM elements
    tokens.forEach(token => {
      const el = document.getElementById(`token-${token.id}`);
      if (el) el.classList.add('token-highlight');
    });
  }

  clearHighlights() {
    this.threeBoard?.setHighlights([]);
    document.querySelectorAll('.token-highlight').forEach(el => {
      el.classList.remove('token-highlight');
    });
  }

  // ============================================================
  // ANIMATION
  // ============================================================

  animateToken(token, movementPath = []) {
    this.threeBoard?.animateToken(token, movementPath);
    let targetPos;
    if (token.isDone()) {
      const coords = this.getStretchCoords(token.color, token.stretchPos);
      targetPos = this.gridToCanvas(coords.row, coords.col);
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

    // Chain every square animation. This prevents slower devices from
    // collapsing several timer-based steps into one visible jump.
    const el = document.getElementById(`token-${token.id}`);
    if (el) {
      const squares = movementPath.length ? movementPath : [null];
      el.style.transition = 'none';

      const moveToNextSquare = (index) => {
        if (index >= squares.length) {
          token.animating = false;
          this.updateDiceButton();
          return;
        }

        const coords = squares[index];
        const point = coords ? this.gridToCanvas(coords.row, coords.col) : targetPos;
        const fromLeft = parseFloat(el.style.left) || point.x;
        const fromTop = parseFloat(el.style.top) || point.y;
        const animation = el.animate([
          { left: `${fromLeft}px`, top: `${fromTop}px`, transform: 'translate(-50%, -50%) scale(1)' },
          { left: `${(fromLeft + point.x) / 2}px`, top: `${(fromTop + point.y) / 2}px`, transform: 'translate(-50%, -62%) scale(1.08)' },
          { left: `${point.x}px`, top: `${point.y}px`, transform: 'translate(-50%, -50%) scale(1)' },
        ], {
          duration: 210,
          easing: 'ease-in-out',
        });

        animation.finished.then(() => {
          el.style.left = `${point.x}px`;
          el.style.top = `${point.y}px`;
          moveToNextSquare(index + 1);
        }).catch(() => {
          el.style.left = `${point.x}px`;
          el.style.top = `${point.y}px`;
        });
      };

      moveToNextSquare(0);
    }
  }

  animateTokenHome(token, color) {
    this.threeBoard?.animateToken(token);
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

    const boardGradient = ctx.createRadialGradient(size * 0.42, size * 0.28, 0, size * 0.5, size * 0.5, size * 0.78);
    boardGradient.addColorStop(0, '#fffdf8');
    boardGradient.addColorStop(0.58, '#eee7dc');
    boardGradient.addColorStop(1, '#c9bba7');
    ctx.fillStyle = boardGradient;
    ctx.fillRect(0, 0, size, size);

    // Recessed play surface and warm inner trim create the raised-board look.
    ctx.save();
    ctx.strokeStyle = 'rgba(245,173,74,0.9)';
    ctx.lineWidth = Math.max(2, cell * 0.13);
    ctx.strokeRect(cell * 0.1, cell * 0.1, size - cell * 0.2, size - cell * 0.2);
    ctx.strokeStyle = 'rgba(0,0,0,0.48)';
    ctx.lineWidth = Math.max(2, cell * 0.1);
    ctx.strokeRect(cell * 0.24, cell * 0.24, size - cell * 0.48, size - cell * 0.48);
    ctx.restore();

    // Draw board grid cells
    this._drawHomeZones(ctx, cell);
    this._drawPathCells(ctx, cell);
    this._drawHomeStretches(ctx, cell);
    this._drawCenterZone(ctx, cell);
    this._drawStarMarkers(ctx, cell);
    this._drawStartMarkers(ctx, cell);

    const sheen = ctx.createLinearGradient(0, 0, size, size);
    sheen.addColorStop(0, 'rgba(255,255,255,0.12)');
    sheen.addColorStop(0.28, 'rgba(255,255,255,0)');
    sheen.addColorStop(1, 'rgba(0,0,0,0.14)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, size, size);
  }

  applyRemoteCapture(tokenId) {
    const [color, idx] = tokenId.split('_');
    const player = this.getPlayerByColor(color);
    const token = player?.tokens[parseInt(idx)];
    if (!token) return;
    token.reset();
    this.animateTokenHome(token, color);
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
      const zoneGradient = ctx.createLinearGradient(zone.col * cell, zone.row * cell, (zone.col + 6) * cell, (zone.row + 6) * cell);
      zoneGradient.addColorStop(0, zone.color + 'f2');
      zoneGradient.addColorStop(0.55, zone.color + 'c8');
      zoneGradient.addColorStop(1, zone.color + '8f');
      ctx.fillStyle = zoneGradient;
      ctx.fillRect(zone.col * cell, zone.row * cell, 6 * cell, 6 * cell);

      // Inner base rounded rect
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.55)';
      ctx.shadowBlur = cell * 0.35;
      ctx.shadowOffsetY = cell * 0.18;
      const baseGradient = ctx.createLinearGradient((zone.col + 1) * cell, (zone.row + 1) * cell, (zone.col + 5) * cell, (zone.row + 5) * cell);
      baseGradient.addColorStop(0, '#fffdf8');
      baseGradient.addColorStop(1, '#ddd4c8');
      ctx.fillStyle = baseGradient;
      this._roundRect(ctx, (zone.col + 1) * cell, (zone.row + 1) * cell, 4 * cell, 4 * cell, cell * 0.5);
      ctx.fill();
      ctx.strokeStyle = zone.color;
      ctx.lineWidth = cell * 0.12;
      ctx.stroke();
      ctx.restore();

      // Four recessed pawn docks.
      const r = cell * 0.42;
      for (const [row, col] of zone.slots) {
        const cx = col * cell + cell / 2;
        const cy = row * cell + cell / 2;

        // Slot circle — slightly darker fill
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        const slotGradient = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.4, r * 0.1, cx, cy, r);
        slotGradient.addColorStop(0, 'rgba(255,255,255,0.72)');
        slotGradient.addColorStop(0.3, zone.color + 'e8');
        slotGradient.addColorStop(1, zone.color + 'a0');
        ctx.fillStyle = slotGradient;
        ctx.fill();
        ctx.strokeStyle = '#ffffff77';
        ctx.lineWidth = cell * 0.055;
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
      const cellGradient = ctx.createLinearGradient(x, y, x + cell, y + cell);
      cellGradient.addColorStop(0, '#fffefa');
      cellGradient.addColorStop(0.55, '#f1ece4');
      cellGradient.addColorStop(1, '#d7cec2');
      ctx.fillStyle = cellGradient;
      ctx.fillRect(x, y, cell, cell);
      ctx.strokeStyle = '#806e60';
      ctx.lineWidth = Math.max(1, cell * 0.025);
      ctx.strokeRect(x, y, cell, cell);
      ctx.fillStyle = 'rgba(255,255,255,0.72)';
      ctx.fillRect(x + 1, y + 1, cell - 2, Math.max(1, cell * 0.1));
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.fillRect(x + 1, y + cell * 0.88, cell - 2, Math.max(1, cell * 0.1));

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

    // Neutral white platform under the dice keeps the center clean.
    const platform = ctx.createLinearGradient(cx, cy, cx + size, cy + size);
    platform.addColorStop(0, '#ffffff');
    platform.addColorStop(1, '#eeeaf1');
    ctx.fillStyle = platform;
    ctx.fillRect(cx, cy, size, size);
    ctx.strokeStyle = 'rgba(37,24,45,0.28)';
    ctx.lineWidth = Math.max(1, cell * 0.05);
    ctx.strokeRect(cx, cy, size, size);

    // Clean center cap keeps the four routes visually connected.
    ctx.beginPath();
    ctx.arc(cx + size / 2, cy + size / 2, cell * 0.34, 0, Math.PI * 2);
    ctx.fillStyle = '#f7f3fa';
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = cell * 0.16;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(30,18,38,0.35)';
    ctx.lineWidth = Math.max(1, cell * 0.045);
    ctx.stroke();
  }

  _drawStartArrow(ctx, x, y, cell, color) {
    const angles = { red: Math.PI / 2, blue: Math.PI, green: -Math.PI / 2, yellow: 0 };
    ctx.save();
    ctx.translate(x + cell / 2, y + cell / 2);
    ctx.rotate(angles[color] || 0);
    ctx.beginPath();
    ctx.moveTo(-cell * 0.28, -cell * 0.1);
    ctx.lineTo(cell * 0.06, -cell * 0.1);
    ctx.lineTo(cell * 0.06, -cell * 0.25);
    ctx.lineTo(cell * 0.3, 0);
    ctx.lineTo(cell * 0.06, cell * 0.25);
    ctx.lineTo(cell * 0.06, cell * 0.1);
    ctx.lineTo(-cell * 0.28, cell * 0.1);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = cell * 0.1;
    ctx.fill();
    ctx.restore();
  }

  _drawStartMarkers(ctx, cell) {
    const path = this._buildPath();
    for (const [color, pathIndex] of Object.entries(START_CELL)) {
      const pos = path[pathIndex];
      if (!pos) continue;
      this._drawStartArrow(ctx, pos.col * cell, pos.row * cell, cell, color);
    }
  }

  _drawStarMarkers(ctx, cell) {
    // Draw ★ on safe cells
    SAFE_CELLS.forEach(i => {
      if (Object.values(START_CELL).includes(i)) return;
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
    if (!winner || this.gameState === 'finished') return;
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
    // The result is already visible before an interstitial is allowed to open.
    setTimeout(() => {
      window.App.modules?.ads?.showInterstitialAfterMatch();
    }, 700);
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
    this.threeBoard?.dispose();
    this.threeBoard = null;
    document.getElementById('board-container')?.classList.remove('three-board-active');
  }
}
