import React from 'react';
import './WeightChart.css';

export function WeightChart({ weightHistory, goalWeight }) {
  if (!weightHistory || weightHistory.length === 0) {
    return (
      <div className="weight-chart-empty">
        <p>No weight data yet. Start logging your weight to see trends!</p>
      </div>
    );
  }

  // Calculate dimensions
  const width = 600;
  const height = 200;
  const padding = { top: 20, right: 30, bottom: 30, left: 50 };
  const chartWidth = width - padding.left - padding.right;
  const chartHeight = height - padding.top - padding.bottom;

  // Get min and max weights for scaling
  const weights = weightHistory.map(e => e.weight_kg);
  const minWeight = Math.min(...weights, goalWeight || weights[0]) - 2;
  const maxWeight = Math.max(...weights, goalWeight || weights[0]) + 2;
  const weightRange = maxWeight - minWeight;

  // Calculate weekly trend
  const calculateWeeklyTrend = () => {
    if (weightHistory.length < 2) return 0;
    
    const sortedHistory = [...weightHistory].sort((a, b) => 
      new Date(a.date) - new Date(b.date)
    );
    
    const firstWeight = sortedHistory[0].weight_kg;
    const lastWeight = sortedHistory[sortedHistory.length - 1].weight_kg;
    const firstDate = new Date(sortedHistory[0].date);
    const lastDate = new Date(sortedHistory[sortedHistory.length - 1].date);
    
    const daysDiff = (lastDate - firstDate) / (1000 * 60 * 60 * 24);
    const weeksDiff = daysDiff / 7;
    
    if (weeksDiff === 0) return 0;
    
    return (lastWeight - firstWeight) / weeksDiff;
  };

  const weeklyTrend = calculateWeeklyTrend();
  const latestWeight = weightHistory[weightHistory.length - 1]?.weight_kg;

  // Create points for the line
  const points = weightHistory.map((entry, index) => {
    const x = padding.left + (index / (weightHistory.length - 1)) * chartWidth;
    const y = padding.top + chartHeight - ((entry.weight_kg - minWeight) / weightRange) * chartHeight;
    return { x, y, weight: entry.weight_kg, date: entry.date };
  });

  // Create path for the line
  const linePath = points.map((p, i) => 
    `${i === 0 ? 'M' : 'L'} ${p.x},${p.y}`
  ).join(' ');

  // Create area path
  const areaPath = `${linePath} L ${points[points.length - 1].x},${height - padding.bottom} L ${padding.left},${height - padding.bottom} Z`;

  // Goal line position
  const goalY = goalWeight 
    ? padding.top + chartHeight - ((goalWeight - minWeight) / weightRange) * chartHeight
    : null;

  return (
    <div className="weight-chart-container">
      <div className="weight-stats">
        <div className="weight-stat">
          <div className="stat-icon">⚖️</div>
          <div className="stat-info">
            <span className="stat-label">Current Weight</span>
            <span className="stat-value">{latestWeight?.toFixed(1)} kg</span>
          </div>
        </div>
        
        {goalWeight && (
          <div className="weight-stat">
            <div className="stat-icon">🎯</div>
            <div className="stat-info">
              <span className="stat-label">Goal Weight</span>
              <span className="stat-value">{goalWeight.toFixed(1)} kg</span>
            </div>
          </div>
        )}
        
        <div className="weight-stat">
          <div className="stat-icon">{weeklyTrend < 0 ? '📉' : weeklyTrend > 0 ? '📈' : '➡️'}</div>
          <div className="stat-info">
            <span className="stat-label">Weekly Trend</span>
            <span className={`stat-value ${weeklyTrend < 0 ? 'trend-down' : weeklyTrend > 0 ? 'trend-up' : ''}`}>
              {weeklyTrend >= 0 ? '+' : ''}{weeklyTrend.toFixed(2)} kg/week
            </span>
          </div>
        </div>
      </div>

      <svg className="weight-chart-svg" viewBox={`0 0 ${width} ${height}`}>
        {/* Grid lines */}
        <g className="grid-lines">
          {[0, 0.25, 0.5, 0.75, 1].map((ratio, i) => {
            const y = padding.top + chartHeight * ratio;
            const weight = maxWeight - (weightRange * ratio);
            return (
              <g key={i}>
                <line
                  x1={padding.left}
                  y1={y}
                  x2={width - padding.right}
                  y2={y}
                  stroke="rgba(0, 0, 0, 0.05)"
                  strokeWidth="1"
                />
                <text
                  x={padding.left - 10}
                  y={y + 4}
                  textAnchor="end"
                  fontSize="11"
                  fill="#999"
                >
                  {weight.toFixed(0)}
                </text>
              </g>
            );
          })}
        </g>

        {/* Goal line */}
        {goalY && (
          <g>
            <line
              x1={padding.left}
              y1={goalY}
              x2={width - padding.right}
              y2={goalY}
              stroke="#10b981"
              strokeWidth="2"
              strokeDasharray="5,5"
            />
            <text
              x={width - padding.right - 5}
              y={goalY - 5}
              textAnchor="end"
              fontSize="11"
              fill="#10b981"
              fontWeight="600"
            >
              Goal
            </text>
          </g>
        )}

        {/* Area under the line */}
        <path
          d={areaPath}
          fill="url(#gradient)"
          opacity="0.2"
        />

        {/* Line */}
        <path
          d={linePath}
          fill="none"
          stroke="url(#lineGradient)"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Data points */}
        {points.map((point, i) => (
          <g key={i}>
            <circle
              cx={point.x}
              cy={point.y}
              r="5"
              fill="white"
              stroke="rgb(0, 128, 255)"
              strokeWidth="2"
            />
            <title>{`${point.date}: ${point.weight}kg`}</title>
          </g>
        ))}

        {/* Gradients */}
        <defs>
          <linearGradient id="gradient" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="rgb(0, 128, 255)" />
            <stop offset="100%" stopColor="rgba(0, 128, 255, 0)" />
          </linearGradient>
          <linearGradient id="lineGradient" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="rgb(0, 128, 255)" />
            <stop offset="100%" stopColor="rgb(0, 153, 255)" />
          </linearGradient>
        </defs>

        {/* X-axis labels */}
        <g className="x-axis-labels">
          {points.map((point, i) => {
            if (i % Math.ceil(points.length / 5) === 0 || i === points.length - 1) {
              const date = new Date(point.date);
              const label = `${date.getMonth() + 1}/${date.getDate()}`;
              return (
                <text
                  key={i}
                  x={point.x}
                  y={height - padding.bottom + 20}
                  textAnchor="middle"
                  fontSize="11"
                  fill="#999"
                >
                  {label}
                </text>
              );
            }
            return null;
          })}
        </g>
      </svg>
    </div>
  );
}
