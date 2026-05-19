/**
 * notifications.js - Push Notification Manager
 * Handles daily reminders, friend invites, game notifications
 */

export class NotificationManager {
  constructor() {
    this.enabled = false;
    this.init();
  }

  async init() {
    try {
      if (window.Capacitor?.isPluginAvailable('LocalNotifications')) {
        this.local = window.Capacitor.Plugins.LocalNotifications;

        const perm = await this.local.requestPermissions();
        this.enabled = perm.display === 'granted';

        if (this.enabled) {
          await this._scheduleDailyReminder();
        }
      }
    } catch (err) {
      console.warn('[Notifications] Init error:', err);
    }
  }

  async _scheduleDailyReminder() {
    if (!this.local) return;
    try {
      // Cancel existing
      await this.local.cancel({ notifications: [{ id: 1 }] });

      // Schedule for tomorrow at 10am
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      tomorrow.setHours(10, 0, 0, 0);

      await this.local.schedule({
        notifications: [{
          id: 1,
          title: '🎲 Your Daily Reward is Ready!',
          body: 'Come back to LudoLegends and claim your coins!',
          schedule: { at: tomorrow, repeats: true, every: 'day' },
          smallIcon: 'ic_stat_icon_config_sample',
        }]
      });
    } catch (err) {
      console.warn('[Notifications] Schedule error:', err);
    }
  }

  async sendFriendInviteNotification(friendName) {
    if (!this.local || !this.enabled) return;
    await this.local.schedule({
      notifications: [{
        id: 2,
        title: '👥 Friend Invite',
        body: `${friendName} wants to play LudoLegends with you!`,
        schedule: { at: new Date(Date.now() + 1000) },
      }]
    });
  }
}
