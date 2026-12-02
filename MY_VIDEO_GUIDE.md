# 대본으로 영상 만들기

코드 없이 대본만으로 MP4를 만듭니다. HyperFrames가 화면을 그리고, 무료 Edge TTS가 한국어·영어 내레이션을 붙입니다. API 키는 필요 없습니다.

기본 예시를 그대로 실행해도 짧은 한국어 영상이 나옵니다.

## 1. GitHub에서 실행

1. 이 저장소 페이지에서 위쪽 **Actions** 탭을 엽니다.
2. 왼쪽 목록에서 **Render Script Video**를 클릭합니다.
3. 오른쪽 **Run workflow**를 누릅니다.
4. 아래 입력을 고르거나, 그대로 두고 예시를 만듭니다.
5. 초록색 **Run workflow**로 실행합니다.
6. 목록에 나타난 실행을 엽니다. 노란 불이 꺼지고 초록 체크가 되면 끝난 것입니다.
7. 그 페이지 아래 **Artifacts**에서 `script-video`를 받아 MP4를 엽니다. 결과물은 14일 동안 받을 수 있습니다.

포크한 저장소에서 워크플로가 안 보이면, Actions 탭에서 워크플로 사용을 한 번 허용한 뒤 다시 엽니다.

첫 실행은 Chrome 설치와 프레임 렌더 때문에 몇 분에서 십여 분 걸립니다. 로그가 오래 멈춰 보여도 정상입니다.

### 입력

| 입력           | 무엇을 쓰나                                                    |
| -------------- | -------------------------------------------------------------- |
| `title`        | 화면 위 제목. 비워 두면 대본 파일의 제목을 씁니다.             |
| `script_text`  | 직접 붙여 넣는 대본. 비워 두면 `script_file`을 씁니다.         |
| `script_file`  | JSON 대본 경로. 기본값은 `my-videos/sample-script.json`입니다. |
| `aspect_ratio` | `9:16`은 쇼츠·릴스(1080×1920), `16:9`는 유튜브(1920×1080).     |
| `voice`        | 목소리. `none`이면 말 없이 자막만 나갑니다.                    |
| `quality`      | `draft`는 빠르고, `looks`는 글자가 더 선명합니다.              |

워크플로에서 고른 비율과 목소리는 대본 파일에 적힌 값보다 우선합니다.

### 붙여 넣는 대본

장면은 `|`로 나눕니다.

```text
첫 장면입니다 | 둘째 장면입니다 | 셋째 장면입니다
```

제목과 읽을 문장을 나누려면 `::`를 씁니다. 제목은 화면 가운데, 뒷문장은 아래 자막으로 나갑니다.

```text
대본만 있으면 돼요 :: 코드는 필요 없어요. 한 줄이 한 장면이 됩니다. | 목소리도 무료 :: 한국어와 영어를 바로 읽어요.
```

세 칸으로 나누면 가운데 작은 글과 아래 자막이 달라집니다.

```text
제목 :: 가운데 설명 :: 실제로 읽을 문장
```

`|`가 없으면 줄바꿈이 장면 구분입니다. 구분 기호가 없는 한 줄은 가운데 큰 글씨로만 나옵니다.

### 목소리

| 값                   | 소리                                            |
| -------------------- | ----------------------------------------------- |
| `ko-KR-SunHiNeural`  | 한국어 여성. 기본값.                            |
| `ko-KR-InJoonNeural` | 한국어 남성.                                    |
| `en-US-AriaNeural`   | 영어 여성.                                      |
| `en-US-GuyNeural`    | 영어 남성.                                      |
| `none`               | 음성 없음. 글자 수에 맞춰 장면 길이를 잡습니다. |

음성은 마이크로소프트 Edge TTS로 만듭니다. 키는 없어도 되고, 대본 문장은 그 서비스로 전송됩니다.

장면이 끝날 때마다 약 0.45초의 쉼이 들어가서, 자막이 말보다 먼저 잘리지 않습니다.

## 2. 대본 파일을 고쳐서 쓰기

`my-videos/sample-script.json`을 수정하고 커밋한 뒤, 워크플로를 기본값으로 실행하면 그 파일이 쓰입니다.

```json
{
  "title": "영상 제목",
  "theme": "midnight",
  "aspectRatio": "9:16",
  "voice": "ko-KR-SunHiNeural",
  "scenes": [
    {
      "heading": "큰 제목",
      "text": "가운데 짧은 설명",
      "narration": "실제로 읽어 줄 문장"
    }
  ]
}
```

- `heading`: 가운데 큰 글자
- `text`: 그 아래 짧은 설명. 없어도 됩니다.
- `narration`: 목소리와 아래 자막. 비우면 `text`, 그것도 없으면 `heading`을 읽습니다.
- `theme`: `midnight`, `aurora`, `ember` 중 하나

`narration`이 제목과 다르면 아래쪽에 자막 막대가 따로 나옵니다. 같으면 가운데 글만 보여서 같은 문장이 두 번 나오지 않습니다.

## 3. 내 컴퓨터에서

Node.js 22.19 이상과 FFmpeg가 필요합니다.

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install edge-tts
node scripts/build-script-video.mjs --render --output my-videos/.build/sample.mp4
```

가로 영상:

```bash
node scripts/build-script-video.mjs --aspect-ratio 16:9 --render --output my-videos/.build/sample-16x9.mp4
```

만든 MP4와 임시 프로젝트는 `my-videos/.build/`에 있으며 Git에 올라가지 않습니다. 영상은 Actions의 Artifacts로만 받아 가세요.

## 4. 실행이 실패하면

로그 맨 아래의 `실패:` 줄을 봅니다.

- `edge-tts is not installed` 또는 음성 생성 오류: 러너의 네트워크가 Edge TTS에 닿지 못한 것입니다. 워크플로를 한 번 더 실행합니다.
- `Script file not found`: `script_file` 경로를 확인합니다.
- 렌더 오류: Node가 22.19 이상인지, 로그에 Chrome 또는 FFmpeg 설치 실패가 있는지를 확인합니다.
