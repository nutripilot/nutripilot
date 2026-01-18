import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { BrowserMultiFormatReader, DecodeHintType, BarcodeFormat } from '@zxing/library';

const API_URL = process.env.REACT_APP_BACKEND_URL || '';

export function BarcodeScannerPage({ onClose, onProductFound, onOpenFoodSearch, token }) {
  // UI state - only affects overlays, NOT video
  const [phase, setPhase] = useState('ready'); // ready | scanning | detected | notfound | error
  const [error, setError] = useState('');
  const [detectedCode, setDetectedCode] = useState('');
  const [notFoundBarcode, setNotFoundBarcode] = useState(null);
  const [showNutritionForm, setShowNutritionForm] = useState(false);
  const [manualBarcode, setManualBarcode] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [videoBounds, setVideoBounds] = useState({ w: 0, h: 0 });

  // Refs - stable across renders
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const readerRef = useRef(null);
  const scanIntervalRef = useRef(null);
  const mountedRef = useRef(true);
  const videoIdRef = useRef(`video-${Date.now()}`);

  // Log video mount once
  useEffect(() => {
    console.log(`[SCANNER] Video mounted with id: ${videoIdRef.current}`);
  }, []);

  // Update video bounds for debug display
  const updateVideoBounds = useCallback(() => {
    if (videoRef.current) {
      const rect = videoRef.current.getBoundingClientRect();
      const newBounds = { w: Math.round(rect.width), h: Math.round(rect.height) };
      setVideoBounds(newBounds);
      if (newBounds.w === 0 || newBounds.h === 0) {
        console.error(`[SCANNER] VIDEO BOUNDS ZERO: ${newBounds.w}x${newBounds.h}`);
      }
    }
  }, []);

  // Cleanup function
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

  // Start barcode decode loop
  const startDecodeLoop = useCallback(() => {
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
      } catch (e) { /* no barcode in frame */ }
    }, 200);
  }, []);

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
        setPhase('error');
      }
    } catch (err) {
      setError('Network error');
      setPhase('error');
    } finally {
      setLookingUp(false);
    }
  }, [token, cleanup, onProductFound, onClose]);

  // START CAMERA - called ONLY from button click
  const startCamera = useCallback(async () => {
    console.log('[SCANNER] startCamera');
    
    if (!window.isSecureContext) {
      setError('Camera requires HTTPS');
      setPhase('error');
      return;
    }

    const video = videoRef.current;
    if (!video) {
      setError('Video element not found');
      setPhase('error');
      return;
    }

    try {
      // Get stream - try environment first, fallback to any
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false
        });
      } catch (e) {
        console.log('[SCANNER] Environment failed, trying any camera');
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }

      if (!mountedRef.current) {
        stream.getTracks().forEach(t => t.stop());
        return;
      }

      streamRef.current = stream;
      console.log('[SCANNER] Got stream');

      // Set srcObject ONCE
      video.srcObject = stream;

      // iOS attributes
      video.playsInline = true;
      video.muted = true;
      video.autoplay = true;

      // Wait for loadedmetadata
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

      // Play
      await video.play();
      console.log('[SCANNER] Playing:', video.videoWidth, 'x', video.videoHeight);

      // Update bounds
      updateVideoBounds();

      setPhase('scanning');
      startDecodeLoop();

    } catch (err) {
      console.error('[SCANNER] Error:', err);
      let msg = 'Camera failed';
      if (err.name === 'NotAllowedError') msg = 'Camera permission denied';
      else if (err.name === 'NotFoundError') msg = 'No camera found';
      else if (err.name === 'NotReadableError') msg = 'Camera in use';
      setError(msg);
      setPhase('error');
    }
  }, [updateVideoBounds, startDecodeLoop]);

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
    setDetectedCode('');
    setManualBarcode('');
    setPhase('ready');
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

  // Poll video bounds while scanning (debug)
  useEffect(() => {
    if (phase === 'scanning') {
      const interval = setInterval(updateVideoBounds, 2000);
      return () => clearInterval(interval);
    }
  }, [phase, updateVideoBounds]);

  // Nutrition Form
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
          onProductFound(await res.json());
          onClose();
        } else {
          setFormError((await res.json().catch(() => ({}))).detail || 'Failed');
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
            <input type="text" value={productName} onChange={(e) => setProductName(e.target.value)} required style={inputStyle} />
          </div>
          <div style={{ marginBottom: '16px' }}>
            <label style={{ display: 'block', fontSize: '14px', fontWeight: '500', marginBottom: '4px' }}>Calories per 100g *</label>
            <input type="number" value={calories} onChange={(e) => setCalories(e.target.value)} min="0" required style={inputStyle} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px', marginBottom: '16px' }}>
            <div><label style={{ display: 'block', fontSize: '14px', marginBottom: '4px' }}>Protein</label><input type="number" value={protein} onChange={(e) => setProtein(e.target.value)} min="0" step="0.1" style={inputStyle} /></div>
            <div><label style={{ display: 'block', fontSize: '14px', marginBottom: '4px' }}>Carbs</label><input type="number" value={carbs} onChange={(e) => setCarbs(e.target.value)} min="0" step="0.1" style={inputStyle} /></div>
            <div><label style={{ display: 'block', fontSize: '14px', marginBottom: '4px' }}>Fats</label><input type="number" value={fats} onChange={(e) => setFats(e.target.value)} min="0" step="0.1" style={inputStyle} /></div>
          </div>
          <div style={{ display: 'flex', gap: '12px' }}>
            <button type="button" onClick={() => setShowNutritionForm(false)} style={{ flex: 1, padding: '14px', background: '#e5e7eb', border: 'none', borderRadius: '8px', cursor: 'pointer' }}>Cancel</button>
            <button type="submit" disabled={saving} style={{ flex: 1, padding: '14px', background: '#4CAF50', color: '#fff', border: 'none', borderRadius: '8px', cursor: 'pointer' }}>{saving ? 'Saving...' : 'Save'}</button>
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
          <p style={{ fontWeight: '600', marginBottom: '32px', fontSize: '18px' }}>{notFoundBarcode}</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', width: '100%', maxWidth: '300px' }}>
            <button onClick={() => setShowNutritionForm(true)} style={{ padding: '16px', background: '#4CAF50', color: '#fff', border: 'none', borderRadius: '8px', cursor: 'pointer' }}>Enter Nutrition</button>
            <button onClick={handleSearchFood} style={{ padding: '16px', background: '#e5e7eb', border: 'none', borderRadius: '8px', cursor: 'pointer' }}>Search Database</button>
            <button onClick={handleScanAnother} style={{ padding: '16px', background: '#e5e7eb', border: 'none', borderRadius: '8px', cursor: 'pointer' }}>Scan Another</button>
          </div>
        </div>
      </div>
    );
  }

  // MAIN VIEW - Video at root + overlay
  // Using portal to render video directly to body
  return createPortal(
    <>
      {/* VIDEO - rendered ONCE, NEVER conditionally removed */}
      <video
        ref={videoRef}
        id="barcode-video"
        playsInline
        muted
        autoPlay
        style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          width: '100vw',
          height: '100vh',
          objectFit: 'cover',
          background: '#000',
          zIndex: 99990
        }}
      />

      {/* OVERLAY - all UI on top of video */}
      <div
        className="scanner-overlay"
        style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          zIndex: 99991,
          pointerEvents: 'none'
        }}
      >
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
          pointerEvents: 'auto'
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
          >←</button>
          <span style={{ color: '#fff', fontSize: '18px', fontWeight: '600' }}>Scan Barcode</span>
          <div style={{ width: '44px' }} />
        </div>

        {/* DEBUG - video bounds */}
        <div style={{
          position: 'absolute',
          top: '70px',
          left: '16px',
          background: 'rgba(0,0,0,0.7)',
          color: videoBounds.w === 0 ? '#f00' : '#0f0',
          padding: '6px 10px',
          borderRadius: '6px',
          fontSize: '11px',
          fontFamily: 'monospace',
          pointerEvents: 'none'
        }}>
          bounds: {videoBounds.w}x{videoBounds.h}
        </div>

        {/* GUIDE FRAME - visible during scanning */}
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
            }}>Align barcode within frame</div>
          </div>
        )}

        {/* START BUTTON - visible in ready state */}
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
            pointerEvents: 'auto'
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
            >Start scanning</button>
            <p style={{ color: '#999', marginTop: '16px', fontSize: '14px' }}>Tap to activate camera</p>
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
            pointerEvents: 'none'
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
            pointerEvents: 'auto'
          }}>
            <div style={{ fontSize: '48px', marginBottom: '16px' }}>⚠️</div>
            <p style={{ color: '#fff', textAlign: 'center', marginBottom: '24px', maxWidth: '300px' }}>{error}</p>
            <button
              onClick={() => setPhase('ready')}
              style={{
                padding: '14px 32px',
                fontSize: '16px',
                background: '#4CAF50',
                color: '#fff',
                border: 'none',
                borderRadius: '8px',
                cursor: 'pointer'
              }}
            >Try Again</button>
          </div>
        )}

        {/* BOTTOM - manual entry */}
        <div style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          padding: '20px',
          background: 'linear-gradient(to top, rgba(0,0,0,0.9), rgba(0,0,0,0.6), transparent)',
          pointerEvents: 'auto'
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
            >Look Up</button>
          </form>
        </div>
      </div>
    </>,
    document.body
  );
}

export default BarcodeScannerPage;
