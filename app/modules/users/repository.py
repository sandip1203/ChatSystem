from uuid import UUID

from sqlalchemy.orm import Session

from app.core.security import verify_password

from .models import User
from .schemas import CreateUser, LoginUser


class UserRepository:
    def __init__(self, db: Session):
        self.db = db

    def signup(self, data: CreateUser) -> User:
        user = User(name=data.name, email=data.email, password=data.password)
        self.db.add(user)
        self.db.commit()
        self.db.refresh(user)
        return user

    def login(self, data: LoginUser) -> User:
        user = self.db.query(User).filter(User.email == data.email).first()
        if not user:
            raise ValueError("User not found")
        if not verify_password(data.password, user.password):
            raise ValueError("Invalid password")
        return user
