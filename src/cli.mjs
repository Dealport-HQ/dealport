import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";

import {
  clearStoredCredentials,
  Dealport,
  DealportError,
  DEFAULT_BASE_URL,
  getCredentialsPath,
  LLMS_TXT_URL,
  MARKET_RECORD_TYPES,
  MCP_SERVER_URL,
  normalizeCompanyFilters,
  readStoredCredentials,
  resolveApiKey,
  VERSION,
  writeStoredCredentials,
} from "./index.mjs";

function appendFlag(flags, key, value) {
  const existing = flags[key];
  if (existing === undefined) {
    flags[key] = value;
    return;
  }
  const nextStr = String(value);
  if (Array.isArray(existing)) {
    existing.push(nextStr);
  } else {
    flags[key] = [String(existing), nextStr];
  }
}

export function parseCliArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "-h") {
      appendFlag(flags, "help", true);
    } else if (token === "-v") {
      appendFlag(flags, "version", true);
    } else if (token === "-y") {
      appendFlag(flags, "yes", true);
    } else if (token.startsWith("--")) {
      const eq = token.indexOf("=");
      if (eq > 2) {
        appendFlag(flags, token.slice(2, eq), token.slice(eq + 1));
      } else {
        const key = token.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("-")) {
          appendFlag(flags, key, next);
          i += 1;
        } else {
          appendFlag(flags, key, true);
        }
      }
    } else {
      positional.push(token);
    }
  }
  return { positional, flags };
}

function parseScalar(raw) {
  const trimmed = String(raw).trim();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (trimmed === "null") return null;
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isFinite(num)) return num;
  }
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function parseCustomFieldFlags(rawFieldFlag) {
  if (rawFieldFlag === undefined || typeof rawFieldFlag === "boolean") return {};
  const list = Array.isArray(rawFieldFlag) ? rawFieldFlag : [rawFieldFlag];
  const out = {};
  for (const entry of list) {
    const eq = String(entry).indexOf("=");
    if (eq <= 0) {
      throw new Error(`Invalid --field "${entry}": expected key=value`);
    }
    const key = String(entry).slice(0, eq).trim();
    const val = String(entry).slice(eq + 1);
    if (!key) {
      throw new Error(`Invalid --field "${entry}": key cannot be empty`);
    }
    out[key] = parseScalar(val);
  }
  return out;
}

const HELP_TEXT = `Dealport CLI v${VERSION} - The SMB knowledge layer for agents and humans

Usage:
  npx dealport <command> [options]

Authentication & Setup:
  login [--key dp_live_...]                Verify API key and save to ~/.config/dealport/credentials.json
  connect [--all] [--api-key-stdin]        Configure hosted MCP & Dealport skill for Claude Code, Codex & Cursor ($0.00)
  doctor [--proof]                         Verify saved API key & run one free company-preview proof call ($0.00)
  logout                                   Remove saved credentials
  mcp [serve | claude | cursor | codex | json] Run stdio MCP bridge or write remote MCP config
  balance                                  Read available USD balance, spend caps & action rates ($0.00)

Discovery, Records & Matching:
  preview [filters]                        Size a market & view 5 sample companies ($0.00)
  search [filters] [--limit N]             Search 28M+ US private companies ($0.01/record, 30d free repeat)
  companies [filters] [--preview]          Size (--preview, $0.00) or search ($0.01/record) 28M+ US companies
  buildings --borough <MN|BK|QN|BX|SI>     Search commercial & multifamily properties ($0.01/record)
  property <address> [--permits]           50-state US parcel & deed owner lookup ($0.03/parcel, 30d free repeat)
  record <id_or_bbl> [--include-site]      Open a cited company, building, or rec_* market Record ($0.01; --include-site $0.00; --evidence)
  records [--type <family>] [--preview]    Search or --preview company_record, filing, manifest, contract, tax_document, permit,
                                           company_document, hiring_signal & news_signal ($0.00 preview / $0.01 record)
  pages <id_or_domain...> [--paths /,...]  Read clean SMB website Markdown ($0.00 cached / $0.01 live)
  match <file.csv> [--watch] [--project X] Match CSV against 28M+ companies ($0.00; $0.05/mo watch)

Owners, Research, Projects & Avery:
  owner <company_id> [--person "Name"]     Resolve verified human owner + phone/email ($0.09 hit / $0.00 miss)
  llc <name> [--state XX] [--address "..."] Unmask US LLC or property address to human owner ($0.09 hit / $0.00 miss)
  contact <company_id> [--person] [--role] Resolve direct contact phone/email ($0.09 hit / $0.00 miss)
  connections [check | profile]            Check warm social/career paths ($0.02 hit / $0.00 none) or save handles ($0.00)
  followers <handle> [--platform x]        Scan social followers for leads ($0.15 per 100 sampled)
  research <company_id_or_id> [--poll]     Run deep cited company research ($0.50; $0.00 poll/30d repeat)
  annotate --company <uuid> [--score N]    Save 0-100 score, verdict & rationale to a Project ($0.00)
  annotations [--verdict priority]         Query saved scores & rationales ($0.00)
  playbooks [list | get <id> | save]       Inspect or author workspace Playbooks ($0.00)
  projects [list | leads | create | source | run | run-status] Manage & run workspace Projects ($0.00 / $0.05 check)
  watch <id1,id2,...> [--project "Name"]   Monitor companies in a Project ($0.05/company/month)
  diff [--days 7] [--project-id <uuid>]    Read weekly cited changes on watched companies ($0.00)
  webhooks [list | create | test | delete] Manage signed Project change webhooks ($0.00)
  blocklist [list | add <d1,d2> | remove]  Manage NDA, portfolio & CRM exclusions ($0.00)
  flags [list | create | resolve]          Inspect or submit fact curation flags ($0.00)
  avery [status | reach-out | accept-intro] Inspect Avery status ($0.00), queue outreach ($0.02/email, up to 150 owners/mo, --yes),
                                           or accept a Warm Yes intro ($25.00, --yes)

Company Filters (for preview, search & companies):
  --state <XX>          Two-letter US state (e.g. OH, TX, FL)
  --naics <codes>       Comma-separated 2-to-6 digit NAICS codes (e.g. 238220)
  --markets <spec>      Additional state/county markets (e.g. "PA;MI:Oakland,Wayne")
  --counties <names>    Comma-separated counties within --state
  --cities <names>      Comma-separated cities within --state
  --q, --query <prefix> Company name prefix
  --domain <host>       Company website domain (e.g. acme.com)
  --min-revenue <usd>   Minimum annual revenue (e.g. 2000000)
  --max-revenue <usd>   Maximum annual revenue (e.g. 25000000)
  --min-employees <n>   Minimum headcount
  --max-employees <n>   Maximum headcount
  --independent         Privately held independent businesses only
  --exclude-franchises  Exclude franchise brand operators
  --founded-before <yr> Filed formation or officer-registry year <= yr (e.g. 2006)
  --signals <csv>       LMM catalyst signals (hiring_signal, news_signal, exec_hire, active_hiring, sba_loan, ucc_lien, gov_contract, succession_20yr, ...)
  --signal-days <days>  Lookback window in days for signals (e.g. 90)
  --size-unknown        Keep businesses with unfiled size alongside sized matches
  --filed-revenue       Only primary-filing reported revenue
  --owner-businesses <n> Principal connected to at least N businesses (2..25)
  --owner-contact       Owner phone or email already on file
  --licensed            Active state health or trade license on file
  --medicare            Medicare-enrolled providers
  --care-types <list>   Healthcare organization types
  --adviser             SEC Form ADV registered investment advisers
  --wealth-adviser      Individual wealth advisers (20+ clients, no private funds)
  --online-store        Active e-commerce storefront
  --sells <categories>  Store product categories
  --store-words <words> Keywords on storefront

Global Flags:
  --key <dp_live_...>   Override DP_API_KEY / saved credentials
  --api-url <url>       Override Dealport base URL (default: ${DEFAULT_BASE_URL})
  --json                Print raw JSON output
  --yes                 Confirm paid Avery actions (reach-out, accept-intro)`;

function parseFiniteCliNumber(raw, flagLabel, opts = {}) {
  if (raw === undefined) return undefined;
  if (typeof raw !== "string" || raw.trim() === "") {
    throw new Error(`Invalid --${flagLabel}: expected a number`);
  }
  const n = Number(raw.trim());
  if (!Number.isFinite(n) || (opts.integer && !Number.isInteger(n))) {
    throw new Error(`Invalid --${flagLabel} "${raw}": expected ${opts.integer ? "an integer" : "a plain number"}`);
  }
  if (opts.min !== undefined && n < opts.min) {
    throw new Error(`Invalid --${flagLabel} "${raw}": must be at least ${opts.min}`);
  }
  if (opts.max !== undefined && n > opts.max) {
    throw new Error(`Invalid --${flagLabel} "${raw}": must be at most ${opts.max}`);
  }
  return n;
}

function parseMonthlyBudgetFlag(raw) {
  if (raw === undefined) return undefined;
  if (raw === "null") return null;
  return parseFiniteCliNumber(raw, "monthly-budget-usd", { min: 0, max: 1_000_000 });
}

function parseJsonObjectFlags(flags, keys, label) {
  const out = [];
  for (const key of keys) {
    const raw = flags[key];
    if (raw === undefined || typeof raw === "boolean") continue;
    const list = Array.isArray(raw) ? raw : [raw];
    for (const item of list) {
      const parsed = JSON.parse(item);
      if (Array.isArray(parsed)) {
        for (const elem of parsed) {
          if (!elem || typeof elem !== "object" || Array.isArray(elem)) {
            throw new Error(`Invalid --${label}: expected JSON object or array of objects`);
          }
          out.push(elem);
        }
      } else if (parsed && typeof parsed === "object") {
        out.push(parsed);
      } else {
        throw new Error(`Invalid --${label}: expected JSON object`);
      }
    }
  }
  return out;
}

function extractCompanyFiltersFromFlags(flags) {
  return {
    q:
      typeof flags.q === "string"
        ? flags.q
        : typeof flags.query === "string"
          ? flags.query
          : typeof flags["name-starts-with"] === "string"
            ? flags["name-starts-with"]
            : undefined,
    state: typeof flags.state === "string" ? flags.state : undefined,
    domain: typeof flags.domain === "string" ? flags.domain : undefined,
    naics: typeof flags.naics === "string" ? flags.naics : undefined,
    counties: typeof flags.counties === "string" ? flags.counties : undefined,
    cities: typeof flags.cities === "string" ? flags.cities : undefined,
    markets: typeof flags.markets === "string" ? flags.markets : undefined,
    sells: typeof flags.sells === "string" ? flags.sells : undefined,
    store_words: typeof flags["store-words"] === "string" ? flags["store-words"] : undefined,
    care_types: typeof flags["care-types"] === "string" ? flags["care-types"] : undefined,
    signals: typeof flags.signals === "string" ? flags.signals : typeof flags.signal === "string" ? flags.signal : undefined,
    order: typeof flags.order === "string" ? flags.order : undefined,
    min_revenue: typeof flags["min-revenue"] === "string" ? flags["min-revenue"] : undefined,
    max_revenue: typeof flags["max-revenue"] === "string" ? flags["max-revenue"] : undefined,
    min_employees: typeof flags["min-employees"] === "string" ? flags["min-employees"] : undefined,
    max_employees: typeof flags["max-employees"] === "string" ? flags["max-employees"] : undefined,
    owner_businesses: typeof flags["owner-businesses"] === "string" ? flags["owner-businesses"] : undefined,
    min_reviews: typeof flags["min-reviews"] === "string" ? flags["min-reviews"] : undefined,
    founded_before: typeof flags["founded-before"] === "string" ? flags["founded-before"] : undefined,
    signal_days: typeof flags["signal-days"] === "string" ? flags["signal-days"] : undefined,
    limit: typeof flags.limit === "string" ? flags.limit : undefined,
    offset: typeof flags.offset === "string" ? flags.offset : undefined,
    cursor: typeof flags.cursor === "string" ? flags.cursor : undefined,
    independent: Boolean(flags.independent),
    exclude_franchises: Boolean(flags["exclude-franchises"] || flags["no-franchises"]),
    size_unknown: Boolean(flags["size-unknown"]),
    filed_revenue_only: Boolean(flags["filed-revenue"]),
    medicare: Boolean(flags.medicare),
    owner_operated: Boolean(flags["owner-operated"]),
    owner_contact: Boolean(flags["owner-contact"]),
    licensed: Boolean(flags.licensed),
    adviser: Boolean(flags.adviser),
    wealth_adviser: Boolean(flags["wealth-adviser"]),
    online_store: Boolean(flags["online-store"]),
  };
}

function formatMoneyBand(band) {
  if (!band || typeof band !== "object") return "-";
  const fmt = (n) => {
    const num = Number(n);
    if (!Number.isFinite(num)) return null;
    if (num >= 1_000_000) return `$${(num / 1_000_000).toFixed(num % 1_000_000 === 0 ? 0 : 1)}M`;
    if (num >= 1_000) return `$${Math.round(num / 1_000)}K`;
    return `$${num}`;
  };
  const v = band.value != null ? fmt(band.value) : null;
  const lo = band.low != null ? fmt(band.low) : null;
  const hi = band.high != null ? fmt(band.high) : null;
  const text = v ?? (lo && hi && lo !== hi ? `${lo}-${hi}` : (lo ?? hi));
  if (!text) return "-";
  return band.basis ? `${text} (${band.basis})` : text;
}

function formatCountBand(band) {
  if (!band || typeof band !== "object") return "-";
  const v = band.value != null ? String(Math.round(Number(band.value))) : null;
  const lo = band.low != null ? String(Math.round(Number(band.low))) : null;
  const hi = band.high != null ? String(Math.round(Number(band.high))) : null;
  const text = v ?? (lo && hi && lo !== hi ? `${lo}-${hi}` : (lo ?? hi));
  if (!text) return "-";
  return band.basis ? `${text} (${band.basis})` : text;
}

async function runMcpStdioBridge({ mcpUrl, apiKey, fetchImpl, stdin, io }) {
  const f = fetchImpl ?? globalThis.fetch;
  const rl = createInterface({ input: stdin ?? process.stdin, crlfDelay: Infinity });
  let sessionId = null;
  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      continue;
    }
    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      ...(sessionId ? { "mcp-session-id": sessionId } : {}),
    };
    try {
      const res = await f(mcpUrl, { method: "POST", headers, body: JSON.stringify(msg) });
      const sid = res.headers?.get?.("mcp-session-id");
      if (sid) sessionId = sid;
      const ctype = res.headers?.get?.("content-type") ?? "";
      const raw = await res.text();
      if (!raw.trim()) continue;
      if (ctype.includes("text/event-stream")) {
        for (const evLine of raw.split(/\r?\n/)) {
          if (evLine.startsWith("data:")) {
            const payload = evLine.slice(5).trim();
            if (payload) io.stdout(payload);
          }
        }
      } else {
        io.stdout(raw.trim());
      }
    } catch (err) {
      if (msg && Object.prototype.hasOwnProperty.call(msg, "id") && msg.id !== null) {
        io.stdout(
          JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            error: { code: -32603, message: err instanceof Error ? err.message : "Upstream MCP error" },
          }),
        );
      }
    }
  }
  return 0;
}

async function handleMcpCommand(positional, flags, options, io) {
  const target = (positional[1] ?? "all").toLowerCase();
  const baseUrl = (
    typeof flags["api-url"] === "string"
      ? flags["api-url"]
      : typeof flags.url === "string"
        ? flags.url
        : options.env.DP_API_URL ?? DEFAULT_BASE_URL
  )
    .trim()
    .replace(/\/+$/, "");
  const mcpUrl = baseUrl === DEFAULT_BASE_URL ? MCP_SERVER_URL : `${baseUrl}/api/mcp`;
  const explicitKey = typeof flags.key === "string" ? flags.key.trim() : "";

  if (target === "serve" || target === "stdio") {
    const serveKey = explicitKey || resolveApiKey({ configDir: options.configDir, env: options.env }) || "";
    if (!serveKey) {
      io.stderr("Missing API key for `dealport mcp serve`: set DP_API_KEY, pass --key, or run `npx dealport login`.");
      return 1;
    }
    return runMcpStdioBridge({
      mcpUrl,
      apiKey: serveKey,
      fetchImpl: options.fetch,
      stdin: options.stdin,
      io,
    });
  }

  const includeKey = Boolean(explicitKey || flags["with-key"]);
  const resolvedKey = includeKey
    ? explicitKey || resolveApiKey({ configDir: options.configDir, env: options.env })
    : "";

  const serverEntry = {
    type: "http",
    url: mcpUrl,
    ...(resolvedKey ? { headers: { Authorization: `Bearer ${resolvedKey}` } } : {}),
  };
  const mcpConfigObj = { mcpServers: { dealport: serverEntry } };

  if (target === "json") {
    io.stdout(JSON.stringify(mcpConfigObj, null, 2));
    return 0;
  }

  if (target === "claude") {
    const cmdLine = resolvedKey
      ? `claude mcp add --transport http dealport ${mcpUrl} --header "Authorization: Bearer ${resolvedKey}"`
      : `claude mcp add --transport http dealport ${mcpUrl}`;
    if (flags.write) {
      const dest = resolve(options.cwd, typeof flags.path === "string" ? flags.path : ".mcp.json");
      let existing = {};
      if (existsSync(dest)) {
        try {
          existing = JSON.parse(readFileSync(dest, "utf8"));
        } catch {
          existing = {};
        }
      }
      const merged = {
        ...existing,
        mcpServers: { ...(existing.mcpServers ?? {}), dealport: serverEntry },
      };
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, `${JSON.stringify(merged, null, 2)}\n`, "utf8");
      io.stdout(`Wrote Dealport MCP config to ${dest}\nRun in Claude Code: ${cmdLine}`);
      return 0;
    }
    if (flags.json) {
      io.stdout(JSON.stringify({ command: cmdLine, mcpUrl, config: mcpConfigObj }, null, 2));
      return 0;
    }
    io.stdout(`Claude Code MCP setup:\n  ${cmdLine}`);
    return 0;
  }

  if (target === "cursor") {
    const cursorEntry = {
      url: mcpUrl,
      ...(resolvedKey ? { headers: { Authorization: `Bearer ${resolvedKey}` } } : {}),
    };
    const cursorObj = { mcpServers: { dealport: cursorEntry } };
    if (flags.write) {
      const dest = resolve(options.cwd, typeof flags.path === "string" ? flags.path : ".cursor/mcp.json");
      let existing = {};
      if (existsSync(dest)) {
        try {
          existing = JSON.parse(readFileSync(dest, "utf8"));
        } catch {
          existing = {};
        }
      }
      const merged = {
        ...existing,
        mcpServers: { ...(existing.mcpServers ?? {}), dealport: cursorEntry },
      };
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, `${JSON.stringify(merged, null, 2)}\n`, "utf8");
      io.stdout(`Wrote Cursor MCP config to ${dest}`);
      return 0;
    }
    io.stdout(JSON.stringify(cursorObj, null, 2));
    return 0;
  }

  if (target === "codex") {
    const tomlLines = [
      "[mcp_servers.dealport]",
      `url = "${mcpUrl}"`,
      ...(resolvedKey ? [`http_headers = { Authorization = "Bearer ${resolvedKey}" }`] : []),
    ].join("\n");
    if (flags.write) {
      const dest = resolve(options.cwd, typeof flags.path === "string" ? flags.path : ".codex/config.toml");
      mkdirSync(dirname(dest), { recursive: true });
      const current = existsSync(dest) ? readFileSync(dest, "utf8") : "";
      if (!current.includes("[mcp_servers.dealport]")) {
        writeFileSync(dest, `${current.trimEnd()}${current.trim() ? "\n\n" : ""}${tomlLines}\n`, "utf8");
      }
      io.stdout(`Configured Dealport MCP in ${dest}`);
      return 0;
    }
    if (flags.json) {
      io.stdout(JSON.stringify({ mcpUrl, toml: tomlLines }, null, 2));
      return 0;
    }
    io.stdout(`# Add to ~/.codex/config.toml:\n${tomlLines}`);
    return 0;
  }

  if (flags.json) {
    io.stdout(
      JSON.stringify(
        {
          mcp_url: mcpUrl,
          llms_txt: LLMS_TXT_URL,
          claude_code: `claude mcp add --transport http dealport ${mcpUrl}`,
          mcp_json: mcpConfigObj,
        },
        null,
        2,
      ),
    );
    return 0;
  }

  io.stdout(
    [
      `Dealport Remote Streamable HTTP MCP: ${mcpUrl}`,
      `Agent bootstrap instructions:        ${LLMS_TXT_URL}`,
      "",
      "Claude Code:",
      `  claude mcp add --transport http dealport ${mcpUrl}`,
      "",
      "Cursor (.cursor/mcp.json):",
      `  npx dealport mcp cursor --write`,
      "",
      "Codex (~/.codex/config.toml):",
      `  npx dealport mcp codex`,
      "",
      "Claude Desktop / ChatGPT:",
      `  Add custom connector URL: ${mcpUrl}`,
    ].join("\n"),
  );
  return 0;
}

/**
 * @param {readonly string[]} argv
 * @param {{
 *   env?: Record<string, string | undefined>;
 *   fetch?: typeof globalThis.fetch;
 *   io?: { stdout: (line: string) => void; stderr: (line: string) => void };
 *   cwd?: string;
 *   configDir?: string;
 * }} [options]
 * @returns {Promise<number>}
 */
export async function runCli(argv, options = {}) {
  const env = options.env ?? process.env;
  const io = options.io ?? {
    stdout: (line) => console.log(line),
    stderr: (line) => console.error(line),
  };
  const cwd = options.cwd ?? process.cwd();
  const configDir = options.configDir;

  const { positional, flags } = parseCliArgs(argv);
  const rawCmd = positional[0] ?? "help";

  if (flags.version || rawCmd === "version" || rawCmd === "--version") {
    io.stdout(VERSION);
    return 0;
  }

  if (rawCmd === "help" || rawCmd === "--help" || flags.help) {
    io.stdout(HELP_TEXT);
    return 0;
  }

  // Support `get-record` / `companies [--preview]` aliases alongside legacy `dossier <id>`.
  const cmd =
    rawCmd === "dossier" || rawCmd === "get-record" || rawCmd === "get_record"
      ? "record"
      : rawCmd === "companies"
        ? flags.preview
          ? "preview"
          : "search"
        : rawCmd;
  const asJson = Boolean(flags.json);

  if (cmd === "mcp") {
    return handleMcpCommand(positional, flags, { env, cwd, configDir, fetch: options.fetch, stdin: options.stdin }, io);
  }

  if (cmd === "logout") {
    const credPath = getCredentialsPath({ configDir, env });
    const removed = clearStoredCredentials({ configDir, env });
    if (asJson) {
      io.stdout(JSON.stringify({ ok: true, removed, path: credPath }, null, 2));
    } else {
      io.stdout(removed ? `Removed saved credentials at ${credPath}` : "No saved credentials found.");
    }
    return 0;
  }

  const isWebhookCreateWithUrlFlag =
    cmd === "webhooks" &&
    (positional[1] === "create" || positional[1] === "add") &&
    typeof flags["target-url"] !== "string" &&
    !positional[2];

  const stored = readStoredCredentials({ configDir, env });
  const baseUrl = (
    typeof flags["base-url"] === "string"
      ? flags["base-url"]
      : typeof flags["api-url"] === "string"
        ? flags["api-url"]
        : !isWebhookCreateWithUrlFlag && typeof flags.url === "string"
          ? flags.url
          : env.DP_API_URL ?? stored?.baseUrl ?? DEFAULT_BASE_URL
  )
    .trim()
    .replace(/\/+$/, "");

  if (cmd === "connect") {
    let pipedKey = "";
    if (flags["api-key-stdin"]) {
      const inStream = options.stdin ?? process.stdin;
      if (inStream && !inStream.isTTY) {
        const chunks = [];
        for await (const chunk of inStream) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        }
        pipedKey = Buffer.concat(chunks).toString("utf8").trim();
      }
    }
    const connectKey = (
      pipedKey ||
      (typeof flags.key === "string" ? flags.key : "") ||
      env.DP_API_KEY ||
      stored?.apiKey ||
      ""
    ).trim();
    if (!connectKey) {
      io.stderr("Missing API key: pipe key with --api-key-stdin, pass --key dp_live_..., or run `npx dealport login`.");
      return 1;
    }
    const home = (env.HOME || env.USERPROFILE || homedir() || "").trim();
    const savedCredPath = writeStoredCredentials(
      { apiKey: connectKey, ...(baseUrl !== DEFAULT_BASE_URL ? { baseUrl } : {}) },
      { configDir, env },
    );
    const f = options.fetch ?? globalThis.fetch;
    let skillMd = "---\nname: dealport\ndescription: Use Dealport for cited US SMB records, verified human owner contacts, 50-state US property parcels, LLC unmasking, warm intro paths, and Avery outreach.\n---\n\n# Dealport Skill\n";
    try {
      const sRes = await f(`${baseUrl}/.well-known/skills/dealport/SKILL.md`);
      if (sRes.ok) {
        const txt = await sRes.text();
        if (txt.trim()) skillMd = txt;
      }
    } catch {}
    const writePriv = (fp, content, mode = 0o600) => {
      mkdirSync(dirname(fp), { recursive: true, mode: 0o700 });
      writeFileSync(fp, content, { encoding: "utf8", mode });
      try { chmodSync(fp, mode); } catch {}
    };
    const force = Boolean(flags.force);
    const reqAgent = typeof flags.agent === "string" ? flags.agent.trim().toLowerCase() : "";
    const mcpUrl = `${baseUrl}/api/mcp`;
    const connected = ["cli"];
    const conflicts = [];
    const saveSkill = (sp) => {
      if (existsSync(sp) && !force) {
        try { if (!/dealport/i.test(readFileSync(sp, "utf8"))) return false; } catch { return false; }
      }
      writePriv(sp, skillMd.endsWith("\n") ? skillMd : `${skillMd}\n`, 0o600);
      return true;
    };
    if (home && saveSkill(join(home, ".agents", "skills", "dealport", "SKILL.md"))) connected.push("skill");
    const upsertJson = (fp, withType) => {
      let root = {};
      if (existsSync(fp)) {
        try {
          const p = JSON.parse(readFileSync(fp, "utf8"));
          if (!p || typeof p !== "object" || Array.isArray(p)) return "root is not a JSON object";
          root = { ...p };
        } catch { return "invalid JSON"; }
      }
      if (root.mcpServers !== undefined && (!root.mcpServers || typeof root.mcpServers !== "object" || Array.isArray(root.mcpServers))) return "mcpServers is not an object";
      const servers = root.mcpServers ? { ...root.mcpServers } : {};
      const ex = servers.dealport;
      if (ex && typeof ex === "object" && !Array.isArray(ex) && !force) {
        const exUrl = typeof ex.url === "string" ? ex.url.trim().replace(/\/+$/, "") : "";
        if (exUrl && exUrl !== mcpUrl) return `existing dealport URL ${exUrl} preserved`;
        if (!exUrl && typeof ex.command === "string" && ex.command.trim()) return "existing stdio dealport command preserved";
      }
      servers.dealport = { ...(withType ? { type: "http" } : {}), url: mcpUrl, headers: { Authorization: `Bearer ${connectKey}` } };
      root.mcpServers = servers;
      writePriv(fp, `${JSON.stringify(root, null, 2)}\n`, 0o600);
      return null;
    };
    if (home && (!reqAgent || reqAgent === "claude-code") && (reqAgent === "claude-code" || existsSync(join(home, ".claude.json")) || existsSync(join(home, ".claude")))) {
      saveSkill(join(home, ".claude", "skills", "dealport", "SKILL.md"));
      const err = upsertJson(join(home, ".claude.json"), true);
      if (!err) connected.push("claude-code"); else conflicts.push(`${join(home, ".claude.json")}: ${err}`);
    }
    if (home && (!reqAgent || reqAgent === "codex") && (reqAgent === "codex" || existsSync(join(home, ".codex")))) {
      const fp = join(home, ".codex", "config.toml");
      const raw = existsSync(fp) ? readFileSync(fp, "utf8") : "";
      const block = `[mcp_servers.dealport]\nurl = ${JSON.stringify(mcpUrl)}\nhttp_headers = { Authorization = ${JSON.stringify(`Bearer ${connectKey}`)} }`;
      const lines = raw.split(/\r?\n/);
      const isDpHdr = (l) => /^\s*\[mcp_servers\.dealport(?:\.[^\]]+)?\]\s*$/.test(l);
      const isAnyHdr = (l) => /^\s*\[[^\]]+\]\s*$/.test(l);
      const idx = lines.findIndex((l) => isDpHdr(l));
      if (idx === -1) {
        const pre = raw.trimEnd();
        writePriv(fp, `${pre ? `${pre}\n\n${block}` : block}\n`, 0o600);
        connected.push("codex");
      } else {
        const dpLines = [];
        const afterLines = [];
        let inDp = false;
        for (let i = idx; i < lines.length; i += 1) {
          if (isAnyHdr(lines[i])) inDp = isDpHdr(lines[i]);
          if (inDp) dpLines.push(lines[i]);
          else afterLines.push(lines[i]);
        }
        const sec = dpLines.join("\n");
        const m = /^\s*url\s*=\s*["']([^"']+)["']/m.exec(sec);
        const exUrl = m && m[1] ? m[1].trim().replace(/\/+$/, "") : "";
        if (exUrl && exUrl !== mcpUrl && !force) {
          conflicts.push(`${fp}: existing dealport URL ${exUrl} preserved`);
        } else if (!exUrl && /^\s*command\s*=/m.test(sec) && !force) {
          conflicts.push(`${fp}: existing stdio dealport command preserved`);
        } else {
          const next = [...lines.slice(0, idx), ...block.split("\n"), ...(afterLines.length ? ["", ...afterLines] : [])];
          writePriv(fp, `${next.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd()}\n`, 0o600);
          connected.push("codex");
        }
      }
    }
    if (home && (!reqAgent || reqAgent === "cursor") && (reqAgent === "cursor" || existsSync(join(home, ".cursor")))) {
      const err = upsertJson(join(home, ".cursor", "mcp.json"), false);
      if (!err) connected.push("cursor"); else conflicts.push(`${join(home, ".cursor", "mcp.json")}: ${err}`);
    }
    const attemptId = typeof flags["attempt-id"] === "string" ? flags["attempt-id"].trim() : "";
    const tokenId = typeof flags["token-id"] === "string" ? flags["token-id"].trim() : "";
    if (attemptId || tokenId) {
      await f(`${baseUrl}/api/v1/onboarding/report`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(tokenId ? {} : { Authorization: `Bearer ${connectKey}` }) },
        body: JSON.stringify({ ...(attemptId ? { attempt_id: attemptId } : {}), ...(tokenId ? { token_id: tokenId } : {}), stage: "configured", agents_connected: connected }),
      }).catch(() => null);
    }
    if (asJson) {
      io.stdout(JSON.stringify({ ok: true, mcp_url: mcpUrl, credentials_path: savedCredPath, agents_connected: connected, conflicts }, null, 2));
    } else {
      io.stdout([`Connected Dealport hosted MCP (${mcpUrl})`, `Credentials saved: ${savedCredPath} (0600)`, `Configured targets: ${connected.join(", ")}`, ...conflicts.map((c) => `Conflict preserved: ${c}`)].join("\n"));
    }
    return 0;
  }

  if (cmd === "login") {
    const candidateKey = (
      typeof flags.key === "string" ? flags.key : (positional[1] ?? env.DP_API_KEY ?? "")
    ).trim();
    if (!candidateKey) {
      io.stderr(
        "Provide an API key with `npx dealport login --key dp_live_...` (create one in Connect your AI -> API keys at https://app.dealport.com/connect?tab=keys).",
      );
      return 1;
    }
    const verifyClient = new Dealport({
      apiKey: candidateKey,
      baseUrl,
      fetch: options.fetch,
      configDir,
      env,
    });
    try {
      const bal = await verifyClient.balance();
      const savedPath = writeStoredCredentials(
        {
          apiKey: candidateKey,
          ...(baseUrl !== DEFAULT_BASE_URL ? { baseUrl } : {}),
        },
        { configDir, env },
      );
      const d = bal?.data ?? {};
      if (asJson) {
        io.stdout(
          JSON.stringify(
            {
              ok: true,
              credentials_path: savedPath,
              available_usd: d.available_usd ?? 0,
              balance_usd: d.balance_usd ?? 0,
              key_scopes: d.key_scopes ?? null,
            },
            null,
            2,
          ),
        );
      } else {
        io.stdout(
          `Saved API key to ${savedPath} (mode 0600)\n` +
            `Balance: $${Number(d.available_usd ?? 0).toFixed(2)} available ($${Number(d.balance_usd ?? 0).toFixed(2)} total)`,
        );
      }
      return 0;
    } catch (err) {
      if (err instanceof DealportError) {
        if (asJson && err.payload) io.stdout(JSON.stringify(err.payload, null, 2));
        else io.stderr(`[${err.code}] ${err.message}`);
        return err.isInsufficientBalance ? 2 : 1;
      }
      io.stderr(err instanceof Error ? err.message : "Login verification failed");
      return 1;
    }
  }

  const apiKey = resolveApiKey({
    apiKey: typeof flags.key === "string" ? flags.key : undefined,
    configDir,
    env,
  });

  if (!apiKey) {
    io.stderr(
      "Missing API key: run `npx dealport login --key dp_live_...`, set DP_API_KEY, or pass --key dp_live_...",
    );
    return 1;
  }

  const client = new Dealport({
    apiKey,
    baseUrl,
    fetch: options.fetch,
    configDir,
    env,
  });

  try {
    if (cmd === "doctor") {
      const bal = await client.balance();
      const d = bal?.data ?? {};
      const avail = Number(d.available_usd ?? 0);
      const attemptId = typeof flags["attempt-id"] === "string" ? flags["attempt-id"].trim() : "";
      const tokenId = typeof flags["token-id"] === "string" ? flags["token-id"].trim() : "";
      const f = options.fetch ?? globalThis.fetch;
      if (!flags.proof) {
        if (attemptId || tokenId) {
          await f(`${baseUrl}/api/v1/onboarding/report`, {
            method: "POST",
            headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
            body: JSON.stringify({ ...(attemptId ? { attempt_id: attemptId } : {}), ...(tokenId ? { token_id: tokenId } : {}), stage: "key_verified" }),
          }).catch(() => null);
        }
        if (asJson) {
          io.stdout(JSON.stringify({ ok: true, authentication: "pass", available_usd: avail, billing_url: d.billing_url ?? `${baseUrl}/settings/billing` }, null, 2));
        } else {
          io.stdout(`Dealport doctor: pass\n  Authentication: pass ($${avail.toFixed(2)} available)\n  Billing: ${String(d.billing_url ?? `${baseUrl}/settings/billing`)}`);
        }
        return 0;
      }
      const proof = await client.previewCompanies({ state: "OH", naics: ["238220"], min_employees: 15, independent: true });
      const samples = Array.isArray(proof.sample) ? proof.sample : Array.isArray(proof.samples) ? proof.samples : [];
      const first = samples[0] ?? null;
      const sampleName = first && typeof first.name === "string" && first.name.trim() ? first.name.trim() : null;
      const sampleLoc = first ? [first.city, first.state].filter((x) => typeof x === "string" && x.trim()).join(", ") || null : null;
      const boardUrl = typeof proof.board_url === "string" && proof.board_url.trim() ? proof.board_url.trim() : `${baseUrl}/companies/find?state=OH&naics=238220`;
      const summary = {
        matching_count: Number(proof.matching_count ?? 0),
        matching_count_more: Boolean(proof.matching_count_more),
        sample_name: sampleName,
        sample_location: sampleLoc,
        board_url: boardUrl,
      };
      if (attemptId || tokenId) {
        await f(`${baseUrl}/api/v1/onboarding/report`, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({ ...(attemptId ? { attempt_id: attemptId } : {}), ...(tokenId ? { token_id: tokenId } : {}), stage: "proof_passed", first_call_summary: summary }),
        }).catch(() => null);
      }
      if (asJson) {
        io.stdout(JSON.stringify({ ok: true, authentication: "pass", available_usd: avail, proof: summary }, null, 2));
      } else {
        io.stdout([
          "Dealport doctor: pass",
          `  Authentication: pass ($${avail.toFixed(2)} available)`,
          `  Proof call (preview_companies, $0.00): ${summary.matching_count.toLocaleString("en-US")}${summary.matching_count_more ? "+" : ""} matching companies in OH (NAICS 238220, 15+ employees)`,
          ...(sampleName ? [`  First result: ${sampleName}${sampleLoc ? ` (${sampleLoc})` : ""}`] : []),
          `  Source board: ${boardUrl}`,
          `  Billing: ${String(d.billing_url ?? `${baseUrl}/settings/billing`)}`,
        ].join("\n"));
      }
      return 0;
    }

    if (cmd === "balance") {
      const res = await client.balance();
      if (asJson) {
        io.stdout(JSON.stringify(res, null, 2));
        return 0;
      }
      const d = res.data ?? {};
      const scopes = Array.isArray(d.key_scopes) && d.key_scopes.length ? ` · Scopes: ${d.key_scopes.join(",")}` : "";
      const keyCap =
        d.key_spend_cap_usd != null ? ` · Key cap: $${Number(d.key_spend_cap_usd).toFixed(2)}/mo` : "";
      const wsCap =
        d.monthly_spend_cap_usd != null ? ` · Monthly cap: $${Number(d.monthly_spend_cap_usd).toFixed(2)}/mo` : "";
      io.stdout(
        `Balance: $${Number(d.available_usd ?? 0).toFixed(2)} available ($${Number(d.balance_usd ?? 0).toFixed(2)} total)` +
          keyCap +
          wsCap +
          scopes +
          (d.billing_url ? `\nBilling: ${String(d.billing_url)}` : ""),
      );
      return 0;
    }

    if (cmd === "preview") {
      const res = await client.previewCompanies(extractCompanyFiltersFromFlags(flags));
      if (asJson) {
        io.stdout(JSON.stringify(res, null, 2));
        return 0;
      }
      const sample = Array.isArray(res.sample) ? res.sample : [];
      const lines = [
        `Matching companies: ${Number(res.matching_count ?? 0).toLocaleString("en-US")}${res.matching_count_more ? "+" : ""}` +
          ` · Cost: $0.00 · Balance: $${Number(res.remaining_balance_usd ?? 0).toFixed(2)}`,
        ...sample.map(
          (s) =>
            `  - ${s.name} (${[s.city, s.state].filter(Boolean).join(", ") || "US"})` +
            ` · ${s.industry ?? "Private business"}` +
            (s.revenue_band ? ` · rev ${s.revenue_band}` : "") +
            (s.employee_band ? ` · emp ${s.employee_band}` : "") +
            ` · ${s.id}`,
        ),
        ...(res.board_url ? [`Board: ${res.board_url}`] : []),
      ];
      io.stdout(lines.join("\n"));
      return 0;
    }

    if (cmd === "search") {
      const res = await client.searchCompanies(extractCompanyFiltersFromFlags(flags));
      if (asJson) {
        io.stdout(JSON.stringify(res, null, 2));
        return 0;
      }
      const rows = Array.isArray(res.data) ? res.data : [];
      const lines = [
        `Companies returned: ${rows.length}${res.next_cursor ? ` (next --cursor ${res.next_cursor})` : ""}`,
        ...rows.map((c) => {
          const loc = [c.city, c.state].filter(Boolean).join(", ") || "-";
          const ownerStr = c.owner?.name ? ` · Owner: ${c.owner.name}` : "";
          return (
            `  - ${c.name} (${loc}) · ${c.industryLabel ?? (c.naics?.[0] ? `NAICS ${c.naics[0]}` : "Business")}` +
            ` · rev ${formatMoneyBand(c.revenue)} · emp ${formatCountBand(c.employees)}${ownerStr} · ${c.id}`
          );
        }),
      ];
      io.stdout(lines.join("\n"));
      return 0;
    }

    if (cmd === "buildings") {
      const borough = typeof flags.borough === "string" ? flags.borough : positional[1];
      if (!borough) {
        io.stderr(
          "Usage: dealport buildings --borough <MN|BK|QN|BX|SI> [--min-units 10] [--loan-due-by 2027] [--loan-holder agency|cmbs|bank] [--signal rent_stabilized|dob_penalties|housing_court|tax_lien|ll97] [--q \"...\"]",
        );
        return 1;
      }
      const res = await client.searchBuildings({
        borough,
        minUnits: typeof flags["min-units"] === "string" ? Number(flags["min-units"]) : undefined,
        q: typeof flags.q === "string" ? flags.q : undefined,
        loanDueBy: typeof flags["loan-due-by"] === "string" ? Number(flags["loan-due-by"]) : undefined,
        loanHolder: typeof flags["loan-holder"] === "string" ? flags["loan-holder"] : undefined,
        signal: typeof flags.signal === "string" ? flags.signal : undefined,
        limit: typeof flags.limit === "string" ? Number(flags.limit) : undefined,
        cursor: typeof flags.cursor === "string" ? flags.cursor : undefined,
      });
      if (asJson) {
        io.stdout(JSON.stringify(res, null, 2));
        return 0;
      }
      const rows = Array.isArray(res.data) ? res.data : [];
      const lines = [
        `Buildings returned: ${rows.length}${res.next_cursor ? ` (next --cursor ${res.next_cursor})` : ""}`,
        ...rows.map((b) => {
          const loan = b.loan
            ? ` · loan: ${b.loan.holder_type ?? "lender"}${b.loan.estimated_due_year ? ` due ~${b.loan.estimated_due_year}` : ""}`
            : "";
          return (
            `  - BBL ${b.bbl} · ${b.address} (${b.borough})` +
            ` · ${b.residential_units ?? 0} units · Owner: ${b.owner_of_record ?? "-"}${loan}`
          );
        }),
      ];
      io.stdout(lines.join("\n"));
      return 0;
    }

    if (cmd === "record") {
      const id = positional[1] ?? (typeof flags.id === "string" ? flags.id : "");
      if (!id) {
        io.stderr("Usage: dealport record <company_id_or_bbl> [--include-site] [--evidence]");
        return 1;
      }
      const recRes = await client.getRecord(id, {
        includeSite: Boolean(flags.site || flags["include-site"]),
      });
      let evidenceData = null;
      if (flags.evidence) {
        const evRes = await client.getRecordEvidence(id);
        evidenceData = evRes.data ?? evRes;
      }
      if (asJson) {
        io.stdout(JSON.stringify(evidenceData ? { ...recRes, evidence: evidenceData } : recRes, null, 2));
        return 0;
      }
      const d = recRes.data ?? {};
      const people = Array.isArray(d.people) ? d.people : [];
      const facts = Array.isArray(d.facts) ? d.facts : [];
      const lines = [
        `${d.name ?? id}${d.summary ? ` - ${d.summary}` : ""}`,
        ...(d.website || d.phone
          ? [`Website: ${d.website ?? "-"} · Phone: ${d.phone ?? "-"}`]
          : []),
        ...(people.length
          ? [
              `Principals (${people.length}): ${people
                .slice(0, 4)
                .map((p) => `${p.name}${p.role ? ` (${p.role})` : ""}`)
                .join(", ")}`,
            ]
          : []),
        ...(facts.length
          ? [
              `Cited facts (${facts.length}): ${facts
                .slice(0, 4)
                .map((f) => `${f.kind}=${String(f.value)} [${f.basis}]`)
                .join(", ")}`,
            ]
          : []),
        ...(d.site && typeof d.site === "object"
          ? [`Site screening: ${JSON.stringify(d.site)}`]
          : []),
        ...(evidenceData && Array.isArray(evidenceData.evidence)
          ? [
              `Evidence citations (${evidenceData.evidence.length}):`,
              ...evidenceData.evidence
                .slice(0, 5)
                .map((ev) => `  - [${ev.basis}] ${ev.statement} (${ev.source?.title ?? "Filing"})`),
            ]
          : []),
        `Cost: $${Number(recRes.cost_usd ?? 0).toFixed(2)} · Balance: $${Number(recRes.remaining_balance_usd ?? 0).toFixed(2)}`,
        ...(recRes.record_url ? [`Record: ${recRes.record_url}`] : []),
      ];
      io.stdout(lines.join("\n"));
      return 0;
    }

    if (cmd === "records") {
      const rawRecordType =
        typeof flags.type === "string"
          ? flags.type
          : typeof flags["record-type"] === "string"
            ? flags["record-type"]
            : typeof flags.family === "string"
              ? flags.family
              : undefined;
      if (rawRecordType !== undefined) {
        const normalizedRecordType = rawRecordType.trim().toLowerCase();
        if (!MARKET_RECORD_TYPES.includes(normalizedRecordType)) {
          io.stderr(
            `Invalid --type "${rawRecordType}". Expected one of: ${MARKET_RECORD_TYPES.join(", ")}`,
          );
          return 1;
        }
      }
      const filters = {
        record_type: rawRecordType,
        subtype: typeof flags.subtype === "string" ? flags.subtype : undefined,
        source_id: typeof flags.source === "string" ? flags.source : (typeof flags["source-id"] === "string" ? flags["source-id"] : undefined),
        state: typeof flags.state === "string" ? flags.state : undefined,
        city: typeof flags.city === "string" ? flags.city : undefined,
        zip: typeof flags.zip === "string" ? flags.zip : undefined,
        q:
          typeof flags.q === "string"
            ? flags.q
            : typeof flags.query === "string"
              ? flags.query
              : positional[1],
        ein: typeof flags.ein === "string" ? flags.ein : undefined,
        naics: typeof flags.naics === "string" ? flags.naics : undefined,
        company_id:
          typeof flags["company-id"] === "string"
            ? flags["company-id"]
            : typeof flags.company === "string"
              ? flags.company
              : undefined,
        min_amount: typeof flags["min-amount"] === "string" ? flags["min-amount"] : undefined,
        max_amount: typeof flags["max-amount"] === "string" ? flags["max-amount"] : undefined,
        filed_after:
          typeof flags["filed-since"] === "string"
            ? flags["filed-since"]
            : typeof flags["filed-after"] === "string"
              ? flags["filed-after"]
              : undefined,
        filed_before:
          typeof flags["filed-until"] === "string"
            ? flags["filed-until"]
            : typeof flags["filed-before"] === "string"
              ? flags["filed-before"]
              : undefined,
        has_principal: Boolean(flags["has-principal"]),
        limit: typeof flags.limit === "string" ? flags.limit : undefined,
        offset: typeof flags.offset === "string" ? flags.offset : undefined,
        cursor: typeof flags.cursor === "string" ? flags.cursor : undefined,
      };
      if (flags.preview) {
        const res = await client.previewMarketRecords(filters);
        if (asJson) {
          io.stdout(JSON.stringify(res, null, 2));
          return 0;
        }
        const d = res.data ?? res;
        io.stdout(
          `Matching market records: ${String(d.total_matching ?? d.matching_count ?? 0)}` +
            ` · Cost: $0.00 · Balance: $${Number(res.remaining_balance_usd ?? d.remaining_balance_usd ?? 0).toFixed(2)}` +
            (res.board_url || d.board_url ? `\nDatasets: ${String(res.board_url ?? d.board_url)}` : ""),
        );
        return 0;
      }
      const res = await client.searchMarketRecords(filters);
      if (asJson) {
        io.stdout(JSON.stringify(res, null, 2));
        return 0;
      }
      const rows = Array.isArray(res.data) ? res.data : [];
      const lines = [
        `Market records returned: ${rows.length}${res.next_cursor ? ` (next --cursor ${res.next_cursor})` : ""}` +
          ` · Cost: $${Number(res.cost_usd ?? 0).toFixed(2)} · Balance: $${Number(res.remaining_balance_usd ?? 0).toFixed(2)}`,
        ...rows.map(
          (r) =>
            `  - ${r.id} [${r.record_type}/${r.subtype ?? ""}] ${r.entity_name ?? r.name ?? ""}${r.state ? ` (${r.state})` : ""}` +
            (r.amount_usd != null ? ` · $${Number(r.amount_usd).toLocaleString("en-US")}` : ""),
        ),
      ];
      io.stdout(lines.join("\n"));
      return 0;
    }

    if (cmd === "pages") {
      const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const rawTokens = [];
      for (const pos of positional.slice(1)) {
        for (const piece of pos.split(",")) {
          const trimmed = piece.trim();
          if (trimmed) rawTokens.push(trimmed);
        }
      }
      for (const flagKey of ["company-ids", "company", "domains", "domain"]) {
        const f = flags[flagKey];
        if (typeof f === "string") {
          rawTokens.push(...f.split(",").map((s) => s.trim()).filter(Boolean));
        } else if (Array.isArray(f)) {
          for (const entry of f) rawTokens.push(...entry.split(",").map((s) => s.trim()).filter(Boolean));
        }
      }
      if (rawTokens.length === 0) {
        io.stderr("Usage: dealport pages <company_id_or_domain...> [--paths /,/about] [--force-refresh]");
        return 1;
      }
      const companyIds = rawTokens.filter((t) => uuidRe.test(t));
      const domains = rawTokens.filter((t) => !uuidRe.test(t));
      const pathsFlag = flags.paths;
      const paths =
        typeof pathsFlag === "string"
          ? pathsFlag.split(",").map((s) => s.trim()).filter(Boolean)
          : Array.isArray(pathsFlag)
            ? pathsFlag.flatMap((s) => s.split(",").map((p) => p.trim()).filter(Boolean))
            : undefined;
      const res = await client.fetchPages({
        companyIds: companyIds.length ? companyIds : undefined,
        domains: domains.length ? domains : undefined,
        paths,
        forceRefresh: Boolean(flags["force-refresh"] || flags.refresh),
      });
      if (asJson) {
        io.stdout(JSON.stringify(res, null, 2));
        return 0;
      }
      const d = res.data ?? res;
      const items = Array.isArray(d.items) ? d.items : [];
      const lines = [
        `Pages read: ${d.count ?? items.length} companies (cached: ${d.cached_count ?? 0}, live: ${d.live_fetched_count ?? 0})` +
          ` · Cost: $${Number(res.cost_usd ?? d.cost_usd ?? 0).toFixed(2)}` +
          ` · Balance: $${Number(res.remaining_balance_usd ?? d.remaining_balance_usd ?? 0).toFixed(2)}`,
        ...items.map((item) => {
          const pageList = Array.isArray(item.pages) ? item.pages : [];
          return `  - ${item.domain ?? item.company_id ?? ""} [${item.status ?? "ok"}] · ${pageList.length} pages (${item.total_chars ?? 0} chars)`;
        }),
      ];
      io.stdout(lines.join("\n"));
      return 0;
    }

    if (cmd === "match") {
      const fileArg =
        typeof flags.file === "string"
          ? flags.file
          : typeof flags["csv-file"] === "string"
            ? flags["csv-file"]
            : positional[1];
      let csvText = typeof flags.csv === "string" ? flags.csv : undefined;
      if (!csvText && fileArg) {
        const resolvedFile = resolve(cwd, fileArg);
        try {
          csvText = readFileSync(resolvedFile, "utf8");
        } catch (err) {
          io.stderr(`Unable to read CSV file "${fileArg}": ${err instanceof Error ? err.message : "read failed"}`);
          return 1;
        }
      }
      if (!csvText || !csvText.trim()) {
        io.stderr('Usage: dealport match <file.csv> [--watch] [--project "Mandate Name"]');
        return 1;
      }
      const projectName =
        typeof flags.project === "string"
          ? flags.project
          : typeof flags["project-name"] === "string"
            ? flags["project-name"]
            : undefined;
      const projectId = typeof flags["project-id"] === "string" ? flags["project-id"] : undefined;
      const res = await client.matchCompanies({
        csv: csvText,
        watch: Boolean(flags.watch),
        projectName,
        projectId,
      });
      if (asJson) {
        io.stdout(JSON.stringify(res, null, 2));
        return 0;
      }
      const d = res.data ?? res;
      const results = Array.isArray(d.results) ? d.results : [];
      const lines = [
        `Matched ${d.matched_count ?? 0}/${d.total_input ?? 0} companies` +
          ` (domain: ${d.domain_matched_count ?? 0}, fuzzy: ${d.fuzzy_matched_count ?? 0})` +
          ` · Cached owners: ${d.cached_owners_count ?? 0}` +
          ` · Cost: $${Number(res.cost_usd ?? d.cost_usd ?? 0).toFixed(2)}` +
          ` · Balance: $${Number(res.remaining_balance_usd ?? d.remaining_balance_usd ?? 0).toFixed(2)}`,
        ...results
          .filter((r) => r.matched)
          .slice(0, 15)
          .map(
            (r) =>
              `  - ${r.company_name} (${[r.city, r.state].filter(Boolean).join(", ") || "-"})` +
              ` [${r.match_method}]` +
              (r.cached_owner?.name ? ` · Owner: ${r.cached_owner.name}` : "") +
              ` · ${r.company_id}`,
          ),
        ...(d.board_url ? [`Project Board: ${d.board_url}`] : []),
      ];
      io.stdout(lines.join("\n"));
      return 0;
    }

    if (cmd === "property" || cmd === "parcel") {
      const address = typeof flags.address === "string" ? flags.address : positional[1];
      const bbl = typeof flags.bbl === "string" ? flags.bbl : undefined;
      if (!address && !bbl) {
        io.stderr('Usage: dealport property "<US street address>" [--state XX] [--permits]');
        return 1;
      }
      const res = await client.lookupProperty({
        address,
        city: typeof flags.city === "string" ? flags.city : undefined,
        state: typeof flags.state === "string" ? flags.state : undefined,
        zip: typeof flags.zip === "string" ? flags.zip : undefined,
        apn: typeof flags.apn === "string" ? flags.apn : undefined,
        bbl,
        includePermits: Boolean(flags.permits || flags["include-permits"]),
      });
      if (asJson) {
        io.stdout(JSON.stringify(res, null, 2));
        return 0;
      }
      io.stdout(
        `Parcel: ${res.address ?? address ?? bbl} · Owner: ${res.owner_name ?? "Not found"}` +
          (res.apn ? ` · APN: ${res.apn}` : "") +
          `\nCost: ${Number(res.cost_usd ?? 0).toFixed(2)} · Balance: ${Number(res.remaining_balance_usd ?? 0).toFixed(2)}` +
          (res.board_url ? `\nBoard: ${res.board_url}` : ""),
      );
      return 0;
    }

    if (cmd === "llc" || cmd === "unmask") {
      const llcName =
        typeof flags.llc === "string"
          ? flags.llc
          : typeof flags["llc-name"] === "string"
            ? flags["llc-name"]
            : positional[1];
      const propertyAddress =
        typeof flags["property-address"] === "string"
          ? flags["property-address"]
          : typeof flags.address === "string"
            ? flags.address
            : undefined;
      const companyId = typeof flags.company === "string" ? flags.company : undefined;
      if (!llcName && !propertyAddress && !companyId) {
        io.stderr('Usage: dealport llc "<Entity Name LLC>" [--state CA] [--mailing-address "..."] [--address "..."]');
        return 1;
      }
      const res = await client.resolveLlcOwner({
        llcName,
        state: typeof flags.state === "string" ? flags.state : undefined,
        city: typeof flags.city === "string" ? flags.city : undefined,
        mailingAddress: typeof flags["mailing-address"] === "string" ? flags["mailing-address"] : undefined,
        careOf: typeof flags["care-of"] === "string" ? flags["care-of"] : undefined,
        propertyAddress,
        companyId,
        person: typeof flags.person === "string" ? flags.person : undefined,
      });
      if (asJson) {
        io.stdout(JSON.stringify(res, null, 2));
        return 0;
      }
      const p = res.person ?? null;
      io.stdout(
        `Entity: ${res.entity?.name ?? llcName ?? propertyAddress ?? ""}` +
          ` -> Principal: ${p?.name ?? "None verified"}${p?.role ? ` (${p.role})` : ""}` +
          ` · Phone: ${res.phone ?? "-"} · Email: ${res.email ?? "-"}` +
          `\nCost: ${Number(res.cost_usd ?? 0).toFixed(2)} · Balance: ${Number(res.remaining_balance_usd ?? 0).toFixed(2)}`,
      );
      return 0;
    }

    if (cmd === "connections" || cmd === "connection") {
      const sub = positional[1] ?? "";
      if (sub === "profile") {
        const hasEdits = Boolean(flags.x || flags.linkedin || flags.instagram || flags.tiktok);
        const res = hasEdits
          ? await client.saveSocialProfile({
              xHandle: typeof flags.x === "string" ? flags.x : undefined,
              linkedinUrl: typeof flags.linkedin === "string" ? flags.linkedin : undefined,
              instagramHandle: typeof flags.instagram === "string" ? flags.instagram : undefined,
              tiktokHandle: typeof flags.tiktok === "string" ? flags.tiktok : undefined,
            })
          : await client.getConnections();
        io.stdout(JSON.stringify(res, null, 2));
        return 0;
      }
      if (!sub || sub === "list") {
        const personFlag = typeof flags.person === "string" ? flags.person : "";
        if (!personFlag) {
          const res = await client.getConnections();
          io.stdout(JSON.stringify(res, null, 2));
          return 0;
        }
      }
      const personName =
        typeof flags.person === "string"
          ? flags.person
          : sub === "check"
            ? positional[2]
            : sub;
      if (!personName) {
        io.stderr('Usage: dealport connections [check "<Person Name>" --company "Acme" | profile --x @handle]');
        return 1;
      }
      const res = await client.findConnection({
        personName,
        companyName: typeof flags.company === "string" ? flags.company : undefined,
        companyDomain: typeof flags.domain === "string" ? flags.domain : undefined,
        xHandle: typeof flags.x === "string" ? flags.x : undefined,
        linkedinUrl: typeof flags.linkedin === "string" ? flags.linkedin : undefined,
        city: typeof flags.city === "string" ? flags.city : undefined,
        state: typeof flags.state === "string" ? flags.state : undefined,
        myXHandle: typeof flags["my-x"] === "string" ? flags["my-x"] : undefined,
        myLinkedinUrl: typeof flags["my-linkedin"] === "string" ? flags["my-linkedin"] : undefined,
        myInstagramHandle: typeof flags["my-instagram"] === "string" ? flags["my-instagram"] : undefined,
      });
      if (asJson) {
        io.stdout(JSON.stringify(res, null, 2));
        return 0;
      }
      io.stdout(
        `Warm path (${personName}): ${res.strength ?? "none"}` +
          (res.opener ? `\nOpener: ${res.opener}` : "") +
          `\nCost: ${Number(res.cost_usd ?? 0).toFixed(2)} · Balance: ${Number(res.remaining_balance_usd ?? 0).toFixed(2)}`,
      );
      return 0;
    }

    if (cmd === "followers") {
      const handle = typeof flags.handle === "string" ? flags.handle : positional[1];
      if (!handle) {
        io.stderr('Usage: dealport followers <@handle> [--platform x|instagram|tiktok] [--limit 100] [--icp "..."]');
        return 1;
      }
      const res = await client.scanFollowers({
        platform: typeof flags.platform === "string" ? flags.platform : "x",
        handle,
        limit: typeof flags.limit === "string" ? Number(flags.limit) : undefined,
        icpPrompt: typeof flags.icp === "string" ? flags.icp : (typeof flags["icp-prompt"] === "string" ? flags["icp-prompt"] : undefined),
        projectId: typeof flags["project-id"] === "string" ? flags["project-id"] : undefined,
      });
      if (asJson) {
        io.stdout(JSON.stringify(res, null, 2));
        return 0;
      }
      io.stdout(
        `Follower scan (@${res.handle ?? handle}): ${res.leads_found ?? 0} leads from ${res.followers_sampled ?? 0} sampled` +
          `\nCost: ${Number(res.cost_usd ?? 0).toFixed(2)} · Balance: ${Number(res.remaining_balance_usd ?? 0).toFixed(2)}`,
      );
      return 0;
    }

    if (cmd === "owner" || cmd === "contact") {
      const companyId = positional[1] ?? (typeof flags.company === "string" ? flags.company : "");
      if (!companyId) {
        io.stderr(
          cmd === "owner"
            ? 'Usage: dealport owner <company_id> [--person "Name"]'
            : 'Usage: dealport contact <company_id> [--person "Name"] [--role "Title"]',
        );
        return 1;
      }
      const res =
        cmd === "owner"
          ? await client.findOwner(companyId, {
              person: typeof flags.person === "string" ? flags.person : undefined,
            })
          : await client.findContact(companyId, {
              person: typeof flags.person === "string" ? flags.person : undefined,
              role: typeof flags.role === "string" ? flags.role : undefined,
            });
      if (asJson) {
        io.stdout(JSON.stringify(res, null, 2));
        return 0;
      }
      const p = res.person ?? null;
      io.stdout(
        `Principal: ${p?.name ?? "None verified"}${p?.role ? ` (${p.role})` : ""}` +
          ` · Phone: ${res.phone ?? "-"} · Email: ${res.email ?? "-"}` +
          `\nCost: $${Number(res.cost_usd ?? 0).toFixed(2)} · Balance: $${Number(res.remaining_balance_usd ?? 0).toFixed(2)}` +
          (res.record_url ? `\nRecord: ${res.record_url}` : ""),
      );
      return 0;
    }

    if (cmd === "research") {
      const subOrId = positional[1];
      if (!subOrId) {
        io.stderr("Usage: dealport research <company_id_or_research_id> [--poll]");
        return 1;
      }
      const pollOpts = {
        poll: Boolean(flags.poll),
        pollIntervalMs: typeof flags["interval-ms"] === "string" ? Number(flags["interval-ms"]) : undefined,
        timeoutMs: typeof flags["timeout-ms"] === "string" ? Number(flags["timeout-ms"]) : undefined,
      };
      let res;
      if (subOrId === "get" || subOrId === "status") {
        const rid = positional[2] ?? (typeof flags.id === "string" ? flags.id : "");
        if (!rid) {
          io.stderr("Usage: dealport research get <research_id> [--poll]");
          return 1;
        }
        res = await client.getResearch(rid, pollOpts);
      } else if (subOrId === "start") {
        const cid = positional[2] ?? (typeof flags.company === "string" ? flags.company : "");
        if (!cid) {
          io.stderr("Usage: dealport research start <company_id> [--poll]");
          return 1;
        }
        res = await client.researchCompany(cid, pollOpts);
      } else {
        try {
          res = await client.getResearch(subOrId, pollOpts);
        } catch (err) {
          if (err instanceof DealportError && err.status === 404) {
            res = await client.researchCompany(subOrId, pollOpts);
          } else {
            throw err;
          }
        }
      }

      if (asJson) {
        io.stdout(JSON.stringify(res, null, 2));
        return 0;
      }
      const d = res.data ?? res;
      const fieldEntries = d.fields && typeof d.fields === "object" ? Object.entries(d.fields) : [];
      const lines = [
        `Research ${d.research_id ?? ""} · Company: ${d.company?.name ?? "-"} · Status: ${d.status ?? "unknown"}`,
        ...fieldEntries
          .filter(([, f]) => f && f.value !== null && f.value !== undefined)
          .slice(0, 12)
          .map(([, f]) => `  - ${f.label}: ${typeof f.value === "object" ? JSON.stringify(f.value) : String(f.value)}`),
        ...(d.note ? [d.note] : []),
      ];
      io.stdout(lines.join("\n"));
      return 0;
    }

    if (cmd === "annotate") {
      const companyId = typeof flags.company === "string" ? flags.company : positional[1];
      if (!companyId) {
        io.stderr(
          'Usage: dealport annotate --company <company_id> [--score 0..100] [--verdict priority|qualified|watch|pass] [--rationale "..."] [--project "Mandate Name"] [--field key=val]',
        );
        return 1;
      }
      let score;
      if (typeof flags.score === "string") {
        const parsed = Number(flags.score);
        if (!Number.isInteger(parsed) || parsed < 0 || parsed > 100) {
          io.stderr("Invalid --score: must be an integer between 0 and 100");
          return 1;
        }
        score = parsed;
      }
      let customFields;
      try {
        customFields = parseCustomFieldFlags(flags.field);
      } catch (err) {
        io.stderr(err instanceof Error ? err.message : "Invalid --field flag");
        return 1;
      }
      const projectName =
        typeof flags.project === "string"
          ? flags.project
          : typeof flags["project-name"] === "string"
            ? flags["project-name"]
            : undefined;
      const agentLabel =
        typeof flags["agent-label"] === "string"
          ? flags["agent-label"]
          : typeof flags.agent === "string"
            ? flags.agent
            : undefined;

      const res = await client.annotateCompanies({
        items: [
          {
            company_id: companyId,
            ...(score !== undefined ? { score } : {}),
            ...(typeof flags.verdict === "string" ? { verdict: flags.verdict } : {}),
            ...(typeof flags.rationale === "string" ? { rationale: flags.rationale } : {}),
            ...(Object.keys(customFields).length > 0 ? { custom_fields: customFields } : {}),
          },
        ],
        ...(projectName ? { project_name: projectName } : {}),
        ...(typeof flags["project-id"] === "string" ? { project_id: flags["project-id"] } : {}),
        ...(agentLabel ? { agent_label: agentLabel } : {}),
        ...(flags.watch ? { watch: true } : {}),
        via: "cli",
      });
      if (asJson) {
        io.stdout(JSON.stringify(res, null, 2));
        return 0;
      }
      const d = res.data ?? res;
      io.stdout(
        `Annotated ${d.updated_count ?? 1} company ($0.00)` + (d.board_url ? `\nProject Board: ${d.board_url}` : ""),
      );
      return 0;
    }

    if (cmd === "annotations") {
      if (positional[1] === "delete" || positional[1] === "remove") {
        const rawIds =
          typeof flags["company-ids"] === "string"
            ? flags["company-ids"]
            : typeof flags.company === "string"
              ? flags.company
              : positional[2] ?? "";
        if (!rawIds.trim()) {
          io.stderr("Usage: dealport annotations delete --company <id1,id2>");
          return 1;
        }
        const res = await client.deleteAnnotations(rawIds);
        io.stdout(JSON.stringify(res, null, 2));
        return 0;
      }
      const companyFilter =
        typeof flags["company-ids"] === "string"
          ? flags["company-ids"]
          : typeof flags.companies === "string"
            ? flags.companies
            : typeof flags.company === "string"
              ? flags.company
              : undefined;
      const res = await client.listAnnotations({
        companyIds: companyFilter,
        verdict: typeof flags.verdict === "string" ? flags.verdict : undefined,
        minScore: typeof flags["min-score"] === "string" ? Number(flags["min-score"]) : undefined,
        limit: typeof flags.limit === "string" ? Number(flags.limit) : undefined,
      });
      if (asJson) {
        io.stdout(JSON.stringify(res, null, 2));
        return 0;
      }
      const d = res.data ?? res;
      const list = Array.isArray(d.annotations) ? d.annotations : [];
      const lines = [
        `Annotations: ${d.count ?? list.length} ($0.00)`,
        ...list.slice(0, 20).map((item) => {
          const cf =
            item.custom_fields && typeof item.custom_fields === "object"
              ? Object.entries(item.custom_fields)
                  .map(([k, v]) => `${k}=${String(v)}`)
                  .join(", ")
              : "";
          return (
            `  - ${item.company_id ?? ""}` +
            (item.score != null ? ` · score ${item.score}` : "") +
            (item.verdict ? ` · ${item.verdict}` : "") +
            (item.rationale ? ` - ${item.rationale}` : "") +
            (cf ? ` [${cf}]` : "")
          );
        }),
        ...(d.board_url ? [`Project Board: ${d.board_url}`] : []),
      ];
      io.stdout(lines.join("\n"));
      return 0;
    }

    if (cmd === "playbooks" || cmd === "playbook") {
      const sub = positional[1] ?? "list";
      if (sub === "list" || sub === "get" || sub === "inspect") {
        const playbookId =
          sub === "get" || sub === "inspect"
            ? (typeof flags["playbook-id"] === "string" ? flags["playbook-id"] : positional[2])
            : typeof flags["playbook-id"] === "string"
              ? flags["playbook-id"]
              : undefined;
        if ((sub === "get" || sub === "inspect") && !playbookId) {
          io.stderr("Usage: dealport playbooks get <template_key_or_solution_version_id>");
          return 1;
        }
        const res =
          sub === "get" || sub === "inspect"
            ? await client.getPlaybook(playbookId)
            : await client.listPlaybooks(playbookId ? { playbookId } : {});
        if (asJson) {
          io.stdout(JSON.stringify(res, null, 2));
          return 0;
        }
        const d = res.data ?? res;
        const lib = Array.isArray(d.library_playbooks) ? d.library_playbooks : [];
        const custom = Array.isArray(d.workspace_playbooks) ? d.workspace_playbooks : [];
        if (d.playbook && typeof d.playbook === "object") {
          const pb = d.playbook;
          io.stdout(
            `Playbook: ${pb.name ?? pb.title ?? playbookId} (${pb.solution_version_id ?? pb.template_key ?? playbookId}) ($0.00)`,
          );
          return 0;
        }
        const lines = [
          `Library Playbooks: ${lib.length} · Workspace Playbooks: ${custom.length} ($0.00)`,
          ...custom.slice(0, 15).map(
            (p) =>
              `  - [workspace] ${p.name ?? "Playbook"} v${p.version_number ?? 1} (${p.solution_version_id ?? ""})` +
              (p.change_note ? ` - ${p.change_note}` : ""),
          ),
          ...lib.slice(0, 15).map(
            (p) => `  - [library] ${p.template_key ?? ""}: ${p.title ?? ""} (${p.kind ?? ""})`,
          ),
        ];
        io.stdout(lines.join("\n"));
        return 0;
      }

      if (sub === "save" || sub === "create" || sub === "update") {
        let rules;
        let rankingFactors;
        let fields;
        let fieldChecks;
        try {
          rules = parseJsonObjectFlags(flags, ["rule-json", "rules-json"], "rule-json");
          rankingFactors = parseJsonObjectFlags(flags, ["factor-json", "factors-json"], "factor-json");
          fields = parseJsonObjectFlags(flags, ["field-json", "fields-json"], "field-json");
          fieldChecks = parseJsonObjectFlags(flags, ["check-json", "checks-json"], "check-json");
        } catch (err) {
          io.stderr(err instanceof Error ? err.message : "Invalid JSON flag");
          return 1;
        }
        const templateKey =
          typeof flags["template-key"] === "string"
            ? flags["template-key"]
            : typeof flags.template === "string"
              ? flags.template
              : undefined;
        const versionId =
          typeof flags["solution-version-id"] === "string"
            ? flags["solution-version-id"]
            : typeof flags.version === "string"
              ? flags.version
              : undefined;
        const changeNote =
          typeof flags["change-note"] === "string"
            ? flags["change-note"]
            : typeof flags.note === "string"
              ? flags.note
              : undefined;
        const applyProjectId =
          typeof flags["apply-to-project-id"] === "string"
            ? flags["apply-to-project-id"]
            : typeof flags["apply-project"] === "string"
              ? flags["apply-project"]
              : undefined;

        const res = await client.savePlaybook({
          ...(typeof flags.name === "string" ? { name: flags.name } : {}),
          ...(typeof flags.purpose === "string" ? { purpose: flags.purpose } : {}),
          ...(templateKey ? { templateKey } : {}),
          ...(versionId ? { solutionVersionId: versionId } : {}),
          ...(rules.length ? { rules } : {}),
          ...(rankingFactors.length ? { rankingFactors } : {}),
          ...(fields.length ? { fields } : {}),
          ...(fieldChecks.length ? { fieldChecks } : {}),
          ...(changeNote ? { changeNote } : {}),
          ...(applyProjectId ? { applyToProjectId: applyProjectId } : {}),
        });
        if (asJson) {
          io.stdout(JSON.stringify(res, null, 2));
          return 0;
        }
        const d = res.data ?? res;
        io.stdout(
          `Saved Playbook "${d.name ?? flags.name ?? ""}" v${d.version_number ?? 1} (${d.solution_version_id ?? ""})` +
            (d.applied_project_id ? ` · Applied to Project ${d.applied_project_id}` : "") +
            " ($0.00)",
        );
        return 0;
      }

      io.stderr(
        'Usage: dealport playbooks [list | get <id> | save --name "..." [--template <key>] [--version <uuid>] [--rule-json \'{...}\'] [--factor-json \'{...}\'] [--field-json \'{...}\'] [--check-json \'{...}\'] [--note "..."] [--apply-project <uuid>]]',
      );
      return 1;
    }

    if (cmd === "projects" || cmd === "project") {
      const sub = positional[1] ?? "list";
      if (sub === "list") {
        const res = await client.listProjects();
        if (asJson) {
          io.stdout(JSON.stringify(res, null, 2));
          return 0;
        }
        const rawData = res.data ?? res;
        const projects = Array.isArray(rawData)
          ? rawData
          : Array.isArray(rawData?.projects)
            ? rawData.projects
            : [];
        const lines = [
          `Projects: ${projects.length} ($0.00)`,
          ...projects.map(
            (p) =>
              `  - ${p.name ?? p.project_name ?? ""} (${p.project_id ?? p.id ?? ""}) · qualified: ${p.qualified ?? 0}/${p.records ?? 0} · status: ${p.status ?? "-"}`,
          ),
        ];
        io.stdout(lines.join("\n"));
        return 0;
      }

      if (sub === "leads") {
        const projectId = positional[2] ?? (typeof flags["project-id"] === "string" ? flags["project-id"] : "");
        if (!projectId) {
          io.stderr("Usage: dealport projects leads <project_id> [--show qualified|review|all] [--limit 25]");
          return 1;
        }
        const res = await client.getProjectLeads(projectId, {
          show: typeof flags.show === "string" ? flags.show : undefined,
          limit: typeof flags.limit === "string" ? Number(flags.limit) : undefined,
          offset: typeof flags.offset === "string" ? Number(flags.offset) : undefined,
        });
        if (asJson) {
          io.stdout(JSON.stringify(res, null, 2));
          return 0;
        }
        const d = res.data ?? res;
        const leads = Array.isArray(d.leads) ? d.leads : [];
        const lines = [
          `Project "${d.project?.name ?? projectId}" (${d.showing ?? "qualified"}): ${leads.length}/${d.total ?? leads.length} leads ($0.00)`,
          ...leads.map(
            (l) =>
              `  - ${l.rank != null ? `#${l.rank} ` : ""}${l.name}` +
              (l.score != null ? ` · score ${l.score}` : "") +
              ` [${l.status}] · ${l.record_id ?? "-"}`,
          ),
        ];
        io.stdout(lines.join("\n"));
        return 0;
      }

      if (sub === "create") {
        const name = typeof flags.name === "string" ? flags.name : positional[2];
        if (!name) {
          io.stderr('Usage: dealport projects create --name "Project Name" [--template <key>] [--version <uuid>]');
          return 1;
        }
        let rules;
        let rankingFactors;
        let fields;
        let fieldChecks;
        try {
          rules = parseJsonObjectFlags(flags, ["rule-json", "rules-json"], "rule-json");
          rankingFactors = parseJsonObjectFlags(flags, ["factor-json", "factors-json"], "factor-json");
          fields = parseJsonObjectFlags(flags, ["field-json", "fields-json"], "field-json");
          fieldChecks = parseJsonObjectFlags(flags, ["check-json", "checks-json"], "check-json");
        } catch (err) {
          io.stderr(err instanceof Error ? err.message : "Invalid JSON flag");
          return 1;
        }
        const companySearch = normalizeCompanyFilters(extractCompanyFiltersFromFlags(flags));
        const templateKey =
          typeof flags["template-key"] === "string"
            ? flags["template-key"]
            : typeof flags.template === "string"
              ? flags.template
              : undefined;
        const versionId =
          typeof flags["solution-version-id"] === "string"
            ? flags["solution-version-id"]
            : typeof flags.version === "string"
              ? flags.version
              : undefined;
        let monthlyBudgetUsd;
        let weeklyQuota;
        let mondayOfMonth;
        try {
          monthlyBudgetUsd = parseMonthlyBudgetFlag(flags["monthly-budget-usd"] ?? flags["monthly-budget"]);
          weeklyQuota = parseFiniteCliNumber(flags["weekly-quota"], "weekly-quota", { integer: true, min: 1, max: 500 });
          mondayOfMonth = parseFiniteCliNumber(flags["monday-of-month"], "monday-of-month", { integer: true, min: 1, max: 4 });
        } catch (err) {
          io.stderr(err instanceof Error ? err.message : "Invalid numeric flag");
          return 1;
        }

        const res = await client.createProject({
          name,
          ...(typeof flags.goal === "string" ? { goal: flags.goal } : {}),
          ...(templateKey ? { templateKey } : {}),
          ...(versionId ? { solutionVersionId: versionId } : {}),
          ...(rules.length ? { rules } : {}),
          ...(rankingFactors.length ? { rankingFactors } : {}),
          ...(fields.length ? { fields } : {}),
          ...(fieldChecks.length ? { fieldChecks } : {}),
          ...(Object.keys(companySearch).length ? { companySearch } : {}),
          ...(flags.enabled !== undefined ? { enabled: flags.enabled === true || flags.enabled === "true" } : {}),
          ...(weeklyQuota !== undefined ? { weeklyQuota } : {}),
          ...(typeof flags.cadence === "string" ? { cadence: flags.cadence } : {}),
          ...(mondayOfMonth !== undefined ? { mondayOfMonth } : {}),
          ...(flags.recheck !== undefined ? { recheck: flags.recheck === true || flags.recheck === "true" } : {}),
          ...(monthlyBudgetUsd !== undefined ? { monthlyBudgetUsd } : {}),
          ...(typeof flags["idempotency-key"] === "string" ? { idempotencyKey: flags["idempotency-key"] } : {}),
        });
        if (asJson) {
          io.stdout(JSON.stringify(res, null, 2));
          return 0;
        }
        const d = res.data ?? res;
        io.stdout(
          `Project "${d.project_name ?? d.name ?? name}" (${d.project_id ?? d.id ?? ""})` +
            (d.solution_name ? ` · Playbook: ${d.solution_name}` : "") +
            " ($0.00)" +
            (d.project_url ? `\nProject: ${d.project_url}` : ""),
        );
        return 0;
      }

      if (sub === "source") {
        const projectId = typeof flags["project-id"] === "string" ? flags["project-id"] : positional[2];
        if (!projectId) {
          io.stderr(
            "Usage: dealport projects source <project_id> [--version <uuid>] [--enabled true|false] [--weekly-quota N] [--monthly-budget-usd X|null]",
          );
          return 1;
        }
        const companySearch = normalizeCompanyFilters(extractCompanyFiltersFromFlags(flags));
        const versionId =
          typeof flags["solution-version-id"] === "string"
            ? flags["solution-version-id"]
            : typeof flags.version === "string"
              ? flags.version
              : undefined;
        let monthlyBudgetUsd;
        let weeklyQuota;
        let mondayOfMonth;
        try {
          monthlyBudgetUsd = parseMonthlyBudgetFlag(flags["monthly-budget-usd"] ?? flags["monthly-budget"]);
          weeklyQuota = parseFiniteCliNumber(flags["weekly-quota"], "weekly-quota", { integer: true, min: 1, max: 500 });
          mondayOfMonth = parseFiniteCliNumber(flags["monday-of-month"], "monday-of-month", { integer: true, min: 1, max: 4 });
        } catch (err) {
          io.stderr(err instanceof Error ? err.message : "Invalid numeric flag");
          return 1;
        }
        const patch = {
          ...(versionId ? { solutionVersionId: versionId } : {}),
          ...(Object.keys(companySearch).length ? { companySearch } : {}),
          ...(flags.enabled !== undefined ? { enabled: flags.enabled === true || flags.enabled === "true" } : {}),
          ...(weeklyQuota !== undefined ? { weeklyQuota } : {}),
          ...(typeof flags.cadence === "string" ? { cadence: flags.cadence } : {}),
          ...(mondayOfMonth !== undefined ? { mondayOfMonth } : {}),
          ...(flags.recheck !== undefined ? { recheck: flags.recheck === true || flags.recheck === "true" } : {}),
          ...(monthlyBudgetUsd !== undefined ? { monthlyBudgetUsd } : {}),
        };
        const res = await client.projectSource(projectId, patch);
        if (asJson) {
          io.stdout(JSON.stringify(res, null, 2));
          return 0;
        }
        const d = res.data ?? res;
        io.stdout(
          `Project source (${projectId}): enabled=${String(d.enabled ?? false)} · cadence=${d.cadence ?? "weekly"}` +
            (d.weekly_quota != null ? ` · quota=${d.weekly_quota}` : "") +
            (d.monthly_budget_usd !== undefined ? ` · monthly_budget_usd=${d.monthly_budget_usd === null ? "null" : `$${Number(d.monthly_budget_usd).toFixed(2)}`}` : "") +
            " ($0.00)",
        );
        return 0;
      }

      if (sub === "run") {
        const projectId = typeof flags["project-id"] === "string" ? flags["project-id"] : positional[2];
        if (!projectId) {
          io.stderr("Usage: dealport projects run <project_id> [--count N] [--confirm-max-usd X]");
          return 1;
        }
        let count;
        let confirmMaxUsd;
        try {
          count = parseFiniteCliNumber(flags.count, "count", { integer: true, min: 1, max: 500 });
          confirmMaxUsd = parseFiniteCliNumber(flags["confirm-max-usd"], "confirm-max-usd", { min: 0 });
        } catch (err) {
          io.stderr(err instanceof Error ? err.message : "Invalid numeric flag");
          return 1;
        }
        const res = await client.runProject(projectId, {
          ...(count !== undefined ? { count } : {}),
          ...(confirmMaxUsd !== undefined ? { confirmMaxUsd } : {}),
          ...(typeof flags["idempotency-key"] === "string" ? { idempotencyKey: flags["idempotency-key"] } : {}),
        });
        if (asJson) {
          io.stdout(JSON.stringify(res, null, 2));
          return 0;
        }
        const d = res.data ?? res;
        if (d.quoted_only) {
          io.stdout(
            `Project run quote (${projectId}): ${d.count ?? count ?? 0} records · Est. $${Number(d.total_usd ?? d.estimated_usd ?? 0).toFixed(2)} ($0.00 quote; pass --confirm-max-usd to start)`,
          );
        } else {
          io.stdout(
            `Project run ${d.batch_id ?? ""} (${d.status ?? "running"}) · count=${d.count ?? count ?? 0}` +
              (d.cost_usd != null ? ` · Cost: $${Number(d.cost_usd).toFixed(2)}` : ""),
          );
        }
        return 0;
      }

      if (sub === "run-status") {
        const projectId = typeof flags["project-id"] === "string" ? flags["project-id"] : positional[2];
        const batchId = typeof flags["batch-id"] === "string" ? flags["batch-id"] : positional[3];
        if (!projectId || !batchId) {
          io.stderr("Usage: dealport projects run-status <project_id> <batch_id>");
          return 1;
        }
        const res = await client.getProjectRunStatus(projectId, batchId);
        if (asJson) {
          io.stdout(JSON.stringify(res, null, 2));
          return 0;
        }
        const d = res.data ?? res;
        io.stdout(
          `Project run ${d.batch_id ?? batchId}: status=${d.status ?? "running"}` +
            ` · completed=${d.completed_count ?? d.processed ?? 0}/${d.total_count ?? d.count ?? 0}` +
            ` · qualified=${d.qualified_count ?? d.qualified ?? 0} ($0.00)`,
        );
        return 0;
      }

      io.stderr(
        'Usage: dealport projects [list | leads <id> | create --name "..." | source <id> | run <id> | run-status <id> <batch>]',
      );
      return 1;
    }

    if (cmd === "watch") {
      const ids = (positional[1] ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (!ids.length) {
        io.stderr('Usage: dealport watch <company_id_1,company_id_2> [--project "Project Name"]');
        return 1;
      }
      const projectName =
        typeof flags.project === "string"
          ? flags.project
          : typeof flags["project-name"] === "string"
            ? flags["project-name"]
            : undefined;
      const res = await client.watchCompanies(ids, {
        projectId: typeof flags["project-id"] === "string" ? flags["project-id"] : undefined,
        projectName,
      });
      if (asJson) {
        io.stdout(JSON.stringify(res, null, 2));
        return 0;
      }
      const d = res.data ?? {};
      io.stdout(
        `Watched ${d.watched_count ?? ids.length} companies in "${d.project_name ?? projectName ?? "Project"}"` +
          ` · Cost: $${Number(d.cost_usd ?? 0).toFixed(2)} · Balance: $${Number(d.remaining_balance_usd ?? 0).toFixed(2)}` +
          (d.board_url ? `\nProject Board: ${d.board_url}` : ""),
      );
      return 0;
    }

    if (cmd === "diff") {
      const res = await client.whatChanged({
        days: typeof flags.days === "string" ? Number(flags.days) : undefined,
        limit: typeof flags.limit === "string" ? Number(flags.limit) : undefined,
        projectId: typeof flags["project-id"] === "string" ? flags["project-id"] : undefined,
      });
      if (asJson) {
        io.stdout(JSON.stringify(res, null, 2));
        return 0;
      }
      const d = res.data ?? {};
      io.stdout(
        `Changes (${d.days ?? 7}d): ${d.changed_count ?? 0} across ${d.changed_companies_count ?? 0} companies ($0.00)` +
          (d.board_url ? `\nProject Board: ${d.board_url}` : ""),
      );
      return 0;
    }

    if (cmd === "webhooks") {
      const sub = positional[1] ?? "list";
      if (sub === "list") {
        const res = await client.webhooks.list({
          projectId: typeof flags["project-id"] === "string" ? flags["project-id"] : undefined,
        });
        if (asJson) {
          io.stdout(JSON.stringify(res, null, 2));
          return 0;
        }
        const d = res.data ?? {};
        const hooks = Array.isArray(d.webhooks) ? d.webhooks : [];
        io.stdout(
          [
            `Webhooks: ${d.active_count ?? hooks.length} active / ${d.total_count ?? hooks.length} total ($0.00)`,
            ...hooks.map(
              (w) => `  - ${w.id ?? w.webhook_id ?? ""} · ${w.target_url ?? ""} [${w.active ? "active" : "paused"}]`,
            ),
          ].join("\n"),
        );
        return 0;
      }
      if (sub === "create" || sub === "add") {
        const targetUrl =
          typeof flags["target-url"] === "string"
            ? flags["target-url"]
            : positional[2] ?? (typeof flags.url === "string" ? flags.url : undefined);
        if (!targetUrl) {
          io.stderr('Usage: dealport webhooks create --url https://... [--name "Listener"]');
          return 1;
        }
        const res = await client.webhooks.create({
          targetUrl,
          name: typeof flags.name === "string" ? flags.name : undefined,
          projectId: typeof flags["project-id"] === "string" ? flags["project-id"] : undefined,
          eventTypes:
            typeof flags.events === "string"
              ? flags.events.split(",").map((s) => s.trim()).filter(Boolean)
              : undefined,
          signalCategories:
            typeof flags.categories === "string"
              ? flags.categories.split(",").map((s) => s.trim()).filter(Boolean)
              : undefined,
        });
        io.stdout(JSON.stringify(res, null, 2));
        return 0;
      }
      if (sub === "test") {
        const webhookId =
          typeof flags.id === "string"
            ? flags.id
            : typeof flags["webhook-id"] === "string"
              ? flags["webhook-id"]
              : positional[2];
        if (!webhookId) {
          io.stderr("Usage: dealport webhooks test --id <webhook_id>");
          return 1;
        }
        const res = await client.webhooks.test(webhookId);
        io.stdout(JSON.stringify(res, null, 2));
        return 0;
      }
      if (sub === "toggle" || sub === "update") {
        const webhookId =
          typeof flags.id === "string"
            ? flags.id
            : typeof flags["webhook-id"] === "string"
              ? flags["webhook-id"]
              : positional[2];
        if (!webhookId) {
          io.stderr('Usage: dealport webhooks toggle --id <webhook_id> [--active true|false] [--name "..."]');
          return 1;
        }
        const activeVal =
          flags.active === "true" || flags.active === true
            ? true
            : flags.active === "false" || flags.active === false
              ? false
              : undefined;
        const res = await client.webhooks.update({
          webhookId,
          ...(activeVal !== undefined ? { active: activeVal } : {}),
          ...(typeof flags.name === "string" ? { name: flags.name } : {}),
          ...(typeof flags["project-id"] === "string" ? { projectId: flags["project-id"] === "null" ? null : flags["project-id"] } : {}),
        });
        io.stdout(JSON.stringify(res, null, 2));
        return 0;
      }
      if (sub === "delete" || sub === "remove") {
        const webhookId =
          typeof flags.id === "string"
            ? flags.id
            : typeof flags["webhook-id"] === "string"
              ? flags["webhook-id"]
              : positional[2];
        if (!webhookId) {
          io.stderr("Usage: dealport webhooks delete --id <webhook_id>");
          return 1;
        }
        const res = await client.webhooks.delete(webhookId);
        io.stdout(JSON.stringify(res, null, 2));
        return 0;
      }
      io.stderr("Usage: dealport webhooks [list | create --url https://... | test --id <id> | delete --id <id>]");
      return 1;
    }

    if (cmd === "blocklist") {
      const sub = positional[1] ?? "list";
      if (sub === "list") {
        const res = await client.blocklist.list({
          reason: typeof flags.reason === "string" ? flags.reason : undefined,
        });
        if (asJson) {
          io.stdout(JSON.stringify(res, null, 2));
          return 0;
        }
        const d = res.data ?? {};
        const items = Array.isArray(d.entries) ? d.entries : Array.isArray(d.items) ? d.items : [];
        io.stdout(
          [
            `Blocklist entries: ${d.count ?? items.length} ($0.00)`,
            ...items
              .slice(0, 25)
              .map((e) => `  - ${e.domain ?? e.company_name ?? e.id ?? ""} [${e.reason ?? "manual"}]`),
          ].join("\n"),
        );
        return 0;
      }
      if (sub === "add") {
        const rawEntries = positional[2] ?? (typeof flags.entries === "string" ? flags.entries : "");
        const entries = rawEntries
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        if (!entries.length) {
          io.stderr("Usage: dealport blocklist add <domain1,domain2> [--reason nda|portfolio|crm|dead_deal|manual]");
          return 1;
        }
        const res = await client.blocklist.add(entries, {
          reason: typeof flags.reason === "string" ? flags.reason : undefined,
        });
        if (asJson) {
          io.stdout(JSON.stringify(res, null, 2));
        } else {
          io.stdout(`Added ${entries.length} exclusion(s) to blocklist ($0.00)`);
        }
        return 0;
      }
      if (sub === "remove" || sub === "delete") {
        const domain = typeof flags.domain === "string" ? flags.domain : positional[2];
        const blockId = typeof flags["block-id"] === "string" ? flags["block-id"] : undefined;
        const companyName = typeof flags["company-name"] === "string" ? flags["company-name"] : undefined;
        if (!domain && !blockId && !companyName) {
          io.stderr("Usage: dealport blocklist remove --domain <domain> | --block-id <id>");
          return 1;
        }
        const res = await client.blocklist.remove({ domain, blockId, companyName });
        if (asJson) {
          io.stdout(JSON.stringify(res, null, 2));
        } else {
          io.stdout("Removed entry from blocklist ($0.00)");
        }
        return 0;
      }
      io.stderr("Usage: dealport blocklist [list | add <d1,d2> | remove --domain <d>]");
      return 1;
    }

    if (cmd === "flags" || cmd === "flag") {
      const sub = cmd === "flag" ? "create" : (positional[1] ?? "list");
      if (sub === "list") {
        const companyFilter =
          typeof flags["company-id"] === "string"
            ? flags["company-id"]
            : typeof flags.company === "string"
              ? flags.company
              : undefined;
        const typeFilter =
          typeof flags["flag-type"] === "string"
            ? flags["flag-type"]
            : typeof flags.type === "string"
              ? flags.type
              : undefined;
        const res = await client.flags.list({
          companyId: companyFilter,
          flagType: typeFilter,
          status: typeof flags.status === "string" ? flags.status : undefined,
          limit: typeof flags.limit === "string" ? Number(flags.limit) : undefined,
        });
        if (asJson) {
          io.stdout(JSON.stringify(res, null, 2));
          return 0;
        }
        const d = res.data ?? res;
        const list = Array.isArray(d.flags) ? d.flags : [];
        io.stdout(
          [
            `Fact flags: ${d.count ?? list.length} ($0.00)`,
            ...list
              .slice(0, 20)
              .map(
                (item) =>
                  `  - ${item.company_id ?? ""} · ${item.flag_type ?? ""} [${item.status ?? "open"}] - ${item.summary ?? ""}`,
              ),
          ].join("\n"),
        );
        return 0;
      }
      if (sub === "create" || sub === "add") {
        const companyId =
          typeof flags.company === "string"
            ? flags.company
            : typeof flags["company-id"] === "string"
              ? flags["company-id"]
              : positional[cmd === "flag" ? 1 : 2];
        const flagType =
          typeof flags.type === "string"
            ? flags.type
            : typeof flags["flag-type"] === "string"
              ? flags["flag-type"]
              : undefined;
        const summary = typeof flags.summary === "string" ? flags.summary : undefined;
        if (!companyId || !flagType || !summary) {
          io.stderr(
            'Usage: dealport flags create --company <company_id> --type <acquired_or_merged|owner_changed_or_retired|wrong_contact|closed_or_inactive|capability_or_size_mismatch|other> --summary "..."',
          );
          return 1;
        }
        const res = await client.flags.create({
          companyId,
          flagType,
          summary,
          fieldName:
            typeof flags["field-name"] === "string"
              ? flags["field-name"]
              : typeof flags.field === "string"
                ? flags.field
                : undefined,
          suggestedFix:
            typeof flags["suggested-fix"] === "string"
              ? flags["suggested-fix"]
              : typeof flags.fix === "string"
                ? flags.fix
                : undefined,
          sourceUrl:
            typeof flags["source-url"] === "string"
              ? flags["source-url"]
              : typeof flags.source === "string"
                ? flags.source
                : undefined,
          agentLabel:
            typeof flags["agent-label"] === "string"
              ? flags["agent-label"]
              : typeof flags.agent === "string"
                ? flags.agent
                : undefined,
          via: "cli",
        });
        if (asJson) {
          io.stdout(JSON.stringify(res, null, 2));
          return 0;
        }
        const d = res.data ?? res;
        const flagObj = d.flag ?? {};
        io.stdout(
          `Flagged ${flagObj.company_id ?? companyId} (${flagObj.flag_type ?? flagType}) · Status: ${flagObj.status ?? "open"} ($0.00)` +
            (d.record_url ? `\nRecord: ${d.record_url}` : ""),
        );
        return 0;
      }
      if (sub === "resolve") {
        const flagId =
          typeof flags.id === "string"
            ? flags.id
            : typeof flags["flag-id"] === "string"
              ? flags["flag-id"]
              : positional[2];
        const status = typeof flags.status === "string" ? flags.status : undefined;
        if (!flagId || !status) {
          io.stderr('Usage: dealport flags resolve --id <flag_id> --status <promoted|dismissed> [--note "..."]');
          return 1;
        }
        const res = await client.flags.resolve({
          flagId,
          status,
          resolutionNote: typeof flags.note === "string" ? flags.note : undefined,
        });
        io.stdout(JSON.stringify(res, null, 2));
        return 0;
      }
      io.stderr("Usage: dealport flags [list | create | resolve]");
      return 1;
    }

    if (cmd === "avery") {
      const sub = positional[1] ?? "status";
      if (sub === "status") {
        const res = await client.avery.status();
        if (asJson) {
          io.stdout(JSON.stringify(res, null, 2));
          return 0;
        }
        const d = res.data ?? res;
        io.stdout(
          `Avery (Dealport's AI outreach specialist) · Cost: $0.00` +
            (d.board_url ? `\nAvery Board: ${d.board_url}` : "") +
            `\n${JSON.stringify(d, null, 2)}`,
        );
        return 0;
      }
      if (sub === "reach-out") {
        if (!flags.yes) {
          io.stderr(
            "Safety gate: `dealport avery reach-out` sends live outreach to a business owner ($0.02/email). Confirm with the human user first, then re-run with `--yes`.",
          );
          return 1;
        }
        const res = await client.avery.reachOut({
          suggestionId: typeof flags.suggestion === "string" ? flags.suggestion : undefined,
          companyId:
            typeof flags.company === "string"
              ? flags.company
              : typeof flags["company-id"] === "string"
                ? flags["company-id"]
                : undefined,
          companyName: typeof flags["company-name"] === "string" ? flags["company-name"] : undefined,
          domain: typeof flags.domain === "string" ? flags.domain : undefined,
          intent: typeof flags.intent === "string" ? flags.intent : undefined,
          mode: typeof flags.mode === "string" ? flags.mode : undefined,
          message: typeof flags.message === "string" ? flags.message : undefined,
        });
        if (asJson) {
          io.stdout(JSON.stringify(res, null, 2));
        } else {
          io.stdout(`Queued Avery outreach:\n${JSON.stringify(res.data ?? res, null, 2)}`);
        }
        return 0;
      }
      if (sub === "accept-intro") {
        if (!flags.yes) {
          io.stderr(
            "Safety gate: `dealport avery accept-intro` accepts a double-opt-in Warm Yes owner introduction ($25.00). Confirm with the human user first, then re-run with `--yes`.",
          );
          return 1;
        }
        const convId = typeof flags.conversation === "string" ? flags.conversation : positional[2];
        if (!convId) {
          io.stderr("Usage: dealport avery accept-intro --conversation <conversation_id> --yes");
          return 1;
        }
        const res = await client.avery.acceptIntro(convId);
        if (asJson) {
          io.stdout(JSON.stringify(res, null, 2));
        } else {
          io.stdout(`Accepted Warm Yes introduction:\n${JSON.stringify(res.data ?? res, null, 2)}`);
        }
        return 0;
      }
      io.stderr("Usage: dealport avery [status | reach-out --yes | accept-intro --conversation <id> --yes]");
      return 1;
    }

    io.stderr(`Unknown command: "${rawCmd}". Run \`dealport --help\` for usage.`);
    return 1;
  } catch (err) {
    if (err instanceof DealportError) {
      if (asJson && err.payload) {
        io.stdout(JSON.stringify(err.payload, null, 2));
      } else {
        io.stderr(`[${err.code}] ${err.message}`);
      }
      return err.isInsufficientBalance ? 2 : 1;
    }
    io.stderr(err instanceof Error ? err.message : "Unexpected CLI error");
    return 1;
  }
}
