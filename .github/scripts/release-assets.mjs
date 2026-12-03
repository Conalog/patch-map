import { createRequire } from 'node:module';

const require = createRequire(new URL('../../verification/package.json', import.meta.url));
const ts = require('typescript');

export const assetCatalogPath = 'verification/assets/catalog.mjs';
export const assetPreparationPath = 'verification/assets/prepare.mjs';

function requireCatalog(condition) {
  if (!condition) throw new Error('Unsupported shared asset catalog declaration');
}

function catalogRows(value) {
  if (ts.isArrayLiteralExpression(value)) return value.elements;
  const expression = value.expression;
  requireCatalog(ts.isCallExpression(value) && ts.isPropertyAccessExpression(expression));
  if (expression.expression.getText() === 'Object' && expression.name.text === 'freeze') {
    requireCatalog(value.arguments.length === 1);
    return catalogRows(value.arguments[0]);
  }
  const step = value.getText().slice(expression.expression.getText().length).replace(/\s+/gu, '');
  requireCatalog(step === '.sort((a,b)=>a.name.localeCompare(b.name))' ||
    step === '.map((asset)=>Object.freeze({...asset,targets:Object.freeze(asset.targets)}))');
  return catalogRows(expression.expression);
}

function field(object, name) {
  requireCatalog(ts.isObjectLiteralExpression(object) && object.properties.every(ts.isPropertyAssignment));
  return object.properties.find(property =>
    (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) && property.name.text === name)?.initializer;
}

function catalogString(value, variable, name) {
  if (ts.isStringLiteralLike(value)) return value.text;
  requireCatalog(ts.isTemplateExpression(value));
  let result = value.head.text;
  for (const { expression, literal } of value.templateSpans) {
    const key = expression.getText();
    requireCatalog(key === 'ASSET_PACKAGES.flutter' || key === variable);
    result += (key === 'ASSET_PACKAGES.flutter' ? 'packages/flutter' : name) + literal.text;
  }
  return result;
}

// Read the immutable data declaration without executing code from release history.
export function flutterAssetTargets(source) {
  const module = ts.createSourceFile(assetCatalogPath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const declaration = module.statements.filter(ts.isVariableStatement).flatMap(statement =>
    [...statement.declarationList.declarations]).find(({ name }) => ts.isIdentifier(name) && name.text === 'ASSET_CATALOG');
  requireCatalog(declaration?.initializer);
  const targets = new Map();

  function add(row, variable, name) {
    const target = field(field(row, 'targets'), 'flutter');
    if (target === undefined) return;
    const path = catalogString(target, variable, name);
    requireCatalog(!targets.has(path));
    targets.set(path, catalogString(field(row, 'name'), variable, name));
  }

  for (const row of catalogRows(declaration.initializer)) {
    if (!ts.isSpreadElement(row)) {
      add(row);
      continue;
    }
    const call = row.expression;
    const mapper = call.arguments?.[0];
    requireCatalog(ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression) &&
      call.expression.name.text === 'map' && ts.isArrayLiteralExpression(call.expression.expression) &&
      call.arguments.length === 1 && ts.isArrowFunction(mapper) && mapper.parameters.length === 1 &&
      ts.isIdentifier(mapper.parameters[0].name) && ts.isParenthesizedExpression(mapper.body));
    for (const name of call.expression.expression.elements) {
      requireCatalog(ts.isStringLiteralLike(name));
      add(mapper.body.expression, mapper.parameters[0].name.text, name.text);
    }
  }
  return targets;
}
