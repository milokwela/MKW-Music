package ru.mkwmusic.app;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;

/** Виджет «Снежный плеер». Общая логика — в WidgetKit. */
public class SnowWidget extends AppWidgetProvider {
    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        m.updateAppWidget(ids, WidgetKit.build(c, WidgetKit.SNOW));
    }
}
