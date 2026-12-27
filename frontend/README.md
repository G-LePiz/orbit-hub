# Orbit Hub 프론트엔드

개발 PC에서 Node.js 22.12 이상과 npm을 사용합니다. 이 폴더에서 다음 명령을 실행하세요.

```sh
npm ci
npm run format
npm run typecheck
npm run build
npm run check
```

- src/home은 대시보드, src/login은 인증, src/shared는 두 화면이 공유하는 코드입니다. src/sw.ts는 서비스 워커이며 src/offline.ts는 DB 연결 대기 화면입니다.
- 브라우저 코드의 원본은 src 아래의 TypeScript입니다. web/scripts 및 web/sw.js는 생성 파일입니다. 수정 후 빌드하고 원본과 생성 파일을 함께 커밋하세요.
- build.mjs는 Vite의 transformWithEsbuild로 각 파일을 ES2020 클래식 스크립트로 변환합니다. 서버가 HTML에 선언된 순서로 조립하므로 전역 함수 이름과 설정 자리표시자를 유지하세요. 런타임 import와 export는 지원하지 않습니다.
- 로그인, 대시보드, 장애 안내, 워커의 타입 검사 범위는 각각 독립적입니다. 로그인은 암시적 any를 금지하고 워커와 장애 안내는 strict 검사를 합니다. 대시보드는 기존 동적 DOM 및 데이터 처리 코드에 암시적 타입을 일부 허용합니다.
- npm run check는 ESLint와 Prettier 검사, 타입 검사, 템플릿 누락, JavaScript 구문, 커밋된 결과와 재빌드 결과의 일치를 검사합니다. GitHub Actions와 release.py에서 같은 검사를 수행합니다.
- NAS 및 배포 ZIP에는 프론트엔드 빌드 도구나 node_modules가 필요하지 않습니다.

공통 규칙과 Python 검사 절차는 [공통 개발 기준](../CONTRIBUTING.md)을 참고하세요.
