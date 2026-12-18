// Port of ESLint 10.11's core no-restricted-imports (MIT, eslint/eslint
// lib/rules/no-restricted-imports.js), served as local/no-restricted-imports,
// local/queue-client-imports and the ui-pattern import rules.
//
// Oxlint has a native no-restricted-imports, but it reads options differently
// from ESLint: it treats a leading `#` in a group as a pattern where `ignore`
// (and so ESLint) reads a comment, it also checks dynamic import(), and it
// reports a side-effect import under importNames. This port keeps ESLint's
// behaviour: groups match through `ignore` 5.3.2, the version ESLint resolved.
//
// The schema is ESLint's, so a mistyped key fails the config. The options this
// repository does not use (regex, importNamePattern, allowImportNames,
// allowImportNamePattern) are accepted by the schema but throw in create():
// port them before using them, instead of having them ignored.
import ignore from 'ignore'

const stringArray = { type: 'array', items: { type: 'string' } }
const uniqueStrings = { ...stringArray, minItems: 1, uniqueItems: true }
const message = { type: 'string', minLength: 1 }
const allowTypeImports = { type: 'boolean' }

const arrayOfStringsOrObjects = {
  type: 'array',
  items: {
    anyOf: [
      { type: 'string' },
      {
        type: 'object',
        properties: {
          name: { type: 'string' },
          message,
          importNames: stringArray,
          allowImportNames: stringArray,
          allowTypeImports,
        },
        additionalProperties: false,
        required: ['name'],
        not: { required: ['importNames', 'allowImportNames'] },
      },
    ],
  },
  uniqueItems: true,
}

const arrayOfStringsOrObjectPatterns = {
  anyOf: [
    { type: 'array', items: { type: 'string' }, uniqueItems: true },
    {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          importNames: uniqueStrings,
          allowImportNames: uniqueStrings,
          group: uniqueStrings,
          regex: { type: 'string' },
          importNamePattern: { type: 'string' },
          allowImportNamePattern: { type: 'string' },
          message,
          caseSensitive: { type: 'boolean' },
          allowTypeImports,
        },
        additionalProperties: false,
        not: {
          anyOf: [
            { required: ['importNames', 'allowImportNames'] },
            { required: ['importNamePattern', 'allowImportNamePattern'] },
            { required: ['importNames', 'allowImportNamePattern'] },
            { required: ['importNamePattern', 'allowImportNames'] },
            { required: ['allowImportNames', 'allowImportNamePattern'] },
          ],
        },
        oneOf: [{ required: ['group'] }, { required: ['regex'] }],
      },
      uniqueItems: true,
    },
  ],
}

const SCHEMA = {
  anyOf: [
    arrayOfStringsOrObjects,
    {
      type: 'array',
      items: [
        {
          type: 'object',
          properties: {
            paths: arrayOfStringsOrObjects,
            patterns: arrayOfStringsOrObjectPatterns,
          },
          additionalProperties: false,
        },
      ],
      additionalItems: false,
    },
  ],
}

const MESSAGES = {
  path: "'{{importSource}}' import is restricted from being used.",
  pathWithCustomMessage:
    "'{{importSource}}' import is restricted from being used. {{customMessage}}",
  patterns: "'{{importSource}}' import is restricted from being used by a pattern.",
  patternWithCustomMessage:
    "'{{importSource}}' import is restricted from being used by a pattern. {{customMessage}}",
  patternAndImportName:
    "'{{importName}}' import from '{{importSource}}' is restricted from being used by a pattern.",
  patternAndImportNameWithCustomMessage:
    "'{{importName}}' import from '{{importSource}}' is restricted from being used by a pattern. {{customMessage}}",
  patternAndEverything:
    "* import is invalid because {{importNames}} from '{{importSource}}' {{isOrAre}} restricted from being used by a pattern.",
  patternAndEverythingWithCustomMessage:
    "* import is invalid because {{importNames}} from '{{importSource}}' {{isOrAre}} restricted from being used by a pattern. {{customMessage}}",
  everything:
    "* import is invalid because {{importNames}} from '{{importSource}}' {{isOrAre}} restricted.",
  everythingWithCustomMessage:
    "* import is invalid because {{importNames}} from '{{importSource}}' {{isOrAre}} restricted. {{customMessage}}",
  importName: "'{{importName}}' import from '{{importSource}}' is restricted.",
  importNameWithCustomMessage:
    "'{{importName}}' import from '{{importSource}}' is restricted. {{customMessage}}",
}

const NOT_PORTED = [
  'regex',
  'importNamePattern',
  'allowImportNames',
  'allowImportNamePattern',
]

const formatImportNames = (names) =>
  new Intl.ListFormat('en-US').format(names.map((name) => `'${name}'`))
const isOrAre = (names) => (names.length === 1 ? 'is' : 'are')
/** A message pair: without and with the configured message. */
const pick = ([plain, custom], customMessage) => (customMessage ? custom : plain)

/** Throws on a schema-valid option this port does not implement. */
function refuseNotPorted(entries, where) {
  for (const entry of entries) {
    if (typeof entry !== 'object') continue
    const key = NOT_PORTED.find((name) => Object.hasOwn(entry, name))
    if (key) {
      throw new Error(
        `no-restricted-imports port (eslint-rules/restricted-imports.mjs): ${where}.${key} is not implemented. Port it from ESLint before using it.`,
      )
    }
  }
}

function groupPaths(restrictedPaths) {
  const grouped = new Map()
  for (const entry of restrictedPaths) {
    const path = typeof entry === 'string' ? { name: entry } : entry
    grouped.set(path.name, [...(grouped.get(path.name) ?? []), path])
  }
  return grouped
}

/** ESLint's reading of the options: a paths list, or { paths, patterns }. */
function readOptions(options) {
  const first = options[0]
  const isPathsAndPatterns =
    typeof first === 'object' &&
    (Object.hasOwn(first, 'paths') || Object.hasOwn(first, 'patterns'))
  const restrictedPaths = (isPathsAndPatterns ? first.paths : options) ?? []
  let patterns = (isPathsAndPatterns ? first.patterns : []) ?? []
  if (patterns.length > 0 && typeof patterns[0] === 'string')
    patterns = [{ group: patterns }]
  refuseNotPorted(restrictedPaths, 'paths[]')
  refuseNotPorted(patterns, 'patterns[]')
  const groups = patterns.map((pattern) => ({
    ...pattern,
    matcher: ignore({ allowRelativePaths: true, ignorecase: !pattern.caseSensitive }).add(
      pattern.group,
    ),
  }))
  return { paths: groupPaths(restrictedPaths), groups }
}

const isTypeOnlyImport = (node) =>
  node.importKind === 'type' ||
  (node.specifiers?.length > 0 && node.specifiers.every((s) => s.importKind === 'type'))
const isTypeOnlyExport = (node) =>
  node.exportKind === 'type' ||
  (node.specifiers?.length > 0 && node.specifiers.every((s) => s.exportKind === 'type'))
const isTypeOnlySpecifier = (specifier) =>
  specifier?.importKind === 'type' || specifier?.exportKind === 'type'

/** Whether allowTypeImports exempts the whole declaration. */
function isExemptTypeImport(allow, node) {
  if (!allow) return false
  if (node.type === 'ImportDeclaration' || node.type === 'TSImportEqualsDeclaration') {
    return isTypeOnlyImport(node)
  }
  if (node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') {
    return isTypeOnlyExport(node)
  }
  return false
}

const exportName = (node) => (node.type === 'Identifier' ? node.name : node.value)

function specifierName(specifier) {
  if (specifier.type === 'ImportDefaultSpecifier') return 'default'
  if (specifier.type === 'ImportNamespaceSpecifier') return '*'
  if (specifier.imported) return exportName(specifier.imported)
  return specifier.local ? exportName(specifier.local) : undefined
}

/** Imported or re-exported names, each with the specifiers that bring it in. */
function importNamesOf(node, sourceCode) {
  const importNames = new Map()
  if (node.type === 'ExportAllDeclaration') {
    importNames.set('*', [{ loc: sourceCode.getFirstToken(node, 1).loc }])
    return importNames
  }
  for (const specifier of node.specifiers ?? []) {
    const name = specifierName(specifier)
    if (typeof name !== 'string') continue
    importNames.set(name, [
      ...(importNames.get(name) ?? []),
      { loc: specifier.loc, specifier },
    ])
  }
  return importNames
}

/**
 * One restriction (a path entry or a pattern group) applied to one import.
 * `ids` names the messages: the path and pattern forms differ only in them.
 */
function reportRestriction(context, node, restriction, request, ids) {
  const { importSource, importNames } = request
  const {
    customMessage,
    importNames: restricted,
    allowTypeImports: allowTypes,
  } = restriction
  if (isExemptTypeImport(allowTypes, node)) return
  if (!restricted) {
    context.report({
      node,
      messageId: pick(ids.whole, customMessage),
      data: { importSource, customMessage },
    })
    return
  }
  importNames.forEach((specifiers, importName) => {
    if (importName === '*') {
      context.report({
        node,
        messageId: pick(ids.everything, customMessage),
        loc: specifiers[0].loc,
        data: {
          importSource,
          importNames: formatImportNames(restricted),
          isOrAre: isOrAre(restricted),
          customMessage,
        },
      })
      return
    }
    if (!restricted.includes(importName)) return
    for (const specifier of specifiers) {
      if (allowTypes && isTypeOnlySpecifier(specifier.specifier)) continue
      context.report({
        node,
        messageId: pick(ids.name, customMessage),
        loc: specifier.loc,
        data: { importSource, customMessage, importName },
      })
    }
  })
}

const PATH_IDS = {
  whole: ['path', 'pathWithCustomMessage'],
  everything: ['everything', 'everythingWithCustomMessage'],
  name: ['importName', 'importNameWithCustomMessage'],
}
const PATTERN_IDS = {
  whole: ['patterns', 'patternWithCustomMessage'],
  everything: ['patternAndEverything', 'patternAndEverythingWithCustomMessage'],
  name: ['patternAndImportName', 'patternAndImportNameWithCustomMessage'],
}

export const noRestrictedImports = {
  meta: { type: 'suggestion', schema: SCHEMA, messages: MESSAGES },
  create(context) {
    const { paths, groups } = readOptions(
      Array.isArray(context.options) ? context.options : [],
    )
    if (paths.size === 0 && groups.length === 0) return {}

    function check(node, importSource, importNames) {
      const request = { importSource, importNames }
      for (const entry of paths.get(importSource) ?? []) {
        const restriction = { ...entry, customMessage: entry.message }
        reportRestriction(context, node, restriction, request, PATH_IDS)
      }
      for (const group of groups) {
        if (!group.matcher.ignores(importSource)) continue
        const restriction = { ...group, customMessage: group.message }
        reportRestriction(context, node, restriction, request, PATTERN_IDS)
      }
    }
    const checkNode = (node) =>
      check(node, node.source.value.trim(), importNamesOf(node, context.sourceCode))

    return {
      ImportDeclaration: checkNode,
      ExportNamedDeclaration(node) {
        if (node.source) checkNode(node)
      },
      ExportAllDeclaration: checkNode,
      TSImportEqualsDeclaration(node) {
        if (node.moduleReference.type !== 'TSExternalModuleReference') return
        check(node, node.moduleReference.expression.value, new Map())
      },
    }
  },
}
