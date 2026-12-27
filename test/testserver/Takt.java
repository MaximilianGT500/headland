import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.CodeSource;
import java.security.ProtectionDomain;
import java.security.cert.Certificate;
import java.util.ArrayList;
import java.util.List;
import java.util.function.DoubleConsumer;
import java.util.stream.Stream;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.level.Level;

final class Takt {
    private static final long TICK = 50_000_000;
    private static final String[] CLASSES = {"Rechte", "Waechter", "Grenzen", "Karte"};

    private Takt() {}

    private static final class Loader extends ClassLoader {
        private DoubleConsumer from(Path jar, String name) throws Exception {
            try (InputStream in = Takt.class.getResourceAsStream("/beispiel/" + name + ".class")) {
                byte[] code = in.readAllBytes();
                ProtectionDomain domain = new ProtectionDomain(new CodeSource(jar.toUri().toURL(), (Certificate[]) null), null);
                return (DoubleConsumer) defineClass("beispiel." + name, code, 0, code.length, domain).getConstructor().newInstance();
            }
        }
    }

    static void start() {
        Thread thread = new Thread(Takt::run, "Server thread");
        thread.setDaemon(true);
        thread.start();
    }

    private static void work(double share) {
        long end = System.nanoTime() + (long) (Testserver.load * share * 1e6);
        double value = 1;
        while (System.nanoTime() < end) value = Math.sqrt(value + 1);
        if (value < 0) throw new IllegalStateException();
    }

    private static List<DoubleConsumer> plugins() throws Exception {
        List<DoubleConsumer> found = new ArrayList<>();
        for (String folder : new String[] {"plugins", "mods"}) {
            Path path = Testserver.ROOT.resolve(folder);
            if (!Files.isDirectory(path)) continue;
            try (Stream<Path> files = Files.list(path)) {
                for (Path jar : files.filter(file -> file.toString().endsWith(".jar")).sorted().toList())
                    if (found.size() < CLASSES.length) found.add(new Loader().from(jar, CLASSES[found.size()]));
            }
        }
        return found;
    }

    private static void run() {
        try {
            List<DoubleConsumer> plugins = plugins();
            for (long next = System.nanoTime() + TICK; ; next += TICK) {
                ServerLevel.tickNonPassenger(() -> work(0.38));
                Level.tickBlockEntities(() -> work(0.17));
                ServerLevel.tickChunk(() -> work(0.08));
                work(0.07);
                double share = 0.17;
                for (DoubleConsumer plugin : plugins) {
                    plugin.accept(Testserver.load * share);
                    share /= 2.4;
                }
                long rest = next - System.nanoTime();
                if (rest > 0) Thread.sleep(rest / 1_000_000, (int) (rest % 1_000_000));
                else next = System.nanoTime();
            }
        } catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
        } catch (Exception problem) {
            System.err.println(problem);
        }
    }
}
