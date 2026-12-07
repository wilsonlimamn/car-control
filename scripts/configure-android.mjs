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
    line: '    <uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />\n    <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="29" />\n    <uses-feature android:name="android.hardware.location.gps" android:required="false" />',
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

function findMainActivityJava(dir) {
  if (!fs.existsSync(dir)) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const hit = findMainActivityJava(full);
      if (hit) return hit;
    } else if (entry.isFile() && entry.name === 'MainActivity.java') {
      return full;
    }
  }
  return null;
}

const javaRoot = path.join(androidDir, 'app', 'src', 'main', 'java');
const mainActivityPath = findMainActivityJava(javaRoot);
if (mainActivityPath) {
  const src = fs.readFileSync(mainActivityPath, 'utf8');
  if (!src.includes('setDownloadListener') || !src.includes('__ANDROID_CLOCK__')) {
    const pkgMatch = src.match(/package\s+([^;]+);/);
    const pkgName = pkgMatch ? pkgMatch[1].trim() : 'com.carcontrol.cockpit';
    const patched = `package ${pkgName};

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.net.ConnectivityManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import org.json.JSONObject;
import java.util.TimeZone;

public class MainActivity extends BridgeActivity {
    private BroadcastReceiver clockReceiver;
    private boolean clockBridgeAttached = false;

    private final class AndroidClockBridge {
        @JavascriptInterface
        public String getSystemTimeInfo() {
            JSONObject obj = new JSONObject();
            try {
                obj.put("nowMs", System.currentTimeMillis());
                obj.put("timeZone", TimeZone.getDefault().getID());
                int autoTime = Settings.Global.getInt(getContentResolver(), Settings.Global.AUTO_TIME, -1);
                if (autoTime >= 0) {
                    obj.put("autoTime", autoTime == 1);
                }
            } catch (Exception ignored) {
            }
            return obj.toString();
        }
    }

    private void notifyWebViewClockChanged(final String reason) {
        try {
            if (this.bridge == null || this.bridge.getWebView() == null) return;
            final WebView webView = this.bridge.getWebView();
            final long nowMs = System.currentTimeMillis();
            final String safeReason = reason == null ? "tick" : reason.replace("'", "");
            webView.post(new Runnable() {
                @Override
                public void run() {
                    try {
                        String script = "window.dispatchEvent(new CustomEvent('android-clock-changed',{detail:{reason:'"
                            + safeReason + "',nowMs:" + nowMs + "}}));";
                        webView.evaluateJavascript(script, null);
                    } catch (Exception ignored) {
                    }
                }
            });
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onStart() {
        super.onStart();
        try {
            if (this.bridge != null && this.bridge.getWebView() != null) {
                WebView webView = this.bridge.getWebView();
                webView.setDownloadListener(new DownloadListener() {
                    @Override
                    public void onDownloadStart(String url, String userAgent, String contentDisposition, String mimetype, long contentLength) {
                        try {
                            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                            startActivity(intent);
                        } catch (Exception ignored) {
                        }
                    }
                });
                if (!clockBridgeAttached) {
                    webView.addJavascriptInterface(new AndroidClockBridge(), "__ANDROID_CLOCK__");
                    clockBridgeAttached = true;
                }
            }
        } catch (Exception ignored) {
        }

        try {
            if (clockReceiver == null) {
                clockReceiver = new BroadcastReceiver() {
                    @Override
                    public void onReceive(Context context, Intent intent) {
                        String action = intent != null ? intent.getAction() : "time_changed";
                        notifyWebViewClockChanged(action);
                    }
                };
                IntentFilter filter = new IntentFilter();
                filter.addAction(Intent.ACTION_TIME_CHANGED);
                filter.addAction(Intent.ACTION_DATE_CHANGED);
                filter.addAction(Intent.ACTION_TIMEZONE_CHANGED);
                filter.addAction(ConnectivityManager.CONNECTIVITY_ACTION);
                if (Build.VERSION.SDK_INT >= 33) {
                    registerReceiver(clockReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
                } else {
                    registerReceiver(clockReceiver, filter);
                }
            }
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        notifyWebViewClockChanged("resume");
    }

    @Override
    public void onStop() {
        super.onStop();
        try {
            if (clockReceiver != null) {
                unregisterReceiver(clockReceiver);
                clockReceiver = null;
            }
        } catch (Exception ignored) {
        }
    }
}
`;
    fs.writeFileSync(mainActivityPath, patched, 'utf8');
    console.log('[OK] MainActivity.java configurado com DownloadListener e sincronização de relógio Android.');
  }
}

