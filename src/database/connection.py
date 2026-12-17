from sqlalchemy  import create_engine
from sqlalchemy.orm import sessionmaker, DeclarativeBase 

from app.core.config import settings


# Database connection string
DATABASE_URL = f"postgresql+psycopg2://{settings.DB_USER}:{settings.DB_PASSWORD}@{settings.DB_HOST}:{settings.DB_PORT}/{settings.DB_NAME}"


## create engine 
engine = create_engine(
    DATABASE_URL,
    echo=True,
    pool_size=True,
    max_overflow=20,
    pool_pre_ping=True
)


## create session factory 
SessionLocal = sessionmaker(
    bind = engine , 
    autoflush = False, 
    
)