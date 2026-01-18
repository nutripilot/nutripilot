/**
 * Plan utilities for Supabase-compatible access control.
 * 
 * Normalized plan values:
 * - 'free': No paid subscription
 * - 'advanced': Paid personal subscription
 * - 'professional': Professional role (separate from personal plans)
 */

/**
 * Check if user has Advanced plan access (paid personal subscription).
 * Use this for gating: barcode scanner, exports, etc.
 * 
 * @param {string} plan - User's plan value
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
