package app.positive.loyalty.shell;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.FileOutputStream;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.util.HashMap;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/** Что принимаем, что отвергаем и как откатываемся. */
public class WebBundlesTest {

    private static final int APK = 100;
    private static final int SHELL = 2;

    @Rule
    public final TemporaryFolder temp = new TemporaryFolder();

    private final Map<String, Integer> memory = new HashMap<>();
    private KeyPair keys;
    private File root;
    private WebBundles bundles;

    @Before
    public void setUp() throws Exception {
        keys = newKeys();
        root = new File(temp.getRoot(), "web");
        bundles = launch(APK);
    }

    /** Ничего не скачано — сборка из APK. */
    @Test
    public void opensApkBundleByDefault() {
        assertNull(bundles.start());
        assertNull(bundles.current());
    }

    /** Подтверждённая сборка переживает перезапуск. */
    @Test
    public void confirmedBundleSurvivesRestart() throws Exception {
        take(101);
        bundles.confirm(101);

        assertEquals(folder(101), launch(APK).start());
        assertTrue(new File(folder(101), "assets/app.js").isFile());
    }

    /** Не показавшая первый экран: второй запуск ещё даём, третий — уже со сборки из APK. */
    @Test
    public void bundleThatNeverStartsIsDropped() throws Exception {
        take(101);

        assertEquals(folder(101), launch(APK).start());
        assertNull(launch(APK).start());
        assertEquals(101, bundles.failedBuild());
        assertFalse(folder(101).exists());
    }

    /** Откат — к прежней рабочей, а не сразу к APK. */
    @Test
    public void rollbackReturnsToPreviousBundle() throws Exception {
        take(101);
        bundles.confirm(101);
        take(102);

        assertTrue(bundles.onTrial());
        assertEquals(folder(101), bundles.rollback());
        assertFalse(bundles.onTrial());
        assertEquals(102, bundles.failedBuild());
        assertEquals(folder(101), launch(APK).start());
    }

    /** Прежняя страница, ещё живая в момент подмены, новую сборку не подтвердит. */
    @Test
    public void onlyTheNewBundleConfirmsItself() throws Exception {
        take(101);
        bundles.confirm(100);
        assertTrue(bundles.onTrial());

        bundles.confirm(101);
        assertFalse(bundles.onTrial());
    }

    @Test
    public void confirmRemovesOldFiles() throws Exception {
        take(101);
        bundles.confirm(101);
        take(102);
        assertTrue(folder(101).exists());

        bundles.confirm(102);
        assertFalse(folder(101).exists());
        assertTrue(folder(102).exists());
    }

    /** Поставили APK не старше скачанного — скачанное забываем. */
    @Test
    public void newerApkWins() throws Exception {
        take(101);
        bundles.confirm(101);

        assertNull(launch(101).start());
        assertFalse(root.exists());
    }

    @Test
    public void missingFilesFallBackToApk() throws Exception {
        take(101);
        bundles.confirm(101);
        assertTrue(new File(folder(101), "index.html").delete());

        assertNull(launch(APK).start());
    }

    @Test
    public void rejectsForeignSignature() throws Exception {
        File zip = zip("index.html", "x");
        rejected(zip, manifest("guest", 101, SHELL, WebBundles.sha256(zip), newKeys()));
    }

    /** Номер, оболочка и приложение — под подписью. */
    @Test
    public void rejectsEditedManifest() throws Exception {
        File zip = zip("index.html", "x");
        String sum = WebBundles.sha256(zip);
        String signature = manifest("guest", 101, SHELL, sum, keys).signature;

        rejected(zip, new WebBundles.Manifest("guest", 109, SHELL, sum, signature));
        rejected(zip, new WebBundles.Manifest("guest", 101, 1, sum, signature));
        rejected(zip, manifest("cashier", 101, SHELL, sum, keys));
        rejected(zip, new WebBundles.Manifest("guest", 101, SHELL, sum, "zz"));
        rejected(zip, new WebBundles.Manifest("guest", 101, SHELL, sum, ""));
    }

    @Test
    public void rejectsReplacedFile() throws Exception {
        String sum = WebBundles.sha256(zip("index.html", "ours"));
        rejected(zip("index.html", "theirs"), manifest("guest", 101, SHELL, sum, keys));
    }

    @Test
    public void rejectsOldBuildAndNewerShell() throws Exception {
        File zip = zip("index.html", "x");
        String sum = WebBundles.sha256(zip);
        rejected(zip, manifest("guest", APK, SHELL, sum, keys));
        rejected(zip, manifest("guest", 101, SHELL + 1, sum, keys));

        take(105);
        rejected(zip, manifest("guest", 104, SHELL, sum, keys));
    }

    /** «../» в имени файла не выводит запись за пределы папки. */
    @Test
    public void rejectsPathTraversal() throws Exception {
        File zip = zip("../../evil.txt", "x");
        rejected(zip, manifest("guest", 101, SHELL, WebBundles.sha256(zip), keys));
        assertFalse(new File(temp.getRoot(), "evil.txt").exists());
    }

    @Test
    public void rejectsBundleWithoutIndex() throws Exception {
        File zip = zip("other.html", "x");
        rejected(zip, manifest("guest", 101, SHELL, WebBundles.sha256(zip), keys));
    }

    private WebBundles launch(int apkBuild) {
        WebBundles.Store store = new WebBundles.Store() {
            @Override
            public int get(String key) {
                Integer value = memory.get(key);
                return value == null ? 0 : value;
            }

            @Override
            public void put(String key, int value) {
                memory.put(key, value);
            }
        };
        return new WebBundles(root, store, "guest", apkBuild, SHELL);
    }

    private void take(int build) throws Exception {
        File zip = zip("index.html", "build " + build);
        bundles.unpack(zip, manifest("guest", build, SHELL, WebBundles.sha256(zip), keys), keys.getPublic());
        assertEquals(folder(build), bundles.activate(build));
    }

    private void rejected(File zip, WebBundles.Manifest manifest) throws Exception {
        File before = bundles.current();
        try {
            bundles.unpack(zip, manifest, keys.getPublic());
        } catch (WebBundles.RejectedException expected) {
            assertEquals(before, bundles.current());
            return;
        }
        fail("Сборка принята, а не должна была");
    }

    private File folder(int build) {
        return new File(root, "web-" + build);
    }

    private File zip(String name, String text) throws Exception {
        File file = temp.newFile();
        try (ZipOutputStream out = new ZipOutputStream(new FileOutputStream(file))) {
            for (String entry : new String[] { name, "assets/app.js" }) {
                out.putNextEntry(new ZipEntry(entry));
                out.write(text.getBytes("UTF-8"));
                out.closeEntry();
            }
        }
        return file;
    }

    private static WebBundles.Manifest manifest(String app, int build, int shell, String sum, KeyPair keys)
        throws Exception {
        Signature signature = Signature.getInstance("SHA256withRSA");
        signature.initSign(keys.getPrivate());
        signature.update(new WebBundles.Manifest(app, build, shell, sum, "").signedText());
        return new WebBundles.Manifest(app, build, shell, sum, WebBundles.toHex(signature.sign()));
    }

    private static KeyPair newKeys() throws Exception {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        return generator.generateKeyPair();
    }
}
