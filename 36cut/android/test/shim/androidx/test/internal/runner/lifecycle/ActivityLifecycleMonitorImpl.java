// 대체본: androidx.test:monitor 는 Maven Central에 없다(Google Maven에만 있고 이 빌드 환경에서는 받을 수 없다).
// Robolectric 4.14.1이 실행 중에 부르는 클래스와 메서드만 같은 이름과 같은 시그니처로 적었다. 시험하는 대상(래퍼, 안드로이드 프레임워크)은 아니다.
package androidx.test.internal.runner.lifecycle;

import android.app.Activity;
import androidx.test.runner.lifecycle.ActivityLifecycleCallback;
import androidx.test.runner.lifecycle.ActivityLifecycleMonitor;
import androidx.test.runner.lifecycle.Stage;
import java.util.ArrayList;
import java.util.Collection;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;

public final class ActivityLifecycleMonitorImpl implements ActivityLifecycleMonitor {
    private final List<ActivityLifecycleCallback> callbacks = new CopyOnWriteArrayList<ActivityLifecycleCallback>();
    private final Map<Activity, Stage> stages = new IdentityHashMap<Activity, Stage>();

    public ActivityLifecycleMonitorImpl() { }

    @Override
    public void addLifecycleCallback(ActivityLifecycleCallback callback) { callbacks.add(callback); }

    @Override
    public void removeLifecycleCallback(ActivityLifecycleCallback callback) { callbacks.remove(callback); }

    @Override
    public synchronized Stage getLifecycleStageOf(Activity activity) {
        Stage s = stages.get(activity);
        if (s == null) throw new IllegalArgumentException("Unknown activity: " + activity);
        return s;
    }

    @Override
    public synchronized Collection<Activity> getActivitiesInStage(Stage stage) {
        List<Activity> out = new ArrayList<Activity>();
        for (Map.Entry<Activity, Stage> e : stages.entrySet()) if (e.getValue() == stage) out.add(e.getKey());
        return out;
    }

    public void signalLifecycleChange(Stage stage, Activity activity) {
        synchronized (this) {
            if (stage == Stage.DESTROYED) stages.remove(activity);
            else stages.put(activity, stage);
        }
        for (ActivityLifecycleCallback c : callbacks) c.onActivityLifecycleChanged(activity, stage);
    }
}
