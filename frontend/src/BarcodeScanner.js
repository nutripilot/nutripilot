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

// Main scanner component - STABLE, no remounting
export function BarcodeScanner({ isOpen, onClose, onProductFound, onOpenFoodSearch, token }) {
  // ============================================
  // UI STATE - These can change without affecting camera
  // ============================================
  const [error, setError] = useState('');
  const [cameraReady, setCameraReady] = useState(false);
  const [scanStatus, setScanStatus] = useState('idle'); // idle | scanning | detected
  const [detectedCode, setDetectedCode] = useState('');
  const [showTimeoutTip, setShowTimeoutTip] = useState(false);
  const [notFoundBarcode, setNotFoundBarcode] = useState(null);
  const [showAddFromLabel, setShowAddFromLabel] = useState(false);
  const [debugLog, setDebugLog] = useState([]);

  // ============================================
  // REFS - Camera resources NEVER trigger re-renders
  // ============================================
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const readerRef = useRef(null);
  const scanIntervalRef = useRef(null);
  const timeoutRef = useRef(null);
  const startCountRef = useRef(0); // Track how many times start was called
  const stopCountRef = useRef(0); // Track how many times stop was called
  const mountedRef = useRef(true);
  const streamActiveRef = useRef(false); // TRUE when we have an active stream

  // ============================================
  // DEBUG LOGGER
  // ============================================
  const log = useCallback((msg) => {
    const timestamp = ts();
    console.log(`[SCANNER ${timestamp}] ${msg}`);
    setDebugLog(prev => [...prev.slice(-14), `${timestamp}: ${msg}`]);
  }, []);

  // ============================================
  // STOP SCANNER - ONLY called on explicit close or unmount
  // ============================================
  const stopScanner = useCallback((reason) => {
    stopCountRef.current += 1;
    const stopId = stopCountRef.current;
    
    log(`🛑 STOP #${stopId} called: ${reason}`);
    console.trace(`[SCANNER] stopScanner trace #${stopId} - reason: ${reason}`);
    
    // Mark stream as inactive FIRST
    streamActiveRef.current = false;
    
    // Clear scanning interval
    if (scanIntervalRef.current) {
      clearInterval(scanIntervalRef.current);
      scanIntervalRef.current = null;
      log(`  Cleared scan interval`);
    }
    
    // Clear timeout
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    
    // Reset reader
    if (readerRef.current) {
      try { 
        readerRef.current.reset(); 
        log(`  Reset barcode reader`);
      } catch(e) {
        log(`  Reader reset error: ${e.message}`);
      }
      readerRef.current = null;
    }
    
    // Stop all tracks
    if (streamRef.current) {
      const stream = streamRef.current;
      log(`  Stopping stream: ${stream.id}`);
      const tracks = stream.getTracks();
      tracks.forEach(track => {
        log(`  Stopping track: ${track.kind} state=${track.readyState} enabled=${track.enabled}`);
        console.trace(`[SCANNER] Stopping track: ${track.label}`);
        track.stop();
      });
      streamRef.current = null;
    }
    
    // Clear video srcObject
    if (videoRef.current) {
      videoRef.current.srcObject = null;
      log(`  Cleared video srcObject`);
    }
    
    // Reset UI state
    setCameraReady(false);
    log(`✅ STOP #${stopId} complete`);
  }, [log]);

  // ============================================
  // START SCANNER - Called ONCE per modal open
  // ============================================
  const startScanner = useCallback(async () => {
    // GUARD: Already have an active stream
    if (streamActiveRef.current) {
      log('⚠️ START blocked - stream already active');
      return;
    }
    
    // GUARD: Already have a stream ref
    if (streamRef.current) {
      log('⚠️ START blocked - streamRef not null');
      return;
    }
    
    startCountRef.current += 1;
    const startId = startCountRef.current;
    
    log(`🚀 START #${startId} scanner`);
    
    // Mark as active immediately to prevent double-starts
    streamActiveRef.current = true;
    
    // Reset UI
    setError('');
    setCameraReady(false);
    setScanStatus('idle');
    setShowTimeoutTip(false);

    try {
      // Request camera access
      let stream;
      try {
        log(`  Requesting rear camera...`);
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false
        });
      } catch (e) {
        log(`  Rear failed (${e.name}), trying any camera`);
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: false
        });
      }

      // Check if we should abort (unmounted or closed during async)
      if (!mountedRef.current) {
        log(`  ❌ Aborted - component unmounted during getUserMedia`);
        stream.getTracks().forEach(t => {
          console.trace('[SCANNER] Cleanup track - unmounted during getUserMedia');
          t.stop();
        });
        streamActiveRef.current = false;
        return;
      }
      
      // Store stream ref
      streamRef.current = stream;
      
      // Log stream info
      const tracks = stream.getVideoTracks();
      log(`  Got stream: id=${stream.id}, tracks=${tracks.length}`);
      
      // Set up track monitoring with timestamps
      tracks.forEach(track => {
        const trackLabel = track.label || 'unknown';
        log(`  Track: "${trackLabel}" state=${track.readyState} enabled=${track.enabled}`);
        
        track.onended = () => {
          const endTs = ts();
          log(`⚠️ TRACK ENDED [${endTs}]: "${trackLabel}"`);
          console.trace(`[SCANNER ${endTs}] Track ended: ${trackLabel}`);
        };
        
        track.onmute = () => {
          const muteTs = ts();
          log(`⚠️ TRACK MUTED [${muteTs}]: "${trackLabel}"`);
          console.trace(`[SCANNER ${muteTs}] Track muted: ${trackLabel}`);
        };
        
        track.onunmute = () => {
          log(`  Track unmuted: "${trackLabel}"`);
        };
      });

      // Get video element
      const video = videoRef.current;
      if (!video) {
        throw new Error('Video element not found');
      }

      // iOS Safari requirements - set via property assignment (more reliable)
      video.playsInline = true;
      video.muted = true;
      video.autoplay = true;
      video.setAttribute('playsinline', '');
      video.setAttribute('webkit-playsinline', '');
      video.setAttribute('muted', '');
      video.setAttribute('autoplay', '');
      
      log(`  Setting srcObject on video...`);
      video.srcObject = stream;

      // Wait for metadata with promise
      await new Promise((resolve, reject) => {
        const metaTimeout = setTimeout(() => {
          log(`  ❌ Video metadata timeout after 10s`);
          reject(new Error('Video metadata timeout'));
        }, 10000);
        
        const onMeta = () => {
          video.removeEventListener('loadedmetadata', onMeta);
          clearTimeout(metaTimeout);
          log(`  Video metadata loaded: ${video.videoWidth}x${video.videoHeight}`);
          resolve();
        };
        
        video.addEventListener('loadedmetadata', onMeta);
        
        // Already have metadata
        if (video.readyState >= 1) {
          video.removeEventListener('loadedmetadata', onMeta);
          clearTimeout(metaTimeout);
          log(`  Video already has metadata: readyState=${video.readyState}`);
          resolve();
        }
      });

      // Check again after metadata
      if (!mountedRef.current || !streamActiveRef.current) {
        log(`  ❌ Aborted - unmounted/inactive during metadata wait`);
        stopScanner('aborted-during-metadata');
        return;
      }

      // Play video
      log(`  Playing video...`);
      try {
        await video.play();
        log(`  Video playing: paused=${video.paused}`);
      } catch (e) {
        log(`  Play failed: ${e.message}, retrying after 200ms...`);
        await new Promise(r => setTimeout(r, 200));
        await video.play();
        log(`  Play retry succeeded`);
      }

      // Wait for video dimensions
      await new Promise(r => setTimeout(r, 300));
      log(`  Video dimensions: ${video.videoWidth}x${video.videoHeight}`);

      // Verify track is still alive
      const currentTrack = streamRef.current?.getVideoTracks()[0];
      if (currentTrack) {
        log(`  Track health check: state=${currentTrack.readyState}, enabled=${currentTrack.enabled}`);
        if (currentTrack.readyState !== 'live') {
          throw new Error(`Track not live: ${currentTrack.readyState}`);
        }
      }

      // Camera is ready
      setCameraReady(true);
      setScanStatus('scanning');
      log(`✅ Camera ready, starting decode loop`);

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
        // Safety checks - abort if not active
        if (!streamActiveRef.current || !streamRef.current || !videoRef.current || !mountedRef.current) {
          return;
        }
        
        const now = Date.now();
        if (now - lastDecode < 300) return;
        lastDecode = now;
        loopCount++;

        // Periodic health log every 10 iterations
        if (loopCount % 10 === 0) {
          const track = streamRef.current?.getVideoTracks()[0];
          if (track) {
            log(`📊 Loop #${loopCount}: track=${track.readyState}`);
          }
        }

        const v = videoRef.current;
        if (!v || v.paused || v.videoWidth === 0) return;

        try {
          const result = await reader.decodeFromVideoElement(v);
          if (result && streamActiveRef.current && mountedRef.current) {
            const code = result.getText();
            log(`🎯 DETECTED: ${code}`);
            handleBarcodeFound(code);
          }
        } catch (e) {
          // NotFoundException is normal - barcode not in frame
        }
      }, 300);

      // Timeout tip after 10s
      timeoutRef.current = setTimeout(() => {
        if (streamActiveRef.current && mountedRef.current) {
          setShowTimeoutTip(true);
        }
      }, 10000);

    } catch (err) {
      log(`❌ ERROR: ${err.name} - ${err.message}`);
      console.error('[SCANNER] Start error:', err);
      
      streamActiveRef.current = false;
      
      let msg = '📷 Camera failed';
      if (err.name === 'NotAllowedError') msg = '📷 Camera permission denied. Please allow camera access.';
      else if (err.name === 'NotFoundError') msg = '📷 No camera found on this device.';
      else if (err.name === 'NotReadableError') msg = '📷 Camera is being used by another app.';
      else if (err.name === 'OverconstrainedError') msg = '📷 Camera constraints not supported.';
      
      setError(msg);
      stopScanner('error');
    }
  }, [log, stopScanner]);

  // ============================================
  // HANDLE BARCODE FOUND
  // ============================================
  const handleBarcodeFound = useCallback(async (code) => {
    log(`Processing barcode: ${code}`);
    
    // Stop scanning but keep stream briefly for visual feedback
    if (scanIntervalRef.current) {
      clearInterval(scanIntervalRef.current);
      scanIntervalRef.current = null;
    }
    
    setScanStatus('detected');
    setDetectedCode(code);

    // Brief visual feedback
    await new Promise(r => setTimeout(r, 500));
    
    // Now stop camera
    stopScanner('barcode-detected');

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
        log(`Product found: ${product.product_name}`);
        onProductFound(product);
        onClose();
      } else if (response.status === 404) {
        log('Product not found in database');
        setNotFoundBarcode(code);
      } else {
        const err = await response.json().catch(() => ({}));
        setError(err.detail || 'Lookup failed');
      }
    } catch (err) {
      log(`Lookup error: ${err.message}`);
      setError('Network error during lookup');
    }
  }, [log, stopScanner, token, onProductFound, onClose]);

  // ============================================
  // USER ACTIONS
  // ============================================
  const handleManualBarcode = useCallback(async (code) => {
    await handleBarcodeFound(code);
  }, [handleBarcodeFound]);

  const handleClose = useCallback(() => {
    log('👆 Close button clicked');
    stopScanner('user-close');
    onClose();
  }, [log, stopScanner, onClose]);

  const handleSaveCustom = useCallback((product) => {
    onProductFound(product);
    onClose();
  }, [onProductFound, onClose]);

  const handleScanAnother = useCallback(() => {
    setNotFoundBarcode(null);
    setError('');
    setDetectedCode('');
    setScanStatus('idle');
    streamActiveRef.current = false; // Reset flag so start can proceed
    startScanner();
  }, [startScanner]);

  const handleSearchFood = useCallback(() => {
    const code = notFoundBarcode;
    stopScanner('search-food');
    onOpenFoodSearch(code);
    onClose();
  }, [notFoundBarcode, stopScanner, onOpenFoodSearch, onClose]);

  // ============================================
  // EFFECT: Start camera when modal opens
  // DEPENDENCIES: ONLY isOpen - no other deps that could trigger restart
  // ============================================
  useEffect(() => {
    log(`🔄 Modal isOpen effect: ${isOpen}`);
    
    if (isOpen) {
      // Reset all UI state for fresh open
      setNotFoundBarcode(null);
      setShowAddFromLabel(false);
      setError('');
      setDetectedCode('');
      setScanStatus('idle');
      setDebugLog([]);
      streamActiveRef.current = false; // Ensure clean start
      
      // Start after brief delay for DOM to be ready
      const timer = setTimeout(() => {
        if (mountedRef.current) {
          startScanner();
        }
      }, 150);
      
      return () => {
        clearTimeout(timer);
        // NOTE: Do NOT stop scanner here - this cleanup runs on every re-render
        // We only stop on explicit close or unmount
        log(`  Effect cleanup (but NOT stopping scanner)`);
      };
    }
    // When isOpen becomes false, handleClose() will have already called stopScanner
  }, [isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  // ============================================
  // EFFECT: Component mount/unmount tracking
  // ============================================
  useEffect(() => {
    mountedRef.current = true;
    log('📍 Component mounted');
    
    return () => {
      log('📍 Component unmounting');
      console.trace('[SCANNER] Component unmounting');
      mountedRef.current = false;
      stopScanner('unmount');
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ============================================
  // RENDER - Don't render if closed
  // ============================================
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
              
              {/* Loading state */}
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

            {/* Status indicator */}
            <div style={{ textAlign: 'center', marginTop: '12px', fontSize: '14px' }}>
              {scanStatus === 'scanning' && <span style={{ color: '#2563eb' }}>🔍 Point camera at barcode</span>}
              {scanStatus === 'detected' && <span style={{ color: '#16a34a' }}>✓ Found: {detectedCode}</span>}
            </div>

            {/* Debug log - visible for testing */}
            <div style={{
              marginTop: '8px',
              padding: '8px',
              background: '#1a1a2e',
              borderRadius: '4px',
              fontSize: '10px',
              fontFamily: 'monospace',
              color: '#4ade80',
              maxHeight: '120px',
              overflowY: 'auto'
            }}>
              <div style={{ color: '#fbbf24', marginBottom: '4px' }}>Debug Log (check Safari Web Inspector for traces):</div>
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
                💡 Try better lighting or move closer to the barcode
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
