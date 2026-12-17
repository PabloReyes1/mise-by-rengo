// FEL settings come from the deployment's .env, one deployment per client
// (each client is its own SAT emisor with its own certifier contract).
//
//   FEL_PROVIDER        none | mock | felplex | digifact   (default none: invoices stay PENDING, nothing is sent)
//   FELPLEX_ENV         stage | production            (default stage)
//   FELPLEX_BASE_URL    optional override of the environment URL
//   FELPLEX_ENTITY_ID   FELplex "empresa" id for branches without their own (Branch.felEntityId)
//   FELPLEX_API_KEY     API key for that entity
//   FELPLEX_API_KEYS    optional JSON {"<entityId>":"<apiKey>"} when establishments have different keys
//
//   DIGIFACT_ENV        test | production             (default test)
//   DIGIFACT_BASE_URL   optional override of the environment URL
//   DIGIFACT_NIT        NIT of the emisor (the client), without dashes
//   DIGIFACT_USER       API user Digifact gave the client (e.g. EMPRESA_TEST)
//   DIGIFACT_PASSWORD
//   DIGIFACT_SELLER_NAME  razón social as registered in the SAT (default: looked up by NIT)
//   DIGIFACT_ESTABLISHMENT  SAT establishment code for branches without Branch.felEstablishmentCode (default 1)
//   DIGIFACT_AFILIACION GEN | PEQ ... (default from FEL_DOC_TYPE)
//   DIGIFACT_FRASES     "tipo:escenario" pairs from the client's RTU, comma separated (default 1:1, or 3:1 for PEQ)
//
//   More emisores (family businesses: each branch registered under a different person's NIT).
//   Digifact's login is per NIT (GT.<NIT>.<user>), so each one has its own user and password.
//   Branch.felNit picks the emisor; empty = the main one above.
//   DIGIFACT_2_NIT, DIGIFACT_2_USER, DIGIFACT_2_PASSWORD, DIGIFACT_2_SELLER_NAME,
//   DIGIFACT_2_FRASES, DIGIFACT_2_DOC_TYPE (FACT | FPEQ), DIGIFACT_2_ESTABLISHMENT … up to DIGIFACT_20_*
//
//   FEL_DOC_TYPE        FACT (contribuyente general, default) | FPEQ / FAPE (pequeño contribuyente)
//   FEL_IVA_RATE        0.12
//   FEL_ALLOW_CF        true to invoice "Consumidor Final" without NIT (SAT limit below)
//   FEL_CF_MAX_TOTAL    2500 — SAT requires NIT or CUI from this amount up
//   FEL_SEND_EMAIL      true to let the certifier email the DTE to the customer's address
//   FEL_TIMEOUT_MS      30000
//   FEL_RETRY_MINUTES   5 — background retry of invoices that never reached the certifier (0 = off)
//   FEL_MAX_ATTEMPTS    5

import type { DteType, FelEnvironment } from './types.js';

export type FelProviderName = 'none' | 'mock' | 'felplex' | 'digifact';

export interface FelConfig {
  provider: FelProviderName;
  environment: FelEnvironment;
  baseUrl: string;
  defaultEntityId: string | null;
  apiKeys: Record<string, string>;
  defaultApiKey: string | null;
  docType: DteType;
  ivaRate: number;
  allowCf: boolean;
  cfMaxTotal: number;
  sendEmail: boolean;
  timeoutMs: number;
  retryMinutes: number;
  maxAttempts: number;
  /** The main emisor (DIGIFACT_*), or the branch's one after emisorConfig(). */
  digifact: DigifactConfig;
  /** Every emisor of this deployment, the main one first. */
  digifactEmisores: DigifactConfig[];
}

export interface DigifactConfig {
  baseUrl: string;
  nit: string;
  user: string;
  password: string;
  sellerName: string | null;
  establishment: string;
  afiliacion: string;
  /** [tipo, escenario] pairs. */
  frases: [string, string][];
  /** Document type this emisor issues (its régimen). */
  docType: DteType;
}

const FELPLEX_URLS: Record<'stage' | 'production', string> = {
  stage: 'https://felplex.stage.plex.lat',
  production: 'https://app.felplex.com',
};

const DIGIFACT_URLS: Record<'stage' | 'production', string> = {
  stage: 'https://testnucgt.digifact.com/api',
  production: 'https://nucgt.digifact.com/gt.com.apinuc/api',
};

const bool = (v: string | undefined, def: boolean) =>
  v == null || v === '' ? def : /^(1|true|yes|si|sí)$/i.test(v.trim());
const num = (v: string | undefined, def: number) =>
  v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : def;

export function felConfig(env: NodeJS.ProcessEnv = process.env): FelConfig {
  const provider = (
    ['none', 'mock', 'felplex', 'digifact'].includes(env.FEL_PROVIDER ?? '')
      ? env.FEL_PROVIDER
      : 'none'
  ) as FelProviderName;
  const felplexEnv = env.FELPLEX_ENV === 'production' ? 'production' : 'stage';
  let apiKeys: Record<string, string> = {};
  if (env.FELPLEX_API_KEYS) {
    try {
      apiKeys = JSON.parse(env.FELPLEX_API_KEYS);
    } catch {
      apiKeys = {};
    }
  }
  const digifactEnv = env.DIGIFACT_ENV === 'production' ? 'production' : 'stage';
  const docType = (env.FEL_DOC_TYPE?.trim().toUpperCase() || 'FACT') as DteType;
  const digifactBase = (env.DIGIFACT_BASE_URL || DIGIFACT_URLS[digifactEnv]).replace(/\/+$/, '');
  const emisor = (p: string, fallbackDocType: DteType): DigifactConfig => {
    const dt = (env[`${p}DOC_TYPE`]?.trim().toUpperCase() || fallbackDocType) as DteType;
    const afiliacion =
      env[`${p}AFILIACION`]?.trim().toUpperCase() || (isSmallTaxpayerType(dt) ? 'PEQ' : 'GEN');
    return {
      baseUrl: digifactBase,
      nit: cleanNit(env[`${p}NIT`]),
      user: env[`${p}USER`]?.trim() ?? '',
      password: env[`${p}PASSWORD`] ?? '',
      sellerName: env[`${p}SELLER_NAME`]?.trim() || null,
      establishment: env[`${p}ESTABLISHMENT`]?.trim() || '1',
      afiliacion,
      frases: parseFrases(env[`${p}FRASES`]?.trim() || (afiliacion === 'PEQ' ? '3:1' : '1:1')),
      docType: dt,
    };
  };
  const main = emisor('DIGIFACT_', docType);
  const emisores = [main];
  for (let n = 2; n <= 20; n++) {
    if (!cleanNit(env[`DIGIFACT_${n}_NIT`])) continue;
    const e = emisor(`DIGIFACT_${n}_`, 'FACT');
    if (!emisores.some((x) => x.nit === e.nit)) emisores.push(e);
  }
  return {
    provider,
    environment:
      provider === 'felplex' ? felplexEnv : provider === 'digifact' ? digifactEnv : 'mock',
    baseUrl:
      provider === 'digifact'
        ? (env.DIGIFACT_BASE_URL || DIGIFACT_URLS[digifactEnv]).replace(/\/+$/, '')
        : (env.FELPLEX_BASE_URL || FELPLEX_URLS[felplexEnv]).replace(/\/+$/, ''),
    defaultEntityId: env.FELPLEX_ENTITY_ID?.trim() || null,
    apiKeys,
    defaultApiKey: env.FELPLEX_API_KEY?.trim() || null,
    docType,
    ivaRate: num(env.FEL_IVA_RATE, 0.12),
    allowCf: bool(env.FEL_ALLOW_CF, false),
    cfMaxTotal: num(env.FEL_CF_MAX_TOTAL, 2500),
    sendEmail: bool(env.FEL_SEND_EMAIL, false),
    timeoutMs: num(env.FEL_TIMEOUT_MS, 30000),
    retryMinutes: num(env.FEL_RETRY_MINUTES, 5),
    maxAttempts: num(env.FEL_MAX_ATTEMPTS, 5),
    digifact: main,
    digifactEmisores: emisores,
  };
}

/** NIT without dashes, spaces or the leading zeros of Digifact's 12-digit form. */
export const cleanNit = (v: string | null | undefined) =>
  (v ?? '')
    .replace(/[\s-]/g, '')
    .replace(/^0+(?=.)/, '')
    .toUpperCase();
const parseFrases = (v: string) =>
  v
    .split(',')
    .map((p) =>
      p
        .trim()
        .split(':')
        .map((x) => x.trim()),
    )
    .filter((p) => p.length === 2 && p[0] && p[1]) as [string, string][];

/**
 * The config as one emisor sees it: `digifact` and `docType` become that NIT's.
 * Empty nit = the main emisor. Null when that NIT has no credentials in the .env.
 * Other providers have a single emisor and come back unchanged.
 */
export function emisorConfig(cfg: FelConfig, nit?: string | null): FelConfig | null {
  if (cfg.provider !== 'digifact') return cfg;
  const want = cleanNit(nit);
  const e = !want ? cfg.digifactEmisores[0] : cfg.digifactEmisores.find((x) => x.nit === want);
  return e ? { ...cfg, digifact: e, docType: e.docType } : null;
}

export function apiKeyFor(cfg: FelConfig, entityId: string): string | null {
  return cfg.apiKeys[entityId] ?? cfg.defaultApiKey;
}

/** Small tax-free-of-IVA-breakdown regimes: the DTE carries no IVA amount. */
export function isSmallTaxpayerType(t: DteType): boolean {
  return t === 'FPEQ' || t === 'FCAP' || t === 'FAPE' || t === 'FCPE';
}

/** What the settings screen may show — never the keys themselves. */
export function felConfigSummary(cfg: FelConfig = felConfig()) {
  return {
    provider: cfg.provider,
    environment: cfg.environment,
    baseUrl: cfg.provider === 'felplex' || cfg.provider === 'digifact' ? cfg.baseUrl : null,
    defaultEntityId: cfg.defaultEntityId,
    hasDefaultApiKey: !!cfg.defaultApiKey,
    entitiesWithOwnKey: Object.keys(cfg.apiKeys),
    docType: cfg.docType,
    ivaRate: cfg.ivaRate,
    allowCf: cfg.allowCf,
    cfMaxTotal: cfg.cfMaxTotal,
    sendEmail: cfg.sendEmail,
    retryMinutes: cfg.retryMinutes,
    maxAttempts: cfg.maxAttempts,
    ...(cfg.provider === 'digifact'
      ? {
          digifact: {
            nit: cfg.digifact.nit,
            user: cfg.digifact.user,
            hasPassword: !!cfg.digifact.password,
            establishment: cfg.digifact.establishment,
            afiliacion: cfg.digifact.afiliacion,
            frases: cfg.digifact.frases.map((f) => f.join(':')).join(', '),
          },
          emisores: cfg.digifactEmisores.map((e) => ({
            nit: e.nit,
            user: e.user,
            hasPassword: !!e.password,
            sellerName: e.sellerName,
            docType: e.docType,
            afiliacion: e.afiliacion,
            frases: e.frases.map((f) => f.join(':')).join(', '),
          })),
        }
      : {}),
  };
}
