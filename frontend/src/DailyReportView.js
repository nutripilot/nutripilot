import React, { useState, useEffect } from 'react';
import { toast } from 'sonner';

const API_URL = process.env.REACT_APP_BACKEND_URL;

// Micronutrient Daily Values (FDA)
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

// Helper: Get target status
const getTargetStatus = (intake, target) => {
  if (!target || target === 0) return null;
  const percent = (intake / target) * 100;
  if (percent < 80) return { label: 'Low', color: '#f59e0b' };
  if (percent > 120) return { label: 'High', color: '#ef4444' };
  return { label: 'OK', color: '#22c55e' };
};

// Card component
const Card = ({ title, children }) => (
  <div style={{
    background: 'white',
    borderRadius: '12px',
    padding: '20px',
    marginBottom: '16px',
    boxShadow: '0 1px 3px rgba(0,0,0,0.08)'
  }}>
    {title && (
      <h3 style={{ 
        margin: '0 0 16px 0', 
        fontSize: '15px', 
        fontWeight: '600',
        color: 'var(--text-primary)'
      }}>
        {title}
      </h3>
    )}
    {children}
  </div>
);

// Macro row component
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

// Micronutrient item component
const MicroItem = ({ micro, value }) => {
  const config = MICRONUTRIENT_DV[micro];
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

// Hydration row component
const HydrationRow = ({ label, value, unit, isEstimated, isTotal }) => (
  <div style={{
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '10px 0',
    borderBottom: isTotal ? 'none' : '1px solid #f3f4f6',
    fontWeight: isTotal ? '600' : '400',
    backgroundColor: isTotal ? '#f0fdf4' : 'transparent',
    margin: isTotal ? '8px -12px -8px -12px' : '0',
    padding: isTotal ? '12px' : '10px 0',
    borderRadius: isTotal ? '0 0 8px 8px' : '0'
  }}>
    <span style={{ 
      fontSize: '14px', 
      color: isEstimated ? '#666666' : 'var(--text-secondary)',
      fontStyle: isEstimated ? 'italic' : 'normal',
      display: 'flex',
      alignItems: 'center',
      gap: '8px'
    }}>
      <span>{isTotal ? '💧' : isEstimated ? '🥗' : '🚰'}</span> {label}
    </span>
    <span style={{ 
      fontSize: '14px', 
      fontWeight: isTotal ? '600' : '500',
      color: isTotal ? '#0d9488' : 'var(--text-primary)'
    }}>
      {value} {unit}
    </span>
  </div>
);

// Hydration section component
const HydrationSection = ({ hydration, unitsSystem }) => {
  if (!hydration) return null;
  
  const formatWater = (ml) => {
    if (!ml || ml <= 0) return { value: 0, unit: unitsSystem === 'imperial' ? 'fl oz' : 'ml' };
    if (unitsSystem === 'imperial') {
      const flOz = ml / 29.5735295625;
      return { value: Math.round(flOz), unit: 'fl oz' };
    }
    if (ml >= 1000) {
      return { value: (ml / 1000).toFixed(1), unit: 'L' };
    }
    return { value: Math.round(ml), unit: 'ml' };
  };
  
  const hasData = hydration.logged_water_ml > 0 || hydration.estimated_food_water_ml > 0 || hydration.water_goal_ml > 0;
  
  if (!hasData) {
    return (
      <Card title="💧 Hydration">
        <div style={{ textAlign: 'center', padding: '20px', color: 'var(--text-secondary)' }}>
          No hydration data logged for this day.
        </div>
      </Card>
    );
  }
  
  const goal = formatWater(hydration.water_goal_ml || 0);
  const logged = formatWater(hydration.logged_water_ml);
  const fromFoods = formatWater(hydration.estimated_food_water_ml);
  const total = formatWater(hydration.total_hydration_ml);
  
  // Calculate progress (logged vs goal only)
  const progressPct = hydration.water_goal_ml > 0 
    ? Math.min(100, Math.round((hydration.logged_water_ml / hydration.water_goal_ml) * 100)) 
    : 0;
  const progressColor = progressPct >= 100 ? '#22c55e' : (progressPct >= 50 ? '#f59e0b' : '#ef4444');
  
  return (
    <Card title="💧 Hydration">
      {/* Water Goal */}
      {hydration.water_goal_ml > 0 && (
        <HydrationRow 
          label="Water Goal" 
          value={goal.value} 
          unit={goal.unit} 
        />
      )}
      <HydrationRow 
        label="Water (logged)" 
        value={logged.value} 
        unit={logged.unit} 
      />
      <HydrationRow 
        label="From foods (estimated)" 
        value={fromFoods.value} 
        unit={fromFoods.unit} 
        isEstimated 
      />
      <HydrationRow 
        label="Total Hydration" 
        value={total.value} 
        unit={total.unit} 
        isTotal 
      />
      {/* Progress Bar */}
      {hydration.water_goal_ml > 0 && (
        <div style={{ marginTop: '12px' }}>
          <div style={{ 
            display: 'flex', 
            justifyContent: 'space-between', 
            alignItems: 'center',
            marginBottom: '4px'
          }}>
            <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
              Progress (logged/goal)
            </span>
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
      )}
      <div style={{ 
        fontSize: '11px', 
        color: '#888888', 
        fontStyle: 'italic', 
        marginTop: '8px',
        textAlign: 'right'
      }}>
        *Estimated from food water content. Approximations.
      </div>
    </Card>
  );
};

export function DailyReportView({ token, user, setCurrentView }) {
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().split('T')[0]);
  const [loading, setLoading] = useState(false);
  const [reportData, setReportData] = useState(null);
  
  // Get units system from user profile
  const unitsSystem = user?.profile?.units_system || 'metric';
  
  // Get effective targets from user
  const targetsEnabled = user?.targets_settings?.targets_enabled || false;
  const macroTargets = user?.targets_settings?.macro_targets || {};
  const microTargets = user?.targets_settings?.micro_targets || {};
  
  const effectiveTargets = {
    calories: macroTargets.calories_kcal || user?.profile?.calorie_target,
    protein: macroTargets.protein_g || user?.profile?.daily_protein_target,
    carbs: macroTargets.carbs_g || user?.profile?.daily_carb_target,
    fat: macroTargets.fat_g || user?.profile?.daily_fat_target,
    fiber: macroTargets.fiber_g || user?.profile?.daily_fiber_target
  };
  
  // Load report data
  const loadReport = async (date) => {
    setLoading(true);
    try {
      const response = await fetch(`${API_URL}/api/diary/${date}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      
      if (response.ok) {
        const data = await response.json();
        
        // Also fetch BMI
        const meResponse = await fetch(`${API_URL}/api/me`, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        let bmi = null;
        if (meResponse.ok) {
          const meData = await meResponse.json();
          bmi = meData.bmi;
        }
        
        setReportData({ ...data, bmi });
      } else {
        setReportData(null);
      }
    } catch (err) {
      console.error('Error loading report:', err);
      toast.error('Failed to load report');
    } finally {
      setLoading(false);
    }
  };
  
  useEffect(() => {
    if (token && selectedDate) {
      loadReport(selectedDate);
    }
  }, [token, selectedDate]);
  
  // Format date for display
  const formatDate = (dateStr) => {
    const date = new Date(dateStr + 'T00:00:00');
    return date.toLocaleDateString('en-US', { 
      weekday: 'long',
      year: 'numeric', 
      month: 'long', 
      day: 'numeric' 
    });
  };
  
  // Get BMI category
  const getBmiCategory = (bmi) => {
    if (!bmi) return null;
    if (bmi < 18.5) return 'Underweight';
    if (bmi < 25) return 'Normal';
    if (bmi < 30) return 'Overweight';
    return 'Obese';
  };
  
  const totals = reportData?.totals || {};
  const hasData = totals.entry_count > 0;
  
  return (
    <div style={{ maxWidth: '800px', margin: '0 auto', padding: '20px' }}>
      {/* Header */}
      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: '24px'
      }}>
        <div>
          <h1 style={{ margin: 0, fontSize: '24px', fontWeight: '700' }}>Daily Report</h1>
          <p style={{ margin: '4px 0 0 0', fontSize: '14px', color: 'var(--text-secondary)' }}>
            Single-day nutrition snapshot
          </p>
        </div>
      </div>
      
      {/* Date Selector */}
      <Card>
        <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
          <label style={{ fontSize: '14px', fontWeight: '500' }}>Select Date:</label>
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            max={new Date().toISOString().split('T')[0]}
            style={{
              padding: '8px 12px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              fontSize: '14px'
            }}
          />
        </div>
        <div style={{ marginTop: '8px', fontSize: '13px', color: 'var(--text-secondary)' }}>
          {formatDate(selectedDate)}
        </div>
      </Card>
      
      {/* Loading */}
      {loading && (
        <Card>
          <div style={{ textAlign: 'center', padding: '40px', color: 'var(--text-secondary)' }}>
            Loading report...
          </div>
        </Card>
      )}
      
      {/* No Data */}
      {!loading && !hasData && (
        <Card>
          <div style={{ textAlign: 'center', padding: '40px' }}>
            <div style={{ fontSize: '48px', marginBottom: '16px' }}>📋</div>
            <h3 style={{ margin: '0 0 8px 0', color: 'var(--text-primary)' }}>No Data for This Day</h3>
            <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '14px' }}>
              No food entries were logged on {formatDate(selectedDate)}.
            </p>
          </div>
        </Card>
      )}
      
      {/* Report Content */}
      {!loading && hasData && (
        <>
          {/* Overview */}
          <Card title="📊 Overview">
            <div style={{ display: 'flex', gap: '24px', flexWrap: 'wrap' }}>
              <div style={{ textAlign: 'center', minWidth: '100px' }}>
                <div style={{ fontSize: '32px', fontWeight: '700', color: '#0d9488' }}>
                  {Math.round(totals.calories || 0)}
                </div>
                <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Calories</div>
                {effectiveTargets.calories && (
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                    / {Math.round(effectiveTargets.calories)} target
                  </div>
                )}
              </div>
              <div style={{ textAlign: 'center', minWidth: '100px' }}>
                <div style={{ fontSize: '32px', fontWeight: '700', color: '#6366f1' }}>
                  {totals.entry_count || 0}
                </div>
                <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Foods Logged</div>
              </div>
            </div>
          </Card>
          
          {/* Macros */}
          <Card title="🥗 Macros">
            <MacroRow 
              label="Protein" 
              value={totals.protein || 0} 
              unit="g" 
              target={targetsEnabled ? effectiveTargets.protein : null}
              icon="💪"
            />
            <MacroRow 
              label="Carbohydrates" 
              value={totals.carbs || 0} 
              unit="g" 
              target={targetsEnabled ? effectiveTargets.carbs : null}
              icon="🌾"
            />
            <MacroRow 
              label="Fats" 
              value={totals.fats || 0} 
              unit="g" 
              target={targetsEnabled ? effectiveTargets.fat : null}
              icon="🥑"
            />
            <MacroRow 
              label="Fiber" 
              value={totals.fiber || 0} 
              unit="g" 
              target={targetsEnabled ? effectiveTargets.fiber : null}
              icon="🌿"
            />
          </Card>
          
          {/* Micronutrients */}
          <Card title="💊 Micronutrients">
            <div style={{ 
              display: 'grid', 
              gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', 
              gap: '8px' 
            }}>
              {Object.keys(MICRONUTRIENT_DV).map(key => (
                <MicroItem 
                  key={key} 
                  micro={key} 
                  value={totals[key] || 0} 
                />
              ))}
            </div>
          </Card>
          
          {/* Hydration */}
          <HydrationSection hydration={reportData.hydration} unitsSystem={unitsSystem} />
          
          {/* BMI */}
          {reportData.bmi && typeof reportData.bmi === 'number' && (
            <Card title="📏 Body Metrics">
              <div style={{ fontSize: '14px' }}>
                <strong>BMI:</strong> {reportData.bmi.toFixed(1)} ({getBmiCategory(reportData.bmi)})
              </div>
            </Card>
          )}
          
          {/* Nutritionist Note */}
          {reportData.nutritionist_note?.note_text && (
            <Card title="📋 Nutritionist Note">
              <p style={{ 
                margin: 0, 
                fontSize: '14px', 
                color: 'var(--text-primary)',
                lineHeight: '1.6',
                fontStyle: 'italic'
              }}>
                "{reportData.nutritionist_note.note_text}"
              </p>
            </Card>
          )}
          
          {/* Footer */}
          <div style={{ 
            textAlign: 'center', 
            padding: '20px',
            color: 'var(--text-muted)',
            fontSize: '12px'
          }}>
            Report generated from daily food logs • {new Date().toLocaleString()}
          </div>
        </>
      )}
    </div>
  );
}

export default DailyReportView;
