/**
 * ai.js - AI System for LudoLegends
 * Implements Easy, Medium, Hard difficulty levels
 * with strategic decision making
 */

import { TOKEN_STATE, SAFE_CELLS, HOME_ENTRY, START_CELL, TOTAL_PATH_CELLS } from './game-engine.js';

export class AISystem {
  constructor() {
    this.thinkDelay = { easy: 400, medium: 700, hard: 1200 };
  }

  /**
   * Choose the best token to move based on difficulty
   * @param {Player} aiPlayer - The AI player
   * @param {Token[]} movableTokens - Tokens that can be moved
   * @param {Player[]} allPlayers - All players in game
   * @param {number} dice - Current dice value
   * @returns {Token} - Chosen token
   */
  chooseMove(aiPlayer, movableTokens, allPlayers, dice) {
    if (movableTokens.length === 1) return movableTokens[0];

    switch (aiPlayer.aiDifficulty) {
      case 'easy':   return this._easyChoice(movableTokens);
      case 'medium': return this._mediumChoice(aiPlayer, movableTokens, allPlayers, dice);
      case 'hard':   return this._hardChoice(aiPlayer, movableTokens, allPlayers, dice);
      default:       return this._mediumChoice(aiPlayer, movableTokens, allPlayers, dice);
    }
  }

  // ============================================================
  // EASY - Random choice with slight preference for advancement
  // ============================================================
  _easyChoice(movableTokens) {
    // 70% chance to pick randomly, 30% to pick most advanced
    if (Math.random() < 0.7) {
      return movableTokens[Math.floor(Math.random() * movableTokens.length)];
    }
    return this._getMostAdvanced(movableTokens);
  }

  // ============================================================
  // MEDIUM - Basic strategy: capture > launch > advance
  // ============================================================
  _mediumChoice(aiPlayer, movableTokens, allPlayers, dice) {
    // Priority 1: Capture opponent token
    const captureToken = this._findCaptureOpportunity(aiPlayer, movableTokens, allPlayers, dice);
    if (captureToken) return captureToken;

    // Priority 2: Launch from home on 6
    if (dice === 6) {
      const homeToken = movableTokens.find(t => t.isHome());
      if (homeToken) return homeToken;
    }

    // Priority 3: Move token into home stretch
    const stretchToken = this._findStretchOpportunity(aiPlayer, movableTokens, dice);
    if (stretchToken) return stretchToken;

    // Priority 4: Advance the most advanced token
    return this._getMostAdvanced(movableTokens);
  }

  // ============================================================
  // HARD - Full strategic analysis
  // ============================================================
  _hardChoice(aiPlayer, movableTokens, allPlayers, dice) {
    const scored = movableTokens.map(token => ({
      token,
      score: this._scoreMove(aiPlayer, token, allPlayers, dice)
    }));

    // Sort by score descending
    scored.sort((a, b) => b.score - a.score);

    // Add slight randomness to avoid predictability
    const topN = Math.min(2, scored.length);
    const pick = Math.floor(Math.random() * topN);
    return scored[pick].token;
  }

  /**
   * Score a potential move for hard AI
   */
  _scoreMove(aiPlayer, token, allPlayers, dice) {
    let score = 0;
    const opponents = allPlayers.filter(p => p.color !== aiPlayer.color);

    // Simulate the move
    const simToken = this._simulateMove(aiPlayer, token, dice);

    // ---- Positive factors ----

    // Moving token home (finishing) = highest priority
    if (simToken.state === TOKEN_STATE.DONE) score += 1000;

    // Capturing an opponent = very high value
    if (simToken.state === TOKEN_STATE.ACTIVE) {
      for (const opp of opponents) {
        for (const oppToken of opp.tokens) {
          if (oppToken.isActive() && oppToken.pathPos === simToken.pathPos) {
            score += 500;
            // Extra value if opponent token is close to home
            const oppProgress = this._getProgress(opp, oppToken);
            score += oppProgress * 2;
          }
        }
      }
    }

    // Moving into home stretch
    if (simToken.state === TOKEN_STATE.STRETCH) score += 200;

    // Advancing further = good
    score += this._getProgress(aiPlayer, simToken) * 3;

    // Launching a new token on 6
    if (token.isHome() && dice === 6) score += 150;

    // ---- Negative factors ----

    // Being in danger (opponent can capture next turn)
    if (simToken.state === TOKEN_STATE.ACTIVE && !SAFE_CELLS.has(simToken.pathPos)) {
      for (const opp of opponents) {
        for (const oppToken of opp.tokens) {
          if (!oppToken.isActive()) continue;
          // If opponent can reach this cell in 1-6 steps
          for (let d = 1; d <= 6; d++) {
            const oppSim = this._simulateMove(opp, oppToken, d);
            if (oppSim.state === TOKEN_STATE.ACTIVE && oppSim.pathPos === simToken.pathPos) {
              score -= 80;
              break;
            }
          }
        }
      }
    }

    // Staying on safe cell = slight bonus
    if (simToken.state === TOKEN_STATE.ACTIVE && SAFE_CELLS.has(simToken.pathPos)) {
      score += 30;
    }

    return score;
  }

  /**
   * Simulate a token move without modifying actual state
   */
  _simulateMove(player, token, dice) {
    // Create a shallow copy
    const sim = {
      state: token.state,
      pathPos: token.pathPos,
      stretchPos: token.stretchPos,
      color: token.color,
    };

    const start = START_CELL[player.color];
    const entry = HOME_ENTRY[player.color];

    if (sim.state === TOKEN_STATE.HOME && dice === 6) {
      sim.state = TOKEN_STATE.ACTIVE;
      sim.pathPos = start;
    } else if (sim.state === TOKEN_STATE.ACTIVE) {
      const relPos = (sim.pathPos - start + TOTAL_PATH_CELLS) % TOTAL_PATH_CELLS;
      const entryRel = (entry - start + TOTAL_PATH_CELLS) % TOTAL_PATH_CELLS;
      const newRel = relPos + dice;

      if (newRel <= entryRel) {
        sim.pathPos = (start + newRel) % TOTAL_PATH_CELLS;
      } else {
        const stretchSteps = newRel - entryRel;
        if (stretchSteps <= 5) {
          sim.state = TOKEN_STATE.STRETCH;
          sim.stretchPos = stretchSteps - 1;
        } else if (stretchSteps === 6) {
          sim.state = TOKEN_STATE.DONE;
        }
      }
    } else if (sim.state === TOKEN_STATE.STRETCH) {
      const newPos = sim.stretchPos + dice;
      if (newPos < 5) {
        sim.stretchPos = newPos;
      } else if (newPos === 5) {
        sim.state = TOKEN_STATE.DONE;
      }
    }

    return sim;
  }

  /**
   * Calculate progress (0-100) of a token toward home
   */
  _getProgress(player, token) {
    if (token.state === TOKEN_STATE.DONE) return 100;
    if (token.state === TOKEN_STATE.HOME) return 0;
    if (token.state === TOKEN_STATE.STRETCH) {
      return 80 + (token.stretchPos / 5) * 20;
    }
    const start = START_CELL[player.color];
    const relPos = (token.pathPos - start + TOTAL_PATH_CELLS) % TOTAL_PATH_CELLS;
    return (relPos / TOTAL_PATH_CELLS) * 80;
  }

  _getMostAdvanced(movableTokens) {
    let best = null;
    let bestProgress = -1;
    for (const token of movableTokens) {
      let progress = 0;
      if (token.isStretch()) progress = 100 + token.stretchPos;
      else if (token.isActive()) progress = token.pathPos;
      if (progress > bestProgress) {
        bestProgress = progress;
        best = token;
      }
    }
    return best || movableTokens[0];
  }

  _findCaptureOpportunity(aiPlayer, movableTokens, allPlayers, dice) {
    const opponents = allPlayers.filter(p => p.color !== aiPlayer.color);
    for (const token of movableTokens) {
      if (!token.isActive()) continue;
      const sim = this._simulateMove(aiPlayer, token, dice);
      if (sim.state !== TOKEN_STATE.ACTIVE) continue;
      if (SAFE_CELLS.has(sim.pathPos)) continue;

      for (const opp of opponents) {
        for (const oppToken of opp.tokens) {
          if (oppToken.isActive() && oppToken.pathPos === sim.pathPos) {
            return token; // capture available
          }
        }
      }
    }
    return null;
  }

  _findStretchOpportunity(aiPlayer, movableTokens, dice) {
    for (const token of movableTokens) {
      const sim = this._simulateMove(aiPlayer, token, dice);
      if (sim.state === TOKEN_STATE.STRETCH || sim.state === TOKEN_STATE.DONE) {
        return token;
      }
    }
    return null;
  }
}
