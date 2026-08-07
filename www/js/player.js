/**
 * player.js - Player Manager
 * Handles XP, levels, coins, daily rewards, match history
 */

import { firestore } from './firebase-config.js';
import {
  doc, setDoc, updateDoc, increment, arrayUnion, serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.7.0/firebase-firestore.js';

// XP required per level (levels 1-50)
const XP_TABLE = Array.from({ length: 50 }, (_, i) => 100 + i * 75);

export class PlayerManager {
  constructor(authManager) {
    this.auth = authManager;
    this.onProfileUpdate = null;
  }

  get profile() {
    return this.auth.userProfile;
  }

  get uid() {
    return this.auth.currentUser?.uid;
  }

  // ============================================================
  // XP & LEVELS
  // ============================================================

  async addXP(amount) {
    if (!this.uid || !this.profile) return;

    const newXP = (this.profile.xp || 0) + amount;
    let level = this.profile.level || 1;
    let xpLeft = newXP;

    while (level < XP_TABLE.length && xpLeft >= XP_TABLE[level - 1]) {
      xpLeft -= XP_TABLE[level - 1];
      level++;
    }

    const profileRef = doc(firestore, 'players', this.uid);
    await updateDoc(profileRef, { xp: newXP, level });

    this.profile.xp = newXP;
    this.profile.level = level;

    this._updateMenuUI();
    if (this.onProfileUpdate) this.onProfileUpdate(this.profile);
  }

  getXPForCurrentLevel() {
    const level = this.profile?.level || 1;
    return XP_TABLE[Math.min(level - 1, XP_TABLE.length - 1)];
  }

  getXPProgress() {
    if (!this.profile) return 0;
    const levelXP = this.getXPForCurrentLevel();
    const currentXP = this.profile.xp % levelXP;
    return Math.floor((currentXP / levelXP) * 100);
  }

  // ============================================================
  // COINS
  // ============================================================

  async addCoins(amount) {
    if (!this.uid) return;
    const profileRef = doc(firestore, 'players', this.uid);
    await updateDoc(profileRef, { coins: increment(amount) });
    if (this.profile) this.profile.coins = (this.profile.coins || 0) + amount;
    this._updateCoinUI();
  }

  async spendCoins(amount) {
    if (!this.profile) return false;
    if ((this.profile.coins || 0) < amount) return false;

    const profileRef = doc(firestore, 'players', this.uid);
    await updateDoc(profileRef, { coins: increment(-amount) });
    this.profile.coins -= amount;
    this._updateCoinUI();
    return true;
  }

  // ============================================================
  // MATCH STATS
  // ============================================================

  async recordMatchResult(result) {
    if (!this.uid) return;
    const profileRef = doc(firestore, 'players', this.uid);
    const update = {
      gamesPlayed: increment(1),
      matchHistory: arrayUnion({
        result, // 'win' | 'loss'
        date: new Date().toISOString(),
        mode: result.mode,
      })
    };
    if (result.won) update.wins = increment(1);
    else update.losses = increment(1);

    await updateDoc(profileRef, update);
    if (this.profile) {
      this.profile.gamesPlayed = (this.profile.gamesPlayed || 0) + 1;
    }
  }

  // ============================================================
  // DAILY REWARD
  // ============================================================

  _getLocalDateKey(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  _getYesterdayDateKey() {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    return this._getLocalDateKey(yesterday);
  }

  isDailyRewardAvailable() {
    if (!this.profile) return false;
    const today = this._getLocalDateKey();
    const lastClaimDate = this.profile.lastDailyRewardDate
      || (this.profile.lastDailyReward ? this._getLocalDateKey(new Date(this.profile.lastDailyReward)) : null);
    return lastClaimDate !== today;
  }

  async claimDailyReward() {
    if (!this.isDailyRewardAvailable()) return null;

    const today = this._getLocalDateKey();
    const yesterday = this._getYesterdayDateKey();
    const lastClaimDate = this.profile?.lastDailyRewardDate
      || (this.profile?.lastDailyReward ? this._getLocalDateKey(new Date(this.profile.lastDailyReward)) : null);

    // Progressive daily rewards. Keep streak only if player claimed yesterday.
    const previousStreak = this.profile?.dailyStreak || 0;
    const day = lastClaimDate === yesterday ? previousStreak + 1 : 1;
    const coins = Math.min(50 + day * 10, 200);
    const xp = 50 + day * 5;

    const profileRef = doc(firestore, 'players', this.uid);
    await updateDoc(profileRef, {
      lastDailyReward: new Date().toISOString(),
      lastDailyRewardDate: today,
      dailyStreak: day,
      coins: increment(coins),
    });

    if (this.profile) {
      this.profile.lastDailyReward = new Date().toISOString();
      this.profile.lastDailyRewardDate = today;
      this.profile.dailyStreak = day;
      this.profile.coins = (this.profile.coins || 0) + coins;
    }

    await this.addXP(xp);
    this._updateCoinUI();

    return { coins, xp, day };
  }

  // ============================================================
  // FRIENDS
  // ============================================================

  async sendFriendRequest(targetUid) {
    if (!this.uid) return;
    const requestRef = doc(firestore, 'friendRequests', `${this.uid}_${targetUid}`);
    await setDoc(requestRef, {
      from: this.uid,
      to: targetUid,
      fromName: this.profile?.username || 'Player',
      createdAt: serverTimestamp(),
      status: 'pending',
    });
  }

  // ============================================================
  // UI UPDATES
  // ============================================================

  _updateMenuUI() {
    const levelEl = document.getElementById('menu-player-level');
    const xpEl = document.getElementById('menu-xp-fill');
    const nameEl = document.getElementById('menu-player-name');

    if (levelEl && this.profile) levelEl.textContent = `Lv.${this.profile.level}`;
    if (xpEl) xpEl.style.width = `${this.getXPProgress()}%`;
    if (nameEl && this.profile) nameEl.textContent = this.profile.username || 'Player';
  }

  _updateCoinUI() {
    const coinsEl = document.getElementById('menu-coins');
    const shopEl = document.getElementById('shop-coins');
    if (coinsEl && this.profile) coinsEl.textContent = this.profile.coins || 0;
    if (shopEl && this.profile) shopEl.textContent = this.profile.coins || 0;
  }
}
