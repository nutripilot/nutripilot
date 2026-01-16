#!/usr/bin/env python3
"""
Final Comprehensive Forgot Password Test Suite
Tests all requirements from the review request
"""

import requests
import json
import sys
import time
from datetime import datetime

# Configuration
BASE_URL = "https://pro-client-dashboard.preview.emergentagent.com/api"
TEST_EMAIL = "test@test.com"
CURRENT_PASSWORD = "NewTestPass123"  # Updated after previous reset
NEW_PASSWORD = "FinalTestPass456"

class FinalForgotPasswordTester:
    def __init__(self):
        self.base_url = BASE_URL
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
    
    def make_request(self, method: str, endpoint: str, data: dict = None) -> tuple:
        """Make HTTP request"""
        url = f"{self.base_url}{endpoint}"
        headers = {"Content-Type": "application/json"}
        
        try:
            if method.upper() == "POST":
                response = requests.post(url, json=data, headers=headers, timeout=30)
            else:
                response = requests.get(url, headers=headers, timeout=30)
            return response, True, ""
        except requests.exceptions.RequestException as e:
            return None, False, str(e)
    
    def test_forgot_password_valid_email(self):
        """Test POST /api/auth/forgot-password with valid email"""
        forgot_data = {"email": TEST_EMAIL}
        
        response, success, error = self.make_request("POST", "/auth/forgot-password", forgot_data)
        
        if not success:
            self.log_test("Forgot Password - Valid Email", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            expected_msg = "If an account exists with this email, a password reset link has been sent."
            if "message" in data and expected_msg in data["message"]:
                self.log_test("Forgot Password - Valid Email", True, "Generic success message returned")
                return True
            else:
                self.log_test("Forgot Password - Valid Email", False, f"Wrong message: {data}")
                return False
        elif response.status_code == 429:
            self.log_test("Forgot Password - Valid Email", True, "Rate limited (expected behavior)")
            return True
        else:
            self.log_test("Forgot Password - Valid Email", False, f"Status: {response.status_code}")
            return False
    
    def test_forgot_password_nonexistent_email(self):
        """Test with non-existent email - should return generic success"""
        forgot_data = {"email": "nonexistent@example.com"}
        
        response, success, error = self.make_request("POST", "/auth/forgot-password", forgot_data)
        
        if not success:
            self.log_test("Forgot Password - Non-existent Email", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            expected_msg = "If an account exists with this email, a password reset link has been sent."
            if "message" in data and expected_msg in data["message"]:
                self.log_test("Forgot Password - Non-existent Email", True, "Generic success (security)")
                return True
            else:
                self.log_test("Forgot Password - Non-existent Email", False, f"Wrong message: {data}")
                return False
        elif response.status_code == 429:
            self.log_test("Forgot Password - Non-existent Email", True, "Rate limited (expected)")
            return True
        else:
            self.log_test("Forgot Password - Non-existent Email", False, f"Status: {response.status_code}")
            return False
    
    def test_reset_password_invalid_token(self):
        """Test reset with invalid token"""
        reset_data = {
            "email": TEST_EMAIL,
            "token": "invalid_token_123",
            "new_password": NEW_PASSWORD
        }
        
        response, success, error = self.make_request("POST", "/auth/reset-password", reset_data)
        
        if not success:
            self.log_test("Reset Password - Invalid Token", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 400:
            data = response.json()
            if "detail" in data and ("invalid" in data["detail"].lower() or "expired" in data["detail"].lower()):
                self.log_test("Reset Password - Invalid Token", True, f"Correctly rejected: {data['detail']}")
                return True
            else:
                self.log_test("Reset Password - Invalid Token", False, f"Wrong error: {data}")
                return False
        else:
            self.log_test("Reset Password - Invalid Token", False, f"Expected 400, got: {response.status_code}")
            return False
    
    def test_password_validation_short(self):
        """Test password validation - short password"""
        reset_data = {
            "email": TEST_EMAIL,
            "token": "dummy",
            "new_password": "short"
        }
        
        response, success, error = self.make_request("POST", "/auth/reset-password", reset_data)
        
        if not success:
            self.log_test("Password Validation - Short", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 400:
            data = response.json()
            if "detail" in data and "8 characters" in data["detail"]:
                self.log_test("Password Validation - Short", True, f"Correctly rejected: {data['detail']}")
                return True
            else:
                self.log_test("Password Validation - Short", False, f"Wrong error: {data}")
                return False
        else:
            self.log_test("Password Validation - Short", False, f"Expected 400, got: {response.status_code}")
            return False
    
    def test_password_validation_no_letter(self):
        """Test password validation - no letter"""
        reset_data = {
            "email": TEST_EMAIL,
            "token": "dummy",
            "new_password": "12345678"
        }
        
        response, success, error = self.make_request("POST", "/auth/reset-password", reset_data)
        
        if not success:
            self.log_test("Password Validation - No Letter", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 400:
            data = response.json()
            if "detail" in data and "letter" in data["detail"]:
                self.log_test("Password Validation - No Letter", True, f"Correctly rejected: {data['detail']}")
                return True
            else:
                self.log_test("Password Validation - No Letter", False, f"Wrong error: {data}")
                return False
        else:
            self.log_test("Password Validation - No Letter", False, f"Expected 400, got: {response.status_code}")
            return False
    
    def test_password_validation_no_number(self):
        """Test password validation - no number"""
        reset_data = {
            "email": TEST_EMAIL,
            "token": "dummy",
            "new_password": "onlyletters"
        }
        
        response, success, error = self.make_request("POST", "/auth/reset-password", reset_data)
        
        if not success:
            self.log_test("Password Validation - No Number", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 400:
            data = response.json()
            if "detail" in data and "number" in data["detail"]:
                self.log_test("Password Validation - No Number", True, f"Correctly rejected: {data['detail']}")
                return True
            else:
                self.log_test("Password Validation - No Number", False, f"Wrong error: {data}")
                return False
        else:
            self.log_test("Password Validation - No Number", False, f"Expected 400, got: {response.status_code}")
            return False
    
    def test_login_with_current_password(self):
        """Test login with current password works"""
        login_data = {
            "email": TEST_EMAIL,
            "password": CURRENT_PASSWORD
        }
        
        response, success, error = self.make_request("POST", "/auth/login", login_data)
        
        if not success:
            self.log_test("Login with Current Password", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if "token" in data and "user" in data:
                self.log_test("Login with Current Password", True, "Login successful")
                return True
            else:
                self.log_test("Login with Current Password", False, f"Missing data: {data}")
                return False
        else:
            self.log_test("Login with Current Password", False, f"Status: {response.status_code}")
            return False
    
    def test_backend_logs_check(self):
        """Check if backend logs contain mocked email"""
        try:
            import subprocess
            result = subprocess.run(['tail', '-n', '50', '/var/log/supervisor/backend.err.log'], 
                                  capture_output=True, text=True)
            
            if result.returncode == 0:
                log_content = result.stdout
                
                # Look for forgot password logs
                if "FORGOT-PASSWORD" in log_content and "MOCKED EMAIL" in log_content:
                    self.log_test("Backend Logs Check", True, "Mocked email found in logs")
                    return True
                else:
                    self.log_test("Backend Logs Check", False, "No mocked email found in recent logs")
                    return False
            else:
                self.log_test("Backend Logs Check", False, "Could not read logs")
                return False
        except Exception as e:
            self.log_test("Backend Logs Check", False, f"Error: {e}")
            return False
    
    def run_all_tests(self):
        """Run all tests"""
        print(f"🔐 Final Forgot Password Feature Tests")
        print(f"📍 Base URL: {self.base_url}")
        print(f"📧 Test Email: {TEST_EMAIL}")
        print("=" * 60)
        
        tests = [
            self.test_forgot_password_valid_email,
            self.test_forgot_password_nonexistent_email,
            self.test_reset_password_invalid_token,
            self.test_password_validation_short,
            self.test_password_validation_no_letter,
            self.test_password_validation_no_number,
            self.test_login_with_current_password,
            self.test_backend_logs_check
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
            print()
        
        # Summary
        print("=" * 60)
        print(f"📊 FINAL TEST SUMMARY")
        print(f"✅ Passed: {passed}")
        print(f"❌ Failed: {failed}")
        print(f"📈 Success Rate: {(passed/(passed+failed)*100):.1f}%")
        
        print("\n📋 DETAILED RESULTS:")
        for result in self.test_results:
            print(f"{result['status']}: {result['test']}")
            if result['details']:
                print(f"   {result['details']}")
        
        print(f"\n🔑 CURRENT PASSWORD: {CURRENT_PASSWORD}")
        print(f"📧 TEST EMAIL: {TEST_EMAIL}")
        
        return passed, failed

def main():
    tester = FinalForgotPasswordTester()
    passed, failed = tester.run_all_tests()
    sys.exit(0 if failed == 0 else 1)

if __name__ == "__main__":
    main()