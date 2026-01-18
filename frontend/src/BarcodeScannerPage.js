import React, { useState, useEffect, useRef, useCallback } from 'react';
import { BrowserMultiFormatReader, DecodeHintType, BarcodeFormat } from '@zxing/library';

const API_URL = process.env.REACT_APP_BACKEND_URL || '';

// Detect mobile
const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);

export function BarcodeScannerPage({ onClose, onProductFound, onOpenFoodSearch, token }) {
  // State
  const [phase, setPhase] = useState('ready'); // ready | starting | scanning | detected | notfound | error
  const [error, setError] = useState('');
  const [errorType, setErrorType] = useState(''); // insecure | denied | notfound | render | generic
  const [detectedCode, setDetectedCode] = useState('');
  const [notFoundBarcode, setNotFoundBarcode] = useState(null);
  const [showNutritionForm, setShowNutritionForm] = useState(false);
  const [manualBarcode, setManualBarcode] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [debugInfo, setDebugInfo] = useState({ width: 0, height: 0, attempt: 0 });

  // Refs
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const readerRef = useRef(null);
  const scanIntervalRef = useRef(null);
  const mountedRef = useRef(true);
  const retryAttemptRef = useRef(0);

  // Cleanup
  const cleanup = useCallback(() => {
    console.log('[SCANNER] Cleanup');
    if (scanIntervalRef.current) {
      clearInterval(scanIntervalRef.current);
      scanIntervalRef.current = null;
    }
    if (readerRef.current) {
      try { readerRef.current.reset(); } catch (e) {}
      readerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => {
        console.log('[SCANNER] Stop track:', t.label);
        t.stop();
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  // Get camera stream with constraints
  const getCameraStream = useCallback(async (useEnvironment) => {
    const constraints = useEnvironment
      ? { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }
      : { video: true, audio: false };
    
    console.log('[SCANNER] getUserMedia with:', JSON.stringify(constraints));
    return navigator.mediaDevices.getUserMedia(constraints);
  }, []);

  // Start scanning loop
  const startScanLoop = useCallback(() => {
    if (scanIntervalRef.current) return;
    
    const hints = new Map();
    hints.set(DecodeHintType.POSSIBLE_FORMATS, [
      BarcodeFormat.EAN_13, BarcodeFormat.EAN_8,
      BarcodeFormat.UPC_A, BarcodeFormat.UPC_E,
      BarcodeFormat.CODE_128
    ]);
    hints.set(DecodeHintType.TRY_HARDER, true);
    readerRef.current = new BrowserMultiFormatReader(hints);

    let lastDecode = 0;
    scanIntervalRef.current = setInterval(async () => {
      if (!streamRef.current || !videoRef.current || !readerRef.current) return;
      const now = Date.now();
      if (now - lastDecode < 200) return;
      lastDecode = now;
      const v = videoRef.current;
      if (v.paused || v.videoWidth === 0) return;
      try {
        const result = await readerRef.current.decodeFromVideoElement(v);
        if (result && mountedRef.current) {
          console.log('[SCANNER] Found:', result.getText());
          handleBarcodeDetected(result.getText());
        }
      } catch (e) { /* no barcode */ }
    }, 200);
  }, []);

  // Setup video element with stream
  const setupVideo = useCallback(async (stream) => {
    const video = videoRef.current;
    if (!video) throw new Error('Video element not found');

    // iOS flags
    video.playsInline = true;
    video.muted = true;
    video.autoplay = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('muted', '');
    video.setAttribute('autoplay', '');

    video.srcObject = stream;
    console.log('[SCANNER] srcObject set');

    // Wait for loadedmetadata
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Video metadata timeout')), 8000);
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

    console.log('[SCANNER] Metadata loaded:', video.videoWidth, 'x', video.videoHeight);

    // Play
    await video.play();
    console.log('[SCANNER] Playing');

    return { width: video.videoWidth, height: video.videoHeight };
  }, []);

  // START CAMERA - called from button click (user gesture)
  const startCamera = useCallback(async () => {
    console.log('[SCANNER] startCamera');
    
    // HARD CHECK 1: Secure context
    if (!window.isSecureContext) {
      console.error('[SCANNER] Not secure context');
      setError('Camera requires HTTPS (or localhost). Please use a secure connection.');
      setErrorType('insecure');
      setPhase('error');
      return;
    }

    // HARD CHECK 2: mediaDevices API
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      console.error('[SCANNER] mediaDevices not available');
      setError('Camera API not available in this browser.');
      setErrorType('generic');
      setPhase('error');
      return;
    }

    setPhase('starting');
    setError('');
    setErrorType('');
    retryAttemptRef.current = 0;

    const video = videoRef.current;
    if (!video) {
      setError('Video element not found');
      setErrorType('generic');
      setPhase('error');
      return;
    }

    // Attempt to get camera
    const attemptCamera = async (useEnvironment, attemptNum) => {
      console.log(`[SCANNER] Attempt ${attemptNum}, useEnvironment=${useEnvironment}`);
      setDebugInfo(prev => ({ ...prev, attempt: attemptNum }));

      try {
        // Get stream
        const stream = await getCameraStream(useEnvironment);

        if (!mountedRef.current) {
          stream.getTracks().forEach(t => t.stop());
          return false;
        }

        streamRef.current = stream;

        // Log available devices (debug)
        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          const videoDevices = devices.filter(d => d.kind === 'videoinput');
          console.log('[SCANNER] Video devices:', videoDevices.length);
          videoDevices.forEach((d, i) => console.log(`  ${i}: ${d.label || 'unnamed'}`));
        } catch (e) {
          console.log('[SCANNER] Could not enumerate devices');
        }

        // Setup video
        const { width, height } = await setupVideo(stream);
        setDebugInfo({ width, height, attempt: attemptNum });

        // Check for 0x0 render failure after 1 second
        await new Promise(r => setTimeout(r, 1000));

        if (!mountedRef.current) return false;

        const currentWidth = video.videoWidth;
        const currentHeight = video.videoHeight;
        setDebugInfo({ width: currentWidth, height: currentHeight, attempt: attemptNum });

        if (currentWidth === 0 || currentHeight === 0) {
          console.warn('[SCANNER] Video 0x0 after 1s - render failure');
          // Cleanup this stream
          stream.getTracks().forEach(t => t.stop());
          streamRef.current = null;
          video.srcObject = null;
          return false; // Signal to retry
        }

        return true; // Success
      } catch (err) {
        console.error('[SCANNER] Camera error:', err.name, err.message);
        
        // Handle specific errors
        if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
          setError('Camera permission denied. Please allow camera access in your browser settings.');
          setErrorType('denied');
          setPhase('error');
          return null; // Don't retry
        }
        if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
          setError('No camera detected on this device.');
          setErrorType('notfound');
          setPhase('error');
          return null; // Don't retry
        }
        if (err.name === 'NotReadableError' || err.name === 'TrackStartError') {
          setError('Camera is being used by another application.');
          setErrorType('generic');
          setPhase('error');
          return null; // Don't retry
        }
        if (err.name === 'OverconstrainedError') {
          // Constraints failed, return false to trigger fallback
          console.log('[SCANNER] OverconstrainedError - will try fallback');
          return false;
        }

        // Generic error
        return false;
      }
    };

    // ATTEMPT 1: With environment facingMode (good for mobile rear camera)
    let success = await attemptCamera(isMobile, 1);

    // ATTEMPT 2: Fallback to basic video:true (better for desktop/webcams)
    if (success === false && retryAttemptRef.current < 1) {
      retryAttemptRef.current = 1;
      console.log('[SCANNER] Retrying with fallback constraints');
      success = await attemptCamera(false, 2);
    }

    // If still failed
    if (success === false) {
      setError('Could not start camera. Video not rendering properly.');
      setErrorType('render');
      setPhase('error');
      return;
    }

    // If null, error was already set
    if (success === null) {
      return;
    }

    // Success!
    setPhase('scanning');
    startScanLoop();
  }, [getCameraStream, setupVideo, startScanLoop]);

  // Handle barcode detected
  const handleBarcodeDetected = useCallback(async (code) => {
    console.log('[SCANNER] Processing:', code);
    if (scanIntervalRef.current) {
      clearInterval(scanIntervalRef.current);
      scanIntervalRef.current = null;
    }
    setPhase('detected');
    setDetectedCode(code);
    await new Promise(r => setTimeout(r, 300));
    await lookupBarcode(code);
  }, []);

  // Lookup barcode
  const lookupBarcode = useCallback(async (code) => {
    setLookingUp(true);
    try {
      const res = await fetch(`${API_URL}/api/barcode/lookup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({ barcode: code })
      });
      if (res.ok) {
        const product = await res.json();
        cleanup();
        onProductFound(product);
        onClose();
      } else if (res.status === 404) {
        setNotFoundBarcode(code);
        setPhase('notfound');
        cleanup();
      } else {
        const err = await res.json().catch(() => ({}));
        setError(err.detail || 'Lookup failed');
        setErrorType('generic');
        setPhase('error');
      }
    } catch (err) {
      setError('Network error');
      setErrorType('generic');
      setPhase('error');
    } finally {
      setLookingUp(false);
    }
  }, [token, cleanup, onProductFound, onClose]);

  // Manual submit
  const handleManualSubmit = useCallback(async (e) => {
    e.preventDefault();
    if (!manualBarcode.trim()) return;
    if (scanIntervalRef.current) {
      clearInterval(scanIntervalRef.current);
      scanIntervalRef.current = null;
    }
    setPhase('detected');
    setDetectedCode(manualBarcode.trim());
    await lookupBarcode(manualBarcode.trim());
  }, [manualBarcode, lookupBarcode]);

  // Close
  const handleClose = useCallback(() => {
    cleanup();
    onClose();
  }, [cleanup, onClose]);

  // Scan another
  const handleScanAnother = useCallback(() => {
    setNotFoundBarcode(null);
    setShowNutritionForm(false);
    setError('');
    setErrorType('');
    setDetectedCode('');
    setManualBarcode('');
    setPhase('ready');
    retryAttemptRef.current = 0;
  }, []);

  // Search food
  const handleSearchFood = useCallback(() => {
    cleanup();
    onOpenFoodSearch(notFoundBarcode);
    onClose();
  }, [cleanup, onOpenFoodSearch, onClose, notFoundBarcode]);

  // Prevent scroll
  useEffect(() => {
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = ''; };
  }, []);

  // Mount/unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cleanup();
    };
  }, [cleanup]);

  // Error-specific UI helper
  const getErrorInstructions = () => {
    switch (errorType) {
      case 'insecure':
        return 'This page must be accessed via HTTPS or localhost for camera access.';
      case 'denied':
        return isMobile
          ? 'Go to Settings > Safari > Camera and allow access for this website.'
          : 'Click the camera icon in your browser address bar to allow access.';
      case 'notfound':
        return 'Make sure your device has a camera and it is not disabled.';
      case 'render':
        return 'The camera opened but video failed to render. Try closing other camera apps.';
      default:
        return 'Please try again or use manual barcode entry below.';
    }
  };

  // Nutrition Form Component
  const NutritionForm = () => {
    const [productName, setProductName] = useState('');
    const [calories, setCalories] = useState('');
    const [protein, setProtein] = useState('');
    const [carbs, setCarbs] = useState('');
    const [fats, setFats] = useState('');
    const [saving, setSaving] = useState(false);
    const [formError, setFormError] = useState('');

    const handleSave = async (e) => {
      e.preventDefault();
      if (!productName.trim() || !calories) return;
      setSaving(true);
      try {
        const res = await fetch(`${API_URL}/api/barcode/custom-nutrition`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
          body: JSON.stringify({
            barcode: notFoundBarcode,
            product_name: productName.trim(),
            calories_per_100g: parseFloat(calories),
            protein_per_100g: parseFloat(protein) || 0,
            carbs_per_100g: parseFloat(carbs) || 0,
            fats_per_100g: parseFloat(fats) || 0
          })
        });
        if (res.ok) {
          const product = await res.json();
          onProductFound(product);
          onClose();
        } else {
          const err = await res.json().catch(() => ({}));
          setFormError(err.detail || 'Failed');
        }
      } catch { setFormError('Network error'); }
      finally { setSaving(false); }
    };

    const inputStyle = { width: '100%', padding: '12px', fontSize: '16px', border: '1px solid #ddd', borderRadius: '8px', boxSizing: 'border-box' };

    return (
      <div style={{ position: 'fixed', inset: 0, background: '#fff', zIndex: 99999, overflow: 'auto' }}>
        <div style={{ padding: '16px', borderBottom: '1px solid #eee', display: 'flex', alignItems: 'center' }}>
          <button onClick={handleClose} style={{ background: 'none', border: 'none', fontSize: '24px', cursor: 'pointer', marginRight: '12px' }}>←</button>
          <h2 style={{ margin: 0, fontSize: '18px' }}>Add Nutrition</h2>
        </div>
        <form onSubmit={handleSave} style={{ padding: '20px' }}>
          <p style={{ fontSize: '14px', color: '#666', marginBottom: '16px' }}>Barcode: {notFoundBarcode}</p>
          {formError && <div style={{ padding: '12px', background: '#fee2e2', color: '#dc2626', borderRadius: '8px', marginBottom: '16px' }}>{formError}</div>}
          <div style={{ marginBottom: '16px' }}>
            <label style={{ display: 'block', fontSize: '14px', fontWeight: '500', marginBottom: '4px' }}>Product Name *</label>
            <input type="text" value={productName} onChange={(e) => setProductName(e.target.value)} placeholder="e.g. Greek Yogurt" required style={inputStyle} />
          </div>
          <div style={{ marginBottom: '16px' }}>
            <label style={{ display: 'block', fontSize: '14px', fontWeight: '500', marginBottom: '4px' }}>Calories per 100g *</label>
            <input type="number" value={calories} onChange={(e) => setCalories(e.target.value)} placeholder="e.g. 97" min="0" required style={inputStyle} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px', marginBottom: '16px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '14px', fontWeight: '500', marginBottom: '4px' }}>Protein</label>
              <input type="number" value={protein} onChange={(e) => setProtein(e.target.value)} placeholder="0" min="0" step="0.1" style={inputStyle} />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '14px', fontWeight: '500', marginBottom: '4px' }}>Carbs</label>
              <input type="number" value={carbs} onChange={(e) => setCarbs(e.target.value)} placeholder="0" min="0" step="0.1" style={inputStyle} />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '14px', fontWeight: '500', marginBottom: '4px' }}>Fats</label>
              <input type="number" value={fats} onChange={(e) => setFats(e.target.value)} placeholder="0" min="0" step="0.1" style={inputStyle} />
            </div>
          </div>
          <div style={{ display: 'flex', gap: '12px' }}>
            <button type="button" onClick={() => setShowNutritionForm(false)} style={{ flex: 1, padding: '14px', fontSize: '16px', background: '#e5e7eb', border: 'none', borderRadius: '8px', cursor: 'pointer' }}>Cancel</button>
            <button type="submit" disabled={saving} style={{ flex: 1, padding: '14px', fontSize: '16px', background: '#4CAF50', color: '#fff', border: 'none', borderRadius: '8px', cursor: 'pointer' }}>{saving ? 'Saving...' : 'Save'}</button>
          </div>
        </form>
      </div>
    );
  };

  // Not Found View
  if (phase === 'notfound' && notFoundBarcode) {
    if (showNutritionForm) return <NutritionForm />;
    return (
      <div style={{ position: 'fixed', inset: 0, background: '#fff', zIndex: 99999, display: 'flex', flexDirection: 'column' }}>
        <div style={{ padding: '16px', borderBottom: '1px solid #eee', display: 'flex', alignItems: 'center' }}>
          <button onClick={handleClose} style={{ background: 'none', border: 'none', fontSize: '24px', cursor: 'pointer', marginRight: '12px' }}>←</button>
          <h2 style={{ margin: 0, fontSize: '18px' }}>Not Found</h2>
        </div>
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
          <div style={{ fontSize: '64px', marginBottom: '20px' }}>🔍</div>
          <p style={{ color: '#666', marginBottom: '8px' }}>Barcode:</p>
          <p style={{ fontWeight: '600', marginBottom: '32px', fontSize: '18px' }}>{notFoundBarcode}</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', width: '100%', maxWidth: '300px' }}>
            <button onClick={() => setShowNutritionForm(true)} style={{ padding: '16px', fontSize: '16px', background: '#4CAF50', color: '#fff', border: 'none', borderRadius: '8px', cursor: 'pointer' }}>Enter Nutrition</button>
            <button onClick={handleSearchFood} style={{ padding: '16px', fontSize: '16px', background: '#e5e7eb', border: 'none', borderRadius: '8px', cursor: 'pointer' }}>Search Database</button>
            <button onClick={handleScanAnother} style={{ padding: '16px', fontSize: '16px', background: '#e5e7eb', border: 'none', borderRadius: '8px', cursor: 'pointer' }}>Scan Another</button>
          </div>
        </div>
      </div>
    );
  }

  // MAIN SCANNER VIEW
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 99999, background: '#000' }}>
      {/* VIDEO - ALWAYS mounted */}
      <video
        ref={videoRef}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          background: '#000',
          zIndex: 1
        }}
        playsInline
        muted
        autoPlay
      />

      {/* TOP BAR */}
      <div style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        padding: '16px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        background: 'linear-gradient(to bottom, rgba(0,0,0,0.6), transparent)',
        zIndex: 10
      }}>
        <button
          onClick={handleClose}
          style={{
            background: 'rgba(255,255,255,0.2)',
            border: 'none',
            borderRadius: '50%',
            width: '44px',
            height: '44px',
            fontSize: '20px',
            color: '#fff',
            cursor: 'pointer'
          }}
        >
          ←
        </button>
        <span style={{ color: '#fff', fontSize: '18px', fontWeight: '600' }}>Scan Barcode</span>
        <div style={{ width: '44px' }} />
      </div>

      {/* DEBUG INFO */}
      <div style={{
        position: 'absolute',
        top: '70px',
        left: '16px',
        background: 'rgba(0,0,0,0.7)',
        color: '#0f0',
        padding: '6px 10px',
        borderRadius: '6px',
        fontSize: '11px',
        fontFamily: 'monospace',
        zIndex: 10
      }}>
        {debugInfo.width}x{debugInfo.height} | attempt:{debugInfo.attempt} | {isMobile ? 'mobile' : 'desktop'}
      </div>

      {/* GUIDE FRAME */}
      {phase === 'scanning' && (
        <div style={{
          position: 'absolute',
          top: '50%',
          left: '50%',
          transform: 'translate(-50%, -50%)',
          width: '280px',
          height: '140px',
          border: '3px solid #4CAF50',
          borderRadius: '12px',
          boxShadow: '0 0 0 9999px rgba(0,0,0,0.5)',
          zIndex: 5,
          pointerEvents: 'none'
        }}>
          <div style={{
            position: 'absolute',
            bottom: '-40px',
            left: '50%',
            transform: 'translateX(-50%)',
            color: '#fff',
            fontSize: '14px',
            whiteSpace: 'nowrap'
          }}>
            Align barcode within frame
          </div>
        </div>
      )}

      {/* START BUTTON */}
      {phase === 'ready' && (
        <div style={{
          position: 'absolute',
          top: '80px',
          left: 0,
          right: 0,
          bottom: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'rgba(0,0,0,0.85)',
          zIndex: 5
        }}>
          <div style={{ fontSize: '64px', marginBottom: '24px' }}>📷</div>
          <button
            onClick={startCamera}
            style={{
              padding: '20px 48px',
              fontSize: '18px',
              fontWeight: '600',
              background: '#4CAF50',
              color: '#fff',
              border: 'none',
              borderRadius: '12px',
              cursor: 'pointer'
            }}
          >
            Start scanning
          </button>
          <p style={{ color: '#999', marginTop: '16px', fontSize: '14px' }}>Tap to activate camera</p>
        </div>
      )}

      {/* STARTING */}
      {phase === 'starting' && (
        <div style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'rgba(0,0,0,0.7)',
          zIndex: 10
        }}>
          <div style={{ color: '#fff', fontSize: '18px' }}>Starting camera...</div>
        </div>
      )}

      {/* DETECTED */}
      {phase === 'detected' && (
        <div style={{
          position: 'absolute',
          top: '50%',
          left: '50%',
          transform: 'translate(-50%, -50%)',
          background: 'rgba(76, 175, 80, 0.9)',
          padding: '20px 40px',
          borderRadius: '12px',
          zIndex: 10
        }}>
          <div style={{ color: '#fff', fontSize: '18px', fontWeight: '600' }}>
            {lookingUp ? 'Looking up...' : `✓ ${detectedCode}`}
          </div>
        </div>
      )}

      {/* ERROR */}
      {phase === 'error' && (
        <div style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'rgba(0,0,0,0.95)',
          padding: '20px',
          zIndex: 10
        }}>
          <div style={{ fontSize: '48px', marginBottom: '16px' }}>
            {errorType === 'insecure' ? '🔒' : errorType === 'denied' ? '🚫' : errorType === 'notfound' ? '📷' : '⚠️'}
          </div>
          <p style={{ color: '#fff', textAlign: 'center', marginBottom: '12px', fontSize: '18px', fontWeight: '600' }}>
            {error}
          </p>
          <p style={{ color: '#aaa', textAlign: 'center', marginBottom: '24px', maxWidth: '320px', fontSize: '14px', lineHeight: '1.5' }}>
            {getErrorInstructions()}
          </p>
          {errorType !== 'insecure' && (
            <button
              onClick={() => setPhase('ready')}
              style={{
                padding: '14px 32px',
                fontSize: '16px',
                background: '#4CAF50',
                color: '#fff',
                border: 'none',
                borderRadius: '8px',
                cursor: 'pointer',
                marginBottom: '16px'
              }}
            >
              Try Again
            </button>
          )}
        </div>
      )}

      {/* BOTTOM PANEL - manual entry */}
      <div style={{
        position: 'absolute',
        bottom: 0,
        left: 0,
        right: 0,
        padding: '20px',
        background: 'linear-gradient(to top, rgba(0,0,0,0.9), rgba(0,0,0,0.6), transparent)',
        zIndex: 10
      }}>
        <form onSubmit={handleManualSubmit} style={{ display: 'flex', gap: '8px' }}>
          <input
            type="text"
            value={manualBarcode}
            onChange={(e) => setManualBarcode(e.target.value)}
            placeholder="Enter barcode manually"
            style={{
              flex: 1,
              padding: '14px 16px',
              fontSize: '16px',
              border: 'none',
              borderRadius: '8px',
              background: 'rgba(255,255,255,0.95)'
            }}
          />
          <button
            type="submit"
            disabled={!manualBarcode.trim() || lookingUp}
            style={{
              padding: '14px 20px',
              fontSize: '16px',
              fontWeight: '600',
              background: '#4CAF50',
              color: '#fff',
              border: 'none',
              borderRadius: '8px',
              cursor: 'pointer',
              opacity: !manualBarcode.trim() || lookingUp ? 0.5 : 1
            }}
          >
            Look Up
          </button>
        </form>
      </div>
    </div>
  );
}

export default BarcodeScannerPage;
