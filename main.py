from fastapi import FastAPI
from langchain_openai import ChatOpenAI
from pydantic import BaseModel
from src.core.config import settings

app = FastAPI()


class ChatRequest(BaseModel):
    a: str


@app.post("/")
async def read_root(request: ChatRequest):
    llm = ChatOpenAI(
        openai_api_key=settings.OPENROUTER_API_KEY.get_secret_value(),
        base_url="https://openrouter.ai/api/v1",
        model="openai/gpt-4.1-mini",
        max_tokens=1000
    )
    ans = await llm.ainvoke(request.a)
    return ans.content