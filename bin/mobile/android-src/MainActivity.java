package app.kokomi.android;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;

import androidx.core.content.FileProvider;

import com.getcapacitor.BridgeActivity;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/**
 * Kokomi Android 壳：只承载连接 Windows 端 Kokomi 的移动网页（LAN 远程界面），
 * 没有本地独立模式。冷启动直接进入 WebView，不设启动动画。
 */
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            WebSettings settings = webView.getSettings();
            // 心海的回复可以在没有额外手势的情况下自动朗读；音频仍由 Windows 端 TTS 合成并经局域网传送。
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setDomStorageEnabled(true);
            // debug 包打开 WebView 调试，便于 adb/CDP 验收；正式包不开放。
            boolean debuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
            if (debuggable) {
                WebView.setWebContentsDebuggingEnabled(true);
            }
            // 存档导出/分享用的原生桥（手机导出的存档仍来自已连接的电脑端心海）。
            webView.addJavascriptInterface(new OpenFishNativeBridge(), "OpenFishNative");
        }
    }

    /** 只提供存档文件导出/分享，不保存心海数据；数据保存在已连接的 Windows 端。 */
    public final class OpenFishNativeBridge {
        private String sanitizeFilename(String filename) {
            String raw = filename == null ? "" : filename.trim();
            int slash = Math.max(raw.lastIndexOf('/'), raw.lastIndexOf('\\'));
            if (slash >= 0) {
                raw = raw.substring(slash + 1);
            }
            raw = raw.replaceAll("[\\\\/:*?\"<>|\\r\\n]+", "-").replaceAll("^\\.+", "");
            if (raw.isEmpty()) {
                raw = "kokomi-save.json";
            }
            if (!raw.toLowerCase(Locale.ROOT).endsWith(".json")) {
                raw = raw + ".json";
            }
            return raw;
        }

        private String jsonOk(String location) {
            try {
                JSONObject o = new JSONObject();
                o.put("ok", true);
                if (location != null) {
                    o.put("location", location);
                }
                return o.toString();
            } catch (Exception e) {
                return "{\"ok\":true}";
            }
        }

        private String jsonError(String message) {
            try {
                JSONObject o = new JSONObject();
                o.put("ok", false);
                o.put("error", message == null ? "unknown error" : message);
                return o.toString();
            } catch (Exception e) {
                return "{\"ok\":false,\"error\":\"unknown error\"}";
            }
        }

        @JavascriptInterface
        public String exportJsonFile(String filename, String json) {
            String safeName = sanitizeFilename(filename);
            byte[] bytes = (json == null ? "" : json).getBytes(StandardCharsets.UTF_8);

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                try {
                    ContentResolver resolver = getContentResolver();
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.MediaColumns.DISPLAY_NAME, safeName);
                    values.put(MediaStore.MediaColumns.MIME_TYPE, "application/json");
                    values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Kokomi");
                    values.put(MediaStore.MediaColumns.IS_PENDING, 1);

                    Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri != null) {
                        try {
                            try (OutputStream out = resolver.openOutputStream(uri)) {
                                if (out == null) {
                                    throw new IllegalStateException("Cannot open output stream");
                                }
                                out.write(bytes);
                                out.flush();
                            }
                            ContentValues done = new ContentValues();
                            done.put(MediaStore.MediaColumns.IS_PENDING, 0);
                            resolver.update(uri, done, null, null);
                            return jsonOk("Downloads/Kokomi/" + safeName);
                        } catch (Exception writeErr) {
                            try {
                                resolver.delete(uri, null, null);
                            } catch (Exception ignoredDelete) {
                                // ignore cleanup failure
                            }
                            throw writeErr;
                        }
                    }
                } catch (Exception ignored) {
                    // Fall back to app external downloads / cache dir below
                }
            }

            try {
                File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                if (dir == null) {
                    dir = new File(getCacheDir(), "exports");
                }
                if (!dir.exists() && !dir.mkdirs()) {
                    return jsonError("Cannot create export directory");
                }
                File outFile = new File(dir, safeName);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    fos.write(bytes);
                    fos.flush();
                }
                return jsonOk(outFile.getAbsolutePath());
            } catch (Exception e) {
                return jsonError(e.getMessage());
            }
        }

        @JavascriptInterface
        public String shareJsonFile(String filename, String json) {
            String safeName = sanitizeFilename(filename);
            byte[] bytes = (json == null ? "" : json).getBytes(StandardCharsets.UTF_8);
            try {
                File outFile = new File(getCacheDir(), safeName);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    fos.write(bytes);
                    fos.flush();
                }
                Uri uri = FileProvider.getUriForFile(MainActivity.this, getPackageName() + ".fileprovider", outFile);
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType("application/json");
                send.putExtra(Intent.EXTRA_STREAM, uri);
                send.putExtra(Intent.EXTRA_SUBJECT, safeName);
                send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                runOnUiThread(() -> {
                    if (!isFinishing()) {
                        startActivity(Intent.createChooser(send, safeName));
                    }
                });
                return jsonOk(null);
            } catch (Exception e) {
                return jsonError(e.getMessage());
            }
        }
    }
}
