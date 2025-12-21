import React, { useState, useEffect, useCallback } from 'react';

const API_URL = process.env.REACT_APP_BACKEND_URL;

// Simple bar chart component
const BarChart = ({ data, maxValue, color, label }) => {
  const height = maxValue > 0 ? (data / maxValue) * 100 : 0;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', flex: 1 }}>
      <div style={{ 
        height: '120px', 
        width: '100%', 
        display: 'flex', 
        alignItems: 'flex-end', 
        justifyContent: 'center' 
      }}>
        <div style={{
          width: '60%',
          height: `${Math.min(height, 100)}%`,
          backgroundColor: color,
          borderRadius: '4px 4px 0 0',
          minHeight: data > 0 ? '4px' : '0',
          transition: 'height 0.3s ease'
        }} />
      </div>
      <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '4px' }}>{label}</div>
    </div>
  );
};

// Stat card component
const StatCard = ({ title, value, subtitle, color, icon }) => (
  <div style={{
    background: 'white',
    borderRadius: '12px',
    padding: '20px',
    boxShadow: '0 2px 8px rgba(0,0,0,0.06)',
    flex: 1,
    minWidth: '140px'
  }}>
    <div style={{ fontSize: '14px', color: 'var(--text-secondary)', marginBottom: '8px' }}>
      {icon && <span style={{ marginRight: '6px' }}>{icon}</span>}
      {title}
    </div>
    <div style={{ fontSize: '28px', fontWeight: '700', color: color || 'var(--text-primary)' }}>
      {value}
    </div>
    {subtitle && (
      <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
        {subtitle}
      </div>
    )}
  </div>
);

// Progress ring component
const ProgressRing = ({ percentage, size = 80, strokeWidth = 8, color }) => {
  const radius = (size - strokeWidth) / 2;
  const circumference = radius * 2 * Math.PI;
  const offset = circumference - (percentage / 100) * circumference;
  
  return (
    <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }}>
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="#e5e7eb"
        strokeWidth={strokeWidth}
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        strokeLinecap="round"
        style={{ transition: 'stroke-dashoffset 0.5s ease' }}
      />
    </svg>
  );
};

// Daily calendar heatmap
const CalendarHeatmap = ({ dailyData, year, month }) => {
  const getColor = (logged, calories, target) => {
    if (!logged) return '#f3f4f6';
    const ratio = calories / target;
    if (ratio < 0.5) return '#fecaca'; // Too low - light red
    if (ratio < 0.9) return '#fde68a'; // Below target - yellow
    if (ratio <= 1.1) return '#86efac'; // On target - green
    return '#fdba74'; // Over target - orange
  };

  const firstDay = new Date(year, month - 1, 1).getDay();
  const daysInMonth = new Date(year, month, 0).getDate();
  const weeks = Math.ceil((firstDay + daysInMonth) / 7);
  
  const cells = [];
  let dayCounter = 1;
  
  for (let week = 0; week < weeks; week++) {
    for (let day = 0; day < 7; day++) {
      const cellIndex = week * 7 + day;
      if (cellIndex < firstDay || dayCounter > daysInMonth) {
        cells.push(<div key={`empty-${cellIndex}`} style={{ width: '28px', height: '28px' }} />);
      } else {
        const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(dayCounter).padStart(2, '0')}`;
        const dayData = dailyData.find(d => d.date === dateStr);
        const logged = dayData?.logged || false;
        const calories = dayData?.calories || 0;
        
        cells.push(
          <div
            key={dateStr}
            title={`${dateStr}: ${logged ? `${calories} cal` : 'Not logged'}`}
            style={{
              width: '28px',
              height: '28px',
              backgroundColor: getColor(logged, calories, 2000),
              borderRadius: '4px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '10px',
              color: logged ? 'var(--text-primary)' : 'var(--text-muted)',
              cursor: 'default'
            }}
          >
            {dayCounter}
          </div>
        );
        dayCounter++;
      }
    }
  }
  
  return (
    <div>
      <div style={{ display: 'flex', gap: '4px', marginBottom: '8px' }}>
        {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
          <div key={i} style={{ 
            width: '28px', 
            textAlign: 'center', 
            fontSize: '11px', 
            color: 'var(--text-muted)',
            fontWeight: '500'
          }}>
            {d}
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
        {cells}
      </div>
      <div style={{ display: 'flex', gap: '12px', marginTop: '12px', fontSize: '11px', color: 'var(--text-secondary)' }}>
        <span><span style={{ display: 'inline-block', width: '12px', height: '12px', backgroundColor: '#f3f4f6', borderRadius: '2px', marginRight: '4px' }}></span>Not logged</span>
        <span><span style={{ display: 'inline-block', width: '12px', height: '12px', backgroundColor: '#86efac', borderRadius: '2px', marginRight: '4px' }}></span>On target</span>
        <span><span style={{ display: 'inline-block', width: '12px', height: '12px', backgroundColor: '#fde68a', borderRadius: '2px', marginRight: '4px' }}></span>Below</span>
        <span><span style={{ display: 'inline-block', width: '12px', height: '12px', backgroundColor: '#fdba74', borderRadius: '2px', marginRight: '4px' }}></span>Over</span>
      </div>
    </div>
  );
};

export function ReportsView({ token, user }) {
  const [availableMonths, setAvailableMonths] = useState([]);
  const [selectedMonth, setSelectedMonth] = useState(null);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const unitsSystem = user?.units_system || 'metric';

  // Fetch available months
  const fetchAvailableMonths = useCallback(async () => {
    try {
      const response = await fetch(`${API_URL}/api/reports/available-months`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.detail || 'Failed to fetch available months');
      }
      
      const data = await response.json();
      setAvailableMonths(data.months || []);
      
      // Auto-select the most recent month
      if (data.months && data.months.length > 0) {
        setSelectedMonth(data.months[0]);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [token]);

  // Fetch report for selected month
  const fetchReport = useCallback(async () => {
    if (!selectedMonth) return;
    
    setLoading(true);
    setError('');
    
    try {
      const response = await fetch(`${API_URL}/api/reports/monthly`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          year: selectedMonth.year,
          month: selectedMonth.month
        })
      });
      
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.detail || 'Failed to generate report');
      }
      
      const data = await response.json();
      setReport(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [token, selectedMonth]);

  useEffect(() => {
    fetchAvailableMonths();
  }, [fetchAvailableMonths]);

  useEffect(() => {
    if (selectedMonth) {
      fetchReport();
    }
  }, [selectedMonth, fetchReport]);

  // Weight display helper
  const formatWeight = (kg) => {
    if (kg === null || kg === undefined) return '—';
    if (unitsSystem === 'imperial') {
      return `${(kg * 2.20462).toFixed(1)} lb`;
    }
    return `${kg.toFixed(1)} kg`;
  };

  if (loading && !report) {
    return (
      <div style={{ padding: '40px', textAlign: 'center' }}>
        <div style={{ fontSize: '18px', color: 'var(--text-secondary)' }}>Loading reports...</div>
      </div>
    );
  }

  if (error) {
    return (
      <div style={{ padding: '40px', textAlign: 'center' }}>
        <div style={{ fontSize: '18px', color: '#ef4444', marginBottom: '16px' }}>{error}</div>
        <button 
          onClick={fetchAvailableMonths}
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

  if (availableMonths.length === 0) {
    return (
      <div style={{ padding: '40px', textAlign: 'center' }}>
        <div style={{ fontSize: '48px', marginBottom: '16px' }}>📊</div>
        <h2 style={{ fontSize: '24px', marginBottom: '8px', color: 'var(--text-primary)' }}>No Reports Yet</h2>
        <p style={{ color: 'var(--text-secondary)' }}>
          Start logging your meals in the Diary to generate monthly reports.
        </p>
      </div>
    );
  }

  return (
    <div style={{ padding: '24px', maxWidth: '900px', margin: '0 auto' }}>
      {/* Header with month selector */}
      <div style={{ 
        display: 'flex', 
        justifyContent: 'space-between', 
        alignItems: 'center', 
        marginBottom: '24px',
        flexWrap: 'wrap',
        gap: '16px'
      }}>
        <h1 style={{ fontSize: '28px', fontWeight: '700', color: 'var(--text-primary)', margin: 0 }}>
          Monthly Report
        </h1>
        
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <select
            value={selectedMonth ? `${selectedMonth.year}-${selectedMonth.month}` : ''}
            onChange={(e) => {
              const [year, month] = e.target.value.split('-').map(Number);
              const found = availableMonths.find(m => m.year === year && m.month === month);
              setSelectedMonth(found);
            }}
            style={{
              padding: '10px 16px',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              backgroundColor: 'white',
              fontSize: '14px',
              cursor: 'pointer',
              minWidth: '180px'
            }}
          >
            {availableMonths.map((m) => (
              <option key={`${m.year}-${m.month}`} value={`${m.year}-${m.month}`}>
                {m.label}
              </option>
            ))}
          </select>
          
          <button
            onClick={fetchReport}
            disabled={loading}
            style={{
              padding: '10px 16px',
              backgroundColor: 'var(--brand-primary)',
              color: 'white',
              border: 'none',
              borderRadius: '8px',
              cursor: loading ? 'not-allowed' : 'pointer',
              fontSize: '14px',
              fontWeight: '500',
              opacity: loading ? 0.7 : 1
            }}
          >
            {loading ? 'Generating...' : 'Refresh'}
          </button>
        </div>
      </div>

      {report && (
        <>
          {/* Summary Stats Row */}
          <div style={{ 
            display: 'flex', 
            gap: '16px', 
            marginBottom: '24px',
            flexWrap: 'wrap'
          }}>
            <StatCard
              title="Days Logged"
              value={`${report.summary.days_logged}/${report.summary.days_in_month}`}
              subtitle={`${report.summary.logging_rate_pct}% logging rate`}
              icon="📅"
            />
            <StatCard
              title="Goal Adherence"
              value={`${report.summary.goal_adherence_pct}%`}
              subtitle={`Target: ${report.targets.goal}`}
              color={report.summary.goal_adherence_pct >= 80 ? '#22c55e' : report.summary.goal_adherence_pct >= 50 ? '#eab308' : '#ef4444'}
              icon="🎯"
            />
            <StatCard
              title="Current Streak"
              value={`${report.summary.current_streak} days`}
              subtitle={`Best: ${report.summary.longest_streak} days`}
              icon="🔥"
            />
            <StatCard
              title="Total Entries"
              value={report.summary.total_entries}
              subtitle="meals logged"
              icon="🍽️"
            />
          </div>

          {/* Averages vs Targets */}
          <div style={{
            background: 'white',
            borderRadius: '12px',
            padding: '24px',
            boxShadow: '0 2px 8px rgba(0,0,0,0.06)',
            marginBottom: '24px'
          }}>
            <h3 style={{ fontSize: '18px', fontWeight: '600', marginBottom: '20px', color: 'var(--text-primary)' }}>
              Daily Averages vs Targets
            </h3>
            
            <div style={{ display: 'flex', gap: '32px', flexWrap: 'wrap' }}>
              {/* Calories */}
              <div style={{ flex: 1, minWidth: '200px', textAlign: 'center' }}>
                <div style={{ position: 'relative', display: 'inline-block' }}>
                  <ProgressRing
                    percentage={Math.min((report.averages.calories / report.targets.calories) * 100, 100)}
                    size={100}
                    strokeWidth={10}
                    color={
                      Math.abs(report.averages.calories - report.targets.calories) / report.targets.calories <= 0.1
                        ? '#22c55e'
                        : '#eab308'
                    }
                  />
                  <div style={{
                    position: 'absolute',
                    top: '50%',
                    left: '50%',
                    transform: 'translate(-50%, -50%) rotate(0deg)',
                    fontSize: '16px',
                    fontWeight: '700'
                  }}>
                    {Math.round(report.averages.calories)}
                  </div>
                </div>
                <div style={{ marginTop: '12px' }}>
                  <div style={{ fontSize: '14px', fontWeight: '600', color: 'var(--text-primary)' }}>Calories</div>
                  <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                    Target: {report.targets.calories}
                  </div>
                </div>
              </div>

              {/* Macros bars */}
              <div style={{ flex: 2, minWidth: '300px' }}>
                <div style={{ display: 'flex', gap: '24px' }}>
                  {[
                    { label: 'Protein', value: report.averages.protein, target: report.targets.protein, color: '#3b82f6', unit: 'g' },
                    { label: 'Carbs', value: report.averages.carbs, target: report.targets.carbs, color: '#22c55e', unit: 'g' },
                    { label: 'Fats', value: report.averages.fats, target: report.targets.fats, color: '#f59e0b', unit: 'g' }
                  ].map((macro) => (
                    <div key={macro.label} style={{ flex: 1, textAlign: 'center' }}>
                      <BarChart
                        data={macro.value}
                        maxValue={macro.target * 1.5}
                        color={macro.color}
                        label=""
                      />
                      <div style={{ marginTop: '8px' }}>
                        <div style={{ fontSize: '16px', fontWeight: '600', color: 'var(--text-primary)' }}>
                          {Math.round(macro.value)}{macro.unit}
                        </div>
                        <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                          {macro.label}
                        </div>
                        <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                          Target: {macro.target}{macro.unit}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Weight Progress */}
          {(report.weight_progress.start_weight || report.weight_progress.end_weight) && (
            <div style={{
              background: 'white',
              borderRadius: '12px',
              padding: '24px',
              boxShadow: '0 2px 8px rgba(0,0,0,0.06)',
              marginBottom: '24px'
            }}>
              <h3 style={{ fontSize: '18px', fontWeight: '600', marginBottom: '20px', color: 'var(--text-primary)' }}>
                Weight Progress
              </h3>
              
              <div style={{ display: 'flex', gap: '32px', alignItems: 'center', flexWrap: 'wrap' }}>
                <div style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '4px' }}>Start</div>
                  <div style={{ fontSize: '24px', fontWeight: '600', color: 'var(--text-primary)' }}>
                    {formatWeight(report.weight_progress.start_weight)}
                  </div>
                </div>
                
                <div style={{ fontSize: '24px', color: 'var(--text-muted)' }}>→</div>
                
                <div style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '4px' }}>End</div>
                  <div style={{ fontSize: '24px', fontWeight: '600', color: 'var(--text-primary)' }}>
                    {formatWeight(report.weight_progress.end_weight)}
                  </div>
                </div>
                
                {report.weight_progress.change !== null && (
                  <div style={{ 
                    padding: '12px 20px', 
                    borderRadius: '8px',
                    backgroundColor: report.weight_progress.change < 0 
                      ? (report.targets.goal === 'lose' ? '#dcfce7' : '#fef3c7')
                      : (report.targets.goal === 'gain' ? '#dcfce7' : '#fef3c7')
                  }}>
                    <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '2px' }}>Change</div>
                    <div style={{ 
                      fontSize: '20px', 
                      fontWeight: '700',
                      color: report.weight_progress.change < 0 
                        ? (report.targets.goal === 'lose' ? '#22c55e' : '#eab308')
                        : (report.targets.goal === 'gain' ? '#22c55e' : '#eab308')
                    }}>
                      {report.weight_progress.change > 0 ? '+' : ''}{formatWeight(report.weight_progress.change)}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Calendar Heatmap */}
          <div style={{
            background: 'white',
            borderRadius: '12px',
            padding: '24px',
            boxShadow: '0 2px 8px rgba(0,0,0,0.06)'
          }}>
            <h3 style={{ fontSize: '18px', fontWeight: '600', marginBottom: '20px', color: 'var(--text-primary)' }}>
              Logging Calendar
            </h3>
            
            <CalendarHeatmap
              dailyData={report.daily_breakdown}
              year={report.year}
              month={report.month}
            />
          </div>
        </>
      )}
    </div>
  );
}

export default ReportsView;
