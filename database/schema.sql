-- ============================================================================
-- NUTRIPILOT DATABASE SCHEMA (PostgreSQL / Supabase)
-- v5 - Final
-- ============================================================================

-- ============================================================================
-- EXTENSIONS
-- ============================================================================
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- ============================================================================
-- HELPER: Auto-update updated_at timestamp
-- ============================================================================
CREATE OR REPLACE FUNCTION public.update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at := NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- USERS TABLE
-- ============================================================================
CREATE TABLE public.users (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    name VARCHAR(255),
    
    role VARCHAR(20) DEFAULT 'user' CHECK (role IN ('user', 'professional')),
    plan VARCHAR(20) DEFAULT 'free' CHECK (plan IN ('free', 'pro', 'advanced')),
    stripe_customer_id VARCHAR(255),
    stripe_subscription_id VARCHAR(255),
    
    age INTEGER CHECK (age >= 1 AND age <= 120),
    height_cm DECIMAL(5,2) CHECK (height_cm > 0),
    weight_kg DECIMAL(5,2) CHECK (weight_kg > 0),
    gender VARCHAR(10) CHECK (gender IN ('male', 'female', 'other')),
    activity_level VARCHAR(20) CHECK (activity_level IN ('sedentary', 'light', 'moderate', 'active', 'very_active')),
    goal VARCHAR(20) CHECK (goal IN ('lose', 'maintain', 'gain')),
    
    target_calories INTEGER,
    target_protein DECIMAL(5,1),
    target_carbs DECIMAL(5,1),
    target_fats DECIMAL(5,1),
    
    unit_system VARCHAR(10) DEFAULT 'metric' CHECK (unit_system IN ('metric', 'us')),
    allergies TEXT[],
    
    quick_lookup_count INTEGER DEFAULT 0,
    quick_lookup_reset_at TIMESTAMPTZ,
    quick_add_count INTEGER DEFAULT 0,
    quick_add_reset_at TIMESTAMPTZ,
    
    professional_name VARCHAR(255),
    clinic_name VARCHAR(255),
    linked_professional_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    last_login_at TIMESTAMPTZ
);

CREATE INDEX idx_users_role ON public.users(role) WHERE role = 'professional';
CREATE INDEX idx_users_linked_professional ON public.users(linked_professional_id) WHERE linked_professional_id IS NOT NULL;
CREATE INDEX idx_users_plan ON public.users(plan);

CREATE TRIGGER trg_users_updated_at
    BEFORE UPDATE ON public.users
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

-- ============================================================================
-- FOODS TABLE
-- ============================================================================
CREATE TABLE public.foods (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL,
    brand VARCHAR(255),
    barcode VARCHAR(50),
    
    calories DECIMAL(7,2) NOT NULL CHECK (calories >= 0),
    protein DECIMAL(6,2) DEFAULT 0 CHECK (protein >= 0),
    carbs DECIMAL(6,2) DEFAULT 0 CHECK (carbs >= 0),
    fats DECIMAL(6,2) DEFAULT 0 CHECK (fats >= 0),
    fiber DECIMAL(6,2) DEFAULT 0 CHECK (fiber >= 0),
    
    sodium DECIMAL(8,2),
    potassium DECIMAL(8,2),
    calcium DECIMAL(8,2),
    iron DECIMAL(6,2),
    magnesium DECIMAL(8,2),
    vitamin_c DECIMAL(6,2),
    vitamin_d DECIMAL(6,2),
    vitamin_b12 DECIMAL(6,3),
    
    allergens TEXT[],
    source VARCHAR(20) DEFAULT 'user_custom' CHECK (source IN ('global', 'seeded', 'usda', 'open_food_facts', 'user_custom')),
    verified BOOLEAN DEFAULT FALSE,
    created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    is_public BOOLEAN DEFAULT TRUE,
    
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_foods_name_trgm ON public.foods USING gin (name gin_trgm_ops);
CREATE INDEX idx_foods_name_lower ON public.foods ((lower(name)));
CREATE INDEX idx_foods_barcode ON public.foods(barcode) WHERE barcode IS NOT NULL;
CREATE INDEX idx_foods_created_by ON public.foods(created_by) WHERE created_by IS NOT NULL;

CREATE UNIQUE INDEX idx_foods_barcode_global ON public.foods(barcode) 
    WHERE barcode IS NOT NULL AND barcode != '' AND created_by IS NULL;
CREATE UNIQUE INDEX idx_foods_barcode_user ON public.foods(created_by, barcode) 
    WHERE barcode IS NOT NULL AND barcode != '' AND created_by IS NOT NULL;

CREATE TRIGGER trg_foods_updated_at
    BEFORE UPDATE ON public.foods
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

-- ============================================================================
-- DIARY_ENTRIES TABLE
-- ============================================================================
CREATE TABLE public.diary_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    entry_date DATE NOT NULL,
    meal_type VARCHAR(20) NOT NULL CHECK (meal_type IN ('breakfast', 'lunch', 'dinner', 'snack')),
    food_id UUID REFERENCES public.foods(id) ON DELETE SET NULL,
    custom_food_name VARCHAR(255),
    grams DECIMAL(7,2) NOT NULL CHECK (grams > 0),
    calories DECIMAL(7,2) NOT NULL,
    protein DECIMAL(6,2) DEFAULT 0,
    carbs DECIMAL(6,2) DEFAULT 0,
    fats DECIMAL(6,2) DEFAULT 0,
    fiber DECIMAL(6,2) DEFAULT 0,
    source VARCHAR(30) DEFAULT 'manual' CHECK (source IN ('manual', 'quick_lookup', 'barcode', 'favorite')),
    client_request_id UUID,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_diary_user_date ON public.diary_entries(user_id, entry_date DESC);
CREATE INDEX idx_diary_user_date_meal ON public.diary_entries(user_id, entry_date, meal_type);
CREATE UNIQUE INDEX idx_diary_idempotency ON public.diary_entries(user_id, client_request_id) 
    WHERE client_request_id IS NOT NULL;

CREATE TRIGGER trg_diary_entries_updated_at
    BEFORE UPDATE ON public.diary_entries
    FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

-- ============================================================================
-- FAVORITES TABLE
-- ============================================================================
CREATE TABLE public.favorites (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    food_id UUID REFERENCES public.foods(id) ON DELETE CASCADE,
    custom_food_name VARCHAR(255),
    custom_calories DECIMAL(7,2),
    custom_protein DECIMAL(6,2),
    custom_carbs DECIMAL(6,2),
    custom_fats DECIMAL(6,2),
    default_grams DECIMAL(7,2) DEFAULT 100,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    
    CONSTRAINT favorites_type_check CHECK (
        (food_id IS NOT NULL AND custom_food_name IS NULL) OR
        (food_id IS NULL AND custom_food_name IS NOT NULL)
    )
);

CREATE INDEX idx_favorites_user ON public.favorites(user_id);
CREATE UNIQUE INDEX idx_favorites_user_food ON public.favorites(user_id, food_id) 
    WHERE food_id IS NOT NULL;
CREATE UNIQUE INDEX idx_favorites_user_custom ON public.favorites(user_id, custom_food_name) 
    WHERE custom_food_name IS NOT NULL;

-- ============================================================================
-- WEIGHTS TABLE
-- ============================================================================
CREATE TABLE public.weights (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    weight_kg DECIMAL(5,2) NOT NULL CHECK (weight_kg > 0),
    body_fat_pct DECIMAL(4,1) CHECK (body_fat_pct >= 0 AND body_fat_pct <= 100),
    recorded_date DATE NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    
    CONSTRAINT weights_user_date_unique UNIQUE (user_id, recorded_date)
);

CREATE INDEX idx_weights_user_date ON public.weights(user_id, recorded_date DESC);

-- ============================================================================
-- WATER_LOGS TABLE
-- ============================================================================
CREATE TABLE public.water_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    entry_date DATE NOT NULL,
    amount_ml INTEGER NOT NULL CHECK (amount_ml > 0),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_water_logs_user_date ON public.water_logs(user_id, entry_date DESC);
CREATE INDEX idx_water_logs_user_date_created ON public.water_logs(user_id, entry_date, created_at DESC);

-- ============================================================================
-- PROFESSIONAL_INVITE_CODES TABLE
-- ============================================================================
CREATE TABLE public.professional_invite_codes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    professional_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    code VARCHAR(20) NOT NULL,
    used_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    
    CONSTRAINT invite_codes_code_unique UNIQUE (code)
);

CREATE INDEX idx_invite_codes_professional ON public.professional_invite_codes(professional_id);
CREATE INDEX idx_invite_codes_professional_recent ON public.professional_invite_codes(professional_id, created_at DESC);
CREATE INDEX idx_invite_codes_code_available ON public.professional_invite_codes(code) WHERE used_at IS NULL;
CREATE INDEX idx_invite_codes_active ON public.professional_invite_codes(professional_id, expires_at) WHERE used_at IS NULL;

CREATE OR REPLACE FUNCTION public.set_invite_code_expiry()
RETURNS TRIGGER AS $$
BEGIN
    NEW.expires_at := NEW.created_at + INTERVAL '24 hours';
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_set_invite_code_expiry
    BEFORE INSERT ON public.professional_invite_codes
    FOR EACH ROW EXECUTE FUNCTION public.set_invite_code_expiry();
