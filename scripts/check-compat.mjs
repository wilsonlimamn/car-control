import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parse as parseAcorn } from 'acorn';

const targetCfg = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'build-target.json'), 'utf8')
);

const distDir = path.resolve(process.cwd(), 'dist');
const assetsDir = path.join(distDir, 'assets');

if (!fs.existsSync(assetsDir)) {
  console.error('Erro: pasta dist/assets não encontrada. Execute "npm run build" primeiro.');
  process.exit(1);
}

const assetFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
const legacyFiles = assetFiles
  .filter((f) => f.includes('-legacy-'))
  .map((f) => path.posix.join('dist', 'assets', f));

const modernPolyfillFiles = assetFiles
  .filter((f) => f.startsWith('polyfills-') && !f.includes('-legacy-'))
  .map((f) => path.posix.join('dist', 'assets', f));

const modernFiles = assetFiles
  .filter((f) => !f.includes('-legacy-') && !f.startsWith('polyfills-'))
  .map((f) => path.posix.join('dist', 'assets', f));

function run(cmd) {
  console.log(`\n> ${cmd}`);
  execSync(cmd, { stdio: 'inherit' });
}

if (legacyFiles.length === 0) {
  console.error('Erro: nenhum chunk legacy (-legacy-) encontrado em dist/assets/.');
  process.exit(1);
}

if (modernFiles.length === 0) {
  console.error('Erro: nenhum chunk moderno encontrado em dist/assets/.');
  process.exit(1);
}

// 1. Validate legacy chunks against configured legacy browser target (chrome >= 50, android >= 5)
run(
  `npx es-check checkBrowser --browserslistQuery="${targetCfg.legacyBrowsers}" ${legacyFiles
    .map((f) => `"${f}"`)
    .join(' ')}`
);

// 2. Ensure NO async/await, import.meta, or export default function survives in legacy chunks
for (const relPath of legacyFiles) {
  const code = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
  if (/\bimport\.meta\b/.test(code)) {
    console.error(`[FAIL] ${relPath}: contém import.meta no bundle legacy!`);
    process.exit(1);
  }
  if (/\bexport\s+default\s+function\b/.test(code)) {
    console.error(`[FAIL] ${relPath}: contém export default function no bundle legacy!`);
    process.exit(1);
  }
}

// 3. Validate fallback sql-asm.js (if present) against legacy browserslist
const sqlAsmPath = path.join(distDir, 'sql-asm.js');
if (fs.existsSync(sqlAsmPath)) {
  run(`npx es-check checkBrowser --browserslistQuery="${targetCfg.legacyBrowsers}" "dist/sql-asm.js"`);
}

// 4. Validate modern ESM chunks against configured modern browser target (chrome >= 64)
const modernAppWithoutBigIntWasm = modernFiles.filter((f) => !/sql-wasm-browser-/.test(f));
const modernWasmGlue = modernFiles.filter((f) => /sql-wasm-browser-/.test(f));

if (modernAppWithoutBigIntWasm.length > 0) {
  run(
    `npx es-check checkBrowser --browserslistQuery="${targetCfg.modernBrowsers}" --module --checkFeatures --ignorePolyfillable=core-js ${modernAppWithoutBigIntWasm
      .map((f) => `"${f}"`)
      .join(' ')}`
  );
}

if (modernWasmGlue.length > 0) {
  // sql.js WASM glue requires BigInt64Array (guarded at runtime in SqlJsStore.loadEngine -> falls back to sql-asm.js)
  run(
    `npx es-check checkBrowser --browserslistQuery="${targetCfg.modernBrowsers}" --module --checkFeatures --ignorePolyfillable=core-js --ignore=BigInt,BigInt64Array ${modernWasmGlue
      .map((f) => `"${f}"`)
      .join(' ')}`
  );
}

if (modernPolyfillFiles.length > 0) {
  run(
    `npx es-check checkBrowser --browserslistQuery="${targetCfg.modernBrowsers}" --module --checkFeatures --ignorePolyfillable=core-js --ignore=BigInt,BigInt64Array,globalThis,ArrayWith,IteratorReduce,SetIntersection,MapGetOrInsertComputed,JSONRawJSON,JSONIsRawJSON,Uint8ArraySetFromHex,Iterator ${modernPolyfillFiles
      .map((f) => `"${f}"`)
      .join(' ')}`
  );
}

// 5. Explicit AST audit on modern chunks for ?., ??, ??=, top-level await, unsupported import.meta, and unpolyfilled APIs
const LEGACY_GUARD_PREFIX_RE =
  /^import'data:text\/javascript,[^']*';export function __vite_legacy_guard\(\)\{[^]*?\(\)\.next\(\)\};?/;

function walkAst(node, fnDepth, inLegacyGuard, ancestors, onNode) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) walkAst(item, fnDepth, inLegacyGuard, ancestors, onNode);
    return;
  }
  if (typeof node.type !== 'string') return;

  const isLegacyGuardFn =
    node.type === 'FunctionDeclaration' && node.id && node.id.name === '__vite_legacy_guard';
  const nextFnDepth =
    node.type === 'FunctionDeclaration' ||
    node.type === 'FunctionExpression' ||
    node.type === 'ArrowFunctionExpression'
      ? fnDepth + 1
      : fnDepth;
  const nextGuard = inLegacyGuard || isLegacyGuardFn;

  onNode(node, fnDepth, nextGuard, ancestors);

  const nextAncestors = [...ancestors, node];
  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'start' || key === 'end') continue;
    walkAst(node[key], nextFnDepth, nextGuard, nextAncestors, onNode);
  }
}

function isGuardedImportMetaResolve(ancestors, metaNode) {
  const parent = ancestors[ancestors.length - 1];
  if (!parent || parent.type !== 'MemberExpression' || parent.object !== metaNode || parent.computed) {
    return false;
  }
  const propName = parent.property && parent.property.name;
  if (propName === 'url') {
    return true;
  }
  if (propName === 'resolve') {
    // Allow Chrome 105+ import.meta.resolve ONLY when guarded (e.g. import.meta.resolve ? ... : import.meta.url)
    for (let i = ancestors.length - 2; i >= 0; i--) {
      const anc = ancestors[i];
      if (anc.type === 'ConditionalExpression' && anc.test && anc.test.type === 'MemberExpression') {
        const t = anc.test;
        if (t.object && t.object.type === 'MetaProperty' && t.property && t.property.name === 'resolve') {
          return true;
        }
      }
      if (anc.type === 'IfStatement' && anc.test && anc.test.type === 'MemberExpression') {
        const t = anc.test;
        if (t.object && t.object.type === 'MetaProperty' && t.property && t.property.name === 'resolve') {
          return true;
        }
      }
    }
  }
  return false;
}

const modernPolyfillCode = modernPolyfillFiles
  .map((f) => fs.readFileSync(path.resolve(process.cwd(), f), 'utf8'))
  .join('\n');
const indexHtmlPath = path.join(distDir, 'index.html');
const indexHtmlCode = fs.existsSync(indexHtmlPath) ? fs.readFileSync(indexHtmlPath, 'utf8') : '';

const requiredPolyfillChecks = [
  { name: 'globalThis', detectRe: /\bglobalThis\b/, polyfillRe: /\bglobalThis\b/ },
  { name: 'Promise.allSettled', detectRe: /\.allSettled\b/, polyfillRe: /allSettled/ },
  { name: 'String.prototype.replaceAll', detectRe: /\.replaceAll\b/, polyfillRe: /replaceAll/ },
  { name: 'AggregateError', detectRe: /\bAggregateError\b/, polyfillRe: /AggregateError/ },
  { name: 'Object.fromEntries', detectRe: /Object\.fromEntries\b/, polyfillRe: /fromEntries/ },
  { name: 'Object.hasOwn', detectRe: /Object\.hasOwn\b/, polyfillRe: /hasOwn/ },
  { name: 'Array.prototype.at', detectRe: /\.at\(/, polyfillRe: /"at"|'at'|Array\.prototype\.at/ },
];

const detectedApisNeedingPolyfill = new Set();

for (const relPath of [...modernFiles, ...modernPolyfillFiles]) {
  const isPolyfillChunk = modernPolyfillFiles.includes(relPath);
  const rawCode = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
  const ast = parseAcorn(rawCode, { ecmaVersion: 'latest', sourceType: 'module' });

  walkAst(ast, 0, false, [], (node, fnDepth, inLegacyGuard, ancestors) => {
    if (node.type === 'ChainExpression') {
      console.error(`[FAIL] ${relPath}: contém optional chaining (?.) não compatível com ${targetCfg.modernBrowsers}!`);
      process.exit(1);
    }
    if (node.type === 'LogicalExpression' && node.operator === '??') {
      console.error(`[FAIL] ${relPath}: contém nullish coalescing (??) não compatível com ${targetCfg.modernBrowsers}!`);
      process.exit(1);
    }
    if (
      node.type === 'AssignmentExpression' &&
      (node.operator === '??=' || node.operator === '||=' || node.operator === '&&=')
    ) {
      console.error(`[FAIL] ${relPath}: contém atribuição lógica (${node.operator}) não compatível com ${targetCfg.modernBrowsers}!`);
      process.exit(1);
    }
    if (node.type === 'AwaitExpression' && fnDepth === 0) {
      console.error(`[FAIL] ${relPath}: contém top-level await não compatível com ${targetCfg.modernBrowsers}!`);
      process.exit(1);
    }
    if (node.type === 'MetaProperty' && !inLegacyGuard && !isGuardedImportMetaResolve(ancestors, node)) {
      console.error(`[FAIL] ${relPath}: contém import.meta fora do suportado por ${targetCfg.modernBrowsers}!`);
      process.exit(1);
    }
  });

  const codeWithoutGuard = rawCode.replace(LEGACY_GUARD_PREFIX_RE, '');
  const importMetaMatches = codeWithoutGuard.match(/\bimport\.meta(?:\.[a-zA-Z0-9_$]+)?\b/g) || [];
  for (const m of importMetaMatches) {
    if (m !== 'import.meta.url' && m !== 'import.meta.resolve') {
      console.error(`[FAIL] ${relPath}: contém ${m} não suportado por ${targetCfg.modernBrowsers}!`);
      process.exit(1);
    }
  }

  if (!isPolyfillChunk) {
    for (const api of requiredPolyfillChecks) {
      if (api.detectRe.test(codeWithoutGuard)) {
        detectedApisNeedingPolyfill.add(api.name);
      }
    }
  }
}

for (const apiName of detectedApisNeedingPolyfill) {
  const spec = requiredPolyfillChecks.find((c) => c.name === apiName);
  const coveredInModernChunk = spec ? spec.polyfillRe.test(modernPolyfillCode) : false;
  const coveredInHtml = spec ? spec.polyfillRe.test(indexHtmlCode) : false;
  if (!coveredInModernChunk && !coveredInHtml) {
    console.error(
      `[FAIL] Chunks modernos usam API "${apiName}" sem polyfill correspondente em polyfills-*.js ou index.html!`
    );
    process.exit(1);
  }
}

console.log(
  `\n[OK] Chunks modernos validados (${modernFiles.length} módulos + ${modernPolyfillFiles.length} polyfill) para "${targetCfg.modernBrowsers}".`
);

// 6. Validate compiled CSS
run('node scripts/check-css-compat.mjs');

console.log('\n[OK] check:compat concluído sem erros de sintaxe JS, polyfills ou CSS.');
