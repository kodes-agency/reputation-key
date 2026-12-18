// Port of ESLint 10.11's core no-restricted-syntax (MIT, eslint/eslint
// lib/rules/no-restricted-syntax.js). Oxlint has no native rule for it, and it
// evaluates ESQuery selectors used as visitor keys, so the rule body is
// ESLint's. Served as local/no-restricted-syntax and the ui-pattern syntax rules.
export const noRestrictedSyntax = {
  meta: {
    type: 'suggestion',
    schema: {
      type: 'array',
      items: {
        oneOf: [
          { type: 'string' },
          {
            type: 'object',
            properties: { selector: { type: 'string' }, message: { type: 'string' } },
            required: ['selector'],
            additionalProperties: false,
          },
        ],
      },
      uniqueItems: true,
      minItems: 0,
    },
    messages: { restrictedSyntax: '{{message}}' },
  },
  create(context) {
    return context.options.reduce((result, item) => {
      const isString = typeof item === 'string'
      const selector = isString ? item : item.selector
      const message =
        !isString && item.message ? item.message : `Using '${selector}' is not allowed.`
      return Object.assign(result, {
        [selector](node) {
          context.report({ node, messageId: 'restrictedSyntax', data: { message } })
        },
      })
    }, {})
  },
}
