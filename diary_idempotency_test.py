#!/usr/bin/env python3
"""
Diary Entry Idempotency Test Suite for Nutripilot
Tests the "Add to Diary" double-submit prevention feature
"""

import requests
import json
import sys
import uuid
import time
from datetime import datetime
from typing import Dict, Any

# Configuration from frontend/.env
BASE_URL = "https://pro-client-dashboard.preview.emergentagent.com/api"
TEST_USER_EMAIL = "test@test.com"
TEST_USER_PASSWORD = "password"

class DiaryIdempotencyTester:
    def __init__(self):
        self.base_url = BASE_URL
        self.token = None
        self.user_id = None
        self.test_results = []
        
    def log_test(self, test_name: str, success: bool, details: str = ""):
        """Log test results"""
        status = "✅ PASS" if success else "❌ FAIL"
        self.test_results.append({
            "test": test_name,
            "status": status,
            "success": success,
            "details": details
        })
        print(f"{status}: {test_name}")
        if details:
            print(f"   Details: {details}")
    
    def make_request(self, method: str, endpoint: str, data: Dict = None, headers: Dict = None) -> tuple:
        """Make HTTP request and return response and success status"""
        url = f"{self.base_url}{endpoint}"
        
        default_headers = {"Content-Type": "application/json"}
        if headers:
            default_headers.update(headers)
        
        try:
            if method.upper() == "GET":
                response = requests.get(url, headers=default_headers, timeout=30)
            elif method.upper() == "POST":
                response = requests.post(url, json=data, headers=default_headers, timeout=30)
            elif method.upper() == "DELETE":
                response = requests.delete(url, headers=default_headers, timeout=30)
            elif method.upper() == "PUT":
                response = requests.put(url, json=data, headers=default_headers, timeout=30)
            else:
                return None, False, "Unsupported HTTP method"
            
            return response, True, ""
        except requests.exceptions.RequestException as e:
            return None, False, str(e)
    
    def login(self):
        """Login with test credentials"""
        login_data = {
            "email": TEST_USER_EMAIL,
            "password": TEST_USER_PASSWORD
        }
        
        response, success, error = self.make_request("POST", "/auth/login", login_data)
        
        if not success:
            print(f"❌ Login failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if "token" in data and "user" in data:
                self.token = data["token"]
                self.user_id = data["user"]["user_id"]
                print(f"✅ Login successful for user: {data['user']['name']}")
                return True
            else:
                print(f"❌ Login response missing token or user data: {data}")
                return False
        else:
            print(f"❌ Login failed with status code: {response.status_code}, Response: {response.text}")
            return False
    
    def test_idempotency_key_dedupe(self):
        """Test 1: Idempotency Key Test - Same key should return same entry"""
        if not self.token:
            self.log_test("Idempotency Key Test", False, "No authentication token available")
            return False
        
        # Generate a unique idempotency key
        idempotency_key = str(uuid.uuid4())
        today = datetime.now().strftime("%Y-%m-%d")
        
        # Create the same entry payload
        entry_data = {
            "date": today,
            "meal_type": "snack",
            "custom_food_name": "Test Food Idempotency",
            "grams": 100,
            "calories": 50,
            "protein": 1,
            "carbs": 10,
            "fats": 0.5,
            "idempotency_key": idempotency_key,
            "client_ts": datetime.now().isoformat()
        }
        
        headers = {"Authorization": f"Bearer {self.token}"}
        
        # Make 3 requests with the SAME idempotency key
        responses = []
        entry_ids = []
        
        for i in range(3):
            response, success, error = self.make_request("POST", "/diary/entry", entry_data, headers)
            
            if not success:
                self.log_test("Idempotency Key Test", False, f"Request {i+1} failed: {error}")
                return False
            
            if response.status_code != 200:
                self.log_test("Idempotency Key Test", False, f"Request {i+1} failed with status: {response.status_code}")
                return False
            
            data = response.json()
            responses.append(data)
            
            if "entry_id" not in data:
                self.log_test("Idempotency Key Test", False, f"Request {i+1} missing entry_id: {data}")
                return False
            
            entry_ids.append(data["entry_id"])
        
        # All 3 requests should return the SAME entry_id
        if len(set(entry_ids)) == 1:
            self.log_test("Idempotency Key Test", True, f"All 3 requests returned same entry_id: {entry_ids[0]}")
            return True
        else:
            self.log_test("Idempotency Key Test", False, f"Different entry_ids returned: {entry_ids}")
            return False
    
    def test_fallback_dedupe_within_5_seconds(self):
        """Test 2: Fallback Dedupe Test - Same food within 5 seconds should return same entry"""
        if not self.token:
            self.log_test("Fallback Dedupe Test", False, "No authentication token available")
            return False
        
        today = datetime.now().strftime("%Y-%m-%d")
        
        # Create entry WITHOUT idempotency_key (to test fallback dedupe)
        entry_data = {
            "date": today,
            "meal_type": "snack",
            "custom_food_name": "Test Food Fallback",
            "grams": 100,
            "calories": 50,
            "protein": 1,
            "carbs": 10,
            "fats": 0.5,
            "client_ts": datetime.now().isoformat()
        }
        
        headers = {"Authorization": f"Bearer {self.token}"}
        
        # Make 3 requests quickly (within 5 seconds) with SAME food data
        responses = []
        entry_ids = []
        
        for i in range(3):
            response, success, error = self.make_request("POST", "/diary/entry", entry_data, headers)
            
            if not success:
                self.log_test("Fallback Dedupe Test", False, f"Request {i+1} failed: {error}")
                return False
            
            if response.status_code != 200:
                self.log_test("Fallback Dedupe Test", False, f"Request {i+1} failed with status: {response.status_code}")
                return False
            
            data = response.json()
            responses.append(data)
            
            if "entry_id" not in data:
                self.log_test("Fallback Dedupe Test", False, f"Request {i+1} missing entry_id: {data}")
                return False
            
            entry_ids.append(data["entry_id"])
            
            # Small delay to ensure we're within the 5-second window
            time.sleep(0.5)
        
        # All 3 requests should return the SAME entry_id (fallback dedupe)
        if len(set(entry_ids)) == 1:
            self.log_test("Fallback Dedupe Test", True, f"All 3 requests returned same entry_id via fallback dedupe: {entry_ids[0]}")
            return True
        else:
            self.log_test("Fallback Dedupe Test", False, f"Different entry_ids returned: {entry_ids}")
            return False
    
    def test_different_idempotency_keys(self):
        """Test 3: Different Foods Test - Different idempotency keys should create separate entries"""
        if not self.token:
            self.log_test("Different Foods Test", False, "No authentication token available")
            return False
        
        today = datetime.now().strftime("%Y-%m-%d")
        headers = {"Authorization": f"Bearer {self.token}"}
        
        # Create 3 different entries with different idempotency keys
        entries = []
        entry_ids = []
        
        for i in range(3):
            entry_data = {
                "date": today,
                "meal_type": "snack",
                "custom_food_name": f"Test Food Different {i+1}",
                "grams": 100 + (i * 10),  # Different grams
                "calories": 50 + (i * 5),  # Different calories
                "protein": 1 + i,
                "carbs": 10 + i,
                "fats": 0.5 + (i * 0.1),
                "idempotency_key": str(uuid.uuid4()),  # DIFFERENT idempotency key
                "client_ts": datetime.now().isoformat()
            }
            
            response, success, error = self.make_request("POST", "/diary/entry", entry_data, headers)
            
            if not success:
                self.log_test("Different Foods Test", False, f"Request {i+1} failed: {error}")
                return False
            
            if response.status_code != 200:
                self.log_test("Different Foods Test", False, f"Request {i+1} failed with status: {response.status_code}")
                return False
            
            data = response.json()
            entries.append(data)
            
            if "entry_id" not in data:
                self.log_test("Different Foods Test", False, f"Request {i+1} missing entry_id: {data}")
                return False
            
            entry_ids.append(data["entry_id"])
        
        # All 3 requests should return DIFFERENT entry_ids
        if len(set(entry_ids)) == 3:
            self.log_test("Different Foods Test", True, f"All 3 requests created separate entries: {entry_ids}")
            return True
        else:
            self.log_test("Different Foods Test", False, f"Expected 3 unique entry_ids, got: {entry_ids}")
            return False
    
    def test_mixed_scenarios(self):
        """Test 4: Mixed Scenarios - Test combination of idempotency and fallback"""
        if not self.token:
            self.log_test("Mixed Scenarios Test", False, "No authentication token available")
            return False
        
        today = datetime.now().strftime("%Y-%m-%d")
        headers = {"Authorization": f"Bearer {self.token}"}
        
        # Scenario 1: First request with idempotency key
        idempotency_key = str(uuid.uuid4())
        entry_data_1 = {
            "date": today,
            "meal_type": "snack",
            "custom_food_name": "Test Food Mixed",
            "grams": 100,
            "calories": 50,
            "protein": 1,
            "carbs": 10,
            "fats": 0.5,
            "idempotency_key": idempotency_key,
            "client_ts": datetime.now().isoformat()
        }
        
        response1, success1, error1 = self.make_request("POST", "/diary/entry", entry_data_1, headers)
        
        if not success1 or response1.status_code != 200:
            self.log_test("Mixed Scenarios Test", False, f"First request failed: {error1}")
            return False
        
        data1 = response1.json()
        entry_id_1 = data1.get("entry_id")
        
        # Scenario 2: Second request with SAME idempotency key (should return same entry)
        response2, success2, error2 = self.make_request("POST", "/diary/entry", entry_data_1, headers)
        
        if not success2 or response2.status_code != 200:
            self.log_test("Mixed Scenarios Test", False, f"Second request failed: {error2}")
            return False
        
        data2 = response2.json()
        entry_id_2 = data2.get("entry_id")
        
        # Scenario 3: Third request without idempotency key but same food data (should use fallback dedupe)
        entry_data_3 = entry_data_1.copy()
        del entry_data_3["idempotency_key"]  # Remove idempotency key
        
        response3, success3, error3 = self.make_request("POST", "/diary/entry", entry_data_3, headers)
        
        if not success3 or response3.status_code != 200:
            self.log_test("Mixed Scenarios Test", False, f"Third request failed: {error3}")
            return False
        
        data3 = response3.json()
        entry_id_3 = data3.get("entry_id")
        
        # All should return the same entry_id
        if entry_id_1 == entry_id_2 == entry_id_3:
            self.log_test("Mixed Scenarios Test", True, f"All mixed scenarios returned same entry_id: {entry_id_1}")
            return True
        else:
            self.log_test("Mixed Scenarios Test", False, f"Entry IDs don't match: {entry_id_1}, {entry_id_2}, {entry_id_3}")
            return False
    
    def run_all_tests(self):
        """Run all idempotency tests"""
        print(f"🚀 Starting Diary Entry Idempotency Tests")
        print(f"📍 Base URL: {self.base_url}")
        print(f"👤 Test User: {TEST_USER_EMAIL}")
        print("=" * 60)
        
        # Login first
        if not self.login():
            print("❌ Cannot proceed without authentication")
            return 0, 1
        
        print()
        
        # Run tests
        tests = [
            self.test_idempotency_key_dedupe,
            self.test_fallback_dedupe_within_5_seconds,
            self.test_different_idempotency_keys,
            self.test_mixed_scenarios
        ]
        
        passed = 0
        failed = 0
        
        for test in tests:
            try:
                if test():
                    passed += 1
                else:
                    failed += 1
            except Exception as e:
                self.log_test(test.__name__, False, f"Exception: {str(e)}")
                failed += 1
            print()  # Add spacing between tests
        
        # Summary
        print("=" * 60)
        print(f"📊 IDEMPOTENCY TEST SUMMARY")
        print(f"✅ Passed: {passed}")
        print(f"❌ Failed: {failed}")
        print(f"📈 Success Rate: {(passed/(passed+failed)*100):.1f}%")
        
        # Detailed results
        print("\n📋 DETAILED RESULTS:")
        for result in self.test_results:
            print(f"{result['status']}: {result['test']}")
            if result['details']:
                print(f"   {result['details']}")
        
        return passed, failed

def main():
    """Main test execution"""
    tester = DiaryIdempotencyTester()
    passed, failed = tester.run_all_tests()
    
    # Exit with error code if any tests failed
    sys.exit(0 if failed == 0 else 1)

if __name__ == "__main__":
    main()