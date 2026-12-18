from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


## Request Schema
class ConversationCreate(BaseModel):
    title: str = Field(default=" New Conversation", max_length=255)


## Update Schema
class ConversationUpdate(BaseModel):
    title: str | None = Field(default=None, max_length=255)


## Response Schema
class ConversationResponse(BaseModel):
    id: UUID
    user_id: UUID
    title: str
    description: str | None
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)
