package ru.mkwmusic.app;

import android.app.Application;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewOutcomeReceiver;
import androidx.webkit.WebViewStartUpConfig;
import androidx.webkit.WebViewStartUpResult;
import androidx.webkit.WebViewStartupException;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Подготавливает Chromium/WebView в фоне до первого создания WebView в Activity. */
public final class MKWApplication extends Application {
    private static final String TAG = "MKWWebViewStartup";
    private static final Object LOCK = new Object();
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final List<Callback> WAITERS = new ArrayList<>();
    private static volatile int state = 0; // 0 = стартует, 1 = готов, -1 = ошибка
    private static volatile Throwable startupError;

    public interface Callback {
        void onReady();
        void onError(Throwable error);
    }

    @Override public void onCreate() {
        super.onCreate();
        ExecutorService executor = Executors.newSingleThreadExecutor(r -> {
            Thread thread = new Thread(r, "MKW-WebView-Startup");
            thread.setPriority(Thread.NORM_PRIORITY);
            return thread;
        });
        try {
            WebViewStartUpConfig config = new WebViewStartUpConfig.Builder(executor).build();
            WebViewCompat.startUpWebView(getApplicationContext(), config,
                    new WebViewOutcomeReceiver<WebViewStartUpResult, WebViewStartupException>() {
                        @Override public void onResult(WebViewStartUpResult result) {
                            executor.shutdown();
                            finishStartup(1, null);
                        }
                        @Override public void onError(WebViewStartupException error) {
                            executor.shutdown();
                            Log.e(TAG, "WebView startup failed; no further WebView calls will be attempted", error);
                            finishStartup(-1, error);
                        }
                    });
        } catch (UnsupportedOperationException e) {
            executor.shutdown();
            Log.w(TAG, "Async WebView startup unavailable; using platform startup", e);
            finishStartup(1, null);
        } catch (Throwable e) {
            executor.shutdown();
            Log.e(TAG, "Cannot schedule WebView startup", e);
            finishStartup(-1, e);
        }
    }

    public static void whenWebViewReady(Callback callback) {
        int current;
        Throwable error;
        synchronized (LOCK) {
            current = state;
            error = startupError;
            if (current == 0) {
                WAITERS.add(callback);
                return;
            }
        }
        dispatch(callback, current, error);
    }

    private static void finishStartup(int next, Throwable error) {
        List<Callback> pending;
        synchronized (LOCK) {
            if (state != 0) return;
            state = next;
            startupError = error;
            pending = new ArrayList<>(WAITERS);
            WAITERS.clear();
        }
        for (Callback callback : pending) dispatch(callback, next, error);
    }

    private static void dispatch(Callback callback, int result, Throwable error) {
        MAIN.post(() -> {
            if (result == 1) callback.onReady();
            else callback.onError(error);
        });
    }
}
