package ru.mkwmusic.app;

import android.content.Context;
import android.webkit.WebResourceResponse;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.HashMap;
import java.util.Map;

/**
 * Чтобы MKW открывался без интернета: страница, код сайта нужной версии и библиотека Firebase
 * один раз сохраняются в память приложения. Неизменные файлы (с версией в адресе) потом берутся отсюда — так ещё и быстрее.
 */
final class ShellCache {
    private static final int MAX_FILES = 28;
    private static final long MAX_BYTES = 64L * 1024 * 1024;
    private final File dir;
    private final AtomicBoolean indexSaving = new AtomicBoolean(false);

    ShellCache(Context c) {
        dir = new File(c.getFilesDir(), "shell");
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        trim();
    }

    private static String key(String url) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-1");
            StringBuilder sb = new StringBuilder();
            for (byte b : md.digest(url.getBytes("UTF-8"))) sb.append(String.format("%02x", b));
            return sb.toString();
        } catch (Exception e) {
            return String.valueOf(url.hashCode());
        }
    }

    /** Неизменный файл: есть копия — отдаём её, нет — скачиваем, сохраняем и отдаём. */
    WebResourceResponse immutable(String url, String type) {
        File f = new File(dir, key(url));
        try {
            boolean downloaded = false;
            if (!f.exists() || f.length() == 0) {
                if (!get(url, f)) return null;
                downloaded = true;
            } else {
                f.setLastModified(System.currentTimeMillis());
            }
            if (downloaded) trim();
            Map<String, String> h = new HashMap<>();
            h.put("Access-Control-Allow-Origin", "*");
            h.put("Cache-Control", "public, max-age=31536000, immutable");
            return new WebResourceResponse(type, "utf-8", 200, "OK", h, new FileInputStream(f));
        } catch (Exception e) {
            return null;
        }
    }

    /** Удалить HTML старой версии, чтобы при сетевой ошибке не возвращался старый экран. */
    void clearIndex() {
        File target = new File(dir, "index.html");
        File temporary = new File(dir, "index.html.part");
        if (target.exists() && !target.delete()) {
            target.deleteOnExit();
        }
        if (temporary.exists()) {
            //noinspection ResultOfMethodCallIgnored
            temporary.delete();
        }
    }

    /** Свежая копия главной страницы — на случай запуска без интернета.
     * Не создаём новый поток и не скачиваем HTML при каждом возвращении в приложение. */
    void saveIndex(String url) { saveIndex(url, false); }

    void saveIndex(String url, boolean force) {
        File target = new File(dir, "index.html");
        long now = System.currentTimeMillis();
        if (!force && target.exists() && now - target.lastModified() < 6L * 60 * 60 * 1000) return;
        if (!indexSaving.compareAndSet(false, true)) return;
        new Thread(() -> {
            try { get(url, target); }
            catch (Exception ignored) { /* в другой раз */ }
            finally { indexSaving.set(false); }
        }, "MKW-shell-index").start();
    }

    String index() {
        File f = new File(dir, "index.html");
        if (!f.exists()) return null;
        try (FileInputStream in = new FileInputStream(f)) {
            byte[] b = new byte[(int) Math.min(f.length(), 2 * 1024 * 1024)];
            int n = in.read(b);
            return n > 0 ? new String(b, 0, n, "UTF-8") : null;
        } catch (Exception e) {
            return null;
        }
    }

    private boolean get(String url, File to) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(8000);
        c.setReadTimeout(15000);
        File tmp = new File(to.getPath() + ".part");
        try {
            if (c.getResponseCode() != 200) return false;
            try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(tmp)) {
                byte[] buf = new byte[32 * 1024];
                int r;
                long n = 0;
                while ((r = in.read(buf)) > 0) { out.write(buf, 0, r); n += r; if (n > 8L * 1024 * 1024) return false; }
            }
            return tmp.renameTo(to);
        } finally {
            c.disconnect();
            if (tmp.exists()) { //noinspection ResultOfMethodCallIgnored
                tmp.delete(); }
        }
    }

    /** Ограничиваем кэш по числу файлов и размеру; самые старые ресурсы удаляются первыми. */
    private void trim() {
        File[] fs = dir.listFiles((d, n) -> !n.equals("index.html") && !n.endsWith(".part"));
        if (fs == null) return;
        long total = 0;
        for (File f : fs) total += Math.max(0, f.length());
        java.util.Arrays.sort(fs, (a, b) -> Long.compare(a.lastModified(), b.lastModified()));
        int count = fs.length;
        for (File f : fs) {
            if (count <= MAX_FILES && total <= MAX_BYTES) break;
            long size = Math.max(0, f.length());
            if (f.delete()) {
                count--;
                total -= size;
            }
        }
    }
}
