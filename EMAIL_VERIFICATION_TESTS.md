# Email Verification Testing Guide

## Manual Test Steps

### Test 1: Register with Valid Email
1. Navigate to registration page
2. Enter name: "Test User"
3. Enter valid email: "testuser@example.com" (non-disposable)
4. Enter password: "password123"
5. Click "Sign Up"
6. **Expected**: Success message: "Registration successful. Please check your email to verify your account."
7. **Expected**: User stays on registration page (NOT logged in automatically)

### Test 2: Block Disposable Email
1. Try to register with disposable email: "test@mailinator.com"
2. **Expected**: Error message: "Disposable email addresses are not allowed"

### Test 3: Block Invalid Email Format
1. Try to register with: "invalid-email"
2. **Expected**: Error message: "Invalid email format"

### Test 4: Login Without Verification
1. Try to log in with unverified account (from Test 1)
2. Enter email: "testuser@example.com"
3. Enter password: "password123"
4. Click "Sign In"
5. **Expected**: Error message: "Please verify your email before logging in. Check your inbox for the verification link."
6. **Expected**: "Resend Verification Email" button appears

### Test 5: Resend Verification Email
1. After seeing unverified error (Test 4)
2. Click "Resend Verification Email" button
3. **Expected**: Success message: "✓ Verification email sent. Please check your inbox."
4. Try clicking again immediately
5. Try clicking 3 more times quickly
6. **Expected**: After 3 attempts: "Too many requests. Please try again later."

### Test 6: Email Verification (Mock)
Since we can't receive real emails in testing, verify the endpoint directly:
1. Check MongoDB for the user's verification token hash
2. Generate a test token or use the backend logs to capture the token
3. Navigate to: `http://localhost:3000/verify-email?token=<TOKEN>&email=testuser@example.com`
4. **Expected**: Success page with ✅ icon and "Email Verified!" message
5. **Expected**: "Continue to Login" button

### Test 7: Login After Verification
1. After verification (Test 6)
2. Go to login page
3. Enter email: "testuser@example.com"
4. Enter password: "password123"
5. Click "Sign In"
6. **Expected**: Successfully logged in and redirected to dashboard

### Test 8: Expired Token
1. Register new user
2. Wait 24+ hours (or manually set token expiration in DB to past time)
3. Try to verify with old token
4. **Expected**: Error: "Verification link has expired. Please request a new one."

### Test 9: Invalid Token
1. Try to verify with random token: `http://localhost:3000/verify-email?token=invalid123&email=test@example.com`
2. **Expected**: Error: "Invalid verification link"

### Test 10: Already Verified
1. Use an account that was already verified
2. Try to verify again with old token
3. **Expected**: Message: "Email already verified"

## Security Checklist

✅ **Token Security:**
- Tokens are hashed before storing in database
- Tokens are single-use (removed after successful verification)
- Tokens expire after 24 hours

✅ **Rate Limiting:**
- Resend verification endpoint limited to 3 requests per hour per email

✅ **Email Validation:**
- Server-side format validation
- Disposable email domains blocked
- No client-side bypass possible

✅ **Login Protection:**
- Unverified users cannot log in (403 status)
- Clear error message with resend option
- No session created until verified

## Database Schema Updates

Users collection now includes:
```json
{
  "email_verified": false,
  "verification_token_hash": "hashed_token_string",
  "verification_token_expires": "2024-01-15T12:00:00Z"
}
```

After verification:
```json
{
  "email_verified": true
  // verification_token_hash and verification_token_expires are removed
}
```

## API Endpoints

### POST /api/auth/register
- **Before**: Created session immediately
- **After**: Returns success message, sends verification email, NO session created

### POST /api/auth/login
- **New behavior**: Returns 403 if email not verified

### POST /api/auth/verify-email
- **New endpoint**: Verifies token and marks user as verified
- **Body**: `{ "email": "user@example.com", "token": "abc123..." }`

### POST /api/auth/resend-verification
- **New endpoint**: Resends verification email with new token
- **Body**: `{ "email": "user@example.com" }`
- **Rate limited**: 3 requests per hour

## Frontend Changes

1. **Registration**: Shows success message instead of auto-login
2. **Login**: Shows verification error with resend button
3. **New View**: Email verification confirmation page
4. **Route**: `/verify-email?token=...&email=...`
