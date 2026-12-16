package app.positive.loyalty.shell;

import android.view.WindowManager;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Яркость экрана, пока гость показывает код кассе. Меняется только у окна приложения:
 * настройка телефона не тронута, закрыли лист — яркость прежняя. Разрешений не нужно.
 *
 * Версию оболочки (`positive.shell`) не поднимает: страница без этого модуля работает как
 * раньше (apps/guest/src/shared/native/bright-screen.ts).
 */
@CapacitorPlugin(name = "Screen")
public class ScreenPlugin extends Plugin {

    @PluginMethod
    public void bright(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));

        getActivity().runOnUiThread(() -> {
            WindowManager.LayoutParams params = getActivity().getWindow().getAttributes();
            params.screenBrightness = on
                ? WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_FULL
                : WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
            getActivity().getWindow().setAttributes(params);
            call.resolve();
        });
    }
}
