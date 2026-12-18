from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.response_exception_handler import APIResponse, success_response
from app.database.connection import get_db
from app.modules.users.schemas import CreateUser, LoginUser, UserResponse
from app.modules.users.service import UserService

user_router = APIRouter(prefix="/users", tags=["users"])


def get_user_service(db: Session = Depends(get_db)):
    return UserService(db)


@user_router.post(
    "/signup",
    response_model=APIResponse[UserResponse],
    status_code=status.HTTP_201_CREATED,
)
def signup(user_in: CreateUser, user_service: UserService = Depends(get_user_service)):
    try:
        user = user_service.signup(user_in)
        return success_response(data=user, message="User registered successfully")
    except IntegrityError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A user with this email already exists",
        )
    except HTTPException:
        raise
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))


@user_router.post(
    "/login",
    response_model=APIResponse[UserResponse],
    status_code=status.HTTP_200_OK,
)
def login(user_in: LoginUser, user_service: UserService = Depends(get_user_service)):
    try:
        user = user_service.login(user_in)
        return success_response(data=user, message="Login successful")
    except HTTPException:
        raise
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(e))
