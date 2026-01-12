import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { toast } from './Toast';

const API_URL = process.env.REACT_APP_BACKEND_URL;

// Unified cooldown duration for all exports (PDF + CSV)
const EXPORT_COOLDOWN_SECONDS = 30;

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
            style={{ padding: '8px 16px', background: 'white', border: '1px solid #d1d5db', borderRadius: '6px', cursor: 'pointer', fontSize: '13px', color: 'var(--text-secondary)' }}>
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
                    <button onClick={() => copyCode(c.code)} style={{ padding: '6px 12px', background: 'white', border: '1px solid #d1d5db', borderRadius: '6px', cursor: 'pointer', fontSize: '12px' }}>Copy</button>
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

// Memoized Client Row component to prevent unnecessary rerenders
const ClientRow = React.memo(({ client, onViewClient }) => {
  // Generate stable key with fallback
  const stableKey = client.client_user_id || `${client.email}-${client.linked_at || 'unknown'}`;
  
  if (!client.client_user_id && process.env.NODE_ENV === 'development') {
    console.warn('[ClientRow] Missing client_user_id, using fallback key:', stableKey);
  }
  
  return (
    <div 
      data-testid={`client-${stableKey}`}
      style={{ 
        display: 'flex', 
        justifyContent: 'space-between', 
        alignItems: 'center', 
        padding: '14px 16px', 
        background: 'white', 
        borderRadius: '8px', 
        border: '1px solid #e5e7eb',
        // Prevent layout shift during filter
        contain: 'layout'
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: '500', color: 'var(--text-primary)' }}>{client.name || 'Unnamed Client'}</div>
        <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>{client.email}</div>
        <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>
          {client.days_logged_last_7 > 0 ? `${client.days_logged_last_7} days logged (last 7 days)` : 'No recent activity'}
          {client.last_log_date && ` • Last: ${client.last_log_date}`}
        </div>
      </div>
      <button 
        data-testid={`view-client-${stableKey}`} 
        onClick={() => onViewClient(client)}
        style={{ 
          padding: '8px 16px', 
          background: 'var(--brand-primary)', 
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

// Clients List Section - optimized to prevent iOS Safari scroll jumps
const ClientsSection = ({ token, onViewClient }) => {
  const [clients, setClients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const searchInputRef = useRef(null);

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

  // Debounce search query (200ms delay) - input value updates immediately, filtering is debounced
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery);
    }, 200);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Filter clients based on debounced search query (memoized, preserves original order)
  const filteredClients = useMemo(() => {
    if (!debouncedSearch.trim()) return clients;
    const query = debouncedSearch.toLowerCase();
    // Filter without sorting to preserve original order and prevent reorder jumps
    return clients.filter(client => {
      const name = (client.name || '').toLowerCase();
      const email = (client.email || '').toLowerCase();
      return name.includes(query) || email.includes(query);
    });
  }, [clients, debouncedSearch]);

  // Stable callback ref - never changes
  const handleSearchChange = useCallback((e) => {
    setSearchQuery(e.target.value);
  }, []);

  // Memoize onViewClient wrapper to prevent ClientRow rerenders
  const handleViewClient = useCallback((client) => {
    onViewClient(client);
  }, [onViewClient]);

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
    <Card title="👥 Your Clients">
      {/* Search Input Container - ALWAYS rendered, stable structure */}
      <div style={{ 
        marginBottom: '16px', 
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
            <p>No clients found matching "{debouncedSearch}"</p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {filteredClients.map((client) => (
              <ClientRow 
                key={client.client_user_id || `${client.email}-${client.linked_at || 'unknown'}`}
                client={client} 
                onViewClient={handleViewClient} 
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
        minHeight: '20px'
      }}>
        {debouncedSearch 
          ? `Showing ${filteredClients.length} of ${clients.length} client${clients.length !== 1 ? 's' : ''}` 
          : `Total: ${clients.length} client${clients.length !== 1 ? 's' : ''}`
        }
      </div>
    </Card>
  );
};

// Professional Note Tab - Professional writes notes for clients, clients read them
// SECURITY: Professional can only access notes for clients linked to them
// Daily Professional Note Tab - Visible to client, with edit window and archive
const CoachNoteTab = ({ token, clientId }) => {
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
  const isEditDisabled = hasExistingNote && !canEdit;
  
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
      
      {/* Edit locked message */}
      {isEditDisabled && (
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
      
      {/* Action buttons */}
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
            background: 'white',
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
                  background: '#f3f4f6',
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
const ProfessionalNotesSection = ({ token, clientId }) => {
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
  const isEditDisabled = hasExistingNote && !canEdit;
  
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
      
      {/* Edit locked message */}
      {isEditDisabled && (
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
      
      {/* Action buttons */}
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
            background: 'white',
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
                  background: '#f3f4f6',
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

  return (
    <Card title="📋 Internal Professional Notes (private)">
      <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '16px' }}>
        Private notes for professionals only. Clients cannot see these.
      </p>
      
      {/* Add note form */}
      <div style={{ marginBottom: '20px', padding: '16px', background: '#f9fafb', borderRadius: '8px' }}>
        <div style={{ marginBottom: '12px' }}>
          <label style={{ display: 'block', fontSize: '13px', fontWeight: '500', color: 'var(--text-secondary)', marginBottom: '6px' }}>
            New Note ({charCount}/2000)
          </label>
          <textarea
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            placeholder="Write a note about this client..."
            maxLength={2000}
            rows={3}
            style={{
              ...inputStyle,
              resize: 'vertical',
              fontFamily: 'inherit',
              minHeight: '80px'
            }}
            data-testid="prof-note-textarea"
          />
        </div>
        
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '14px' }}>
            <input
              type="checkbox"
              checked={isImportant}
              onChange={(e) => setIsImportant(e.target.checked)}
              style={{ width: '16px', height: '16px', cursor: 'pointer' }}
              data-testid="prof-note-important-checkbox"
            />
            <span style={{ color: isImportant ? '#dc2626' : 'var(--text-secondary)' }}>
              ⚠️ Mark as Important
            </span>
          </label>
          
          <button
            onClick={handleAddNote}
            disabled={submitting || !noteText.trim()}
            style={{
              padding: '10px 20px',
              background: (submitting || !noteText.trim()) ? '#9ca3af' : '#2563eb',
              color: 'white',
              border: 'none',
              borderRadius: '8px',
              fontSize: '14px',
              fontWeight: '500',
              cursor: (submitting || !noteText.trim()) ? 'not-allowed' : 'pointer',
              opacity: (submitting || !noteText.trim()) ? 0.6 : 1
            }}
            data-testid="prof-note-add-btn"
          >
            {submitting ? 'Adding...' : 'Add Note'}
          </button>
        </div>
      </div>
      
      {/* Notes list */}
      <div style={{ minHeight: '100px' }}>
        {loading ? (
          <div style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: '20px' }}>
            Loading notes...
          </div>
        ) : notes.length === 0 ? (
          <div style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: '20px', fontStyle: 'italic' }}>
            No notes yet
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {notes.map((note) => (
              <div
                key={note.note_id}
                style={{
                  padding: '12px 16px',
                  background: note.is_important ? '#fef2f2' : 'white',
                  border: `1px solid ${note.is_important ? '#fecaca' : '#e5e7eb'}`,
                  borderRadius: '8px',
                  borderLeft: note.is_important ? '4px solid #dc2626' : '4px solid #e5e7eb'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px', flexWrap: 'wrap', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    {note.is_important && (
                      <span style={{
                        background: '#dc2626',
                        color: 'white',
                        fontSize: '11px',
                        fontWeight: '600',
                        padding: '2px 8px',
                        borderRadius: '4px'
                      }}>
                        IMPORTANT
                      </span>
                    )}
                    <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                      {formatDate(note.created_at)}
                      {note.updated_at && note.updated_at !== note.created_at && ' (edited)'}
                    </span>
                  </div>
                  
                  {/* Action buttons */}
                  <div style={{ display: 'flex', gap: '8px' }}>
                    {note.can_edit ? (
                      <button
                        onClick={() => {
                          setEditingNoteId(note.note_id);
                          setEditText(note.note_text);
                          setEditImportant(note.is_important);
                        }}
                        style={{
                          padding: '4px 10px',
                          background: '#eff6ff',
                          color: '#2563eb',
                          border: '1px solid #bfdbfe',
                          borderRadius: '6px',
                          fontSize: '12px',
                          cursor: 'pointer'
                        }}
                      >
                        Edit (15 min window)
                      </button>
                    ) : (
                      <span style={{ fontSize: '11px', color: '#9ca3af', fontStyle: 'italic' }}>
                        Edit locked
                      </span>
                    )}
                    <button
                      onClick={() => setShowArchiveModal(note.note_id)}
                      style={{
                        padding: '4px 10px',
                        background: '#fef2f2',
                        color: '#dc2626',
                        border: '1px solid #fecaca',
                        borderRadius: '6px',
                        fontSize: '12px',
                        cursor: 'pointer'
                      }}
                    >
                      Archive
                    </button>
                  </div>
                </div>
                
                {/* Edit mode or display mode */}
                {editingNoteId === note.note_id ? (
                  <div style={{ marginTop: '8px' }}>
                    <textarea
                      value={editText}
                      onChange={(e) => setEditText(e.target.value)}
                      maxLength={2000}
                      style={{
                        ...inputStyle,
                        minHeight: '80px',
                        resize: 'vertical',
                        fontFamily: 'inherit',
                        marginBottom: '8px'
                      }}
                    />
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '13px' }}>
                        <input
                          type="checkbox"
                          checked={editImportant}
                          onChange={(e) => setEditImportant(e.target.checked)}
                          style={{ width: '14px', height: '14px' }}
                        />
                        <span style={{ color: editImportant ? '#dc2626' : 'var(--text-secondary)' }}>Important</span>
                      </label>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        <button
                          onClick={() => setEditingNoteId(null)}
                          style={{
                            padding: '6px 12px',
                            background: '#f3f4f6',
                            border: 'none',
                            borderRadius: '6px',
                            fontSize: '13px',
                            cursor: 'pointer'
                          }}
                        >
                          Cancel
                        </button>
                        <button
                          onClick={async () => {
                            const trimmed = editText.trim();
                            if (!trimmed) {
                              toast.error('Note cannot be empty');
                              return;
                            }
                            try {
                              const response = await fetch(
                                `${API_URL}/api/professional/clients/${clientId}/notes/${note.note_id}`,
                                {
                                  method: 'PUT',
                                  headers: {
                                    'Authorization': `Bearer ${token}`,
                                    'Content-Type': 'application/json'
                                  },
                                  body: JSON.stringify({ note_text: trimmed, is_important: editImportant })
                                }
                              );
                              if (response.ok) {
                                toast.success('Note updated');
                                setNotes(prev => {
                                  const updated = prev.map(n => 
                                    n.note_id === note.note_id 
                                      ? { ...n, note_text: trimmed, is_important: editImportant, updated_at: new Date().toISOString() }
                                      : n
                                  );
                                  return updated.sort((a, b) => {
                                    if (a.is_important !== b.is_important) return b.is_important ? 1 : -1;
                                    return new Date(b.created_at) - new Date(a.created_at);
                                  });
                                });
                                setEditingNoteId(null);
                              } else {
                                const error = await response.json();
                                toast.error(error.detail || 'Failed to update');
                              }
                            } catch (err) {
                              toast.error('Failed to update note');
                            }
                          }}
                          style={{
                            padding: '6px 12px',
                            background: '#2563eb',
                            color: 'white',
                            border: 'none',
                            borderRadius: '6px',
                            fontSize: '13px',
                            cursor: 'pointer'
                          }}
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <p style={{
                    margin: 0,
                    fontSize: '14px',
                    color: 'var(--text-primary)',
                    lineHeight: '1.5',
                    whiteSpace: 'pre-wrap'
                  }}>
                    {note.note_text}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
      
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
            background: 'white',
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
                onClick={() => setShowArchiveModal(null)}
                style={{
                  flex: 1,
                  padding: '10px',
                  background: '#f3f4f6',
                  border: 'none',
                  borderRadius: '8px',
                  cursor: 'pointer'
                }}
              >
                Cancel
              </button>
              <button
                onClick={async () => {
                  setArchivingNoteId(showArchiveModal);
                  try {
                    const response = await fetch(
                      `${API_URL}/api/professional/clients/${clientId}/notes/${showArchiveModal}/archive`,
                      {
                        method: 'POST',
                        headers: { 'Authorization': `Bearer ${token}` }
                      }
                    );
                    if (response.ok) {
                      toast.success('Note archived');
                      setNotes(prev => prev.filter(n => n.note_id !== showArchiveModal));
                      setShowArchiveModal(null);
                    } else {
                      const error = await response.json();
                      toast.error(error.detail || 'Failed to archive');
                    }
                  } catch (err) {
                    toast.error('Failed to archive note');
                  } finally {
                    setArchivingNoteId(null);
                  }
                }}
                disabled={archivingNoteId === showArchiveModal}
                style={{
                  flex: 1,
                  padding: '10px',
                  background: '#dc2626',
                  color: 'white',
                  border: 'none',
                  borderRadius: '8px',
                  cursor: archivingNoteId === showArchiveModal ? 'not-allowed' : 'pointer'
                }}
              >
                {archivingNoteId === showArchiveModal ? 'Archiving...' : 'Archive'}
              </button>
            </div>
          </div>
        </div>
      )}
    </Card>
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

  // Input style for form elements
  const inputStyle = {
    width: '100%',
    padding: '10px 12px',
    borderRadius: '8px',
    border: '1px solid var(--border-color, #d1d5db)',
    fontSize: '14px',
    boxSizing: 'border-box'
  };
  
  const labelStyle = {
    display: 'block',
    marginBottom: '6px',
    fontWeight: '500',
    fontSize: '13px'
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
        background: '#f0f9ff', 
        border: '1px solid #bae6fd', 
        borderRadius: '8px', 
        padding: '12px 16px', 
        marginBottom: '16px',
        display: 'flex',
        alignItems: 'flex-start',
        gap: '10px'
      }}>
        <span style={{ fontSize: '16px' }}>ℹ️</span>
        <p style={{ fontSize: '13px', color: '#0369a1', margin: 0, lineHeight: '1.5' }}>
          All exports use live client data. Select the report type and date range below.
        </p>
      </div>

      {/* Cooldown indicator - for all exports */}
      {cooldownSeconds > 0 && (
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
const ClientDetailView = ({ token, client, onBack, userId }) => {
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);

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

  // Use client's unit system preference (not professional's)
  // Backend sends: units_system = 'metric' | 'us'
  const unitsSystem = detail.profile?.units_system;
  // Treat 'us' and 'imperial' as imperial; 'metric' or missing as metric
  const isImperial = unitsSystem === 'us' || unitsSystem === 'imperial';
  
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
          <div><div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Height</div><div style={{ fontSize: '16px', fontWeight: '500' }}>{formatHeight(detail.profile?.height)}</div></div>
          <div><div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Goal</div><div style={{ fontSize: '16px', fontWeight: '500', textTransform: 'capitalize' }}>{detail.profile?.goal || 'N/A'}</div></div>
          <div><div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Activity (7d)</div><div style={{ fontSize: '16px', fontWeight: '500' }}>{detail.days_logged_last_7}/7 days</div></div>
        </div>
      </Card>

      {/* Daily Professional Note - Visible to client in their Today view */}
      <CoachNoteTab token={token} clientId={client.client_user_id} />

      {/* Internal Professional Notes - Private notes only professional can see */}
      <ProfessionalNotesSection token={token} clientId={client.client_user_id} />

      {/* Export Section - Primary action for professionals */}
      <ExportTab token={token} clientId={client.client_user_id} clientName={(detail.name || 'Client').replace(/\s+/g, '_')} userId={userId} />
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
    return <ClientDetailView token={token} client={viewingClient} onBack={() => setViewingClient(null)} userId={user?.user_id} />;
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
