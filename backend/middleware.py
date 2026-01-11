"""
Request middleware for logging, metrics, and rate limiting.
"""
import time
import logging
from typing import Callable, Optional
from fastapi import Request, Response
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from rate_limit_utils import (
    check_auth_rate_limit,
    check_write_rate_limit,
    check_export_rate_limit
)

logger = logging.getLogger(__name__)

# Route patterns for rate limiting
AUTH_ROUTES = [
    "/api/auth/login",
    "/api/auth/register",
    "/api/auth/forgot-password",
    "/api/auth/reset-password",
    "/api/auth/verify-email",
]

WRITE_ROUTES = [
    "/api/diary/entry",
    "/api/water",
    "/api/favorites",
    "/api/weights",
    "/api/body-fat",
]

EXPORT_ROUTES = [
    "/api/export/",
    "/api/professional/clients/",  # Client exports
]


def get_client_ip(request: Request) -> str:
    """Extract client IP from request."""
    # Check X-Forwarded-For header (common in proxied setups)
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    
    # Check X-Real-IP header
    real_ip = request.headers.get("x-real-ip")
    if real_ip:
        return real_ip
    
    # Fall back to direct client
    if request.client:
        return request.client.host
    
    return "unknown"


def is_auth_route(path: str) -> bool:
    """Check if path is an auth route."""
    return any(path.startswith(route) for route in AUTH_ROUTES)


def is_write_route(path: str, method: str) -> bool:
    """Check if path is a write route."""
    if method not in ("POST", "PUT", "PATCH", "DELETE"):
        return False
    return any(path.startswith(route) for route in WRITE_ROUTES)


def is_export_route(path: str) -> bool:
    """Check if path is an export route."""
    return any(route in path for route in EXPORT_ROUTES) and "export" in path.lower()


class RequestLoggingMiddleware(BaseHTTPMiddleware):
    """
    Middleware for request logging and metrics.
    Logs: route, method, status, duration_ms, userId (if available), response size for exports.
    """
    
    async def dispatch(self, request: Request, call_next: Callable) -> Response:
        start_time = time.time()
        
        # Extract basic info
        path = request.url.path
        method = request.method
        client_ip = get_client_ip(request)
        
        # Try to get user_id from request state (set by auth middleware)
        user_id = "anon"
        role = "unknown"
        
        try:
            response = await call_next(request)
            
            # Calculate duration
            duration_ms = (time.time() - start_time) * 1000
            
            # Get response size for exports
            response_size = None
            if is_export_route(path):
                content_length = response.headers.get("content-length")
                if content_length:
                    response_size = int(content_length)
            
            # Try to extract user info from response headers or state
            if hasattr(request.state, "user_id"):
                user_id = request.state.user_id
            if hasattr(request.state, "role"):
                role = request.state.role
            
            # Log request (minimal, no PII)
            user_display = "anon"
            if user_id and user_id != "anon":
                user_display = user_id[:8] + "..." if len(user_id) > 8 else user_id
            
            log_data = {
                "route": path,
                "method": method,
                "status": response.status_code,
                "duration_ms": round(duration_ms, 1),
                "user": user_display,
            }
            
            if response_size is not None:
                log_data["size_bytes"] = response_size
            
            # Log level based on status
            if response.status_code >= 500:
                logger.error(f"[REQUEST] {log_data}")
            elif response.status_code >= 400:
                logger.warning(f"[REQUEST] {log_data}")
            elif duration_ms > 1000:  # Slow request warning
                logger.warning(f"[SLOW_REQUEST] {log_data}")
            else:
                logger.info(f"[REQUEST] {log_data}")
            
            return response
            
        except Exception as e:
            duration_ms = (time.time() - start_time) * 1000
            logger.error(f"[REQUEST_ERROR] route={path} method={method} duration_ms={round(duration_ms, 1)} error={str(e)}")
            raise


class RateLimitMiddleware(BaseHTTPMiddleware):
    """
    Middleware for global rate limiting based on route type.
    """
    
    async def dispatch(self, request: Request, call_next: Callable) -> Response:
        path = request.url.path
        method = request.method
        client_ip = get_client_ip(request)
        
        # Skip rate limiting for health checks and static files
        if path in ("/api/health", "/health", "/") or path.startswith("/static"):
            return await call_next(request)
        
        # Auth route rate limiting (by IP, optionally by email)
        if is_auth_route(path) and method == "POST":
            # Try to extract email from request body for more specific limiting
            email = None
            try:
                body = await request.body()
                if body:
                    import json
                    data = json.loads(body)
                    email = data.get("email")
                # Re-create body for downstream handlers
                async def receive():
                    return {"type": "http.request", "body": body}
                request._receive = receive
            except:
                pass
            
            allowed, error_msg = check_auth_rate_limit(client_ip, email)
            if not allowed:
                logger.warning(f"[RATE_LIMIT_AUTH] ip={client_ip} path={path}")
                return JSONResponse(
                    status_code=429,
                    content={
                        "detail": {
                            "code": "RATE_LIMIT_AUTH",
                            "message": error_msg or "Too many attempts. Try later."
                        }
                    }
                )
        
        # Write route rate limiting (by user_id)
        if is_write_route(path, method):
            # Get user_id from auth header
            user_id = await self._extract_user_id(request)
            if user_id:
                allowed, remaining = check_write_rate_limit(user_id)
                if not allowed:
                    logger.warning(f"[RATE_LIMIT_WRITE] user={user_id[:8]}... path={path}")
                    return JSONResponse(
                        status_code=429,
                        content={
                            "detail": {
                                "code": "RATE_LIMIT_WRITE",
                                "message": "Too many requests. Wait 2 seconds."
                            }
                        }
                    )
        
        # Export route rate limiting (by user_id) - handled in endpoint for PDF-specific limits
        if is_export_route(path) and "pdf" not in path.lower():
            user_id = await self._extract_user_id(request)
            if user_id:
                allowed, remaining = check_export_rate_limit(user_id)
                if not allowed:
                    logger.warning(f"[RATE_LIMIT_EXPORT] user={user_id[:8]}... path={path}")
                    return JSONResponse(
                        status_code=429,
                        content={
                            "detail": {
                                "code": "RATE_LIMIT_EXPORT",
                                "message": "Too many exports. Try again shortly."
                            }
                        }
                    )
        
        return await call_next(request)
    
    async def _extract_user_id(self, request: Request) -> Optional[str]:
        """Try to extract user_id from JWT token in Authorization header."""
        auth_header = request.headers.get("authorization", "")
        if not auth_header.startswith("Bearer "):
            return None
        
        token = auth_header[7:]  # Remove "Bearer "
        
        try:
            import jwt
            import os
            secret = os.environ.get("JWT_SECRET", "")
            if not secret:
                return None
            
            payload = jwt.decode(token, secret, algorithms=["HS256"])
            user_id = payload.get("user_id")
            
            # Store in request state for logging middleware
            request.state.user_id = user_id
            request.state.role = payload.get("role", "unknown")
            
            return user_id
        except:
            return None
