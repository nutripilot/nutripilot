#!/usr/bin/env python3
"""
Debug script to check meal plan generation issue
"""

import requests
import json

BASE_URL = "https://healthcare-portal-19.preview.emergentagent.com/api"
TEST_USER_EMAIL = "sarah.johnson@example.com"
TEST_USER_PASSWORD = "SecurePass123!"

def get_auth_token():
    """Get authentication token"""
    login_data = {
        "email": TEST_USER_EMAIL,
        "password": TEST_USER_PASSWORD
    }
    
    response = requests.post(f"{BASE_URL}/auth/login", json=login_data)
    if response.status_code == 200:
        return response.json()["token"]
    return None

def test_meal_plan_generation():
    """Test meal plan generation with detailed error handling"""
    token = get_auth_token()
    if not token:
        print("❌ Failed to get auth token")
        return
    
    print("✅ Got auth token")
    
    # Try to generate meal plan for a different date to avoid existing plan
    meal_plan_data = {
        "date": "2025-12-11",
        "regenerate": True  # Force regeneration
    }
    
    headers = {"Authorization": f"Bearer {token}"}
    
    print("🔄 Attempting to generate meal plan...")
    response = requests.post(f"{BASE_URL}/meal-plans/generate", json=meal_plan_data, headers=headers)
    
    print(f"Status Code: {response.status_code}")
    print(f"Response: {response.text}")
    
    if response.status_code != 200:
        print("❌ Meal plan generation failed")
        
        # Check if it's an AI integration issue
        if "Failed to generate meal plan" in response.text:
            print("🤖 This appears to be an AI integration issue")
        elif "ObjectId" in response.text:
            print("🗄️ This appears to be a MongoDB ObjectId serialization issue")
    else:
        print("✅ Meal plan generation successful")
        data = response.json()
        print(f"Generated meal plan ID: {data.get('meal_plan_id')}")

if __name__ == "__main__":
    test_meal_plan_generation()