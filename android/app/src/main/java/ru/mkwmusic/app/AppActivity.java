package ru.mkwmusic.app;

import android.os.Handler;
import android.graphics.Color;
import android.annotation.SuppressLint;
import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.ConsoleMessage;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.Profile;
import androidx.webkit.ScriptHandler;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * MKW Music для Android (beta): оболочка вокруг https://mkwmusic.ru.
 * Весь интерфейс живёт на сайте и обновляется вместе с ним. Здесь: окно, мост «сайт ↔ приложение»
 * (уведомления, музыка в фоне, вход через сайт), камера/микрофон по запросу сайта, выбор файлов, проверка обновлений.
 * Страницы других сайтов открываются в браузере.
 */
public class AppActivity extends Activity {
    private static final String HOME = "https://mkwmusic.ru/";
    private static final String TAG = "MKWApp";
    private static final int BG = 0xFF0D0A0B;
    private static final int REQ_FILE = 1001;
    private static final int REQ_PERM = 1002;
    private static final int REQ_NOTIF = 1003;
    private static final int REQ_LIBRARY_EXPORT = 1004;
    private static final int MAX_LIBRARY_EXPORT = 5 * 1024 * 1024;
    private static final long UPDATE_EVERY_MS = 15L * 60 * 1000; // раз в 15 минут: обязательное обновление доходит до всех быстро
    private static final Pattern LOCAL_IMG = Pattern.compile("/mkw-[a-z0-9-]+\\.webp");

    /** Нужна службе музыки, чтобы передать кнопки шторки обратно на страницу. */
    static volatile AppActivity current;

    private FrameLayout root;
    private WebView web;
    private boolean debuggable;
    private boolean pageReady;
    private boolean offlineShown;
    private static final String SITE_ROOT = "https://mkwmusic.ru/";
    private OfflineStore offlineStore;
    private ShellCache shellCache;

    synchronized OfflineStore offline() {
        if (offlineStore == null) offlineStore = new OfflineStore(this, this::runJs);
        return offlineStore;
    }

    synchronized ShellCache shell() {
        if (shellCache == null) shellCache = new ShellCache(this);
        return shellCache;
    }
    private boolean pendingWave;
    private static final String WAVE_JS = "window.dispatchEvent(new Event('mkw-widget-wave'))";
    private String pendingAdopt;
    private Intent pendingStartupIntent;
    private boolean setupShowing;

    private ValueCallback<Uri[]> fileCallback;
    private byte[] pendingLibraryExport;
    private String pendingLibraryExportId;
    private boolean libraryExportWriting;
    private View customView;
    private WebChromeClient.CustomViewCallback customCallback;
    private PermissionRequest pendingRequest;
    private String[] pendingResources;
    private Runnable afterNotif;

    private ScriptHandler shimHandler;
    private String shimTemplate;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        current = this;
        setVolumeControlStream(android.media.AudioManager.STREAM_MUSIC); // кнопки громкости всегда меняют громкость музыки
        debuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        Notifier.ensureChannels(this);

        root = new FrameLayout(this);
        root.setBackgroundColor(BG);
        root.setFitsSystemWindows(true);
        setContentView(root);
        preferSmoothDisplay();
        showSplash();
        watchNetwork();

        // WebView подготавливается асинхронно ещё до создания Activity. Пока движок стартует,
        // пользователь сразу видит нативную заставку, а главный поток не ждёт холодный Chromium.
        MKWApplication.whenWebViewReady(new MKWApplication.Callback() {
            @Override public void onReady() { initWebView(savedInstanceState); }
            @Override public void onError(Throwable error) {
                // AndroidX сообщает об ошибке только при реальном сбое инициализации Chromium.
                // После такого callback повторно создавать WebView небезопасно.
                showWebViewStartupError(error);
            }
        });
    }

    private void initWebView(Bundle savedInstanceState) {
        if (isFinishing() || root == null) return;
        if (debuggable) WebView.setWebContentsDebuggingEnabled(true);
        web = new BgWebView(this);
        web.setBackgroundColor(BG);
        root.addView(web, 0, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        configure(web);
        installBridge();
        interceptLocalImages();
        boolean restored = savedInstanceState != null && web.restoreState(savedInstanceState) != null;
        if (!restored) web.loadUrl(startUrl(getIntent()));
        Intent launchIntent = pendingStartupIntent != null ? pendingStartupIntent : getIntent();
        pendingStartupIntent = null;
        if (savedInstanceState == null || launchIntent != getIntent()) handleIntent(launchIntent);
        root.post(this::firstRunSetup);
        root.postDelayed(this::checkUpdate, 5000);
    }

    private void showWebViewStartupError(Throwable error) {
        if (isFinishing() || root == null) return;
        new AlertDialog.Builder(this)
                .setTitle("Не удалось запустить WebView")
                .setMessage("Android не смог подготовить системный компонент, который отображает MKW Music. Обновите Android System WebView или Chrome и перезапустите приложение.\n\n" + (error == null ? "" : error.getMessage()))
                .setCancelable(false)
                .setPositiveButton("Закрыть", (d, w) -> finish())
                .show();
    }

    // ---------- заставка (только в приложении) ----------

    // Нативная заставка: не создаём второй WebView/Chromium-процесс только ради логотипа.
    private View splash;
    private final Handler splashHandler = new Handler(android.os.Looper.getMainLooper());

    private void showSplash() {
        FrameLayout overlay = new FrameLayout(this);
        overlay.setBackgroundColor(Color.BLACK);
        android.widget.LinearLayout center = new android.widget.LinearLayout(this);
        center.setOrientation(android.widget.LinearLayout.VERTICAL);
        center.setGravity(android.view.Gravity.CENTER);
        android.widget.ImageView logo = new android.widget.ImageView(this);
        logo.setImageResource(R.mipmap.ic_launcher);
        logo.setScaleType(android.widget.ImageView.ScaleType.FIT_CENTER);
        int logoSize = (int) (148 * getResources().getDisplayMetrics().density);
        center.addView(logo, new android.widget.LinearLayout.LayoutParams(logoSize, logoSize));
        android.widget.TextView title = new android.widget.TextView(this);
        title.setText("MKW MUSIC");
        title.setTextColor(Color.WHITE);
        title.setTextSize(22);
        title.setTypeface(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.BOLD);
        title.setLetterSpacing(0.22f);
        title.setGravity(android.view.Gravity.CENTER);
        android.widget.LinearLayout.LayoutParams titleLp =
                new android.widget.LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        titleLp.topMargin = (int) (18 * getResources().getDisplayMetrics().density);
        center.addView(title, titleLp);
        android.widget.TextView by = new android.widget.TextView(this);
        by.setText("created by MiloKwel");
        by.setTextColor(0x99FFFFFF);
        by.setTextSize(12);
        by.setLetterSpacing(0.12f);
        by.setGravity(android.view.Gravity.CENTER);
        android.widget.FrameLayout.LayoutParams byLp = new android.widget.FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT,
                android.view.Gravity.BOTTOM | android.view.Gravity.CENTER_HORIZONTAL);
        byLp.bottomMargin = (int) (42 * getResources().getDisplayMetrics().density);
        overlay.addView(center, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, android.view.Gravity.CENTER));
        overlay.addView(by, byLp);
        overlay.setOnClickListener(v -> hideSplash());
        root.addView(overlay, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        splash = overlay;
        logo.setAlpha(0f);
        logo.setScaleX(0.88f);
        logo.setScaleY(0.88f);
        logo.setRotation(-14f);
        logo.animate().alpha(1f).scaleX(1f).scaleY(1f).rotation(0f).setStartDelay(40).setDuration(620).start();
        title.setAlpha(0f);
        title.setTranslationY(8f);
        title.animate().alpha(1f).translationY(0f).setStartDelay(360).setDuration(420).start();
        by.setAlpha(0f);
        by.animate().alpha(1f).setStartDelay(650).setDuration(380).start();
        splashStart = android.os.SystemClock.uptimeMillis();
        splashHandler.postDelayed(this::maybeHideSplash, 700);
        splashHandler.postDelayed(this::hideSplash, 12000);
    }

    private long splashStart;
    private boolean splashPageDone;

    /** Убираем заставку не раньше 1,6 с и только когда сайт уже готов — чтобы под ней не мелькало ничего старого. */
    private void maybeHideSplash() {
        if (splash == null) return;
        if (splashPageDone && android.os.SystemClock.uptimeMillis() - splashStart >= 700) hideSplash();
    }

    /** Заставка уходит, когда на странице уже есть что показать (главная, вход или окно обновления), а не пустой фон. */
    private void pollReady(int n) {
        if (splash == null || web == null) return;
        web.evaluateJavascript("(function(){var a=document.getElementById('app'),b=document.getElementById('auth-screen');"
                + "return !!((a&&!a.hidden)||(b&&!b.hidden)||document.querySelector('.app-gate'));})()", (r) -> {
            if ("true".equals(r) || n > 40) { splashPageDone = true; maybeHideSplash(); }
            else splashHandler.postDelayed(() -> pollReady(n + 1), 250);
        });
    }

    /** Новая версия сайта скачивается заранее (пока приложение открыто или свёрнуто) — следующий запуск без ожидания. */
    private long prefetchAt;
    private boolean isNewerVersion(String candidate, String current) {
        if (candidate == null || candidate.isEmpty() || current == null || current.isEmpty()) return false;
        String[] a = candidate.split("\\.");
        String[] b = current.split("\\.");
        for (int i = 0; i < Math.max(a.length, b.length); i++) {
            int x = i < a.length ? parseVersionPart(a[i]) : 0;
            int y = i < b.length ? parseVersionPart(b[i]) : 0;
            if (x != y) return x > y;
        }
        return false;
    }

    private int parseVersionPart(String value) {
        try { return Integer.parseInt(value.replaceAll("[^0-9].*$", "")); }
        catch (Exception ignored) { return 0; }
    }

    private void prefetchSite() {
        long now = System.currentTimeMillis();
        // Предварительная загрузка не тратит мобильный трафик и не запускается в фоне/энергосбережении.
        if (!visible || !offline().unmetered() || DeviceProfile.powerSave(this)) return;
        if (now - prefetchAt < 6L * 60 * 60 * 1000) return;
        prefetchAt = now;
        new Thread(() -> {
            try {
                java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(SITE_ROOT + "version.json?t=" + now).openConnection();
                c.setConnectTimeout(8000); c.setReadTimeout(8000); c.setUseCaches(false);
                String v;
                try (InputStream in = c.getInputStream()) {
                    java.io.ByteArrayOutputStream b = new java.io.ByteArrayOutputStream();
                    byte[] buf = new byte[4096]; int r;
                    while ((r = in.read(buf)) > 0 && b.size() < 4096) b.write(buf, 0, r);
                    v = new JSONObject(b.toString("UTF-8")).optString("v", "");
                } finally { c.disconnect(); }
                if (v.isEmpty() || !isNewerVersion(v, bundledVersion())) return;
                for (String f : new String[] { "app.js", "app.css" }) {
                    WebResourceResponse res = shell().immutable(SITE_ROOT + f + "?v=" + v, f.endsWith(".js") ? "text/javascript" : "text/css");
                    if (res != null && res.getData() != null) try { res.getData().close(); } catch (Exception ignored) { /* ignore */ }
                }
                shell().saveIndex(SITE_ROOT, true);
            } catch (Exception e) {
                Log.w(TAG, "prefetch: " + e);
            }
        }).start();
    }

    /** Сохранить фото из чата в галерею (Pictures/MKW Music). */
    private void saveImage(String dataUrl, String name) {
        int comma = dataUrl.indexOf(',');
        if (!dataUrl.startsWith("data:image/") || comma < 0) { toastShort("Это фото нельзя сохранить"); return; }
        final String mime = dataUrl.substring(5, dataUrl.indexOf(';') > 0 ? dataUrl.indexOf(';') : comma);
        final String ext = mime.contains("png") ? "png" : mime.contains("webp") ? "webp" : "jpg";
        if (android.os.Build.VERSION.SDK_INT < 29 && checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] { android.Manifest.permission.WRITE_EXTERNAL_STORAGE }, 77);
            toastShort("Разрешите доступ к фото и нажмите «Сохранить» ещё раз");
            return;
        }
        new Thread(() -> {
            boolean ok = false;
            try {
                byte[] bytes = android.util.Base64.decode(dataUrl.substring(comma + 1), android.util.Base64.DEFAULT);
                String file = name.replaceAll("[^A-Za-z0-9_-]", "_") + "." + ext;
                if (android.os.Build.VERSION.SDK_INT >= 29) {
                    android.content.ContentValues cv = new android.content.ContentValues();
                    cv.put(android.provider.MediaStore.Images.Media.DISPLAY_NAME, file);
                    cv.put(android.provider.MediaStore.Images.Media.MIME_TYPE, mime);
                    cv.put(android.provider.MediaStore.Images.Media.RELATIVE_PATH, android.os.Environment.DIRECTORY_PICTURES + "/MKW Music");
                    cv.put(android.provider.MediaStore.Images.Media.IS_PENDING, 1);
                    android.content.ContentResolver cr = getContentResolver();
                    Uri u = cr.insert(android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI, cv);
                    if (u != null) {
                        try (java.io.OutputStream out = cr.openOutputStream(u)) { if (out != null) { out.write(bytes); ok = true; } }
                        cv.clear(); cv.put(android.provider.MediaStore.Images.Media.IS_PENDING, 0);
                        cr.update(u, cv, null, null);
                    }
                } else {
                    java.io.File dir = new java.io.File(android.os.Environment.getExternalStoragePublicDirectory(android.os.Environment.DIRECTORY_PICTURES), "MKW Music");
                    //noinspection ResultOfMethodCallIgnored
                    dir.mkdirs();
                    java.io.File f = new java.io.File(dir, file);
                    try (java.io.FileOutputStream out = new java.io.FileOutputStream(f)) { out.write(bytes); ok = true; }
                    android.media.MediaScannerConnection.scanFile(this, new String[] { f.getPath() }, new String[] { mime }, null);
                }
            } catch (Exception e) {
                Log.w(TAG, "saveimg: " + e);
            }
            final boolean done = ok;
            runOnUiThread(() -> toastShort(done ? "Фото сохранено в галерею" : "Не получилось сохранить фото"));
        }).start();
    }

    /** Explicit, user-initiated library metadata export via Android's Storage Access Framework.
     * No broad storage permission, no download of recordings, no automatic upload. */
    private void libraryExportResult(String id, String status) {
        if (id == null || id.isEmpty()) return;
        runJs("window.dispatchEvent(new CustomEvent('mkw-library-export',{detail:{id:"
                + JSONObject.quote(id) + ",status:" + JSONObject.quote(status) + "}}));");
    }

    private void saveLibraryExport(JSONObject request) {
        final String id = request.optString("id", "");
        final String name = request.optString("name", "");
        final String text = request.optString("data", "");
        if (!id.matches("exp-[0-9]{1,16}-[a-z0-9]{1,16}")) return;
        if (pendingLibraryExport != null || libraryExportWriting) {
            libraryExportResult(id, "error");
            return;
        }
        if (!name.matches("MKW-(likes|playlists|library)-[0-9]{4}-[0-9]{2}-[0-9]{2}\\.(csv|txt|json)")
                || text.isEmpty() || text.length() > MAX_LIBRARY_EXPORT) {
            libraryExportResult(id, "error");
            return;
        }
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        if (bytes.length > MAX_LIBRARY_EXPORT) {
            libraryExportResult(id, "error");
            return;
        }
        final String mime = name.endsWith(".csv") ? "text/csv" : name.endsWith(".json") ? "application/json" : "text/plain";
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(mime);
        intent.putExtra(Intent.EXTRA_TITLE, name);
        pendingLibraryExport = bytes;
        pendingLibraryExportId = id;
        try {
            startActivityForResult(intent, REQ_LIBRARY_EXPORT);
        } catch (Exception e) {
            pendingLibraryExport = null;
            pendingLibraryExportId = null;
            libraryExportResult(id, "error");
            toastShort("Не удалось открыть выбор папки");
        }
    }

    private void finishLibraryExport(int resultCode, Intent data) {
        final byte[] bytes = pendingLibraryExport;
        final String id = pendingLibraryExportId;
        pendingLibraryExport = null;
        pendingLibraryExportId = null;
        if (resultCode != RESULT_OK || data == null || data.getData() == null) {
            libraryExportResult(id, "cancelled");
            return;
        }
        if (bytes == null) {
            toastShort("Повторите экспорт: приложение было перезапущено");
            libraryExportResult(id, "error");
            return;
        }
        final Uri uri = data.getData();
        libraryExportWriting = true;
        new Thread(() -> {
            boolean saved = false;
            try (java.io.OutputStream out = getContentResolver().openOutputStream(uri, "w")) {
                if (out == null) throw new IOException("no output");
                out.write(bytes);
                out.flush();
                saved = true;
            } catch (Exception e) {
                saved = false; // Do not log the library contents, path, or account data.
            }
            final boolean ok = saved;
            runOnUiThread(() -> {
                libraryExportWriting = false;
                libraryExportResult(id, ok ? "ok" : "error");
                toastShort(ok ? "Файл MKW сохранён" : "Не удалось сохранить файл MKW");
            });
        }, "MKW-library-export").start();
    }

    private void toastShort(String t) { android.widget.Toast.makeText(this, t, android.widget.Toast.LENGTH_SHORT).show(); }

    private void hideSplash() {
        final View v = splash;
        if (v == null) return;
        splash = null;
        splashHandler.removeCallbacksAndMessages(null);
        v.animate().alpha(0f).setDuration(220).withEndAction(() -> root.removeView(v)).start();
    }

    /** Пока работает служба музыки, страница не узнаёт, что приложение свёрнуто (см. BgWebView). */
    static void holdVisible(final boolean on) {
        final AppActivity m = current;
        if (m == null) return;
        m.runOnUiThread(() -> {
            if (m.web instanceof BgWebView) ((BgWebView) m.web).setHold(on);
            // Повышенный приоритет нужен только пока реально играет музыка.
            if (Build.VERSION.SDK_INT >= 26 && m.web != null) {
                m.web.setRendererPriorityPolicy(
                        on ? WebView.RENDERER_PRIORITY_IMPORTANT : WebView.RENDERER_PRIORITY_BOUND,
                        !on);
            }
        });
    }

    // ---------- WebView ----------

    private void configure(WebView view) {
        WebSettings s = view.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setTextZoom(100);
        s.setUserAgentString(s.getUserAgentString() + " MKWApp/" + versionName());
        // как в обычном приложении: без полос прокрутки сбоку
        view.setVerticalScrollBarEnabled(false);
        view.setHorizontalScrollBarEnabled(false);
        // без «резинки» по краям: на странице свои плавные списки, а растягивание всего окна — лишняя работа для видеокарты
        view.setOverScrollMode(View.OVER_SCROLL_NEVER);
        // оболочки (MIUI, HiOS, ColorOS…) не должны сами «перекрашивать» страницу в тёмную тему — цвета у сайта свои
        try {
            if (WebViewFeature.isFeatureSupported(WebViewFeature.ALGORITHMIC_DARKENING)) {
                androidx.webkit.WebSettingsCompat.setAlgorithmicDarkeningAllowed(s, false);
            }
        } catch (Throwable ignored) { /* старый WebView — настройки нет */ }
        // В обычном режиме WebView может уступить память системе. PlaybackService поднимет
        // приоритет рендерера только на время фонового воспроизведения.
        if (Build.VERSION.SDK_INT >= 26) view.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_BOUND, true);
        warmWebConnections(view);

        view.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                if (!request.isForMainFrame()) return false;
                Uri uri = request.getUrl();
                if (isOurs(uri) || "about".equals(uri.getScheme())) return false;
                String scheme = uri.getScheme();
                if ("https".equals(scheme) || "http".equals(scheme) || "mailto".equals(scheme) || "tel".equals(scheme)) {
                    openExternal(uri);
                }
                return true;
            }

            @Override
            public void onPageStarted(WebView v, String url, android.graphics.Bitmap favicon) {
                pageReady = false;
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                pageReady = isOurs(url == null ? null : Uri.parse(url));
                if (pageReady && refreshWebCacheForVersion(v)) return;
                if (pageReady) maybeShowVersionWelcome();
                if (pageReady && !offlineShown && offline().online()) shell().saveIndex(SITE_ROOT);
                if (pageReady) v.postDelayed(AppActivity.this::prefetchSite, 20000);
                // Отдаём уже сохранённый FCM-токен странице сразу. Сетевой запрос обновления токена
                // нужен только при первом запуске или раз в 12 часов, а не при каждом reload WebView.
                if (pageReady) {
                    String cachedToken = PushService.token(AppActivity.this);
                    if (!cachedToken.isEmpty()) sendFcmToken(cachedToken);
                    long now = System.currentTimeMillis();
                    if (cachedToken.isEmpty() || now - prefs().getLong("fcm_checked", 0) > 12L * 60 * 60 * 1000) {
                        prefs().edit().putLong("fcm_checked", now).apply();
                        PushService.fetch(AppActivity.this, AppActivity.this::sendFcmToken);
                    }
                }
                if (pageReady && splash != null) {
                    v.evaluateJavascript("(function(){var e=document.getElementById('splash');if(e)e.remove();})()", null);
                    pollReady(0);
                }
                if (pageReady && pendingWave) { pendingWave = false; v.postDelayed(() -> runJs(WAVE_JS), 1500); }
                if (pageReady && pendingAdopt != null) {
                    String json = pendingAdopt;
                    pendingAdopt = null;
                    adopt(json);
                }
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest request) {
                return localImage(request);
            }

            @Override
            public void onReceivedError(WebView v, WebResourceRequest request, WebResourceError error) {
                if (!request.isForMainFrame()) return;
                int code = error.getErrorCode();
                if (code == ERROR_HOST_LOOKUP || code == ERROR_CONNECT || code == ERROR_TIMEOUT || code == ERROR_IO) {
                    // нет интернета: открываем сохранённую копию MKW — скачанная музыка играет и без сети
                    String saved = shell().index();
                    if (saved != null && !offlineShown) {
                        offlineShown = true;
                        v.loadDataWithBaseURL(SITE_ROOT, saved, "text/html", "UTF-8", SITE_ROOT);
                    } else {
                        v.loadDataWithBaseURL(null, OFFLINE_HTML, "text/html", "UTF-8", null);
                    }
                }
            }

            @Override
            public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detail) {
                final boolean crashed = detail != null && detail.didCrash();
                runOnUiThread(() -> onRendererGone(crashed));
                return true;
            }
        });

        view.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                try {
                    startActivityForResult(params.createIntent(), REQ_FILE);
                } catch (ActivityNotFoundException e) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }

            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> handlePermission(request));
            }

            @Override
            public void onPermissionRequestCanceled(final PermissionRequest request) {
                runOnUiThread(() -> {
                    if (pendingRequest == request) {
                        pendingRequest = null;
                        pendingResources = null;
                    }
                });
            }

            @Override
            public boolean onConsoleMessage(ConsoleMessage m) {
                if (debuggable) Log.d("MKWWeb", m.message() + " @" + m.sourceId() + ":" + m.lineNumber());
                return false;
            }

            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (customView != null) {
                    callback.onCustomViewHidden();
                    return;
                }
                customView = view;
                customCallback = callback;
                root.addView(view, new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                web.setVisibility(View.GONE);
                getWindow().getDecorView().setSystemUiVisibility(
                        View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                                | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
            }

            @Override
            public void onHideCustomView() {
                hideCustomView();
            }
        });

        view.setDownloadListener((url, userAgent, contentDisposition, mimeType, contentLength) -> {
            if (url != null && url.startsWith("https://")) {
                openExternal(Uri.parse(url));
            } else {
                Toast.makeText(this, "Скачивание файлов в приложении пока не работает (beta)", Toast.LENGTH_LONG).show();
            }
        });
    }

    /** Стикеры и картинки MKW лежат внутри приложения: открываются сразу и без траты интернета. */
    private WebResourceResponse localImage(WebResourceRequest request) {
        try {
            Uri u = request.getUrl();
            if (!"GET".equals(request.getMethod())) return null;
            // библиотека Firebase (адрес с версией не меняется) — из памяти приложения: быстрее и работает без интернета
            if ("www.gstatic.com".equals(u.getHost()) && u.getPath() != null && u.getPath().startsWith("/firebasejs/")) {
                return shell().immutable(u.toString(), "text/javascript");
            }
            if (!isOurs(u)) return null;
            String path = u.getPath();
            if (path == null) return null;
            if (path.startsWith("/__offline/")) return offline().serve(path, request.getRequestHeaders());
            // код сайта той же версии, что вшита в приложение, берём из приложения — запуск без ожидания сети
            if ("/app.js".equals(path) || "/app.css".equals(path)) {
                String v = u.getQueryParameter("v");
                if (v == null) return null;
                // другая версия, чем вшита в приложение, — сохраняем её у себя, чтобы следующий запуск (и без сети) был мгновенным
                if (v.isEmpty() || isNewerVersion(v, bundledVersion())) return shell().immutable(u.toString(), path.endsWith(".js") ? "text/javascript" : "text/css");
                Map<String, String> h = new HashMap<>();
                h.put("Cache-Control", "public, max-age=31536000, immutable");
                return new WebResourceResponse(path.endsWith(".js") ? "text/javascript" : "text/css", "utf-8", 200, "OK", h,
                        getAssets().open("site" + path));
            }
            if (!LOCAL_IMG.matcher(path).matches()) return null;
            InputStream in = getAssets().open("site" + path);
            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "public, max-age=86400");
            return new WebResourceResponse("image/webp", null, 200, "OK", headers, in);
        } catch (IOException e) {
            return null; // такого файла в приложении нет — берём с сайта
        }
    }

    private String bundledVer;

    /** Версия сайта, код которой лежит внутри приложения (assets/site/version.json). */
    private synchronized String bundledVersion() {
        if (bundledVer == null) {
            bundledVer = "";
            try (InputStream in = getAssets().open("site/version.json")) {
                java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
                byte[] buf = new byte[256];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                bundledVer = new JSONObject(out.toString("UTF-8")).optString("v", "");
            } catch (Exception ignored) {
                // кода сайта в приложении нет — всё грузится из сети
            }
        }
        return bundledVer;
    }

    // ---------- громкость телефона и устройство вывода ----------

    private BtHelper btHelper;

    private BtHelper bt() {
        if (btHelper == null) btHelper = new BtHelper(this, s -> runJs("window.__mkwBt&&window.__mkwBt(" + s + ")"));
        return btHelper;
    }

    /** Системное окно выбора, куда играть звук: там же можно отключить колонку и вернуться на динамик телефона. */
    private void openOutputSwitcher() {
        try {
            if (Build.VERSION.SDK_INT >= 34 && android.media.MediaRouter2.getInstance(this).showSystemOutputSwitcher()) return;
        } catch (Exception e) {
            Log.w(TAG, "output switcher", e);
        }
        try {
            if (Build.VERSION.SDK_INT >= 30) {
                startActivity(new Intent("com.android.settings.panel.action.MEDIA_OUTPUT")
                        .putExtra("com.android.settings.panel.extra.PACKAGE_NAME", getPackageName()));
                return;
            }
        } catch (Exception e) {
            Log.w(TAG, "output panel", e);
        }
        try {
            startActivity(new Intent(android.provider.Settings.ACTION_BLUETOOTH_SETTINGS));
        } catch (Exception e) {
            Log.w(TAG, "bluetooth settings", e);
        }
    }

    private android.media.AudioDeviceCallback audioDeviceCallback;
    private final Runnable audioRouteUpdate = this::replyAudio;
    private void watchAudioRoute() {
        if (audioDeviceCallback != null) return;
        try {
            android.media.AudioManager am = (android.media.AudioManager) getSystemService(AUDIO_SERVICE);
            audioDeviceCallback = new android.media.AudioDeviceCallback() {
                private void changed() {
                    if (root == null || !visible) return;
                    root.removeCallbacks(audioRouteUpdate);
                    root.postDelayed(audioRouteUpdate, 250);
                }
                @Override public void onAudioDevicesAdded(android.media.AudioDeviceInfo[] devices) { changed(); }
                @Override public void onAudioDevicesRemoved(android.media.AudioDeviceInfo[] devices) { changed(); }
            };
            am.registerAudioDeviceCallback(audioDeviceCallback, new Handler(android.os.Looper.getMainLooper()));
        } catch (Exception ignored) { audioDeviceCallback = null; }
    }
    private void unwatchAudioRoute() {
        if (root != null) root.removeCallbacks(audioRouteUpdate);
        if (audioDeviceCallback == null) return;
        try {
            android.media.AudioManager am = (android.media.AudioManager) getSystemService(AUDIO_SERVICE);
            am.unregisterAudioDeviceCallback(audioDeviceCallback);
        } catch (Exception ignored) {}
        audioDeviceCallback = null;
    }

    private void replyAudio() {
        try {
            android.media.AudioManager am = (android.media.AudioManager) getSystemService(AUDIO_SERVICE);
            JSONObject o = new JSONObject();
            int max = am.getStreamMaxVolume(android.media.AudioManager.STREAM_MUSIC);
            o.put("vol", max > 0 ? am.getStreamVolume(android.media.AudioManager.STREAM_MUSIC) / (double) max : 0);
            String kind = "phone", name = "";
            int best = 0;
            // Android 13+: report the route anticipated for media playback rather
            // than claiming every connected Bluetooth device is currently active.
            java.util.List<android.media.AudioDeviceInfo> outputs = java.util.Arrays.asList(
                    am.getDevices(android.media.AudioManager.GET_DEVICES_OUTPUTS));
            if (Build.VERSION.SDK_INT >= 33) {
                try {
                    java.util.List<android.media.AudioDeviceInfo> routed = am.getAudioDevicesForAttributes(
                            new android.media.AudioAttributes.Builder()
                                    .setUsage(android.media.AudioAttributes.USAGE_MEDIA)
                                    .setContentType(android.media.AudioAttributes.CONTENT_TYPE_MUSIC).build());
                    if (routed != null && !routed.isEmpty()) outputs = routed;
                } catch (Exception ignored) {}
            }
            for (android.media.AudioDeviceInfo d : outputs) {
                int t = d.getType();
                int rank; String k;
                if (t == 8 || t == 26 || t == 27 || t == 23 || t == 30) { rank = 3; k = "bt"; }       // Bluetooth A2DP / LE / слуховой аппарат
                else if (t == 3 || t == 4 || t == 22) { rank = 2; k = "wired"; }                     // проводные и USB-наушники
                else continue;
                if (rank > best) {
                    best = rank; kind = k;
                    CharSequence pn = d.getProductName();
                    name = pn == null ? "" : pn.toString();
                }
            }
            o.put("kind", kind);
            if ("bt".equals(kind)) o.put("bat", bt().connectedBattery());
            o.put("name", clip(name, 80));
            runJs("window.__mkwAudio&&window.__mkwAudio(" + o + ")");
        } catch (Exception e) {
            Log.w(TAG, "audio state", e);
        }
    }

    private void setVolume(JSONObject o) {
        try {
            android.media.AudioManager am = (android.media.AudioManager) getSystemService(AUDIO_SERVICE);
            int max = am.getStreamMaxVolume(android.media.AudioManager.STREAM_MUSIC);
            int cur = am.getStreamVolume(android.media.AudioManager.STREAM_MUSIC);
            int next;
            if (o.has("v")) next = (int) Math.round(Math.max(0, Math.min(1, o.optDouble("v", 0))) * max);
            else next = cur + (o.optInt("step", 0) > 0 ? 1 : -1) * Math.max(1, Math.round(max * 0.15f));
            next = Math.max(0, Math.min(max, next));
            am.setStreamVolume(android.media.AudioManager.STREAM_MUSIC, next, o.optBoolean("ui", false) ? android.media.AudioManager.FLAG_SHOW_UI : 0);
        } catch (Exception e) {
            Log.w(TAG, "set volume", e); // например, режим «Не беспокоить» запретил менять громкость
        }
        replyAudio();
    }

    private void interceptLocalImages() {
        try {
            ServiceWorkerController.getInstance().setServiceWorkerClient(new ServiceWorkerClient() {
                @Override
                public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) {
                    return localImage(request);
                }
            });
        } catch (Exception e) {
            Log.w(TAG, "service worker client", e);
        }
    }

    // ---------- мост «сайт ↔ приложение» ----------

    private void installBridge() {
        try {
            if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
                    || !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
                Log.w(TAG, "WebView без поддержки моста: уведомления и фон отключены");
                return;
            }
            Set<String> origins = new HashSet<>();
            origins.add("https://mkwmusic.ru");
            origins.add("https://www.mkwmusic.ru");
            WebViewCompat.addWebMessageListener(web, "MKWAndroid", origins, new WebViewCompat.WebMessageListener() {
                @Override
                public void onPostMessage(WebView v, WebMessageCompat message, Uri sourceOrigin,
                                          boolean isMainFrame, JavaScriptReplyProxy reply) {
                    if (!isMainFrame || !isOurs(sourceOrigin)) return;
                    String data = message.getData();
                    if (data == null || data.length() > 16 * 1024 * 1024) return;
                    try {
                        handleMessage(new JSONObject(data));
                    } catch (Exception e) {
                        Log.w(TAG, "bad message", e);
                    }
                }
            });
            registerShim();
        } catch (Exception e) {
            Log.w(TAG, "bridge", e);
        }
    }

    private void registerShim() {
        try {
            String src = shimSource();
            if (src.isEmpty()) return;
            if (shimHandler != null) shimHandler.remove();
            Set<String> origins = new HashSet<>();
            origins.add("https://mkwmusic.ru");
            origins.add("https://www.mkwmusic.ru");
            shimHandler = WebViewCompat.addDocumentStartJavaScript(web, src, origins);
        } catch (Exception e) {
            Log.w(TAG, "shim", e);
        }
    }

    private String shimSource() {
        try {
            if (shimTemplate == null) {
                try (InputStream in = getAssets().open("mkw-shim.js")) {
                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                    byte[] buf = new byte[4096];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                    shimTemplate = out.toString("UTF-8");
                }
            }
            JSONObject init = new JSONObject();
            init.put("v", versionName());
            init.put("perm", notifState());
            init.put("dev", DeviceProfile.read(this));
            init.put("lyricWidget", WidgetKit.hasLyrics(this));
            // страницу пересоздали, пока играла музыка: она сама продолжит трек с того же места
            if (resumeOnLoad) init.put("resume", System.currentTimeMillis());
            return shimTemplate.replace("__MKW_INIT__", init.toString());
        } catch (Exception e) {
            Log.w(TAG, "shim source", e);
            return "";
        }
    }

    /** Значок приложения: включаем выбранный ярлык и выключаем остальные. Приложение при этом не закрывается. */
    private void setIcon(String id) {
        String want = "classic".equals(id) ? ".IconClassic" : "star".equals(id) ? ".IconStar" : ".MainActivity";
        String[] all = {".MainActivity", ".IconClassic", ".IconStar"};
        try {
            PackageManager pm = getPackageManager();
            // сначала включаем новый, потом выключаем старые — значок не пропадает даже на мгновение
            pm.setComponentEnabledSetting(new android.content.ComponentName(getPackageName(), "ru.mkwmusic.app" + want),
                    PackageManager.COMPONENT_ENABLED_STATE_ENABLED, PackageManager.DONT_KILL_APP);
            for (String n : all) {
                if (n.equals(want)) continue;
                pm.setComponentEnabledSetting(new android.content.ComponentName(getPackageName(), "ru.mkwmusic.app" + n),
                        PackageManager.COMPONENT_ENABLED_STATE_DISABLED, PackageManager.DONT_KILL_APP);
            }
        } catch (Exception e) {
            Log.w(TAG, "icon", e);
        }
    }

    private void handleMessage(JSONObject o) {
        String type = o.optString("t", "");
        switch (type) {
            case "media":
                String art = o.optString("art", "");
                PlaybackService.push(this, o.optString("title", ""), o.optString("artist", ""),
                        art.startsWith("https://") ? art : "", o.optBoolean("playing", false), o.optBoolean("wave", false));
                break;
            case "pos":
                PlaybackService.position(o.optDouble("d", 0), o.optDouble("p", 0), o.optDouble("r", 1));
                break;
            case "audio":
                replyAudio();
                break;
            case "vol":
                setVolume(o);
                break;
            case "btscan":
                bt().scan();
                break;
            case "btstop":
                bt().stop();
                break;
            case "btstate":
                bt().push();
                break;
            case "bton":
                bt().enable();
                break;
            case "btpair":
                if (!bt().pair(o.optString("a", ""))) runJs("window.__mkwBtFail&&window.__mkwBtFail()");
                bt().push();
                break;
            case "icon":
                setIcon(o.optString("id", ""));
                break;
            case "diag":
                runJs("window.__mkwDiag&&window.__mkwDiag(" + DeviceProfile.diag(this) + ")");
                break;
            case "keepon":
                if (o.optBoolean("on", false)) getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                break;
            case "hz": {
                // max — самая высокая частота; auto — решает сам телефон (LTPO-экраны снижают её в покое и поднимают при касании);
                // low — 60 Гц (нагрев, энергосбережение)
                String mode = o.optString("mode", o.optBoolean("max", true) ? "max" : "low");
                if (!mode.equals(hzMode)) setDisplayMode(mode);
                break;
            }
            case "outswitch":
                openOutputSwitcher();
                break;
            case "bt":
                try {
                    startActivity(new Intent(android.provider.Settings.ACTION_BLUETOOTH_SETTINGS));
                } catch (Exception e) {
                    Log.w(TAG, "bluetooth settings", e);
                }
                break;
            case "notify":
                if (o.optString("tag", "").startsWith("call-")) {
                    Notifier.call(this, clip(o.optString("title", ""), 120), clip(o.optString("body", ""), 400),
                            clip(o.optString("tag", ""), 64));
                } else {
                    Notifier.message(this, clip(o.optString("title", ""), 120), clip(o.optString("body", ""), 400),
                            clip(o.optString("tag", ""), 64));
                }
                break;
            case "perm":
                requestNotifications(null);
                break;
            case "handoff":
                startHandoff();
                break;
            case "widgetstatus":
                runJs("window.__mkwLyricsWidgetInstalled="+WidgetKit.hasLyrics(this)+";window.dispatchEvent(new Event('mkw-widget-status'));");
                break;
            case "widgetlyrics":
                WidgetKit.lyrics(this, clip(o.optString("title",""),160), clip(o.optString("artist",""),160),
                        clip(o.optString("line",""),240),clip(o.optString("previous",""),180),clip(o.optString("next",""),180),o.optInt("progress",-1));
                break;
            case "pinwidget": {
                int k = Math.max(0, Math.min(6, o.optInt("kind", 0)));
                if (!WidgetKit.pin(this, k)) {
                    new AlertDialog.Builder(this).setTitle("Добавить виджет")
                            .setMessage("Ваш рабочий стол не даёт добавить виджет из приложения. Сделайте так: долгое нажатие на пустом месте рабочего стола → «Виджеты» → MKW Music → выберите нужный и перетащите.")
                            .setPositiveButton("Понятно", null).show();
                }
                break;
            }
            case "off":
                offline().push();
                break;
            case "offdl":
                offline().download(o, o.optBoolean("wifiOnly", true));
                break;
            case "offput":
                offline().put(o);
                break;
            case "offrm":
                offline().remove(clip(o.optString("id", ""), 200));
                break;
            case "offclear":
                offline().clear();
                break;
            case "checkupdate":
                checkUpdateNow();
                break;
            case "savelibrary":
                saveLibraryExport(o);
                break;
            case "saveimg":
                saveImage(o.optString("d", ""), clip(o.optString("n", "MKW"), 60));
                break;
            case "ready":
                splashPageDone = true;
                maybeHideSplash();
                break;
            case "fsi":
                if (o.optBoolean("open", false)) {
                    if (Notifier.fullScreenOk(this)) android.widget.Toast.makeText(this, "Уже включено: звонки откроются на весь экран", android.widget.Toast.LENGTH_SHORT).show();
                    else Notifier.openFullScreenSettings(this);
                }
                runJs("window.__mkwFsi=" + Notifier.fullScreenOk(this) + ";window.dispatchEvent(new Event('mkw-fsi'))");
                break;
            default:
                break;
        }
    }

    /** Выполнить код на странице — только если сейчас открыт наш сайт. */
    void runJs(final String js) {
        runOnUiThread(() -> {
            try {
                String url = web == null ? null : web.getUrl();
                if (url != null && isOurs(Uri.parse(url))) web.evaluateJavascript(js, null);
            } catch (Exception e) {
                Log.w(TAG, "runJs", e);
            }
        });
    }

    // ---------- вход «Продолжить с сайта» ----------

    /**
     * Приложение выдаёт одноразовый код и открывает в браузере mkwmusic.ru/?apk=handoff&s=код.
     * Если вы там уже вошли, страница вернёт сюда вход (mkwmusic://handoff) вместе с этим кодом.
     * Без совпадающего кода присланное игнорируется — чужая ссылка не сможет подменить ваш аккаунт.
     */
    private void startHandoff() {
        byte[] r = new byte[16];
        new SecureRandom().nextBytes(r);
        StringBuilder sb = new StringBuilder();
        for (byte b : r) sb.append(String.format("%02x", b));
        String nonce = sb.toString();
        prefs().edit().putString("ho_nonce", nonce).putLong("ho_exp", System.currentTimeMillis() + 10 * 60 * 1000L).apply();
        openExternal(Uri.parse(HOME + "?apk=handoff&s=" + nonce));
    }

    private void handleIntent(Intent in) {
        if (in == null) return;
        if (in.getBooleanExtra("widget_wave", false)) {
            in.removeExtra("widget_wave");
            if (pageReady) runJs(WAVE_JS); else pendingWave = true;
        }
        Uri d = in.getData();
        if (d == null || !"mkwmusic".equals(d.getScheme()) || !"handoff".equals(d.getHost())) return;
        String s = in.getStringExtra("s");
        String u = in.getStringExtra("u");
        in.setData(null);
        SharedPreferences p = prefs();
        String nonce = p.getString("ho_nonce", "");
        long exp = p.getLong("ho_exp", 0);
        p.edit().remove("ho_nonce").remove("ho_exp").apply();
        boolean ok = s != null && u != null && !nonce.isEmpty() && System.currentTimeMillis() <= exp
                && u.length() < 24000
                && MessageDigest.isEqual(nonce.getBytes(StandardCharsets.UTF_8), s.getBytes(StandardCharsets.UTF_8));
        if (!ok) {
            Toast.makeText(this, "Вход с сайта не подтверждён. Войдите по нику и паролю", Toast.LENGTH_LONG).show();
            return;
        }
        Toast.makeText(this, "Входим…", Toast.LENGTH_SHORT).show();
        if (pageReady) adopt(u); else pendingAdopt = u;
    }

    private void adopt(String json) {
        runJs("window.__mkwAdopt&&window.__mkwAdopt(" + JSONObject.quote(json) + ")");
    }

    // ---------- разрешения ----------

    private String notifState() {
        if (Notifier.enabled(this)) return "granted";
        return prefs().getBoolean("notif_asked", false) ? "denied" : "default";
    }

    /** Разрешение на уведомления (Android 13+): при отказе навсегда открываем настройки приложения. */
    private void requestNotifications(Runnable done) {
        if (Build.VERSION.SDK_INT < 33 || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) {
            reportNotif();
            if (done != null) done.run();
            return;
        }
        boolean asked = prefs().getBoolean("notif_asked", false);
        if (asked && !shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)) {
            Toast.makeText(this, "Включите уведомления для MKW Music в настройках", Toast.LENGTH_LONG).show();
            try {
                startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()));
            } catch (Exception ignored) {
                // настроек нет — ничего не делаем
            }
            reportNotif();
            if (done != null) done.run();
            return;
        }
        prefs().edit().putBoolean("notif_asked", true).apply();
        afterNotif = done;
        requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF);
    }

    private void reportNotif() {
        registerShim();
        runJs("window.__mkwPerm&&window.__mkwPerm('" + (Notifier.enabled(this) ? "granted" : "denied") + "')");
    }

    /** Один раз при первом запуске: уведомления и работа в фоне «без ограничений». */
    private void firstRunSetup() {
        SharedPreferences p = prefs();
        if (p.getBoolean("setup_done", false) || isFinishing()) return;
        setupShowing = true;
        new AlertDialog.Builder(this)
                .setTitle("Настроим MKW Music")
                .setMessage("Чтобы музыка играла при выключенном экране, а сообщения и звонки не пропадали, "
                        + "разрешите:\n\n• уведомления\n• работу без ограничений по батарее\n\n"
                        + "Камера и микрофон спросят отдельно — когда вы включите жесты, голос или распознавание песни.")
                .setCancelable(false)
                .setPositiveButton("Продолжить", (d, w) -> {
                    p.edit().putBoolean("setup_done", true).apply();
                    setupShowing = false;
                    requestNotifications(this::askBattery);
                })
                .setNegativeButton("Позже", (d, w) -> {
                    p.edit().putBoolean("setup_done", true).apply();
                    setupShowing = false;
                })
                .show();
    }

    private void askBattery() {
        try {
            PowerManager pm = getSystemService(PowerManager.class);
            if (pm != null && !pm.isIgnoringBatteryOptimizations(getPackageName())) {
                startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                        Uri.parse("package:" + getPackageName())));
            }
        } catch (Exception ignored) {
            // на этом телефоне окна нет — настройка в «Батарея» вручную
        }
    }

    private void handlePermission(PermissionRequest request) {
        if (!isOurs(request.getOrigin())) {
            request.deny();
            return;
        }
        List<String> resources = new ArrayList<>();
        List<String> needed = new ArrayList<>();
        for (String r : request.getResources()) {
            String perm = androidPermission(r);
            if (perm == null) continue;
            resources.add(r);
            if (checkSelfPermission(perm) != PackageManager.PERMISSION_GRANTED) needed.add(perm);
        }
        if (resources.isEmpty()) {
            request.deny();
            return;
        }
        if (needed.isEmpty()) {
            request.grant(resources.toArray(new String[0]));
            return;
        }
        if (pendingRequest != null) { try { pendingRequest.deny(); } catch (IllegalStateException ignored) {} }
        pendingRequest = request;
        pendingResources = resources.toArray(new String[0]);
        requestPermissions(needed.toArray(new String[0]), REQ_PERM);
    }

    private static String androidPermission(String webResource) {
        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(webResource)) return Manifest.permission.RECORD_AUDIO;
        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(webResource)) return Manifest.permission.CAMERA;
        return null;
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == BtHelper.REQ) {
            if (bt().hasPerm()) bt().scan(); else bt().push();
            return;
        }
        if (requestCode == REQ_NOTIF) {
            reportNotif();
            Runnable next = afterNotif;
            afterNotif = null;
            if (next != null) next.run();
            return;
        }
        if (requestCode != REQ_PERM || pendingRequest == null) return;
        PermissionRequest request = pendingRequest;
        String[] resources = pendingResources;
        pendingRequest = null;
        pendingResources = null;
        List<String> granted = new ArrayList<>();
        for (String r : resources) {
            String perm = androidPermission(r);
            if (perm != null && checkSelfPermission(perm) == PackageManager.PERMISSION_GRANTED) granted.add(r);
        }
        try { if (granted.isEmpty()) request.deny(); else request.grant(granted.toArray(new String[0])); }
        catch (IllegalStateException ignored) { Log.d(TAG, "WebView permission request already cancelled"); }
    }

    // ---------- обновления ----------

    private int versionCode() {
        try {
            return getPackageManager().getPackageInfo(getPackageName(), 0).versionCode;
        } catch (PackageManager.NameNotFoundException e) {
            return 0;
        }
    }

    private AlertDialog forcedDialog;

    /** Приложение сейчас на экране — уведомления из FCM не дублируем. */
    static volatile boolean visible;

    /** Обязательное обновление: окно нельзя закрыть, приложение ждёт установки новой версии. */
    private Updater updaterObj;
    private String updVersion = "";

    synchronized Updater updater() {
        if (updaterObj == null) updaterObj = new Updater(this);
        return updaterObj;
    }

    private void showForced() {
        if (isFinishing() || (forcedDialog != null && forcedDialog.isShowing()) || (updaterObj != null && updaterObj.running())) return;
        SharedPreferences p = prefs();
        if (p.getInt("upd_need_build", 0) <= versionCode()) return;
        forcedDialog = new AlertDialog.Builder(this)
                .setTitle("Нужно обновить MKW Music")
                .setMessage("Вышла версия " + p.getString("upd_need_ver", "") + ". MKW загрузит обновление и запустит установку. "
                        + "Если Android потребует подтверждение, появится системное окно. Ваши данные сохранятся.")
                .setCancelable(false)
                .setPositiveButton("Обновить", (d, w) -> updater().start(p.getString("upd_need_ver", ""), false, true))
                .show();
    }

    // Странице нужно знать, видит ли человек приложение на самом деле: пока играет музыка, WebView «думает», что он на экране
    // (иначе звук встанет на паузу), и без этой подсказки сообщения и звонки в фоне не показывались бы уведомлением.
    @Override
    protected void onStart() {
        super.onStart();
        visible = true;
        if (recoverPending) { recoverPending = false; recreate(); return; }
        runJs("window.__mkwFg=true;window.dispatchEvent(new Event('mkw-fg'))");
        watchPerf();
        watchAudioRoute();
        pushPerf();
        pushNetwork();
        if (root != null) { root.removeCallbacks(perfTick); root.postDelayed(perfTick, 30000); root.postDelayed(this::checkAlive, 1200); }
    }

    @Override
    protected void onStop() {
        super.onStop();
        visible = false;
        unwatchPerf();
        unwatchAudioRoute();
        runJs("window.__mkwFg=false;window.dispatchEvent(new Event('mkw-fg'))");
        // после звонка приложение не должно оставаться поверх экрана блокировки
        try { if (android.os.Build.VERSION.SDK_INT >= 27) setShowWhenLocked(false); } catch (Exception ignored) { /* не критично */ }
    }

    /** Android 14+: если звонки на весь экран выключены — один раз объясняем и предлагаем включить. */
    private void askFullScreenOnce() {
        if (isFinishing() || Notifier.fullScreenOk(this) || !Notifier.enabled(this)) return;
        android.content.SharedPreferences p = getSharedPreferences("mkw", MODE_PRIVATE);
        if (p.getBoolean("fsiAsked", false)) return;
        p.edit().putBoolean("fsiAsked", true).apply();
        new AlertDialog.Builder(this)
                .setTitle("Звонки на весь экран")
                .setMessage("Чтобы входящий звонок от друга открывался на весь экран, как обычный звонок, даже на заблокированном телефоне — разрешите это MKW. Иначе звонок придёт простым уведомлением.")
                .setPositiveButton("Включить", (d, w) -> Notifier.openFullScreenSettings(this))
                .setNegativeButton("Не сейчас", null)
                .show();
    }

    /** Открыли по входящему звонку: показываем поверх экрана блокировки и включаем экран. */
    private void wakeForCall(Intent i) {
        if (i == null || !i.getBooleanExtra("call", false)) return;
        try {
            if (android.os.Build.VERSION.SDK_INT >= 27) { setShowWhenLocked(true); setTurnScreenOn(true); }
            else getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | android.view.WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        } catch (Exception ignored) { /* не критично */ }
        i.removeExtra("call");
        Notifier.cancelCalls(this);
    }

    @Override
    protected void onResume() {
        super.onResume();
        runJs("window.__mkwFsi=" + Notifier.fullScreenOk(this) + ";window.dispatchEvent(new Event('mkw-fsi'))");
        pushNetwork();
        if (root != null) { root.removeCallbacks(audioRouteUpdate); root.postDelayed(audioRouteUpdate, 300); }
        if (root != null) root.postDelayed(this::askFullScreenOnce, 6000);
        wakeForCall(getIntent());
        if (updaterObj != null) updaterObj.onResume(updVersion.isEmpty() ? prefs().getString("upd_need_ver", "") : updVersion,
                prefs().getInt("upd_need_build", 0) > versionCode());
        Notifier.cancelCalls(this);
        showForced();
        if (root != null) root.postDelayed(this::checkUpdate, 3000);
    }

    /** Один раз после установки 2.2.0 показываем заметку о системе MKW Android. */
    private void maybeShowVersionWelcome() {
        if (!"2.2.0".equals(versionName())) return;
        final String key = "welcome_shown_2_2_0";
        if (prefs().getBoolean(key, false) || root == null) return;
        root.postDelayed(() -> {
            if (isFinishing() || setupShowing || !pageReady || prefs().getBoolean(key, false)) return;
            prefs().edit().putBoolean(key, true).apply();
            new AlertDialog.Builder(AppActivity.this)
                    .setTitle("Вышло MKW Music 2.2.0")
                    .setMessage("MKW Android 2.2: исправлены зависания резервного поиска и получения аудиопотока, ускорено переключение между источниками. Поиск учитывает реальную задержку VPN, мобильную сеть и Wi-Fi. Умнее расходуются ОЗУ, трафик и заряд, а переходы подстраиваются под возможности телефона.")
                    .setPositiveButton("Понятно", null)
                    .show();
        }, 2200);
    }

    private void checkUpdate() {
        if (isFinishing() || setupShowing) return;
        SharedPreferences p = prefs();
        long now = System.currentTimeMillis();
        if (now - p.getLong("upd_last", 0) < UPDATE_EVERY_MS) return;
        p.edit().putLong("upd_last", now).apply();
        final String current = versionName();
        UpdateChecker.check(current, versionCode(), (version, build, forced) -> runOnUiThread(() -> {
            if (isFinishing()) return;
            if (forced) {
                p.edit().putInt("upd_need_build", build > 0 ? build : versionCode() + 1).putString("upd_need_ver", version).apply();
                updVersion = version;
                if (offline().unmetered()) updater().start(version, true, true);
                else showForced();
                return;
            }
            String key = version + "#" + build;
            updVersion = version;
            // на Wi-Fi обновление скачивается само и тихо — останется только нажать «Установить»
            // выбрали «Нет, остаться» — про эту версию больше не спрашиваем
            if (key.equals(p.getString("upd_skip", "")) || version.equals(p.getString("upd_skip_ver", ""))) return;
            if (offline().unmetered()) { updater().start(version, true, false); return; }
            new AlertDialog.Builder(this)
                    .setTitle("Вышла новая версия " + version)
                    .setMessage("Хотите обновить? Это необязательно: ваша версия " + current + " продолжит работать. "
                            + "Новая встанет поверх, вход и данные сохранятся. Что нового — Профиль → О MKW.")
                    .setPositiveButton("Обновить", (d, w) -> updater().start(version, false, false))
                    .setNegativeButton("Нет, остаться", (d, w) -> p.edit().putString("upd_skip", key).apply())
                    .show();
        }));
    }

    /** Ручная проверка из настроек: всегда отвечает — либо предлагает скачать, либо говорит, что версия последняя. */
    private void checkUpdateNow() {
        final String current = versionName();
        android.widget.Toast.makeText(this, "Проверяем обновления…", android.widget.Toast.LENGTH_SHORT).show();
        UpdateChecker.check(current, versionCode(), new UpdateChecker.Callback() {
            @Override
            public void onNewer(String version, int build, boolean forced) {
                runOnUiThread(() -> {
                    if (isFinishing()) return;
                    if (forced) {
                        prefs().edit().putInt("upd_need_build", build > 0 ? build : versionCode() + 1)
                                .putString("upd_need_ver", version).apply();
                        updVersion = version;
                        if (offline().unmetered()) updater().start(version, true, true);
                        else showForced();
                        return;
                    }
                    new AlertDialog.Builder(AppActivity.this)
                            .setTitle("Вышла новая версия " + version)
                            .setMessage("У вас " + current + ". MKW скачает APK и запустит установку. Если Android попросит подтверждение, появится системное окно. Данные и вход сохранятся.")
                            .setPositiveButton("Обновить", (d, w) -> updater().start(version, false, false))
                            .setNegativeButton("Позже", null)
                            .show();
                });
            }

            @Override
            public void onNone(boolean error) {
                runOnUiThread(() -> {
                    if (isFinishing()) return;
                    android.widget.Toast.makeText(AppActivity.this,
                            error ? "Не получилось проверить. Проверьте интернет и попробуйте ещё раз"
                                    : "У вас последняя версия — " + current,
                            android.widget.Toast.LENGTH_LONG).show();
                });
            }
        });
    }

    /** Экран 120 Гц: просим самый плавный режим, который умеет дисплей (иначе WebView может остаться на 60). */
    private void preferSmoothDisplay() { preferDisplay(true); }

    private boolean hzMax = true;

    /**
     * max = true — самый плавный режим экрана (90/120/144 Гц). max = false — спокойные 60 Гц:
     * так страница просит, когда телефон греется или включено энергосбережение (вдвое меньше кадров — меньше тепла).
     */
    private String hzMode = "max";

    private void setDisplayMode(String mode) {
        if ("auto".equals(mode)) {
            try {
                android.view.WindowManager.LayoutParams lp = getWindow().getAttributes();
                lp.preferredDisplayModeId = 0;
                lp.preferredRefreshRate = 0;
                getWindow().setAttributes(lp);
            } catch (Exception ignored) { /* остаётся как было */ }
            hzMax = false;
        } else {
            preferDisplay("max".equals(mode));
        }
        hzMode = mode;
    }

    private void preferDisplay(boolean max) {
        try {
            android.view.Display d = getWindowManager().getDefaultDisplay();
            android.view.Display.Mode cur = d.getMode(), best = cur;
            for (android.view.Display.Mode m : d.getSupportedModes()) {
                if (m.getPhysicalWidth() != cur.getPhysicalWidth() || m.getPhysicalHeight() != cur.getPhysicalHeight()) continue;
                float r = m.getRefreshRate(), b = best.getRefreshRate();
                if (max ? r > b : (Math.abs(r - 60f) < Math.abs(b - 60f))) best = m;
            }
            android.view.WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.preferredDisplayModeId = best.getModeId();
            lp.preferredRefreshRate = best.getRefreshRate(); // часть оболочек смотрит только на это поле
            getWindow().setAttributes(lp);
            hzMax = max;
        } catch (Exception ignored) {
            // не получилось — остаётся режим по умолчанию
        }
    }

    // ---------- нагрев, энергосбережение, память: страница сама убавляет эффекты ----------

    private Object thermalListener;
    private android.content.BroadcastReceiver saverReceiver;

    private int lastPerf = -1;
    private void pushPerf() {
        int th = DeviceProfile.thermal(this);
        boolean sv = DeviceProfile.powerSave(this);
        int key = th * 2 + (sv ? 1 : 0);
        lastPerf = key;
        runJs("window.__mkwPerf&&window.__mkwPerf({thermal:" + th + ",saver:" + sv + ",batt:" + DeviceProfile.batteryTemp(this) + "})");
    }

    /** Раз в 30 секунд, пока приложение на экране: нагрев по температуре батареи (не на всех телефонах о нём сообщает сам Android). */
    private final Runnable perfTick = new Runnable() {
        @Override
        public void run() {
            if (!visible || root == null) return;
            int key = DeviceProfile.thermal(AppActivity.this) * 2 + (DeviceProfile.powerSave(AppActivity.this) ? 1 : 0);
            if (key != lastPerf) pushPerf();
            root.postDelayed(this, 30000);
        }
    };

    // ---------- страница «умерла» (чёрный экран) ----------
    private boolean recoverPending = false;
    private int crashes = 0;
    private long crashWindow = 0;

    /** Процесс, который рисует страницу, упал или его выгрузила система ради памяти: собираем экран заново. */
    private void onRendererGone(boolean crashed) {
        Log.w(TAG, crashed ? "renderer crashed" : "renderer killed by system");
        long now = android.os.SystemClock.elapsedRealtime();
        if (now - crashWindow > 120000) { crashWindow = now; crashes = 0; }
        crashes++;
        // экран выключен, а музыка играла: систему выгрузила страницу ради памяти — собираем её сразу, и трек продолжится
        if (!visible && PlaybackService.playingNow() && crashes <= 3) { rebuildWeb(true); return; }
        if (!visible) { recoverPending = true; return; } // приложение свёрнуто — соберём, когда его откроют
        if (crashes > 3) {
            Toast.makeText(this, "MKW не может отрисовать экран. Перезапустите приложение или обновите Android System WebView", Toast.LENGTH_LONG).show();
            return;
        }
        recreate();
    }

    private boolean resumeOnLoad = false;

    /** Новая страница вместо выгруженной — без пересоздания экрана (можно и при выключенном экране). */
    private void rebuildWeb(boolean resume) {
        try {
            WebView old = web;
            if (old != null) { root.removeView(old); try { old.destroy(); } catch (Exception ignored) { /* уже мёртвая */ } }
            resumeOnLoad = resume;
            web = new BgWebView(this);
            web.setBackgroundColor(BG);
            root.addView(web, 0, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            configure(web);
            installBridge();
            interceptLocalImages();
            if (PlaybackService.alive() && web instanceof BgWebView) ((BgWebView) web).setHold(true);
            pageReady = false;
            web.loadUrl(startUrl(getIntent()));
        } catch (Exception e) {
            Log.w(TAG, "rebuild web", e);
            recoverPending = true;
        }
    }

    /** Вернулись в приложение: проверяем, что страница живая и отвечает; если молчит 3 секунды — перезагружаем. */
    private void checkAlive() {
        final WebView w = web;
        // только когда страница уже один раз полностью загрузилась — при первом запуске не мешаем ей грузиться
        if (w == null || root == null || !pageReady || !splashPageDone) return;
        final boolean[] ok = { false };
        try { w.evaluateJavascript("1", (v) -> ok[0] = true); } catch (Exception e) { return; }
        root.postDelayed(() -> {
            if (!ok[0] && visible && web == w) {
                Log.w(TAG, "page not responding — reload");
                try { w.reload(); } catch (Exception ignored) { /* соберётся при следующем входе */ }
            }
        }, 3000);
    }

    private void watchPerf() {
        try {
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            if (Build.VERSION.SDK_INT >= 29 && pm != null && thermalListener == null) {
                PowerManager.OnThermalStatusChangedListener l = (status) -> pushPerf();
                pm.addThermalStatusListener(getMainExecutor(), l);
                thermalListener = l;
            }
            if (saverReceiver == null) {
                saverReceiver = new android.content.BroadcastReceiver() {
                    @Override
                    public void onReceive(android.content.Context c, Intent i) { pushPerf(); }
                };
                registerReceiver(saverReceiver, new android.content.IntentFilter(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED));
            }
        } catch (Exception e) {
            Log.w(TAG, "perf watch", e);
        }
    }

    private void unwatchPerf() {
        try {
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            if (Build.VERSION.SDK_INT >= 29 && pm != null && thermalListener != null) {
                pm.removeThermalStatusListener((PowerManager.OnThermalStatusChangedListener) thermalListener);
            }
            thermalListener = null;
            if (saverReceiver != null) { unregisterReceiver(saverReceiver); saverReceiver = null; }
        } catch (Exception ignored) { /* уже снято */ }
    }

    /** Android просит освободить память — страница сбрасывает кэши и убирает с экрана то, что не видно. */
    @Override
    public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        if (level == TRIM_MEMORY_UI_HIDDEN || level >= TRIM_MEMORY_RUNNING_LOW) {
            runJs("window.__mkwPerf&&window.__mkwPerf({mem:" + level + "})");
        }
        if (level >= TRIM_MEMORY_RUNNING_LOW) PlaybackService.trimMemory(level);
    }

    // ---------- окно ----------

    private void hideCustomView() {
        if (customView == null) return;
        root.removeView(customView);
        customView = null;
        web.setVisibility(View.VISIBLE);
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
        if (customCallback != null) {
            customCallback.onCustomViewHidden();
            customCallback = null;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_LIBRARY_EXPORT) { finishLibraryExport(resultCode, data); return; }
        if (requestCode != REQ_FILE || fileCallback == null) return;
        // выбор нескольких фото (Google Фото, «Готово») приходит списком ClipData — стандартный разбор его не видит
        Uri[] res = null;
        if (resultCode == RESULT_OK && data != null) {
            android.content.ClipData cd = data.getClipData();
            if (cd != null && cd.getItemCount() > 0) {
                java.util.ArrayList<Uri> l = new java.util.ArrayList<>();
                for (int i = 0; i < cd.getItemCount(); i++) { Uri u = cd.getItemAt(i).getUri(); if (u != null) l.add(u); }
                if (!l.isEmpty()) res = l.toArray(new Uri[0]);
            }
            if (res == null && data.getData() != null) res = new Uri[] { data.getData() };
        }
        fileCallback.onReceiveValue(res);
        fileCallback = null;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (web == null) pendingStartupIntent = intent;
        else handleIntent(intent);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (customView != null) {
            hideCustomView();
        } else if (web != null && web.canGoBack()) {
            web.goBack();
        } else {
            // не закрываем приложение: музыка продолжит играть
            moveTaskToBack(true);
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (web != null) web.saveState(outState);
    }

    @Override
    protected void onDestroy() {
        unwatchAudioRoute();
        if (current == this) current = null;
        if (networkCallback != null) {
            try { ((ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE)).unregisterNetworkCallback(networkCallback); }
            catch (Exception ignored) { /* already unregistered */ }
            networkCallback = null;
        }
        if (isFinishing()) PlaybackService.stop();
        if (btHelper != null) { btHelper.release(); btHelper = null; }
        if (fileCallback != null) {
            fileCallback.onReceiveValue(null);
            fileCallback = null;
        }
        if (root != null) root.removeAllViews();
        if (web != null) { web.destroy(); web = null; }
        super.onDestroy();
    }

    // ---------- вспомогательное ----------

    private void sendFcmToken(String token) {
        if (token == null || token.isEmpty()) return;
        runOnUiThread(() -> runJs("window.__mkwFcmTok=" + JSONObject.quote(token)
                + ";window.__mkwFcm&&window.__mkwFcm(window.__mkwFcmTok)"));
    }

    private void warmWebConnections(WebView view) {
        try {
            if (!WebViewFeature.isFeatureSupported(WebViewFeature.PRECONNECT)
                    || !WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) return;
            Profile profile = WebViewCompat.getProfile(view);
            profile.preconnect(HOME);
            profile.preconnect("https://www.gstatic.com/");
        } catch (Throwable e) {
            Log.d(TAG, "WebView preconnect unavailable: " + e.getClass().getSimpleName());
        }
    }

    private ConnectivityManager.NetworkCallback networkCallback;

    private void watchNetwork() {
        if (Build.VERSION.SDK_INT < 24 || networkCallback != null) return;
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
            if (cm == null) return;
            networkCallback = new ConnectivityManager.NetworkCallback() {
                @Override public void onAvailable(Network network) { scheduleNetworkPush(); }
                @Override public void onLost(Network network) { scheduleNetworkPush(); }
                @Override public void onCapabilitiesChanged(Network network, NetworkCapabilities caps) { scheduleNetworkPush(); }
            };
            cm.registerDefaultNetworkCallback(networkCallback);
        } catch (Exception e) {
            Log.w(TAG, "network callback", e);
            networkCallback = null;
        }
    }

    private void scheduleNetworkPush() {
        if (root != null) root.postDelayed(this::pushNetwork, 250);
    }

    private void pushNetwork() {
        if (web == null || !pageReady) return;
        runJs("window.__mkwNetwork&&window.__mkwNetwork(" + DeviceProfile.network(this).toString() + ")");
    }

    private SharedPreferences prefs() {
        return getSharedPreferences("mkw", MODE_PRIVATE);
    }

    private String startUrl(Intent intent) {
        // Use a distinct navigation URL for each native/site build, bypassing older WebView page entries.
        return HOME + "?mkwapp=" + Uri.encode(versionName()) + "&wv=" + Uri.encode(bundledVersion());
    }

    /** Clear only WebView HTTP resources once per shipped bundle; never touch auth, IndexedDB or localStorage. */
    private boolean refreshWebCacheForVersion(WebView view) {
        String bundle = bundledVersion();
        if (bundle.isEmpty()) return false;
        // Нативный APK может обновиться без изменения сайта. Не выбрасываем рабочий HTTP-кэш
        // только из-за новой версии оболочки — это особенно важно при медленном VPN.
        String previous = prefs().getString("web-cache-bundle", "");
        if (previous.isEmpty()) {
            String legacy = prefs().getString("web-cache-stamp", "");
            int slash = legacy.lastIndexOf('/');
            if (slash >= 0) previous = legacy.substring(slash + 1);
        }
        if (bundle.equals(previous)) {
            prefs().edit().putString("web-cache-bundle", bundle).apply();
            return false;
        }
        String stamp = bundle;
        prefs().edit().putString("web-cache-bundle", bundle).putString("web-cache-stamp", stamp).apply();
        // HTML-копия для офлайн-запуска хранится отдельно от HTTP-кэша WebView.
        // Удаляем её при смене веб-бандла, иначе при сетевой ошибке может открыться старая главная.
        try { shell().clearIndex(); } catch (Exception e) { Log.w(TAG, "clear offline HTML shell", e); }
        try { view.clearCache(true); } catch (Exception e) { Log.w(TAG, "clear WebView cache", e); }
        Log.i(TAG, "Refreshing WebView assets for " + stamp);
        view.postDelayed(() -> {
            if (web == view) {
                try { view.loadUrl(startUrl(getIntent())); }
                catch (Exception e) { Log.w(TAG, "reload fresh web shell", e); }
            }
        }, 120);
        return true;
    }

    private static String clip(String s, int n) {
        return s.length() > n ? s.substring(0, n) : s;
    }

    private static boolean isOurs(Uri uri) {
        if (uri == null || !"https".equals(uri.getScheme())) return false;
        String host = uri.getHost();
        return host != null && (host.equals("mkwmusic.ru") || host.endsWith(".mkwmusic.ru"));
    }

    private void openExternal(Uri uri) {
        try {
            if ("https".equals(uri.getScheme()) || "http".equals(uri.getScheme())) {
                // именно браузер, а не наше приложение
                Intent i = Intent.makeMainSelectorActivity(Intent.ACTION_MAIN, Intent.CATEGORY_APP_BROWSER);
                i.setData(uri);
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(i);
            } else {
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
            }
        } catch (Exception e) {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
            } catch (Exception ignored) {
                // нечем открыть — ничего не делаем
            }
        }
    }

    private String versionName() {
        try {
            return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (PackageManager.NameNotFoundException e) {
            return "0";
        }
    }

    private static final String OFFLINE_HTML = "<!doctype html><html><head><meta charset=\"utf-8\">"
            + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
            + "<style>html,body{height:100%;margin:0;background:#0d0a0b;color:#f3e9ee;"
            + "font-family:sans-serif}body{display:flex;flex-direction:column;align-items:center;"
            + "justify-content:center;text-align:center;padding:24px;box-sizing:border-box}"
            + "h1{font-size:22px;margin:0 0 8px}p{opacity:.7;margin:0 0 24px;max-width:320px}"
            + "a{background:#a8326a;color:#fff;text-decoration:none;padding:12px 28px;border-radius:999px;"
            + "font-weight:600}</style></head><body><h1>Нет соединения</h1>"
            + "<p>Не получилось открыть MKW Music. Проверьте интернет и попробуйте ещё раз.</p>"
            + "<a href=\"https://mkwmusic.ru/\">Повторить</a></body></html>";
}
