/**
 * auth.js - Firebase Authentication Manager
 * Handles Google Play Games login, Firebase Auth, guest login
 */

import { auth } from './firebase-config.js';
import { firestore } from './firebase-config.js';
import {
  signInAnonymously,
  signInWithPopup,
  signInWithCredential,
  GoogleAuthProvider,
  signOut,
  onAuthStateChanged,
} from 'https://www.gstatic.com/firebasejs/10.7.0/firebase-auth.js';
import {
  doc, getDoc, setDoc, updateDoc, serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.7.0/firebase-firestore.js';

export class AuthManager {
  constructor() {
    this.currentUser = null;
    this.userProfile = null;
    this.authListeners = [];
    this._setupAuthListener();
  }

  _setupAuthListener() {
    onAuthStateChanged(auth, async (user) => {
      this.currentUser = user;
      if (user) {
        await this._loadOrCreateProfile(user);
      } else {
        this.userProfile = null;
      }
      this.authListeners.forEach(cb => cb(user));
    });
  }

  onAuthChange(callback) {
    this.authListeners.push(callback);
  }

  async tryAutoLogin() {
    // Check if we have a stored room to reconnect to
    const savedRoom = localStorage.getItem('ll_room_id');
    if (savedRoom && this.currentUser) {
      const reconnected = await window.App.modules?.multiplayer?.tryReconnect(savedRoom);
      if (!reconnected) localStorage.removeItem('ll_room_id');
    }
    return this.currentUser;
  }

  // ============================================================
  // SIGN IN METHODS
  // ============================================================

  async signInWithGoogle() {
    try {
      if (window.Capacitor?.isNativePlatform()) {
        return await this._signInWithGoogleNative();
      }
      return await this._signInWithGoogleWeb();
    } catch (err) {
      console.error('[Auth] Google sign in error:', err);
      throw err;
    }
  }

  async _signInWithGoogleNative() {
    const { FirebaseAuthentication } = window.Capacitor.Plugins;
    const result = await FirebaseAuthentication.signInWithGoogle();
    const credential = GoogleAuthProvider.credential(result.credential?.idToken);
    const userCredential = await signInWithCredential(auth, credential);
    this.currentUser = userCredential.user;
    return userCredential.user;
  }

  async _signInWithGoogleWeb() {
    const provider = new GoogleAuthProvider();
    provider.addScope('profile');
    provider.addScope('email');
    const result = await signInWithPopup(auth, provider);
    this.currentUser = result.user;
    return result.user;
  }

  async signInAsGuest() {
    try {
      const result = await signInAnonymously(auth);
      this.currentUser = result.user;
      return result.user;
    } catch (err) {
      console.error('[Auth] Guest sign in error:', err);
      throw err;
    }
  }

  async signOutUser() {
    try {
      await signOut(auth);
    } catch (err) {
      console.error('[Auth] Sign out error:', err);
      throw err;
    }
  }

  // ============================================================
  // PLAYER PROFILE
  // ============================================================

  async _loadOrCreateProfile(user) {
    const profileRef = doc(firestore, 'players', user.uid);
    const snap = await getDoc(profileRef);

    if (snap.exists()) {
      this.userProfile = snap.data();
      // If signed in with Google, refresh name/avatar from Google account
      const updates = { lastLogin: serverTimestamp() };
      if (!user.isAnonymous && user.displayName) {
        updates.username = user.displayName;
        updates.avatar = user.photoURL || this.userProfile.avatar;
        this.userProfile.username = user.displayName;
        this.userProfile.avatar = updates.avatar;
      }
      await updateDoc(profileRef, updates);
    } else {
      // Create new profile
      const username = user.displayName || `Player_${user.uid.substring(0, 6)}`;
      const profile = {
        uid: user.uid,
        username,
        email: user.email || null,
        avatar: user.photoURL || null,
        xp: 0,
        level: 1,
        coins: 100, // starting coins
        wins: 0,
        losses: 0,
        gamesPlayed: 0,
        friends: {},
        achievements: {},
        createdAt: serverTimestamp(),
        lastLogin: serverTimestamp(),
        settings: {
          theme: 'dark',
          musicVolume: 70,
          sfxVolume: 100,
          vibration: true,
          animations: true,
        },
        tokenSkin: 'classic',
        diceSkin: 'classic',
        lastDailyReward: null,
        matchHistory: [],
        isGuest: user.isAnonymous,
      };
      await setDoc(profileRef, profile);
      this.userProfile = profile;
    }
    return this.userProfile;
  }

  async updateProfile(data) {
    if (!this.currentUser) return;
    const profileRef = doc(firestore, 'players', this.currentUser.uid);
    await updateDoc(profileRef, data);
    this.userProfile = { ...this.userProfile, ...data };
  }

  async changeUsername(newUsername) {
    if (!newUsername || newUsername.length < 3) throw new Error('Username too short');
    if (newUsername.length > 20) throw new Error('Username too long');
    // Sanitize
    const clean = newUsername.replace(/[^a-zA-Z0-9_]/g, '').substring(0, 20);
    await this.updateProfile({ username: clean });
    return clean;
  }

  isLoggedIn() {
    return !!this.currentUser;
  }

  isGuest() {
    return this.currentUser?.isAnonymous === true;
  }
}
