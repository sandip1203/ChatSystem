from fastapi import APIRouter
from app.api.routes.chat import  conversation_router
from app.api.routes.user import user_router

api_router = APIRouter()

api_router.include_router(conversation_router)
api_router.include_router(user_router)
