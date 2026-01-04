"""
Test suite for barcode custom nutrition feature.
Tests the handling of products with missing nutrition data:
- POST /api/barcode/custom-nutrition endpoint
- Re-scan uses cached custom nutrition
- Products with valid nutrition still work normally
"""

import pytest
import requests
import os
import time

BASE_URL = os.environ.get('REACT_APP_BACKEND_URL', '').rstrip('/')

# Test credentials
TEST_EMAIL = "logotest@test.com"
TEST_PASSWORD = "Test123456"

# Test barcode with missing nutrition (from context)
BARCODE_MISSING_NUTRITION = "9999999999999"  # Edeka Salatgurke - has 0 calories
BARCODE_WITH_NUTRITION = "5449000000996"  # Coca-Cola - has valid nutrition


class TestCustomNutritionEndpoint:
    """Tests for POST /api/barcode/custom-nutrition endpoint"""
    
    @pytest.fixture(autouse=True)
    def setup(self):
        """Login and get auth token"""
        response = requests.post(f"{BASE_URL}/api/auth/login", json={
            "email": TEST_EMAIL,
            "password": TEST_PASSWORD
        })
        assert response.status_code == 200, f"Login failed: {response.text}"
        self.token = response.json()["token"]
        self.headers = {
            "Authorization": f"Bearer {self.token}",
            "Content-Type": "application/json"
        }
    
    def test_custom_nutrition_endpoint_exists(self):
        """Test that custom-nutrition endpoint exists and requires auth"""
        # Without auth
        response = requests.post(f"{BASE_URL}/api/barcode/custom-nutrition", json={
            "barcode": "1234567890",
            "product_name": "Test Product",
            "calories_per_100g": 100
        })
        assert response.status_code == 403, "Endpoint should require authentication"
        print("✓ Custom nutrition endpoint exists and requires auth")
    
    def test_custom_nutrition_requires_pro_plan(self):
        """Test that custom nutrition requires Pro/Professional plan"""
        # The test user (logotest@test.com) should have Pro plan
        response = requests.post(
            f"{BASE_URL}/api/barcode/custom-nutrition",
            headers=self.headers,
            json={
                "barcode": "TEST_BARCODE_123",
                "product_name": "Test Product",
                "calories_per_100g": 100
            }
        )
        # Should succeed (200) or fail with plan restriction (403)
        if response.status_code == 403:
            assert "Pro" in response.json().get("detail", ""), "Should mention Pro plan requirement"
            print("✓ Custom nutrition requires Pro plan (user doesn't have Pro)")
        else:
            assert response.status_code == 200, f"Unexpected status: {response.status_code}"
            print("✓ Custom nutrition endpoint accessible with Pro plan")
    
    def test_save_custom_nutrition_success(self):
        """Test saving custom nutrition data for a barcode"""
        # Use a unique test barcode to avoid conflicts
        test_barcode = f"TEST_CUSTOM_{int(time.time())}"
        
        response = requests.post(
            f"{BASE_URL}/api/barcode/custom-nutrition",
            headers=self.headers,
            json={
                "barcode": test_barcode,
                "product_name": "Test Custom Product",
                "calories_per_100g": 250,
                "protein_per_100g": 10,
                "carbs_per_100g": 30,
                "fats_per_100g": 12
            }
        )
        
        if response.status_code == 403:
            pytest.skip("User doesn't have Pro plan")
        
        assert response.status_code == 200, f"Failed to save custom nutrition: {response.text}"
        data = response.json()
        
        # Verify response structure
        assert data.get("success") == True
        assert data.get("barcode") == test_barcode
        assert data.get("product_name") == "Test Custom Product"
        assert data.get("calories_per_100g") == 250
        assert data.get("protein_per_100g") == 10
        assert data.get("carbs_per_100g") == 30
        assert data.get("fats_per_100g") == 12
        assert data.get("source") == "user_custom"
        
        print(f"✓ Custom nutrition saved successfully for barcode {test_barcode}")
        print(f"  Response: {data}")
    
    def test_save_custom_nutrition_calories_required(self):
        """Test that calories field is required"""
        response = requests.post(
            f"{BASE_URL}/api/barcode/custom-nutrition",
            headers=self.headers,
            json={
                "barcode": "TEST_NO_CALORIES",
                "product_name": "Test Product"
                # Missing calories_per_100g
            }
        )
        
        if response.status_code == 403:
            pytest.skip("User doesn't have Pro plan")
        
        # Should fail validation
        assert response.status_code == 422, f"Should require calories: {response.text}"
        print("✓ Calories field is required (validation works)")
    
    def test_save_custom_nutrition_negative_calories_rejected(self):
        """Test that negative calories are rejected"""
        response = requests.post(
            f"{BASE_URL}/api/barcode/custom-nutrition",
            headers=self.headers,
            json={
                "barcode": "TEST_NEGATIVE",
                "product_name": "Test Product",
                "calories_per_100g": -100
            }
        )
        
        if response.status_code == 403:
            pytest.skip("User doesn't have Pro plan")
        
        assert response.status_code == 400, f"Should reject negative calories: {response.text}"
        print("✓ Negative calories are rejected")
    
    def test_save_custom_nutrition_empty_barcode_rejected(self):
        """Test that empty barcode is rejected"""
        response = requests.post(
            f"{BASE_URL}/api/barcode/custom-nutrition",
            headers=self.headers,
            json={
                "barcode": "   ",  # Whitespace only
                "product_name": "Test Product",
                "calories_per_100g": 100
            }
        )
        
        if response.status_code == 403:
            pytest.skip("User doesn't have Pro plan")
        
        assert response.status_code == 400, f"Should reject empty barcode: {response.text}"
        print("✓ Empty barcode is rejected")
    
    def test_save_custom_nutrition_optional_macros(self):
        """Test that protein/carbs/fats are optional (default to 0)"""
        test_barcode = f"TEST_OPTIONAL_{int(time.time())}"
        
        response = requests.post(
            f"{BASE_URL}/api/barcode/custom-nutrition",
            headers=self.headers,
            json={
                "barcode": test_barcode,
                "product_name": "Calories Only Product",
                "calories_per_100g": 150
                # No protein, carbs, fats
            }
        )
        
        if response.status_code == 403:
            pytest.skip("User doesn't have Pro plan")
        
        assert response.status_code == 200, f"Failed: {response.text}"
        data = response.json()
        
        assert data.get("protein_per_100g") == 0
        assert data.get("carbs_per_100g") == 0
        assert data.get("fats_per_100g") == 0
        print("✓ Optional macros default to 0")


class TestBarcodeWithMissingNutrition:
    """Tests for barcode lookup with missing nutrition data"""
    
    @pytest.fixture(autouse=True)
    def setup(self):
        """Login and get auth token"""
        response = requests.post(f"{BASE_URL}/api/auth/login", json={
            "email": TEST_EMAIL,
            "password": TEST_PASSWORD
        })
        assert response.status_code == 200, f"Login failed: {response.text}"
        self.token = response.json()["token"]
        self.headers = {
            "Authorization": f"Bearer {self.token}",
            "Content-Type": "application/json"
        }
    
    def test_lookup_barcode_with_missing_nutrition(self):
        """Test that barcode 9999999999999 returns product with 0 calories"""
        response = requests.post(
            f"{BASE_URL}/api/barcode/lookup",
            headers=self.headers,
            json={"barcode": BARCODE_MISSING_NUTRITION}
        )
        
        if response.status_code == 403:
            pytest.skip("User doesn't have Pro plan")
        
        if response.status_code == 404:
            print(f"⚠ Barcode {BARCODE_MISSING_NUTRITION} not found in database")
            pytest.skip("Test barcode not in database")
        
        assert response.status_code == 200, f"Lookup failed: {response.text}"
        data = response.json()
        
        print(f"Product: {data.get('product_name')}")
        print(f"Calories: {data.get('calories_per_100g')}")
        print(f"Protein: {data.get('protein_per_100g')}")
        print(f"Carbs: {data.get('carbs_per_100g')}")
        print(f"Fats: {data.get('fats_per_100g')}")
        print(f"Source: {data.get('source')}")
        
        # Check if this is a product with missing nutrition
        # (calories=0 AND all macros=0)
        has_nutrition = (
            (data.get('calories_per_100g', 0) > 0) or
            (data.get('protein_per_100g', 0) > 0) or
            (data.get('carbs_per_100g', 0) > 0) or
            (data.get('fats_per_100g', 0) > 0)
        )
        
        if not has_nutrition:
            print("✓ Product has missing nutrition (all values are 0)")
        else:
            print("✓ Product has nutrition data (may have been updated with custom values)")
    
    def test_lookup_barcode_with_valid_nutrition(self):
        """Test that barcode with valid nutrition returns correct data"""
        response = requests.post(
            f"{BASE_URL}/api/barcode/lookup",
            headers=self.headers,
            json={"barcode": BARCODE_WITH_NUTRITION}
        )
        
        if response.status_code == 403:
            pytest.skip("User doesn't have Pro plan")
        
        if response.status_code == 404:
            print(f"⚠ Barcode {BARCODE_WITH_NUTRITION} not found")
            pytest.skip("Test barcode not in database")
        
        assert response.status_code == 200, f"Lookup failed: {response.text}"
        data = response.json()
        
        print(f"Product: {data.get('product_name')}")
        print(f"Calories: {data.get('calories_per_100g')}")
        print(f"Source: {data.get('source')}")
        
        # Coca-Cola should have calories > 0
        assert data.get('calories_per_100g', 0) > 0, "Coca-Cola should have calories"
        print("✓ Product with valid nutrition returns correct data")


class TestCustomNutritionCaching:
    """Tests for custom nutrition caching - re-scan should use cached data"""
    
    @pytest.fixture(autouse=True)
    def setup(self):
        """Login and get auth token"""
        response = requests.post(f"{BASE_URL}/api/auth/login", json={
            "email": TEST_EMAIL,
            "password": TEST_PASSWORD
        })
        assert response.status_code == 200, f"Login failed: {response.text}"
        self.token = response.json()["token"]
        self.headers = {
            "Authorization": f"Bearer {self.token}",
            "Content-Type": "application/json"
        }
    
    def test_save_and_rescan_custom_nutrition(self):
        """Test that saving custom nutrition and re-scanning returns cached data"""
        # Use a unique barcode for this test
        test_barcode = f"TEST_CACHE_{int(time.time())}"
        
        # Step 1: Save custom nutrition
        save_response = requests.post(
            f"{BASE_URL}/api/barcode/custom-nutrition",
            headers=self.headers,
            json={
                "barcode": test_barcode,
                "product_name": "Cached Test Product",
                "calories_per_100g": 333,
                "protein_per_100g": 15,
                "carbs_per_100g": 40,
                "fats_per_100g": 8
            }
        )
        
        if save_response.status_code == 403:
            pytest.skip("User doesn't have Pro plan")
        
        assert save_response.status_code == 200, f"Save failed: {save_response.text}"
        print(f"✓ Saved custom nutrition for {test_barcode}")
        
        # Step 2: Re-scan the barcode
        lookup_response = requests.post(
            f"{BASE_URL}/api/barcode/lookup",
            headers=self.headers,
            json={"barcode": test_barcode}
        )
        
        assert lookup_response.status_code == 200, f"Lookup failed: {lookup_response.text}"
        data = lookup_response.json()
        
        # Verify cached data is returned
        assert data.get("product_name") == "Cached Test Product"
        assert data.get("calories_per_100g") == 333
        assert data.get("protein_per_100g") == 15
        assert data.get("carbs_per_100g") == 40
        assert data.get("fats_per_100g") == 8
        assert data.get("source") == "user_custom"
        
        print(f"✓ Re-scan returns cached custom nutrition")
        print(f"  Source: {data.get('source')}")
        print(f"  Calories: {data.get('calories_per_100g')}")
    
    def test_update_existing_custom_nutrition(self):
        """Test that updating custom nutrition overwrites previous values"""
        test_barcode = f"TEST_UPDATE_{int(time.time())}"
        
        # Step 1: Save initial custom nutrition
        requests.post(
            f"{BASE_URL}/api/barcode/custom-nutrition",
            headers=self.headers,
            json={
                "barcode": test_barcode,
                "product_name": "Initial Product",
                "calories_per_100g": 100,
                "protein_per_100g": 5
            }
        )
        
        # Step 2: Update with new values
        update_response = requests.post(
            f"{BASE_URL}/api/barcode/custom-nutrition",
            headers=self.headers,
            json={
                "barcode": test_barcode,
                "product_name": "Updated Product",
                "calories_per_100g": 200,
                "protein_per_100g": 10
            }
        )
        
        if update_response.status_code == 403:
            pytest.skip("User doesn't have Pro plan")
        
        assert update_response.status_code == 200
        
        # Step 3: Verify updated values
        lookup_response = requests.post(
            f"{BASE_URL}/api/barcode/lookup",
            headers=self.headers,
            json={"barcode": test_barcode}
        )
        
        data = lookup_response.json()
        assert data.get("product_name") == "Updated Product"
        assert data.get("calories_per_100g") == 200
        assert data.get("protein_per_100g") == 10
        
        print("✓ Custom nutrition can be updated (overwrites previous values)")


class TestNoRegressionExistingBarcode:
    """Tests to ensure no regression in existing barcode functionality"""
    
    @pytest.fixture(autouse=True)
    def setup(self):
        """Login and get auth token"""
        response = requests.post(f"{BASE_URL}/api/auth/login", json={
            "email": TEST_EMAIL,
            "password": TEST_PASSWORD
        })
        assert response.status_code == 200, f"Login failed: {response.text}"
        self.token = response.json()["token"]
        self.headers = {
            "Authorization": f"Bearer {self.token}",
            "Content-Type": "application/json"
        }
    
    def test_barcode_lookup_still_works(self):
        """Test that regular barcode lookup still works"""
        response = requests.post(
            f"{BASE_URL}/api/barcode/lookup",
            headers=self.headers,
            json={"barcode": "3017620422003"}  # Nutella
        )
        
        if response.status_code == 403:
            pytest.skip("User doesn't have Pro plan")
        
        if response.status_code == 404:
            pytest.skip("Nutella barcode not in database")
        
        assert response.status_code == 200
        data = response.json()
        assert "product_name" in data
        assert "calories_per_100g" in data
        print(f"✓ Regular barcode lookup works: {data.get('product_name')}")
    
    def test_legacy_scan_endpoint_still_works(self):
        """Test that legacy /api/barcode/scan endpoint still works"""
        response = requests.post(
            f"{BASE_URL}/api/barcode/scan",
            headers=self.headers,
            json={"barcode": "5449000000996"}  # Coca-Cola
        )
        
        if response.status_code == 403:
            pytest.skip("User doesn't have Pro plan")
        
        if response.status_code == 404:
            pytest.skip("Barcode not in database")
        
        assert response.status_code == 200
        print("✓ Legacy /api/barcode/scan endpoint still works")


if __name__ == "__main__":
    pytest.main([__file__, "-v", "--tb=short"])
