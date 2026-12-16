package app.positive.loyalty.shell;

import android.os.Bundle;
import android.os.SystemClock;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.ServerPath;

import java.io.File;

/**
 * Общее у трёх приложений: открыться со скачанной веб-сборки, если она есть, и «назад».
 *
 * «Назад» — шаг назад внутри приложения, а не выход (владелец 15.12.2026: «если делаю
 * назад — должно происходить действие назад, а не выход из приложения»). Без этого
 * обработчика Android закрывал приложение с любого экрана: плагина @capacitor/app в
 * оболочке нет, и историю вебвью никто не листал. У гостя лист кода и «Заведения» кладут
 * шаг в историю (apps/guest), поэтому goBack их закрывает. На первом экране выход —
 * только вторым нажатием за 2 секунды.
 */
public abstract class ShellActivity extends BridgeActivity {

    /** Окно второго нажатия «назад» на первом экране, мс. */
    private static final long EXIT_WINDOW_MS = 2000;

    private long lastBackOnRoot = 0;

    /** Подсказка «нажмите ещё раз, чтобы выйти»: строки у каждого приложения свои. */
    protected abstract int exitHint();

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // До super.onCreate: мост выбирает папку и собирает список модулей при создании.
        registerPlugin(LiveUpdatePlugin.class);
        registerPlugin(ScreenPlugin.class);
        File folder = LiveUpdatePlugin.bundles(this).start();
        if (folder != null) {
            bridgeBuilder.setServerPath(new ServerPath(ServerPath.PathType.BASE_PATH, folder.getPath()));
        }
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
                Toast.makeText(ShellActivity.this, exitHint(), Toast.LENGTH_SHORT).show();
            }
        });
    }
}
