package kr.film36.darkroom;

import org.codehaus.mojo.animal_sniffer.Clazz;
import org.objectweb.asm.ClassReader;
import org.objectweb.asm.ClassVisitor;
import org.objectweb.asm.FieldVisitor;
import org.objectweb.asm.Handle;
import org.objectweb.asm.Label;
import org.objectweb.asm.MethodVisitor;
import org.objectweb.asm.Opcodes;
import org.objectweb.asm.Type;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.ObjectInputStream;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.zip.GZIPInputStream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * 래퍼의 클래스 파일이 쓰는 클래스, 메서드, 필드가 가장 낮은 지원 버전(minSdk)의 안드로이드에 실제로 있는지 본다.
 * 안드로이드 Lint의 NewApi 검사를 대신한다: 컴파일은 API 34 jar로 하므로, 새 API를 실수로 쓰면 컴파일은 되고 옛 기기에서만 죽는다.
 *
 *   ApiCheck <클래스 폴더> <minSdk> <API>=<파일> ... [-v]
 *
 * 파일은 두 가지를 받고, 한 API에 여러 개를 줄 수 있다(모두 통과해야 한다).
 *   *.signature  그 API의 공개 API 목록(animal-sniffer 형식. SDK의 android.jar에서 뽑은 것). java.* 도 들어 있다.
 *                숨은 API나 그 버전에 아직 공개되지 않은 API를 쓰면 여기서 걸린다.
 *   *.jar        그 API의 프레임워크 클래스 전체(Robolectric이 실행하는 jar). 숨은 API도 들어 있어서 느슨하지만 시험이 실제로 도는 코드와 같다.
 *                java.* 는 들어 있지 않아 건너뛴다.
 * 이름이 숫자 두 자리로 끝나는 클래스(예: MainActivity$Bars30)는 그 API부터 있는 것을 쓰는 곳으로 보고 그 API의 파일로 검사한다.
 * 그런 클래스를 SDK_INT 검사 뒤에서만 부르는지는 여기서 알 수 없다(코드를 읽어서 확인한다).
 */
public class ApiCheck {
    interface Source {
        String label();
        boolean covers(String cls);
        boolean has(String cls);
        boolean resolves(String cls, String name, String desc, boolean field) throws IOException;
    }

    /** 공개 API 목록 파일(animal-sniffer의 .signature: gzip으로 묶은 Clazz 객체들) */
    static final class Sig implements Source {
        final Map<String, Clazz> classes = new HashMap<String, Clazz>();
        Sig(String path) throws IOException, ClassNotFoundException {
            ObjectInputStream in = new ObjectInputStream(new GZIPInputStream(new FileInputStream(path)));
            try {
                for (Object o = in.readObject(); o != null; o = in.readObject()) classes.put(((Clazz) o).getName(), (Clazz) o);
            } finally { in.close(); }
        }
        @Override public String label() { return "공개 API"; }
        @Override public boolean covers(String cls) { return true; }
        @Override public boolean has(String cls) { return classes.containsKey(cls); }
        @Override public boolean resolves(String cls, String name, String desc, boolean field) {
            Clazz c = classes.get(cls);
            if (c == null) return false;
            if (c.getSignatures().contains(field ? name + "#" + desc : name + desc)) return true;
            if (c.getSuperClass() != null && resolves(c.getSuperClass(), name, desc, field)) return true;
            if (c.getSuperInterfaces() != null) for (String i : c.getSuperInterfaces()) if (resolves(i, name, desc, field)) return true;
            return false;
        }
    }

    /** 프레임워크 jar 하나. 클래스를 필요할 때 읽어 멤버 이름을 기억해 둔다. */
    static final class Jar implements Source {
        final ZipFile zip;
        final Map<String, Set<String>> members = new HashMap<String, Set<String>>();
        final Map<String, String[]> parents = new HashMap<String, String[]>();
        Jar(String path) throws IOException { zip = new ZipFile(path); }

        @Override public String label() { return "프레임워크"; }
        @Override public boolean covers(String cls) { return !cls.startsWith("java/"); }
        @Override public boolean has(String cls) { return zip.getEntry(cls + ".class") != null; }
        @Override public boolean resolves(String cls, String name, String desc, boolean field) throws IOException {
            return resolves(cls, field ? name + " " + desc : name + desc);
        }

        void load(String cls) throws IOException {
            if (members.containsKey(cls)) return;
            final Set<String> m = new HashSet<String>();
            final List<String> up = new ArrayList<String>();
            ZipEntry e = zip.getEntry(cls + ".class");
            if (e != null) {
                InputStream in = zip.getInputStream(e);
                try {
                    new ClassReader(readAll(in)).accept(new ClassVisitor(Opcodes.ASM9) {
                        @Override public void visit(int v, int acc, String name, String sig, String superName, String[] ifs) {
                            if (superName != null) up.add(superName);
                            if (ifs != null) for (String i : ifs) up.add(i);
                        }
                        @Override public FieldVisitor visitField(int acc, String name, String desc, String sig, Object value) { m.add(name + " " + desc); return null; }
                        @Override public MethodVisitor visitMethod(int acc, String name, String desc, String sig, String[] ex) { m.add(name + desc); return null; }
                    }, ClassReader.SKIP_CODE | ClassReader.SKIP_DEBUG | ClassReader.SKIP_FRAMES);
                } finally { in.close(); }
            }
            members.put(cls, m);
            parents.put(cls, up.toArray(new String[0]));
        }

        /** cls나 그 조상에 member가 있는지 */
        boolean resolves(String cls, String member) throws IOException {
            load(cls);
            if (members.get(cls).contains(member)) return true;
            for (String p : parents.get(cls)) if (resolves(p, member)) return true;
            return false;
        }
    }

    static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[65536];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        return out.toByteArray();
    }

    static final Map<String, byte[]> app = new HashMap<String, byte[]>();
    static final Set<String> problems = new TreeSet<String>();
    static final Set<String> used = new TreeSet<String>();

    static void collect(File dir, String prefix) throws IOException {
        File[] list = dir.listFiles();
        if (list == null) return;
        for (File f : list) {
            if (f.isDirectory()) collect(f, prefix + f.getName() + "/");
            else if (f.getName().endsWith(".class")) app.put(prefix + f.getName().substring(0, f.getName().length() - 6), Files.readAllBytes(f.toPath()));
        }
    }

    public static void main(String[] args) throws Exception {
        boolean verbose = false;
        int minSdk = 0;
        File dir = null;
        final Map<Integer, List<Source>> sources = new HashMap<Integer, List<Source>>();
        for (String a : args) {
            if (a.equals("-v")) verbose = true;
            else if (a.matches("\\d+=.+")) {
                Integer level = Integer.valueOf(a.substring(0, a.indexOf('=')));
                String path = a.substring(a.indexOf('=') + 1);
                if (!sources.containsKey(level)) sources.put(level, new ArrayList<Source>());
                sources.get(level).add(path.endsWith(".signature") ? new Sig(path) : new Jar(path));
            }
            else if (dir == null) dir = new File(a);
            else minSdk = Integer.parseInt(a);
        }
        if (dir == null || minSdk == 0 || !sources.containsKey(minSdk)) {
            System.err.println("사용법: ApiCheck <클래스 폴더> <minSdk> <API>=<.signature 또는 .jar> ... [-v]  (minSdk의 파일은 꼭 있어야 한다)");
            System.exit(2);
        }
        collect(dir, "");
        if (app.isEmpty()) { System.err.println("클래스 파일이 없어요: " + dir); System.exit(2); }
        int raised = 0;
        for (final String cls : new TreeSet<String>(app.keySet())) {
            int level = minSdk;
            if (cls.matches(".*\\D\\d\\d")) level = Integer.parseInt(cls.substring(cls.length() - 2));
            if (level < minSdk) level = minSdk;
            if (level != minSdk) raised++;
            final List<Source> srcs = sources.get(level);
            if (srcs == null) { problems.add(cls + ": API " + level + " 의 파일이 없어서 검사하지 못했어요"); continue; }
            final int at = level;
            new ClassReader(app.get(cls)).accept(new ClassVisitor(Opcodes.ASM9) {
                void type(String internal, String where) {
                    if (internal == null) return;
                    while (internal.startsWith("[")) internal = internal.substring(1);
                    if (internal.length() == 1) return;                                  // 기본형 배열
                    if (internal.startsWith("L") && internal.endsWith(";")) internal = internal.substring(1, internal.length() - 1);
                    if (app.containsKey(internal)) return;
                    used.add(internal);
                    for (Source src : srcs)
                        if (src.covers(internal) && !src.has(internal))
                            problems.add(cls + " " + where + ": API " + at + " " + src.label() + "에 없는 클래스 " + internal.replace('/', '.'));
                }
                void desc(String d, String where) {
                    Type t = Type.getType(d);
                    if (t.getSort() == Type.METHOD) {
                        for (Type p : t.getArgumentTypes()) leaf(p, where);
                        leaf(t.getReturnType(), where);
                    } else leaf(t, where);
                }
                void leaf(Type t, String where) {
                    if (t.getSort() == Type.ARRAY) t = t.getElementType();
                    if (t.getSort() == Type.OBJECT) type(t.getInternalName(), where);
                }
                void member(String owner, String name, String d, boolean field, String where) {
                    type(owner, where);
                    desc(d, where);
                    if (owner.startsWith("[") || app.containsKey(owner)) return;      // 배열의 clone 등, 우리 클래스끼리는 javac가 봤다
                    used.add(owner + "." + (field ? name + " " + d : name + d));
                    try {
                        for (Source src : srcs)
                            if (src.covers(owner) && src.has(owner) && !src.resolves(owner, name, d, field))
                                problems.add(cls + " " + where + ": API " + at + " " + src.label() + "에 없는 " + (field ? "필드 " : "메서드 ")
                                        + owner.replace('/', '.') + "." + name + (field ? " " : "") + d);
                    } catch (IOException e) { throw new RuntimeException(e); }
                }
                @Override public void visit(int v, int acc, String name, String sig, String superName, String[] ifs) {
                    type(superName, "(상속)");
                    if (ifs != null) for (String i : ifs) type(i, "(구현)");
                }
                @Override public FieldVisitor visitField(int acc, String name, String d, String sig, Object value) { desc(d, name); return null; }
                @Override public MethodVisitor visitMethod(int acc, final String mname, String d, String sig, String[] ex) {
                    desc(d, mname);
                    if (ex != null) for (String e : ex) type(e, mname);
                    return new MethodVisitor(Opcodes.ASM9) {
                        @Override public void visitTypeInsn(int op, String t) { type(t, mname); }
                        @Override public void visitFieldInsn(int op, String owner, String name, String fd) { member(owner, name, fd, true, mname); }
                        @Override public void visitMethodInsn(int op, String owner, String name, String md, boolean itf) { member(owner, name, md, false, mname); }
                        @Override public void visitInvokeDynamicInsn(String name, String id, Handle bsm, Object... bsmArgs) {
                            problems.add(cls + " " + mname + ": invokedynamic(람다나 문자열 이어 붙이기)이 있어요. dx는 바꾸지 못해요");
                        }
                        @Override public void visitLdcInsn(Object v) { if (v instanceof Type) leaf((Type) v, mname); }
                        @Override public void visitMultiANewArrayInsn(String ad, int dims) { desc(ad, mname); }
                        @Override public void visitTryCatchBlock(Label s, Label e, Label h, String t) { type(t, mname); }
                    };
                }
            }, ClassReader.SKIP_DEBUG | ClassReader.SKIP_FRAMES);
        }
        if (verbose) for (String u : used) if (!u.startsWith("java/")) System.out.println("    " + u.replace('/', '.'));
        for (String p : problems) System.out.println("FAIL " + p.replace('/', '.'));
        int members = 0;
        for (String u : used) if (u.indexOf('.') >= 0) members++;
        StringBuilder with = new StringBuilder();
        for (Source src : sources.get(minSdk)) with.append(with.length() == 0 ? "" : " + ").append(src.label());
        System.out.println("API CHECK: 우리 클래스 " + app.size() + "개(그중 " + raised + "개는 이름에 적힌 더 높은 API로 검사), 바깥 클래스 "
                + (used.size() - members) + "개, 바깥 메서드와 필드 " + members + "개, minSdk " + minSdk + " (" + with + "), 문제 " + problems.size() + "건");
        System.exit(problems.isEmpty() ? 0 : 1);
    }
}
