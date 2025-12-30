import React, { useState, useEffect, useCallback } from 'react';

const API_URL = process.env.REACT_APP_BACKEND_URL;

// ==================== REUSABLE COMPONENTS ====================

const Card = ({ title, children, className = '' }) => (
  <div className={`report-card ${className}`} style={{
    background: 'white',
    borderRadius: '12px',
    padding: '24px',
    boxShadow: '0 2px 8px rgba(0,0,0,0.06)',
    marginBottom: '20px'
  }}>
    {title && <h3 style={{ 
      fontSize: '18px', 
      fontWeight: '600', 
      marginBottom: '16px', 
      color: 'var(--text-primary)',
      margin: '0 0 16px 0'
    }}>{title}</h3>}
    {children}
  </div>
);

const StatBox = ({ label, value, subtext, color }) => (
  <div style={{ textAlign: 'center', flex: 1, minWidth: '100px' }}>
    <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '4px' }}>{label}</div>
    <div style={{ fontSize: '28px', fontWeight: '700', color: color || 'var(--text-primary)' }}>{value}</div>
    {subtext && <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>{subtext}</div>}
  </div>
);

const InsightList = ({ insights }) => {
  if (!insights || insights.length === 0) return null;
  return (
    <div style={{ marginTop: '16px', borderTop: '1px solid var(--border-color)', paddingTop: '12px' }}>
      {insights.map((insight, i) => (
        <div key={i} style={{ 
          fontSize: '14px', 
          color: 'var(--text-secondary)', 
          marginBottom: '6px',
          display: 'flex',
          alignItems: 'flex-start',
          gap: '8px'
        }}>
          <span style={{ color: 'var(--brand-primary)' }}>•</span>
          <span>{insight}</span>
        </div>
      ))}
    </div>
  );
};

const ProgressBar = ({ value, max, color, label }) => {
  const pct = max > 0 ? Math.min((value / max) * 100, 100) : 0;
  return (
    <div style={{ marginBottom: '12px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
        <span style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>{label}</span>
        <span style={{ fontSize: '13px', fontWeight: '500' }}>{value}g / {max}g</span>
      </div>
      <div style={{ height: '8px', backgroundColor: '#e5e7eb', borderRadius: '4px', overflow: 'hidden' }}>
        <div style={{ 
          width: `${pct}%`, 
          height: '100%', 
          backgroundColor: color,
          borderRadius: '4px',
          transition: 'width 0.3s ease'
        }} />
      </div>
    </div>
  );
};

const MacroPieChart = ({ protein, carbs, fats }) => {
  const total = protein + carbs + fats;
  if (total === 0) return null;
  
  const proteinPct = (protein / total) * 100;
  const carbsPct = (carbs / total) * 100;
  const fatsPct = (fats / total) * 100;
  
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '20px' }}>
      <div style={{
        width: '80px',
        height: '80px',
        borderRadius: '50%',
        background: `conic-gradient(
          #3b82f6 0% ${proteinPct}%,
          #22c55e ${proteinPct}% ${proteinPct + carbsPct}%,
          #f59e0b ${proteinPct + carbsPct}% 100%
        )`
      }} />
      <div style={{ fontSize: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' }}>
          <div style={{ width: '10px', height: '10px', backgroundColor: '#3b82f6', borderRadius: '2px' }} />
          <span>Protein {Math.round(proteinPct)}%</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' }}>
          <div style={{ width: '10px', height: '10px', backgroundColor: '#22c55e', borderRadius: '2px' }} />
          <span>Carbs {Math.round(carbsPct)}%</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <div style={{ width: '10px', height: '10px', backgroundColor: '#f59e0b', borderRadius: '2px' }} />
          <span>Fats {Math.round(fatsPct)}%</span>
        </div>
      </div>
    </div>
  );
};

// ==================== SECTION COMPONENTS ====================

const OverviewSection = ({ data }) => (
  <Card title="📊 Overview">
    <div style={{ display: 'flex', gap: '24px', flexWrap: 'wrap', marginBottom: '16px' }}>
      <StatBox 
        label="Days Logged" 
        value={`${data.days_logged}/${data.days_in_month}`}
        subtext={`${Math.round((data.days_logged / data.days_in_month) * 100)}% tracked`}
      />
      <StatBox 
        label="Avg Daily Calories" 
        value={data.avg_daily_calories}
        subtext={`Target: ${data.calorie_target}`}
        color={Math.abs(data.calorie_diff_pct) <= 10 ? '#22c55e' : '#eab308'}
      />
      <StatBox 
        label="Meals Logged" 
        value={data.total_entries}
      />
      <StatBox 
        label="Goal" 
        value={data.goal.charAt(0).toUpperCase() + data.goal.slice(1)}
      />
    </div>
    <InsightList insights={data.insights} />
  </Card>
);

const ConsistencySection = ({ data }) => (
  <Card title="📅 Consistency">
    <div style={{ display: 'flex', gap: '24px', flexWrap: 'wrap', marginBottom: '16px' }}>
      <StatBox 
        label="Logging Rate" 
        value={`${data.logging_rate_pct}%`}
        color={data.logging_rate_pct >= 70 ? '#22c55e' : data.logging_rate_pct >= 50 ? '#eab308' : '#ef4444'}
      />
      <StatBox 
        label="Longest Streak" 
        value={`${data.longest_streak} days`}
      />
      <StatBox 
        label="Best Day" 
        value={data.best_day}
      />
    </div>
    
    {/* Day of week breakdown */}
    <div style={{ marginTop: '16px' }}>
      <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '8px' }}>Days by Weekday</div>
      <div style={{ display: 'flex', gap: '8px' }}>
        {Object.entries(data.day_of_week_breakdown).map(([day, count]) => (
          <div key={day} style={{ 
            flex: 1, 
            textAlign: 'center',
            padding: '8px 4px',
            backgroundColor: count > 0 ? 'rgba(34, 197, 94, 0.1)' : '#f3f4f6',
            borderRadius: '6px'
          }}>
            <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{day}</div>
            <div style={{ fontSize: '16px', fontWeight: '600', color: count > 0 ? '#22c55e' : 'var(--text-muted)' }}>{count}</div>
          </div>
        ))}
      </div>
    </div>
    <InsightList insights={data.insights} />
  </Card>
);

const WeightProgressSection = ({ data, unitsSystem, bmi, bodyFat }) => {
  const formatWeight = (kg) => {
    if (kg === null || kg === undefined) return '—';
    if (unitsSystem === 'imperial') return `${(kg * 2.20462).toFixed(1)} lb`;
    return `${kg.toFixed(1)} kg`;
  };
  
  const formatChange = (kg) => {
    if (kg === null || kg === undefined) return '—';
    const prefix = kg > 0 ? '+' : '';
    if (unitsSystem === 'imperial') return `${prefix}${(kg * 2.20462).toFixed(1)} lb`;
    return `${prefix}${kg.toFixed(1)} kg`;
  };

  return (
    <Card title="⚖️ Weight & Goal Progress">
      <div style={{ display: 'flex', gap: '24px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '16px' }}>
        <StatBox 
          label="Start Weight" 
          value={formatWeight(data.start_weight_kg)}
        />
        <div style={{ fontSize: '24px', color: 'var(--text-muted)' }}>→</div>
        <StatBox 
          label="End Weight" 
          value={formatWeight(data.end_weight_kg)}
        />
        {data.change_kg !== null && (
          <div style={{
            padding: '12px 20px',
            borderRadius: '8px',
            backgroundColor: data.goal === 'lose' 
              ? (data.change_kg < 0 ? '#dcfce7' : '#fef3c7')
              : data.goal === 'gain'
                ? (data.change_kg > 0 ? '#dcfce7' : '#fef3c7')
                : Math.abs(data.change_kg) < 0.5 ? '#dcfce7' : '#fef3c7'
          }}>
            <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Change</div>
            <div style={{ fontSize: '20px', fontWeight: '700' }}>{formatChange(data.change_kg)}</div>
          </div>
        )}
        {bmi && (
          <div style={{
            padding: '12px 20px',
            borderRadius: '8px',
            backgroundColor: bmi.category_key === 'normal' ? '#dcfce7' :
                           bmi.category_key === 'underweight' ? '#dbeafe' :
                           bmi.category_key === 'overweight' ? '#fef3c7' : '#fee2e2'
          }}>
            <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>BMI</div>
            <div style={{ fontSize: '20px', fontWeight: '700' }}>{bmi.value}</div>
            <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>{bmi.category}</div>
          </div>
        )}
        {bodyFat && (
          <div style={{
            padding: '12px 20px',
            borderRadius: '8px',
            backgroundColor: '#f3f4f6'
          }}>
            <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Body Fat</div>
            <div style={{ fontSize: '20px', fontWeight: '700' }}>{bodyFat.value_percent}%</div>
            <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>{bodyFat.source}</div>
          </div>
        )}
      </div>
      
      <div style={{ marginTop: '16px' }}>
        <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '8px' }}>Goal Adherence</div>
        <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <div style={{ 
              width: '36px', 
              height: '36px', 
              borderRadius: '50%', 
              backgroundColor: '#dcfce7',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: '600',
              color: '#22c55e'
            }}>{data.days_on_target}</div>
            <span style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>On target</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <div style={{ 
              width: '36px', 
              height: '36px', 
              borderRadius: '50%', 
              backgroundColor: '#fef3c7',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: '600',
              color: '#eab308'
            }}>{data.days_over_target}</div>
            <span style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>Over</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <div style={{ 
              width: '36px', 
              height: '36px', 
              borderRadius: '50%', 
              backgroundColor: '#dbeafe',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: '600',
              color: '#3b82f6'
            }}>{data.days_under_target}</div>
            <span style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>Under</span>
          </div>
        </div>
      </div>
      <InsightList insights={data.insights} />
    </Card>
  );
};

const MacroBalanceSection = ({ data }) => (
  <Card title="🥗 Macro Balance">
    <div style={{ display: 'flex', gap: '32px', flexWrap: 'wrap' }}>
      <div style={{ flex: 1, minWidth: '200px' }}>
        <ProgressBar 
          value={Math.round(data.avg_protein_g)} 
          max={data.protein_target_g} 
          color="#3b82f6" 
          label="Protein"
        />
        <ProgressBar 
          value={Math.round(data.avg_carbs_g)} 
          max={data.carbs_target_g} 
          color="#22c55e" 
          label="Carbs"
        />
        <ProgressBar 
          value={Math.round(data.avg_fats_g)} 
          max={data.fats_target_g} 
          color="#f59e0b" 
          label="Fats"
        />
      </div>
      <div style={{ display: 'flex', alignItems: 'center' }}>
        <MacroPieChart 
          protein={data.avg_protein_g * 4}
          carbs={data.avg_carbs_g * 4}
          fats={data.avg_fats_g * 9}
        />
      </div>
    </div>
    <InsightList insights={data.insights} />
  </Card>
);

const MicroSummarySection = ({ data }) => (
  <Card title="🧪 Micronutrient Summary">
    <div style={{ display: 'flex', gap: '24px', flexWrap: 'wrap' }}>
      {data.top_low && data.top_low.length > 0 && (
        <div style={{ flex: 1, minWidth: '200px' }}>
          <div style={{ fontSize: '13px', fontWeight: '500', color: '#ef4444', marginBottom: '8px' }}>
            ⚠️ Below Target
          </div>
          {data.top_low.map((item, i) => (
            <div key={i} style={{ 
              padding: '8px 12px', 
              backgroundColor: '#fef2f2', 
              borderRadius: '6px',
              marginBottom: '6px',
              fontSize: '13px'
            }}>
              <span style={{ fontWeight: '500' }}>{item.nutrient}</span>
              <span style={{ color: 'var(--text-muted)', marginLeft: '8px' }}>
                {item.avg}g ({item.pct}% of target)
              </span>
            </div>
          ))}
        </div>
      )}
      {data.top_good && data.top_good.length > 0 && (
        <div style={{ flex: 1, minWidth: '200px' }}>
          <div style={{ fontSize: '13px', fontWeight: '500', color: '#22c55e', marginBottom: '8px' }}>
            ✓ On Target
          </div>
          {data.top_good.map((item, i) => (
            <div key={i} style={{ 
              padding: '8px 12px', 
              backgroundColor: '#f0fdf4', 
              borderRadius: '6px',
              marginBottom: '6px',
              fontSize: '13px'
            }}>
              <span style={{ fontWeight: '500' }}>{item.nutrient}</span>
              <span style={{ color: 'var(--text-muted)', marginLeft: '8px' }}>
                {item.avg}g ({item.pct}% of target)
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
    {(!data.top_low || data.top_low.length === 0) && (!data.top_good || data.top_good.length === 0) && (
      <div style={{ color: 'var(--text-muted)', fontSize: '14px' }}>
        Not enough data to assess micronutrients.
      </div>
    )}
    <InsightList insights={data.insights} />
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

// Monthly Micronutrients Section (collapsible)
const MonthlyMicronutrientsSection = ({ micronutrientAverages }) => {
  const [expanded, setExpanded] = React.useState(false);
  
  const hasAnyData = micronutrientAverages && micronutrientAverages.days_with_data > 0;
  
  const formatValue = (value, unit) => {
    if (value === null || value === undefined) return 'N/A';
    const rounded = unit === 'mcg' ? Math.round(value * 100) / 100 : Math.round(value * 10) / 10;
    return `${rounded} ${unit}`;
  };
  
  const getDVPercent = (value, dv) => {
    if (value === null || value === undefined || !dv) return null;
    return Math.round((value / dv) * 100);
  };
  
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
      background: 'white',
      borderRadius: '12px',
      padding: '16px 20px',
      boxShadow: '0 2px 8px rgba(0,0,0,0.06)',
      marginBottom: '20px',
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
            (Monthly Avg)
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
              No micronutrient data logged this month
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
                  onClick={(e) => { e.stopPropagation(); setExpanded(true); }}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#0d9488',
                    fontSize: '12px',
                    fontWeight: '500',
                    cursor: 'pointer',
                    padding: '8px 0 0 0',
                    width: '100%',
                    textAlign: 'center',
                    display: visibleMicros.length < sortedMicros.length ? 'block' : 'none'
                  }}
                >
                  Show all
                </button>
              )}
              
              <p style={{ 
                margin: '12px 0 0 0', 
                fontSize: '11px', 
                color: '#9ca3af',
                textAlign: 'center'
              }}>
                Based on daily averages from {micronutrientAverages?.days_with_data || 0} logged day{(micronutrientAverages?.days_with_data || 0) !== 1 ? 's' : ''} this month.
              </p>
            </>
          )}
        </>
      )}
    </div>
  );
};

const PatternsSection = ({ data }) => (
  <Card title="🔍 Pattern Detection">
    {data.detected && data.detected.length > 0 ? (
      <div style={{ marginBottom: '12px' }}>
        {data.detected.map((pattern, i) => (
          <div key={i} style={{
            padding: '12px 16px',
            backgroundColor: '#fefce8',
            borderLeft: '3px solid #eab308',
            borderRadius: '0 8px 8px 0',
            marginBottom: '8px'
          }}>
            <div style={{ fontWeight: '500', fontSize: '14px', marginBottom: '4px' }}>
              {pattern.description}
            </div>
            <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
              {pattern.detail}
            </div>
          </div>
        ))}
      </div>
    ) : (
      <div style={{ color: 'var(--text-secondary)', fontSize: '14px', marginBottom: '12px' }}>
        No concerning patterns detected.
      </div>
    )}
    <InsightList insights={data.insights} />
  </Card>
);

const RecommendationsSection = ({ recommendations }) => (
  <Card title="✅ Actionable Recommendations">
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      {recommendations.map((rec, i) => (
        <div key={i} style={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: '12px',
          padding: '12px 16px',
          backgroundColor: 'var(--bg-secondary, #f8fafc)',
          borderRadius: '8px'
        }}>
          <span style={{ 
            backgroundColor: 'var(--brand-primary)', 
            color: 'white', 
            borderRadius: '50%',
            width: '24px',
            height: '24px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '12px',
            fontWeight: '600',
            flexShrink: 0
          }}>{i + 1}</span>
          <span style={{ fontSize: '14px', color: 'var(--text-primary)' }}>{rec}</span>
        </div>
      ))}
    </div>
  </Card>
);

// ==================== HISTORY LIST VIEW ====================

const HistoryList = ({ history, onSelectMonth, onGenerateNew }) => {
  const [selectedNewMonth, setSelectedNewMonth] = useState('');
  
  // Only months with data AND not yet generated are selectable
  const selectableMonths = history.available.filter(m => !m.generated && m.has_data);
  
  return (
    <div style={{ padding: '24px', maxWidth: '600px', margin: '0 auto' }}>
      <h1 style={{ fontSize: '28px', fontWeight: '700', marginBottom: '24px' }}>Monthly Reports</h1>
      
      {/* Generate new report */}
      <Card title="Generate New Report">
        <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
          <select
            value={selectedNewMonth}
            onChange={(e) => setSelectedNewMonth(e.target.value)}
            style={{
              flex: 1,
              minWidth: '200px',
              padding: '10px 14px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              fontSize: '14px',
              backgroundColor: 'white'
            }}
          >
            <option value="">Select a month...</option>
            {history.available.map((m) => {
              // Determine disabled state and label
              const isGenerated = m.generated;
              const hasNoData = !m.has_data;
              const isDisabled = isGenerated || hasNoData;
              
              let label = m.label;
              if (isGenerated) {
                label += ' (Already generated)';
              } else if (hasNoData) {
                label += ' (no data)';
              }
              
              return (
                <option 
                  key={m.month} 
                  value={m.month}
                  disabled={isDisabled}
                  style={{ color: isDisabled ? '#9ca3af' : 'inherit' }}
                >
                  {label}
                </option>
              );
            })}
          </select>
          <button
            onClick={() => selectedNewMonth && onGenerateNew(selectedNewMonth)}
            disabled={!selectedNewMonth}
            style={{
              padding: '10px 20px',
              backgroundColor: selectedNewMonth ? 'var(--brand-primary)' : '#e5e7eb',
              color: selectedNewMonth ? 'white' : 'var(--text-muted)',
              border: 'none',
              borderRadius: '8px',
              cursor: selectedNewMonth ? 'pointer' : 'not-allowed',
              fontWeight: '500'
            }}
          >
            Generate
          </button>
        </div>
        <div style={{ marginTop: '12px', fontSize: '13px', color: 'var(--text-muted)' }}>
          {selectableMonths.length === 0 
            ? (history.generated.length > 0 
                ? 'All months with data have been generated.' 
                : 'No months with logged data available yet.')
            : 'Only months with logged data can be generated.'}
        </div>
      </Card>
      
      {/* Generated reports */}
      <h2 style={{ fontSize: '18px', fontWeight: '600', marginBottom: '16px', marginTop: '24px' }}>
        Generated Reports
      </h2>
      
      {history.generated.length === 0 ? (
        <Card>
          <div style={{ textAlign: 'center', padding: '20px', color: 'var(--text-secondary)' }}>
            <div style={{ fontSize: '32px', marginBottom: '12px' }}>📊</div>
            <div>No reports generated yet.</div>
            <div style={{ fontSize: '13px', marginTop: '4px' }}>Select a month above to generate your first report.</div>
          </div>
        </Card>
      ) : (
        history.generated.map((report) => (
          <div
            key={report.month}
            onClick={() => onSelectMonth(report.month)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => e.key === 'Enter' && onSelectMonth(report.month)}
            style={{
              background: 'white',
              borderRadius: '12px',
              padding: '16px 20px',
              marginBottom: '12px',
              boxShadow: '0 2px 8px rgba(0,0,0,0.06)',
              cursor: 'pointer',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              transition: 'transform 0.1s ease, box-shadow 0.1s ease, background-color 0.1s ease'
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.transform = 'translateY(-2px)';
              e.currentTarget.style.boxShadow = '0 4px 12px rgba(0,0,0,0.1)';
              e.currentTarget.style.backgroundColor = '#f8fffe';
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.transform = 'translateY(0)';
              e.currentTarget.style.boxShadow = '0 2px 8px rgba(0,0,0,0.06)';
              e.currentTarget.style.backgroundColor = 'white';
            }}
          >
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: '600', fontSize: '16px', color: 'var(--text-primary)' }}>
                {report.overview?.month_label || report.month}
              </div>
              <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '4px' }}>
                {report.overview?.days_logged || 0} days logged • Generated {new Date(report.generated_at).toLocaleDateString()}
              </div>
            </div>
            <div style={{ 
              color: 'var(--brand-primary)', 
              fontSize: '20px',
              marginLeft: '16px',
              display: 'flex',
              alignItems: 'center'
            }}>→</div>
          </div>
        ))
      )}
    </div>
  );
};

// ==================== MAIN REPORTS VIEW ====================

export function ReportsView({ token, user, setCurrentView }) {
  const [view, setView] = useState('history'); // 'history' | 'report'
  const [history, setHistory] = useState({ generated: [], available: [] });
  const [selectedMonth, setSelectedMonth] = useState(null);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  
  const unitsSystem = user?.units_system || 'metric';

  const fetchHistory = useCallback(async () => {
    try {
      const response = await fetch(`${API_URL}/api/reports/monthly/history`, {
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

  const fetchReport = useCallback(async (month) => {
    setLoading(true);
    setError('');
    
    try {
      const response = await fetch(`${API_URL}/api/reports/monthly?month=${month}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.detail || 'Failed to load report');
      }
      
      const data = await response.json();
      setReport(data);
      setSelectedMonth(month);
      setView('report');
      
      // Refresh history to show newly generated report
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
      <div style={{ padding: '40px', textAlign: 'center', maxWidth: '400px', margin: '0 auto' }}>
        <div style={{ fontSize: '48px', marginBottom: '16px' }}>📊</div>
        <h2 style={{ fontSize: '24px', marginBottom: '8px' }}>Monthly Reports</h2>
        <p style={{ color: 'var(--text-secondary)', marginBottom: '24px' }}>
          Get detailed monthly insights into your nutrition, patterns, and progress.
        </p>
        <button
          onClick={() => setCurrentView('pricing')}
          style={{
            padding: '12px 24px',
            backgroundColor: 'var(--brand-primary)',
            color: 'white',
            border: 'none',
            borderRadius: '8px',
            fontWeight: '600',
            cursor: 'pointer',
            fontSize: '16px'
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
        <div style={{ fontSize: '18px', color: 'var(--text-secondary)' }}>Loading...</div>
      </div>
    );
  }

  if (error && error !== 'pro_required') {
    return (
      <div style={{ padding: '40px', textAlign: 'center' }}>
        <div style={{ fontSize: '18px', color: '#ef4444', marginBottom: '16px' }}>{error}</div>
        <button 
          onClick={fetchHistory}
          style={{
            padding: '10px 20px',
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
        onSelectMonth={fetchReport}
        onGenerateNew={fetchReport}
      />
    );
  }

  // Report view
  if (view === 'report' && report) {
    return (
      <div style={{ padding: '24px', maxWidth: '800px', margin: '0 auto' }}>
        {/* Header with back button */}
        <div style={{ 
          display: 'flex', 
          alignItems: 'center', 
          gap: '16px', 
          marginBottom: '24px' 
        }}>
          <button
            onClick={() => { setView('history'); setReport(null); }}
            style={{
              padding: '8px 16px',
              backgroundColor: 'transparent',
              border: '1px solid var(--border-color)',
              borderRadius: '8px',
              cursor: 'pointer',
              fontSize: '14px',
              display: 'flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            ← Back
          </button>
          <h1 style={{ fontSize: '24px', fontWeight: '700', margin: 0 }}>
            {report.overview?.month_label || selectedMonth}
          </h1>
        </div>
        
        {loading && (
          <div style={{ 
            position: 'fixed', 
            top: 0, 
            left: 0, 
            right: 0, 
            bottom: 0, 
            backgroundColor: 'rgba(255,255,255,0.8)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000
          }}>
            <div>Generating report...</div>
          </div>
        )}
        
        {/* Sections in exact order */}
        <OverviewSection data={report.overview} />
        <ConsistencySection data={report.consistency} />
        <WeightProgressSection data={report.weight_progress} unitsSystem={unitsSystem} bmi={report.bmi} bodyFat={report.body_fat} />
        <MacroBalanceSection data={report.macro_balance} />
        <MicroSummarySection data={report.micro_summary} />
        <MonthlyMicronutrientsSection micronutrientAverages={report.micro_summary?.micronutrient_averages} />
        <PatternsSection data={report.patterns} />
        <RecommendationsSection recommendations={report.recommendations} />
        
        {/* Daily Notes Section - only show if notes exist */}
        {report.daily_notes && report.daily_notes.length > 0 && (
          <Card title="📝 Your Notes This Month">
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', maxHeight: '300px', overflowY: 'auto' }}>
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
        
        <div style={{ 
          textAlign: 'center', 
          padding: '20px', 
          color: 'var(--text-muted)', 
          fontSize: '12px' 
        }}>
          Report generated on {new Date(report.generated_at).toLocaleString()}
        </div>
      </div>
    );
  }

  return null;
}

export default ReportsView;
