#!/usr/bin/env python3
"""
Test script for the Auto-Generate Meals Based on Calories Remaining feature
"""

import requests
import json
import sys

API_URL = "http://localhost:8001"

def test_generate_meals_feature():
    """Test the new generate meals feature"""
    
    print("🧪 Testing Auto-Generate Meals Based on Calories Remaining feature...")
    
    # Test 1: Register a test user
    print("\n1. Registering test user...")
    register_data = {
        "email": "test@example.com",
        "password": "testpass123",
        "name": "Test User"
    }
    
    try:
        response = requests.post(f"{API_URL}/api/auth/register", json=register_data)
        if response.status_code == 200:
            data = response.json()
            token = data["token"]
            print("✅ User registered successfully")
        else:
            # User might already exist, try login
            print("⚠️  User might exist, trying login...")
            login_data = {
                "email": "test@example.com",
                "password": "testpass123"
            }
            response = requests.post(f"{API_URL}/api/auth/login", json=login_data)
            if response.status_code == 200:
                data = response.json()
                token = data["token"]
                print("✅ User logged in successfully")
            else:
                print(f"❌ Failed to login: {response.text}")
                return False
    except Exception as e:
        print(f"❌ Error during auth: {e}")
        return False
    
    headers = {"Authorization": f"Bearer {token}"}
    
    # Test 2: Set up user profile
    print("\n2. Setting up user profile...")
    profile_data = {
        "weight": 70.0,
        "height": 175.0,
        "age": 30,
        "gender": "male",
        "goal": "maintain",
        "activity_level": "moderate",
        "diet_type": "regular",
        "foods_to_avoid": [],
        "allergens": [],
        "cuisine_preferences": ["varied"]
    }
    
    try:
        response = requests.post(f"{API_URL}/api/profile", json=profile_data, headers=headers)
        if response.status_code == 200:
            print("✅ Profile set up successfully")
            profile_response = response.json()
            calorie_target = profile_response.get("calorie_target", 2000)
            print(f"   Daily calorie target: {calorie_target} cal")
        else:
            print(f"❌ Failed to set up profile: {response.text}")
            return False
    except Exception as e:
        print(f"❌ Error setting up profile: {e}")
        return False
    
    # Test 3: Add some diary entries to simulate consumed calories
    print("\n3. Adding some diary entries...")
    test_date = "2024-01-15"
    
    # Add a breakfast entry
    diary_entry = {
        "date": test_date,
        "meal_type": "breakfast",
        "food_id": None,
        "custom_food_name": "Oatmeal with banana",
        "grams": 200,
        "calories": 300,
        "protein": 10,
        "carbs": 50,
        "fats": 5,
        "source": "manual"
    }
    
    try:
        response = requests.post(f"{API_URL}/api/diary/entry", json=diary_entry, headers=headers)
        if response.status_code == 200:
            print("✅ Added breakfast entry (300 cal)")
        else:
            print(f"⚠️  Could not add diary entry: {response.text}")
    except Exception as e:
        print(f"⚠️  Error adding diary entry: {e}")
    
    # Test 4: Test the generate meals endpoint
    print("\n4. Testing generate meals for remaining calories...")
    
    try:
        response = requests.post(f"{API_URL}/api/meals/generate-for-remaining?date={test_date}", headers=headers)
        if response.status_code == 200:
            data = response.json()
            print("✅ Generate meals endpoint working!")
            print(f"   Calories remaining: {data.get('calories_remaining', 'N/A')} cal")
            print(f"   Calories consumed: {data.get('calories_consumed', 'N/A')} cal")
            print(f"   Daily target: {data.get('daily_target', 'N/A')} cal")
            print(f"   Generated meals: {len(data.get('meals', []))} meals")
            
            # Show generated meals
            for i, meal in enumerate(data.get('meals', []), 1):
                print(f"   Meal {i}: {meal.get('name', 'Unknown')} ({meal.get('totals', {}).get('calories', 0)} cal)")
                for food in meal.get('foods', []):
                    print(f"     - {food.get('name', 'Unknown')}: {food.get('grams', 0)}g")
            
            # Test 5: Test adding generated meals to diary
            print("\n5. Testing add generated meals to diary...")
            add_meals_data = {
                "date": test_date,
                "meals": data.get('meals', [])
            }
            
            response = requests.post(f"{API_URL}/api/diary/add-generated-meals", json=add_meals_data, headers=headers)
            if response.status_code == 200:
                add_response = response.json()
                print("✅ Add generated meals endpoint working!")
                print(f"   Added {len(add_response.get('entries', []))} food items to diary")
            else:
                print(f"❌ Failed to add generated meals: {response.text}")
                return False
                
        else:
            print(f"❌ Failed to generate meals: {response.text}")
            return False
            
    except Exception as e:
        print(f"❌ Error testing generate meals: {e}")
        return False
    
    print("\n🎉 All tests passed! The Auto-Generate Meals feature is working correctly.")
    return True

if __name__ == "__main__":
    success = test_generate_meals_feature()
    sys.exit(0 if success else 1)