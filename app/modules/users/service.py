from sqlalchemy.orm import Session

from app.core.security import hash_password
from app.modules.users.schemas import CreateUser, UserResponse, LoginUser

from .repository import UserRepository


class UserService:
    def __init__(self, db: Session):
        self.db = db
        self.user_repository = UserRepository(db)

    def signup(self, user_in: CreateUser) -> UserResponse:
        try:
            hashed_password = hash_password(user_in.password)
            user_data = user_in.model_copy(update={"password": hashed_password})
            user = self.user_repository.signup(user_data)
            return UserResponse.model_validate(user)
        except Exception:
            self.db.rollback()
            raise

    def login(self, data: LoginUser) -> UserResponse:
        try:
            user = self.user_repository.login(data)
            return UserResponse.model_validate(user)
        except Exception:
            self.db.rollback()
            raise
