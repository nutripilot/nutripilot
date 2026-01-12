import React, { useState, useEffect, memo, useCallback } from 'react';
import './FoodSearchModal.css';

const API_URL = process.env.REACT_APP_BACKEND_URL || '';

// Unit conversion helpers (same as App.js)
const gToOz = (g) => g / 28.349523125;
const ozToG = (oz) => oz * 28.349523125;

// Allergen mapping for common foods (same as backend)
const ALLERGEN_MAPPING = {
  "white bread": ["gluten"], "whole wheat bread": ["gluten"], "bread": ["gluten"],
  "oats": ["gluten"], "pasta": ["gluten"], "wheat": ["gluten"], "cereal": ["gluten"],
  "milk": ["lactose"], "yogurt": ["lactose"], "cheese": ["lactose"], "butter": ["lactose"],
  "cream": ["lactose"], "ice cream": ["lactose"], "whey protein": ["lactose"],
  "almonds": ["nuts"], "walnuts": ["nuts"], "peanuts": ["nuts"], "peanut butter": ["nuts"],
  "cashews": ["nuts"], "hazelnuts": ["nuts"], "pistachios": ["nuts"],
  "eggs": ["eggs"], "egg": ["eggs"], "omelette": ["eggs"], "mayonnaise": ["eggs"],
  "tofu": ["soy"], "soy": ["soy"], "edamame": ["soy"], "tempeh": ["soy"], "miso": ["soy"],
  "salmon": ["fish"], "tuna": ["fish"], "cod": ["fish"], "fish": ["fish"],
  "shrimp": ["fish"], "crab": ["fish"], "lobster": ["fish"],
  "greek yogurt": ["lactose"], "cottage cheese": ["lactose"], "mozzarella": ["lactose"],
  "scrambled eggs": ["eggs"], "fried egg": ["eggs"], "boiled egg": ["eggs"],
};

const getFoodAllergens = (foodName) => {
  if (!foodName) return [];
  const normalized = foodName.toLowerCase().trim();
  if (ALLERGEN_MAPPING[normalized]) return ALLERGEN_MAPPING[normalized];
  for (const [key, allergens] of Object.entries(ALLERGEN_MAPPING)) {
    if (normalized.includes(key)) return allergens;
  }
  return [];
};

// Memoized food item component to prevent re-renders during typing
const FoodItem = memo(({ food, isSelected, onSelect, warnings }) => (
  <div
    className={`food-item ${isSelected ? 'selected' : ''}`}
    onClick={onSelect}
  >
    <div className="food-item-name" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
      {food.name}
      {warnings.length > 0 && (
        <span 
          title={`Contains: ${warnings.map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(', ')}`}
          style={{ fontSize: '12px', cursor: 'help' }}
        >
          ⚠️
        </span>
      )}
    </div>
    <div className="food-item-macros">
      <span>{food.calories_per_100g} cal</span>
      <span>P: {food.protein_per_100g}g</span>
      <span>C: {food.carbs_per_100g}g</span>
      <span>F: {food.fats_per_100g}g</span>
    </div>
  </div>
));

export function FoodSearchModal({ isOpen, onClose, onAddFood, mealType, token, unitsSystem = 'metric', userAllergies = [], onLimitReached = null }) {
  const [searchQuery, setSearchQuery] = useState('');
  const [foods, setFoods] = useState([]);
  const [selectedFood, setSelectedFood] = useState(null);
  const [amount, setAmount] = useState(unitsSystem === 'imperial' ? 3.5 : 100); // oz or grams (numeric for calculations)
  const [amountInput, setAmountInput] = useState(unitsSystem === 'imperial' ? '3.5' : '100'); // string for display
  const [loading, setLoading] = useState(false);
  const [limitError, setLimitError] = useState(null); // For rate limit errors

  // Helper to check allergen warnings
  const getAllergenWarnings = (food) => {
    if (!userAllergies.length) return [];
    // Normalize user allergies to lowercase
    const normalizedUserAllergies = userAllergies.map(a => a.toLowerCase().trim());
    
    // First check if food has allergens field from database
    if (food.allergens && food.allergens.length > 0) {
      const normalizedFoodAllergens = food.allergens.map(a => a.toLowerCase().trim());
      return normalizedUserAllergies.filter(a => normalizedFoodAllergens.includes(a));
    }
    // Fallback to name-based lookup
    const foodAllergens = getFoodAllergens(food.name);
    const normalizedFoodAllergens = foodAllergens.map(a => a.toLowerCase().trim());
    return normalizedUserAllergies.filter(a => normalizedFoodAllergens.includes(a));
  };

  // Get grams for calculation (always convert to grams)
  const getGrams = () => unitsSystem === 'imperial' ? ozToG(amount) : amount;
  const getUnit = () => unitsSystem === 'imperial' ? 'oz' : 'g';
  const getPerServingLabel = () => unitsSystem === 'imperial' ? 'Per 3.5oz' : 'Per 100g';

  useEffect(() => {
    if (isOpen) {
      searchFoods('');
    }
  }, [isOpen]);

  // Parse API error - reads raw text first, then parses JSON
  const parseApiError = async (response) => {
    const raw = await response.text();
    let errorData = null;
    try {
      errorData = JSON.parse(raw);
    } catch {}
    
    // Build message with priority
    let message = null;
    if (errorData?.detail?.message) {
      message = errorData.detail.message;
    } else if (typeof errorData?.detail === 'string') {
      message = errorData.detail;
    } else if (errorData?.message) {
      message = errorData.message;
    } else if (raw.trim()) {
      message = raw.trim();
    } else {
      message = `Request failed (${response.status} ${response.statusText})`;
    }
    
    const code = errorData?.detail?.code || errorData?.code || null;
    return { message, code, errorData };
  };
  
  // Check if error code is a Free plan limit
  const isFreePlanLimit = (code) => {
    return code === 'FREE_LOOKUP_LIMIT' || code === 'FREE_QUICKADD_LIMIT';
  };

  const searchFoods = async (query) => {
    setLoading(true);
    setLimitError(null);
    try {
      const response = await fetch(
        `${API_URL}/api/foods?query=${encodeURIComponent(query)}&limit=50`,
        {
          headers: { 'Authorization': `Bearer ${token}` }
        }
      );
      if (response.ok) {
        const data = await response.json();
        setFoods(data);
      } else {
        // Parse error using raw text first
        const { message, code } = await parseApiError(response);
        setLimitError(message);
        setFoods([]);
        
        // If Free plan limit, close modal and trigger upgrade (parent handles this)
        if (isFreePlanLimit(code) && onLimitReached) {
          onLimitReached(code);
        }
      }
    } catch (err) {
      // Fetch threw - true network error (offline, timeout, DNS failure)
      setLimitError('Network error. Please check your connection.');
      setFoods([]);
    } finally {
      setLoading(false);
    }
  };

  const handleSearch = (e) => {
    const query = e.target.value;
    setSearchQuery(query);
    searchFoods(query);
  };

  // Memoized callback for selecting food - prevents re-creation on each render
  const handleSelectFood = useCallback((food) => {
    setSelectedFood(food);
    // Reset amount input to default when selecting new food
    const defaultVal = unitsSystem === 'imperial' ? '3.5' : '100';
    setAmountInput(defaultVal);
    setAmount(parseFloat(defaultVal));
  }, [unitsSystem]);

  const handleAddFood = () => {
    if (!selectedFood) return;

    const grams = getGrams(); // Convert to grams for backend
    const ratio = grams / 100;
    const foodData = {
      food_id: selectedFood.food_id,
      name: selectedFood.name,
      grams: grams, // Always send grams to backend
      calories: selectedFood.calories_per_100g * ratio,
      protein: selectedFood.protein_per_100g * ratio,
      carbs: selectedFood.carbs_per_100g * ratio,
      fats: selectedFood.fats_per_100g * ratio,
      // Fiber (calculated from per_100g value if available)
      fiber: selectedFood.fiber_per_100g ? selectedFood.fiber_per_100g * ratio : 0,
      // Micronutrients (calculated from per_100g values if available)
      sodium: selectedFood.sodium_per_100g ? selectedFood.sodium_per_100g * ratio : null,
      potassium: selectedFood.potassium_per_100g ? selectedFood.potassium_per_100g * ratio : null,
      calcium: selectedFood.calcium_per_100g ? selectedFood.calcium_per_100g * ratio : null,
      iron: selectedFood.iron_per_100g ? selectedFood.iron_per_100g * ratio : null,
      magnesium: selectedFood.magnesium_per_100g ? selectedFood.magnesium_per_100g * ratio : null,
      vitamin_c: selectedFood.vitamin_c_per_100g ? selectedFood.vitamin_c_per_100g * ratio : null,
      vitamin_d: selectedFood.vitamin_d_per_100g ? selectedFood.vitamin_d_per_100g * ratio : null,
      vitamin_b12: selectedFood.vitamin_b12_per_100g ? selectedFood.vitamin_b12_per_100g * ratio : null,
      source: 'quick_lookup'  // Mark as quick lookup for rate limiting
    };

    onAddFood(foodData);
    onClose();
    setSelectedFood(null);
    setAmount(unitsSystem === 'imperial' ? 3.5 : 100); // Reset to default
    setSearchQuery('');
    setLimitError(null);
  };

  if (!isOpen) return null;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="heading-3">Add Food to {mealType}</h2>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>

        <div className="modal-body">
          {/* Search section - pinned at top, never scrolls */}
          <div className="search-section-fixed">
            <input
              type="text"
              placeholder="Search foods... (e.g., chicken breast, rice)"
              value={searchQuery}
              onChange={handleSearch}
              className="food-search-input"
              autoFocus
            />
            {!searchQuery && foods.length === 0 && !loading && (
              <p style={{ 
                fontSize: '12px', 
                color: 'var(--text-secondary, #6b7280)', 
                margin: '8px 0 0 0',
                textAlign: 'center'
              }}>
                Example: 100g rice + 120g chicken
              </p>
            )}
          </div>

          {/* Limit error message - fixed position, doesn't push content */}
          {limitError && (
            <div style={{
              background: '#fef2f2',
              border: '1px solid #fecaca',
              borderRadius: '8px',
              padding: '12px 16px',
              margin: '8px 0',
              display: 'flex',
              alignItems: 'center',
              gap: '10px'
            }}>
              <span style={{ fontSize: '16px' }}>⚠️</span>
              <p style={{ fontSize: '13px', color: '#991b1b', margin: 0 }}>
                {limitError}
              </p>
            </div>
          )}

          {/* Results container - fixed height scroll region */}
          <div className="food-results-container">
            {/* Loading overlay - absolute positioned, doesn't shift layout */}
            {loading && (
              <div className="loading-overlay">
                <span>Searching...</span>
              </div>
            )}

            <div className="food-list">
              {foods.map((food) => {
                const warnings = getAllergenWarnings(food);
                return (
                  <div
                    key={food.food_id}
                    className={`food-item ${selectedFood?.food_id === food.food_id ? 'selected' : ''}`}
                    onClick={() => {
                      setSelectedFood(food);
                      // Reset amount input to default when selecting new food
                      const defaultVal = unitsSystem === 'imperial' ? '3.5' : '100';
                      setAmountInput(defaultVal);
                      setAmount(parseFloat(defaultVal));
                    }}
                  >
                    <div className="food-item-name" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      {food.name}
                      {warnings.length > 0 && (
                        <span 
                          title={`Contains: ${warnings.map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(', ')}`}
                          style={{ fontSize: '12px', cursor: 'help' }}
                        >
                          ⚠️
                        </span>
                      )}
                    </div>
                    <div className="food-item-macros">
                      <span>{food.calories_per_100g} cal</span>
                      <span>P: {food.protein_per_100g}g</span>
                      <span>C: {food.carbs_per_100g}g</span>
                      <span>F: {food.fats_per_100g}g</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {selectedFood && (
            <div className="grams-selector">
              <label>Amount ({getUnit()})</label>
              <input
                type="number"
                value={amountInput}
                onChange={(e) => {
                  let val = e.target.value;
                  // Remove leading zeros (but keep single 0 or decimal like 0.5)
                  if (val.length > 1 && val.startsWith('0') && val[1] !== '.') {
                    val = val.replace(/^0+/, '');
                  }
                  setAmountInput(val);
                  // Update numeric amount only when valid
                  const numVal = parseFloat(val);
                  if (!isNaN(numVal) && numVal > 0) {
                    setAmount(numVal);
                  } else if (val === '' || val === '0') {
                    setAmount(0);
                  }
                }}
                onFocus={() => {
                  // Auto-clear if value is "0"
                  if (amountInput === '0') {
                    setAmountInput('');
                  }
                }}
                min="0.1"
                step={unitsSystem === 'imperial' ? '0.1' : '1'}
                className="grams-input"
              />
              {amount <= 0 && (
                <p style={{ 
                  fontSize: '12px', 
                  color: 'var(--error-color, #ef4444)', 
                  margin: '4px 0 0 0' 
                }}>
                  Please enter amount greater than 0
                </p>
              )}
              {amount > 0 && (
                <div className="calculated-macros">
                  <span>{Math.round(selectedFood.calories_per_100g * getGrams() / 100)} cal</span>
                  <span>P: {Math.round(selectedFood.protein_per_100g * getGrams() / 100)}g</span>
                  <span>C: {Math.round(selectedFood.carbs_per_100g * getGrams() / 100)}g</span>
                  <span>F: {Math.round(selectedFood.fats_per_100g * getGrams() / 100)}g</span>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button
            className="btn-primary"
            onClick={handleAddFood}
            disabled={!selectedFood || amount <= 0}
          >
            Add to {mealType}
          </button>
        </div>
      </div>
    </div>
  );
}