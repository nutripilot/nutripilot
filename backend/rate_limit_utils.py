"""
Rate limiting utilities - In-memory with Redis upgrade path.
Comprehensive rate limiting for auth, write, and export endpoints.
"""
import time
import logging
from typing import Dict, Tuple, Optional
from collections import defaultdict

logger = logging.getLogger(__name__)


class RateLimiter:
    """
    Simple in-memory rate limiter using sliding window.
    For production scale, upgrade to Redis-based implementation.
    """
    
    def __init__(self):
        # Structure: {key: [(timestamp, count), ...]}
        self._windows: Dict[str, list] = defaultdict(list)
    
    def _cleanup_old_entries(self, key: str, window_seconds: int):
        """Remove entries outside the current window."""
        cutoff = time.time() - window_seconds
        self._windows[key] = [
            (ts, count) for ts, count in self._windows[key]
            if ts > cutoff
        ]
    
    def is_allowed(self, key: str, max_requests: int, window_seconds: int) -> Tuple[bool, int]:
        """
        Check if request is allowed under rate limit.
        
        Args:
            key: Unique identifier (e.g., user_id:action)
            max_requests: Maximum requests allowed in window
            window_seconds: Time window in seconds
        
        Returns:
            (allowed: bool, remaining: int)
        """
        now = time.time()
        
        # Cleanup old entries
        self._cleanup_old_entries(key, window_seconds)
        
        # Count requests in current window
        total = sum(count for _, count in self._windows[key])
        
        if total >= max_requests:
            return False, 0
        
        # Add this request
        self._windows[key].append((now, 1))
        
        remaining = max_requests - total - 1
        return True, max(0, remaining)
    
    def reset(self, key: str):
        """Reset rate limit for a key."""
        self._windows.pop(key, None)


# Global rate limiter instance
_rate_limiter = RateLimiter()


def get_rate_limiter() -> RateLimiter:
    """Get the global rate limiter instance."""
    return _rate_limiter


# ============================================================================
# RATE LIMIT CONFIGURATIONS
# ============================================================================

# Auth endpoints: login/signup/password reset
AUTH_RATE_LIMIT_IP_MAX = 10
AUTH_RATE_LIMIT_IP_WINDOW = 300  # 5 minutes
AUTH_RATE_LIMIT_EMAIL_MAX = 5
AUTH_RATE_LIMIT_EMAIL_WINDOW = 300  # 5 minutes

# Write endpoints: diary, water, favorites, weights
WRITE_RATE_LIMIT_MAX = 5  # burst
WRITE_RATE_LIMIT_WINDOW = 2  # 1 req/2s with burst 5

# Export endpoints: PDF/CSV
EXPORT_RATE_LIMIT_MAX = 3
EXPORT_RATE_LIMIT_WINDOW = 60  # 3 per minute
PDF_RATE_LIMIT_MAX = 1
PDF_RATE_LIMIT_WINDOW = 30  # 30 seconds (unified with frontend EXPORT_COOLDOWN_SECONDS)


# ============================================================================
# AUTH RATE LIMITING
# ============================================================================

def check_auth_rate_limit(ip: str, email: Optional[str] = None) -> Tuple[bool, str]:
    """
    Check auth endpoint rate limit.
    Returns: (allowed, error_message)
    """
    # Check IP limit
    ip_key = f"auth:ip:{ip}"
    ip_allowed, _ = _rate_limiter.is_allowed(ip_key, AUTH_RATE_LIMIT_IP_MAX, AUTH_RATE_LIMIT_IP_WINDOW)
    if not ip_allowed:
        return False, "Too many attempts from this IP. Try again in a few minutes."
    
    # Check email limit if provided
    if email:
        email_key = f"auth:email:{email.lower()}"
        email_allowed, _ = _rate_limiter.is_allowed(email_key, AUTH_RATE_LIMIT_EMAIL_MAX, AUTH_RATE_LIMIT_EMAIL_WINDOW)
        if not email_allowed:
            return False, "Too many attempts for this account. Try again in a few minutes."
    
    return True, ""


# ============================================================================
# WRITE RATE LIMITING
# ============================================================================

def check_write_rate_limit(user_id: str) -> Tuple[bool, int]:
    """
    Check write endpoint rate limit for authenticated user.
    Returns: (allowed, remaining)
    """
    key = f"write:{user_id}"
    return _rate_limiter.is_allowed(key, WRITE_RATE_LIMIT_MAX, WRITE_RATE_LIMIT_WINDOW)


# ============================================================================
# EXPORT RATE LIMITING
# ============================================================================

def check_export_rate_limit(user_id: str) -> Tuple[bool, int]:
    """
    Check general export rate limit (3/minute).
    Returns: (allowed, remaining)
    """
    key = f"export:{user_id}"
    return _rate_limiter.is_allowed(key, EXPORT_RATE_LIMIT_MAX, EXPORT_RATE_LIMIT_WINDOW)


def check_pdf_rate_limit(user_id: str) -> Tuple[bool, int]:
    """
    Check PDF-specific rate limit (1/10s + 3/minute general).
    Returns: (allowed, remaining)
    """
    # Check general export limit first
    export_allowed, export_remaining = check_export_rate_limit(user_id)
    if not export_allowed:
        return False, 0
    
    # Check PDF-specific limit (1 per 10 seconds)
    pdf_key = f"pdf_export:{user_id}"
    pdf_allowed, pdf_remaining = _rate_limiter.is_allowed(pdf_key, PDF_RATE_LIMIT_MAX, PDF_RATE_LIMIT_WINDOW)
    
    return pdf_allowed, min(export_remaining, pdf_remaining)


def reset_pdf_rate_limit(user_id: str):
    """Reset PDF export rate limit for a user (for testing)."""
    _rate_limiter.reset(f"pdf_export:{user_id}")
    _rate_limiter.reset(f"export:{user_id}")


def check_pdf_rate_limit(user_id: str) -> Tuple[bool, int]:
    """
    Check PDF export rate limit for a user.
    
    Returns:
        (allowed: bool, remaining: int)
    """
    key = f"pdf_export:{user_id}"
    return _rate_limiter.is_allowed(key, PDF_RATE_LIMIT_MAX, PDF_RATE_LIMIT_WINDOW)


def reset_pdf_rate_limit(user_id: str):
    """Reset PDF export rate limit for a user (for testing)."""
    key = f"pdf_export:{user_id}"
    _rate_limiter.reset(key)


# CSV Export Rate Limiting (matching PDF protection)
CSV_RATE_LIMIT_MAX = 1  # 1 request per window
CSV_RATE_LIMIT_WINDOW = 30  # 30 second window (unified with frontend EXPORT_COOLDOWN_SECONDS)


def check_csv_rate_limit(user_id: str) -> Tuple[bool, int]:
    """
    Check CSV export rate limit for a user.
    1 request per 10 seconds per user.
    
    Returns:
        (allowed: bool, remaining: int)
    """
    key = f"csv_export:{user_id}"
    return _rate_limiter.is_allowed(key, CSV_RATE_LIMIT_MAX, CSV_RATE_LIMIT_WINDOW)


def reset_csv_rate_limit(user_id: str):
    """Reset CSV export rate limit for a user (for testing)."""
    key = f"csv_export:{user_id}"
    _rate_limiter.reset(key)
