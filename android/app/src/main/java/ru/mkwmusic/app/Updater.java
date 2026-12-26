package ru.mkwmusic.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Обновление прямо в приложении:
 * проверяет APK, загружает его и использует системную сессию установки Android.
 * На поддерживаемых устройствах обновление ставится без отдельного подтверждения;
 * если Android требует участие пользователя, открывается штатный экран установки.
 */
final class Updater {
    private static final String TAG = "MKWUpdate";
    private final Activity act;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private volatile boolean running;
    private AlertDialog dlg;
    private ProgressBar bar;
    private TextView txt;
    private boolean installWhenAllowed;
    private boolean installWhenForeground;
    private String pendingVersion = "";
    private boolean pendingForced;

    Updater(Activity a) { act = a; }

    boolean running() { return running; }

    /**
     * silent=true — загрузка запускается автоматически на немеренной сети.
     * При готовности сразу пробуем установить; если приложение свернули — продолжаем при возврате.
     */
    void start(final String version, final boolean silent, final boolean forced) {
        if (running) {
            if (!silent) showProgress(version, forced);
            return;
        }
        pendingVersion = version;
        pendingForced = forced;
        File f = ApkProvider.file(act);
        if (fresh(f, version)) {
            if (silent) installWhenVisible(version, forced);
            else askInstall(version, forced);
            return;
        }
        running = true;
        if (!silent) showProgress(version, forced);
        new Thread(() -> {
            boolean ok = false;
            try { ok = download(f); }
            catch (Exception e) { Log.w(TAG, "download", e); }
            final boolean done = ok && fresh(f, version);
            running = false;
            ui.post(() -> {
                if (dlg != null) {
                    try { dlg.dismiss(); } catch (Exception ignored) { /* окно уже закрыто */ }
                    dlg = null;
                }
                if (act.isFinishing()) return;
                if (done) {
                    if (silent) installWhenVisible(version, forced);
                    else askInstall(version, forced);
                } else if (!silent) {
                    fail(version, forced);
                } else {
                    Log.w(TAG, "automatic update download failed or APK version did not match " + version);
                }
            });
        }).start();
    }

    /** Если загрузка завершилась в фоне, не пытаемся открыть системный экран поверх другого приложения. */
    private void installWhenVisible(String version, boolean forced) {
        pendingVersion = version;
        pendingForced = forced;
        if (AppActivity.visible && !act.isFinishing()) {
            install(version, forced);
        } else {
            installWhenForeground = true;
        }
    }

    /** Скачанный файл обязан быть именно нужной версией MKW и иметь больший versionCode. */
    private boolean fresh(File f, String version) {
        if (!f.exists() || f.length() < 500_000 || version == null || version.isEmpty()) return false;
        try {
            PackageInfo pi = act.getPackageManager().getPackageArchiveInfo(f.getPath(), 0);
            PackageInfo me = act.getPackageManager().getPackageInfo(act.getPackageName(), 0);
            if (pi == null || !act.getPackageName().equals(pi.packageName)) return false;
            if (!version.equals(pi.versionName)) return false;
            long a = Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode;
            long b = Build.VERSION.SDK_INT >= 28 ? me.getLongVersionCode() : me.versionCode;
            return a > b;
        } catch (Exception e) {
            Log.w(TAG, "APK verification", e);
            return false;
        }
    }

    private boolean download(File to) throws Exception {
        File parent = to.getParentFile();
        if (parent == null || (!parent.exists() && !parent.mkdirs())) {
            throw new IllegalStateException("Cannot create update cache directory");
        }
        File tmp = new File(to.getPath() + ".part");
        HttpURLConnection c = (HttpURLConnection) new URL(UpdateChecker.APK_URL).openConnection();
        c.setInstanceFollowRedirects(true);
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        c.setRequestProperty("User-Agent", "MKW-Music-Updater");
        try {
            if (c.getResponseCode() != HttpURLConnection.HTTP_OK) return false;
            long len = c.getContentLengthLong(), n = 0;
            try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(tmp)) {
                byte[] buf = new byte[64 * 1024];
                int r;
                while ((r = in.read(buf)) != -1) {
                    if (r == 0) continue;
                    out.write(buf, 0, r);
                    n += r;
                    if (n > 80L * 1024 * 1024) return false;
                    final int pct = len > 0 ? (int) Math.min(100, n * 100 / len) : -1;
                    final long got = n;
                    ui.post(() -> progress(pct, got));
                }
                out.flush();
            }
            if (len > 0 && n != len) return false;
            if (to.exists() && !to.delete()) throw new IllegalStateException("Cannot replace old APK");
            return tmp.renameTo(to);
        } finally {
            c.disconnect();
            if (tmp.exists()) { //noinspection ResultOfMethodCallIgnored
                tmp.delete();
            }
        }
    }

    private void showProgress(String version, boolean forced) {
        if (act.isFinishing() || (dlg != null && dlg.isShowing())) return;
        LinearLayout box = new LinearLayout(act);
        box.setOrientation(LinearLayout.VERTICAL);
        int p = (int) (22 * act.getResources().getDisplayMetrics().density);
        box.setPadding(p, p / 2, p, 0);
        bar = new ProgressBar(act, null, android.R.attr.progressBarStyleHorizontal);
        bar.setMax(100);
        bar.setIndeterminate(true);
        txt = new TextView(act);
        txt.setText("Скачиваю…");
        txt.setPadding(0, p / 3, 0, 0);
        box.addView(bar);
        box.addView(txt);
        dlg = new AlertDialog.Builder(act)
                .setTitle("Обновляю до " + version)
                .setView(box)
                .setCancelable(!forced)
                .setNegativeButton(forced ? null : "Скрыть", null)
                .show();
    }

    private void progress(int pct, long got) {
        if (bar == null || dlg == null || !dlg.isShowing()) return;
        if (pct >= 0) {
            bar.setIndeterminate(false);
            bar.setProgress(pct);
        }
        txt.setText(String.format(java.util.Locale.ROOT, "Скачано %.1f МБ%s",
                got / 1048576.0, pct >= 0 ? " · " + pct + "%" : ""));
    }

    private void fail(String version, boolean forced) {
        new AlertDialog.Builder(act)
                .setTitle("Не получилось скачать")
                .setMessage("Проверьте интернет и попробуйте ещё раз.")
                .setCancelable(!forced)
                .setPositiveButton("Ещё раз", (d, w) -> start(version, false, forced))
                .setNegativeButton(forced ? null : "Позже", null)
                .show();
    }

    private void askInstall(String version, boolean forced) {
        if (act.isFinishing()) return;
        pendingVersion = version;
        pendingForced = forced;
        new AlertDialog.Builder(act)
                .setTitle("Обновление " + version + " готово")
                .setMessage(forced
                        ? "Это обязательное обновление. Нажмите «Установить»: Android завершит установку сам или покажет системное подтверждение. Вход, лайки и музыка сохранятся."
                        : "Обновление скачано. MKW установит его автоматически, если Android разрешит; иначе появится системное подтверждение. Вход, лайки и музыка сохранятся.")
                .setCancelable(!forced)
                .setPositiveButton("Установить", (d, w) -> install(version, forced))
                .setNegativeButton(forced ? null : "Нет, остаться", (d, w) ->
                        act.getSharedPreferences("mkw", android.content.Context.MODE_PRIVATE)
                                .edit().putString("upd_skip_ver", version).apply())
                .show();
    }

    /** Запуск установки; для Android 12+ сначала пробуем PackageInstaller без лишнего диалога. */
    void install(String version, boolean forced) {
        pendingVersion = version;
        pendingForced = forced;
        File apk = ApkProvider.file(act);
        if (!fresh(apk, version)) {
            fail(version, forced);
            return;
        }
        if (Build.VERSION.SDK_INT >= 26 && !act.getPackageManager().canRequestPackageInstalls()) {
            installWhenAllowed = true;
            new AlertDialog.Builder(act)
                    .setTitle("Разрешите обновления")
                    .setMessage("Один раз включите «Разрешить установку из этого источника» для MKW и вернитесь назад. После этого приложение сможет само запускать обновления.")
                    .setCancelable(!forced)
                    .setPositiveButton("Открыть настройки", (d, w) -> {
                        try {
                            act.startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                    Uri.parse("package:" + act.getPackageName())));
                        } catch (Exception e) {
                            Log.w(TAG, "settings", e);
                            installWhenAllowed = false;
                            installLegacy(version, forced);
                        }
                    })
                    .show();
            return;
        }
        installWhenAllowed = false;
        installWhenForeground = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            try {
                installWithPackageInstaller(apk);
                return;
            } catch (Exception e) {
                Log.w(TAG, "PackageInstaller session failed; using system APK installer", e);
            }
        }
        installLegacy(version, forced);
    }

    /**
     * Сессия установки позволяет Android обновить само приложение без второго подтверждения,
     * когда система считает это безопасным. В остальных случаях receiver открывает экран подтверждения.
     */
    private void installWithPackageInstaller(File apk) throws Exception {
        PackageInstaller installer = act.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params =
                new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(act.getPackageName());
        params.setSize(apk.length());
        params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);

        int sessionId = installer.createSession(params);
        boolean committed = false;
        try (PackageInstaller.Session session = installer.openSession(sessionId)) {
            try (InputStream in = new FileInputStream(apk);
                 OutputStream out = session.openWrite("base.apk", 0, apk.length())) {
                byte[] buffer = new byte[64 * 1024];
                int count;
                while ((count = in.read(buffer)) != -1) {
                    if (count > 0) out.write(buffer, 0, count);
                }
                session.fsync(out);
            }

            Intent callback = new Intent(act, UpdateInstallReceiver.class)
                    .setAction(UpdateInstallReceiver.ACTION_STATUS)
                    .setData(Uri.parse("mkw-update://install/" + sessionId));
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE;
            PendingIntent status = PendingIntent.getBroadcast(act, sessionId, callback, flags);
            session.commit(status.getIntentSender());
            committed = true;
        } finally {
            if (!committed) {
                try { installer.abandonSession(sessionId); }
                catch (Exception ignored) { /* сессия могла закрыться сама */ }
            }
        }
    }

    /** Резервный совместимый путь для старых Android и ошибок PackageInstaller. */
    private void installLegacy(String version, boolean forced) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW)
                    .setDataAndType(ApkProvider.uri(act), "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            act.startActivity(i);
        } catch (Exception e) {
            Log.w(TAG, "install", e);
            fail(version, forced);
        }
    }

    /** Вернулись из системных настроек или из фона — продолжаем без повторного скачивания APK. */
    void onResume(String version, boolean forced) {
        String v = pendingVersion.isEmpty() ? version : pendingVersion;
        boolean f = pendingVersion.isEmpty() ? forced : pendingForced;
        if (installWhenAllowed) {
            if (Build.VERSION.SDK_INT >= 26 && act.getPackageManager().canRequestPackageInstalls()) {
                installWhenAllowed = false;
                install(v, f);
            }
            return;
        }
        if (installWhenForeground && AppActivity.visible) {
            installWhenForeground = false;
            install(v, f);
        }
    }
}
