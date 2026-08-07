/**
 * multiplayer.js - Firebase Realtime Multiplayer Manager
 * Handles room creation, matchmaking, real-time sync, reconnect
 */

import { db, auth as firebaseAuth } from './firebase-config.js';
import {
  ref, set, get, update, onValue, off,
  push, remove, onDisconnect, serverTimestamp, runTransaction
} from 'https://www.gstatic.com/firebasejs/10.7.0/firebase-database.js';
import { onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.7.0/firebase-auth.js';

export class MultiplayerManager {
  constructor(authManager, gameEngine) {
    this.auth = authManager;
    this.game = gameEngine;

    // Firebase Auth identifies an account, not a physical installation. Keep a
    // stable device ID so two phones using the same Google account can still be
    // two different players in a room.
    this.deviceId = localStorage.getItem('ll_device_id');
    if (!this.deviceId) {
      const randomId = globalThis.crypto?.randomUUID?.()
        || `${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
      this.deviceId = `device_${randomId}`;
      localStorage.setItem('ll_device_id', this.deviceId);
    }

    this.currentRoomId = null;
    this.isHost = false;
    this.roomRef = null;
    this.presenceRef = null;
    this.listeners = [];

    this.matchmakingRef = null;
    this.matchmakingTimeout = null;
    this.matchmakingScanInterval = null;

    // Callbacks
    this.onRoomUpdate = null;
    this.onGameStart = null;
    this.onOpponentMove = null;
    this.onOpponentCapture = null;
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
    this._lastProcessedCapture = null;
  }

  get myUid() {
    return this.auth.currentUser?.uid;
  }

  get myPlayerId() {
    return this.myUid ? `${this.myUid}_${this.deviceId}` : null;
  }

  get myProfile() {
    const username = this.auth.userProfile?.username || this.auth.currentUser?.displayName || 'Player';
    const profile = {
      uid: this.myPlayerId,
      authUid: this.myUid,
      name: username,
    };
    const avatar = this.auth.userProfile?.avatar || this.auth.currentUser?.photoURL;
    if (avatar) profile.avatar = avatar;
    return profile;
  }

  _waitForFirebaseAuth(timeoutMs = 8000) {
    return new Promise((resolve, reject) => {
      if (firebaseAuth.currentUser) {
        resolve(firebaseAuth.currentUser);
        return;
      }
      const timeout = setTimeout(() => {
        unsub();
        reject(new Error('Authentication timed out. Please sign in again.'));
      }, timeoutMs);
      const unsub = onAuthStateChanged(firebaseAuth, (user) => {
        if (user) {
          clearTimeout(timeout);
          unsub();
          resolve(user);
        }
      });
    });
  }

  _waitForDatabaseConnection(timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
      const connectedRef = ref(db, '.info/connected');
      let unsubscribe = () => {};
      const timeout = setTimeout(() => {
        unsubscribe();
        reject(new Error('No connection to the game server. Check internet and try again.'));
      }, timeoutMs);

      unsubscribe = onValue(connectedRef, (snapshot) => {
        if (snapshot.val() === true) {
          clearTimeout(timeout);
          unsubscribe();
          resolve(true);
        }
      }, () => {
        clearTimeout(timeout);
        unsubscribe();
        reject(new Error('Could not connect to the game server.'));
      });
    });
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
    await this._waitForFirebaseAuth();
    await this._waitForDatabaseConnection();
    if (!this.myUid) throw new Error('Must be signed in to create a room');
    const code = this._generateRoomCode();
    const roomId = `room_${code}`;

    const roomData = {
      code,
      host: this.myPlayerId,
      playerCount,
      status: 'waiting',
      createdAt: serverTimestamp(),
      players: {
        [this.myPlayerId]: { ...this.myProfile, color: 'red', slot: 0, ready: false }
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
    await this._waitForFirebaseAuth();
    await this._waitForDatabaseConnection();
    if (!this.myUid) throw new Error('Must be signed in to join a room');
    const cleanCode = String(code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cleanCode.length !== 6) throw new Error('Enter the complete 6-character room code');
    const roomId = `room_${cleanCode}`;

    try {
      const roomRef = ref(db, `rooms/${roomId}`);
      // Warm the RTDB cache from the server before starting a transaction.
      // On a fresh installation runTransaction can otherwise receive `null`
      // first and incorrectly abort with "Room not found".
      const initialSnapshot = await get(roomRef);
      if (!initialSnapshot.exists()) throw new Error('Room not found');
      const initialRoom = initialSnapshot.val();
      if (initialRoom.status !== 'waiting') throw new Error('Game already started');

      let failure = 'Room is unavailable';
      const result = await runTransaction(roomRef, (room) => {
        if (!room) { failure = 'Room not found'; return; }
        if (room.status !== 'waiting') { failure = 'Game already started'; return; }
        room.players = room.players || {};
        if (room.players[this.myPlayerId]) return room;
        const playerCount = Object.keys(room.players).length;
        if (playerCount >= room.playerCount) { failure = 'Room is full'; return; }
        const colors = ['red', 'blue', 'green', 'yellow'];
        const takenColors = Object.values(room.players).map(p => p.color);
        const color = colors.find(c => !takenColors.includes(c));
        room.players[this.myPlayerId] = {
          ...this.myProfile,
          color,
          slot: playerCount,
          ready: false,
        };
        return room;
      });
      if (!result.committed) throw new Error(failure);
      const room = result.snapshot.val();
      const myColor = room.players[this.myPlayerId].color;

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

  async _cleanupMatchmakingQueue(mode) {
    const queueRef = ref(db, `matchmaking/${mode}`);
    const snapshot = await get(queueRef);
    if (!snapshot.exists()) return;

    const now = Date.now();
    await Promise.all(Object.entries(snapshot.val() || {}).map(async ([roomId, entry]) => {
      const entryRef = ref(db, `matchmaking/${mode}/${roomId}`);

      // Remove the short-lived singleton format used by an earlier build. It is
      // not compatible with released clients which expect room IDs as keys.
      if (roomId === 'ticket') {
        await remove(entryRef).catch(() => {});
        return;
      }

      const roomSnapshot = await get(ref(db, `rooms/${roomId}`)).catch(() => null);
      const room = roomSnapshot?.exists() ? roomSnapshot.val() : null;
      const players = room?.players || {};
      const hostUid = room?.host || Object.keys(players)[0];
      const host = hostUid ? players[hostUid] : null;
      const createdAt = Number(room?.clientCreatedAt || room?.createdAt || entry?.createdAt || 0);
      const stale = !createdAt || (now - createdAt > 180000);
      // A connected host is authoritative even when the two phone clocks differ.
      const expired = host?.connected !== true
        && stale;
      const invalid = !room
        || room.status !== 'waiting'
        || Object.keys(players).length >= Number(room.playerCount || 2)
        || expired;

      if (invalid) await remove(entryRef).catch(() => {});
    }));
  }

  _roomCreatedAt(room) {
    const createdAt = Number(room?.clientCreatedAt || room?.createdAt || 0);
    return Number.isFinite(createdAt) ? createdAt : 0;
  }

  _isJoinableMatchmakingRoom(roomId, room, mode, playerCount, options = {}) {
    if (!room || room.status !== 'waiting' || room.mode !== mode) return false;
    if (roomId === options.excludeRoomId) return false;

    const players = room.players || {};
    if (players[this.myPlayerId]) return false;
    if (Object.keys(players).length >= Number(room.playerCount || playerCount)) return false;

    const hostUid = room.host || Object.keys(players)[0];
    const host = hostUid ? players[hostUid] : null;
    const createdAt = this._roomCreatedAt(room);
    const ageMs = createdAt ? Date.now() - createdAt : 0;

    // Do not join clearly abandoned rooms, but allow a very fresh room whose
    // presence flag has not arrived yet.
    if (host?.connected === false && ageMs > 10000) return false;
    if (host?.connected !== true && ageMs > 180000) return false;

    if (options.olderThanCreatedAt) {
      const ownCreatedAt = options.olderThanCreatedAt;
      if (createdAt > ownCreatedAt) return false;
      if (createdAt === ownCreatedAt && roomId > options.excludeRoomId) return false;
    }

    return true;
  }

  async _findJoinableMatchmakingRoom(mode, playerCount, options = {}) {
    const snapshot = await get(ref(db, 'rooms'));
    if (!snapshot.exists()) return null;

    const candidates = Object.entries(snapshot.val() || {})
      .filter(([roomId, room]) => this._isJoinableMatchmakingRoom(roomId, room, mode, playerCount, options))
      .sort(([, a], [, b]) => this._roomCreatedAt(a) - this._roomCreatedAt(b));

    return candidates[0]?.[0] || null;
  }

  async _joinOpenMatchmakingRoom(mode, playerCount, options = {}) {
    const roomId = await this._findJoinableMatchmakingRoom(mode, playerCount, options);
    if (!roomId) return null;

    this.currentMatchmakingMode = mode;
    await this._joinMatchmakingRoom(roomId);
    await remove(ref(db, `matchmaking/${mode}/${roomId}`)).catch(() => {});
    return roomId;
  }

  _clearMatchmakingScan() {
    if (this.matchmakingScanInterval) {
      clearInterval(this.matchmakingScanInterval);
      this.matchmakingScanInterval = null;
    }
  }

  _startMatchmakingFallbackScan(mode, playerCount, ownRoomId, ownCreatedAt) {
    this._clearMatchmakingScan();
    this.matchmakingScanInterval = setInterval(async () => {
      if (!this.currentRoomId || !this.isHost || this.currentRoomId !== ownRoomId) return;
      if (this.currentMatchmakingMode !== mode) return;

      try {
        const joinedRoomId = await this._joinOpenMatchmakingRoom(mode, playerCount, {
          excludeRoomId: ownRoomId,
          olderThanCreatedAt: ownCreatedAt,
        });
        if (!joinedRoomId) return;

        this._clearMatchmakingScan();
        await remove(ref(db, `matchmaking/${mode}/${ownRoomId}`)).catch(() => {});
        await remove(ref(db, `rooms/${ownRoomId}`)).catch(() => {});
      } catch (err) {
        console.warn('[Multiplayer] Fallback matchmaking scan failed:', err);
      }
    }, 3000);
  }

  async startMatchmaking(mode = 'classic4') {
    await this._waitForFirebaseAuth();
    await this._waitForDatabaseConnection();

    if (!this.myUid) throw new Error('Must be signed in to play online.');

    // A previous lobby may have been left through the screen back button.
    // Always start a fresh session instead of reusing that room.
    if (this.currentRoomId) {
      await this.leaveRoom().catch((err) => {
        console.warn('[Multiplayer] Previous room cleanup skipped:', err);
      });
    }

    const playerCount = mode === '2player' ? 2 : mode === 'classic4' ? 4 : 2;
    // The old implementation used a second queue tree and a claim transaction.
    // In production that tree could contain orphaned entries, so two phones
    // created different rooms and waited forever. Rooms are now the only source
    // of truth for matchmaking. This also works with a clean Firebase database.
    this._cleanupMatchmakingQueue(mode).catch((err) => {
      console.warn('[Multiplayer] Old queue cleanup skipped:', err);
    });

    for (let attempt = 0; attempt < 3; attempt++) {
      const openRoomId = await this._joinOpenMatchmakingRoom(mode, playerCount).catch((err) => {
        console.warn('[Multiplayer] Open room check failed:', err);
        return null;
      });
      if (openRoomId) return openRoomId;

      const now = Date.now();
      const ownRoomRef = push(ref(db, 'rooms'));
      const ownRoomId = ownRoomRef.key;
      const ownRoomData = {
        host: this.myPlayerId,
        playerCount,
        status: 'waiting',
        mode,
        createdAt: serverTimestamp(),
        clientCreatedAt: now,
        players: {
          [this.myPlayerId]: { ...this.myProfile, color: 'red', slot: 0, ready: true }
        }
      };

      try {
        await set(ownRoomRef, ownRoomData);
        this.currentRoomId = ownRoomId;
        this.isHost = true;
        this.currentMatchmakingMode = mode;
        this.myColor = 'red';
        this.matchmakingRef = null;
        this._setupPresence(ownRoomId);
        this._listenToRoom(ownRoomId);
        this._startMatchmakingFallbackScan(mode, playerCount, ownRoomId, now);

        this.matchmakingTimeout = setTimeout(() => {
          this.cancelMatchmaking();
          if (this.onMatchmakingTimeout) this.onMatchmakingTimeout();
        }, 120000);
        return ownRoomId;
      } catch (err) {
        await remove(ownRoomRef).catch(() => {});
        if (attempt === 2) {
          console.error('[Multiplayer] Matchmaking error:', err);
          throw err;
        }
      }
    }

    throw new Error('Could not create a matchmaking room. Please try again.');
  }

  async startMatchmakingOld(mode = 'classic4') {
    // Wait for Firebase auth state to be confirmed and propagated to RTDB
    await this._waitForFirebaseAuth();

    if (!this.myUid) throw new Error('Must be signed in to play online.');

    const queueRef = ref(db, `matchmaking/${mode}`);
    const now = Date.now();

    try {
      // Look for existing waiting room
      const snapshot = await get(queueRef);
      if (snapshot.exists()) {
        const rooms = snapshot.val();
        for (const [roomId, roomData] of Object.entries(rooms)) {
          const isStale = roomData.createdAt && (now - roomData.createdAt > 120000);
          if (isStale) {
            await remove(ref(db, `matchmaking/${mode}/${roomId}`)).catch(() => {});
            continue;
          }

          // Skip rooms we created (avoid joining our own stale room)
          if (roomData.players && roomData.players[this.myPlayerId]) continue;
          // Fetch actual room data to get correct player list
          const roomSnap = await get(ref(db, `rooms/${roomId}`));
          if (!roomSnap.exists()) {
            await remove(ref(db, `matchmaking/${mode}/${roomId}`)).catch(() => {});
            continue;
          }
          const actualRoom = roomSnap.val();
          // Skip rooms we're already in, or that are full/not waiting
          if (actualRoom.players && actualRoom.players[this.myPlayerId]) continue;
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
        host: this.myPlayerId,
        playerCount,
        status: 'waiting',
        mode,
        createdAt: serverTimestamp(),
        players: {
          [this.myPlayerId]: { ...this.myProfile, color: 'red', slot: 0, ready: true }
        }
      };

      await set(ref(db, `rooms/${roomId}`), roomData);
      await set(ref(db, `matchmaking/${mode}/${roomId}`), {
        playerCount,
        status: 'waiting',
        createdAt: now,
        players: { [this.myPlayerId]: true }
      });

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
    const roomRef = ref(db, `rooms/${roomId}`);
    // A server read is required on a new phone before the transaction. Without
    // it, the first local transaction value can be null and matchmaking aborts.
    const initialSnapshot = await get(roomRef);
    if (!initialSnapshot.exists() || initialSnapshot.val().status !== 'waiting') {
      throw new Error('Matchmaking room is no longer available');
    }

    let myColor = null;
    const result = await runTransaction(roomRef, (room) => {
      if (!room || room.status !== 'waiting') return;
      room.players = room.players || {};
      if (room.players[this.myPlayerId]) {
        myColor = room.players[this.myPlayerId].color;
        return room;
      }
      const slot = Object.keys(room.players).length;
      if (slot >= room.playerCount) return;
      const colors = ['red', 'blue', 'green', 'yellow'];
      const takenColors = Object.values(room.players).map(p => p.color);
      myColor = colors.find(c => !takenColors.includes(c));
      room.players[this.myPlayerId] = { ...this.myProfile, color: myColor, slot, ready: true };
      return room;
    });
    if (!result.committed || !myColor) throw new Error('Matchmaking room is no longer available');
    const joinedRoom = result.snapshot.val();

    this.currentRoomId = roomId;
    this.isHost = false;
    this.currentMatchmakingMode = joinedRoom.mode || this.currentMatchmakingMode;
    this.myColor = myColor;
    this._setupPresence(roomId);
    this._listenToRoom(roomId);

    const joinedCount = Object.keys(joinedRoom.players || {}).length;
    if (joinedCount >= joinedRoom.playerCount) {
      await this.startGame();
    }
  }

  cancelMatchmaking() {
    this._clearMatchmakingScan();
    if (this.matchmakingTimeout) {
      clearTimeout(this.matchmakingTimeout);
      this.matchmakingTimeout = null;
    }
    // Remove from matchmaking queue before leaving room
    if (this.currentRoomId && this.isHost && this.currentMatchmakingMode) {
      remove(ref(db, `matchmaking/${this.currentMatchmakingMode}/${this.currentRoomId}`)).catch(() => {});
    }
    this.matchmakingRef = null;
    this.currentMatchmakingMode = null;
    if (this.currentRoomId) {
      this.leaveRoom();
    }
  }

  // ============================================================
  // GAME START
  // ============================================================

  async startGame() {
    if (!this.currentRoomId) return;

    const roomSnap = await get(ref(db, `rooms/${this.currentRoomId}`));
    if (!roomSnap.exists()) throw new Error('Room not found');
    const room = roomSnap.val();
    if (room.status === 'playing') return;
    const isMatchmakingRoom = !!room.mode;
    if (!this.isHost && !isMatchmakingRoom) {
      throw new Error('Only the room creator can start this game.');
    }

    const players = Object.values(room.players).sort((a, b) => a.slot - b.slot);
    if (isMatchmakingRoom && players.length < room.playerCount) {
      throw new Error('Waiting for another player...');
    }
    if (!isMatchmakingRoom && players.length < 2) {
      throw new Error('At least 2 players must join before starting.');
    }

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

    if (this.matchmakingTimeout) {
      clearTimeout(this.matchmakingTimeout);
      this.matchmakingTimeout = null;
    }
    this._clearMatchmakingScan();
    if (isMatchmakingRoom && this.currentMatchmakingMode) {
      await remove(ref(db, `matchmaking/${this.currentMatchmakingMode}/${this.currentRoomId}`)).catch(() => {});
      this.matchmakingRef = null;
    }
  }

  async getCurrentRoom() {
    if (!this.currentRoomId) return null;
    const snap = await get(ref(db, `rooms/${this.currentRoomId}`));
    return snap.exists() ? snap.val() : null;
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

  async syncCapturedToken(tokenId, capturedByColor) {
    if (!this.currentRoomId) return;
    const [color, idx] = tokenId.split('_');
    const gameStateRef = ref(db, `rooms/${this.currentRoomId}/gameState`);
    await update(gameStateRef, {
      [`tokens/${color}/${idx}/state`]: 'home',
      [`tokens/${color}/${idx}/pathPos`]: -1,
      [`tokens/${color}/${idx}/stretchPos`]: -1,
      lastCapture: { tokenId, capturedByColor, timestamp: serverTimestamp() },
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
        if (uid === this.myPlayerId) continue;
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
      if (this.matchmakingTimeout) {
        clearTimeout(this.matchmakingTimeout);
        this.matchmakingTimeout = null;
      }
      this._clearMatchmakingScan();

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

      if (gs.lastCapture && gs.lastCapture.capturedByColor !== this._myColor()) {
        const captureKey = `${gs.lastCapture.tokenId}_${gs.lastCapture.timestamp || 0}`;
        if (captureKey !== this._lastProcessedCapture) {
          this._lastProcessedCapture = captureKey;
          if (this.onOpponentCapture) this.onOpponentCapture(gs.lastCapture.tokenId);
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
        if (uid !== this.myPlayerId && playerData.connected === false) {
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
              if (stillIn.length === 1 && stillIn[0] === this.myPlayerId) {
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
    const presencePath = `rooms/${roomId}/players/${this.myPlayerId}/connected`;
    this.presenceRef = ref(db, presencePath);

    // Set online
    set(this.presenceRef, true);

    // Auto-remove on disconnect
    onDisconnect(this.presenceRef).set(false);

    // Also set last seen
    const lastSeenRef = ref(db, `rooms/${roomId}/players/${this.myPlayerId}/lastSeen`);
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
      const isInRoom = room.players?.[this.myPlayerId] !== undefined;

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
    const emojiRef = ref(db, `rooms/${this.currentRoomId}/emoji/${this.myPlayerId}`);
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
    this._clearMatchmakingScan();

    // Remove presence
    if (this.presenceRef) {
      await set(this.presenceRef, false);
    }

    // If host, delete room entirely; if not host, remove self from players
    if (this.isHost) {
      await remove(ref(db, `rooms/${this.currentRoomId}`));
    } else {
      await remove(ref(db, `rooms/${this.currentRoomId}/players/${this.myPlayerId}`));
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
    this._lastProcessedCapture = null;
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
