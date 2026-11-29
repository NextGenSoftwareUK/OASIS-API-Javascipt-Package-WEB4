'use strict';

/**
 * Generates docs/modules/<Name>.md (one page per controller module) plus
 * docs/README.md (the index) by parsing the generated src/modules/*.js files
 * directly - no separate data source to fall out of sync with the code.
 *
 * Run with: node scripts/generate-docs.js
 */

const fs = require('fs');
const path = require('path');

const modulesDir = path.join(__dirname, '..', 'src', 'modules');
const docsDir = path.join(__dirname, '..', 'docs');
const docsModulesDir = path.join(docsDir, 'modules');

fs.mkdirSync(docsModulesDir, { recursive: true });

function toCamel(name) {
  return name.charAt(0).toLowerCase() + name.slice(1);
}

function routeTokens(route) {
  const matches = [...route.matchAll(/\{(\w+)(?::\w+)?\}/g)];
  return matches.map((m) => m[1]);
}

function exampleArgsFor(tokens, verb) {
  const obj = {};
  for (const t of tokens) obj[t] = `'<${t}>'`;
  if (verb !== 'GET' && verb !== 'DELETE') {
    obj['/* ...other fields per the request body */'] = '';
  }
  const entries = Object.entries(obj)
    .map(([k, v]) => (v === '' ? `    ${k}` : `    ${k}: ${v}`))
    .join(',\n');
  return entries ? `{\n${entries}\n  }` : '{}';
}

function parseModuleFile(filePath) {
  const src = fs.readFileSync(filePath, 'utf8');
  const classMatch = src.match(/class (\w+) \{/);
  const routePrefixMatch = src.match(/Generated wrapper for (\S+)/);
  const sourceFileMatch = src.match(/source: ONODE WebAPI (\S+)\)/);
  const opPattern = /this\.(\w+) = makeOperation\(http, "([^"]*)", "([A-Z]+)", "([^"]*)"(?:, "([^"]*)")?\);/g;

  const ops = [];
  let m;
  while ((m = opPattern.exec(src))) {
    const [, jsName, prefix, verb, route, bodyParam] = m;
    ops.push({ jsName, prefix, verb, route, bodyParam });
  }

  const declaredOps = [...src.matchAll(/this\.\w+\s*=\s*makeOperation\(/g)].length;
  if (ops.length !== declaredOps) throw new Error('Documentation parser must cover every generated operation in ' + filePath);

  return {
    className: classMatch ? classMatch[1] : null,
    routePrefix: routePrefixMatch ? routePrefixMatch[1] : null,
    sourceFile: sourceFileMatch ? sourceFileMatch[1] : null,
    ops: ops.sort((a, b) => a.jsName.localeCompare(b.jsName))
  };
}

const files = fs
  .readdirSync(modulesDir)
  .filter((f) => f.endsWith('.js') && f !== 'index.js' && f !== 'Auth.js')
  .sort();

const moduleSummaries = [];
const exampleOverrides = {
  "Search": {
    "method": "search",
    "args": {
      "searchOnlyForCurrentAvatar": true,
      "recursive": false,
      "searchGroups": [
        {
          "kind": "text",
          "searchQuery": "walk",
          "holonType": "All",
          "searchHolons": true,
          "searchAvatars": false,
          "holonSearchParams": {
            "searchAllFields": false,
            "name": true,
            "description": true,
            "metaData": false
          }
        }
      ]
    }
  }
};
const searchNotes = "## Query body and caller identity\n\nUse `search` (POST) for complex SearchParams JSON. Groups use an explicit `kind` discriminator (`text`, `number`, or `date`); put it first in each group. Nested field options use `holonSearchParams` or `avatarSearchParams`. `filterByMetaData` carries exact string key/value filters. `recursive: false` selects a shallow query; result child graphs are not eagerly loaded by the corrected API boundary.\n\nAvatarId is bound to the authenticated caller by the 29 November WEB4 source correction. Keep `searchOnlyForCurrentAvatar: true` for owned records. Backend failures are real OASIS errors, not successful test data. Backend deployment/native acceptance is separate from this SDK's unchanged transport method. [Current source and evidence](https://github.com/NextGenSoftwareUK/OASIS/blob/work/gpt-oportal-data-search/Docs/WIP/HyperDrive-Providers/OPORTAL_DATA_SEARCH_2026-11-29.md).\n";

for (const file of files) {
  const moduleName = file.replace(/\.js$/, '');
  const clientProp = toCamel(moduleName);
  const { routePrefix, sourceFile, ops } = parseModuleFile(path.join(modulesDir, file));
  if (!ops.length) continue;

  moduleSummaries.push({ moduleName, clientProp, routePrefix, opCount: ops.length });

  const rows = ops
    .map((op) => {
      const tokens = routeTokens(op.route);
      const fullRoute = op.route ? `${op.prefix}/${op.route}` : op.prefix;
      return `| \`${op.jsName}\` | ${op.verb} | \`${fullRoute}\` | ${tokens.length ? tokens.map((t) => `\`${t}\``).join(', ') : '–'} |`;
    })
    .join('\n');

  const exampleOverride = exampleOverrides[moduleName];
  const exampleOp = exampleOverride ? ops.find(op => op.jsName === exampleOverride.method && op.verb === 'POST') : ops[0];
  if (!exampleOp) throw new Error('Documented example must name a real generated operation: ' + moduleName);
  const exampleTokens = routeTokens(exampleOp.route);
  const exampleArgs = exampleOverride ? JSON.stringify(exampleOverride.args, null, 2) : exampleArgsFor(exampleTokens, exampleOp.verb);

  const bodyBindings = ops.filter((op) => op.bodyParam).map((op) => '- ' + op.jsName + ': args.' + op.bodyParam + ' is the JSON body value; other non-route fields are query parameters.').join('\n');
  const bindingSection = bodyBindings ? '## Explicit JSON body parameters\n\n' + bodyBindings + '\n' : '';

  const content = `# ${moduleName} — \`oasis.${clientProp}\`

Source controller: [\`${sourceFile}\`](https://github.com/NextGenSoftwareUK/OASIS/blob/Development/ONODE/NextGenSoftware.OASIS.API.ONODE.WebAPI/Controllers/${sourceFile})
Route prefix: \`${routePrefix}\`
${ops.length} operation(s).

All methods are generated 1:1 from the controller's real \`[Http*]\` routes (see
[Conventions](../README.md#calling-any-endpoint)). They take a single args
object: any key matching a \`{token}\` in the route is substituted into the
URL. GET sends remaining fields as query parameters; other methods send a JSON body.
For a declared body parameter, that named argument becomes the JSON body value and
other fields become query parameters. See [body binding](../body-binding.md).

${bindingSection}
${moduleName === 'Search' ? searchNotes + '\n' : ''}## Methods

| Method | HTTP | Route | Route params |
| --- | --- | --- | --- |
${rows}

## Example

\`\`\`js
const oasis = new OASISClient({ baseUrl: '...' });
oasis.setToken(jwtToken); // or: await oasis.auth.login({ username, password })

const { isError, message, result } = await oasis.${clientProp}.${exampleOp.jsName}(${exampleArgs});
if (isError) throw new Error(message);
console.log(result);
\`\`\`
`;

  fs.writeFileSync(path.join(docsModulesDir, `${moduleName}.md`), content);
}

const indexRows = moduleSummaries
  .map((m) => `| [\`oasis.${m.clientProp}\`](modules/${m.moduleName}.md) | \`${m.routePrefix}\` | ${m.opCount} |`)
  .join('\n');

const totalOps = moduleSummaries.reduce((n, m) => n + m.opCount, 0);

const indexContent = `# WEB4 OASIS API — JavaScript SDK Reference

Generated from \`src/modules/*.js\` by \`scripts/generate-docs.js\`. Regenerate
after running \`node scripts/generate-modules.js\` against an updated
\`endpoints.json\` so the docs never drift from the actual code.

- [Getting Started](./getting-started.md)
- [Auth & Sessions](./auth.md)
- [Module Reference](#module-reference) (${moduleSummaries.length} modules, ${totalOps} operations)

## Module Reference

| Client property | Route prefix | Operations |
| --- | --- | --- |
${indexRows}
`;

fs.writeFileSync(path.join(docsDir, 'README.md'), indexContent);

console.log(`Generated docs for ${moduleSummaries.length} modules (${totalOps} operations) -> docs/`);
