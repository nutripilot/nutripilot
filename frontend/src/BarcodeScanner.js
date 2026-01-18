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
        const errData = await response.json();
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
        <input
          type="text"
          value={productName}
          onChange={(e) => setProductName(e.target.value)}
          placeholder="e.g. Greek Yogurt"
          style={inputStyle}
          required
        />
      </div>

      <div style={{ marginBottom: '16px' }}>
        <label style={{ fontSize: '14px', fontWeight: '500' }}>Calories per 100g *</label>
        <input
          type="number"
          value={calories}
          onChange={(e) => setCalories(e.target.value)}
          placeholder="e.g. 97"
          min="0"
          step="1"
          style={inputStyle}
          required
        />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px', marginBottom: '16px' }}>
        <div>
          <label style={{ fontSize: '14px', fontWeight: '500' }}>Protein (g)</label>
          <input
            type="number"
            value={protein}
            onChange={(e) => setProtein(e.target.value)}
            placeholder="0"
            min="0"
            step="0.1"
            style={inputStyle}
          />
        </div>
        <div>
          <label style={{ fontSize: '14px', fontWeight: '500' }}>Carbs (g)</label>
          <input
            type="number"
            value={carbs}
            onChange={(e) => setCarbs(e.target.value)}
            placeholder="0"
            min="0"
            step="0.1"
            style={inputStyle}
          />
        </div>
        <div>
          <label style={{ fontSize: '14px', fontWeight: '500' }}>Fats (g)</label>
          <input
            type="number"
            value={fats}
            onChange={(e) => setFats(e.target.value)}
            placeholder="0"
            min="0"
            step="0.1"
            style={inputStyle}
          />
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

export function BarcodeScanner({ isOpen, onClose, onProductFound, onOpenFoodSearch, token }) {
  // UI state only - does NOT affect scanner lifecycle
  const [error, setError] = useState('');
  const [cameraReady, setCameraReady] = useState(false);
  const [scanStatus, setScanStatus] = useState('idle'); // idle | scanning | detected
  const [detectedCode, setDetectedCode] = useState('');
  const [showTimeoutTip, setShowTimeoutTip] = useState(false);
  const [notFoundBarcode, setNotFoundBarcode] = useState(null);
  const [showAddFromLabel, setShowAddFromLabel] = useState(false);
  
  // Refs - persist across renders, no re-init on state changes
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const readerRef = useRef(null);
  const scanLoopRef = useRef(null);
  const isRunningRef = useRef(false);
  const timeoutTipRef = useRef(null);

  // Stop everything
  const cleanup = () => {
    console.log('[scanner] cleanup called, isRunning:', isRunningRef.current);
    isRunningRef.current = false;
    
    if (scanLoopRef.current) {
      clearInterval(scanLoopRef.current);
      scanLoopRef.current = null;
    }
    if (timeoutTipRef.current) {
      clearTimeout(timeoutTipRef.current);
      timeoutTipRef.current = null;
    }
    if (readerRef.current) {
      try { readerRef.current.reset(); } catch(e) {}
      readerRef.current = null;
    }
    if (streamRef.current) {
      console.log('[scanner] stopping tracks');
      streamRef.current.getTracks().forEach(t => {
        console.log('[scanner] track.stop():', t.kind, t.readyState);
        t.stop();
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  // Start camera and scanner
  const startScanner = async () => {
    if (isRunningRef.current) {
      console.log('[scanner] already running, skip start');
      return;
    }
    
    console.log('[scanner] starting...');
    isRunningRef.current = true;
    setError('');
    setCameraReady(false);
    setScanStatus('idle');
    setShowTimeoutTip(false);

    try {
      // Get camera stream
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { exact: 'environment' } },
          audio: false
        });
      } catch (e) {
        console.log('[scanner] rear camera failed, trying any');
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user' },
          audio: false
        });
      }

      // Check if stopped during async
      if (!isRunningRef.current) {
        console.log('[scanner] stopped during getUserMedia');
        stream.getTracks().forEach(t => t.stop());
        return;
      }

      streamRef.current = stream;
      console.log('[scanner] got stream, tracks:', stream.getVideoTracks().length);

      // Setup video element
      const video = videoRef.current;
      if (!video) {
        throw new Error('No video element');
      }

      video.setAttribute('playsinline', 'true');
      video.setAttribute('webkit-playsinline', 'true');
      video.muted = true;
      video.autoplay = true;
      video.srcObject = stream;

      // Wait for video ready
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Video timeout')), 10000);
        video.onloadedmetadata = () => {
          clearTimeout(timeout);
          resolve();
        };
        if (video.readyState >= 1) {
          clearTimeout(timeout);
          resolve();
        }
      });

      // Check if stopped
      if (!isRunningRef.current) {
        console.log('[scanner] stopped during video setup');
        return;
      }

      await video.play();
      console.log('[scanner] video playing, size:', video.videoWidth, 'x', video.videoHeight);

      if (video.videoWidth === 0) {
        await new Promise(r => setTimeout(r, 500));
      }

      setCameraReady(true);
      setScanStatus('scanning');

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

      // Scan loop - runs every 300ms
      let lastScan = 0;
      scanLoopRef.current = setInterval(async () => {
        if (!isRunningRef.current || !videoRef.current) return;
        
        const now = Date.now();
        if (now - lastScan < 300) return;
        lastScan = now;

        const v = videoRef.current;
        if (!v || v.paused || v.videoWidth === 0) return;

        try {
          const result = await reader.decodeFromVideoElement(v);
          if (result && isRunningRef.current) {
            const code = result.getText();
            console.log('[scanner] DETECTED:', code);
            handleDetection(code);
          }
        } catch (e) {
          // NotFoundException is normal
        }
      }, 300);

      // Show tip after 10s
      timeoutTipRef.current = setTimeout(() => {
        if (isRunningRef.current) {
          setShowTimeoutTip(true);
        }
      }, 10000);

    } catch (err) {
      console.log('[scanner] error:', err.message);
      isRunningRef.current = false;
      
      let msg = '📷 Camera failed to start';
      if (err.name === 'NotAllowedError') msg = '📷 Camera permission denied';
      else if (err.name === 'NotFoundError') msg = '📷 No camera found';
      else if (err.name === 'NotReadableError') msg = '📷 Camera in use by another app';
      
      setError(msg);
      cleanup();
    }
  };

  // Handle barcode detection
  const handleDetection = async (code) => {
    console.log('[scanner] handling detection:', code);
    
    // Stop scanning
    if (scanLoopRef.current) {
      clearInterval(scanLoopRef.current);
      scanLoopRef.current = null;
    }
    
    setScanStatus('detected');
    setDetectedCode(code);

    // Brief pause then lookup
    await new Promise(r => setTimeout(r, 400));
    
    // Stop camera
    cleanup();
    setCameraReady(false);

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
        console.log('[scanner] product found:', product.product_name);
        onProductFound(product);
        onClose();
      } else if (response.status === 404) {
        console.log('[scanner] product not found');
        setNotFoundBarcode(code);
      } else {
        const err = await response.json().catch(() => ({}));
        setError(err.detail || 'Lookup failed');
      }
    } catch (err) {
      console.log('[scanner] lookup error:', err);
      setError('Network error');
    }
  };

  // Manual barcode submission
  const handleManualSubmit = async (code) => {
    await handleDetection(code);
  };

  // Save custom nutrition
  const handleSaveCustom = (product) => {
    onProductFound(product);
    onClose();
  };

  // Handle close
  const handleClose = () => {
    cleanup();
    onClose();
  };

  // Search OpenFoodFacts
  const handleSearchFood = () => {
    cleanup();
    onOpenFoodSearch(notFoundBarcode);
    onClose();
  };

  // MAIN EFFECT: Start on open, cleanup on close/unmount
  useEffect(() => {
    if (isOpen) {
      // Reset state
      setNotFoundBarcode(null);
      setShowAddFromLabel(false);
      setError('');
      setDetectedCode('');
      setScanStatus('idle');
      
      // Start after brief delay for DOM
      const t = setTimeout(() => {
        startScanner();
      }, 150);
      
      return () => {
        clearTimeout(t);
        cleanup();
      };
    } else {
      cleanup();
    }
  }, [isOpen]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      console.log('[scanner] unmount cleanup');
      cleanup();
    };
  }, []);

  if (!isOpen) return null;

  // Show nutrition form
  if (showAddFromLabel && notFoundBarcode) {
    return (
      <div className="modal-overlay" onClick={handleClose}>
        <div className="modal-content barcode-modal" onClick={e => e.stopPropagation()}>
          <button className="modal-close" onClick={handleClose}>×</button>
          <NutritionLabelForm
            barcode={notFoundBarcode}
            onSave={handleSaveCustom}
            onCancel={() => setShowAddFromLabel(false)}
            token={token}
          />
        </div>
      </div>
    );
  }

  // Show "not found" options
  if (notFoundBarcode) {
    return (
      <div className="modal-overlay" onClick={handleClose}>
        <div className="modal-content barcode-modal" onClick={e => e.stopPropagation()}>
          <button className="modal-close" onClick={handleClose}>×</button>
          <div style={{ textAlign: 'center', padding: '20px' }}>
            <div style={{ fontSize: '48px', marginBottom: '16px' }}>🔍</div>
            <h3 style={{ marginBottom: '12px' }}>Product Not Found</h3>
            <p style={{ color: '#666', marginBottom: '24px' }}>
              Barcode: {notFoundBarcode}
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <button className="btn-primary" onClick={() => setShowAddFromLabel(true)}>
                📝 Enter Nutrition from Label
              </button>
              <button className="btn-secondary" onClick={handleSearchFood}>
                🔎 Search Food Database
              </button>
              <button className="btn-secondary" onClick={() => {
                setNotFoundBarcode(null);
                startScanner();
              }}>
                📷 Scan Another
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="modal-overlay" onClick={handleClose}>
      <div className="modal-content barcode-modal" onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
          <h2 style={{ margin: 0 }}>Scan Barcode</h2>
          <button className="modal-close" onClick={handleClose}>×</button>
        </div>

        {error && (
          <div style={{ padding: '12px', background: '#fee2e2', color: '#dc2626', borderRadius: '8px', marginBottom: '16px' }}>
            {error}
            <ManualBarcodeInput onSubmit={handleManualSubmit} />
          </div>
        )}

        {!error && (
          <>
            {/* Video container */}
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
              
              {/* Scanning frame overlay */}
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
              
              {/* Loading indicator */}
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

            {/* Status */}
            <div style={{ textAlign: 'center', marginTop: '12px', fontSize: '14px' }}>
              {scanStatus === 'scanning' && (
                <span style={{ color: '#2563eb' }}>🔍 Point camera at barcode</span>
              )}
              {scanStatus === 'detected' && (
                <span style={{ color: '#16a34a' }}>✓ Found: {detectedCode}</span>
              )}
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

            {/* Manual entry */}
            <ManualBarcodeInput onSubmit={handleManualSubmit} />
          </>
        )}

        <div style={{ marginTop: '16px', textAlign: 'center' }}>
          <button className="btn-secondary" onClick={handleClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

export default BarcodeScanner;
