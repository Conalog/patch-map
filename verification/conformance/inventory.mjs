import { readFile, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import ts from 'typescript';

/** The preserved Pixi declaration contract requires its original source checkout. */
export function inventoryLegacyPublicApi(root) {
  const config = ts.readConfigFile(resolve(root, 'packages/javascript/tsconfig.json'), ts.sys.readFile);
  if (config.error) throw new Error('Legacy Pixi inventory requires a source checkout with packages/javascript/tsconfig.json');
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, resolve(root, 'packages/javascript'));
  return inventoryModule(root, 'packages/javascript/src/index.ts', parsed.options, 'api', 'packages/javascript/src/');
}

/** Read each typed entry in the current package's public export graph. */
export function inventoryPublicApi(root = process.cwd()) {
  const packagePath = 'packages/javascript';
  const manifest = JSON.parse(readFileSync(resolve(root, packagePath, 'package.json'), 'utf8'));
  const options = {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext, strict: true, skipLibCheck: true};
  return Object.entries(manifest.exports).flatMap(([subpath, entry]) => {
    if (typeof entry?.types !== 'string') return [];
    const name = subpath === '.' ? 'root' : subpath.slice(2);
    return inventoryModule(root, `${packagePath}/${entry.types.replace(/^\.\//u, '')}`, options,
      `api.${name}`, `${packagePath}/types/`).map(value => ({entrypoint: subpath, ...value}));
  }).sort((left, right) => left.id.localeCompare(right.id));
}

function inventoryModule(root, entryPath, options, prefix, sourceDirectory) {
  const entry = resolve(root, entryPath);
  const program = ts.createProgram([entry], options);
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(entry);
  const module = source && checker.getSymbolAtLocation(source);
  if (!module) throw new Error('Public entry module not found');
  const entries = [];
  for (const exported of checker.getExportsOfModule(module)) {
    const symbol = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
    const declaration = symbol.valueDeclaration ?? symbol.declarations?.[0];
    if (!declaration) throw new Error(`Missing declaration: ${exported.name}`);
    const hasType = Boolean(symbol.flags & (ts.SymbolFlags.Interface | ts.SymbolFlags.TypeAlias | ts.SymbolFlags.Class));
    const hasValue = Boolean(symbol.valueDeclaration);
    const facets = hasValue
      ? [{ suffix: '', type: checker.getTypeOfSymbolAtLocation(symbol, declaration) },
        ...(hasType ? [{ suffix: '.type', type: checker.getDeclaredTypeOfSymbol(symbol) }] : [])]
      : [{ suffix: '', type: checker.getDeclaredTypeOfSymbol(symbol) }];
    const origin = relative(root, declaration.getSourceFile().fileName).split('\\').join('/');
    if (!origin.startsWith(sourceDirectory)) continue;
    // TypeScript emits absolute import paths for some inferred external shapes.
    // Keep the fingerprint independent of checkout location.
    const portable = (value) => value.split('\\').join('/').replaceAll(`${resolve(root).split('\\').join('/')}/`, '');
    const describe = (value) => portable(checker.typeToString(value, declaration, ts.TypeFormatFlags.NoTruncation));
    for (const { suffix, type } of facets) {
      const symbolPrefix = `${prefix}.${exported.name}${suffix}`;
      const variants = type.isUnion() ? type.types.map(describe).sort() : [];
      entries.push({ id: symbolPrefix, export: exported.name, source: origin,
        kind: ts.SyntaxKind[declaration.kind], shape: describe(type), variants,
        constructors: checker.getSignaturesOfType(type, ts.SignatureKind.Construct).map((signature) => portable(checker.signatureToString(signature, declaration, ts.TypeFormatFlags.NoTruncation))) });
      for (const member of checker.getPropertiesOfType(type)) {
        if (member.declarations?.some((node) => ts.getCombinedModifierFlags(node) &
          (ts.ModifierFlags.Private | ts.ModifierFlags.Protected))) continue;
        const at = member.valueDeclaration ?? member.declarations?.[0] ?? declaration;
        const memberSource = relative(root, at.getSourceFile().fileName).split('\\').join('/');
        if (!memberSource.startsWith(sourceDirectory)) continue;
        const memberType = checker.getTypeOfSymbolAtLocation(member, at);
        entries.push({ id: `${symbolPrefix}.${member.name}`, export: exported.name, member: member.name,
          source: memberSource,
          optional: Boolean(member.flags & ts.SymbolFlags.Optional), shape: describe(memberType) });
      }
    }
  }
  return entries.sort((left, right) => left.id.localeCompare(right.id));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const {values: args} = parseArgs({options:{'legacy-root':{type:'string'},write:{type:'boolean'}}});
  if (!args['legacy-root']) {
    if (args.write) throw new Error('--write requires --legacy-root PATH for the preserved Pixi inventory');
    console.log(JSON.stringify(inventoryPublicApi(), null, 2));
  } else {
    const root = resolve(args['legacy-root']);
    const path = resolve(root, 'conformance/public-api.json');
    const inventory = inventoryLegacyPublicApi(root);
    if (args.write) {
      await writeFile(path, `${JSON.stringify(inventory, null, 2)}\n`);
      console.log(`Recorded ${inventory.length} public declaration entries`);
    } else {
      const saved = JSON.parse(await readFile(path, 'utf8'));
      if (JSON.stringify(saved) !== JSON.stringify(inventory)) throw new Error('Public API inventory drift: review declarations and update inventory');
      console.log(`Legacy Pixi API inventory verified: ${inventory.length} entries`);
    }
  }
}
