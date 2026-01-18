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
  // REFS - Camera resources (NEVER recreated)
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
  const srcObjectSetRef = useRef(false); // Guard: only set srcObject ONCE per open
  const reattachRetryRef = useRef(0); // Watchdog retry counter

  // ============================================
  // DEBUG LOGGER
  // ============================================
  const logRef = useRef([]);
  
  const log = useCallback((msg, isError = false) => {
    const timestamp = ts();
    const entry = `[${timestamp}] ${msg}`;
    console.log(`[SCANNER] ${entry}`);
    if (isError) console.error(`[SCANNER ERROR] ${entry}`);
    
    logRef.current.push(entry);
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
      log('📋 Logs copied!');
      alert('Logs copied to clipboard!');
    } catch (e) {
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
      }
      document.body.removeChild(textArea);
    }
  }, [log]);

  // ============================================
  // RENDER WATCHDOG - reattach srcObject if video goes stale
  // ============================================
  const reattachVideo = useCallback(async () => {
    const video = videoRef.current;
    const stream = streamRef.current;
    
    if (!video || !stream || !streamActiveRef.current) return false;
    
    const track = stream.getVideoTracks()[0];
    if (!track || track.readyState !== 'live') {
      log('⚠️ Reattach skipped - track not live');
      return false;
    }
    
    if (reattachRetryRef.current >= 2) {
      log('⚠️ Reattach max retries reached');
      return false;
    }
    
    reattachRetryRef.current += 1;
    log(`🔄 REATTACH attempt ${reattachRetryRef.current}: video.readyState=${video.readyState}, dim=${video.videoWidth}x${video.videoHeight}`);
    
    try {
      // Reattach srcObject
      video.srcObject = stream;
      
      // Wait for metadata
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('timeout')), 3000);
        const onMeta = () => {
          video.removeEventListener('loadedmetadata', onMeta);
          clearTimeout(timeout);
          resolve();
        };
        video.addEventListener('loadedmetadata', onMeta);
        if (video.readyState >= 1) {
          video.removeEventListener('loadedmetadata', onMeta);
          clearTimeout(timeout);
          resolve();
        }
      });
      
      // Play
      await video.play();
      log(`✅ Reattach success: readyState=${video.readyState}, dim=${video.videoWidth}x${video.videoHeight}`);
      reattachRetryRef.current = 0; // Reset on success
      return true;
    } catch (e) {
      log(`❌ Reattach failed: ${e.message}`, true);
      return false;
    }
  }, [log]);

  // ============================================
  // VIDEO HEALTH CHECK with watchdog
  // ============================================
  const checkVideoHealth = useCallback(() => {
    const video = videoRef.current;
    const stream = streamRef.current;
    
    if (!video || !stream || !streamActiveRef.current) return;
    
    const track = stream.getVideoTracks()[0];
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
    
    // WATCHDOG: If track is live but video is stale, reattach
    if (track && track.readyState === 'live') {
      if (video.readyState < 2 || video.videoWidth === 0) {
        log('⚠️ VIDEO STALE while track live - triggering reattach', true);
        reattachVideo();
      }
    }
  }, [log, reattachVideo]);

  // ============================================
  // STOP SCANNER - ONLY on explicit close/unmount
  // ============================================
  const stopScanner = useCallback((reason) => {
    log(`🛑 STOP: ${reason}`);
    console.trace(`[SCANNER] stopScanner - ${reason}`);
    
    streamActiveRef.current = false;
    srcObjectSetRef.current = false;
    reattachRetryRef.current = 0;
    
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
    
    if (readerRef.current) {
      try { readerRef.current.reset(); } catch(e) {}
      readerRef.current = null;
    }
    
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => {
        log(`  Stopping track: ${track.label}`);
        track.stop();
      });
      streamRef.current = null;
    }
    
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    
    setCameraReady(false);
    log(`✅ STOP complete`);
  }, [log]);

  // ============================================
  // START CAMERA
  // ============================================
  const startCamera = useCallback(async () => {
    if (streamRef.current) {
      log('⚠️ startCamera blocked - stream exists');
      return;
    }
    
    log('🚀 startCamera');
    setError('');
    setCameraReady(false);
    setScanStatus('idle');
    srcObjectSetRef.current = false;
    reattachRetryRef.current = 0;

    try {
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
        log(`  Rear failed: ${e.name}, trying any`);
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }

      if (!mountedRef.current) {
        log('  Aborted - unmounted');
        stream.getTracks().forEach(t => t.stop());
        return;
      }

      streamRef.current = stream;
      streamActiveRef.current = true;
      
      const tracks = stream.getVideoTracks();
      log(`  Stream: id=${stream.id}, tracks=${tracks.length}`);
      
      tracks.forEach(track => {
        log(`  Track: "${track.label}" state=${track.readyState}`);
        
        track.onended = () => {
          log(`⚠️ TRACK ENDED: ${track.label}`, true);
          console.trace('[SCANNER] Track ended');
        };
        track.onmute = () => {
          log(`⚠️ TRACK MUTED: ${track.label}`, true);
        };
        track.onunmute = () => {
          log(`✓ Track unmuted: ${track.label}`);
        };
      });

      // Get video element and set iOS-safe props ONCE
      const video = videoRef.current;
      if (!video) {
        throw new Error('Video element not found');
      }

      // Set iOS props ONCE
      video.playsInline = true;
      video.muted = true;
      video.autoplay = true;
      video.setAttribute('playsinline', '');
      video.setAttribute('muted', '');
      video.setAttribute('autoplay', '');
      
      // Set srcObject ONCE (guarded)
      if (!srcObjectSetRef.current) {
        log('  Setting srcObject (ONCE)');
        video.srcObject = stream;
        srcObjectSetRef.current = true;
      }

      // Wait for metadata
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Metadata timeout')), 10000);
        const onMeta = () => {
          video.removeEventListener('loadedmetadata', onMeta);
          clearTimeout(timeout);
          log(`  Metadata: ${video.videoWidth}x${video.videoHeight}`);
          resolve();
        };
        video.addEventListener('loadedmetadata', onMeta);
        if (video.readyState >= 1) {
          video.removeEventListener('loadedmetadata', onMeta);
          clearTimeout(timeout);
          resolve();
        }
      });

      // Play video
      log('  Calling play()...');
      try {
        await video.play();
        log(`  Play OK: paused=${video.paused}`);
      } catch (playError) {
        log(`  Play failed: ${playError.name}`, true);
        if (playError.name === 'NotAllowedError') {
          setScanStatus('needs-tap');
          return;
        }
        await new Promise(r => setTimeout(r, 300));
        await video.play();
      }

      await new Promise(r => setTimeout(r, 200));
      
      const currentTrack = streamRef.current?.getVideoTracks()[0];
      if (currentTrack?.readyState !== 'live') {
        throw new Error(`Track not live: ${currentTrack?.readyState}`);
      }

      log(`  Video ready: ${video.videoWidth}x${video.videoHeight}`);
      setCameraReady(true);
      setScanStatus('scanning');

      // Barcode reader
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
        } catch (e) {}
      }, 300);

      // Health check with watchdog every 2s
      healthIntervalRef.current = setInterval(() => {
        if (streamActiveRef.current) {
          checkVideoHealth();
        }
      }, 2000);

      timeoutRef.current = setTimeout(() => {
        if (streamActiveRef.current) setShowTimeoutTip(true);
      }, 10000);

    } catch (err) {
      log(`❌ ERROR: ${err.name} - ${err.message}`, true);
      streamActiveRef.current = false;
      
      let msg = 'Camera failed to start';
      if (err.name === 'NotAllowedError') msg = 'Camera permission denied';
      else if (err.name === 'NotFoundError') msg = 'No camera found';
      else if (err.name === 'NotReadableError') msg = 'Camera in use';
      
      setError(msg);
    }
  }, [log, checkVideoHealth]);

  // ============================================
  // TAP TO START (iOS)
  // ============================================
  const handleTapToStart = useCallback(async () => {
    log('👆 Tap to Start');
    const video = videoRef.current;
    if (!video) return;
    
    try {
      await video.play();
      log('  Play after tap OK');
      setCameraReady(true);
      setScanStatus('scanning');
      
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
      setError('Could not start camera');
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
    log('👆 Close');
    stopScanner('user-close');
    onClose();
  }, [log, stopScanner, onClose]);

  const handleSaveCustom = useCallback((product) => {
    onProductFound(product);
    onClose();
  }, [onProductFound, onClose]);

  const handleScanAnother = useCallback(() => {
    setNotFoundBarcode(null);
    setShowAddFromLabel(false);
    setError('');
    setDetectedCode('');
    setScanStatus('idle');
    retryCountRef.current = 0;
    streamActiveRef.current = false;
    srcObjectSetRef.current = false;
    startCamera();
  }, [startCamera]);

  const handleSearchFood = useCallback(() => {
    const code = notFoundBarcode;
    stopScanner('search-food');
    onOpenFoodSearch(code);
    onClose();
  }, [notFoundBarcode, stopScanner, onOpenFoodSearch, onClose]);

  // ============================================
  // GLOBAL EVENT LISTENERS
  // ============================================
  useEffect(() => {
    if (!isOpen) return;

    const onVisibilityChange = () => {
      log(`📱 visibility: ${document.visibilityState}`);
    };
    const onBlur = () => log('📱 blur');
    const onFocus = () => {
      log('📱 focus');
      // Check video health on focus return
      if (streamActiveRef.current) {
        checkVideoHealth();
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
    };
  }, [isOpen, log, checkVideoHealth]);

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
      srcObjectSetRef.current = false;
      reattachRetryRef.current = 0;
      
      const timer = setTimeout(() => {
        if (mountedRef.current) {
          startCamera();
        }
      }, 100);
      
      return () => clearTimeout(timer);
    }
  }, [isOpen]); // eslint-disable-line

  // ============================================
  // EFFECT: Mount/unmount
  // ============================================
  useEffect(() => {
    mountedRef.current = true;
    log('📍 Mounted');
    
    return () => {
      log('📍 Unmounting');
      mountedRef.current = false;
      stopScanner('unmount');
    };
  }, []); // eslint-disable-line

  // ============================================
  // RENDER - SINGLE return with video ALWAYS mounted
  // ============================================
  if (!isOpen) return null;

  // Determine which view to show (but video stays mounted)
  const showNutritionForm = showAddFromLabel && notFoundBarcode;
  const showNotFound = notFoundBarcode && !showAddFromLabel;
  const showScanner = !notFoundBarcode;

  return (
    <div className="modal-overlay" onClick={handleClose}>
      <div className="modal-content barcode-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '500px' }}>
        
        {/* Header - always visible */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
          <h2 style={{ margin: 0, fontSize: '18px' }}>
            {showNutritionForm ? 'Add Nutrition Info' : showNotFound ? 'Product Not Found' : 'Scan Barcode'}
          </h2>
          <button className="modal-close" onClick={handleClose}>×</button>
        </div>

        {/* VIDEO CONTAINER - ALWAYS MOUNTED, never display:none */}
        {/* Use opacity:0 to hide, not display:none or conditional render */}
        <div style={{ 
          position: 'relative',
          width: '100%',
          height: '280px',
          minHeight: '280px', // Fixed size prevents collapse
          background: '#000',
          borderRadius: '12px',
          overflow: 'hidden',
          // Hide with opacity when not in scanner view, but KEEP MOUNTED
          opacity: showScanner && !error ? 1 : 0,
          pointerEvents: showScanner && !error ? 'auto' : 'none',
          position: showScanner && !error ? 'relative' : 'absolute',
          // When hidden, position absolutely so it doesn't take space but stays in DOM
          ...((!showScanner || error) && {
            position: 'absolute',
            top: 0,
            left: 0,
            zIndex: -1
          })
        }}>
          {/* Video element - NEVER conditionally rendered, NEVER display:none */}
          <video
            ref={videoRef}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              height: '100%',
              objectFit: 'cover'
              // NO display:none, NO visibility:hidden EVER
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
          
          {/* Tap to Start */}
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
                  borderRadius: '8px',
                  cursor: 'pointer'
                }}
              >
                Tap to Start Camera
              </button>
            </div>
          )}
          
          {/* Loading */}
          {!cameraReady && !error && scanStatus !== 'needs-tap' && showScanner && (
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

        {/* ERROR VIEW */}
        {error && showScanner && (
          <div style={{ padding: '12px', background: '#fee2e2', color: '#dc2626', borderRadius: '8px', marginBottom: '16px' }}>
            {error}
          </div>
        )}

        {/* SCANNER VIEW CONTENT */}
        {showScanner && (
          <>
            {/* Status */}
            {!error && (
              <div style={{ textAlign: 'center', marginTop: '8px', fontSize: '14px' }}>
                {scanStatus === 'scanning' && <span style={{ color: '#2563eb' }}>🔍 Point at barcode</span>}
                {scanStatus === 'detected' && <span style={{ color: '#16a34a' }}>✓ Found: {detectedCode}</span>}
                {scanStatus === 'needs-tap' && <span style={{ color: '#f59e0b' }}>Tap button to start</span>}
              </div>
            )}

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

            {/* Debug panel */}
            <div style={{ marginTop: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                <button
                  onClick={() => setShowDebugPanel(!showDebugPanel)}
                  style={{ fontSize: '11px', color: '#666', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
                >
                  {showDebugPanel ? '▼ Debug' : '▶ Debug'}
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
                  maxHeight: '120px',
                  overflowY: 'auto',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-all'
                }}>
                  {debugLog.length === 0 ? 'Waiting...' : debugLog.map((line, i) => (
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

        {/* NUTRITION FORM VIEW */}
        {showNutritionForm && (
          <NutritionLabelForm
            barcode={notFoundBarcode}
            onSave={handleSaveCustom}
            onCancel={() => setShowAddFromLabel(false)}
            token={token}
          />
        )}

        {/* Cancel button */}
        <div style={{ marginTop: '12px', textAlign: 'center' }}>
          <button className="btn-secondary" onClick={handleClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

export default BarcodeScanner;
