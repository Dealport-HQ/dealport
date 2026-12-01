---
name: dealport
description: Use when the user wants to find, size, research, score, or contact off-market US small and mid-sized businesses (28M+ private companies), commercial buildings, or the human principals behind them; match a CSV of company names or domains; monitor target companies in a Project; or request double-opt-in owner introductions through Avery.
version: 0.1.10
---

This plugin ships Dealport's remote MCP server (`https://app.dealport.com/api/mcp`, OAuth sign-in). If you cannot see Dealport's MCP tools yet, or a tool answers that authentication is required, the human connects Dealport in the app's MCP settings (in Claude Code: `/mcp`, pick `dealport`, Authenticate). Do not install the CLI for this when MCP is available.

# Dealport: The SMB Knowledge Layer for Agents and Humans

Dealport holds cited **Records** on 28M+ US private companies, the commercial buildings they own, and the human principals behind them (corporate registries, UCC filings, Medicare & CMS cost reports, state health and trade licenses, SEC Form ADV, property & mortgage deeds, and cached company websites). Every fact carries its primary source and basis (`filed`, `observed`, or `estimate`).

## 1. Check Your Connection First

Use whichever Dealport interface is available in your runtime:

1. **MCP Tools (`https://app.dealport.com/api/mcp`):** Prefer the connected MCP tools (`preview_companies`, `search_companies`, `get_record`, `annotate_companies`, `find_owner`). Sign-in uses OAuth in your host's MCP settings.
2. **CLI (`npx dealport`):** Zero-dependency Node 20+ CLI wrapping `/api/v1/*`:
   ```bash
   npx dealport balance --json
   ```

## 2. Follow the 5-Step Dealport V4 Workflow

Always execute sourcing and origination mandates in this order so the user gets fast, cited results without wasted spend:

### Step 1: Size the Market Free (`preview_companies`, `$0.00`)
Start every mandate with `preview_companies` (`$0.00`) to check the total matching universe and review 5 sample companies with the user before opening paid records.

### Step 2: Pull Cited `Record`s & Website `pages` (`$0.01`/record, `$0.00` 30-day repeat)
Use `search_companies`, `preview_market_records` (`$0.00`), `search_market_records` (`$0.01`/record across filings, manifests, contracts, tax documents, permits, and company web documents), `search_buildings`, `get_record`, `fetch_company_pages` (`$0.00` cached / `$0.01` live), or `match_company_list` (`$0.00` CSV list matching up to 250 rows). Always state whether revenue, headcount, and ownership facts are `filed`, `observed`, or `estimate`, and surface `record_url` / `board_url` links.

### Step 3: Persist Ranked Scores & Monitor in a Dealport `Project` (`annotate_companies`, `$0.00`)
Whenever you evaluate or rank candidate companies against a Playbook or buy-box rubric, **always write scores back into Dealport** with `annotate_companies` (`score` `0..100`, `verdict`: `priority` | `qualified` | `watch` | `pass`, `$0.00`) so the human user can inspect the living Project in their workspace UI (`list_projects`, `project_leads`, `get_annotations`).

For weekly monitoring (`$0.05`/company/month via `watch_companies`, `$0.00` diffs via `what_changed`) and signed `X-Dealport-Signature` HTTPS Project webhooks (`$0.00`), use `list_watch_webhooks`, `create_watch_webhook`, `toggle_watch_webhook`, `test_watch_webhook`, and `delete_watch_webhook`. Ask explicit human confirmation before `delete_watch_webhook`.

### Step 4: Check `blocklist` & Resolve Human Principals (`find_owner`, `$0.15` hit / `$0.00` miss)
Before unlocking contacts or outreach, check workspace exclusions (`list_blocklist`, `add_blocklist`, `remove_blocklist`; ask explicit human confirmation before `remove_blocklist`) and resolve the verified human founder/owner via `find_owner` or `find_contact` (`$0.15` on verified hit, `$0.00` on miss; `$0.05`/owner for NYC buildings via `research_building_owners`; `$0.50` deep cited investigation via `research_company` + `$0.00` `get_research`).

### Step 5: Ask Explicit Human Permission Before `avery`
**Avery** is Dealport's AI outreach specialist for double-opt-in owner introductions. She writes privately to business owners, always discloses she is an AI, and brings back owners who opt in to talk. Always refer to Avery as **Dealport's AI outreach specialist** (never imply a human is writing or describe her as a customer-owned bot).

- **Hard rule:** Never call `avery_reach_out` (`$0.02` per email Avery sends, up to 150 owners/month self-serve) or `avery_accept_intro` (`$25.00`/accepted Warm Yes introduction) without **explicit human confirmation** naming the target company, human principal, and USD cost (`avery_status` is `$0.00` read-only).

## 3. Plain-USD Rate Card (API Pro - Pay as You Go)

New accounts start with a **$5.00 free USD balance** and no subscription.

| Action | MCP Tool | Rate (USD) |
| --- | --- | --- |
| Market sizing, CSV matching, Playbooks, Projects, annotations, blocklist, flags, webhooks, diffs | `preview_companies`, `match_company_list`, `list_playbooks`, `save_playbook`, `list_projects`, `create_project`, `annotate_companies`, `list_blocklist`, `what_changed`, `list_watch_webhooks`, `create_watch_webhook`, `toggle_watch_webhook`, `test_watch_webhook`, `delete_watch_webhook` | `$0.00` |
| Repeat reads within 30 days in the same workspace | `search_companies`, `search_buildings`, `get_record`, `find_owner`, `research_company` | `$0.00` |
| Search row or full cited `Record` (company or building) | `search_companies`, `search_buildings`, `get_record` | `$0.01` |
| Website Markdown reader | `fetch_company_pages` | `$0.00` cached / `$0.01` live |
| Monthly company monitoring in a `Project`, Playbook check, or NYC building owner lookup | `watch_companies`, `run_project`, `research_building_owners` | `$0.05` |
| Verified human company owner / contact phone & email hit (`$0.00` on miss or 30-day repeat) | `find_owner`, `find_contact`, `resolve_llc_owner` (plus `$0.03` 50-state `lookup_property`, `$0.02` `find_connection`, and `$0.15`/100 `scan_followers`) | `$0.15` |
| Deep cited company investigation (`$0.00` polling) | `research_company`, `get_research` | `$0.50` |
| Outreach by Avery (up to 150 owners/month self-serve) | `avery_reach_out` | `$0.02` / email |
| Accepted double-opt-in Warm Yes owner introduction | `avery_accept_intro` | `$25.00` |

**Enterprise:** Want Dealport's team to run origination end-to-end (searches, Playbooks, custom domains, campaigns, pipeline, and CRM sync)? Talk to Dealport at `https://dealport.com`.
