#!/usr/bin/env python3
"""
Test that old password no longer works after reset
"""

import requests
import json

# Configuration
BASE_URL = "https://pro-client-dashboard.preview.emergentagent.com/api"
TEST_EMAIL = "test@test.com"
OLD_PASSWORD = "password123"

def test_old_password():
    """Test that old password no longer works"""
    
    login_data = {
        "email": TEST_EMAIL,
        "password": OLD_PASSWORD
    }
    
    print(f"Testing login with old password...")
    
    try:
        response = requests.post(f"{BASE_URL}/auth/login", json=login_data, timeout=30)
        
        print(f"Status Code: {response.status_code}")
        print(f"Response: {response.json()}")
        
        if response.status_code == 401:
            print("✅ Old password correctly rejected!")
            return True
        else:
            print(f"❌ Old password should be rejected but got: {response.status_code}")
            return False
            
    except Exception as e:
        print(f"❌ Error: {e}")
        return False

if __name__ == "__main__":
    test_old_password()