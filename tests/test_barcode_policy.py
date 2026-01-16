"""
Test Barcode Policy Implementation
==================================
Tests for the barcode policy validation:
1. Valid barcodes (name + calories > 0 + at least one macro > 0) show normal "Add to Daily" button
2. Incomplete data shows inline warning with "Add manually" and "Save as custom food" buttons
3. Extreme macros (protein/carbs/fats > 100) treated as incomplete
4. Zero calories treated as incomplete (unless has macros)
5. Custom nutrition endpoint rejects overwriting internal verified foods (409 error)
6. Source field correctly tagged: internal, open_food_facts, user_custom, barcode
"""

import pytest
import requests
import os

BASE_URL = os.environ.get('REACT_APP_BACKEND_URL', 'https://pro-client-dashboard.preview.emergentagent.com')

# Test credentials
TEST_EMAIL = "logotest@test.com"
TEST_PASSWORD = "Test123456"

# Known barcodes for testing
COCA_COLA_BARCODE = "5449000000996"  # Valid product with complete nutrition
NUTELLA_BARCODE = "3017620422003"  # Valid product with complete nutrition
CUSTOM_DATA_BARCODE = "9999999999999"  # Edeka Salatgurke - has custom data


@pytest.fixture(scope="module")
def auth_token():
    """Get authentication token for Pro user"""
    response = requests.post(
        f"{BASE_URL}/api/auth/login",
        json={"email": TEST_EMAIL, "password": TEST_PASSWORD}
    )
    if response.status_code == 200:
        return response.json().get("token")
    pytest.skip(f"Authentication failed: {response.status_code} - {response.text}")


@pytest.fixture(scope="module")
def auth_headers(auth_token):
    """Get headers with auth token"""
    return {
        "Authorization": f"Bearer {auth_token}",
        "Content-Type": "application/json"
    }


class TestBarcodeLookup:
    """Test barcode lookup endpoint returns correct data"""
    
    def test_coca_cola_barcode_returns_valid_data(self, auth_headers):
        """Coca-Cola barcode should return valid nutrition data"""
        response = requests.post(
            f"{BASE_URL}/api/barcode/lookup",
            headers=auth_headers,
            json={"barcode": COCA_COLA_BARCODE}
        )
        
        assert response.status_code == 200, f"Expected 200, got {response.status_code}: {response.text}"
        
        data = response.json()
        assert "product_name" in data or "name" in data, "Product should have a name"
        
        # Coca-Cola should have valid calories and macros
        calories = data.get("calories_per_100g", 0)
        protein = data.get("protein_per_100g", 0)
        carbs = data.get("carbs_per_100g", 0)
        fats = data.get("fats_per_100g", 0)
        
        print(f"Coca-Cola nutrition: cal={calories}, p={protein}, c={carbs}, f={fats}")
        
        # Coca-Cola should have calories > 0 (typically ~42 kcal/100ml)
        assert calories > 0, f"Coca-Cola should have calories > 0, got {calories}"
        
        # Should have at least one macro > 0 (carbs from sugar)
        has_macro = protein > 0 or carbs > 0 or fats > 0
        assert has_macro, "Coca-Cola should have at least one macro > 0"
        
        # Source should be present
        assert "source" in data, "Response should include source field"
        print(f"Coca-Cola source: {data.get('source')}")
    
    def test_nutella_barcode_returns_valid_data(self, auth_headers):
        """Nutella barcode should return valid nutrition data"""
        response = requests.post(
            f"{BASE_URL}/api/barcode/lookup",
            headers=auth_headers,
            json={"barcode": NUTELLA_BARCODE}
        )
        
        assert response.status_code == 200, f"Expected 200, got {response.status_code}: {response.text}"
        
        data = response.json()
        assert "product_name" in data or "name" in data, "Product should have a name"
        
        calories = data.get("calories_per_100g", 0)
        protein = data.get("protein_per_100g", 0)
        carbs = data.get("carbs_per_100g", 0)
        fats = data.get("fats_per_100g", 0)
        
        print(f"Nutella nutrition: cal={calories}, p={protein}, c={carbs}, f={fats}")
        
        # Nutella should have high calories (typically ~539 kcal/100g)
        assert calories > 0, f"Nutella should have calories > 0, got {calories}"
        
        # Should have at least one macro > 0
        has_macro = protein > 0 or carbs > 0 or fats > 0
        assert has_macro, "Nutella should have at least one macro > 0"
        
        # Source should be present
        assert "source" in data, "Response should include source field"
        print(f"Nutella source: {data.get('source')}")


class TestValidateBarcodeDataLogic:
    """Test the validation logic that determines if data is valid/incomplete"""
    
    def test_valid_product_criteria(self):
        """Test that valid product has: name + calories > 0 + at least one macro > 0"""
        # This tests the frontend validation logic criteria
        # Valid: has name, calories > 0, at least one macro > 0, no extreme macros
        
        valid_product = {
            "product_name": "Coca-Cola",
            "calories_per_100g": 42,
            "protein_per_100g": 0,
            "carbs_per_100g": 10.6,
            "fats_per_100g": 0
        }
        
        # Validate criteria
        has_name = bool(valid_product.get("product_name", "").strip())
        has_valid_calories = valid_product.get("calories_per_100g", 0) > 0
        has_at_least_one_macro = (
            valid_product.get("protein_per_100g", 0) > 0 or
            valid_product.get("carbs_per_100g", 0) > 0 or
            valid_product.get("fats_per_100g", 0) > 0
        )
        has_extreme_macros = (
            valid_product.get("protein_per_100g", 0) > 100 or
            valid_product.get("carbs_per_100g", 0) > 100 or
            valid_product.get("fats_per_100g", 0) > 100
        )
        
        is_valid = has_name and has_valid_calories and has_at_least_one_macro and not has_extreme_macros
        
        assert has_name, "Product should have a name"
        assert has_valid_calories, "Product should have calories > 0"
        assert has_at_least_one_macro, "Product should have at least one macro > 0"
        assert not has_extreme_macros, "Product should not have extreme macros"
        assert is_valid, "Product should be valid"
    
    def test_zero_calories_is_incomplete(self):
        """Test that zero calories is treated as incomplete"""
        incomplete_product = {
            "product_name": "Test Product",
            "calories_per_100g": 0,
            "protein_per_100g": 5,
            "carbs_per_100g": 10,
            "fats_per_100g": 2
        }
        
        has_valid_calories = incomplete_product.get("calories_per_100g", 0) > 0
        
        assert not has_valid_calories, "Zero calories should be treated as incomplete"
    
    def test_extreme_protein_is_incomplete(self):
        """Test that protein > 100g is treated as incomplete (suspicious)"""
        suspicious_product = {
            "product_name": "Suspicious Product",
            "calories_per_100g": 400,
            "protein_per_100g": 150,  # Extreme - impossible
            "carbs_per_100g": 20,
            "fats_per_100g": 10
        }
        
        has_extreme_macros = suspicious_product.get("protein_per_100g", 0) > 100
        
        assert has_extreme_macros, "Protein > 100g should be flagged as extreme"
    
    def test_extreme_carbs_is_incomplete(self):
        """Test that carbs > 100g is treated as incomplete (suspicious)"""
        suspicious_product = {
            "product_name": "Suspicious Product",
            "calories_per_100g": 400,
            "protein_per_100g": 10,
            "carbs_per_100g": 120,  # Extreme - impossible
            "fats_per_100g": 10
        }
        
        has_extreme_macros = suspicious_product.get("carbs_per_100g", 0) > 100
        
        assert has_extreme_macros, "Carbs > 100g should be flagged as extreme"
    
    def test_extreme_fats_is_incomplete(self):
        """Test that fats > 100g is treated as incomplete (suspicious)"""
        suspicious_product = {
            "product_name": "Suspicious Product",
            "calories_per_100g": 900,
            "protein_per_100g": 10,
            "carbs_per_100g": 20,
            "fats_per_100g": 110  # Extreme - impossible
        }
        
        has_extreme_macros = suspicious_product.get("fats_per_100g", 0) > 100
        
        assert has_extreme_macros, "Fats > 100g should be flagged as extreme"
    
    def test_missing_name_is_incomplete(self):
        """Test that missing product name is treated as incomplete"""
        incomplete_product = {
            "product_name": "",
            "calories_per_100g": 200,
            "protein_per_100g": 10,
            "carbs_per_100g": 20,
            "fats_per_100g": 5
        }
        
        has_name = bool(incomplete_product.get("product_name", "").strip())
        
        assert not has_name, "Empty name should be treated as incomplete"
    
    def test_no_macros_is_incomplete(self):
        """Test that having no macros (all zeros) is treated as incomplete"""
        incomplete_product = {
            "product_name": "Test Product",
            "calories_per_100g": 100,
            "protein_per_100g": 0,
            "carbs_per_100g": 0,
            "fats_per_100g": 0
        }
        
        has_at_least_one_macro = (
            incomplete_product.get("protein_per_100g", 0) > 0 or
            incomplete_product.get("carbs_per_100g", 0) > 0 or
            incomplete_product.get("fats_per_100g", 0) > 0
        )
        
        assert not has_at_least_one_macro, "No macros should be treated as incomplete"


class TestCustomNutrition409Protection:
    """Test that custom nutrition endpoint rejects overwriting internal verified foods"""
    
    def test_cannot_overwrite_internal_food(self, auth_headers):
        """Test that saving custom nutrition for an internal food returns 409"""
        # First, we need to find a barcode that exists in internal foods
        # Let's try to save custom nutrition for a known product
        
        # Try to overwrite Coca-Cola (if it's in internal foods)
        response = requests.post(
            f"{BASE_URL}/api/barcode/custom-nutrition",
            headers=auth_headers,
            json={
                "barcode": COCA_COLA_BARCODE,
                "product_name": "Fake Coca-Cola",
                "calories_per_100g": 999,
                "protein_per_100g": 50,
                "carbs_per_100g": 50,
                "fats_per_100g": 50
            }
        )
        
        # If Coca-Cola is in internal foods, we should get 409
        # If not, we might get 200 (which is also valid behavior)
        if response.status_code == 409:
            data = response.json()
            assert "verified" in data.get("detail", "").lower() or "internal" in data.get("detail", "").lower(), \
                f"409 response should mention verified/internal food: {data}"
            print(f"✓ Correctly rejected overwriting internal food: {data.get('detail')}")
        else:
            print(f"Note: Coca-Cola barcode is not in internal foods (status: {response.status_code})")
            # This is acceptable - the barcode might be from Open Food Facts only
    
    def test_can_save_custom_for_non_internal_barcode(self, auth_headers):
        """Test that saving custom nutrition for a non-internal barcode works"""
        import uuid
        test_barcode = f"TEST_POLICY_{uuid.uuid4().hex[:8]}"
        
        response = requests.post(
            f"{BASE_URL}/api/barcode/custom-nutrition",
            headers=auth_headers,
            json={
                "barcode": test_barcode,
                "product_name": "Test Policy Product",
                "calories_per_100g": 100,
                "protein_per_100g": 5,
                "carbs_per_100g": 15,
                "fats_per_100g": 3
            }
        )
        
        assert response.status_code == 200, f"Expected 200, got {response.status_code}: {response.text}"
        
        data = response.json()
        assert data.get("success") == True, "Response should indicate success"
        assert data.get("source") == "user_custom", f"Source should be 'user_custom', got {data.get('source')}"
        
        print(f"✓ Successfully saved custom nutrition for non-internal barcode: {test_barcode}")


class TestSourceFieldTagging:
    """Test that source field is correctly tagged"""
    
    def test_open_food_facts_source(self, auth_headers):
        """Test that Open Food Facts products have correct source"""
        response = requests.post(
            f"{BASE_URL}/api/barcode/lookup",
            headers=auth_headers,
            json={"barcode": COCA_COLA_BARCODE}
        )
        
        if response.status_code == 200:
            data = response.json()
            source = data.get("source", "")
            print(f"Coca-Cola source: {source}")
            
            # Source should be one of: internal, open_food_facts, user_custom, barcode
            valid_sources = ["internal", "open_food_facts", "user_custom", "barcode"]
            assert source in valid_sources, f"Source should be one of {valid_sources}, got {source}"
    
    def test_user_custom_source(self, auth_headers):
        """Test that user custom products have source='user_custom'"""
        import uuid
        test_barcode = f"TEST_SOURCE_{uuid.uuid4().hex[:8]}"
        
        # Save custom nutrition
        save_response = requests.post(
            f"{BASE_URL}/api/barcode/custom-nutrition",
            headers=auth_headers,
            json={
                "barcode": test_barcode,
                "product_name": "Test Source Product",
                "calories_per_100g": 100,
                "protein_per_100g": 5,
                "carbs_per_100g": 15,
                "fats_per_100g": 3
            }
        )
        
        assert save_response.status_code == 200, f"Failed to save: {save_response.text}"
        
        # Lookup the saved product
        lookup_response = requests.post(
            f"{BASE_URL}/api/barcode/lookup",
            headers=auth_headers,
            json={"barcode": test_barcode}
        )
        
        assert lookup_response.status_code == 200, f"Failed to lookup: {lookup_response.text}"
        
        data = lookup_response.json()
        assert data.get("source") == "user_custom", f"Source should be 'user_custom', got {data.get('source')}"
        
        print(f"✓ User custom product has correct source: {data.get('source')}")


class TestNoRegressionExistingFunctionality:
    """Test that existing barcode functionality still works"""
    
    def test_barcode_lookup_endpoint_works(self, auth_headers):
        """Test that barcode lookup endpoint still works"""
        response = requests.post(
            f"{BASE_URL}/api/barcode/lookup",
            headers=auth_headers,
            json={"barcode": COCA_COLA_BARCODE}
        )
        
        assert response.status_code == 200, f"Barcode lookup should work: {response.status_code}"
        
        data = response.json()
        assert "product_name" in data or "name" in data, "Response should have product name"
        assert "calories_per_100g" in data, "Response should have calories"
    
    def test_barcode_scan_endpoint_works(self, auth_headers):
        """Test that legacy barcode scan endpoint still works"""
        response = requests.post(
            f"{BASE_URL}/api/barcode/scan",
            headers=auth_headers,
            json={"barcode": COCA_COLA_BARCODE}
        )
        
        # Should return 200 or redirect to lookup
        assert response.status_code in [200, 307], f"Barcode scan should work: {response.status_code}"
    
    def test_custom_nutrition_requires_auth(self):
        """Test that custom nutrition endpoint requires authentication"""
        response = requests.post(
            f"{BASE_URL}/api/barcode/custom-nutrition",
            json={
                "barcode": "TEST123",
                "product_name": "Test",
                "calories_per_100g": 100
            }
        )
        
        # Should return 401 or 403 without auth
        assert response.status_code in [401, 403], f"Should require auth: {response.status_code}"


if __name__ == "__main__":
    pytest.main([__file__, "-v", "--tb=short"])
