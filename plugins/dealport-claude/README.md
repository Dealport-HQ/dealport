# Dealport for Claude

This plugin connects Claude to Dealport, the SMB knowledge layer for agents and humans: cited Records on 28M+ US private companies, the commercial buildings they own, and the human principals behind them, backed by primary public filings. You sign in with OAuth, so you never paste an API key into Claude.

## Install

```text
/plugin install dealport --marketplace Dealport-HQ/dealport
```

## What it contains

- One skill, `skills/dealport/SKILL.md`: how Claude sizes markets for `$0.00`, checks your balance, agrees on a task budget before paid lookups, saves ranked Projects, and waits for your explicit approval before outreach or destructive changes.
- One remote MCP server, `https://app.dealport.com/api/mcp?oauth=1`, providing market sizing (`preview_companies`), company and building Records (`search_companies`, `search_buildings`, `get_record`, `fetch_company_pages`), Project and Playbook management (`list_projects`, `project_leads`, `annotate_companies`, `watch_companies`, `what_changed`), Project watch webhooks (`list_watch_webhooks`, `create_watch_webhook`, `toggle_watch_webhook`, `test_watch_webhook`, `delete_watch_webhook`), verified principal contact lookup (`find_owner`, `find_contact`, `research_company`), workspace exclusions (`list_blocklist`, `add_blocklist`, `remove_blocklist`), and double-opt-in introductions via Avery (`avery_status`, `avery_reach_out`, `avery_accept_intro`).

The plugin runs no local code, installs nothing, and contains no hooks or scripts.

## What it sends and where

- Tool calls go over HTTPS to `https://app.dealport.com/api/mcp?oauth=1` after OAuth sign-in.
- New accounts start with a `$5.00` free USD balance and pay as you go in plain USD (`$0.00` market previews, CSV matching, annotations, Playbooks, Projects, and 30-day repeat reads; `$0.01` per Record; `$0.02` warm network path check, `$0.00` on miss; `$0.03` 50-state parcel lookup; `$0.05` Playbook check, monthly Project watch, or NYC building owner lookup; `$0.15` verified company owner hit and `$0.00` on miss or 30-day repeat; `$0.15` per 100 social followers scanned; `$0.50` deep company research; `$0.02` per email Avery sends, up to 150 owners/month self-serve; `$25.00` accepted double-opt-in Warm Yes introduction).
- The skill instructs Claude to agree on a USD budget with you before paid calls and to require explicit confirmation before outreach or deletion calls.

Privacy policy: https://dealport.com/privacy. Terms: https://dealport.com/terms.

## Example prompts

- "Size independent commercial HVAC contractors in Ohio with 15+ employees using `preview_companies`."
- "Match these company domains into a Dealport Project and show which ones have filed licenses."
- "Check `what_changed` across our watched Projects from the past 7 days."

## Help

Documentation and support: https://dealport.com/docs.
