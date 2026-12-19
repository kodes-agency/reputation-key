// `x as unknown as T` and `<T><unknown>x` tell the compiler to stop checking:
// the first cast erases the type, the second invents one, and a wrong shape
// then fails at runtime instead of in the build. Fix the types (a guard, a
// schema, a wider parameter, one typed helper). A cast a trust boundary truly
// needs, such as a branded constructor, carries
// `// eslint-disable-next-line local/no-restricted-syntax -- <reason>`.
//
// A selector for `local/no-restricted-syntax`, listed in every override of
// oxlint.config.ts that sets that rule: an override replaces the rule's options
// for the files it matches, so one selector in an override of its own would be
// lost wherever a later override (ambient reads in routes and contexts, the wall
// clock in domain code) sets the rule again. scripts/ci/double-cast-selector.test.ts runs it.
export const DOUBLE_CAST_SELECTOR =
  ":matches(TSAsExpression, TSTypeAssertion) > :matches(TSAsExpression, TSTypeAssertion).expression[typeAnnotation.type='TSUnknownKeyword']"

export const DOUBLE_CAST = {
  selector: DOUBLE_CAST_SELECTOR,
  message:
    'Double cast through `unknown` erases the type check. Fix the types (a guard, a schema, a wider parameter); if a trust boundary truly needs it, add `// eslint-disable-next-line local/no-restricted-syntax -- <reason>`.',
}
