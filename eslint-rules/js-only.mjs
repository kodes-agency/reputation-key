// Rules ESLint ran that Oxlint's native rules do not cover on JavaScript files.
//
// - no-dupe-args and no-octal (ESLint core, MIT): Oxlint has neither. In a
//   module both are parse errors already, so they only matter for a future
//   sloppy-mode script.
// - ban-ts-comment, no-this-alias and triple-slash-reference (typescript-eslint
//   8.70, MIT): typescript-eslint applied them to every file, but Oxlint's
//   typescript/* versions skip .js, .mjs and .cjs. oxlint.config.ts enables
//   no-this-alias and triple-slash-reference for JavaScript files only;
//   TypeScript files keep the native rules. ban-ts-comment runs on every file,
//   because the native rule measures a description in UTF-8 bytes, so
//   a two-character description such as `éé` (four bytes) passed it.
//   Options and defaults are typescript-eslint's; the editor-only suggestion
//   on `@ts-ignore` is left out.

const LINEBREAK = /\r\n|[\r\n\u2028\u2029]/u

export const noOctal = {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { noOctal: 'Octal literals should not be used.' },
  },
  create(context) {
    return {
      Literal(node) {
        if (typeof node.value === 'number' && /^0[0-9]/u.test(node.raw)) {
          context.report({ node, messageId: 'noOctal' })
        }
      },
    }
  },
}

export const noDupeArgs = {
  meta: {
    type: 'problem',
    schema: [],
    messages: { unexpected: "Duplicate param '{{name}}'." },
  },
  create(context) {
    function check(node) {
      const seen = new Set()
      const reported = new Set()
      for (const param of node.params) {
        if (param.type !== 'Identifier') continue
        if (seen.has(param.name) && !reported.has(param.name)) {
          reported.add(param.name)
          context.report({ node, messageId: 'unexpected', data: { name: param.name } })
        }
        seen.add(param.name)
      }
    }
    return { FunctionDeclaration: check, FunctionExpression: check }
  },
}

// ─── ban-ts-comment ─────────────────────────────────────────────────────────
const directiveConfig = {
  oneOf: [
    { type: 'boolean', default: true },
    { type: 'string', enum: ['allow-with-description'] },
    {
      type: 'object',
      additionalProperties: false,
      properties: { descriptionFormat: { type: 'string' } },
    },
  ],
}
const BAN_TS_COMMENT_DEFAULTS = {
  minimumDescriptionLength: 3,
  'ts-check': false,
  'ts-expect-error': 'allow-with-description',
  'ts-ignore': true,
  'ts-nocheck': true,
}
// TypeScript's own pragma and comment-directive patterns, as typescript-eslint copies them.
const PRAGMA = /^\/\/\/?\s*@ts-(?<directive>check|nocheck)(?<description>.*)$/
const DIRECTIVE_LINE = /^\/*\s*@ts-(?<directive>expect-error|ignore)(?<description>.*)/
const DIRECTIVE_BLOCK =
  /^\s*(?:\/|\*)*\s*@ts-(?<directive>expect-error|ignore)(?<description>.*)/

const graphemes = new Intl.Segmenter()
// typescript-eslint's getStringLength: graphemes, which equal code units for ASCII.
const isAscii = (text) => [...text].every((char) => char.charCodeAt(0) <= 0x7f)
const stringLength = (text) =>
  isAscii(text) ? text.length : [...graphemes.segment(text)].length

function findDirective(comment) {
  if (comment.type === 'Line') {
    return (
      PRAGMA.exec(`//${comment.value}`)?.groups ??
      DIRECTIVE_LINE.exec(comment.value)?.groups
    )
  }
  const lines = comment.value.split(LINEBREAK)
  return DIRECTIVE_BLOCK.exec(lines[lines.length - 1])?.groups
}

/** A ts-nocheck after the first statement does nothing, so it is not reported. */
const isLateNocheck = (directive, firstStatement, comment) =>
  directive === 'nocheck' &&
  firstStatement !== undefined &&
  firstStatement.loc.start.line <= comment.loc.start.line

function checkDescription(context, comment, match, options) {
  const fullDirective = `ts-${match.directive}`
  const option = options[fullDirective]
  const format = typeof option === 'object' ? option.descriptionFormat : undefined
  if (option !== 'allow-with-description' && !format) return
  const { minimumDescriptionLength } = options
  if (stringLength(match.description.trim()) < minimumDescriptionLength) {
    context.report({
      loc: comment.loc,
      messageId: 'tsDirectiveCommentRequiresDescription',
      data: { directive: match.directive, minimumDescriptionLength },
    })
  } else if (format && !new RegExp(format).test(match.description)) {
    context.report({
      loc: comment.loc,
      messageId: 'tsDirectiveCommentDescriptionNotMatchPattern',
      data: { directive: match.directive, format },
    })
  }
}

export const banTsComment = {
  meta: {
    type: 'problem',
    schema: [
      {
        type: 'object',
        additionalProperties: false,
        properties: {
          minimumDescriptionLength: { type: 'number' },
          'ts-check': directiveConfig,
          'ts-expect-error': directiveConfig,
          'ts-ignore': directiveConfig,
          'ts-nocheck': directiveConfig,
        },
      },
    ],
    messages: {
      tsDirectiveComment:
        'Do not use "@ts-{{directive}}" because it alters compilation errors.',
      tsDirectiveCommentDescriptionNotMatchPattern:
        'The description for the "@ts-{{directive}}" directive must match the {{format}} format.',
      tsDirectiveCommentRequiresDescription:
        'Include a description after the "@ts-{{directive}}" directive to explain why the @ts-{{directive}} is necessary. The description must be {{minimumDescriptionLength}} characters or longer.',
      tsIgnoreInsteadOfExpectError:
        'Use "@ts-expect-error" instead of "@ts-ignore", as "@ts-ignore" will do nothing if the following line is error-free.',
    },
  },
  create(context) {
    const options = { ...BAN_TS_COMMENT_DEFAULTS, ...context.options[0] }
    return {
      Program(node) {
        const firstStatement = node.body.at(0)
        for (const comment of context.sourceCode.getAllComments()) {
          const match = findDirective(comment)
          if (!match || isLateNocheck(match.directive, firstStatement, comment)) continue
          if (options[`ts-${match.directive}`] === true) {
            const ignore = match.directive === 'ignore'
            context.report({
              loc: comment.loc,
              messageId: ignore ? 'tsIgnoreInsteadOfExpectError' : 'tsDirectiveComment',
              data: { directive: match.directive },
            })
          }
          checkDescription(context, comment, match, options)
        }
      },
    }
  },
}

// ─── no-this-alias ──────────────────────────────────────────────────────────
export const noThisAlias = {
  meta: {
    type: 'suggestion',
    schema: [
      {
        type: 'object',
        additionalProperties: false,
        properties: {
          allowDestructuring: { type: 'boolean' },
          allowedNames: { type: 'array', items: { type: 'string' } },
        },
      },
    ],
    messages: {
      thisAssignment: "Unexpected aliasing of 'this' to local variable.",
      thisDestructure: "Unexpected aliasing of members of 'this' to local variables.",
    },
  },
  create(context) {
    const { allowDestructuring = true, allowedNames = [] } = context.options[0] ?? {}
    return {
      "VariableDeclarator[init.type='ThisExpression'], AssignmentExpression[right.type='ThisExpression']"(
        node,
      ) {
        const id = node.type === 'VariableDeclarator' ? node.id : node.left
        const isIdentifier = id.type === 'Identifier'
        if (allowDestructuring && !isIdentifier) return
        if (isIdentifier && allowedNames.includes(id.name)) return
        context.report({
          node: id,
          messageId: isIdentifier ? 'thisAssignment' : 'thisDestructure',
        })
      },
    }
  },
}

// ─── triple-slash-reference ─────────────────────────────────────────────────
const REFERENCE = /^\/\s*<reference\s*(types|path|lib)\s*=\s*["|'](.*)["|']/
const alwaysNever = (extra = []) => ({
  type: 'string',
  enum: ['always', 'never', ...extra],
})

/** Line comments before the first token: where TypeScript reads references. */
function leadingLineComments(sourceCode, program) {
  const first = sourceCode.getFirstToken(program)
  const end = first ? first.range[0] : Infinity
  return sourceCode
    .getAllComments()
    .filter((comment) => comment.type === 'Line' && comment.range[1] <= end)
}

export const tripleSlashReference = {
  meta: {
    type: 'suggestion',
    schema: [
      {
        type: 'object',
        additionalProperties: false,
        properties: {
          lib: alwaysNever(),
          path: alwaysNever(),
          types: alwaysNever(['prefer-import']),
        },
      },
    ],
    messages: {
      tripleSlashReference:
        'Do not use a triple slash reference for {{module}}, use `import` style instead.',
    },
  },
  create(context) {
    const {
      lib = 'always',
      path = 'never',
      types = 'prefer-import',
    } = context.options[0] ?? {}
    const never = {
      lib: lib === 'never',
      path: path === 'never',
      types: types === 'never',
    }
    const references = []
    const report = (comment, module) =>
      context.report({
        loc: comment.loc,
        messageId: 'tripleSlashReference',
        data: { module },
      })
    return {
      Program(node) {
        if (lib === 'always' && path === 'always' && types === 'always') return
        for (const comment of leadingLineComments(context.sourceCode, node)) {
          const [, kind, module] = REFERENCE.exec(comment.value) ?? []
          if (!kind) continue
          if (never[kind]) report(comment, module)
          else if (kind === 'types' && types === 'prefer-import')
            references.push({ comment, module })
        }
      },
      ImportDeclaration(node) {
        for (const reference of references) {
          if (reference.module === node.source.value)
            report(reference.comment, reference.module)
        }
      },
    }
  },
}
