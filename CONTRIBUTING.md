# Orbit Hub 공통 개발 기준

## 원본과 실행 환경

- 브라우저 코드는 frontend/src의 TypeScript에서 수정합니다. 화면별 진입 순서는 web/*.html, 공통 로직은 frontend/src/shared, 화면 스타일은 web/styles에 둡니다.
- web/scripts/*.js와 web/sw.js는 생성 파일입니다. TypeScript 원본과 재빌드 결과를 함께 커밋합니다. web/vendor는 외부 라이브러리이며 일괄 정렬에서 제외합니다.
- Python 진입점은 web/web.py, 서버 기능은 web/orbit, 수집기는 collector, NAS 작업과 업데이트는 agent에서 관리합니다.
- NAS에서 Node.js나 개발 도구를 실행할 필요가 없도록 배포합니다. 서버가 삽입하는 자리표시자와 스크립트 실행 순서를 보존합니다.

## 작성 규칙

- UTF-8과 LF를 사용합니다. TypeScript, HTML, CSS는 두 칸, Python은 네 칸으로 들여씁니다. 줄 길이는 100자를 기준으로 합니다. 긴 URL, SVG 경로, 문자열은 의미를 보존합니다.
- 함수는 50줄, 파일은 300줄을 넘을 때 책임을 나눌 수 있는지 검토합니다. 100줄을 넘는 함수는 CI에서 검사합니다. TypeScript는 주석과 빈 줄을 제외합니다. 한 가지 역할을 하는 함수는 분량만으로 쪼개지 않습니다.
- TypeScript는 camelCase, Python은 snake_case, 타입은 PascalCase, 공통 상수는 UPPER_SNAKE_CASE를 사용합니다. 시간과 용량은 단위를 명시합니다.
- API와 저장 데이터는 타입을 먼저 정하고 외부 입력은 런타임에도 검증합니다. 예외는 처리할 수 있는 경계에서 잡고 사용자에게 비밀 정보가 노출되지 않도록 합니다.
- 중복된 규칙은 공통 모듈로 추출합니다. 권한, 잠금, 단위 변환과 같은 주의점은 이유를 한국어 주석으로 남깁니다.
- 브라우저의 클래식 스크립트는 전역 범위를 공유합니다. 한 파일에서 사용되지 않는 것처럼 보이는 이름도 HTML, 동적 이벤트 및 다른 스크립트의 참조를 확인합니다.

## 변경과 검증

개발 PC에서 Python 3.12, Node.js 22.12 이상을 사용합니다. 프로젝트 루트에서 실행합니다.

```sh
python -m pip install ruff==0.14.10
python -m ruff format .
python -m ruff check .
python .github/check_functions.py
cd frontend
npm ci
npm run format
npm run build
npm run check
```

- 커밋 전 변경 범위를 검토합니다. 전역 변수와 HTML 공백에 영향을 주는 자동 수정은 브라우저에서 확인합니다.
- 로그인, 소유자와 일반 계정 권한, 라이트·다크 테마, 모바일 및 동작 줄이기를 변경 범위에 따라 검증합니다. DB나 업데이터 변경은 별도 데이터로 이관과 복구를 확인합니다.
- 릴리스는 CHANGELOG.md, VERSION, web/VERSION을 일치시키고 GitHub 검사 및 구버전 업데이터 서명 검증 후 공개합니다. 실제 계정 설정, 백업, 개인 키는 커밋하거나 배포하지 않습니다.
