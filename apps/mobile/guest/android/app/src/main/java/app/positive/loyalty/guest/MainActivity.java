package app.positive.loyalty.guest;

import android.os.Bundle;
import android.os.SystemClock;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;

import app.positive.loyalty.shell.ShellActivity;

public class MainActivity extends ShellActivity {
    /** Окно второго нажатия «назад» на главном экране, мс. */
    private static final long EXIT_WINDOW_MS = 2000;

    private long lastBackOnRoot = 0;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Свой модуль регистрируется ДО super.onCreate: мост собирает список
        // модулей при создании, и зарегистрированный позже веб-часть не увидит.
        registerPlugin(GoogleSignInPlugin.class);
        super.onCreate(savedInstanceState);

        // «Назад» — шаг назад внутри карты, а не выход (владелец 15.12.2026: «если
        // делаю назад — должно происходить действие назад, а не выход из приложения»).
        // Без этого обработчика Android закрывал приложение с любого экрана: плагина
        // @capacitor/app в оболочке нет, и историю вебвью никто не листал. Лист кода
        // и «Заведения» кладут шаг в историю (apps/guest), поэтому goBack их закрывает.
        // На главном экране выход — только вторым нажатием за 2 секунды.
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
