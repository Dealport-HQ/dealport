# Dealport for Codex and ChatGPT

This folder packages the Dealport connector and workflow skill for OpenAI Codex and ChatGPT:

- `.codex-plugin/plugin.json`: plugin manifest and directory listing metadata.
- `.mcp.json`: hosted Streamable HTTP MCP server (`https://app.dealport.com/api/mcp`) with OAuth sign-in.
- `skills/dealport/SKILL.md`: connector-only workflow skill (no local CLI or download-and-run scripts).
- `assets/`: monochrome rounded-square Dealport mark (`icon.svg`, `icon.png` 512x512, and `logo.png` 1024x1024).

## Install in Codex CLI

```bash
codex plugin marketplace add Dealport-HQ/dealport
codex plugin add dealport@dealport
```

Source: [github.com/Dealport-HQ/dealport](https://github.com/Dealport-HQ/dealport) · Docs: [dealport.com/docs](https://dealport.com/docs)
