import React, { useState } from 'react';

const API_URL = process.env.REACT_APP_BACKEND_URL;

function ProfessionalTrialOnboarding({ token, user, setUser, setCurrentView }) {
  const [acknowledged, setAcknowledged] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleComplete = async (skipped = false) => {
    setLoading(true);
    setError('');

    try {
      const response = await fetch(`${API_URL}/api/professional/complete-trial-onboarding`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        }
      });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.detail || 'Failed to complete onboarding');
      }

      // Update user state with completed flag
      setUser(prev => ({
        ...prev,
        pro_trial_onboarding_completed: true
      }));

      // Redirect to professional dashboard
      setCurrentView('professional-dashboard');
    } catch (err) {
      console.error('Error completing trial onboarding:', err);
      setError(err.message || 'Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const trialDaysLeft = user?.trial_days_left || 60;

  return (
    <div style={{
      minHeight: '100vh',
      background: 'linear-gradient(135deg, #f0fdf4 0%, #ecfdf5 50%, #d1fae5 100%)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '20px'
    }}>
      <div style={{
        background: 'white',
        borderRadius: '24px',
        padding: '48px',
        maxWidth: '560px',
        width: '100%',
        boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.15)',
        textAlign: 'center'
      }}>
        {/* Celebration Icon */}
        <div style={{
          fontSize: '64px',
          marginBottom: '24px'
        }}>
          🎉
        </div>

        {/* Title */}
        <h1 style={{
          fontSize: '28px',
          fontWeight: '700',
          color: '#065f46',
          marginBottom: '8px',
          lineHeight: '1.3'
        }}>
          2 Months Free Trial
        </h1>
        <p style={{
          fontSize: '18px',
          color: '#047857',
          marginBottom: '32px',
          fontWeight: '500'
        }}>
          Full Professional Access
        </p>

        {/* Benefits List */}
        <div style={{
          background: '#f0fdf4',
          borderRadius: '16px',
          padding: '24px',
          marginBottom: '32px',
          textAlign: 'left'
        }}>
          <h3 style={{
            fontSize: '14px',
            fontWeight: '600',
            color: '#065f46',
            textTransform: 'uppercase',
            letterSpacing: '0.5px',
            marginBottom: '16px'
          }}>
            What&apos;s included:
          </h3>
          <ul style={{
            listStyle: 'none',
            padding: 0,
            margin: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: '12px'
          }}>
              {[
              'Unlimited clients (fair use)',
              'Daily & internal notes for each client',
              'PDF & CSV reports and exports',
              'Client insights and analytics',
              'Full access for 60 days'
            ].map((benefit, index) => (
              <li key={index} style={{
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
                fontSize: '15px',
                color: '#374151'
              }}>
                <span style={{
                  width: '24px',
                  height: '24px',
                  background: '#10b981',
                  borderRadius: '50%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0
                }}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="20 6 9 17 4 12"></polyline>
                  </svg>
                </span>
                {benefit}
              </li>
            ))}
          </ul>
        </div>

        {/* What happens after */}
        <div style={{
          background: '#fef3c7',
          borderRadius: '12px',
          padding: '16px',
          marginBottom: '28px',
          textAlign: 'left'
        }}>
          <p style={{
            fontSize: '14px',
            color: '#92400e',
            margin: 0,
            display: 'flex',
            alignItems: 'flex-start',
            gap: '10px'
          }}>
            <span style={{ fontSize: '18px' }}>⏰</span>
            <span>
              <strong>After your trial ends:</strong> Your dashboard will become read-only until you upgrade to a Professional plan.
            </span>
          </p>
        </div>

        {/* Acknowledgment Checkbox */}
        <label style={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: '12px',
          marginBottom: '24px',
          cursor: 'pointer',
          textAlign: 'left',
          padding: '16px',
          background: acknowledged ? '#ecfdf5' : '#f9fafb',
          borderRadius: '12px',
          border: acknowledged ? '2px solid #10b981' : '2px solid #e5e7eb',
          transition: 'all 0.2s ease'
        }}>
          <input
            type="checkbox"
            checked={acknowledged}
            onChange={(e) => setAcknowledged(e.target.checked)}
            style={{
              width: '20px',
              height: '20px',
              marginTop: '2px',
              accentColor: '#10b981',
              cursor: 'pointer'
            }}
            data-testid="trial-acknowledge-checkbox"
          />
          <span style={{
            fontSize: '14px',
            color: '#374151',
            lineHeight: '1.5'
          }}>
            I understand that after 2 months I will need to upgrade to continue using Professional features
          </span>
        </label>

        {/* Error Message */}
        {error && (
          <div style={{
            background: '#fef2f2',
            color: '#dc2626',
            padding: '12px 16px',
            borderRadius: '8px',
            marginBottom: '16px',
            fontSize: '14px'
          }}>
            {error}
          </div>
        )}

        {/* Primary Button */}
        <button
          onClick={() => handleComplete(false)}
          disabled={!acknowledged || loading}
          data-testid="start-trial-btn"
          style={{
            width: '100%',
            padding: '16px 24px',
            fontSize: '16px',
            fontWeight: '600',
            color: 'white',
            background: acknowledged ? '#10b981' : '#9ca3af',
            border: 'none',
            borderRadius: '12px',
            cursor: acknowledged && !loading ? 'pointer' : 'not-allowed',
            transition: 'all 0.2s ease',
            marginBottom: '12px',
            opacity: loading ? 0.7 : 1
          }}
        >
          {loading ? 'Starting...' : '🚀 Start Free Trial'}
        </button>

        {/* Secondary Button */}
        <button
          onClick={() => handleComplete(true)}
          disabled={loading}
          data-testid="skip-trial-onboarding-btn"
          style={{
            width: '100%',
            padding: '12px 24px',
            fontSize: '14px',
            fontWeight: '500',
            color: '#6b7280',
            background: 'transparent',
            border: 'none',
            borderRadius: '8px',
            cursor: loading ? 'not-allowed' : 'pointer',
            transition: 'all 0.2s ease'
          }}
        >
          Skip for now
        </button>

        {/* Trial Counter */}
        <p style={{
          marginTop: '24px',
          fontSize: '13px',
          color: '#9ca3af'
        }}>
          Your trial starts today • {trialDaysLeft} days remaining
        </p>
      </div>
    </div>
  );
}

export default ProfessionalTrialOnboarding;
