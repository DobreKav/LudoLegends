/**
 * ui.js - UI Manager
 * Handles screen navigation, toast messages, modals, game HUD
 */

export class UIManager {
  constructor(app) {
    this.app = app;
    this.currentScreen = 'loading-screen';
    this.screenHistory = [];
    this.toastQueue = [];
    this.isToastShowing = false;
  }

  init() {
    this._bindMenuButtons();
    this._bindGameButtons();
    this._bindSettingsButtons();
    this._bindScreenBackButtons();
    this._bindFriendsButtons();
    this._buildTokenDOM();
    this._buildEmojiPanel();
    this._buildShopGrid();
    this._buildAchievementsList();
    this._initPlayersHUD();
    window.addEventListener('resize', () => this._onResize());
  }

  // ============================================================
  // SCREEN NAVIGATION
  // ============================================================

  showScreen(screenId, addToHistory = true) {
    const current = document.getElementById(this.currentScreen);
    const next = document.getElementById(screenId);
    if (!next) return;

    if (addToHistory && this.currentScreen !== screenId) {
      this.screenHistory.push(this.currentScreen);
    }

    if (current) {
      current.classList.remove('active');
      current.classList.add('screen-exit');
      setTimeout(() => current.classList.remove('screen-exit'), 300);
    }

    next.classList.add('active');
    next.classList.remove('screen-exit');
    this.currentScreen = screenId;

    // Play navigation sound
    this.app.audio?.play('tap');

    // Update screen-specific content
    this._onScreenShow(screenId);
  }

  goBack() {
    if (this.screenHistory.length > 0) {
      const prev = this.screenHistory.pop();
      this.showScreen(prev, false);
    }
  }

  _onScreenShow(screenId) {
    switch (screenId) {
      case 'main-menu':
        this._updateMainMenuUI();
        this._checkDailyReward();
        this.app.ads?.showBannerAd();
        break;
      case 'game-screen':
        this.app.ads?.showBannerAd();
        break;
      case 'leaderboard-screen':
        this._loadLeaderboard();
        break;
      case 'achievements-screen':
        this._renderAchievements();
        break;
      case 'friends-screen':
        this._loadFriends();
        break;
      case 'shop-screen':
        this._renderShop();
        break;
    }
  }

  // ============================================================
  // MENU BINDINGS
  // ============================================================

  _bindMenuButtons() {
    document.getElementById('btn-singleplayer')?.addEventListener('click', () => {
      this.showScreen('ai-setup-screen');
    });

    document.getElementById('btn-online')?.addEventListener('click', () => {
      if (!this.app.auth.isLoggedIn()) {
        this._showLoginPrompt();
        return;
      }
      this.showScreen('online-lobby-screen');
      this._startMatchmaking('2player');
    });

    document.getElementById('btn-private-room')?.addEventListener('click', () => {
      this.showScreen('private-room-screen');
    });

    document.getElementById('btn-leaderboard')?.addEventListener('click', () => {
      this.showScreen('leaderboard-screen');
    });

    document.getElementById('btn-achievements')?.addEventListener('click', () => {
      this.showScreen('achievements-screen');
    });

    document.getElementById('btn-shop')?.addEventListener('click', () => {
      this.showScreen('shop-screen');
    });

    document.getElementById('btn-friends')?.addEventListener('click', () => {
      this.showScreen('friends-screen');
    });

    document.getElementById('btn-settings')?.addEventListener('click', () => {
      this.showScreen('settings-screen');
    });

    document.getElementById('btn-daily-reward')?.addEventListener('click', () => {
      this._claimDailyReward();
    });

    // AI setup
    document.getElementById('btn-start-ai')?.addEventListener('click', () => {
      this._startAIGame();
    });

    document.querySelectorAll('[data-players]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        document.querySelectorAll('[data-players]').forEach(b => b.classList.remove('active'));
        e.target.classList.add('active');
      });
    });

    document.querySelectorAll('[data-difficulty]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        document.querySelectorAll('[data-difficulty]').forEach(b => b.classList.remove('active'));
        e.target.classList.add('active');
      });
    });

    document.querySelectorAll('.color-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        document.querySelectorAll('.color-btn').forEach(b => b.classList.remove('active'));
        e.target.classList.add('active');
      });
    });

    // Private room
    document.getElementById('btn-create-room')?.addEventListener('click', () => {
      this._createPrivateRoom();
    });

    document.getElementById('btn-join-room')?.addEventListener('click', () => {
      const code = document.getElementById('room-code-input')?.value;
      if (code) this._joinPrivateRoom(code);
    });

    document.getElementById('btn-copy-code')?.addEventListener('click', () => {
      const code = document.getElementById('room-code-value')?.textContent;
      if (code) {
        navigator.clipboard?.writeText(code).then(() => this.showToast('Code copied!'));
      }
    });

    document.querySelectorAll('.room-tabs .tab-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const tab = e.target.dataset.tab;
        document.querySelectorAll('.room-tabs .tab-btn').forEach(b => b.classList.remove('active'));
        e.target.classList.add('active');
        document.getElementById('create-room-tab').style.display = tab === 'create' ? '' : 'none';
        document.getElementById('join-room-tab').style.display = tab === 'join' ? '' : 'none';
      });
    });

    document.getElementById('btn-start-room-game')?.addEventListener('click', () => {
      this.app.multiplayer.startGame();
    });

    document.getElementById('btn-cancel-match')?.addEventListener('click', () => {
      this.app.multiplayer?.cancelMatchmaking();
      this.goBack();
    });
  }

  _bindGameButtons() {
    document.getElementById('btn-roll-dice')?.addEventListener('click', () => {
      this._rollDice();
    });

    document.getElementById('btn-pause')?.addEventListener('click', () => {
      document.getElementById('pause-overlay').style.display = 'flex';
    });

    document.getElementById('btn-resume')?.addEventListener('click', () => {
      document.getElementById('pause-overlay').style.display = 'none';
    });

    document.getElementById('btn-quit-game')?.addEventListener('click', () => {
      if (confirm('Quit game? This will count as a loss.')) {
        this.app.game?.destroyGame();
        this.showScreen('main-menu');
      }
    });

    document.getElementById('btn-play-again')?.addEventListener('click', () => {
      document.getElementById('win-overlay').style.display = 'none';
      this._startAIGame(); // restart same config
    });

    document.getElementById('btn-back-menu')?.addEventListener('click', () => {
      document.getElementById('win-overlay').style.display = 'none';
      this.showScreen('main-menu');
    });

    document.getElementById('btn-emoji')?.addEventListener('click', () => {
      const panel = document.getElementById('emoji-panel');
      if (panel) panel.style.display = panel.style.display === 'none' ? 'flex' : 'none';
    });

    // Chat panel toggle
    document.getElementById('btn-chat')?.addEventListener('click', () => {
      const panel = document.getElementById('chat-panel');
      if (!panel) return;
      panel.style.display = panel.style.display === 'none' ? 'flex' : 'none';
      // Scroll to bottom on open
      const msgs = document.getElementById('chat-messages');
      if (msgs) msgs.scrollTop = msgs.scrollHeight;
      // Clear unread badge
      document.getElementById('btn-chat')?.classList.remove('has-unread');
    });

    document.getElementById('btn-close-chat')?.addEventListener('click', () => {
      const panel = document.getElementById('chat-panel');
      if (panel) panel.style.display = 'none';
    });

    document.getElementById('btn-send-chat')?.addEventListener('click', () => {
      this._sendChatFromInput();
    });

    document.getElementById('chat-input')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this._sendChatFromInput();
    });

    document.querySelectorAll('.quick-reply').forEach(btn => {
      btn.addEventListener('click', () => {
        const msg = btn.dataset.msg;
        if (msg) this.app.multiplayer?.sendChatMessage(msg);
      });
    });

    // Token click handler — delegate to game engine
    document.getElementById('tokens-layer')?.addEventListener('click', (e) => {
      const tokenEl = e.target.closest('.token');
      if (!tokenEl) return;
      const tokenId = tokenEl.dataset.tokenId;
      if (!tokenId) return;
      const [color, idx] = tokenId.split('_');
      const player = this.app.game?.getPlayerByColor(color);
      const token = player?.tokens[parseInt(idx)];
      if (token && tokenEl.classList.contains('token-highlight')) {
        this.app.game?.moveToken(token);
      }
    });
  }

  _bindSettingsButtons() {
    document.getElementById('music-volume')?.addEventListener('input', (e) => {
      this.app.audio?.setMusicVolume(parseInt(e.target.value) / 100);
      this.app.settings?.set('musicVolume', parseInt(e.target.value));
    });

    document.getElementById('sfx-volume')?.addEventListener('input', (e) => {
      this.app.audio?.setSFXVolume(parseInt(e.target.value) / 100);
      this.app.settings?.set('sfxVolume', parseInt(e.target.value));
    });

    document.querySelectorAll('[data-theme]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const theme = e.target.dataset.theme;
        document.body.className = `theme-${theme}`;
        this.app.settings?.set('theme', theme);
        document.querySelectorAll('[data-theme]').forEach(b => b.classList.remove('active'));
        e.target.classList.add('active');
        if (this.app.game) this.app.game.theme = theme;
      });
    });

    document.getElementById('toggle-animations')?.addEventListener('change', (e) => {
      this.app.settings?.set('animations', e.target.checked);
    });

    document.getElementById('toggle-vibration')?.addEventListener('change', (e) => {
      this.app.settings?.set('vibration', e.target.checked);
    });

    document.getElementById('btn-sign-out')?.addEventListener('click', async () => {
      await this.app.auth?.signOutUser();
      this.showScreen('main-menu');
    });

    document.getElementById('btn-change-name')?.addEventListener('click', () => {
      const name = prompt('Enter new username (3-20 chars):');
      if (name) {
        this.app.auth?.changeUsername(name)
          .then(clean => this.showToast(`Username changed to ${clean}`))
          .catch(err => this.showToast(`Error: ${err.message}`));
      }
    });

    document.getElementById('btn-watch-ad')?.addEventListener('click', () => {
      this.app.ads?.showRewardedAd(() => {
        this.app.player?.addCoins(50);
        this.showToast('+50 Coins! 🪙');
      });
    });

    document.getElementById('btn-search-friend')?.addEventListener('click', () => {
      // Search friends by username
    });
  }

  _bindScreenBackButtons() {
    const backBtns = [
      ['btn-back-ai', 'main-menu'],
      ['btn-back-online', 'main-menu'],
      ['btn-back-private', 'main-menu'],
      ['btn-back-leaderboard', 'main-menu'],
      ['btn-back-settings', 'main-menu'],
      ['btn-back-achievements', 'main-menu'],
      ['btn-back-shop', 'main-menu'],
      ['btn-back-friends', 'main-menu'],
    ];
    backBtns.forEach(([id, target]) => {
      document.getElementById(id)?.addEventListener('click', () => this.showScreen(target));
    });
  }

  _bindFriendsButtons() {
    document.getElementById('btn-search-friend')?.addEventListener('click', () => {
      this._searchFriend();
    });
    document.getElementById('friend-search-input')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this._searchFriend();
    });
  }

  // ============================================================
  // GAME ACTIONS
  // ============================================================

  _rollDice() {
    const diceEl = document.getElementById('dice-3d');
    if (diceEl) {
      diceEl.classList.add('rolling');
      setTimeout(() => diceEl.classList.remove('rolling'), 600);
    }

    const value = this.app.game?.rollDice();
    if (value !== null && value !== undefined) {
      this._updateDiceDisplay(value);
      this.app.settings?.get('vibration') && navigator.vibrate?.(50);
    }
  }

  _updateDiceDisplay(value) {
    const faces = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
    const faceEl = document.getElementById('dice-face');
    if (faceEl) faceEl.textContent = faces[value] || value;
  }

  _startAIGame() {
    const playersBtn = document.querySelector('[data-players].active');
    const diffBtn = document.querySelector('[data-difficulty].active');
    const colorBtn = document.querySelector('.color-btn.active');

    const playerCount = parseInt(playersBtn?.dataset.players || '4');
    const difficulty = diffBtn?.dataset.difficulty || 'medium';
    const myColor = colorBtn?.dataset.color || 'red';

    const allColors = ['red', 'blue', 'green', 'yellow'];
    const playerColors = [myColor, ...allColors.filter(c => c !== myColor).slice(0, playerCount - 1)];

    this.app.game?.initGame({
      mode: 'ai',
      playerCount,
      playerColors,
      aiDifficulty: difficulty,
    });

    // Record AI match result + reward
    if (this.app.game) {
      this.app.game.onGameOver = (winner) => {
        const won = winner && !winner.isAI;
        this.app.player?.recordMatchResult({
          won,
          mode: 'ai',
          difficulty,
        }).catch(() => {});
        if (won) {
          const reward = difficulty === 'hard' ? 80 : difficulty === 'medium' ? 50 : 30;
          this.app.player?.addXP(reward).catch(() => {});
          this.app.player?.addCoins(Math.floor(reward / 2)).catch(() => {});
        } else {
          this.app.player?.addXP(10).catch(() => {});
        }
      };
    }

    this._buildTokenDOM();
    this._initPlayersHUD();
    this.showScreen('game-screen');
    this.app.audio?.playMusic('game');
  }

  // ============================================================
  // MULTIPLAYER UI
  // ============================================================

  async _startMatchmaking(mode) {
    try {
      await this.app.multiplayer?.startMatchmaking(mode);
      document.getElementById('lobby-status-text').textContent = 'Searching for players... (1/2)';

      this.app.multiplayer.onRoomUpdate = (room) => {
        this._updateLobbyUI(room);
        const joined = Object.keys(room.players || {}).length;
        const total = room.playerCount || 2;
        document.getElementById('lobby-status-text').textContent =
          joined >= total ? 'All players ready! Starting...' : `Searching for players... (${joined}/${total})`;
        if (joined >= total) {
          if (this.app.multiplayer.isHost) {
            setTimeout(() => this.app.multiplayer.startGame(), 1000);
          }
        }
      };

      this.app.multiplayer.onGameStart = (room) => {
        this._initOnlineGame(room);
      };

      this.app.multiplayer.onMatchmakingTimeout = () => {
        this.showToast('No players found. Try again!');
        this.goBack();
      };
    } catch (err) {
      console.error('[UI] Matchmaking error:', err);
      this.showToast(err.message || 'Matchmaking failed. Please try again.');
      this.goBack();
    }
  }

  async _createPrivateRoom() {
    try {
      const code = await this.app.multiplayer?.createPrivateRoom(4);
      document.getElementById('room-code-value').textContent = code;
      document.getElementById('room-code-display').style.display = 'block';
      document.getElementById('btn-start-room-game').style.display = 'block';

      this.app.multiplayer.onRoomUpdate = (room) => {
        this._updateRoomPlayersUI(room);
      };
    } catch (err) {
      this.showToast(`Error: ${err.message}`);
    }
  }

  async _joinPrivateRoom(code) {
    try {
      await this.app.multiplayer?.joinPrivateRoom(code);
      this.showToast('Joined room!');

      this.app.multiplayer.onRoomUpdate = (room) => {
        this._updateRoomPlayersUI(room);
      };
      this.app.multiplayer.onGameStart = (room) => {
        this._initOnlineGame(room);
      };
    } catch (err) {
      this.showToast(`Error: ${err.message}`);
    }
  }

  _updateLobbyUI(room) {
    const container = document.getElementById('lobby-players');
    if (!container) return;
    const players = Object.values(room.players || {});
    container.innerHTML = players.map(p => `
      <div class="lobby-player">
        <div class="lobby-avatar">${p.avatar ? `<img src="${p.avatar}" />` : '👤'}</div>
        <span>${p.name || 'Player'}</span>
        <span class="color-dot" style="background:var(--color-${p.color})"></span>
      </div>
    `).join('');
  }

  _updateRoomPlayersUI(room) {
    const container = document.getElementById('room-players-list');
    if (!container) return;
    const players = Object.values(room.players || {});
    container.innerHTML = players.map(p => `
      <div class="room-player-row">
        <span class="color-dot" style="background:var(--color-${p.color})"></span>
        <span>${p.name}</span>
        ${p.ready ? '<span class="ready-badge">Ready</span>' : ''}
      </div>
    `).join('');
  }

  _initOnlineGame(room) {
    // Avoid re-initializing if already playing
    if (this.currentScreen === 'game-screen') return;

    const players = Object.values(room.players).sort((a, b) => a.slot - b.slot);
    const playerColors = players.map(p => p.color);
    const playerData = players.map(p => ({ uid: p.uid, name: p.name, avatar: p.avatar }));

    // Identify my color
    const myUid = this.app.auth?.currentUser?.uid;
    const myPlayerInfo = players.find(p => p.uid === myUid);
    const myColor = myPlayerInfo?.color || playerColors[0];

    this.app.game?.initGame({
      mode: 'online',
      playerCount: players.length,
      playerColors,
      playerData,
    });

    // Set my color on both engine and multiplayer manager
    if (this.app.game) this.app.game.myColor = myColor;
    if (this.app.multiplayer) this.app.multiplayer.myColor = myColor;

    // Local move → Firebase sync
    if (this.app.game) {
      this.app.game.onStateChange = async (event) => {
        if (!this.app.multiplayer?.currentRoomId) return;
        if (event.type === 'roll' && event.playerColor === myColor) {
          await this.app.multiplayer.syncDiceRoll(event.value, event.playerColor);
        } else if (event.type === 'move' && event.playerColor === myColor) {
          const [color, idx] = event.tokenId.split('_');
          const player = this.app.game.getPlayerByColor(color);
          const token = player?.tokens[parseInt(idx)];
          if (token) {
            await this.app.multiplayer.syncTokenMove(event.tokenId, event.playerColor, {
              state: token.state,
              pathPos: token.pathPos,
              stretchPos: token.stretchPos,
            });
          }
        } else if (event.type === 'nextTurn') {
          // Only the player whose turn JUST ENDED should sync the new turn index
          await this.app.multiplayer.syncNextTurn(this.app.game.currentPlayerIndex);
        }
      };
    }

    // Firebase opponent dice → local game
    this.app.multiplayer.onOpponentDice = (value, playerColor) => {
      this.app.game?.applyRemoteDice(value, playerColor);
      const name = playerColor[0].toUpperCase() + playerColor.slice(1);
      this.showToast(`${name} rolled ${value}!`);
    };

    // Firebase opponent move → local game
    this.app.multiplayer.onOpponentMove = (gameState) => {
      const { lastMove, lastDice } = gameState;
      if (lastMove) {
        this.app.game?.applyRemoteMove(lastMove.tokenId, lastMove.playerColor, lastDice?.value);
      }
    };

    // Firebase authoritative turn change → apply locally
    this.app.multiplayer.onTurnChange = (newIndex) => {
      this.app.game?.applyRemoteTurn(newIndex);
    };

    // Firebase chat messages → render
    this.app.multiplayer.onChatMessage = (messages) => {
      this._renderChatMessages(messages);
    };

    // Firebase opponent emoji → floating animation
    this.app.multiplayer.onOpponentEmoji = (emoji, uid) => {
      this.showFloatingEmoji(emoji);
    };

    // Disconnection notice
    this.app.multiplayer.onPlayerDisconnect = (uid, playerData) => {
      this.showToast(`${playerData.name || 'A player'} disconnected`);
    };

    // Opponent left mid-game → I win
    this.app.multiplayer.onOpponentLeftWin = () => {
      if (!this.app.game || this.app.game.gameState === 'ended') return;
      this.showToast('🏆 Opponent left — you win!');
      const me = this.app.game.players.find(p => p.color === myColor);
      if (me && typeof this.app.game.endGame === 'function') {
        this.app.game.endGame(me);
      }
    };

    // Game over → record stats (online match)
    this.app.game.onGameOver = (winner) => {
      const won = winner && winner.color === myColor;
      this.app.player?.recordMatchResult({
        won,
        mode: 'online',
      }).catch(e => console.warn('[UI] recordMatchResult error', e));
      // Award XP/coins
      if (won) {
        this.app.player?.addXP(100).catch(() => {});
        this.app.player?.addCoins(50).catch(() => {});
      } else {
        this.app.player?.addXP(20).catch(() => {});
      }
    };

    this._buildTokenDOM();
    this._initPlayersHUD();
    this.showScreen('game-screen');
    this.app.audio?.playMusic('game');
  }

  // ============================================================
  // TOKEN DOM
  // ============================================================

  _buildTokenDOM() {
    const layer = document.getElementById('tokens-layer');
    if (!layer) return;
    layer.innerHTML = '';

    const players = this.app.game?.players || [];
    players.forEach(player => {
      player.tokens.forEach(token => {
        const el = document.createElement('div');
        el.className = `token token-${token.color}`;
        el.id = `token-${token.id}`;
        el.dataset.tokenId = token.id;
        el.innerHTML = `<div class="token-inner"></div><span class="token-play-icon">▶</span>`;
        el.style.left = `${token.x}px`;
        el.style.top = `${token.y}px`;
        el.addEventListener('click', () => {
          if (el.classList.contains('token-highlight')) {
            this.app.game?.moveToken(token);
          }
        });
        layer.appendChild(el);
      });
    });
  }

  _initPlayersHUD() {
    const hud = document.getElementById('players-hud');
    if (!hud) return;
    hud.innerHTML = '';

    const players = this.app.game?.players || [];
    players.forEach(player => {
      const el = document.createElement('div');
      el.className = `player-hud-item player-hud-${player.color}`;
      el.id = `hud-${player.color}`;
      el.innerHTML = `
        <div class="hud-avatar">${player.avatar ? `<img src="${player.avatar}" />` : player.name[0]}</div>
        <div class="hud-info">
          <span class="hud-name">${player.name}</span>
          <div class="hud-tokens">
            ${player.tokens.map(t => `<span class="hud-token" id="hud-token-${t.id}">●</span>`).join('')}
          </div>
        </div>
      `;
      hud.appendChild(el);
    });
  }

  // ============================================================
  // EMOJI PANEL
  // ============================================================

  _buildEmojiPanel() {
    const grid = document.getElementById('emoji-grid');
    if (!grid) return;
    const emojis = ['😂','😎','🔥','💀','👏','🤔','😱','🎉','👍','😤','🥳','😴'];
    grid.innerHTML = emojis.map(e => `
      <button class="emoji-btn" data-emoji="${e}">${e}</button>
    `).join('');
    grid.querySelectorAll('.emoji-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const emoji = btn.dataset.emoji;
        this.app.multiplayer?.sendEmoji(emoji);
        this.showFloatingEmoji(emoji);
        document.getElementById('emoji-panel').style.display = 'none';
      });
    });
  }

  showFloatingEmoji(emoji) {
    const el = document.createElement('div');
    el.className = 'floating-emoji';
    el.textContent = emoji;
    document.getElementById('game-screen')?.appendChild(el);
    setTimeout(() => el.remove(), 2000);
  }

  // ============================================================
  // CHAT
  // ============================================================

  _sendChatFromInput() {
    const input = document.getElementById('chat-input');
    if (!input) return;
    const text = input.value.trim();
    if (!text) return;
    this.app.multiplayer?.sendChatMessage(text);
    input.value = '';
  }

  _renderChatMessages(messages) {
    const list = document.getElementById('chat-messages');
    if (!list) return;
    const myUid = this.app.auth?.currentUser?.uid;
    list.innerHTML = messages.map(m => {
      const mine = m.uid === myUid;
      const safeText = (m.text || '').replace(/[<>&]/g, c =>
        ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c])
      );
      const safeName = (m.name || 'Player').replace(/[<>&]/g, c =>
        ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c])
      );
      return `
        <div class="chat-msg ${mine ? 'chat-msg-mine' : ''}">
          ${mine ? '' : `<div class="chat-name">${safeName}</div>`}
          <div class="chat-bubble">${safeText}</div>
        </div>
      `;
    }).join('');
    list.scrollTop = list.scrollHeight;

    // Show unread badge if panel is closed
    const panel = document.getElementById('chat-panel');
    const btn = document.getElementById('btn-chat');
    if (panel && btn && panel.style.display === 'none' && messages.length) {
      btn.classList.add('has-unread');
    }
  }

  // ============================================================
  // LEADERBOARD
  // ============================================================

  async _loadLeaderboard() {
    const list = document.getElementById('leaderboard-list');
    if (!list) return;
    list.innerHTML = '<div class="loading-spinner">Loading...</div>';

    try {
      const { firestore } = await import('./firebase-config.js');
      const { collection, query, orderBy, limit, getDocs, doc, getDoc } = await import(
        'https://www.gstatic.com/firebasejs/10.7.0/firebase-firestore.js'
      );
      const q = query(collection(firestore, 'players'), orderBy('wins', 'desc'), limit(50));
      const snap = await getDocs(q);

      const myUid = this.app.auth.currentUser?.uid;
      let html = '';
      let rank = 1;
      let foundMe = false;
      snap.forEach(d => {
        const p = d.data();
        const isMe = d.id === myUid;
        if (isMe) foundMe = true;
        const medal = rank <= 3 ? ['🥇','🥈','🥉'][rank-1] : `#${rank}`;
        html += `
          <div class="leaderboard-row ${isMe ? 'leaderboard-me' : ''}">
            <span class="lb-rank">${medal}</span>
            <div class="lb-avatar">${this._escape((p.username || '?')[0])}</div>
            <div class="lb-info">
              <span class="lb-name">${this._escape(p.username || 'Player')}</span>
              <span class="lb-stats">${p.wins || 0}W · ${p.losses || 0}L · ${p.gamesPlayed || 0} games</span>
            </div>
            <span class="lb-level">Lv.${p.level || 1}</span>
          </div>
        `;
        rank++;
      });

      // If current user isn't in top 50, fetch their profile and append
      if (!foundMe && myUid) {
        try {
          const meSnap = await getDoc(doc(firestore, 'players', myUid));
          if (meSnap.exists()) {
            const p = meSnap.data();
            html += `
              <div class="leaderboard-divider">— Your rank —</div>
              <div class="leaderboard-row leaderboard-me">
                <span class="lb-rank">—</span>
                <div class="lb-avatar">${this._escape((p.username || '?')[0])}</div>
                <div class="lb-info">
                  <span class="lb-name">${this._escape(p.username || 'You')}</span>
                  <span class="lb-stats">${p.wins || 0}W · ${p.losses || 0}L · ${p.gamesPlayed || 0} games</span>
                </div>
                <span class="lb-level">Lv.${p.level || 1}</span>
              </div>
            `;
          }
        } catch {}
      }

      list.innerHTML = html || '<p class="empty-state">No players yet!</p>';
    } catch (err) {
      console.error('[UI] _loadLeaderboard error', err);
      list.innerHTML = '<p class="error-state">Failed to load leaderboard.</p>';
    }
  }

  // ============================================================
  // SHOP
  // ============================================================

  _buildShopGrid() {}

  _renderShop() {
    const grid = document.getElementById('shop-grid');
    if (!grid) return;
    const items = [
      { id: 'skin_gold', name: 'Gold Tokens', price: 200, type: 'tokens', preview: '🟡' },
      { id: 'skin_diamond', name: 'Diamond Tokens', price: 500, type: 'tokens', preview: '💎' },
      { id: 'skin_fire', name: 'Fire Tokens', price: 350, type: 'tokens', preview: '🔥' },
      { id: 'dice_lucky', name: 'Lucky Dice', price: 150, type: 'dice', preview: '🎲' },
      { id: 'dice_crystal', name: 'Crystal Dice', price: 400, type: 'dice', preview: '🔮' },
    ];
    grid.innerHTML = items.map(item => `
      <div class="shop-item">
        <div class="shop-preview">${item.preview}</div>
        <div class="shop-name">${item.name}</div>
        <button class="btn btn-small btn-primary" data-item-id="${item.id}" data-price="${item.price}">
          🪙 ${item.price}
        </button>
      </div>
    `).join('');
    grid.querySelectorAll('[data-item-id]').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        const price = parseInt(btn.dataset.price);
        const success = await this.app.player?.spendCoins(price);
        if (success) {
          this.showToast('Purchased! 🎉');
        } else {
          this.showToast('Not enough coins! Watch an ad to earn more.');
        }
      });
    });
  }

  // ============================================================
  // ACHIEVEMENTS
  // ============================================================

  _buildAchievementsList() {}

  _renderAchievements() {
    const list = document.getElementById('achievements-list');
    if (!list) return;
    const achievements = this.app.achievements?.getAllAchievements() || [];
    list.innerHTML = achievements.map(a => `
      <div class="achievement-row ${a.unlocked ? 'unlocked' : 'locked'}">
        <div class="ach-icon">${a.icon}</div>
        <div class="ach-info">
          <span class="ach-name">${a.name}</span>
          <span class="ach-desc">${a.description}</span>
        </div>
        <div class="ach-reward">🪙 ${a.coinReward}</div>
        ${a.unlocked ? '<div class="ach-check">✓</div>' : ''}
      </div>
    `).join('');
  }

  // ============================================================
  // FRIENDS
  // ============================================================

  async _loadFriends() {
    const list = document.getElementById('friends-list');
    const pending = document.getElementById('pending-requests');
    if (!list) return;
    list.innerHTML = '<div class="loading-spinner">Loading...</div>';

    try {
      const mp = this.app.multiplayer;
      if (!mp) {
        list.innerHTML = '<p class="empty-state">Sign in to use friends.</p>';
        return;
      }
      const [friends, requests] = await Promise.all([
        mp.getFriends(),
        mp.getPendingFriendRequests(),
      ]);

      // Pending requests
      if (pending) {
        if (requests.length) {
          pending.innerHTML = `
            <h3>📩 Pending Requests</h3>
            ${requests.map(r => `
              <div class="friend-row">
                <div class="friend-avatar">${(r.fromName || '?')[0].toUpperCase()}</div>
                <div class="friend-info">
                  <span class="friend-name">${this._escape(r.fromName || 'Player')}</span>
                  <span class="friend-status">Wants to be friends</span>
                </div>
                <button class="btn btn-small btn-primary" data-accept="${r.id}">Accept</button>
                <button class="btn btn-small btn-danger" data-reject="${r.id}">✕</button>
              </div>
            `).join('')}
          `;
          pending.querySelectorAll('[data-accept]').forEach(btn => {
            btn.addEventListener('click', async () => {
              await mp.acceptFriendRequest(btn.dataset.accept);
              this.showToast('Friend added!');
              this._loadFriends();
            });
          });
          pending.querySelectorAll('[data-reject]').forEach(btn => {
            btn.addEventListener('click', async () => {
              await mp.rejectFriendRequest(btn.dataset.reject);
              this._loadFriends();
            });
          });
        } else {
          pending.innerHTML = '';
        }
      }

      // Friends list
      if (!friends.length) {
        list.innerHTML = '<p class="empty-state">No friends yet. Search by username!</p>';
      } else {
        list.innerHTML = friends.map(f => `
          <div class="friend-row" data-friend-uid="${f.uid}">
            <div class="friend-avatar">
              ${(f.name || '?')[0].toUpperCase()}
              <span class="presence-dot offline" data-presence="${f.uid}"></span>
            </div>
            <div class="friend-info">
              <span class="friend-name">${this._escape(f.name || 'Friend')}</span>
              <span class="friend-status" data-status="${f.uid}">Offline</span>
            </div>
            <button class="btn btn-small btn-secondary" data-invite="${f.uid}" data-name="${this._escape(f.name || '')}" title="Invite to private match">🎮</button>
            <button class="btn btn-small btn-danger" data-remove="${f.uid}">✕</button>
          </div>
        `).join('');
        list.querySelectorAll('[data-remove]').forEach(btn => {
          btn.addEventListener('click', async () => {
            if (!confirm('Remove this friend?')) return;
            await mp.removeFriend(btn.dataset.remove);
            this._loadFriends();
          });
        });
        list.querySelectorAll('[data-invite]').forEach(btn => {
          btn.addEventListener('click', () => this._inviteFriendToMatch(btn.dataset.invite, btn.dataset.name));
        });

        // Watch each friend's presence
        this._stopFriendPresenceWatchers();
        this._friendPresenceUnsubs = friends.map(f =>
          mp.watchUserPresence(f.uid, (pres) => {
            const dot = list.querySelector(`[data-presence="${f.uid}"]`);
            const status = list.querySelector(`[data-status="${f.uid}"]`);
            if (dot) dot.classList.toggle('online', !!pres.online);
            if (dot) dot.classList.toggle('offline', !pres.online);
            if (status) status.textContent = pres.online ? 'Online' : 'Offline';
          })
        );
      }
    } catch (err) {
      console.error('[UI] _loadFriends error:', err);
      list.innerHTML = '<p class="error-state">Failed to load friends.</p>';
    }
  }

  async _searchFriend() {
    const input = document.getElementById('friend-search-input');
    if (!input) return;
    const username = input.value.trim();
    if (username.length < 3) {
      this.showToast('Enter at least 3 characters');
      return;
    }
    const list = document.getElementById('friends-list');
    if (list) list.innerHTML = '<div class="loading-spinner">Searching...</div>';

    try {
      const results = await this.app.multiplayer?.searchPlayersByUsername(username);
      if (!results || !results.length) {
        if (list) list.innerHTML = '<p class="empty-state">No players found.</p>';
        return;
      }
      if (list) {
        list.innerHTML = `
          <h3>🔍 Search Results</h3>
          ${results.map(r => `
            <div class="friend-row">
              <div class="friend-avatar">${(r.username || '?')[0].toUpperCase()}</div>
              <div class="friend-info">
                <span class="friend-name">${this._escape(r.username || 'Player')}</span>
                <span class="friend-status">Lv.${r.level || 1} · ${r.wins || 0}W</span>
              </div>
              <button class="btn btn-small btn-primary" data-add="${r.uid}" data-name="${this._escape(r.username || '')}">Add</button>
            </div>
          `).join('')}
          <button class="btn btn-secondary btn-small" id="btn-clear-search">Back to friends</button>
        `;
        list.querySelectorAll('[data-add]').forEach(btn => {
          btn.addEventListener('click', async () => {
            await this.app.multiplayer?.sendFriendRequest(btn.dataset.add, btn.dataset.name);
            this.showToast('Friend request sent!');
            btn.disabled = true;
            btn.textContent = 'Sent';
          });
        });
        document.getElementById('btn-clear-search')?.addEventListener('click', () => {
          input.value = '';
          this._loadFriends();
        });
      }
    } catch (err) {
      console.error('[UI] _searchFriend error:', err);
      if (list) list.innerHTML = '<p class="error-state">Search failed.</p>';
    }
  }

  _escape(s) {
    return String(s).replace(/[<>&"']/g, c => ({
      '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  _stopFriendPresenceWatchers() {
    if (this._friendPresenceUnsubs) {
      this._friendPresenceUnsubs.forEach(u => { try { u(); } catch {} });
      this._friendPresenceUnsubs = [];
    }
  }

  async _inviteFriendToMatch(friendUid, friendName) {
    const mp = this.app.multiplayer;
    if (!mp) return;
    try {
      this.showToast('Creating private room...');
      const code = await mp.createPrivateRoom(2);
      await mp.inviteFriendToRoom(friendUid, code);
      this.showToast(`Invite sent to ${friendName}! Room ${code}`);
      // Navigate to private lobby
      const codeEl = document.getElementById('private-room-code');
      if (codeEl) codeEl.textContent = code;
      this.showScreen('private-lobby-screen');
    } catch (err) {
      console.error('[UI] invite friend error', err);
      this.showToast('Could not send invite.');
    }
  }

  _handleIncomingInvite(invite) {
    if (!invite || !invite.roomCode) return;
    // Avoid duplicate prompts
    this._seenInvites = this._seenInvites || new Set();
    if (this._seenInvites.has(invite.id)) return;
    this._seenInvites.add(invite.id);

    const accept = confirm(`🎮 ${invite.fromName || 'A friend'} invites you to a match (room ${invite.roomCode}). Accept?`);
    this.app.multiplayer?.dismissInvite(invite.id);
    if (!accept) return;

    // Join the private room
    this.app.multiplayer?.joinPrivateRoom(invite.roomCode)
      .then(() => {
        const codeEl = document.getElementById('private-room-code');
        if (codeEl) codeEl.textContent = invite.roomCode;
        this.showScreen('private-lobby-screen');
      })
      .catch(err => {
        console.error('[UI] join invite room error', err);
        this.showToast('Could not join the room.');
      });
  }

  // ============================================================
  // DAILY REWARD
  // ============================================================

  _checkDailyReward() {
    const banner = document.getElementById('daily-reward-banner');
    if (!banner) return;
    const available = this.app.player?.isDailyRewardAvailable();
    banner.style.display = available ? 'flex' : 'none';
  }

  async _claimDailyReward() {
    try {
      const reward = await this.app.player?.claimDailyReward();
      if (reward) {
        this.showToast(`🎁 Day ${reward.day} Reward! +${reward.coins}🪙 +${reward.xp}⭐`);
        document.getElementById('daily-reward-banner').style.display = 'none';
      }
    } catch (err) {
      this.showToast('Could not claim reward. Try again later.');
    }
  }

  // ============================================================
  // MAIN MENU UI
  // ============================================================

  _updateMainMenuUI() {
    const profile = this.app.auth.userProfile;
    if (!profile) return;

    const nameEl = document.getElementById('menu-player-name');
    const levelEl = document.getElementById('menu-player-level');
    const coinsEl = document.getElementById('menu-coins');
    const xpEl = document.getElementById('menu-xp-fill');
    const avatarEl = document.getElementById('menu-avatar');

    if (nameEl) nameEl.textContent = profile.username || 'Player';
    if (levelEl) levelEl.textContent = `Lv.${profile.level || 1}`;
    if (coinsEl) coinsEl.textContent = profile.coins || 0;
    if (xpEl) xpEl.style.width = `${this.app.player?.getXPProgress() || 0}%`;
    if (avatarEl) {
      avatarEl.textContent = profile.avatar ? '' : (profile.username?.[0]?.toUpperCase() || '?');
      if (profile.avatar) {
        avatarEl.style.backgroundImage = `url(${profile.avatar})`;
        avatarEl.style.backgroundSize = 'cover';
      }
    }
  }

  _showLoginPrompt() {
    const modal = this._createModal('Sign In Required', `
      <p>You need to sign in to play online.</p>
      <button class="btn btn-primary" id="modal-google-sign-in">Sign in with Google</button>
      <button class="btn btn-secondary" id="modal-guest-sign-in">Continue as Guest</button>
    `);
    document.getElementById('modal-google-sign-in')?.addEventListener('click', async () => {
      modal.remove();
      try {
        await this.app.auth.signInWithGoogle();
        this.showToast('Signed in! Welcome back!');
        this.showScreen('online-lobby-screen');
        this._startMatchmaking('2player');
      } catch { this.showToast('Sign in failed.'); }
    });
    document.getElementById('modal-guest-sign-in')?.addEventListener('click', async () => {
      modal.remove();
      await this.app.auth.signInAsGuest();
      this.showToast('Playing as guest');
      this.showScreen('online-lobby-screen');
      this._startMatchmaking('2player');
    });
  }

  _createModal(title, content) {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal">
        <div class="modal-header">
          <h3>${title}</h3>
          <button class="modal-close">✕</button>
        </div>
        <div class="modal-body">${content}</div>
      </div>
    `;
    overlay.querySelector('.modal-close')?.addEventListener('click', () => overlay.remove());
    document.body.appendChild(overlay);
    return overlay;
  }

  // ============================================================
  // TOAST NOTIFICATIONS
  // ============================================================

  showToast(message, type = 'info', duration = 3000) {
    this.toastQueue.push({ message, type, duration });
    if (!this.isToastShowing) this._processToastQueue();
  }

  _processToastQueue() {
    if (this.toastQueue.length === 0) {
      this.isToastShowing = false;
      return;
    }
    this.isToastShowing = true;
    const { message, type, duration } = this.toastQueue.shift();

    const container = document.getElementById('toast-container');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    container.appendChild(toast);

    requestAnimationFrame(() => toast.classList.add('toast-visible'));

    setTimeout(() => {
      toast.classList.remove('toast-visible');
      setTimeout(() => {
        toast.remove();
        this._processToastQueue();
      }, 300);
    }, duration);
  }

  // ============================================================
  // RESIZE HANDLER
  // ============================================================

  _onResize() {
    this.app.game?.resizeCanvas();
    this._buildTokenDOM();
  }
}
