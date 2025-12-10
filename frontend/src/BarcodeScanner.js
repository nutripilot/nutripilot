import React, { useState, useEffect } from 'react';
import { Html5QrcodeScanner, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import './BarcodeScanner.css';

const API_URL = process.env.REACT_APP_BACKEND_URL || '';

export function BarcodeScanner({ isOpen, onClose, onProductFound, token }) {
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState('');
  const [scanner, setScanner] = useState(null);

  useEffect(() => {
    if (isOpen && !scanner) {
      initScanner();
    }

    return () => {
      if (scanner) {
        scanner.clear().catch(console.error);
      }
    };
  }, [isOpen]);

  const initScanner = () => {
    const config = {
      fps: 10,
      qrbox: { width: 250, height: 250 },
      aspectRatio: 1.0,
      formatsToSupport: [
        Html5QrcodeSupportedFormats.EAN_13,
        Html5QrcodeSupportedFormats.EAN_8,
        Html5QrcodeSupportedFormats.UPC_A,
        Html5QrcodeSupportedFormats.UPC_E,
        Html5QrcodeSupportedFormats.CODE_128,
        Html5QrcodeSupportedFormats.CODE_39
      ]
    };

    const html5QrcodeScanner = new Html5QrcodeScanner(
      "barcode-reader",
      config,
      false
    );

    html5QrcodeScanner.render(onScanSuccess, onScanFailure);
    setScanner(html5QrcodeScanner);
    setScanning(true);
  };

  const onScanSuccess = async (decodedText, decodedResult) => {
    console.log(`Barcode scanned: ${decodedText}`);
    setScanning(false);
    
    try {
      // Look up barcode in backend
      const response = await fetch(`${API_URL}/api/barcode/scan`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ barcode: decodedText })
      });

      if (response.ok) {
        const productData = await response.json();
        onProductFound(productData);
        
        // Clean up scanner
        if (scanner) {
          scanner.clear().catch(console.error);
        }
        onClose();
      } else {
        const errorData = await response.json();
        setError(errorData.detail || 'Product not found');
        setScanning(true);
      }
    } catch (err) {
      console.error('Error looking up barcode:', err);
      setError('Failed to look up product. Please try again.');
      setScanning(true);
    }
  };

  const onScanFailure = (error) => {
    // Ignore scan failures - they happen constantly during scanning
    // Only log if it's an actual error
    if (error && !error.includes('NotFoundException')) {
      console.warn('Scan error:', error);
    }
  };

  const handleClose = () => {
    if (scanner) {
      scanner.clear().catch(console.error);
    }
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
                  setScanning(true);
                }}
              >
                Try Again
              </button>
            </div>
          )}

          <div id="barcode-reader" style={{ width: '100%' }}></div>

          <div className="barcode-instructions">
            <p>📱 Point your camera at a product barcode</p>
            <p>Supported formats: EAN-13, UPC-A, Code 128</p>
          </div>
        </div>

        <div className="barcode-modal-footer">
          <button className="btn-secondary" onClick={handleClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
