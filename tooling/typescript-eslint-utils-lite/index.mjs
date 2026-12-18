// The part of @typescript-eslint/utils that @tanstack/eslint-plugin-query uses
// at run time: AST_NODE_TYPES, TSESTree.AST_NODE_TYPES and
// ESLintUtils.RuleCreator. The real package also loads its ESLint class
// wrappers, which require `eslint`, and lint runs on Oxlint without it.
// package.json links it in through pnpm.overrides for that plugin only.
// applyDefault and deepMerge are copied from typescript-eslint 8.70.0 (MIT).
// A new plugin release that imports anything else fails to load, loudly.

/** Every AST node type is its own name, as in the real enum. */
export const AST_NODE_TYPES = new Proxy({}, { get: (_, name) => name })

export const TSESTree = { AST_NODE_TYPES }

const isObjectNotArray = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const mergeValue = (first, second, key) => {
  if (!(key in second)) return first[key]
  if (!(key in first)) return second[key]
  return isObjectNotArray(first[key]) && isObjectNotArray(second[key])
    ? deepMerge(first[key], second[key])
    : second[key]
}

/** A new object: `second`'s properties over `first`'s, objects merged deeply. */
function deepMerge(first = {}, second = {}) {
  const keys = new Set([...Object.keys(first), ...Object.keys(second)])
  return Object.fromEntries([...keys].map((key) => [key, mergeValue(first, second, key)]))
}

/** The rule's default options with the configured ones laid over them. */
function applyDefault(defaultOptions, userOptions) {
  // Options are JSON, so a JSON round trip is the clone upstream takes with structuredClone.
  const options = JSON.parse(JSON.stringify(defaultOptions))
  if (userOptions == null) return options
  return options.map((option, index) => {
    const userOption = userOptions[index]
    if (userOption === undefined) return option
    return isObjectNotArray(userOption) && isObjectNotArray(option)
      ? deepMerge(option, userOption)
      : userOption
  })
}

function RuleCreator(urlCreator) {
  return ({ meta, name, create, defaultOptions }) => {
    const resolvedDefaultOptions = meta.defaultOptions ?? defaultOptions ?? []
    return {
      create: (context) =>
        create(context, applyDefault(resolvedDefaultOptions, context.options)),
      defaultOptions,
      meta: { ...meta, docs: { ...meta.docs, url: urlCreator(name) } },
      name,
    }
  }
}

export const ESLintUtils = { RuleCreator }
