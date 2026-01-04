import React, { useState } from 'react';
import './BarcodeScanner.css';

// Barcode Policy: Check if product data is valid/complete
function validateBarcodeData(product) {
  const calories = product.calories_per_100g || 0;
  const protein = product.protein_per_100g || 0;
  const carbs = product.carbs_per_100g || 0;
  const fats = product.fats_per_100g || 0;
  const name = product.product_name || product.name || '';
  
  // Check for suspicious/invalid values
  const hasExtremeMacros = protein > 100 || carbs > 100 || fats > 100;
  const hasAtLeastOneMacro = protein > 0 || carbs > 0 || fats > 0;
  const hasValidCalories = calories > 0;
  const hasName = name.trim().length > 0;
  
  // VALID: has name, calories > 0, at least one macro
  const isValid = hasName && hasValidCalories && hasAtLeastOneMacro && !hasExtremeMacros;
  
  // Determine reason for being incomplete
  let incompleteReason = null;
  if (!hasValidCalories) {
    incompleteReason = 'Missing calories';
  } else if (!hasAtLeastOneMacro) {
    incompleteReason = 'Missing macros';
  } else if (hasExtremeMacros) {
    incompleteReason = 'Suspicious values';
  } else if (!hasName) {
    incompleteReason = 'Missing product name';
  }
  
  return {
    isValid,
    isIncomplete: !isValid,
    incompleteReason,
    hasValidCalories,
    hasAtLeastOneMacro,
    hasExtremeMacros
  };
}

export function ProductResult({ product, onAddToDiary, onClose, onAddManually, onSaveAsCustom }) {
  const [grams, setGrams] = useState(100);
  const [isSubmitting, setIsSubmitting] = useState(false);
  
  // Validate barcode data according to policy
  const validation = validateBarcodeData(product);

  // Calculate macros for current serving size
  const ratio = grams / 100;
  const macros = {
    calories: Math.round((product.calories_per_100g || 0) * ratio),
    protein: Math.round((product.protein_per_100g || 0) * ratio * 10) / 10,
    carbs: Math.round((product.carbs_per_100g || 0) * ratio * 10) / 10,
    fats: Math.round((product.fats_per_100g || 0) * ratio * 10) / 10
  };

  // Calculate Per 100g values
  const per100g = (grams && grams > 0) ? {
    calories: Math.round((macros.calories / grams) * 100),
    protein: Math.round((macros.protein / grams) * 100 * 10) / 10,
    carbs: Math.round((macros.carbs / grams) * 100 * 10) / 10,
    fats: Math.round((macros.fats / grams) * 100 * 10) / 10
  } : null;

  const handleAdd = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    
    try {
      await onAddToDiary({
        name: product.product_name || product.name || 'Unknown Product',
        grams: grams,
        calories: macros.calories,
        protein: macros.protein,
        carbs: macros.carbs,
        fats: macros.fats,
        barcode: product.barcode,
        source: 'barcode'
      });
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAddManually = () => {
    if (onAddManually) {
      onAddManually(product);
    }
    onClose();
  };

  const handleSaveAsCustom = () => {
    if (onSaveAsCustom) {
      onSaveAsCustom(product);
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
                  alt={product.product_name || 'Product'}
                  className="product-image"
                />
              )}
              <div className="product-info">
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <h3 style={{ margin: 0 }}>{product.product_name || product.name || 'Unknown Product'}</h3>
                  {/* Custom (you) label for user custom foods */}
                  {(product.is_user_custom || product.custom_label) && (
                    <span 
                      style={{
                        fontSize: '11px',
                        fontWeight: '500',
                        padding: '2px 8px',
                        background: '#dbeafe',
                        color: '#1d4ed8',
                        borderRadius: '4px'
                      }}
                      data-testid="custom-food-label"
                    >
                      {product.custom_label || 'Custom (you)'}
                    </span>
                  )}
                </div>
                {product.brands && <p>{product.brands}</p>}
                {product.quantity && <p>{product.quantity}</p>}
              </div>
            </div>

            {/* Incomplete data warning - Barcode Policy */}
            {validation.isIncomplete && (
              <div 
                style={{ 
                  margin: '16px 0',
                  padding: '12px 14px', 
                  background: '#fef3c7', 
                  borderRadius: '8px',
                  border: '1px solid #fcd34d'
                }}
                data-testid="incomplete-data-warning"
              >
                <div style={{ 
                  display: 'flex', 
                  alignItems: 'center', 
                  gap: '8px',
                  marginBottom: '10px'
                }}>
                  <span style={{ fontSize: '16px' }}>⚠️</span>
                  <span style={{ 
                    fontSize: '14px', 
                    fontWeight: '600', 
                    color: '#92400e' 
                  }}>
                    Incomplete data — please verify
                  </span>
                </div>
                <div style={{ 
                  display: 'flex', 
                  gap: '8px',
                  flexWrap: 'wrap'
                }}>
                  <button
                    onClick={handleAddManually}
                    style={{
                      padding: '8px 14px',
                      fontSize: '13px',
                      fontWeight: '500',
                      background: 'white',
                      border: '1px solid #d97706',
                      borderRadius: '6px',
                      color: '#92400e',
                      cursor: 'pointer'
                    }}
                    data-testid="add-manually-btn"
                  >
                    Add manually
                  </button>
                  <button
                    onClick={handleSaveAsCustom}
                    style={{
                      padding: '8px 14px',
                      fontSize: '13px',
                      fontWeight: '500',
                      background: 'white',
                      border: '1px solid #d97706',
                      borderRadius: '6px',
                      color: '#92400e',
                      cursor: 'pointer'
                    }}
                    data-testid="save-custom-btn"
                  >
                    Save as custom food
                  </button>
                </div>
              </div>
            )}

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

            {/* Source indicator */}
            {product.source && (
              <div style={{ 
                marginTop: '8px', 
                fontSize: '11px',
                color: 'var(--text-muted)',
                textAlign: 'right'
              }}>
                Source: {product.source === 'open_food_facts' ? 'Open Food Facts' : 
                         product.source === 'internal' ? 'NutriPilot Database' :
                         product.source === 'user_custom' ? 'Custom' :
                         product.source === 'barcode' ? 'Barcode' :
                         product.source}
              </div>
            )}
          </div>
        </div>

        <div className="barcode-modal-footer">
          <button className="btn-secondary" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </button>
          {/* Only show "Add to Daily" if data is valid */}
          {validation.isValid ? (
            <button 
              className="btn-primary" 
              onClick={handleAdd} 
              disabled={isSubmitting}
              data-testid="add-to-daily-btn"
            >
              {isSubmitting ? 'Adding...' : 'Add to Daily'}
            </button>
          ) : (
            <button 
              className="btn-primary" 
              onClick={handleAdd} 
              disabled={isSubmitting}
              style={{ opacity: 0.7 }}
              title="Data may be incomplete"
              data-testid="add-to-daily-btn"
            >
              {isSubmitting ? 'Adding...' : 'Add Anyway'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
