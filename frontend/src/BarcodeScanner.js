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

export function BarcodeScanner({ isOpen, onClose, onProductFound, onOpenFoodSearch, token }) {
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState('');
  const [cameraStarted, setCameraStarted] = useState(false);
  const [notFoundBarcode, setNotFoundBarcode] = useState(null); // Barcode that wasn't found
  const [showAddFromLabel, setShowAddFromLabel] = useState(false); // Show nutrition form
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const readerRef = useRef(null);

  useEffect(() => {
    // Cleanup on unmount
    return () => {
      stopCamera();
    };
  }, []);

  // Wait for video element to be in DOM when modal opens
  useEffect(() => {
    if (isOpen && videoRef.current) {
      console.log('[VIDEO] Video element is ready in DOM');
    }
  }, [isOpen]);

  // Reset state when modal closes
  useEffect(() => {
    if (!isOpen) {
      setNotFoundBarcode(null);
      setShowAddFromLabel(false);
      setError('');
    }
  }, [isOpen]);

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

      // Request camera access - iOS Safari requires this to be from user gesture
      const constraints = {
        video: {
          facingMode: { ideal: 'environment' } // Prefer rear camera
        },
        audio: false
      };

      console.log('[CAMERA] Requesting getUserMedia...');
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      console.log('[CAMERA] Stream obtained, tracks:', stream.getVideoTracks().length);
      
      streamRef.current = stream;

      if (!videoRef.current) {
        throw new Error('Video element not found');
      }

      const video = videoRef.current;
      
      // Set iOS-critical attributes BEFORE setting srcObject
      console.log('[CAMERA] Setting video attributes...');
      video.setAttribute('playsinline', 'true'); // Critical for iOS inline playback
      video.setAttribute('webkit-playsinline', 'true'); // Older iOS versions
      video.muted = true; // Required for autoplay
      video.autoplay = true; // Enable autoplay
      
      // Now attach the stream
      console.log('[CAMERA] Attaching stream to video...');
      video.srcObject = stream;

      // Wait for video to be ready (critical for iOS)
      console.log('[CAMERA] Waiting for video ready...');
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          reject(new Error('Video ready timeout (10s)'));
        }, 10000);

        const checkReady = () => {
          if (video.readyState >= 2) { // HAVE_CURRENT_DATA or higher
            console.log('[CAMERA] Video ready state:', video.readyState);
            clearTimeout(timeout);
            resolve();
          }
        };

        video.onloadedmetadata = () => {
          console.log('[CAMERA] Metadata loaded');
          checkReady();
        };
        
        video.onloadeddata = () => {
          console.log('[CAMERA] Data loaded');
          checkReady();
        };

        video.oncanplay = () => {
          console.log('[CAMERA] Can play');
          checkReady();
        };

        // Check immediately in case it's already ready
        checkReady();
      });

      // Explicitly play the video (iOS Safari requirement)
      console.log('[CAMERA] Calling video.play()...');
      try {
        await video.play();
        console.log('[CAMERA] ✓ Video playing successfully');
      } catch (playError) {
        console.warn('[CAMERA] Play failed:', playError.name, playError.message);
        // Retry after short delay (iOS sometimes needs this)
        await new Promise(resolve => setTimeout(resolve, 300));
        console.log('[CAMERA] Retrying play...');
        await video.play();
        console.log('[CAMERA] ✓ Video playing after retry');
      }

      // Verify video is actually playing
      if (video.paused) {
        console.warn('[CAMERA] Video is paused, forcing play...');
        await video.play();
      }

      console.log('[CAMERA] ✓ Camera ready, starting detection');
      setCameraStarted(true);
      setScanning(true);

      // Give video a moment to stabilize before starting barcode detection
      setTimeout(() => {
        startBarcodeDetection();
      }, 500);

    } catch (err) {
      console.error('[CAMERA] ✗ Error:', err.name, err.message, err);
      
      let errorMessage = 'Failed to start camera. ';
      
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        errorMessage = '📷 Camera permission denied. Please allow camera access in your browser settings.';
      } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
        errorMessage = '📷 No camera found on this device. Please use manual barcode entry.';
      } else if (err.name === 'NotReadableError' || err.name === 'TrackStartError') {
        errorMessage = '📷 Camera is in use by another app. Please close other apps using the camera.';
      } else if (err.message?.includes('timeout')) {
        errorMessage = '📷 Camera timed out. Please try again or use manual entry.';
      } else {
        errorMessage = `📷 ${err.message || 'Camera error'}. Please use manual barcode entry.`;
      }
      
      setError(errorMessage);
      setScanning(false);
      setCameraStarted(false);
      
      // Clean up stream if we got one
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(track => track.stop());
        streamRef.current = null;
      }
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
                  }
                  onClose();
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

          {/* ALWAYS render video element (hidden when not in use) */}
          <div style={{ 
            position: 'relative',
            display: cameraStarted ? 'block' : 'none'
          }}>
            <video
              ref={videoRef}
              style={{
                width: '100%',
                maxHeight: '400px',
                borderRadius: '8px',
                backgroundColor: '#000',
                display: 'block'
              }}
              playsInline
              autoPlay
              muted
            />
            {/* Scanning frame overlay */}
            <div style={{
              position: 'absolute',
              top: '50%',
              left: '50%',
              transform: 'translate(-50%, -50%)',
              width: '250px',
              height: '250px',
              border: '2px solid rgba(76, 175, 80, 0.8)',
              borderRadius: '12px',
              boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.5)',
              pointerEvents: 'none'
            }}>
              {/* Corner indicators */}
              <div style={{ position: 'absolute', top: '-2px', left: '-2px', width: '30px', height: '30px', borderTop: '4px solid #4CAF50', borderLeft: '4px solid #4CAF50', borderRadius: '12px 0 0 0' }} />
              <div style={{ position: 'absolute', top: '-2px', right: '-2px', width: '30px', height: '30px', borderTop: '4px solid #4CAF50', borderRight: '4px solid #4CAF50', borderRadius: '0 12px 0 0' }} />
              <div style={{ position: 'absolute', bottom: '-2px', left: '-2px', width: '30px', height: '30px', borderBottom: '4px solid #4CAF50', borderLeft: '4px solid #4CAF50', borderRadius: '0 0 0 12px' }} />
              <div style={{ position: 'absolute', bottom: '-2px', right: '-2px', width: '30px', height: '30px', borderBottom: '4px solid #4CAF50', borderRight: '4px solid #4CAF50', borderRadius: '0 0 12px 0' }} />
            </div>
            <div style={{
              marginTop: '12px',
              textAlign: 'center',
              fontSize: '14px',
              color: '#666',
              fontWeight: '500'
            }}>
              {scanning ? '🔍 Point at barcode...' : '✓ Ready to scan'}
            </div>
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
                  Supported: EAN-13, UPC-A, Code 128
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
