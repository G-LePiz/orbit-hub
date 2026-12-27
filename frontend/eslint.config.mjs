import js from '@eslint/js'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['node_modules/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      eqeqeq: ['error', 'always', { null: 'ignore' }],
    },
  },
  {
    files: ['src/**/*.ts'],
    languageOptions: { sourceType: 'script' },
    rules: {
      // 화면 초기화용 즉시 실행 함수와 내부 함수도 검사합니다.
      'max-lines-per-function': [
        'error',
        { max: 100, skipComments: true, skipBlankLines: true, IIFEs: true },
      ],
      // 각 HTML 템플릿이 여러 클래식 스크립트를 한 스코프에서 실행합니다.
      '@typescript-eslint/no-unused-vars': [
        'error',
        { vars: 'local', argsIgnorePattern: '^_', caughtErrors: 'none' },
      ],
    },
  },
  {
    // 다른 파일에서 값을 갱신하는 대시보드 전역 변수는 단일 파일 검사로 판별할 수 없습니다.
    files: ['src/home/**/*.ts'],
    rules: { 'prefer-const': 'off' },
  },
  {
    files: ['*.mjs'],
    languageOptions: { globals: { process: 'readonly', URL: 'readonly', console: 'readonly' } },
  },
)
