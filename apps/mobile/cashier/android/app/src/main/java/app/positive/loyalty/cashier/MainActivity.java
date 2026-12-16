package app.positive.loyalty.cashier;

import app.positive.loyalty.shell.ShellActivity;

/** Всё общее — обновление экранов и «назад» — в ShellActivity (apps/mobile/shared). */
public class MainActivity extends ShellActivity {
    @Override
    protected int exitHint() {
        return R.string.back_again_to_exit;
    }
}
