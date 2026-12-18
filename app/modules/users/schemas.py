from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class CreateUser(BaseModel):
    name: str = Field(min_length=2, max_length=50, description="Full name of the user")
    email: str = Field(min_length=3, max_length=50, description="Email of the user")
    password: str = Field(
        min_length=6, max_length=50, description="Password of the user"
    )


class LoginUser(BaseModel):
    email: str = Field(min_length=2, max_length=50, description="Email of the user")
    password: str = Field(
        min_length=6, max_length=50, description="Password of the user"
    )


class UserResponse(BaseModel):
    id: UUID
    name: str
    email: str
    model_config: ConfigDict = ConfigDict(from_attributes=True)
