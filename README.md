# ⏰ Tiny Reminder

A small, fast reminder app that runs entirely in your browser. There's no account, no server, and no install.

## Run it

**Easiest:** download the repo and double-click `index.html`. That's it.

**For desktop notifications** (browsers only allow them on `http://localhost` or `https://`):

```bash
npm start          # serves the app at http://localhost:5173
```

…or use any static host (GitHub Pages, Netlify, Vercel). There's no build step.

## Features

- **Add a reminder in seconds.** Type the text and pick a time, or tap a quick time: *5 min, 15 min, 1 hour, Tonight 8 pm, Tomorrow 9 am*.
- **Repeat** once, every day, on weekdays (Mon–Fri), or every week. Marking a repeating reminder done moves it to its next time.
- **Alerts when due:** a desktop notification (if allowed), a short chime, a highlighted "Due now" card, and a count in the tab title.
- **Snooze** for 5 or 15 minutes. **Edit**, **Delete** (with **Undo**), and **Clear done**.
- **Saved automatically** in the browser (`localStorage`). Damaged saved data is skipped instead of crashing the app.
- **Multiple tabs stay in sync**, and you won't get duplicate notifications.
- Dark mode, mobile layout, keyboard-friendly, screen-reader labels, and support for reduced motion.

## Good to know (honest limits)

- Reminders go off **while the page is open**. A background tab is fine, but a closed tab is not. A reminder whose time passed while the app was closed shows up as **Due now** the next time you open it.
- Browsers slow timers in background tabs, so an alert there can arrive up to about a minute late.
- Data lives only in this browser on this device. Clearing site data deletes your reminders.

## Android app (Google Play)

The same app ships as an Android app, built with [Capacitor](https://capacitorjs.com). On Android, reminders use **real system notifications**, so they fire even when the app is closed and after the phone restarts. Repeating reminders schedule their next 8 times ahead.

**Build a signed Play Store bundle (`.aab`)** — needs Node 24+, JDK 21 and the Android SDK (`ANDROID_HOME`):

1. Put your upload key at `android/upload-keystore.jks` and create `android/keystore.properties`:
   ```
   storeFile=upload-keystore.jks
   storePassword=…
   keyAlias=upload
   keyPassword=…
   ```
   (Both are git-ignored. **Never commit them.**)
2. Run:
   ```bash
   npm install
   npm run android:bundle
   ```
3. Upload `android/app/build/outputs/bundle/release/app-release.aab` in Play Console.

For each new release, raise `versionCode` (and `versionName`) in `android/app/build.gradle`.

Store listing assets are in `store/` (512×512 icon, 1024×500 feature graphic). The privacy policy is `privacy.html`.

## Project layout

```
index.html              page markup
styles.css              styles (light + dark)
src/reminders.js        all reminder rules: pure functions, unit-tested
src/app.js              UI: rendering, storage, notifications, sound
tests/reminders.test.js unit tests (Node's built-in test runner)
android/                Android (Capacitor) project
store/                  Play Store icon + feature graphic
privacy.html            privacy policy (required by Google Play)
```

## Test

```bash
npm test
```

CI runs the tests on every push and pull request.
