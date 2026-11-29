export declare const VERSION = "0.1.10";
export declare const DEFAULT_BASE_URL = "https://app.dealport.com";
export declare const MCP_SERVER_URL = "https://app.dealport.com/api/mcp";
export declare const LLMS_TXT_URL = "https://app.dealport.com/llms.txt";

export type ApiKeyScope = "read" | "watch" | "owners" | "avery" | "blocklist";
export type AnnotationVerdict = "priority" | "qualified" | "watch" | "pass";
export type NycBorough = "MN" | "BK" | "QN" | "BX" | "SI";
export type BuildingLoanHolder = "agency" | "cmbs" | "bank";
export type BuildingSignal = "rent_stabilized" | "dob_penalties" | "housing_court" | "tax_lien" | "ll97";
export type BlocklistReason = "nda" | "portfolio" | "crm" | "dead_deal" | "manual";
export type FactFlagType =
  | "acquired_or_merged"
  | "owner_changed_or_retired"
  | "wrong_contact"
  | "closed_or_inactive"
  | "capability_or_size_mismatch"
  | "other";
export type AveryOutreachIntent = "acquisition" | "commercial" | "supplier";
export type MarketRecordType =
  | "company_record"
  | "filing"
  | "manifest"
  | "contract"
  | "tax_document"
  | "permit"
  | "company_document"
  | "hiring_signal"
  | "news_signal";
export type RecordType = MarketRecordType;
export type PipelineStage =
  | "contacted"
  | "no_answer"
  | "replied"
  | "meeting"
  | "nda"
  | "cim"
  | "ioi"
  | "loi"
  | "closed_won"
  | "dead";
export type TouchChannel = "call" | "email" | "text" | "letter" | "meeting" | "note";

export declare const MARKET_RECORD_TYPES: readonly MarketRecordType[];
export declare const RECORD_TYPES: readonly RecordType[];

export interface DealportErrorInit {
  status: number;
  code?: string;
  message?: string;
  payload?: Record<string, unknown> | null;
}

export declare class DealportError extends Error {
  readonly status: number;
  readonly code: string;
  readonly isInsufficientBalance: boolean;
  readonly payload: Record<string, unknown> | null;
  constructor(init: DealportErrorInit);
}

export interface StoredCredentials {
  apiKey: string;
  baseUrl?: string;
  savedAt?: string;
}

export interface CredentialsOptions {
  apiKey?: string;
  configDir?: string;
  env?: Record<string, string | undefined>;
}

export declare function getCredentialsPath(options?: CredentialsOptions): string;
export declare function readStoredCredentials(options?: CredentialsOptions): StoredCredentials | null;
export declare function writeStoredCredentials(
  credentials: { apiKey: string; baseUrl?: string },
  options?: CredentialsOptions,
): string;
export declare function clearStoredCredentials(options?: CredentialsOptions): boolean;
export declare function resolveApiKey(options?: CredentialsOptions): string;
export declare function normalizeCompanyFilters(filters?: CompanySearchFilters): Record<string, unknown>;
export declare function normalizeMarketRecordFilters(filters?: MarketRecordSearchFilters): Record<string, unknown>;

export interface MarketRecordSearchFilters {
  recordType?: MarketRecordType;
  record_type?: MarketRecordType;
  type?: MarketRecordType;
  subtype?: string;
  sourceId?: string;
  source_id?: string;
  source?: string;
  q?: string;
  state?: string;
  city?: string;
  zip?: string;
  companyId?: string;
  company_id?: string;
  ein?: string;
  naics?: string;
  minAmountUsd?: number | string;
  min_amount_usd?: number | string;
  minAmount?: number | string;
  min_amount?: number | string;
  maxAmountUsd?: number | string;
  max_amount_usd?: number | string;
  maxAmount?: number | string;
  max_amount?: number | string;
  filedAfter?: string;
  filed_after?: string;
  filedSince?: string;
  filed_since?: string;
  filedBefore?: string;
  filed_before?: string;
  filedUntil?: string;
  filed_until?: string;
  hasPrincipal?: boolean;
  has_principal?: boolean;
  limit?: number;
  offset?: number;
  cursor?: string | number;
}

export interface MarketRecord {
  id: string;
  kind: "market_record";
  record_type: MarketRecordType;
  subtype: string;
  source_id: string;
  external_id: string;
  company_id: string | null;
  name: string;
  entity_name: string;
  counterparty_name: string | null;
  principal_name: string | null;
  principal_role: string | null;
  ein: string | null;
  uei: string | null;
  cik: string | null;
  domain: string | null;
  street: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  naics_code: string | null;
  amount_usd: number | null;
  secondary_amount_usd: number | null;
  quantity: number | null;
  quantity_unit: string | null;
  filed_on: string | null;
  effective_on: string | null;
  expires_on: string | null;
  title: string;
  summary: string | null;
  source_url: string;
  document_url: string | null;
  details: Record<string, unknown>;
  updated_at: string;
  record_url?: string;
}

export interface PreviewMarketRecordsResponse {
  total_matching?: number;
  matching_count?: number;
  by_record_type?: Record<string, number>;
  sample: Array<Record<string, unknown>>;
  cost_usd: number;
  remaining_balance_usd: number | null;
  board_url?: string;
}

export interface SearchMarketRecordsResponse {
  data: MarketRecord[];
  next_cursor: string | null;
  cost_usd: number;
  remaining_balance_usd: number;
}

export interface AddToProjectInput {
  companyIds?: string | string[];
  company_ids?: string | string[];
  bbls?: string | string[];
  propertyKeys?: string | string[];
  property_keys?: string | string[];
  people?: Array<Record<string, unknown>>;
  projectId?: string;
  project_id?: string;
  projectName?: string;
  project_name?: string;
  watch?: boolean;
}

export interface SetRecordStageInput {
  runId?: string;
  run_id?: string;
  projectId?: string;
  project_id?: string;
  companyId?: string;
  company_id?: string;
  record?: string;
  stage?: PipelineStage;
  reason?: "not_selling" | "price" | "timing" | "wrong_fit" | "unreachable" | "other";
  note?: string;
  occurredAt?: string;
  occurred_at?: string;
  followUpOn?: string | null;
  follow_up_on?: string | null;
  followUpReason?: string;
  follow_up_reason?: string;
  idempotencyKey?: string;
  idempotency_key?: string;
}

export interface LogTouchInput {
  record: string;
  how: TouchChannel;
  direction?: "out" | "in";
  said?: string;
  person?: string;
  when?: string;
  idempotencyKey?: string;
  idempotency_key?: string;
}

export interface CorrectRecordFactInput {
  withdrawCorrectionId?: string;
  withdraw_correction_id?: string;
  companyId?: string;
  company_id?: string;
  bbl?: string;
  personName?: string;
  person_name?: string;
  personPage?: string;
  person_page?: string;
  fact?: "owner" | "owner_phone" | "owner_email" | "phone";
  wrongValue?: string;
  wrong_value?: string;
  rightValue?: string;
  right_value?: string;
  rightRole?: string;
  right_role?: string;
  how?: string;
  note?: string;
  lookAgain?: boolean;
  look_again?: boolean;
}

export interface DealportClientOptions {
  apiKey?: string;
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
  configDir?: string;
  env?: Record<string, string | undefined>;
}

export interface RequestOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  timeoutMs?: number;
  requireAuth?: boolean;
}

export interface MarketFilter {
  state: string;
  counties?: string[];
}

export interface CompanySearchFilters {
  q?: string;
  query?: string;
  nameStartsWith?: string;
  name_starts_with?: string;
  state?: string;
  domain?: string;
  naics?: string | string[];
  counties?: string | string[];
  cities?: string | string[];
  markets?: string | MarketFilter[];
  minRevenue?: number | string;
  min_revenue?: number | string;
  maxRevenue?: number | string;
  max_revenue?: number | string;
  minEmployees?: number | string;
  min_employees?: number | string;
  maxEmployees?: number | string;
  max_employees?: number | string;
  independent?: boolean;
  excludeFranchises?: boolean;
  exclude_franchises?: boolean;
  noFranchises?: boolean;
  no_franchises?: boolean;
  foundedBefore?: number | string;
  founded_before?: number | string;
  signals?: string | string[];
  signalDays?: number | string;
  signal_days?: number | string;
  sizeUnknown?: boolean;
  size_unknown?: boolean;
  filedRevenue?: boolean;
  filed_revenue_only?: boolean;
  ownerBusinesses?: number;
  owner_businesses?: number;
  medicare?: boolean;
  ownerOperated?: boolean;
  owner_operated?: boolean;
  ownerContact?: boolean;
  owner_contact?: boolean;
  licensed?: boolean;
  adviser?: boolean;
  wealthAdviser?: boolean;
  wealth_adviser?: boolean;
  onlineStore?: boolean;
  online_store?: boolean;
  sells?: string | string[];
  storeWords?: string | string[];
  store_words?: string | string[];
  minReviews?: number;
  min_reviews?: number;
  order?: "reviews" | "products" | "match";
  careTypes?: string | string[];
  care_types?: string | string[];
  limit?: number;
  offset?: number;
  cursor?: string | number;
}

export interface BalanceData {
  billing: string;
  enterprise_tier: string | null;
  balance_usd: number;
  available_usd: number;
  monthly_spend_cap_usd: number | null;
  key_spend_cap_usd: number | null;
  key_scopes: ApiKeyScope[] | null;
  auto_reload_usd: number | null;
  auto_accept_warm_yes: boolean;
  rates_usd: Record<string, number>;
  action_rates_usd: Record<string, number>;
  billing_url: string;
}

export interface PreviewSampleCompany {
  id: string;
  name: string;
  city: string | null;
  state: string | null;
  industry: string | null;
  employee_band: string | null;
  revenue_band: string | null;
  independent: boolean;
}

export interface PreviewCompaniesResponse {
  matching_count: number;
  matching_count_more: boolean;
  tam_gate_minimum: number;
  tam_gate_passed: boolean;
  sample: PreviewSampleCompany[];
  cost_usd: number;
  remaining_balance_usd: number;
  board_url: string;
}

export interface CompanySummary {
  id: string;
  name: string;
  city: string | null;
  state: string | null;
  zip: string | null;
  naics: string[];
  industry: string[];
  industryLabel: string | null;
  phone: string | null;
  website: string | null;
  revenue: { value: number | null; low: number | null; high: number | null; basis: string | null };
  employees: { value: number | null; low: number | null; high: number | null; basis: string | null };
  owner: { name: string; role: string | null } | null;
  sources: number;
  portfolio: { name: string; businesses: number } | null;
  foundedYear?: number | null;
  signal_summary?: Record<string, unknown> | null;
}

export interface SearchCompaniesResponse {
  data: CompanySummary[];
  next_cursor: string | null;
}

export interface BuildingSearchParams {
  borough: NycBorough;
  minUnits?: number;
  min_units?: number;
  q?: string;
  loanDueBy?: number;
  loan_due_by?: number;
  loanHolder?: BuildingLoanHolder;
  loan_holder?: BuildingLoanHolder;
  signal?: BuildingSignal;
  limit?: number;
  cursor?: string | number;
}

export interface BuildingSummary {
  bbl: string;
  borough: string;
  address: string;
  owner_of_record: string | null;
  residential_units: number | null;
  building_class: string | null;
  year_built: number | null;
  zoning: string | null;
  rent_stabilized_units: number | null;
  loan: { holder_type: string | null; estimated_due_year: number | null } | null;
}

export interface SearchBuildingsResponse {
  data: BuildingSummary[];
  next_cursor: string | null;
}

export interface RecordFact {
  kind: string;
  value: unknown;
  low?: number | null;
  high?: number | null;
  as_of: string | null;
  basis: "filed" | "observed" | "estimate" | string;
  source: { name: string; detail?: string | null; url?: string | null };
}

export interface RecordPerson {
  name: string;
  role: string | null;
  owner?: boolean;
  organization?: string | null;
  share?: string | number | null;
  since?: string | null;
  phone: string | null;
  email: string | null;
  sources: string[];
}

export interface DealportRecord {
  id: string;
  kind: "company" | "building" | "person" | string;
  name: string;
  summary: string | null;
  website: string | null;
  phone: string | null;
  address?: { street: string | null; city: string | null; state: string | null; zip: string | null };
  naics?: string[];
  industry?: string[];
  building?: Record<string, unknown>;
  site?: Record<string, unknown> | null;
  facts: RecordFact[];
  details: Array<{ label: string; value: unknown; sources: string[] }>;
  people: RecordPerson[];
  identifiers: Array<{ type: string; values: string[] }>;
  sources: Array<{ name: string; url: string | null; used_for?: string; latest?: string | null }>;
}

export interface GetRecordOptions {
  includeSite?: boolean;
  include_site?: boolean;
}

export interface GetRecordResponse {
  data: DealportRecord;
  cost_usd: number;
  remaining_balance_usd: number;
  record_url: string;
}

export interface EvidenceSnapshot {
  schemaVersion: number;
  company: { id: string; name: string; website: string | null; summary: string | null };
  revision: string;
  fetchedAt: string;
  evidence: Array<{
    id: string;
    statement: string;
    source: { url: string | null; title: string };
    observedAt: string | null;
    basis: string;
  }>;
  limitations: string[];
}

export interface FetchPagesInput {
  companyIds?: string[];
  company_ids?: string[];
  domains?: string[];
  domain?: string;
  targets?: string[];
  paths?: string | string[];
  forceRefresh?: boolean;
  force_refresh?: boolean;
}

export interface CompanyPageEntry {
  path: string;
  url: string;
  status: number;
  title: string | null;
  markdown: string;
  char_count: number;
}

export interface CompanyPagesItem {
  company_id: string;
  domain: string | null;
  company_name: string | null;
  cached: boolean;
  status: "ok" | "cached" | "unreachable" | "no_website";
  fetched_at: string | null;
  total_chars: number;
  pages: CompanyPageEntry[];
  record_url: string;
}

export interface FetchPagesResponse {
  data: {
    items: CompanyPagesItem[];
    count: number;
    live_fetched_count: number;
    cached_count: number;
    unreachable_count: number;
    cost_usd: number;
    remaining_balance_usd: number;
  };
  cost_usd: number;
  remaining_balance_usd: number;
}

export interface MatchInputItem {
  name?: string | null;
  domain?: string | null;
  city?: string | null;
  state?: string | null;
  external_id?: string | null;
}

export interface MatchCompaniesInput {
  csv?: string;
  items?: MatchInputItem[];
  watch?: boolean;
  projectId?: string;
  project_id?: string;
  projectName?: string;
  project_name?: string;
  project?: string;
}

export interface MatchedCompanyRow {
  index: number;
  external_id: string | null;
  input: { name: string | null; domain: string | null; city: string | null; state: string | null };
  matched: boolean;
  match_method: "domain_exact" | "name_fuzzy" | null;
  company_id: string | null;
  company_name: string | null;
  domain: string | null;
  city: string | null;
  state: string | null;
  naics: string[];
  industry: string | null;
  cached_owner: { name: string; role: string | null; resolved_at: string | null } | null;
  record_url: string | null;
}

export interface MatchCompaniesResponse {
  data: {
    results: MatchedCompanyRow[];
    total_input: number;
    matched_count: number;
    unmatched_count: number;
    domain_matched_count: number;
    fuzzy_matched_count: number;
    cached_owners_count: number;
    matched_company_ids: string[];
    cost_usd: number;
    remaining_balance_usd: number;
    board_url: string;
  };
  cost_usd: number;
  remaining_balance_usd: number;
}

export interface OwnerContactResponse {
  company: { id: string; name: string };
  person: { name: string; role: string | null } | null;
  phone: string | null;
  email: string | null;
  sources: Array<{ url: string; title: string }>;
  cost_usd: number;
  remaining_balance_usd: number;
  record_url: string;
  note?: string;
}

export interface ResearchOptions {
  poll?: boolean;
  pollIntervalMs?: number;
  timeoutMs?: number;
}

export interface ResearchResult {
  research_id: string;
  company: { id: string | null; name: string };
  status: "running" | "done" | "failed";
  fields: Record<string, { label: string; status: string; value: unknown; sources: number[] }>;
  sources: Array<{ n: number; url: string; title: string }>;
  note?: string;
}

export interface CompanyAnnotationItem {
  companyId?: string;
  company_id?: string;
  score?: number;
  verdict?: AnnotationVerdict;
  rationale?: string;
  customFields?: Record<string, string | number | boolean | null>;
  custom_fields?: Record<string, string | number | boolean | null>;
}

export interface AnnotateCompaniesInput {
  items?: CompanyAnnotationItem[];
  companyId?: string;
  company_id?: string;
  score?: number;
  verdict?: AnnotationVerdict;
  rationale?: string;
  customFields?: Record<string, string | number | boolean | null>;
  custom_fields?: Record<string, string | number | boolean | null>;
  agentLabel?: string;
  agent_label?: string;
  projectId?: string;
  project_id?: string;
  projectName?: string;
  project_name?: string;
  watch?: boolean;
}

export interface SaveListInput {
  companyIds?: string[];
  company_ids?: string[];
  projectId?: string;
  project_id?: string;
  projectName?: string;
  project_name?: string;
  watch?: boolean;
  createEmpty?: boolean;
  workspaceId?: string;
}

export interface ProjectSummary {
  project_id: string;
  name: string;
  goal?: string | null;
  solution?: string | null;
  status: string;
  records: number;
  qualified: number;
  disqualified: number;
  awaiting_review: number;
  last_run: string | null;
  link: string;
}

export interface WebhooksResource {
  list(params?: { projectId?: string; project_id?: string }): Promise<{ data: Record<string, unknown> }>;
  create(input: {
    targetUrl?: string;
    target_url?: string;
    url?: string;
    name?: string;
    projectId?: string;
    project_id?: string;
    eventTypes?: string[];
    event_types?: string[];
    signalCategories?: string[];
    signal_categories?: string[];
  }): Promise<{ data: Record<string, unknown> }>;
  test(webhookIdOrInput: string | { webhookId?: string; webhook_id?: string; id?: string }): Promise<{
    data: Record<string, unknown>;
  }>;
  update(input: {
    webhookId?: string;
    webhook_id?: string;
    id?: string;
    active?: boolean;
    name?: string;
    projectId?: string | null;
    project_id?: string | null;
    eventTypes?: string[];
    signalCategories?: string[];
  }): Promise<{ data: Record<string, unknown> }>;
  delete(webhookIdOrInput: string | { webhookId?: string; webhook_id?: string; id?: string }): Promise<{
    data: Record<string, unknown>;
  }>;
}

export interface BlocklistResource {
  list(params?: { reason?: BlocklistReason }): Promise<{ data: Record<string, unknown> }>;
  add(
    entriesOrInput: string | string[] | { entries: string[]; reason?: BlocklistReason; default_reason?: BlocklistReason },
    options?: { reason?: BlocklistReason; defaultReason?: BlocklistReason },
  ): Promise<{ data: Record<string, unknown> }>;
  remove(input: {
    blockId?: string;
    block_id?: string;
    domain?: string;
    companyName?: string;
    company_name?: string;
  }): Promise<{ data: Record<string, unknown> }>;
}

export interface FlagsResource {
  list(params?: {
    companyId?: string;
    company_id?: string;
    flagType?: FactFlagType;
    flag_type?: FactFlagType;
    status?: string;
    limit?: number;
  }): Promise<{ data: Record<string, unknown> }>;
  create(input: {
    companyId?: string;
    company_id?: string;
    flagType?: FactFlagType;
    flag_type?: FactFlagType;
    summary: string;
    fieldName?: string;
    field_name?: string;
    suggestedFix?: string;
    suggested_fix?: string;
    sourceUrl?: string;
    source_url?: string;
    agentLabel?: string;
    agent_label?: string;
  }): Promise<{ data: Record<string, unknown> }>;
  resolve(input: {
    flagId?: string;
    flag_id?: string;
    status: "promoted" | "dismissed";
    resolutionNote?: string;
    resolution_note?: string;
    resolvedBy?: string;
  }): Promise<{ data: Record<string, unknown> }>;
}

export interface PlaybookSaveInput {
  name?: string;
  purpose?: string | null;
  templateKey?: string | null;
  template_key?: string | null;
  template?: string | null;
  solutionVersionId?: string | null;
  solution_version_id?: string | null;
  version?: string | null;
  rules?: Array<Record<string, unknown>>;
  rankingFactors?: Array<Record<string, unknown>>;
  ranking_factors?: Array<Record<string, unknown>>;
  fields?: Array<Record<string, unknown>>;
  fieldChecks?: Array<Record<string, unknown>>;
  field_checks?: Array<Record<string, unknown>>;
  changeNote?: string | null;
  change_note?: string | null;
  note?: string | null;
  applyToProjectId?: string | null;
  apply_to_project_id?: string | null;
  applyProjectId?: string | null;
}

export interface CreateProjectInput {
  name: string;
  goal?: string | null;
  templateKey?: string | null;
  template_key?: string | null;
  template?: string | null;
  solutionVersionId?: string | null;
  solution_version_id?: string | null;
  version?: string | null;
  rules?: Array<Record<string, unknown>>;
  rankingFactors?: Array<Record<string, unknown>>;
  ranking_factors?: Array<Record<string, unknown>>;
  fields?: Array<Record<string, unknown>>;
  fieldChecks?: Array<Record<string, unknown>>;
  field_checks?: Array<Record<string, unknown>>;
  companySearch?: CompanySearchFilters;
  company_search?: CompanySearchFilters;
  propertySearch?: Record<string, unknown> | null;
  property_search?: Record<string, unknown> | null;
  enabled?: boolean;
  weeklyQuota?: number;
  weekly_quota?: number;
  cadence?: "weekly" | "monthly";
  mondayOfMonth?: number;
  monday_of_month?: number;
  recheck?: boolean;
  monthlyBudgetUsd?: number | null;
  monthly_budget_usd?: number | null;
  idempotencyKey?: string;
  idempotency_key?: string;
}

export interface ProjectSourcePatch {
  solutionVersionId?: string | null;
  solution_version_id?: string | null;
  version?: string | null;
  companySearch?: CompanySearchFilters;
  company_search?: CompanySearchFilters;
  propertySearch?: Record<string, unknown> | null;
  property_search?: Record<string, unknown> | null;
  enabled?: boolean;
  weeklyQuota?: number;
  weekly_quota?: number;
  cadence?: "weekly" | "monthly";
  mondayOfMonth?: number;
  monday_of_month?: number;
  recheck?: boolean;
  monthlyBudgetUsd?: number | null;
  monthly_budget_usd?: number | null;
}

export interface RunProjectInput {
  count?: number;
  confirmMaxUsd?: number;
  confirm_max_usd?: number;
  idempotencyKey?: string;
  idempotency_key?: string;
}

export interface PlaybooksResource {
  list(params?: { playbookId?: string; playbook_id?: string }): Promise<{ data: Record<string, unknown> }>;
  get(
    playbookIdOrInput: string | { playbookId?: string; playbook_id?: string; id?: string },
  ): Promise<{ data: Record<string, unknown> }>;
  save(input: PlaybookSaveInput): Promise<{ data: Record<string, unknown> }>;
}

export interface ProjectsResource {
  list(): Promise<{ data: ProjectSummary[] }>;
  leads(
    projectId: string,
    params?: { show?: "qualified" | "review" | "all"; limit?: number; offset?: number },
  ): Promise<{ data: Record<string, unknown> }>;
  create(input: string | CreateProjectInput): Promise<{ data: Record<string, unknown> }>;
  addRecords(projectId: string, input?: AddToProjectInput): Promise<Record<string, unknown>>;
  source(projectId: string, patch?: ProjectSourcePatch): Promise<{ data: Record<string, unknown> }>;
  getSource(projectId: string): Promise<{ data: Record<string, unknown> }>;
  updateSource(projectId: string, patch: ProjectSourcePatch): Promise<{ data: Record<string, unknown> }>;
  run(projectId: string, input?: RunProjectInput): Promise<{ data: Record<string, unknown> }>;
  runStatus(projectId: string, batchId: string): Promise<{ data: Record<string, unknown> }>;
}

export interface AveryResource {
  status(): Promise<{ data: Record<string, unknown> }>;
  reachOut(input: {
    suggestionId?: string;
    suggestion_id?: string;
    companyId?: string;
    company_id?: string;
    companyName?: string;
    company_name?: string;
    domain?: string;
    mode?: "avery" | "as_me";
    intent?: AveryOutreachIntent;
    allowPartnerships?: boolean;
    message?: string;
  }): Promise<{ data: Record<string, unknown> }>;
  acceptIntro(
    conversationIdOrInput: string | { conversationId?: string; conversation_id?: string },
  ): Promise<{ data: Record<string, unknown> }>;
  setAutoAccept(enabled: boolean): Promise<{ data: Record<string, unknown> }>;
}

export declare class Dealport {
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly timeoutMs: number;
  readonly webhooks: WebhooksResource;
  readonly blocklist: BlocklistResource;
  readonly flags: FlagsResource;
  readonly avery: AveryResource;
  readonly playbooks: PlaybooksResource;
  readonly projects: ProjectsResource;

  constructor(optionsOrKey?: string | DealportClientOptions);
  request<T = Record<string, unknown>>(path: string, options?: RequestOptions): Promise<T>;
  health(): Promise<Record<string, unknown>>;
  balance(): Promise<{ data: BalanceData }>;
  previewCompanies(filters?: CompanySearchFilters): Promise<PreviewCompaniesResponse>;
  searchCompanies(filters?: CompanySearchFilters): Promise<SearchCompaniesResponse>;
  searchBuildings(params: BuildingSearchParams): Promise<SearchBuildingsResponse>;
  researchBuildingOwners(
    bblsOrInput:
      | string
      | string[]
      | {
          bbls: string | string[];
          projectId?: string;
          project_id?: string;
          projectName?: string;
          project_name?: string;
          confirmMaxUsd?: number;
          confirm_max_usd?: number;
        },
    options?: {
      projectId?: string;
      project_id?: string;
      projectName?: string;
      project_name?: string;
      confirmMaxUsd?: number;
      confirm_max_usd?: number;
    },
  ): Promise<{ data: Record<string, unknown> }>;
  getRecord(id: string, options?: GetRecordOptions): Promise<GetRecordResponse>;
  getRecordEvidence(id: string): Promise<{ data: EvidenceSnapshot }>;
  fetchPages(input: string | string[] | FetchPagesInput): Promise<FetchPagesResponse>;
  matchCompanies(input: MatchCompaniesInput): Promise<MatchCompaniesResponse>;
  findOwner(
    companyIdOrInput:
      | string
      | {
          companyId?: string;
          company_id?: string;
          llcName?: string;
          llc_name?: string;
          propertyAddress?: string;
          property_address?: string;
          state?: string;
          mailingAddress?: string;
          mailing_address?: string;
          person?: string;
        },
    options?: { person?: string },
  ): Promise<OwnerContactResponse>;
  lookupProperty(
    addressOrInput:
      | string
      | {
          address?: string;
          city?: string;
          state?: string;
          zip?: string;
          apn?: string;
          bbl?: string;
          includePermits?: boolean;
          include_permits?: boolean;
        },
    options?: { city?: string; state?: string; zip?: string; apn?: string; includePermits?: boolean },
  ): Promise<Record<string, unknown>>;
  resolveLlcOwner(
    llcOrInput:
      | string
      | {
          llcName?: string;
          llc_name?: string;
          state?: string;
          city?: string;
          mailingAddress?: string;
          mailing_address?: string;
          careOf?: string;
          care_of?: string;
          propertyAddress?: string;
          property_address?: string;
          companyId?: string;
          company_id?: string;
          person?: string;
        },
    options?: { state?: string; city?: string; mailingAddress?: string; careOf?: string; person?: string },
  ): Promise<Record<string, unknown>>;
  getConnections(params?: { limit?: number }): Promise<Record<string, unknown>>;
  saveSocialProfile(input?: {
    xHandle?: string | null;
    x_handle?: string | null;
    linkedinUrl?: string | null;
    linkedin_url?: string | null;
    instagramHandle?: string | null;
    instagram_handle?: string | null;
    tiktokHandle?: string | null;
    tiktok_handle?: string | null;
  }): Promise<Record<string, unknown>>;
  findConnection(
    personOrInput: string | Record<string, unknown>,
    options?: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
  scanFollowers(
    handleOrInput:
      | string
      | {
          platform?: "x" | "instagram" | "tiktok";
          handle: string;
          limit?: number;
          icpPrompt?: string;
          icp_prompt?: string;
          projectId?: string;
          project_id?: string;
        },
    options?: { platform?: "x" | "instagram" | "tiktok"; limit?: number; icpPrompt?: string; projectId?: string },
  ): Promise<Record<string, unknown>>;
  findContact(
    companyIdOrInput: string | { companyId?: string; company_id?: string; person?: string; role?: string },
    options?: { person?: string; role?: string },
  ): Promise<OwnerContactResponse>;
  researchCompany(
    companyIdOrInput: string | ({ companyId?: string; company_id?: string } & ResearchOptions),
    options?: ResearchOptions,
  ): Promise<{ data: ResearchResult }>;
  getResearch(researchId: string, options?: ResearchOptions): Promise<{ data: ResearchResult }>;
  annotateCompanies(input: AnnotateCompaniesInput): Promise<{ data: Record<string, unknown> }>;
  listAnnotations(params?: {
    companyIds?: string | string[];
    company_ids?: string | string[];
    verdict?: AnnotationVerdict;
    minScore?: number;
    min_score?: number;
    limit?: number;
  }): Promise<{ data: Record<string, unknown> }>;
  deleteAnnotations(
    companyIdsOrInput: string | string[] | { companyIds?: string[]; company_ids?: string[] },
  ): Promise<{ data: Record<string, unknown> }>;
  saveList(input: SaveListInput): Promise<Record<string, unknown>>;
  listPlaybooks(params?: { playbookId?: string; playbook_id?: string }): Promise<{ data: Record<string, unknown> }>;
  getPlaybook(
    playbookIdOrInput: string | { playbookId?: string; playbook_id?: string; id?: string },
  ): Promise<{ data: Record<string, unknown> }>;
  savePlaybook(input: PlaybookSaveInput): Promise<{ data: Record<string, unknown> }>;
  listProjects(): Promise<{ data: ProjectSummary[] }>;
  getProjectLeads(
    projectId: string,
    params?: { show?: "qualified" | "review" | "all"; limit?: number; offset?: number },
  ): Promise<{ data: Record<string, unknown> }>;
  createProject(input: string | CreateProjectInput): Promise<{ data: Record<string, unknown> }>;
  projectSource(projectId: string, patch?: ProjectSourcePatch): Promise<{ data: Record<string, unknown> }>;
  getProjectSource(projectId: string): Promise<{ data: Record<string, unknown> }>;
  updateProjectSource(projectId: string, patch: ProjectSourcePatch): Promise<{ data: Record<string, unknown> }>;
  runProject(projectId: string, input?: RunProjectInput): Promise<{ data: Record<string, unknown> }>;
  getProjectRunStatus(projectId: string, batchId: string): Promise<{ data: Record<string, unknown> }>;
  projectRunStatus(projectId: string, batchId: string): Promise<{ data: Record<string, unknown> }>;
  watchCompanies(
    companyIdsOrInput:
      | string
      | string[]
      | { companyIds?: string[]; company_ids?: string[]; projectId?: string; projectName?: string },
    options?: { projectId?: string; projectName?: string; project?: string },
  ): Promise<{ data: Record<string, unknown> }>;
  whatChanged(params?: {
    days?: number;
    limit?: number;
    projectId?: string;
    project_id?: string;
  }): Promise<{ data: Record<string, unknown> }>;
  accountBalance(): Promise<{ data: BalanceData }>;
  previewMarketRecords(filters?: MarketRecordSearchFilters): Promise<PreviewMarketRecordsResponse>;
  searchMarketRecords(filters?: MarketRecordSearchFilters): Promise<SearchMarketRecordsResponse>;
  getMarketRecord(id: string, options?: GetRecordOptions): Promise<GetRecordResponse>;
  addToProject(input: AddToProjectInput): Promise<Record<string, unknown>>;
  saveProjectSearch(
    projectIdOrInput: string | ({ projectId?: string; project_id?: string } & ProjectSourcePatch),
    patch?: ProjectSourcePatch,
  ): Promise<{ data: Record<string, unknown> }>;
  getAnnotations(params?: {
    companyIds?: string | string[];
    company_ids?: string | string[];
    verdict?: AnnotationVerdict;
    minScore?: number;
    min_score?: number;
    limit?: number;
  }): Promise<{ data: Record<string, unknown> }>;
  listCompanyFlags(params?: Parameters<FlagsResource["list"]>[0]): Promise<{ data: Record<string, unknown> }>;
  flagCompanyFact(input: Parameters<FlagsResource["create"]>[0]): Promise<{ data: Record<string, unknown> }>;
  listWatchWebhooks(params?: Parameters<WebhooksResource["list"]>[0]): Promise<{ data: Record<string, unknown> }>;
  createWatchWebhook(input: Parameters<WebhooksResource["create"]>[0]): Promise<{ data: Record<string, unknown> }>;
  toggleWatchWebhook(input: Parameters<WebhooksResource["update"]>[0]): Promise<{ data: Record<string, unknown> }>;
  testWatchWebhook(webhookIdOrInput: Parameters<WebhooksResource["test"]>[0]): Promise<{ data: Record<string, unknown> }>;
  deleteWatchWebhook(
    webhookIdOrInput: Parameters<WebhooksResource["delete"]>[0],
  ): Promise<{ data: Record<string, unknown> }>;
  listBlocklist(params?: Parameters<BlocklistResource["list"]>[0]): Promise<{ data: Record<string, unknown> }>;
  addBlocklist(
    entriesOrInput: Parameters<BlocklistResource["add"]>[0],
    options?: Parameters<BlocklistResource["add"]>[1],
  ): Promise<{ data: Record<string, unknown> }>;
  removeBlocklist(input: Parameters<BlocklistResource["remove"]>[0]): Promise<{ data: Record<string, unknown> }>;
  setRecordStage(input: SetRecordStageInput): Promise<Record<string, unknown>>;
  listOutcomes(params?: {
    runId?: string;
    run_id?: string;
    projectId?: string;
    project_id?: string;
  }): Promise<Record<string, unknown>>;
  logTouch(input: LogTouchInput): Promise<{ data: Record<string, unknown> }>;
  correctRecordFact(input: CorrectRecordFactInput): Promise<{ data: Record<string, unknown> }>;
  listCorrections(params?: {
    companyId?: string;
    company_id?: string;
    personName?: string;
    person_name?: string;
    personPage?: string;
    person_page?: string;
  }): Promise<{ data: Record<string, unknown> }>;
  averyStatus(): Promise<{ data: Record<string, unknown> }>;
  averyReachOut(input: Parameters<AveryResource["reachOut"]>[0]): Promise<{ data: Record<string, unknown> }>;
  averyAcceptIntro(
    conversationIdOrInput: Parameters<AveryResource["acceptIntro"]>[0],
  ): Promise<{ data: Record<string, unknown> }>;
}

export {
  TOOL_SPECS,
  anthropicTools,
  dispatchToolCall,
  openaiTools,
  toolDefinitions,
  vercelAiTools,
} from "./tools.js";
export type {
  AnthropicToolDefinition,
  DealportToolDefinition,
  DealportToolSpec,
  OpenAiChatFunctionTool,
  OpenAiResponsesFunctionTool,
  OpenAiToolDefinition,
  OpenAiToolOptions,
  ToolJsonSchema,
  ToolSelectionOptions,
  VercelAiToolEntry,
  VercelAiToolsOptions,
} from "./tools.js";
