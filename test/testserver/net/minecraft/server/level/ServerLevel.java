package net.minecraft.server.level;

public final class ServerLevel {
    private ServerLevel() {}

    public static void tickNonPassenger(Runnable work) {
        work.run();
    }

    public static void tickChunk(Runnable work) {
        work.run();
    }
}
