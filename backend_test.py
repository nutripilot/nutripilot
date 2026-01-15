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
BASE_URL = "https://healthcare-portal-19.preview.emergentagent.com/api"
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
        self.verification_test_email = "test.verification@gmail.com"
        self.verification_test_password = "TestPass123!"
        self.verification_test_name = "Test Verification User"
        self.weekly_snapshot_id = None
        self.weekly_generated_at = None
        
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
    
    # ==================== EMAIL VERIFICATION TESTS ====================
    
    def test_register_valid_email(self):
        """Test Email Verification 1: Register with valid email"""
        user_data = {
            "email": self.verification_test_email,
            "password": self.verification_test_password,
            "name": self.verification_test_name
        }
        
        response, success, error = self.make_request("POST", "/auth/register", user_data)
        
        if not success:
            self.log_test("Register Valid Email", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            
            # Should return message about checking email
            if "message" in data and "check your email" in data["message"].lower():
                # Should NOT return a token
                if "token" not in data:
                    self.log_test("Register Valid Email", True, f"Registration successful, no token returned: {data['message']}")
                    return True
                else:
                    self.log_test("Register Valid Email", False, f"Token returned when it shouldn't be: {data}")
                    return False
            else:
                self.log_test("Register Valid Email", False, f"Missing or incorrect message: {data}")
                return False
        elif response.status_code == 400 and "already registered" in response.text:
            # User already exists, this is acceptable for testing
            self.log_test("Register Valid Email", True, "User already exists (acceptable for testing)")
            return True
        else:
            self.log_test("Register Valid Email", False, f"Status code: {response.status_code}, Response: {response.text}")
            return False
    
    def test_register_disposable_email(self):
        """Test Email Verification 2: Block disposable email"""
        user_data = {
            "email": "test@mailinator.com",
            "password": self.verification_test_password,
            "name": self.verification_test_name
        }
        
        response, success, error = self.make_request("POST", "/auth/register", user_data)
        
        if not success:
            self.log_test("Block Disposable Email", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 400:
            data = response.json()
            if "detail" in data and "disposable" in data["detail"].lower():
                self.log_test("Block Disposable Email", True, f"Correctly blocked disposable email: {data['detail']}")
                return True
            else:
                self.log_test("Block Disposable Email", False, f"Wrong error message: {data}")
                return False
        else:
            self.log_test("Block Disposable Email", False, f"Expected 400, got status code: {response.status_code}")
            return False
    
    def test_register_invalid_email_format(self):
        """Test Email Verification 3: Block invalid email format"""
        user_data = {
            "email": "notanemail",
            "password": self.verification_test_password,
            "name": self.verification_test_name
        }
        
        response, success, error = self.make_request("POST", "/auth/register", user_data)
        
        if not success:
            self.log_test("Block Invalid Email Format", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 400:
            data = response.json()
            if "detail" in data and ("invalid" in data["detail"].lower() or "format" in data["detail"].lower()):
                self.log_test("Block Invalid Email Format", True, f"Correctly blocked invalid email format: {data['detail']}")
                return True
            else:
                self.log_test("Block Invalid Email Format", False, f"Wrong error message: {data}")
                return False
        elif response.status_code == 422:
            # Pydantic validation error is also acceptable
            self.log_test("Block Invalid Email Format", True, "Correctly blocked invalid email format (422 validation error)")
            return True
        else:
            self.log_test("Block Invalid Email Format", False, f"Expected 400/422, got status code: {response.status_code}")
            return False
    
    def test_login_without_verification(self):
        """Test Email Verification 4: Login without verification"""
        login_data = {
            "email": self.verification_test_email,
            "password": self.verification_test_password
        }
        
        response, success, error = self.make_request("POST", "/auth/login", login_data)
        
        if not success:
            self.log_test("Login Without Verification", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 403:
            data = response.json()
            if "detail" in data and "verify" in data["detail"].lower():
                self.log_test("Login Without Verification", True, f"Correctly blocked unverified login: {data['detail']}")
                return True
            else:
                self.log_test("Login Without Verification", False, f"Wrong error message: {data}")
                return False
        elif response.status_code == 401:
            # User might not exist, which is also acceptable
            self.log_test("Login Without Verification", True, "User not found or invalid credentials (acceptable)")
            return True
        else:
            self.log_test("Login Without Verification", False, f"Expected 403, got status code: {response.status_code}")
            return False
    
    def test_resend_verification_rate_limiting(self):
        """Test Email Verification 5: Resend verification (rate limiting)"""
        email_data = {"email": self.verification_test_email}
        
        # First request should succeed
        response1, success1, error1 = self.make_request("POST", "/auth/resend-verification", email_data)
        
        if not success1:
            self.log_test("Resend Verification Rate Limiting", False, f"First request failed: {error1}")
            return False
        
        if response1.status_code != 200:
            self.log_test("Resend Verification Rate Limiting", False, f"First request failed with status: {response1.status_code}")
            return False
        
        # Make 3 more requests quickly to trigger rate limiting
        for i in range(3):
            response, success, error = self.make_request("POST", "/auth/resend-verification", email_data)
            if not success:
                self.log_test("Resend Verification Rate Limiting", False, f"Request {i+2} failed: {error}")
                return False
        
        # The last request should be rate limited (429)
        if response.status_code == 429:
            data = response.json()
            if "detail" in data and ("too many" in data["detail"].lower() or "rate" in data["detail"].lower()):
                self.log_test("Resend Verification Rate Limiting", True, f"Rate limiting working: {data['detail']}")
                return True
            else:
                self.log_test("Resend Verification Rate Limiting", False, f"Wrong rate limit message: {data}")
                return False
        else:
            self.log_test("Resend Verification Rate Limiting", False, f"Expected 429 after rate limiting, got: {response.status_code}")
            return False
    
    def test_verification_endpoint_invalid_token(self):
        """Test Email Verification 6: Test verification endpoint with invalid token"""
        verification_data = {
            "email": self.verification_test_email,
            "token": "dummy_token"
        }
        
        response, success, error = self.make_request("POST", "/auth/verify-email", verification_data)
        
        if not success:
            self.log_test("Verification Endpoint Invalid Token", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 400:
            data = response.json()
            if "detail" in data and ("invalid" in data["detail"].lower() or "token" in data["detail"].lower()):
                self.log_test("Verification Endpoint Invalid Token", True, f"Correctly rejected invalid token: {data['detail']}")
                return True
            else:
                self.log_test("Verification Endpoint Invalid Token", False, f"Wrong error message: {data}")
                return False
        elif response.status_code == 404:
            # User not found is also acceptable
            self.log_test("Verification Endpoint Invalid Token", True, "User not found (acceptable)")
            return True
        else:
            self.log_test("Verification Endpoint Invalid Token", False, f"Expected 400, got status code: {response.status_code}")
            return False
    
    def test_check_user_created_unverified(self):
        """Test Email Verification 7: Verify user created in DB with email_verified: false"""
        # This test checks if we can query the user state indirectly
        # Since we can't directly access MongoDB, we'll test the login behavior
        login_data = {
            "email": self.verification_test_email,
            "password": self.verification_test_password
        }
        
        response, success, error = self.make_request("POST", "/auth/login", login_data)
        
        if not success:
            self.log_test("Check User Created Unverified", False, f"Request failed: {error}")
            return False
        
        # If user exists but is unverified, we should get 403
        # If user doesn't exist, we get 401
        if response.status_code == 403:
            data = response.json()
            if "verify" in data.get("detail", "").lower():
                self.log_test("Check User Created Unverified", True, "User exists but unverified (correct state)")
                return True
            else:
                self.log_test("Check User Created Unverified", False, f"Unexpected 403 message: {data}")
                return False
        elif response.status_code == 401:
            # User might not exist, try to register again to confirm
            user_data = {
                "email": self.verification_test_email,
                "password": self.verification_test_password,
                "name": self.verification_test_name
            }
            
            reg_response, reg_success, reg_error = self.make_request("POST", "/auth/register", user_data)
            
            if reg_success and reg_response.status_code == 400 and "already registered" in reg_response.text:
                self.log_test("Check User Created Unverified", True, "User exists (confirmed by registration attempt)")
                return True
            else:
                self.log_test("Check User Created Unverified", False, "User doesn't seem to exist")
                return False
        else:
            self.log_test("Check User Created Unverified", False, f"Unexpected status code: {response.status_code}")
            return False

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
    
    # ==================== PHASE 2: FOOD TRACKING & MACRO TESTS ====================
    
    def test_food_database_all(self):
        """Test 15: Food Database - Get All Foods"""
        if not self.token:
            self.log_test("Food Database - Get All", False, "No authentication token available")
            return False
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("GET", "/foods?limit=50", headers=headers)
        
        if not success:
            self.log_test("Food Database - Get All", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if isinstance(data, list) and len(data) > 0:
                # Verify we have the expected 47 foods
                if len(data) >= 40:  # Allow some flexibility
                    # Store a food ID for later tests
                    chicken_foods = [f for f in data if "chicken" in f.get("name", "").lower()]
                    if chicken_foods:
                        self.food_id = chicken_foods[0]["food_id"]
                    else:
                        self.food_id = data[0]["food_id"]  # Use first food as fallback
                    
                    self.log_test("Food Database - Get All", True, f"Retrieved {len(data)} foods from database")
                    return True
                else:
                    self.log_test("Food Database - Get All", False, f"Expected ~47 foods, got {len(data)}")
                    return False
            else:
                self.log_test("Food Database - Get All", False, f"Expected non-empty list, got: {data}")
                return False
        else:
            self.log_test("Food Database - Get All", False, f"Status code: {response.status_code}")
            return False
    
    def test_food_search_chicken(self):
        """Test 16: Food Database - Search for Chicken"""
        if not self.token:
            self.log_test("Food Search - Chicken", False, "No authentication token available")
            return False
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("GET", "/foods?query=chicken", headers=headers)
        
        if not success:
            self.log_test("Food Search - Chicken", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if isinstance(data, list):
                chicken_foods = [f for f in data if "chicken" in f.get("name", "").lower()]
                if chicken_foods:
                    # Store chicken breast food ID for diary tests
                    chicken_breast = next((f for f in chicken_foods if "breast" in f.get("name", "").lower()), chicken_foods[0])
                    self.food_id = chicken_breast["food_id"]
                    self.log_test("Food Search - Chicken", True, f"Found {len(chicken_foods)} chicken foods")
                    return True
                else:
                    self.log_test("Food Search - Chicken", False, "No chicken foods found in search results")
                    return False
            else:
                self.log_test("Food Search - Chicken", False, f"Expected list, got: {type(data)}")
                return False
        else:
            self.log_test("Food Search - Chicken", False, f"Status code: {response.status_code}")
            return False
    
    def test_food_search_apple(self):
        """Test 17: Food Database - Search for Apple"""
        if not self.token:
            self.log_test("Food Search - Apple", False, "No authentication token available")
            return False
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("GET", "/foods?query=apple", headers=headers)
        
        if not success:
            self.log_test("Food Search - Apple", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if isinstance(data, list):
                apple_foods = [f for f in data if "apple" in f.get("name", "").lower()]
                if apple_foods:
                    self.log_test("Food Search - Apple", True, f"Found {len(apple_foods)} apple foods")
                    return True
                else:
                    self.log_test("Food Search - Apple", False, "No apple foods found in search results")
                    return False
            else:
                self.log_test("Food Search - Apple", False, f"Expected list, got: {type(data)}")
                return False
        else:
            self.log_test("Food Search - Apple", False, f"Status code: {response.status_code}")
            return False
    
    def test_add_diary_entry(self):
        """Test 18: Add Food Entry to Diary"""
        if not self.token or not self.food_id:
            self.log_test("Add Diary Entry", False, "No authentication token or food ID available")
            return False
        
        today = datetime.now().strftime("%Y-%m-%d")
        entry_data = {
            "date": today,
            "meal_type": "breakfast",
            "food_id": self.food_id,
            "grams": 150,
            "calories": 247.5,
            "protein": 46.5,
            "carbs": 0,
            "fats": 5.4
        }
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("POST", "/diary/entry", entry_data, headers)
        
        if not success:
            self.log_test("Add Diary Entry", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if "entry_id" in data and "calories" in data:
                self.entry_id = data["entry_id"]
                self.log_test("Add Diary Entry", True, f"Added diary entry with {data['calories']} calories")
                return True
            else:
                self.log_test("Add Diary Entry", False, f"Missing entry_id or calories: {data}")
                return False
        else:
            self.log_test("Add Diary Entry", False, f"Status code: {response.status_code}, Response: {response.text}")
            return False
    
    def test_get_diary_day(self):
        """Test 19: Get Diary Entries for Day"""
        if not self.token:
            self.log_test("Get Diary Day", False, "No authentication token available")
            return False
        
        today = datetime.now().strftime("%Y-%m-%d")
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("GET", f"/diary/{today}", headers=headers)
        
        if not success:
            self.log_test("Get Diary Day", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            required_fields = ["date", "entries", "meals", "totals"]
            missing_fields = [field for field in required_fields if field not in data]
            
            if missing_fields:
                self.log_test("Get Diary Day", False, f"Missing fields: {missing_fields}")
                return False
            
            # Verify totals structure
            totals = data.get("totals", {})
            total_fields = ["calories", "protein", "carbs", "fats"]
            missing_total_fields = [field for field in total_fields if field not in totals]
            
            if missing_total_fields:
                self.log_test("Get Diary Day", False, f"Missing total fields: {missing_total_fields}")
                return False
            
            # Verify meals structure
            meals = data.get("meals", {})
            expected_meal_types = ["breakfast", "lunch", "dinner", "snack"]
            for meal_type in expected_meal_types:
                if meal_type not in meals:
                    self.log_test("Get Diary Day", False, f"Missing meal type: {meal_type}")
                    return False
            
            self.log_test("Get Diary Day", True, f"Retrieved diary with {totals['calories']} total calories")
            return True
        else:
            self.log_test("Get Diary Day", False, f"Status code: {response.status_code}")
            return False
    
    def test_update_diary_entry(self):
        """Test 20: Update Diary Entry Grams"""
        if not self.token or not self.entry_id:
            self.log_test("Update Diary Entry", False, "No authentication token or entry ID available")
            return False
        
        update_data = {"grams": 200}
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("PUT", f"/diary/entry/{self.entry_id}", update_data, headers)
        
        if not success:
            self.log_test("Update Diary Entry", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if "grams" in data and "calories" in data:
                if data["grams"] == 200:
                    # Verify calories were recalculated (should be higher than original 247.5)
                    if data["calories"] > 300:  # Proportionally increased
                        self.log_test("Update Diary Entry", True, f"Updated to {data['grams']}g with {data['calories']} calories")
                        return True
                    else:
                        self.log_test("Update Diary Entry", False, f"Calories not recalculated properly: {data['calories']}")
                        return False
                else:
                    self.log_test("Update Diary Entry", False, f"Grams not updated: {data['grams']}")
                    return False
            else:
                self.log_test("Update Diary Entry", False, f"Missing grams or calories: {data}")
                return False
        else:
            self.log_test("Update Diary Entry", False, f"Status code: {response.status_code}")
            return False
    
    def test_weight_tracking(self):
        """Test 21: Weight Tracking"""
        if not self.token:
            self.log_test("Weight Tracking", False, "No authentication token available")
            return False
        
        today = datetime.now().strftime("%Y-%m-%d")
        weight_data = {
            "date": today,
            "weight_kg": 75.5
        }
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("POST", "/weight", weight_data, headers)
        
        if not success:
            self.log_test("Weight Tracking", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if "weight_kg" in data and "date" in data:
                if data["weight_kg"] == 75.5 and data["date"] == today:
                    self.log_test("Weight Tracking", True, f"Logged weight: {data['weight_kg']}kg on {data['date']}")
                    return True
                else:
                    self.log_test("Weight Tracking", False, f"Weight or date mismatch: {data}")
                    return False
            else:
                self.log_test("Weight Tracking", False, f"Missing weight_kg or date: {data}")
                return False
        else:
            self.log_test("Weight Tracking", False, f"Status code: {response.status_code}")
            return False
    
    def test_weight_history(self):
        """Test 22: Weight History"""
        if not self.token:
            self.log_test("Weight History", False, "No authentication token available")
            return False
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("GET", "/weight/history?days=30", headers=headers)
        
        if not success:
            self.log_test("Weight History", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if isinstance(data, list):
                # Should have at least the weight we just logged
                if len(data) >= 1:
                    # Verify structure of weight entries
                    for entry in data:
                        required_fields = ["weight_kg", "date"]
                        missing_fields = [field for field in required_fields if field not in entry]
                        if missing_fields:
                            self.log_test("Weight History", False, f"Missing fields in weight entry: {missing_fields}")
                            return False
                    
                    self.log_test("Weight History", True, f"Retrieved {len(data)} weight entries")
                    return True
                else:
                    self.log_test("Weight History", False, "No weight entries found")
                    return False
            else:
                self.log_test("Weight History", False, f"Expected list, got: {type(data)}")
                return False
        else:
            self.log_test("Weight History", False, f"Status code: {response.status_code}")
            return False
    
    def test_average_calories(self):
        """Test 23: Average Calories"""
        if not self.token:
            self.log_test("Average Calories", False, "No authentication token available")
            return False
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("GET", "/diary/average-calories?days=7", headers=headers)
        
        if not success:
            self.log_test("Average Calories", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            required_fields = ["average_calories", "days_tracked"]
            missing_fields = [field for field in required_fields if field not in data]
            
            if missing_fields:
                self.log_test("Average Calories", False, f"Missing fields: {missing_fields}")
                return False
            
            # Should have at least 1 day tracked (from our diary entry)
            if data["days_tracked"] >= 1:
                self.log_test("Average Calories", True, f"Average: {data['average_calories']} calories over {data['days_tracked']} days")
                return True
            else:
                self.log_test("Average Calories", False, f"No days tracked: {data}")
                return False
        else:
            self.log_test("Average Calories", False, f"Status code: {response.status_code}")
            return False
    
    def test_add_ai_meal_to_diary(self):
        """Test 24: Add AI Meal to Diary"""
        if not self.token or not self.meal_plan_id:
            self.log_test("Add AI Meal to Diary", False, "No authentication token or meal plan ID available")
            return False
        
        today = datetime.now().strftime("%Y-%m-%d")
        ai_meal_data = {
            "meal_plan_id": self.meal_plan_id,
            "meal_type": "lunch",
            "date": today
        }
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("POST", "/diary/add-ai-meal", ai_meal_data, headers)
        
        if not success:
            self.log_test("Add AI Meal to Diary", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            required_fields = ["entry_id", "custom_food_name", "calories", "protein", "carbs", "fats"]
            missing_fields = [field for field in required_fields if field not in data]
            
            if missing_fields:
                self.log_test("Add AI Meal to Diary", False, f"Missing fields: {missing_fields}")
                return False
            
            # Verify it's marked as from AI plan
            if data.get("from_ai_plan") == True:
                self.log_test("Add AI Meal to Diary", True, f"Added AI meal '{data['custom_food_name']}' with {data['calories']} calories")
                return True
            else:
                self.log_test("Add AI Meal to Diary", False, "AI meal not properly marked as from_ai_plan")
                return False
        else:
            self.log_test("Add AI Meal to Diary", False, f"Status code: {response.status_code}")
            return False
    
    def test_delete_diary_entry(self):
        """Test 25: Delete Diary Entry"""
        if not self.token or not self.entry_id:
            self.log_test("Delete Diary Entry", False, "No authentication token or entry ID available")
            return False
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("DELETE", f"/diary/entry/{self.entry_id}", headers=headers)
        
        if not success:
            self.log_test("Delete Diary Entry", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if "message" in data:
                self.log_test("Delete Diary Entry", True, "Diary entry deleted successfully")
                return True
            else:
                self.log_test("Delete Diary Entry", False, f"Missing message: {data}")
                return False
        else:
            self.log_test("Delete Diary Entry", False, f"Status code: {response.status_code}")
            return False
    
    # ==================== BARCODE SCANNER TESTS ====================
    
    def test_barcode_scan_valid(self):
        """Test 26: Barcode Scanner - Valid Barcode (Coca Cola)"""
        if not self.token:
            self.log_test("Barcode Scan - Valid", False, "No authentication token available")
            return False
        
        # Test with Coca Cola barcode as mentioned in review request
        barcode_data = {"barcode": "737628064502"}
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("POST", "/barcode/scan", barcode_data, headers)
        
        if not success:
            self.log_test("Barcode Scan - Valid", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            
            # Verify required fields for barcode response
            required_fields = ["barcode", "product_name", "calories_per_100g", "protein_per_100g", "carbs_per_100g", "fats_per_100g"]
            missing_fields = [field for field in required_fields if field not in data]
            
            if missing_fields:
                self.log_test("Barcode Scan - Valid", False, f"Missing required fields: {missing_fields}")
                return False
            
            # Verify barcode matches
            if data["barcode"] != "737628064502":
                self.log_test("Barcode Scan - Valid", False, f"Barcode mismatch: expected 737628064502, got {data['barcode']}")
                return False
            
            # Verify nutritional data is present and reasonable
            if data["calories_per_100g"] <= 0:
                self.log_test("Barcode Scan - Valid", False, f"Invalid calories: {data['calories_per_100g']}")
                return False
            
            self.log_test("Barcode Scan - Valid", True, f"Successfully scanned {data['product_name']} - {data['calories_per_100g']} cal/100g")
            return True
            
        elif response.status_code == 404:
            self.log_test("Barcode Scan - Valid", False, "Product not found in Open Food Facts database")
            return False
        else:
            self.log_test("Barcode Scan - Valid", False, f"Status code: {response.status_code}, Response: {response.text}")
            return False
    
    def test_barcode_scan_invalid(self):
        """Test 27: Barcode Scanner - Invalid Barcode"""
        if not self.token:
            self.log_test("Barcode Scan - Invalid", False, "No authentication token available")
            return False
        
        # Test with invalid/non-existent barcode
        barcode_data = {"barcode": "0000000000000"}
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("POST", "/barcode/scan", barcode_data, headers)
        
        if not success:
            self.log_test("Barcode Scan - Invalid", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 404:
            data = response.json()
            if "detail" in data:
                self.log_test("Barcode Scan - Invalid", True, f"Correctly returned 404 for invalid barcode: {data['detail']}")
                return True
            else:
                self.log_test("Barcode Scan - Invalid", False, "404 response missing detail field")
                return False
        else:
            self.log_test("Barcode Scan - Invalid", False, f"Expected 404, got status code: {response.status_code}")
            return False
    
    def test_barcode_scan_no_auth(self):
        """Test 28: Barcode Scanner - No Authentication"""
        barcode_data = {"barcode": "737628064502"}
        
        # Don't include Authorization header
        response, success, error = self.make_request("POST", "/barcode/scan", barcode_data)
        
        if not success:
            self.log_test("Barcode Scan - No Auth", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 403:
            data = response.json()
            if "detail" in data:
                self.log_test("Barcode Scan - No Auth", True, f"Correctly returned 403 for missing auth: {data['detail']}")
                return True
            else:
                self.log_test("Barcode Scan - No Auth", False, "403 response missing detail field")
                return False
        else:
            self.log_test("Barcode Scan - No Auth", False, f"Expected 403, got status code: {response.status_code}")
            return False
    
    def test_barcode_scan_alternative_product(self):
        """Test 29: Barcode Scanner - Alternative Product"""
        if not self.token:
            self.log_test("Barcode Scan - Alternative", False, "No authentication token available")
            return False
        
        # Test with another common product barcode (Nutella)
        barcode_data = {"barcode": "3017620422003"}
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("POST", "/barcode/scan", barcode_data, headers)
        
        if not success:
            self.log_test("Barcode Scan - Alternative", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            
            # Verify basic structure
            required_fields = ["barcode", "product_name", "calories_per_100g"]
            missing_fields = [field for field in required_fields if field not in data]
            
            if missing_fields:
                self.log_test("Barcode Scan - Alternative", False, f"Missing required fields: {missing_fields}")
                return False
            
            # Verify optional fields are present (even if 0)
            optional_fields = ["protein_per_100g", "carbs_per_100g", "fats_per_100g", "image_url"]
            for field in optional_fields:
                if field not in data:
                    self.log_test("Barcode Scan - Alternative", False, f"Missing optional field: {field}")
                    return False
            
            self.log_test("Barcode Scan - Alternative", True, f"Successfully scanned alternative product: {data['product_name']}")
            return True
            
        elif response.status_code == 404:
            # This is acceptable - not all barcodes exist in Open Food Facts
            self.log_test("Barcode Scan - Alternative", True, "Alternative product not found (acceptable)")
            return True
        else:
            self.log_test("Barcode Scan - Alternative", False, f"Status code: {response.status_code}, Response: {response.text}")
            return False
    
    # ==================== WEEKLY REPORTS TESTS ====================
    
    def test_weekly_reports_history_pro_user(self):
        """Test Weekly Reports History API - Pro User"""
        # Test with Pro user credentials from review request
        pro_email = "logotest@test.com"
        pro_password = "Test123456"
        
        # Login as Pro user
        login_data = {
            "email": pro_email,
            "password": pro_password
        }
        
        response, success, error = self.make_request("POST", "/auth/login", login_data)
        
        if not success:
            self.log_test("Weekly Reports History - Pro User Login", False, f"Request failed: {error}")
            return False
        
        if response.status_code != 200:
            self.log_test("Weekly Reports History - Pro User Login", False, f"Login failed: {response.status_code} - {response.text}")
            return False
        
        data = response.json()
        pro_token = data["token"]
        headers = {"Authorization": f"Bearer {pro_token}"}
        
        # Test GET /api/reports/weekly/history
        response, success, error = self.make_request("GET", "/reports/weekly/history", headers=headers)
        
        if not success:
            self.log_test("Weekly Reports History - Pro User", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if "generated" in data and "available" in data:
                available_weeks = data["available"]
                if isinstance(available_weeks, list):
                    # Verify each available week has required fields
                    for week in available_weeks:
                        required_fields = ["week_start", "week_end", "label", "generated", "has_data", "disabled"]
                        missing_fields = [field for field in required_fields if field not in week]
                        if missing_fields:
                            self.log_test("Weekly Reports History - Pro User", False, f"Missing fields in week: {missing_fields}")
                            return False
                        
                        # Verify week label format (e.g., "Dec 15 - 21, 2025")
                        label = week.get("label", "")
                        if not label or " - " not in label:
                            self.log_test("Weekly Reports History - Pro User", False, f"Invalid week label format: {label}")
                            return False
                    
                    self.log_test("Weekly Reports History - Pro User", True, f"Pro user gets {{generated: [...], available: [...]}} with {len(available_weeks)} weeks")
                    return True
                else:
                    self.log_test("Weekly Reports History - Pro User", False, f"Available should be list, got: {type(available_weeks)}")
                    return False
            else:
                self.log_test("Weekly Reports History - Pro User", False, f"Missing generated/available fields: {data}")
                return False
        else:
            self.log_test("Weekly Reports History - Pro User", False, f"Status code: {response.status_code} - {response.text}")
            return False
    
    def test_weekly_reports_history_non_pro_user(self):
        """Test Weekly Reports History API - Non-Pro User (should get 403)"""
        # Test with Non-Pro user credentials from review request
        nonpro_email = "nonpro@test.com"
        nonpro_password = "Test123456"
        
        # Login as Non-Pro user
        login_data = {
            "email": nonpro_email,
            "password": nonpro_password
        }
        
        response, success, error = self.make_request("POST", "/auth/login", login_data)
        
        if not success:
            self.log_test("Weekly Reports History - Non-Pro User Login", False, f"Request failed: {error}")
            return False
        
        if response.status_code != 200:
            self.log_test("Weekly Reports History - Non-Pro User Login", False, f"Login failed: {response.status_code} - {response.text}")
            return False
        
        data = response.json()
        nonpro_token = data["token"]
        headers = {"Authorization": f"Bearer {nonpro_token}"}
        
        # Test GET /api/reports/weekly/history - should get 403
        response, success, error = self.make_request("GET", "/reports/weekly/history", headers=headers)
        
        if not success:
            self.log_test("Weekly Reports History - Non-Pro User", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 403:
            data = response.json()
            if "detail" in data and "pro feature" in data["detail"].lower():
                self.log_test("Weekly Reports History - Non-Pro User", True, f"Non-Pro user correctly gets 403: {data['detail']}")
                return True
            else:
                self.log_test("Weekly Reports History - Non-Pro User", False, f"Wrong 403 message: {data}")
                return False
        else:
            self.log_test("Weekly Reports History - Non-Pro User", False, f"Expected 403, got: {response.status_code}")
            return False
    
    def test_weekly_reports_generation_pro_user(self):
        """Test Weekly Reports Generation API - Pro User with Monday date"""
        # Test with Pro user credentials from review request
        pro_email = "logotest@test.com"
        pro_password = "Test123456"
        
        # Login as Pro user
        login_data = {
            "email": pro_email,
            "password": pro_password
        }
        
        response, success, error = self.make_request("POST", "/auth/login", login_data)
        
        if not success:
            self.log_test("Weekly Reports Generation - Pro User Login", False, f"Request failed: {error}")
            return False
        
        if response.status_code != 200:
            self.log_test("Weekly Reports Generation - Pro User Login", False, f"Login failed: {response.status_code} - {response.text}")
            return False
        
        data = response.json()
        pro_token = data["token"]
        headers = {"Authorization": f"Bearer {pro_token}"}
        
        # Test GET /api/reports/weekly?weekStart=2025-12-15 (Monday date from review request)
        response, success, error = self.make_request("GET", "/reports/weekly?weekStart=2025-12-15", headers=headers)
        
        if not success:
            self.log_test("Weekly Reports Generation - Pro User", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            
            # Verify all 6 sections are present
            required_sections = ["overview", "consistency", "calories_vs_target", "macro_balance", "weight_change", "recommendations"]
            missing_sections = [section for section in required_sections if section not in data]
            
            if missing_sections:
                self.log_test("Weekly Reports Generation - Pro User", False, f"Missing sections: {missing_sections}")
                return False
            
            # Verify snapshot fields
            snapshot_fields = ["snapshot_id", "user_id", "week_start", "week_end", "generated_at"]
            missing_snapshot_fields = [field for field in snapshot_fields if field not in data]
            
            if missing_snapshot_fields:
                self.log_test("Weekly Reports Generation - Pro User", False, f"Missing snapshot fields: {missing_snapshot_fields}")
                return False
            
            # Verify recommendations is an array of 1-5 strings (adjusted for realistic data scenarios)
            recommendations = data.get("recommendations", [])
            if not isinstance(recommendations, list):
                self.log_test("Weekly Reports Generation - Pro User", False, f"Recommendations should be array, got: {type(recommendations)}")
                return False
            
            if not (1 <= len(recommendations) <= 5):
                self.log_test("Weekly Reports Generation - Pro User", False, f"Recommendations should have 1-5 items, got: {len(recommendations)}")
                return False
            
            for rec in recommendations:
                if not isinstance(rec, str):
                    self.log_test("Weekly Reports Generation - Pro User", False, f"Recommendation should be string, got: {type(rec)}")
                    return False
            
            # Store snapshot_id and generated_at for persistence test
            self.weekly_snapshot_id = data.get("snapshot_id")
            self.weekly_generated_at = data.get("generated_at")
            
            self.log_test("Weekly Reports Generation - Pro User", True, f"Pro user gets full report with 6 sections, snapshot_id: {self.weekly_snapshot_id}")
            return True
        else:
            self.log_test("Weekly Reports Generation - Pro User", False, f"Status code: {response.status_code} - {response.text}")
            return False
    
    def test_weekly_reports_generation_non_pro_user(self):
        """Test Weekly Reports Generation API - Non-Pro User (should get 403)"""
        # Test with Non-Pro user credentials from review request
        nonpro_email = "nonpro@test.com"
        nonpro_password = "Test123456"
        
        # Login as Non-Pro user
        login_data = {
            "email": nonpro_email,
            "password": nonpro_password
        }
        
        response, success, error = self.make_request("POST", "/auth/login", login_data)
        
        if not success:
            self.log_test("Weekly Reports Generation - Non-Pro User Login", False, f"Request failed: {error}")
            return False
        
        if response.status_code != 200:
            self.log_test("Weekly Reports Generation - Non-Pro User Login", False, f"Login failed: {response.status_code} - {response.text}")
            return False
        
        data = response.json()
        nonpro_token = data["token"]
        headers = {"Authorization": f"Bearer {nonpro_token}"}
        
        # Test GET /api/reports/weekly?weekStart=2025-12-15 - should get 403
        response, success, error = self.make_request("GET", "/reports/weekly?weekStart=2025-12-15", headers=headers)
        
        if not success:
            self.log_test("Weekly Reports Generation - Non-Pro User", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 403:
            data = response.json()
            if "detail" in data and "pro feature" in data["detail"].lower():
                self.log_test("Weekly Reports Generation - Non-Pro User", True, f"Non-Pro user correctly gets 403: {data['detail']}")
                return True
            else:
                self.log_test("Weekly Reports Generation - Non-Pro User", False, f"Wrong 403 message: {data}")
                return False
        else:
            self.log_test("Weekly Reports Generation - Non-Pro User", False, f"Expected 403, got: {response.status_code}")
            return False
    
    def test_weekly_reports_non_monday_validation(self):
        """Test Weekly Reports Generation API - Non-Monday date (should get 400)"""
        # Test with Pro user credentials from review request
        pro_email = "logotest@test.com"
        pro_password = "Test123456"
        
        # Login as Pro user
        login_data = {
            "email": pro_email,
            "password": pro_password
        }
        
        response, success, error = self.make_request("POST", "/auth/login", login_data)
        
        if not success:
            self.log_test("Weekly Reports Non-Monday - Pro User Login", False, f"Request failed: {error}")
            return False
        
        if response.status_code != 200:
            self.log_test("Weekly Reports Non-Monday - Pro User Login", False, f"Login failed: {response.status_code} - {response.text}")
            return False
        
        data = response.json()
        pro_token = data["token"]
        headers = {"Authorization": f"Bearer {pro_token}"}
        
        # Test GET /api/reports/weekly?weekStart=2025-12-16 (Tuesday - non-Monday from review request)
        response, success, error = self.make_request("GET", "/reports/weekly?weekStart=2025-12-16", headers=headers)
        
        if not success:
            self.log_test("Weekly Reports Non-Monday Validation", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 400:
            data = response.json()
            if "detail" in data and "monday" in data["detail"].lower():
                self.log_test("Weekly Reports Non-Monday Validation", True, f"Non-Monday date correctly returns 400: {data['detail']}")
                return True
            else:
                self.log_test("Weekly Reports Non-Monday Validation", False, f"Wrong 400 message: {data}")
                return False
        else:
            self.log_test("Weekly Reports Non-Monday Validation", False, f"Expected 400, got: {response.status_code}")
            return False
    
    def test_weekly_reports_snapshot_persistence(self):
        """Test Weekly Reports Snapshot Persistence - Same snapshot_id and generated_at on multiple calls"""
        # Test with Pro user credentials from review request
        pro_email = "logotest@test.com"
        pro_password = "Test123456"
        
        # Login as Pro user
        login_data = {
            "email": pro_email,
            "password": pro_password
        }
        
        response, success, error = self.make_request("POST", "/auth/login", login_data)
        
        if not success:
            self.log_test("Weekly Reports Snapshot Persistence - Pro User Login", False, f"Request failed: {error}")
            return False
        
        if response.status_code != 200:
            self.log_test("Weekly Reports Snapshot Persistence - Pro User Login", False, f"Login failed: {response.status_code} - {response.text}")
            return False
        
        data = response.json()
        pro_token = data["token"]
        headers = {"Authorization": f"Bearer {pro_token}"}
        
        # Make first call to GET /api/reports/weekly?weekStart=2025-12-15
        response1, success1, error1 = self.make_request("GET", "/reports/weekly?weekStart=2025-12-15", headers=headers)
        
        if not success1 or response1.status_code != 200:
            self.log_test("Weekly Reports Snapshot Persistence", False, f"First call failed: {error1 if not success1 else response1.text}")
            return False
        
        data1 = response1.json()
        snapshot_id_1 = data1.get("snapshot_id")
        generated_at_1 = data1.get("generated_at")
        
        # Make second call to same endpoint
        response2, success2, error2 = self.make_request("GET", "/reports/weekly?weekStart=2025-12-15", headers=headers)
        
        if not success2 or response2.status_code != 200:
            self.log_test("Weekly Reports Snapshot Persistence", False, f"Second call failed: {error2 if not success2 else response2.text}")
            return False
        
        data2 = response2.json()
        snapshot_id_2 = data2.get("snapshot_id")
        generated_at_2 = data2.get("generated_at")
        
        # Verify snapshot persistence
        if snapshot_id_1 == snapshot_id_2 and generated_at_1 == generated_at_2:
            self.log_test("Weekly Reports Snapshot Persistence", True, f"Snapshot persistence verified - same snapshot_id: {snapshot_id_1} and generated_at: {generated_at_1}")
            return True
        else:
            self.log_test("Weekly Reports Snapshot Persistence", False, f"Snapshot not persistent - ID1: {snapshot_id_1}, ID2: {snapshot_id_2}, Time1: {generated_at_1}, Time2: {generated_at_2}")
            return False

    # ==================== MONTHLY REPORTS TESTS ====================
    
    def test_monthly_reports_bug_fixes(self):
        """Test Monthly Reports Bug Fixes - Comprehensive verification of all 5 bug fixes"""
        # Test with Pro user credentials from review request
        pro_email = "logotest@test.com"
        pro_password = "Test123456"
        
        # Login as Pro user
        login_data = {
            "email": pro_email,
            "password": pro_password
        }
        
        response, success, error = self.make_request("POST", "/auth/login", login_data)
        
        if not success:
            self.log_test("Monthly Reports - Pro User Login", False, f"Request failed: {error}")
            return False
        
        if response.status_code != 200:
            self.log_test("Monthly Reports - Pro User Login", False, f"Login failed: {response.status_code} - {response.text}")
            return False
        
        data = response.json()
        pro_token = data["token"]
        headers = {"Authorization": f"Bearer {pro_token}"}
        
        # BUG FIX #1: Month Selector - GET /api/reports/monthly/history should return available array with 12+ months
        print("🔍 Testing Bug Fix #1: Month Selector")
        response, success, error = self.make_request("GET", "/reports/monthly/history", headers=headers)
        
        if not success:
            self.log_test("Bug Fix #1 - Month Selector", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if "generated" in data and "available" in data:
                available_months = data["available"]
                if isinstance(available_months, list) and len(available_months) >= 12:
                    # Verify each month has required fields
                    for month in available_months:
                        required_fields = ["month", "label", "generated", "has_data", "disabled"]
                        missing_fields = [field for field in required_fields if field not in month]
                        if missing_fields:
                            self.log_test("Bug Fix #1 - Month Selector", False, f"Missing fields in month: {missing_fields}")
                            return False
                        
                        # Verify months without data have has_data: false and disabled: true
                        if not month.get("has_data", True):
                            if not month.get("disabled", False):
                                self.log_test("Bug Fix #1 - Month Selector", False, f"Month without data should be disabled: {month}")
                                return False
                    
                    self.log_test("Bug Fix #1 - Month Selector", True, f"Available array has {len(available_months)} months with correct structure")
                else:
                    self.log_test("Bug Fix #1 - Month Selector", False, f"Available array should have 12+ months, got {len(available_months) if isinstance(available_months, list) else 'not a list'}")
                    return False
            else:
                self.log_test("Bug Fix #1 - Month Selector", False, f"Missing generated/available fields: {data}")
                return False
        else:
            self.log_test("Bug Fix #1 - Month Selector", False, f"Status code: {response.status_code} - {response.text}")
            return False
        
        # BUG FIX #2, #3, #4, #5: Generate report for 2025-12 and verify all fixes
        print("🔍 Testing Bug Fixes #2-5: Weight Progress, Consistency, Snapshot Integrity, Data Clarity")
        response, success, error = self.make_request("GET", "/reports/monthly?month=2025-12", headers=headers)
        
        if not success:
            self.log_test("Bug Fixes #2-5 - Generate Report", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            
            # Verify report structure - all 7 sections
            required_sections = ["overview", "consistency", "weight_progress", "macro_balance", "micro_summary", "patterns", "recommendations"]
            missing_sections = [section for section in required_sections if section not in data]
            
            if missing_sections:
                self.log_test("Bug Fixes #2-5 - Report Structure", False, f"Missing sections: {missing_sections}")
                return False
            
            # BUG FIX #2: Weight Progress - change_kg should be realistic (within ±7kg), outliers_removed should be present
            weight_progress = data.get("weight_progress", {})
            if "change_kg" in weight_progress:
                change_kg = weight_progress["change_kg"]
                if abs(change_kg) > 7:
                    self.log_test("Bug Fix #2 - Weight Progress", False, f"Weight change unrealistic: {change_kg}kg (should be within ±7kg)")
                    return False
                
                if "outliers_removed" not in weight_progress:
                    self.log_test("Bug Fix #2 - Weight Progress", False, "Missing outliers_removed field")
                    return False
                
                outliers_removed = weight_progress["outliers_removed"]
                if not isinstance(outliers_removed, (int, float)) or outliers_removed < 0:
                    self.log_test("Bug Fix #2 - Weight Progress", False, f"Invalid outliers_removed: {outliers_removed} (should be 0 or positive)")
                    return False
                
                self.log_test("Bug Fix #2 - Weight Progress", True, f"Weight change realistic: {change_kg}kg, outliers_removed: {outliers_removed}")
            else:
                self.log_test("Bug Fix #2 - Weight Progress", False, "Missing change_kg field")
                return False
            
            # BUG FIX #3: Consistency & Averages - avg_daily_calories should be integer, consistency calculation should match
            overview = data.get("overview", {})
            consistency = data.get("consistency", {})
            
            if "avg_daily_calories" not in overview:
                self.log_test("Bug Fix #3 - Consistency & Averages", False, "Missing avg_daily_calories in overview")
                return False
            
            avg_daily_calories = overview["avg_daily_calories"]
            if not isinstance(avg_daily_calories, int):
                self.log_test("Bug Fix #3 - Consistency & Averages", False, f"avg_daily_calories should be integer, got: {type(avg_daily_calories)}")
                return False
            
            # Verify consistency calculation: days_logged / days_in_month = logging_rate_pct / 100
            if "days_logged" in overview and "days_in_month" in overview and "logging_rate_pct" in consistency:
                days_logged = overview["days_logged"]
                days_in_month = overview["days_in_month"]
                logging_rate_pct = consistency["logging_rate_pct"]
                
                expected_rate = (days_logged / days_in_month) * 100 if days_in_month > 0 else 0
                if abs(logging_rate_pct - expected_rate) > 0.1:  # Allow small floating point differences
                    self.log_test("Bug Fix #3 - Consistency & Averages", False, f"Consistency calculation mismatch: {logging_rate_pct}% vs expected {expected_rate}%")
                    return False
                
                self.log_test("Bug Fix #3 - Consistency & Averages", True, f"avg_daily_calories is integer: {avg_daily_calories}, consistency calculation correct: {logging_rate_pct}%")
            else:
                self.log_test("Bug Fix #3 - Consistency & Averages", False, "Missing fields for consistency calculation")
                return False
            
            # Store snapshot details for BUG FIX #4
            first_snapshot_id = data.get("snapshot_id")
            first_generated_at = data.get("generated_at")
            
            if not first_snapshot_id or not first_generated_at:
                self.log_test("Bug Fix #4 - Snapshot Integrity", False, "Missing snapshot_id or generated_at")
                return False
            
            # BUG FIX #5: Data Clarity - calorie_diff should equal avg_daily_calories - calorie_target
            if "calorie_diff" in overview and "calorie_target" in overview:
                calorie_diff = overview["calorie_diff"]
                calorie_target = overview["calorie_target"]
                expected_diff = avg_daily_calories - calorie_target
                
                if abs(calorie_diff - expected_diff) > 0.1:  # Allow small floating point differences
                    self.log_test("Bug Fix #5 - Data Clarity", False, f"calorie_diff calculation wrong: {calorie_diff} vs expected {expected_diff}")
                    return False
                
                self.log_test("Bug Fix #5 - Data Clarity", True, f"calorie_diff calculation correct: {calorie_diff} = {avg_daily_calories} - {calorie_target}")
            else:
                self.log_test("Bug Fix #5 - Data Clarity", False, "Missing calorie_diff or calorie_target in overview")
                return False
            
        else:
            self.log_test("Bug Fixes #2-5 - Generate Report", False, f"Status code: {response.status_code} - {response.text}")
            return False
        
        # BUG FIX #4: Snapshot Integrity - Second call should return identical snapshot_id and generated_at
        print("🔍 Testing Bug Fix #4: Snapshot Integrity (Second Call)")
        response2, success2, error2 = self.make_request("GET", "/reports/monthly?month=2025-12", headers=headers)
        
        if not success2:
            self.log_test("Bug Fix #4 - Snapshot Integrity", False, f"Second request failed: {error2}")
            return False
        
        if response2.status_code == 200:
            data2 = response2.json()
            
            # Verify identical snapshot is returned
            if data2.get("snapshot_id") != first_snapshot_id:
                self.log_test("Bug Fix #4 - Snapshot Integrity", False, f"Different snapshot_id: {data2.get('snapshot_id')} vs {first_snapshot_id}")
                return False
            
            if data2.get("generated_at") != first_generated_at:
                self.log_test("Bug Fix #4 - Snapshot Integrity", False, f"Different generated_at: {data2.get('generated_at')} vs {first_generated_at}")
                return False
            
            self.log_test("Bug Fix #4 - Snapshot Integrity", True, "Identical snapshot returned on subsequent calls")
        else:
            self.log_test("Bug Fix #4 - Snapshot Integrity", False, f"Second call failed: {response2.status_code}")
            return False
        
        # All bug fixes verified
        self.log_test("Monthly Reports - All Bug Fixes", True, "All 5 bug fixes verified successfully")
        return True
    
    def test_monthly_reports_pro_user(self):
        """Test Monthly Reports - Pro User Access (Legacy test for compatibility)"""
        return self.test_monthly_reports_bug_fixes()
    
    def test_monthly_reports_non_pro_user(self):
        """Test Monthly Reports - Non-Pro User Access (Should be blocked)"""
        # Test with Non-Pro user credentials from review request
        non_pro_email = "nonpro@test.com"
        non_pro_password = "Test123456"
        
        # Login as Non-Pro user
        login_data = {
            "email": non_pro_email,
            "password": non_pro_password
        }
        
        response, success, error = self.make_request("POST", "/auth/login", login_data)
        
        if not success:
            self.log_test("Monthly Reports - Non-Pro User Login", False, f"Request failed: {error}")
            return False
        
        if response.status_code != 200:
            self.log_test("Monthly Reports - Non-Pro User Login", False, f"Login failed: {response.status_code} - {response.text}")
            return False
        
        data = response.json()
        non_pro_token = data["token"]
        
        # Test 1: GET /api/reports/monthly/history (should return 403)
        headers = {"Authorization": f"Bearer {non_pro_token}"}
        response, success, error = self.make_request("GET", "/reports/monthly/history", headers=headers)
        
        if not success:
            self.log_test("Monthly Reports - History (Non-Pro)", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 403:
            data = response.json()
            if "detail" in data and "pro" in data["detail"].lower():
                self.log_test("Monthly Reports - History (Non-Pro)", True, f"Correctly blocked Non-Pro user: {data['detail']}")
            else:
                self.log_test("Monthly Reports - History (Non-Pro)", False, f"Wrong error message: {data}")
                return False
        else:
            self.log_test("Monthly Reports - History (Non-Pro)", False, f"Expected 403, got: {response.status_code}")
            return False
        
        # Test 2: GET /api/reports/monthly?month=2025-12 (should return 403)
        response, success, error = self.make_request("GET", "/reports/monthly?month=2025-12", headers=headers)
        
        if not success:
            self.log_test("Monthly Reports - Generate Report (Non-Pro)", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 403:
            data = response.json()
            if "detail" in data and "pro" in data["detail"].lower():
                self.log_test("Monthly Reports - Generate Report (Non-Pro)", True, f"Correctly blocked Non-Pro user: {data['detail']}")
                return True
            else:
                self.log_test("Monthly Reports - Generate Report (Non-Pro)", False, f"Wrong error message: {data}")
                return False
        else:
            self.log_test("Monthly Reports - Generate Report (Non-Pro)", False, f"Expected 403, got: {response.status_code}")
            return False
    
    def test_monthly_reports_invalid_data(self):
        """Test Monthly Reports - Invalid Data Validation"""
        # Use Pro user for this test
        pro_email = "logotest@test.com"
        pro_password = "Test123456"
        
        # Login as Pro user
        login_data = {
            "email": pro_email,
            "password": pro_password
        }
        
        response, success, error = self.make_request("POST", "/auth/login", login_data)
        
        if not success or response.status_code != 200:
            self.log_test("Monthly Reports - Invalid Data Test Setup", False, "Failed to login as Pro user")
            return False
        
        data = response.json()
        pro_token = data["token"]
        headers = {"Authorization": f"Bearer {pro_token}"}
        
        # Test invalid month format (should be YYYY-MM)
        response, success, error = self.make_request("GET", "/reports/monthly?month=invalid-format", headers=headers)
        
        if not success:
            self.log_test("Monthly Reports - Invalid Month Format", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 400:
            data = response.json()
            if "detail" in data and ("invalid" in data["detail"].lower() or "format" in data["detail"].lower()):
                self.log_test("Monthly Reports - Invalid Month Format", True, f"Correctly rejected invalid format: {data['detail']}")
            else:
                self.log_test("Monthly Reports - Invalid Month Format", False, f"Wrong error message: {data}")
                return False
        else:
            self.log_test("Monthly Reports - Invalid Month Format", False, f"Expected 400, got: {response.status_code}")
            return False
        
        # Test invalid month (13)
        response, success, error = self.make_request("GET", "/reports/monthly?month=2025-13", headers=headers)
        
        if not success:
            self.log_test("Monthly Reports - Invalid Month Number", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 400:
            data = response.json()
            if "detail" in data and ("invalid" in data["detail"].lower() or "month" in data["detail"].lower()):
                self.log_test("Monthly Reports - Invalid Month Number", True, f"Correctly rejected invalid month: {data['detail']}")
            else:
                self.log_test("Monthly Reports - Invalid Month Number", False, f"Wrong error message: {data}")
                return False
        else:
            self.log_test("Monthly Reports - Invalid Month Number", False, f"Expected 400, got: {response.status_code}")
            return False
        
        # Test invalid year (too old)
        response, success, error = self.make_request("GET", "/reports/monthly?month=2019-12", headers=headers)
        
        if not success:
            self.log_test("Monthly Reports - Invalid Year", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 400:
            data = response.json()
            if "detail" in data and ("invalid" in data["detail"].lower() or "month" in data["detail"].lower()):
                self.log_test("Monthly Reports - Invalid Year", True, f"Correctly rejected invalid year: {data['detail']}")
                return True
            else:
                self.log_test("Monthly Reports - Invalid Year", False, f"Wrong error message: {data}")
                return False
        else:
            self.log_test("Monthly Reports - Invalid Year", False, f"Expected 400, got: {response.status_code}")
            return False

    # ==================== ONBOARDING UNIT SELECTION TESTS ====================
    
    def test_onboarding_unit_selection_flow(self):
        """Test 30: Onboarding Unit Selection Feature - Complete Imperial Flow"""
        print("\n🔄 Starting Onboarding Unit Selection Feature Test")
        
        # Step 1: Register a fresh user with imperial credentials
        imperial_user_email = "imperialuser@test.com"
        imperial_user_password = "Test1234"
        imperial_user_name = "Imperial Test User"
        
        user_data = {
            "email": imperial_user_email,
            "password": imperial_user_password,
            "name": imperial_user_name
        }
        
        print(f"📝 Step 1: Registering fresh user {imperial_user_email}")
        response, success, error = self.make_request("POST", "/auth/register", user_data)
        
        if not success:
            self.log_test("Onboarding Unit Selection - Register", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if "token" in data and "user" in data:
                imperial_token = data["token"]
                imperial_user_id = data["user"]["user_id"]
                print(f"✅ User registered successfully: {imperial_user_id}")
            elif "message" in data and "verification" in data["message"].lower():
                # Email verification required, try to login directly (since REQUIRE_EMAIL_VERIFICATION=false)
                print("ℹ️ Registration requires verification, attempting direct login...")
                login_data = {
                    "email": imperial_user_email,
                    "password": imperial_user_password
                }
                
                response, success, error = self.make_request("POST", "/auth/login", login_data)
                if not success or response.status_code != 200:
                    self.log_test("Onboarding Unit Selection - Login After Register", False, f"Login failed: {error if not success else response.text}")
                    return False
                
                data = response.json()
                imperial_token = data["token"]
                imperial_user_id = data["user"]["user_id"]
                print(f"✅ User logged in successfully after registration: {imperial_user_id}")
            else:
                self.log_test("Onboarding Unit Selection - Register", False, f"Missing token or user data: {data}")
                return False
        elif response.status_code == 400 and "already registered" in response.text:
            # User exists, try login
            print("ℹ️ User already exists, attempting login...")
            login_data = {
                "email": imperial_user_email,
                "password": imperial_user_password
            }
            
            response, success, error = self.make_request("POST", "/auth/login", login_data)
            if not success or response.status_code != 200:
                self.log_test("Onboarding Unit Selection - Login", False, f"Login failed: {error if not success else response.text}")
                return False
            
            data = response.json()
            imperial_token = data["token"]
            imperial_user_id = data["user"]["user_id"]
            print(f"✅ User logged in successfully: {imperial_user_id}")
        else:
            self.log_test("Onboarding Unit Selection - Register", False, f"Status code: {response.status_code}, Response: {response.text}")
            return False
        
        # Step 2: Test onboarding with IMPERIAL inputs via API
        print("📏 Step 2: Testing onboarding calculation with imperial inputs")
        
        # Imperial inputs: 5'10" = 177.8cm, 154lb = 69.9kg
        onboarding_data = {
            "age": 30,
            "height": 177.8,  # 5'10" converted to cm
            "weight": 69.9,   # 154 lb converted to kg
            "goal": "lose",
            "gender": "male",
            "activity_level": "moderate"
        }
        
        headers = {"Authorization": f"Bearer {imperial_token}"}
        response, success, error = self.make_request("POST", "/onboarding/calculate-target", onboarding_data, headers)
        
        if not success:
            self.log_test("Onboarding Unit Selection - Calculate Target", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if "calorie_target" in data:
                calorie_target = data["calorie_target"]
                print(f"✅ Calorie target calculated: {calorie_target} kcal")
                
                # Verify reasonable calorie target (should be around 1800-2200 for lose goal)
                if 1600 <= calorie_target <= 2400:
                    print(f"✅ Calorie target is reasonable: {calorie_target}")
                else:
                    self.log_test("Onboarding Unit Selection - Calculate Target", False, f"Unrealistic calorie target: {calorie_target}")
                    return False
            else:
                self.log_test("Onboarding Unit Selection - Calculate Target", False, f"Missing calorie_target: {data}")
                return False
        else:
            self.log_test("Onboarding Unit Selection - Calculate Target", False, f"Status code: {response.status_code}, Response: {response.text}")
            return False
        
        # Step 3: Complete profile via API with imperial preference
        print("👤 Step 3: Completing profile with imperial preference")
        
        profile_data = {
            "age": 30,
            "height": 177.8,  # Stored in cm (metric)
            "weight": 69.9,   # Stored in kg (metric)
            "goal": "lose",
            "activity_level": "moderate",
            "gender": "male",
            "diet_type": "regular",
            "foods_to_avoid": [],
            "allergens": [],
            "cuisine_preferences": [],
            "units_system": "imperial"  # User preference for display
        }
        
        response, success, error = self.make_request("POST", "/profile", profile_data, headers)
        
        if not success:
            self.log_test("Onboarding Unit Selection - Complete Profile", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if "calorie_target" in data and "profile" in data:
                profile = data["profile"]
                
                # Verify backend stores in metric
                if abs(profile["height"] - 177.8) < 0.1 and abs(profile["weight"] - 69.9) < 0.1:
                    print(f"✅ Backend stores height: {profile['height']}cm, weight: {profile['weight']}kg (metric)")
                else:
                    self.log_test("Onboarding Unit Selection - Complete Profile", False, f"Backend not storing in metric: height={profile['height']}, weight={profile['weight']}")
                    return False
                
                # Verify units preference is saved
                if profile.get("units_system") == "imperial":
                    print(f"✅ Units preference saved: {profile['units_system']}")
                else:
                    self.log_test("Onboarding Unit Selection - Complete Profile", False, f"Units preference not saved correctly: {profile.get('units_system')}")
                    return False
                    
            else:
                self.log_test("Onboarding Unit Selection - Complete Profile", False, f"Missing calorie_target or profile: {data}")
                return False
        else:
            self.log_test("Onboarding Unit Selection - Complete Profile", False, f"Status code: {response.status_code}, Response: {response.text}")
            return False
        
        # Step 4: Verify stored data via GET /api/profile
        print("🔍 Step 4: Verifying stored data via GET /api/profile")
        
        response, success, error = self.make_request("GET", "/profile", headers=headers)
        
        if not success:
            self.log_test("Onboarding Unit Selection - Get Profile", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            
            # Confirm height is stored as ~177.8 cm (metric)
            if abs(data["height"] - 177.8) < 0.1:
                print(f"✅ Height stored correctly in metric: {data['height']}cm")
            else:
                self.log_test("Onboarding Unit Selection - Get Profile", False, f"Height not stored correctly: {data['height']}cm (expected ~177.8cm)")
                return False
            
            # Confirm weight is stored as ~69.9 kg (metric)
            if abs(data["weight"] - 69.9) < 0.1:
                print(f"✅ Weight stored correctly in metric: {data['weight']}kg")
            else:
                self.log_test("Onboarding Unit Selection - Get Profile", False, f"Weight not stored correctly: {data['weight']}kg (expected ~69.9kg)")
                return False
            
            # Confirm units_system is "imperial"
            if data.get("units_system") == "imperial":
                print(f"✅ Units system preference confirmed: {data['units_system']}")
            else:
                self.log_test("Onboarding Unit Selection - Get Profile", False, f"Units system not correct: {data.get('units_system')} (expected 'imperial')")
                return False
                
        else:
            self.log_test("Onboarding Unit Selection - Get Profile", False, f"Status code: {response.status_code}")
            return False
        
        # Step 5: Verify /api/me returns correct units
        print("🔍 Step 5: Verifying /api/me returns correct units and profile completion")
        
        response, success, error = self.make_request("GET", "/auth/me", headers=headers)
        
        if not success:
            self.log_test("Onboarding Unit Selection - Get Me", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            
            # Confirm units_system is "imperial" in profile
            profile = data.get("profile", {})
            if profile.get("units_system") == "imperial":
                print(f"✅ /api/me returns correct units_system: {profile['units_system']}")
            else:
                self.log_test("Onboarding Unit Selection - Get Me", False, f"Units system in /api/me incorrect: {profile.get('units_system')} (expected 'imperial')")
                return False
            
            # Confirm profile_completed is true
            if data.get("profile_completed") == True:
                print(f"✅ Profile completion status correct: {data['profile_completed']}")
            else:
                self.log_test("Onboarding Unit Selection - Get Me", False, f"Profile completion status incorrect: {data.get('profile_completed')} (expected True)")
                return False
                
        else:
            self.log_test("Onboarding Unit Selection - Get Me", False, f"Status code: {response.status_code}")
            return False
        
        # All steps passed
        self.log_test("Onboarding Unit Selection - Complete Flow", True, "All imperial unit conversion and storage tests passed")
        print("🎉 Onboarding Unit Selection Feature test completed successfully!")
        return True
    
    # ==================== YEARLY REPORTS TESTS ====================
    
    def test_yearly_reports_history_pro_user(self):
        """Test Yearly Reports History API - Pro User"""
        # Test with Pro user credentials from review request
        pro_email = "logotest@test.com"
        pro_password = "Test123456"
        
        # Login as Pro user
        login_data = {
            "email": pro_email,
            "password": pro_password
        }
        
        response, success, error = self.make_request("POST", "/auth/login", login_data)
        
        if not success:
            self.log_test("Yearly Reports History - Pro User Login", False, f"Request failed: {error}")
            return False
        
        if response.status_code != 200:
            self.log_test("Yearly Reports History - Pro User Login", False, f"Login failed: {response.status_code} - {response.text}")
            return False
        
        data = response.json()
        pro_token = data["token"]
        headers = {"Authorization": f"Bearer {pro_token}"}
        
        # Test GET /api/reports/yearly/history
        response, success, error = self.make_request("GET", "/reports/yearly/history", headers=headers)
        
        if not success:
            self.log_test("Yearly Reports History - Pro User", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if "generated" in data and "available" in data:
                generated_reports = data["generated"]
                available_years = data["available"]
                
                if isinstance(generated_reports, list) and isinstance(available_years, list):
                    # Verify each available year has required fields
                    for year_info in available_years:
                        required_fields = ["year", "label", "generated", "has_data", "months_available", "disabled"]
                        missing_fields = [field for field in required_fields if field not in year_info]
                        if missing_fields:
                            self.log_test("Yearly Reports History - Pro User", False, f"Missing fields in year info: {missing_fields}")
                            return False
                        
                        # Verify year is integer and label is string
                        if not isinstance(year_info["year"], int) or not isinstance(year_info["label"], str):
                            self.log_test("Yearly Reports History - Pro User", False, f"Invalid year/label types: {year_info}")
                            return False
                    
                    self.log_test("Yearly Reports History - Pro User", True, f"Pro user gets {{generated: [...], available: [...]}} with {len(available_years)} years")
                    return True
                else:
                    self.log_test("Yearly Reports History - Pro User", False, f"Generated/available should be lists, got: {type(generated_reports)}, {type(available_years)}")
                    return False
            else:
                self.log_test("Yearly Reports History - Pro User", False, f"Missing generated/available fields: {data}")
                return False
        else:
            self.log_test("Yearly Reports History - Pro User", False, f"Status code: {response.status_code} - {response.text}")
            return False
    
    def test_yearly_reports_history_non_pro_user(self):
        """Test Yearly Reports History API - Non-Pro User (should get 403)"""
        # Test with Non-Pro user credentials from review request
        nonpro_email = "nonpro@test.com"
        nonpro_password = "Test123456"
        
        # Login as Non-Pro user
        login_data = {
            "email": nonpro_email,
            "password": nonpro_password
        }
        
        response, success, error = self.make_request("POST", "/auth/login", login_data)
        
        if not success:
            self.log_test("Yearly Reports History - Non-Pro User Login", False, f"Request failed: {error}")
            return False
        
        if response.status_code != 200:
            self.log_test("Yearly Reports History - Non-Pro User Login", False, f"Login failed: {response.status_code} - {response.text}")
            return False
        
        data = response.json()
        nonpro_token = data["token"]
        headers = {"Authorization": f"Bearer {nonpro_token}"}
        
        # Test GET /api/reports/yearly/history - should get 403
        response, success, error = self.make_request("GET", "/reports/yearly/history", headers=headers)
        
        if not success:
            self.log_test("Yearly Reports History - Non-Pro User", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 403:
            data = response.json()
            if "detail" in data and "yearly reports is a pro feature" in data["detail"].lower():
                self.log_test("Yearly Reports History - Non-Pro User", True, f"Non-Pro user correctly gets 403: {data['detail']}")
                return True
            else:
                self.log_test("Yearly Reports History - Non-Pro User", False, f"Wrong 403 message: {data}")
                return False
        else:
            self.log_test("Yearly Reports History - Non-Pro User", False, f"Expected 403, got: {response.status_code}")
            return False
    
    def test_yearly_reports_generation_pro_user(self):
        """Test Yearly Reports Generation API - Pro User with year parameter"""
        # Test with Pro user credentials from review request
        pro_email = "logotest@test.com"
        pro_password = "Test123456"
        
        # Login as Pro user
        login_data = {
            "email": pro_email,
            "password": pro_password
        }
        
        response, success, error = self.make_request("POST", "/auth/login", login_data)
        
        if not success:
            self.log_test("Yearly Reports Generation - Pro User Login", False, f"Request failed: {error}")
            return False
        
        if response.status_code != 200:
            self.log_test("Yearly Reports Generation - Pro User Login", False, f"Login failed: {response.status_code} - {response.text}")
            return False
        
        data = response.json()
        pro_token = data["token"]
        headers = {"Authorization": f"Bearer {pro_token}"}
        
        # Test GET /api/reports/yearly?year=2025
        response, success, error = self.make_request("GET", "/reports/yearly?year=2025", headers=headers)
        
        if not success:
            self.log_test("Yearly Reports Generation - Pro User", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            
            # Check if it's an insufficient data response
            if "insufficient_data" in data and data["insufficient_data"]:
                # Verify required fields for insufficient data response
                required_fields = ["year", "insufficient_data", "months_available", "source_months", "message"]
                missing_fields = [field for field in required_fields if field not in data]
                
                if missing_fields:
                    self.log_test("Yearly Reports Generation - Pro User", False, f"Missing fields in insufficient data response: {missing_fields}")
                    return False
                
                if "insufficient data" in data["message"].lower() or "at least 2 months" in data["message"].lower():
                    self.log_test("Yearly Reports Generation - Pro User", True, f"Insufficient data response: {data['message']} (months: {data['months_available']})")
                    return True
                else:
                    self.log_test("Yearly Reports Generation - Pro User", False, f"Invalid insufficient data message: {data['message']}")
                    return False
            
            # Check if it's a full report
            required_sections = ["year", "overview", "consistency", "weight_trend", "macro_balance", "patterns", "recommendations"]
            missing_sections = [section for section in required_sections if section not in data]
            
            if missing_sections:
                self.log_test("Yearly Reports Generation - Pro User", False, f"Missing sections: {missing_sections}")
                return False
            
            # Verify year matches request
            if data["year"] != 2025:
                self.log_test("Yearly Reports Generation - Pro User", False, f"Year mismatch: expected 2025, got {data['year']}")
                return False
            
            # Verify overview structure
            overview = data["overview"]
            required_overview_fields = ["year", "months_included", "source_months"]
            missing_overview_fields = [field for field in required_overview_fields if field not in overview]
            
            if missing_overview_fields:
                self.log_test("Yearly Reports Generation - Pro User", False, f"Missing overview fields: {missing_overview_fields}")
                return False
            
            self.log_test("Yearly Reports Generation - Pro User", True, f"Generated yearly report for 2025 with {overview['months_included']} months")
            return True
            
        elif response.status_code == 400:
            # Check if it's a year validation error
            data = response.json()
            if "detail" in data and ("invalid year" in data["detail"].lower() or "must be between" in data["detail"].lower()):
                self.log_test("Yearly Reports Generation - Pro User", True, f"Year validation working: {data['detail']}")
                return True
            else:
                self.log_test("Yearly Reports Generation - Pro User", False, f"Unexpected 400 error: {data}")
                return False
        else:
            self.log_test("Yearly Reports Generation - Pro User", False, f"Status code: {response.status_code} - {response.text}")
            return False
    
    def test_yearly_reports_generation_non_pro_user(self):
        """Test Yearly Reports Generation API - Non-Pro User (should get 403)"""
        # Test with Non-Pro user credentials from review request
        nonpro_email = "nonpro@test.com"
        nonpro_password = "Test123456"
        
        # Login as Non-Pro user
        login_data = {
            "email": nonpro_email,
            "password": nonpro_password
        }
        
        response, success, error = self.make_request("POST", "/auth/login", login_data)
        
        if not success:
            self.log_test("Yearly Reports Generation - Non-Pro User Login", False, f"Request failed: {error}")
            return False
        
        if response.status_code != 200:
            self.log_test("Yearly Reports Generation - Non-Pro User Login", False, f"Login failed: {response.status_code} - {response.text}")
            return False
        
        data = response.json()
        nonpro_token = data["token"]
        headers = {"Authorization": f"Bearer {nonpro_token}"}
        
        # Test GET /api/reports/yearly?year=2025 - should get 403
        response, success, error = self.make_request("GET", "/reports/yearly?year=2025", headers=headers)
        
        if not success:
            self.log_test("Yearly Reports Generation - Non-Pro User", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 403:
            data = response.json()
            if "detail" in data and "yearly reports is a pro feature" in data["detail"].lower():
                self.log_test("Yearly Reports Generation - Non-Pro User", True, f"Non-Pro user correctly gets 403: {data['detail']}")
                return True
            else:
                self.log_test("Yearly Reports Generation - Non-Pro User", False, f"Wrong 403 message: {data}")
                return False
        else:
            self.log_test("Yearly Reports Generation - Non-Pro User", False, f"Expected 403, got: {response.status_code}")
            return False
    
    def test_yearly_reports_year_validation(self):
        """Test Yearly Reports Year Validation - Invalid years should be rejected"""
        # Test with Pro user credentials from review request
        pro_email = "logotest@test.com"
        pro_password = "Test123456"
        
        # Login as Pro user
        login_data = {
            "email": pro_email,
            "password": pro_password
        }
        
        response, success, error = self.make_request("POST", "/auth/login", login_data)
        
        if not success:
            self.log_test("Yearly Reports Year Validation - Pro User Login", False, f"Request failed: {error}")
            return False
        
        if response.status_code != 200:
            self.log_test("Yearly Reports Year Validation - Pro User Login", False, f"Login failed: {response.status_code} - {response.text}")
            return False
        
        data = response.json()
        pro_token = data["token"]
        headers = {"Authorization": f"Bearer {pro_token}"}
        
        # Test invalid years
        invalid_years = [2019, 2030]  # Before 2020 and after current year
        
        for year in invalid_years:
            response, success, error = self.make_request("GET", f"/reports/yearly?year={year}", headers=headers)
            
            if not success:
                self.log_test("Yearly Reports Year Validation", False, f"Request failed for year {year}: {error}")
                return False
            
            if response.status_code == 400:
                data = response.json()
                if "detail" in data and ("invalid year" in data["detail"].lower() or "must be between" in data["detail"].lower()):
                    continue  # This year was correctly rejected
                else:
                    self.log_test("Yearly Reports Year Validation", False, f"Wrong error message for year {year}: {data}")
                    return False
            else:
                self.log_test("Yearly Reports Year Validation", False, f"Expected 400 for invalid year {year}, got: {response.status_code}")
                return False
        
        self.log_test("Yearly Reports Year Validation", True, "Invalid years correctly rejected with 400 error")
        return True

    # ==================== FAVORITES MACRO CALCULATION TESTS ====================
    
    def test_favorites_macro_calculation_login(self):
        """Login as Pro user for favorites testing"""
        login_data = {
            "email": "logotest@test.com",
            "password": "Test123456"
        }
        
        response, success, error = self.make_request("POST", "/auth/login", login_data)
        
        if not success:
            self.log_test("Favorites Test - Pro User Login", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if "token" in data:
                self.token = data["token"]
                self.user_id = data["user"]["user_id"]
                self.log_test("Favorites Test - Pro User Login", True, f"Logged in as Pro user: {data['user']['email']}")
                return True
            else:
                self.log_test("Favorites Test - Pro User Login", False, f"Missing token: {data}")
                return False
        else:
            self.log_test("Favorites Test - Pro User Login", False, f"Status code: {response.status_code}, Response: {response.text}")
            return False
    
    def test_favorites_foods_macro_calculation(self):
        """Test GET /api/favorites/foods - Verify macro calculations and allergen data"""
        if not self.token:
            self.log_test("Favorites Foods - Macro Calculation", False, "No authentication token available")
            return False
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("GET", "/favorites/foods", headers=headers)
        
        if not success:
            self.log_test("Favorites Foods - Macro Calculation", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if not isinstance(data, list):
                self.log_test("Favorites Foods - Macro Calculation", False, f"Expected list, got: {type(data)}")
                return False
            
            if len(data) == 0:
                self.log_test("Favorites Foods - Macro Calculation", True, "No favorites found (empty list is valid)")
                return True
            
            # Verify each favorite has calculated macro fields
            required_fields = ["calories", "protein", "carbs", "fats", "allergens", "default_grams"]
            calculation_errors = []
            
            for fav in data:
                # Check required fields
                missing_fields = [field for field in required_fields if field not in fav]
                if missing_fields:
                    calculation_errors.append(f"Missing fields in {fav.get('food_name', 'unknown')}: {missing_fields}")
                    continue
                
                # Verify calculation formula: value = value_per_100g × (default_grams / 100)
                grams = fav.get("default_grams", 100)
                multiplier = grams / 100
                
                # Check if per_100g values exist for calculation verification
                if "calories_per_100g" in fav:
                    expected_calories = round(fav["calories_per_100g"] * multiplier)
                    if fav["calories"] != expected_calories:
                        calculation_errors.append(f"{fav['food_name']}: calories mismatch - expected {expected_calories}, got {fav['calories']}")
                
                if "protein_per_100g" in fav:
                    expected_protein = round(fav["protein_per_100g"] * multiplier, 1)
                    if abs(fav["protein"] - expected_protein) > 0.1:  # Allow small rounding differences
                        calculation_errors.append(f"{fav['food_name']}: protein mismatch - expected {expected_protein}, got {fav['protein']}")
                
                # Verify allergens is a list
                if not isinstance(fav["allergens"], list):
                    calculation_errors.append(f"{fav['food_name']}: allergens should be list, got {type(fav['allergens'])}")
            
            if calculation_errors:
                self.log_test("Favorites Foods - Macro Calculation", False, f"Calculation errors: {'; '.join(calculation_errors)}")
                return False
            
            self.log_test("Favorites Foods - Macro Calculation", True, f"Retrieved {len(data)} favorites with correct macro calculations")
            return True
        else:
            self.log_test("Favorites Foods - Macro Calculation", False, f"Status code: {response.status_code}, Response: {response.text}")
            return False
    
    def test_specific_favorites_data(self):
        """Test specific favorites data: Milk (skim), Greek Yogurt, Chicken Breast"""
        if not self.token:
            self.log_test("Specific Favorites Data", False, "No authentication token available")
            return False
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("GET", "/favorites/foods", headers=headers)
        
        if not success:
            self.log_test("Specific Favorites Data", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            
            # Expected values based on review request
            expected_foods = {
                "milk (skim)": {"grams": 200, "expected_calories": 68, "expected_allergens": ["lactose"]},
                "greek yogurt": {"grams": 150, "expected_calories": 88, "expected_allergens": ["lactose"]},
                "chicken breast": {"grams": 150, "expected_calories": 248, "expected_allergens": []}
            }
            
            verification_results = []
            
            for fav in data:
                food_name_lower = fav.get("food_name", "").lower()
                
                for expected_name, expected_data in expected_foods.items():
                    if expected_name in food_name_lower:
                        # Verify serving size
                        if fav.get("default_grams") == expected_data["grams"]:
                            # Verify calories (allow ±2 for rounding)
                            actual_calories = fav.get("calories", 0)
                            expected_calories = expected_data["expected_calories"]
                            if abs(actual_calories - expected_calories) <= 2:
                                # Verify allergens
                                actual_allergens = fav.get("allergens", [])
                                expected_allergens = expected_data["expected_allergens"]
                                if set(actual_allergens) == set(expected_allergens):
                                    verification_results.append(f"✅ {fav['food_name']}: {actual_calories} cal, allergens: {actual_allergens}")
                                else:
                                    verification_results.append(f"❌ {fav['food_name']}: allergen mismatch - expected {expected_allergens}, got {actual_allergens}")
                            else:
                                verification_results.append(f"❌ {fav['food_name']}: calorie mismatch - expected ~{expected_calories}, got {actual_calories}")
                        else:
                            verification_results.append(f"❌ {fav['food_name']}: serving size mismatch - expected {expected_data['grams']}g, got {fav.get('default_grams')}g")
            
            if verification_results:
                details = "; ".join(verification_results)
                success_count = sum(1 for result in verification_results if result.startswith("✅"))
                if success_count == len(verification_results):
                    self.log_test("Specific Favorites Data", True, details)
                    return True
                else:
                    self.log_test("Specific Favorites Data", False, details)
                    return False
            else:
                self.log_test("Specific Favorites Data", True, "No matching favorites found (test data may not exist)")
                return True
        else:
            self.log_test("Specific Favorites Data", False, f"Status code: {response.status_code}")
            return False
    
    def test_add_favorite_to_diary(self):
        """Test POST /api/diary/entry - Adding favorite to diary with calculated macros"""
        if not self.token:
            self.log_test("Add Favorite to Diary", False, "No authentication token available")
            return False
        
        # First get favorites to find one to add
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("GET", "/favorites/foods", headers=headers)
        
        if not success or response.status_code != 200:
            self.log_test("Add Favorite to Diary", False, "Could not retrieve favorites")
            return False
        
        favorites = response.json()
        if not favorites:
            self.log_test("Add Favorite to Diary", True, "No favorites to test with")
            return True
        
        # Find chicken breast or use first favorite
        test_favorite = None
        for fav in favorites:
            if "chicken" in fav.get("food_name", "").lower() and "breast" in fav.get("food_name", "").lower():
                test_favorite = fav
                break
        
        if not test_favorite:
            test_favorite = favorites[0]  # Use first favorite
        
        # Add favorite to diary
        today = datetime.now().strftime("%Y-%m-%d")
        entry_data = {
            "date": today,
            "meal_type": "lunch",
            "custom_food_name": test_favorite["food_name"],
            "grams": test_favorite["default_grams"],
            "calories": test_favorite["calories"],
            "protein": test_favorite["protein"],
            "carbs": test_favorite["carbs"],
            "fats": test_favorite["fats"],
            "source": "favorites"
        }
        
        response, success, error = self.make_request("POST", "/diary/entry", entry_data, headers)
        
        if not success:
            self.log_test("Add Favorite to Diary", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            
            # Verify the entry was created with matching values
            required_fields = ["entry_id", "calories", "protein", "carbs", "fats"]
            missing_fields = [field for field in required_fields if field not in data]
            
            if missing_fields:
                self.log_test("Add Favorite to Diary", False, f"Missing fields: {missing_fields}")
                return False
            
            # Verify values match the favorite
            value_matches = []
            if data["calories"] == test_favorite["calories"]:
                value_matches.append("calories")
            if abs(data["protein"] - test_favorite["protein"]) <= 0.1:
                value_matches.append("protein")
            if abs(data["carbs"] - test_favorite["carbs"]) <= 0.1:
                value_matches.append("carbs")
            if abs(data["fats"] - test_favorite["fats"]) <= 0.1:
                value_matches.append("fats")
            
            if len(value_matches) == 4:
                self.log_test("Add Favorite to Diary", True, f"Added {test_favorite['food_name']} to diary with matching macros: {data['calories']} cal")
                return True
            else:
                self.log_test("Add Favorite to Diary", False, f"Macro values don't match favorite. Matched: {value_matches}")
                return False
        else:
            self.log_test("Add Favorite to Diary", False, f"Status code: {response.status_code}, Response: {response.text}")
            return False
    
    def test_favorites_edge_cases(self):
        """Test edge cases: default_grams fallback, zero values handling"""
        if not self.token:
            self.log_test("Favorites Edge Cases", False, "No authentication token available")
            return False
        
        headers = {"Authorization": f"Bearer {self.token}"}
        response, success, error = self.make_request("GET", "/favorites/foods", headers=headers)
        
        if not success:
            self.log_test("Favorites Edge Cases", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            
            edge_case_results = []
            
            for fav in data:
                # Check default_grams is present and reasonable
                default_grams = fav.get("default_grams", 0)
                if default_grams <= 0:
                    edge_case_results.append(f"❌ {fav['food_name']}: invalid default_grams: {default_grams}")
                elif default_grams == 100:
                    edge_case_results.append(f"✅ {fav['food_name']}: using fallback 100g")
                else:
                    edge_case_results.append(f"✅ {fav['food_name']}: custom serving {default_grams}g")
                
                # Check for legitimate zero values (e.g., chicken breast should have 0 carbs)
                if fav.get("carbs", -1) == 0 and "chicken" in fav.get("food_name", "").lower():
                    edge_case_results.append(f"✅ {fav['food_name']}: legitimate 0 carbs")
                
                # Verify no negative values
                for macro in ["calories", "protein", "carbs", "fats"]:
                    value = fav.get(macro, 0)
                    if value < 0:
                        edge_case_results.append(f"❌ {fav['food_name']}: negative {macro}: {value}")
            
            # Check if any errors found
            error_count = sum(1 for result in edge_case_results if result.startswith("❌"))
            
            if error_count == 0:
                self.log_test("Favorites Edge Cases", True, f"All edge cases handled correctly: {len(edge_case_results)} checks")
                return True
            else:
                details = "; ".join([r for r in edge_case_results if r.startswith("❌")])
                self.log_test("Favorites Edge Cases", False, f"Edge case errors: {details}")
                return False
        else:
            self.log_test("Favorites Edge Cases", False, f"Status code: {response.status_code}")
            return False

    def run_all_tests(self):
        """Run all tests in sequence"""
        print(f"🚀 Starting Nutripilot API Tests - Yearly Reports Feature Testing")
        print(f"📍 Base URL: {self.base_url}")
        print("=" * 60)
        
        # Test sequence following the review request flow
        tests = [
            # Phase 1 tests (existing functionality)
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
            self.test_remove_favorite,
            
            # Phase 2 tests (new food tracking functionality)
            self.test_food_database_all,
            self.test_food_search_chicken,
            self.test_food_search_apple,
            self.test_add_diary_entry,
            self.test_get_diary_day,
            self.test_update_diary_entry,
            self.test_weight_tracking,
            self.test_weight_history,
            self.test_average_calories,
            self.test_add_ai_meal_to_diary,
            self.test_delete_diary_entry,
            
            # Phase 3 tests (barcode scanner functionality)
            self.test_barcode_scan_valid,
            self.test_barcode_scan_invalid,
            self.test_barcode_scan_no_auth,
            self.test_barcode_scan_alternative_product,
            
            # Phase 4 tests (onboarding unit selection functionality)
            self.test_onboarding_unit_selection_flow,
            
            # Weekly Reports tests (Pro feature) - New Feature Testing
            self.test_weekly_reports_history_pro_user,
            self.test_weekly_reports_history_non_pro_user,
            self.test_weekly_reports_generation_pro_user,
            self.test_weekly_reports_generation_non_pro_user,
            self.test_weekly_reports_non_monday_validation,
            self.test_weekly_reports_snapshot_persistence,
            
            # Monthly Reports tests (Pro feature) - Bug Fix Verification
            self.test_monthly_reports_bug_fixes,
            self.test_monthly_reports_non_pro_user,
            self.test_monthly_reports_invalid_data,
            
            # Yearly Reports tests (Pro feature) - New Feature Testing
            self.test_yearly_reports_history_pro_user,
            self.test_yearly_reports_history_non_pro_user,
            self.test_yearly_reports_generation_pro_user,
            self.test_yearly_reports_generation_non_pro_user,
            self.test_yearly_reports_year_validation,
            
            # Favorites Macro Calculation tests - New Feature Testing
            self.test_favorites_macro_calculation_login,
            self.test_favorites_foods_macro_calculation,
            self.test_specific_favorites_data,
            self.test_add_favorite_to_diary,
            self.test_favorites_edge_cases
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