package app.positive.loyalty.shell;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.ServerPath;

import java.io.File;

/** Общее у трёх приложений: открыться со скачанной веб-сборки, если она есть. */
public abstract class ShellActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // До super.onCreate: мост выбирает папку и собирает список модулей при создании.
        registerPlugin(LiveUpdatePlugin.class);
        File folder = LiveUpdatePlugin.bundles(this).start();
        if (folder != null) {
            bridgeBuilder.setServerPath(new ServerPath(ServerPath.PathType.BASE_PATH, folder.getPath()));
        }
        super.onCreate(savedInstanceState);
    }
}
