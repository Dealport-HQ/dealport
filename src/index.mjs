import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const VERSION = "0.1.10";
export const DEFAULT_BASE_URL = "https://app.dealport.com";
export const MCP_SERVER_URL = "https://app.dealport.com/api/mcp";
export const LLMS_TXT_URL = "https://app.dealport.com/llms.txt";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class DealportError extends Error {
  /**
   * @param {{ status: number; code?: string; message?: string; payload?: Record<string, unknown> | null }} init
   */
  constructor(init) {
    const status = Number(init.status) || 0;
    const payload = init.payload ?? null;
    const code = String(
      init.code ?? payload?.code ?? payload?.error ?? (status ? `http_${status}` : "request_failed"),
    );
    const message = String(init.message ?? payload?.message ?? `Dealport API error (${status || code})`);
    super(message);
    this.name = "DealportError";
    this.status = status;
    this.code = code;
    this.isInsufficientBalance = status === 402;
    this.payload = payload;
  }
}

export function getCredentialsPath(options = {}) {
  const env = options.env ?? process.env;
  const dir =
    options.configDir ??
    env.DP_CONFIG_DIR ??
    (env.XDG_CONFIG_HOME ? join(env.XDG_CONFIG_HOME, "dealport") : join(homedir(), ".config", "dealport"));
  return join(dir, "credentials.json");
}

export function readStoredCredentials(options = {}) {
  const filePath = getCredentialsPath(options);
  if (!existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8"));
    const rawKey = typeof parsed.apiKey === "string" && parsed.apiKey.trim()
      ? parsed.apiKey.trim()
      : typeof parsed.api_key === "string" && parsed.api_key.trim()
        ? parsed.api_key.trim()
        : "";
    if (!parsed || typeof parsed !== "object" || !rawKey) {
      return null;
    }
    const rawBaseUrl = typeof parsed.baseUrl === "string" && parsed.baseUrl.trim()
      ? parsed.baseUrl.trim()
      : typeof parsed.api_url === "string" && parsed.api_url.trim()
        ? parsed.api_url.trim()
        : "";
    return {
      apiKey: rawKey,
      ...(rawBaseUrl ? { baseUrl: rawBaseUrl } : {}),
      ...(typeof parsed.savedAt === "string" ? { savedAt: parsed.savedAt } : {}),
    };
  } catch {
    return null;
  }
}

export function writeStoredCredentials(credentials, options = {}) {
  if (!credentials || typeof credentials.apiKey !== "string" || !credentials.apiKey.trim()) {
    throw new Error("apiKey is required to save Dealport credentials.");
  }
  const filePath = getCredentialsPath(options);
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const cleanBase = typeof credentials.baseUrl === "string" && credentials.baseUrl.trim()
    ? credentials.baseUrl.trim().replace(/\/+$/, "")
    : "";
  const record = {
    apiKey: credentials.apiKey.trim(),
    api_key: credentials.apiKey.trim(),
    ...(cleanBase ? { baseUrl: cleanBase, api_url: cleanBase } : {}),
    savedAt: new Date().toISOString(),
  };
  writeFileSync(filePath, `${JSON.stringify(record, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  try {
    chmodSync(filePath, 0o600);
  } catch {
    // Windows filesystems may ignore POSIX mode bits.
  }
  return filePath;
}

export function clearStoredCredentials(options = {}) {
  const filePath = getCredentialsPath(options);
  if (!existsSync(filePath)) return false;
  rmSync(filePath, { force: true });
  return true;
}

export function resolveApiKey(options = {}) {
  if (typeof options.apiKey === "string" && options.apiKey.trim()) {
    return options.apiKey.trim();
  }
  const env = options.env ?? process.env;
  if (typeof env.DP_API_KEY === "string" && env.DP_API_KEY.trim()) {
    return env.DP_API_KEY.trim();
  }
  const stored = readStoredCredentials(options);
  return stored?.apiKey ?? "";
}

function cleanCsvList(value) {
  if (Array.isArray(value)) {
    return value
      .flatMap((v) => String(v).split(","))
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (typeof value === "string" && value.trim()) {
    return value
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return undefined;
}

export function normalizeCompanyFilters(filters = {}) {
  if (!filters || typeof filters !== "object") return {};
  const out = {};

  const q = filters.q ?? filters.query ?? filters.name_starts_with ?? filters.nameStartsWith;
  if (typeof q === "string" && q.trim()) out.q = q.trim();
  if (typeof filters.state === "string" && filters.state.trim()) out.state = filters.state.trim().toUpperCase();
  if (typeof filters.domain === "string" && filters.domain.trim()) out.domain = filters.domain.trim();

  const naics = Array.isArray(filters.naics)
    ? filters.naics.map((s) => String(s).trim()).filter(Boolean)
    : typeof filters.naics === "string" && filters.naics.trim()
      ? filters.naics.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean)
      : undefined;
  if (naics?.length) out.naics = naics;

  const counties = cleanCsvList(filters.counties ?? filters.county);
  if (counties?.length) out.counties = counties;
  const cities = cleanCsvList(filters.cities ?? filters.city);
  if (cities?.length) out.cities = cities;

  if (filters.markets !== undefined && filters.markets !== null && filters.markets !== "") {
    out.markets = filters.markets;
  }

  const sells = cleanCsvList(filters.sells);
  if (sells?.length) out.sells = sells;

  const storeWords = filters.storeWords ?? filters.store_words ?? filters.words;
  if (Array.isArray(storeWords) && storeWords.length) out.store_words = storeWords;
  else if (typeof storeWords === "string" && storeWords.trim()) out.store_words = storeWords.trim();

  const careTypes = cleanCsvList(filters.careTypes ?? filters.care_types ?? filters.care_type);
  if (careTypes?.length) out.care_types = careTypes;

  const signals = cleanCsvList(filters.signals ?? filters.signal);
  if (signals?.length) out.signals = signals;

  if (typeof filters.order === "string" && filters.order.trim()) out.order = filters.order.trim();

  const numericPairs = [
    ["min_revenue", filters.minRevenue ?? filters.min_revenue],
    ["max_revenue", filters.maxRevenue ?? filters.max_revenue],
    ["min_employees", filters.minEmployees ?? filters.min_employees],
    ["max_employees", filters.maxEmployees ?? filters.max_employees],
    ["owner_businesses", filters.ownerBusinesses ?? filters.owner_businesses],
    ["min_reviews", filters.minReviews ?? filters.min_reviews],
    ["founded_before", filters.foundedBefore ?? filters.founded_before],
    ["signal_days", filters.signalDays ?? filters.signal_days],
    ["limit", filters.limit],
    ["offset", filters.offset],
  ];
  for (const [key, raw] of numericPairs) {
    if (raw !== undefined && raw !== null && raw !== "") {
      out[key] = typeof raw === "number" ? raw : String(raw).trim();
    }
  }

  if (filters.cursor !== undefined && filters.cursor !== null && String(filters.cursor).trim() !== "") {
    out.cursor = String(filters.cursor).trim();
  }

  const boolPairs = [
    ["independent", filters.independent],
    [
      "exclude_franchises",
      filters.excludeFranchises ?? filters.exclude_franchises ?? filters.noFranchises ?? filters.no_franchises,
    ],
    ["size_unknown", filters.sizeUnknown ?? filters.size_unknown],
    ["filed_revenue_only", filters.filedRevenue ?? filters.filed_revenue_only],
    ["medicare", filters.medicare],
    ["owner_operated", filters.ownerOperated ?? filters.owner_operated],
    ["owner_contact", filters.ownerContact ?? filters.owner_contact],
    ["licensed", filters.licensed],
    ["adviser", filters.adviser],
    ["wealth_adviser", filters.wealthAdviser ?? filters.wealth_adviser],
    ["online_store", filters.onlineStore ?? filters.online_store],
  ];
  for (const [key, val] of boolPairs) {
    if (val === true) out[key] = true;
  }

  return out;
}

function filtersToSearchParams(normalized) {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(normalized)) {
    if (value === undefined || value === null) continue;
    if (value === true) {
      qs.set(key, "1");
    } else if (Array.isArray(value)) {
      if (key === "markets") {
        const serialized = value
          .map((m) =>
            typeof m === "string"
              ? m
              : m && typeof m === "object" && m.state
                ? `${m.state}${Array.isArray(m.counties) && m.counties.length ? `:${m.counties.join(",")}` : ""}`
                : "",
          )
          .filter(Boolean)
          .join(";");
        if (serialized) qs.set("markets", serialized);
      } else if (value.length > 0) {
        qs.set(key, value.join(","));
      }
    } else {
      qs.set(key, String(value));
    }
  }
  return qs;
}

export const MARKET_RECORD_TYPES = Object.freeze([
  "company_record",
  "filing",
  "manifest",
  "contract",
  "tax_document",
  "permit",
  "company_document",
  "hiring_signal",
  "news_signal",
]);

export const RECORD_TYPES = MARKET_RECORD_TYPES;

export function normalizeMarketRecordFilters(filters = {}) {
  if (!filters || typeof filters !== "object") return {};
  const out = {};
  const rawType = filters.recordType ?? filters.record_type ?? filters.type ?? filters.family;
  if (typeof rawType === "string" && rawType.trim()) out.record_type = rawType.trim().toLowerCase();
  if (typeof filters.subtype === "string" && filters.subtype.trim()) out.subtype = filters.subtype.trim();
  const sourceId = filters.sourceId ?? filters.source_id ?? filters.source;
  if (typeof sourceId === "string" && sourceId.trim()) out.source_id = sourceId.trim();
  if (typeof filters.q === "string" && filters.q.trim()) out.q = filters.q.trim();
  if (typeof filters.state === "string" && filters.state.trim()) out.state = filters.state.trim().toUpperCase();
  if (typeof filters.city === "string" && filters.city.trim()) out.city = filters.city.trim();
  if (typeof filters.zip === "string" && filters.zip.trim()) out.zip = filters.zip.trim();
  const companyId = filters.companyId ?? filters.company_id ?? filters.company;
  if (typeof companyId === "string" && companyId.trim()) out.company_id = companyId.trim();
  if (typeof filters.ein === "string" && filters.ein.trim()) out.ein = filters.ein.replace(/\D+/g, "");
  if (typeof filters.naics === "string" && filters.naics.trim()) out.naics = filters.naics.trim();

  const minAmt = filters.minAmountUsd ?? filters.min_amount_usd ?? filters.minAmount ?? filters.min_amount;
  if (minAmt !== undefined && minAmt !== null && minAmt !== "") {
    out.min_amount = typeof minAmt === "number" ? minAmt : String(minAmt).trim();
  }
  const maxAmt = filters.maxAmountUsd ?? filters.max_amount_usd ?? filters.maxAmount ?? filters.max_amount;
  if (maxAmt !== undefined && maxAmt !== null && maxAmt !== "") {
    out.max_amount = typeof maxAmt === "number" ? maxAmt : String(maxAmt).trim();
  }

  const filedAfter = filters.filedAfter ?? filters.filed_after ?? filters.filedSince ?? filters.filed_since;
  if (typeof filedAfter === "string" && filedAfter.trim()) out.filed_after = filedAfter.trim();
  const filedBefore = filters.filedBefore ?? filters.filed_before ?? filters.filedUntil ?? filters.filed_until;
  if (typeof filedBefore === "string" && filedBefore.trim()) out.filed_before = filedBefore.trim();

  if (filters.hasPrincipal === true || filters.has_principal === true) {
    out.has_principal = true;
  }
  if (filters.limit !== undefined && filters.limit !== null && filters.limit !== "") {
    out.limit = typeof filters.limit === "number" ? filters.limit : String(filters.limit).trim();
  }
  if (filters.offset !== undefined && filters.offset !== null && filters.offset !== "") {
    out.offset = typeof filters.offset === "number" ? filters.offset : String(filters.offset).trim();
  }
  if (filters.cursor !== undefined && filters.cursor !== null && String(filters.cursor).trim() !== "") {
    out.cursor = String(filters.cursor).trim();
  }
  return out;
}

function marketFiltersToSearchParams(normalized, { preview = false } = {}) {
  const qs = new URLSearchParams();
  if (preview) qs.set("preview", "1");
  for (const [key, value] of Object.entries(normalized)) {
    if (value === undefined || value === null || value === "") continue;
    if (value === true) qs.set(key, "1");
    else qs.set(key, String(value));
  }
  return qs;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class Dealport {
  /**
   * @param {string | {
   *   apiKey?: string;
   *   baseUrl?: string;
   *   fetch?: typeof globalThis.fetch;
   *   timeoutMs?: number;
   *   configDir?: string;
   *   env?: Record<string, string | undefined>;
   * }} [optionsOrKey]
   */
  constructor(optionsOrKey = {}) {
    const opts = typeof optionsOrKey === "string" ? { apiKey: optionsOrKey } : (optionsOrKey ?? {});
    const env = opts.env ?? process.env;
    const stored = readStoredCredentials({ configDir: opts.configDir, env });

    this.apiKey = resolveApiKey({ apiKey: opts.apiKey, configDir: opts.configDir, env });
    const rawBase = opts.baseUrl ?? env.DP_API_URL ?? stored?.baseUrl ?? DEFAULT_BASE_URL;
    this.baseUrl = String(rawBase).trim().replace(/\/+$/, "") || DEFAULT_BASE_URL;
    this.fetchImpl = opts.fetch ?? globalThis.fetch;
    this.timeoutMs = typeof opts.timeoutMs === "number" && opts.timeoutMs > 0 ? opts.timeoutMs : 60_000;

    if (typeof this.fetchImpl !== "function") {
      throw new Error("Global fetch is unavailable; use Node.js 20+ or pass a custom fetch implementation.");
    }

    this.webhooks = {
      list: (params = {}) => {
        const qs = new URLSearchParams();
        const projectId = params?.projectId ?? params?.project_id;
        if (projectId) qs.set("project_id", String(projectId));
        return this.request(`/api/v1/watch/webhooks${qs.toString() ? `?${qs.toString()}` : ""}`);
      },
      create: (input) => {
        const targetUrl = input?.targetUrl ?? input?.target_url ?? input?.url;
        if (!targetUrl || typeof targetUrl !== "string") {
          throw new DealportError({ status: 400, code: "bad_request", message: "targetUrl is required." });
        }
        return this.request("/api/v1/watch/webhooks", {
          method: "POST",
          body: {
            target_url: targetUrl,
            ...(input.name ? { name: input.name } : {}),
            ...(input.projectId || input.project_id ? { project_id: input.projectId ?? input.project_id } : {}),
            ...(input.eventTypes || input.event_types ? { event_types: input.eventTypes ?? input.event_types } : {}),
            ...(input.signalCategories || input.signal_categories
              ? { signal_categories: input.signalCategories ?? input.signal_categories }
              : {}),
          },
        });
      },
      test: (webhookIdOrInput) => {
        const webhookId =
          typeof webhookIdOrInput === "string"
            ? webhookIdOrInput
            : (webhookIdOrInput?.webhookId ?? webhookIdOrInput?.webhook_id ?? webhookIdOrInput?.id);
        if (!webhookId) {
          throw new DealportError({ status: 400, code: "bad_request", message: "webhookId is required." });
        }
        return this.request("/api/v1/watch/webhooks", {
          method: "POST",
          body: { action: "test", webhook_id: String(webhookId) },
        });
      },
      update: (input) => {
        const webhookId = input?.webhookId ?? input?.webhook_id ?? input?.id;
        if (!webhookId) {
          throw new DealportError({ status: 400, code: "bad_request", message: "webhookId is required." });
        }
        return this.request("/api/v1/watch/webhooks", {
          method: "PATCH",
          body: {
            webhook_id: String(webhookId),
            ...(typeof input.active === "boolean" ? { active: input.active } : {}),
            ...(typeof input.name === "string" ? { name: input.name } : {}),
            ...(input.projectId !== undefined || input.project_id !== undefined
              ? { project_id: input.projectId ?? input.project_id }
              : {}),
            ...(input.eventTypes || input.event_types ? { event_types: input.eventTypes ?? input.event_types } : {}),
            ...(input.signalCategories || input.signal_categories
              ? { signal_categories: input.signalCategories ?? input.signal_categories }
              : {}),
          },
        });
      },
      delete: (webhookIdOrInput) => {
        const webhookId =
          typeof webhookIdOrInput === "string"
            ? webhookIdOrInput
            : (webhookIdOrInput?.webhookId ?? webhookIdOrInput?.webhook_id ?? webhookIdOrInput?.id);
        if (!webhookId) {
          throw new DealportError({ status: 400, code: "bad_request", message: "webhookId is required." });
        }
        const idStr = String(webhookId);
        return this.request(`/api/v1/watch/webhooks?webhook_id=${encodeURIComponent(idStr)}`, {
          method: "DELETE",
          body: { webhook_id: idStr },
        });
      },
    };

    this.blocklist = {
      list: (params = {}) => {
        const qs = new URLSearchParams();
        if (params?.reason) qs.set("reason", String(params.reason));
        return this.request(`/api/v1/blocklist${qs.toString() ? `?${qs.toString()}` : ""}`);
      },
      add: (entriesOrInput, options = {}) => {
        const entries = Array.isArray(entriesOrInput)
          ? entriesOrInput
          : typeof entriesOrInput === "string"
            ? entriesOrInput.split(",").map((s) => s.trim()).filter(Boolean)
            : (entriesOrInput?.entries ?? []);
        const reason =
          options?.reason ??
          options?.defaultReason ??
          options?.default_reason ??
          ( !Array.isArray(entriesOrInput) && typeof entriesOrInput === "object"
            ? (entriesOrInput?.reason ?? entriesOrInput?.defaultReason ?? entriesOrInput?.default_reason)
            : undefined);
        return this.request("/api/v1/blocklist", {
          method: "POST",
          body: {
            entries,
            ...(reason ? { default_reason: reason } : {}),
          },
        });
      },
      remove: (input = {}) => {
        const body = {};
        const blockId = input.blockId ?? input.block_id;
        const companyName = input.companyName ?? input.company_name;
        if (blockId) body.block_id = String(blockId);
        if (input.domain) body.domain = String(input.domain);
        if (companyName) body.company_name = String(companyName);
        return this.request("/api/v1/blocklist", { method: "DELETE", body });
      },
    };

    this.flags = {
      list: (params = {}) => {
        const qs = new URLSearchParams();
        const companyId = params.companyId ?? params.company_id ?? params.company;
        const flagType = params.flagType ?? params.flag_type ?? params.type;
        if (companyId) qs.set("company_id", String(companyId));
        if (flagType) qs.set("flag_type", String(flagType));
        if (params.status) qs.set("status", String(params.status));
        if (params.limit != null) qs.set("limit", String(params.limit));
        return this.request(`/api/v1/flags${qs.toString() ? `?${qs.toString()}` : ""}`);
      },
      create: (input) => {
        const companyId = input?.companyId ?? input?.company_id ?? input?.company;
        const flagType = input?.flagType ?? input?.flag_type ?? input?.type;
        return this.request("/api/v1/flags", {
          method: "POST",
          body: {
            company_id: companyId,
            flag_type: flagType,
            summary: input?.summary,
            ...(input?.fieldName || input?.field_name ? { field_name: input.fieldName ?? input.field_name } : {}),
            ...(input?.suggestedFix || input?.suggested_fix
              ? { suggested_fix: input.suggestedFix ?? input.suggested_fix }
              : {}),
            ...(input?.sourceUrl || input?.source_url ? { source_url: input.sourceUrl ?? input.source_url } : {}),
            ...(input?.agentLabel || input?.agent_label ? { agent_label: input.agentLabel ?? input.agent_label } : {}),
            ...(input?.via ? { via: input.via } : {}),
          },
        });
      },
      resolve: (input) => {
        const flagId = input?.flagId ?? input?.flag_id ?? input?.id;
        return this.request("/api/v1/flags", {
          method: "PATCH",
          body: {
            flag_id: flagId,
            status: input?.status,
            ...(input?.resolutionNote || input?.resolution_note
              ? { resolution_note: input.resolutionNote ?? input.resolution_note }
              : {}),
            ...(input?.resolvedBy || input?.resolved_by ? { resolved_by: input.resolvedBy ?? input.resolved_by } : {}),
          },
        });
      },
    };

    this.avery = {
      status: () => this.request("/api/v1/avery"),
      reachOut: (input = {}) => {
        const body = {
          action: "reach_out",
          ...(input.suggestionId || input.suggestion_id
            ? { suggestion_id: input.suggestionId ?? input.suggestion_id }
            : {}),
          ...(input.companyId || input.company_id ? { company_id: input.companyId ?? input.company_id } : {}),
          ...(input.companyName || input.company_name ? { company_name: input.companyName ?? input.company_name } : {}),
          ...(input.domain ? { domain: input.domain } : {}),
          ...(input.mode ? { mode: input.mode } : {}),
          ...(input.intent ? { intent: input.intent } : {}),
          ...(typeof input.allowPartnerships === "boolean" || typeof input.allow_partnerships === "boolean"
            ? { allow_partnerships: input.allowPartnerships ?? input.allow_partnerships }
            : {}),
          ...(input.message ? { message: input.message } : {}),
        };
        return this.request("/api/v1/avery", { method: "POST", body });
      },
      acceptIntro: (conversationIdOrInput) => {
        const conversationId =
          typeof conversationIdOrInput === "string"
            ? conversationIdOrInput
            : (conversationIdOrInput?.conversationId ?? conversationIdOrInput?.conversation_id);
        if (!conversationId) {
          throw new DealportError({ status: 400, code: "bad_request", message: "conversationId is required." });
        }
        return this.request("/api/v1/avery", {
          method: "POST",
          body: { action: "accept_intro", conversation_id: String(conversationId) },
        });
      },
      setAutoAccept: (enabled) =>
        this.request("/api/v1/avery", {
          method: "POST",
          body: { action: "set_auto_accept", enabled: Boolean(enabled) },
        }),
    };

    this.playbooks = {
      list: (params = {}) => this.listPlaybooks(params),
      get: (playbookIdOrInput) => this.getPlaybook(playbookIdOrInput),
      save: (input = {}) => this.savePlaybook(input),
    };

    this.projects = {
      list: () => this.listProjects(),
      leads: (projectId, params = {}) => this.getProjectLeads(projectId, params),
      create: (input = {}) => this.createProject(input),
      addRecords: (projectId, input = {}) => this.addToProject({ ...(input ?? {}), projectId }),
      source: (projectId, patch) => this.projectSource(projectId, patch),
      getSource: (projectId) => this.getProjectSource(projectId),
      updateSource: (projectId, patch = {}) => this.updateProjectSource(projectId, patch),
      run: (projectId, input = {}) => this.runProject(projectId, input),
      runStatus: (projectId, batchId) => this.getProjectRunStatus(projectId, batchId),
    };
  }

  async request(path, options = {}) {
    const method = options.method ?? "GET";
    const requireAuth = options.requireAuth !== false;

    if (requireAuth && !this.apiKey) {
      throw new DealportError({
        status: 401,
        code: "missing_api_key",
        message:
          "Missing Dealport API key. Run `npx dealport login --key dp_live_...` (create one at https://app.dealport.com/connect?tab=keys) or set DP_API_KEY.",
      });
    }

    const headers = {
      Accept: "application/json",
      "User-Agent": `dealport-js/${VERSION}`,
      ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
      ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(options.headers ?? {}),
    };

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? this.timeoutMs);

    let res;
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
        signal: options.signal ?? controller.signal,
      });
    } catch (err) {
      throw new DealportError({
        status: 0,
        code: "network_error",
        message: err instanceof Error ? err.message : "Network request failed",
      });
    } finally {
      clearTimeout(timeout);
    }

    const text = typeof res.text === "function" ? await res.text().catch(() => "") : "";
    let payload = null;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = null;
      }
    } else if (typeof res.json === "function") {
      payload = await res.json().catch(() => null);
    }

    if (!res.ok) {
      const nested = payload?.data && typeof payload.data === "object" ? payload.data : null;
      throw new DealportError({
        status: res.status,
        code: payload?.code ?? payload?.error ?? nested?.code ?? nested?.error ?? `http_${res.status}`,
        message: payload?.message ?? nested?.message ?? `Request failed with status ${res.status}`,
        payload: payload ?? (text ? { raw: text } : null),
      });
    }

    return payload ?? {};
  }

  health() {
    return this.request("/api/v1/health", { requireAuth: false });
  }

  balance() {
    return this.request("/api/v1/balance");
  }

  previewCompanies(filters = {}) {
    const normalized = normalizeCompanyFilters(filters);
    delete normalized.cursor;
    return this.request("/api/v1/companies/preview", { method: "POST", body: normalized });
  }

  searchCompanies(filters = {}) {
    const normalized = normalizeCompanyFilters(filters);
    const qs = filtersToSearchParams(normalized);
    const suffix = qs.toString();
    return this.request(`/api/v1/companies${suffix ? `?${suffix}` : ""}`);
  }

  searchBuildings(params) {
    if (!params || typeof params.borough !== "string" || !params.borough.trim()) {
      throw new DealportError({
        status: 400,
        code: "bad_request",
        message: "borough is required (MN, BK, QN, BX, or SI).",
      });
    }
    const qs = new URLSearchParams();
    qs.set("borough", params.borough.trim().toUpperCase());
    const minUnits = params.minUnits ?? params.min_units;
    const loanDueBy = params.loanDueBy ?? params.loan_due_by;
    const loanHolder = params.loanHolder ?? params.loan_holder;
    if (minUnits != null) qs.set("min_units", String(minUnits));
    if (params.q) qs.set("q", String(params.q));
    if (loanDueBy != null) qs.set("loan_due_by", String(loanDueBy));
    if (loanHolder) qs.set("loan_holder", String(loanHolder));
    if (params.signal) qs.set("signal", String(params.signal));
    if (params.limit != null) qs.set("limit", String(params.limit));
    if (params.cursor != null) qs.set("cursor", String(params.cursor));
    return this.request(`/api/v1/buildings?${qs.toString()}`);
  }

  researchBuildingOwners(bblsOrInput, options = {}) {
    const isInputObj =
      bblsOrInput !== null && typeof bblsOrInput === "object" && !Array.isArray(bblsOrInput);
    const rawBbls = isInputObj ? bblsOrInput.bbls : bblsOrInput;
    const bbls = cleanCsvList(rawBbls) ?? [];
    if (bbls.length === 0) {
      throw new DealportError({
        status: 400,
        code: "bad_request",
        message: "At least one 10-digit NYC BBL is required.",
      });
    }
    const opts = isInputObj ? bblsOrInput : (options ?? {});
    const projectId = opts.projectId ?? opts.project_id;
    const projectName = opts.projectName ?? opts.project_name ?? opts.project;
    const confirmMaxUsd = opts.confirmMaxUsd ?? opts.confirm_max_usd;
    return this.request("/api/v1/buildings/owners", {
      method: "POST",
      body: {
        bbls,
        ...(projectId ? { project_id: String(projectId) } : {}),
        ...(projectName ? { project_name: String(projectName) } : {}),
        ...(confirmMaxUsd !== undefined && confirmMaxUsd !== null
          ? { confirm_max_usd: Number(confirmMaxUsd) }
          : {}),
      },
    });
  }

  getRecord(id, options = {}) {
    if (!id || typeof id !== "string" || !id.trim()) {
      throw new DealportError({ status: 400, code: "bad_request", message: "Record id is required." });
    }
    const includeSite = Boolean(options?.includeSite || options?.include_site);
    const suffix = includeSite ? "?include_site=1" : "";
    return this.request(`/api/v1/records/${encodeURIComponent(id.trim())}${suffix}`);
  }

  getRecordEvidence(id) {
    if (!id || typeof id !== "string" || !id.trim()) {
      throw new DealportError({ status: 400, code: "bad_request", message: "Record UUID is required." });
    }
    return this.request(`/api/v1/records/${encodeURIComponent(id.trim())}/evidence`);
  }

  fetchPages(input) {
    if (typeof input === "string" || Array.isArray(input)) {
      const list = (Array.isArray(input) ? input : [input]).map((s) => String(s).trim()).filter(Boolean);
      const companyIds = list.filter((t) => UUID_RE.test(t));
      const domains = list.filter((t) => !UUID_RE.test(t));
      return this.request("/api/v1/pages", {
        method: "POST",
        body: {
          ...(companyIds.length ? { company_ids: companyIds } : {}),
          ...(domains.length ? { domains } : {}),
        },
      });
    }
    const companyIds = input?.companyIds ?? input?.company_ids;
    const domains = input?.domains ?? (input?.domain ? [input.domain] : undefined);
    const targets = input?.targets ?? (input?.target ? [input.target] : undefined);
    const paths = cleanCsvList(input?.paths);
    const forceRefresh = Boolean(input?.forceRefresh ?? input?.force_refresh);
    return this.request("/api/v1/pages", {
      method: "POST",
      body: {
        ...(companyIds?.length ? { company_ids: companyIds } : {}),
        ...(domains?.length ? { domains } : {}),
        ...(targets?.length ? { targets } : {}),
        ...(paths?.length ? { paths } : {}),
        ...(forceRefresh ? { force_refresh: true } : {}),
      },
    });
  }

  matchCompanies(input) {
    const projectName = input?.projectName ?? input?.project_name ?? input?.project;
    const projectId = input?.projectId ?? input?.project_id;
    return this.request("/api/v1/companies/match", {
      method: "POST",
      body: {
        ...(typeof input?.csv === "string" ? { csv: input.csv } : {}),
        ...(Array.isArray(input?.items) ? { items: input.items } : {}),
        ...(input?.watch ? { watch: true } : {}),
        ...(projectName ? { project_name: String(projectName) } : {}),
        ...(projectId ? { project_id: String(projectId) } : {}),
      },
    });
  }

  findOwner(companyIdOrInput, options = {}) {
    if (companyIdOrInput && typeof companyIdOrInput === "object" && !companyIdOrInput.companyId && !companyIdOrInput.company_id) {
      const llcName = companyIdOrInput.llcName ?? companyIdOrInput.llc_name ?? companyIdOrInput.entityName ?? companyIdOrInput.entity_name;
      const propertyAddress = companyIdOrInput.propertyAddress ?? companyIdOrInput.property_address ?? companyIdOrInput.address;
      if (llcName || propertyAddress) {
        return this.resolveLlcOwner(companyIdOrInput);
      }
    }
    const companyId =
      typeof companyIdOrInput === "string"
        ? companyIdOrInput
        : (companyIdOrInput?.companyId ?? companyIdOrInput?.company_id);
    const person =
      typeof companyIdOrInput === "string" ? options?.person : (companyIdOrInput?.person ?? options?.person);
    if (!companyId || typeof companyId !== "string") {
      throw new DealportError({ status: 400, code: "bad_request", message: "companyId, llcName, or propertyAddress is required." });
    }
    return this.request("/api/v1/owners", {
      method: "POST",
      body: {
        company_id: companyId.trim(),
        ...(person ? { person: String(person) } : {}),
      },
    });
  }

  lookupProperty(addressOrInput, options = {}) {
    const opts = typeof addressOrInput === "string" ? { address: addressOrInput, ...options } : (addressOrInput ?? {});
    const address = opts.address;
    const bbl = opts.bbl;
    if ((!address || typeof address !== "string" || !address.trim()) && (!bbl || typeof bbl !== "string" || !bbl.trim())) {
      throw new DealportError({ status: 400, code: "bad_request", message: "address or bbl is required." });
    }
    return this.request("/api/v1/properties/lookup", {
      method: "POST",
      body: {
        ...(address ? { address: String(address).trim() } : {}),
        ...(opts.city ? { city: String(opts.city).trim() } : {}),
        ...(opts.state ? { state: String(opts.state).trim() } : {}),
        ...(opts.zip ? { zip: String(opts.zip).trim() } : {}),
        ...(opts.apn ? { apn: String(opts.apn).trim() } : {}),
        ...(bbl ? { bbl: String(bbl).trim() } : {}),
        ...(opts.includePermits || opts.include_permits ? { include_permits: true } : {}),
      },
    });
  }

  resolveLlcOwner(llcOrInput, options = {}) {
    const opts = typeof llcOrInput === "string" ? { llcName: llcOrInput, ...options } : (llcOrInput ?? {});
    const llcName = opts.llcName ?? opts.llc_name ?? opts.entityName ?? opts.entity_name;
    const propertyAddress = opts.propertyAddress ?? opts.property_address ?? opts.address;
    const companyId = opts.companyId ?? opts.company_id;
    if (!llcName && !propertyAddress && !companyId) {
      throw new DealportError({ status: 400, code: "bad_request", message: "llcName, propertyAddress, or companyId is required." });
    }
    const mailingAddress = opts.mailingAddress ?? opts.mailing_address;
    const careOf = opts.careOf ?? opts.care_of;
    return this.request("/api/v1/owners/resolve", {
      method: "POST",
      body: {
        ...(llcName ? { llc_name: String(llcName).trim() } : {}),
        ...(opts.state ? { state: String(opts.state).trim() } : {}),
        ...(opts.city ? { city: String(opts.city).trim() } : {}),
        ...(mailingAddress ? { mailing_address: String(mailingAddress).trim() } : {}),
        ...(careOf ? { care_of: String(careOf).trim() } : {}),
        ...(propertyAddress ? { property_address: String(propertyAddress).trim() } : {}),
        ...(companyId ? { company_id: String(companyId).trim() } : {}),
        ...(opts.person ? { person: String(opts.person).trim() } : {}),
      },
    });
  }

  getConnections(params = {}) {
    const qs = new URLSearchParams();
    if (params.limit != null) qs.set("limit", String(params.limit));
    return this.request(`/api/v1/connections${qs.toString() ? `?${qs.toString()}` : ""}`);
  }

  saveSocialProfile(input = {}) {
    return this.request("/api/v1/connections", {
      method: "POST",
      body: {
        action: "save_profile",
        ...(input.xHandle !== undefined || input.x_handle !== undefined ? { x_handle: input.xHandle ?? input.x_handle } : {}),
        ...(input.linkedinUrl !== undefined || input.linkedin_url !== undefined ? { linkedin_url: input.linkedinUrl ?? input.linkedin_url } : {}),
        ...(input.instagramHandle !== undefined || input.instagram_handle !== undefined ? { instagram_handle: input.instagramHandle ?? input.instagram_handle } : {}),
        ...(input.tiktokHandle !== undefined || input.tiktok_handle !== undefined ? { tiktok_handle: input.tiktokHandle ?? input.tiktok_handle } : {}),
      },
    });
  }

  findConnection(personOrInput, options = {}) {
    const opts = typeof personOrInput === "string" ? { personName: personOrInput, ...options } : (personOrInput ?? {});
    const targetObj = opts.target && typeof opts.target === "object" ? opts.target : opts;
    const personName = targetObj.personName ?? targetObj.person_name ?? targetObj.person;
    if (!personName || typeof personName !== "string" || !personName.trim()) {
      throw new DealportError({ status: 400, code: "bad_request", message: "personName is required." });
    }
    const originObj = opts.origin && typeof opts.origin === "object" ? opts.origin : null;
    const myX = originObj?.xHandle ?? originObj?.x_handle ?? opts.myXHandle ?? opts.my_x_handle;
    const myLi = originObj?.linkedinUrl ?? originObj?.linkedin_url ?? opts.myLinkedinUrl ?? opts.my_linkedin_url;
    const myIg = originObj?.instagramHandle ?? originObj?.instagram_handle ?? opts.myInstagramHandle ?? opts.my_instagram_handle;
    return this.request("/api/v1/connections", {
      method: "POST",
      body: {
        ...(myX || myLi || myIg
          ? {
              origin: {
                ...(myX ? { x_handle: String(myX) } : {}),
                ...(myLi ? { linkedin_url: String(myLi) } : {}),
                ...(myIg ? { instagram_handle: String(myIg) } : {}),
              },
            }
          : {}),
        target: {
          person_name: String(personName).trim(),
          ...(targetObj.companyName || targetObj.company_name ? { company_name: String(targetObj.companyName ?? targetObj.company_name) } : {}),
          ...(targetObj.companyDomain || targetObj.company_domain ? { company_domain: String(targetObj.companyDomain ?? targetObj.company_domain) } : {}),
          ...(targetObj.xHandle || targetObj.x_handle ? { x_handle: String(targetObj.xHandle ?? targetObj.x_handle) } : {}),
          ...(targetObj.linkedinUrl || targetObj.linkedin_url ? { linkedin_url: String(targetObj.linkedinUrl ?? targetObj.linkedin_url) } : {}),
          ...(targetObj.city ? { city: String(targetObj.city) } : {}),
          ...(targetObj.state ? { state: String(targetObj.state) } : {}),
        },
      },
    });
  }

  scanFollowers(handleOrInput, options = {}) {
    const opts = typeof handleOrInput === "string" ? { handle: handleOrInput, ...options } : (handleOrInput ?? {});
    if (!opts.handle || typeof opts.handle !== "string" || !opts.handle.trim()) {
      throw new DealportError({ status: 400, code: "bad_request", message: "handle is required." });
    }
    const icpPrompt = opts.icpPrompt ?? opts.icp_prompt ?? opts.icp;
    const projectId = opts.projectId ?? opts.project_id;
    return this.request("/api/v1/followers/scan", {
      method: "POST",
      body: {
        platform: opts.platform ? String(opts.platform).trim().toLowerCase() : "x",
        handle: opts.handle.trim(),
        ...(opts.limit != null ? { limit: Number(opts.limit) } : {}),
        ...(icpPrompt ? { icp_prompt: String(icpPrompt) } : {}),
        ...(projectId ? { project_id: String(projectId) } : {}),
      },
    });
  }

  findContact(companyIdOrInput, options = {}) {
    const companyId =
      typeof companyIdOrInput === "string"
        ? companyIdOrInput
        : (companyIdOrInput?.companyId ?? companyIdOrInput?.company_id);
    const person =
      typeof companyIdOrInput === "string" ? options?.person : (companyIdOrInput?.person ?? options?.person);
    const role = typeof companyIdOrInput === "string" ? options?.role : (companyIdOrInput?.role ?? options?.role);
    if (!companyId || typeof companyId !== "string") {
      throw new DealportError({ status: 400, code: "bad_request", message: "companyId is required." });
    }
    return this.request("/api/v1/contacts", {
      method: "POST",
      body: {
        company_id: companyId.trim(),
        ...(person ? { person: String(person) } : {}),
        ...(role ? { role: String(role) } : {}),
      },
    });
  }

  async researchCompany(companyIdOrInput, options = {}) {
    const companyId =
      typeof companyIdOrInput === "string"
        ? companyIdOrInput
        : (companyIdOrInput?.companyId ?? companyIdOrInput?.company_id);
    const opts = typeof companyIdOrInput === "object" && companyIdOrInput !== null ? companyIdOrInput : options;
    if (!companyId || typeof companyId !== "string") {
      throw new DealportError({ status: 400, code: "bad_request", message: "companyId is required." });
    }
    const initial = await this.request("/api/v1/research", {
      method: "POST",
      body: { company_id: companyId.trim() },
    });
    if (!opts?.poll) return initial;
    return this.#pollResearchUntilDone(initial, opts);
  }

  async getResearch(researchId, options = {}) {
    if (!researchId || typeof researchId !== "string") {
      throw new DealportError({ status: 400, code: "bad_request", message: "researchId is required." });
    }
    const res = await this.request(`/api/v1/research/${encodeURIComponent(researchId.trim())}`);
    if (!options?.poll) return res;
    return this.#pollResearchUntilDone(res, options);
  }

  async #pollResearchUntilDone(initialPayload, options = {}) {
    let current = initialPayload;
    const researchId = current?.data?.research_id ?? current?.research_id;
    if (!researchId) return current;
    const intervalMs = Math.max(50, Number(options.pollIntervalMs ?? 2000));
    const maxWaitMs = Math.max(intervalMs, Number(options.timeoutMs ?? 300_000));
    const deadline = Date.now() + maxWaitMs;

    while ((current?.data?.status ?? current?.status) === "running") {
      if (Date.now() >= deadline) {
        throw new DealportError({
          status: 408,
          code: "research_poll_timeout",
          message: `Timed out waiting for research ${researchId} to complete.`,
          payload: current,
        });
      }
      await sleep(intervalMs);
      current = await this.request(`/api/v1/research/${encodeURIComponent(researchId)}`);
    }
    return current;
  }

  annotateCompanies(input) {
    const items = input?.items ?? input?.annotations;
    const companyId = input?.companyId ?? input?.company_id;
    const body = {
      ...(Array.isArray(items)
        ? {
            items: items.map((item) => ({
              company_id: item.companyId ?? item.company_id,
              ...(item.score !== undefined ? { score: item.score } : {}),
              ...(item.verdict !== undefined ? { verdict: item.verdict } : {}),
              ...(item.rationale !== undefined ? { rationale: item.rationale } : {}),
              ...(item.customFields || item.custom_fields
                ? { custom_fields: item.customFields ?? item.custom_fields }
                : {}),
            })),
          }
        : {}),
      ...(companyId ? { company_id: companyId } : {}),
      ...(input?.score !== undefined ? { score: input.score } : {}),
      ...(input?.verdict !== undefined ? { verdict: input.verdict } : {}),
      ...(input?.rationale !== undefined ? { rationale: input.rationale } : {}),
      ...(input?.customFields || input?.custom_fields
        ? { custom_fields: input.customFields ?? input.custom_fields }
        : {}),
      ...(input?.agentLabel || input?.agent_label ? { agent_label: input.agentLabel ?? input.agent_label } : {}),
      ...(input?.projectId || input?.project_id ? { project_id: input.projectId ?? input.project_id } : {}),
      ...(input?.projectName || input?.project_name ? { project_name: input.projectName ?? input.project_name } : {}),
      ...(typeof input?.watch === "boolean" ? { watch: input.watch } : {}),
      ...(input?.via ? { via: input.via } : {}),
    };
    return this.request("/api/v1/annotations", { method: "POST", body });
  }

  listAnnotations(params = {}) {
    const qs = new URLSearchParams();
    const companyIds = cleanCsvList(params.companyIds ?? params.company_ids ?? params.company);
    if (companyIds?.length) qs.set("company_ids", companyIds.join(","));
    if (params.verdict) qs.set("verdict", String(params.verdict));
    const minScore = params.minScore ?? params.min_score;
    if (minScore != null) qs.set("min_score", String(minScore));
    if (params.limit != null) qs.set("limit", String(params.limit));
    return this.request(`/api/v1/annotations${qs.toString() ? `?${qs.toString()}` : ""}`);
  }

  deleteAnnotations(companyIdsOrInput) {
    const companyIds = Array.isArray(companyIdsOrInput)
      ? companyIdsOrInput
      : cleanCsvList(companyIdsOrInput?.companyIds ?? companyIdsOrInput?.company_ids ?? companyIdsOrInput) ?? [];
    return this.request("/api/v1/annotations", {
      method: "DELETE",
      body: { company_ids: companyIds },
    });
  }

  saveList(input) {
    const companyIds = input?.companyIds ?? input?.company_ids;
    return this.request("/api/v1/lists/save", {
      method: "POST",
      body: {
        ...(Array.isArray(companyIds) ? { companyIds } : {}),
        ...(input?.projectId || input?.project_id ? { projectId: input.projectId ?? input.project_id } : {}),
        ...(input?.projectName || input?.project_name ? { projectName: input.projectName ?? input.project_name } : {}),
        ...(typeof input?.watch === "boolean" ? { watch: input.watch } : {}),
        ...(typeof input?.createEmpty === "boolean" ? { createEmpty: input.createEmpty } : {}),
        ...(input?.workspaceId || input?.workspace_id
          ? { workspaceId: input.workspaceId ?? input.workspace_id }
          : {}),
      },
    });
  }

  listPlaybooks(params = {}) {
    const qs = new URLSearchParams();
    const playbookId = params?.playbookId ?? params?.playbook_id;
    if (playbookId) qs.set("playbook_id", String(playbookId).trim());
    return this.request(`/api/v1/playbooks${qs.toString() ? `?${qs.toString()}` : ""}`);
  }

  getPlaybook(playbookIdOrInput) {
    const playbookId =
      typeof playbookIdOrInput === "string"
        ? playbookIdOrInput
        : (playbookIdOrInput?.playbookId ?? playbookIdOrInput?.playbook_id ?? playbookIdOrInput?.id);
    if (!playbookId || typeof playbookId !== "string" || !playbookId.trim()) {
      throw new DealportError({ status: 400, code: "bad_request", message: "playbookId is required." });
    }
    return this.request(`/api/v1/playbooks?playbook_id=${encodeURIComponent(playbookId.trim())}`);
  }

  savePlaybook(input = {}) {
    const hasProp = (obj, k) => Boolean(obj && typeof obj === "object" && Object.prototype.hasOwnProperty.call(obj, k));
    const templateKey = hasProp(input, "templateKey")
      ? input.templateKey
      : hasProp(input, "template_key")
        ? input.template_key
        : input?.template;
    const solutionVersionId = hasProp(input, "solutionVersionId")
      ? input.solutionVersionId
      : hasProp(input, "solution_version_id")
        ? input.solution_version_id
        : input?.version;
    const rankingFactors = input?.rankingFactors ?? input?.ranking_factors;
    const fieldChecks = input?.fieldChecks ?? input?.field_checks;
    const changeNote = hasProp(input, "changeNote")
      ? input.changeNote
      : hasProp(input, "change_note")
        ? input.change_note
        : input?.note;
    const applyToProjectId = hasProp(input, "applyToProjectId")
      ? input.applyToProjectId
      : hasProp(input, "apply_to_project_id")
        ? input.apply_to_project_id
        : input?.applyProjectId;

    const body = {
      ...(input?.name !== undefined ? { name: input.name } : {}),
      ...(input?.purpose !== undefined ? { purpose: input.purpose } : {}),
      ...(templateKey !== undefined ? { template_key: templateKey } : {}),
      ...(solutionVersionId !== undefined ? { solution_version_id: solutionVersionId } : {}),
      ...(Array.isArray(input?.rules) ? { rules: input.rules } : {}),
      ...(Array.isArray(rankingFactors) ? { ranking_factors: rankingFactors } : {}),
      ...(Array.isArray(input?.fields) ? { fields: input.fields } : {}),
      ...(Array.isArray(fieldChecks) ? { field_checks: fieldChecks } : {}),
      ...(changeNote !== undefined ? { change_note: changeNote } : {}),
      ...(applyToProjectId !== undefined ? { apply_to_project_id: applyToProjectId } : {}),
    };
    return this.request("/api/v1/playbooks", { method: "POST", body });
  }

  listProjects() {
    return this.request("/api/v1/projects");
  }

  getProjectLeads(projectId, params = {}) {
    if (!projectId || typeof projectId !== "string" || !projectId.trim()) {
      throw new DealportError({ status: 400, code: "bad_request", message: "projectId is required." });
    }
    const qs = new URLSearchParams();
    if (params.show) qs.set("show", String(params.show));
    if (params.limit != null) qs.set("limit", String(params.limit));
    if (params.offset != null) qs.set("offset", String(params.offset));
    return this.request(
      `/api/v1/projects/${encodeURIComponent(projectId.trim())}/leads${qs.toString() ? `?${qs.toString()}` : ""}`,
    );
  }

  createProject(input = {}) {
    const name = typeof input === "string" ? input : input?.name;
    if (!name || typeof name !== "string" || !name.trim()) {
      throw new DealportError({ status: 400, code: "bad_request", message: "Project name is required." });
    }
    const opts = typeof input === "object" && input !== null ? input : {};
    const hasProp = (k) => Object.prototype.hasOwnProperty.call(opts, k);
    const templateKey = hasProp("templateKey")
      ? opts.templateKey
      : hasProp("template_key")
        ? opts.template_key
        : opts.template;
    const solutionVersionId = hasProp("solutionVersionId")
      ? opts.solutionVersionId
      : hasProp("solution_version_id")
        ? opts.solution_version_id
        : opts.version;
    const rankingFactors = opts.rankingFactors ?? opts.ranking_factors;
    const fieldChecks = opts.fieldChecks ?? opts.field_checks;
    const rawCompanySearch = opts.companySearch ?? opts.company_search;
    const companySearch =
      rawCompanySearch && typeof rawCompanySearch === "object"
        ? normalizeCompanyFilters(rawCompanySearch)
        : undefined;
    const hasPropertySearch = hasProp("propertySearch") || hasProp("property_search");
    const propertySearch = hasProp("propertySearch") ? opts.propertySearch : opts.property_search;
    const weeklyQuota = opts.weeklyQuota ?? opts.weekly_quota;
    const mondayOfMonth = opts.mondayOfMonth ?? opts.monday_of_month;
    const hasMonthlyBudget = hasProp("monthlyBudgetUsd") || hasProp("monthly_budget_usd");
    const monthlyBudgetUsd = hasProp("monthlyBudgetUsd") ? opts.monthlyBudgetUsd : opts.monthly_budget_usd;
    const idempotencyKey = opts.idempotencyKey ?? opts.idempotency_key;

    const body = {
      name: name.trim(),
      ...(opts.goal !== undefined ? { goal: opts.goal } : {}),
      ...(templateKey !== undefined ? { template_key: templateKey } : {}),
      ...(solutionVersionId !== undefined ? { solution_version_id: solutionVersionId } : {}),
      ...(Array.isArray(opts.rules) ? { rules: opts.rules } : {}),
      ...(Array.isArray(rankingFactors) ? { ranking_factors: rankingFactors } : {}),
      ...(Array.isArray(opts.fields) ? { fields: opts.fields } : {}),
      ...(Array.isArray(fieldChecks) ? { field_checks: fieldChecks } : {}),
      ...(companySearch && Object.keys(companySearch).length > 0 ? { company_search: companySearch } : {}),
      ...(hasPropertySearch ? { property_search: propertySearch } : {}),
      ...(typeof opts.enabled === "boolean" ? { enabled: opts.enabled } : {}),
      ...(weeklyQuota !== undefined ? { weekly_quota: weeklyQuota } : {}),
      ...(opts.cadence ? { cadence: opts.cadence } : {}),
      ...(mondayOfMonth !== undefined ? { monday_of_month: mondayOfMonth } : {}),
      ...(typeof opts.recheck === "boolean" ? { recheck: opts.recheck } : {}),
      ...(hasMonthlyBudget && monthlyBudgetUsd !== undefined ? { monthly_budget_usd: monthlyBudgetUsd } : {}),
      ...(idempotencyKey ? { idempotency_key: String(idempotencyKey) } : {}),
    };

    return this.request("/api/v1/projects", {
      method: "POST",
      body,
      ...(idempotencyKey ? { headers: { "Idempotency-Key": String(idempotencyKey) } } : {}),
    });
  }

  #buildProjectSourcePatch(patch = {}) {
    if (!patch || typeof patch !== "object") return {};
    const hasProp = (k) => Object.prototype.hasOwnProperty.call(patch, k);
    const hasVersion = hasProp("solutionVersionId") || hasProp("solution_version_id") || hasProp("version");
    const solutionVersionId = hasProp("solutionVersionId")
      ? patch.solutionVersionId
      : hasProp("solution_version_id")
        ? patch.solution_version_id
        : patch.version;
    const rawCompanySearch = patch.companySearch ?? patch.company_search;
    const companySearch =
      rawCompanySearch && typeof rawCompanySearch === "object"
        ? normalizeCompanyFilters(rawCompanySearch)
        : undefined;
    const hasPropertySearch = hasProp("propertySearch") || hasProp("property_search");
    const propertySearch = hasProp("propertySearch") ? patch.propertySearch : patch.property_search;
    const weeklyQuota = patch.weeklyQuota ?? patch.weekly_quota;
    const mondayOfMonth = patch.mondayOfMonth ?? patch.monday_of_month;
    const hasMonthlyBudget = hasProp("monthlyBudgetUsd") || hasProp("monthly_budget_usd");
    const monthlyBudgetUsd = hasProp("monthlyBudgetUsd") ? patch.monthlyBudgetUsd : patch.monthly_budget_usd;

    return {
      ...(hasVersion && solutionVersionId !== undefined ? { solution_version_id: solutionVersionId } : {}),
      ...(companySearch && Object.keys(companySearch).length > 0 ? { company_search: companySearch } : {}),
      ...(hasPropertySearch ? { property_search: propertySearch } : {}),
      ...(typeof patch.enabled === "boolean" ? { enabled: patch.enabled } : {}),
      ...(weeklyQuota !== undefined ? { weekly_quota: weeklyQuota } : {}),
      ...(patch.cadence ? { cadence: patch.cadence } : {}),
      ...(mondayOfMonth !== undefined ? { monday_of_month: mondayOfMonth } : {}),
      ...(typeof patch.recheck === "boolean" ? { recheck: patch.recheck } : {}),
      ...(hasMonthlyBudget && monthlyBudgetUsd !== undefined ? { monthly_budget_usd: monthlyBudgetUsd } : {}),
    };
  }

  getProjectSource(projectId) {
    if (!projectId || typeof projectId !== "string" || !projectId.trim()) {
      throw new DealportError({ status: 400, code: "bad_request", message: "projectId is required." });
    }
    return this.request(`/api/v1/projects/${encodeURIComponent(projectId.trim())}/source`);
  }

  updateProjectSource(projectId, patch = {}) {
    if (!projectId || typeof projectId !== "string" || !projectId.trim()) {
      throw new DealportError({ status: 400, code: "bad_request", message: "projectId is required." });
    }
    const body = this.#buildProjectSourcePatch(patch);
    return this.request(`/api/v1/projects/${encodeURIComponent(projectId.trim())}/source`, {
      method: "PATCH",
      body,
    });
  }

  projectSource(projectId, patch) {
    if (!projectId || typeof projectId !== "string" || !projectId.trim()) {
      throw new DealportError({ status: 400, code: "bad_request", message: "projectId is required." });
    }
    if (patch === undefined || patch === null) {
      return this.getProjectSource(projectId);
    }
    const body = this.#buildProjectSourcePatch(patch);
    if (Object.keys(body).length === 0) {
      return this.getProjectSource(projectId);
    }
    return this.request(`/api/v1/projects/${encodeURIComponent(projectId.trim())}/source`, {
      method: "PATCH",
      body,
    });
  }

  runProject(projectId, input = {}) {
    if (!projectId || typeof projectId !== "string" || !projectId.trim()) {
      throw new DealportError({ status: 400, code: "bad_request", message: "projectId is required." });
    }
    const count = input?.count;
    const confirmMaxUsd = input?.confirmMaxUsd ?? input?.confirm_max_usd;
    const idempotencyKey = input?.idempotencyKey ?? input?.idempotency_key;
    const body = {
      ...(count !== undefined ? { count: Number(count) } : {}),
      ...(confirmMaxUsd !== undefined ? { confirm_max_usd: Number(confirmMaxUsd) } : {}),
      ...(idempotencyKey ? { idempotency_key: String(idempotencyKey) } : {}),
    };
    return this.request(`/api/v1/projects/${encodeURIComponent(projectId.trim())}/runs`, {
      method: "POST",
      body,
      ...(idempotencyKey ? { headers: { "Idempotency-Key": String(idempotencyKey) } } : {}),
    });
  }

  getProjectRunStatus(projectId, batchId) {
    if (!projectId || typeof projectId !== "string" || !projectId.trim()) {
      throw new DealportError({ status: 400, code: "bad_request", message: "projectId is required." });
    }
    if (!batchId || typeof batchId !== "string" || !batchId.trim()) {
      throw new DealportError({ status: 400, code: "bad_request", message: "batchId is required." });
    }
    return this.request(
      `/api/v1/projects/${encodeURIComponent(projectId.trim())}/runs/${encodeURIComponent(batchId.trim())}`,
    );
  }

  projectRunStatus(projectId, batchId) {
    return this.getProjectRunStatus(projectId, batchId);
  }

  watchCompanies(companyIdsOrInput, options = {}) {
    const companyIds = Array.isArray(companyIdsOrInput)
      ? companyIdsOrInput
      : cleanCsvList(companyIdsOrInput?.companyIds ?? companyIdsOrInput?.company_ids ?? companyIdsOrInput) ?? [];
    const opts = Array.isArray(companyIdsOrInput) || typeof companyIdsOrInput === "string" ? options : companyIdsOrInput;
    const projectId = opts?.projectId ?? opts?.project_id;
    const projectName = opts?.projectName ?? opts?.project_name ?? opts?.project;
    return this.request("/api/v1/watch", {
      method: "POST",
      body: {
        company_ids: companyIds,
        ...(projectId ? { project_id: String(projectId) } : {}),
        ...(projectName ? { project_name: String(projectName) } : {}),
      },
    });
  }

  whatChanged(params = {}) {
    const qs = new URLSearchParams();
    if (params.days != null) qs.set("days", String(params.days));
    if (params.limit != null) qs.set("limit", String(params.limit));
    const projectId = params.projectId ?? params.project_id;
    if (projectId) qs.set("project_id", String(projectId));
    return this.request(`/api/v1/watch${qs.toString() ? `?${qs.toString()}` : ""}`);
  }

  accountBalance() {
    return this.balance();
  }

  previewMarketRecords(filters = {}) {
    const normalized = normalizeMarketRecordFilters(filters);
    delete normalized.cursor;
    delete normalized.offset;
    const qs = marketFiltersToSearchParams(normalized, { preview: true });
    return this.request(`/api/v1/records?${qs.toString()}`);
  }

  searchMarketRecords(filters = {}) {
    const normalized = normalizeMarketRecordFilters(filters);
    const qs = marketFiltersToSearchParams(normalized, { preview: false });
    const suffix = qs.toString();
    return this.request(`/api/v1/records${suffix ? `?${suffix}` : ""}`);
  }

  getMarketRecord(id, options = {}) {
    return this.getRecord(id, options);
  }

  addToProject(input = {}) {
    const companyIds = cleanCsvList(input.companyIds ?? input.company_ids);
    const bbls = cleanCsvList(input.bbls);
    const propertyKeys = cleanCsvList(input.propertyKeys ?? input.property_keys);
    const people = Array.isArray(input.people) ? input.people : undefined;
    const projectId = input.projectId ?? input.project_id;
    const projectName = input.projectName ?? input.project_name ?? input.project;
    const hasNonCompany = Boolean(bbls?.length || propertyKeys?.length || people?.length);
    if (!projectId && !hasNonCompany && companyIds?.length) {
      return this.saveList({
        companyIds,
        ...(projectName ? { projectName } : {}),
        ...(typeof input.watch === "boolean" ? { watch: input.watch } : {}),
      });
    }
    const targetProject = projectId ? String(projectId).trim() : (bbls?.length ? "saved_buildings" : "unsorted");
    return this.request(`/api/v1/projects/${encodeURIComponent(targetProject)}/records`, {
      method: "POST",
      body: {
        ...(companyIds?.length ? { company_ids: companyIds } : {}),
        ...(bbls?.length ? { bbls } : {}),
        ...(propertyKeys?.length ? { property_keys: propertyKeys } : {}),
        ...(people?.length ? { people } : {}),
        ...(projectName ? { project_name: String(projectName) } : {}),
        ...(typeof input.watch === "boolean" ? { watch: input.watch } : {}),
      },
    });
  }

  saveProjectSearch(projectIdOrInput, patch = {}) {
    if (projectIdOrInput && typeof projectIdOrInput === "object") {
      const { projectId, project_id, ...rest } = projectIdOrInput;
      return this.projectSource(projectId ?? project_id, rest);
    }
    return this.projectSource(projectIdOrInput, patch);
  }

  getAnnotations(params = {}) {
    return this.listAnnotations(params);
  }

  listCompanyFlags(params = {}) {
    return this.flags.list(params);
  }

  flagCompanyFact(input = {}) {
    return this.flags.create(input);
  }

  listWatchWebhooks(params = {}) {
    return this.webhooks.list(params);
  }

  createWatchWebhook(input = {}) {
    return this.webhooks.create(input);
  }

  toggleWatchWebhook(input = {}) {
    return this.webhooks.update(input);
  }

  testWatchWebhook(webhookIdOrInput) {
    return this.webhooks.test(webhookIdOrInput);
  }

  deleteWatchWebhook(webhookIdOrInput) {
    return this.webhooks.delete(webhookIdOrInput);
  }

  listBlocklist(params = {}) {
    return this.blocklist.list(params);
  }

  addBlocklist(entriesOrInput, options = {}) {
    return this.blocklist.add(entriesOrInput, options);
  }

  removeBlocklist(input = {}) {
    return this.blocklist.remove(input);
  }

  setRecordStage(input = {}) {
    const runId = input.runId ?? input.run_id;
    const projectId = input.projectId ?? input.project_id;
    const companyId = input.companyId ?? input.company_id;
    const hasFollowUp = Object.prototype.hasOwnProperty.call(input, "followUpOn") || Object.prototype.hasOwnProperty.call(input, "follow_up_on");
    const followUpOn = Object.prototype.hasOwnProperty.call(input, "followUpOn") ? input.followUpOn : input.follow_up_on;
    const followUpReason = input.followUpReason ?? input.follow_up_reason;
    const idempotencyKey = input.idempotencyKey ?? input.idempotency_key ?? input.externalId ?? input.external_id;
    const occurredAt = input.occurredAt ?? input.occurred_at;
    return this.request("/api/v1/outcomes", {
      method: "POST",
      body: {
        ...(runId ? { run_id: String(runId) } : {}),
        ...(projectId ? { project_id: String(projectId) } : {}),
        ...(companyId ? { company_id: String(companyId) } : {}),
        ...(input.record ? { record: String(input.record) } : {}),
        ...(input.stage ? { stage: String(input.stage) } : {}),
        ...(input.reason ? { reason: String(input.reason) } : {}),
        ...(input.note ? { note: String(input.note) } : {}),
        ...(occurredAt ? { occurred_at: String(occurredAt) } : {}),
        ...(hasFollowUp ? { follow_up_on: followUpOn === null ? null : String(followUpOn) } : {}),
        ...(followUpReason ? { follow_up_reason: String(followUpReason) } : {}),
        ...(idempotencyKey ? { idempotency_key: String(idempotencyKey) } : {}),
      },
      ...(idempotencyKey ? { headers: { "Idempotency-Key": String(idempotencyKey) } } : {}),
    });
  }

  listOutcomes(params = {}) {
    const qs = new URLSearchParams();
    const runId = params.runId ?? params.run_id;
    const projectId = params.projectId ?? params.project_id;
    if (runId) qs.set("run_id", String(runId));
    if (projectId) qs.set("project_id", String(projectId));
    return this.request(`/api/v1/outcomes${qs.toString() ? `?${qs.toString()}` : ""}`);
  }

  logTouch(input = {}) {
    if (!input.record || typeof input.record !== "string" || !input.record.trim()) {
      throw new DealportError({ status: 400, code: "bad_request", message: "record is required." });
    }
    if (!input.how || typeof input.how !== "string" || !input.how.trim()) {
      throw new DealportError({ status: 400, code: "bad_request", message: "how is required." });
    }
    const idempotencyKey = input.idempotencyKey ?? input.idempotency_key;
    return this.request("/api/v1/touches", {
      method: "POST",
      body: {
        record: input.record.trim(),
        how: input.how.trim(),
        ...(input.direction ? { direction: String(input.direction) } : {}),
        ...(input.said ? { said: String(input.said) } : {}),
        ...(input.person ? { person: String(input.person) } : {}),
        ...(input.when ? { when: String(input.when) } : {}),
        ...(idempotencyKey ? { idempotency_key: String(idempotencyKey) } : {}),
      },
      ...(idempotencyKey ? { headers: { "Idempotency-Key": String(idempotencyKey) } } : {}),
    });
  }

  correctRecordFact(input = {}) {
    const withdrawId = input.withdrawCorrectionId ?? input.withdraw_correction_id;
    const companyId = input.companyId ?? input.company_id;
    const personName = input.personName ?? input.person_name;
    const personPage = input.personPage ?? input.person_page;
    const wrongValue = input.wrongValue ?? input.wrong_value;
    const rightValue = input.rightValue ?? input.right_value;
    const rightRole = input.rightRole ?? input.right_role;
    const lookAgain = input.lookAgain ?? input.look_again;
    return this.request("/api/v1/corrections", {
      method: "POST",
      body: {
        ...(withdrawId ? { withdraw_correction_id: String(withdrawId) } : {}),
        ...(companyId ? { company_id: String(companyId) } : {}),
        ...(input.bbl ? { bbl: String(input.bbl) } : {}),
        ...(personName ? { person_name: String(personName) } : {}),
        ...(personPage ? { person_page: String(personPage) } : {}),
        ...(input.fact ? { fact: String(input.fact) } : {}),
        ...(wrongValue ? { wrong_value: String(wrongValue) } : {}),
        ...(rightValue ? { right_value: String(rightValue) } : {}),
        ...(rightRole ? { right_role: String(rightRole) } : {}),
        ...(input.how ? { how: String(input.how) } : {}),
        ...(input.note ? { note: String(input.note) } : {}),
        ...(typeof lookAgain === "boolean" ? { look_again: lookAgain } : {}),
      },
    });
  }

  listCorrections(params = {}) {
    const qs = new URLSearchParams();
    const companyId = params.companyId ?? params.company_id;
    const personName = params.personName ?? params.person_name;
    const personPage = params.personPage ?? params.person_page;
    if (companyId) qs.set("company_id", String(companyId));
    if (personName) qs.set("person_name", String(personName));
    if (personPage) qs.set("person_page", String(personPage));
    return this.request(`/api/v1/corrections${qs.toString() ? `?${qs.toString()}` : ""}`);
  }

  averyStatus() {
    return this.avery.status();
  }

  averyReachOut(input = {}) {
    return this.avery.reachOut(input);
  }

  averyAcceptIntro(conversationIdOrInput) {
    return this.avery.acceptIntro(conversationIdOrInput);
  }
}

export {
  TOOL_SPECS,
  anthropicTools,
  dispatchToolCall,
  openaiTools,
  toolDefinitions,
  vercelAiTools,
} from "./tools.mjs";
