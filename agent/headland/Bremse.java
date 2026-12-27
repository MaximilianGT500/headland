package headland;

import java.io.File;
import java.lang.instrument.Instrumentation;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.security.CodeSource;
import java.security.ProtectionDomain;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class Bremse implements Runnable {
    private static final String THREAD = "Server thread";
    private static final int EVERY = 10;
    private static final int LONGEST = 120;
    private static final int MOST_SHARES = 40;
    private static final int MOST_METHODS = 6;
    private static final String AMBIGUOUS = "";
    private static final Pattern JAR = Pattern.compile("([^/\\\\!]+\\.jar)");
    private static final Pattern MIXIN = Pattern.compile("[a-zA-Z]+\\$[a-z0-9]{6}\\$([a-z][a-z0-9_-]*)\\$.*");
    private static final String[] JAVA = {"java.", "javax.", "jdk.", "sun.", "com.sun."};
    private static final String[][] AREAS = {
        {"spawn", "NaturalSpawner", ""},
        {"redstone", "LevelTicks", ""},
        {"redstone", "ServerLevel", "tickBlock tickFluid runBlockEvents doBlockEvent"},
        {"save", "ChunkMap", "saveAllChunks saveChunkIfNeeded save"},
        {"save", "ServerLevel", "save saveIncrementally saveLevelData"},
        {"save", "MinecraftServer", "saveEverything saveAllChunks autoSave"},
        {"chunks", "ServerChunkCache", "getChunk getChunkFallback getChunkFutureMainThread syncLoad runDistanceManagerUpdates"},
        {"chunks", "ChunkMap", "tick processUnloads"},
        {"chunks", "ChunkHolderManager", ""},
        {"chunks", "NewChunkHolder", ""},
        {"growth", "ServerLevel", "tickChunk optimiseRandomTick"},
        {"growth", "ServerChunkCache", "tickChunks iterateTickingChunksFaster"},
        {"blocks", "LevelChunk$BoundTickingBlockEntity", ""},
        {"blocks", "Level", "tickBlockEntities"},
        {"entities", "ServerLevel", "tickNonPassenger tickPassenger"},
        {"entities", "EntityTickList", ""},
        {"entities", "Level", "guardEntityTick"},
        {"functions", "ServerFunctionManager", ""},
        {"commands", "Commands", ""},
        {"players", "ServerConnectionListener", ""},
        {"players", "Connection", ""},
        {"players", "ServerGamePacketListenerImpl", ""},
        {"players", "PlayerList", ""},
        {"tasks", "CraftScheduler", ""},
    };

    private final Instrumentation jvm;
    private final File folder;
    private final String id;
    private final int seconds;
    private final Map<String, String> origins = new HashMap<>();
    private final Map<String, Share> shares = new HashMap<>();

    private Bremse(Instrumentation jvm, File folder, String id, int seconds) {
        this.jvm = jvm;
        this.folder = folder;
        this.id = id;
        this.seconds = seconds;
    }

    static void look(Instrumentation jvm, File folder) {
        File question = new File(folder, "frage");
        if (!question.exists()) return;
        try {
            String[] parts = new String(Files.readAllBytes(question.toPath()), StandardCharsets.UTF_8).trim().split(" ");
            Files.delete(question.toPath());
            if (parts.length != 2 || !parts[0].matches("[a-f0-9-]{36}")) return;
            Thread thread = new Thread(new Bremse(jvm, folder, parts[0], Math.min(LONGEST, Integer.parseInt(parts[1]))), "headland-bremse");
            thread.setDaemon(true);
            thread.start();
        } catch (Exception problem) {
            System.err.println("Headland kann nicht nachmessen: " + problem);
        }
    }

    @Override
    public void run() {
        try {
            Thread thread = find();
            List<StackTraceElement[]> samples = thread == null ? new ArrayList<StackTraceElement[]>() : collect(thread);
            learn(samples);
            int idle = 0;
            for (StackTraceElement[] stack : samples) if (!sort(stack)) idle++;
            write(samples.size(), idle);
        } catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
        } catch (Throwable problem) {
            System.err.println("Headland kann nicht nachmessen: " + problem);
        }
    }

    private static Thread find() {
        for (Thread thread : Thread.getAllStackTraces().keySet()) if (thread.getName().equals(THREAD)) return thread;
        return null;
    }

    private List<StackTraceElement[]> collect(Thread thread) throws InterruptedException {
        List<StackTraceElement[]> samples = new ArrayList<>(seconds * 1000 / EVERY);
        long end = System.nanoTime() + seconds * 1_000_000_000L;
        while (System.nanoTime() < end && thread.isAlive()) {
            StackTraceElement[] stack = thread.getStackTrace();
            if (stack.length > 0) samples.add(stack);
            Thread.sleep(EVERY);
        }
        return samples;
    }

    private static boolean isJava(String name) {
        for (String start : JAVA) if (name.startsWith(start)) return true;
        return false;
    }

    private void learn(List<StackTraceElement[]> samples) {
        Set<String> wanted = new HashSet<>();
        for (StackTraceElement[] stack : samples)
            for (StackTraceElement frame : stack) if (!isJava(frame.getClassName())) wanted.add(frame.getClassName());
        for (Class<?> loaded : jvm.getAllLoadedClasses()) {
            String name = loaded.getName();
            if (!wanted.contains(name)) continue;
            String origin = originOf(loaded);
            String known = origins.get(name);
            if (known == null) origins.put(name, origin);
            else if (!known.equals(origin)) origins.put(name, AMBIGUOUS);
        }
    }

    private static String originOf(Class<?> loaded) {
        try {
            ProtectionDomain domain = loaded.getProtectionDomain();
            CodeSource source = domain == null ? null : domain.getCodeSource();
            URL place = source == null ? null : source.getLocation();
            if (place == null) return AMBIGUOUS;
            String path = URLDecoder.decode(place.toString().replace("+", "%2B"), "UTF-8");
            if (!path.contains("/plugins/") && !path.contains("/mods/") && !path.contains("/processedMods/")) return AMBIGUOUS;
            Matcher jar = JAR.matcher(path);
            String last = AMBIGUOUS;
            while (jar.find()) last = jar.group(1);
            return last;
        } catch (Exception hidden) {
            return AMBIGUOUS;
        }
    }

    private boolean sort(StackTraceElement[] stack) {
        StackTraceElement game = null;
        for (StackTraceElement frame : stack) {
            String type = frame.getClassName();
            if (isJava(type)) continue;
            if (game == null) game = frame;
            Matcher mixin = MIXIN.matcher(frame.getMethodName());
            if (mixin.matches()) return count("mixin", mixin.group(1), frame);
            String origin = origins.get(type);
            if (origin != null && !origin.isEmpty()) return count("jar", origin, frame);
        }
        String area = areaOf(stack);
        if (waits(stack[0]) && !"chunks".equals(area)) return false;
        return count("game", area, game == null ? stack[0] : game);
    }

    private static boolean waits(StackTraceElement top) {
        String method = top.getMethodName();
        String type = top.getClassName();
        if (type.endsWith(".Unsafe")) return method.equals("park");
        if (type.equals("java.lang.Thread")) return method.startsWith("sleep") || method.startsWith("yield");
        return type.equals("java.lang.Object") && method.startsWith("wait");
    }

    private static String areaOf(StackTraceElement[] stack) {
        for (StackTraceElement frame : stack) {
            String type = frame.getClassName();
            if (isJava(type)) continue;
            String shortName = type.substring(type.lastIndexOf('.') + 1);
            for (String[] area : AREAS)
                if (area[1].equals(shortName) && (area[2].isEmpty() || (" " + area[2] + " ").contains(" " + frame.getMethodName() + " "))) return area[0];
        }
        return "other";
    }

    private boolean count(String kind, String name, StackTraceElement frame) {
        Share share = shares.get(kind + name);
        if (share == null) {
            share = new Share(kind, name);
            shares.put(kind + name, share);
        }
        share.count++;
        String method = frame.getClassName() + "." + frame.getMethodName();
        Integer before = share.methods.get(method);
        share.methods.put(method, before == null ? 1 : before + 1);
        return true;
    }

    private void write(int samples, int idle) throws Exception {
        StringBuilder text = new StringBuilder();
        text.append("{\"id\":").append(quote(id)).append(",\"every\":").append(EVERY);
        text.append(",\"samples\":").append(samples).append(",\"idle\":").append(idle).append(",\"shares\":[");
        List<Share> list = new ArrayList<>(shares.values());
        Collections.sort(list);
        for (int index = 0; index < Math.min(MOST_SHARES, list.size()); index++) {
            Share share = list.get(index);
            text.append(index == 0 ? "" : ",").append("{\"kind\":").append(quote(share.kind)).append(",\"name\":").append(quote(share.name));
            text.append(",\"count\":").append(share.count).append(",\"methods\":[");
            List<Map.Entry<String, Integer>> methods = new ArrayList<>(share.methods.entrySet());
            Collections.sort(methods, (one, other) -> other.getValue() - one.getValue());
            for (int place = 0; place < Math.min(MOST_METHODS, methods.size()); place++)
                text.append(place == 0 ? "[" : ",[").append(quote(methods.get(place).getKey())).append(',').append(methods.get(place).getValue()).append(']');
            text.append("]}");
        }
        text.append("]}");
        File waiting = new File(folder, "antwort.neu");
        Files.write(waiting.toPath(), text.toString().getBytes(StandardCharsets.UTF_8));
        Files.move(waiting.toPath(), new File(folder, "antwort").toPath(), StandardCopyOption.REPLACE_EXISTING);
    }

    private static String quote(String text) {
        StringBuilder safe = new StringBuilder("\"");
        for (char letter : text.toCharArray()) {
            if (letter == '"' || letter == '\\') safe.append('\\').append(letter);
            else if (letter < ' ') safe.append(' ');
            else safe.append(letter);
        }
        return safe.append('"').toString();
    }

    private static final class Share implements Comparable<Share> {
        private final String kind;
        private final String name;
        private final Map<String, Integer> methods = new HashMap<>();
        private int count;

        private Share(String kind, String name) {
            this.kind = kind;
            this.name = name;
        }

        @Override
        public int compareTo(Share other) {
            return other.count - count;
        }
    }
}
