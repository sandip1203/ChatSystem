from pathlib import Path

from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


BASE_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):

    #  APPLICATION CONFIG
    APP_NAME: str = "Agentic Rag System"
    APP_ENV: str = "development"
    DEBUG: bool = True
    API_V1_PREFIX: str = "/api/v1"

    # OPENROUTER CONFIG
    OPENROUTER_API_KEY: SecretStr
    OPENROUTER_BASE_URL: str 
    OPENROUTER_MODEL_NAME: str
    OPENROUTER_EMBEDDING_MODEL_NAME: str
    MAX_TOKENS:int
    
    

    # CORS CONFIG
    CORS_ORIGINS: list[str] = [
        "http://localhost:3000",
        "http://localhost:5173",
    ]

    #POSTGRES CONFIG
    DB_HOST:str
    DB_PORT:int = 5432
    DB_NAME:str
    DB_USER:str
    DB_PASSWORD:str
    

    model_config = SettingsConfigDict(
        env_file=BASE_DIR / ".env",
        extra="ignore",
        env_file_encoding="utf-8",
        case_sensitive=True,
    )


def get_settings() -> Settings:
    return Settings()


settings = get_settings()