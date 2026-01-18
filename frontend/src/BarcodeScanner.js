import React, { useState, useEffect, useRef, useCallback } from 'react';
import { BrowserMultiFormatReader, DecodeHintType, BarcodeFormat } from '@zxing/library';
import './BarcodeScanner.css';

const API_URL = process.env.REACT_APP_BACKEND_URL || '';

// Timestamp helper
const ts = () => new Date().toISOString().substr(11, 12);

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
    <form onSubmit={handleSubmit} style={{ marginTop: '16px' }}>
      <div style={{ marginBottom: '8px', fontSize: '14px', color: '#666' }}>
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

// Main scanner component - STABLE, minimal re-renders
export function BarcodeScanner({ isOpen, onClose, onProductFound, onOpenFoodSearch, token }) {
  // ============================================
  // UI STATE - minimal, only what affects render
  // ============================================
  const [error, setError] = useState('');
  const [cameraReady, setCameraReady] = useState(false);
  const [scanStatus, setScanStatus] = useState('idle'); // idle | scanning | detected | needs-tap
  const [detectedCode, setDetectedCode] = useState('');
  const [notFoundBarcode, setNotFoundBarcode] = useState(null);
  const [showAddFromLabel, setShowAddFromLabel] = useState(false);
  const [showLogs, setShowLogs] = useState(false);
  const [logsDisplay, setLogsDisplay] = useState([]);

  // ============================================
  // REFS - NO re-renders from these
  // ============================================
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const readerRef = useRef(null);
  const scanIntervalRef = useRef(null);
  const mountedRef = useRef(true);
  const logsRef = useRef([]); // Logs stored in ref, NOT state

  // ============================================
  // LOGGER - writes to ref only, NO setState
  // ============================================
  const log = useCallback((msg) => {
    const entry = `[${ts()}] ${msg}`;
    console.log(`[SCANNER] ${entry}`);
    logsRef.current.push(entry);
    if (logsRef.current.length > 50) {
      logsRef.current = logsRef.current.slice(-50);
    }
    // NO setState here - prevents re-renders during camera operation
  }, []);

  // Flush logs to display on demand
  const flushLogs = useCallback(() => {
    setLogsDisplay([...logsRef.current]);
  }, []);

  // Copy logs
  const copyLogs = useCallback(async () => {
    const video = videoRef.current;
    const stream = streamRef.current;
    const track = stream?.getVideoTracks()[0];
    
    const snapshot = [
      '=== STATE ===',
      `Video: ready=${video?.readyState}, paused=${video?.paused}, dim=${video?.videoWidth}x${video?.videoHeight}`,
      `Stream: active=${stream?.active}`,
      `Track: state=${track?.readyState}, muted=${track?.muted}`,
      '=== LOGS ===',
      ...logsRef.current
    ].join('\n');
    
    try {
      await navigator.clipboard.writeText(snapshot);
      alert('Logs copied!');
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = snapshot;
      ta.style.cssText = 'position:fixed;left:-9999px';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      alert('Logs copied!');
    }
  }, []);

  // ============================================
  // STOP SCANNER - only on close/unmount
  // ============================================
  const stopScanner = useCallback((reason) => {
    log(`STOP: ${reason}`);
    
    if (scanIntervalRef.current) {
      clearInterval(scanIntervalRef.current);
      scanIntervalRef.current = null;
    }
    
    if (readerRef.current) {
      try { readerRef.current.reset(); } catch(e) {}
      readerRef.current = null;
    }
    
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => {
        log(`Stop track: ${t.label}`);
        t.stop();
      });
      streamRef.current = null;
    }
    
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    
    setCameraReady(false);
  }, [log]);

  // ============================================
  // START CAMERA - once on mount, simple flow
  // ============================================
  const startCamera = useCallback(async () => {
    if (streamRef.current) {
      log('Already have stream');
      return;
    }
    
    log('Starting camera...');
    setError('');
    setCameraReady(false);
    setScanStatus('idle');

    try {
      // Get camera stream
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false
        });
      } catch (e) {
        log(`Rear failed: ${e.name}`);
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }

      if (!mountedRef.current) {
        stream.getTracks().forEach(t => t.stop());
        return;
      }

      streamRef.current = stream;
      log(`Stream OK: ${stream.getVideoTracks().length} tracks`);

      // Setup video element
      const video = videoRef.current;
      if (!video) throw new Error('No video element');

      // iOS flags - set once
      video.playsInline = true;
      video.muted = true;
      video.autoplay = true;
      video.setAttribute('playsinline', '');
      video.setAttribute('muted', '');
      video.setAttribute('autoplay', '');
      
      // Set srcObject once
      video.srcObject = stream;
      log('srcObject set');

      // Wait for metadata
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Timeout')), 8000);
        const handler = () => {
          video.removeEventListener('loadedmetadata', handler);
          clearTimeout(timeout);
          resolve();
        };
        video.addEventListener('loadedmetadata', handler);
        if (video.readyState >= 1) {
          video.removeEventListener('loadedmetadata', handler);
          clearTimeout(timeout);
          resolve();
        }
      });

      log(`Metadata: ${video.videoWidth}x${video.videoHeight}`);

      // Play once
      try {
        await video.play();
        log('Playing');
      } catch (e) {
        if (e.name === 'NotAllowedError') {
          log('Needs user tap');
          setScanStatus('needs-tap');
          return;
        }
        throw e;
      }

      setCameraReady(true);
      setScanStatus('scanning');
      log('Camera ready');

      // Setup barcode reader
      const hints = new Map();
      hints.set(DecodeHintType.POSSIBLE_FORMATS, [
        BarcodeFormat.EAN_13, BarcodeFormat.EAN_8,
        BarcodeFormat.UPC_A, BarcodeFormat.UPC_E,
        BarcodeFormat.CODE_128
      ]);
      hints.set(DecodeHintType.TRY_HARDER, true);
      
      readerRef.current = new BrowserMultiFormatReader(hints);

      // Decode loop - simple interval, no health checks
      let lastDecode = 0;
      scanIntervalRef.current = setInterval(async () => {
        if (!streamRef.current || !videoRef.current) return;
        
        const now = Date.now();
        if (now - lastDecode < 250) return;
        lastDecode = now;

        const v = videoRef.current;
        if (v.paused || v.videoWidth === 0) return;

        try {
          const result = await readerRef.current.decodeFromVideoElement(v);
          if (result) {
            log(`FOUND: ${result.getText()}`);
            handleBarcodeFound(result.getText());
          }
        } catch (e) {
          // Normal - no barcode in frame
        }
      }, 250);

    } catch (err) {
      log(`ERROR: ${err.message}`);
      let msg = 'Camera failed';
      if (err.name === 'NotAllowedError') msg = 'Camera permission denied';
      else if (err.name === 'NotFoundError') msg = 'No camera found';
      else if (err.name === 'NotReadableError') msg = 'Camera in use';
      setError(msg);
    }
  }, [log]);

  // ============================================
  // TAP TO START (iOS gesture requirement)
  // ============================================
  const handleTapToStart = useCallback(async () => {
    log('Tap to start');
    const video = videoRef.current;
    if (!video) return;
    
    try {
      await video.play();
      setCameraReady(true);
      setScanStatus('scanning');
      log('Playing after tap');
      
      // Start decode loop if needed
      if (!scanIntervalRef.current && readerRef.current) {
        let lastDecode = 0;
        scanIntervalRef.current = setInterval(async () => {
          if (!streamRef.current || !videoRef.current) return;
          const now = Date.now();
          if (now - lastDecode < 250) return;
          lastDecode = now;
          const v = videoRef.current;
          if (v.paused || v.videoWidth === 0) return;
          try {
            const result = await readerRef.current.decodeFromVideoElement(v);
            if (result) {
              log(`FOUND: ${result.getText()}`);
              handleBarcodeFound(result.getText());
            }
          } catch (e) {}
        }, 250);
      }
    } catch (e) {
      log(`Tap play failed: ${e.message}`);
      setError('Could not start camera');
    }
  }, [log]);

  // ============================================
  // HANDLE BARCODE FOUND
  // ============================================
  const handleBarcodeFound = useCallback(async (code) => {
    log(`Processing: ${code}`);
    
    // Stop scanning
    if (scanIntervalRef.current) {
      clearInterval(scanIntervalRef.current);
      scanIntervalRef.current = null;
    }
    
    setScanStatus('detected');
    setDetectedCode(code);
    
    // Brief visual feedback
    await new Promise(r => setTimeout(r, 400));
    
    // Stop camera
    stopScanner('found');

    // Lookup
    try {
      const res = await fetch(`${API_URL}/api/barcode/lookup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ barcode: code })
      });

      if (res.ok) {
        const product = await res.json();
        log(`Product: ${product.product_name}`);
        onProductFound(product);
        onClose();
      } else if (res.status === 404) {
        log('Not found');
        setNotFoundBarcode(code);
      } else {
        const err = await res.json().catch(() => ({}));
        setError(err.detail || 'Lookup failed');
      }
    } catch (err) {
      log(`Network error: ${err.message}`);
      setError('Network error');
    }
  }, [log, stopScanner, token, onProductFound, onClose]);

  // ============================================
  // USER ACTIONS
  // ============================================
  const handleClose = useCallback(() => {
    log('Close');
    stopScanner('close');
    onClose();
  }, [log, stopScanner, onClose]);

  const handleScanAnother = useCallback(() => {
    setNotFoundBarcode(null);
    setShowAddFromLabel(false);
    setError('');
    setScanStatus('idle');
    startCamera();
  }, [startCamera]);

  const handleSearchFood = useCallback(() => {
    stopScanner('search');
    onOpenFoodSearch(notFoundBarcode);
    onClose();
  }, [stopScanner, onOpenFoodSearch, onClose, notFoundBarcode]);

  // ============================================
  // EFFECT: Start on open
  // ============================================
  useEffect(() => {
    if (isOpen) {
      log('Modal open');
      setNotFoundBarcode(null);
      setShowAddFromLabel(false);
      setError('');
      setScanStatus('idle');
      setShowLogs(false);
      logsRef.current = [];
      
      const timer = setTimeout(() => {
        if (mountedRef.current) startCamera();
      }, 100);
      
      return () => clearTimeout(timer);
    }
  }, [isOpen]); // eslint-disable-line

  // ============================================
  // EFFECT: Mount/unmount
  // ============================================
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopScanner('unmount');
    };
  }, []); // eslint-disable-line

  // ============================================
  // RENDER
  // ============================================
  if (!isOpen) return null;

  const showNutritionForm = showAddFromLabel && notFoundBarcode;
  const showNotFound = notFoundBarcode && !showAddFromLabel;
  const showScanner = !notFoundBarcode;

  return (
    <div 
      className="modal-overlay" 
      onClick={handleClose}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,0.5)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000
      }}
    >
      <div 
        className="modal-content barcode-modal" 
        onClick={e => e.stopPropagation()} 
        style={{ 
          background: '#fff',
          borderRadius: '16px',
          padding: '16px',
          width: '100%',
          maxWidth: '420px',
          maxHeight: '90vh',
          overflow: 'auto',
          display: 'flex',
          flexDirection: 'column'
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexShrink: 0 }}>
          <h2 style={{ margin: 0, fontSize: '18px' }}>
            {showNutritionForm ? 'Add Nutrition' : showNotFound ? 'Not Found' : 'Scan Barcode'}
          </h2>
          <button 
            onClick={handleClose}
            style={{ background: 'none', border: 'none', fontSize: '24px', cursor: 'pointer', padding: '4px' }}
          >
            ×
          </button>
        </div>

        {/* VIDEO - ALWAYS in DOM, fixed size, never display:none */}
        <div style={{ 
          position: 'relative',
          width: '100%',
          minHeight: '300px',
          height: '300px',
          background: '#000',
          borderRadius: '12px',
          overflow: 'hidden',
          flexShrink: 0,
          // Hide with visibility when not scanning, NOT display:none
          visibility: showScanner ? 'visible' : 'hidden',
          // Keep in layout flow even when hidden
          marginBottom: showScanner ? '0' : '-300px'
        }}>
          <video
            ref={videoRef}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              background: '#000'
              // NEVER use display:none or visibility:hidden on video itself
            }}
            playsInline
            muted
            autoPlay
          />
          
          {/* Scan frame overlay */}
          {cameraReady && scanStatus === 'scanning' && (
            <div style={{
              position: 'absolute',
              top: '50%',
              left: '50%',
              transform: 'translate(-50%, -50%)',
              width: '200px',
              height: '100px',
              border: '3px solid #4CAF50',
              borderRadius: '8px',
              boxShadow: '0 0 0 9999px rgba(0,0,0,0.4)',
              pointerEvents: 'none'
            }} />
          )}
          
          {/* Tap to start (iOS) */}
          {scanStatus === 'needs-tap' && (
            <div style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'rgba(0,0,0,0.7)'
            }}>
              <button
                onClick={handleTapToStart}
                style={{
                  padding: '16px 32px',
                  fontSize: '18px',
                  background: '#4CAF50',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '8px'
                }}
              >
                Tap to Start
              </button>
            </div>
          )}
          
          {/* Loading */}
          {!cameraReady && !error && scanStatus === 'idle' && showScanner && (
            <div style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#fff'
            }}>
              Starting camera...
            </div>
          )}
        </div>

        {/* SCANNER VIEW */}
        {showScanner && (
          <div style={{ marginTop: '12px' }}>
            {error && (
              <div style={{ padding: '12px', background: '#fee2e2', color: '#dc2626', borderRadius: '8px', marginBottom: '12px' }}>
                {error}
              </div>
            )}
            
            {!error && (
              <div style={{ textAlign: 'center', fontSize: '14px', marginBottom: '8px' }}>
                {scanStatus === 'scanning' && <span style={{ color: '#2563eb' }}>Point at barcode</span>}
                {scanStatus === 'detected' && <span style={{ color: '#16a34a' }}>Found: {detectedCode}</span>}
              </div>
            )}

            {/* Debug - on demand only */}
            <div style={{ marginTop: '8px' }}>
              <div style={{ display: 'flex', gap: '8px', justifyContent: 'center' }}>
                <button
                  onClick={() => { flushLogs(); setShowLogs(!showLogs); }}
                  style={{ fontSize: '11px', padding: '4px 8px', background: '#e5e7eb', border: 'none', borderRadius: '4px', cursor: 'pointer' }}
                >
                  {showLogs ? 'Hide' : 'Show'} Logs
                </button>
                <button
                  onClick={copyLogs}
                  style={{ fontSize: '11px', padding: '4px 8px', background: '#3b82f6', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer' }}
                >
                  Copy Logs
                </button>
              </div>
              
              {showLogs && (
                <div style={{
                  marginTop: '8px',
                  padding: '8px',
                  background: '#1e293b',
                  borderRadius: '6px',
                  fontSize: '9px',
                  fontFamily: 'monospace',
                  color: '#94a3b8',
                  maxHeight: '100px',
                  overflowY: 'auto'
                }}>
                  {logsDisplay.length === 0 ? 'No logs' : logsDisplay.map((l, i) => <div key={i}>{l}</div>)}
                </div>
              )}
            </div>

            <ManualBarcodeInput onSubmit={handleBarcodeFound} />
          </div>
        )}

        {/* NOT FOUND VIEW */}
        {showNotFound && (
          <div style={{ textAlign: 'center', padding: '20px' }}>
            <div style={{ fontSize: '48px', marginBottom: '16px' }}>🔍</div>
            <p style={{ color: '#666', marginBottom: '24px' }}>Barcode: {notFoundBarcode}</p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <button className="btn-primary" onClick={() => setShowAddFromLabel(true)}>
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
        )}

        {/* NUTRITION FORM */}
        {showNutritionForm && (
          <NutritionLabelForm
            barcode={notFoundBarcode}
            onSave={(p) => { onProductFound(p); onClose(); }}
            onCancel={() => setShowAddFromLabel(false)}
            token={token}
          />
        )}

        {/* Cancel */}
        <div style={{ marginTop: '12px', textAlign: 'center', flexShrink: 0 }}>
          <button className="btn-secondary" onClick={handleClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

export default BarcodeScanner;
