# FastTranslate

[English](../../README.md) · [日本語](README.ja.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · **한국어** · [Español](README.es.md) · [Français](README.fr.md) · [Deutsch](README.de.md) · [Português (Brasil)](README.pt-BR.md)

내 API 키로 사용하는, 빠르고 안전한 Chrome 실시간 웹페이지 번역.

**Claude**, **OpenAI**, 그리고 모든 **OpenAI 호환 API**(Ollama, LM Studio, OpenRouter 등)를 지원합니다.

<a href="https://chromewebstore.google.com/detail/kondihaplkgdhidpgaaejhndikbaejbo"><img src="../assets/chrome-web-store-badge.png" alt="Available in the Chrome Web Store" height="58"></a>

<img src="../../store/images/en/01-translate.png" alt="FastTranslate" width="720">

## 설치

1. [Chrome 웹 스토어](https://chromewebstore.google.com/detail/kondihaplkgdhidpgaaejhndikbaejbo)에서 설치합니다.
2. 확장 프로그램 설정에서 API 키(또는 로컬 LLM URL)를 등록하고 **Test**를 누릅니다.

수동 설치: [Releases](https://github.com/tattsun/fasttranslate/releases)에서 zip을 내려받아 압축을 풀고, `chrome://extensions`에서 **개발자 모드**를 켠 뒤 **압축해제된 확장 프로그램을 로드합니다**로 폴더를 선택합니다.

## 사용법

- **Alt+A** — 페이지 번역 / 원문 보기
- **Alt+S** — 선택한 텍스트 번역
- **Alt+Shift+S** — 선택한 텍스트를 번역문으로 바꾸기(입력란에서도 사용 가능)
- 툴바 팝업에서 언어, 엔진, 표시 방식(바꾸기 / 원문 병기)을 전환할 수 있습니다.
- 설정 → **번역 맞춤설정** — 어조나 분야를 지정하고, 용어의 번역을 고정(또는 번역하지 않도록)할 수 있습니다.
- 설정 → **사용량** — 모델별 토큰 수와 예상 비용을 이 기기에서만 집계해 보여 줍니다.

## 엔진

| 엔진 | 기본 모델 |
| --- | --- |
| Claude | `claude-haiku-5-5` |
| OpenAI | `gpt-6-luna` |
| OpenAI 호환 / 로컬 | 자유롭게 지정(예: Ollama `http://localhost:11434/v1`) |

Ollama는 `OLLAMA_ORIGINS='chrome-extension://*' ollama serve`로 실행하세요.

## 보안

- API 키는 기기에 암호화되어 저장되며, 선택한 제공업체에만 전송됩니다.
- 번역하는 페이지에서 화면에 보이는 텍스트만 전송합니다. URL, 쿠키, 원격 측정 데이터는 보내지 않습니다.
- 페이지 번역 시 입력란, 코드, 편집 가능한 영역은 건너뛰며, 번역은 일반 텍스트로 삽입됩니다.
- [개인정보처리방침(영문)](../../PRIVACY.md)

## 개발

```bash
npm ci
npm test            # 단위 테스트
npm run test:e2e    # Chromium에 확장 프로그램을 로드해 모의 API로 E2E 테스트
npm run build       # → dist/
```

릴리스: `v1.2.3` 같은 태그를 push하면 CI가 테스트, zip 패키징, GitHub Release 생성까지 수행합니다.
