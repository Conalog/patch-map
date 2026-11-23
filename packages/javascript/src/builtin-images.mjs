export const builtinImageNames = Object.freeze(['object', 'device', 'loading', 'warning', 'wifi']);
const prefix = 'builtin:';
const references = new Map(builtinImageNames.map(name => [`${prefix}${name}`, name]));
const aliases = new Map(builtinImageNames.map(name => [name, `${prefix}${name}`]));

export const builtinImageAlias = name => aliases.get(name);
export const isBuiltinImage = reference => references.has(reference);
export const builtinImageName = reference => references.get(reference);
