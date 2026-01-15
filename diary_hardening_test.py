#!/usr/bin/env python3
"""
Diary API Hardening Test Suite for NutriPilot
Tests backend validation, server-side rounding, idempotency, and authorization
"""

import requests
import json
import sys
import uuid
from datetime import datetime, timedelta
from typing import Dict, Any, Optional

# Configuration
BASE_URL = "https://healthcare-portal-19.preview.emergentagent.com/api"
TEST_USER_EMAIL = "test@test.com"
TEST_USER_PASSWORD = "password"

class DiaryHardeningTester:
    def __init__(self):
        self.base_url = BASE_URL
        self.token_a = None
        self.token_b = None
        self.user_id_a = None
        self.user_id_b = None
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
    
    def setup_test_users(self):
        """Setup two test users for authorization testing"""
        # User A (main test user)
        login_data_a = {
            "email": TEST_USER_EMAIL,
            "password": TEST_USER_PASSWORD
        }
        
        response_a, success_a, error_a = self.make_request("POST", "/auth/login", login_data_a)
        
        if not success_a or response_a.status_code != 200:
            self.log_test("Setup User A", False, f"Failed to login user A: {error_a}")
            return False
        
        data_a = response_a.json()
        self.token_a = data_a["token"]
        self.user_id_a = data_a["user"]["user_id"]
        
        # User B (for authorization testing)
        # Try to create a second user for cross-user testing
        user_b_email = "testuser2@test.com"
        user_b_password = "password123"
        
        # Try to register user B
        register_data_b = {
            "email": user_b_email,
            "password": user_b_password,
            "name": "Test User B"
        }
        
        response_reg_b, success_reg_b, error_reg_b = self.make_request("POST", "/auth/register", register_data_b)
        
        # Try to login user B (whether registration succeeded or user already exists)
        login_data_b = {
            "email": user_b_email,
            "password": user_b_password
        }
        
        response_b, success_b, error_b = self.make_request("POST", "/auth/login", login_data_b)
        
        if success_b and response_b.status_code == 200:
            data_b = response_b.json()
            self.token_b = data_b["token"]
            self.user_id_b = data_b["user"]["user_id"]
            self.log_test("Setup Users", True, f"Both users ready: A={self.user_id_a[:8]}, B={self.user_id_b[:8]}")
            return True
        else:
            # If we can't create user B, we'll skip cross-user authorization tests
            self.log_test("Setup Users", True, f"User A ready, User B unavailable (will skip cross-user tests)")
            return True
    
    def test_validation_reject_zero_grams(self):
        """Test 1: Validation - Reject grams <= 0 (POST)"""
        if not self.token_a:
            self.log_test("Validation - Reject Zero Grams POST", False, "No authentication token")
            return False
        
        today = datetime.now().strftime("%Y-%m-%d")
        entry_data = {
            "date": today,
            "meal_type": "breakfast",
            "custom_food_name": "Test Food",
            "grams": 0,  # Invalid: zero grams
            "calories": 100,
            "protein": 10,
            "carbs": 15,
            "fats": 5
        }
        
        headers = {"Authorization": f"Bearer {self.token_a}"}
        response, success, error = self.make_request("POST", "/diary/entry", entry_data, headers)
        
        if not success:
            self.log_test("Validation - Reject Zero Grams POST", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 400:
            data = response.json()
            if "detail" in data and ("grams" in data["detail"].lower() or "must be greater than 0" in data["detail"].lower()):
                self.log_test("Validation - Reject Zero Grams POST", True, f"Correctly rejected zero grams: {data['detail']}")
                return True
            else:
                self.log_test("Validation - Reject Zero Grams POST", False, f"Wrong error message: {data}")
                return False
        else:
            self.log_test("Validation - Reject Zero Grams POST", False, f"Expected 400, got {response.status_code}")
            return False
    
    def test_validation_reject_negative_grams(self):
        """Test 2: Validation - Reject grams < 0 (POST)"""
        if not self.token_a:
            self.log_test("Validation - Reject Negative Grams POST", False, "No authentication token")
            return False
        
        today = datetime.now().strftime("%Y-%m-%d")
        entry_data = {
            "date": today,
            "meal_type": "breakfast",
            "custom_food_name": "Test Food",
            "grams": -10,  # Invalid: negative grams
            "calories": 100,
            "protein": 10,
            "carbs": 15,
            "fats": 5
        }
        
        headers = {"Authorization": f"Bearer {self.token_a}"}
        response, success, error = self.make_request("POST", "/diary/entry", entry_data, headers)
        
        if not success:
            self.log_test("Validation - Reject Negative Grams POST", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 400:
            data = response.json()
            if "detail" in data and ("grams" in data["detail"].lower() or "must be greater than 0" in data["detail"].lower()):
                self.log_test("Validation - Reject Negative Grams POST", True, f"Correctly rejected negative grams: {data['detail']}")
                return True
            else:
                self.log_test("Validation - Reject Negative Grams POST", False, f"Wrong error message: {data}")
                return False
        else:
            self.log_test("Validation - Reject Negative Grams POST", False, f"Expected 400, got {response.status_code}")
            return False
    
    def test_validation_reject_zero_grams_put(self):
        """Test 3: Validation - Reject grams <= 0 (PUT)"""
        if not self.token_a:
            self.log_test("Validation - Reject Zero Grams PUT", False, "No authentication token")
            return False
        
        # First create a valid entry
        today = datetime.now().strftime("%Y-%m-%d")
        entry_data = {
            "date": today,
            "meal_type": "breakfast",
            "custom_food_name": "Test Food for Update",
            "grams": 100,
            "calories": 100,
            "protein": 10,
            "carbs": 15,
            "fats": 5,
            "client_request_id": str(uuid.uuid4())
        }
        
        headers = {"Authorization": f"Bearer {self.token_a}"}
        response, success, error = self.make_request("POST", "/diary/entry", entry_data, headers)
        
        if not success or response.status_code != 200:
            self.log_test("Validation - Reject Zero Grams PUT", False, f"Failed to create test entry: {error}")
            return False
        
        entry_id = response.json()["entry_id"]
        
        # Now try to update with zero grams
        update_data = {"grams": 0}
        
        response, success, error = self.make_request("PUT", f"/diary/entry/{entry_id}", update_data, headers)
        
        if not success:
            self.log_test("Validation - Reject Zero Grams PUT", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 400:
            data = response.json()
            if "detail" in data and ("grams" in data["detail"].lower() or "must be greater than 0" in data["detail"].lower()):
                self.log_test("Validation - Reject Zero Grams PUT", True, f"Correctly rejected zero grams in PUT: {data['detail']}")
                return True
            else:
                self.log_test("Validation - Reject Zero Grams PUT", False, f"Wrong error message: {data}")
                return False
        else:
            self.log_test("Validation - Reject Zero Grams PUT", False, f"Expected 400, got {response.status_code}")
            return False
    
    def test_server_side_rounding(self):
        """Test 4: Server-side rounding"""
        if not self.token_a:
            self.log_test("Server-side Rounding", False, "No authentication token")
            return False
        
        today = datetime.now().strftime("%Y-%m-%d")
        entry_data = {
            "date": today,
            "meal_type": "lunch",
            "custom_food_name": "Rounding Test Food",
            "grams": 100,
            "calories": 150.567,  # Should round to 151 (integer)
            "protein": 10.234,    # Should round to 10.2 (1 decimal)
            "carbs": 20.789,      # Should round to 20.8 (1 decimal)
            "fats": 5.123,        # Should round to 5.1 (1 decimal)
            "client_request_id": str(uuid.uuid4())
        }
        
        headers = {"Authorization": f"Bearer {self.token_a}"}
        response, success, error = self.make_request("POST", "/diary/entry", entry_data, headers)
        
        if not success:
            self.log_test("Server-side Rounding", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            
            # Check calories (should be integer)
            if not isinstance(data["calories"], int) or data["calories"] != 151:
                self.log_test("Server-side Rounding", False, f"Calories not rounded correctly: expected 151, got {data['calories']}")
                return False
            
            # Check protein (should be 1 decimal place)
            if abs(data["protein"] - 10.2) > 0.01:
                self.log_test("Server-side Rounding", False, f"Protein not rounded correctly: expected 10.2, got {data['protein']}")
                return False
            
            # Check carbs (should be 1 decimal place)
            if abs(data["carbs"] - 20.8) > 0.01:
                self.log_test("Server-side Rounding", False, f"Carbs not rounded correctly: expected 20.8, got {data['carbs']}")
                return False
            
            # Check fats (should be 1 decimal place)
            if abs(data["fats"] - 5.1) > 0.01:
                self.log_test("Server-side Rounding", False, f"Fats not rounded correctly: expected 5.1, got {data['fats']}")
                return False
            
            self.log_test("Server-side Rounding", True, f"All values correctly rounded: calories={data['calories']}, protein={data['protein']}, carbs={data['carbs']}, fats={data['fats']}")
            return True
        else:
            self.log_test("Server-side Rounding", False, f"Status code: {response.status_code}")
            return False
    
    def test_idempotency(self):
        """Test 5: Idempotency - Same client_request_id returns same entry"""
        if not self.token_a:
            self.log_test("Idempotency", False, "No authentication token")
            return False
        
        today = datetime.now().strftime("%Y-%m-%d")
        client_request_id = str(uuid.uuid4())
        
        entry_data = {
            "date": today,
            "meal_type": "dinner",
            "custom_food_name": "Idempotency Test Food",
            "grams": 150,
            "calories": 200,
            "protein": 15,
            "carbs": 25,
            "fats": 8,
            "client_request_id": client_request_id
        }
        
        headers = {"Authorization": f"Bearer {self.token_a}"}
        
        # Make 3 identical requests
        responses = []
        for i in range(3):
            response, success, error = self.make_request("POST", "/diary/entry", entry_data, headers)
            
            if not success:
                self.log_test("Idempotency", False, f"Request {i+1} failed: {error}")
                return False
            
            if response.status_code != 200:
                self.log_test("Idempotency", False, f"Request {i+1} failed with status {response.status_code}")
                return False
            
            responses.append(response.json())
        
        # All responses should have the same entry_id
        entry_ids = [resp["entry_id"] for resp in responses]
        
        if len(set(entry_ids)) == 1:
            self.log_test("Idempotency", True, f"All 3 requests returned same entry_id: {entry_ids[0]}")
            return True
        else:
            self.log_test("Idempotency", False, f"Different entry_ids returned: {entry_ids}")
            return False
    
    def test_daily_totals_in_post_response(self):
        """Test 6: Daily totals in POST response"""
        if not self.token_a:
            self.log_test("Daily Totals in POST Response", False, "No authentication token")
            return False
        
        today = datetime.now().strftime("%Y-%m-%d")
        entry_data = {
            "date": today,
            "meal_type": "snack",
            "custom_food_name": "Daily Totals Test Food",
            "grams": 50,
            "calories": 100,
            "protein": 5,
            "carbs": 10,
            "fats": 4,
            "client_request_id": str(uuid.uuid4())
        }
        
        headers = {"Authorization": f"Bearer {self.token_a}"}
        response, success, error = self.make_request("POST", "/diary/entry", entry_data, headers)
        
        if not success:
            self.log_test("Daily Totals in POST Response", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            
            if "daily_totals" in data:
                daily_totals = data["daily_totals"]
                required_fields = ["calories", "protein", "carbs", "fats"]
                missing_fields = [field for field in required_fields if field not in daily_totals]
                
                if missing_fields:
                    self.log_test("Daily Totals in POST Response", False, f"Missing daily_totals fields: {missing_fields}")
                    return False
                
                self.log_test("Daily Totals in POST Response", True, f"Daily totals included: {daily_totals['calories']} cal, {daily_totals['protein']}g protein")
                return True
            else:
                self.log_test("Daily Totals in POST Response", False, "daily_totals not included in response")
                return False
        else:
            self.log_test("Daily Totals in POST Response", False, f"Status code: {response.status_code}")
            return False
    
    def test_daily_totals_in_put_response(self):
        """Test 7: Daily totals in PUT response"""
        if not self.token_a:
            self.log_test("Daily Totals in PUT Response", False, "No authentication token")
            return False
        
        # First create an entry
        today = datetime.now().strftime("%Y-%m-%d")
        entry_data = {
            "date": today,
            "meal_type": "breakfast",
            "custom_food_name": "PUT Test Food",
            "grams": 100,
            "calories": 150,
            "protein": 10,
            "carbs": 20,
            "fats": 6,
            "client_request_id": str(uuid.uuid4())
        }
        
        headers = {"Authorization": f"Bearer {self.token_a}"}
        response, success, error = self.make_request("POST", "/diary/entry", entry_data, headers)
        
        if not success or response.status_code != 200:
            self.log_test("Daily Totals in PUT Response", False, f"Failed to create test entry: {error}")
            return False
        
        entry_id = response.json()["entry_id"]
        
        # Now update the entry
        update_data = {"grams": 150}
        
        response, success, error = self.make_request("PUT", f"/diary/entry/{entry_id}", update_data, headers)
        
        if not success:
            self.log_test("Daily Totals in PUT Response", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            
            if "daily_totals" in data:
                daily_totals = data["daily_totals"]
                required_fields = ["calories", "protein", "carbs", "fats"]
                missing_fields = [field for field in required_fields if field not in daily_totals]
                
                if missing_fields:
                    self.log_test("Daily Totals in PUT Response", False, f"Missing daily_totals fields: {missing_fields}")
                    return False
                
                self.log_test("Daily Totals in PUT Response", True, f"Daily totals included in PUT: {daily_totals['calories']} cal")
                return True
            else:
                self.log_test("Daily Totals in PUT Response", False, "daily_totals not included in PUT response")
                return False
        else:
            self.log_test("Daily Totals in PUT Response", False, f"Status code: {response.status_code}")
            return False
    
    def test_daily_totals_in_delete_response(self):
        """Test 8: Daily totals in DELETE response"""
        if not self.token_a:
            self.log_test("Daily Totals in DELETE Response", False, "No authentication token")
            return False
        
        # First create an entry
        today = datetime.now().strftime("%Y-%m-%d")
        entry_data = {
            "date": today,
            "meal_type": "lunch",
            "custom_food_name": "DELETE Test Food",
            "grams": 80,
            "calories": 120,
            "protein": 8,
            "carbs": 15,
            "fats": 4,
            "client_request_id": str(uuid.uuid4())
        }
        
        headers = {"Authorization": f"Bearer {self.token_a}"}
        response, success, error = self.make_request("POST", "/diary/entry", entry_data, headers)
        
        if not success or response.status_code != 200:
            self.log_test("Daily Totals in DELETE Response", False, f"Failed to create test entry: {error}")
            return False
        
        entry_id = response.json()["entry_id"]
        
        # Now delete the entry
        response, success, error = self.make_request("DELETE", f"/diary/entry/{entry_id}", headers=headers)
        
        if not success:
            self.log_test("Daily Totals in DELETE Response", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            
            if "daily_totals" in data:
                daily_totals = data["daily_totals"]
                required_fields = ["calories", "protein", "carbs", "fats"]
                missing_fields = [field for field in required_fields if field not in daily_totals]
                
                if missing_fields:
                    self.log_test("Daily Totals in DELETE Response", False, f"Missing daily_totals fields: {missing_fields}")
                    return False
                
                self.log_test("Daily Totals in DELETE Response", True, f"Daily totals included in DELETE: {daily_totals['calories']} cal")
                return True
            else:
                self.log_test("Daily Totals in DELETE Response", False, "daily_totals not included in DELETE response")
                return False
        else:
            self.log_test("Daily Totals in DELETE Response", False, f"Status code: {response.status_code}")
            return False
    
    def test_get_diary_date_structure(self):
        """Test 9: GET /api/diary/{date} returns proper structure"""
        if not self.token_a:
            self.log_test("GET Diary Date Structure", False, "No authentication token")
            return False
        
        today = datetime.now().strftime("%Y-%m-%d")
        headers = {"Authorization": f"Bearer {self.token_a}"}
        response, success, error = self.make_request("GET", f"/diary/{today}", headers=headers)
        
        if not success:
            self.log_test("GET Diary Date Structure", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            
            # Check required top-level fields
            required_fields = ["totals", "meals", "meal_totals"]
            missing_fields = [field for field in required_fields if field not in data]
            
            if missing_fields:
                self.log_test("GET Diary Date Structure", False, f"Missing top-level fields: {missing_fields}")
                return False
            
            # Check totals structure
            totals = data["totals"]
            total_fields = ["calories", "protein", "carbs", "fats"]
            missing_total_fields = [field for field in total_fields if field not in totals]
            
            if missing_total_fields:
                self.log_test("GET Diary Date Structure", False, f"Missing totals fields: {missing_total_fields}")
                return False
            
            # Check that totals are properly rounded
            if not isinstance(totals["calories"], int):
                self.log_test("GET Diary Date Structure", False, f"Calories not integer: {totals['calories']}")
                return False
            
            # Check meal_totals structure
            meal_totals = data["meal_totals"]
            expected_meals = ["breakfast", "lunch", "dinner", "snack"]
            
            for meal in expected_meals:
                if meal not in meal_totals:
                    self.log_test("GET Diary Date Structure", False, f"Missing meal in meal_totals: {meal}")
                    return False
                
                meal_total = meal_totals[meal]
                for field in total_fields:
                    if field not in meal_total:
                        self.log_test("GET Diary Date Structure", False, f"Missing {field} in {meal} totals")
                        return False
            
            self.log_test("GET Diary Date Structure", True, f"Proper structure with {totals['calories']} total calories")
            return True
        else:
            self.log_test("GET Diary Date Structure", False, f"Status code: {response.status_code}")
            return False
    
    def test_get_weekly_totals_structure(self):
        """Test 10: GET /api/diary/weekly-totals returns proper structure"""
        if not self.token_a:
            self.log_test("GET Weekly Totals Structure", False, "No authentication token")
            return False
        
        # Get Monday of current week as week_start parameter
        today = datetime.now()
        monday = today - timedelta(days=today.weekday())
        week_start = monday.strftime("%Y-%m-%d")
        
        headers = {"Authorization": f"Bearer {self.token_a}"}
        response, success, error = self.make_request("GET", f"/diary/weekly-totals?week_start={week_start}", headers=headers)
        
        if not success:
            self.log_test("GET Weekly Totals Structure", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            
            # Check required top-level fields
            required_fields = ["daily_breakdown", "weekly_totals", "daily_averages"]
            missing_fields = [field for field in required_fields if field not in data]
            
            if missing_fields:
                self.log_test("GET Weekly Totals Structure", False, f"Missing top-level fields: {missing_fields}")
                return False
            
            # Check weekly_totals structure
            weekly_totals = data["weekly_totals"]
            total_fields = ["calories", "protein", "carbs", "fats"]
            missing_total_fields = [field for field in total_fields if field not in weekly_totals]
            
            if missing_total_fields:
                self.log_test("GET Weekly Totals Structure", False, f"Missing weekly_totals fields: {missing_total_fields}")
                return False
            
            # Check daily_averages structure
            daily_averages = data["daily_averages"]
            missing_avg_fields = [field for field in total_fields if field not in daily_averages]
            
            if missing_avg_fields:
                self.log_test("GET Weekly Totals Structure", False, f"Missing daily_averages fields: {missing_avg_fields}")
                return False
            
            # Check that values are properly rounded
            if not isinstance(weekly_totals["calories"], int):
                self.log_test("GET Weekly Totals Structure", False, f"Weekly calories not integer: {weekly_totals['calories']}")
                return False
            
            # Check daily_breakdown is a dict
            if not isinstance(data["daily_breakdown"], dict):
                self.log_test("GET Weekly Totals Structure", False, f"daily_breakdown not a dict: {type(data['daily_breakdown'])}")
                return False
            
            self.log_test("GET Weekly Totals Structure", True, f"Proper structure with {weekly_totals['calories']} weekly calories")
            return True
        else:
            self.log_test("GET Weekly Totals Structure", False, f"Status code: {response.status_code}")
            return False
    
    def test_authorization_cross_user_update(self):
        """Test 11: Authorization - 403 for wrong user (UPDATE)"""
        if not self.token_a or not self.token_b:
            self.log_test("Authorization - Cross User Update", False, "Need both user tokens (skipping)")
            return True  # Skip test if we don't have both users
        
        # Create entry as user A
        today = datetime.now().strftime("%Y-%m-%d")
        entry_data = {
            "date": today,
            "meal_type": "breakfast",
            "custom_food_name": "User A Food",
            "grams": 100,
            "calories": 150,
            "protein": 10,
            "carbs": 20,
            "fats": 6,
            "client_request_id": str(uuid.uuid4())
        }
        
        headers_a = {"Authorization": f"Bearer {self.token_a}"}
        response, success, error = self.make_request("POST", "/diary/entry", entry_data, headers_a)
        
        if not success or response.status_code != 200:
            self.log_test("Authorization - Cross User Update", False, f"Failed to create entry as user A: {error}")
            return False
        
        entry_id = response.json()["entry_id"]
        
        # Try to update as user B
        update_data = {"grams": 200}
        headers_b = {"Authorization": f"Bearer {self.token_b}"}
        
        response, success, error = self.make_request("PUT", f"/diary/entry/{entry_id}", update_data, headers_b)
        
        if not success:
            self.log_test("Authorization - Cross User Update", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 403:
            data = response.json()
            if "detail" in data:
                self.log_test("Authorization - Cross User Update", True, f"Correctly returned 403: {data['detail']}")
                return True
            else:
                self.log_test("Authorization - Cross User Update", False, "403 response missing detail")
                return False
        elif response.status_code == 404:
            # Entry not found for user B is also acceptable
            self.log_test("Authorization - Cross User Update", True, "Entry not found for user B (acceptable)")
            return True
        else:
            self.log_test("Authorization - Cross User Update", False, f"Expected 403/404, got {response.status_code}")
            return False
    
    def test_authorization_cross_user_delete(self):
        """Test 12: Authorization - 403 for wrong user (DELETE)"""
        if not self.token_a or not self.token_b:
            self.log_test("Authorization - Cross User Delete", False, "Need both user tokens (skipping)")
            return True  # Skip test if we don't have both users
        
        # Create entry as user A
        today = datetime.now().strftime("%Y-%m-%d")
        entry_data = {
            "date": today,
            "meal_type": "lunch",
            "custom_food_name": "User A Food 2",
            "grams": 120,
            "calories": 180,
            "protein": 12,
            "carbs": 24,
            "fats": 7,
            "client_request_id": str(uuid.uuid4())
        }
        
        headers_a = {"Authorization": f"Bearer {self.token_a}"}
        response, success, error = self.make_request("POST", "/diary/entry", entry_data, headers_a)
        
        if not success or response.status_code != 200:
            self.log_test("Authorization - Cross User Delete", False, f"Failed to create entry as user A: {error}")
            return False
        
        entry_id = response.json()["entry_id"]
        
        # Try to delete as user B
        headers_b = {"Authorization": f"Bearer {self.token_b}"}
        
        response, success, error = self.make_request("DELETE", f"/diary/entry/{entry_id}", headers=headers_b)
        
        if not success:
            self.log_test("Authorization - Cross User Delete", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 403:
            data = response.json()
            if "detail" in data:
                self.log_test("Authorization - Cross User Delete", True, f"Correctly returned 403: {data['detail']}")
                return True
            else:
                self.log_test("Authorization - Cross User Delete", False, "403 response missing detail")
                return False
        elif response.status_code == 404:
            # Entry not found for user B is also acceptable
            self.log_test("Authorization - Cross User Delete", True, "Entry not found for user B (acceptable)")
            return True
        else:
            self.log_test("Authorization - Cross User Delete", False, f"Expected 403/404, got {response.status_code}")
            return False
    
    def run_all_tests(self):
        """Run all diary hardening tests"""
        print(f"🚀 Starting Diary API Hardening Tests for NutriPilot")
        print(f"📍 Base URL: {self.base_url}")
        print("=" * 60)
        
        # Setup users first
        if not self.setup_test_users():
            print("❌ Failed to setup test users")
            return 0, 1
        
        # Test sequence following the review request
        tests = [
            self.test_validation_reject_zero_grams,
            self.test_validation_reject_negative_grams,
            self.test_validation_reject_zero_grams_put,
            self.test_server_side_rounding,
            self.test_idempotency,
            self.test_daily_totals_in_post_response,
            self.test_daily_totals_in_put_response,
            self.test_daily_totals_in_delete_response,
            self.test_get_diary_date_structure,
            self.test_get_weekly_totals_structure,
            self.test_authorization_cross_user_update,
            self.test_authorization_cross_user_delete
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
        print(f"📊 DIARY HARDENING TEST SUMMARY")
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
    tester = DiaryHardeningTester()
    passed, failed = tester.run_all_tests()
    
    # Exit with error code if any tests failed
    sys.exit(0 if failed == 0 else 1)

if __name__ == "__main__":
    main()