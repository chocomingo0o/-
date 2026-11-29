package kr.film36.darkroom;

import static org.junit.Assert.*;
import static org.robolectric.Shadows.shadowOf;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = {29, 30, 34})
public class MainActivitySmokeTest {
    @Test
    public void starts() throws Exception {
        ActivityController<MainActivity> c = Robolectric.buildActivity(MainActivity.class).setup();
        MainActivity a = c.get();
        assertNotNull(a.web);
        assertEquals(MainActivity.START, shadowOf(a.web).getLastLoadedUrl());
        java.io.InputStream in = a.getAssets().open("www/index.html");
        assertTrue(in.read() > 0);
        System.out.println("label=" + a.getPackageManager().getApplicationLabel(a.getApplicationInfo()) + " sdk=" + android.os.Build.VERSION.SDK_INT);
    }
}
