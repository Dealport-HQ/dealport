"""Deterministic end-to-end tests for the Dealport Python SDK, CLI, and agent tool adapters.

Runnable with both zero-dependency `python3 -m unittest discover -s python/tests -v`
and `pytest -v python/tests/test_dealport_py.py`.
"""

from __future__ import annotations

import contextlib
import inspect
import json
import stat
import sys
import tempfile
import threading
import unittest
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Iterator

SRC_DIR = Path(__file__).resolve().parents[1] / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from dealport import (  # noqa: E402
    MARKET_RECORD_TYPES,
    MCP_SERVER_URL,
    RECORD_TYPES,
    TOOL_SPECS,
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
from dealport.cli import VERSION as CLI_VERSION, run_cli  # noqa: E402

SAMPLE_UUID_1 = "11111111-2222-3333-4444-555555555555"
SAMPLE_UUID_2 = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
RESEARCH_UUID = "99999999-8888-7777-6666-555555555555"


@contextlib.contextmanager
def running_mock_dealport_api() -> Iterator[dict[str, Any]]:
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
                    "user_agent": self.headers.get("User-Agent", ""),
                    "idempotency_key": self.headers.get("Idempotency-Key", ""),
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

            if parsed_url.path == "/.well-known/skills/dealport/SKILL.md" and self.command == "GET":
                body_bytes = b"---\nname: dealport\n---\n# Dealport\n"
                self.send_response(200)
                self.send_header("Content-Type", "text/markdown; charset=utf-8")
                self.send_header("Content-Length", str(len(body_bytes)))
                self.end_headers()
                self.wfile.write(body_bytes)
                return

            if parsed_url.path == "/api/v1/onboarding/report" and self.command == "POST":
                send_json(200, {"ok": True})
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
                        "needed_usd": 0.15,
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
                            "action_rates_usd": {
                                "preview_companies": 0.0,
                                "record": 0.01,
                                "owner_hit": 0.15,
                                "owner_miss": 0.0,
                                "playbook_check": 0.05,
                                "watch_monthly": 0.05,
                                "research": 0.50,
                                "avery_email": 0.02,
                                "avery_warm_yes": 25.0,
                            },
                        }
                    },
                )
                return

            if parsed_url.path == "/api/v1/companies/preview" and self.command == "POST":
                send_json(
                    200,
                    {
                        "matching_count": 1420,
                        "matching_count_more": False,
                        "sample": [
                            {
                                "id": SAMPLE_UUID_1,
                                "name": "Buckeye Climate Control LLC",
                                "city": "Columbus",
                                "state": "OH",
                            }
                        ],
                        "board_url": "https://app.dealport.com/companies/find?state=OH&naics=238220",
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

            if parsed_url.path == "/api/v1/records" and self.command == "GET":
                if query.get("preview") == "1":
                    send_json(
                        200,
                        {
                            "total_matching": 318,
                            "by_record_type": {"filing": 210, "contract": 108},
                            "sample": [{"id": "rec_fil_0123456789abcdef01234567", "entity_name": "Buckeye Climate Control LLC"}],
                            "cost_usd": 0,
                            "remaining_balance_usd": 4.75,
                            "board_url": "https://app.dealport.com/data/lmm_filings",
                        },
                    )
                    return
                send_json(
                    200,
                    {
                        "data": [
                            {
                                "id": "rec_fil_0123456789abcdef01234567",
                                "kind": "market_record",
                                "record_type": query.get("record_type", "filing"),
                                "subtype": "sec_form_d",
                                "entity_name": "Buckeye Climate Control LLC",
                                "state": query.get("state", "OH"),
                            }
                        ],
                        "next_cursor": None,
                        "cost_usd": 0.01,
                        "remaining_balance_usd": 4.74,
                    },
                )
                return

            if parsed_url.path == f"/api/v1/projects/{SAMPLE_UUID_2}/records" and self.command == "POST":
                send_json(200, {"data": {"project_id": SAMPLE_UUID_2, "added_count": 1}, "cost_usd": 0})
                return

            if parsed_url.path == "/api/v1/outcomes":
                if self.command == "GET":
                    send_json(200, {"data": [{"id": "ev_stage_1", "stage": "meeting"}]})
                    return
                send_json(200, {"ok": True, "stage": (parsed_body or {}).get("stage", "meeting"), "cost_usd": 0})
                return

            if parsed_url.path == "/api/v1/touches" and self.command == "POST":
                send_json(201, {"data": {"touch_id": "tch_1", "logged": True, "cost_usd": 0}})
                return

            if parsed_url.path == "/api/v1/corrections":
                if self.command == "GET":
                    send_json(200, {"data": [], "cost_usd": 0})
                    return
                send_json(201, {"data": {"ok": True, "correction_id": "cor_1"}, "cost_usd": 0})
                return

            if parsed_url.path == "/api/v1/flags":
                if self.command == "GET":
                    send_json(200, {"data": {"count": 1, "flags": [{"id": "fl_1", "status": "open"}]}})
                    return
                if self.command == "POST":
                    send_json(200, {"data": {"flag": {"id": "fl_2", "status": "open"}}})
                    return
                if self.command == "PATCH":
                    send_json(200, {"data": {"ok": True, "status": (parsed_body or {}).get("status")}})
                    return

            if parsed_url.path == f"/api/v1/records/{SAMPLE_UUID_1}/evidence" and self.command == "GET":
                send_json(200, {"data": {"evidence": [{"id": "ev_1", "statement": "Active Ohio trade license"}]}})
                return

            if parsed_url.path.startswith("/api/v1/records/") and self.command == "GET":
                rec_id = urllib.parse.unquote(parsed_url.path.removeprefix("/api/v1/records/"))
                rec_data: dict[str, Any] = {"id": rec_id, "kind": "company", "name": "Buckeye Climate Control LLC"}
                if query.get("include_site") == "1":
                    rec_data["site"] = {"elevation_m": 245, "fema_flood_zone": "X", "nearest_substation_km": 1.4}
                send_json(
                    200,
                    {
                        "data": rec_data,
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

            if parsed_url.path == "/api/v1/properties/lookup" and self.command == "POST":
                send_json(
                    200,
                    {
                        "address": (parsed_body or {}).get("address") or "412 Atlantic Avenue, Brooklyn, NY",
                        "owner_name": "Atlantic Holdings LLC",
                        "apn": "03-01234-0056",
                        "include_permits": bool((parsed_body or {}).get("include_permits")),
                        "cost_usd": 0.03,
                        "remaining_balance_usd": 4.72,
                        "board_url": "https://app.dealport.com/properties/lookup",
                    },
                )
                return

            if parsed_url.path == "/api/v1/owners/resolve" and self.command == "POST":
                send_json(
                    200,
                    {
                        "entity": {
                            "name": (parsed_body or {}).get("llc_name") or "Atlantic Holdings LLC",
                            "state": (parsed_body or {}).get("state") or "NY",
                        },
                        "person": {"name": "Elena Rostova", "role": "Managing Member"},
                        "phone": "+12125550144",
                        "email": "elena@atlanticholdings.example",
                        "cost_usd": 0.15,
                        "remaining_balance_usd": 4.63,
                    },
                )
                return

            if parsed_url.path == "/api/v1/connections":
                if self.command == "GET":
                    send_json(
                        200,
                        {
                            "data": {
                                "profile": {"x_handle": "@buyer_team"},
                                "recent_checks": [],
                            }
                        },
                    )
                    return
                if self.command == "POST":
                    if (parsed_body or {}).get("action") == "save_profile":
                        send_json(
                            200,
                            {
                                "ok": True,
                                "profile": {
                                    "x_handle": (parsed_body or {}).get("x_handle"),
                                    "linkedin_url": (parsed_body or {}).get("linkedin_url"),
                                },
                                "cost_usd": 0,
                            },
                        )
                        return
                    target_info = (parsed_body or {}).get("target") or {}
                    send_json(
                        200,
                        {
                            "person_name": target_info.get("person_name"),
                            "strength": "mutual_follow",
                            "opener": "Both follow @midwest_industrials on X.",
                            "cost_usd": 0.02,
                            "remaining_balance_usd": 4.61,
                        },
                    )
                    return

            if parsed_url.path == "/api/v1/followers/scan" and self.command == "POST":
                send_json(
                    200,
                    {
                        "platform": (parsed_body or {}).get("platform", "x"),
                        "handle": str((parsed_body or {}).get("handle", "")).lstrip("@"),
                        "followers_sampled": int((parsed_body or {}).get("limit") or 100),
                        "leads_found": 6,
                        "leads": [{"name": "Buckeye Climate Control LLC", "company_id": SAMPLE_UUID_1}],
                        "cost_usd": 0.15,
                        "remaining_balance_usd": 4.46,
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
                        "cost_usd": 0.15,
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

            if parsed_url.path == "/api/v1/playbooks":
                if self.command == "GET":
                    pb_id = query.get("playbook_id")
                    if pb_id:
                        send_json(
                            200,
                            {
                                "data": {
                                    "library_playbooks": [
                                        {"template_key": pb_id, "title": "Commercial HVAC Rollup", "kind": "buy_box"}
                                    ],
                                    "workspace_playbooks": [],
                                }
                            },
                        )
                        return
                    send_json(
                        200,
                        {
                            "data": {
                                "library_playbooks": [
                                    {"template_key": "commercial_hvac", "title": "Commercial HVAC Rollup", "kind": "buy_box"}
                                ],
                                "workspace_playbooks": [
                                    {
                                        "solution_version_id": SAMPLE_UUID_1,
                                        "name": "Midwest Mechanical Rubric",
                                        "version_number": 2,
                                    }
                                ],
                            }
                        },
                    )
                    return
                if self.command == "POST":
                    send_json(
                        201,
                        {
                            "data": {
                                "solution_version_id": SAMPLE_UUID_1,
                                "name": (parsed_body or {}).get("name") or "Saved Playbook",
                                "version_number": 3,
                                "applied_project_id": (parsed_body or {}).get("apply_to_project_id"),
                            }
                        },
                    )
                    return

            if parsed_url.path == "/api/v1/projects":
                if self.command == "GET":
                    send_json(
                        200,
                        {
                            "data": [
                                {
                                    "project_id": SAMPLE_UUID_2,
                                    "name": "Ohio HVAC Mandate",
                                    "status": "Active",
                                    "records": 12,
                                    "qualified": 5,
                                }
                            ]
                        },
                    )
                    return
                if self.command == "POST":
                    send_json(
                        201,
                        {
                            "data": {
                                "project_id": SAMPLE_UUID_2,
                                "project_name": (parsed_body or {}).get("name") or "Created Project",
                                "solution_name": (parsed_body or {}).get("template_key") or "Custom Playbook",
                            }
                        },
                    )
                    return

            if parsed_url.path == f"/api/v1/projects/{SAMPLE_UUID_2}/leads" and self.command == "GET":
                send_json(
                    200,
                    {
                        "data": {
                            "project": {"project_id": SAMPLE_UUID_2, "name": "Ohio HVAC Mandate"},
                            "showing": query.get("show", "qualified"),
                            "total": 1,
                            "leads": [{"rank": 1, "name": "Buckeye Climate Control LLC", "record_id": SAMPLE_UUID_1, "score": 92}],
                        }
                    },
                )
                return

            if parsed_url.path == f"/api/v1/projects/{SAMPLE_UUID_2}/source":
                if self.command == "GET":
                    send_json(
                        200,
                        {
                            "data": {
                                "project_id": SAMPLE_UUID_2,
                                "enabled": True,
                                "cadence": "weekly",
                                "weekly_quota": 25,
                                "monthly_budget_usd": 50.0,
                            }
                        },
                    )
                    return
                if self.command == "PATCH":
                    body_dict = parsed_body or {}
                    send_json(
                        200,
                        {
                            "data": {
                                "project_id": SAMPLE_UUID_2,
                                "enabled": body_dict.get("enabled", True),
                                "cadence": body_dict.get("cadence", "weekly"),
                                "weekly_quota": body_dict.get("weekly_quota", 25),
                                "monthly_budget_usd": body_dict["monthly_budget_usd"]
                                if "monthly_budget_usd" in body_dict
                                else 50.0,
                            }
                        },
                    )
                    return

            if parsed_url.path == f"/api/v1/projects/{SAMPLE_UUID_2}/runs" and self.command == "POST":
                body_dict = parsed_body or {}
                count_num = int(body_dict.get("count", 10))
                quoted_only = body_dict.get("confirm_max_usd") is None
                send_json(
                    200 if quoted_only else 202,
                    {
                        "data": {
                            "project_id": SAMPLE_UUID_2,
                            "batch_id": None if quoted_only else "batch_py_001",
                            "quoted_only": quoted_only,
                            "status": "quoted" if quoted_only else "running",
                            "count": count_num,
                            "total_usd": round(count_num * 0.05, 2),
                            "cost_usd": 0 if quoted_only else round(count_num * 0.05, 2),
                        }
                    },
                )
                return

            if parsed_url.path == f"/api/v1/projects/{SAMPLE_UUID_2}/runs/batch_py_001" and self.command == "GET":
                send_json(
                    200,
                    {
                        "data": {
                            "project_id": SAMPLE_UUID_2,
                            "batch_id": "batch_py_001",
                            "status": "done",
                            "total_count": 10,
                            "completed_count": 10,
                            "qualified_count": 4,
                        }
                    },
                )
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
                    if (parsed_body or {}).get("action") == "test":
                        send_json(200, {"data": {"ok": True, "tested": (parsed_body or {}).get("webhook_id")}})
                        return
                    send_json(201, {"data": {"webhook": {"id": "wh_2", "target_url": parsed_body.get("target_url")}}})
                    return
                if self.command == "PATCH":
                    send_json(200, {"data": {"webhook": {"id": (parsed_body or {}).get("webhook_id"), "active": (parsed_body or {}).get("active", True)}}})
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


class TestDealportPythonSdkAndCli(unittest.TestCase):
    def setUp(self) -> None:
        self._stack = contextlib.ExitStack()
        self.api = self._stack.enter_context(running_mock_dealport_api())
        self.tmp_dir = Path(self._stack.enter_context(tempfile.TemporaryDirectory()))

    def tearDown(self) -> None:
        self._stack.close()

    def test_sdk_full_lifecycle_rate_card_and_402_error(self) -> None:
        base_url = self.api["base_url"]
        dp = Dealport("dp_live_py_sdk", base_url=base_url)

        self.assertEqual(__version__, "0.1.10")
        self.assertEqual(CLI_VERSION, "0.1.10")
        self.assertIs(dp.health()["ok"], True)
        self.assertEqual(self.api["requests"][-1]["user_agent"], "dealport-python/0.1.10")
        bal = dp.balance()["data"]
        self.assertEqual(bal["available_usd"], 4.75)
        self.assertEqual(bal["action_rates_usd"]["owner_hit"], 0.15)
        self.assertEqual(bal["action_rates_usd"]["avery_email"], 0.02)
        self.assertEqual(bal["action_rates_usd"]["avery_warm_yes"], 25.0)

        preview = dp.preview_companies(state="oh", naics=["238220"], min_employees=15, independent=True)
        self.assertEqual(preview["matching_count"], 1420)
        self.assertEqual(self.api["requests"][-1]["body"]["state"], "OH")

        companies = dp.search_companies(state="OH", naics="238220", limit=5)
        self.assertEqual(companies["data"][0]["id"], SAMPLE_UUID_1)

        buildings = dp.search_buildings("bk", min_units=20, loan_due_by=2027, loan_holder="bank")
        self.assertEqual(buildings["data"][0]["borough"], "BK")

        quote = dp.research_building_owners(["3012340056"])
        self.assertIs(quote["data"]["quoted_only"], True)
        started_bldg = dp.research_building_owners(["3012340056"], confirm_max_usd=0.05)
        self.assertIs(started_bldg["data"]["quoted_only"], False)

        rec = dp.get_record(SAMPLE_UUID_1)
        self.assertEqual(rec["data"]["name"], "Buckeye Climate Control LLC")
        ev = dp.get_record_evidence(SAMPLE_UUID_1)
        self.assertEqual(len(ev["data"]["evidence"]), 1)

        pages = dp.fetch_company_pages([SAMPLE_UUID_1, "buckeyeclimate.example"], paths=["/", "/about"], force_refresh=True)
        self.assertEqual(pages["data"]["count"], 1)

        matched = dp.match_company_list(csv="name,domain\nBuckeye,buckeyeclimate.example\n", watch=True, project_name="Ohio")
        self.assertEqual(matched["data"]["matched_count"], 1)
        self.assertEqual(matched["data"]["cost_usd"], 0.05)

        owner = dp.find_owner(SAMPLE_UUID_1)
        self.assertEqual(owner["phone"], "+16145550199")
        self.assertEqual(owner["cost_usd"], 0.15)
        contact = dp.find_contact(SAMPLE_UUID_1, person="Jane Kowalski", role="CFO")
        self.assertEqual(contact["person"]["role"], "CFO")
        self.assertEqual(contact["cost_usd"], 0.15)

        research = dp.research_company(SAMPLE_UUID_1, poll=True, poll_interval_sec=0.02)
        self.assertEqual(research["data"]["status"], "done")
        self.assertEqual(research["data"]["fields"]["owner_name"]["value"], "Martin Kowalski")

        self.assertIs(dp.annotate_companies(company_id=SAMPLE_UUID_1, score=93, verdict="priority", rationale="Strong fit")["data"]["ok"], True)
        self.assertEqual(dp.watch_companies([SAMPLE_UUID_1], project_name="Ohio")["data"]["watched_count"], 1)
        self.assertEqual(dp.what_changed(days=7)["data"]["changed_count"], 1)

        self.assertEqual(len(dp.list_watch_webhooks()["data"]["webhooks"]), 1)
        created_wh = dp.create_watch_webhook("https://hooks.example.com/dp", name="Alerts")
        self.assertEqual(created_wh["data"]["webhook"]["id"], "wh_2")
        self.assertIs(dp.delete_watch_webhook("wh_2")["data"]["deleted"], True)

        self.assertEqual(dp.list_blocklist()["data"]["count"], 1)
        self.assertEqual(dp.add_blocklist(["competitor.example"], reason="nda")["data"]["added"], 1)
        self.assertEqual(dp.remove_blocklist(domain="competitor.example")["data"]["removed"], 1)

        self.assertEqual(dp.avery_status()["data"]["warm_yes_pending"], 1)
        reach_out_res = dp.avery_reach_out(company_id=SAMPLE_UUID_1, intent="acquisition")
        self.assertEqual(reach_out_res["data"]["action"], "reach_out")
        self.assertEqual(reach_out_res["data"]["cost_usd"], 0.02)
        self.assertEqual(dp.avery_accept_intro("conv_123")["data"]["cost_usd"], 25.0)

        depleted = Dealport("dp_depleted_key", base_url=base_url)
        with self.assertRaises(DealportError) as ctx:
            depleted.find_owner(SAMPLE_UUID_1)
        self.assertEqual(ctx.exception.status, 402)
        self.assertIs(ctx.exception.is_insufficient_balance, True)
        self.assertEqual(ctx.exception.code, "insufficient_balance")

    def test_sdk_playbooks_and_projects_lifecycle(self) -> None:
        dp = Dealport("dp_live_py_sdk", base_url=self.api["base_url"])

        self.assertEqual(len(dp.playbooks.list()["data"]["workspace_playbooks"]), 1)
        self.assertEqual(dp.playbooks.get("commercial_hvac")["data"]["library_playbooks"][0]["template_key"], "commercial_hvac")
        saved_pb = dp.playbooks.save(
            name="Py Playbook",
            template_key="commercial_hvac",
            rules=[{"label": "Independent", "required": True}],
            ranking_factors=[{"label": "Scale", "weight": 20}],
            fields=[{"key": "tech_count", "type": "number"}],
            field_checks=[{"field": "tech_count", "op": "gte", "value": 15}],
            change_note="Initial rubric",
            apply_to_project_id=SAMPLE_UUID_2,
        )
        self.assertEqual(saved_pb["data"]["version_number"], 3)
        self.assertEqual(saved_pb["data"]["applied_project_id"], SAMPLE_UUID_2)

        self.assertEqual(dp.projects.list()["data"][0]["project_id"], SAMPLE_UUID_2)
        self.assertEqual(dp.projects.leads(SAMPLE_UUID_2, show="all")["data"]["showing"], "all")
        created_proj = dp.projects.create(
            "Py Rollup",
            template_key="commercial_hvac",
            company_search={"state": "oh", "naics": ["238220"], "independent": True},
            weekly_quota=25,
            monthly_budget_usd=None,
            idempotency_key="py_idem_1",
        )
        self.assertEqual(created_proj["data"]["project_id"], SAMPLE_UUID_2)
        self.assertEqual(self.api["requests"][-1]["idempotency_key"], "py_idem_1")
        self.assertIsNone(self.api["requests"][-1]["body"]["monthly_budget_usd"])
        self.assertEqual(self.api["requests"][-1]["body"]["company_search"]["state"], "OH")

        self.assertEqual(dp.projects.source(SAMPLE_UUID_2)["data"]["weekly_quota"], 25)
        self.assertIsNone(dp.projects.source(SAMPLE_UUID_2, weekly_quota=40, monthly_budget_usd=None)["data"]["monthly_budget_usd"])
        self.assertIs(dp.projects.run(SAMPLE_UUID_2, count=10)["data"]["quoted_only"], True)
        started_run = dp.projects.run(SAMPLE_UUID_2, count=10, confirm_max_usd=0.50)
        self.assertEqual(started_run["data"]["batch_id"], "batch_py_001")
        self.assertEqual(dp.projects.run_status(SAMPLE_UUID_2, "batch_py_001")["data"]["qualified_count"], 4)

    def test_cli_credentials_0600_safety_gates_and_exit_codes(self) -> None:
        base_url = self.api["base_url"]
        cfg_dir = self.tmp_dir / "cfg"
        out_lines: list[str] = []
        err_lines: list[str] = []

        self.assertEqual(
            run_cli(["login", "--key", "dp_live_cli_1", "--api-url", base_url], config_dir=cfg_dir, env={}, stdout=out_lines.append, stderr=err_lines.append),
            0,
        )
        cred_path = get_credentials_path(config_dir=cfg_dir, env={})
        self.assertTrue(cred_path.is_file())
        self.assertEqual(stat.S_IMODE(cred_path.stat().st_mode), 0o600)
        self.assertEqual(read_stored_credentials(config_dir=cfg_dir, env={})["apiKey"], "dp_live_cli_1")

        bal_out: list[str] = []
        self.assertEqual(run_cli(["balance"], config_dir=cfg_dir, env={}, stdout=bal_out.append), 0)
        self.assertIn("$4.75 available", "\n".join(bal_out))

        # Avery mutations require --yes
        blocked_err: list[str] = []
        before_count = len(self.api["requests"])
        self.assertEqual(run_cli(["avery", "reach-out", "--company", SAMPLE_UUID_1], config_dir=cfg_dir, env={}, stderr=blocked_err.append), 1)
        self.assertEqual(len(self.api["requests"]), before_count)
        self.assertIn("--yes", "\n".join(blocked_err))

        self.assertEqual(run_cli(["avery", "reach-out", "--company", SAMPLE_UUID_1, "--yes", "--json"], config_dir=cfg_dir, env={}, stdout=[].append), 0)

        # HTTP 402 returns exit code 2
        depleted_err: list[str] = []
        self.assertEqual(run_cli(["owner", SAMPLE_UUID_1, "--key", "dp_depleted_key", "--api-url", base_url], env={}, stderr=depleted_err.append), 2)
        self.assertIn("insufficient_balance", "\n".join(depleted_err))

        # MCP config print
        mcp_out: list[str] = []
        self.assertEqual(run_cli(["mcp", "json"], env={}, stdout=mcp_out.append), 0)
        self.assertEqual(json.loads("\n".join(mcp_out))["mcpServers"]["dealport"]["url"], MCP_SERVER_URL)

        self.assertEqual(run_cli(["logout"], config_dir=cfg_dir, env={}, stdout=[].append), 0)
        self.assertIs(clear_stored_credentials(config_dir=cfg_dir, env={}), False)

    def test_cli_playbooks_and_projects_commands(self) -> None:
        env = {"DP_API_KEY": "dp_live_cli_2", "DP_API_URL": self.api["base_url"]}

        ver_out: list[str] = []
        self.assertEqual(run_cli(["--version"], env={}, stdout=ver_out.append), 0)
        self.assertEqual(ver_out, ["0.1.10"])

        pb_out: list[str] = []
        self.assertEqual(run_cli(["playbooks", "list"], env=env, stdout=pb_out.append), 0)
        self.assertIn("Library Playbooks: 1", "\n".join(pb_out))

        pb_get_out: list[str] = []
        self.assertEqual(run_cli(["playbooks", "get", "commercial_hvac", "--json"], env=env, stdout=pb_get_out.append), 0)
        self.assertEqual(json.loads("\n".join(pb_get_out))["data"]["library_playbooks"][0]["template_key"], "commercial_hvac")

        pb_save_out: list[str] = []
        self.assertEqual(
            run_cli(
                [
                    "playbooks",
                    "save",
                    "--name",
                    "CLI Rubric",
                    "--rule-json",
                    '{"label":"B2B","required":true}',
                    "--factor-json",
                    '{"label":"Tenure","weight":15}',
                ],
                env=env,
                stdout=pb_save_out.append,
            ),
            0,
        )
        self.assertIn('Saved Playbook "CLI Rubric" v3', "\n".join(pb_save_out))

        proj_list_out: list[str] = []
        self.assertEqual(run_cli(["projects", "list"], env=env, stdout=proj_list_out.append), 0)
        self.assertIn("Projects: 1", "\n".join(proj_list_out))

        proj_leads_out: list[str] = []
        self.assertEqual(run_cli(["projects", "leads", SAMPLE_UUID_2, "--show", "qualified", "--json"], env=env, stdout=proj_leads_out.append), 0)
        self.assertEqual(json.loads("\n".join(proj_leads_out))["data"]["total"], 1)

        proj_create_out: list[str] = []
        self.assertEqual(
            run_cli(
                [
                    "projects",
                    "create",
                    "--name",
                    "CLI Project",
                    "--state",
                    "OH",
                    "--naics",
                    "238220",
                    "--weekly-quota",
                    "20",
                    "--monthly-budget-usd",
                    "60",
                ],
                env=env,
                stdout=proj_create_out.append,
            ),
            0,
        )
        self.assertIn('Project "CLI Project"', "\n".join(proj_create_out))

        proj_src_get: list[str] = []
        self.assertEqual(run_cli(["projects", "source", SAMPLE_UUID_2, "--json"], env=env, stdout=proj_src_get.append), 0)
        self.assertEqual(json.loads("\n".join(proj_src_get))["data"]["cadence"], "weekly")

        proj_src_patch: list[str] = []
        self.assertEqual(
            run_cli(
                ["projects", "source", SAMPLE_UUID_2, "--weekly-quota", "35", "--monthly-budget-usd", "null", "--json"],
                env=env,
                stdout=proj_src_patch.append,
            ),
            0,
        )
        self.assertIsNone(json.loads("\n".join(proj_src_patch))["data"]["monthly_budget_usd"])

        proj_run_quote: list[str] = []
        self.assertEqual(run_cli(["projects", "run", SAMPLE_UUID_2, "--count", "10", "--json"], env=env, stdout=proj_run_quote.append), 0)
        self.assertIs(json.loads("\n".join(proj_run_quote))["data"]["quoted_only"], True)

        proj_run_start: list[str] = []
        self.assertEqual(
            run_cli(
                ["projects", "run", SAMPLE_UUID_2, "--count", "10", "--confirm-max-usd", "0.50", "--json"],
                env=env,
                stdout=proj_run_start.append,
            ),
            0,
        )
        self.assertEqual(json.loads("\n".join(proj_run_start))["data"]["batch_id"], "batch_py_001")

        proj_status_out: list[str] = []
        self.assertEqual(
            run_cli(
                ["projects", "run-status", SAMPLE_UUID_2, "batch_py_001", "--json"],
                env=env,
                stdout=proj_status_out.append,
            ),
            0,
        )
        self.assertEqual(json.loads("\n".join(proj_status_out))["data"]["qualified_count"], 4)

    def test_agent_tool_adapters_openai_anthropic_and_callables(self) -> None:
        dp = Dealport("dp_live_tools", base_url=self.api["base_url"])

        oa_default = openai_tools()
        oa_names = {t["function"]["name"] for t in oa_default}
        self.assertIn("preview_companies", oa_names)
        self.assertIn("find_owner", oa_names)
        self.assertIn("list_playbooks", oa_names)
        self.assertIn("save_playbook", oa_names)
        self.assertIn("create_project", oa_names)
        self.assertIn("run_project", oa_names)
        self.assertIn("project_run_status", oa_names)
        self.assertIn("avery_status", oa_names)
        self.assertNotIn("avery_reach_out", oa_names)  # opt-in safety default

        oa_with_avery = openai_tools(include_avery_mutations=True)
        self.assertIn("avery_reach_out", {t["function"]["name"] for t in oa_with_avery})

        oa_free_only = openai_tools(include_paid=False)
        free_names = {t["function"]["name"] for t in oa_free_only}
        self.assertIn("preview_companies", free_names)
        self.assertIn("annotate_companies", free_names)
        self.assertIn("list_playbooks", free_names)
        self.assertIn("create_project", free_names)
        self.assertNotIn("search_companies", free_names)
        self.assertNotIn("run_project", free_names)

        claude_defs = anthropic_tools()
        self.assertTrue(all("input_schema" in t and t["input_schema"]["type"] == "object" for t in claude_defs))

        # Execute via dispatch_tool_call with JSON string (OpenAI format) and dict (Anthropic format)
        prev_res = dispatch_tool_call(dp, "preview_companies", '{"state": "OH", "independent": true}')
        self.assertEqual(prev_res["matching_count"], 1420)
        rec_res = dispatch_tool_call(dp, "get_record", {"record_id": SAMPLE_UUID_1})
        self.assertEqual(rec_res["data"]["id"], SAMPLE_UUID_1)
        pb_res = dispatch_tool_call(dp, "list_playbooks", "{}")
        self.assertEqual(len(pb_res["data"]["library_playbooks"]), 1)
        run_status_res = dispatch_tool_call(dp, "project_run_status", {"project_id": SAMPLE_UUID_2, "batch_id": "batch_py_001"})
        self.assertEqual(run_status_res["data"]["status"], "done")

        # Inspectable typed callables for OpenAI Agents SDK / Agno / CrewAI / LangChain
        fns = {fn.__name__: fn for fn in as_callables(dp)}
        find_owner_fn = fns["find_owner"]
        sig = inspect.signature(find_owner_fn)
        self.assertEqual(list(sig.parameters.keys()), ["company_id", "person"])
        self.assertIs(sig.parameters["company_id"].default, inspect.Parameter.empty)
        self.assertIsNone(sig.parameters["person"].default)

        live_owner = find_owner_fn(SAMPLE_UUID_1, person="Martin Kowalski")
        self.assertEqual(live_owner["email"], "mkowalski@buckeyeclimate.example")

        # Verify v0.1.10 47/47 MCP tools parity (matching JS SDK & live MCP server)
        all_with_avery = openai_tools(include_avery_mutations=True)
        self.assertEqual(len(TOOL_SPECS), 47)
        self.assertEqual(len(all_with_avery), 47)
        js_tools_raw = (SRC_DIR.parents[1] / "src" / "tools.mjs").read_text(encoding="utf-8")
        import re as _re
        js_tool_names = sorted(_re.findall(r'^\s*name:\s*"([a-z0-9_]+)"', js_tools_raw, _re.M))
        py_tool_names = sorted(spec["name"] for spec in TOOL_SPECS)
        self.assertEqual(py_tool_names, js_tool_names)
        self.assertEqual(len(py_tool_names), 47)

        self.assertIn("account_balance", oa_names)
        self.assertIn("preview_market_records", oa_names)
        self.assertIn("search_market_records", oa_names)
        self.assertIn("lookup_property", oa_names)
        self.assertIn("resolve_llc_owner", oa_names)
        self.assertIn("find_connection", oa_names)
        self.assertIn("scan_followers", oa_names)

        # Legacy aliases remain dispatchable
        self.assertEqual(dispatch_tool_call(dp, "balance", {})["data"]["available_usd"], 4.75)
        self.assertEqual(len(dispatch_tool_call(dp, "get_record_evidence", {"record_id": SAMPLE_UUID_1})["data"]["evidence"]), 1)

        mkt_prev = dispatch_tool_call(dp, "preview_market_records", {"record_type": "filing", "state": "OH"})
        self.assertEqual(mkt_prev["total_matching"], 318)
        mkt_search = dispatch_tool_call(dp, "search_market_records", {"record_type": "filing", "state": "OH"})
        self.assertEqual(len(mkt_search["data"]), 1)
        self.assertEqual(dp.get_market_record("rec_fil_0123456789abcdef01234567")["data"]["id"], "rec_fil_0123456789abcdef01234567")
        self.assertEqual(dispatch_tool_call(dp, "add_to_project", {"project_id": SAMPLE_UUID_2, "company_ids": [SAMPLE_UUID_1]})["data"]["project_id"], SAMPLE_UUID_2)
        self.assertEqual(dispatch_tool_call(dp, "save_project_search", {"project_id": SAMPLE_UUID_2, "weekly_quota": 35})["data"]["weekly_quota"], 35)
        self.assertIs(dispatch_tool_call(dp, "get_annotations", {"verdict": "priority"})["data"]["ok"], True)
        self.assertIs(dispatch_tool_call(dp, "toggle_watch_webhook", {"webhook_id": "wh_1", "active": True})["data"]["webhook"]["active"], True)
        self.assertEqual(dispatch_tool_call(dp, "test_watch_webhook", {"webhook_id": "wh_1"})["data"]["tested"], "wh_1")
        self.assertEqual(dispatch_tool_call(dp, "set_record_stage", {"company_id": SAMPLE_UUID_1, "project_id": SAMPLE_UUID_2, "stage": "meeting"})["stage"], "meeting")
        self.assertIs(dispatch_tool_call(dp, "log_touch", {"record": SAMPLE_UUID_1, "how": "call", "said": "Spoke"})["data"]["logged"], True)
        self.assertIs(dispatch_tool_call(dp, "correct_record_fact", {"company_id": SAMPLE_UUID_1, "fact": "owner_phone", "right_value": "+16145550177"})["data"]["ok"], True)
        self.assertEqual(dispatch_tool_call(dp, "flag_company_fact", {"company_id": SAMPLE_UUID_1, "flag_type": "wrong_contact", "summary": "Updated main line"})["data"]["flag"]["status"], "open")
        self.assertEqual(dispatch_tool_call(dp, "list_company_flags", {"company_id": SAMPLE_UUID_1})["data"]["count"], 1)

        rec_cli_out: list[str] = []
        self.assertEqual(
            run_cli(["records", "--type", "filing", "--state", "OH", "--preview"], env={"DP_API_KEY": "dp_live_tools", "DP_API_URL": self.api["base_url"]}, stdout=rec_cli_out.append),
            0,
        )
        self.assertIn("Matching market records: 318", "\n".join(rec_cli_out))

        prop_res = dispatch_tool_call(dp, "lookup_property", {"address": "412 Atlantic Ave", "state": "NY", "include_permits": True})
        self.assertEqual(prop_res["owner_name"], "Atlantic Holdings LLC")
        self.assertIs(prop_res["include_permits"], True)

        llc_res = dispatch_tool_call(dp, "resolve_llc_owner", {"llc_name": "Atlantic Holdings LLC", "state": "NY"})
        self.assertEqual(llc_res["person"]["name"], "Elena Rostova")

        conn_res = dispatch_tool_call(dp, "find_connection", {"person_name": "Elena Rostova", "my_x_handle": "@buyer_team"})
        self.assertEqual(conn_res["strength"], "mutual_follow")

        scan_res = dispatch_tool_call(dp, "scan_followers", {"platform": "x", "handle": "@hvac_weekly", "limit": 100})
        self.assertEqual(scan_res["leads_found"], 6)

    def test_v015_and_v016_sdk_and_cli_parity(self) -> None:
        import io

        base_url = self.api["base_url"]
        dp = Dealport("dp_live_py_v016", base_url=base_url)

        # Direct SDK v0.1.5 methods
        parcel = dp.lookup_property("412 Atlantic Avenue, Brooklyn, NY", include_permits=True)
        self.assertEqual(parcel["cost_usd"], 0.03)
        unmasked = dp.resolve_llc_owner("Atlantic Holdings LLC", state="NY")
        self.assertEqual(unmasked["email"], "elena@atlanticholdings.example")
        delegated = dp.find_owner({"llc_name": "Atlantic Holdings LLC", "state": "NY"})
        self.assertEqual(delegated["person"]["role"], "Managing Member")
        saved_prof = dp.save_social_profile(x_handle="@deal_team", linkedin_url="https://linkedin.com/in/deal")
        self.assertIs(saved_prof["ok"], True)
        self.assertEqual(dp.get_connections()["data"]["profile"]["x_handle"], "@buyer_team")
        warm = dp.find_connection("Elena Rostova", company_name="Atlantic Holdings LLC", my_x_handle="@deal_team")
        self.assertEqual(warm["cost_usd"], 0.02)
        followers = dp.scan_followers("@hvac_weekly", platform="x", limit=100, icp_prompt="Commercial HVAC")
        self.assertEqual(followers["cost_usd"], 0.15)

        # CLI v0.1.5 commands
        env_cli = {"DP_API_KEY": "dp_live_py_v016", "DP_API_URL": base_url}
        prop_out: list[str] = []
        self.assertEqual(run_cli(["property", "412 Atlantic Avenue", "--state", "NY", "--permits"], env=env_cli, stdout=prop_out.append), 0)
        self.assertIn("Atlantic Holdings LLC", "\n".join(prop_out))

        llc_out: list[str] = []
        self.assertEqual(run_cli(["llc", "Atlantic Holdings LLC", "--state", "NY"], env=env_cli, stdout=llc_out.append), 0)
        self.assertIn("Elena Rostova", "\n".join(llc_out))

        conn_out: list[str] = []
        self.assertEqual(run_cli(["connections", "check", "Elena Rostova", "--company", "Atlantic Holdings LLC"], env=env_cli, stdout=conn_out.append), 0)
        self.assertIn("mutual_follow", "\n".join(conn_out))

        foll_out: list[str] = []
        self.assertEqual(run_cli(["followers", "@hvac_weekly", "--platform", "x", "--limit", "100"], env=env_cli, stdout=foll_out.append), 0)
        self.assertIn("6 leads from 100 sampled", "\n".join(foll_out))

        # CLI v0.1.6 one-prompt connect (--api-key-stdin) + doctor --proof without echoing secrets
        temp_home = self.tmp_dir / "home_onb"
        (temp_home / ".codex").mkdir(parents=True, exist_ok=True)
        (temp_home / ".claude.json").write_text(json.dumps({"theme": "dark"}), encoding="utf-8")
        cfg_dir = temp_home / ".config" / "dealport"

        secret = "dp_live_pyOnePromptOnboardingSecretKey987"
        stdin_stream = io.StringIO(f"{secret}\n")
        out_connect: list[str] = []
        err_connect: list[str] = []

        rc_connect = run_cli(
            [
                "connect",
                "--all",
                "--api-key-stdin",
                "--base-url",
                base_url,
                "--attempt-id",
                "onb_py_attempt_123",
                "--token-id",
                "tok_py_token_456",
            ],
            config_dir=cfg_dir,
            env={"HOME": str(temp_home)},
            stdin=stdin_stream,
            stdout=out_connect.append,
            stderr=err_connect.append,
        )
        self.assertEqual(rc_connect, 0)
        self.assertNotIn(secret, "\n".join(out_connect + err_connect))
        self.assertEqual(stat.S_IMODE((temp_home / ".claude.json").stat().st_mode), 0o600)
        self.assertEqual(stat.S_IMODE((temp_home / ".codex" / "config.toml").stat().st_mode), 0o600)

        # Verify snake_case credentials compatibility too
        cred_json = json.loads((cfg_dir / "credentials.json").read_text(encoding="utf-8"))
        self.assertEqual(cred_json["api_key"], secret)
        self.assertEqual(cred_json["apiKey"], secret)

        out_doctor: list[str] = []
        rc_doctor = run_cli(
            [
                "doctor",
                "--proof",
                "--attempt-id",
                "onb_py_attempt_123",
                "--token-id",
                "tok_py_token_456",
            ],
            config_dir=cfg_dir,
            env={"HOME": str(temp_home)},
            stdout=out_doctor.append,
            stderr=[].append,
        )
        self.assertEqual(rc_doctor, 0)
        self.assertIn("Buckeye Climate Control LLC (Columbus, OH)", "\n".join(out_doctor))
        report_reqs = [r["body"]["stage"] for r in self.api["requests"] if r["pathname"] == "/api/v1/onboarding/report"]
        self.assertEqual(report_reqs, ["configured", "proof_passed"])

    def test_v018_wave6_signals_record_types_and_site_screening(self) -> None:
        base_url = self.api["base_url"]
        dp = Dealport("dp_live_py_v018", base_url=base_url)
        env_cli = {"DP_API_KEY": "dp_live_py_v018", "DP_API_URL": base_url}

        self.assertEqual(
            MARKET_RECORD_TYPES,
            (
                "company_record",
                "filing",
                "manifest",
                "contract",
                "tax_document",
                "permit",
                "company_document",
                "hiring_signal",
                "news_signal",
            ),
        )
        self.assertEqual(RECORD_TYPES, MARKET_RECORD_TYPES)

        comp_prev_out: list[str] = []
        self.assertEqual(
            run_cli(
                [
                    "companies",
                    "--state",
                    "OH",
                    "--query",
                    "commercial HVAC",
                    "--exclude-franchises",
                    "--founded-before",
                    "2006",
                    "--signals",
                    "hiring_signal,news_signal",
                    "--signal-days",
                    "90",
                    "--preview",
                    "--json",
                ],
                env=env_cli,
                stdout=comp_prev_out.append,
            ),
            0,
        )
        last_req = self.api["requests"][-1]
        self.assertEqual(last_req["pathname"], "/api/v1/companies/preview")
        self.assertEqual(last_req["body"]["q"], "commercial HVAC")
        self.assertIs(last_req["body"]["exclude_franchises"], True)
        self.assertEqual(last_req["body"]["founded_before"], "2006")
        self.assertEqual(last_req["body"]["signals"], ["hiring_signal", "news_signal"])
        self.assertEqual(last_req["body"]["signal_days"], "90")

        comp_search_out: list[str] = []
        self.assertEqual(
            run_cli(
                ["companies", "--state", "OH", "--query", "Buckeye", "--exclude-franchises", "--founded-before", "2006", "--json"],
                env=env_cli,
                stdout=comp_search_out.append,
            ),
            0,
        )
        self.assertEqual(self.api["requests"][-1]["pathname"], "/api/v1/companies")
        self.assertEqual(self.api["requests"][-1]["query"]["q"], "Buckeye")
        self.assertEqual(self.api["requests"][-1]["query"]["exclude_franchises"], "1")
        self.assertEqual(self.api["requests"][-1]["query"]["founded_before"], "2006")

        hiring_out: list[str] = []
        self.assertEqual(run_cli(["records", "--type", "hiring_signal", "--state", "OH", "--json"], env=env_cli, stdout=hiring_out.append), 0)
        self.assertEqual(json.loads("\n".join(hiring_out))["data"][0]["record_type"], "hiring_signal")

        news_out: list[str] = []
        self.assertEqual(run_cli(["records", "--type", "news_signal", "--state", "OH", "--json"], env=env_cli, stdout=news_out.append), 0)
        self.assertEqual(json.loads("\n".join(news_out))["data"][0]["record_type"], "news_signal")

        bad_err: list[str] = []
        self.assertEqual(run_cli(["records", "--type", "bad_family"], env=env_cli, stderr=bad_err.append), 1)
        self.assertIn("hiring_signal, news_signal", "\n".join(bad_err))

        site_out: list[str] = []
        self.assertEqual(run_cli(["get-record", SAMPLE_UUID_1, "--include-site", "--json"], env=env_cli, stdout=site_out.append), 0)
        self.assertEqual(self.api["requests"][-1]["query"]["include_site"], "1")
        self.assertEqual(json.loads("\n".join(site_out))["data"]["site"]["fema_flood_zone"], "X")

        tool_site = dispatch_tool_call(dp, "get_record", {"id": SAMPLE_UUID_1, "include_site": True})
        self.assertEqual(tool_site["data"]["site"]["elevation_m"], 245)

        fns = {fn.__name__: fn for fn in as_callables(dp)}
        self.assertIn("include_site", inspect.signature(fns["get_record"]).parameters)
        for tool_name in ("preview_companies", "search_companies"):
            params = inspect.signature(fns[tool_name]).parameters
            for expected_param in ("signals", "signal_days", "founded_before", "exclude_franchises"):
                self.assertIn(expected_param, params)


if __name__ == "__main__":
    unittest.main()
