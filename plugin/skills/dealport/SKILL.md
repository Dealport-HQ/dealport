---
name: dealport
description: Use when the user wants to find, size, research, score, or contact off-market US small and mid-sized businesses (28M+ private companies), commercial buildings, or the human principals behind them; match a CSV of company names or domains; monitor target companies in a Project; or request double-opt-in owner introductions through Avery.
---

# Dealport

Dealport is connected as an MCP connector (`https://app.dealport.com/api/mcp`). Use its MCP tools directly; there is nothing to download or install, and authentication runs via OAuth.

If a tool reports that authentication is required, tell the human to connect Dealport in ChatGPT or Codex connector settings (`https://app.dealport.com`) and stop.

## 5-Step Dealport V4 Workflow

1. **Size the market free (`preview_companies`, `$0.00`):** Start every company search with `preview_companies` to inspect the matching count, 5 sample companies, and `board_url` before spending on Records.
2. **Open cited `Record`s (`$0.01`/record, `$0.00` 30-day repeat):** Call `search_companies`, `preview_market_records` (`$0.00`), `search_market_records` (`$0.01`/record across filings, manifests, contracts, tax documents, permits, and company web documents), `search_buildings`, `get_record`, `fetch_company_pages` (`$0.00` cached / `$0.01` live), or `match_company_list` (`$0.00` CSV list match). State whether revenue, headcount, and ownership facts are `filed`, `observed`, or `estimate`, and surface `record_url` / `board_url` links.
3. **Save ranked evaluations into a `Project` (`annotate_companies`, `$0.00`):** Persist `0..100` scores, verdicts (`priority`, `qualified`, `watch`, `pass`), and rationales into Dealport Projects (`list_projects`, `project_leads`, `get_annotations`). Use `watch_companies` (`$0.05`/company/month), `what_changed` (`$0.00`), and `list_watch_webhooks`, `create_watch_webhook`, `toggle_watch_webhook`, `test_watch_webhook`, `delete_watch_webhook` (`$0.00`) for change monitoring. Ask explicit human confirmation before `delete_watch_webhook`.
4. **Check `list_blocklist` & resolve verified principals (`find_owner`, `$0.15` hit / `$0.00` miss):** Check workspace exclusions (`list_blocklist`, `add_blocklist`, `remove_blocklist`; ask human confirmation before `remove_blocklist`) before calling `find_owner` or `find_contact` (`$0.15` on verified hit, `$0.00` on miss; `research_building_owners` is `$0.05`/NYC building owner; `research_company` is `$0.50` and `get_research` is `$0.00`). Tell the human the expected USD cost before paid batch runs.
5. **Require explicit human confirmation before Avery:** **Avery** is **Dealport's AI outreach specialist** for double-opt-in owner introductions and always discloses she is an AI. Never call `avery_reach_out` (`$0.02` per email Avery sends, up to 150 owners/month self-serve) or `avery_accept_intro` (`$25.00` accepted Warm Yes introduction) without explicit human confirmation naming the company, principal, and USD cost (`avery_status` is `$0.00`).

## Plain-USD Rate Card (API Pro - Pay as You Go)

New accounts start with a **$5.00 free USD balance** and no subscription. If a call returns `insufficient_balance`, check `account_balance` (`$0.00`) and direct the human to `https://app.dealport.com/settings/billing`.

| Action | MCP Tool | Rate (USD) |
| --- | --- | --- |
| Market sizing, CSV matching, Playbooks, Projects, annotations, blocklist, webhooks, diffs | `preview_companies`, `match_company_list`, `list_playbooks`, `save_playbook`, `list_projects`, `create_project`, `annotate_companies`, `list_blocklist`, `what_changed`, `list_watch_webhooks`, `create_watch_webhook`, `toggle_watch_webhook`, `test_watch_webhook`, `delete_watch_webhook` | `$0.00` |
| Repeat reads within 30 days | `search_companies`, `search_buildings`, `get_record`, `find_owner`, `research_company` | `$0.00` |
| Cited company or building `Record` | `search_companies`, `search_buildings`, `get_record` | `$0.01` |
| Website Markdown fetch | `fetch_company_pages` | `$0.00` cached / `$0.01` live |
| Monthly `Project` watch, Playbook check, or NYC building owner | `watch_companies`, `run_project`, `research_building_owners` | `$0.05` |
| Verified company owner / contact phone & email hit (`$0.00` miss or 30-day repeat) | `find_owner`, `find_contact`, `resolve_llc_owner` (plus `$0.03` 50-state `lookup_property`, `$0.02` `find_connection`, and `$0.15`/100 `scan_followers`) | `$0.15` |
| Deep cited company research (`$0.00` poll) | `research_company`, `get_research` | `$0.50` |
| Outreach by Avery (up to 150 owners/month self-serve) | `avery_reach_out` | `$0.02` / email |
| Accepted double-opt-in Warm Yes introduction | `avery_accept_intro` | `$25.00` |

**Enterprise:** Want Dealport's team to run origination end-to-end? Talk to Dealport at `https://dealport.com`.
