#!/usr/bin/env python3
"""
Test script to verify pork filter is working in the API
"""

import requests
import json

API_URL = "http://localhost:8001"

def test_food_query_pork_filter():
    """Test that food query API blocks pork products"""
    
    print("🧪 Testing Food Query API Pork Filter")
    print("=" * 50)
    
    # Test data - these should be blocked
    pork_queries = [
        "100g pork chop",
        "bacon and eggs", 
        "ham sandwich",
        "pepperoni pizza",
        "chorizo pasta"
    ]
    
    # Test data - these should be allowed
    allowed_queries = [
        "100g chicken breast",
        "turkey sandwich",
        "beef steak", 
        "salmon fillet"
    ]
    
    # We need a token for the API, but for this test we'll just check the response structure
    headers = {"Authorization": "Bearer fake_token_for_test"}
    
    print("\n❌ Testing BLOCKED queries:")
    for query in pork_queries:
        try:
            response = requests.post(
                f"{API_URL}/api/foods/query",
                json={"query": query},
                headers=headers,
                timeout=5
            )
            
            if response.status_code == 400:
                data = response.json()
                if "pork products" in data.get("detail", "").lower():
                    print(f"  '{query}' -> ✓ BLOCKED (400: {data['detail'][:50]}...)")
                else:
                    print(f"  '{query}' -> ❓ BLOCKED (400: {data.get('detail', 'Unknown error')})")
            elif response.status_code == 401:
                print(f"  '{query}' -> ⚠️  AUTH ERROR (expected for test)")
            else:
                print(f"  '{query}' -> ❌ NOT BLOCKED ({response.status_code})")
                
        except requests.exceptions.RequestException as e:
            print(f"  '{query}' -> ❌ CONNECTION ERROR: {e}")
    
    print(f"\n🎉 Pork filter API test completed!")
    print("Note: Auth errors (401) are expected since we're using a fake token")

if __name__ == "__main__":
    test_food_query_pork_filter()