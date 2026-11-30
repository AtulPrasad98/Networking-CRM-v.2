import js from '@eslint/js';

export default [
  { ignores: ['node_modules/**', 'coverage/**'] },
  js.configs.recommended,
  {
    files: ['assets/js/**/*.js', 'eslint.config.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: {
        window: 'readonly', document: 'readonly', localStorage: 'readonly',
        sessionStorage: 'readonly', crypto: 'readonly', fetch: 'readonly',
        AbortSignal: 'readonly', TextDecoder: 'readonly', Blob: 'readonly',
        URL: 'readonly', navigator: 'readonly', confirm: 'readonly',
        history: 'readonly', location: 'readonly', setTimeout: 'readonly',
        clearTimeout: 'readonly', CustomEvent: 'readonly', console: 'readonly'
      }
    },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      eqeqeq: ['error', 'smart'],
      'no-var': 'error',
      'prefer-const': 'error'
    }
  }
];
