# Monthly Reports Feature Test

## Feature: Monthly Reports (Pro-only)

### Backend Tests:
1. GET /api/reports/monthly/history - Returns generated and available months
2. GET /api/reports/monthly?month=YYYY-MM - Generates/returns snapshot
3. Non-Pro users get 403 for all report endpoints
4. Snapshot is stored permanently and returned on subsequent requests (not regenerated)

### Frontend Tests:
1. Pro users see "Reports" tab in navigation
2. Non-Pro users do NOT see "Reports" tab
3. History list shows generated reports and available months
4. Report view displays all 7 sections in order:
   - Overview
   - Consistency
   - Weight & Goal Progress
   - Macro Balance
   - Micronutrient Summary
   - Pattern Detection
   - Actionable Recommendations
5. Mobile view works properly

### Test Credentials:
- Pro User: logotest@test.com / Test123456
- Non-Pro User: nonpro@test.com / Test123456

### Report Schema:
- snapshot_id, user_id, month (YYYY-MM), generated_at
- overview, consistency, weight_progress, macro_balance, micro_summary, patterns, recommendations
