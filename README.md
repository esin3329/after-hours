# 폐장 후

![폐장 후](public/cover.jpg)

문 닫은 동백백화점에서 다섯 밤 동안 물건을 빼내는 1인칭 탈출 호러입니다. 혼자 또는 최대 네 명이 함께 합니다. 마네킹은 지켜보고, 미화원은 조용히 피하고, 동백이는 빛으로 밀어내야 합니다.

## 함께하기

첫 화면의 **함께하기**에서 방을 만들고 네 글자 코드나 초대 링크를 보냅니다.

- 할당량과 물건이 사람 수에 맞춰 늘고, 돈과 장비는 함께 씁니다.
- 한 사람이라도 마네킹을 보고 있으면 마네킹이 멈춥니다.
- 큰 물건은 동료가 곁에 있으면 빨리 옮깁니다.
- 부적이 없을 때 붙잡히면 머리만 남습니다. 동료가 승강기로 옮기면 되살아납니다.
- 마이크를 켠 사람끼리는 가까울수록 크게 들리고, 미화원도 그 소리를 듣습니다.
- 밤 도중에 들어온 사람은 다음 밤부터 합류합니다. 방장이 나가면 방이 닫힙니다.

## 실행

Node.js 24 기준입니다. 빌드 과정은 없습니다.

```sh
npm install
npm run dev      # http://localhost:8787
npm test
npm run deploy   # Cloudflare 로그인 필요, https://after-hours.qlqlf2226.workers.dev/
```

그림과 소리는 코드로 만들고, 진행 상황은 브라우저의 `localStorage`에 저장합니다. 글꼴은 Google Fonts의 OFL 글꼴에서 쓰는 글자만 추려 `public/shared/fonts/`에 둡니다. 화면 문구를 바꾸면 `npm run fonts`로 다시 추립니다. 주소 끝에 `?debug`를 붙이면 콘솔에서 `window.__game`으로 상태를 볼 수 있습니다.

## 구조

- `src/worker.js`: 방 서버. 방마다 Durable Object 하나가 자리를 배정하고 메시지를 전달합니다. `/health`로 상태를 확인합니다.
- `public/net.js`: 방 서버 연결과 WebRTC 음성
- `public/store.js`: 매장 생성, 충돌, 길 찾기
- `public/things.js`: 물건, 괴물, 동료의 모습
- `public/main.js`: 진행과 화면. 괴물, 물건, 시계는 방장의 브라우저가 계산합니다.
- `public/shared/three.min.js`: three.js 0.188 번들 (MIT, `three.LICENSE.txt`)

방장의 브라우저가 규칙을 계산하므로 아는 사람끼리 하는 게임에 맞습니다. 부정행위를 막는 장치는 없습니다. 음성은 참가자끼리 직접 연결하므로 서로의 IP 주소가 드러날 수 있고, 중계(TURN) 서버가 없어 일부 회사나 통신사 망에서는 음성만 연결되지 않을 수 있습니다.

메시지 형식을 바꾸면 `src/worker.js`와 `public/net.js`의 `VERSION`을 함께 올립니다.
