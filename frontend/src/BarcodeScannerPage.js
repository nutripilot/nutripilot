import React, { useState, useEffect, useRef, useCallback } from 'react';
import { BrowserMultiFormatReader, DecodeHintType, BarcodeFormat } from '@zxing/library';

const API_URL = process.env.REACT_APP_BACKEND_URL || '';

// Full-screen barcode scanner page - NOT a modal
export function BarcodeScannerPage({ onClose, onProductFound, onOpenFoodSearch, token }) {
  // State
  const [error, setError] = useState('');
  const [cameraStarted, setCameraStarted] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [scanStatus, setScanStatus] = useState('idle'); // idle | scanning | detected
  const [detectedCode, setDetectedCode] = useState('');
  const [notFoundBarcode, setNotFoundBarcode] = useState(null);
  const [showAddFromLabel, setShowAddFromLabel] = useState(false);
  const [manualBarcode, setManualBarcode] = useState('');
  const [lookingUp, setLookingUp] = useState(false);

  // Refs
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const readerRef = useRef(null);
  const scanIntervalRef = useRef(null);
  const mountedRef = useRef(true);

  // Cleanup function
  const cleanup = useCallback(() => {
    console.log('[SCANNER] Cleanup');
    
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
        console.log('[SCANNER] Stopping track:', t.label);
        t.stop();
      });
      streamRef.current = null;
    }
    
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    
    setCameraReady(false);
    setCameraStarted(false);
  }, []);

  // Start camera - called on user gesture
  const startCamera = useCallback(async () => {
    if (streamRef.current) return;
    
    console.log('[SCANNER] Starting camera...');
    setError('');
    setCameraStarted(true);
    setCameraReady(false);
    setScanStatus('idle');

    try {
      // Get camera
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false
        });
      } catch (e) {
        console.log('[SCANNER] Rear camera failed:', e.name);
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }

      if (!mountedRef.current) {
        stream.getTracks().forEach(t => t.stop());
        return;
      }

      streamRef.current = stream;
      console.log('[SCANNER] Got stream, tracks:', stream.getVideoTracks().length);

      const video = videoRef.current;
      if (!video) throw new Error('Video element not found');

      // iOS Safari requirements
      video.playsInline = true;
      video.muted = true;
      video.autoplay = true;
      video.setAttribute('playsinline', '');
      video.setAttribute('muted', '');
      video.setAttribute('autoplay', '');
      
      video.srcObject = stream;
      console.log('[SCANNER] srcObject set');

      // Wait for metadata
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Video timeout')), 10000);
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
      console.log('[SCANNER] Video playing');

      setCameraReady(true);
      setScanStatus('scanning');

      // Setup barcode reader
      const hints = new Map();
      hints.set(DecodeHintType.POSSIBLE_FORMATS, [
        BarcodeFormat.EAN_13, BarcodeFormat.EAN_8,
        BarcodeFormat.UPC_A, BarcodeFormat.UPC_E,
        BarcodeFormat.CODE_128
      ]);
      hints.set(DecodeHintType.TRY_HARDER, true);
      readerRef.current = new BrowserMultiFormatReader(hints);

      // Decode loop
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
            console.log('[SCANNER] Barcode found:', result.getText());
            handleBarcodeDetected(result.getText());
          }
        } catch (e) {
          // Normal - no barcode in frame
        }
      }, 200);

    } catch (err) {
      console.error('[SCANNER] Error:', err);
      let msg = 'Camera failed to start';
      if (err.name === 'NotAllowedError') msg = 'Camera permission denied. Please allow camera access in your browser settings.';
      else if (err.name === 'NotFoundError') msg = 'No camera found on this device.';
      else if (err.name === 'NotReadableError') msg = 'Camera is being used by another app.';
      setError(msg);
      setCameraStarted(false);
    }
  }, []);

  // Handle barcode detected
  const handleBarcodeDetected = useCallback(async (code) => {
    console.log('[SCANNER] Processing:', code);
    
    // Stop scanning
    if (scanIntervalRef.current) {
      clearInterval(scanIntervalRef.current);
      scanIntervalRef.current = null;
    }
    
    setScanStatus('detected');
    setDetectedCode(code);
    
    // Brief visual feedback
    await new Promise(r => setTimeout(r, 300));
    
    // Lookup
    await lookupBarcode(code);
  }, []);

  // Lookup barcode in database
  const lookupBarcode = useCallback(async (code) => {
    setLookingUp(true);
    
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
        console.log('[SCANNER] Product found:', product.product_name);
        cleanup();
        onProductFound(product);
        onClose();
      } else if (res.status === 404) {
        console.log('[SCANNER] Product not found');
        setNotFoundBarcode(code);
        cleanup();
      } else {
        const err = await res.json().catch(() => ({}));
        setError(err.detail || 'Lookup failed');
        // Allow retry
        setScanStatus('idle');
        if (streamRef.current) {
          setScanStatus('scanning');
          // Restart decode loop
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
                handleBarcodeDetected(result.getText());
              }
            } catch (e) {}
          }, 200);
        }
      }
    } catch (err) {
      console.error('[SCANNER] Network error:', err);
      setError('Network error. Please try again.');
    } finally {
      setLookingUp(false);
    }
  }, [token, cleanup, onProductFound, onClose, handleBarcodeDetected]);

  // Manual barcode submit
  const handleManualSubmit = useCallback(async (e) => {
    e.preventDefault();
    if (!manualBarcode.trim()) return;
    
    // Stop camera if running
    if (scanIntervalRef.current) {
      clearInterval(scanIntervalRef.current);
      scanIntervalRef.current = null;
    }
    
    setScanStatus('detected');
    setDetectedCode(manualBarcode.trim());
    await lookupBarcode(manualBarcode.trim());
  }, [manualBarcode, lookupBarcode]);

  // Close handler
  const handleClose = useCallback(() => {
    cleanup();
    onClose();
  }, [cleanup, onClose]);

  // Scan another
  const handleScanAnother = useCallback(() => {
    setNotFoundBarcode(null);
    setShowAddFromLabel(false);
    setError('');
    setDetectedCode('');
    setScanStatus('idle');
    setManualBarcode('');
    setCameraStarted(false);
    // User needs to tap Start again
  }, []);

  // Search food database
  const handleSearchFood = useCallback(() => {
    cleanup();
    onOpenFoodSearch(notFoundBarcode);
    onClose();
  }, [cleanup, onOpenFoodSearch, onClose, notFoundBarcode]);

  // Prevent body scroll
  useEffect(() => {
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = '';
    };
  }, []);

  // Cleanup on unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cleanup();
    };
  }, [cleanup]);

  // Nutrition form for custom foods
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
      setFormError('');
      
      try {
        const res = await fetch(`${API_URL}/api/barcode/custom-nutrition`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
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
          setFormError(err.detail || 'Failed to save');
        }
      } catch (err) {
        setFormError('Network error');
      } finally {
        setSaving(false);
      }
    };

    return (
      <form onSubmit={handleSave} style={{ padding: '20px' }}>
        <h3 style={{ marginBottom: '16px' }}>Add Nutrition Info</h3>
        <p style={{ fontSize: '14px', color: '#666', marginBottom: '16px' }}>Barcode: {notFoundBarcode}</p>
        
        {formError && (
          <div style={{ padding: '12px', background: '#fee2e2', color: '#dc2626', borderRadius: '8px', marginBottom: '16px' }}>
            {formError}
          </div>
        )}

        <div style={{ marginBottom: '16px' }}>
          <label style={{ display: 'block', fontSize: '14px', fontWeight: '500', marginBottom: '4px' }}>Product Name *</label>
          <input
            type="text"
            value={productName}
            onChange={(e) => setProductName(e.target.value)}
            placeholder="e.g. Greek Yogurt"
            required
            style={{ width: '100%', padding: '12px', fontSize: '16px', border: '1px solid #ddd', borderRadius: '8px', boxSizing: 'border-box' }}
          />
        </div>

        <div style={{ marginBottom: '16px' }}>
          <label style={{ display: 'block', fontSize: '14px', fontWeight: '500', marginBottom: '4px' }}>Calories per 100g *</label>
          <input
            type="number"
            value={calories}
            onChange={(e) => setCalories(e.target.value)}
            placeholder="e.g. 97"
            min="0"
            required
            style={{ width: '100%', padding: '12px', fontSize: '16px', border: '1px solid #ddd', borderRadius: '8px', boxSizing: 'border-box' }}
          />
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px', marginBottom: '16px' }}>
          <div>
            <label style={{ display: 'block', fontSize: '14px', fontWeight: '500', marginBottom: '4px' }}>Protein (g)</label>
            <input type="number" value={protein} onChange={(e) => setProtein(e.target.value)} placeholder="0" min="0" step="0.1"
              style={{ width: '100%', padding: '12px', fontSize: '16px', border: '1px solid #ddd', borderRadius: '8px', boxSizing: 'border-box' }} />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: '14px', fontWeight: '500', marginBottom: '4px' }}>Carbs (g)</label>
            <input type="number" value={carbs} onChange={(e) => setCarbs(e.target.value)} placeholder="0" min="0" step="0.1"
              style={{ width: '100%', padding: '12px', fontSize: '16px', border: '1px solid #ddd', borderRadius: '8px', boxSizing: 'border-box' }} />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: '14px', fontWeight: '500', marginBottom: '4px' }}>Fats (g)</label>
            <input type="number" value={fats} onChange={(e) => setFats(e.target.value)} placeholder="0" min="0" step="0.1"
              style={{ width: '100%', padding: '12px', fontSize: '16px', border: '1px solid #ddd', borderRadius: '8px', boxSizing: 'border-box' }} />
          </div>
        </div>

        <div style={{ display: 'flex', gap: '12px' }}>
          <button type="button" onClick={() => setShowAddFromLabel(false)} style={{ flex: 1, padding: '14px', fontSize: '16px', background: '#e5e7eb', border: 'none', borderRadius: '8px', cursor: 'pointer' }}>
            Cancel
          </button>
          <button type="submit" disabled={saving} style={{ flex: 1, padding: '14px', fontSize: '16px', background: '#4CAF50', color: '#fff', border: 'none', borderRadius: '8px', cursor: 'pointer' }}>
            {saving ? 'Saving...' : 'Save & Add'}
          </button>
        </div>
      </form>
    );
  };

  // Not found view
  if (notFoundBarcode) {
    if (showAddFromLabel) {
      return (
        <div style={{ position: 'fixed', inset: 0, background: '#fff', zIndex: 9999, overflow: 'auto' }}>
          <div style={{ display: 'flex', alignItems: 'center', padding: '16px', borderBottom: '1px solid #eee' }}>
            <button onClick={handleClose} style={{ background: 'none', border: 'none', fontSize: '24px', cursor: 'pointer', marginRight: '12px' }}>←</button>
            <h2 style={{ margin: 0, fontSize: '18px' }}>Add Nutrition</h2>
          </div>
          <NutritionForm />
        </div>
      );
    }

    return (
      <div style={{ position: 'fixed', inset: 0, background: '#fff', zIndex: 9999, display: 'flex', flexDirection: 'column' }}>
        <div style={{ display: 'flex', alignItems: 'center', padding: '16px', borderBottom: '1px solid #eee' }}>
          <button onClick={handleClose} style={{ background: 'none', border: 'none', fontSize: '24px', cursor: 'pointer', marginRight: '12px' }}>←</button>
          <h2 style={{ margin: 0, fontSize: '18px' }}>Product Not Found</h2>
        </div>
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
          <div style={{ fontSize: '64px', marginBottom: '20px' }}>🔍</div>
          <p style={{ color: '#666', marginBottom: '8px' }}>Barcode:</p>
          <p style={{ fontWeight: '600', marginBottom: '32px', fontSize: '18px' }}>{notFoundBarcode}</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', width: '100%', maxWidth: '300px' }}>
            <button onClick={() => setShowAddFromLabel(true)} style={{ padding: '16px', fontSize: '16px', background: '#4CAF50', color: '#fff', border: 'none', borderRadius: '8px', cursor: 'pointer' }}>
              Enter Nutrition from Label
            </button>
            <button onClick={handleSearchFood} style={{ padding: '16px', fontSize: '16px', background: '#e5e7eb', border: 'none', borderRadius: '8px', cursor: 'pointer' }}>
              Search Food Database
            </button>
            <button onClick={handleScanAnother} style={{ padding: '16px', fontSize: '16px', background: '#e5e7eb', border: 'none', borderRadius: '8px', cursor: 'pointer' }}>
              Scan Another Barcode
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Main scanner view - FULL SCREEN
  return (
    <div style={{
      position: 'fixed',
      inset: 0,
      width: '100vw',
      height: '100vh',
      background: '#000',
      zIndex: 9999,
      display: 'flex',
      flexDirection: 'column'
    }}>
      {/* Top bar */}
      <div style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        padding: '16px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        zIndex: 10,
        background: 'linear-gradient(to bottom, rgba(0,0,0,0.7), transparent)'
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
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center'
          }}
        >
          ←
        </button>
        <span style={{ color: '#fff', fontSize: '18px', fontWeight: '600' }}>Scan Barcode</span>
        <div style={{ width: '44px' }} />
      </div>

      {/* Video - always rendered, full screen */}
      <video
        ref={videoRef}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          background: '#000'
        }}
        playsInline
        muted
        autoPlay
      />

      {/* Guide frame overlay - only when scanning */}
      {cameraReady && scanStatus === 'scanning' && (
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
          zIndex: 5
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

      {/* Status overlay */}
      {scanStatus === 'detected' && (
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
            ✓ {lookingUp ? 'Looking up...' : `Found: ${detectedCode}`}
          </div>
        </div>
      )}

      {/* Start button - shown before camera starts */}
      {!cameraStarted && !error && (
        <div style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'rgba(0,0,0,0.8)',
          zIndex: 10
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
            Start Scanning
          </button>
          <p style={{ color: '#999', marginTop: '16px', fontSize: '14px' }}>
            Tap to activate camera
          </p>
        </div>
      )}

      {/* Error state */}
      {error && (
        <div style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'rgba(0,0,0,0.9)',
          padding: '20px',
          zIndex: 10
        }}>
          <div style={{ fontSize: '48px', marginBottom: '16px' }}>⚠️</div>
          <p style={{ color: '#fff', textAlign: 'center', marginBottom: '24px', maxWidth: '300px' }}>
            {error}
          </p>
          <button
            onClick={() => { setError(''); setCameraStarted(false); }}
            style={{
              padding: '14px 32px',
              fontSize: '16px',
              background: '#4CAF50',
              color: '#fff',
              border: 'none',
              borderRadius: '8px',
              cursor: 'pointer',
              marginBottom: '12px'
            }}
          >
            Try Again
          </button>
        </div>
      )}

      {/* Bottom panel - manual entry */}
      <div style={{
        position: 'absolute',
        bottom: 0,
        left: 0,
        right: 0,
        padding: '20px',
        background: 'linear-gradient(to top, rgba(0,0,0,0.9), rgba(0,0,0,0.7), transparent)',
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
              background: 'rgba(255,255,255,0.9)'
            }}
          />
          <button
            type="submit"
            disabled={!manualBarcode.trim() || lookingUp}
            style={{
              padding: '14px 24px',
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
