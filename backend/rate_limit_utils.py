"""
Rate limiting utilities - In-memory with Redis upgrade path.
"""
import time
import logging
from typing import Dict, Tuple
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
# PDF EXPORT RATE LIMITING
# ============================================================================

PDF_RATE_LIMIT_MAX = 3  # max requests
PDF_RATE_LIMIT_WINDOW = 60  # seconds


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
