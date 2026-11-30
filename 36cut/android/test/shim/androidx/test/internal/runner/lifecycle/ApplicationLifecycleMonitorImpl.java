// 대체본: androidx.test:monitor 는 Maven Central에 없다(Google Maven에만 있고 이 빌드 환경에서는 받을 수 없다).
// Robolectric 4.14.1이 실행 중에 부르는 클래스와 메서드만 같은 이름과 같은 시그니처로 적었다. 시험하는 대상(래퍼, 안드로이드 프레임워크)은 아니다.
package androidx.test.internal.runner.lifecycle;

import android.app.Application;
import androidx.test.runner.lifecycle.ApplicationLifecycleCallback;
import androidx.test.runner.lifecycle.ApplicationLifecycleMonitor;
import androidx.test.runner.lifecycle.ApplicationStage;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

public class ApplicationLifecycleMonitorImpl implements ApplicationLifecycleMonitor {
    private final List<ApplicationLifecycleCallback> callbacks = new CopyOnWriteArrayList<ApplicationLifecycleCallback>();

    @Override
    public void addLifecycleCallback(ApplicationLifecycleCallback callback) { callbacks.add(callback); }

    @Override
    public void removeLifecycleCallback(ApplicationLifecycleCallback callback) { callbacks.remove(callback); }

    public void signalLifecycleChange(Application app, ApplicationStage stage) {
        for (ApplicationLifecycleCallback c : callbacks) c.onApplicationLifecycleChanged(app, stage);
    }
}
