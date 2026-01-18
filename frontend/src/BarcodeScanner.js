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

// Main scanner component
export function BarcodeScanner({ isOpen, onClose, onProductFound, onOpenFoodSearch, token }) {
  // ============================================
  // UI STATE
  // ============================================
  const [error, setError] = useState('');
  const [cameraReady, setCameraReady] = useState(false);
  const [scanStatus, setScanStatus] = useState('idle'); // idle | scanning | detected | needs-tap
  const [detectedCode, setDetectedCode] = useState('');
  const [showTimeoutTip, setShowTimeoutTip] = useState(false);
  const [notFoundBarcode, setNotFoundBarcode] = useState(null);
  const [showAddFromLabel, setShowAddFromLabel] = useState(false);
  const [debugLog, setDebugLog] = useState([]);
  const [showDebugPanel, setShowDebugPanel] = useState(true);

  // ============================================
  // REFS - Camera resources
  // ============================================
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const readerRef = useRef(null);
  const scanIntervalRef = useRef(null);
  const timeoutRef = useRef(null);
  const healthIntervalRef = useRef(null);
  const mountedRef = useRef(true);
  const streamActiveRef = useRef(false);
  const retryCountRef = useRef(0);
  const userGestureRef = useRef(false); // Track if we have user gesture

  // ============================================
  // DEBUG LOGGER - stores all logs for copy
  // ============================================
  const logRef = useRef([]);
  
  const log = useCallback((msg, isError = false) => {
    const timestamp = ts();
    const entry = `[${timestamp}] ${msg}`;
    console.log(`[SCANNER] ${entry}`);
    if (isError) console.error(`[SCANNER ERROR] ${entry}`);
    
    logRef.current.push(entry);
    // Keep last 100 entries
    if (logRef.current.length > 100) {
      logRef.current = logRef.current.slice(-100);
    }
    
    setDebugLog(prev => [...prev.slice(-30), entry]);
  }, []);

  // Copy logs to clipboard
  const copyLogs = useCallback(async () => {
    const video = videoRef.current;
    const stream = streamRef.current;
    const track = stream?.getVideoTracks()[0];
    
    // Add current state snapshot
    const snapshot = [
      '=== CURRENT STATE SNAPSHOT ===',
      `Time: ${new Date().toISOString()}`,
      `Video: readyState=${video?.readyState}, paused=${video?.paused}, currentTime=${video?.currentTime?.toFixed(2)}, dimensions=${video?.videoWidth}x${video?.videoHeight}`,
      `Stream: id=${stream?.id || 'null'}, active=${stream?.active}`,
      `Track: readyState=${track?.readyState || 'null'}, muted=${track?.muted}, enabled=${track?.enabled}`,
      track ? `Track settings: ${JSON.stringify(track.getSettings())}` : 'No track',
      '=== END SNAPSHOT ===',
      '',
      '=== FULL LOG ===',
      ...logRef.current
    ].join('\n');
    
    try {
      await navigator.clipboard.writeText(snapshot);
      log('📋 Logs copied to clipboard!');
      alert('Logs copied to clipboard!');
    } catch (e) {
      // Fallback for iOS
      const textArea = document.createElement('textarea');
      textArea.value = snapshot;
      textArea.style.position = 'fixed';
      textArea.style.left = '-9999px';
      document.body.appendChild(textArea);
      textArea.select();
      try {
        document.execCommand('copy');
        log('📋 Logs copied (fallback)!');
        alert('Logs copied to clipboard!');
      } catch (e2) {
        log('❌ Copy failed: ' + e2.message, true);
        alert('Copy failed. Logs in console.');
      }
      document.body.removeChild(textArea);
    }
  }, [log]);

  // ============================================
  // VIDEO HEALTH CHECK - periodic monitoring
  // ============================================
  const logVideoHealth = useCallback(() => {
    const video = videoRef.current;
    const stream = streamRef.current;
    const track = stream?.getVideoTracks()[0];
    
    if (!video || !stream) return;
    
    const health = {
      v_ready: video.readyState,
      v_paused: video.paused,
      v_time: video.currentTime?.toFixed(1),
      v_dim: `${video.videoWidth}x${video.videoHeight}`,
      s_active: stream.active,
      t_state: track?.readyState || 'none',
      t_muted: track?.muted,
      t_enabled: track?.enabled
    };
    
    log(`📊 Health: ${JSON.stringify(health)}`);
    
    // Detect black screen conditions
    if (track && track.readyState !== 'live') {
      log('⚠️ TRACK NOT LIVE - may cause black screen', true);
    }
    if (video.readyState < 2) {
      log('⚠️ VIDEO NOT READY - readyState < 2', true);
    }
  }, [log]);

  // ============================================
  // STOP SCANNER - ONLY on explicit close/unmount
  // ============================================
  const stopScanner = useCallback((reason) => {
    log(`🛑 STOP called: ${reason}`);
    console.trace(`[SCANNER] stopScanner - reason: ${reason}`);
    
    streamActiveRef.current = false;
    
    // Clear intervals
    if (scanIntervalRef.current) {
      clearInterval(scanIntervalRef.current);
      scanIntervalRef.current = null;
    }
    if (healthIntervalRef.current) {
      clearInterval(healthIntervalRef.current);
      healthIntervalRef.current = null;
    }
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    
    // Reset reader
    if (readerRef.current) {
      try { readerRef.current.reset(); } catch(e) {}
      readerRef.current = null;
    }
    
    // Stop tracks
    if (streamRef.current) {
      const tracks = streamRef.current.getTracks();
      tracks.forEach(track => {
        log(`  Stopping track: ${track.label} state=${track.readyState}`);
        console.trace(`[SCANNER] Stopping track: ${track.label}`);
        track.stop();
      });
      streamRef.current = null;
    }
    
    // Clear video srcObject but keep video element mounted
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    
    setCameraReady(false);
    log(`✅ STOP complete: ${reason}`);
  }, [log]);

  // ============================================
  // AUTO-RESTART on unexpected stream end (max 1 retry)
  // ============================================
  const handleUnexpectedEnd = useCallback((reason) => {
    log(`⚠️ UNEXPECTED END: ${reason}`, true);
    
    if (retryCountRef.current >= 1) {
      log('❌ Max retries (1) reached, not restarting', true);
      setError('Camera stopped unexpectedly. Please close and reopen scanner.');
      return;
    }
    
    if (!streamActiveRef.current || !mountedRef.current) {
      log('  Not restarting - scanner not active or unmounted');
      return;
    }
    
    retryCountRef.current += 1;
    log(`🔄 AUTO-RESTART attempt ${retryCountRef.current}`);
    
    // Clear old stream without calling full stopScanner
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    
    // Restart after brief delay
    setTimeout(() => {
      if (mountedRef.current && streamActiveRef.current) {
        startCamera();
      }
    }, 500);
  }, [log]);

  // ============================================
  // START CAMERA - core camera initialization
  // ============================================
  const startCamera = useCallback(async () => {
    if (streamRef.current) {
      log('⚠️ startCamera blocked - stream exists');
      return;
    }
    
    log('🚀 startCamera starting...');
    setError('');
    setCameraReady(false);
    setScanStatus('idle');

    try {
      // Request camera
      let stream;
      try {
        log('  Requesting rear camera...');
        stream = await navigator.mediaDevices.getUserMedia({
          video: { 
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 }
          },
          audio: false
        });
      } catch (e) {
        log(`  Rear failed: ${e.name}, trying any camera`);
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: false
        });
      }

      if (!mountedRef.current) {
        log('  Aborted - unmounted during getUserMedia');
        stream.getTracks().forEach(t => t.stop());
        return;
      }

      streamRef.current = stream;
      streamActiveRef.current = true;
      
      // Log stream details
      const tracks = stream.getVideoTracks();
      log(`  Stream: id=${stream.id}, tracks=${tracks.length}`);
      
      tracks.forEach(track => {
        const settings = track.getSettings();
        log(`  Track: "${track.label}" state=${track.readyState} enabled=${track.enabled}`);
        log(`  Settings: ${JSON.stringify(settings)}`);
        
        // Monitor track events for unexpected stops
        track.onended = () => {
          const t = ts();
          log(`⚠️ TRACK ENDED [${t}]: ${track.label}`, true);
          console.trace(`[SCANNER ${t}] Track ended unexpectedly`);
          handleUnexpectedEnd('track.onended');
        };
        
        track.onmute = () => {
          log(`⚠️ TRACK MUTED [${ts()}]: ${track.label}`, true);
          console.trace(`[SCANNER] Track muted`);
        };
        
        track.onunmute = () => {
          log(`✓ Track unmuted: ${track.label}`);
        };
      });

      // Get video element
      const video = videoRef.current;
      if (!video) {
        throw new Error('Video element not found');
      }

      // iOS requirements - set BEFORE srcObject
      video.muted = true;
      video.playsInline = true;
      video.autoplay = true;
      video.setAttribute('muted', '');
      video.setAttribute('playsinline', '');
      video.setAttribute('webkit-playsinline', '');
      video.setAttribute('autoplay', '');
      
      log('  Setting srcObject...');
      video.srcObject = stream;

      // Wait for metadata
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Metadata timeout')), 10000);
        
        const onMeta = () => {
          video.removeEventListener('loadedmetadata', onMeta);
          clearTimeout(timeout);
          log(`  Metadata loaded: ${video.videoWidth}x${video.videoHeight}`);
          resolve();
        };
        
        video.addEventListener('loadedmetadata', onMeta);
        if (video.readyState >= 1) {
          video.removeEventListener('loadedmetadata', onMeta);
          clearTimeout(timeout);
          log(`  Already have metadata: readyState=${video.readyState}`);
          resolve();
        }
      });

      // Play video - this is where iOS can fail without user gesture
      log('  Calling play()...');
      try {
        await video.play();
        log(`  Play succeeded: paused=${video.paused}`);
      } catch (playError) {
        log(`  Play failed: ${playError.name} - ${playError.message}`, true);
        
        // iOS requires user gesture - show tap button
        if (playError.name === 'NotAllowedError') {
          log('  Showing "Tap to Start" button');
          setScanStatus('needs-tap');
          return; // Don't proceed until user taps
        }
        
        // Retry once after delay
        await new Promise(r => setTimeout(r, 300));
        try {
          await video.play();
          log('  Play retry succeeded');
        } catch (e2) {
          throw new Error(`Play failed after retry: ${e2.message}`);
        }
      }

      // Small delay for video to stabilize
      await new Promise(r => setTimeout(r, 200));
      
      // Verify track is live
      const currentTrack = streamRef.current?.getVideoTracks()[0];
      if (currentTrack?.readyState !== 'live') {
        throw new Error(`Track not live: ${currentTrack?.readyState}`);
      }

      log(`  Video dimensions: ${video.videoWidth}x${video.videoHeight}`);
      logVideoHealth();

      setCameraReady(true);
      setScanStatus('scanning');
      log('✅ Camera ready');

      // Start barcode reader
      const hints = new Map();
      hints.set(DecodeHintType.POSSIBLE_FORMATS, [
        BarcodeFormat.EAN_13, BarcodeFormat.EAN_8,
        BarcodeFormat.UPC_A, BarcodeFormat.UPC_E,
        BarcodeFormat.CODE_128
      ]);
      hints.set(DecodeHintType.TRY_HARDER, true);
      
      const reader = new BrowserMultiFormatReader(hints);
      readerRef.current = reader;

      // Decode loop
      let lastDecode = 0;
      scanIntervalRef.current = setInterval(async () => {
        if (!streamActiveRef.current || !streamRef.current || !videoRef.current) return;
        
        const now = Date.now();
        if (now - lastDecode < 300) return;
        lastDecode = now;

        const v = videoRef.current;
        if (!v || v.paused || v.videoWidth === 0) return;

        try {
          const result = await reader.decodeFromVideoElement(v);
          if (result && streamActiveRef.current) {
            log(`🎯 DETECTED: ${result.getText()}`);
            handleBarcodeFound(result.getText());
          }
        } catch (e) {
          // NotFoundException is normal
        }
      }, 300);

      // Health check every 2 seconds
      healthIntervalRef.current = setInterval(() => {
        if (streamActiveRef.current) {
          logVideoHealth();
        }
      }, 2000);

      // Timeout tip
      timeoutRef.current = setTimeout(() => {
        if (streamActiveRef.current) setShowTimeoutTip(true);
      }, 10000);

    } catch (err) {
      log(`❌ ERROR: ${err.name} - ${err.message}`, true);
      streamActiveRef.current = false;
      
      let msg = 'Camera failed to start';
      if (err.name === 'NotAllowedError') msg = 'Camera permission denied';
      else if (err.name === 'NotFoundError') msg = 'No camera found';
      else if (err.name === 'NotReadableError') msg = 'Camera in use by another app';
      
      setError(msg);
    }
  }, [log, logVideoHealth, handleUnexpectedEnd]);

  // ============================================
  // TAP TO START - for iOS user gesture requirement
  // ============================================
  const handleTapToStart = useCallback(async () => {
    log('👆 Tap to Start pressed');
    userGestureRef.current = true;
    
    const video = videoRef.current;
    if (!video) return;
    
    try {
      await video.play();
      log('  Play after tap succeeded');
      setCameraReady(true);
      setScanStatus('scanning');
      
      // Start decode loop if not running
      if (!scanIntervalRef.current && readerRef.current) {
        let lastDecode = 0;
        scanIntervalRef.current = setInterval(async () => {
          if (!streamActiveRef.current || !streamRef.current || !videoRef.current) return;
          const now = Date.now();
          if (now - lastDecode < 300) return;
          lastDecode = now;
          const v = videoRef.current;
          if (!v || v.paused || v.videoWidth === 0) return;
          try {
            const result = await readerRef.current.decodeFromVideoElement(v);
            if (result && streamActiveRef.current) {
              log(`🎯 DETECTED: ${result.getText()}`);
              handleBarcodeFound(result.getText());
            }
          } catch (e) {}
        }, 300);
      }
    } catch (e) {
      log(`  Play after tap failed: ${e.message}`, true);
      setError('Could not start camera. Please try again.');
    }
  }, [log]);

  // ============================================
  // HANDLE BARCODE FOUND
  // ============================================
  const handleBarcodeFound = useCallback(async (code) => {
    log(`Processing: ${code}`);
    
    if (scanIntervalRef.current) {
      clearInterval(scanIntervalRef.current);
      scanIntervalRef.current = null;
    }
    
    setScanStatus('detected');
    setDetectedCode(code);
    await new Promise(r => setTimeout(r, 500));
    
    stopScanner('barcode-detected');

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
        log(`Found: ${product.product_name}`);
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
      log(`Lookup error: ${err.message}`, true);
      setError('Network error');
    }
  }, [log, stopScanner, token, onProductFound, onClose]);

  // ============================================
  // USER ACTIONS
  // ============================================
  const handleManualBarcode = useCallback(async (code) => {
    await handleBarcodeFound(code);
  }, [handleBarcodeFound]);

  const handleClose = useCallback(() => {
    log('👆 Close clicked');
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
    retryCountRef.current = 0;
    streamActiveRef.current = false;
    startCamera();
  }, [startCamera]);

  const handleSearchFood = useCallback(() => {
    const code = notFoundBarcode;
    stopScanner('search-food');
    onOpenFoodSearch(code);
    onClose();
  }, [notFoundBarcode, stopScanner, onOpenFoodSearch, onClose]);

  // ============================================
  // GLOBAL EVENT LISTENERS for iOS debugging
  // ============================================
  useEffect(() => {
    if (!isOpen) return;

    const onVisibilityChange = () => {
      log(`📱 visibilitychange: ${document.visibilityState}`);
      if (document.visibilityState === 'hidden' && streamRef.current) {
        log('  Page hidden with active stream');
      }
    };

    const onPageHide = () => {
      log('📱 pagehide event', true);
    };

    const onBlur = () => {
      log('📱 window blur');
    };

    const onFocus = () => {
      log('📱 window focus');
      // Check if stream is still alive after focus
      const track = streamRef.current?.getVideoTracks()[0];
      if (track) {
        log(`  Track after focus: state=${track.readyState} enabled=${track.enabled}`);
      }
    };

    const onOrientationChange = () => {
      log(`📱 orientationchange: ${window.orientation || screen.orientation?.angle}`);
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    window.addEventListener('orientationchange', onOrientationChange);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('orientationchange', onOrientationChange);
    };
  }, [isOpen, log]);

  // ============================================
  // EFFECT: Start camera when modal opens
  // ============================================
  useEffect(() => {
    if (isOpen) {
      log('🔓 Modal opened');
      setNotFoundBarcode(null);
      setShowAddFromLabel(false);
      setError('');
      setDetectedCode('');
      setScanStatus('idle');
      setShowTimeoutTip(false);
      retryCountRef.current = 0;
      logRef.current = [];
      setDebugLog([]);
      userGestureRef.current = true; // Modal open IS from user click
      
      // Start camera immediately (we have user gesture from clicking "Scan Barcode")
      const timer = setTimeout(() => {
        if (mountedRef.current) {
          startCamera();
        }
      }, 100);
      
      return () => clearTimeout(timer);
    }
  }, [isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  // ============================================
  // EFFECT: Mount/unmount tracking
  // ============================================
  useEffect(() => {
    mountedRef.current = true;
    log('📍 Mounted');
    
    return () => {
      log('📍 Unmounting');
      console.trace('[SCANNER] Component unmounting');
      mountedRef.current = false;
      stopScanner('unmount');
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ============================================
  // RENDER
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

  // Main scanner view
  return (
    <div className="modal-overlay" onClick={handleClose}>
      <div className="modal-content barcode-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '500px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
          <h2 style={{ margin: 0, fontSize: '18px' }}>Scan Barcode</h2>
          <button className="modal-close" onClick={handleClose}>×</button>
        </div>

        {error ? (
          <>
            <div style={{ padding: '12px', background: '#fee2e2', color: '#dc2626', borderRadius: '8px', marginBottom: '16px' }}>
              {error}
            </div>
            
            {/* DEBUG PANEL - always show for troubleshooting */}
            <div style={{ marginBottom: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                <span style={{ fontSize: '11px', color: '#666' }}>Debug Log</span>
                <button
                  onClick={copyLogs}
                  style={{
                    fontSize: '11px',
                    padding: '4px 8px',
                    background: '#3b82f6',
                    color: '#fff',
                    border: 'none',
                    borderRadius: '4px',
                    cursor: 'pointer'
                  }}
                >
                  📋 Copy Logs
                </button>
              </div>
              <div style={{
                padding: '8px',
                background: '#0f172a',
                borderRadius: '6px',
                fontSize: '9px',
                fontFamily: 'monospace',
                color: '#4ade80',
                maxHeight: '100px',
                overflowY: 'auto',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-all'
              }}>
                {debugLog.length === 0 ? 'No logs yet' : debugLog.map((line, i) => (
                  <div key={i} style={{ color: line.includes('⚠️') || line.includes('❌') ? '#f87171' : '#94a3b8' }}>
                    {line}
                  </div>
                ))}
              </div>
            </div>
            
            <ManualBarcodeInput onSubmit={handleManualBarcode} />
          </>
        ) : (
          <>
            {/* VIDEO CONTAINER - Fixed size, no transitions, always mounted */}
            <div style={{ 
              position: 'relative',
              width: '100%',
              height: '280px',
              background: '#000',
              borderRadius: '12px',
              overflow: 'hidden'
              // NO transitions, filters, or backdrop
            }}>
              {/* Video element - ALWAYS rendered, never conditionally removed */}
              <video
                ref={videoRef}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  height: '100%',
                  objectFit: 'cover',
                  // NO display:none or visibility:hidden ever
                }}
                playsInline
                muted
                autoPlay
              />
              
              {/* Scanning overlay */}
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
              
              {/* Tap to Start button for iOS */}
              {scanStatus === 'needs-tap' && (
                <div style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  right: 0,
                  bottom: 0,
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
                      borderRadius: '8px',
                      cursor: 'pointer'
                    }}
                  >
                    Tap to Start Camera
                  </button>
                </div>
              )}
              
              {/* Loading state */}
              {!cameraReady && !error && scanStatus !== 'needs-tap' && (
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
            <div style={{ textAlign: 'center', marginTop: '8px', fontSize: '14px' }}>
              {scanStatus === 'scanning' && <span style={{ color: '#2563eb' }}>🔍 Point at barcode</span>}
              {scanStatus === 'detected' && <span style={{ color: '#16a34a' }}>✓ Found: {detectedCode}</span>}
              {scanStatus === 'needs-tap' && <span style={{ color: '#f59e0b' }}>Tap button to start</span>}
            </div>

            {/* Timeout tip */}
            {showTimeoutTip && scanStatus === 'scanning' && (
              <div style={{
                marginTop: '8px',
                padding: '8px',
                background: '#fef3c7',
                borderRadius: '6px',
                fontSize: '12px',
                color: '#92400e',
                textAlign: 'center'
              }}>
                💡 Try better lighting or move closer
              </div>
            )}

            {/* DEBUG PANEL */}
            <div style={{ marginTop: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                <button
                  onClick={() => setShowDebugPanel(!showDebugPanel)}
                  style={{ fontSize: '11px', color: '#666', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
                >
                  {showDebugPanel ? '▼ Debug Log' : '▶ Debug Log'}
                </button>
                <button
                  onClick={copyLogs}
                  style={{
                    fontSize: '11px',
                    padding: '4px 8px',
                    background: '#3b82f6',
                    color: '#fff',
                    border: 'none',
                    borderRadius: '4px',
                    cursor: 'pointer'
                  }}
                >
                  📋 Copy Logs
                </button>
              </div>
              
              {showDebugPanel && (
                <div style={{
                  padding: '8px',
                  background: '#0f172a',
                  borderRadius: '6px',
                  fontSize: '9px',
                  fontFamily: 'monospace',
                  color: '#4ade80',
                  maxHeight: '150px',
                  overflowY: 'auto',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-all'
                }}>
                  {debugLog.length === 0 ? 'Waiting for logs...' : debugLog.map((line, i) => (
                    <div key={i} style={{ color: line.includes('⚠️') || line.includes('❌') ? '#f87171' : line.includes('✅') || line.includes('✓') ? '#4ade80' : '#94a3b8' }}>
                      {line}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <ManualBarcodeInput onSubmit={handleManualBarcode} />
          </>
        )}

        <div style={{ marginTop: '12px', textAlign: 'center' }}>
          <button className="btn-secondary" onClick={handleClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

export default BarcodeScanner;
