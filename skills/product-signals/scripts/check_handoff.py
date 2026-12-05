#!/usr/bin/env python3
"""Check one v1 lifecycle handoff after validating the ranked list with check_fix_list.py.

    python3 -I check_handoff.py FIX_LIST.json HANDOFF.json

Read-only. Exit 0 for a ready handoff, 1 for invalid input, 2 for a workflow hold.
"""

import json
import re
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent
SCHEMAS = SCRIPTS.parent / "schema"


def read(path):
    with open(path, encoding="utf-8") as file:
        return json.load(file, parse_float=Decimal)


HANDOFF_SCHEMA = read(SCHEMAS / "handoff.v1.schema.json")
TIME_PATTERN = re.compile(HANDOFF_SCHEMA["$defs"]["time"]["pattern"])


def timestamp(value):
    if not TIME_PATTERN.fullmatch(value):
        raise ValueError("expected a timestamp with at most six fractional digits and a valid UTC offset (Z or ±HH:MM)")
    fmt = "%Y-%m-%dT%H:%M:%S.%f%z" if "." in value else "%Y-%m-%dT%H:%M:%S%z"
    return datetime.strptime(value.upper(), fmt)


def is_integer(value):
    return type(value) is int or (isinstance(value, Decimal) and value == value.to_integral_value())


# JSON Schema uses ECMAScript whitespace. Python's default additionally matches
# U+0085 and several control separators, and omits U+FEFF.
SCHEMA_NONSPACE = re.compile(r"[^\t-\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]")


def validate_handoff(value, schema, path="$"):
    """Check the keywords used by v1, retaining exact JSON numbers for integer fields."""
    if "$ref" in schema:
        schema = HANDOFF_SCHEMA["$defs"][schema["$ref"].rsplit("/", 1)[1]]
    kinds = schema.get("type")
    if kinds:
        actual = "integer" if is_integer(value) else {str: "string", dict: "object", type(None): "null"}.get(type(value))
        if actual not in (kinds if isinstance(kinds, list) else [kinds]):
            raise ValueError(f"{path}: expected {kinds}")
    if "enum" in schema and value not in schema["enum"]:
        raise ValueError(f"{path}: expected one of {schema['enum']}")
    if "minimum" in schema and value < schema["minimum"]:
        raise ValueError(f"{path}: below {schema['minimum']}")
    if schema.get("format") == "date-time":
        timestamp(value)
    elif schema.get("pattern") == r"\S" and not SCHEMA_NONSPACE.search(value):
        raise ValueError(f"{path}: must contain text")
    if isinstance(value, dict):
        for key in schema.get("required", []):
            if key not in value:
                raise ValueError(f"{path}: missing {key}")
        for key, child in value.items():
            if key not in schema["properties"]:
                raise ValueError(f"{path}: unknown field {key}")
            validate_handoff(child, schema["properties"][key], f"{path}.{key}")


def window_bound(value):
    value = value.strip()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        return datetime.fromisoformat(value).replace(tzinfo=timezone.utc)
    return timestamp(value)


def evidence_windows(item, list_end):
    """Resolve cited dates. Omitted windows and trailing day counts end with the list."""
    windows = {}
    for index, entry in enumerate(item["evidence"]):
        window = entry.get("window", "").strip()
        if not window or re.fullmatch(r"[1-9][0-9]*d", window):
            continue
        if "/" in window:
            start, end = map(window_bound, window.split("/"))
        else:
            # Older feedback tallies name inclusive UTC dates within the report year.
            dates = re.fullmatch(r"([A-Za-z]{3} [0-9]{1,2})-([A-Za-z]{3} [0-9]{1,2}) UTC", window)
            if not dates:
                raise ValueError("unsupported evidence window label, supply a start/end ISO interval")
            utc_year = list_end.astimezone(timezone.utc).year
            start, last_day = (datetime.strptime(f"{utc_year:04} {bound}", "%Y %b %d").replace(tzinfo=timezone.utc)
                               for bound in dates.groups())
            end = last_day + timedelta(days=1)
        if start >= end:
            raise ValueError("the evidence window must end after it starts")
        windows[index] = start, end
    return windows


def exposure_end(item, refs, windows):
    # Read both ratios from the cited ranked item, so the handoff cannot substitute counts.
    if not refs:
        return None
    entries = item["evidence"]
    reports = [refs[key] for key in ("baseline", "comparison", "corroboration")]
    indices = [report["index"] for report in reports]
    if len(set(indices)) != 3 or max(indices) >= len(entries):
        return None
    baseline_source, comparison_source, corroborating_source = (report["source"].strip() for report in reports)
    if corroborating_source in (baseline_source, comparison_source):
        return None
    baseline, comparison, corroboration = (entries[int(index)] for index in indices)
    for entry in (baseline, comparison, corroboration):
        if not all(entry.get(key, "").strip() for key in ("query", "link", "summary")):
            return None
    first, second = (windows.get(index) for index in indices[:2])
    if first is None or second is None or any("/" not in entry["window"] for entry in (baseline, comparison)):
        return None
    if first[1] > second[0]:
        return None
    for entry in (baseline, comparison):
        numbers = entry.get("numbers", {})
        eligible, exposed, adopted = (numbers.get(key) for key in ("eligible_opted_in", "exposed", "adopted"))
        if not all(is_integer(n) for n in (eligible, exposed, adopted)):
            return None
        if not (0 < exposed <= eligible and 0 <= adopted <= exposed):
            return None
    return second[1]


def matches_decision(decision, handoff, stage):
    return (decision is not None and decision["stage"] == stage
            and all(decision[key] == handoff[key] for key in ("item_id", "action", "scope")))


def next_step(item, handoff, list_window_end):
    stage = handoff["stage"]
    if stage != "trial" and handoff["action"] != "retire":
        raise ValueError("disable and retire-code require the retire action")
    if handoff["guardrail"] == "tripped":
        return "recover: follow the agreed recovery plan and verify restoration"
    decision = handoff["decision"]
    matches = matches_decision(decision, handoff, stage)
    if matches:
        if decision["outcome"] == "investigate":
            return "investigate: follow the recorded request for more evidence"
        if decision["outcome"] in ("declined", "deferred"):
            return "stop: the human declined or deferred this stage"
    if item["next_skill"] == "investigate":
        return "investigate: resolve the ranked item's evidence gap"
    list_end = timestamp(list_window_end)
    try:
        windows = evidence_windows(item, list_end)
    except (ValueError, OverflowError) as error:
        return f"investigate: check the evidence window ({error})"
    if handoff["action"] == "retire":
        demand_end = exposure_end(item, handoff.get("evidence"), windows)
        if demand_end is None:
            return "investigate: verify adoption and eligible exposure coverage in both windows and corroborate the finding"

    if not matches or decision["outcome"] != "approved":
        return "stop: obtain human approval for this item, action, scope and stage"
    plan_fields = {"guardrail_threshold", "minimum_sample", "follow_up_window", "rollback_trigger", "rollback_owner", "recovery_action"}
    if not item["acceptance_test"].get("measure_after", "").strip() or not plan_fields.issubset(handoff.get("measurement_plan", {})):
        return "stop: agree on the measurement and rollback plan before advancing"
    now = datetime.now(timezone.utc)
    approved_at = timestamp(decision["recorded_at"])
    if approved_at > now:
        return "stop: the approval is dated in the future"
    generated_at = timestamp(handoff["generated_at"])
    evidence_end = max([list_end] + [end for _, end in windows.values()])
    available_at = max(generated_at, evidence_end)
    if approved_at < available_at:
        return "stop: record approval once the ranked evidence is available and its windows are complete"
    if stage != "trial" and handoff["guardrail"] != "clear":
        return "stop: verify the guardrails before advancing retirement"
    observed = handoff.get("observation", {})
    disable_decision = observed.get("disable_decision")
    if stage == "retire-code":
        if not matches_decision(disable_decision, handoff, "disable") or disable_decision["outcome"] != "approved":
            return "stop: provide the prior disable approval for this item and scope"
        if disable_decision["record"].strip() == decision["record"].strip():
            return "stop: retiring code needs a separate decision after observing the disabled path"
        disabled, end, verified = (timestamp(observed[k]) for k in ("disabled_at", "ends_at", "verified_at"))
        disable_approved_at = timestamp(disable_decision["recorded_at"])
        if disable_approved_at >= disabled:
            return "stop: the disable approval must precede the actual disable time"
        if disable_approved_at < available_at:
            return "investigate: the disable approval must cover the available snapshot and completed evidence windows"
        if not disabled < end <= verified < approved_at:
            return "stop: complete observation and verification before recording the code retirement decision"

    if generated_at < evidence_end:
        return "stop: regenerate the ranked evidence snapshot after the cited windows close"

    data = handoff["irreversible_data"]
    if data is not None:
        approval = data["decision"]
        if not approval or approval["outcome"] != "approved" or approval["scope"] != data["scope"]:
            return "stop: retain the data until the exact scope has explicit approval"
        if timestamp(approval["recorded_at"]) > now:
            return "stop: the data approval is dated in the future"
        record = approval["record"].strip()
        if record == decision["record"].strip() or (disable_decision and record == disable_decision["record"].strip()):
            return "stop: the irreversible data decision requires its own record"
    return "ready: carry only the approved stage and scope into the spec"


def evaluate(list_path, handoff_path):
    # Feed the unchanged canonical CLI the same snapshot used to resolve the item.
    snapshot = Path(list_path).read_bytes()
    ranked = json.loads(snapshot, parse_float=Decimal)
    canonical = subprocess.run([sys.executable, "-I", str(SCRIPTS / "check_fix_list.py"), "/dev/stdin"],
                               input=snapshot, capture_output=True)
    if canonical.returncode:
        raise ValueError(canonical.stdout.decode().strip() or "ranked list failed canonical validation")
    handoff = read(handoff_path)
    validate_handoff(handoff, HANDOFF_SCHEMA)
    if any(handoff[key] != ranked[key] for key in ("project", "generated_at")):
        raise ValueError("handoff belongs to a different ranked list")
    matches = [item for item in ranked["items"] if item["id"] == handoff["item_id"]]
    if len(matches) != 1:
        raise ValueError("handoff must identify exactly one ranked item")
    return next_step(matches[0], handoff, ranked["window"]["end"])


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    try:
        result = evaluate(*sys.argv[1:])
    except (OSError, ValueError, InvalidOperation) as error:
        print(f"invalid: {error}")
        sys.exit(1)
    print(result)
    sys.exit(0 if result.startswith("ready:") else 2)
