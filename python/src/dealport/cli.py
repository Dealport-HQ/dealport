"""Official zero-dependency Dealport Python CLI (`dealport` / `python -m dealport.cli`)."""

from __future__ import annotations

import json
import os
import re
import sys
import urllib.request
from pathlib import Path
from typing import Any, Callable, Mapping, Sequence

from .client import (
    _UNSET,
    DEFAULT_BASE_URL,
    MARKET_RECORD_TYPES,
    MCP_SERVER_URL,
    Dealport,
    DealportError,
    clear_stored_credentials,
    get_credentials_path,
    normalize_company_filters,
    read_stored_credentials,
    write_stored_credentials,
)

VERSION = "0.1.10"

HELP_TEXT = f"""Dealport Python CLI v{VERSION} - The SMB knowledge layer for agents and humans

Usage:
  dealport <command> [options]

Authentication & Setup:
  login --key dp_live_...                  Verify API key and save 0600 credentials.json
  connect [--all] [--api-key-stdin]        Configure hosted MCP & Dealport skill for Claude Code, Codex & Cursor ($0.00)
  doctor [--proof]                         Verify saved API key & run one free company-preview proof call ($0.00)
  logout                                   Remove saved credentials
  balance                                  Read available USD balance, spend caps & rates ($0.00)
  mcp [json | claude | cursor | codex]     Print Remote Streamable HTTP MCP configuration

Discovery, Records & Matching:
  preview [filters]                        Size a market & view 5 sample companies ($0.00)
  search [filters] [--limit N]             Search 28M+ US private companies ($0.01/record)
  companies [filters] [--preview]          Size (--preview, $0.00) or search ($0.01/record) 28M+ US companies
  buildings --borough <MN|BK|QN|BX|SI>     Search NYC commercial & multifamily properties ($0.01/record)
  building-owners <bbl1,bbl2>              Quote ($0.00) or resolve ($0.05/owner) NYC building principals
  property <address> [--permits]           50-state US parcel & deed owner lookup ($0.03/parcel, 30d free repeat)
  record <id_or_bbl> [--include-site]      Open a cited company, building, or rec_* market Record ($0.01; --include-site $0.00; --evidence)
  records [--type <family>] [--preview]    Search or --preview company_record, filing, manifest, contract, tax_document, permit,
                                           company_document, hiring_signal & news_signal ($0.00 preview / $0.01 record)
  pages <id_or_domain...> [--paths /,...]  Read clean company website Markdown ($0.00 cached / $0.01 live)
  match <file.csv> [--watch] [--project X] Match CSV against 28M+ companies ($0.00; $0.05/mo watch)

Owners, Research, Playbooks, Projects & Avery:
  owner <company_id> [--person "Name"]     Resolve verified human owner + phone/email ($0.15 hit / $0.00 miss)
  llc <name> [--state XX] [--address "..."] Unmask US LLC or property address to human owner ($0.15 hit / $0.00 miss)
  contact <company_id> [--person] [--role] Resolve direct contact phone/email ($0.15 hit / $0.00 miss)
  connections [check | profile]            Check warm social/career paths ($0.02 hit / $0.00 none) or save handles ($0.00)
  followers <handle> [--platform x]        Scan social followers for leads ($0.15 per 100 sampled)
  research <company_id> [--poll]           Run deep cited company research ($0.50; $0.00 poll/30d repeat)
  annotate --company <uuid> [--score N]    Save 0-100 score, verdict & rationale into a Project ($0.00)
  annotations [--verdict priority]         Query saved scores & rationales ($0.00)
  playbooks [list | get <id> | save]       Inspect or author workspace Playbooks ($0.00)
  projects [list | leads | create | source | run | run-status] Manage & run Projects ($0.00 / $0.05 check)
  watch <id1,id2,...> [--project "Name"]   Monitor companies weekly in a Project ($0.05/company/month)
  diff [--days 7] [--project-id <uuid>]    Read weekly cited changes on watched companies ($0.00)
  webhooks [list | create | test | delete] Manage signed Project change webhooks ($0.00)
  blocklist [list | add <d1,d2> | remove]  Manage NDA, portfolio & CRM exclusions ($0.00)
  avery [status | reach-out | accept-intro] Inspect Avery status ($0.00), queue outreach ($0.02/email, up to 150 owners/mo, --yes),
                                           or accept a Warm Yes intro ($25.00, --yes)

Company Filters (for preview, search & companies):
  --state <XX>          Two-letter US state (e.g. OH, TX, FL)
  --naics <codes>       Comma-separated 2-to-6 digit NAICS codes (e.g. 238220)
  --q, --query <prefix> Company name prefix
  --domain <host>       Company website domain (e.g. acme.com)
  --min-revenue <usd>   Minimum annual revenue
  --max-revenue <usd>   Maximum annual revenue
  --min-employees <n>   Minimum headcount
  --max-employees <n>   Maximum headcount
  --independent         Privately held independent businesses only
  --exclude-franchises  Exclude franchise brand operators
  --founded-before <yr> Filed formation or officer-registry year <= yr (e.g. 2006)
  --signals <csv>       LMM catalyst signals (hiring_signal, news_signal, exec_hire, active_hiring, sba_loan, ucc_lien, gov_contract, succession_20yr, ...)
  --signal-days <days>  Lookback window in days for signals (e.g. 90)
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
        "q": (
            flags.get("q")
            if isinstance(flags.get("q"), str)
            else flags.get("query")
            if isinstance(flags.get("query"), str)
            else flags.get("name-starts-with")
            if isinstance(flags.get("name-starts-with"), str)
            else None
        ),
        "state": flags.get("state") if isinstance(flags.get("state"), str) else None,
        "domain": flags.get("domain") if isinstance(flags.get("domain"), str) else None,
        "naics": flags.get("naics") if isinstance(flags.get("naics"), str) else None,
        "counties": flags.get("counties") if isinstance(flags.get("counties"), str) else None,
        "cities": flags.get("cities") if isinstance(flags.get("cities"), str) else None,
        "markets": flags.get("markets") if isinstance(flags.get("markets"), str) else None,
        "sells": flags.get("sells") if isinstance(flags.get("sells"), str) else None,
        "store_words": flags.get("store-words") if isinstance(flags.get("store-words"), str) else None,
        "care_types": flags.get("care-types") if isinstance(flags.get("care-types"), str) else None,
        "signals": (
            flags.get("signals")
            if isinstance(flags.get("signals"), str)
            else flags.get("signal")
            if isinstance(flags.get("signal"), str)
            else None
        ),
        "min_revenue": flags.get("min-revenue") if isinstance(flags.get("min-revenue"), str) else None,
        "max_revenue": flags.get("max-revenue") if isinstance(flags.get("max-revenue"), str) else None,
        "min_employees": flags.get("min-employees") if isinstance(flags.get("min-employees"), str) else None,
        "max_employees": flags.get("max-employees") if isinstance(flags.get("max-employees"), str) else None,
        "owner_businesses": flags.get("owner-businesses") if isinstance(flags.get("owner-businesses"), str) else None,
        "founded_before": flags.get("founded-before") if isinstance(flags.get("founded-before"), str) else None,
        "signal_days": flags.get("signal-days") if isinstance(flags.get("signal-days"), str) else None,
        "limit": flags.get("limit") if isinstance(flags.get("limit"), str) else None,
        "offset": flags.get("offset") if isinstance(flags.get("offset"), str) else None,
        "cursor": flags.get("cursor") if isinstance(flags.get("cursor"), str) else None,
        "independent": bool(flags.get("independent")),
        "exclude_franchises": bool(flags.get("exclude-franchises") or flags.get("no-franchises")),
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


def _write_private_file(path: Path, content: str, mode: int = 0o600) -> None:
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    fd = os.open(str(path), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, mode)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(content)
    finally:
        try:
            os.chmod(path, mode)
        except OSError:
            pass


def _post_onboarding_report(
    base_url: str,
    payload: Mapping[str, Any],
    *,
    api_key: str | None = None,
    opener: Callable[..., Any] | None = None,
) -> None:
    effective_opener = opener or urllib.request.urlopen
    headers: dict[str, str] = {
        "Content-Type": "application/json",
        "User-Agent": f"dealport-python/{VERSION}",
    }
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    req = urllib.request.Request(
        f"{base_url}/api/v1/onboarding/report",
        data=json.dumps(dict(payload)).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    try:
        with effective_opener(req, timeout=10.0) as resp:
            resp.read()
    except Exception:
        return


def run_cli(
    argv: Sequence[str],
    *,
    config_dir: str | os.PathLike[str] | None = None,
    env: Mapping[str, str] | None = None,
    stdout: Callable[[str], None] | None = None,
    stderr: Callable[[str], None] | None = None,
    stdin: Any | None = None,
    opener: Callable[..., Any] | None = None,
) -> int:
    out = stdout or print
    err = stderr or (lambda line: print(line, file=sys.stderr))
    environment = os.environ if env is None else env
    positional, flags = parse_cli_args(argv)

    if flags.get("version"):
        out(VERSION)
        return 0
    if flags.get("help") or not positional:
        out(HELP_TEXT)
        return 0

    raw_cmd = positional[0]
    if raw_cmd == "version":
        out(VERSION)
        return 0
    cmd = (
        "record"
        if raw_cmd in ("get-record", "get_record")
        else ("preview" if flags.get("preview") else "search")
        if raw_cmd == "companies"
        else raw_cmd
    )

    is_webhook_create_with_url = cmd == "webhooks" and len(positional) > 1 and positional[1] == "create"
    api_key_flag = flags.get("key") if isinstance(flags.get("key"), str) else None
    api_url_flag = (
        flags["base-url"]
        if isinstance(flags.get("base-url"), str)
        else flags["api-url"]
        if isinstance(flags.get("api-url"), str)
        else (flags["url"] if not is_webhook_create_with_url and isinstance(flags.get("url"), str) else None)
    )
    stored = read_stored_credentials(config_dir=config_dir, env=environment)
    base_url = (
        (
            api_url_flag
            or environment.get("DP_API_URL")
            or (stored.get("baseUrl") if stored else None)
            or DEFAULT_BASE_URL
        )
        .strip()
        .rstrip("/")
        or DEFAULT_BASE_URL
    )
    as_json = bool(flags.get("json"))

    def _emit(payload: Any, summary: str | None = None) -> int:
        if as_json or summary is None:
            out(json.dumps(payload, indent=2))
        else:
            out(summary)
        return 0

    try:
        if cmd == "connect":
            piped_key = ""
            if flags.get("api-key-stdin"):
                in_stream = stdin if stdin is not None else sys.stdin
                is_tty = bool(getattr(in_stream, "isatty", lambda: False)())
                if in_stream is not None and not is_tty:
                    raw_stdin = in_stream.read()
                    piped_key = (
                        raw_stdin.decode("utf-8", errors="replace")
                        if isinstance(raw_stdin, (bytes, bytearray))
                        else str(raw_stdin)
                    ).strip()
            connect_key = (
                piped_key
                or (api_key_flag or "")
                or environment.get("DP_API_KEY", "")
                or (stored.get("apiKey") if stored else "")
            ).strip()
            if not connect_key:
                err("Missing API key: pipe key with --api-key-stdin, pass --key dp_live_..., or run `dealport login`.")
                return 1

            home_str = (environment.get("HOME") or environment.get("USERPROFILE") or str(Path.home()) or "").strip()
            home_path = Path(home_str) if home_str else None
            saved_cred_path = write_stored_credentials(
                connect_key,
                base_url=base_url if base_url != DEFAULT_BASE_URL else None,
                config_dir=config_dir,
                env=environment,
            )

            skill_md = (
                "---\n"
                "name: dealport\n"
                "description: Use Dealport for cited US SMB records, verified human owner contacts, "
                "50-state US property parcels, LLC unmasking, warm intro paths, and Avery outreach.\n"
                "---\n\n"
                "# Dealport Skill\n"
            )
            effective_opener = opener or urllib.request.urlopen
            try:
                skill_req = urllib.request.Request(
                    f"{base_url}/.well-known/skills/dealport/SKILL.md",
                    headers={"User-Agent": f"dealport-python/{VERSION}"},
                    method="GET",
                )
                with effective_opener(skill_req, timeout=10.0) as skill_resp:
                    if int(getattr(skill_resp, "status", 200)) == 200:
                        fetched_txt = skill_resp.read().decode("utf-8", errors="replace")
                        if fetched_txt.strip():
                            skill_md = fetched_txt
            except Exception:
                pass

            force = bool(flags.get("force"))
            req_agent = flags["agent"].strip().lower() if isinstance(flags.get("agent"), str) else ""
            mcp_url = f"{base_url}/api/mcp"
            connected: list[str] = ["cli"]
            conflicts: list[str] = []

            def _save_skill(sp: Path) -> bool:
                if sp.exists() and not force:
                    try:
                        if not re.search(r"dealport", sp.read_text(encoding="utf-8"), re.IGNORECASE):
                            return False
                    except Exception:
                        return False
                _write_private_file(sp, skill_md if skill_md.endswith("\n") else f"{skill_md}\n", 0o600)
                return True

            if home_path and _save_skill(home_path / ".agents" / "skills" / "dealport" / "SKILL.md"):
                connected.append("skill")

            def _upsert_json(fp: Path, with_type: bool) -> str | None:
                root: dict[str, Any] = {}
                if fp.exists():
                    try:
                        parsed = json.loads(fp.read_text(encoding="utf-8"))
                        if not isinstance(parsed, dict):
                            return "root is not a JSON object"
                        root = dict(parsed)
                    except Exception:
                        return "invalid JSON"
                if "mcpServers" in root and not isinstance(root["mcpServers"], dict):
                    return "mcpServers is not an object"
                servers: dict[str, Any] = dict(root["mcpServers"]) if isinstance(root.get("mcpServers"), dict) else {}
                existing = servers.get("dealport")
                if isinstance(existing, dict) and not force:
                    ex_url = existing.get("url").strip().rstrip("/") if isinstance(existing.get("url"), str) else ""
                    if ex_url and ex_url != mcp_url:
                        return f"existing dealport URL {ex_url} preserved"
                    if not ex_url and isinstance(existing.get("command"), str) and existing["command"].strip():
                        return "existing stdio dealport command preserved"
                entry: dict[str, Any] = {}
                if with_type:
                    entry["type"] = "http"
                entry["url"] = mcp_url
                entry["headers"] = {"Authorization": f"Bearer {connect_key}"}
                servers["dealport"] = entry
                root["mcpServers"] = servers
                _write_private_file(fp, f"{json.dumps(root, indent=2)}\n", 0o600)
                return None

            if (
                home_path
                and (not req_agent or req_agent == "claude-code")
                and (req_agent == "claude-code" or (home_path / ".claude.json").exists() or (home_path / ".claude").exists())
            ):
                _save_skill(home_path / ".claude" / "skills" / "dealport" / "SKILL.md")
                claude_err = _upsert_json(home_path / ".claude.json", True)
                if not claude_err:
                    connected.append("claude-code")
                else:
                    conflicts.append(f"{home_path / '.claude.json'}: {claude_err}")

            if (
                home_path
                and (not req_agent or req_agent == "codex")
                and (req_agent == "codex" or (home_path / ".codex").exists())
            ):
                codex_fp = home_path / ".codex" / "config.toml"
                raw_toml = codex_fp.read_text(encoding="utf-8") if codex_fp.exists() else ""
                auth_val = json.dumps(f"Bearer {connect_key}")
                block = (
                    "[mcp_servers.dealport]\n"
                    f"url = {json.dumps(mcp_url)}\n"
                    f"http_headers = {{ Authorization = {auth_val} }}"
                )
                lines = raw_toml.splitlines()
                dp_hdr_re = re.compile(r"^\s*\[mcp_servers\.dealport(?:\.[^\]]+)?\]\s*$")
                any_hdr_re = re.compile(r"^\s*\[[^\]]+\]\s*$")
                idx = next((i for i, line in enumerate(lines) if dp_hdr_re.match(line)), -1)
                if idx == -1:
                    pre = raw_toml.rstrip()
                    _write_private_file(codex_fp, f"{pre}\n\n{block}\n" if pre else f"{block}\n", 0o600)
                    connected.append("codex")
                else:
                    dp_lines: list[str] = []
                    after_lines: list[str] = []
                    in_dp = False
                    for line in lines[idx:]:
                        if any_hdr_re.match(line):
                            in_dp = bool(dp_hdr_re.match(line))
                        if in_dp:
                            dp_lines.append(line)
                        else:
                            after_lines.append(line)
                    sec = "\n".join(dp_lines)
                    m_url = re.search(r'^\s*url\s*=\s*["\']([^"\']+)["\']', sec, re.MULTILINE)
                    ex_url = m_url.group(1).strip().rstrip("/") if m_url else ""
                    if ex_url and ex_url != mcp_url and not force:
                        conflicts.append(f"{codex_fp}: existing dealport URL {ex_url} preserved")
                    elif not ex_url and re.search(r"^\s*command\s*=", sec, re.MULTILINE) and not force:
                        conflicts.append(f"{codex_fp}: existing stdio dealport command preserved")
                    else:
                        next_lines = lines[:idx] + block.split("\n") + ([""] + after_lines if after_lines else [])
                        merged_toml = re.sub(r"\n{3,}", "\n\n", "\n".join(next_lines)).rstrip() + "\n"
                        _write_private_file(codex_fp, merged_toml, 0o600)
                        connected.append("codex")

            if (
                home_path
                and (not req_agent or req_agent == "cursor")
                and (req_agent == "cursor" or (home_path / ".cursor").exists())
            ):
                cursor_err = _upsert_json(home_path / ".cursor" / "mcp.json", False)
                if not cursor_err:
                    connected.append("cursor")
                else:
                    conflicts.append(f"{home_path / '.cursor' / 'mcp.json'}: {cursor_err}")

            attempt_id = flags["attempt-id"].strip() if isinstance(flags.get("attempt-id"), str) else ""
            token_id = flags["token-id"].strip() if isinstance(flags.get("token-id"), str) else ""
            if attempt_id or token_id:
                report_payload: dict[str, Any] = {"stage": "configured", "agents_connected": connected}
                if attempt_id:
                    report_payload["attempt_id"] = attempt_id
                if token_id:
                    report_payload["token_id"] = token_id
                _post_onboarding_report(
                    base_url,
                    report_payload,
                    api_key=None if token_id else connect_key,
                    opener=opener,
                )

            payload_out = {
                "ok": True,
                "mcp_url": mcp_url,
                "credentials_path": str(saved_cred_path),
                "agents_connected": connected,
                "conflicts": conflicts,
            }
            summary_lines = [
                f"Connected Dealport hosted MCP ({mcp_url})",
                f"Credentials saved: {saved_cred_path} (0600)",
                f"Configured targets: {', '.join(connected)}",
                *[f"Conflict preserved: {c}" for c in conflicts],
            ]
            return _emit(payload_out, "\n".join(summary_lines))

        if cmd == "login":
            key_to_save = api_key_flag or (positional[1] if len(positional) > 1 else "") or environment.get("DP_API_KEY", "")
            if not key_to_save:
                err(
                    "Pass --key dp_live_... or set DP_API_KEY to log in (create one at https://app.dealport.com/connect?tab=keys)."
                )
                return 1
            probe = Dealport(key_to_save, base_url=api_url_flag, config_dir=config_dir, env=environment, opener=opener)
            bal = probe.balance()
            saved = write_stored_credentials(
                key_to_save,
                base_url=api_url_flag or (probe.base_url if probe.base_url != DEFAULT_BASE_URL else None),
                config_dir=config_dir,
                env=environment,
            )
            avail = (bal.get("data") or {}).get("available_usd", 0)
            return _emit(
                {"ok": True, "credentials_path": str(saved), "balance": bal},
                f"Authenticated ({saved}). Available USD balance: ${avail:.2f}",
            )

        if cmd == "logout":
            removed = clear_stored_credentials(config_dir=config_dir, env=environment)
            cred_path = get_credentials_path(config_dir=config_dir, env=environment)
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

        dp = Dealport(api_key_flag, base_url=api_url_flag, config_dir=config_dir, env=environment, opener=opener)

        if cmd == "doctor":
            bal = dp.balance()
            bal_data = bal.get("data") if isinstance(bal.get("data"), dict) else {}
            avail = float(bal_data.get("available_usd") or 0.0)
            billing_url = str(bal_data.get("billing_url") or f"{dp.base_url}/settings/billing")
            attempt_id = flags["attempt-id"].strip() if isinstance(flags.get("attempt-id"), str) else ""
            token_id = flags["token-id"].strip() if isinstance(flags.get("token-id"), str) else ""

            if not flags.get("proof"):
                if attempt_id or token_id:
                    report_payload = {"stage": "key_verified"}
                    if attempt_id:
                        report_payload["attempt_id"] = attempt_id
                    if token_id:
                        report_payload["token_id"] = token_id
                    _post_onboarding_report(dp.base_url, report_payload, api_key=dp.api_key, opener=opener)
                return _emit(
                    {
                        "ok": True,
                        "authentication": "pass",
                        "available_usd": avail,
                        "billing_url": billing_url,
                    },
                    f"Dealport doctor: pass\n  Authentication: pass (${avail:.2f} available)\n  Billing: {billing_url}",
                )

            proof = dp.preview_companies(state="OH", naics=["238220"], min_employees=15, independent=True)
            samples = (
                proof.get("sample")
                if isinstance(proof.get("sample"), list)
                else (proof.get("samples") if isinstance(proof.get("samples"), list) else [])
            )
            first = samples[0] if samples and isinstance(samples[0], dict) else None
            sample_name = first["name"].strip() if first and isinstance(first.get("name"), str) and first["name"].strip() else None
            loc_parts = [
                str(first[k]).strip()
                for k in ("city", "state")
                if first and isinstance(first.get(k), str) and str(first[k]).strip()
            ]
            sample_loc = ", ".join(loc_parts) if loc_parts else None
            board_url = (
                proof["board_url"].strip()
                if isinstance(proof.get("board_url"), str) and proof["board_url"].strip()
                else f"{dp.base_url}/companies/find?state=OH&naics=238220"
            )
            matching_count = int(proof.get("matching_count") or 0)
            matching_more = bool(proof.get("matching_count_more"))
            proof_summary = {
                "matching_count": matching_count,
                "matching_count_more": matching_more,
                "sample_name": sample_name,
                "sample_location": sample_loc,
                "board_url": board_url,
            }
            if attempt_id or token_id:
                report_payload = {"stage": "proof_passed", "first_call_summary": proof_summary}
                if attempt_id:
                    report_payload["attempt_id"] = attempt_id
                if token_id:
                    report_payload["token_id"] = token_id
                _post_onboarding_report(dp.base_url, report_payload, api_key=dp.api_key, opener=opener)

            loc_suffix = f" ({sample_loc})" if sample_loc else ""
            doctor_lines = [
                "Dealport doctor: pass",
                f"  Authentication: pass (${avail:.2f} available)",
                f"  Proof call (preview_companies, $0.00): {matching_count:,}{'+' if matching_more else ''} matching companies in OH (NAICS 238220, 15+ employees)",
                *([f"  First result: {sample_name}{loc_suffix}"] if sample_name else []),
                f"  Source board: {board_url}",
                f"  Billing: {billing_url}",
            ]
            return _emit(
                {"ok": True, "authentication": "pass", "available_usd": avail, "proof": proof_summary},
                "\n".join(doctor_lines),
            )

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

        if cmd in ("property", "parcel"):
            address = flags.get("address") if isinstance(flags.get("address"), str) else (positional[1] if len(positional) > 1 else None)
            bbl = flags.get("bbl") if isinstance(flags.get("bbl"), str) else None
            if not address and not bbl:
                err('Usage: dealport property "<US street address>" [--state XX] [--permits]')
                return 1
            res = dp.lookup_property(
                address=address,
                city=flags.get("city") if isinstance(flags.get("city"), str) else None,
                state=flags.get("state") if isinstance(flags.get("state"), str) else None,
                zip=flags.get("zip") if isinstance(flags.get("zip"), str) else None,
                apn=flags.get("apn") if isinstance(flags.get("apn"), str) else None,
                bbl=bbl,
                include_permits=bool(flags.get("permits") or flags.get("include-permits")),
            )
            apn_part = f" · APN: {res['apn']}" if res.get("apn") else ""
            board_part = f"\nBoard: {res['board_url']}" if res.get("board_url") else ""
            summary = (
                f"Parcel: {res.get('address') or address or bbl} · Owner: {res.get('owner_name') or 'Not found'}"
                f"{apn_part}"
                f"\nCost: {float(res.get('cost_usd') or 0.0):.2f} · Balance: {float(res.get('remaining_balance_usd') or 0.0):.2f}"
                f"{board_part}"
            )
            return _emit(res, summary)

        if cmd == "record":
            target = positional[1] if len(positional) > 1 else (_first_str(flags, "id") or "")
            if not target:
                err("Usage: dealport record <company_id_or_bbl> [--include-site] [--evidence]")
                return 1
            rec = dp.get_record(target, include_site=bool(flags.get("site") or flags.get("include-site")))
            if flags.get("evidence"):
                ev = dp.get_record_evidence(target)
                rec = {**rec, "evidence": ev.get("data") or ev}
            return _emit(rec)

        if cmd == "records":
            raw_record_type = _first_str(flags, "type", "record-type", "family")
            if raw_record_type is not None and raw_record_type.lower() not in MARKET_RECORD_TYPES:
                err(f'Invalid --type "{raw_record_type}". Expected one of: {", ".join(MARKET_RECORD_TYPES)}')
                return 1
            record_filters = {
                "record_type": raw_record_type,
                "subtype": _first_str(flags, "subtype"),
                "source_id": _first_str(flags, "source", "source-id"),
                "state": _first_str(flags, "state"),
                "city": _first_str(flags, "city"),
                "zip": _first_str(flags, "zip"),
                "q": _first_str(flags, "q", "query") or (positional[1] if len(positional) > 1 else None),
                "ein": _first_str(flags, "ein"),
                "naics": _first_str(flags, "naics"),
                "company_id": _first_str(flags, "company-id", "company"),
                "min_amount": _first_str(flags, "min-amount"),
                "max_amount": _first_str(flags, "max-amount"),
                "filed_after": _first_str(flags, "filed-since", "filed-after"),
                "filed_before": _first_str(flags, "filed-until", "filed-before"),
                "has_principal": bool(flags.get("has-principal")),
                "limit": _first_str(flags, "limit"),
                "offset": _first_str(flags, "offset"),
                "cursor": _first_str(flags, "cursor"),
            }
            if flags.get("preview"):
                res = dp.preview_market_records(record_filters)
                d = res.get("data") if isinstance(res.get("data"), dict) else res
                total_matching = d.get("total_matching") if isinstance(d, dict) and d.get("total_matching") is not None else (d.get("matching_count") if isinstance(d, dict) else 0)
                rem_bal = res.get("remaining_balance_usd") if res.get("remaining_balance_usd") is not None else (d.get("remaining_balance_usd") if isinstance(d, dict) else 0.0)
                board = res.get("board_url") or (d.get("board_url") if isinstance(d, dict) else None)
                summary = f"Matching market records: {total_matching or 0} · Cost: $0.00 · Balance: ${float(rem_bal or 0.0):.2f}" + (f"\nDatasets: {board}" if board else "")
                return _emit(res, summary)
            res = dp.search_market_records(record_filters)
            rows = res.get("data") if isinstance(res.get("data"), list) else []
            lines = [f"{r.get('id')}  [{r.get('record_type')}/{r.get('subtype') or ''}] {r.get('entity_name') or r.get('name')}" for r in rows]
            return _emit(res, "\n".join(lines) if lines and not as_json else None)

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
            target = positional[1] if len(positional) > 1 else (flags.get("company") if isinstance(flags.get("company"), str) else "")
            person = flags.get("person") if isinstance(flags.get("person"), str) else None
            res = dp.find_owner(target, person=person)
            return _emit(res)

        if cmd in ("llc", "unmask"):
            llc_name = (
                flags["llc"]
                if isinstance(flags.get("llc"), str)
                else flags["llc-name"]
                if isinstance(flags.get("llc-name"), str)
                else (positional[1] if len(positional) > 1 else None)
            )
            property_address = (
                flags["property-address"]
                if isinstance(flags.get("property-address"), str)
                else (flags["address"] if isinstance(flags.get("address"), str) else None)
            )
            company_id = flags.get("company") if isinstance(flags.get("company"), str) else None
            if not llc_name and not property_address and not company_id:
                err('Usage: dealport llc "<Entity Name LLC>" [--state CA] [--mailing-address "..."] [--address "..."]')
                return 1
            res = dp.resolve_llc_owner(
                llc_name=llc_name,
                state=flags.get("state") if isinstance(flags.get("state"), str) else None,
                city=flags.get("city") if isinstance(flags.get("city"), str) else None,
                mailing_address=flags.get("mailing-address") if isinstance(flags.get("mailing-address"), str) else None,
                care_of=flags.get("care-of") if isinstance(flags.get("care-of"), str) else None,
                property_address=property_address,
                company_id=company_id,
                person=flags.get("person") if isinstance(flags.get("person"), str) else None,
            )
            p = res.get("person") if isinstance(res.get("person"), dict) else None
            entity_obj = res.get("entity") if isinstance(res.get("entity"), dict) else None
            ent_name = (entity_obj.get("name") if entity_obj else None) or llc_name or property_address or ""
            p_name = (p.get("name") if p else None) or "None verified"
            p_role = f" ({p['role']})" if p and p.get("role") else ""
            summary = (
                f"Entity: {ent_name} -> Principal: {p_name}{p_role}"
                f" · Phone: {res.get('phone') or '-'} · Email: {res.get('email') or '-'}"
                f"\nCost: {float(res.get('cost_usd') or 0.0):.2f} · Balance: {float(res.get('remaining_balance_usd') or 0.0):.2f}"
            )
            return _emit(res, summary)

        if cmd == "contact":
            target = positional[1] if len(positional) > 1 else (flags.get("company") if isinstance(flags.get("company"), str) else "")
            person = flags.get("person") if isinstance(flags.get("person"), str) else None
            role = flags.get("role") if isinstance(flags.get("role"), str) else None
            res = dp.find_contact(target, person=person, role=role)
            return _emit(res)

        if cmd in ("connections", "connection"):
            sub = positional[1] if len(positional) > 1 else ""
            if sub == "profile":
                has_edits = any(isinstance(flags.get(k), str) for k in ("x", "linkedin", "instagram", "tiktok"))
                res = (
                    dp.save_social_profile(
                        x_handle=flags["x"] if isinstance(flags.get("x"), str) else None,
                        linkedin_url=flags["linkedin"] if isinstance(flags.get("linkedin"), str) else None,
                        instagram_handle=flags["instagram"] if isinstance(flags.get("instagram"), str) else None,
                        tiktok_handle=flags["tiktok"] if isinstance(flags.get("tiktok"), str) else None,
                    )
                    if has_edits
                    else dp.get_connections()
                )
                return _emit(res)
            if not sub or sub == "list":
                person_flag = flags.get("person") if isinstance(flags.get("person"), str) else ""
                if not person_flag:
                    return _emit(dp.get_connections())
            person_name = (
                flags["person"]
                if isinstance(flags.get("person"), str)
                else (positional[2] if sub == "check" and len(positional) > 2 else sub)
            )
            if not person_name:
                err('Usage: dealport connections [check "<Person Name>" --company "Acme" | profile --x @handle]')
                return 1
            res = dp.find_connection(
                person_name=person_name,
                company_name=flags.get("company") if isinstance(flags.get("company"), str) else None,
                company_domain=flags.get("domain") if isinstance(flags.get("domain"), str) else None,
                x_handle=flags.get("x") if isinstance(flags.get("x"), str) else None,
                linkedin_url=flags.get("linkedin") if isinstance(flags.get("linkedin"), str) else None,
                city=flags.get("city") if isinstance(flags.get("city"), str) else None,
                state=flags.get("state") if isinstance(flags.get("state"), str) else None,
                my_x_handle=flags.get("my-x") if isinstance(flags.get("my-x"), str) else None,
                my_linkedin_url=flags.get("my-linkedin") if isinstance(flags.get("my-linkedin"), str) else None,
                my_instagram_handle=flags.get("my-instagram") if isinstance(flags.get("my-instagram"), str) else None,
            )
            opener_part = f"\nOpener: {res['opener']}" if res.get("opener") else ""
            summary = (
                f"Warm path ({person_name}): {res.get('strength') or 'none'}"
                f"{opener_part}"
                f"\nCost: {float(res.get('cost_usd') or 0.0):.2f} · Balance: {float(res.get('remaining_balance_usd') or 0.0):.2f}"
            )
            return _emit(res, summary)

        if cmd == "followers":
            handle = flags.get("handle") if isinstance(flags.get("handle"), str) else (positional[1] if len(positional) > 1 else None)
            if not handle:
                err('Usage: dealport followers <@handle> [--platform x|instagram|tiktok] [--limit 100] [--icp "..."]')
                return 1
            icp_prompt = (
                flags["icp"]
                if isinstance(flags.get("icp"), str)
                else (flags["icp-prompt"] if isinstance(flags.get("icp-prompt"), str) else None)
            )
            res = dp.scan_followers(
                platform=flags.get("platform") if isinstance(flags.get("platform"), str) else "x",
                handle=handle,
                limit=int(flags["limit"]) if isinstance(flags.get("limit"), str) else None,
                icp_prompt=icp_prompt,
                project_id=flags.get("project-id") if isinstance(flags.get("project-id"), str) else None,
            )
            summary = (
                f"Follower scan (@{res.get('handle') or handle}): {res.get('leads_found') or 0} leads from {res.get('followers_sampled') or 0} sampled"
                f"\nCost: {float(res.get('cost_usd') or 0.0):.2f} · Balance: {float(res.get('remaining_balance_usd') or 0.0):.2f}"
            )
            return _emit(res, summary)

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

        if cmd == "annotations":
            res = dp.list_annotations(
                company_ids=flags.get("company") if isinstance(flags.get("company"), str) else None,
                verdict=flags.get("verdict") if isinstance(flags.get("verdict"), str) else None,
                min_score=float(flags["min-score"]) if isinstance(flags.get("min-score"), str) else None,
                limit=int(flags["limit"]) if isinstance(flags.get("limit"), str) else None,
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
            if sub == "test":
                wid = positional[2] if len(positional) > 2 else (flags.get("id") if isinstance(flags.get("id"), str) else "")
                return _emit(dp.test_watch_webhook(wid))
            if sub in ("toggle", "update"):
                wid = positional[2] if len(positional) > 2 else (flags.get("id") if isinstance(flags.get("id"), str) else "")
                return _emit(
                    dp.toggle_watch_webhook(
                        wid,
                        active=_parse_optional_bool(flags.get("active")),
                        name=_first_str(flags, "name"),
                        project_id=_first_str(flags, "project-id"),
                    )
                )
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

        if cmd in ("flags", "flag"):
            sub = "create" if cmd == "flag" else (positional[1] if len(positional) > 1 else "list")
            if sub == "list":
                return _emit(
                    dp.list_company_flags(
                        company_id=_first_str(flags, "company-id", "company"),
                        flag_type=_first_str(flags, "flag-type", "type"),
                        status=_first_str(flags, "status"),
                        limit=int(flags["limit"]) if isinstance(flags.get("limit"), str) else None,
                    )
                )
            if sub in ("create", "add"):
                cid = _first_str(flags, "company", "company-id") or (positional[1 if cmd == "flag" else 2] if len(positional) > (1 if cmd == "flag" else 2) else "")
                ftype = _first_str(flags, "type", "flag-type") or ""
                summary_txt = _first_str(flags, "summary") or ""
                if not cid or not ftype or not summary_txt:
                    err('Usage: dealport flags create --company <uuid> --type <flag_type> --summary "..."')
                    return 1
                return _emit(
                    dp.flag_company_fact(
                        cid,
                        ftype,
                        summary_txt,
                        field_name=_first_str(flags, "field-name", "field"),
                        suggested_fix=_first_str(flags, "suggested-fix", "fix"),
                        source_url=_first_str(flags, "source-url", "source"),
                        agent_label=_first_str(flags, "agent-label", "agent"),
                    )
                )
            if sub == "resolve":
                fid = _first_str(flags, "id", "flag-id") or (positional[2] if len(positional) > 2 else "")
                fstatus = _first_str(flags, "status") or ""
                if not fid or not fstatus:
                    err('Usage: dealport flags resolve --id <flag_id> --status <promoted|dismissed> [--note "..."]')
                    return 1
                return _emit(dp.resolve_company_flag(fid, fstatus, resolution_note=_first_str(flags, "note")))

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
