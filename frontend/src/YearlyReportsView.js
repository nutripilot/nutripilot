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

// ==================== SECTION COMPONENTS ====================

const OverviewSection = ({ data }) => (
  <Card title="📊 Overview">
    <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', marginBottom: '12px' }}>
      <StatBox label="Year" value={data.year} />
      <StatBox label="Months Included" value={data.months_included} subtext="with data" />
      <StatBox label="Avg Calories" value={data.avg_daily_calories} subtext="per day" />
      <StatBox label="Primary Goal" value={data.primary_goal?.charAt(0).toUpperCase() + data.primary_goal?.slice(1) || 'N/A'} />
    </div>
    <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '8px' }}>
      Source months: {data.source_months?.join(', ') || 'N/A'}
    </div>
  </Card>
);

const ConsistencySection = ({ data }) => (
  <Card title="📅 Consistency">
    <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', marginBottom: '12px' }}>
      <StatBox 
        label="Avg Logging Rate" 
        value={`${data.avg_logging_rate_pct}%`}
        color={data.avg_logging_rate_pct >= 70 ? '#22c55e' : data.avg_logging_rate_pct >= 50 ? '#eab308' : '#ef4444'}
      />
      <StatBox label="Months Tracked" value={data.months_tracked} />
    </div>
    <div style={{ display: 'flex', gap: '24px', marginTop: '16px', flexWrap: 'wrap' }}>
      <div style={{ 
        flex: 1, 
        minWidth: '120px',
        padding: '12px', 
        backgroundColor: '#f0fdf4', 
        borderRadius: '8px',
        textAlign: 'center'
      }}>
        <div style={{ fontSize: '11px', color: '#166534' }}>Best Month</div>
        <div style={{ fontSize: '16px', fontWeight: '600', color: '#22c55e' }}>{data.best_month}</div>
        <div style={{ fontSize: '12px', color: '#166534' }}>{data.best_month_rate}% logged</div>
      </div>
      <div style={{ 
        flex: 1, 
        minWidth: '120px',
        padding: '12px', 
        backgroundColor: '#fef2f2', 
        borderRadius: '8px',
        textAlign: 'center'
      }}>
        <div style={{ fontSize: '11px', color: '#991b1b' }}>Worst Month</div>
        <div style={{ fontSize: '16px', fontWeight: '600', color: '#ef4444' }}>{data.worst_month}</div>
        <div style={{ fontSize: '12px', color: '#991b1b' }}>{data.worst_month_rate}% logged</div>
      </div>
    </div>
  </Card>
);

const WeightTrendSection = ({ data, unitsSystem, bmi, bodyFat }) => {
  const formatWeight = (kg) => {
    if (kg === null || kg === undefined) return '—';
    if (unitsSystem === 'imperial') return `${(kg * 2.20462).toFixed(1)} lb`;
    return `${kg.toFixed(1)} kg`;
  };

  const getTrendColor = (trend) => {
    if (trend === 'Down') return '#22c55e';
    if (trend === 'Up') return '#ef4444';
    return '#6b7280';
  };

  return (
    <Card title="⚖️ Weight Trend">
      {data.start_weight_kg && data.end_weight_kg ? (
        <div>
          <div style={{ display: 'flex', gap: '16px', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap' }}>
            <div style={{ textAlign: 'center' }}>
              <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>{data.first_month}</div>
              <div style={{ fontSize: '22px', fontWeight: '600' }}>{formatWeight(data.start_weight_kg)}</div>
            </div>
            <div style={{ fontSize: '24px', color: 'var(--text-muted)' }}>→</div>
            <div style={{ textAlign: 'center' }}>
              <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>{data.last_month}</div>
              <div style={{ fontSize: '22px', fontWeight: '600' }}>{formatWeight(data.end_weight_kg)}</div>
            </div>
          </div>
          <div style={{ 
            display: 'flex', 
            justifyContent: 'center', 
            gap: '20px', 
            marginTop: '16px',
            flexWrap: 'wrap'
          }}>
            <div style={{
              padding: '10px 20px',
              borderRadius: '8px',
              backgroundColor: getTrendColor(data.trend) + '15',
              textAlign: 'center'
            }}>
              <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Net Change</div>
              <div style={{ fontSize: '18px', fontWeight: '600', color: getTrendColor(data.trend) }}>
                {data.net_change_kg > 0 ? '+' : ''}{formatWeight(data.net_change_kg)}
              </div>
            </div>
            <div style={{
              padding: '10px 20px',
              borderRadius: '8px',
              backgroundColor: '#f3f4f6',
              textAlign: 'center'
            }}>
              <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Trend</div>
              <div style={{ fontSize: '18px', fontWeight: '600', color: getTrendColor(data.trend) }}>
                {data.trend === 'Up' ? '↑' : data.trend === 'Down' ? '↓' : '→'} {data.trend}
              </div>
            </div>
            {bmi && (
              <div style={{
                padding: '10px 20px',
                borderRadius: '8px',
                backgroundColor: bmi.category_key === 'normal' ? '#dcfce7' :
                               bmi.category_key === 'underweight' ? '#dbeafe' :
                               bmi.category_key === 'overweight' ? '#fef3c7' : '#fee2e2',
                textAlign: 'center'
              }}>
                <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>BMI</div>
                <div style={{ fontSize: '18px', fontWeight: '600' }}>{bmi.value}</div>
                <div style={{ fontSize: '9px', color: 'var(--text-muted)' }}>{bmi.category}</div>
              </div>
            )}
            {bodyFat && (
              <div style={{
                padding: '10px 20px',
                borderRadius: '8px',
                backgroundColor: '#f3f4f6',
                textAlign: 'center'
              }}>
                <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Body Fat</div>
                <div style={{ fontSize: '18px', fontWeight: '600' }}>{bodyFat.value_percent}%</div>
                <div style={{ fontSize: '9px', color: 'var(--text-muted)' }}>{bodyFat.source}</div>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '16px' }}>
          Insufficient weight data for yearly trend analysis.
        </div>
      )}
    </Card>
  );
};

const MacroBalanceSection = ({ data, targetsEnabled = false, effectiveTargets = {} }) => {
  // Helper to get target status
  const getTargetStatus = (intake, target) => {
    if (!target || target === 0) return null;
    const percent = (intake / target) * 100;
    if (percent < 80) return { label: 'Low', color: '#f59e0b' };
    if (percent > 120) return { label: 'High', color: '#ef4444' };
    return { label: 'OK', color: '#22c55e' };
  };
  
  const proteinStatus = targetsEnabled ? getTargetStatus(data.avg_protein_g, effectiveTargets.protein) : null;
  const carbsStatus = targetsEnabled ? getTargetStatus(data.avg_carbs_g, effectiveTargets.carbs) : null;
  const fatsStatus = targetsEnabled ? getTargetStatus(data.avg_fats_g, effectiveTargets.fat) : null;
  
  return (
    <Card title="🥗 Macro Balance">
      <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', marginBottom: '16px' }}>
        <div style={{ textAlign: 'center', flex: 1, minWidth: '80px' }}>
          <div style={{ fontSize: '11px', color: 'var(--text-secondary)', marginBottom: '4px' }}>Protein</div>
          <div style={{ fontSize: '24px', fontWeight: '700', color: '#3b82f6' }}>{Math.round(data.avg_protein_g)}g</div>
          <div style={{ fontSize: '10px', color: 'var(--text-muted)', marginTop: '2px' }}>
            {data.protein_pct}%
            {proteinStatus && <span style={{ marginLeft: '4px', color: proteinStatus.color, fontWeight: '500' }}>{proteinStatus.label}</span>}
          </div>
        </div>
        <div style={{ textAlign: 'center', flex: 1, minWidth: '80px' }}>
          <div style={{ fontSize: '11px', color: 'var(--text-secondary)', marginBottom: '4px' }}>Carbs</div>
          <div style={{ fontSize: '24px', fontWeight: '700', color: '#22c55e' }}>{Math.round(data.avg_carbs_g)}g</div>
          <div style={{ fontSize: '10px', color: 'var(--text-muted)', marginTop: '2px' }}>
            {data.carbs_pct}%
            {carbsStatus && <span style={{ marginLeft: '4px', color: carbsStatus.color, fontWeight: '500' }}>{carbsStatus.label}</span>}
          </div>
        </div>
        <div style={{ textAlign: 'center', flex: 1, minWidth: '80px' }}>
          <div style={{ fontSize: '11px', color: 'var(--text-secondary)', marginBottom: '4px' }}>Fats</div>
          <div style={{ fontSize: '24px', fontWeight: '700', color: '#f59e0b' }}>{Math.round(data.avg_fats_g)}g</div>
          <div style={{ fontSize: '10px', color: 'var(--text-muted)', marginTop: '2px' }}>
            {data.fats_pct}%
            {fatsStatus && <span style={{ marginLeft: '4px', color: fatsStatus.color, fontWeight: '500' }}>{fatsStatus.label}</span>}
          </div>
        </div>
      </div>
      
      {/* Simple pie visual */}
      <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '12px' }}>
        <div style={{
          width: '80px',
          height: '80px',
          borderRadius: '50%',
          background: `conic-gradient(
            #3b82f6 0% ${data.protein_pct}%,
            #22c55e ${data.protein_pct}% ${data.protein_pct + data.carbs_pct}%,
            #f59e0b ${data.protein_pct + data.carbs_pct}% 100%
          )`
        }} />
      </div>
      
      {data.insights && data.insights.length > 0 && (
        <div style={{ marginTop: '12px', borderTop: '1px solid var(--border-color)', paddingTop: '10px' }}>
          {data.insights.map((insight, i) => (
            <div key={i} style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '4px' }}>
              • {insight}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
};

const PatternsSection = ({ patterns }) => (
  <Card title="🔍 Pattern Detection">
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      {patterns.map((pattern, i) => (
        <div key={i} style={{
          padding: '12px 14px',
          backgroundColor: pattern.includes('No significant') ? '#f0fdf4' : '#fefce8',
          borderLeft: `3px solid ${pattern.includes('No significant') ? '#22c55e' : '#eab308'}`,
          borderRadius: '0 8px 8px 0',
          fontSize: '13px',
          color: 'var(--text-primary)'
        }}>
          {pattern}
        </div>
      ))}
    </div>
  </Card>
);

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

// Yearly Micronutrients Section (collapsible, collapsed by default)
const YearlyMicronutrientsSection = ({ micronutrientAverages, targetsEnabled = false, microTargets = {} }) => {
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
    <div data-testid="yearly-micronutrients-section" style={{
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
        data-testid="yearly-micronutrients-toggle"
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
            (Yearly Avg)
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
              No micronutrient data logged this year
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
                  data-testid="yearly-micronutrients-show-toggle"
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
                Based on daily averages from {micronutrientAverages?.days_with_data || 0} logged day{(micronutrientAverages?.days_with_data || 0) !== 1 ? 's' : ''} this year.
              </p>
            </>
          )}
        </>
      )}
    </div>
  );
};

// ==================== HISTORY LIST ====================

const HistoryList = ({ history, onSelectYear, onGenerateNew }) => {
  const [selectedYear, setSelectedYear] = useState('');
  
  const selectableYears = history.available.filter(y => !y.generated && y.has_data);
  
  return (
    <div style={{ padding: '20px', maxWidth: '500px', margin: '0 auto' }}>
      <h1 style={{ fontSize: '24px', fontWeight: '700', marginBottom: '20px' }}>Yearly Reports</h1>
      
      {/* Generate new report */}
      <Card title="Generate New Report">
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <select
            value={selectedYear}
            onChange={(e) => setSelectedYear(e.target.value)}
            style={{
              flex: 1,
              minWidth: '140px',
              padding: '10px 12px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              fontSize: '13px',
              backgroundColor: 'white'
            }}
          >
            <option value="">Select a year...</option>
            {history.available.map((y) => {
              const isGenerated = y.generated;
              const hasNoData = !y.has_data;
              const isDisabled = isGenerated || hasNoData;
              
              let label = y.label;
              if (isGenerated) label += ' (Already generated)';
              else if (hasNoData) label += ` (${y.months_available} month${y.months_available !== 1 ? 's' : ''})`;
              
              return (
                <option key={y.year} value={y.year} disabled={isDisabled}>
                  {label}
                </option>
              );
            })}
          </select>
          <button
            onClick={() => selectedYear && onGenerateNew(parseInt(selectedYear))}
            disabled={!selectedYear}
            style={{
              padding: '10px 16px',
              backgroundColor: selectedYear ? 'var(--brand-primary)' : '#e5e7eb',
              color: selectedYear ? 'white' : 'var(--text-muted)',
              border: 'none',
              borderRadius: '8px',
              cursor: selectedYear ? 'pointer' : 'not-allowed',
              fontWeight: '500',
              fontSize: '13px'
            }}
          >
            Generate
          </button>
        </div>
        <div style={{ marginTop: '10px', fontSize: '12px', color: 'var(--text-muted)' }}>
          {selectableYears.length === 0 
            ? (history.generated.length > 0 
                ? 'All years with sufficient data have been generated.' 
                : 'At least 2 monthly reports are required to generate a yearly report.')
            : 'Yearly reports are generated from existing monthly reports.'}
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
            <div>No yearly reports generated yet.</div>
            <div style={{ fontSize: '12px', marginTop: '4px' }}>Generate monthly reports first, then create yearly summaries.</div>
          </div>
        </Card>
      ) : (
        history.generated.map((report) => (
          <div
            key={report.year}
            onClick={() => !report.insufficient_data && onSelectYear(report.year)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => e.key === 'Enter' && !report.insufficient_data && onSelectYear(report.year)}
            style={{
              background: 'white',
              borderRadius: '10px',
              padding: '14px 16px',
              marginBottom: '10px',
              boxShadow: '0 2px 8px rgba(0,0,0,0.06)',
              cursor: report.insufficient_data ? 'not-allowed' : 'pointer',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              opacity: report.insufficient_data ? 0.6 : 1,
              transition: 'transform 0.1s ease, box-shadow 0.1s ease'
            }}
            onMouseOver={(e) => {
              if (!report.insufficient_data) {
                e.currentTarget.style.transform = 'translateY(-2px)';
                e.currentTarget.style.boxShadow = '0 4px 12px rgba(0,0,0,0.1)';
              }
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.transform = 'translateY(0)';
              e.currentTarget.style.boxShadow = '0 2px 8px rgba(0,0,0,0.06)';
            }}
          >
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: '600', fontSize: '16px' }}>
                {report.year}
              </div>
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '3px' }}>
                {report.insufficient_data 
                  ? 'Insufficient data' 
                  : `${report.overview?.months_included || 0} months included`}
              </div>
            </div>
            {!report.insufficient_data && (
              <div style={{ color: 'var(--brand-primary)', fontSize: '18px' }}>→</div>
            )}
          </div>
        ))
      )}
    </div>
  );
};

// ==================== INSUFFICIENT DATA VIEW ====================

const InsufficientDataView = ({ report, onBack }) => (
  <div style={{ padding: '20px', maxWidth: '500px', margin: '0 auto' }}>
    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '20px' }}>
      <button
        onClick={onBack}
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
      <h1 style={{ fontSize: '18px', fontWeight: '700', margin: 0 }}>{report.year}</h1>
    </div>
    
    <Card>
      <div style={{ textAlign: 'center', padding: '24px' }}>
        <div style={{ fontSize: '48px', marginBottom: '16px' }}>📊</div>
        <h2 style={{ fontSize: '20px', marginBottom: '8px', color: 'var(--text-primary)' }}>
          Not Enough Data
        </h2>
        <p style={{ color: 'var(--text-secondary)', marginBottom: '16px' }}>
          {report.message}
        </p>
        <div style={{ 
          padding: '12px', 
          backgroundColor: 'var(--bg-secondary)', 
          borderRadius: '8px',
          fontSize: '13px',
          color: 'var(--text-muted)'
        }}>
          Available months: {report.source_months?.length > 0 ? report.source_months.join(', ') : 'None'}
        </div>
      </div>
    </Card>
  </div>
);

// ==================== MAIN VIEW ====================

export function YearlyReportsView({ token, user, setCurrentView }) {
  const [view, setView] = useState('history');
  const [history, setHistory] = useState({ generated: [], available: [] });
  const [selectedYear, setSelectedYear] = useState(null);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  
  const unitsSystem = user?.units_system || 'metric';

  const fetchHistory = useCallback(async () => {
    try {
      const response = await fetch(`${API_URL}/api/reports/yearly/history`, {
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

  const fetchReport = useCallback(async (year) => {
    setLoading(true);
    setError('');
    
    try {
      const response = await fetch(`${API_URL}/api/reports/yearly?year=${year}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.detail || 'Failed to load report');
      }
      
      const data = await response.json();
      setReport(data);
      setSelectedYear(year);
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
        <h2 style={{ fontSize: '22px', marginBottom: '8px' }}>Yearly Reports</h2>
        <p style={{ color: 'var(--text-secondary)', marginBottom: '20px', fontSize: '14px' }}>
          Get comprehensive yearly insights into your nutrition journey.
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
        onSelectYear={fetchReport}
        onGenerateNew={fetchReport}
      />
    );
  }

  // Report view
  if (view === 'report' && report) {
    // Handle insufficient data
    if (report.insufficient_data) {
      return (
        <InsufficientDataView 
          report={report} 
          onBack={() => { setView('history'); setReport(null); }} 
        />
      );
    }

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
          <h1 style={{ fontSize: '20px', fontWeight: '700', margin: 0 }}>
            {report.year} Year in Review
          </h1>
        </div>
        
        {/* Sections in exact order */}
        <OverviewSection data={report.overview} />
        <ConsistencySection data={report.consistency} />
        <WeightTrendSection data={report.weight_trend} unitsSystem={unitsSystem} bmi={report.bmi} bodyFat={report.body_fat} />
        <MacroBalanceSection 
          data={report.macro_balance} 
          targetsEnabled={user?.targets_settings?.targets_enabled}
          effectiveTargets={{
            protein: user?.targets_settings?.macro_targets?.protein_g || user?.profile?.daily_protein_target,
            carbs: user?.targets_settings?.macro_targets?.carbs_g || user?.profile?.daily_carb_target,
            fat: user?.targets_settings?.macro_targets?.fat_g || user?.profile?.daily_fat_target
          }}
        />
        <YearlyMicronutrientsSection 
          micronutrientAverages={report.micronutrient_averages} 
          targetsEnabled={user?.targets_settings?.targets_enabled}
          microTargets={user?.targets_settings?.micro_targets}
        />
        <PatternsSection patterns={report.patterns} />
        <RecommendationsSection recommendations={report.recommendations} />
        
        {/* Daily Notes Summary - only show if notes exist */}
        {report.daily_notes_count > 0 && (
          <Card title="📝 Notes Summary">
            <div style={{ textAlign: 'center', padding: '12px' }}>
              <div style={{ fontSize: '24px', fontWeight: '700', color: 'var(--text-primary)' }}>
                {report.daily_notes_count}
              </div>
              <div style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
                daily notes recorded this year
              </div>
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

export default YearlyReportsView;
