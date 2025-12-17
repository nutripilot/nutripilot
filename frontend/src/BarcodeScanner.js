import React, { useState, useEffect, useRef } from 'react';
import { BrowserMultiFormatReader } from '@zxing/library';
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

export function BarcodeScanner({ isOpen, onClose, onProductFound, token }) {
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState('');
  const [cameraStarted, setCameraStarted] = useState(false);
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const readerRef = useRef(null);

  useEffect(() => {
    return () => {
      // Cleanup on unmount
      stopCamera();
    };
  }, []);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    }
    if (readerRef.current) {
      readerRef.current.reset();
      readerRef.current = null;
    }
    setCameraStarted(false);
    setScanning(false);
  };

  const startCamera = async () => {
    console.log('[CAMERA] Starting camera...');
    setError('');
    setScanning(true);

    try {
      // Check if getUserMedia is supported
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('Camera not supported on this browser');
      }

      // Request camera access - must be triggered by user gesture on iOS
      const constraints = {
        video: {
          facingMode: 'environment', // Rear camera
          width: { ideal: 1280 },
          height: { ideal: 720 }
        }
      };

      console.log('[CAMERA] Requesting camera access with constraints:', constraints);
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      console.log('[CAMERA] Stream obtained:', stream.getTracks());
      streamRef.current = stream;

      // Attach stream to video element with iOS-specific attributes
      if (videoRef.current) {
        console.log('[CAMERA] Attaching stream to video element');
        const video = videoRef.current;
        
        video.srcObject = stream;
        video.setAttribute('playsinline', 'true'); // Critical for iOS
        video.muted = true; // Critical for autoplay
        
        // Wait for video metadata to load (iOS requirement)
        console.log('[CAMERA] Waiting for metadata...');
        await new Promise((resolve, reject) => {
          const timeout = setTimeout(() => {
            reject(new Error('Video load timeout after 5 seconds'));
          }, 5000);

          video.onloadedmetadata = () => {
            console.log('[CAMERA] Metadata loaded');
            clearTimeout(timeout);
            resolve();
          };
          
          video.onerror = (e) => {
            console.error('[CAMERA] Video error:', e);
            clearTimeout(timeout);
            reject(new Error('Failed to load video'));
          };
        });

        // Explicitly play video (iOS Safari requirement)
        console.log('[CAMERA] Playing video...');
        try {
          await video.play();
          console.log('[CAMERA] Video playing');
        } catch (playError) {
          console.warn('[CAMERA] First play attempt failed:', playError);
          // Try again after a short delay
          await new Promise(resolve => setTimeout(resolve, 200));
          await video.play();
          console.log('[CAMERA] Video playing after retry');
        }

        setCameraStarted(true);
        console.log('[CAMERA] Camera started successfully');

        // Start barcode scanning
        startBarcodeDetection();
      }
    } catch (err) {
      console.error('[CAMERA] Error:', err);
      let errorMessage = 'Failed to access camera. ';
      
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        errorMessage = 'Camera permission denied. Please grant camera access in your browser settings and try again.';
      } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
        errorMessage = 'No camera found. Please use the manual barcode entry below.';
      } else if (err.name === 'NotReadableError' || err.name === 'TrackStartError') {
        errorMessage = 'Camera is in use by another app. Please close other apps and try again.';
      } else {
        errorMessage += err.message || 'Please use manual barcode entry below.';
      }
      
      setError(errorMessage);
      setScanning(false);
    }
  };

  const startBarcodeDetection = () => {
    if (!videoRef.current) {
      console.warn('[BARCODE] No video element available');
      return;
    }

    console.log('[BARCODE] Starting barcode detection');
    
    try {
      // Use ZXing library for reliable barcode scanning
      const codeReader = new BrowserMultiFormatReader();
      readerRef.current = codeReader;

      // Continuous decode from video
      codeReader.decodeFromVideoDevice(
        undefined, // Use current video element's stream
        videoRef.current,
        (result, error) => {
          if (result) {
            const barcodeText = result.getText();
            console.log('[BARCODE] Detected:', barcodeText);
            handleBarcodeDetected(barcodeText);
          }
          // Ignore errors - they're mostly "NotFoundException" during scanning
          if (error && !error.message?.includes('NotFoundException')) {
            console.warn('[BARCODE] Decode error:', error.message);
          }
        }
      );
    } catch (err) {
      console.error('[BARCODE] Failed to start detection:', err);
      setError('Barcode detection failed. Please use manual entry.');
    }
  };

  const handleBarcodeDetected = async (barcodeText) => {
    console.log('[BARCODE] Looking up:', barcodeText);
    
    // Stop scanning to prevent multiple detections
    setScanning(false);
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
        onProductFound(productData);
        onClose();
      } else {
        const errorData = await response.json();
        const errorMsg = errorData.detail || 'Product not found in database';
        console.warn('[BARCODE] Not found:', errorMsg);
        setError(errorMsg + '. Try another barcode or enter manually.');
      }
    } catch (err) {
      console.error('[BARCODE] Lookup error:', err);
      setError('Failed to connect to server. Please check your connection and try again.');
    }
  };

  const handleClose = () => {
    stopCamera();
    onClose();
  };

  if (!isOpen) return null;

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
                  Supported: EAN-13, UPC-A, Code 128
                </p>
              </div>
              
              <ManualBarcodeInput onSubmit={handleBarcodeDetected} />
            </div>
          )}

          {cameraStarted && (
            <div style={{ position: 'relative' }}>
              <video
                ref={videoRef}
                style={{
                  width: '100%',
                  maxHeight: '400px',
                  borderRadius: '8px',
                  backgroundColor: '#000'
                }}
                playsInline
                autoPlay
                muted
              />
              <div style={{
                position: 'absolute',
                top: '50%',
                left: '50%',
                transform: 'translate(-50%, -50%)',
                width: '250px',
                height: '250px',
                border: '2px solid rgba(0, 255, 0, 0.5)',
                borderRadius: '8px',
                pointerEvents: 'none'
              }} />
              <p style={{
                marginTop: '12px',
                textAlign: 'center',
                fontSize: '14px',
                color: '#666'
              }}>
                {scanning ? '🔍 Scanning...' : '✓ Ready'}
              </p>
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
