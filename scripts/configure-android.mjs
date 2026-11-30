import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const androidDir = path.join(root, 'android');
const manifestPath = path.join(androidDir, 'app', 'src', 'main', 'AndroidManifest.xml');

if (!fs.existsSync(manifestPath)) {
  console.log('[configure-android] Pasta android/ ainda não gerada; pulando patch do AndroidManifest.xml.');
  process.exit(0);
}

let manifest = fs.readFileSync(manifestPath, 'utf8');
let changed = false;

if (!manifest.includes('android:largeHeap')) {
  manifest = manifest.replace('<application', '<application\n        android:largeHeap="true"');
  changed = true;
}

if (!manifest.includes('android:screenOrientation')) {
  manifest = manifest.replace('<activity', '<activity\n            android:screenOrientation="sensorLandscape"');
  changed = true;
}

const requiredManifestEntries = [
  {
    key: 'android.permission.ACCESS_FINE_LOCATION',
    line: '    <uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />',
  },
  {
    key: 'android.permission.ACCESS_COARSE_LOCATION',
    line: '    <uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />',
  },
  {
    key: 'android.hardware.location.gps',
    line: '    <uses-feature android:name="android.hardware.location.gps" android:required="false" />',
  },
];

const missingLines = requiredManifestEntries
  .filter((item) => !manifest.includes(item.key))
  .map((item) => item.line);

if (missingLines.length > 0) {
  manifest = manifest.replace(
    /<application\b/,
    `${missingLines.join('\n')}\n\n    <application`
  );
  changed = true;
}

if (changed) {
  fs.writeFileSync(manifestPath, manifest, 'utf8');
  console.log('[OK] AndroidManifest.xml atualizado (largeHeap, sensorLandscape e permissões de localização GPS).');
} else {
  console.log('[OK] AndroidManifest.xml já configurado com permissões de localização GPS.');
}
