package headland;

import java.io.File;
import java.io.RandomAccessFile;
import java.lang.instrument.Instrumentation;
import java.lang.management.GarbageCollectorMXBean;
import java.lang.management.ManagementFactory;
import java.lang.management.MemoryUsage;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Locale;
import javax.management.MBeanServer;
import javax.management.ObjectName;

public final class Messen {
    private static final long WARM_UP = 15000;
    private static final long PAUSE = 2000;
    private static final int LENGTH = 256;

    private Messen() {}

    public static void premain(String target, Instrumentation jvm) {
        Thread thread = new Thread(() -> run(target, jvm), "headland-messen");
        thread.setDaemon(true);
        thread.setPriority(Thread.MIN_PRIORITY);
        thread.start();
    }

    private static void run(String target, Instrumentation jvm) {
        File folder = new File(target).getParentFile();
        long collectedBefore = -1;
        try (RandomAccessFile file = new RandomAccessFile(target, "rw")) {
            Thread.sleep(WARM_UP);
            ObjectName name = new ObjectName("net.minecraft.server:type=Server");
            while (true) {
                double average = -1;
                double worst = -1;
                MBeanServer beans = ManagementFactory.getPlatformMBeanServer();
                if (beans.isRegistered(name)) {
                    average = ((Number) beans.getAttribute(name, "averageTickTime")).doubleValue();
                    long[] ticks = (long[]) beans.getAttribute(name, "tickTimes");
                    worst = Arrays.stream(ticks).max().orElse(0) / 1e6;
                }
                MemoryUsage heap = ManagementFactory.getMemoryMXBean().getHeapMemoryUsage();
                long collected = collected();
                long pause = collectedBefore < 0 ? 0 : collected - collectedBefore;
                collectedBefore = collected;
                String line = String.format(
                    Locale.ROOT,
                    "{\"at\":%d,\"tick\":%.2f,\"worst\":%.2f,\"heap\":%d,\"max\":%d,\"pause\":%d}",
                    System.currentTimeMillis(), average, worst, heap.getUsed(), heap.getMax(), pause);
                byte[] text = Arrays.copyOf(line.getBytes(StandardCharsets.UTF_8), LENGTH);
                Arrays.fill(text, line.length(), LENGTH, (byte) ' ');
                file.seek(0);
                file.write(text);
                Bremse.look(jvm, folder);
                Thread.sleep(PAUSE);
            }
        } catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
        } catch (Throwable problem) {
            System.err.println("Headland misst nicht mehr: " + problem);
        }
    }

    private static long collected() {
        long total = 0;
        for (GarbageCollectorMXBean collector : ManagementFactory.getGarbageCollectorMXBeans()) {
            String name = collector.getName();
            if (!name.contains("Concurrent") && !name.contains("Cycles")) {
                total += Math.max(0, collector.getCollectionTime());
            }
        }
        return total;
    }
}
