package kr.film36.darkroom;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNotSame;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.Application;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.FeatureInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.drawable.ColorDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Base64;
import android.view.KeyEvent;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowActivity;
import org.robolectric.shadows.ShadowAlertDialog;
import org.robolectric.shadows.ShadowWebView;
import org.robolectric.util.ReflectionHelpers;
import org.robolectric.util.ReflectionHelpers.ClassParameter;
import org.robolectric.annotation.Implementation;
import org.robolectric.annotation.Implements;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * 래퍼 스모크 테스트. 진짜 안드로이드 프레임워크 코드(API 29, 30, 34) 위에서 MainActivity를 그대로 실행한다.
 * 가짜인 것: WebView 엔진(Robolectric의 ShadowWebView가 호출만 적어 둔다), MediaStore 제공자(Fakes.Media),
 * 시스템 권한 창(결과를 시험이 직접 넣는다), 페이지(자바스크립트의 답을 시험이 대신 한다).
 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = {29, 30, 34})
public class MainActivitySmokeTest {
    static final String ORIGIN = "https://appassets.androidplatform.net/";
    static final String VIDEO = PermissionRequest.RESOURCE_VIDEO_CAPTURE;
    static final String AUDIO = PermissionRequest.RESOURCE_AUDIO_CAPTURE;
    static final String IMAGES = "content://media/external_primary/images/media";
    static final String VIDEOS = "content://media/external_primary/video/media";
    static final String DOWNLOADS = "content://media/external_primary/downloads";
    /** WebResourceResponse에 상태를 따로 정하지 않으면 getStatusCode()는 0이고 WebView는 200으로 보낸다 */
    static final int OK = 0;

    ActivityController<MainActivity> controller;
    MainActivity a;
    Fakes.Media media;

    @Before
    public void setUp() {
        media = Robolectric.buildContentProvider(Fakes.Media.class).create("media").get();
        controller = Robolectric.buildActivity(MainActivity.class).setup();   // create, start, resume, 화면에 붙이기
        a = controller.get();
        // Robolectric은 매니페스트에 적힌 권한을 모두 준 채로 시작한다. 실제 첫 실행처럼 없는 상태에서 시작한다.
        app().denyPermissions(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO);
        idle();
    }

    @After
    public void tearDown() {
        try { if (!a.isDestroyed()) controller.pause().stop().destroy(); } catch (Throwable ignored) { }
    }

    // ------------------------------------------------------------------ 도우미

    org.robolectric.shadows.ShadowApplication app() { return shadowOf((Application) a.getApplication()); }
    static void idle() { shadowOf(Looper.getMainLooper()).idle(); }
    ShadowWebView sweb() { return shadowOf(a.web); }
    MainActivity.Bridge bridge() { return (MainActivity.Bridge) sweb().getJavascriptInterface("Film36Android"); }
    MainActivity.Chrome chrome() { return (MainActivity.Chrome) sweb().getWebChromeClient(); }
    MainActivity.Renderer client() { return (MainActivity.Renderer) sweb().getWebViewClient(); }
    boolean keepScreenOn() { return (a.getWindow().getAttributes().flags & WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) != 0; }
    static String b64(String s) { return Base64.encodeToString(s.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP); }

    /** 브리지 메서드는 실제로 WebView의 JavaBridge 스레드에서 불린다. 시험에서도 UI 스레드가 아닌 곳에서 부른다. */
    static void onBridgeThread(final Runnable r) {
        final Throwable[] err = {null};
        Thread t = new Thread(new Runnable() {
            @Override public void run() { try { r.run(); } catch (Throwable e) { err[0] = e; } }
        }, "JavaBridge");
        t.start();
        try { t.join(10000); } catch (InterruptedException e) { throw new AssertionError(e); }
        if (err[0] != null) throw new AssertionError("브리지 호출이 예외를 던졌어요", err[0]);
    }

    static byte[] readAll(InputStream in) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        in.close();
        return out.toByteArray();
    }

    byte[] asset(String path) throws Exception { return readAll(a.getAssets().open(path)); }

    WebResourceResponse intercept(String url) { return client().shouldInterceptRequest(a.web, new Fakes.Request(url)); }

    static void assert404(WebResourceResponse r) throws Exception {
        assertNotNull(r);
        assertEquals(404, r.getStatusCode());
        assertEquals("Not Found", r.getReasonPhrase());
        assertEquals(0, readAll(r.getData()).length);
    }

    boolean key(int action, int code, int repeat) {
        long t = SystemClock.uptimeMillis();
        return a.dispatchKeyEvent(new KeyEvent(t, t, action, code, repeat));
    }

    /**
     * 시스템 권한 창이 닫혔을 때 프레임워크가 하는 일을 그대로 시킨다: Activity.dispatchActivityResult가
     * "권한 요청 중" 표시를 지우고 onRequestPermissionsResult를 부른다. permissions가 null이면 취소(빈 배열).
     */
    void permResult(String[] permissions, int... results) {
        Intent data = permissions == null ? null : new Intent()
                .putExtra("android.content.pm.extra.REQUEST_PERMISSIONS_NAMES", permissions)
                .putExtra("android.content.pm.extra.REQUEST_PERMISSIONS_RESULTS", results);
        ReflectionHelpers.callInstanceMethod(Activity.class, a, "dispatchActivityResult",
                ClassParameter.from(String.class, "@android:requestPermissions:"), ClassParameter.from(int.class, MainActivity.REQ_PERM),
                ClassParameter.from(int.class, Activity.RESULT_OK), ClassParameter.from(Intent.class, data), ClassParameter.from(String.class, "test"));
    }

    // ------------------------------------------------------------------ 시작

    @Test
    public void startsAndWiresTheWebView() {
        assertNotNull(a.web);
        ShadowWebView w = sweb();
        assertEquals("https://appassets.androidplatform.net/index.html", w.getLastLoadedUrl());
        assertTrue(w.getJavascriptInterface("Film36Android") instanceof MainActivity.Bridge);
        assertSame(a.bridge, w.getJavascriptInterface("Film36Android"));
        assertTrue(w.getWebViewClient() instanceof MainActivity.Renderer);
        assertTrue(w.getWebChromeClient() instanceof MainActivity.Chrome);
        assertSame("WebView가 화면에 붙어 있어야 해요", a.web, ((android.view.ViewGroup) a.findViewById(android.R.id.content)).getChildAt(0));
        WebSettings s = a.web.getSettings();
        assertTrue(s.getJavaScriptEnabled());
        assertTrue(s.getDomStorageEnabled());
        assertFalse(s.getAllowFileAccess());
        assertFalse(s.getAllowContentAccess());
        assertFalse(s.supportMultipleWindows());
        assertFalse("카메라 미리보기는 터치 없이 재생되어야 해요", s.getMediaPlaybackRequiresUserGesture());
        // 페이지가 setBars를 부르기 전까지는 v1.1의 어두운 색
        assertEquals(0xFF141413, a.getWindow().getStatusBarColor());
        assertEquals(0xFF141413, a.getWindow().getNavigationBarColor());
        assertEquals(0xFF141413, w.getBackgroundColor());
        assertFalse(keepScreenOn());
        assertFalse(a.shutterKeys);
        assertFalse(a.isFinishing());
    }

    /** 만든 APK의 이진 매니페스트를 진짜 PackageParser가 읽은 결과 */
    @Test
    public void manifestAsParsedByTheFramework() throws Exception {
        PackageInfo pi = a.getPackageManager().getPackageInfo(a.getPackageName(),
                PackageManager.GET_PERMISSIONS | PackageManager.GET_CONFIGURATIONS | PackageManager.GET_ACTIVITIES);
        assertEquals("kr.film36.darkroom", pi.packageName);
        assertEquals(4, pi.versionCode);
        assertEquals("1.2.1", pi.versionName);
        List<String> perms = Arrays.asList(pi.requestedPermissions);
        assertEquals(Arrays.asList("android.permission.CAMERA", "android.permission.RECORD_AUDIO", "android.permission.MODIFY_AUDIO_SETTINGS"), perms);
        List<String> features = new ArrayList<String>();
        for (FeatureInfo f : pi.reqFeatures) {
            if (f.name == null) continue;
            features.add(f.name);
            assertEquals(f.name + " 은 필수가 아니어야 해요", 0, f.flags & FeatureInfo.FLAG_REQUIRED);
        }
        assertTrue(features.containsAll(Arrays.asList("android.hardware.camera.any", "android.hardware.camera",
                "android.hardware.camera.autofocus", "android.hardware.microphone")));
        assertEquals(29, pi.applicationInfo.minSdkVersion);
        assertEquals(34, pi.applicationInfo.targetSdkVersion);
        assertEquals("36컷 현상소", a.getPackageManager().getApplicationLabel(pi.applicationInfo).toString());
        assertEquals("kr.film36.darkroom:mipmap/ic_launcher", a.getResources().getResourceName(pi.applicationInfo.icon));
        assertNotNull(a.getDrawable(pi.applicationInfo.icon));
        assertEquals(1, pi.activities.length);
        ActivityInfo ai = pi.activities[0];
        assertEquals("kr.film36.darkroom.MainActivity", ai.name);
        assertTrue(ai.exported);
        // 화면을 돌려도 액티비티가 다시 만들어지지 않아야 페이지(와 녹화)가 살아남는다
        assertTrue((ai.configChanges & ActivityInfo.CONFIG_ORIENTATION) != 0 && (ai.configChanges & ActivityInfo.CONFIG_SCREEN_SIZE) != 0);
        // 블루투스 셔터 리모컨이나 키보드가 붙고 떨어질 때도 마찬가지(방향키가 있는 기기는 navigation까지 바뀐다)
        int keys = ActivityInfo.CONFIG_KEYBOARD | ActivityInfo.CONFIG_KEYBOARD_HIDDEN | ActivityInfo.CONFIG_NAVIGATION;
        assertEquals(keys, ai.configChanges & keys);
        // v1.1이 스스로 처리하던 것은 그대로
        int v11 = ActivityInfo.CONFIG_SCREEN_LAYOUT | ActivityInfo.CONFIG_UI_MODE | ActivityInfo.CONFIG_SMALLEST_SCREEN_SIZE;
        assertEquals(v11, ai.configChanges & v11);
        assertEquals(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE, ai.softInputMode);
        assertTrue("getUserMedia의 미리보기와 WebGL에는 하드웨어 가속이 필요해요", (ai.flags & ActivityInfo.FLAG_HARDWARE_ACCELERATED) != 0);
        Intent launch = a.getPackageManager().getLaunchIntentForPackage("kr.film36.darkroom");
        assertNotNull("런처에 뜨는 액티비티가 있어야 해요", launch);
        assertEquals("kr.film36.darkroom.MainActivity", launch.getComponent().getClassName());
    }

    // ------------------------------------------------------------------ 자산 내주기

    @Test
    public void servesIndexForOurOrigin() throws Exception {
        byte[] index = asset("www/index.html");
        assertTrue(index.length > 100);
        for (String url : new String[] {ORIGIN + "index.html", ORIGIN, "https://appassets.androidplatform.net", ORIGIN + "index.html?v=2#top"}) {
            WebResourceResponse r = intercept(url);
            assertNotNull(url, r);
            assertEquals(url, OK, r.getStatusCode());
            assertEquals("text/html", r.getMimeType());
            assertEquals("utf-8", r.getEncoding());
            assertEquals("no-cache", r.getResponseHeaders().get("Cache-Control"));
            assertArrayEquals(url, index, readAll(r.getData()));
        }
    }

    @Test
    public void servesOtherAssetsWithTheirTypes() throws Exception {
        WebResourceResponse txt = intercept(ORIGIN + "luts/ATTRIBUTION.txt");
        assertEquals(OK, txt.getStatusCode());
        assertEquals("text/plain", txt.getMimeType());
        assertEquals("utf-8", txt.getEncoding());
        assertArrayEquals(asset("www/luts/ATTRIBUTION.txt"), readAll(txt.getData()));
        assertEquals("image/png", MainActivity.mimeOf("/luts/A.PNG"));
        assertEquals("text/javascript", MainActivity.mimeOf("/a.js"));
        assertEquals("text/css", MainActivity.mimeOf("/a.css"));
        assertEquals("application/json", MainActivity.mimeOf("/a.json"));
        assertEquals("application/octet-stream", MainActivity.mimeOf("/a.cube"));
        // 웹 앱에 더해질 수 있는 흔한 종류
        String[][] more = {{"/a.svg", "image/svg+xml"}, {"/a.JPG", "image/jpeg"}, {"/a.jpeg", "image/jpeg"}, {"/a.webp", "image/webp"},
            {"/a.gif", "image/gif"}, {"/a.ico", "image/x-icon"}, {"/a.mjs", "text/javascript"}, {"/a.webmanifest", "application/manifest+json"},
            {"/a.wasm", "application/wasm"}, {"/a.woff2", "font/woff2"}, {"/a.woff", "font/woff"}, {"/a.ttf", "font/ttf"}, {"/a.otf", "font/otf"},
            {"/a.mp3", "audio/mpeg"}, {"/a.wav", "audio/wav"}, {"/a.ogg", "audio/ogg"}};
        for (String[] m : more) assertEquals(m[0], m[1], MainActivity.mimeOf(m[0]));
    }

    void collectAssets(String dir, List<String> out) throws Exception {
        String[] names = a.getAssets().list(dir);
        if (names == null || names.length == 0) { out.add(dir); return; }          // 파일(빈 폴더는 APK에 들어가지 않는다)
        for (String n : names) collectAssets(dir + "/" + n, out);
    }

    /** APK에 실린 웹 앱 파일을 하나도 빠짐없이 요청해 본다: 모두 같은 내용으로, 브라우저가 알아보는 종류로 나와야 한다. */
    @Test
    public void everyShippedAssetIsServedWithAKnownType() throws Exception {
        List<String> files = new ArrayList<String>();
        collectAssets("www", files);
        assertTrue(files.toString(), files.contains("www/index.html"));
        for (String f : files) {
            Uri.Builder b = Uri.parse(ORIGIN).buildUpon();
            for (String seg : f.substring("www/".length()).split("/")) b.appendPath(seg);   // 빈칸이나 한글 이름은 %로 바뀐다
            WebResourceResponse r = client().shouldInterceptRequest(a.web, new Fakes.Request(b.build().toString(), false));
            assertEquals(f, OK, r.getStatusCode());
            assertArrayEquals(f, asset(f), readAll(r.getData()));
            String lower = f.toLowerCase(java.util.Locale.ROOT);
            boolean dataFile = lower.endsWith(".cube") || lower.endsWith(".bin");           // fetch로 읽는 자료 파일은 종류가 없어도 된다
            assertTrue("WebView가 종류를 모르는 파일이에요(MainActivity.mimeOf에 더해야 해요): " + f,
                    dataFile || !"application/octet-stream".equals(r.getMimeType()));
        }
    }

    @Test
    public void refusesOtherHostsSchemesTraversalAndMissingFiles() throws Exception {
        assert404(intercept("https://example.com/index.html"));
        assert404(intercept("https://appassets.androidplatform.net.evil.example/index.html"));
        assert404(intercept("http://appassets.androidplatform.net/index.html"));
        assert404(intercept("file:///android_asset/www/index.html"));
        assert404(intercept(ORIGIN + "../AndroidManifest.xml"));
        assert404(intercept(ORIGIN + "luts/../../AndroidManifest.xml"));
        assert404(intercept(ORIGIN + "luts/..%2F..%2FAndroidManifest.xml"));
        assert404(intercept(ORIGIN + "%2e%2e/classes.dex"));
        assert404(intercept(ORIGIN + "no-such-file.png"));
        assert404(intercept(ORIGIN + "luts/"));
    }

    // ------------------------------------------------------------------ 링크, 안내문, 파일 고르기 (v1.1 기능)

    @Test
    public void linksAndAttributionDialog() throws Exception {
        assertFalse(client().shouldOverrideUrlLoading(a.web, new Fakes.Request(ORIGIN + "index.html")));
        assertFalse(client().shouldOverrideUrlLoading(a.web, new Fakes.Request(ORIGIN)));

        assertTrue(client().shouldOverrideUrlLoading(a.web, new Fakes.Request(ORIGIN + "luts/ATTRIBUTION.txt")));
        idle();
        AlertDialog d = ShadowAlertDialog.getLatestAlertDialog();
        assertNotNull("안내문 창이 떠야 해요", d);
        assertTrue(d.isShowing());
        assertEquals("ATTRIBUTION.txt", shadowOf(d).getTitle().toString());
        assertEquals(new String(asset("www/luts/ATTRIBUTION.txt"), StandardCharsets.UTF_8), shadowOf(d).getMessage().toString());
        assertEquals("닫기", d.getButton(AlertDialog.BUTTON_POSITIVE).getText().toString());
        assertNull(shadowOf(a).getNextStartedActivity());

        assertTrue(client().shouldOverrideUrlLoading(a.web, new Fakes.Request("https://example.com/page")));
        Intent view = shadowOf(a).getNextStartedActivity();
        assertNotNull(view);
        assertEquals(Intent.ACTION_VIEW, view.getAction());
        assertEquals("https://example.com/page", view.getDataString());

        assertTrue(client().shouldOverrideUrlLoading(a.web, new Fakes.Request("mailto:someone@example.com")));
        assertEquals("mailto:someone@example.com", shadowOf(a).getNextStartedActivity().getDataString());

        // 그 밖의 스킴은 삼키기만 하고 아무 데도 보내지 않는다
        for (String url : new String[] {"intent://x#Intent;end", "file:///sdcard/x", "javascript:alert(1)", "content://media/x"}) {
            assertTrue(url, client().shouldOverrideUrlLoading(a.web, new Fakes.Request(url)));
            assertNull(url, shadowOf(a).getNextStartedActivity());
        }
        // 우리 출처의 txt가 아닌 다른 경로는 페이지를 떠나지 않고 창도 띄우지 않는다
        ShadowAlertDialog.reset();
        assertTrue(client().shouldOverrideUrlLoading(a.web, new Fakes.Request(ORIGIN + "luts/sample.png")));
        assertNull(ShadowAlertDialog.getLatestAlertDialog());
    }

    /**
     * FileChooserParams.parseResult는 프레임워크가 WebView 엔진(크로미움)에 넘기는 정적 메서드라 여기서는 실행할 수 없다.
     * 엔진이 하는 일(성공이고 data가 있으면 그 URI 하나)을 흉내 낸다.
     */
    @Implements(android.webkit.WebChromeClient.FileChooserParams.class)
    public static class EngineParseResult {
        @Implementation
        public static Uri[] parseResult(int resultCode, Intent data) {
            if (resultCode != Activity.RESULT_OK || data == null || data.getData() == null) return null;
            return new Uri[] {data.getData()};
        }
    }

    @Test
    @Config(shadows = EngineParseResult.class)
    public void fileChooser() {
        final List<Uri[]> got = new ArrayList<Uri[]>();
        ValueCallback<Uri[]> cb = new ValueCallback<Uri[]>() {
            @Override public void onReceiveValue(Uri[] v) { got.add(v); }
        };
        assertTrue(chrome().onShowFileChooser(a.web, cb, new Fakes.Chooser("image/*")));
        ShadowActivity.IntentForResult started = shadowOf(a).getNextStartedActivityForResult();
        assertEquals(Intent.ACTION_GET_CONTENT, started.intent.getAction());
        assertEquals("image/*", started.intent.getType());
        assertTrue(started.intent.hasCategory(Intent.CATEGORY_OPENABLE));
        assertEquals(MainActivity.REQ_FILE, started.requestCode);

        // 앞선 요청이 끝나기 전에 또 열면 앞선 것은 null로 끝낸다
        final List<Uri[]> got2 = new ArrayList<Uri[]>();
        assertTrue(chrome().onShowFileChooser(a.web, new ValueCallback<Uri[]>() {
            @Override public void onReceiveValue(Uri[] v) { got2.add(v); }
        }, new Fakes.Chooser(".cube", "image/png")));
        assertEquals(1, got.size());
        assertNull(got.get(0));
        assertEquals("*/*", shadowOf(a).getNextStartedActivityForResult().intent.getType());

        Uri picked = Uri.parse("content://com.android.providers.media.documents/document/image%3A12");
        shadowOf(a).receiveResult(new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"),
                Activity.RESULT_OK, new Intent().setData(picked));
        assertEquals(1, got2.size());
        assertArrayEquals(new Uri[] {picked}, got2.get(0));
        assertNull(a.pendingFiles);

        // 고르지 않고 돌아오면 null. 그리고 우리 번호가 아닌 결과는 건드리지 않는다.
        final List<Uri[]> got3 = new ArrayList<Uri[]>();
        chrome().onShowFileChooser(a.web, new ValueCallback<Uri[]>() {
            @Override public void onReceiveValue(Uri[] v) { got3.add(v); }
        }, new Fakes.Chooser());
        ShadowActivity.IntentForResult third = shadowOf(a).getNextStartedActivityForResult();
        assertEquals("*/*", third.intent.getType());
        shadowOf(a).receiveResult(third.intent, Activity.RESULT_CANCELED, null);
        assertEquals(1, got3.size());
        assertNull(got3.get(0));
    }

    /**
     * WebView 엔진(크로미움의 WebViewContentsClientAdapter)이 onShowFileChooser를 부르는 방식: 앱이 false를 돌려주면
     * 엔진이 같은 통로에 직접 null로 답하고, 한 통로에 답이 두 번 오면 IllegalStateException을 던진다(UI 스레드라 앱이 죽는다).
     */
    static final class EngineChooserCall implements ValueCallback<Uri[]> {
        final List<Uri[]> got = new ArrayList<Uri[]>();
        @Override public void onReceiveValue(Uri[] v) {
            if (!got.isEmpty()) throw new IllegalStateException("showFileChooser result was already called");
            got.add(v);
        }
    }

    boolean engineShowFileChooser(EngineChooserCall call, String... accept) {
        boolean handled = chrome().onShowFileChooser(a.web, call, new Fakes.Chooser(accept));
        if (!handled) call.onReceiveValue(null);
        return handled;
    }

    @Test
    @Config(shadows = EngineParseResult.class)
    public void nothingOnTheDeviceCanOpenLinksOrPickFiles() {
        app().checkActivities(true);                                  // 받아 줄 앱이 하나도 없는 기기
        assertTrue("예외 없이 삼킨다", client().shouldOverrideUrlLoading(a.web, new Fakes.Request("https://example.com/page")));
        EngineChooserCall call = new EngineChooserCall();
        assertTrue("우리가 이미 답했으므로 true. false면 엔진이 한 번 더 답하려다 앱이 죽는다", engineShowFileChooser(call, "image/*"));
        List<Uri[]> got = call.got;
        assertEquals(1, got.size());
        assertNull(got.get(0));
        assertNull(a.pendingFiles);
        // 그 뒤에도 다시 고를 수 있어야 한다(받아 줄 앱이 생긴 뒤)
        app().checkActivities(false);
        EngineChooserCall again = new EngineChooserCall();
        assertTrue(engineShowFileChooser(again, "image/*"));
        assertTrue(again.got.isEmpty());
        assertSame(again, a.pendingFiles);
        a.onActivityResult(MainActivity.REQ_FILE, Activity.RESULT_CANCELED, null);
        assertEquals(1, again.got.size());
        // 우리 번호가 아닌 결과, 기다리는 요청이 없을 때 온 결과: 아무 일도 없어야 한다
        a.onActivityResult(999, Activity.RESULT_OK, null);
        a.onActivityResult(MainActivity.REQ_FILE, Activity.RESULT_OK, null);
        assertFalse(a.isFinishing());
    }

    // ------------------------------------------------------------------ 카메라, 마이크 권한

    @Test
    public void permissionAlreadyGrantedIsAnsweredAtOnce() {
        app().grantPermissions(Manifest.permission.CAMERA);
        Fakes.Perm req = new Fakes.Perm(ORIGIN, VIDEO);
        chrome().onPermissionRequest(req);
        assertEquals(1, req.grants.size());
        assertArrayEquals(new String[] {VIDEO}, req.grants.get(0));
        assertEquals(0, req.denies);
        assertNull("시스템 권한 창을 띄우면 안 돼요", shadowOf(a).getLastRequestedPermission());
        assertNull(a.pendingPerm);
    }

    @Test
    public void permissionMissingAsksTheSystemThenGrants() {
        Fakes.Perm req = new Fakes.Perm(ORIGIN, VIDEO);
        chrome().onPermissionRequest(req);
        assertTrue("답은 시스템 창이 닫힌 뒤에", req.untouched());
        ShadowActivity.PermissionsRequest asked = shadowOf(a).getLastRequestedPermission();
        assertNotNull(asked);
        assertEquals(MainActivity.REQ_PERM, asked.requestCode);
        assertArrayEquals(new String[] {Manifest.permission.CAMERA}, asked.requestedPermissions);
        assertSame(req, a.pendingPerm);

        app().grantPermissions(Manifest.permission.CAMERA);          // 사용자가 허용을 누름
        permResult(asked.requestedPermissions, PackageManager.PERMISSION_GRANTED);
        assertEquals(1, req.grants.size());
        assertArrayEquals(new String[] {VIDEO}, req.grants.get(0));
        assertEquals(0, req.denies);
        assertNull(a.pendingPerm);
    }

    @Test
    public void permissionPartlyAllowedGrantsOnlyThatResource() {
        Fakes.Perm req = new Fakes.Perm(ORIGIN, VIDEO, AUDIO);
        chrome().onPermissionRequest(req);
        ShadowActivity.PermissionsRequest asked = shadowOf(a).getLastRequestedPermission();
        assertArrayEquals(new String[] {Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO}, asked.requestedPermissions);

        app().grantPermissions(Manifest.permission.CAMERA);          // 카메라만 허용, 마이크는 거절
        permResult(asked.requestedPermissions, PackageManager.PERMISSION_GRANTED, PackageManager.PERMISSION_DENIED);
        assertEquals(1, req.grants.size());
        assertArrayEquals("마이크는 빼고 카메라만", new String[] {VIDEO}, req.grants.get(0));
        assertEquals(0, req.denies);
    }

    @Test
    public void permissionOnlyTheMissingOneIsAsked() {
        app().grantPermissions(Manifest.permission.CAMERA);
        Fakes.Perm req = new Fakes.Perm(ORIGIN, VIDEO, AUDIO);
        chrome().onPermissionRequest(req);
        assertTrue(req.untouched());
        assertArrayEquals(new String[] {Manifest.permission.RECORD_AUDIO}, shadowOf(a).getLastRequestedPermission().requestedPermissions);
        app().grantPermissions(Manifest.permission.RECORD_AUDIO);
        permResult(new String[] {Manifest.permission.RECORD_AUDIO}, PackageManager.PERMISSION_GRANTED);
        assertArrayEquals(new String[] {VIDEO, AUDIO}, req.grants.get(0));
    }

    @Test
    public void permissionDeniedByTheUser() {
        Fakes.Perm req = new Fakes.Perm(ORIGIN, VIDEO, AUDIO);
        chrome().onPermissionRequest(req);
        permResult(new String[] {Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO}, PackageManager.PERMISSION_DENIED, PackageManager.PERMISSION_DENIED);
        assertTrue(req.grants.isEmpty());
        assertEquals(1, req.denies);
        assertNull(a.pendingPerm);
    }

    @Test
    public void permissionDialogCancelledCountsAsDenied() {
        Fakes.Perm req = new Fakes.Perm(ORIGIN, VIDEO);
        chrome().onPermissionRequest(req);
        permResult(null);                                            // 프레임워크가 취소를 알리는 방식: 빈 배열
        assertTrue(req.grants.isEmpty());
        assertEquals(1, req.denies);
    }

    @Test
    public void permissionForeignOriginIsDenied() {
        app().grantPermissions(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO);
        for (String origin : new String[] {"https://example.com/", "http://appassets.androidplatform.net/",
                "https://appassets.androidplatform.net.evil.example/", "file:///", "about:blank"}) {
            Fakes.Perm req = new Fakes.Perm(origin, VIDEO, AUDIO);
            chrome().onPermissionRequest(req);
            assertTrue(origin, req.grants.isEmpty());
            assertEquals(origin, 1, req.denies);
        }
        assertNull(shadowOf(a).getLastRequestedPermission());
    }

    @Test
    public void permissionNeverGrantsOtherResources() {
        app().grantPermissions(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO);
        Fakes.Perm other = new Fakes.Perm(ORIGIN, PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID, PermissionRequest.RESOURCE_MIDI_SYSEX);
        chrome().onPermissionRequest(other);
        assertTrue(other.grants.isEmpty());
        assertEquals(1, other.denies);

        Fakes.Perm mixed = new Fakes.Perm(ORIGIN, PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID, VIDEO, PermissionRequest.RESOURCE_MIDI_SYSEX);
        chrome().onPermissionRequest(mixed);
        assertArrayEquals(new String[] {VIDEO}, mixed.grants.get(0));
        assertEquals(0, mixed.denies);
        assertNull(shadowOf(a).getLastRequestedPermission());
    }

    @Test
    public void permissionSecondRequestWhileOneIsPending() {
        Fakes.Perm first = new Fakes.Perm(ORIGIN, VIDEO);
        Fakes.Perm second = new Fakes.Perm(ORIGIN, VIDEO, AUDIO);
        chrome().onPermissionRequest(first);
        chrome().onPermissionRequest(second);
        assertEquals("앞선 요청은 거절로 끝낸다", 1, first.denies);
        assertTrue(first.grants.isEmpty());
        assertTrue(second.untouched());
        assertSame(second, a.pendingPerm);
        assertArrayEquals(new String[] {Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO}, shadowOf(a).getLastRequestedPermission().requestedPermissions);

        app().grantPermissions(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO);
        permResult(new String[] {Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO}, PackageManager.PERMISSION_GRANTED, PackageManager.PERMISSION_GRANTED);
        assertArrayEquals(new String[] {VIDEO, AUDIO}, second.grants.get(0));
        assertEquals(1, first.denies);
        assertTrue(first.grants.isEmpty());

        permResult(new String[] {Manifest.permission.CAMERA}, PackageManager.PERMISSION_GRANTED);   // 늦게 온 결과는 아무 일도 하지 않는다
        assertEquals(1, second.grants.size());
        assertEquals(0, second.denies);
    }

    @Test
    public void permissionRequestCanceledByThePage() {
        Fakes.Perm req = new Fakes.Perm(ORIGIN, VIDEO);
        chrome().onPermissionRequest(req);
        chrome().onPermissionRequestCanceled(req);
        assertNull(a.pendingPerm);
        app().grantPermissions(Manifest.permission.CAMERA);
        permResult(new String[] {Manifest.permission.CAMERA}, PackageManager.PERMISSION_GRANTED);
        assertTrue("거둬 간 요청에는 답하지 않는다", req.untouched());

        // 다른 요청을 거둔다고 기다리는 요청이 지워지면 안 된다
        app().denyPermissions(Manifest.permission.CAMERA);
        Fakes.Perm waiting = new Fakes.Perm(ORIGIN, VIDEO);
        chrome().onPermissionRequest(waiting);
        chrome().onPermissionRequestCanceled(new Fakes.Perm(ORIGIN, VIDEO));
        assertSame(waiting, a.pendingPerm);
    }

    @Test
    public void permissionRequestFromAnotherThreadIsHandledOnTheUiThread() {
        app().grantPermissions(Manifest.permission.CAMERA);
        final Fakes.Perm req = new Fakes.Perm(ORIGIN, VIDEO);
        onBridgeThread(new Runnable() {
            @Override public void run() { chrome().onPermissionRequest(req); }
        });
        assertTrue("다른 스레드에서는 바로 답하지 않는다", req.untouched());
        idle();
        assertArrayEquals(new String[] {VIDEO}, req.grants.get(0));
    }

    @Test
    public void permissionRequestOnAClosingScreenIsDeniedWithoutADialog() {
        MainActivity.Chrome c = chrome();
        a.finish();
        Fakes.Perm closing = new Fakes.Perm(ORIGIN, VIDEO);
        c.onPermissionRequest(closing);
        assertEquals(1, closing.denies);
        assertTrue(closing.grants.isEmpty());
        assertNull(a.pendingPerm);
        controller.pause().stop().destroy();
        Fakes.Perm closed = new Fakes.Perm(ORIGIN, VIDEO, AUDIO);
        c.onPermissionRequest(closed);
        assertEquals(1, closed.denies);
        assertNull("닫힌 화면에서는 시스템 권한 창을 띄우지 않는다", shadowOf(a).getLastRequestedPermission());
    }

    @Test
    public void otherPermissionResultsGoToTheSuperclass() {
        Fakes.Perm req = new Fakes.Perm(ORIGIN, VIDEO);
        chrome().onPermissionRequest(req);
        a.onRequestPermissionsResult(999, new String[] {Manifest.permission.CAMERA}, new int[] {PackageManager.PERMISSION_GRANTED});
        assertTrue(req.untouched());
        assertSame(req, a.pendingPerm);
    }

    /** n번째 getResources 호출에서 예외를 던지는 요청. 래퍼는 무슨 일이 있어도 거절로 끝내야 한다. */
    static final class BrokenPerm extends PermissionRequest {
        final int failAt;
        int calls, denies, grants;
        BrokenPerm(int failAt) { this.failAt = failAt; }
        @Override public Uri getOrigin() { return Uri.parse(ORIGIN); }
        @Override public String[] getResources() {
            if (++calls >= failAt) throw new IllegalStateException("이미 끝난 요청이라고 치자");
            return new String[] {VIDEO};
        }
        @Override public void grant(String[] r) { grants++; }
        @Override public void deny() { denies++; }
    }

    @Test
    public void permissionOddRequestsAreDeniedWithoutCrashing() {
        app().grantPermissions(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO);
        chrome().onPermissionRequest(null);
        Fakes.Perm none = new Fakes.Perm(ORIGIN);                     // 자원이 하나도 없는 요청
        chrome().onPermissionRequest(none);
        assertEquals(1, none.denies);
        Fakes.Perm nul = new Fakes.Perm(ORIGIN, (String[]) null);
        chrome().onPermissionRequest(nul);
        assertEquals(1, nul.denies);
        assertTrue(none.grants.isEmpty() && nul.grants.isEmpty());

        BrokenPerm first = new BrokenPerm(1);                         // 권한을 살피다가 예외
        chrome().onPermissionRequest(first);
        BrokenPerm second = new BrokenPerm(2);                        // 답하려다가 예외
        chrome().onPermissionRequest(second);
        assertEquals(1, first.denies);
        assertEquals(1, second.denies);
        assertEquals(0, first.grants + second.grants);
        assertNull(a.pendingPerm);
        assertNull(shadowOf(a).getLastRequestedPermission());

        // 기다리는 요청이 없는데 온 결과, 빈 배열로 온 결과
        a.onRequestPermissionsResult(MainActivity.REQ_PERM, new String[0], new int[0]);
        app().denyPermissions(Manifest.permission.CAMERA);
        Fakes.Perm req = new Fakes.Perm(ORIGIN, VIDEO);
        chrome().onPermissionRequest(req);
        a.onRequestPermissionsResult(MainActivity.REQ_PERM, new String[0], new int[0]);
        assertEquals(1, req.denies);
        assertTrue(req.grants.isEmpty());
        assertNull(a.pendingPerm);
    }

    // ------------------------------------------------------------------ 브리지: 파일 저장

    @Test
    public void bridgeSavesJpegToPictures() {
        final String[] out = new String[4];
        final boolean[] ok = new boolean[3];
        onBridgeThread(new Runnable() {
            @Override public void run() {
                MainActivity.Bridge b = bridge();
                out[0] = b.open("36cut_2026:11/29*a?.jpg", "image/jpeg");
                ok[0] = b.write(out[0], b64("hello "));
                ok[1] = b.write(out[0], b64("film"));
                ok[2] = b.write("f999", b64("x"));
                out[1] = b.close(out[0]);
                out[2] = b.close(out[0]);
                out[3] = b.close("nope");
            }
        });
        assertEquals("f1", out[0]);
        assertTrue(ok[0] && ok[1]);
        assertFalse("모르는 번호표", ok[2]);
        assertEquals("saved", out[1]);
        assertEquals("error", out[2]);
        assertEquals("error", out[3]);
        Fakes.Row r = media.only();
        assertEquals(IMAGES, r.collection.toString());
        assertEquals("36cut_2026_11_29_a_.jpg", r.values.getAsString("_display_name"));
        assertEquals("image/jpeg", r.values.getAsString("mime_type"));
        assertEquals("Pictures/36cut", r.values.getAsString("relative_path"));
        assertEquals(Arrays.asList(1, 0), r.pendingHistory);
        assertEquals("hello film", r.text());
        assertTrue(r.out.closed);
        assertFalse(r.deleted);
    }

    @Test
    public void bridgeRoutesByMimeType() {
        MainActivity.Bridge b = bridge();
        String[][] cases = {
            // 이름, 넘긴 MIME, 컬렉션, 폴더, 저장된 MIME
            {"a.mp4", "video/mp4", VIDEOS, "Movies/36cut", "video/mp4"},
            {"b.webm", "video/webm", VIDEOS, "Movies/36cut", "video/webm"},
            {"c.webm", "video/webm;codecs=vp9,opus", VIDEOS, "Movies/36cut", "video/webm"},
            {"d.mp4", "Video/MP4; codecs=\"avc1.640028,mp4a.40.2\"", VIDEOS, "Movies/36cut", "video/mp4"},
            {"e.zip", "application/zip", DOWNLOADS, "Download/36cut", "application/zip"},
            {"f.cube", "text/plain", DOWNLOADS, "Download/36cut", "text/plain"},
            {"g.png", "image/png", DOWNLOADS, "Download/36cut", "image/png"},
            {"h.bin", "", DOWNLOADS, "Download/36cut", "application/octet-stream"},
            {"i.bin", null, DOWNLOADS, "Download/36cut", "application/octet-stream"},
            {"j.jpg", "image/jpeg", IMAGES, "Pictures/36cut", "image/jpeg"},
        };
        for (int i = 0; i < cases.length; i++) {
            String[] c = cases[i];
            String id = b.open(c[0], c[1]);
            assertEquals("f" + (i + 1), id);
            assertTrue(b.write(id, b64("data-" + i)));
            assertEquals("saved", b.close(id));
            Fakes.Row r = media.row(i);
            assertEquals(c[0], c[2], r.collection.toString());
            assertEquals(c[0], c[3], r.values.getAsString("relative_path"));
            assertEquals(c[0], c[4], r.values.getAsString("mime_type"));
            assertEquals(c[0], c[0], r.values.getAsString("_display_name"));
            assertEquals(c[0], Arrays.asList(1, 0), r.pendingHistory);
            assertEquals("data-" + i, r.text());
            assertTrue(r.out.closed);
        }
        assertEquals("f" + (cases.length + 1), b.open(null, "application/zip"));
        assertEquals("36cut", media.row(cases.length).values.getAsString("_display_name"));
    }

    @Test
    public void bridgeCancelDeletesTheUnfinishedEntry() {
        MainActivity.Bridge b = bridge();
        String id = b.open("clip.mp4", "video/mp4");
        assertTrue(b.write(id, b64("partial")));
        assertTrue(b.cancel(id));
        Fakes.Row r = media.only();
        assertTrue(r.deleted);
        assertTrue(r.out.closed);
        assertEquals("거둔 항목은 공개되지 않는다", Arrays.asList(1), r.pendingHistory);
        assertFalse(b.write(id, b64("more")));
        assertEquals("error", b.close(id));
        assertFalse(b.cancel(id));
        assertFalse(b.cancel("f999"));
        assertFalse(b.cancel(null));
    }

    @Test
    public void bridgeFailuresReturnTheDocumentedValues() {
        MainActivity.Bridge b = bridge();
        media.insertReturnsNull = true;
        assertEquals("", b.open("a.jpg", "image/jpeg"));
        media.insertReturnsNull = false;
        media.insertThrows = true;
        assertEquals("", b.open("a.jpg", "image/jpeg"));
        media.insertThrows = false;

        String bad = b.open("a.jpg", "image/jpeg");
        assertFalse("base64가 아닌 글자", b.write(bad, "***not base64***"));
        assertTrue(media.row(0).deleted);
        assertEquals("error", b.close(bad));

        media.nextStreamFailsWrites = true;
        String full = b.open("b.jpg", "image/jpeg");
        assertFalse(b.write(full, b64("x")));
        assertTrue(media.row(1).deleted);
        assertTrue(media.row(1).out.closed);

        media.nextStreamFailsClose = true;
        String c = b.open("c.jpg", "image/jpeg");
        assertTrue(b.write(c, b64("x")));
        assertEquals("error", b.close(c));
        assertTrue(media.row(2).deleted);

        String d = b.open("d.jpg", "image/jpeg");
        media.updateThrows = true;
        assertEquals("error", b.close(d));
        assertTrue(media.row(3).deleted);
        media.updateThrows = false;

        // 줄은 만들어졌는데 파일을 열지 못한 경우: 보이지 않는 임시 줄이 남지 않게 지운다
        media.nextOpenThrows = true;
        assertEquals("", b.open("e.mp4", "video/mp4"));
        assertEquals(5, media.rows.size());
        assertTrue(media.row(4).deleted);
        assertEquals(Arrays.asList(1), media.row(4).pendingHistory);

        // 닫을 때 IOException이 아닌 예외가 나도 브리지 호출이 예외를 던지지 않는다
        media.nextStreamFailsCloseHard = true;
        String f = b.open("f.jpg", "image/jpeg");
        assertTrue(b.cancel(f));
        assertTrue(media.row(5).deleted);
        media.nextStreamFailsCloseHard = true;
        String g = b.open("g.mp4", "video/mp4");
        assertEquals("error", b.close(g));
        assertTrue(media.row(6).deleted);
        // 실패가 이어져도 다음 저장은 된다
        String ok = b.open("h.jpg", "image/jpeg");
        assertTrue(b.write(ok, b64("fine")));
        assertEquals("saved", b.close(ok));
        assertEquals("fine", media.row(7).text());
    }

    // ------------------------------------------------------------------ 브리지: 화면 켜 두기, 방향 고정, 막대 색

    @Test
    public void keepAwakeIsAppliedOnTheUiThread() {
        onBridgeThread(new Runnable() {
            @Override public void run() { bridge().keepAwake(true); }
        });
        assertFalse("UI 스레드로 넘어가기 전에는 바뀌지 않는다", keepScreenOn());
        idle();
        assertTrue(keepScreenOn());
        onBridgeThread(new Runnable() {
            @Override public void run() { bridge().keepAwake(false); }
        });
        idle();
        assertFalse(keepScreenOn());
    }

    @Test
    public void lockOrientation() {
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED, a.getRequestedOrientation());
        onBridgeThread(new Runnable() {
            @Override public void run() { bridge().lockOrientation(true); }
        });
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED, a.getRequestedOrientation());
        idle();
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_LOCKED, a.getRequestedOrientation());
        onBridgeThread(new Runnable() {
            @Override public void run() { bridge().lockOrientation(false); }
        });
        idle();
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED, a.getRequestedOrientation());
    }

    static final int LIGHT_FLAGS = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;

    /** API 30에 생긴 클래스를 만지는 코드는 따로 둔다(API 29로 돌 때 이 클래스가 읽히지 않게). */
    static final class Api30 {
        static int lightAppearance(Window w) {
            int mask = android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            return w.getInsetsController().getSystemBarsAppearance() & mask;
        }
        static final int BOTH = android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
    }

    void assertBars(int color, boolean light) {
        Window w = a.getWindow();
        assertEquals(color, w.getStatusBarColor());
        assertEquals(color, w.getNavigationBarColor());
        assertEquals(color, sweb().getBackgroundColor());
        assertEquals(light ? LIGHT_FLAGS : 0, w.getDecorView().getSystemUiVisibility() & LIGHT_FLAGS);
        if (Build.VERSION.SDK_INT >= 30) {
            // API 30은 창 속성이 바뀔 때(화면 켜 두기 등) WindowInsetsController로 정한 값을 잊고 위의 옛 플래그로 돌아간다(안드로이드 11의 알려진 동작,
            // AndroidX도 그래서 둘 다 맞춘다). 그래서 "컨트롤러가 같은 값을 말하거나, 아무 값도 말하지 않고 옛 플래그가 맞거나" 둘 중 하나면 된다.
            int ap = Api30.lightAppearance(w);
            assertTrue("WindowInsetsController 값이 옛 플래그와 어긋나요: " + ap, ap == (light ? Api30.BOTH : 0) || ap == 0);
        }
    }

    @Test
    public void setBarsChangesColoursAndIconAppearance() {
        onBridgeThread(new Runnable() {
            @Override public void run() { bridge().setBars("#F4EFE6", true); }
        });
        assertBars(0xFF141413, false);                                // 아직 UI 스레드로 넘어가기 전
        idle();
        assertBars(0xFFF4EFE6, true);
        assertEquals(0xFFF4EFE6, ((ColorDrawable) shadowOf(a.getWindow()).getBackgroundDrawable()).getColor());

        bridge().setBars("#141413", false);
        idle();
        assertBars(0xFF141413, false);

        bridge().setBars("#abc", true);
        idle();
        assertBars(0xFFAABBCC, true);
        bridge().setBars(" #80112233 ", false);                      // 알파는 버린다: 막대는 불투명
        idle();
        assertBars(0xFF112233, false);
    }

    @Test
    public void setBarsIgnoresMalformedColours() {
        bridge().setBars("#F4EFE6", true);
        idle();
        for (String bad : new String[] {null, "", "red", "F4EFE6", "#12", "#12345", "#1234567", "#GGGGGG", "#F4EFE6FF00", "rgb(1,2,3)", "#"}) {
            bridge().setBars(bad, false);
            idle();
            assertBars(0xFFF4EFE6, true);
        }
    }

    /** 브리지는 예외를 삼키므로, 막대 코드를 직접 불러서 이 API 수준에서 예외 없이 도는지 따로 본다. */
    @Test
    public void applyBarsRunsWithoutThrowingOnThisApiLevel() {
        a.applyBars(0xFFF4EFE6, true);
        assertBars(0xFFF4EFE6, true);
        a.applyBars(0xFF141413, false);
        assertBars(0xFF141413, false);
    }

    // ------------------------------------------------------------------ 음량 키 셔터

    @Test
    public void volumeKeysAreLeftAloneUntilThePageAsks() {
        a.web.evaluateJavascript("marker", null);
        assertFalse(key(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_VOLUME_UP, 0));
        assertFalse(key(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_VOLUME_UP, 0));
        assertFalse(key(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_VOLUME_DOWN, 0));
        assertEquals("marker", sweb().getLastEvaluatedJavascript());
    }

    @Test
    public void volumeKeysBecomeTheShutter() {
        onBridgeThread(new Runnable() {
            @Override public void run() { bridge().setShutterKeys(true); }
        });
        assertFalse(a.shutterKeys);
        idle();
        assertTrue(a.shutterKeys);

        for (int code : new int[] {KeyEvent.KEYCODE_VOLUME_UP, KeyEvent.KEYCODE_VOLUME_DOWN, KeyEvent.KEYCODE_CAMERA}) {
            a.web.evaluateJavascript("marker", null);
            assertTrue(key(KeyEvent.ACTION_DOWN, code, 0));
            assertEquals("window.film36Key&&window.film36Key('shutter')", sweb().getLastEvaluatedJavascript());
            a.web.evaluateJavascript("marker", null);
            assertTrue("꾹 누르는 동안의 반복도 삼킨다", key(KeyEvent.ACTION_DOWN, code, 1));
            assertTrue(key(KeyEvent.ACTION_DOWN, code, 7));
            assertTrue("뗄 때도 삼킨다", key(KeyEvent.ACTION_UP, code, 0));
            assertEquals("셔터는 처음 눌렀을 때 한 번만", "marker", sweb().getLastEvaluatedJavascript());
        }
        // 다른 키는 건드리지 않는다
        assertFalse(key(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_A, 0));
        assertFalse(key(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_VOLUME_MUTE, 0));
        assertEquals("marker", sweb().getLastEvaluatedJavascript());

        bridge().setShutterKeys(false);
        idle();
        assertFalse(key(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_VOLUME_UP, 0));
        assertFalse(key(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_VOLUME_UP, 0));
        assertEquals("marker", sweb().getLastEvaluatedJavascript());
    }

    // ------------------------------------------------------------------ 뒤로 키

    static final String JS_BACK = "(function(){try{return !!(window.film36Back&&window.film36Back())}catch(e){return false}})()";

    /** 뒤로 키를 누르고 페이지에 보낸 질문의 답 통로를 돌려준다 */
    ValueCallback<String> pressBack() {
        a.web.evaluateJavascript("marker", null);
        a.onBackPressed();
        assertEquals(JS_BACK, sweb().getLastEvaluatedJavascript());
        ValueCallback<String> cb = sweb().getLastEvaluatedJavascriptCallback();
        assertNotNull(cb);
        return cb;
    }

    @Test
    public void backHandledByThePage() {
        sweb().setCanGoBack(true);
        pressBack().onReceiveValue("true");
        idle();
        assertEquals(0, sweb().getGoBackInvocations());
        assertFalse(a.isFinishing());
        assertFalse(a.backAsking);
        // 한도 시간이 지나도 아무 일도 없어야 한다
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(MainActivity.BACK_TIMEOUT_MS + 500));
        assertEquals(0, sweb().getGoBackInvocations());
        assertFalse(a.isFinishing());
    }

    @Test
    public void backNotHandledGoesBackInHistory() {
        sweb().setCanGoBack(true);
        pressBack().onReceiveValue("false");
        assertEquals(1, sweb().getGoBackInvocations());
        assertFalse(a.isFinishing());
    }

    @Test
    public void backNotHandledLeavesTheApp() {
        pressBack().onReceiveValue("false");
        idle();
        assertTrue("돌아갈 곳이 없으면 앱을 떠난다", a.isFinishing());
        assertEquals(0, sweb().getGoBackInvocations());
    }

    @Test
    public void backWithOddAnswersFallsBackToTheOldBehaviour() {
        for (String answer : new String[] {"null", "", null, "\"true\"", "TRUE", "undefined"}) {
            sweb().setCanGoBack(true);
            int before = sweb().getGoBackInvocations();
            pressBack().onReceiveValue(answer);
            assertEquals(String.valueOf(answer), before + 1, sweb().getGoBackInvocations());
        }
    }

    @Test
    public void backWhenThePageNeverAnswers() {
        sweb().setCanGoBack(true);
        ValueCallback<String> cb = pressBack();
        idle();
        assertEquals("답을 기다리는 중", 0, sweb().getGoBackInvocations());
        assertTrue(a.backAsking);

        // 기다리는 동안 또 누른 키는 무시한다(페이지에 다시 묻지 않는다)
        a.web.evaluateJavascript("marker", null);
        a.onBackPressed();
        assertEquals("marker", sweb().getLastEvaluatedJavascript());

        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(MainActivity.BACK_TIMEOUT_MS - 100));
        assertEquals(0, sweb().getGoBackInvocations());
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(200));
        assertEquals("한도 시간이 지나면 예전 동작", 1, sweb().getGoBackInvocations());
        assertFalse(a.backAsking);

        // 뒤늦게 온 답은 버린다(두 번 처리하지 않는다)
        cb.onReceiveValue("false");
        cb.onReceiveValue("true");
        assertEquals(1, sweb().getGoBackInvocations());
        assertFalse(a.isFinishing());

        // 그 뒤의 뒤로 키는 다시 정상으로 묻는다
        pressBack().onReceiveValue("true");
        assertEquals(1, sweb().getGoBackInvocations());
    }

    @Test
    public void backTimeoutLeavesTheAppOnlyOnce() {
        ValueCallback<String> cb = pressBack();
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(MainActivity.BACK_TIMEOUT_MS + 100));
        assertTrue(a.isFinishing());
        cb.onReceiveValue("false");                                   // 떠나는 중에 온 답: 예외 없이 무시
        idle();
        assertTrue(a.isFinishing());
    }

    @Test
    public void backAnswerAfterLeavingTheScreenDoesNothing() {
        sweb().setCanGoBack(true);
        ValueCallback<String> cb = pressBack();
        controller.pause().stop();
        cb.onReceiveValue("false");
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(MainActivity.BACK_TIMEOUT_MS + 100));
        assertEquals(0, sweb().getGoBackInvocations());
        assertFalse(a.isFinishing());
    }

    @Test
    public void backWhenTheWebViewThrows() {
        a.web = new WebView(a) {
            @Override public void evaluateJavascript(String js, ValueCallback<String> cb) { throw new IllegalStateException("죽은 WebView라고 치자"); }
            @Override public boolean canGoBack() { throw new IllegalStateException("죽은 WebView라고 치자"); }
        };
        a.onBackPressed();
        assertFalse(a.backAsking);
        assertTrue("물어볼 수도 돌아갈 수도 없으면 앱을 떠난다", a.isFinishing());
    }

    @Test
    public void backAndKeysWithoutAWebView() {
        a.shutterKeys = true;
        a.web = null;
        assertTrue(key(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_VOLUME_UP, 0));
        a.applyBars(0xFF101010, false);
        a.onBackPressed();
        assertTrue(a.isFinishing());
    }

    // ------------------------------------------------------------------ 생명 주기

    @Test
    public void pauseAndResumeReachTheWebView() {
        assertFalse(sweb().wasOnPauseCalled());
        controller.pause();
        assertTrue("페이지가 visibilitychange를 받아야 카메라를 끈다", sweb().wasOnPauseCalled());
        assertTrue(a.webPaused);
        assertFalse(sweb().wasOnResumeCalled());
        controller.resume();
        assertTrue(sweb().wasOnResumeCalled());
        assertFalse(a.webPaused);
        controller.pause().stop();
        assertTrue(a.webPaused);
        controller.start().resume();
        assertFalse(a.webPaused);
    }

    @Test
    public void ourOwnPermissionDialogDoesNotHideThePage() {
        Fakes.Perm req = new Fakes.Perm(ORIGIN, VIDEO);
        chrome().onPermissionRequest(req);                           // 시스템 권한 창이 뜬다
        controller.pause();                                          // 창이 위에 떠서 액티비티가 멈춘다
        assertFalse("권한 창 때문에 멈춘 것이면 페이지를 숨기지 않는다", sweb().wasOnPauseCalled());
        app().grantPermissions(Manifest.permission.CAMERA);
        permResult(new String[] {Manifest.permission.CAMERA}, PackageManager.PERMISSION_GRANTED);
        controller.resume();
        assertArrayEquals(new String[] {VIDEO}, req.grants.get(0));
        assertFalse(sweb().wasOnPauseCalled());

        // 권한 창이 떠 있는 채로 정말 화면을 떠나면 그때는 숨긴다
        app().denyPermissions(Manifest.permission.CAMERA);
        chrome().onPermissionRequest(new Fakes.Perm(ORIGIN, VIDEO));
        controller.pause();
        assertFalse(sweb().wasOnPauseCalled());
        controller.stop();
        assertTrue(sweb().wasOnPauseCalled());
    }

    @Test
    public void destroyCleansUp() {
        WebView old = a.web;
        Fakes.Perm req = new Fakes.Perm(ORIGIN, VIDEO);
        chrome().onPermissionRequest(req);
        MainActivity.Bridge b = bridge();
        String photo = b.open("a.jpg", "image/jpeg");
        assertTrue(b.write(photo, b64("half a photo")));
        ValueCallback<String> back = pressBack();
        controller.pause().stop().destroy();
        assertTrue(shadowOf(old).wasDestroyCalled());
        assertNull(a.web);
        assertEquals("기다리던 권한 요청은 거절로 끝낸다", 1, req.denies);
        assertTrue("쓰다 만 사진은 지운다", media.only().deleted);
        // 닫힌 뒤에 도착하는 것들: 예외 없이 무시
        back.onReceiveValue("false");
        b.keepAwake(true);
        b.setBars("#ffffff", true);
        assertEquals("닫힌 브리지는 새 파일을 열지 않는다", "", b.open("late.jpg", "image/jpeg"));
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(MainActivity.BACK_TIMEOUT_MS + 100));
    }

    @Test
    public void destroySurvivesStreamsThatFailHard() {
        WebView old = a.web;
        MainActivity.Bridge b = bridge();
        media.nextStreamFailsCloseHard = true;
        String photo = b.open("a.jpg", "image/jpeg");
        assertTrue(b.write(photo, b64("half a photo")));
        media.nextStreamFailsCloseHard = true;
        String clip = b.open("b.mp4", "video/mp4");
        assertTrue(b.write(clip, b64("fragments")));
        String clip2 = b.open("c.mp4", "video/mp4");
        assertTrue(b.write(clip2, b64("more fragments")));
        controller.pause().stop().destroy();                         // 예외가 새어 나오면 여기서 시험이 실패한다
        assertTrue("정리 중에 예외가 나도 WebView는 닫는다", shadowOf(old).wasDestroyCalled());
        assertNull(a.web);
        assertTrue(media.row(0).deleted);
        assertTrue("닫지 못한 동영상은 지운다", media.row(1).deleted);
        assertEquals("앞의 것이 실패해도 나머지는 마무리한다", Arrays.asList(1, 0), media.row(2).pendingHistory);
        assertFalse(media.row(2).deleted);
    }

    @Test
    public void attributionLinkOnAClosingScreenDoesNothing() {
        MainActivity.Renderer c = client();
        a.finish();
        ShadowAlertDialog.reset();
        assertTrue(c.shouldOverrideUrlLoading(a.web, new Fakes.Request(ORIGIN + "luts/ATTRIBUTION.txt")));
        idle();
        assertNull(ShadowAlertDialog.getLatestAlertDialog());
    }

    // ------------------------------------------------------------------ 페이지가 스스로 새로 고칠 때

    @Test
    public void reloadingThePageTurnsOffWhatTheOldDocumentLeftOn() {
        final MainActivity.Bridge b = bridge();
        b.keepAwake(true);
        b.lockOrientation(true);
        b.setShutterKeys(true);
        b.setBars("#F4EFE6", true);
        idle();
        assertTrue(keepScreenOn() && a.shutterKeys && a.orientationLocked);
        String clip = b.open("clip.mp4", "video/mp4");
        assertTrue(b.write(clip, b64("first")));
        Fakes.Perm req = new Fakes.Perm(ORIGIN, VIDEO);
        chrome().onPermissionRequest(req);

        // 문서가 아닌 요청(이미지, fetch)은 아무것도 되돌리지 않는다
        onBridgeThread(new Runnable() {
            @Override public void run() {
                client().shouldInterceptRequest(a.web, new Fakes.Request(ORIGIN + "luts/sample.png", true));
                client().shouldInterceptRequest(a.web, new Fakes.Request(ORIGIN + "index.html", false));
                client().shouldInterceptRequest(a.web, new Fakes.Request("https://example.com/index.html", true));
            }
        });
        idle();
        assertTrue(keepScreenOn() && a.shutterKeys && a.orientationLocked);

        // 문서 요청은 WebView의 백그라운드 스레드에서 온다. 되돌리기는 UI 스레드에서, 새 문서의 호출보다 먼저 일어난다.
        onBridgeThread(new Runnable() {
            @Override public void run() {
                client().shouldInterceptRequest(a.web, new Fakes.Request(ORIGIN + "index.html", true));
                b.setShutterKeys(true);                              // 새 문서가 곧바로 다시 켠 것은 남아야 한다
            }
        });
        assertTrue("UI 스레드로 넘어가기 전", keepScreenOn());
        idle();
        assertFalse(keepScreenOn());
        assertFalse(a.orientationLocked);
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED, a.getRequestedOrientation());
        assertTrue("새 문서가 켠 것은 그대로", a.shutterKeys);
        intercept(ORIGIN);
        idle();
        assertFalse(a.shutterKeys);
        // 막대 색, 저장 중인 파일, 기다리는 권한 요청은 건드리지 않는다
        assertBars(0xFFF4EFE6, true);
        assertTrue(b.write(clip, b64(" second")));
        assertEquals("saved", b.close(clip));
        assertEquals("first second", media.only().text());
        assertSame(req, a.pendingPerm);
        assertTrue(req.untouched());
        assertSame(b, a.bridge);
    }

    @Test
    public void firstPageLoadTouchesNothing() {
        intercept(ORIGIN + "index.html");
        idle();
        assertFalse(keepScreenOn());
        assertFalse(a.shutterKeys);
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED, a.getRequestedOrientation());
        assertBars(0xFF141413, false);
        // 화면이 닫힌 뒤에 도착한 문서 요청: 예외 없이 무시
        MainActivity.Renderer c = client();
        WebView w = a.web;
        controller.pause().stop().destroy();
        c.shouldInterceptRequest(w, new Fakes.Request(ORIGIN + "index.html"));
        idle();
    }

    // ------------------------------------------------------------------ 렌더러가 죽었을 때

    @Test
    public void renderProcessGoneRecreatesTheWebViewAndResetsPageState() {
        WebView old = a.web;
        ShadowWebView oldShadow = sweb();
        MainActivity.Bridge oldBridge = bridge();
        MainActivity.Renderer oldClient = client();
        // 죽기 전에 페이지가 켜 둔 것들
        oldBridge.keepAwake(true);
        oldBridge.lockOrientation(true);
        oldBridge.setShutterKeys(true);
        oldBridge.setBars("#F4EFE6", true);
        idle();
        assertTrue(keepScreenOn() && a.shutterKeys);
        Fakes.Perm req = new Fakes.Perm(ORIGIN, VIDEO);
        chrome().onPermissionRequest(req);
        final List<Uri[]> files = new ArrayList<Uri[]>();
        chrome().onShowFileChooser(old, new ValueCallback<Uri[]>() {
            @Override public void onReceiveValue(Uri[] v) { files.add(v); }
        }, new Fakes.Chooser("image/*"));
        String video = oldBridge.open("clip.mp4", "video/mp4");
        assertTrue(oldBridge.write(video, b64("first fragments")));
        String empty = oldBridge.open("empty.mp4", "video/mp4");
        String photo = oldBridge.open("a.jpg", "image/jpeg");
        assertTrue(oldBridge.write(photo, b64("half")));
        ValueCallback<String> back = pressBack();

        assertTrue(oldClient.onRenderProcessGone(old, new Fakes.Gone()));

        assertTrue(oldShadow.wasDestroyCalled());
        assertNull(old.getParent());
        assertNotNull(a.web);
        assertNotSame(old, a.web);
        assertEquals("https://appassets.androidplatform.net/index.html", sweb().getLastLoadedUrl());
        assertSame(a.web, ((android.view.ViewGroup) a.findViewById(android.R.id.content)).getChildAt(0));
        assertNotSame(oldBridge, bridge());
        assertSame(a.bridge, bridge());
        assertFalse(a.web.getSettings().getMediaPlaybackRequiresUserGesture());
        assertEquals("새 WebView 배경은 지금 막대 색", 0xFFF4EFE6, sweb().getBackgroundColor());
        assertFalse(sweb().wasOnPauseCalled());

        assertFalse("화면 켜 두기 해제", keepScreenOn());
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED, a.getRequestedOrientation());
        assertFalse(a.shutterKeys);
        assertFalse(key(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_VOLUME_UP, 0));
        assertEquals(1, req.denies);
        assertTrue(req.grants.isEmpty());
        assertNull(a.pendingPerm);
        assertEquals(1, files.size());
        assertNull(files.get(0));
        assertNull(a.pendingFiles);

        // 저장하다 만 것: 내용이 있는 동영상은 마무리하고 나머지는 지운다
        assertEquals(Arrays.asList(1, 0), media.row(0).pendingHistory);
        assertFalse(media.row(0).deleted);
        assertEquals("first fragments", media.row(0).text());
        assertTrue(media.row(1).deleted);
        assertTrue(media.row(2).deleted);
        assertFalse(oldBridge.write(video, b64("late")));
        assertEquals("죽은 페이지의 브리지는 새 파일을 열지 않는다", "", oldBridge.open("late.mp4", "video/mp4"));
        assertEquals(3, media.rows.size());

        // 죽은 페이지가 남긴 것들이 뒤늦게 도착해도 새 페이지 상태를 건드리지 않는다
        oldBridge.keepAwake(true);
        oldBridge.setShutterKeys(true);
        oldBridge.lockOrientation(true);
        back.onReceiveValue("false");
        idle();
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(MainActivity.BACK_TIMEOUT_MS + 100));
        assertFalse(keepScreenOn());
        assertFalse(a.shutterKeys);
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED, a.getRequestedOrientation());
        assertFalse(a.isFinishing());
        assertEquals(0, sweb().getGoBackInvocations());

        // 새 페이지는 처음부터 다시 쓸 수 있다
        bridge().keepAwake(true);
        idle();
        assertTrue(keepScreenOn());
        Fakes.Perm again = new Fakes.Perm(ORIGIN, VIDEO);
        chrome().onPermissionRequest(again);
        assertSame(again, a.pendingPerm);
    }

    @Test
    public void renderProcessGoneWhileInTheBackgroundKeepsTheNewPageHidden() {
        controller.pause().stop();
        WebView old = a.web;
        assertTrue(client().onRenderProcessGone(old, new Fakes.Gone()));
        assertNotSame(old, a.web);
        assertTrue("화면 밖에서는 숨긴 채로", sweb().wasOnPauseCalled());
        controller.start().resume();
        assertTrue(sweb().wasOnResumeCalled());
    }

    @Test
    public void renderProcessGoneOfAnotherViewIsIgnored() {
        WebView mine = a.web;
        WebView other = new WebView(a);
        assertTrue(client().onRenderProcessGone(other, new Fakes.Gone()));
        assertSame(mine, a.web);
        assertFalse(sweb().wasDestroyCalled());
    }
}
