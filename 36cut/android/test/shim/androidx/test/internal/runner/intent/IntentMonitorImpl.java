// 대체본: androidx.test:monitor 는 Maven Central에 없다(Google Maven에만 있고 이 빌드 환경에서는 받을 수 없다).
// Robolectric 4.14.1이 실행 중에 부르는 클래스와 메서드만 같은 이름과 같은 시그니처로 적었다. 시험하는 대상(래퍼, 안드로이드 프레임워크)은 아니다.
package androidx.test.internal.runner.intent;

import android.content.Intent;
import androidx.test.runner.intent.IntentCallback;
import androidx.test.runner.intent.IntentMonitor;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

public final class IntentMonitorImpl implements IntentMonitor {
    private final List<IntentCallback> callbacks = new CopyOnWriteArrayList<IntentCallback>();

    @Override
    public void addIntentCallback(IntentCallback callback) { callbacks.add(callback); }

    @Override
    public void removeIntentCallback(IntentCallback callback) { callbacks.remove(callback); }

    public void signalIntent(Intent intent) {
        for (IntentCallback c : callbacks) c.onIntentSent(new Intent(intent));
    }
}
