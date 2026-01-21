import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { toast } from './Toast';
import { 
  getStoredTheme, 
  onThemeChange, 
  resolveTheme, 
  subscribeToSystemThemeChanges 
} from './utils/themeUtils';

const API_URL = process.env.REACT_APP_BACKEND_URL;

// Unified cooldown duration for all exports (PDF + CSV)
const EXPORT_COOLDOWN_SECONDS = 30;

// === CLIENT STATUS HELPERS (Visual Only - No DB Storage) ===

/**
 * Calculate client status based on last activity date
 * @param {string|null} lastLogDate - ISO date string (YYYY-MM-DD)
 * @returns {{ status: string, color: string, bgColor: string }}
 */
const getClientStatus = (lastLogDate) => {
  if (!lastLogDate) {
    return { status: 'Inactive', color: '#6b7280', bgColor: '#f3f4f6' };
  }
  
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const lastDate = new Date(lastLogDate);
  lastDate.setHours(0, 0, 0, 0);
  const diffDays = Math.floor((today - lastDate) / (1000 * 60 * 60 * 24));
  
  if (diffDays <= 3) {
    return { status: 'Active', color: '#059669', bgColor: '#d1fae5' };
  } else if (diffDays <= 7) {
    return { status: 'At risk', color: '#d97706', bgColor: '#fef3c7' };
  } else {
    return { status: 'Inactive', color: '#6b7280', bgColor: '#f3f4f6' };
  }
};

/**
 * Get human-readable last activity label
 * @param {string|null} lastLogDate - ISO date string (YYYY-MM-DD)
 * @returns {string}
 */
const getLastActivityLabel = (lastLogDate) => {
  if (!lastLogDate) return '—';
  
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const lastDate = new Date(lastLogDate);
  lastDate.setHours(0, 0, 0, 0);
  const diffDays = Math.floor((today - lastDate) / (1000 * 60 * 60 * 24));
  
  if (diffDays === 0) return 'Active today';
  if (diffDays === 1) return '1 day ago';
  if (diffDays <= 7) return `${diffDays} days ago`;
  return '7+ days';
};

/**
 * Calculate trend arrow based on recent calorie data
 * @param {Object} dailyTotals - Object with date keys and calorie values
 * @returns {{ arrow: string, color: string }}
 */
const getCalorieTrend = (dailyTotals) => {
  if (!dailyTotals || typeof dailyTotals !== 'object') {
    return { arrow: '→', color: '#6b7280' };
  }
  
  const dates = Object.keys(dailyTotals).sort().slice(-7);
  if (dates.length < 2) return { arrow: '→', color: '#6b7280' };
  
  // Split into first half and second half
  const midpoint = Math.floor(dates.length / 2);
  const firstHalf = dates.slice(0, midpoint);
  const secondHalf = dates.slice(midpoint);
  
  const avgFirst = firstHalf.reduce((sum, d) => sum + (dailyTotals[d]?.calories || 0), 0) / (firstHalf.length || 1);
  const avgSecond = secondHalf.reduce((sum, d) => sum + (dailyTotals[d]?.calories || 0), 0) / (secondHalf.length || 1);
  
  const diff = avgSecond - avgFirst;
  const threshold = avgFirst * 0.1; // 10% change threshold
  
  if (diff > threshold) return { arrow: '↑', color: '#059669' };
  if (diff < -threshold) return { arrow: '↓', color: '#dc2626' };
  return { arrow: '→', color: '#6b7280' };
};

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
    setLoading(true);
    try {
      const response = await fetch(`${API_URL}/api/professional/invite-codes?limit=5&skip=0`, {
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

  const createBulkCodes = async (count) => {
    setCreating(true);
    try {
      const response = await fetch(`${API_URL}/api/professional/invite-codes/bulk`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ count })
      });
      if (response.ok) {
        const data = await response.json();
        toast.success(`${data.count} codes created`);
        loadCodes();
      } else {
        toast.error('Failed to create codes');
      }
    } catch (err) {
      toast.error('Error creating codes');
    } finally {
      setCreating(false);
    }
  };

  const copyCode = (code) => {
    navigator.clipboard.writeText(code);
    toast.success('Copied');
  };

  const copyAllAvailableCodes = () => {
    const availableCodes = codes.filter(c => c.is_active && !c.is_used && !c.is_expired).map(c => c.code);
    if (availableCodes.length === 0) {
      toast.error('No available codes to copy');
      return;
    }
    navigator.clipboard.writeText(availableCodes.join('\n'));
    toast.success(`Copied ${availableCodes.length} code${availableCodes.length > 1 ? 's' : ''}`);
  };

  // Format date for display
  const formatDate = (dateStr) => {
    if (!dateStr) return '';
    const date = new Date(dateStr);
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  };

  if (loading) return <Card title="🔑 Invite Codes"><p>Loading...</p></Card>;

  // Helper to determine code status
  const getCodeStatus = (c) => {
    if (c.is_used) return { label: 'Used', bg: '#fef3c7', color: '#92400e', border: '#fcd34d', icon: '✓' };
    if (c.is_expired) return { label: 'Expired', bg: '#fee2e2', color: '#991b1b', border: '#fecaca', icon: '⏱' };
    if (!c.is_active) return { label: 'Disabled', bg: '#e5e7eb', color: '#6b7280', border: '#d1d5db', icon: '✕' };
    return { label: 'Available', bg: '#dcfce7', color: '#166534', border: '#bbf7d0', icon: '●' };
  };

  // Count available codes (not used, not expired, active)
  const availableCount = codes.filter(c => c.is_active && !c.is_used && !c.is_expired).length;

  return (
    <Card title="🔑 Invite Codes">
      <p style={{ fontSize: '14px', color: 'var(--text-secondary)', marginBottom: '8px' }}>
        Share these codes with clients during signup to link them to your account.
      </p>
      <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '16px' }}>
        Each code can only be used once.
      </p>
      
      {/* Code Generation & Copy Actions */}
      <div style={{ display: 'flex', gap: '12px', marginBottom: '16px', flexWrap: 'wrap', alignItems: 'center' }}>
        <button onClick={() => createBulkCodes(5)} disabled={creating}
          style={{ padding: '10px 20px', background: 'var(--brand-primary)', color: 'white', border: 'none', borderRadius: '8px', cursor: creating ? 'wait' : 'pointer', fontWeight: '500' }}>
          {creating ? 'Generating...' : 'Generate 5 Codes'}
        </button>
        
        {availableCount > 0 && (
          <button onClick={copyAllAvailableCodes}
            style={{ padding: '8px 16px', background: 'var(--bg-card)', border: '1px solid #d1d5db', borderRadius: '6px', cursor: 'pointer', fontSize: '13px', color: 'var(--text-secondary)' }}>
            Copy available codes ({availableCount})
          </button>
        )}
      </div>

      {codes.length === 0 ? (
        <p style={{ color: 'var(--text-muted)', fontSize: '14px' }}>No invite codes yet.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {codes.map((c) => {
            const status = getCodeStatus(c);
            const isAvailable = c.is_active && !c.is_used && !c.is_expired;
            return (
            <div key={c.code} data-testid={`invite-code-${c.code}`}
              style={{ 
                padding: '14px 16px', 
                background: c.is_used ? '#fffbeb' : (c.is_expired ? '#fef2f2' : (c.is_active ? '#f0fdf4' : '#f3f4f6')), 
                borderRadius: '10px', 
                border: `1px solid ${status.border}` 
              }}>
              {/* Top row: Code + Status + Actions */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <code style={{ fontSize: '16px', fontWeight: '600', color: c.is_used ? '#92400e' : (c.is_expired ? '#991b1b' : (c.is_active ? '#166534' : '#9ca3af')), letterSpacing: '0.1em' }}>{c.code}</code>
                  <span style={{ 
                    fontSize: '11px', 
                    padding: '3px 10px', 
                    borderRadius: '12px', 
                    background: status.bg, 
                    color: status.color,
                    fontWeight: '500',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px'
                  }}>
                    <span style={{ fontSize: '10px' }}>{status.icon}</span> {status.label}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: '8px' }}>
                  {isAvailable && (
                    <button onClick={() => copyCode(c.code)} style={{ padding: '6px 12px', background: 'var(--bg-card)', border: '1px solid #d1d5db', borderRadius: '6px', cursor: 'pointer', fontSize: '12px' }}>Copy</button>
                  )}
                </div>
              </div>
              
              {/* Bottom row: Usage info (only for used codes) */}
              {c.is_used && (
                <div style={{ marginTop: '10px', paddingTop: '10px', borderTop: '1px solid #fcd34d', display: 'flex', gap: '16px', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{ fontSize: '12px', color: '#92400e' }}>👤</span>
                    <span style={{ fontSize: '13px', color: '#78350f', fontWeight: '500' }}>
                      {c.used_by_name || 'Client linked'}
                    </span>
                  </div>
                  {c.used_at && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <span style={{ fontSize: '12px', color: '#92400e' }}>📅</span>
                      <span style={{ fontSize: '12px', color: '#a16207' }}>
                        {formatDate(c.used_at)}
                      </span>
                    </div>
                  )}
                </div>
              )}
              
              {/* Expired state message */}
              {c.is_expired && !c.is_used && (
                <div style={{ marginTop: '8px', fontSize: '12px', color: '#991b1b', fontStyle: 'italic' }}>
                  This code has expired and can no longer be used.
                </div>
              )}
            </div>
            );
          })}
        </div>
      )}
    </Card>
  );
};

// Memoized Client Row component with checkbox for bulk selection
// Disconnect flow: Shows connection status badges
// Switch flow: Shows pending switch requests
const ClientRow = React.memo(({ client, onViewClient, isSelected, onToggleSelect, showCheckbox }) => {
  // Generate stable key with fallback
  const stableKey = client.client_user_id || `${client.email}-${client.linked_at || 'unknown'}`;
  
  if (!client.client_user_id && process.env.NODE_ENV === 'development') {
    console.warn('[ClientRow] Missing client_user_id, using fallback key:', stableKey);
  }
  
  // Calculate status and activity from existing data
  const clientStatus = getClientStatus(client.last_log_date);
  const lastActivity = getLastActivityLabel(client.last_log_date);
  const adherence = client.days_logged_last_7 || 0;
  
  // Disconnect/Switch flow: Connection status
  const connectionStatus = client.connection_status || 'connected';
  const isDisconnected = connectionStatus === 'disconnected';
  const hasDisconnectRequest = connectionStatus === 'disconnect_requested';
  const hasSwitchRequest = connectionStatus === 'switch_requested';
  
  return (
    <div 
      data-testid={`client-${stableKey}`}
      style={{ 
        display: 'flex', 
        justifyContent: 'space-between', 
        alignItems: 'center', 
        padding: '14px 16px', 
        background: isDisconnected ? '#f9fafb' : (isSelected ? '#eff6ff' : 'white'), 
        borderRadius: '8px', 
        border: isDisconnected ? '1px solid #e5e7eb' : (isSelected ? '1px solid #3b82f6' : '1px solid #e5e7eb'),
        opacity: isDisconnected ? 0.7 : 1,
        transition: 'background 0.15s, border 0.15s',
        // Prevent layout shift during filter
        contain: 'layout'
      }}
    >
      {/* Checkbox for bulk selection */}
      {showCheckbox && !isDisconnected && (
        <div style={{ marginRight: '12px', flexShrink: 0 }}>
          <input
            type="checkbox"
            checked={isSelected}
            onChange={() => onToggleSelect(client.client_user_id)}
            data-testid={`client-checkbox-${stableKey}`}
            style={{
              width: '18px',
              height: '18px',
              cursor: 'pointer',
              accentColor: '#3b82f6'
            }}
          />
        </div>
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        {/* Client name + Status badges */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <span style={{ fontWeight: '500', color: 'var(--text-primary)' }}>{client.name || 'Unnamed Client'}</span>
          
          {/* Disconnect flow: Connection status badge */}
          {hasDisconnectRequest && (
            <span 
              data-testid={`client-disconnect-request-${stableKey}`}
              style={{ 
                fontSize: '10px', 
                fontWeight: '600', 
                padding: '2px 6px', 
                borderRadius: '4px',
                background: '#fef3c7',
                color: '#d97706',
                textTransform: 'uppercase',
                letterSpacing: '0.3px'
              }}
            >
              ⏳ DISCONNECT REQUEST
            </span>
          )}
          
          {/* Switch flow: Pending switch badge */}
          {hasSwitchRequest && (
            <span 
              data-testid={`client-switch-request-${stableKey}`}
              style={{ 
                fontSize: '10px', 
                fontWeight: '600', 
                padding: '2px 6px', 
                borderRadius: '4px',
                background: '#ede9fe',
                color: '#7c3aed',
                textTransform: 'uppercase',
                letterSpacing: '0.3px'
              }}
            >
              🔄 SWITCH REQUEST
            </span>
          )}
          
          {isDisconnected && (
            <span 
              data-testid={`client-disconnected-${stableKey}`}
              style={{ 
                fontSize: '10px', 
                fontWeight: '600', 
                padding: '2px 6px', 
                borderRadius: '4px',
                background: 'var(--bg-section)',
                color: '#6b7280',
                textTransform: 'uppercase',
                letterSpacing: '0.3px'
              }}
            >
              PAST CLIENT
            </span>
          )}
          
          {!isDisconnected && !hasDisconnectRequest && (
            <span 
              data-testid={`client-status-${stableKey}`}
              style={{ 
                fontSize: '10px', 
                fontWeight: '600', 
                padding: '2px 6px', 
                borderRadius: '4px',
                background: clientStatus.bgColor,
                color: clientStatus.color,
                textTransform: 'uppercase',
                letterSpacing: '0.3px'
              }}
            >
              {clientStatus.status}
            </span>
          )}
        </div>
        <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>{client.email}</div>
        
        {/* Quick insights row */}
        <div style={{ 
          display: 'flex', 
          alignItems: 'center', 
          gap: '12px', 
          marginTop: '6px',
          fontSize: '11px',
          color: 'var(--text-muted)'
        }}>
          <span data-testid={`client-activity-${stableKey}`} style={{ display: 'flex', alignItems: 'center', gap: '3px' }}>
            <span style={{ opacity: 0.7 }}>📅</span>
            <span>{lastActivity}</span>
          </span>
          <span style={{ color: '#d1d5db' }}>•</span>
          <span data-testid={`client-adherence-${stableKey}`} style={{ display: 'flex', alignItems: 'center', gap: '3px' }}>
            <span style={{ opacity: 0.7 }}>📊</span>
            <span>{adherence}/7 days</span>
          </span>
        </div>
      </div>
      <button 
        data-testid={`view-client-${stableKey}`} 
        onClick={() => onViewClient(client)}
        style={{ 
          padding: '8px 16px', 
          background: isDisconnected ? '#9ca3af' : 'var(--brand-primary)', 
          color: 'white', 
          border: 'none', 
          borderRadius: '6px', 
          cursor: 'pointer', 
          fontSize: '13px', 
          fontWeight: '500',
          flexShrink: 0
        }}
      >
        View
      </button>
    </div>
  );
});

ClientRow.displayName = 'ClientRow';

// Filter chip component for status filtering
const FilterChip = React.memo(({ label, value, isActive, onClick, count }) => (
  <button
    data-testid={`filter-chip-${value}`}
    onClick={() => onClick(value)}
    style={{
      padding: '6px 12px',
      borderRadius: '16px',
      border: isActive ? '1px solid #3b82f6' : '1px solid #d1d5db',
      background: isActive ? '#eff6ff' : 'white',
      color: isActive ? '#1d4ed8' : '#6b7280',
      fontSize: '12px',
      fontWeight: '500',
      cursor: 'pointer',
      display: 'flex',
      alignItems: 'center',
      gap: '4px',
      transition: 'all 0.15s',
      whiteSpace: 'nowrap'
    }}
  >
    {label}
    {count !== undefined && (
      <span style={{
        background: isActive ? '#dbeafe' : '#f3f4f6',
        padding: '1px 6px',
        borderRadius: '10px',
        fontSize: '10px',
        fontWeight: '600'
      }}>
        {count}
      </span>
    )}
  </button>
));

FilterChip.displayName = 'FilterChip';

// Clients List Section - optimized with filters and bulk actions
const ClientsSection = ({ token, onViewClient }) => {
  const [activeClients, setActiveClients] = useState([]);
  const [pastClients, setPastClients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all'); // 'all', 'active', 'at_risk', 'inactive'
  const [selectedClients, setSelectedClients] = useState(new Set());
  const [bulkExporting, setBulkExporting] = useState(false);
  const [showBulkActions, setShowBulkActions] = useState(false);
  const [showPastClients, setShowPastClients] = useState(false);
  const searchInputRef = useRef(null);

  useEffect(() => {
    const loadClients = async () => {
      try {
        const response = await fetch(`${API_URL}/api/professional/clients`, { headers: { 'Authorization': `Bearer ${token}` } });
        if (response.ok) {
          const data = await response.json();
          setActiveClients(data.active_clients || data.clients || []);
          setPastClients(data.past_clients || []);
        }
      } catch (err) {
        console.error('Error loading clients:', err);
      } finally {
        setLoading(false);
      }
    };
    loadClients();
  }, [token]);
  
  // Combine clients for filtering (use active clients primarily)
  const clients = activeClients;

  // Debounce search query (200ms delay) - input value updates immediately, filtering is debounced
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery);
    }, 200);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Calculate status counts for filter chips (memoized)
  const statusCounts = useMemo(() => {
    const counts = { all: clients.length, active: 0, at_risk: 0, inactive: 0, pending: 0 };
    clients.forEach(client => {
      // Count pending requests (disconnect or switch)
      if (client.connection_status === 'disconnect_requested' || client.connection_status === 'switch_requested') {
        counts.pending++;
      }
      const status = getClientStatus(client.last_log_date).status.toLowerCase().replace(' ', '_');
      if (status === 'active') counts.active++;
      else if (status === 'at_risk') counts.at_risk++;
      else counts.inactive++;
    });
    return counts;
  }, [clients]);

  // Filter clients based on debounced search query AND status filter (memoized)
  const filteredClients = useMemo(() => {
    let result = clients;
    
    // Apply status filter first
    if (statusFilter !== 'all') {
      if (statusFilter === 'pending') {
        // Show clients with pending disconnect or switch requests
        result = result.filter(client => 
          client.connection_status === 'disconnect_requested' || 
          client.connection_status === 'switch_requested'
        );
      } else {
        result = result.filter(client => {
          const status = getClientStatus(client.last_log_date).status.toLowerCase().replace(' ', '_');
          return status === statusFilter;
        });
      }
    }
    
    // Then apply search filter
    if (debouncedSearch.trim()) {
      const query = debouncedSearch.toLowerCase();
      result = result.filter(client => {
        const name = (client.name || '').toLowerCase();
        const email = (client.email || '').toLowerCase();
        return name.includes(query) || email.includes(query);
      });
    }
    
    return result;
  }, [clients, debouncedSearch, statusFilter]);

  // Stable callback ref - never changes
  const handleSearchChange = useCallback((e) => {
    setSearchQuery(e.target.value);
  }, []);

  // Memoize onViewClient wrapper to prevent ClientRow rerenders
  const handleViewClient = useCallback((client) => {
    onViewClient(client);
  }, [onViewClient]);

  // Toggle client selection for bulk actions
  const handleToggleSelect = useCallback((clientId) => {
    setSelectedClients(prev => {
      const next = new Set(prev);
      if (next.has(clientId)) {
        next.delete(clientId);
      } else {
        next.add(clientId);
      }
      return next;
    });
  }, []);

  // Select/deselect all filtered clients
  const handleSelectAll = useCallback(() => {
    const filteredIds = filteredClients.map(c => c.client_user_id).filter(Boolean);
    const allSelected = filteredIds.every(id => selectedClients.has(id));
    
    if (allSelected) {
      // Deselect all
      setSelectedClients(new Set());
    } else {
      // Select all filtered
      setSelectedClients(new Set(filteredIds));
    }
  }, [filteredClients, selectedClients]);

  // Bulk export handler
  const handleBulkExport = useCallback(async (format) => {
    if (selectedClients.size === 0) {
      toast.error('No clients selected');
      return;
    }
    
    setBulkExporting(true);
    setShowBulkActions(false);
    
    const clientIds = Array.from(selectedClients);
    let successCount = 0;
    let failCount = 0;
    
    toast.info(`Exporting ${format.toUpperCase()} for ${clientIds.length} client(s)...`);
    
    for (const clientId of clientIds) {
      try {
        const endpoint = format === 'pdf' 
          ? `${API_URL}/api/export/pdf?type=weekly&clientId=${clientId}`
          : `${API_URL}/api/export/csv?range=week&clientId=${clientId}`;
        
        const response = await fetch(endpoint, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        
        if (response.ok) {
          const blob = await response.blob();
          const client = clients.find(c => c.client_user_id === clientId);
          const clientName = (client?.name || 'client').replace(/\s+/g, '_');
          const filename = `${clientName}_weekly.${format}`;
          
          // Trigger download
          const url = window.URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = filename;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          window.URL.revokeObjectURL(url);
          
          successCount++;
        } else {
          failCount++;
        }
      } catch (err) {
        console.error(`Export failed for client ${clientId}:`, err);
        failCount++;
      }
      
      // Small delay between exports to respect rate limits
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    
    setBulkExporting(false);
    
    if (successCount > 0 && failCount === 0) {
      toast.success(`Exported ${successCount} ${format.toUpperCase()} file(s)`);
    } else if (successCount > 0 && failCount > 0) {
      toast.warning(`Exported ${successCount}, failed ${failCount}`);
    } else {
      toast.error('Export failed for all clients');
    }
    
    setSelectedClients(new Set());
  }, [selectedClients, token, clients]);

  // Check if all filtered clients are selected
  const allFilteredSelected = useMemo(() => {
    const filteredIds = filteredClients.map(c => c.client_user_id).filter(Boolean);
    return filteredIds.length > 0 && filteredIds.every(id => selectedClients.has(id));
  }, [filteredClients, selectedClients]);

  if (loading) {
    return (
      <Card title="👥 Your Clients">
        <div style={{ minHeight: '200px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <p>Loading...</p>
        </div>
      </Card>
    );
  }

  return (
    <>
    <Card title="👥 Active Clients">
      {/* Search Input Container - ALWAYS rendered, stable structure */}
      <div style={{ 
        marginBottom: '12px', 
        minHeight: '44px',
        // Prevent this container from causing layout shifts
        contain: 'layout style'
      }}>
        <input
          ref={searchInputRef}
          type="text"
          placeholder="Search clients (name or email)"
          value={searchQuery}
          onChange={handleSearchChange}
          disabled={clients.length === 0}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck="false"
          data-testid="client-search-input"
          style={{
            width: '100%',
            padding: '10px 14px',
            border: '1px solid #d1d5db',
            borderRadius: '8px',
            fontSize: '16px', // 16px prevents iOS zoom on focus
            outline: 'none',
            boxSizing: 'border-box',
            opacity: clients.length === 0 ? 0.5 : 1,
            WebkitAppearance: 'none',
            appearance: 'none'
          }}
        />
      </div>

      {/* Filter Chips Row */}
      {clients.length > 0 && (
        <div style={{ 
          display: 'flex', 
          gap: '8px', 
          marginBottom: '12px',
          flexWrap: 'wrap',
          alignItems: 'center'
        }}>
          <FilterChip 
            label="All" 
            value="all" 
            isActive={statusFilter === 'all'} 
            onClick={setStatusFilter}
            count={statusCounts.all}
          />
          <FilterChip 
            label="Active" 
            value="active" 
            isActive={statusFilter === 'active'} 
            onClick={setStatusFilter}
            count={statusCounts.active}
          />
          <FilterChip 
            label="At Risk" 
            value="at_risk" 
            isActive={statusFilter === 'at_risk'} 
            onClick={setStatusFilter}
            count={statusCounts.at_risk}
          />
          <FilterChip 
            label="Inactive" 
            value="inactive" 
            isActive={statusFilter === 'inactive'} 
            onClick={setStatusFilter}
            count={statusCounts.inactive}
          />
          {statusCounts.pending > 0 && (
            <FilterChip 
              label="⚠️ Pending" 
              value="pending" 
              isActive={statusFilter === 'pending'} 
              onClick={setStatusFilter}
              count={statusCounts.pending}
            />
          )}
        </div>
      )}

      {/* Bulk Actions Bar - shown when clients exist */}
      {clients.length > 0 && (
        <div style={{ 
          display: 'flex', 
          alignItems: 'center', 
          justifyContent: 'space-between',
          marginBottom: '12px',
          padding: '8px 12px',
          background: selectedClients.size > 0 ? '#eff6ff' : '#f9fafb',
          borderRadius: '8px',
          border: selectedClients.size > 0 ? '1px solid #bfdbfe' : '1px solid #e5e7eb',
          transition: 'all 0.15s'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            {/* Select All Checkbox */}
            <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '13px' }}>
              <input
                type="checkbox"
                checked={allFilteredSelected}
                onChange={handleSelectAll}
                disabled={filteredClients.length === 0}
                data-testid="select-all-checkbox"
                style={{ width: '16px', height: '16px', cursor: 'pointer', accentColor: '#3b82f6' }}
              />
              <span style={{ color: '#374151' }}>
                {selectedClients.size > 0 
                  ? `${selectedClients.size} selected` 
                  : 'Select all'}
              </span>
            </label>
          </div>
          
          {/* Bulk Actions Dropdown */}
          <div style={{ position: 'relative' }}>
            <button
              onClick={() => setShowBulkActions(!showBulkActions)}
              disabled={selectedClients.size === 0 || bulkExporting}
              data-testid="bulk-actions-btn"
              style={{
                padding: '6px 12px',
                background: selectedClients.size > 0 ? '#3b82f6' : '#e5e7eb',
                color: selectedClients.size > 0 ? 'white' : '#9ca3af',
                border: 'none',
                borderRadius: '6px',
                fontSize: '12px',
                fontWeight: '500',
                cursor: selectedClients.size > 0 ? 'pointer' : 'not-allowed',
                display: 'flex',
                alignItems: 'center',
                gap: '4px'
              }}
            >
              {bulkExporting ? 'Exporting...' : 'Bulk Actions ▾'}
            </button>
            
            {/* Dropdown Menu */}
            {showBulkActions && selectedClients.size > 0 && (
              <div style={{
                position: 'absolute',
                top: '100%',
                right: 0,
                marginTop: '4px',
                background: 'var(--bg-card)',
                border: '1px solid #e5e7eb',
                borderRadius: '8px',
                boxShadow: '0 4px 12px rgba(0,0,0,0.1)',
                zIndex: 100,
                minWidth: '160px',
                overflow: 'hidden'
              }}>
                <button
                  onClick={() => handleBulkExport('pdf')}
                  data-testid="bulk-export-pdf"
                  style={{
                    width: '100%',
                    padding: '10px 14px',
                    background: 'transparent',
                    border: 'none',
                    textAlign: 'left',
                    fontSize: '13px',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    color: '#374151'
                  }}
                  onMouseEnter={(e) => e.target.style.background = '#f3f4f6'}
                  onMouseLeave={(e) => e.target.style.background = 'transparent'}
                >
                  📄 Export PDF
                </button>
                <button
                  onClick={() => handleBulkExport('csv')}
                  data-testid="bulk-export-csv"
                  style={{
                    width: '100%',
                    padding: '10px 14px',
                    background: 'transparent',
                    border: 'none',
                    textAlign: 'left',
                    fontSize: '13px',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    color: '#374151'
                  }}
                  onMouseEnter={(e) => e.target.style.background = '#f3f4f6'}
                  onMouseLeave={(e) => e.target.style.background = 'transparent'}
                >
                  📊 Export CSV
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Client list - fixed height scrolling container to prevent page-level scroll jumps */}
      <div style={{ 
        minHeight: '150px',
        maxHeight: '60vh',
        overflowY: 'auto',
        overflowX: 'hidden',
        WebkitOverflowScrolling: 'touch',
        // Contain scroll and paint to this element
        contain: 'strict',
        // Stable container even when content changes
        position: 'relative'
      }}>
        {clients.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '20px', color: 'var(--text-secondary)' }}>
            <p>No clients linked yet.</p>
            <p style={{ fontSize: '13px', marginTop: '8px' }}>Share your invite code with clients during their signup.</p>
          </div>
        ) : filteredClients.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '20px', color: 'var(--text-muted)', minHeight: '100px' }}>
            <p>No clients found {statusFilter !== 'all' ? `with "${statusFilter.replace('_', ' ')}" status` : ''} {debouncedSearch ? `matching "${debouncedSearch}"` : ''}</p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {filteredClients.map((client) => (
              <ClientRow 
                key={client.client_user_id || `${client.email}-${client.linked_at || 'unknown'}`}
                client={client} 
                onViewClient={handleViewClient}
                isSelected={selectedClients.has(client.client_user_id)}
                onToggleSelect={handleToggleSelect}
                showCheckbox={true}
              />
            ))}
          </div>
        )}
      </div>
      
      {/* Footer - stable height */}
      <div style={{ 
        marginTop: '16px', 
        fontSize: '13px', 
        color: 'var(--text-secondary)',
        minHeight: '20px',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center'
      }}>
        <span>
          {statusFilter !== 'all' || debouncedSearch 
            ? `Showing ${filteredClients.length} of ${clients.length} client${clients.length !== 1 ? 's' : ''}` 
            : `Total: ${clients.length} client${clients.length !== 1 ? 's' : ''}`
          }
        </span>
        {selectedClients.size > 0 && (
          <button
            onClick={() => setSelectedClients(new Set())}
            style={{
              background: 'transparent',
              border: 'none',
              color: '#6b7280',
              fontSize: '12px',
              cursor: 'pointer',
              textDecoration: 'underline'
            }}
          >
            Clear selection
          </button>
        )}
      </div>
    </Card>
    
    {/* Past Clients Section */}
    {pastClients.length > 0 && (
      <Card title={`📋 Past Clients (${pastClients.length})`} style={{ marginTop: '16px' }}>
        <button
          onClick={() => setShowPastClients(!showPastClients)}
          data-testid="toggle-past-clients"
          style={{
            width: '100%',
            padding: '12px',
            background: showPastClients ? '#f3f4f6' : 'white',
            border: '1px solid #e5e7eb',
            borderRadius: '8px',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: '14px',
            color: '#6b7280'
          }}
        >
          <span>{showPastClients ? 'Hide' : 'Show'} past clients</span>
          <span>{showPastClients ? '▲' : '▼'}</span>
        </button>
        
        {showPastClients && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '12px' }}>
            {pastClients.map(client => (
              <div 
                key={client.client_user_id}
                data-testid={`past-client-${client.client_user_id}`}
                style={{ 
                  display: 'flex', 
                  justifyContent: 'space-between', 
                  alignItems: 'center', 
                  padding: '12px 16px', 
                  background: 'var(--bg-section)', 
                  borderRadius: '8px', 
                  border: '1px solid #e5e7eb',
                  opacity: 0.85
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ fontWeight: '500', color: '#6b7280' }}>{client.name || 'Unnamed Client'}</span>
                    <span style={{ 
                      fontSize: '10px', 
                      fontWeight: '600', 
                      padding: '2px 6px', 
                      borderRadius: '4px',
                      background: '#e5e7eb',
                      color: '#6b7280',
                      textTransform: 'uppercase'
                    }}>
                      PAST CLIENT
                    </span>
                    {client.ended_reason === 'switched' && (
                      <span style={{ fontSize: '11px', color: '#9ca3af' }}>• Switched</span>
                    )}
                  </div>
                  <div style={{ fontSize: '12px', color: '#9ca3af', marginTop: '2px' }}>
                    {client.connected_at && `From ${new Date(client.connected_at).toLocaleDateString()}`}
                    {client.ended_at && ` to ${new Date(client.ended_at).toLocaleDateString()}`}
                  </div>
                </div>
                <button
                  onClick={() => onViewClient({ ...client, is_past_client: true, link_status: 'past' })}
                  data-testid={`view-past-client-${client.client_user_id}`}
                  style={{
                    padding: '6px 12px',
                    background: 'var(--bg-card)',
                    color: '#6b7280',
                    border: '1px solid #d1d5db',
                    borderRadius: '6px',
                    fontSize: '12px',
                    cursor: 'pointer'
                  }}
                >
                  View History
                </button>
              </div>
            ))}
          </div>
        )}
      </Card>
    )}
    </>
  );
};

// Professional Note Tab - Professional writes notes for clients, clients read them
// SECURITY: Professional can only access notes for clients linked to them
// Daily Professional Note Tab - Visible to client, with edit window and archive
const CoachNoteTab = ({ token, clientId, isDisabled = false }) => {
  const today = new Date().toISOString().split('T')[0];
  const [noteDate, setNoteDate] = useState(today);
  const [noteText, setNoteText] = useState('');
  const [originalText, setOriginalText] = useState('');
  const [noteId, setNoteId] = useState(null);
  const [canEdit, setCanEdit] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [showArchiveModal, setShowArchiveModal] = useState(false);
  
  // Load note for selected date
  useEffect(() => {
    const loadNote = async () => {
      setLoading(true);
      try {
        const response = await fetch(
          `${API_URL}/api/professional/clients/${clientId}/note?date=${noteDate}`,
          { headers: { 'Authorization': `Bearer ${token}` } }
        );
        if (response.ok) {
          const data = await response.json();
          setNoteText(data.text || '');
          setOriginalText(data.text || '');
          setNoteId(data.note_id || null);
          setCanEdit(data.can_edit || false);
        } else {
          setNoteText('');
          setOriginalText('');
          setNoteId(null);
          setCanEdit(true); // Can create new
        }
      } catch (err) {
        console.error('Error loading note:', err);
        toast.error('Failed to load note');
      } finally {
        setLoading(false);
      }
    };
    loadNote();
  }, [token, clientId, noteDate]);
  
  const handleSave = async () => {
    const trimmed = noteText.trim();
    if (!trimmed) {
      toast.error('Note cannot be empty');
      return;
    }
    if (trimmed.length > 500) {
      toast.error('Note cannot exceed 500 characters');
      return;
    }
    
    setSaving(true);
    try {
      const response = await fetch(
        `${API_URL}/api/professional/clients/${clientId}/note`,
        {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${token}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ date: noteDate, text: trimmed })
        }
      );
      if (response.ok) {
        const data = await response.json();
        toast.success('Note saved');
        setOriginalText(trimmed);
        setNoteId(data.note_id);
        setCanEdit(data.can_edit);
      } else {
        const error = await response.json();
        toast.error(error.detail || 'Failed to save note');
      }
    } catch (err) {
      console.error('Error saving note:', err);
      toast.error('Failed to save note');
    } finally {
      setSaving(false);
    }
  };
  
  const handleArchive = async () => {
    setArchiving(true);
    try {
      const response = await fetch(
        `${API_URL}/api/professional/clients/${clientId}/note/archive`,
        {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${token}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ date: noteDate })
        }
      );
      if (response.ok) {
        toast.success('Note archived');
        setNoteText('');
        setOriginalText('');
        setNoteId(null);
        setCanEdit(true);
        setShowArchiveModal(false);
      } else {
        const error = await response.json();
        toast.error(error.detail || 'Failed to archive note');
      }
    } catch (err) {
      console.error('Error archiving note:', err);
      toast.error('Failed to archive note');
    } finally {
      setArchiving(false);
    }
  };
  
  const hasChanges = noteText.trim() !== originalText;
  const charCount = noteText.length;
  const hasExistingNote = !!noteId && !!originalText;
  const isEditDisabled = isDisabled || (hasExistingNote && !canEdit);
  
  const inputStyle = {
    width: '100%',
    padding: '10px 12px',
    borderRadius: '8px',
    border: '1px solid var(--border-light, #e5e7eb)',
    background: 'var(--bg-card, #fff)',
    color: 'var(--text-primary)',
    fontSize: '14px',
    boxSizing: 'border-box'
  };
  
  const labelStyle = {
    display: 'block',
    fontSize: '13px',
    fontWeight: '500',
    color: 'var(--text-secondary)',
    marginBottom: '6px'
  };

  return (
    <Card title="📝 Daily Professional Note (visible to client)">
      <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '16px' }}>
        The client can see this note in their Today view.
      </p>
      
      {/* Date selector */}
      <div style={{ marginBottom: '16px' }}>
        <label style={labelStyle}>Date</label>
        <input
          type="date"
          value={noteDate}
          onChange={(e) => setNoteDate(e.target.value)}
          max={today}
          style={inputStyle}
          data-testid="coach-note-date"
        />
      </div>
      
      {/* Read-only banner for past clients */}
      {isDisabled && (
        <div style={{ 
          background: 'var(--bg-section)', 
          border: '1px solid #d1d5db', 
          borderRadius: '8px', 
          padding: '10px 14px', 
          marginBottom: '16px',
          fontSize: '13px',
          color: '#6b7280'
        }}>
          📋 Read-only — This client is disconnected
        </div>
      )}
      
      {/* Edit locked message - only for active clients */}
      {!isDisabled && hasExistingNote && !canEdit && (
        <div style={{ 
          background: '#fef3c7', 
          border: '1px solid #f59e0b', 
          borderRadius: '8px', 
          padding: '10px 14px', 
          marginBottom: '16px',
          fontSize: '13px',
          color: '#92400e'
        }}>
          ⏱️ Editing locked after 15 minutes
        </div>
      )}
      
      {/* Note textarea */}
      <div style={{ marginBottom: '16px', position: 'relative' }}>
        <label style={labelStyle}>Note ({charCount}/500)</label>
        {loading ? (
          <div style={{ 
            ...inputStyle, 
            minHeight: '120px', 
            display: 'flex', 
            alignItems: 'center', 
            justifyContent: 'center',
            color: 'var(--text-secondary)'
          }}>
            Loading...
          </div>
        ) : (
          <textarea
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            placeholder="Write a note for your client..."
            maxLength={500}
            disabled={isEditDisabled}
            style={{
              ...inputStyle,
              minHeight: '120px',
              resize: 'vertical',
              fontFamily: 'inherit',
              background: isEditDisabled ? '#f3f4f6' : 'var(--bg-card, #fff)',
              cursor: isEditDisabled ? 'not-allowed' : 'text'
            }}
            data-testid="coach-note-textarea"
          />
        )}
      </div>
      
      {/* Action buttons - hidden for past clients */}
      {!isDisabled && (
        <div style={{ display: 'flex', gap: '12px' }}>
          <button
            onClick={handleSave}
            disabled={saving || loading || !hasChanges || !noteText.trim() || isEditDisabled}
            style={{
              flex: 1,
              padding: '12px',
              background: (saving || loading || !hasChanges || !noteText.trim() || isEditDisabled) ? '#9ca3af' : '#10b981',
              color: 'white',
              border: 'none',
              borderRadius: '8px',
              fontSize: '14px',
              fontWeight: '500',
              cursor: (saving || loading || !hasChanges || !noteText.trim() || isEditDisabled) ? 'not-allowed' : 'pointer',
              opacity: (saving || loading || !hasChanges || !noteText.trim() || isEditDisabled) ? 0.6 : 1
            }}
            data-testid="coach-note-save-btn"
          >
            {saving ? 'Saving...' : canEdit && hasChanges ? 'Save Note (15 min window)' : hasChanges ? 'Save Note' : 'No Changes'}
          </button>
          
          {hasExistingNote && (
            <button
              onClick={() => setShowArchiveModal(true)}
              disabled={archiving || loading}
              style={{
                padding: '12px 20px',
                background: '#fee2e2',
                color: '#dc2626',
                border: '1px solid #fecaca',
                borderRadius: '8px',
                fontSize: '14px',
                fontWeight: '500',
                cursor: (archiving || loading) ? 'not-allowed' : 'pointer'
              }}
              data-testid="coach-note-archive-btn"
            >
              Archive
            </button>
          )}
        </div>
      )}
      
      {/* Archive Confirmation Modal */}
      {showArchiveModal && (
        <div style={{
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
        }}>
          <div style={{
            background: 'var(--bg-card)',
            borderRadius: '12px',
            padding: '24px',
            maxWidth: '400px',
            width: '90%'
          }}>
            <h3 style={{ margin: '0 0 16px 0', fontSize: '18px' }}>Archive Note?</h3>
            <p style={{ color: 'var(--text-secondary)', marginBottom: '20px', fontSize: '14px' }}>
              This note will be archived and hidden, not permanently deleted. The client will no longer see it.
            </p>
            <div style={{ display: 'flex', gap: '12px' }}>
              <button
                onClick={() => setShowArchiveModal(false)}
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
                onClick={handleArchive}
                disabled={archiving}
                style={{
                  flex: 1,
                  padding: '10px',
                  background: '#dc2626',
                  color: 'white',
                  border: 'none',
                  borderRadius: '8px',
                  cursor: archiving ? 'not-allowed' : 'pointer'
                }}
              >
                {archiving ? 'Archiving...' : 'Archive'}
              </button>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
};

// Internal Professional Notes Section - Single note per date, with edit window and archive
const ProfessionalNotesSection = ({ token, clientId, isDisabled = false }) => {
  const today = new Date().toISOString().split('T')[0];
  const [noteDate, setNoteDate] = useState(today);
  const [currentNote, setCurrentNote] = useState(null);
  const [noteText, setNoteText] = useState('');
  const [isImportant, setIsImportant] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [showArchiveModal, setShowArchiveModal] = useState(false);
  
  // Load note for selected date
  useEffect(() => {
    const loadNote = async () => {
      setLoading(true);
      try {
        const response = await fetch(
          `${API_URL}/api/professional/clients/${clientId}/notes?date=${noteDate}`,
          { headers: { 'Authorization': `Bearer ${token}` } }
        );
        if (response.ok) {
          const data = await response.json();
          const notes = data.notes || [];
          if (notes.length > 0) {
            const note = notes[0]; // Single note per date
            setCurrentNote(note);
            setNoteText(note.note_text || '');
            setIsImportant(note.is_important || false);
          } else {
            setCurrentNote(null);
            setNoteText('');
            setIsImportant(false);
          }
        }
      } catch (err) {
        console.error('Error loading note:', err);
        toast.error('Failed to load note');
      } finally {
        setLoading(false);
      }
    };
    loadNote();
  }, [token, clientId, noteDate]);
  
  const handleSaveNote = async () => {
    const trimmed = noteText.trim();
    if (!trimmed) {
      toast.error('Note cannot be empty');
      return;
    }
    if (trimmed.length > 2000) {
      toast.error('Note cannot exceed 2000 characters');
      return;
    }
    
    setSubmitting(true);
    try {
      const response = await fetch(
        `${API_URL}/api/professional/clients/${clientId}/notes`,
        {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${token}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ 
            note_text: trimmed, 
            is_important: isImportant,
            note_date: noteDate
          })
        }
      );
      if (response.ok) {
        const savedNote = await response.json();
        setCurrentNote(savedNote);
        toast.success(savedNote.updated ? 'Note updated' : 'Note saved');
      } else {
        const error = await response.json();
        toast.error(error.detail || 'Failed to save note');
      }
    } catch (err) {
      console.error('Error saving note:', err);
      toast.error('Failed to save note');
    } finally {
      setSubmitting(false);
    }
  };
  
  const handleArchive = async () => {
    if (!currentNote) return;
    
    setArchiving(true);
    try {
      const response = await fetch(
        `${API_URL}/api/professional/clients/${clientId}/notes/${currentNote.note_id}/archive`,
        {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${token}` }
        }
      );
      if (response.ok) {
        toast.success('Note archived');
        setCurrentNote(null);
        setNoteText('');
        setIsImportant(false);
        setShowArchiveModal(false);
      } else {
        const error = await response.json();
        toast.error(error.detail || 'Failed to archive');
      }
    } catch (err) {
      toast.error('Failed to archive note');
    } finally {
      setArchiving(false);
    }
  };
  
  const charCount = noteText.length;
  const hasExistingNote = !!currentNote;
  const canEdit = currentNote?.can_edit !== false;
  const hasChanges = currentNote 
    ? (noteText.trim() !== (currentNote.note_text || '') || isImportant !== currentNote.is_important)
    : noteText.trim().length > 0;
  const isEditDisabled = isDisabled || (hasExistingNote && !canEdit);
  
  const inputStyle = {
    width: '100%',
    padding: '10px 12px',
    borderRadius: '8px',
    border: '1px solid var(--border-light, #e5e7eb)',
    background: 'var(--bg-card, #fff)',
    color: 'var(--text-primary)',
    fontSize: '14px',
    boxSizing: 'border-box'
  };
  
  const labelStyle = {
    display: 'block',
    fontSize: '13px',
    fontWeight: '500',
    color: 'var(--text-secondary)',
    marginBottom: '6px'
  };

  return (
    <Card title="📋 Internal Professional Notes (private)">
      <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '16px' }}>
        Private notes for professionals only. Clients cannot see these. One note per date.
      </p>
      
      {/* Date selector */}
      <div style={{ marginBottom: '16px' }}>
        <label style={labelStyle}>Date</label>
        <input
          type="date"
          value={noteDate}
          onChange={(e) => setNoteDate(e.target.value)}
          max={today}
          style={inputStyle}
          data-testid="internal-note-date"
        />
      </div>
      
      {/* Read-only banner for past clients */}
      {isDisabled && (
        <div style={{ 
          background: 'var(--bg-section)', 
          border: '1px solid #d1d5db', 
          borderRadius: '8px', 
          padding: '10px 14px', 
          marginBottom: '16px',
          fontSize: '13px',
          color: '#6b7280'
        }}>
          📋 Read-only — This client is disconnected
        </div>
      )}
      
      {/* Edit locked message - only for active clients */}
      {!isDisabled && hasExistingNote && !canEdit && (
        <div style={{ 
          background: '#fef3c7', 
          border: '1px solid #f59e0b', 
          borderRadius: '8px', 
          padding: '10px 14px', 
          marginBottom: '16px',
          fontSize: '13px',
          color: '#92400e'
        }}>
          ⏱️ Editing locked after 15 minutes. Submit new note to replace.
        </div>
      )}
      
      {/* Note form */}
      <div style={{ marginBottom: '16px' }}>
        <label style={labelStyle}>Note ({charCount}/2000)</label>
        {loading ? (
          <div style={{ 
            ...inputStyle, 
            minHeight: '120px', 
            display: 'flex', 
            alignItems: 'center', 
            justifyContent: 'center',
            color: 'var(--text-secondary)'
          }}>
            Loading...
          </div>
        ) : (
          <textarea
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            placeholder="Write a private note about this client..."
            maxLength={2000}
            disabled={isEditDisabled}
            style={{
              ...inputStyle,
              minHeight: '120px',
              resize: 'vertical',
              fontFamily: 'inherit',
              background: isEditDisabled ? '#f3f4f6' : 'var(--bg-card, #fff)',
              cursor: isEditDisabled ? 'not-allowed' : 'text'
            }}
            data-testid="internal-note-textarea"
          />
        )}
      </div>
      
      {/* Important checkbox */}
      <div style={{ marginBottom: '16px' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: isEditDisabled ? 'not-allowed' : 'pointer', fontSize: '14px' }}>
          <input
            type="checkbox"
            checked={isImportant}
            onChange={(e) => setIsImportant(e.target.checked)}
            disabled={isEditDisabled}
            style={{ width: '16px', height: '16px', cursor: isEditDisabled ? 'not-allowed' : 'pointer' }}
          />
          <span style={{ color: isImportant ? '#dc2626' : 'var(--text-secondary)' }}>
            ⚠️ Mark as Important
          </span>
        </label>
      </div>
      
      {/* Note metadata */}
      {hasExistingNote && (
        <div style={{ 
          fontSize: '12px', 
          color: 'var(--text-secondary)', 
          marginBottom: '16px',
          padding: '8px 12px',
          background: currentNote.is_important ? '#fef2f2' : '#f9fafb',
          borderRadius: '6px',
          borderLeft: currentNote.is_important ? '3px solid #dc2626' : '3px solid #e5e7eb'
        }}>
          {currentNote.is_important && <span style={{ color: '#dc2626', fontWeight: '600' }}>IMPORTANT · </span>}
          Created: {new Date(currentNote.created_at).toLocaleString()}
          {currentNote.updated_at && currentNote.updated_at !== currentNote.created_at && (
            <span> · Edited: {new Date(currentNote.updated_at).toLocaleString()}</span>
          )}
        </div>
      )}
      
      {/* Action buttons - hidden for past clients */}
      {!isDisabled && (
        <div style={{ display: 'flex', gap: '12px' }}>
          <button
            onClick={handleSaveNote}
            disabled={submitting || loading || !hasChanges || !noteText.trim()}
            style={{
              flex: 1,
              padding: '12px',
              background: (submitting || loading || !hasChanges || !noteText.trim()) ? '#9ca3af' : '#2563eb',
              color: 'white',
              border: 'none',
              borderRadius: '8px',
              fontSize: '14px',
              fontWeight: '500',
              cursor: (submitting || loading || !hasChanges || !noteText.trim()) ? 'not-allowed' : 'pointer',
              opacity: (submitting || loading || !hasChanges || !noteText.trim()) ? 0.6 : 1
            }}
            data-testid="internal-note-save-btn"
          >
            {submitting ? 'Saving...' : isEditDisabled ? 'Replace Note (archives old)' : hasChanges ? 'Save Note' : 'No Changes'}
          </button>
          
          {hasExistingNote && (
            <button
              onClick={() => setShowArchiveModal(true)}
              disabled={archiving || loading}
              style={{
                padding: '12px 20px',
                background: '#fee2e2',
                color: '#dc2626',
                border: '1px solid #fecaca',
                borderRadius: '8px',
                fontSize: '14px',
                fontWeight: '500',
                cursor: (archiving || loading) ? 'not-allowed' : 'pointer'
              }}
              data-testid="internal-note-archive-btn"
            >
              Archive
            </button>
          )}
        </div>
      )}
      
      {/* Archive Confirmation Modal */}
      {showArchiveModal && (
        <div style={{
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
        }}>
          <div style={{
            background: 'var(--bg-card)',
            borderRadius: '12px',
            padding: '24px',
            maxWidth: '400px',
            width: '90%'
          }}>
            <h3 style={{ margin: '0 0 16px 0', fontSize: '18px' }}>Archive Note?</h3>
            <p style={{ color: 'var(--text-secondary)', marginBottom: '20px', fontSize: '14px' }}>
              This note will be archived and hidden, not permanently deleted.
            </p>
            <div style={{ display: 'flex', gap: '12px' }}>
              <button
                onClick={() => setShowArchiveModal(false)}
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
                onClick={handleArchive}
                disabled={archiving}
                style={{
                  flex: 1,
                  padding: '10px',
                  background: '#dc2626',
                  color: 'white',
                  border: 'none',
                  borderRadius: '8px',
                  cursor: archiving ? 'not-allowed' : 'pointer'
                }}
              >
                {archiving ? 'Archiving...' : 'Archive'}
              </button>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
};

// Notes History Preview - Shows last 3 notes (combined Daily + Internal) for quick context
const NotesHistoryPreview = ({ token, clientId, onViewAll }) => {
  const [notes, setNotes] = useState([]);
  const [loading, setLoading] = useState(true);
  
  useEffect(() => {
    const loadRecentNotes = async () => {
      setLoading(true);
      try {
        const combinedNotes = [];
        
        // Fetch Daily Professional Notes (last few dates)
        const today = new Date().toISOString().split('T')[0];
        const dailyResponse = await fetch(
          `${API_URL}/api/professional/clients/${clientId}/note?date=${today}`,
          { headers: { 'Authorization': `Bearer ${token}` } }
        );
        if (dailyResponse.ok) {
          const dailyNote = await dailyResponse.json();
          if (dailyNote && dailyNote.text) {
            combinedNotes.push({
              type: 'daily',
              icon: '👁️',
              label: 'Daily Note',
              date: dailyNote.date || today,
              text: dailyNote.text,
              is_important: false,
              created_at: dailyNote.created_at
            });
          }
        }
        
        // Fetch Internal Professional Notes (active ones)
        const internalResponse = await fetch(
          `${API_URL}/api/professional/clients/${clientId}/notes`,
          { headers: { 'Authorization': `Bearer ${token}` } }
        );
        if (internalResponse.ok) {
          const data = await internalResponse.json();
          const internalNotes = (data.notes || []).map(n => ({
            type: 'internal',
            icon: '🔒',
            label: 'Internal Note',
            date: n.note_date || (n.created_at ? n.created_at.split('T')[0] : null),
            text: n.note_text,
            is_important: n.is_important || false,
            created_at: n.created_at
          }));
          combinedNotes.push(...internalNotes);
        }
        
        // Sort by created_at descending and take last 3
        combinedNotes.sort((a, b) => {
          const dateA = new Date(a.created_at || 0);
          const dateB = new Date(b.created_at || 0);
          return dateB - dateA;
        });
        
        setNotes(combinedNotes.slice(0, 3));
      } catch (err) {
        console.error('Error loading notes preview:', err);
      } finally {
        setLoading(false);
      }
    };
    
    loadRecentNotes();
  }, [token, clientId]);
  
  // Truncate text to ~2 lines (roughly 100 chars)
  const truncateText = (text, maxLen = 100) => {
    if (!text) return '—';
    if (text.length <= maxLen) return text;
    return text.substring(0, maxLen).trim() + '…';
  };
  
  return (
    <Card title="📝 Notes History">
      {loading ? (
        <div style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: '12px 0', fontSize: '13px' }}>
          Loading...
        </div>
      ) : notes.length === 0 ? (
        <div style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '12px 0', fontSize: '13px', fontStyle: 'italic' }}>
          No previous notes
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {notes.map((note, idx) => (
            <div
              key={`${note.type}-${note.date}-${idx}`}
              data-testid={`notes-preview-item-${idx}`}
              style={{
                padding: '10px 12px',
                background: 'var(--bg-section)',
                border: '1px solid #e5e7eb',
                borderRadius: '6px',
                borderLeft: note.is_important ? '3px solid #dc2626' : '3px solid #d1d5db'
              }}
            >
              {/* Header row: icon, label, date, important badge */}
              <div style={{ 
                display: 'flex', 
                alignItems: 'center', 
                gap: '6px', 
                marginBottom: '4px',
                flexWrap: 'wrap'
              }}>
                <span style={{ fontSize: '12px' }}>{note.icon}</span>
                <span style={{ 
                  fontSize: '10px', 
                  fontWeight: '600', 
                  color: note.type === 'daily' ? '#1d4ed8' : '#7c3aed',
                  textTransform: 'uppercase'
                }}>
                  {note.label}
                </span>
                <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                  {note.date || '—'}
                </span>
                {note.is_important && (
                  <span style={{
                    fontSize: '9px',
                    fontWeight: '700',
                    padding: '1px 5px',
                    borderRadius: '3px',
                    background: '#fecaca',
                    color: '#dc2626',
                    marginLeft: 'auto'
                  }}>
                    IMPORTANT
                  </span>
                )}
              </div>
              {/* Content preview */}
              <p style={{
                margin: 0,
                fontSize: '12px',
                color: 'var(--text-secondary)',
                lineHeight: '1.4',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                display: '-webkit-box',
                WebkitLineClamp: 2,
                WebkitBoxOrient: 'vertical'
              }}>
                {truncateText(note.text)}
              </p>
            </div>
          ))}
        </div>
      )}
      
      {/* View all button */}
      <button
        onClick={onViewAll}
        data-testid="notes-preview-view-all"
        style={{
          marginTop: '12px',
          padding: '8px 14px',
          background: 'transparent',
          color: 'var(--brand-primary)',
          border: '1px solid var(--brand-primary)',
          borderRadius: '6px',
          fontSize: '13px',
          fontWeight: '500',
          cursor: 'pointer',
          width: '100%',
          textAlign: 'center'
        }}
      >
        View all notes →
      </button>
    </Card>
  );
};

// Archived Notes Modal - Read-only view of archived notes for professionals
const ArchivedNotesModal = ({ isOpen, onClose, token, clientId }) => {
  const [archivedNotes, setArchivedNotes] = useState([]);
  const [loading, setLoading] = useState(true);
  
  useEffect(() => {
    if (!isOpen) return;
    
    const loadArchivedNotes = async () => {
      setLoading(true);
      try {
        const response = await fetch(
          `${API_URL}/api/professional/clients/${clientId}/notes/archived`,
          { headers: { 'Authorization': `Bearer ${token}` } }
        );
        if (response.ok) {
          const data = await response.json();
          setArchivedNotes(data.archived_notes || []);
        }
      } catch (err) {
        console.error('Error loading archived notes:', err);
        toast.error('Failed to load archived notes');
      } finally {
        setLoading(false);
      }
    };
    loadArchivedNotes();
  }, [isOpen, token, clientId]);
  
  if (!isOpen) return null;
  
  const formatDate = (dateStr) => {
    if (!dateStr) return 'N/A';
    const date = new Date(dateStr);
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  };
  
  return (
    <div 
      data-testid="archived-notes-modal-overlay"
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
    }}>
      <div 
        data-testid="archived-notes-modal"
        style={{
        background: 'var(--bg-card)',
        borderRadius: '12px',
        maxWidth: '600px',
        width: '100%',
        maxHeight: '80vh',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden'
      }}>
        {/* Header */}
        <div style={{
          padding: '20px 24px',
          borderBottom: '1px solid #e5e7eb',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center'
        }}>
          <h2 style={{ margin: 0, fontSize: '18px', fontWeight: '600' }}>
            📦 Archived Notes
          </h2>
          <button
            onClick={onClose}
            data-testid="archived-notes-close-btn"
            style={{
              background: 'none',
              border: 'none',
              fontSize: '24px',
              cursor: 'pointer',
              color: '#6b7280',
              padding: '0',
              lineHeight: 1
            }}
          >
            ×
          </button>
        </div>
        
        {/* Content */}
        <div style={{
          flex: 1,
          overflowY: 'auto',
          padding: '20px 24px'
        }}>
          {loading ? (
            <div style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: '40px 0' }}>
              Loading archived notes...
            </div>
          ) : archivedNotes.length === 0 ? (
            <div style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: '40px 0', fontStyle: 'italic' }}>
              No archived notes yet.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {archivedNotes.map((note, index) => (
                <div
                  key={note.note_id || index}
                  style={{
                    padding: '16px',
                    background: 'var(--bg-section)',
                    border: '1px solid #e5e7eb',
                    borderRadius: '8px',
                    borderLeft: note.is_important ? '4px solid #dc2626' : '4px solid #9ca3af'
                  }}
                >
                  {/* Note header */}
                  <div style={{ marginBottom: '8px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '4px' }}>
                      <span style={{
                        fontSize: '11px',
                        fontWeight: '600',
                        padding: '2px 8px',
                        borderRadius: '4px',
                        background: note.note_type === 'daily' ? '#dbeafe' : '#f3e8ff',
                        color: note.note_type === 'daily' ? '#1d4ed8' : '#7c3aed'
                      }}>
                        {note.note_type_label}
                      </span>
                      {note.is_important && (
                        <span style={{
                          fontSize: '11px',
                          fontWeight: '600',
                          padding: '2px 8px',
                          borderRadius: '4px',
                          background: '#fecaca',
                          color: '#dc2626'
                        }}>
                          IMPORTANT
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: '13px', fontWeight: '500', color: '#374151' }}>
                      📅 {note.note_date || (note.created_at ? note.created_at.split('T')[0] : 'N/A')}
                    </div>
                  </div>
                  
                  {/* Note content */}
                  <p style={{
                    margin: '0 0 12px 0',
                    fontSize: '14px',
                    color: 'var(--text-primary)',
                    lineHeight: '1.5',
                    whiteSpace: 'pre-wrap'
                  }}>
                    {note.text}
                  </p>
                  
                  {/* Timestamps */}
                  <div style={{ fontSize: '12px', color: '#6b7280' }}>
                    {note.archived_at ? (
                      <span>Archived on: {formatDate(note.archived_at)}</span>
                    ) : note.updated_at ? (
                      <span>Last updated: {formatDate(note.updated_at)}</span>
                    ) : (
                      <span>Created: {formatDate(note.created_at)}</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        
        {/* Footer */}
        <div style={{
          padding: '16px 24px',
          borderTop: '1px solid #e5e7eb',
          textAlign: 'right'
        }}>
          <button
            onClick={onClose}
            style={{
              padding: '10px 20px',
              background: 'var(--bg-section)',
              border: 'none',
              borderRadius: '8px',
              fontSize: '14px',
              cursor: 'pointer'
            }}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};

// Export Tab - Uses EXPORT_COOLDOWN_SECONDS from top of file
// REGRESSION CHECKLIST:
// - Professional: PDF daily opens for selected date; weekly/monthly/yearly opens for selected range
// - Professional: CSV downloads for selected range/type
// - Personal exports unchanged (App.js ExportView)
const ExportTab = ({ token, clientId, clientName, userId }) => {
  const [exporting, setExporting] = useState(false);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [cooldownType, setCooldownType] = useState(null);
  const today = new Date().toISOString().split('T')[0];
  
  // PDF selection state
  const [pdfType, setPdfType] = useState('daily');
  const [pdfDate, setPdfDate] = useState(today);
  // From/To date range for non-daily PDF reports (matches CSV UI)
  const [pdfFromDate, setPdfFromDate] = useState(() => {
    // Default: 7 days ago for weekly
    return new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
  });
  const [pdfToDate, setPdfToDate] = useState(today);
  
  // CSV selection state
  const [csvType, setCsvType] = useState('dailyTotals');
  const [csvFromDate, setCsvFromDate] = useState(() => {
    // Default: 30 days ago
    return new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
  });
  const [csvToDate, setCsvToDate] = useState(today);
  
  // Ref to track interval for proper cleanup
  const intervalRef = useRef(null);
  
  // All export types (PDF + CSV)
  const ALL_EXPORT_TYPES = ['daily', 'weekly', 'monthly', 'yearly', 'csv_dailyTotals', 'csv_foodLogs', 'csv_weight'];
  
  // Tick function - recalculates from timestamp each tick (single source of truth)
  const tick = useCallback(() => {
    const now = Date.now();
    let maxRemaining = 0;
    let activeType = null;
    
    // Check all export types for any active cooldown
    for (const type of ALL_EXPORT_TYPES) {
      const key = `exportCooldown:${userId}:${clientId}:${type}`;
      const stored = localStorage.getItem(key);
      if (stored) {
        const nextAllowedAt = parseInt(stored, 10);
        const remaining = Math.max(0, Math.ceil((nextAllowedAt - now) / 1000));
        
        if (remaining > 0 && remaining > maxRemaining) {
          maxRemaining = remaining;
          activeType = type;
        } else if (remaining <= 0) {
          // Expired - remove from localStorage
          localStorage.removeItem(key);
        }
      }
    }
    
    // Update state based on what we found
    if (maxRemaining > 0) {
      setCooldownSeconds(maxRemaining);
      setCooldownType(activeType);
    } else {
      // No active cooldown - clear state and stop interval
      setCooldownSeconds(0);
      setCooldownType(null);
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    }
  }, [clientId, userId]);
  
  // Start countdown timer
  const startCountdownTimer = useCallback(() => {
    // Clear any existing interval first
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    // Tick immediately, then start interval
    tick();
    intervalRef.current = setInterval(tick, 1000);
  }, [tick]);
  
  // Check for existing cooldowns on mount and when dependencies change
  useEffect(() => {
    // Initial check
    const now = Date.now();
    let hasActiveCooldown = false;
    
    for (const type of ALL_EXPORT_TYPES) {
      const key = `exportCooldown:${userId}:${clientId}:${type}`;
      const stored = localStorage.getItem(key);
      if (stored) {
        const nextAllowedAt = parseInt(stored, 10);
        if (now < nextAllowedAt) {
          hasActiveCooldown = true;
          break;
        } else {
          localStorage.removeItem(key);
        }
      }
    }
    
    if (hasActiveCooldown) {
      startCountdownTimer();
    } else {
      // Ensure clean state
      setCooldownSeconds(0);
      setCooldownType(null);
    }
    
    // Cleanup on unmount
    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, [clientId, userId, startCountdownTimer]);
  
  // Helper: safely parse API response
  const parseApiResponse = async (response) => {
    const result = {
      ok: response.ok,
      status: response.status,
      data: null,
      text: '',
      isRateLimited: false,
      isInProgress: false,
      retryAfter: null
    };
    
    try {
      // Check Retry-After header
      const retryAfterHeader = response.headers.get('Retry-After');
      if (retryAfterHeader) {
        result.retryAfter = parseInt(retryAfterHeader, 10) || 30;
      }
      
      // Read response as text first (can only read once)
      result.text = await response.text();
      
      // Try to parse as JSON
      try {
        result.data = JSON.parse(result.text);
      } catch {
        // Not JSON, keep as text
      }
      
      // Check for rate limit / in-progress conditions
      if (response.status === 429 || response.status === 202 || response.status === 409) {
        result.isRateLimited = true;
      }
      
      if (result.data) {
        if (result.data.status === 'in_progress') {
          result.isInProgress = true;
          result.isRateLimited = true;
        }
        if (result.data.detail?.code === 'RATE_LIMIT' || 
            result.data.detail?.code === 'RATE_LIMIT_WRITE' ||
            result.data.detail?.code === 'PDF_RATE_LIMIT') {
          result.isRateLimited = true;
        }
      }
    } catch (err) {
      console.error('[parseApiResponse] Error:', err);
    }
    
    return result;
  };
  
  // Helper to build localStorage key
  const buildCooldownKey = (exportType) => `exportCooldown:${userId}:${clientId}:${exportType}`;
  
  // Set cooldown in localStorage and state, then start timer
  const setCooldown = (exportType, seconds = EXPORT_COOLDOWN_SECONDS) => {
    const key = buildCooldownKey(exportType);
    const nextAllowedAt = Date.now() + (seconds * 1000);
    localStorage.setItem(key, nextAllowedAt.toString());
    setCooldownSeconds(seconds);
    setCooldownType(exportType);
    // Start the countdown timer
    startCountdownTimer();
  };
  
  // Clear cooldown from localStorage
  const clearCooldown = (exportType) => {
    const key = buildCooldownKey(exportType);
    localStorage.removeItem(key);
    // Re-check if there are other active cooldowns
    tick();
  };
  
  // Check if specific export type is on cooldown (from localStorage)
  const getStoredCooldown = (exportType) => {
    const key = buildCooldownKey(exportType);
    const stored = localStorage.getItem(key);
    if (stored) {
      const nextAllowedAt = parseInt(stored, 10);
      const now = Date.now();
      if (now < nextAllowedAt) {
        return Math.ceil((nextAllowedAt - now) / 1000);
      } else {
        localStorage.removeItem(key);
      }
    }
    return 0;
  };
  
  // PDF export handler - uses state variables for selected values
  const handlePdfExport = async () => {
    // Check localStorage cooldown BEFORE making any request
    const storedCooldown = getStoredCooldown(pdfType);
    if (storedCooldown > 0) {
      toast.info(`Please wait ${storedCooldown}s before exporting ${pdfType} PDF again.`);
      setCooldownSeconds(storedCooldown);
      setCooldownType(pdfType);
      return; // DO NOT call fetch
    }
    
    // Validate required params
    if (pdfType === 'daily' && !pdfDate) {
      toast.error('Please select a date');
      return;
    }
    if (pdfType !== 'daily' && (!pdfFromDate || !pdfToDate)) {
      toast.error('Please select From and To dates');
      return;
    }
    
    setExporting(true);
    
    // Build URL with selected params
    let url = `${API_URL}/api/professional/clients/${clientId}/export/pdf?type=${pdfType}`;
    let filenameDate = '';
    
    if (pdfType === 'daily') {
      url += `&date=${pdfDate}`;
      filenameDate = pdfDate;
    } else if (pdfType === 'weekly') {
      // Use From date as weekStart
      url += `&weekStart=${pdfFromDate}`;
      filenameDate = `${pdfFromDate}_${pdfToDate}`;
    } else if (pdfType === 'monthly') {
      // Use From date's month
      const monthValue = pdfFromDate.slice(0, 7);
      url += `&month=${monthValue}`;
      filenameDate = `${pdfFromDate}_${pdfToDate}`;
    } else if (pdfType === 'yearly') {
      // Use From date's year
      const yearValue = pdfFromDate.slice(0, 4);
      url += `&year=${yearValue}`;
      filenameDate = `${pdfFromDate}_${pdfToDate}`;
    }
    
    console.log('[PDF Export] Request:', { type: pdfType, clientId, url });
    
    try {
      const response = await fetch(url, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      
      console.log('[PDF Export] Response:', { status: response.status, ok: response.ok });
      
      // Success - download PDF (check this first, before reading body)
      if (response.ok) {
        const blob = await response.blob();
        
        // Validate blob
        if (blob.size < 1000 || !blob.type.includes('pdf')) {
          console.error('[PDF Export] Invalid blob:', { size: blob.size, type: blob.type });
          toast.error('PDF generation failed. Please try again.');
          return;
        }
        
        // Build filename with date info
        let filename = `${clientName}_report.pdf`;
        if (pdfType === 'daily') filename = `${clientName}_daily_${filenameDate}.pdf`;
        else if (pdfType === 'weekly') filename = `${clientName}_weekly_${filenameDate}.pdf`;
        else if (pdfType === 'monthly') filename = `${clientName}_monthly_${filenameDate}.pdf`;
        else if (pdfType === 'yearly') filename = `${clientName}_yearly_${filenameDate}.pdf`;
        
        // Forced download (iOS Safari compatible)
        const blobUrl = URL.createObjectURL(blob);
        console.log('[Prof PDF Export] Blob created:', { size: blob.size, type: blob.type, blobUrl: blobUrl.substring(0, 50) });
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = filename;
        document.body.appendChild(a);
        console.log('[Prof PDF Export] Triggering download:', filename);
        a.click();
        a.remove();
        setTimeout(() => {
          URL.revokeObjectURL(blobUrl);
          console.log('[Prof PDF Export] ObjectURL revoked');
        }, 1000);
        
        toast.success('PDF downloaded successfully');
        clearCooldown(pdfType); // Clear cooldown on success
        return;
      }
      
      // Non-success responses - parse body once
      const parsed = await parseApiResponse(response);
      
      // Handle rate limit / in-progress - SET COOLDOWN IN LOCALSTORAGE
      if (response.status === 429 || response.status === 202 || response.status === 409 || parsed.isRateLimited || parsed.isInProgress) {
        const cooldownDuration = parsed.retryAfter || 30;
        toast.info('Too many export requests. Please wait a moment and try again.');
        setCooldown(pdfType, cooldownDuration); // Persist to localStorage
        return;
      }
      
      // Handle specific error codes
      if (response.status === 404) {
        const periodMessages = {
          daily: 'No food entries logged for this date. The client needs to log meals first.',
          weekly: 'No data available for this week. The client has not logged any entries during this period.',
          monthly: 'No data available for this month. The client has not logged any entries during this period.',
          yearly: 'No data available for this year. The client needs to log entries to generate a yearly report.'
        };
        toast.error(periodMessages[pdfType] || 'No data available for the selected period.');
      } else if (response.status === 401) {
        toast.error('Session expired. Please log in again.');
      } else if (response.status === 403) {
        toast.error('You do not have access to export this client\'s data.');
      } else {
        // Generic error with detail if available
        let errorMessage = 'Export failed. Please try again.';
        if (parsed.data?.detail) {
          errorMessage = typeof parsed.data.detail === 'string' 
            ? parsed.data.detail 
            : parsed.data.detail.message || errorMessage;
        }
        toast.error(errorMessage);
      }
    } catch (err) {
      console.error('[PDF Export] Network Exception:', err);
      toast.error('Network error. Please check your connection and try again.');
    } finally {
      // ALWAYS reset exporting state
      setExporting(false);
    }
  };

  // CSV export - with same cooldown protection as PDF
  const exportCSV = async () => {
    const cooldownKey = `csv_${csvType}`;
    
    // Validate date inputs
    if (!csvFromDate || !csvToDate) {
      toast.error('Please select both From and To dates');
      return;
    }
    
    // Check localStorage cooldown BEFORE making any request
    const storedCooldown = getStoredCooldown(cooldownKey);
    if (storedCooldown > 0) {
      toast.info(`Please wait ${storedCooldown}s before exporting ${csvType} CSV again.`);
      setCooldownSeconds(storedCooldown);
      setCooldownType(cooldownKey);
      return; // DO NOT call fetch
    }
    
    setExporting(true);
    
    console.log('[CSV Export] Request:', { type: csvType, clientId, from: csvFromDate, to: csvToDate });
    
    try {
      const response = await fetch(`${API_URL}/api/professional/clients/${clientId}/export/csv?type=${csvType}&from_date=${csvFromDate}&to_date=${csvToDate}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      
      console.log('[CSV Export] Response:', { status: response.status, ok: response.ok });
      
      // Success - download CSV
      if (response.ok) {
        const blob = await response.blob();
        const url = window.URL.createObjectURL(blob);
        console.log('[Prof CSV Export] Blob created:', { size: blob.size, type: blob.type, url: url.substring(0, 50) });
        const a = document.createElement('a');
        a.href = url;
        a.download = `${clientName}_${csvType}_${csvFromDate}_${csvToDate}.csv`;
        document.body.appendChild(a);
        console.log('[Prof CSV Export] Triggering download:', a.download);
        a.click();
        a.remove();
        setTimeout(() => {
          window.URL.revokeObjectURL(url);
          console.log('[Prof CSV Export] ObjectURL revoked');
        }, 1000);
        toast.success('CSV downloaded successfully');
        clearCooldown(cooldownKey); // Clear cooldown on success
        return;
      }
      
      // Non-success - parse response
      const parsed = await parseApiResponse(response);
      
      // Handle rate limit
      if (response.status === 429 || response.status === 202 || response.status === 409 || parsed.isRateLimited) {
        const cooldownDuration = parsed.retryAfter || 30;
        toast.info('Too many export requests. Please wait a moment and try again.');
        setCooldown(cooldownKey, cooldownDuration);
        return;
      }
      
      // Other errors
      let errorMsg = 'Export failed. Please try again.';
      if (parsed.data?.detail) {
        errorMsg = typeof parsed.data.detail === 'string' ? parsed.data.detail : parsed.data.detail.message || errorMsg;
      }
      toast.error(errorMsg);
      
    } catch (err) {
      console.error('[CSV Export] Network Exception:', err);
      toast.error('Network error. Please check your connection and try again.');
    } finally {
      setExporting(false);
    }
  };

  // Input style for form elements - dark mode compatible
  const inputStyle = {
    width: '100%',
    padding: '10px 12px',
    borderRadius: '8px',
    border: '1px solid var(--border-medium)',
    fontSize: '14px',
    boxSizing: 'border-box',
    background: 'var(--bg-input)',
    color: 'var(--text-primary)',
    colorScheme: 'light dark'  // Enables native dark styling for date inputs
  };
  
  const labelStyle = {
    display: 'block',
    marginBottom: '6px',
    fontWeight: '500',
    fontSize: '13px',
    color: 'var(--text-primary)'
  };
  
  const isDisabled = exporting || cooldownSeconds > 0;
  
  // Format cooldown type for display
  const formatCooldownType = (type) => {
    if (!type) return '';
    if (type.startsWith('csv_')) {
      const csvType = type.replace('csv_', '');
      return `CSV ${csvType}`;
    }
    return `PDF ${type}`;
  };

  return (
    <div>
      {/* Informational text for professionals */}
      <div style={{ 
        background: 'var(--brand-light)', 
        border: '1px solid var(--brand-primary)', 
        borderRadius: '8px', 
        padding: '12px 16px', 
        marginBottom: '16px',
        display: 'flex',
        alignItems: 'flex-start',
        gap: '10px'
      }}>
        <span style={{ fontSize: '16px' }}>ℹ️</span>
        <p style={{ fontSize: '13px', color: 'var(--brand-primary)', margin: 0, lineHeight: '1.5' }}>
          All exports use live client data. Select the report type and date range below.
        </p>
      </div>

      {/* Cooldown indicator - for all exports */}
      {cooldownSeconds > 0 && (
        <div style={{ 
          background: 'var(--warning-light)', 
          border: '1px solid var(--warning-color)', 
          borderRadius: '8px', 
          padding: '10px 16px', 
          marginBottom: '16px',
          display: 'flex',
          alignItems: 'center',
          gap: '8px'
        }}>
          <span style={{ fontSize: '14px' }}>⏳</span>
          <span style={{ fontSize: '13px', color: 'var(--warning-color)' }}>
            Export available in {cooldownSeconds}s {cooldownType ? `(${formatCooldownType(cooldownType)})` : ''}
          </span>
        </div>
      )}

      {/* PDF Export Card */}
      <Card title="📄 Export PDF Reports">
        <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '16px' }}>
          Download client reports as PDF files.
        </p>
        
        {/* Report Type Selector */}
        <div style={{ marginBottom: '16px' }}>
          <label style={labelStyle}>Report Type</label>
          <select
            value={pdfType}
            onChange={(e) => {
              const newType = e.target.value;
              setPdfType(newType);
              // Set smart defaults for From/To based on type
              if (newType === 'weekly') {
                // Last 7 days
                setPdfFromDate(new Date(Date.now() - 6 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]);
                setPdfToDate(today);
              } else if (newType === 'monthly') {
                // Last 30 days
                setPdfFromDate(new Date(Date.now() - 29 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]);
                setPdfToDate(today);
              } else if (newType === 'yearly') {
                // Last 365 days
                setPdfFromDate(new Date(Date.now() - 364 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]);
                setPdfToDate(today);
              }
            }}
            style={inputStyle}
            data-testid="pdf-type-selector"
          >
            <option value="daily">Daily Report</option>
            <option value="weekly">Weekly Report</option>
            <option value="monthly">Monthly Report</option>
            <option value="yearly">Yearly Report</option>
          </select>
        </div>
        
        {/* Dynamic date picker based on type */}
        <div style={{ marginBottom: '20px' }}>
          {pdfType === 'daily' && (
            <>
              <label style={labelStyle}>Select Date</label>
              <input
                type="date"
                value={pdfDate}
                onChange={(e) => setPdfDate(e.target.value)}
                max={today}
                style={inputStyle}
                data-testid="pdf-date-picker"
              />
            </>
          )}
          
          {pdfType !== 'daily' && (
            <div style={{ display: 'flex', gap: '12px' }}>
              <div style={{ flex: 1 }}>
                <label style={labelStyle}>From</label>
                <input
                  type="date"
                  value={pdfFromDate}
                  onChange={(e) => setPdfFromDate(e.target.value)}
                  max={pdfToDate || today}
                  style={inputStyle}
                  data-testid="pdf-from-date"
                />
              </div>
              <div style={{ flex: 1 }}>
                <label style={labelStyle}>To</label>
                <input
                  type="date"
                  value={pdfToDate}
                  onChange={(e) => setPdfToDate(e.target.value)}
                  min={pdfFromDate}
                  max={today}
                  style={inputStyle}
                  data-testid="pdf-to-date"
                />
              </div>
            </div>
          )}
        </div>
        
        <button
          onClick={handlePdfExport}
          disabled={isDisabled || (pdfType !== 'daily' && (!pdfFromDate || !pdfToDate))}
          style={{
            width: '100%',
            padding: '12px',
            background: (isDisabled || (pdfType !== 'daily' && (!pdfFromDate || !pdfToDate))) ? '#9ca3af' : '#2563eb',
            color: 'white',
            border: 'none',
            borderRadius: '8px',
            fontSize: '14px',
            fontWeight: '500',
            cursor: (isDisabled || (pdfType !== 'daily' && (!pdfFromDate || !pdfToDate))) ? 'not-allowed' : 'pointer',
            opacity: (isDisabled || (pdfType !== 'daily' && (!pdfFromDate || !pdfToDate))) ? 0.6 : 1
          }}
          data-testid="pdf-download-btn"
        >
          {exporting ? 'Exporting...' : cooldownSeconds > 0 ? `Wait ${cooldownSeconds}s` : 'Download PDF'}
        </button>
      </Card>

      {/* CSV Export Card */}
      <Card title="📊 Export CSV Data">
        <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '16px' }}>
          Download client data as CSV for spreadsheets.
        </p>
        
        {/* Data Type Selector */}
        <div style={{ marginBottom: '16px' }}>
          <label style={labelStyle}>Data Type</label>
          <select
            value={csvType}
            onChange={(e) => setCsvType(e.target.value)}
            style={inputStyle}
          >
            <option value="dailyTotals">Daily Totals (calories, macros per day)</option>
            <option value="foodLogs">Food Logs (individual entries)</option>
            <option value="weight">Weight & BMI History</option>
          </select>
        </div>
        
        {/* Date Range */}
        <div style={{ display: 'flex', gap: '12px', marginBottom: '20px' }}>
          <div style={{ flex: 1 }}>
            <label style={labelStyle}>From</label>
            <input
              type="date"
              value={csvFromDate}
              onChange={(e) => setCsvFromDate(e.target.value)}
              max={csvToDate || today}
              style={inputStyle}
            />
          </div>
          <div style={{ flex: 1 }}>
            <label style={labelStyle}>To</label>
            <input
              type="date"
              value={csvToDate}
              onChange={(e) => setCsvToDate(e.target.value)}
              min={csvFromDate}
              max={today}
              style={inputStyle}
            />
          </div>
        </div>
        
        <button
          onClick={exportCSV}
          disabled={isDisabled || !csvFromDate || !csvToDate}
          style={{
            width: '100%',
            padding: '12px',
            background: (isDisabled || !csvFromDate || !csvToDate) ? '#9ca3af' : '#2563eb',
            color: 'white',
            border: 'none',
            borderRadius: '8px',
            fontSize: '14px',
            fontWeight: '500',
            cursor: (isDisabled || !csvFromDate || !csvToDate) ? 'not-allowed' : 'pointer',
            opacity: (isDisabled || !csvFromDate || !csvToDate) ? 0.6 : 1
          }}
        >
          {exporting ? 'Exporting...' : cooldownSeconds > 0 ? `Wait ${cooldownSeconds}s` : 'Download CSV'}
        </button>
      </Card>
    </div>
  );
};

// Client Detail View (Read-Only) - Simplified for Professionals
const ClientDetailView = ({ token, client, onBack, userId, onClientUpdated }) => {
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [showArchivedModal, setShowArchivedModal] = useState(false);
  
  // Disconnect flow: State for disconnect actions
  // For past clients (link_status === 'past' or is_past_client === true), set status to 'disconnected'
  const [disconnectLoading, setDisconnectLoading] = useState(false);
  const isPastClient = client.is_past_client === true || client.link_status === 'past';
  const [connectionStatus, setConnectionStatus] = useState(
    isPastClient ? 'disconnected' : (client.connection_status || 'connected')
  );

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
  
  // Disconnect flow: Approve disconnect (client-initiated - no undo)
  const handleApproveDisconnect = async () => {
    setDisconnectLoading(true);
    try {
      const response = await fetch(`${API_URL}/api/professional/clients/${client.client_user_id}/disconnect/approve`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (response.ok) {
        setConnectionStatus('disconnected');
        setUndoAvailable(false); // Client-initiated disconnect: no undo
        toast.success('Client disconnect approved.');
        if (onClientUpdated) onClientUpdated();
      } else {
        const error = await response.json();
        toast.error(error.detail || 'Failed to approve disconnect');
      }
    } catch (err) {
      toast.error('Network error');
    } finally {
      setDisconnectLoading(false);
    }
  };
  
  // Disconnect flow: Decline disconnect request
  const handleDeclineDisconnect = async () => {
    setDisconnectLoading(true);
    try {
      const response = await fetch(`${API_URL}/api/professional/clients/${client.client_user_id}/disconnect/decline`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (response.ok) {
        setConnectionStatus('connected');
        toast.success('Request declined. Client remains connected.');
        if (onClientUpdated) onClientUpdated();
      } else {
        const error = await response.json();
        toast.error(error.detail || 'Failed to decline');
      }
    } catch (err) {
      toast.error('Network error');
    } finally {
      setDisconnectLoading(false);
    }
  };
  
  // Switch flow: Approve switch request
  const handleApproveSwitch = async () => {
    setDisconnectLoading(true);
    try {
      const response = await fetch(`${API_URL}/api/professional/clients/${client.client_user_id}/switch/approve`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (response.ok) {
        const data = await response.json();
        setConnectionStatus('switched');
        toast.success(`Client switched to ${data.new_professional_name || 'new coach'}.`);
        if (onClientUpdated) onClientUpdated();
        onBack(); // Go back to list as client is no longer ours
      } else {
        const error = await response.json();
        toast.error(error.detail || 'Failed to approve switch');
      }
    } catch (err) {
      toast.error('Network error');
    } finally {
      setDisconnectLoading(false);
    }
  };
  
  // Switch flow: Decline switch request
  const handleDeclineSwitch = async () => {
    setDisconnectLoading(true);
    try {
      const response = await fetch(`${API_URL}/api/professional/clients/${client.client_user_id}/switch/decline`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (response.ok) {
        setConnectionStatus('connected');
        toast.success('Switch request declined. Client remains connected.');
        if (onClientUpdated) onClientUpdated();
      } else {
        const error = await response.json();
        toast.error(error.detail || 'Failed to decline switch');
      }
    } catch (err) {
      toast.error('Network error');
    } finally {
      setDisconnectLoading(false);
    }
  };
  
  // Professional-initiated disconnect: State for confirm modal
  const [showDisconnectConfirm, setShowDisconnectConfirm] = useState(false);
  
  // Professional-initiated disconnect: Handler (immediate, no undo)
  const handleProfessionalDisconnect = async () => {
    setDisconnectLoading(true);
    try {
      const response = await fetch(`${API_URL}/api/professional/clients/${client.client_user_id}/disconnect`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (response.ok) {
        setConnectionStatus('disconnected');
        setShowDisconnectConfirm(false);
        toast.success('Client disconnected. You retain read-only access to their history.');
        if (onClientUpdated) onClientUpdated();
      } else {
        const error = await response.json();
        toast.error(error.detail || 'Failed to disconnect client');
      }
    } catch (err) {
      toast.error('Network error');
    } finally {
      setDisconnectLoading(false);
    }
  };

  if (loading) return <div style={{ padding: '20px' }}><button onClick={onBack}>← Back</button><p>Loading...</p></div>;
  if (!detail) return <div style={{ padding: '20px' }}><button onClick={onBack}>← Back</button><p>Client not found</p></div>;

  // Use client's unit system preference (not professional's)
  // Backend sends: units_system = 'metric' | 'us'
  const unitsSystem = detail.profile?.units_system;
  // Treat 'us' and 'imperial' as imperial; 'metric' or missing as metric
  const isImperial = unitsSystem === 'us' || unitsSystem === 'imperial';
  
  // Calculate enhanced quick insights from daily_totals (memoized)
  const dailyTotals = detail.daily_totals || {};
  const calorieTarget = detail.profile?.calorie_target || detail.profile?.tdee || 2000; // Default 2000 if not set
  
  // Get last 7 days and previous 7 days data
  const today = new Date();
  const last7Days = [];
  const prev7Days = [];
  
  for (let i = 0; i < 14; i++) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const dateStr = d.toISOString().split('T')[0];
    if (i < 7) {
      last7Days.push({ date: dateStr, data: dailyTotals[dateStr] });
    } else {
      prev7Days.push({ date: dateStr, data: dailyTotals[dateStr] });
    }
  }
  
  // Calculate avg calories (last 7 days with data)
  const last7WithData = last7Days.filter(d => d.data?.calories);
  const avgCalories = last7WithData.length > 0 
    ? Math.round(last7WithData.reduce((sum, d) => sum + d.data.calories, 0) / last7WithData.length)
    : null;
  
  // Calculate trend: compare last 7d avg vs previous 7d avg
  const prev7WithData = prev7Days.filter(d => d.data?.calories);
  const prevAvgCalories = prev7WithData.length > 0
    ? prev7WithData.reduce((sum, d) => sum + d.data.calories, 0) / prev7WithData.length
    : null;
  
  let trendArrow = '→';
  let trendColor = '#6b7280';
  let trendLabel = 'Stable';
  if (avgCalories !== null && prevAvgCalories !== null) {
    const diff = avgCalories - prevAvgCalories;
    const threshold = prevAvgCalories * 0.05; // 5% threshold
    if (diff > threshold) {
      trendArrow = '↑';
      trendColor = '#059669';
      trendLabel = 'Increasing';
    } else if (diff < -threshold) {
      trendArrow = '↓';
      trendColor = '#dc2626';
      trendLabel = 'Decreasing';
    }
  }
  
  // Calculate adherence % (days within ±10% of target)
  const adherenceDays = last7WithData.filter(d => {
    const cal = d.data.calories;
    const lower = calorieTarget * 0.9;
    const upper = calorieTarget * 1.1;
    return cal >= lower && cal <= upper;
  }).length;
  const adherencePercent = last7WithData.length > 0 
    ? Math.round((adherenceDays / 7) * 100) 
    : 0;
  
  // Adherence color coding
  let adherenceColor = '#dc2626'; // Red - low
  let adherenceBg = '#fef2f2';
  if (adherencePercent >= 70) {
    adherenceColor = '#059669'; // Green - good
    adherenceBg = '#ecfdf5';
  } else if (adherencePercent >= 40) {
    adherenceColor = '#d97706'; // Yellow/Orange - borderline
    adherenceBg = '#fffbeb';
  }
  
  const hasEnoughData = last7WithData.length >= 2;
  const clientStatus = getClientStatus(client.last_log_date);
  const lastActivity = getLastActivityLabel(client.last_log_date);
  
  // Format weight based on client's unit preference (1 decimal, clean formatting)
  const formatWeight = (kg) => {
    if (kg === null || kg === undefined) return 'N/A';
    const numKg = parseFloat(kg);
    if (isNaN(numKg)) return 'N/A';
    if (isImperial) {
      return `${(numKg * 2.20462).toFixed(1)} lbs`;
    }
    return `${numKg.toFixed(1)} kg`;
  };
  
  // Format height based on client's unit preference (cm to ft'in" for imperial/us)
  const formatHeight = (cm) => {
    if (cm === null || cm === undefined) return 'N/A';
    const numCm = parseFloat(cm);
    if (isNaN(numCm)) return 'N/A';
    if (isImperial) {
      const totalInches = numCm / 2.54;
      const ft = Math.floor(totalInches / 12);
      const inches = Math.round(totalInches % 12);
      return `${ft}'${inches}"`;
    }
    return `${Math.round(numCm)} cm`;
  };

  return (
    <div style={{ padding: '20px', maxWidth: '900px', margin: '0 auto' }}>
      {/* Disconnect flow: Disconnect request/undo banner */}
      {connectionStatus === 'disconnect_requested' && (
        <div style={{
          background: '#fef3c7',
          border: '1px solid #fbbf24',
          borderRadius: '10px',
          padding: '16px',
          marginBottom: '16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '12px'
        }}>
          <div>
            <div style={{ fontWeight: '600', color: '#d97706' }}>⏳ Disconnect Request</div>
            <div style={{ fontSize: '13px', color: '#92400e' }}>This client has requested to disconnect.</div>
          </div>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              onClick={handleDeclineDisconnect}
              disabled={disconnectLoading}
              data-testid="decline-disconnect-btn"
              style={{
                padding: '8px 14px',
                background: 'var(--bg-card)',
                color: 'var(--text-secondary)',
                border: '1px solid #d1d5db',
                borderRadius: '6px',
                fontSize: '13px',
                fontWeight: '500',
                cursor: 'pointer'
              }}
            >
              Decline
            </button>
            <button
              onClick={handleApproveDisconnect}
              disabled={disconnectLoading}
              data-testid="approve-disconnect-btn"
              style={{
                padding: '8px 14px',
                background: '#dc2626',
                color: 'white',
                border: 'none',
                borderRadius: '6px',
                fontSize: '13px',
                fontWeight: '500',
                cursor: 'pointer'
              }}
            >
              {disconnectLoading ? 'Processing...' : 'Approve Disconnect'}
            </button>
          </div>
        </div>
      )}
      
      {/* Switch flow: Switch request banner */}
      {connectionStatus === 'switch_requested' && (
        <div style={{
          background: '#ede9fe',
          border: '1px solid #a78bfa',
          borderRadius: '10px',
          padding: '16px',
          marginBottom: '16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '12px'
        }}>
          <div>
            <div style={{ fontWeight: '600', color: '#7c3aed' }}>🔄 Switch Request</div>
            <div style={{ fontSize: '13px', color: '#5b21b6' }}>
              This client wants to switch to {client.switch_requested_to_professional_name || 'another coach'}.
            </div>
          </div>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              onClick={handleDeclineSwitch}
              disabled={disconnectLoading}
              data-testid="decline-switch-btn"
              style={{
                padding: '8px 14px',
                background: 'var(--bg-card)',
                color: 'var(--text-secondary)',
                border: '1px solid #d1d5db',
                borderRadius: '6px',
                fontSize: '13px',
                fontWeight: '500',
                cursor: 'pointer'
              }}
            >
              Decline
            </button>
            <button
              onClick={handleApproveSwitch}
              disabled={disconnectLoading}
              data-testid="approve-switch-btn"
              style={{
                padding: '8px 14px',
                background: '#7c3aed',
                color: 'white',
                border: 'none',
                borderRadius: '6px',
                fontSize: '13px',
                fontWeight: '500',
                cursor: 'pointer'
              }}
            >
              {disconnectLoading ? 'Processing...' : 'Approve Switch'}
            </button>
          </div>
        </div>
      )}
      
      {/* Past Client Banner - shown for disconnected clients (no undo) */}
      {connectionStatus === 'disconnected' && (
        <div style={{
          background: 'var(--bg-section)',
          border: '1px solid #e5e7eb',
          borderRadius: '10px',
          padding: '16px',
          marginBottom: '16px'
        }}>
          <div style={{ fontWeight: '600', color: '#6b7280' }}>📋 Past Client (Read-Only)</div>
          <div style={{ fontSize: '13px', color: '#9ca3af' }}>This client has been disconnected. You can still view their history. Reconnection requires a new invite code.</div>
        </div>
      )}
      
      {/* Header */}
      <button onClick={onBack} style={{ padding: '8px 16px', background: 'transparent', border: '1px solid #d1d5db', borderRadius: '6px', cursor: 'pointer', marginBottom: '16px' }}>← Back to Clients</button>
      
      <div style={{ background: connectionStatus === 'disconnected' ? 'linear-gradient(135deg, #6b7280 0%, #4b5563 100%)' : 'linear-gradient(135deg, #4f46e5 0%, #7c3aed 100%)', padding: '24px', borderRadius: '12px', color: 'white', marginBottom: '24px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '8px' }}>
          <span style={{ fontSize: '12px', background: 'rgba(255,255,255,0.2)', padding: '2px 8px', borderRadius: '4px' }}>
            {connectionStatus === 'disconnected' ? 'PAST CLIENT' : 'READ-ONLY VIEW'}
          </span>
          {connectionStatus === 'disconnect_requested' && (
            <span style={{ fontSize: '10px', fontWeight: '600', padding: '2px 8px', borderRadius: '4px', background: 'rgba(251,191,36,0.4)', color: 'white', textTransform: 'uppercase' }}>
              DISCONNECT REQUESTED
            </span>
          )}
          {connectionStatus === 'connected' && (
            <span 
              data-testid="client-detail-status"
              style={{ 
                fontSize: '10px', 
                fontWeight: '600', 
                padding: '2px 8px', 
                borderRadius: '4px',
                background: clientStatus.status === 'Active' ? 'rgba(255,255,255,0.3)' : 
                            clientStatus.status === 'At risk' ? 'rgba(251,191,36,0.4)' : 'rgba(255,255,255,0.15)',
                color: 'white',
                textTransform: 'uppercase',
                letterSpacing: '0.3px'
              }}
            >
              {clientStatus.status}
            </span>
          )}
        </div>
        <h2 style={{ fontSize: '24px', fontWeight: '600', margin: '0 0 4px' }}>{detail.name || 'Unnamed Client'}</h2>
        <p style={{ opacity: 0.9, fontSize: '14px', margin: '0 0 12px' }}>{detail.email}</p>
        
        {/* Quick Insights Row in Header */}
        <div 
          data-testid="client-quick-insights"
          style={{ 
            display: 'flex', 
            alignItems: 'center', 
            gap: '16px', 
            flexWrap: 'wrap',
            fontSize: '13px',
            opacity: 0.95,
            paddingTop: '8px',
            borderTop: '1px solid rgba(255,255,255,0.2)'
          }}
        >
          <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
            <span>📅</span>
            <span>{lastActivity}</span>
          </span>
          {hasEnoughData ? (
            <>
              <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <span>🔥</span>
                <span>{avgCalories} cal/day avg</span>
              </span>
              <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <span>📊</span>
                <span>{adherencePercent}% on target</span>
              </span>
              <span 
                data-testid="client-trend"
                style={{ 
                  display: 'flex', 
                  alignItems: 'center', 
                  gap: '4px',
                  fontWeight: '600',
                  fontSize: '15px'
                }}
              >
                <span style={{ color: trendArrow === '↑' ? '#86efac' : trendArrow === '↓' ? '#fca5a5' : 'rgba(255,255,255,0.7)' }}>
                  {trendArrow}
                </span>
              </span>
            </>
          ) : (
            <span style={{ opacity: 0.7, fontStyle: 'italic' }}>Not enough data</span>
          )}
          <span style={{ fontSize: '11px', opacity: 0.7, marginLeft: 'auto' }}>Last 7 days</span>
        </div>
        
        {/* Professional-initiated disconnect button - only for connected clients */}
        {connectionStatus === 'connected' && (
          <div style={{ marginTop: '12px', paddingTop: '12px', borderTop: '1px solid rgba(255,255,255,0.2)' }}>
            <button
              onClick={() => setShowDisconnectConfirm(true)}
              data-testid="disconnect-client-btn"
              style={{
                padding: '8px 16px',
                background: 'rgba(239,68,68,0.2)',
                color: 'white',
                border: '1px solid rgba(239,68,68,0.4)',
                borderRadius: '6px',
                fontSize: '13px',
                fontWeight: '500',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '6px'
              }}
            >
              <span>✕</span>
              Disconnect Client
            </button>
          </div>
        )}
      </div>

      {/* Quick Insights Card - Detailed View */}
      <Card title="📊 Quick Insights">
        {hasEnoughData ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '16px' }}>
            {/* Avg Calories */}
            <div style={{ 
              padding: '16px', 
              background: '#f8fafc', 
              borderRadius: '10px',
              border: '1px solid #e2e8f0'
            }}>
              <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', fontWeight: '600', letterSpacing: '0.5px' }}>Avg Calories</div>
              <div style={{ fontSize: '28px', fontWeight: '700', color: '#1e293b', marginTop: '4px' }}>{avgCalories}</div>
              <div style={{ fontSize: '12px', color: '#64748b' }}>cal / day</div>
            </div>
            
            {/* Adherence */}
            <div style={{ 
              padding: '16px', 
              background: adherenceBg, 
              borderRadius: '10px',
              border: `1px solid ${adherenceColor}30`
            }}>
              <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', fontWeight: '600', letterSpacing: '0.5px' }}>Adherence</div>
              <div style={{ fontSize: '28px', fontWeight: '700', color: adherenceColor, marginTop: '4px' }}>{adherencePercent}%</div>
              <div style={{ fontSize: '12px', color: '#64748b' }}>within ±10% of target</div>
            </div>
            
            {/* Trend */}
            <div style={{ 
              padding: '16px', 
              background: '#f8fafc', 
              borderRadius: '10px',
              border: '1px solid #e2e8f0'
            }}>
              <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', fontWeight: '600', letterSpacing: '0.5px' }}>Trend</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '4px' }}>
                <span style={{ fontSize: '32px', color: trendColor }}>{trendArrow}</span>
                <span style={{ fontSize: '14px', fontWeight: '500', color: trendColor }}>{trendLabel}</span>
              </div>
              <div style={{ fontSize: '12px', color: '#64748b' }}>vs previous 7 days</div>
            </div>
            
            {/* Days Logged */}
            <div style={{ 
              padding: '16px', 
              background: '#f8fafc', 
              borderRadius: '10px',
              border: '1px solid #e2e8f0'
            }}>
              <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', fontWeight: '600', letterSpacing: '0.5px' }}>Days Logged</div>
              <div style={{ fontSize: '28px', fontWeight: '700', color: '#1e293b', marginTop: '4px' }}>{last7WithData.length}<span style={{ fontSize: '16px', fontWeight: '400' }}>/7</span></div>
              <div style={{ fontSize: '12px', color: '#64748b' }}>last 7 days</div>
            </div>
          </div>
        ) : (
          <div style={{ 
            textAlign: 'center', 
            padding: '24px', 
            color: '#64748b',
            background: '#f8fafc',
            borderRadius: '10px'
          }}>
            <div style={{ fontSize: '24px', marginBottom: '8px' }}>📉</div>
            <div style={{ fontWeight: '500' }}>Not enough data</div>
            <div style={{ fontSize: '13px', marginTop: '4px' }}>Client needs to log at least 2 days in the past week</div>
          </div>
        )}
      </Card>

      {/* Profile Summary */}
      <Card title="📋 Profile Summary">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: '16px' }}>
          <div><div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Weight</div><div style={{ fontSize: '16px', fontWeight: '500' }}>{formatWeight(detail.latest_weight?.weight_kg || detail.profile?.weight)}</div></div>
          <div><div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Height</div><div style={{ fontSize: '16px', fontWeight: '500' }}>{formatHeight(detail.profile?.height)}</div></div>
          <div><div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Goal</div><div style={{ fontSize: '16px', fontWeight: '500', textTransform: 'capitalize' }}>{detail.profile?.goal || 'N/A'}</div></div>
          <div><div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Activity (7d)</div><div style={{ fontSize: '16px', fontWeight: '500' }}>{detail.days_logged_last_7}/7 days</div></div>
        </div>
      </Card>

      {/* Daily Professional Note - Visible to client in their Today view */}
      {/* HIDDEN for past clients - only show for active connections */}
      {connectionStatus !== 'disconnected' && (
        <CoachNoteTab token={token} clientId={client.client_user_id} isDisabled={false} />
      )}

      {/* Internal Professional Notes - Private notes only professional can see */}
      {/* HIDDEN for past clients - only show for active connections */}
      {connectionStatus !== 'disconnected' && (
        <ProfessionalNotesSection token={token} clientId={client.client_user_id} isDisabled={false} />
      )}

      {/* Notes History Preview - Shows last 3 notes for quick context */}
      {/* Always visible - serves as read-only history for past clients */}
      <NotesHistoryPreview 
        token={token} 
        clientId={client.client_user_id} 
        onViewAll={() => setShowArchivedModal(true)}
      />

      {/* Archived Notes Modal */}
      <ArchivedNotesModal
        isOpen={showArchivedModal}
        onClose={() => setShowArchivedModal(false)}
        token={token}
        clientId={client.client_user_id}
      />
      
      {/* Professional Disconnect Confirm Modal */}
      {showDisconnectConfirm && (
        <div 
          data-testid="disconnect-confirm-modal"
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
          onClick={() => setShowDisconnectConfirm(false)}
        >
          <div 
            style={{
              background: 'var(--bg-card)',
              borderRadius: '12px',
              padding: '24px',
              maxWidth: '400px',
              width: '90%',
              boxShadow: '0 20px 25px -5px rgba(0,0,0,0.1), 0 10px 10px -5px rgba(0,0,0,0.04)'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ 
              margin: '0 0 12px', 
              fontSize: '18px', 
              fontWeight: '600',
              color: 'var(--text-primary)'
            }}>
              Are you sure you want to disconnect this client?
            </h3>
            <p style={{ 
              margin: '0 0 20px', 
              fontSize: '14px', 
              color: '#6b7280',
              lineHeight: '1.5'
            }}>
              You will keep read-only access to their history. Reconnection requires a new invite code.
            </p>
            <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end' }}>
              <button
                onClick={() => setShowDisconnectConfirm(false)}
                data-testid="disconnect-cancel-btn"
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
                onClick={handleProfessionalDisconnect}
                disabled={disconnectLoading}
                data-testid="disconnect-confirm-btn"
                style={{
                  padding: '10px 20px',
                  background: '#dc2626',
                  color: 'white',
                  border: 'none',
                  borderRadius: '8px',
                  fontSize: '14px',
                  fontWeight: '500',
                  cursor: disconnectLoading ? 'not-allowed' : 'pointer',
                  opacity: disconnectLoading ? 0.7 : 1
                }}
              >
                {disconnectLoading ? 'Disconnecting...' : 'Disconnect'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Export Section - Only shown for CONNECTED clients (not past clients) */}
      {connectionStatus !== 'disconnected' && (
        <ExportTab token={token} clientId={client.client_user_id} clientName={(detail.name || 'Client').replace(/\s+/g, '_')} userId={userId} />
      )}
    </div>
  );
};

// Main Professional Dashboard
function ProfessionalDashboard({ token, user, setCurrentView, setUser }) {
  const [viewingClient, setViewingClient] = useState(null);
  const [showPlansExpanded, setShowPlansExpanded] = useState(false);
  
  // Theme state
  const [theme, setTheme] = useState(getStoredTheme());
  
  // Subscribe to system theme changes
  useEffect(() => {
    const unsubscribe = subscribeToSystemThemeChanges();
    return unsubscribe;
  }, []);
  
  const handleThemeToggle = () => {
    // Cycle through: system -> light -> dark -> system
    const nextTheme = theme === 'system' ? 'light' : theme === 'light' ? 'dark' : 'system';
    setTheme(nextTheme);
    onThemeChange(nextTheme);
  };

  // Check role first (professional account), then plan as fallback (legacy/upgraded)
  const isProfessionalAccount = user?.role === 'professional' || user?.plan === 'professional';
  
  // Trial status
  const trialActive = user?.trial_active === true && !user?.trial_expired;
  const trialDaysLeft = user?.trial_days_left ?? 0;
  const trialExpired = user?.trial_expired === true;
  const hasPaidPlan = user?.subscription_status === 'active'; // Future: when Stripe is integrated
  
  // Access: full access if trial active, paid plan, or demo mode
  const hasFullAccess = trialActive || hasPaidPlan || user?.demo_active;
  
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
    return <ClientDetailView 
      token={token} 
      client={viewingClient} 
      onBack={() => setViewingClient(null)} 
      userId={user?.user_id}
      onClientUpdated={() => {
        setViewingClient(null);
      }}
      readOnly={trialExpired && !hasPaidPlan}
    />;
  }

  return (
    <div style={{ padding: '20px', maxWidth: '900px', margin: '0 auto' }}>
      {/* Aggressive Trial Urgency Banner - Sticky at top */}
      {!hasPaidPlan && (trialActive || trialExpired) && (
        <div 
          data-testid="trial-urgency-banner"
          style={{
            position: 'sticky',
            top: '0',
            zIndex: 100,
            marginBottom: '16px',
            marginLeft: '-20px',
            marginRight: '-20px',
            marginTop: '-20px',
            padding: '12px 20px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '12px',
            // Color based on urgency
            background: trialExpired 
              ? '#dc2626'  // Red - expired
              : trialDaysLeft <= 3 
                ? '#dc2626'  // Red - 3-1 days
                : trialDaysLeft <= 7 
                  ? '#f59e0b'  // Yellow/Amber - 7-4 days
                  : 'transparent',  // >7 days - no aggressive banner
            color: trialExpired || trialDaysLeft <= 7 ? 'white' : 'transparent',
            // Hide if more than 7 days left
            ...(trialDaysLeft > 7 && !trialExpired ? { display: 'none' } : {})
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span style={{ fontSize: '18px' }}>
              {trialExpired ? '🚫' : trialDaysLeft <= 3 ? '🔔' : '⏰'}
            </span>
            <span style={{ fontWeight: '600', fontSize: '14px' }}>
              {trialExpired 
                ? 'Trial expired. Upgrade to continue using Professional features.'
                : trialDaysLeft <= 3
                  ? `Trial ending in ${trialDaysLeft} day${trialDaysLeft !== 1 ? 's' : ''}. Access will be limited after expiry.`
                  : `Your free trial ends in ${trialDaysLeft} days. Upgrade to keep full access.`
              }
            </span>
          </div>
          <button
            onClick={() => setShowPlansExpanded(true)}
            data-testid="trial-urgency-upgrade-btn"
            style={{
              padding: '8px 20px',
              background: trialExpired || trialDaysLeft <= 3 ? 'white' : 'rgba(0,0,0,0.2)',
              color: trialExpired || trialDaysLeft <= 3 ? '#dc2626' : 'white',
              border: 'none',
              borderRadius: '6px',
              fontSize: '13px',
              fontWeight: '700',
              cursor: 'pointer',
              whiteSpace: 'nowrap',
              transition: 'transform 0.15s ease'
            }}
            onMouseOver={(e) => e.target.style.transform = 'scale(1.02)'}
            onMouseOut={(e) => e.target.style.transform = 'scale(1)'}
          >
            Upgrade now
          </button>
        </div>
      )}

      {/* Header with Trial Badge */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '8px', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1 style={{ fontSize: '24px', fontWeight: '600', color: 'var(--text-primary)', marginBottom: '4px' }}>Professional Dashboard</h1>
          
          {/* Trial Badge */}
          {trialActive && !hasPaidPlan && (
            <div 
              data-testid="trial-badge"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '4px 12px',
                background: trialDaysLeft <= 7 ? '#fef3c7' : '#ecfdf5',
                color: trialDaysLeft <= 7 ? '#92400e' : '#065f46',
                borderRadius: '100px',
                fontSize: '12px',
                fontWeight: '600'
              }}
            >
              <span>{trialDaysLeft <= 7 ? '⏰' : '✨'}</span>
              Trial active – {trialDaysLeft} day{trialDaysLeft !== 1 ? 's' : ''} left
            </div>
          )}
          
          {/* Trial Expired Banner */}
          {trialExpired && !hasPaidPlan && (
            <div 
              data-testid="trial-expired-badge"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '4px 12px',
                background: '#fef2f2',
                color: '#991b1b',
                borderRadius: '100px',
                fontSize: '12px',
                fontWeight: '600'
              }}
            >
              <span>⚠️</span>
              Trial expired – Upgrade to continue
            </div>
          )}
        </div>
        
        {/* Theme Toggle */}
        <button
          onClick={handleThemeToggle}
          title={`Theme: ${theme === 'system' ? 'System' : theme === 'light' ? 'Light' : 'Dark'}`}
          style={{
            padding: '8px 12px',
            background: 'var(--bg-section)',
            border: '1px solid var(--border-medium)',
            borderRadius: '8px',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            fontSize: '14px',
            color: 'var(--text-primary)'
          }}
        >
          <span>{theme === 'system' ? '💻' : theme === 'light' ? '☀️' : '🌙'}</span>
          <span style={{ fontSize: '12px' }}>{theme === 'system' ? 'Auto' : theme === 'light' ? 'Light' : 'Dark'}</span>
        </button>
      </div>
      
      <p style={{ fontSize: '14px', color: 'var(--text-secondary)', marginBottom: '16px' }}>
        Manage your invite codes and view client data.
      </p>

      {/* Trial Expired CTA Banner */}
      {trialExpired && !hasPaidPlan && (
        <div 
          data-testid="trial-expired-cta"
          style={{
            background: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
            borderRadius: '12px',
            padding: '20px 24px',
            marginBottom: '24px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '16px'
          }}
        >
          <div>
            <h3 style={{ color: 'white', fontSize: '18px', fontWeight: '600', marginBottom: '4px' }}>
              Your trial has ended
            </h3>
            <p style={{ color: 'rgba(255,255,255,0.85)', fontSize: '14px', margin: 0 }}>
              Upgrade to Professional to continue managing clients and exporting data.
            </p>
          </div>
          <button
            onClick={() => setShowPlansExpanded(!showPlansExpanded)}
            style={{
              padding: '12px 24px',
              background: 'var(--bg-card)',
              color: '#6366f1',
              border: 'none',
              borderRadius: '8px',
              fontSize: '14px',
              fontWeight: '600',
              cursor: 'pointer',
              whiteSpace: 'nowrap'
            }}
          >
            {showPlansExpanded ? 'Hide Plans' : 'Upgrade to Professional Plan'}
          </button>
        </div>
      )}

      {/* Inline Pricing Cards (collapsible) */}
      {(showPlansExpanded || (!hasFullAccess && trialExpired)) && (
        <div 
          data-testid="pricing-cards-section"
          style={{
            background: '#f8fafc',
            borderRadius: '12px',
            padding: '24px',
            marginBottom: '24px',
            border: '1px solid #e2e8f0'
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
            <h2 style={{ fontSize: '18px', fontWeight: '600', color: 'var(--text-primary)', margin: 0 }}>
              Professional Plans
            </h2>
            {hasFullAccess && (
              <button 
                onClick={() => setShowPlansExpanded(false)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontSize: '20px' }}
              >
                ×
              </button>
            )}
          </div>
          
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '20px' }}>
            {/* Monthly Plan */}
            <div 
              data-testid="pro-plan-monthly"
              style={{
                border: '1px solid #e2e8f0',
                borderRadius: '10px',
                padding: '20px',
                background: 'white'
              }}
            >
              <h3 style={{ fontSize: '16px', fontWeight: '600', marginBottom: '4px', color: 'var(--text-primary)' }}>
                Professional Monthly
              </h3>
              <div style={{ fontSize: '28px', fontWeight: '700', marginBottom: '4px', color: 'var(--text-primary)' }}>
                $49
                <span style={{ fontSize: '14px', fontWeight: '400', color: 'var(--text-secondary)' }}>/month</span>
              </div>
              <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '16px' }}>
                Billed monthly
              </p>
              
              <div style={{ marginBottom: '16px' }}>
                {['Unlimited clients (Fair Use)', 'Client dashboard', 'Notes & history', 'PDF/CSV exports', 'Priority support'].map((f, i) => (
                  <div key={i} style={{ display: 'flex', gap: '6px', alignItems: 'center', fontSize: '13px', marginBottom: '6px' }}>
                    <span style={{ color: '#6366f1' }}>✓</span>
                    <span>{f}</span>
                  </div>
                ))}
              </div>

              <button 
                data-testid="pro-plan-monthly-btn"
                onClick={() => toast.info('Payments coming soon')}
                style={{
                  width: '100%',
                  padding: '10px 16px',
                  background: 'var(--bg-card)',
                  color: '#6366f1',
                  border: '2px solid #6366f1',
                  borderRadius: '8px',
                  fontSize: '14px',
                  fontWeight: '600',
                  cursor: 'pointer'
                }}
              >
                Upgrade Monthly
              </button>
            </div>

            {/* Yearly Plan */}
            <div 
              data-testid="pro-plan-yearly"
              style={{
                border: '2px solid #6366f1',
                borderRadius: '10px',
                padding: '20px',
                background: 'var(--bg-card)',
                position: 'relative'
              }}
            >
              <div style={{
                position: 'absolute',
                top: '-10px',
                left: '50%',
                transform: 'translateX(-50%)',
                background: '#6366f1',
                color: 'white',
                padding: '2px 12px',
                borderRadius: '100px',
                fontSize: '10px',
                fontWeight: '600'
              }}>
                BEST VALUE
              </div>
              
              <h3 style={{ fontSize: '16px', fontWeight: '600', marginBottom: '4px', color: 'var(--text-primary)' }}>
                Professional Yearly
              </h3>
              <div style={{ fontSize: '28px', fontWeight: '700', marginBottom: '2px', color: 'var(--text-primary)' }}>
                $490
                <span style={{ fontSize: '14px', fontWeight: '400', color: 'var(--text-secondary)' }}>/year</span>
              </div>
              <p style={{ fontSize: '12px', color: '#10b981', fontWeight: '600', marginBottom: '16px' }}>
                Save $98 (2 months free)
              </p>
              
              <div style={{ marginBottom: '16px' }}>
                {['Unlimited clients (Fair Use)', 'Client dashboard', 'Notes & history', 'PDF/CSV exports', 'Priority support'].map((f, i) => (
                  <div key={i} style={{ display: 'flex', gap: '6px', alignItems: 'center', fontSize: '13px', marginBottom: '6px' }}>
                    <span style={{ color: '#6366f1' }}>✓</span>
                    <span>{f}</span>
                  </div>
                ))}
              </div>

              <button 
                data-testid="pro-plan-yearly-btn"
                onClick={() => toast.info('Payments coming soon')}
                style={{
                  width: '100%',
                  padding: '10px 16px',
                  background: '#6366f1',
                  color: 'white',
                  border: 'none',
                  borderRadius: '8px',
                  fontSize: '14px',
                  fontWeight: '600',
                  cursor: 'pointer'
                }}
              >
                Upgrade Yearly
              </button>
            </div>
          </div>
          
          <p style={{ fontSize: '11px', color: 'var(--text-muted)', textAlign: 'center', marginTop: '16px', marginBottom: 0 }}>
            Mock billing UI for testing. Payments are not enabled yet.
          </p>
        </div>
      )}

      {/* Show Plans Button (when trial active) */}
      {hasFullAccess && !showPlansExpanded && (
        <div style={{ marginBottom: '20px' }}>
          <button
            onClick={() => setShowPlansExpanded(true)}
            data-testid="show-plans-btn"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '8px 14px',
              background: 'var(--bg-card)',
              color: '#6366f1',
              border: '1px solid #c7d2fe',
              borderRadius: '8px',
              fontSize: '13px',
              fontWeight: '500',
              cursor: 'pointer'
            }}
          >
            <span>💳</span> View Professional Plans
          </button>
        </div>
      )}

      {/* Read-only overlay message for expired trial */}
      {trialExpired && !hasPaidPlan && (
        <div style={{
          background: '#fef2f2',
          border: '1px solid #fecaca',
          borderRadius: '8px',
          padding: '12px 16px',
          marginBottom: '20px',
          fontSize: '13px',
          color: '#991b1b'
        }}>
          <strong>Read-only mode:</strong> Your trial has expired. Upgrade to add new clients, create notes, or export data.
        </div>
      )}

      <InviteCodesSection token={token} disabled={trialExpired && !hasPaidPlan} />
      <ClientsSection token={token} onViewClient={setViewingClient} disabled={trialExpired && !hasPaidPlan} />
    </div>
  );
}

export default ProfessionalDashboard;
