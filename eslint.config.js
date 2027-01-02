import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'
import { readFileSync } from 'node:fs'

const sizeExceptions = JSON.parse(
  readFileSync(new URL('./scripts/size-exceptions.json', import.meta.url), 'utf8'),
)
const sizeExceptionSources = sizeExceptions
  .map((entry) => entry.path)
  .filter((path) => /^(?:apps|packages|scripts|e2e)\//.test(path) && /\.(?:ts|tsx|mjs)$/.test(path))

// Later blocks replace `no-restricted-imports` of earlier ones, so each block repeats every pattern that holds there.
const NO_HERMES = {
  regex: '(^|/)hermes(?:$|/(?!index\\.ts$))',
  message: 'Use the Hermes adapter entry (hermes/index.ts).',
}
const NO_AI_SDK = {
  regex: '^@ai-sdk/',
  message:
    'Only apps/server/src/runtimes/score/providers/ knows the providers (RT-runtime.md 4.2).',
}
const NO_AI = {
  regex: '^ai(?:$|/)',
  message: "Score doesn't use the `ai` package (RT-runtime.md 4.2).",
}

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      'playwright-report/**',
      'test-results/**',
      'docs/design/**',
      // What Gradle writes; the Android app has a build of its own.
      'apps/android/**/build/**',
      'apps/android/**/.gradle/**',
      // Mermaid as its makers publish it; a test compares its bytes.
      'apps/android/app/src/main/assets/mermaid-*.min.js',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx,js,mjs}'],
    languageOptions: { globals: { ...globals.node } },
    rules: { 'no-restricted-imports': ['error', { patterns: [NO_AI_SDK, NO_AI] }] },
  },
  {
    files: [
      'apps/**/*.{ts,tsx,mjs,js}',
      'packages/**/*.{ts,tsx,mjs,js}',
      'scripts/**/*.{ts,tsx,mjs,js}',
      'e2e/**/*.{ts,tsx,mjs,js}',
    ],
    rules: {
      'max-lines': ['error', { max: 450, skipBlankLines: false, skipComments: false }],
    },
  },
  {
    files: sizeExceptionSources,
    rules: { 'max-lines': 'off' },
  },
  {
    // The service worker and offline page are plain scripts served from public/.
    files: ['apps/web/public/*.js'],
    languageOptions: { globals: { ...globals.serviceworker, ...globals.browser } },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  {
    files: ['apps/server/src/**/*.ts'],
    ignores: ['apps/server/src/hermes/**'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [NO_HERMES, NO_AI_SDK, NO_AI] }],
    },
  },
  {
    // The rule above doesn't see `import()`.
    files: ['apps/server/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'ImportExpression[source.value=/^(?:@ai-sdk\\u002F|ai(?:$|\\u002F))/]',
          message: 'Import the provider packages by name, in runtimes/score/providers/ only.',
        },
      ],
    },
  },
  {
    files: ['apps/server/src/runtimes/score/providers/**/*.ts'],
    rules: { 'no-restricted-imports': ['error', { patterns: [NO_HERMES, NO_AI] }] },
  },
  {
    // Their tests show what the bare packages do.
    files: ['apps/server/test/score/providers/**/*.ts'],
    rules: { 'no-restricted-imports': ['error', { patterns: [NO_AI] }] },
  },
  {
    // The front end may only talk to the server through the API contract.
    files: ['apps/web/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@score/server', '**/apps/server/**'],
              message: 'Use the API contract (@score/contract) instead.',
            },
            NO_AI_SDK,
            NO_AI,
          ],
        },
      ],
      // Undefined on plain-HTTP LAN origins (secure contexts only); it broke every action in remote mode.
      'no-restricted-properties': [
        'error',
        { object: 'crypto', property: 'randomUUID', message: 'Use newId() from data/ids.ts.' },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: "MemberExpression[property.name='randomUUID']",
          message: 'Use newId() from data/ids.ts (crypto.randomUUID needs HTTPS).',
        },
        {
          selector: "MemberExpression[object.name='navigator'][property.name='clipboard']",
          message: 'Use copyText() from data/clipboard.ts (navigator.clipboard needs HTTPS).',
        },
      ],
    },
  },
  {
    files: ['apps/web/src/data/ids.test.ts', 'apps/web/src/data/clipboard.test.ts'],
    rules: { 'no-restricted-properties': 'off', 'no-restricted-syntax': 'off' },
  },
)
