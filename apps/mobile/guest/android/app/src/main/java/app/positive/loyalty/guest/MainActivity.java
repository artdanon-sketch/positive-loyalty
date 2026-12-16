package app.positive.loyalty.guest;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebView;

import org.json.JSONObject;

import app.positive.loyalty.shell.ShellActivity;

/** Всё общее — обновление экранов и «назад» — в ShellActivity (apps/mobile/shared). */
public class MainActivity extends ShellActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Свой модуль регистрируется ДО super.onCreate: мост собирает список
        // модулей при создании, и зарегистрированный позже веб-часть не увидит.
        registerPlugin(GoogleSignInPlugin.class);
        super.onCreate(savedInstanceState);
    }

    /** Зовётся и при запуске (BridgeActivity.load), и когда приложение уже открыто. */
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);

        Uri link = intent == null ? null : intent.getData();
        if (getBridge() == null || link == null || !"positive-loyalty".equals(link.getScheme())) {
            return;
        }

        // Одноразово: ни пересозданный экран, ни запуск из «Недавних» (Android повторяет там
        // первое намерение) не должны принимать то же приглашение снова.
        intent.setData(null);
        String query = link.getEncodedQuery();
        if (query == null || (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) {
            return;
        }

        // Тот же вид адреса, что у ссылки в браузере: разбирает его pending-invite.ts.
        String page = getBridge().getLocalUrl() + "/?" + query;
        WebView web = getBridge().getWebView();
        web.post(() -> {
            if (web.getProgress() == 100 && web.getUrl() != null) {
                // Карта уже открыта — заменяем страницу, а не кладём поверх: «назад» после
                // приглашения должно выходить, а не возвращать на прежний экран.
                web.evaluateJavascript("location.replace(" + JSONObject.quote(page) + ")", null);
            } else {
                web.loadUrl(page);
            }
        });
    }

    @Override
    protected int exitHint() {
        return R.string.back_again_to_exit;
    }
}
