"""
Sentry integration for NutriPilot backend.
Captures errors, performance traces, and adds request context.
Gracefully disabled if SENTRY_DSN_BACKEND is not set.
"""
import os
import logging
from typing import Optional, Dict, Any

logger = logging.getLogger(__name__)

# Environment
SENTRY_DSN = os.environ.get("SENTRY_DSN_BACKEND", "")
SENTRY_ENVIRONMENT = os.environ.get("SENTRY_ENVIRONMENT", "development")
SENTRY_RELEASE = os.environ.get("SENTRY_RELEASE", "nutripilot@1.0.0")

_sentry_initialized = False


def init_sentry():
    """
    Initialize Sentry SDK for FastAPI.
    Safe to call even if DSN is not configured.
    """
    global _sentry_initialized
    
    if _sentry_initialized:
        return
    
    if not SENTRY_DSN:
        logger.info("SENTRY_DSN_BACKEND not set. Sentry disabled.")
        _sentry_initialized = True
        return
    
    try:
        import sentry_sdk
        from sentry_sdk.integrations.fastapi import FastApiIntegration
        from sentry_sdk.integrations.starlette import StarletteIntegration
        from sentry_sdk.integrations.logging import LoggingIntegration
        
        sentry_sdk.init(
            dsn=SENTRY_DSN,
            environment=SENTRY_ENVIRONMENT,
            release=SENTRY_RELEASE,
            
            # Performance tracing
            traces_sample_rate=0.1,  # 10% of requests
            profiles_sample_rate=0.1,
            
            # Integrations
            integrations=[
                FastApiIntegration(transaction_style="endpoint"),
                StarletteIntegration(transaction_style="endpoint"),
                LoggingIntegration(level=logging.ERROR, event_level=logging.ERROR),
            ],
            
            # Data scrubbing
            send_default_pii=False,
            before_send=_scrub_sensitive_data,
            before_send_transaction=_scrub_transaction_data,
        )
        
        logger.info(f"Sentry initialized (env={SENTRY_ENVIRONMENT})")
        _sentry_initialized = True
        
    except ImportError:
        logger.warning("sentry-sdk not installed. Sentry disabled.")
        _sentry_initialized = True
    except Exception as e:
        logger.error(f"Failed to initialize Sentry: {e}")
        _sentry_initialized = True


def _scrub_sensitive_data(event: Dict[str, Any], hint: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """
    Scrub sensitive data from Sentry events before sending.
    NEVER send: tokens, passwords, Authorization headers, full request bodies.
    """
    # Scrub request data
    if "request" in event:
        request = event["request"]
        
        # Remove Authorization header
        if "headers" in request:
            headers = request["headers"]
            if isinstance(headers, dict):
                headers.pop("authorization", None)
                headers.pop("Authorization", None)
                headers.pop("cookie", None)
                headers.pop("Cookie", None)
            elif isinstance(headers, list):
                request["headers"] = [
                    (k, v) for k, v in headers 
                    if k.lower() not in ("authorization", "cookie")
                ]
        
        # Scrub request body - only keep length info
        if "data" in request:
            data = request["data"]
            if isinstance(data, str) and len(data) > 100:
                request["data"] = f"[SCRUBBED - {len(data)} chars]"
            elif isinstance(data, dict):
                # Scrub sensitive fields
                for key in ["password", "token", "secret", "api_key", "query"]:
                    if key in data:
                        original = data[key]
                        if isinstance(original, str):
                            data[key] = f"[SCRUBBED - {len(original)} chars]"
                        else:
                            data[key] = "[SCRUBBED]"
    
    # Scrub exception values that might contain tokens
    if "exception" in event and "values" in event["exception"]:
        for exc in event["exception"]["values"]:
            if "value" in exc:
                value = exc["value"]
                if isinstance(value, str):
                    # Scrub JWT-like patterns
                    import re
                    exc["value"] = re.sub(
                        r'eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+',
                        '[JWT_SCRUBBED]',
                        value
                    )
    
    return event


def _scrub_transaction_data(event: Dict[str, Any], hint: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Scrub sensitive data from performance transactions."""
    # Same scrubbing for transactions
    return _scrub_sensitive_data(event, hint)


def set_user_context(user_id: str, role: str = None, plan: str = None):
    """
    Set Sentry user context for the current request.
    Call this after successful authentication.
    """
    if not SENTRY_DSN:
        return
    
    try:
        import sentry_sdk
        sentry_sdk.set_user({
            "id": user_id,
            "role": role,
            "plan": plan,
        })
    except:
        pass


def clear_user_context():
    """Clear Sentry user context."""
    if not SENTRY_DSN:
        return
    
    try:
        import sentry_sdk
        sentry_sdk.set_user(None)
    except:
        pass


def capture_error(
    error: Exception,
    context: Dict[str, Any] = None,
    level: str = "error"
):
    """
    Capture an error to Sentry with additional context.
    """
    if not SENTRY_DSN:
        return
    
    try:
        import sentry_sdk
        with sentry_sdk.push_scope() as scope:
            if context:
                for key, value in context.items():
                    scope.set_extra(key, value)
            scope.level = level
            sentry_sdk.capture_exception(error)
    except:
        pass


def capture_message(
    message: str,
    level: str = "info",
    context: Dict[str, Any] = None
):
    """
    Capture a message to Sentry.
    """
    if not SENTRY_DSN:
        return
    
    try:
        import sentry_sdk
        with sentry_sdk.push_scope() as scope:
            if context:
                for key, value in context.items():
                    scope.set_extra(key, value)
            scope.level = level
            sentry_sdk.capture_message(message)
    except:
        pass


def add_breadcrumb(
    message: str,
    category: str = "custom",
    level: str = "info",
    data: Dict[str, Any] = None
):
    """
    Add a breadcrumb for debugging context.
    """
    if not SENTRY_DSN:
        return
    
    try:
        import sentry_sdk
        sentry_sdk.add_breadcrumb(
            message=message,
            category=category,
            level=level,
            data=data or {}
        )
    except:
        pass
