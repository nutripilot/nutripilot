"""
Test User Custom Foods Feature - Barcode Fallback Flow

Tests:
1. Unknown barcode returns 404
2. POST /api/user-custom-foods creates user-only custom food
3. Re-scan same barcode by same user returns custom food with custom_label='Custom (you)'
4. Different user scanning same barcode does NOT see other user's custom food (isolation)
5. GET /api/user-custom-foods returns user's custom foods list
6. Custom food requires Pro/Professional plan
"""

import pytest
import requests
import os
import uuid

BASE_URL = os.environ.get('REACT_APP_BACKEND_URL', '').rstrip('/')

# Test credentials
USER1_EMAIL = "logotest@test.com"
USER1_PASSWORD = "Test123456"
USER2_EMAIL = "nonpro@test.com"
USER2_PASSWORD = "Test123456"

# Test barcode for unknown product
UNKNOWN_BARCODE = "99999888877776666"
# Test barcode that may have custom food for user1
CUSTOM_BARCODE = "1234567890123"


class TestUserCustomFoods:
    """Test user custom foods feature for barcode fallback"""
    
    @pytest.fixture(scope="class")
    def user1_token(self):
        """Get auth token for Pro User 1 (logotest@test.com)"""
        response = requests.post(f"{BASE_URL}/api/auth/login", json={
            "email": USER1_EMAIL,
            "password": USER1_PASSWORD
        })
        assert response.status_code == 200, f"Login failed for user1: {response.text}"
        return response.json()["token"]
    
    @pytest.fixture(scope="class")
    def user2_token(self):
        """Get auth token for User 2 (nonpro@test.com) - activate pro first"""
        # Login
        response = requests.post(f"{BASE_URL}/api/auth/login", json={
            "email": USER2_EMAIL,
            "password": USER2_PASSWORD
        })
        assert response.status_code == 200, f"Login failed for user2: {response.text}"
        token = response.json()["token"]
        
        # Activate pro plan for user2
        activate_response = requests.post(
            f"{BASE_URL}/api/payments/demo-activate-pro?plan=professional",
            headers={"Authorization": f"Bearer {token}"}
        )
        # May already be pro, so accept 200 or any success
        print(f"User2 pro activation: {activate_response.status_code}")
        
        return token
    
    # ==================== TEST 1: Unknown barcode returns 404 ====================
    def test_unknown_barcode_returns_404(self, user1_token):
        """Unknown barcode should return 404 to trigger 'Product not found' screen"""
        response = requests.post(
            f"{BASE_URL}/api/barcode/lookup",
            headers={"Authorization": f"Bearer {user1_token}"},
            json={"barcode": UNKNOWN_BARCODE}
        )
        
        assert response.status_code == 404, f"Expected 404 for unknown barcode, got {response.status_code}: {response.text}"
        data = response.json()
        assert "detail" in data
        print(f"✓ Unknown barcode {UNKNOWN_BARCODE} returns 404: {data['detail']}")
    
    # ==================== TEST 2: Create user custom food ====================
    def test_create_user_custom_food(self, user1_token):
        """POST /api/user-custom-foods creates user-only custom food"""
        # Use a unique barcode for this test
        test_barcode = f"TEST_CUSTOM_{uuid.uuid4().hex[:8]}"
        
        custom_food_data = {
            "barcode": test_barcode,
            "name": "Test Custom Protein Bar",
            "serving_unit": "g",
            "calories_per_100g": 350,
            "protein_per_100g": 25,
            "carbs_per_100g": 30,
            "fats_per_100g": 15,
            "fiber_per_100g": 5,
            "sodium_per_100g": 200,
            "allergens": ["nuts"]
        }
        
        response = requests.post(
            f"{BASE_URL}/api/user-custom-foods",
            headers={"Authorization": f"Bearer {user1_token}"},
            json=custom_food_data
        )
        
        assert response.status_code == 200, f"Failed to create custom food: {response.text}"
        data = response.json()
        
        # Verify response structure
        assert data.get("success") == True
        assert data.get("name") == "Test Custom Protein Bar"
        assert data.get("calories_per_100g") == 350
        assert data.get("protein_per_100g") == 25
        assert data.get("carbs_per_100g") == 30
        assert data.get("fats_per_100g") == 15
        assert data.get("fiber_per_100g") == 5
        assert data.get("sodium_per_100g") == 200
        assert data.get("source") == "user_custom"
        assert data.get("is_user_custom") == True
        assert data.get("custom_label") == "Custom (you)"
        
        print(f"✓ Created custom food: {data['name']} with barcode {test_barcode}")
        return test_barcode
    
    # ==================== TEST 3: Re-scan returns custom food ====================
    def test_rescan_returns_custom_food(self, user1_token):
        """Re-scan same barcode by same user returns custom food with custom_label"""
        # First create a custom food
        test_barcode = f"RESCAN_TEST_{uuid.uuid4().hex[:8]}"
        
        create_response = requests.post(
            f"{BASE_URL}/api/user-custom-foods",
            headers={"Authorization": f"Bearer {user1_token}"},
            json={
                "barcode": test_barcode,
                "name": "Rescan Test Food",
                "serving_unit": "g",
                "calories_per_100g": 200,
                "protein_per_100g": 10,
                "carbs_per_100g": 20,
                "fats_per_100g": 8,
                "fiber_per_100g": 2,
                "sodium_per_100g": 100,
                "allergens": []
            }
        )
        assert create_response.status_code == 200, f"Failed to create custom food: {create_response.text}"
        
        # Now lookup the same barcode
        lookup_response = requests.post(
            f"{BASE_URL}/api/barcode/lookup",
            headers={"Authorization": f"Bearer {user1_token}"},
            json={"barcode": test_barcode}
        )
        
        assert lookup_response.status_code == 200, f"Lookup failed: {lookup_response.text}"
        data = lookup_response.json()
        
        # Verify custom food is returned
        assert data.get("product_name") == "Rescan Test Food"
        assert data.get("source") == "user_custom"
        assert data.get("is_user_custom") == True
        assert data.get("custom_label") == "Custom (you)"
        assert data.get("calories_per_100g") == 200
        
        print(f"✓ Re-scan returns custom food with label: {data.get('custom_label')}")
    
    # ==================== TEST 4: User isolation ====================
    def test_user_isolation(self, user1_token, user2_token):
        """Different user scanning same barcode does NOT see other user's custom food"""
        # Create a custom food for user1 with unique barcode
        isolation_barcode = f"ISOLATION_TEST_{uuid.uuid4().hex[:8]}"
        
        create_response = requests.post(
            f"{BASE_URL}/api/user-custom-foods",
            headers={"Authorization": f"Bearer {user1_token}"},
            json={
                "barcode": isolation_barcode,
                "name": "User1 Private Food",
                "serving_unit": "g",
                "calories_per_100g": 150,
                "protein_per_100g": 5,
                "carbs_per_100g": 25,
                "fats_per_100g": 3,
                "fiber_per_100g": 1,
                "sodium_per_100g": 50,
                "allergens": []
            }
        )
        assert create_response.status_code == 200, f"Failed to create custom food: {create_response.text}"
        
        # User1 should see the custom food
        user1_lookup = requests.post(
            f"{BASE_URL}/api/barcode/lookup",
            headers={"Authorization": f"Bearer {user1_token}"},
            json={"barcode": isolation_barcode}
        )
        assert user1_lookup.status_code == 200, f"User1 lookup failed: {user1_lookup.text}"
        user1_data = user1_lookup.json()
        assert user1_data.get("product_name") == "User1 Private Food"
        assert user1_data.get("is_user_custom") == True
        print(f"✓ User1 sees their custom food: {user1_data.get('product_name')}")
        
        # User2 should NOT see user1's custom food (should get 404)
        user2_lookup = requests.post(
            f"{BASE_URL}/api/barcode/lookup",
            headers={"Authorization": f"Bearer {user2_token}"},
            json={"barcode": isolation_barcode}
        )
        
        # User2 should get 404 because the barcode doesn't exist in public databases
        # and user1's custom food is private
        assert user2_lookup.status_code == 404, f"User2 should NOT see user1's custom food, got {user2_lookup.status_code}: {user2_lookup.text}"
        print(f"✓ User2 does NOT see user1's custom food (got 404 as expected)")
    
    # ==================== TEST 5: GET user custom foods list ====================
    def test_get_user_custom_foods_list(self, user1_token):
        """GET /api/user-custom-foods returns user's custom foods list"""
        response = requests.get(
            f"{BASE_URL}/api/user-custom-foods",
            headers={"Authorization": f"Bearer {user1_token}"}
        )
        
        assert response.status_code == 200, f"Failed to get custom foods: {response.text}"
        data = response.json()
        
        # Verify response structure
        assert "foods" in data
        assert "count" in data
        assert isinstance(data["foods"], list)
        assert data["count"] >= 0
        
        # If there are foods, verify they have the custom label
        if data["count"] > 0:
            for food in data["foods"]:
                assert food.get("is_user_custom") == True
                assert food.get("custom_label") == "Custom (you)"
        
        print(f"✓ GET /api/user-custom-foods returns {data['count']} custom foods")
    
    # ==================== TEST 6: Custom food requires Pro plan ====================
    def test_custom_food_requires_pro_plan(self):
        """Creating custom food requires Pro or Professional plan"""
        # Create a new free user
        test_email = f"freeuser_{uuid.uuid4().hex[:8]}@test.com"
        
        # Register
        register_response = requests.post(f"{BASE_URL}/api/auth/register", json={
            "email": test_email,
            "password": "Test123456",
            "name": "Free Test User"
        })
        
        # Login (may need to handle verification)
        login_response = requests.post(f"{BASE_URL}/api/auth/login", json={
            "email": test_email,
            "password": "Test123456"
        })
        
        if login_response.status_code != 200:
            pytest.skip("Could not create/login free user for plan test")
        
        free_token = login_response.json()["token"]
        
        # Try to create custom food with free account
        response = requests.post(
            f"{BASE_URL}/api/user-custom-foods",
            headers={"Authorization": f"Bearer {free_token}"},
            json={
                "barcode": "FREE_USER_TEST",
                "name": "Free User Food",
                "serving_unit": "g",
                "calories_per_100g": 100,
                "protein_per_100g": 5,
                "carbs_per_100g": 10,
                "fats_per_100g": 3,
                "fiber_per_100g": 0,
                "sodium_per_100g": 0,
                "allergens": []
            }
        )
        
        assert response.status_code == 403, f"Expected 403 for free user, got {response.status_code}: {response.text}"
        data = response.json()
        assert "Pro" in data.get("detail", "") or "Professional" in data.get("detail", "")
        print(f"✓ Free user gets 403: {data.get('detail')}")
    
    # ==================== TEST 7: Validation - required fields ====================
    def test_custom_food_validation(self, user1_token):
        """Custom food creation validates required fields"""
        # Test missing name
        response = requests.post(
            f"{BASE_URL}/api/user-custom-foods",
            headers={"Authorization": f"Bearer {user1_token}"},
            json={
                "barcode": "VALIDATION_TEST",
                "name": "",  # Empty name
                "serving_unit": "g",
                "calories_per_100g": 100,
                "protein_per_100g": 5,
                "carbs_per_100g": 10,
                "fats_per_100g": 3,
                "fiber_per_100g": 0,
                "sodium_per_100g": 0,
                "allergens": []
            }
        )
        
        assert response.status_code == 400, f"Expected 400 for empty name, got {response.status_code}"
        print(f"✓ Empty name validation works")
        
        # Test negative calories
        response2 = requests.post(
            f"{BASE_URL}/api/user-custom-foods",
            headers={"Authorization": f"Bearer {user1_token}"},
            json={
                "barcode": "VALIDATION_TEST_2",
                "name": "Negative Calories Food",
                "serving_unit": "g",
                "calories_per_100g": -50,  # Negative
                "protein_per_100g": 5,
                "carbs_per_100g": 10,
                "fats_per_100g": 3,
                "fiber_per_100g": 0,
                "sodium_per_100g": 0,
                "allergens": []
            }
        )
        
        assert response2.status_code == 400, f"Expected 400 for negative calories, got {response2.status_code}"
        print(f"✓ Negative calories validation works")
    
    # ==================== TEST 8: Update existing custom food ====================
    def test_update_existing_custom_food(self, user1_token):
        """Creating custom food with same barcode updates existing"""
        update_barcode = f"UPDATE_TEST_{uuid.uuid4().hex[:8]}"
        
        # Create initial custom food
        create_response = requests.post(
            f"{BASE_URL}/api/user-custom-foods",
            headers={"Authorization": f"Bearer {user1_token}"},
            json={
                "barcode": update_barcode,
                "name": "Original Name",
                "serving_unit": "g",
                "calories_per_100g": 100,
                "protein_per_100g": 5,
                "carbs_per_100g": 10,
                "fats_per_100g": 3,
                "fiber_per_100g": 0,
                "sodium_per_100g": 0,
                "allergens": []
            }
        )
        assert create_response.status_code == 200
        
        # Update with same barcode
        update_response = requests.post(
            f"{BASE_URL}/api/user-custom-foods",
            headers={"Authorization": f"Bearer {user1_token}"},
            json={
                "barcode": update_barcode,
                "name": "Updated Name",
                "serving_unit": "g",
                "calories_per_100g": 200,  # Changed
                "protein_per_100g": 10,    # Changed
                "carbs_per_100g": 20,      # Changed
                "fats_per_100g": 6,        # Changed
                "fiber_per_100g": 2,
                "sodium_per_100g": 50,
                "allergens": ["soy"]
            }
        )
        assert update_response.status_code == 200
        
        # Verify update by looking up
        lookup_response = requests.post(
            f"{BASE_URL}/api/barcode/lookup",
            headers={"Authorization": f"Bearer {user1_token}"},
            json={"barcode": update_barcode}
        )
        assert lookup_response.status_code == 200
        data = lookup_response.json()
        
        assert data.get("product_name") == "Updated Name"
        assert data.get("calories_per_100g") == 200
        assert data.get("protein_per_100g") == 10
        print(f"✓ Custom food updated successfully: {data.get('product_name')}")


class TestBarcodeNotFoundFlow:
    """Test the 'Product not found' screen flow"""
    
    @pytest.fixture(scope="class")
    def user1_token(self):
        """Get auth token for Pro User 1"""
        response = requests.post(f"{BASE_URL}/api/auth/login", json={
            "email": USER1_EMAIL,
            "password": USER1_PASSWORD
        })
        assert response.status_code == 200
        return response.json()["token"]
    
    def test_404_triggers_not_found_flow(self, user1_token):
        """404 response should trigger 'Product not found' screen in frontend"""
        # Use the specified unknown barcode from test requirements
        # This barcode should not exist in any database
        response = requests.post(
            f"{BASE_URL}/api/barcode/lookup",
            headers={"Authorization": f"Bearer {user1_token}"},
            json={"barcode": UNKNOWN_BARCODE}  # 99999888877776666
        )
        
        assert response.status_code == 404, f"Expected 404 for unknown barcode {UNKNOWN_BARCODE}, got {response.status_code}: {response.text}"
        data = response.json()
        assert "detail" in data
        assert "not found" in data["detail"].lower()
        print(f"✓ 404 response for unknown barcode: {data['detail']}")


if __name__ == "__main__":
    pytest.main([__file__, "-v", "--tb=short"])
