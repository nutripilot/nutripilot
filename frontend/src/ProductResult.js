import React, { useState } from 'react';
import './BarcodeScanner.css';

export function ProductResult({ product, onAddToDiary, onClose }) {
  const [grams, setGrams] = useState(100);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const calculateMacros = () => {
    const ratio = grams / 100;
    return {
      calories: Math.round(product.calories_per_100g * ratio),
      protein: Math.round(product.protein_per_100g * ratio * 10) / 10,
      carbs: Math.round(product.carbs_per_100g * ratio * 10) / 10,
      fats: Math.round(product.fats_per_100g * ratio * 10) / 10
    };
  };

  // Calculate Per 100g values from current totals (per100 = total / grams * 100)
  const calculatePer100g = () => {
    if (!grams || grams <= 0) return null;
    return {
      calories: Math.round((macros.calories / grams) * 100),
      protein: Math.round((macros.protein / grams) * 100 * 10) / 10,
      carbs: Math.round((macros.carbs / grams) * 100 * 10) / 10,
      fats: Math.round((macros.fats / grams) * 100 * 10) / 10
    };
  };

  const macros = calculateMacros();
  const per100g = calculatePer100g();

  const handleAdd = async () => {
    // Prevent double-submit
    if (isSubmitting) return;
    
    setIsSubmitting(true);
    
    try {
      await onAddToDiary({
        name: product.product_name,
        grams: grams,
        calories: macros.calories,
        protein: macros.protein,
        carbs: macros.carbs,
        fats: macros.fats,
        barcode: product.barcode
      });
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="barcode-modal-overlay" onClick={onClose}>
      <div className="barcode-modal-content" onClick={(e) => e.stopPropagation()}>
        <div className="barcode-modal-header">
          <h2 className="heading-3">Scanned Product</h2>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>

        <div className="barcode-modal-body">
          <div className="product-result-card">
            <div className="product-header">
              {product.image_url && (
                <img 
                  src={product.image_url} 
                  alt={product.product_name}
                  className="product-image"
                />
              )}
              <div className="product-info">
                <h3>{product.product_name}</h3>
                {product.brands && <p>{product.brands}</p>}
                {product.quantity && <p>{product.quantity}</p>}
              </div>
            </div>

            <div className="serving-size-input">
              <label>Amount (grams)</label>
              <input
                type="number"
                value={grams}
                onChange={(e) => setGrams(parseFloat(e.target.value) || 100)}
                min="1"
                step="1"
              />
            </div>

            <div className="product-macros-grid">
              <div className="product-macro-item">
                <span className="value">{macros.calories}</span>
                <span className="label">Calories</span>
              </div>
              <div className="product-macro-item">
                <span className="value">{macros.protein}g</span>
                <span className="label">Protein</span>
              </div>
              <div className="product-macro-item">
                <span className="value">{macros.carbs}g</span>
                <span className="label">Carbs</span>
              </div>
              <div className="product-macro-item">
                <span className="value">{macros.fats}g</span>
                <span className="label">Fats</span>
              </div>
            </div>

            {per100g && (
              <div style={{ 
                marginTop: '16px', 
                padding: '12px', 
                background: 'rgba(0, 128, 255, 0.05)', 
                borderRadius: '8px',
                fontSize: '13px',
                color: 'var(--text-secondary)'
              }}>
                <strong>Per 100g:</strong> {per100g.calories} cal | 
                P: {per100g.protein}g | 
                C: {per100g.carbs}g | 
                F: {per100g.fats}g
              </div>
            )}
          </div>
        </div>

        <div className="barcode-modal-footer">
          <button className="btn-secondary" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </button>
          <button className="btn-primary" onClick={handleAdd} disabled={isSubmitting}>
            {isSubmitting ? 'Adding...' : 'Add to Diary'}
          </button>
        </div>
      </div>
    </div>
  );
}
