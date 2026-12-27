import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.DeflaterOutputStream;
import java.util.zip.GZIPOutputStream;

final class Welt {
    static final int DATA_VERSION = 5141;
    static final int BOTTOM = -64;
    static final int HEIGHT = 384;

    private final long seed;
    private final List<String> names = new ArrayList<>(List.of("minecraft:air"));
    private final Map<String, Short> ids = new HashMap<>(Map.of("minecraft:air", (short) 0));

    Welt(long seed) {
        this.seed = seed;
    }

    static final Map<String, Object> RULES = new java.util.TreeMap<>(Map.of(
        "keep_inventory", false, "mob_griefing", true, "advance_time", true, "advance_weather", true, "pvp", true,
        "fall_damage", true, "show_death_messages", true, "random_tick_speed", 3, "players_sleeping_percentage", 100, "spawn_phantoms", true));

    static void writeRules(Path world, Map<String, Object> rules) throws IOException {
        gzip(world.resolve("data/minecraft/game_rules.dat"), nbt -> {
            nbt.number("DataVersion", DATA_VERSION).open("data");
            for (var rule : rules.entrySet())
                if (rule.getValue() instanceof Integer number) nbt.number("minecraft:" + rule.getKey(), number);
                else nbt.small("minecraft:" + rule.getKey(), (Boolean) rule.getValue() ? 1 : 0);
            nbt.close();
        });
    }

    static final class Nbt {
        final ByteArrayOutputStream bytes = new ByteArrayOutputStream(1 << 15);
        final DataOutputStream out = new DataOutputStream(bytes);

        Nbt tag(int type, String name) throws IOException {
            out.writeByte(type);
            out.writeUTF(name);
            return this;
        }
        Nbt open(String name) throws IOException {
            return tag(10, name);
        }
        Nbt close() throws IOException {
            out.writeByte(0);
            return this;
        }
        Nbt number(String name, int value) throws IOException {
            tag(3, name).out.writeInt(value);
            return this;
        }
        Nbt small(String name, int value) throws IOException {
            tag(1, name).out.writeByte(value);
            return this;
        }
        Nbt big(String name, long value) throws IOException {
            tag(4, name).out.writeLong(value);
            return this;
        }
        Nbt real(String name, float value) throws IOException {
            tag(5, name).out.writeFloat(value);
            return this;
        }
        Nbt text(String name, String value) throws IOException {
            tag(8, name).out.writeUTF(value);
            return this;
        }
        Nbt longs(String name, long[] values) throws IOException {
            tag(12, name).out.writeInt(values.length);
            for (long value : values) out.writeLong(value);
            return this;
        }
        Nbt list(String name, int type, int size) throws IOException {
            tag(9, name).out.writeByte(type);
            out.writeInt(size);
            return this;
        }
    }

    interface Fill {
        void into(Nbt nbt) throws IOException;
    }

    static void gzip(Path file, Fill fill) throws IOException {
        Nbt nbt = new Nbt().open("");
        fill.into(nbt);
        nbt.close();
        Files.createDirectories(file.getParent());
        try (GZIPOutputStream out = new GZIPOutputStream(Files.newOutputStream(file))) {
            nbt.bytes.writeTo(out);
        }
    }

    private short id(String name) {
        return ids.computeIfAbsent("minecraft:" + name, key -> {
            names.add(key);
            return (short) (names.size() - 1);
        });
    }

    private double random(int x, int z, int salt) {
        long value = seed + x * 341873128712L + z * 132897987541L + salt * 9871293L;
        value = (value ^ (value >>> 30)) * 0xbf58476d1ce4e5b9L;
        value = (value ^ (value >>> 27)) * 0x94d049bb133111ebL;
        return ((value ^ (value >>> 31)) >>> 11) / (double) (1L << 53);
    }

    private double noise(double x, double z, int salt) {
        int left = (int) Math.floor(x);
        int top = (int) Math.floor(z);
        double u = x - left;
        double v = z - top;
        u = u * u * (3 - 2 * u);
        v = v * v * (3 - 2 * v);
        double a = random(left, top, salt) * (1 - u) + random(left + 1, top, salt) * u;
        double b = random(left, top + 1, salt) * (1 - u) + random(left + 1, top + 1, salt) * u;
        return a * (1 - v) + b * v;
    }

    private double layers(double x, double z, int salt) {
        return noise(x, z, salt) * 0.55 + noise(x * 2.1, z * 2.1, salt + 1) * 0.27 + noise(x * 4.3, z * 4.3, salt + 2) * 0.12 + noise(x * 9, z * 9, salt + 3) * 0.06;
    }

    private int ground(int x, int z) {
        double land = layers(x / 210.0, z / 210.0, 1);
        double peaks = Math.pow(1 - Math.abs(layers(x / 150.0, z / 150.0, 7) * 2 - 1), 3);
        double river = Math.abs(layers(x / 260.0, z / 260.0, 13) * 2 - 1);
        double height = 44 + land * 46 + peaks * 46 * Math.max(0, land - 0.42) * 3;
        if (river < 0.045) height = Math.min(height, 56 + river * 160);
        double calm = Math.min(1, Math.hypot(x - 8, z - 8) / 70);
        return (int) Math.round(height * calm + 67 * (1 - calm));
    }

    private void overworld(short[] blocks, int chunkX, int chunkZ) {
        for (int dx = 0; dx < 16; dx++)
            for (int dz = 0; dz < 16; dz++) {
                int x = chunkX * 16 + dx;
                int z = chunkZ * 16 + dz;
                int top = ground(x, z);
                double heat = layers(x / 330.0, z / 330.0, 21);
                boolean cold = heat < 0.4;
                boolean desert = heat > 0.6;
                String cover = top <= 63 ? (top < 55 ? "gravel" : "sand") : top > 104 ? "snow_block" : top > 92 ? "stone" : desert ? "sand" : "grass_block";
                for (int y = BOTTOM; y <= Math.max(top, 62); y++) {
                    String name = y == BOTTOM ? "bedrock" : y < 0 ? "deepslate" : y < top - 3 ? "stone" : y < top ? (desert || top <= 63 ? "sand" : "dirt") : y == top ? cover : "water";
                    put(blocks, dx, y, dz, name);
                }
                if (cold && top < 62) put(blocks, dx, 62, dz, "ice");
                if (cold && top > 63 && top <= 92) put(blocks, dx, top + 1, dz, "snow");
                boolean town = Math.abs(x - 8) < 52 && Math.abs(z - 8) < 52;
                if (town && top > 62) village(blocks, dx, top, dz, x, z);
                else if (cover.equals("grass_block") && random(x, z, 31) < 0.02) put(blocks, dx, top + 1, dz, random(x, z, 32) < 0.5 ? "poppy" : "dandelion");
                else if (desert && cover.equals("sand") && top > 64 && random(x, z, 33) < 0.004) for (int y = 1; y < 4; y++) put(blocks, dx, top + y, dz, "cactus");
            }
        for (int dx = 2; dx < 14; dx++)
            for (int dz = 2; dz < 14; dz++) {
                int x = chunkX * 16 + dx;
                int z = chunkZ * 16 + dz;
                int top = ground(x, z);
                double heat = layers(x / 330.0, z / 330.0, 21);
                double woods = layers(x / 95.0, z / 95.0, 41);
                boolean town = Math.abs(x - 8) < 56 && Math.abs(z - 8) < 56;
                if (town || top < 65 || top > 92 || heat > 0.6 || random(x, z, 42) > (woods > 0.52 ? 0.035 : 0.002)) continue;
                String wood = heat < 0.45 ? "spruce" : random(x, z, 43) < 0.25 ? "birch" : "oak";
                int size = 5 + (int) (random(x, z, 44) * 3);
                for (int y = 1; y < size; y++) put(blocks, dx, top + y, dz, wood + "_log");
                for (int ox = -2; ox <= 2; ox++)
                    for (int oz = -2; oz <= 2; oz++)
                        for (int y = size - 2; y <= size + 1; y++) {
                            int reach = y >= size ? 1 : 2;
                            if (Math.abs(ox) <= reach && Math.abs(oz) <= reach && (ox != 0 || oz != 0 || y >= size) && Math.abs(ox) + Math.abs(oz) < 4)
                                put(blocks, dx + ox, top + y, dz + oz, wood + "_leaves");
                        }
            }
    }

    private void village(short[] blocks, int dx, int top, int dz, int x, int z) {
        int column = Math.floorMod(x, 26);
        int row = Math.floorMod(z, 26);
        if (column < 3 || row < 3) {
            put(blocks, dx, top, dz, "dirt_path");
            return;
        }
        int houseX = Math.floorDiv(x, 26);
        int houseZ = Math.floorDiv(z, 26);
        double kind = random(houseX, houseZ, 51);
        boolean inside = column >= 6 && column <= 18 && row >= 7 && row <= 17;
        if (!inside) return;
        if (kind < 0.3) {
            put(blocks, dx, top, dz, column % 5 == 0 ? "water" : "farmland");
            if (column % 5 != 0) put(blocks, dx, top + 1, dz, "wheat");
            return;
        }
        String[] roofs = {"spruce_planks", "dark_oak_planks", "bricks", "red_terracotta", "cobblestone", "blue_terracotta"};
        String roof = roofs[(int) (random(houseX, houseZ, 52) * roofs.length)];
        int edge = Math.min(Math.min(column - 6, 18 - column), Math.min(row - 7, 17 - row));
        for (int y = 1; y <= 4; y++) if (edge == 1) put(blocks, dx, top + y, dz, "oak_planks");
        put(blocks, dx, top + 4 + Math.min(4, edge), dz, roof);
    }

    private void nether(short[] blocks, int chunkX, int chunkZ) {
        for (int dx = 0; dx < 16; dx++)
            for (int dz = 0; dz < 16; dz++) {
                int x = chunkX * 16 + dx;
                int z = chunkZ * 16 + dz;
                int floor = (int) (18 + layers(x / 70.0, z / 70.0, 61) * 52);
                int roof = (int) (84 + layers(x / 60.0, z / 60.0, 67) * 26);
                double zone = layers(x / 140.0, z / 140.0, 71);
                String cover = zone < 0.4 ? "warped_nylium" : zone > 0.6 ? "crimson_nylium" : zone > 0.53 ? "soul_sand" : "netherrack";
                for (int y = 0; y < 128; y++) {
                    if (y == 0 || y == 127) put(blocks, dx, y, dz, "bedrock");
                    else if (y < floor || y > roof) put(blocks, dx, y, dz, "netherrack");
                    else if (y == floor) put(blocks, dx, y, dz, y > 31 ? cover : "netherrack");
                    else if (y <= 31) put(blocks, dx, y, dz, "lava");
                }
            }
    }

    private void end(short[] blocks, int chunkX, int chunkZ) {
        for (int dx = 0; dx < 16; dx++)
            for (int dz = 0; dz < 16; dz++) {
                int x = chunkX * 16 + dx;
                int z = chunkZ * 16 + dz;
                double far = Math.hypot(x, z);
                double edge = 92 + layers(x / 30.0, z / 30.0, 81) * 40;
                if (far > edge) continue;
                int thick = (int) Math.min(30, (edge - far) * 0.8);
                for (int y = 60 - thick; y <= 60; y++) put(blocks, dx, y, dz, "end_stone");
                for (int pillar = 0; pillar < 10; pillar++) {
                    double angle = pillar * Math.PI / 5;
                    if (Math.hypot(x - Math.cos(angle) * 42, z - Math.sin(angle) * 42) < 3.5) for (int y = 61; y < 90 + pillar * 2; y++) put(blocks, dx, y, dz, "obsidian");
                }
            }
    }

    private void put(short[] blocks, int dx, int y, int dz, String name) {
        blocks[(y - BOTTOM) * 256 + dz * 16 + dx] = id(name);
    }

    private static long[] pack(int[] values, int bits) {
        int per = 64 / bits;
        long[] packed = new long[(values.length + per - 1) / per];
        for (int index = 0; index < values.length; index++) packed[index / per] |= ((long) values[index]) << (index % per * bits);
        return packed;
    }

    private byte[] chunk(String dimension, int chunkX, int chunkZ, long inhabited) throws IOException {
        short[] blocks = new short[HEIGHT * 256];
        if (dimension.equals("overworld")) overworld(blocks, chunkX, chunkZ);
        else if (dimension.equals("the_nether")) nether(blocks, chunkX, chunkZ);
        else end(blocks, chunkX, chunkZ);
        int[] surface = new int[256];
        for (int column = 0; column < 256; column++)
            for (int y = HEIGHT - 1; y >= 0; y--)
                if (blocks[y * 256 + column] != 0) {
                    surface[column] = y + 1;
                    break;
                }
        Nbt nbt = new Nbt().open("");
        nbt.number("DataVersion", DATA_VERSION).number("xPos", chunkX).number("zPos", chunkZ).number("yPos", BOTTOM / 16);
        nbt.text("Status", "minecraft:full").big("InhabitedTime", inhabited).big("LastUpdate", 1000);
        nbt.open("Heightmaps").longs("WORLD_SURFACE", pack(surface, 9)).longs("MOTION_BLOCKING", pack(surface, 9)).close();
        nbt.list("sections", 10, HEIGHT / 16);
        for (int section = 0; section < HEIGHT / 16; section++) {
            Map<Short, Integer> palette = new HashMap<>();
            List<Short> order = new ArrayList<>();
            int[] cells = new int[4096];
            for (int cell = 0; cell < 4096; cell++) {
                short block = blocks[section * 4096 + cell];
                Integer place = palette.get(block);
                if (place == null) {
                    place = order.size();
                    palette.put(block, place);
                    order.add(block);
                }
                cells[cell] = place;
            }
            nbt.small("Y", section + BOTTOM / 16).open("block_states").list("palette", 10, order.size());
            for (short block : order) {
                nbt.text("Name", names.get(block));
                nbt.close();
            }
            if (order.size() > 1) nbt.longs("data", pack(cells, Math.max(4, 32 - Integer.numberOfLeadingZeros(order.size() - 1))));
            nbt.close().open("biomes").list("palette", 8, 1).out.writeUTF("minecraft:plains");
            nbt.close().close();
        }
        nbt.list("block_entities", 10, 0).close();
        return nbt.bytes.toByteArray();
    }

    void region(Path folder, String dimension, int regionX, int regionZ, int radius) throws IOException {
        Files.createDirectories(folder);
        try (RandomAccessFile file = new RandomAccessFile(folder.resolve("r." + regionX + "." + regionZ + ".mca").toFile(), "rw")) {
            file.setLength(8192);
            int sector = 2;
            boolean any = false;
            for (int index = 0; index < 1024; index++) {
                int chunkX = regionX * 32 + index % 32;
                int chunkZ = regionZ * 32 + index / 32;
                double far = Math.hypot(chunkX + 0.5, chunkZ + 0.5);
                if (far > radius) continue;
                any = true;
                ByteArrayOutputStream packed = new ByteArrayOutputStream(1 << 13);
                try (DeflaterOutputStream out = new DeflaterOutputStream(packed)) {
                    out.write(chunk(dimension, chunkX, chunkZ, far > radius * 0.7 ? 0 : (long) (90000 / (1 + far))));
                }
                int sectors = (packed.size() + 5 + 4095) / 4096;
                file.seek(sector * 4096L);
                file.writeInt(packed.size() + 1);
                file.writeByte(2);
                file.write(packed.toByteArray());
                file.setLength((sector + sectors) * 4096L);
                file.seek(index * 4L);
                file.writeInt(sector << 8 | sectors);
                file.seek(4096 + index * 4L);
                file.writeInt((int) (System.currentTimeMillis() / 1000));
                sector += sectors;
            }
            if (!any) file.setLength(0);
        }
        Path made = folder.resolve("r." + regionX + "." + regionZ + ".mca");
        if (Files.size(made) == 0) Files.delete(made);
    }

    void create(Path world, String name, int radius) throws IOException {
        gzip(world.resolve("level.dat"), nbt -> {
            nbt.open("Data").text("LevelName", name).number("DataVersion", DATA_VERSION).big("LastPlayed", System.currentTimeMillis()).big("Time", 1284000);
            nbt.open("Version").number("Id", DATA_VERSION).text("Name", "26.4.1").text("Series", "main").small("Snapshot", 0).close();
            nbt.open("difficulty_settings").text("difficulty", "normal").small("hardcore", 0).small("locked", 0).close();
            nbt.open("spawn").tag(11, "pos").out.writeInt(3);
            nbt.out.writeInt(8);
            nbt.out.writeInt(68);
            nbt.out.writeInt(8);
            nbt.text("dimension", "minecraft:overworld").close();
            nbt.open("DataPacks").list("Enabled", 8, 1).out.writeUTF("vanilla");
            nbt.list("Disabled", 8, 0).close().close();
        });
        writeRules(world, RULES);
        gzip(world.resolve("data/minecraft/world_gen_settings.dat"), nbt -> nbt.open("data").big("seed", seed).small("generate_structures", 1).small("bonus_chest", 0).close());
        int regions = (radius + 31) / 32;
        for (int regionX = -regions; regionX < regions; regionX++)
            for (int regionZ = -regions; regionZ < regions; regionZ++) {
                region(world.resolve("dimensions/minecraft/overworld/region"), "overworld", regionX, regionZ, radius);
                if (regionX >= -1 && regionX < 1 && regionZ >= -1 && regionZ < 1) {
                    region(world.resolve("dimensions/minecraft/the_nether/region"), "the_nether", regionX, regionZ, Math.min(radius, 14));
                    region(world.resolve("dimensions/minecraft/the_end/region"), "the_end", regionX, regionZ, Math.min(radius, 10));
                }
            }
    }
}
