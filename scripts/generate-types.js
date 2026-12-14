'use strict';

/**
 * Generates a .d.ts declaration file per generated module plus a top-level
 * index.d.ts, by parsing src/modules/*.js the same way generate-docs.js does.
 * Every method is typed as (args?: Record<string, any>) => Promise<OASISResponse>, except the
 * operations listed in argumentTypes, whose argument object has a declared shape.
 * since route shapes vary per-operation but the calling convention is uniform
 * (see docs/getting-started.md#calling-any-endpoint).
 *
 * Run with: node scripts/generate-types.js
 */

const fs = require('fs');
const path = require('path');

const modulesDir = path.join(__dirname, '..', 'src', 'modules');

function toCamel(name) {
  return name.charAt(0).toLowerCase() + name.slice(1);
}

function parseOps(src) {
  const opPattern = /this\.(\w+) = makeOperation\(http, "([^"]*)", "([A-Z]+)", "([^"]*)"\);/g;
  const ops = [];
  let m;
  while ((m = opPattern.exec(src))) {
    const [, jsName, prefix, verb, route] = m;
    ops.push({ jsName, prefix, verb, route });
  }
  return ops.sort((a, b) => a.jsName.localeCompare(b.jsName));
}

const files = fs
  .readdirSync(modulesDir)
  .filter((f) => f.endsWith('.js') && f !== 'index.js' && f !== 'Auth.js')
  .sort();

const appOwnerSettingsDeclaration = `export interface AppOwnerSettings {
  appId: string;
  overrides: {
    ownerViewEnabled: boolean | null;
    warningsEnabled: boolean | null;
    accessLogEnabled: boolean | null;
    sealedHistoryEnabled: boolean | null;
    versionPurgeEnabled: boolean | null;
    versionPurgeDays: number | null;
  };
  nodeDefaults: {
    ownerViewEnabled: boolean;
    warningsEnabled: boolean;
    accessLogEnabled: boolean;
    sealedHistoryAvailable?: boolean;
    versionPurgeAvailable?: boolean;
    versionPurgeAfterDays?: number;
  };
}

`;

// Only declare generated modules the runtime actually attaches to OASISClient.
const registeredModules = new Set([
  ...fs.readFileSync(path.join(modulesDir, 'index.js'), 'utf8')
    .matchAll(/client\.\w+\s*=\s*client\.\w+\s*\|\|\s*new\s+(\w+)\(http\)/g)
].map((match) => match[1]));

const avatarVersionPurgeDeclaration = `export interface AvatarVersionPurgeSetting {
  enabled?: boolean | null;
  days?: number | null;
  nodeAvailable: boolean;
  effectiveDays: number;
  effectiveDaysSource: string;
  globalDays: number;
}

`;
const walletRequestDeclarations = `/**
 * Body of the private-key imports. The key is sent only in the JSON body: a key in the URL ends up in access
 * and proxy logs, and the server refuses it with HTTP 400 PRIVATE_KEY_IN_URL.
 */
export interface ImportPrivateKeyRequest {
  key: string;
  providerToImportTo: string;
}

/**
 * Body of the wallet updates. A wallet's chain is fixed when it is created: leave walletProviderType out (or send
 * the wallet's own chain). A different chain is refused with HTTP 400 WALLET_CHAIN_IMMUTABLE.
 */
export interface UpdateWalletRequest {
  name?: string;
  description?: string;
  walletProviderType?: string;
}

`;
const keyRequestDeclarations = `/**
 * Body of keys.getPrivateWif: the raw private key bytes, Base64-encoded. The key goes only in the JSON body, never
 * in the URL.
 */
export interface PrivateWifRequest {
  source: string;
}

/** Body of keys.decodePrivateWif: the private key in WIF. It goes only in the JSON body, never in the URL. */
export interface DecodePrivateWifRequest {
  data: string;
}

/**
 * Body of keys.base58CheckDecode: the Base58Check string, often a WIF private key. It goes only in the JSON body,
 * never in the URL.
 */
export interface Base58CheckDecodeRequest {
  data: string;
}

`;
const additionalDeclarations = {
  Subscription: appOwnerSettingsDeclaration,
  Avatar: avatarVersionPurgeDeclaration,
  Wallet: walletRequestDeclarations,
  Keys: keyRequestDeclarations
};

// Operations whose argument object has a declared shape (route tokens plus the typed body fields).
const argumentTypes = {
  'Wallet POST avatar/{avatarId}/import/private-key': 'ImportPrivateKeyRequest & { avatarId: string }',
  'Wallet POST avatar/username/{username}/import/private-key': 'ImportPrivateKeyRequest & { username: string }',
  'Wallet POST avatar/email/{email}/import/private-key': 'ImportPrivateKeyRequest & { email: string }',
  'Wallet PUT avatar/{avatarId}/wallet/{walletId}':
    'UpdateWalletRequest & { avatarId: string; walletId: string; providerTypeToLoadSave?: string }',
  'Wallet PUT avatar/username/{username}/wallet/{walletId}':
    'UpdateWalletRequest & { username: string; walletId: string; providerTypeToLoadSave?: string }',
  'Wallet PUT avatar/email/{email}/wallet/{walletId}':
    'UpdateWalletRequest & { email: string; walletId: string; providerTypeToLoadSave?: string }',
  'Keys POST get-private-wifi': 'PrivateWifRequest',
  'Keys POST decode-private-wif': 'DecodePrivateWifRequest',
  'Keys POST base58-check-decode': 'Base58CheckDecodeRequest'
};

const moduleDecls = [];

for (const file of files) {
  const moduleName = file.replace(/\.js$/, '');
  const className = `${moduleName}Module`;
  const src = fs.readFileSync(path.join(modulesDir, file), 'utf8');
  const ops = parseOps(src);
  if (!ops.length || !registeredModules.has(className)) continue;

  const methodLines = ops
    .map((op) => {
      let resultType = moduleName === 'Subscription' && op.verb === 'GET' &&
        op.route === 'app-owner/{appId}/settings' ? '<AppOwnerSettings>' : '';
      if (moduleName === 'Avatar' && op.route === 'version-purge') resultType = '<AvatarVersionPurgeSetting>';
      const argumentType = argumentTypes[`${moduleName} ${op.verb} ${op.route}`];
      const parameter = argumentType ? `args: ${argumentType}` : 'args?: Record<string, any>';
      return `  /** ${op.verb} ${op.prefix}/${op.route} */\n  ${op.jsName}(${parameter}): Promise<OASISResponse${resultType}>;`;
    })
    .join('\n\n');

  const dts = `// AUTO-GENERATED by scripts/generate-types.js - do not hand-edit.
import type { OASISResponse } from '../core/types';

${additionalDeclarations[moduleName] || ''}export declare class ${className} {
  constructor(http: unknown);

${methodLines}
}
`;

  fs.writeFileSync(path.join(modulesDir, `${moduleName}.d.ts`), dts);
  moduleDecls.push({ moduleName, className, clientProp: toCamel(moduleName) });
}

// Shared response/core types.
fs.mkdirSync(path.join(__dirname, '..', 'src', 'core'), { recursive: true });
fs.writeFileSync(
  path.join(__dirname, '..', 'src', 'core', 'types.d.ts'),
  `// AUTO-GENERATED by scripts/generate-types.js - do not hand-edit.
export interface OASISResponse<T = any> {
  isError: boolean;
  message: string | null;
  result: T;
  raw: any;
  statusCode: number;
}

export interface OASISSession {
  avatarId: string;
  username: string;
  email: string;
  firstName?: string;
  lastName?: string;
  jwtToken: string;
  refreshToken?: string;
}
`
);

// Hand-written Auth module declaration (the one non-generated module).
fs.writeFileSync(
  path.join(modulesDir, 'Auth.d.ts'),
  `// Hand-written type declaration for src/modules/Auth.js
import type { OASISResponse, OASISSession } from '../core/types';

export interface LoginCredentials {
  username: string;
  password: string;
}

export interface RegisterData {
  firstName: string;
  lastName: string;
  email: string;
  password: string;
  confirmPassword?: string;
  username?: string;
  avatarType?: string;
  title?: string;
  acceptTerms?: boolean;
}

export declare class AuthModule {
  constructor(http: unknown, tokenStore: unknown, avatarModule: unknown);
  getSession(): OASISSession | null;
  isAuthenticated(): boolean;
  login(credentials: LoginCredentials): Promise<OASISResponse & { session?: OASISSession }>;
  register(data: RegisterData): Promise<OASISResponse & { session?: OASISSession }>;
  logout(): Promise<void>;
}
`
);

// Top-level index.d.ts wiring every module onto OASISClient.
const importLines = moduleDecls
  .map((m) => `import type { ${m.className} } from './src/modules/${m.moduleName}';`)
  .join('\n');
const propLines = moduleDecls.map((m) => `  readonly ${m.clientProp}: ${m.className};`).join('\n');

const indexDts = `// AUTO-GENERATED by scripts/generate-types.js - do not hand-edit.
import type { OASISResponse, OASISSession } from './src/core/types';
import type { AuthModule } from './src/modules/Auth';
import type { ProfileModule } from './src/modules/Profile';
${importLines}

export type { OASISResponse, OASISSession };
export type { AvatarProfileRevision, AvatarProfileChanges, AvatarProfileSnapshot, AvatarProfileDocument, AvatarProfileEdit } from './src/modules/Profile';

export interface OASISClientOptions {
  baseUrl?: string;
  persistSession?: boolean;
  fetchImpl?: typeof fetch;
}

export declare class HttpClient {
  constructor(options?: { baseUrl?: string; tokenStore?: unknown; fetchImpl?: typeof fetch });
  setBaseUrl(baseUrl: string): void;
  request(verb: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, options?: { query?: Record<string, any>; body?: Record<string, any> | FormData; auth?: boolean; token?: string; operationId?: string; idempotencyKey?: string }): Promise<OASISResponse>;
  get(path: string, options?: Record<string, any>): Promise<OASISResponse>;
  post(path: string, options?: Record<string, any>): Promise<OASISResponse>;
  put(path: string, options?: Record<string, any>): Promise<OASISResponse>;
  delete(path: string, options?: Record<string, any>): Promise<OASISResponse>;
}

export declare class TokenStore {
  constructor(options?: { persist?: boolean });
  getSession(): OASISSession | null;
  getToken(): string | null;
  setSession(session: OASISSession | null): void;
  clear(): void;
}

export declare const DEFAULT_BASE_URL: string;

export declare class OASISClient {
  constructor(options?: OASISClientOptions);
  readonly http: HttpClient;
  readonly tokenStore: TokenStore;
  readonly auth: AuthModule;
  readonly profile: ProfileModule;
${propLines}
  setBaseUrl(baseUrl: string): void;
  setToken(jwtToken: string, sessionExtras?: Partial<OASISSession>): void;
}

export default OASISClient;
`;

fs.writeFileSync(path.join(__dirname, '..', 'index.d.ts'), indexDts);

console.log(`Generated .d.ts for ${moduleDecls.length} modules + index.d.ts + core/types.d.ts`);
