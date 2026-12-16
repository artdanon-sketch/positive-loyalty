package app.positive.loyalty.shell;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.Charset;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.Signature;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Веб-сборки, скачанные поверх той, что лежит в APK: проверка, распаковка, выбор, откат.
 *
 * Здесь нет ни Android, ни сети — поэтому всё это проверяется обычными тестами на JVM
 * (shared/android/test). Связь с приложением — LiveUpdatePlugin.
 *
 * ПОЧЕМУ ПОДПИСЬ, А НЕ ТОЛЬКО SHA-256. Сумма приходит из того же места, что и файл:
 * кто подменит один, подменит и второе. Подпись ставит CI тем же ключом, которым подписан
 * APK, а открытую половину приложение берёт из собственной подписи — чужую сборку оно не
 * примет, как Android не примет чужой APK. Приложение, номер и оболочка тоже под подписью:
 * сборку кассы нельзя подсунуть гостю, а старую — выдать за новую.
 */
public final class WebBundles {

    /** Столько запусков даём новой сборке, чтобы показать первый экран; дальше — откат. */
    static final int MAX_TRIES = 2;
    /** Настоящая сборка — меньше мегабайта; потолок — от архива-бомбы. */
    static final long MAX_UNPACKED_BYTES = 50L * 1024 * 1024;

    /** Что помним между запусками. В приложении — SharedPreferences. */
    public interface Store {
        int get(String key);

        void put(String key, int value);
    }

    /** Сборка не наша, повреждена или не для этого приложения. */
    public static final class RejectedException extends Exception {
        RejectedException(String message) {
            super(message);
        }
    }

    /** Описание сборки — `web.json` из выпуска. */
    public static final class Manifest {
        final String app;
        final int build;
        final int shell;
        final String sha256;
        final String signature;

        public Manifest(String app, int build, int shell, String sha256, String signature) {
            this.app = app;
            this.build = build;
            this.shell = shell;
            this.sha256 = sha256;
            this.signature = signature;
        }

        /** Ровно эту строку подписывает CI (apps/mobile/scripts/pack-web.sh). */
        byte[] signedText() {
            return ("positive-web:" + app + ":" + build + ":" + shell + ":" + sha256).getBytes(Charset.forName("UTF-8"));
        }
    }

    private static final String ACTIVE = "active";
    /** Запусков на испытательном сроке; 0 — сборка уже показала первый экран. */
    private static final String TRIES = "tries";
    private static final String PREVIOUS = "previous";
    private static final String FAILED = "failed";

    private final File root;
    private final Store store;
    private final String app;
    private final int apkBuild;
    private final int shell;

    public WebBundles(File root, Store store, String app, int apkBuild, int shell) {
        this.root = root;
        this.store = store;
        this.app = app;
        this.apkBuild = apkBuild;
        this.shell = shell;
    }

    /**
     * С какой папки открывать приложение; null — со сборки внутри APK.
     * Зовётся один раз на запуск: он и считает попытки неподтверждённой сборки.
     */
    public synchronized File start() {
        int active = store.get(ACTIVE);

        // Поставили APK новее скачанного — скачанное больше не нужно.
        if (active != 0 && !usable(active)) {
            forget();
            return null;
        }
        if (onTrial()) {
            int tries = store.get(TRIES) + 1;
            store.put(TRIES, tries);
            if (tries > MAX_TRIES) {
                return rollback();
            }
        }
        return current();
    }

    /** Папка действующей сборки; null — сборка внутри APK. */
    public synchronized File current() {
        int active = store.get(ACTIVE);
        return active == 0 ? null : folder(active);
    }

    /**
     * Проверить и распаковать. Действующую сборку не трогает — это делает activate().
     * Без общего замка: архив распаковывается в своём потоке, и экран ждать его не должен.
     * Две установки разом не пускает LiveUpdatePlugin.
     */
    public void unpack(File zip, Manifest manifest, PublicKey key)
        throws RejectedException, IOException, GeneralSecurityException {
        if (!app.equals(manifest.app)) {
            throw new RejectedException("Сборка другого приложения: " + manifest.app);
        }
        if (manifest.build <= apkBuild || manifest.build <= store.get(ACTIVE)) {
            throw new RejectedException("Сборка не новее установленной: " + manifest.build);
        }
        if (manifest.shell > shell) {
            throw new RejectedException("Сборке нужна оболочка " + manifest.shell + ", здесь " + shell);
        }
        if (!sha256(zip).equals(manifest.sha256)) {
            throw new RejectedException("Файл повреждён: сумма не сошлась");
        }
        if (!signedBy(manifest, key)) {
            throw new RejectedException("Подпись не наша");
        }

        File temp = new File(root, "unpacking");
        deleteTree(temp);
        unzip(zip, temp);
        if (!new File(temp, "index.html").isFile()) {
            throw new RejectedException("В сборке нет index.html");
        }

        File target = folder(manifest.build);
        deleteTree(target);
        // Готовая папка появляется разом: обрыв посреди распаковки не оставит половину сборки.
        if (!temp.renameTo(target)) {
            throw new IOException("Не удалось сохранить сборку " + manifest.build);
        }
    }

    /** Сделать распакованную сборку действующей — пока на испытательном сроке. */
    public synchronized File activate(int build) {
        if (!onTrial()) {
            store.put(PREVIOUS, store.get(ACTIVE));
        }
        store.put(TRIES, 1);
        store.put(ACTIVE, build);
        return folder(build);
    }

    /** Страница показала первый экран: сборка рабочая, прежние файлы больше не нужны. */
    public synchronized void confirm(int build) {
        if (build != store.get(ACTIVE) || !onTrial()) {
            return;
        }
        store.put(TRIES, 0);
        store.put(PREVIOUS, 0);
        store.put(FAILED, 0);

        File[] files = root.listFiles();
        if (files != null) {
            for (File file : files) {
                if (!file.equals(folder(build))) {
                    deleteTree(file);
                }
            }
        }
    }

    /** Сборка не запустилась: вернуться к прежней рабочей, а нет её — к той, что в APK. */
    public synchronized File rollback() {
        int broken = store.get(ACTIVE);
        int previous = store.get(PREVIOUS);

        // Порядок важен: пока не записан ACTIVE, сломанная остаётся на испытательном сроке,
        // и приложение, убитое посреди отката, откатится при следующем запуске.
        store.put(FAILED, broken);
        store.put(ACTIVE, previous != 0 && usable(previous) ? previous : 0);
        store.put(TRIES, 0);
        store.put(PREVIOUS, 0);
        deleteTree(folder(broken));

        return current();
    }

    /** Действующая сборка ещё не показала первый экран. */
    public synchronized boolean onTrial() {
        return store.get(ACTIVE) != 0 && store.get(TRIES) > 0;
    }

    /** Номер сборки, которая не запустилась: предлагать её второй раз незачем. 0 — не было. */
    public synchronized int failedBuild() {
        return store.get(FAILED);
    }

    private boolean usable(int build) {
        return build > apkBuild && new File(folder(build), "index.html").isFile();
    }

    private void forget() {
        store.put(ACTIVE, 0);
        store.put(TRIES, 0);
        store.put(PREVIOUS, 0);
        deleteTree(root);
    }

    private File folder(int build) {
        return new File(root, "web-" + build);
    }

    private static boolean signedBy(Manifest manifest, PublicKey key) throws GeneralSecurityException {
        Signature check = Signature.getInstance("EC".equals(key.getAlgorithm()) ? "SHA256withECDSA" : "SHA256withRSA");
        check.initVerify(key);
        check.update(manifest.signedText());
        try {
            return check.verify(fromHex(manifest.signature));
        } catch (java.security.SignatureException | IllegalArgumentException e) {
            return false;
        }
    }

    private static void unzip(File zip, File into) throws IOException, RejectedException {
        String base = into.getCanonicalPath() + File.separator;
        byte[] buffer = new byte[16 * 1024];
        long total = 0;

        try (ZipInputStream in = new ZipInputStream(new BufferedInputStream(new FileInputStream(zip)))) {
            for (ZipEntry entry = in.getNextEntry(); entry != null; entry = in.getNextEntry()) {
                File file = new File(into, entry.getName());
                // «../» в имени файла вывел бы запись за пределы папки.
                if (!(file.getCanonicalPath() + File.separator).startsWith(base)) {
                    throw new RejectedException("Недопустимое имя в архиве");
                }
                if (entry.isDirectory()) {
                    continue;
                }
                File parent = file.getParentFile();
                if (parent != null && !parent.isDirectory() && !parent.mkdirs()) {
                    throw new IOException("Не удалось создать папку");
                }
                try (OutputStream out = new FileOutputStream(file)) {
                    for (int read = in.read(buffer); read != -1; read = in.read(buffer)) {
                        total += read;
                        if (total > MAX_UNPACKED_BYTES) {
                            throw new RejectedException("Сборка слишком большая");
                        }
                        out.write(buffer, 0, read);
                    }
                }
            }
        }
    }

    static String sha256(File file) throws IOException, GeneralSecurityException {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        byte[] buffer = new byte[16 * 1024];
        try (InputStream in = new FileInputStream(file)) {
            for (int read = in.read(buffer); read != -1; read = in.read(buffer)) {
                digest.update(buffer, 0, read);
            }
        }
        return toHex(digest.digest());
    }

    static String toHex(byte[] bytes) {
        StringBuilder text = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) {
            text.append(Character.forDigit((value >> 4) & 0xF, 16)).append(Character.forDigit(value & 0xF, 16));
        }
        return text.toString();
    }

    private static byte[] fromHex(String text) {
        if (text.length() % 2 != 0) {
            throw new IllegalArgumentException("Нечётная длина");
        }
        byte[] bytes = new byte[text.length() / 2];
        for (int i = 0; i < bytes.length; i++) {
            bytes[i] = (byte) Integer.parseInt(text.substring(i * 2, i * 2 + 2), 16);
        }
        return bytes;
    }

    private static void deleteTree(File file) {
        File[] children = file.listFiles();
        if (children != null) {
            for (File child : children) {
                deleteTree(child);
            }
        }
        file.delete();
    }
}
