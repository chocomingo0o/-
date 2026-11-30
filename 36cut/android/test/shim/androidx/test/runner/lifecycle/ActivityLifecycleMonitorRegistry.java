// 대체본: androidx.test:monitor 는 Maven Central에 없다(Google Maven에만 있고 이 빌드 환경에서는 받을 수 없다).
// Robolectric 4.14.1이 실행 중에 부르는 클래스와 메서드만 같은 이름과 같은 시그니처로 적었다. 시험하는 대상(래퍼, 안드로이드 프레임워크)은 아니다.
package androidx.test.runner.lifecycle;

import java.util.concurrent.atomic.AtomicReference;

public final class ActivityLifecycleMonitorRegistry {
    private static final AtomicReference<ActivityLifecycleMonitor> ref = new AtomicReference<ActivityLifecycleMonitor>();

    private ActivityLifecycleMonitorRegistry() { }

    public static ActivityLifecycleMonitor getInstance() {
        ActivityLifecycleMonitor m = ref.get();
        if (m == null) throw new IllegalStateException("No lifecycle monitor registered!");
        return m;
    }

    public static void registerInstance(ActivityLifecycleMonitor monitor) { ref.set(monitor); }
}
