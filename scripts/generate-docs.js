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

/** Behaviour the route table cannot show: group consent and send limits (WEB4 messaging). */
const MESSAGING_NOTE = `
## Group invitations and send limits

A group is joined by consent. \`createGroup({ title, participantIds })\` makes the caller the group's only member and
invites everyone else: the result lists accepted members in \`participantIds\` and, for the creator only, the invited
people in \`pendingParticipantIds\`. \`addGroupMembers({ conversationId, avatarIds })\` invites in the same way.
An invited avatar sees nothing of the group (no listing, no messages, no real-time events) until it accepts.

- \`groupInvitations()\` returns the waiting invitations (newest 200), each \`{ conversationId, title, invitedByAvatarId }\`.
- \`acceptGroupInvitation({ conversationId })\` makes the caller a member and returns the group;
  \`declineGroupInvitation({ conversationId })\` refuses it. With no waiting invitation both fail with
  \`errorCode\` \`GROUP_INVITATION_NOT_FOUND\`.
- No real-time event announces an invitation: read them on start, after a reconnect and when the person opens the
  conversation list.
- A send, \`createGroup\` or \`addGroupMembers\` past the avatar's limit is refused with HTTP 429, \`errorCode\`
  \`MESSAGE_RATE_LIMITED\` and a \`Retry-After\` header (seconds).
- \`conversations({ limit, offset })\` pages the conversation list (\`limit\` up to 200, default 100).

The messaging engine in \`@oasisomniverse/web4-api/messaging\` handles all of this: \`MessagingController\` keeps
\`state.invitations\` current (on start, on every sync and with \`refreshInvitations()\`), \`acceptInvitation(id)\` joins
the group with the messages sent to it so far, \`declineInvitation(id)\` refuses it, a group you created keeps
\`pendingParticipantIds\` until each person answers, and a rate-limited send stays queued and goes out after
\`Retry-After\`. \`createMessagingView\` shows an Invitations section (Accept, Decline) above the conversation list and
"Waiting for N to accept" on groups you created.
`;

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

  const exampleOp = ops[0];
  const exampleTokens = routeTokens(exampleOp.route);
  const exampleArgs = exampleArgsFor(exampleTokens, exampleOp.verb);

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

${bindingSection}${moduleName === 'Subscription' ? '\n\`settings({ appId })\` returns the app overrides and the active node defaults. On updated WEB4 nodes, \`nodeDefaults\` also includes \`sealedHistoryAvailable\`, \`versionPurgeAvailable\`, and \`versionPurgeAfterDays\`.\n\nCheckout recovery methods (\`getCheckoutSessionStatus\`, \`reconcileCheckout\`, and \`cancelPendingCheckout\`) surface HTTP 503 in \`statusCode\` and \`CHECKOUT_PROVIDER_UNAVAILABLE\` in \`raw.code\` when Stripe is unconfigured. Keep the original attempt and use \`getPendingCheckouts\` to review it later.\n' : ''}${moduleName === 'Avatar' ? '\n\`getVersionPurge()\` and \`versionPurge()\` return the avatar\'s retention preferences. Updated WEB4 nodes always include \`enabled\` and \`days\`. Explicit \`null\` means inherit the app or node value. Older nodes may omit either inherited field.\n' : ''}${moduleName === 'Messaging' ? MESSAGING_NOTE : ''}
## Methods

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
