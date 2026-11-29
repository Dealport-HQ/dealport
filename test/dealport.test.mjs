import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { describe, it, before, after } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { parseCliArgs, parseCustomFieldFlags, runCli } from "../src/cli.mjs";
import {
  anthropicTools,
  clearStoredCredentials,
  Dealport,
  DealportError,
  dispatchToolCall,
  getCredentialsPath,
  MARKET_RECORD_TYPES,
  MCP_SERVER_URL,
  openaiTools,
  readStoredCredentials,
  RECORD_TYPES,
  TOOL_SPECS,
  toolDefinitions,
  vercelAiTools,
  VERSION,
  writeStoredCredentials,
} from "../src/index.mjs";

const execFileAsync = promisify(execFile);
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const SAMPLE_UUID_1 = "11111111-2222-3333-4444-555555555555";
const SAMPLE_UUID_2 = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const RESEARCH_UUID = "99999999-8888-7777-6666-555555555555";

function createIoCapture() {
  const out = [];
  const err = [];
  return {
    out,
    err,
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
    stdoutText: () => out.join("\n"),
    stderrText: () => err.join("\n"),
  };
}

describe("Dealport CLI & SDK end-to-end suite", () => {
  let server;
  let baseUrl;
  let requests = [];
  let researchPollCount = 0;
  let tempDir;

  before(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "dealport-public-test-"));

    server = createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const rawBody = Buffer.concat(chunks).toString("utf8");
      let parsedBody = null;
      if (rawBody) {
        try {
          parsedBody = JSON.parse(rawBody);
        } catch {
          parsedBody = rawBody;
        }
      }

      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      requests.push({
        method: req.method,
        pathname: url.pathname,
        search: url.search,
        query: Object.fromEntries(url.searchParams.entries()),
        auth: req.headers.authorization ?? null,
        userAgent: req.headers["user-agent"] ?? null,
        idempotencyKey: req.headers["idempotency-key"] ?? null,
        body: parsedBody,
      });

      const send = (status, payload) => {
        res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify(payload));
      };

      if (url.pathname === "/api/v1/health") {
        return send(200, { ok: true, status: "healthy" });
      }

      const auth = req.headers.authorization ?? "";
      if (!auth.startsWith("Bearer dp_")) {
        return send(401, { error: "unauthorized", message: "Missing active API key." });
      }
      if (auth === "Bearer dp_depleted_key") {
        return send(402, {
          error: "insufficient_balance",
          code: "insufficient_balance",
          balance_usd: 0,
          needed_usd: 0.09,
          remaining_balance_usd: 0,
          billing_url: "https://app.dealport.com/settings/billing",
          message: "Top up your balance at https://app.dealport.com/settings/billing.",
        });
      }

      if (url.pathname === "/api/v1/balance" && req.method === "GET") {
        return send(200, {
          data: {
            billing: "pay_as_you_go",
            enterprise_tier: null,
            balance_usd: 5.0,
            available_usd: 4.75,
            monthly_spend_cap_usd: 100.0,
            key_spend_cap_usd: 25.0,
            key_scopes: ["read", "watch", "owners", "avery", "blocklist"],
            auto_reload_usd: null,
            auto_accept_warm_yes: false,
            rates_usd: {
              record: 0.01,
              contact: 0.09,
              research: 0.5,
              watch_monthly: 0.05,
              playbook_check: 0.05,
              avery_email: 0.02,
              avery_warm_yes: 25.0,
            },
            action_rates_usd: {
              preview_companies: 0,
              record: 0.01,
              owner_hit: 0.09,
              owner_miss: 0,
              research: 0.5,
              watch_monthly: 0.05,
              playbook_check: 0.05,
              watch_weekly_diff: 0,
              avery_email: 0.02,
              avery_warm_yes: 25.0,
            },
            billing_url: "https://app.dealport.com/settings/billing",
          },
        });
      }

      if (url.pathname === "/api/v1/companies/preview" && req.method === "POST") {
        return send(200, {
          matching_count: 1420,
          matching_count_more: false,
          tam_gate_minimum: 750,
          tam_gate_passed: true,
          sample: [
            {
              id: SAMPLE_UUID_1,
              name: "Buckeye Climate Control LLC",
              city: "Columbus",
              state: "OH",
              industry: "Plumbing & HVAC",
              employee_band: "35",
              revenue_band: "$6.2M (filed)",
              independent: true,
            },
          ],
          cost_usd: 0,
          remaining_balance_usd: 4.75,
          board_url: "https://app.dealport.com/find?state=OH",
        });
      }

      if (url.pathname === "/api/v1/companies" && req.method === "GET") {
        return send(200, {
          data: [
            {
              id: SAMPLE_UUID_1,
              name: "Buckeye Climate Control LLC",
              city: "Columbus",
              state: "OH",
              zip: "43215",
              naics: ["238220"],
              industry: ["hvac_contractor"],
              industryLabel: "HVAC contractor",
              phone: "+16145550100",
              website: "buckeyeclimate.example",
              revenue: { value: 6_200_000, low: null, high: null, basis: "filed" },
              employees: { value: 35, low: null, high: null, basis: "observed" },
              owner: { name: "Martin Kowalski", role: "President" },
              sources: 4,
              portfolio: null,
              foundedYear: 1994,
            },
          ],
          next_cursor: "25",
        });
      }

      if (url.pathname === "/api/v1/buildings" && req.method === "GET") {
        return send(200, {
          data: [
            {
              bbl: "3012340056",
              borough: url.searchParams.get("borough") ?? "BK",
              address: "412 Atlantic Avenue",
              owner_of_record: "ATLANTIC REALTY HOLDINGS LLC",
              residential_units: 36,
              building_class: "C7",
              year_built: 1928,
              zoning: "R7A",
              rent_stabilized_units: 28,
              loan: { holder_type: "bank", estimated_due_year: 2027 },
            },
          ],
          next_cursor: null,
        });
      }

      if (url.pathname === "/api/v1/buildings/owners" && req.method === "POST") {
        const quotedOnly = parsedBody?.confirm_max_usd === undefined;
        return send(quotedOnly ? 200 : 202, {
          data: {
            bbl_count: parsedBody?.bbls?.length ?? 0,
            quoted_only: quotedOnly,
            total_usd: 0.05,
            cost_usd: quotedOnly ? 0 : 0.05,
          },
        });
      }

      if (url.pathname === "/api/v1/records" && req.method === "GET") {
        if (url.searchParams.get("preview") === "1") {
          return send(200, {
            total_matching: 318,
            by_record_type: { filing: 210, contract: 108 },
            sample: [
              {
                id: "rec_fil_0123456789abcdef01234567",
                record_type: url.searchParams.get("record_type") ?? "filing",
                subtype: "sec_form_d",
                entity_name: "Buckeye Climate Control LLC",
                state: url.searchParams.get("state") ?? "OH",
              },
            ],
            cost_usd: 0,
            remaining_balance_usd: 4.75,
            board_url: "https://app.dealport.com/data/lmm_filings",
          });
        }
        return send(200, {
          data: [
            {
              id: "rec_fil_0123456789abcdef01234567",
              kind: "market_record",
              record_type: url.searchParams.get("record_type") ?? "filing",
              subtype: "sec_form_d",
              entity_name: "Buckeye Climate Control LLC",
              state: url.searchParams.get("state") ?? "OH",
              amount_usd: 1500000,
              source_url: "https://www.sec.gov/Archives/edgar/data/0000000000",
            },
          ],
          next_cursor: null,
          cost_usd: 0.01,
          remaining_balance_usd: 4.74,
        });
      }

      if (url.pathname === "/api/v1/properties/lookup" && req.method === "POST") {
        return send(200, {
          address: parsedBody?.address ?? "412 Atlantic Avenue, Brooklyn, NY",
          owner_name: "Atlantic Holdings LLC",
          apn: "03-01234-0056",
          include_permits: Boolean(parsedBody?.include_permits),
          cost_usd: 0.03,
          remaining_balance_usd: 4.72,
          board_url: "https://app.dealport.com/properties/lookup",
        });
      }

      if (url.pathname === "/api/v1/owners/resolve" && req.method === "POST") {
        return send(200, {
          entity: { name: parsedBody?.llc_name ?? "Atlantic Holdings LLC", state: parsedBody?.state ?? "NY" },
          person: { name: "Elena Rostova", role: "Managing Member" },
          phone: "+12125550144",
          email: "elena@atlanticholdings.example",
          cost_usd: 0.09,
          remaining_balance_usd: 4.63,
        });
      }

      if (url.pathname === "/api/v1/connections") {
        if (req.method === "GET") {
          return send(200, { data: { profile: { x_handle: "@buyer_team" }, recent_checks: [] } });
        }
        if (req.method === "POST") {
          if (parsedBody?.action === "save_profile") {
            return send(200, { ok: true, profile: { x_handle: parsedBody?.x_handle }, cost_usd: 0 });
          }
          return send(200, {
            person_name: parsedBody?.target?.person_name,
            strength: "mutual_follow",
            opener: "Both follow @midwest_industrials on X.",
            cost_usd: 0.02,
            remaining_balance_usd: 4.61,
          });
        }
      }

      if (url.pathname === "/api/v1/followers/scan" && req.method === "POST") {
        return send(200, {
          platform: parsedBody?.platform ?? "x",
          handle: String(parsedBody?.handle ?? "").replace(/^@/, ""),
          followers_sampled: Number(parsedBody?.limit ?? 100),
          leads_found: 6,
          leads: [{ name: "Buckeye Climate Control LLC", company_id: SAMPLE_UUID_1 }],
          cost_usd: 0.15,
          remaining_balance_usd: 4.46,
        });
      }

      if (url.pathname === `/api/v1/projects/${SAMPLE_UUID_2}/records` && req.method === "POST") {
        return send(200, {
          data: {
            project_id: SAMPLE_UUID_2,
            added_count: (parsedBody?.company_ids?.length ?? 0) + (parsedBody?.bbls?.length ?? 0),
          },
          cost_usd: 0,
          remaining_balance_usd: 4.75,
        });
      }

      if (url.pathname === "/api/v1/outcomes") {
        if (req.method === "GET") {
          return send(200, { data: [{ id: "ev_stage_1", stage: "meeting" }] });
        }
        if (req.method === "POST") {
          return send(200, { ok: true, stage: parsedBody?.stage ?? "meeting", follow_up_on: parsedBody?.follow_up_on ?? null, cost_usd: 0 });
        }
      }

      if (url.pathname === "/api/v1/touches" && req.method === "POST") {
        return send(201, { data: { touch_id: "tch_1", logged: true, cost_usd: 0 } });
      }

      if (url.pathname === "/api/v1/corrections") {
        if (req.method === "GET") {
          return send(200, { data: [], cost_usd: 0 });
        }
        if (req.method === "POST") {
          return send(201, { data: { ok: true, correction_id: "cor_1" }, cost_usd: 0 });
        }
      }

      if (url.pathname === `/api/v1/records/${SAMPLE_UUID_1}/evidence` && req.method === "GET") {
        return send(200, {
          data: {
            schemaVersion: 1,
            company: {
              id: SAMPLE_UUID_1,
              name: "Buckeye Climate Control LLC",
              website: "https://buckeyeclimate.example",
              summary: null,
            },
            revision: "abc123",
            fetchedAt: "2026-11-26T00:00:00Z",
            evidence: [
              {
                id: "ev_1",
                statement: "Active Ohio HV contractor license #HV-44812",
                source: { url: "https://elicense.ohio.gov", title: "Ohio Construction Industry Licensing Board" },
                observedAt: "2026-10-01",
                basis: "filed",
              },
            ],
            limitations: [],
          },
        });
      }

      if (url.pathname.startsWith("/api/v1/records/") && req.method === "GET") {
        const id = decodeURIComponent(url.pathname.slice("/api/v1/records/".length));
        const includeSite = url.searchParams.get("include_site") === "1";
        return send(200, {
          data: {
            id,
            kind: id === "3012340056" ? "building" : "company",
            name: id === "3012340056" ? "412 Atlantic Avenue" : "Buckeye Climate Control LLC",
            summary: "Commercial HVAC installation and preventative maintenance contractor in Central Ohio.",
            website: "https://buckeyeclimate.example",
            phone: "+16145550100",
            ...(includeSite
              ? {
                  site: {
                    elevation_m: 245,
                    fema_flood_zone: "X",
                    nearest_substation_km: 1.4,
                    epa_frs_count_1km: 0,
                  },
                }
              : {}),
            facts: [
              {
                kind: "revenue",
                value: 6200000,
                as_of: "2025-12-31",
                basis: "filed",
                source: { name: "Public filing", url: null },
              },
            ],
            details: [],
            people: [
              {
                name: "Martin Kowalski",
                role: "President",
                owner: true,
                phone: null,
                email: null,
                sources: ["Ohio Secretary of State"],
              },
            ],
            identifiers: [{ type: "NAICS", values: ["238220"] }],
            sources: [{ name: "Ohio Secretary of State", url: "https://businesssearch.ohiosos.gov" }],
          },
          cost_usd: 0.01,
          remaining_balance_usd: 4.74,
          record_url: `https://app.dealport.com/companies/${id}`,
        });
      }

      if (url.pathname === "/api/v1/pages" && req.method === "POST") {
        return send(200, {
          data: {
            items: [
              {
                company_id: SAMPLE_UUID_1,
                domain: "buckeyeclimate.example",
                company_name: "Buckeye Climate Control LLC",
                cached: true,
                status: "cached",
                fetched_at: "2026-11-25T12:00:00Z",
                total_chars: 1840,
                pages: [
                  {
                    path: "/",
                    url: "https://buckeyeclimate.example/",
                    status: 200,
                    title: "Buckeye Climate Control",
                    markdown: "# Buckeye Climate Control\n\nCommercial chillers, boilers, and 24/7 service.",
                    char_count: 72,
                  },
                ],
                record_url: `https://app.dealport.com/companies/${SAMPLE_UUID_1}`,
              },
            ],
            count: 1,
            live_fetched_count: 0,
            cached_count: 1,
            unreachable_count: 0,
            cost_usd: 0,
            remaining_balance_usd: 4.74,
          },
          cost_usd: 0,
          remaining_balance_usd: 4.74,
        });
      }

      if (url.pathname === "/api/v1/companies/match" && req.method === "POST") {
        return send(200, {
          data: {
            results: [
              {
                index: 0,
                external_id: "ERP-100",
                input: {
                  name: "Buckeye Climate Control",
                  domain: "buckeyeclimate.example",
                  city: "Columbus",
                  state: "OH",
                },
                matched: true,
                match_method: "domain_exact",
                company_id: SAMPLE_UUID_1,
                company_name: "Buckeye Climate Control LLC",
                domain: "buckeyeclimate.example",
                city: "Columbus",
                state: "OH",
                naics: ["238220"],
                industry: "HVAC contractor",
                cached_owner: { name: "Martin Kowalski", role: "President", resolved_at: "2026-11-20T00:00:00Z" },
                record_url: `https://app.dealport.com/companies/${SAMPLE_UUID_1}`,
              },
            ],
            total_input: 2,
            matched_count: 1,
            unmatched_count: 1,
            domain_matched_count: 1,
            fuzzy_matched_count: 0,
            cached_owners_count: 1,
            matched_company_ids: [SAMPLE_UUID_1],
            cost_usd: parsedBody?.watch ? 0.05 : 0,
            remaining_balance_usd: parsedBody?.watch ? 4.69 : 4.74,
            board_url: "https://app.dealport.com/projects",
          },
          cost_usd: parsedBody?.watch ? 0.05 : 0,
          remaining_balance_usd: parsedBody?.watch ? 4.69 : 4.74,
        });
      }

      if ((url.pathname === "/api/v1/owners" || url.pathname === "/api/v1/contacts") && req.method === "POST") {
        if (parsedBody?.company_id === SAMPLE_UUID_2) {
          return send(200, {
            company: { id: SAMPLE_UUID_2, name: "Unlisted Holdings LLC" },
            person: null,
            phone: null,
            email: null,
            sources: [],
            cost_usd: 0,
            remaining_balance_usd: 4.74,
            record_url: `https://app.dealport.com/companies/${SAMPLE_UUID_2}`,
            note: "No phone or email was found for this person; nothing was charged.",
          });
        }
        return send(200, {
          company: { id: SAMPLE_UUID_1, name: "Buckeye Climate Control LLC" },
          person: { name: parsedBody?.person ?? "Martin Kowalski", role: parsedBody?.role ?? "President" },
          phone: "+16145550199",
          email: "mkowalski@buckeyeclimate.example",
          sources: [{ url: "https://businesssearch.ohiosos.gov", title: "Ohio Secretary of State" }],
          cost_usd: 0.09,
          remaining_balance_usd: 4.65,
          record_url: `https://app.dealport.com/companies/${SAMPLE_UUID_1}`,
        });
      }

      if (url.pathname === "/api/v1/research" && req.method === "POST") {
        researchPollCount = 0;
        return send(202, {
          data: {
            research_id: RESEARCH_UUID,
            company: { id: parsedBody?.company_id ?? SAMPLE_UUID_1, name: "Buckeye Climate Control LLC" },
            status: "running",
            fields: {},
            sources: [],
            note: "Research started.",
          },
        });
      }

      if (url.pathname.startsWith("/api/v1/research/") && req.method === "GET") {
        const id = decodeURIComponent(url.pathname.slice("/api/v1/research/".length));
        if (id !== RESEARCH_UUID) {
          return send(404, { error: "not_found", message: "This workspace has no research with that id." });
        }
        researchPollCount += 1;
        const done = researchPollCount >= 2;
        return send(200, {
          data: {
            research_id: RESEARCH_UUID,
            company: { id: SAMPLE_UUID_1, name: "Buckeye Climate Control LLC" },
            status: done ? "done" : "running",
            fields: done
              ? {
                  owner_name: { label: "Owner", status: "found", value: "Martin Kowalski", sources: [1] },
                }
              : {},
            sources: done ? [{ n: 1, url: "https://businesssearch.ohiosos.gov", title: "State filing" }] : [],
          },
        });
      }

      if (url.pathname === "/api/v1/annotations") {
        if (req.method === "GET") {
          return send(200, {
            data: {
              count: 1,
              annotations: [
                {
                  company_id: SAMPLE_UUID_1,
                  score: 92,
                  verdict: "priority",
                  rationale: "Strong B2B HVAC fit",
                  custom_fields: { b2b: true },
                },
              ],
              board_url: "https://app.dealport.com/projects",
            },
          });
        }
        if (req.method === "POST") {
          return send(200, {
            data: {
              updated_count: parsedBody?.items?.length ?? 1,
              board_url: "https://app.dealport.com/projects",
            },
          });
        }
        if (req.method === "DELETE") {
          return send(200, { data: { ok: true, deleted_count: 1, cost_usd: 0 } });
        }
      }

      if (url.pathname === "/api/v1/lists/save" && req.method === "POST") {
        return send(200, {
          ok: true,
          projectId: SAMPLE_UUID_2,
          projectName: parsedBody?.projectName ?? "Saved Targets",
          savedCount: parsedBody?.companyIds?.length ?? 0,
          watching: Boolean(parsedBody?.watch),
        });
      }

      if (url.pathname === "/api/v1/playbooks") {
        if (req.method === "GET") {
          const playbookId = url.searchParams.get("playbook_id");
          if (playbookId) {
            return send(200, {
              data: {
                library_playbooks: [
                  {
                    template_key: playbookId,
                    title: "Commercial HVAC Rollup",
                    kind: "buy_box",
                  },
                ],
                workspace_playbooks: [],
              },
            });
          }
          return send(200, {
            data: {
              library_playbooks: [
                { template_key: "commercial_hvac", title: "Commercial HVAC Rollup", kind: "buy_box" },
              ],
              workspace_playbooks: [
                {
                  solution_version_id: SAMPLE_UUID_1,
                  name: "Midwest Mechanical Rubric",
                  version_number: 2,
                  change_note: "Added service mix rule",
                },
              ],
            },
          });
        }
        if (req.method === "POST") {
          return send(201, {
            data: {
              solution_version_id: SAMPLE_UUID_1,
              name: parsedBody?.name ?? "Saved Playbook",
              version_number: 3,
              applied_project_id: parsedBody?.apply_to_project_id ?? null,
            },
          });
        }
      }

      if (url.pathname === "/api/v1/projects" && req.method === "GET") {
        return send(200, {
          data: [
            {
              project_id: SAMPLE_UUID_2,
              name: "Ohio HVAC Mandate",
              status: "Active",
              records: 12,
              qualified: 5,
              disqualified: 7,
              awaiting_review: 0,
              last_run: "2026-11-25",
              link: `https://app.dealport.com/projects/${SAMPLE_UUID_2}`,
            },
          ],
        });
      }

      if (url.pathname === "/api/v1/projects" && req.method === "POST") {
        return send(201, {
          data: {
            project_id: SAMPLE_UUID_2,
            project_name: parsedBody?.name ?? "Created Project",
            solution_name: parsedBody?.template_key ?? "Custom Playbook",
            project_url: `https://app.dealport.com/projects/${SAMPLE_UUID_2}`,
          },
        });
      }

      if (url.pathname === `/api/v1/projects/${SAMPLE_UUID_2}/leads` && req.method === "GET") {
        return send(200, {
          data: {
            project: { project_id: SAMPLE_UUID_2, name: "Ohio HVAC Mandate" },
            showing: url.searchParams.get("show") ?? "qualified",
            total: 1,
            offset: 0,
            leads: [{ rank: 1, name: "Buckeye Climate Control LLC", record_id: SAMPLE_UUID_1, status: "qualified", score: 92 }],
          },
        });
      }

      if (url.pathname === `/api/v1/projects/${SAMPLE_UUID_2}/source`) {
        if (req.method === "GET") {
          return send(200, {
            data: {
              project_id: SAMPLE_UUID_2,
              enabled: true,
              cadence: "weekly",
              weekly_quota: 25,
              monthly_budget_usd: 50,
              company_search: { state: "OH", naics: ["238220"] },
            },
          });
        }
        if (req.method === "PATCH") {
          return send(200, {
            data: {
              project_id: SAMPLE_UUID_2,
              enabled: parsedBody?.enabled ?? true,
              cadence: parsedBody?.cadence ?? "weekly",
              weekly_quota: parsedBody?.weekly_quota ?? 25,
              monthly_budget_usd:
                parsedBody && Object.prototype.hasOwnProperty.call(parsedBody, "monthly_budget_usd")
                  ? parsedBody.monthly_budget_usd
                  : 50,
              company_search: parsedBody?.company_search ?? { state: "OH" },
            },
          });
        }
      }

      if (url.pathname === `/api/v1/projects/${SAMPLE_UUID_2}/runs` && req.method === "POST") {
        const count = Number(parsedBody?.count ?? 10);
        const quotedOnly = parsedBody?.confirm_max_usd === undefined;
        return send(quotedOnly ? 200 : 202, {
          data: {
            project_id: SAMPLE_UUID_2,
            batch_id: quotedOnly ? null : "batch_oh_001",
            quoted_only: quotedOnly,
            status: quotedOnly ? "quoted" : "running",
            count,
            total_usd: Number((count * 0.05).toFixed(2)),
            cost_usd: quotedOnly ? 0 : Number((count * 0.05).toFixed(2)),
          },
        });
      }

      if (url.pathname === `/api/v1/projects/${SAMPLE_UUID_2}/runs/batch_oh_001` && req.method === "GET") {
        return send(200, {
          data: {
            project_id: SAMPLE_UUID_2,
            batch_id: "batch_oh_001",
            status: "done",
            total_count: 10,
            completed_count: 10,
            qualified_count: 4,
          },
        });
      }

      if (url.pathname === "/api/v1/watch") {
        if (req.method === "GET") {
          return send(200, {
            data: {
              days: Number(url.searchParams.get("days") ?? 7),
              changed_count: 2,
              changed_companies_count: 1,
              changes: [],
              board_url: "https://app.dealport.com/projects",
            },
          });
        }
        if (req.method === "POST") {
          return send(200, {
            data: {
              project_id: SAMPLE_UUID_2,
              project_name: parsedBody?.project_name ?? "Ohio HVAC Mandate",
              watched_count: parsedBody?.company_ids?.length ?? 1,
              newly_charged_count: 1,
              cost_usd: 0.05,
              remaining_balance_usd: 4.44,
              board_url: "https://app.dealport.com/projects",
            },
          });
        }
      }

      if (url.pathname === "/api/v1/watch/webhooks") {
        if (req.method === "GET") {
          return send(200, {
            data: {
              ok: true,
              active_count: 1,
              total_count: 1,
              webhooks: [{ id: "wh_1", target_url: "https://hooks.example.com/dp", active: true }],
            },
          });
        }
        if (req.method === "POST") {
          if (parsedBody?.action === "test") {
            return send(200, { data: { ok: true, tested: parsedBody.webhook_id } });
          }
          return send(201, {
            data: {
              ok: true,
              webhook: { id: "wh_2", target_url: parsedBody?.target_url, active: true },
              signing_secret: "whsec_test_123",
            },
          });
        }
        if (req.method === "PATCH") {
          return send(200, { data: { ok: true, webhook: { id: parsedBody?.webhook_id, active: parsedBody?.active } } });
        }
        if (req.method === "DELETE") {
          return send(200, { data: { ok: true, deleted: true, webhook_id: parsedBody?.webhook_id } });
        }
      }

      if (url.pathname === "/api/v1/blocklist") {
        if (req.method === "GET") {
          return send(200, {
            data: { count: 1, entries: [{ id: "bl_1", domain: "portfoliofirm.example", reason: "portfolio" }] },
          });
        }
        if (req.method === "POST") {
          return send(200, { data: { ok: true, added: parsedBody?.entries?.length ?? 0 } });
        }
        if (req.method === "DELETE") {
          return send(200, { data: { ok: true, removed: 1 } });
        }
      }

      if (url.pathname === "/api/v1/flags") {
        if (req.method === "GET") {
          return send(200, {
            data: {
              count: 1,
              flags: [{ id: "fl_1", company_id: SAMPLE_UUID_1, flag_type: "owner_changed_or_retired", status: "open", summary: "Retired in 2025" }],
            },
          });
        }
        if (req.method === "POST") {
          return send(200, {
            data: {
              flag: { id: "fl_2", company_id: parsedBody?.company_id, flag_type: parsedBody?.flag_type, status: "open" },
            },
          });
        }
        if (req.method === "PATCH") {
          return send(200, { data: { ok: true, flag_id: parsedBody?.flag_id, status: parsedBody?.status } });
        }
      }

      if (url.pathname === "/api/v1/avery") {
        if (req.method === "GET") {
          return send(200, {
            data: {
              ok: true,
              active_conversations: 2,
              warm_yes_pending: 1,
              cost_usd: 0,
              board_url: "https://app.dealport.com/avery",
            },
          });
        }
        if (req.method === "POST") {
          return send(200, {
            data: {
              ok: true,
              action: parsedBody?.action,
              cost_usd: parsedBody?.action === "accept_intro" ? 25.0 : 0.02,
            },
          });
        }
      }

      return send(404, { error: "not_found", message: `Unhandled test route ${req.method} ${url.pathname}` });
    });

    await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (server) {
      await new Promise((resolveClose) => server.close(resolveClose));
    }
    if (tempDir && existsSync(tempDir)) {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("parses CLI arguments and custom --field scalar types accurately", () => {
    const parsed = parseCliArgs([
      "annotate",
      "--company",
      SAMPLE_UUID_1,
      "--score=95",
      "--field",
      "b2b=true",
      "--field",
      "locations=3",
      "--field",
      "notes=null",
      "--watch",
    ]);
    assert.deepEqual(parsed.positional, ["annotate"]);
    assert.equal(parsed.flags.company, SAMPLE_UUID_1);
    assert.equal(parsed.flags.score, "95");
    assert.equal(parsed.flags.watch, true);

    const fields = parseCustomFieldFlags(parsed.flags.field);
    assert.deepEqual(fields, { b2b: true, locations: 3, notes: null });
  });

  it("verifies login against GET /api/v1/balance, writes 0600 credentials.json, and supports logout", async () => {
    const configDir = join(tempDir, "cfg-login");
    const io = createIoCapture();
    requests = [];

    const code = await runCli(["login", "--key", "dp_live_test_123", "--api-url", baseUrl], {
      configDir,
      env: {},
      io,
    });
    assert.equal(code, 0);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].pathname, "/api/v1/balance");
    assert.equal(requests[0].auth, "Bearer dp_live_test_123");

    const credPath = getCredentialsPath({ configDir });
    assert.equal(existsSync(credPath), true);
    const mode = statSync(credPath).mode & 0o777;
    assert.equal(mode, 0o600);

    const stored = readStoredCredentials({ configDir });
    assert.equal(stored?.apiKey, "dp_live_test_123");
    assert.equal(stored?.baseUrl, baseUrl);

    // Subsequent balance command uses saved credentials without DP_API_KEY or --key
    const balIo = createIoCapture();
    const balCode = await runCli(["balance"], { configDir, env: {}, io: balIo });
    assert.equal(balCode, 0);
    assert.match(balIo.stdoutText(), /Balance: \$4\.75 available \(\$5\.00 total\)/);

    // Logout removes credentials
    const outIo = createIoCapture();
    const outCode = await runCli(["logout"], { configDir, env: {}, io: outIo });
    assert.equal(outCode, 0);
    assert.equal(existsSync(credPath), false);
    assert.equal(clearStoredCredentials({ configDir }), false);
  });

  it("supports preview, search, buildings, record (--evidence + silent compat alias), and pages", async () => {
    const env = { DP_API_KEY: "dp_live_abc", DP_API_URL: baseUrl };

    // preview
    requests = [];
    const prevIo = createIoCapture();
    const prevCode = await runCli(
      [
        "preview",
        "--state",
        "oh",
        "--naics",
        "238220",
        "--min-employees",
        "15",
        "--min-revenue",
        "2000000",
        "--independent",
      ],
      { env, io: prevIo },
    );
    assert.equal(prevCode, 0);
    assert.equal(requests[0].pathname, "/api/v1/companies/preview");
    assert.equal(requests[0].body.state, "OH");
    assert.deepEqual(requests[0].body.naics, ["238220"]);
    assert.equal(requests[0].body.independent, true);
    assert.match(prevIo.stdoutText(), /Matching companies: 1,420/);

    // search
    requests = [];
    const searchIo = createIoCapture();
    const searchCode = await runCli(["search", "--state", "OH", "--naics", "238220", "--limit", "5"], {
      env,
      io: searchIo,
    });
    assert.equal(searchCode, 0);
    assert.equal(requests[0].pathname, "/api/v1/companies");
    assert.equal(requests[0].query.state, "OH");
    assert.equal(requests[0].query.limit, "5");
    assert.match(searchIo.stdoutText(), /Buckeye Climate Control LLC/);

    // buildings
    requests = [];
    const bldgIo = createIoCapture();
    const bldgCode = await runCli(
      ["buildings", "--borough", "bk", "--min-units", "20", "--loan-due-by", "2027", "--loan-holder", "bank"],
      { env, io: bldgIo },
    );
    assert.equal(bldgCode, 0);
    assert.equal(requests[0].pathname, "/api/v1/buildings");
    assert.equal(requests[0].query.borough, "BK");
    assert.equal(requests[0].query.min_units, "20");
    assert.equal(requests[0].query.loan_due_by, "2027");
    assert.match(bldgIo.stdoutText(), /BBL 3012340056/);

    // record --evidence
    requests = [];
    const recIo = createIoCapture();
    const recCode = await runCli(["record", SAMPLE_UUID_1, "--evidence", "--json"], { env, io: recIo });
    assert.equal(recCode, 0);
    assert.equal(requests.length, 2);
    assert.equal(requests[0].pathname, `/api/v1/records/${SAMPLE_UUID_1}`);
    assert.equal(requests[1].pathname, `/api/v1/records/${SAMPLE_UUID_1}/evidence`);
    const recJson = JSON.parse(recIo.stdoutText());
    assert.equal(recJson.data.name, "Buckeye Climate Control LLC");
    assert.equal(recJson.evidence.evidence.length, 1);

    // undocumented compatibility alias `dossier` routes silently to `record`
    requests = [];
    const compatIo = createIoCapture();
    const compatCode = await runCli(["dossier", SAMPLE_UUID_1], { env, io: compatIo });
    assert.equal(compatCode, 0);
    assert.equal(requests[0].pathname, `/api/v1/records/${SAMPLE_UUID_1}`);
    assert.match(compatIo.stdoutText(), /Record: https:\/\/app\.dealport\.com\/companies\//);

    // pages
    requests = [];
    const pagesIo = createIoCapture();
    const pagesCode = await runCli(
      ["pages", `${SAMPLE_UUID_1},buckeyeclimate.example`, "--paths", "/,/about", "--force-refresh"],
      { env, io: pagesIo },
    );
    assert.equal(pagesCode, 0);
    assert.deepEqual(requests[0].body.company_ids, [SAMPLE_UUID_1]);
    assert.deepEqual(requests[0].body.domains, ["buckeyeclimate.example"]);
    assert.deepEqual(requests[0].body.paths, ["/", "/about"]);
    assert.equal(requests[0].body.force_refresh, true);
    assert.match(pagesIo.stdoutText(), /Pages read: 1 companies/);
  });

  it("matches CSV files on disk, resolves owners/contacts, and polls async company research", async () => {
    const env = { DP_API_KEY: "dp_live_abc", DP_API_URL: baseUrl };

    const csvFile = join(tempDir, "targets.csv");
    writeFileSync(
      csvFile,
      "name,domain,city,state\nBuckeye Climate Control,buckeyeclimate.example,Columbus,OH\nUnknown Co,none.example,Dayton,OH\n",
      "utf8",
    );

    requests = [];
    const matchIo = createIoCapture();
    const matchCode = await runCli(["match", csvFile, "--watch", "--project", "Ohio HVAC"], { env, io: matchIo });
    assert.equal(matchCode, 0);
    assert.equal(requests[0].pathname, "/api/v1/companies/match");
    assert.equal(requests[0].body.watch, true);
    assert.equal(requests[0].body.project_name, "Ohio HVAC");
    assert.match(requests[0].body.csv, /buckeyeclimate\.example/);
    assert.match(matchIo.stdoutText(), /Matched 1\/2 companies/);

    // owner hit & contact with --person / --role
    requests = [];
    const ownerIo = createIoCapture();
    assert.equal(await runCli(["owner", SAMPLE_UUID_1], { env, io: ownerIo }), 0);
    assert.match(ownerIo.stdoutText(), /Principal: Martin Kowalski \(President\)/);

    const contactIo = createIoCapture();
    assert.equal(
      await runCli(["contact", SAMPLE_UUID_1, "--person", "Jane Kowalski", "--role", "CFO", "--json"], {
        env,
        io: contactIo,
      }),
      0,
    );
    const contactJson = JSON.parse(contactIo.stdoutText());
    assert.equal(contactJson.person.name, "Jane Kowalski");
    assert.equal(contactJson.person.role, "CFO");

    // research with --poll: 404 on GET -> starts via POST -> polls GET until done
    requests = [];
    const resIo = createIoCapture();
    const resCode = await runCli(["research", SAMPLE_UUID_1, "--poll", "--interval-ms", "50", "--json"], {
      env,
      io: resIo,
    });
    assert.equal(resCode, 0);
    const resJson = JSON.parse(resIo.stdoutText());
    assert.equal(resJson.data.status, "done");
    assert.equal(resJson.data.fields.owner_name.value, "Martin Kowalski");
    assert.ok(requests.some((r) => r.method === "POST" && r.pathname === "/api/v1/research"));
    assert.ok(requests.filter((r) => r.method === "GET" && r.pathname === `/api/v1/research/${RESEARCH_UUID}`).length >= 2);
  });

  it("enforces --yes safety gate on Avery mutations while allowing free status reads", async () => {
    const env = { DP_API_KEY: "dp_live_abc", DP_API_URL: baseUrl };

    // Free status requires no --yes
    requests = [];
    const statusIo = createIoCapture();
    assert.equal(await runCli(["avery", "status", "--json"], { env, io: statusIo }), 0);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].method, "GET");

    // reach-out without --yes must fail with code 1 and make ZERO network requests
    requests = [];
    const blockedReachIo = createIoCapture();
    const blockedReachCode = await runCli(["avery", "reach-out", "--company", SAMPLE_UUID_1], {
      env,
      io: blockedReachIo,
    });
    assert.equal(blockedReachCode, 1);
    assert.equal(requests.length, 0);
    assert.match(blockedReachIo.stderrText(), /--yes/);

    // accept-intro without --yes must fail with code 1 and make ZERO network requests
    requests = [];
    const blockedAcceptIo = createIoCapture();
    const blockedAcceptCode = await runCli(["avery", "accept-intro", "--conversation", "conv_123"], {
      env,
      io: blockedAcceptIo,
    });
    assert.equal(blockedAcceptCode, 1);
    assert.equal(requests.length, 0);
    assert.match(blockedAcceptIo.stderrText(), /--yes/);

    // With --yes, both mutations succeed
    requests = [];
    const okReachIo = createIoCapture();
    assert.equal(
      await runCli(["avery", "reach-out", "--company", SAMPLE_UUID_1, "--intent", "acquisition", "--yes", "--json"], {
        env,
        io: okReachIo,
      }),
      0,
    );
    assert.equal(requests.length, 1);
    assert.equal(requests[0].body.action, "reach_out");
    assert.equal(requests[0].body.company_id, SAMPLE_UUID_1);

    const okAcceptIo = createIoCapture();
    assert.equal(
      await runCli(["avery", "accept-intro", "--conversation", "conv_123", "--yes", "--json"], {
        env,
        io: okAcceptIo,
      }),
      0,
    );
    assert.equal(requests.length, 2);
    assert.equal(requests[1].body.action, "accept_intro");
    assert.equal(requests[1].body.conversation_id, "conv_123");
  });

  it("handles HTTP 402 insufficient balance with exit code 2 in CLI and DealportError.isInsufficientBalance in SDK", async () => {
    const env = { DP_API_KEY: "dp_depleted_key", DP_API_URL: baseUrl };
    const io = createIoCapture();
    const code = await runCli(["owner", SAMPLE_UUID_1], { env, io });
    assert.equal(code, 2);
    assert.match(io.stderrText(), /insufficient_balance/);

    // Verify real bin/dealport.mjs child process exit code 2 as well
    const binPath = join(REPO_ROOT, "bin", "dealport.mjs");
    await assert.rejects(
      execFileAsync(process.execPath, [binPath, "record", SAMPLE_UUID_1], { env: { ...process.env, ...env } }),
      (err) => {
        assert.equal(err.code, 2);
        return true;
      },
    );

    // SDK throws DealportError with status 402 and isInsufficientBalance === true
    const dp = new Dealport({ apiKey: "dp_depleted_key", baseUrl });
    await assert.rejects(
      () => dp.getRecord(SAMPLE_UUID_1),
      (err) => {
        assert.ok(err instanceof DealportError);
        assert.equal(err.status, 402);
        assert.equal(err.isInsufficientBalance, true);
        assert.equal(err.code, "insufficient_balance");
        return true;
      },
    );
  });

  it("exercises remaining CLI & SDK surfaces (annotate, watch, diff, webhooks, blocklist, flags, projects, saveList, mcp)", async () => {
    const env = { DP_API_KEY: "dp_live_abc", DP_API_URL: baseUrl };

    // webhooks create --url disambiguates listener URL from --api-url
    requests = [];
    const hookIo = createIoCapture();
    assert.equal(
      await runCli(["webhooks", "create", "--url", "https://hooks.example.com/events", "--api-url", baseUrl], {
        env,
        io: hookIo,
      }),
      0,
    );
    assert.equal(requests[0].pathname, "/api/v1/watch/webhooks");
    assert.equal(requests[0].body.target_url, "https://hooks.example.com/events");

    // annotate, annotations, watch, diff, blocklist, flags, projects
    for (const argv of [
      ["annotate", "--company", SAMPLE_UUID_1, "--score", "90", "--verdict", "priority", "--field", "tier=1"],
      ["annotations", "--verdict", "priority"],
      ["watch", SAMPLE_UUID_1, "--project", "Ohio HVAC"],
      ["diff", "--days", "7"],
      ["blocklist", "add", "competitor.example", "--reason", "nda"],
      ["blocklist", "list"],
      ["flags", "create", "--company", SAMPLE_UUID_1, "--type", "owner_changed_or_retired", "--summary", "New president"],
      ["flags", "list"],
      ["projects", "list"],
      ["projects", "leads", SAMPLE_UUID_2],
    ]) {
      const cmdIo = createIoCapture();
      const exit = await runCli(argv, { env, io: cmdIo });
      assert.equal(exit, 0, `Expected exit 0 for ${argv.join(" ")}, got stderr: ${cmdIo.stderrText()}`);
    }

    // mcp commands (no API key needed)
    const mcpWorkspace = join(tempDir, "mcp-ws");
    const mcpJsonIo = createIoCapture();
    assert.equal(await runCli(["mcp", "json"], { env: {}, cwd: mcpWorkspace, io: mcpJsonIo }), 0);
    const mcpParsed = JSON.parse(mcpJsonIo.stdoutText());
    assert.equal(mcpParsed.mcpServers.dealport.url, MCP_SERVER_URL);

    const cursorWriteIo = createIoCapture();
    assert.equal(await runCli(["mcp", "cursor", "--write"], { env: {}, cwd: mcpWorkspace, io: cursorWriteIo }), 0);
    const writtenCursor = JSON.parse(readFileSync(join(mcpWorkspace, ".cursor", "mcp.json"), "utf8"));
    assert.equal(writtenCursor.mcpServers.dealport.url, MCP_SERVER_URL);

    // Direct SDK calls across every method
    const dp = new Dealport({ apiKey: "dp_live_sdk", baseUrl });
    assert.equal(VERSION, "0.1.10");
    assert.equal((await dp.health()).ok, true);
    assert.equal(requests.at(-1).userAgent, "dealport-js/0.1.10");
    const balData = (await dp.balance()).data;
    assert.equal(balData.available_usd, 4.75);
    assert.equal(balData.action_rates_usd.owner_hit, 0.09);
    assert.equal(balData.action_rates_usd.avery_email, 0.02);
    assert.equal(balData.action_rates_usd.avery_warm_yes, 25.0);
    assert.equal((await dp.saveList({ companyIds: [SAMPLE_UUID_1], projectName: "SDK Project" })).ok, true);
    assert.equal((await dp.deleteAnnotations([SAMPLE_UUID_1])).data.deleted_count, 1);
    assert.equal((await dp.webhooks.update({ webhookId: "wh_1", active: false })).data.webhook.active, false);
    assert.equal((await dp.webhooks.test("wh_1")).data.tested, "wh_1");
    assert.equal((await dp.webhooks.delete("wh_1")).data.deleted, true);
    assert.equal((await dp.blocklist.remove({ domain: "competitor.example" })).data.ok, true);
    assert.equal((await dp.flags.resolve({ flagId: "fl_1", status: "promoted" })).data.status, "promoted");
    assert.equal((await dp.avery.setAutoAccept(false)).data.action, "set_auto_accept");
    assert.equal((await dp.findOwner(SAMPLE_UUID_1)).cost_usd, 0.09);
    assert.equal((await dp.findOwner(SAMPLE_UUID_2)).cost_usd, 0);
  });

  it("supports playbooks (list, get, save) and projects (list, leads, create, source, run, run-status) in CLI and SDK", async () => {
    const env = { DP_API_KEY: "dp_live_abc", DP_API_URL: baseUrl };

    // CLI playbooks list, get, save
    requests = [];
    const pbListIo = createIoCapture();
    assert.equal(await runCli(["playbooks", "list"], { env, io: pbListIo }), 0);
    assert.equal(requests[0].pathname, "/api/v1/playbooks");
    assert.match(pbListIo.stdoutText(), /Library Playbooks: 1 · Workspace Playbooks: 1/);

    const pbGetIo = createIoCapture();
    assert.equal(await runCli(["playbooks", "get", "commercial_hvac", "--json"], { env, io: pbGetIo }), 0);
    assert.equal(requests[1].query.playbook_id, "commercial_hvac");
    assert.equal(JSON.parse(pbGetIo.stdoutText()).data.library_playbooks[0].template_key, "commercial_hvac");

    const pbSaveIo = createIoCapture();
    assert.equal(
      await runCli(
        [
          "playbooks",
          "save",
          "--name",
          "Ohio B2B HVAC",
          "--template",
          "commercial_hvac",
          "--rule-json",
          '{"label":"Commercial service","required":true}',
          "--factor-json",
          '{"label":"20+ techs","weight":25}',
          "--field-json",
          '{"key":"tech_count","type":"number"}',
          "--check-json",
          '{"field":"tech_count","op":"gte","value":20}',
          "--note",
          "Tighten headcount threshold",
          "--apply-project",
          SAMPLE_UUID_2,
        ],
        { env, io: pbSaveIo },
      ),
      0,
    );
    assert.equal(requests[2].method, "POST");
    assert.equal(requests[2].pathname, "/api/v1/playbooks");
    assert.equal(requests[2].body.name, "Ohio B2B HVAC");
    assert.equal(requests[2].body.template_key, "commercial_hvac");
    assert.equal(requests[2].body.rules.length, 1);
    assert.equal(requests[2].body.ranking_factors.length, 1);
    assert.equal(requests[2].body.fields.length, 1);
    assert.equal(requests[2].body.field_checks.length, 1);
    assert.equal(requests[2].body.change_note, "Tighten headcount threshold");
    assert.equal(requests[2].body.apply_to_project_id, SAMPLE_UUID_2);
    assert.match(pbSaveIo.stdoutText(), /Saved Playbook "Ohio B2B HVAC" v3/);

    // CLI projects create, source (GET & PATCH including null budget), run (quote & start), run-status
    requests = [];
    const projCreateIo = createIoCapture();
    assert.equal(
      await runCli(
        [
          "projects",
          "create",
          "--name",
          "Ohio Rollup Q4",
          "--template",
          "commercial_hvac",
          "--state",
          "oh",
          "--naics",
          "238220",
          "--independent",
          "--weekly-quota",
          "30",
          "--monthly-budget-usd",
          "75",
          "--idempotency-key",
          "idem_proj_1",
        ],
        { env, io: projCreateIo },
      ),
      0,
    );
    assert.equal(requests[0].method, "POST");
    assert.equal(requests[0].pathname, "/api/v1/projects");
    assert.equal(requests[0].idempotencyKey, "idem_proj_1");
    assert.equal(requests[0].body.name, "Ohio Rollup Q4");
    assert.equal(requests[0].body.company_search.state, "OH");
    assert.deepEqual(requests[0].body.company_search.naics, ["238220"]);
    assert.equal(requests[0].body.company_search.independent, true);
    assert.equal(requests[0].body.weekly_quota, 30);
    assert.equal(requests[0].body.monthly_budget_usd, 75);
    assert.match(projCreateIo.stdoutText(), /Project "Ohio Rollup Q4"/);

    // projects source GET (no mutation flags)
    const srcGetIo = createIoCapture();
    assert.equal(await runCli(["projects", "source", SAMPLE_UUID_2, "--json"], { env, io: srcGetIo }), 0);
    assert.equal(requests[1].method, "GET");
    assert.equal(requests[1].pathname, `/api/v1/projects/${SAMPLE_UUID_2}/source`);
    assert.equal(JSON.parse(srcGetIo.stdoutText()).data.weekly_quota, 25);

    // projects source PATCH (clear monthly budget with null + update quota)
    const srcPatchIo = createIoCapture();
    assert.equal(
      await runCli(
        ["projects", "source", SAMPLE_UUID_2, "--weekly-quota", "40", "--monthly-budget-usd", "null", "--enabled", "false"],
        { env, io: srcPatchIo },
      ),
      0,
    );
    assert.equal(requests[2].method, "PATCH");
    assert.equal(requests[2].body.weekly_quota, 40);
    assert.equal(requests[2].body.monthly_budget_usd, null);
    assert.equal(requests[2].body.enabled, false);
    assert.match(srcPatchIo.stdoutText(), /monthly_budget_usd=null/);

    // projects run free quote ($0.00) & confirmed batch start ($0.05/record) + run-status
    const runQuoteIo = createIoCapture();
    assert.equal(await runCli(["projects", "run", SAMPLE_UUID_2, "--count", "10"], { env, io: runQuoteIo }), 0);
    assert.equal(requests[3].method, "POST");
    assert.equal(requests[3].pathname, `/api/v1/projects/${SAMPLE_UUID_2}/runs`);
    assert.deepEqual(requests[3].body, { count: 10 });
    assert.match(runQuoteIo.stdoutText(), /\$0\.50 \(\$0\.00 quote/);

    const runStartIo = createIoCapture();
    assert.equal(
      await runCli(["projects", "run", SAMPLE_UUID_2, "--count", "10", "--confirm-max-usd", "0.50", "--json"], {
        env,
        io: runStartIo,
      }),
      0,
    );
    const runStartJson = JSON.parse(runStartIo.stdoutText());
    assert.equal(runStartJson.data.quoted_only, false);
    assert.equal(runStartJson.data.batch_id, "batch_oh_001");
    assert.equal(runStartJson.data.cost_usd, 0.5);

    const runStatusIo = createIoCapture();
    assert.equal(
      await runCli(["projects", "run-status", SAMPLE_UUID_2, "batch_oh_001"], { env, io: runStatusIo }),
      0,
    );
    assert.equal(requests[5].method, "GET");
    assert.equal(requests[5].pathname, `/api/v1/projects/${SAMPLE_UUID_2}/runs/batch_oh_001`);
    assert.match(runStatusIo.stdoutText(), /status=done · completed=10\/10 · qualified=4/);

    // SDK playbooks.* and projects.* namespaces + top-level methods
    const dp = new Dealport({ apiKey: "dp_live_sdk", baseUrl });
    assert.equal((await dp.playbooks.list()).data.workspace_playbooks.length, 1);
    assert.equal((await dp.playbooks.get("commercial_hvac")).data.library_playbooks[0].template_key, "commercial_hvac");
    assert.equal((await dp.playbooks.save({ name: "SDK Playbook" })).data.version_number, 3);
    assert.equal((await dp.projects.list()).data[0].project_id, SAMPLE_UUID_2);
    assert.equal((await dp.projects.leads(SAMPLE_UUID_2, { show: "all" })).data.showing, "all");
    assert.equal(
      (await dp.projects.create({ name: "SDK Created", companySearch: { state: "tx" }, monthlyBudgetUsd: null })).data
        .project_id,
      SAMPLE_UUID_2,
    );
    assert.equal(requests.at(-1).body.monthly_budget_usd, null);
    assert.equal(requests.at(-1).body.company_search.state, "TX");
    assert.equal((await dp.projects.source(SAMPLE_UUID_2)).data.cadence, "weekly");
    assert.equal((await dp.projects.source(SAMPLE_UUID_2, { weeklyQuota: 50 })).data.weekly_quota, 50);
    assert.equal((await dp.projects.run(SAMPLE_UUID_2, { count: 4 })).data.quoted_only, true);
    assert.equal((await dp.projects.run(SAMPLE_UUID_2, { count: 4, confirmMaxUsd: 0.2 })).data.batch_id, "batch_oh_001");
    assert.equal((await dp.projects.runStatus(SAMPLE_UUID_2, "batch_oh_001")).data.qualified_count, 4);
  });

  it("supports JS/TS AI framework tool adapters via dealport/tools (OpenAI, Anthropic, Vercel AI SDK & dispatchToolCall)", async () => {
    const toolsMod = await import("dealport/tools");
    assert.equal(toolsMod.openaiTools, openaiTools);
    assert.equal(toolsMod.anthropicTools, anthropicTools);
    assert.equal(toolsMod.vercelAiTools, vercelAiTools);
    assert.equal(toolsMod.toolDefinitions, toolDefinitions);
    assert.equal(toolsMod.dispatchToolCall, dispatchToolCall);
    assert.equal(toolsMod.TOOL_SPECS, TOOL_SPECS);
    assert.equal(Object.isFrozen(TOOL_SPECS), true);

    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8"));
    assert.deepEqual(pkg.exports["./tools"], {
      types: "./src/tools.d.ts",
      default: "./src/tools.mjs",
    });
    assert.equal(existsSync(join(REPO_ROOT, "src", "tools.d.ts")), true);

    // OpenAI Chat Completions & Responses formats + safety defaults + 47/47 MCP tool parity
    assert.equal(TOOL_SPECS.length, 47);
    const expectedMcpToolNames = [
      "account_balance",
      "add_blocklist",
      "add_to_project",
      "annotate_companies",
      "avery_accept_intro",
      "avery_reach_out",
      "avery_status",
      "correct_record_fact",
      "create_project",
      "create_watch_webhook",
      "delete_watch_webhook",
      "fetch_company_pages",
      "find_connection",
      "find_contact",
      "find_owner",
      "flag_company_fact",
      "get_annotations",
      "get_record",
      "get_research",
      "list_blocklist",
      "list_company_flags",
      "list_playbooks",
      "list_projects",
      "list_watch_webhooks",
      "log_touch",
      "lookup_property",
      "match_company_list",
      "preview_companies",
      "preview_market_records",
      "project_leads",
      "project_run_status",
      "remove_blocklist",
      "research_building_owners",
      "research_company",
      "resolve_llc_owner",
      "run_project",
      "save_playbook",
      "save_project_search",
      "scan_followers",
      "search_buildings",
      "search_companies",
      "search_market_records",
      "set_record_stage",
      "test_watch_webhook",
      "toggle_watch_webhook",
      "watch_companies",
      "what_changed",
    ];
    assert.deepEqual(
      TOOL_SPECS.map((s) => s.name).slice().sort(),
      expectedMcpToolNames,
    );
    assert.deepEqual(
      TOOL_SPECS.filter((s) => s.readOnlyHint).map((s) => s.name).sort(),
      [
        "account_balance",
        "avery_status",
        "get_annotations",
        "get_research",
        "list_blocklist",
        "list_company_flags",
        "list_playbooks",
        "list_projects",
        "list_watch_webhooks",
        "preview_companies",
        "preview_market_records",
        "project_leads",
        "project_run_status",
        "what_changed",
      ],
    );
    assert.deepEqual(
      TOOL_SPECS.filter((s) => s.destructiveHint).map((s) => s.name).sort(),
      ["delete_watch_webhook", "remove_blocklist"],
    );

    const oaChat = openaiTools();
    assert.equal(oaChat.length, 45);
    const oaNames = new Set(oaChat.map((t) => t.function.name));
    assert.equal(oaNames.has("preview_companies"), true);
    assert.equal(oaNames.has("preview_market_records"), true);
    assert.equal(oaNames.has("search_market_records"), true);
    assert.equal(oaNames.has("lookup_property"), true);
    assert.equal(oaNames.has("resolve_llc_owner"), true);
    assert.equal(oaNames.has("find_connection"), true);
    assert.equal(oaNames.has("scan_followers"), true);
    assert.equal(oaNames.has("find_owner"), true);
    assert.equal(oaNames.has("research_building_owners"), true);
    assert.equal(oaNames.has("account_balance"), true);
    assert.equal(oaNames.has("avery_status"), true);
    assert.equal(oaNames.has("avery_reach_out"), false);
    assert.equal(oaNames.has("avery_accept_intro"), false);

    const oaResponsesStrict = openaiTools({
      format: "responses",
      strict: true,
      includeAveryMutations: true,
    });
    assert.equal(oaResponsesStrict.length, 47);
    const reachOutResp = oaResponsesStrict.find((t) => t.name === "avery_reach_out");
    assert.ok(reachOutResp);
    assert.equal(reachOutResp.type, "function");
    assert.equal(reachOutResp.strict, true);
    assert.equal(reachOutResp.parameters.type, "object");

    const oaFreeOnly = openaiTools({ includePaid: false });
    const freeNames = new Set(oaFreeOnly.map((t) => t.function.name));
    assert.equal(freeNames.has("preview_companies"), true);
    assert.equal(freeNames.has("annotate_companies"), true);
    assert.equal(freeNames.has("list_playbooks"), true);
    assert.equal(freeNames.has("search_companies"), false);
    assert.equal(freeNames.has("find_owner"), false);

    // Anthropic Messages API input_schema format
    const claudeDefs = anthropicTools();
    assert.ok(claudeDefs.length >= 25);
    assert.ok(claudeDefs.every((t) => t.input_schema && t.input_schema.type === "object"));

    // Mutating returned schemas must not mutate frozen TOOL_SPECS
    claudeDefs[0].input_schema.properties.__mutated = { type: "string" };
    assert.equal(TOOL_SPECS[0].parameters.properties.__mutated, undefined);

    // Execute tools via dispatchToolCall, toolDefinitions, and vercelAiTools
    const dp = new Dealport({ apiKey: "dp_live_tools_js", baseUrl });

    const prevRes = await dispatchToolCall(dp, "preview_companies", '{"state":"OH","independent":true}');
    assert.equal(prevRes.matching_count, 1420);

    const recRes = await dispatchToolCall(dp, "get_record", { record_id: SAMPLE_UUID_1 });
    assert.equal(recRes.data.id, SAMPLE_UUID_1);

    const evRes = await dispatchToolCall(dp, "get_record_evidence", { record_id: SAMPLE_UUID_1 });
    assert.equal(evRes.data.evidence.length, 1);

    const bldgQuote = await dispatchToolCall(dp, "research_building_owners", { bbls: ["3012340056"] });
    assert.equal(bldgQuote.data.quoted_only, true);
    const bldgRun = await dispatchToolCall(dp, "research_building_owners", {
      bbls: ["3012340056"],
      confirm_max_usd: 0.05,
    });
    assert.equal(bldgRun.data.quoted_only, false);

    const defs = toolDefinitions(dp);
    assert.equal(defs.preview_companies.paid, false);
    assert.equal(defs.find_owner.paid, true);
    const ownerHit = await defs.find_owner.execute({ company_id: SAMPLE_UUID_1, person: "Martin Kowalski" });
    assert.equal(ownerHit.cost_usd, 0.09);

    // Vercel AI SDK jsonSchema() + tool() wrapper compatibility
    let schemaWrapCount = 0;
    let toolWrapCount = 0;
    const wrappedAiTools = vercelAiTools(dp, {
      includePaid: false,
      jsonSchema: (s) => {
        schemaWrapCount += 1;
        return { jsonSchema: s };
      },
      tool: (entry) => {
        toolWrapCount += 1;
        return { ...entry, wrapped: true };
      },
    });
    assert.ok(schemaWrapCount > 0);
    assert.equal(schemaWrapCount, toolWrapCount);
    assert.equal(wrappedAiTools.preview_companies.wrapped, true);
    assert.equal(wrappedAiTools.preview_companies.inputSchema.jsonSchema.type, "object");
    assert.equal(wrappedAiTools.find_owner, undefined);
    const aiBalance = await wrappedAiTools.account_balance.execute();
    assert.equal(aiBalance.data.available_usd, 4.75);
    assert.equal((await dispatchToolCall(dp, "balance", {})).data.available_usd, 4.75);

    // Market records preview, search, getMarketRecord & new 47-tool SDK methods + CLI records command
    const mktPrev = await dp.previewMarketRecords({ recordType: "filing", state: "oh", hasPrincipal: true });
    assert.equal(mktPrev.total_matching, 318);
    assert.equal(mktPrev.cost_usd, 0);
    const mktSearch = await dp.searchMarketRecords({ recordType: "filing", state: "OH", minAmountUsd: 100000 });
    assert.equal(mktSearch.data[0].id, "rec_fil_0123456789abcdef01234567");
    assert.equal(mktSearch.cost_usd, 0.01);
    const mktRec = await dp.getMarketRecord("rec_fil_0123456789abcdef01234567");
    assert.equal(mktRec.data.id, "rec_fil_0123456789abcdef01234567");

    assert.equal((await dispatchToolCall(dp, "preview_market_records", { record_type: "filing", state: "OH" })).total_matching, 318);
    assert.equal((await dispatchToolCall(dp, "search_market_records", { record_type: "filing", state: "OH" })).data.length, 1);
    assert.equal((await dispatchToolCall(dp, "lookup_property", { address: "412 Atlantic Ave", state: "NY", include_permits: true })).owner_name, "Atlantic Holdings LLC");
    assert.equal((await dispatchToolCall(dp, "resolve_llc_owner", { llc_name: "Atlantic Holdings LLC", state: "NY" })).person.name, "Elena Rostova");
    assert.equal((await dispatchToolCall(dp, "find_connection", { person_name: "Elena Rostova", my_x_handle: "@buyer_team" })).strength, "mutual_follow");
    assert.equal((await dispatchToolCall(dp, "scan_followers", { platform: "x", handle: "@hvac_weekly", limit: 100 })).leads_found, 6);
    assert.equal((await dispatchToolCall(dp, "add_to_project", { project_id: SAMPLE_UUID_2, company_ids: [SAMPLE_UUID_1] })).data.project_id, SAMPLE_UUID_2);
    assert.equal((await dispatchToolCall(dp, "save_project_search", { project_id: SAMPLE_UUID_2, weekly_quota: 35 })).data.weekly_quota, 35);
    assert.equal((await dispatchToolCall(dp, "get_annotations", { verdict: "priority" })).data.count, 1);
    assert.equal((await dispatchToolCall(dp, "toggle_watch_webhook", { webhook_id: "wh_1", active: true })).data.webhook.active, true);
    assert.equal((await dispatchToolCall(dp, "test_watch_webhook", { webhook_id: "wh_1" })).data.tested, "wh_1");
    assert.equal((await dispatchToolCall(dp, "set_record_stage", { company_id: SAMPLE_UUID_1, project_id: SAMPLE_UUID_2, stage: "meeting" })).stage, "meeting");
    assert.equal((await dispatchToolCall(dp, "log_touch", { record: SAMPLE_UUID_1, how: "call", said: "Spoke with owner" })).data.logged, true);
    assert.equal((await dispatchToolCall(dp, "correct_record_fact", { company_id: SAMPLE_UUID_1, fact: "owner_phone", right_value: "+16145550177" })).data.ok, true);
    assert.equal((await dispatchToolCall(dp, "flag_company_fact", { company_id: SAMPLE_UUID_1, flag_type: "wrong_contact", summary: "Updated main number" })).data.flag.status, "open");
    assert.equal((await dispatchToolCall(dp, "list_company_flags", { company_id: SAMPLE_UUID_1 })).data.count, 1);

    const recCliIo = createIoCapture();
    assert.equal(
      await runCli(["records", "--type", "filing", "--state", "OH", "--preview"], {
        env: { DP_API_KEY: "dp_live_tools_js", DP_API_URL: baseUrl },
        io: recCliIo,
      }),
      0,
    );
    assert.match(recCliIo.stdoutText(), /Matching market records: 318/);

    // Wave-5/6 v0.1.10 capabilities: LMM catalyst signal filters, 9 record_type families, companies CLI, and include_site
    assert.deepEqual(MARKET_RECORD_TYPES, [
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
    assert.equal(RECORD_TYPES, MARKET_RECORD_TYPES);

    const previewSpec = TOOL_SPECS.find((s) => s.name === "preview_companies");
    const searchSpec = TOOL_SPECS.find((s) => s.name === "search_companies");
    for (const spec of [previewSpec, searchSpec]) {
      assert.equal(spec.parameters.properties.exclude_franchises.type, "boolean");
      assert.equal(spec.parameters.properties.founded_before.type, "integer");
      assert.equal(spec.parameters.properties.signals.type, "array");
      assert.equal(spec.parameters.properties.signal_days.type, "integer");
    }
    const mktRecordSpec = TOOL_SPECS.find((s) => s.name === "search_market_records");
    assert.deepEqual(mktRecordSpec.parameters.properties.record_type.enum, [...MARKET_RECORD_TYPES]);
    const getRecordSpec = TOOL_SPECS.find((s) => s.name === "get_record");
    assert.equal(getRecordSpec.parameters.properties.include_site.type, "boolean");

    requests = [];
    const compPrevIo = createIoCapture();
    assert.equal(
      await runCli(
        [
          "companies",
          "--state",
          "OH",
          "--query",
          "commercial HVAC",
          "--exclude-franchises",
          "--founded-before",
          "2006",
          "--signals",
          "hiring_signal,news_signal",
          "--signal-days",
          "90",
          "--preview",
          "--json",
        ],
        { env: { DP_API_KEY: "dp_live_tools_js", DP_API_URL: baseUrl }, io: compPrevIo },
      ),
      0,
    );
    assert.equal(requests[0].pathname, "/api/v1/companies/preview");
    assert.equal(requests[0].body.state, "OH");
    assert.equal(requests[0].body.q, "commercial HVAC");
    assert.equal(requests[0].body.exclude_franchises, true);
    assert.equal(requests[0].body.founded_before, "2006");
    assert.deepEqual(requests[0].body.signals, ["hiring_signal", "news_signal"]);
    assert.equal(requests[0].body.signal_days, "90");

    const compSearchIo = createIoCapture();
    assert.equal(
      await runCli(
        ["companies", "--state", "OH", "--query", "Buckeye", "--exclude-franchises", "--founded-before", "2006", "--json"],
        { env: { DP_API_KEY: "dp_live_tools_js", DP_API_URL: baseUrl }, io: compSearchIo },
      ),
      0,
    );
    assert.equal(requests[1].pathname, "/api/v1/companies");
    assert.equal(requests[1].query.q, "Buckeye");
    assert.equal(requests[1].query.exclude_franchises, "1");
    assert.equal(requests[1].query.founded_before, "2006");

    const hiringCliIo = createIoCapture();
    assert.equal(
      await runCli(["records", "--type", "hiring_signal", "--state", "OH", "--json"], {
        env: { DP_API_KEY: "dp_live_tools_js", DP_API_URL: baseUrl },
        io: hiringCliIo,
      }),
      0,
    );
    assert.equal(JSON.parse(hiringCliIo.stdoutText()).data[0].record_type, "hiring_signal");

    const newsCliIo = createIoCapture();
    assert.equal(
      await runCli(["records", "--type", "news_signal", "--state", "OH", "--json"], {
        env: { DP_API_KEY: "dp_live_tools_js", DP_API_URL: baseUrl },
        io: newsCliIo,
      }),
      0,
    );
    assert.equal(JSON.parse(newsCliIo.stdoutText()).data[0].record_type, "news_signal");

    const badTypeIo = createIoCapture();
    assert.equal(
      await runCli(["records", "--type", "invalid_family", "--state", "OH"], {
        env: { DP_API_KEY: "dp_live_tools_js", DP_API_URL: baseUrl },
        io: badTypeIo,
      }),
      1,
    );
    assert.match(badTypeIo.stderrText(), /hiring_signal, news_signal/);

    const siteCliIo = createIoCapture();
    assert.equal(
      await runCli(["get-record", SAMPLE_UUID_1, "--include-site", "--json"], {
        env: { DP_API_KEY: "dp_live_tools_js", DP_API_URL: baseUrl },
        io: siteCliIo,
      }),
      0,
    );
    assert.equal(requests.at(-1).query.include_site, "1");
    assert.equal(JSON.parse(siteCliIo.stdoutText()).data.site.fema_flood_zone, "X");

    const toolSiteRes = await dispatchToolCall(dp, "get_record", { id: SAMPLE_UUID_1, include_site: true });
    assert.equal(toolSiteRes.data.site.elevation_m, 245);

    await assert.rejects(() => dispatchToolCall(dp, "nonexistent_tool", {}), /Unknown Dealport tool/);
  });

  it("validates version lockstep, multi-host plugin marketplaces, DSH bundle, Agent Skills, and OpenAPI 3.1 manifests", async () => {
    const parseFrontmatter = (relPath) => {
      const raw = readFileSync(join(REPO_ROOT, relPath), "utf8");
      const match = /^---\n([\s\S]*?)\n---\n/.exec(raw);
      assert.ok(match, `${relPath} must open with YAML frontmatter`);
      const out = {};
      for (const line of match[1].trim().split("\n")) {
        const idx = line.indexOf(":");
        assert.ok(idx > 0, `Invalid frontmatter line in ${relPath}: ${line}`);
        out[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
      }
      return { frontmatter: out, raw };
    };

    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8"));
    assert.equal(pkg.name, "dealport");
    assert.equal(pkg.version, "0.1.10");
    assert.equal(VERSION, pkg.version);
    assert.equal(pkg.type, "module");
    assert.equal(pkg.dependencies, undefined);
    assert.equal(pkg.devDependencies, undefined);
    assert.equal(pkg.scripts?.prepare, undefined);
    for (const requiredEntry of ["bin", "src", "skills", "dsh", "openapi", "server.json", "README.md", "LICENSE"]) {
      assert.ok(pkg.files.includes(requiredEntry), `package.json files missing ${requiredEntry}`);
    }
    for (const rel of pkg.files) {
      assert.equal(existsSync(join(REPO_ROOT, rel)), true, `package.json files entry missing on disk: ${rel}`);
    }

    // CLI --version must track package.json version
    const verIo = createIoCapture();
    assert.equal(await runCli(["--version"], { env: {}, io: verIo }), 0);
    assert.equal(verIo.stdoutText().trim(), pkg.version);

    // MCP Registry server.json
    const serverJson = JSON.parse(readFileSync(join(REPO_ROOT, "server.json"), "utf8"));
    assert.equal(serverJson.name, "com.dealport/dealport");
    assert.equal(serverJson.version, pkg.version);
    assert.ok(serverJson.description.length <= 100);
    assert.deepEqual(serverJson.remotes, [{ type: "streamable-http", url: MCP_SERVER_URL }]);
    assert.equal(existsSync(join(REPO_ROOT, ".github", "workflows", "mcp-registry.yml")), true);

    // LobeHub Marketplace manifest (lhm.plugin.json) & Python SDK pyproject.toml version lockstep
    const lhmManifest = JSON.parse(readFileSync(join(REPO_ROOT, "lhm.plugin.json"), "utf8"));
    assert.equal(lhmManifest.identifier, "rkmasiello-dealport");
    assert.equal(lhmManifest.name, "Dealport");
    assert.equal(lhmManifest.version, pkg.version);
    assert.equal(lhmManifest.cloudEndpoint, MCP_SERVER_URL);
    assert.ok(Array.isArray(lhmManifest.tools) && lhmManifest.tools.length >= 15);
    assert.ok(Array.isArray(lhmManifest.prompts) && lhmManifest.prompts.length >= 1);
    assert.ok(Array.isArray(lhmManifest.resources) && lhmManifest.resources.length >= 1);

    const pyprojectToml = readFileSync(join(REPO_ROOT, "python", "pyproject.toml"), "utf8");
    assert.match(pyprojectToml, new RegExp(`^version\\s*=\\s*"${pkg.version.replaceAll(".", "\\.")}"`, "m"));
    const pyInit = readFileSync(join(REPO_ROOT, "python", "src", "dealport", "__init__.py"), "utf8");
    assert.ok(pyInit.includes(`__version__ = "${pkg.version}"`));
    const pyCli = readFileSync(join(REPO_ROOT, "python", "src", "dealport", "cli.py"), "utf8");
    assert.ok(pyCli.includes(`VERSION = "${pkg.version}"`));
    const pyClient = readFileSync(join(REPO_ROOT, "python", "src", "dealport", "client.py"), "utf8");
    assert.ok(pyClient.includes(`SDK_VERSION = "${pkg.version}"`));
    assert.equal(existsSync(join(REPO_ROOT, ".github", "workflows", "npm-publish.yml")), true);

    // Every manifest version stays in lockstep with package.json
    for (const manifestRel of [
      "plugins/dealport/.claude-plugin/plugin.json",
      "plugins/dealport/.cursor-plugin/plugin.json",
      "plugins/dealport-claude/.claude-plugin/plugin.json",
      "plugin/.codex-plugin/plugin.json",
      "plugins/copilot/plugin.json",
    ]) {
      const manifest = JSON.parse(readFileSync(join(REPO_ROOT, manifestRel), "utf8"));
      assert.equal(manifest.name, "dealport", `${manifestRel} name must be dealport`);
      assert.equal(manifest.version, pkg.version, `${manifestRel} version drifted from package.json`);
    }

    // Bare skill & skills.sh
    const skillsSh = JSON.parse(readFileSync(join(REPO_ROOT, "skills.sh.json"), "utf8"));
    assert.ok(skillsSh.groupings[0].skills.includes("dealport"));
    for (const stampedSkillRel of [
      "skills/dealport/SKILL.md",
      "plugins/dealport/skills/dealport/SKILL.md",
      "plugins/copilot/skills/dealport/SKILL.md",
    ]) {
      const { frontmatter } = parseFrontmatter(stampedSkillRel);
      assert.equal(frontmatter.name, "dealport");
      assert.equal(frontmatter.version, pkg.version, `${stampedSkillRel} frontmatter version drifted`);
      assert.ok(frontmatter.description.length >= 40);
    }

    // Separated watch webhook tools must be documented in every skill variant
    const requiredWebhookTools = [
      "list_watch_webhooks",
      "create_watch_webhook",
      "toggle_watch_webhook",
      "test_watch_webhook",
      "delete_watch_webhook",
    ];
    for (const skillRel of [
      "skills/dealport/SKILL.md",
      "plugins/dealport/skills/dealport/SKILL.md",
      "plugins/dealport-claude/skills/dealport/SKILL.md",
      "plugin/skills/dealport/SKILL.md",
      "plugins/copilot/skills/dealport/SKILL.md",
      "dsh/skills/dealport/SKILL.md",
    ]) {
      const { frontmatter, raw } = parseFrontmatter(skillRel);
      assert.equal(frontmatter.name, "dealport");
      for (const toolName of requiredWebhookTools) {
        assert.equal(raw.includes(toolName), true, `${skillRel} missing webhook tool ${toolName}`);
      }
    }

    // Claude Code & Cursor marketplaces -> ./plugins/dealport (never repo root)
    assert.equal(existsSync(join(REPO_ROOT, ".claude-plugin", "plugin.json")), false);
    assert.equal(existsSync(join(REPO_ROOT, ".cursor-plugin", "plugin.json")), false);
    assert.equal(existsSync(join(REPO_ROOT, "mcp.json")), false);

    const claudeMarket = JSON.parse(readFileSync(join(REPO_ROOT, ".claude-plugin", "marketplace.json"), "utf8"));
    assert.equal(claudeMarket.name, "dealport");
    assert.equal(claudeMarket.plugins.length, 1);
    assert.equal(claudeMarket.plugins[0].name, "dealport");
    assert.equal(claudeMarket.plugins[0].source, "./plugins/dealport");

    const claudePlugin = JSON.parse(
      readFileSync(join(REPO_ROOT, "plugins", "dealport", ".claude-plugin", "plugin.json"), "utf8"),
    );
    assert.deepEqual(claudePlugin.mcpServers, {
      dealport: { type: "http", url: MCP_SERVER_URL },
    });
    assert.equal(
      existsSync(join(REPO_ROOT, "plugins", "dealport", claudePlugin.icon.replace(/^\.\//, ""))),
      true,
    );

    const cursorMarket = JSON.parse(readFileSync(join(REPO_ROOT, ".cursor-plugin", "marketplace.json"), "utf8"));
    assert.equal(cursorMarket.name, "dealport");
    assert.equal(cursorMarket.description, undefined);
    assert.equal(cursorMarket.metadata.version, pkg.version);
    assert.ok(cursorMarket.metadata.description);
    assert.equal(cursorMarket.plugins[0].source, "./plugins/dealport");

    const cursorPlugin = JSON.parse(
      readFileSync(join(REPO_ROOT, "plugins", "dealport", ".cursor-plugin", "plugin.json"), "utf8"),
    );
    assert.equal(cursorPlugin.logo, "assets/logo.svg");
    assert.equal(existsSync(join(REPO_ROOT, "plugins", "dealport", cursorPlugin.logo)), true);
    assert.equal(cursorPlugin.skills, "./skills/");
    assert.equal(cursorPlugin.mcpServers, "./mcp.json");
    const cursorMcp = JSON.parse(readFileSync(join(REPO_ROOT, "plugins", "dealport", "mcp.json"), "utf8"));
    assert.deepEqual(cursorMcp, { mcpServers: { dealport: { url: MCP_SERVER_URL } } });

    // Anthropic Official Plugin Directory bundle (plugins/dealport-claude): isolated & connector-only
    for (const marketRel of [
      ".claude-plugin/marketplace.json",
      ".cursor-plugin/marketplace.json",
      ".github/plugin/marketplace.json",
      ".agents/plugins/marketplace.json",
    ]) {
      const m = JSON.parse(readFileSync(join(REPO_ROOT, marketRel), "utf8"));
      const sources = m.plugins.map((p) => (typeof p.source === "string" ? p.source : p.source?.path));
      assert.equal(sources.includes("./plugins/dealport-claude"), false, `${marketRel} must not list dealport-claude`);
    }
    const claudeDirRoot = join(REPO_ROOT, "plugins", "dealport-claude");
    assert.equal(existsSync(join(claudeDirRoot, "mcp.json")), false);
    assert.equal(existsSync(join(claudeDirRoot, ".mcp.json")), false);
    const claudeDirManifest = JSON.parse(
      readFileSync(join(claudeDirRoot, ".claude-plugin", "plugin.json"), "utf8"),
    );
    assert.deepEqual(claudeDirManifest.mcpServers, {
      dealport: { type: "http", url: `${MCP_SERVER_URL}?oauth=1` },
    });
    for (const urlKey of ["documentationUrl", "supportUrl", "privacyPolicyUrl", "termsOfServiceUrl"]) {
      assert.match(claudeDirManifest[urlKey], /^https:\/\//);
    }
    const claudeDirReadme = readFileSync(join(claudeDirRoot, "README.md"), "utf8");
    assert.ok(claudeDirReadme.trim().split(/\s+/).length >= 40);
    const claudeDirSkill = readFileSync(join(claudeDirRoot, "skills", "dealport", "SKILL.md"), "utf8");
    for (const bannedPhrase of [
      "install.sh",
      "curl ",
      "| sh",
      "npx ",
      "uvx ",
      "pip install",
      "llms.txt",
      ".well-known",
      "/plugin install",
      ".env",
    ]) {
      assert.equal(
        claudeDirSkill.toLowerCase().includes(bannedPhrase.toLowerCase()),
        false,
        `plugins/dealport-claude SKILL.md must not include "${bannedPhrase}"`,
      );
    }
    for (const requiredTool of [
      "search_companies",
      "get_record",
      "find_owner",
      "research_company",
      "avery_reach_out",
      "avery_accept_intro",
      "delete_watch_webhook",
      "remove_blocklist",
    ]) {
      assert.equal(claudeDirSkill.includes(requiredTool), true, `Missing ${requiredTool} in dealport-claude skill`);
    }

    // Codex / ChatGPT plugin (.agents/plugins/marketplace.json + plugin/)
    const codexMarket = JSON.parse(readFileSync(join(REPO_ROOT, ".agents", "plugins", "marketplace.json"), "utf8"));
    assert.equal(codexMarket.plugins[0].name, "dealport");
    assert.deepEqual(codexMarket.plugins[0].source, { source: "local", path: "./plugin" });
    assert.deepEqual(codexMarket.plugins[0].policy, { installation: "AVAILABLE", authentication: "ON_INSTALL" });

    const codexManifest = JSON.parse(readFileSync(join(REPO_ROOT, "plugin", ".codex-plugin", "plugin.json"), "utf8"));
    assert.ok(codexManifest.interface.shortDescription.length <= 30);
    assert.ok(codexManifest.interface.defaultPrompt.length >= 1 && codexManifest.interface.defaultPrompt.length <= 3);
    for (const relPath of [
      codexManifest.skills,
      codexManifest.mcpServers,
      codexManifest.interface.composerIcon,
      codexManifest.interface.logo,
    ]) {
      assert.ok(relPath.startsWith("./"));
      assert.equal(existsSync(join(REPO_ROOT, "plugin", relPath.slice(2))), true, `Missing Codex path ${relPath}`);
    }
    const codexMcp = JSON.parse(readFileSync(join(REPO_ROOT, "plugin", ".mcp.json"), "utf8"));
    assert.deepEqual(codexMcp, { mcpServers: { dealport: { url: MCP_SERVER_URL } } });
    const codexSkill = readFileSync(join(REPO_ROOT, "plugin", "skills", "dealport", "SKILL.md"), "utf8");
    for (const bannedPhrase of ["install.sh", "curl ", "| sh", "npx "]) {
      assert.equal(codexSkill.toLowerCase().includes(bannedPhrase), false, `Codex skill forbids "${bannedPhrase}"`);
    }

    // GitHub Copilot CLI plugin (Agent Plugins 1.0.0)
    const copilotMarket = JSON.parse(readFileSync(join(REPO_ROOT, ".github", "plugin", "marketplace.json"), "utf8"));
    assert.equal(copilotMarket.name, "dealport");
    assert.equal(copilotMarket.plugins[0].source, "./plugins/copilot");
    const copilotPlugin = JSON.parse(readFileSync(join(REPO_ROOT, "plugins", "copilot", "plugin.json"), "utf8"));
    assert.equal(copilotPlugin.$schema, "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json");
    const allowedCopilotKeys = new Set([
      "$schema",
      "name",
      "version",
      "description",
      "author",
      "homepage",
      "repository",
      "license",
      "keywords",
      "extensions",
    ]);
    for (const key of Object.keys(copilotPlugin)) {
      assert.equal(allowedCopilotKeys.has(key), true, `Disallowed Copilot plugin.json key: ${key}`);
    }
    assert.ok(copilotPlugin.keywords.every((k) => k === k.toLowerCase() && !k.includes(" ")));
    const copilotMcp = JSON.parse(readFileSync(join(REPO_ROOT, "plugins", "copilot", "mcp.json"), "utf8"));
    assert.deepEqual(copilotMcp, {
      $schema: "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
      mcpServers: { dealport: { type: "streamable-http", url: MCP_SERVER_URL } },
    });

    // DeepSeek Harness (dsh) bundle & provider execution
    assert.equal(pkg.dsh?.bundle?.patch, "./dsh/cordis.patch.yml");
    assert.equal(pkg.exports["./dsh"]?.default, "./dsh/index.js");
    const dshPatch = readFileSync(join(REPO_ROOT, "dsh", "cordis.patch.yml"), "utf8");
    assert.match(dshPatch, /name:\s+dealport\/dsh/);
    assert.match(dshPatch, /@deepseek-ai\/dsh-mcp-client/);
    assert.equal(dshPatch.includes("disabled: !!js (process.env.DP_API_KEY ?? '') === ''"), true);
    assert.equal(dshPatch.includes("!!js !"), false, "YAML !!js expression must never start with !");
    assert.equal(dshPatch.includes(MCP_SERVER_URL), true);
    assert.equal(dshPatch.includes("Bearer ${process.env.DP_API_KEY}"), true);

    const dshEntrySource = readFileSync(join(REPO_ROOT, "dsh", "index.js"), "utf8");
    assert.equal(dshEntrySource.includes("@deepseek-ai/"), false);
    const dshModule = await import("../dsh/index.js");
    assert.equal(dshModule.name, "dealport-skill");
    assert.deepEqual(dshModule.inject, ["skills"]);
    let registeredProviderFactory = null;
    dshModule.apply({
      skills: {
        registerProvider: (fn) => {
          registeredProviderFactory = fn;
        },
      },
    });
    assert.equal(typeof registeredProviderFactory, "function");
    const dshProvider = registeredProviderFactory();
    const listedSkills = await dshProvider.list();
    assert.equal(listedSkills.length, 1);
    assert.equal(listedSkills[0].name, "dealport");
    assert.equal(listedSkills[0].source, "bundled");
    const loadedSkill = await dshProvider.get(listedSkills[0]);
    assert.equal(loadedSkill?.name, "dealport");
    assert.ok(loadedSkill?.content.includes("mcp__dealport__preview_companies"));

    // OpenAPI 3.1 manifest
    const openapi = JSON.parse(readFileSync(join(REPO_ROOT, "openapi", "openapi.json"), "utf8"));
    assert.equal(openapi.openapi, "3.1.0");
    assert.equal(openapi.info.version, pkg.version);
    assert.equal(openapi.servers[0].url, "https://app.dealport.com/api/v1");
    assert.ok(openapi.paths["/balance"]);
    assert.ok(openapi.paths["/companies/preview"]);
    assert.ok(openapi.paths["/records"]);
    assert.ok(openapi.paths["/records/{id}"]);
    assert.ok(openapi.paths["/properties/lookup"]);
    assert.ok(openapi.paths["/owners/resolve"]);
    assert.ok(openapi.paths["/connections"]);
    assert.ok(openapi.paths["/followers/scan"]);
    assert.ok(openapi.paths["/owners"]);
    assert.ok(openapi.paths["/playbooks"]);
    assert.ok(openapi.paths["/projects"]);
    assert.ok(openapi.paths["/projects/{projectId}/source"]);
    assert.ok(openapi.paths["/projects/{projectId}/runs"]);
    assert.ok(openapi.paths["/projects/{projectId}/runs/{batchId}"]);
    assert.ok(openapi.paths["/avery"]);
    assert.ok(openapi.paths["/onboarding/report"]);
  });

  it("supports one-prompt connect (--api-key-stdin) and doctor --proof without echoing secrets", async () => {
    const tempHome = mkdtempSync(join(tmpdir(), "dp-cli-onb-"));
    try {
      mkdirSync(join(tempHome, ".codex"), { recursive: true });
      writeFileSync(join(tempHome, ".claude.json"), JSON.stringify({ theme: "dark" }), { mode: 0o644 });
      const reports = [];
      const mockFetch = async (url, init) => {
        const u = String(url);
        if (u.endsWith("/.well-known/skills/dealport/SKILL.md")) {
          return new Response("---\nname: dealport\n---\n# Dealport\n", { status: 200 });
        }
        if (u.endsWith("/api/v1/onboarding/report")) {
          reports.push(JSON.parse(String(init?.body ?? "{}")));
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        if (u.endsWith("/api/v1/balance")) {
          return new Response(
            JSON.stringify({ ok: true, data: { available_usd: 5, billing_url: "https://app.dealport.com/settings/billing" } }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (u.endsWith("/api/v1/companies/preview")) {
          return new Response(
            JSON.stringify({
              ok: true,
              matching_count: 1420,
              matching_count_more: false,
              sample: [{ id: "11111111-1111-4111-8111-111111111111", name: "Apex HVAC LLC", city: "Columbus", state: "OH" }],
              board_url: "https://app.dealport.com/companies/find?state=OH&naics=238220",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response("{}", { status: 404 });
      };

      const secret = "dp_live_testOnePromptOnboardingSecretKey123";
      const out1 = [];
      const err1 = [];
      const { Readable } = await import("node:stream");
      const stdinStream = Readable.from([`${secret}\n`]);
      stdinStream.isTTY = false;

      const code1 = await runCli(
        [
          "connect",
          "--all",
          "--api-key-stdin",
          "--attempt-id",
          "onb_test_attempt_123456",
          "--token-id",
          "tok_test_token_1234567890",
        ],
        {
          env: { HOME: tempHome },
          configDir: join(tempHome, ".config", "dealport"),
          fetch: mockFetch,
          stdin: stdinStream,
          io: { stdout: (s) => out1.push(s), stderr: (s) => err1.push(s) },
        },
      );
      assert.equal(code1, 0);
      assert.equal([...out1, ...err1].join("\n").includes(secret), false);
      assert.equal(statSync(join(tempHome, ".claude.json")).mode & 0o777, 0o600);

      const out2 = [];
      const code2 = await runCli(
        ["doctor", "--proof", "--attempt-id", "onb_test_attempt_123456", "--token-id", "tok_test_token_1234567890"],
        {
          env: { HOME: tempHome },
          configDir: join(tempHome, ".config", "dealport"),
          fetch: mockFetch,
          io: { stdout: (s) => out2.push(s), stderr: () => {} },
        },
      );
      assert.equal(code2, 0);
      assert.equal(out2.join("\n").includes("Apex HVAC LLC (Columbus, OH)"), true);
      assert.deepEqual(reports.map((r) => r.stage), ["configured", "proof_passed"]);
    } finally {
      rmSync(tempHome, { recursive: true, force: true });
    }
  });

  it("enforces Dealport V4 vocabulary invariants across every file in the repository", () => {
    const walkFiles = (dir) => {
      const entries = readdirSync(dir, { withFileTypes: true });
      const files = [];
      for (const entry of entries) {
        if (
          entry.name === ".git" ||
          entry.name === "node_modules" ||
          entry.name === "__pycache__" ||
          entry.name === ".pytest_cache" ||
          entry.name === ".hypothesis" ||
          entry.name === "dist" ||
          entry.name === "build" ||
          entry.name.endsWith(".egg-info")
        ) {
          continue;
        }
        const full = join(dir, entry.name);
        if (entry.isDirectory()) files.push(...walkFiles(full));
        else if (!entry.name.endsWith(".pyc")) files.push(full);
      }
      return files;
    };

    // Assemble forbidden patterns dynamically so this test file itself contains zero literal retired strings.
    const caseSensitiveForbidden = [
      ["Deal", "Port"].join(""),
      "\u2014",
    ];
    const caseInsensitiveForbidden = [
      ["\\bcred", "its?\\b"].join(""),
      ["\\bwal", "lets?\\b"].join(""),
      ["\\bwater", "falls?\\b"].join(""),
      ["\\bwatch", "lists?\\b"].join(""),
      ["\\binstan", "tly\\b"].join(""),
      ["\\binbox", "kit\\b"].join(""),
      ["\\bsc", "out\\b"].join(""),
      ["\\bpel", "ham\\b"].join(""),
      ["\\bfounding\\s+part", "ner\\b"].join(""),
      ["\\byour\\s+(?:personal\\s+)?ai\\s+ag", "ent\\b"].join(""),
      ["\\bsales\\s+b", "ot\\b"].join(""),
      ["\\bguaran", "tee(?:d|s)?\\b"].join(""),
      ["\\$3,", "500"].join(""),
      ["\\$6,", "000"].join(""),
      ["\\$10,", "000"].join(""),
      ["\\brocket", "reach\\b"].join(""),
      ["\\bapol", "lo\\b"].join(""),
      ["\\btracer", "fy\\b"].join(""),
      ["\\bbatch", "data\\b"].join(""),
      ["\\bmolt", "sets\\b"].join(""),
      ["\\bbounce", "ban\\b"].join(""),
      ["\\bcontact", "out\\b"].join(""),
      ["\\bpeople\\s+data\\s+la", "bs\\b"].join(""),
      ["\\bquick", "enrich\\b"].join(""),
      ["\\btry", "kitt\\b"].join(""),
      ["\\btom", "ba\\b"].join(""),
      ["\\bfindy", "mail\\b"].join(""),
      ["\\bdrop", "leads\\b"].join(""),
      ["\\blima", "data\\b"].join(""),
      ["\\bdata", "gma\\b"].join(""),
      ["with", "dealport/dealport"].join(""),
      ["/settings/", "api\\b"].join(""),
      ["/settings/", "connections\\b"].join(""),
      ["avery_", "try"].join(""),
      ["\\$0\\.", "25"].join(""),
      ["0\\.", "25"].join(""),
    ].map((pat) => new RegExp(pat, "i"));

    const compatAliasWord = new RegExp(["\\bdoss", "iers?\\b"].join(""), "i");
    const allowedCompatFiles = new Set(["src/cli.mjs", "test/dealport.test.mjs"]);

    const allFiles = walkFiles(REPO_ROOT);
    assert.ok(allFiles.length >= 25, "Expected all repository files to be scanned");

    for (const filePath of allFiles) {
      const rel = relative(REPO_ROOT, filePath).replaceAll("\\", "/");
      if (rel.endsWith(".png")) {
        const buf = readFileSync(filePath);
        assert.deepEqual([...buf.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], `Invalid PNG header in ${rel}`);
        continue;
      }
      const content = readFileSync(filePath, "utf8");

      for (const exact of caseSensitiveForbidden) {
        assert.equal(
          content.includes(exact),
          false,
          `Forbidden sequence "${exact === "\u2014" ? "em-dash" : exact}" found in ${rel}`,
        );
      }

      for (const regex of caseInsensitiveForbidden) {
        assert.equal(
          regex.test(content),
          false,
          `Forbidden retired V4 term (${regex}) found in ${rel}`,
        );
      }

      if (!allowedCompatFiles.has(rel)) {
        assert.equal(
          compatAliasWord.test(content),
          false,
          `Retired noun (${compatAliasWord}) must not appear in public docs/types/skills (${rel})`,
        );
      }
    }
  });
});
