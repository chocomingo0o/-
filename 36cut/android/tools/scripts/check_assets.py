"""check_assets.py <apk> <www 폴더> : APK 안의 assets/www/** 가 www 폴더와 바이트 단위로 같은지 본다.

빠진 파일, 남는 파일, 내용이 다른 파일이 하나라도 있으면 종료 코드 1. 숨은 파일(.으로 시작)은 APK에 넣지 않으므로 세지 않는다.
압축 방식도 본다: png는 무압축(STORED)이어야 한다(apktool.yml의 doNotCompress).
"""
import os
import sys
import zipfile


def main():
    apk, www = sys.argv[1], sys.argv[2]
    want = {}
    for root, dirs, files in os.walk(www):
        dirs[:] = [d for d in dirs if not d.startswith('.')]
        for f in files:
            if f.startswith('.'):
                continue
            p = os.path.join(root, f)
            want['assets/www/' + os.path.relpath(p, www).replace(os.sep, '/')] = p
    bad = []
    with zipfile.ZipFile(apk) as z:
        have = {i.filename: i for i in z.infolist() if i.filename.startswith('assets/')}
        for name in sorted(set(want) - set(have)):
            bad.append('APK에 없음: ' + name)
        for name in sorted(set(have) - set(want)):
            bad.append('www에 없는 파일이 APK에 있음: ' + name)
        for name in sorted(set(want) & set(have)):
            with open(want[name], 'rb') as f:
                if f.read() != z.read(name):
                    bad.append('내용이 다름: ' + name)
            if name.lower().endswith('.png') and have[name].compress_type != zipfile.ZIP_STORED:
                bad.append('png가 압축되어 있음: ' + name)
    for b in bad:
        print('    ' + b)
    print('--- assets/www: 파일 %d개, %s' % (len(want), '모두 www와 같음' if not bad else '문제 %d건' % len(bad)))
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
