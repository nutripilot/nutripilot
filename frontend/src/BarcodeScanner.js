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
    setError('');
    setScanning(true);

    try {
      // Request camera access - must be triggered by user gesture on iOS
      const constraints = {
        video: {
          facingMode: 'environment', // Rear camera
          width: { ideal: 1280 },
          height: { ideal: 720 }
        }
      };

      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      streamRef.current = stream;

      // Attach stream to video element with iOS-specific attributes
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.setAttribute('playsinline', 'true'); // Critical for iOS
        videoRef.current.setAttribute('autoplay', 'true');
        videoRef.current.setAttribute('muted', 'true');

        // Wait for video metadata to load (iOS requirement)
        await new Promise((resolve, reject) => {
          videoRef.current.onloadedmetadata = () => {
            resolve();
          };
          videoRef.current.onerror = () => {
            reject(new Error('Failed to load video'));
          };
          
          // Timeout fallback
          setTimeout(() => reject(new Error('Video load timeout')), 5000);
        });

        // Explicitly play video (iOS Safari requirement)
        try {
          await videoRef.current.play();
        } catch (playError) {
          console.warn('Video play error:', playError);
          // Try again after a short delay
          await new Promise(resolve => setTimeout(resolve, 100));
          await videoRef.current.play();
        }

        setCameraStarted(true);

        // Start barcode scanning
        startBarcodeDetection();
      }
    } catch (err) {
      console.error('Camera error:', err);
      let errorMessage = 'Failed to access camera. ';
      
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        errorMessage += 'Please grant camera permission in your browser settings.';
      } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
        errorMessage += 'No camera found on this device.';
      } else if (err.name === 'NotReadableError' || err.name === 'TrackStartError') {
        errorMessage += 'Camera is already in use by another application.';
      } else {
        errorMessage += err.message || 'Please try again.';
      }
      
      setError(errorMessage);
      setScanning(false);
    }
  };

  const startBarcodeDetection = () => {
    if (!videoRef.current) return;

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
          console.log('Barcode detected:', barcodeText);
          handleBarcodeDetected(barcodeText);
        }
        // Ignore errors - they're mostly "NotFoundException" during scanning
      }
    );
  };

  const handleBarcodeDetected = async (barcodeText) => {
    // Stop scanning to prevent multiple detections
    setScanning(false);
    stopCamera();
    
    try {
      // Look up barcode in backend
      const response = await fetch(`${API_URL}/api/barcode/scan`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ barcode: barcodeText })
      });

      if (response.ok) {
        const productData = await response.json();
        onProductFound(productData);
        onClose();
      } else {
        const errorData = await response.json();
        setError(errorData.detail || 'Product not found');
      }
    } catch (err) {
      console.error('Error looking up barcode:', err);
      setError('Failed to look up product. Please try again.');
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
                onClick={startCamera}
              >
                Try Again
              </button>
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
