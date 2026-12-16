package app.positive.loyalty.shell;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.os.Handler;
import android.os.Looper;

import androidx.core.content.pm.PackageInfoCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Logger;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.GeneralSecurityException;
import java.security.PublicKey;
import java.security.cert.CertificateFactory;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Обновление экранов одной кнопкой, без установки APK (владелец 16.12.2026: «хотелось бы
 * чтобы было как в посике»).
 *
 * ПОЧЕМУ НЕ «СТРАНИЦА С САЙТА», КАК У POSik. Сменился бы адрес страницы, а с ним пропала
 * бы память вебвью — гостя выбросило бы из входа; и карта перестала бы открываться без
 * сети. Здесь экраны по-прежнему лежат в телефоне и живут на https://localhost, меняется
 * только папка, из которой их отдаёт Capacitor.
 *
 * Чему верим — WebBundles. Методы для страницы: state(), update(web.json), ready(build).
 */
@CapacitorPlugin(name = "LiveUpdate")
public class LiveUpdatePlugin extends Plugin {

    /** Сколько новая сборка может молчать, прежде чем вернём прежнюю. */
    static final long TRIAL_MS = 20_000;
    private static final int TIMEOUT_MS = 20_000;
    private static final long MAX_DOWNLOAD_BYTES = 20L * 1024 * 1024;

    private static WebBundles shared;
    /** Один на процесс, как и сами сборки: две установки разом испортили бы друг другу папку. */
    private static final AtomicBoolean updating = new AtomicBoolean();

    private final Handler main = new Handler(Looper.getMainLooper());
    private boolean resumed = false;
    private boolean switched = false;

    /** Одно на процесс: активность выбирает папку раньше, чем создан сам модуль. */
    static synchronized WebBundles bundles(Context context) {
        if (shared == null) {
            Context app = context.getApplicationContext();
            final SharedPreferences prefs = app.getSharedPreferences("positive.web", Context.MODE_PRIVATE);
            shared = new WebBundles(
                // Вне резервной копии: на другом телефоне стоит другой APK, файлы ему не нужны.
                new File(app.getNoBackupFilesDir(), "web"),
                new WebBundles.Store() {
                    @Override
                    public int get(String key) {
                        return prefs.getInt(key, 0);
                    }

                    @Override
                    public void put(String key, int value) {
                        // commit, а не apply: упавшее сразу после записи приложение обязано её помнить.
                        prefs.edit().putInt(key, value).commit();
                    }
                },
                appName(app),
                apkBuild(app),
                shellVersion(app)
            );
        }
        return shared;
    }

    @Override
    protected void handleOnResume() {
        resumed = true;
        watch();
    }

    /** Свёрнутое приложение страницу не рисует — это не поломка, срок не идёт. */
    @Override
    protected void handleOnPause() {
        resumed = false;
        main.removeCallbacks(trialOver);
    }

    @PluginMethod
    public void state(PluginCall call) {
        WebBundles bundles = bundles(getContext());
        JSObject result = new JSObject();
        result.put("shell", shellVersion(getContext()));
        result.put("failedBuild", bundles.failedBuild());
        call.resolve(result);
    }

    @PluginMethod
    public void ready(PluginCall call) {
        bundles(getContext()).confirm(call.getInt("build", 0));
        main.post(() -> {
            // Шаги прежней сборки в истории увели бы «назад» мимо выхода.
            if (switched) {
                switched = false;
                getBridge().getWebView().clearHistory();
            }
        });
        call.resolve();
    }

    /** Отказы: NETWORK — не скачалось, можно повторить; INVALID — сборка не принята. */
    @PluginMethod
    public void update(PluginCall call) {
        WebBundles.Manifest manifest = new WebBundles.Manifest(
            call.getString("app", ""),
            call.getInt("build", 0),
            call.getInt("shell", Integer.MAX_VALUE),
            call.getString("sha256", ""),
            call.getString("signature", "")
        );

        String url = call.getString("url", "");

        // Адресу верим только как https: что внутри — решает подпись, а не место хранения.
        if (!url.startsWith("https://")) {
            call.reject("Bad url", "INVALID");
            return;
        }
        if (!updating.compareAndSet(false, true)) {
            call.reject("Already updating", "BUSY");
            return;
        }

        // Свой поток, а не очередь модулей: остальные (вход Google) ждать скачивания не должны.
        new Thread(() -> {
            File zip = new File(getContext().getCacheDir(), "web-update.zip");
            try {
                download(url, zip);
                install(zip, manifest);
                call.resolve();
            } catch (WebBundles.RejectedException | GeneralSecurityException e) {
                Logger.error("LiveUpdate: сборка не принята", e);
                call.reject(e.getMessage(), "INVALID");
            } catch (IOException | RuntimeException e) {
                Logger.error("LiveUpdate: не скачалось", e);
                call.reject(e.getMessage(), "NETWORK");
            } finally {
                zip.delete();
                updating.set(false);
            }
        }, "live-update").start();
    }

    /** Проверить, распаковать и открыть. */
    void install(File zip, WebBundles.Manifest manifest)
        throws WebBundles.RejectedException, IOException, GeneralSecurityException {
        WebBundles bundles = bundles(getContext());
        bundles.unpack(zip, manifest, ownKey(getContext()));
        main.post(() -> {
            // Приложение закрыли, пока качалось: открыть новую сборку уже негде, а без показа
            // она провалила бы испытание. Останется прежняя, плашка предложит обновиться снова.
            if (getActivity().isDestroyed()) {
                return;
            }
            show(bundles.activate(manifest.build));
            watch();
        });
    }

    private void show(File folder) {
        switched = true;
        if (folder == null) {
            getBridge().setServerAssetPath("public");
        } else {
            getBridge().setServerBasePath(folder.getPath());
        }
    }

    /** Новая сборка не показала первый экран за отведённое время — вернуть прежнюю. */
    private void watch() {
        main.removeCallbacks(trialOver);
        if (resumed && bundles(getContext()).onTrial()) {
            main.postDelayed(trialOver, TRIAL_MS);
        }
    }

    private final Runnable trialOver = new Runnable() {
        @Override
        public void run() {
            WebBundles bundles = bundles(getContext());
            if (!bundles.onTrial()) {
                return;
            }
            Logger.warn("LiveUpdate: новая сборка не запустилась, возвращаю прежнюю");
            show(bundles.rollback());
        }
    };

    static void download(String address, File into) throws IOException {
        // Переадресацию GitHub → хранилище HttpURLConnection проходит сам и с https на http не уходит.
        HttpURLConnection connection = (HttpURLConnection) new URL(address).openConnection();
        connection.setConnectTimeout(TIMEOUT_MS);
        connection.setReadTimeout(TIMEOUT_MS);
        try {
            int status = connection.getResponseCode();
            if (status != HttpURLConnection.HTTP_OK) {
                throw new IOException("HTTP " + status);
            }
            byte[] buffer = new byte[16 * 1024];
            long total = 0;
            try (InputStream in = connection.getInputStream(); OutputStream out = new FileOutputStream(into)) {
                for (int read = in.read(buffer); read != -1; read = in.read(buffer)) {
                    total += read;
                    if (total > MAX_DOWNLOAD_BYTES) {
                        throw new IOException("Файл слишком большой");
                    }
                    out.write(buffer, 0, read);
                }
            }
        } finally {
            connection.disconnect();
        }
    }

    /** app.positive.loyalty.guest → guest: так же приложение называется в выпусках. */
    private static String appName(Context context) {
        String id = context.getPackageName();
        return id.substring(id.lastIndexOf('.') + 1);
    }

    /**
     * Версия оболочки — всего, что приезжает только с APK. Своя у каждого приложения:
     * meta-data `positive.shell` в AndroidManifest.xml, там же — когда её поднимать.
     */
    private static int shellVersion(Context context) {
        try {
            return context.getPackageManager()
                .getApplicationInfo(context.getPackageName(), PackageManager.GET_META_DATA)
                .metaData.getInt("positive.shell");
        } catch (PackageManager.NameNotFoundException e) {
            throw new IllegalStateException(e);
        }
    }

    private static int apkBuild(Context context) {
        try {
            return (int) PackageInfoCompat.getLongVersionCode(
                context.getPackageManager().getPackageInfo(context.getPackageName(), 0)
            );
        } catch (PackageManager.NameNotFoundException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Открытый ключ, которым подписано само приложение. */
    @SuppressWarnings("deprecation")
    private static PublicKey ownKey(Context context) throws GeneralSecurityException {
        try {
            PackageInfo info = context.getPackageManager()
                .getPackageInfo(context.getPackageName(), PackageManager.GET_SIGNATURES);
            return CertificateFactory.getInstance("X.509")
                .generateCertificate(new ByteArrayInputStream(info.signatures[0].toByteArray()))
                .getPublicKey();
        } catch (PackageManager.NameNotFoundException e) {
            throw new GeneralSecurityException(e);
        }
    }
}
