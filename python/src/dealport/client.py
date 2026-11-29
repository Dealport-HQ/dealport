"""Synchronous zero-dependency Dealport REST API client (Python >= 3.10)."""

from __future__ import annotations

import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Literal, Mapping, Sequence

DEFAULT_BASE_URL = "https://app.dealport.com"
MCP_SERVER_URL = "https://app.dealport.com/api/mcp"
LLMS_TXT_URL = "https://app.dealport.com/llms.txt"
SDK_VERSION = "0.1.10"

_UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.IGNORECASE)
_UNSET = object()


class DealportError(Exception):
    """Structured error raised on non-2xx Dealport API responses or local validation errors."""

    def __init__(
        self,
        *,
        status: int = 0,
        code: str | None = None,
        message: str | None = None,
        payload: dict[str, Any] | None = None,
    ) -> None:
        self.status = int(status or 0)
        self.payload = payload
        inferred_code = (
            code
            or (payload.get("code") if isinstance(payload, dict) else None)
            or (payload.get("error") if isinstance(payload, dict) else None)
            or (f"http_{self.status}" if self.status else "request_failed")
        )
        self.code = str(inferred_code)
        inferred_message = (
            message
            or (payload.get("message") if isinstance(payload, dict) else None)
            or f"Dealport API error ({self.status or self.code})"
        )
        self.message = str(inferred_message)
        self.is_insufficient_balance = self.status == 402
        super().__init__(self.message)


def get_credentials_path(
    *,
    config_dir: str | os.PathLike[str] | None = None,
    env: Mapping[str, str] | None = None,
) -> Path:
    environment = os.environ if env is None else env
    if config_dir:
        base_dir = Path(config_dir)
    elif environment.get("DP_CONFIG_DIR"):
        base_dir = Path(environment["DP_CONFIG_DIR"])
    elif environment.get("XDG_CONFIG_HOME"):
        base_dir = Path(environment["XDG_CONFIG_HOME"]) / "dealport"
    else:
        base_dir = Path.home() / ".config" / "dealport"
    return base_dir / "credentials.json"


def read_stored_credentials(
    *,
    config_dir: str | os.PathLike[str] | None = None,
    env: Mapping[str, str] | None = None,
) -> dict[str, str] | None:
    cred_path = get_credentials_path(config_dir=config_dir, env=env)
    if not cred_path.is_file():
        return None
    try:
        parsed = json.loads(cred_path.read_text(encoding="utf-8"))
    except Exception:
        return None
    if not isinstance(parsed, dict):
        return None
    raw_key = parsed.get("apiKey") if isinstance(parsed.get("apiKey"), str) and parsed["apiKey"].strip() else parsed.get("api_key")
    if not isinstance(raw_key, str) or not raw_key.strip():
        return None
    out: dict[str, str] = {"apiKey": raw_key.strip()}
    raw_base = parsed.get("baseUrl") if isinstance(parsed.get("baseUrl"), str) and parsed["baseUrl"].strip() else parsed.get("api_url")
    if isinstance(raw_base, str) and raw_base.strip():
        out["baseUrl"] = raw_base.strip()
    saved_at = parsed.get("savedAt")
    if isinstance(saved_at, str) and saved_at.strip():
        out["savedAt"] = saved_at.strip()
    return out


def write_stored_credentials(
    api_key: str,
    *,
    base_url: str | None = None,
    config_dir: str | os.PathLike[str] | None = None,
    env: Mapping[str, str] | None = None,
) -> Path:
    if not isinstance(api_key, str) or not api_key.strip():
        raise ValueError("api_key is required to save Dealport credentials.")
    cred_path = get_credentials_path(config_dir=config_dir, env=env)
    cred_path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    clean_key = api_key.strip()
    record: dict[str, str] = {
        "apiKey": clean_key,
        "api_key": clean_key,
        "savedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    }
    if isinstance(base_url, str) and base_url.strip():
        clean_base = base_url.strip().rstrip("/")
        record["baseUrl"] = clean_base
        record["api_url"] = clean_base
    fd = os.open(str(cred_path), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(f"{json.dumps(record, indent=2)}\n")
    finally:
        try:
            os.chmod(cred_path, 0o600)
        except OSError:
            pass
    return cred_path


def clear_stored_credentials(
    *,
    config_dir: str | os.PathLike[str] | None = None,
    env: Mapping[str, str] | None = None,
) -> bool:
    cred_path = get_credentials_path(config_dir=config_dir, env=env)
    if not cred_path.exists():
        return False
    cred_path.unlink(missing_ok=True)
    return True


def resolve_api_key(
    api_key: str | None = None,
    *,
    config_dir: str | os.PathLike[str] | None = None,
    env: Mapping[str, str] | None = None,
) -> str:
    if isinstance(api_key, str) and api_key.strip():
        return api_key.strip()
    environment = os.environ if env is None else env
    env_key = environment.get("DP_API_KEY")
    if isinstance(env_key, str) and env_key.strip():
        return env_key.strip()
    stored = read_stored_credentials(config_dir=config_dir, env=environment)
    return stored["apiKey"] if stored else ""


def _clean_csv_list(value: Any) -> list[str] | None:
    if value is None:
        return None
    if isinstance(value, str):
        items = [part.strip() for part in value.split(",") if part.strip()]
        return items or None
    if isinstance(value, Sequence):
        items = []
        for entry in value:
            for part in str(entry).split(","):
                cleaned = part.strip()
                if cleaned:
                    items.append(cleaned)
        return items or None
    return None


def normalize_company_filters(filters: Mapping[str, Any] | None = None, **kwargs: Any) -> dict[str, Any]:
    merged: dict[str, Any] = {}
    if isinstance(filters, Mapping):
        merged.update(filters)
    merged.update(kwargs)

    out: dict[str, Any] = {}
    q = merged.get("q") or merged.get("query") or merged.get("name_starts_with") or merged.get("nameStartsWith")
    if isinstance(q, str) and q.strip():
        out["q"] = q.strip()
    state = merged.get("state")
    if isinstance(state, str) and state.strip():
        out["state"] = state.strip().upper()
    domain = merged.get("domain")
    if isinstance(domain, str) and domain.strip():
        out["domain"] = domain.strip()

    naics = merged.get("naics")
    if isinstance(naics, str) and naics.strip():
        naics_list = [tok.strip() for tok in re.split(r"[\s,]+", naics.strip()) if tok.strip()]
        if naics_list:
            out["naics"] = naics_list
    elif isinstance(naics, Sequence) and not isinstance(naics, (str, bytes)):
        naics_list = [str(tok).strip() for tok in naics if str(tok).strip()]
        if naics_list:
            out["naics"] = naics_list

    counties = _clean_csv_list(merged.get("counties") if "counties" in merged else merged.get("county"))
    if counties:
        out["counties"] = counties
    cities = _clean_csv_list(merged.get("cities") if "cities" in merged else merged.get("city"))
    if cities:
        out["cities"] = cities

    markets = merged.get("markets")
    if markets not in (None, ""):
        out["markets"] = markets

    sells = _clean_csv_list(merged.get("sells"))
    if sells:
        out["sells"] = sells

    store_words = merged.get("store_words") or merged.get("storeWords") or merged.get("words")
    if isinstance(store_words, str) and store_words.strip():
        out["store_words"] = store_words.strip()
    elif isinstance(store_words, Sequence) and not isinstance(store_words, (str, bytes)):
        words_list = [str(w).strip() for w in store_words if str(w).strip()]
        if words_list:
            out["store_words"] = words_list

    care_types = _clean_csv_list(
        merged.get("care_types") or merged.get("careTypes") or merged.get("care_type")
    )
    if care_types:
        out["care_types"] = care_types

    signals = _clean_csv_list(merged.get("signals") or merged.get("signal"))
    if signals:
        out["signals"] = signals

    order = merged.get("order")
    if isinstance(order, str) and order.strip():
        out["order"] = order.strip()

    numeric_keys = [
        ("min_revenue", ("min_revenue", "minRevenue")),
        ("max_revenue", ("max_revenue", "maxRevenue")),
        ("min_employees", ("min_employees", "minEmployees")),
        ("max_employees", ("max_employees", "maxEmployees")),
        ("owner_businesses", ("owner_businesses", "ownerBusinesses")),
        ("min_reviews", ("min_reviews", "minReviews")),
        ("founded_before", ("founded_before", "foundedBefore")),
        ("signal_days", ("signal_days", "signalDays")),
        ("limit", ("limit",)),
        ("offset", ("offset",)),
    ]
    for target_key, aliases in numeric_keys:
        raw_val = next((merged[a] for a in aliases if a in merged and merged[a] not in (None, "")), None)
        if raw_val is not None:
            out[target_key] = raw_val if isinstance(raw_val, (int, float)) and not isinstance(raw_val, bool) else str(raw_val).strip()

    cursor = merged.get("cursor")
    if cursor is not None and str(cursor).strip():
        out["cursor"] = str(cursor).strip()

    bool_keys = [
        ("independent", ("independent",)),
        ("exclude_franchises", ("exclude_franchises", "excludeFranchises", "no_franchises", "noFranchises")),
        ("size_unknown", ("size_unknown", "sizeUnknown")),
        ("filed_revenue_only", ("filed_revenue_only", "filedRevenue")),
        ("medicare", ("medicare",)),
        ("owner_operated", ("owner_operated", "ownerOperated")),
        ("owner_contact", ("owner_contact", "ownerContact")),
        ("licensed", ("licensed",)),
        ("adviser", ("adviser",)),
        ("wealth_adviser", ("wealth_adviser", "wealthAdviser")),
        ("online_store", ("online_store", "onlineStore")),
    ]
    for target_key, aliases in bool_keys:
        if any(merged.get(a) is True for a in aliases):
            out[target_key] = True

    return out


def _filters_to_query_string(normalized: Mapping[str, Any]) -> str:
    pairs: list[tuple[str, str]] = []
    for key, value in normalized.items():
        if value is None:
            continue
        if value is True:
            pairs.append((key, "1"))
        elif isinstance(value, Sequence) and not isinstance(value, (str, bytes)):
            if key == "markets":
                parts: list[str] = []
                for item in value:
                    if isinstance(item, str) and item.strip():
                        parts.append(item.strip())
                    elif isinstance(item, Mapping) and item.get("state"):
                        st = str(item["state"]).strip().upper()
                        cnt = item.get("counties")
                        if isinstance(cnt, Sequence) and not isinstance(cnt, (str, bytes)) and len(cnt) > 0:
                            parts.append(f"{st}:{','.join(str(c) for c in cnt)}")
                        else:
                            parts.append(st)
                if parts:
                    pairs.append(("markets", ";".join(parts)))
            else:
                joined = ",".join(str(v) for v in value if str(v))
                if joined:
                    pairs.append((key, joined))
        else:
            pairs.append((key, str(value)))
    return urllib.parse.urlencode(pairs)


RecordType = Literal[
    "company_record",
    "filing",
    "manifest",
    "contract",
    "tax_document",
    "permit",
    "company_document",
    "hiring_signal",
    "news_signal",
]

MARKET_RECORD_TYPES: tuple[RecordType, ...] = (
    "company_record",
    "filing",
    "manifest",
    "contract",
    "tax_document",
    "permit",
    "company_document",
    "hiring_signal",
    "news_signal",
)

RECORD_TYPES: tuple[RecordType, ...] = MARKET_RECORD_TYPES


def normalize_market_record_filters(filters: Mapping[str, Any] | None = None, **kwargs: Any) -> dict[str, Any]:
    merged: dict[str, Any] = {}
    if isinstance(filters, Mapping):
        merged.update(filters)
    merged.update(kwargs)

    out: dict[str, Any] = {}
    raw_type = (
        merged.get("record_type")
        or merged.get("recordType")
        or merged.get("type")
        or merged.get("family")
    )
    if isinstance(raw_type, str) and raw_type.strip():
        out["record_type"] = raw_type.strip().lower()

    subtype = merged.get("subtype")
    if isinstance(subtype, str) and subtype.strip():
        out["subtype"] = subtype.strip()

    source_id = merged.get("source_id") or merged.get("sourceId") or merged.get("source")
    if isinstance(source_id, str) and source_id.strip():
        out["source_id"] = source_id.strip()

    q = merged.get("q")
    if isinstance(q, str) and q.strip():
        out["q"] = q.strip()

    state = merged.get("state")
    if isinstance(state, str) and state.strip():
        out["state"] = state.strip().upper()

    city = merged.get("city")
    if isinstance(city, str) and city.strip():
        out["city"] = city.strip()

    zip_code = merged.get("zip")
    if isinstance(zip_code, str) and zip_code.strip():
        out["zip"] = zip_code.strip()

    company_id = merged.get("company_id") or merged.get("companyId") or merged.get("company")
    if isinstance(company_id, str) and company_id.strip():
        out["company_id"] = company_id.strip()

    ein = merged.get("ein")
    if isinstance(ein, str) and ein.strip():
        digits = re.sub(r"\D+", "", ein)
        if digits:
            out["ein"] = digits

    naics = merged.get("naics")
    if isinstance(naics, str) and naics.strip():
        out["naics"] = naics.strip()

    min_amt = next(
        (merged[k] for k in ("min_amount_usd", "minAmountUsd", "min_amount", "minAmount") if k in merged and merged[k] not in (None, "")),
        None,
    )
    if min_amt is not None:
        out["min_amount"] = min_amt if isinstance(min_amt, (int, float)) and not isinstance(min_amt, bool) else str(min_amt).strip()

    max_amt = next(
        (merged[k] for k in ("max_amount_usd", "maxAmountUsd", "max_amount", "maxAmount") if k in merged and merged[k] not in (None, "")),
        None,
    )
    if max_amt is not None:
        out["max_amount"] = max_amt if isinstance(max_amt, (int, float)) and not isinstance(max_amt, bool) else str(max_amt).strip()

    filed_after = (
        merged.get("filed_after")
        or merged.get("filedAfter")
        or merged.get("filed_since")
        or merged.get("filedSince")
    )
    if isinstance(filed_after, str) and filed_after.strip():
        out["filed_after"] = filed_after.strip()

    filed_before = (
        merged.get("filed_before")
        or merged.get("filedBefore")
        or merged.get("filed_until")
        or merged.get("filedUntil")
    )
    if isinstance(filed_before, str) and filed_before.strip():
        out["filed_before"] = filed_before.strip()

    if merged.get("has_principal") is True or merged.get("hasPrincipal") is True:
        out["has_principal"] = True

    for num_key in ("limit", "offset"):
        val = merged.get(num_key)
        if val not in (None, "") and not isinstance(val, bool):
            out[num_key] = val if isinstance(val, int) else str(val).strip()

    cursor = merged.get("cursor")
    if cursor is not None and str(cursor).strip():
        out["cursor"] = str(cursor).strip()

    return out


def _market_filters_to_query_string(normalized: Mapping[str, Any], *, preview: bool = False) -> str:
    pairs: list[tuple[str, str]] = []
    if preview:
        pairs.append(("preview", "1"))
    for key, value in normalized.items():
        if value in (None, ""):
            continue
        if value is True:
            pairs.append((key, "1"))
        else:
            pairs.append((key, str(value)))
    return urllib.parse.urlencode(pairs)


class _PlaybooksNamespace:
    def __init__(self, client: Dealport) -> None:
        self._client = client

    def list(self, *, playbook_id: str | None = None) -> dict[str, Any]:
        return self._client.list_playbooks(playbook_id=playbook_id)

    def get(self, playbook_id: str) -> dict[str, Any]:
        return self._client.get_playbook(playbook_id)

    def save(self, **kwargs: Any) -> dict[str, Any]:
        return self._client.save_playbook(**kwargs)


class _ProjectsNamespace:
    def __init__(self, client: Dealport) -> None:
        self._client = client

    def list(self) -> dict[str, Any]:
        return self._client.list_projects()

    def leads(
        self,
        project_id: str,
        *,
        show: str | None = None,
        limit: int | None = None,
        offset: int | None = None,
    ) -> dict[str, Any]:
        return self._client.project_leads(project_id, show=show, limit=limit, offset=offset)

    def create(self, name: str, **kwargs: Any) -> dict[str, Any]:
        return self._client.create_project(name, **kwargs)

    def add_records(self, project_id: str, **kwargs: Any) -> dict[str, Any]:
        return self._client.add_to_project(project_id=project_id, **kwargs)

    def source(self, project_id: str, **kwargs: Any) -> dict[str, Any]:
        return self._client.project_source(project_id, **kwargs)

    def run(
        self,
        project_id: str,
        *,
        count: int | None = None,
        confirm_max_usd: float | None = None,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        return self._client.run_project(
            project_id,
            count=count,
            confirm_max_usd=confirm_max_usd,
            idempotency_key=idempotency_key,
        )

    def run_status(self, project_id: str, batch_id: str) -> dict[str, Any]:
        return self._client.project_run_status(project_id, batch_id)


class Dealport:
    """Official synchronous Dealport REST API client using Python's standard library."""

    def __init__(
        self,
        api_key: str | None = None,
        *,
        base_url: str | None = None,
        timeout_sec: float = 60.0,
        config_dir: str | os.PathLike[str] | None = None,
        env: Mapping[str, str] | None = None,
        opener: Callable[..., Any] | None = None,
    ) -> None:
        environment = os.environ if env is None else env
        stored = read_stored_credentials(config_dir=config_dir, env=environment)
        self.api_key = resolve_api_key(api_key, config_dir=config_dir, env=environment)
        raw_base = base_url or environment.get("DP_API_URL") or (stored.get("baseUrl") if stored else None) or DEFAULT_BASE_URL
        self.base_url = str(raw_base).strip().rstrip("/") or DEFAULT_BASE_URL
        self.timeout_sec = float(timeout_sec) if timeout_sec > 0 else 60.0
        self._opener = opener or urllib.request.urlopen
        self.playbooks = _PlaybooksNamespace(self)
        self.projects = _ProjectsNamespace(self)

    def request(
        self,
        path: str,
        *,
        method: str = "GET",
        body: Mapping[str, Any] | None = None,
        headers: Mapping[str, str] | None = None,
        require_auth: bool = True,
        timeout_sec: float | None = None,
    ) -> dict[str, Any]:
        if require_auth and not self.api_key:
            raise DealportError(
                status=401,
                code="missing_api_key",
                message="Missing Dealport API key. Run `dealport login --key dp_live_...` (create one at https://app.dealport.com/connect?tab=keys) or set DP_API_KEY.",
            )

        req_headers: dict[str, str] = {
            "Accept": "application/json",
            "User-Agent": f"dealport-python/{SDK_VERSION}",
        }
        if self.api_key:
            req_headers["Authorization"] = f"Bearer {self.api_key}"
        raw_body: bytes | None = None
        if body is not None:
            req_headers["Content-Type"] = "application/json"
            raw_body = json.dumps(dict(body)).encode("utf-8")
        if headers:
            req_headers.update(headers)

        req = urllib.request.Request(
            f"{self.base_url}{path}",
            data=raw_body,
            headers=req_headers,
            method=method.upper(),
        )
        effective_timeout = self.timeout_sec if timeout_sec is None else float(timeout_sec)

        status = 0
        raw_text = ""
        try:
            with self._opener(req, timeout=effective_timeout) as resp:
                status = int(getattr(resp, "status", 200))
                raw_text = resp.read().decode("utf-8", errors="replace")
        except urllib.error.HTTPError as http_err:
            status = int(http_err.code)
            try:
                raw_text = http_err.read().decode("utf-8", errors="replace")
            except Exception:
                raw_text = ""
            payload: dict[str, Any] | None = None
            if raw_text:
                try:
                    decoded = json.loads(raw_text)
                    payload = decoded if isinstance(decoded, dict) else {"data": decoded}
                except Exception:
                    payload = {"raw": raw_text}
            nested = payload.get("data") if isinstance(payload, dict) and isinstance(payload.get("data"), dict) else None
            err_code = (
                (payload.get("code") if isinstance(payload, dict) else None)
                or (payload.get("error") if isinstance(payload, dict) else None)
                or (nested.get("code") if isinstance(nested, dict) else None)
                or (nested.get("error") if isinstance(nested, dict) else None)
                or f"http_{status}"
            )
            err_msg = (
                (payload.get("message") if isinstance(payload, dict) else None)
                or (nested.get("message") if isinstance(nested, dict) else None)
                or f"Request failed with status {status}"
            )
            raise DealportError(status=status, code=str(err_code), message=str(err_msg), payload=payload) from None
        except urllib.error.URLError as url_err:
            raise DealportError(
                status=0,
                code="network_error",
                message=str(url_err.reason or url_err),
            ) from None
        except OSError as os_err:
            raise DealportError(status=0, code="network_error", message=str(os_err)) from None

        if not raw_text:
            return {}
        try:
            parsed = json.loads(raw_text)
            return parsed if isinstance(parsed, dict) else {"data": parsed}
        except Exception:
            return {"raw": raw_text}

    def health(self) -> dict[str, Any]:
        return self.request("/api/v1/health", require_auth=False)

    def balance(self) -> dict[str, Any]:
        return self.request("/api/v1/balance")

    def preview_companies(self, filters: Mapping[str, Any] | None = None, **kwargs: Any) -> dict[str, Any]:
        normalized = normalize_company_filters(filters, **kwargs)
        normalized.pop("cursor", None)
        if "q" in normalized and "name_starts_with" not in normalized:
            pass
        return self.request("/api/v1/companies/preview", method="POST", body=normalized)

    def search_companies(self, filters: Mapping[str, Any] | None = None, **kwargs: Any) -> dict[str, Any]:
        normalized = normalize_company_filters(filters, **kwargs)
        qs = _filters_to_query_string(normalized)
        return self.request(f"/api/v1/companies{f'?{qs}' if qs else ''}")

    def search_buildings(
        self,
        borough: str | None = None,
        *,
        min_units: int | None = None,
        q: str | None = None,
        loan_due_by: int | None = None,
        loan_holder: str | None = None,
        signal: str | None = None,
        limit: int | None = None,
        cursor: str | None = None,
        params: Mapping[str, Any] | None = None,
    ) -> dict[str, Any]:
        merged: dict[str, Any] = dict(params) if isinstance(params, Mapping) else {}
        chosen_borough = borough or merged.get("borough")
        if not isinstance(chosen_borough, str) or not chosen_borough.strip():
            raise DealportError(
                status=400,
                code="bad_request",
                message="borough is required (MN, BK, QN, BX, or SI).",
            )
        query: list[tuple[str, str]] = [("borough", chosen_borough.strip().upper())]
        resolved_min_units = min_units if min_units is not None else merged.get("min_units", merged.get("minUnits"))
        resolved_q = q if q is not None else merged.get("q") or merged.get("address_or_owner")
        resolved_due = loan_due_by if loan_due_by is not None else merged.get("loan_due_by", merged.get("loanDueBy"))
        resolved_holder = loan_holder if loan_holder is not None else merged.get("loan_holder", merged.get("loanHolder"))
        resolved_signal = signal if signal is not None else merged.get("signal")
        resolved_limit = limit if limit is not None else merged.get("limit")
        resolved_cursor = cursor if cursor is not None else merged.get("cursor")

        if resolved_min_units is not None:
            query.append(("min_units", str(resolved_min_units)))
        if resolved_q:
            query.append(("q", str(resolved_q)))
        if resolved_due is not None:
            query.append(("loan_due_by", str(resolved_due)))
        if resolved_holder:
            query.append(("loan_holder", str(resolved_holder)))
        if resolved_signal:
            query.append(("signal", str(resolved_signal)))
        if resolved_limit is not None:
            query.append(("limit", str(resolved_limit)))
        if resolved_cursor is not None:
            query.append(("cursor", str(resolved_cursor)))

        return self.request(f"/api/v1/buildings?{urllib.parse.urlencode(query)}")

    def get_record(
        self,
        id: str | None = None,  # noqa: A002
        *,
        record_id: str | None = None,
        include_site: bool = False,
    ) -> dict[str, Any]:
        target = id if isinstance(id, str) and id.strip() else record_id
        if not isinstance(target, str) or not target.strip():
            raise DealportError(status=400, code="bad_request", message="id is required.")
        encoded = urllib.parse.quote(target.strip(), safe="")
        suffix = "?include_site=1" if include_site else ""
        return self.request(f"/api/v1/records/{encoded}{suffix}")

    def get_record_evidence(self, record_id: str) -> dict[str, Any]:
        if not isinstance(record_id, str) or not record_id.strip():
            raise DealportError(status=400, code="bad_request", message="record_id is required.")
        encoded = urllib.parse.quote(record_id.strip(), safe="")
        return self.request(f"/api/v1/records/{encoded}/evidence")

    def fetch_company_pages(
        self,
        targets: str | Sequence[str] | Mapping[str, Any] | None = None,
        *,
        company_ids: Sequence[str] | None = None,
        domains: Sequence[str] | None = None,
        paths: str | Sequence[str] | None = None,
        force_refresh: bool = False,
    ) -> dict[str, Any]:
        if isinstance(targets, Mapping):
            c_ids = targets.get("company_ids") or targets.get("companyIds")
            doms = targets.get("domains") or ([targets["domain"]] if targets.get("domain") else None)
            raw_targets = targets.get("targets") or ([targets["target"]] if targets.get("target") else None)
            clean_paths = _clean_csv_list(targets.get("paths"))
            refresh = bool(targets.get("force_refresh") or targets.get("forceRefresh") or force_refresh)
            body: dict[str, Any] = {}
            if c_ids:
                body["company_ids"] = list(c_ids)
            if doms:
                body["domains"] = list(doms)
            if raw_targets:
                body["targets"] = list(raw_targets)
            if clean_paths:
                body["paths"] = clean_paths
            if refresh:
                body["force_refresh"] = True
            return self.request("/api/v1/pages", method="POST", body=body)

        split_ids: list[str] = list(company_ids) if company_ids else []
        split_domains: list[str] = list(domains) if domains else []
        if isinstance(targets, str):
            for item in [part.strip() for part in targets.split(",") if part.strip()]:
                if _UUID_RE.match(item):
                    split_ids.append(item)
                else:
                    split_domains.append(item)
        elif isinstance(targets, Sequence):
            for entry in targets:
                item = str(entry).strip()
                if not item:
                    continue
                if _UUID_RE.match(item):
                    split_ids.append(item)
                else:
                    split_domains.append(item)

        payload_body: dict[str, Any] = {}
        if split_ids:
            payload_body["company_ids"] = split_ids
        if split_domains:
            payload_body["domains"] = split_domains
        clean_paths = _clean_csv_list(paths)
        if clean_paths:
            payload_body["paths"] = clean_paths
        if force_refresh:
            payload_body["force_refresh"] = True
        return self.request("/api/v1/pages", method="POST", body=payload_body)

    def match_company_list(
        self,
        *,
        csv: str | None = None,
        items: Sequence[Mapping[str, Any]] | None = None,
        watch: bool = False,
        project_name: str | None = None,
        project_id: str | None = None,
    ) -> dict[str, Any]:
        body: dict[str, Any] = {}
        if isinstance(csv, str):
            body["csv"] = csv
        if items is not None:
            body["items"] = [dict(row) for row in items]
        if watch:
            body["watch"] = True
        if project_name:
            body["project_name"] = str(project_name)
        if project_id:
            body["project_id"] = str(project_id)
        return self.request("/api/v1/companies/match", method="POST", body=body)

    def find_owner(self, company_id: str | Mapping[str, Any], *, person: str | None = None) -> dict[str, Any]:
        if isinstance(company_id, Mapping) and not (company_id.get("company_id") or company_id.get("companyId")):
            llc_candidate = (
                company_id.get("llc_name")
                or company_id.get("llcName")
                or company_id.get("entity_name")
                or company_id.get("entityName")
            )
            prop_candidate = (
                company_id.get("property_address")
                or company_id.get("propertyAddress")
                or company_id.get("address")
            )
            if llc_candidate or prop_candidate:
                return self.resolve_llc_owner(company_id)

        resolved_cid = (
            company_id
            if isinstance(company_id, str)
            else (company_id.get("company_id") or company_id.get("companyId"))
            if isinstance(company_id, Mapping)
            else None
        )
        resolved_person = (
            person
            if person is not None
            else (company_id.get("person") if isinstance(company_id, Mapping) else None)
        )
        if not isinstance(resolved_cid, str) or not resolved_cid.strip():
            raise DealportError(
                status=400,
                code="bad_request",
                message="company_id, llc_name, or property_address is required.",
            )
        body: dict[str, Any] = {"company_id": resolved_cid.strip()}
        if resolved_person:
            body["person"] = str(resolved_person)
        return self.request("/api/v1/owners", method="POST", body=body)

    def lookup_property(
        self,
        address_or_input: str | Mapping[str, Any] | None = None,
        *,
        address: str | None = None,
        city: str | None = None,
        state: str | None = None,
        zip: str | None = None,  # noqa: A002
        apn: str | None = None,
        bbl: str | None = None,
        include_permits: bool = False,
    ) -> dict[str, Any]:
        opts: Mapping[str, Any] = (
            {"address": address_or_input}
            if isinstance(address_or_input, str)
            else (address_or_input if isinstance(address_or_input, Mapping) else {})
        )
        resolved_address = address if address is not None else opts.get("address")
        resolved_bbl = bbl if bbl is not None else opts.get("bbl")
        has_addr = isinstance(resolved_address, str) and bool(resolved_address.strip())
        has_bbl = isinstance(resolved_bbl, str) and bool(resolved_bbl.strip())
        if not has_addr and not has_bbl:
            raise DealportError(status=400, code="bad_request", message="address or bbl is required.")

        resolved_city = city if city is not None else opts.get("city")
        resolved_state = state if state is not None else opts.get("state")
        resolved_zip = zip if zip is not None else opts.get("zip")
        resolved_apn = apn if apn is not None else opts.get("apn")
        resolved_permits = bool(include_permits or opts.get("include_permits") or opts.get("includePermits"))

        body: dict[str, Any] = {}
        if has_addr and isinstance(resolved_address, str):
            body["address"] = resolved_address.strip()
        if resolved_city:
            body["city"] = str(resolved_city).strip()
        if resolved_state:
            body["state"] = str(resolved_state).strip()
        if resolved_zip:
            body["zip"] = str(resolved_zip).strip()
        if resolved_apn:
            body["apn"] = str(resolved_apn).strip()
        if has_bbl and isinstance(resolved_bbl, str):
            body["bbl"] = resolved_bbl.strip()
        if resolved_permits:
            body["include_permits"] = True
        return self.request("/api/v1/properties/lookup", method="POST", body=body)

    def resolve_llc_owner(
        self,
        llc_or_input: str | Mapping[str, Any] | None = None,
        *,
        llc_name: str | None = None,
        state: str | None = None,
        city: str | None = None,
        mailing_address: str | None = None,
        care_of: str | None = None,
        property_address: str | None = None,
        company_id: str | None = None,
        person: str | None = None,
    ) -> dict[str, Any]:
        opts: Mapping[str, Any] = (
            {"llc_name": llc_or_input}
            if isinstance(llc_or_input, str)
            else (llc_or_input if isinstance(llc_or_input, Mapping) else {})
        )
        resolved_llc = (
            llc_name
            if llc_name is not None
            else (opts.get("llc_name") or opts.get("llcName") or opts.get("entity_name") or opts.get("entityName"))
        )
        resolved_prop = (
            property_address
            if property_address is not None
            else (opts.get("property_address") or opts.get("propertyAddress") or opts.get("address"))
        )
        resolved_cid = (
            company_id
            if company_id is not None
            else (opts.get("company_id") or opts.get("companyId"))
        )
        has_llc = isinstance(resolved_llc, str) and bool(resolved_llc.strip())
        has_prop = isinstance(resolved_prop, str) and bool(resolved_prop.strip())
        has_cid = isinstance(resolved_cid, str) and bool(resolved_cid.strip())
        if not has_llc and not has_prop and not has_cid:
            raise DealportError(
                status=400,
                code="bad_request",
                message="llc_name, property_address, or company_id is required.",
            )

        resolved_state = state if state is not None else opts.get("state")
        resolved_city = city if city is not None else opts.get("city")
        resolved_mailing = (
            mailing_address
            if mailing_address is not None
            else (opts.get("mailing_address") or opts.get("mailingAddress"))
        )
        resolved_care_of = care_of if care_of is not None else (opts.get("care_of") or opts.get("careOf"))
        resolved_person = person if person is not None else opts.get("person")

        body: dict[str, Any] = {}
        if has_llc and isinstance(resolved_llc, str):
            body["llc_name"] = resolved_llc.strip()
        if resolved_state:
            body["state"] = str(resolved_state).strip()
        if resolved_city:
            body["city"] = str(resolved_city).strip()
        if resolved_mailing:
            body["mailing_address"] = str(resolved_mailing).strip()
        if resolved_care_of:
            body["care_of"] = str(resolved_care_of).strip()
        if has_prop and isinstance(resolved_prop, str):
            body["property_address"] = resolved_prop.strip()
        if has_cid and isinstance(resolved_cid, str):
            body["company_id"] = resolved_cid.strip()
        if resolved_person:
            body["person"] = str(resolved_person).strip()
        return self.request("/api/v1/owners/resolve", method="POST", body=body)

    def get_connections(self, *, limit: int | None = None) -> dict[str, Any]:
        qs = urllib.parse.urlencode([("limit", str(limit))]) if limit is not None else ""
        return self.request(f"/api/v1/connections{f'?{qs}' if qs else ''}")

    def save_social_profile(
        self,
        *,
        x_handle: str | None = None,
        linkedin_url: str | None = None,
        instagram_handle: str | None = None,
        tiktok_handle: str | None = None,
    ) -> dict[str, Any]:
        body: dict[str, Any] = {"action": "save_profile"}
        if x_handle is not None:
            body["x_handle"] = str(x_handle)
        if linkedin_url is not None:
            body["linkedin_url"] = str(linkedin_url)
        if instagram_handle is not None:
            body["instagram_handle"] = str(instagram_handle)
        if tiktok_handle is not None:
            body["tiktok_handle"] = str(tiktok_handle)
        return self.request("/api/v1/connections", method="POST", body=body)

    def find_connection(
        self,
        person_or_input: str | Mapping[str, Any] | None = None,
        *,
        person_name: str | None = None,
        company_name: str | None = None,
        company_domain: str | None = None,
        x_handle: str | None = None,
        linkedin_url: str | None = None,
        city: str | None = None,
        state: str | None = None,
        my_x_handle: str | None = None,
        my_linkedin_url: str | None = None,
        my_instagram_handle: str | None = None,
    ) -> dict[str, Any]:
        opts: Mapping[str, Any] = (
            {"person_name": person_or_input}
            if isinstance(person_or_input, str)
            else (person_or_input if isinstance(person_or_input, Mapping) else {})
        )
        target_obj = opts.get("target") if isinstance(opts.get("target"), Mapping) else opts
        origin_obj = opts.get("origin") if isinstance(opts.get("origin"), Mapping) else None

        resolved_person = (
            person_name
            if person_name is not None
            else (target_obj.get("person_name") or target_obj.get("personName") or target_obj.get("person"))
        )
        if not isinstance(resolved_person, str) or not resolved_person.strip():
            raise DealportError(status=400, code="bad_request", message="person_name is required.")

        resolved_company = (
            company_name
            if company_name is not None
            else (target_obj.get("company_name") or target_obj.get("companyName"))
        )
        resolved_domain = (
            company_domain
            if company_domain is not None
            else (target_obj.get("company_domain") or target_obj.get("companyDomain"))
        )
        resolved_x = x_handle if x_handle is not None else (target_obj.get("x_handle") or target_obj.get("xHandle"))
        resolved_li = (
            linkedin_url
            if linkedin_url is not None
            else (target_obj.get("linkedin_url") or target_obj.get("linkedinUrl"))
        )
        resolved_city = city if city is not None else target_obj.get("city")
        resolved_state = state if state is not None else target_obj.get("state")

        resolved_my_x = (
            my_x_handle
            if my_x_handle is not None
            else (
                (origin_obj.get("x_handle") or origin_obj.get("xHandle"))
                if origin_obj
                else (opts.get("my_x_handle") or opts.get("myXHandle"))
            )
        )
        resolved_my_li = (
            my_linkedin_url
            if my_linkedin_url is not None
            else (
                (origin_obj.get("linkedin_url") or origin_obj.get("linkedinUrl"))
                if origin_obj
                else (opts.get("my_linkedin_url") or opts.get("myLinkedinUrl"))
            )
        )
        resolved_my_ig = (
            my_instagram_handle
            if my_instagram_handle is not None
            else (
                (origin_obj.get("instagram_handle") or origin_obj.get("instagramHandle"))
                if origin_obj
                else (opts.get("my_instagram_handle") or opts.get("myInstagramHandle"))
            )
        )

        target_body: dict[str, Any] = {"person_name": resolved_person.strip()}
        if resolved_company:
            target_body["company_name"] = str(resolved_company)
        if resolved_domain:
            target_body["company_domain"] = str(resolved_domain)
        if resolved_x:
            target_body["x_handle"] = str(resolved_x)
        if resolved_li:
            target_body["linkedin_url"] = str(resolved_li)
        if resolved_city:
            target_body["city"] = str(resolved_city)
        if resolved_state:
            target_body["state"] = str(resolved_state)

        body: dict[str, Any] = {"target": target_body}
        if resolved_my_x or resolved_my_li or resolved_my_ig:
            origin_body: dict[str, Any] = {}
            if resolved_my_x:
                origin_body["x_handle"] = str(resolved_my_x)
            if resolved_my_li:
                origin_body["linkedin_url"] = str(resolved_my_li)
            if resolved_my_ig:
                origin_body["instagram_handle"] = str(resolved_my_ig)
            body["origin"] = origin_body
        return self.request("/api/v1/connections", method="POST", body=body)

    def scan_followers(
        self,
        handle_or_input: str | Mapping[str, Any] | None = None,
        *,
        platform: str | None = None,
        handle: str | None = None,
        limit: int | None = None,
        icp_prompt: str | None = None,
        project_id: str | None = None,
    ) -> dict[str, Any]:
        opts: Mapping[str, Any] = (
            {"handle": handle_or_input}
            if isinstance(handle_or_input, str)
            else (handle_or_input if isinstance(handle_or_input, Mapping) else {})
        )
        resolved_handle = handle if handle is not None else opts.get("handle")
        if not isinstance(resolved_handle, str) or not resolved_handle.strip():
            raise DealportError(status=400, code="bad_request", message="handle is required.")
        resolved_platform = platform if platform is not None else opts.get("platform")
        resolved_limit = limit if limit is not None else opts.get("limit")
        resolved_icp = (
            icp_prompt
            if icp_prompt is not None
            else (opts.get("icp_prompt") or opts.get("icpPrompt") or opts.get("icp"))
        )
        resolved_project = (
            project_id
            if project_id is not None
            else (opts.get("project_id") or opts.get("projectId"))
        )
        body: dict[str, Any] = {
            "platform": str(resolved_platform).strip().lower() if resolved_platform else "x",
            "handle": resolved_handle.strip(),
        }
        if resolved_limit is not None:
            body["limit"] = int(resolved_limit)
        if resolved_icp:
            body["icp_prompt"] = str(resolved_icp)
        if resolved_project:
            body["project_id"] = str(resolved_project)
        return self.request("/api/v1/followers/scan", method="POST", body=body)

    def find_contact(
        self,
        company_id: str,
        *,
        person: str | None = None,
        role: str | None = None,
    ) -> dict[str, Any]:
        if not isinstance(company_id, str) or not company_id.strip():
            raise DealportError(status=400, code="bad_request", message="company_id is required.")
        body: dict[str, Any] = {"company_id": company_id.strip()}
        if person:
            body["person"] = str(person)
        if role:
            body["role"] = str(role)
        return self.request("/api/v1/contacts", method="POST", body=body)

    def research_building_owners(
        self,
        bbls: str | Sequence[str],
        *,
        project_id: str | None = None,
        project_name: str | None = None,
        confirm_max_usd: float | None = None,
    ) -> dict[str, Any]:
        bbl_list = _clean_csv_list(bbls) or []
        if not bbl_list:
            raise DealportError(status=400, code="bad_request", message="At least one 10-digit NYC BBL is required.")
        body: dict[str, Any] = {"bbls": bbl_list}
        if project_id:
            body["project_id"] = str(project_id)
        if project_name:
            body["project_name"] = str(project_name)
        if confirm_max_usd is not None:
            body["confirm_max_usd"] = float(confirm_max_usd)
        return self.request("/api/v1/buildings/owners", method="POST", body=body)

    def research_company(
        self,
        company_id: str,
        *,
        poll: bool = False,
        poll_interval_sec: float = 2.0,
        timeout_sec: float = 300.0,
    ) -> dict[str, Any]:
        if not isinstance(company_id, str) or not company_id.strip():
            raise DealportError(status=400, code="bad_request", message="company_id is required.")
        initial = self.request("/api/v1/research", method="POST", body={"company_id": company_id.strip()})
        if not poll:
            return initial
        return self._poll_research_until_done(initial, poll_interval_sec=poll_interval_sec, timeout_sec=timeout_sec)

    def get_research(
        self,
        research_id: str,
        *,
        poll: bool = False,
        poll_interval_sec: float = 2.0,
        timeout_sec: float = 300.0,
    ) -> dict[str, Any]:
        if not isinstance(research_id, str) or not research_id.strip():
            raise DealportError(status=400, code="bad_request", message="research_id is required.")
        encoded = urllib.parse.quote(research_id.strip(), safe="")
        res = self.request(f"/api/v1/research/{encoded}")
        if not poll:
            return res
        return self._poll_research_until_done(res, poll_interval_sec=poll_interval_sec, timeout_sec=timeout_sec)

    def _poll_research_until_done(
        self,
        initial_payload: dict[str, Any],
        *,
        poll_interval_sec: float = 2.0,
        timeout_sec: float = 300.0,
    ) -> dict[str, Any]:
        current = initial_payload
        data_obj = current.get("data") if isinstance(current.get("data"), dict) else current
        research_id = data_obj.get("research_id") if isinstance(data_obj, dict) else None
        if not isinstance(research_id, str) or not research_id:
            return current
        interval = max(0.02, float(poll_interval_sec))
        deadline = time.monotonic() + max(interval, float(timeout_sec))
        encoded = urllib.parse.quote(research_id, safe="")

        while True:
            inner = current.get("data") if isinstance(current.get("data"), dict) else current
            status = inner.get("status") if isinstance(inner, dict) else None
            if status != "running":
                return current
            if time.monotonic() >= deadline:
                raise DealportError(
                    status=408,
                    code="research_poll_timeout",
                    message=f"Timed out waiting for research {research_id} to complete.",
                    payload=current,
                )
            time.sleep(interval)
            current = self.request(f"/api/v1/research/{encoded}")

    def annotate_companies(
        self,
        *,
        items: Sequence[Mapping[str, Any]] | None = None,
        company_id: str | None = None,
        score: float | None = None,
        verdict: str | None = None,
        rationale: str | None = None,
        custom_fields: Mapping[str, Any] | None = None,
        agent_label: str | None = None,
        project_id: str | None = None,
        project_name: str | None = None,
        watch: bool | None = None,
    ) -> dict[str, Any]:
        body: dict[str, Any] = {}
        if items is not None:
            normalized_items: list[dict[str, Any]] = []
            for item in items:
                entry: dict[str, Any] = {
                    "company_id": item.get("company_id") or item.get("companyId"),
                }
                if "score" in item and item["score"] is not None:
                    entry["score"] = item["score"]
                if "verdict" in item and item["verdict"] is not None:
                    entry["verdict"] = item["verdict"]
                if "rationale" in item and item["rationale"] is not None:
                    entry["rationale"] = item["rationale"]
                cf = item.get("custom_fields") or item.get("customFields")
                if cf is not None:
                    entry["custom_fields"] = dict(cf)
                normalized_items.append(entry)
            body["items"] = normalized_items
        if company_id:
            body["company_id"] = company_id
        if score is not None:
            body["score"] = score
        if verdict is not None:
            body["verdict"] = verdict
        if rationale is not None:
            body["rationale"] = rationale
        if custom_fields is not None:
            body["custom_fields"] = dict(custom_fields)
        if agent_label:
            body["agent_label"] = agent_label
        if project_id:
            body["project_id"] = project_id
        if project_name:
            body["project_name"] = project_name
        if isinstance(watch, bool):
            body["watch"] = watch
        return self.request("/api/v1/annotations", method="POST", body=body)

    def list_annotations(
        self,
        *,
        company_ids: str | Sequence[str] | None = None,
        verdict: str | None = None,
        min_score: float | None = None,
        limit: int | None = None,
    ) -> dict[str, Any]:
        query: list[tuple[str, str]] = []
        ids = _clean_csv_list(company_ids)
        if ids:
            query.append(("company_ids", ",".join(ids)))
        if verdict:
            query.append(("verdict", str(verdict)))
        if min_score is not None:
            query.append(("min_score", str(min_score)))
        if limit is not None:
            query.append(("limit", str(limit)))
        qs = urllib.parse.urlencode(query)
        return self.request(f"/api/v1/annotations{f'?{qs}' if qs else ''}")

    def delete_annotations(self, company_ids: str | Sequence[str]) -> dict[str, Any]:
        ids = _clean_csv_list(company_ids) or []
        return self.request("/api/v1/annotations", method="DELETE", body={"company_ids": ids})

    def list_playbooks(self, *, playbook_id: str | None = None) -> dict[str, Any]:
        if isinstance(playbook_id, str) and playbook_id.strip():
            qs = urllib.parse.urlencode([("playbook_id", playbook_id.strip())])
            return self.request(f"/api/v1/playbooks?{qs}")
        return self.request("/api/v1/playbooks")

    def get_playbook(self, playbook_id: str) -> dict[str, Any]:
        if not isinstance(playbook_id, str) or not playbook_id.strip():
            raise DealportError(status=400, code="bad_request", message="playbook_id is required.")
        qs = urllib.parse.urlencode([("playbook_id", playbook_id.strip())])
        return self.request(f"/api/v1/playbooks?{qs}")

    def save_playbook(
        self,
        *,
        name: str | None = None,
        purpose: str | None = None,
        template_key: str | None = None,
        solution_version_id: str | None = None,
        rules: Sequence[Mapping[str, Any]] | None = None,
        ranking_factors: Sequence[Mapping[str, Any]] | None = None,
        fields: Sequence[Mapping[str, Any]] | None = None,
        field_checks: Sequence[Mapping[str, Any]] | None = None,
        change_note: str | None = None,
        apply_to_project_id: str | None = None,
    ) -> dict[str, Any]:
        body: dict[str, Any] = {}
        if name is not None:
            body["name"] = str(name)
        if purpose is not None:
            body["purpose"] = str(purpose)
        if template_key is not None:
            body["template_key"] = str(template_key)
        if solution_version_id is not None:
            body["solution_version_id"] = str(solution_version_id)
        if rules is not None:
            body["rules"] = [dict(r) for r in rules]
        if ranking_factors is not None:
            body["ranking_factors"] = [dict(f) for f in ranking_factors]
        if fields is not None:
            body["fields"] = [dict(f) for f in fields]
        if field_checks is not None:
            body["field_checks"] = [dict(c) for c in field_checks]
        if change_note is not None:
            body["change_note"] = str(change_note)
        if apply_to_project_id is not None:
            body["apply_to_project_id"] = str(apply_to_project_id)
        return self.request("/api/v1/playbooks", method="POST", body=body)

    def list_projects(self) -> dict[str, Any]:
        return self.request("/api/v1/projects")

    def project_leads(
        self,
        project_id: str,
        *,
        show: str | None = None,
        limit: int | None = None,
        offset: int | None = None,
    ) -> dict[str, Any]:
        if not isinstance(project_id, str) or not project_id.strip():
            raise DealportError(status=400, code="bad_request", message="project_id is required.")
        query: list[tuple[str, str]] = []
        if show:
            query.append(("show", str(show)))
        if limit is not None:
            query.append(("limit", str(limit)))
        if offset is not None:
            query.append(("offset", str(offset)))
        qs = urllib.parse.urlencode(query)
        encoded = urllib.parse.quote(project_id.strip(), safe="")
        return self.request(f"/api/v1/projects/{encoded}/leads{f'?{qs}' if qs else ''}")

    def create_project(
        self,
        name: str,
        *,
        goal: str | None = None,
        template_key: str | None = None,
        solution_version_id: str | None = None,
        rules: Sequence[Mapping[str, Any]] | None = None,
        ranking_factors: Sequence[Mapping[str, Any]] | None = None,
        fields: Sequence[Mapping[str, Any]] | None = None,
        field_checks: Sequence[Mapping[str, Any]] | None = None,
        company_search: Mapping[str, Any] | None = None,
        property_search: Mapping[str, Any] | None = None,
        enabled: bool | None = None,
        weekly_quota: int | None = None,
        cadence: str | None = None,
        monday_of_month: int | None = None,
        recheck: bool | None = None,
        monthly_budget_usd: float | None | object = _UNSET,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        if not isinstance(name, str) or not name.strip():
            raise DealportError(status=400, code="bad_request", message="name is required.")
        body: dict[str, Any] = {"name": name.strip()}
        if goal is not None:
            body["goal"] = str(goal)
        if template_key is not None:
            body["template_key"] = str(template_key)
        if solution_version_id is not None:
            body["solution_version_id"] = str(solution_version_id)
        if rules is not None:
            body["rules"] = [dict(r) for r in rules]
        if ranking_factors is not None:
            body["ranking_factors"] = [dict(f) for f in ranking_factors]
        if fields is not None:
            body["fields"] = [dict(f) for f in fields]
        if field_checks is not None:
            body["field_checks"] = [dict(c) for c in field_checks]
        if company_search is not None:
            normalized_search = normalize_company_filters(company_search)
            if normalized_search:
                body["company_search"] = normalized_search
        if property_search is not None:
            body["property_search"] = dict(property_search)
        if isinstance(enabled, bool):
            body["enabled"] = enabled
        if weekly_quota is not None:
            body["weekly_quota"] = int(weekly_quota)
        if cadence:
            body["cadence"] = str(cadence)
        if monday_of_month is not None:
            body["monday_of_month"] = int(monday_of_month)
        if isinstance(recheck, bool):
            body["recheck"] = recheck
        if monthly_budget_usd is not _UNSET:
            body["monthly_budget_usd"] = None if monthly_budget_usd is None else float(monthly_budget_usd)  # type: ignore[arg-type]
        headers: dict[str, str] | None = None
        if idempotency_key:
            body["idempotency_key"] = str(idempotency_key)
            headers = {"Idempotency-Key": str(idempotency_key)}
        return self.request("/api/v1/projects", method="POST", body=body, headers=headers)

    def _build_project_source_patch(
        self,
        *,
        solution_version_id: str | None = None,
        company_search: Mapping[str, Any] | None = None,
        property_search: Mapping[str, Any] | None = None,
        enabled: bool | None = None,
        weekly_quota: int | None = None,
        cadence: str | None = None,
        monday_of_month: int | None = None,
        recheck: bool | None = None,
        monthly_budget_usd: float | None | object = _UNSET,
    ) -> dict[str, Any]:
        patch: dict[str, Any] = {}
        if solution_version_id is not None:
            patch["solution_version_id"] = str(solution_version_id)
        if company_search is not None:
            normalized_search = normalize_company_filters(company_search)
            if normalized_search:
                patch["company_search"] = normalized_search
        if property_search is not None:
            patch["property_search"] = dict(property_search)
        if isinstance(enabled, bool):
            patch["enabled"] = enabled
        if weekly_quota is not None:
            patch["weekly_quota"] = int(weekly_quota)
        if cadence:
            patch["cadence"] = str(cadence)
        if monday_of_month is not None:
            patch["monday_of_month"] = int(monday_of_month)
        if isinstance(recheck, bool):
            patch["recheck"] = recheck
        if monthly_budget_usd is not _UNSET:
            patch["monthly_budget_usd"] = None if monthly_budget_usd is None else float(monthly_budget_usd)  # type: ignore[arg-type]
        return patch

    def get_project_source(self, project_id: str) -> dict[str, Any]:
        if not isinstance(project_id, str) or not project_id.strip():
            raise DealportError(status=400, code="bad_request", message="project_id is required.")
        encoded = urllib.parse.quote(project_id.strip(), safe="")
        return self.request(f"/api/v1/projects/{encoded}/source")

    def update_project_source(
        self,
        project_id: str,
        *,
        solution_version_id: str | None = None,
        company_search: Mapping[str, Any] | None = None,
        property_search: Mapping[str, Any] | None = None,
        enabled: bool | None = None,
        weekly_quota: int | None = None,
        cadence: str | None = None,
        monday_of_month: int | None = None,
        recheck: bool | None = None,
        monthly_budget_usd: float | None | object = _UNSET,
    ) -> dict[str, Any]:
        if not isinstance(project_id, str) or not project_id.strip():
            raise DealportError(status=400, code="bad_request", message="project_id is required.")
        patch = self._build_project_source_patch(
            solution_version_id=solution_version_id,
            company_search=company_search,
            property_search=property_search,
            enabled=enabled,
            weekly_quota=weekly_quota,
            cadence=cadence,
            monday_of_month=monday_of_month,
            recheck=recheck,
            monthly_budget_usd=monthly_budget_usd,
        )
        encoded = urllib.parse.quote(project_id.strip(), safe="")
        return self.request(f"/api/v1/projects/{encoded}/source", method="PATCH", body=patch)

    def project_source(
        self,
        project_id: str,
        *,
        solution_version_id: str | None = None,
        company_search: Mapping[str, Any] | None = None,
        property_search: Mapping[str, Any] | None = None,
        enabled: bool | None = None,
        weekly_quota: int | None = None,
        cadence: str | None = None,
        monday_of_month: int | None = None,
        recheck: bool | None = None,
        monthly_budget_usd: float | None | object = _UNSET,
    ) -> dict[str, Any]:
        if not isinstance(project_id, str) or not project_id.strip():
            raise DealportError(status=400, code="bad_request", message="project_id is required.")
        patch = self._build_project_source_patch(
            solution_version_id=solution_version_id,
            company_search=company_search,
            property_search=property_search,
            enabled=enabled,
            weekly_quota=weekly_quota,
            cadence=cadence,
            monday_of_month=monday_of_month,
            recheck=recheck,
            monthly_budget_usd=monthly_budget_usd,
        )
        encoded = urllib.parse.quote(project_id.strip(), safe="")
        if not patch:
            return self.request(f"/api/v1/projects/{encoded}/source")
        return self.request(f"/api/v1/projects/{encoded}/source", method="PATCH", body=patch)

    def run_project(
        self,
        project_id: str,
        *,
        count: int | None = None,
        confirm_max_usd: float | None = None,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        if not isinstance(project_id, str) or not project_id.strip():
            raise DealportError(status=400, code="bad_request", message="project_id is required.")
        body: dict[str, Any] = {}
        if count is not None:
            body["count"] = int(count)
        if confirm_max_usd is not None:
            body["confirm_max_usd"] = float(confirm_max_usd)
        headers: dict[str, str] | None = None
        if idempotency_key:
            body["idempotency_key"] = str(idempotency_key)
            headers = {"Idempotency-Key": str(idempotency_key)}
        encoded = urllib.parse.quote(project_id.strip(), safe="")
        return self.request(f"/api/v1/projects/{encoded}/runs", method="POST", body=body, headers=headers)

    def project_run_status(self, project_id: str, batch_id: str) -> dict[str, Any]:
        if not isinstance(project_id, str) or not project_id.strip():
            raise DealportError(status=400, code="bad_request", message="project_id is required.")
        if not isinstance(batch_id, str) or not batch_id.strip():
            raise DealportError(status=400, code="bad_request", message="batch_id is required.")
        encoded_pid = urllib.parse.quote(project_id.strip(), safe="")
        encoded_bid = urllib.parse.quote(batch_id.strip(), safe="")
        return self.request(f"/api/v1/projects/{encoded_pid}/runs/{encoded_bid}")

    def get_project_run_status(self, project_id: str, batch_id: str) -> dict[str, Any]:
        return self.project_run_status(project_id, batch_id)

    def watch_companies(
        self,
        company_ids: str | Sequence[str],
        *,
        project_id: str | None = None,
        project_name: str | None = None,
    ) -> dict[str, Any]:
        ids = _clean_csv_list(company_ids) or []
        if not ids:
            raise DealportError(status=400, code="bad_request", message="company_ids is required.")
        body: dict[str, Any] = {"company_ids": ids}
        if project_id:
            body["project_id"] = str(project_id)
        if project_name:
            body["project_name"] = str(project_name)
        return self.request("/api/v1/watch", method="POST", body=body)

    def what_changed(
        self,
        *,
        days: int | None = None,
        limit: int | None = None,
        project_id: str | None = None,
    ) -> dict[str, Any]:
        query: list[tuple[str, str]] = []
        if days is not None:
            query.append(("days", str(days)))
        if limit is not None:
            query.append(("limit", str(limit)))
        if project_id:
            query.append(("project_id", str(project_id)))
        qs = urllib.parse.urlencode(query)
        return self.request(f"/api/v1/watch{f'?{qs}' if qs else ''}")

    def list_watch_webhooks(self, *, project_id: str | None = None) -> dict[str, Any]:
        qs = urllib.parse.urlencode([("project_id", project_id)]) if project_id else ""
        return self.request(f"/api/v1/watch/webhooks{f'?{qs}' if qs else ''}")

    def create_watch_webhook(
        self,
        target_url: str,
        *,
        name: str | None = None,
        project_id: str | None = None,
        event_types: Sequence[str] | None = None,
        signal_categories: Sequence[str] | None = None,
    ) -> dict[str, Any]:
        if not isinstance(target_url, str) or not target_url.strip():
            raise DealportError(status=400, code="bad_request", message="target_url is required.")
        body: dict[str, Any] = {"target_url": target_url.strip()}
        if name:
            body["name"] = str(name)
        if project_id:
            body["project_id"] = str(project_id)
        if event_types:
            body["event_types"] = list(event_types)
        if signal_categories:
            body["signal_categories"] = list(signal_categories)
        return self.request("/api/v1/watch/webhooks", method="POST", body=body)

    def test_watch_webhook(self, webhook_id: str) -> dict[str, Any]:
        if not isinstance(webhook_id, str) or not webhook_id.strip():
            raise DealportError(status=400, code="bad_request", message="webhook_id is required.")
        return self.request(
            "/api/v1/watch/webhooks",
            method="POST",
            body={"action": "test", "webhook_id": webhook_id.strip()},
        )

    def update_watch_webhook(
        self,
        webhook_id: str,
        *,
        active: bool | None = None,
        name: str | None = None,
        project_id: str | None = None,
        event_types: Sequence[str] | None = None,
        signal_categories: Sequence[str] | None = None,
    ) -> dict[str, Any]:
        if not isinstance(webhook_id, str) or not webhook_id.strip():
            raise DealportError(status=400, code="bad_request", message="webhook_id is required.")
        body: dict[str, Any] = {"webhook_id": webhook_id.strip()}
        if isinstance(active, bool):
            body["active"] = active
        if name is not None:
            body["name"] = name
        if project_id is not None:
            body["project_id"] = project_id
        if event_types is not None:
            body["event_types"] = list(event_types)
        if signal_categories is not None:
            body["signal_categories"] = list(signal_categories)
        return self.request("/api/v1/watch/webhooks", method="PATCH", body=body)

    def delete_watch_webhook(self, webhook_id: str) -> dict[str, Any]:
        if not isinstance(webhook_id, str) or not webhook_id.strip():
            raise DealportError(status=400, code="bad_request", message="webhook_id is required.")
        cleaned = webhook_id.strip()
        encoded = urllib.parse.quote(cleaned, safe="")
        return self.request(
            f"/api/v1/watch/webhooks?webhook_id={encoded}",
            method="DELETE",
            body={"webhook_id": cleaned},
        )

    def list_blocklist(self, *, reason: str | None = None) -> dict[str, Any]:
        qs = urllib.parse.urlencode([("reason", reason)]) if reason else ""
        return self.request(f"/api/v1/blocklist{f'?{qs}' if qs else ''}")

    def add_blocklist(
        self,
        entries: str | Sequence[str | Mapping[str, Any]],
        *,
        reason: str | None = None,
    ) -> dict[str, Any]:
        if isinstance(entries, str):
            normalized_entries: list[Any] = [item.strip() for item in entries.split(",") if item.strip()]
        else:
            normalized_entries = [dict(item) if isinstance(item, Mapping) else item for item in entries]
        body: dict[str, Any] = {"entries": normalized_entries}
        if reason:
            body["default_reason"] = str(reason)
        return self.request("/api/v1/blocklist", method="POST", body=body)

    def remove_blocklist(
        self,
        *,
        block_id: str | None = None,
        domain: str | None = None,
        company_name: str | None = None,
    ) -> dict[str, Any]:
        body: dict[str, Any] = {}
        if block_id:
            body["block_id"] = str(block_id)
        if domain:
            body["domain"] = str(domain)
        if company_name:
            body["company_name"] = str(company_name)
        return self.request("/api/v1/blocklist", method="DELETE", body=body)

    def avery_status(self) -> dict[str, Any]:
        return self.request("/api/v1/avery")

    def avery_reach_out(
        self,
        *,
        company_id: str | None = None,
        suggestion_id: str | None = None,
        company_name: str | None = None,
        domain: str | None = None,
        mode: str | None = None,
        intent: str | None = None,
        allow_partnerships: bool | None = None,
        message: str | None = None,
    ) -> dict[str, Any]:
        body: dict[str, Any] = {"action": "reach_out"}
        if suggestion_id:
            body["suggestion_id"] = str(suggestion_id)
        if company_id:
            body["company_id"] = str(company_id)
        if company_name:
            body["company_name"] = str(company_name)
        if domain:
            body["domain"] = str(domain)
        if mode:
            body["mode"] = str(mode)
        if intent:
            body["intent"] = str(intent)
        if isinstance(allow_partnerships, bool):
            body["allow_partnerships"] = allow_partnerships
        if message:
            body["message"] = str(message)
        return self.request("/api/v1/avery", method="POST", body=body)

    def avery_accept_intro(self, conversation_id: str) -> dict[str, Any]:
        if not isinstance(conversation_id, str) or not conversation_id.strip():
            raise DealportError(status=400, code="bad_request", message="conversation_id is required.")
        return self.request(
            "/api/v1/avery",
            method="POST",
            body={"action": "accept_intro", "conversation_id": conversation_id.strip()},
        )

    def account_balance(self) -> dict[str, Any]:
        return self.balance()

    def preview_market_records(self, filters: Mapping[str, Any] | None = None, **kwargs: Any) -> dict[str, Any]:
        normalized = normalize_market_record_filters(filters, **kwargs)
        normalized.pop("cursor", None)
        normalized.pop("offset", None)
        qs = _market_filters_to_query_string(normalized, preview=True)
        return self.request(f"/api/v1/records?{qs}")

    def search_market_records(self, filters: Mapping[str, Any] | None = None, **kwargs: Any) -> dict[str, Any]:
        normalized = normalize_market_record_filters(filters, **kwargs)
        qs = _market_filters_to_query_string(normalized, preview=False)
        return self.request(f"/api/v1/records{f'?{qs}' if qs else ''}")

    def get_market_record(self, record_id: str, *, include_site: bool = False) -> dict[str, Any]:
        return self.get_record(record_id, include_site=include_site)

    def add_to_project(
        self,
        *,
        company_ids: str | Sequence[str] | None = None,
        bbls: str | Sequence[str] | None = None,
        property_keys: str | Sequence[str] | None = None,
        people: Sequence[Mapping[str, Any]] | None = None,
        project_id: str | None = None,
        project_name: str | None = None,
        watch: bool | None = None,
    ) -> dict[str, Any]:
        c_ids = _clean_csv_list(company_ids)
        b_ids = _clean_csv_list(bbls)
        p_keys = _clean_csv_list(property_keys)
        p_list = [dict(p) for p in people] if people else None
        has_non_company = bool(b_ids or p_keys or p_list)
        if not project_id and not has_non_company and c_ids:
            save_body: dict[str, Any] = {"companyIds": c_ids}
            if project_name:
                save_body["projectName"] = str(project_name)
            if isinstance(watch, bool):
                save_body["watch"] = watch
            return self.request("/api/v1/lists/save", method="POST", body=save_body)

        target_project = project_id.strip() if isinstance(project_id, str) and project_id.strip() else ("saved_buildings" if b_ids else "unsorted")
        encoded = urllib.parse.quote(target_project, safe="")
        body: dict[str, Any] = {}
        if c_ids:
            body["company_ids"] = c_ids
        if b_ids:
            body["bbls"] = b_ids
        if p_keys:
            body["property_keys"] = p_keys
        if p_list:
            body["people"] = p_list
        if project_name:
            body["project_name"] = str(project_name)
        if isinstance(watch, bool):
            body["watch"] = watch
        return self.request(f"/api/v1/projects/{encoded}/records", method="POST", body=body)

    def save_project_search(
        self,
        project_id: str,
        *,
        solution_version_id: str | None = None,
        company_search: Mapping[str, Any] | None = None,
        property_search: Mapping[str, Any] | None = None,
        enabled: bool | None = None,
        weekly_quota: int | None = None,
        cadence: str | None = None,
        monday_of_month: int | None = None,
        recheck: bool | None = None,
        monthly_budget_usd: float | None | object = _UNSET,
    ) -> dict[str, Any]:
        return self.project_source(
            project_id,
            solution_version_id=solution_version_id,
            company_search=company_search,
            property_search=property_search,
            enabled=enabled,
            weekly_quota=weekly_quota,
            cadence=cadence,
            monday_of_month=monday_of_month,
            recheck=recheck,
            monthly_budget_usd=monthly_budget_usd,
        )

    def get_annotations(
        self,
        *,
        company_ids: str | Sequence[str] | None = None,
        verdict: str | None = None,
        min_score: float | None = None,
        limit: int | None = None,
    ) -> dict[str, Any]:
        return self.list_annotations(company_ids=company_ids, verdict=verdict, min_score=min_score, limit=limit)

    def toggle_watch_webhook(
        self,
        webhook_id: str,
        *,
        active: bool | None = None,
        name: str | None = None,
        project_id: str | None = None,
        event_types: Sequence[str] | None = None,
        signal_categories: Sequence[str] | None = None,
    ) -> dict[str, Any]:
        return self.update_watch_webhook(
            webhook_id,
            active=active,
            name=name,
            project_id=project_id,
            event_types=event_types,
            signal_categories=signal_categories,
        )

    def set_record_stage(
        self,
        *,
        run_id: str | None = None,
        project_id: str | None = None,
        company_id: str | None = None,
        record: str | None = None,
        stage: str | None = None,
        reason: str | None = None,
        note: str | None = None,
        occurred_at: str | None = None,
        follow_up_on: str | None | object = _UNSET,
        follow_up_reason: str | None = None,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        body: dict[str, Any] = {}
        if run_id:
            body["run_id"] = str(run_id)
        if project_id:
            body["project_id"] = str(project_id)
        if company_id:
            body["company_id"] = str(company_id)
        if record:
            body["record"] = str(record)
        if stage:
            body["stage"] = str(stage)
        if reason:
            body["reason"] = str(reason)
        if note:
            body["note"] = str(note)
        if occurred_at:
            body["occurred_at"] = str(occurred_at)
        if follow_up_on is not _UNSET:
            body["follow_up_on"] = None if follow_up_on is None else str(follow_up_on)
        if follow_up_reason:
            body["follow_up_reason"] = str(follow_up_reason)
        headers: dict[str, str] | None = None
        if idempotency_key:
            body["idempotency_key"] = str(idempotency_key)
            headers = {"Idempotency-Key": str(idempotency_key)}
        return self.request("/api/v1/outcomes", method="POST", body=body, headers=headers)

    def list_outcomes(
        self,
        *,
        run_id: str | None = None,
        project_id: str | None = None,
    ) -> dict[str, Any]:
        query: list[tuple[str, str]] = []
        if run_id:
            query.append(("run_id", str(run_id)))
        if project_id:
            query.append(("project_id", str(project_id)))
        qs = urllib.parse.urlencode(query)
        return self.request(f"/api/v1/outcomes{f'?{qs}' if qs else ''}")

    def log_touch(
        self,
        record: str,
        how: str,
        *,
        direction: str | None = None,
        said: str | None = None,
        person: str | None = None,
        when: str | None = None,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        if not isinstance(record, str) or not record.strip():
            raise DealportError(status=400, code="bad_request", message="record is required.")
        if not isinstance(how, str) or not how.strip():
            raise DealportError(status=400, code="bad_request", message="how is required.")
        body: dict[str, Any] = {"record": record.strip(), "how": how.strip()}
        if direction:
            body["direction"] = str(direction)
        if said:
            body["said"] = str(said)
        if person:
            body["person"] = str(person)
        if when:
            body["when"] = str(when)
        headers: dict[str, str] | None = None
        if idempotency_key:
            body["idempotency_key"] = str(idempotency_key)
            headers = {"Idempotency-Key": str(idempotency_key)}
        return self.request("/api/v1/touches", method="POST", body=body, headers=headers)

    def correct_record_fact(
        self,
        *,
        withdraw_correction_id: str | None = None,
        company_id: str | None = None,
        bbl: str | None = None,
        person_name: str | None = None,
        person_page: str | None = None,
        fact: str | None = None,
        wrong_value: str | None = None,
        right_value: str | None = None,
        right_role: str | None = None,
        how: str | None = None,
        note: str | None = None,
        look_again: bool | None = None,
    ) -> dict[str, Any]:
        body: dict[str, Any] = {}
        if withdraw_correction_id:
            body["withdraw_correction_id"] = str(withdraw_correction_id)
        if company_id:
            body["company_id"] = str(company_id)
        if bbl:
            body["bbl"] = str(bbl)
        if person_name:
            body["person_name"] = str(person_name)
        if person_page:
            body["person_page"] = str(person_page)
        if fact:
            body["fact"] = str(fact)
        if wrong_value:
            body["wrong_value"] = str(wrong_value)
        if right_value:
            body["right_value"] = str(right_value)
        if right_role:
            body["right_role"] = str(right_role)
        if how:
            body["how"] = str(how)
        if note:
            body["note"] = str(note)
        if isinstance(look_again, bool):
            body["look_again"] = look_again
        return self.request("/api/v1/corrections", method="POST", body=body)

    def list_corrections(
        self,
        *,
        company_id: str | None = None,
        person_name: str | None = None,
        person_page: str | None = None,
    ) -> dict[str, Any]:
        query: list[tuple[str, str]] = []
        if company_id:
            query.append(("company_id", str(company_id)))
        if person_name:
            query.append(("person_name", str(person_name)))
        if person_page:
            query.append(("person_page", str(person_page)))
        qs = urllib.parse.urlencode(query)
        return self.request(f"/api/v1/corrections{f'?{qs}' if qs else ''}")

    def flag_company_fact(
        self,
        company_id: str,
        flag_type: str,
        summary: str,
        *,
        field_name: str | None = None,
        suggested_fix: str | None = None,
        source_url: str | None = None,
        agent_label: str | None = None,
    ) -> dict[str, Any]:
        body: dict[str, Any] = {
            "company_id": company_id,
            "flag_type": flag_type,
            "summary": summary,
        }
        if field_name:
            body["field_name"] = str(field_name)
        if suggested_fix:
            body["suggested_fix"] = str(suggested_fix)
        if source_url:
            body["source_url"] = str(source_url)
        if agent_label:
            body["agent_label"] = str(agent_label)
        return self.request("/api/v1/flags", method="POST", body=body)

    def list_company_flags(
        self,
        *,
        company_id: str | None = None,
        flag_type: str | None = None,
        status: str | None = None,
        limit: int | None = None,
    ) -> dict[str, Any]:
        query: list[tuple[str, str]] = []
        if company_id:
            query.append(("company_id", str(company_id)))
        if flag_type:
            query.append(("flag_type", str(flag_type)))
        if status:
            query.append(("status", str(status)))
        if limit is not None:
            query.append(("limit", str(limit)))
        qs = urllib.parse.urlencode(query)
        return self.request(f"/api/v1/flags{f'?{qs}' if qs else ''}")

    def resolve_company_flag(
        self,
        flag_id: str,
        status: str,
        *,
        resolution_note: str | None = None,
        resolved_by: str | None = None,
    ) -> dict[str, Any]:
        body: dict[str, Any] = {"flag_id": flag_id, "status": status}
        if resolution_note:
            body["resolution_note"] = str(resolution_note)
        if resolved_by:
            body["resolved_by"] = str(resolved_by)
        return self.request("/api/v1/flags", method="PATCH", body=body)
