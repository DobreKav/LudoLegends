/**
 * audio.js - Audio Manager
 * Handles background music, sound effects, volume control
 */

export class AudioManager {
  constructor(settingsManager) {
    this.settings = settingsManager;
    this.musicVolume = 0.7;
    this.sfxVolume = 1.0;
    this.isMuted = false;
    this.currentMusic = null;
    this.sounds = {};
    this.musicTracks = {};
    this.audioContext = null;
    this.enabled = true;
    this.isBackgrounded = false;
    this.wasMusicPlayingBeforeBackground = false;
    this.currentMusicName = null;
  }

  async init() {
    try {
      this.musicVolume = (this.settings?.get('musicVolume') || 70) / 100;
      this.sfxVolume = (this.settings?.get('sfxVolume') || 100) / 100;

      // Try to create AudioContext
      window.AudioContext = window.AudioContext || window.webkitAudioContext;
      if (window.AudioContext) {
        this.audioContext = new AudioContext();
      }

      // Preload sounds using Web Audio API or HTMLAudio fallback
      await this._preloadSounds();
    } catch (err) {
      console.warn('[Audio] Init failed, audio disabled:', err);
      this.enabled = false;
    }
  }

  async _preloadSounds() {
    const soundDefs = {
      'tap':        this._generateTone(800, 0.05, 'sine'),
      'dice':       this._generateRollSound(),
      'token-move': this._generateTone(600, 0.1, 'square'),
      'capture':    this._generateTone(300, 0.2, 'sawtooth'),
      'token-home': this._generateTone(1200, 0.15, 'sine'),
      'six':        this._generateTone(900, 0.12, 'triangle'),
      'win':        this._generateWinSound(),
      'lose':       this._generateTone(200, 0.3, 'sawtooth'),
      'tick':       this._generateTone(1000, 0.03, 'square'),
    };
    this.sounds = soundDefs;
  }

  _generateTone(freq, duration, type = 'sine') {
    return { freq, duration, type };
  }

  _generateRollSound() {
    return { freq: 400, duration: 0.3, type: 'noise' };
  }

  _generateWinSound() {
    return { freq: [523, 659, 784, 1047], duration: 0.8, type: 'sine' };
  }

  play(soundName) {
    if (!this.enabled || this.isBackgrounded || !this.audioContext || this.sfxVolume === 0) return;
    try {
      // Resume context if suspended (mobile requirement)
      if (this.audioContext.state === 'suspended') {
        this.audioContext.resume();
      }

      const sound = this.sounds[soundName];
      if (!sound) return;

      if (Array.isArray(sound.freq)) {
        // Chord/melody
        sound.freq.forEach((f, i) => {
          setTimeout(() => this._playTone(f, sound.duration / sound.freq.length, sound.type), i * 100);
        });
      } else {
        this._playTone(sound.freq, sound.duration, sound.type);
      }
    } catch (err) {
      // Silent fail
    }
  }

  _playTone(freq, duration, type, volume = this.sfxVolume * 0.3) {
    if (!this.audioContext) return;
    const oscillator = this.audioContext.createOscillator();
    const gainNode = this.audioContext.createGain();

    oscillator.connect(gainNode);
    gainNode.connect(this.audioContext.destination);

    oscillator.type = type === 'noise' ? 'sawtooth' : type;
    oscillator.frequency.setValueAtTime(freq, this.audioContext.currentTime);

    gainNode.gain.setValueAtTime(Math.max(0.001, volume), this.audioContext.currentTime);
    gainNode.gain.exponentialRampToValueAtTime(0.001, this.audioContext.currentTime + duration);

    oscillator.start(this.audioContext.currentTime);
    oscillator.stop(this.audioContext.currentTime + duration);
  }

  playMusic(trackName) {
    // Background music via oscillator or audio file
    // In production, load actual MP3/OGG files
    this._stopCurrentMusic();
    this.currentMusicName = trackName;

    if (!this.enabled || this.isBackgrounded || this.musicVolume === 0) return;

    // Generate a bright, playful loop that fits a casual board game.
    this._startAmbientMusic(trackName);
  }

  _startAmbientMusic(trackName) {
    if (!this.audioContext) return;
    const melody = trackName === 'menu'
      ? [523, 659, 784, 659, 698, 880, 784, 659]
      : [392, 494, 587, 659, 587, 494, 440, 523];

    let step = 0;
    const playNote = () => {
      if (!this.currentMusicActive) return;
      const accent = step % 4 === 0 ? 1.15 : 0.9;
      this._playTone(
        melody[step % melody.length],
        0.22,
        step % 2 === 0 ? 'triangle' : 'sine',
        this.musicVolume * 0.11 * accent,
      );
      step++;
      this.currentMusicTimer = setTimeout(playNote, 285);
    };
    this.currentMusicActive = true;
    playNote();
  }

  _stopCurrentMusic() {
    this.currentMusicActive = false;
    if (this.currentMusicTimer) {
      clearTimeout(this.currentMusicTimer);
      this.currentMusicTimer = null;
    }
  }

  stopMusic() {
    this._stopCurrentMusic();
    this.currentMusicName = null;
  }

  pauseForBackground() {
    if (this.isBackgrounded) return;
    this.isBackgrounded = true;
    this.wasMusicPlayingBeforeBackground = Boolean(this.currentMusicActive && this.currentMusicName);
    this._stopCurrentMusic();
    this.audioContext?.suspend?.().catch(() => {});
  }

  resumeFromBackground() {
    if (!this.isBackgrounded) return;
    this.isBackgrounded = false;
    this.audioContext?.resume?.().catch(() => {});
    if (this.wasMusicPlayingBeforeBackground && this.currentMusicName && this.musicVolume > 0) {
      this._startAmbientMusic(this.currentMusicName);
    }
    this.wasMusicPlayingBeforeBackground = false;
  }

  setMusicVolume(vol) {
    this.musicVolume = Math.max(0, Math.min(1, vol));
  }

  setSFXVolume(vol) {
    this.sfxVolume = Math.max(0, Math.min(1, vol));
  }

  resumeContext() {
    if (this.audioContext?.state === 'suspended') {
      this.audioContext.resume();
    }
  }
}
