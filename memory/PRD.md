# Metrya - AI-Powered Meal Planning App

## Original Problem Statement
Build a comprehensive nutrition tracking and meal planning application with professional-client dashboard functionality.

## Core Requirements
- Implement two-tiered professional notes system
- Professional Dashboard with filters, bulk actions, visual insights
- "Client (Connected)" mode with feature gating
- "Switch Professional" flow
- Unified personal user experience regardless of professional connection
- Secure demo mode with environment gating
- 60-day free trial for professional users
- Simplified personal pricing: Free and Advanced tiers only
- Unified paywall modals
- Barcode scanner and PDF/CSV export for Advanced users

## User Personas
1. **Personal Users (Free)**: Basic food tracking, limited features
2. **Personal Users (Advanced)**: Full access to barcode scanner, exports, AI features
3. **Professional Users**: Dashboard to manage clients, trial period

## Tech Stack
- **Frontend**: React + Shadcn/UI
- **Backend**: FastAPI (Python)
- **Database**: MongoDB (planned migration to Supabase/PostgreSQL)
- **Integrations**: OpenAI (Emergent LLM Key), Stripe (demo), Resend, Google Auth

---

## What's Been Implemented

### Jan 18, 2026 - Sugar (Total) Nutrient Tracking
- **Backend API**:
  - Added `sugar` field to `MealEntryCreate` model
  - Added `sugar` to diary entry storage in `/api/diary/entry`
  - Added `sugar` to daily totals in `/api/diary/{date}` (NULL-safe aggregation)
  - Added `sugar_g` column to personal CSV export (`/api/export/csv`)
  - Added `sugar_g` column to professional CSV export (`/api/professional/clients/{client_id}/export/csv`)
  - Added `sugar` row to PDF macros table (`build_macros_table` function with optional sugar param)
  - Added sugar aggregation to weekly, monthly, and yearly PDF reports
- **Frontend**:
  - Added `sugar` field passthrough in `handleAddFood` function (App.js)
  - Added Sugar card display in Today view (conditionally shown when sugar data exists)
  - FoodSearchModal already supports `sugar_per_100g` in food data
- **Result**: Users can now track total sugar intake with full data export support

### Jan 18, 2026 - Plan Normalization for Supabase
- **Backend**: Added `normalize_plan()` and `has_advanced_access()` helpers
- **Frontend**: Created `/src/utils/planUtils.js` with centralized access helpers
- **Database**: Migrated 12 legacy 'pro' users to 'advanced'
- **Result**: Plan values now normalized to `free`, `advanced`, or `professional` only

### Previous Sessions
- Barcode scanner reverted to html5-qrcode library (stable version)
- Backend `get_user_plan` logic fixed for 'advanced' plan
- Test user data corrected (plan/isPro fields)
- ESLint build errors patched
- Orphaned BarcodeScannerPage.js deleted

---

## Prioritized Backlog

### P0 (Critical)
- [ ] iOS testing for barcode scanner black screen fix (user verification pending)

### P1 (High)
- [x] Sugar (total) nutrient tracking (COMPLETED Jan 18, 2026)
- [ ] Supabase migration preparation (plan normalization DONE)

### P2 (Medium)
- [ ] Fix CSS hot reload/caching issue (recurring 9x)
- [ ] Refactor monolithic App.js (>12,000 lines)
- [ ] Refactor monolithic server.py

### P3 (Low)
- [ ] Add Profile UI for professional_name and clinic_name
- [ ] Integrate AI Daily Analysis endpoint
- [ ] Connect real Stripe keys
- [ ] Add visual charts to PDF reports
- [ ] End-to-End Google OAuth verification

---

## Key API Endpoints
- `POST /api/auth/login` - User authentication
- `POST /api/barcode/lookup` - Barcode scanning (Advanced only)
- `GET /api/me` - User profile with normalized plan
- `GET /api/user/subscription` - Subscription status

## Database Schema
- **users**: `email, password, plan (free|advanced|professional), isPro (legacy), role, profile_completed, ...`

## Test Credentials
- **Advanced User**: test@test.com / Test123456
- **Free User**: freeuser@test.com / Test123456
- **Professional**: testpro@test.com / Test123456
