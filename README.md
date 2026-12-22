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

### 실험실
- 설정 › 실험실에서 플로팅 디스플레이를 켤 수 있습니다(기본값은 꺼짐).

## 요구 사항

- macOS (다른 OS는 확인하지 않았습니다)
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

## 구조

```
src/        Electron 앱 (main.js: 메인 프로세스, ui/: React 화면, editor.js: 텍스트 편집기)
mobile/     휴대폰 앱 (Expo)
shared/     데스크톱 화면과 휴대폰 앱이 같이 쓰는 코드 (카드 모양, 상태, 검색, 터미널 색)
plugin/     Claude Code 플러그인. --plugin-dir로 Claude에 붙어 카드를 만들고 옮긴다
  hook.js     메시지·질문·종료 때마다 카드를 만들고 상태를 맞춘다
  server.js   Claude가 카드를 고치는 MCP 도구(create_card, update_card)
  board.js    세션별 카드 파일 읽기·쓰기
scripts/    개발 실행 때 macOS 메뉴 막대 이름을 맞추는 스크립트
tests/      node:test 테스트
assets/     앱 아이콘
```

카드는 `~/Library/Application Support/Miller Code/boards/<세션 ID>.json`에 저장됩니다. 앱 화면, 훅, MCP 서버가 같은 파일을 읽고 씁니다.

## 개발

```sh
npm test        # 단위 테스트
npm run build   # src/editor.js를 build/editor.js로 묶는다 (npm start 때 자동 실행)
```

앱 안의 물음표 아이콘 → **새 버전으로 업데이트**를 누르면 고친 코드로 다시 켜집니다. `plugin/hook.js`는 이벤트마다 새로 읽히므로 바로 반영되고, `plugin/server.js`는 Claude를 다시 시작해야 반영됩니다.

## 라이선스

[MIT](LICENSE)
