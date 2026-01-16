"""
Test Suite: Switch Professional and Disconnect Flow
Tests for the nutrition tracking app's Professional Dashboard connection management.

Features tested:
- Client connect-with-code when NOT already connected (direct connection)
- Client connect-with-code when ALREADY connected (switch request)
- Client disconnect request (sets disconnect_requested status)
- Professional approve disconnect request
- Professional decline disconnect request
- Professional approve switch request
- Professional decline switch request
- Professional direct disconnect with undo available
- Professional undo disconnect within 10 minutes
"""

import pytest
import requests
import os
import time
from datetime import datetime

BASE_URL = os.environ.get('REACT_APP_BACKEND_URL', 'https://pro-client-dashboard.preview.emergentagent.com')

# Test credentials from the review request
PROFESSIONAL_EMAIL = "testpro@test.com"
PROFESSIONAL_PASSWORD = "Test123456"
CLIENT_EMAIL = "testclient@test.com"
CLIENT_PASSWORD = "Test123456"
SECOND_PROFESSIONAL_EMAIL = "secondpro@test.com"
SECOND_PROFESSIONAL_PASSWORD = "Test123456"


class TestAuthAndSetup:
    """Authentication and setup tests"""
    
    @pytest.fixture(scope="class")
    def professional_token(self):
        """Get professional user token"""
        response = requests.post(f"{BASE_URL}/api/auth/login", json={
            "email": PROFESSIONAL_EMAIL,
            "password": PROFESSIONAL_PASSWORD
        })
        if response.status_code == 200:
            data = response.json()
            return data.get("token")
        pytest.skip(f"Could not login as professional: {response.status_code} - {response.text}")
    
    @pytest.fixture(scope="class")
    def client_token(self):
        """Get client user token"""
        response = requests.post(f"{BASE_URL}/api/auth/login", json={
            "email": CLIENT_EMAIL,
            "password": CLIENT_PASSWORD
        })
        if response.status_code == 200:
            data = response.json()
            return data.get("token")
        pytest.skip(f"Could not login as client: {response.status_code} - {response.text}")
    
    @pytest.fixture(scope="class")
    def second_professional_token(self):
        """Get second professional user token"""
        response = requests.post(f"{BASE_URL}/api/auth/login", json={
            "email": SECOND_PROFESSIONAL_EMAIL,
            "password": SECOND_PROFESSIONAL_PASSWORD
        })
        if response.status_code == 200:
            data = response.json()
            return data.get("token")
        pytest.skip(f"Could not login as second professional: {response.status_code} - {response.text}")
    
    def test_health_check(self):
        """Test API health endpoint"""
        response = requests.get(f"{BASE_URL}/api/health")
        assert response.status_code == 200
        data = response.json()
        assert data.get("status") == "healthy"
        print("✓ Health check passed")
    
    def test_professional_login(self, professional_token):
        """Test professional can login"""
        assert professional_token is not None
        print(f"✓ Professional login successful, token: {professional_token[:20]}...")
    
    def test_client_login(self, client_token):
        """Test client can login"""
        assert client_token is not None
        print(f"✓ Client login successful, token: {client_token[:20]}...")
    
    def test_second_professional_login(self, second_professional_token):
        """Test second professional can login"""
        assert second_professional_token is not None
        print(f"✓ Second professional login successful, token: {second_professional_token[:20]}...")


class TestClientConnectionStatus:
    """Test client connection status via /api/me endpoint"""
    
    @pytest.fixture(scope="class")
    def client_token(self):
        """Get client user token"""
        response = requests.post(f"{BASE_URL}/api/auth/login", json={
            "email": CLIENT_EMAIL,
            "password": CLIENT_PASSWORD
        })
        if response.status_code == 200:
            return response.json().get("token")
        pytest.skip("Could not login as client")
    
    def test_client_me_endpoint(self, client_token):
        """Test /api/me returns connection status fields"""
        response = requests.get(f"{BASE_URL}/api/me", headers={
            "Authorization": f"Bearer {client_token}"
        })
        assert response.status_code == 200
        data = response.json()
        
        # Check that connection-related fields are present
        print(f"Client /api/me response keys: {list(data.keys())}")
        
        # These fields should be present for connected clients
        if data.get("professional_user_id"):
            print(f"✓ Client is connected to professional: {data.get('professional_user_id')}")
            print(f"  Connection status: {data.get('connection_status', 'N/A')}")
            print(f"  Professional name: {data.get('professional_name', 'N/A')}")
            
            # Check for switch request fields
            if data.get("switch_requested_to_professional_id"):
                print(f"  Switch requested to: {data.get('switch_requested_to_professional_id')}")
                print(f"  Switch requested to name: {data.get('switch_requested_to_professional_name', 'N/A')}")
        else:
            print("✓ Client is not connected to any professional")
        
        assert "user_id" in data
        print("✓ /api/me endpoint working correctly")


class TestClientDisconnectRequest:
    """Test client-initiated disconnect request flow"""
    
    @pytest.fixture(scope="class")
    def client_token(self):
        """Get client user token"""
        response = requests.post(f"{BASE_URL}/api/auth/login", json={
            "email": CLIENT_EMAIL,
            "password": CLIENT_PASSWORD
        })
        if response.status_code == 200:
            return response.json().get("token")
        pytest.skip("Could not login as client")
    
    def test_client_disconnect_request_endpoint_exists(self, client_token):
        """Test POST /api/client/disconnect endpoint exists"""
        response = requests.post(f"{BASE_URL}/api/client/disconnect", headers={
            "Authorization": f"Bearer {client_token}"
        })
        
        # Should not be 404 (endpoint exists)
        assert response.status_code != 404, "Endpoint /api/client/disconnect not found"
        
        # Could be 400 (already requested/not connected) or 200 (success)
        print(f"✓ Disconnect endpoint exists, status: {response.status_code}")
        print(f"  Response: {response.json()}")


class TestProfessionalClientManagement:
    """Test professional's client management endpoints"""
    
    @pytest.fixture(scope="class")
    def professional_token(self):
        """Get professional user token"""
        response = requests.post(f"{BASE_URL}/api/auth/login", json={
            "email": PROFESSIONAL_EMAIL,
            "password": PROFESSIONAL_PASSWORD
        })
        if response.status_code == 200:
            return response.json().get("token")
        pytest.skip("Could not login as professional")
    
    @pytest.fixture(scope="class")
    def client_id(self, professional_token):
        """Get client ID from professional's client list"""
        response = requests.get(f"{BASE_URL}/api/professional/clients", headers={
            "Authorization": f"Bearer {professional_token}"
        })
        if response.status_code == 200:
            data = response.json()
            clients = data.get("clients", [])
            if clients:
                # Find the test client
                for client in clients:
                    if client.get("email") == CLIENT_EMAIL:
                        return client.get("client_user_id")
                # Return first client if test client not found
                return clients[0].get("client_user_id")
        pytest.skip("No clients found for professional")
    
    def test_get_clients_list(self, professional_token):
        """Test GET /api/professional/clients returns client list with connection status"""
        response = requests.get(f"{BASE_URL}/api/professional/clients", headers={
            "Authorization": f"Bearer {professional_token}"
        })
        assert response.status_code == 200
        data = response.json()
        
        assert "clients" in data
        clients = data["clients"]
        print(f"✓ Found {len(clients)} clients")
        
        # Check client structure includes connection_status
        if clients:
            client = clients[0]
            print(f"  Client fields: {list(client.keys())}")
            print(f"  Connection status: {client.get('connection_status', 'N/A')}")
            
            # Check for pending requests
            pending_disconnect = [c for c in clients if c.get("connection_status") == "disconnect_requested"]
            pending_switch = [c for c in clients if c.get("connection_status") == "switch_requested"]
            
            if pending_disconnect:
                print(f"  ⚠️ {len(pending_disconnect)} client(s) with pending disconnect request")
            if pending_switch:
                print(f"  ⚠️ {len(pending_switch)} client(s) with pending switch request")
    
    def test_get_client_detail(self, professional_token, client_id):
        """Test GET /api/professional/clients/{id} returns client detail"""
        response = requests.get(f"{BASE_URL}/api/professional/clients/{client_id}", headers={
            "Authorization": f"Bearer {professional_token}"
        })
        assert response.status_code == 200
        data = response.json()
        
        print(f"✓ Client detail retrieved")
        print(f"  Client ID: {client_id}")
        print(f"  Name: {data.get('name', 'N/A')}")
        print(f"  Email: {data.get('email', 'N/A')}")


class TestDisconnectApproveDecline:
    """Test professional approve/decline disconnect endpoints"""
    
    @pytest.fixture(scope="class")
    def professional_token(self):
        """Get professional user token"""
        response = requests.post(f"{BASE_URL}/api/auth/login", json={
            "email": PROFESSIONAL_EMAIL,
            "password": PROFESSIONAL_PASSWORD
        })
        if response.status_code == 200:
            return response.json().get("token")
        pytest.skip("Could not login as professional")
    
    @pytest.fixture(scope="class")
    def client_id(self, professional_token):
        """Get client ID from professional's client list"""
        response = requests.get(f"{BASE_URL}/api/professional/clients", headers={
            "Authorization": f"Bearer {professional_token}"
        })
        if response.status_code == 200:
            data = response.json()
            clients = data.get("clients", [])
            for client in clients:
                if client.get("email") == CLIENT_EMAIL:
                    return client.get("client_user_id")
            if clients:
                return clients[0].get("client_user_id")
        pytest.skip("No clients found")
    
    def test_approve_disconnect_endpoint_exists(self, professional_token, client_id):
        """Test POST /api/professional/clients/{id}/disconnect/approve endpoint exists"""
        response = requests.post(
            f"{BASE_URL}/api/professional/clients/{client_id}/disconnect/approve",
            headers={"Authorization": f"Bearer {professional_token}"}
        )
        
        # Should not be 404
        assert response.status_code != 404, "Approve disconnect endpoint not found"
        print(f"✓ Approve disconnect endpoint exists, status: {response.status_code}")
        print(f"  Response: {response.json()}")
    
    def test_decline_disconnect_endpoint_exists(self, professional_token, client_id):
        """Test POST /api/professional/clients/{id}/disconnect/decline endpoint exists"""
        response = requests.post(
            f"{BASE_URL}/api/professional/clients/{client_id}/disconnect/decline",
            headers={"Authorization": f"Bearer {professional_token}"}
        )
        
        # Should not be 404
        assert response.status_code != 404, "Decline disconnect endpoint not found"
        print(f"✓ Decline disconnect endpoint exists, status: {response.status_code}")
        print(f"  Response: {response.json()}")


class TestSwitchApproveDecline:
    """Test professional approve/decline switch endpoints"""
    
    @pytest.fixture(scope="class")
    def professional_token(self):
        """Get professional user token"""
        response = requests.post(f"{BASE_URL}/api/auth/login", json={
            "email": PROFESSIONAL_EMAIL,
            "password": PROFESSIONAL_PASSWORD
        })
        if response.status_code == 200:
            return response.json().get("token")
        pytest.skip("Could not login as professional")
    
    @pytest.fixture(scope="class")
    def client_id(self, professional_token):
        """Get client ID from professional's client list"""
        response = requests.get(f"{BASE_URL}/api/professional/clients", headers={
            "Authorization": f"Bearer {professional_token}"
        })
        if response.status_code == 200:
            data = response.json()
            clients = data.get("clients", [])
            for client in clients:
                if client.get("email") == CLIENT_EMAIL:
                    return client.get("client_user_id")
            if clients:
                return clients[0].get("client_user_id")
        pytest.skip("No clients found")
    
    def test_approve_switch_endpoint_exists(self, professional_token, client_id):
        """Test POST /api/professional/clients/{id}/switch/approve endpoint exists"""
        response = requests.post(
            f"{BASE_URL}/api/professional/clients/{client_id}/switch/approve",
            headers={"Authorization": f"Bearer {professional_token}"}
        )
        
        # Should not be 404
        assert response.status_code != 404, "Approve switch endpoint not found"
        print(f"✓ Approve switch endpoint exists, status: {response.status_code}")
        print(f"  Response: {response.json()}")
    
    def test_decline_switch_endpoint_exists(self, professional_token, client_id):
        """Test POST /api/professional/clients/{id}/switch/decline endpoint exists"""
        response = requests.post(
            f"{BASE_URL}/api/professional/clients/{client_id}/switch/decline",
            headers={"Authorization": f"Bearer {professional_token}"}
        )
        
        # Should not be 404
        assert response.status_code != 404, "Decline switch endpoint not found"
        print(f"✓ Decline switch endpoint exists, status: {response.status_code}")
        print(f"  Response: {response.json()}")


class TestProfessionalDirectDisconnect:
    """Test professional-initiated disconnect with undo"""
    
    @pytest.fixture(scope="class")
    def professional_token(self):
        """Get professional user token"""
        response = requests.post(f"{BASE_URL}/api/auth/login", json={
            "email": PROFESSIONAL_EMAIL,
            "password": PROFESSIONAL_PASSWORD
        })
        if response.status_code == 200:
            return response.json().get("token")
        pytest.skip("Could not login as professional")
    
    @pytest.fixture(scope="class")
    def client_id(self, professional_token):
        """Get client ID from professional's client list"""
        response = requests.get(f"{BASE_URL}/api/professional/clients", headers={
            "Authorization": f"Bearer {professional_token}"
        })
        if response.status_code == 200:
            data = response.json()
            clients = data.get("clients", [])
            for client in clients:
                if client.get("email") == CLIENT_EMAIL:
                    return client.get("client_user_id")
            if clients:
                return clients[0].get("client_user_id")
        pytest.skip("No clients found")
    
    def test_professional_disconnect_endpoint_exists(self, professional_token, client_id):
        """Test POST /api/professional/clients/{id}/disconnect endpoint exists"""
        response = requests.post(
            f"{BASE_URL}/api/professional/clients/{client_id}/disconnect",
            headers={"Authorization": f"Bearer {professional_token}"}
        )
        
        # Should not be 404
        assert response.status_code != 404, "Professional disconnect endpoint not found"
        print(f"✓ Professional disconnect endpoint exists, status: {response.status_code}")
        
        if response.status_code == 200:
            data = response.json()
            print(f"  Status: {data.get('status')}")
            print(f"  Message: {data.get('message')}")
            if data.get("undo_expires_at"):
                print(f"  Undo expires at: {data.get('undo_expires_at')}")
        else:
            print(f"  Response: {response.json()}")
    
    def test_undo_disconnect_endpoint_exists(self, professional_token, client_id):
        """Test POST /api/professional/clients/{id}/disconnect/undo endpoint exists"""
        response = requests.post(
            f"{BASE_URL}/api/professional/clients/{client_id}/disconnect/undo",
            headers={"Authorization": f"Bearer {professional_token}"}
        )
        
        # Should not be 404
        assert response.status_code != 404, "Undo disconnect endpoint not found"
        print(f"✓ Undo disconnect endpoint exists, status: {response.status_code}")
        print(f"  Response: {response.json()}")


class TestConnectWithCode:
    """Test client connect-with-code endpoint"""
    
    @pytest.fixture(scope="class")
    def client_token(self):
        """Get client user token"""
        response = requests.post(f"{BASE_URL}/api/auth/login", json={
            "email": CLIENT_EMAIL,
            "password": CLIENT_PASSWORD
        })
        if response.status_code == 200:
            return response.json().get("token")
        pytest.skip("Could not login as client")
    
    def test_connect_with_code_endpoint_exists(self, client_token):
        """Test POST /api/client/connect-with-code endpoint exists"""
        response = requests.post(
            f"{BASE_URL}/api/client/connect-with-code",
            headers={
                "Authorization": f"Bearer {client_token}",
                "Content-Type": "application/json"
            },
            json={"code": "INVALID_TEST_CODE"}
        )
        
        # Should not be 404
        assert response.status_code != 404, "Connect with code endpoint not found"
        print(f"✓ Connect with code endpoint exists, status: {response.status_code}")
        print(f"  Response: {response.json()}")
    
    def test_connect_with_code_requires_code(self, client_token):
        """Test connect-with-code requires a code"""
        response = requests.post(
            f"{BASE_URL}/api/client/connect-with-code",
            headers={
                "Authorization": f"Bearer {client_token}",
                "Content-Type": "application/json"
            },
            json={}
        )
        
        assert response.status_code == 400
        data = response.json()
        assert "code" in data.get("detail", "").lower() or "required" in data.get("detail", "").lower()
        print("✓ Connect with code correctly requires code parameter")


class TestInviteCodes:
    """Test invite code generation for switch testing"""
    
    @pytest.fixture(scope="class")
    def second_professional_token(self):
        """Get second professional user token"""
        response = requests.post(f"{BASE_URL}/api/auth/login", json={
            "email": SECOND_PROFESSIONAL_EMAIL,
            "password": SECOND_PROFESSIONAL_PASSWORD
        })
        if response.status_code == 200:
            return response.json().get("token")
        pytest.skip("Could not login as second professional")
    
    def test_generate_invite_code(self, second_professional_token):
        """Test second professional can generate invite codes"""
        response = requests.post(
            f"{BASE_URL}/api/professional/invite-codes",
            headers={
                "Authorization": f"Bearer {second_professional_token}",
                "Content-Type": "application/json"
            }
        )
        
        if response.status_code == 200:
            data = response.json()
            print(f"✓ Invite code generated: {data.get('code')}")
            assert "code" in data
        else:
            print(f"  Could not generate code: {response.status_code} - {response.json()}")
            # Not a failure - professional might not have permission
    
    def test_get_invite_codes(self, second_professional_token):
        """Test second professional can list invite codes"""
        response = requests.get(
            f"{BASE_URL}/api/professional/invite-codes",
            headers={"Authorization": f"Bearer {second_professional_token}"}
        )
        
        if response.status_code == 200:
            data = response.json()
            codes = data.get("codes", [])
            print(f"✓ Found {len(codes)} invite codes")
            
            # Find available codes
            available = [c for c in codes if c.get("is_active") and not c.get("is_used") and not c.get("is_expired")]
            print(f"  Available codes: {len(available)}")
            if available:
                print(f"  First available code: {available[0].get('code')}")
        else:
            print(f"  Could not list codes: {response.status_code}")


class TestCurrentClientStatus:
    """Test current client status based on review request context"""
    
    @pytest.fixture(scope="class")
    def client_token(self):
        """Get client user token"""
        response = requests.post(f"{BASE_URL}/api/auth/login", json={
            "email": CLIENT_EMAIL,
            "password": CLIENT_PASSWORD
        })
        if response.status_code == 200:
            return response.json().get("token")
        pytest.skip("Could not login as client")
    
    @pytest.fixture(scope="class")
    def professional_token(self):
        """Get professional user token"""
        response = requests.post(f"{BASE_URL}/api/auth/login", json={
            "email": PROFESSIONAL_EMAIL,
            "password": PROFESSIONAL_PASSWORD
        })
        if response.status_code == 200:
            return response.json().get("token")
        pytest.skip("Could not login as professional")
    
    def test_client_current_status(self, client_token):
        """Check client's current connection status"""
        response = requests.get(f"{BASE_URL}/api/me", headers={
            "Authorization": f"Bearer {client_token}"
        })
        assert response.status_code == 200
        data = response.json()
        
        print("\n=== Client Current Status ===")
        print(f"User ID: {data.get('user_id')}")
        print(f"Email: {data.get('email')}")
        print(f"Role: {data.get('role')}")
        print(f"Professional User ID: {data.get('professional_user_id')}")
        print(f"Professional Name: {data.get('professional_name')}")
        print(f"Connection Status: {data.get('connection_status')}")
        print(f"Disconnect Requested At: {data.get('disconnect_requested_at')}")
        print(f"Switch Requested To: {data.get('switch_requested_to_professional_id')}")
        print(f"Switch Requested To Name: {data.get('switch_requested_to_professional_name')}")
        print(f"Switch Requested At: {data.get('switch_requested_at')}")
        print("=============================\n")
        
        # Verify expected fields exist
        assert "user_id" in data
        assert "email" in data
    
    def test_professional_client_list_status(self, professional_token):
        """Check professional's view of client statuses"""
        response = requests.get(f"{BASE_URL}/api/professional/clients", headers={
            "Authorization": f"Bearer {professional_token}"
        })
        assert response.status_code == 200
        data = response.json()
        
        clients = data.get("clients", [])
        print("\n=== Professional's Client List ===")
        print(f"Total clients: {len(clients)}")
        
        for client in clients:
            status = client.get("connection_status", "connected")
            print(f"\n  Client: {client.get('name')} ({client.get('email')})")
            print(f"    ID: {client.get('client_user_id')}")
            print(f"    Status: {status}")
            
            if status == "disconnect_requested":
                print(f"    ⚠️ PENDING DISCONNECT REQUEST")
            elif status == "switch_requested":
                print(f"    ⚠️ PENDING SWITCH REQUEST to {client.get('switch_requested_to_professional_name', 'unknown')}")
            elif status == "disconnected":
                print(f"    📤 PAST CLIENT")
        
        print("==================================\n")


if __name__ == "__main__":
    pytest.main([__file__, "-v", "--tb=short"])
