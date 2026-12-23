'use strict';

const TOKEN_PATTERN = /\{(\w+)(?::\w+)?\}/g;

/**
 * Encodes one path parameter and refuses values that could move the request to a
 * different route. encodeURIComponent leaves "." and ".." untouched and the WHATWG
 * URL parser collapses them, so an id of ".." would call the parent route with the
 * caller's bearer token. Values that are empty, ".", "..", or contain "/" or "\\"
 * once decoded (also when percent-encoded more than once) are rejected.
 */
function encodePathSegment(name, value) {
  const raw = String(value);
  let decoded = raw;
  for (let i = 0; i < 5; i++) {
    let next;
    try { next = decodeURIComponent(decoded); } catch (e) { break; }
    if (next === decoded) break;
    decoded = next;
  }
  if (raw === '' || decoded === '' || decoded === '.' || decoded === '..' || /[\/\\]/.test(decoded) || /[\/\\]/.test(raw)) {
    throw new Error(`Invalid route parameter "${name}": it must not be empty, "." or "..", or contain "/" or "\\"`);
  }
  return encodeURIComponent(raw);
}

/**
 * Resolves a route template like "get-by-id/{id}" against an args object,
 * substituting path tokens and returning the resolved path plus whatever
 * args were *not* consumed as path tokens (these become the query/body).
 */
function resolveRoute(routeTemplate, args = {}) {
  const consumed = new Set();
  const path = routeTemplate.replace(TOKEN_PATTERN, (match, name) => {
    const key = Object.keys(args).find((k) => k.toLowerCase() === name.toLowerCase());
    consumed.add(key);
    const value = key !== undefined ? args[key] : undefined;
    if (value === undefined) {
      throw new Error(`Missing required route parameter "${name}" for route "${routeTemplate}"`);
    }
    return encodePathSegment(name, value);
  });

  const rest = {};
  for (const [key, value] of Object.entries(args)) {
    if (!consumed.has(key)) rest[key] = value;
  }

  return { path, rest };
}

/**
 * Builds a bound method for a single OASIS endpoint operation.
 * @param {import('./httpClient').HttpClient} http
 * @param {string} routePrefix e.g. "api/avatar"
 * @param {string} verb GET | POST | PUT | DELETE
 * @param {string} route route template relative to routePrefix, e.g. "get-by-id/{id}"
 * Each method takes (args, options): options are the HttpClient request options (operationId, timeoutMs, signal, token).
 * @param {string} [bodyParam] declared controller body parameter; remaining args become query fields
 */
function makeOperation(http, routePrefix, verb, route, bodyParam, queryNames, bodyIsArray) {
  return async function operation(args = {}, options) {
    // A list-bodied operation also takes the list on its own.
    const { path, rest } = resolveRoute(route, bodyIsArray && Array.isArray(args) ? { items: args } : args);
    const fullPath = path ? `${routePrefix}/${path}` : routePrefix;
    const hasBody = Object.keys(rest).length > 0;

    if (verb === 'GET') {
      return http.get(fullPath, { ...options, query: hasBody ? rest : undefined });
    }
    if (bodyParam) {
      const body = rest[bodyParam];
      const query = { ...rest };
      delete query[bodyParam];
      return http.request(verb, fullPath, { ...options, body, query: Object.keys(query).length ? query : undefined });
    }
    if (queryNames) {
      // Arguments the server reads from the query string (they would be ignored in the JSON body).
      const body = { ...rest };
      const query = {};
      for (const name of queryNames) {
        const key = Object.keys(body).find((k) => k.toLowerCase() === name.toLowerCase());
        if (key === undefined) continue;
        if (body[key] !== undefined) query[name] = body[key];
        delete body[key];
      }
      if (bodyIsArray) {
        const list = Object.values(body).find(Array.isArray);
        if (!list) throw new Error(`${verb} ${fullPath} needs a list.`);
        return http.request(verb, fullPath, { ...options, body: list, query: Object.keys(query).length ? query : undefined });
      }
      return http.request(verb, fullPath, {
        ...options,
        body: Object.keys(body).length ? body : undefined,
        query: Object.keys(query).length ? query : undefined,
      });
    }
    return http.request(verb, fullPath, { ...options, body: hasBody ? rest : undefined });
  };
}

module.exports = { resolveRoute, makeOperation, encodePathSegment };
