---
name: mobile-web
description: 휴대폰 웹앱(mobile/)을 개발 서버로 띄우고, 사용자에게는 Miller Code의 웹 탭(휴대폰 크기)으로 열어 보여 주고, 직접 확인할 때는 데모 데이터로 휴대폰 크기 스크린샷을 찍는다. "모바일 웹앱 띄워줘", "앱 개발 화면 보고 싶어", "모바일 화면 확인", "웹앱 테스트" 같은 요청이나 mobile/ 화면을 고친 뒤에 쓴다.
---

# 모바일 웹앱 띄워서 확인하기

`mobile/`은 Expo 웹앱이다. 개발 서버(`__DEV__`)에서만 호스트 목록에 **데모**가 생기고(`mobile/src/demo.ts`),
열면 가짜 작업 공간·세션·카드로 모든 화면이 돈다. 진짜 호스트에 붙을 필요가 없다. 릴리스 빌드에는 데모가 없다.

## 1. 개발 서버 띄우기

```sh
cd mobile && BROWSER=none npx expo start --web --port 8099 < /dev/null
```

- 백그라운드로 띄우고, `curl -s -o /dev/null -w '%{http_code}' http://localhost:8099`가 200이 될 때까지 기다린다(처음 번들은 1분 가까이 걸린다).
- 사용자에게 보여 줄 때는 아래 2번처럼 웹 탭으로 연다.
- 고친 파일은 저장하면 바로 반영된다. `CI=1`을 붙이면 Metro가 파일을 지켜보지 않아 옛 번들이 계속 나가니 붙이지 않는다.

## 2. 사용자에게 보여 주기: 웹 탭으로 열기

사용자가 화면을 보고 싶다고 하면("앱 화면 보여 줘", "웹앱 띄워 줘") 주소를 알려 주는 대신 Miller Code에 웹 탭으로 연다.

- 도구 `mcp__plugin_miller-code_board__open_web_tab`을 `{ "url": "http://localhost:8099", "mobile": true }`로 부른다.
  - 이 터미널이 든 작업 공간에 휴대폰 크기(390 폭, 터치, 아이폰 UA)로 열린다. 같은 주소가 이미 열려 있으면 그 탭을 새로 불러온다.
  - 사용자가 다른 컴퓨터의 Miller Code로 이 터미널을 보고 있으면, Miller Code가 `localhost`를 이 컴퓨터의 Tailscale 이름으로 바꿔 연다. 그래서 개발 서버는 모든 주소에서 받아야 한다(`expo start`는 기본으로 그렇다). 릴레이로만 붙은 컴퓨터에서는 열리지 않으니 그때는 주소를 알려 준다.
  - 데스크톱 크기로 보여 줄 때는 `mobile`을 빼거나 false로 준다.
- 사용자는 탭 위 주소창, 새로고침, **휴대폰** 토글, 개발자 도구 버튼을 쓸 수 있다. 새 탭 메뉴의 **웹**으로 직접 열 수도 있다.
- 도구가 없다고 나오면(이 세션이 그 기능 전에 시작됨) 주소를 알려 주고, Claude를 다시 시작하면 생긴다고 말한다.
- 웹 탭을 연 뒤에는 개발 서버를 끄지 않는다. 사용자가 다 봤다고 하면 끈다.

## 3. 직접 확인하기: 화면 찍기

```sh
node .claude/skills/mobile-web/shot.js <출력.png> [단계...]
```

- 390×844 휴대폰 크기(2배율, 터치)로 `http://localhost:8099`를 열고 단계를 차례로 한 뒤 찍는다. `MOBILE_WEB_URL`로 주소를 바꿀 수 있다.
- 단계: `click:<보이는 글자>`, `fill:<placeholder>=<값>`, `wait:<ms>`, `scroll:<px>`, `shot:<파일.png>`(중간에 한 장 더), `full`(페이지 전체를 찍음).
- 데모의 대표 경로: `click:miller-code (데모)` → 세션 목록, `click:카드 상세에 추가 작업 넣기` → 보드, `click:추가 작업 버튼 만들기` → 완료 카드 상세.
- 콘솔 오류는 끝에 `errors:`로 찍힌다. 비어 있어야 한다.
- 출력은 스크래치 폴더에 두고 Read로 열어 본다.

예:

```sh
node .claude/skills/mobile-web/shot.js /tmp/card.png 'click:miller-code (데모)' 'click:카드 상세에 추가 작업 넣기' 'click:추가 작업 버튼 만들기' full
```

## 4. 끝나면

내가 확인하려고만 띄웠으면 개발 서버를 끈다: `pkill -f 'expo start --web --port 8099'`. 웹 탭으로 사용자에게 보여 주는 중이면 둔다.

## 주의

- 데모 데이터는 `mobile/src/demo.ts`에 있다. 새 화면이나 새 요청(`call(host, '...')`)을 만들면 데모의 `handlers`에도 넣어야 데모에서 열린다. 없는 요청은 "데모에서는 아직 안 되는 요청입니다" 오류로 보인다.
- 바꾼 데모 데이터는 새로고침하면 처음으로 돌아간다.
- `npm run build:web`(= `mobile/dist`)은 이 서버의 Miller Code가 tailnet으로 실제로 내려주는 웹앱이다. 확인용으로 빌드하지 말고, 꼭 빌드해 봐야 하면 `npx expo export --platform web --output-dir <스크래치 폴더>`로 다른 곳에 내보낸다.
- 실제 아이폰 Safari 동작(입력칸 확대, 키보드, 홈 화면 앱, 손맛)은 여기서 확인할 수 없다. 끝낼 때 그 점을 알린다.
- 브라우저: shot.js는 `playwright-core`를 찾아 쓴다(`PLAYWRIGHT_CORE`에 경로를 주거나, 저장소·`~/.npm/_npx`·`~/Apps/*/node_modules`에서 찾는다). 없으면 스크래치 폴더에 `npm i playwright-core`를 하고 `npx playwright-core install chromium-headless-shell`로 브라우저를 받은 뒤 `PLAYWRIGHT_CORE=<그 폴더>/node_modules/playwright-core`로 준다.
