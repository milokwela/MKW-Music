package ru.mkwmusic.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.os.Build;
import android.util.Log;
import android.widget.Toast;

/** Получает статус сессии обновления и показывает подтверждение только по требованию Android. */
public final class UpdateInstallReceiver extends BroadcastReceiver {
    static final String ACTION_STATUS = "ru.mkwmusic.app.UPDATE_INSTALL_STATUS";
    private static final String TAG = "MKWUpdate";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !ACTION_STATUS.equals(intent.getAction())) return;
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);

        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirmation;
            if (Build.VERSION.SDK_INT >= 33) {
                confirmation = intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class);
            } else {
                //noinspection deprecation
                confirmation = (Intent) intent.getParcelableExtra(Intent.EXTRA_INTENT);
            }
            if (confirmation != null) {
                try {
                    confirmation.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    context.startActivity(confirmation);
                } catch (Exception e) {
                    Log.e(TAG, "Cannot open Android install confirmation", e);
                    Toast.makeText(context,
                            "Android требует подтверждение установки. Откройте MKW и повторите обновление.",
                            Toast.LENGTH_LONG).show();
                }
            }
            return;
        }

        if (status == PackageInstaller.STATUS_SUCCESS) {
            Log.i(TAG, "MKW update installed");
            return;
        }

        String details = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
        Log.w(TAG, "MKW install failed, status=" + status + ", details=" + details);
        Toast.makeText(context,
                status == PackageInstaller.STATUS_FAILURE_ABORTED
                        ? "Установка обновления отменена"
                        : "Android не смог установить обновление. Откройте MKW и повторите попытку.",
                Toast.LENGTH_LONG).show();
    }
}
