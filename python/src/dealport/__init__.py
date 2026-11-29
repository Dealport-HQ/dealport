"""Official zero-dependency Dealport Python SDK, CLI, and AI agent tool adapters."""

from .client import (
    DEFAULT_BASE_URL,
    LLMS_TXT_URL,
    MARKET_RECORD_TYPES,
    MCP_SERVER_URL,
    RECORD_TYPES,
    Dealport,
    DealportError,
    RecordType,
    clear_stored_credentials,
    get_credentials_path,
    normalize_company_filters,
    normalize_market_record_filters,
    read_stored_credentials,
    resolve_api_key,
    write_stored_credentials,
)
from .tools import TOOL_SPECS, anthropic_tools, as_callables, dispatch_tool_call, openai_tools

__version__ = "0.1.10"

__all__ = [
    "__version__",
    "DEFAULT_BASE_URL",
    "MCP_SERVER_URL",
    "LLMS_TXT_URL",
    "MARKET_RECORD_TYPES",
    "RECORD_TYPES",
    "RecordType",
    "Dealport",
    "DealportError",
    "TOOL_SPECS",
    "get_credentials_path",
    "read_stored_credentials",
    "write_stored_credentials",
    "clear_stored_credentials",
    "resolve_api_key",
    "normalize_company_filters",
    "normalize_market_record_filters",
    "openai_tools",
    "anthropic_tools",
    "as_callables",
    "dispatch_tool_call",
]
