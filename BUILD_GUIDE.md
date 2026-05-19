# LudoLegends - Android Build Guide

## Prerequisites

- Node.js 18+
- Android Studio (latest)
- Java JDK 17
- Android SDK (API 33+)

---

## Step 1: Install Dependencies

```bash
cd c:\xampp\htdocs\LudoLegends
npm install
```

---

## Step 2: Firebase Setup

1. Go to [Firebase Console](https://console.firebase.google.com/)
2. Create a new project: **LudoLegends**
3. Enable these services:
   - **Authentication** → Enable Google Sign-In + Anonymous
   - **Realtime Database** → Create database (start in test mode)
   - **Firestore Database** → Create database
   - **Analytics** → Enable

4. Add an Android app:
   - Package name: `com.ludolegends.game`
   - Download `google-services.json`
   - Place it in: `android/app/google-services.json`

5. Update `www/js/firebase-config.js` with your Firebase credentials.

6. Deploy Firebase rules:
```bash
firebase deploy --only database,firestore:rules
```

7. Deploy Cloud Functions:
```bash
cd firebase/functions
npm install
firebase deploy --only functions
```

---

## Step 3: Initialize Capacitor

```bash
cd c:\xampp\htdocs\LudoLegends
npx cap init LudoLegends com.ludolegends.game --web-dir www
npx cap add android
```

---

## Step 4: Install AdMob Plugin

```bash
npm install @capacitor-community/admob
npx cap sync android
```

Update `android/app/src/main/AndroidManifest.xml` — add inside `<application>`:
```xml
<meta-data
    android:name="com.google.android.gms.ads.APPLICATION_ID"
    android:value="ca-app-pub-XXXXXXXXXXXXXXXX~XXXXXXXXXX"/>
```

Replace with your real AdMob App ID from [AdMob Console](https://admob.google.com/).

---

## Step 5: App Icon & Splash Screen

Place your icon files:
- `android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png` (192x192)
- Splash screen: `android/app/src/main/res/drawable/splash.png`

Or use Android Asset Studio to generate all density icons.

---

## Step 6: Build APK (Debug)

```bash
npx cap sync android
npx cap open android
```

In Android Studio:
- `Build → Build APK(s)`
- APK will be in `android/app/build/outputs/apk/debug/`

---

## Step 7: Build AAB (Release for Google Play)

1. Generate a keystore:
```bash
keytool -genkey -v -keystore ludolegends.keystore -alias ludolegends -keyalg RSA -keysize 2048 -validity 10000
```

2. Create `android/app/keystore.properties`:
```properties
storePassword=YOUR_STORE_PASSWORD
keyPassword=YOUR_KEY_PASSWORD
keyAlias=ludolegends
storeFile=../../ludolegends.keystore
```

3. Update `android/app/build.gradle` — add signing config:
```gradle
android {
    signingConfigs {
        release {
            def keystoreProps = new Properties()
            keystoreProps.load(new FileInputStream(rootProject.file('keystore.properties')))
            keyAlias keystoreProps['keyAlias']
            keyPassword keystoreProps['keyPassword']
            storeFile file(keystoreProps['storeFile'])
            storePassword keystoreProps['storePassword']
        }
    }
    buildTypes {
        release {
            signingConfig signingConfigs.release
            minifyEnabled false
            proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'
        }
    }
}
```

4. Build AAB in Android Studio:
- `Build → Generate Signed Bundle/APK`
- Select **Android App Bundle**
- Use your keystore

---

## Step 8: Google Play Publishing

1. Create account at [Google Play Console](https://play.google.com/console)
2. Create new app: "LudoLegends"
3. Upload your AAB
4. Fill in:
   - Store listing (title, description, screenshots)
   - Content rating questionnaire
   - Privacy policy URL (required!)
   - Target audience
5. Submit for review

---

## Step 9: Google Play Games Services

1. Go to [Google Play Console → Play Games Services](https://play.google.com/console)
2. Create a new game: LudoLegends
3. Add achievements and leaderboards
4. Link your Firebase project
5. Download and add the `games-ids.xml` to `android/app/src/main/res/values/`

---

## Step 10: AdMob Setup (Production)

1. Go to [AdMob Console](https://admob.google.com/)
2. Create app → Android → LudoLegends
3. Create ad units:
   - Banner: copy ID to `ads.js` → `adUnits.banner`
   - Interstitial: copy ID to `adUnits.interstitial`
   - Rewarded: copy ID to `adUnits.rewarded`
4. Set `this.useTestAds = false` in `www/js/ads.js`
5. Add your App ID to `AndroidManifest.xml`

---

## Troubleshooting

| Issue | Solution |
|-------|----------|
| Firebase connection fails | Check `firebase-config.js` credentials |
| AdMob ads not showing | Verify App ID in manifest, use test IDs in dev |
| White screen on start | Check browser console for JS errors |
| Token animations choppy | Lower animation frame rate, check GPU |
| Firebase rules error | Run `firebase deploy --only database` |

---

## Folder Structure

```
LudoLegends/
├── www/                    # Web source (Capacitor webDir)
│   ├── index.html
│   ├── css/
│   │   ├── main.css
│   │   ├── board.css
│   │   ├── ui.css
│   │   ├── animations.css
│   │   └── themes.css
│   ├── js/
│   │   ├── main.js         # Entry point
│   │   ├── firebase-config.js
│   │   ├── game-engine.js  # Core board logic
│   │   ├── ai.js           # AI system
│   │   ├── multiplayer.js  # Firebase multiplayer
│   │   ├── auth.js         # Authentication
│   │   ├── player.js       # Player manager
│   │   ├── ui.js           # UI manager
│   │   ├── audio.js        # Sound effects
│   │   ├── ads.js          # AdMob integration
│   │   ├── achievements.js
│   │   ├── settings.js
│   │   └── notifications.js
│   └── assets/
│       └── icons/
├── android/                # Generated by Capacitor
├── firebase/
│   ├── database.rules.json
│   ├── firestore.rules
│   └── functions/
│       ├── index.js
│       └── package.json
├── capacitor.config.json
└── package.json
```

---

## Multiplayer Architecture

```
Player A                   Firebase RTDB               Player B
   |                           |                           |
   |--- rollDice() ----------->|                           |
   |   write lastDice          |                           |
   |                           |--- onValue listener -->   |
   |                           |   update opponent dice    |
   |--- moveToken() ---------->|                           |
   |   write lastMove          |                           |
   |   update token state      |--- onValue listener -->   |
   |                           |   animate opponent move   |
```

**Anti-cheat measures:**
- Server-side validation in Cloud Functions
- Firebase security rules prevent invalid data
- Dice values validated server-side
- Coin increments limited to prevent exploitation
- Move history tracked for audit
