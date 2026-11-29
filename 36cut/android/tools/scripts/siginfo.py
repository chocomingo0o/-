"""siginfo.py <apk> -- print APK signature scheme presence and certificate facts (androguard)."""
import sys, hashlib, zipfile, os
from loguru import logger
logger.remove()
from androguard.core.apk import APK
p = sys.argv[1]
a = APK(p)
z = zipfile.ZipFile(p)
metainf = [n for n in z.namelist() if n.startswith('META-INF/')]
print("META-INF entries:", metainf)
print("v1 (JAR) signed:", a.is_signed_v1())
print("v2 signed:", a.is_signed_v2())
print("v3 signed:", a.is_signed_v3())
try:
    a.parse_v2_v3_signature()
    blocks = getattr(a, '_v2_blocks', {})
    print("APK Signing Block IDs:", [hex(k) for k in blocks.keys()], "sizes", [len(v) for v in blocks.values()])
except Exception as e:
    print("block parse error", e)
print("v4 (.idsig sidecar) next to file:", os.path.exists(p + '.idsig'))
def show(tag, certs):
    for c in certs:
        der = c.dump()
        print(f"[{tag}] subject: {c.subject.human_friendly}")
        print(f"[{tag}] issuer : {c.issuer.human_friendly}")
        print(f"[{tag}] self-signed: {c.self_signed}  serial: {hex(c.serial_number)}")
        print(f"[{tag}] not before: {c['tbs_certificate']['validity']['not_before'].native}")
        print(f"[{tag}] not after : {c['tbs_certificate']['validity']['not_after'].native}")
        pk = c.public_key
        print(f"[{tag}] key: {pk.algorithm.upper()} {pk.bit_size} bits; cert sig alg: {c.signature_algo} with {c.hash_algo}")
        print(f"[{tag}] SHA-256: {hashlib.sha256(der).hexdigest()}")
        print(f"[{tag}] SHA-1  : {hashlib.sha1(der).hexdigest()}")
        print(f"[{tag}] version: v{c['tbs_certificate']['version'].native}; extensions: {[e['extn_id'].native for e in (c['tbs_certificate']['extensions'] or [])]}")
for tag, fn in (("v1", a.get_certificates_v1), ("v2", a.get_certificates_v2), ("v3", a.get_certificates_v3)):
    try: show(tag, fn())
    except Exception as e: print(tag, "error", e)
