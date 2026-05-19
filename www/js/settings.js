/**
 * settings.js - Settings Manager
 * Persists user preferences to localStorage and Firebase
 */

export class SettingsManager {
  constructor() {
    this.defaults = {
      theme: 'dark',
      musicVolume: 70,
      sfxVolume: 100,
      vibration: true,
      animations: true,
      language: 'en',
    };
    this.current = { ...this.defaults };
  }

  async load() {
    try {
      const saved = localStorage.getItem('ll_settings');
      if (saved) {
        this.current = { ...this.defaults, ...JSON.parse(saved) };
      }
      // Apply theme immediately
      document.body.className = `theme-${this.current.theme}`;
    } catch (err) {
      console.warn('[Settings] Load error:', err);
    }
  }

  get(key) {
    return this.current[key] !== undefined ? this.current[key] : this.defaults[key];
  }

  set(key, value) {
    this.current[key] = value;
    this._save();
    this._applyImmediate(key, value);
  }

  _save() {
    try {
      localStorage.setItem('ll_settings', JSON.stringify(this.current));
    } catch (err) {
      console.warn('[Settings] Save error:', err);
    }
  }

  _applyImmediate(key, value) {
    if (key === 'theme') {
      document.body.className = `theme-${value}`;
    }
  }

  getAll() {
    return { ...this.current };
  }
}
