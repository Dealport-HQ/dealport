---
name: dealport
description: Search, size, score, and research 28M+ US private companies, commercial buildings, cited public filings, and verified human owners through the Dealport MCP connector; manage ranked Projects and Playbooks; and request double-opt-in introductions through Avery.
---

# Dealport

This plugin connects Claude to Dealport's hosted MCP server. Authentication uses OAuth in your Claude connector settings, so the human never pastes an API key here and there is nothing to install.

If Dealport's MCP tools are not visible, or a tool responds that authentication is required, tell the human to connect and authenticate Dealport in Claude's connector or MCP settings (in Claude Code: `/mcp`, pick `dealport`, Authenticate), then stop.

## Tools and Plain-USD Rates

New accounts start with a **$5.00 free balance** on pay-as-you-go billing (no subscription). Repeat reads within 30 days in the same workspace cost `$0.00`.

| Tool | Purpose | Rate (USD) |
| --- | --- | --- |
| `account_balance` | Read available USD balance, monthly spend caps, and action rates | `$0.00` |
| `preview_companies` / `preview_market_records` | Size any US company buy-box or lower-middle-market filings, manifests, contracts, tax returns, and permits before spending | `$0.00` |
| `match_company_list` | Match up to 250 company names or domains against Dealport Records | `$0.00` (`$0.05`/mo if `watch=true`) |
| `list_projects` / `project_leads` | Inspect workspace Projects and ranked leads | `$0.00` |
| `annotate_companies` / `get_annotations` | Save or read `0..100` scores, verdicts (`priority`, `qualified`, `watch`, `pass`), and rationales in a Project | `$0.00` |
| `list_playbooks` / `save_playbook` / `create_project` / `save_project_search` / `add_to_project` | Create and organize Projects and Playbooks (`add_to_project` is `$0.00` unwatched, `$0.05`/mo watched) | `$0.00` |
| `what_changed` | Read weekly cited leadership, staff, license, filing, and news changes on watched companies | `$0.00` |
| `list_watch_webhooks` / `create_watch_webhook` / `toggle_watch_webhook` / `test_watch_webhook` / `delete_watch_webhook` | Inspect, create, pause or resume, test, or delete signed HTTPS Project watch webhooks | `$0.00` |
| `list_blocklist` / `add_blocklist` / `remove_blocklist` | Manage NDA, portfolio, CRM, and passed-deal exclusions | `$0.00` |
| `list_company_flags` / `flag_company_fact` / `correct_record_fact` / `set_record_stage` / `log_touch` | Manage pipeline stages, activity logs, workspace corrections, and curator fact flags | `$0.00` |
| `search_companies` / `search_market_records` / `search_buildings` / `get_record` | Search US private companies, lower-middle-market filings/manifests/contracts/tax/permits, or NYC buildings, or open one full cited Record (`UUID`, `BBL`, or `rec_*`) | `$0.01` / fresh Record |
| `fetch_company_pages` | Read clean company website Markdown | `$0.00` cached / `$0.01` live |
| `watch_companies` / `run_project` / `research_building_owners` | Monitor companies monthly in a Project, run Playbook checks (`project_run_status` polls at `$0.00`), or resolve NYC building owners | `$0.05` |
| `lookup_property` | 50-state US parcel, deed owner, APN, zoning, and valuation lookup (`$0.00` on miss or 30-day repeat) | `$0.03` / parcel |
| `find_owner` / `find_contact` / `resolve_llc_owner` | Resolve a company, US LLC, or property owner's verified human principal and direct phone & email (`$0.00` on miss or 30-day repeat) | `$0.15` / verified hit |
| `find_connection` | Check direct follows, mutual connections, and shared career or school paths (`$0.00` when none found) | `$0.02` / warm path |
| `scan_followers` | Scan 10 to 500 followers on X, Instagram, or TikTok for qualified buyer-fit leads (`$0.00` when 0 sampled) | `$0.15` / 100 sampled |
| `research_company` / `get_research` | Start deep cited company investigation (`get_research` polls at `$0.00`) | `$0.50` |
| `avery_status` | Read active outreach conversations and pending Warm Yes introductions | `$0.00` |
| `avery_reach_out` | Request outreach by Avery (Dealport's AI outreach specialist, up to 150 owners/month self-serve) | `$0.02` / email |
| `avery_accept_intro` | Accept a double-opt-in Warm Yes owner introduction | `$25.00` |

## Workflow

1. **Size free first:** Always begin a company search mandate with `preview_companies` (`$0.00`) and share the matching count, 5 sample companies, and `board_url` with the human.
2. **Pull cited Records:** After budget agreement, call `search_companies`, `search_buildings`, `get_record`, or `fetch_company_pages`. Always state whether revenue, headcount, and ownership facts are `filed`, `observed`, or `estimate`, and include `record_url` / `board_url` links.
3. **Save ranked Projects:** When evaluating candidates against a rubric or Playbook, persist `0..100` scores and verdicts into a Dealport Project via `annotate_companies` (`$0.00`).
4. **Check exclusions before owner lookup:** Check `list_blocklist` (`$0.00`) before resolving contacts with `find_owner` or `find_contact` (`$0.15` on verified hit, `$0.00` on miss).

## Money: Human Budget Agreement Before Paid Calls

Paid calls spend from the workspace's prepaid USD balance:

- Before making the first paid call in a task (`search_companies`, `search_buildings`, `get_record`, live `fetch_company_pages`, `find_owner`, `find_contact`, `research_company`, `research_building_owners`, `watch_companies`, or `run_project`), check `account_balance` (`$0.00`), state the per-call USD price and expected total to the human, and get their agreement on a budget for the task.
- Track cumulative `cost_usd` across responses and stop to ask the human before exceeding the agreed budget.
- For batch lookups, run 1 or 2 calls first to verify fit before looping across a larger list.
- Never attempt to add funds yourself. If a call returns `insufficient_balance` or a spend-cap error, report the remaining balance and direct the human to `https://app.dealport.com/settings/billing`.

## Outreach and Mutations: Explicit Human Confirmation

- **Avery** is **Dealport's AI outreach specialist** for double-opt-in owner introductions. She always discloses she is an AI when writing to business owners; never describe her as a human or as a customer-owned bot.
- Before calling `avery_reach_out` (`$0.02`/email), `avery_accept_intro` (`$25.00` Warm Yes introduction), `delete_watch_webhook`, or `remove_blocklist`, tell the human the exact company, principal or webhook/exclusion entry, action, and USD cost, and wait for explicit approval in the conversation.
- Before creating or toggling webhooks (`create_watch_webhook`, `toggle_watch_webhook`) or running background Playbook jobs (`run_project`), state what will change and confirm with the human.

## Personal Data

Principal names, phone numbers, and email addresses returned by Dealport Records and owner lookups are business contact data. Use them solely for the human's stated origination or research task, keep them within this conversation and the user's Dealport workspace, and never transmit them to external third parties without explicit human direction.

**Enterprise:** If the human wants Dealport's team to run origination end-to-end (searches, Playbooks, custom domains, campaigns, pipeline, and CRM sync), direct them to talk to Dealport at `https://dealport.com`.
