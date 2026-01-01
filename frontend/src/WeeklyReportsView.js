import React, { useState, useEffect, useCallback } from 'react';

const API_URL = process.env.REACT_APP_BACKEND_URL;

// ==================== REUSABLE COMPONENTS ====================

const Card = ({ title, children }) => (
  <div style={{
    background: 'white',
    borderRadius: '12px',
    padding: '20px',
    boxShadow: '0 2px 8px rgba(0,0,0,0.06)',
    marginBottom: '16px'
  }}>
    {title && <h3 style={{ 
      fontSize: '16px', 
      fontWeight: '600', 
      marginBottom: '14px', 
      color: 'var(--text-primary)',
      margin: '0 0 14px 0'
    }}>{title}</h3>}
    {children}
  </div>
);

const StatBox = ({ label, value, subtext, color }) => (
  <div style={{ textAlign: 'center', flex: 1, minWidth: '80px' }}>
    <div style={{ fontSize: '11px', color: 'var(--text-secondary)', marginBottom: '4px' }}>{label}</div>
    <div style={{ fontSize: '24px', fontWeight: '700', color: color || 'var(--text-primary)' }}>{value}</div>
    {subtext && <div style={{ fontSize: '10px', color: 'var(--text-muted)', marginTop: '2px' }}>{subtext}</div>}
  </div>
);

const Insight = ({ text }) => (
  <div style={{ 
    fontSize: '13px', 
    color: 'var(--text-secondary)', 
    marginTop: '12px',
    paddingTop: '10px',
    borderTop: '1px solid var(--border-color)'
  }}>
    {text}
  </div>
);

const ProgressBar = ({ value, max, color, label, targetsEnabled = false }) => {
  const pct = max > 0 ? Math.min((value / max) * 100, 100) : 0;
  const realPct = max > 0 ? (value / max) * 100 : 0;
  
  // Calculate status
  const getStatus = () => {
    if (!targetsEnabled || !max) return null;
    if (realPct < 80) return { label: 'Low', color: '#f59e0b' };
    if (realPct > 120) return { label: 'High', color: '#ef4444' };
    return { label: 'OK', color: '#22c55e' };
  };
  
  const status = getStatus();
  
  return (
    <div style={{ marginBottom: '10px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '3px' }}>
        <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>{label}</span>
        <span style={{ fontSize: '12px', fontWeight: '500' }}>
          {Math.round(value)}g / {max}g
          {status && (
            <span style={{ marginLeft: '6px', color: status.color, fontWeight: '500' }}>
              {status.label}
            </span>
          )}
        </span>
      </div>
      <div style={{ height: '6px', backgroundColor: '#e5e7eb', borderRadius: '3px', overflow: 'hidden' }}>
        <div style={{ 
          width: `${pct}%`, 
          height: '100%', 
          backgroundColor: color,
          borderRadius: '3px'
        }} />
      </div>
    </div>
  );
};

// Helper: Get target status (same as Daily)
const getTargetStatus = (intake, target) => {
  if (!target || target === 0) return null;
  const percent = (intake / target) * 100;
  if (percent < 80) return { label: 'Low', color: '#f59e0b' };
  if (percent > 120) return { label: 'High', color: '#ef4444' };
  return { label: 'OK', color: '#22c55e' };
};

// Macro row component (same as Daily)
const MacroRow = ({ label, value, unit, target, icon }) => {
  const status = getTargetStatus(value, target);
  return (
    <div style={{
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      padding: '10px 0',
      borderBottom: '1px solid #f3f4f6'
    }}>
      <span style={{ fontSize: '14px', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
        <span>{icon}</span> {label}
      </span>
      <span style={{ fontSize: '14px', fontWeight: '500' }}>
        {Math.round(value)}{unit}
        {target && (
          <span style={{ color: 'var(--text-muted)', fontWeight: '400' }}> / {Math.round(target)}{unit}</span>
        )}
        {status && (
          <span style={{ marginLeft: '8px', color: status.color, fontWeight: '500', fontSize: '12px' }}>
            {status.label}
          </span>
        )}
      </span>
    </div>
  );
};

// Micronutrient item component (same as Daily)
const MicroItem = ({ micro, value, config }) => {
  if (!config) return null;
  
  const formatted = config.unit === 'mcg' ? (value || 0).toFixed(2) : Math.round(value || 0);
  const dvPercent = config.dv ? Math.round((value / config.dv) * 100) : null;
  const status = getTargetStatus(value, config.dv);
  
  return (
    <div style={{
      display: 'flex',
      alignItems: 'center',
      gap: '8px',
      padding: '8px 10px',
      background: '#f9fafb',
      borderRadius: '8px'
    }}>
      <span style={{ fontSize: '14px' }}>{config.icon}</span>
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: '13px', fontWeight: '500' }}>
          {formatted} {config.unit}
          {status && (
            <span style={{ marginLeft: '6px', fontSize: '10px', color: status.color, fontWeight: '500' }}>
              {status.label}
            </span>
          )}
        </div>
        <div style={{ fontSize: '11px', color: '#6b7280' }}>
          {config.name}
          {dvPercent !== null && (
            <span style={{ 
              marginLeft: '4px',
              color: dvPercent >= 100 ? '#059669' : dvPercent >= 50 ? '#0d9488' : '#9ca3af'
            }}>
              · {dvPercent}% DV
            </span>
          )}
        </div>
      </div>
    </div>
  );
};

// ==================== WEEK SUMMARY SENTENCE ====================

const getWeekSummary = (report) => {
  const daysLogged = report.consistency?.days_logged || 0;
  const daysOnTarget = report.calories_vs_target?.days_on_target || 0;
  const avgProtein = report.macro_balance?.avg_protein || 0;
  const proteinTarget = report.macro_balance?.protein_target || 0;
  
  // Priority 1: Consistency (logged < 4 days)
  if (daysLogged < 4) {
    return "You logged inconsistently this week, which may affect accuracy.";
  }
  
  // Priority 2: Calories (check days on target)
  const goodCalorieWeek = daysOnTarget >= 4;
  
  // Priority 3: Protein (below target on most logged days)
  const proteinRatio = proteinTarget > 0 ? avgProtein / proteinTarget : 1;
  const lowProtein = proteinRatio < 0.85;
  
  // Determine sentence based on priority
  if (daysLogged >= 5 && goodCalorieWeek && !lowProtein) {
    return "Calories and protein were generally well balanced this week.";
  }
  
  if (goodCalorieWeek) {
    return "You stayed within your calorie target on most days this week.";
  }
  
  if (lowProtein) {
    return "Protein intake was below target on most days this week.";
  }
  
  // Fallback: neutral balanced message
  return "Calories and protein were generally well balanced this week.";
};

// ==================== SECTION COMPONENTS ====================

const OverviewSection = ({ data }) => (
  <Card title="📊 Overview">
    <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap' }}>
      <StatBox label="Avg Calories" value={data.avg_daily_calories} subtext="per day" />
      <StatBox label="Protein" value={`${data.avg_protein}g`} />
      <StatBox label="Carbs" value={`${data.avg_carbs}g`} />
      <StatBox label="Fats" value={`${data.avg_fats}g`} />
    </div>
  </Card>
);

const ConsistencySection = ({ data }) => (
  <Card title="📅 Consistency">
    <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', marginBottom: '8px' }}>
      <StatBox 
        label="Days Logged" 
        value={`${data.days_logged}/7`}
        color={data.days_logged >= 5 ? '#22c55e' : data.days_logged >= 3 ? '#eab308' : '#ef4444'}
      />
      <StatBox label="Logging Rate" value={`${data.logging_rate_pct}%`} />
      <StatBox label="Best Streak" value={`${data.longest_streak} days`} />
    </div>
    {data.insight && <Insight text={data.insight} />}
  </Card>
);

const CaloriesSection = ({ data }) => (
  <Card title="🔥 Calories vs Target">
    <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', marginBottom: '12px' }}>
      <StatBox 
        label="Avg Intake" 
        value={data.avg_calories}
        color={Math.abs(data.calorie_diff) <= data.calorie_target * 0.1 ? '#22c55e' : '#eab308'}
      />
      <StatBox label="Target" value={data.calorie_target} />
      <StatBox 
        label="Difference" 
        value={data.calorie_diff > 0 ? `+${data.calorie_diff}` : data.calorie_diff}
        color={data.calorie_diff > 0 ? '#ef4444' : '#3b82f6'}
      />
    </div>
    <div style={{ display: 'flex', gap: '12px', justifyContent: 'center', marginTop: '8px' }}>
      <div style={{ textAlign: 'center' }}>
        <div style={{ 
          width: '32px', height: '32px', borderRadius: '50%', 
          backgroundColor: '#dcfce7', display: 'flex', alignItems: 'center', 
          justifyContent: 'center', margin: '0 auto 4px', fontWeight: '600', color: '#22c55e'
        }}>{data.days_on_target}</div>
        <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>On target</div>
      </div>
      <div style={{ textAlign: 'center' }}>
        <div style={{ 
          width: '32px', height: '32px', borderRadius: '50%', 
          backgroundColor: '#fef3c7', display: 'flex', alignItems: 'center', 
          justifyContent: 'center', margin: '0 auto 4px', fontWeight: '600', color: '#eab308'
        }}>{data.days_over}</div>
        <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>Over</div>
      </div>
      <div style={{ textAlign: 'center' }}>
        <div style={{ 
          width: '32px', height: '32px', borderRadius: '50%', 
          backgroundColor: '#dbeafe', display: 'flex', alignItems: 'center', 
          justifyContent: 'center', margin: '0 auto 4px', fontWeight: '600', color: '#3b82f6'
        }}>{data.days_under}</div>
        <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>Under</div>
      </div>
    </div>
    {data.insight && <Insight text={data.insight} />}
  </Card>
);

const MacroBalanceSection = ({ data, targetsEnabled = false }) => (
  <Card title="🥗 Macros (Daily Average)">
    <MacroRow label="Protein" value={data.avg_protein} unit="g" target={targetsEnabled ? data.protein_target : null} icon="💪" />
    <MacroRow label="Carbohydrates" value={data.avg_carbs} unit="g" target={targetsEnabled ? data.carbs_target : null} icon="🌾" />
    <MacroRow label="Fats" value={data.avg_fats} unit="g" target={targetsEnabled ? data.fats_target : null} icon="🥑" />
    <MacroRow label="Fiber" value={data.avg_fiber || 0} unit="g" target={targetsEnabled ? data.fiber_target : null} icon="🌿" />
    {data.protein_below_target && (
      <div style={{ 
        marginTop: '10px', padding: '8px 12px', backgroundColor: '#fef3c7', 
        borderRadius: '6px', fontSize: '12px', color: '#92400e'
      }}>
        ⚠️ Protein consistently below target
      </div>
    )}
    {data.insight && <Insight text={data.insight} />}
  </Card>
);

const WeightChangeSection = ({ data, unitsSystem, bmi, bodyFat }) => {
  const formatWeight = (kg) => {
    if (kg === null || kg === undefined) return '—';
    if (unitsSystem === 'imperial') return `${(kg * 2.20462).toFixed(1)} lb`;
    return `${kg.toFixed(1)} kg`;
  };

  return (
    <Card title="⚖️ Weight & Body Composition">
      {data.start_weight && data.end_weight ? (
        <div style={{ display: 'flex', gap: '16px', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap' }}>
          <StatBox label="Start" value={formatWeight(data.start_weight)} />
          <div style={{ fontSize: '20px', color: 'var(--text-muted)' }}>→</div>
          <StatBox label="End" value={formatWeight(data.end_weight)} />
          {data.change !== null && (
            <div style={{
              padding: '8px 14px',
              borderRadius: '8px',
              backgroundColor: data.change < 0 ? '#dcfce7' : data.change > 0 ? '#fef3c7' : '#f3f4f6'
            }}>
              <div style={{ fontSize: '10px', color: 'var(--text-secondary)' }}>Change</div>
              <div style={{ fontSize: '18px', fontWeight: '600' }}>
                {data.change > 0 ? '+' : ''}{formatWeight(data.change)}
              </div>
            </div>
          )}
          {bmi && (
            <div style={{
              padding: '8px 14px',
              borderRadius: '8px',
              backgroundColor: bmi.category_key === 'normal' ? '#dcfce7' :
                             bmi.category_key === 'underweight' ? '#dbeafe' :
                             bmi.category_key === 'overweight' ? '#fef3c7' : '#fee2e2'
            }}>
              <div style={{ fontSize: '10px', color: 'var(--text-secondary)' }}>BMI</div>
              <div style={{ fontSize: '18px', fontWeight: '600' }}>{bmi.value}</div>
              <div style={{ fontSize: '9px', color: 'var(--text-muted)' }}>{bmi.category}</div>
            </div>
          )}
          {bodyFat && (
            <div style={{
              padding: '8px 14px',
              borderRadius: '8px',
              backgroundColor: '#f3f4f6'
            }}>
              <div style={{ fontSize: '10px', color: 'var(--text-secondary)' }}>Body Fat</div>
              <div style={{ fontSize: '18px', fontWeight: '600' }}>{bodyFat.value_percent}%</div>
              <div style={{ fontSize: '9px', color: 'var(--text-muted)' }}>{bodyFat.source}</div>
            </div>
          )}
        </div>
      ) : (
        <div style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '10px' }}>
          {data.entries_count === 1 ? 'Only one weigh-in recorded.' : 'No weight data this week.'}
        </div>
      )}
      {data.insight && <Insight text={data.insight} />}
    </Card>
  );
};

const RecommendationsSection = ({ recommendations }) => (
  <Card title="✅ Recommendations">
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      {recommendations.map((rec, i) => (
        <div key={i} style={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: '10px',
          padding: '10px 12px',
          backgroundColor: 'var(--bg-secondary, #f8fafc)',
          borderRadius: '8px'
        }}>
          <span style={{ 
            backgroundColor: 'var(--brand-primary)', 
            color: 'white', 
            borderRadius: '50%',
            width: '20px',
            height: '20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '11px',
            fontWeight: '600',
            flexShrink: 0
          }}>{i + 1}</span>
          <span style={{ fontSize: '13px', color: 'var(--text-primary)' }}>{rec}</span>
        </div>
      ))}
    </div>
  </Card>
);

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

// Weekly Report Micronutrients Section (collapsible, collapsed by default)
const WeeklyReportMicronutrientsSection = ({ micronutrientAverages, targetsEnabled = false, microTargets = {} }) => {
  const [expanded, setExpanded] = useState(false);
  
  const hasAnyData = micronutrientAverages && micronutrientAverages.days_with_data > 0;
  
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
  
  const formatValue = (value, unit) => {
    if (value === null || value === undefined) return 'N/A';
    const rounded = unit === 'mcg' ? Math.round(value * 100) / 100 : Math.round(value * 10) / 10;
    return `${rounded} ${unit}`;
  };
  
  const getDVPercent = (value, dv) => {
    if (value === null || value === undefined || !dv) return null;
    return Math.round((value / dv) * 100);
  };
  
  // Helper to get target status
  const getTargetStatus = (intake, target) => {
    if (!target || target === 0) return null;
    const percent = (intake / target) * 100;
    if (percent < 80) return { label: 'Low', color: '#f59e0b' };
    if (percent > 120) return { label: 'High', color: '#ef4444' };
    return { label: 'OK', color: '#22c55e' };
  };
  
  const micronutrients = Object.entries(MICRONUTRIENT_DV).map(([key, config]) => {
    const value = micronutrientAverages?.[key];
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
  
  // Show top 8 by default, all when expanded
  const visibleMicros = expanded ? sortedMicros : sortedMicros.slice(0, 8);
  const hasMore = sortedMicros.length > 8;
  
  return (
    <div data-testid="weekly-report-micronutrients-section" style={{
      background: 'white',
      borderRadius: '12px',
      padding: '16px 20px',
      boxShadow: '0 2px 8px rgba(0,0,0,0.06)',
      marginBottom: '16px',
      border: '1px solid var(--border-light, #e5e7eb)'
    }}>
      <div 
        style={{ 
          display: 'flex', 
          justifyContent: 'space-between', 
          alignItems: 'center',
          marginBottom: expanded ? '12px' : '0',
          cursor: 'pointer'
        }}
        onClick={() => setExpanded(!expanded)}
        data-testid="weekly-report-micronutrients-toggle"
      >
        <h3 style={{ 
          margin: 0, 
          fontSize: '16px', 
          fontWeight: '600', 
          color: 'var(--text-primary, #1f2937)',
          display: 'flex',
          alignItems: 'center',
          gap: '8px'
        }}>
          <span>💊 Micronutrients</span>
          <span style={{ 
            fontSize: '12px', 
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
                      background: 'var(--bg-secondary, #f9fafb)',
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
                  data-testid="weekly-report-micronutrients-show-toggle"
                >
                  {visibleMicros.length < sortedMicros.length ? 'Show more' : 'Show less'}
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
};

// ==================== HISTORY LIST ====================

const HistoryList = ({ history, onSelectWeek, onGenerateNew }) => {
  const [selectedWeek, setSelectedWeek] = useState('');
  
  const selectableWeeks = history.available.filter(w => !w.generated && w.has_data);
  
  return (
    <div style={{ padding: '20px', maxWidth: '500px', margin: '0 auto' }}>
      <h1 style={{ fontSize: '24px', fontWeight: '700', marginBottom: '20px' }}>Weekly Reports</h1>
      
      {/* Generate new report */}
      <Card title="Generate New Report">
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <select
            value={selectedWeek}
            onChange={(e) => setSelectedWeek(e.target.value)}
            style={{
              flex: 1,
              minWidth: '180px',
              padding: '10px 12px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              fontSize: '13px',
              backgroundColor: 'white'
            }}
          >
            <option value="">Select a week...</option>
            {history.available.map((w) => {
              const isGenerated = w.generated;
              const hasNoData = !w.has_data;
              const isDisabled = isGenerated || hasNoData;
              
              let label = w.label;
              if (isGenerated) label += ' (Already generated)';
              else if (hasNoData) label += ' (no data)';
              
              return (
                <option key={w.week_start} value={w.week_start} disabled={isDisabled}>
                  {label}
                </option>
              );
            })}
          </select>
          <button
            onClick={() => selectedWeek && onGenerateNew(selectedWeek)}
            disabled={!selectedWeek}
            style={{
              padding: '10px 16px',
              backgroundColor: selectedWeek ? 'var(--brand-primary)' : '#e5e7eb',
              color: selectedWeek ? 'white' : 'var(--text-muted)',
              border: 'none',
              borderRadius: '8px',
              cursor: selectedWeek ? 'pointer' : 'not-allowed',
              fontWeight: '500',
              fontSize: '13px'
            }}
          >
            Generate
          </button>
        </div>
        <div style={{ marginTop: '10px', fontSize: '12px', color: 'var(--text-muted)' }}>
          {selectableWeeks.length === 0 
            ? (history.generated.length > 0 
                ? 'All weeks with data have been generated.' 
                : 'No weeks with logged data available yet.')
            : 'Only weeks with logged data can be generated.'}
        </div>
      </Card>
      
      {/* Generated reports */}
      <h2 style={{ fontSize: '16px', fontWeight: '600', marginBottom: '12px', marginTop: '20px' }}>
        Generated Reports
      </h2>
      
      {history.generated.length === 0 ? (
        <Card>
          <div style={{ textAlign: 'center', padding: '16px', color: 'var(--text-secondary)' }}>
            <div style={{ fontSize: '28px', marginBottom: '10px' }}>📊</div>
            <div>No reports generated yet.</div>
            <div style={{ fontSize: '12px', marginTop: '4px' }}>Select a week above to generate your first report.</div>
          </div>
        </Card>
      ) : (
        history.generated.map((report) => (
          <div
            key={report.week_start}
            onClick={() => onSelectWeek(report.week_start)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => e.key === 'Enter' && onSelectWeek(report.week_start)}
            style={{
              background: 'white',
              borderRadius: '10px',
              padding: '14px 16px',
              marginBottom: '10px',
              boxShadow: '0 2px 8px rgba(0,0,0,0.06)',
              cursor: 'pointer',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              transition: 'transform 0.1s ease, box-shadow 0.1s ease'
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.transform = 'translateY(-2px)';
              e.currentTarget.style.boxShadow = '0 4px 12px rgba(0,0,0,0.1)';
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.transform = 'translateY(0)';
              e.currentTarget.style.boxShadow = '0 2px 8px rgba(0,0,0,0.06)';
            }}
          >
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: '600', fontSize: '14px' }}>
                {report.overview?.week_label || `${report.week_start} - ${report.week_end}`}
              </div>
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '3px' }}>
                {report.overview?.days_logged || 0} days logged
              </div>
            </div>
            <div style={{ color: 'var(--brand-primary)', fontSize: '18px' }}>→</div>
          </div>
        ))
      )}
    </div>
  );
};

// ==================== MAIN VIEW ====================

export function WeeklyReportsView({ token, user, setCurrentView }) {
  const [view, setView] = useState('history');
  const [history, setHistory] = useState({ generated: [], available: [] });
  const [selectedWeek, setSelectedWeek] = useState(null);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  
  const unitsSystem = user?.units_system || 'metric';

  const fetchHistory = useCallback(async () => {
    try {
      const response = await fetch(`${API_URL}/api/reports/weekly/history`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      
      if (response.status === 403) {
        setError('pro_required');
        setLoading(false);
        return;
      }
      
      if (!response.ok) throw new Error('Failed to fetch history');
      
      const data = await response.json();
      setHistory(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [token]);

  const fetchReport = useCallback(async (weekStart) => {
    setLoading(true);
    setError('');
    
    try {
      const response = await fetch(`${API_URL}/api/reports/weekly?weekStart=${weekStart}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.detail || 'Failed to load report');
      }
      
      const data = await response.json();
      setReport(data);
      setSelectedWeek(weekStart);
      setView('report');
      fetchHistory();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [token, fetchHistory]);

  useEffect(() => {
    fetchHistory();
  }, [fetchHistory]);

  // Pro-required paywall
  if (error === 'pro_required') {
    return (
      <div style={{ padding: '40px', textAlign: 'center', maxWidth: '360px', margin: '0 auto' }}>
        <div style={{ fontSize: '40px', marginBottom: '14px' }}>📊</div>
        <h2 style={{ fontSize: '22px', marginBottom: '8px' }}>Weekly Reports</h2>
        <p style={{ color: 'var(--text-secondary)', marginBottom: '20px', fontSize: '14px' }}>
          Get detailed weekly insights into your nutrition and progress.
        </p>
        <button
          onClick={() => setCurrentView('pricing')}
          style={{
            padding: '10px 20px',
            backgroundColor: 'var(--brand-primary)',
            color: 'white',
            border: 'none',
            borderRadius: '8px',
            fontWeight: '600',
            cursor: 'pointer',
            fontSize: '14px'
          }}
        >
          Upgrade to Pro
        </button>
      </div>
    );
  }

  if (loading && !report && history.generated.length === 0) {
    return (
      <div style={{ padding: '40px', textAlign: 'center' }}>
        <div style={{ fontSize: '16px', color: 'var(--text-secondary)' }}>Loading...</div>
      </div>
    );
  }

  if (error && error !== 'pro_required') {
    return (
      <div style={{ padding: '40px', textAlign: 'center' }}>
        <div style={{ fontSize: '16px', color: '#ef4444', marginBottom: '14px' }}>{error}</div>
        <button 
          onClick={fetchHistory}
          style={{
            padding: '10px 16px',
            backgroundColor: 'var(--brand-primary)',
            color: 'white',
            border: 'none',
            borderRadius: '8px',
            cursor: 'pointer'
          }}
        >
          Retry
        </button>
      </div>
    );
  }

  // History list view
  if (view === 'history') {
    return (
      <HistoryList 
        history={history}
        onSelectWeek={fetchReport}
        onGenerateNew={fetchReport}
      />
    );
  }

  // Report view
  if (view === 'report' && report) {
    return (
      <div style={{ padding: '20px', maxWidth: '500px', margin: '0 auto' }}>
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '20px' }}>
          <button
            onClick={() => { setView('history'); setReport(null); }}
            style={{
              padding: '6px 12px',
              backgroundColor: 'transparent',
              border: '1px solid var(--border-color)',
              borderRadius: '6px',
              cursor: 'pointer',
              fontSize: '13px'
            }}
          >
            ← Back
          </button>
          <h1 style={{ fontSize: '18px', fontWeight: '700', margin: 0 }}>
            {report.overview?.week_label || selectedWeek}
          </h1>
        </div>
        
        {/* Consistency Summary (text-only) */}
        <div style={{ 
          textAlign: 'center',
          padding: '8px 0 16px 0',
          fontSize: '14px',
          color: 'var(--text-secondary)'
        }}>
          {report.consistency?.days_logged === 0 
            ? 'No days logged this week.'
            : `Logged ${report.consistency?.days_logged || 0}/7 days this week`
          }
        </div>
        
        {/* Week summary sentence */}
        <div style={{ 
          fontSize: '14px', 
          color: 'var(--text-secondary)', 
          marginBottom: '20px',
          lineHeight: '1.5'
        }}>
          {getWeekSummary(report)}
        </div>
        
        {/* Sections in exact order */}
        <OverviewSection data={report.overview} />
        <ConsistencySection data={report.consistency} />
        <CaloriesSection data={report.calories_vs_target} />
        <MacroBalanceSection data={report.macro_balance} targetsEnabled={user?.targets_settings?.targets_enabled} />
        <WeeklyReportMicronutrientsSection 
          micronutrientAverages={report.micronutrient_averages} 
          targetsEnabled={user?.targets_settings?.targets_enabled}
          microTargets={user?.targets_settings?.micro_targets}
        />
        <WeightChangeSection data={report.weight_change} unitsSystem={unitsSystem} bmi={report.bmi} bodyFat={report.body_fat} />
        <RecommendationsSection recommendations={report.recommendations} />
        
        {/* Daily Notes Section - only show if notes exist */}
        {report.daily_notes && report.daily_notes.length > 0 && (
          <Card title="📝 Your Notes">
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {report.daily_notes.map((note, i) => (
                <div key={i} style={{
                  padding: '10px 12px',
                  background: 'var(--bg-secondary, #f8fafc)',
                  borderRadius: '8px'
                }}>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '4px' }}>
                    {new Date(note.date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
                  </div>
                  <div style={{ fontSize: '13px', color: 'var(--text-primary)', lineHeight: '1.4' }}>
                    {note.note_text}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        )}
        
        <div style={{ textAlign: 'center', padding: '16px', color: 'var(--text-muted)', fontSize: '11px' }}>
          Generated {new Date(report.generated_at).toLocaleString()}
        </div>
      </div>
    );
  }

  return null;
}

export default WeeklyReportsView;
