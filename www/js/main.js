/**
 * main.js - Application Entry Point
 * Bootstraps all modules and initializes the game
 */

import { AuthManager } from './auth.js';
import { GameEngine } from './game-engine.js';
import { MultiplayerManager } from './multiplayer-v2.js';
import { AISystem } from './ai.js';
import { UIManager } from './ui.js';
import { AudioManager } from './audio.js';
import { AdManager } from './ads.js';
import { PlayerManager } from './player.js';
import { AchievementSystem } from './achievements.js';
import { NotificationManager } from './notifications.js';
import { SettingsManager } from './settings.js';

// Global app state
window.App = {
  version: '1.3.2',
  state: 'loading',
  currentGame: null,
  currentScreen: 'loading-screen',
};

/**
 * Main application class
 */
class LudoLegendsApp {
  constructor() {
    this.auth = null;
    this.game = null;
    this.multiplayer = null;
    this.ai = null;
    this.ui = null;
    this.audio = null;
    this.ads = null;
    this.player = null;
    this.achievements = null;
    this.notifications = null;
    this.settings = null;
  }

  async init() {
    try {
      this.updateLoadingProgress(10, 'Initializing settings...');
      this.settings = new SettingsManager();
      await this.settings.load();

      this.updateLoadingProgress(20, 'Loading audio...');
      this.audio = new AudioManager(this.settings);
      await this.audio.init();
      this.setupAppLifecycle();

      this.updateLoadingProgress(35, 'Connecting to server...');
      this.auth = new AuthManager();

      this.updateLoadingProgress(50, 'Loading player data...');
      this.player = new PlayerManager(this.auth);

      this.updateLoadingProgress(60, 'Setting up game engine...');
      this.game = new GameEngine(this.audio, this.settings);

      this.updateLoadingProgress(70, 'Initializing AI...');
      this.ai = new AISystem();

      this.updateLoadingProgress(80, 'Setting up multiplayer...');
      this.multiplayer = new MultiplayerManager(this.auth, this.game);

      this.updateLoadingProgress(85, 'Loading achievements...');
      this.achievements = new AchievementSystem(this.player);

      this.updateLoadingProgress(90, 'Setting up ads...');
      this.ads = new AdManager();
      await this.ads.init();

      this.updateLoadingProgress(95, 'Building UI...');
      this.ui = new UIManager(this);
      this.ui.init();

      this.updateLoadingProgress(98, 'Setting up notifications...');
      this.notifications = new NotificationManager();

      // Set up global presence + invite watcher when user signs in
      this.auth.onAuthChange((user) => {
        if (user) {
          this.multiplayer?.setupGlobalPresence();
          // Watch for incoming friend invites
          this.multiplayer?.watchInvites((invite) => {
            this.ui?._handleIncomingInvite?.(invite);
          });
        }
      });

      this.updateLoadingProgress(100, 'Ready!');

      // Expose to global for cross-module access
      window.App.modules = {
        auth: this.auth,
        game: this.game,
        multiplayer: this.multiplayer,
        ai: this.ai,
        ui: this.ui,
        audio: this.audio,
        ads: this.ads,
        player: this.player,
        achievements: this.achievements,
        settings: this.settings,
      };

      // Small delay to show 100% loading
      await this.delay(400);

      // Attempt auto-login
      await this.auth.tryAutoLogin();

      // Navigate to main menu
      this.ui.showScreen('main-menu');

    } catch (err) {
      console.error('App init error:', err);
      this.updateLoadingProgress(0, 'Error loading game. Please refresh.');
    }
  }

  updateLoadingProgress(pct, text) {
    const bar = document.getElementById('loading-bar');
    const txt = document.getElementById('loading-text');
    if (bar) bar.style.width = pct + '%';
    if (txt) txt.textContent = text;
  }

  delay(ms) {
    return new Promise(r => setTimeout(r, ms));
  }

  setupAppLifecycle() {
    const setActive = (isActive) => {
      if (isActive) this.audio?.resumeFromBackground();
      else this.audio?.pauseForBackground();
    };

    document.addEventListener('visibilitychange', () => setActive(!document.hidden));
    window.addEventListener('pagehide', () => setActive(false));
    window.addEventListener('pageshow', () => setActive(true));

    window.Capacitor?.Plugins?.App?.addListener?.('appStateChange', ({ isActive }) => {
      setActive(isActive);
    });
  }
}

// Start app when DOM is ready
document.addEventListener('DOMContentLoaded', async () => {
  // Generate loading particles
  generateLoadingParticles();

  const app = new LudoLegendsApp();
  window.App.instance = app;
  await app.init();
});

function generateLoadingParticles() {
  const container = document.getElementById('particles-bg');
  if (!container) return;
  for (let i = 0; i < 30; i++) {
    const p = document.createElement('div');
    p.className = 'particle';
    p.style.cssText = `
      left: ${Math.random() * 100}%;
      top: ${Math.random() * 100}%;
      animation-delay: ${Math.random() * 3}s;
      animation-duration: ${3 + Math.random() * 4}s;
      width: ${4 + Math.random() * 8}px;
      height: ${4 + Math.random() * 8}px;
      opacity: ${0.2 + Math.random() * 0.6};
    `;
    container.appendChild(p);
  }
}
