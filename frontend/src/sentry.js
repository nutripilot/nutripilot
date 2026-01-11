/**
 * Sentry configuration for NutriPilot frontend.
 * Captures errors, performance traces, and replay sessions.
 * Gracefully disabled if REACT_APP_SENTRY_DSN_FRONTEND is not set.
 */
import * as Sentry from "@sentry/react";

const SENTRY_DSN = process.env.REACT_APP_SENTRY_DSN_FRONTEND || "";
const SENTRY_ENVIRONMENT = process.env.REACT_APP_SENTRY_ENVIRONMENT || "development";
const SENTRY_RELEASE = process.env.REACT_APP_SENTRY_RELEASE || "nutripilot-frontend@1.0.0";

let sentryInitialized = false;

/**
 * Initialize Sentry SDK for React.
 * Safe to call even if DSN is not configured.
 */
export function initSentry() {
  if (sentryInitialized) {
    return;
  }

  if (!SENTRY_DSN) {
    console.info("[Sentry] REACT_APP_SENTRY_DSN_FRONTEND not set. Sentry disabled.");
    sentryInitialized = true;
    return;
  }

  try {
    Sentry.init({
      dsn: SENTRY_DSN,
      environment: SENTRY_ENVIRONMENT,
      release: SENTRY_RELEASE,

      // Performance Monitoring
      tracesSampleRate: 0.1, // 10% of transactions
      
      // Session Replay
      replaysSessionSampleRate: 0.0, // Disabled by default (can enable for debugging)
      replaysOnErrorSampleRate: 0.1, // 10% of errors get replay
      
      // Integrations
      integrations: [
        Sentry.browserTracingIntegration(),
        Sentry.replayIntegration({
          maskAllText: true,
          blockAllMedia: true,
        }),
      ],

      // Filter/scrub sensitive data
      beforeSend(event) {
        return scrubSensitiveData(event);
      },

      // Don't send PII by default
      sendDefaultPii: false,
    });

    console.info(`[Sentry] Initialized (env=${SENTRY_ENVIRONMENT})`);
    sentryInitialized = true;
  } catch (error) {
    console.warn("[Sentry] Failed to initialize:", error);
    sentryInitialized = true;
  }
}

/**
 * Scrub sensitive data from Sentry events before sending.
 */
function scrubSensitiveData(event) {
  // Scrub any Authorization tokens from breadcrumbs
  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs.map((crumb) => {
      if (crumb.data) {
        const scrubbed = { ...crumb.data };
        if (scrubbed.headers) {
          delete scrubbed.headers.Authorization;
          delete scrubbed.headers.authorization;
        }
        if (scrubbed.token) {
          scrubbed.token = "[SCRUBBED]";
        }
        if (scrubbed.password) {
          scrubbed.password = "[SCRUBBED]";
        }
        return { ...crumb, data: scrubbed };
      }
      return crumb;
    });
  }

  // Scrub sensitive request data
  if (event.request?.data) {
    const sensitiveKeys = ["password", "token", "secret", "apiKey", "api_key"];
    sensitiveKeys.forEach((key) => {
      if (event.request.data[key]) {
        event.request.data[key] = "[SCRUBBED]";
      }
    });
  }

  return event;
}

/**
 * Set user context after login.
 * @param {string} userId - User ID
 * @param {string} role - User role (user/professional)
 * @param {string} plan - User plan (free/pro/advanced)
 */
export function setSentryUser(userId, role = null, plan = null) {
  if (!SENTRY_DSN) return;

  try {
    Sentry.setUser({
      id: userId,
      ...(role && { role }),
      ...(plan && { plan }),
    });
  } catch {
    // Silently ignore
  }
}

/**
 * Clear user context after logout.
 */
export function clearSentryUser() {
  if (!SENTRY_DSN) return;

  try {
    Sentry.setUser(null);
  } catch {
    // Silently ignore
  }
}

/**
 * Capture an error with optional context.
 * @param {Error} error - The error to capture
 * @param {Object} context - Additional context
 */
export function captureError(error, context = null) {
  if (!SENTRY_DSN) return;

  try {
    if (context) {
      Sentry.withScope((scope) => {
        Object.entries(context).forEach(([key, value]) => {
          scope.setExtra(key, value);
        });
        Sentry.captureException(error);
      });
    } else {
      Sentry.captureException(error);
    }
  } catch {
    // Silently ignore
  }
}

/**
 * Capture a message with optional level and context.
 * @param {string} message - The message
 * @param {string} level - Log level (info, warning, error)
 * @param {Object} context - Additional context
 */
export function captureMessage(message, level = "info", context = null) {
  if (!SENTRY_DSN) return;

  try {
    if (context) {
      Sentry.withScope((scope) => {
        scope.setLevel(level);
        Object.entries(context).forEach(([key, value]) => {
          scope.setExtra(key, value);
        });
        Sentry.captureMessage(message);
      });
    } else {
      Sentry.captureMessage(message, level);
    }
  } catch {
    // Silently ignore
  }
}

/**
 * Add a breadcrumb for debugging context.
 * @param {string} message - Breadcrumb message
 * @param {string} category - Category (e.g., "navigation", "api", "user")
 * @param {Object} data - Additional data
 */
export function addBreadcrumb(message, category = "custom", data = null) {
  if (!SENTRY_DSN) return;

  try {
    Sentry.addBreadcrumb({
      message,
      category,
      level: "info",
      ...(data && { data }),
    });
  } catch {
    // Silently ignore
  }
}

// Export Sentry for direct usage if needed
export { Sentry };
