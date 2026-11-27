import { Dealport } from "./index.mjs";

const COMPANY_FILTER_PROPERTIES = {
  q: { type: "string", description: "Company name prefix filter" },
  state: { type: "string", description: "Two-letter US state code, e.g. OH" },
  counties: {
    type: "array",
    items: { type: "string" },
    description: "Counties within state, e.g. ['Lucas', 'Montgomery']",
  },
  cities: {
    type: "array",
    items: { type: "string" },
    description: "Cities within state, e.g. ['Toledo', 'Dayton']",
  },
  naics: {
    type: "array",
    items: { type: "string" },
    description: "2-to-6 digit NAICS codes, e.g. ['238220', '332710']",
  },
  domain: { type: "string", description: "Company website domain, e.g. acme.com" },
  min_revenue: { type: "number", description: "Minimum annual revenue in USD" },
  max_revenue: { type: "number", description: "Maximum annual revenue in USD" },
  min_employees: { type: "integer", description: "Minimum employee headcount" },
  max_employees: { type: "integer", description: "Maximum employee headcount" },
  independent: {
    type: "boolean",
    description: "Only privately held independent companies",
  },
  licensed: {
    type: "boolean",
    description: "Only companies holding an active state license",
  },
  owner_contact: {
    type: "boolean",
    description: "Only companies with an owner phone or email on file",
  },
};

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function deepFreeze(obj) {
  if (!obj || typeof obj !== "object" || Object.isFrozen(obj)) return obj;
  Object.freeze(obj);
  for (const key of Object.keys(obj)) {
    deepFreeze(obj[key]);
  }
  return obj;
}

export const TOOL_SPECS = deepFreeze([
  {
    name: "balance",
    paid: false,
    averyMutation: false,
    description: "Read available plain-USD balance, spend caps, granted key scopes, and per-action USD rates ($0.00).",
    parameters: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "preview_companies",
    paid: false,
    averyMutation: false,
    description:
      "Size a US company buy-box for $0.00 before spending anything: returns matching_count and up to 5 sample companies.",
    parameters: {
      type: "object",
      properties: cloneJson(COMPANY_FILTER_PROPERTIES),
      additionalProperties: false,
    },
  },
  {
    name: "search_companies",
    paid: true,
    averyMutation: false,
    description:
      "Search Dealport's 28M+ US company Records across state, NAICS codes, revenue, headcount, independence, or domain ($0.01/company; $0.00 repeat within 30 days).",
    parameters: {
      type: "object",
      properties: {
        ...cloneJson(COMPANY_FILTER_PROPERTIES),
        limit: { type: "integer", description: "Maximum companies to return (1 to 50)" },
        offset: { type: "integer", description: "Pagination offset" },
        cursor: { type: "string", description: "Pagination cursor from next_cursor" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "search_buildings",
    paid: true,
    averyMutation: false,
    description:
      "Search NYC commercial and multifamily buildings by borough, unit count, loan maturity year, lender type, and property signals ($0.01/property; $0.00 repeat within 30 days).",
    parameters: {
      type: "object",
      required: ["borough"],
      properties: {
        borough: {
          type: "string",
          enum: ["MN", "BK", "QN", "BX", "SI"],
          description: "NYC borough code (MN, BK, QN, BX, or SI)",
        },
        min_units: { type: "integer", description: "Minimum residential units" },
        q: { type: "string", description: "Address or owner name query" },
        loan_due_by: { type: "integer", description: "Mortgage maturity year upper bound" },
        loan_holder: {
          type: "string",
          enum: ["agency", "cmbs", "bank"],
          description: "Mortgage lender category",
        },
        signal: { type: "string", description: "Property regulatory or distress signal" },
        limit: { type: "integer", description: "Maximum properties to return (1 to 50)" },
        cursor: { type: "string", description: "Pagination cursor" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_record",
    paid: true,
    averyMutation: false,
    description:
      "Open one cited company Record (UUID) or NYC building Record (10-digit BBL) with primary public-filing citations ($0.01; $0.00 repeat within 30 days).",
    parameters: {
      type: "object",
      required: ["record_id"],
      properties: {
        record_id: { type: "string", description: "Dealport company UUID or 10-digit NYC BBL" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_record_evidence",
    paid: false,
    averyMutation: false,
    description:
      "Export primary public-filing evidence for a company Record already opened within the last 30 days ($0.00).",
    parameters: {
      type: "object",
      required: ["record_id"],
      properties: {
        record_id: { type: "string", description: "Dealport company UUID" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "fetch_company_pages",
    paid: true,
    averyMutation: false,
    description:
      "Read clean Markdown from company websites by Dealport company UUID or domain ($0.00 cached within 30 days / $0.01 live).",
    parameters: {
      type: "object",
      properties: {
        company_ids: {
          type: "array",
          items: { type: "string" },
          description: "Dealport company UUIDs",
        },
        domains: {
          type: "array",
          items: { type: "string" },
          description: "Company website domains",
        },
        paths: {
          type: "array",
          items: { type: "string" },
          description: "Specific URL paths such as ['/', '/about']",
        },
        force_refresh: { type: "boolean", description: "Force live fetch instead of 30-day cache" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "match_company_list",
    paid: false,
    averyMutation: false,
    description: "Match a CSV string of company names and domains against Dealport's 28M+ US company Records for $0.00.",
    parameters: {
      type: "object",
      required: ["csv"],
      properties: {
        csv: { type: "string", description: "CSV text with header row (name, domain, city, state)" },
        project_name: { type: "string", description: "Optional Project name" },
        project_id: { type: "string", description: "Optional Project UUID" },
        watch: { type: "boolean", description: "Monitor matched companies weekly ($0.05/mo each)" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "lookup_property",
    paid: true,
    averyMutation: false,
    description:
      "50-state US property and parcel lookup across 160M+ US parcels: returns deed owner of record, tax mailing address, APN, building attributes, zoning, valuation, sale history, and cited county records ($0.03 per parcel; $0.00 on miss or 30-day repeat).",
    parameters: {
      type: "object",
      properties: {
        address: { type: "string", description: "US street address across any of the 50 states" },
        city: { type: "string", description: "Optional city when not included in address" },
        state: { type: "string", description: "Optional two-letter US state code" },
        zip: { type: "string", description: "Optional 5-digit ZIP code" },
        apn: { type: "string", description: "Optional county Assessor Parcel Number (APN)" },
        bbl: { type: "string", description: "Optional 10-digit NYC BBL" },
        include_permits: { type: "boolean", description: "Include recent building permit history when available" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "resolve_llc_owner",
    paid: true,
    averyMutation: false,
    description:
      "Unmask any US LLC, holding entity, or US property address to the human Managing Member or Principal (piercing Registered Agents, CPA/law firms, and parent holding entities) with verified direct phones, emails, and cited public sources ($0.09 strictly on verified contact hit; $0.00 on miss, identity-only hit, or 30-day repeat).",
    parameters: {
      type: "object",
      properties: {
        llc_name: { type: "string", description: "US LLC, corporation, or holding entity name to unmask" },
        state: { type: "string", description: "Two-letter US state code, e.g. CA, TX, DE" },
        city: { type: "string", description: "Optional city of the entity or property" },
        mailing_address: { type: "string", description: "Optional tax or filing mailing address" },
        care_of: { type: "string", description: "Optional care-of name from a deed or tax roll" },
        property_address: { type: "string", description: "Optional US street address to look up and unmask in one call" },
        company_id: { type: "string", description: "Optional Dealport company UUID" },
        person: { type: "string", description: "Optional specific principal name to verify" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "find_connection",
    paid: true,
    averyMutation: false,
    description:
      "Check direct follows, mutual social connections, and shared past employers or schools between your team and a target owner or lead, returning connection strength and a natural one-line intro opener ($0.02 when a warm path is found; $0.00 when none is found or on 30-day repeat).",
    parameters: {
      type: "object",
      required: ["person_name"],
      properties: {
        person_name: { type: "string", description: "Full name of the target founder, owner, or executive" },
        company_name: { type: "string", description: "Target person's company or entity name" },
        company_domain: { type: "string", description: "Target company's website domain" },
        x_handle: { type: "string", description: "Target person's X handle if known" },
        linkedin_url: { type: "string", description: "Target person's LinkedIn profile URL if known" },
        city: { type: "string", description: "Target person's city" },
        state: { type: "string", description: "Target person's two-letter US state code" },
        my_x_handle: { type: "string", description: "Your X handle" },
        my_linkedin_url: { type: "string", description: "Your LinkedIn profile URL" },
        my_instagram_handle: { type: "string", description: "Your Instagram handle" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "scan_followers",
    paid: true,
    averyMutation: false,
    description:
      "Scan 10 to 500 followers on X, Instagram, or TikTok against your buy-box to surface qualified founders, owners, operators, and investors linked to Dealport company Records ($0.15 per 100 sampled followers; $0.00 when zero followers are sampled).",
    parameters: {
      type: "object",
      required: ["platform", "handle"],
      properties: {
        platform: { type: "string", enum: ["x", "instagram", "tiktok"], description: "Social platform to scan" },
        handle: { type: "string", description: "Public account handle to scan, e.g. @handle" },
        limit: { type: "integer", description: "Followers to sample (10 to 500, default 100)" },
        icp_prompt: { type: "string", description: "Optional buy-box filter to score and rank leads" },
        project_id: { type: "string", description: "Optional Dealport Project UUID" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "find_owner",
    paid: true,
    averyMutation: false,
    description:
      "Resolve the human principal behind a company and return verified direct phones, emails, and professional profile ($0.09 on verified hit; $0.00 on miss).",
    parameters: {
      type: "object",
      required: ["company_id"],
      properties: {
        company_id: { type: "string", description: "Dealport company UUID" },
        person: { type: "string", description: "Optional principal full name" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "find_contact",
    paid: true,
    averyMutation: false,
    description:
      "Resolve a company stakeholder's verified direct phone, email, and professional profile ($0.09 on verified hit; $0.00 on miss).",
    parameters: {
      type: "object",
      required: ["company_id"],
      properties: {
        company_id: { type: "string", description: "Dealport company UUID" },
        person: { type: "string", description: "Optional stakeholder full name" },
        role: { type: "string", description: "Optional stakeholder title or role" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "research_building_owners",
    paid: true,
    averyMutation: false,
    description:
      "Quote ($0.00 when confirm_max_usd is omitted) or resolve ($0.05/owner) human owners and contacts behind 1 to 50 NYC building BBLs.",
    parameters: {
      type: "object",
      required: ["bbls"],
      properties: {
        bbls: {
          type: "array",
          items: { type: "string" },
          description: "10-digit NYC BBL identifiers",
        },
        project_name: { type: "string", description: "Optional Project name" },
        project_id: { type: "string", description: "Optional Project UUID" },
        confirm_max_usd: {
          type: "number",
          description: "Maximum USD spend confirmation after reviewing free quote",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "research_company",
    paid: true,
    averyMutation: false,
    description:
      "Run deep cited company research covering operations, ownership structure, revenue, and principal contacts ($0.50; $0.00 repeat within 30 days).",
    parameters: {
      type: "object",
      required: ["company_id"],
      properties: {
        company_id: { type: "string", description: "Dealport company UUID" },
        poll: { type: "boolean", description: "Wait until research finishes" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "list_playbooks",
    paid: false,
    averyMutation: false,
    description: "List Dealport first-party library Playbooks and workspace-authored Playbooks ($0.00).",
    parameters: {
      type: "object",
      properties: {
        playbook_id: { type: "string", description: "Optional Playbook template key or solution_version_id" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_playbook",
    paid: false,
    averyMutation: false,
    description: "Inspect a specific library template_key or workspace Playbook solution_version_id ($0.00).",
    parameters: {
      type: "object",
      required: ["playbook_id"],
      properties: {
        playbook_id: { type: "string", description: "Playbook template key or solution_version_id" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "save_playbook",
    paid: false,
    averyMutation: false,
    description:
      "Create or update a workspace Playbook with qualification rules, ranking factors, fields, and checks ($0.00).",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "Playbook name" },
        purpose: { type: "string", description: "Mandate summary" },
        template_key: { type: "string", description: "Optional library template key" },
        solution_version_id: { type: "string", description: "Existing workspace Playbook version UUID" },
        rules: { type: "array", items: { type: "object" }, description: "Qualification rules" },
        ranking_factors: { type: "array", items: { type: "object" }, description: "Ranking factors" },
        fields: { type: "array", items: { type: "object" }, description: "Research schema fields" },
        field_checks: { type: "array", items: { type: "object" }, description: "Deterministic field checks" },
        change_note: { type: "string", description: "Version change note" },
        apply_to_project_id: { type: "string", description: "Optional Project UUID to upgrade" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "list_projects",
    paid: false,
    averyMutation: false,
    description: "List workspace Projects with Playbook, evaluated record counts, and qualified lead counts ($0.00).",
    parameters: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "project_leads",
    paid: false,
    averyMutation: false,
    description: "Read ranked leads, scores, and rule verdicts in a Project ($0.00).",
    parameters: {
      type: "object",
      required: ["project_id"],
      properties: {
        project_id: { type: "string", description: "Project UUID" },
        show: {
          type: "string",
          enum: ["qualified", "review", "all"],
          description: "Lead filter view",
        },
        limit: { type: "integer", description: "Maximum leads to return (1 to 100)" },
        offset: { type: "integer", description: "Pagination offset" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "create_project",
    paid: false,
    averyMutation: false,
    description:
      "Create a Dealport Project from a Playbook template_key, solution_version_id, or custom rules, with optional saved company_search ($0.00).",
    parameters: {
      type: "object",
      required: ["name"],
      properties: {
        name: { type: "string", description: "Project name" },
        goal: { type: "string", description: "Optional origination goal" },
        template_key: { type: "string", description: "Optional library Playbook template key" },
        solution_version_id: { type: "string", description: "Optional workspace Playbook version UUID" },
        company_search: { type: "object", description: "Saved company search filters" },
        enabled: { type: "boolean", description: "Enable scheduled runs" },
        weekly_quota: { type: "integer", description: "Records per scheduled run (1 to 500)" },
        cadence: { type: "string", enum: ["weekly", "monthly"], description: "Schedule cadence" },
        monthly_budget_usd: { type: "number", description: "Monthly Project USD budget cap" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "project_source",
    paid: false,
    averyMutation: false,
    description: "Read or update a Project's saved search, schedule, and monthly_budget_usd ($0.00).",
    parameters: {
      type: "object",
      required: ["project_id"],
      properties: {
        project_id: { type: "string", description: "Project UUID" },
        solution_version_id: { type: "string", description: "Workspace Playbook version UUID" },
        company_search: { type: "object", description: "Updated saved company search filters" },
        enabled: { type: "boolean", description: "Enable or pause scheduled runs" },
        weekly_quota: { type: "integer", description: "Records per scheduled run (1 to 500)" },
        cadence: { type: "string", enum: ["weekly", "monthly"], description: "Schedule cadence" },
        monthly_budget_usd: { type: "number", description: "Monthly Project USD budget cap" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "run_project",
    paid: true,
    averyMutation: false,
    description:
      "Quote ($0.00 when confirm_max_usd is omitted) or start ($0.05/record) a background Playbook batch on a Project's saved search.",
    parameters: {
      type: "object",
      required: ["project_id"],
      properties: {
        project_id: { type: "string", description: "Project UUID" },
        count: { type: "integer", description: "Number of search matches to evaluate (1 to 500)" },
        confirm_max_usd: {
          type: "number",
          description: "Maximum USD spend confirmation after reviewing free quote",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "project_run_status",
    paid: false,
    averyMutation: false,
    description: "Poll progress and qualified counts for a background Project Playbook batch ($0.00).",
    parameters: {
      type: "object",
      required: ["project_id", "batch_id"],
      properties: {
        project_id: { type: "string", description: "Project UUID" },
        batch_id: { type: "string", description: "Batch identifier from run_project" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "annotate_companies",
    paid: false,
    averyMutation: false,
    description: "Save 0-100 rubric score, verdict, and rationale for a company into a Dealport Project ($0.00).",
    parameters: {
      type: "object",
      required: ["company_id"],
      properties: {
        company_id: { type: "string", description: "Dealport company UUID" },
        project_name: { type: "string", description: "Target Project name" },
        project_id: { type: "string", description: "Target Project UUID" },
        score: { type: "number", description: "0 to 100 qualification score" },
        verdict: {
          type: "string",
          enum: ["priority", "qualified", "watch", "pass"],
          description: "Qualification verdict",
        },
        rationale: { type: "string", description: "Concise evidence-backed rationale" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "watch_companies",
    paid: true,
    averyMutation: false,
    description:
      "Monitor target companies weekly in a Dealport Project for leadership, headcount, license, and filing signals ($0.05/company/month).",
    parameters: {
      type: "object",
      required: ["company_ids"],
      properties: {
        company_ids: {
          type: "array",
          items: { type: "string" },
          description: "Dealport company UUIDs to monitor",
        },
        project_name: { type: "string", description: "Target Project name" },
        project_id: { type: "string", description: "Target Project UUID" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "what_changed",
    paid: false,
    averyMutation: false,
    description: "Read weekly leadership, staff, filing, license, and news signals across watched companies ($0.00).",
    parameters: {
      type: "object",
      properties: {
        days: { type: "integer", description: "Lookback window in days (default 7)" },
        limit: { type: "integer", description: "Maximum signals to return" },
        project_id: { type: "string", description: "Optional Project UUID" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "list_watch_webhooks",
    paid: false,
    averyMutation: false,
    description: "List registered weekly Project change webhooks ($0.00).",
    parameters: {
      type: "object",
      properties: {
        project_id: { type: "string", description: "Optional Project UUID" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "create_watch_webhook",
    paid: false,
    averyMutation: false,
    description: "Register an HTTPS webhook endpoint for weekly Project change events ($0.00).",
    parameters: {
      type: "object",
      required: ["target_url"],
      properties: {
        target_url: { type: "string", description: "HTTPS listener URL" },
        name: { type: "string", description: "Optional webhook label" },
        project_id: { type: "string", description: "Optional Project UUID" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "delete_watch_webhook",
    paid: false,
    averyMutation: false,
    description: "Delete a Project change webhook by ID ($0.00).",
    parameters: {
      type: "object",
      required: ["webhook_id"],
      properties: {
        webhook_id: { type: "string", description: "Webhook identifier" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "list_blocklist",
    paid: false,
    averyMutation: false,
    description: "List NDA, portfolio, CRM, and passed-deal exclusions in the workspace blocklist ($0.00).",
    parameters: {
      type: "object",
      properties: {
        reason: {
          type: "string",
          enum: ["nda", "portfolio", "crm", "dead_deal", "manual"],
          description: "Optional exclusion reason filter",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "add_blocklist",
    paid: false,
    averyMutation: false,
    description: "Add company domains or names to the workspace exclusion blocklist ($0.00).",
    parameters: {
      type: "object",
      required: ["entries"],
      properties: {
        entries: {
          type: "array",
          items: { type: "string" },
          description: "Domains or company names to exclude",
        },
        reason: {
          type: "string",
          enum: ["nda", "portfolio", "crm", "dead_deal", "manual"],
          description: "Exclusion reason (nda, portfolio, crm, dead_deal, manual)",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "remove_blocklist",
    paid: false,
    averyMutation: false,
    description: "Remove an entry from the workspace exclusion blocklist ($0.00).",
    parameters: {
      type: "object",
      properties: {
        block_id: { type: "string", description: "Blocklist entry ID" },
        domain: { type: "string", description: "Domain to remove" },
        company_name: { type: "string", description: "Company name to remove" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "avery_status",
    paid: false,
    averyMutation: false,
    description:
      "Read active owner conversations and pending Warm Yes introductions from Avery (Dealport's AI outreach specialist) ($0.00).",
    parameters: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "avery_reach_out",
    paid: true,
    averyMutation: true,
    description:
      "Ask Avery (Dealport's AI outreach specialist, who always discloses she is an AI) to reach out to a company's owner ($0.02 per email Avery sends, up to 150 owners/month self-serve).",
    parameters: {
      type: "object",
      required: ["company_id"],
      properties: {
        company_id: { type: "string", description: "Dealport company UUID" },
        intent: {
          type: "string",
          enum: ["acquisition", "commercial", "supplier"],
          description: "Origination or partnership intent",
        },
        message: { type: "string", description: "Optional context note for Avery" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "avery_accept_intro",
    paid: true,
    averyMutation: true,
    description: "Accept a double-opt-in Warm Yes owner introduction from Avery ($25.00).",
    parameters: {
      type: "object",
      required: ["conversation_id"],
      properties: {
        conversation_id: { type: "string", description: "Avery conversation identifier" },
      },
      additionalProperties: false,
    },
  },
]);

const KNOWN_TOOL_NAMES = new Set(TOOL_SPECS.map((spec) => spec.name));

function selectSpecs(options = {}) {
  const includePaid = options.includePaid ?? options.include_paid ?? true;
  const includeAveryMutations = options.includeAveryMutations ?? options.include_avery_mutations ?? false;

  return TOOL_SPECS.filter((spec) => {
    if (spec.averyMutation && !includeAveryMutations) return false;
    if (spec.paid && !includePaid) return false;
    return true;
  });
}

function isDealportClient(candidate) {
  return Boolean(candidate && typeof candidate === "object" && typeof candidate.request === "function");
}

function resolveClientAndOptions(clientOrOptions, maybeOptions) {
  if (isDealportClient(clientOrOptions)) {
    return { getClient: () => clientOrOptions, options: maybeOptions ?? {} };
  }
  if (clientOrOptions === undefined || clientOrOptions === null) {
    let cached = null;
    return {
      getClient: () => {
        if (!cached) cached = new Dealport();
        return cached;
      },
      options: maybeOptions ?? {},
    };
  }
  let cached = null;
  return {
    getClient: () => {
      if (!cached) cached = new Dealport();
      return cached;
    },
    options: clientOrOptions,
  };
}

export function openaiTools(options = {}) {
  const format = options.format ?? "chat";
  const strict = options.strict === true;
  return selectSpecs(options).map((spec) => {
    const parameters = cloneJson(spec.parameters);
    if (format === "responses") {
      return {
        type: "function",
        name: spec.name,
        description: spec.description,
        parameters,
        ...(strict ? { strict: true } : {}),
      };
    }
    return {
      type: "function",
      function: {
        name: spec.name,
        description: spec.description,
        parameters,
        ...(strict ? { strict: true } : {}),
      },
    };
  });
}

export function anthropicTools(options = {}) {
  return selectSpecs(options).map((spec) => ({
    name: spec.name,
    description: spec.description,
    input_schema: cloneJson(spec.parameters),
  }));
}

export async function dispatchToolCall(client, name, args = {}) {
  if (!isDealportClient(client)) {
    throw new TypeError("dispatchToolCall requires a Dealport client instance as its first argument.");
  }
  if (!KNOWN_TOOL_NAMES.has(name)) {
    throw new Error(`Unknown Dealport tool: ${name}`);
  }

  let parsedArgs = {};
  if (typeof args === "string") {
    parsedArgs = args.trim() ? JSON.parse(args) : {};
  } else if (args && typeof args === "object") {
    parsedArgs = { ...args };
  }
  if (!parsedArgs || typeof parsedArgs !== "object" || Array.isArray(parsedArgs)) {
    throw new TypeError(`Arguments for Dealport tool "${name}" must be a JSON object.`);
  }

  switch (name) {
    case "balance":
      return client.balance();
    case "preview_companies": {
      const filters = { ...parsedArgs };
      if (filters.name_starts_with && !filters.q) filters.q = filters.name_starts_with;
      return client.previewCompanies(filters);
    }
    case "search_companies": {
      const filters = { ...parsedArgs };
      if (filters.name_starts_with && !filters.q) filters.q = filters.name_starts_with;
      return client.searchCompanies(filters);
    }
    case "search_buildings":
      return client.searchBuildings(parsedArgs);
    case "get_record":
      return client.getRecord(parsedArgs.record_id ?? parsedArgs.recordId ?? parsedArgs.id);
    case "get_record_evidence":
      return client.getRecordEvidence(parsedArgs.record_id ?? parsedArgs.recordId ?? parsedArgs.id);
    case "fetch_company_pages":
      return client.fetchPages(parsedArgs);
    case "match_company_list":
      return client.matchCompanies(parsedArgs);
    case "lookup_property":
      return client.lookupProperty(parsedArgs);
    case "resolve_llc_owner":
      return client.resolveLlcOwner(parsedArgs);
    case "find_connection":
      return client.findConnection(parsedArgs);
    case "scan_followers":
      return client.scanFollowers(parsedArgs);
    case "find_owner":
      return client.findOwner(parsedArgs);
    case "find_contact":
      return client.findContact(parsedArgs);
    case "research_building_owners":
      return client.researchBuildingOwners(parsedArgs);
    case "research_company":
      return client.researchCompany(parsedArgs);
    case "list_playbooks":
      return client.listPlaybooks(parsedArgs);
    case "get_playbook":
      return client.getPlaybook(parsedArgs.playbook_id ?? parsedArgs.playbookId ?? parsedArgs.id);
    case "save_playbook":
      return client.savePlaybook(parsedArgs);
    case "list_projects":
      return client.listProjects();
    case "project_leads": {
      const projectId = parsedArgs.project_id ?? parsedArgs.projectId;
      return client.getProjectLeads(projectId, parsedArgs);
    }
    case "create_project":
      return client.createProject(parsedArgs);
    case "project_source": {
      const { project_id, projectId, ...patch } = parsedArgs;
      return client.projectSource(project_id ?? projectId, patch);
    }
    case "run_project": {
      const { project_id, projectId, ...runOpts } = parsedArgs;
      return client.runProject(project_id ?? projectId, runOpts);
    }
    case "project_run_status":
      return client.projectRunStatus(
        parsedArgs.project_id ?? parsedArgs.projectId,
        parsedArgs.batch_id ?? parsedArgs.batchId,
      );
    case "annotate_companies":
      return client.annotateCompanies(parsedArgs);
    case "watch_companies":
      return client.watchCompanies(parsedArgs);
    case "what_changed":
      return client.whatChanged(parsedArgs);
    case "list_watch_webhooks":
      return client.webhooks.list(parsedArgs);
    case "create_watch_webhook":
      return client.webhooks.create(parsedArgs);
    case "delete_watch_webhook":
      return client.webhooks.delete(parsedArgs.webhook_id ?? parsedArgs.webhookId ?? parsedArgs.id);
    case "list_blocklist":
      return client.blocklist.list(parsedArgs);
    case "add_blocklist":
      return client.blocklist.add(parsedArgs);
    case "remove_blocklist":
      return client.blocklist.remove(parsedArgs);
    case "avery_status":
      return client.avery.status();
    case "avery_reach_out":
      return client.avery.reachOut(parsedArgs);
    case "avery_accept_intro":
      return client.avery.acceptIntro(parsedArgs.conversation_id ?? parsedArgs.conversationId);
    default:
      throw new Error(`Unhandled Dealport tool: ${name}`);
  }
}

export function toolDefinitions(clientOrOptions, maybeOptions) {
  const { getClient, options } = resolveClientAndOptions(clientOrOptions, maybeOptions);
  const out = {};
  for (const spec of selectSpecs(options)) {
    const schema = cloneJson(spec.parameters);
    out[spec.name] = {
      name: spec.name,
      description: spec.description,
      paid: spec.paid,
      averyMutation: spec.averyMutation,
      parameters: schema,
      inputSchema: cloneJson(spec.parameters),
      execute: (args = {}) => dispatchToolCall(getClient(), spec.name, args),
    };
  }
  return out;
}

export function vercelAiTools(clientOrOptions, maybeOptions) {
  const { getClient, options } = resolveClientAndOptions(clientOrOptions, maybeOptions);
  const wrapSchema = typeof options.jsonSchema === "function" ? options.jsonSchema : null;
  const wrapTool = typeof options.tool === "function" ? options.tool : null;

  const out = {};
  for (const spec of selectSpecs(options)) {
    const rawSchema = cloneJson(spec.parameters);
    const schema = wrapSchema ? wrapSchema(rawSchema) : rawSchema;
    const definition = {
      description: spec.description,
      parameters: schema,
      inputSchema: schema,
      execute: (args = {}) => dispatchToolCall(getClient(), spec.name, args),
    };
    out[spec.name] = wrapTool ? wrapTool(definition) : definition;
  }
  return out;
}
