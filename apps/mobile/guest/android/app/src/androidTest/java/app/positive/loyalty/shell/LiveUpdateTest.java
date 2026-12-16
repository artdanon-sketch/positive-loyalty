package app.positive.loyalty.shell;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.SystemClock;

import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import app.positive.loyalty.guest.MainActivity;

/**
 * Обновление экранов на настоящем Android: сборка 1 внутри APK, 2 — рабочая, 3 — сломанная.
 * Архивы подписывает настоящий pack-web.sh, готовит их задача emulator в android.yml.
 */
@RunWith(AndroidJUnit4.class)
public class LiveUpdateTest {

    private final Context app = InstrumentationRegistry.getInstrumentation().getTargetContext();
    private ActivityScenario<MainActivity> scenario;
    private Activity opened;

    @Test
    public void updatesKeepsLoginAndRollsBack() throws Exception {
        scenario = ActivityScenario.launch(MainActivity.class);
        waitForScreen();
        js("localStorage.setItem('probe', 'signed-in')");

        // Чужая подпись: экраны прежние.
        JSONObject forged = manifest("ok");
        forged.put("signature", forged.getString("signature").replace('0', '1'));
        try {
            install("ok", forged);
            fail("Принята сборка с чужой подписью");
        } catch (WebBundles.RejectedException expected) {
            assertEquals(null, bundles().current());
        }

        // Рабочая: открылась, подтвердила себя сама, вход и адрес на месте.
        install("ok", manifest("ok"));
        waitFor("сборка 2 подтвердила себя", () -> "web-2".equals(current()) && !bundles().onTrial());
        assertSameApp();
        waitFor("«назад» не ведёт в прежнюю сборку", () -> !canGoBack());

        // Перезапуск открывает её же.
        scenario.close();
        scenario = ActivityScenario.launch(MainActivity.class);
        waitForScreen();
        assertEquals("web-2", current());
        assertSameApp();

        // Сломанная: страница пустая, через 20 секунд возвращается прежняя.
        install("broken", manifest("broken"));
        waitFor("сборка 3 открыта", () -> "web-3".equals(current()));
        waitFor("откат", () -> bundles().failedBuild() == 3);
        assertEquals("web-2", current());
        assertFalse(bundles().onTrial());
        waitForScreen();
        assertSameApp();
    }

    /** «Открыть в приложении» со страницы приглашения: закрытое приложение и уже открытое. */
    @Test
    public void opensInviteFromBrowserLink() throws Exception {
        // Не ActivityScenario: он узнаёт экран по намерению, а приложение стирает из него ссылку.
        opened = InstrumentationRegistry.getInstrumentation().startActivitySync(invite("7KQ2MX4P"));
        waitForInvite("7KQ2MX4P");
        waitForScreen();

        app.startActivity(invite("K7MXP2QA"));
        waitForInvite("K7MXP2QA");
        waitForScreen();
        opened.finish();
    }

    private Intent invite(String code) {
        return new Intent(Intent.ACTION_VIEW, Uri.parse(
            "positive-loyalty://open?venue=7b2f6c1e-3a54-4d0f-9a57-2f1f6f0f7a11&ref=" + code
        )).setPackage(app.getPackageName()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    }

    private void waitForInvite(String code) throws Exception {
        waitFor("приглашение " + code, () ->
            String.valueOf(js("localStorage.getItem('positive.guest.invite')")).contains(code)
        );
    }

    /** Файл выпуска отдаётся через переадресацию на другой сервер — её надо пройти. */
    @Test
    public void downloadsFromGithubRelease() throws Exception {
        File file = new File(app.getCacheDir(), "latest.json");
        LiveUpdatePlugin.download(
            "https://github.com/artdanon-sketch/positive-loyalty/releases/download/android-guest/latest.json",
            file
        );
        assertTrue(file.length() > 0);
    }

    private void assertSameApp() throws Exception {
        assertEquals("\"signed-in\"", js("localStorage.getItem('probe')"));
        assertEquals("\"https://localhost\"", js("location.origin"));
    }

    private void waitForScreen() throws Exception {
        waitFor("первый экран", () -> {
            String count = js("document.querySelector('#root') ? document.querySelector('#root').childElementCount : 0");
            return !"0".equals(count) && !"null".equals(count);
        });
    }

    private WebBundles bundles() {
        return LiveUpdatePlugin.bundles(app);
    }

    private String current() {
        File folder = bundles().current();
        return folder == null ? null : folder.getName();
    }

    private JSONObject manifest(String folder) throws Exception {
        return new JSONObject(new String(asset(folder + "/positive-guest-web.json"), "UTF-8"));
    }

    private void install(String folder, JSONObject json) throws Exception {
        int build = json.getInt("build");
        File zip = new File(app.getCacheDir(), "test.zip");
        try (FileOutputStream out = new FileOutputStream(zip)) {
            out.write(asset(folder + "/positive-guest-web-" + build + ".zip"));
        }
        AtomicReference<LiveUpdatePlugin> plugin = new AtomicReference<>();
        scenario.onActivity(activity ->
            plugin.set((LiveUpdatePlugin) activity.getBridge().getPlugin("LiveUpdate").getInstance())
        );
        plugin.get().install(zip, new WebBundles.Manifest(
            json.getString("app"), build, json.getInt("shell"), json.getString("sha256"), json.getString("signature")
        ));
    }

    private byte[] asset(String name) throws Exception {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (InputStream in = InstrumentationRegistry.getInstrumentation().getContext().getAssets().open(name)) {
            byte[] buffer = new byte[16 * 1024];
            for (int read = in.read(buffer); read != -1; read = in.read(buffer)) {
                bytes.write(buffer, 0, read);
            }
        }
        return bytes.toByteArray();
    }

    private boolean canGoBack() {
        AtomicReference<Boolean> result = new AtomicReference<>();
        scenario.onActivity(activity -> result.set(activity.getBridge().getWebView().canGoBack()));
        return result.get();
    }

    private String js(String code) throws Exception {
        AtomicReference<String> result = new AtomicReference<>();
        CountDownLatch done = new CountDownLatch(1);
        ActivityScenario.ActivityAction<MainActivity> ask = activity ->
            activity.getBridge().getWebView().evaluateJavascript(code, value -> {
                result.set(value);
                done.countDown();
            });
        if (opened == null) {
            scenario.onActivity(ask);
        } else {
            opened.runOnUiThread(() -> ask.perform((MainActivity) opened));
        }
        assertTrue("Страница не ответила: " + code, done.await(20, TimeUnit.SECONDS));
        return result.get();
    }

    private interface Condition {
        boolean holds() throws Exception;
    }

    private static void waitFor(String what, Condition condition) throws Exception {
        long until = SystemClock.elapsedRealtime() + 90_000;
        while (!condition.holds()) {
            if (SystemClock.elapsedRealtime() > until) {
                fail("Не дождались: " + what);
            }
            SystemClock.sleep(250);
        }
    }
}
