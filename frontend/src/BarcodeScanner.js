import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import './BarcodeScanner.css';

const API_URL = process.env.REACT_APP_BACKEND_URL || '';

export function BarcodeScanner({ isOpen, onClose, onProductFound, onOpenFoodSearch, token }) {
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState('');
  const [manualBarcode, setManualBarcode] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [notFoundBarcode, setNotFoundBarcode] = useState(null);
  const [showNutritionForm, setShowNutritionForm] = useState(false);
  
  const scannerRef = useRef(null);
  const html5QrCodeRef = useRef(null);
  const isInitializedRef = useRef(false);

  // Cleanup scanner
  const cleanupScanner = useCallback(async () => {
    if (html5QrCodeRef.current) {
      try {
        const state = html5QrCodeRef.current.getState();
        if (state === 2) { // SCANNING
          await html5QrCodeRef.current.stop();
        }
      } catch (e) {
        console.log('[Scanner] Cleanup error:', e.message);
      }
      html5QrCodeRef.current = null;
    }
    isInitializedRef.current = false;
  }, []);

  // Initialize scanner
  const initScanner = useCallback(async () => {
    if (isInitializedRef.current || !scannerRef.current) return;
    
    isInitializedRef.current = true;
    setError('');
    
    try {
      const html5QrCode = new Html5Qrcode("barcode-reader");
      html5QrCodeRef.current = html5QrCode;

      const config = {
        fps: 10,
        qrbox: { width: 250, height: 150 },
        aspectRatio: 1.5,
      };

      await html5QrCode.start(
        { facingMode: "environment" },
        config,
        onScanSuccess,
        () => {} // Ignore scan failures
      );
      
      setScanning(true);
      console.log('[Scanner] Started successfully');
    } catch (err) {
      console.error('[Scanner] Init error:', err);
      isInitializedRef.current = false;
      
      if (err.message?.includes('Permission')) {
        setError('Camera permission denied. Please allow camera access.');
      } else if (err.message?.includes('not found') || err.message?.includes('Requested device')) {
        setError('No camera found on this device.');
      } else {
        setError('Could not start camera. Try manual entry below.');
      }
    }
  }, []);

  // Handle successful scan
  const onScanSuccess = async (decodedText) => {
    console.log('[Scanner] Scanned:', decodedText);
    
    // Stop scanner to prevent multiple scans
    if (html5QrCodeRef.current) {
      try {
        await html5QrCodeRef.current.stop();
      } catch (e) {}
    }
    
    setScanning(false);
    await lookupBarcode(decodedText);
  };

  // Lookup barcode in database
  const lookupBarcode = async (barcode) => {
    setLookingUp(true);
    setError('');
    
    try {
      const response = await fetch(`${API_URL}/api/barcode/lookup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ barcode })
      });

      if (response.ok) {
        const product = await response.json();
        console.log('[Scanner] Product found:', product.product_name);
        await cleanupScanner();
        onProductFound(product);
        onClose();
      } else if (response.status === 404) {
        console.log('[Scanner] Product not found');
        setNotFoundBarcode(barcode);
      } else {
        const errorData = await response.json().catch(() => ({}));
        setError(errorData.detail || 'Lookup failed');
        // Allow retry
        if (html5QrCodeRef.current && !scanning) {
          initScanner();
        }
      }
    } catch (err) {
      console.error('[Scanner] Network error:', err);
      setError('Network error. Please try again.');
    } finally {
      setLookingUp(false);
    }
  };

  // Manual barcode submit
  const handleManualSubmit = async (e) => {
    e.preventDefault();
    if (!manualBarcode.trim() || lookingUp) return;
    
    // Stop scanner if running
    if (html5QrCodeRef.current) {
      try {
        await html5QrCodeRef.current.stop();
      } catch (e) {}
    }
    setScanning(false);
    
    await lookupBarcode(manualBarcode.trim());
  };

  // Close handler
  const handleClose = async () => {
    await cleanupScanner();
    onClose();
  };

  // Scan another
  const handleScanAnother = () => {
    setNotFoundBarcode(null);
    setShowNutritionForm(false);
    setError('');
    setManualBarcode('');
    initScanner();
  };

  // Search food database
  const handleSearchFood = async () => {
    await cleanupScanner();
    if (onOpenFoodSearch) {
      onOpenFoodSearch(notFoundBarcode);
    }
    onClose();
  };

  // Initialize when opened
  useEffect(() => {
    if (isOpen && scannerRef.current && !isInitializedRef.current) {
      // Small delay to ensure DOM is ready
      const timer = setTimeout(() => {
        initScanner();
      }, 100);
      return () => clearTimeout(timer);
    }
  }, [isOpen, initScanner]);

  // Cleanup on unmount or close
  useEffect(() => {
    return () => {
      cleanupScanner();
    };
  }, [cleanupScanner]);

  if (!isOpen) return null;

  // Nutrition form for not found products
  if (showNutritionForm && notFoundBarcode) {
    return (
      <NutritionForm 
        barcode={notFoundBarcode}
        token={token}
        onSave={(product) => {
          onProductFound(product);
          onClose();
        }}
        onCancel={() => setShowNutritionForm(false)}
        onClose={handleClose}
      />
    );
  }

  // Not found view
  if (notFoundBarcode) {
    return (
      <div className="barcode-modal-overlay" onClick={handleClose}>
        <div className="barcode-modal-content" onClick={e => e.stopPropagation()}>
          <div className="barcode-modal-header">
            <h2 className="heading-3">Product Not Found</h2>
            <button className="modal-close" onClick={handleClose}>×</button>
          </div>
          <div className="barcode-modal-body" style={{ textAlign: 'center', padding: '40px 24px' }}>
            <div style={{ fontSize: '48px', marginBottom: '16px' }}>🔍</div>
            <p style={{ color: 'var(--text-secondary)', marginBottom: '8px' }}>Barcode:</p>
            <p style={{ fontWeight: '600', fontSize: '18px', marginBottom: '24px' }}>{notFoundBarcode}</p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <button className="btn-primary" onClick={() => setShowNutritionForm(true)}>
                Enter Nutrition from Label
              </button>
              <button className="btn-secondary" onClick={handleSearchFood}>
                Search Food Database
              </button>
              <button className="btn-secondary" onClick={handleScanAnother}>
                Scan Another
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="barcode-modal-overlay" onClick={handleClose}>
      <div className="barcode-modal-content" onClick={e => e.stopPropagation()}>
        <div className="barcode-modal-header">
          <h2 className="heading-3">Scan Barcode</h2>
          <button className="modal-close" onClick={handleClose}>×</button>
        </div>

        <div className="barcode-modal-body">
          {error && (
            <div className="barcode-error">
              <p>{error}</p>
              <button className="btn-secondary btn-small" onClick={handleScanAnother}>
                Try Again
              </button>
            </div>
          )}

          {/* Fixed-size camera box - prevents layout shift */}
          <div className="barcode-camera-box">
            {/* Placeholder shown before/during camera init */}
            {!scanning && !lookingUp && (
              <div className="barcode-camera-placeholder">
                <div className="spinner"></div>
                <p>Starting camera...</p>
              </div>
            )}
            
            {/* Scanner container - always rendered, video fills this */}
            <div 
              id="barcode-reader" 
              ref={scannerRef}
            />
            
            {/* Looking up overlay */}
            {lookingUp && (
              <div className="barcode-lookup-overlay">
                Looking up product...
              </div>
            )}
          </div>

          <div className="barcode-instructions">
            <p>📱 Point your camera at a product barcode</p>
          </div>

          {/* Manual entry - stable section */}
          <div className="barcode-manual-entry">
            <p>Or enter barcode manually:</p>
            <form onSubmit={handleManualSubmit} className="input-row">
              <input
                type="text"
                value={manualBarcode}
                onChange={(e) => setManualBarcode(e.target.value)}
                placeholder="Enter barcode number"
              />
              <button 
                type="submit" 
                className="btn-primary"
                disabled={!manualBarcode.trim() || lookingUp}
              >
                Look Up
              </button>
            </form>
          </div>
        </div>

        <div className="barcode-modal-footer">
          <button className="btn-secondary" onClick={handleClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

// Nutrition form component
function NutritionForm({ barcode, token, onSave, onCancel, onClose }) {
  const [productName, setProductName] = useState('');
  const [calories, setCalories] = useState('');
  const [protein, setProtein] = useState('');
  const [carbs, setCarbs] = useState('');
  const [fats, setFats] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const API_URL = process.env.REACT_APP_BACKEND_URL || '';

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!productName.trim() || !calories) return;
    
    setSaving(true);
    setError('');
    
    try {
      const response = await fetch(`${API_URL}/api/barcode/custom-nutrition`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          barcode,
          product_name: productName.trim(),
          calories_per_100g: parseFloat(calories),
          protein_per_100g: parseFloat(protein) || 0,
          carbs_per_100g: parseFloat(carbs) || 0,
          fats_per_100g: parseFloat(fats) || 0
        })
      });

      if (response.ok) {
        const product = await response.json();
        onSave(product);
      } else {
        const errData = await response.json().catch(() => ({}));
        setError(errData.detail || 'Failed to save');
      }
    } catch (err) {
      setError('Network error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="barcode-modal-overlay" onClick={onClose}>
      <div className="barcode-modal-content" onClick={e => e.stopPropagation()}>
        <div className="barcode-modal-header">
          <h2 className="heading-3">Add Nutrition Info</h2>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <form onSubmit={handleSubmit}>
          <div className="barcode-modal-body">
            <p style={{ fontSize: '14px', color: 'var(--text-secondary)', marginBottom: '16px' }}>
              Barcode: {barcode}
            </p>
            
            {error && (
              <div className="barcode-error">
                <p>{error}</p>
              </div>
            )}

            <div style={{ marginBottom: '16px' }}>
              <label style={{ display: 'block', fontWeight: '500', marginBottom: '4px' }}>Product Name *</label>
              <input
                type="text"
                value={productName}
                onChange={(e) => setProductName(e.target.value)}
                placeholder="e.g. Greek Yogurt"
                required
                style={{ width: '100%', padding: '12px', border: '1px solid var(--border-medium)', borderRadius: '8px', fontSize: '16px' }}
              />
            </div>

            <div style={{ marginBottom: '16px' }}>
              <label style={{ display: 'block', fontWeight: '500', marginBottom: '4px' }}>Calories per 100g *</label>
              <input
                type="number"
                value={calories}
                onChange={(e) => setCalories(e.target.value)}
                placeholder="e.g. 97"
                min="0"
                required
                style={{ width: '100%', padding: '12px', border: '1px solid var(--border-medium)', borderRadius: '8px', fontSize: '16px' }}
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px', marginBottom: '16px' }}>
              <div>
                <label style={{ display: 'block', fontWeight: '500', marginBottom: '4px', fontSize: '14px' }}>Protein (g)</label>
                <input
                  type="number"
                  value={protein}
                  onChange={(e) => setProtein(e.target.value)}
                  placeholder="0"
                  min="0"
                  step="0.1"
                  style={{ width: '100%', padding: '12px', border: '1px solid var(--border-medium)', borderRadius: '8px', fontSize: '16px' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontWeight: '500', marginBottom: '4px', fontSize: '14px' }}>Carbs (g)</label>
                <input
                  type="number"
                  value={carbs}
                  onChange={(e) => setCarbs(e.target.value)}
                  placeholder="0"
                  min="0"
                  step="0.1"
                  style={{ width: '100%', padding: '12px', border: '1px solid var(--border-medium)', borderRadius: '8px', fontSize: '16px' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontWeight: '500', marginBottom: '4px', fontSize: '14px' }}>Fats (g)</label>
                <input
                  type="number"
                  value={fats}
                  onChange={(e) => setFats(e.target.value)}
                  placeholder="0"
                  min="0"
                  step="0.1"
                  style={{ width: '100%', padding: '12px', border: '1px solid var(--border-medium)', borderRadius: '8px', fontSize: '16px' }}
                />
              </div>
            </div>
          </div>
          <div className="barcode-modal-footer">
            <button type="button" className="btn-secondary" onClick={onCancel}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving ? 'Saving...' : 'Save & Add'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default BarcodeScanner;
