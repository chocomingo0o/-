package kr.film36.darkroom;

import org.junit.runner.Description;
import org.junit.runner.JUnitCore;
import org.junit.runner.Result;
import org.junit.runner.notification.Failure;
import org.junit.runner.notification.RunListener;

/** JUnitCore를 돌리고 시험마다 한 줄, 끝에 "RESULT ..." 한 줄을 찍는다. 실패가 있으면 종료 코드 1. */
public class TestMain {
    public static void main(String[] names) throws Exception {
        final boolean verbose = "1".equals(System.getProperty("film36.test.verbose"));
        Class<?>[] classes = new Class<?>[names.length];
        for (int i = 0; i < names.length; i++) classes[i] = Class.forName(names[i]);
        JUnitCore core = new JUnitCore();
        final int[] ignored = {0};
        core.addListener(new RunListener() {
            @Override public void testFinished(Description d) { if (verbose) System.out.println("ran  " + d.getMethodName() + "  (" + d.getTestClass().getSimpleName() + ")"); }
            @Override public void testFailure(Failure f) { System.out.println("FAIL " + f.getDescription() + "\n" + f.getTrace()); }
            @Override public void testAssumptionFailure(Failure f) { ignored[0]++; System.out.println("SKIP " + f.getDescription() + ": " + f.getMessage()); }
            @Override public void testIgnored(Description d) { System.out.println("SKIP " + d); }
        });
        Result r = core.run(classes);
        System.out.println("RESULT run=" + r.getRunCount() + " passed=" + (r.getRunCount() - r.getFailureCount() - ignored[0])
                + " failed=" + r.getFailureCount() + " skipped=" + (r.getIgnoreCount() + ignored[0]) + " time=" + r.getRunTime() + "ms");
        System.exit(r.wasSuccessful() ? 0 : 1);
    }
}
