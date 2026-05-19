/**
 * ads.js - AdMob Integration Manager
 * Rewarded ads, banner ads, interstitial ads (user-friendly)
 * Uses Capacitor AdMob plugin for Android
 */

export class AdManager {
  constructor() {
    this.initialized = false;
    this.matchesPlayed = 0;
    this.INTERSTITIAL_INTERVAL = 5; // show interstitial every 5 matches
    this.bannerShown = false;

    // AdMob Ad Unit IDs — replace with real IDs from AdMob console
    this.adUnits = {
      banner:       'ca-app-pub-XXXXXXXXXXXXXXXX/XXXXXXXXXX',
      interstitial: 'ca-app-pub-XXXXXXXXXXXXXXXX/XXXXXXXXXX',
      rewarded:     'ca-app-pub-XXXXXXXXXXXXXXXX/XXXXXXXXXX',
    };

    // Test Ad IDs (use these during development)
    this.testAdUnits = {
      banner:       'ca-app-pub-3940256099942544/6300978111',
      interstitial: 'ca-app-pub-3940256099942544/1033173712',
      rewarded:     'ca-app-pub-3940256099942544/5224354917',
    };

    this.useTestAds = true; // Set to false in production
  }

  get activeAdUnits() {
    return this.useTestAds ? this.testAdUnits : this.adUnits;
  }

  async init() {
    try {
      // Check if Capacitor AdMob plugin is available
      if (window.Capacitor && window.Capacitor.isPluginAvailable('AdMob')) {
        const { AdMob } = await import('@capacitor-community/admob');
        this.admob = AdMob;

        await AdMob.initialize({
          requestTrackingAuthorization: true,
          testingDevices: ['EMULATOR'],
          initializeForTesting: this.useTestAds,
        });

        this.initialized = true;
        console.log('[Ads] AdMob initialized');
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

      const { BannerAdSize, BannerAdPosition } = await import('@capacitor-community/admob');
      await this.admob.showBanner({
        adId: this.activeAdUnits.banner,
        adSize: BannerAdSize.ADAPTIVE_BANNER,
        position: BannerAdPosition.BOTTOM_CENTER,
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
  // INTERSTITIAL AD (every N matches, never during gameplay)
  // ============================================================

  async showInterstitialIfReady() {
    this.matchesPlayed++;
    if (this.matchesPlayed % this.INTERSTITIAL_INTERVAL !== 0) return;

    try {
      if (this.isMock) {
        // Don't show mock interstitials to avoid disruption
        return;
      }

      await this.admob.prepareInterstitial({
        adId: this.activeAdUnits.interstitial,
        isTesting: this.useTestAds,
      });
      await this.admob.showInterstitial();
    } catch (err) {
      console.warn('[Ads] Interstitial ad error:', err);
    }
  }

  _delay(ms) {
    return new Promise(r => setTimeout(r, ms));
  }
}
