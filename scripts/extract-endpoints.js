'use strict';

/**
 * Scans the ONODE WebAPI controllers in the sibling OASIS checkout and emits
 * endpoints.json: { "<Name>Controller.cs": { route_prefix, ops: { OpName: {
 *   verb, route, requestType, responseType, routeParams, summary
 * } } } }
 *
 * Run with: node scripts/extract-endpoints.js [path-to-Controllers-dir]
 */

const fs = require('fs');
const path = require('path');

const controllersDir =
  process.argv.slice(2).filter((a) => !a.startsWith("--"))[0] ||
  path.join(
    __dirname,
    '..',
    '..',
    'OASIS',
    'ONODE',
    'NextGenSoftware.OASIS.API.ONODE.WebAPI',
    'Controllers'
  );
const outFile = process.argv.slice(2).filter((a) => !a.startsWith("--"))[1] || path.join(__dirname, '..', 'endpoints.json');

const SIMPLE_TYPES = new Set([
  'string', 'bool', 'int', 'long', 'double', 'float', 'decimal', 'Guid',
  'DateTime', 'short', 'byte', 'object'
]);

function splitTopLevel(str, sep) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of str) {
    if (ch === '<' || ch === '(') depth++;
    if (ch === '>' || ch === ')') depth--;
    if (ch === sep && depth === 0) {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim() !== '') out.push(cur);
  return out;
}

function parseParams(paramsStr) {
  if (!paramsStr.trim()) return [];
  return splitTopLevel(paramsStr, ',').map((p) => {
    const rawTrimmed = p.trim();
    const attrMatch = rawTrimmed.match(/^\[(From\w+)(?:\([^)]*\))?\]\s*/);
    const attr = attrMatch ? attrMatch[1] : null;
    const trimmed = rawTrimmed.replace(/^(?:\[\w+(?:\([^)]*\))?\]\s*)+/, '');
    const hasDefault = trimmed.includes('=');
    const withoutDefault = hasDefault ? trimmed.split('=')[0].trim() : trimmed;
    const parts = withoutDefault.split(/\s+/);
    const name = parts.pop();
    let type = parts.filter((t) => !['readonly', 'params'].includes(t)).join(' ');
    type = type.replace(/^(?:\w+\.)+/, ''); // strip leading namespace qualifiers
    return { type, name, hasDefault, attr };
  });
}

function stripNamespace(type) {
  return type.replace(/(?:^|<)((?:\w+\.)+)(\w)/g, (full, ns, firstChar) => full.slice(0, full.length - ns.length - 1) + firstChar);
}

function extractReturnType(taskGeneric) {
  const awaitable = taskGeneric.trim().match(/^(?:Task|ValueTask)<([\s\S]+)>$/);
  if (awaitable) taskGeneric = awaitable[1];
  // taskGeneric is e.g. "OASISResult<IWeb4NFT>" or "OASISHttpResponseMessage<IAvatar>"
  const m = taskGeneric.match(/^(\w+)<([\s\S]+)>$/);
  if (!m) return { wrapper: null, inner: stripNamespace(taskGeneric.trim()) };
  return { wrapper: m[1], inner: stripNamespace(m[2].trim()) };
}

// `public const string X = "..."` values keyed Class.X, so routes written as
// "~" + Class.X resolve. Scanned from the WebAPI project and the Core services.
const routeConstants = (() => {
  const roots = [
    path.resolve(controllersDir, '..'),
    path.resolve(controllersDir, '..', '..', '..', 'OASIS Architecture', 'NextGenSoftware.OASIS.API.Core', 'Services')
  ];
  const out = {};
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, e.name);
        if (e.isDirectory()) { if (!/^(bin|obj|node_modules)$/.test(e.name)) walk(full); continue; }
        if (!e.name.endsWith('.cs')) continue;
        const text = fs.readFileSync(full, 'utf8');
        if (!/const\s+string/.test(text)) continue;
        let cls = null;
        for (const l of text.split('\n')) {
          const c = l.match(/\bclass\s+(\w+)/);
          if (c) cls = c[1];
          const k = l.match(/const\s+string\s+(\w+)\s*=\s*"([^"]*)"/);
          if (k && cls) out[`${cls}.${k[1]}`] = k[2];
        }
      }
    };
    walk(root);
  }
  return out;
})();

function evalRouteExpr(expr) {
  return expr
    .split('+')
    .map((t) => t.trim())
    .map((t) => {
      if (t.startsWith('"')) return t.slice(1, -1);
      if (!(t in routeConstants)) throw new Error(`Cannot resolve route constant ${t}`);
      return routeConstants[t];
    })
    .join('');
}

function parseController(filePath) {
  // Drop line comments (keeping /// doc comments) so commented-out attributes
  // such as MapController's //[Route("api/[mapping]")] are never read.
  // Block comments go too (CompetitionController is wholly commented out as
  // "moved to STAR API" and ships no routes); string literals are kept intact.
  const src = fs
    .readFileSync(filePath, 'utf8')
    .replace(/"(?:[^"\\\r\n]|\\.)*"|\/\*[\s\S]*?\*\//g, (m) => (m.startsWith('"') ? m : ''))
    .split(/\r\n|\r|\n/)
    .filter((l) => !/^\s*\/\/(?!\/)/.test(l))
    .join('\n');
  const classMatch = src.match(/public\s+(?:sealed\s+|abstract\s+)?(?:partial\s+)?class\s+(\w+)Controller\b/);
  if (!classMatch) return null;
  const controllerName = classMatch[1];
  // Attributes of the class: everything after the last ; { or } before it
  // (covers both [Route("x")] [Authorize] and [ApiController, Route("x")]).
  const classAttrs = src.slice(0, classMatch.index).split(/[;{}]/).pop();
  const routeAttrMatch = classAttrs.match(/\bRoute\("([^"]*)"/);
  const declaresPrefix = !!routeAttrMatch;
  const literalRoute = routeAttrMatch ? routeAttrMatch[1] : '';
  // ASP.NET's [controller] token substitutes the PascalCase class name; the
  // existing SDKs document that as camelCase (single-word names like "Nft"
  // collapse to the same thing as lowercase, so this matches both styles).
  const camelControllerName = controllerName.charAt(0).toLowerCase() + controllerName.slice(1);
  const routePrefix = literalRoute.includes('[controller]')
    ? literalRoute.replace('[controller]', camelControllerName)
    : literalRoute;

  const lines = src.split('\n');
  let verb = null;
  let route = null;
  let summaryLines = [];
  let inSummary = false;
  let pendingProduces200 = null;
  const ops = {};

  const methodSig = /public\s+(?:virtual\s+|override\s+)?(?:async\s+Task<([\s\S]+?)>|(\w+<[\s\S]+?>)|(IActionResult|ActionResult))\s+(\w+)\s*\(([^)]*)\)\s*(?:=>.*)?$/;
  const methodStart = /public\s+(?:virtual\s+|override\s+|async\s+)*[\w<>,.?\s[\]]+?\s+\w+\s*\(/;
  const producesRegex = /\[ProducesResponseType\(typeof\(([\s\S]+?)\),\s*StatusCodes\.Status200OK\)\]/;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (/^\s*\/\/[^/]/.test(line) || /^\s*\/\/$/.test(line)) continue; // skip commented-out code

    if (/<summary>/.test(line)) {
      if (/<\/summary>/.test(line)) {
        const t = line.replace(/^.*<summary>/, '').replace(/<\/summary>.*$/, '').replace(/^\s*\/\/\/\s?/, '').trim();
        if (t) summaryLines = [t];
        continue;
      }
      inSummary = true;
      summaryLines = [];
      continue;
    }
    if (/<\/summary>/.test(line)) {
      inSummary = false;
      continue;
    }
    if (inSummary) {
      const t = line.replace(/^\s*\/\/\/\s?/, '').trim();
      if (t) summaryLines.push(t);
      continue;
    }

    // The route is a string literal or a "~" + Class.Const concatenation.
    const verbMatch = line.match(
      /\[Http(Get|Post|Put|Delete|Patch)(?:\(\s*((?:"[^"]*"|[\w.]+)(?:\s*\+\s*(?:"[^"]*"|[\w.]+))*)(?:\s*,\s*[^)]*)?\))?\]/
    );
    if (verbMatch) {
      verb = verbMatch[1].toUpperCase();
      route = verbMatch[2] !== undefined ? evalRouteExpr(verbMatch[2]) : null;
      // Compact controllers declare the attribute and the method on one line.
      if (!/\]\s*public\s/.test(line)) continue;
    }
    const routeMatch = line.match(/\[Route\("([^"]*)"(?:\s*,\s*[^)]*)?\)\]/);
    if (routeMatch && verb && route === null) {
      route = routeMatch[1];
      continue;
    }
    const producesMatch = line.match(producesRegex);
    if (producesMatch) {
      pendingProduces200 = producesMatch[1].trim();
      continue;
    }

    // Method signature may span many lines and contain nested parentheses
    // (e.g. [FromBody(EmptyBodyBehavior = ...)]): scan to the balanced close.
    if (methodStart.test(line)) {
      let joined = line;
      let j = i + 1;
      const balanced = (t) => {
        let d = 0;
        let seen = false;
        for (const c of t) {
          if (c === '(') { d++; seen = true; } else if (c === ')') d--;
        }
        return seen && d === 0;
      };
      while (!balanced(joined) && j < lines.length && j < i + 40) {
        joined += ' ' + lines[j];
        j++;
      }
      const head = joined.match(/public\s+(?:virtual\s+|override\s+)?(?:async\s+)?([\w<>,.?\s[\]]+?)\s+(\w+)\s*\(/);
      if (head && verb) {
        const open = head.index + head[0].length - 1;
        let d = 0;
        let end = -1;
        for (let k = open; k < joined.length; k++) {
          if (joined[k] === '(') d++;
          else if (joined[k] === ')' && --d === 0) { end = k; break; }
        }
        if (end > 0) {
          const rt = head[1].trim();
          const task = rt.match(/^(?:Task|ValueTask)<([\s\S]+)>$/);
          const sig = [null, undefined, undefined, undefined, head[2], joined.slice(open + 1, end)];
          if (task) sig[1] = task[1];
          else if (/^\w+<[\s\S]+>$/.test(rt)) sig[2] = rt;
          else sig[3] = rt;
          recordOp(sig);
          i = j - 1;
          continue;
        }
      }
    }
  }

  function recordOp(sigMatch) {
    const [, taskInner, directGeneric, plainActionResult, methodName, paramsStr] = sigMatch;
    let taskGeneric;
    if (taskInner !== undefined && !/^(?:IActionResult|ActionResult)$/.test(taskInner.trim())) taskGeneric = taskInner;
    else if (directGeneric !== undefined) taskGeneric = directGeneric;
    else if (pendingProduces200) taskGeneric = pendingProduces200;
    else taskGeneric = 'object';
    const params = parseParams(paramsStr);
    route = route || '';
    const routeTokens = [...route.matchAll(/\{(\w+)(?::\w+)?\}/g)].map((m) => m[1]);

    const routeParams = [];
    let requestType = null;
    let bodyParam = null;
    const queryParams = [];
    const forcedQueryNames = [];
    const isComplex = (type) => !SIMPLE_TYPES.has(type) && !/^(ProviderType|HolonType|\w+Type)$/.test(type);

    for (const p of params) {
      if (routeTokens.some((t) => t.toLowerCase() === p.name.toLowerCase())) {
        routeParams.push(p);
      } else if (p.attr === 'FromQuery') {
        queryParams.push(p);
        forcedQueryNames.push(p.name);
      } else if (p.attr === 'FromServices') {
        // Injected by the server; never part of the request.
      } else if (p.attr === 'FromBody') {
        if (isComplex(p.type)) {
          requestType = p.type;
        } else if (!requestType && !bodyParam) {
          // A single [FromBody] primitive means the entire JSON body is that
          // raw value, not an object wrapping it under the param's name.
          bodyParam = p.name;
          queryParams.push(p);
        } else {
          queryParams.push(p);
        }
      } else if (isComplex(p.type) && !requestType) {
        requestType = p.type;
      } else {
        queryParams.push(p);
      }
    }

    // Keep the overload with fewest params per method name - later overloads
    // that add providerType/setGlobally just delegate to this one. On a tie,
    // keep the first one seen (some controllers reuse a method name for
    // genuinely distinct operations with the same param count, e.g.
    // AvatarController.Authenticate(AuthenticateRequest) vs Authenticate(string JWTToken) -
    // the first one in source order is the primary/intended operation).
    // Every routed overload is its own REST operation. The first keeps the
    // method name; later ones are named <Method>By<RouteParams> (the curated
    // file's convention), with a numeric suffix only if that still collides.
    let opName = methodName;
    if (ops[opName]) {
      const by = routeParams.map((p) => p.name.charAt(0).toUpperCase() + p.name.slice(1)).join('And');
      opName = by ? `${methodName}By${by}` : methodName;
      for (let n = 2; ops[opName]; n++) opName = `${methodName}${by ? 'By' + by : ''}${n}`;
    }
    {
      ops[opName] = {
        verb,
        route,
        routeParams: routeParams.map((p) => ({ name: p.name, type: p.type })),
        queryParams: queryParams.map((p) => ({ name: p.name, type: p.type, optional: p.hasDefault })),
        requestType,
        responseType: extractReturnType(taskGeneric.trim()),
        summary: summaryLines.join(' ') || null,
        // Used by generate-modules.js to build the runtime call signature -
        // see routeHelper.js's makeOperation() jsdoc for the contract.
        query: forcedQueryNames.length ? forcedQueryNames : undefined,
        bodyParam: bodyParam || undefined,
        _paramCount: params.length
      };
    }

    verb = null;
    route = null;
    summaryLines = [];
    pendingProduces200 = null;
  }

  return { controllerName, routePrefix, declaresPrefix, ops };
}

function listCsFiles(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) return listCsFiles(full);
      return e.name.endsWith('.cs') ? [full] : [];
    })
    .sort();
}

/** Parses every controller (partial parts and subfolders included), grouped by class. */
function extractControllers(dir) {
  const byClass = new Map();
  for (const file of listCsFiles(dir)) {
    const parsed = parseController(file);
    if (!parsed) continue;
    const key = `${parsed.controllerName}Controller.cs`;
    const entry = byClass.get(key) || { route_prefix: null, ops: [] };
    if (parsed.declaresPrefix || !entry.route_prefix) entry.route_prefix = parsed.routePrefix;
    for (const [name, op] of Object.entries(parsed.ops)) entry.ops.push([name, op]);
    byClass.set(key, entry);
  }
  return byClass;
}

function routeKey(verb, prefix, route) {
  const full = /^~?\//.test(route) ? route.replace(/^~?\//, '') : [prefix, route].filter(Boolean).join('/');
  return `${verb} ${full.replace(/\{(\w+)(?::[^}]*)?\??\}/g, '{$1}').replace(/\/+$/, '').toLowerCase()}`;
}

/**
 * Merges the parsed controllers into the hand-written endpoints.json: curated
 * entries and their keys are kept, routes missing from it are added, and only
 * routes no controller declares any more are removed.
 */
function mergeIntoCurated(curated, parsed) {
  // Several classes share one route prefix (api/avatar spans AvatarAuth,
  // AvatarProfile, AvatarKey...) and the curated file groups by prefix, so
  // routes are matched globally by verb + full route.
  const declared = new Map();
  for (const [file, ctrl] of parsed) {
    for (const [name, op] of ctrl.ops) {
      const k = routeKey(op.verb, ctrl.route_prefix, op.route);
      if (!declared.has(k)) declared.set(k, { file, name, op, prefix: ctrl.route_prefix });
    }
  }
  const merged = {};
  const added = [];
  const removed = [];
  const have = new Set();
  for (const [file, ctrl] of Object.entries(curated)) {
    const ops = {};
    for (const [name, op] of Object.entries(ctrl.ops)) {
      const k = routeKey(op.verb, ctrl.route_prefix, op.route);
      if (!declared.has(k) || have.has(k)) { removed.push(`${file} ${name} (${k})`); continue; }
      ops[name] = op;
      have.add(k);
    }
    merged[file] = { ...ctrl, ops };
  }
  for (const [k, d] of declared) {
    if (have.has(k)) continue;
    const file = Object.keys(merged).find((f) => merged[f].route_prefix === d.prefix) || d.file;
    merged[file] = merged[file] || { route_prefix: d.prefix, ops: {} };
    const target = merged[file];
    let opName = d.name;
    for (let i = 2; target.ops[opName]; i++) opName = `${d.name}${i}`;
    target.ops[opName] = d.op;
    added.push(`${file} ${opName} (${k})`);
  }
  for (const f of Object.keys(merged)) if (!Object.keys(merged[f].ops).length) delete merged[f];
  return { merged, added, removed };
}

/**
 * Routes the OASIS repo deliberately keeps out of the SDK, from
 * Scripts/api_surface_allowlist.json (intentional.sdk, keys like
 * "WEB4 POST /api/x", where * matches anything). That file is the one source of
 * truth; it must exist beside the controllers.
 */
function sdkExclusions(dir) {
  const file = path.resolve(dir, '..', '..', '..', 'Scripts', 'api_surface_allowlist.json');
  if (!fs.existsSync(file)) throw new Error(`Missing ${file}: the SDK exclusions come from the OASIS repo`);
  const sdk = (JSON.parse(fs.readFileSync(file, 'utf8')).intentional || {}).sdk || {};
  return Object.keys(sdk)
    .filter((k) => k.startsWith('WEB4 '))
    .map((k) => {
      const [, verb, route] = k.split(' ');
      const escape = (s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
      const routeRe = route.replace(/^\//, '').toLowerCase().split('*').map(escape).join('.*');
      return new RegExp(`^${verb === '*' ? '[a-z]+' : escape(verb.toLowerCase())} ${routeRe}$`);
    });
}

/** Drops parsed operations the allowlist excludes from the SDK. */
function withoutExcluded(parsed, exclusions) {
  const skipped = [];
  for (const [file, ctrl] of parsed) {
    ctrl.ops = ctrl.ops.filter(([name, op]) => {
      const k = routeKey(op.verb, ctrl.route_prefix, op.route).toLowerCase();
      if (!exclusions.some((re) => re.test(k))) return true;
      skipped.push(`${file} ${name} (${k})`);
      return false;
    });
  }
  return skipped;
}

/**
 * The public route list: every "verb route" (with parameter names) the SDK covers, sorted and without duplicates. It is
 * committed as routes.json, so this repo can test endpoints.json without the OASIS source; the OASIS repo's CI regenerates
 * it from the controllers (--check-route-list) and fails when the committed list is out of date.
 */
function routeListFromParsed(parsed) {
  const keys = new Set();
  for (const [, ctrl] of parsed) for (const [, op] of ctrl.ops) keys.add(routeKey(op.verb, ctrl.route_prefix, op.route));
  return [...keys].sort();
}

function routeListFromEndpoints(endpoints) {
  const keys = new Set();
  for (const ctrl of Object.values(endpoints)) for (const op of Object.values(ctrl.ops)) keys.add(routeKey(op.verb, ctrl.route_prefix, op.route));
  return [...keys].sort();
}

function countOps(endpoints) {
  return Object.values(endpoints).reduce((n, c) => n + Object.keys(c.ops).length, 0);
}

module.exports = { extractControllers, mergeIntoCurated, routeKey, countOps, sdkExclusions, withoutExcluded, routeListFromParsed, routeListFromEndpoints };

if (require.main === module) {
  const check = process.argv.includes('--check');
  const parsed = extractControllers(controllersDir);
  for (const s of withoutExcluded(parsed, sdkExclusions(controllersDir))) console.log(`excluded by api_surface_allowlist.json: ${s}`);

  const listFlag = process.argv.find((a) => a.startsWith('--route-list=') || a.startsWith('--check-route-list='));
  if (listFlag) {
    const [flag, file] = [listFlag.slice(0, listFlag.indexOf('=')), listFlag.slice(listFlag.indexOf('=') + 1)];
    const declared = routeListFromParsed(parsed);
    if (!declared.length) {
      console.error(`No routes parsed from ${controllersDir}.`);
      process.exit(1);
    }
    if (flag === '--route-list') {
      fs.writeFileSync(file, JSON.stringify(declared, null, 2) + '\n');
      console.log(`${declared.length} routes -> ${file}`);
      process.exit(0);
    }
    const committed = JSON.parse(fs.readFileSync(file, 'utf8'));
    const missing = declared.filter((r) => !committed.includes(r));
    const stale = committed.filter((r) => !declared.includes(r));
    for (const r of missing) console.log(`+ ${r}`);
    for (const r of stale) console.log(`- ${r}`);
    console.log(`${declared.length} routes declared; ${missing.length} missing from and ${stale.length} stale in ${file}`);
    process.exit(missing.length || stale.length ? 1 : 0);
  }
  const curated = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, 'utf8')) : {};
  const { merged, added, removed } = mergeIntoCurated(curated, parsed);
  const total = countOps(merged);
  if (!total) {
    console.error(`No operations parsed from ${controllersDir}; endpoints.json left unchanged.`);
    process.exit(1);
  }
  for (const a of added) console.log(`+ ${a}`);
  for (const r of removed) console.log(`- ${r}`);
  if (check) {
    console.log(`${total} operations; ${added.length} missing from and ${removed.length} stale in ${outFile}`);
    process.exit(added.length || removed.length ? 1 : 0);
  }
  fs.writeFileSync(
    outFile,
    JSON.stringify(merged, (k, v) => (k === '_paramCount' ? undefined : v), 2) + '\n'
  );
  console.log(`Merged ${Object.keys(merged).length} controllers, ${total} operations -> ${outFile}`);
}
