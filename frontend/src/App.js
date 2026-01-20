import React, { useState, useEffect, useRef } from 'react';
import './App.css';
import { ToastContainer, toast } from './Toast';
import { FoodSearchModal } from './FoodSearchModal';
import { WeightChart } from './WeightChart';
import { BarcodeScanner } from './BarcodeScanner';
import { ProductResult } from './ProductResult';
import Brand, { ResponsiveBrand } from './components/Brand';
import { ReportsView } from './ReportsView';
import { WeeklyReportsView } from './WeeklyReportsView';
import { YearlyReportsView } from './YearlyReportsView';
import { DailyReportView } from './DailyReportView';
import ProfessionalDashboard from './ProfessionalDashboard';
import ProfessionalTrialOnboarding from './ProfessionalTrialOnboarding';
import { hasAdvancedAccess, hasPaidAccess, isProfessionalRole, normalizePlan, logPlanSelfTest } from './utils/planUtils';
import { 
  getStoredTheme, 
  onThemeChange, 
  resolveTheme, 
  subscribeToSystemThemeChanges,
  initializeTheme 
} from './utils/themeUtils';

const API_URL = process.env.REACT_APP_BACKEND_URL || '';

// ==================== EXPORT COOLDOWN CONSTANT ====================
// Unified cooldown duration for all exports (PDF + CSV) - 30 seconds
const EXPORT_COOLDOWN_SECONDS = 30;

// ==================== PERSONAL TIER DISPLAY LABELS ====================
// Single source of truth for personal subscription tier names
// Backend returns normalized: 'free', 'advanced', 'professional'
// UI displays: 'Free', 'Advanced' (user-friendly labels)
const PERSONAL_TIER_LABELS = {
  free: 'Free',
  advanced: 'Advanced',
  professional: 'Professional'  // For professional role users
};

// Helper to get display label for a tier
const getTierLabel = (tier) => PERSONAL_TIER_LABELS[tier] || tier;

// ==================== UNIT CONVERSION HELPERS ====================
// All conversions to/from metric base units (kg, g, ml)
// Backend ALWAYS stores: weight in kg, food in grams, liquids in ml

const UnitConversions = {
  // Weight conversions
  kgToLb: (kg) => kg * 2.20462262,
  lbToKg: (lb) => lb / 2.20462262,
  
  // Food amount conversions
  gToOz: (g) => g / 28.349523125,
  ozToG: (oz) => oz * 28.349523125,
  gToLbFood: (g) => g / 453.59237,
  lbFoodToG: (lb) => lb * 453.59237,
  
  // Liquid conversions
  mlToFlOz: (ml) => ml / 29.5735295625,
  flOzToMl: (flOz) => flOz * 29.5735295625,
  
  // Display formatters with rounding
  formatCalories: (cal) => Math.round(cal || 0),
  formatMacro: (val) => parseFloat((val || 0).toFixed(1)),
  formatBodyWeight: (val, units) => {
    if (!val) return 0;
    const converted = units === 'imperial' ? UnitConversions.kgToLb(val) : val;
    return parseFloat(converted.toFixed(1));
  },
  formatFoodAmount: (grams, units) => {
    if (!grams || grams <= 0) return { value: 0, unit: units === 'imperial' ? 'oz' : 'g' };
    if (units === 'imperial') {
      const oz = UnitConversions.gToOz(grams);
      if (oz >= 16) {
        return { value: parseFloat(UnitConversions.gToLbFood(grams).toFixed(2)), unit: 'lb' };
      }
      return { value: parseFloat(oz.toFixed(1)), unit: 'oz' };
    }
    return { value: Math.round(grams), unit: 'g' };
  },
  
  // Liquid amount formatting
  formatLiquidAmount: (ml, units) => {
    if (!ml || ml <= 0) return { value: 0, unit: units === 'imperial' ? 'fl oz' : 'ml' };
    if (units === 'imperial') {
      const flOz = UnitConversions.mlToFlOz(ml);
      return { value: parseFloat(flOz.toFixed(1)), unit: 'fl oz' };
    }
    // Metric: show L for >= 1000ml
    if (ml >= 1000) {
      return { value: parseFloat((ml / 1000).toFixed(1)), unit: 'L' };
    }
    return { value: Math.round(ml), unit: 'ml' };
  },
  
  // Display helpers
  getWeightUnit: (units) => units === 'imperial' ? 'lb' : 'kg',
  getFoodUnit: (units) => units === 'imperial' ? 'oz' : 'g',
  getLiquidUnit: (units) => units === 'imperial' ? 'fl oz' : 'ml',
  
  // Format for display with unit
  displayFoodAmount: (grams, units) => {
    const { value, unit } = UnitConversions.formatFoodAmount(grams, units);
    return `${value}${unit}`;
  },
  displayBodyWeight: (kg, units) => {
    const val = UnitConversions.formatBodyWeight(kg, units);
    const unit = UnitConversions.getWeightUnit(units);
    return `${val} ${unit}`;
  },
  displayLiquidAmount: (ml, units) => {
    const { value, unit } = UnitConversions.formatLiquidAmount(ml, units);
    return `${value} ${unit}`;
  },
  
  // Per-serving label (100g metric = 3.5oz imperial)
  getPerServingLabel: (units) => units === 'imperial' ? 'Per 3.5oz' : 'Per 100g',
  
  // Format macro with unit (always grams for macros)
  displayMacro: (val) => `${parseFloat((val || 0).toFixed(1))}g`
};

// ==================== API ERROR HANDLING HELPERS ====================
// Backend returns: { "detail": { "code": "FREE_LOOKUP_LIMIT", "message": "..." } }

// Parse error response and build user-facing message
const parseApiError = async (response) => {
  const raw = await response.text();
  let errorData = null;
  try {
    errorData = JSON.parse(raw);
  } catch {}
  
  // Build message with priority
  let message = null;
  if (errorData?.detail?.message) {
    message = errorData.detail.message;
  } else if (typeof errorData?.detail === 'string') {
    message = errorData.detail;
  } else if (errorData?.message) {
    message = errorData.message;
  } else if (raw.trim()) {
    message = raw.trim();
  } else {
    message = `Request failed (${response.status} ${response.statusText})`;
  }
  
  // Extract code for limit gating
  const code = errorData?.detail?.code || errorData?.code || null;
  
  return { message, code, errorData };
};

// Check if error code is a Free plan limit (triggers paywall)
const isFreePlanLimit = (code) => {
  return code === 'FREE_LOOKUP_LIMIT' || code === 'FREE_QUICKADD_LIMIT';
};

// Check if error is rate limit
const isRateLimit = (code) => {
  return code === 'RATE_LIMIT' || code === 'RATE_LIMIT_WRITE' || code === 'RATE_LIMITED';
};

// Check if error is duplicate
const isDuplicateEntry = (code) => {
  return code === 'DUPLICATE_ENTRY';
};

// Legacy alias
const getErrorMessage = (data) => {
  if (!data) return null;
  if (data?.detail?.message) return data.detail.message;
  if (typeof data?.detail === 'string') return data.detail;
  if (data?.message) return data.message;
  return null;
};
const getLimitErrorMessage = getErrorMessage;

// ==================== DATE/TIME FORMATTING HELPERS ====================
// All timestamps are stored in UTC. Display always converts to user's local timezone.
// Uses browser timezone as the single source of truth.

const DateTimeHelpers = {
  // Get user's timezone (browser-detected)
  getUserTimezone: () => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      return 'UTC';
    }
  },
  
  // Format UTC timestamp to local time (HH:mm format)
  formatTimeLocal: (utcTimestamp) => {
    if (!utcTimestamp) return '--:--';
    try {
      const date = new Date(utcTimestamp);
      // Check if valid date
      if (isNaN(date.getTime())) return '--:--';
      
      // Use Intl.DateTimeFormat for consistent timezone handling
      return new Intl.DateTimeFormat('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        timeZone: DateTimeHelpers.getUserTimezone()
      }).format(date);
    } catch {
      return '--:--';
    }
  },
  
  // Format UTC timestamp to local date (for display)
  formatDateLocal: (utcTimestamp, options = {}) => {
    if (!utcTimestamp) return '';
    try {
      const date = new Date(utcTimestamp);
      if (isNaN(date.getTime())) return '';
      
      const defaultOptions = {
        timeZone: DateTimeHelpers.getUserTimezone(),
        ...options
      };
      
      return new Intl.DateTimeFormat('en-US', defaultOptions).format(date);
    } catch {
      return '';
    }
  },
  
  // Format to full datetime (for debugging/display)
  formatDateTimeLocal: (utcTimestamp) => {
    if (!utcTimestamp) return '';
    try {
      const date = new Date(utcTimestamp);
      if (isNaN(date.getTime())) return '';
      
      return new Intl.DateTimeFormat('en-US', {
        timeZone: DateTimeHelpers.getUserTimezone(),
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      }).format(date);
    } catch {
      return '';
    }
  }
};

// ==================== SHARED VIEW (Nutritionist - Read-Only) ====================
function SharedNutritionistView({ shareToken }) {
  const [data, setData] = useState(null);
  const [weeklyReport, setWeeklyReport] = useState(null);
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().split('T')[0]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState('daily'); // daily, weekly, monthly
  const [userName, setUserName] = useState('');

  // Helper to check for allergen matches (read-only, normalized)
  const getAllergenWarnings = (entry) => {
    const userAllergies = data?.user_allergies || [];
    if (!userAllergies.length) return [];
    const normalizedUserAllergies = userAllergies.map(a => (a || '').toLowerCase().trim());
    const foodAllergens = entry.allergens || [];
    const normalizedFoodAllergens = foodAllergens.map(a => (a || '').toLowerCase().trim());
    return normalizedUserAllergies.filter(a => normalizedFoodAllergens.includes(a));
  };

  // Load daily data
  const loadDailyData = async (date) => {
    setLoading(true);
    try {
      const response = await fetch(`${API_URL}/api/public/shared/${shareToken}?date=${date}`);
      if (response.ok) {
        const result = await response.json();
        setData(result);
        setUserName(result.user_name || 'User');
        setError(null);
      } else {
        const err = await response.json();
        setError(err.detail || 'Failed to load data');
      }
    } catch (err) {
      setError('Failed to connect');
    } finally {
      setLoading(false);
    }
  };

  // Load weekly report
  const loadWeeklyReport = async () => {
    try {
      const response = await fetch(`${API_URL}/api/public/shared/${shareToken}/weekly`);
      if (response.ok) {
        const result = await response.json();
        setWeeklyReport(result.report);
      }
    } catch (err) {
      console.error('Error loading weekly report:', err);
    }
  };

  useEffect(() => {
    loadDailyData(selectedDate);
  }, [selectedDate, shareToken]);

  useEffect(() => {
    if (activeTab === 'weekly') {
      loadWeeklyReport();
    }
  }, [activeTab]);

  if (error) {
    return (
      <div style={{ 
        minHeight: '100vh', 
        display: 'flex', 
        alignItems: 'center', 
        justifyContent: 'center',
        background: 'var(--bg-section)',
        padding: '20px'
      }}>
        <div style={{ 
          background: 'var(--bg-card)', 
          padding: '40px', 
          borderRadius: '16px',
          textAlign: 'center',
          maxWidth: '400px'
        }}>
          <div style={{ fontSize: '48px', marginBottom: '16px' }}>🔒</div>
          <h2 style={{ margin: '0 0 8px 0', color: 'var(--text-primary)' }}>Access Denied</h2>
          <p style={{ margin: 0, color: 'var(--text-secondary)' }}>{error}</p>
        </div>
      </div>
    );
  }

  return (
    <div style={{ 
      minHeight: '100vh', 
      background: 'var(--bg-section)',
      padding: '20px'
    }}>
      <ToastContainer />
      
      {/* Header */}
      <div style={{
        maxWidth: '800px',
        margin: '0 auto 24px auto',
        background: 'var(--bg-card)',
        borderRadius: '16px',
        padding: '20px 24px',
        boxShadow: '0 2px 8px rgba(0,0,0,0.04)'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
          <div>
            <div style={{ fontSize: '11px', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
              Shared Nutrition Data
            </div>
            <h1 style={{ margin: '4px 0 0 0', fontSize: '20px', fontWeight: '600', color: 'var(--text-primary)' }}>
              {userName}'s Nutrition Log
            </h1>
          </div>
          <div style={{
            padding: '6px 12px',
            background: '#dbeafe',
            borderRadius: '20px',
            fontSize: '12px',
            fontWeight: '500',
            color: '#1e40af'
          }}>
            Read-Only View
          </div>
        </div>
      </div>

      {/* Tab Navigation */}
      <div style={{
        maxWidth: '800px',
        margin: '0 auto 20px auto',
        display: 'flex',
        gap: '8px'
      }}>
        {['daily', 'weekly'].map(tab => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            style={{
              padding: '10px 20px',
              border: 'none',
              borderRadius: '10px',
              background: activeTab === tab ? 'var(--brand-primary)' : 'white',
              color: activeTab === tab ? 'white' : 'var(--text-secondary)',
              fontSize: '14px',
              fontWeight: '500',
              cursor: 'pointer',
              textTransform: 'capitalize'
            }}
          >
            {tab}
          </button>
        ))}
      </div>

      {/* Content */}
      <div style={{ maxWidth: '800px', margin: '0 auto' }}>
        {loading ? (
          <div style={{ textAlign: 'center', padding: '60px', color: 'var(--text-muted)' }}>
            Loading...
          </div>
        ) : activeTab === 'daily' && data ? (
          <>
            {/* Date Navigation (Read-Only) */}
            <div style={{ 
              background: 'var(--bg-card)', 
              borderRadius: '12px', 
              padding: '16px', 
              marginBottom: '16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '16px'
            }}>
              <button
                onClick={() => {
                  const d = new Date(selectedDate);
                  d.setDate(d.getDate() - 1);
                  setSelectedDate(d.toISOString().split('T')[0]);
                }}
                style={{
                  padding: '8px 12px',
                  border: 'none',
                  background: 'var(--bg-section)',
                  borderRadius: '8px',
                  fontSize: '14px',
                  cursor: 'pointer',
                  color: 'var(--text-secondary)'
                }}
              >
                ← Prev
              </button>
              <span style={{ 
                fontSize: '15px', 
                fontWeight: '500', 
                color: 'var(--text-primary)',
                minWidth: '140px',
                textAlign: 'center'
              }}>
                {new Date(selectedDate + 'T12:00:00').toLocaleDateString('en-US', { 
                  weekday: 'short', 
                  month: 'short', 
                  day: 'numeric',
                  year: 'numeric'
                })}
              </span>
              <button
                onClick={() => {
                  const d = new Date(selectedDate);
                  d.setDate(d.getDate() + 1);
                  setSelectedDate(d.toISOString().split('T')[0]);
                }}
                style={{
                  padding: '8px 12px',
                  border: 'none',
                  background: 'var(--bg-section)',
                  borderRadius: '8px',
                  fontSize: '14px',
                  cursor: 'pointer',
                  color: 'var(--text-secondary)'
                }}
              >
                Next →
              </button>
            </div>

            {/* Consistency Summary */}
            <div style={{
              textAlign: 'center',
              padding: '12px',
              fontSize: '13px',
              color: 'var(--text-secondary)',
              background: 'var(--bg-card)',
              borderRadius: '12px',
              marginBottom: '16px'
            }}>
              {data.week_consistency?.days_logged === 0 
                ? 'No days logged this week yet.'
                : `Logged ${data.week_consistency?.days_logged || 0}/7 days this week`
              }
            </div>

            {/* Daily Totals */}
            <div style={{
              background: 'var(--bg-card)',
              borderRadius: '12px',
              padding: '20px',
              marginBottom: '16px'
            }}>
              <h3 style={{ margin: '0 0 16px 0', fontSize: '15px', fontWeight: '600' }}>Daily Totals</h3>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(80px, 1fr))', gap: '12px' }}>
                <div style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: '24px', fontWeight: '700', color: 'var(--text-primary)' }}>
                    {Math.round(data.totals?.calories || 0)}
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Calories</div>
                </div>
                <div style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: '20px', fontWeight: '600', color: '#ef4444' }}>
                    {Math.round(data.totals?.protein || 0)}g
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Protein</div>
                </div>
                <div style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: '20px', fontWeight: '600', color: '#3b82f6' }}>
                    {Math.round(data.totals?.carbs || 0)}g
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Carbs</div>
                </div>
                <div style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: '20px', fontWeight: '600', color: '#eab308' }}>
                    {Math.round(data.totals?.fats || 0)}g
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Fats</div>
                </div>
                <div style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: '20px', fontWeight: '600', color: '#22c55e' }}>
                    {Math.round(data.totals?.fiber || 0)}g
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Fiber</div>
                </div>
              </div>
              {data.calorie_target && (
                <div style={{ marginTop: '12px', textAlign: 'center', fontSize: '12px', color: 'var(--text-muted)' }}>
                  Target: {data.calorie_target} cal
                </div>
              )}
            </div>

            {/* Daily Micronutrients (read-only) */}
            {data.totals?.micronutrients?.has_data && (
              <div style={{
                background: 'var(--bg-card)',
                borderRadius: '12px',
                padding: '20px',
                marginBottom: '16px'
              }}>
                <h3 style={{ margin: '0 0 16px 0', fontSize: '15px', fontWeight: '600', color: 'var(--text-primary)' }}>Micronutrients</h3>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '8px' }}>
                  {[
                    { key: 'calcium_mg', label: 'Calcium', unit: 'mg', icon: '🦴' },
                    { key: 'potassium_mg', label: 'Potassium', unit: 'mg', icon: '⚡' },
                    { key: 'sodium_mg', label: 'Sodium', unit: 'mg', icon: '🧂' },
                    { key: 'iron_mg', label: 'Iron', unit: 'mg', icon: '🩸' },
                    { key: 'magnesium_mg', label: 'Magnesium', unit: 'mg', icon: '💎' },
                    { key: 'vitamin_c_mg', label: 'Vitamin C', unit: 'mg', icon: '🍊' },
                    { key: 'vitamin_d_mcg', label: 'Vitamin D', unit: 'mcg', icon: '☀️' },
                    { key: 'vitamin_b12_mcg', label: 'Vitamin B12', unit: 'mcg', icon: '🔋' }
                  ].map(micro => {
                    const val = data.totals?.micronutrients?.[micro.key];
                    if (!val && val !== 0) return null;
                    return (
                      <div key={micro.key} style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        padding: '8px 10px',
                        background: 'var(--bg-section)',
                        borderRadius: '8px'
                      }}>
                        <span style={{ fontSize: '14px' }}>{micro.icon}</span>
                        <div>
                          <div style={{ fontSize: '13px', fontWeight: '500' }}>
                            {val} {micro.unit}
                          </div>
                          <div style={{ fontSize: '11px', color: '#6b7280' }}>{micro.label}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Timeline - Static text only, no inputs */}
            {data.entries && data.entries.length > 0 && (
              <div style={{
                background: 'var(--bg-card)',
                borderRadius: '12px',
                padding: '20px',
                marginBottom: '16px'
              }}>
                <h3 style={{ margin: '0 0 16px 0', fontSize: '15px', fontWeight: '600' }}>Timeline</h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0' }}>
                  {[...data.entries]
                    .sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''))
                    .map((entry, index, arr) => {
                      const timeStr = DateTimeHelpers.formatTimeLocal(entry.created_at);
                      const isLast = index === arr.length - 1;
                      return (
                        <div 
                          key={entry.entry_id || index} 
                          style={{
                            display: 'flex',
                            alignItems: 'flex-start',
                            gap: '12px',
                            paddingBottom: isLast ? '0' : '12px',
                            borderBottom: isLast ? 'none' : '1px solid #f3f4f6'
                          }}
                        >
                          <div style={{ minWidth: '45px', fontSize: '13px', fontWeight: '500', color: 'var(--text-muted)' }}>
                            {timeStr}
                          </div>
                          <div style={{ flex: 1 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
                              <span style={{ fontSize: '14px', fontWeight: '500', color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                {entry.custom_food_name || entry.food_id || entry.food_name}
                                {/* Allergen warning icon */}
                                {getAllergenWarnings(entry).length > 0 && (
                                  <span title={`Contains: ${getAllergenWarnings(entry).join(', ')}`} style={{ fontSize: '12px' }}>⚠️</span>
                                )}
                              </span>
                              <span style={{ fontSize: '14px', fontWeight: '600', color: 'var(--text-primary)' }}>
                                {Math.round(entry.calories)} kcal
                              </span>
                            </div>
                            <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px' }}>
                              P: {Math.round(entry.protein)}g · C: {Math.round(entry.carbs)}g · F: {Math.round(entry.fats)}g
                            </div>
                            {/* Full allergen warning in shared view */}
                            {getAllergenWarnings(entry).length > 0 && (
                              <div style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '4px',
                                marginTop: '4px',
                                fontSize: '11px',
                                color: '#92400e'
                              }}>
                                <span>Contains: {getAllergenWarnings(entry).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(', ')}</span>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>
            )}

            {/* Daily Note - Static text only */}
            {data.daily_note?.note_text && (
              <div style={{
                background: 'var(--bg-card)',
                borderRadius: '12px',
                padding: '20px',
                marginBottom: '16px'
              }}>
                <h3 style={{ margin: '0 0 12px 0', fontSize: '15px', fontWeight: '600' }}>Daily Note</h3>
                <p style={{ margin: 0, fontSize: '14px', color: 'var(--text-secondary)', lineHeight: '1.5' }}>
                  "{data.daily_note.note_text}"
                </p>
              </div>
            )}

            {/* Professional Note - Read-only in share link */}
            {data.nutritionist_note?.note_text && (
              <div style={{
                background: '#f0fdf4',
                borderRadius: '12px',
                padding: '20px',
                marginBottom: '16px',
                border: '1px solid #bbf7d0'
              }}>
                <h3 style={{ margin: '0 0 12px 0', fontSize: '15px', fontWeight: '600', color: '#166534' }}>
                  📋 Professional Note
                </h3>
                <p style={{ margin: 0, fontSize: '14px', color: 'var(--text-primary)', lineHeight: '1.5' }}>
                  {data.nutritionist_note.note_text}
                </p>
              </div>
            )}

            {/* Empty State */}
            {(!data.entries || data.entries.length === 0) && (
              <div style={{
                background: 'var(--bg-card)',
                borderRadius: '12px',
                padding: '40px',
                textAlign: 'center',
                color: 'var(--text-muted)'
              }}>
                No food logged for this date.
              </div>
            )}
          </>
        ) : activeTab === 'weekly' && weeklyReport ? (
          <div style={{ background: 'var(--bg-card)', borderRadius: '12px', padding: '20px' }}>
            <h3 style={{ margin: '0 0 16px 0', fontSize: '15px', fontWeight: '600' }}>Weekly Report</h3>
            
            {/* Overview */}
            {weeklyReport.overview && (
              <div style={{ marginBottom: '20px' }}>
                <div style={{ fontSize: '13px', color: 'var(--text-muted)', marginBottom: '4px' }}>Overview</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(100px, 1fr))', gap: '12px' }}>
                  <div style={{ textAlign: 'center', padding: '12px', background: 'var(--bg-secondary)', borderRadius: '8px' }}>
                    <div style={{ fontSize: '20px', fontWeight: '700' }}>{weeklyReport.overview.avg_calories}</div>
                    <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Avg Calories</div>
                  </div>
                  <div style={{ textAlign: 'center', padding: '12px', background: 'var(--bg-secondary)', borderRadius: '8px' }}>
                    <div style={{ fontSize: '20px', fontWeight: '700' }}>{weeklyReport.overview.total_entries}</div>
                    <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Total Entries</div>
                  </div>
                </div>
              </div>
            )}

            {/* Consistency */}
            {weeklyReport.consistency && (
              <div style={{ marginBottom: '20px' }}>
                <div style={{ fontSize: '14px', color: 'var(--text-secondary)', textAlign: 'center' }}>
                  Logged {weeklyReport.consistency.days_logged}/7 days
                </div>
              </div>
            )}

            {/* Macro Balance */}
            {weeklyReport.macro_balance && (
              <div style={{ marginBottom: '20px' }}>
                <div style={{ fontSize: '13px', color: 'var(--text-muted)', marginBottom: '8px' }}>Macro Averages</div>
                <div style={{ display: 'flex', gap: '16px', justifyContent: 'center', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '13px' }}>Protein: {weeklyReport.macro_balance.avg_protein}g</span>
                  <span style={{ fontSize: '13px' }}>Carbs: {weeklyReport.macro_balance.avg_carbs}g</span>
                  <span style={{ fontSize: '13px' }}>Fats: {weeklyReport.macro_balance.avg_fats}g</span>
                </div>
              </div>
            )}

            {/* Daily Notes */}
            {weeklyReport.daily_notes && weeklyReport.daily_notes.length > 0 && (
              <div>
                <div style={{ fontSize: '13px', color: 'var(--text-muted)', marginBottom: '8px' }}>Notes</div>
                {weeklyReport.daily_notes.map((note, i) => (
                  <div key={i} style={{
                    padding: '10px 12px',
                    background: 'var(--bg-secondary)',
                    borderRadius: '8px',
                    marginBottom: '8px'
                  }}>
                    <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '4px' }}>
                      {new Date(note.date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
                    </div>
                    <div style={{ fontSize: '13px', color: 'var(--text-primary)' }}>{note.note_text}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div style={{ textAlign: 'center', padding: '60px', color: 'var(--text-muted)' }}>
            No data available
          </div>
        )}
      </div>

      {/* Footer */}
      <div style={{
        maxWidth: '800px',
        margin: '24px auto 0 auto',
        textAlign: 'center',
        fontSize: '11px',
        color: 'var(--text-muted)'
      }}>
        Powered by Metrya · This is a read-only view
      </div>
    </div>
  );
}

// Manual Nutrition Input Form Component - for products with missing nutrition data
function ManualNutritionForm({ onSave, onCancel }) {
  const [calories, setCalories] = useState('');
  const [protein, setProtein] = useState('');
  const [carbs, setCarbs] = useState('');
  const [fats, setFats] = useState('');
  const [saving, setSaving] = useState(false);
  
  const handleSubmit = async (e) => {
    e.preventDefault();
    
    if (!calories || parseFloat(calories) < 0) {
      return;
    }
    
    setSaving(true);
    try {
      await onSave({
        calories: parseFloat(calories) || 0,
        protein: parseFloat(protein) || 0,
        carbs: parseFloat(carbs) || 0,
        fats: parseFloat(fats) || 0
      });
    } finally {
      setSaving(false);
    }
  };
  
  const inputStyle = {
    width: '100%',
    padding: '10px 12px',
    border: '1px solid var(--border-color)',
    borderRadius: '8px',
    fontSize: '15px'
  };
  
  const labelStyle = {
    display: 'block',
    marginBottom: '6px',
    fontWeight: '500',
    fontSize: '14px',
    color: 'var(--text-secondary)'
  };
  
  return (
    <form onSubmit={handleSubmit}>
      <div style={{display: 'grid', gap: '16px'}}>
        {/* Calories - Required */}
        <div>
          <label style={labelStyle}>
            Calories (per 100g) <span style={{color: '#ef4444'}}>*</span>
          </label>
          <input
            type="number"
            value={calories}
            onChange={(e) => setCalories(e.target.value)}
            placeholder="e.g., 250"
            required
            min="0"
            step="1"
            style={inputStyle}
            data-testid="manual-nutrition-calories"
          />
        </div>
        
        {/* Macros - Optional */}
        <div style={{display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px'}}>
          <div>
            <label style={labelStyle}>Protein (g)</label>
            <input
              type="number"
              value={protein}
              onChange={(e) => setProtein(e.target.value)}
              placeholder="0"
              min="0"
              step="0.1"
              style={inputStyle}
              data-testid="manual-nutrition-protein"
            />
          </div>
          <div>
            <label style={labelStyle}>Carbs (g)</label>
            <input
              type="number"
              value={carbs}
              onChange={(e) => setCarbs(e.target.value)}
              placeholder="0"
              min="0"
              step="0.1"
              style={inputStyle}
              data-testid="manual-nutrition-carbs"
            />
          </div>
          <div>
            <label style={labelStyle}>Fats (g)</label>
            <input
              type="number"
              value={fats}
              onChange={(e) => setFats(e.target.value)}
              placeholder="0"
              min="0"
              step="0.1"
              style={inputStyle}
              data-testid="manual-nutrition-fats"
            />
          </div>
        </div>
      </div>
      
      <div style={{
        display: 'flex',
        gap: '12px',
        marginTop: '24px',
        justifyContent: 'flex-end'
      }}>
        <button
          type="button"
          onClick={onCancel}
          className="btn-secondary"
          disabled={saving}
          style={{minWidth: '100px'}}
        >
          Cancel
        </button>
        <button
          type="submit"
          className="btn-primary"
          disabled={saving || !calories}
          style={{minWidth: '140px'}}
          data-testid="manual-nutrition-save"
        >
          {saving ? 'Saving...' : 'Save & Continue'}
        </button>
      </div>
      
      <div style={{
        fontSize: '12px',
        color: 'var(--text-muted)',
        marginTop: '16px',
        textAlign: 'center'
      }}>
        This data will be saved and used for future scans of this product.
      </div>
    </form>
  );
}

function App() {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(localStorage.getItem('token'));
  const [currentView, setCurrentView] = useState('login');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [subscription, setSubscription] = useState({ status: 'free', plan: null });
  
  // Initialize theme on app boot
  useEffect(() => {
    initializeTheme();
    // Subscribe to system theme changes for "system" mode
    const unsubscribe = subscribeToSystemThemeChanges();
    return unsubscribe;
  }, []);
  
  // Shared view state (for nutritionist access)
  const [sharedToken, setSharedToken] = useState(null);
  
  // Global favorites state
  const [globalFavorites, setGlobalFavorites] = useState([]);
  
  // Reports paywall state
  const [showReportsPaywall, setShowReportsPaywall] = useState(false);
  const [showExportPaywall, setShowExportPaywall] = useState(false);
  const [pendingReportView, setPendingReportView] = useState(null);
  
  // Disconnect flow: state for disconnect confirmation modal
  const [showDisconnectModal, setShowDisconnectModal] = useState(false);
  const [disconnectLoading, setDisconnectLoading] = useState(false);
  
  // Switch Professional flow: state for switch modal
  const [showSwitchModal, setShowSwitchModal] = useState(false);
  const [switchLoading, setSwitchLoading] = useState(false);

  // Connection status for Profile page display ONLY
  // NOTE: Connection to professional is DATA-SHARING only - does NOT affect UI/access
  const isConnectedClient = !!(user?.professional_user_id && user?.role !== 'professional' && user?.connection_status !== 'disconnected');
  
  // Disconnect flow: Get connection status
  const connectionStatus = user?.connection_status || 'connected';

  // Disconnect flow: Handler for client to request disconnect
  const handleRequestDisconnect = async () => {
    setDisconnectLoading(true);
    try {
      const response = await fetch(`${API_URL}/api/client/disconnect`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      
      if (response.ok) {
        const data = await response.json();
        // Immediate disconnect - clear professional connection
        setUser(prev => ({ 
          ...prev, 
          professional_user_id: null,
          professional_name: null,
          connection_status: 'disconnected', 
          disconnected_at: data.disconnected_at 
        }));
        toast.success(data.message || 'Disconnected successfully');
        setShowDisconnectModal(false);
      } else {
        const errorData = await response.json();
        toast.error(errorData.detail || 'Failed to disconnect');
      }
    } catch (err) {
      toast.error('Network error');
    } finally {
      setDisconnectLoading(false);
    }
  };
  
  // Switch Professional flow: Handler for switching professional
  const handleSwitchProfessional = async (inviteCode) => {
    setSwitchLoading(true);
    try {
      const response = await fetch(`${API_URL}/api/client/connect-with-code`, {
        method: 'POST',
        headers: { 
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ code: inviteCode })
      });
      
      const data = await response.json();
      
      if (response.ok) {
        if (data.status === 'switched') {
          setUser(prev => ({ 
            ...prev, 
            professional_user_id: data.professional_user_id,
            professional_name: data.professional_name,
            connection_status: 'connected'
          }));
          toast.success(`Switched to ${data.professional_name}`);
          setShowSwitchModal(false);
          return { success: true };
        } else if (data.status === 'already_connected') {
          return { error: `You are already connected to ${data.professional_name}` };
        } else if (data.status === 'connected') {
          setUser(prev => ({ 
            ...prev, 
            professional_user_id: data.professional_user_id,
            professional_name: data.professional_name,
            connection_status: 'connected'
          }));
          toast.success(`Connected to ${data.professional_name}`);
          setShowSwitchModal(false);
          return { success: true };
        }
      } else {
        return { error: data.detail || 'Failed to switch professional' };
      }
    } catch (err) {
      return { error: 'Network error. Please try again.' };
    } finally {
      setSwitchLoading(false);
    }
  };

  // Check URL for shared view on mount
  useEffect(() => {
    const path = window.location.pathname;
    if (path.startsWith('/shared/')) {
      const shareToken = path.replace('/shared/', '');
      if (shareToken) {
        setSharedToken(shareToken);
      }
    }
  }, []);

  // Load global favorites when token is available
  useEffect(() => {
    if (token) {
      loadGlobalFavorites();
    }
  }, [token]);

  const loadGlobalFavorites = async () => {
    try {
      const response = await fetch(`${API_URL}/api/favorites/foods`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (response.ok) {
        const data = await response.json();
        setGlobalFavorites(data);
      }
    } catch (err) {
      console.error('Error loading favorites:', err);
    }
  };

  const toggleGlobalFavorite = async (food) => {
    // Check if food is already favorited by name
    const existing = globalFavorites.find(f => f.food_name === food.name || f.food_name === food.food_name);
    
    if (existing) {
      // Remove from favorites - optimistic update
      const previousFavorites = [...globalFavorites];
      setGlobalFavorites(prev => prev.filter(f => f.favorite_id !== existing.favorite_id));
      
      try {
        const response = await fetch(`${API_URL}/api/favorites/foods/${existing.favorite_id}`, {
          method: 'DELETE',
          headers: { 'Authorization': `Bearer ${token}` }
        });
        
        if (response.ok) {
          toast.success(`Removed ${existing.food_name} from favorites`);
        } else {
          // Rollback on failure
          setGlobalFavorites(previousFavorites);
          toast.error('Failed to remove from favorites');
        }
      } catch (err) {
        setGlobalFavorites(previousFavorites);
        toast.error('Network error');
      }
    } else {
      // Add to favorites
      // Determine per_100g values
      const per100g = food.per_100g || {
        calories: food.calories_per_100g || (food.calories && food.grams ? (food.calories / food.grams) * 100 : 0),
        protein: food.protein_per_100g || (food.protein && food.grams ? (food.protein / food.grams) * 100 : 0),
        carbs: food.carbs_per_100g || (food.carbs && food.grams ? (food.carbs / food.grams) * 100 : 0),
        fats: food.fats_per_100g || (food.fats && food.grams ? (food.fats / food.grams) * 100 : 0)
      };
      
      const foodName = food.name || food.food_name;
      const defaultGrams = food.grams || food.default_grams || 100;
      
      try {
        const response = await fetch(`${API_URL}/api/favorites/foods`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify({
            food_name: foodName,
            default_grams: defaultGrams,
            calories_per_100g: per100g.calories,
            protein_per_100g: per100g.protein,
            carbs_per_100g: per100g.carbs,
            fats_per_100g: per100g.fats,
            source: food.source || 'database'
          })
        });

        if (response.ok) {
          const data = await response.json();
          // Add to local state
          setGlobalFavorites(prev => [...prev, {
            favorite_id: data.favorite_id,
            food_name: foodName,
            default_grams: defaultGrams,
            calories_per_100g: per100g.calories,
            protein_per_100g: per100g.protein,
            carbs_per_100g: per100g.carbs,
            fats_per_100g: per100g.fats,
            source: food.source || 'database'
          }]);
          toast.success(`Added ${foodName} to favorites!`);
        } else {
          const errorData = await response.json();
          if (errorData.detail && errorData.detail.includes('already')) {
            toast.info('Already in favorites');
            loadGlobalFavorites(); // Sync state
          } else {
            const detail = errorData?.detail;
const msg =
  typeof detail === 'string'
    ? detail
    : detail?.message || errorData?.message || 'Request failed. Please try again.';
toast.error(msg);
          }
        }
      } catch (err) {
        toast.error(err?.message || 'Network error. Please try again.');
      }
    }
  };

  const isFavorited = (foodName) => {
    return globalFavorites.some(f => f.food_name === foodName);
  };

  useEffect(() => {
    if (token) {
      fetchUserProfile();
    }
  }, [token]);

  const fetchUserProfile = async () => {
    try {
      const response = await fetch(`${API_URL}/api/me`, {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });
      
      if (response.ok) {
        const data = await response.json();
        setUser(data);
        
        // Normalize plan using canonical helper (Supabase-ready)
        const normalizedPlan = normalizePlan(data.plan, data.isPro);
        
        // Set subscription from /api/me response
        setSubscription({
          status: normalizedPlan !== 'free' ? 'active' : 'free',
          plan: normalizedPlan,  // Normalized: "free", "advanced", or "professional"
          isPro: normalizedPlan === 'advanced' || normalizedPlan === 'professional'
        });
        
        // Self-test: log plan normalization once (dev only)
        logPlanSelfTest(data);
        
        // Professional users: check if trial onboarding is needed
        if (data.role === 'professional') {
          // If trial is active and onboarding not completed, show trial onboarding
          if (data.trial_active && !data.trial_expired && !data.pro_trial_onboarding_completed) {
            setCurrentView('professional-trial-onboarding');
          } else {
            setCurrentView('professional-dashboard');
          }
        } else if (!data.profile_completed) {
          // Personal users need onboarding if profile not completed
          setCurrentView('profile-setup');
        } else {
          setCurrentView('dashboard');
        }
      } else {
        localStorage.removeItem('token');
        setToken(null);
        setUser(null);
      }
    } catch (err) {
      console.error('Error fetching profile:', err);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('token');
    setToken(null);
    setUser(null);
    setCurrentView('login');
  };

  // Check if we're on verification page, reset password page, or auth callback (check URL)
  useEffect(() => {
    if (window.location.pathname === '/verify-email' || window.location.search.includes('token=')) {
      setCurrentView('verify-email');
    }
    // Check for password reset page
    if (window.location.pathname === '/reset-password') {
      setCurrentView('reset-password');
    }
    // Check for Google OAuth callback (session_id in URL hash)
    if (window.location.pathname === '/auth/callback' || window.location.hash.includes('session_id=')) {
      setCurrentView('auth-callback');
    }
  }, []);

  // Route guard: Professionals can ONLY access professional views
  // Personal users cannot access professional-dashboard
  useEffect(() => {
    if (!user || !token) return;
    
    const isProfessionalRole = user.role === 'professional';
    const personalOnlyViews = [
      'dashboard', 'diary', 'weekly', 'history', 'favorites', 
      'daily-reports', 'reports', 'weekly-reports', 'yearly-reports', 
      'export', 'pricing', 'success', 'profile-setup', 'onboarding', 'profile'
    ];
    const professionalOnlyViews = ['professional-dashboard', 'professional-trial-onboarding'];
    
    // Professionals: redirect away from personal views
    if (isProfessionalRole && personalOnlyViews.includes(currentView)) {
      // If trial onboarding not completed, go to onboarding; otherwise dashboard
      if (user.trial_active && !user.trial_expired && !user.pro_trial_onboarding_completed) {
        setCurrentView('professional-trial-onboarding');
      } else {
        setCurrentView('professional-dashboard');
      }
      return;
    }
    
    // Professionals: if onboarding already completed or trial expired, redirect from onboarding to dashboard
    if (isProfessionalRole && currentView === 'professional-trial-onboarding') {
      if (user.pro_trial_onboarding_completed || user.trial_expired || !user.trial_active) {
        setCurrentView('professional-dashboard');
        return;
      }
    }
    
    // Personal users: redirect away from professional views to dashboard
    if (!isProfessionalRole && professionalOnlyViews.includes(currentView)) {
      setCurrentView('dashboard');
      return;
    }
  }, [currentView, user, token]);

  // Handle Google OAuth callback
  if (currentView === 'auth-callback') {
    return <AuthCallback setToken={setToken} setUser={setUser} setCurrentView={setCurrentView} />;
  }

  // Show shared view if accessing via share link (no auth required)
  if (sharedToken) {
    return <SharedNutritionistView shareToken={sharedToken} />;
  }

  if (!token) {
    if (currentView === 'verify-email') {
      return <EmailVerificationView setCurrentView={setCurrentView} />;
    }
    if (currentView === 'reset-password') {
      return <ResetPasswordView setCurrentView={setCurrentView} />;
    }
    return currentView === 'login' ? 
      <LoginView setToken={setToken} setCurrentView={setCurrentView} /> :
      <RegisterView setToken={setToken} setCurrentView={setCurrentView} />;
  }

  if (currentView === 'profile-setup' || currentView === 'onboarding') {
    return <OnboardingFlow token={token} setUser={setUser} setCurrentView={setCurrentView} user={user} />;
  }

  return (
    <div className="app-container">
      <ToastContainer />
      <Navigation 
        currentView={currentView} 
        setCurrentView={setCurrentView} 
        handleLogout={handleLogout} 
        user={user} 
        subscription={subscription}
        setShowReportsPaywall={setShowReportsPaywall}
        setShowExportPaywall={setShowExportPaywall}
        setPendingReportView={setPendingReportView}
      />
      
      {/* Switch Professional Modal - Available from Profile page */}
      <SwitchProfessionalModal
        isOpen={showSwitchModal}
        onClose={() => setShowSwitchModal(false)}
        onSwitch={handleSwitchProfessional}
        loading={switchLoading}
        currentProfessionalName={user?.professional_name}
      />
      
      {currentView === 'dashboard' && <Dashboard token={token} user={user} subscription={subscription} setCurrentView={setCurrentView} globalFavorites={globalFavorites} toggleGlobalFavorite={toggleGlobalFavorite} isFavorited={isFavorited} />}
      {currentView === 'diary' && <DiaryView token={token} user={user} subscription={subscription} setCurrentView={setCurrentView} globalFavorites={globalFavorites} toggleGlobalFavorite={toggleGlobalFavorite} isFavorited={isFavorited} isConnectedClient={isConnectedClient} connectionStatus={connectionStatus} />}
      {currentView === 'weekly' && <WeeklyView token={token} user={user} subscription={subscription} setCurrentView={setCurrentView} />}
      {currentView === 'history' && <HistoryView token={token} user={user} />}
      {currentView === 'favorites' && <FavoritesView token={token} user={user} globalFavorites={globalFavorites} setGlobalFavorites={setGlobalFavorites} loadGlobalFavorites={loadGlobalFavorites} />}
      {currentView === 'daily-reports' && <DailyReportView token={token} user={user} setCurrentView={setCurrentView} />}
      {currentView === 'reports' && <ReportsView token={token} user={user} setCurrentView={setCurrentView} />}
      {currentView === 'weekly-reports' && <WeeklyReportsView token={token} user={user} setCurrentView={setCurrentView} />}
      {currentView === 'yearly-reports' && <YearlyReportsView token={token} user={user} setCurrentView={setCurrentView} />}
      {currentView === 'export' && <ExportView token={token} user={user} subscription={subscription} setCurrentView={setCurrentView} />}
      {currentView === 'profile' && <ProfileEdit token={token} setUser={setUser} setCurrentView={setCurrentView} subscription={subscription} isConnectedClient={isConnectedClient} connectionStatus={connectionStatus} setShowDisconnectModal={setShowDisconnectModal} user={user} onSwitchClick={() => setShowSwitchModal(true)} />}
      {currentView === 'pricing' && <PricingView token={token} subscription={subscription} pendingReportView={pendingReportView} setPendingReportView={setPendingReportView} setCurrentView={setCurrentView} />}
      {currentView === 'success' && <PaymentSuccess token={token} setSubscription={setSubscription} setCurrentView={setCurrentView} pendingReportView={pendingReportView} setPendingReportView={setPendingReportView} />}
      {currentView === 'professional-dashboard' && <ProfessionalDashboard token={token} user={user} setCurrentView={setCurrentView} setUser={setUser} />}
      {currentView === 'professional-trial-onboarding' && <ProfessionalTrialOnboarding token={token} user={user} setUser={setUser} setCurrentView={setCurrentView} />}
      
      {/* Reports Paywall Modal (ADVANCED) */}
      <ReportsPaywallModal 
        isOpen={showReportsPaywall}
        onClose={() => {
          setShowReportsPaywall(false);
          setPendingReportView(null);
        }}
        onUpgrade={() => {
          setShowReportsPaywall(false);
          setCurrentView('pricing');
        }}
      />
      
      {/* Export Paywall Modal (ADVANCED) */}
      <ProfessionalPaywallModal 
        isOpen={showExportPaywall}
        onClose={() => {
          setShowExportPaywall(false);
          setPendingReportView(null);
        }}
        onUpgrade={() => {
          setShowExportPaywall(false);
          setCurrentView('pricing');
        }}
      />
      
      {/* Disconnect flow: Confirmation modal */}
      <DisconnectConfirmModal
        isOpen={showDisconnectModal}
        onClose={() => setShowDisconnectModal(false)}
        onConfirm={handleRequestDisconnect}
        loading={disconnectLoading}
      />
    </div>
  );
}

// ==================== SOFT PAYWALL MODAL ====================
// ==================== UNIFIED ADVANCED PAYWALL MODAL ====================
// Single modal used everywhere for personal users accessing paid features
// Compact, mobile-optimized design
function AdvancedPaywallModal({ isOpen, onClose, onUpgrade, featureName }) {
  // Billing period state - default to yearly (best value)
  const [billingPeriod, setBillingPeriod] = React.useState('yearly');

  // Track paywall shown event
  React.useEffect(() => {
    if (isOpen) {
      console.log('[ANALYTICS] advanced_paywall_shown', { feature: featureName });
    }
  }, [isOpen, featureName]);

  // Reset to default when modal opens
  React.useEffect(() => {
    if (isOpen) {
      setBillingPeriod('yearly');
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleUpgrade = () => {
    console.log('[ANALYTICS] advanced_upgrade_clicked', { feature: featureName, billingPeriod });
    if (onUpgrade) {
      onUpgrade(billingPeriod);
    }
  };

  return (
    <div 
      className="modal-overlay"
      data-testid="advanced-paywall-modal"
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        background: 'rgba(0,0,0,0.5)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
        padding: '12px'
      }}
      onClick={onClose}
    >
      <div 
        style={{
          background: 'var(--bg-card)',
          borderRadius: '16px',
          padding: '22px 20px',
          width: '94vw',
          maxWidth: '400px',
          maxHeight: '85vh',
          overflowY: 'auto',
          textAlign: 'center',
          boxShadow: '0 16px 48px rgba(0,0,0,0.18)'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Advanced Badge */}
        <div style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '5px',
          background: 'linear-gradient(135deg, #6366f1 0%, #4338ca 100%)',
          color: 'white',
          padding: '5px 12px',
          borderRadius: '100px',
          fontSize: '11px',
          fontWeight: '700',
          marginBottom: '14px',
          letterSpacing: '0.5px',
          pointerEvents: 'none'
        }}>
          ✨ ADVANCED
        </div>

        {/* Title */}
        <h2 style={{
          fontSize: '22px',
          fontWeight: '700',
          color: 'var(--text-primary)',
          marginBottom: '6px',
          lineHeight: '1.15'
        }}>
          Unlock Advanced Features
        </h2>
        
        {/* Subtitle */}
        <p style={{
          fontSize: '14px',
          color: 'var(--text-secondary)',
          marginBottom: '16px',
          lineHeight: '1.4'
        }}>
          Get full access to reports, exports, AI tools, and professional sharing.
        </p>

        {/* Features List - Compact */}
        <div style={{
          textAlign: 'left',
          marginBottom: '16px',
          background: 'linear-gradient(135deg, #f5f3ff 0%, #f0fdf4 100%)',
          borderRadius: '10px',
          padding: '12px 14px',
          pointerEvents: 'none'
        }}>
          {[
            'Daily, weekly, monthly & yearly reports',
            'PDF & CSV exports',
            'AI-powered meal plans',
            'Share data with your professional',
            'Saved reports that never change',
            'Priority support'
          ].map((benefit, i) => (
            <div key={i} style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '5px 0',
              borderBottom: i < 5 ? '1px solid rgba(99, 102, 241, 0.08)' : 'none'
            }}>
              <span style={{ 
                color: '#6366f1', 
                fontSize: '13px',
                width: '16px',
                textAlign: 'center',
                flexShrink: 0
              }}>✓</span>
              <span style={{ fontSize: '13px', color: 'var(--text-primary)', lineHeight: '1.3' }}>{benefit}</span>
            </div>
          ))}
        </div>

        {/* Pricing Selector - Compact */}
        <div style={{
          display: 'flex',
          justifyContent: 'center',
          gap: '10px',
          marginBottom: '16px'
        }}>
          {/* Monthly Option */}
          <button
            type="button"
            data-testid="price-monthly-btn"
            aria-pressed={billingPeriod === 'monthly'}
            onClick={() => setBillingPeriod('monthly')}
            style={{
              flex: 1,
              padding: '10px 12px',
              minHeight: '56px',
              background: billingPeriod === 'monthly' ? '#f5f3ff' : '#f8fafc',
              borderRadius: '10px',
              textAlign: 'center',
              border: billingPeriod === 'monthly' ? '2px solid #6366f1' : '2px solid #e2e8f0',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
              pointerEvents: 'auto',
              outline: 'none'
            }}
            onFocus={(e) => e.target.style.boxShadow = '0 0 0 3px rgba(99, 102, 241, 0.2)'}
            onBlur={(e) => e.target.style.boxShadow = 'none'}
          >
            <div style={{ 
              fontSize: '18px', 
              fontWeight: '700', 
              color: billingPeriod === 'monthly' ? '#4338ca' : '#64748b',
              lineHeight: '1.2'
            }}>$8.99</div>
            <div style={{ 
              fontSize: '11px', 
              color: billingPeriod === 'monthly' ? '#6366f1' : 'var(--text-muted)',
              fontWeight: billingPeriod === 'monthly' ? '600' : '400'
            }}>per month</div>
          </button>

          {/* Yearly Option */}
          <button
            type="button"
            data-testid="price-yearly-btn"
            aria-pressed={billingPeriod === 'yearly'}
            onClick={() => setBillingPeriod('yearly')}
            style={{
              flex: 1,
              padding: '10px 12px',
              minHeight: '56px',
              background: billingPeriod === 'yearly' 
                ? 'linear-gradient(135deg, #ecfdf5 0%, #d1fae5 100%)' 
                : '#f8fafc',
              borderRadius: '10px',
              textAlign: 'center',
              border: billingPeriod === 'yearly' ? '2px solid #10b981' : '2px solid #e2e8f0',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
              pointerEvents: 'auto',
              position: 'relative',
              outline: 'none'
            }}
            onFocus={(e) => e.target.style.boxShadow = '0 0 0 3px rgba(16, 185, 129, 0.2)'}
            onBlur={(e) => e.target.style.boxShadow = 'none'}
          >
            {/* Best Value Badge - Compact */}
            {billingPeriod === 'yearly' && (
              <div style={{
                position: 'absolute',
                top: '-8px',
                left: '50%',
                transform: 'translateX(-50%)',
                background: '#10b981',
                color: 'white',
                padding: '2px 8px',
                borderRadius: '100px',
                fontSize: '9px',
                fontWeight: '700',
                whiteSpace: 'nowrap',
                pointerEvents: 'none'
              }}>
                BEST VALUE
              </div>
            )}
            <div style={{ 
              fontSize: '18px', 
              fontWeight: '700', 
              color: billingPeriod === 'yearly' ? '#059669' : '#64748b',
              lineHeight: '1.2'
            }}>$59</div>
            <div style={{ 
              fontSize: '11px', 
              color: billingPeriod === 'yearly' ? '#059669' : 'var(--text-muted)', 
              fontWeight: '600'
            }}>
              per year {billingPeriod === 'yearly' && <span>(save 45%)</span>}
            </div>
          </button>
        </div>

        {/* Primary CTA - Compact */}
        <button
          data-testid="paywall-upgrade-btn"
          style={{
            width: '100%',
            padding: '14px 20px',
            minHeight: '48px',
            borderRadius: '10px',
            border: 'none',
            background: 'linear-gradient(135deg, #6366f1 0%, #4338ca 100%)',
            color: 'white',
            fontSize: '15px',
            fontWeight: '700',
            cursor: 'pointer',
            marginBottom: '8px',
            transition: 'transform 0.15s ease, box-shadow 0.15s ease',
            boxShadow: '0 4px 12px rgba(99, 102, 241, 0.35)',
            pointerEvents: 'auto'
          }}
          onClick={handleUpgrade}
          onMouseOver={(e) => {
            e.target.style.transform = 'translateY(-1px)';
            e.target.style.boxShadow = '0 6px 16px rgba(99, 102, 241, 0.45)';
          }}
          onMouseOut={(e) => {
            e.target.style.transform = 'translateY(0)';
            e.target.style.boxShadow = '0 4px 12px rgba(99, 102, 241, 0.35)';
          }}
        >
          Upgrade to Advanced
        </button>

        {/* Secondary CTA */}
        <button
          data-testid="paywall-close-btn"
          style={{
            background: 'none',
            border: 'none',
            color: 'var(--text-muted)',
            fontSize: '13px',
            cursor: 'pointer',
            padding: '6px',
            width: '100%',
            pointerEvents: 'auto'
          }}
          onClick={onClose}
        >
          Maybe later
        </button>
      </div>
    </div>
  );
}

// Legacy alias for backwards compatibility
const ProPaywallModal = AdvancedPaywallModal;

// ==================== REPORTS PAYWALL MODAL ====================
// Legacy aliases - all use unified AdvancedPaywallModal
const ReportsPaywallModal = ({ isOpen, onClose, onUpgrade }) => (
  <AdvancedPaywallModal isOpen={isOpen} onClose={onClose} onUpgrade={onUpgrade} featureName="Reports" />
);

const ProfessionalPaywallModal = ({ isOpen, onClose, onUpgrade }) => (
  <AdvancedPaywallModal isOpen={isOpen} onClose={onClose} onUpgrade={onUpgrade} featureName="Export" />
);

// Advanced Feature Lock Component (Personal users only - Pro removed)
function ProFeatureLock({ children, featureName, hasAdvancedAccess, setShowPaywall, setPaywallFeature }) {
  const handleClick = (e) => {
    if (!hasAdvancedAccess) {
      e.preventDefault();
      e.stopPropagation();
      console.log('[ANALYTICS] advanced_feature_clicked', { feature: featureName });
      setPaywallFeature(featureName);
      setShowPaywall(true);
    }
  };

  if (hasAdvancedAccess) return children;

  return (
    <div 
      onClick={handleClick}
      style={{ 
        position: 'relative', 
        cursor: 'pointer',
        opacity: 0.7
      }}
    >
      {children}
      <div style={{
        position: 'absolute',
        top: '8px',
        right: '8px',
        background: 'linear-gradient(135deg, #6366f1 0%, #4338ca 100%)',
        color: 'white',
        padding: '4px 8px',
        borderRadius: '6px',
        fontSize: '11px',
        fontWeight: '600',
        display: 'flex',
        alignItems: 'center',
        gap: '4px'
      }}>
        <span>🔒</span>
        <span>ADVANCED</span>
      </div>
    </div>
  );
}

// ==================== CLIENT (CONNECTED) MODE BANNER ====================
// NOTE: This component is no longer rendered - kept for reference only
// Connection banner has been removed as per requirement that connection is data-sharing only
function ConnectedClientBanner({ professionalName, connectionStatus, switchToName, onSwitchClick }) {
  // Disconnect flow: Show different banners based on status
  if (connectionStatus === 'disconnect_requested') {
    return (
      <div 
        data-testid="disconnect-requested-banner"
        style={{
          background: 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)',
          color: 'white',
          padding: '12px 16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '12px',
          fontSize: '14px'
        }}
      >
        <span style={{ fontSize: '18px' }}>⏳</span>
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontWeight: '600' }}>
            Disconnect requested
          </div>
          <div style={{ fontSize: '12px', opacity: 0.9 }}>
            Waiting for coach approval. You remain connected until approved.
          </div>
        </div>
      </div>
    );
  }
  
  return (
    <div 
      data-testid="connected-client-banner"
      style={{
        background: 'linear-gradient(135deg, #4f46e5 0%, #7c3aed 100%)',
        color: 'white',
        padding: '12px 16px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '12px',
        fontSize: '14px'
      }}
    >
      <span style={{ fontSize: '18px' }}>👤</span>
      <div style={{ textAlign: 'center' }}>
        <div style={{ fontWeight: '600' }}>
          Connected to {professionalName || 'your Professional'}
        </div>
        <div style={{ fontSize: '12px', opacity: 0.9 }}>
          Your coach can review your logs and leave notes.
        </div>
      </div>
      <button
        onClick={onSwitchClick}
        data-testid="switch-professional-btn"
        style={{
          padding: '6px 12px',
          background: 'rgba(255,255,255,0.2)',
          color: 'white',
          border: '1px solid rgba(255,255,255,0.4)',
          borderRadius: '6px',
          fontSize: '12px',
          fontWeight: '500',
          cursor: 'pointer',
          marginLeft: '8px'
        }}
      >
        Switch
      </button>
    </div>
  );
}

// Switch Professional Modal - Client enters invite code to switch to new professional
function SwitchProfessionalModal({ isOpen, onClose, onSwitch, loading, currentProfessionalName }) {
  const [inviteCode, setInviteCode] = useState('');
  const [error, setError] = useState('');
  const [step, setStep] = useState(1); // 1 = enter code, 2 = confirm
  const [confirmChecked, setConfirmChecked] = useState(false);
  
  // Reset state when modal closes
  const handleClose = () => {
    setInviteCode('');
    setError('');
    setStep(1);
    setConfirmChecked(false);
    onClose();
  };
  
  if (!isOpen) return null;
  
  // Step 1: Validate and proceed to Step 2
  const handleContinue = (e) => {
    e.preventDefault();
    setError('');
    if (!inviteCode.trim()) {
      setError('Please enter an invite code');
      return;
    }
    // Move to confirmation step (no API call yet)
    setStep(2);
  };
  
  // Step 2: Actually call the API
  const handleConfirmSwitch = async () => {
    setError('');
    const result = await onSwitch(inviteCode.trim());
    if (result?.error) {
      setError(result.error);
      // Stay on Step 2, keep code
    }
    // On success, parent will close modal
  };
  
  // Go back to Step 1, preserve entered code
  const handleBack = () => {
    setError('');
    setConfirmChecked(false);
    setStep(1);
  };
  
  return (
    <div 
      data-testid="switch-professional-modal"
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        background: 'rgba(0,0,0,0.5)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
        padding: '20px'
      }}
      onClick={handleClose}
    >
      <div 
        style={{
          background: 'var(--bg-card)',
          borderRadius: '12px',
          padding: '24px',
          maxWidth: '420px',
          width: '100%',
          boxShadow: '0 20px 25px -5px rgba(0,0,0,0.1), 0 10px 10px -5px rgba(0,0,0,0.04)'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Step 1: Enter Invite Code */}
        {step === 1 && (
          <>
            <h3 style={{ 
              margin: '0 0 8px', 
              fontSize: '18px', 
              fontWeight: '600',
              color: 'var(--text-primary)'
            }}>
              Switch Professional
            </h3>
            <p style={{ 
              margin: '0 0 16px', 
              fontSize: '14px', 
              color: '#6b7280',
              lineHeight: '1.5'
            }}>
              Enter a new invite code to switch from {currentProfessionalName || 'your current coach'}.
            </p>
            
            <form onSubmit={handleContinue}>
              <input
                type="text"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                placeholder="Enter invite code"
                data-testid="switch-invite-code-input"
                style={{
                  width: '100%',
                  padding: '12px',
                  border: '1px solid #d1d5db',
                  borderRadius: '8px',
                  fontSize: '14px',
                  marginBottom: '12px',
                  boxSizing: 'border-box',
                  textTransform: 'uppercase',
                  letterSpacing: '1px'
                }}
                autoFocus
              />
              
              {error && (
                <div style={{ 
                  color: '#dc2626', 
                  fontSize: '13px', 
                  marginBottom: '12px',
                  padding: '8px 12px',
                  background: '#fef2f2',
                  borderRadius: '6px'
                }}>
                  {error}
                </div>
              )}
              
              <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  onClick={handleClose}
                  data-testid="switch-cancel-btn"
                  style={{
                    padding: '10px 20px',
                    background: 'var(--bg-card)',
                    color: 'var(--text-secondary)',
                    border: '1px solid #d1d5db',
                    borderRadius: '8px',
                    fontSize: '14px',
                    fontWeight: '500',
                    cursor: 'pointer'
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!inviteCode.trim()}
                  data-testid="switch-continue-btn"
                  style={{
                    padding: '10px 20px',
                    background: '#4f46e5',
                    color: 'white',
                    border: 'none',
                    borderRadius: '8px',
                    fontSize: '14px',
                    fontWeight: '500',
                    cursor: !inviteCode.trim() ? 'not-allowed' : 'pointer',
                    opacity: !inviteCode.trim() ? 0.7 : 1
                  }}
                >
                  Continue
                </button>
              </div>
            </form>
          </>
        )}
        
        {/* Step 2: Confirm Switch */}
        {step === 2 && (
          <>
            <h3 style={{ 
              margin: '0 0 12px', 
              fontSize: '18px', 
              fontWeight: '600',
              color: 'var(--text-primary)'
            }}>
              Confirm Switch
            </h3>
            
            <div style={{ 
              fontSize: '14px', 
              color: 'var(--text-secondary)',
              lineHeight: '1.6',
              marginBottom: '16px'
            }}>
              <p style={{ margin: '0 0 8px' }}>
                You are about to switch your professional connection.
              </p>
              <p style={{ margin: '0 0 8px', color: '#6b7280' }}>
                Your history stays in your account.
              </p>
              <p style={{ margin: '0 0 8px', color: '#6b7280' }}>
                Your previous professional will no longer see your new logs after switching.
              </p>
              <p style={{ margin: '0', fontSize: '13px', color: '#9ca3af', fontStyle: 'italic' }}>
                Reconnection requires a new invite code.
              </p>
            </div>
            
            {/* Confirmation Checkbox */}
            <label 
              data-testid="switch-confirm-checkbox-label"
              style={{ 
                display: 'flex', 
                alignItems: 'flex-start', 
                gap: '10px',
                marginBottom: '16px',
                cursor: 'pointer',
                padding: '12px',
                background: 'var(--bg-section)',
                borderRadius: '8px',
                border: '1px solid #e5e7eb'
              }}
            >
              <input
                type="checkbox"
                checked={confirmChecked}
                onChange={(e) => setConfirmChecked(e.target.checked)}
                data-testid="switch-confirm-checkbox"
                style={{
                  width: '18px',
                  height: '18px',
                  marginTop: '2px',
                  cursor: 'pointer',
                  accentColor: '#4f46e5'
                }}
              />
              <span style={{ 
                fontSize: '14px', 
                color: 'var(--text-secondary)',
                lineHeight: '1.4'
              }}>
                I understand this will disconnect my previous professional.
              </span>
            </label>
            
            {error && (
              <div style={{ 
                color: '#dc2626', 
                fontSize: '13px', 
                marginBottom: '12px',
                padding: '8px 12px',
                background: '#fef2f2',
                borderRadius: '6px'
              }}>
                {error}
              </div>
            )}
            
            <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end' }}>
              <button
                type="button"
                onClick={handleBack}
                disabled={loading}
                data-testid="switch-back-btn"
                style={{
                  padding: '10px 20px',
                  background: 'var(--bg-card)',
                  color: 'var(--text-secondary)',
                  border: '1px solid #d1d5db',
                  borderRadius: '8px',
                  fontSize: '14px',
                  fontWeight: '500',
                  cursor: loading ? 'not-allowed' : 'pointer',
                  opacity: loading ? 0.6 : 1
                }}
              >
                Back
              </button>
              <button
                type="button"
                onClick={handleConfirmSwitch}
                disabled={loading || !confirmChecked}
                data-testid="switch-confirm-btn"
                style={{
                  padding: '10px 20px',
                  background: '#dc2626',
                  color: 'white',
                  border: 'none',
                  borderRadius: '8px',
                  fontSize: '14px',
                  fontWeight: '500',
                  cursor: (loading || !confirmChecked) ? 'not-allowed' : 'pointer',
                  opacity: (loading || !confirmChecked) ? 0.7 : 1
                }}
              >
                {loading ? 'Switching...' : 'Confirm Switch'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ==================== AUTO-SAVE TOAST COMPONENT ====================
// Handles mobile positioning with safe-area-inset and keyboard detection
function AutoSaveToast({ saveStatus, onRetry }) {
  const isMobile = typeof window !== 'undefined' && window.innerWidth <= 768;
  
  // Only show toast for saved and error states
  // Validation errors use inline feedback only (no global toast)
  const showSaved = saveStatus === 'saved';
  const showError = saveStatus === 'error';
  const isVisible = showSaved || showError;
  
  // Common toast content styles - compact and polished
  const toastContentStyle = {
    display: 'flex',
    alignItems: 'center',
    padding: '10px 16px',
    background: 'var(--bg-card)',
    borderRadius: '10px',
    fontSize: '13px',
    boxShadow: '0 2px 12px rgba(0,0,0,0.1), 0 1px 4px rgba(0,0,0,0.06)',
  };
  
  // Always render the container (never unmount), toggle visibility via CSS
  return (
    <div 
      data-testid="autosave-toast"
      style={{
        position: 'fixed',
        zIndex: 9999,
        // Smooth transition for show/hide - no re-animation while visible
        opacity: isVisible ? 1 : 0,
        transform: isVisible ? 'translateY(0)' : 'translateY(8px)',
        transition: 'opacity 0.2s ease-out, transform 0.2s ease-out',
        pointerEvents: isVisible ? 'auto' : 'none',
        // Stable positioning - consistent bottom offset
        ...(isMobile ? {
          left: '50%',
          transform: isVisible ? 'translateX(-50%) translateY(0)' : 'translateX(-50%) translateY(8px)',
          bottom: 'calc(env(safe-area-inset-bottom, 0px) + 88px)',
          maxWidth: '92vw',
          width: 'auto',
        } : {
          bottom: '24px',
          right: '24px',
          maxWidth: 'calc(100% - 48px)',
        })
      }}
    >
      {/* Saved toast */}
      {showSaved && (
        <div style={{
          ...toastContentStyle,
          gap: '8px',
          color: '#15803d',
          border: '1px solid rgba(21, 128, 61, 0.2)'
        }}>
          <span style={{ fontSize: '16px' }}>✓</span>
          Saved
        </div>
      )}
      {/* Error toast with retry (network errors only) */}
      {showError && (
        <div style={{
          ...toastContentStyle,
          gap: '12px',
          color: '#dc2626',
          border: '1px solid rgba(220, 38, 38, 0.2)'
        }}>
          <span>Couldn't save</span>
          <button
            type="button"
            onClick={onRetry}
            style={{
              padding: '6px 14px',
              background: '#dc2626',
              color: 'white',
              border: 'none',
              borderRadius: '6px',
              fontSize: '13px',
              fontWeight: '600',
              cursor: 'pointer'
            }}
          >
            Retry
          </button>
        </div>
      )}
    </div>
  );
}

// ==================== DISCONNECT CONFIRMATION MODAL ====================
// Disconnect flow: Modal for client to request disconnect
function DisconnectConfirmModal({ isOpen, onClose, onConfirm, loading }) {
  if (!isOpen) return null;
  
  return (
    <div 
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        background: 'rgba(0,0,0,0.4)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
        padding: '20px'
      }}
      onClick={onClose}
    >
      <div 
        data-testid="disconnect-confirm-modal"
        style={{
          background: 'var(--bg-card)',
          borderRadius: '16px',
          padding: '28px 24px',
          maxWidth: '360px',
          width: '100%',
          textAlign: 'center',
          boxShadow: '0 12px 40px rgba(0,0,0,0.15)'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ fontSize: '40px', marginBottom: '16px' }}>🔗</div>
        
        <h2 style={{
          fontSize: '20px',
          fontWeight: '700',
          color: 'var(--text-primary)',
          marginBottom: '8px'
        }}>
          Disconnect from professional?
        </h2>
        
        <p style={{
          fontSize: '14px',
          color: 'var(--text-secondary)',
          marginBottom: '24px',
          lineHeight: '1.5'
        }}>
          You can reconnect anytime using a new invite code. Your coach will retain read-only access to your data from the connected period.
        </p>
        
        <div style={{ display: 'flex', gap: '12px' }}>
          <button
            onClick={onClose}
            disabled={loading}
            style={{
              flex: 1,
              padding: '12px 16px',
              borderRadius: '8px',
              border: '1px solid #d1d5db',
              background: 'var(--bg-card)',
              color: 'var(--text-secondary)',
              fontSize: '14px',
              fontWeight: '500',
              cursor: 'pointer'
            }}
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            disabled={loading}
            style={{
              flex: 1,
              padding: '12px 16px',
              borderRadius: '8px',
              border: 'none',
              background: '#dc2626',
              color: 'white',
              fontSize: '14px',
              fontWeight: '500',
              cursor: 'pointer',
              opacity: loading ? 0.7 : 1
            }}
          >
            {loading ? 'Disconnecting...' : 'Disconnect'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ==================== LOGOUT CONFIRM MODAL ====================
function LogoutConfirmModal({ isOpen, onClose, onConfirm, loading }) {
  if (!isOpen) return null;
  
  return (
    <div 
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        background: 'rgba(0,0,0,0.4)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
        padding: '20px'
      }}
      onClick={onClose}
    >
      <div 
        data-testid="logout-confirm-modal"
        style={{
          background: 'var(--bg-card)',
          borderRadius: '16px',
          padding: '28px 24px',
          maxWidth: '360px',
          width: '100%',
          textAlign: 'center',
          boxShadow: '0 12px 40px rgba(0,0,0,0.15)'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 style={{
          fontSize: '20px',
          fontWeight: '700',
          color: 'var(--text-primary)',
          marginBottom: '12px'
        }}>
          Log out?
        </h2>
        
        <p style={{
          fontSize: '14px',
          color: 'var(--text-secondary)',
          marginBottom: '24px',
          lineHeight: '1.5'
        }}>
          Are you sure you want to log out?
        </p>
        
        <div style={{ display: 'flex', gap: '12px' }}>
          <button
            data-testid="logout-cancel-btn"
            onClick={onClose}
            disabled={loading}
            style={{
              flex: 1,
              padding: '12px 16px',
              borderRadius: '8px',
              border: '1px solid #d1d5db',
              background: 'var(--bg-card)',
              color: 'var(--text-secondary)',
              fontSize: '14px',
              fontWeight: '500',
              cursor: loading ? 'not-allowed' : 'pointer',
              opacity: loading ? 0.6 : 1
            }}
          >
            Cancel
          </button>
          <button
            data-testid="logout-confirm-btn"
            onClick={onConfirm}
            disabled={loading}
            style={{
              flex: 1,
              padding: '12px 16px',
              borderRadius: '8px',
              border: 'none',
              background: '#dc2626',
              color: 'white',
              fontSize: '14px',
              fontWeight: '600',
              cursor: loading ? 'not-allowed' : 'pointer',
              opacity: loading ? 0.6 : 1
            }}
          >
            {loading ? 'Logging out...' : 'Log out'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ==================== AUTH CALLBACK (Google OAuth) ====================
function AuthCallback({ setToken, setUser, setCurrentView }) {
  const hasProcessed = useRef(false);

  useEffect(() => {
    // Use ref to prevent double processing in StrictMode
    if (hasProcessed.current) return;
    hasProcessed.current = true;

    const processGoogleAuth = async () => {
      try {
        // Extract session_id from URL hash
        const hash = window.location.hash;
        const sessionIdMatch = hash.match(/session_id=([^&]+)/);
        
        if (!sessionIdMatch) {
          console.error('[GOOGLE-AUTH] No session_id in URL');
          toast.error('Authentication failed - no session');
          setCurrentView('login');
          return;
        }

        const sessionId = sessionIdMatch[1];
        console.log('[GOOGLE-AUTH] Processing session_id...');

        // Call backend to process the session
        const response = await fetch(`${API_URL}/api/auth/google/session`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ session_id: sessionId })
        });

        if (!response.ok) {
          const error = await response.json();
          throw new Error(error.detail || 'Authentication failed');
        }

        const data = await response.json();
        console.log('[GOOGLE-AUTH] Success:', data.user.email);

        // Store token and set user
        localStorage.setItem('token', data.token);
        setToken(data.token);
        setUser(data.user);

        // Clear URL hash
        window.history.replaceState(null, '', window.location.pathname);

        // Show success message
        if (data.is_new_user) {
          toast.success('Account created! Welcome to Metrya');
          setCurrentView('onboarding');
        } else {
          toast.success('Welcome back!');
          if (!data.user.profile_completed) {
            setCurrentView('onboarding');
          } else {
            setCurrentView('dashboard');
          }
        }
      } catch (err) {
        console.error('[GOOGLE-AUTH] Error:', err);
        toast.error(err.message || 'Google sign in failed');
        setCurrentView('login');
      }
    };

    processGoogleAuth();
  }, [setToken, setUser, setCurrentView]);

  return (
    <div style={{
      minHeight: '100vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: 'linear-gradient(180deg, #f8fafc 0%, #e2e8f0 100%)'
    }}>
      <div style={{ textAlign: 'center' }}>
        <div className="spinner" style={{ margin: '0 auto 16px' }}></div>
        <p style={{ color: 'var(--text-secondary)' }}>Signing you in...</p>
      </div>
    </div>
  );
}

// ==================== LOGIN VIEW ====================
function LoginView({ setToken, setCurrentView }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotSuccess, setForgotSuccess] = useState(false);

  const handleForgotPassword = async (e) => {
    e.preventDefault();
    setForgotLoading(true);
    
    try {
      const response = await fetch(`${API_URL}/api/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: forgotEmail })
      });
      
      const data = await response.json();
      
      if (response.ok) {
        setForgotSuccess(true);
      } else if (response.status === 429) {
        // Rate limited
        toast.error(data.detail || 'Too many requests. Please try again later.');
      } else {
        // Still show success for security (don't reveal if email exists)
        setForgotSuccess(true);
      }
    } catch (err) {
      console.error('Forgot password error:', err);
      // Show success anyway to prevent email enumeration attacks
      setForgotSuccess(true);
    } finally {
      setForgotLoading(false);
    }
  };

  const closeForgotModal = () => {
    setShowForgotPassword(false);
    setForgotEmail('');
    setForgotSuccess(false);
  };

  const handleGoogleLogin = () => {
    // REMINDER: DO NOT HARDCODE THE URL, OR ADD ANY FALLBACKS OR REDIRECT URLS, THIS BREAKS THE AUTH
    const redirectUrl = window.location.origin + '/auth/callback';
    window.location.href = `https://auth.emergentagent.com/?redirect=${encodeURIComponent(redirectUrl)}`;
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const response = await fetch(`${API_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });

      let data;
      try {
        data = await response.json();
      } catch (parseError) {
        console.error('Failed to parse response:', parseError);
        setError(`Server error (${response.status}). Please try again.`);
        setLoading(false);
        return;
      }

      if (response.ok) {
        localStorage.setItem('token', data.token);
        setToken(data.token);
      } else {
        if (response.status === 403) {
          setError(data.detail + ' Click below to resend.');
        } else {
          setError(data.detail || 'Login failed');
        }
      }
    } catch (err) {
      console.error('Login error:', err);
      setError(`Network error: ${err.message}. Please check your connection.`);
    } finally {
      setLoading(false);
    }
  };

  const handleResendVerification = async () => {
    setError('');
    setLoading(true);
    
    try {
      const response = await fetch(`${API_URL}/api/auth/resend-verification`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email })
      });
      
      let data;
      try {
        data = await response.json();
      } catch (parseError) {
        console.error('Failed to parse response:', parseError);
        setError(`Server error (${response.status}). Please try again.`);
        setLoading(false);
        return;
      }
      
      if (response.ok) {
        setError('✓ ' + data.message);
      } else {
        setError(data.detail || 'Failed to resend verification email');
      }
    } catch (err) {
      console.error('Resend verification error:', err);
      setError(`Network error: ${err.message}. Please check your connection.`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-container">
      <div className="auth-card">
        <div className="auth-header">
          <Brand variant="full" size="auth" centered />
          <p className="auth-subtitle" style={{ marginTop: '24px' }}>AI-Powered Meal Planning</p>
        </div>

        {/* Google Sign In Button */}
        <button
          type="button"
          onClick={handleGoogleLogin}
          style={{
            width: '100%',
            padding: '12px 16px',
            borderRadius: '8px',
            border: '1px solid var(--border-color, #e5e7eb)',
            background: 'var(--bg-card)',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '10px',
            fontSize: '15px',
            fontWeight: '500',
            color: 'var(--text-primary)',
            marginBottom: '20px',
            transition: 'all 0.2s ease'
          }}
          onMouseOver={(e) => e.currentTarget.style.background = '#f9fafb'}
          onMouseOut={(e) => e.currentTarget.style.background = 'white'}
        >
          <svg width="18" height="18" viewBox="0 0 24 24">
            <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
            <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
            <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
            <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
          </svg>
          Continue with Google
        </button>

        {/* Divider */}
        <div style={{ 
          display: 'flex', 
          alignItems: 'center', 
          margin: '20px 0',
          gap: '12px'
        }}>
          <div style={{ flex: 1, height: '1px', background: 'var(--border-color, #e5e7eb)' }} />
          <span style={{ color: 'var(--text-secondary)', fontSize: '13px' }}>or</span>
          <div style={{ flex: 1, height: '1px', background: 'var(--border-color, #e5e7eb)' }} />
        </div>

        <form onSubmit={handleLogin} className="auth-form">
          <div className="form-group">
            <label>Email</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              placeholder="your@email.com"
            />
          </div>

          <div className="form-group">
            <label>Password</label>
            <div style={{ position: 'relative' }}>
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                placeholder="••••••••"
                style={{ paddingRight: '45px' }}
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                style={{
                  position: 'absolute',
                  right: '12px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  padding: '4px',
                  color: 'var(--text-secondary)',
                  fontSize: '18px'
                }}
                title={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? '👁️' : '👁️‍🗨️'}
              </button>
            </div>
            <button
              type="button"
              onClick={() => setShowForgotPassword(true)}
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--brand-primary)',
                fontSize: '13px',
                cursor: 'pointer',
                padding: '8px 0 0 0',
                textDecoration: 'underline'
              }}
            >
              Forgot password?
            </button>
          </div>

          {error && <div className="error-message">{error}</div>}

          <button type="submit" className="btn-primary" disabled={loading}>
            {loading ? 'Signing in...' : 'Sign In'}
          </button>
          
          {error && error.includes('verify your email') && (
            <button 
              type="button" 
              className="btn-secondary" 
              onClick={handleResendVerification}
              disabled={loading}
              style={{marginTop: '10px'}}
            >
              Resend Verification Email
            </button>
          )}
        </form>

        <div className="auth-footer">
          <p>Don't have an account?{' '}
            <button className="link-button" onClick={() => setCurrentView('register')}>
              Sign Up
            </button>
          </p>
        </div>
      </div>

      {/* Forgot Password Modal */}
      {showForgotPassword && (
        <div 
          className="modal-overlay" 
          onClick={closeForgotModal}
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: 'rgba(0,0,0,0.5)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000
          }}
        >
          <div 
            className="modal-content"
            onClick={(e) => e.stopPropagation()}
            style={{
              background: 'var(--bg-card)',
              borderRadius: '16px',
              padding: '32px',
              width: '100%',
              maxWidth: '400px',
              margin: '20px',
              boxShadow: '0 20px 60px rgba(0,0,0,0.2)'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px' }}>
              <h2 style={{ margin: 0, fontSize: '20px', color: 'var(--text-primary)' }}>Reset Password</h2>
              <button
                onClick={closeForgotModal}
                style={{
                  background: 'none',
                  border: 'none',
                  fontSize: '24px',
                  cursor: 'pointer',
                  color: 'var(--text-secondary)',
                  padding: '0'
                }}
              >
                ×
              </button>
            </div>

            {forgotSuccess ? (
              <div style={{ textAlign: 'center', padding: '20px 0' }}>
                <div style={{ fontSize: '48px', marginBottom: '16px' }}>✉️</div>
                <p style={{ color: 'var(--text-primary)', fontSize: '16px', marginBottom: '8px' }}>
                  If that email exists, we sent a reset link.
                </p>
                <p style={{ color: 'var(--text-secondary)', fontSize: '14px' }}>
                  Please check your inbox and spam folder.
                </p>
                <button
                  onClick={closeForgotModal}
                  className="btn-primary"
                  style={{ marginTop: '24px', width: '100%' }}
                >
                  Back to Sign In
                </button>
              </div>
            ) : (
              <form onSubmit={handleForgotPassword}>
                <p style={{ color: 'var(--text-secondary)', fontSize: '14px', marginBottom: '20px' }}>
                  Enter your email address and we'll send you a link to reset your password.
                </p>
                <div className="form-group" style={{ marginBottom: '20px' }}>
                  <label>Email</label>
                  <input
                    type="email"
                    value={forgotEmail}
                    onChange={(e) => setForgotEmail(e.target.value)}
                    required
                    placeholder="your@email.com"
                    autoFocus
                  />
                </div>
                <div style={{ display: 'flex', gap: '12px' }}>
                  <button
                    type="button"
                    onClick={closeForgotModal}
                    className="btn-secondary"
                    style={{ flex: 1 }}
                    disabled={forgotLoading}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn-primary"
                    style={{ flex: 1 }}
                    disabled={forgotLoading}
                  >
                    {forgotLoading ? 'Sending...' : 'Send Reset Link'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ==================== REGISTER VIEW ====================
function RegisterView({ setToken, setCurrentView }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [accountType, setAccountType] = useState('personal'); // 'personal' or 'professional'
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [agreedToTerms, setAgreedToTerms] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // Password validation rules
  const passwordRules = {
    minLength: password.length >= 8,
    hasLetter: /[a-zA-Z]/.test(password),
    hasNumber: /[0-9]/.test(password)
  };
  const allRulesPassed = passwordRules.minLength && passwordRules.hasLetter && passwordRules.hasNumber;
  const passwordsMatch = password === confirmPassword && confirmPassword.length > 0;
  
  // Form is valid when: email filled, password rules pass, passwords match, terms agreed
  const isFormValid = email && allRulesPassed && passwordsMatch && agreedToTerms;

  const handleGoogleSignUp = () => {
    // REMINDER: DO NOT HARDCODE THE URL, OR ADD ANY FALLBACKS OR REDIRECT URLS, THIS BREAKS THE AUTH
    const redirectUrl = window.location.origin + '/auth/callback';
    window.location.href = `https://auth.emergentagent.com/?redirect=${encodeURIComponent(redirectUrl)}`;
  };

  const handleRegister = async (e) => {
    e.preventDefault();
    setError('');
    
    if (!allRulesPassed) {
      setError('Please ensure your password meets all requirements');
      return;
    }
    
    if (!passwordsMatch) {
      setError('Passwords do not match');
      return;
    }
    
    if (!agreedToTerms) {
      setError('Please agree to the Terms & Privacy Policy');
      return;
    }
    
    setLoading(true);

    try {
      // Register the user
      const response = await fetch(`${API_URL}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          name: name || undefined, 
          email, 
          password,
          account_type: accountType
        })
      });

      let data;
      try {
        data = await response.json();
      } catch (parseError) {
        console.error('Failed to parse response:', parseError);
        setError(`Server error (${response.status}). Please try again.`);
        setLoading(false);
        return;
      }

      if (response.ok) {
        // Auto-login after successful registration
        const loginResponse = await fetch(`${API_URL}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password })
        });
        
        if (loginResponse.ok) {
          const loginData = await loginResponse.json();
          localStorage.setItem('token', loginData.token);
          setToken(loginData.token);
          toast.success('Account created! Welcome to Metrya 🎉');
        } else {
          // Fallback: if auto-login fails, redirect to login
          toast.success('Account created! Please sign in.');
          setCurrentView('login');
        }
      } else {
        setError(data.detail || 'Registration failed');
      }
    } catch (err) {
      console.error('Registration error:', err);
      setError(`Network error: ${err.message}. Please check your connection.`);
    } finally {
      setLoading(false);
    }
  };

  const PasswordRuleIndicator = ({ passed, label }) => (
    <div style={{ 
      display: 'flex', 
      alignItems: 'center', 
      gap: '6px',
      fontSize: '12px',
      color: passed ? 'var(--success-color, #22c55e)' : 'var(--text-secondary)'
    }}>
      <span style={{ fontSize: '10px' }}>{passed ? '✓' : '○'}</span>
      <span>{label}</span>
    </div>
  );

  return (
    <div className="auth-container">
      <div className="auth-card">
        <div className="auth-header">
          <Brand variant="full" size="auth" centered />
          <p className="auth-subtitle" style={{ marginTop: '24px' }}>Create your account</p>
        </div>

        {/* Google Sign Up Button */}
        <button
          type="button"
          onClick={handleGoogleSignUp}
          style={{
            width: '100%',
            padding: '12px 16px',
            borderRadius: '8px',
            border: '1px solid var(--border-color, #e5e7eb)',
            background: 'var(--bg-card)',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '10px',
            fontSize: '15px',
            fontWeight: '500',
            color: 'var(--text-primary)',
            marginBottom: '20px',
            transition: 'all 0.2s ease'
          }}
          onMouseOver={(e) => e.currentTarget.style.background = '#f9fafb'}
          onMouseOut={(e) => e.currentTarget.style.background = 'white'}
        >
          <svg width="18" height="18" viewBox="0 0 24 24">
            <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
            <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
            <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
            <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
          </svg>
          Continue with Google
        </button>

        {/* Account Type Toggle */}
        <div style={{ marginBottom: '20px' }}>
          <label style={{ display: 'block', marginBottom: '8px', fontSize: '13px', fontWeight: '500', color: 'var(--text-primary)' }}>
            Account Type
          </label>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              data-testid="account-type-personal"
              onClick={() => setAccountType('personal')}
              style={{
                flex: 1,
                padding: '12px 16px',
                borderRadius: '8px',
                border: accountType === 'personal' ? '2px solid var(--brand-primary)' : '1px solid var(--border-color, #e5e7eb)',
                background: accountType === 'personal' ? 'rgba(79, 70, 229, 0.05)' : 'white',
                cursor: 'pointer',
                transition: 'all 0.2s'
              }}
            >
              <div style={{ fontWeight: '500', color: accountType === 'personal' ? 'var(--brand-primary)' : 'var(--text-primary)' }}>
                👤 Personal
              </div>
              <div style={{ fontSize: '11px', color: 'var(--text-secondary)', marginTop: '4px' }}>
                Track your nutrition
              </div>
            </button>
            <button
              type="button"
              data-testid="account-type-professional"
              onClick={() => setAccountType('professional')}
              style={{
                flex: 1,
                padding: '12px 16px',
                borderRadius: '8px',
                border: accountType === 'professional' ? '2px solid #7c3aed' : '1px solid var(--border-color, #e5e7eb)',
                background: accountType === 'professional' ? 'rgba(124, 58, 237, 0.05)' : 'white',
                cursor: 'pointer',
                transition: 'all 0.2s'
              }}
            >
              <div style={{ fontWeight: '500', color: accountType === 'professional' ? '#7c3aed' : 'var(--text-primary)' }}>
                🩺 Professional
              </div>
              <div style={{ fontSize: '11px', color: 'var(--text-secondary)', marginTop: '4px' }}>
                Manage clients
              </div>
            </button>
          </div>
        </div>

        {/* Divider */}
        <div style={{ 
          display: 'flex', 
          alignItems: 'center', 
          margin: '20px 0',
          gap: '12px'
        }}>
          <div style={{ flex: 1, height: '1px', background: 'var(--border-color, #e5e7eb)' }} />
          <span style={{ color: 'var(--text-secondary)', fontSize: '13px' }}>or</span>
          <div style={{ flex: 1, height: '1px', background: 'var(--border-color, #e5e7eb)' }} />
        </div>

        <form onSubmit={handleRegister} className="auth-form">
          {/* Full Name - Optional */}
          <div className="form-group">
            <label>Full Name <span style={{ color: 'var(--text-secondary)', fontWeight: 'normal', fontSize: '12px' }}>(optional)</span></label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="John Doe"
            />
          </div>

          {/* Email */}
          <div className="form-group">
            <label>Email</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              placeholder="your@email.com"
            />
          </div>

          {/* Password with toggle */}
          <div className="form-group">
            <label>Password</label>
            <div style={{ position: 'relative' }}>
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                placeholder="••••••••"
                style={{ paddingRight: '45px' }}
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                style={{
                  position: 'absolute',
                  right: '12px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  padding: '4px',
                  color: 'var(--text-secondary)',
                  fontSize: '18px'
                }}
                title={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? '👁️' : '👁️‍🗨️'}
              </button>
            </div>
            
            {/* Password Rules Indicators */}
            {password.length > 0 && (
              <div style={{ 
                marginTop: '8px', 
                display: 'flex', 
                flexDirection: 'column',
                gap: '4px'
              }}>
                <PasswordRuleIndicator passed={passwordRules.minLength} label="Minimum 8 characters" />
                <PasswordRuleIndicator passed={passwordRules.hasLetter} label="At least 1 letter" />
                <PasswordRuleIndicator passed={passwordRules.hasNumber} label="At least 1 number" />
              </div>
            )}
          </div>

          {/* Confirm Password with toggle */}
          <div className="form-group">
            <label>Confirm Password</label>
            <div style={{ position: 'relative' }}>
              <input
                type={showConfirmPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                placeholder="••••••••"
                style={{ 
                  paddingRight: '45px',
                  borderColor: confirmPassword && !passwordsMatch ? 'var(--error-color, #ef4444)' : undefined
                }}
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                style={{
                  position: 'absolute',
                  right: '12px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  padding: '4px',
                  color: 'var(--text-secondary)',
                  fontSize: '18px'
                }}
                title={showConfirmPassword ? 'Hide password' : 'Show password'}
              >
                {showConfirmPassword ? '👁️' : '👁️‍🗨️'}
              </button>
            </div>
            
            {/* Password match indicator */}
            {confirmPassword && !passwordsMatch && (
              <p style={{ 
                color: 'var(--error-color, #ef4444)', 
                fontSize: '12px', 
                marginTop: '6px',
                margin: '6px 0 0 0'
              }}>
                Passwords do not match
              </p>
            )}
            {confirmPassword && passwordsMatch && (
              <p style={{ 
                color: 'var(--success-color, #22c55e)', 
                fontSize: '12px', 
                marginTop: '6px',
                margin: '6px 0 0 0'
              }}>
                ✓ Passwords match
              </p>
            )}
          </div>

          {/* Terms & Privacy Checkbox */}
          <div style={{ 
            display: 'flex', 
            alignItems: 'flex-start', 
            gap: '10px',
            marginBottom: '16px'
          }}>
            <input
              type="checkbox"
              id="terms"
              checked={agreedToTerms}
              onChange={(e) => setAgreedToTerms(e.target.checked)}
              style={{ 
                marginTop: '2px',
                width: '16px',
                height: '16px',
                cursor: 'pointer'
              }}
            />
            <label 
              htmlFor="terms" 
              style={{ 
                fontSize: '13px', 
                color: 'var(--text-secondary)',
                cursor: 'pointer',
                lineHeight: '1.4'
              }}
            >
              I agree to the{' '}
              <a href="#" style={{ color: 'var(--brand-primary)' }} onClick={(e) => { e.preventDefault(); toast.info('Terms of Service - Coming soon'); }}>
                Terms of Service
              </a>
              {' '}&{' '}
              <a href="#" style={{ color: 'var(--brand-primary)' }} onClick={(e) => { e.preventDefault(); toast.info('Privacy Policy - Coming soon'); }}>
                Privacy Policy
              </a>
            </label>
          </div>

          {error && <div className="error-message">{error}</div>}

          <button 
            type="submit" 
            className="btn-primary" 
            disabled={loading || !isFormValid}
            style={{
              opacity: (!isFormValid && !loading) ? 0.6 : 1,
              cursor: (!isFormValid && !loading) ? 'not-allowed' : 'pointer'
            }}
          >
            {loading ? 'Creating account...' : 'Sign Up'}
          </button>
        </form>

        <div className="auth-footer">
          <p>Already have an account?{' '}
            <button className="link-button" onClick={() => setCurrentView('login')}>
              Sign In
            </button>
          </p>
        </div>
      </div>
    </div>
  );
}

// ==================== EMAIL VERIFICATION VIEW ====================
function EmailVerificationView({ setCurrentView }) {
  const [status, setStatus] = useState('verifying'); // verifying, success, error
  const [message, setMessage] = useState('');

  useEffect(() => {
    const verifyEmail = async () => {
      const params = new URLSearchParams(window.location.search);
      const token = params.get('token');
      const email = params.get('email');

      if (!token || !email) {
        setStatus('error');
        setMessage('Invalid verification link.');
        return;
      }

      try {
        const response = await fetch(`${API_URL}/api/auth/verify-email`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, token })
        });

        let data;
        try {
          data = await response.json();
        } catch (parseError) {
          console.error('Failed to parse response:', parseError);
          setStatus('error');
          setMessage(`Server error (${response.status}). Please try again.`);
          return;
        }

        if (response.ok) {
          setStatus('success');
          setMessage(data.message);
        } else {
          setStatus('error');
          setMessage(data.detail || 'Verification failed');
        }
      } catch (err) {
        console.error('Verification error:', err);
        setStatus('error');
        setMessage(`Network error: ${err.message}. Please check your connection.`);
      }
    };

    verifyEmail();
  }, []);

  return (
    <div className="auth-container">
      <div className="auth-card">
        <div className="auth-header">
          <Brand variant="full" size="auth" centered />
          <p className="auth-subtitle" style={{ marginTop: '24px' }}>Email Verification</p>
        </div>

        <div style={{textAlign: 'center', padding: '30px 20px'}}>
          {status === 'verifying' && (
            <>
              <div className="spinner" style={{margin: '0 auto 20px'}}></div>
              <p>Verifying your email...</p>
            </>
          )}

          {status === 'success' && (
            <>
              <div style={{fontSize: '48px', marginBottom: '20px'}}>✅</div>
              <h3 style={{color: '#0F3D5E', marginBottom: '10px'}}>Email Verified!</h3>
              <p style={{color: '#666', marginBottom: '25px'}}>{message}</p>
              <button 
                className="btn-primary"
                onClick={() => setCurrentView('login')}
              >
                Continue to Login
              </button>
            </>
          )}

          {status === 'error' && (
            <>
              <div style={{fontSize: '48px', marginBottom: '20px'}}>❌</div>
              <h3 style={{color: '#ef4444', marginBottom: '10px'}}>Verification Failed</h3>
              <p style={{color: '#666', marginBottom: '25px'}}>{message}</p>
              <button 
                className="btn-secondary"
                onClick={() => setCurrentView('login')}
              >
                Back to Login
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ==================== RESET PASSWORD VIEW ====================
function ResetPasswordView({ setCurrentView }) {
  const [status, setStatus] = useState('form'); // form, loading, success, error
  const [message, setMessage] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Password validation rules (same as registration)
  const passwordRules = {
    minLength: password.length >= 8,
    hasLetter: /[a-zA-Z]/.test(password),
    hasNumber: /[0-9]/.test(password)
  };
  const allRulesPassed = passwordRules.minLength && passwordRules.hasLetter && passwordRules.hasNumber;
  const passwordsMatch = password === confirmPassword && confirmPassword.length > 0;
  const isFormValid = allRulesPassed && passwordsMatch;

  // Get token and email from URL
  const params = new URLSearchParams(window.location.search);
  const token = params.get('token');
  const email = params.get('email');

  const handleResetPassword = async (e) => {
    e.preventDefault();
    
    if (!token || !email) {
      setStatus('error');
      setMessage('Invalid reset link. Please request a new password reset.');
      return;
    }

    if (!allRulesPassed) {
      setMessage('Please ensure your password meets all requirements');
      return;
    }

    if (!passwordsMatch) {
      setMessage('Passwords do not match');
      return;
    }

    setStatus('loading');
    setMessage('');

    try {
      const response = await fetch(`${API_URL}/api/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          token,
          new_password: password
        })
      });

      const data = await response.json();

      if (response.ok) {
        setStatus('success');
        setMessage(data.message || 'Password has been reset successfully!');
        // Clear URL params
        window.history.replaceState(null, '', '/');
      } else {
        setStatus('error');
        setMessage(data.detail || 'Failed to reset password. Please try again.');
      }
    } catch (err) {
      console.error('Reset password error:', err);
      setStatus('error');
      setMessage('Network error. Please check your connection and try again.');
    }
  };

  const PasswordRuleIndicator = ({ passed, label }) => (
    <div style={{ 
      display: 'flex', 
      alignItems: 'center', 
      gap: '6px',
      fontSize: '12px',
      color: passed ? 'var(--success-color, #22c55e)' : 'var(--text-secondary)'
    }}>
      <span style={{ fontSize: '10px' }}>{passed ? '✓' : '○'}</span>
      <span>{label}</span>
    </div>
  );

  // Show error if no token or email in URL
  if (!token || !email) {
    return (
      <div className="auth-container">
        <div className="auth-card">
          <div className="auth-header">
            <Brand variant="full" size="auth" centered />
            <p className="auth-subtitle" style={{ marginTop: '24px' }}>Reset Password</p>
          </div>
          <div style={{textAlign: 'center', padding: '30px 20px'}}>
            <div style={{fontSize: '48px', marginBottom: '20px'}}>❌</div>
            <h3 style={{color: '#ef4444', marginBottom: '10px'}}>Invalid Reset Link</h3>
            <p style={{color: '#666', marginBottom: '25px'}}>
              This password reset link is invalid or has been used. Please request a new one.
            </p>
            <button 
              className="btn-primary"
              onClick={() => {
                window.history.replaceState(null, '', '/');
                setCurrentView('login');
              }}
            >
              Back to Login
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-container">
      <div className="auth-card">
        <div className="auth-header">
          <Brand variant="full" size="auth" centered />
          <p className="auth-subtitle" style={{ marginTop: '24px' }}>Reset Password</p>
        </div>

        <div style={{textAlign: 'center', padding: '20px'}}>
          {status === 'loading' && (
            <>
              <div className="spinner" style={{margin: '0 auto 20px'}}></div>
              <p>Resetting your password...</p>
            </>
          )}

          {status === 'success' && (
            <>
              <div style={{fontSize: '48px', marginBottom: '20px'}}>✅</div>
              <h3 style={{color: '#0F3D5E', marginBottom: '10px'}}>Password Reset!</h3>
              <p style={{color: '#666', marginBottom: '25px'}}>{message}</p>
              <button 
                className="btn-primary"
                onClick={() => setCurrentView('login')}
              >
                Sign In
              </button>
            </>
          )}

          {status === 'error' && (
            <>
              <div style={{fontSize: '48px', marginBottom: '20px'}}>❌</div>
              <h3 style={{color: '#ef4444', marginBottom: '10px'}}>Reset Failed</h3>
              <p style={{color: '#666', marginBottom: '25px'}}>{message}</p>
              <button 
                className="btn-primary"
                onClick={() => {
                  window.history.replaceState(null, '', '/');
                  setCurrentView('login');
                }}
              >
                Back to Login
              </button>
            </>
          )}

          {status === 'form' && (
            <form onSubmit={handleResetPassword} style={{textAlign: 'left'}}>
              <p style={{color: 'var(--text-secondary)', fontSize: '14px', marginBottom: '20px', textAlign: 'center'}}>
                Enter your new password for <strong>{email}</strong>
              </p>

              {/* New Password */}
              <div className="form-group">
                <label>New Password</label>
                <div style={{ position: 'relative' }}>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    placeholder="••••••••"
                    style={{ paddingRight: '45px' }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    style={{
                      position: 'absolute',
                      right: '12px',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      background: 'none',
                      border: 'none',
                      cursor: 'pointer',
                      padding: '4px',
                      color: 'var(--text-secondary)',
                      fontSize: '18px'
                    }}
                  >
                    {showPassword ? '👁️' : '👁️‍🗨️'}
                  </button>
                </div>
                
                {/* Password Rules Indicators */}
                {password.length > 0 && (
                  <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <PasswordRuleIndicator passed={passwordRules.minLength} label="Minimum 8 characters" />
                    <PasswordRuleIndicator passed={passwordRules.hasLetter} label="At least 1 letter" />
                    <PasswordRuleIndicator passed={passwordRules.hasNumber} label="At least 1 number" />
                  </div>
                )}
              </div>

              {/* Confirm Password */}
              <div className="form-group">
                <label>Confirm New Password</label>
                <div style={{ position: 'relative' }}>
                  <input
                    type={showConfirmPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                    placeholder="••••••••"
                    style={{ 
                      paddingRight: '45px',
                      borderColor: confirmPassword && !passwordsMatch ? 'var(--error-color, #ef4444)' : undefined
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    style={{
                      position: 'absolute',
                      right: '12px',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      background: 'none',
                      border: 'none',
                      cursor: 'pointer',
                      padding: '4px',
                      color: 'var(--text-secondary)',
                      fontSize: '18px'
                    }}
                  >
                    {showConfirmPassword ? '👁️' : '👁️‍🗨️'}
                  </button>
                </div>
                
                {/* Password match indicator */}
                {confirmPassword && !passwordsMatch && (
                  <p style={{ color: 'var(--error-color, #ef4444)', fontSize: '12px', margin: '6px 0 0 0' }}>
                    Passwords do not match
                  </p>
                )}
                {confirmPassword && passwordsMatch && (
                  <p style={{ color: 'var(--success-color, #22c55e)', fontSize: '12px', margin: '6px 0 0 0' }}>
                    ✓ Passwords match
                  </p>
                )}
              </div>

              {message && !['success', 'error'].includes(status) && (
                <div className="error-message">{message}</div>
              )}

              <button 
                type="submit" 
                className="btn-primary" 
                disabled={!isFormValid}
                style={{
                  width: '100%',
                  marginTop: '16px',
                  opacity: !isFormValid ? 0.6 : 1,
                  cursor: !isFormValid ? 'not-allowed' : 'pointer'
                }}
              >
                Reset Password
              </button>

              <button
                type="button"
                onClick={() => {
                  window.history.replaceState(null, '', '/');
                  setCurrentView('login');
                }}
                style={{
                  width: '100%',
                  marginTop: '12px',
                  background: 'none',
                  border: 'none',
                  color: 'var(--text-secondary)',
                  cursor: 'pointer',
                  fontSize: '14px',
                  padding: '8px'
                }}
              >
                Back to Login
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}


// ==================== PROFILE SETUP ====================
function ProfileSetup({ token, setUser, setCurrentView, user }) {
  // Guard: Professionals should never see onboarding
  useEffect(() => {
    if (user?.role === 'professional') {
      setCurrentView('professional-dashboard');
    }
  }, [user, setCurrentView]);

  const [formData, setFormData] = useState({
    weight: '',
    height: '',
    age: '',
    gender: 'male',
    goal: 'maintain',
    activity_level: 'moderate',
    diet_type: 'regular',
    foods_to_avoid: '',
    allergens: '',
    cuisine_preferences: '',
    daily_protein_target: '',
    daily_carb_target: '',
    daily_fat_target: '',
    daily_fiber_target: '',
    daily_sugar_target: 50
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // If professional, don't render anything
  if (user?.role === 'professional') {
    return null;
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    try {
      const profileData = {
        ...formData,
        weight: parseFloat(formData.weight),
        height: parseFloat(formData.height),
        age: parseInt(formData.age),
        foods_to_avoid: formData.foods_to_avoid ? formData.foods_to_avoid.split(',').map(s => s.trim()) : [],
        allergens: formData.allergens ? formData.allergens.split(',').map(s => s.trim()) : [],
        cuisine_preferences: formData.cuisine_preferences ? formData.cuisine_preferences.split(',').map(s => s.trim()) : [],
        daily_protein_target: formData.daily_protein_target ? parseFloat(formData.daily_protein_target) : null,
        daily_carb_target: formData.daily_carb_target ? parseFloat(formData.daily_carb_target) : null,
        daily_fat_target: formData.daily_fat_target ? parseFloat(formData.daily_fat_target) : null,
        daily_fiber_target: formData.daily_fiber_target ? parseFloat(formData.daily_fiber_target) : null,
        daily_sugar_target: formData.daily_sugar_target ? parseInt(formData.daily_sugar_target) : null
      };

      const response = await fetch(`${API_URL}/api/profile`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(profileData)
      });

      const data = await response.json();

      if (response.ok) {
        // Fetch updated user
        const userResponse = await fetch(`${API_URL}/api/auth/me`, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        const userData = await userResponse.json();
        setUser(userData);
        setCurrentView('dashboard');
      } else {
        setError(data.detail || 'Failed to save profile');
      }
    } catch (err) {
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="profile-setup-container">
      <div className="profile-setup-card">
        <div className="profile-header">
          <h1 className="heading-2">Complete Your Profile</h1>
          <p className="body-medium">Help us personalize your meal plans</p>
        </div>

        <form onSubmit={handleSubmit} className="profile-form">
          <div className="form-row">
            <div className="form-group">
              <label>Weight (kg)</label>
              <input
                type="number"
                step="0.1"
                value={formData.weight}
                onChange={(e) => setFormData({...formData, weight: e.target.value})}
                required
                placeholder="70"
              />
            </div>

            <div className="form-group">
              <label>Height (cm)</label>
              <input
                type="number"
                step="0.1"
                value={formData.height}
                onChange={(e) => setFormData({...formData, height: e.target.value})}
                required
                placeholder="170"
              />
            </div>

            <div className="form-group">
              <label>Age</label>
              <input
                type="number"
                value={formData.age}
                onChange={(e) => setFormData({...formData, age: e.target.value})}
                required
                placeholder="30"
              />
            </div>
          </div>

          <div className="form-row">
            <div className="form-group">
              <label>Gender</label>
              <select value={formData.gender} onChange={(e) => setFormData({...formData, gender: e.target.value})}>
                <option value="male">Male</option>
                <option value="female">Female</option>
                <option value="other">Other</option>
              </select>
            </div>

            <div className="form-group">
              <label>Goal</label>
              <select value={formData.goal} onChange={(e) => setFormData({...formData, goal: e.target.value})}>
                <option value="lose">Lose Weight</option>
                <option value="maintain">Maintain Weight</option>
                <option value="gain">Gain Weight</option>
              </select>
            </div>
          </div>

          <div className="form-row">
            <div className="form-group">
              <label>Activity Level</label>
              <select value={formData.activity_level} onChange={(e) => setFormData({...formData, activity_level: e.target.value})}>
                <option value="sedentary">Sedentary (little or no exercise)</option>
                <option value="light">Light (exercise 1-3 days/week)</option>
                <option value="moderate">Moderate (exercise 3-5 days/week)</option>
                <option value="active">Active (exercise 6-7 days/week)</option>
                <option value="very_active">Very Active (intense exercise daily)</option>
              </select>
            </div>

            <div className="form-group">
              <label>Diet Type</label>
              <select value={formData.diet_type} onChange={(e) => setFormData({...formData, diet_type: e.target.value})}>
                <option value="regular">Regular</option>
                <option value="high_protein">High Protein</option>
                <option value="low_carb">Low Carb</option>
                <option value="vegetarian">Vegetarian</option>
                <option value="vegan">Vegan</option>
              </select>
            </div>
          </div>

          <div className="form-group">
            <label>Foods to Avoid (comma-separated)</label>
            <input
              type="text"
              value={formData.foods_to_avoid}
              onChange={(e) => setFormData({...formData, foods_to_avoid: e.target.value})}
              placeholder="e.g., seafood, spicy food"
            />
          </div>

          <div className="form-group">
            <label>Cuisine Preferences (comma-separated, optional)</label>
            <input
              type="text"
              value={formData.cuisine_preferences}
              onChange={(e) => setFormData({...formData, cuisine_preferences: e.target.value})}
              placeholder="e.g., Italian, Asian, Mediterranean"
            />
          </div>

          {error && <div className="error-message">{error}</div>}

          <button type="submit" className="btn-primary" disabled={loading}>
            {loading ? 'Saving...' : 'Complete Profile'}
          </button>
        </form>
      </div>
    </div>
  );
}

// ==================== ONBOARDING FLOW ====================
function OnboardingFlow({ token, setUser, setCurrentView, user }) {
  const [step, setStep] = useState(1);
  const [loading, setLoading] = useState(false);
  const [activityError, setActivityError] = useState('');
  const [unitsSystem, setUnitsSystem] = useState('metric'); // metric | imperial
  const [formData, setFormData] = useState({
    goal: '',
    age: '',
    height: '',      // cm for metric, will store cm always
    heightFt: '',    // feet for imperial
    heightIn: '',    // inches for imperial
    weight: '',      // kg for metric, lb for imperial (converted before save)
    activityLevel: '',
    calorieTarget: null
  });

  // Guard: Professionals should never see onboarding
  useEffect(() => {
    if (user?.role === 'professional') {
      setCurrentView('professional-dashboard');
    }
  }, [user, setCurrentView]);

  // If professional, don't render
  if (user?.role === 'professional') {
    return null;
  }

  // Convert height from ft+in to cm
  const ftInToCm = (ft, inches) => {
    const totalInches = (parseFloat(ft) || 0) * 12 + (parseFloat(inches) || 0);
    return totalInches * 2.54;
  };

  // Convert lb to kg
  const lbToKg = (lb) => parseFloat(lb) / 2.20462262;

  // Get height in cm (handles both metric and imperial)
  const getHeightCm = () => {
    if (unitsSystem === 'imperial') {
      return ftInToCm(formData.heightFt, formData.heightIn);
    }
    return parseFloat(formData.height) || 0;
  };

  // Get weight in kg (handles both metric and imperial)
  const getWeightKg = () => {
    if (unitsSystem === 'imperial') {
      return lbToKg(formData.weight);
    }
    return parseFloat(formData.weight) || 0;
  };

  // Activity level options with multipliers
  const activityOptions = [
    { key: 'sedentary', label: 'Sedentary', desc: 'Little or no exercise', multiplier: 1.2 },
    { key: 'light', label: 'Lightly active', desc: '1-3 days/week', multiplier: 1.375 },
    { key: 'moderate', label: 'Moderately active', desc: '3-5 days/week', multiplier: 1.55 },
    { key: 'very', label: 'Very active', desc: '6-7 days/week', multiplier: 1.725 },
    { key: 'athlete', label: 'Athlete', desc: 'Hard training + physical job', multiplier: 1.9 }
  ];

  // Step 2: Goal selection - auto-proceed on selection
  const handleGoalSelect = (goal) => {
    setFormData(prev => ({ ...prev, goal }));
    setStep(3);
  };

  // Step 3: Body basics -> proceed to Activity Level
  const handleBodyBasicsContinue = () => {
    // Validate based on units system
    if (unitsSystem === 'imperial') {
      if (!formData.age || !formData.heightFt || !formData.weight) {
        toast.error('Please fill in all fields');
        return;
      }
    } else {
      if (!formData.age || !formData.height || !formData.weight) {
        toast.error('Please fill in all fields');
        return;
      }
    }
    setStep(4); // Go to Activity Level step
  };

  // Step 4: Activity Level -> Calculate TDEE and show calories
  const handleActivityContinue = async () => {
    if (!formData.activityLevel) {
      setActivityError('Please select your activity level.');
      return;
    }
    setActivityError('');
    
    // Convert to metric before calculations
    const heightCm = getHeightCm();
    const weightKg = getWeightKg();
    
    setLoading(true);
    try {
      // Calculate calorie target server-side with activity level (always metric)
      const response = await fetch(`${API_URL}/api/onboarding/calculate-target`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          age: parseInt(formData.age),
          height: heightCm,  // Always cm
          weight: weightKg,  // Always kg
          goal: formData.goal,
          gender: 'male',
          activity_level: formData.activityLevel
        })
      });
      
      if (response.ok) {
        const data = await response.json();
        setFormData(prev => ({ ...prev, calorieTarget: data.calorie_target }));
        setStep(5);
      } else {
        // Fallback calculation if endpoint fails (using metric values)
        const bmr = 10 * weightKg + 6.25 * heightCm - 5 * formData.age + 5;
        const activity = activityOptions.find(a => a.key === formData.activityLevel);
        const tdee = bmr * (activity?.multiplier || 1.55);
        let target = Math.round(tdee);
        if (formData.goal === 'lose') target -= 500;
        if (formData.goal === 'gain') target += 300;
        setFormData(prev => ({ ...prev, calorieTarget: target }));
        setStep(5);
      }
    } catch (err) {
      // Fallback calculation with selected activity level (using metric values)
      const bmr = 10 * weightKg + 6.25 * heightCm - 5 * formData.age + 5;
      const activity = activityOptions.find(a => a.key === formData.activityLevel);
      const tdee = bmr * (activity?.multiplier || 1.55);
      let target = Math.round(tdee);
      if (formData.goal === 'lose') target -= 500;
      if (formData.goal === 'gain') target += 300;
      setFormData(prev => ({ ...prev, calorieTarget: target }));
      setStep(5);
    } finally {
      setLoading(false);
    }
  };

  // Step 5: Complete onboarding
  const handleCompleteOnboarding = async () => {
    setLoading(true);
    
    // Convert to metric before saving (backend always stores metric)
    const heightCm = getHeightCm();
    const weightKg = getWeightKg();
    
    try {
      const profileData = {
        age: parseInt(formData.age),
        height: heightCm,   // Always cm
        weight: weightKg,   // Always kg
        goal: formData.goal,
        gender: 'male',
        activity_level: formData.activityLevel,
        diet_type: 'regular',
        foods_to_avoid: [],
        allergens: [],
        cuisine_preferences: [],
        daily_protein_target: null,
        daily_carb_target: null,
        daily_fat_target: null,
        daily_fiber_target: null,
        daily_sugar_target: null,
        units_system: unitsSystem  // Save user's unit preference
      };

      const response = await fetch(`${API_URL}/api/profile`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(profileData)
      });

      if (response.ok) {
        // Fetch updated user
        const userResponse = await fetch(`${API_URL}/api/auth/me`, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        const userData = await userResponse.json();
        setUser(userData);
        
        // Store onboarding flag and first food hint
        localStorage.setItem('showFirstFoodHint', 'true');
        
        // Go directly to Diary
        setCurrentView('diary');
      } else {
        toast.error('Failed to save profile');
      }
    } catch (err) {
      toast.error('Network error');
    } finally {
      setLoading(false);
    }
  };

  // Shared styles
  const containerStyle = {
    minHeight: '100vh',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '24px',
    background: 'linear-gradient(180deg, #f8fafc 0%, #e2e8f0 100%)'
  };

  const cardStyle = {
    background: 'var(--bg-card)',
    borderRadius: '16px',
    padding: '48px 40px',
    width: '100%',
    maxWidth: '420px',
    boxShadow: '0 4px 24px rgba(0,0,0,0.08)'
  };

  const titleStyle = {
    fontSize: '28px',
    fontWeight: '600',
    color: 'var(--text-primary)',
    marginBottom: '12px',
    textAlign: 'center'
  };

  const subtitleStyle = {
    fontSize: '16px',
    color: 'var(--text-secondary)',
    textAlign: 'center',
    marginBottom: '32px'
  };

  const buttonStyle = {
    width: '100%',
    padding: '16px 24px',
    borderRadius: '12px',
    border: 'none',
    background: 'var(--brand-primary)',
    color: 'white',
    fontSize: '16px',
    fontWeight: '600',
    cursor: 'pointer',
    transition: 'all 0.2s ease'
  };

  // Step 1: Welcome
  if (step === 1) {
    return (
      <div style={containerStyle}>
        <div style={cardStyle}>
          <div style={{ marginBottom: '28px' }}>
            <Brand variant="full" size="auth" centered />
          </div>
          <h1 style={titleStyle}>Welcome to Metrya</h1>
          <p style={subtitleStyle}>Track calories & macros without guessing</p>
          <button 
            style={buttonStyle}
            onClick={() => setStep(2)}
          >
            Get started
          </button>
        </div>
      </div>
    );
  }

  // Step 2: Goal selection
  if (step === 2) {
    const goalCardStyle = (selected) => ({
      padding: '20px 24px',
      borderRadius: '12px',
      border: `2px solid ${selected ? 'var(--brand-primary)' : 'var(--border-color, #e5e7eb)'}`,
      background: selected ? 'rgba(59, 130, 246, 0.05)' : 'white',
      cursor: 'pointer',
      transition: 'all 0.2s ease',
      textAlign: 'left'
    });

    return (
      <div style={containerStyle}>
        <div style={cardStyle}>
          <h1 style={titleStyle}>What's your goal?</h1>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div 
              style={goalCardStyle(formData.goal === 'lose')}
              onClick={() => handleGoalSelect('lose')}
            >
              <div style={{ fontSize: '16px', fontWeight: '500', color: 'var(--text-primary)' }}>Lose weight</div>
              <div style={{ fontSize: '14px', color: 'var(--text-secondary)', marginTop: '4px' }}>Create a calorie deficit</div>
            </div>
            <div 
              style={goalCardStyle(formData.goal === 'maintain')}
              onClick={() => handleGoalSelect('maintain')}
            >
              <div style={{ fontSize: '16px', fontWeight: '500', color: 'var(--text-primary)' }}>Maintain</div>
              <div style={{ fontSize: '14px', color: 'var(--text-secondary)', marginTop: '4px' }}>Stay at your current weight</div>
            </div>
            <div 
              style={goalCardStyle(formData.goal === 'gain')}
              onClick={() => handleGoalSelect('gain')}
            >
              <div style={{ fontSize: '16px', fontWeight: '500', color: 'var(--text-primary)' }}>Gain muscle</div>
              <div style={{ fontSize: '14px', color: 'var(--text-secondary)', marginTop: '4px' }}>Build strength with a surplus</div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Step 3: Body basics
  if (step === 3) {
    const inputStyle = {
      width: '100%',
      padding: '16px',
      borderRadius: '12px',
      border: '1px solid var(--border-color, #e5e7eb)',
      fontSize: '16px',
      boxSizing: 'border-box'
    };

    const labelStyle = {
      display: 'block',
      fontSize: '14px',
      fontWeight: '500',
      color: 'var(--text-primary)',
      marginBottom: '8px'
    };

    const unitButtonStyle = (isSelected) => ({
      flex: 1,
      padding: '12px 16px',
      borderRadius: '8px',
      border: isSelected ? '2px solid var(--brand-primary, #3b82f6)' : '1px solid var(--border-color, #e5e7eb)',
      background: isSelected ? 'var(--brand-primary, #3b82f6)' : 'white',
      color: isSelected ? 'white' : 'var(--text-primary)',
      cursor: 'pointer',
      fontWeight: isSelected ? '600' : '400',
      fontSize: '14px',
      transition: 'all 0.2s ease'
    });

    // Validation constants
    const VALIDATION = {
      age: { min: 13, max: 100 },
      height: { min: 120, max: 230 },  // cm
      heightFt: { min: 3, max: 7 },    // feet
      heightIn: { min: 0, max: 11 },   // inches
      weight: { min: 35, max: 300 },   // kg
      weightLb: { min: 77, max: 660 }  // lb
    };

    // Validation helper functions
    const validateAge = (val) => {
      const num = parseInt(val);
      if (!val || isNaN(num)) return 'Age is required';
      if (num < VALIDATION.age.min) return `Age must be at least ${VALIDATION.age.min}`;
      if (num > VALIDATION.age.max) return `Age must be at most ${VALIDATION.age.max}`;
      return '';
    };

    const validateHeight = (val) => {
      const num = parseFloat(val);
      if (!val || isNaN(num)) return 'Height is required';
      if (num < VALIDATION.height.min) return `Height must be at least ${VALIDATION.height.min} cm`;
      if (num > VALIDATION.height.max) return `Height must be at most ${VALIDATION.height.max} cm`;
      return '';
    };

    const validateHeightImperial = (ft, inches) => {
      const numFt = parseInt(ft);
      const numIn = parseFloat(inches) || 0;
      if (!ft || isNaN(numFt)) return 'Height (feet) is required';
      if (numFt < VALIDATION.heightFt.min || numFt > VALIDATION.heightFt.max) return `Height must be between ${VALIDATION.heightFt.min}-${VALIDATION.heightFt.max} feet`;
      if (numIn < 0 || numIn > 11) return 'Inches must be 0-11';
      const totalCm = (numFt * 30.48) + (numIn * 2.54);
      if (totalCm < VALIDATION.height.min || totalCm > VALIDATION.height.max) return 'Height is outside valid range';
      return '';
    };

    const validateWeight = (val, isImperial) => {
      const num = parseFloat(val);
      if (!val || isNaN(num)) return 'Weight is required';
      if (isImperial) {
        if (num < VALIDATION.weightLb.min) return `Weight must be at least ${VALIDATION.weightLb.min} lb`;
        if (num > VALIDATION.weightLb.max) return `Weight must be at most ${VALIDATION.weightLb.max} lb`;
      } else {
        if (num < VALIDATION.weight.min) return `Weight must be at least ${VALIDATION.weight.min} kg`;
        if (num > VALIDATION.weight.max) return `Weight must be at most ${VALIDATION.weight.max} kg`;
      }
      return '';
    };

    // Calculate validation errors
    const ageError = validateAge(formData.age);
    const heightError = unitsSystem === 'imperial' 
      ? validateHeightImperial(formData.heightFt, formData.heightIn)
      : validateHeight(formData.height);
    const weightError = validateWeight(formData.weight, unitsSystem === 'imperial');

    // Validate form based on units - all fields must have values AND pass validation
    const isFormValid = unitsSystem === 'imperial'
      ? formData.age && formData.heightFt && formData.weight && !ageError && !heightError && !weightError
      : formData.age && formData.height && formData.weight && !ageError && !heightError && !weightError;

    // Error message style
    const errorStyle = { color: '#ef4444', fontSize: '12px', marginTop: '4px' };

    return (
      <div style={containerStyle}>
        <div style={cardStyle}>
          <h1 style={titleStyle}>Body basics</h1>
          <p style={subtitleStyle}>We'll use this to calculate your target</p>
          
          {/* Units System Selector - Premium Pill Toggle */}
          <div style={{ marginBottom: '24px' }}>
            <label style={{ ...labelStyle, marginBottom: '12px' }}>Units</label>
            <div style={{ 
              display: 'inline-flex',
              background: '#E0EDEA',
              borderRadius: '12px',
              padding: '4px',
              boxShadow: 'inset 0 1px 2px rgba(0,0,0,0.04)'
            }}>
              <button
                type="button"
                onClick={() => setUnitsSystem('metric')}
                style={{
                  padding: '11px 26px',
                  borderRadius: '10px',
                  border: 'none',
                  background: unitsSystem === 'metric' 
                    ? 'linear-gradient(135deg, #2F8F8B 0%, #6FB1AC 100%)' 
                    : 'transparent',
                  color: unitsSystem === 'metric' ? 'white' : '#6B7280',
                  cursor: 'pointer',
                  fontWeight: '600',
                  fontSize: '14px',
                  transition: 'all 0.3s ease',
                  boxShadow: unitsSystem === 'metric' ? '0 3px 10px rgba(47, 143, 139, 0.3)' : 'none',
                  minWidth: '90px'
                }}
              >
                Metric
              </button>
              <button
                type="button"
                onClick={() => setUnitsSystem('imperial')}
                style={{
                  padding: '11px 26px',
                  borderRadius: '10px',
                  border: 'none',
                  background: unitsSystem === 'imperial' 
                    ? 'linear-gradient(135deg, #2F8F8B 0%, #6FB1AC 100%)' 
                    : 'transparent',
                  color: unitsSystem === 'imperial' ? 'white' : '#6B7280',
                  cursor: 'pointer',
                  fontWeight: '600',
                  fontSize: '14px',
                  transition: 'all 0.3s ease',
                  boxShadow: unitsSystem === 'imperial' ? '0 3px 10px rgba(47, 143, 139, 0.3)' : 'none',
                  minWidth: '90px'
                }}
              >
                Imperial
              </button>
            </div>
            <p style={{ fontSize: '12px', color: '#9CA3AF', marginTop: '10px', marginBottom: 0 }}>
              {unitsSystem === 'metric' ? 'kg, cm, g, ml' : 'lb, ft/in, oz, fl oz'}
            </p>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', marginBottom: '32px' }}>
            {/* Age - same for both */}
            <div>
              <label style={labelStyle}>Age</label>
              <input
                type="number"
                inputMode="numeric"
                min={VALIDATION.age.min}
                max={VALIDATION.age.max}
                step="1"
                value={formData.age}
                onChange={(e) => setFormData(prev => ({ ...prev, age: e.target.value }))}
                placeholder="30"
                style={{...inputStyle, borderColor: formData.age && ageError ? '#ef4444' : undefined}}
              />
              {formData.age && ageError && <p style={errorStyle}>{ageError}</p>}
            </div>

            {/* Height - conditional based on units */}
            {unitsSystem === 'metric' ? (
              <div>
                <label style={labelStyle}>Height (cm)</label>
                <input
                  type="number"
                  inputMode="decimal"
                  min={VALIDATION.height.min}
                  max={VALIDATION.height.max}
                  step="0.1"
                  value={formData.height}
                  onChange={(e) => setFormData(prev => ({ ...prev, height: e.target.value }))}
                  placeholder="170"
                  style={{...inputStyle, borderColor: formData.height && heightError ? '#ef4444' : undefined}}
                />
                {formData.height && heightError && <p style={errorStyle}>{heightError}</p>}
              </div>
            ) : (
              <div>
                <label style={labelStyle}>Height (ft & in)</label>
                <div style={{ display: 'flex', gap: '12px' }}>
                  <div style={{ flex: 1 }}>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={VALIDATION.heightFt.min}
                      max={VALIDATION.heightFt.max}
                      step="1"
                      value={formData.heightFt}
                      onChange={(e) => setFormData(prev => ({ ...prev, heightFt: e.target.value }))}
                      placeholder="5"
                      style={{...inputStyle, borderColor: formData.heightFt && heightError ? '#ef4444' : undefined}}
                    />
                    <span style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '4px', display: 'block' }}>feet</span>
                  </div>
                  <div style={{ flex: 1 }}>
                    <input
                      type="number"
                      inputMode="decimal"
                      min={VALIDATION.heightIn.min}
                      max={VALIDATION.heightIn.max}
                      step="1"
                      value={formData.heightIn}
                      onChange={(e) => setFormData(prev => ({ ...prev, heightIn: e.target.value }))}
                      placeholder="10"
                      style={inputStyle}
                    />
                    <span style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '4px', display: 'block' }}>inches</span>
                  </div>
                </div>
                {formData.heightFt && heightError && <p style={errorStyle}>{heightError}</p>}
              </div>
            )}

            {/* Weight - conditional label and placeholder */}
            <div>
              <label style={labelStyle}>Weight ({unitsSystem === 'imperial' ? 'lb' : 'kg'})</label>
              <input
                type="number"
                inputMode="decimal"
                min={unitsSystem === 'imperial' ? VALIDATION.weightLb.min : VALIDATION.weight.min}
                max={unitsSystem === 'imperial' ? VALIDATION.weightLb.max : VALIDATION.weight.max}
                step="0.1"
                value={formData.weight}
                onChange={(e) => setFormData(prev => ({ ...prev, weight: e.target.value }))}
                placeholder={unitsSystem === 'imperial' ? '154' : '70'}
                style={{...inputStyle, borderColor: formData.weight && weightError ? '#ef4444' : undefined}}
              />
              {formData.weight && weightError && <p style={errorStyle}>{weightError}</p>}
            </div>
          </div>

          <button 
            style={{
              ...buttonStyle,
              opacity: loading || !isFormValid ? 0.6 : 1,
              cursor: loading || !isFormValid ? 'not-allowed' : 'pointer'
            }}
            onClick={handleBodyBasicsContinue}
            disabled={loading || !isFormValid}
          >
            Continue
          </button>
        </div>
      </div>
    );
  }

  // Step 4: Activity Level
  if (step === 4) {
    const activityCardStyle = (selected) => ({
      padding: '16px 20px',
      borderRadius: '12px',
      border: `2px solid ${selected ? 'var(--brand-primary)' : 'var(--border-color, #e5e7eb)'}`,
      background: selected ? 'rgba(59, 130, 246, 0.05)' : 'white',
      cursor: 'pointer',
      transition: 'all 0.2s ease',
      textAlign: 'left'
    });

    return (
      <div style={containerStyle}>
        <div style={cardStyle}>
          <h1 style={titleStyle}>How active are you?</h1>
          <p style={subtitleStyle}>This helps us calculate your daily calorie needs</p>
          
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '24px' }}>
            {activityOptions.map((option) => (
              <div 
                key={option.key}
                style={activityCardStyle(formData.activityLevel === option.key)}
                onClick={() => {
                  setFormData(prev => ({ ...prev, activityLevel: option.key }));
                  setActivityError('');
                }}
              >
                <div style={{ fontSize: '15px', fontWeight: '500', color: 'var(--text-primary)' }}>
                  {option.label}
                </div>
                <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                  {option.desc}
                </div>
              </div>
            ))}
          </div>

          {activityError && (
            <p style={{ 
              color: 'var(--error-color, #ef4444)', 
              fontSize: '14px', 
              textAlign: 'center',
              marginBottom: '16px'
            }}>
              {activityError}
            </p>
          )}

          <button 
            style={{
              ...buttonStyle,
              opacity: loading ? 0.6 : 1
            }}
            onClick={handleActivityContinue}
            disabled={loading}
          >
            {loading ? 'Calculating...' : 'Continue'}
          </button>
        </div>
      </div>
    );
  }

  // Step 5: Calorie target (now computed with activity level)
  if (step === 5) {
    return (
      <div style={containerStyle}>
        <div style={cardStyle}>
          <h1 style={titleStyle}>Your daily calorie target</h1>
          
          <div style={{ 
            textAlign: 'center', 
            padding: '32px 0',
            marginBottom: '16px'
          }}>
            <input
              type="number"
              inputMode="numeric"
              value={formData.calorieTarget || ''}
              onChange={(e) => setFormData(prev => ({ ...prev, calorieTarget: parseInt(e.target.value) || '' }))}
              style={{
                fontSize: '56px',
                fontWeight: '700',
                color: 'var(--brand-primary)',
                border: 'none',
                background: 'transparent',
                textAlign: 'center',
                width: '200px',
                outline: 'none'
              }}
            />
            <div style={{ 
              fontSize: '20px', 
              color: 'var(--text-secondary)',
              marginTop: '4px'
            }}>
              kcal
            </div>
          </div>

          <p style={{ 
            fontSize: '14px', 
            color: 'var(--text-secondary)', 
            textAlign: 'center',
            marginBottom: '32px'
          }}>
            You can change this anytime in settings.
          </p>

          <button 
            style={{
              ...buttonStyle,
              opacity: loading ? 0.6 : 1
            }}
            onClick={handleCompleteOnboarding}
            disabled={loading}
          >
            {loading ? 'Saving...' : 'Continue'}
          </button>
        </div>
      </div>
    );
  }

  return null;
}

// ==================== NAVIGATION ====================
// NOTE: Navigation is identical for ALL personal users regardless of professional connection
// Connection is DATA-SHARING only - subscription plan controls feature access
function Navigation({ currentView, setCurrentView, handleLogout, user, subscription, setShowReportsPaywall, setShowExportPaywall, setPendingReportView }) {
  const [showLogoutModal, setShowLogoutModal] = useState(false);
  const [logoutLoading, setLogoutLoading] = useState(false);
  
  const plan = subscription?.plan || 'free';
  // Use centralized helper for Advanced access check
  const userHasAdvancedAccess = hasAdvancedAccess(plan);
  // Check role for professional account type
  const userIsProfessionalRole = isProfessionalRole(user?.role);
  // Professional has full access
  const isProfessional = userIsProfessionalRole || plan === 'professional';
  
  // Handler for confirmed logout
  const confirmLogout = () => {
    setLogoutLoading(true);
    // Small delay for UX, then perform logout
    setTimeout(() => {
      handleLogout();
      setLogoutLoading(false);
      setShowLogoutModal(false);
    }, 200);
  };
  
  // Handler for report navigation - shows paywall for non-Advanced users
  // NOTE: Professional connection does NOT affect access - only subscription plan matters
  const handleReportClick = (reportView) => {
    document.querySelector('.reports-dropdown > div').style.display = 'none';
    
    // Export requires Advanced plan - show Advanced paywall
    if (reportView === 'export') {
      if (isProfessional || userHasAdvancedAccess) {
        setCurrentView(reportView);
      } else {
        setPendingReportView(reportView);
        setShowExportPaywall(true);
      }
      return;
    }
    // Other reports require Advanced - show paywall
    if (userHasAdvancedAccess || isProfessional) {
      setCurrentView(reportView);
    } else {
      setPendingReportView(reportView);
      setShowReportsPaywall(true);
    }
  };
  
  // Professional role: Show minimal professional-only navigation
  if (userIsProfessionalRole) {
    return (
      <>
        <nav className="nav-header">
          <div className="nav-brand">
            <ResponsiveBrand />
          </div>
          
          <div className="nav-links">
            <button 
              data-testid="nav-professional-dashboard"
              className={`nav-link ${currentView === 'professional-dashboard' ? 'active' : ''}`}
              onClick={() => setCurrentView('professional-dashboard')}
              style={{ 
                display: 'flex', 
                alignItems: 'center', 
                gap: '4px',
                background: currentView === 'professional-dashboard' ? 'rgba(79, 70, 229, 0.1)' : 'transparent',
                color: currentView === 'professional-dashboard' ? '#4f46e5' : 'inherit'
              }}
            >
              👥 Clients
            </button>
          </div>

          <div className="nav-user">
            <span className="user-name">{user?.name}</span>
            <button 
              data-testid="logout-btn"
              className="btn-secondary btn-small" 
              onClick={() => setShowLogoutModal(true)}
            >
              Logout
            </button>
          </div>
        </nav>
        
        <LogoutConfirmModal
          isOpen={showLogoutModal}
          onClose={() => setShowLogoutModal(false)}
          onConfirm={confirmLogout}
          loading={logoutLoading}
        />
      </>
    );
  }
  
  // Personal users: Show full navigation (same for connected and non-connected)
  // NOTE: Connection to professional is DATA-SHARING ONLY - does NOT affect UI/access
  return (
  <>
    <nav className="nav-header">
      <div className="nav-brand">
        <ResponsiveBrand />
      </div>
      
      <div className="nav-links">
        <button 
          className={`nav-link ${currentView === 'dashboard' ? 'active' : ''}`}
          onClick={() => setCurrentView('dashboard')}
        >
          AI Plans
        </button>
        <button 
          className={`nav-link ${currentView === 'diary' ? 'active' : ''}`}
          onClick={() => setCurrentView('diary')}
        >
          Today
        </button>
        <button 
          className={`nav-link ${currentView === 'favorites' ? 'active' : ''}`}
          onClick={() => setCurrentView('favorites')}
        >
          Favorites
        </button>
        
        {/* Reports dropdown - visible to ALL personal users */}
        <div style={{ position: 'relative', display: 'inline-block' }} className="reports-dropdown">
          <button 
            className={`nav-link ${currentView === 'reports' || currentView === 'weekly-reports' || currentView === 'yearly-reports' || currentView === 'daily-reports' || currentView === 'export' ? 'active' : ''}`}
            onClick={(e) => {
              const dropdown = e.currentTarget.nextElementSibling;
              dropdown.style.display = dropdown.style.display === 'block' ? 'none' : 'block';
            }}
          >
            Reports ▾
          </button>
          <div style={{
            display: 'none',
            position: 'absolute',
            top: '100%',
            left: '0',
            backgroundColor: 'white',
            borderRadius: '8px',
            boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
            minWidth: '140px',
            zIndex: 1000,
            overflow: 'hidden'
          }}>
            <button
              onClick={() => handleReportClick('daily-reports')}
              style={{
                display: 'block',
                width: '100%',
                padding: '10px 16px',
                border: 'none',
                backgroundColor: currentView === 'daily-reports' ? 'var(--bg-section)' : 'var(--bg-card)',
                textAlign: 'left',
                cursor: 'pointer',
                fontSize: '14px'
              }}
            >
              Day
            </button>
            <button
              onClick={() => handleReportClick('weekly-reports')}
              style={{
                display: 'block',
                width: '100%',
                padding: '10px 16px',
                border: 'none',
                backgroundColor: currentView === 'weekly-reports' ? 'var(--bg-section)' : 'var(--bg-card)',
                textAlign: 'left',
                cursor: 'pointer',
                fontSize: '14px'
              }}
            >
              Week
            </button>
            <button
              onClick={() => handleReportClick('reports')}
              style={{
                display: 'block',
                width: '100%',
                padding: '10px 16px',
                border: 'none',
                backgroundColor: currentView === 'reports' ? 'var(--bg-section)' : 'var(--bg-card)',
                textAlign: 'left',
                cursor: 'pointer',
                fontSize: '14px'
              }}
            >
              Month
            </button>
            <button
              onClick={() => handleReportClick('yearly-reports')}
              style={{
                display: 'block',
                width: '100%',
                padding: '10px 16px',
                border: 'none',
                backgroundColor: currentView === 'yearly-reports' ? 'var(--bg-section)' : 'var(--bg-card)',
                textAlign: 'left',
                cursor: 'pointer',
                fontSize: '14px'
              }}
            >
              Year
            </button>
            {/* Export Data - visible to ALL users, but Advanced-only access */}
            <div style={{ borderTop: '1px solid var(--border-color)', margin: '4px 0' }} />
            <button
              data-testid="reports-export-data"
              onClick={() => handleReportClick('export')}
              style={{
                display: 'block',
                width: '100%',
                padding: '10px 16px',
                border: 'none',
                backgroundColor: currentView === 'export' ? 'var(--bg-section)' : 'var(--bg-card)',
                textAlign: 'left',
                cursor: 'pointer',
                fontSize: '14px'
              }}
            >
              Export Data
            </button>
          </div>
        </div>
      </div>

      <div className="nav-user">
        <span className="user-name">{user?.name}</span>
        <button 
          className="btn-secondary btn-small" 
          onClick={() => setCurrentView('profile')}
          style={{ marginRight: '8px' }}
        >
          Profile
        </button>
        <button 
          data-testid="logout-btn"
          className="btn-secondary btn-small" 
          onClick={() => setShowLogoutModal(true)}
        >
          Logout
        </button>
      </div>
    </nav>
    
    <LogoutConfirmModal
      isOpen={showLogoutModal}
      onClose={() => setShowLogoutModal(false)}
      onConfirm={confirmLogout}
      loading={logoutLoading}
    />
  </>
  );
}

// ==================== DASHBOARD ====================
// NOTE: Dashboard is identical for ALL personal users regardless of professional connection
// Connection is DATA-SHARING only - subscription plan controls feature access
function Dashboard({ token, user, subscription, setCurrentView, globalFavorites, toggleGlobalFavorite, isFavorited }) {
  const plan = subscription?.plan || 'free';
  // Use centralized helper for Advanced access check
  const userHasAdvancedAccess = hasAdvancedAccess(plan);
  const unitsSystem = user?.units_system || 'metric';
  const [showPaywall, setShowPaywall] = useState(false);
  const [paywallFeature, setPaywallFeature] = useState('');
  const [mealPlan, setMealPlan] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().split('T')[0]);
  const [swappingMeal, setSwappingMeal] = useState(null);
  
  // Food Lookup state
  const [foodQuery, setFoodQuery] = useState('');
  const [queryResult, setQueryResult] = useState(null);
  const [queryLoading, setQueryLoading] = useState(false);
  const [showAutocomplete, setShowAutocomplete] = useState(false);
  const [autocompleteSuggestions, setAutocompleteSuggestions] = useState([]);

  // Auto-Generate Meals state
  const [generatedMeals, setGeneratedMeals] = useState(null);
  const [generatingMeals, setGeneratingMeals] = useState(false);
  const [addingMeals, setAddingMeals] = useState(false);
  
  // Submission state for preventing double-submit
  const [submittingItems, setSubmittingItems] = useState({});
  // Ref for synchronous double-submit check (state updates are async)
  const submittingRef = useRef({});

  useEffect(() => {
    loadMealPlan(selectedDate);
  }, [selectedDate]);

  // Autocomplete filtering - fetch from database API (same as Add Food modal)
  useEffect(() => {
    const fetchAutocomplete = async () => {
      if (foodQuery.trim().length > 1) {
        try {
          const response = await fetch(
            `${API_URL}/api/foods?query=${encodeURIComponent(foodQuery.trim())}&limit=20`,
            { headers: { 'Authorization': `Bearer ${token}` } }
          );
          if (response.ok) {
            const data = await response.json();
            const suggestions = data.map(food => food.name);
            setAutocompleteSuggestions(suggestions);
            setShowAutocomplete(suggestions.length > 0);
          }
        } catch (err) {
          console.error('Autocomplete fetch error:', err);
          setShowAutocomplete(false);
          setAutocompleteSuggestions([]);
        }
      } else {
        setShowAutocomplete(false);
        setAutocompleteSuggestions([]);
      }
    };
    
    // Debounce the API call
    const timeoutId = setTimeout(fetchAutocomplete, 200);
    return () => clearTimeout(timeoutId);
  }, [foodQuery, token]);

  const loadMealPlan = async (date) => {
    try {
      const response = await fetch(`${API_URL}/api/meal-plans/${date}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });

      if (response.ok) {
        const data = await response.json();
        setMealPlan(data);
      } else {
        setMealPlan(null);
      }
    } catch (err) {
      console.error('Error loading meal plan:', err);
    }
  };

  const generateMealPlan = async () => {
    setLoading(true);
    setError('');

    try {
      const response = await fetch(`${API_URL}/api/meal-plans/generate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ 
          date: selectedDate,
          regenerate: mealPlan !== null 
        })
      });

      const data = await response.json();

      if (response.ok) {
        setMealPlan(data);
      } else {
        setError(data.detail || 'Failed to generate meal plan');
      }
    } catch (err) {
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const swapMeal = async (mealType) => {
    setSwappingMeal(mealType);

    try {
      const response = await fetch(`${API_URL}/api/meal-plans/swap`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ 
          meal_plan_id: mealPlan.meal_plan_id,
          meal_type: mealType
        })
      });

      if (response.ok) {
        // Reload meal plan
        await loadMealPlan(selectedDate);
      }
    } catch (err) {
      console.error('Error swapping meal:', err);
    } finally {
      setSwappingMeal(null);
    }
  };

  const addToFavorites = async (mealType) => {
    try {
      const response = await fetch(`${API_URL}/api/favorites/add`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ 
          meal_plan_id: mealPlan.meal_plan_id,
          meal_type: mealType
        })
      });

      if (response.ok) {
        toast.success('Added to favorites!');
      } else {
        const data = await response.json();
        toast.error(data.detail || 'Failed to add to favorites');
      }
    } catch (err) {
      toast.error('Network error');
    }
  };

  const addMealToDiary = async (mealType) => {
    try {
      const response = await fetch(`${API_URL}/api/diary/add-ai-meal`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          meal_plan_id: mealPlan.meal_plan_id,
          meal_type: mealType,
          date: selectedDate
        })
      });

      if (response.ok) {
        toast.success('Meal added to daily!');
      } else {
  let errorData = null;
  let raw = '';

  try {
    raw = await response.text();
    try { errorData = JSON.parse(raw); } catch {}
  } catch {}

  const errorMsg =
  getErrorMessage(errorData) ||
  raw?.trim() ||
  `Request failed (${response.status} ${response.statusText}).`;

  toast.error(errorMsg);
}
    } catch (err) {
      toast.error('Network error. Please check your connection.');
    }
  };

  const handleAutocompleteSelect = (suggestion) => {
    setFoodQuery(suggestion);
    setShowAutocomplete(false);
  };

  const handleFoodQuery = async () => {
    if (!foodQuery.trim()) return;
    
    setShowAutocomplete(false); // Hide autocomplete when submitting
    setQueryLoading(true);
    setQueryResult(null);
    
    try {
      const response = await fetch(`${API_URL}/api/foods/query`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ query: foodQuery })
      });

      if (response.ok) {
        const data = await response.json();
        setQueryResult(data);
      } else {
        // Parse error using raw text first (never throws)
        const { message, code } = await parseApiError(response);
        
        // Handle based on error code
        if (isFreePlanLimit(code)) {
          toast.error(message);
          setCurrentView('pricing');
        } else if (isRateLimit(code)) {
          toast.info('Please wait a moment before trying again.');
        } else if (isDuplicateEntry(code)) {
          toast.info('Already added.');
        } else {
          toast.error(message);
        }
      }
    } catch (err) {
      // Fetch threw - true network error (offline, timeout, DNS failure)
      toast.error('Network error. Please check your connection.');
    } finally {
      setQueryLoading(false);
    }
  };

  const addQueryItemToDiary = async (item, index) => {
    // Use index as unique key for this item
    const itemKey = `${index}`;
    
    // Synchronous check using ref (state updates are async and can't prevent rapid clicks)
    if (submittingRef.current[itemKey]) return;
    
    // Immediately mark as submitting (synchronous)
    submittingRef.current[itemKey] = true;
    setSubmittingItems(prev => ({ ...prev, [itemKey]: true }));
    
    // Generate idempotency key for deduplication
    const clientRequestId = crypto.randomUUID();
    const clientTs = new Date().toISOString();
    
    try {
      // Always use today's date for food lookup entries
      const today = new Date().toISOString().split('T')[0];
      
      const response = await fetch(`${API_URL}/api/diary/entry`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'X-Source': 'quick_lookup'  // Redundant header for reliability
        },
        body: JSON.stringify({
          date: today,
          meal_type: 'snack',
          food_id: item.food_id,
          custom_food_name: item.name,
          grams: item.grams,
          calories: item.calories,
          protein: item.protein,
          carbs: item.carbs,
          fats: item.fats,
          source: 'quick_lookup',  // Always mark as quick_lookup for rate limiting
          client_request_id: clientRequestId,
          client_ts: clientTs
        })
      });

      if (response.ok) {
        const data = await response.json();
        toast.success(`✓ ${item.name} (${UnitConversions.displayFoodAmount(item.grams, unitsSystem)}) added to today's daily!`, {
          duration: 4000
        });
        console.log('Added to daily:', data);
        // Keep submitted state on success (prevents re-adding same item)
      } else {
        // Server responded with error - reset button state
        submittingRef.current[itemKey] = false;
        setSubmittingItems(prev => ({ ...prev, [itemKey]: false }));
        
        // Parse error using raw text first (never throws)
        const { message, code } = await parseApiError(response);
        
        // Handle based on error code
        if (isFreePlanLimit(code)) {
          toast.error(message);
          setCurrentView('pricing');
        } else if (isRateLimit(code)) {
          toast.info('Please wait a moment before trying again.');
        } else if (isDuplicateEntry(code)) {
          toast.info('Already added.');
        } else {
          toast.error(message);
        }
      }
    } catch (err) {
      // Fetch threw - true network error (offline, timeout, DNS failure)
      console.error('Error adding to daily:', err);
      submittingRef.current[itemKey] = false;
      setSubmittingItems(prev => ({ ...prev, [itemKey]: false }));
      toast.error('Network error. Please check your connection.');
    }
  };

  // Use global toggle for food query results
  const toggleFavorite = (item) => {
    toggleGlobalFavorite(item);
  };

  // Use global toggle for generated meal foods
  const addGeneratedFoodToFavorites = (food) => {
    toggleGlobalFavorite(food);
  };

  const generateMealsForRemaining = async () => {
    setGeneratingMeals(true);
    setGeneratedMeals(null);
    
    try {
      const response = await fetch(`${API_URL}/api/meals/generate-for-remaining?date=${selectedDate}`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });

      if (response.ok) {
        const data = await response.json();
        setGeneratedMeals(data);
        toast.success('Generated meals for remaining calories!');
      } else {
        const errorData = await response.json();
        toast.error(errorData.detail || 'Failed to generate meals');
      }
    } catch (err) {
      toast.error('Network error');
    } finally {
      setGeneratingMeals(false);
    }
  };

  const addGeneratedMealsToDiary = async () => {
    if (!generatedMeals) return;
    
    setAddingMeals(true);
    
    try {
      const response = await fetch(`${API_URL}/api/diary/add-generated-meals`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          date: selectedDate,
          meals: generatedMeals.meals
        })
      });

      if (response.ok) {
        toast.success('Added all meals to daily!');
        setGeneratedMeals(null);
      } else {
        let errorData = null;
        try {
          errorData = await response.json();
        } catch {}
        const errorMsg = getErrorMessage(errorData);
        toast.error(errorMsg || 'Request failed. Please try again.');
      }
    } catch (err) {
      toast.error('Network error. Please check your connection.');
    } finally {
      setAddingMeals(false);
    }
  };

  // Add single generated food to Today's diary (reuses handleAddFood logic)
  const addGeneratedFoodToToday = async (food, mealType = 'snack') => {
    // Generate unique key for deduplication tracking
    const itemKey = `food-${food.name}-${food.grams}`;
    
    // Synchronous check using ref (state updates are async)
    if (submittingRef.current[itemKey]) return;
    
    // Immediately mark as submitting (synchronous)
    submittingRef.current[itemKey] = true;
    setSubmittingItems(prev => ({ ...prev, [itemKey]: true }));
    
    // Generate idempotency key
    const clientRequestId = crypto.randomUUID();
    const clientTs = new Date().toISOString();
    
    try {
      const response = await fetch(`${API_URL}/api/diary/entry`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          date: selectedDate,
          meal_type: mealType,
          custom_food_name: food.name,
          grams: food.grams,
          calories: food.calories,
          protein: food.protein,
          carbs: food.carbs,
          fats: food.fats,
          fiber: food.fiber || 0,
          sodium: food.sodium || 0,
          potassium: food.potassium || 0,
          calcium: food.calcium || 0,
          iron: food.iron || 0,
          magnesium: food.magnesium || 0,
          vitamin_c: food.vitamin_c || 0,
          vitamin_d: food.vitamin_d || 0,
          vitamin_b12: food.vitamin_b12 || 0,
          source: 'ai_generated',
          client_request_id: clientRequestId,
          client_ts: clientTs
        })
      });

      if (response.ok) {
        toast.success(`Added ${food.name} to Today!`);
      } else {
        let errorData = null;
        try {
          errorData = await response.json();
        } catch {}
        const errorMsg = getErrorMessage(errorData);
        toast.error(errorMsg || 'Request failed. Please try again.');
      }
    } catch (err) {
      toast.error('Network error. Please check your connection.');
    } finally {
      submittingRef.current[itemKey] = false;
      setSubmittingItems(prev => ({ ...prev, [itemKey]: false }));
    }
  };

  const calorieTarget = user?.profile?.calorie_target || 2000;
  const calorieProgress = mealPlan ? (mealPlan.totals.calories / calorieTarget) * 100 : 0;

  return (
    <div className="dashboard-container">
      <div className="dashboard-header">
        <div>
          <h1 className="heading-1">Your Meal Plan</h1>
          <p className="body-large">AI-powered nutrition tailored for you</p>
        </div>
        
        <div className="date-selector">
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="date-input"
          />
        </div>
      </div>

      <div className="calorie-card">
        <div className="calorie-info">
          <div>
            <h3 className="heading-4">Daily Calorie Target</h3>
            <p className="calorie-target">{calorieTarget} cal</p>
          </div>
        </div>
      </div>

      {/* Food Lookup Section - Access controlled by subscription plan ONLY */}
      <div className="food-lookup-card">
        <h2 className="heading-3">Quick Food Lookup</h2>
        <p className="helper-text">
          {unitsSystem === 'imperial' 
            ? 'Ask: "How many calories in 4oz chicken?" or "2 eggs and 3oz rice"'
            : 'Ask: "How many calories in 120g banana?" or "2 eggs and 100g rice"'}
        </p>
        
        <div className="food-lookup-input-group" style={{position: 'relative'}}>
          <input
            type="text"
            placeholder={unitsSystem === 'imperial' 
              ? "e.g. 2 eggs + 4oz chicken + banana"
              : "e.g. 2 eggs + 100g rice + banana"}
            value={foodQuery}
            onChange={(e) => setFoodQuery(e.target.value)}
            onKeyPress={(e) => {
              if (e.key === 'Enter') {
                handleFoodQuery();
              } else if (e.key === 'Escape') {
                setShowAutocomplete(false);
              }
            }}
            onBlur={() => setTimeout(() => setShowAutocomplete(false), 200)}
            onFocus={() => {
              if (foodQuery.trim().length > 0 && autocompleteSuggestions.length > 0) {
                setShowAutocomplete(true);
              }
            }}
            className="food-lookup-input"
          />
          <button 
            className="food-lookup-calculate-btn"
            onClick={handleFoodQuery}
            disabled={queryLoading || !foodQuery.trim()}
          >
            {queryLoading ? 'Calculating...' : 'Calculate'}
          </button>

          {/* Autocomplete Dropdown */}
          {showAutocomplete && autocompleteSuggestions.length > 0 && (
            <div className="autocomplete-dropdown">
              {autocompleteSuggestions.map((suggestion, index) => (
                <div
                  key={index}
                  className="autocomplete-item"
                  onClick={() => handleAutocompleteSelect(suggestion)}
                >
                  {suggestion}
                </div>
              ))}
            </div>
          )}
        </div>
        <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '6px', marginBottom: 0 }}>
          Tip: You can search multiple foods at once (use + or commas).
        </p>

        {queryResult && (
          <div className="food-lookup-results">
            {queryResult.items.map((item, index) => (
              <div key={index} className="food-lookup-item">
                {item.error ? (
                  <div className="food-lookup-error">
                    <span className="food-name">{item.name}</span>
                    <span className="error-text">{item.error}</span>
                  </div>
                ) : (
                  <>
                    <div className="food-lookup-header">
                      <div>
                        <h4 className="food-result-name">{item.name}</h4>
                        <p className="food-result-amount">{UnitConversions.displayFoodAmount(item.grams, unitsSystem)}</p>
                        {item.note && (
                          <p className="food-result-note" style={{
                            fontSize: '13px',
                            color: '#666',
                            fontStyle: 'italic',
                            marginTop: '4px'
                          }}>
                            Note: {item.note}
                          </p>
                        )}
                      </div>
                      <div style={{display: 'flex', gap: '8px'}}>
                        <button
                          className={`star-button ${isFavorited(item.name) ? 'favorited' : ''}`}
                          onClick={() => toggleFavorite(item)}
                          title={isFavorited(item.name) ? 'Remove from favorites' : 'Add to favorites'}
                        >
                          {isFavorited(item.name) ? '⭐' : '☆'}
                        </button>
                        <button
                          className="btn-secondary btn-small"
                          onClick={(e) => {
                            e.currentTarget.disabled = true;
                            e.currentTarget.textContent = 'Adding...';
                            addQueryItemToDiary(item, index);
                          }}
                          disabled={submittingItems[`${index}`]}
                        >
                          {submittingItems[`${index}`] ? 'Adding...' : 'Add to Daily'}
                        </button>
                      </div>
                    </div>
                    
                    <div className="food-result-macros">
                      <div className="macro-item">
                        <span className="macro-value">{item.calories}</span>
                        <span className="macro-label">calories</span>
                      </div>
                      <div className="macro-item">
                        <span className="macro-value">{item.protein}g</span>
                        <span className="macro-label">protein</span>
                      </div>
                      <div className="macro-item">
                        <span className="macro-value">{item.carbs}g</span>
                        <span className="macro-label">carbs</span>
                      </div>
                      <div className="macro-item">
                        <span className="macro-value">{item.fats}g</span>
                        <span className="macro-label">fats</span>
                      </div>
                      <div className="macro-item">
                        <span className="macro-value">{item.fiber != null ? `${item.fiber}g` : '—'}</span>
                        <span className="macro-label">fiber</span>
                      </div>
                    </div>
                    
                    {(() => {
                      // Parse grams - strip non-numeric chars if it's a string like "130g"
                      const gramsNum = typeof item.grams === 'string' 
                        ? parseFloat(item.grams.replace(/[^0-9.]/g, '')) 
                        : parseFloat(item.grams);
                      
                      // Guard: only show Per 100g if grams > 0
                      if (!gramsNum || gramsNum <= 0) return null;
                      
                      // Compute per 100g values client-side
                      const per100 = {
                        calories: Math.round((item.calories / gramsNum) * 100),
                        protein: Math.round((item.protein / gramsNum) * 100 * 10) / 10,
                        carbs: Math.round((item.carbs / gramsNum) * 100 * 10) / 10,
                        fats: Math.round((item.fats / gramsNum) * 100 * 10) / 10,
                        fiber: item.fiber != null ? Math.round((item.fiber / gramsNum) * 100 * 10) / 10 : null
                      };
                      
                      // Debug log
                      console.log("Per100 debug", { grams: item.grams, gramsNum, totals: {calories: item.calories, protein: item.protein, carbs: item.carbs, fats: item.fats, fiber: item.fiber}, per100 });
                      
                      return (
                        <div className="food-per-100g">
                          <span className="per-100g-label">{UnitConversions.getPerServingLabel(unitsSystem)}:</span>
                          <span>{per100.calories} cal</span>
                          <span>P: {per100.protein}g</span>
                          <span>C: {per100.carbs}g</span>
                          <span>F: {per100.fats}g</span>
                          <span>Fi: {per100.fiber != null ? `${per100.fiber}g` : '—'}</span>
                        </div>
                      );
                    })()}
                  </>
                )}
              </div>
            ))}
            
            {queryResult.items.length > 1 && (
              <div className="food-lookup-totals">
                <h4>Total</h4>
                <div className="totals-row">
                  <span>{queryResult.totals.calories} cal</span>
                  <span>P: {queryResult.totals.protein}g</span>
                  <span>C: {queryResult.totals.carbs}g</span>
                  <span>F: {queryResult.totals.fats}g</span>
                  <span>Fi: {queryResult.totals.fiber != null ? `${queryResult.totals.fiber}g` : '—'}</span>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
      {/* Auto-Generate Meals for Remaining Calories - Access controlled by subscription plan ONLY */}
      <div className="food-lookup-card">
        <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '8px'}}>
          <h2 className="heading-3">Auto-Generate Meals for Remaining Calories</h2>
          {!userHasAdvancedAccess && <span style={{fontSize: '12px', padding: '4px 8px', background: 'var(--brand-light)', color: 'var(--brand-primary)', borderRadius: '4px', fontWeight: '600'}}>ADVANCED</span>}
        </div>
        <p className="body-small" style={{marginBottom: '16px', color: 'var(--text-secondary)'}}>
          Generate 2-3 meals to fill your remaining daily calories using foods from our database
        </p>
        
        {userHasAdvancedAccess ? (
          <button 
            className="btn-primary"
            onClick={generateMealsForRemaining}
            disabled={generatingMeals}
            style={{marginBottom: '16px'}}
          >
            {generatingMeals ? 'Generating Meals...' : 'Generate Meals for Remaining Calories'}
          </button>
        ) : (
          <button 
            className="btn-secondary"
            onClick={() => setCurrentView('pricing')}
            style={{marginBottom: '16px'}}
          >
            Upgrade to Advanced to Unlock
          </button>
        )}

        {generatedMeals && (
          <div className="generated-meals-result">
            <div className="generated-meals-summary">
              <h4>Generated Meals Summary</h4>
              <div className="summary-stats">
                <span>Calories Remaining: {generatedMeals.calories_remaining} cal</span>
                <span>Generated: {generatedMeals.totals.calories} cal</span>
                <span>P: {generatedMeals.totals.protein}g</span>
                <span>C: {generatedMeals.totals.carbs}g</span>
                <span>F: {generatedMeals.totals.fats}g</span>
                <span>Fi: {generatedMeals.totals.fiber != null ? `${generatedMeals.totals.fiber}g` : '—'}</span>
              </div>
            </div>

            <div className="generated-meals-list">
              {generatedMeals.meals.map((meal, mealIndex) => (
                <div key={mealIndex} className="generated-meal-card">
                  <h5>{meal.name}</h5>
                  <div className="meal-totals">
                    <span>{meal.totals.calories} cal</span>
                    <span>P: {meal.totals.protein}g</span>
                    <span>C: {meal.totals.carbs}g</span>
                    <span>F: {meal.totals.fats}g</span>
                    <span>Fi: {meal.totals.fiber != null ? `${meal.totals.fiber}g` : '—'}</span>
                  </div>
                  <div className="meal-foods">
                    {meal.foods.map((food, foodIndex) => (
                      <div key={foodIndex} className="meal-food-item" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span className="food-name" style={{ flex: 1 }}>{food.name}</span>
                        <span className="food-amount">{UnitConversions.displayFoodAmount(food.grams, unitsSystem)}</span>
                        <span className="food-calories">{Math.round(food.calories)} cal</span>
                        <button
                          className="btn-small"
                          onClick={() => addGeneratedFoodToToday(food, meal.name.toLowerCase().includes('breakfast') ? 'breakfast' : meal.name.toLowerCase().includes('lunch') ? 'lunch' : meal.name.toLowerCase().includes('dinner') ? 'dinner' : 'snack')}
                          title="Add to Today"
                          style={{ padding: '4px 8px', fontSize: '12px', background: 'var(--brand-primary)', color: 'white', border: 'none', borderRadius: '4px', cursor: 'pointer' }}
                        >
                          + Today
                        </button>
                        {food.per_100g && (
                          <button
                            className={`icon-button ${isFavorited(food.name) ? 'favorited' : ''}`}
                            onClick={() => addGeneratedFoodToFavorites(food)}
                            title={isFavorited(food.name) ? 'Remove from favorites' : 'Add to favorites'}
                            style={{ padding: '4px', fontSize: '14px', background: 'none', border: 'none', cursor: 'pointer' }}
                          >
                            {isFavorited(food.name) ? '⭐' : '☆'}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <button 
              className="btn-primary"
              onClick={addGeneratedMealsToDiary}
              disabled={addingMeals}
              style={{marginTop: '16px'}}
            >
              {addingMeals ? 'Adding to Daily...' : 'Add All Meals to Daily'}
            </button>
            <button 
              className="btn-secondary"
              onClick={() => setGeneratedMeals(null)}
              disabled={addingMeals}
              style={{marginTop: '8px', marginLeft: '8px'}}
            >
              Dismiss
            </button>
          </div>
        )}
      </div>

      {loading && (
        <div className="loading-state">
          <div className="spinner"></div>
          <p className="body-medium">Generating your personalized meal plan...</p>
        </div>
      )}

      {error && <div className="error-message">{error}</div>}

      {mealPlan && !loading && (
        <>
          <div className="meals-grid">
            {Object.entries(mealPlan.meals).map(([mealType, meal]) => (
              <MealCard
                key={mealType}
                mealType={mealType}
                meal={meal}
                onSwap={() => swapMeal(mealType)}
                onFavorite={() => addToFavorites(mealType)}
                onAddToDiary={() => addMealToDiary(mealType)}
                isSwapping={swappingMeal === mealType}
              />
            ))}
          </div>

          <div className="action-buttons">
            <button className="btn-primary" onClick={generateMealPlan}>
              Regenerate Plan
            </button>
          </div>

          {mealPlan.shopping_list && mealPlan.shopping_list.length > 0 && (
            <div className="shopping-list-card">
              <h3 className="heading-3">Shopping List</h3>
              <div className="shopping-items">
                {mealPlan.shopping_list.map((item, index) => (
                  <div key={index} className="shopping-item">
                    <span className="checkmark">✓</span>
                    <span>{item}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ==================== MEAL CARD ====================
function MealCard({ mealType, meal, onSwap, onFavorite, onAddToDiary, isSwapping }) {
  const [showRecipe, setShowRecipe] = useState(false);

  const mealTypeNames = {
    breakfast: 'Breakfast',
    lunch: 'Lunch',
    dinner: 'Dinner',
    snack1: 'Snack 1',
    snack2: 'Snack 2'
  };

  return (
    <div className="meal-card">
      <div className="meal-header">
        <h3 className="meal-type">{mealTypeNames[mealType]}</h3>
        <div className="meal-actions">
          <button className="icon-button" onClick={onFavorite} title="Add to favorites">
            ♡
          </button>
          <button 
            className="icon-button" 
            onClick={onSwap} 
            disabled={isSwapping}
            title="Swap meal"
          >
            {isSwapping ? '⟳' : '↻'}
          </button>
        </div>
      </div>

      <h4 className="meal-name">{meal.name}</h4>

      <div className="meal-macros">
        <div className="macro">
          <span className="macro-value">{meal.calories}</span>
          <span className="macro-label">cal</span>
        </div>
        <div className="macro">
          <span className="macro-value">{meal.protein}g</span>
          <span className="macro-label">protein</span>
        </div>
        <div className="macro">
          <span className="macro-value">{meal.carbs}g</span>
          <span className="macro-label">carbs</span>
        </div>
        <div className="macro">
          <span className="macro-value">{meal.fats}g</span>
          <span className="macro-label">fats</span>
        </div>
      </div>

      <div style={{ display: 'flex', gap: '8px', marginTop: '8px' }}>
        <button 
          className="recipe-toggle"
          onClick={() => setShowRecipe(!showRecipe)}
          style={{ flex: 1 }}
        >
          {showRecipe ? 'Hide Recipe' : 'Show Recipe'}
        </button>
        
        {onAddToDiary && (
          <button 
            className="btn-primary btn-small"
            onClick={onAddToDiary}
            style={{ flex: 1 }}
          >
            Add to Daily
          </button>
        )}
      </div>

      {showRecipe && (
        <div className="meal-recipe">
          <p className="recipe-text">{meal.recipe}</p>
          
          {meal.ingredients && meal.ingredients.length > 0 && (
            <>
              <h5 className="ingredients-title">Ingredients:</h5>
              <ul className="ingredients-list">
                {meal.ingredients.map((ingredient, index) => (
                  <li key={index}>{ingredient}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// ==================== WEEKLY VIEW ====================
function WeeklyView({ token, user, subscription, setCurrentView }) {
  const plan = subscription?.plan || 'free';
  // Use centralized helper for Advanced access check
  const userHasAdvancedAccess = hasAdvancedAccess(plan);
  const [showPaywall, setShowPaywall] = useState(false);
  
  // Track advanced feature click on mount for non-Advanced users
  useEffect(() => {
    if (!userHasAdvancedAccess) {
      console.log('[ANALYTICS] advanced_feature_clicked', { feature: 'weekly_view' });
      setShowPaywall(true);
    }
  }, [userHasAdvancedAccess]);
  
  if (!userHasAdvancedAccess) {
    return (
      <>
        <ProPaywallModal 
          isOpen={showPaywall} 
          onClose={() => setCurrentView('dashboard')}
          featureName="Weekly View"
        />
        <div className="container" style={{maxWidth: '800px', margin: '0 auto', padding: '64px 24px', textAlign: 'center'}}>
          <div style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            marginBottom: '16px'
          }}>
            <span style={{ fontSize: '24px' }}>🔒</span>
            <h1 className="heading-2" style={{margin: 0}}>Weekly Insights</h1>
          </div>
          <p className="body-large" style={{marginBottom: '32px', color: 'var(--text-secondary)'}}>
            Track your nutrition trends over time with Advanced.
          </p>
          <button 
            className="btn-primary" 
            onClick={() => setShowPaywall(true)}
            style={{
              background: 'linear-gradient(135deg, #6366f1 0%, #4338ca 100%)',
              border: 'none'
            }}
          >
            Learn about Advanced
          </button>
        </div>
      </>
    );
  }
  const [weekStart, setWeekStart] = useState(getMonday(new Date()));
  const [weeklyData, setWeeklyData] = useState(null);
  const [weightHistory, setWeightHistory] = useState([]);
  const [bmi, setBmi] = useState(null);
  const [averageCalories, setAverageCalories] = useState(null);
  const [loading, setLoading] = useState(false);
  const weightUnit = localStorage.getItem('weightUnit') || 'kg';

  useEffect(() => {
    loadWeeklyData();
    loadWeightHistory();
  }, [weekStart]);

  function getMonday(date) {
    const d = new Date(date);
    const day = d.getDay();
    const diff = d.getDate() - day + (day === 0 ? -6 : 1);
    return new Date(d.setDate(diff)).toISOString().split('T')[0];
  }

  const loadWeeklyData = async () => {
    setLoading(true);
    try {
      const response = await fetch(`${API_URL}/api/diary/weekly-totals?week_start=${weekStart}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });

      if (response.ok) {
        const data = await response.json();
        setWeeklyData(data);
        // Set average from weekly data
        setAverageCalories({
          average_calories: data.daily_averages?.calories || 0,
          days_tracked: Object.values(data.daily_breakdown || {}).filter(d => d.entry_count > 0).length
        });
      }
    } catch (err) {
      console.error('Error loading weekly data:', err);
    } finally {
      setLoading(false);
    }
  };

  const loadWeightHistory = async () => {
    try {
      const response = await fetch(`${API_URL}/api/weight/history?days=30`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });

      if (response.ok) {
        const data = await response.json();
        setWeightHistory(data.entries || []);
        setBmi(data.bmi);
      }
    } catch (err) {
      console.error('Error loading weight history:', err);
    }
  };

  const getDayNames = () => {
    const days = [];
    const start = new Date(weekStart);
    for (let i = 0; i < 7; i++) {
      const date = new Date(start);
      date.setDate(start.getDate() + i);
      days.push({
        name: date.toLocaleDateString('en-US', { weekday: 'short' }),
        date: date.toISOString().split('T')[0]
      });
    }
    return days;
  };

  const navigateWeek = (direction) => {
    const current = new Date(weekStart);
    current.setDate(current.getDate() + (direction * 7));
    setWeekStart(current.toISOString().split('T')[0]);
  };

  const days = getDayNames();

  return (
    <div className="weekly-container">
      <div className="weekly-header">
        <h1 className="heading-1">Weekly Overview</h1>
        <div className="week-navigation">
          <button className="btn-secondary btn-small" onClick={() => navigateWeek(-1)}>← Previous</button>
          <span className="week-label">Week of {new Date(weekStart).toLocaleDateString()}</span>
          <button className="btn-secondary btn-small" onClick={() => navigateWeek(1)}>Next →</button>
        </div>
      </div>

      {/* Weight & Calorie Stats */}
      {(weightHistory.length > 0 || averageCalories) && (
        <div className="weekly-stats-card">
          <h2 className="heading-3">Your Progress</h2>
          <div className="stats-grid">
            {weightHistory.length > 0 && (
              <div className="stat-card">
                <h4>Weight Trend (30 days)</h4>
                <div className="weight-chart">
                  {weightHistory.map((entry, index) => {
                    const maxWeight = Math.max(...weightHistory.map(e => e.weight_kg));
                    const minWeight = Math.min(...weightHistory.map(e => e.weight_kg));
                    const range = maxWeight - minWeight || 1;
                    const height = ((entry.weight_kg - minWeight) / range) * 100;
                    
                    const displayWeight = weightUnit === 'lbs' 
                      ? (entry.weight_kg * 2.20462).toFixed(1)
                      : entry.weight_kg.toFixed(1);
                    
                    return (
                      <div key={entry.date} className="weight-bar-wrapper">
                        <div 
                          className="weight-bar" 
                          style={{ height: `${Math.max(height, 5)}%` }}
                          title={`${entry.date}: ${displayWeight}${weightUnit}`}
                        ></div>
                      </div>
                    );
                  })}
                </div>
                <div className="weight-labels">
                  <span>Start: {weightUnit === 'lbs' 
                    ? (weightHistory[0]?.weight_kg * 2.20462).toFixed(1) 
                    : weightHistory[0]?.weight_kg.toFixed(1)}{weightUnit}</span>
                  <span>Latest: {weightUnit === 'lbs' 
                    ? (weightHistory[weightHistory.length - 1]?.weight_kg * 2.20462).toFixed(1) 
                    : weightHistory[weightHistory.length - 1]?.weight_kg.toFixed(1)}{weightUnit}</span>
                </div>
              </div>
            )}
            
            {averageCalories && (
              <div className="stat-card">
                <h4>7-Day Average</h4>
                <p className="stat-value">{averageCalories.average_calories} cal/day</p>
                <p className="body-small">Based on {averageCalories.days_tracked} days tracked</p>
                {user?.profile?.calorie_target && (
                  <p className="body-small" style={{marginTop: '8px'}}>
                    Target: {user.profile.calorie_target} cal/day
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {loading ? (
        <div className="loading-state">
          <div className="spinner"></div>
        </div>
      ) : (
        <>
          <div className="weekly-grid">
            {days.map(day => {
              const dayData = weeklyData?.daily_breakdown?.[day.date];
              const hasData = dayData && dayData.entry_count > 0;
              return (
                <div key={day.date} className="day-card">
                  <h3 className="day-name">{day.name}</h3>
                  <p className="day-date">{new Date(day.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</p>
                  
                  {hasData ? (
                    <>
                      <div className="day-summary">
                        <div className="summary-item">
                          <span className="summary-value">{dayData.calories}</span>
                          <span className="summary-label">calories</span>
                        </div>
                        <div className="summary-item">
                          <span className="summary-value">{dayData.protein}g</span>
                          <span className="summary-label">protein</span>
                        </div>
                      </div>
                      <div className="day-meals">
                        <div className="day-meal-item">
                          <span className="meal-icon">•</span>
                          <span className="meal-name-small">{dayData.entry_count} item{dayData.entry_count !== 1 ? 's' : ''} logged</span>
                        </div>
                      </div>
                    </>
                  ) : (
                    <p className="no-plan">No entries yet</p>
                  )}
                </div>
              );
            })}
          </div>
          
          {/* Weekly Micronutrients Section */}
          <WeeklyMicronutrientsSection 
            micronutrientAverages={weeklyData?.micronutrient_averages}
            daysTracked={weeklyData?.days_tracked || 0}
          />
        </>
      )}
    </div>
  );
}

// ==================== HISTORY VIEW ====================
function HistoryView({ token, user }) {
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadHistory();
  }, []);

  const loadHistory = async () => {
    try {
      const response = await fetch(`${API_URL}/api/meal-plans/history?limit=30`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });

      if (response.ok) {
        const data = await response.json();
        setHistory(data);
      }
    } catch (err) {
      console.error('Error loading history:', err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="history-container">
      <h1 className="heading-1">Meal Plan History</h1>

      {loading ? (
        <div className="loading-state">
          <div className="spinner"></div>
        </div>
      ) : history.length === 0 ? (
        <div className="empty-state">
          <p className="body-large">No meal plan history yet</p>
        </div>
      ) : (
        <div className="history-list">
          {history.map(plan => (
            <div key={plan.meal_plan_id} className="history-item">
              <div className="history-date">
                <h3 className="heading-4">{new Date(plan.date).toLocaleDateString('en-US', { 
                  weekday: 'long', 
                  year: 'numeric', 
                  month: 'long', 
                  day: 'numeric' 
                })}</h3>
              </div>
              
              <div className="history-summary">
                <div className="summary-stat">
                  <span className="stat-value">{plan.totals.calories}</span>
                  <span className="stat-label">calories</span>
                </div>
                <div className="summary-stat">
                  <span className="stat-value">{plan.totals.protein}g</span>
                  <span className="stat-label">protein</span>
                </div>
                <div className="summary-stat">
                  <span className="stat-value">{plan.totals.carbs}g</span>
                  <span className="stat-label">carbs</span>
                </div>
                <div className="summary-stat">
                  <span className="stat-value">{plan.totals.fats}g</span>
                  <span className="stat-label">fats</span>
                </div>
              </div>

              <div className="history-meals">
                {Object.entries(plan.meals).map(([mealType, meal]) => (
                  <div key={mealType} className="history-meal">
                    <span className="meal-type-badge">{mealType}</span>
                    <span className="meal-name">{meal.name}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ==================== FAVORITES VIEW ====================
function FavoritesView({ token, user, globalFavorites, setGlobalFavorites, loadGlobalFavorites }) {
  const [loading, setLoading] = useState(true);

  // Get user's allergies from profile
  const userAllergies = user?.profile?.allergens || [];
  
  // Helper to check for allergen matches (normalized)
  const getAllergenWarnings = (favorite) => {
    if (!userAllergies.length) return [];
    const normalizedUserAllergies = userAllergies.map(a => (a || '').toLowerCase().trim());
    const foodAllergens = favorite.allergens || [];
    const normalizedFoodAllergens = foodAllergens.map(a => (a || '').toLowerCase().trim());
    return normalizedUserAllergies.filter(a => normalizedFoodAllergens.includes(a));
  };

  useEffect(() => {
    setLoading(false);
  }, []);

  const removeFavorite = async (favoriteId, foodName) => {
    // Optimistic update
    const previousFavorites = [...globalFavorites];
    setGlobalFavorites(prev => prev.filter(f => f.favorite_id !== favoriteId));
    
    try {
      const response = await fetch(`${API_URL}/api/favorites/foods/${favoriteId}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      });

      if (response.ok) {
        toast.success(`Removed ${foodName} from favorites`);
      } else {
        setGlobalFavorites(previousFavorites);
        toast.error('Failed to remove favorite');
      }
    } catch (err) {
      setGlobalFavorites(previousFavorites);
      toast.error('Failed to remove favorite');
    }
  };

  return (
    <div className="favorites-container">
      <h1 className="heading-1">Favorite Foods</h1>
      <p className="body-small" style={{ color: '#6b7280', marginBottom: '24px' }}>Your saved foods for quick access in Daily</p>

      {loading ? (
        <div className="loading-state">
          <div className="spinner"></div>
        </div>
      ) : globalFavorites.length === 0 ? (
        <div className="empty-state">
          <p className="body-large">No favorite foods yet</p>
          <p className="body-small">Add foods to favorites from Quick Lookup or Daily</p>
        </div>
      ) : (
        <div className="favorites-grid">
          {globalFavorites.map(favorite => {
            const allergenWarnings = getAllergenWarnings(favorite);
            return (
              <div 
                key={favorite.favorite_id} 
                className="favorite-card favorite-card-simple"
              >
                <div className="favorite-header">
                  <h3 className="food-name" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    {favorite.food_name}
                    {allergenWarnings.length > 0 && (
                      <span 
                        title={`Contains: ${allergenWarnings.map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(', ')}`}
                        style={{ fontSize: '14px', cursor: 'help' }}
                      >
                        ⚠️
                      </span>
                    )}
                  </h3>
                  <button 
                    className="star-button favorited"
                    onClick={() => removeFavorite(favorite.favorite_id, favorite.food_name)}
                    title="Remove from favorites"
                  >
                    ⭐
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}


// ==================== MICRONUTRIENTS SECTION ====================
// Daily Value (DV) references based on FDA guidelines
const MICRONUTRIENT_DV = {
  calcium: { dv: 1300, unit: 'mg', name: 'Calcium', icon: '🦴' },
  potassium: { dv: 4700, unit: 'mg', name: 'Potassium', icon: '⚡' },
  sodium: { dv: 2300, unit: 'mg', name: 'Sodium', icon: '🧂' },
  iron: { dv: 18, unit: 'mg', name: 'Iron', icon: '🩸' },
  magnesium: { dv: 420, unit: 'mg', name: 'Magnesium', icon: '💎' },
  vitamin_c: { dv: 90, unit: 'mg', name: 'Vitamin C', icon: '🍊' },
  vitamin_d: { dv: 20, unit: 'mcg', name: 'Vitamin D', icon: '☀️' },
  vitamin_b12: { dv: 2.4, unit: 'mcg', name: 'Vitamin B12', icon: '🔋' }
};

function MicronutrientsSection({ totals, targetsEnabled = false, microTargets = {} }) {
  const [expanded, setExpanded] = useState(false);
  
  if (!totals) return null;
  
  // Map micronutrient keys to target keys
  const targetKeyMap = {
    calcium: 'calcium_mg',
    potassium: 'potassium_mg',
    sodium: 'sodium_mg',
    iron: 'iron_mg',
    magnesium: 'magnesium_mg',
    vitamin_c: 'vitamin_c_mg',
    vitamin_d: 'vitamin_d_mcg',
    vitamin_b12: 'vitamin_b12_mcg'
  };
  
  // Helper to format value with N/A handling
  const formatValue = (value, unit) => {
    if (value === null || value === undefined) return 'N/A';
    const rounded = unit === 'mcg' ? Math.round(value * 100) / 100 : Math.round(value * 10) / 10;
    return `${rounded} ${unit}`;
  };
  
  // Helper to calculate %DV
  const getDVPercent = (value, dv) => {
    if (value === null || value === undefined || !dv) return null;
    return Math.round((value / dv) * 100);
  };
  
  // Helper to get target status
  const getTargetStatus = (intake, target) => {
    if (!target || target === 0) return null;
    const percent = (intake / target) * 100;
    if (percent < 80) return { label: 'Low', color: '#f59e0b' };
    if (percent > 110) return { label: 'High', color: '#ef4444' };
    return { label: 'OK', color: '#22c55e' };
  };
  
  // Build micronutrient list with values
  const micronutrients = Object.entries(MICRONUTRIENT_DV).map(([key, config]) => {
    const value = totals[key];
    const dvPercent = getDVPercent(value, config.dv);
    const targetKey = targetKeyMap[key];
    const target = microTargets[targetKey];
    const status = targetsEnabled && target ? getTargetStatus(value || 0, target) : null;
    return {
      key,
      ...config,
      value,
      formattedValue: formatValue(value, config.unit),
      dvPercent,
      hasData: value !== null && value !== undefined,
      target,
      status
    };
  });
  
  // Sort: items with data first, then by %DV descending
  const sortedMicros = [...micronutrients].sort((a, b) => {
    if (a.hasData && !b.hasData) return -1;
    if (!a.hasData && b.hasData) return 1;
    if (a.dvPercent && b.dvPercent) return b.dvPercent - a.dvPercent;
    return 0;
  });
  
  const visibleMicros = expanded ? sortedMicros : sortedMicros.slice(0, 4);
  const hasMore = sortedMicros.length > 4;
  
  return (
    <div style={{
      marginTop: '14px',
      padding: '14px',
      background: 'var(--bg-card)',
      borderRadius: '10px',
      border: '1px solid var(--border-light, #e5e7eb)'
    }}>
      <div style={{ 
        display: 'flex', 
        justifyContent: 'space-between', 
        alignItems: 'center',
        marginBottom: '10px'
      }}>
        <h3 style={{ 
          margin: 0, 
          fontSize: '13px', 
          fontWeight: '600', 
          color: 'var(--text-primary, #1f2937)' 
        }}>
          Micronutrients
        </h3>
        {hasMore && (
          <button
            onClick={() => setExpanded(!expanded)}
            style={{
              background: 'none',
              border: 'none',
              color: '#0d9488',
              fontSize: '11px',
              fontWeight: '500',
              cursor: 'pointer',
              padding: '3px 6px',
              borderRadius: '4px'
            }}
          >
            {expanded ? 'Show less' : 'Show more'}
          </button>
        )}
      </div>
      
      <div style={{ 
        display: 'grid', 
        gridTemplateColumns: 'repeat(2, 1fr)', 
        gap: '6px' 
      }}>
        {visibleMicros.map(micro => (
          <div 
            key={micro.key}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 8px',
              background: 'var(--bg-section)',
              borderRadius: '6px'
            }}
          >
            <span style={{ fontSize: '12px' }}>{micro.icon}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ 
                fontSize: '12px', 
                fontWeight: '500', 
                color: micro.hasData ? 'var(--text-primary, #1f2937)' : '#9ca3af'
              }}>
                {micro.formattedValue}
                {micro.status && (
                  <span style={{ 
                    marginLeft: '6px', 
                    fontSize: '10px', 
                    fontWeight: '500',
                    color: micro.status.color
                  }}>
                    {micro.status.label}
                  </span>
                )}
              </div>
              <div style={{ 
                fontSize: '10px', 
                color: '#6b7280',
                display: 'flex',
                alignItems: 'center',
                gap: '3px'
              }}>
                <span>{micro.name}</span>
                {micro.dvPercent !== null && micro.hasData && (
                  <span style={{ 
                    color: micro.dvPercent >= 100 ? '#059669' : micro.dvPercent >= 50 ? '#0d9488' : '#9ca3af',
                    fontWeight: micro.dvPercent >= 50 ? '500' : '400'
                  }}>
                    · {micro.dvPercent}% DV
                  </span>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// Weekly Micronutrients Section Component
function WeeklyMicronutrientsSection({ micronutrientAverages, daysTracked }) {
  const [expanded, setExpanded] = useState(false);
  
  // If no data at all, show N/A state
  const hasAnyData = micronutrientAverages && micronutrientAverages.days_with_data > 0;
  
  // Helper to format value with N/A handling
  const formatValue = (value, unit) => {
    if (value === null || value === undefined) return 'N/A';
    const rounded = unit === 'mcg' ? Math.round(value * 100) / 100 : Math.round(value * 10) / 10;
    return `${rounded} ${unit}`;
  };
  
  // Helper to calculate %DV
  const getDVPercent = (value, dv) => {
    if (value === null || value === undefined || !dv) return null;
    return Math.round((value / dv) * 100);
  };
  
  // Build micronutrient list with values
  const micronutrients = Object.entries(MICRONUTRIENT_DV).map(([key, config]) => {
    const value = micronutrientAverages?.[key];
    const dvPercent = getDVPercent(value, config.dv);
    return {
      key,
      ...config,
      value,
      formattedValue: formatValue(value, config.unit),
      dvPercent,
      hasData: value !== null && value !== undefined
    };
  });
  
  // Sort: items with data first, then by %DV descending
  const sortedMicros = [...micronutrients].sort((a, b) => {
    if (a.hasData && !b.hasData) return -1;
    if (!a.hasData && b.hasData) return 1;
    if (a.dvPercent && b.dvPercent) return b.dvPercent - a.dvPercent;
    return 0;
  });
  
  const visibleMicros = expanded ? sortedMicros : sortedMicros.slice(0, 4);
  const hasMore = sortedMicros.length > 4;
  
  return (
    <div style={{
      marginTop: '16px',
      padding: '16px',
      background: 'var(--bg-card)',
      borderRadius: '12px',
      border: '1px solid var(--border-light, #e5e7eb)'
    }}>
      <div 
        style={{ 
          display: 'flex', 
          justifyContent: 'space-between', 
          alignItems: 'center',
          marginBottom: expanded || hasAnyData ? '12px' : '0',
          cursor: 'pointer'
        }}
        onClick={() => setExpanded(!expanded)}
      >
        <h3 style={{ 
          margin: 0, 
          fontSize: '14px', 
          fontWeight: '600', 
          color: 'var(--text-primary, #1f2937)',
          display: 'flex',
          alignItems: 'center',
          gap: '8px'
        }}>
          <span>Micronutrients</span>
          <span style={{ 
            fontSize: '11px', 
            color: '#6b7280',
            fontWeight: '400'
          }}>
            (Weekly Avg)
          </span>
        </h3>
        <button
          style={{
            background: 'none',
            border: 'none',
            color: '#6b7280',
            fontSize: '16px',
            cursor: 'pointer',
            padding: '4px',
            display: 'flex',
            alignItems: 'center'
          }}
        >
          {expanded ? '▲' : '▼'}
        </button>
      </div>
      
      {expanded && (
        <>
          {!hasAnyData ? (
            <div style={{ 
              textAlign: 'center', 
              padding: '16px',
              color: '#9ca3af',
              fontSize: '13px'
            }}>
              No micronutrient data logged this week
            </div>
          ) : (
            <>
              <p style={{ 
                margin: '0 0 12px 0', 
                fontSize: '12px', 
                color: '#6b7280',
                fontWeight: '500'
              }}>
                Average per day
              </p>
              <div style={{ 
                display: 'grid', 
                gridTemplateColumns: 'repeat(2, 1fr)', 
                gap: '8px' 
              }}>
                {visibleMicros.map(micro => (
                  <div 
                    key={micro.key}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '8px 10px',
                      background: 'var(--bg-section)',
                      borderRadius: '8px'
                    }}
                  >
                    <span style={{ fontSize: '14px' }}>{micro.icon}</span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ 
                        fontSize: '13px', 
                        fontWeight: '500', 
                        color: micro.hasData ? 'var(--text-primary, #1f2937)' : '#9ca3af'
                      }}>
                        {micro.formattedValue}
                      </div>
                      <div style={{ 
                        fontSize: '11px', 
                        color: '#6b7280',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px'
                      }}>
                        <span>{micro.name}</span>
                        {micro.dvPercent !== null && micro.hasData && (
                          <span style={{ 
                            color: micro.dvPercent >= 100 ? '#059669' : micro.dvPercent >= 50 ? '#0d9488' : '#9ca3af',
                            fontWeight: micro.dvPercent >= 50 ? '500' : '400'
                          }}>
                            · {micro.dvPercent}% DV
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              
              {hasMore && (
                <button
                  onClick={(e) => { e.stopPropagation(); setExpanded(!expanded); }}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#0d9488',
                    fontSize: '12px',
                    fontWeight: '500',
                    cursor: 'pointer',
                    padding: '8px 0 0 0',
                    width: '100%',
                    textAlign: 'center'
                  }}
                >
                  {visibleMicros.length < sortedMicros.length ? 'Show all' : 'Show less'}
                </button>
              )}
              
              <p style={{ 
                margin: '12px 0 0 0', 
                fontSize: '11px', 
                color: '#9ca3af',
                textAlign: 'center'
              }}>
                Based on daily averages from {micronutrientAverages?.days_with_data || 0} logged day{(micronutrientAverages?.days_with_data || 0) !== 1 ? 's' : ''} this week.
              </p>
            </>
          )}
        </>
      )}
    </div>
  );
}

// ==================== DIARY VIEW ====================
// NOTE: DiaryView is identical for ALL personal users regardless of professional connection
// Connection is DATA-SHARING only - subscription plan controls feature access
// EXCEPTION: Hydration is unlocked for FREE users connected to a professional
function DiaryView({ token, user, subscription, setCurrentView, globalFavorites, toggleGlobalFavorite, isFavorited, isConnectedClient, connectionStatus }) {
  const plan = subscription?.plan || 'free';
  // Use centralized helper for Advanced access check
  const userHasAdvancedAccess = hasAdvancedAccess(plan);
  // isProfessional: true ONLY for professional role (not just professional plan)
  // This ensures Personal users with professional subscription don't see Professional Note
  const userIsProfessionalRole = isProfessionalRole(user?.role);
  const isProfessional = userIsProfessionalRole;
  const unitsSystem = user?.units_system || 'metric';
  
  // Helper: Can access Hydration/Allergies features
  // TRUE if: Advanced plan OR actively connected to a professional (not past/disconnected)
  const isActivelyConnected = isConnectedClient && connectionStatus === 'connected';
  const canAccessHydrationAllergies = userHasAdvancedAccess || isActivelyConnected;
  
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().split('T')[0]);
  const [diaryData, setDiaryData] = useState(null);
  const [showFoodModal, setShowFoodModal] = useState(false);
  const [currentMealType, setCurrentMealType] = useState('breakfast');
  const [loading, setLoading] = useState(false);
  const [showWeightModal, setShowWeightModal] = useState(false);
  const [weightValue, setWeightValue] = useState('');
  const [weightUnit, setWeightUnit] = useState(() => unitsSystem === 'imperial' ? 'lbs' : 'kg');
  const [weightHistory, setWeightHistory] = useState([]);
  const [bmi, setBmi] = useState(null);
  
  // Daily Notes state
  const [dailyNote, setDailyNote] = useState('');
  const [savedNote, setSavedNote] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  
  // Water Intake state (Advanced only)
  const [waterMl, setWaterMl] = useState(0);
  const [waterGoalMl, setWaterGoalMl] = useState(2000);
  const [waterGoalIsCustom, setWaterGoalIsCustom] = useState(false);
  const [savingWater, setSavingWater] = useState(false);
  const [showWaterModal, setShowWaterModal] = useState(false);
  const [waterModalInput, setWaterModalInput] = useState('');
  const [showWaterGoalModal, setShowWaterGoalModal] = useState(false);
  const [waterGoalInput, setWaterGoalInput] = useState('');
  
  // Nutritionist Notes state
  const [nutritionistNote, setNutritionistNote] = useState(null);
  const [showNutritionistNoteModal, setShowNutritionistNoteModal] = useState(false);
  const [nutritionistNoteText, setNutritionistNoteText] = useState('');
  const [savingNutritionistNote, setSavingNutritionistNote] = useState(false);
  
  // Coach Note state (read-only for clients)
  const [coachNote, setCoachNote] = useState(null);
  const [hasCoach, setHasCoach] = useState(false);
  
  // Week consistency state
  const [weekConsistency, setWeekConsistency] = useState({ daysLogged: 0, totalDays: 7 });
  
  const [showBarcodeScanner, setShowBarcodeScanner] = useState(false);
  const [showBarcodePaywall, setShowBarcodePaywall] = useState(false);
  const [showProductResult, setShowProductResult] = useState(false);
  const [scannedProduct, setScannedProduct] = useState(null);
  const [showManualNutritionInput, setShowManualNutritionInput] = useState(false);
  const [productMissingNutrition, setProductMissingNutrition] = useState(null);
  const [editingEntry, setEditingEntry] = useState(null);
  const [editGrams, setEditGrams] = useState('');
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const editInputRef = useRef(null);
  const [showSmartMealModal, setShowSmartMealModal] = useState(false);
  const [smartMealSuggestions, setSmartMealSuggestions] = useState(null);
  const [generatingSmartMeal, setGeneratingSmartMeal] = useState(false);
  const [submittingItems, setSubmittingItems] = useState({});
  const submittingRef = useRef({});
  const [editingMealEntry, setEditingMealEntry] = useState(null);
  const [showMealPicker, setShowMealPicker] = useState(false); // Meal selection modal for global Add Food
  
  // Get user's allergies from profile
  const userAllergies = user?.profile?.allergens || [];
  
  // Helper to check for allergen matches (normalized to lowercase)
  const getAllergenWarnings = (entry) => {
    if (!userAllergies.length) return [];
    const normalizedUserAllergies = userAllergies.map(a => (a || '').toLowerCase().trim());
    const foodAllergens = entry.allergens || [];
    const normalizedFoodAllergens = foodAllergens.map(a => (a || '').toLowerCase().trim());
    return normalizedUserAllergies.filter(a => normalizedFoodAllergens.includes(a));
  };
  
  // Auto-assign meal based on current time
  const getAutoMealType = () => {
    const hour = new Date().getHours();
    if (hour >= 5 && hour < 11) return 'breakfast';
    if (hour >= 11 && hour < 17) return 'lunch';
    if (hour >= 17 && hour < 23) return 'dinner';
    return 'snack';
  };
  
  // Open food modal with auto-assigned meal
  const handleQuickAddFood = () => {
    setCurrentMealType('snack'); // Default to snack
    setShowMealPicker(true); // Show meal picker first
  };
  
  // First-day UX hints (disappear after first use)
  const [showFirstFoodHint, setShowFirstFoodHint] = useState(() => {
    return localStorage.getItem('showFirstFoodHint') === 'true';
  });
  const [showInputHint, setShowInputHint] = useState(() => {
    return !localStorage.getItem('inputHintDismissed');
  });
  const [showEditHint, setShowEditHint] = useState(() => {
    return !localStorage.getItem('editHintDismissed');
  });
  const [showFirstSuccessMessage, setShowFirstSuccessMessage] = useState(false);

  // Dismiss first food hint and show success message
  const dismissFirstFoodHint = () => {
    const isFirstEver = localStorage.getItem('showFirstFoodHint') === 'true' && 
                        !localStorage.getItem('firstEntryLogged');
    
    setShowFirstFoodHint(false);
    localStorage.removeItem('showFirstFoodHint');
    
    // Show first success message only once ever
    if (isFirstEver) {
      localStorage.setItem('firstEntryLogged', 'true');
      setShowFirstSuccessMessage(true);
      setTimeout(() => setShowFirstSuccessMessage(false), 2000);
    }
    
    // Dismiss input hint after first successful add
    setShowInputHint(false);
    localStorage.setItem('inputHintDismissed', 'true');
  };
  
  // Dismiss edit hint after first edit
  const dismissEditHint = () => {
    setShowEditHint(false);
    localStorage.setItem('editHintDismissed', 'true');
  };

  useEffect(() => {
    loadDiary(selectedDate);
    loadWeightHistory();
    loadWeekConsistency();
  }, [selectedDate]);

  const loadWeightHistory = async () => {
    try {
      const response = await fetch(`${API_URL}/api/weight/history?days=30`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });

      if (response.ok) {
        const data = await response.json();
        setWeightHistory(data.entries || []);
        setBmi(data.bmi);
      }
    } catch (err) {
      console.error('Error loading weight history:', err);
    }
  };

  const loadDiary = async (date) => {
    setLoading(true);
    try {
      const response = await fetch(`${API_URL}/api/diary/${date}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });

      if (response.ok) {
        const data = await response.json();
        setDiaryData(data);
        // Load nutritionist note from diary response
        setNutritionistNote(data.nutritionist_note || null);
        setNutritionistNoteText(data.nutritionist_note?.note_text || '');
        // Load water intake from diary response
        setWaterMl(data.water_ml || 0);
        // Load water goal from hydration data
        if (data.hydration) {
          setWaterGoalMl(data.hydration.water_goal_ml || 2000);
          setWaterGoalIsCustom(data.hydration.water_goal_is_custom || false);
        }
      }
      
      // Load daily note for this date
      const noteResponse = await fetch(`${API_URL}/api/daily-notes/${date}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (noteResponse.ok) {
        const noteData = await noteResponse.json();
        const noteText = noteData.note?.note_text || '';
        setDailyNote(noteText);
        setSavedNote(noteText);
      } else {
        setDailyNote('');
        setSavedNote('');
      }
      
      // Load coach note for this date (read-only for clients)
      try {
        const coachNoteResponse = await fetch(`${API_URL}/api/client/coach-note?date=${date}`, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (coachNoteResponse.ok) {
          const coachNoteData = await coachNoteResponse.json();
          setCoachNote(coachNoteData.text || null);
          setHasCoach(coachNoteData.has_coach || false);
        } else {
          setCoachNote(null);
          setHasCoach(false);
        }
      } catch (coachErr) {
        console.error('Error loading coach note:', coachErr);
        setCoachNote(null);
        setHasCoach(false);
      }
    } catch (err) {
      console.error('Error loading diary:', err);
    } finally {
      setLoading(false);
    }
  };
  
  // Save daily note
  const saveDailyNote = async () => {
    if (dailyNote === savedNote) return; // No changes
    
    setSavingNote(true);
    try {
      if (dailyNote.trim()) {
        const response = await fetch(`${API_URL}/api/daily-notes`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify({
            date: selectedDate,
            note_text: dailyNote.trim()
          })
        });
        
        if (response.ok) {
          setSavedNote(dailyNote.trim());
          toast.success('Note saved');
        }
      } else if (savedNote) {
        // Delete note if cleared
        await fetch(`${API_URL}/api/daily-notes/${selectedDate}`, {
          method: 'DELETE',
          headers: { 'Authorization': `Bearer ${token}` }
        });
        setSavedNote('');
        toast.success('Note removed');
      }
    } catch (err) {
      console.error('Error saving note:', err);
      toast.error('Failed to save note');
    } finally {
      setSavingNote(false);
    }
  };
  
  // Save water intake (Advanced OR connected) - supports increment or direct set
  const saveWater = async (amount, isDirect = false) => {
    if (!canAccessHydrationAllergies) return;
    setSavingWater(true);
    const newAmount = isDirect ? amount : Math.max(0, waterMl + amount);
    const oldAmount = waterMl;
    setWaterMl(newAmount);
    try {
      const response = await fetch(`${API_URL}/api/water`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          date: selectedDate,
          amount_ml: newAmount
        })
      });
      if (!response.ok) {
        setWaterMl(oldAmount); // Revert on error
        toast.error('Failed to save water');
      }
    } catch (err) {
      setWaterMl(oldAmount); // Revert on error
      console.error('Error saving water:', err);
    } finally {
      setSavingWater(false);
    }
  };
  
  // Handle water modal save - converts from imperial if needed
  const handleWaterModalSave = () => {
    const inputValue = parseFloat(waterModalInput) || 0;
    const isImperial = unitsSystem === 'imperial';
    
    // Convert to ml if imperial
    const valueMl = isImperial ? Math.round(inputValue * 29.5735) : Math.round(inputValue);
    
    if (valueMl < 0) {
      toast.error('Water intake cannot be negative');
      return;
    }
    if (valueMl > 15000) {
      toast.error('Value seems too high. Max 15L allowed.');
      return;
    }
    saveWater(valueMl, true);
    setShowWaterModal(false);
  };
  
  // Save water goal (Advanced OR connected)
  const saveWaterGoal = async () => {
    if (!canAccessHydrationAllergies) return;
    
    const inputValue = parseFloat(waterGoalInput) || 0;
    const isImperial = unitsSystem === 'imperial';
    
    // Convert to ml if imperial
    const valueMl = isImperial ? Math.round(inputValue * 29.5735) : Math.round(inputValue);
    
    if (valueMl < 500) {
      toast.error('Minimum goal is 500 ml (17 fl oz)');
      return;
    }
    if (valueMl > 10000) {
      toast.error('Maximum goal is 10,000 ml (338 fl oz)');
      return;
    }
    
    try {
      const response = await fetch(`${API_URL}/api/water-goal`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ water_goal_ml: valueMl })
      });
      if (response.ok) {
        const data = await response.json();
        setWaterGoalMl(data.water_goal_ml);
        setWaterGoalIsCustom(data.is_custom);
        toast.success('Water goal updated');
      } else {
        toast.error('Failed to save water goal');
      }
    } catch (err) {
      console.error('Error saving water goal:', err);
      toast.error('Failed to save water goal');
    }
    setShowWaterGoalModal(false);
  };
  
  const saveNutritionistNote = async () => {
    setSavingNutritionistNote(true);
    try {
      if (nutritionistNoteText.trim()) {
        const response = await fetch(`${API_URL}/api/notes`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify({
            date: selectedDate,
            note_text: nutritionistNoteText.trim()
          })
        });
        
        if (response.ok) {
          setNutritionistNote({ note_text: nutritionistNoteText.trim() });
          setShowNutritionistNoteModal(false);
          toast.success('Nutritionist note saved');
        }
      } else if (nutritionistNote) {
        // Delete note if cleared
        await fetch(`${API_URL}/api/notes?date=${selectedDate}`, {
          method: 'DELETE',
          headers: { 'Authorization': `Bearer ${token}` }
        });
        setNutritionistNote(null);
        setShowNutritionistNoteModal(false);
        toast.success('Nutritionist note removed');
      }
    } catch (err) {
      console.error('Error saving nutritionist note:', err);
      toast.error('Failed to save note');
    } finally {
      setSavingNutritionistNote(false);
    }
  };

  // Calculate week consistency (how many days have food logged this week)
  const loadWeekConsistency = async () => {
    try {
      // Single efficient API call instead of 7 separate calls
      const response = await fetch(`${API_URL}/api/diary/week-consistency`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      
      if (response.ok) {
        const data = await response.json();
        setWeekConsistency({ 
          daysLogged: data.days_logged, 
          totalDays: data.total_days 
        });
      } else {
        console.error('Error loading week consistency:', response.status);
      }
    } catch (err) {
      console.error('Error loading week consistency:', err);
    }
  };

  const handleAddFood = async (foodData) => {
    // Generate unique key for deduplication tracking
    const itemKey = `food-${foodData.name}-${foodData.grams}`;
    
    // Synchronous check using ref (state updates are async)
    if (submittingRef.current[itemKey]) return;
    
    // Immediately mark as submitting (synchronous)
    submittingRef.current[itemKey] = true;
    setSubmittingItems(prev => ({ ...prev, [itemKey]: true }));
    
    // Generate idempotency key
    const clientRequestId = crypto.randomUUID();
    const clientTs = new Date().toISOString();
    
    try {
      const response = await fetch(`${API_URL}/api/diary/entry`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          date: selectedDate,
          meal_type: currentMealType,
          food_id: foodData.food_id,
          custom_food_name: foodData.name,
          grams: foodData.grams,
          calories: foodData.calories,
          protein: foodData.protein,
          carbs: foodData.carbs,
          fats: foodData.fats,
          fiber: foodData.fiber || 0,
          sugar: foodData.sugar,  // NULL-safe - pass through if available
          // Micronutrients (pass through if available)
          sodium: foodData.sodium,
          potassium: foodData.potassium,
          calcium: foodData.calcium,
          iron: foodData.iron,
          magnesium: foodData.magnesium,
          vitamin_c: foodData.vitamin_c,
          vitamin_d: foodData.vitamin_d,
          vitamin_b12: foodData.vitamin_b12,
          source: foodData.source || 'manual',
          client_request_id: clientRequestId,
          client_ts: clientTs
        })
      });

      if (response.ok) {
        toast.success('Food added to daily!');
        loadDiary(selectedDate);
        dismissFirstFoodHint(); // Dismiss onboarding hint after first food
      } else {
        // Parse error using raw text first (never throws)
        const { message, code } = await parseApiError(response);
        
        // Handle based on error code
        if (isFreePlanLimit(code)) {
          toast.error(message);
          setCurrentView('pricing');
        } else if (isRateLimit(code)) {
          toast.info('Please wait a moment before trying again.');
        } else if (isDuplicateEntry(code)) {
          toast.info('Already added.');
        } else {
          toast.error(message);
        }
      }
    } catch (err) {
      // Fetch threw - true network error (offline, timeout, DNS failure)
      toast.error('Network error. Please check your connection.');
    } finally {
      submittingRef.current[itemKey] = false;
      setSubmittingItems(prev => ({ ...prev, [itemKey]: false }));
    }
  };

  const handleDeleteEntry = async (entryId) => {
    try {
      const response = await fetch(`${API_URL}/api/diary/entry/${entryId}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      });

      if (response.ok) {
        toast.success('Entry deleted');
        loadDiary(selectedDate);
      } else if (response.status === 403 || response.status === 429) {
        // Rate limit reached
        const errorData = await response.json();
        toast.error(getLimitErrorMessage(errorData));
      } else {
        toast.error('Failed to delete entry');
      }
    } catch (err) {
      toast.error('Network error. Please try again.');
    }
  };

  const handleEditEntry = (entry) => {
    setEditingEntry(entry.entry_id);
    // Convert grams to display units for editing
    if (unitsSystem === 'imperial') {
      const oz = UnitConversions.gToOz(entry.grams);
      setEditGrams(parseFloat(oz.toFixed(1)).toString());
    } else {
      setEditGrams(Math.round(entry.grams).toString());
    }
    // Dismiss edit hint after first use
    dismissEditHint();
    // Focus will be handled by useEffect after render
  };

  // Focus edit input when editingEntry changes (explicit edit action only)
  useEffect(() => {
    if (editingEntry && editInputRef.current) {
      // Small delay to ensure DOM is ready on iOS Safari
      const timer = setTimeout(() => {
        editInputRef.current?.focus();
        editInputRef.current?.select();
      }, 50);
      return () => clearTimeout(timer);
    }
  }, [editingEntry]);

  const handleSaveEdit = async (entryId) => {
    // Prevent double-saving (from Enter + onBlur firing together)
    if (isSavingEdit) return;
    
    // Convert from display units back to grams for storage
    let newGrams;
    if (unitsSystem === 'imperial') {
      newGrams = UnitConversions.ozToG(parseFloat(editGrams));
    } else {
      newGrams = parseFloat(editGrams);
    }
    if (!newGrams || newGrams <= 0) {
      toast.error('Please enter grams greater than 0');
      return;
    }

    setIsSavingEdit(true);
    
    try {
      const response = await fetch(`${API_URL}/api/diary/entry/${entryId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ grams: newGrams })
      });

      if (response.ok) {
        toast.success('Entry updated');
        setEditingEntry(null);
        setEditGrams('');
        loadDiary(selectedDate);
      } else if (response.status === 403 || response.status === 429) {
        // Rate limit reached
        const errorData = await response.json();
        toast.error(getLimitErrorMessage(errorData));
      } else {
        toast.error('Failed to update entry');
      }
    } catch (err) {
      toast.error('Network error. Please try again.');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleCancelEdit = () => {
    setEditingEntry(null);
    setEditGrams('');
  };

  // Update meal type for an entry
  const handleUpdateMealType = async (entryId, newMealType) => {
    try {
      const response = await fetch(`${API_URL}/api/diary/entry/${entryId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ meal_type: newMealType })
      });

      if (response.ok) {
        toast.success(`Moved to ${newMealType.charAt(0).toUpperCase() + newMealType.slice(1)}`);
        setEditingMealEntry(null);
        loadDiary(selectedDate);
      } else if (response.status === 403 || response.status === 429) {
        // Rate limit reached
        const errorData = await response.json();
        toast.error(getLimitErrorMessage(errorData));
      } else {
        toast.error('Failed to update meal type');
      }
    } catch (err) {
      toast.error('Network error. Please try again.');
    }
  };

  const handleGenerateSmartMeal = async () => {
    setGeneratingSmartMeal(true);
    try {
      const response = await fetch(`${API_URL}/api/diary/generate-smart-meal?date=${selectedDate}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        }
      });

      if (response.ok) {
        const data = await response.json();
        setSmartMealSuggestions(data);
        setShowSmartMealModal(true);
      } else {
        toast.error('Failed to generate meal suggestions');
      }
    } catch (err) {
      toast.error('Network error');
    } finally {
      setGeneratingSmartMeal(false);
    }
  };

  const handleAddSmartMealToDiary = async (suggestion) => {
    // Use suggestion title as unique key
    const mealKey = `smart-meal-${suggestion.title}`;
    
    // Synchronous check using ref (state updates are async)
    if (submittingRef.current[mealKey]) return;
    
    // Immediately mark as submitting (synchronous)
    submittingRef.current[mealKey] = true;
    setSubmittingItems(prev => ({ ...prev, [mealKey]: true }));
    
    try {
      // Add each food from the suggestion to diary
      for (const food of suggestion.foods) {
        // Generate unique idempotency key for each food item
        const clientRequestId = crypto.randomUUID();
        const clientTs = new Date().toISOString();
        
        const response = await fetch(`${API_URL}/api/diary/entry`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify({
            date: selectedDate,
            meal_type: 'snack',
            food_id: food.foodId,
            custom_food_name: food.name,
            grams: food.grams,
            calories: food.calories,
            protein: food.protein,
            carbs: food.carbs,
            fats: food.fats,
            fiber: food.fiber || 0,
            source: 'ai_generated',
            client_request_id: clientRequestId,
            client_ts: clientTs
          })
        });

        if (!response.ok) {
          // Parse error using raw text first (never throws)
          const { message, code } = await parseApiError(response);
          
          // Handle based on error code
          if (isFreePlanLimit(code)) {
            toast.error(message);
            setCurrentView('pricing');
          } else if (isRateLimit(code)) {
            toast.info('Please wait a moment before trying again.');
          } else if (isDuplicateEntry(code)) {
            toast.info('Already added.');
          } else {
            toast.error(message);
          }
          return; // Stop adding more foods on error
        }
      }

      toast.success('Meal added to daily!');
      setShowSmartMealModal(false);
      loadDiary(selectedDate);
    } catch (err) {
      // True network error (fetch threw)
      toast.error('Network error. Please check your connection.');
    } finally {
      submittingRef.current[mealKey] = false;
      setSubmittingItems(prev => ({ ...prev, [mealKey]: false }));
    }
  };

  const handleWeightUnitToggle = (unit) => {
    if (unit === weightUnit || !weightValue) {
      setWeightUnit(unit);
      localStorage.setItem('weightUnit', unit);
      return;
    }

    const currentValue = parseFloat(weightValue);
    if (isNaN(currentValue)) {
      setWeightUnit(unit);
      localStorage.setItem('weightUnit', unit);
      return;
    }

    let convertedValue;
    if (unit === 'lbs') {
      // Converting from kg to lbs
      convertedValue = currentValue * 2.20462;
    } else {
      // Converting from lbs to kg
      convertedValue = currentValue * 0.453592;
    }

    setWeightValue(convertedValue.toFixed(1));
    setWeightUnit(unit);
    localStorage.setItem('weightUnit', unit);
  };

  const handleLogWeight = async () => {
    if (!weightValue) return;
    
    // Convert to kg if in lbs
    let weightInKg = parseFloat(weightValue);
    if (weightUnit === 'lbs') {
      weightInKg = weightInKg * 0.453592;
    }

    try {
      const response = await fetch(`${API_URL}/api/weight`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          date: selectedDate,
          weight_kg: weightInKg
        })
      });

      if (response.ok) {
        toast.success('Weight logged!');
        setShowWeightModal(false);
        setWeightValue('');
        // Reload weight history to update the chart
        loadWeightHistory();
      }
    } catch (err) {
      toast.error('Failed to log weight');
    }
  };

  const handleProductFound = (product) => {
    // Barcode Policy: Always show ProductResult
    // ProductResult now handles incomplete data inline with warning + action buttons
    // No blocking modal, no extra screens - just inline helper text
    console.log('[BARCODE] Product found:', product.product_name || product.name);
    console.log('[BARCODE] Source:', product.source);
    
    // Check if completely missing nutrition (all zeros) - direct to manual input
    const hasAnyNutrition = (
      (product.calories_per_100g && product.calories_per_100g > 0) ||
      (product.protein_per_100g && product.protein_per_100g > 0) ||
      (product.carbs_per_100g && product.carbs_per_100g > 0) ||
      (product.fats_per_100g && product.fats_per_100g > 0)
    );
    
    if (!hasAnyNutrition) {
      // Completely missing nutrition - go directly to manual input
      console.log('[BARCODE] No nutrition data at all, showing manual input');
      setProductMissingNutrition(product);
      setShowManualNutritionInput(true);
    } else {
      // Has some nutrition - show ProductResult (which handles incomplete cases inline)
      setScannedProduct(product);
      setShowProductResult(true);
    }
  };

  // Handle saving custom nutrition for a barcode with missing data
  const handleSaveCustomNutrition = async (customNutrition) => {
    if (!productMissingNutrition) return;
    
    try {
      const response = await fetch(`${API_URL}/api/barcode/custom-nutrition`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          barcode: productMissingNutrition.barcode,
          product_name: productMissingNutrition.product_name || productMissingNutrition.name || 'Unknown Product',
          calories_per_100g: customNutrition.calories,
          protein_per_100g: customNutrition.protein || 0,
          carbs_per_100g: customNutrition.carbs || 0,
          fats_per_100g: customNutrition.fats || 0
        })
      });
      
      if (response.ok) {
        const savedProduct = await response.json();
        toast.success('Nutrition data saved successfully!');
        
        // Now show ProductResult with the updated data
        setShowManualNutritionInput(false);
        setScannedProduct({
          ...productMissingNutrition,
          calories_per_100g: customNutrition.calories,
          protein_per_100g: customNutrition.protein || 0,
          carbs_per_100g: customNutrition.carbs || 0,
          fats_per_100g: customNutrition.fats || 0,
          source: 'user_custom'
        });
        setProductMissingNutrition(null);
        setShowProductResult(true);
      } else {
        const error = await response.json();
        toast.error(error.detail || 'Failed to save nutrition data');
      }
    } catch (err) {
      console.error('Error saving custom nutrition:', err);
      toast.error('Failed to save nutrition data');
    }
  };

  const handleAddScannedProduct = async (productData) => {
    // Use product name as unique key
    const productKey = `scanned-${productData.name}`;
    
    // Synchronous check using ref (state updates are async)
    if (submittingRef.current[productKey]) return;
    
    // Immediately mark as submitting (synchronous)
    submittingRef.current[productKey] = true;
    setSubmittingItems(prev => ({ ...prev, [productKey]: true }));
    
    // Generate idempotency key
    const clientRequestId = crypto.randomUUID();
    const clientTs = new Date().toISOString();
    
    try {
      const response = await fetch(`${API_URL}/api/diary/entry`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          date: selectedDate,
          meal_type: 'snack',
          custom_food_name: productData.name,
          grams: productData.grams,
          calories: productData.calories,
          protein: productData.protein,
          carbs: productData.carbs,
          fats: productData.fats,
          source: 'openfoodfacts',
          client_request_id: clientRequestId,
          client_ts: clientTs
        })
      });

      if (response.ok) {
        toast.success(`Added ${productData.name} to daily!`);
        loadDiary(selectedDate);
        setShowProductResult(false);
        setScannedProduct(null);
      } else {
        let errorData = null;
        try {
          errorData = await response.json();
        } catch {}
        const errorMsg = getErrorMessage(errorData);
        toast.error(errorMsg || 'Request failed. Please try again.');
      }
    } catch (err) {
      toast.error('Network error. Please check your connection.');
    } finally {
      submittingRef.current[productKey] = false;
      setSubmittingItems(prev => ({ ...prev, [productKey]: false }));
    }
  };

  const calorieTarget = user?.profile?.calorie_target || 2000;
  const proteinTarget = user?.daily_protein_target || user?.profile?.daily_protein_target || (user?.profile?.weight ? user.profile.weight * 1.6 : 120);
  const totalCalories = diaryData?.totals?.calories || 0;
  const totalProtein = diaryData?.totals?.protein || 0;
  const calorieProgress = (totalCalories / calorieTarget) * 100;
  const proteinProgress = (totalProtein / proteinTarget) * 100;
  const visualProgress = Math.min(totalCalories / calorieTarget, 1); // Clamped to 1.0 for visual
  const circumference = 314.16; // 2 * π * 50 (radius)
  const caloriesOver = Math.max(0, totalCalories - calorieTarget);
  const isOverTarget = calorieProgress > 100;
  
  // Professional Targets - get effective targets
  // Targets are always enabled - show status if user has targets set
  const targetsEnabled = true;
  const macroTargets = user?.targets_settings?.macro_targets || {};
  const microTargets = user?.targets_settings?.micro_targets || {};
  
  // Effective macro targets (custom or profile defaults)
  // Sugar target: independent limit, default 50g (NOT derived from carbs)
  const defaultSugarTarget = 50;
  
  const effectiveTargets = {
    calories: macroTargets.calories_kcal || user?.profile?.calorie_target,
    protein: macroTargets.protein_g || user?.profile?.daily_protein_target,
    carbs: macroTargets.carbs_g || user?.profile?.daily_carb_target,
    fat: macroTargets.fat_g || user?.profile?.daily_fat_target,
    fiber: macroTargets.fiber_g || user?.profile?.daily_fiber_target,
    sugar: macroTargets.sugar_g || user?.profile?.daily_sugar_target || defaultSugarTarget
  };
  
  // Helper: Get target status text (Low/OK/High)
  const getTargetStatus = (intake, target) => {
    if (!target || target === 0) return null;
    const percent = (intake / target) * 100;
    if (percent < 80) return { label: 'Low', color: '#f59e0b' };
    if (percent > 110) return { label: 'High', color: '#ef4444' };
    return { label: 'OK', color: '#22c55e' };
  };
  
  // STRICT Color Logic for Daily Status
  // 0-49%: Light Blue "Early", 50-79%: Blue "In progress", 79-100%: Green "On track"
  // 100-110%: Orange "Slightly over", >110%: Red "Off track"
  const getDailyStatus = () => {
    // If no entries logged, return neutral
    if ((diaryData?.totals?.entry_count || 0) === 0) {
      return { status: 'neutral', label: 'No entries yet', color: '#6b7280', ringColor: '#94a3b8' };
    }
    
    // 0-49%: Light Blue - Early
    if (calorieProgress < 50) {
      return { status: 'early', label: 'Early', color: '#93c5fd', ringColor: '#93c5fd' };
    }
    
    // 50-79%: Blue - In progress
    if (calorieProgress >= 50 && calorieProgress < 79) {
      return { status: 'in-progress', label: 'In progress', color: '#3b82f6', ringColor: '#3b82f6' };
    }
    
    // 79-100%: Green - On track
    if (calorieProgress >= 79 && calorieProgress <= 100) {
      return { status: 'on-track', label: 'On track', color: '#22c55e', ringColor: '#22c55e' };
    }
    
    // 100-110%: Orange - Slightly over
    if (calorieProgress > 100 && calorieProgress <= 110) {
      return { status: 'slightly-over', label: 'Slightly over', color: '#f59e0b', ringColor: '#f59e0b' };
    }
    
    // >110%: Red - Off track
    return { status: 'off-track', label: 'Off track', color: '#ef4444', ringColor: '#ef4444' };
  };
  
  const dailyStatus = getDailyStatus();
  
  // Activity balance options - professional behavior + edge cases
  // surplus_kcal = max(0, consumed_kcal - target_kcal)
  const getBalanceOptions = () => {
    // Precise surplus calculation
    const surplusKcal = Math.max(0, totalCalories - calorieTarget);
    
    // Hide if no surplus
    if (surplusKcal <= 0) return null;
    
    // Large surplus (>800): show neutral message instead of minutes
    if (surplusKcal > 800) {
      return { 
        surplus: surplusKcal,
        isLargeSurplus: true 
      };
    }
    
    // Dynamic calculation: minutes = surplus_kcal / kcal_per_min
    // Round to nearest whole minute, min 1
    const walking = Math.max(1, Math.round(surplusKcal / 4));
    const cycling = Math.max(1, Math.round(surplusKcal / 7));
    const jogging = Math.max(1, Math.round(surplusKcal / 10));
    
    return { 
      surplus: surplusKcal,
      walking, 
      cycling, 
      jogging,
      isLargeSurplus: false
    };
  };
  
  const balanceOptions = getBalanceOptions();
  
  // End-of-day Summary Logic (shows after 21:00 local time)
  const getEndOfDaySummary = () => {
    const now = new Date();
    const currentHour = now.getHours();
    const isToday = selectedDate === now.toISOString().split('T')[0];
    const isPastDate = selectedDate < now.toISOString().split('T')[0];
    
    // Show summary for past dates OR if it's after 21:00 on the selected date
    if (!isPastDate && !(isToday && currentHour >= 21)) {
      return null;
    }
    
    // No entries - no summary
    if ((diaryData?.totals?.entry_count || 0) === 0) {
      return null;
    }
    
    const calorieDiff = totalCalories - calorieTarget;
    
    // Build summary sentence - use 2% tolerance for "met target"
    if (Math.abs(calorieDiff) <= calorieTarget * 0.02) {
      // Within 2% - on target
      return 'You met your calorie target today.';
    } else if (calorieDiff < 0) {
      return `You were under target by ${Math.abs(Math.round(calorieDiff))} kcal today.`;
    } else {
      return `You exceeded your calorie target by ${Math.round(calorieDiff)} kcal.`;
    }
  };
  
  const endOfDaySummary = getEndOfDaySummary();
  
  // Consistency flag (for reports - loggedToday boolean)
  const loggedToday = (diaryData?.totals?.entry_count || 0) > 0;

  const mealTypes = [
    { key: 'breakfast', label: 'Breakfast' },
    { key: 'lunch', label: 'Lunch' },
    { key: 'dinner', label: 'Dinner' },
    { key: 'snack', label: 'Snacks' }
  ];

  return (
    <div className="diary-container">
      <div className="diary-header">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '4px' }}>
            <h1 className="heading-1" style={{ margin: 0 }}>Daily Log</h1>
            {/* Daily Status Badge */}
            {dailyStatus.status !== 'neutral' && (
              <span style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '4px 12px',
                borderRadius: '16px',
                fontSize: '13px',
                fontWeight: '500',
                backgroundColor: dailyStatus.status === 'on-track' ? '#dcfce7' : 
                                 dailyStatus.status === 'early' ? '#e0f2fe' :
                                 dailyStatus.status === 'in-progress' ? '#dbeafe' :
                                 dailyStatus.status === 'slightly-over' ? '#fef3c7' : 
                                 dailyStatus.status === 'off-track' ? '#fee2e2' : '#f3f4f6',
                color: dailyStatus.color
              }}>
                <span style={{ fontSize: '10px' }}>●</span>
                {dailyStatus.label}
              </span>
            )}
          </div>
          <p className="body-large" style={{ margin: 0 }}>Track your daily food intake</p>
          <p style={{ margin: '4px 0 0 0', fontSize: '13px', color: 'var(--text-secondary)' }}>
            Add food anytime — we'll organize it for you.
          </p>
        </div>
        
        <div className="diary-actions">
          {/* Primary action row */}
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
            <button 
              className="btn-primary"
              onClick={handleQuickAddFood}
              style={{ padding: '10px 20px', fontSize: '15px' }}
            >
              + Add Food
            </button>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="date-input"
            />
          </div>
          
          {/* Secondary actions row */}
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', marginTop: '10px' }}>
            <button 
              className="btn-secondary btn-small"
              onClick={() => {
                if (userHasAdvancedAccess) {
                  setShowBarcodeScanner(true);
                } else {
                  setShowBarcodePaywall(true);
                }
              }}
            >
              📷 Scan Barcode
            </button>
            <button 
              className="btn-secondary btn-small"
              onClick={() => setShowWeightModal(true)}
            >
              Log Weight
            </button>
          </div>
        </div>
      </div>

      {/* Daily Summary - Premium Design */}
      <div className="diary-summary-premium">
        <div className="summary-grid">
          <div className="calorie-ring-wrapper" style={{position: 'relative', width: '160px', height: '160px', maxWidth: '160px', maxHeight: '160px', overflow: 'visible', flexShrink: 0}}>
            <svg className="progress-ring-svg" viewBox="0 0 120 120">
              <circle
                className="progress-ring-bg"
                cx="60"
                cy="60"
                r="50"
                fill="none"
                stroke="#e5e7eb"
                strokeWidth="8"
              />
              <circle
                className="progress-ring-fill"
                cx="60"
                cy="60"
                r="50"
                fill="none"
                stroke={dailyStatus.ringColor}
                strokeWidth="8"
                strokeDasharray={`${visualProgress * circumference} ${circumference}`}
                strokeLinecap="butt"
                transform="rotate(-90 60 60)"
              />
            </svg>
            <div className="ring-content" style={{ 
              position: 'absolute', 
              top: '50%', 
              left: '50%', 
              transform: 'translate(-50%, -50%)',
              textAlign: 'center',
              zIndex: 10
            }}>
              <div style={{ fontSize: '28px', fontWeight: '700', color: 'var(--text-primary)', lineHeight: 1 }}>
                {Math.round(totalCalories)}
              </div>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)', margin: '4px 0 2px' }}>
                of {calorieTarget}
              </div>
              <div style={{ fontSize: '11px', color: dailyStatus.color, fontWeight: '500' }}>
                {isOverTarget ? (
                  `+${Math.round(caloriesOver)} kcal over`
                ) : (
                  `${Math.round(calorieProgress)}% of target`
                )}
              </div>
              <div style={{ 
                fontSize: '10px', 
                fontWeight: '600', 
                color: dailyStatus.color,
                marginTop: '2px',
                textTransform: 'uppercase',
                letterSpacing: '0.5px'
              }}>
                {dailyStatus.label}
              </div>
            </div>
          </div>
          
          {/* Balance options - professional behavior + edge cases */}
          {balanceOptions && (
            <div style={{
              background: 'var(--bg-section)',
              borderRadius: '10px',
              padding: '14px 16px',
              marginTop: '12px'
            }}>
              <div style={{ 
                fontSize: '13px', 
                fontWeight: '600', 
                color: 'var(--text-primary)',
                marginBottom: '4px'
              }}>
                Balance options
                <span style={{ fontWeight: '400', color: 'var(--text-muted)', fontSize: '11px', marginLeft: '6px' }}>(optional)</span>
              </div>
              
              {balanceOptions.isLargeSurplus ? (
                // Large surplus (>800 kcal): show neutral message only
                <div style={{ 
                  fontSize: '13px', 
                  color: 'var(--text-secondary)',
                  lineHeight: '1.5'
                }}>
                  Large surplus today. Consider balancing across the next few days.
                </div>
              ) : (
                // Normal surplus (≤800 kcal): show activity minutes
                <>
                  <div style={{ 
                    fontSize: '12px', 
                    color: 'var(--text-secondary)',
                    marginBottom: '10px'
                  }}>
                    To offset +{balanceOptions.surplus} kcal, approximately:
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <div style={{ fontSize: '13px', color: 'var(--text-primary)' }}>
                      🚶 ~{balanceOptions.walking} min walking
                    </div>
                    <div style={{ fontSize: '13px', color: 'var(--text-primary)' }}>
                      🚴 ~{balanceOptions.cycling} min cycling
                    </div>
                    <div style={{ fontSize: '13px', color: 'var(--text-primary)' }}>
                      🏃 ~{balanceOptions.jogging} min jogging
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
          
          <div className="summary-stats">
            <div className="stat-row">
              <div className="stat-card-mini consumed">
                <div className="stat-icon">✓</div>
                <div className="stat-content">
                  <div className="stat-value">{Math.round(totalCalories)}</div>
                  <div className="stat-label">Consumed</div>
                </div>
              </div>
              
              <div className="stat-card-mini remaining">
                <div className="stat-icon">{isOverTarget ? '⚠️' : '⚡'}</div>
                <div className="stat-content">
                  <div className="stat-value" style={isOverTarget ? { color: dailyStatus.color } : {}}>
                    {isOverTarget ? `+${Math.round(caloriesOver)}` : Math.round(calorieTarget - totalCalories)}
                  </div>
                  <div className="stat-label">{isOverTarget ? 'Over' : 'Remaining'}</div>
                </div>
              </div>
            </div>
            
            <div className="macros">
              <div className="macro-card">
                <div className="macro-icon-circle protein">💪</div>
                <div className="macro-content">
                  <span className="macro-value-premium">{Math.round(diaryData?.totals?.protein || 0)}g</span>
                  <span className="macro-label-premium">
                    Protein
                    {targetsEnabled && effectiveTargets.protein && (
                      <span style={{ marginLeft: '4px', fontSize: '10px', color: 'var(--text-muted)' }}>
                        / {Math.round(effectiveTargets.protein)}g
                        {(() => {
                          const status = getTargetStatus(diaryData?.totals?.protein || 0, effectiveTargets.protein);
                          return status ? <span style={{ marginLeft: '4px', color: status.color, fontWeight: '500' }}>{status.label}</span> : null;
                        })()}
                      </span>
                    )}
                  </span>
                </div>
              </div>
              <div className="macro-card">
                <div className="macro-icon-circle carbs">🌾</div>
                <div className="macro-content">
                  <span className="macro-value-premium">{Math.round(diaryData?.totals?.carbs || 0)}g</span>
                  <span className="macro-label-premium">
                    Carbs
                    {targetsEnabled && effectiveTargets.carbs && (
                      <span style={{ marginLeft: '4px', fontSize: '10px', color: 'var(--text-muted)' }}>
                        / {Math.round(effectiveTargets.carbs)}g
                        {(() => {
                          const status = getTargetStatus(diaryData?.totals?.carbs || 0, effectiveTargets.carbs);
                          return status ? <span style={{ marginLeft: '4px', color: status.color, fontWeight: '500' }}>{status.label}</span> : null;
                        })()}
                      </span>
                    )}
                  </span>
                </div>
              </div>
              <div className="macro-card">
                <div className="macro-icon-circle fats">🥑</div>
                <div className="macro-content">
                  <span className="macro-value-premium">{Math.round(diaryData?.totals?.fats || 0)}g</span>
                  <span className="macro-label-premium">
                    Fats
                    {targetsEnabled && effectiveTargets.fat && (
                      <span style={{ marginLeft: '4px', fontSize: '10px', color: 'var(--text-muted)' }}>
                        / {Math.round(effectiveTargets.fat)}g
                        {(() => {
                          const status = getTargetStatus(diaryData?.totals?.fats || 0, effectiveTargets.fat);
                          return status ? <span style={{ marginLeft: '4px', color: status.color, fontWeight: '500' }}>{status.label}</span> : null;
                        })()}
                      </span>
                    )}
                  </span>
                </div>
              </div>
              <div className="macro-card">
                <div className="macro-icon-circle fiber">🌿</div>
                <div className="macro-content">
                  <span className="macro-value-premium">{Math.round(diaryData?.totals?.fiber || 0)}g</span>
                  <span className="macro-label-premium">
                    Fiber
                    {targetsEnabled && effectiveTargets.fiber && (
                      <span style={{ marginLeft: '4px', fontSize: '10px', color: 'var(--text-muted)' }}>
                        / {Math.round(effectiveTargets.fiber)}g
                        {(() => {
                          const status = getTargetStatus(diaryData?.totals?.fiber || 0, effectiveTargets.fiber);
                          return status ? <span style={{ marginLeft: '4px', color: status.color, fontWeight: '500' }}>{status.label}</span> : null;
                        })()}
                      </span>
                    )}
                  </span>
                </div>
              </div>
              {/* Sugar Card - Always show with target (like other macros) */}
              <div className="macro-card">
                <div className="macro-icon-circle sugar">🍬</div>
                <div className="macro-content">
                  <span className="macro-value-premium">{Math.round(diaryData?.totals?.sugar || 0)}g</span>
                  <span className="macro-label-premium">
                    Sugar
                    {targetsEnabled && effectiveTargets.sugar && (
                      <span style={{ marginLeft: '4px', fontSize: '10px', color: 'var(--text-muted)' }}>
                        / {Math.round(effectiveTargets.sugar)}g
                        {(() => {
                          const status = getTargetStatus(diaryData?.totals?.sugar || 0, effectiveTargets.sugar);
                          return status ? <span style={{ marginLeft: '4px', color: status.color, fontWeight: '500' }}>{status.label}</span> : null;
                        })()}
                      </span>
                    )}
                  </span>
                </div>
              </div>
            </div>
            
            {/* Micronutrients Section */}
            <MicronutrientsSection totals={diaryData?.totals} targetsEnabled={targetsEnabled} microTargets={microTargets} />
            
            {/* Water Intake Card - Advanced OR connected to professional */}
            {canAccessHydrationAllergies && (() => {
              // Conversion: 1 ml = 0.033814 fl oz
              const mlToFlOz = (ml) => (ml * 0.033814).toFixed(1);
              const isImperial = unitsSystem === 'imperial';
              const waterPresets = isImperial
                ? [{ ml: 237, label: '+8 oz' }]  // 8 fl oz = 237 ml
                : [{ ml: 250, label: '+250 ml' }];
              const formatWater = (ml) => {
                if (isImperial) {
                  const flOz = ml * 0.033814;
                  return `${flOz.toFixed(1)} fl oz`;
                }
                return ml >= 1000 ? `${(ml / 1000).toFixed(1)} L` : `${ml} ml`;
              };
              const decrementAmount = isImperial ? 237 : 250;
              const decrementLabel = isImperial ? '8 oz' : '250';
              const progressPct = waterGoalMl > 0 ? Math.min(100, Math.round((waterMl / waterGoalMl) * 100)) : 0;
              const progressColor = progressPct >= 100 ? '#22c55e' : (progressPct >= 50 ? '#f59e0b' : '#ef4444');
              
              return (
            <div data-testid="water-intake-card" style={{
              background: 'var(--bg-section)',
              borderRadius: '10px',
              padding: '14px 16px',
              marginTop: '16px',
              border: '1px solid #bae6fd'
            }}>
              {/* Header: Title + Goal */}
              <div style={{ 
                display: 'flex', 
                justifyContent: 'space-between', 
                alignItems: 'center',
                marginBottom: '8px'
              }}>
                <span style={{ 
                  fontSize: '13px', 
                  fontWeight: '600', 
                  color: '#0369a1',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}>
                  💧 Hydration
                </span>
                <button
                  data-testid="edit-water-goal-btn"
                  onClick={() => {
                    setWaterGoalInput(isImperial ? mlToFlOz(waterGoalMl) : String(waterGoalMl));
                    setShowWaterGoalModal(true);
                  }}
                  style={{ 
                    fontSize: '11px', 
                    color: '#64748b',
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    padding: '2px 6px',
                    borderRadius: '4px'
                  }}
                  title="Edit water goal"
                >
                  Goal: {formatWater(waterGoalMl)} ✏️
                </button>
              </div>
              
              {/* Progress Bar */}
              <div style={{ marginBottom: '10px' }}>
                <div style={{ 
                  display: 'flex', 
                  justifyContent: 'space-between', 
                  alignItems: 'center',
                  marginBottom: '4px'
                }}>
                  <button
                    data-testid="edit-water-logged-btn"
                    onClick={() => {
                      setWaterModalInput(isImperial ? mlToFlOz(waterMl) : String(waterMl));
                      setShowWaterModal(true);
                    }}
                    style={{ 
                      fontSize: '14px', 
                      fontWeight: '600', 
                      color: 'var(--text-primary)',
                      background: 'none',
                      border: 'none',
                      cursor: 'pointer',
                      padding: '0'
                    }}
                    title="Click to edit logged water"
                  >
                    {formatWater(waterMl)}
                  </button>
                  <span style={{ 
                    fontSize: '12px', 
                    fontWeight: '600',
                    color: progressColor
                  }}>
                    {progressPct}%
                  </span>
                </div>
                <div style={{
                  height: '8px',
                  background: '#e0f2fe',
                  borderRadius: '4px',
                  overflow: 'hidden'
                }}>
                  <div style={{
                    height: '100%',
                    width: `${progressPct}%`,
                    background: progressColor,
                    borderRadius: '4px',
                    transition: 'width 0.3s ease'
                  }} />
                </div>
              </div>
              
              {waterMl > 10000 && (
                <div style={{ fontSize: '11px', color: '#d97706', marginBottom: '8px' }}>
                  ⚠️ High intake - verify this is correct
                </div>
              )}
              
              {/* Quick Adjust Buttons */}
              <div style={{ display: 'flex', gap: '6px' }}>
                <button
                  data-testid="water-decrement-btn"
                  onClick={() => saveWater(-decrementAmount)}
                  disabled={savingWater || waterMl < decrementAmount}
                  style={{
                    padding: '8px 12px',
                    background: waterMl >= decrementAmount ? '#fee2e2' : '#f3f4f6',
                    border: '1px solid #fecaca',
                    borderRadius: '6px',
                    fontSize: '12px',
                    fontWeight: '500',
                    color: waterMl >= decrementAmount ? '#dc2626' : '#9ca3af',
                    cursor: savingWater || waterMl < decrementAmount ? 'not-allowed' : 'pointer'
                  }}
                >
                  −{decrementLabel}
                </button>
                {waterPresets.map(preset => (
                  <button
                    key={preset.ml}
                    data-testid={`water-add-${preset.ml}-btn`}
                    onClick={() => saveWater(preset.ml)}
                    disabled={savingWater}
                    style={{
                      flex: 1,
                      padding: '8px 4px',
                      background: 'var(--bg-card)',
                      border: '1px solid #bae6fd',
                      borderRadius: '6px',
                      fontSize: '12px',
                      fontWeight: '500',
                      color: '#0369a1',
                      cursor: savingWater ? 'wait' : 'pointer'
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
              );
            })()}
            
            
            {/* Professional Note Card - Professional only */}
            {isProfessional && (
            <div style={{
              background: 'var(--bg-section)',
              borderRadius: '10px',
              padding: '14px 16px',
              marginTop: '16px',
              border: '1px solid #bbf7d0'
            }}>
              <div style={{ 
                display: 'flex', 
                justifyContent: 'space-between', 
                alignItems: 'center',
                marginBottom: nutritionistNote?.note_text ? '8px' : '0'
              }}>
                <span style={{ 
                  fontSize: '13px', 
                  fontWeight: '600', 
                  color: '#166534',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}>
                  📋 Professional Note
                </span>
                <button
                  onClick={() => {
                    setNutritionistNoteText(nutritionistNote?.note_text || '');
                    setShowNutritionistNoteModal(true);
                  }}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#15803d',
                    fontSize: '12px',
                    cursor: 'pointer',
                    padding: '2px 6px'
                  }}
                >
                  {nutritionistNote?.note_text ? 'Edit' : 'Add'}
                </button>
              </div>
              {nutritionistNote?.note_text ? (
                <p style={{ 
                  margin: 0, 
                  fontSize: '13px', 
                  color: 'var(--text-primary)',
                  lineHeight: '1.5'
                }}>
                  {nutritionistNote.note_text}
                </p>
              ) : (
                <p style={{ 
                  margin: 0, 
                  fontSize: '12px', 
                  color: '#6b7280',
                  fontStyle: 'italic'
                }}>
                  No note for today
                </p>
              )}
            </div>
            )}
          </div>
        </div>
      </div>

      {/* End-of-Day Summary */}
      {endOfDaySummary && (
        <div style={{
          background: 'var(--bg-section)',
          borderRadius: '10px',
          padding: '14px 18px',
          marginBottom: '20px',
          borderLeft: `3px solid ${dailyStatus.color}`
        }}>
          <p style={{
            margin: 0,
            fontSize: '14px',
            color: 'var(--text-primary)',
            fontWeight: '500'
          }}>
            {endOfDaySummary}
          </p>
        </div>
      )}

      {/* Week Consistency Summary (text-only) */}
      <div style={{
        textAlign: 'center',
        padding: '12px 0',
        fontSize: '13px',
        color: 'var(--text-secondary)'
      }}>
        {weekConsistency.daysLogged === 0 
          ? 'No days logged this week yet.'
          : `Logged ${weekConsistency.daysLogged}/7 days this week`
        }
      </div>

      {/* Weight Tracking */}
      {weightHistory.length > 0 && (
        <WeightChart 
          weightHistory={weightHistory} 
          goalWeight={user?.profile?.weight}
        />
      )}

      {/* Meals */}
      {loading ? (
        <div className="loading-state">
          <div className="spinner"></div>
        </div>
      ) : (
        <div className="diary-meals">
          {/* First Success Message - shows once after first entry ever */}
          {showFirstSuccessMessage && (
            <div style={{
              background: 'rgba(34, 197, 94, 0.1)',
              border: '1px solid rgba(34, 197, 94, 0.3)',
              borderRadius: '10px',
              padding: '12px 16px',
              marginBottom: '16px',
              textAlign: 'center'
            }}>
              <p style={{ 
                margin: 0, 
                fontSize: '14px', 
                color: '#16a34a',
                fontWeight: '500'
              }}>
                Nice! Your first entry is logged.
              </p>
            </div>
          )}

          {/* Global Empty State - shows ONLY when entire day has 0 foods */}
          {diaryData?.totals?.entry_count === 0 && !showFirstSuccessMessage && (
            <div style={{
              background: 'var(--bg-card)',
              borderRadius: '16px',
              padding: '40px 24px',
              marginBottom: '24px',
              textAlign: 'center',
              border: '1px solid var(--border-light)',
              boxShadow: '0 2px 8px rgba(0, 0, 0, 0.04)'
            }}>
              <p style={{ 
                margin: '0', 
                fontSize: '15px', 
                color: 'var(--text-secondary)',
                fontWeight: '500'
              }}>
                No foods logged today
              </p>
            </div>
          )}

          {/* Edit Hint - subtle hint for editing quantities */}
          {showEditHint && diaryData?.totals?.entry_count > 0 && (
            <p style={{
              fontSize: '12px',
              color: 'var(--text-secondary)',
              textAlign: 'center',
              margin: '0 0 12px 0'
            }}>
              Tap the quantity to edit
            </p>
          )}
          
          {/* Meal sections - only render when day has at least 1 entry (avoids duplicate with global empty state) */}
          {(diaryData?.totals?.entry_count > 0 || showFirstSuccessMessage) && mealTypes.map(({ key, label }) => {
            const mealEntries = diaryData?.meals?.[key] || [];
            const mealTotal = mealEntries.reduce((sum, entry) => sum + (entry.calories || 0), 0);

            return (
              <div key={key} className="diary-meal-section" style={{
                background: 'var(--bg-card)',
                border: '1px solid #E5E7EB',
                borderRadius: '12px',
                padding: '20px',
                boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
                marginBottom: '12px'
              }}>
                <div className="diary-meal-header">
                  <div>
                    <h3 className="meal-section-title">{label}</h3>
                    <span className="meal-total-cal">{Math.round(mealTotal)} cal</span>
                  </div>
                  {/* Hide "+ Add Food" in meal sections when entire day is empty (global CTA handles it) */}
                  {diaryData?.totals?.entry_count > 0 && (
                    <button
                      className="btn-secondary btn-small"
                      onClick={() => {
                        setCurrentMealType(key);
                        setShowFoodModal(true);
                      }}
                    >
                      + Add Food
                    </button>
                  )}
                </div>

                <div className="diary-entries-grid">
                  {mealEntries.length === 0 ? (
                    <div className="empty-meal-minimal">
                      <span className="empty-meal-label">No items</span>
                    </div>
                  ) : (
                    mealEntries.map((entry) => (
                      <div 
                        key={entry.entry_id} 
                        className="food-entry-card" 
                        style={{
                          backgroundColor: 'white',
                          borderRadius: '8px',
                          padding: '16px',
                          marginBottom: '8px',
                          border: '1px solid var(--border-color)',
                          position: 'relative'
                        }}
                        // Defensive handlers to prevent ANY accidental focus
                        onFocusCapture={(e) => {
                          // Only allow focus on Edit button or its children
                          if (!e.target.closest('[data-allow-focus="true"]')) {
                            e.preventDefault();
                            e.stopPropagation();
                            e.target.blur?.();
                          }
                        }}
                        onTouchStartCapture={(e) => {
                          // Only allow touch on Edit/Delete buttons
                          if (!e.target.closest('[data-allow-focus="true"]')) {
                            // Don't preventDefault here as it breaks scrolling
                            e.stopPropagation();
                          }
                        }}
                      >
                        {/* Non-interactive content layer - NEVER focusable */}
                        <div 
                          style={{
                            pointerEvents: 'none',
                            userSelect: 'none',
                            WebkitUserSelect: 'none',
                            WebkitTouchCallout: 'none',
                            WebkitTapHighlightColor: 'transparent'
                          }}
                          tabIndex={-1}
                          onFocus={(e) => { e.preventDefault(); e.target.blur?.(); }}
                        >
                          {/* Row 1: Food name */}
                          <div style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'flex-start',
                            marginBottom: '6px'
                          }}>
                            <div style={{ flex: 1, paddingRight: '60px' }}>
                              <span style={{
                                fontWeight: '600',
                                fontSize: '15px',
                                color: 'var(--text-primary)',
                                lineHeight: '1.4'
                              }}>
                                {entry.custom_food_name || entry.food_id || entry.food_name}
                              </span>
                              {editingEntry !== entry.entry_id && entry.grams > 0 && (
                                <span style={{
                                  marginLeft: '8px',
                                  fontSize: '13px',
                                  color: 'var(--text-secondary)'
                                }}>
                                  ({UnitConversions.displayFoodAmount(entry.grams, unitsSystem)})
                                </span>
                              )}
                            </div>
                          </div>
                          
                          {/* Row 2: Calories + meal label (display only) */}
                          <div style={{
                            fontSize: '13px',
                            color: 'var(--text-secondary)',
                            marginBottom: '8px',
                            lineHeight: '1.4'
                          }}>
                            <span>{Math.round(entry.calories)} kcal</span>
                            <span style={{ color: '#d1d5db', margin: '0 8px' }}>•</span>
                            <span>{(entry.meal_type || 'snack').charAt(0).toUpperCase() + (entry.meal_type || 'snack').slice(1)}</span>
                          </div>
                          
                          {/* Row 3: Macros */}
                          <div style={{
                            display: 'flex',
                            flexWrap: 'wrap',
                            gap: '12px',
                            fontSize: '13px',
                            color: '#6b7280',
                            lineHeight: '1.5'
                          }}>
                            <span>Protein: {Math.round(entry.protein)}g</span>
                            <span>Carbs: {Math.round(entry.carbs)}g</span>
                            <span>Fats: {Math.round(entry.fats)}g</span>
                            {entry.fiber > 0 && <span>Fiber: {Math.round(entry.fiber)}g</span>}
                          </div>
                          
                          {/* Allergen Warning */}
                          {(() => {
                            const warnings = getAllergenWarnings(entry);
                            if (warnings.length === 0) return null;
                            return (
                              <div style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '6px',
                                marginTop: '8px',
                                padding: '6px 10px',
                                background: '#fef3c7',
                                borderRadius: '6px',
                                fontSize: '12px',
                                color: '#92400e'
                              }}>
                                <span>⚠️</span>
                                <span>Contains: {warnings.map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(', ')}</span>
                              </div>
                            );
                          })()}
                        </div>

                        {/* Interactive elements - absolute positioned */}
                        <div 
                          data-allow-focus="true"
                          style={{
                            position: 'absolute',
                            top: '12px',
                            right: '12px',
                            display: 'flex',
                            gap: '4px',
                            pointerEvents: 'auto'
                          }}
                        >
                          {editingEntry !== entry.entry_id && (
                            <>
                              <button
                                data-allow-focus="true"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleEditEntry(entry);
                                }}
                                title="Edit grams"
                                style={{
                                  background: 'var(--bg-section)',
                                  border: 'none',
                                  padding: '6px 10px',
                                  borderRadius: '6px',
                                  cursor: 'pointer',
                                  fontSize: '12px',
                                  color: 'var(--text-secondary)'
                                }}
                              >
                                ✎ Edit
                              </button>
                              <button
                                data-allow-focus="true"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteEntry(entry.entry_id);
                                }}
                                title="Delete"
                                style={{
                                  background: 'none',
                                  border: 'none',
                                  padding: '6px 8px',
                                  cursor: 'pointer',
                                  fontSize: '16px',
                                  color: 'var(--text-secondary)',
                                  lineHeight: '1'
                                }}
                              >
                                ×
                              </button>
                            </>
                          )}
                        </div>

                        {/* Edit form - only rendered when editing this entry */}
                        {editingEntry === entry.entry_id && (
                          <div 
                            data-allow-focus="true"
                            style={{
                              position: 'absolute',
                              top: '12px',
                              right: '12px',
                              pointerEvents: 'auto'
                            }}
                          >
                            <form 
                              className="edit-grams-inline"
                              onSubmit={(e) => {
                                e.preventDefault();
                                handleSaveEdit(entry.entry_id);
                              }}
                              style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
                            >
                              <input
                                ref={editInputRef}
                                type="number"
                                inputMode="decimal"
                                value={editGrams}
                                onChange={(e) => {
                                  let val = e.target.value;
                                  // Remove leading zeros (but keep single 0 or decimal like 0.5)
                                  if (val.length > 1 && val.startsWith('0') && val[1] !== '.') {
                                    val = val.replace(/^0+/, '');
                                  }
                                  setEditGrams(val);
                                }}
                                onFocus={() => {
                                  // Auto-clear if value is "0"
                                  if (editGrams === '0') {
                                    setEditGrams('');
                                  }
                                }}
                                className="edit-grams-input"
                                style={{ width: '60px', padding: '4px 8px', fontSize: '13px', borderRadius: '4px', border: '1px solid #d1d5db' }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleSaveEdit(entry.entry_id);
                                  }
                                }}
                                onBlur={() => {
                                  if (!isSavingEdit && editGrams) {
                                    handleSaveEdit(entry.entry_id);
                                  }
                                }}
                              />
                              <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>{UnitConversions.getFoodUnit(unitsSystem)}</span>
                              <button 
                                type="submit"
                                className="btn-save-edit"
                                disabled={isSavingEdit}
                                style={{ padding: '4px 8px', fontSize: '12px', background: 'var(--brand-primary)', color: 'white', border: 'none', borderRadius: '4px', cursor: 'pointer' }}
                              >
                                {isSavingEdit ? '...' : '✓'}
                              </button>
                              <button 
                                type="button"
                                className="btn-cancel-edit"
                                onClick={handleCancelEdit}
                                style={{ padding: '4px 8px', fontSize: '12px', background: '#f1f5f9', border: 'none', borderRadius: '4px', cursor: 'pointer' }}
                              >
                                ✕
                              </button>
                            </form>
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
                
                {mealEntries.length > 0 && (
                  <button
                    className="add-more-btn"
                    onClick={() => {
                      setCurrentMealType(key);
                      setShowFoodModal(true);
                    }}
                  >
                    + Add More
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Daily Timeline / History View */}
      {diaryData?.entries?.length > 0 && (
        <div style={{
          background: 'var(--bg-card)',
          border: '1px solid #E5E7EB',
          borderRadius: '12px',
          padding: '20px',
          boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
          marginTop: '24px'
        }}>
          <h3 style={{
            fontSize: '15px',
            fontWeight: '600',
            color: 'var(--text-primary)',
            margin: '0 0 16px 0'
          }}>
            Timeline
          </h3>
          
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0' }}>
            {[...diaryData.entries]
              .sort((a, b) => {
                const timeA = a.created_at || a.date || '';
                const timeB = b.created_at || b.date || '';
                return timeA.localeCompare(timeB);
              })
              .map((entry, index, arr) => {
                // Format time using timezone-aware helper (timestamps are UTC with Z suffix)
                const timeStr = DateTimeHelpers.formatTimeLocal(entry.created_at);
                
                const isLast = index === arr.length - 1;
                
                return (
                  <div 
                    key={entry.entry_id}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '12px',
                      paddingBottom: isLast ? '0' : '12px',
                      borderBottom: isLast ? 'none' : '1px solid #f3f4f6'
                    }}
                  >
                    {/* Time column */}
                    <div style={{
                      minWidth: '45px',
                      fontSize: '13px',
                      fontWeight: '500',
                      color: 'var(--text-muted)',
                      paddingTop: '2px'
                    }}>
                      {timeStr}
                    </div>
                    
                    {/* Content column */}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'flex-start',
                        gap: '8px'
                      }}>
                        <span style={{
                          fontSize: '14px',
                          fontWeight: '500',
                          color: 'var(--text-primary)',
                          lineHeight: '1.4',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '4px'
                        }}>
                          {entry.custom_food_name || entry.food_id || entry.food_name}
                          {/* Allergen warning icon in Timeline */}
                          {getAllergenWarnings(entry).length > 0 && (
                            <span title={`Contains: ${getAllergenWarnings(entry).join(', ')}`} style={{ fontSize: '12px' }}>⚠️</span>
                          )}
                        </span>
                        <span style={{
                          fontSize: '14px',
                          fontWeight: '600',
                          color: 'var(--text-primary)',
                          whiteSpace: 'nowrap'
                        }}>
                          {Math.round(entry.calories)} kcal
                        </span>
                      </div>
                      
                      {/* Macros (subtle) */}
                      <div style={{
                        fontSize: '12px',
                        color: 'var(--text-muted)',
                        marginTop: '2px',
                        display: 'flex',
                        gap: '8px'
                      }}>
                        <span>P: {Math.round(entry.protein)}g</span>
                        <span>C: {Math.round(entry.carbs)}g</span>
                        <span>F: {Math.round(entry.fats)}g</span>
                      </div>
                    </div>
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {/* Coach Note Section (read-only for clients with linked professional) */}
      {hasCoach && (
        <div style={{
          background: coachNote ? '#f0fdf4' : '#f9fafb',
          border: `1px solid ${coachNote ? '#86efac' : '#E5E7EB'}`,
          borderRadius: '12px',
          padding: '16px 20px',
          boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
          marginTop: '24px'
        }}>
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            marginBottom: '8px'
          }}>
            <span style={{ fontSize: '16px' }}>💬</span>
            <label style={{
              fontSize: '13px',
              fontWeight: '600',
              color: coachNote ? '#166534' : 'var(--text-secondary)'
            }}>
              Coach Note
            </label>
          </div>
          {coachNote ? (
            <p style={{
              fontSize: '14px',
              color: '#166534',
              margin: 0,
              lineHeight: '1.5',
              whiteSpace: 'pre-wrap'
            }}>
              {coachNote}
            </p>
          ) : (
            <p style={{
              fontSize: '14px',
              color: 'var(--text-secondary)',
              margin: 0,
              fontStyle: 'italic'
            }}>
              No coach note for today
            </p>
          )}
        </div>
      )}

      {/* Daily Notes Section */}
      <div style={{
        background: 'var(--bg-card)',
        border: '1px solid #E5E7EB',
        borderRadius: '12px',
        padding: '16px 20px',
        boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
        marginTop: '24px'
      }}>
        <label style={{
          display: 'block',
          fontSize: '13px',
          fontWeight: '500',
          color: 'var(--text-secondary)',
          marginBottom: '8px'
        }}>
          Daily notes (optional)
        </label>
        <textarea
          value={dailyNote}
          onChange={(e) => {
            if (e.target.value.length <= 200) {
              setDailyNote(e.target.value);
            }
          }}
          onBlur={saveDailyNote}
          placeholder="How did today feel? (optional)"
          maxLength={200}
          rows={2}
          style={{
            width: '100%',
            padding: '10px 12px',
            border: '1px solid #E5E7EB',
            borderRadius: '8px',
            fontSize: '14px',
            resize: 'none',
            fontFamily: 'inherit',
            lineHeight: '1.5',
            boxSizing: 'border-box',
            color: 'var(--text-primary)'
          }}
        />
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginTop: '6px'
        }}>
          <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
            {dailyNote.length}/200
          </span>
          {savingNote && (
            <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Saving...</span>
          )}
          {!savingNote && dailyNote !== savedNote && dailyNote.trim() && (
            <button
              onClick={saveDailyNote}
              style={{
                background: 'none',
                border: 'none',
                fontSize: '12px',
                color: 'var(--brand-primary)',
                cursor: 'pointer',
                fontWeight: '500'
              }}
            >
              Save
            </button>
          )}
        </div>
      </div>

      {/* Meal Picker Modal - for global Add Food */}
      {showMealPicker && (
        <div className="modal-overlay" onClick={() => setShowMealPicker(false)}>
          <div 
            className="modal-content" 
            onClick={(e) => e.stopPropagation()}
            style={{
              maxWidth: '320px',
              padding: '24px',
              borderRadius: '16px'
            }}
          >
            <div style={{ textAlign: 'center', marginBottom: '20px' }}>
              <h3 style={{ 
                margin: '0 0 6px 0', 
                fontSize: '17px', 
                fontWeight: '600',
                color: 'var(--text-primary)'
              }}>
                Which meal is this for?
              </h3>
              <p style={{ 
                margin: 0, 
                fontSize: '13px', 
                color: 'var(--text-secondary)'
              }}>
                Select a meal to add your food
              </p>
            </div>
            
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {[
                { key: 'breakfast', label: 'Breakfast', icon: '🌅' },
                { key: 'lunch', label: 'Lunch', icon: '☀️' },
                { key: 'dinner', label: 'Dinner', icon: '🌙' },
                { key: 'snack', label: 'Snack', icon: '🍎' }
              ].map(({ key, label, icon }) => (
                <button
                  key={key}
                  onClick={() => {
                    setCurrentMealType(key);
                    setShowMealPicker(false);
                    setShowFoodModal(true);
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '12px',
                    padding: '14px 16px',
                    border: currentMealType === key ? '2px solid var(--brand-primary)' : '1px solid #E5E7EB',
                    borderRadius: '10px',
                    background: currentMealType === key ? 'rgba(45, 164, 157, 0.08)' : 'white',
                    cursor: 'pointer',
                    transition: 'all 0.15s ease',
                    fontSize: '15px',
                    fontWeight: '500',
                    color: 'var(--text-primary)',
                    textAlign: 'left'
                  }}
                >
                  <span style={{ fontSize: '20px' }}>{icon}</span>
                  <span>{label}</span>
                  {currentMealType === key && (
                    <span style={{ 
                      marginLeft: 'auto', 
                      color: 'var(--brand-primary)',
                      fontSize: '13px',
                      fontWeight: '500'
                    }}>
                      Default
                    </span>
                  )}
                </button>
              ))}
            </div>
            
            <button
              onClick={() => setShowMealPicker(false)}
              style={{
                marginTop: '16px',
                width: '100%',
                padding: '10px',
                border: 'none',
                background: 'transparent',
                color: 'var(--text-secondary)',
                fontSize: '14px',
                cursor: 'pointer'
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Food Search Modal */}
      <FoodSearchModal
        isOpen={showFoodModal}
        onClose={() => setShowFoodModal(false)}
        onAddFood={handleAddFood}
        mealType={currentMealType}
        token={token}
        unitsSystem={unitsSystem}
        userAllergies={userAllergies}
      />

      {/* Weight Modal */}
      {showWeightModal && (
        <div className="modal-overlay" onClick={() => setShowWeightModal(false)}>
          <div className="modal-content weight-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 className="heading-3">Log Weight</h2>
              <button className="modal-close" onClick={() => setShowWeightModal(false)}>\u00d7</button>
            </div>
            <div className="modal-body">
              <div className="form-group">
                <label>Weight</label>
                
                {/* Unit Toggle */}
                <div style={{display: 'flex', gap: '8px', marginBottom: '12px'}}>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      handleWeightUnitToggle('kg');
                    }}
                    style={{
                      flex: 1,
                      padding: '10px 16px',
                      border: weightUnit === 'kg' ? '2px solid #0080FF' : '2px solid #e0e0e0',
                      background: weightUnit === 'kg' ? '#0080FF' : 'white',
                      borderRadius: '8px',
                      fontFamily: 'Satoshi, sans-serif',
                      fontSize: '14px',
                      fontWeight: weightUnit === 'kg' ? '700' : '600',
                      color: weightUnit === 'kg' ? 'white' : '#6b7280',
                      cursor: 'pointer',
                      transition: 'all 0.2s ease'
                    }}
                  >
                    KG
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      handleWeightUnitToggle('lbs');
                    }}
                    style={{
                      flex: 1,
                      padding: '10px 16px',
                      border: weightUnit === 'lbs' ? '2px solid #0080FF' : '2px solid #e0e0e0',
                      background: weightUnit === 'lbs' ? '#0080FF' : 'white',
                      borderRadius: '8px',
                      fontFamily: 'Satoshi, sans-serif',
                      fontSize: '14px',
                      fontWeight: weightUnit === 'lbs' ? '700' : '600',
                      color: weightUnit === 'lbs' ? 'white' : '#6b7280',
                      cursor: 'pointer',
                      transition: 'all 0.2s ease'
                    }}
                  >
                    LBS
                  </button>
                </div>

                {/* Weight Input */}
                <input
                  type="number"
                  step="0.1"
                  value={weightValue}
                  onChange={(e) => setWeightValue(e.target.value)}
                  placeholder={weightUnit === 'kg' ? '70.5' : '155.4'}
                  autoFocus
                />
              </div>
              <p className="body-small" style={{marginTop: '8px'}}>
                Date: {new Date(selectedDate).toLocaleDateString()}
              </p>
            </div>
            <div className="modal-footer">
              <button className="btn-secondary" onClick={() => setShowWeightModal(false)}>Cancel</button>
              <button className="btn-primary" onClick={handleLogWeight}>Log Weight</button>
            </div>
          </div>
        </div>
      )}

      {/* Barcode Scanner Modal */}
      {showBarcodeScanner && (
        <BarcodeScanner
          isOpen={showBarcodeScanner}
          onClose={() => setShowBarcodeScanner(false)}
          onProductFound={handleProductFound}
          onOpenFoodSearch={() => {
            setShowBarcodeScanner(false);
            setShowFoodModal(true);
          }}
          token={token}
        />
      )}

      {/* Barcode Scanner Paywall - Uses unified modal */}
      <AdvancedPaywallModal 
        isOpen={showBarcodePaywall}
        onClose={() => setShowBarcodePaywall(false)}
        onUpgrade={() => {
          setShowBarcodePaywall(false);
          setCurrentView('pricing');
        }}
        featureName="Barcode Scanner"
      />

      {/* Product Result Modal */}
      {showProductResult && scannedProduct && (
        <ProductResult
          product={scannedProduct}
          onAddToDiary={handleAddScannedProduct}
          onClose={() => {
            setShowProductResult(false);
            setScannedProduct(null);
          }}
          onAddManually={(product) => {
            // Close product result and open manual nutrition input
            setShowProductResult(false);
            setProductMissingNutrition(product);
            setShowManualNutritionInput(true);
          }}
          onSaveAsCustom={(product) => {
            // Close product result and open manual nutrition input for saving as custom
            setShowProductResult(false);
            setProductMissingNutrition(product);
            setShowManualNutritionInput(true);
          }}
        />
      )}

      {/* Manual Nutrition Input Modal - for products with missing nutrition data */}
      {showManualNutritionInput && productMissingNutrition && (
        <div className="modal-overlay" onClick={() => {
          setShowManualNutritionInput(false);
          setProductMissingNutrition(null);
        }}>
          <div className="modal-content" style={{maxWidth: '450px'}} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 className="heading-3">Enter Nutrition Data</h2>
              <button className="modal-close" onClick={() => {
                setShowManualNutritionInput(false);
                setProductMissingNutrition(null);
              }}>×</button>
            </div>
            <div className="modal-body">
              {/* Warning message */}
              <div style={{
                padding: '12px 16px',
                background: '#fef3c7',
                borderRadius: '8px',
                marginBottom: '20px',
                display: 'flex',
                alignItems: 'flex-start',
                gap: '10px'
              }}>
                <span style={{fontSize: '18px'}}>⚠️</span>
                <div>
                  <div style={{fontWeight: '600', color: '#92400e', marginBottom: '4px'}}>
                    Nutrition data is missing for this product.
                  </div>
                  <div style={{fontSize: '13px', color: '#a16207'}}>
                    Please enter the nutrition information from the product label (per 100g).
                  </div>
                </div>
              </div>
              
              {/* Product info */}
              <div style={{
                padding: '12px 16px',
                background: 'var(--bg-secondary)',
                borderRadius: '8px',
                marginBottom: '20px'
              }}>
                <div style={{fontWeight: '600', marginBottom: '4px'}}>
                  {productMissingNutrition.product_name || productMissingNutrition.name || 'Unknown Product'}
                </div>
                {productMissingNutrition.brands && (
                  <div style={{fontSize: '13px', color: 'var(--text-secondary)'}}>
                    {productMissingNutrition.brands}
                  </div>
                )}
                <div style={{fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px'}}>
                  Barcode: {productMissingNutrition.barcode}
                </div>
              </div>
              
              {/* Nutrition input form */}
              <ManualNutritionForm 
                onSave={handleSaveCustomNutrition}
                onCancel={() => {
                  setShowManualNutritionInput(false);
                  setProductMissingNutrition(null);
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Smart Meal Suggestions Modal */}
      {showSmartMealModal && smartMealSuggestions && (
        <div className="modal-overlay" onClick={() => setShowSmartMealModal(false)}>
          <div className="modal-content" style={{maxWidth: '600px'}} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 className="heading-3">Smart Meal Suggestions</h2>
              <button className="modal-close" onClick={() => setShowSmartMealModal(false)}>×</button>
            </div>
            <div className="modal-body">
              {smartMealSuggestions.message ? (
                <p className="body-medium">{smartMealSuggestions.message}</p>
              ) : (
                <>
                  {smartMealSuggestions.remaining && (
                    <div style={{marginBottom: '16px', padding: '12px', background: 'var(--bg-section)', borderRadius: '8px'}}>
                      <p className="body-small" style={{marginBottom: '8px', fontWeight: '600'}}>Remaining for today:</p>
                      <div style={{display: 'flex', gap: '12px', flexWrap: 'wrap', fontSize: '13px'}}>
                        <span>{smartMealSuggestions.remaining.calories} cal</span>
                        <span>P: {smartMealSuggestions.remaining.protein}g</span>
                        <span>C: {smartMealSuggestions.remaining.carbs}g</span>
                        <span>F: {smartMealSuggestions.remaining.fats}g</span>
                        <span>Fiber: {smartMealSuggestions.remaining.fiber}g</span>
                      </div>
                    </div>
                  )}

                  {smartMealSuggestions.suggestions && smartMealSuggestions.suggestions.map((suggestion) => (
                    <div key={suggestion.id} style={{marginBottom: '16px', padding: '16px', border: '1px solid var(--border-light)', borderRadius: '8px'}}>
                      <h4 className="heading-4" style={{marginBottom: '8px'}}>{suggestion.title}</h4>
                      
                      <div style={{marginBottom: '12px', display: 'flex', gap: '12px', fontSize: '13px', color: 'var(--text-secondary)'}}>
                        <span>{suggestion.totalCalories} cal</span>
                        <span>P: {suggestion.protein}g</span>
                        <span>C: {suggestion.carbs}g</span>
                        <span>F: {suggestion.fats}g</span>
                        {suggestion.fiber > 0 && <span>Fiber: {suggestion.fiber}g</span>}
                      </div>

                      <div style={{marginBottom: '12px'}}>
                        {suggestion.foods.map((food, idx) => {
                          // Check allergen warnings for smart meal foods
                          const foodAllergens = [];
                          const foodNameLower = (food.name || '').toLowerCase();
                          if (userAllergies.includes('gluten') && (foodNameLower.includes('bread') || foodNameLower.includes('pasta') || foodNameLower.includes('oats') || foodNameLower.includes('wheat'))) foodAllergens.push('gluten');
                          if (userAllergies.includes('lactose') && (foodNameLower.includes('milk') || foodNameLower.includes('yogurt') || foodNameLower.includes('cheese') || foodNameLower.includes('cream'))) foodAllergens.push('lactose');
                          if (userAllergies.includes('nuts') && (foodNameLower.includes('almond') || foodNameLower.includes('walnut') || foodNameLower.includes('peanut') || foodNameLower.includes('cashew') || foodNameLower.includes('nut'))) foodAllergens.push('nuts');
                          if (userAllergies.includes('eggs') && (foodNameLower.includes('egg') || foodNameLower.includes('omelette'))) foodAllergens.push('eggs');
                          if (userAllergies.includes('soy') && (foodNameLower.includes('tofu') || foodNameLower.includes('soy') || foodNameLower.includes('edamame'))) foodAllergens.push('soy');
                          if (userAllergies.includes('fish') && (foodNameLower.includes('salmon') || foodNameLower.includes('tuna') || foodNameLower.includes('fish') || foodNameLower.includes('shrimp') || foodNameLower.includes('cod'))) foodAllergens.push('fish');
                          
                          return (
                            <div key={idx} style={{padding: '8px', background: 'var(--bg-section)', borderRadius: '6px', marginBottom: '4px', fontSize: '14px', display: 'flex', alignItems: 'center', gap: '6px'}}>
                              <span style={{fontWeight: '500'}}>{food.name}</span>
                              {foodAllergens.length > 0 && (
                                <span 
                                  title={`Contains: ${foodAllergens.map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(', ')}`}
                                  style={{ fontSize: '12px', cursor: 'help' }}
                                >
                                  ⚠️
                                </span>
                              )}
                              <span style={{color: 'var(--text-secondary)'}}> - {UnitConversions.displayFoodAmount(food.grams, unitsSystem)} ({food.calories} cal)</span>
                            </div>
                          );
                        })}
                      </div>

                      <button 
                        className="btn-primary btn-small"
                        onClick={() => handleAddSmartMealToDiary(suggestion)}
                        disabled={submittingItems[`smart-meal-${suggestion.title}`]}
                        style={{width: '100%'}}
                      >
                        {submittingItems[`smart-meal-${suggestion.title}`] ? 'Adding...' : 'Add this meal to daily'}
                      </button>
                    </div>
                  ))}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Water Intake Edit Modal */}
      {showWaterModal && (() => {
        const isImperial = unitsSystem === 'imperial';
        const unitLabel = isImperial ? 'fl oz' : 'ml';
        const maxValue = isImperial ? 500 : 15000; // ~500 fl oz ≈ 15L
        const stepValue = isImperial ? 1 : 50;
        const placeholder = isImperial ? 'e.g., 68' : 'e.g., 2000';
        const highThreshold = isImperial ? 338 : 10000; // ~10L
        
        // Convert input to ml for display/validation
        const inputValue = parseFloat(waterModalInput) || 0;
        const inputMl = isImperial ? inputValue * 29.5735 : inputValue;
        
        return (
        <div className="modal-overlay" onClick={() => setShowWaterModal(false)}>
          <div className="modal-content" style={{ maxWidth: '320px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 className="heading-3">💧 Adjust Water Intake</h2>
              <button className="modal-close" onClick={() => setShowWaterModal(false)}>×</button>
            </div>
            <div className="modal-body">
              <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '12px' }}>
                Set the total water intake for today (in {unitLabel}).
              </p>
              <div style={{ position: 'relative' }}>
                <input
                  type="number"
                  value={waterModalInput}
                  onChange={(e) => setWaterModalInput(e.target.value)}
                  min="0"
                  max={maxValue}
                  step={stepValue}
                  placeholder={placeholder}
                  style={{
                    width: '100%',
                    padding: '12px',
                    paddingRight: '50px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    fontSize: '16px'
                  }}
                  autoFocus
                />
                <span style={{ 
                  position: 'absolute', 
                  right: '12px', 
                  top: '50%', 
                  transform: 'translateY(-50%)',
                  color: 'var(--text-muted)',
                  fontSize: '14px'
                }}>
                  {unitLabel}
                </span>
              </div>
              {inputValue > highThreshold && (
                <div style={{ fontSize: '11px', color: '#d97706', marginTop: '8px' }}>
                  ⚠️ This is above {isImperial ? '338 fl oz (~10L)' : '10L'}. Please verify.
                </div>
              )}
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '8px' }}>
                {inputValue > 0 && (
                  isImperial 
                    ? `= ${(inputMl / 1000).toFixed(2)} L (${Math.round(inputMl)} ml)`
                    : inputMl >= 1000 ? `= ${(inputMl / 1000).toFixed(2)} L` : ''
                )}
              </div>
              <div style={{ display: 'flex', gap: '10px', marginTop: '16px' }}>
                <button
                  onClick={() => setShowWaterModal(false)}
                  style={{
                    flex: 1,
                    padding: '10px',
                    background: 'var(--bg-section)',
                    border: 'none',
                    borderRadius: '8px',
                    cursor: 'pointer'
                  }}
                >
                  Cancel
                </button>
                <button
                  onClick={handleWaterModalSave}
                  disabled={savingWater}
                  style={{
                    flex: 1,
                    padding: '10px',
                    background: '#0ea5e9',
                    color: 'white',
                    border: 'none',
                    borderRadius: '8px',
                    cursor: savingWater ? 'wait' : 'pointer'
                  }}
                >
                  {savingWater ? 'Saving...' : 'Save'}
                </button>
              </div>
            </div>
          </div>
        </div>
        );
      })()}

      {/* Water Goal Edit Modal */}
      {showWaterGoalModal && (() => {
        const isImperial = unitsSystem === 'imperial';
        const unitLabel = isImperial ? 'fl oz' : 'ml';
        const minValue = isImperial ? 17 : 500; // 500 ml
        const maxValue = isImperial ? 338 : 10000; // 10L
        const stepValue = isImperial ? 1 : 100;
        const placeholder = isImperial ? 'e.g., 95' : 'e.g., 2800';
        
        const inputValue = parseFloat(waterGoalInput) || 0;
        const inputMl = isImperial ? inputValue * 29.5735 : inputValue;
        
        return (
        <div className="modal-overlay" onClick={() => setShowWaterGoalModal(false)}>
          <div className="modal-content" style={{ maxWidth: '320px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 className="heading-3">💧 Set Water Goal</h2>
              <button className="modal-close" onClick={() => setShowWaterGoalModal(false)}>×</button>
            </div>
            <div className="modal-body">
              <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '12px' }}>
                Set your daily water goal (in {unitLabel}). Default is 35 ml per kg body weight.
              </p>
              <div style={{ position: 'relative' }}>
                <input
                  type="number"
                  data-testid="water-goal-input"
                  value={waterGoalInput}
                  onChange={(e) => setWaterGoalInput(e.target.value)}
                  min={minValue}
                  max={maxValue}
                  step={stepValue}
                  placeholder={placeholder}
                  style={{
                    width: '100%',
                    padding: '12px',
                    paddingRight: '50px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    fontSize: '16px'
                  }}
                  autoFocus
                />
                <span style={{ 
                  position: 'absolute', 
                  right: '12px', 
                  top: '50%', 
                  transform: 'translateY(-50%)',
                  color: 'var(--text-muted)',
                  fontSize: '14px'
                }}>
                  {unitLabel}
                </span>
              </div>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '8px' }}>
                {inputValue > 0 && (
                  isImperial 
                    ? `= ${(inputMl / 1000).toFixed(2)} L (${Math.round(inputMl)} ml)`
                    : inputMl >= 1000 ? `= ${(inputMl / 1000).toFixed(2)} L` : ''
                )}
              </div>
              <div style={{ display: 'flex', gap: '10px', marginTop: '16px' }}>
                <button
                  onClick={() => setShowWaterGoalModal(false)}
                  style={{
                    flex: 1,
                    padding: '10px',
                    background: 'var(--bg-section)',
                    border: 'none',
                    borderRadius: '8px',
                    cursor: 'pointer'
                  }}
                >
                  Cancel
                </button>
                <button
                  data-testid="save-water-goal-btn"
                  onClick={saveWaterGoal}
                  style={{
                    flex: 1,
                    padding: '10px',
                    background: '#0ea5e9',
                    color: 'white',
                    border: 'none',
                    borderRadius: '8px',
                    cursor: 'pointer'
                  }}
                >
                  Save
                </button>
              </div>
            </div>
          </div>
        </div>
        );
      })()}

      {/* Professional Note Edit Modal */}
      {showNutritionistNoteModal && (
        <div className="modal-overlay" onClick={() => setShowNutritionistNoteModal(false)}>
          <div className="modal-content" style={{ maxWidth: '400px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 className="heading-3">Professional Note</h2>
              <button className="modal-close" onClick={() => setShowNutritionistNoteModal(false)}>×</button>
            </div>
            <div className="modal-body">
              <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '12px' }}>
                Add a brief note for this day (max 300 characters). This will be visible in your share link.
              </p>
              <textarea
                value={nutritionistNoteText}
                onChange={(e) => setNutritionistNoteText(e.target.value.slice(0, 300))}
                placeholder="e.g., Good protein intake today. Consider adding more fiber."
                style={{
                  width: '100%',
                  minHeight: '80px',
                  padding: '10px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  fontSize: '14px',
                  resize: 'vertical'
                }}
              />
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', textAlign: 'right', marginTop: '4px' }}>
                {nutritionistNoteText.length}/300
              </div>
              <div style={{ display: 'flex', gap: '10px', marginTop: '16px' }}>
                <button
                  onClick={() => setShowNutritionistNoteModal(false)}
                  style={{
                    flex: 1,
                    padding: '10px',
                    background: 'var(--bg-section)',
                    border: 'none',
                    borderRadius: '8px',
                    cursor: 'pointer'
                  }}
                >
                  Cancel
                </button>
                <button
                  onClick={saveNutritionistNote}
                  disabled={savingNutritionistNote}
                  style={{
                    flex: 1,
                    padding: '10px',
                    background: '#16a34a',
                    color: 'white',
                    border: 'none',
                    borderRadius: '8px',
                    cursor: 'pointer',
                    opacity: savingNutritionistNote ? 0.7 : 1
                  }}
                >
                  {savingNutritionistNote ? 'Saving...' : 'Save'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ==================== PRICING PAGE ====================
function PricingView({ token, subscription, pendingReportView, setPendingReportView, setCurrentView }) {
  const [creating, setCreating] = useState(false);
  const [loadingPortal, setLoadingPortal] = useState(false);
  const currentPlan = subscription?.plan || 'free';

  // Store pending report view in localStorage before redirecting to Stripe
  useEffect(() => {
    if (pendingReportView) {
      localStorage.setItem('pendingReportView', pendingReportView);
    }
  }, [pendingReportView]);

  // Restore pending report view from localStorage on mount
  useEffect(() => {
    const stored = localStorage.getItem('pendingReportView');
    if (stored && !pendingReportView) {
      setPendingReportView(stored);
    }
  }, [pendingReportView, setPendingReportView]);

  const handleUpgrade = async (planId) => {
    setCreating(true);
    try {
      const originUrl = window.location.origin;
      
      const response = await fetch(`${API_URL}/api/payments/create-checkout`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          plan_id: planId,
          origin_url: originUrl
        })
      });

      if (response.ok) {
        const data = await response.json();
        window.location.href = data.url;
      } else {
        const errorData = await response.json().catch(() => ({}));
        const errorMsg = errorData.detail || 'Failed to create checkout';
        toast.error(errorMsg);
      }
    } catch (err) {
      toast.error('Network error');
    } finally {
      setCreating(false);
    }
  };

  const handleDemoActivation = async (planType) => {
    setCreating(true);
    try {
      const response = await fetch(`${API_URL}/api/payments/demo-activate-pro?plan=${planType}`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });

      if (response.ok) {
        const planLabel = getTierLabel(planType);
        toast.success(`${planLabel} activated! (Demo Mode)`);
        
        // Clear pending report from localStorage after successful activation
        const storedPendingReport = localStorage.getItem('pendingReportView');
        localStorage.removeItem('pendingReportView');
        
        // Re-fetch user info
        const meResponse = await fetch(`${API_URL}/api/me`, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (meResponse.ok) {
          const meData = await meResponse.json();
          // Note: PricingView doesn't have setSubscription, but page refresh handles it
        }
        
        // Redirect to pending report view if exists, otherwise dashboard
        setTimeout(() => {
          if (storedPendingReport || pendingReportView) {
            const targetView = storedPendingReport || pendingReportView;
            setPendingReportView(null);
            setCurrentView(targetView);
          } else {
            window.location.href = '/';
          }
        }, 1000);
      } else {
        const errorData = await response.json().catch(() => ({}));
        toast.error(errorData.detail || 'Failed to activate demo');
      }
    } catch (err) {
      toast.error('Network error');
    } finally {
      setCreating(false);
    }
  };

  const handleManageSubscription = async () => {
    setLoadingPortal(true);
    try {
      const response = await fetch(`${API_URL}/api/payments/create-portal-session`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          return_url: window.location.origin + '/pricing'
        })
      });

      if (response.ok) {
        const data = await response.json();
        window.location.href = data.url;
      } else {
        toast.error('Failed to open subscription portal');
      }
    } catch (err) {
      toast.error('Network error');
    } finally {
      setLoadingPortal(false);
    }
  };

  // Show current plan status for Advanced users
  const userHasAdvancedAccess = hasAdvancedAccess(currentPlan);
  if (userHasAdvancedAccess) {
    const planLabel = 'Advanced';
    
    return (
      <div className="container" style={{maxWidth: '800px', margin: '0 auto', padding: '64px 24px', textAlign: 'center'}}>
        <h1 className="heading-2" style={{marginBottom: '16px'}}>You're an {planLabel} Member! 🎉</h1>
        <p className="body-large" style={{marginBottom: '32px'}}>
          You have full access to all features including AI meal plans, data exports (PDF/CSV), and professional sharing.
        </p>
        
        <button 
          className="btn-secondary" 
          onClick={handleManageSubscription}
          disabled={loadingPortal}
        >
          {loadingPortal ? 'Loading...' : 'Manage Subscription'}
        </button>
      </div>
    );
  }

  return (
    <div className="container" style={{maxWidth: '1200px', margin: '0 auto', padding: '64px 24px'}}>
      <div style={{textAlign: 'center', marginBottom: '48px'}}>
        <h1 className="heading-1" style={{marginBottom: '16px'}}>Choose Your Plan</h1>
        <p className="body-large">Unlock powerful AI features to achieve your nutrition goals faster</p>
      </div>

      <div style={{display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '24px', maxWidth: '800px', margin: '0 auto'}}>
        {/* Free Plan */}
        <div data-testid="plan-card-free" style={{border: currentPlan === 'free' ? '2px solid var(--brand-primary)' : '1px solid var(--border-light)', borderRadius: '12px', padding: '28px', background: 'white'}}>
          <h3 className="heading-3" style={{marginBottom: '8px'}}>Free</h3>
          <div style={{fontSize: '32px', fontWeight: '700', marginBottom: '24px'}}>$0<span style={{fontSize: '16px', fontWeight: '400', color: 'var(--text-secondary)'}}>/month</span></div>
          
          <div style={{marginBottom: '24px', paddingBottom: '24px', borderBottom: '1px solid var(--border-light)'}}>
            <div style={{fontSize: '14px', color: 'var(--text-secondary)', marginBottom: '12px'}}>What's included:</div>
            <div style={{display: 'flex', flexDirection: 'column', gap: '8px'}}>
              <div style={{display: 'flex', gap: '8px', alignItems: 'center'}}>
                <span style={{color: 'var(--brand-primary)'}}>✓</span>
                <span style={{fontSize: '14px'}}>Food log & manual logging</span>
              </div>
              <div style={{display: 'flex', gap: '8px', alignItems: 'center'}}>
                <span style={{color: 'var(--brand-primary)'}}>✓</span>
                <span style={{fontSize: '14px'}}>Calorie & macro tracking</span>
              </div>
              <div style={{display: 'flex', gap: '8px', alignItems: 'center'}}>
                <span style={{color: 'var(--brand-primary)'}}>✓</span>
                <span style={{fontSize: '14px'}}>Weight tracking</span>
              </div>
              <div style={{display: 'flex', gap: '8px', alignItems: 'center'}}>
                <span style={{color: '#ccc'}}>✗</span>
                <span style={{fontSize: '14px', color: 'var(--text-muted)'}}>AI-powered features</span>
              </div>
              <div style={{display: 'flex', gap: '8px', alignItems: 'center'}}>
                <span style={{color: '#ccc'}}>✗</span>
                <span style={{fontSize: '14px', color: 'var(--text-muted)'}}>Data exports</span>
              </div>
            </div>
          </div>

          <button data-testid="plan-btn-free" className="btn-secondary" style={{width: '100%'}} disabled>
            Current Plan
          </button>
        </div>

        {/* Advanced Plan - Now includes ALL premium features */}
        <div data-testid="plan-card-advanced" style={{border: '2px solid #6366f1', borderRadius: '12px', padding: '28px', background: 'linear-gradient(135deg, #fafafe 0%, #fff 100%)', position: 'relative'}}>
          <div style={{position: 'absolute', top: '-12px', left: '50%', transform: 'translateX(-50%)', background: 'linear-gradient(135deg, #6366f1 0%, #4338ca 100%)', color: 'white', padding: '4px 16px', borderRadius: '100px', fontSize: '12px', fontWeight: '600'}}>
            BEST VALUE
          </div>
          
          <h3 className="heading-3" style={{marginBottom: '8px', color: '#4338ca'}}>Advanced</h3>
          <div style={{display: 'flex', alignItems: 'baseline', gap: '8px', marginBottom: '8px'}}>
            <span style={{fontSize: '32px', fontWeight: '700', color: '#4338ca'}}>$8.99</span>
            <span style={{fontSize: '16px', fontWeight: '400', color: 'var(--text-secondary)'}}>/month</span>
          </div>
          <div style={{fontSize: '14px', color: 'var(--text-secondary)', marginBottom: '24px'}}>
            or $59/year <span style={{color: '#059669', fontWeight: '600'}}>(save 45%)</span>
          </div>
          
          <div style={{marginBottom: '24px', paddingBottom: '24px', borderBottom: '1px solid var(--border-light)'}}>
            <div style={{fontSize: '14px', color: 'var(--text-secondary)', marginBottom: '12px'}}>Everything in Free, plus:</div>
            <div style={{display: 'flex', flexDirection: 'column', gap: '8px'}}>
              <div style={{display: 'flex', gap: '8px', alignItems: 'center'}}>
                <span style={{color: '#6366f1'}}>✓</span>
                <span style={{fontSize: '14px', fontWeight: '600'}}>AI-powered meal plans</span>
              </div>
              <div style={{display: 'flex', gap: '8px', alignItems: 'center'}}>
                <span style={{color: '#6366f1'}}>✓</span>
                <span style={{fontSize: '14px', fontWeight: '600'}}>Auto-generate smart meals</span>
              </div>
              <div style={{display: 'flex', gap: '8px', alignItems: 'center'}}>
                <span style={{color: '#6366f1'}}>✓</span>
                <span style={{fontSize: '14px', fontWeight: '600'}}>Weekly statistics & trends</span>
              </div>
              <div style={{display: 'flex', gap: '8px', alignItems: 'center'}}>
                <span style={{color: '#6366f1'}}>✓</span>
                <span style={{fontSize: '14px'}}>Barcode scanner</span>
              </div>
              <div style={{display: 'flex', gap: '8px', alignItems: 'center'}}>
                <span style={{color: '#6366f1'}}>✓</span>
                <span style={{fontSize: '14px', fontWeight: '600'}}>Export data as PDF & CSV</span>
              </div>
              <div style={{display: 'flex', gap: '8px', alignItems: 'center'}}>
                <span style={{color: '#6366f1'}}>✓</span>
                <span style={{fontSize: '14px', fontWeight: '600'}}>Share with professional</span>
              </div>
              <div style={{display: 'flex', gap: '8px', alignItems: 'center'}}>
                <span style={{color: '#6366f1'}}>✓</span>
                <span style={{fontSize: '14px'}}>Priority support</span>
              </div>
            </div>
          </div>

          <button 
            data-testid="plan-btn-advanced-upgrade"
            className="btn-primary" 
            style={{width: '100%', marginBottom: '12px', background: 'linear-gradient(135deg, #6366f1 0%, #4338ca 100%)', borderColor: '#4338ca'}} 
            onClick={() => handleUpgrade('advanced_monthly')}
            disabled={creating}
          >
            {creating ? 'Processing...' : 'Upgrade to Advanced'}
          </button>
          
          <button 
            data-testid="plan-btn-advanced-demo"
            className="btn-secondary" 
            style={{width: '100%', fontSize: '13px'}} 
            onClick={() => handleDemoActivation('advanced')}
            disabled={creating}
          >
            Demo Activate Advanced
          </button>
        </div>
      </div>
      
      <p style={{fontSize: '12px', color: 'var(--text-muted)', marginTop: '24px', textAlign: 'center'}}>
        Cancel anytime. No questions asked.
      </p>
      <p style={{fontSize: '11px', color: 'var(--text-muted)', marginTop: '8px', textAlign: 'center'}}>
        Demo mode available for authorized testers only.
      </p>
    </div>
  );
}

// ==================== PAYMENT SUCCESS ====================
function PaymentSuccess({ token, setSubscription, setCurrentView, pendingReportView, setPendingReportView }) {
  const [checking, setChecking] = useState(true);
  const [success, setSuccess] = useState(false);

  // Restore pending report view from localStorage on mount
  useEffect(() => {
    const stored = localStorage.getItem('pendingReportView');
    if (stored && !pendingReportView) {
      setPendingReportView(stored);
    }
  }, [pendingReportView, setPendingReportView]);

  useEffect(() => {
    const checkPayment = async () => {
      const params = new URLSearchParams(window.location.search);
      const sessionId = params.get('session_id');

      if (!sessionId) {
        setChecking(false);
        return;
      }

      // Poll for payment status
      let attempts = 0;
      const maxAttempts = 5;
      
      const poll = async () => {
        try {
          const response = await fetch(`${API_URL}/api/payments/status/${sessionId}`, {
            headers: { 'Authorization': `Bearer ${token}` }
          });

          if (response.ok) {
            const data = await response.json();
            
            if (data.payment_status === 'paid') {
              setSuccess(true);
              setChecking(false);
              toast.success('Payment successful! You are now an Advanced member.');
              
              // Re-fetch user info to update plan status
              try {
                const meResponse = await fetch(`${API_URL}/api/me`, {
                  headers: { 'Authorization': `Bearer ${token}` }
                });
                if (meResponse.ok) {
                  const meData = await meResponse.json();
                  const normalizedPlan = normalizePlan(meData.plan, meData.isPro);
                  setSubscription({
                    status: normalizedPlan !== 'free' ? 'active' : 'free',
                    plan: normalizedPlan,
                    isPro: hasAdvancedAccess(normalizedPlan) || normalizedPlan === 'professional'
                  });
                }
              } catch (err) {
                console.error('Error refetching user:', err);
              }
              
              // Clear localStorage and redirect to pending report view if exists
              const storedPendingReport = localStorage.getItem('pendingReportView');
              localStorage.removeItem('pendingReportView');
              const targetView = pendingReportView || storedPendingReport;
              
              setTimeout(() => {
                if (targetView) {
                  setCurrentView(targetView);
                  setPendingReportView(null);
                } else {
                  setCurrentView('dashboard');
                }
              }, 2000);
              return;
            }
          }

          attempts++;
          if (attempts < maxAttempts) {
            setTimeout(poll, 2000);
          } else {
            setChecking(false);
            toast.error('Payment verification timeout. Please refresh the page.');
          }
        } catch (err) {
          attempts++;
          if (attempts < maxAttempts) {
            setTimeout(poll, 2000);
          } else {
            setChecking(false);
            toast.error('Error verifying payment');
          }
        }
      };

      poll();
    };

    checkPayment();
  }, [token, setSubscription, setCurrentView]);

  return (
    <div className="container" style={{maxWidth: '600px', margin: '0 auto', padding: '64px 24px', textAlign: 'center'}}>
      {checking ? (
        <>
          <h1 className="heading-2" style={{marginBottom: '16px'}}>Processing Payment...</h1>
          <p className="body-large">Please wait while we verify your payment.</p>
        </>
      ) : success ? (
        <>
          <h1 className="heading-2" style={{marginBottom: '16px'}}>Welcome to Advanced! 🎉</h1>
          <p className="body-large">Your subscription is now active. Redirecting...</p>
        </>
      ) : (
        <>
          <h1 className="heading-2" style={{marginBottom: '16px'}}>Payment Incomplete</h1>
          <p className="body-large" style={{marginBottom: '24px'}}>
            We couldn't verify your payment. Please try again or contact support.
          </p>
          <button className="btn-primary" onClick={() => setCurrentView('pricing')}>
            Return to Pricing
          </button>
        </>
      )}
    </div>
  );
}

// ==================== EXPORT VIEW (ADVANCED-ONLY) ====================
function ExportView({ token, user, subscription, setCurrentView }) {
  const plan = subscription?.plan || 'free';
  // Use centralized helper for Advanced access check
  const userHasAdvancedAccess = hasAdvancedAccess(plan);
  const isProfessional = plan === 'professional';
  
  // CSV Export state
  const [csvType, setCsvType] = useState('dailyTotals');
  const [csvFromDate, setCsvFromDate] = useState('');
  const [csvToDate, setCsvToDate] = useState('');
  const [csvLoading, setCsvLoading] = useState(false);
  const [csvCooldownSeconds, setCsvCooldownSeconds] = useState(0);
  
  // PDF Export state
  const [pdfType, setPdfType] = useState('daily');
  const [pdfDate, setPdfDate] = useState(new Date().toISOString().split('T')[0]);
  const [pdfWeekStart, setPdfWeekStart] = useState('');
  const [pdfMonth, setPdfMonth] = useState('');
  const [pdfYear, setPdfYear] = useState(new Date().getFullYear());
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfCooldownSeconds, setPdfCooldownSeconds] = useState(0);
  
  // Available options
  const [weeklySnapshots, setWeeklySnapshots] = useState([]);
  const [monthlySnapshots, setMonthlySnapshots] = useState([]);
  const [yearlySnapshots, setYearlySnapshots] = useState([]);
  
  // Set default dates
  useEffect(() => {
    const today = new Date();
    const thirtyDaysAgo = new Date(today);
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    
    setCsvToDate(today.toISOString().split('T')[0]);
    setCsvFromDate(thirtyDaysAgo.toISOString().split('T')[0]);
    
    // Set current month as default
    setPdfMonth(today.toISOString().slice(0, 7));
  }, []);
  
  // CSV cooldown timer - check localStorage and countdown
  useEffect(() => {
    if (!user?.user_id) return;
    
    const checkCsvCooldown = () => {
      const csvTypes = ['dailyTotals', 'foodLogs', 'weight'];
      const now = Date.now();
      
      for (const type of csvTypes) {
        const key = `exportCooldown:personal:${user.user_id}:csv_${type}`;
        const stored = localStorage.getItem(key);
        if (stored) {
          const nextAllowedAt = parseInt(stored, 10);
          if (now < nextAllowedAt) {
            const remaining = Math.ceil((nextAllowedAt - now) / 1000);
            setCsvCooldownSeconds(remaining);
            return;
          } else {
            localStorage.removeItem(key);
          }
        }
      }
      // No active cooldown
      setCsvCooldownSeconds(0);
    };
    
    checkCsvCooldown();
    const interval = setInterval(checkCsvCooldown, 1000);
    return () => clearInterval(interval);
  }, [user?.user_id]);
  
  // PDF cooldown timer - check localStorage and countdown (same pattern as CSV)
  useEffect(() => {
    if (!user?.user_id) return;
    
    const checkPdfCooldown = () => {
      const pdfTypes = ['daily', 'weekly', 'monthly', 'yearly'];
      const now = Date.now();
      
      for (const type of pdfTypes) {
        const key = `exportCooldown:personal:${user.user_id}:pdf_${type}`;
        const stored = localStorage.getItem(key);
        if (stored) {
          const nextAllowedAt = parseInt(stored, 10);
          if (now < nextAllowedAt) {
            const remaining = Math.ceil((nextAllowedAt - now) / 1000);
            setPdfCooldownSeconds(remaining);
            return;
          } else {
            localStorage.removeItem(key);
          }
        }
      }
      // No active cooldown
      setPdfCooldownSeconds(0);
    };
    
    checkPdfCooldown();
    const interval = setInterval(checkPdfCooldown, 1000);
    return () => clearInterval(interval);
  }, [user?.user_id]);
  
  // Load available snapshots for Advanced/Professional users
  useEffect(() => {
    if (userHasAdvancedAccess || isProfessional) {
      loadSnapshots();
    }
  }, [userHasAdvancedAccess, isProfessional]);
  
  const loadSnapshots = async () => {
    try {
      // Load weekly snapshots
      const weeklyRes = await fetch(`${API_URL}/api/reports/weekly/history`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (weeklyRes.ok) {
        const data = await weeklyRes.json();
        setWeeklySnapshots(data.generated || []);
        if (data.generated?.length > 0) {
          setPdfWeekStart(data.generated[0].week_start);
        }
      }
      
      // Load monthly snapshots
      const monthlyRes = await fetch(`${API_URL}/api/reports/monthly/history`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (monthlyRes.ok) {
        const data = await monthlyRes.json();
        setMonthlySnapshots(data.generated || []);
        if (data.generated?.length > 0) {
          setPdfMonth(data.generated[0].month);
        }
      }
      
      // Load yearly snapshots
      const yearlyRes = await fetch(`${API_URL}/api/reports/yearly/history`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (yearlyRes.ok) {
        const data = await yearlyRes.json();
        setYearlySnapshots(data.generated || []);
        if (data.generated?.length > 0) {
          setPdfYear(data.generated[0].year);
        }
      }
    } catch (err) {
      console.error('Error loading snapshots:', err);
    }
  };
  
  const handleCsvDownload = async () => {
    if (!csvFromDate || !csvToDate) {
      toast.error('Please select a date range');
      return;
    }
    
    // Cooldown key for personal CSV exports
    const cooldownKey = `exportCooldown:personal:${user?.user_id}:csv_${csvType}`;
    
    // Check localStorage cooldown BEFORE making any request
    const stored = localStorage.getItem(cooldownKey);
    if (stored) {
      const nextAllowedAt = parseInt(stored, 10);
      const now = Date.now();
      if (now < nextAllowedAt) {
        const remaining = Math.ceil((nextAllowedAt - now) / 1000);
        toast.info(`Please wait ${remaining}s before exporting ${csvType} CSV again.`);
        setCsvCooldownSeconds(remaining);
        return; // DO NOT call fetch
      } else {
        localStorage.removeItem(cooldownKey);
      }
    }
    
    setCsvLoading(true);
    try {
      const response = await fetch(
        `${API_URL}/api/export/csv?type=${csvType}&from_date=${csvFromDate}&to_date=${csvToDate}`,
        {
          headers: { 'Authorization': `Bearer ${token}` }
        }
      );
      
      if (response.ok) {
        const blob = await response.blob();
        const url = window.URL.createObjectURL(blob);
        console.log('[Personal CSV Export] Blob created:', { size: blob.size, type: blob.type, url: url.substring(0, 50) });
        const a = document.createElement('a');
        a.href = url;
        a.download = `metrya_${csvType}_${csvFromDate}_${csvToDate}.csv`;
        document.body.appendChild(a);
        console.log('[Personal CSV Export] Triggering download:', a.download);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => {
          window.URL.revokeObjectURL(url);
          console.log('[Personal CSV Export] ObjectURL revoked');
        }, 1000);
        toast.success('CSV downloaded successfully!');
        // Clear cooldown on success
        localStorage.removeItem(cooldownKey);
        setCsvCooldownSeconds(0);
      } else if (response.status === 429) {
        // Rate limited - set cooldown using unified constant
        const nextAllowedAt = Date.now() + (EXPORT_COOLDOWN_SECONDS * 1000);
        localStorage.setItem(cooldownKey, nextAllowedAt.toString());
        setCsvCooldownSeconds(EXPORT_COOLDOWN_SECONDS);
        toast.info('Too many export requests. Please wait a moment and try again.');
      } else {
        const data = await response.json().catch(() => ({}));
        // Check for rate limit in response body
        if (data.detail?.code === 'RATE_LIMIT' || data.detail?.code === 'RATE_LIMIT_WRITE') {
          const nextAllowedAt = Date.now() + (EXPORT_COOLDOWN_SECONDS * 1000);
          localStorage.setItem(cooldownKey, nextAllowedAt.toString());
          setCsvCooldownSeconds(EXPORT_COOLDOWN_SECONDS);
          toast.info('Too many export requests. Please wait a moment and try again.');
        } else {
          toast.error(data.detail || 'Failed to download CSV');
        }
      }
    } catch (err) {
      toast.error('Network error. Please try again.');
    } finally {
      setCsvLoading(false);
    }
  };
  
  const handlePdfDownload = async () => {
    // Check localStorage cooldown BEFORE making any request
    const cooldownKey = `exportCooldown:personal:${user?.user_id}:pdf_${pdfType}`;
    const stored = localStorage.getItem(cooldownKey);
    if (stored) {
      const nextAllowedAt = parseInt(stored, 10);
      const now = Date.now();
      if (now < nextAllowedAt) {
        const remaining = Math.ceil((nextAllowedAt - now) / 1000);
        toast.info(`Please wait ${remaining}s before exporting ${pdfType} PDF again.`);
        setPdfCooldownSeconds(remaining);
        return; // DO NOT call fetch
      } else {
        localStorage.removeItem(cooldownKey);
      }
    }
    
    setPdfLoading(true);
    try {
      let url = `${API_URL}/api/export/pdf?type=${pdfType}`;
      
      if (pdfType === 'daily') {
        if (!pdfDate) {
          toast.error('Please select a date');
          setPdfLoading(false);
          return;
        }
        url += `&date=${pdfDate}`;
      } else if (pdfType === 'weekly') {
        if (!pdfWeekStart) {
          toast.error('Please select a week');
          setPdfLoading(false);
          return;
        }
        url += `&weekStart=${pdfWeekStart}`;
      } else if (pdfType === 'monthly') {
        if (!pdfMonth) {
          toast.error('Please select a month');
          setPdfLoading(false);
          return;
        }
        url += `&month=${pdfMonth}`;
      } else if (pdfType === 'yearly') {
        if (!pdfYear) {
          toast.error('Please select a year');
          setPdfLoading(false);
          return;
        }
        url += `&year=${pdfYear}`;
      }
      
      // DEBUG: Log request details
      console.log('[Personal PDF Export] Request URL:', url);
      
      // Authenticated fetch + blob flow
      const response = await fetch(url, {
        headers: { 'Authorization': `Bearer ${token}` },
        credentials: 'include'
      });
      
      // DEBUG: Log response details
      const contentType = response.headers.get('content-type') || '';
      console.log('[Personal PDF Export] Response status:', response.status);
      console.log('[Personal PDF Export] Content-Type:', contentType);
      
      // Helper to set PDF cooldown
      const setPdfCooldown = () => {
        // Check Retry-After header, fallback to EXPORT_COOLDOWN_SECONDS
        const retryAfter = response.headers.get('Retry-After');
        const cooldownSecs = retryAfter ? parseInt(retryAfter, 10) : EXPORT_COOLDOWN_SECONDS;
        const nextAllowedAt = Date.now() + (cooldownSecs * 1000);
        localStorage.setItem(cooldownKey, nextAllowedAt.toString());
        setPdfCooldownSeconds(cooldownSecs);
      };
      
      // Handle 202 "in_progress" or 409 conflict - PDF is being generated or rate limited
      if (response.status === 202 || response.status === 409) {
        let data = {};
        try {
          data = await response.json();
        } catch (e) {
          // Body might be consumed by middleware
        }
        console.log('[Personal PDF Export] In-progress response:', data);
        if (data.status === 'in_progress') {
          // Set cooldown and show banner instead of retrying
          setPdfCooldown();
          toast.info('PDF is generating. Please wait a moment.');
          setPdfLoading(false);
          return;
        }
        // Generic 409 - set cooldown
        setPdfCooldown();
        toast.info('Export temporarily unavailable. Please wait.');
        setPdfLoading(false);
        return;
      }
      
      // Handle non-2xx responses (errors)
      if (!response.ok) {
        // Show user-friendly error based on status code
        if (response.status === 404) {
          toast.error(pdfType === 'daily' ? 'No data logged for this date' : 'No data found for this period');
        } else if (response.status === 429) {
          // Rate limited - set cooldown and show banner
          setPdfCooldown();
          toast.info('Too many export requests. Please wait.');
        } else if (response.status === 403) {
          toast.error('Export requires Advanced subscription');
        } else {
          toast.error(`Export failed (${response.status}). Please try again.`);
        }
        return;
      }
      
      // SUCCESS: 2xx response - download PDF
      console.log('[Personal PDF Export] Success! Downloading...');
      
      let blob;
      try {
        blob = await response.blob();
      } catch (e) {
        console.error('[Personal PDF Export] Failed to read blob:', e);
        toast.error('Failed to download PDF. Please try again.');
        return;
      }
      
      console.log('[Personal PDF Export] Blob size:', blob.size, 'type:', blob.type);
      
      // Validate blob - check size and content type
      if (blob.size < 1000 || !blob.type.includes('pdf')) {
        console.error('[Personal PDF Export] Invalid blob:', { size: blob.size, type: blob.type });
        // Try to read as text to get error message
        try {
          const text = await blob.text();
          console.error('[Personal PDF Export] Blob text:', text);
          let errorMsg = 'PDF generation failed';
          try {
            const errorData = JSON.parse(text);
            errorMsg = errorData.detail || errorData.message || errorMsg;
          } catch (e) {
            // Not JSON
          }
          toast.error(typeof errorMsg === 'string' ? errorMsg : 'PDF generation failed. Please try again.');
        } catch (e) {
          toast.error('PDF generation failed. Please try again.');
        }
        return;
      }
      
      // Build filename with date range
      let filename = 'metrya-report.pdf';
      if (pdfType === 'daily') filename = `metrya-daily-${pdfDate}.pdf`;
      else if (pdfType === 'weekly') filename = `metrya-weekly-${pdfWeekStart}.pdf`;
      else if (pdfType === 'monthly') filename = `metrya-monthly-${pdfMonth}.pdf`;
      else if (pdfType === 'yearly') filename = `metrya-yearly-${pdfYear}.pdf`;
      
      // Forced download flow (iOS Safari compatible - no window.open)
      const blobUrl = URL.createObjectURL(blob);
      console.log('[Personal PDF Export] Blob created:', { size: blob.size, type: blob.type, blobUrl: blobUrl.substring(0, 50) });
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      // iOS Safari needs the element in DOM
      document.body.appendChild(a);
      console.log('[Personal PDF Export] Triggering download:', filename);
      a.click();
      a.remove();
      
      // Cleanup after delay
      setTimeout(() => {
        URL.revokeObjectURL(blobUrl);
        console.log('[Personal PDF Export] ObjectURL revoked');
      }, 1000);
      toast.success('PDF downloaded successfully!');
      
    } catch (err) {
      console.error('[Personal PDF Export] Network error:', err);
      toast.error('Network error. Please check your connection and try again.');
    } finally {
      setPdfLoading(false);
    }
  };
  
  // Non-Advanced Personal users: Show upgrade prompt
  // Professional users always have access
  if (!userHasAdvancedAccess && !isProfessional) {
    return (
      <div className="reports-container" style={{ maxWidth: '600px', margin: '0 auto', padding: '40px 20px', textAlign: 'center' }}>
        <h1 className="heading-1" style={{ marginBottom: '16px' }}>Export Data</h1>
        <p className="body-large" style={{ color: 'var(--text-secondary)', marginBottom: '32px' }}>
          Export your nutrition data to CSV or PDF for sharing with professionals or doctors.
        </p>
        <div style={{
          backgroundColor: 'var(--bg-secondary)',
          borderRadius: '12px',
          padding: '32px',
          marginBottom: '24px'
        }}>
          <div style={{ fontSize: '48px', marginBottom: '16px' }}>📊</div>
          <h2 className="heading-3" style={{ marginBottom: '12px' }}>Advanced Feature</h2>
          <p className="body-medium" style={{ color: 'var(--text-secondary)', marginBottom: '24px' }}>
            Data export is available to Advanced subscribers. Upgrade to download your data as CSV or PDF reports.
          </p>
          <button 
            className="btn-primary"
            onClick={() => setCurrentView('pricing')}
            style={{ padding: '12px 32px' }}
          >
            Upgrade to Advanced
          </button>
        </div>
      </div>
    );
  }
  
  return (
    <div className="reports-container" style={{ maxWidth: '800px', margin: '0 auto', padding: '20px' }}>
      <h1 className="heading-1" style={{ marginBottom: '8px' }}>Export Data</h1>
      <p className="body-medium" style={{ color: 'var(--text-secondary)', marginBottom: '32px' }}>
        Download your nutrition data for sharing with healthcare providers or personal records.
      </p>
      
      {/* Client Selection (only shown if clients exist) */}
      {/* CSV Export Card */}
      <div style={{
        backgroundColor: 'white',
        borderRadius: '12px',
        padding: '24px',
        marginBottom: '24px',
        border: '1px solid var(--border-color)'
      }}>
        <h2 className="heading-3" style={{ marginBottom: '8px' }}>📄 Export CSV (Raw Data)</h2>
        <p className="body-small" style={{ color: 'var(--text-secondary)', marginBottom: '20px' }}>
          Use CSV for spreadsheets or sharing raw logs with your professional.
        </p>
        
        <div style={{ marginBottom: '16px' }}>
          <label className="body-small" style={{ display: 'block', marginBottom: '6px', fontWeight: '500' }}>
            Data Type
          </label>
          <select
            value={csvType}
            onChange={(e) => setCsvType(e.target.value)}
            style={{
              width: '100%',
              padding: '10px 12px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              fontSize: '14px'
            }}
          >
            <option value="dailyTotals">Daily Totals (calories, macros per day)</option>
            <option value="foodLogs">Food Logs (individual entries)</option>
            <option value="weight">Weight & BMI</option>
          </select>
        </div>
        
        <div style={{ display: 'flex', gap: '12px', marginBottom: '20px' }}>
          <div style={{ flex: 1 }}>
            <label className="body-small" style={{ display: 'block', marginBottom: '6px', fontWeight: '500' }}>
              From
            </label>
            <input
              type="date"
              value={csvFromDate}
              onChange={(e) => setCsvFromDate(e.target.value)}
              style={{
                width: '100%',
                padding: '10px 12px',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                fontSize: '14px'
              }}
            />
          </div>
          <div style={{ flex: 1 }}>
            <label className="body-small" style={{ display: 'block', marginBottom: '6px', fontWeight: '500' }}>
              To
            </label>
            <input
              type="date"
              value={csvToDate}
              onChange={(e) => setCsvToDate(e.target.value)}
              style={{
                width: '100%',
                padding: '10px 12px',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                fontSize: '14px'
              }}
            />
          </div>
        </div>
        
        {/* CSV Cooldown indicator */}
        {csvCooldownSeconds > 0 && (
          <div style={{ 
            background: '#fef3c7', 
            border: '1px solid #f59e0b', 
            borderRadius: '8px', 
            padding: '10px 16px', 
            marginBottom: '16px',
            display: 'flex',
            alignItems: 'center',
            gap: '8px'
          }}>
            <span style={{ fontSize: '14px' }}>⏳</span>
            <span style={{ fontSize: '13px', color: '#92400e' }}>
              Export available in {csvCooldownSeconds}s
            </span>
          </div>
        )}
        
        <button
          className="btn-primary"
          onClick={handleCsvDownload}
          disabled={csvLoading || csvCooldownSeconds > 0 || !csvFromDate || !csvToDate}
          style={{ 
            width: '100%', 
            padding: '12px',
            opacity: csvLoading || csvCooldownSeconds > 0 ? 0.6 : 1,
            cursor: csvLoading || csvCooldownSeconds > 0 ? 'not-allowed' : 'pointer'
          }}
        >
          {csvLoading ? 'Downloading...' : csvCooldownSeconds > 0 ? `Wait ${csvCooldownSeconds}s` : 'Download CSV'}
        </button>
      </div>
      
      {/* PDF Export Card */}
      <div style={{
        backgroundColor: 'white',
        borderRadius: '12px',
        padding: '24px',
        border: '1px solid var(--border-color)'
      }}>
        <h2 className="heading-3" style={{ marginBottom: '8px' }}>📑 Export PDF (Reports)</h2>
        <p className="body-small" style={{ color: 'var(--text-secondary)', marginBottom: '20px' }}>
          Download professional PDF reports. Daily uses live data; others use saved snapshots.
        </p>
        
        <div style={{ marginBottom: '16px' }}>
          <label className="body-small" style={{ display: 'block', marginBottom: '6px', fontWeight: '500' }}>
            Report Type
          </label>
          <select
            value={pdfType}
            onChange={(e) => setPdfType(e.target.value)}
            style={{
              width: '100%',
              padding: '10px 12px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              fontSize: '14px'
            }}
          >
            <option value="daily">Daily Report</option>
            <option value="weekly">Weekly Report</option>
            <option value="monthly">Monthly Report</option>
            <option value="yearly">Yearly Report</option>
          </select>
        </div>
        
        {/* Dynamic picker based on type */}
        <div style={{ marginBottom: '20px' }}>
          {pdfType === 'daily' && (
            <>
              <label className="body-small" style={{ display: 'block', marginBottom: '6px', fontWeight: '500' }}>
                Select Date
              </label>
              <input
                type="date"
                value={pdfDate}
                onChange={(e) => setPdfDate(e.target.value)}
                max={new Date().toISOString().split('T')[0]}
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  fontSize: '14px'
                }}
              />
            </>
          )}
          
          {pdfType === 'weekly' && (
            <>
              <label className="body-small" style={{ display: 'block', marginBottom: '6px', fontWeight: '500' }}>
                Select Week
              </label>
              {weeklySnapshots.length > 0 ? (
                <select
                  value={pdfWeekStart}
                  onChange={(e) => setPdfWeekStart(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    fontSize: '14px'
                  }}
                >
                  {weeklySnapshots.map(s => (
                    <option key={s.week_start} value={s.week_start}>
                      {s.overview?.week_label || s.week_start}
                    </option>
                  ))}
                </select>
              ) : (
                <p className="body-small" style={{ color: 'var(--text-secondary)', padding: '10px', backgroundColor: 'var(--bg-secondary)', borderRadius: '8px' }}>
                  No weekly reports generated yet. Generate a report first.
                </p>
              )}
            </>
          )}
          
          {pdfType === 'monthly' && (
            <>
              <label className="body-small" style={{ display: 'block', marginBottom: '6px', fontWeight: '500' }}>
                Select Month
              </label>
              {monthlySnapshots.length > 0 ? (
                <select
                  value={pdfMonth}
                  onChange={(e) => setPdfMonth(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    fontSize: '14px'
                  }}
                >
                  {monthlySnapshots.map(s => (
                    <option key={s.month} value={s.month}>
                      {s.overview?.month_label || s.month}
                    </option>
                  ))}
                </select>
              ) : (
                <p className="body-small" style={{ color: 'var(--text-secondary)', padding: '10px', backgroundColor: 'var(--bg-secondary)', borderRadius: '8px' }}>
                  No monthly reports generated yet. Generate a report first.
                </p>
              )}
            </>
          )}
          
          {pdfType === 'yearly' && (
            <>
              <label className="body-small" style={{ display: 'block', marginBottom: '6px', fontWeight: '500' }}>
                Select Year
              </label>
              {yearlySnapshots.length > 0 ? (
                <select
                  value={pdfYear}
                  onChange={(e) => setPdfYear(parseInt(e.target.value))}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    fontSize: '14px'
                  }}
                >
                  {yearlySnapshots.map(s => (
                    <option key={s.year} value={s.year}>
                      {s.year}
                    </option>
                  ))}
                </select>
              ) : (
                <p className="body-small" style={{ color: 'var(--text-secondary)', padding: '10px', backgroundColor: 'var(--bg-secondary)', borderRadius: '8px' }}>
                  No yearly reports generated yet. Generate a report first.
                </p>
              )}
            </>
          )}
        </div>
        
        {/* PDF Cooldown indicator - same style as CSV */}
        {pdfCooldownSeconds > 0 && (
          <div style={{ 
            background: '#fef3c7', 
            border: '1px solid #f59e0b', 
            borderRadius: '8px', 
            padding: '10px 16px', 
            marginBottom: '16px',
            display: 'flex',
            alignItems: 'center',
            gap: '8px'
          }}>
            <span style={{ fontSize: '14px' }}>⏳</span>
            <span style={{ fontSize: '13px', color: '#92400e' }}>
              Export available in {pdfCooldownSeconds}s (PDF {pdfType})
            </span>
          </div>
        )}
        
        <button
          className="btn-primary"
          onClick={handlePdfDownload}
          disabled={pdfLoading || pdfCooldownSeconds > 0 ||
            (pdfType === 'weekly' && weeklySnapshots.length === 0) ||
            (pdfType === 'monthly' && monthlySnapshots.length === 0) ||
            (pdfType === 'yearly' && yearlySnapshots.length === 0)
          }
          style={{ 
            width: '100%', 
            padding: '12px',
            opacity: pdfLoading || pdfCooldownSeconds > 0 ? 0.6 : 1,
            cursor: pdfLoading || pdfCooldownSeconds > 0 ? 'not-allowed' : 'pointer'
          }}
        >
          {pdfLoading ? 'Downloading...' : pdfCooldownSeconds > 0 ? `Wait ${pdfCooldownSeconds}s` : 'Download PDF'}
        </button>
      </div>
    </div>
  );
}

// ==================== PROFILE EDIT ====================
function ProfileEdit({ token, setUser, setCurrentView, subscription, isConnectedClient, connectionStatus, setShowDisconnectModal, user, onSwitchClick }) {
  const plan = subscription?.plan || 'free';
  // Use centralized helper for Advanced access check
  const userHasAdvancedAccess = hasAdvancedAccess(plan);
  
  // Helper: Can access Hydration/Allergies features
  // TRUE if: Advanced plan OR actively connected to a professional (not past/disconnected)
  const isActivelyConnected = isConnectedClient && connectionStatus === 'connected';
  const canAccessHydrationAllergies = userHasAdvancedAccess || isActivelyConnected;
  
  const [showBodyFatPaywall, setShowBodyFatPaywall] = useState(false);
  
  // Theme state
  const [theme, setTheme] = useState(getStoredTheme());
  const [resolvedTheme, setResolvedTheme] = useState(resolveTheme(getStoredTheme()));
  
  // Subscribe to system theme changes
  useEffect(() => {
    const unsubscribe = subscribeToSystemThemeChanges((newResolved) => {
      setResolvedTheme(newResolved);
    });
    return unsubscribe;
  }, []);
  
  const handleThemeChange = (newTheme) => {
    setTheme(newTheme);
    const resolved = onThemeChange(newTheme);
    setResolvedTheme(resolved);
  };
  
  // Coach/Professional connection state
  const [showConnectModal, setShowConnectModal] = useState(false);
  const [connectCode, setConnectCode] = useState('');
  const [connectLoading, setConnectLoading] = useState(false);
  const [connectError, setConnectError] = useState('');
  
  const [formData, setFormData] = useState({
    weight: '',        // Displayed value (kg or lb based on units)
    height: '',        // Displayed value (cm for metric)
    heightFt: '',      // feet for imperial
    heightIn: '',      // inches for imperial
    age: '',
    gender: 'male',
    goal: 'maintain',
    activity_level: 'moderate',
    diet_type: 'regular',
    foods_to_avoid: '',
    allergens: '',
    cuisine_preferences: '',
    units_system: 'metric'
  });
  const [storedMetric, setStoredMetric] = useState({ weight: 0, height: 0 }); // Original metric values from DB
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingUnits, setSavingUnits] = useState(false);
  const [bmi, setBmi] = useState(null);
  
  // Body Fat state
  const [bodyFat, setBodyFat] = useState(null);
  const [showBodyFatModal, setShowBodyFatModal] = useState(false);
  const [showBodyFatInfo, setShowBodyFatInfo] = useState(false);
  const [bodyFatForm, setBodyFatForm] = useState({
    value_percent: '',
    source: 'Estimate',
    measured_at: new Date().toISOString().split('T')[0]
  });
  const [savingBodyFat, setSavingBodyFat] = useState(false);
  
  // Share Link state
  const [shareEnabled, setShareEnabled] = useState(false);
  const [shareUrl, setShareUrl] = useState('');
  const [shareToken, setShareToken] = useState('');
  const [loadingShare, setLoadingShare] = useState(false);
  
  // Handler for connecting with a professional
  const handleConnect = async (e) => {
    e.preventDefault();
    setConnectError('');
    if (!connectCode.trim()) {
      setConnectError('Please enter an invite code');
      return;
    }
    
    setConnectLoading(true);
    try {
      const response = await fetch(`${API_URL}/api/client/connect-with-code`, {
        method: 'POST',
        headers: { 
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ code: connectCode.trim() })
      });
      
      const data = await response.json();
      
      if (response.ok) {
        if (data.status === 'connected' || data.status === 'switched') {
          setUser(prev => ({ 
            ...prev, 
            professional_user_id: data.professional_user_id,
            professional_name: data.professional_name,
            connection_status: 'connected'
          }));
          toast.success(`Connected to ${data.professional_name}`);
          setShowConnectModal(false);
          setConnectCode('');
        } else if (data.status === 'already_connected') {
          setConnectError(`Already connected to ${data.professional_name}`);
        }
      } else {
        setConnectError(data.detail || 'Failed to connect');
      }
    } catch (err) {
      setConnectError('Network error. Please try again.');
    } finally {
      setConnectLoading(false);
    }
  };
  
  // Allergies state
  const SUPPORTED_ALLERGENS = ['gluten', 'lactose', 'nuts', 'eggs', 'soy', 'fish'];
  const EXTENDED_ALLERGENS = ['shellfish', 'peanuts', 'sesame', 'sulfites', 'mustard', 'celery'];
  const [selectedAllergies, setSelectedAllergies] = useState([]);
  const [savingAllergies, setSavingAllergies] = useState(false);
  const [showMoreAllergies, setShowMoreAllergies] = useState(false);
  const isProfessional = plan === 'professional';
  
  // Targets state
  const [targetsEnabled, setTargetsEnabled] = useState(false);
  
  // Auto-save state
  const [saveStatus, setSaveStatus] = useState('idle'); // 'idle' | 'saving' | 'saved' | 'error'
  const [pendingChanges, setPendingChanges] = useState(null);
  const [hasUnsavedError, setHasUnsavedError] = useState(false);
  const [isUserEditing, setIsUserEditing] = useState(false); // Track if user is actively typing
  const saveInFlightRef = useRef(false);
  const savedTimeoutRef = useRef(null);
  const showSavedFeedbackRef = useRef(false); // Only show "Saved" toast on keyboard Done
  
  // Validation state for ALL profile fields
  const [fieldErrors, setFieldErrors] = useState({
    weight: null,
    height: null,
    heightFt: null,
    heightIn: null,
    age: null,
    protein: null,
    carbs: null,
    fats: null,
    fiber: null,
    sugar: null
  });
  
  // Field validation limits
  const FIELD_LIMITS = {
    // Weight limits depend on units (will be checked dynamically)
    weight_metric: { min: 20, max: 300, label: 'Weight', unit: 'kg' },
    weight_imperial: { min: 44, max: 660, label: 'Weight', unit: 'lb' },
    height_metric: { min: 50, max: 250, label: 'Height', unit: 'cm' },
    heightFt: { min: 1, max: 8, label: 'Height (ft)', unit: 'ft' },
    heightIn: { min: 0, max: 11, label: 'Height (in)', unit: 'in' },
    age: { min: 10, max: 120, label: 'Age', unit: '' },
    // Macro limits
    protein: { min: 0, max: 400, label: 'Protein', unit: 'g', optional: true },
    carbs: { min: 0, max: 600, label: 'Carbs', unit: 'g', optional: true },
    fats: { min: 0, max: 200, label: 'Fats', unit: 'g', optional: true },
    fiber: { min: 0, max: 100, label: 'Fiber', unit: 'g', optional: true },
    sugar: { min: 0, max: 150, label: 'Sugar', unit: 'g', optional: true }
  };
  
  // Sanitize input: remove spaces and thousands separators, keep only digits and decimal
  const sanitizeNumericInput = (value) => {
    if (value === '' || value === null || value === undefined) {
      return '';
    }
    // Remove spaces and common thousands separators
    return String(value).replace(/[\s,]/g, '');
  };
  
  // Validate a single numeric field
  const validateField = (fieldKey, value, unitsSystem = 'metric') => {
    const sanitized = sanitizeNumericInput(value);
    
    // Get the appropriate limits
    let limits;
    if (fieldKey === 'weight') {
      limits = unitsSystem === 'imperial' ? FIELD_LIMITS.weight_imperial : FIELD_LIMITS.weight_metric;
    } else if (fieldKey === 'height') {
      limits = FIELD_LIMITS.height_metric;
    } else {
      limits = FIELD_LIMITS[fieldKey];
    }
    
    if (!limits) return null; // No validation for this field
    
    // Empty is valid for optional fields (macros)
    if (sanitized === '') {
      if (limits.optional) {
        return null; // Optional field, empty is OK
      }
      return `${limits.label} is required`;
    }
    
    // Check for valid number format: digits with optional decimal
    if (!/^\d+(\.\d*)?$/.test(sanitized)) {
      return 'Enter a valid number';
    }
    
    // Parse and validate range
    const numValue = parseFloat(sanitized);
    if (isNaN(numValue)) {
      return 'Enter a valid number';
    }
    
    if (numValue < limits.min) {
      return `Min ${limits.min}${limits.unit ? ' ' + limits.unit : ''}`;
    }
    if (numValue > limits.max) {
      return `Max ${limits.max}${limits.unit ? ' ' + limits.unit : ''}`;
    }
    
    return null; // Valid
  };
  
  // Check if any field has validation errors
  const hasValidationErrors = () => {
    return Object.values(fieldErrors).some(err => err !== null);
  };
  
  // Legacy alias for macro errors (for compatibility)
  const macroErrors = {
    protein: fieldErrors.protein,
    carbs: fieldErrors.carbs,
    fats: fieldErrors.fats,
    fiber: fieldErrors.fiber,
    sugar: fieldErrors.sugar
  };

  // Conversion helpers
  const kgToLb = (kg) => kg * 2.20462262;
  const lbToKg = (lb) => lb / 2.20462262;
  const cmToFtIn = (cm) => {
    const totalInches = cm / 2.54;
    const ft = Math.floor(totalInches / 12);
    const inches = Math.round(totalInches % 12);
    return { ft, in: inches };
  };
  const ftInToCm = (ft, inches) => ((parseFloat(ft) || 0) * 12 + (parseFloat(inches) || 0)) * 2.54;

  // Format display values based on units
  const formatDisplayValues = (weightKg, heightCm, units) => {
    if (units === 'imperial') {
      const { ft, in: inches } = cmToFtIn(heightCm);
      return {
        weight: parseFloat(kgToLb(weightKg).toFixed(1)),
        heightFt: ft.toString(),
        heightIn: inches.toString()
      };
    }
    return {
      weight: parseFloat(parseFloat(weightKg).toFixed(1)),
      height: Math.round(heightCm).toString()
    };
  };

  useEffect(() => {
    loadProfile();
  }, []);

  const loadProfile = async () => {
    try {
      const response = await fetch(`${API_URL}/api/profile`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });

      if (response.ok) {
        const data = await response.json();
        const units = data.units_system || 'metric';
        const displayVals = formatDisplayValues(data.weight, data.height, units);
        
        // Store original metric values
        setStoredMetric({ weight: data.weight, height: data.height });
        
        setFormData({
          weight: displayVals.weight,
          height: displayVals.height || '',
          heightFt: displayVals.heightFt || '',
          heightIn: displayVals.heightIn || '',
          age: data.age || '',
          gender: data.gender || '',
          goal: data.goal || '',
          activity_level: data.activity_level || '',
          diet_type: data.diet_type || '',
          foods_to_avoid: (data.foods_to_avoid || []).join(', '),
          allergens: (data.allergens || []).join(', '),
          cuisine_preferences: (data.cuisine_preferences || []).join(', '),
          daily_protein_target: data.daily_protein_target || '',
          daily_carb_target: data.daily_carb_target || '',
          daily_fat_target: data.daily_fat_target || '',
          daily_fiber_target: data.daily_fiber_target || '',
          daily_sugar_target: data.daily_sugar_target ?? 50,
          units_system: units
        });
        
        // Load allergies as array
        setSelectedAllergies(data.allergens || []);
      }
      
      // Fetch BMI from /api/me
      const meResponse = await fetch(`${API_URL}/api/me`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (meResponse.ok) {
        const meData = await meResponse.json();
        setBmi(meData.bmi);
        // Load targets_enabled from user data
        // Targets are always enabled (no user toggle)
        setTargetsEnabled(true);
      }
      
      // Fetch Body Fat
      const bodyFatResponse = await fetch(`${API_URL}/api/body-fat`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (bodyFatResponse.ok) {
        const bodyFatData = await bodyFatResponse.json();
        setBodyFat(bodyFatData.current);
      }
      
      // Fetch Share Settings
      const shareResponse = await fetch(`${API_URL}/api/share/settings`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (shareResponse.ok) {
        const shareData = await shareResponse.json();
        setShareEnabled(shareData.enabled);
        setShareUrl(shareData.share_url || '');
        setShareToken(shareData.token || '');
      }
    } catch (err) {
      toast.error('Failed to load profile');
    } finally {
      setLoading(false);
    }
  };
  
  // Save Body Fat
  const handleSaveBodyFat = async () => {
    if (!bodyFatForm.value_percent || bodyFatForm.value_percent < 1 || bodyFatForm.value_percent > 70) {
      toast.error('Body fat must be between 1% and 70%');
      return;
    }
    
    setSavingBodyFat(true);
    try {
      const response = await fetch(`${API_URL}/api/body-fat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          value_percent: parseFloat(bodyFatForm.value_percent),
          source: bodyFatForm.source,
          measured_at: bodyFatForm.measured_at
        })
      });
      
      if (response.ok) {
        const data = await response.json();
        setBodyFat({
          value_percent: data.value_percent,
          source: data.source,
          measured_at: data.measured_at
        });
        setShowBodyFatModal(false);
        toast.success('Body fat saved');
      } else {
        const errorData = await response.json();
        toast.error(errorData.detail || 'Failed to save body fat');
      }
    } catch (err) {
      toast.error('Failed to save body fat');
    } finally {
      setSavingBodyFat(false);
    }
  };

  // Load share settings
  const loadShareSettings = async () => {
    try {
      const response = await fetch(`${API_URL}/api/share/settings`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (response.ok) {
        const data = await response.json();
        setShareEnabled(data.enabled);
        setShareUrl(data.share_url || '');
        setShareToken(data.token || '');
      }
    } catch (err) {
      console.error('Error loading share settings:', err);
    }
  };

  // Toggle share link
  const toggleShareLink = async () => {
    setLoadingShare(true);
    try {
      const response = await fetch(`${API_URL}/api/share/toggle`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ enabled: !shareEnabled })
      });
      
      if (response.ok) {
        const data = await response.json();
        setShareEnabled(data.enabled);
        setShareUrl(data.share_url || '');
        setShareToken(data.token || '');
        toast.success(data.enabled ? 'Share link enabled' : 'Share link disabled');
      }
    } catch (err) {
      toast.error('Failed to update share settings');
    } finally {
      setLoadingShare(false);
    }
  };

  // Regenerate share link
  const regenerateShareLink = async () => {
    setLoadingShare(true);
    try {
      const response = await fetch(`${API_URL}/api/share/regenerate`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      
      if (response.ok) {
        const data = await response.json();
        setShareEnabled(data.enabled);
        setShareUrl(data.share_url || '');
        setShareToken(data.token || '');
        toast.success('Share link regenerated (old link no longer works)');
      }
    } catch (err) {
      toast.error('Failed to regenerate link');
    } finally {
      setLoadingShare(false);
    }
  };

  // Copy share link to clipboard
  const copyShareLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast.success('Link copied to clipboard');
    } catch (err) {
      toast.error('Failed to copy link');
    }
  };

  // Toggle allergy selection
  const toggleAllergy = async (allergen) => {
    const newAllergies = selectedAllergies.includes(allergen)
      ? selectedAllergies.filter(a => a !== allergen)
      : [...selectedAllergies, allergen];
    
    setSelectedAllergies(newAllergies);
    setSavingAllergies(true);
    
    try {
      const response = await fetch(`${API_URL}/api/profile/allergies`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ allergens: newAllergies })
      });
      
      if (response.status === 403) {
        // Free user - show paywall, revert selection
        setSelectedAllergies(selectedAllergies);
        setShowBodyFatPaywall(true); // Reuse Pro paywall
        return;
      }
      
      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        setSelectedAllergies(selectedAllergies);
        toast.error(`Failed to save allergies: ${response.status} ${errData.detail || ''}`);
      }
    } catch (err) {
      setSelectedAllergies(selectedAllergies);
      toast.error('Failed to save allergies: Network error');
    } finally {
      setSavingAllergies(false);
    }
  };

  // Handle units toggle - convert displayed values immediately
  const handleUnitsChange = async (newUnits) => {
    // Don't do anything if already on this unit
    if (formData.units_system === newUnits) return;
    
    setSavingUnits(true);
    try {
      const response = await fetch(`${API_URL}/api/profile/units`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ units_system: newUnits })
      });

      if (response.ok) {
        // Convert displayed values from stored metric
        const displayVals = formatDisplayValues(storedMetric.weight, storedMetric.height, newUnits);
        
        setFormData(prev => ({ 
          ...prev, 
          units_system: newUnits,
          weight: displayVals.weight,
          height: displayVals.height || '',
          heightFt: displayVals.heightFt || '',
          heightIn: displayVals.heightIn || ''
        }));
        
        // Update user state to reflect new units (silently, no extra toast)
        const userResponse = await fetch(`${API_URL}/api/me`, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (userResponse.ok) {
          const userData = await userResponse.json();
          setUser(userData);
        }
        // Single toast notification
        toast.success(`Units: ${newUnits === 'metric' ? 'Metric (kg, cm)' : 'Imperial (lb, ft/in)'}`, { duration: 2000 });
      } else {
        toast.error('Failed to update units preference');
      }
    } catch (err) {
      toast.error('Network error');
    } finally {
      setSavingUnits(false);
    }
  };

  // Core save function (called on blur/Done only)
  const saveProfile = async (dataToSave) => {
    if (saveInFlightRef.current) {
      // Queue the changes for after current save completes
      setPendingChanges(dataToSave);
      return;
    }
    
    saveInFlightRef.current = true;
    setSaveStatus('saving');
    setHasUnsavedError(false);
    
    // Clear any "Saved" timeout
    if (savedTimeoutRef.current) {
      clearTimeout(savedTimeoutRef.current);
    }

    try {
      // Convert displayed values to metric for backend storage
      let weightKg, heightCm;
      
      if (dataToSave.units_system === 'imperial') {
        weightKg = lbToKg(parseFloat(dataToSave.weight));
        heightCm = ftInToCm(dataToSave.heightFt, dataToSave.heightIn);
      } else {
        weightKg = parseFloat(dataToSave.weight);
        heightCm = parseFloat(dataToSave.height);
      }
      
      // Handle NaN values
      weightKg = isNaN(weightKg) ? 0 : parseFloat(weightKg.toFixed(2));
      heightCm = isNaN(heightCm) ? 0 : parseFloat(heightCm.toFixed(1));

      const profileData = {
        ...dataToSave,
        weight: weightKg,
        height: heightCm,
        age: parseInt(dataToSave.age) || 0,
        foods_to_avoid: dataToSave.foods_to_avoid ? dataToSave.foods_to_avoid.split(',').map(s => s.trim()) : [],
        allergens: dataToSave.allergens ? dataToSave.allergens.split(',').map(s => s.trim()) : [],
        cuisine_preferences: dataToSave.cuisine_preferences ? dataToSave.cuisine_preferences.split(',').map(s => s.trim()) : [],
        daily_protein_target: dataToSave.daily_protein_target ? parseFloat(dataToSave.daily_protein_target) : null,
        daily_carb_target: dataToSave.daily_carb_target ? parseFloat(dataToSave.daily_carb_target) : null,
        daily_fat_target: dataToSave.daily_fat_target ? parseFloat(dataToSave.daily_fat_target) : null,
        daily_fiber_target: dataToSave.daily_fiber_target ? parseFloat(dataToSave.daily_fiber_target) : null,
        daily_sugar_target: dataToSave.daily_sugar_target ? parseInt(dataToSave.daily_sugar_target) : null,
        units_system: dataToSave.units_system
      };
      
      // Remove imperial-specific fields before sending to backend
      delete profileData.heightFt;
      delete profileData.heightIn;

      const response = await fetch(`${API_URL}/api/profile`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(profileData)
      });

      const data = await response.json();

      if (response.ok) {
        // Update stored metric values for future unit switches
        setStoredMetric({ weight: weightKg, height: heightCm });
        
        // Update BMI from response
        if (data.bmi) {
          setBmi(data.bmi);
        }
        
        // Update user in parent
        const userResponse = await fetch(`${API_URL}/api/auth/me`, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        const userData = await userResponse.json();
        setUser(userData);
        
        // Show "Saved" toast ONLY if triggered by keyboard Done
        if (showSavedFeedbackRef.current) {
          setSaveStatus('saved');
          // Auto-hide "Saved" after 1.5 seconds
          savedTimeoutRef.current = setTimeout(() => {
            setSaveStatus('idle');
          }, 1500);
        }
        showSavedFeedbackRef.current = false; // Reset for next save
        setHasUnsavedError(false);
      } else {
        setSaveStatus('error');
        setHasUnsavedError(true);
      }
    } catch (err) {
      console.error('Profile save error:', err);
      setSaveStatus('error');
      setHasUnsavedError(true);
    } finally {
      saveInFlightRef.current = false;
      
      // If there are pending changes, save them now
      if (pendingChanges) {
        const changesToSave = pendingChanges;
        setPendingChanges(null);
        // Small delay to prevent rapid consecutive saves
        setTimeout(() => saveProfile(changesToSave), 100);
      }
    }
  };
  
  // Handle input focus (user started editing)
  const handleInputFocus = () => {
    setIsUserEditing(true);
    // Hide any existing "Saved" toast when user starts editing
    if (saveStatus === 'saved') {
      setSaveStatus('idle');
    }
  };
  
  // Handle input blur (user tapped away) - silent save if valid, no toast for errors
  const handleInputBlur = () => {
    setIsUserEditing(false);
    
    // Check for validation errors - if errors exist, silently skip save
    // Inline errors (red border + text) are the only feedback
    const hasErrors = Object.values(fieldErrors).some(err => err !== null);
    if (hasErrors) {
      return; // Silent fail - inline errors show the issue
    }
    
    // Silent save (no feedback) - toast only on keyboard Done
    saveProfile(formData);
  };
  
  // Handle keyboard Done (Enter key) - show "Saved" feedback if valid
  const handleKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      
      // Check for validation errors - if errors exist, silently skip save
      // Inline errors (red border + text) are the only feedback
      const hasErrors = Object.values(fieldErrors).some(err => err !== null);
      if (hasErrors) {
        return; // Silent fail - inline errors show the issue
      }
      
      // Mark that we want to show feedback, then blur to trigger save
      showSavedFeedbackRef.current = true;
      e.target.blur();
    }
  };
  
  // Trigger save (called on blur/Done or from dropdown changes)
  const triggerSave = (newFormData, newFieldErrors = fieldErrors) => {
    // Check if there are validation errors - if errors exist, silently skip save
    const hasErrors = Object.values(newFieldErrors).some(err => err !== null);
    if (hasErrors) {
      return; // Silent fail - inline errors show the issue
    }
    
    // Only save on blur/Done - no debounced auto-save while typing
    saveProfile(newFormData);
  };
  
  // Handle validated field changes (for numeric fields with validation)
  // Updates local state only - NO network request until blur/Done
  const handleValidatedFieldChange = (field, value, validationKey = null) => {
    const vKey = validationKey || field;
    
    // Validate the new value - inline errors appear immediately
    const error = validateField(vKey, value, formData.units_system);
    const newFieldErrors = { ...fieldErrors, [vKey]: error };
    setFieldErrors(newFieldErrors);
    
    // Update local form data only (no save, no toast)
    const newFormData = { ...formData, [field]: value };
    setFormData(newFormData);
    // NO auto-save here - save only on blur/Done
  };
  
  // Handle macro field changes with validation
  // Updates local state only - NO network request until blur/Done
  const handleMacroFieldChange = (field, value) => {
    // Map field names to validation keys
    const macroKeyMap = {
      'daily_protein_target': 'protein',
      'daily_carb_target': 'carbs',
      'daily_fat_target': 'fats',
      'daily_fiber_target': 'fiber',
      'daily_sugar_target': 'sugar'
    };
    const validationKey = macroKeyMap[field];
    
    // Validate the new value - inline errors appear immediately
    const error = validateField(validationKey, value, formData.units_system);
    const newFieldErrors = { ...fieldErrors, [validationKey]: error };
    setFieldErrors(newFieldErrors);
    
    // Update local form data only (no save, no toast)
    const newFormData = { ...formData, [field]: value };
    setFormData(newFormData);
    // NO auto-save here - save only on blur/Done
  };
  
  // Handle field changes for non-validated fields (dropdowns)
  // These save immediately since they're discrete selections, not typing
  const handleFieldChange = (field, value) => {
    const newFormData = { ...formData, [field]: value };
    setFormData(newFormData);
    // Dropdowns save immediately (no typing involved)
    triggerSave(newFormData, fieldErrors);
  };
  
  // Handle multiple field changes at once (for dropdowns)
  const handleMultipleFieldChanges = (updates) => {
    const newFormData = { ...formData, ...updates };
    setFormData(newFormData);
    triggerSave(newFormData, fieldErrors);
  };
  
  // Retry save after error
  const handleRetry = () => {
    saveProfile(formData);
  };
  
  // Cleanup timeouts on unmount
  useEffect(() => {
    return () => {
      if (savedTimeoutRef.current) clearTimeout(savedTimeoutRef.current);
    };
  }, []);
  
  // Warn user before leaving with unsaved changes (only on error state)
  useEffect(() => {
    const handleBeforeUnload = (e) => {
      if (hasUnsavedError) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedError]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    // Auto-save handles everything now, but keep for form submission prevention
    saveProfile(formData);
  };

  if (loading) {
    return (
      <div className="loading-state" style={{ minHeight: '80vh', display: 'flex', alignItems: 'center' }}>
        <div>
          <div className="spinner"></div>
          <p className="body-medium">Loading profile...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="profile-edit-container">
      <div className="profile-edit-card">
        <div className="profile-header">
          <h1 className="heading-2">Edit Your Profile</h1>
          <p className="body-medium">Update your information to recalculate your calorie target</p>
          
        </div>
        
        {/* Coach / Professional Section - Always visible for personal users */}
        <div 
          data-testid="coach-professional-section"
          style={{
            background: 'var(--bg-section)',
            borderRadius: '12px',
            padding: '16px 20px',
            marginBottom: '24px'
          }}
        >
          <div style={{ 
            fontSize: '14px', 
            fontWeight: '600', 
            color: 'var(--text-primary)',
            marginBottom: '12px',
            display: 'flex',
            alignItems: 'center',
            gap: '8px'
          }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
              <circle cx="9" cy="7" r="4"/>
              <path d="M23 21v-2a4 4 0 0 0-3-3.87"/>
              <path d="M16 3.13a4 4 0 0 1 0 7.75"/>
            </svg>
            Coach / Professional
          </div>
          
          {isConnectedClient ? (
            // CONNECTED STATE
            <div>
              <div 
                data-testid="connected-status"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  marginBottom: '12px'
                }}
              >
                <span style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: '8px',
                  height: '8px',
                  borderRadius: '50%',
                  background: '#22c55e'
                }} />
                <span style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
                  Connected to {user?.professional_name || 'your Professional'}
                </span>
              </div>
              
              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                <button
                  onClick={onSwitchClick}
                  data-testid="switch-professional-btn"
                  style={{
                    padding: '8px 14px',
                    background: 'var(--brand-primary)',
                    color: 'white',
                    border: 'none',
                    borderRadius: '8px',
                    fontSize: '13px',
                    fontWeight: '500',
                    cursor: 'pointer'
                  }}
                >
                  Switch Professional
                </button>
                <button
                  onClick={() => setShowDisconnectModal(true)}
                  data-testid="disconnect-btn"
                  style={{
                    padding: '8px 14px',
                    background: 'transparent',
                    color: '#dc2626',
                    border: '1px solid #fecaca',
                    borderRadius: '8px',
                    fontSize: '13px',
                    fontWeight: '500',
                    cursor: 'pointer'
                  }}
                >
                    Disconnect
                  </button>
              </div>
            </div>
          ) : (
            // NOT CONNECTED STATE
            <div>
              <div 
                data-testid="not-connected-status"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  marginBottom: '12px'
                }}
              >
                <span style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: '8px',
                  height: '8px',
                  borderRadius: '50%',
                  background: '#9ca3af'
                }} />
                <span style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
                  Not connected
                </span>
              </div>
              
              <button
                onClick={() => setShowConnectModal(true)}
                data-testid="connect-professional-btn"
                style={{
                  padding: '8px 14px',
                  background: 'var(--brand-primary)',
                  color: 'white',
                  border: 'none',
                  borderRadius: '8px',
                  fontSize: '13px',
                  fontWeight: '500',
                  cursor: 'pointer'
                }}
              >
                Connect with Invite Code
              </button>
              
              <div style={{ 
                fontSize: '12px', 
                color: 'var(--text-muted)',
                marginTop: '10px'
              }}>
                Got an invite code from your coach? Enter it to connect.
              </div>
            </div>
          )}
        </div>
        
        {/* Connect Modal */}
        {showConnectModal && (
          <div 
            data-testid="connect-modal"
            style={{
              position: 'fixed',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              background: 'rgba(0,0,0,0.5)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 1000,
              padding: '20px'
            }}
            onClick={(e) => e.target === e.currentTarget && setShowConnectModal(false)}
          >
            <div style={{
              background: 'var(--bg-card)',
              borderRadius: '16px',
              padding: '24px',
              maxWidth: '400px',
              width: '100%',
              boxShadow: '0 20px 25px -5px rgba(0,0,0,0.1)'
            }}>
              <h3 style={{ 
                fontSize: '18px', 
                fontWeight: '600', 
                marginBottom: '8px',
                color: 'var(--text-primary)'
              }}>
                Connect with Professional
              </h3>
              <p style={{ 
                fontSize: '14px', 
                color: 'var(--text-secondary)', 
                marginBottom: '20px' 
              }}>
                Enter the invite code provided by your coach or professional.
              </p>
              
              <form onSubmit={handleConnect}>
                <input
                  type="text"
                  value={connectCode}
                  onChange={(e) => setConnectCode(e.target.value.toUpperCase())}
                  placeholder="Enter invite code"
                  data-testid="connect-code-input"
                  style={{
                    width: '100%',
                    padding: '12px 14px',
                    fontSize: '16px',
                    border: '1px solid #e5e7eb',
                    borderRadius: '8px',
                    marginBottom: '12px',
                    textTransform: 'uppercase',
                    letterSpacing: '2px',
                    textAlign: 'center'
                  }}
                  autoFocus
                />
                
                {connectError && (
                  <div style={{
                    color: '#dc2626',
                    fontSize: '13px',
                    marginBottom: '12px',
                    padding: '8px 12px',
                    background: '#fef2f2',
                    borderRadius: '6px'
                  }}>
                    {connectError}
                  </div>
                )}
                
                <div style={{ display: 'flex', gap: '10px' }}>
                  <button
                    type="button"
                    onClick={() => {
                      setShowConnectModal(false);
                      setConnectCode('');
                      setConnectError('');
                    }}
                    style={{
                      flex: 1,
                      padding: '12px',
                      background: 'var(--bg-section)',
                      color: 'var(--text-primary)',
                      border: 'none',
                      borderRadius: '8px',
                      fontSize: '14px',
                      fontWeight: '500',
                      cursor: 'pointer'
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={connectLoading}
                    data-testid="connect-submit-btn"
                    style={{
                      flex: 1,
                      padding: '12px',
                      background: 'var(--brand-primary)',
                      color: 'white',
                      border: 'none',
                      borderRadius: '8px',
                      fontSize: '14px',
                      fontWeight: '500',
                      cursor: connectLoading ? 'not-allowed' : 'pointer',
                      opacity: connectLoading ? 0.7 : 1
                    }}
                  >
                    {connectLoading ? 'Connecting...' : 'Connect'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Demo Access Section - Only visible for whitelisted users */}
        {user?.demo_available && (
          <div 
            data-testid="demo-access-section"
            style={{
              background: user?.demo_active ? '#fef3c7' : 'var(--bg-secondary, #f8fafc)',
              borderRadius: '12px',
              padding: '16px 20px',
              marginBottom: '24px',
              border: user?.demo_active ? '1px solid #f59e0b' : 'none'
            }}
          >
            <div style={{ 
              fontSize: '14px', 
              fontWeight: '600', 
              color: 'var(--text-primary)',
              marginBottom: '12px',
              display: 'flex',
              alignItems: 'center',
              gap: '8px'
            }}>
              <span style={{ fontSize: '16px' }}>🧪</span>
              Demo Access (Testing)
            </div>
            
            {user?.demo_active ? (
              <div>
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  marginBottom: '8px'
                }}>
                  <span style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: '8px',
                    height: '8px',
                    borderRadius: '50%',
                    background: '#f59e0b'
                  }} />
                  <span style={{ fontSize: '13px', color: '#92400e' }}>
                    Demo enabled until {user?.demo_expires_at ? new Date(user.demo_expires_at).toLocaleString() : '24h'}
                  </span>
                </div>
                <button
                  onClick={async () => {
                    try {
                      const response = await fetch(`${API_URL}/api/dev/demo/disable`, {
                        method: 'POST',
                        headers: { 'Authorization': `Bearer ${token}` }
                      });
                      if (response.ok) {
                        toast.success('Demo access disabled');
                        // Refresh user data
                        const meResponse = await fetch(`${API_URL}/api/me`, {
                          headers: { 'Authorization': `Bearer ${token}` }
                        });
                        if (meResponse.ok) {
                          const userData = await meResponse.json();
                          setUser(userData);
                        }
                      } else {
                        const err = await response.json();
                        toast.error(err.detail || 'Failed to disable demo');
                      }
                    } catch (e) {
                      toast.error('Network error');
                    }
                  }}
                  data-testid="demo-disable-btn"
                  style={{
                    padding: '8px 14px',
                    background: 'var(--bg-card)',
                    color: '#92400e',
                    border: '1px solid #fcd34d',
                    borderRadius: '8px',
                    fontSize: '13px',
                    fontWeight: '500',
                    cursor: 'pointer'
                  }}
                >
                  Disable Demo
                </button>
              </div>
            ) : (
              <div>
                <div style={{
                  fontSize: '12px',
                  color: 'var(--text-secondary)',
                  marginBottom: '12px'
                }}>
                  Enable demo access to test premium features without payment (24h).
                </div>
                <button
                  onClick={async () => {
                    try {
                      const response = await fetch(`${API_URL}/api/dev/demo/enable`, {
                        method: 'POST',
                        headers: { 
                          'Authorization': `Bearer ${token}`,
                          'Content-Type': 'application/json'
                        },
                        body: JSON.stringify({ enabled: true })
                      });
                      if (response.ok) {
                        const data = await response.json();
                        toast.success(data.message || 'Demo access enabled!');
                        // Refresh user data
                        const meResponse = await fetch(`${API_URL}/api/me`, {
                          headers: { 'Authorization': `Bearer ${token}` }
                        });
                        if (meResponse.ok) {
                          const userData = await meResponse.json();
                          setUser(userData);
                        }
                      } else {
                        const err = await response.json();
                        toast.error(err.detail || 'Failed to enable demo');
                      }
                    } catch (e) {
                      toast.error('Network error');
                    }
                  }}
                  data-testid="demo-enable-btn"
                  style={{
                    padding: '8px 14px',
                    background: '#f59e0b',
                    color: 'white',
                    border: 'none',
                    borderRadius: '8px',
                    fontSize: '13px',
                    fontWeight: '500',
                    cursor: 'pointer'
                  }}
                >
                  Enable Demo (24h)
                </button>
              </div>
            )}
          </div>
        )}

        {/* BMI Section - Health Metric with Range Bar */}
        <div style={{
          background: 'var(--bg-section)',
          borderRadius: '12px',
          padding: '16px 20px',
          marginBottom: '24px'
        }}>
          <div style={{ 
            display: 'flex', 
            justifyContent: 'space-between', 
            alignItems: 'center',
            marginBottom: bmi ? '12px' : '0'
          }}>
            <div style={{ fontSize: '14px', fontWeight: '600', color: 'var(--text-primary)' }}>
              Body Mass Index (BMI)
            </div>
            {bmi && (
              <div style={{
                padding: '4px 10px',
                borderRadius: '12px',
                fontSize: '12px',
                fontWeight: '600',
                backgroundColor: bmi.category_key === 'normal' ? '#bbf7d0' :
                               bmi.category_key === 'underweight' ? '#bfdbfe' :
                               bmi.category_key === 'overweight' ? '#fef08a' : '#fecaca',
                color: bmi.category_key === 'normal' ? '#15803d' :
                       bmi.category_key === 'underweight' ? '#1d4ed8' :
                       bmi.category_key === 'overweight' ? '#a16207' : '#b91c1c'
              }}>
                {bmi.category}
              </div>
            )}
          </div>
          
          {bmi ? (
            <>
              <div style={{ 
                fontSize: '28px', 
                fontWeight: '700', 
                color: 'var(--text-primary)',
                marginBottom: '16px'
              }}>
                {bmi.value}
              </div>
              
              {/* BMI Range Bar with Marker */}
              {(() => {
                // Fixed scale: min=15, max=40
                const minBMI = 15;
                const maxBMI = 40;
                const range = maxBMI - minBMI;
                
                // Clamp BMI value for positioning
                const clampedBMI = Math.max(minBMI, Math.min(maxBMI, bmi.value));
                const markerPosition = ((clampedBMI - minBMI) / range) * 100;
                
                // Segment widths based on WHO ranges (scaled to 15-40 range)
                // Underweight: 15-18.5 = 3.5 units = 14%
                // Normal: 18.5-24.9 = 6.4 units = 25.6%
                // Overweight: 25-29.9 = 4.9 units = 19.6%
                // Obesity: 30-40 = 10 units = 40%
                const segments = [
                  { label: 'Underweight', color: '#bfdbfe', width: 14 },
                  { label: 'Normal', color: '#bbf7d0', width: 25.6 },
                  { label: 'Overweight', color: '#fef08a', width: 19.6 },
                  { label: 'Obesity', color: '#fecaca', width: 40.8 }
                ];
                
                return (
                  <div style={{ marginBottom: '16px' }}>
                    {/* Range bar container */}
                    <div style={{ position: 'relative' }}>
                      {/* Segments */}
                      <div style={{ 
                        display: 'flex', 
                        height: '8px', 
                        borderRadius: '4px',
                        overflow: 'hidden'
                      }}>
                        {segments.map((seg, i) => (
                          <div 
                            key={i}
                            style={{ 
                              width: `${seg.width}%`, 
                              backgroundColor: seg.color 
                            }} 
                          />
                        ))}
                      </div>
                      
                      {/* Marker dot */}
                      <div style={{
                        position: 'absolute',
                        top: '-2px',
                        left: `${markerPosition}%`,
                        transform: 'translateX(-50%)',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center'
                      }}>
                        <div style={{
                          width: '12px',
                          height: '12px',
                          borderRadius: '50%',
                          backgroundColor: '#1f2937',
                          border: '2px solid white',
                          boxShadow: '0 1px 4px rgba(0,0,0,0.3), 0 0 0 1px rgba(0,0,0,0.1)'
                        }} />
                      </div>
                    </div>
                    
                    {/* Labels below bar */}
                    <div style={{ 
                      display: 'flex', 
                      marginTop: '6px'
                    }}>
                      {segments.map((seg, i) => (
                        <div 
                          key={i}
                          style={{ 
                            width: `${seg.width}%`,
                            fontSize: '9px',
                            color: 'var(--text-muted)',
                            textAlign: 'center',
                            paddingTop: '2px'
                          }}
                        >
                          {seg.label}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}
              
              <div style={{ 
                fontSize: '12px', 
                color: 'var(--text-muted)',
                fontStyle: 'italic'
              }}>
                BMI is a general indicator and does not account for muscle mass.
              </div>
            </>
          ) : (
            <div style={{ 
              fontSize: '13px', 
              color: 'var(--text-secondary)'
            }}>
              {storedMetric.height ? 'Log your weight to calculate BMI' : 'Add height below to calculate BMI'}
            </div>
          )}
        </div>

        {/* Body Fat Section - ADVANCED only */}
        <div style={{
          background: 'var(--bg-section)',
          borderRadius: '12px',
          padding: '16px 20px',
          marginBottom: '24px'
        }}>
          <div style={{ 
            display: 'flex', 
            justifyContent: 'space-between', 
            alignItems: 'center',
            marginBottom: (userHasAdvancedAccess && bodyFat) ? '12px' : '0'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontSize: '14px', fontWeight: '600', color: 'var(--text-primary)' }}>
                Body Fat %
              </span>
              {!userHasAdvancedAccess && (
                <span style={{
                  fontSize: '10px',
                  fontWeight: '600',
                  padding: '2px 6px',
                  background: 'linear-gradient(135deg, #6366f1 0%, #4338ca 100%)',
                  color: 'white',
                  borderRadius: '4px'
                }}>ADVANCED</span>
              )}
            </div>
            {userHasAdvancedAccess && bodyFat && (
              <button
                type="button"
                onClick={() => {
                  setBodyFatForm({
                    value_percent: bodyFat.value_percent,
                    source: bodyFat.source,
                    measured_at: bodyFat.measured_at
                  });
                  setShowBodyFatModal(true);
                }}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--brand-primary)',
                  fontSize: '13px',
                  fontWeight: '500',
                  cursor: 'pointer',
                  padding: '4px 8px'
                }}
              >
                Edit
              </button>
            )}
          </div>
          
          {userHasAdvancedAccess ? (
            // Advanced users see body fat value
            bodyFat ? (
              <>
                <div style={{ 
                  fontSize: '28px', 
                  fontWeight: '700', 
                  color: 'var(--text-primary)',
                  marginBottom: '8px'
                }}>
                  {bodyFat.value_percent} %
                </div>
                <div style={{ 
                  fontSize: '12px', 
                  color: 'var(--text-muted)',
                  marginBottom: '4px'
                }}>
                  Measured on: {new Date(bodyFat.measured_at).toLocaleDateString()}
                </div>
                <div style={{ 
                  fontSize: '12px', 
                  color: 'var(--text-muted)',
                  marginBottom: '12px'
                }}>
                  Source: {bodyFat.source}
                </div>
                {/* Disclaimer for Pro users */}
                <div style={{ 
                  fontSize: '11px', 
                  color: 'var(--text-muted)',
                  fontStyle: 'italic',
                  marginTop: '8px',
                  padding: '8px 10px',
                  background: 'rgba(0,0,0,0.02)',
                  borderRadius: '6px'
                }}>
                  Estimated value. For accuracy use DEXA / InBody.
                </div>
              </>
            ) : (
              <div style={{ marginTop: '8px' }}>
                <div style={{ 
                  fontSize: '13px', 
                  color: 'var(--text-secondary)',
                  marginBottom: '12px'
                }}>
                  Not added
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setBodyFatForm({
                      value_percent: '',
                      source: 'Estimate',
                      measured_at: new Date().toISOString().split('T')[0]
                    });
                    setShowBodyFatModal(true);
                  }}
                  style={{
                    background: 'var(--brand-primary)',
                    color: 'white',
                    border: 'none',
                    padding: '8px 16px',
                    borderRadius: '8px',
                    fontSize: '13px',
                    fontWeight: '500',
                    cursor: 'pointer'
                  }}
                >
                  Add body fat
                </button>
                {/* Disclaimer */}
                <div style={{ 
                  fontSize: '11px', 
                  color: 'var(--text-muted)',
                  fontStyle: 'italic',
                  marginTop: '12px'
                }}>
                  Estimated value. For accuracy use DEXA / InBody.
                </div>
              </div>
            )
          ) : (
            // FREE users see paywall prompt
            <div style={{ marginTop: '8px' }}>
              <div style={{ 
                fontSize: '13px', 
                color: 'var(--text-secondary)',
                marginBottom: '12px'
              }}>
                Track your body composition with Pro
              </div>
              <button
                type="button"
                onClick={() => setShowBodyFatPaywall(true)}
                style={{
                  background: 'var(--brand-primary)',
                  color: 'white',
                  border: 'none',
                  padding: '8px 16px',
                  borderRadius: '8px',
                  fontSize: '13px',
                  fontWeight: '500',
                  cursor: 'pointer'
                }}
              >
                Unlock Body Fat %
              </button>
            </div>
          )}
        </div>

        {/* Allergies Section - Advanced OR connected to professional */}
        {canAccessHydrationAllergies && (
        <div style={{
          background: 'var(--bg-section)',
          borderRadius: '12px',
          padding: '16px 20px',
          marginBottom: '24px'
        }}>
          <div style={{ 
            display: 'flex', 
            justifyContent: 'space-between', 
            alignItems: 'center',
            marginBottom: '12px'
          }}>
            <div>
              <div style={{ fontSize: '14px', fontWeight: '600', color: 'var(--text-primary)' }}>
                Allergies
              </div>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px' }}>
                Get warnings when logging foods with these allergens
              </div>
            </div>
          </div>
          
          {/* Base allergens */}
          <div style={{ 
            display: 'flex', 
            flexWrap: 'wrap', 
            gap: '8px',
            marginBottom: '12px'
          }}>
            {SUPPORTED_ALLERGENS.map(allergen => (
              <button
                key={allergen}
                type="button"
                onClick={() => toggleAllergy(allergen)}
                disabled={savingAllergies}
                style={{
                  padding: '8px 14px',
                  borderRadius: '20px',
                  border: selectedAllergies.includes(allergen) ? '2px solid var(--brand-primary)' : '1px solid #e5e7eb',
                  background: selectedAllergies.includes(allergen) ? 'rgba(59, 130, 246, 0.1)' : 'white',
                  color: selectedAllergies.includes(allergen) ? 'var(--brand-primary)' : 'var(--text-secondary)',
                  fontSize: '13px',
                  fontWeight: selectedAllergies.includes(allergen) ? '600' : '400',
                  cursor: savingAllergies ? 'wait' : 'pointer',
                  transition: 'all 0.15s ease',
                  textTransform: 'capitalize'
                }}
              >
                {selectedAllergies.includes(allergen) && '✓ '}{allergen}
              </button>
            ))}
          </div>
          
          {/* Extended allergens - Advanced */}
          <div style={{ marginBottom: '12px' }}>
            <button
              type="button"
              onClick={() => setShowMoreAllergies(!showMoreAllergies)}
              style={{
                background: 'none',
                border: 'none',
                padding: '6px 0',
                fontSize: '13px',
                color: 'var(--brand-primary)',
                cursor: 'pointer',
                fontWeight: '500',
                display: 'flex',
                alignItems: 'center',
                gap: '4px'
              }}
            >
              {showMoreAllergies ? '− Less allergies' : '+ More allergies'}
            </button>
            
            {showMoreAllergies && (
              <div style={{ 
                display: 'flex', 
                flexWrap: 'wrap', 
                gap: '8px',
                marginTop: '8px',
                paddingTop: '8px',
                borderTop: '1px solid rgba(0,0,0,0.05)'
              }}>
                {EXTENDED_ALLERGENS.map(allergen => (
                  <button
                    key={allergen}
                    type="button"
                    onClick={() => toggleAllergy(allergen)}
                    disabled={savingAllergies}
                    style={{
                      padding: '8px 14px',
                      borderRadius: '20px',
                      border: selectedAllergies.includes(allergen) ? '2px solid var(--brand-primary)' : '1px solid #e5e7eb',
                      background: selectedAllergies.includes(allergen) ? 'rgba(59, 130, 246, 0.1)' : 'white',
                      color: selectedAllergies.includes(allergen) ? 'var(--brand-primary)' : 'var(--text-secondary)',
                      fontSize: '13px',
                      fontWeight: selectedAllergies.includes(allergen) ? '600' : '400',
                      cursor: savingAllergies ? 'wait' : 'pointer',
                      transition: 'all 0.15s ease',
                      textTransform: 'capitalize'
                    }}
                  >
                    {selectedAllergies.includes(allergen) && '✓ '}{allergen}
                  </button>
                ))}
              </div>
            )}
          </div>
          
          <div style={{ 
            fontSize: '11px', 
            color: 'var(--text-muted)',
            fontStyle: 'italic'
          }}>
            Warnings are based on ingredient data when available. Not all foods have allergen information.
          </div>
        </div>
        )}

        {/* Share with Professional Section - Advanced only */}
        {isProfessional && (
        <div style={{
          background: 'var(--bg-section)',
          borderRadius: '12px',
          padding: '16px 20px',
          marginBottom: '24px'
        }}>
          <div style={{ 
            display: 'flex', 
            justifyContent: 'space-between', 
            alignItems: 'center',
            marginBottom: '12px'
          }}>
            <div>
              <div style={{ fontSize: '14px', fontWeight: '600', color: 'var(--text-primary)' }}>
                Share with Professional
              </div>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px' }}>
                Read-only access to your nutrition data for your selected professional
              </div>
            </div>
            <button
              type="button"
              onClick={toggleShareLink}
              disabled={loadingShare}
              style={{
                padding: '6px 14px',
                borderRadius: '16px',
                border: 'none',
                background: shareEnabled ? '#22c55e' : '#e5e7eb',
                color: shareEnabled ? 'white' : '#6b7280',
                fontSize: '12px',
                fontWeight: '500',
                cursor: loadingShare ? 'wait' : 'pointer',
                transition: 'all 0.2s ease'
              }}
            >
              {shareEnabled ? 'Enabled' : 'Disabled'}
            </button>
          </div>
          
          {shareEnabled && shareUrl && (
            <div style={{ marginTop: '12px' }}>
              <div style={{
                display: 'flex',
                gap: '8px',
                alignItems: 'center',
                background: 'var(--bg-card)',
                border: '1px solid #e5e7eb',
                borderRadius: '8px',
                padding: '8px 12px'
              }}>
                <input
                  type="text"
                  value={shareUrl}
                  readOnly
                  style={{
                    flex: 1,
                    border: 'none',
                    outline: 'none',
                    fontSize: '12px',
                    color: 'var(--text-secondary)',
                    background: 'transparent'
                  }}
                />
                <button
                  type="button"
                  onClick={copyShareLink}
                  style={{
                    padding: '4px 10px',
                    borderRadius: '6px',
                    border: 'none',
                    background: 'var(--brand-primary)',
                    color: 'white',
                    fontSize: '11px',
                    fontWeight: '500',
                    cursor: 'pointer'
                  }}
                >
                  Copy
                </button>
              </div>
              
              <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginTop: '10px'
              }}>
                <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                  Nutritionist can view: daily logs, macros, reports, notes
                </span>
                <button
                  type="button"
                  onClick={regenerateShareLink}
                  disabled={loadingShare}
                  style={{
                    background: 'none',
                    border: 'none',
                    fontSize: '11px',
                    color: 'var(--text-muted)',
                    cursor: 'pointer',
                    textDecoration: 'underline'
                  }}
                >
                  Regenerate link
                </button>
              </div>
            </div>
          )}
        </div>
        )}

        <form onSubmit={handleSubmit} className="profile-form">
          {/* Units System Toggle - Premium Segmented Control */}
          <div style={{ marginBottom: '28px' }}>
            <label style={{ 
              display: 'block', 
              fontWeight: '600', 
              fontSize: '14px', 
              color: '#1F2933',
              marginBottom: '12px'
            }}>
              Units System
            </label>
            
            {/* Pill Toggle Container */}
            <div style={{ 
              display: 'inline-flex',
              background: '#E0EDEA',
              borderRadius: '12px',
              padding: '4px',
              boxShadow: 'inset 0 1px 2px rgba(0,0,0,0.04)'
            }}>
              <button
                type="button"
                disabled={savingUnits}
                onClick={() => handleUnitsChange('metric')}
                style={{
                  padding: '11px 26px',
                  borderRadius: '10px',
                  border: 'none',
                  background: formData.units_system === 'metric' 
                    ? 'linear-gradient(135deg, #2F8F8B 0%, #6FB1AC 100%)' 
                    : 'transparent',
                  color: formData.units_system === 'metric' ? 'white' : '#6B7280',
                  cursor: savingUnits ? 'wait' : 'pointer',
                  fontWeight: '600',
                  fontSize: '14px',
                  transition: 'all 0.3s ease',
                  opacity: savingUnits ? 0.7 : 1,
                  boxShadow: formData.units_system === 'metric' 
                    ? '0 3px 10px rgba(47, 143, 139, 0.3)' 
                    : 'none',
                  minWidth: '100px'
                }}
              >
                Metric
              </button>
              <button
                type="button"
                disabled={savingUnits}
                onClick={() => handleUnitsChange('imperial')}
                style={{
                  padding: '11px 26px',
                  borderRadius: '10px',
                  border: 'none',
                  background: formData.units_system === 'imperial' 
                    ? 'linear-gradient(135deg, #2F8F8B 0%, #6FB1AC 100%)' 
                    : 'transparent',
                  color: formData.units_system === 'imperial' ? 'white' : '#6B7280',
                  cursor: savingUnits ? 'wait' : 'pointer',
                  fontWeight: '600',
                  fontSize: '14px',
                  transition: 'all 0.3s ease',
                  opacity: savingUnits ? 0.7 : 1,
                  boxShadow: formData.units_system === 'imperial' 
                    ? '0 3px 10px rgba(47, 143, 139, 0.3)' 
                    : 'none',
                  minWidth: '100px'
                }}
              >
                Imperial
              </button>
            </div>
            
            {/* Helper Text */}
            <p style={{ 
              fontSize: '12px', 
              color: '#9CA3AF', 
              marginTop: '10px',
              marginBottom: 0
            }}>
              {formData.units_system === 'metric' 
                ? 'kg, cm, g, ml' 
                : 'lb, ft/in, oz, fl oz'}
              {savingUnits && <span style={{ marginLeft: '8px', color: '#2F8F8B' }}>Saving...</span>}
            </p>
          </div>

          <div className="form-row">
            {/* Weight - conditional label based on units */}
            <div className="form-group">
              <label>Weight ({formData.units_system === 'imperial' ? 'lb' : 'kg'})</label>
              <input
                type="number"
                step="0.1"
                min={formData.units_system === 'imperial' ? 44 : 20}
                max={formData.units_system === 'imperial' ? 660 : 300}
                value={formData.weight}
                onChange={(e) => handleValidatedFieldChange('weight', e.target.value, 'weight')}
                onFocus={handleInputFocus}
                onBlur={handleInputBlur}
                onKeyDown={handleKeyDown}
                data-field="weight"
                placeholder={formData.units_system === 'imperial' ? '154' : '70'}
                style={fieldErrors.weight ? { borderColor: '#dc2626' } : {}}
                required
              />
              {fieldErrors.weight && (
                <div style={{ color: '#dc2626', fontSize: '12px', marginTop: '4px' }}>
                  {fieldErrors.weight}
                </div>
              )}
            </div>

            {/* Height - conditional fields based on units */}
            {formData.units_system === 'metric' ? (
              <div className="form-group">
                <label>Height (cm)</label>
                <input
                  type="number"
                  step="1"
                  min="50"
                  max="250"
                  value={formData.height}
                  onChange={(e) => handleValidatedFieldChange('height', e.target.value, 'height')}
                  onFocus={handleInputFocus}
                  onBlur={handleInputBlur}
                  onKeyDown={handleKeyDown}
                  data-field="height"
                  placeholder="175"
                  style={fieldErrors.height ? { borderColor: '#dc2626' } : {}}
                  required
                />
                {fieldErrors.height && (
                  <div style={{ color: '#dc2626', fontSize: '12px', marginTop: '4px' }}>
                    {fieldErrors.height}
                  </div>
                )}
              </div>
            ) : (
              <div className="form-group">
                <label>Height (ft & in)</label>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  <input
                    type="number"
                    step="1"
                    min="1"
                    max="8"
                    value={formData.heightFt}
                    onChange={(e) => handleValidatedFieldChange('heightFt', e.target.value, 'heightFt')}
                    onFocus={handleInputFocus}
                    onBlur={handleInputBlur}
                    onKeyDown={handleKeyDown}
                    data-field="heightFt"
                    placeholder="5"
                    style={{ width: '70px', ...(fieldErrors.heightFt ? { borderColor: '#dc2626' } : {}) }}
                    required
                  />
                  <span style={{ color: 'var(--text-secondary)', fontSize: '14px' }}>ft</span>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    max="11"
                    value={formData.heightIn}
                    onChange={(e) => handleValidatedFieldChange('heightIn', e.target.value, 'heightIn')}
                    onFocus={handleInputFocus}
                    onBlur={handleInputBlur}
                    onKeyDown={handleKeyDown}
                    data-field="heightIn"
                    placeholder="10"
                    style={{ width: '70px', ...(fieldErrors.heightIn ? { borderColor: '#dc2626' } : {}) }}
                  />
                  <span style={{ color: 'var(--text-secondary)', fontSize: '14px' }}>in</span>
                </div>
                {(fieldErrors.heightFt || fieldErrors.heightIn) && (
                  <div style={{ color: '#dc2626', fontSize: '12px', marginTop: '4px' }}>
                    {fieldErrors.heightFt || fieldErrors.heightIn}
                  </div>
                )}
              </div>
            )}

            <div className="form-group">
              <label>Age</label>
              <input
                type="number"
                min="10"
                max="120"
                value={formData.age}
                onChange={(e) => handleValidatedFieldChange('age', e.target.value, 'age')}
                onFocus={handleInputFocus}
                onBlur={handleInputBlur}
                onKeyDown={handleKeyDown}
                data-field="age"
                style={fieldErrors.age ? { borderColor: '#dc2626' } : {}}
                required
              />
              {fieldErrors.age && (
                <div style={{ color: '#dc2626', fontSize: '12px', marginTop: '4px' }}>
                  {fieldErrors.age}
                </div>
              )}
            </div>
          </div>

          <div className="form-row">
            <div className="form-group">
              <label>Gender</label>
              <select value={formData.gender} onChange={(e) => handleFieldChange('gender', e.target.value)}>
                <option value="male">Male</option>
                <option value="female">Female</option>
                <option value="other">Other</option>
              </select>
            </div>

            <div className="form-group">
              <label>Goal</label>
              <select value={formData.goal} onChange={(e) => handleFieldChange('goal', e.target.value)}>
                <option value="lose">Lose Weight</option>
                <option value="maintain">Maintain Weight</option>
                <option value="gain">Gain Weight</option>
              </select>
            </div>
          </div>

          <div className="form-row">
            <div className="form-group">
              <label>Activity Level</label>
              <select value={formData.activity_level} onChange={(e) => handleFieldChange('activity_level', e.target.value)}>
                <option value="sedentary">Sedentary (little or no exercise)</option>
                <option value="light">Light (exercise 1-3 days/week)</option>
                <option value="moderate">Moderate (exercise 3-5 days/week)</option>
                <option value="active">Active (exercise 6-7 days/week)</option>
                <option value="very_active">Very Active (intense exercise daily)</option>
              </select>
            </div>

            <div className="form-group">
              <label>Diet Type</label>
              <select value={formData.diet_type} onChange={(e) => handleFieldChange('diet_type', e.target.value)}>
                <option value="regular">Regular</option>
                <option value="high_protein">High Protein</option>
                <option value="low_carb">Low Carb</option>
                <option value="vegetarian">Vegetarian</option>
                <option value="vegan">Vegan</option>
              </select>
            </div>
          </div>

          <div className="form-group">
            <label>Foods to Avoid (comma-separated)</label>
            <input
              type="text"
              value={formData.foods_to_avoid}
              onChange={(e) => handleFieldChange('foods_to_avoid', e.target.value)}
              placeholder="e.g., seafood, spicy food"
            />
          </div>

          <div className="form-group">
            <label>Cuisine Preferences (comma-separated, optional)</label>
            <input
              type="text"
              value={formData.cuisine_preferences}
              onChange={(e) => handleFieldChange('cuisine_preferences', e.target.value)}
              placeholder="e.g., Italian, Asian, Mediterranean"
            />
          </div>

          <div style={{marginTop: '24px', paddingTop: '24px', borderTop: '1px solid var(--border-light)'}}>
            <h3 className="heading-4" style={{marginBottom: '16px'}}>Daily Macro Targets (optional)</h3>
            <p className="body-small" style={{marginBottom: '16px', color: 'var(--text-secondary)'}}>
              Leave empty to use auto-calculated defaults based on your profile
            </p>

            <div className="form-row">
              <div className="form-group">
                <label>Protein (g)</label>
                <input
                  type="number"
                  step="1"
                  min="0"
                  max="400"
                  value={formData.daily_protein_target}
                  onChange={(e) => handleMacroFieldChange('daily_protein_target', e.target.value)}
                  onFocus={handleInputFocus}
                  onBlur={handleInputBlur}
                  onKeyDown={handleKeyDown}
                  data-field="protein"
                  placeholder="Auto-calculated"
                  style={macroErrors.protein ? { borderColor: '#dc2626' } : {}}
                />
                {macroErrors.protein && (
                  <div style={{ color: '#dc2626', fontSize: '12px', marginTop: '4px' }}>
                    {macroErrors.protein}
                  </div>
                )}
              </div>

              <div className="form-group">
                <label>Carbs (g)</label>
                <input
                  type="number"
                  step="1"
                  min="0"
                  max="600"
                  value={formData.daily_carb_target}
                  onChange={(e) => handleMacroFieldChange('daily_carb_target', e.target.value)}
                  onFocus={handleInputFocus}
                  onBlur={handleInputBlur}
                  onKeyDown={handleKeyDown}
                  data-field="carbs"
                  placeholder="Auto-calculated"
                  style={macroErrors.carbs ? { borderColor: '#dc2626' } : {}}
                />
                {macroErrors.carbs && (
                  <div style={{ color: '#dc2626', fontSize: '12px', marginTop: '4px' }}>
                    {macroErrors.carbs}
                  </div>
                )}
              </div>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label>Fats (g)</label>
                <input
                  type="number"
                  step="1"
                  min="0"
                  max="200"
                  value={formData.daily_fat_target}
                  onChange={(e) => handleMacroFieldChange('daily_fat_target', e.target.value)}
                  onFocus={handleInputFocus}
                  onBlur={handleInputBlur}
                  onKeyDown={handleKeyDown}
                  data-field="fats"
                  placeholder="Auto-calculated"
                  style={macroErrors.fats ? { borderColor: '#dc2626' } : {}}
                />
                {macroErrors.fats && (
                  <div style={{ color: '#dc2626', fontSize: '12px', marginTop: '4px' }}>
                    {macroErrors.fats}
                  </div>
                )}
              </div>

              <div className="form-group">
                <label>Fiber (g)</label>
                <input
                  type="number"
                  step="1"
                  min="0"
                  max="100"
                  value={formData.daily_fiber_target}
                  onChange={(e) => handleMacroFieldChange('daily_fiber_target', e.target.value)}
                  onFocus={handleInputFocus}
                  onBlur={handleInputBlur}
                  onKeyDown={handleKeyDown}
                  data-field="fiber"
                  placeholder="Auto-calculated"
                  style={macroErrors.fiber ? { borderColor: '#dc2626' } : {}}
                />
                {macroErrors.fiber && (
                  <div style={{ color: '#dc2626', fontSize: '12px', marginTop: '4px' }}>
                    {macroErrors.fiber}
                  </div>
                )}
              </div>

              <div className="form-group">
                <label>Sugar (g)</label>
                <input
                  type="number"
                  step="1"
                  min="0"
                  max="150"
                  value={formData.daily_sugar_target}
                  onChange={(e) => handleMacroFieldChange('daily_sugar_target', e.target.value)}
                  onFocus={handleInputFocus}
                  onBlur={handleInputBlur}
                  onKeyDown={handleKeyDown}
                  data-field="sugar"
                  placeholder="50"
                  style={macroErrors.sugar ? { borderColor: '#dc2626' } : {}}
                />
                {macroErrors.sugar && (
                  <div style={{ color: '#dc2626', fontSize: '12px', marginTop: '4px' }}>
                    {macroErrors.sugar}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Theme Section */}
          <div className="profile-section" style={{ marginTop: '24px' }}>
            <h2 className="section-title">Appearance</h2>
            <div className="form-group">
              <label>Theme</label>
              <div style={{
                display: 'flex',
                gap: '8px',
                marginTop: '8px'
              }}>
                {[
                  { value: 'system', label: 'System', icon: '💻' },
                  { value: 'light', label: 'Light', icon: '☀️' },
                  { value: 'dark', label: 'Dark', icon: '🌙' }
                ].map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => handleThemeChange(option.value)}
                    style={{
                      flex: 1,
                      padding: '12px 16px',
                      border: theme === option.value ? '2px solid var(--brand-primary)' : '1px solid var(--border-medium)',
                      borderRadius: '10px',
                      background: theme === option.value ? 'var(--brand-light)' : 'var(--bg-card)',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: '4px',
                      transition: 'all 0.2s ease'
                    }}
                  >
                    <span style={{ fontSize: '20px' }}>{option.icon}</span>
                    <span style={{
                      fontSize: '13px',
                      fontWeight: theme === option.value ? '600' : '500',
                      color: theme === option.value ? 'var(--brand-primary)' : 'var(--text-primary)'
                    }}>
                      {option.label}
                    </span>
                  </button>
                ))}
              </div>
              <p style={{ 
                fontSize: '12px', 
                color: 'var(--text-muted)', 
                marginTop: '8px',
                marginBottom: 0 
              }}>
                {theme === 'system' ? 'Follows your device setting' : `Using ${theme} mode`}
              </p>
            </div>
          </div>

        </form>
      </div>
      
      {/* Sticky Auto-save Status Toast */}
      <AutoSaveToast 
        saveStatus={saveStatus}
        onRetry={handleRetry}
      />
      
      {/* Body Fat Modal */}
      {showBodyFatModal && (
        <div className="modal-overlay" onClick={() => setShowBodyFatModal(false)}>
          <div 
            className="modal-content" 
            onClick={(e) => e.stopPropagation()}
            style={{
              maxWidth: '360px',
              padding: '24px',
              borderRadius: '16px'
            }}
          >
            <h3 style={{ 
              margin: '0 0 20px 0', 
              fontSize: '17px', 
              fontWeight: '600',
              color: 'var(--text-primary)',
              textAlign: 'center'
            }}>
              {bodyFat ? 'Update Body Fat' : 'Add Body Fat'}
            </h3>
            
            <div style={{ marginBottom: '16px' }}>
              <label style={{ 
                display: 'block', 
                fontSize: '13px', 
                fontWeight: '500', 
                color: 'var(--text-secondary)',
                marginBottom: '6px'
              }}>
                Body Fat %
              </label>
              <input
                type="number"
                step="0.1"
                min="1"
                max="70"
                value={bodyFatForm.value_percent}
                onChange={(e) => setBodyFatForm({ ...bodyFatForm, value_percent: e.target.value })}
                placeholder="e.g. 18.5"
                style={{
                  width: '100%',
                  padding: '12px',
                  border: '1px solid #E5E7EB',
                  borderRadius: '8px',
                  fontSize: '15px',
                  boxSizing: 'border-box'
                }}
              />
              <button
                type="button"
                onClick={() => setShowBodyFatInfo(!showBodyFatInfo)}
                style={{
                  background: 'none',
                  border: 'none',
                  padding: '6px 0',
                  fontSize: '12px',
                  color: 'var(--text-muted)',
                  cursor: 'pointer',
                  textDecoration: 'underline'
                }}
              >
                Don't know your body fat?
              </button>
              
              {/* Body Fat Info Box */}
              {showBodyFatInfo && (
                <div style={{
                  marginTop: '8px',
                  padding: '12px',
                  background: 'var(--bg-section)',
                  borderRadius: '8px',
                  fontSize: '12px',
                  color: 'var(--text-secondary)',
                  lineHeight: '1.5'
                }}>
                  <p style={{ margin: '0 0 10px 0' }}>
                    Body fat is optional. Metrya works normally without it.
                  </p>
                  <p style={{ margin: '0 0 6px 0', fontWeight: '500', color: 'var(--text-primary)' }}>
                    Methods overview:
                  </p>
                  <ul style={{ margin: '0 0 10px 0', paddingLeft: '16px' }}>
                    <li><strong>DEXA</strong> – most accurate (recommended)</li>
                    <li><strong>InBody / BIA</strong> – estimate, affected by hydration</li>
                    <li><strong>Caliper</strong> – estimate, depends on technician</li>
                    <li><strong>Estimate</strong> – self-reported, least accurate</li>
                  </ul>
                  <p style={{ margin: 0, fontStyle: 'italic' }}>
                    Metrya does not guess body fat.
                  </p>
                </div>
              )}
            </div>
            
            <div style={{ marginBottom: '16px' }}>
              <label style={{ 
                display: 'block', 
                fontSize: '13px', 
                fontWeight: '500', 
                color: 'var(--text-secondary)',
                marginBottom: '6px'
              }}>
                Measurement Method
              </label>
              <select
                value={bodyFatForm.source}
                onChange={(e) => setBodyFatForm({ ...bodyFatForm, source: e.target.value })}
                style={{
                  width: '100%',
                  padding: '12px',
                  border: '1px solid #E5E7EB',
                  borderRadius: '8px',
                  fontSize: '15px',
                  boxSizing: 'border-box',
                  background: 'white'
                }}
              >
                <option value="DEXA">DEXA Scan</option>
                <option value="InBody">InBody / BIA</option>
                <option value="Caliper">Caliper (Skinfold)</option>
                <option value="Estimate">Estimate</option>
              </select>
            </div>
            
            <div style={{ marginBottom: '20px' }}>
              <label style={{ 
                display: 'block', 
                fontSize: '13px', 
                fontWeight: '500', 
                color: 'var(--text-secondary)',
                marginBottom: '6px'
              }}>
                Date of Measurement
              </label>
              <input
                type="date"
                value={bodyFatForm.measured_at}
                onChange={(e) => setBodyFatForm({ ...bodyFatForm, measured_at: e.target.value })}
                style={{
                  width: '100%',
                  padding: '12px',
                  border: '1px solid #E5E7EB',
                  borderRadius: '8px',
                  fontSize: '15px',
                  boxSizing: 'border-box'
                }}
              />
            </div>
            
            <div style={{ display: 'flex', gap: '12px' }}>
              <button
                type="button"
                onClick={() => setShowBodyFatModal(false)}
                style={{
                  flex: 1,
                  padding: '12px',
                  border: '1px solid #E5E7EB',
                  borderRadius: '8px',
                  background: 'var(--bg-card)',
                  color: 'var(--text-secondary)',
                  fontSize: '14px',
                  fontWeight: '500',
                  cursor: 'pointer'
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveBodyFat}
                disabled={savingBodyFat}
                style={{
                  flex: 1,
                  padding: '12px',
                  border: 'none',
                  borderRadius: '8px',
                  background: 'var(--brand-primary)',
                  color: 'white',
                  fontSize: '14px',
                  fontWeight: '500',
                  cursor: savingBodyFat ? 'wait' : 'pointer',
                  opacity: savingBodyFat ? 0.7 : 1
                }}
              >
                {savingBodyFat ? 'Saving...' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}
      
      {/* Body Fat Paywall - Uses unified modal */}
      <AdvancedPaywallModal 
        isOpen={showBodyFatPaywall}
        onClose={() => setShowBodyFatPaywall(false)}
        onUpgrade={() => {
          setShowBodyFatPaywall(false);
          setCurrentView('pricing');
        }}
        featureName="Body Fat Estimation"
      />
    </div>
  );
}

export default App;