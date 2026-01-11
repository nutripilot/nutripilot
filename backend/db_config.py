"""
Database connection configuration - Pooler-ready for Supabase.
Safe to import even when DATABASE_URL is not configured.
"""
import os
import time
import logging
from typing import Optional, Any, Dict
from contextlib import asynccontextmanager

logger = logging.getLogger(__name__)

# Environment variables
DATABASE_URL = os.environ.get("DATABASE_URL")  # Pooler/transaction mode (preferred)
DIRECT_DATABASE_URL = os.environ.get("DIRECT_DATABASE_URL")  # Direct connection (migrations only)

# Connection pool settings (optimized for Supabase Pooler)
POOL_SIZE = int(os.environ.get("DB_POOL_SIZE", "5"))
POOL_MAX_OVERFLOW = int(os.environ.get("DB_POOL_MAX_OVERFLOW", "10"))
POOL_TIMEOUT = int(os.environ.get("DB_POOL_TIMEOUT", "30"))
POOL_RECYCLE = int(os.environ.get("DB_POOL_RECYCLE", "1800"))  # 30 minutes

# Query timeout settings (in seconds)
STATEMENT_TIMEOUT = int(os.environ.get("DB_STATEMENT_TIMEOUT", "30"))  # 30 seconds
IDLE_TRANSACTION_TIMEOUT = int(os.environ.get("DB_IDLE_TRANSACTION_TIMEOUT", "60"))  # 60 seconds

# Slow query threshold (ms)
SLOW_QUERY_THRESHOLD_MS = int(os.environ.get("SLOW_QUERY_THRESHOLD_MS", "500"))

# Global pool instance (lazy initialized)
_pool = None
_pool_initialized = False

def is_db_configured() -> bool:
    """Check if database is configured."""
    return bool(DATABASE_URL)

def get_connection_url(direct: bool = False) -> Optional[str]:
    """Get the appropriate database URL."""
    if direct and DIRECT_DATABASE_URL:
        return DIRECT_DATABASE_URL
    return DATABASE_URL

async def init_db_pool():
    """
    Initialize the database connection pool.
    Call this once at app startup if DB features are needed.
    """
    global _pool, _pool_initialized
    
    if _pool_initialized:
        return _pool
    
    if not DATABASE_URL:
        logger.warning(
            "DATABASE_URL not configured. Database features will be unavailable. "
            "Set DATABASE_URL to enable PostgreSQL/Supabase integration."
        )
        _pool_initialized = True
        return None
    
    try:
        # Lazy import to avoid dependency issues when DB not needed
        import asyncpg
        
        async def init_connection(conn):
            """Set connection-level timeouts."""
            await conn.execute(f"SET statement_timeout = '{STATEMENT_TIMEOUT * 1000}'")  # Convert to ms
            await conn.execute(f"SET idle_in_transaction_session_timeout = '{IDLE_TRANSACTION_TIMEOUT * 1000}'")
        
        _pool = await asyncpg.create_pool(
            DATABASE_URL,
            min_size=2,
            max_size=POOL_SIZE + POOL_MAX_OVERFLOW,
            max_inactive_connection_lifetime=POOL_RECYCLE,
            timeout=POOL_TIMEOUT,
            command_timeout=60,
            init=init_connection,
        )
        logger.info(f"Database pool initialized (pool_size={POOL_SIZE}, statement_timeout={STATEMENT_TIMEOUT}s)")
        _pool_initialized = True
        return _pool
        
    except ImportError:
        logger.warning("asyncpg not installed. Database features unavailable.")
        _pool_initialized = True
        return None
    except Exception as e:
        logger.error(f"Failed to initialize database pool: {e}")
        _pool_initialized = True
        return None

async def close_db_pool():
    """Close the database connection pool."""
    global _pool, _pool_initialized
    if _pool:
        await _pool.close()
        _pool = None
    _pool_initialized = False
    logger.info("Database pool closed")

def get_db_pool():
    """Get the current database pool (may be None if not configured)."""
    return _pool

@asynccontextmanager
async def get_db_connection():
    """
    Get a database connection from the pool.
    Usage:
        async with get_db_connection() as conn:
            result = await conn.fetch("SELECT * FROM users")
    """
    if not _pool:
        raise DatabaseNotConfiguredError("Database not configured")
    
    async with _pool.acquire() as conn:
        yield conn

class DatabaseNotConfiguredError(Exception):
    """Raised when database operation is attempted but DB is not configured."""
    pass

def require_db(func):
    """
    Decorator for endpoints that require database.
    Returns 503 with clear error if DB not configured.
    """
    from functools import wraps
    from fastapi import HTTPException
    
    @wraps(func)
    async def wrapper(*args, **kwargs):
        if not is_db_configured() or not _pool:
            raise HTTPException(
                status_code=503,
                detail={
                    "code": "DB_NOT_CONFIGURED",
                    "message": "Database not configured."
                }
            )
        return await func(*args, **kwargs)
    
    return wrapper


# ============================================================================
# SLOW QUERY LOGGING
# ============================================================================

async def execute_with_logging(
    conn,
    query: str,
    params: tuple = None,
    route_name: str = "unknown",
    query_name: str = "query"
) -> Any:
    """
    Execute query with slow-query logging.
    Logs queries taking longer than SLOW_QUERY_THRESHOLD_MS.
    """
    start_time = time.time()
    
    try:
        if params:
            result = await conn.fetch(query, *params)
        else:
            result = await conn.fetch(query)
        
        duration_ms = (time.time() - start_time) * 1000
        rows = len(result) if result else 0
        
        if duration_ms > SLOW_QUERY_THRESHOLD_MS:
            logger.warning(
                f"[SLOW_QUERY] route={route_name} query={query_name} "
                f"duration_ms={duration_ms:.1f} rows={rows}"
            )
        
        return result
        
    except Exception as e:
        duration_ms = (time.time() - start_time) * 1000
        logger.error(
            f"[QUERY_ERROR] route={route_name} query={query_name} "
            f"duration_ms={duration_ms:.1f} error={str(e)}"
        )
        raise


async def execute_one_with_logging(
    conn,
    query: str,
    params: tuple = None,
    route_name: str = "unknown",
    query_name: str = "query"
) -> Any:
    """
    Execute query and return single row with slow-query logging.
    """
    start_time = time.time()
    
    try:
        if params:
            result = await conn.fetchrow(query, *params)
        else:
            result = await conn.fetchrow(query)
        
        duration_ms = (time.time() - start_time) * 1000
        
        if duration_ms > SLOW_QUERY_THRESHOLD_MS:
            logger.warning(
                f"[SLOW_QUERY] route={route_name} query={query_name} "
                f"duration_ms={duration_ms:.1f} rows={1 if result else 0}"
            )
        
        return result
        
    except Exception as e:
        duration_ms = (time.time() - start_time) * 1000
        logger.error(
            f"[QUERY_ERROR] route={route_name} query={query_name} "
            f"duration_ms={duration_ms:.1f} error={str(e)}"
        )
        raise


# ============================================================================
# QUERY VERIFICATION (EXPLAIN helper for debugging)
# ============================================================================

async def explain_query(conn, query: str, params: tuple = None) -> Dict[str, Any]:
    """
    Run EXPLAIN ANALYZE on a query to verify index usage.
    For development/debugging only - do not use in production code paths.
    """
    explain_query = f"EXPLAIN (ANALYZE, FORMAT JSON) {query}"
    
    try:
        if params:
            result = await conn.fetchval(explain_query, *params)
        else:
            result = await conn.fetchval(explain_query)
        
        return {
            "plan": result,
            "uses_index": "Index" in str(result),
            "seq_scan": "Seq Scan" in str(result)
        }
    except Exception as e:
        return {"error": str(e)}
