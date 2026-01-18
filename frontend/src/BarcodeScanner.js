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
  // UI state - changes do NOT affect camera
  const [error, setError] = useState('');
  const [cameraReady, setCameraReady] = useState(false);
  const [scanStatus, setScanStatus] = useState('idle');
  const [detectedCode, setDetectedCode] = useState('');
  const [showTimeoutTip, setShowTimeoutTip] = useState(false);
  const [notFoundBarcode, setNotFoundBarcode] = useState(null);
  const [showAddFromLabel, setShowAddFromLabel] = useState(false);
  const [debugLog, setDebugLog] = useState([]);
  
  // CRITICAL: All camera resources in refs only
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const readerRef = useRef(null);
  const scanIntervalRef = useRef(null);
  const timeoutRef = useRef(null);
  const isOpenRef = useRef(false);
  const didStartRef = useRef(false);

  // Debug logger
  const log = (msg) => {
    const ts = new Date().toISOString().substr(11, 12);
    console.log(`[SCANNER ${ts}] ${msg}`);
    setDebugLog(prev => [...prev.slice(-9), `${ts}: ${msg}`]);
  };

  // Stop everything - ONLY call on explicit close
  const stopScanner = (reason) => {
    log(`STOP called: ${reason}`);
    console.trace('[SCANNER] stopScanner trace');
    
    didStartRef.current = false;
    
    if (scanIntervalRef.current) {
      clearInterval(scanIntervalRef.current);
      scanIntervalRef.current = null;
      log('Cleared scan interval');
    }
    
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    
    if (readerRef.current) {
      try { readerRef.current.reset(); } catch(e) {}
      readerRef.current = null;
      log('Reset reader');
    }
    
    if (streamRef.current) {
      log(`Stopping stream: ${streamRef.current.id}`);
      const tracks = streamRef.current.getTracks();
      tracks.forEach(track => {
        log(`Stopping track: ${track.kind} state=${track.readyState} enabled=${track.enabled}`);
        track.stop();
      });
      streamRef.current = null;
    }
    
    if (videoRef.current) {
      videoRef.current.srcObject = null;
      log('Cleared video srcObject');
    }
    
    setCameraReady(false);
  };

  // Start camera - guard against duplicate starts
  const startScanner = async () => {
    // GUARD: Don't start if already have stream
    if (streamRef.current) {
      log('START skipped - stream already exists');
      return;
    }
    
    // GUARD: Don't start if already started
    if (didStartRef.current) {
      log('START skipped - already started');
      return;
    }
    
    log('START scanner');
    didStartRef.current = true;
    setError('');
    setCameraReady(false);
    setScanStatus('idle');
    setShowTimeoutTip(false);

    try {
      // Request camera
      let stream;
      try {
        log('Requesting rear camera...');
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false
        });
      } catch (e) {
        log(`Rear failed (${e.name}), trying any camera`);
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: false
        });
      }

      // Check if modal was closed during async
      if (!isOpenRef.current) {
        log('Modal closed during getUserMedia - stopping');
        stream.getTracks().forEach(t => t.stop());
        didStartRef.current = false;
        return;
      }

      streamRef.current = stream;
      
      // Log stream info and set up track monitoring
      const tracks = stream.getVideoTracks();
      log(`Got stream: id=${stream.id}, tracks=${tracks.length}`);
      
      tracks.forEach(track => {
        log(`Track: ${track.label}, state=${track.readyState}, enabled=${track.enabled}`);
        
        // Monitor track events
        track.onended = () => {
          log(`⚠️ TRACK ENDED: ${track.label}`);
          console.warn('[SCANNER] Track ended unexpectedly!', track.label);
        };
        track.onmute = () => {
          log(`⚠️ TRACK MUTED: ${track.label}`);
        };
        track.onunmute = () => {
          log(`Track unmuted: ${track.label}`);
        };
      });

      // Attach to video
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
      
      log('Attaching stream to video...');
      video.srcObject = stream;

      // Wait for metadata
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          log('Video metadata timeout!');
          reject(new Error('Video timeout'));
        }, 10000);
        
        const onMeta = () => {
          video.removeEventListener('loadedmetadata', onMeta);
          clearTimeout(timeout);
          log(`Video metadata loaded: ${video.videoWidth}x${video.videoHeight}`);
          resolve();
        };
        
        video.addEventListener('loadedmetadata', onMeta);
        
        if (video.readyState >= 1) {
          video.removeEventListener('loadedmetadata', onMeta);
          clearTimeout(timeout);
          log(`Video already ready: readyState=${video.readyState}`);
          resolve();
        }
      });

      // Check modal still open
      if (!isOpenRef.current) {
        log('Modal closed during video setup');
        stopScanner('modal-closed-during-setup');
        return;
      }

      // Play video
      log('Playing video...');
      try {
        await video.play();
        log(`Video playing: paused=${video.paused}`);
      } catch (e) {
        log(`Play failed: ${e.message}, retrying...`);
        await new Promise(r => setTimeout(r, 200));
        await video.play();
        log('Play retry succeeded');
      }

      // Wait for dimensions
      await new Promise(r => setTimeout(r, 300));
      log(`Video dimensions: ${video.videoWidth}x${video.videoHeight}`);

      // Verify track still alive
      const currentTrack = streamRef.current?.getVideoTracks()[0];
      if (currentTrack) {
        log(`Track check: state=${currentTrack.readyState}, enabled=${currentTrack.enabled}`);
      }

      setCameraReady(true);
      setScanStatus('scanning');
      log('Camera ready, starting decode loop');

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

      // Decode loop
      let lastDecode = 0;
      let loopCount = 0;
      scanIntervalRef.current = setInterval(async () => {
        // Check if we should stop
        if (!streamRef.current || !videoRef.current || !isOpenRef.current) {
          log('Decode loop: missing refs or modal closed');
          return;
        }
        
        const now = Date.now();
        if (now - lastDecode < 300) return;
        lastDecode = now;
        loopCount++;

        // Periodic status log
        if (loopCount % 10 === 0) {
          const track = streamRef.current?.getVideoTracks()[0];
          if (track) {
            log(`Loop #${loopCount}: track=${track.readyState}`);
          }
        }

        const v = videoRef.current;
        if (!v || v.paused || v.videoWidth === 0) return;

        try {
          const result = await reader.decodeFromVideoElement(v);
          if (result && streamRef.current && isOpenRef.current) {
            const code = result.getText();
            log(`DETECTED: ${code}`);
            handleBarcodeFound(code);
          }
        } catch (e) {
          // NotFoundException is normal
        }
      }, 300);

      // Timeout tip
      timeoutRef.current = setTimeout(() => {
        if (streamRef.current && isOpenRef.current) {
          setShowTimeoutTip(true);
        }
      }, 10000);

    } catch (err) {
      log(`ERROR: ${err.name} - ${err.message}`);
      didStartRef.current = false;
      
      let msg = '📷 Camera failed';
      if (err.name === 'NotAllowedError') msg = '📷 Permission denied';
      else if (err.name === 'NotFoundError') msg = '📷 No camera found';
      else if (err.name === 'NotReadableError') msg = '📷 Camera in use';
      
      setError(msg);
      stopScanner('error');
    }
  };

  // Handle detected barcode
  const handleBarcodeFound = async (code) => {
    log(`Processing barcode: ${code}`);
    
    // Stop decode loop only (keep stream briefly for visual feedback)
    if (scanIntervalRef.current) {
      clearInterval(scanIntervalRef.current);
      scanIntervalRef.current = null;
    }
    
    setScanStatus('detected');
    setDetectedCode(code);

    // Visual feedback delay
    await new Promise(r => setTimeout(r, 500));
    
    // Now stop camera
    stopScanner('barcode-detected');

    // Lookup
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
        log(`Product found: ${product.product_name}`);
        onProductFound(product);
        onClose();
      } else if (response.status === 404) {
        log('Product not found');
        setNotFoundBarcode(code);
      } else {
        const err = await response.json().catch(() => ({}));
        setError(err.detail || 'Lookup failed');
      }
    } catch (err) {
      log(`Lookup error: ${err.message}`);
      setError('Network error');
    }
  };

  // Manual entry
  const handleManualBarcode = async (code) => {
    await handleBarcodeFound(code);
  };

  // Close handler
  const handleClose = () => {
    log('Close button clicked');
    stopScanner('user-close');
    onClose();
  };

  // Save custom
  const handleSaveCustom = (product) => {
    onProductFound(product);
    onClose();
  };

  // Scan another
  const handleScanAnother = () => {
    setNotFoundBarcode(null);
    setError('');
    setDetectedCode('');
    setScanStatus('idle');
    didStartRef.current = false;
    startScanner();
  };

  // Search food
  const handleSearchFood = () => {
    const code = notFoundBarcode;
    stopScanner('search-food');
    onOpenFoodSearch(code);
    onClose();
  };

  // Track isOpen in ref (for async callbacks)
  useEffect(() => {
    isOpenRef.current = isOpen;
    log(`isOpen changed: ${isOpen}`);
  }, [isOpen]);

  // START when modal opens - ONLY dependency is isOpen
  useEffect(() => {
    if (isOpen) {
      log('Modal opened - will start scanner');
      // Reset state
      setNotFoundBarcode(null);
      setShowAddFromLabel(false);
      setError('');
      setDetectedCode('');
      setScanStatus('idle');
      setDebugLog([]);
      didStartRef.current = false;
      
      // Start after DOM ready
      const timer = setTimeout(() => {
        if (isOpenRef.current) {
          startScanner();
        }
      }, 200);
      
      return () => {
        clearTimeout(timer);
        // Do NOT call stopScanner here - only on explicit close
        log('Effect cleanup (isOpen changed)');
      };
    }
    // Note: We do NOT stop here when isOpen becomes false
    // That's handled by handleClose
  }, [isOpen]);

  // Cleanup on unmount ONLY
  useEffect(() => {
    return () => {
      log('Component unmounting');
      stopScanner('unmount');
    };
  }, []);

  // Don't render if not open
  if (!isOpen) return null;

  // Nutrition form view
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
              <button className="btn-primary" onClick={() => setShowAddFromLabel(true)}>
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

            {/* Status */}
            <div style={{ textAlign: 'center', marginTop: '12px', fontSize: '14px' }}>
              {scanStatus === 'scanning' && <span style={{ color: '#2563eb' }}>🔍 Point camera at barcode</span>}
              {scanStatus === 'detected' && <span style={{ color: '#16a34a' }}>✓ Found: {detectedCode}</span>}
            </div>

            {/* Debug log */}
            <div style={{
              marginTop: '8px',
              padding: '8px',
              background: '#f3f4f6',
              borderRadius: '4px',
              fontSize: '10px',
              fontFamily: 'monospace',
              color: '#666',
              maxHeight: '80px',
              overflowY: 'auto'
            }}>
              {debugLog.map((line, i) => <div key={i}>{line}</div>)}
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
