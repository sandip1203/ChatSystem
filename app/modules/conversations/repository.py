from uuid import UUID 
from sqlalchemy import select 
from sqlalchemy.ext.asyncio import AsyncSession
from .models import Conversation 


class ConversationRepository:
    def __init__(self,db:AsyncSession):
        self.db = db

    async def create(self, user_id:UUID, title:str )-> Conversation:
        conversation = Conversation( user_id=user_id, title= title)
        self.db.add(conversation)
        await self.db.flush()
        return conversation
    
    async def get_by_id(self,conversation_id:UUID, user_id:UUID)-> Conversation | None:
        query = select(Conversation).where(
            Conversation.id == conversation_id, 
            Conversation.user_id == user_id
        )
        result = await self.db.execute(query)
        return result.scalar_one_or_none()

    async def get_user_conversations(self, user_id:UUID) -> list[Conversation]:
        query =(select(Conversation)
                .where(Conversation.user_id == user_id)
                .order_by(Conversation.updated_at.desc()))
        result  = await self.db.execute(query)
        return list (result.scalars().all())
    
    async def update(self, conversation:Conversation, title:str)-> Conversation:
        conversation.title = title
        await  self.db.flush()
        return conversation

    async def delete (self, conversation:Conversation)-> None:
        await self.db.delete(conversation)