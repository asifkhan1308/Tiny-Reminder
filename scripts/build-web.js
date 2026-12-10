// Copies the static web app into www/, which Capacitor packages into the Android app.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const out = path.join(root, 'www');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'src'), { recursive: true });
for (const f of ['index.html', 'styles.css', 'src/reminders.js', 'src/app.js']) {
  fs.copyFileSync(path.join(root, f), path.join(out, f));
}
console.log('Web app copied to www/');
