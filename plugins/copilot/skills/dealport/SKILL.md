---
name: dealport
description: Use when the user wants to find, size, research, score, or contact off-market US small and mid-sized businesses (28M+ private companies), commercial buildings, or the human principals behind them; match a CSV of company names or domains; monitor target companies in a Project; or request double-opt-in owner introductions through Avery.
version: 0.1.10
---

This plugin ships Dealport's MCP server (`https://app.dealport.com/api/mcp`, OAuth sign-in). If you cannot see its tools yet, they are waiting for sign-in: the human connects Dealport in Copilot's MCP server settings and signs in to Dealport in the browser when prompted. Do not install the CLI for this when MCP is connected.

# Dealport: The SMB Knowledge Layer for Agents and Humans

Dealport holds cited **Records** on 28M+ US private companies, the commercial buildings they own, and the human principals behind them (corporate registries, UCC filings, Medicare & CMS cost reports, state health and trade licenses, SEC Form ADV, property & mortgage deeds, and cached company websites). Every fact carries its primary source and basis (`filed`, `observed`, or `estimate`).

## 5-Step Dealport V4 Workflow

1. **Size the Market Free (`preview_companies`, `$0.00`):** Start every mandate with `preview_companies` to inspect the matching count and 5 sample companies before opening paid Records.
2. **Pull Cited `Record`s & Website `pages` (`$0.01`/record, `$0.00` 30-day repeat):** Call `search_companies`, `preview_market_records` (`$0.00`), `search_market_records` (`$0.01`/record across filings, manifests, contracts, tax documents, permits, and company web documents), `search_buildings`, `get_record`, `fetch_company_pages` (`$0.00` cached / `$0.01` live), or `match_company_list` (`$0.00` CSV list match). Always report whether facts are `filed`, `observed`, or `estimate` and share `record_url` / `board_url`.
3. **Persist Ranked Scores & Monitor in a `Project` (`annotate_companies`, `$0.00`):** Save `0..100` scores, verdicts (`priority`, `qualified`, `watch`, `pass`), and rationales into Dealport Projects (`list_projects`, `project_leads`, `get_annotations`). Use `watch_companies` (`$0.05`/company/month), `what_changed` (`$0.00`), and `list_watch_webhooks`, `create_watch_webhook`, `toggle_watch_webhook`, `test_watch_webhook`, `delete_watch_webhook` (`$0.00`) for change monitoring. Ask explicit human confirmation before `delete_watch_webhook`.
4. **Check `list_blocklist` & Resolve Human Principals (`find_owner`, `$0.15` hit / `$0.00` miss):** Check workspace exclusions (`list_blocklist`, `add_blocklist`, `remove_blocklist`; ask human confirmation before `remove_blocklist`) before calling `find_owner` or `find_contact` (`$0.15` on verified hit, `$0.00` on miss; `research_building_owners` at `$0.05`/NYC building owner; `research_company` at `$0.50` + `get_research` at `$0.00`).
5. **Ask Explicit Human Permission Before `avery`:** **Avery** is **Dealport's AI outreach specialist** for double-opt-in owner introductions and always discloses she is an AI. Never run `avery_reach_out` (`$0.02` per email Avery sends, up to 150 owners/month self-serve) or `avery_accept_intro` (`$25.00` accepted Warm Yes introduction) without explicit human confirmation naming the company, principal, and USD cost (`avery_status` is `$0.00`).

## Plain-USD Rate Card (API Pro - Pay as You Go)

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

**Enterprise:** Want Dealport's team to run origination end-to-end? Talk to Dealport at `https://dealport.com`.
