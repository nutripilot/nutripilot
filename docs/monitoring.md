# NutriPilot Monitoring & Observability Guide

This document describes the monitoring and observability setup for NutriPilot.

## Overview

NutriPilot uses a two-pronged approach to observability:

1. **Sentry** - Error tracking and performance monitoring (frontend + backend)
2. **Structured Audit Logs** - JSON-formatted logs for security and compliance events

---

## Sentry Integration

### Configuration

Sentry is **env-guarded** — it will not initialize if DSN is not provided, and the build will not break.

#### Backend (FastAPI)

| Environment Variable | Description | Required |
|---------------------|-------------|----------|
| `SENTRY_DSN_BACKEND` | Sentry DSN for backend | No (disabled if not set) |
| `SENTRY_ENVIRONMENT` | Environment name (development/staging/production) | No (default: development) |
| `SENTRY_RELEASE` | Release version | No (default: nutripilot@1.0.0) |

**Configuration file:** `/app/backend/sentry_config.py`

#### Frontend (React)

| Environment Variable | Description | Required |
|---------------------|-------------|----------|
| `REACT_APP_SENTRY_DSN_FRONTEND` | Sentry DSN for frontend | No (disabled if not set) |
| `REACT_APP_SENTRY_ENVIRONMENT` | Environment name | No (default: development) |
| `REACT_APP_SENTRY_RELEASE` | Release version | No (default: nutripilot-frontend@1.0.0) |

**Configuration file:** `/app/frontend/src/sentry.js`

### Features Enabled

#### Backend
- Error capture with automatic exception handling
- Performance traces (10% sample rate)
- FastAPI/Starlette request tracing
- Sensitive data scrubbing (Authorization headers, tokens, passwords)

#### Frontend
- Error capture
- Browser performance tracing (10% sample rate)
- Session replay on errors (10% sample rate)
- Automatic breadcrumb collection
- Sensitive data scrubbing

### Setting User Context

After user login, set user context for better error attribution:

**Backend:**
```python
from sentry_config import set_user_context

# After successful login
set_user_context(user_id="user-123", role="professional", plan="pro")
```

**Frontend:**
```javascript
import { setSentryUser } from "@/sentry";

// After successful login
setSentryUser(userId, role, plan);
```

### Capturing Custom Errors

**Backend:**
```python
from sentry_config import capture_error, capture_message

# Capture an exception with context
capture_error(exception, context={"endpoint": "/api/export/pdf", "type": "weekly"})

# Capture a message
capture_message("User exceeded rate limit", level="warning", context={"user_id": "123"})
```

**Frontend:**
```javascript
import { captureError, captureMessage, addBreadcrumb } from "@/sentry";

// Add a breadcrumb for context
addBreadcrumb("User clicked export button", "ui.action", { type: "pdf" });

// Capture an error
captureError(error, { endpoint: "/api/export/pdf" });
```

---

## Structured Audit Logs

### Overview

Audit logs are JSON-formatted entries written to stdout (captured by log aggregators like CloudWatch, Datadog, etc.).

**Configuration file:** `/app/backend/audit_log.py`

### Event Types

| Event | Description | Key Fields |
|-------|-------------|------------|
| `auth.signup` | User registration | user_id, role, plan |
| `auth.login` | Login attempt (success/fail) | user_id, status_code |
| `auth.logout` | User logout | user_id |
| `auth.password_reset` | Password reset request | user_id |
| `diary.create` | Diary entry created | user_id, entry_id, food_name |
| `diary.update` | Diary entry updated | user_id, entry_id |
| `diary.delete` | Diary entry deleted | user_id, entry_id |
| `quick_lookup.query` | Food search query | user_id, query_length, cache_hit |
| `limit.blocked` | Rate/usage limit hit | user_id, reason_code, route |
| `export.pdf` | PDF export generated | user_id, report_type, cache_hit |
| `export.csv` | CSV export generated | user_id, report_type |
| `professional.invite_create` | Invite code created | user_id (professional), code |
| `professional.invite_use` | Invite code used | professional_id, client_id, code |
| `professional.client_link` | Client linked to professional | professional_id, client_id |

### Log Format

```json
{
  "timestamp": "2024-12-15T10:30:00.000Z",
  "event": "auth.login",
  "user_id": "abc12345...",
  "role": "user",
  "plan": "free",
  "status_code": 200
}
```

### Usage Examples

```python
from audit_log import (
    log_auth_signup,
    log_auth_login,
    log_diary_entry,
    log_limit_blocked,
    log_export,
    log_professional_invite
)

# Log signup
log_auth_signup(user_id="user-123", role="user", plan="free")

# Log login
log_auth_login(user_id="user-123", role="user", plan="free", success=True)

# Log diary entry
log_diary_entry(event_type="create", user_id="user-123", entry_id="entry-456", food_name="Banana")

# Log limit blocked
log_limit_blocked(user_id="user-123", reason_code="FREE_LOOKUP_LIMIT", route="/api/foods/query", plan="free")

# Log export
log_export(export_type="pdf", user_id="user-123", report_type="weekly", cache_hit=True)
```

### Privacy Considerations

- User IDs are truncated to first 8 characters in logs
- Food queries are logged as length only, not content
- Passwords, tokens, and secrets are never logged
- PII (email, name) is never included in audit logs

---

## Suggested Sentry Alerts

Once Sentry is configured, create these alerts:

### Critical Alerts (Immediate)
1. **Error spike** - >10 errors in 5 minutes on any endpoint
2. **500 errors** - Any 5xx error on production
3. **Authentication failures** - >20 failed logins in 10 minutes

### Warning Alerts (Within 1 hour)
4. **Performance degradation** - p95 latency >3s on `/api/export/pdf`
5. **Rate limit hits** - >100 `429` responses in 15 minutes
6. **Payment failures** - Any error in Stripe integration

### Informational (Daily digest)
7. **Error trends** - Daily error count comparison
8. **Top errors** - Most frequent errors in past 24 hours

---

## Viewing Logs

### Local Development

```bash
# View backend logs
tail -f /var/log/supervisor/backend.out.log

# Filter audit logs only
tail -f /var/log/supervisor/backend.out.log | grep '"event":'

# Filter specific event types
tail -f /var/log/supervisor/backend.out.log | grep '"event":"auth.'
```

### Production

Logs flow to your configured log aggregator (CloudWatch, Datadog, etc.). Query by:
- `event` field for specific event types
- `user_id` prefix for user-specific investigation
- `status_code` for error analysis
- `reason_code` for limit/block analysis

---

## Testing the Integration

### Backend Sentry Test

```bash
# Set a test DSN temporarily
export SENTRY_DSN_BACKEND="your-test-dsn"

# Restart backend
sudo supervisorctl restart backend

# Trigger a test error (this will appear in Sentry)
curl -X POST "https://your-app-url/api/auth/login" \
  -H "Content-Type: application/json" \
  -d '{"email": "invalid", "password": "test"}'
```

### Frontend Sentry Test

1. Add `REACT_APP_SENTRY_DSN_FRONTEND=your-dsn` to `/app/frontend/.env`
2. Restart frontend: `sudo supervisorctl restart frontend`
3. Open browser console and trigger an error
4. Check Sentry dashboard for the error

### Audit Log Test

```bash
# After a login attempt, check logs for audit entry
tail -n 20 /var/log/supervisor/backend.out.log | grep auth.login
```

---

## Troubleshooting

### Sentry not capturing errors

1. Check DSN is correctly set: `echo $SENTRY_DSN_BACKEND`
2. Check Sentry initialization logs: `grep "Sentry" /var/log/supervisor/backend.out.log`
3. Verify DSN is valid in Sentry dashboard

### Audit logs not appearing

1. Check logging level: `grep "audit" /var/log/supervisor/backend.out.log`
2. Verify the audit handler is configured correctly
3. Ensure supervisor is capturing stdout

### Performance concerns

- Sentry sample rates are set to 10% to minimize overhead
- Audit logs are synchronous but extremely lightweight (JSON serialization only)
- Neither system blocks request completion
