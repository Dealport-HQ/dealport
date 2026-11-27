"""Official zero-dependency Dealport Python CLI (`dealport` / `python -m dealport.cli`)."""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Any, Callable, Mapping, Sequence

from .client import (
    _UNSET,
    DEFAULT_BASE_URL,
    MCP_SERVER_URL,
    Dealport,
    DealportError,
    clear_stored_credentials,
    get_credentials_path,
    normalize_company_filters,
    write_stored_credentials,
)

VERSION = "0.1.5"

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

Owners, Research, Playbooks, Projects & Avery:
  owner <company_id> [--person "Name"]     Resolve verified human owner + phone/email ($0.09 hit / $0.00 miss)
  contact <company_id> [--person] [--role] Resolve direct contact phone/email ($0.09 hit / $0.00 miss)
  research <company_id> [--poll]           Run deep cited company research ($0.50; $0.00 poll/30d repeat)
  annotate --company <uuid> [--score N]    Save 0-100 score, verdict & rationale into a Project ($0.00)
  playbooks [list | get <id> | save]       Inspect or author workspace Playbooks ($0.00)
  projects [list | leads | create | source | run | run-status] Manage & run Projects ($0.00 / $0.05 check)
  watch <id1,id2,...> [--project "Name"]   Monitor companies weekly in a Project ($0.05/company/month)
  diff [--days 7] [--project-id <uuid>]    Read weekly cited changes on watched companies ($0.00)
  webhooks [list | create | delete]        Manage signed Project change webhooks ($0.00)
  blocklist [list | add <d1,d2> | remove]  Manage NDA, portfolio & CRM exclusions ($0.00)
  avery [status | reach-out | accept-intro] Inspect Avery status ($0.00), queue outreach ($0.02/email, up to 150 owners/mo, --yes),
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
        "sells": flags.get("sells") if isinstance(flags.get("sells"), str) else None,
        "store_words": flags.get("store-words") if isinstance(flags.get("store-words"), str) else None,
        "care_types": flags.get("care-types") if isinstance(flags.get("care-types"), str) else None,
        "min_revenue": flags.get("min-revenue") if isinstance(flags.get("min-revenue"), str) else None,
        "max_revenue": flags.get("max-revenue") if isinstance(flags.get("max-revenue"), str) else None,
        "min_employees": flags.get("min-employees") if isinstance(flags.get("min-employees"), str) else None,
        "max_employees": flags.get("max-employees") if isinstance(flags.get("max-employees"), str) else None,
        "owner_businesses": flags.get("owner-businesses") if isinstance(flags.get("owner-businesses"), str) else None,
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


def _parse_json_object_flags(flags: Mapping[str, Any], keys: Sequence[str], label: str) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for key in keys:
        raw = flags.get(key)
        if raw is None or isinstance(raw, bool):
            continue
        items = raw if isinstance(raw, list) else [raw]
        for item in items:
            parsed = json.loads(str(item))
            if isinstance(parsed, list):
                for elem in parsed:
                    if not isinstance(elem, dict):
                        raise ValueError(f"Invalid --{label}: expected JSON object or array of objects")
                    out.append(elem)
            elif isinstance(parsed, dict):
                out.append(parsed)
            else:
                raise ValueError(f"Invalid --{label}: expected JSON object")
    return out


def _parse_number_flag(
    raw: Any,
    label: str,
    *,
    integer: bool = False,
    min_val: float | None = None,
    max_val: float | None = None,
) -> int | float | None:
    if raw is None:
        return None
    if not isinstance(raw, str) or not raw.strip():
        raise ValueError(f"Invalid --{label}: expected a number")
    val = float(raw.strip())
    if integer:
        if not val.is_integer():
            raise ValueError(f'Invalid --{label} "{raw}": expected an integer')
        val = int(val)
    if min_val is not None and val < min_val:
        raise ValueError(f'Invalid --{label} "{raw}": must be at least {min_val}')
    if max_val is not None and val > max_val:
        raise ValueError(f'Invalid --{label} "{raw}": must be at most {max_val}')
    return val


def _parse_monthly_budget_flag(flags: Mapping[str, Any]) -> float | None | object:
    raw = flags.get("monthly-budget-usd") if "monthly-budget-usd" in flags else flags.get("monthly-budget")
    if raw is None:
        return _UNSET
    if raw == "null":
        return None
    parsed = _parse_number_flag(raw, "monthly-budget-usd", min_val=0.0, max_val=1_000_000.0)
    return float(parsed) if parsed is not None else _UNSET


def _first_str(flags: Mapping[str, Any], *keys: str) -> str | None:
    for k in keys:
        val = flags.get(k)
        if isinstance(val, str) and val.strip():
            return val.strip()
    return None


def _parse_optional_bool(raw: Any) -> bool | None:
    if raw is None:
        return None
    if isinstance(raw, bool):
        return raw
    if isinstance(raw, str):
        lowered = raw.strip().lower()
        if lowered == "true":
            return True
        if lowered == "false":
            return False
    return None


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
    if cmd == "version":
        out(VERSION)
        return 0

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
                err(
                    "Pass --key dp_live_... or set DP_API_KEY to log in (create one at https://app.dealport.com/connect?tab=keys)."
                )
                return 1
            probe = Dealport(key_to_save, base_url=api_url_flag, config_dir=config_dir, env=env)
            bal = probe.balance()
            saved = write_stored_credentials(
                key_to_save,
                base_url=api_url_flag or (probe.base_url if probe.base_url != DEFAULT_BASE_URL else None),
                config_dir=config_dir,
                env=env,
            )
            avail = (bal.get("data") or {}).get("available_usd", 0)
            return _emit(
                {"ok": True, "credentials_path": str(saved), "balance": bal},
                f"Authenticated ({saved}). Available USD balance: ${avail:.2f}",
            )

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
            summary = (
                f"Balance: ${avail:.2f} available (${total:.2f} total)"
                if isinstance(avail, (int, float)) and isinstance(total, (int, float))
                else None
            )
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

        if cmd in ("playbooks", "playbook"):
            sub = positional[1] if len(positional) > 1 else "list"
            if sub in ("list", "get", "inspect"):
                playbook_id = (
                    _first_str(flags, "playbook-id")
                    or (positional[2] if len(positional) > 2 and sub in ("get", "inspect") else None)
                )
                if sub in ("get", "inspect") and not playbook_id:
                    err("Usage: dealport playbooks get <template_key_or_solution_version_id>")
                    return 1
                res = dp.get_playbook(playbook_id) if (sub in ("get", "inspect") and playbook_id) else dp.list_playbooks(playbook_id=playbook_id)
                data = res.get("data") if isinstance(res.get("data"), dict) else res
                lib = data.get("library_playbooks") if isinstance(data, dict) and isinstance(data.get("library_playbooks"), list) else []
                ws = data.get("workspace_playbooks") if isinstance(data, dict) and isinstance(data.get("workspace_playbooks"), list) else []
                summary = f"Library Playbooks: {len(lib)} · Workspace Playbooks: {len(ws)} ($0.00)"
                return _emit(res, summary)

            if sub in ("save", "create", "update"):
                try:
                    rules = _parse_json_object_flags(flags, ("rule-json", "rules-json"), "rule-json")
                    factors = _parse_json_object_flags(flags, ("factor-json", "factors-json"), "factor-json")
                    fields = _parse_json_object_flags(flags, ("field-json", "fields-json"), "field-json")
                    checks = _parse_json_object_flags(flags, ("check-json", "checks-json"), "check-json")
                except (ValueError, json.JSONDecodeError) as parse_err:
                    err(str(parse_err))
                    return 1
                res = dp.save_playbook(
                    name=_first_str(flags, "name"),
                    purpose=_first_str(flags, "purpose"),
                    template_key=_first_str(flags, "template-key", "template"),
                    solution_version_id=_first_str(flags, "solution-version-id", "version"),
                    rules=rules or None,
                    ranking_factors=factors or None,
                    fields=fields or None,
                    field_checks=checks or None,
                    change_note=_first_str(flags, "change-note", "note"),
                    apply_to_project_id=_first_str(flags, "apply-to-project-id", "apply-project"),
                )
                data = res.get("data") if isinstance(res.get("data"), dict) else res
                pb_name = (data.get("name") if isinstance(data, dict) else None) or _first_str(flags, "name") or ""
                ver_num = (data.get("version_number") if isinstance(data, dict) else None) or 1
                ver_id = (data.get("solution_version_id") if isinstance(data, dict) else None) or ""
                return _emit(res, f'Saved Playbook "{pb_name}" v{ver_num} ({ver_id}) ($0.00)')

            err('Usage: dealport playbooks [list | get <id> | save --name "..."]')
            return 1

        if cmd in ("projects", "project"):
            sub = positional[1] if len(positional) > 1 else "list"
            if sub == "list":
                res = dp.list_projects()
                raw_data = res.get("data")
                items = (
                    raw_data
                    if isinstance(raw_data, list)
                    else (raw_data.get("projects") if isinstance(raw_data, dict) and isinstance(raw_data.get("projects"), list) else [])
                )
                lines = [f"Projects: {len(items)} ($0.00)"] + [
                    f"  - {p.get('name') or p.get('project_name')} ({p.get('project_id') or p.get('id')})"
                    for p in items
                ]
                return _emit(res, "\n".join(lines))

            if sub == "leads":
                project_id = _first_str(flags, "project-id") or (positional[2] if len(positional) > 2 else "")
                if not project_id:
                    err("Usage: dealport projects leads <project_id> [--show qualified|review|all] [--limit N]")
                    return 1
                res = dp.project_leads(
                    project_id,
                    show=_first_str(flags, "show"),
                    limit=int(flags["limit"]) if isinstance(flags.get("limit"), str) else None,
                    offset=int(flags["offset"]) if isinstance(flags.get("offset"), str) else None,
                )
                return _emit(res)

            if sub == "create":
                name = _first_str(flags, "name") or (positional[2] if len(positional) > 2 else "")
                if not name:
                    err('Usage: dealport projects create --name "Project Name" [--template <key>] [--version <uuid>]')
                    return 1
                try:
                    rules = _parse_json_object_flags(flags, ("rule-json", "rules-json"), "rule-json")
                    factors = _parse_json_object_flags(flags, ("factor-json", "factors-json"), "factor-json")
                    fields = _parse_json_object_flags(flags, ("field-json", "fields-json"), "field-json")
                    checks = _parse_json_object_flags(flags, ("check-json", "checks-json"), "check-json")
                    monthly_budget = _parse_monthly_budget_flag(flags)
                    weekly_quota = _parse_number_flag(flags.get("weekly-quota"), "weekly-quota", integer=True, min_val=1, max_val=500)
                    monday_of_month = _parse_number_flag(flags.get("monday-of-month"), "monday-of-month", integer=True, min_val=1, max_val=4)
                except (ValueError, json.JSONDecodeError) as parse_err:
                    err(str(parse_err))
                    return 1

                company_search = normalize_company_filters(_extract_company_filters(flags))
                res = dp.create_project(
                    name,
                    goal=_first_str(flags, "goal"),
                    template_key=_first_str(flags, "template-key", "template"),
                    solution_version_id=_first_str(flags, "solution-version-id", "version"),
                    rules=rules or None,
                    ranking_factors=factors or None,
                    fields=fields or None,
                    field_checks=checks or None,
                    company_search=company_search or None,
                    enabled=_parse_optional_bool(flags.get("enabled")),
                    weekly_quota=int(weekly_quota) if weekly_quota is not None else None,
                    cadence=_first_str(flags, "cadence"),
                    monday_of_month=int(monday_of_month) if monday_of_month is not None else None,
                    recheck=_parse_optional_bool(flags.get("recheck")),
                    monthly_budget_usd=monthly_budget,
                    idempotency_key=_first_str(flags, "idempotency-key"),
                )
                data = res.get("data") if isinstance(res.get("data"), dict) else res
                p_name = (data.get("project_name") or data.get("name") if isinstance(data, dict) else None) or name
                p_id = (data.get("project_id") or data.get("id") if isinstance(data, dict) else None) or ""
                return _emit(res, f'Project "{p_name}" ({p_id}) ($0.00)')

            if sub == "source":
                project_id = _first_str(flags, "project-id") or (positional[2] if len(positional) > 2 else "")
                if not project_id:
                    err(
                        "Usage: dealport projects source <project_id> [--version <uuid>] [--enabled true|false] [--weekly-quota N] [--monthly-budget-usd X|null]"
                    )
                    return 1
                try:
                    monthly_budget = _parse_monthly_budget_flag(flags)
                    weekly_quota = _parse_number_flag(flags.get("weekly-quota"), "weekly-quota", integer=True, min_val=1, max_val=500)
                    monday_of_month = _parse_number_flag(flags.get("monday-of-month"), "monday-of-month", integer=True, min_val=1, max_val=4)
                except ValueError as parse_err:
                    err(str(parse_err))
                    return 1

                company_search = normalize_company_filters(_extract_company_filters(flags))
                res = dp.project_source(
                    project_id,
                    solution_version_id=_first_str(flags, "solution-version-id", "version"),
                    company_search=company_search or None,
                    enabled=_parse_optional_bool(flags.get("enabled")),
                    weekly_quota=int(weekly_quota) if weekly_quota is not None else None,
                    cadence=_first_str(flags, "cadence"),
                    monday_of_month=int(monday_of_month) if monday_of_month is not None else None,
                    recheck=_parse_optional_bool(flags.get("recheck")),
                    monthly_budget_usd=monthly_budget,
                )
                return _emit(res)

            if sub == "run":
                project_id = _first_str(flags, "project-id") or (positional[2] if len(positional) > 2 else "")
                if not project_id:
                    err("Usage: dealport projects run <project_id> [--count N] [--confirm-max-usd X]")
                    return 1
                try:
                    count_val = _parse_number_flag(flags.get("count"), "count", integer=True, min_val=1, max_val=500)
                    confirm_max = _parse_number_flag(flags.get("confirm-max-usd"), "confirm-max-usd", min_val=0.0)
                except ValueError as parse_err:
                    err(str(parse_err))
                    return 1
                res = dp.run_project(
                    project_id,
                    count=int(count_val) if count_val is not None else None,
                    confirm_max_usd=float(confirm_max) if confirm_max is not None else None,
                    idempotency_key=_first_str(flags, "idempotency-key"),
                )
                return _emit(res)

            if sub == "run-status":
                project_id = _first_str(flags, "project-id") or (positional[2] if len(positional) > 2 else "")
                batch_id = _first_str(flags, "batch-id") or (positional[3] if len(positional) > 3 else "")
                if not project_id or not batch_id:
                    err("Usage: dealport projects run-status <project_id> <batch_id>")
                    return 1
                res = dp.project_run_status(project_id, batch_id)
                return _emit(res)

            err('Usage: dealport projects [list | leads <id> | create --name "..." | source <id> | run <id> | run-status <id> <batch>]')
            return 1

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
                    err("Confirmation required: pass --yes to confirm paid outreach by Avery ($0.02/email).")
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
