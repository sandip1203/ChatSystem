from typing import Any, Generic, TypeVar

from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy.exc import IntegrityError
from starlette.exceptions import HTTPException as StarletteHTTPException

T = TypeVar("T")


class APIResponse(BaseModel, Generic[T]):
    success: bool
    message: str
    data: T | None = None
    error: dict[str, Any] | None = None


def success_response(
    data: Any = None, message: str = "Request successful"
) -> dict[str, Any]:
    return {
        "success": True,
        "message": message,
        "data": data,
        "error": None,
    }


def error_response(
    message: str,
    status_code: int = 400,
    error_type: str = "HTTP_ERROR",
    details: Any = None,
    headers: dict[str, str] | None = None,
) -> JSONResponse:
    error_payload: dict[str, Any] = {"type": error_type, "status_code": status_code}
    if details is not None:
        error_payload["details"] = jsonable_encoder(details)

    return JSONResponse(
        status_code=status_code,
        headers=headers,
        content={
            "success": False,
            "message": message,
            "data": None,
            "error": error_payload,
        },
    )


async def http_exception_handler(request: Request, exc: StarletteHTTPException):
    return error_response(
        message=str(exc.detail),
        status_code=exc.status_code,
        error_type="HTTP_ERROR",
        headers=exc.headers,
    )


async def validation_exception_handler(request: Request, exc: RequestValidationError):
    return error_response(
        message="Validation failed",
        status_code=422,
        error_type="VALIDATION_ERROR",
        details=exc.errors(),
    )


async def integrity_exception_handler(request: Request, exc: IntegrityError):
    return error_response(
        message="Resource already exists or violates a database constraint",
        status_code=409,
        error_type="CONFLICT_ERROR",
    )


async def general_exception_handler(request: Request, exc: Exception):
    return error_response(
        message="Internal server error",
        status_code=500,
        error_type="INTERNAL_SERVER_ERROR",
    )


def register_response_handlers(app: FastAPI) -> None:
    app.add_exception_handler(StarletteHTTPException, http_exception_handler)
    app.add_exception_handler(RequestValidationError, validation_exception_handler)
    app.add_exception_handler(IntegrityError, integrity_exception_handler)
    app.add_exception_handler(Exception, general_exception_handler)
