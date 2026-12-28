<p align="center">
  <img src="assets/icon.png" width="128" alt="Miller Code 아이콘">
</p>

<h1 align="center">Miller Code</h1>

<p align="center">작업 폴더 하나에서 터미널과 Claude Code를 여러 개 띄우고,<br>Claude에게 맡긴 일을 칸반 카드로 따라가는 데스크톱 앱</p>

---

## 무엇을 하나

Claude Code에 여러 일을 맡기다 보면 어느 일이 끝났고 어느 일이 내 대답을 기다리는지 놓치기 쉽습니다. Miller Code는 Claude에게 보내는 메시지마다 카드를 만들어 **대기 → 작업 중 → 결정 필요 → 완료** 순서로 옮기므로, 보드만 보면 지금 무엇을 해야 하는지 알 수 있습니다.

### 작업 보드
- Claude에게 보낸 메시지마다 카드가 생기고, Claude가 일하는 동안 상태가 자동으로 바뀝니다.
- Claude가 질문하면 카드가 **결정 필요**로 옮겨집니다. 카드 상세 창에서 선택지를 누르거나 직접 답을 적으면 됩니다(Shift+Enter 줄바꿈, Enter 보내기).
- 카드마다 `#1`, `#2` 번호가 붙습니다. 터미널에서 `#3 예`처럼 번호를 붙여 답하면 그 카드로 정확히 연결됩니다.
- 왼쪽 세션 목록에 세션마다 결정을 기다리거나 새로 끝난 카드 수가 표시되고, 그런 세션은 강조되어 맨 위에 올라옵니다.

### 터미널과 탭
- 탭 `+` 버튼으로 터미널, Claude, 텍스트 중 하나를 엽니다(⌘T는 Claude).
- 작업 폴더를 다시 열면 열어 두었던 탭과 Claude 대화가 그대로 돌아옵니다.
- 탭 이름과 Claude 세션 이름은 항상 같습니다. 탭을 오른쪽 클릭해 이름을 바꿀 수 있습니다.
- 하단 바에 CPU와 메모리 사용량이 나옵니다.

### 파일과 편집기
- 오른쪽 사이드바 **파일** 탭은 VS Code와 비슷한 파일 트리입니다. 오른쪽 클릭으로 새 파일·새 폴더, 복제, 경로 복사, Finder에서 보기, 이름 변경, 휴지통으로 삭제를 할 수 있습니다.
- 파일을 누르면 텍스트 탭에서 열립니다. 마크다운은 소스 편집기와 리치 편집기를 오갈 수 있습니다.
- ⌘S로 저장합니다. 새 문서는 처음 저장할 때 이름과 위치를 고릅니다.

### Git
- 오른쪽 사이드바 **Git** 탭에서 변경 내역, 커밋, 푸시, 풀, 페치, 브랜치 전환·생성, 그래프와 로그를 다룹니다.

### 원격: 다른 컴퓨터와 휴대폰
작업 공간 단위로 다른 기기에 엽니다. 두 길이 있습니다. [Tailscale](https://tailscale.com)로 같은 계정에 로그인한 기기가 바로 붙거나, Tailscale이 없는 기기는 내 VPS에 띄운 [릴레이](#릴레이-tailscale-없는-기기)를 거쳐 붙습니다.

- **여는 쪽**: 작업 공간을 오른쪽 클릭해 **원격 공유**를 켜고, 설정 › 원격 › **Tailscale로 원격 접속**을 켭니다. 처음 한 번 `tailscale serve --bg 6780`으로 tailnet에 엽니다(Linux에서 sudo 없이 하려면 먼저 `sudo tailscale set --operator=$USER`). 443 포트를 다른 서비스(Funnel 등)가 쓰고 있으면 설정 › 원격의 **https 포트**를 8443으로 바꾸고 `tailscale serve --bg --https 8443 6780`으로 엽니다(헤드리스 서버는 `miller-server https-port 8443`). Funnel이 켜진 포트에는 열지 않습니다. 공유하지 않은 작업 공간은 보이지 않습니다.
- **다른 컴퓨터의 Miller Code**: 작업 공간 `+` › **다른 컴퓨터의 작업 공간…**에서 tailnet 기기를 고르거나 주소를 적습니다. 그 컴퓨터의 터미널·Claude·보드·파일·Git을 내 것처럼 씁니다. 끊기면 흐리게 표시되고 다시 붙습니다.
- **휴대폰**: `https://<그 컴퓨터>.ts.net`을 열거나, Tailscale이 없으면 [웹앱](https://minseoi.github.io/miller-code)을 열고 연결 코드를 붙여 넣습니다. 홈 화면에 추가하면 앱처럼 뜹니다. 설정에서 다른 컴퓨터를 더 추가하면 첫 화면에 컴퓨터마다 공유한 작업 공간이 나옵니다.
- **복사본 모드**: 다른 컴퓨터의 작업 공간을 오른쪽 클릭해 **이 컴퓨터에 복사본 두기**를 켜면, 그 파일을 `~/Miller/<호스트>/<폴더>`에 받아 두고 호스트에서 바뀔 때마다 맞춥니다(1초 안쪽). Claude와 터미널은 그대로 그 컴퓨터에서 돌고, 이 컴퓨터에서는 **복사본에서 터미널 열기**로 데스크톱 앱 같은 것을 띄워 봅니다. 방향은 호스트 → 이 컴퓨터 한쪽뿐이라 복사본에서 고친 파일은 호스트의 것으로 돌아갑니다. Git이 다루는 파일만 옮기므로 `.gitignore`에 든 `node_modules`나 `build`는 이 컴퓨터에서 따로 설치하고 빌드합니다. `.git`은 옮기지 않으니 커밋은 호스트에서 합니다. 16MB보다 큰 파일은 옮기지 않습니다. 사이드바의 ⇣ 표시가 상태(맞음·맞추는 중·끊김)를 보여 줍니다.
- 터미널 크기는 마지막으로 입력한 기기를 따릅니다. 다른 기기의 크기로 보일 때는 탭 위에 **내 화면 크기로 복원** 버튼이 나옵니다.
- 원격 터미널에 붙여 넣은 이미지(휴대폰은 **이미지** 버튼)는 그 컴퓨터로 올라가고 경로가 입력됩니다.
- 앱을 끄면 공유한 작업 공간의 터미널도 함께 닫힙니다. 늘 켜 둘 컴퓨터는 아래 헤드리스 서버를 쓰세요.

### 실험실
- 설정 › 실험실에서 플로팅 디스플레이를 켤 수 있습니다(기본값은 꺼짐).

## 요구 사항

- macOS 또는 Linux (Linux는 node-pty를 빌드하므로 `python3`, `make`, `g++`가 필요합니다)
- Node.js 22 이상
- [Claude Code](https://docs.claude.com/en/docs/claude-code) CLI (`claude` 명령)
- 터미널 글꼴로 [MesloLGS NF](https://github.com/romkatv/powerlevel10k#fonts)를 권장합니다. 없으면 Menlo로 표시됩니다.

## 실행

```sh
git clone https://github.com/minseoi/miller-code.git
cd miller-code
npm install
npm start
```

Finder에서 `miller-code.command`를 더블클릭해도 실행됩니다. 처음이면 `npm install`부터 진행합니다.

Claude는 기본으로 `claude --dangerously-skip-permissions`로 실행됩니다. 실행할 프로그램은 설정(⌘,) › 에이전트에서 바꿀 수 있습니다.

## 헤드리스 서버

창 없이 서버에서 돌리고, 다른 컴퓨터의 Miller Code나 휴대폰으로 붙어 씁니다. 같은 데이터 폴더로 앱과 서버를 동시에 켤 수는 없습니다.

```sh
npm run build:mobile                 # 휴대폰 웹앱을 만든다 (처음 한 번, mobile에서 npm install 필요)
node src/server.js share ~/work/app  # 열 작업 공간 (unshare, list)
node src/server.js start             # 127.0.0.1:6780에서 기다린다
tailscale serve --bg 6780            # tailnet에 https로 연다
node src/server.js service           # Linux: systemd 사용자 서비스로 등록하고 켠다
loginctl enable-linger $USER         # 로그인하지 않아도 서비스가 돌게 한다
```

서버를 멈춰도 터미널은 계속 돌고, 다시 켜면 그대로 붙습니다. 컴퓨터를 다시 켜면 공유한 작업 공간의 Claude 대화를 이어서 엽니다. `MILLER_CODE_DATA`로 데이터 폴더, `MILLER_CODE_PORT`로 포트를 바꿉니다.

## 릴레이: Tailscale 없는 기기

회사 PC나 VPN을 켜기 싫은 휴대폰처럼 Tailscale이 없는 기기는 내 VPS의 릴레이를 거쳐 붙습니다. 릴레이는 기기와 호스트를 이어 줄 뿐이고, 내용은 기기와 호스트가 종단 간 암호화해 릴레이(와 VPS 업체)는 읽지 못합니다. 남이 쓸 수 없는 나만의 릴레이입니다.

**1. VPS에 릴레이 띄우기** (도메인의 DNS가 VPS를 가리켜야 합니다). 릴레이 이미지는 GitHub Actions가 `ghcr.io/minseoi/miller-code-relay`에 올려 두므로, VPS에는 파일 두 개만 있으면 됩니다.

```sh
ssh vps
mkdir miller-relay && cd miller-relay
curl -fsSLO https://raw.githubusercontent.com/minseoi/miller-code/main/relay/docker-compose.yml
echo "MILLER_RELAY_DOMAIN=relay.example.com" > .env
docker compose pull && docker compose up -d     # Caddy가 HTTPS 인증서를 자동으로 받는다
docker compose exec relay node server.js secret # 컴퓨터에 넣을 주소와 비밀값
```

비밀값은 릴레이가 처음 켤 때 만들어 볼륨에 둡니다. 로그에는 남기지 않으니 위 마지막 명령으로 언제든 다시 봅니다. 직접 정하려면 `.env`에 `MILLER_RELAY_SECRET=`(16자 이상)을 적습니다.

새 버전은 같은 `docker compose pull && docker compose up -d`로 받습니다. 직접 빌드하려면 `docker build -t ghcr.io/minseoi/miller-code-relay relay/`.

**VPS 없이 Tailscale Funnel로 띄우기**: 늘 켜 두는 집 서버가 있으면 그 서버에서 릴레이를 돌리고 Funnel(인터넷 공개)로 열어도 됩니다. Funnel은 443·8443·10000 포트만 쓸 수 있으니, 비어 있는 포트를 고릅니다(Miller Code를 tailnet에 연 포트에는 Funnel을 켜지 마세요).

```sh
cd relay && npm install
PORT=7790 MILLER_RELAY_BIND=127.0.0.1 MILLER_RELAY_DATA=~/.config/miller-relay MILLER_RELAY_DOMAIN=<기기>.ts.net:10000 node server.js   # systemd 사용자 서비스로 두면 좋다
tailscale funnel --bg --https 10000 http://127.0.0.1:7790
MILLER_RELAY_DATA=~/.config/miller-relay node server.js secret   # 주소와 비밀값
```

**2. 호스트를 릴레이에 붙이기**: 데스크톱 앱은 설정 › 원격 › 릴레이에 위에서 본 주소와 비밀값을 넣습니다. 헤드리스 서버는 `miller-server relay https://relay.example.com`.

**3. 기기 연결**: 설정 › 원격 › **연결 코드 만들기** › **복사**(헤드리스 서버는 `miller-server pair`). 코드를 메신저나 메모로 기기에 옮겨서
- 휴대폰: [웹앱](https://minseoi.github.io/miller-code)을 열고 설정 › 컴퓨터에 붙여 넣습니다.
- 다른 컴퓨터의 Miller Code: 작업 공간 `+` › **다른 컴퓨터의 작업 공간…**에 붙여 넣습니다.

연결 코드는 10분 동안 한 번만 쓸 수 있고, 새 기기가 연결되면 알림이 뜹니다. 연결한 기기는 설정 › 원격에서 보고 **연결 끊기**합니다(`miller-server devices`, `miller-server revoke <기기>`). 끊은 기기는 바로 끊기고 다시 붙지 못합니다.

연결된 기기가 Tailscale에도 닿으면 Tailscale로 바로 붙고, 2.5초 안에 안 되면 릴레이로 붙습니다.

**보안**
- 연결 코드에 호스트 공개키가 들어 있어, 기기는 그 키를 가진 호스트하고만 이야기합니다. 릴레이가 해킹되어도 내용을 보거나 끼어들 수 없고, 연결을 끊는 것만 할 수 있습니다.
- 암호: X25519(기기 임시 키 × 호스트 고정·임시 키) → HKDF-SHA512 → 방향별 XSalsa20-Poly1305, 메시지 번호로 재전송을 막습니다. 호스트도 연결마다 임시 키를 섞어, 호스트 키가 나중에 새어도 지난 대화는 풀리지 않습니다. 기기는 Ed25519 서명으로 자신을 밝힙니다(shared/e2ee.js).
- 릴레이에는 호스트가 허락한 기기 토큰의 해시만 있고, 모르는 기기는 호스트에 닿기 전에 끊깁니다. 호스트로 붙으려면 비밀값과 호스트 키 증명이 필요합니다.
- 휴대폰 웹앱은 기기 키를 브라우저 저장소에 둡니다. 휴대폰을 잃어버리면 연결을 끊으세요.
- 웹앱은 GitHub Pages에 공개되어 있지만 데이터 없는 빈 앱입니다. 누가 열어도 연결 코드 없이는 아무 컴퓨터에도 붙지 못합니다.

**휴대폰 웹앱(PWA)**: `main`에 `mobile/`이 바뀌면 GitHub Actions가 빌드해 https://minseoi.github.io/miller-code 에 올립니다(저장소 Settings › Pages › Source를 **GitHub Actions**로 한 번 정해 둡니다). 홈 화면에 추가하면 주소창 없이 뜨고, 앱 파일은 캐시해 두어 바로 열립니다. 헤드리스 서버나 데스크톱 앱도 tailnet 주소에서 같은 웹앱을 내려줍니다.

## 구조

```
src/        Electron 앱 (main.js: 메인 프로세스, ui/: React 화면, editor.js: 텍스트 편집기)
  core.js     Electron 없이 도는 핵심(터미널, 세션, 보드, 파일, Git). 앱과 헤드리스 서버가 같이 쓴다
  hosting.js  공유한 작업 공간을 원격 기기에 여는 쪽. remote.js가 전송과 Tailscale 인증을 맡는다
  hosts.js    다른 컴퓨터의 작업 공간에 붙는 쪽
  sync.js     복사본 모드의 호스트 쪽(파일 목록, 내용, 변경 알림)
  mirror.js   복사본 모드의 이 컴퓨터 쪽(받아 두고 따라 맞춘다)
  updater.js  설치판의 새 버전 확인(GitHub Releases)
  server.js   헤드리스 서버 (miller-server)
  relay-host.js  릴레이에 붙어 기기 연결을 받는 쪽(연결 코드, 기기 목록)
relay/      릴레이 서버 (VPS에 Docker로 띄운다. 이미지는 Actions가 ghcr.io에 올린다)
mobile/     휴대폰 웹앱 (Expo, PWA. Actions가 GitHub Pages에 올린다)
shared/     데스크톱 화면과 휴대폰 앱이 같이 쓰는 코드 (카드 모양, 상태, 검색, 터미널 색, 종단 간 암호화)
plugin/     Claude Code 플러그인. --plugin-dir로 Claude에 붙어 카드를 만들고 옮긴다
  hook.js     메시지·질문·종료 때마다 카드를 만들고 상태를 맞춘다
  server.js   Claude가 카드를 고치는 MCP 도구(create_card, update_card)
  board.js    세션별 카드 파일 읽기·쓰기
scripts/    개발 실행 때 macOS 메뉴 막대 이름을 맞추는 스크립트
tests/      node:test 테스트
assets/     앱 아이콘
```

카드는 `~/Library/Application Support/Miller Code/boards/<세션 ID>.json`(Linux는 `~/.config/Miller Code/boards/`)에 저장됩니다. 앱 화면, 훅, MCP 서버가 같은 파일을 읽고 씁니다.

## 개발

```sh
npm test        # 단위 테스트
npm run build   # src/editor.js를 build/editor.js로 묶는다 (npm start 때 자동 실행)
```

휴대폰 웹앱 화면은 `cd mobile && npm run web`으로 띄워 브라우저에서 봅니다. 개발 서버에서만 호스트 목록에 **데모**가 생기고, 열면 가짜 작업 공간·세션·카드로 모든 화면을 볼 수 있습니다(`mobile/src/demo.ts`, 바꾼 내용은 새로고침하면 처음으로 돌아갑니다). 릴리스 빌드에는 들어가지 않습니다.

소스로 실행한 앱(`npm start`)은 물음표 아이콘 → **새 버전으로 업데이트**를 누르면 고친 코드로 다시 켜집니다. `plugin/hook.js`는 이벤트마다 새로 읽히므로 바로 반영되고, `plugin/server.js`는 Claude를 다시 시작해야 반영됩니다.

## 설치판 릴리스

버전 태그를 올리면 GitHub Actions(`.github/workflows/desktop-release.yml`)가 Windows·macOS·Linux 설치 파일을 빌드해 [Releases](https://github.com/minseoi/miller-code/releases)에 올립니다.

```sh
npm version patch            # package.json 버전을 올리고 v0.1.1 같은 태그를 만든다
git push --follow-tags       # 태그가 올라가면 빌드가 돈다
```

| OS | 설치 파일 | 새 버전이 나오면 |
|---|---|---|
| Windows | `Miller-Code-windows-<버전>-setup.exe` | 뒤에서 받아 두고, 물음표 아이콘 › **설치하고 다시 켜기** |
| Linux | `Miller-Code-linux-<버전>-x86_64.AppImage` | 위와 같음 |
| macOS | `Miller-Code-mac-<버전>-arm64.dmg` (인텔은 `-x64`) | 알림만 뜨고, **내려받기**가 릴리스 페이지를 연다 |

- 서명하지 않은 앱이라 처음 열 때 경고가 뜹니다. Windows는 SmartScreen에서 **추가 정보 › 실행**, macOS는 시스템 설정 › 개인정보 보호 및 보안에서 **그래도 열기**를 누릅니다. macOS 자동 업데이트에는 Apple 개발자 인증서가 필요해 지금은 알리기만 합니다.
- 업데이트를 설치할 때는 실행 중인 터미널이 닫힙니다(Claude 세션은 다시 열면 이어집니다).
- 설치판은 휴대폰 웹앱을 내려주지 않습니다. 휴대폰은 [웹앱](https://minseoi.github.io/miller-code)을 씁니다.
- 이 컴퓨터에서 확인할 때: `npx electron-builder --linux --publish never` → `dist/`

## 라이선스

[MIT](LICENSE)
