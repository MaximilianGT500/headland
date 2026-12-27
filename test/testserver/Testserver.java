import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.PrintWriter;
import java.lang.management.ManagementFactory;
import java.net.BindException;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;
import java.util.stream.Collectors;
import javax.management.ObjectName;

public final class Testserver {
    static final String VERSION = "26.4.1";
    static final Path ROOT = Path.of("").toAbsolutePath();
    static final Properties SETTINGS = new Properties();
    static final Map<String, UUID> ONLINE = new TreeMap<>();
    static final TreeSet<String> ALLOWED = new TreeSet<>();
    static final TreeSet<String> OPS = new TreeSet<>();
    static final Map<String, String> BANNED = new TreeMap<>();
    static PrintWriter log;
    static volatile double load = 6;
    static boolean saving = true;

    public interface StatsMBean {
        float getaverageTickTime();
        long[] gettickTimes();
    }

    public static final class Stats implements StatsMBean {
        private final long[] ticks = new long[100];

        public float getaverageTickTime() {
            long total = 0;
            for (long tick : gettickTimes()) total += tick;
            return total / 100f / 1_000_000f;
        }
        public long[] gettickTimes() {
            for (int index = 0; index < ticks.length; index++) ticks[index] = (long) ((load + ThreadLocalRandom.current().nextDouble() * load * 0.6) * 1e6);
            return ticks;
        }
    }

    static synchronized void say(String thread, String level, String text) {
        String line = "[" + LocalTime.now().format(DateTimeFormatter.ofPattern("HH:mm:ss")) + "] [" + thread + "/" + level + "]: " + text;
        System.out.println(line);
        log.println(line);
        log.flush();
    }

    static void info(String text) {
        say("Server thread", "INFO", text);
    }

    static String setting(String key, String value) {
        return (String) SETTINGS.computeIfAbsent(key, missing -> value);
    }

    static UUID idOf(String name) {
        UUID offline = UUID.nameUUIDFromBytes(("OfflinePlayer:" + name).getBytes(StandardCharsets.UTF_8));
        return setting("online-mode", "true").equals("false") ? offline : new UUID(offline.getMostSignificantBits() & ~0xF000L | 0x4000L, offline.getLeastSignificantBits());
    }

    static void install(String[] args) throws Exception {
        Path self = Path.of(Testserver.class.getProtectionDomain().getCodeSource().getLocation().toURI());
        String target;
        try (var in = Testserver.class.getResourceAsStream("/ziel.txt")) {
            target = new String(in.readAllBytes(), StandardCharsets.UTF_8).trim();
        }
        System.out.println("Downloading libraries");
        Path launch = ROOT.resolve(target);
        Files.createDirectories(launch.getParent());
        if (target.endsWith(".jar")) {
            if (!List.of(args).containsAll(List.of("install", "server", "--install-dir=./", "--download-server"))) System.exit(1);
            Files.copy(self, launch);
            Files.copy(self, ROOT.resolve("server.jar"));
        } else {
            Files.copy(self, ROOT.resolve("libraries/testserver.jar"));
            Files.writeString(launch, "-cp libraries/testserver.jar\nTestserver\n");
            Files.writeString(ROOT.resolve("run.sh"), "java @" + target + "\n");
        }
        System.out.println("The server installed successfully");
    }

    static void proxy() throws Exception {
        DateTimeFormatter clock = DateTimeFormatter.ofPattern("HH:mm:ss");
        java.util.function.Consumer<String> tell = text -> System.out.println("[" + LocalTime.now().format(clock) + " INFO]: " + text);
        tell.accept("Booting up Velocity 3.5.1 (git-testserver)...");
        if (!Files.readString(ROOT.resolve("velocity.toml")).contains("[servers]")) System.exit(1);
        try (ServerSocket server = new ServerSocket(25565)) {
            tell.accept("Listening on /[0:0:0:0:0:0:0:0%0]:25565");
            tell.accept("Done (0.21s)!");
            BufferedReader input = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
            String line;
            while ((line = input.readLine()) != null) {
                if (line.equals("shutdown") || line.equals("end") || line.equals("stop")) break;
                tell.accept(line.equals("velocity reload") ? "Velocity configuration successfully reloaded." : "This command does not exist.");
            }
        }
        tell.accept("Shutting down the proxy...");
    }

    static void writeLists() throws IOException {
        Files.writeString(ROOT.resolve("whitelist.json"), json(ALLOWED, name -> "\"uuid\":\"" + idOf(name) + "\",\"name\":\"" + name + "\""));
        Files.writeString(ROOT.resolve("ops.json"), json(OPS, name -> "\"uuid\":\"" + idOf(name) + "\",\"name\":\"" + name + "\",\"level\":4,\"bypassesPlayerLimit\":false"));
        Files.writeString(ROOT.resolve("banned-players.json"), json(BANNED.keySet(), name ->
            "\"uuid\":\"" + idOf(name) + "\",\"name\":\"" + name + "\",\"created\":\"2026-12-25 12:00:00 +0100\",\"source\":\"Server\",\"expires\":\"forever\",\"reason\":\"" + BANNED.get(name) + "\""));
        Files.writeString(ROOT.resolve("banned-ips.json"), "[]");
    }

    static String json(Iterable<String> names, java.util.function.Function<String, String> body) {
        List<String> entries = new ArrayList<>();
        for (String name : names) entries.add("  {" + body.apply(name) + "}");
        return "[\n" + String.join(",\n", entries) + "\n]\n";
    }

    static void join(String name) throws IOException {
        if (ONLINE.containsKey(name)) return;
        UUID id = idOf(name);
        int number = ONLINE.size() + 1;
        say("User Authenticator #" + number, "INFO", "UUID of player " + name + " is " + id);
        info(name + "[/203.0.113." + (10 + number) + ":51234] logged in with entity id " + (100 + number) + " at (" + (8.5 + number * 21) + ", 68.0, " + (8.5 - number * 17) + ")");
        info(name + " joined the game");
        ONLINE.put(name, id);
        savePlayer(name, id, number);
        Files.writeString(ROOT.resolve("usercache.json"), json(ONLINE.keySet(), entry ->
            "\"name\":\"" + entry + "\",\"uuid\":\"" + idOf(entry) + "\",\"expiresOn\":\"2027-01-25 12:00:00 +0100\"").replace("\n", ""));
    }

    static void savePlayer(String name, UUID id, int number) throws IOException {
        Path players = ROOT.resolve(setting("level-name", "world")).resolve("players");
        Welt.gzip(players.resolve("data/" + id + ".dat"), nbt -> {
            nbt.number("DataVersion", Welt.DATA_VERSION).real("Health", 20 - number * 1.5f).number("foodLevel", 18).number("XpLevel", 7 + number * 9).number("playerGameType", 0);
            nbt.text("Dimension", number == 4 ? "minecraft:the_nether" : "minecraft:overworld").list("Pos", 6, 3);
            nbt.out.writeDouble(8.5 + number * 21);
            nbt.out.writeDouble(68);
            nbt.out.writeDouble(8.5 - number * 17);
            String[] items = {"diamond_sword", "diamond_pickaxe", "oak_log", "cooked_beef", "torch", "cobblestone", "iron_ingot", "ender_pearl", "water_bucket"};
            nbt.list("Inventory", 10, items.length);
            for (int slot = 0; slot < items.length; slot++) {
                nbt.small("Slot", slot).text("id", "minecraft:" + items[slot]).number("count", slot < 2 || slot == 8 ? 1 : 7 + slot * 5);
                if (slot == 0) {
                    nbt.open("components").open("minecraft:enchantments").number("minecraft:sharpness", 5).close().close();
                }
                nbt.close();
            }
            nbt.open("equipment").open("head").text("id", "minecraft:diamond_helmet").number("count", 1).close();
            nbt.open("chest").text("id", "minecraft:elytra").number("count", 1).close().close();
            nbt.list("EnderItems", 10, 1).small("Slot", 0).text("id", "minecraft:netherite_ingot").number("count", 12).close();
        });
        int stone = 5200 * number;
        Files.createDirectories(players.resolve("stats"));
        Files.writeString(players.resolve("stats/" + id + ".json"), "{\"stats\":{\"minecraft:custom\":{\"minecraft:play_time\":" + 1_728_000 * number + ",\"minecraft:deaths\":" + (3 + number * 2)
            + ",\"minecraft:mob_kills\":" + 412 * number + ",\"minecraft:player_kills\":" + (number - 1) + ",\"minecraft:walk_one_cm\":" + 18_400_000L * number + ",\"minecraft:jump\":" + 9120 * number
            + "},\"minecraft:mined\":{\"minecraft:stone\":" + stone + ",\"minecraft:deepslate\":" + stone / 2 + ",\"minecraft:diamond_ore\":" + (number == 3 ? 190 : 4 * number) + ",\"minecraft:deepslate_diamond_ore\":" + 9 * number
            + ",\"minecraft:iron_ore\":" + 120 * number + ",\"minecraft:ancient_debris\":" + number + "}},\"DataVersion\":" + Welt.DATA_VERSION + "}");
    }

    static void leave(String name) {
        if (ONLINE.remove(name) == null) return;
        info(name + " lost connection: Disconnected");
        info(name + " left the game");
    }

    static void unknown(String line) {
        info("Unknown or incomplete command, see below for error");
        info(line + "<--[HERE]");
    }

    static boolean command(String line) throws Exception {
        String[] words = line.trim().replaceFirst("^/", "").split(" ");
        String first = words[0];
        String name = words.length > 1 ? words[1] : "";
        String rest = words.length > 2 ? String.join(" ", Arrays.copyOfRange(words, 2, words.length)) : "";
        switch (first) {
            case "stop" -> {
                info("Stopping the server");
                return false;
            }
            case "list" -> info("There are " + ONLINE.size() + " of a max of " + setting("max-players", "20") + " players online: " + String.join(", ", ONLINE.keySet()));
            case "say" -> info("[Not Secure] [Server] " + line.trim().substring(4));
            case "save-off" -> {
                info(saving ? "Automatic saving is now disabled" : "Saving is already turned off");
                saving = false;
            }
            case "save-on" -> {
                info(saving ? "Saving is already turned on" : "Automatic saving is now enabled");
                saving = true;
            }
            case "save-all" -> {
                info("Saving the game (this may take a moment!)");
                Thread.sleep(150);
                info("Saved the game");
            }
            case "kick" -> {
                if (!ONLINE.containsKey(name)) info("No player was found");
                else {
                    info("Kicked " + name + ": " + (rest.isEmpty() ? "Kicked by an operator" : rest));
                    leave(name);
                }
            }
            case "ban" -> {
                BANNED.put(name, rest.isEmpty() ? "Banned by an operator." : rest);
                writeLists();
                info("Banned " + name + ": " + BANNED.get(name));
                leave(name);
            }
            case "pardon" -> {
                info(BANNED.remove(name) == null ? "Nothing changed. The player isn't banned" : "Unbanned " + name);
                writeLists();
            }
            case "op" -> {
                info(OPS.add(name) ? "Made " + name + " a server operator" : "Nothing changed. The player already is an operator");
                writeLists();
            }
            case "deop" -> {
                info(OPS.remove(name) ? "Made " + name + " no longer a server operator" : "Nothing changed. The player is not an operator");
                writeLists();
            }
            case "whitelist" -> {
                if (name.equals("add") && ALLOWED.add(rest)) info("Added " + rest + " to the whitelist");
                else if (name.equals("remove") && ALLOWED.remove(rest)) info("Removed " + rest + " from the whitelist");
                else if (name.equals("on") || name.equals("off")) {
                    SETTINGS.setProperty("white-list", String.valueOf(name.equals("on")));
                    saveSettings();
                    info("Whitelist is now turned " + name);
                } else unknown(line);
                writeLists();
            }
            case "gamerule" -> {
                String rule = name.replaceFirst("^minecraft:", "");
                Object before = Welt.RULES.get(rule);
                if (before == null || rest.isEmpty() || before instanceof Boolean != rest.matches("true|false")) {
                    info("Incorrect argument for command");
                    unknown(line);
                } else {
                    Welt.RULES.put(rule, before instanceof Boolean ? (Object) Boolean.valueOf(rest) : (Object) Integer.valueOf(rest));
                    Welt.writeRules(ROOT.resolve(setting("level-name", "world")), Welt.RULES);
                    info("Gamerule minecraft:" + rule + " is now set to: " + rest);
                }
            }
            case "seed" -> info("Seed: [" + seed() + "]");
            case "testjoin" -> join(name);
            case "testleave" -> leave(name);
            case "testchat" -> info("<" + name + "> " + rest);
            case "testline" -> info(line.trim().substring(9));
            case "testload" -> load = Double.parseDouble(name);
            case "testflood" -> {
                for (int count = 0; count < Integer.parseInt(name); count++) info("Zeile " + count + " von vielen, damit die Konsole etwas zu tun hat");
            }
            case "testcrash" -> {
                say("Server thread", "ERROR", "Encountered an unexpected exception");
                System.out.println("java.lang.OutOfMemoryError: Java heap space");
                System.exit(1);
            }
            default -> unknown(line);
        }
        return true;
    }

    static long seed() {
        String text = setting("level-seed", "");
        try {
            return text.isEmpty() ? 4242 : Long.parseLong(text);
        } catch (NumberFormatException words) {
            return text.hashCode();
        }
    }

    static void saveSettings() throws IOException {
        try (var out = Files.newBufferedWriter(ROOT.resolve("server.properties"))) {
            SETTINGS.store(out, "Minecraft server properties");
        }
    }

    static int readVarInt(DataInputStream in) throws IOException {
        int value = 0;
        for (int index = 0; index < 5; index++) {
            int part = in.readByte();
            value |= (part & 0x7f) << (7 * index);
            if ((part & 0x80) == 0) break;
        }
        return value;
    }

    static void writeVarInt(DataOutputStream out, int value) throws IOException {
        int rest = value;
        while ((rest & ~0x7f) != 0) {
            out.writeByte(rest & 0x7f | 0x80);
            rest >>>= 7;
        }
        out.writeByte(rest);
    }

    static void answer(Socket socket) {
        try (socket) {
            socket.setSoTimeout(5000);
            DataInputStream in = new DataInputStream(socket.getInputStream());
            readVarInt(in);
            if (readVarInt(in) != 0) return;
            int protocol = readVarInt(in);
            in.skipBytes(readVarInt(in) + 2);
            if (readVarInt(in) != 1) return;
            readVarInt(in);
            readVarInt(in);
            String text = "{\"version\":{\"name\":\"" + VERSION + "\",\"protocol\":" + protocol + "},\"players\":{\"max\":" + setting("max-players", "20") + ",\"online\":" + ONLINE.size()
                + "},\"description\":{\"text\":\"" + setting("motd", "A Minecraft Server") + "\"}}";
            ByteArrayOutputStream body = new ByteArrayOutputStream();
            DataOutputStream part = new DataOutputStream(body);
            writeVarInt(part, 0);
            writeVarInt(part, text.getBytes(StandardCharsets.UTF_8).length);
            part.write(text.getBytes(StandardCharsets.UTF_8));
            DataOutputStream out = new DataOutputStream(socket.getOutputStream());
            writeVarInt(out, body.size());
            out.write(body.toByteArray());
            out.flush();
        } catch (IOException gone) {
            return;
        }
    }

    public static void main(String[] args) throws Exception {
        if (List.of(args).contains("--installServer") || List.of(args).contains("install")) {
            install(args);
            return;
        }
        if (Files.exists(ROOT.resolve("velocity.toml"))) {
            proxy();
            return;
        }
        Files.createDirectories(ROOT.resolve("logs"));
        log = new PrintWriter(Files.newBufferedWriter(ROOT.resolve("logs/latest.log")));
        Path eula = ROOT.resolve("eula.txt");
        if (!Files.exists(eula)) Files.writeString(eula, "eula=false\n");
        if (Files.exists(ROOT.resolve("server.properties"))) try (var in = Files.newBufferedReader(ROOT.resolve("server.properties"))) {
            SETTINGS.load(in);
        }
        for (String[] pair : new String[][] {{"level-name", "world"}, {"level-seed", ""}, {"max-players", "20"}, {"motd", "A Minecraft Server"}, {"server-port", "25565"}, {"white-list", "false"}, {"view-distance", "10"},
            {"simulation-distance", "10"}, {"difficulty", "easy"}, {"gamemode", "survival"}, {"enable-jmx-monitoring", "false"}, {"online-mode", "true"}, {"pvp", "true"}, {"sync-chunk-writes", "true"}}) setting(pair[0], pair[1]);
        saveSettings();
        if (!Files.readString(eula).contains("eula=true")) {
            say("main", "INFO", "You need to agree to the EULA in order to run the server. Go to eula.txt for more info.");
            return;
        }
        Runtime.getRuntime().addShutdownHook(new Thread(() -> say("Server Shutdown Thread", "INFO", "Stopping server")));
        info("Starting minecraft server version " + VERSION);
        info("Loading properties");
        info("Default game type: " + setting("gamemode", "survival").toUpperCase());
        int port = Integer.parseInt(setting("server-port", "25565"));
        info("Starting Minecraft server on *:" + port);
        ServerSocket server = new ServerSocket();
        try {
            server.bind(new InetSocketAddress(port));
        } catch (BindException taken) {
            say("Server thread", "WARN", "**** FAILED TO BIND TO PORT!");
            System.exit(1);
        }
        Thread listener = new Thread(() -> {
            while (true) try {
                Socket socket = server.accept();
                Thread.ofVirtual().start(() -> answer(socket));
            } catch (IOException closed) {
                return;
            }
        });
        listener.setDaemon(true);
        listener.start();
        long begin = System.nanoTime();
        String level = setting("level-name", "world");
        info("Preparing level \"" + level + "\"");
        if (!Files.exists(ROOT.resolve(level).resolve("level.dat"))) new Welt(seed()).create(ROOT.resolve(level), level, Integer.getInteger("test.radius", 6));
        writeLists();
        if (setting("enable-jmx-monitoring", "false").equals("true")) ManagementFactory.getPlatformMBeanServer().registerMBean(new Stats(), new ObjectName("net.minecraft.server:type=Server"));
        info(String.format("Done (%.3fs)! For help, type \"help\"", (System.nanoTime() - begin) / 1e9));
        if (Boolean.getBoolean("test.takt")) Takt.start();
        BufferedReader input = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        String line;
        while ((line = input.readLine()) != null) if (!line.isBlank() && !command(line)) break;
        for (String name : List.copyOf(ONLINE.keySet())) leave(name);
        info("Stopping server");
        info("Saving players");
        info("Saving worlds");
        info("Saving chunks for level 'ServerLevel[" + level + "]'/minecraft:overworld");
        server.close();
        info("ThreadedAnvilChunkStorage: All dimensions are saved");
    }
}
