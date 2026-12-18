from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.router import api_router
from app.core.config import settings
from app.core.response_exception_handler import register_response_handlers
from app.database.connection import check_db_connection, create_tables


@asynccontextmanager
async def lifespan(app: FastAPI):
    print("Start Chatbot Api")
    check_db_connection()
    create_tables()
    yield
    print("Shuting down chatbot api")


# Leave debug=False so Starlette invokes our JSON general_exception_handler
app = FastAPI(title=settings.APP_NAME, lifespan=lifespan)

register_response_handlers(app)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(api_router, prefix=settings.API_V1_PREFIX)


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="127.0.0.1", port=8000, reload=True)
