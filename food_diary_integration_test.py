#!/usr/bin/env python3
"""
Food Lookup → Diary Integration Test for Nutripilot
Tests the complete flow from food query to diary entry as specified in the review request
"""

import requests
import json
import sys
from datetime import datetime
from typing import Dict, Any, Optional

# Configuration
BASE_URL = "https://healthcare-portal-19.preview.emergentagent.com/api"
TEST_USER_EMAIL = "test-diary-user@example.com"
TEST_USER_PASSWORD = "SecurePass123!"
TEST_USER_NAME = "Test Diary User"
TEST_DATE = "2025-12-10"

class FoodDiaryIntegrationTester:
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
    
    def test_user_registration_and_login(self):
        """Test 1: User Registration & Login"""
        # Try registration first
        user_data = {
            "email": TEST_USER_EMAIL,
            "password": TEST_USER_PASSWORD,
            "name": TEST_USER_NAME
        }
        
        response, success, error = self.make_request("POST", "/auth/register", user_data)
        
        if not success:
            self.log_test("User Registration & Login", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if "token" in data and "user" in data:
                self.token = data["token"]
                self.user_id = data["user"]["user_id"]
                self.log_test("User Registration & Login", True, f"User registered: {self.user_id}")
                return True
        elif response.status_code == 400:
            # User exists, try login
            login_data = {
                "email": TEST_USER_EMAIL,
                "password": TEST_USER_PASSWORD
            }
            
            response, success, error = self.make_request("POST", "/auth/login", login_data)
            
            if not success:
                self.log_test("User Registration & Login", False, f"Login failed: {error}")
                return False
            
            if response.status_code == 200:
                data = response.json()
                if "token" in data and "user" in data:
                    self.token = data["token"]
                    self.user_id = data["user"]["user_id"]
                    self.log_test("User Registration & Login", True, f"User logged in: {self.user_id}")
                    return True
        
        self.log_test("User Registration & Login", False, f"Failed with status: {response.status_code}")
        return False
    
    def test_complete_profile(self):
        """Test 2: Complete Profile"""
        if not self.token:
            self.log_test("Complete Profile", False, "No authentication token available")
            return False
        
        profile_data = {
            "weight": 70.0,
            "height": 170.0,
            "age": 28,
            "gender": "female",
            "goal": "maintain",
            "activity_level": "moderate",
            "diet_type": "regular",
            "foods_to_avoid": [],
            "allergens": [],
            "cuisine_preferences": ["Mediterranean", "Asian"]
        }
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("POST", "/profile", profile_data, headers)
        
        if not success:
            self.log_test("Complete Profile", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if "calorie_target" in data and "profile" in data:
                calorie_target = data["calorie_target"]
                self.log_test("Complete Profile", True, f"Profile completed, calorie target: {calorie_target}")
                return True
            else:
                self.log_test("Complete Profile", False, f"Missing data: {data}")
                return False
        else:
            self.log_test("Complete Profile", False, f"Status code: {response.status_code}")
            return False
    
    def test_food_lookup_query_banana(self):
        """Test 3: Food Lookup Query - Banana"""
        if not self.token:
            self.log_test("Food Lookup Query - Banana", False, "No authentication token available")
            return False
        
        query_data = {
            "query": "How many calories in 120g banana?"
        }
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("POST", "/foods/query", query_data, headers)
        
        if not success:
            self.log_test("Food Lookup Query - Banana", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            
            # Verify response structure
            required_fields = ["query", "items", "totals"]
            missing_fields = [field for field in required_fields if field not in data]
            
            if missing_fields:
                self.log_test("Food Lookup Query - Banana", False, f"Missing fields: {missing_fields}")
                return False
            
            # Verify items structure
            items = data.get("items", [])
            if not items:
                self.log_test("Food Lookup Query - Banana", False, "No items returned")
                return False
            
            banana_item = items[0]
            required_item_fields = ["food_id", "name", "grams", "calories", "protein", "carbs", "fats"]
            missing_item_fields = [field for field in required_item_fields if field not in banana_item]
            
            if missing_item_fields:
                self.log_test("Food Lookup Query - Banana", False, f"Missing item fields: {missing_item_fields}")
                return False
            
            # Verify banana data
            if banana_item["grams"] == 120 and "banana" in banana_item["name"].lower():
                # Store for next test
                self.banana_data = banana_item
                self.log_test("Food Lookup Query - Banana", True, f"Found banana: {banana_item['calories']} calories for 120g")
                return True
            else:
                self.log_test("Food Lookup Query - Banana", False, f"Unexpected banana data: {banana_item}")
                return False
        else:
            self.log_test("Food Lookup Query - Banana", False, f"Status code: {response.status_code}")
            return False
    
    def test_add_banana_to_diary(self):
        """Test 4: Add Banana to Diary"""
        if not self.token or not hasattr(self, 'banana_data'):
            self.log_test("Add Banana to Diary", False, "No token or banana data available")
            return False
        
        entry_data = {
            "date": TEST_DATE,
            "meal_type": "snack",
            "food_id": self.banana_data["food_id"],
            "custom_food_name": "Banana",
            "grams": 120,
            "calories": self.banana_data["calories"],
            "protein": self.banana_data["protein"],
            "carbs": self.banana_data["carbs"],
            "fats": self.banana_data["fats"]
        }
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("POST", "/diary/entry", entry_data, headers)
        
        if not success:
            self.log_test("Add Banana to Diary", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if "entry_id" in data and "calories" in data:
                self.banana_entry_id = data["entry_id"]
                expected_calories = round(self.banana_data["calories"], 1)
                actual_calories = data["calories"]
                
                if abs(actual_calories - expected_calories) < 1:  # Allow small rounding differences
                    self.log_test("Add Banana to Diary", True, f"Added banana entry: {actual_calories} calories")
                    return True
                else:
                    self.log_test("Add Banana to Diary", False, f"Calorie mismatch: expected {expected_calories}, got {actual_calories}")
                    return False
            else:
                self.log_test("Add Banana to Diary", False, f"Missing entry_id or calories: {data}")
                return False
        else:
            self.log_test("Add Banana to Diary", False, f"Status code: {response.status_code}")
            return False
    
    def test_verify_banana_in_diary(self):
        """Test 5: Verify Banana in Diary"""
        if not self.token:
            self.log_test("Verify Banana in Diary", False, "No authentication token available")
            return False
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("GET", f"/diary/{TEST_DATE}", headers=headers)
        
        if not success:
            self.log_test("Verify Banana in Diary", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            
            # Verify structure
            required_fields = ["date", "entries", "meals", "totals"]
            missing_fields = [field for field in required_fields if field not in data]
            
            if missing_fields:
                self.log_test("Verify Banana in Diary", False, f"Missing fields: {missing_fields}")
                return False
            
            # Check if banana entry exists
            entries = data.get("entries", [])
            banana_entries = [e for e in entries if e.get("custom_food_name") == "Banana"]
            
            if not banana_entries:
                self.log_test("Verify Banana in Diary", False, "Banana entry not found in diary")
                return False
            
            banana_entry = banana_entries[0]
            
            # Verify totals include banana
            totals = data.get("totals", {})
            expected_calories = round(self.banana_data["calories"], 1)
            
            if abs(totals.get("calories", 0) - expected_calories) < 1:
                # Verify meal grouping
                meals = data.get("meals", {})
                snack_meals = meals.get("snack", [])
                
                if any(e.get("custom_food_name") == "Banana" for e in snack_meals):
                    self.log_test("Verify Banana in Diary", True, f"Banana found in diary with correct totals: {totals['calories']} calories")
                    return True
                else:
                    self.log_test("Verify Banana in Diary", False, "Banana not found in snack meal group")
                    return False
            else:
                self.log_test("Verify Banana in Diary", False, f"Total calories mismatch: expected ~{expected_calories}, got {totals.get('calories', 0)}")
                return False
        else:
            self.log_test("Verify Banana in Diary", False, f"Status code: {response.status_code}")
            return False
    
    def test_food_lookup_multiple_foods(self):
        """Test 6: Food Lookup - Multiple Foods (2 eggs and 100g rice)"""
        if not self.token:
            self.log_test("Food Lookup - Multiple Foods", False, "No authentication token available")
            return False
        
        query_data = {
            "query": "2 eggs and 100g rice"
        }
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("POST", "/foods/query", query_data, headers)
        
        if not success:
            self.log_test("Food Lookup - Multiple Foods", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            
            # Verify response structure
            items = data.get("items", [])
            if len(items) < 2:
                self.log_test("Food Lookup - Multiple Foods", False, f"Expected 2 items, got {len(items)}")
                return False
            
            # Look for eggs and rice
            egg_item = None
            rice_item = None
            
            for item in items:
                name = item.get("name", "").lower()
                if "egg" in name:
                    egg_item = item
                elif "rice" in name:
                    rice_item = item
            
            if not egg_item:
                self.log_test("Food Lookup - Multiple Foods", False, "Egg item not found")
                return False
            
            if not rice_item:
                self.log_test("Food Lookup - Multiple Foods", False, "Rice item not found")
                return False
            
            # Store for next test
            self.egg_data = egg_item
            self.rice_data = rice_item
            
            self.log_test("Food Lookup - Multiple Foods", True, f"Found eggs ({egg_item['calories']} cal) and rice ({rice_item['calories']} cal)")
            return True
        else:
            self.log_test("Food Lookup - Multiple Foods", False, f"Status code: {response.status_code}")
            return False
    
    def test_add_multiple_foods_to_diary(self):
        """Test 7: Add Multiple Foods to Diary"""
        if not self.token or not hasattr(self, 'egg_data') or not hasattr(self, 'rice_data'):
            self.log_test("Add Multiple Foods to Diary", False, "No token or food data available")
            return False
        
        # Add eggs
        egg_entry_data = {
            "date": TEST_DATE,
            "meal_type": "breakfast",
            "food_id": self.egg_data["food_id"],
            "custom_food_name": "Eggs",
            "grams": self.egg_data["grams"],
            "calories": self.egg_data["calories"],
            "protein": self.egg_data["protein"],
            "carbs": self.egg_data["carbs"],
            "fats": self.egg_data["fats"]
        }
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("POST", "/diary/entry", egg_entry_data, headers)
        
        if not success or response.status_code != 200:
            self.log_test("Add Multiple Foods to Diary", False, f"Failed to add eggs: {error if not success else response.status_code}")
            return False
        
        # Add rice
        rice_entry_data = {
            "date": TEST_DATE,
            "meal_type": "lunch",
            "food_id": self.rice_data["food_id"],
            "custom_food_name": "Rice",
            "grams": self.rice_data["grams"],
            "calories": self.rice_data["calories"],
            "protein": self.rice_data["protein"],
            "carbs": self.rice_data["carbs"],
            "fats": self.rice_data["fats"]
        }
        
        response, success, error = self.make_request("POST", "/diary/entry", rice_entry_data, headers)
        
        if not success or response.status_code != 200:
            self.log_test("Add Multiple Foods to Diary", False, f"Failed to add rice: {error if not success else response.status_code}")
            return False
        
        self.log_test("Add Multiple Foods to Diary", True, f"Added eggs ({self.egg_data['calories']} cal) and rice ({self.rice_data['calories']} cal)")
        return True
    
    def test_verify_diary_totals_and_grouping(self):
        """Test 8: Verify Diary Totals and Meal Grouping"""
        if not self.token:
            self.log_test("Verify Diary Totals and Grouping", False, "No authentication token available")
            return False
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("GET", f"/diary/{TEST_DATE}", headers=headers)
        
        if not success:
            self.log_test("Verify Diary Totals and Grouping", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            
            # Calculate expected totals
            expected_calories = self.banana_data["calories"] + self.egg_data["calories"] + self.rice_data["calories"]
            expected_protein = self.banana_data["protein"] + self.egg_data["protein"] + self.rice_data["protein"]
            expected_carbs = self.banana_data["carbs"] + self.egg_data["carbs"] + self.rice_data["carbs"]
            expected_fats = self.banana_data["fats"] + self.egg_data["fats"] + self.rice_data["fats"]
            
            # Verify totals
            totals = data.get("totals", {})
            
            calories_match = abs(totals.get("calories", 0) - expected_calories) < 2
            protein_match = abs(totals.get("protein", 0) - expected_protein) < 1
            carbs_match = abs(totals.get("carbs", 0) - expected_carbs) < 2
            fats_match = abs(totals.get("fats", 0) - expected_fats) < 1
            
            if not all([calories_match, protein_match, carbs_match, fats_match]):
                self.log_test("Verify Diary Totals and Grouping", False, 
                             f"Totals mismatch - Expected: {expected_calories}cal, {expected_protein}p, {expected_carbs}c, {expected_fats}f | "
                             f"Got: {totals.get('calories', 0)}cal, {totals.get('protein', 0)}p, {totals.get('carbs', 0)}c, {totals.get('fats', 0)}f")
                return False
            
            # Verify meal grouping
            meals = data.get("meals", {})
            
            # Check breakfast has eggs
            breakfast_meals = meals.get("breakfast", [])
            has_eggs = any("egg" in e.get("custom_food_name", "").lower() for e in breakfast_meals)
            
            # Check lunch has rice
            lunch_meals = meals.get("lunch", [])
            has_rice = any("rice" in e.get("custom_food_name", "").lower() for e in lunch_meals)
            
            # Check snack has banana
            snack_meals = meals.get("snack", [])
            has_banana = any("banana" in e.get("custom_food_name", "").lower() for e in snack_meals)
            
            if not all([has_eggs, has_rice, has_banana]):
                self.log_test("Verify Diary Totals and Grouping", False, 
                             f"Meal grouping failed - Eggs in breakfast: {has_eggs}, Rice in lunch: {has_rice}, Banana in snack: {has_banana}")
                return False
            
            self.log_test("Verify Diary Totals and Grouping", True, 
                         f"All foods correctly grouped and totaled: {totals['calories']} calories, {totals['protein']}g protein, {totals['carbs']}g carbs, {totals['fats']}g fats")
            return True
        else:
            self.log_test("Verify Diary Totals and Grouping", False, f"Status code: {response.status_code}")
            return False
    
    def run_integration_test(self):
        """Run the complete Food Lookup → Diary Integration test"""
        print(f"🚀 Starting Food Lookup → Diary Integration Test")
        print(f"📍 Base URL: {self.base_url}")
        print(f"📅 Test Date: {TEST_DATE}")
        print("=" * 60)
        
        # Test sequence following the review request
        tests = [
            self.test_user_registration_and_login,
            self.test_complete_profile,
            self.test_food_lookup_query_banana,
            self.test_add_banana_to_diary,
            self.test_verify_banana_in_diary,
            self.test_food_lookup_multiple_foods,
            self.test_add_multiple_foods_to_diary,
            self.test_verify_diary_totals_and_grouping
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
        print(f"📊 INTEGRATION TEST SUMMARY")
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
    tester = FoodDiaryIntegrationTester()
    passed, failed = tester.run_integration_test()
    
    # Exit with error code if any tests failed
    sys.exit(0 if failed == 0 else 1)

if __name__ == "__main__":
    main()