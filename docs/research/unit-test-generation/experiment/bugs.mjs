// Faults planted in packages/core/src/utils/search.ts. Each breaks one rule that
// docs/rest.md states.
export const bugs = [
  {
    id: 'larger-includes-equal',
    rule: 'larger: is strictly larger',
    find: 'email.size > term.bytes',
    replace: 'email.size >= term.bytes',
  },
  {
    id: 'mb-is-1000-kb',
    rule: '1 mb is 1024 kb',
    find: 'mb: 1024 * 1024',
    replace: 'mb: 1000 * 1024',
  },
  {
    id: 'to-ignores-cc',
    rule: 'to: matches To and Cc',
    find: 'addressIncludes(email.to, term.text) || addressIncludes(email.cc, term.text)',
    replace: 'addressIncludes(email.to, term.text)',
  },
  {
    id: 'after-excludes-midnight',
    rule: 'after: includes the start of the day',
    find: '.getTime() >= term.time',
    replace: '.getTime() > term.time',
  },
  {
    id: 'quoted-text-not-negated',
    rule: 'a leading - negates any term, quoted text included',
    find: "const negated = minus === '-'",
    replace: "const negated = minus === '-' && (!quoted || !!operator)",
  },
  {
    id: 'impossible-date-rolls-over',
    rule: 'before:2026-02-30 is plain text',
    find: `  // Date rolls 2026-02-30 over to March instead of rejecting it.
  const valid = !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value)`,
    replace: '  const valid = !Number.isNaN(date.getTime())',
  },
  {
    id: 'size-unit-case-sensitive',
    rule: 'size units are case-insensitive',
    find: '.exec(value.toLowerCase())',
    replace: '.exec(value)',
  },
  {
    id: 'open-quote-splits',
    rule: 'a missing closing quote extends to the end',
    find: '"([^"]*)(?:"|$)',
    replace: '"([^"]*)"',
  },
]

export const plant = (source, selected) =>
  selected.reduce((text, { id, find, replace }) => {
    if (text.split(find).length !== 2) throw Error(`${id} no longer matches search.ts exactly once`)
    return text.replace(find, () => replace)
  }, source)
