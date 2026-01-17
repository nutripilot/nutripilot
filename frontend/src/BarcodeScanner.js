import React, { useState, useEffect, useRef, useCallback } from 'react';
import { BrowserMultiFormatReader, DecodeHintType, BarcodeFormat } from '@zxing/library';
import './BarcodeScanner.css';

const API_URL = process.env.REACT_APP_BACKEND_URL || '';

// Manual Barcode Input Component
function ManualBarcodeInput({ onSubmit }) {
  const [barcode, setBarcode] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = () => {
    const trimmedBarcode = barcode.trim();
    if (trimmedBarcode && !loading) {
      console.log('[MANUAL BARCODE] Submitting:', trimmedBarcode);
      setLoading(true);
      onSubmit(trimmedBarcode);
    }
  };

  return (
    <div style={{ 
      marginTop: '32px', 
      paddingTop: '24px', 
      borderTop: '1px solid #eee' 
    }}>
      <p style={{ fontSize: '14px', color: '#666', marginBottom: '12px' }}>
        Or enter barcode manually:
      </p>
      <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
        <input
          type="text"
          placeholder="Enter barcode number"
          value={barcode}
          onChange={(e) => setBarcode(e.target.value)}
          onKeyPress={(e) => {
            if (e.key === 'Enter') {
              handleSubmit();
            }
          }}
          style={{
            flex: 1,
            padding: '10px',
            border: '1px solid #ddd',
            borderRadius: '4px',
            fontSize: '16px'
          }}
        />
        <button
          className="btn-primary"
          onClick={handleSubmit}
          disabled={!barcode.trim() || loading}
          style={{
            padding: '10px 20px',
            fontSize: '14px',
            whiteSpace: 'nowrap'
          }}
        >
          {loading ? 'Searching...' : 'Search'}
        </button>
      </div>
    </div>
  );
}

// ==================== NUTRITION LABEL FORM ====================
function NutritionLabelForm({ barcode, onSave, onCancel }) {
  const [name, setName] = useState('');
  const [servingUnit, setServingUnit] = useState('g');
  const [calories, setCalories] = useState('');
  const [protein, setProtein] = useState('');
  const [carbs, setCarbs] = useState('');
  const [fats, setFats] = useState('');
  const [fiber, setFiber] = useState('');
  const [sodium, setSodium] = useState('');
  const [saving, setSaving] = useState(false);
  
  const inputStyle = {
    width: '100%',
    padding: '10px 12px',
    border: '1px solid var(--border-color, #ddd)',
    borderRadius: '8px',
    fontSize: '15px'
  };
  
  const labelStyle = {
    display: 'block',
    marginBottom: '6px',
    fontWeight: '500',
    fontSize: '13px',
    color: 'var(--text-secondary)'
  };
  
  const handleSubmit = async (e) => {
    e.preventDefault();
    
    if (!name.trim()) return;
    if (!calories || parseFloat(calories) < 0) return;
    
    setSaving(true);
    try {
      await onSave({
        name: name.trim(),
        serving_unit: servingUnit,
        calories: parseFloat(calories) || 0,
        protein: parseFloat(protein) || 0,
        carbs: parseFloat(carbs) || 0,
        fats: parseFloat(fats) || 0,
        fiber: parseFloat(fiber) || 0,
        sodium: parseFloat(sodium) || 0,
        allergens: []
      });
    } finally {
      setSaving(false);
    }
  };
  
  return (
    <form onSubmit={handleSubmit}>
      {/* Barcode display */}
      {barcode && (
        <div style={{ 
          padding: '10px 14px', 
          background: 'var(--bg-secondary, #f8fafc)', 
          borderRadius: '8px',
          marginBottom: '16px',
          fontSize: '13px',
          color: 'var(--text-muted)'
        }}>
          Barcode: <strong>{barcode}</strong>
        </div>
      )}
      
      {/* Product Name - Required */}
      <div style={{ marginBottom: '16px' }}>
        <label style={labelStyle}>
          Product Name <span style={{ color: '#ef4444' }}>*</span>
        </label>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g., Chocolate Protein Bar"
          required
          style={inputStyle}
          data-testid="custom-food-name"
        />
      </div>
      
      {/* Serving Unit */}
      <div style={{ marginBottom: '16px' }}>
        <label style={labelStyle}>Serving Unit</label>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            type="button"
            onClick={() => setServingUnit('g')}
            style={{
              flex: 1,
              padding: '10px',
              border: '1px solid var(--border-color, #ddd)',
              borderRadius: '8px',
              background: servingUnit === 'g' ? 'var(--brand-primary, #4CAF50)' : 'white',
              color: servingUnit === 'g' ? 'white' : 'var(--text-primary)',
              cursor: 'pointer',
              fontWeight: '500'
            }}
          >
            Grams (g)
          </button>
          <button
            type="button"
            onClick={() => setServingUnit('ml')}
            style={{
              flex: 1,
              padding: '10px',
              border: '1px solid var(--border-color, #ddd)',
              borderRadius: '8px',
              background: servingUnit === 'ml' ? 'var(--brand-primary, #4CAF50)' : 'white',
              color: servingUnit === 'ml' ? 'white' : 'var(--text-primary)',
              cursor: 'pointer',
              fontWeight: '500'
            }}
          >
            Milliliters (ml)
          </button>
        </div>
      </div>
      
      <div style={{ 
        padding: '12px', 
        background: '#f0fdf4', 
        borderRadius: '8px',
        marginBottom: '16px',
        fontSize: '12px',
        color: '#166534'
      }}>
        Enter values per 100{servingUnit}
      </div>
      
      {/* Required: Calories and Macros */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '16px' }}>
        <div>
          <label style={labelStyle}>
            Calories <span style={{ color: '#ef4444' }}>*</span>
          </label>
          <input
            type="number"
            value={calories}
            onChange={(e) => setCalories(e.target.value)}
            placeholder="0"
            required
            min="0"
            step="1"
            style={inputStyle}
            data-testid="custom-food-calories"
          />
        </div>
        <div>
          <label style={labelStyle}>
            Protein (g) <span style={{ color: '#ef4444' }}>*</span>
          </label>
          <input
            type="number"
            value={protein}
            onChange={(e) => setProtein(e.target.value)}
            placeholder="0"
            required
            min="0"
            step="0.1"
            style={inputStyle}
            data-testid="custom-food-protein"
          />
        </div>
        <div>
          <label style={labelStyle}>
            Carbs (g) <span style={{ color: '#ef4444' }}>*</span>
          </label>
          <input
            type="number"
            value={carbs}
            onChange={(e) => setCarbs(e.target.value)}
            placeholder="0"
            required
            min="0"
            step="0.1"
            style={inputStyle}
            data-testid="custom-food-carbs"
          />
        </div>
        <div>
          <label style={labelStyle}>
            Fat (g) <span style={{ color: '#ef4444' }}>*</span>
          </label>
          <input
            type="number"
            value={fats}
            onChange={(e) => setFats(e.target.value)}
            placeholder="0"
            required
            min="0"
            step="0.1"
            style={inputStyle}
            data-testid="custom-food-fats"
          />
        </div>
      </div>
      
      {/* Optional: Fiber and Sodium */}
      <div style={{ 
        borderTop: '1px solid var(--border-color, #eee)', 
        paddingTop: '16px',
        marginBottom: '16px'
      }}>
        <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '12px' }}>
          Optional
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
          <div>
            <label style={labelStyle}>Fiber (g)</label>
            <input
              type="number"
              value={fiber}
              onChange={(e) => setFiber(e.target.value)}
              placeholder="0"
              min="0"
              step="0.1"
              style={inputStyle}
              data-testid="custom-food-fiber"
            />
          </div>
          <div>
            <label style={labelStyle}>Sodium (mg)</label>
            <input
              type="number"
              value={sodium}
              onChange={(e) => setSodium(e.target.value)}
              placeholder="0"
              min="0"
              step="1"
              style={inputStyle}
              data-testid="custom-food-sodium"
            />
          </div>
        </div>
      </div>
      
      {/* Buttons */}
      <div style={{ display: 'flex', gap: '12px', marginTop: '20px' }}>
        <button
          type="button"
          onClick={onCancel}
          className="btn-secondary"
          disabled={saving}
          style={{ flex: 1 }}
        >
          Cancel
        </button>
        <button
          type="submit"
          className="btn-primary"
          disabled={saving || !name.trim() || !calories}
          style={{ flex: 1 }}
          data-testid="save-custom-food-btn"
        >
          {saving ? 'Saving...' : 'Save & Add'}
        </button>
      </div>
      
      <div style={{ 
        fontSize: '11px', 
        color: 'var(--text-muted)', 
        marginTop: '16px',
        textAlign: 'center'
      }}>
        This will be saved as your custom food and linked to this barcode.
      </div>
    </form>
  );
}

export function BarcodeScanner({ isOpen, onClose, onProductFound, onOpenFoodSearch, token }) {
  const [error, setError] = useState('');
  const [cameraStarted, setCameraStarted] = useState(false);
  const [scanStatus, setScanStatus] = useState(''); // 'ready' | 'scanning' | 'detected'
  const [detectedCode, setDetectedCode] = useState('');
  const [showTimeoutTip, setShowTimeoutTip] = useState(false);
  const [notFoundBarcode, setNotFoundBarcode] = useState(null);
  const [showAddFromLabel, setShowAddFromLabel] = useState(false);
  const [debugInfo, setDebugInfo] = useState({ camera: '', dimensions: '', tracks: 0 });
  
  // Refs - these persist across renders and don't trigger re-renders
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const readerRef = useRef(null);
  const scanIntervalRef = useRef(null);
  const timeoutRef = useRef(null);
  const lastDecodeTimeRef = useRef(0);
  const scannerRunningRef = useRef(false); // CRITICAL: prevents multiple starts/stops

  // Stop scanner - only if actually running
  const stopScanner = useCallback(() => {
    if (!scannerRunningRef.current) {
      console.log('[scanner:stop] Already stopped, skipping');
      return;
    }
    
    console.log('[scanner:stop] Stopping scanner...');
    scannerRunningRef.current = false;
    
    if (scanIntervalRef.current) {
      clearInterval(scanIntervalRef.current);
      scanIntervalRef.current = null;
    }
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    if (streamRef.current) {
      console.log('[scanner:stop] Stopping stream tracks');
      streamRef.current.getTracks().forEach(track => {
        track.stop();
        console.log('[scanner:stop] Track stopped:', track.kind);
      });
      streamRef.current = null;
    }
    if (readerRef.current) {
      try {
        readerRef.current.reset();
      } catch (e) {
        // Ignore
      }
      readerRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    
    setCameraStarted(false);
    setScanStatus('');
    setShowTimeoutTip(false);
    setDebugInfo({ camera: '', dimensions: '', tracks: 0 });
  }, []);

  // Start scanner - only if not already running
  const startScanner = useCallback(async () => {
    if (scannerRunningRef.current) {
      console.log('[scanner:start] Already running, skipping');
      return;
    }
    
    console.log('[scanner:start] Starting scanner...');
    scannerRunningRef.current = true;
    
    setError('');
    setScanStatus('');
    setShowTimeoutTip(false);
    setDebugInfo({ camera: 'starting...', dimensions: '', tracks: 0 });

    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('Camera not supported');
      }

      let stream;
      
      // Try rear camera first
      try {
        console.log('[scanner:start] Requesting rear camera...');
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { exact: 'environment' } },
          audio: false
        });
      } catch (rearErr) {
        console.log('[scanner:start] Rear failed, trying any camera:', rearErr.message);
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user' },
          audio: false
        });
      }

      // Check if we were stopped while waiting for camera
      if (!scannerRunningRef.current) {
        console.log('[scanner:start] Stopped during camera request, aborting');
        stream.getTracks().forEach(t => t.stop());
        return;
      }

      const tracks = stream.getVideoTracks();
      console.log('[scanner:start] Got stream with', tracks.length, 'tracks');
      
      // Listen for track ending (iOS can stop tracks unexpectedly)
      tracks.forEach(track => {
        track.onended = () => {
          console.log('[stream:onended] Track ended unexpectedly');
          setDebugInfo(prev => ({ ...prev, camera: 'track ended' }));
        };
      });
      
      streamRef.current = stream;
      setDebugInfo(prev => ({ ...prev, camera: 'stream ok', tracks: tracks.length }));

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
      
      // Error handler
      video.onerror = (e) => {
        console.log('[video:error]', e);
        setDebugInfo(prev => ({ ...prev, camera: 'video error' }));
      };
      
      // Attach stream
      video.srcObject = stream;

      // Wait for metadata
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Metadata timeout')), 8000);
        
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

      // Check if stopped while waiting
      if (!scannerRunningRef.current) {
        console.log('[scanner:start] Stopped during metadata wait, aborting');
        return;
      }

      // Play video
      console.log('[scanner:start] Calling play()...');
      try {
        await video.play();
      } catch (playErr) {
        console.log('[scanner:start] Play failed:', playErr.message);
        // Retry once
        await new Promise(r => setTimeout(r, 200));
        await video.play();
      }

      // Wait for dimensions
      await new Promise(r => setTimeout(r, 300));
      
      const w = video.videoWidth;
      const h = video.videoHeight;
      console.log('[scanner:start] Video dimensions:', w, 'x', h);
      setDebugInfo(prev => ({ ...prev, dimensions: `${w}x${h}`, camera: 'ok' }));

      if (w === 0 || h === 0) {
        throw new Error('Video has 0x0 dimensions');
      }

      // Check if stopped
      if (!scannerRunningRef.current) {
        console.log('[scanner:start] Stopped after play, aborting');
        return;
      }

      setCameraStarted(true);
      setScanStatus('ready');

      // Start barcode detection
      startBarcodeDetection();

      // Timeout tip after 10s
      timeoutRef.current = setTimeout(() => {
        if (scannerRunningRef.current) {
          setShowTimeoutTip(true);
        }
      }, 10000);

    } catch (err) {
      console.log('[scanner:start] Error:', err.message);
      scannerRunningRef.current = false;
      setDebugInfo(prev => ({ ...prev, camera: 'failed: ' + err.message }));
      
      let msg = '📷 Camera failed';
      if (err.name === 'NotAllowedError') {
        msg = '📷 Camera permission denied';
      } else if (err.name === 'NotFoundError') {
        msg = '📷 No camera found';
      } else if (err.name === 'NotReadableError') {
        msg = '📷 Camera in use';
      } else {
        msg = '📷 ' + err.message;
      }
      
      setError(msg);
      setCameraStarted(false);
      
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(t => t.stop());
        streamRef.current = null;
      }
    }
  }, []);

  // Start barcode detection loop
  const startBarcodeDetection = () => {
    if (!videoRef.current || !scannerRunningRef.current) return;
    
    console.log('[scanner:start] Starting barcode detection');
    setScanStatus('scanning');

    try {
      const hints = new Map();
      hints.set(DecodeHintType.POSSIBLE_FORMATS, [
        BarcodeFormat.EAN_13,
        BarcodeFormat.EAN_8,
        BarcodeFormat.UPC_A,
        BarcodeFormat.UPC_E,
        BarcodeFormat.CODE_128
      ]);
      hints.set(DecodeHintType.TRY_HARDER, true);

      const codeReader = new BrowserMultiFormatReader(hints);
      readerRef.current = codeReader;

      // Throttled decode every 300ms
      scanIntervalRef.current = setInterval(async () => {
        if (!scannerRunningRef.current) return;
        
        const now = Date.now();
        if (now - lastDecodeTimeRef.current < 300) return;
        lastDecodeTimeRef.current = now;

        const video = videoRef.current;
        if (!video || video.paused || video.videoWidth === 0) return;

        try {
          const result = await codeReader.decodeFromVideoElement(video);
          if (result && scannerRunningRef.current) {
            const code = result.getText();
            console.log('[scanner:detected]', code);
            handleBarcodeDetected(code);
          }
        } catch (err) {
          // NotFoundException is normal
        }
      }, 300);

    } catch (err) {
      console.log('[scanner:start] Detection setup failed:', err);
      setError('Barcode detection failed');
    }
  };

  // MAIN EFFECT: Start when modal opens, stop when it closes
  useEffect(() => {
    if (isOpen) {
      // Small delay to ensure DOM is ready
      const timer = setTimeout(() => {
        startScanner();
      }, 100);
      return () => clearTimeout(timer);
    } else {
      stopScanner();
      setNotFoundBarcode(null);
      setShowAddFromLabel(false);
      setError('');
      setDetectedCode('');
    }
  }, [isOpen, startScanner, stopScanner]);

  // Cleanup on unmount only
  useEffect(() => {
    return () => {
      console.log('[scanner:unmount] Component unmounting');
      scannerRunningRef.current = false;
      if (scanIntervalRef.current) clearInterval(scanIntervalRef.current);
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(t => t.stop());
      }
    };
  }, []);

      let stream;
      
      // Try rear camera first, fallback to any camera
      try {
        console.log('[CAMERA] Trying rear camera...');
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { exact: 'environment' } },
          audio: false
        });
        console.log('[CAMERA] Got rear camera');
      } catch (rearErr) {
        console.log('[CAMERA] Rear camera failed, trying any camera...', rearErr.message);
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user' },
          audio: false
        });
        console.log('[CAMERA] Got front/any camera');
      }

      const tracks = stream.getVideoTracks();
      console.log('[CAMERA] Stream obtained, tracks:', tracks.length);
      setDebugInfo(prev => ({ ...prev, camera: 'stream ok', tracks: tracks.length }));
      
      streamRef.current = stream;

      const video = videoRef.current;
      if (!video) {
        throw new Error('Video element not found');
      }

      // CRITICAL: Set attributes BEFORE srcObject for iOS Safari
      video.setAttribute('playsinline', '');
      video.setAttribute('webkit-playsinline', '');
      video.playsInline = true;
      video.muted = true;
      video.autoplay = true;
      
      // Attach stream
      console.log('[CAMERA] Attaching stream to video element...');
      video.srcObject = stream;

      // Wait for loadedmetadata event
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          reject(new Error('Video metadata timeout'));
        }, 10000);

        const onLoaded = () => {
          video.removeEventListener('loadedmetadata', onLoaded);
          clearTimeout(timeout);
          console.log('[CAMERA] loadedmetadata fired, readyState:', video.readyState);
          resolve();
        };

        video.addEventListener('loadedmetadata', onLoaded);

        // If already loaded
        if (video.readyState >= 1) {
          video.removeEventListener('loadedmetadata', onLoaded);
          clearTimeout(timeout);
          console.log('[CAMERA] Already has metadata, readyState:', video.readyState);
          resolve();
        }
      });

      // Play video (required for iOS Safari)
      console.log('[CAMERA] Calling play()...');
      await video.play();
      console.log('[CAMERA] play() succeeded, paused:', video.paused);

      // Wait a moment for dimensions to stabilize
      await new Promise(resolve => setTimeout(resolve, 200));

      // Verify dimensions
      const w = video.videoWidth;
      const h = video.videoHeight;
      console.log('[CAMERA] Video dimensions:', w, 'x', h);
      setDebugInfo(prev => ({ ...prev, dimensions: `${w}x${h}` }));

      if (w === 0 || h === 0) {
        // Try waiting longer
        await new Promise(resolve => setTimeout(resolve, 500));
        const w2 = video.videoWidth;
        const h2 = video.videoHeight;
        console.log('[CAMERA] Retry dimensions:', w2, 'x', h2);
        setDebugInfo(prev => ({ ...prev, dimensions: `${w2}x${h2}` }));
        
        if (w2 === 0 || h2 === 0) {
          throw new Error('Video dimensions are 0x0');
        }
      }

      setDebugInfo(prev => ({ ...prev, camera: 'ok' }));
      setCameraStarted(true);
      setScanStatus('ready');

      // Start barcode detection
      setTimeout(() => {
        startBarcodeDetection();
      }, 300);

      // Timeout tip after 10s
      timeoutRef.current = setTimeout(() => {
        setShowTimeoutTip(true);
      }, 10000);

    } catch (err) {
      console.error('[CAMERA] Error:', err.name, err.message);
      setDebugInfo(prev => ({ ...prev, camera: 'failed: ' + err.message }));
      
      let errorMessage = 'Failed to start camera. ';
      
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        errorMessage = '📷 Camera permission denied. Please allow camera access.';
      } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
        errorMessage = '📷 No camera found. Use manual entry.';
      } else if (err.name === 'NotReadableError' || err.name === 'TrackStartError') {
        errorMessage = '📷 Camera in use by another app.';
      } else {
        errorMessage = `📷 ${err.message}`;
      }
      
      setError(errorMessage);
      setScanning(false);
      setCameraStarted(false);
      
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(track => track.stop());
        streamRef.current = null;
      }
    }
  };

  const startBarcodeDetection = () => {
    if (!videoRef.current) {
      console.warn('[BARCODE] No video element');
      return;
    }

    console.log('[BARCODE] Starting detection with throttled scanning');
    setScanStatus('scanning');

    try {
      // Configure hints for common barcode formats
      const hints = new Map();
      hints.set(DecodeHintType.POSSIBLE_FORMATS, [
        BarcodeFormat.EAN_13,
        BarcodeFormat.EAN_8,
        BarcodeFormat.UPC_A,
        BarcodeFormat.UPC_E,
        BarcodeFormat.CODE_128,
        BarcodeFormat.CODE_39,
        BarcodeFormat.ITF,
        BarcodeFormat.QR_CODE
      ]);
      hints.set(DecodeHintType.TRY_HARDER, true);

      const codeReader = new BrowserMultiFormatReader(hints);
      readerRef.current = codeReader;

      // Throttled decode loop (every 250ms)
      scanIntervalRef.current = setInterval(async () => {
        const now = Date.now();
        if (now - lastDecodeTimeRef.current < 250) return;
        lastDecodeTimeRef.current = now;

        const video = videoRef.current;
        if (!video || video.paused || video.videoWidth === 0) return;

        try {
          const result = await codeReader.decodeFromVideoElement(video);
          if (result) {
            const barcodeText = result.getText();
            console.log('[BARCODE] Detected:', barcodeText, 'Format:', result.getBarcodeFormat());
            handleBarcodeDetected(barcodeText);
          }
        } catch (err) {
          // NotFoundException is expected when no barcode in frame - ignore it
          if (!err.message?.includes('NotFoundException')) {
            console.warn('[BARCODE] Decode error:', err.message);
          }
        }
      }, 250);

    } catch (err) {
      console.error('[BARCODE] Failed to start detection:', err);
      setError('Barcode detection failed. Please use manual entry.');
    }
  };

  const handleBarcodeDetected = async (barcodeText) => {
    console.log('[BARCODE] Looking up:', barcodeText);
    
    // Stop scanning immediately
    if (scanIntervalRef.current) {
      clearInterval(scanIntervalRef.current);
      scanIntervalRef.current = null;
    }
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    
    // Update UI
    setScanStatus('detected');
    setDetectedCode(barcodeText);
    setScanning(false);
    
    // Brief pause to show detected state
    await new Promise(resolve => setTimeout(resolve, 500));
    
    // Stop camera
    stopCamera();
    
    try {
      // Look up barcode in backend
      const endpoint = `${API_URL}/api/barcode/lookup`;
      console.log('[BARCODE] API call to:', endpoint);
      
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ barcode: barcodeText })
      });

      console.log('[BARCODE] Response status:', response.status);

      if (response.ok) {
        const productData = await response.json();
        console.log('[BARCODE] Product found:', productData.product_name);
        
        // Check for data quality warning from OFF
        if (productData.warning || productData.nutrition_data_incomplete) {
          console.log('[BARCODE] Warning: Some nutrition data may be missing');
        }
        
        // Log source for debugging
        console.log('[BARCODE] Source:', productData.source || 'unknown');
        
        onProductFound(productData);
        onClose();
      } else if (response.status === 404) {
        // Product not found - show options screen
        console.log('[BARCODE] Product not found, showing options');
        setNotFoundBarcode(barcodeText);
        setError('');
      } else {
        // Other error
        let errorMsg = 'Error looking up product';
        try {
          const errorData = await response.json();
          errorMsg = errorData.detail || errorMsg;
        } catch (parseError) {
          if (response.status === 403) {
            errorMsg = 'Barcode scanner requires Pro plan';
          }
        }
        console.warn('[BARCODE] Error:', errorMsg);
        setError(errorMsg);
      }
    } catch (err) {
      console.error('[BARCODE] Lookup error:', err);
      setError('Failed to connect to server. Please check your connection and try again.');
    }
  };

  // Handle creating custom food from nutrition label
  const handleSaveCustomFood = async (customFoodData) => {
    try {
      const response = await fetch(`${API_URL}/api/user-custom-foods`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          barcode: notFoundBarcode || '',
          name: customFoodData.name,
          serving_unit: customFoodData.serving_unit || 'g',
          calories_per_100g: customFoodData.calories,
          protein_per_100g: customFoodData.protein,
          carbs_per_100g: customFoodData.carbs,
          fats_per_100g: customFoodData.fats,
          fiber_per_100g: customFoodData.fiber || 0,
          sodium_per_100g: customFoodData.sodium || 0,
          allergens: customFoodData.allergens || []
        })
      });

      if (response.ok) {
        const savedFood = await response.json();
        console.log('[BARCODE] Custom food saved:', savedFood);
        
        // Convert to product format and pass to parent
        onProductFound({
          barcode: notFoundBarcode,
          product_name: savedFood.name,
          calories_per_100g: savedFood.calories_per_100g,
          protein_per_100g: savedFood.protein_per_100g,
          carbs_per_100g: savedFood.carbs_per_100g,
          fats_per_100g: savedFood.fats_per_100g,
          fiber_per_100g: savedFood.fiber_per_100g,
          sodium_per_100g: savedFood.sodium_per_100g,
          allergens: savedFood.allergens,
          source: 'user_custom',
          is_user_custom: true,
          custom_label: 'Custom (you)'
        });
        onClose();
      } else {
        const errorData = await response.json();
        setError(errorData.detail || 'Failed to save custom food');
      }
    } catch (err) {
      console.error('[BARCODE] Error saving custom food:', err);
      setError('Failed to save custom food. Please try again.');
    }
  };


  const handleClose = () => {
    stopCamera();
    onClose();
  };

  if (!isOpen) return null;

  // ==================== PRODUCT NOT FOUND VIEW ====================
  if (notFoundBarcode && !showAddFromLabel) {
    return (
      <div className="barcode-modal-overlay" onClick={handleClose}>
        <div className="barcode-modal-content" onClick={(e) => e.stopPropagation()}>
          <div className="barcode-modal-header">
            <h2 className="heading-3">Product Not Found</h2>
            <button className="modal-close" onClick={handleClose}>×</button>
          </div>
          
          <div className="barcode-modal-body" style={{ textAlign: 'center', padding: '24px' }}>
            <div style={{ 
              fontSize: '48px', 
              marginBottom: '16px' 
            }}>📦</div>
            
            <p style={{ 
              fontSize: '16px', 
              color: 'var(--text-primary)', 
              marginBottom: '8px',
              fontWeight: '500'
            }}>
              Barcode not found
            </p>
            
            <p style={{ 
              fontSize: '13px', 
              color: 'var(--text-muted)', 
              marginBottom: '24px' 
            }}>
              {notFoundBarcode}
            </p>
            
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {/* Option A: Search by name */}
              <button
                className="btn-secondary"
                onClick={() => {
                  if (onOpenFoodSearch) {
                    onOpenFoodSearch();
                  } else {
                    onClose();
                  }
                }}
                style={{ width: '100%', padding: '14px' }}
                data-testid="search-by-name-btn"
              >
                🔍 Search by name
              </button>
              
              {/* Option B: Add from nutrition label */}
              <button
                className="btn-primary"
                onClick={() => setShowAddFromLabel(true)}
                style={{ width: '100%', padding: '14px' }}
                data-testid="add-from-label-btn"
              >
                📋 Add from nutrition label
              </button>
              
              {/* Option C: Cancel */}
              <button
                onClick={handleClose}
                style={{ 
                  width: '100%', 
                  padding: '12px',
                  background: 'none',
                  border: 'none',
                  color: 'var(--text-muted)',
                  cursor: 'pointer',
                  fontSize: '14px'
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ==================== ADD FROM NUTRITION LABEL FORM ====================
  if (showAddFromLabel) {
    return (
      <div className="barcode-modal-overlay" onClick={handleClose}>
        <div className="barcode-modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '500px' }}>
          <div className="barcode-modal-header">
            <h2 className="heading-3">Add from Nutrition Label</h2>
            <button className="modal-close" onClick={handleClose}>×</button>
          </div>
          
          <div className="barcode-modal-body">
            {error && (
              <div style={{ 
                padding: '12px', 
                background: '#fef2f2', 
                borderRadius: '8px', 
                marginBottom: '16px',
                color: '#dc2626',
                fontSize: '13px'
              }}>
                {error}
              </div>
            )}
            
            <NutritionLabelForm 
              barcode={notFoundBarcode}
              onSave={handleSaveCustomFood}
              onCancel={() => {
                setShowAddFromLabel(false);
                setNotFoundBarcode(null);
              }}
            />
          </div>
        </div>
      </div>
    );
  }

  // ==================== DEFAULT SCANNER VIEW ====================
  return (
    <div className="barcode-modal-overlay" onClick={handleClose}>
      <div className="barcode-modal-content" onClick={(e) => e.stopPropagation()}>
        <div className="barcode-modal-header">
          <h2 className="heading-3">Scan Barcode</h2>
          <button className="modal-close" onClick={handleClose}>×</button>
        </div>

        <div className="barcode-modal-body">
          {error && (
            <div className="barcode-error">
              <p>{error}</p>
              <button 
                className="btn-secondary btn-small"
                onClick={() => {
                  setError('');
                  startCamera();
                }}
              >
                Try Camera Again
              </button>
              <ManualBarcodeInput onSubmit={handleBarcodeDetected} />
            </div>
          )}

          {/* Video element - always in DOM for ref access */}
          <div style={{ 
            position: 'relative',
            display: cameraStarted ? 'block' : 'none'
          }}>
            <video
              ref={videoRef}
              style={{
                width: '100%',
                height: 'auto',
                minHeight: '280px',
                maxHeight: '400px',
                borderRadius: '8px',
                backgroundColor: '#111',
                display: 'block',
                objectFit: 'cover'
              }}
              playsInline={true}
              autoPlay={true}
              muted={true}
            />
            {/* Scanning frame overlay */}
            <div style={{
              position: 'absolute',
              top: '50%',
              left: '50%',
              transform: 'translate(-50%, -50%)',
              width: '220px',
              height: '150px',
              border: '2px solid rgba(76, 175, 80, 0.8)',
              borderRadius: '12px',
              boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.4)',
              pointerEvents: 'none'
            }}>
              {/* Corner indicators */}
              <div style={{ position: 'absolute', top: '-2px', left: '-2px', width: '30px', height: '30px', borderTop: '4px solid #4CAF50', borderLeft: '4px solid #4CAF50', borderRadius: '12px 0 0 0' }} />
              <div style={{ position: 'absolute', top: '-2px', right: '-2px', width: '30px', height: '30px', borderTop: '4px solid #4CAF50', borderRight: '4px solid #4CAF50', borderRadius: '0 12px 0 0' }} />
              <div style={{ position: 'absolute', bottom: '-2px', left: '-2px', width: '30px', height: '30px', borderBottom: '4px solid #4CAF50', borderLeft: '4px solid #4CAF50', borderRadius: '0 0 0 12px' }} />
              <div style={{ position: 'absolute', bottom: '-2px', right: '-2px', width: '30px', height: '30px', borderBottom: '4px solid #4CAF50', borderRight: '4px solid #4CAF50', borderRadius: '0 0 12px 0' }} />
            </div>
            
            {/* Status message */}
            <div style={{
              marginTop: '12px',
              textAlign: 'center',
              fontSize: '14px',
              fontWeight: '500'
            }}>
              {scanStatus === 'ready' && (
                <span style={{ color: '#666' }}>📷 Camera ready</span>
              )}
              {scanStatus === 'scanning' && (
                <span style={{ color: '#2563eb' }}>🔍 Scanning... Point at barcode</span>
              )}
              {scanStatus === 'detected' && (
                <span style={{ color: '#16a34a' }}>✓ Barcode detected: {detectedCode}</span>
              )}
            </div>
            
            {/* Debug info (temporary) */}
            <div style={{
              marginTop: '8px',
              textAlign: 'center',
              fontSize: '11px',
              color: '#999',
              fontFamily: 'monospace'
            }}>
              camera: {debugInfo.camera} | {debugInfo.dimensions} | tracks: {debugInfo.tracks}
            </div>
            
            {/* Timeout tip */}
            {showTimeoutTip && scanStatus === 'scanning' && (
              <div style={{
                marginTop: '12px',
                padding: '10px 14px',
                background: '#fef3c7',
                borderRadius: '8px',
                fontSize: '13px',
                color: '#92400e',
                textAlign: 'center'
              }}>
                💡 Try better lighting or move closer to the barcode
              </div>
            )}
          </div>

          {!cameraStarted && !error && (
            <div style={{
              textAlign: 'center',
              padding: '40px 20px'
            }}>
              <p style={{ marginBottom: '20px', fontSize: '16px' }}>
                📷 Ready to scan
              </p>
              <button 
                className="btn-primary"
                onClick={startCamera}
                disabled={scanning}
                style={{ marginBottom: '20px' }}
              >
                {scanning ? 'Starting camera...' : 'Start Camera'}
              </button>
              <div className="barcode-instructions" style={{ marginTop: '24px' }}>
                <p style={{ fontSize: '14px', color: '#666' }}>
                  Point your camera at a product barcode
                </p>
                <p style={{ fontSize: '13px', color: '#999' }}>
                  Supported: EAN-13, EAN-8, UPC-A, Code 128
                </p>
              </div>
              
              <ManualBarcodeInput onSubmit={handleBarcodeDetected} />
            </div>
          )}
        </div>

        <div className="barcode-modal-footer">
          <button className="btn-secondary" onClick={handleClose}>
            {cameraStarted ? 'Stop & Close' : 'Cancel'}
          </button>
        </div>
      </div>
    </div>
  );
}
