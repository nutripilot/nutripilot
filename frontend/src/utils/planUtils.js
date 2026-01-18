/**
 * Plan utilities for Supabase-compatible access control.
 * 
 * CANONICAL PLAN VALUES (Supabase-ready):
 * - 'free': No paid subscription
 * - 'advanced': Paid personal subscription
 * - 'professional': Professional role (separate from personal plans)
 * 
 * ALL plan checks MUST go through these helpers.
 * DO NOT use raw plan comparisons (user.plan === 'xxx') anywhere else.
 */

/**
 * Normalize any raw plan value to canonical form.
 * Maps legacy values to Supabase-compatible values.
 * 
 * @param {string|null|undefined} rawPlan - Raw plan value from API/DB
 * @param {boolean} isPro - Legacy isPro flag (for backwards compatibility)
 * @returns {'free'|'advanced'|'professional'}
 */
export function normalizePlan(rawPlan, isPro = false) {
  // Handle professional role separately
  if (rawPlan === 'professional') return 'professional';
  
  // Map legacy values to 'advanced'
  const advancedValues = ['advanced', 'pro', 'gold', 'premium'];
  if (advancedValues.includes(rawPlan?.toLowerCase?.()) || isPro === true) {
    return 'advanced';
  }
  
  // Everything else (null, undefined, 'free', 'basic', 'Free', unknown) -> 'free'
  return 'free';
}

/**
 * Check if user has Advanced plan access (paid personal subscription).
 * Use this for gating: barcode scanner, exports, etc.
 * 
 * This is the ONLY function that should be used for premium feature gating.
 * 
 * @param {string} plan - User's normalized plan value
 * @returns {boolean}
 */
export function hasAdvancedAccess(plan) {
  return plan === 'advanced';
}

/**
 * Check if user has any paid access (Advanced or Professional).
 * 
 * @param {string} plan - User's plan value
 * @param {string} role - User's role (optional)
 * @returns {boolean}
 */
export function hasPaidAccess(plan, role) {
  if (role === 'professional') return true;
  return plan === 'advanced' || plan === 'professional';
}

/**
 * Check if user is on free plan.
 * 
 * @param {string} plan - User's plan value
 * @returns {boolean}
 */
export function isFreePlan(plan) {
  return !plan || plan === 'free';
}

/**
 * Check if user has professional role.
 * 
 * @param {string} role - User's role
 * @returns {boolean}
 */
export function isProfessionalRole(role) {
  return role === 'professional';
}

/**
 * Self-test: Log plan normalization on app load (dev only, once).
 * Call this once when user data is loaded.
 * 
 * @param {object} userData - Raw user data from API
 */
let selfTestRan = false;
export function logPlanSelfTest(userData) {
  if (selfTestRan || process.env.NODE_ENV === 'production') return;
  selfTestRan = true;
  
  const rawPlan = userData?.plan;
  const rawIsPro = userData?.isPro;
  const normalizedPlan = normalizePlan(rawPlan, rawIsPro);
  const hasAccess = hasAdvancedAccess(normalizedPlan);
  
  console.log('[PlanUtils] Self-test:', {
    raw: { plan: rawPlan, isPro: rawIsPro },
    normalized: normalizedPlan,
    hasAdvancedAccess: hasAccess
  });
}
