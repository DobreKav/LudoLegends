/**
 * ads.js - AdMob Integration Manager
 * Rewarded ads, banner ads, interstitial ads (user-friendly)
 * Uses Capacitor AdMob plugin for Android
 */

export class AdManager {
  constructor() {
    this.initialized = false;
    this.bannerShown = false;
    this.interstitialReady = false;
    this.interstitialShowing = false;

    // AdMob Ad Unit IDs — replace with real IDs from AdMob console
    this.adUnits = {
      banner:       'ca-app-pub-6712618117141930/1086778545',
      interstitial: 'ca-app-pub-6712618117141930/7266008231',
      rewarded:     'ca-app-pub-6712618117141930/3981369344',
    };

    // Test Ad IDs (use these during development)
    this.testAdUnits = {
      banner:       'ca-app-pub-3940256099942544/6300978111',
      interstitial: 'ca-app-pub-3940256099942544/1033173712',
      rewarded:     'ca-app-pub-3940256099942544/5224354917',
    };

    // Keep test ads enabled until the real Ludo Legends AdMob units are created.
    this.useTestAds = false;
  }

  get activeAdUnits() {
    return this.useTestAds ? this.testAdUnits : this.adUnits;
  }

  async init() {
    try {
      // Check if Capacitor AdMob plugin is available
      if (window.Capacitor?.isNativePlatform?.() && window.Capacitor.isPluginAvailable('AdMob')) {
        const AdMob = window.Capacitor.Plugins.AdMob;
        this.admob = AdMob;

        await AdMob.initialize({
          requestTrackingAuthorization: true,
          testingDevices: ['EMULATOR'],
          initializeForTesting: this.useTestAds,
        });

        this.initialized = true;
        console.log('[Ads] AdMob initialized');
        await this._prepareInterstitial();
      } else {
        // Running in browser — use mock ads
        this.initialized = true;
        this.isMock = true;
        console.log('[Ads] Running in browser mode (mock ads)');
      }
    } catch (err) {
      console.warn('[Ads] AdMob init failed:', err);
      this.isMock = true;
      this.initialized = true;
    }
  }

  // ============================================================
  // BANNER AD (menus only, never during gameplay)
  // ============================================================

  async showBannerAd() {
    if (!this.initialized || this.bannerShown) return;

    try {
      if (this.isMock) {
        const container = document.getElementById('banner-ad-container');
        if (container) {
          container.style.display = 'block';
          container.innerHTML =
            '<div class="mock-banner-ad">' +
              '<span class="ad-label">Ad</span>' +
              '<span class="ad-text">🎮 LudoLegends — Test Ad Banner</span>' +
              '<span class="ad-cta">Play Free</span>' +
            '</div>';
          document.body.classList.add('has-banner');
        }
        this.bannerShown = true;
        return;
      }

      await this.admob.showBanner({
        adId: this.activeAdUnits.banner,
        adSize: 'ADAPTIVE_BANNER',
        position: 'BOTTOM_CENTER',
        margin: 0,
        isTesting: this.useTestAds,
      });
      this.bannerShown = true;
    } catch (err) {
      console.warn('[Ads] Banner ad error:', err);
    }
  }

  async hideBannerAd() {
    if (!this.initialized || !this.bannerShown) return;

    try {
      if (this.isMock) {
        const container = document.getElementById('banner-ad-container');
        if (container) container.style.display = 'none';
        document.body.classList.remove('has-banner');
        this.bannerShown = false;
        return;
      }
      await this.admob.hideBanner();
    } catch (err) {
      console.warn('[Ads] Hide banner error:', err);
    }
  }

  // ============================================================
  // REWARDED AD (player opt-in only)
  // ============================================================

  async showRewardedAd(onRewarded) {
    if (!this.initialized) {
      // Fallback: just give reward in dev/browser
      if (onRewarded) onRewarded({ type: 'coins', amount: 50 });
      return;
    }

    try {
      if (this.isMock) {
        // Mock rewarded ad with loading simulation
        window.App.modules?.ui?.showToast('Watching ad...');
        await this._delay(2000);
        window.App.modules?.ui?.showToast('Reward earned! 🎉');
        if (onRewarded) onRewarded({ type: 'coins', amount: 50 });
        return;
      }

      // Load ad
      await this.admob.prepareRewardVideoAd({
        adId: this.activeAdUnits.rewarded,
        isTesting: this.useTestAds,
      });

      // Show ad
      const result = await this.admob.showRewardVideoAd();

      if (result && onRewarded) {
        onRewarded(result);
      }
    } catch (err) {
      console.warn('[Ads] Rewarded ad error:', err);
      window.App.modules?.ui?.showToast('Ad not available right now.');
    }
  }

  // ============================================================
  // INTERSTITIAL AD (after every completed match, never during gameplay)
  // ============================================================

  async showInterstitialAfterMatch() {
    if (!this.initialized || this.interstitialShowing) return false;
    this.interstitialShowing = true;
    try {
      if (this.isMock) {
        await this._showMockInterstitial();
        return true;
      }
      if (!this.interstitialReady) await this._prepareInterstitial();
      if (!this.interstitialReady) return false;
      await this.admob.showInterstitial();
      this.interstitialReady = false;
      return true;
    } catch (err) {
      console.warn('[Ads] Interstitial ad error:', err);
      return false;
    } finally {
      this.interstitialShowing = false;
      if (!this.isMock) this._prepareInterstitial();
    }
  }

  // Backwards-compatible alias for older callers.
  async showInterstitialIfReady() {
    return this.showInterstitialAfterMatch();
  }

  async _prepareInterstitial() {
    if (!this.admob || this.interstitialReady) return;
    try {
      await this.admob.prepareInterstitial({
        adId: this.activeAdUnits.interstitial,
        isTesting: this.useTestAds,
      });
      this.interstitialReady = true;
    } catch (err) {
      this.interstitialReady = false;
      console.warn('[Ads] Interstitial preload error:', err);
    }
  }

  async _showMockInterstitial() {
    const overlay = document.createElement('div');
    overlay.className = 'mock-interstitial-ad';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-label', 'Test interstitial ad');
    overlay.innerHTML =
      '<div class="mock-interstitial-card">' +
        '<span class="ad-label">Test Ad</span>' +
        '<strong>Ludo Legends interstitial</strong>' +
        '<span>Shown after a completed match</span>' +
        '<button type="button" aria-label="Close test interstitial">Continue</button>' +
      '</div>';
    document.body.appendChild(overlay);
    document.dispatchEvent(new CustomEvent('ads:interstitial-shown'));
    await new Promise(resolve => {
      const close = () => {
        overlay.remove();
        resolve();
      };
      overlay.querySelector('button')?.addEventListener('click', close, { once: true });
      setTimeout(close, 3000);
    });
  }

  _delay(ms) {
    return new Promise(r => setTimeout(r, ms));
  }
}
