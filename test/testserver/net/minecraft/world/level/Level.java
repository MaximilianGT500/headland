package net.minecraft.world.level;

public final class Level {
    private Level() {}

    public static void tickBlockEntities(Runnable work) {
        work.run();
    }
}
