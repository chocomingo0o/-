"""check_manifest.py <apk> : APK 안의 이진 매니페스트에 v1.2가 필요로 하는 것이 들어 있는지 본다.

카메라와 마이크 권한이 빠지면 WebView의 getUserMedia가 조용히 거절되고, uses-feature에 required="false"가 빠지면
카메라나 마이크가 없는 기기(일부 태블릿, 크롬북)에서 스토어가 앱을 숨긴다. 하나라도 틀리면 종료 코드 1.
"""
import sys
import zipfile

from loguru import logger

logger.remove()
from androguard.core.axml import AXMLPrinter  # noqa: E402

NS = '{http://schemas.android.com/apk/res/android}'
PERMISSIONS = ['android.permission.CAMERA', 'android.permission.RECORD_AUDIO', 'android.permission.MODIFY_AUDIO_SETTINGS']
OPTIONAL_FEATURES = ['android.hardware.camera.any', 'android.hardware.microphone']


def main():
    with zipfile.ZipFile(sys.argv[1]) as z:
        root = AXMLPrinter(z.read('AndroidManifest.xml')).get_xml_obj()
    bad = []
    perms = [e.get(NS + 'name') for e in root.findall('uses-permission')]
    for p in PERMISSIONS:
        if p not in perms:
            bad.append('권한이 없음: ' + p)
    features = {e.get(NS + 'name'): e.get(NS + 'required') for e in root.findall('uses-feature')}
    for f in OPTIONAL_FEATURES:
        if f not in features:
            bad.append('uses-feature가 없음: ' + f)
    for f, required in features.items():
        if required != 'false':
            bad.append('uses-feature가 필수로 되어 있음: %s (required=%s)' % (f, required))
    acts = root.findall('application/activity')
    if len(acts) != 1 or acts[0].get(NS + 'name') != 'kr.film36.darkroom.MainActivity' or acts[0].get(NS + 'exported') != 'true':
        bad.append('액티비티는 exported인 kr.film36.darkroom.MainActivity 하나여야 함')
    for b in bad:
        print('    ' + b)
    print('--- 매니페스트: 권한 %d개 %s, 선택 기능 %d개, %s' % (
        len(perms), [p.rsplit('.', 1)[-1] for p in perms], len(features), '필요한 것이 모두 있음' if not bad else '문제 %d건' % len(bad)))
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
