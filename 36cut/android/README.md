# 36컷 현상소 안드로이드 래퍼

웹 앱(`../www`)을 WebView 하나에 담아 APK로 만드는 폴더예요.
안드로이드 SDK 없이 Java 21, Python 3, Node, Maven만 있으면 만들 수 있어요.

**실제 기기나 에뮬레이터에 깔아 보거나 실행해 본 적은 없어요.** 아래 검사는 모두 PC에서 한 것이에요.
처음 기기에 깔면 맨 아래 "기기에서 확인할 것"을 꼭 해 보세요.

## 만들기

```bash
cd 36cut
node tools/build.mjs        # src를 고쳤으면 먼저 www/index.html을 다시 만든다
android/build-apk.sh        # release/36cut-v1.2.1.apk 와 release/36cut-v1.2.1.apk.sha256 이 나온다
```

| 옵션 | 뜻 |
|---|---|
| `--keystore-props 파일` | 서명 키 설정 파일을 바꾼다. 기본값은 `android/keystore/keystore.properties` |
| `--out 파일` | 결과 APK를 다른 곳에 쓴다 |
| `--skip-web-check` | `www/index.html`이 `src`와 같은지 보는 단계를 건너뛴다 |
| `--no-smoke-test` | 스모크 테스트를 건너뛴다 |
| `--dex d8` | dx 대신 D8으로 dex를 만든다 |

- 처음 한 번은 도구를 `android/.cache`로 내려받아요. 빌드 도구가 약 310 MB, 스모크 테스트용이 약 420 MB예요.
  출처는 Maven Central과 PyPI이고, 받은 jar는 `tools/SHA256SUMS`, `tools/SHA256SUMS.test`의 해시와 비교해요.
  다시 받으려면 `android/.cache`를 지우고 `android/tools/fetch-tools.sh --with-test`를 돌리세요.
- 버전은 `apktool.yml`에 있어요(versionCode 4, versionName 1.2.1, minSdk 29, targetSdk 34). 매니페스트 글자에는 없어요.
- 저장소를 어디에 두어도 돼요. 경로는 모두 스크립트 위치에서 계산해요.

빌드 순서: 웹 앱 확인, `javac --release 8`, dx로 `classes.dex`, 트리 조립(`www`를 `assets/www`로 복사),
`apktool b`(aapt2), jarsigner로 v1 서명, 4바이트 정렬, apksig로 v2 서명, 검사, 결과 복사.

## 래퍼가 하는 일

소스는 `java/kr/film36/darkroom/MainActivity.java` 하나예요. 프레임워크 API만 써요.

- `assets/www`를 `https://appassets.androidplatform.net/` 주소로 내줘요. 다른 주소는 모두 404예요. 인터넷 권한이 없어요.
- 파일 저장(`Film36Android.open`, `write`, `close`, `cancel`): MIME 종류로 갈 곳을 정해요.
  `image/jpeg`는 `Pictures/36cut`, `video/*`는 `Movies/36cut`, 나머지는 `Download/36cut`.
- 카메라와 마이크: 페이지가 `getUserMedia`를 부르면 우리 페이지의 요청일 때만 시스템 권한 창을 띄우고,
  사용자가 허용한 것만 넘겨줘요. WebView는 한 번에 요청한 것을 모두 허용받아야 켜 주기 때문에,
  페이지는 카메라와 마이크를 따로 요청해요. 그래서 마이크를 거절해도 카메라는 켜져요.
- `keepAwake`(화면 켜 두기), `lockOrientation`(녹화 중 방향 고정), `setShutterKeys`(음량 키를 셔터로),
  `setBars`(상태 막대와 내비게이션 막대 색).
- 뒤로 키: 먼저 페이지에 물어요(`window.film36Back()`). 페이지가 처리하지 않았거나 1.5초 안에 답이 없으면 예전처럼 앱을 떠나요.
- 화면을 떠나면 WebView를 멈춰서 페이지가 카메라를 끄고 녹화를 마무리하게 해요.
  우리가 띄운 권한 창이 떠 있는 동안은 멈추지 않아요(화면이 그대로 보이는 상태라서요).
- WebView 렌더러가 죽으면 WebView를 새로 만들고, 화면 켜 두기, 방향 고정, 음량 키 셔터, 기다리던 권한 요청을 모두 되돌려요.
  쓰다 만 동영상은 그때까지 받은 데까지 저장하고, 쓰다 만 사진은 지워요.
- 페이지가 스스로 새로 고칠 때도(그래픽 처리를 되살리지 못했을 때) 화면 켜 두기, 방향 고정, 음량 키 셔터를 끄고 시작해요.
- 화면 회전, 창 크기 바뀜, 어두운 모드 전환, 블루투스 키보드나 셔터 리모컨 연결은 액티비티를 다시 만들지 않고 넘겨요
  (매니페스트의 `configChanges`). 다시 만들면 페이지가 처음부터 다시 뜨고 녹화가 끊기기 때문이에요.

v1.1과 일부러 다르게 한 곳은 소스에 `v1.2:`로 표시했어요. 그중 v1.1의 잘못을 고친 것이 하나 있어요:
파일을 골라 줄 앱이 하나도 없는 기기에서 사진 열기를 누르면 v1.1은 죽을 수 있었어요(WebView에 답을 두 번 주게 됨).

## 권한

| 권한 | 쓰는 곳 |
|---|---|
| `CAMERA` | 카메라 탭의 미리보기, 사진, 동영상. 처음 카메라를 켤 때 물어요 |
| `RECORD_AUDIO` | 동영상의 소리. 페이지가 마이크를 켤 때 물어요 |
| `MODIFY_AUDIO_SETTINGS` | WebView가 마이크를 쓸 때 오디오 모드를 바꾸는 데 써요. 사용자에게 묻지 않는 일반 권한이에요 |

- 카메라와 마이크는 `uses-feature`에 `required="false"`로 적었어요. 둘 중 하나가 없는 기기에도 깔 수 있어요.
- 저장 권한은 없어요. 안드로이드 10부터는 MediaStore로 자기 파일을 쓰는 데 권한이 필요 없어요.

## 서명 키

- 키는 `android/keystore/`에 있고 깃에 올라가지 않아요. `keystore.properties`에는
  `storeFile`, `storePassword`, `keyAlias`, `keyPassword`가 들어 있어요. 이 폴더를 안전한 곳에 따로 보관하세요.
- 폴더가 비어 있으면 빌드가 새 키를 만들고 알려 줘요.
- 안드로이드는 같은 키로 서명한 APK만 업데이트로 받아들여요. v1.1을 서명한 키(인증서 SHA-256 `268d5fbd...9c38`)는 이 저장소에 없어요.
  그래서 지금 키로 만든 v1.2는 v1.1 위에 덮어 깔 수 없어요. 기존 앱을 먼저 지워야 하고,
  지우면 앱 안에 저장된 것(설정, 내 룩, 레시피)도 함께 지워져요. 갤러리에 저장한 사진은 남아요.
- 원래 키를 갖고 있으면 그 키로 만드세요. 그러면 지우지 않고 덮어 깔 수 있어요.
  `android/build-apk.sh --keystore-props /경로/keystore.properties`
- 빌드 마지막 줄이 어느 쪽인지 알려 줘요("v1.1과 같은 키예요" 또는 "v1.1을 서명한 키가 아니에요").
- 서명 방식은 v1과 v2예요. minSdk가 29라서 기기는 v2만 봐요.

## dex를 dx로 만드는 이유

- v1.1의 `classes.dex`가 `javac --release 8`과 dx로 만든 것과 명령어 단위로 같았어요. 같은 길을 쓰면 달라진 것은 소스에서 고친 부분뿐이에요.
- dx는 Maven Central에서 받을 수 있어요. D8은 Maven Central에 없어서 구글 저장소에서 따로 받아야 해요.
- 래퍼에는 람다가 없어서 D8이 해 주는 변환이 필요 없어요. 람다가 섞이면 스모크 테스트의 API 검사에서 걸려요.
- `--dex d8`로 만든 APK도 같은 검사를 통과해요.

## 검사와 시험

빌드가 매번 하는 검사: zip 무결성, 정렬과 `resources.arsc` 무압축, 매니페스트(버전, 권한, 기능),
서명 검증 네 가지(apksig의 v2 경로와 v1 경로, jarsigner, 파이썬으로 따로 만든 v2 검증기),
dex를 풀었다가 다시 조립하기, dex 안의 브리지 메서드 여덟 개, APK 안의 `assets/www`가 `www`와 바이트 단위로 같은지, 스모크 테스트.

스모크 테스트는 따로도 돌릴 수 있어요.

```bash
android/test/run-tests.sh          # -v 를 붙이면 시험 이름과 래퍼가 쓰는 프레임워크 API 목록을 찍는다
```

- Robolectric이 진짜 안드로이드 프레임워크 코드(API 29, 30, 34)를 JVM에 올리고, APK에 들어가는 바로 그 `MainActivity` 클래스를 실행해요.
  시험 53개를 API마다 돌려요.
- APK에 실린 `assets/www` 파일을 하나씩 모두 요청해 봐요. 내용이 같은지, WebView가 알아보는 종류(MIME)로 나가는지 봐요.
  웹 앱에 새 확장자의 파일을 넣었는데 여기서 걸리면 `MainActivity.mimeOf`에 그 확장자를 더하세요.
- 그 앞에 래퍼가 쓰는 API가 API 29의 공개 API 목록에 모두 있는지 클래스 파일을 읽어서 확인해요.
  더 새 버전에만 있는 API나 숨은 API를 쓰면 여기서 걸려요.
- 진짜가 아닌 것: WebView 엔진(호출만 적어 두는 가짜), 카메라, MediaStore 제공자(`Fakes.Media`), 시스템 권한 창, 웹 페이지.
  그래서 "래퍼가 올바른 것을 부르는지"는 보지만 "기기가 그 호출에 어떻게 답하는지"는 보지 못해요.
- `androidx.test:monitor`는 Maven Central에 없어서 `test/shim`에 필요한 클래스만 적어 두었어요.

## 기기에서 확인할 것

PC에서는 확인할 수 없는 것들이에요.

1. 설치가 되는지. v1.1이 깔려 있으면 위 "서명 키"대로 해요.
2. 앱이 뜨고 사진 열기, 현상, 저장이 v1.1처럼 되는지.
3. 카메라 탭에서 권한 창이 뜨고, 허용하면 미리보기가 나오는지. 거절하면 안내가 나오는지.
4. 사진이 `Pictures/36cut`에, 동영상이 `Movies/36cut`에 생기고 갤러리에서 재생되는지. 소리가 들어가는지.
5. 카메라 화면에서 음량 키가 셔터로 듣고, 다른 화면에서는 음량이 바뀌는지.
6. 뒤로 키가 열린 시트를 닫고, 닫을 것이 없으면 앱을 떠나는지.
7. 녹화 중에 홈으로 나가면 녹화가 마무리되어 저장되는지. 돌아오면 카메라가 다시 켜지는지.
8. 종이 테마에서 막대 색과 막대 아이콘 색이 맞는지.

## 폴더

| 경로 | 내용 |
|---|---|
| `build-apk.sh` | 처음부터 끝까지 만드는 스크립트 |
| `AndroidManifest.xml`, `apktool.yml`, `res/` | 매니페스트, 버전, 아이콘 |
| `java/` | 래퍼 소스 |
| `tools/` | 도구 내려받기, dex 변환, 정렬, 서명, 검사 |
| `test/` | 스모크 테스트 |
| `keystore/`, `.cache/`, `work/` | 서명 키, 받은 도구, 중간 결과. 깃에 올라가지 않아요 |
