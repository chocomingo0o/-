// 36컷 현상소 안드로이드 래퍼 (kr.film36.darkroom). 화면 하나, WebView 하나.
// v1.1 부분은 그 APK의 classes.dex를 읽어 동작이 같도록 다시 적은 것이고(원본 소스 아님), "v1.2:" 표시가 붙은 곳이 새로 더한 부분이다.
// 규칙: 프레임워크 API만 쓴다(AndroidX 없음). dx로 변환하므로 람다와 메서드 참조를 쓰지 않는다.
//       새 기능은 모두 try로 감싸서 실패해도 앱 시작과 v1.1 기능이 죽지 않게 한다.
package kr.film36.darkroom;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.graphics.drawable.ColorDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

public class MainActivity extends Activity {
    static final String HOST = "appassets.androidplatform.net";
    static final String START = "https://" + HOST + "/index.html";
    static final int BG = 0xFF141413;
    static final int REQ_FILE = 36;
    static final int REQ_PERM = 37;                 // v1.2: 카메라, 마이크 런타임 권한 요청 번호
    static final long BACK_TIMEOUT_MS = 1500;       // v1.2: 뒤로 키를 페이지에 물어보고 기다리는 한도
    // v1.2: 페이지와 맺은 약속(SPEC 6.9). 페이지가 처리했으면 true를 돌려준다.
    static final String JS_BACK = "(function(){try{return !!(window.film36Back&&window.film36Back())}catch(e){return false}})()";
    static final String JS_SHUTTER = "window.film36Key&&window.film36Key('shutter')";

    WebView web;
    ValueCallback<Uri[]> pendingFiles;

    // v1.2 상태. 모두 UI 스레드에서만 읽고 쓴다.
    final Handler ui = new Handler(Looper.getMainLooper());
    Bridge bridge;                  // 지금 WebView에 붙은 브리지. 렌더러가 죽어 새로 만들면 바뀐다.
    PermissionRequest pendingPerm;  // 시스템 권한 창의 답을 기다리는 getUserMedia 요청
    boolean inPermCall;             // requestPermissions를 부르는 중인지(프레임워크가 그 안에서 곧바로 빈 결과를 돌려줄 때를 가려냄)
    boolean shutterKeys;            // 음량 키를 셔터로 쓸지
    boolean orientationLocked;      // 페이지가 방향을 고정해 두었는지
    boolean resumed, webPaused;
    boolean backAsking;             // 뒤로 키를 페이지에 물어보는 중
    int backSeq;                    // 늦게 도착한 답과 시간 초과를 구분하는 번호
    int barColor = BG;              // 지금 막대 색. WebView를 새로 만들 때 배경으로 쓴다.

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Window w = getWindow();
        w.setStatusBarColor(BG);
        w.setNavigationBarColor(BG);

        createWebView();
    }

    void createWebView() {
        web = new WebView(this);
        web.setBackgroundColor(barColor);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportMultipleWindows(false);
        s.setMediaPlaybackRequiresUserGesture(false);   // v1.2: 카메라 미리보기 <video>가 터치 없이 재생되어야 한다
        bridge = new Bridge();
        web.addJavascriptInterface(bridge, "Film36Android");
        web.setWebViewClient(new Renderer());
        web.setWebChromeClient(new Chrome());
        setContentView(web);
        webPaused = false;
        web.loadUrl(START);
    }

    // ---- v1.2: 뒤로 키. 먼저 페이지에 묻고(열린 시트 닫기, 타이머 취소, 녹화 정지), 처리하지 않았다고 하면 예전처럼 한다. ----
    @Override
    public void onBackPressed() {
        final WebView w = web;
        if (w == null) { defaultBack(); return; }
        if (backAsking) return;                          // 답을 기다리는 동안 또 누른 키는 무시
        backAsking = true;
        final int seq = ++backSeq;
        // 렌더러가 죽었거나 멈춰서 답이 오지 않으면 여기서 예전 동작으로 넘어간다
        ui.postDelayed(new Runnable() {
            @Override
            public void run() { backAnswer(seq, null); }
        }, BACK_TIMEOUT_MS);
        try {
            w.evaluateJavascript(JS_BACK, new ValueCallback<String>() {
                @Override
                public void onReceiveValue(String v) { backAnswer(seq, v == null ? "" : v); }
            });
        } catch (Throwable t) {
            backAnswer(seq, null);
        }
    }

    /** answer가 "true"면 페이지가 처리한 것. null은 시간 초과나 실패. 같은 번호에는 한 번만 반응한다. */
    void backAnswer(int seq, String answer) {
        if (!backAsking || seq != backSeq) return;
        backAsking = false;
        backSeq++;
        if (!"true".equals(answer)) defaultBack();
    }

    /** v1.1의 뒤로 동작: 돌아갈 페이지가 있으면 돌아가고, 없으면 앱을 떠난다. */
    void defaultBack() {
        // 답을 기다리는 사이에 화면을 떠났으면 아무것도 하지 않는다(멈춘 화면에서 super를 부르면 예외가 난다)
        if (!resumed || isFinishing() || isDestroyed()) return;
        try {
            if (web != null && web.canGoBack()) web.goBack();
            else super.onBackPressed();
        } catch (Throwable t) {
            finish();
        }
    }

    // ---- v1.2: 화면을 떠나면 페이지에 visibilitychange가 가도록 WebView를 멈춘다(페이지가 카메라를 끄고 녹화를 마무리한다). ----
    // pauseTimers는 부르지 않는다: 숨겨진 뒤에도 페이지가 녹화 파일을 끝까지 써야 한다.
    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        try {
            if (web != null && webPaused) web.onResume();
        } catch (Throwable ignored) { }
        webPaused = false;
    }

    @Override
    protected void onPause() {
        resumed = false;
        // 우리가 띄운 권한 창 때문에 멈춘 것이면 페이지를 숨기지 않는다. 화면은 그대로 보이고,
        // 숨기면 페이지가 답을 기다리던 카메라를 껐다가 다시 켜느라 요청이 겹친다. 정말 화면을 떠나면 onStop에서 멈춘다.
        if (pendingPerm == null) pauseWeb();
        super.onPause();
    }

    @Override
    protected void onStop() {
        pauseWeb();
        super.onStop();
    }

    void pauseWeb() {
        if (web == null || webPaused) return;
        try { web.onPause(); } catch (Throwable ignored) { }
        webPaused = true;
    }

    @Override
    protected void onDestroy() {
        ui.removeCallbacksAndMessages(null);             // v1.2
        backAsking = false;
        denyPendingPermission();
        try {
            if (bridge != null) bridge.finishAll();
        } catch (Throwable ignored) { }
        bridge = null;
        if (web != null) {
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    // ---- v1.2: 음량 키(와 카메라 키)를 셔터로. 페이지가 setShutterKeys(true)를 부른 동안만 가로챈다. ----
    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        try {
            if (shutterKeys && e != null && isShutterKey(e.getKeyCode())) {
                // 꾹 누르고 있을 때 반복되는 down은 삼키기만 한다. up도 삼켜야 음량 창이 뜨지 않는다.
                if (e.getAction() == KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0 && web != null) {
                    web.evaluateJavascript(JS_SHUTTER, null);
                }
                return true;
            }
        } catch (Throwable ignored) { }
        return super.dispatchKeyEvent(e);
    }

    static boolean isShutterKey(int code) {
        return code == KeyEvent.KEYCODE_VOLUME_UP || code == KeyEvent.KEYCODE_VOLUME_DOWN || code == KeyEvent.KEYCODE_CAMERA;
    }

    /** assets/www/** 를 가짜 출처 https://appassets.androidplatform.net/ 로 내준다. 나머지는 모두 404. */
    class AssetClient extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
            Uri u = req.getUrl();
            if (!"https".equals(u.getScheme()) || !HOST.equals(u.getHost())) return notFound();
            String path = u.getPath();
            if (path == null || path.equals("/") || path.isEmpty()) path = "/index.html";
            if (path.contains("..")) return notFound();
            // v1.2: 페이지 문서를 새로 읽는 것이면(처음, 페이지가 스스로 새로 고침) 앞 문서가 켜 둔 것을 되돌린다.
            // 이 메서드는 WebView의 백그라운드 스레드에서 불린다. 여기서 줄을 세우면 새 문서의 스크립트가 보내는 요청보다 반드시 앞선다.
            if (path.equals("/index.html") && req.isForMainFrame()) ui.post(pageFlagsReset);
            try {
                InputStream in = getAssets().open("www" + path);
                String mime = mimeOf(path);
                WebResourceResponse res = new WebResourceResponse(mime, mime.startsWith("text/") ? "utf-8" : null, in);
                Map<String, String> headers = new HashMap<String, String>();
                headers.put("Cache-Control", "no-cache");
                res.setResponseHeaders(headers);
                return res;
            } catch (IOException e) {
                return notFound();
            }
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
            Uri u = req.getUrl();
            String scheme = u.getScheme();
            if ("https".equals(scheme) && HOST.equals(u.getHost())) {
                String path = u.getPath();
                if (path == null || path.equals("/") || path.equals("/index.html")) return false;
                showAssetText(path);
                return true;
            }
            if ("http".equals(scheme) || "https".equals(scheme) || "mailto".equals(scheme)) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (RuntimeException e) { }         // 받아 줄 앱이 없거나(ActivityNotFoundException) 그 앱이 거절함
            }
            return true;
        }
    }

    class Renderer extends AssetClient {
        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            if (view == web) {
                ViewGroup parent = (ViewGroup) view.getParent();
                if (parent != null) parent.removeView(view);
                view.destroy();
                web = null;
                if (pendingFiles != null) { pendingFiles.onReceiveValue(null); pendingFiles = null; }
                resetPageState();                        // v1.2
                createWebView();
                if (!resumed) pauseWeb();                // v1.2: 화면 밖에서 되살아난 페이지가 카메라를 켜지 않도록 숨긴 채로 둔다
            }
            return true;
        }
    }

    /** v1.2: 죽은 페이지가 켜 둔 것을 모두 되돌린다. 새 페이지는 처음부터 다시 요청한다. */
    void resetPageState() {
        backAsking = false;
        backSeq++;
        denyPendingPermission();
        try {
            if (bridge != null) bridge.finishAll();
        } catch (Throwable ignored) { }
        bridge = null;
        resetPageFlags();
    }

    /** v1.2: 페이지가 켜 두는 것 셋(화면 켜 두기, 방향 고정, 음량 키 셔터)을 끈다. 파일 저장과 권한 요청은 건드리지 않는다. */
    void resetPageFlags() {
        shutterKeys = false;
        try {
            if (isDestroyed()) return;
            // 켜져 있을 때만 끈다: 앱이 처음 뜰 때는 아무것도 건드리지 않는다
            Window w = getWindow();
            if ((w.getAttributes().flags & WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) != 0) w.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            if (orientationLocked) {
                orientationLocked = false;
                setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
            }
        } catch (Throwable ignored) { }
    }

    final Runnable pageFlagsReset = new Runnable() {
        @Override
        public void run() { resetPageFlags(); }
    };

    void showAssetText(String path) {
        if (path.contains("..") || !path.toLowerCase().endsWith(".txt")) return;
        if (isFinishing() || isDestroyed()) return;      // v1.2: 닫히는 화면에 창을 띄우면 예외가 난다
        try {
            InputStream in = getAssets().open("www" + path);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            in.close();
            new AlertDialog.Builder(this).setTitle(path.substring(path.lastIndexOf('/') + 1))
                    .setMessage(new String(out.toByteArray(), "UTF-8")).setPositiveButton("닫기", null).show();
        } catch (IOException e) {
        } catch (RuntimeException e) { }                 // v1.2: 창을 띄울 수 없는 순간(WindowManager.BadTokenException)
    }

    static WebResourceResponse notFound() {
        WebResourceResponse r = new WebResourceResponse("text/plain", "utf-8", new ByteArrayInputStream(new byte[0]));
        r.setStatusCodeAndReasonPhrase(404, "Not Found");
        return r;
    }

    static String mimeOf(String path) {
        String p = path.toLowerCase();
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".txt")) return "text/plain";
        if (p.endsWith(".js")) return "text/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".json")) return "application/json";
        // v1.2: 웹 앱에 이런 파일이 더해져도 앱 안에서만 안 보이는 일이 없게 흔한 종류를 미리 적어 둔다
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".webp")) return "image/webp";
        if (p.endsWith(".gif")) return "image/gif";
        if (p.endsWith(".ico")) return "image/x-icon";
        if (p.endsWith(".mjs")) return "text/javascript";
        if (p.endsWith(".webmanifest")) return "application/manifest+json";
        if (p.endsWith(".wasm")) return "application/wasm";
        if (p.endsWith(".woff2")) return "font/woff2";
        if (p.endsWith(".woff")) return "font/woff";
        if (p.endsWith(".ttf")) return "font/ttf";
        if (p.endsWith(".otf")) return "font/otf";
        if (p.endsWith(".mp3")) return "audio/mpeg";
        if (p.endsWith(".wav")) return "audio/wav";
        if (p.endsWith(".ogg")) return "audio/ogg";
        return "application/octet-stream";
    }

    // ---- v1.2: getUserMedia 권한. v1.1은 onPermissionRequest를 구현하지 않아서 WebView가 모든 요청을 거절했다. ----

    /** 우리 페이지(https://appassets.androidplatform.net)에서 온 요청인지 */
    static boolean ownOrigin(Uri o) {
        return o != null && "https".equals(o.getScheme()) && HOST.equals(o.getHost());
    }

    /** WebView 자원에 맞는 안드로이드 권한. 카메라와 마이크 말고는(보호 미디어 ID, MIDI) 절대 허용하지 않으므로 null. */
    static String androidPermissionFor(String resource) {
        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) return Manifest.permission.CAMERA;
        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) return Manifest.permission.RECORD_AUDIO;
        return null;
    }

    void handlePermissionRequest(PermissionRequest req) {
        if (req == null) return;
        try {
            if (!ownOrigin(req.getOrigin())) { req.deny(); return; }
            if (isFinishing() || isDestroyed()) { req.deny(); return; }   // 닫히는 화면에서는 권한 창을 띄우지 않는다
            ArrayList<String> missing = new ArrayList<String>();
            String[] resources = req.getResources();
            if (resources != null) {
                for (String r : resources) {
                    String p = androidPermissionFor(r);
                    if (p != null && checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED && !missing.contains(p)) missing.add(p);
                }
            }
            if (missing.isEmpty()) { answerPermission(req); return; }
            denyPendingPermission();                     // 앞선 요청은 더 기다리지 않는다
            pendingPerm = req;
            inPermCall = true;
            try {
                requestPermissions(missing.toArray(new String[0]), REQ_PERM);
            } finally {
                inPermCall = false;
            }
        } catch (Throwable t) {
            if (pendingPerm == req) pendingPerm = null;
            try { req.deny(); } catch (Throwable ignored) { }
        }
    }

    /**
     * 요청한 자원 가운데 지금 권한이 있는 것만 허용한다. 하나도 없으면 거절.
     * 알아 둘 것: WebView는 요청한 자원을 전부 허용받아야 getUserMedia를 성공시킨다. 카메라와 마이크를 한 번에 요청했는데
     * 하나만 허용되면 요청 전체가 거절된다. 그래서 페이지는 카메라와 마이크를 따로 요청한다(SPEC 6.2).
     */
    void answerPermission(PermissionRequest req) {
        try {
            ArrayList<String> ok = new ArrayList<String>();
            String[] resources = req.getResources();
            if (resources != null) {
                for (String r : resources) {
                    String p = androidPermissionFor(r);
                    if (p != null && checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED) ok.add(r);
                }
            }
            if (ok.isEmpty()) req.deny();
            else req.grant(ok.toArray(new String[0]));
        } catch (Throwable t) {
            try { req.deny(); } catch (Throwable ignored) { }
        }
    }

    void denyPendingPermission() {
        PermissionRequest old = pendingPerm;
        pendingPerm = null;
        if (old != null) try { old.deny(); } catch (Throwable ignored) { }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        if (requestCode == REQ_PERM) {
            // 권한 창이 이미 떠 있는데 또 요청하면 프레임워크가 requestPermissions 안에서 곧바로 빈 결과를 돌려준다.
            // 그때는 떠 있는 창의 진짜 결과를 기다린다.
            if (inPermCall) return;
            PermissionRequest req = pendingPerm;
            pendingPerm = null;
            // 결과 배열을 믿지 않고 실제 권한 상태를 다시 본다(취소되면 빈 배열이 온다)
            if (req != null) answerPermission(req);
            return;
        }
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
    }

    class Chrome extends WebChromeClient {
        // v1.2
        @Override
        public void onPermissionRequest(final PermissionRequest req) {
            // 보통 UI 스레드에서 불리지만 grant와 deny는 꼭 UI 스레드여야 해서 한 번 더 맞춘다
            runOnUiThread(new Runnable() {
                @Override
                public void run() { handlePermissionRequest(req); }
            });
        }

        // v1.2: 페이지가 요청을 거둔 경우. 답할 곳이 없어졌으니 잊기만 한다.
        @Override
        public void onPermissionRequestCanceled(final PermissionRequest req) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() { if (pendingPerm == req) pendingPerm = null; }
            });
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (pendingFiles != null) pendingFiles.onReceiveValue(null);
            pendingFiles = callback;

            String[] types = params.getAcceptTypes();
            boolean imagesOnly = true;
            if (types == null || types.length == 0) imagesOnly = false;
            else for (String t : types) if (t == null || !t.trim().startsWith("image/")) imagesOnly = false;
            Intent i = new Intent(Intent.ACTION_GET_CONTENT);
            i.addCategory(Intent.CATEGORY_OPENABLE);
            i.setType(imagesOnly ? "image/*" : "*/*");
            try {
                startActivityForResult(i, REQ_FILE);
            } catch (RuntimeException e) {               // 받아 줄 앱이 없거나(ActivityNotFoundException) 띄울 수 없음
                pendingFiles = null;
                callback.onReceiveValue(null);
            }
            // v1.2: 언제나 true(우리가 답했거나 답할 것이다). v1.1은 위의 실패 때 답을 준 뒤 false를 돌려줬는데,
            // 그러면 WebView가 같은 통로에 한 번 더 답하려다 IllegalStateException으로 앱이 죽는다.
            return true;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE) {
            if (pendingFiles != null) {
                pendingFiles.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
                pendingFiles = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    // ---- v1.2: 막대 색. 종이 테마(밝은 배경)에서는 막대 아이콘이 어두워야 보인다. ----

    /** "#RGB", "#RRGGBB", "#AARRGGBB"만 받는다. 막대는 불투명해야 하므로 알파는 버린다. 틀린 값은 null. */
    static Integer parseColor(String hex) {
        if (hex == null) return null;
        String h = hex.trim();
        if (h.length() < 4 || h.charAt(0) != '#') return null;
        h = h.substring(1);
        int n = h.length();
        if (n != 3 && n != 6 && n != 8) return null;
        long v = 0;
        for (int i = 0; i < n; i++) {
            int d = Character.digit(h.charAt(i), 16);
            if (d < 0) return null;
            v = (v << 4) | d;
        }
        if (n == 3) v = ((v & 0xF00) * 0x1100) | ((v & 0x0F0) * 0x110) | ((v & 0x00F) * 0x11);
        return Integer.valueOf(0xFF000000 | (int) (v & 0xFFFFFF));
    }

    void applyBars(int color, boolean lightBars) {
        barColor = color;
        Window w = getWindow();
        w.setStatusBarColor(color);
        w.setNavigationBarColor(color);
        // 크기가 바뀌는 순간(키보드, 회전) WebView 뒤가 비칠 때도 같은 색이 보이게 한다
        w.setBackgroundDrawable(new ColorDrawable(color));
        if (web != null) web.setBackgroundColor(color);
        // 밝은 막대 = 어두운 아이콘. API 29는 이 플래그뿐이다. 30 이상에서도 AndroidX가 하듯 꼭 함께 맞춰 둔다:
        // 안드로이드 11은 창 속성이 바뀔 때(화면 켜 두기 등) WindowInsetsController로 정한 값을 잊고 이 플래그로 돌아간다.
        View decor = w.getDecorView();
        int flags = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        int vis = decor.getSystemUiVisibility();
        decor.setSystemUiVisibility(lightBars ? (vis | flags) : (vis & ~flags));
        if (Build.VERSION.SDK_INT >= 30) Bars30.apply(w, lightBars);
    }

    /** API 30에 생긴 클래스를 쓰는 코드는 따로 둔다. API 29 기기가 MainActivity를 검증할 때 없는 클래스를 만나지 않게 하려는 것. */
    static class Bars30 {
        static void apply(Window w, boolean lightBars) {
            WindowInsetsController c = w.getInsetsController();
            if (c == null) return;
            int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            c.setSystemBarsAppearance(lightBars ? mask : 0, mask);
        }
    }

    /**
     * window.Film36Android. 메서드는 모두 WebView의 JavaBridge 스레드에서 불린다.
     * 파일 저장(open, write, close, cancel)은 그 스레드에서 바로 하고, 창이나 뷰를 건드리는 것은 UI 스레드로 넘긴다.
     */
    class Bridge {
        final Map<String, Uri> uris = new HashMap<String, Uri>();
        final Map<String, OutputStream> outs = new HashMap<String, OutputStream>();
        final Map<String, Boolean> videos = new HashMap<String, Boolean>();   // v1.2: 내용이 한 번이라도 쓰인 동영상인지
        int seq = 0;
        boolean dead;               // v1.2: 페이지가 사라져 정리가 끝난 브리지. 더는 파일을 열지 않는다.

        /** @return "f1", "f2" 같은 번호표. 실패하면 "" */
        @JavascriptInterface
        public synchronized String open(String filename, String mime) {
            if (dead) return "";
            Uri made = null;        // v1.2: 만들어 놓고 열지 못한 줄은 지운다(안 지우면 보이지 않는 임시 항목이 남는다)
            try {
                String name = filename == null ? "36cut" : filename.replaceAll("[\\\\/:*?\"<>|]", "_");
                if (mime == null || mime.isEmpty()) mime = "application/octet-stream";
                // v1.2: MediaRecorder가 주는 "video/mp4;codecs=avc1" 같은 값에서 종류만 남긴다(MediaStore는 매개변수를 모른다)
                int semi = mime.indexOf(';');
                if (semi >= 0) mime = mime.substring(0, semi);
                mime = mime.trim().toLowerCase(Locale.US);
                if (mime.isEmpty()) mime = "application/octet-stream";
                boolean jpeg = mime.startsWith("image/jpeg");
                boolean video = mime.startsWith("video/");      // v1.2: 동영상은 Movies/36cut
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                v.put(MediaStore.MediaColumns.RELATIVE_PATH, (jpeg ? Environment.DIRECTORY_PICTURES
                        : video ? Environment.DIRECTORY_MOVIES : Environment.DIRECTORY_DOWNLOADS) + "/36cut");
                v.put(MediaStore.MediaColumns.IS_PENDING, 1);
                Uri collection = jpeg ? MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                        : video ? MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                        : MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
                ContentResolver cr = getContentResolver();
                Uri uri = cr.insert(collection, v);
                if (uri == null) return "";
                made = uri;
                OutputStream os = cr.openOutputStream(uri);
                if (os == null) { made = null; cr.delete(uri, null, null); return ""; }
                made = null;
                String id = "f" + (++seq);
                uris.put(id, uri);
                outs.put(id, os);
                if (video) videos.put(id, Boolean.FALSE);
                return id;
            } catch (Exception e) {
                if (made != null) try { getContentResolver().delete(made, null, null); } catch (Exception ignored) { }
                return "";
            }
        }

        /** @return 조각을 풀어서 썼으면 true. 번호표를 모르거나 실패하면 false(실패한 항목은 지운다) */
        @JavascriptInterface
        public synchronized boolean write(String id, String base64) {
            OutputStream os = outs.get(id);
            if (os == null) return false;
            try {
                byte[] data = Base64.decode(base64, Base64.DEFAULT);
                os.write(data);
                if (data.length > 0 && videos.containsKey(id)) videos.put(id, Boolean.TRUE);
                return true;
            } catch (Exception e) {
                abort(id);
                return false;
            }
        }

        /** @return "saved" 또는 "error" */
        @JavascriptInterface
        public synchronized String close(String id) {
            OutputStream os = outs.remove(id);
            Uri uri = uris.remove(id);
            videos.remove(id);
            if (os == null || uri == null) return "error";
            try {
                os.close();
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.IS_PENDING, 0);
                getContentResolver().update(uri, v, null, null);
                return "saved";
            } catch (Exception e) {
                try { getContentResolver().delete(uri, null, null); } catch (Exception ignored) { }
                return "error";
            }
        }

        /** v1.2: 쓰다 만 항목을 닫고 지운다. @return 그런 항목이 있었으면 true */
        @JavascriptInterface
        public synchronized boolean cancel(String id) {
            if (!uris.containsKey(id) && !outs.containsKey(id)) return false;
            abort(id);
            return true;
        }

        /** v1.2: 카메라가 켜져 있는 동안 화면이 꺼지지 않게 */
        @JavascriptInterface
        public void keepAwake(final boolean on) {
            post(new Runnable() {
                @Override
                public void run() {
                    if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            });
        }

        /** v1.2: 녹화하는 동안 화면이 돌지 않게(도중에 돌면 영상의 가로세로가 바뀐다) */
        @JavascriptInterface
        public void lockOrientation(final boolean on) {
            post(new Runnable() {
                @Override
                public void run() {
                    orientationLocked = on;
                    setRequestedOrientation(on ? ActivityInfo.SCREEN_ORIENTATION_LOCKED : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
                }
            });
        }

        /** v1.2: 음량 키를 셔터로 쓸지. 카메라 화면일 때만 켠다. */
        @JavascriptInterface
        public void setShutterKeys(final boolean on) {
            post(new Runnable() {
                @Override
                public void run() { shutterKeys = on; }
            });
        }

        /** v1.2: 상태 막대와 내비게이션 막대의 색, 아이콘 밝기. 색이 틀리면 아무것도 바꾸지 않는다. */
        @JavascriptInterface
        public void setBars(String colorHex, final boolean lightBars) {
            final Integer color = parseColor(colorHex);
            if (color == null) return;
            post(new Runnable() {
                @Override
                public void run() { applyBars(color.intValue(), lightBars); }
            });
        }

        /** UI 스레드로 넘긴다. 그 사이 페이지가 죽어 브리지가 바뀌었거나 화면이 닫혔으면 버린다. 실패해도 조용히 넘어간다. */
        void post(final Runnable r) {
            ui.post(new Runnable() {
                @Override
                public void run() {
                    try {
                        if (bridge == Bridge.this && !isDestroyed()) r.run();
                    } catch (Throwable ignored) { }
                }
            });
        }

        void abort(String id) {
            OutputStream os = outs.remove(id);
            Uri uri = uris.remove(id);
            videos.remove(id);
            if (os != null) try { os.close(); } catch (Exception ignored) { }
            if (uri != null) try { getContentResolver().delete(uri, null, null); } catch (Exception ignored) { }
        }

        /**
         * v1.2: 페이지가 사라질 때(렌더러 죽음, 화면 닫힘) 끝내지 못한 항목을 정리한다.
         * 내용이 쓰인 동영상은 지우지 않고 마무리한다: 조각 단위로 쓰는 형식이라 잘린 파일도 대개 재생된다.
         * 나머지(사진, 묶음 파일)는 잘리면 쓸 수 없으니 지운다.
         */
        synchronized void finishAll() {
            dead = true;
            for (String id : new ArrayList<String>(uris.keySet())) {
                try {
                    if (Boolean.TRUE.equals(videos.get(id))) close(id);
                    else abort(id);
                } catch (Throwable ignored) { }          // 하나가 실패해도 나머지는 정리한다
            }
        }
    }
}
