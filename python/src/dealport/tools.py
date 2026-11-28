"""Universal agent tool schemas & Python callables for OpenAI, Anthropic, LangChain, CrewAI, Agno & DSPy."""

from __future__ import annotations

import copy
import inspect
import json
from typing import Any, Callable, Mapping

from .client import Dealport

_COMPANY_FILTER_PROPERTIES: dict[str, dict[str, Any]] = {
    "state": {"type": "string", "description": "Two-letter US state code, e.g. OH"},
    "counties": {
        "type": "array",
        "items": {"type": "string"},
        "description": "Counties within state, e.g. ['Lucas', 'Montgomery']",
    },
    "cities": {
        "type": "array",
        "items": {"type": "string"},
        "description": "Cities within state, e.g. ['Toledo', 'Dayton']",
    },
    "naics": {
        "type": "array",
        "items": {"type": "string"},
        "description": "2-to-6 digit NAICS codes, e.g. ['238220', '332710']",
    },
    "domain": {"type": "string", "description": "Company website domain, e.g. acme.com"},
    "name_starts_with": {"type": "string", "description": "Company name prefix (at least 2 letters)"},
    "min_revenue": {"type": "number", "description": "Minimum annual revenue in USD"},
    "max_revenue": {"type": "number", "description": "Maximum annual revenue in USD"},
    "min_employees": {"type": "integer", "description": "Minimum headcount"},
    "max_employees": {"type": "integer", "description": "Maximum headcount"},
    "independent": {
        "type": "boolean",
        "description": "Only privately held independent companies",
    },
    "licensed": {
        "type": "boolean",
        "description": "Only companies holding an active state license",
    },
    "owner_contact": {
        "type": "boolean",
        "description": "Only companies with an owner phone or email on file",
    },
}

TOOL_SPECS: list[dict[str, Any]] = [
    {
        "name": "balance",
        "paid": False,
        "avery_mutation": False,
        "description": "Read available plain-USD balance, spend caps, granted key scopes, and per-action USD rates ($0.00).",
        "parameters": {"type": "object", "properties": {}, "additionalProperties": False},
    },
    {
        "name": "preview_companies",
        "paid": False,
        "avery_mutation": False,
        "description": "Size a US company buy-box for $0.00 before spending anything: returns matching_count and up to 5 sample companies.",
        "parameters": {
            "type": "object",
            "properties": copy.deepcopy(_COMPANY_FILTER_PROPERTIES),
            "additionalProperties": False,
        },
    },
    {
        "name": "search_companies",
        "paid": True,
        "avery_mutation": False,
        "description": "Search Dealport's 28M+ US company Records across state, NAICS codes, revenue, headcount, independence, or domain ($0.01/company; $0.00 repeat within 30 days).",
        "parameters": {
            "type": "object",
            "properties": {
                **copy.deepcopy(_COMPANY_FILTER_PROPERTIES),
                "limit": {"type": "integer", "description": "Maximum companies to return (1 to 50)"},
                "offset": {"type": "integer", "description": "Pagination offset"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "search_buildings",
        "paid": True,
        "avery_mutation": False,
        "description": "Search NYC commercial and multifamily buildings by borough, unit count, loan maturity year, lender type, and property signals ($0.01/property; $0.00 repeat within 30 days).",
        "parameters": {
            "type": "object",
            "required": ["borough"],
            "properties": {
                "borough": {
                    "type": "string",
                    "enum": ["MN", "BK", "QN", "BX", "SI"],
                    "description": "NYC borough code (MN, BK, QN, BX, or SI)",
                },
                "min_units": {"type": "integer", "description": "Minimum residential units"},
                "q": {"type": "string", "description": "Address or owner name query"},
                "loan_due_by": {"type": "integer", "description": "Mortgage maturity year upper bound"},
                "loan_holder": {
                    "type": "string",
                    "enum": ["agency", "cmbs", "bank"],
                    "description": "Mortgage lender category",
                },
                "signal": {"type": "string", "description": "Property regulatory or distress signal"},
                "limit": {"type": "integer", "description": "Maximum properties to return (1 to 50)"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "get_record",
        "paid": True,
        "avery_mutation": False,
        "description": "Open one cited company Record (UUID) or NYC building Record (10-digit BBL) with primary public-filing citations ($0.01; $0.00 repeat within 30 days).",
        "parameters": {
            "type": "object",
            "required": ["record_id"],
            "properties": {
                "record_id": {"type": "string", "description": "Dealport company UUID or 10-digit NYC BBL"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "get_record_evidence",
        "paid": False,
        "avery_mutation": False,
        "description": "Export primary public-filing evidence for a company Record already opened within the last 30 days ($0.00).",
        "parameters": {
            "type": "object",
            "required": ["record_id"],
            "properties": {
                "record_id": {"type": "string", "description": "Dealport company UUID"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "fetch_company_pages",
        "paid": True,
        "avery_mutation": False,
        "description": "Read clean Markdown from company websites by Dealport company UUID or domain ($0.00 cached within 30 days / $0.01 live).",
        "parameters": {
            "type": "object",
            "properties": {
                "company_ids": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Dealport company UUIDs",
                },
                "domains": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Company website domains",
                },
                "paths": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Specific URL paths such as ['/', '/about']",
                },
                "force_refresh": {"type": "boolean", "description": "Force live fetch instead of 30-day cache"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "match_company_list",
        "paid": False,
        "avery_mutation": False,
        "description": "Match a CSV string of company names and domains against Dealport's 28M+ US company Records for $0.00.",
        "parameters": {
            "type": "object",
            "required": ["csv"],
            "properties": {
                "csv": {"type": "string", "description": "CSV text with header row (name, domain, city, state)"},
                "project_name": {"type": "string", "description": "Optional Project name"},
                "watch": {"type": "boolean", "description": "Monitor matched companies weekly ($0.05/mo each)"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "lookup_property",
        "paid": True,
        "avery_mutation": False,
        "description": "50-state US property and parcel lookup across 160M+ US parcels: returns deed owner of record, tax mailing address, APN, building attributes, zoning, valuation, sale history, and cited county records ($0.03 per parcel; $0.00 on miss or 30-day repeat).",
        "parameters": {
            "type": "object",
            "properties": {
                "address": {"type": "string", "description": "US street address across any of the 50 states"},
                "city": {"type": "string", "description": "Optional city when not included in address"},
                "state": {"type": "string", "description": "Optional two-letter US state code"},
                "zip": {"type": "string", "description": "Optional 5-digit ZIP code"},
                "apn": {"type": "string", "description": "Optional county Assessor Parcel Number (APN)"},
                "bbl": {"type": "string", "description": "Optional 10-digit NYC BBL"},
                "include_permits": {
                    "type": "boolean",
                    "description": "Include recent building permit history when available",
                },
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "resolve_llc_owner",
        "paid": True,
        "avery_mutation": False,
        "description": "Unmask any US LLC, holding entity, or US property address to the human Managing Member or Principal (piercing Registered Agents, CPA/law firms, and parent holding entities) with verified direct phones, emails, and cited public sources ($0.09 strictly on verified contact hit; $0.00 on miss, identity-only hit, or 30-day repeat).",
        "parameters": {
            "type": "object",
            "properties": {
                "llc_name": {"type": "string", "description": "US LLC, corporation, or holding entity name to unmask"},
                "state": {"type": "string", "description": "Two-letter US state code, e.g. CA, TX, DE"},
                "city": {"type": "string", "description": "Optional city of the entity or property"},
                "mailing_address": {"type": "string", "description": "Optional tax or filing mailing address"},
                "care_of": {"type": "string", "description": "Optional care-of name from a deed or tax roll"},
                "property_address": {
                    "type": "string",
                    "description": "Optional US street address to look up and unmask in one call",
                },
                "company_id": {"type": "string", "description": "Optional Dealport company UUID"},
                "person": {"type": "string", "description": "Optional specific principal name to verify"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "find_connection",
        "paid": True,
        "avery_mutation": False,
        "description": "Check direct follows, mutual social connections, and shared past employers or schools between your team and a target owner or lead, returning connection strength and a natural one-line intro opener ($0.02 when a warm path is found; $0.00 when none is found or on 30-day repeat).",
        "parameters": {
            "type": "object",
            "required": ["person_name"],
            "properties": {
                "person_name": {
                    "type": "string",
                    "description": "Full name of the target founder, owner, or executive",
                },
                "company_name": {"type": "string", "description": "Target person's company or entity name"},
                "company_domain": {"type": "string", "description": "Target company's website domain"},
                "x_handle": {"type": "string", "description": "Target person's X handle if known"},
                "linkedin_url": {"type": "string", "description": "Target person's LinkedIn profile URL if known"},
                "city": {"type": "string", "description": "Target person's city"},
                "state": {"type": "string", "description": "Target person's two-letter US state code"},
                "my_x_handle": {"type": "string", "description": "Your X handle"},
                "my_linkedin_url": {"type": "string", "description": "Your LinkedIn profile URL"},
                "my_instagram_handle": {"type": "string", "description": "Your Instagram handle"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "scan_followers",
        "paid": True,
        "avery_mutation": False,
        "description": "Scan 10 to 500 followers on X, Instagram, or TikTok against your buy-box to surface qualified founders, owners, operators, and investors linked to Dealport company Records ($0.15 per 100 sampled followers; $0.00 when zero followers are sampled).",
        "parameters": {
            "type": "object",
            "required": ["platform", "handle"],
            "properties": {
                "platform": {
                    "type": "string",
                    "enum": ["x", "instagram", "tiktok"],
                    "description": "Social platform to scan",
                },
                "handle": {"type": "string", "description": "Public account handle to scan, e.g. @handle"},
                "limit": {"type": "integer", "description": "Followers to sample (10 to 500, default 100)"},
                "icp_prompt": {"type": "string", "description": "Optional buy-box filter to score and rank leads"},
                "project_id": {"type": "string", "description": "Optional Dealport Project UUID"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "find_owner",
        "paid": True,
        "avery_mutation": False,
        "description": "Resolve the human principal behind a company and return verified direct phones, emails, and professional profile ($0.09 on verified hit; $0.00 on miss).",
        "parameters": {
            "type": "object",
            "required": ["company_id"],
            "properties": {
                "company_id": {"type": "string", "description": "Dealport company UUID"},
                "person": {"type": "string", "description": "Optional principal full name"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "find_contact",
        "paid": True,
        "avery_mutation": False,
        "description": "Resolve a company stakeholder's verified direct phone, email, and professional profile ($0.09 on verified hit; $0.00 on miss).",
        "parameters": {
            "type": "object",
            "required": ["company_id"],
            "properties": {
                "company_id": {"type": "string", "description": "Dealport company UUID"},
                "person": {"type": "string", "description": "Optional stakeholder full name"},
                "role": {"type": "string", "description": "Optional stakeholder title or role"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "research_building_owners",
        "paid": True,
        "avery_mutation": False,
        "description": "Quote ($0.00 when confirm_max_usd is omitted) or resolve ($0.05/owner) human owners and contacts behind 1 to 50 NYC building BBLs.",
        "parameters": {
            "type": "object",
            "required": ["bbls"],
            "properties": {
                "bbls": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "10-digit NYC BBL identifiers",
                },
                "project_name": {"type": "string", "description": "Optional Project name"},
                "confirm_max_usd": {
                    "type": "number",
                    "description": "Maximum USD spend confirmation after reviewing free quote",
                },
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "research_company",
        "paid": True,
        "avery_mutation": False,
        "description": "Run deep cited company research covering operations, ownership structure, revenue, and principal contacts ($0.50; $0.00 repeat within 30 days).",
        "parameters": {
            "type": "object",
            "required": ["company_id"],
            "properties": {
                "company_id": {"type": "string", "description": "Dealport company UUID"},
                "poll": {"type": "boolean", "description": "Wait until research finishes"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "list_playbooks",
        "paid": False,
        "avery_mutation": False,
        "description": "List Dealport first-party library Playbooks and workspace-authored Playbooks ($0.00).",
        "parameters": {
            "type": "object",
            "properties": {
                "playbook_id": {"type": "string", "description": "Optional Playbook template key or solution_version_id"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "get_playbook",
        "paid": False,
        "avery_mutation": False,
        "description": "Inspect a specific library template_key or workspace Playbook solution_version_id ($0.00).",
        "parameters": {
            "type": "object",
            "required": ["playbook_id"],
            "properties": {
                "playbook_id": {"type": "string", "description": "Playbook template key or solution_version_id"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "save_playbook",
        "paid": False,
        "avery_mutation": False,
        "description": "Create or update a workspace Playbook with qualification rules, ranking factors, fields, and checks ($0.00).",
        "parameters": {
            "type": "object",
            "properties": {
                "name": {"type": "string", "description": "Playbook name"},
                "purpose": {"type": "string", "description": "Mandate summary"},
                "template_key": {"type": "string", "description": "Optional library template key"},
                "solution_version_id": {"type": "string", "description": "Existing workspace Playbook version UUID"},
                "rules": {"type": "array", "items": {"type": "object"}, "description": "Qualification rules"},
                "ranking_factors": {"type": "array", "items": {"type": "object"}, "description": "Ranking factors"},
                "fields": {"type": "array", "items": {"type": "object"}, "description": "Research schema fields"},
                "field_checks": {"type": "array", "items": {"type": "object"}, "description": "Deterministic field checks"},
                "change_note": {"type": "string", "description": "Version change note"},
                "apply_to_project_id": {"type": "string", "description": "Optional Project UUID to upgrade"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "list_projects",
        "paid": False,
        "avery_mutation": False,
        "description": "List workspace Projects with Playbook, evaluated record counts, and qualified lead counts ($0.00).",
        "parameters": {"type": "object", "properties": {}, "additionalProperties": False},
    },
    {
        "name": "project_leads",
        "paid": False,
        "avery_mutation": False,
        "description": "Read ranked leads, scores, and rule verdicts in a Project ($0.00).",
        "parameters": {
            "type": "object",
            "required": ["project_id"],
            "properties": {
                "project_id": {"type": "string", "description": "Project UUID"},
                "show": {
                    "type": "string",
                    "enum": ["qualified", "review", "all"],
                    "description": "Lead filter view",
                },
                "limit": {"type": "integer", "description": "Maximum leads to return (1 to 100)"},
                "offset": {"type": "integer", "description": "Pagination offset"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "create_project",
        "paid": False,
        "avery_mutation": False,
        "description": "Create a Dealport Project from a Playbook template_key, solution_version_id, or custom rules, with optional saved company_search ($0.00).",
        "parameters": {
            "type": "object",
            "required": ["name"],
            "properties": {
                "name": {"type": "string", "description": "Project name"},
                "goal": {"type": "string", "description": "Optional origination goal"},
                "template_key": {"type": "string", "description": "Optional library Playbook template key"},
                "solution_version_id": {"type": "string", "description": "Optional workspace Playbook version UUID"},
                "company_search": {"type": "object", "description": "Saved company search filters"},
                "enabled": {"type": "boolean", "description": "Enable scheduled runs"},
                "weekly_quota": {"type": "integer", "description": "Records per scheduled run (1 to 500)"},
                "cadence": {"type": "string", "enum": ["weekly", "monthly"], "description": "Schedule cadence"},
                "monthly_budget_usd": {"type": "number", "description": "Monthly Project USD budget cap"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "project_source",
        "paid": False,
        "avery_mutation": False,
        "description": "Read or update a Project's saved search, schedule, and monthly_budget_usd ($0.00).",
        "parameters": {
            "type": "object",
            "required": ["project_id"],
            "properties": {
                "project_id": {"type": "string", "description": "Project UUID"},
                "solution_version_id": {"type": "string", "description": "Workspace Playbook version UUID"},
                "company_search": {"type": "object", "description": "Updated saved company search filters"},
                "enabled": {"type": "boolean", "description": "Enable or pause scheduled runs"},
                "weekly_quota": {"type": "integer", "description": "Records per scheduled run (1 to 500)"},
                "cadence": {"type": "string", "enum": ["weekly", "monthly"], "description": "Schedule cadence"},
                "monthly_budget_usd": {"type": "number", "description": "Monthly Project USD budget cap"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "run_project",
        "paid": True,
        "avery_mutation": False,
        "description": "Quote ($0.00 when confirm_max_usd is omitted) or start ($0.05/record) a background Playbook batch on a Project's saved search.",
        "parameters": {
            "type": "object",
            "required": ["project_id"],
            "properties": {
                "project_id": {"type": "string", "description": "Project UUID"},
                "count": {"type": "integer", "description": "Number of search matches to evaluate (1 to 500)"},
                "confirm_max_usd": {
                    "type": "number",
                    "description": "Maximum USD spend confirmation after reviewing free quote",
                },
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "project_run_status",
        "paid": False,
        "avery_mutation": False,
        "description": "Poll progress and qualified counts for a background Project Playbook batch ($0.00).",
        "parameters": {
            "type": "object",
            "required": ["project_id", "batch_id"],
            "properties": {
                "project_id": {"type": "string", "description": "Project UUID"},
                "batch_id": {"type": "string", "description": "Batch identifier from run_project"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "annotate_companies",
        "paid": False,
        "avery_mutation": False,
        "description": "Save 0-100 rubric score, verdict, and rationale for a company into a Dealport Project ($0.00).",
        "parameters": {
            "type": "object",
            "required": ["company_id"],
            "properties": {
                "company_id": {"type": "string", "description": "Dealport company UUID"},
                "project_name": {"type": "string", "description": "Target Project name"},
                "score": {"type": "number", "description": "0 to 100 qualification score"},
                "verdict": {
                    "type": "string",
                    "enum": ["priority", "qualified", "review", "pass"],
                    "description": "Qualification verdict",
                },
                "rationale": {"type": "string", "description": "Concise evidence-backed rationale"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "watch_companies",
        "paid": True,
        "avery_mutation": False,
        "description": "Monitor target companies weekly in a Dealport Project for leadership, headcount, license, and filing signals ($0.05/company/month).",
        "parameters": {
            "type": "object",
            "required": ["company_ids"],
            "properties": {
                "company_ids": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Dealport company UUIDs to monitor",
                },
                "project_name": {"type": "string", "description": "Target Project name"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "what_changed",
        "paid": False,
        "avery_mutation": False,
        "description": "Read weekly leadership, staff, filing, license, and news signals across watched companies ($0.00).",
        "parameters": {
            "type": "object",
            "properties": {
                "days": {"type": "integer", "description": "Lookback window in days (default 7)"},
                "limit": {"type": "integer", "description": "Maximum signals to return"},
                "project_id": {"type": "string", "description": "Optional Project UUID"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "list_watch_webhooks",
        "paid": False,
        "avery_mutation": False,
        "description": "List registered weekly Project change webhooks ($0.00).",
        "parameters": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string", "description": "Optional Project UUID"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "create_watch_webhook",
        "paid": False,
        "avery_mutation": False,
        "description": "Register an HTTPS webhook endpoint for weekly Project change events ($0.00).",
        "parameters": {
            "type": "object",
            "required": ["target_url"],
            "properties": {
                "target_url": {"type": "string", "description": "HTTPS listener URL"},
                "name": {"type": "string", "description": "Optional webhook label"},
                "project_id": {"type": "string", "description": "Optional Project UUID"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "delete_watch_webhook",
        "paid": False,
        "avery_mutation": False,
        "description": "Delete a Project change webhook by ID ($0.00).",
        "parameters": {
            "type": "object",
            "required": ["webhook_id"],
            "properties": {
                "webhook_id": {"type": "string", "description": "Webhook identifier"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "list_blocklist",
        "paid": False,
        "avery_mutation": False,
        "description": "List NDA, portfolio, CRM, and passed-deal exclusions in the workspace blocklist ($0.00).",
        "parameters": {
            "type": "object",
            "properties": {
                "reason": {"type": "string", "description": "Optional exclusion reason filter"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "add_blocklist",
        "paid": False,
        "avery_mutation": False,
        "description": "Add company domains or names to the workspace exclusion blocklist ($0.00).",
        "parameters": {
            "type": "object",
            "required": ["entries"],
            "properties": {
                "entries": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Domains or company names to exclude",
                },
                "reason": {"type": "string", "description": "Exclusion reason (nda, portfolio, crm, dead_deal, manual)"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "remove_blocklist",
        "paid": False,
        "avery_mutation": False,
        "description": "Remove an entry from the workspace exclusion blocklist ($0.00).",
        "parameters": {
            "type": "object",
            "properties": {
                "block_id": {"type": "string", "description": "Blocklist entry ID"},
                "domain": {"type": "string", "description": "Domain to remove"},
                "company_name": {"type": "string", "description": "Company name to remove"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "avery_status",
        "paid": False,
        "avery_mutation": False,
        "description": "Read active owner conversations and pending Warm Yes introductions from Avery (Dealport's AI outreach specialist) ($0.00).",
        "parameters": {"type": "object", "properties": {}, "additionalProperties": False},
    },
    {
        "name": "avery_reach_out",
        "paid": True,
        "avery_mutation": True,
        "description": "Ask Avery (Dealport's AI outreach specialist, who always discloses she is an AI) to reach out to a company's owner ($0.02 per email Avery sends, up to 150 owners/month self-serve).",
        "parameters": {
            "type": "object",
            "required": ["company_id"],
            "properties": {
                "company_id": {"type": "string", "description": "Dealport company UUID"},
                "intent": {"type": "string", "description": "Origination or partnership intent"},
                "message": {"type": "string", "description": "Optional context note for Avery"},
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "avery_accept_intro",
        "paid": True,
        "avery_mutation": True,
        "description": "Accept a double-opt-in Warm Yes owner introduction from Avery ($25.00).",
        "parameters": {
            "type": "object",
            "required": ["conversation_id"],
            "properties": {
                "conversation_id": {"type": "string", "description": "Avery conversation identifier"},
            },
            "additionalProperties": False,
        },
    },
]


def _select_specs(*, include_paid: bool = True, include_avery_mutations: bool = False) -> list[dict[str, Any]]:
    selected: list[dict[str, Any]] = []
    for spec in TOOL_SPECS:
        if spec["avery_mutation"] and not include_avery_mutations:
            continue
        if spec["paid"] and not include_paid:
            continue
        selected.append(spec)
    return selected


def openai_tools(
    *,
    include_paid: bool = True,
    include_avery_mutations: bool = False,
) -> list[dict[str, Any]]:
    """Return OpenAI Chat Completions / Function Calling tool definitions."""
    return [
        {
            "type": "function",
            "function": {
                "name": spec["name"],
                "description": spec["description"],
                "parameters": copy.deepcopy(spec["parameters"]),
            },
        }
        for spec in _select_specs(include_paid=include_paid, include_avery_mutations=include_avery_mutations)
    ]


def anthropic_tools(
    *,
    include_paid: bool = True,
    include_avery_mutations: bool = False,
) -> list[dict[str, Any]]:
    """Return Anthropic Messages API tool definitions."""
    return [
        {
            "name": spec["name"],
            "description": spec["description"],
            "input_schema": copy.deepcopy(spec["parameters"]),
        }
        for spec in _select_specs(include_paid=include_paid, include_avery_mutations=include_avery_mutations)
    ]


def dispatch_tool_call(
    client: Dealport,
    name: str,
    arguments: str | Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """Execute a tool call by name and JSON string or dict arguments against a Dealport client."""
    if isinstance(arguments, str):
        parsed_args = json.loads(arguments) if arguments.strip() else {}
    elif isinstance(arguments, Mapping):
        parsed_args = dict(arguments)
    else:
        parsed_args = {}

    known_names = {spec["name"] for spec in TOOL_SPECS}
    if name not in known_names:
        raise ValueError(f"Unknown Dealport tool: {name}")

    method = getattr(client, name)
    return method(**parsed_args)


def _json_type_to_python(prop_schema: Mapping[str, Any], required: bool) -> Any:
    json_type = prop_schema.get("type")
    if json_type == "string":
        base: Any = str
    elif json_type == "integer":
        base = int
    elif json_type == "number":
        base = float
    elif json_type == "boolean":
        base = bool
    elif json_type == "array":
        items = prop_schema.get("items")
        if isinstance(items, Mapping) and items.get("type") == "string":
            base = list[str]
        else:
            base = list[Any]
    else:
        base = dict[str, Any]
    return base if required else (base | None)


def _build_callable(client: Dealport, spec: Mapping[str, Any]) -> Callable[..., dict[str, Any]]:
    tool_name = str(spec["name"])
    schema = spec["parameters"]
    props: Mapping[str, Mapping[str, Any]] = schema.get("properties", {})
    required_set = set(schema.get("required", []))

    ordered_keys = [k for k in props if k in required_set] + [k for k in props if k not in required_set]
    sig_params: list[inspect.Parameter] = []
    annotations: dict[str, Any] = {"return": dict[str, Any]}
    doc_lines = [str(spec["description"])]
    if ordered_keys:
        doc_lines.append("")
        doc_lines.append("Args:")

    for key in ordered_keys:
        prop = props[key]
        is_req = key in required_set
        py_type = _json_type_to_python(prop, is_req)
        annotations[key] = py_type
        sig_params.append(
            inspect.Parameter(
                name=key,
                kind=inspect.Parameter.POSITIONAL_OR_KEYWORD if is_req else inspect.Parameter.KEYWORD_ONLY,
                default=inspect.Parameter.empty if is_req else None,
                annotation=py_type,
            )
        )
        desc = prop.get("description", "")
        doc_lines.append(f"    {key}: {desc}")

    def _tool_fn(*args: Any, **kwargs: Any) -> dict[str, Any]:
        bound = _tool_fn.__signature__.bind(*args, **kwargs)  # type: ignore[attr-defined]
        call_kwargs = {k: v for k, v in bound.arguments.items() if v is not None}
        return dispatch_tool_call(client, tool_name, call_kwargs)

    _tool_fn.__name__ = tool_name
    _tool_fn.__qualname__ = tool_name
    _tool_fn.__doc__ = "\n".join(doc_lines)
    _tool_fn.__annotations__ = annotations
    _tool_fn.__signature__ = inspect.Signature(parameters=sig_params, return_annotation=dict[str, Any])  # type: ignore[attr-defined]
    return _tool_fn


def as_callables(
    client: Dealport | None = None,
    *,
    include_paid: bool = True,
    include_avery_mutations: bool = False,
) -> list[Callable[..., dict[str, Any]]]:
    """Return typed, signature-annotated Python functions for OpenAI Agents SDK, Agno, CrewAI, DSPy & LangChain."""
    dp = client or Dealport()
    return [
        _build_callable(dp, spec)
        for spec in _select_specs(include_paid=include_paid, include_avery_mutations=include_avery_mutations)
    ]
