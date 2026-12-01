# Dealport for GitHub Copilot

A GitHub Copilot plugin (Agent Plugins 1.0.0) with two components:

- **The Dealport MCP server** at `https://app.dealport.com/api/mcp` (`streamable-http`). Copilot signs you in with OAuth the first time it connects; the plugin stores no API key or token.
- **The Dealport workflow skill**, guiding Copilot through `$0.00` market sizing (`preview_companies`), cited US private company and commercial building Records, Project scoring, verified human owner contacts, and double-opt-in owner introductions via Avery.

## Install

```bash
copilot plugin marketplace add Dealport-HQ/dealport
copilot plugin install dealport@dealport
```

## Pricing

New accounts start with a **$5.00 free USD balance** on pay-as-you-go billing (`$0.00` `preview_companies`, CSV matching, annotations, Playbooks, Projects, and 30-day repeat reads; `$0.01` per Record; `$0.02` warm network path check, `$0.00` on miss; `$0.03` 50-state parcel lookup; `$0.05` Playbook check, monthly Project watch, or NYC building owner lookup; `$0.15` verified company owner hit and `$0.00` on miss or 30-day repeat; `$0.15` per 100 social followers scanned; `$0.50` deep company research; `$0.02` per email Avery sends, up to 150 owners/month self-serve; `$25.00` accepted Warm Yes introduction).

Source: [github.com/Dealport-HQ/dealport](https://github.com/Dealport-HQ/dealport) · Docs: [dealport.com/docs](https://dealport.com/docs)
