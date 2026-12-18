"""Convert a RenderForm spec into A2UI v0.8 server-to-client messages.

The LLM only fills a small, typed schema (RenderForm). This module deterministically
turns it into valid A2UI JSON, so the UI never breaks because of malformed model output.

Standard A2UI components are used for every input (TextField, DateTimeInput, CheckBox,
MultipleChoice, Slider, Text, Column, Row). The multi-step shell is a custom catalog
component, `FormWizard`, which owns the header, progress bar, review step and submit action.
"""

import re
from typing import Any

from src.a2ui.schemas import FormField, RenderForm

DATA_ROOT = "form"
SUBMIT_ACTION = "submit_form"
EMAIL_REGEX = r"^[^@\s]+@[^@\s]+\.[^@\s]+$"
PHONE_REGEX = r"^\+?[0-9 ()\-]{6,20}$"

_TEXT_FIELD_TYPES = {
    "text": "shortText",
    "email": "shortText",
    "phone": "shortText",
    "long_text": "longText",
    "number": "number",
    "password": "obscured",
}
_REGEX = {"email": EMAIL_REGEX, "phone": PHONE_REGEX}
_DATE_FLAGS = {
    "date": (True, False),
    "time": (False, True),
    "datetime": (True, True),
}


def _lit(text: str) -> dict:
    return {"literalString": text}


def _path(name: str) -> dict:
    return {"path": f"/{DATA_ROOT}/{name}"}


def _slug(text: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_")
    return slug or "field"


def normalize_form(spec: RenderForm) -> RenderForm:
    """Make field names safe/unique and fix inconsistent field definitions."""
    seen: set[str] = set()
    steps = []
    for step in spec.steps:
        fields: list[FormField] = []
        for field in step.fields:
            name = base = _slug(field.name)
            i = 2
            while name in seen:
                name = f"{base}_{i}"
                i += 1
            seen.add(name)

            update: dict[str, Any] = {"name": name}
            if field.type in ("select", "multiselect") and not field.options:
                update["type"] = "text"  # can't render a choice without options
            if field.type == "slider":
                lo = field.min if field.min is not None else 0
                hi = field.max if field.max is not None else 10
                update["min"], update["max"] = min(lo, hi), max(lo, hi)
            fields.append(field.model_copy(update=update))
        steps.append(step.model_copy(update={"fields": fields}))
    return spec.model_copy(update={"steps": steps})


def _initial_value(field: FormField) -> dict | None:
    """A2UI v0.8 dataModelUpdate entry for a field's starting value."""
    if field.type == "checkbox":
        return {"key": field.name, "valueBoolean": False}
    if field.type == "slider":
        return {"key": field.name, "valueNumber": field.min}
    if field.type in ("select", "multiselect"):
        return None  # renderer initialises selections to []
    return {"key": field.name, "valueString": ""}


def build_form_messages(spec: RenderForm, surface_id: str) -> list[dict]:
    """Return [surfaceUpdate, dataModelUpdate, beginRendering] for one form surface."""
    components: list[dict] = []

    def add(cid: str, ctype: str, props: dict) -> str:
        components.append({"id": cid, "component": {ctype: props}})
        return cid

    def add_field(f: FormField) -> str:
        label = _lit(f.label)
        input_id = f"input_{f.name}"

        if f.type in _TEXT_FIELD_TYPES:
            props: dict[str, Any] = {
                "label": label,
                "text": _path(f.name),
                "textFieldType": _TEXT_FIELD_TYPES[f.type],
            }
            if f.type in _REGEX:
                props["validationRegexp"] = _REGEX[f.type]
            if f.placeholder:
                props["placeholder"] = _lit(f.placeholder)  # extension: ignored by renderers that don't support it
            return add(input_id, "TextField", props)

        if f.type == "checkbox":
            return add(input_id, "CheckBox", {"label": label, "value": _path(f.name)})

        # Components without a built-in label -> wrap in Column(label, input)
        if f.type in _DATE_FLAGS:
            enable_date, enable_time = _DATE_FLAGS[f.type]
            add(input_id, "DateTimeInput", {"value": _path(f.name), "enableDate": enable_date, "enableTime": enable_time})
        elif f.type in ("select", "multiselect"):
            add(
                input_id,
                "MultipleChoice",
                {
                    "selections": _path(f.name),
                    "options": [{"label": _lit(o.label), "value": o.value} for o in f.options or []],
                    "maxAllowedSelections": 1 if f.type == "select" else len(f.options or []),
                },
            )
        elif f.type == "slider":
            add(input_id, "Slider", {"value": _path(f.name), "minValue": f.min, "maxValue": f.max})

        label_id = add(f"label_{f.name}", "Text", {"text": label, "usageHint": "caption"})
        return add(f"group_{f.name}", "Column", {"children": {"explicitList": [label_id, input_id]}})

    wizard_steps = []
    for i, step in enumerate(spec.steps):
        field_ids = [add_field(f) for f in step.fields]
        grid_id = add(f"step_{i}_grid", "Row", {"children": {"explicitList": field_ids}})

        body_ids = []
        if step.heading or len(spec.steps) > 1:
            body_ids.append(add(f"step_{i}_heading", "Text", {"text": _lit(step.heading or step.title), "usageHint": "h4"}))
        if step.description:
            body_ids.append(add(f"step_{i}_desc", "Text", {"text": _lit(step.description), "usageHint": "body"}))
        body_ids.append(grid_id)
        step_id = add(f"step_{i}", "Column", {"children": {"explicitList": body_ids}})

        wizard_steps.append(
            {
                "title": _lit(step.title),
                "child": step_id,
                # Metadata used for client-side per-step validation and the review step
                "fields": [
                    {
                        "path": f"/{DATA_ROOT}/{f.name}",
                        "label": f.label,
                        "type": f.type,
                        "required": f.required,
                        **({"pattern": _REGEX[f.type]} if f.type in _REGEX else {}),
                        **({"options": {o.value: o.label for o in f.options}} if f.options else {}),
                    }
                    for f in step.fields
                ],
            }
        )

    add(
        "root",
        "FormWizard",
        {
            "title": _lit(spec.title),
            **({"description": _lit(spec.description)} if spec.description else {}),
            "icon": spec.icon,
            "steps": wizard_steps,
            "review": len(spec.steps) > 1 or len(spec.fields) > 4,
            "submitLabel": _lit(spec.submit_label),
            "action": {
                "name": SUBMIT_ACTION,
                "context": [{"key": f.name, "value": _path(f.name)} for f in spec.fields],
            },
        },
    )

    initial = [v for f in spec.fields if (v := _initial_value(f)) is not None]

    return [
        {"surfaceUpdate": {"surfaceId": surface_id, "components": components}},
        {
            "dataModelUpdate": {
                "surfaceId": surface_id,
                "path": "/",
                "contents": [{"key": DATA_ROOT, "valueMap": initial}],
            }
        },
        {"beginRendering": {"surfaceId": surface_id, "root": "root", "styles": {"primaryColor": "#5B4CF5"}}},
    ]


def _is_empty(value: Any) -> bool:
    return value is None or value is False or (isinstance(value, (str, list)) and len(value) == 0)


def validate_submission(spec: RenderForm, context: dict) -> tuple[dict, list[dict]]:
    """Return (cleaned values keyed by field name, [{name, label, reason}] of invalid fields)."""
    values: dict[str, Any] = {}
    errors: list[dict] = []
    for f in spec.fields:
        value = context.get(f.name)
        if isinstance(value, str):
            value = value.strip()
        if f.type in _REGEX and value and not re.match(_REGEX[f.type], str(value)):
            errors.append({"name": f.name, "label": f.label, "reason": f"invalid {f.type}"})
            continue
        if f.required and _is_empty(value):
            errors.append({"name": f.name, "label": f.label, "reason": "required"})
            continue
        values[f.name] = value
    return values, errors


def format_submission(spec: RenderForm, values: dict) -> str:
    """Human-readable text of a submission, fed back to the LLM as the user's turn."""
    option_labels = {f.name: {o.value: o.label for o in f.options or []} for f in spec.fields}
    lines = [f"[Form submitted: {spec.title}]"]
    for f in spec.fields:
        value = values.get(f.name)
        if f.type == "checkbox":
            value = "Yes" if value else "No"
        elif _is_empty(value):
            value = "(not provided)"
        elif isinstance(value, list):
            value = ", ".join(option_labels[f.name].get(v, str(v)) for v in value)
        lines.append(f"- {f.label}: {value}")
    return "\n".join(lines)
