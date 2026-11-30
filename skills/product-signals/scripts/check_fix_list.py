#!/usr/bin/env python3
"""Validate a fix list against schema/fix-list.schema.json, standard library only.

    python3 -I check_fix_list.py FIX_LIST.json

Checks required fields, enum values, types, unique ids, ranks 1..N in priority order, and that
each item's priority.score matches reach * impact * confidence / effort_days within 1%.
This is a focused checker for this one schema, not a general JSON Schema validator.
Exits 0 when valid, 1 with a list of problems otherwise.
"""

import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SCHEMA = os.path.join(HERE, "..", "schema", "fix-list.schema.json")


def check(node, schema, defs, path, problems):
    if "$ref" in schema:
        schema = defs[schema["$ref"].split("/")[-1]]
    kinds = schema.get("type")
    if kinds:
        kinds = kinds if isinstance(kinds, list) else [kinds]
        mapping = {"object": dict, "array": list, "string": str, "integer": int, "number": (int, float), "null": type(None)}
        if not any(isinstance(node, mapping[k]) and not (k in ("integer", "number") and isinstance(node, bool)) for k in kinds):
            problems.append(f"{path}: expected {'/'.join(kinds)}")
            return
    if "enum" in schema and node not in schema["enum"]:
        problems.append(f"{path}: {node!r} is not one of {schema['enum']}")
    if isinstance(node, dict):
        for key in schema.get("required", []):
            if key not in node:
                problems.append(f"{path}: missing {key}")
        props = schema.get("properties", {})
        if schema.get("additionalProperties") is False:
            for key in node:
                if key not in props:
                    problems.append(f"{path}: unknown field {key}")
        for key, value in node.items():
            if key in props:
                check(value, props[key], defs, f"{path}.{key}", problems)
    if isinstance(node, list):
        if len(node) < schema.get("minItems", 0):
            problems.append(f"{path}: needs at least {schema['minItems']} item(s)")
        for i, value in enumerate(node):
            check(value, schema.get("items", {}), defs, f"{path}[{i}]", problems)
    if isinstance(node, (int, float)) and not isinstance(node, bool):
        if "minimum" in schema and node < schema["minimum"]:
            problems.append(f"{path}: below {schema['minimum']}")
        if "maximum" in schema and node > schema["maximum"]:
            problems.append(f"{path}: above {schema['maximum']}")
        if "exclusiveMinimum" in schema and node <= schema["exclusiveMinimum"]:
            problems.append(f"{path}: must be above {schema['exclusiveMinimum']}")


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    with open(SCHEMA) as handle:
        schema = json.load(handle)
    with open(sys.argv[1]) as handle:
        data = json.load(handle)
    problems = []
    check(data, schema, schema.get("$defs", {}), "$", problems)
    items = data.get("items", []) if isinstance(data, dict) else []
    ids = [i.get("id") for i in items if isinstance(i, dict)]
    if len(ids) != len(set(ids)):
        problems.append("$.items: ids must be unique")
    ranks = [i.get("rank") for i in items if isinstance(i, dict)]
    if ranks and sorted(ranks) != list(range(1, len(items) + 1)):
        problems.append("$.items: ranks must be 1..N with no gaps")
    by_rank = sorted((i for i in items if isinstance(i, dict) and isinstance(i.get("rank"), int)), key=lambda i: i["rank"])
    scores = [((i.get("priority") or {}).get("score")) for i in by_rank]
    if all(isinstance(s, (int, float)) for s in scores) and scores != sorted(scores, reverse=True):
        problems.append("$.items: rank order must follow priority.score, highest first")
    for i in by_rank:
        inputs = (i.get("priority") or {}).get("inputs") or {}
        try:
            expected = inputs["reach"] * inputs["impact"] * inputs["confidence"] / inputs["effort_days"]
        except (KeyError, TypeError, ZeroDivisionError):
            continue
        score = (i.get("priority") or {}).get("score")
        if isinstance(score, (int, float)) and abs(score - expected) > max(0.01 * abs(expected), 1e-9):
            problems.append(f"item {i.get('id')}: priority.score {score} does not match its inputs ({expected:.4g})")
    if problems:
        print("\n".join(problems))
        sys.exit(1)
    print(f"valid: {len(items)} item(s)")


if __name__ == "__main__":
    main()
