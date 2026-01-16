#!/usr/bin/env python3
"""
Comprehensive Backend API Test Suite for Metric/Imperial Units Support Feature
Tests all units-related API endpoints with realistic data and verifies conversions
"""

import requests
import json
import sys
from datetime import datetime
from typing import Dict, Any, Optional

# Configuration
BASE_URL = "https://pro-client-dashboard.preview.emergentagent.com/api"
TEST_USER_EMAIL = "metricuser@test.com"
TEST_USER_PASSWORD = "Test1234"
TEST_USER_NAME = "Metric Test User"

class UnitsAPITester:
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
            elif method.upper() == "PATCH":
                response = requests.patch(url, json=data, headers=default_headers, timeout=30)
            else:
                return None, False, "Unsupported HTTP method"
            
            return response, True, ""
        except requests.exceptions.RequestException as e:
            return None, False, str(e)
    
    def test_user_registration(self):
        """Test 1: Register new user for units testing"""
        user_data = {
            "email": TEST_USER_EMAIL,
            "password": TEST_USER_PASSWORD,
            "name": TEST_USER_NAME
        }
        
        response, success, error = self.make_request("POST", "/auth/register", user_data)
        
        if not success:
            self.log_test("User Registration", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if "token" in data and "user" in data:
                self.token = data["token"]
                self.user_id = data["user"]["user_id"]
                self.log_test("User Registration", True, f"User registered with ID: {self.user_id}")
                return True
            else:
                self.log_test("User Registration", False, f"Missing token or user data: {data}")
                return False
        elif response.status_code == 400:
            # User might already exist, try login instead
            self.log_test("User Registration", True, "User already exists (expected)")
            return self.test_user_login()
        else:
            self.log_test("User Registration", False, f"Status code: {response.status_code}, Response: {response.text}")
            return False
    
    def test_user_login(self):
        """Test 2: User Login"""
        login_data = {
            "email": TEST_USER_EMAIL,
            "password": TEST_USER_PASSWORD
        }
        
        response, success, error = self.make_request("POST", "/auth/login", login_data)
        
        if not success:
            self.log_test("User Login", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if "token" in data and "user" in data:
                self.token = data["token"]
                self.user_id = data["user"]["user_id"]
                self.log_test("User Login", True, f"Login successful for user: {data['user']['name']}")
                return True
            else:
                self.log_test("User Login", False, f"Missing token or user data: {data}")
                return False
        else:
            self.log_test("User Login", False, f"Status code: {response.status_code}, Response: {response.text}")
            return False
    
    def test_complete_onboarding(self):
        """Test 3: Complete onboarding to set up profile"""
        if not self.token:
            self.log_test("Complete Onboarding", False, "No authentication token available")
            return False
        
        # First calculate target via onboarding endpoint
        calc_data = {
            "age": 30,
            "height": 175.0,
            "weight": 75.0,
            "goal": "maintain",
            "gender": "male",
            "activity_level": "moderate"
        }
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("POST", "/onboarding/calculate-target", calc_data, headers)
        
        if not success:
            self.log_test("Complete Onboarding", False, f"Calculate target failed: {error}")
            return False
        
        if response.status_code != 200:
            self.log_test("Complete Onboarding", False, f"Calculate target status: {response.status_code}")
            return False
        
        calc_result = response.json()
        calorie_target = calc_result.get("calorie_target")
        
        # Now complete profile
        profile_data = {
            "weight": 75.0,
            "height": 175.0,
            "age": 30,
            "gender": "male",
            "goal": "maintain",
            "activity_level": "moderate",
            "diet_type": "regular",
            "foods_to_avoid": [],
            "allergens": [],
            "cuisine_preferences": ["Italian"],
            "units_system": "metric"  # Default to metric
        }
        
        response, success, error = self.make_request("POST", "/profile", profile_data, headers)
        
        if not success:
            self.log_test("Complete Onboarding", False, f"Profile update failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if "calorie_target" in data and "profile" in data:
                self.log_test("Complete Onboarding", True, f"Profile completed, calorie target: {data['calorie_target']}")
                return True
            else:
                self.log_test("Complete Onboarding", False, f"Missing calorie_target or profile: {data}")
                return False
        else:
            self.log_test("Complete Onboarding", False, f"Status code: {response.status_code}, Response: {response.text}")
            return False
    
    def test_update_units_to_imperial(self):
        """Test 4: Update units preference to imperial"""
        if not self.token:
            self.log_test("Update Units to Imperial", False, "No authentication token available")
            return False
        
        units_data = {"units_system": "imperial"}
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("PATCH", "/profile/units", units_data, headers)
        
        if not success:
            self.log_test("Update Units to Imperial", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if data.get("units_system") == "imperial":
                self.log_test("Update Units to Imperial", True, f"Units updated to imperial: {data['message']}")
                return True
            else:
                self.log_test("Update Units to Imperial", False, f"Units not updated correctly: {data}")
                return False
        else:
            self.log_test("Update Units to Imperial", False, f"Status code: {response.status_code}, Response: {response.text}")
            return False
    
    def test_verify_imperial_units_in_profile(self):
        """Test 5: Verify /api/me returns units_system: imperial"""
        if not self.token:
            self.log_test("Verify Imperial Units in Profile", False, "No authentication token available")
            return False
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("GET", "/auth/me", headers=headers)
        
        if not success:
            self.log_test("Verify Imperial Units in Profile", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            profile = data.get("profile", {})
            units_system = profile.get("units_system")
            
            if units_system == "imperial":
                self.log_test("Verify Imperial Units in Profile", True, "Profile correctly shows imperial units")
                return True
            else:
                self.log_test("Verify Imperial Units in Profile", False, f"Expected imperial, got: {units_system}")
                return False
        else:
            self.log_test("Verify Imperial Units in Profile", False, f"Status code: {response.status_code}")
            return False
    
    def test_update_units_to_metric(self):
        """Test 6: Update units preference to metric"""
        if not self.token:
            self.log_test("Update Units to Metric", False, "No authentication token available")
            return False
        
        units_data = {"units_system": "metric"}
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("PATCH", "/profile/units", units_data, headers)
        
        if not success:
            self.log_test("Update Units to Metric", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if data.get("units_system") == "metric":
                self.log_test("Update Units to Metric", True, f"Units updated to metric: {data['message']}")
                return True
            else:
                self.log_test("Update Units to Metric", False, f"Units not updated correctly: {data}")
                return False
        else:
            self.log_test("Update Units to Metric", False, f"Status code: {response.status_code}, Response: {response.text}")
            return False
    
    def test_verify_metric_units_in_profile(self):
        """Test 7: Verify /api/me returns units_system: metric"""
        if not self.token:
            self.log_test("Verify Metric Units in Profile", False, "No authentication token available")
            return False
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("GET", "/auth/me", headers=headers)
        
        if not success:
            self.log_test("Verify Metric Units in Profile", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            profile = data.get("profile", {})
            units_system = profile.get("units_system")
            
            if units_system == "metric":
                self.log_test("Verify Metric Units in Profile", True, "Profile correctly shows metric units")
                return True
            else:
                self.log_test("Verify Metric Units in Profile", False, f"Expected metric, got: {units_system}")
                return False
        else:
            self.log_test("Verify Metric Units in Profile", False, f"Status code: {response.status_code}")
            return False
    
    def test_invalid_units_system(self):
        """Test 8: Test invalid units_system returns 400"""
        if not self.token:
            self.log_test("Invalid Units System", False, "No authentication token available")
            return False
        
        units_data = {"units_system": "invalid"}
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("PATCH", "/profile/units", units_data, headers)
        
        if not success:
            self.log_test("Invalid Units System", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 400:
            data = response.json()
            if "detail" in data and ("metric" in data["detail"] or "imperial" in data["detail"]):
                self.log_test("Invalid Units System", True, f"Correctly rejected invalid units: {data['detail']}")
                return True
            else:
                self.log_test("Invalid Units System", False, f"Wrong error message: {data}")
                return False
        else:
            self.log_test("Invalid Units System", False, f"Expected 400, got status code: {response.status_code}")
            return False
    
    def test_food_query_metric_units(self):
        """Test 9: Test food query with METRIC units"""
        if not self.token:
            self.log_test("Food Query Metric Units", False, "No authentication token available")
            return False
        
        # Ensure we're in metric mode first
        units_data = {"units_system": "metric"}
        headers = {"Authorization": f"Bearer {self.token}"}
        self.make_request("PATCH", "/profile/units", units_data, headers)
        
        # Test metric food query
        query_data = {"query": "120g chicken + 100g cooked rice"}
        
        response, success, error = self.make_request("POST", "/foods/query", query_data, headers)
        
        if not success:
            self.log_test("Food Query Metric Units", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            
            # Verify response structure
            if "items" not in data or "totals" not in data:
                self.log_test("Food Query Metric Units", False, f"Missing items or totals: {data}")
                return False
            
            items = data["items"]
            totals = data["totals"]
            
            # Should have 2 items (chicken and rice)
            if len(items) != 2:
                self.log_test("Food Query Metric Units", False, f"Expected 2 items, got {len(items)}")
                return False
            
            # Verify items have grams in metric (120g, 100g)
            chicken_item = next((item for item in items if "chicken" in item.get("name", "").lower()), None)
            rice_item = next((item for item in items if "rice" in item.get("name", "").lower()), None)
            
            if not chicken_item or not rice_item:
                self.log_test("Food Query Metric Units", False, "Could not find chicken or rice items")
                return False
            
            # Check grams are correct
            if abs(chicken_item.get("grams", 0) - 120) > 5:  # Allow small tolerance
                self.log_test("Food Query Metric Units", False, f"Chicken grams incorrect: {chicken_item.get('grams')}")
                return False
            
            if abs(rice_item.get("grams", 0) - 100) > 5:  # Allow small tolerance
                self.log_test("Food Query Metric Units", False, f"Rice grams incorrect: {rice_item.get('grams')}")
                return False
            
            # Verify totals are calculated
            if totals.get("calories", 0) <= 0:
                self.log_test("Food Query Metric Units", False, f"Invalid total calories: {totals.get('calories')}")
                return False
            
            self.log_test("Food Query Metric Units", True, f"Metric query successful: {totals['calories']} total calories, chicken: {chicken_item['grams']}g, rice: {rice_item['grams']}g")
            return True
        else:
            self.log_test("Food Query Metric Units", False, f"Status code: {response.status_code}, Response: {response.text}")
            return False
    
    def test_food_query_imperial_units(self):
        """Test 10: Test food query with IMPERIAL units"""
        if not self.token:
            self.log_test("Food Query Imperial Units", False, "No authentication token available")
            return False
        
        # Ensure we're in imperial mode first
        units_data = {"units_system": "imperial"}
        headers = {"Authorization": f"Bearer {self.token}"}
        self.make_request("PATCH", "/profile/units", units_data, headers)
        
        # Test imperial food query
        query_data = {"query": "4 oz chicken + 3.5 oz cooked rice"}
        
        response, success, error = self.make_request("POST", "/foods/query", query_data, headers)
        
        if not success:
            self.log_test("Food Query Imperial Units", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            
            # Verify response structure
            if "items" not in data or "totals" not in data:
                self.log_test("Food Query Imperial Units", False, f"Missing items or totals: {data}")
                return False
            
            items = data["items"]
            totals = data["totals"]
            
            # Should have 2 items (chicken and rice)
            if len(items) != 2:
                self.log_test("Food Query Imperial Units", False, f"Expected 2 items, got {len(items)}")
                return False
            
            # Verify items are converted to grams (4 oz ≈ 113g, 3.5 oz ≈ 99g)
            chicken_item = next((item for item in items if "chicken" in item.get("name", "").lower()), None)
            rice_item = next((item for item in items if "rice" in item.get("name", "").lower()), None)
            
            if not chicken_item or not rice_item:
                self.log_test("Food Query Imperial Units", False, "Could not find chicken or rice items")
                return False
            
            # Check conversion: 4 oz ≈ 113g (allow ±10g tolerance)
            chicken_grams = chicken_item.get("grams", 0)
            if not (103 <= chicken_grams <= 123):
                self.log_test("Food Query Imperial Units", False, f"Chicken conversion incorrect: {chicken_grams}g (expected ~113g)")
                return False
            
            # Check conversion: 3.5 oz ≈ 99g (allow ±10g tolerance)
            rice_grams = rice_item.get("grams", 0)
            if not (89 <= rice_grams <= 109):
                self.log_test("Food Query Imperial Units", False, f"Rice conversion incorrect: {rice_grams}g (expected ~99g)")
                return False
            
            # Verify totals are calculated
            if totals.get("calories", 0) <= 0:
                self.log_test("Food Query Imperial Units", False, f"Invalid total calories: {totals.get('calories')}")
                return False
            
            self.log_test("Food Query Imperial Units", True, f"Imperial query successful: {totals['calories']} total calories, chicken: {chicken_grams}g (~4oz), rice: {rice_grams}g (~3.5oz)")
            return True
        else:
            self.log_test("Food Query Imperial Units", False, f"Status code: {response.status_code}, Response: {response.text}")
            return False
    
    def test_imperial_pounds_conversion(self):
        """Test 11: Test 1 lb ground beef conversion"""
        if not self.token:
            self.log_test("Imperial Pounds Conversion", False, "No authentication token available")
            return False
        
        # Ensure we're in imperial mode
        units_data = {"units_system": "imperial"}
        headers = {"Authorization": f"Bearer {self.token}"}
        self.make_request("PATCH", "/profile/units", units_data, headers)
        
        # Test pounds conversion
        query_data = {"query": "1 lb ground beef"}
        
        response, success, error = self.make_request("POST", "/foods/query", query_data, headers)
        
        if not success:
            self.log_test("Imperial Pounds Conversion", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            
            if "items" not in data:
                self.log_test("Imperial Pounds Conversion", False, f"Missing items: {data}")
                return False
            
            items = data["items"]
            
            if len(items) != 1:
                self.log_test("Imperial Pounds Conversion", False, f"Expected 1 item, got {len(items)}")
                return False
            
            beef_item = items[0]
            
            # Check conversion: 1 lb ≈ 453g (allow ±20g tolerance)
            beef_grams = beef_item.get("grams", 0)
            if not (433 <= beef_grams <= 473):
                self.log_test("Imperial Pounds Conversion", False, f"Beef conversion incorrect: {beef_grams}g (expected ~453g)")
                return False
            
            self.log_test("Imperial Pounds Conversion", True, f"Pounds conversion successful: {beef_grams}g (~1lb)")
            return True
        else:
            self.log_test("Imperial Pounds Conversion", False, f"Status code: {response.status_code}, Response: {response.text}")
            return False
    
    def test_imperial_fluid_ounces_conversion(self):
        """Test 12: Test 8 fl oz milk conversion"""
        if not self.token:
            self.log_test("Imperial Fluid Ounces Conversion", False, "No authentication token available")
            return False
        
        # Ensure we're in imperial mode
        units_data = {"units_system": "imperial"}
        headers = {"Authorization": f"Bearer {self.token}"}
        self.make_request("PATCH", "/profile/units", units_data, headers)
        
        # Test fluid ounces conversion
        query_data = {"query": "8 fl oz milk"}
        
        response, success, error = self.make_request("POST", "/foods/query", query_data, headers)
        
        if not success:
            self.log_test("Imperial Fluid Ounces Conversion", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            
            if "items" not in data:
                self.log_test("Imperial Fluid Ounces Conversion", False, f"Missing items: {data}")
                return False
            
            items = data["items"]
            
            if len(items) != 1:
                self.log_test("Imperial Fluid Ounces Conversion", False, f"Expected 1 item, got {len(items)}")
                return False
            
            milk_item = items[0]
            
            # Check conversion: 8 fl oz ≈ 237ml ≈ 237g for milk (allow ±20g tolerance)
            milk_grams = milk_item.get("grams", 0)
            if not (217 <= milk_grams <= 257):
                self.log_test("Imperial Fluid Ounces Conversion", False, f"Milk conversion incorrect: {milk_grams}g (expected ~237g)")
                return False
            
            self.log_test("Imperial Fluid Ounces Conversion", True, f"Fluid ounces conversion successful: {milk_grams}g (~8fl oz)")
            return True
        else:
            self.log_test("Imperial Fluid Ounces Conversion", False, f"Status code: {response.status_code}, Response: {response.text}")
            return False
    
    def test_metric_imperial_equivalence(self):
        """Test 13: Verify metric and imperial queries produce similar nutrition"""
        if not self.token:
            self.log_test("Metric Imperial Equivalence", False, "No authentication token available")
            return False
        
        headers = {"Authorization": f"Bearer {self.token}"}
        
        # Test metric version
        units_data = {"units_system": "metric"}
        self.make_request("PATCH", "/profile/units", units_data, headers)
        
        query_data = {"query": "120g chicken"}
        response1, success1, error1 = self.make_request("POST", "/foods/query", query_data, headers)
        
        if not success1 or response1.status_code != 200:
            self.log_test("Metric Imperial Equivalence", False, f"Metric query failed: {error1}")
            return False
        
        metric_data = response1.json()
        metric_calories = metric_data.get("totals", {}).get("calories", 0)
        
        # Test imperial version (4 oz ≈ 113g, close to 120g)
        units_data = {"units_system": "imperial"}
        self.make_request("PATCH", "/profile/units", units_data, headers)
        
        query_data = {"query": "4 oz chicken"}
        response2, success2, error2 = self.make_request("POST", "/foods/query", query_data, headers)
        
        if not success2 or response2.status_code != 200:
            self.log_test("Metric Imperial Equivalence", False, f"Imperial query failed: {error2}")
            return False
        
        imperial_data = response2.json()
        imperial_calories = imperial_data.get("totals", {}).get("calories", 0)
        
        # Compare calories (should be within 10% of each other)
        if metric_calories == 0 or imperial_calories == 0:
            self.log_test("Metric Imperial Equivalence", False, f"Zero calories: metric={metric_calories}, imperial={imperial_calories}")
            return False
        
        calorie_diff_percent = abs(metric_calories - imperial_calories) / max(metric_calories, imperial_calories) * 100
        
        if calorie_diff_percent <= 15:  # Allow 15% difference due to rounding
            self.log_test("Metric Imperial Equivalence", True, f"Similar nutrition: metric={metric_calories}cal, imperial={imperial_calories}cal ({calorie_diff_percent:.1f}% diff)")
            return True
        else:
            self.log_test("Metric Imperial Equivalence", False, f"Too much difference: metric={metric_calories}cal, imperial={imperial_calories}cal ({calorie_diff_percent:.1f}% diff)")
            return False
    
    def run_all_tests(self):
        """Run all units tests in sequence"""
        print(f"🚀 Starting Nutripilot Units API Tests - Metric/Imperial Support")
        print(f"📍 Base URL: {self.base_url}")
        print("=" * 60)
        
        # Test sequence following the review request flow
        tests = [
            self.test_user_registration,
            self.test_user_login,
            self.test_complete_onboarding,
            self.test_update_units_to_imperial,
            self.test_verify_imperial_units_in_profile,
            self.test_update_units_to_metric,
            self.test_verify_metric_units_in_profile,
            self.test_invalid_units_system,
            self.test_food_query_metric_units,
            self.test_food_query_imperial_units,
            self.test_imperial_pounds_conversion,
            self.test_imperial_fluid_ounces_conversion,
            self.test_metric_imperial_equivalence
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
        print(f"📊 UNITS TEST SUMMARY")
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
    tester = UnitsAPITester()
    passed, failed = tester.run_all_tests()
    
    # Exit with error code if any tests failed
    sys.exit(0 if failed == 0 else 1)

if __name__ == "__main__":
    main()