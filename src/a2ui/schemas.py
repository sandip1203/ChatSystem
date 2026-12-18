from typing import Literal

from pydantic import BaseModel, Field

FieldType = Literal[
    "text",
    "long_text",
    "number",
    "email",
    "phone",
    "password",
    "date",
    "time",
    "datetime",
    "checkbox",
    "select",
    "multiselect",
    "slider",
]

FormIcon = Literal["clipboard", "calendar", "user", "heart", "pill", "file", "stethoscope", "message"]


class FormOption(BaseModel):
    label: str = Field(..., description="Text shown to the user")
    value: str = Field(..., description="Machine value sent back on submit")


class FormField(BaseModel):
    name: str = Field(..., description="Unique snake_case key, e.g. 'full_name'")
    label: str = Field(..., description="Human readable label shown above the input")
    type: FieldType = Field("text", description="Input widget type")
    required: bool = False
    placeholder: str | None = Field(None, description="Hint text inside the input, e.g. 'Enter your full name'")
    options: list[FormOption] | None = Field(
        None, description="Choices. Required when type is 'select' or 'multiselect'."
    )
    min: float | None = Field(None, description="Minimum value (slider only)")
    max: float | None = Field(None, description="Maximum value (slider only)")


class FormStep(BaseModel):
    title: str = Field(..., description="Short step name shown in the progress bar, e.g. 'Personal Info'")
    heading: str | None = Field(None, description="Section heading, e.g. 'Personal Information'")
    description: str | None = Field(None, description="One-line helper text, e.g. 'Please provide your basic details.'")
    fields: list[FormField] = Field(..., min_length=1, max_length=12)


class RenderForm(BaseModel):
    """Show the user an interactive (optionally multi-step) form to collect several
    structured details at once (e.g. appointment booking, patient registration, intake,
    feedback, preferences). Use this instead of asking for 3+ details in plain text.
    Use ONE step for up to ~5 fields; split longer forms into 2-4 logical steps
    (e.g. Personal Info, Contact Info, Emergency Contact). A 'Review & Submit' step is
    added automatically. The user's answers come back in a later message that starts
    with '[Form submitted'."""

    title: str = Field(..., description="Form title, e.g. 'New Patient Registration'")
    description: str | None = Field(None, description="One-line explanation shown under the title")
    icon: FormIcon = Field("clipboard", description="Icon shown in the form header")
    steps: list[FormStep] = Field(..., min_length=1, max_length=5)
    submit_label: str = Field("Submit", description="Text on the final submit button")

    @property
    def fields(self) -> list[FormField]:
        return [f for step in self.steps for f in step.fields]
