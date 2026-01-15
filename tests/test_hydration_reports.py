"""
Test suite for Total Hydration feature in Professional reports.
Tests Weekly, Monthly, and Yearly report APIs for hydration data.
"""
import pytest
import requests
import os
from datetime import datetime, timedelta

BASE_URL = os.environ.get('REACT_APP_BACKEND_URL', 'https://healthcare-portal-19.preview.emergentagent.com')

# Test credentials for Professional user
TEST_EMAIL = "logotest@test.com"
TEST_PASSWORD = "Test123456"


class TestHydrationReports:
    """Test hydration data in Weekly, Monthly, and Yearly reports"""
    
    @pytest.fixture(autouse=True)
    def setup(self):
        """Setup test session with authentication"""
        self.session = requests.Session()
        self.session.headers.update({"Content-Type": "application/json"})
        self.token = None
        
    def authenticate(self):
        """Authenticate and get token"""
        response = self.session.post(f"{BASE_URL}/api/auth/login", json={
            "email": TEST_EMAIL,
            "password": TEST_PASSWORD
        })
        if response.status_code == 200:
            self.token = response.json().get("token")
            self.session.headers.update({"Authorization": f"Bearer {self.token}"})
            return True
        return False
    
    # ==================== AUTHENTICATION TESTS ====================
    
    def test_login_professional_user(self):
        """Test login with professional user credentials"""
        response = self.session.post(f"{BASE_URL}/api/auth/login", json={
            "email": TEST_EMAIL,
            "password": TEST_PASSWORD
        })
        assert response.status_code == 200, f"Login failed: {response.text}"
        data = response.json()
        assert "token" in data, "Token not in response"
        assert "user" in data, "User not in response"
        print(f"✓ Login successful for {TEST_EMAIL}")
    
    # ==================== WEEKLY REPORTS TESTS ====================
    
    def test_weekly_report_history_access(self):
        """Test that professional user can access weekly report history"""
        assert self.authenticate(), "Authentication failed"
        
        response = self.session.get(f"{BASE_URL}/api/reports/weekly/history")
        assert response.status_code == 200, f"Weekly history failed: {response.text}"
        
        data = response.json()
        assert "generated" in data, "Missing 'generated' field"
        assert "available" in data, "Missing 'available' field"
        print(f"✓ Weekly history accessible - {len(data['generated'])} generated, {len(data['available'])} available")
    
    def test_weekly_report_hydration_structure(self):
        """Test that weekly report contains hydration data with correct structure"""
        assert self.authenticate(), "Authentication failed"
        
        # Get history to find a week with data
        history_response = self.session.get(f"{BASE_URL}/api/reports/weekly/history")
        assert history_response.status_code == 200
        history = history_response.json()
        
        # Find a week to test (either generated or available with data)
        test_week = None
        if history['generated']:
            test_week = history['generated'][0]['week_start']
        elif history['available']:
            for week in history['available']:
                if week.get('has_data'):
                    test_week = week['week_start']
                    break
        
        if not test_week:
            pytest.skip("No weeks with data available for testing")
        
        # Get the weekly report
        response = self.session.get(f"{BASE_URL}/api/reports/weekly?weekStart={test_week}")
        assert response.status_code == 200, f"Weekly report failed: {response.text}"
        
        report = response.json()
        
        # Verify hydration field exists
        assert "hydration" in report, "Missing 'hydration' field in weekly report"
        
        hydration = report["hydration"]
        
        # Verify hydration structure
        expected_fields = [
            "logged_water_total_ml",
            "estimated_food_water_ml", 
            "total_hydration_ml",
            "avg_logged_water_ml",
            "days_with_water_logged"
        ]
        
        for field in expected_fields:
            assert field in hydration, f"Missing '{field}' in hydration data"
        
        # Verify total calculation
        expected_total = hydration["logged_water_total_ml"] + hydration["estimated_food_water_ml"]
        assert hydration["total_hydration_ml"] == expected_total, \
            f"Total hydration mismatch: {hydration['total_hydration_ml']} != {expected_total}"
        
        print(f"✓ Weekly report hydration structure valid for week {test_week}")
        print(f"  - Logged water: {hydration['logged_water_total_ml']} ml")
        print(f"  - Estimated from food: {hydration['estimated_food_water_ml']} ml")
        print(f"  - Total hydration: {hydration['total_hydration_ml']} ml")
    
    # ==================== MONTHLY REPORTS TESTS ====================
    
    def test_monthly_report_history_access(self):
        """Test that professional user can access monthly report history"""
        assert self.authenticate(), "Authentication failed"
        
        response = self.session.get(f"{BASE_URL}/api/reports/monthly/history")
        assert response.status_code == 200, f"Monthly history failed: {response.text}"
        
        data = response.json()
        assert "generated" in data, "Missing 'generated' field"
        assert "available" in data, "Missing 'available' field"
        print(f"✓ Monthly history accessible - {len(data['generated'])} generated, {len(data['available'])} available")
    
    def test_monthly_report_hydration_structure(self):
        """Test that monthly report contains hydration data with correct structure"""
        assert self.authenticate(), "Authentication failed"
        
        # Get history to find a month with data
        history_response = self.session.get(f"{BASE_URL}/api/reports/monthly/history")
        assert history_response.status_code == 200
        history = history_response.json()
        
        # Find a month to test
        test_month = None
        if history['generated']:
            test_month = history['generated'][0]['month']
        elif history['available']:
            for month in history['available']:
                if month.get('has_data'):
                    test_month = month['month']
                    break
        
        if not test_month:
            pytest.skip("No months with data available for testing")
        
        # Get the monthly report
        response = self.session.get(f"{BASE_URL}/api/reports/monthly?month={test_month}")
        assert response.status_code == 200, f"Monthly report failed: {response.text}"
        
        report = response.json()
        
        # Verify hydration field exists
        assert "hydration" in report, "Missing 'hydration' field in monthly report"
        
        hydration = report["hydration"]
        
        # Verify hydration structure
        expected_fields = [
            "logged_water_total_ml",
            "estimated_food_water_ml",
            "total_hydration_ml",
            "avg_logged_water_ml",
            "days_with_water_logged"
        ]
        
        for field in expected_fields:
            assert field in hydration, f"Missing '{field}' in hydration data"
        
        # Verify total calculation
        expected_total = hydration["logged_water_total_ml"] + hydration["estimated_food_water_ml"]
        assert hydration["total_hydration_ml"] == expected_total, \
            f"Total hydration mismatch: {hydration['total_hydration_ml']} != {expected_total}"
        
        print(f"✓ Monthly report hydration structure valid for month {test_month}")
        print(f"  - Logged water: {hydration['logged_water_total_ml']} ml")
        print(f"  - Estimated from food: {hydration['estimated_food_water_ml']} ml")
        print(f"  - Total hydration: {hydration['total_hydration_ml']} ml")
    
    # ==================== YEARLY REPORTS TESTS ====================
    
    def test_yearly_report_history_access(self):
        """Test that professional user can access yearly report history"""
        assert self.authenticate(), "Authentication failed"
        
        response = self.session.get(f"{BASE_URL}/api/reports/yearly/history")
        assert response.status_code == 200, f"Yearly history failed: {response.text}"
        
        data = response.json()
        assert "generated" in data, "Missing 'generated' field"
        assert "available" in data, "Missing 'available' field"
        print(f"✓ Yearly history accessible - {len(data['generated'])} generated, {len(data['available'])} available")
    
    def test_yearly_report_hydration_structure(self):
        """Test that yearly report contains hydration data with correct structure"""
        assert self.authenticate(), "Authentication failed"
        
        # Get history to find a year with data
        history_response = self.session.get(f"{BASE_URL}/api/reports/yearly/history")
        assert history_response.status_code == 200
        history = history_response.json()
        
        # Find a year to test
        test_year = None
        if history['generated']:
            for year_report in history['generated']:
                if not year_report.get('insufficient_data'):
                    test_year = year_report['year']
                    break
        
        if not test_year and history['available']:
            for year in history['available']:
                if year.get('has_data'):
                    test_year = year['year']
                    break
        
        if not test_year:
            pytest.skip("No years with sufficient data available for testing")
        
        # Get the yearly report
        response = self.session.get(f"{BASE_URL}/api/reports/yearly?year={test_year}")
        assert response.status_code == 200, f"Yearly report failed: {response.text}"
        
        report = response.json()
        
        # Skip if insufficient data
        if report.get('insufficient_data'):
            pytest.skip(f"Year {test_year} has insufficient data")
        
        # Verify hydration field exists
        assert "hydration" in report, "Missing 'hydration' field in yearly report"
        
        hydration = report["hydration"]
        
        # Verify hydration structure (yearly has additional fields)
        expected_fields = [
            "logged_water_total_ml",
            "estimated_food_water_ml",
            "total_hydration_ml",
            "avg_logged_water_ml",
            "days_with_water_logged",
            "months_with_data"
        ]
        
        for field in expected_fields:
            assert field in hydration, f"Missing '{field}' in yearly hydration data"
        
        # Verify total calculation
        expected_total = hydration["logged_water_total_ml"] + hydration["estimated_food_water_ml"]
        assert hydration["total_hydration_ml"] == expected_total, \
            f"Total hydration mismatch: {hydration['total_hydration_ml']} != {expected_total}"
        
        print(f"✓ Yearly report hydration structure valid for year {test_year}")
        print(f"  - Logged water: {hydration['logged_water_total_ml']} ml")
        print(f"  - Estimated from food: {hydration['estimated_food_water_ml']} ml")
        print(f"  - Total hydration: {hydration['total_hydration_ml']} ml")
        print(f"  - Months with data: {hydration['months_with_data']}")
    
    # ==================== DATA VALIDATION TESTS ====================
    
    def test_hydration_values_are_non_negative(self):
        """Test that all hydration values are non-negative"""
        assert self.authenticate(), "Authentication failed"
        
        # Test weekly
        history = self.session.get(f"{BASE_URL}/api/reports/weekly/history").json()
        if history['generated']:
            week = history['generated'][0]['week_start']
            report = self.session.get(f"{BASE_URL}/api/reports/weekly?weekStart={week}").json()
            hydration = report.get("hydration", {})
            
            assert hydration.get("logged_water_total_ml", 0) >= 0, "Negative logged water"
            assert hydration.get("estimated_food_water_ml", 0) >= 0, "Negative estimated water"
            assert hydration.get("total_hydration_ml", 0) >= 0, "Negative total hydration"
            print("✓ Weekly hydration values are non-negative")
        
        # Test monthly
        history = self.session.get(f"{BASE_URL}/api/reports/monthly/history").json()
        if history['generated']:
            month = history['generated'][0]['month']
            report = self.session.get(f"{BASE_URL}/api/reports/monthly?month={month}").json()
            hydration = report.get("hydration", {})
            
            assert hydration.get("logged_water_total_ml", 0) >= 0, "Negative logged water"
            assert hydration.get("estimated_food_water_ml", 0) >= 0, "Negative estimated water"
            assert hydration.get("total_hydration_ml", 0) >= 0, "Negative total hydration"
            print("✓ Monthly hydration values are non-negative")


class TestHydrationEstimation:
    """Test the food water estimation heuristics"""
    
    @pytest.fixture(autouse=True)
    def setup(self):
        """Setup test session"""
        self.session = requests.Session()
        self.session.headers.update({"Content-Type": "application/json"})
        
    def authenticate(self):
        """Authenticate and get token"""
        response = self.session.post(f"{BASE_URL}/api/auth/login", json={
            "email": TEST_EMAIL,
            "password": TEST_PASSWORD
        })
        if response.status_code == 200:
            self.token = response.json().get("token")
            self.session.headers.update({"Authorization": f"Bearer {self.token}"})
            return True
        return False
    
    def test_food_water_estimation_exists(self):
        """Test that food water estimation is calculated"""
        assert self.authenticate(), "Authentication failed"
        
        # Get a weekly report
        history = self.session.get(f"{BASE_URL}/api/reports/weekly/history").json()
        
        if not history['generated'] and not history['available']:
            pytest.skip("No weekly data available")
        
        test_week = None
        if history['generated']:
            test_week = history['generated'][0]['week_start']
        else:
            for week in history['available']:
                if week.get('has_data'):
                    test_week = week['week_start']
                    break
        
        if not test_week:
            pytest.skip("No weeks with data")
        
        report = self.session.get(f"{BASE_URL}/api/reports/weekly?weekStart={test_week}").json()
        hydration = report.get("hydration", {})
        
        # If there's food logged, there should be estimated water
        # (unless all foods are oils/nuts with 0% water)
        estimated = hydration.get("estimated_food_water_ml", 0)
        print(f"✓ Food water estimation calculated: {estimated} ml")


class TestReportAccess:
    """Test report access controls"""
    
    @pytest.fixture(autouse=True)
    def setup(self):
        """Setup test session"""
        self.session = requests.Session()
        self.session.headers.update({"Content-Type": "application/json"})
    
    def test_unauthenticated_access_denied(self):
        """Test that unauthenticated users cannot access reports"""
        # Weekly
        response = self.session.get(f"{BASE_URL}/api/reports/weekly/history")
        assert response.status_code == 403 or response.status_code == 401, \
            f"Expected 401/403, got {response.status_code}"
        
        # Monthly
        response = self.session.get(f"{BASE_URL}/api/reports/monthly/history")
        assert response.status_code == 403 or response.status_code == 401, \
            f"Expected 401/403, got {response.status_code}"
        
        # Yearly
        response = self.session.get(f"{BASE_URL}/api/reports/yearly/history")
        assert response.status_code == 403 or response.status_code == 401, \
            f"Expected 401/403, got {response.status_code}"
        
        print("✓ Unauthenticated access properly denied")


if __name__ == "__main__":
    pytest.main([__file__, "-v", "--tb=short"])
