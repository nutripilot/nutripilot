#!/usr/bin/env python3
"""
Test password reset with extracted token from logs
"""

import requests
import json

# Configuration
BASE_URL = "https://healthcare-portal-19.preview.emergentagent.com/api"
TEST_EMAIL = "test@test.com"
TEST_NEW_PASSWORD = "NewTestPass123"

# Token extracted from logs
RESET_TOKEN = "qncRwqsZEoBxYs9X8voqBfehsHy5esOavHLwQMVX5wk"

def test_reset_with_token():
    """Test password reset with the token from logs"""
    
    reset_data = {
        "email": TEST_EMAIL,
        "token": RESET_TOKEN,
        "new_password": TEST_NEW_PASSWORD
    }
    
    print(f"Testing password reset with token: {RESET_TOKEN[:20]}...")
    
    try:
        response = requests.post(f"{BASE_URL}/auth/reset-password", json=reset_data, timeout=30)
        
        print(f"Status Code: {response.status_code}")
        print(f"Response: {response.json()}")
        
        if response.status_code == 200:
            print("✅ Password reset successful!")
            
            # Test login with new password
            login_data = {
                "email": TEST_EMAIL,
                "password": TEST_NEW_PASSWORD
            }
            
            login_response = requests.post(f"{BASE_URL}/auth/login", json=login_data, timeout=30)
            print(f"Login Status: {login_response.status_code}")
            
            if login_response.status_code == 200:
                print("✅ Login with new password successful!")
                return True
            else:
                print(f"❌ Login failed: {login_response.json()}")
                return False
        else:
            print(f"❌ Password reset failed: {response.json()}")
            return False
            
    except Exception as e:
        print(f"❌ Error: {e}")
        return False

if __name__ == "__main__":
    test_reset_with_token()