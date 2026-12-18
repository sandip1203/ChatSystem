import json
import logging
import re
import uuid
from collections import OrderedDict
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Any

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from langchain_core.messages import (
    AIMessage,
    AIMessageChunk,
    BaseMessage,
    HumanMessage,
    SystemMessage,
    ToolMessage,
)
from langchain_openai import ChatOpenAI
from pydantic import BaseModel, Field, ValidationError

from src.a2ui import (
    RenderForm,
    build_form_messages,
    format_submission,
    normalize_form,
    validate_submission,
)
from src.a2ui.builder import SUBMIT_ACTION
from src.core.config import settings

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/chat", tags=["chat"])

SYSTEM_PROMPT = """You are Medix AI, a friendly and professional healthcare assistant.

Guidelines:
- Give clear, accurate, general health information in Markdown. You are not a substitute
  for a doctor: for emergencies tell the user to contact local emergency services, and
  recommend seeing a professional when appropriate.
- When you need 3 or more structured details from the user (patient registration,
  appointment booking, symptom intake, feedback, etc.), call the `RenderForm` tool instead
  of asking in plain text. Choose fitting field types (date, phone, email, select with
  options, checkbox...), add helpful placeholders, mark essential fields as required, and
  split long forms into 2-4 logical steps. Write one or two short sentences introducing the
  form alongside the tool call.
- When you receive a message starting with "[Form submitted", treat it as the user's
  answers to that form: confirm what was received and continue helpfully."""

MAX_HISTORY_MESSAGES = 20  # keep the context window bounded
MAX_CONVERSATIONS = 500  # in-memory store cap

AVAILABLE_MODELS: dict[str, str] = {
    "openai/gpt-4.1-mini": "GPT-4.1 Mini",
    "openai/gpt-4.1": "GPT-4.1",
    "openai/gpt-4o-mini": "GPT-4o Mini",
}
DEFAULT_MODEL = "openai/gpt-4.1-mini"
_CONVERSATION_ID_RE = re.compile(r"^[A-Za-z0-9_-]{6,64}$")


# ---------- Schemas ----------
class ChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=4000)
    model: str | None = None


class ChatResponse(BaseModel):
    response: str


class UserAction(BaseModel):
    """A2UI v0.8 client-to-server event (sent when the user clicks a Button)."""

    name: str
    surfaceId: str
    sourceComponentId: str | None = None
    timestamp: str | None = None
    context: dict[str, Any] = Field(default_factory=dict)


# ---------- LLM ----------
@lru_cache
def get_llm(model: str = DEFAULT_MODEL) -> ChatOpenAI:
    """Create one LLM client per model and reuse it across requests."""
    return ChatOpenAI(
        api_key=settings.OPENROUTER_API_KEY.get_secret_value(),
        base_url=settings.OPENROUTER_BASE_URL,
        model=model,
        max_tokens=1500,
        streaming=True,
    )


@lru_cache
def get_llm_with_tools(model: str = DEFAULT_MODEL):
    return get_llm(model).bind_tools([RenderForm])


# ---------- Conversation store (in-memory; swap for the DB later) ----------
@dataclass
class Conversation:
    history: list[BaseMessage] = field(default_factory=list)
    open_forms: dict[str, RenderForm] = field(default_factory=dict)  # surfaceId -> spec


_conversations: "OrderedDict[str, Conversation]" = OrderedDict()


def get_conversation(conversation_id: str) -> Conversation:
    conv = _conversations.pop(conversation_id, None) or Conversation()
    _conversations[conversation_id] = conv  # move to end (most recently used)
    while len(_conversations) > MAX_CONVERSATIONS:
        _conversations.popitem(last=False)
    return conv


# ---------- REST ----------
@router.get("/models")
async def list_models() -> dict:
    return {
        "default": DEFAULT_MODEL,
        "models": [{"id": k, "name": v} for k, v in AVAILABLE_MODELS.items()],
    }


@router.post("/", response_model=ChatResponse)
async def chat(request: ChatRequest) -> ChatResponse:
    model = request.model if request.model in AVAILABLE_MODELS else DEFAULT_MODEL
    result = await get_llm(model).ainvoke(
        [SystemMessage(content=SYSTEM_PROMPT), HumanMessage(content=request.message)]
    )
    return ChatResponse(response=result.content)


@router.delete("/conversations/{conversation_id}", status_code=204)
async def delete_conversation(conversation_id: str) -> None:
    _conversations.pop(conversation_id, None)


# ---------- WebSocket session ----------
class ChatSession:
    """Handles one WebSocket connection bound to one conversation."""

    def __init__(self, websocket: WebSocket, conversation: Conversation):
        self.ws = websocket
        self.conv = conversation
        self.model = DEFAULT_MODEL

    async def send(self, payload: dict) -> None:
        await self.ws.send_json(payload)

    def _context(self) -> list[BaseMessage]:
        recent = self.conv.history[-MAX_HISTORY_MESSAGES:]
        # Never start the window with an orphan ToolMessage (the API rejects that)
        while recent and isinstance(recent[0], ToolMessage):
            recent = recent[1:]
        return [SystemMessage(content=SYSTEM_PROMPT), *recent]

    def _set_model(self, model: str | None) -> None:
        if model in AVAILABLE_MODELS:
            self.model = model

    # ----- incoming -----
    async def handle(self, raw: str) -> None:
        try:
            data = json.loads(raw)
            if not isinstance(data, dict):
                raise ValueError
        except ValueError:
            await self.send({"type": "error", "content": "Invalid JSON"})
            return

        self._set_model(data.get("model"))
        try:
            if "userAction" in data:
                await self.handle_user_action(UserAction.model_validate(data["userAction"]))
            else:
                request = ChatRequest.model_validate(data)
                await self.run_turn(HumanMessage(content=request.message))
        except ValidationError as e:
            await self.send({"type": "error", "content": f"Invalid request: {e.errors()[0]['msg']}"})

    async def handle_user_action(self, action: UserAction) -> None:
        if action.name != SUBMIT_ACTION:
            await self.send({"type": "error", "content": f"Unknown action '{action.name}'"})
            return

        spec = self.conv.open_forms.get(action.surfaceId)
        if spec is None:
            await self.send({"type": "form_error", "surfaceId": action.surfaceId,
                             "content": "This form is no longer active. Please ask again to get a new form."})
            return

        values, errors = validate_submission(spec, action.context)
        if errors:
            await self.send({
                "type": "form_error",
                "surfaceId": action.surfaceId,
                "content": "Please check: " + ", ".join(
                    e["label"] if e["reason"] == "required" else f"{e['label']} ({e['reason']})" for e in errors
                ),
                "fields": [e["name"] for e in errors],
            })
            return

        del self.conv.open_forms[action.surfaceId]  # prevent double submission
        await self.send({"type": "form_submitted", "surfaceId": action.surfaceId, "title": spec.title,
                         "values": values})
        await self.run_turn(HumanMessage(content=format_submission(spec, values)))

    # ----- LLM turn -----
    async def run_turn(self, user_message: HumanMessage) -> None:
        self.conv.history.append(user_message)
        await self.send({"type": "start", "model": self.model})

        gathered: AIMessageChunk | None = None
        try:
            async for chunk in get_llm_with_tools(self.model).astream(self._context()):
                gathered = chunk if gathered is None else gathered + chunk
                if chunk.content:
                    await self.send({"type": "token", "content": chunk.content})
        except WebSocketDisconnect:
            raise
        except Exception:
            logger.exception("LLM streaming failed")
            self.conv.history.pop()  # drop the unanswered user message
            await self.send({"type": "error", "content": "Failed to generate a response. Please try again."})
            return

        text = (gathered.content if gathered else "") or ""
        tool_calls = gathered.tool_calls if gathered else []
        self.conv.history.append(AIMessage(content=text, tool_calls=tool_calls))

        for call in tool_calls:
            await self._render_tool_call(call)

        await self.send({"type": "end", "content": text})

    async def _render_tool_call(self, call: dict) -> None:
        if call["name"] != RenderForm.__name__:
            self.conv.history.append(ToolMessage(content="Unknown tool", tool_call_id=call["id"]))
            return
        try:
            spec = normalize_form(RenderForm.model_validate(call["args"]))
        except ValidationError:
            logger.exception("Invalid RenderForm arguments: %s", call["args"])
            self.conv.history.append(ToolMessage(content="Error: invalid form definition.", tool_call_id=call["id"]))
            await self.send({"type": "error", "content": "The assistant produced an invalid form."})
            return

        surface_id = f"form-{uuid.uuid4().hex[:8]}"
        self.conv.open_forms[surface_id] = spec
        for message in build_form_messages(spec, surface_id):
            await self.send({"type": "a2ui", "message": message})

        self.conv.history.append(
            ToolMessage(content="Form is displayed to the user. Wait for their submission.",
                        tool_call_id=call["id"])
        )


# ---------- WebSocket (streaming + A2UI) ----------
@router.websocket("/ws")
async def chat_websocket(websocket: WebSocket, conversation_id: str | None = None):
    """
    Connect: /ws?conversation_id=<id>   (reconnecting with the same id resumes the conversation)

    Client -> server:
        {"message": "Hello", "model": "openai/gpt-4.1-mini"}
        {"userAction": {"name": "submit_form", "surfaceId": "...", "context": {...}}}   (A2UI)
    Server -> client:
        {"type": "start", "model": "..."}
        {"type": "token", "content": "..."}                 (many)
        {"type": "a2ui", "message": {<A2UI v0.8 message>}}   (when the AI shows a form)
        {"type": "end", "content": "<full text>"}
        {"type": "form_submitted", "surfaceId": "...", "title": "...", "values": {...}}
        {"type": "form_error", "surfaceId": "...", "content": "...", "fields": [...]}
        {"type": "error", "content": "..."}
    """
    if not conversation_id or not _CONVERSATION_ID_RE.match(conversation_id):
        conversation_id = uuid.uuid4().hex

    await websocket.accept()
    await websocket.send_json({"type": "ready", "conversationId": conversation_id})
    session = ChatSession(websocket, get_conversation(conversation_id))
    try:
        while True:
            await session.handle(await websocket.receive_text())
    except WebSocketDisconnect:
        logger.info("WebSocket client disconnected (%s)", conversation_id)
