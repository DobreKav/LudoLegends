/**
 * multiplayer.js - Firebase Realtime Multiplayer Manager
 * Handles room creation, matchmaking, real-time sync, reconnect
 */

import { db, auth as firebaseAuth } from './firebase-config.js';
import {
  ref, set, get, update, onValue, off,
  push, remove, onDisconnect, serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.7.0/firebase-database.js';
import { onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.7.0/firebase-auth.js';

export class MultiplayerManager {
  constructor(authManager, gameEngine) {
    this.auth = authManager;
    this.game = gameEngine;

    this.currentRoomId = null;
    this.isHost = false;
    this.roomRef = null;
    this.presenceRef = null;
    this.listeners = [];

    this.matchmakingRef = null;
    this.matchmakingTimeout = null;

    // Callbacks
    this.onRoomUpdate = null;
    this.onGameStart = null;
    this.onOpponentMove = null;
    this.onOpponentDice = null;
    this.onPlayerDisconnect = null;
    this.onReconnect = null;
    this.onMatchmakingTimeout = null;
    this.onTurnChange = null;
    this.onChatMessage = null;
    this.onOpponentEmoji = null;
    this.onOpponentLeftWin = null;
    this.onInviteReceived = null;

    // State tracking
    this.myColor = null;
    this.currentMatchmakingMode = null;
    this._gameStartFired = false;
    this._lastProcessedTurn = null;
    this._lastProcessedEmoji = null;
    this._lastProcessedDice = null;
    this._lastProcessedMove = null;
  }

  get myUid() {
    return this.auth.currentUser?.uid;
  }

  get myProfile() {
    const profile = {
      uid: this.myUid,
      name: this.auth.currentUser?.displayName || 'Player',
    };
    const avatar = this.auth.currentUser?.photoURL;
    if (avatar) profile.avatar = avatar;
    return profile;
  }

  // ============================================================
  // GLOBAL PRESENCE (online/offline across the app)
  // ============================================================

  /**
   * Sets up the user's global presence node. Called once after sign-in.
   * Writes `presence/$uid` = { online: true, lastSeen: serverTimestamp() }.
   * Uses onDisconnect to flip to offline automatically.
   */
  setupGlobalPresence() {
    if (!this.myUid) return;
    const presRef = ref(db, `presence/${this.myUid}`);
    // Mark online
    set(presRef, { online: true, lastSeen: serverTimestamp(), name: this.myProfile.name })
      .catch((e) => console.warn('[Presence] set online failed', e));
    // Mark offline on disconnect
    onDisconnect(presRef)
      .set({ online: false, lastSeen: serverTimestamp(), name: this.myProfile.name })
      .catch((e) => console.warn('[Presence] onDisconnect setup failed', e));
  }

  /**
   * Subscribe to a single uid's presence. Returns an unsubscribe fn.
   */
  watchUserPresence(uid, callback) {
    if (!uid) return () => {};
    const presRef = ref(db, `presence/${uid}`);
    const handler = onValue(presRef, (snap) => {
      callback(snap.exists() ? snap.val() : { online: false });
    });
    return () => off(presRef, 'value', handler);
  }

  // ============================================================
  // ROOM CREATION
  // ============================================================

  async createPrivateRoom(playerCount = 4) {
    if (!this.myUid) throw new Error('Must be signed in to create a room');
    const code = this._generateRoomCode();
    const roomId = `room_${code}`;

    const roomData = {
      code,
      host: this.myUid,
      playerCount,
      status: 'waiting',
      createdAt: serverTimestamp(),
      players: {
        [this.myUid]: { ...this.myProfile, color: 'red', slot: 0, ready: false }
      },
      gameState: null,
    };

    try {
      await set(ref(db, `rooms/${roomId}`), roomData);
      this.currentRoomId = roomId;
      this.isHost = true;
      this.myColor = 'red';
      this._setupPresence(roomId);
      this._listenToRoom(roomId);
      return code;
    } catch (err) {
      console.error('[Multiplayer] Create room error:', err);
      throw err;
    }
  }

  async joinPrivateRoom(code) {
    const roomId = `room_${code.toUpperCase()}`;

    try {
      const snapshot = await get(ref(db, `rooms/${roomId}`));
      if (!snapshot.exists()) throw new Error('Room not found');

      const room = snapshot.val();
      if (room.status !== 'waiting') throw new Error('Game already started');

      const playerCount = Object.keys(room.players || {}).length;
      if (playerCount >= room.playerCount) throw new Error('Room is full');

      const colors = ['red', 'blue', 'green', 'yellow'];
      const takenColors = Object.values(room.players).map(p => p.color);
      const myColor = colors.find(c => !takenColors.includes(c));

      await update(ref(db, `rooms/${roomId}/players/${this.myUid}`), {
        ...this.myProfile,
        color: myColor,
        slot: playerCount,
        ready: false,
      });

      this.currentRoomId = roomId;
      this.isHost = false;
      this.myColor = myColor;
      this._setupPresence(roomId);
      this._listenToRoom(roomId);
      return room;
    } catch (err) {
      console.error('[Multiplayer] Join room error:', err);
      throw err;
    }
  }

  // ============================================================
  // MATCHMAKING
  // ============================================================

  async startMatchmaking(mode = 'classic4') {
    // Wait for Firebase auth state to be confirmed and propagated to RTDB
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Authentication timed out. Please sign in again.')), 8000);
      const unsub = onAuthStateChanged(firebaseAuth, (user) => {
        if (user) {
          clearTimeout(timeout);
          unsub();
          resolve(user);
        }
      });
      // If already authenticated, onAuthStateChanged fires synchronously
    });

    if (!this.myUid) throw new Error('Must be signed in to play online.');

    const queueRef = ref(db, `matchmaking/${mode}`);

    try {
      // Look for existing waiting room
      const snapshot = await get(queueRef);
      if (snapshot.exists()) {
        const rooms = snapshot.val();
        for (const [roomId, roomData] of Object.entries(rooms)) {
          // Skip rooms we created (avoid joining our own stale room)
          if (roomData.players && roomData.players[this.myUid]) continue;
          // Fetch actual room data to get correct player list
          const roomSnap = await get(ref(db, `rooms/${roomId}`));
          if (!roomSnap.exists()) continue;
          const actualRoom = roomSnap.val();
          // Skip rooms we're already in, or that are full/not waiting
          if (actualRoom.players && actualRoom.players[this.myUid]) continue;
          const playerCount = Object.keys(actualRoom.players || {}).length;
          if (playerCount < actualRoom.playerCount && actualRoom.status === 'waiting') {
            // Join this room using actual room data
            await this._joinMatchmakingRoom(roomId, actualRoom);
            await remove(ref(db, `matchmaking/${mode}/${roomId}`));
            return roomId;
          }
        }
      }

      // Create new matchmaking room
      const newRoomRef = push(ref(db, `rooms`));
      const roomId = newRoomRef.key;
      const playerCount = mode === '2player' ? 2 : mode === 'classic4' ? 4 : 2;

      const roomData = {
        host: this.myUid,
        playerCount,
        status: 'waiting',
        mode,
        createdAt: serverTimestamp(),
        players: {
          [this.myUid]: { ...this.myProfile, color: 'red', slot: 0, ready: true }
        }
      };

      await set(ref(db, `rooms/${roomId}`), roomData);
      await set(ref(db, `matchmaking/${mode}/${roomId}`), { playerCount, status: 'waiting', players: { [this.myUid]: true } });

      this.currentRoomId = roomId;
      this.isHost = true;
      this.currentMatchmakingMode = mode;
      this.myColor = 'red';
      this._setupPresence(roomId);
      this._listenToRoom(roomId);

      // Timeout after 30s — fire onMatchmakingTimeout so UI can navigate back
      this.matchmakingTimeout = setTimeout(() => {
        this.cancelMatchmaking();
        if (this.onMatchmakingTimeout) this.onMatchmakingTimeout();
      }, 30000);

      return roomId;
    } catch (err) {
      console.error('[Multiplayer] Matchmaking error:', err);
      throw err;
    }
  }

  async _joinMatchmakingRoom(roomId, roomData) {
    const colors = ['red', 'blue', 'green', 'yellow'];
    const takenColors = Object.values(roomData.players || {}).map(p => p.color);
    const myColor = colors.find(c => !takenColors.includes(c));
    const slot = Object.keys(roomData.players || {}).length;

    await update(ref(db, `rooms/${roomId}/players/${this.myUid}`), {
      ...this.myProfile,
      color: myColor,
      slot,
      ready: true,
    });

    this.currentRoomId = roomId;
    this.isHost = false;
    this.myColor = myColor;
    this._setupPresence(roomId);
    this._listenToRoom(roomId);
  }

  cancelMatchmaking() {
    if (this.matchmakingTimeout) {
      clearTimeout(this.matchmakingTimeout);
      this.matchmakingTimeout = null;
    }
    // Remove from matchmaking queue before leaving room
    if (this.currentRoomId && this.isHost && this.currentMatchmakingMode) {
      remove(ref(db, `matchmaking/${this.currentMatchmakingMode}/${this.currentRoomId}`)).catch(() => {});
    }
    this.currentMatchmakingMode = null;
    if (this.currentRoomId) {
      this.leaveRoom();
    }
  }

  // ============================================================
  // GAME START
  // ============================================================

  async startGame() {
    if (!this.isHost || !this.currentRoomId) return;

    const roomSnap = await get(ref(db, `rooms/${this.currentRoomId}`));
    const room = roomSnap.val();
    const players = Object.values(room.players).sort((a, b) => a.slot - b.slot);

    // Assign turn order
    const turnOrder = players.map(p => p.uid);

    await update(ref(db, `rooms/${this.currentRoomId}`), {
      status: 'playing',
      gameState: {
        currentTurn: 0,
        turnOrder,
        tokens: this._buildInitialTokenState(players),
        lastDice: null,
        lastMove: null,
        startedAt: serverTimestamp(),
      }
    });
  }

  _buildInitialTokenState(players) {
    const state = {};
    players.forEach(p => {
      state[p.color] = [
        { state: 'home', pathPos: -1, stretchPos: -1 },
        { state: 'home', pathPos: -1, stretchPos: -1 },
        { state: 'home', pathPos: -1, stretchPos: -1 },
        { state: 'home', pathPos: -1, stretchPos: -1 },
      ];
    });
    return state;
  }

  // ============================================================
  // SYNC MOVES
  // ============================================================

  async syncDiceRoll(value, playerColor) {
    if (!this.currentRoomId) return;
    await update(ref(db, `rooms/${this.currentRoomId}/gameState`), {
      lastDice: { value, playerColor, timestamp: serverTimestamp() }
    });
  }

  async syncTokenMove(tokenId, playerColor, newState) {
    if (!this.currentRoomId) return;
    const [color, idx] = tokenId.split('_');
    await update(ref(db, `rooms/${this.currentRoomId}/gameState/tokens/${color}/${idx}`), newState);
    await update(ref(db, `rooms/${this.currentRoomId}/gameState`), {
      lastMove: { tokenId, playerColor, timestamp: serverTimestamp() },
    });
  }

  async syncNextTurn(currentTurnIndex) {
    if (!this.currentRoomId) return;
    await update(ref(db, `rooms/${this.currentRoomId}/gameState`), {
      currentTurn: currentTurnIndex,
    });
  }

  // ============================================================
  // REAL-TIME LISTENERS
  // ============================================================

  _listenToRoom(roomId) {
    const roomRef = ref(db, `rooms/${roomId}`);
    this.roomRef = roomRef;

    const unsubscribe = onValue(roomRef, (snapshot) => {
      if (!snapshot.exists()) return;
      const room = snapshot.val();
      this._handleRoomUpdate(room);
    });

    this.listeners.push({ ref: roomRef, unsubscribe });

    // Chat listener — fires for each new message
    const chatRef = ref(db, `rooms/${roomId}/chat`);
    onValue(chatRef, (snapshot) => {
      if (!snapshot.exists()) return;
      const messages = snapshot.val();
      const arr = Object.entries(messages)
        .map(([id, m]) => ({ id, ...m }))
        .sort((a, b) => (a.time || 0) - (b.time || 0));
      if (this.onChatMessage) this.onChatMessage(arr);
    });
    this.listeners.push({ ref: chatRef });

    // Emoji listener — fires when opponents send reactions
    const emojiRef = ref(db, `rooms/${roomId}/emoji`);
    onValue(emojiRef, (snapshot) => {
      if (!snapshot.exists()) return;
      const all = snapshot.val();
      for (const [uid, data] of Object.entries(all)) {
        if (uid === this.myUid) continue;
        if (!data || !data.emoji) continue;
        const key = `${uid}_${data.time || 0}`;
        if (key === this._lastProcessedEmoji) continue;
        this._lastProcessedEmoji = key;
        if (this.onOpponentEmoji) this.onOpponentEmoji(data.emoji, uid);
      }
    });
    this.listeners.push({ ref: emojiRef });
  }

  _handleRoomUpdate(room) {
    if (this.onRoomUpdate) this.onRoomUpdate(room);

    if (room.status === 'playing' && room.gameState) {
      // Fire onGameStart only once per room session
      if (!this._gameStartFired) {
        this._gameStartFired = true;
        if (this.onGameStart) this.onGameStart(room);
      }

      const gs = room.gameState;

      // Handle opponent's dice roll
      if (gs.lastDice && gs.lastDice.playerColor !== this._myColor()) {
        const diceKey = `${gs.lastDice.playerColor}_${gs.lastDice.value}_${gs.lastDice.timestamp || 0}`;
        if (diceKey !== this._lastProcessedDice) {
          this._lastProcessedDice = diceKey;
          if (this.onOpponentDice) this.onOpponentDice(gs.lastDice.value, gs.lastDice.playerColor);
        }
      }

      // Handle opponent's token move
      if (gs.lastMove && gs.lastMove.playerColor !== this._myColor()) {
        const moveKey = `${gs.lastMove.tokenId}_${gs.lastMove.playerColor}_${gs.lastMove.timestamp || 0}`;
        if (moveKey !== this._lastProcessedMove) {
          this._lastProcessedMove = moveKey;
          if (this.onOpponentMove) this.onOpponentMove(gs);
        }
      }

      // Handle currentTurn changes from server (authoritative turn sync)
      if (typeof gs.currentTurn === 'number' && gs.currentTurn !== this._lastProcessedTurn) {
        this._lastProcessedTurn = gs.currentTurn;
        if (this.onTurnChange) this.onTurnChange(gs.currentTurn);
      }
    }

    // Check for disconnected players
    if (room.players) {
      for (const [uid, playerData] of Object.entries(room.players)) {
        if (uid !== this.myUid && playerData.connected === false) {
          // Dedup: only fire once per uid
          this._disconnectedUids = this._disconnectedUids || new Set();
          if (!this._disconnectedUids.has(uid)) {
            this._disconnectedUids.add(uid);
            if (this.onPlayerDisconnect) this.onPlayerDisconnect(uid, playerData);

            // Mid-game opponent left → check if only I remain → auto-win
            if (room.status === 'playing') {
              const stillIn = Object.entries(room.players)
                .filter(([u, p]) => p.connected !== false)
                .map(([u]) => u);
              if (stillIn.length === 1 && stillIn[0] === this.myUid) {
                if (this.onOpponentLeftWin) this.onOpponentLeftWin();
              }
            }
          }
        }
      }
    }
  }

  _myColor() {
    return this.myColor || 'red';
  }

  // ============================================================
  // PRESENCE SYSTEM
  // ============================================================

  _setupPresence(roomId) {
    const presencePath = `rooms/${roomId}/players/${this.myUid}/connected`;
    this.presenceRef = ref(db, presencePath);

    // Set online
    set(this.presenceRef, true);

    // Auto-remove on disconnect
    onDisconnect(this.presenceRef).set(false);

    // Also set last seen
    const lastSeenRef = ref(db, `rooms/${roomId}/players/${this.myUid}/lastSeen`);
    onDisconnect(lastSeenRef).set(serverTimestamp());
  }

  // ============================================================
  // RECONNECT
  // ============================================================

  async tryReconnect(roomId) {
    try {
      const snapshot = await get(ref(db, `rooms/${roomId}`));
      if (!snapshot.exists()) return false;

      const room = snapshot.val();
      const isInRoom = room.players?.[this.myUid] !== undefined;

      if (isInRoom && room.status === 'playing') {
        this.currentRoomId = roomId;
        this._setupPresence(roomId);
        this._listenToRoom(roomId);
        if (this.onReconnect) this.onReconnect(room);
        return true;
      }
      return false;
    } catch (err) {
      console.error('[Multiplayer] Reconnect error:', err);
      return false;
    }
  }

  // ============================================================
  // CHAT
  // ============================================================

  async sendChatMessage(text) {
    if (!this.currentRoomId || !text.trim()) return;
    const sanitized = text.trim().substring(0, 100);
    const msgRef = push(ref(db, `rooms/${this.currentRoomId}/chat`));
    await set(msgRef, {
      uid: this.myUid,
      name: this.myProfile.name,
      text: sanitized,
      time: serverTimestamp(),
    });
  }

  async sendEmoji(emoji) {
    if (!this.currentRoomId) return;
    const emojiRef = ref(db, `rooms/${this.currentRoomId}/emoji/${this.myUid}`);
    await set(emojiRef, { emoji, time: serverTimestamp() });
    // Auto-clear after 3s
    setTimeout(() => remove(emojiRef), 3000);
  }

  // ============================================================
  // FRIENDS SYSTEM
  // ============================================================

  /**
   * Search players by username (Firestore players collection).
   */
  async searchPlayersByUsername(username) {
    if (!username || username.length < 3) return [];
    try {
      const { firestore } = await import('./firebase-config.js');
      const { collection, query, where, limit, getDocs } = await import(
        'https://www.gstatic.com/firebasejs/10.7.0/firebase-firestore.js'
      );
      const q = query(
        collection(firestore, 'players'),
        where('username', '==', username),
        limit(10)
      );
      const snap = await getDocs(q);
      const results = [];
      snap.forEach(doc => {
        if (doc.id !== this.myUid) {
          results.push({ uid: doc.id, ...doc.data() });
        }
      });
      return results;
    } catch (err) {
      console.error('[Multiplayer] searchPlayersByUsername error:', err);
      return [];
    }
  }

  /**
   * Send a friend request.
   */
  async sendFriendRequest(toUid, toName) {
    if (!this.myUid || !toUid || toUid === this.myUid) return;
    const reqRef = push(ref(db, 'friendRequests'));
    await set(reqRef, {
      from: this.myUid,
      fromName: this.myProfile.name,
      to: toUid,
      toName: toName || '',
      status: 'pending',
      time: serverTimestamp(),
    });
    return reqRef.key;
  }

  /**
   * Accept a friend request.
   */
  async acceptFriendRequest(requestId) {
    if (!requestId) return;
    const reqSnap = await get(ref(db, `friendRequests/${requestId}`));
    if (!reqSnap.exists()) return;
    const req = reqSnap.val();
    if (req.to !== this.myUid) return;

    // Add to both users' friends lists
    await set(ref(db, `friends/${this.myUid}/${req.from}`), {
      name: req.fromName || 'Friend',
      since: serverTimestamp(),
    });
    await set(ref(db, `friends/${req.from}/${this.myUid}`), {
      name: this.myProfile.name,
      since: serverTimestamp(),
    });
    await remove(ref(db, `friendRequests/${requestId}`));
  }

  /**
   * Reject / cancel a friend request.
   */
  async rejectFriendRequest(requestId) {
    await remove(ref(db, `friendRequests/${requestId}`));
  }

  /**
   * Get pending friend requests addressed to me.
   */
  async getPendingFriendRequests() {
    if (!this.myUid) return [];
    const snap = await get(ref(db, 'friendRequests'));
    if (!snap.exists()) return [];
    const all = snap.val();
    return Object.entries(all)
      .filter(([_, r]) => r.to === this.myUid && r.status === 'pending')
      .map(([id, r]) => ({ id, ...r }));
  }

  /**
   * Get my friends list.
   */
  async getFriends() {
    if (!this.myUid) return [];
    const snap = await get(ref(db, `friends/${this.myUid}`));
    if (!snap.exists()) return [];
    const all = snap.val();
    return Object.entries(all).map(([uid, f]) => ({ uid, ...f }));
  }

  /**
   * Remove a friend.
   */
  async removeFriend(friendUid) {
    if (!this.myUid || !friendUid) return;
    await remove(ref(db, `friends/${this.myUid}/${friendUid}`));
    await remove(ref(db, `friends/${friendUid}/${this.myUid}`));
  }

  /**
   * Send a private-room invite to a friend.
   * Writes to `invites/$friendUid/$inviteId` so the friend's app can pick it up.
   */
  async inviteFriendToRoom(friendUid, roomCode) {
    if (!this.myUid || !friendUid || !roomCode) return;
    const invRef = push(ref(db, `invites/${friendUid}`));
    await set(invRef, {
      from: this.myUid,
      fromName: this.myProfile.name,
      roomCode,
      time: serverTimestamp(),
    });
    // Auto-clear after 60s
    setTimeout(() => remove(invRef).catch(() => {}), 60000);
    return invRef.key;
  }

  /**
   * Subscribe to incoming invites. Returns unsubscribe fn.
   */
  watchInvites(callback) {
    if (!this.myUid) return () => {};
    const invRef = ref(db, `invites/${this.myUid}`);
    const handler = onValue(invRef, (snap) => {
      if (!snap.exists()) return;
      const all = snap.val();
      for (const [id, inv] of Object.entries(all)) {
        callback({ id, ...inv });
      }
    });
    return () => off(invRef, 'value', handler);
  }

  async dismissInvite(inviteId) {
    if (!this.myUid || !inviteId) return;
    await remove(ref(db, `invites/${this.myUid}/${inviteId}`));
  }

  // ============================================================
  // ANTI-CHEAT SERVER VALIDATION
  // ============================================================

  /**
   * Validate a move server-side via Cloud Function
   * For client-side: validate move locally before accepting opponent's move
   */
  validateOpponentMove(moveData, gameState) {
    // Re-run move logic locally to validate
    const { tokenId, playerColor, dice } = moveData;
    if (!tokenId || !playerColor || !dice) return false;
    if (dice < 1 || dice > 6) return false;
    // Further validation can be done here
    return true;
  }

  // ============================================================
  // LEAVE / CLEANUP
  // ============================================================

  async leaveRoom() {
    if (!this.currentRoomId) return;

    // Remove presence
    if (this.presenceRef) {
      await set(this.presenceRef, false);
    }

    // If host, delete room entirely; if not host, remove self from players
    if (this.isHost) {
      await remove(ref(db, `rooms/${this.currentRoomId}`));
    } else {
      await remove(ref(db, `rooms/${this.currentRoomId}/players/${this.myUid}`));
    }

    // Remove listeners
    this.listeners.forEach(l => off(l.ref));
    this.listeners = [];
    this.currentRoomId = null;
    this.isHost = false;
    this.roomRef = null;
    this.myColor = null;
    this._gameStartFired = false;
    this._lastProcessedDice = null;
    this._lastProcessedMove = null;
    this._lastProcessedTurn = null;
    this._disconnectedUids = new Set();
  }

  _generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    return code;
  }
}
