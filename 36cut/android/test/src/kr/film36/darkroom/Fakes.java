package kr.film36.darkroom;

import static org.robolectric.Shadows.shadowOf;

import android.content.ContentProvider;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.MediaStore;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** 시험이 래퍼에 건네는 가짜 물건들. WebView 엔진과 MediaStore 제공자가 하던 쪽을 흉내 낸다(래퍼나 프레임워크를 대신하지 않는다). */
final class Fakes {
    private Fakes() { }

    /** 크로미움이 shouldInterceptRequest, shouldOverrideUrlLoading에 넘기는 요청 */
    static final class Request implements WebResourceRequest {
        final Uri url;
        final boolean mainFrame;
        Request(String url) { this(url, true); }
        Request(String url, boolean mainFrame) { this.url = Uri.parse(url); this.mainFrame = mainFrame; }
        @Override public Uri getUrl() { return url; }
        @Override public boolean isForMainFrame() { return mainFrame; }
        @Override public boolean isRedirect() { return false; }
        @Override public boolean hasGesture() { return true; }
        @Override public String getMethod() { return "GET"; }
        @Override public Map<String, String> getRequestHeaders() { return Collections.emptyMap(); }
    }

    /** 페이지의 getUserMedia가 만드는 권한 요청. grant와 deny가 몇 번, 무엇으로 불렸는지 적어 둔다. */
    static final class Perm extends PermissionRequest {
        final Uri origin;
        final String[] resources;
        final List<String[]> grants = new ArrayList<String[]>();
        int denies;
        Perm(String origin, String... resources) { this.origin = Uri.parse(origin); this.resources = resources; }
        @Override public Uri getOrigin() { return origin; }
        @Override public String[] getResources() { return resources; }
        @Override public void grant(String[] r) { grants.add(r); }
        @Override public void deny() { denies++; }
        boolean untouched() { return grants.isEmpty() && denies == 0; }
    }

    static final class Chooser extends WebChromeClient.FileChooserParams {
        final String[] accept;
        Chooser(String... accept) { this.accept = accept; }
        @Override public int getMode() { return MODE_OPEN; }
        @Override public String[] getAcceptTypes() { return accept; }
        @Override public boolean isCaptureEnabled() { return false; }
        @Override public CharSequence getTitle() { return null; }
        @Override public String getFilenameHint() { return null; }
        @Override public Intent createIntent() { return new Intent(Intent.ACTION_GET_CONTENT); }
    }

    static final class Gone extends RenderProcessGoneDetail {
        @Override public boolean didCrash() { return true; }
        @Override public int rendererPriorityAtExit() { return 0; }
    }

    /** MediaStore 한 줄 */
    static final class Row {
        Uri collection, uri;
        final ContentValues values = new ContentValues();
        final List<Integer> pendingHistory = new ArrayList<Integer>();   // IS_PENDING이 바뀐 순서
        final Stream out = new Stream();
        boolean deleted;
        String text() { return new String(out.toByteArray(), java.nio.charset.StandardCharsets.UTF_8); }
    }

    static final class Stream extends ByteArrayOutputStream {
        boolean closed, failWrites, failClose, failCloseHard;
        @Override public void write(byte[] b) throws IOException { if (failWrites) throw new IOException("디스크가 가득 찼다고 치자"); super.write(b); }
        @Override public void close() throws IOException {
            closed = true;
            if (failCloseHard) throw new IllegalStateException("닫다가 IOException이 아닌 예외가 났다고 치자");
            if (failClose) throw new IOException("닫다가 실패했다고 치자");
        }
    }

    /**
     * authority "media"로 등록하는 가짜 MediaStore. 래퍼가 부르는 insert, update, delete, openOutputStream을 받아서 적어 둔다.
     * 진짜 MediaProvider가 하는 검사(컬렉션과 MIME이 맞는지, 폴더가 허용되는지)는 하지 않는다.
     */
    public static final class Media extends ContentProvider {
        static Media last;
        final Map<Uri, Row> rows = new LinkedHashMap<Uri, Row>();
        long next = 100;
        boolean insertReturnsNull, insertThrows, updateThrows, nextStreamFailsWrites, nextStreamFailsClose, nextStreamFailsCloseHard, nextOpenThrows;

        @Override public boolean onCreate() { last = this; return true; }

        @Override
        public Uri insert(Uri uri, ContentValues values) {
            if (insertThrows) throw new IllegalArgumentException("거절했다고 치자");
            if (insertReturnsNull) return null;
            final Row r = new Row();
            r.collection = uri;
            r.uri = ContentUris.withAppendedId(uri, next++);
            r.values.putAll(values);
            r.pendingHistory.add(values.getAsInteger(MediaStore.MediaColumns.IS_PENDING));
            r.out.failWrites = nextStreamFailsWrites; nextStreamFailsWrites = false;
            r.out.failClose = nextStreamFailsClose; nextStreamFailsClose = false;
            r.out.failCloseHard = nextStreamFailsCloseHard; nextStreamFailsCloseHard = false;
            final boolean openThrows = nextOpenThrows; nextOpenThrows = false;
            rows.put(r.uri, r);
            // Robolectric의 ContentResolver는 openOutputStream을 제공자에게 넘기지 않고 등록된 스트림을 돌려준다
            Context c = getContext();
            shadowOf(c.getContentResolver()).registerOutputStreamSupplier(r.uri, new java.util.function.Supplier<OutputStream>() {
                @Override public OutputStream get() {
                    // 진짜 MediaProvider는 줄은 만들어 주고도 파일을 열 때 거절할 수 있다(FileNotFoundException, SecurityException 등).
                    // Robolectric의 ContentResolver가 그 둘은 삼키고 빈 스트림을 주므로 여기서는 다른 예외를 던진다.
                    if (openThrows) throw new IllegalStateException("열지 못했다고 치자");
                    return r.out;
                }
            });
            return r.uri;
        }

        @Override
        public int update(Uri uri, ContentValues values, String sel, String[] args) {
            if (updateThrows) throw new IllegalStateException("고치지 못했다고 치자");
            Row r = rows.get(uri);
            if (r == null || r.deleted) return 0;
            r.values.putAll(values);
            if (values.containsKey(MediaStore.MediaColumns.IS_PENDING)) r.pendingHistory.add(values.getAsInteger(MediaStore.MediaColumns.IS_PENDING));
            return 1;
        }

        @Override
        public int delete(Uri uri, String sel, String[] args) {
            Row r = rows.get(uri);
            if (r == null || r.deleted) return 0;
            r.deleted = true;
            return 1;
        }

        @Override public Cursor query(Uri uri, String[] p, String s, String[] a, String o) { return null; }
        @Override public String getType(Uri uri) { return null; }

        Row only() {
            if (rows.size() != 1) throw new AssertionError("줄이 하나여야 하는데 " + rows.size() + "개");
            return rows.values().iterator().next();
        }

        Row row(int index) { return new ArrayList<Row>(rows.values()).get(index); }
    }
}
