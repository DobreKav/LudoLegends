/**
 * multiplayer-v2.js
 *
 * A clean room protocol for online play.  It deliberately uses a separate
 * Realtime Database namespace (`lobbiesV2`) so it can never read or join a
 * stale room made by older app versions.
 */

import { MultiplayerManager as LegacyMultiplayerManager } from './multiplayer.js';
import { db, auth as firebaseAuth } from './firebase-config.js';
import {
  ref, set, get, update, onValue, off, push, remove,
  onDisconnect, serverTimestamp, runTransaction
} from 'https://www.gstatic.com/firebasejs/10.7.0/firebase-database.js';
import { onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.7.0/firebase-auth.js';

const ROOT = 'lobbiesV2/rooms';
const COLORS = ['red', 'blue', 'green', 'yellow'];
const QUICK_ROOM_TTL_MS = 120000;

export class MultiplayerManager extends LegacyMultiplayerManager {
  constructor(authManager, gameEngine) {
    super(authManager, gameEngine);
    this.quickScanTimer = null;
    this.matchmakingTimeout = null;
    this.currentMatchmakingMode = null;
  }

  // Online play always uses anonymous Firebase identities.  Unlike a Google
  // account, every phone gets a different UID, which also lets the database
  // rules safely verify the owner of a player slot.
  get myPlayerId() {
    return this.myUid;
  }

  _roomRef(roomId = this.currentRoomId) {
    return ref(db, `${ROOT}/${roomId}`);
  }

  async _waitUntilReady(timeoutMs = 10000) {
    if (!firebaseAuth.currentUser) {
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          unsubscribe();
          reject(new Error('Could not sign in to the game server.'));
        }, timeoutMs);
        const unsubscribe = onAuthStateChanged(firebaseAuth, (user) => {
          if (!user) return;
          clearTimeout(timeout);
          unsubscribe();
          resolve(user);
        });
      });
    }
    await this._waitForDatabaseConnection(timeoutMs);
    if (!this.myUid) throw new Error('Could not sign in to the game server.');
  }

  _player(color, slot, ready = true) {
    return {
      ...this.myProfile,
      color,
      slot,
      ready,
      connected: true,
      joinedAt: Date.now(),
    };
  }

  _clearQuickSearch() {
    if (this.quickScanTimer) {
      clearInterval(this.quickScanTimer);
      this.quickScanTimer = null;
    }
    if (this.matchmakingTimeout) {
      clearTimeout(this.matchmakingTimeout);
      this.matchmakingTimeout = null;
    }
  }

  _resetRoomState() {
    this._clearQuickSearch();
    this.listeners.forEach(({ ref: target }) => off(target));
    this.listeners = [];
    this.currentRoomId = null;
    this.currentMatchmakingMode = null;
    this.isHost = false;
    this.roomRef = null;
    this.presenceRef = null;
    this.myColor = null;
    this._gameStartFired = false;
    this._lastProcessedDice = null;
    this._lastProcessedMove = null;
    this._lastProcessedCapture = null;
    this._lastProcessedTurn = null;
    this._lastProcessedEmoji = null;
    this._disconnectedUids = new Set();
  }

  async _activateRoom(roomId, isHost, color, mode = null) {
    this.currentRoomId = roomId;
    this.isHost = isHost;
    this.myColor = color;
    this.currentMatchmakingMode = mode;
    this._setupPresence(roomId);
    this._listenToRoom(roomId);
  }

  // ------------------------------------------------------------
  // Private rooms: each code is the room ID, so there is no second index
  // that can become out of sync with the actual room.
  // ------------------------------------------------------------

  async createPrivateRoom(playerCount = 4) {
    await this._waitUntilReady();
    if (this.currentRoomId) await this.leaveRoom();

    for (let attempt = 0; attempt < 8; attempt++) {
      const code = this._generateRoomCode();
      const roomId = `private_${code}`;
      const createdAt = Date.now();
      const room = {
        protocol: 2,
        type: 'private',
        code,
        host: this.myPlayerId,
        hostAuthUid: this.myUid,
        playerCount: Math.max(2, Math.min(4, Number(playerCount) || 4)),
        status: 'waiting',
        createdAt,
        expiresAt: createdAt + (30 * 60 * 1000),
        players: { [this.myPlayerId]: this._player('red', 0, false) },
        gameState: null,
      };

      const result = await runTransaction(this._roomRef(roomId), (existing) => {
        if (existing) return;
        return room;
      });
      if (!result.committed) continue;

      await this._activateRoom(roomId, true, 'red');
      return code;
    }
    throw new Error('Could not create a unique room. Please try again.');
  }

  async joinPrivateRoom(code) {
    await this._waitUntilReady();
    const cleanCode = String(code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cleanCode.length !== 6) throw new Error('Enter the complete 6-character room code.');
    if (this.currentRoomId) await this.leaveRoom();
    return this._joinWaitingRoom(`private_${cleanCode}`);
  }

  // ------------------------------------------------------------
  // Quick Play: rooms are the only data structure.  Every phone scans the
  // same short-lived waiting rooms and claims one with one transaction.
  // ------------------------------------------------------------

  async startMatchmaking(mode = '2player') {
    await this._waitUntilReady();
    if (this.currentRoomId) await this.leaveRoom();

    const normalizedMode = mode === '2v2' ? '2v2' : '2player';
    const candidate = await this._findQuickRoom(normalizedMode);
    if (candidate && await this._joinWaitingRoom(candidate, normalizedMode, true)) {
      return candidate;
    }

    const roomRef = push(ref(db, ROOT));
    const roomId = roomRef.key;
    const createdAt = Date.now();
    const room = {
      protocol: 2,
      type: 'quick',
      mode: normalizedMode,
      host: this.myPlayerId,
      hostAuthUid: this.myUid,
      playerCount: 2,
      status: 'waiting',
      createdAt,
      expiresAt: createdAt + QUICK_ROOM_TTL_MS,
      players: { [this.myPlayerId]: this._player('red', 0, true) },
      gameState: null,
    };

    await set(roomRef, room);
    await this._activateRoom(roomId, true, 'red', normalizedMode);
    this._startQuickScan(normalizedMode, roomId, createdAt);
    this.matchmakingTimeout = setTimeout(() => {
      this.cancelMatchmaking();
      this.onMatchmakingTimeout?.();
    }, QUICK_ROOM_TTL_MS);
    return roomId;
  }

  async _findQuickRoom(mode, ownRoomId = null, ownCreatedAt = null) {
    const snapshot = await get(ref(db, ROOT));
    if (!snapshot.exists()) return null;

    const now = Date.now();
    const candidates = Object.entries(snapshot.val() || {})
      .filter(([id, room]) => {
        const players = room?.players || {};
        if (id === ownRoomId || room?.protocol !== 2 || room?.type !== 'quick') return false;
        if (room.mode !== mode || room.status !== 'waiting') return false;
        if (room.expiresAt && Number(room.expiresAt) <= now) return false;
        if (players[this.myPlayerId] || Object.keys(players).length >= Number(room.playerCount || 2)) return false;
        if (ownCreatedAt && (Number(room.createdAt) > ownCreatedAt
          || (Number(room.createdAt) === ownCreatedAt && id > ownRoomId))) return false;
        return true;
      })
      .sort(([idA, a], [idB, b]) => Number(a.createdAt) - Number(b.createdAt) || idA.localeCompare(idB));
    return candidates[0]?.[0] || null;
  }

  _startQuickScan(mode, ownRoomId, ownCreatedAt) {
    this._clearQuickSearch();
    this.quickScanTimer = setInterval(async () => {
      if (this.currentRoomId !== ownRoomId || !this.isHost) return;
      try {
        const candidate = await this._findQuickRoom(mode, ownRoomId, ownCreatedAt);
        if (!candidate) return;
        await remove(this._roomRef(ownRoomId));
        this._resetRoomState();
        await this._joinWaitingRoom(candidate, mode, true);
      } catch (error) {
        console.warn('[Multiplayer v2] Quick Play scan failed:', error);
      }
    }, 1200);
  }

  async _joinWaitingRoom(roomId, mode = null, quickPlay = false) {
    let failure = 'Room is no longer available.';
    const result = await runTransaction(this._roomRef(roomId), (room) => {
      if (!room || room.protocol !== 2) {
        failure = 'Room not found.';
        return;
      }
      if (room.status !== 'waiting') {
        failure = 'Game already started.';
        return;
      }
      if (room.expiresAt && Number(room.expiresAt) <= Date.now()) {
        failure = 'Room code expired.';
        return;
      }
      room.players = room.players || {};
      if (room.players[this.myPlayerId]) return room;
      const slot = Object.keys(room.players).length;
      if (slot >= Number(room.playerCount || 2)) {
        failure = 'Room is full.';
        return;
      }
      const color = COLORS.find((item) => !Object.values(room.players).some((player) => player.color === item));
      if (!color) {
        failure = 'Room is full.';
        return;
      }
      room.players[this.myPlayerId] = this._player(color, slot, true);
      return room;
    });

    if (!result.committed) {
      if (quickPlay) return false;
      throw new Error(failure);
    }

    const room = result.snapshot.val();
    const me = room?.players?.[this.myPlayerId];
    if (!me) {
      if (quickPlay) return false;
      throw new Error('Could not join the room.');
    }
    await this._activateRoom(roomId, room.host === this.myPlayerId, me.color, mode || room.mode || null);
    return quickPlay ? true : room;
  }

  cancelMatchmaking() {
    this.leaveRoom().catch((error) => console.warn('[Multiplayer v2] Cancel failed:', error));
  }

  // ------------------------------------------------------------
  // Game synchronisation in the new namespace.
  // ------------------------------------------------------------

  async startGame() {
    if (!this.currentRoomId || !this.isHost) return;
    const roomRef = this._roomRef();
    let failure = null;
    const result = await runTransaction(roomRef, (room) => {
      if (!room) {
        failure = 'Room not found.';
        return;
      }
      if (room.status === 'playing') return room;
      if (room.status !== 'waiting') {
        failure = 'Room is unavailable.';
        return;
      }
      const players = Object.values(room.players || {}).sort((a, b) => a.slot - b.slot);
      if (players.length < 2) {
        failure = 'Waiting for another player...';
        return;
      }
      room.status = 'playing';
      room.gameState = {
        currentTurn: 0,
        turnOrder: players.map((player) => player.uid),
        tokens: this._buildInitialTokenState(players),
        lastDice: null,
        lastMove: null,
        lastCapture: null,
        startedAt: serverTimestamp(),
      };
      return room;
    });
    if (!result.committed && failure) throw new Error(failure);
    this._clearQuickSearch();
  }

  async getCurrentRoom() {
    if (!this.currentRoomId) return null;
    const snapshot = await get(this._roomRef());
    return snapshot.exists() ? snapshot.val() : null;
  }

  async syncDiceRoll(value, playerColor) {
    if (!this.currentRoomId) return;
    await update(ref(db, `${ROOT}/${this.currentRoomId}/gameState`), {
      lastDice: { value, playerColor, timestamp: serverTimestamp() },
    });
  }

  async syncTokenMove(tokenId, playerColor, newState) {
    if (!this.currentRoomId) return;
    const [color, index] = tokenId.split('_');
    await update(ref(db, `${ROOT}/${this.currentRoomId}/gameState`), {
      [`tokens/${color}/${index}`]: newState,
      lastMove: { tokenId, playerColor, timestamp: serverTimestamp() },
    });
  }

  async syncCapturedToken(tokenId, capturedByColor) {
    if (!this.currentRoomId) return;
    const [color, index] = tokenId.split('_');
    await update(ref(db, `${ROOT}/${this.currentRoomId}/gameState`), {
      [`tokens/${color}/${index}/state`]: 'home',
      [`tokens/${color}/${index}/pathPos`]: -1,
      [`tokens/${color}/${index}/stretchPos`]: -1,
      lastCapture: { tokenId, capturedByColor, timestamp: serverTimestamp() },
    });
  }

  async syncNextTurn(currentTurnIndex) {
    if (!this.currentRoomId) return;
    await update(ref(db, `${ROOT}/${this.currentRoomId}/gameState`), { currentTurn: currentTurnIndex });
  }

  _listenToRoom(roomId) {
    this.listeners.forEach(({ ref: target }) => off(target));
    this.listeners = [];
    const roomRef = this._roomRef(roomId);
    this.roomRef = roomRef;
    const unsubscribe = onValue(roomRef, (snapshot) => {
      if (!snapshot.exists()) return;
      this._handleRoomUpdate(snapshot.val());
    }, (error) => console.warn('[Multiplayer v2] Room listener failed:', error));
    this.listeners.push({ ref: roomRef, unsubscribe });

    const chatRef = ref(db, `${ROOT}/${roomId}/chat`);
    onValue(chatRef, (snapshot) => {
      if (!snapshot.exists()) return;
      const messages = Object.entries(snapshot.val() || {})
        .map(([id, message]) => ({ id, ...message }))
        .sort((a, b) => (a.time || 0) - (b.time || 0));
      this.onChatMessage?.(messages);
    });
    this.listeners.push({ ref: chatRef });

    const emojiRef = ref(db, `${ROOT}/${roomId}/emoji`);
    onValue(emojiRef, (snapshot) => {
      if (!snapshot.exists()) return;
      for (const [uid, data] of Object.entries(snapshot.val() || {})) {
        if (uid === this.myPlayerId || !data?.emoji) continue;
        const key = `${uid}_${data.time || 0}`;
        if (key === this._lastProcessedEmoji) continue;
        this._lastProcessedEmoji = key;
        this.onOpponentEmoji?.(data.emoji, uid);
      }
    });
    this.listeners.push({ ref: emojiRef });
  }

  _setupPresence(roomId) {
    this.presenceRef = ref(db, `${ROOT}/${roomId}/players/${this.myPlayerId}/connected`);
    set(this.presenceRef, true).catch((error) => console.warn('[Multiplayer v2] Presence failed:', error));
    onDisconnect(this.presenceRef).set(false).catch((error) => console.warn('[Multiplayer v2] Disconnect presence failed:', error));
  }

  async tryReconnect(roomId) {
    const snapshot = await get(this._roomRef(roomId)).catch(() => null);
    const room = snapshot?.exists() ? snapshot.val() : null;
    const me = room?.players?.[this.myPlayerId];
    if (!room || !me || room.status !== 'playing') return false;
    await this._activateRoom(roomId, room.host === this.myPlayerId, me.color, room.mode || null);
    this.onReconnect?.(room);
    return true;
  }

  async sendChatMessage(text) {
    if (!this.currentRoomId || !text?.trim()) return;
    const messageRef = push(ref(db, `${ROOT}/${this.currentRoomId}/chat`));
    await set(messageRef, {
      uid: this.myPlayerId,
      name: this.myProfile.name,
      text: text.trim().slice(0, 100),
      time: serverTimestamp(),
    });
  }

  async sendEmoji(emoji) {
    if (!this.currentRoomId) return;
    const emojiRef = ref(db, `${ROOT}/${this.currentRoomId}/emoji/${this.myPlayerId}`);
    await set(emojiRef, { emoji, time: serverTimestamp() });
    setTimeout(() => remove(emojiRef).catch(() => {}), 3000);
  }

  async leaveRoom() {
    if (!this.currentRoomId) {
      this._resetRoomState();
      return;
    }
    const roomId = this.currentRoomId;
    const wasHost = this.isHost;
    try {
      if (this.presenceRef) await set(this.presenceRef, false);
      if (wasHost) await remove(this._roomRef(roomId));
      else await remove(ref(db, `${ROOT}/${roomId}/players/${this.myPlayerId}`));
    } finally {
      this._resetRoomState();
    }
  }
}
