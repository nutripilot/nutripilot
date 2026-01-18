import React, { useState, useEffect, useRef } from 'react';
import { BrowserMultiFormatReader, DecodeHintType, BarcodeFormat } from '@zxing/library';
import './BarcodeScanner.css';

const API_URL = process.env.REACT_APP_BACKEND_URL || '';

// Manual barcode input component
function ManualBarcodeInput({ onSubmit }) {
  const [barcode, setBarcode] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!barcode.trim()) return;
    setLoading(true);
    try {
      await onSubmit(barcode.trim());
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} style={{ marginTop: '24px' }}>
      <div style={{ marginBottom: '12px', fontSize: '14px', color: '#666' }}>
        Or enter barcode manually:
      </div>
      <div style={{ display: 'flex', gap: '8px' }}>
        <input
          type="text"
          value={barcode}
          onChange={(e) => setBarcode(e.target.value)}
          placeholder="Enter barcode number"
          style={{
            flex: 1,
            padding: '12px',
            fontSize: '16px',
            border: '1px solid #ddd',
            borderRadius: '8px'
          }}
        />
        <button
          className="btn-primary"
          type="submit"
          disabled={loading || !barcode.trim()}
        >
          {loading ? '...' : 'Look Up'}
        </button>
      </div>
    </form>
  );
}

// Nutrition form for custom foods
function NutritionLabelForm({ barcode, onSave, onCancel, token }) {
  const [productName, setProductName] = useState('');
  const [calories, setCalories] = useState('');
  const [protein, setProtein] = useState('');
  const [carbs, setCarbs] = useState('');
  const [fats, setFats] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!productName.trim() || !calories || parseFloat(calories) < 0) return;
    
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
        const savedProduct = await response.json();
        onSave(savedProduct);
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

  const inputStyle = {
    width: '100%',
    padding: '12px',
    fontSize: '16px',
    border: '1px solid #ddd',
    borderRadius: '8px',
    marginTop: '4px'
  };

  return (
    <form onSubmit={handleSubmit}>
      <h3 style={{ marginBottom: '16px' }}>Add Nutrition Info</h3>
      <p style={{ fontSize: '14px', color: '#666', marginBottom: '16px' }}>
        Barcode: {barcode}
      </p>
      
      {error && (
        <div style={{ padding: '12px', background: '#fee2e2', color: '#dc2626', borderRadius: '8px', marginBottom: '16px' }}>
          {error}
        </div>
      )}

      <div style={{ marginBottom: '16px' }}>
        <label style={{ fontSize: '14px', fontWeight: '500' }}>Product Name *</label>
        <input type="text" value={productName} onChange={(e) => setProductName(e.target.value)}
          placeholder="e.g. Greek Yogurt" style={inputStyle} required />
      </div>

      <div style={{ marginBottom: '16px' }}>
        <label style={{ fontSize: '14px', fontWeight: '500' }}>Calories per 100g *</label>
        <input type="number" value={calories} onChange={(e) => setCalories(e.target.value)}
          placeholder="e.g. 97" min="0" step="1" style={inputStyle} required />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px', marginBottom: '16px' }}>
        <div>
          <label style={{ fontSize: '14px', fontWeight: '500' }}>Protein (g)</label>
          <input type="number" value={protein} onChange={(e) => setProtein(e.target.value)}
            placeholder="0" min="0" step="0.1" style={inputStyle} />
        </div>
        <div>
          <label style={{ fontSize: '14px', fontWeight: '500' }}>Carbs (g)</label>
          <input type="number" value={carbs} onChange={(e) => setCarbs(e.target.value)}
            placeholder="0" min="0" step="0.1" style={inputStyle} />
        </div>
        <div>
          <label style={{ fontSize: '14px', fontWeight: '500' }}>Fats (g)</label>
          <input type="number" value={fats} onChange={(e) => setFats(e.target.value)}
            placeholder="0" min="0" step="0.1" style={inputStyle} />
        </div>
      </div>

      <div style={{ display: 'flex', gap: '12px' }}>
        <button type="button" className="btn-secondary" onClick={onCancel} style={{ flex: 1 }}>
          Cancel
        </button>
        <button type="submit" className="btn-primary" disabled={saving} style={{ flex: 1 }}>
          {saving ? 'Saving...' : 'Save & Add to Diary'}
        </button>
      </div>
    </form>
  );
}

// Main scanner component
export function BarcodeScanner({ isOpen, onClose, onProductFound, onOpenFoodSearch, token }) {
  // UI state - changes here should NOT affect camera stream
  const [uiState, setUiState] = useState({
    error: '',
    cameraReady: false,
    scanStatus: 'idle',
    detectedCode: '',
    showTimeoutTip: false,
    notFoundBarcode: null,
    showAddFromLabel: false
  });
  
  // CRITICAL: All scanner resources in refs - never in state
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const readerRef = useRef(null);
  const scanIntervalRef = useRef(null);
  const timeoutRef = useRef(null);
  const mountedRef = useRef(false);
  const startedRef = useRef(false);

  // Helper to update UI without affecting refs
  const updateUI = (updates) => {
    setUiState(prev => ({ ...prev, ...updates }));
  };

  // CLEANUP - only called on explicit close or unmount
  const stopScanner = () => {
    console.log('[SCANNER] stopScanner called');
    
    if (scanIntervalRef.current) {
      clearInterval(scanIntervalRef.current);
      scanIntervalRef.current = null;
    }
    
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    
    if (readerRef.current) {
      try { readerRef.current.reset(); } catch(e) {}
      readerRef.current = null;
    }
    
    if (streamRef.current) {
      console.log('[SCANNER] Stopping media tracks...');
      const tracks = streamRef.current.getTracks();
      tracks.forEach(track => {
        console.log('[SCANNER] Stopping track:', track.kind, track.readyState);
        track.stop();
      });
      streamRef.current = null;
    }
    
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    
    startedRef.current = false;
  };

  // START SCANNER - called once when modal opens
  const startScanner = async () => {
    // Guard: only start once
    if (startedRef.current || streamRef.current) {
      console.log('[SCANNER] Already started, skipping');
      return;
    }
    
    console.log('[SCANNER] Starting scanner...');
    startedRef.current = true;
    updateUI({ error: '', cameraReady: false, scanStatus: 'idle', showTimeoutTip: false });

    try {
      // Request camera
      let stream;
      try {
        console.log('[SCANNER] Requesting rear camera...');
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { exact: 'environment' } },
          audio: false
        });
      } catch (e) {
        console.log('[SCANNER] Rear failed, trying any camera:', e.message);
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user' },
          audio: false
        });
      }

      // Check if component still mounted and modal still open
      if (!mountedRef.current) {
        console.log('[SCANNER] Component unmounted during camera request');
        stream.getTracks().forEach(t => t.stop());
        return;
      }

      streamRef.current = stream;
      console.log('[SCANNER] Got stream, tracks:', stream.getVideoTracks().length);

      // Attach to video element
      const video = videoRef.current;
      if (!video) {
        throw new Error('Video element not found');
      }

      // iOS Safari requirements
      video.setAttribute('playsinline', 'true');
      video.setAttribute('webkit-playsinline', 'true');
      video.playsInline = true;
      video.muted = true;
      video.autoplay = true;
      video.srcObject = stream;

      // Wait for video to be ready
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Video timeout')), 10000);
        
        const onReady = () => {
          video.removeEventListener('loadedmetadata', onReady);
          clearTimeout(timeout);
          resolve();
        };
        
        video.addEventListener('loadedmetadata', onReady);
        
        // Already ready
        if (video.readyState >= 1) {
          video.removeEventListener('loadedmetadata', onReady);
          clearTimeout(timeout);
          resolve();
        }
      });

      // Play video
      console.log('[SCANNER] Playing video...');
      await video.play().catch(e => {
        console.log('[SCANNER] Play failed, retrying:', e.message);
        return new Promise(r => setTimeout(r, 200)).then(() => video.play());
      });

      // Wait for dimensions
      await new Promise(r => setTimeout(r, 300));
      console.log('[SCANNER] Video size:', video.videoWidth, 'x', video.videoHeight);

      if (!mountedRef.current) {
        console.log('[SCANNER] Unmounted after video setup');
        stopScanner();
        return;
      }

      updateUI({ cameraReady: true, scanStatus: 'scanning' });

      // Create barcode reader
      const hints = new Map();
      hints.set(DecodeHintType.POSSIBLE_FORMATS, [
        BarcodeFormat.EAN_13,
        BarcodeFormat.EAN_8,
        BarcodeFormat.UPC_A,
        BarcodeFormat.UPC_E,
        BarcodeFormat.CODE_128
      ]);
      hints.set(DecodeHintType.TRY_HARDER, true);
      
      const reader = new BrowserMultiFormatReader(hints);
      readerRef.current = reader;

      // Start decode loop
      let lastDecode = 0;
      scanIntervalRef.current = setInterval(async () => {
        if (!streamRef.current || !videoRef.current) return;
        
        const now = Date.now();
        if (now - lastDecode < 300) return;
        lastDecode = now;

        const v = videoRef.current;
        if (!v || v.paused || v.videoWidth === 0) return;

        try {
          const result = await reader.decodeFromVideoElement(v);
          if (result && streamRef.current) {
            const code = result.getText();
            console.log('[SCANNER] BARCODE DETECTED:', code);
            handleBarcodeFound(code);
          }
        } catch (e) {
          // NotFoundException is expected - no barcode visible
        }
      }, 300);

      // Timeout tip
      timeoutRef.current = setTimeout(() => {
        if (streamRef.current) {
          updateUI({ showTimeoutTip: true });
        }
      }, 10000);

      console.log('[SCANNER] Scanner started successfully');

    } catch (err) {
      console.error('[SCANNER] Start error:', err.name, err.message);
      startedRef.current = false;
      
      let msg = '📷 Camera failed to start';
      if (err.name === 'NotAllowedError') msg = '📷 Camera permission denied';
      else if (err.name === 'NotFoundError') msg = '📷 No camera found';
      else if (err.name === 'NotReadableError') msg = '📷 Camera in use';
      
      updateUI({ error: msg });
      stopScanner();
    }
  };

  // Handle detected barcode
  const handleBarcodeFound = async (code) => {
    console.log('[SCANNER] Processing barcode:', code);
    
    // Stop the decode loop but keep camera running briefly
    if (scanIntervalRef.current) {
      clearInterval(scanIntervalRef.current);
      scanIntervalRef.current = null;
    }
    
    updateUI({ scanStatus: 'detected', detectedCode: code });

    // Brief visual feedback
    await new Promise(r => setTimeout(r, 500));
    
    // Now stop camera
    stopScanner();
    updateUI({ cameraReady: false });

    // Lookup product
    try {
      const response = await fetch(`${API_URL}/api/barcode/lookup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ barcode: code })
      });

      if (response.ok) {
        const product = await response.json();
        console.log('[SCANNER] Product found:', product.product_name);
        onProductFound(product);
        onClose();
      } else if (response.status === 404) {
        console.log('[SCANNER] Product not found');
        updateUI({ notFoundBarcode: code });
      } else {
        const err = await response.json().catch(() => ({}));
        updateUI({ error: err.detail || 'Lookup failed' });
      }
    } catch (err) {
      console.error('[SCANNER] Lookup error:', err);
      updateUI({ error: 'Network error' });
    }
  };

  // Manual barcode entry
  const handleManualBarcode = async (code) => {
    await handleBarcodeFound(code);
  };

  // Close handler
  const handleClose = () => {
    console.log('[SCANNER] Close requested');
    stopScanner();
    onClose();
  };

  // Save custom nutrition
  const handleSaveCustom = (product) => {
    onProductFound(product);
    onClose();
  };

  // Scan another
  const handleScanAnother = () => {
    updateUI({ notFoundBarcode: null, error: '', detectedCode: '', scanStatus: 'idle' });
    startScanner();
  };

  // Search food database
  const handleSearchFood = () => {
    const code = uiState.notFoundBarcode;
    stopScanner();
    onOpenFoodSearch(code);
    onClose();
  };

  // EFFECT: Track mounted state
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // EFFECT: Start on open, stop on close - NO other dependencies
  useEffect(() => {
    if (isOpen) {
      console.log('[SCANNER] Modal opened');
      // Reset UI state
      setUiState({
        error: '',
        cameraReady: false,
        scanStatus: 'idle',
        detectedCode: '',
        showTimeoutTip: false,
        notFoundBarcode: null,
        showAddFromLabel: false
      });
      // Start after DOM ready
      const timer = setTimeout(startScanner, 200);
      return () => clearTimeout(timer);
    } else {
      console.log('[SCANNER] Modal closed');
      stopScanner();
    }
  }, [isOpen]); // ONLY isOpen - nothing else

  // EFFECT: Cleanup on unmount
  useEffect(() => {
    return () => {
      console.log('[SCANNER] Component unmounting');
      stopScanner();
    };
  }, []);

  // Don't render if not open
  if (!isOpen) return null;

  const { error, cameraReady, scanStatus, detectedCode, showTimeoutTip, notFoundBarcode, showAddFromLabel } = uiState;

  // Nutrition form view
  if (showAddFromLabel && notFoundBarcode) {
    return (
      <div className="modal-overlay" onClick={handleClose}>
        <div className="modal-content barcode-modal" onClick={e => e.stopPropagation()}>
          <button className="modal-close" onClick={handleClose}>×</button>
          <NutritionLabelForm
            barcode={notFoundBarcode}
            onSave={handleSaveCustom}
            onCancel={() => updateUI({ showAddFromLabel: false })}
            token={token}
          />
        </div>
      </div>
    );
  }

  // Not found view
  if (notFoundBarcode) {
    return (
      <div className="modal-overlay" onClick={handleClose}>
        <div className="modal-content barcode-modal" onClick={e => e.stopPropagation()}>
          <button className="modal-close" onClick={handleClose}>×</button>
          <div style={{ textAlign: 'center', padding: '20px' }}>
            <div style={{ fontSize: '48px', marginBottom: '16px' }}>🔍</div>
            <h3 style={{ marginBottom: '12px' }}>Product Not Found</h3>
            <p style={{ color: '#666', marginBottom: '24px' }}>Barcode: {notFoundBarcode}</p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <button className="btn-primary" onClick={() => updateUI({ showAddFromLabel: true })}>
                📝 Enter Nutrition from Label
              </button>
              <button className="btn-secondary" onClick={handleSearchFood}>
                🔎 Search Food Database
              </button>
              <button className="btn-secondary" onClick={handleScanAnother}>
                📷 Scan Another
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Main scanner view
  return (
    <div className="modal-overlay" onClick={handleClose}>
      <div className="modal-content barcode-modal" onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
          <h2 style={{ margin: 0 }}>Scan Barcode</h2>
          <button className="modal-close" onClick={handleClose}>×</button>
        </div>

        {error ? (
          <div style={{ padding: '12px', background: '#fee2e2', color: '#dc2626', borderRadius: '8px', marginBottom: '16px' }}>
            {error}
            <ManualBarcodeInput onSubmit={handleManualBarcode} />
          </div>
        ) : (
          <>
            {/* Video container - NEVER recreated */}
            <div style={{ 
              position: 'relative',
              background: '#000',
              borderRadius: '12px',
              overflow: 'hidden',
              minHeight: '280px'
            }}>
              <video
                ref={videoRef}
                style={{
                  width: '100%',
                  height: 'auto',
                  minHeight: '280px',
                  display: 'block',
                  objectFit: 'cover'
                }}
                playsInline
                muted
                autoPlay
              />
              
              {/* Scanning overlay */}
              {cameraReady && (
                <div style={{
                  position: 'absolute',
                  top: '50%',
                  left: '50%',
                  transform: 'translate(-50%, -50%)',
                  width: '220px',
                  height: '120px',
                  border: '3px solid #4CAF50',
                  borderRadius: '8px',
                  boxShadow: '0 0 0 9999px rgba(0,0,0,0.4)'
                }} />
              )}
              
              {/* Loading */}
              {!cameraReady && !error && (
                <div style={{
                  position: 'absolute',
                  top: '50%',
                  left: '50%',
                  transform: 'translate(-50%, -50%)',
                  color: '#fff',
                  textAlign: 'center'
                }}>
                  <div style={{ fontSize: '24px', marginBottom: '8px' }}>📷</div>
                  <div>Starting camera...</div>
                </div>
              )}
            </div>

            {/* Status text */}
            <div style={{ textAlign: 'center', marginTop: '12px', fontSize: '14px' }}>
              {scanStatus === 'scanning' && <span style={{ color: '#2563eb' }}>🔍 Point camera at barcode</span>}
              {scanStatus === 'detected' && <span style={{ color: '#16a34a' }}>✓ Found: {detectedCode}</span>}
            </div>

            {/* Timeout tip */}
            {showTimeoutTip && scanStatus === 'scanning' && (
              <div style={{
                marginTop: '12px',
                padding: '10px',
                background: '#fef3c7',
                borderRadius: '8px',
                fontSize: '13px',
                color: '#92400e',
                textAlign: 'center'
              }}>
                💡 Try better lighting or move closer
              </div>
            )}

            <ManualBarcodeInput onSubmit={handleManualBarcode} />
          </>
        )}

        <div style={{ marginTop: '16px', textAlign: 'center' }}>
          <button className="btn-secondary" onClick={handleClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

export default BarcodeScanner;
