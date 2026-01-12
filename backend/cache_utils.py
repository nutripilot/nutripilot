"""
Caching utilities - Redis with in-memory LRU fallback.
Safe to use even when REDIS_URL is not configured.
"""
import os
import json
import time
import hashlib
import logging
import asyncio
import base64
from typing import Optional, Any, Set
from collections import OrderedDict

logger = logging.getLogger(__name__)

# Environment
REDIS_URL = os.environ.get("REDIS_URL")

# Global cache instances
_redis_client = None
_redis_initialized = False
_memory_cache: Optional["LRUCache"] = None
_binary_cache: Optional["LRUCache"] = None  # Separate cache for binary data (PDFs)
_inflight_locks: dict = {}  # {lock_key: timestamp} - Track in-flight PDF generations with timeout

# Default settings
DEFAULT_TTL = 60  # 60 seconds for food search
MEMORY_CACHE_MAX_SIZE = 1000
BINARY_CACHE_MAX_SIZE = 100  # Smaller for PDFs (larger items)
PDF_CACHE_TTL = 600  # 10 minutes
REPORT_VERSION = "v1"  # Bump this when PDF layout changes


class LRUCache:
    """Thread-safe in-memory LRU cache with TTL support."""
    
    def __init__(self, max_size: int = 1000):
        self.max_size = max_size
        self.cache: OrderedDict = OrderedDict()
        self.timestamps: dict = {}
    
    def get(self, key: str) -> Optional[Any]:
        """Get value if exists and not expired."""
        if key not in self.cache:
            return None
        
        # Check TTL
        ts, ttl = self.timestamps.get(key, (0, 0))
        if ttl > 0 and time.time() > ts + ttl:
            # Expired
            self.delete(key)
            return None
        
        # Move to end (most recently used)
        self.cache.move_to_end(key)
        return self.cache[key]
    
    def set(self, key: str, value: Any, ttl: int = 0):
        """Set value with optional TTL (seconds)."""
        # Remove oldest if at capacity
        while len(self.cache) >= self.max_size:
            oldest = next(iter(self.cache))
            self.delete(oldest)
        
        self.cache[key] = value
        self.cache.move_to_end(key)
        self.timestamps[key] = (time.time(), ttl)
    
    def delete(self, key: str):
        """Delete a key."""
        self.cache.pop(key, None)
        self.timestamps.pop(key, None)
    
    def clear(self):
        """Clear all entries."""
        self.cache.clear()
        self.timestamps.clear()
    
    def size(self) -> int:
        """Current cache size."""
        return len(self.cache)


def _get_memory_cache() -> LRUCache:
    """Get or create the in-memory cache."""
    global _memory_cache
    if _memory_cache is None:
        _memory_cache = LRUCache(max_size=MEMORY_CACHE_MAX_SIZE)
        logger.info(f"In-memory LRU cache initialized (max_size={MEMORY_CACHE_MAX_SIZE})")
    return _memory_cache


def _get_binary_cache() -> LRUCache:
    """Get or create the binary cache (for PDFs)."""
    global _binary_cache
    if _binary_cache is None:
        _binary_cache = LRUCache(max_size=BINARY_CACHE_MAX_SIZE)
        logger.info(f"Binary LRU cache initialized (max_size={BINARY_CACHE_MAX_SIZE})")
    return _binary_cache


async def init_redis():
    """Initialize Redis client if REDIS_URL is configured."""
    global _redis_client, _redis_initialized
    
    if _redis_initialized:
        return _redis_client
    
    if not REDIS_URL:
        logger.info("REDIS_URL not configured. Using in-memory cache fallback.")
        _redis_initialized = True
        return None
    
    try:
        import redis.asyncio as redis
        
        _redis_client = redis.from_url(
            REDIS_URL,
            encoding="utf-8",
            decode_responses=True,
            socket_timeout=5,
            socket_connect_timeout=5,
        )
        # Test connection
        await _redis_client.ping()
        logger.info("Redis cache initialized")
        _redis_initialized = True
        return _redis_client
        
    except ImportError:
        logger.warning("redis package not installed. Using in-memory cache fallback.")
        _redis_initialized = True
        return None
    except Exception as e:
        logger.warning(f"Redis connection failed: {e}. Using in-memory cache fallback.")
        _redis_initialized = True
        return None


async def close_redis():
    """Close Redis connection."""
    global _redis_client, _redis_initialized
    if _redis_client:
        await _redis_client.close()
        _redis_client = None
    _redis_initialized = False


def _make_cache_key(*parts) -> str:
    """Create a normalized cache key from parts."""
    key_str = ":".join(str(p).lower().strip() for p in parts if p is not None)
    return key_str


def _hash_key(key: str, max_length: int = 200) -> str:
    """Hash long keys to prevent issues."""
    if len(key) <= max_length:
        return key
    hash_suffix = hashlib.md5(key.encode()).hexdigest()[:16]
    return key[:max_length - 17] + ":" + hash_suffix


async def cache_get(key: str) -> tuple[Optional[Any], bool]:
    """
    Get value from cache.
    Returns: (value, cache_hit)
    """
    full_key = _hash_key(key)
    
    # Try Redis first
    if _redis_client:
        try:
            value = await _redis_client.get(full_key)
            if value is not None:
                return json.loads(value), True
            return None, False
        except Exception as e:
            logger.warning(f"Redis get failed: {e}")
            # Fall through to memory cache
    
    # Fallback to memory cache
    mem_cache = _get_memory_cache()
    value = mem_cache.get(full_key)
    if value is not None:
        return value, True
    return None, False


async def cache_set(key: str, value: Any, ttl: int = DEFAULT_TTL):
    """Set value in cache with TTL."""
    full_key = _hash_key(key)
    
    # Try Redis first
    if _redis_client:
        try:
            await _redis_client.setex(full_key, ttl, json.dumps(value))
            return
        except Exception as e:
            logger.warning(f"Redis set failed: {e}")
            # Fall through to memory cache
    
    # Fallback to memory cache
    mem_cache = _get_memory_cache()
    mem_cache.set(full_key, value, ttl)


async def cache_delete(key: str):
    """Delete value from cache."""
    full_key = _hash_key(key)
    
    if _redis_client:
        try:
            await _redis_client.delete(full_key)
        except Exception as e:
            logger.warning(f"Redis delete failed: {e}")
    
    mem_cache = _get_memory_cache()
    mem_cache.delete(full_key)


# ============================================================================
# FOOD SEARCH CACHE HELPERS
# ============================================================================

FOOD_QUERY_CACHE_TTL = 60  # 60 seconds

def make_food_query_cache_key(query: str, limit: int = 10, locale: str = "en", unit_system: str = "metric") -> str:
    """Create cache key for food query."""
    return _make_cache_key("foods", "query", query, limit, locale, unit_system)


async def get_cached_food_query(query: str, limit: int = 10, locale: str = "en", unit_system: str = "metric") -> tuple[Optional[Any], bool]:
    """
    Get cached food query result.
    Returns: (result, cache_hit)
    """
    key = make_food_query_cache_key(query, limit, locale, unit_system)
    return await cache_get(key)


async def set_cached_food_query(query: str, result: Any, limit: int = 10, locale: str = "en", unit_system: str = "metric", ttl: int = FOOD_QUERY_CACHE_TTL):
    """Cache food query result (TTL default 60 seconds)."""
    key = make_food_query_cache_key(query, limit, locale, unit_system)
    await cache_set(key, result, ttl)


# ============================================================================
# PDF BINARY CACHE (caches generated PDF bytes)
# ============================================================================

def make_pdf_cache_key(
    user_id: str,
    report_type: str,
    date_param: str,
    unit_system: str = "metric",
    client_id: str = None
) -> str:
    """Create cache key for PDF binary."""
    target_id = client_id or user_id
    return _make_cache_key("pdf", "binary", REPORT_VERSION, target_id, report_type, date_param, unit_system)


async def get_cached_pdf(
    user_id: str,
    report_type: str,
    date_param: str,
    unit_system: str = "metric",
    client_id: str = None
) -> tuple[Optional[bytes], bool]:
    """
    Get cached PDF binary.
    Returns: (pdf_bytes, cache_hit)
    """
    key = make_pdf_cache_key(user_id, report_type, date_param, unit_system, client_id)
    full_key = _hash_key(key)
    
    # Try Redis first
    if _redis_client:
        try:
            value = await _redis_client.get(full_key)
            if value is not None:
                # Redis stores as base64 string
                return base64.b64decode(value), True
            return None, False
        except Exception as e:
            logger.warning(f"Redis PDF get failed: {e}")
    
    # Fallback to binary memory cache
    bin_cache = _get_binary_cache()
    value = bin_cache.get(full_key)
    if value is not None:
        return value, True
    return None, False


async def set_cached_pdf(
    user_id: str,
    report_type: str,
    date_param: str,
    pdf_bytes: bytes,
    unit_system: str = "metric",
    client_id: str = None,
    ttl: int = PDF_CACHE_TTL
):
    """Cache PDF binary (TTL default 10 minutes)."""
    key = make_pdf_cache_key(user_id, report_type, date_param, unit_system, client_id)
    full_key = _hash_key(key)
    
    # Try Redis first
    if _redis_client:
        try:
            # Store as base64 string in Redis
            await _redis_client.setex(full_key, ttl, base64.b64encode(pdf_bytes).decode())
            return
        except Exception as e:
            logger.warning(f"Redis PDF set failed: {e}")
    
    # Fallback to binary memory cache
    bin_cache = _get_binary_cache()
    bin_cache.set(full_key, pdf_bytes, ttl)


# ============================================================================
# IN-FLIGHT LOCK (prevents duplicate concurrent PDF generations)
# ============================================================================

_LOCK_TIMEOUT_SECONDS = 120  # Auto-clear locks older than 2 minutes


def _cleanup_stale_locks():
    """Remove any locks older than timeout threshold."""
    now = time.time()
    stale_keys = [
        key for key, timestamp in _inflight_locks.items()
        if now - timestamp > _LOCK_TIMEOUT_SECONDS
    ]
    for key in stale_keys:
        logger.warning(f"[PDF Lock] Auto-clearing stale lock: {key} (age: {now - _inflight_locks[key]:.1f}s)")
        del _inflight_locks[key]


def acquire_pdf_lock(lock_key: str) -> bool:
    """
    Try to acquire lock for PDF generation.
    Returns True if acquired, False if already in-flight.
    Automatically clears stale locks older than 60s.
    """
    # First, cleanup any stale locks
    _cleanup_stale_locks()
    
    if lock_key in _inflight_locks:
        age = time.time() - _inflight_locks[lock_key]
        logger.info(f"[PDF Lock] Lock exists for {lock_key}, age: {age:.1f}s")
        return False
    
    _inflight_locks[lock_key] = time.time()
    logger.info(f"[PDF Lock] Acquired: {lock_key}")
    return True


def release_pdf_lock(lock_key: str):
    """Release PDF generation lock."""
    if lock_key in _inflight_locks:
        age = time.time() - _inflight_locks[lock_key]
        logger.info(f"[PDF Lock] Released: {lock_key} (held for {age:.1f}s)")
        del _inflight_locks[lock_key]
    else:
        logger.debug(f"[PDF Lock] Release called but lock not found: {lock_key}")


def force_clear_all_pdf_locks():
    """Force clear all PDF locks. Use for recovery from stuck state."""
    count = len(_inflight_locks)
    _inflight_locks.clear()
    logger.warning(f"[PDF Lock] Force cleared {count} locks")
    return count


def force_clear_pdf_lock(client_id: str = None, report_type: str = None) -> dict:
    """
    Force clear specific PDF locks matching criteria.
    
    Args:
        client_id: If provided, clear locks for this client only
        report_type: If provided, clear locks for this report type only
    
    Returns:
        Dict with cleared count and details
    """
    cleared = []
    keys_to_clear = []
    
    for key in list(_inflight_locks.keys()):
        # Parse key: pdf_lock:{target_id}:{report_type}:{date_param}
        parts = key.split(":")
        if len(parts) >= 3:
            key_target_id = parts[1]
            key_report_type = parts[2]
            
            match = True
            if client_id and key_target_id != client_id:
                match = False
            if report_type and key_report_type != report_type:
                match = False
            
            if match:
                keys_to_clear.append(key)
    
    for key in keys_to_clear:
        age = time.time() - _inflight_locks[key]
        cleared.append({"key": key, "age_seconds": round(age, 1)})
        del _inflight_locks[key]
        logger.warning(f"[PDF Lock] Force cleared: {key}")
    
    return {
        "cleared_count": len(cleared),
        "cleared_locks": cleared
    }


def get_active_pdf_locks() -> dict:
    """Get info about currently active locks (for debugging)."""
    now = time.time()
    return {
        key: {
            "age_seconds": round(now - timestamp, 1),
            "key": key
        }
        for key, timestamp in _inflight_locks.items()
    }


def make_pdf_lock_key(
    user_id: str,
    report_type: str,
    date_param: str,
    client_id: str = None
) -> str:
    """Create lock key for PDF generation."""
    target_id = client_id or user_id
    return f"pdf_lock:{target_id}:{report_type}:{date_param}"


# ============================================================================
# PDF EXPORT IDEMPOTENCY CACHE
# ============================================================================

def make_pdf_idempotency_key(user_id: str, client_request_id: str) -> str:
    """Create idempotency cache key for PDF export."""
    return _make_cache_key("pdf", "idempotency", user_id, client_request_id)


async def get_pdf_idempotency(user_id: str, client_request_id: str) -> tuple[Optional[Any], bool]:
    """Check if PDF export with this client_request_id was already processed."""
    key = make_pdf_idempotency_key(user_id, client_request_id)
    return await cache_get(key)


async def set_pdf_idempotency(user_id: str, client_request_id: str, result: Any, ttl: int = 300):
    """Store PDF export result for idempotency (TTL default 5 minutes)."""
    key = make_pdf_idempotency_key(user_id, client_request_id)
    await cache_set(key, result, ttl)
