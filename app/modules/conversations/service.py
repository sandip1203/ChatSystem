from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from .repository import ConversationRepository
from .schemas import ConversationCreate, ConversationUpdate


class ConversationService:
    def __init__(self, db: AsyncSession):
        self.repository = ConversationRepository(db)

    async def create_conversation(self, user_id: UUID, data: ConversationCreate):
        try:
            return await self.repository.create(user_id=user_id, title=data.title)
        except Exception as e:
            raise ValueError(f"Error creating conversation: {e}")

    async def get_conversation_by_id(self, conversation_id: UUID, user_id: UUID):
        try:
            conversation = await self.repository.get_by_id(conversation_id, user_id)
            if not conversation:
                raise ValueError("Conversation not found ")

            return conversation
        except Exception as e:
            raise ValueError(f"Error getting conversation: {e}")

    async def list_conversations(self, user_id: UUID):
        try:
            return await self.repository.list_by_user(user_id)
        except Exception as e:
            raise ValueError(f"Error listing conversations: {e}")

    async def update_conversation(
        self, conversation_id: UUID, user_id: UUID, data: ConversationUpdate
    ):
        try:
            conversation = await self.get_conversation(conversation_id, user_id)
            if data.title is not None:
                conversation.title = data.title
            return conversation
        except Exception as e:
            raise ValueError(f"Error updating conversation: {e}")

    async def delete_conversation(self, conversation_id: UUID, user_id: UUID):
        try:
            conversation = await self.get_conversation(conversation_id, user_id)
            await self.repository.delete(conversation)
        except Exception as e:
            raise ValueError(f"Error deleting conversation: {e}")
