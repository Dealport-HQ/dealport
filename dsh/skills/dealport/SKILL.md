---
name: dealport
description: Use when the user wants to find, size, research, score, or contact off-market US small and mid-sized businesses (28M+ private companies), commercial buildings, or the human principals behind them; match a CSV of company names or domains; monitor target companies in a Project; or request double-opt-in owner introductions through Avery.
---

## First: Check Which Dealport Surface Is Active in `dsh`

This DeepSeek Harness bundle contributes both this skill and a `dealport-mcp` connector row that stays **disabled until `DP_API_KEY` is set in `dsh`'s environment** (because `@deepseek-ai/dsh-mcp-client` sends a static header rather than OAuth).

1. **If you can see `mcp__dealport__preview_companies`, `mcp__dealport__search_companies`, `mcp__dealport__get_record`, `mcp__dealport__annotate_companies`, and `mcp__dealport__find_owner`:** `DP_API_KEY` was present at boot. Use those `mcp__dealport__*` tools directly.
2. **If you cannot see `mcp__dealport__*`:** this profile booted without `DP_API_KEY`. You can run the zero-dependency CLI right away (`npx dealport ...`) once authenticated:
   ```bash
   npx dealport login --key dp_live_...
   ```
   New accounts start with a **$5.00 free USD balance**; create scoped keys in **Connect your AI -> API keys** (`https://app.dealport.com/connect?tab=keys`). To enable the native `mcp__dealport__*` tools as well, ask the human to export `DP_API_KEY` in the shell where `dsh` launches and **restart `dsh`**:
   ```bash
   export DP_API_KEY=dp_live_...
   ```
   Do **not** run `npx dealport mcp` for `dsh`: that command writes configs for Claude Code, Cursor, and Codex, whereas this bundle already supplies the `dsh` `cordis.patch.yml` layer.

---

# Dealport: The SMB Knowledge Layer for Agents and Humans

Dealport holds cited **Records** on 28M+ US private companies, the commercial buildings they own, and the human principals behind them (corporate registries, UCC filings, Medicare & CMS cost reports, state health and trade licenses, SEC Form ADV, property & mortgage deeds, and cached company websites). Every fact carries its primary source and basis (`filed`, `observed`, or `estimate`).

## Follow the 5-Step Dealport V4 Workflow

1. **Size the Market Free (`preview_companies` / `npx dealport preview`, `$0.00`):** Check the total matching universe and review 5 sample companies with the user before opening paid Records.
2. **Pull Cited `Record`s & Website `pages` (`$0.01`/record, `$0.00` 30-day repeat):** Use `search_companies`, `preview_market_records` (`$0.00`), `search_market_records` (`$0.01`/record), `search_buildings`, `get_record`, `fetch_company_pages` (`$0.00` cached / `$0.01` live), or `match_company_list` (`$0.00` CSV list match). State whether facts are `filed`, `observed`, or `estimate`.
3. **Persist Ranked Scores & Monitor in a `Project` (`annotate_companies` / `npx dealport annotate`, `$0.00`):** Save `0..100` scores, verdicts (`priority`, `qualified`, `watch`, `pass`), and rationales into Dealport Projects. For weekly monitoring (`$0.05`/company/month via `watch_companies`, `$0.00` `what_changed`) and signed HTTPS Project webhooks (`$0.00`), use `list_watch_webhooks`, `create_watch_webhook`, `toggle_watch_webhook`, `test_watch_webhook`, and `delete_watch_webhook` (ask explicit human confirmation before `delete_watch_webhook`).
4. **Check `blocklist` & Resolve Human Principals (`find_owner` / `npx dealport owner`, `$0.15` hit / `$0.00` miss):** Check `list_blocklist` (`$0.00`; ask human confirmation before `remove_blocklist`) before resolving verified human principals (`$0.15` hit / `$0.00` miss; `$0.05`/NYC building owner via `research_building_owners`; `$0.50` deep cited research via `research_company` + `$0.00` `get_research`).
5. **Ask Explicit Human Permission Before `avery`:** **Avery** is **Dealport's AI outreach specialist** for double-opt-in owner introductions and always discloses she is an AI. Never run `avery_reach_out` / `npx dealport avery reach-out --yes` (`$0.02` per email Avery sends, up to 150 owners/month self-serve) or `avery_accept_intro` / `npx dealport avery accept-intro --yes` (`$25.00` Warm Yes introduction) without explicit human confirmation naming the company, principal, and USD cost (`avery_status` is `$0.00`).

## Plain-USD Rate Card (API Pro - Pay as You Go)

| Action | MCP / CLI | Rate (USD) |
| --- | --- | --- |
| Market sizing, CSV matching, Playbooks, Projects, annotations, blocklist, flags, webhooks, diffs | `preview_companies`, `match_company_list`, `list_playbooks`, `save_playbook`, `list_projects`, `create_project`, `annotate_companies`, `list_blocklist`, `what_changed`, `list_watch_webhooks`, `create_watch_webhook`, `toggle_watch_webhook`, `test_watch_webhook`, `delete_watch_webhook` | `$0.00` |
| Repeat reads within 30 days in the same workspace | `search_companies`, `search_buildings`, `get_record`, `find_owner`, `research_company` | `$0.00` |
| Search row or full cited `Record` (company or building) | `search_companies`, `search_buildings`, `get_record` | `$0.01` |
| Website Markdown reader | `fetch_company_pages` / `pages` | `$0.00` cached / `$0.01` live |
| Monthly company monitoring in a `Project`, Playbook check, or NYC building owner lookup | `watch_companies`, `run_project`, `research_building_owners` | `$0.05` |
| Verified human company owner / contact phone & email hit (`$0.00` on miss or 30-day repeat) | `find_owner`, `find_contact`, `resolve_llc_owner` (plus `$0.03` 50-state `lookup_property`, `$0.02` `find_connection`, and `$0.15`/100 `scan_followers`) | `$0.15` |
| Deep cited company investigation (`$0.00` polling) | `research_company`, `get_research` | `$0.50` |
| Outreach by Avery (up to 150 owners/month self-serve) | `avery_reach_out` / `avery reach-out --yes` | `$0.02` / email |
| Accepted double-opt-in Warm Yes owner introduction | `avery_accept_intro` / `avery accept-intro --yes` | `$25.00` |

**Enterprise:** Want Dealport's team to run origination end-to-end? Talk to Dealport at `https://dealport.com`.
