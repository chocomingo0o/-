// 대체본: androidx.test:monitor 는 Maven Central에 없다(Google Maven에만 있고 이 빌드 환경에서는 받을 수 없다).
// Robolectric 4.14.1이 실행 중에 부르는 클래스와 메서드만 같은 이름과 같은 시그니처로 적었다. 시험하는 대상(래퍼, 안드로이드 프레임워크)은 아니다.
package androidx.test.platform.app;

import android.app.Instrumentation;
import android.os.Bundle;
import java.util.concurrent.atomic.AtomicReference;

public final class InstrumentationRegistry {
    private static final AtomicReference<Instrumentation> instrumentation = new AtomicReference<Instrumentation>();
    private static final AtomicReference<Bundle> arguments = new AtomicReference<Bundle>();

    private InstrumentationRegistry() { }

    public static Instrumentation getInstrumentation() {
        Instrumentation i = instrumentation.get();
        if (i == null) throw new IllegalStateException("No instrumentation registered! Must run under a registering instrumentation.");
        return i;
    }

    public static Bundle getArguments() {
        Bundle b = arguments.get();
        if (b == null) throw new IllegalStateException("No instrumentation arguments registered!");
        return new Bundle(b);
    }

    public static void registerInstance(Instrumentation i, Bundle args) {
        instrumentation.set(i);
        arguments.set(args);
    }
}
