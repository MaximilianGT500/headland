package beispiel;

public final class Waechter implements java.util.function.DoubleConsumer {
    @Override
    public void accept(double milliseconds) {
        rechne(milliseconds);
    }

    private static void rechne(double milliseconds) {
        long end = System.nanoTime() + (long) (milliseconds * 1e6);
        double value = 1;
        while (System.nanoTime() < end) value = Math.sqrt(value + 1);
        if (value < 0) throw new IllegalStateException();
    }
}
