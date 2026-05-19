/**
 * Firebase Cloud Functions for LudoLegends
 * Handles server-side logic: leaderboard updates, anti-cheat, match validation
 * Deploy with: firebase deploy --only functions
 */

const functions = require('firebase-functions');
const admin = require('firebase-admin');
admin.initializeApp();

const db = admin.database();
const firestore = admin.firestore();

// ============================================================
// LEADERBOARD UPDATE
// Triggered when player stats change, updates global leaderboard
// ============================================================
exports.updateLeaderboard = functions.firestore
  .document('players/{userId}')
  .onUpdate(async (change, context) => {
    const newData = change.after.data();
    const userId = context.params.userId;

    await firestore.collection('leaderboard').doc(userId).set({
      username: newData.username,
      wins: newData.wins || 0,
      losses: newData.losses || 0,
      level: newData.level || 1,
      gamesPlayed: newData.gamesPlayed || 0,
      avatar: newData.avatar || null,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });

    return null;
  });

// ============================================================
// MATCH RESULT PROCESSOR
// Validates and records match results
// ============================================================
exports.processMatchResult = functions.https.onCall(async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError('unauthenticated', 'Must be authenticated');
  }

  const { roomId, winnerUid } = data;

  if (!roomId || !winnerUid) {
    throw new functions.https.HttpsError('invalid-argument', 'Missing roomId or winnerUid');
  }

  // Validate room exists and is in correct state
  const roomSnap = await db.ref(`rooms/${roomId}`).get();
  if (!roomSnap.exists()) {
    throw new functions.https.HttpsError('not-found', 'Room not found');
  }

  const room = roomSnap.val();
  if (room.status !== 'playing') {
    throw new functions.https.HttpsError('failed-precondition', 'Game not in progress');
  }

  // Validate calling user is in the room
  const players = room.players || {};
  if (!players[context.auth.uid]) {
    throw new functions.https.HttpsError('permission-denied', 'Not in this room');
  }

  // Update room status
  await db.ref(`rooms/${roomId}`).update({
    status: 'finished',
    winner: winnerUid,
    finishedAt: admin.database.ServerValue.TIMESTAMP,
  });

  // Award XP and coins to all players
  const batch = firestore.batch();
  for (const [uid, playerData] of Object.entries(players)) {
    const isWinner = uid === winnerUid;
    const playerRef = firestore.collection('players').doc(uid);
    batch.update(playerRef, {
      gamesPlayed: admin.firestore.FieldValue.increment(1),
      wins: isWinner ? admin.firestore.FieldValue.increment(1) : admin.firestore.FieldValue.increment(0),
      losses: !isWinner ? admin.firestore.FieldValue.increment(1) : admin.firestore.FieldValue.increment(0),
      xp: admin.firestore.FieldValue.increment(isWinner ? 100 : 25),
      coins: admin.firestore.FieldValue.increment(isWinner ? 50 : 10),
    });
  }
  await batch.commit();

  return { success: true };
});

// ============================================================
// ANTI-CHEAT: VALIDATE DICE ROLL
// Called server-side to verify dice values over time
// ============================================================
exports.validateGameIntegrity = functions.database
  .ref('rooms/{roomId}/gameState/lastDice')
  .onWrite(async (change, context) => {
    const dice = change.after.val();
    if (!dice) return null;

    // Ensure dice value is valid
    if (dice.value < 1 || dice.value > 6) {
      console.warn(`[AntiCheat] Invalid dice value ${dice.value} in room ${context.params.roomId}`);
      // Flag room for review
      await db.ref(`rooms/${context.params.roomId}/flags`).push({
        type: 'invalid_dice',
        value: dice.value,
        timestamp: admin.database.ServerValue.TIMESTAMP,
      });
    }

    return null;
  });

// ============================================================
// CLEANUP: Remove old finished/abandoned rooms
// Runs daily to keep database clean
// ============================================================
exports.cleanupOldRooms = functions.pubsub
  .schedule('0 2 * * *') // 2am daily
  .onRun(async () => {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000; // 24 hours ago
    const roomsSnap = await db.ref('rooms').orderByChild('createdAt').endAt(cutoff).get();

    if (!roomsSnap.exists()) return null;

    const deletions = [];
    roomsSnap.forEach(room => {
      const data = room.val();
      if (data.status === 'finished' || data.status === 'abandoned') {
        deletions.push(db.ref(`rooms/${room.key}`).remove());
      }
    });

    await Promise.all(deletions);
    console.log(`[Cleanup] Removed ${deletions.length} old rooms`);
    return null;
  });

// ============================================================
// MATCHMAKING CLEANUP: Remove stale matchmaking entries
// ============================================================
exports.cleanupMatchmaking = functions.pubsub
  .schedule('*/5 * * * *') // Every 5 minutes
  .onRun(async () => {
    const cutoff = Date.now() - 5 * 60 * 1000; // 5 minutes
    const snap = await db.ref('matchmaking').get();
    if (!snap.exists()) return null;

    const updates = {};
    snap.forEach(mode => {
      mode.forEach(entry => {
        if (entry.val().createdAt < cutoff) {
          updates[`matchmaking/${mode.key}/${entry.key}`] = null;
        }
      });
    });

    if (Object.keys(updates).length > 0) {
      await db.ref('/').update(updates);
    }

    return null;
  });
