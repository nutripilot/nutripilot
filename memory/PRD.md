# NutriPilot - Product Requirements Document

## Overview
NutriPilot is an AI-powered nutrition tracking application that helps users track their daily food intake, monitor macronutrients and micronutrients, and achieve their health goals.

## Core Features

### Authentication
- JWT-based custom authentication
- Emergent-managed Google OAuth integration
- User profile management with onboarding flow

### Meal Tracking
- Daily food logging with meal types (breakfast, lunch, dinner, snack)
- AI-powered food recognition and calorie estimation (OpenAI GPT)
- Barcode scanning for packaged foods (Open Food Facts API)
- Favorites system for quick food access

### Nutrition Analytics

#### Daily View
- Calorie tracking vs daily target
- Macro breakdown (protein, carbs, fats)
- **Micronutrients section** (collapsible, shows totals with %DV)
- Weight logging and notes

#### Weekly View
- 7-day summary with daily breakdown
- Consistency tracking (logged days streak)
- **Weekly Micronutrients section** (collapsible, shows daily averages with %DV)
- Trend visualization

#### Monthly Reports (Pro Feature)
- Comprehensive monthly analysis
- Weight progress tracking
- Macro balance assessment
- **Monthly Micronutrients section** (collapsible, shows daily averages with %DV)
- Pattern detection and recommendations

#### Yearly Reports (Pro Feature)
- Year-in-review aggregated from monthly reports
- Weight trend analysis across the year
- **Yearly Micronutrients section** (collapsible, shows daily averages with %DV)
- Pattern detection and recommendations
- Requires at least 2 monthly reports to generate

### Micronutrients Tracking
All micronutrient sections share consistent behavior:
- Collapsed by default
- Shows top 8 nutrients sorted by %DV
- "Show more/Show less" toggle
- Displays "N/A" for missing data, "0" only if truly zero
- Footer showing number of logged days the calculation is based on
- %DV color coding: green (≥100%), teal (≥50%), gray (<50%)

Tracked micronutrients:
- Calcium, Potassium, Sodium, Iron
- Magnesium, Vitamin C, Vitamin D, Vitamin B12

### Pro Subscription
- Stripe integration (currently in demo mode)
- Unlocks Monthly and Yearly reports
- PDF export functionality

## Tech Stack
- **Frontend**: React with Tailwind CSS, Shadcn/UI components
- **Backend**: FastAPI (Python)
- **Database**: MongoDB
- **AI**: OpenAI GPT (via Emergent LLM Key)
- **Payments**: Stripe (demo mode)
- **Authentication**: JWT + Google OAuth

## What's Been Implemented

### December 2025
- ✅ Daily Micronutrients section with totals and %DV
- ✅ Weekly Micronutrients section with daily averages
- ✅ Monthly Micronutrients section with daily averages
- ✅ **Yearly Micronutrients section with daily averages** (completed Dec 30, 2025)
- ✅ Food database seeded with micronutrient data
- ✅ Favorites view simplified to management-only list
- ✅ Backend aggregation for all time periods
- ✅ **PDF Report Consistency Fix** (completed Dec 31, 2025)
  - All PDF sections (Overview, Calories, Macros, Micronutrients) now compute data from diary entries
  - Yearly PDF refactored to use same aggregation pattern as Weekly/Monthly
  - Fallback text shown when no data exists (instead of "0 days tracked" with values)
- ✅ **PDF Clinical Polish** (completed Dec 31, 2025)
  - Low calorie note when avg < 500 kcal/day AND days < 7
  - Zero micronutrient handling (0.0 mg/mcg display)
  - "Months with data" wording in yearly reports
- ✅ **Navigation Simplification** (completed Dec 31, 2025)
  - Removed duplicate "Weekly" tab from top navigation
  - Renamed "Daily" → "Today"
  - Weekly Reports accessible only via Reports dropdown
- ✅ **Micronutrients Visual Polish** (completed Dec 31, 2025)
  - Reduced card padding/height ~12%
  - Reduced icon size ~14% (14px → 12px)
  - Improved compactness while maintaining clinical readability
- ✅ **Food Search Fix & Database Cleanup** (completed Dec 31, 2025)
  - Fixed critical search bug where `query` parameter wasn't being read correctly
  - Implemented intelligent search that treats state keywords (raw/dry/cooked) as filters
  - Synonyms working correctly: "boiled" → cooked, "uncooked" → dry/raw
  - Database verified clean: 92 foods, no duplicates, consistent naming convention
  - All staple foods have proper raw/cooked variants (pasta, rice, oats, chicken, lentils, beans, etc.)
- ✅ **Professional Targets Feature** (completed Dec 31, 2025)
  - Added user targets settings with toggle (targets_enabled)
  - Macro targets: calories, protein, carbs, fat, fiber (uses profile defaults if not set)
  - Micro targets: 8 micronutrients with standard adult RDA defaults
  - Textual status: Low (<80%), OK (80-120%), High (>120%)
  - Daily view shows targets and status for macros and micronutrients
  - Weekly/Yearly reports show status in Macro Balance and Micronutrients sections
  - Profile page has Enable Targets toggle with threshold explanation
  - API endpoints: GET/PUT /api/targets, PATCH /api/targets/toggle
- ✅ **Daily PDF Export** (completed Dec 31, 2025)
  - New endpoint: GET /api/export/pdf?type=daily&date=YYYY-MM-DD
  - Pro-only feature with same auth as other exports
  - 1-page clean PDF with: Overview (calories, items), Macros, Micronutrients (%DV), BMI, Notes
  - Uses same data source as Today view (diary_entries aggregation)
  - Returns 404 with "No daily data for selected date" if empty
  - Filename: nutripilot_daily_YYYY-MM-DD.pdf
- ✅ **Nutritionist Notes Feature** (completed Jan 1, 2026)
  - New data model: nutritionist_notes collection with userId, date, noteText (max 300 chars)
  - API endpoints: GET/PUT/DELETE /api/notes?date=YYYY-MM-DD (auth required)
  - Today view shows "Nutritionist Note" card with edit capability
  - Share link displays notes read-only (no public write endpoints)
  - Notes distinct from existing Daily Notes feature
- ✅ **Nutrient Classification Cleanup** (completed Jan 1, 2026)
  - Verified Micronutrient sections contain ONLY true micronutrients (Ca, K, Na, Mg, Fe, Vit C/D/B12)
  - Macros (Protein, Carbs, Fats) are in macro sections only
  - Fiber treated as macro, shown only in Macro Summary and Daily Targets
  - Fixed yearly report micro_summary to not include Fiber/Protein in top_low/top_good lists
  - Applied consistently across Daily, Weekly, Monthly, Yearly views and PDF exports
- ✅ **Daily Report View** (completed Jan 1, 2026)
  - Added "Daily" option to Reports dropdown menu
  - Daily Report shows: Overview (calories/target, foods logged), Macros with targets/status, Micronutrients with %DV, BMI, Nutritionist Note
  - Date picker to select any day
  - PDF export via existing /api/export/pdf?type=daily endpoint
  - Clean, clinical, single-day snapshot format
- ✅ **Unified Reports UI** (completed Jan 1, 2026)
  - All report views (Daily, Weekly, Monthly, Yearly) now use consistent MacroRow component for Macros section
  - Unified styling: icon + label + value + target + status (Low/OK/High)
  - Micronutrients sections use consistent collapsible grid layout with icons, values, %DV, and status indicators
  - Monthly MacroBalanceSection refactored from ProgressBar to MacroRow components
  - Added fiber target to Yearly report effectiveTargets

### January 2026
- ✅ **Water Intake Tracking** (completed Jan 4, 2026)
  - New collection: `daily_water` with user_id, date, amount_ml
  - API endpoints: POST/GET /api/water-intake, GET /api/water-intake/range
  - Today view shows water intake card with logging and edit capability
  - Supports both metric (ml/L) and imperial (fl oz) units
  - Professional plan feature only
- ✅ **Total Hydration Feature** (completed Jan 4, 2026)
  - Combines logged water + estimated water from food using heuristics
  - `compute_estimated_food_water_ml()` function estimates hydration from food entries
  - HydrationSection added to Weekly, Monthly, and Yearly report views
  - Shows: Logged Water + From Food* = Total Hydration
  - Includes disclaimer footnote: "*Estimated from food water content. Approximations."
  - PDF exports include total hydration data for Professional users
  - Professional plan feature only
- ✅ **Open Food Facts Integration** (completed Jan 4, 2026)
  - Safe fallback for barcode scanning - internal DB checked first
  - OFF used only when barcode not found in internal database
  - Results cached in `barcode_products` with `source = "open_food_facts"`
  - Nutrition data normalized per 100g, matches NutriPilot schema
  - Allergens from OFF mapped to NutriPilot allergen names
  - Incomplete data shows warning: "Some nutrition data may be missing"
  - No modification to existing food search, reports, exports, or calculations
  - Pro/Professional plan feature only
- ✅ **Custom Nutrition for Missing Barcode Data** (completed Jan 4, 2026)
  - Detects when barcode has missing nutrition (calories=0 AND all macros=0)
  - Shows manual input form: Calories (required), Protein/Carbs/Fats (optional)
  - Saves custom nutrition via POST /api/barcode/custom-nutrition
  - Cached with `source = "user_custom"` for future scans
  - ManualNutritionForm component with data-testid attributes
  - Pro/Professional plan feature only
- ✅ **Barcode Policy Implementation** (completed Jan 4, 2026)
  - Valid barcode = name + calories > 0 + at least one macro > 0 + no extreme values
  - Incomplete data shows inline warning: "Incomplete data — please verify"
  - Two action buttons: "Add manually" and "Save as custom food"
  - Extreme macros (protein/carbs/fats > 100g) treated as suspicious/incomplete
  - Database safety: custom nutrition does NOT overwrite internal verified foods (409 error)
  - Source tagging: internal, open_food_facts, user_custom, barcode
  - Non-blocking UX: no modal spam, no extra screens
- ✅ **User Custom Foods (Barcode Fallback)** (completed Jan 4, 2026)
  - When barcode not found (404), shows "Product Not Found" screen with 3 options
  - Option A: Search by name (opens food search)
  - Option B: Add from nutrition label (opens NutritionLabelForm)
  - Option C: Cancel
  - NutritionLabelForm: name, serving_unit (g/ml), calories, macros (required), fiber/sodium (optional)
  - Saves to `user_custom_foods` collection with `owner_user_id` and `barcode`
  - User isolation: each user's custom foods are private
  - Re-scan returns custom food with "Custom (you)" label
  - Lookup order: internal foods → user custom foods → barcode cache → OFF API
  - Pro/Professional plan feature only
- ✅ **PDF Summary Box & Layout Consistency** (completed Jan 5, 2026)
  - Added "Summary Box" to all PDF reports (Daily, Weekly, Monthly, Yearly)
  - Summary Box shows: Avg Calories, Avg Protein, Total Hydration
  - Enforced consistent section order across all PDFs: Overview → Summary → Calories → Macros → Micronutrients → Hydration → Professional Notes
  - All sections wrapped with `KeepTogether` to prevent page-break issues
  - Hydration section guaranteed to stay together with its title
  - No calculation changes - layout/rendering only
- ✅ **PDF Professional Header Branding** (completed Jan 5, 2026)
  - Added professional header to all PDF reports (Daily, Weekly, Monthly, Yearly)
  - Header shows: Client name, Period (report type + date range), Prepared by, Clinic name
  - Professional plan only - Free/Pro users unaffected
  - Missing fields are hidden (no placeholders)
  - Subtle divider line below header, compact clinical look
  - New profile fields: `professional_name`, `clinic_name`
  - Layout-only change - no calculation or logic changes
- ✅ **PDF Tables Enhancement** (completed Jan 5, 2026)
  - Converted Macros, Micronutrients, and Hydration sections to professional tables
  - Macros table: Nutrient | Value | Unit columns (shows /day suffix for averages)
  - Micronutrients table: Micronutrient | Value | Unit | %DV columns (teal accent on %DV)
  - Hydration table: Source | Amount | Unit columns (estimated labels, total row highlighted)
  - Consistent table styling across all 4 PDF types (Daily, Weekly, Monthly, Yearly)
  - Light backgrounds, subtle row separators, soft clinical colors
  - Tables use KeepTogether to prevent page breaks mid-table
  - Presentation-only change - no calculation or logic changes
- ✅ **Hydration Calculation Consistency Fix** (completed Jan 6, 2026)
  - Fixed hydration calculation inconsistency between Reports UI and Export PDF
  - Root cause: Reports API used `daily_water` collection; PDF used `water_entries` collection
  - Now both use `water_entries` collection as single source of truth
  - Fixed endpoints: `/api/diary/{date}`, `/api/reports/weekly`, `/api/reports/monthly`, `/api/reports/yearly`
  - Added hydration section to DailyReportView (was missing)
  - Yearly report now calculates hydration directly instead of aggregating from monthly snapshots
  - All hydration values now match exactly: logged water, from foods (estimated), total hydration
- ✅ **PDF Fixed Footer** (completed Jan 6, 2026)
  - Added fixed footer to all PDF reports (Daily, Weekly, Monthly, Yearly)
  - Footer content: Left="NutriPilot", Center="Report ID: {uuid}", Right="Generated: {timestamp} | Version: v1.0"
  - Footer appears on every page of multi-page PDFs
  - Subtle gray text with separator line, professional styling
  - Increased bottom margin to prevent content/footer overlap
- ✅ **Water Logging for Pro Plan** (completed Jan 6, 2026)
  - Enabled Water Intake logging for Pro users (was Professional-only)
  - Pro users can now add/edit water intake in Today view
  - Hydration calculations (logged + food-estimated) work identically for Pro and Professional
  - Export restrictions unchanged: Pro cannot export PDF/CSV, Professional can
  - Changed gating from `isProfessional` to `isPro` in `saveWater()` function and Water Intake card
- ✅ **Unit Consistency (Metric/Imperial)** (completed Jan 6, 2026)
  - Full metric/imperial unit support across entire app and exports
  - Added `UnitConverter` class in backend for consistent conversions
  - Updated frontend `UnitConversions` with liquid formatting helpers
  - PDF exports now use user's unit preference (ml/L vs fl oz)
  - Summary Box in PDFs shows hydration in user's preferred units
  - Hydration tables in PDFs show proper unit labels
  - Report views (Day/Week/Month/Year) already had unit-aware formatting
  - Micronutrients stay mg/mcg, calories stay kcal (no conversion needed)
- ✅ **CSV Export Unit Consistency** (completed Jan 6, 2026)
  - All CSV exports (`dailyTotals`, `foodLogs`, `weight`) now respect user's unit system
  - Column headers dynamically change based on unit preference:
    - Metric: `water_logged_ml`, `serving_amount_g`, `weight_kg`
    - Imperial: `water_logged_fl_oz`, `serving_amount_oz`, `weight_lbs`
  - Hydration values converted: ml ↔ fl oz
  - Serving amounts converted: g ↔ oz
  - Body weight converted: kg ↔ lbs
  - Macronutrients (protein, carbs, fat, fiber) remain in grams (clinical standard)
  - Uses existing `UnitConverter` class for consistent conversions
  - Professional-only feature (Pro users get 403)
- ✅ **Water Goal Feature** (completed Jan 6, 2026)
  - Added `water_goal_ml` field to user profile (stored in ml)
  - Default goal calculation: 35 ml per kg body weight (fallback: 2000 ml)
  - New API endpoints: GET/PUT `/api/water-goal` (Pro/Professional only)
  - Today view Hydration card updated with:
    - Goal display (editable)
    - Progress bar (logged/goal)
    - Quick adjust buttons: +/-250 ml (metric) or +/-8 oz (imperial)
  - Daily Report view updated with goal, progress bar
  - All PDF reports (Daily/Weekly/Monthly/Yearly) updated:
    - Water Goal row in Hydration table
    - Progress (logged/goal) percentage with color coding
  - Unit-aware: metric users see ml/L, imperial users see fl oz
  - Progress uses ONLY logged water (not estimated from foods)
- ✅ **Professional Invite Codes** (completed Jan 6, 2026)
  - New collections: `professional_invite_codes`, `client_professional_links`
  - Professional users can create invite codes via POST `/api/professional/invite-code`
  - Optional "Invite Code" field added to Sign Up form
  - On signup with valid code: creates client-professional link
  - Invalid code blocks signup with clear error message
  - Empty code: signup works normally (no link created)
  - Privacy: Professional does NOT get access to client email/password
  - Additional endpoints: GET `/api/professional/invite-codes`, DELETE `/api/professional/invite-code/{code}`, GET `/api/professional/clients`
- ✅ **Single-Use Invite Codes** (completed Jan 6, 2026)
  - Each invite code can only be redeemed ONCE
  - Data model: added `used_at` and `used_by_user_id` fields to invite codes
  - Atomic update prevents race conditions (two users can't use same code simultaneously)
  - Clear error message: "Invite code already used." when code already redeemed
  - UI shows three statuses: Available (green), Used (yellow), Disabled (gray)
  - Used codes hide Copy/Disable buttons
  - Notice: "Each code can only be used once."
- ✅ **Professional Account Signup** (completed Jan 6, 2026)
  - Added `role` field to users: "user" (personal) or "professional"
  - Signup UI: Account Type toggle with two buttons:
    - 👤 Personal - "Track your nutrition"
    - 🩺 Professional - "Manage clients"
  - Professional signup: Shows only Full Name, Email, Password, Confirm Password (no Invite Code)
  - Personal signup: Shows all fields including optional Invite Code
  - Login routing: Professional accounts redirect to Professional Dashboard (skip onboarding)
  - Route guard: Professionals redirected from onboarding pages to professional-dashboard
  - Access control: `check_professional_status()` checks role first, then plan as fallback
  - No billing changes - this is account role, not subscription plan
  - Existing users default to role="user"
- ✅ **Professional Signup UX Fix** (completed Jan 6, 2026)
  - Invite Code field completely hidden (not just disabled) when Professional account selected
  - Professional accounts skip personal onboarding flow entirely
  - Route guards in ProfileSetup and OnboardingFlow components redirect professionals to dashboard
  - Login routing: Professionals always land on Professional Dashboard
  - No changes to Personal account flow (Invite Code still visible, onboarding still works)
- ✅ **Professional Account Lockdown** (completed Jan 6, 2026)
  - Role-aware navigation: Professionals see ONLY "👥 Clients", "Logout" in navbar (no Profile button)
  - Personal users see unchanged full navigation (AI Plans, Today, Favorites, Reports, Profile)
  - Central route guard in App.js: Professionals redirected to `professional-dashboard` from any personal view including `profile`
  - Personal users redirected away from `professional-dashboard` to `dashboard`
  - Guards work for both navbar clicks and direct URL navigation
  - No changes to billing, onboarding, or any personal user flows
- ✅ **Professional Dashboard** (completed Jan 6, 2026)
  - New frontend: `ProfessionalDashboard.js` with full client management UI
  - Navigation: "👥 Clients" nav item (visible only to Professional role/plan users)
  - Invite Codes Section:
    - Create new codes (uppercase, 8 chars, no ambiguous chars)
    - List all codes with status (Available/Used/Disabled)
    - Copy to clipboard, Disable functionality
  - Clients Section:
    - List all linked clients with name, email, activity stats
    - Click to view read-only client detail
  - Client Detail View (read-only):
    - Profile summary (weight, height, goal)
    - Last 7 days nutrition totals table
    - Daily diary viewer with date picker
    - Water intake tracking
  - New API endpoints:
    - POST `/api/professional/invite-codes` - Create code
    - GET `/api/professional/invite-codes` - List codes (most recent first)
    - POST `/api/professional/invite-codes/{code}/disable` - Disable code
    - GET `/api/professional/clients` - List linked clients with stats
    - GET `/api/professional/clients/{id}` - Client detail with 7-day summary
    - GET `/api/professional/clients/{id}/diary/{date}` - Client diary for date
  - Security: All endpoints enforce Professional plan + ownership verification
- ✅ **Professional PDF Export Unified** (fixed Jan 6, 2026)
  - Unified `/api/export/pdf` endpoint now supports optional `clientId` parameter
  - Professional role: requires `clientId`, verifies ownership, generates PDF for client
  - Personal accounts: uses own data (unchanged behavior)
  - Frontend uses exact same download flow as Personal (fetch→blob→createObjectURL→click)
  - Security: 403 for unauthorized clientId with clear message
  - Logging: request URL, status, content-type, response size, user role, clientId
- ✅ **Professional PDF Export Fixed** (fixed Jan 6, 2026)
  - Added detailed logging to frontend (request/response/blob) and backend (requester/client/ownership)
  - Fixed error handling in frontend to avoid "body stream already read" exception
  - Simplified download approach to match CSV export pattern (createElement('a') + click)
  - All 4 PDF buttons work: Daily (downloads), Weekly/Monthly/Yearly (404 with proper error toast when no snapshot)
  - Security: 403 returned for unlinked clients with clear message
  - Personal account export unchanged (Pro plan required, works correctly)
- ✅ **Professional PDF Export Verified** (verified Jan 6, 2026)
  - PDF export buttons in Professional Dashboard work correctly
  - Daily/Weekly/Monthly/Yearly PDFs download successfully for linked clients
  - Security: 403 returned for unlinked clients
  - Returns 404 with clear message when no data for selected period
  - Personal account export unchanged
- ✅ **Professional Client Reports & Exports** (completed Jan 6, 2026)
  - Extended client detail view with full reports (Day/Week/Month/Year tabs)
  - Read-only access to all client data (same as client sees)
  - New API endpoints for client reports:
    - `GET /api/professional/clients/{id}/reports/daily?date=YYYY-MM-DD`
    - `GET /api/professional/clients/{id}/reports/weekly?week_start=YYYY-MM-DD`
    - `GET /api/professional/clients/{id}/reports/monthly?month=YYYY-MM`
    - `GET /api/professional/clients/{id}/reports/yearly?year=YYYY`
  - Export functionality for client data:
    - `GET /api/professional/clients/{id}/export/csv?type=...&from_date=...&to_date=...`
    - `GET /api/professional/clients/{id}/export/pdf?type=...` (daily/weekly/monthly/yearly)
  - UI includes: macros summary, micronutrients, hydration with goal, food log
  - Export tab: PDF reports (Daily/Weekly/Monthly/Yearly), CSV data (Daily Totals/Food Logs/Weight)
  - All data respects client's unit system preference
  - Professional cannot edit any client data (strict read-only)
- ✅ **Sentry & Audit Log Integration** (completed Jan 11, 2026)
  - Backend Sentry integration (`/app/backend/sentry_config.py`) - env-guarded with `SENTRY_DSN_BACKEND`
  - Frontend Sentry integration (`/app/frontend/src/sentry.js`) - env-guarded with `REACT_APP_SENTRY_DSN_FRONTEND`
  - Structured audit logs (`/app/backend/audit_log.py`) for critical events:
    - `auth.signup`, `auth.login` - Authentication events
    - `diary.create`, `diary.update`, `diary.delete` - Diary CRUD operations
    - `professional.invite_create`, `professional.invite_use`, `professional.client_link` - Invite code events
    - `limit.blocked` - Rate limit and usage limit hits
    - `export.pdf`, `export.csv` - Export operations
  - Logs are JSON-formatted to stderr for log aggregators (CloudWatch, Datadog, etc.)
  - Privacy: User IDs truncated to 8 chars, food names truncated to 50 chars, no PII logged
  - Documentation at `/app/docs/monitoring.md`
  - Graceful degradation: If DSN not set, Sentry disabled without breaking app
- ✅ **Export Cooldown Timer Bug Fix** (completed Jan 12, 2026)
  - Fixed bug where cooldown countdown timer would freeze at "1s" instead of counting to 0
  - Root cause: Timer logic wasn't properly using timestamps as single source of truth
  - Fix applied to both `ProfessionalDashboard.js` (ExportTab) and `App.js` (ExportView)
  - Key changes:
    - Added missing `useRef` and `useCallback` imports to ProfessionalDashboard.js
    - Timer now recalculates remaining time from localStorage timestamp on each tick
    - Uses `Math.max(0, remaining)` to ensure countdown never goes negative
    - Properly clears setInterval when cooldown expires or component unmounts
    - Unified cooldown duration to 30 seconds via `EXPORT_COOLDOWN_SECONDS` constant
    - localStorage key pattern: `exportCooldown:${userId}:${clientId}:${exportType}`
  - Verified: Timer counts down properly, banner disappears, buttons re-enable automatically
- ✅ **PDF Export Debug Logging & Diagnostics** (completed Jan 12, 2026)
  - Added `DEBUG_MODE` flag (env-guarded) for detailed PDF export logging
  - Enhanced logging in Professional PDF export: shows professional_user_id, client_id, ownership verification, date range, entry counts
  - Enhanced logging in main PDF export: shows query parameters, entry counts, sample dates
  - Added dev-only endpoint `GET /api/dev/export-debug`: returns resolved client info, date range, counts, sample data
  - Improved error messages: When "no data" error occurs but user has data in different date range, message now includes available date range hint
  - Root cause identified: "No data" errors are correct behavior when requested date range doesn't match client's actual data dates
- ✅ **PDF Header Date Format Consistency** (verified Jan 12, 2026)
  - Professional PDF header now shows consistent date format for all report types
  - Daily reports: Single date (e.g., "Period: Daily · 2026-01-08")
  - Weekly reports: From/To range (e.g., "Period: Weekly · From: 2026-01-06 To: 2026-01-12")
  - Monthly reports: From/To range (e.g., "Period: Monthly · From: 2026-01-01 To: 2026-01-31")
  - Yearly reports: From/To range (e.g., "Period: Yearly · From: 2026-01-01 To: 2026-12-31")
  - Matches CSV export date range format for consistency
- ✅ **Professional PDF Date Selectors Match CSV** (completed Jan 12, 2026)
  - PDF export section in Professional dashboard now uses same From/To date picker UI as CSV section
  - Daily PDF: Shows single date picker ("Select Date")
  - Weekly/Monthly/Yearly PDF: Shows From and To date pickers (same styling as CSV)
  - Smart defaults on type change: Weekly=7 days, Monthly=30 days, Yearly=365 days
  - Download button disabled when From/To dates not set (non-daily types)
  - Frontend-only change - no backend endpoint modifications
- ✅ **Personal PDF Cooldown UI Parity** (completed Jan 12, 2026)
  - Personal PDF export now shows the same cooldown banner as CSV when rate-limited
  - On HTTP 429/409 or in_progress status: sets 30s cooldown in localStorage
  - Yellow banner displays: "Export available in {Xs} (PDF {reportType})"
  - Button shows "Wait {Xs}" and is disabled during cooldown
  - Countdown timer auto-decrements and re-enables button at 0s (no page refresh needed)
  - Frontend-only change - no backend modifications
- ✅ **Add Food Modal iOS Jumping Fix** (completed Jan 12, 2026)
  - Fixed modal layout shift ("jumping") on iOS Safari when keyboard is open
  - Search input pinned in fixed header section (does not scroll)
  - Results area now uses fixed-height scroll region (max-height: 40vh, overflow-y: auto)
  - Loading indicator rendered as absolute overlay (no layout push)
  - Modal content wrapper uses `contain: layout style` and `overflow: hidden`
  - Memoized FoodItem component prevents unnecessary re-renders during typing
  - Mobile-specific CSS for smaller screens (max-height: 35vh for results)
  - Frontend-only change - no API/search logic modifications
- ✅ **Fiber in Personal Add Food Modal** (completed Jan 12, 2026)
  - Search result rows now show Fiber: "389 cal P: 16.9g C: 66.3g F: 6.9g Fi: 10.6g"
  - Selected food macro preview also shows Fiber after amount input
  - Fiber rounded to 1 decimal, shows 0g if null/missing
  - Personal-only change - Professional dashboard unaffected
  - No backend/API changes
- ✅ **Remove Professional Note from Personal User UI** (completed Jan 12, 2026)
  - Personal users no longer see "Professional Note" card in Today view
  - Changed `isProfessional` condition in DiaryView to check `role === 'professional'` instead of `plan === 'professional'`
  - Personal users (including those with professional subscription plan) only see "Daily notes (optional)"
  - Professional Dashboard unchanged - professionals can still view/edit notes when viewing client data
  - Frontend-only change - no backend modifications
- ✅ **Professional Client Notes Feature** (completed Jan 12, 2026)
  - Backend: New `professional_client_notes` MongoDB collection with endpoints:
    - GET/POST/DELETE `/api/professional/clients/{clientId}/note` for professionals
    - GET `/api/client/coach-note` for clients to read notes (read-only)
  - Frontend Professional Dashboard: "Professional Note" section with date selector, textarea, and save button
  - Frontend Personal Today: "Coach Note" read-only card shows note from linked professional
  - Security: Professionals can only access notes for their linked clients; clients can only read
  - Personal users without coach don't see the Coach Note section
  - Daily Note feature unchanged - separate functionality for personal users
- ✅ **Professional Notes History (Append-Only)** (completed Jan 12, 2026)
  - Backend: New `professional_notes` MongoDB collection with indexes for efficient retrieval
    - GET `/api/professional/clients/{clientId}/notes` - returns all notes sorted (important first, then newest)
    - POST `/api/professional/clients/{clientId}/notes` - creates new note (append-only, no edit/delete)
  - Frontend Professional Dashboard: "📋 Professional Notes" section with:
    - New Note form: textarea (2000 char limit), "Mark as Important" checkbox, "Add Note" button
    - Notes list: Important notes shown first with red "IMPORTANT" badge and red left border
    - Timestamps displayed for each note
  - Security: Only linked professional can access; clients blocked with 403
  - No regression to exports (PDF/CSV), client search, profile summary
- ✅ **Edit & Archive for Professional Notes** (completed Jan 12, 2026)
  - **15-minute edit window**: Notes can only be edited within 15 minutes of creation
    - Backend enforces with 403 error: "Editing locked after 15 minutes"
    - Frontend shows "⏱️ Editing locked after 15 minutes" message and disables textarea
    - Edit button shows "Edit (15 min window)" or "Edit locked" after window expires
  - **Soft delete (Archive)**: NO hard delete - notes are archived, not permanently deleted
    - `archived: true` flag hides note from views
    - Confirmation modal: "This note will be archived and hidden, not permanently deleted"
    - Archived notes stored for audit/history
  - Applied to BOTH note types:
    - Daily Professional Note (visible to client)
    - Internal Professional Notes (private)
  - Security: `can_edit` flag returned by backend for each note
- ✅ **Single Note Per Date Enforcement** (completed Jan 12, 2026)
  - **Both note types**: Only ONE active note allowed per client per date
  - Backend logic:
    - If note exists for same date AND within 15-min edit window: UPDATE existing note
    - If note exists but edit window expired: ARCHIVE old note, CREATE new
    - Different dates: Independent notes (not affected)
  - Frontend: Date selector added to Internal Professional Notes section
  - No duplicates: Creating multiple notes on same day updates the same note
  - Returns `updated: true` flag when updating existing note
- ✅ **View Archived Notes Feature** (completed Jan 12, 2026)
  - New endpoint: GET `/api/professional/clients/{clientId}/notes/archived`
  - Returns both Daily (client-visible) and Internal (private) archived notes
  - Note fields: note_id, note_type, note_type_label, note_date, text, is_important, created_at, updated_at, archived_at
  - ArchivedNotesModal component in ProfessionalDashboard.js displays notes with:
    - Color-coded badges (blue for Daily, purple for Internal)
    - "IMPORTANT" badge for important internal notes
    - Date, content, and "Archived on" timestamp
  - Access control: Only professionals with linked clients can view (403 for others)
  - Frontend: "📦 View Archived Notes" button in client detail view
  - data-testid attributes added for testing
- ✅ **Daily PDF Header Date Format Fix** (completed Jan 12, 2026)
  - Fixed date format inconsistency in Daily PDF exports
  - Changed from "January 08, 2026" to "2026-01-08" for consistency with CSV exports
  - Affects both: Header line ("Period: Daily · 2026-01-08") and body ("Date: 2026-01-08")
  - Backend fix at line 10925 of server.py: `strftime("%Y-%m-%d")` instead of `strftime("%B %d, %Y")`
  - Matches Weekly/Monthly/Yearly PDF format which already used YYYY-MM-DD
- ✅ **Switch Professional & Disconnect Flow** (completed Jan 15, 2026)
  - **Automatic Switch Professional Flow:**
    - Client enters new invite code → automatically switches to new professional
    - Previous professional moved to "Past Clients" list (read-only access retained)
    - No approval required - switch is immediate
    - API: POST `/api/client/connect-with-code` (handles both initial connect and automatic switch)
  - **Client Disconnect Flow (approval required):**
    - Client requests disconnect via POST `/api/client/disconnect`
    - Sets `connection_status = "disconnect_requested"`
    - Professional must approve/decline (no instant disconnect for client)
    - Client remains connected until approved
    - APIs: POST `/api/professional/clients/{id}/disconnect/approve|decline`
  - **Professional Disconnect Flow (immediate, no undo):**
    - Professional can disconnect immediately via POST `/api/professional/clients/{id}/disconnect`
    - No undo window - disconnect is permanent
    - Client moved to "Past Clients" list (read-only access retained)
  - **Data Model:** New `professional_client_links` collection tracks connection history
    - `client_user_id`, `professional_user_id`, `status` (active/past), `connected_at`, `ended_at`, `ended_reason`
  - **Professional Dashboard:** Shows "Active Clients" and collapsible "Past Clients" sections
  - **Historical Access:** After disconnect, professional keeps read-only access to data created during connection period
- ✅ **Unified Personal UI for Connection Management** (completed Jan 15, 2026)
  - **Coach/Professional Section in Profile:** Single location for all connection management
    - NOT connected: Shows "Not connected" status + "Connect with Invite Code" button
    - Connected: Shows "Connected to {name}" status + "Switch Professional" + "Disconnect" buttons
  - **Removed ConnectedClientBanner:** No more banner in main app layout for connected users
  - **Unified Layout:** Personal users see identical layout/screens regardless of connection status
  - **Connection management only in Profile:** Connect modal, switch flow, and disconnect all accessed from Profile page
- ✅ **CRITICAL FIX: Connection is Data-Sharing Only** (completed Jan 15, 2026)
  - **Removed ALL connection-based UI restrictions:**
    - Removed lock icons (🔒) that appeared when connected to professional
    - Removed "CONNECTED" badge from header navigation
    - Removed ConnectedClientPaywallModal entirely
    - Removed separate "restricted" navigation for connected users
  - **UI is now IDENTICAL for connected and non-connected users:**
    - Same navigation: AI Plans, Today, Favorites, Reports ▾
    - Same Dashboard: Quick Food Lookup, Auto-Generate Meals (no locks)
    - Same access to all features based on SUBSCRIPTION PLAN only
  - **Connection status shown ONLY in Profile > Coach/Professional section**
  - **RULE: Invite code = data-sharing ONLY, does NOT affect UI/access**
  - **Access controlled ONLY by user subscription plan (Free/Pro/Advanced)**
- ✅ **Professional Trial Onboarding** (completed Jan 15, 2026)
  - **New flag:** `pro_trial_onboarding_completed` (boolean, default: false for new professionals)
  - **Redirect logic:** After professional signup/login:
    - If `role === 'professional' && trial_active && !trial_expired && !pro_trial_onboarding_completed`
    - → Redirect to `/professional/trial-onboarding`
    - → Cannot access Professional Dashboard until onboarding completed
  - **Trial Onboarding Screen:**
    - Title: "🎉 2 Months Free Trial — Full Professional Access"
    - Benefits: Unlimited clients, notes, reports, exports, insights, 60-day access
    - Warning: "After your trial ends: Dashboard becomes read-only until upgrade"
    - Checkbox: "I understand that after 2 months I will need to upgrade..." (REQUIRED)
    - Primary button: "🚀 Start Free Trial" (requires checkbox - NO BYPASS)
  - **Button Actions:**
    - Start Free Trial: Set `pro_trial_onboarding_completed = true` → redirect to Professional Dashboard
  - **API:** POST `/api/professional/complete-trial-onboarding`
  - **Existing professionals:** Auto-completed onboarding (migration applied)
  - **No changes to:** trial duration (60 days), personal users, connected clients, demo mode
- ✅ **Professional Trial Expiry Email Reminders** (completed Jan 15, 2026)
  - **Feature-flagged:** Safe, no external dependencies, respects env guards
  - **Config (env vars, default OFF):**
    - `TRIAL_REMINDERS_ENABLED=false` (must be "true" to run)
    - `TRIAL_REMINDER_EMAILS_TO=log_only` ("real" or "log_only")
    - `TRIAL_REMINDER_FROM=Metrya <no-reply@metrya.app>`
    - `TRIAL_REMINDER_BASE_URL=https://app.metrya.com`
  - **Reminder days:** 7, 3, 1 days before trial expiry
  - **Idempotency:** Stored in MongoDB `trial_reminder_logs` collection with unique index
  - **Structured logging:** `[TRIAL_REMINDER] user_id=... days_left=... mode=... email=...`
  - **DEV endpoints (debug/dev mode only):**
    - `POST /api/dev/run-trial-reminders` - Trigger reminder check manually
    - `GET /api/dev/trial-reminder-status` - Check feature config and recent logs
  - **Safe when disabled:** Does nothing if `TRIAL_REMINDERS_ENABLED=false`
  - **Safe in log_only mode:** Logs but does not send emails
  - **Email content:** Professional HTML emails with urgency-based colors and CTA

## How to Use Invite Codes

**For Professionals:**
1. Go to "👥 Clients" in the navigation
2. Click "+ Create New Code" to generate a new invite code
3. Share the code with your clients
4. View linked clients and their nutrition data in the dashboard

**For Clients:**
1. During signup, enter the invite code in the "Invite Code (optional)" field
2. Once registered, your account is linked to the professional
3. Continue using the app normally - the professional can view your data

## Known Issues / Tech Debt

### P0 - Critical
- Monolithic `App.js` - needs to be broken into smaller components
- Monolithic `server.py` - needs to be modularized into FastAPI routers

### P1 - High Priority
- Inefficient "Consistency Summary" calculation (makes 7 API calls, should be 1)
- Forgot Password email is mocked (logs to console, needs Resend integration)
- Duplicate micronutrient components should be refactored into single reusable component

### P2 - Medium Priority
- CSS hot reload/caching issues in development
- Connect real Stripe keys for production

### P3 - Low Priority
- AI Daily Analysis endpoint exists but not integrated in frontend

## Mocked Features
- Reset Password Email (logs to console)
- Stripe Payments (uses demo mode)

## Test Accounts
- Professional User: `testpro@test.com` / `Test123456`
- Client User: `testclient@test.com` / `Test123456`
- Free User: `nonpro@test.com` / `Test123456`
- Pro User: `logotest@test.com` / `Test123456`
