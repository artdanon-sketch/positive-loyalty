package app.positive.loyalty.cashier;

import android.os.Bundle;
import android.os.SystemClock;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;

import app.positive.loyalty.shell.ShellActivity;

/**
 * «Назад» — шаг назад по экранам, а не выход: тот же обработчик, что у карты гостя
 * (apps/mobile/guest, владелец 15.12.2026). Плагина @capacitor/app в оболочке нет, и без
 * обработчика Android закрывал приложение с любого экрана. Выход с первого экрана —
 * вторым нажатием за 2 секунды.
 */
public class MainActivity extends ShellActivity {
    private static final long EXIT_WINDOW_MS = 2000;

    private long lastBackOnRoot = 0;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView web = getBridge() == null ? null : getBridge().getWebView();
                if (web != null && web.canGoBack()) {
                    web.goBack();
                    return;
                }

                long now = SystemClock.elapsedRealtime();
                if (now - lastBackOnRoot < EXIT_WINDOW_MS) {
                    finish();
                    return;
                }

                lastBackOnRoot = now;
                Toast.makeText(MainActivity.this, R.string.back_again_to_exit, Toast.LENGTH_SHORT).show();
            }
        });
    }
}
