-- ============================================================================
-- NUTRIPILOT ROW LEVEL SECURITY POLICIES
-- Minimum safe policies for all tables
-- ============================================================================

-- ============================================================================
-- ENABLE RLS ON ALL TABLES
-- ============================================================================
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.foods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.diary_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.favorites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.weights ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.water_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.professional_invite_codes ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- USERS TABLE POLICIES
-- ============================================================================

-- Users can read their own profile
CREATE POLICY users_select_own ON public.users
    FOR SELECT USING (auth.uid() = id);

-- Professionals can read their linked clients
CREATE POLICY users_select_clients ON public.users
    FOR SELECT USING (linked_professional_id = auth.uid());

-- Users can update their own profile
CREATE POLICY users_update_own ON public.users
    FOR UPDATE USING (auth.uid() = id);

-- Users can insert their own profile (on signup)
CREATE POLICY users_insert_own ON public.users
    FOR INSERT WITH CHECK (auth.uid() = id);

-- ============================================================================
-- FOODS TABLE POLICIES
-- ============================================================================

-- Everyone can read public/global foods
CREATE POLICY foods_select_public ON public.foods
    FOR SELECT USING (is_public = TRUE OR created_by IS NULL);

-- Users can read their own private foods
CREATE POLICY foods_select_own ON public.foods
    FOR SELECT USING (created_by = auth.uid());

-- Users can insert their own foods
CREATE POLICY foods_insert_own ON public.foods
    FOR INSERT WITH CHECK (created_by = auth.uid());

-- Users can update their own foods
CREATE POLICY foods_update_own ON public.foods
    FOR UPDATE USING (created_by = auth.uid());

-- Users can delete their own foods
CREATE POLICY foods_delete_own ON public.foods
    FOR DELETE USING (created_by = auth.uid());

-- ============================================================================
-- DIARY_ENTRIES TABLE POLICIES
-- ============================================================================

-- Users can read their own diary entries
CREATE POLICY diary_select_own ON public.diary_entries
    FOR SELECT USING (user_id = auth.uid());

-- Professionals can read their clients' diary entries (export access)
CREATE POLICY diary_select_clients ON public.diary_entries
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM public.users 
            WHERE id = diary_entries.user_id 
            AND linked_professional_id = auth.uid()
        )
    );

-- Users can insert their own diary entries
CREATE POLICY diary_insert_own ON public.diary_entries
    FOR INSERT WITH CHECK (user_id = auth.uid());

-- Users can update their own diary entries
CREATE POLICY diary_update_own ON public.diary_entries
    FOR UPDATE USING (user_id = auth.uid());

-- Users can delete their own diary entries
CREATE POLICY diary_delete_own ON public.diary_entries
    FOR DELETE USING (user_id = auth.uid());

-- ============================================================================
-- FAVORITES TABLE POLICIES
-- ============================================================================

-- Users can read their own favorites
CREATE POLICY favorites_select_own ON public.favorites
    FOR SELECT USING (user_id = auth.uid());

-- Users can insert their own favorites
CREATE POLICY favorites_insert_own ON public.favorites
    FOR INSERT WITH CHECK (user_id = auth.uid());

-- Users can update their own favorites
CREATE POLICY favorites_update_own ON public.favorites
    FOR UPDATE USING (user_id = auth.uid());

-- Users can delete their own favorites
CREATE POLICY favorites_delete_own ON public.favorites
    FOR DELETE USING (user_id = auth.uid());

-- ============================================================================
-- WEIGHTS TABLE POLICIES
-- ============================================================================

-- Users can read their own weight records
CREATE POLICY weights_select_own ON public.weights
    FOR SELECT USING (user_id = auth.uid());

-- Professionals can read their clients' weight records (export access)
CREATE POLICY weights_select_clients ON public.weights
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM public.users 
            WHERE id = weights.user_id 
            AND linked_professional_id = auth.uid()
        )
    );

-- Users can insert their own weight records
CREATE POLICY weights_insert_own ON public.weights
    FOR INSERT WITH CHECK (user_id = auth.uid());

-- Users can update their own weight records
CREATE POLICY weights_update_own ON public.weights
    FOR UPDATE USING (user_id = auth.uid());

-- Users can delete their own weight records
CREATE POLICY weights_delete_own ON public.weights
    FOR DELETE USING (user_id = auth.uid());

-- ============================================================================
-- WATER_LOGS TABLE POLICIES
-- ============================================================================

-- Users can read their own water logs
CREATE POLICY water_logs_select_own ON public.water_logs
    FOR SELECT USING (user_id = auth.uid());

-- Professionals can read their clients' water logs (export access)
CREATE POLICY water_logs_select_clients ON public.water_logs
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM public.users 
            WHERE id = water_logs.user_id 
            AND linked_professional_id = auth.uid()
        )
    );

-- Users can insert their own water logs
CREATE POLICY water_logs_insert_own ON public.water_logs
    FOR INSERT WITH CHECK (user_id = auth.uid());

-- Users can update their own water logs
CREATE POLICY water_logs_update_own ON public.water_logs
    FOR UPDATE USING (user_id = auth.uid());

-- Users can delete their own water logs
CREATE POLICY water_logs_delete_own ON public.water_logs
    FOR DELETE USING (user_id = auth.uid());

-- ============================================================================
-- PROFESSIONAL_INVITE_CODES TABLE POLICIES
-- ============================================================================

-- Professionals can read their own invite codes
CREATE POLICY invite_codes_select_own ON public.professional_invite_codes
    FOR SELECT USING (professional_id = auth.uid());

-- Anyone can validate an available code (for signup) - read only unused, unexpired codes
CREATE POLICY invite_codes_validate ON public.professional_invite_codes
    FOR SELECT USING (
        used_at IS NULL 
        AND expires_at > NOW()
    );

-- Professionals can insert their own invite codes
CREATE POLICY invite_codes_insert_own ON public.professional_invite_codes
    FOR INSERT WITH CHECK (professional_id = auth.uid());

-- Professionals can update their own invite codes
CREATE POLICY invite_codes_update_own ON public.professional_invite_codes
    FOR UPDATE USING (professional_id = auth.uid());

-- Professionals can delete their own invite codes
CREATE POLICY invite_codes_delete_own ON public.professional_invite_codes
    FOR DELETE USING (professional_id = auth.uid());
