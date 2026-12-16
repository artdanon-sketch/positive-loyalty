package app.positive.loyalty.guest;

import android.os.Bundle;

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

    @Override
    protected int exitHint() {
        return R.string.back_again_to_exit;
    }
}
