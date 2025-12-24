import React, { useState, useEffect } from 'react';
import './FoodSearchModal.css';

const API_URL = process.env.REACT_APP_BACKEND_URL || '';

// Unit conversion helpers (same as App.js)
const gToOz = (g) => g / 28.349523125;
const ozToG = (oz) => oz * 28.349523125;

export function FoodSearchModal({ isOpen, onClose, onAddFood, mealType, token, unitsSystem = 'metric' }) {
  const [searchQuery, setSearchQuery] = useState('');
  const [foods, setFoods] = useState([]);
  const [selectedFood, setSelectedFood] = useState(null);
  const [amount, setAmount] = useState(unitsSystem === 'imperial' ? 3.5 : 100); // oz or grams
  const [loading, setLoading] = useState(false);

  // Get grams for calculation (always convert to grams)
  const getGrams = () => unitsSystem === 'imperial' ? ozToG(amount) : amount;
  const getUnit = () => unitsSystem === 'imperial' ? 'oz' : 'g';
  const getPerServingLabel = () => unitsSystem === 'imperial' ? 'Per 3.5oz' : 'Per 100g';

  useEffect(() => {
    if (isOpen) {
      searchFoods('');
    }
  }, [isOpen]);

  const searchFoods = async (query) => {
    setLoading(true);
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
      }
    } catch (err) {
      console.error('Error searching foods:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleSearch = (e) => {
    const query = e.target.value;
    setSearchQuery(query);
    searchFoods(query);
  };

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
      fats: selectedFood.fats_per_100g * ratio
    };

    onAddFood(foodData);
    onClose();
    setSelectedFood(null);
    setAmount(unitsSystem === 'imperial' ? 3.5 : 100); // Reset to default
    setSearchQuery('');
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
          <div className="search-section">
            <input
              type="text"
              placeholder="Search foods... (e.g., chicken breast, rice)"
              value={searchQuery}
              onChange={handleSearch}
              className="food-search-input"
              autoFocus
            />
            {!searchQuery && foods.length === 0 && (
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

          {loading && <div className="loading-spinner">Searching...</div>}

          <div className="food-list">
            {foods.map((food) => (
              <div
                key={food.food_id}
                className={`food-item ${selectedFood?.food_id === food.food_id ? 'selected' : ''}`}
                onClick={() => setSelectedFood(food)}
              >
                <div className="food-item-name">{food.name}</div>
                <div className="food-item-macros">
                  <span>{food.calories_per_100g} cal</span>
                  <span>P: {food.protein_per_100g}g</span>
                  <span>C: {food.carbs_per_100g}g</span>
                  <span>F: {food.fats_per_100g}g</span>
                </div>
              </div>
            ))}
          </div>

          {selectedFood && (
            <div className="grams-selector">
              <label>Amount ({getUnit()})</label>
              <input
                type="number"
                value={amount}
                onChange={(e) => setAmount(parseFloat(e.target.value) || 0)}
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