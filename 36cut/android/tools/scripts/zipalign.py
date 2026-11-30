#!/usr/bin/env python3
"""Pure-Python zipalign replacement (no Android SDK needed).

  zipalign.py align [--page-size N] [--fixed-time] <in.apk> <out.apk>
  zipalign.py check [--page-size N] <apk>          (like `zipalign -c -v 4`; exit 1 on failure)

align:
  * Copies every entry byte-for-byte (compressed data is NOT recompressed, method unchanged).
  * STORED entries get their data offset aligned to 4 bytes; STORED *.so entries to --page-size
    (default 16384) by zero-padding the local-header extra field (same technique as zipalign).
  * Data descriptors (general-purpose flag bit 3, written by java.util.zip) are folded into the
    local header, so every local header carries real CRC/sizes.
  * --fixed-time rewrites all DOS timestamps to 1981-01-01 01:01:02 (reproducible builds).
check:
  * every STORED entry aligned (4 bytes, *.so page size)
  * resources.arsc must be STORED (required for targetSdk >= 30, else install fails)
  * no zip64, no encrypted entries, local headers consistent with the central directory
Must run BEFORE signing: aligning after signing invalidates the v2/v3 signature.
"""
import struct
import sys
import zlib

LFH_SIG = b"PK\x03\x04"
CDH_SIG = b"PK\x01\x02"
EOCD_SIG = b"PK\x05\x06"
FIXED_DOS_TIME = (1 << 11) | (1 << 5) | 1          # 01:01:02
FIXED_DOS_DATE = ((1981 - 1980) << 9) | (1 << 5) | 1  # 1981-01-01


def find_eocd(data):
    i = data.rfind(EOCD_SIG, max(0, len(data) - 65557))
    if i < 0:
        raise ValueError("EOCD not found (not a zip?)")
    (_, disk, cd_disk, n_disk, n_total, cd_size, cd_off, clen) = struct.unpack_from("<4sHHHHIIH", data, i)
    if disk or cd_disk or n_disk != n_total:
        raise ValueError("multi-disk zip not supported")
    if cd_off == 0xFFFFFFFF or n_total == 0xFFFF:
        raise ValueError("zip64 not supported")
    return i, n_total, cd_size, cd_off, data[i + 22:i + 22 + clen]


def read_central(data):
    eocd, n, cd_size, cd_off, comment = find_eocd(data)
    entries = []
    p = cd_off
    for _ in range(n):
        if data[p:p + 4] != CDH_SIG:
            raise ValueError("bad central directory header at %d" % p)
        (ver_made, ver_need, flags, method, mtime, mdate, crc, csize, usize, nlen, elen, clen,
         disk, iattr, eattr, lfh_off) = struct.unpack_from("<HHHHHHIIIHHHHHII", data, p + 4)
        name = data[p + 46:p + 46 + nlen]
        extra = data[p + 46 + nlen:p + 46 + nlen + elen]
        com = data[p + 46 + nlen + elen:p + 46 + nlen + elen + clen]
        entries.append(dict(ver_made=ver_made, ver_need=ver_need, flags=flags, method=method, mtime=mtime,
                            mdate=mdate, crc=crc, csize=csize, usize=usize, name=name, extra=extra,
                            comment=com, iattr=iattr, eattr=eattr, lfh_off=lfh_off))
        p += 46 + nlen + elen + clen
    return entries, comment, cd_off


def local_data_offset(data, e):
    p = e["lfh_off"]
    if data[p:p + 4] != LFH_SIG:
        raise ValueError("bad local header for %r" % e["name"])
    nlen, elen = struct.unpack_from("<HH", data, p + 26)
    if data[p + 30:p + 30 + nlen] != e["name"]:
        raise ValueError("local/central name mismatch for %r" % e["name"])
    return p + 30 + nlen + elen, data[p + 30 + nlen:p + 30 + nlen + elen]


def alignment_for(e, page):
    if e["method"] != 0:
        return 1
    return page if e["name"].endswith(b".so") else 4


def align(src, dst, page, fixed_time):
    data = open(src, "rb").read()
    entries, comment, _ = read_central(data)
    out = bytearray()
    for e in entries:
        if e["flags"] & 0x1:
            raise ValueError("encrypted entry %r" % e["name"])
        off, lextra = local_data_offset(data, e)
        payload = data[off:off + e["csize"]]
        if e["method"] == 0 and e["csize"] != e["usize"]:
            raise ValueError("stored entry with csize != usize: %r" % e["name"])
        # verify CRC so that a corrupt input never gets signed
        raw = payload if e["method"] == 0 else zlib.decompress(payload, -15)
        if (zlib.crc32(raw) & 0xFFFFFFFF) != e["crc"] or len(raw) != e["usize"]:
            raise ValueError("CRC/size mismatch for %r" % e["name"])
        e["flags"] &= ~0x8  # data descriptor folded into the header
        if fixed_time:
            e["mtime"], e["mdate"] = FIXED_DOS_TIME, FIXED_DOS_DATE
        # drop old padding-only extras; keep real extra blocks (none expected in an APK)
        lextra = lextra if any(lextra) else b""
        a = alignment_for(e, page)
        base = len(out) + 30 + len(e["name"]) + len(lextra)
        pad = (-base) % a
        new_extra = lextra + b"\0" * pad
        e["new_off"] = len(out)
        out += LFH_SIG + struct.pack("<HHHHHIIIHH", e["ver_need"], e["flags"], e["method"], e["mtime"], e["mdate"],
                                     e["crc"], e["csize"], e["usize"], len(e["name"]), len(new_extra))
        out += e["name"] + new_extra + payload
    cd_start = len(out)
    for e in entries:
        out += CDH_SIG + struct.pack("<HHHHHHIIIHHHHHII", e["ver_made"], e["ver_need"], e["flags"], e["method"],
                                     e["mtime"], e["mdate"], e["crc"], e["csize"], e["usize"], len(e["name"]),
                                     len(e["extra"]), len(e["comment"]), 0, e["iattr"], e["eattr"], e["new_off"])
        out += e["name"] + e["extra"] + e["comment"]
    cd_size = len(out) - cd_start
    out += EOCD_SIG + struct.pack("<HHHHIIH", 0, 0, len(entries), len(entries), cd_size, cd_start, len(comment)) + comment
    open(dst, "wb").write(out)
    print("zipalign.py: wrote %s (%d entries, %d bytes)" % (dst, len(entries), len(out)))


def check(src, page, verbose=True):
    data = open(src, "rb").read()
    entries, _, _ = read_central(data)
    bad = 0
    stored = 0
    names = set()
    for e in entries:
        off, _ = local_data_offset(data, e)
        a = alignment_for(e, page)
        name = e["name"].decode("utf-8", "replace")
        names.add(name)
        if e["method"] == 0:
            stored += 1
            if off % a:
                bad += 1
                print("  MISALIGNED %8d %s (needs %d)" % (off, name, a))
        if name == "resources.arsc" and e["method"] != 0:
            bad += 1
            print("  ERROR resources.arsc is compressed (must be STORED for targetSdk >= 30)")
        if e["flags"] & 0x1:
            bad += 1
            print("  ERROR encrypted entry %s" % name)
    for must in ("AndroidManifest.xml", "classes.dex", "resources.arsc"):
        if must not in names:
            bad += 1
            print("  ERROR missing %s" % must)
    print("zipalign.py check: %d entries, %d stored, %s" % (len(entries), stored, "FAILED" if bad else "all stored entries aligned (OK)"))
    return bad == 0


def main(argv):
    args = argv[1:]
    page = 16384
    fixed = False
    pos = []
    i = 0
    while i < len(args):
        if args[i] == "--page-size":
            page = int(args[i + 1]); i += 2
        elif args[i] == "--fixed-time":
            fixed = True; i += 1
        else:
            pos.append(args[i]); i += 1
    if len(pos) == 3 and pos[0] == "align":
        align(pos[1], pos[2], page, fixed)
        return 0 if check(pos[2], page) else 1
    if len(pos) == 2 and pos[0] == "check":
        return 0 if check(pos[1], page) else 1
    sys.stderr.write(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
