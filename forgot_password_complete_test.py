#!/usr/bin/env python3
"""
Complete Forgot Password Feature Test Suite for Nutripilot
Tests the full end-to-end forgot password flow including valid token usage
"""

import requests
import json
import sys
import time
import re
from datetime import datetime
from typing import Dict, Any, Optional

# Configuration
BASE_URL = "https://pro-client-dashboard.preview.emergentagent.com/api"
TEST_EMAIL = "test@test.com"
TEST_PASSWORD = "password123"
TEST_NEW_PASSWORD = "NewTestPass123"

class CompleteForgotPasswordTester:
    def __init__(self):
        self.base_url = BASE_URL
        self.token = None
        self.reset_token = None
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
    
    def extract_reset_token_from_logs(self):
        """Extract the most recent reset token from backend logs"""
        try:
            import subprocess
            result = subprocess.run(['tail', '-n', '100', '/var/log/supervisor/backend.err.log'], 
                                  capture_output=True, text=True)
            
            if result.returncode == 0:
                log_content = result.stdout
                
                # Look for reset links in the logs
                pattern = r'🔗 https://[^/]+/reset-password\?token=([^&]+)&email=' + re.escape(TEST_EMAIL)
                matches = re.findall(pattern, log_content)
                
                if matches:
                    # Get the most recent token
                    self.reset_token = matches[-1]
                    return True
                else:
                    return False
            else:
                return False
        except Exception as e:
            print(f"Error extracting token from logs: {e}")
            return False
    
    # ==================== COMPLETE FORGOT PASSWORD FLOW TESTS ====================
    
    def test_forgot_password_request(self):
        """Test 1: Request password reset and extract token from logs"""
        forgot_data = {"email": TEST_EMAIL}
        
        response, success, error = self.make_request("POST", "/auth/forgot-password", forgot_data)
        
        if not success:
            self.log_test("Forgot Password Request", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if "message" in data:
                # Wait a moment for logs to be written
                time.sleep(2)
                
                # Extract token from logs
                if self.extract_reset_token_from_logs():
                    self.log_test("Forgot Password Request", True, f"Reset link generated, token extracted: {self.reset_token[:20]}...")
                    return True
                else:
                    self.log_test("Forgot Password Request", False, "Could not extract reset token from logs")
                    return False
            else:
                self.log_test("Forgot Password Request", False, f"Missing message field: {data}")
                return False
        else:
            self.log_test("Forgot Password Request", False, f"Status code: {response.status_code}, Response: {response.text}")
            return False
    
    def test_reset_password_with_valid_token(self):
        """Test 2: Reset password with valid token from logs"""
        if not self.reset_token:
            self.log_test("Reset Password - Valid Token", False, "No reset token available")
            return False
        
        reset_data = {
            "email": TEST_EMAIL,
            "token": self.reset_token,
            "new_password": TEST_NEW_PASSWORD
        }
        
        response, success, error = self.make_request("POST", "/auth/reset-password", reset_data)
        
        if not success:
            self.log_test("Reset Password - Valid Token", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if "message" in data and "successfully" in data["message"].lower():
                self.log_test("Reset Password - Valid Token", True, f"Password reset successful: {data['message']}")
                return True
            else:
                self.log_test("Reset Password - Valid Token", False, f"Unexpected message: {data}")
                return False
        else:
            self.log_test("Reset Password - Valid Token", False, f"Status code: {response.status_code}, Response: {response.text}")
            return False
    
    def test_login_with_new_password(self):
        """Test 3: Login with new password after reset"""
        login_data = {
            "email": TEST_EMAIL,
            "password": TEST_NEW_PASSWORD
        }
        
        response, success, error = self.make_request("POST", "/auth/login", login_data)
        
        if not success:
            self.log_test("Login with New Password", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 200:
            data = response.json()
            if "token" in data and "user" in data:
                self.token = data["token"]
                self.log_test("Login with New Password", True, f"Successfully logged in with new password")
                return True
            else:
                self.log_test("Login with New Password", False, f"Missing token or user data: {data}")
                return False
        else:
            self.log_test("Login with New Password", False, f"Status code: {response.status_code}, Response: {response.text}")
            return False
    
    def test_login_with_old_password_fails(self):
        """Test 4: Verify old password no longer works"""
        login_data = {
            "email": TEST_EMAIL,
            "password": TEST_PASSWORD
        }
        
        response, success, error = self.make_request("POST", "/auth/login", login_data)
        
        if not success:
            self.log_test("Old Password Fails", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 401:
            data = response.json()
            if "detail" in data and ("invalid" in data["detail"].lower() or "password" in data["detail"].lower()):
                self.log_test("Old Password Fails", True, f"Old password correctly rejected: {data['detail']}")
                return True
            else:
                self.log_test("Old Password Fails", False, f"Wrong error message: {data}")
                return False
        else:
            self.log_test("Old Password Fails", False, f"Expected 401, got status code: {response.status_code}")
            return False
    
    def test_reset_token_cannot_be_reused(self):
        """Test 5: Verify reset token cannot be reused"""
        if not self.reset_token:
            self.log_test("Reset Token Reuse", False, "No reset token available")
            return False
        
        reset_data = {
            "email": TEST_EMAIL,
            "token": self.reset_token,
            "new_password": "AnotherPassword123"
        }
        
        response, success, error = self.make_request("POST", "/auth/reset-password", reset_data)
        
        if not success:
            self.log_test("Reset Token Reuse", False, f"Request failed: {error}")
            return False
        
        if response.status_code == 400:
            data = response.json()
            if "detail" in data and ("invalid" in data["detail"].lower() or "expired" in data["detail"].lower()):
                self.log_test("Reset Token Reuse", True, f"Token correctly rejected for reuse: {data['detail']}")
                return True
            else:
                self.log_test("Reset Token Reuse", False, f"Wrong error message: {data}")
                return False
        else:
            self.log_test("Reset Token Reuse", False, f"Expected 400, got status code: {response.status_code}")
            return False
    
    def test_rate_limiting_after_delay(self):
        """Test 6: Rate limiting works correctly"""
        forgot_data = {"email": TEST_EMAIL}
        
        # Make 3 requests quickly
        for i in range(3):
            response, success, error = self.make_request("POST", "/auth/forgot-password", forgot_data)
            
            if not success:
                self.log_test("Rate Limiting After Delay", False, f"Request {i+1} failed: {error}")
                return False
            
            if i < 2:
                # First 2 should succeed
                if response.status_code != 200:
                    self.log_test("Rate Limiting After Delay", False, f"Request {i+1} should succeed but got: {response.status_code}")
                    return False
            else:
                # 3rd request should be rate limited
                if response.status_code == 429:
                    data = response.json()
                    if "detail" in data and ("too many" in data["detail"].lower() or "rate" in data["detail"].lower()):
                        self.log_test("Rate Limiting After Delay", True, f"Rate limiting working: {data['detail']}")
                        return True
                    else:
                        self.log_test("Rate Limiting After Delay", False, f"Wrong rate limit message: {data}")
                        return False
                else:
                    self.log_test("Rate Limiting After Delay", False, f"Expected 429 after 3 requests, got: {response.status_code}")
                    return False
        
        return False
    
    def test_password_validation_comprehensive(self):
        """Test 7: Comprehensive password validation"""
        test_cases = [
            ("short", "Password must be at least 8 characters long"),
            ("12345678", "Password must contain at least one letter"),
            ("onlyletters", "Password must contain at least one number")
        ]
        
        all_passed = True
        
        for password, expected_error in test_cases:
            reset_data = {
                "email": TEST_EMAIL,
                "token": "dummy_token",
                "new_password": password
            }
            
            response, success, error = self.make_request("POST", "/auth/reset-password", reset_data)
            
            if not success:
                self.log_test(f"Password Validation - {password}", False, f"Request failed: {error}")
                all_passed = False
                continue
            
            if response.status_code == 400:
                data = response.json()
                if "detail" in data and any(keyword in data["detail"] for keyword in expected_error.lower().split()):
                    continue  # This test case passed
                else:
                    self.log_test(f"Password Validation - {password}", False, f"Wrong error: {data['detail']}")
                    all_passed = False
            else:
                self.log_test(f"Password Validation - {password}", False, f"Expected 400, got: {response.status_code}")
                all_passed = False
        
        if all_passed:
            self.log_test("Password Validation Comprehensive", True, "All password validation rules working correctly")
            return True
        else:
            self.log_test("Password Validation Comprehensive", False, "Some password validation rules failed")
            return False
    
    def run_all_tests(self):
        """Run all complete forgot password tests"""
        print(f"🔐 Starting Complete Forgot Password Feature Tests")
        print(f"📍 Base URL: {self.base_url}")
        print(f"📧 Test Email: {TEST_EMAIL}")
        print("=" * 60)
        
        # Test sequence for complete flow
        tests = [
            self.test_forgot_password_request,
            self.test_reset_password_with_valid_token,
            self.test_login_with_new_password,
            self.test_login_with_old_password_fails,
            self.test_reset_token_cannot_be_reused,
            self.test_rate_limiting_after_delay,
            self.test_password_validation_comprehensive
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
        print(f"📊 COMPLETE FORGOT PASSWORD TEST SUMMARY")
        print(f"✅ Passed: {passed}")
        print(f"❌ Failed: {failed}")
        print(f"📈 Success Rate: {(passed/(passed+failed)*100):.1f}%")
        
        # Detailed results
        print("\n📋 DETAILED RESULTS:")
        for result in self.test_results:
            print(f"{result['status']}: {result['test']}")
            if result['details']:
                print(f"   {result['details']}")
        
        # Show current password for reference
        print(f"\n🔑 CURRENT PASSWORD: {TEST_NEW_PASSWORD}")
        print(f"📧 TEST EMAIL: {TEST_EMAIL}")
        
        return passed, failed

def main():
    """Main test execution"""
    tester = CompleteForgotPasswordTester()
    passed, failed = tester.run_all_tests()
    
    # Exit with error code if any tests failed
    sys.exit(0 if failed == 0 else 1)

if __name__ == "__main__":
    main()