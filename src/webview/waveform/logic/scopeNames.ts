import { varsInFile, type RunHierarchy } from './nextRun';

/**
 * The names of the scopes in the file with variables of their own: as many of the last names of
 * the path as tell a scope from the others. The work is proportional to the length of these names.
 */
export function uniqueScopeNames(hierarchy: RunHierarchy): ReadonlyMap<number, string> {
  const { scopes, vars } = hierarchy;
  const names = new Map<number, string>();
  /** `parts` is the name so far from its end, `top` its first scope; equal names have one `key`. */
  let open = [...new Set(varsInFile(hierarchy).map((index) => vars[index].scope))]
    .filter((scope) => scope !== -1)
    .map((scope) => ({ scope, top: scope, parts: [scopes[scope].name], key: scopes[scope].name }));
  while (open.length > 0) {
    const byKey = new Map<string, typeof open>();
    for (const naming of open) {
      const same = byKey.get(naming.key);
      if (same) {
        same.push(naming);
      } else {
        byKey.set(naming.key, [naming]);
      }
    }
    open = [];
    let number = 0;
    for (const same of byKey.values()) {
      number++;
      for (const { scope, top, parts } of same) {
        const { parent } = scopes[top];
        if (same.length === 1 || parent === -1) {
          names.set(scope, parts.reverse().join('.'));
        } else {
          const { name } = scopes[parent];
          parts.push(name);
          open.push({ scope, top: parent, parts, key: `${number} ${name}` });
        }
      }
    }
  }
  return names;
}
