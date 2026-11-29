#!/usr/bin/env python3
"""manifest_dump.py <apk-or-binary-AndroidManifest.xml> [--summary]

Decodes the binary AndroidManifest.xml (AXML) with androguard and prints text XML.
Resource references are printed raw (e.g. @7F010000); use decode.sh (apktool) for resolved names.
--summary prints one line: package versionCode versionName minSdk targetSdk
Run with the tools venv python and -I.
"""
import sys
import zipfile

from loguru import logger

logger.remove()
from androguard.core.axml import AXMLPrinter  # noqa: E402

NS = "{http://schemas.android.com/apk/res/android}"


def load(path):
    with open(path, "rb") as f:
        head = f.read(4)
    if head[:2] == b"PK":
        with zipfile.ZipFile(path) as z:
            return z.read("AndroidManifest.xml")
    return open(path, "rb").read()


def main():
    data = load(sys.argv[1])
    ap = AXMLPrinter(data)
    if "--summary" in sys.argv:
        root = ap.get_xml_obj()
        sdk = root.find("uses-sdk")
        print(root.get("package"), root.get(NS + "versionCode"), root.get(NS + "versionName"),
              sdk.get(NS + "minSdkVersion") if sdk is not None else "1",
              sdk.get(NS + "targetSdkVersion") if sdk is not None else "")
    else:
        sys.stdout.write(ap.get_xml(pretty=True).decode("utf-8"))


if __name__ == "__main__":
    main()
