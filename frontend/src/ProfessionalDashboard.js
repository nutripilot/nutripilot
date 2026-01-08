import React, { useState, useEffect } from 'react';
import { toast } from 'sonner';

const API_URL = process.env.REACT_APP_BACKEND_URL;

// Simple Card component
const Card = ({ title, children, className = '' }) => (
  <div className={`card ${className}`} style={{ 
    background: 'var(--bg-secondary)', 
    borderRadius: '12px', 
    padding: '20px',
    marginBottom: '16px'
  }}>
    {title && <h3 style={{ marginBottom: '16px', color: 'var(--text-primary)' }}>{title}</h3>}
    {children}
  </div>
);

// Invite Codes Section
const InviteCodesSection = ({ token }) => {
  const [codes, setCodes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);

  const loadCodes = async () => {
    try {
      const response = await fetch(`${API_URL}/api/professional/invite-codes`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (response.ok) {
        const data = await response.json();
        setCodes(data.codes || []);
      }
    } catch (err) {
      console.error('Error loading codes:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadCodes(); }, [token]);

  const createCode = async () => {
    setCreating(true);
    try {
      const response = await fetch(`${API_URL}/api/professional/invite-codes`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' }
      });
      if (response.ok) {
        const data = await response.json();
        toast.success(`Code created: ${data.code}`);
        loadCodes();
      } else {
        toast.error('Failed to create code');
      }
    } catch (err) {
      toast.error('Error creating code');
    } finally {
      setCreating(false);
    }
  };

  const disableCode = async (code) => {
    try {
      const response = await fetch(`${API_URL}/api/professional/invite-codes/${code}/disable`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (response.ok) {
        toast.success('Code disabled');
        loadCodes();
      }
    } catch (err) {
      toast.error('Error disabling code');
    }
  };

  const copyCode = (code) => {
    navigator.clipboard.writeText(code);
    toast.success('Code copied to clipboard');
  };

  if (loading) return <Card title="🔑 Invite Codes"><p>Loading...</p></Card>;

  // Helper to determine code status
  const getCodeStatus = (c) => {
    if (c.is_used) return { label: 'Used', bg: '#fef3c7', color: '#92400e', border: '#fcd34d' };
    if (!c.is_active) return { label: 'Disabled', bg: '#e5e7eb', color: '#6b7280', border: '#d1d5db' };
    return { label: 'Available', bg: '#dcfce7', color: '#166534', border: '#bbf7d0' };
  };

  return (
    <Card title="🔑 Invite Codes">
      <p style={{ fontSize: '14px', color: 'var(--text-secondary)', marginBottom: '8px' }}>
        Share these codes with clients during signup to link them to your account.
      </p>
      <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '16px' }}>
        Each code can only be used once.
      </p>
      <button data-testid="create-invite-code-btn" onClick={createCode} disabled={creating}
        style={{ padding: '10px 20px', background: 'var(--brand-primary)', color: 'white', border: 'none', borderRadius: '8px', cursor: creating ? 'wait' : 'pointer', marginBottom: '16px', fontWeight: '500' }}>
        {creating ? 'Creating...' : '+ Create New Code'}
      </button>
      {codes.length === 0 ? (
        <p style={{ color: 'var(--text-muted)', fontSize: '14px' }}>No invite codes yet.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {codes.map((c) => {
            const status = getCodeStatus(c);
            return (
            <div key={c.code} data-testid={`invite-code-${c.code}`}
              style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 16px', background: c.is_used ? '#fffbeb' : (c.is_active ? '#f0fdf4' : '#f3f4f6'), borderRadius: '8px', border: `1px solid ${status.border}` }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <code style={{ fontSize: '16px', fontWeight: '600', color: c.is_used ? '#92400e' : (c.is_active ? '#166534' : '#9ca3af'), letterSpacing: '0.1em' }}>{c.code}</code>
                <span style={{ fontSize: '12px', padding: '2px 8px', borderRadius: '4px', background: status.bg, color: status.color }}>{status.label}</span>
              </div>
              <div style={{ display: 'flex', gap: '8px' }}>
                {!c.is_used && <button onClick={() => copyCode(c.code)} style={{ padding: '6px 12px', background: 'white', border: '1px solid #d1d5db', borderRadius: '6px', cursor: 'pointer', fontSize: '12px' }}>Copy</button>}
                {c.is_active && !c.is_used && <button onClick={() => disableCode(c.code)} style={{ padding: '6px 12px', background: '#fee2e2', border: '1px solid #fecaca', borderRadius: '6px', cursor: 'pointer', fontSize: '12px', color: '#dc2626' }}>Disable</button>}
              </div>
            </div>
            );
          })}
          ))}
        </div>
      )}
    </Card>
  );
};

// Clients List Section
const ClientsSection = ({ token, onViewClient }) => {
  const [clients, setClients] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const loadClients = async () => {
      try {
        const response = await fetch(`${API_URL}/api/professional/clients`, { headers: { 'Authorization': `Bearer ${token}` } });
        if (response.ok) {
          const data = await response.json();
          setClients(data.clients || []);
        }
      } catch (err) {
        console.error('Error loading clients:', err);
      } finally {
        setLoading(false);
      }
    };
    loadClients();
  }, [token]);

  if (loading) return <Card title="👥 Your Clients"><p>Loading...</p></Card>;

  return (
    <Card title="👥 Your Clients">
      {clients.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '20px', color: 'var(--text-secondary)' }}>
          <p>No clients linked yet.</p>
          <p style={{ fontSize: '13px', marginTop: '8px' }}>Share your invite code with clients during their signup.</p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {clients.map((client) => (
            <div key={client.client_user_id} data-testid={`client-${client.client_user_id}`}
              style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 16px', background: 'white', borderRadius: '8px', border: '1px solid #e5e7eb' }}>
              <div>
                <div style={{ fontWeight: '500', color: 'var(--text-primary)' }}>{client.name || 'Unnamed Client'}</div>
                <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>{client.email}</div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>
                  {client.days_logged_last_7 > 0 ? `${client.days_logged_last_7} days logged (last 7 days)` : 'No recent activity'}
                  {client.last_log_date && ` • Last: ${client.last_log_date}`}
                </div>
              </div>
              <button data-testid={`view-client-${client.client_user_id}`} onClick={() => onViewClient(client)}
                style={{ padding: '8px 16px', background: 'var(--brand-primary)', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontSize: '13px', fontWeight: '500' }}>View</button>
            </div>
          ))}
        </div>
      )}
      <div style={{ marginTop: '16px', fontSize: '13px', color: 'var(--text-secondary)' }}>Total: {clients.length} client{clients.length !== 1 ? 's' : ''}</div>
    </Card>
  );
};

// Tab Button component
const TabButton = ({ active, onClick, children }) => (
  <button onClick={onClick} style={{
    padding: '10px 16px', background: active ? 'var(--brand-primary)' : 'transparent',
    color: active ? 'white' : 'var(--text-secondary)', border: active ? 'none' : '1px solid #e5e7eb',
    borderRadius: '6px', cursor: 'pointer', fontSize: '13px', fontWeight: '500', transition: 'all 0.2s'
  }}>{children}</button>
);

// Daily Report Tab
const DailyReportTab = ({ token, clientId, unitsSystem }) => {
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);

  const loadData = async () => {
    setLoading(true);
    try {
      const response = await fetch(`${API_URL}/api/professional/clients/${clientId}/reports/daily?date=${date}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (response.ok) setData(await response.json());
    } catch (err) { console.error(err); }
    finally { setLoading(false); }
  };

  useEffect(() => { loadData(); }, [date, clientId]);

  const formatWater = (ml) => unitsSystem === 'imperial' ? `${Math.round(ml * 0.033814)} fl oz` : `${ml} ml`;

  if (loading) return <p>Loading daily report...</p>;
  if (!data) return <p>No data available</p>;

  return (
    <div>
      <div style={{ marginBottom: '16px' }}>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)}
          style={{ padding: '8px 12px', borderRadius: '6px', border: '1px solid #d1d5db', fontSize: '14px' }} />
      </div>
      
      {/* Macros Summary */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '12px', marginBottom: '16px' }}>
        {[
          { label: 'Calories', value: Math.round(data.totals?.calories || 0), color: '#f59e0b' },
          { label: 'Protein', value: `${Math.round(data.totals?.protein || 0)}g`, color: '#ef4444' },
          { label: 'Carbs', value: `${Math.round(data.totals?.carbs || 0)}g`, color: '#3b82f6' },
          { label: 'Fat', value: `${Math.round(data.totals?.fats || 0)}g`, color: '#8b5cf6' }
        ].map(item => (
          <div key={item.label} style={{ textAlign: 'center', padding: '16px', background: '#f9fafb', borderRadius: '8px' }}>
            <div style={{ fontSize: '24px', fontWeight: '600', color: item.color }}>{item.value}</div>
            <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>{item.label}</div>
          </div>
        ))}
      </div>

      {/* Hydration */}
      <Card title="💧 Hydration">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '12px' }}>
          <div><span style={{ color: 'var(--text-secondary)' }}>Goal:</span> {formatWater(data.hydration?.water_goal_ml || 0)}</div>
          <div><span style={{ color: 'var(--text-secondary)' }}>Logged:</span> {formatWater(data.hydration?.logged_water_ml || 0)}</div>
          <div><span style={{ color: 'var(--text-secondary)' }}>From Foods:</span> {formatWater(data.hydration?.estimated_food_water_ml || 0)}</div>
          <div><span style={{ color: 'var(--text-secondary)' }}>Total:</span> {formatWater(data.hydration?.total_hydration_ml || 0)}</div>
        </div>
        {data.hydration?.water_goal_ml > 0 && (
          <div style={{ marginTop: '12px' }}>
            <div style={{ height: '8px', background: '#e5e7eb', borderRadius: '4px', overflow: 'hidden' }}>
              <div style={{ height: '100%', width: `${Math.min(100, Math.round((data.hydration.logged_water_ml / data.hydration.water_goal_ml) * 100))}%`, background: '#22c55e', borderRadius: '4px' }} />
            </div>
          </div>
        )}
      </Card>

      {/* Micronutrients */}
      <Card title="🧪 Micronutrients">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '8px', fontSize: '13px' }}>
          {[
            { label: 'Calcium', value: data.totals?.calcium, unit: 'mg' },
            { label: 'Iron', value: data.totals?.iron, unit: 'mg' },
            { label: 'Potassium', value: data.totals?.potassium, unit: 'mg' },
            { label: 'Sodium', value: data.totals?.sodium, unit: 'mg' },
            { label: 'Vitamin C', value: data.totals?.vitamin_c, unit: 'mg' },
            { label: 'Vitamin D', value: data.totals?.vitamin_d, unit: 'mcg' }
          ].map(item => (
            <div key={item.label} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid #f3f4f6' }}>
              <span style={{ color: 'var(--text-secondary)' }}>{item.label}</span>
              <span>{Math.round(item.value || 0)} {item.unit}</span>
            </div>
          ))}
        </div>
      </Card>

      {/* Food Entries */}
      <Card title="🍽️ Food Log">
        {data.entries?.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {data.entries.map((entry, idx) => (
              <div key={idx} style={{ padding: '10px', background: 'white', border: '1px solid #e5e7eb', borderRadius: '6px' }}>
                <div style={{ fontWeight: '500' }}>{entry.food_name}</div>
                <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                  {entry.grams || entry.serving_amount}g • {entry.meal_type} • {Math.round(entry.calories || 0)} kcal
                </div>
              </div>
            ))}
          </div>
        ) : <p style={{ color: 'var(--text-muted)' }}>No food entries for this date.</p>}
      </Card>
    </div>
  );
};

// Weekly Report Tab
const WeeklyReportTab = ({ token, clientId, unitsSystem }) => {
  const getWeekStart = () => {
    const d = new Date();
    d.setDate(d.getDate() - d.getDay());
    return d.toISOString().split('T')[0];
  };
  
  const [weekStart, setWeekStart] = useState(getWeekStart());
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);

  const loadData = async () => {
    setLoading(true);
    try {
      const response = await fetch(`${API_URL}/api/professional/clients/${clientId}/reports/weekly?week_start=${weekStart}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (response.ok) setData(await response.json());
    } catch (err) { console.error(err); }
    finally { setLoading(false); }
  };

  useEffect(() => { loadData(); }, [weekStart, clientId]);

  if (loading) return <p>Loading weekly report...</p>;
  if (!data) return <p>No data available</p>;

  return (
    <div>
      <div style={{ marginBottom: '16px' }}>
        <label style={{ fontSize: '13px', color: 'var(--text-secondary)', marginRight: '8px' }}>Week starting:</label>
        <input type="date" value={weekStart} onChange={(e) => setWeekStart(e.target.value)}
          style={{ padding: '8px 12px', borderRadius: '6px', border: '1px solid #d1d5db', fontSize: '14px' }} />
      </div>

      {/* Averages */}
      <Card title="📊 Weekly Averages">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '12px' }}>
          <div style={{ textAlign: 'center' }}><div style={{ fontSize: '20px', fontWeight: '600', color: '#f59e0b' }}>{data.averages?.calories || 0}</div><div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Avg Calories</div></div>
          <div style={{ textAlign: 'center' }}><div style={{ fontSize: '20px', fontWeight: '600', color: '#ef4444' }}>{data.averages?.protein || 0}g</div><div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Avg Protein</div></div>
          <div style={{ textAlign: 'center' }}><div style={{ fontSize: '20px', fontWeight: '600', color: '#3b82f6' }}>{data.averages?.carbs || 0}g</div><div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Avg Carbs</div></div>
          <div style={{ textAlign: 'center' }}><div style={{ fontSize: '20px', fontWeight: '600', color: '#8b5cf6' }}>{data.averages?.fats || 0}g</div><div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Avg Fat</div></div>
        </div>
        <div style={{ marginTop: '12px', textAlign: 'center', color: 'var(--text-secondary)', fontSize: '13px' }}>
          {data.days_logged || 0} days logged this week
        </div>
      </Card>

      {/* Daily Breakdown */}
      <Card title="📅 Daily Breakdown">
        {Object.keys(data.daily_data || {}).length > 0 ? (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
            <thead>
              <tr style={{ borderBottom: '2px solid #e5e7eb' }}>
                <th style={{ textAlign: 'left', padding: '8px' }}>Date</th>
                <th style={{ textAlign: 'right', padding: '8px' }}>Calories</th>
                <th style={{ textAlign: 'right', padding: '8px' }}>Protein</th>
                <th style={{ textAlign: 'right', padding: '8px' }}>Water</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(data.daily_data).sort((a, b) => a[0].localeCompare(b[0])).map(([date, d]) => (
                <tr key={date} style={{ borderBottom: '1px solid #f3f4f6' }}>
                  <td style={{ padding: '8px' }}>{date}</td>
                  <td style={{ textAlign: 'right', padding: '8px' }}>{Math.round(d.calories)}</td>
                  <td style={{ textAlign: 'right', padding: '8px' }}>{Math.round(d.protein)}g</td>
                  <td style={{ textAlign: 'right', padding: '8px' }}>{d.water_ml || 0} ml</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p style={{ color: 'var(--text-muted)' }}>No data for this week.</p>}
      </Card>
    </div>
  );
};

// Monthly Report Tab
const MonthlyReportTab = ({ token, clientId }) => {
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);

  const loadData = async () => {
    setLoading(true);
    try {
      const response = await fetch(`${API_URL}/api/professional/clients/${clientId}/reports/monthly?month=${month}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (response.ok) setData(await response.json());
    } catch (err) { console.error(err); }
    finally { setLoading(false); }
  };

  useEffect(() => { loadData(); }, [month, clientId]);

  if (loading) return <p>Loading monthly report...</p>;
  if (!data) return <p>No data available</p>;

  return (
    <div>
      <div style={{ marginBottom: '16px' }}>
        <input type="month" value={month} onChange={(e) => setMonth(e.target.value)}
          style={{ padding: '8px 12px', borderRadius: '6px', border: '1px solid #d1d5db', fontSize: '14px' }} />
      </div>

      <Card title="📊 Monthly Summary">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '16px', textAlign: 'center' }}>
          <div><div style={{ fontSize: '24px', fontWeight: '600', color: '#f59e0b' }}>{data.averages?.calories || 0}</div><div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Avg Daily Calories</div></div>
          <div><div style={{ fontSize: '24px', fontWeight: '600', color: '#ef4444' }}>{data.averages?.protein || 0}g</div><div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Avg Daily Protein</div></div>
          <div><div style={{ fontSize: '24px', fontWeight: '600', color: '#22c55e' }}>{data.days_logged || 0}</div><div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Days Logged</div></div>
        </div>
      </Card>
    </div>
  );
};

// Yearly Report Tab
const YearlyReportTab = ({ token, clientId }) => {
  const [year, setYear] = useState(new Date().getFullYear());
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);

  const loadData = async () => {
    setLoading(true);
    try {
      const response = await fetch(`${API_URL}/api/professional/clients/${clientId}/reports/yearly?year=${year}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (response.ok) setData(await response.json());
    } catch (err) { console.error(err); }
    finally { setLoading(false); }
  };

  useEffect(() => { loadData(); }, [year, clientId]);

  if (loading) return <p>Loading yearly report...</p>;
  if (!data) return <p>No data available</p>;

  return (
    <div>
      <div style={{ marginBottom: '16px' }}>
        <select value={year} onChange={(e) => setYear(parseInt(e.target.value))}
          style={{ padding: '8px 12px', borderRadius: '6px', border: '1px solid #d1d5db', fontSize: '14px' }}>
          {[2024, 2025, 2026].map(y => <option key={y} value={y}>{y}</option>)}
        </select>
      </div>

      <Card title="📊 Yearly Summary">
        <div style={{ textAlign: 'center', marginBottom: '16px' }}>
          <div style={{ fontSize: '32px', fontWeight: '600', color: '#22c55e' }}>{data.total_days_logged || 0}</div>
          <div style={{ fontSize: '14px', color: 'var(--text-secondary)' }}>Total Days Logged in {year}</div>
        </div>

        {Object.keys(data.monthly_data || {}).length > 0 && (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
            <thead>
              <tr style={{ borderBottom: '2px solid #e5e7eb' }}>
                <th style={{ textAlign: 'left', padding: '8px' }}>Month</th>
                <th style={{ textAlign: 'right', padding: '8px' }}>Avg Calories</th>
                <th style={{ textAlign: 'right', padding: '8px' }}>Avg Protein</th>
                <th style={{ textAlign: 'right', padding: '8px' }}>Days</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(data.monthly_data).sort((a, b) => a[0].localeCompare(b[0])).map(([month, d]) => (
                <tr key={month} style={{ borderBottom: '1px solid #f3f4f6' }}>
                  <td style={{ padding: '8px' }}>{month}</td>
                  <td style={{ textAlign: 'right', padding: '8px' }}>{d.avg_calories}</td>
                  <td style={{ textAlign: 'right', padding: '8px' }}>{d.avg_protein}g</td>
                  <td style={{ textAlign: 'right', padding: '8px' }}>{d.days_logged}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
};

// Export Tab
const ExportTab = ({ token, clientId, clientName }) => {
  const [exporting, setExporting] = useState(false);
  const today = new Date().toISOString().split('T')[0];
  
  // Get Monday of current week (same as Personal)
  const getMonday = (date) => {
    const d = new Date(date);
    const day = d.getDay();
    const diff = d.getDate() - day + (day === 0 ? -6 : 1);
    return new Date(d.setDate(diff)).toISOString().split('T')[0];
  };
  
  const weekStart = getMonday(new Date());
  const monthAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

  const exportPDF = async (type, params) => {
    setExporting(true);
    
    // Use SAME endpoint pattern as CSV: /api/professional/clients/{clientId}/export/pdf
    let url = `${API_URL}/api/professional/clients/${clientId}/export/pdf?type=${type}`;
    
    if (type === 'daily' && params.date) {
      url += `&date=${params.date}`;
    } else if (type === 'weekly' && params.weekStart) {
      url += `&weekStart=${params.weekStart}`;
    } else if (type === 'monthly' && params.month) {
      url += `&month=${params.month}`;
    } else if (type === 'yearly' && params.year) {
      url += `&year=${params.year}`;
    }
    
    console.log('[PDF Export] Request:', { type, clientId, url });
    
    try {
      // Use EXACT same auth as CSV export
      const response = await fetch(url, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      
      console.log('[PDF Export] Response:', { status: response.status, ok: response.ok });
      
      if (response.ok) {
        const blob = await response.blob();
        const blobUrl = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = `${clientName}_${type}_report.pdf`;
        a.click();
        setTimeout(() => window.URL.revokeObjectURL(blobUrl), 100);
        toast.success('PDF downloaded successfully');
      } else if (response.status === 404) {
        // Provide clear, specific feedback for no-data scenarios
        const periodMessages = {
          daily: 'No food entries logged for this date. The client needs to log meals first.',
          weekly: 'No data available for this week. The client has not logged any entries during this period.',
          monthly: 'No data available for this month. The client has not logged any entries during this period.',
          yearly: 'No data available for this year. The client needs to log entries to generate a yearly report.'
        };
        toast.error(periodMessages[type] || 'No data available for the selected period.');
      } else if (response.status === 401) {
        toast.error('Session expired. Please log in again.');
      } else if (response.status === 403) {
        toast.error('You do not have access to export this client\'s data.');
      } else {
        // Try to get detail from response, but handle gracefully
        let errorMessage = 'Export failed. Please try again.';
        try {
          const data = await response.json();
          if (data.detail) errorMessage = data.detail;
        } catch (e) {
          // Response body wasn't JSON, use default message
        }
        toast.error(errorMessage);
      }
    } catch (err) {
      console.error('[PDF Export] Exception:', err);
      toast.error('Network error. Please check your connection and try again.');
    } finally {
      setExporting(false);
    }
  };

  const exportCSV = async (type) => {
    setExporting(true);
    try {
      const response = await fetch(`${API_URL}/api/professional/clients/${clientId}/export/csv?type=${type}&from_date=${monthAgo}&to_date=${today}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (response.ok) {
        const blob = await response.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${clientName}_${type}.csv`;
        a.click();
        toast.success('CSV downloaded');
      } else {
        toast.error('Export failed');
      }
    } catch (err) {
      toast.error('Export error');
    } finally {
      setExporting(false);
    }
  };

  const btnStyle = { padding: '10px 16px', background: 'white', border: '1px solid #d1d5db', borderRadius: '6px', cursor: 'pointer', fontSize: '13px', marginRight: '8px', marginBottom: '8px' };

  return (
    <div>
      <Card title="📄 Export PDF Reports">
        <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '12px' }}>Download client reports as PDF files.</p>
        <div>
          <button onClick={() => exportPDF('daily', { date: today })} disabled={exporting} style={btnStyle}>Daily (Today)</button>
          <button onClick={() => exportPDF('weekly', { weekStart: weekStart })} disabled={exporting} style={btnStyle}>Weekly</button>
          <button onClick={() => exportPDF('monthly', { month: today.slice(0, 7) })} disabled={exporting} style={btnStyle}>Monthly</button>
          <button onClick={() => exportPDF('yearly', { year: new Date().getFullYear() })} disabled={exporting} style={btnStyle}>Yearly</button>
        </div>
      </Card>

      <Card title="📊 Export CSV Data">
        <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '12px' }}>Download client data as CSV (last 30 days).</p>
        <div>
          <button onClick={() => exportCSV('dailyTotals')} disabled={exporting} style={btnStyle}>Daily Totals</button>
          <button onClick={() => exportCSV('foodLogs')} disabled={exporting} style={btnStyle}>Food Logs</button>
          <button onClick={() => exportCSV('weight')} disabled={exporting} style={btnStyle}>Weight History</button>
        </div>
      </Card>
    </div>
  );
};

// Client Detail View (Read-Only) with Reports Tabs
const ClientDetailView = ({ token, client, onBack }) => {
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('day');

  useEffect(() => {
    const loadDetail = async () => {
      try {
        const response = await fetch(`${API_URL}/api/professional/clients/${client.client_user_id}`, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (response.ok) setDetail(await response.json());
        else toast.error('Failed to load client details');
      } catch (err) {
        console.error('Error loading client:', err);
        toast.error('Error loading client');
      } finally {
        setLoading(false);
      }
    };
    loadDetail();
  }, [token, client.client_user_id]);

  if (loading) return <div style={{ padding: '20px' }}><button onClick={onBack}>← Back</button><p>Loading...</p></div>;
  if (!detail) return <div style={{ padding: '20px' }}><button onClick={onBack}>← Back</button><p>Client not found</p></div>;

  const unitsSystem = detail.profile?.units_system || 'metric';
  const formatWeight = (kg) => kg ? (unitsSystem === 'imperial' ? `${(kg * 2.20462).toFixed(1)} lbs` : `${kg} kg`) : 'N/A';

  return (
    <div style={{ padding: '20px', maxWidth: '900px', margin: '0 auto' }}>
      {/* Header */}
      <button onClick={onBack} style={{ padding: '8px 16px', background: 'transparent', border: '1px solid #d1d5db', borderRadius: '6px', cursor: 'pointer', marginBottom: '16px' }}>← Back to Clients</button>
      
      <div style={{ background: 'linear-gradient(135deg, #4f46e5 0%, #7c3aed 100%)', padding: '24px', borderRadius: '12px', color: 'white', marginBottom: '24px' }}>
        <span style={{ fontSize: '12px', background: 'rgba(255,255,255,0.2)', padding: '2px 8px', borderRadius: '4px' }}>READ-ONLY VIEW</span>
        <h2 style={{ fontSize: '24px', fontWeight: '600', margin: '8px 0 4px' }}>{detail.name || 'Unnamed Client'}</h2>
        <p style={{ opacity: 0.9, fontSize: '14px' }}>{detail.email}</p>
      </div>

      {/* Profile Summary */}
      <Card title="📋 Profile Summary">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: '16px' }}>
          <div><div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Weight</div><div style={{ fontSize: '16px', fontWeight: '500' }}>{formatWeight(detail.latest_weight?.weight_kg || detail.profile?.weight)}</div></div>
          <div><div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Height</div><div style={{ fontSize: '16px', fontWeight: '500' }}>{detail.profile?.height ? `${detail.profile.height} cm` : 'N/A'}</div></div>
          <div><div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Goal</div><div style={{ fontSize: '16px', fontWeight: '500', textTransform: 'capitalize' }}>{detail.profile?.goal || 'N/A'}</div></div>
          <div><div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Activity (7d)</div><div style={{ fontSize: '16px', fontWeight: '500' }}>{detail.days_logged_last_7}/7 days</div></div>
        </div>
      </Card>

      {/* Report Tabs */}
      <div style={{ display: 'flex', gap: '8px', marginBottom: '16px', flexWrap: 'wrap' }}>
        <TabButton active={activeTab === 'day'} onClick={() => setActiveTab('day')}>📅 Day</TabButton>
        <TabButton active={activeTab === 'week'} onClick={() => setActiveTab('week')}>📊 Week</TabButton>
        <TabButton active={activeTab === 'month'} onClick={() => setActiveTab('month')}>📈 Month</TabButton>
        <TabButton active={activeTab === 'year'} onClick={() => setActiveTab('year')}>📉 Year</TabButton>
        <TabButton active={activeTab === 'export'} onClick={() => setActiveTab('export')}>📥 Export</TabButton>
      </div>

      {/* Tab Content */}
      {activeTab === 'day' && <DailyReportTab token={token} clientId={client.client_user_id} unitsSystem={unitsSystem} />}
      {activeTab === 'week' && <WeeklyReportTab token={token} clientId={client.client_user_id} unitsSystem={unitsSystem} />}
      {activeTab === 'month' && <MonthlyReportTab token={token} clientId={client.client_user_id} />}
      {activeTab === 'year' && <YearlyReportTab token={token} clientId={client.client_user_id} />}
      {activeTab === 'export' && <ExportTab token={token} clientId={client.client_user_id} clientName={(detail.name || 'Client').replace(/\s+/g, '_')} />}
    </div>
  );
};

// Main Professional Dashboard
function ProfessionalDashboard({ token, user, setCurrentView }) {
  const [viewingClient, setViewingClient] = useState(null);

  // Check role first (professional account), then plan as fallback (legacy/upgraded)
  const isProfessionalAccount = user?.role === 'professional' || user?.plan === 'professional';
  
  if (!isProfessionalAccount) {
    return (
      <div style={{ padding: '40px', textAlign: 'center' }}>
        <h2 style={{ color: 'var(--text-primary)', marginBottom: '16px' }}>Professional Account Required</h2>
        <p style={{ color: 'var(--text-secondary)', marginBottom: '24px' }}>The Professional Dashboard is only available for Professional accounts.</p>
        <button onClick={() => setCurrentView('dashboard')} style={{ padding: '12px 24px', background: 'var(--brand-primary)', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer', fontWeight: '500' }}>Back to Dashboard</button>
      </div>
    );
  }

  if (viewingClient) {
    return <ClientDetailView token={token} client={viewingClient} onBack={() => setViewingClient(null)} />;
  }

  return (
    <div style={{ padding: '20px', maxWidth: '800px', margin: '0 auto' }}>
      <h1 style={{ fontSize: '24px', fontWeight: '600', marginBottom: '8px', color: 'var(--text-primary)' }}>Professional Dashboard</h1>
      <p style={{ fontSize: '14px', color: 'var(--text-secondary)', marginBottom: '24px' }}>Manage your invite codes and view client data.</p>
      <InviteCodesSection token={token} />
      <ClientsSection token={token} onViewClient={setViewingClient} />
    </div>
  );
}

export default ProfessionalDashboard;
