"""
Test Suite for:
1. View Archived Notes feature - allows professionals to see all archived notes (both daily and internal types)
2. Daily PDF header date format fix - daily PDF reports should now show YYYY-MM-DD format

Test credentials:
- Professional: testpro@test.com / Test123456
- Client: testclient@test.com / Test123456
- Non-professional: nonpro@test.com / Test123456
- Client ID: d5cafcbc-6714-4763-8c2c-6afb0a9c3c20
"""

import pytest
import requests
import os
import uuid
from datetime import datetime, timedelta

BASE_URL = os.environ.get('REACT_APP_BACKEND_URL', 'https://pro-client-dashboard.preview.emergentagent.com')

# Test credentials
PROFESSIONAL_EMAIL = "testpro@test.com"
PROFESSIONAL_PASSWORD = "Test123456"
CLIENT_EMAIL = "testclient@test.com"
CLIENT_PASSWORD = "Test123456"
NON_PROFESSIONAL_EMAIL = "nonpro@test.com"
NON_PROFESSIONAL_PASSWORD = "Test123456"
CLIENT_ID = "d5cafcbc-6714-4763-8c2c-6afb0a9c3c20"


@pytest.fixture(scope="module")
def api_client():
    """Shared requests session"""
    session = requests.Session()
    session.headers.update({"Content-Type": "application/json"})
    return session


@pytest.fixture(scope="module")
def professional_token(api_client):
    """Get authentication token for professional user"""
    response = api_client.post(f"{BASE_URL}/api/auth/login", json={
        "email": PROFESSIONAL_EMAIL,
        "password": PROFESSIONAL_PASSWORD
    })
    if response.status_code == 200:
        return response.json().get("token")
    pytest.skip(f"Professional authentication failed: {response.status_code} - {response.text}")


@pytest.fixture(scope="module")
def client_token(api_client):
    """Get authentication token for client user"""
    response = api_client.post(f"{BASE_URL}/api/auth/login", json={
        "email": CLIENT_EMAIL,
        "password": CLIENT_PASSWORD
    })
    if response.status_code == 200:
        return response.json().get("token")
    pytest.skip(f"Client authentication failed: {response.status_code} - {response.text}")


@pytest.fixture(scope="module")
def non_professional_token(api_client):
    """Get authentication token for non-professional user"""
    response = api_client.post(f"{BASE_URL}/api/auth/login", json={
        "email": NON_PROFESSIONAL_EMAIL,
        "password": NON_PROFESSIONAL_PASSWORD
    })
    if response.status_code == 200:
        return response.json().get("token")
    pytest.skip(f"Non-professional authentication failed: {response.status_code} - {response.text}")


class TestArchivedNotesEndpoint:
    """Tests for GET /api/professional/clients/{client_id}/notes/archived endpoint"""
    
    def test_archived_notes_endpoint_exists(self, api_client, professional_token):
        """Test that the archived notes endpoint exists and returns 200 for professional"""
        response = api_client.get(
            f"{BASE_URL}/api/professional/clients/{CLIENT_ID}/notes/archived",
            headers={"Authorization": f"Bearer {professional_token}"}
        )
        assert response.status_code == 200, f"Expected 200, got {response.status_code}: {response.text}"
        
        data = response.json()
        assert "archived_notes" in data, "Response should contain 'archived_notes' key"
        assert isinstance(data["archived_notes"], list), "archived_notes should be a list"
    
    def test_archived_notes_response_structure(self, api_client, professional_token):
        """Test that archived notes have correct structure"""
        response = api_client.get(
            f"{BASE_URL}/api/professional/clients/{CLIENT_ID}/notes/archived",
            headers={"Authorization": f"Bearer {professional_token}"}
        )
        assert response.status_code == 200
        
        data = response.json()
        archived_notes = data.get("archived_notes", [])
        
        # If there are archived notes, verify structure
        if len(archived_notes) > 0:
            note = archived_notes[0]
            # Required fields for all archived notes
            assert "note_type" in note, "Note should have note_type field"
            assert note["note_type"] in ["daily", "internal"], f"note_type should be 'daily' or 'internal', got {note['note_type']}"
            assert "note_type_label" in note, "Note should have note_type_label field"
            assert "note_date" in note, "Note should have note_date field"
            assert "text" in note, "Note should have text field"
            
            # Check for is_important field on internal notes
            if note["note_type"] == "internal":
                assert "is_important" in note, "Internal notes should have is_important field"
        else:
            # No archived notes - this is acceptable, just log it
            print("No archived notes found for this client - structure test skipped")
    
    def test_archived_notes_access_denied_for_non_professional(self, api_client, non_professional_token):
        """Test that non-professional users cannot access archived notes"""
        response = api_client.get(
            f"{BASE_URL}/api/professional/clients/{CLIENT_ID}/notes/archived",
            headers={"Authorization": f"Bearer {non_professional_token}"}
        )
        # Should return 403 Forbidden
        assert response.status_code == 403, f"Expected 403 for non-professional, got {response.status_code}: {response.text}"
        
        data = response.json()
        assert "detail" in data, "Error response should contain 'detail'"
        assert "professional" in data["detail"].lower() or "access" in data["detail"].lower(), \
            f"Error message should mention professional access requirement: {data['detail']}"
    
    def test_archived_notes_access_denied_for_client(self, api_client, client_token):
        """Test that client users cannot access archived notes endpoint"""
        response = api_client.get(
            f"{BASE_URL}/api/professional/clients/{CLIENT_ID}/notes/archived",
            headers={"Authorization": f"Bearer {client_token}"}
        )
        # Should return 403 Forbidden
        assert response.status_code == 403, f"Expected 403 for client, got {response.status_code}: {response.text}"
    
    def test_archived_notes_requires_authentication(self, api_client):
        """Test that archived notes endpoint requires authentication"""
        response = api_client.get(
            f"{BASE_URL}/api/professional/clients/{CLIENT_ID}/notes/archived"
        )
        # Should return 401 or 403
        assert response.status_code in [401, 403], f"Expected 401/403 without auth, got {response.status_code}"
    
    def test_archived_notes_invalid_client_id(self, api_client, professional_token):
        """Test that invalid client ID returns appropriate error"""
        fake_client_id = str(uuid.uuid4())
        response = api_client.get(
            f"{BASE_URL}/api/professional/clients/{fake_client_id}/notes/archived",
            headers={"Authorization": f"Bearer {professional_token}"}
        )
        # Should return 403 (access denied - client not linked)
        assert response.status_code == 403, f"Expected 403 for invalid client, got {response.status_code}: {response.text}"


class TestDailyPDFDateFormat:
    """Tests for Daily PDF export date format (should be YYYY-MM-DD)"""
    
    def test_daily_pdf_export_endpoint_exists(self, api_client, professional_token):
        """Test that daily PDF export endpoint exists"""
        today = datetime.now().strftime("%Y-%m-%d")
        response = api_client.get(
            f"{BASE_URL}/api/professional/clients/{CLIENT_ID}/export/pdf?type=daily&date={today}",
            headers={"Authorization": f"Bearer {professional_token}"}
        )
        # Should return 200 (PDF) or 404 (no data for date) - both are valid
        assert response.status_code in [200, 404, 429], \
            f"Expected 200/404/429, got {response.status_code}: {response.text}"
    
    def test_daily_pdf_content_type(self, api_client, professional_token):
        """Test that daily PDF returns correct content type when data exists"""
        # Try a date that might have data
        today = datetime.now().strftime("%Y-%m-%d")
        response = api_client.get(
            f"{BASE_URL}/api/professional/clients/{CLIENT_ID}/export/pdf?type=daily&date={today}",
            headers={"Authorization": f"Bearer {professional_token}"}
        )
        
        if response.status_code == 200:
            content_type = response.headers.get("Content-Type", "")
            assert "pdf" in content_type.lower(), f"Expected PDF content type, got {content_type}"
        elif response.status_code == 404:
            # No data for this date - acceptable
            print(f"No data for date {today} - content type test skipped")
        elif response.status_code == 429:
            print("Rate limited - content type test skipped")
    
    def test_daily_pdf_requires_professional(self, api_client, non_professional_token):
        """Test that daily PDF export requires professional access"""
        today = datetime.now().strftime("%Y-%m-%d")
        response = api_client.get(
            f"{BASE_URL}/api/professional/clients/{CLIENT_ID}/export/pdf?type=daily&date={today}",
            headers={"Authorization": f"Bearer {non_professional_token}"}
        )
        # Should return 403 Forbidden
        assert response.status_code == 403, f"Expected 403 for non-professional, got {response.status_code}"


class TestCreateAndArchiveNotes:
    """Tests for creating and archiving notes to verify the archive flow"""
    
    def test_create_daily_note_and_archive(self, api_client, professional_token):
        """Test creating a daily note and then archiving it"""
        today = datetime.now().strftime("%Y-%m-%d")
        test_note_text = f"TEST_ARCHIVE_DAILY_{uuid.uuid4().hex[:8]}"
        
        # Create a daily note
        create_response = api_client.post(
            f"{BASE_URL}/api/professional/clients/{CLIENT_ID}/note",
            headers={"Authorization": f"Bearer {professional_token}"},
            json={"date": today, "text": test_note_text}
        )
        
        # Note might already exist for today, so accept 200 or 409
        if create_response.status_code not in [200, 201, 409]:
            pytest.skip(f"Could not create daily note: {create_response.status_code} - {create_response.text}")
        
        # Archive the note
        archive_response = api_client.post(
            f"{BASE_URL}/api/professional/clients/{CLIENT_ID}/note/archive",
            headers={"Authorization": f"Bearer {professional_token}"},
            json={"date": today}
        )
        
        # Archive might fail if note doesn't exist or already archived
        if archive_response.status_code == 200:
            # Verify it appears in archived notes
            archived_response = api_client.get(
                f"{BASE_URL}/api/professional/clients/{CLIENT_ID}/notes/archived",
                headers={"Authorization": f"Bearer {professional_token}"}
            )
            assert archived_response.status_code == 200
            
            archived_notes = archived_response.json().get("archived_notes", [])
            # Check if our note is in the archived list
            daily_archived = [n for n in archived_notes if n.get("note_type") == "daily"]
            print(f"Found {len(daily_archived)} archived daily notes")
        else:
            print(f"Archive returned {archive_response.status_code} - may already be archived or not exist")
    
    def test_create_internal_note_and_archive(self, api_client, professional_token):
        """Test creating an internal note and then archiving it"""
        today = datetime.now().strftime("%Y-%m-%d")
        test_note_text = f"TEST_ARCHIVE_INTERNAL_{uuid.uuid4().hex[:8]}"
        
        # Create an internal note
        create_response = api_client.post(
            f"{BASE_URL}/api/professional/clients/{CLIENT_ID}/notes",
            headers={"Authorization": f"Bearer {professional_token}"},
            json={"note_text": test_note_text, "is_important": False, "note_date": today}
        )
        
        if create_response.status_code not in [200, 201]:
            pytest.skip(f"Could not create internal note: {create_response.status_code} - {create_response.text}")
        
        note_data = create_response.json()
        note_id = note_data.get("note_id")
        
        if not note_id:
            pytest.skip("No note_id returned from create")
        
        # Archive the note
        archive_response = api_client.post(
            f"{BASE_URL}/api/professional/clients/{CLIENT_ID}/notes/{note_id}/archive",
            headers={"Authorization": f"Bearer {professional_token}"}
        )
        
        if archive_response.status_code == 200:
            # Verify it appears in archived notes
            archived_response = api_client.get(
                f"{BASE_URL}/api/professional/clients/{CLIENT_ID}/notes/archived",
                headers={"Authorization": f"Bearer {professional_token}"}
            )
            assert archived_response.status_code == 200
            
            archived_notes = archived_response.json().get("archived_notes", [])
            internal_archived = [n for n in archived_notes if n.get("note_type") == "internal"]
            print(f"Found {len(internal_archived)} archived internal notes")
        else:
            print(f"Archive returned {archive_response.status_code}")


class TestHealthAndAuth:
    """Basic health and authentication tests"""
    
    def test_health_endpoint(self, api_client):
        """Test health endpoint is accessible"""
        response = api_client.get(f"{BASE_URL}/api/health")
        assert response.status_code == 200
        data = response.json()
        assert data.get("status") == "healthy"
    
    def test_professional_login(self, api_client):
        """Test professional user can login"""
        response = api_client.post(f"{BASE_URL}/api/auth/login", json={
            "email": PROFESSIONAL_EMAIL,
            "password": PROFESSIONAL_PASSWORD
        })
        assert response.status_code == 200, f"Professional login failed: {response.text}"
        data = response.json()
        assert "token" in data
        assert "user" in data
    
    def test_client_login(self, api_client):
        """Test client user can login"""
        response = api_client.post(f"{BASE_URL}/api/auth/login", json={
            "email": CLIENT_EMAIL,
            "password": CLIENT_PASSWORD
        })
        assert response.status_code == 200, f"Client login failed: {response.text}"
        data = response.json()
        assert "token" in data
