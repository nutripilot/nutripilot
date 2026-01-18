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
      {food.is_user_custom && (
        <span style={{
          fontSize: '10px',
          padding: '2px 6px',
          background: 'var(--brand-light, #e0e7ff)',
          color: 'var(--brand-primary, #4f46e5)',
          borderRadius: '4px',
          fontWeight: '600'
        }}>Custom</span>
      )}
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
      <span>Fi: {food.fiber_per_100g ? Math.round(food.fiber_per_100g * 10) / 10 : 0}g</span>
    </div>
  </div>
));

// Create Custom Food Form Component
const CreateCustomFoodForm = ({ initialName, onSave, onCancel, saving }) => {
  const [name, setName] = useState(initialName || '');
  const [brand, setBrand] = useState('');
  const [calories, setCalories] = useState('');
  const [protein, setProtein] = useState('');
  const [carbs, setCarbs] = useState('');
  const [fat, setFat] = useState('');
  const [fiber, setFiber] = useState('');
  const [sugar, setSugar] = useState('');
  
  const isValid = name.trim() && calories && !isNaN(parseFloat(calories));
  
  const handleSubmit = (e) => {
    e.preventDefault();
    if (!isValid) return;
    
    onSave({
      name: name.trim(),
      brand: brand.trim(),
      calories_per_100g: parseFloat(calories) || 0,
      protein_per_100g: parseFloat(protein) || 0,
      carbs_per_100g: parseFloat(carbs) || 0,
      fats_per_100g: parseFloat(fat) || 0,
      fiber_per_100g: parseFloat(fiber) || 0,
      sugar_per_100g: sugar.trim() !== '' ? parseFloat(sugar) : null  // NULL if empty
    });
  };
  
  return (
    <div className="create-custom-food-form">
      <div className="form-header">
        <h3 style={{ margin: 0, fontSize: '16px' }}>Create Custom Food</h3>
        <p style={{ margin: '4px 0 0', fontSize: '12px', color: 'var(--text-secondary)' }}>
          Values per 100g
        </p>
      </div>
      
      {/* Scrollable form fields container for iOS */}
      <div className="form-scroll-container">
        <form id="create-food-form" onSubmit={handleSubmit}>
          <div className="form-row">
            <label>Name *</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Food name"
              required
              autoFocus
            />
          </div>
          
          <div className="form-row">
            <label>Brand (optional)</label>
            <input
              type="text"
              value={brand}
              onChange={(e) => setBrand(e.target.value)}
              placeholder="Brand name"
            />
          </div>
          
          <div className="form-grid">
            <div className="form-row">
              <label>Calories *</label>
              <input
                type="number"
                value={calories}
                onChange={(e) => setCalories(e.target.value)}
                placeholder="0"
                min="0"
                step="1"
                required
              />
            </div>
            <div className="form-row">
              <label>Protein (g)</label>
              <input
                type="number"
                value={protein}
                onChange={(e) => setProtein(e.target.value)}
                placeholder="0"
                min="0"
                step="0.1"
              />
            </div>
            <div className="form-row">
              <label>Carbs (g)</label>
              <input
                type="number"
                value={carbs}
                onChange={(e) => setCarbs(e.target.value)}
                placeholder="0"
                min="0"
                step="0.1"
              />
            </div>
            <div className="form-row">
              <label>Fat (g)</label>
              <input
                type="number"
                value={fat}
                onChange={(e) => setFat(e.target.value)}
                placeholder="0"
                min="0"
                step="0.1"
              />
            </div>
            <div className="form-row">
              <label>Fiber (g)</label>
              <input
                type="number"
                value={fiber}
                onChange={(e) => setFiber(e.target.value)}
                placeholder="0"
                min="0"
                step="0.1"
              />
            </div>
            <div className="form-row">
              <label>Sugars (g)</label>
              <input
                type="number"
                value={sugar}
                onChange={(e) => setSugar(e.target.value)}
                placeholder="—"
                min="0"
                step="0.1"
              />
            </div>
          </div>
        </form>
      </div>
      
      {/* Fixed action buttons outside scroll container */}
      <div className="form-actions">
        <button type="button" className="btn-secondary btn-small" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
        <button type="submit" form="create-food-form" className="btn-primary btn-small" disabled={!isValid || saving}>
          {saving ? 'Saving...' : 'Create & Select'}
        </button>
      </div>
    </div>
  );
};

export function FoodSearchModal({ isOpen, onClose, onAddFood, mealType, token, unitsSystem = 'metric', userAllergies = [], onLimitReached = null }) {
  const [searchQuery, setSearchQuery] = useState('');
  const [foods, setFoods] = useState([]);
  const [selectedFood, setSelectedFood] = useState(null);
  const [amount, setAmount] = useState(unitsSystem === 'imperial' ? 3.5 : 100);
  const [amountInput, setAmountInput] = useState(unitsSystem === 'imperial' ? '3.5' : '100');
  const [loading, setLoading] = useState(false);
  const [limitError, setLimitError] = useState(null);
  
  // Create custom food state
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [savingCustomFood, setSavingCustomFood] = useState(false);
  const [createSuccess, setCreateSuccess] = useState(null);

  // Helper to check allergen warnings
  const getAllergenWarnings = (food) => {
    if (!userAllergies.length) return [];
    const normalizedUserAllergies = userAllergies.map(a => a.toLowerCase().trim());
    
    if (food.allergens && food.allergens.length > 0) {
      const normalizedFoodAllergens = food.allergens.map(a => a.toLowerCase().trim());
      return normalizedUserAllergies.filter(a => normalizedFoodAllergens.includes(a));
    }
    const foodAllergens = getFoodAllergens(food.name);
    const normalizedFoodAllergens = foodAllergens.map(a => a.toLowerCase().trim());
    return normalizedUserAllergies.filter(a => normalizedFoodAllergens.includes(a));
  };

  const getGrams = () => unitsSystem === 'imperial' ? ozToG(amount) : amount;
  const getUnit = () => unitsSystem === 'imperial' ? 'oz' : 'g';

  useEffect(() => {
    if (isOpen) {
      searchFoods('');
      setShowCreateForm(false);
      setCreateSuccess(null);
    }
  }, [isOpen]);

  const parseApiError = async (response) => {
    const raw = await response.text();
    let errorData = null;
    try {
      errorData = JSON.parse(raw);
    } catch {}
    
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
  
  const isFreePlanLimit = (code) => {
    return code === 'FREE_LOOKUP_LIMIT' || code === 'FREE_QUICKADD_LIMIT';
  };

  const searchFoods = async (query) => {
    setLoading(true);
    setLimitError(null);
    setShowCreateForm(false);
    setCreateSuccess(null);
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
        const { message, code } = await parseApiError(response);
        setLimitError(message);
        setFoods([]);
        
        if (isFreePlanLimit(code) && onLimitReached) {
          onLimitReached(code);
        }
      }
    } catch (err) {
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

  const handleSelectFood = useCallback((food) => {
    setSelectedFood(food);
    setShowCreateForm(false);
    const defaultVal = unitsSystem === 'imperial' ? '3.5' : '100';
    setAmountInput(defaultVal);
    setAmount(parseFloat(defaultVal));
  }, [unitsSystem]);

  const handleCreateCustomFood = async (foodData) => {
    setSavingCustomFood(true);
    setCreateSuccess(null);
    
    try {
      const response = await fetch(`${API_URL}/api/user-custom-foods`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          name: foodData.name,
          barcode: '',
          serving_unit: 'g',
          calories_per_100g: foodData.calories_per_100g,
          protein_per_100g: foodData.protein_per_100g,
          carbs_per_100g: foodData.carbs_per_100g,
          fats_per_100g: foodData.fats_per_100g,
          fiber_per_100g: foodData.fiber_per_100g,
          sugar_per_100g: foodData.sugar_per_100g,  // NULL if not provided
          sodium_per_100g: 0,
          allergens: []
        })
      });
      
      if (response.ok) {
        const newFood = await response.json();
        
        // Dev-only log
        if (process.env.NODE_ENV !== 'production') {
          console.log('[CustomFood] Created:', { food_id: newFood.food_id, name: newFood.name, has_sugar: newFood.sugar_per_100g != null });
        }
        
        // Create food object for selection
        const createdFood = {
          food_id: newFood.food_id,
          name: newFood.name,
          calories_per_100g: newFood.calories_per_100g,
          protein_per_100g: newFood.protein_per_100g,
          carbs_per_100g: newFood.carbs_per_100g,
          fats_per_100g: newFood.fats_per_100g,
          fiber_per_100g: newFood.fiber_per_100g || 0,
          sugar_per_100g: newFood.sugar_per_100g,  // May be null
          sodium_per_100g: 0,
          is_user_custom: true,
          custom_label: 'Custom (you)'
        };
        
        // Add to foods list and select it
        setFoods(prev => [createdFood, ...prev]);
        setSelectedFood(createdFood);
        setShowCreateForm(false);
        setCreateSuccess(`"${newFood.name}" created!`);
        
        // Clear success message after 3 seconds
        setTimeout(() => setCreateSuccess(null), 3000);
      } else {
        const { message } = await parseApiError(response);
        setLimitError(message);
      }
    } catch (err) {
      setLimitError('Failed to create custom food. Please try again.');
    } finally {
      setSavingCustomFood(false);
    }
  };

  const handleAddFood = () => {
    if (!selectedFood) return;

    const grams = getGrams();
    const ratio = grams / 100;
    const foodData = {
      food_id: selectedFood.food_id,
      name: selectedFood.name,
      grams: grams,
      calories: selectedFood.calories_per_100g * ratio,
      protein: selectedFood.protein_per_100g * ratio,
      carbs: selectedFood.carbs_per_100g * ratio,
      fats: selectedFood.fats_per_100g * ratio,
      fiber: selectedFood.fiber_per_100g ? selectedFood.fiber_per_100g * ratio : 0,
      // Sugar: NULL if not present (never auto-fill 0)
      sugar: selectedFood.sugar_per_100g != null ? selectedFood.sugar_per_100g * ratio : null,
      sodium: selectedFood.sodium_per_100g ? selectedFood.sodium_per_100g * ratio : null,
      potassium: selectedFood.potassium_per_100g ? selectedFood.potassium_per_100g * ratio : null,
      calcium: selectedFood.calcium_per_100g ? selectedFood.calcium_per_100g * ratio : null,
      iron: selectedFood.iron_per_100g ? selectedFood.iron_per_100g * ratio : null,
      magnesium: selectedFood.magnesium_per_100g ? selectedFood.magnesium_per_100g * ratio : null,
      vitamin_c: selectedFood.vitamin_c_per_100g ? selectedFood.vitamin_c_per_100g * ratio : null,
      vitamin_d: selectedFood.vitamin_d_per_100g ? selectedFood.vitamin_d_per_100g * ratio : null,
      vitamin_b12: selectedFood.vitamin_b12_per_100g ? selectedFood.vitamin_b12_per_100g * ratio : null,
      source: selectedFood.is_user_custom ? 'user_custom' : 'quick_lookup'
    };

    onAddFood(foodData);
    onClose();
    setSelectedFood(null);
    setAmount(unitsSystem === 'imperial' ? 3.5 : 100);
    setSearchQuery('');
    setLimitError(null);
    setShowCreateForm(false);
    setCreateSuccess(null);
  };

  if (!isOpen) return null;

  const showNoResults = !loading && searchQuery.trim() && foods.length === 0 && !limitError;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="heading-3">Add Food to {mealType}</h2>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>

        <div className="modal-body">
          {/* Search section */}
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

          {/* Success message */}
          {createSuccess && (
            <div style={{
              background: '#ecfdf5',
              border: '1px solid #a7f3d0',
              borderRadius: '8px',
              padding: '10px 14px',
              margin: '8px 0',
              display: 'flex',
              alignItems: 'center',
              gap: '8px'
            }}>
              <span style={{ fontSize: '14px' }}>✓</span>
              <p style={{ fontSize: '13px', color: '#065f46', margin: 0 }}>
                {createSuccess}
              </p>
            </div>
          )}

          {/* Limit error message */}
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

          {/* Create Custom Food Form */}
          {showCreateForm && (
            <CreateCustomFoodForm
              initialName={searchQuery}
              onSave={handleCreateCustomFood}
              onCancel={() => setShowCreateForm(false)}
              saving={savingCustomFood}
            />
          )}

          {/* No results - show create option */}
          {showNoResults && !showCreateForm && (
            <div style={{
              textAlign: 'center',
              padding: '20px',
              background: 'var(--bg-secondary, #f9fafb)',
              borderRadius: '8px',
              margin: '8px 0'
            }}>
              <p style={{ fontSize: '14px', color: 'var(--text-secondary)', margin: '0 0 12px' }}>
                No foods found for "{searchQuery}"
              </p>
              <button
                className="btn-primary btn-small"
                onClick={() => setShowCreateForm(true)}
                style={{ 
                  background: 'linear-gradient(135deg, #6366f1 0%, #4338ca 100%)',
                  border: 'none'
                }}
              >
                + Create "{searchQuery}" as custom food
              </button>
            </div>
          )}

          {/* Results container */}
          {!showCreateForm && (
            <div className="food-results-container">
              {loading && (
                <div className="loading-overlay">
                  <span>Searching...</span>
                </div>
              )}

              <div className="food-list">
                {foods.map((food) => {
                  const warnings = getAllergenWarnings(food);
                  return (
                    <FoodItem
                      key={food.food_id}
                      food={food}
                      isSelected={selectedFood?.food_id === food.food_id}
                      onSelect={() => handleSelectFood(food)}
                      warnings={warnings}
                    />
                  );
                })}
              </div>
            </div>
          )}

          {selectedFood && !showCreateForm && (
            <div className="grams-selector">
              <label>Amount ({getUnit()})</label>
              <input
                type="number"
                value={amountInput}
                onChange={(e) => {
                  let val = e.target.value;
                  if (val.length > 1 && val.startsWith('0') && val[1] !== '.') {
                    val = val.replace(/^0+/, '');
                  }
                  setAmountInput(val);
                  const numVal = parseFloat(val);
                  if (!isNaN(numVal) && numVal > 0) {
                    setAmount(numVal);
                  } else if (val === '' || val === '0') {
                    setAmount(0);
                  }
                }}
                onFocus={() => {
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
                  <span>Fi: {selectedFood.fiber_per_100g ? Math.round(selectedFood.fiber_per_100g * getGrams() / 100 * 10) / 10 : 0}g</span>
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
            disabled={!selectedFood || amount <= 0 || showCreateForm}
          >
            Add to {mealType}
          </button>
        </div>
      </div>
    </div>
  );
}