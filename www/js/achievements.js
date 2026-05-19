/**
 * achievements.js - Achievement System
 * Tracks and awards achievements, notifies player
 */

export class AchievementSystem {
  constructor(playerManager) {
    this.player = playerManager;
    this.definitions = this._buildDefinitions();
  }

  _buildDefinitions() {
    return [
      { id: 'first_win',       name: 'First Victory',      description: 'Win your first game',             icon: '🏆', coinReward: 50,  condition: (stats) => stats.wins >= 1 },
      { id: 'win_10',          name: 'On a Roll',           description: 'Win 10 games',                    icon: '🔥', coinReward: 100, condition: (stats) => stats.wins >= 10 },
      { id: 'win_50',          name: 'Legend',              description: 'Win 50 games',                    icon: '👑', coinReward: 500, condition: (stats) => stats.wins >= 50 },
      { id: 'capture_10',      name: 'Hunter',              description: 'Capture 10 opponent tokens',      icon: '🎯', coinReward: 75,  condition: (stats) => stats.captures >= 10 },
      { id: 'capture_50',      name: 'Predator',            description: 'Capture 50 opponent tokens',      icon: '💀', coinReward: 200, condition: (stats) => stats.captures >= 50 },
      { id: 'six_roll',        name: 'Lucky Six',           description: 'Roll a six 20 times',             icon: '🎲', coinReward: 50,  condition: (stats) => stats.sixes >= 20 },
      { id: 'all_home',        name: 'Perfect Game',        description: 'Bring all 4 tokens home in 1 game',icon: '🎖️', coinReward: 150, condition: (stats) => stats.perfectGame },
      { id: 'daily_7',         name: 'Dedicated',           description: 'Log in 7 days in a row',          icon: '📅', coinReward: 100, condition: (stats) => stats.dailyStreak >= 7 },
      { id: 'daily_30',        name: 'Loyal Legend',        description: 'Log in 30 days in a row',         icon: '🌟', coinReward: 500, condition: (stats) => stats.dailyStreak >= 30 },
      { id: 'level_10',        name: 'Rising Star',         description: 'Reach level 10',                  icon: '⭐', coinReward: 200, condition: (stats) => stats.level >= 10 },
      { id: 'level_25',        name: 'Veteran',             description: 'Reach level 25',                  icon: '🌠', coinReward: 500, condition: (stats) => stats.level >= 25 },
      { id: 'win_ai_hard',     name: 'AI Slayer',           description: 'Beat the Hard AI',                icon: '🤖', coinReward: 75,  condition: (stats) => stats.beatHardAI },
      { id: 'friend_game',     name: 'Social Butterfly',    description: 'Play a game with a friend',       icon: '👥', coinReward: 50,  condition: (stats) => stats.friendGames >= 1 },
      { id: 'comeback_win',    name: 'Comeback King',       description: 'Win after having 0 active tokens',icon: '💪', coinReward: 150, condition: (stats) => stats.comebackWin },
    ];
  }

  getAllAchievements() {
    const profile = this.player?.profile;
    const unlocked = profile?.achievements || {};
    return this.definitions.map(def => ({
      ...def,
      unlocked: !!unlocked[def.id],
    }));
  }

  async checkGameEnd(gameEngine, winner) {
    const profile = this.player?.profile;
    if (!profile) return;

    const humanPlayer = gameEngine.players.find(p => !p.isAI);
    if (!humanPlayer) return;

    const stats = {
      wins: (profile.wins || 0) + (winner.color === humanPlayer.color ? 1 : 0),
      captures: profile.captures || 0,
      sixes: profile.sixes || 0,
      level: profile.level || 1,
      dailyStreak: profile.dailyStreak || 0,
      beatHardAI: winner.color === humanPlayer.color &&
                  gameEngine.players.some(p => p.isAI && p.aiDifficulty === 'hard'),
      perfectGame: humanPlayer.tokens.every(t => t.isDone()) &&
                   gameEngine.players.some(p => p.isAI),
      friendGames: profile.friendGames || 0,
      comebackWin: false, // implement tracking if needed
    };

    for (const def of this.definitions) {
      if (profile.achievements?.[def.id]) continue; // already unlocked
      if (def.condition(stats)) {
        await this._unlockAchievement(def);
      }
    }
  }

  async _unlockAchievement(def) {
    if (!this.player?.uid) return;

    // Update Firestore
    const { firestore } = await import('./firebase-config.js');
    const { doc, updateDoc } = await import(
      'https://www.gstatic.com/firebasejs/10.7.0/firebase-firestore.js'
    );
    const profileRef = doc(firestore, 'players', this.player.uid);
    await updateDoc(profileRef, {
      [`achievements.${def.id}`]: { unlockedAt: new Date().toISOString() }
    });

    if (this.player.profile) {
      this.player.profile.achievements = this.player.profile.achievements || {};
      this.player.profile.achievements[def.id] = true;
    }

    // Award coins
    await this.player.addCoins(def.coinReward);

    // Show notification
    window.App.modules?.ui?.showToast(
      `🎖️ Achievement: ${def.name}! +${def.coinReward}🪙`,
      'achievement',
      4000
    );
  }
}
