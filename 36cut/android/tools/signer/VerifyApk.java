import com.android.apksig.ApkVerifier;
import java.io.File;
import java.security.MessageDigest;
import java.security.cert.X509Certificate;
import java.security.interfaces.RSAPublicKey;

/** VerifyApk <apk> <minSdk> [maxSdk]  -- verifies with apksig 2.3.0 ApkVerifier (v1 + v2). Exit 0 only if verified. */
public class VerifyApk {
    static String hex(byte[] b) { StringBuilder s = new StringBuilder(); for (byte x : b) s.append(String.format("%02x", x)); return s.toString(); }
    public static void main(String[] a) throws Exception {
        ApkVerifier.Builder b = new ApkVerifier.Builder(new File(a[0])).setMinCheckedPlatformVersion(Integer.parseInt(a[1]));
        if (a.length > 2) b.setMaxCheckedPlatformVersion(Integer.parseInt(a[2]));
        ApkVerifier.Result r = b.build().verify();
        System.out.println("apksig ApkVerifier: verified=" + r.isVerified() + " v1=" + r.isVerifiedUsingV1Scheme() + " v2=" + r.isVerifiedUsingV2Scheme());
        for (X509Certificate c : r.getSignerCertificates()) {
            String k = c.getPublicKey().getAlgorithm();
            if (c.getPublicKey() instanceof RSAPublicKey) k += " " + ((RSAPublicKey) c.getPublicKey()).getModulus().bitLength();
            System.out.println("  signer: " + c.getSubjectX500Principal().getName() + " | key " + k + " | " + c.getNotBefore().toInstant() + " .. " + c.getNotAfter().toInstant());
            System.out.println("  cert SHA-256: " + hex(MessageDigest.getInstance("SHA-256").digest(c.getEncoded())));
        }
        for (Object e : r.getErrors()) System.out.println("  ERROR: " + e);
        for (Object w : r.getWarnings()) System.out.println("  WARNING: " + w);
        for (ApkVerifier.Result.V1SchemeSignerInfo s : r.getV1SchemeSigners()) { for (Object e : s.getErrors()) System.out.println("  V1 ERROR: " + e); for (Object w : s.getWarnings()) System.out.println("  V1 WARNING: " + w); }
        for (ApkVerifier.Result.V2SchemeSignerInfo s : r.getV2SchemeSigners()) { for (Object e : s.getErrors()) System.out.println("  V2 ERROR: " + e); for (Object w : s.getWarnings()) System.out.println("  V2 WARNING: " + w); }
        System.exit(r.isVerified() ? 0 : 1);
    }
}
