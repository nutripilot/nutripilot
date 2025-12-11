#!/usr/bin/env python3
"""
Test script for pork filter functionality
"""

import sys
sys.path.append('/app/backend')

from server import contains_pork, PORK_ERROR_MESSAGE

def test_pork_filter():
    """Test the pork filter function"""
    
    # Test cases that should be blocked
    pork_items = [
        "pork chop",
        "bacon strips", 
        "ham sandwich",
        "prosciutto pizza",
        "pepperoni pizza",
        "chorizo sausage",
        "pulled pork",
        "pork belly",
        "spare ribs",
        "hot dog",
        "BACON BURGER",  # Test case sensitivity
        "Pork Loin"      # Test mixed case
    ]
    
    # Test cases that should be allowed
    allowed_items = [
        "chicken breast",
        "turkey sandwich", 
        "beef steak",
        "salmon fillet",
        "egg whites",
        "tofu scramble",
        "quinoa bowl",
        "vegetable curry"
    ]
    
    print("🧪 Testing Pork Filter")
    print("=" * 40)
    
    # Test blocked items
    print("\n❌ Testing BLOCKED items:")
    for item in pork_items:
        result = contains_pork(item)
        status = "✓ BLOCKED" if result else "❌ ALLOWED (ERROR!)"
        print(f"  {item:<20} -> {status}")
    
    # Test allowed items  
    print("\n✅ Testing ALLOWED items:")
    for item in allowed_items:
        result = contains_pork(item)
        status = "❌ BLOCKED (ERROR!)" if result else "✓ ALLOWED"
        print(f"  {item:<20} -> {status}")
    
    print(f"\n📝 Error message: {PORK_ERROR_MESSAGE}")
    print("\n🎉 Pork filter test completed!")

if __name__ == "__main__":
    test_pork_filter()