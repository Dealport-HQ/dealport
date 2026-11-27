"""Official zero-dependency Dealport Python CLI (`dealport` / `python -m dealport.cli`)."""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Any, Callable, Mapping, Sequence

from .client import (
    DEFAULT_BASE_URL,
    MCP_SERVER_URL,
    Dealport,
    DealportError,
    clear_stored_credentials,
    get_credentials_path,
    write_stored_credentials,
)

VERSION = "0.1.2"

HELP_TEXT = f"""Dealport Python CLI v{VERSION} - The SMB knowledge layer for agents and humans

Usage:
  dealport <command> [options]

Authentication & Account:
  login --key dp_live_...                  Verify API key and save 0600 credentials.json
  logout                                   Remove saved credentials
  balance                                  Read available USD balance, spend caps & rates ($0.00)
  mcp [json | claude | cursor | codex]     Print Remote Streamable HTTP MCP configuration

Discovery, Records & Matching:
  preview [filters]                        Size a market & view 5 sample companies ($0.00)
  search [filters] [--limit N]             Search 28M+ US private companies ($0.01/record)
  buildings --borough <MN|BK|QN|BX|SI>     Search NYC commercial & multifamily properties ($0.01/record)
  building-owners <bbl1,bbl2>              Quote ($0.00) or resolve ($0.05/owner) NYC building principals
  record <id_or_bbl> [--evidence]          Open a cited company or building Record ($0.01)
  pages <id_or_domain...> [--paths /,...]  Read clean company website Markdown ($0.00 cached / $0.01 live)
  match <file.csv> [--watch] [--project X] Match CSV against 28M+ companies ($0.00; $0.05/mo watch)

Owners, Research, Projects & Avery:
  owner <company_id> [--person "Name"]     Resolve verified human owner + phone/email ($0.09 hit / $0.00 miss)
  contact <company_id> [--person] [--role] Resolve direct contact phone/email ($0.09 hit / $0.00 miss)
  research <company_id> [--poll]           Run deep cited company research ($0.50; $0.00 poll/30d repeat)
  annotate --company <uuid> [--score N]    Save 0-100 score, verdict & rationale into a Project ($0.00)
  watch <id1,id2,...> [--project "Name"]   Monitor companies weekly in a Project ($0.05/company/month)
  diff [--days 7] [--project-id <uuid>]    Read weekly cited changes on watched companies ($0.00)
  webhooks [list | create | delete]        Manage signed Project change webhooks ($0.00)
  blocklist [list | add <d1,d2> | remove]  Manage NDA, portfolio & CRM exclusions ($0.00)
  avery [status | reach-out | accept-intro] Inspect Avery status ($0.00), queue outreach ($0.02/email, --yes),
                                           or accept a Warm Yes intro ($25.00, --yes)
"""


def parse_cli_args(argv: Sequence[str]) -> tuple[list[str], dict[str, Any]]:
    positional: list[str] = []
    flags: dict[str, Any] = {}

    def _append(k: str, v: Any) -> None:
        if k not in flags:
            flags[k] = v
        elif isinstance(flags[k], list):
            flags[k].append(str(v))
        else:
            flags[k] = [str(flags[k]), str(v)]

    i = 0
    n = len(argv)
    while i < n:
        token = argv[i]
        if token == "-h":
            _append("help", True)
        elif token == "-v":
            _append("version", True)
        elif token == "-y":
            _append("yes", True)
        elif token.startswith("--"):
            eq = token.find("=")
            if eq > 2:
                _append(token[2:eq], token[eq + 1 :])
            else:
                key = token[2:]
                nxt = argv[i + 1] if i + 1 < n else None
                if nxt is not None and not nxt.startswith("-"):
                    _append(key, nxt)
                    i += 1
                else:
                    _append(key, True)
        else:
            positional.append(token)
        i += 1
    return positional, flags


def _extract_company_filters(flags: Mapping[str, Any]) -> dict[str, Any]:
    return {
        "q": flags.get("q") if isinstance(flags.get("q"), str) else None,
        "state": flags.get("state") if isinstance(flags.get("state"), str) else None,
        "domain": flags.get("domain") if isinstance(flags.get("domain"), str) else None,
        "naics": flags.get("naics") if isinstance(flags.get("naics"), str) else None,
        "counties": flags.get("counties") if isinstance(flags.get("counties"), str) else None,
        "cities": flags.get("cities") if isinstance(flags.get("cities"), str) else None,
        "markets": flags.get("markets") if isinstance(flags.get("markets"), str) else None,
        "min_revenue": flags.get("min-revenue") if isinstance(flags.get("min-revenue"), str) else None,
        "max_revenue": flags.get("max-revenue") if isinstance(flags.get("max-revenue"), str) else None,
        "min_employees": flags.get("min-employees") if isinstance(flags.get("min-employees"), str) else None,
        "max_employees": flags.get("max-employees") if isinstance(flags.get("max-employees"), str) else None,
        "limit": flags.get("limit") if isinstance(flags.get("limit"), str) else None,
        "offset": flags.get("offset") if isinstance(flags.get("offset"), str) else None,
        "cursor": flags.get("cursor") if isinstance(flags.get("cursor"), str) else None,
        "independent": bool(flags.get("independent")),
        "size_unknown": bool(flags.get("size-unknown")),
        "filed_revenue_only": bool(flags.get("filed-revenue")),
        "medicare": bool(flags.get("medicare")),
        "owner_operated": bool(flags.get("owner-operated")),
        "owner_contact": bool(flags.get("owner-contact")),
        "licensed": bool(flags.get("licensed")),
        "adviser": bool(flags.get("adviser")),
        "wealth_adviser": bool(flags.get("wealth-adviser")),
        "online_store": bool(flags.get("online-store")),
    }


def run_cli(
    argv: Sequence[str],
    *,
    config_dir: str | os.PathLike[str] | None = None,
    env: Mapping[str, str] | None = None,
    stdout: Callable[[str], None] | None = None,
    stderr: Callable[[str], None] | None = None,
) -> int:
    out = stdout or print
    err = stderr or (lambda line: print(line, file=sys.stderr))
    positional, flags = parse_cli_args(argv)

    if flags.get("version"):
        out(VERSION)
        return 0
    if flags.get("help") or not positional:
        out(HELP_TEXT)
        return 0

    cmd = positional[0]
    api_key_flag = flags.get("key") if isinstance(flags.get("key"), str) else None
    api_url_flag = flags.get("api-url") if isinstance(flags.get("api-url"), str) else None
    as_json = bool(flags.get("json"))

    def _emit(payload: Any, summary: str | None = None) -> int:
        if as_json or summary is None:
            out(json.dumps(payload, indent=2))
        else:
            out(summary)
        return 0

    try:
        if cmd == "login":
            key_to_save = api_key_flag or (env or os.environ).get("DP_API_KEY", "")
            if not key_to_save:
                err("Pass --key dp_live_... or set DP_API_KEY to log in.")
                return 1
            probe = Dealport(key_to_save, base_url=api_url_flag, config_dir=config_dir, env=env)
            bal = probe.balance()
            saved = write_stored_credentials(
                key_to_save,
                base_url=api_url_flag or probe.base_url,
                config_dir=config_dir,
                env=env,
            )
            avail = (bal.get("data") or {}).get("available_usd", 0)
            return _emit({"ok": True, "credentials_path": str(saved), "balance": bal}, f"Authenticated ({saved}). Available balance: ${avail:.2f}")

        if cmd == "logout":
            removed = clear_stored_credentials(config_dir=config_dir, env=env)
            cred_path = get_credentials_path(config_dir=config_dir, env=env)
            return _emit({"ok": True, "removed": removed}, f"Removed {cred_path}" if removed else "No saved credentials found.")

        if cmd == "mcp":
            sub = positional[1] if len(positional) > 1 else "json"
            if sub == "claude":
                out(f"claude mcp add --transport http dealport {MCP_SERVER_URL}")
                return 0
            if sub == "codex":
                out(f'[mcp_servers.dealport]\nurl = "{MCP_SERVER_URL}"')
                return 0
            out(json.dumps({"mcpServers": {"dealport": {"url": MCP_SERVER_URL}}}, indent=2))
            return 0

        dp = Dealport(api_key_flag, base_url=api_url_flag, config_dir=config_dir, env=env)

        if cmd == "balance":
            res = dp.balance()
            data = res.get("data") or res
            avail = data.get("available_usd")
            total = data.get("balance_usd")
            summary = f"Balance: ${avail:.2f} available (${total:.2f} total)" if isinstance(avail, (int, float)) and isinstance(total, (int, float)) else None
            return _emit(res, summary)

        if cmd == "preview":
            res = dp.preview_companies(_extract_company_filters(flags))
            count = res.get("matching_count")
            return _emit(res, f"Matching companies: {count:,}" if isinstance(count, int) else None)

        if cmd == "search":
            res = dp.search_companies(_extract_company_filters(flags))
            rows = res.get("data") or []
            lines = [f"{row.get('id')}  {row.get('name')} ({row.get('city')}, {row.get('state')})" for row in rows]
            return _emit(res, "\n".join(lines) if lines and not as_json else None)

        if cmd == "buildings":
            borough = flags.get("borough") if isinstance(flags.get("borough"), str) else ""
            res = dp.search_buildings(
                borough,
                min_units=int(flags["min-units"]) if isinstance(flags.get("min-units"), str) else None,
                q=flags.get("q") if isinstance(flags.get("q"), str) else None,
                loan_due_by=int(flags["loan-due-by"]) if isinstance(flags.get("loan-due-by"), str) else None,
                loan_holder=flags.get("loan-holder") if isinstance(flags.get("loan-holder"), str) else None,
                signal=flags.get("signal") if isinstance(flags.get("signal"), str) else None,
                limit=int(flags["limit"]) if isinstance(flags.get("limit"), str) else None,
            )
            return _emit(res)

        if cmd == "building-owners":
            target = positional[1] if len(positional) > 1 else ""
            max_usd = float(flags["confirm-max-usd"]) if isinstance(flags.get("confirm-max-usd"), str) else None
            res = dp.research_building_owners(
                target,
                project_name=flags.get("project") if isinstance(flags.get("project"), str) else None,
                confirm_max_usd=max_usd,
            )
            return _emit(res)

        if cmd == "record":
            target = positional[1] if len(positional) > 1 else ""
            rec = dp.get_record(target)
            if flags.get("evidence"):
                ev = dp.get_record_evidence(target)
                rec = {**rec, "evidence": ev.get("data") or ev}
            return _emit(rec)

        if cmd == "pages":
            target = positional[1] if len(positional) > 1 else ""
            res = dp.fetch_company_pages(
                target,
                paths=flags.get("paths") if isinstance(flags.get("paths"), str) else None,
                force_refresh=bool(flags.get("force-refresh")),
            )
            return _emit(res)

        if cmd == "match":
            csv_path = positional[1] if len(positional) > 1 else ""
            csv_text = Path(csv_path).read_text(encoding="utf-8")
            res = dp.match_company_list(
                csv=csv_text,
                watch=bool(flags.get("watch")),
                project_name=flags.get("project") if isinstance(flags.get("project"), str) else None,
            )
            return _emit(res)

        if cmd == "owner":
            target = positional[1] if len(positional) > 1 else ""
            person = flags.get("person") if isinstance(flags.get("person"), str) else None
            res = dp.find_owner(target, person=person)
            return _emit(res)

        if cmd == "contact":
            target = positional[1] if len(positional) > 1 else ""
            person = flags.get("person") if isinstance(flags.get("person"), str) else None
            role = flags.get("role") if isinstance(flags.get("role"), str) else None
            res = dp.find_contact(target, person=person, role=role)
            return _emit(res)

        if cmd == "research":
            target = positional[1] if len(positional) > 1 else ""
            interval_sec = (
                float(flags["interval-ms"]) / 1000.0
                if isinstance(flags.get("interval-ms"), str)
                else 2.0
            )
            res = dp.research_company(target, poll=bool(flags.get("poll")), poll_interval_sec=interval_sec)
            return _emit(res)

        if cmd == "annotate":
            company_id = flags.get("company") if isinstance(flags.get("company"), str) else None
            score = float(flags["score"]) if isinstance(flags.get("score"), str) else None
            verdict = flags.get("verdict") if isinstance(flags.get("verdict"), str) else None
            rationale = flags.get("rationale") if isinstance(flags.get("rationale"), str) else None
            project_name = flags.get("project") if isinstance(flags.get("project"), str) else None
            res = dp.annotate_companies(
                company_id=company_id,
                score=score,
                verdict=verdict,
                rationale=rationale,
                project_name=project_name,
            )
            return _emit(res)

        if cmd == "watch":
            target = positional[1] if len(positional) > 1 else ""
            project_name = flags.get("project") if isinstance(flags.get("project"), str) else None
            res = dp.watch_companies(target, project_name=project_name)
            return _emit(res)

        if cmd == "diff":
            days = int(flags["days"]) if isinstance(flags.get("days"), str) else None
            project_id = flags.get("project-id") if isinstance(flags.get("project-id"), str) else None
            res = dp.what_changed(days=days, project_id=project_id)
            return _emit(res)

        if cmd == "webhooks":
            sub = positional[1] if len(positional) > 1 else "list"
            if sub == "list":
                return _emit(dp.list_watch_webhooks())
            if sub == "create":
                url = flags.get("url") if isinstance(flags.get("url"), str) else ""
                return _emit(dp.create_watch_webhook(url))
            if sub == "delete":
                wid = positional[2] if len(positional) > 2 else (flags.get("id") if isinstance(flags.get("id"), str) else "")
                return _emit(dp.delete_watch_webhook(wid))

        if cmd == "blocklist":
            sub = positional[1] if len(positional) > 1 else "list"
            if sub == "list":
                return _emit(dp.list_blocklist())
            if sub == "add":
                entries = positional[2] if len(positional) > 2 else ""
                reason = flags.get("reason") if isinstance(flags.get("reason"), str) else None
                return _emit(dp.add_blocklist(entries, reason=reason))
            if sub == "remove":
                domain = flags.get("domain") if isinstance(flags.get("domain"), str) else (positional[2] if len(positional) > 2 else None)
                return _emit(dp.remove_blocklist(domain=domain))

        if cmd == "avery":
            sub = positional[1] if len(positional) > 1 else "status"
            if sub == "status":
                return _emit(dp.avery_status())
            if sub == "reach-out":
                if not flags.get("yes"):
                    err("Confirmation required: pass --yes to confirm paid outreach by Avery.")
                    return 1
                company_id = flags.get("company") if isinstance(flags.get("company"), str) else None
                intent = flags.get("intent") if isinstance(flags.get("intent"), str) else None
                return _emit(dp.avery_reach_out(company_id=company_id, intent=intent))
            if sub == "accept-intro":
                if not flags.get("yes"):
                    err("Confirmation required: pass --yes to accept a $25.00 Warm Yes introduction.")
                    return 1
                conv = flags.get("conversation") if isinstance(flags.get("conversation"), str) else ""
                return _emit(dp.avery_accept_intro(conv))

        err(f"Unknown command: {cmd}. Run `dealport --help` for usage.")
        return 1
    except DealportError as dp_err:
        err(f"{dp_err.code}: {dp_err.message}")
        return 2 if dp_err.is_insufficient_balance else 1


def main() -> None:
    raise SystemExit(run_cli(sys.argv[1:]))


if __name__ == "__main__":
    main()
