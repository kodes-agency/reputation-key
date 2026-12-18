import { RuleTester } from 'oxlint/plugins-dev'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, it } from 'vitest'

const { default: plugin } = await import(
  pathToFileURL(resolve('eslint-rules/test-quality.mjs')).href
)

RuleTester.describe = describe
RuleTester.it = it

const focus = ['it', 'concurrent', 'only'].join('.')
const disabled = ['test', 'skip'].join('.')
const broadError = ['toThrow', '()'].join('')
const rejects = ['rejects', 'toBeDefined()'].join('.')
const fence = 'src/shared/reply/ai-reply-template-catalogue.test.ts'
const fenced = `${['it', 'runIf'].join('.')}(ready)('case', () => {})`

describe('test quality lint gate', () => {
  new RuleTester().run('checks', plugin.rules.checks, {
    valid: [
      {
        name: 'keeps a precise failure assertion and an explicit success assertion',
        code: "expect(run()).toThrow('unavailable'); expect(ok).not.toThrow()",
        filename: 'src/example.test.ts',
      },
      { name: 'keeps the registered runtime fence count', code: fenced, filename: fence },
    ],
    invalid: [
      'src/example.test.ts',
      'scripts/ci/example.test.ts',
      'server/example.test.ts',
      'services/example.test.ts',
      '.storybook/example.stories.tsx',
      'e2e/example.metrics.ts',
    ]
      .flatMap((filename) =>
        [
          `${focus}('case', () => {})`,
          `${disabled}('case', () => {})`,
          `expect(run()).${broadError}`,
          `await expect(run()).${rejects}`,
        ].map((code) => ({
          name: `rejects ${code} in ${filename}`,
          code,
          filename,
          errors: [{ messageId: 'quality' }],
        })),
      )
      .concat({
        name: 'rejects an extra skip beyond the registered runtime fence count',
        code: `${fenced}\n${fenced}`,
        filename: fence,
        errors: [{ messageId: 'quality' }],
      }),
  })
})
