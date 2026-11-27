"""Deterministic end-to-end tests for the Dealport Python SDK, CLI, and agent tool adapters."""

from __future__ import annotations

import inspect
import json
import stat
import sys
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import pytest

SRC_DIR = Path(__file__).resolve().parents[1] / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from dealport import (  # noqa: E402
    MCP_SERVER_URL,
    Dealport,
    DealportError,
    __version__,
    anthropic_tools,
    as_callables,
    clear_stored_credentials,
    dispatch_tool_call,
    get_credentials_path,
    openai_tools,
    read_stored_credentials,
)
from dealport.cli import run_cli  # noqa: E402

SAMPLE_UUID_1 = "11111111-2222-3333-4444-555555555555"
SAMPLE_UUID_2 = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
RESEARCH_UUID = "99999999-8888-7777-6666-555555555555"


@pytest.fixture()
def mock_dealport_api() -> Any:
    recorded: list[dict[str, Any]] = []
    state = {"research_polls": 0}

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        def _handle(self) -> None:
            length = int(self.headers.get("Content-Length", "0") or 0)
            raw_body = self.rfile.read(length).decode("utf-8") if length > 0 else ""
            parsed_body = json.loads(raw_body) if raw_body else None

            parsed_url = urllib.parse.urlsplit(self.path)
            query = dict(urllib.parse.parse_qsl(parsed_url.query))
            auth = self.headers.get("Authorization", "")
            recorded.append(
                {
                    "method": self.command,
                    "pathname": parsed_url.path,
                    "query": query,
                    "auth": auth,
                    "body": parsed_body,
                }
            )

            def send_json(code: int, payload: dict[str, Any]) -> None:
                encoded = json.dumps(payload).encode("utf-8")
                self.send_response(code)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(encoded)))
                self.end_headers()
                self.wfile.write(encoded)

            if parsed_url.path == "/api/v1/health":
                send_json(200, {"ok": True, "status": "ready"})
                return

            if not auth.startswith("Bearer dp_"):
                send_json(401, {"error": "unauthorized", "message": "Missing active API key."})
                return

            if auth == "Bearer dp_depleted_key":
                send_json(
                    402,
                    {
                        "error": "insufficient_balance",
                        "code": "insufficient_balance",
                        "balance_usd": 0,
                        "needed_usd": 0.09,
                        "message": "Top up your balance at https://app.dealport.com/settings/billing.",
                    },
                )
                return

            if parsed_url.path == "/api/v1/balance" and self.command == "GET":
                send_json(
                    200,
                    {
                        "data": {
                            "billing": "pay_as_you_go",
                            "balance_usd": 5.0,
                            "available_usd": 4.75,
                            "key_scopes": ["read", "watch", "owners", "avery", "blocklist"],
                        }
                    },
                )
                return

            if parsed_url.path == "/api/v1/companies/preview" and self.command == "POST":
                send_json(
                    200,
                    {
                        "matching_count": 1420,
                        "sample": [{"id": SAMPLE_UUID_1, "name": "Buckeye Climate Control LLC", "state": "OH"}],
                        "cost_usd": 0,
                    },
                )
                return

            if parsed_url.path == "/api/v1/companies" and self.command == "GET":
                send_json(
                    200,
                    {
                        "data": [
                            {
                                "id": SAMPLE_UUID_1,
                                "name": "Buckeye Climate Control LLC",
                                "city": "Columbus",
                                "state": "OH",
                            }
                        ],
                        "next_cursor": None,
                    },
                )
                return

            if parsed_url.path == "/api/v1/buildings" and self.command == "GET":
                send_json(
                    200,
                    {
                        "data": [
                            {
                                "bbl": "3012340056",
                                "borough": query.get("borough", "BK"),
                                "address": "412 Atlantic Avenue",
                            }
                        ]
                    },
                )
                return

            if parsed_url.path == "/api/v1/buildings/owners" and self.command == "POST":
                quoted_only = parsed_body.get("confirm_max_usd") is None
                send_json(
                    200 if quoted_only else 202,
                    {
                        "data": {
                            "bbl_count": len(parsed_body.get("bbls", [])),
                            "quoted_only": quoted_only,
                            "total_usd": 0.05,
                            "cost_usd": 0 if quoted_only else 0.05,
                        }
                    },
                )
                return

            if parsed_url.path == f"/api/v1/records/{SAMPLE_UUID_1}/evidence" and self.command == "GET":
                send_json(200, {"data": {"evidence": [{"id": "ev_1", "statement": "Active Ohio trade license"}]}})
                return

            if parsed_url.path.startswith("/api/v1/records/") and self.command == "GET":
                rec_id = urllib.parse.unquote(parsed_url.path.removeprefix("/api/v1/records/"))
                send_json(
                    200,
                    {
                        "data": {"id": rec_id, "kind": "company", "name": "Buckeye Climate Control LLC"},
                        "cost_usd": 0.01,
                    },
                )
                return

            if parsed_url.path == "/api/v1/pages" and self.command == "POST":
                send_json(200, {"data": {"count": 1, "items": [{"company_id": SAMPLE_UUID_1}], "cost_usd": 0}})
                return

            if parsed_url.path == "/api/v1/companies/match" and self.command == "POST":
                send_json(
                    200,
                    {
                        "data": {
                            "matched_count": 1,
                            "matched_company_ids": [SAMPLE_UUID_1],
                            "cost_usd": 0.05 if parsed_body.get("watch") else 0,
                        }
                    },
                )
                return

            if parsed_url.path in ("/api/v1/owners", "/api/v1/contacts") and self.command == "POST":
                send_json(
                    200,
                    {
                        "company": {"id": parsed_body["company_id"], "name": "Buckeye Climate Control LLC"},
                        "person": {
                            "name": parsed_body.get("person") or "Martin Kowalski",
                            "role": parsed_body.get("role") or "President",
                        },
                        "phone": "+16145550199",
                        "email": "mkowalski@buckeyeclimate.example",
                        "cost_usd": 0.09,
                    },
                )
                return

            if parsed_url.path == "/api/v1/research" and self.command == "POST":
                state["research_polls"] = 0
                send_json(202, {"data": {"research_id": RESEARCH_UUID, "status": "running"}})
                return

            if parsed_url.path == f"/api/v1/research/{RESEARCH_UUID}" and self.command == "GET":
                state["research_polls"] += 1
                done = state["research_polls"] >= 2
                send_json(
                    200,
                    {
                        "data": {
                            "research_id": RESEARCH_UUID,
                            "status": "done" if done else "running",
                            "fields": {"owner_name": {"value": "Martin Kowalski"}} if done else {},
                        }
                    },
                )
                return

            if parsed_url.path == "/api/v1/annotations":
                send_json(200, {"data": {"ok": True, "updated_count": 1}})
                return

            if parsed_url.path == "/api/v1/watch":
                if self.command == "POST":
                    send_json(
                        200,
                        {
                            "data": {
                                "project_id": SAMPLE_UUID_2,
                                "watched_count": len(parsed_body.get("company_ids", [])),
                                "cost_usd": 0.05,
                            }
                        },
                    )
                    return
                send_json(200, {"data": {"days": int(query.get("days", "7")), "changed_count": 1, "changes": []}})
                return

            if parsed_url.path == "/api/v1/watch/webhooks":
                if self.command == "GET":
                    send_json(200, {"data": {"webhooks": [{"id": "wh_1", "active": True}]}})
                    return
                if self.command == "POST":
                    send_json(201, {"data": {"webhook": {"id": "wh_2", "target_url": parsed_body.get("target_url")}}})
                    return
                if self.command == "DELETE":
                    send_json(200, {"data": {"deleted": True, "webhook_id": query.get("webhook_id")}})
                    return

            if parsed_url.path == "/api/v1/blocklist":
                if self.command == "GET":
                    send_json(200, {"data": {"count": 1, "entries": [{"id": "bl_1", "domain": "portfolio.example"}]}})
                    return
                if self.command == "POST":
                    send_json(200, {"data": {"ok": True, "added": len(parsed_body.get("entries", []))}})
                    return
                if self.command == "DELETE":
                    send_json(200, {"data": {"ok": True, "removed": 1}})
                    return

            if parsed_url.path == "/api/v1/avery":
                if self.command == "GET":
                    send_json(200, {"data": {"ok": True, "active_conversations": 1, "warm_yes_pending": 1}})
                    return
                send_json(
                    200,
                    {
                        "data": {
                            "ok": True,
                            "action": parsed_body.get("action"),
                            "cost_usd": 25.0 if parsed_body.get("action") == "accept_intro" else 0.02,
                        }
                    },
                )
                return

            send_json(404, {"error": "not_found", "message": f"Unhandled {self.command} {parsed_url.path}"})

        do_GET = _handle
        do_POST = _handle
        do_PATCH = _handle
        do_DELETE = _handle

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        host, port = server.server_address
        yield {"base_url": f"http://{host}:{port}", "requests": recorded}
    finally:
        server.shutdown()
        server.server_close()


def test_sdk_full_lifecycle_and_402_error(mock_dealport_api: dict[str, Any]) -> None:
    base_url = mock_dealport_api["base_url"]
    dp = Dealport("dp_live_py_sdk", base_url=base_url)

    assert __version__ == "0.1.2"
    assert dp.health()["ok"] is True
    assert dp.balance()["data"]["available_usd"] == 4.75

    preview = dp.preview_companies(state="oh", naics=["238220"], min_employees=15, independent=True)
    assert preview["matching_count"] == 1420
    assert mock_dealport_api["requests"][-1]["body"]["state"] == "OH"

    companies = dp.search_companies(state="OH", naics="238220", limit=5)
    assert companies["data"][0]["id"] == SAMPLE_UUID_1

    buildings = dp.search_buildings("bk", min_units=20, loan_due_by=2027, loan_holder="bank")
    assert buildings["data"][0]["borough"] == "BK"

    quote = dp.research_building_owners(["3012340056"])
    assert quote["data"]["quoted_only"] is True
    started_bldg = dp.research_building_owners(["3012340056"], confirm_max_usd=0.25)
    assert started_bldg["data"]["quoted_only"] is False

    rec = dp.get_record(SAMPLE_UUID_1)
    assert rec["data"]["name"] == "Buckeye Climate Control LLC"
    ev = dp.get_record_evidence(SAMPLE_UUID_1)
    assert len(ev["data"]["evidence"]) == 1

    pages = dp.fetch_company_pages([SAMPLE_UUID_1, "buckeyeclimate.example"], paths=["/", "/about"], force_refresh=True)
    assert pages["data"]["count"] == 1

    matched = dp.match_company_list(csv="name,domain\nBuckeye,buckeyeclimate.example\n", watch=True, project_name="Ohio")
    assert matched["data"]["matched_count"] == 1
    assert matched["data"]["cost_usd"] == 0.05

    owner = dp.find_owner(SAMPLE_UUID_1)
    assert owner["phone"] == "+16145550199"
    contact = dp.find_contact(SAMPLE_UUID_1, person="Jane Kowalski", role="CFO")
    assert contact["person"]["role"] == "CFO"

    research = dp.research_company(SAMPLE_UUID_1, poll=True, poll_interval_sec=0.02)
    assert research["data"]["status"] == "done"
    assert research["data"]["fields"]["owner_name"]["value"] == "Martin Kowalski"

    assert dp.annotate_companies(company_id=SAMPLE_UUID_1, score=93, verdict="priority", rationale="Strong fit")["data"]["ok"] is True
    assert dp.watch_companies([SAMPLE_UUID_1], project_name="Ohio")["data"]["watched_count"] == 1
    assert dp.what_changed(days=7)["data"]["changed_count"] == 1

    assert len(dp.list_watch_webhooks()["data"]["webhooks"]) == 1
    created_wh = dp.create_watch_webhook("https://hooks.example.com/dp", name="Alerts")
    assert created_wh["data"]["webhook"]["id"] == "wh_2"
    assert dp.delete_watch_webhook("wh_2")["data"]["deleted"] is True

    assert dp.list_blocklist()["data"]["count"] == 1
    assert dp.add_blocklist(["competitor.example"], reason="nda")["data"]["added"] == 1
    assert dp.remove_blocklist(domain="competitor.example")["data"]["removed"] == 1

    assert dp.avery_status()["data"]["warm_yes_pending"] == 1
    assert dp.avery_reach_out(company_id=SAMPLE_UUID_1, intent="acquisition")["data"]["action"] == "reach_out"
    assert dp.avery_accept_intro("conv_123")["data"]["cost_usd"] == 25.0

    depleted = Dealport("dp_depleted_key", base_url=base_url)
    with pytest.raises(DealportError) as exc_info:
        depleted.find_owner(SAMPLE_UUID_1)
    assert exc_info.value.status == 402
    assert exc_info.value.is_insufficient_balance is True
    assert exc_info.value.code == "insufficient_balance"


def test_cli_credentials_0600_safety_gates_and_exit_codes(mock_dealport_api: dict[str, Any], tmp_path: Path) -> None:
    base_url = mock_dealport_api["base_url"]
    cfg_dir = tmp_path / "cfg"
    out_lines: list[str] = []
    err_lines: list[str] = []

    assert run_cli(["login", "--key", "dp_live_cli_1", "--api-url", base_url], config_dir=cfg_dir, env={}, stdout=out_lines.append, stderr=err_lines.append) == 0
    cred_path = get_credentials_path(config_dir=cfg_dir, env={})
    assert cred_path.is_file()
    assert stat.S_IMODE(cred_path.stat().st_mode) == 0o600
    assert read_stored_credentials(config_dir=cfg_dir, env={})["apiKey"] == "dp_live_cli_1"

    bal_out: list[str] = []
    assert run_cli(["balance"], config_dir=cfg_dir, env={}, stdout=bal_out.append) == 0
    assert "$4.75 available" in "\n".join(bal_out)

    # Avery mutations require --yes
    blocked_err: list[str] = []
    before_count = len(mock_dealport_api["requests"])
    assert run_cli(["avery", "reach-out", "--company", SAMPLE_UUID_1], config_dir=cfg_dir, env={}, stderr=blocked_err.append) == 1
    assert len(mock_dealport_api["requests"]) == before_count
    assert "--yes" in "\n".join(blocked_err)

    assert run_cli(["avery", "reach-out", "--company", SAMPLE_UUID_1, "--yes", "--json"], config_dir=cfg_dir, env={}, stdout=[].append) == 0

    # HTTP 402 returns exit code 2
    depleted_err: list[str] = []
    assert run_cli(["owner", SAMPLE_UUID_1, "--key", "dp_depleted_key", "--api-url", base_url], env={}, stderr=depleted_err.append) == 2
    assert "insufficient_balance" in "\n".join(depleted_err)

    # MCP config print
    mcp_out: list[str] = []
    assert run_cli(["mcp", "json"], env={}, stdout=mcp_out.append) == 0
    assert json.loads("\n".join(mcp_out))["mcpServers"]["dealport"]["url"] == MCP_SERVER_URL

    assert run_cli(["logout"], config_dir=cfg_dir, env={}, stdout=[].append) == 0
    assert clear_stored_credentials(config_dir=cfg_dir, env={}) is False


def test_agent_tool_adapters_openai_anthropic_and_callables(mock_dealport_api: dict[str, Any]) -> None:
    base_url = mock_dealport_api["base_url"]
    dp = Dealport("dp_live_tools", base_url=base_url)

    oa_default = openai_tools()
    oa_names = {t["function"]["name"] for t in oa_default}
    assert "preview_companies" in oa_names
    assert "find_owner" in oa_names
    assert "avery_status" in oa_names
    assert "avery_reach_out" not in oa_names  # opt-in safety default

    oa_with_avery = openai_tools(include_avery_mutations=True)
    assert "avery_reach_out" in {t["function"]["name"] for t in oa_with_avery}

    oa_free_only = openai_tools(include_paid=False)
    free_names = {t["function"]["name"] for t in oa_free_only}
    assert "preview_companies" in free_names
    assert "annotate_companies" in free_names
    assert "search_companies" not in free_names

    claude_defs = anthropic_tools()
    assert all("input_schema" in t and t["input_schema"]["type"] == "object" for t in claude_defs)

    # Execute via dispatch_tool_call with JSON string (OpenAI format) and dict (Anthropic format)
    prev_res = dispatch_tool_call(dp, "preview_companies", '{"state": "OH", "independent": true}')
    assert prev_res["matching_count"] == 1420
    rec_res = dispatch_tool_call(dp, "get_record", {"record_id": SAMPLE_UUID_1})
    assert rec_res["data"]["id"] == SAMPLE_UUID_1

    # Inspectable typed callables for OpenAI Agents SDK / Agno / CrewAI / LangChain
    fns = {fn.__name__: fn for fn in as_callables(dp)}
    find_owner_fn = fns["find_owner"]
    sig = inspect.signature(find_owner_fn)
    assert list(sig.parameters.keys()) == ["company_id", "person"]
    assert sig.parameters["company_id"].default is inspect.Parameter.empty
    assert sig.parameters["person"].default is None

    live_owner = find_owner_fn(SAMPLE_UUID_1, person="Martin Kowalski")
    assert live_owner["email"] == "mkowalski@buckeyeclimate.example"
