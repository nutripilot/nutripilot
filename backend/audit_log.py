"""
Structured audit logging for NutriPilot.
Logs critical events in JSON format for observability.
"""
import json
import time
import logging
from datetime import datetime, timezone
from typing import Optional, Dict, Any
from enum import Enum

logger = logging.getLogger("audit")

# Configure audit logger to output JSON
audit_handler = logging.StreamHandler()
audit_handler.setFormatter(logging.Formatter('%(message)s'))
logger.addHandler(audit_handler)
logger.setLevel(logging.INFO)


class AuditEvent(str, Enum):
    """Audit event types."""
    # Auth
    AUTH_SIGNUP = "auth.signup"
    AUTH_LOGIN = "auth.login"
    AUTH_LOGOUT = "auth.logout"
    AUTH_PASSWORD_RESET = "auth.password_reset"
    
    # Diary
    DIARY_CREATE = "diary.create"
    DIARY_UPDATE = "diary.update"
    DIARY_DELETE = "diary.delete"
    
    # Quick Lookup
    QUICK_LOOKUP = "quick_lookup.query"
    
    # Limits
    LIMIT_BLOCKED = "limit.blocked"
    
    # Export
    EXPORT_PDF = "export.pdf"
    EXPORT_CSV = "export.csv"
    
    # Professional
    PROFESSIONAL_INVITE_CREATE = "professional.invite_create"
    PROFESSIONAL_INVITE_USE = "professional.invite_use"
    PROFESSIONAL_INVITE_EXPIRE = "professional.invite_expire"
    PROFESSIONAL_CLIENT_LINK = "professional.client_link"


def audit_log(
    event: AuditEvent,
    user_id: Optional[str] = None,
    role: Optional[str] = None,
    plan: Optional[str] = None,
    route: Optional[str] = None,
    method: Optional[str] = None,
    status_code: Optional[int] = None,
    reason_code: Optional[str] = None,
    duration_ms: Optional[float] = None,
    extra: Optional[Dict[str, Any]] = None
):
    """
    Log a structured audit event.
    
    Args:
        event: The audit event type
        user_id: User ID (or "anonymous")
        role: User role (user/professional)
        plan: User plan (free/pro/advanced)
        route: API route
        method: HTTP method
        status_code: Response status code
        reason_code: Error reason code if any
        duration_ms: Request duration in milliseconds
        extra: Additional context (must not contain PII)
    """
    log_entry = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "event": event.value if isinstance(event, AuditEvent) else event,
        "user_id": _truncate_id(user_id) if user_id else "anonymous",
    }
    
    # Add optional fields if present
    if role:
        log_entry["role"] = role
    if plan:
        log_entry["plan"] = plan
    if route:
        log_entry["route"] = route
    if method:
        log_entry["method"] = method
    if status_code is not None:
        log_entry["status_code"] = status_code
    if reason_code:
        log_entry["reason_code"] = reason_code
    if duration_ms is not None:
        log_entry["duration_ms"] = round(duration_ms, 1)
    
    # Add extra context (scrubbed)
    if extra:
        log_entry["extra"] = _scrub_extra(extra)
    
    # Output as JSON
    logger.info(json.dumps(log_entry))


def _truncate_id(user_id: str) -> str:
    """Truncate user ID for privacy (first 8 chars + ...)."""
    if not user_id:
        return "anonymous"
    if len(user_id) <= 8:
        return user_id
    return user_id[:8] + "..."


def _scrub_extra(extra: Dict[str, Any]) -> Dict[str, Any]:
    """Scrub sensitive data from extra context."""
    scrubbed = {}
    sensitive_keys = {"password", "token", "secret", "api_key", "authorization"}
    
    for key, value in extra.items():
        if key.lower() in sensitive_keys:
            scrubbed[key] = "[SCRUBBED]"
        elif key == "query" and isinstance(value, str):
            # For food queries, only log length
            scrubbed[key] = f"[{len(value)} chars]"
        elif key == "food_name" and isinstance(value, str):
            # Truncate food names
            scrubbed[key] = value[:50] + "..." if len(value) > 50 else value
        else:
            scrubbed[key] = value
    
    return scrubbed


# ============================================================================
# CONVENIENCE FUNCTIONS FOR COMMON EVENTS
# ============================================================================

def log_auth_signup(user_id: str, role: str = "user", plan: str = "free"):
    """Log user signup."""
    audit_log(
        event=AuditEvent.AUTH_SIGNUP,
        user_id=user_id,
        role=role,
        plan=plan,
        status_code=201
    )


def log_auth_login(user_id: str, role: str = None, plan: str = None, success: bool = True):
    """Log login attempt."""
    audit_log(
        event=AuditEvent.AUTH_LOGIN,
        user_id=user_id,
        role=role,
        plan=plan,
        status_code=200 if success else 401
    )


def log_diary_entry(
    event_type: str,  # "create", "update", "delete"
    user_id: str,
    entry_id: str = None,
    food_name: str = None,
    duration_ms: float = None
):
    """Log diary entry operations."""
    event_map = {
        "create": AuditEvent.DIARY_CREATE,
        "update": AuditEvent.DIARY_UPDATE,
        "delete": AuditEvent.DIARY_DELETE,
    }
    
    extra = {}
    if entry_id:
        extra["entry_id"] = _truncate_id(entry_id)
    if food_name:
        extra["food_name"] = food_name
    
    audit_log(
        event=event_map.get(event_type, AuditEvent.DIARY_CREATE),
        user_id=user_id,
        route="/api/diary/entry",
        method="POST" if event_type == "create" else ("PUT" if event_type == "update" else "DELETE"),
        status_code=200,
        duration_ms=duration_ms,
        extra=extra if extra else None
    )


def log_quick_lookup(
    user_id: str,
    query_length: int,
    duration_ms: float = None,
    cache_hit: bool = False
):
    """Log quick food lookup."""
    audit_log(
        event=AuditEvent.QUICK_LOOKUP,
        user_id=user_id,
        route="/api/foods/query",
        method="POST",
        status_code=200,
        duration_ms=duration_ms,
        extra={"query_length": query_length, "cache_hit": cache_hit}
    )


def log_limit_blocked(
    user_id: str,
    reason_code: str,
    route: str = None,
    plan: str = None
):
    """Log when a user is blocked by a limit."""
    status_map = {
        "FREE_LOOKUP_LIMIT": 403,
        "FREE_QUICKADD_LIMIT": 403,
        "RATE_LIMIT": 429,
        "RATE_LIMIT_WRITE": 429,
        "RATE_LIMIT_AUTH": 429,
        "RATE_LIMIT_EXPORT": 429,
        "DUPLICATE_ENTRY": 409,
    }
    
    audit_log(
        event=AuditEvent.LIMIT_BLOCKED,
        user_id=user_id,
        plan=plan,
        route=route,
        reason_code=reason_code,
        status_code=status_map.get(reason_code, 429)
    )


def log_export(
    export_type: str,  # "pdf" or "csv"
    user_id: str,
    role: str = None,
    report_type: str = None,
    duration_ms: float = None,
    status_code: int = 200,
    cache_hit: bool = False,
    client_id: str = None
):
    """Log export operations."""
    event = AuditEvent.EXPORT_PDF if export_type == "pdf" else AuditEvent.EXPORT_CSV
    
    extra = {"report_type": report_type}
    if cache_hit:
        extra["cache_hit"] = True
    if client_id:
        extra["client_id"] = _truncate_id(client_id)
    
    audit_log(
        event=event,
        user_id=user_id,
        role=role,
        route=f"/api/export/{export_type}",
        method="GET",
        status_code=status_code,
        duration_ms=duration_ms,
        extra=extra
    )


def log_professional_invite(
    action: str,  # "create", "use", "expire"
    professional_id: str = None,
    client_id: str = None,
    code: str = None
):
    """Log professional invite code operations."""
    event_map = {
        "create": AuditEvent.PROFESSIONAL_INVITE_CREATE,
        "use": AuditEvent.PROFESSIONAL_INVITE_USE,
        "expire": AuditEvent.PROFESSIONAL_INVITE_EXPIRE,
    }
    
    extra = {}
    if code:
        extra["code"] = code[:4] + "..." if len(code) > 4 else code
    if client_id:
        extra["client_id"] = _truncate_id(client_id)
    
    audit_log(
        event=event_map.get(action, AuditEvent.PROFESSIONAL_INVITE_CREATE),
        user_id=professional_id,
        role="professional",
        extra=extra if extra else None
    )


def log_client_link(professional_id: str, client_id: str):
    """Log when a client is linked to a professional."""
    audit_log(
        event=AuditEvent.PROFESSIONAL_CLIENT_LINK,
        user_id=professional_id,
        role="professional",
        extra={
            "client_id": _truncate_id(client_id),
            "action": "link"
        }
    )
