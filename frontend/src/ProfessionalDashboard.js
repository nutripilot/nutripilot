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

  useEffect(() => {
    loadCodes();
  }, [token]);

  const createCode = async () => {
    setCreating(true);
    try {
      const response = await fetch(`${API_URL}/api/professional/invite-codes`, {
        method: 'POST',
        headers: { 
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        }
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
      } else {
        toast.error('Failed to disable code');
      }
    } catch (err) {
      toast.error('Error disabling code');
    }
  };

  const copyCode = (code) => {
    navigator.clipboard.writeText(code);
    toast.success('Code copied to clipboard');
  };

  if (loading) {
    return <Card title="🔑 Invite Codes"><p>Loading...</p></Card>;
  }

  return (
    <Card title="🔑 Invite Codes">
      <p style={{ fontSize: '14px', color: 'var(--text-secondary)', marginBottom: '16px' }}>
        Share these codes with clients during signup to link them to your account.
      </p>
      
      <button
        data-testid="create-invite-code-btn"
        onClick={createCode}
        disabled={creating}
        style={{
          padding: '10px 20px',
          background: 'var(--brand-primary)',
          color: 'white',
          border: 'none',
          borderRadius: '8px',
          cursor: creating ? 'wait' : 'pointer',
          marginBottom: '16px',
          fontWeight: '500'
        }}
      >
        {creating ? 'Creating...' : '+ Create New Code'}
      </button>

      {codes.length === 0 ? (
        <p style={{ color: 'var(--text-muted)', fontSize: '14px' }}>No invite codes yet.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {codes.map((c) => (
            <div 
              key={c.code} 
              data-testid={`invite-code-${c.code}`}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '12px 16px',
                background: c.is_active ? '#f0fdf4' : '#f3f4f6',
                borderRadius: '8px',
                border: `1px solid ${c.is_active ? '#bbf7d0' : '#e5e7eb'}`
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <code style={{ 
                  fontSize: '16px', 
                  fontWeight: '600',
                  color: c.is_active ? '#166534' : '#9ca3af',
                  letterSpacing: '0.1em'
                }}>
                  {c.code}
                </code>
                <span style={{ 
                  fontSize: '12px', 
                  padding: '2px 8px', 
                  borderRadius: '4px',
                  background: c.is_active ? '#dcfce7' : '#e5e7eb',
                  color: c.is_active ? '#166534' : '#6b7280'
                }}>
                  {c.is_active ? 'Active' : 'Disabled'}
                </span>
              </div>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  onClick={() => copyCode(c.code)}
                  style={{
                    padding: '6px 12px',
                    background: 'white',
                    border: '1px solid #d1d5db',
                    borderRadius: '6px',
                    cursor: 'pointer',
                    fontSize: '12px'
                  }}
                >
                  Copy
                </button>
                {c.is_active && (
                  <button
                    onClick={() => disableCode(c.code)}
                    style={{
                      padding: '6px 12px',
                      background: '#fee2e2',
                      border: '1px solid #fecaca',
                      borderRadius: '6px',
                      cursor: 'pointer',
                      fontSize: '12px',
                      color: '#dc2626'
                    }}
                  >
                    Disable
                  </button>
                )}
              </div>
            </div>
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
        const response = await fetch(`${API_URL}/api/professional/clients`, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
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

  if (loading) {
    return <Card title="👥 Your Clients"><p>Loading...</p></Card>;
  }

  return (
    <Card title="👥 Your Clients">
      {clients.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '20px', color: 'var(--text-secondary)' }}>
          <p>No clients linked yet.</p>
          <p style={{ fontSize: '13px', marginTop: '8px' }}>
            Share your invite code with clients during their signup to link them to your account.
          </p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {clients.map((client) => (
            <div 
              key={client.client_user_id}
              data-testid={`client-${client.client_user_id}`}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '14px 16px',
                background: 'white',
                borderRadius: '8px',
                border: '1px solid #e5e7eb'
              }}
            >
              <div>
                <div style={{ fontWeight: '500', color: 'var(--text-primary)' }}>
                  {client.name || 'Unnamed Client'}
                </div>
                <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                  {client.email}
                </div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>
                  {client.days_logged_last_7 > 0 
                    ? `${client.days_logged_last_7} days logged (last 7 days)`
                    : 'No recent activity'}
                  {client.last_log_date && ` • Last: ${client.last_log_date}`}
                </div>
              </div>
              <button
                data-testid={`view-client-${client.client_user_id}`}
                onClick={() => onViewClient(client)}
                style={{
                  padding: '8px 16px',
                  background: 'var(--brand-primary)',
                  color: 'white',
                  border: 'none',
                  borderRadius: '6px',
                  cursor: 'pointer',
                  fontSize: '13px',
                  fontWeight: '500'
                }}
              >
                View
              </button>
            </div>
          ))}
        </div>
      )}
      <div style={{ marginTop: '16px', fontSize: '13px', color: 'var(--text-secondary)' }}>
        Total: {clients.length} client{clients.length !== 1 ? 's' : ''}
      </div>
    </Card>
  );
};

// Client Detail View (Read-Only)
const ClientDetailView = ({ token, client, onBack }) => {
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().split('T')[0]);
  const [diaryData, setDiaryData] = useState(null);
  const [loadingDiary, setLoadingDiary] = useState(false);

  useEffect(() => {
    const loadDetail = async () => {
      try {
        const response = await fetch(`${API_URL}/api/professional/clients/${client.client_user_id}`, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (response.ok) {
          const data = await response.json();
          setDetail(data);
        } else {
          toast.error('Failed to load client details');
        }
      } catch (err) {
        console.error('Error loading client detail:', err);
        toast.error('Error loading client');
      } finally {
        setLoading(false);
      }
    };
    loadDetail();
  }, [token, client.client_user_id]);

  const loadDiary = async (date) => {
    setLoadingDiary(true);
    try {
      const response = await fetch(`${API_URL}/api/professional/clients/${client.client_user_id}/diary/${date}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (response.ok) {
        const data = await response.json();
        setDiaryData(data);
      }
    } catch (err) {
      console.error('Error loading diary:', err);
    } finally {
      setLoadingDiary(false);
    }
  };

  useEffect(() => {
    if (selectedDate) {
      loadDiary(selectedDate);
    }
  }, [selectedDate]);

  if (loading) {
    return (
      <div style={{ padding: '20px' }}>
        <button onClick={onBack} style={{ marginBottom: '16px', cursor: 'pointer' }}>← Back</button>
        <p>Loading client details...</p>
      </div>
    );
  }

  if (!detail) {
    return (
      <div style={{ padding: '20px' }}>
        <button onClick={onBack} style={{ marginBottom: '16px', cursor: 'pointer' }}>← Back</button>
        <p>Client not found</p>
      </div>
    );
  }

  const unitsSystem = detail.profile?.units_system || 'metric';
  const formatWeight = (kg) => {
    if (!kg) return 'N/A';
    if (unitsSystem === 'imperial') {
      return `${(kg * 2.20462).toFixed(1)} lbs`;
    }
    return `${kg} kg`;
  };

  return (
    <div style={{ padding: '20px', maxWidth: '800px', margin: '0 auto' }}>
      {/* Header */}
      <div style={{ marginBottom: '24px' }}>
        <button 
          onClick={onBack}
          style={{
            padding: '8px 16px',
            background: 'transparent',
            border: '1px solid #d1d5db',
            borderRadius: '6px',
            cursor: 'pointer',
            marginBottom: '16px'
          }}
        >
          ← Back to Clients
        </button>
        
        <div style={{ 
          background: 'linear-gradient(135deg, #4f46e5 0%, #7c3aed 100%)',
          padding: '24px',
          borderRadius: '12px',
          color: 'white'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
            <span style={{ fontSize: '12px', background: 'rgba(255,255,255,0.2)', padding: '2px 8px', borderRadius: '4px' }}>
              READ-ONLY VIEW
            </span>
          </div>
          <h2 style={{ fontSize: '24px', fontWeight: '600', marginBottom: '4px' }}>
            {detail.name || 'Unnamed Client'}
          </h2>
          <p style={{ opacity: 0.9, fontSize: '14px' }}>{detail.email}</p>
        </div>
      </div>

      {/* Profile Summary */}
      <Card title="📋 Profile Summary">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '16px' }}>
          <div>
            <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Weight</div>
            <div style={{ fontSize: '16px', fontWeight: '500' }}>
              {formatWeight(detail.latest_weight?.weight_kg || detail.profile?.weight)}
            </div>
          </div>
          <div>
            <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Height</div>
            <div style={{ fontSize: '16px', fontWeight: '500' }}>
              {detail.profile?.height ? `${detail.profile.height} cm` : 'N/A'}
            </div>
          </div>
          <div>
            <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Goal</div>
            <div style={{ fontSize: '16px', fontWeight: '500', textTransform: 'capitalize' }}>
              {detail.profile?.goal || 'N/A'}
            </div>
          </div>
          <div>
            <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Days Logged (7d)</div>
            <div style={{ fontSize: '16px', fontWeight: '500' }}>
              {detail.days_logged_last_7} / 7
            </div>
          </div>
        </div>
      </Card>

      {/* 7-Day Summary */}
      <Card title="📊 Last 7 Days">
        {Object.keys(detail.daily_totals || {}).length === 0 ? (
          <p style={{ color: 'var(--text-secondary)' }}>No data logged in the last 7 days.</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '14px' }}>
              <thead>
                <tr style={{ borderBottom: '2px solid #e5e7eb' }}>
                  <th style={{ textAlign: 'left', padding: '8px', fontWeight: '500' }}>Date</th>
                  <th style={{ textAlign: 'right', padding: '8px', fontWeight: '500' }}>Calories</th>
                  <th style={{ textAlign: 'right', padding: '8px', fontWeight: '500' }}>Protein</th>
                  <th style={{ textAlign: 'right', padding: '8px', fontWeight: '500' }}>Carbs</th>
                  <th style={{ textAlign: 'right', padding: '8px', fontWeight: '500' }}>Fat</th>
                  <th style={{ textAlign: 'right', padding: '8px', fontWeight: '500' }}>Water</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(detail.daily_totals)
                  .sort((a, b) => b[0].localeCompare(a[0]))
                  .map(([date, totals]) => (
                    <tr 
                      key={date} 
                      style={{ borderBottom: '1px solid #f3f4f6', cursor: 'pointer' }}
                      onClick={() => setSelectedDate(date)}
                    >
                      <td style={{ padding: '8px', color: selectedDate === date ? 'var(--brand-primary)' : 'inherit' }}>
                        {date}
                      </td>
                      <td style={{ textAlign: 'right', padding: '8px' }}>{Math.round(totals.calories)}</td>
                      <td style={{ textAlign: 'right', padding: '8px' }}>{Math.round(totals.protein)}g</td>
                      <td style={{ textAlign: 'right', padding: '8px' }}>{Math.round(totals.carbs)}g</td>
                      <td style={{ textAlign: 'right', padding: '8px' }}>{Math.round(totals.fats)}g</td>
                      <td style={{ textAlign: 'right', padding: '8px' }}>
                        {detail.water_by_date?.[date] ? `${detail.water_by_date[date]} ml` : '-'}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Daily Diary View */}
      <Card title={`📅 Diary: ${selectedDate}`}>
        <div style={{ marginBottom: '12px' }}>
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            style={{
              padding: '8px 12px',
              borderRadius: '6px',
              border: '1px solid #d1d5db',
              fontSize: '14px'
            }}
          />
        </div>

        {loadingDiary ? (
          <p>Loading diary...</p>
        ) : diaryData ? (
          <>
            {/* Daily Totals */}
            <div style={{ 
              display: 'grid', 
              gridTemplateColumns: 'repeat(4, 1fr)', 
              gap: '12px',
              marginBottom: '16px',
              padding: '12px',
              background: '#f9fafb',
              borderRadius: '8px'
            }}>
              <div style={{ textAlign: 'center' }}>
                <div style={{ fontSize: '20px', fontWeight: '600', color: '#f59e0b' }}>
                  {Math.round(diaryData.totals?.calories || 0)}
                </div>
                <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Calories</div>
              </div>
              <div style={{ textAlign: 'center' }}>
                <div style={{ fontSize: '20px', fontWeight: '600', color: '#ef4444' }}>
                  {Math.round(diaryData.totals?.protein || 0)}g
                </div>
                <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Protein</div>
              </div>
              <div style={{ textAlign: 'center' }}>
                <div style={{ fontSize: '20px', fontWeight: '600', color: '#3b82f6' }}>
                  {Math.round(diaryData.totals?.carbs || 0)}g
                </div>
                <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Carbs</div>
              </div>
              <div style={{ textAlign: 'center' }}>
                <div style={{ fontSize: '20px', fontWeight: '600', color: '#8b5cf6' }}>
                  {Math.round(diaryData.totals?.fats || 0)}g
                </div>
                <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Fat</div>
              </div>
            </div>

            {/* Entries */}
            {diaryData.entries?.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {diaryData.entries.map((entry, idx) => (
                  <div 
                    key={idx}
                    style={{
                      padding: '12px',
                      background: 'white',
                      border: '1px solid #e5e7eb',
                      borderRadius: '8px'
                    }}
                  >
                    <div style={{ fontWeight: '500', marginBottom: '4px' }}>
                      {entry.food_name}
                    </div>
                    <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                      {entry.grams || entry.serving_amount}g • {entry.meal_type || 'meal'} • 
                      {Math.round(entry.calories || 0)} kcal
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p style={{ color: 'var(--text-secondary)', fontSize: '14px' }}>
                No food entries for this date.
              </p>
            )}

            {/* Water */}
            <div style={{ marginTop: '16px', padding: '12px', background: '#f0f9ff', borderRadius: '8px' }}>
              <span style={{ fontWeight: '500' }}>💧 Water: </span>
              {diaryData.water_ml || 0} ml
            </div>
          </>
        ) : (
          <p style={{ color: 'var(--text-secondary)' }}>Select a date to view diary.</p>
        )}
      </Card>
    </div>
  );
};

// Main Professional Dashboard
function ProfessionalDashboard({ token, user, setCurrentView }) {
  const [viewingClient, setViewingClient] = useState(null);

  // Ensure only Professional users can access
  if (user?.plan !== 'professional') {
    return (
      <div style={{ padding: '40px', textAlign: 'center' }}>
        <h2 style={{ color: 'var(--text-primary)', marginBottom: '16px' }}>Professional Plan Required</h2>
        <p style={{ color: 'var(--text-secondary)', marginBottom: '24px' }}>
          The Professional Dashboard is only available for Professional plan subscribers.
        </p>
        <button
          onClick={() => setCurrentView('pricing')}
          style={{
            padding: '12px 24px',
            background: 'var(--brand-primary)',
            color: 'white',
            border: 'none',
            borderRadius: '8px',
            cursor: 'pointer',
            fontWeight: '500'
          }}
        >
          Upgrade to Professional
        </button>
      </div>
    );
  }

  if (viewingClient) {
    return (
      <ClientDetailView 
        token={token} 
        client={viewingClient} 
        onBack={() => setViewingClient(null)} 
      />
    );
  }

  return (
    <div style={{ padding: '20px', maxWidth: '800px', margin: '0 auto' }}>
      <h1 style={{ 
        fontSize: '24px', 
        fontWeight: '600', 
        marginBottom: '8px',
        color: 'var(--text-primary)'
      }}>
        Professional Dashboard
      </h1>
      <p style={{ 
        fontSize: '14px', 
        color: 'var(--text-secondary)',
        marginBottom: '24px'
      }}>
        Manage your invite codes and view client data.
      </p>

      <InviteCodesSection token={token} />
      <ClientsSection token={token} onViewClient={setViewingClient} />
    </div>
  );
}

export default ProfessionalDashboard;
