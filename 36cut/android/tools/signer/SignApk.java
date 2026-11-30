import com.android.apksig.ApkSigner;
import com.android.apksig.ApkSignerEngine;
import com.android.apksig.DefaultApkSignerEngine;
import com.android.apksig.apk.ApkFormatException;
import com.android.apksig.util.DataSource;
import java.io.File;
import java.io.IOException;
import java.security.InvalidKeyException;
import java.security.KeyStore;
import java.security.NoSuchAlgorithmException;
import java.security.PrivateKey;
import java.security.SignatureException;
import java.security.cert.Certificate;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * SignApk <in.apk> <out.apk> <keystore> <alias> <storepass> <keypass> <minSdk>
 * A password argument of the form "env:NAME" is read from the environment variable NAME
 * (keeps the password out of the process list).
 *
 * Adds an APK Signature Scheme v2 signature with apksig 2.3.0 (the newest apksig on Maven Central).
 * The v1 (JAR) signature must already be in <in.apk> (made by the JDK's jarsigner): apksig 2.3.0's own v1 signer
 * calls sun.security.pkcs.PKCS7.encodeSignedData(OutputStream), which no longer exists on JDK 21
 * (java.lang.NoSuchMethodError). The engine below therefore runs apksig with v1 signing disabled and keeps every
 * input entry, including META-INF/*.SF|RSA|MF, instead of stripping them (apksig 2.3.0 throws
 * "Preserving other signer's signatures is not yet implemented" for setOtherSignersSignaturesPreserved(true)).
 */
public class SignApk {
    /** Delegates to DefaultApkSignerEngine (v2 only) but never drops input entries. */
    static final class KeepAllEntriesEngine implements ApkSignerEngine {
        private final DefaultApkSignerEngine d;
        KeepAllEntriesEngine(DefaultApkSignerEngine d) { this.d = d; }
        @Override public void inputApkSigningBlock(DataSource b) throws IOException, ApkFormatException { d.inputApkSigningBlock(b); }
        @Override public InputJarEntryInstructions inputJarEntry(String name) {
            return new InputJarEntryInstructions(InputJarEntryInstructions.OutputPolicy.OUTPUT);
        }
        @Override public InspectJarEntryRequest outputJarEntry(String name) { return d.outputJarEntry(name); }
        @Override public InputJarEntryInstructions.OutputPolicy inputJarEntryRemoved(String name) { return d.inputJarEntryRemoved(name); }
        @Override public void outputJarEntryRemoved(String name) { d.outputJarEntryRemoved(name); }
        @Override public OutputJarSignatureRequest outputJarEntries()
                throws ApkFormatException, NoSuchAlgorithmException, InvalidKeyException, SignatureException { return d.outputJarEntries(); }
        @Override public OutputApkSigningBlockRequest outputZipSections(DataSource a, DataSource b, DataSource c)
                throws IOException, ApkFormatException, NoSuchAlgorithmException, InvalidKeyException, SignatureException { return d.outputZipSections(a, b, c); }
        @Override public void outputDone() { d.outputDone(); }
        @Override public void close() { d.close(); }
    }

    static char[] secret(String arg) {
        if (!arg.startsWith("env:")) return arg.toCharArray();
        String v = System.getenv(arg.substring(4));
        if (v == null) throw new IllegalArgumentException("environment variable not set: " + arg.substring(4));
        return v.toCharArray();
    }

    public static void main(String[] a) throws Exception {
        if (a.length != 7) { System.err.println("usage: SignApk in.apk out.apk keystore alias storepass keypass minSdk"); System.exit(2); }
        File in = new File(a[0]), out = new File(a[1]);
        KeyStore ks = KeyStore.getInstance(new File(a[2]), secret(a[4]));   // auto-detects PKCS12 / JKS
        PrivateKey key = (PrivateKey) ks.getKey(a[3], secret(a[5]));
        if (key == null) throw new IllegalArgumentException("no private key under alias " + a[3]);
        List<X509Certificate> certs = new ArrayList<>();
        for (Certificate c : ks.getCertificateChain(a[3])) certs.add((X509Certificate) c);
        DefaultApkSignerEngine.SignerConfig sc = new DefaultApkSignerEngine.SignerConfig.Builder("CERT", key, certs).build();
        DefaultApkSignerEngine engine = new DefaultApkSignerEngine.Builder(Collections.singletonList(sc), Integer.parseInt(a[6]))
            .setV1SigningEnabled(false).setV2SigningEnabled(true).build();
        if (out.exists() && !out.delete()) throw new IllegalStateException("cannot replace " + out);
        try (ApkSignerEngine e = new KeepAllEntriesEngine(engine)) {
            new ApkSigner.Builder(e).setInputApk(in).setOutputApk(out).build().sign();
        }
        System.out.println("v2 signature added: " + out + " (" + out.length() + " bytes)");
    }
}
