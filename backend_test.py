#!/usr/bin/env python3
"""
Comprehensive Backend API Test Suite for Nutripilot Meal Planning App
Tests all API endpoints with realistic data and verifies critical functionality
"""

import requests
import json
import sys
from datetime import datetime, timedelta
from typing import Dict, Any, Optional

# Configuration
BASE_URL = "https://meal-ai-planner-5.preview.emergentagent.com/api"
TEST_USER_EMAIL = "sarah.johnson@example.com"
TEST_USER_PASSWORD = "SecurePass123!"
TEST_USER_NAME = "Sarah Johnson"

class NutripilotAPITester:
    def __init__(self):
        self.base_url = BASE_URL
        self.token = None
        self.user_id = None
        self.meal_plan_id = None
        self.favorite_id = None
        self.food_id = None
        self.entry_id = None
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
    
    def test_health_check(self):
        """Test 1: Health Check"""
        response, success, error = self.make_request("GET", "/health")
        
        if not success:
            self.log_test("Health Check", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if data.get("status") == "healthy":
                self.log_test("Health Check", True, "Service is healthy")
                return True
            else:
                self.log_test("Health Check", False, f"Unexpected response: {data}")
                return False
        else:
            self.log_test("Health Check", False, f"Status code: {response.status_code}")
            return False
    
    def test_user_registration(self):
        """Test 2: User Registration"""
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
        """Test 3: User Login"""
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
    
    def test_get_current_user(self):
        """Test 4: Get Current User"""
        if not self.token:
            self.log_test("Get Current User", False, "No authentication token available")
            return False
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("GET", "/auth/me", headers=headers)
        
        if not success:
            self.log_test("Get Current User", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if "user_id" in data and "email" in data:
                self.log_test("Get Current User", True, f"Retrieved user: {data['name']}")
                return True
            else:
                self.log_test("Get Current User", False, f"Missing user data: {data}")
                return False
        else:
            self.log_test("Get Current User", False, f"Status code: {response.status_code}")
            return False
    
    def test_update_profile(self):
        """Test 5: Update Profile (CRITICAL - Calorie Calculation)"""
        if not self.token:
            self.log_test("Update Profile", False, "No authentication token available")
            return False
        
        profile_data = {
            "weight": 75.0,
            "height": 175.0,
            "age": 30,
            "gender": "male",
            "goal": "maintain",
            "activity_level": "moderate",
            "diet_type": "regular",
            "foods_to_avoid": ["seafood"],
            "allergens": ["nuts"],
            "cuisine_preferences": ["Italian", "Asian"]
        }
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("POST", "/profile", profile_data, headers)
        
        if not success:
            self.log_test("Update Profile", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if "calorie_target" in data and "profile" in data:
                calorie_target = data["calorie_target"]
                # Verify calorie calculation is reasonable (should be around 2000-2500 for this profile)
                if 1800 <= calorie_target <= 3000:
                    self.log_test("Update Profile", True, f"Profile updated, calorie target: {calorie_target}")
                    return True
                else:
                    self.log_test("Update Profile", False, f"Unrealistic calorie target: {calorie_target}")
                    return False
            else:
                self.log_test("Update Profile", False, f"Missing calorie_target or profile: {data}")
                return False
        else:
            self.log_test("Update Profile", False, f"Status code: {response.status_code}, Response: {response.text}")
            return False
    
    def test_get_profile(self):
        """Test 6: Get Profile"""
        if not self.token:
            self.log_test("Get Profile", False, "No authentication token available")
            return False
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("GET", "/profile", headers=headers)
        
        if not success:
            self.log_test("Get Profile", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if "calorie_target" in data and "weight" in data:
                self.log_test("Get Profile", True, f"Profile retrieved with calorie target: {data['calorie_target']}")
                return True
            else:
                self.log_test("Get Profile", False, f"Missing profile data: {data}")
                return False
        else:
            self.log_test("Get Profile", False, f"Status code: {response.status_code}")
            return False
    
    def test_generate_meal_plan(self):
        """Test 7: Generate Meal Plan (CRITICAL - AI Integration)"""
        if not self.token:
            self.log_test("Generate Meal Plan", False, "No authentication token available")
            return False
        
        today = datetime.now().strftime("%Y-%m-%d")
        meal_plan_data = {
            "date": today,
            "regenerate": False
        }
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("POST", "/meal-plans/generate", meal_plan_data, headers)
        
        if not success:
            self.log_test("Generate Meal Plan", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            
            # Verify meal plan structure
            required_fields = ["meal_plan_id", "meals", "totals", "shopping_list"]
            missing_fields = [field for field in required_fields if field not in data]
            
            if missing_fields:
                self.log_test("Generate Meal Plan", False, f"Missing fields: {missing_fields}")
                return False
            
            # Verify meals structure
            required_meals = ["breakfast", "lunch", "dinner", "snack1", "snack2"]
            meals = data.get("meals", {})
            missing_meals = [meal for meal in required_meals if meal not in meals]
            
            if missing_meals:
                self.log_test("Generate Meal Plan", False, f"Missing meals: {missing_meals}")
                return False
            
            # Verify each meal has required fields
            meal_fields = ["name", "recipe", "calories", "protein", "carbs", "fats", "ingredients"]
            for meal_type, meal in meals.items():
                missing_meal_fields = [field for field in meal_fields if field not in meal]
                if missing_meal_fields:
                    self.log_test("Generate Meal Plan", False, f"Missing fields in {meal_type}: {missing_meal_fields}")
                    return False
            
            # Store meal plan ID for later tests
            self.meal_plan_id = data["meal_plan_id"]
            
            # Verify totals
            totals = data.get("totals", {})
            if "calories" in totals and totals["calories"] > 0:
                self.log_test("Generate Meal Plan", True, f"Meal plan generated with {totals['calories']} calories")
                return True
            else:
                self.log_test("Generate Meal Plan", False, f"Invalid totals: {totals}")
                return False
        else:
            self.log_test("Generate Meal Plan", False, f"Status code: {response.status_code}, Response: {response.text}")
            return False
    
    def test_get_meal_plan_by_date(self):
        """Test 8: Get Meal Plan by Date"""
        if not self.token:
            self.log_test("Get Meal Plan by Date", False, "No authentication token available")
            return False
        
        today = datetime.now().strftime("%Y-%m-%d")
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("GET", f"/meal-plans/{today}", headers=headers)
        
        if not success:
            self.log_test("Get Meal Plan by Date", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if "meals" in data and "totals" in data:
                self.log_test("Get Meal Plan by Date", True, f"Retrieved meal plan for {today}")
                return True
            else:
                self.log_test("Get Meal Plan by Date", False, f"Missing meal plan data: {data}")
                return False
        else:
            self.log_test("Get Meal Plan by Date", False, f"Status code: {response.status_code}")
            return False
    
    def test_swap_meal(self):
        """Test 9: Swap Meal (CRITICAL - AI Integration)"""
        if not self.token or not self.meal_plan_id:
            self.log_test("Swap Meal", False, "No authentication token or meal plan ID available")
            return False
        
        swap_data = {
            "meal_plan_id": self.meal_plan_id,
            "meal_type": "breakfast"
        }
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("POST", "/meal-plans/swap", swap_data, headers)
        
        if not success:
            self.log_test("Swap Meal", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if "new_meal" in data and "message" in data:
                new_meal = data["new_meal"]
                required_fields = ["name", "recipe", "calories", "protein", "carbs", "fats", "ingredients"]
                missing_fields = [field for field in required_fields if field not in new_meal]
                
                if missing_fields:
                    self.log_test("Swap Meal", False, f"Missing fields in new meal: {missing_fields}")
                    return False
                
                self.log_test("Swap Meal", True, f"Meal swapped successfully: {new_meal['name']}")
                return True
            else:
                self.log_test("Swap Meal", False, f"Missing new_meal or message: {data}")
                return False
        else:
            self.log_test("Swap Meal", False, f"Status code: {response.status_code}, Response: {response.text}")
            return False
    
    def test_add_to_favorites(self):
        """Test 10: Add to Favorites"""
        if not self.token or not self.meal_plan_id:
            self.log_test("Add to Favorites", False, "No authentication token or meal plan ID available")
            return False
        
        favorite_data = {
            "meal_plan_id": self.meal_plan_id,
            "meal_type": "lunch"
        }
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("POST", "/favorites/add", favorite_data, headers)
        
        if not success:
            self.log_test("Add to Favorites", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if "favorite_id" in data and "message" in data:
                self.favorite_id = data["favorite_id"]
                self.log_test("Add to Favorites", True, f"Added to favorites: {self.favorite_id}")
                return True
            else:
                self.log_test("Add to Favorites", False, f"Missing favorite_id or message: {data}")
                return False
        elif response.status_code == 400:
            # Meal already in favorites
            self.log_test("Add to Favorites", True, "Meal already in favorites (expected)")
            return True
        else:
            self.log_test("Add to Favorites", False, f"Status code: {response.status_code}, Response: {response.text}")
            return False
    
    def test_get_favorites(self):
        """Test 11: Get Favorites"""
        if not self.token:
            self.log_test("Get Favorites", False, "No authentication token available")
            return False
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("GET", "/favorites", headers=headers)
        
        if not success:
            self.log_test("Get Favorites", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if isinstance(data, list):
                self.log_test("Get Favorites", True, f"Retrieved {len(data)} favorites")
                # Store first favorite ID if we don't have one
                if not self.favorite_id and data:
                    self.favorite_id = data[0].get("favorite_id")
                return True
            else:
                self.log_test("Get Favorites", False, f"Expected list, got: {type(data)}")
                return False
        else:
            self.log_test("Get Favorites", False, f"Status code: {response.status_code}")
            return False
    
    def test_weekly_meal_plans(self):
        """Test 12: Weekly Meal Plans"""
        if not self.token:
            self.log_test("Weekly Meal Plans", False, "No authentication token available")
            return False
        
        # Get Monday of current week
        today = datetime.now()
        monday = today - timedelta(days=today.weekday())
        start_date = monday.strftime("%Y-%m-%d")
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("GET", f"/meal-plans/week/{start_date}", headers=headers)
        
        if not success:
            self.log_test("Weekly Meal Plans", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if isinstance(data, list):
                self.log_test("Weekly Meal Plans", True, f"Retrieved {len(data)} meal plans for the week")
                return True
            else:
                self.log_test("Weekly Meal Plans", False, f"Expected list, got: {type(data)}")
                return False
        else:
            self.log_test("Weekly Meal Plans", False, f"Status code: {response.status_code}")
            return False
    
    def test_meal_history(self):
        """Test 13: Meal History"""
        if not self.token:
            self.log_test("Meal History", False, "No authentication token available")
            return False
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("GET", "/meal-plans/history?limit=30", headers=headers)
        
        if not success:
            self.log_test("Meal History", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if isinstance(data, list):
                self.log_test("Meal History", True, f"Retrieved {len(data)} meal plans from history")
                return True
            else:
                self.log_test("Meal History", False, f"Expected list, got: {type(data)}")
                return False
        else:
            self.log_test("Meal History", False, f"Status code: {response.status_code}")
            return False
    
    def test_remove_favorite(self):
        """Test 14: Remove Favorite"""
        if not self.token or not self.favorite_id:
            self.log_test("Remove Favorite", False, "No authentication token or favorite ID available")
            return False
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("DELETE", f"/favorites/{self.favorite_id}", headers=headers)
        
        if not success:
            self.log_test("Remove Favorite", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if "message" in data:
                self.log_test("Remove Favorite", True, "Favorite removed successfully")
                return True
            else:
                self.log_test("Remove Favorite", False, f"Missing message: {data}")
                return False
        else:
            self.log_test("Remove Favorite", False, f"Status code: {response.status_code}")
            return False
    
    def run_all_tests(self):
        """Run all tests in sequence"""
        print(f"🚀 Starting Nutripilot API Tests")
        print(f"📍 Base URL: {self.base_url}")
        print("=" * 60)
        
        # Test sequence following the review request flow
        tests = [
            self.test_health_check,
            self.test_user_registration,
            self.test_user_login,
            self.test_get_current_user,
            self.test_update_profile,
            self.test_get_profile,
            self.test_generate_meal_plan,
            self.test_get_meal_plan_by_date,
            self.test_swap_meal,
            self.test_add_to_favorites,
            self.test_get_favorites,
            self.test_weekly_meal_plans,
            self.test_meal_history,
            self.test_remove_favorite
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
        print(f"📊 TEST SUMMARY")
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
    tester = NutripilotAPITester()
    passed, failed = tester.run_all_tests()
    
    # Exit with error code if any tests failed
    sys.exit(0 if failed == 0 else 1)

if __name__ == "__main__":
    main()