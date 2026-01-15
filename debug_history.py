#!/usr/bin/env python3
"""
Debug script to check meal history endpoint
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

def test_meal_history():
    """Test meal history endpoint"""
    token = get_auth_token()
    if not token:
        print("❌ Failed to get auth token")
        return
    
    print("✅ Got auth token")
    
    headers = {"Authorization": f"Bearer {token}"}
    
    # Test different variations of the history endpoint
    endpoints = [
        "/meal-plans/history",
        "/meal-plans/history?limit=30",
        "/meal-plans/history?limit=10"
    ]
    
    for endpoint in endpoints:
        print(f"\n🔄 Testing endpoint: {endpoint}")
        response = requests.get(f"{BASE_URL}{endpoint}", headers=headers)
        print(f"Status Code: {response.status_code}")
        print(f"Response: {response.text}")

if __name__ == "__main__":
    test_meal_history()