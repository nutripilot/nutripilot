from fastapi import FastAPI, HTTPException, Depends, status, Request, Query
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, EmailStr, Field
from typing import Optional, List, Dict, Any
from datetime import datetime, timedelta, timezone
from motor.motor_asyncio import AsyncIOMotorClient
from passlib.context import CryptContext
from jose import JWTError, jwt
from bson import ObjectId
import os
from dotenv import load_dotenv
import uuid
import asyncio
import json
import logging
import resend
import stripe
import hashlib
import secrets
import re
import io
import csv
from disposable_email_domains import blocklist as disposable_domains
from emergentintegrations.payments.stripe.checkout import StripeCheckout, CheckoutSessionResponse, CheckoutStatusResponse, CheckoutSessionRequest
import httpx

# PDF generation
from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import inch
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, KeepTogether
from reportlab.lib.enums import TA_CENTER, TA_LEFT, TA_RIGHT

# Rate limiting
from slowapi import Limiter
from slowapi.util import get_remote_address
from slowapi.errors import RateLimitExceeded

# Infra utilities (safe imports - work even without DB/Redis)
from cache_utils import (
    init_redis, close_redis,
    get_cached_food_query, set_cached_food_query,
    get_pdf_idempotency, set_pdf_idempotency,
    get_cached_pdf, set_cached_pdf,
    acquire_pdf_lock, release_pdf_lock, make_pdf_lock_key,
    force_clear_pdf_lock, get_active_pdf_locks
)
from rate_limit_utils import check_pdf_rate_limit, check_csv_rate_limit

# Monitoring (safe imports - disabled if DSN not set)
from sentry_config import init_sentry, set_user_context, capture_error
from audit_log import (
    log_auth_signup, log_auth_login, log_diary_entry,
    log_quick_lookup, log_limit_blocked, log_export,
    log_professional_invite, log_client_link
)

load_dotenv()

# Initialize Sentry (safe - disabled if DSN not set)
init_sentry()

# Configure logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

# DEBUG MODE - enabled when DEBUG=true or ENV != production
DEBUG_MODE = os.environ.get("DEBUG", "").lower() in ("true", "1", "yes") or os.environ.get("ENV", "development") != "production"
ENV_NAME = os.environ.get("ENV", "development").lower()

# ==================== DEMO MODE CONFIGURATION (HARDENED) ====================
# DEMO_MODE: Must be explicitly set to "true" to enable demo features
# DEMO_EMAILS: Comma-separated list of whitelisted email addresses
# SECURITY: Demo only works in dev/staging, never in production
DEMO_MODE_RAW = os.environ.get("DEMO_MODE", "").lower() in ("true", "1", "yes")
DEMO_EMAILS_RAW = os.environ.get("DEMO_EMAILS", "")
DEMO_WHITELISTED_EMAILS = set(email.strip().lower() for email in DEMO_EMAILS_RAW.split(",") if email.strip())

# In-memory demo session storage with TTL (24 hours max)
# Structure: { user_id: { "enabled": True, "expires_at": datetime, "activated_at": datetime } }
demo_sessions: Dict[str, Dict[str, Any]] = {}
DEMO_SESSION_TTL_HOURS = 24

# Rate limiting for demo toggles (anti-abuse)
# Structure: { user_id: [timestamp1, timestamp2, ...] }
demo_rate_limits: Dict[str, List[datetime]] = {}
DEMO_RATE_LIMIT_MAX = 3  # Max attempts per hour
DEMO_RATE_LIMIT_WINDOW_HOURS = 1

def is_demo_enabled_env() -> bool:
    """SECURITY: Check if demo mode is enabled in current environment.
    
    Returns True ONLY if:
    - DEMO_MODE == "true" in environment
    - AND (DEBUG == "true" OR ENV in {"development", "staging"})
    
    This prevents demo from ever being enabled in production.
    """
    if not DEMO_MODE_RAW:
        return False
    # Must also be in debug mode OR non-production environment
    allowed_envs = {"development", "staging", "dev", "test"}
    return DEBUG_MODE or ENV_NAME in allowed_envs

def is_demo_whitelisted(email: str) -> bool:
    """Check if email is whitelisted for demo access.
    
    SECURITY: Returns False if demo env is disabled.
    """
    if not is_demo_enabled_env():
        return False
    return email.lower() in DEMO_WHITELISTED_EMAILS

# ==================== TRIAL REMINDER CONFIGURATION ====================
# Feature flags for professional trial expiry reminders
# TRIAL_REMINDERS_ENABLED: Must be "true" to run reminder checks (default: false)
# TRIAL_REMINDER_EMAILS_TO: "real" to send emails, "log_only" to only log (default: log_only)
# TRIAL_REMINDER_FROM: Sender email for reminders
# TRIAL_REMINDER_BASE_URL: Base URL for CTA links

TRIAL_REMINDERS_ENABLED = os.environ.get("TRIAL_REMINDERS_ENABLED", "").lower() in ("true", "1", "yes")
TRIAL_REMINDER_EMAILS_TO = os.environ.get("TRIAL_REMINDER_EMAILS_TO", "log_only").lower()
TRIAL_REMINDER_FROM = os.environ.get("TRIAL_REMINDER_FROM", "Metrya <no-reply@metrya.app>")
TRIAL_REMINDER_BASE_URL = os.environ.get("TRIAL_REMINDER_BASE_URL", "https://app.metrya.com")

def is_trial_reminders_enabled() -> bool:
    """Check if trial reminders feature is enabled."""
    return TRIAL_REMINDERS_ENABLED

def should_send_real_emails() -> bool:
    """Check if real emails should be sent (vs log-only mode)."""
    return TRIAL_REMINDER_EMAILS_TO == "real"

def check_demo_rate_limit(user_id: str) -> bool:
    """Check if user has exceeded demo toggle rate limit.
    
    Returns True if allowed, False if rate limited.
    Max 3 enable attempts per hour.
    """
    now = datetime.now(timezone.utc)
    window_start = now - timedelta(hours=DEMO_RATE_LIMIT_WINDOW_HOURS)
    
    # Get user's attempts and filter to window
    attempts = demo_rate_limits.get(user_id, [])
    recent_attempts = [t for t in attempts if t > window_start]
    
    # Update stored attempts
    demo_rate_limits[user_id] = recent_attempts
    
    return len(recent_attempts) < DEMO_RATE_LIMIT_MAX

def record_demo_attempt(user_id: str):
    """Record a demo enable attempt for rate limiting."""
    now = datetime.now(timezone.utc)
    if user_id not in demo_rate_limits:
        demo_rate_limits[user_id] = []
    demo_rate_limits[user_id].append(now)

def get_demo_session(user_id: str) -> Optional[Dict]:
    """Get active demo session for user, None if expired or not exists.
    
    SECURITY: Returns None if demo env is disabled.
    """
    if not is_demo_enabled_env():
        return None
    session = demo_sessions.get(user_id)
    if not session:
        return None
    if datetime.now(timezone.utc) > session.get("expires_at", datetime.min.replace(tzinfo=timezone.utc)):
        # Expired - clean up
        del demo_sessions[user_id]
        return None
    return session

def is_demo_active(user_id: str) -> bool:
    """Check if user has active demo session.
    
    SECURITY: Returns False if demo env is disabled.
    """
    if not is_demo_enabled_env():
        return False
    session = get_demo_session(user_id)
    return session is not None and session.get("enabled", False)

# Rate limiter for export endpoints
limiter = Limiter(key_func=get_remote_address)

app = FastAPI(title="Nutripilot API")
app.state.limiter = limiter

# Import and add custom middleware
from middleware import RequestLoggingMiddleware, RateLimitMiddleware

# Add middleware (order matters - logging should be outermost)
app.add_middleware(RequestLoggingMiddleware)
app.add_middleware(RateLimitMiddleware)

# Rate limit exception handler
@app.exception_handler(RateLimitExceeded)
async def rate_limit_handler(request: Request, exc: RateLimitExceeded):
    return JSONResponse(
        status_code=429,
        content={"detail": "Too many requests. Please try again later."}
    )

FRONTEND_URL = os.environ.get("FRONTEND_URL", "https://nutripilot.net")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        FRONTEND_URL,
        "https://nutritrack-upgrade.preview.emergentagent.com",
        "https://nutripilot.net",
        "https://www.nutripilot.net",
        "http://localhost:3000",  # Allow local development
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# Pork filter - global list of banned keywords
PORK_KEYWORDS = [
    "pork", "bacon", "ham", "prosciutto", "salami", "pepperoni", 
    "pancetta", "lard", "chorizo", "sausage", "hot dog", "hog", 
    "gammon", "ribs", "cutlet", "pork chop", "pulled pork", 
    "pork belly", "pork loin", "tenderloin", "spare rib"
]

def contains_pork(text: str) -> bool:
    """Check if text contains any pork-related keywords"""
    if not text:
        return False
    text_lower = text.lower()
    return any(keyword in text_lower for keyword in PORK_KEYWORDS)

PORK_ERROR_MESSAGE = "This app does not support pork products. Please choose another protein source (chicken, turkey, beef, fish, eggs, etc.)."

# MongoDB setup
MONGO_URL = os.environ.get('MONGO_URL')
client = AsyncIOMotorClient(MONGO_URL)
db = client.nutripilot

# Security
pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
JWT_SECRET = os.environ.get('JWT_SECRET')
JWT_ALGORITHM = "HS256"
JWT_EXPIRATION_HOURS = 168  # 7 days

security = HTTPBearer()

# LLM Integration
from emergentintegrations.llm.chat import LlmChat, UserMessage

EMERGENT_LLM_KEY = os.environ.get('EMERGENT_LLM_KEY')

# Stripe Integration
STRIPE_API_KEY = os.environ.get('STRIPE_API_KEY')
STRIPE_WEBHOOK_SECRET = os.environ.get('STRIPE_WEBHOOK_SECRET')
stripe.api_key = STRIPE_API_KEY

# Subscription Plans (Server-side pricing)
SUBSCRIPTION_PLANS = {
    "pro_monthly": {
        "name": "Pro Monthly",
        "price": 9.99,
        "currency": "usd",
        "interval": "month",
        "features": ["ai_meal_plans", "auto_generate_meals", "weekly_view", "favorites", "barcode_scanner"]
    }
}

# Email Configuration
RESEND_API_KEY = os.environ.get('RESEND_API_KEY')
SENDER_EMAIL = os.environ.get('EMAIL_FROM', os.environ.get('SENDER_EMAIL', 'Nutripilot <onboarding@resend.dev>'))
APP_URL = os.environ.get('APP_URL', 'http://localhost:3000')
resend.api_key = RESEND_API_KEY

# Email Verification Configuration
# Set to False for development (allows login without verification)
# Set to True for production (requires email verification before login)
REQUIRE_EMAIL_VERIFICATION = os.environ.get('REQUIRE_EMAIL_VERIFICATION', 'false').lower() == 'true'

# Log configuration on startup
logger.info("=== Environment Configuration ===")
logger.info(f"MONGO_URL: {'Set' if MONGO_URL else 'NOT SET'}")
logger.info(f"JWT_SECRET: {'Set' if JWT_SECRET else 'NOT SET'}")
logger.info(f"RESEND_API_KEY: {'Set' if RESEND_API_KEY else 'NOT SET'}")
logger.info(f"EMAIL_FROM: {SENDER_EMAIL}")
logger.info(f"APP_URL: {APP_URL}")
logger.info(f"STRIPE_API_KEY: {'Set' if STRIPE_API_KEY else 'NOT SET'}")
logger.info(f"REQUIRE_EMAIL_VERIFICATION: {REQUIRE_EMAIL_VERIFICATION}")
logger.info("==================================")


# ==================== TIMESTAMP HELPERS ====================
def ensure_utc_timestamp(ts_str: str) -> str:
    """Ensure timestamp string has UTC indicator (Z suffix) for proper JS parsing.
    
    Timestamps without timezone info are ambiguous - JS may treat them as local time.
    This ensures all timestamps are properly marked as UTC.
    """
    if not ts_str:
        return ts_str
    # If already has timezone indicator, return as-is
    if ts_str.endswith('Z') or '+' in ts_str[-6:]:
        return ts_str
    # Add Z suffix to indicate UTC
    return ts_str + 'Z'


def normalize_entry_timestamps(entry: dict) -> dict:
    """Normalize all timestamp fields in a diary entry to have UTC indicator."""
    if not entry:
        return entry
    # Fields that contain timestamps
    timestamp_fields = ['created_at', 'updated_at', 'logged_at']
    for field in timestamp_fields:
        if field in entry and entry[field]:
            entry[field] = ensure_utc_timestamp(str(entry[field]))
    return entry


# ==================== ALLERGEN MAPPING ====================
# Supported allergens: gluten, lactose, nuts, eggs, soy, fish
# This is a static mapping for common foods - if food not in map, allergens = []

ALLERGEN_MAPPING = {
    # Gluten-containing foods
    "white bread": ["gluten"],
    "whole wheat bread": ["gluten"],
    "bread": ["gluten"],
    "oats (dry)": ["gluten"],
    "oats": ["gluten"],
    "whole wheat pasta (dry)": ["gluten"],
    "whole wheat pasta (cooked)": ["gluten"],
    "pasta": ["gluten"],
    "wheat": ["gluten"],
    "barley": ["gluten"],
    "rye": ["gluten"],
    "cereal": ["gluten"],
    "crackers": ["gluten"],
    "cookies": ["gluten", "eggs"],
    "cake": ["gluten", "eggs", "lactose"],
    "pizza": ["gluten", "lactose"],
    "pancakes": ["gluten", "eggs", "lactose"],
    "waffles": ["gluten", "eggs", "lactose"],
    
    # Lactose/Dairy-containing foods
    "milk (whole)": ["lactose"],
    "milk (skim)": ["lactose"],
    "milk": ["lactose"],
    "greek yogurt (plain, non-fat)": ["lactose"],
    "greek yogurt": ["lactose"],
    "yogurt": ["lactose"],
    "cottage cheese (low-fat)": ["lactose"],
    "cottage cheese": ["lactose"],
    "cheddar cheese": ["lactose"],
    "mozzarella (part-skim)": ["lactose"],
    "mozzarella": ["lactose"],
    "cheese": ["lactose"],
    "butter": ["lactose"],
    "cream": ["lactose"],
    "ice cream": ["lactose"],
    "whey protein": ["lactose"],
    "protein powder (whey)": ["lactose"],
    
    # Nuts
    "almonds": ["nuts"],
    "walnuts": ["nuts"],
    "peanuts": ["nuts"],
    "peanut butter": ["nuts"],
    "cashews": ["nuts"],
    "hazelnuts": ["nuts"],
    "pistachios": ["nuts"],
    "macadamia": ["nuts"],
    "pecans": ["nuts"],
    "mixed nuts": ["nuts"],
    "almond butter": ["nuts"],
    "almond milk": ["nuts"],
    
    # Eggs
    "eggs (whole, cooked)": ["eggs"],
    "eggs": ["eggs"],
    "egg whites": ["eggs"],
    "egg yolk": ["eggs"],
    "omelette": ["eggs"],
    "scrambled eggs": ["eggs"],
    "fried egg": ["eggs"],
    "boiled egg": ["eggs"],
    "mayonnaise": ["eggs"],
    
    # Soy
    "tofu (firm)": ["soy"],
    "tofu": ["soy"],
    "soy milk": ["soy"],
    "soy sauce": ["soy"],
    "edamame": ["soy"],
    "tempeh": ["soy"],
    "miso": ["soy"],
    "soy protein": ["soy"],
    
    # Fish
    "salmon (cooked)": ["fish"],
    "salmon": ["fish"],
    "tuna (canned in water)": ["fish"],
    "tuna": ["fish"],
    "cod": ["fish"],
    "tilapia": ["fish"],
    "sardines": ["fish"],
    "mackerel": ["fish"],
    "trout": ["fish"],
    "halibut": ["fish"],
    "fish": ["fish"],
    
    # Shellfish (separate from fish)
    "shrimp": ["shellfish"],
    "crab": ["shellfish"],
    "lobster": ["shellfish"],
    "shellfish": ["shellfish"],
    "prawns": ["shellfish"],
    "oysters": ["shellfish"],
    "mussels": ["shellfish"],
    "clams": ["shellfish"],
    "scallops": ["shellfish"],
    
    # Sesame
    "tahini": ["sesame"],
    "sesame seeds": ["sesame"],
    "sesame oil": ["sesame"],
    "sesame": ["sesame"],
    "hummus": ["sesame"],
    
    # Mustard
    "mustard": ["mustard"],
    "mustard (prepared)": ["mustard"],
    "dijon mustard": ["mustard"],
    "dijon": ["mustard"],
    "honey mustard": ["mustard"],
    
    # Celery
    "celery": ["celery"],
    "celery (raw)": ["celery"],
    "celery salt": ["celery"],
    "celery seed": ["celery"],
    
    # Sulfites
    "wine": ["sulfites"],
    "wine red": ["sulfites"],
    "wine white": ["sulfites"],
    "raisins": ["sulfites"],
    "dried apricots": ["sulfites"],
    "dried fruit": ["sulfites"],
    "vinegar": ["sulfites"],
}

def get_food_allergens(food_name: str) -> List[str]:
    """Get allergens for a food item based on name matching.
    Returns empty list if no match found (no guessing).
    """
    if not food_name:
        return []
    
    # Normalize food name for matching
    normalized = food_name.lower().strip()
    
    # Direct match
    if normalized in ALLERGEN_MAPPING:
        return ALLERGEN_MAPPING[normalized]
    
    # Partial match - check if any key is contained in the food name
    for key, allergens in ALLERGEN_MAPPING.items():
        if key in normalized:
            return allergens
    
    # No match - return empty (no guessing)
    return []


# ============== WATER ESTIMATION FROM FOODS ==============
# Coefficients for estimating water content from food categories
WATER_COEFFICIENTS = {
    "fruits": 0.86,
    "vegetables": 0.92,
    "dairy": 0.88,
    "meat_fish": 0.65,
    "grains": 0.35,
    "nuts_seeds": 0.05,
    "oils": 0.00,
    "unknown": 0.50
}

# Keywords for food category detection (case-insensitive)
WATER_CATEGORY_KEYWORDS = {
    "fruits": ["apple", "banana", "orange", "berries", "berry", "grape", "pear", "peach", "kiwi", "mango", "pineapple", "watermelon", "melon", "strawberry", "blueberry", "raspberry", "cherry", "plum", "apricot", "papaya", "cantaloupe"],
    "vegetables": ["lettuce", "tomato", "cucumber", "carrot", "broccoli", "spinach", "pepper", "onion", "celery", "zucchini", "squash", "cabbage", "kale", "asparagus", "cauliflower", "eggplant", "mushroom", "radish", "corn", "peas", "beans", "potato", "sweet potato"],
    "dairy": ["milk", "yogurt", "yoghurt", "kefir", "cream", "cottage cheese"],
    "meat_fish": ["chicken", "beef", "pork", "turkey", "lamb", "tuna", "salmon", "fish", "shrimp", "cod", "tilapia", "steak", "bacon", "ham", "sausage"],
    "grains": ["rice", "pasta", "bread", "oats", "oatmeal", "cereal", "quinoa", "barley", "wheat", "tortilla", "bagel", "muffin", "cracker", "noodle"],
    "nuts_seeds": ["nuts", "almond", "walnut", "peanut", "sesame", "seeds", "cashew", "pistachio", "pecan", "hazelnut", "sunflower", "chia", "flax"],
    "oils": ["oil", "olive oil", "butter", "margarine", "lard", "shortening"]
}

def get_food_water_category(food_name: str) -> str:
    """Determine food category for water estimation based on name keywords."""
    if not food_name:
        return "unknown"
    
    normalized = food_name.lower().strip()
    
    for category, keywords in WATER_CATEGORY_KEYWORDS.items():
        for keyword in keywords:
            if keyword in normalized:
                return category
    
    return "unknown"

def compute_estimated_food_water_ml(entries: list) -> int:
    """
    Compute estimated water content from food entries.
    
    Args:
        entries: List of diary entries with 'grams' and 'food_name'/'custom_food_name' fields
    
    Returns:
        Integer ml of estimated water from foods (rounded)
    """
    total_water_ml = 0.0
    
    for entry in entries:
        try:
            # Get grams - skip if not available
            grams = entry.get("grams")
            if not grams or grams <= 0:
                continue
            
            # Get food name
            food_name = entry.get("custom_food_name") or entry.get("food_name") or entry.get("name") or ""
            
            # Determine category and coefficient
            category = get_food_water_category(food_name)
            coefficient = WATER_COEFFICIENTS.get(category, 0.50)
            
            # Calculate water content (grams of water ≈ ml)
            water_ml = grams * coefficient
            total_water_ml += water_ml
            
        except (TypeError, ValueError):
            # Skip problematic entries
            continue
    
    return round(total_water_ml)


# Unit conversion helpers for consistent metric/imperial display
class UnitConverter:
    """Single source of truth for unit conversions across app and exports."""
    
    # Conversion factors
    G_TO_OZ = 1 / 28.349523125
    OZ_TO_G = 28.349523125
    ML_TO_FL_OZ = 1 / 29.5735295625
    FL_OZ_TO_ML = 29.5735295625
    KG_TO_LB = 2.20462262
    LB_TO_KG = 1 / 2.20462262
    
    @staticmethod
    def format_liquid(ml: float, units_system: str = "metric") -> dict:
        """Format liquid amount based on unit system."""
        if not ml or ml <= 0:
            return {"value": 0, "unit": "fl oz" if units_system == "imperial" else "ml"}
        
        if units_system == "imperial":
            fl_oz = ml * UnitConverter.ML_TO_FL_OZ
            return {"value": round(fl_oz, 1), "unit": "fl oz"}
        else:
            # Metric: show L for >= 1000ml
            if ml >= 1000:
                return {"value": round(ml / 1000, 1), "unit": "L"}
            return {"value": round(ml), "unit": "ml"}
    
    @staticmethod
    def format_food_amount(grams: float, units_system: str = "metric") -> dict:
        """Format food amount based on unit system."""
        if not grams or grams <= 0:
            return {"value": 0, "unit": "oz" if units_system == "imperial" else "g"}
        
        if units_system == "imperial":
            oz = grams * UnitConverter.G_TO_OZ
            if oz >= 16:  # Use pounds for larger amounts
                lb = grams / 453.59237
                return {"value": round(lb, 2), "unit": "lb"}
            return {"value": round(oz, 1), "unit": "oz"}
        else:
            return {"value": round(grams), "unit": "g"}
    
    @staticmethod
    def format_body_weight(kg: float, units_system: str = "metric") -> dict:
        """Format body weight based on unit system."""
        if not kg or kg <= 0:
            return {"value": 0, "unit": "lb" if units_system == "imperial" else "kg"}
        
        if units_system == "imperial":
            lb = kg * UnitConverter.KG_TO_LB
            return {"value": round(lb, 1), "unit": "lb"}
        else:
            return {"value": round(kg, 1), "unit": "kg"}
    
    @staticmethod
    def display_liquid(ml: float, units_system: str = "metric") -> str:
        """Format liquid with unit as string."""
        fmt = UnitConverter.format_liquid(ml, units_system)
        return f"{fmt['value']} {fmt['unit']}"
    
    @staticmethod
    def display_food(grams: float, units_system: str = "metric") -> str:
        """Format food amount with unit as string."""
        fmt = UnitConverter.format_food_amount(grams, units_system)
        return f"{fmt['value']} {fmt['unit']}"
    
    @staticmethod
    def display_weight(kg: float, units_system: str = "metric") -> str:
        """Format body weight with unit as string."""
        fmt = UnitConverter.format_body_weight(kg, units_system)
        return f"{fmt['value']} {fmt['unit']}"
    
    @staticmethod
    def get_liquid_unit(units_system: str = "metric") -> str:
        """Get the liquid unit label."""
        return "fl oz" if units_system == "imperial" else "ml"
    
    @staticmethod
    def get_food_unit(units_system: str = "metric") -> str:
        """Get the food amount unit label."""
        return "oz" if units_system == "imperial" else "g"
    
    @staticmethod
    def get_weight_unit(units_system: str = "metric") -> str:
        """Get the body weight unit label."""
        return "lb" if units_system == "imperial" else "kg"
    
    @staticmethod
    def convert_liquid_value(ml: float, units_system: str = "metric") -> float:
        """Convert ml to display value (fl oz for imperial)."""
        if units_system == "imperial":
            return round(ml * UnitConverter.ML_TO_FL_OZ, 1) if ml else 0
        return round(ml) if ml else 0


class UserRegister(BaseModel):
    email: EmailStr
    password: str
    name: Optional[str] = None
    invite_code: Optional[str] = None  # Optional invite code to link client to professional
    account_type: Optional[str] = "personal"  # "personal" or "professional"

class UserLogin(BaseModel):
    email: EmailStr
    password: str

class UserProfile(BaseModel):
    weight: float = Field(..., ge=35, le=300, description="Weight must be between 35 and 300 kg")
    height: float = Field(..., ge=120, le=230, description="Height must be between 120 and 230 cm")
    age: int = Field(..., ge=13, le=100, description="Age must be between 13 and 100")
    gender: str  # male/female/other
    goal: str  # lose/maintain/gain
    activity_level: str  # sedentary/light/moderate/active/very_active
    diet_type: str  # regular/high_protein/low_carb/vegetarian/vegan
    foods_to_avoid: List[str] = []
    allergens: List[str] = []
    cuisine_preferences: List[str] = []
    daily_protein_target: Optional[float] = None  # grams
    daily_carb_target: Optional[float] = None  # grams
    daily_fat_target: Optional[float] = None  # grams
    daily_fiber_target: Optional[float] = None  # grams
    daily_sugar_target: Optional[int] = None  # grams (integer, default 50g)
    units_system: str = "metric"  # "metric" | "imperial" - user display preference
    water_goal_ml: Optional[float] = None  # ml (stored in metric), null = use default calculation

# Professional Targets Model
class MicroTargets(BaseModel):
    calcium_mg: Optional[float] = 1000  # RDA adult default
    potassium_mg: Optional[float] = 4700
    sodium_mg: Optional[float] = 2300
    magnesium_mg: Optional[float] = 420
    iron_mg: Optional[float] = 18
    vitamin_c_mg: Optional[float] = 90
    vitamin_d_mcg: Optional[float] = 20
    vitamin_b12_mcg: Optional[float] = 2.4

class MacroTargets(BaseModel):
    calories_kcal: Optional[float] = None  # Uses profile calorie_target if null
    protein_g: Optional[float] = None  # Uses profile daily_protein_target if null
    carbs_g: Optional[float] = None  # Uses profile daily_carb_target if null
    fat_g: Optional[float] = None  # Uses profile daily_fat_target if null
    fiber_g: Optional[float] = None  # Uses profile daily_fiber_target if null
    sugar_g: Optional[float] = None  # Default: 50g (independent limit, not derived from carbs)

class TargetsSettings(BaseModel):
    targets_enabled: bool = False
    macro_targets: MacroTargets = MacroTargets()
    micro_targets_profile: str = "standard_adult"  # For future extension
    micro_targets: MicroTargets = MicroTargets()

class MealPlanRequest(BaseModel):
    date: str  # YYYY-MM-DD

class DailyNoteCreate(BaseModel):
    date: str  # YYYY-MM-DD
    note_text: str = Field(..., max_length=200, description="Daily note text (max 200 chars)")
    regenerate: bool = False

class NutritionistNoteCreate(BaseModel):
    date: str  # YYYY-MM-DD
    note_text: str = Field(..., max_length=300, description="Nutritionist note text (max 300 chars)")

class ShareLinkToggle(BaseModel):
    enabled: bool

class SwapMealRequest(BaseModel):
    meal_plan_id: str
    meal_type: str  # breakfast/lunch/dinner/snack

class FavoriteMealRequest(BaseModel):
    meal_plan_id: str
    meal_type: str

class FavoriteFoodCreate(BaseModel):
    food_name: str
    default_grams: float = 100
    calories_per_100g: float
    protein_per_100g: float
    carbs_per_100g: float
    fats_per_100g: float
    source: str = "manual"  # database/llm_estimate/openfoodfacts/manual

# New Models for Phase 2: Food Tracking
class FoodItem(BaseModel):
    name: str
    brand: Optional[str] = None
    calories_per_100g: float
    protein_per_100g: float
    carbs_per_100g: float
    fats_per_100g: float
    fiber_per_100g: Optional[float] = 0
    sugar_per_100g: Optional[float] = 0

class MealEntryCreate(BaseModel):
    date: str  # YYYY-MM-DD
    meal_type: str  # breakfast/lunch/dinner/snack
    food_id: Optional[str] = None
    custom_food_name: Optional[str] = None
    grams: float
    calories: float
    protein: float
    carbs: float
    fats: float
    fiber: Optional[float] = None
    sugar: Optional[float] = None  # g - NULL if not tracked
    # Micronutrients (optional - skip if not available)
    sodium: Optional[float] = None  # mg
    potassium: Optional[float] = None  # mg
    calcium: Optional[float] = None  # mg
    iron: Optional[float] = None  # mg
    magnesium: Optional[float] = None  # mg
    vitamin_c: Optional[float] = None  # mg
    vitamin_d: Optional[float] = None  # mcg
    vitamin_b12: Optional[float] = None  # mcg
    source: Optional[str] = "manual"  # database/llm_estimate/manual
    client_request_id: Optional[str] = None  # Client-generated UUID v4 for idempotency
    idempotency_key: Optional[str] = None  # Alias for client_request_id (backward compat)
    client_ts: Optional[str] = None  # ISO timestamp from client for fallback dedupe

class MealEntryUpdate(BaseModel):
    grams: Optional[float] = None
    meal_type: Optional[str] = None

class WeightEntryCreate(BaseModel):
    date: str  # YYYY-MM-DD
    weight_kg: float

class BodyFatCreate(BaseModel):
    value_percent: float = Field(..., ge=1, le=70, description="Body fat percentage (1-70%)")
    source: str = Field(..., description="DEXA, InBody, Caliper, or Estimate")
    measured_at: str  # YYYY-MM-DD

class WaterIntakeCreate(BaseModel):
    amount_ml: int = Field(..., ge=0, le=10000, description="Water intake in ml")
    date: str  # YYYY-MM-DD

class WaterGoalUpdate(BaseModel):
    water_goal_ml: Optional[int] = Field(None, ge=500, le=10000, description="Water goal in ml, null to use default")

class AddAIMealToDiary(BaseModel):
    meal_plan_id: str
    meal_type: str
    date: str  # YYYY-MM-DD

class FoodQueryRequest(BaseModel):
    query: str  # Natural language query like "120g banana"


class BarcodeRequest(BaseModel):
    barcode: str

class AddGeneratedMealsToDiary(BaseModel):
    date: str  # YYYY-MM-DD
    meals: List[Dict]  # List of generated meals to add

class CreateCheckoutRequest(BaseModel):
    plan_id: str
    origin_url: str

class CheckoutStatusRequest(BaseModel):
    session_id: str


# ==================== UTILITIES ====================

def convert_objectid_to_str(item: Any) -> Any:
    """Recursively convert ObjectId to str in a dict/list."""
    if isinstance(item, dict):
        return {key: convert_objectid_to_str(value) for key, value in item.items()}
    elif isinstance(item, list):
        return [convert_objectid_to_str(element) for element in item]
    elif isinstance(item, ObjectId):
        return str(item)
    else:
        return item

# ==================== UNIT CONVERSION HELPERS ====================
# All conversions to/from metric base units (kg, g, ml)

def kg_to_lb(kg: float) -> float:
    """Convert kilograms to pounds"""
    return kg * 2.20462262

def lb_to_kg(lb: float) -> float:
    """Convert pounds to kilograms"""
    return lb / 2.20462262

def g_to_oz(g: float) -> float:
    """Convert grams to ounces"""
    return g / 28.349523125

def oz_to_g(oz: float) -> float:
    """Convert ounces to grams"""
    return oz * 28.349523125

def g_to_lb_food(g: float) -> float:
    """Convert grams to pounds (food)"""
    return g / 453.59237

def lb_food_to_g(lb: float) -> float:
    """Convert pounds (food) to grams"""
    return lb * 453.59237

def ml_to_fl_oz(ml: float) -> float:
    """Convert milliliters to US fluid ounces"""
    return ml / 29.5735295625

def fl_oz_to_ml(fl_oz: float) -> float:
    """Convert US fluid ounces to milliliters"""
    return fl_oz * 29.5735295625

def parse_imperial_to_metric(value: float, unit: str) -> tuple:
    """
    Parse imperial units and convert to metric base units.
    Returns (metric_value, metric_unit)
    """
    unit_lower = unit.lower().strip()
    
    # Weight conversions
    if unit_lower in ['oz', 'ounce', 'ounces']:
        return (oz_to_g(value), 'g')
    elif unit_lower in ['lb', 'lbs', 'pound', 'pounds']:
        return (lb_food_to_g(value), 'g')
    
    # Volume conversions
    elif unit_lower in ['fl oz', 'floz', 'fl_oz', 'fluid oz', 'fluid ounce', 'fluid ounces']:
        return (fl_oz_to_ml(value), 'ml')
    
    # Already metric
    elif unit_lower in ['g', 'gram', 'grams']:
        return (value, 'g')
    elif unit_lower in ['kg', 'kilogram', 'kilograms']:
        return (value * 1000, 'g')
    elif unit_lower in ['ml', 'milliliter', 'milliliters']:
        return (value, 'ml')
    elif unit_lower in ['l', 'liter', 'liters', 'litre', 'litres']:
        return (value * 1000, 'ml')
    
    # Default: assume grams
    return (value, 'g')

def hash_password(password: str) -> str:
    return pwd_context.hash(password)

def verify_password(plain_password: str, hashed_password: str) -> bool:
    return pwd_context.verify(plain_password, hashed_password)

def create_access_token(data: dict) -> str:
    to_encode = data.copy()
    expire = datetime.utcnow() + timedelta(hours=JWT_EXPIRATION_HOURS)
    to_encode.update({"exp": expire})
    return jwt.encode(to_encode, JWT_SECRET, algorithm=JWT_ALGORITHM)

async def send_email_async(recipient_email: str, subject: str, html_content: str):
    """Send email using Resend API (non-blocking)"""
    params = {
        "from": SENDER_EMAIL,
        "to": [recipient_email],
        "subject": subject,
        "html": html_content
    }
    
    try:
        # Run sync SDK in thread to keep FastAPI non-blocking
        email = await asyncio.to_thread(resend.Emails.send, params)
        logger.info(f"Email sent to {recipient_email} - ID: {email.get('id')}")
        return {"status": "success", "email_id": email.get("id")}
    except Exception as e:
        logger.error(f"Failed to send email to {recipient_email}: {str(e)}")
        return {"status": "error", "error": str(e)}

def get_welcome_email_html(user_name: str) -> str:
    """Generate welcome email HTML"""
    return f"""
    <html>
    <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background: #0F3D5E; color: white; padding: 20px; text-align: center; border-radius: 8px 8px 0 0;">
            <h1 style="margin: 0;">Welcome to Nutripilot!</h1>
        </div>
        
        <div style="padding: 30px; background: #f9f9f9; border-radius: 0 0 8px 8px;">
            <p>Hi {user_name},</p>
            
            <p>Thanks for joining Nutripilot! We're excited to help you achieve your nutrition goals.</p>
            
            <h3 style="color: #0F3D5E; margin-top: 25px;">What You Can Do (Free):</h3>
            <ul style="line-height: 1.8;">
                <li>Track your daily food intake with our diary</li>
                <li>Monitor calories and macros</li>
                <li>Log your weight progress</li>
            </ul>
            
            <h3 style="color: #0F3D5E; margin-top: 25px;">Want More? Upgrade to Pro:</h3>
            <ul style="line-height: 1.8;">
                <li><strong>AI-Powered Meal Plans</strong> - Personalized nutrition tailored to your goals</li>
                <li><strong>Auto-Generate Smart Meals</strong> - Fill remaining calories intelligently</li>
                <li><strong>Weekly Statistics</strong> - Track trends and progress over time</li>
                <li><strong>Barcode Scanner</strong> - Quick food logging</li>
                <li><strong>Favorites System</strong> - Save and reuse your go-to meals</li>
            </ul>
            
            <div style="text-align: center; margin-top: 30px;">
                <p style="margin-bottom: 15px;">Ready to supercharge your nutrition journey?</p>
                <a href="#" style="display: inline-block; background: #0F3D5E; color: white; padding: 12px 30px; text-decoration: none; border-radius: 5px; font-weight: bold;">Upgrade to Pro - $9.99/month</a>
            </div>
            
            <p style="margin-top: 30px; color: #666; font-size: 14px;">Questions? Just reply to this email - we're here to help!</p>
        </div>
    </body>
    </html>
    """

def get_pro_activation_email_html(user_name: str) -> str:
    """Generate Pro activation email HTML"""
    return f"""
    <html>
    <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background: #0F3D5E; color: white; padding: 20px; text-align: center; border-radius: 8px 8px 0 0;">
            <h1 style="margin: 0;">🎉 Welcome to Pro!</h1>
        </div>
        
        <div style="padding: 30px; background: #f9f9f9; border-radius: 0 0 8px 8px;">
            <p>Hi {user_name},</p>
            
            <p><strong>Your payment was successful!</strong> Your Pro membership is now active.</p>
            
            <h3 style="color: #0F3D5E; margin-top: 25px;">You Now Have Access To:</h3>
            <ul style="line-height: 1.8;">
                <li>✓ <strong>AI-Powered Meal Plans</strong> - Get personalized nutrition plans</li>
                <li>✓ <strong>Auto-Generate Smart Meals</strong> - Hit your macros effortlessly</li>
                <li>✓ <strong>Weekly Statistics</strong> - Visualize your progress</li>
                <li>✓ <strong>Barcode Scanner</strong> - Log food in seconds</li>
                <li>✓ <strong>Favorites System</strong> - Quick access to your meals</li>
            </ul>
            
            <div style="background: #E8F2F7; padding: 20px; border-radius: 8px; margin: 25px 0;">
                <p style="margin: 0; font-size: 14px; color: #0F3D5E;"><strong>💡 Pro Tip:</strong> Start by generating your first AI meal plan in the "AI Plans" tab!</p>
            </div>
            
            <p>Thanks for upgrading and supporting Nutripilot. We're committed to helping you achieve your nutrition goals!</p>
            
            <p style="margin-top: 30px; color: #666; font-size: 14px;">Questions about your subscription? Reply to this email anytime.</p>
        </div>
    </body>
    </html>
    """

def get_checkout_reminder_email_html(user_name: str) -> str:
    """Generate checkout reminder email HTML"""
    return f"""
    <html>
    <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background: #0F3D5E; color: white; padding: 20px; text-align: center; border-radius: 8px 8px 0 0;">
            <h1 style="margin: 0;">Don't Miss Out on Pro Features</h1>
        </div>
        
        <div style="padding: 30px; background: #f9f9f9; border-radius: 0 0 8px 8px;">
            <p>Hi {user_name},</p>
            
            <p>We noticed you started the upgrade process but didn't complete it. No worries - we're here when you're ready!</p>
            
            <h3 style="color: #0F3D5E; margin-top: 25px;">Here's What You're Missing:</h3>
            <ul style="line-height: 1.8;">
                <li><strong>AI Meal Plans</strong> - Stop guessing, let AI create perfect meal plans</li>
                <li><strong>Smart Meal Generation</strong> - Auto-fill your remaining calories</li>
                <li><strong>Weekly Insights</strong> - See your trends and make better decisions</li>
            </ul>
            
            <div style="background: #E8F2F7; padding: 20px; border-radius: 8px; margin: 25px 0; text-align: center;">
                <p style="margin: 0 0 15px 0; font-size: 18px; color: #0F3D5E;"><strong>Just $9.99/month</strong></p>
                <a href="#" style="display: inline-block; background: #0F3D5E; color: white; padding: 12px 30px; text-decoration: none; border-radius: 5px; font-weight: bold;">Complete Your Upgrade</a>
            </div>
            
            <p>Still have questions? Hit reply and we'll help you decide if Pro is right for you.</p>
            
            <p style="margin-top: 30px; color: #666; font-size: 14px;">You can upgrade anytime from your Nutripilot dashboard.</p>
        </div>
    </body>
    </html>
    """

def get_trial_reminder_email_html(user_name: str, days_left: int, trial_end_date: str, cta_url: str) -> str:
    """Generate trial reminder email HTML for professional users."""
    
    # Different urgency messaging based on days left
    if days_left == 7:
        header_color = "#047857"  # Green - still time
        header_emoji = "📅"
        urgency_text = "You have one week left"
        urgency_note = "Now is a great time to review your clients' progress and ensure everything is set up for continued access."
    elif days_left == 3:
        header_color = "#d97706"  # Amber - getting close
        header_emoji = "⏰"
        urgency_text = "Only 3 days remaining"
        urgency_note = "Don't lose access to your client data and professional features. Upgrade now to continue seamlessly."
    else:  # 1 day
        header_color = "#dc2626"  # Red - urgent
        header_emoji = "🔔"
        urgency_text = "Your trial ends tomorrow"
        urgency_note = "After tomorrow, your dashboard will become read-only. Upgrade today to maintain full access to all professional features."
    
    return f"""
    <html>
    <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background: {header_color}; color: white; padding: 20px; text-align: center; border-radius: 8px 8px 0 0;">
            <h1 style="margin: 0;">{header_emoji} {days_left} Day{'s' if days_left != 1 else ''} Left in Your Trial</h1>
        </div>
        
        <div style="padding: 30px; background: #f9f9f9; border-radius: 0 0 8px 8px;">
            <p>Hi {user_name},</p>
            
            <p><strong>{urgency_text}</strong> in your Metrya Professional free trial.</p>
            
            <p>{urgency_note}</p>
            
            <div style="background: #fef3c7; border-left: 4px solid #d97706; padding: 15px; margin: 20px 0; border-radius: 0 8px 8px 0;">
                <p style="margin: 0; font-size: 14px;">
                    <strong>Trial ends:</strong> {trial_end_date}<br>
                    <strong>Days remaining:</strong> {days_left}
                </p>
            </div>
            
            <h3 style="color: {header_color}; margin-top: 25px;">What You'll Keep with Professional:</h3>
            <ul style="line-height: 1.8;">
                <li>Unlimited client management</li>
                <li>Daily & internal notes for each client</li>
                <li>PDF & CSV reports and exports</li>
                <li>Client insights and analytics</li>
                <li>Priority support</li>
            </ul>
            
            <div style="text-align: center; margin: 30px 0;">
                <a href="{cta_url}" style="display: inline-block; background: {header_color}; color: white; padding: 14px 35px; text-decoration: none; border-radius: 5px; font-weight: bold; font-size: 16px;">Upgrade to Professional</a>
            </div>
            
            <p style="color: #666; font-size: 14px; margin-top: 30px;">
                Need help? Simply reply to this email and our team will assist you.
            </p>
        </div>
        
        <div style="text-align: center; padding: 20px; color: #999; font-size: 12px;">
            <p>Metrya - Professional Nutrition Management</p>
        </div>
    </body>
    </html>
    """

def get_trial_reminder_subject(days_left: int) -> str:
    """Get email subject based on days remaining."""
    if days_left == 7:
        return "Your Metrya Professional trial ends in 7 days"
    elif days_left == 3:
        return "3 days left in your Metrya Professional trial"
    else:  # 1 day
        return "Last day of your Metrya Professional trial"

async def check_and_log_reminder_sent(user_id: str, days_left: int, trial_ends_at: str) -> bool:
    """Check if reminder was already sent for this user/days_left/trial_ends_at combination.
    
    Returns True if reminder was already sent (should skip), False if not sent yet.
    """
    try:
        existing = await db.trial_reminder_logs.find_one({
            "user_id": user_id,
            "days_left": days_left,
            "trial_ends_at": trial_ends_at
        })
        return existing is not None
    except Exception as e:
        logger.warning(f"[TRIAL_REMINDER] Error checking reminder log: {e}")
        return False  # Err on side of sending if check fails

async def record_reminder_sent(user_id: str, days_left: int, trial_ends_at: str, mode: str, email: str):
    """Record that a reminder was sent/logged for idempotency."""
    try:
        await db.trial_reminder_logs.insert_one({
            "user_id": user_id,
            "days_left": days_left,
            "trial_ends_at": trial_ends_at,
            "mode": mode,
            "email": email,
            "sent_at": datetime.now(timezone.utc).isoformat()
        })
    except Exception as e:
        # Duplicate key error is expected if already sent (race condition)
        if "duplicate key" not in str(e).lower():
            logger.warning(f"[TRIAL_REMINDER] Error recording reminder: {e}")

async def send_trial_reminder_email(user_email: str, user_name: str, days_left: int, trial_end_date: str) -> dict:
    """Send a trial reminder email using configured sender."""
    cta_url = f"{TRIAL_REMINDER_BASE_URL}/professional"
    subject = get_trial_reminder_subject(days_left)
    html_content = get_trial_reminder_email_html(user_name, days_left, trial_end_date, cta_url)
    
    params = {
        "from": TRIAL_REMINDER_FROM,
        "to": [user_email],
        "subject": subject,
        "html": html_content
    }
    
    try:
        email_result = await asyncio.to_thread(resend.Emails.send, params)
        logger.info(f"[TRIAL_REMINDER] Email sent to {user_email} - ID: {email_result.get('id')}")
        return {"status": "success", "email_id": email_result.get("id")}
    except Exception as e:
        logger.error(f"[TRIAL_REMINDER] Failed to send email to {user_email}: {str(e)}")
        return {"status": "error", "error": str(e)}

async def run_trial_reminders() -> dict:
    """Run trial reminder check for all professional users.
    
    This function:
    1. Finds all professional users with active trials
    2. Calculates days remaining for each
    3. Sends reminders at 7, 3, 1 days before expiry (once each)
    4. Respects feature flags and idempotency
    
    Returns summary of actions taken.
    
    Manual test steps:
    1. Create test professional with trial_ends_at = now + 7 days
    2. Run POST /api/dev/run-trial-reminders
    3. Expect: 7-day reminder logged
    4. Run again -> should NOT duplicate (idempotent)
    5. Set trial_ends_at = now + 3 days -> expect 3-day reminder
    6. Set TRIAL_REMINDER_EMAILS_TO=log_only -> verify no email call, only logs
    """
    
    summary = {
        "enabled": is_trial_reminders_enabled(),
        "mode": "real" if should_send_real_emails() else "log_only",
        "processed": 0,
        "reminders_sent": 0,
        "skipped_already_sent": 0,
        "skipped_no_email": 0,
        "errors": 0,
        "details": []
    }
    
    if not is_trial_reminders_enabled():
        logger.info("[TRIAL_REMINDER] Feature disabled - skipping all reminders")
        return summary
    
    now = datetime.now(timezone.utc)
    reminder_days = [7, 3, 1]
    
    try:
        # Find all professional users with active trials
        professionals = await db.users.find({
            "role": "professional",
            "trial_active": True,
            "trial_ends_at": {"$exists": True, "$ne": None}
        }).to_list(length=None)
        
        logger.info(f"[TRIAL_REMINDER] Found {len(professionals)} professionals with active trials")
        
        for user in professionals:
            summary["processed"] += 1
            user_id = user.get("user_id")
            user_email = user.get("email")
            user_name = user.get("name", "Professional")
            trial_ends_at = user.get("trial_ends_at")
            
            # Skip if no email
            if not user_email:
                logger.warning(f"[TRIAL_REMINDER] user_id={user_id} has no email - skipping")
                summary["skipped_no_email"] += 1
                continue
            
            # Calculate days left
            try:
                if isinstance(trial_ends_at, str):
                    ends_dt = datetime.fromisoformat(trial_ends_at.replace('Z', '+00:00'))
                else:
                    ends_dt = trial_ends_at
                
                delta = ends_dt - now
                days_left = int((delta.total_seconds() / 86400) + 0.9999)  # ceil
                
                # Only send for exact reminder days
                if days_left not in reminder_days:
                    continue
                
                # Check idempotency - skip if already sent
                already_sent = await check_and_log_reminder_sent(user_id, days_left, trial_ends_at)
                if already_sent:
                    logger.info(f"[TRIAL_REMINDER] user_id={user_id} days_left={days_left} already sent - skipping")
                    summary["skipped_already_sent"] += 1
                    continue
                
                # Format trial end date
                trial_end_date = ends_dt.strftime("%Y-%m-%d")
                mode = "real" if should_send_real_emails() else "log_only"
                
                # Log the reminder action
                logger.info(
                    f"[TRIAL_REMINDER] user_id={user_id} days_left={days_left} "
                    f"mode={mode} email={user_email} trial_ends_at={trial_ends_at}"
                )
                
                # Send email if mode is real
                if should_send_real_emails():
                    result = await send_trial_reminder_email(user_email, user_name, days_left, trial_end_date)
                    if result["status"] == "error":
                        summary["errors"] += 1
                        summary["details"].append({
                            "user_id": user_id,
                            "days_left": days_left,
                            "status": "error",
                            "error": result.get("error")
                        })
                        continue
                
                # Record that reminder was sent/logged
                await record_reminder_sent(user_id, days_left, trial_ends_at, mode, user_email)
                
                summary["reminders_sent"] += 1
                summary["details"].append({
                    "user_id": user_id,
                    "days_left": days_left,
                    "email": user_email[:3] + "***",  # Partial email for privacy
                    "mode": mode,
                    "status": "sent" if mode == "real" else "logged"
                })
                
            except Exception as e:
                logger.error(f"[TRIAL_REMINDER] Error processing user {user_id}: {e}")
                summary["errors"] += 1
                summary["details"].append({
                    "user_id": user_id,
                    "status": "error",
                    "error": str(e)
                })
    
    except Exception as e:
        logger.error(f"[TRIAL_REMINDER] Fatal error running reminders: {e}")
        summary["errors"] += 1
        summary["details"].append({"status": "fatal_error", "error": str(e)})
    
    logger.info(f"[TRIAL_REMINDER] Completed: {summary['reminders_sent']} sent, {summary['skipped_already_sent']} skipped (already sent), {summary['errors']} errors")
    return summary

def get_verification_email_html(user_name: str, verification_link: str) -> str:
    """Generate email verification HTML"""
    return f"""
    <html>
    <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background: #0F3D5E; color: white; padding: 20px; text-align: center; border-radius: 8px 8px 0 0;">
            <h1 style="margin: 0;">📧 Verify Your Email</h1>
        </div>
        
        <div style="padding: 30px; background: #f9f9f9; border-radius: 0 0 8px 8px;">
            <p>Hi {user_name},</p>
            
            <p>Thanks for signing up for Nutripilot! Please verify your email address to activate your account.</p>
            
            <div style="text-align: center; margin: 30px 0;">
                <a href="{verification_link}" style="display: inline-block; background: #0F3D5E; color: white; padding: 14px 35px; text-decoration: none; border-radius: 5px; font-weight: bold; font-size: 16px;">Verify Email Address</a>
            </div>
            
            <p style="color: #666; font-size: 14px;">This link will expire in 24 hours.</p>
            
            <p style="color: #666; font-size: 14px; margin-top: 20px;">If you didn't create an account, you can safely ignore this email.</p>
        </div>
    </body>
    </html>
    """

# Email validation helpers
def is_valid_email_format(email: str) -> bool:
    """Validate email format"""
    pattern = r'^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$'
    return re.match(pattern, email) is not None

def is_disposable_email(email: str) -> bool:
    """Check if email is from a disposable domain"""
    domain = email.split('@')[-1].lower()
    return domain in disposable_domains

def generate_verification_token() -> str:
    """Generate a secure random verification token"""
    return secrets.token_urlsafe(32)

def hash_token(token: str) -> str:
    """Hash a token for secure storage"""
    return hashlib.sha256(token.encode()).hexdigest()

# Rate limiting storage (in-memory for simplicity, use Redis in production)
rate_limit_store = {}

def check_rate_limit(identifier: str, max_attempts: int = 3, window_minutes: int = 60) -> bool:
    """Check if identifier has exceeded rate limit"""
    now = datetime.now(timezone.utc)
    if identifier not in rate_limit_store:
        rate_limit_store[identifier] = []
    
    # Clean old attempts
    rate_limit_store[identifier] = [
        timestamp for timestamp in rate_limit_store[identifier]
        if (now - timestamp).total_seconds() < window_minutes * 60
    ]
    
    if len(rate_limit_store[identifier]) >= max_attempts:
        return False
    
    rate_limit_store[identifier].append(now)
    return True

async def get_current_user(credentials: HTTPAuthorizationCredentials = Depends(security)):
    token = credentials.credentials
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        user_id: str = payload.get("sub")
        if user_id is None:
            raise HTTPException(status_code=401, detail="Invalid authentication credentials")
    except JWTError:
        raise HTTPException(status_code=401, detail="Invalid authentication credentials")
    
    user = await db.users.find_one({"user_id": user_id})
    if user is None:
        raise HTTPException(status_code=401, detail="User not found")
    return user

def calculate_bmr(weight: float, height: float, age: int, gender: str) -> float:
    """Calculate Basal Metabolic Rate using Mifflin-St Jeor Equation"""
    if gender.lower() == "male":
        bmr = 10 * weight + 6.25 * height - 5 * age + 5
    else:
        bmr = 10 * weight + 6.25 * height - 5 * age - 161
    return bmr

def calculate_bmi(weight_kg: float, height_cm: float) -> dict:
    """
    Calculate BMI (Body Mass Index) using metric units.
    Formula: BMI = weight_kg / (height_m ^ 2)
    
    Returns dict with:
    - value: BMI rounded to 1 decimal
    - category: WHO classification
    - category_key: machine-readable key
    """
    if not weight_kg or not height_cm or height_cm <= 0:
        return None
    
    height_m = height_cm / 100
    bmi_value = weight_kg / (height_m ** 2)
    bmi_rounded = round(bmi_value, 1)
    
    # WHO BMI categories
    if bmi_rounded < 18.5:
        category = "Underweight"
        category_key = "underweight"
    elif 18.5 <= bmi_rounded <= 24.9:
        category = "Normal"
        category_key = "normal"
    elif 25 <= bmi_rounded <= 29.9:
        category = "Overweight"
        category_key = "overweight"
    else:  # >= 30
        category = "Obesity"
        category_key = "obesity"
    
    return {
        "value": bmi_rounded,
        "category": category,
        "category_key": category_key
    }

def calculate_tdee(bmr: float, activity_level: str) -> float:
    """Calculate Total Daily Energy Expenditure
    
    Activity multipliers:
    - sedentary: Little or no exercise (1.2)
    - light: 1-3 days/week (1.375)
    - moderate: 3-5 days/week (1.55)
    - very: 6-7 days/week (1.725)
    - athlete: Hard training + physical job (1.9)
    """
    activity_multipliers = {
        "sedentary": 1.2,
        "light": 1.375,
        "moderate": 1.55,
        "very": 1.725,
        "athlete": 1.9,
        # Legacy mappings for backward compatibility
        "active": 1.725,
        "very_active": 1.9
    }
    return bmr * activity_multipliers.get(activity_level, 1.55)

def calculate_calorie_target(tdee: float, goal: str) -> int:
    """Calculate daily calorie target based on goal"""
    if goal == "lose":
        return int(tdee - 500)  # 500 calorie deficit
    elif goal == "gain":
        return int(tdee + 500)  # 500 calorie surplus
    else:  # maintain
        return int(tdee)

async def generate_meal_plan_with_ai(user_profile: dict, calorie_target: int, date: str) -> dict:
    """Generate meal plan using OpenAI GPT-4.1"""
    
    # Create system message
    system_message = f"""You are a professional nutritionist and meal planning expert. 
    Generate a detailed meal plan in JSON format with breakfast, lunch, dinner, and 2 snacks.
    Each meal should include: name, recipe instructions, calories, protein (g), carbs (g), fats (g), and ingredients for shopping list.
    
    IMPORTANT: DO NOT include any pork products (pork, bacon, ham, prosciutto, salami, pepperoni, pancetta, lard, chorizo, sausage, hot dog, hog, gammon, ribs, cutlet, pork chop, pulled pork, pork belly, pork loin, tenderloin, spare rib). Use alternative proteins like chicken, turkey, beef, fish, eggs, or plant-based options.
    
    User Profile:
    - Daily Calorie Target: {calorie_target} calories
    - Diet Type: {user_profile.get('diet_type', 'regular')}
    - Foods to Avoid: {', '.join(user_profile.get('foods_to_avoid', []))}
    - Allergens: {', '.join(user_profile.get('allergens', []))}
    - Cuisine Preferences: {', '.join(user_profile.get('cuisine_preferences', ['varied']))}
    - Goal: {user_profile.get('goal', 'maintain')}
    
    Return ONLY valid JSON with this exact structure:
    {{
      "breakfast": {{
        "name": "Meal name",
        "recipe": "Step by step cooking instructions",
        "calories": 400,
        "protein": 25,
        "carbs": 45,
        "fats": 15,
        "ingredients": ["ingredient 1", "ingredient 2"]
      }},
      "lunch": {{...}},
      "dinner": {{...}},
      "snack1": {{...}},
      "snack2": {{...}}
    }}
    
    Make sure total calories are within 50 calories of the target ({calorie_target}).
    """
    
    user_message = f"Generate a healthy meal plan for {date}. Make it delicious and varied."
    
    try:
        # Initialize LLM chat
        chat = LlmChat(
            api_key=EMERGENT_LLM_KEY,
            session_id=f"meal-plan-{uuid.uuid4()}",
            system_message=system_message
        ).with_model("openai", "gpt-4.1")
        
        # Send message
        response = await chat.send_message(UserMessage(text=user_message))
        
        # Parse JSON response
        import json
        response_text = response.strip()
        
        # Remove markdown code blocks if present
        if response_text.startswith("```json"):
            response_text = response_text[7:]
        if response_text.startswith("```"):
            response_text = response_text[3:]
        if response_text.endswith("```"):
            response_text = response_text[:-3]
        
        meal_plan = json.loads(response_text.strip())
        return meal_plan
        
    except Exception as e:
        print(f"Error generating meal plan: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to generate meal plan: {str(e)}")

async def swap_meal_with_ai(original_meal: dict, meal_type: str, user_profile: dict, calorie_target: int) -> dict:
    """Generate a replacement meal using AI"""
    
    target_calories = original_meal.get("calories", calorie_target // 4)
    
    system_message = f"""You are a professional nutritionist. Generate a single replacement meal in JSON format.
    
    IMPORTANT: DO NOT include any pork products (pork, bacon, ham, prosciutto, salami, pepperoni, pancetta, lard, chorizo, sausage, hot dog, hog, gammon, ribs, cutlet, pork chop, pulled pork, pork belly, pork loin, tenderloin, spare rib). Use alternative proteins like chicken, turkey, beef, fish, eggs, or plant-based options.
    
    Meal Type: {meal_type}
    Target Calories: {target_calories} (±50 calories)
    Diet Type: {user_profile.get('diet_type', 'regular')}
    Foods to Avoid: {', '.join(user_profile.get('foods_to_avoid', []))}
    Allergens: {', '.join(user_profile.get('allergens', []))}
    
    Return ONLY valid JSON with this exact structure:
    {{
      "name": "Meal name",
      "recipe": "Step by step cooking instructions",
      "calories": {target_calories},
      "protein": 25,
      "carbs": 45,
      "fats": 15,
      "ingredients": ["ingredient 1", "ingredient 2"]
    }}
    """
    
    user_message = f"Generate a different {meal_type} option that's not {original_meal.get('name', '')}."
    
    try:
        chat = LlmChat(
            api_key=EMERGENT_LLM_KEY,
            session_id=f"swap-meal-{uuid.uuid4()}",
            system_message=system_message
        ).with_model("openai", "gpt-4.1")
        
        response = await chat.send_message(UserMessage(text=user_message))
        
        import json
        response_text = response.strip()
        if response_text.startswith("```json"):
            response_text = response_text[7:]
        if response_text.startswith("```"):
            response_text = response_text[3:]
        if response_text.endswith("```"):
            response_text = response_text[:-3]
        
        new_meal = json.loads(response_text.strip())
        return new_meal
        
    except Exception as e:
        print(f"Error swapping meal: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to swap meal: {str(e)}")

# ==================== ROUTES ====================

@app.get("/api/health")
async def health_check():
    return {"status": "healthy", "service": "Nutripilot API"}

@app.post("/api/auth/register")
async def register(user_data: UserRegister, request: Request):
    logger.info(f"[REGISTER] Attempt for email: {user_data.email}")
    
    try:
        # Rate limiting for registration attempts
        if not check_rate_limit(f"register_{user_data.email}", max_attempts=3, window_minutes=60):
            logger.warning(f"[REGISTER] Rate limit exceeded for: {user_data.email}")
            raise HTTPException(
                status_code=429,
                detail="Too many registration attempts. Please try again later."
            )
        
        # Validate email format
        if not is_valid_email_format(user_data.email):
            logger.warning(f"[REGISTER] Invalid email format: {user_data.email}")
            raise HTTPException(status_code=400, detail="Invalid email format")
        
        # Block disposable emails
        if is_disposable_email(user_data.email):
            logger.warning(f"[REGISTER] Disposable email blocked: {user_data.email}")
            raise HTTPException(status_code=400, detail="Disposable email addresses are not allowed")
        
        # Validate invite code BEFORE creating user (if provided)
        professional_user_id = None
        invite_code_doc = None
        if user_data.invite_code:
            normalized_code = user_data.invite_code.strip().lower()
            logger.info(f"[REGISTER] Validating invite code: {normalized_code}")
            
            # Find the code
            invite_code_doc = await db.professional_invite_codes.find_one({
                "code": normalized_code,
                "is_active": True
            })
            
            if not invite_code_doc:
                logger.warning(f"[REGISTER] Invalid invite code: {normalized_code}")
                raise HTTPException(status_code=400, detail="Invalid invite code. Please check and try again.")
            
            # Check if code is already used (single-use enforcement)
            if invite_code_doc.get("used_at") or invite_code_doc.get("used_by_user_id"):
                logger.warning(f"[REGISTER] Invite code already used: {normalized_code}")
                raise HTTPException(status_code=400, detail="Invite code already used.")
            
            # Check if code is expired
            if invite_code_doc.get("expires_at"):
                try:
                    expires_at = datetime.fromisoformat(invite_code_doc["expires_at"].replace('Z', '+00:00'))
                    if datetime.now(timezone.utc) > expires_at:
                        logger.warning(f"[REGISTER] Invite code expired: {normalized_code}")
                        raise HTTPException(status_code=400, detail="Invite code has expired. Please request a new code.")
                except ValueError:
                    pass  # If date parsing fails, allow the code
            
            professional_user_id = invite_code_doc.get("professional_user_id")
            logger.info(f"[REGISTER] Valid unused invite code found, professional_user_id: {professional_user_id}")
        
        # Check if user exists
        existing_user = await db.users.find_one({"email": user_data.email})
        if existing_user:
            logger.warning(f"[REGISTER] Email already exists: {user_data.email}")
            raise HTTPException(status_code=400, detail="Email already registered")
        
        # Generate verification token
        verification_token = generate_verification_token()
        token_hash = hash_token(verification_token)
        token_expires = datetime.now(timezone.utc) + timedelta(hours=24)
        
        # Build verification link
        verification_link = f"{APP_URL}/verify-email?token={verification_token}&email={user_data.email}"
        
        # CRITICAL: Send verification email BEFORE creating user
        # This ensures we don't create accounts if email service is down
        logger.info(f"[REGISTER] Sending verification email to: {user_data.email}")
        email_result = await send_email_async(
            recipient_email=user_data.email,
            subject="Verify Your Email - Nutripilot",
            html_content=get_verification_email_html(user_data.name, verification_link)
        )
        
        # Check if email was sent successfully
        if email_result.get("status") != "success":
            error_msg = email_result.get("error", "Unknown error")
            logger.error(f"[REGISTER] Email sending failed for {user_data.email}: {error_msg}")
            raise HTTPException(
                status_code=503,
                detail="Unable to send verification email. Please try again later or contact support."
            )
        
        logger.info(f"[REGISTER] Email sent successfully to {user_data.email}, email_id: {email_result.get('email_id')}")
        
        # Create user AFTER successful email send
        user_id = str(uuid.uuid4())
        now = datetime.now(timezone.utc)
        
        # Determine role based on account_type
        role = "professional" if user_data.account_type == "professional" else "user"
        
        # Professional 60-day free trial
        trial_ends_at = (now + timedelta(days=60)).isoformat() if role == "professional" else None
        
        user = {
            "user_id": user_id,
            "email": user_data.email,
            "password": hash_password(user_data.password),
            "name": user_data.name,
            "email_verified": False,
            "verification_token_hash": token_hash,
            "verification_token_expires": token_expires.isoformat(),
            "profile_completed": False,
            "created_at": now.isoformat(),
            "professional_user_id": professional_user_id,  # Link to professional (nullable)
            "role": role,  # "user" or "professional"
            # Professional trial: 60 days free access
            "trial_active": True if role == "professional" else None,
            "trial_ends_at": trial_ends_at,
            # Professional trial onboarding: must acknowledge trial before accessing dashboard
            "pro_trial_onboarding_completed": False if role == "professional" else None
        }
        
        await db.users.insert_one(user)
        logger.info(f"[REGISTER] User created: {user_id} / {user_data.email} / role={role}" + (f" / trial_ends={trial_ends_at}" if trial_ends_at else ""))
        
        # Audit log: user signup
        log_auth_signup(user_id=user_id, role=role, plan="free")
        
        # Mark invite code as used (atomic update with condition to prevent race)
        if professional_user_id and invite_code_doc:
            normalized_code = user_data.invite_code.strip().lower()
            # Atomic update: only mark as used if not already used
            update_result = await db.professional_invite_codes.update_one(
                {
                    "code": normalized_code,
                    "used_at": {"$exists": False}  # Only if not already used
                },
                {
                    "$set": {
                        "used_at": datetime.now(timezone.utc).isoformat(),
                        "used_by_user_id": user_id
                    }
                }
            )
            
            if update_result.modified_count == 0:
                # Race condition: code was used by someone else, rollback user creation
                await db.users.delete_one({"user_id": user_id})
                logger.warning(f"[REGISTER] Race condition - invite code used by another user: {normalized_code}")
                raise HTTPException(status_code=400, detail="Invite code already used.")
            
            logger.info(f"[REGISTER] Invite code marked as used: {normalized_code} by {user_id}")
            
            # Also create link in separate collection for backwards compatibility
            link = {
                "client_user_id": user_id,
                "professional_user_id": professional_user_id,
                "linked_at": datetime.now(timezone.utc).isoformat(),
                "source": "invite_code"
            }
            await db.client_professional_links.insert_one(link)
            logger.info(f"[REGISTER] Client-professional link created: {user_id} -> {professional_user_id}")
            
            # Audit log: invite code used and client linked
            log_professional_invite(
                action="use",
                professional_id=professional_user_id,
                client_id=user_id,
                code=normalized_code
            )
            log_client_link(professional_id=professional_user_id, client_id=user_id)
        
        logger.info(f"[REGISTER] Success for: {user_data.email}")
        
        return {
            "message": "Registration successful! A verification email has been sent to your email address. Please check your inbox and click the verification link to activate your account.",
            "email": user_data.email
        }
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"[REGISTER] Unexpected error for {user_data.email}: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail="Registration failed. Please try again.")

@app.post("/api/auth/login")
async def login(credentials: UserLogin):
    logger.info(f"[LOGIN] Attempt for email: {credentials.email}")
    
    try:
        user = await db.users.find_one({"email": credentials.email})
        if not user or not verify_password(credentials.password, user["password"]):
            logger.warning(f"[LOGIN] Invalid credentials for: {credentials.email}")
            raise HTTPException(status_code=401, detail="Invalid email or password")
        
        # Check email verification (only if required)
        if REQUIRE_EMAIL_VERIFICATION and not user.get("email_verified", False):
            logger.warning(f"[LOGIN] Login blocked - email not verified: {credentials.email}")
            raise HTTPException(
                status_code=403, 
                detail="Email not verified. Please check your inbox for the verification link or request a new one."
            )
        
        # Log if allowing unverified user (development mode)
        if not REQUIRE_EMAIL_VERIFICATION and not user.get("email_verified", False):
            logger.info(f"[LOGIN] Allowing unverified user (REQUIRE_EMAIL_VERIFICATION=false): {credentials.email}")
        
        token = create_access_token({"sub": user["user_id"]})
        logger.info(f"[LOGIN] Success for: {credentials.email}")
        
        # Audit log: successful login
        log_auth_login(
            user_id=user["user_id"],
            role=user.get("role", "user"),
            plan=user.get("plan", "free"),
            success=True
        )
        
        return {
            "token": token,
            "user": {
                "user_id": user["user_id"],
                "email": user["email"],
                "name": user["name"],
                "profile_completed": user.get("profile_completed", False),
                "role": user.get("role", "user"),
                "plan": user.get("plan", "free"),
                "professional_user_id": user.get("professional_user_id")  # Client (Connected) mode: linked professional
            }
        }
    except HTTPException:
        # Audit log: failed login (but only if user was found - don't log non-existent users)
        raise
    except Exception as e:
        logger.error(f"[LOGIN] Unexpected error for {credentials.email}: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail="Login failed. Please try again.")


class VerifyEmailRequest(BaseModel):
    email: EmailStr
    token: str

@app.post("/api/auth/verify-email")
async def verify_email(data: VerifyEmailRequest):
    """Verify user email with token"""
    logger.info(f"[VERIFY-EMAIL] Attempt for: {data.email}")
    
    try:
        user = await db.users.find_one({"email": data.email})
        if not user:
            logger.warning(f"[VERIFY-EMAIL] User not found: {data.email}")
            raise HTTPException(status_code=404, detail="User not found")
        
        # Check if already verified
        if user.get("email_verified", False):
            logger.info(f"[VERIFY-EMAIL] Already verified: {data.email}")
            return {"message": "Email already verified", "already_verified": True}
        
        # Check token expiration
        token_expires = datetime.fromisoformat(user.get("verification_token_expires"))
        if datetime.now(timezone.utc) > token_expires:
            logger.warning(f"[VERIFY-EMAIL] Token expired for: {data.email}")
            raise HTTPException(status_code=400, detail="Verification link has expired. Please request a new one.")
        
        # Verify token
        token_hash = hash_token(data.token)
        if token_hash != user.get("verification_token_hash"):
            logger.warning(f"[VERIFY-EMAIL] Invalid token for: {data.email}")
            raise HTTPException(status_code=400, detail="Invalid verification link")
        
        # Mark as verified and remove token
        await db.users.update_one(
            {"email": data.email},
            {
                "$set": {"email_verified": True},
                "$unset": {"verification_token_hash": "", "verification_token_expires": ""}
            }
        )
        logger.info(f"[VERIFY-EMAIL] Success for: {data.email}")
        
        # Send welcome email (non-blocking)
        asyncio.create_task(
            send_email_async(
                recipient_email=data.email,
                subject="Welcome to Nutripilot!",
                html_content=get_welcome_email_html(user["name"])
            )
        )
        
        return {"message": "Email verified successfully! You can now log in."}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"[VERIFY-EMAIL] Unexpected error for {data.email}: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail="Verification failed. Please try again.")

class ResendVerification(BaseModel):
    email: EmailStr

@app.post("/api/auth/resend-verification")
async def resend_verification(data: ResendVerification):
    """Resend verification email with rate limiting"""
    email = data.email
    logger.info(f"[RESEND-VERIFY] Attempt for: {email}")
    
    try:
        # Rate limiting - stricter for resend
        if not check_rate_limit(f"resend_{email}", max_attempts=3, window_minutes=60):
            logger.warning(f"[RESEND-VERIFY] Rate limit exceeded for: {email}")
            raise HTTPException(
                status_code=429, 
                detail="Too many requests. Please wait before requesting another verification email."
            )
        
        user = await db.users.find_one({"email": email})
        if not user:
            logger.info(f"[RESEND-VERIFY] User not found (returning generic message): {email}")
            # Don't reveal if user exists or not for security
            return {"message": "If an account exists with this email, a verification link has been sent."}
        
        # Check if already verified
        if user.get("email_verified", False):
            logger.info(f"[RESEND-VERIFY] Already verified: {email}")
            return {"message": "This email address is already verified. You can login now."}
        
        # Generate new token
        verification_token = generate_verification_token()
        token_hash = hash_token(verification_token)
        token_expires = datetime.now(timezone.utc) + timedelta(hours=24)
        
        # Build verification link
        verification_link = f"{APP_URL}/verify-email?token={verification_token}&email={email}"
        logger.info(f"[RESEND-VERIFY] Sending email to: {email}")
        
        # Send verification email synchronously to catch errors
        email_result = await send_email_async(
            recipient_email=email,
            subject="Verify Your Email - Nutripilot",
            html_content=get_verification_email_html(user["name"], verification_link)
        )
        
        # Check if email was sent successfully
        if email_result.get("status") != "success":
            error_msg = email_result.get("error", "Unknown error")
            logger.error(f"[RESEND-VERIFY] Email sending failed for {email}: {error_msg}")
            raise HTTPException(
                status_code=503,
                detail="Unable to send verification email. Please try again later or contact support."
            )
        
        # Update token in DB only AFTER successful email send
        await db.users.update_one(
            {"email": email},
            {
                "$set": {
                    "verification_token_hash": token_hash,
                    "verification_token_expires": token_expires.isoformat()
                }
            }
        )
        logger.info(f"[RESEND-VERIFY] Token updated for: {email}")
        logger.info(f"[RESEND-VERIFY] Success for: {email}, email_id: {email_result.get('email_id')}")
        
        return {"message": "Verification email sent successfully. Please check your inbox."}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"[RESEND-VERIFY] Unexpected error for {email}: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to resend verification. Please try again.")


# ==================== PASSWORD RESET ====================

class ForgotPasswordRequest(BaseModel):
    email: EmailStr

class ResetPasswordRequest(BaseModel):
    email: EmailStr
    token: str
    new_password: str

def get_password_reset_email_html(user_name: str, reset_link: str) -> str:
    """Generate password reset email HTML (for future use with real email service)"""
    return f"""
    <html>
    <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background: #0F3D5E; color: white; padding: 20px; text-align: center; border-radius: 8px 8px 0 0;">
            <h1 style="margin: 0;">🔐 Reset Your Password</h1>
        </div>
        
        <div style="padding: 30px; background: #f9f9f9; border-radius: 0 0 8px 8px;">
            <p>Hi {user_name},</p>
            
            <p>We received a request to reset your password. Click the button below to set a new password:</p>
            
            <div style="text-align: center; margin: 30px 0;">
                <a href="{reset_link}" style="display: inline-block; background: #0F3D5E; color: white; padding: 14px 35px; text-decoration: none; border-radius: 5px; font-weight: bold; font-size: 16px;">Reset Password</a>
            </div>
            
            <p style="color: #666; font-size: 14px;">This link will expire in 1 hour.</p>
            
            <p style="color: #666; font-size: 14px; margin-top: 20px;">If you didn't request this, you can safely ignore this email. Your password will remain unchanged.</p>
        </div>
    </body>
    </html>
    """

@app.post("/api/auth/forgot-password")
async def forgot_password(data: ForgotPasswordRequest):
    """Request password reset - generates token and sends email via Resend"""
    email = data.email
    logger.info(f"[FORGOT-PASSWORD] Request for: {email}")
    
    try:
        # Rate limiting for password reset requests
        if not check_rate_limit(f"forgot_password_{email}", max_attempts=3, window_minutes=60):
            logger.warning(f"[FORGOT-PASSWORD] Rate limit exceeded for: {email}")
            raise HTTPException(
                status_code=429,
                detail="Too many password reset requests. Please try again later."
            )
        
        # Find user by email
        user = await db.users.find_one({"email": email})
        
        # Always return success message for security (don't reveal if email exists)
        if not user:
            logger.info(f"[FORGOT-PASSWORD] User not found (returning generic message): {email}")
            return {"message": "If an account exists with this email, a password reset link has been sent."}
        
        # Check if user is a Google-only user (no password)
        if user.get("google_id") and not user.get("password"):
            logger.info(f"[FORGOT-PASSWORD] Google-only user attempted reset: {email}")
            return {"message": "If an account exists with this email, a password reset link has been sent."}
        
        # Generate secure reset token
        reset_token = generate_verification_token()  # Reuse existing secure token generator
        token_hash = hash_token(reset_token)
        token_expires = datetime.now(timezone.utc) + timedelta(hours=1)  # 1 hour expiration
        
        # Build reset link
        reset_link = f"{APP_URL}/reset-password?token={reset_token}&email={email}"
        
        # Store hashed token and expiry in database
        await db.users.update_one(
            {"email": email},
            {
                "$set": {
                    "password_reset_token_hash": token_hash,
                    "password_reset_token_expires": token_expires.isoformat()
                }
            }
        )
        
        # Send password reset email via Resend
        user_name = user.get('name', 'there')
        email_html = get_password_reset_email_html(user_name, reset_link)
        
        email_result = await send_email_async(
            recipient_email=email,
            subject="Reset Your Password - Nutripilot",
            html_content=email_html
        )
        
        if email_result.get("status") == "success":
            logger.info(f"[FORGOT-PASSWORD] Reset email sent successfully to: {email}")
        else:
            # Log error but don't fail - token is already generated
            logger.warning(f"[FORGOT-PASSWORD] Email send failed for {email}: {email_result.get('error')}")
        
        return {"message": "If an account exists with this email, a password reset link has been sent."}
        
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"[FORGOT-PASSWORD] Unexpected error for {email}: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to process request. Please try again.")


@app.post("/api/auth/reset-password")
async def reset_password(data: ResetPasswordRequest):
    """Reset password using token from email link"""
    email = data.email
    token = data.token
    new_password = data.new_password
    
    logger.info(f"[RESET-PASSWORD] Attempt for: {email}")
    
    try:
        # Validate new password strength
        if len(new_password) < 8:
            raise HTTPException(status_code=400, detail="Password must be at least 8 characters long")
        
        if not any(c.isalpha() for c in new_password):
            raise HTTPException(status_code=400, detail="Password must contain at least one letter")
        
        if not any(c.isdigit() for c in new_password):
            raise HTTPException(status_code=400, detail="Password must contain at least one number")
        
        # Find user by email
        user = await db.users.find_one({"email": email})
        if not user:
            logger.warning(f"[RESET-PASSWORD] User not found: {email}")
            raise HTTPException(status_code=400, detail="Invalid or expired reset link")
        
        # Check if reset token exists
        stored_token_hash = user.get("password_reset_token_hash")
        token_expires_str = user.get("password_reset_token_expires")
        
        if not stored_token_hash or not token_expires_str:
            logger.warning(f"[RESET-PASSWORD] No reset token found for: {email}")
            raise HTTPException(status_code=400, detail="Invalid or expired reset link")
        
        # Check token expiration
        token_expires = datetime.fromisoformat(token_expires_str)
        if datetime.now(timezone.utc) > token_expires:
            logger.warning(f"[RESET-PASSWORD] Token expired for: {email}")
            # Clear expired token
            await db.users.update_one(
                {"email": email},
                {"$unset": {"password_reset_token_hash": "", "password_reset_token_expires": ""}}
            )
            raise HTTPException(status_code=400, detail="Reset link has expired. Please request a new one.")
        
        # Verify token hash matches
        provided_token_hash = hash_token(token)
        if provided_token_hash != stored_token_hash:
            logger.warning(f"[RESET-PASSWORD] Invalid token for: {email}")
            raise HTTPException(status_code=400, detail="Invalid or expired reset link")
        
        # Update password and clear reset token
        new_password_hash = hash_password(new_password)
        await db.users.update_one(
            {"email": email},
            {
                "$set": {"password": new_password_hash},
                "$unset": {"password_reset_token_hash": "", "password_reset_token_expires": ""}
            }
        )
        
        logger.info(f"[RESET-PASSWORD] Password successfully reset for: {email}")
        
        # Log password change notification (mocked email)
        logger.info(f"")
        logger.info(f"=" * 70)
        logger.info(f"[RESET-PASSWORD] 📧 MOCKED EMAIL - Password Changed Notification")
        logger.info(f"=" * 70)
        logger.info(f"To: {email}")
        logger.info(f"Subject: Your Password Has Been Changed - Nutripilot")
        logger.info(f"")
        logger.info(f"Hi {user.get('name', 'there')},")
        logger.info(f"")
        logger.info(f"Your password has been successfully changed.")
        logger.info(f"If you did not make this change, please contact support immediately.")
        logger.info(f"=" * 70)
        logger.info(f"")
        
        return {"message": "Password has been reset successfully. You can now log in with your new password."}
        
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"[RESET-PASSWORD] Unexpected error for {email}: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to reset password. Please try again.")


@app.get("/api/auth/me")
async def get_me(current_user: dict = Depends(get_current_user)):
    # Get targets settings with defaults
    targets_settings = current_user.get("targets_settings", {})
    
    # Client (Connected) mode: Get linked professional's name if connected
    professional_name = None
    professional_user_id = current_user.get("professional_user_id")
    if professional_user_id:
        professional = await db.users.find_one({"user_id": professional_user_id}, {"_id": 0, "name": 1})
        if professional:
            professional_name = professional.get("name")
    
    # Get switch target professional name if switch is pending
    switch_to_professional_name = None
    switch_requested_to = current_user.get("switch_requested_to_professional_id")
    if switch_requested_to:
        switch_pro = await db.users.find_one({"user_id": switch_requested_to}, {"_id": 0, "name": 1})
        if switch_pro:
            switch_to_professional_name = switch_pro.get("name")
    
    return {
        "user_id": current_user["user_id"],
        "email": current_user["email"],
        "name": current_user["name"],
        "profile_completed": current_user.get("profile_completed", False),
        "role": current_user.get("role", "user"),
        "plan": current_user.get("plan", "free"),
        "professional_user_id": professional_user_id,  # Client (Connected) mode: linked professional
        "professional_name": professional_name,  # Client (Connected) mode: professional's name
        "connection_status": current_user.get("connection_status", "connected") if professional_user_id else None,  # Disconnect flow: status
        "disconnect_requested_at": current_user.get("disconnect_requested_at"),  # Disconnect flow: timestamp
        # Switch flow fields
        "switch_requested_to_professional_id": switch_requested_to,
        "switch_requested_to_professional_name": switch_to_professional_name,
        "switch_requested_at": current_user.get("switch_requested_at"),
        "profile": current_user.get("profile"),
        "targets_settings": {
            "targets_enabled": targets_settings.get("targets_enabled", False),
            "macro_targets": targets_settings.get("macro_targets", {}),
            "micro_targets_profile": targets_settings.get("micro_targets_profile", "standard_adult"),
            "micro_targets": targets_settings.get("micro_targets", {
                "calcium_mg": 1000,
                "potassium_mg": 4700,
                "sodium_mg": 2300,
                "magnesium_mg": 420,
                "iron_mg": 18,
                "vitamin_c_mg": 90,
                "vitamin_d_mcg": 20,
                "vitamin_b12_mcg": 2.4
            })
        }
    }

# ==================== DISCONNECT FLOW ====================
# Client-Professional disconnect workflow with connection history tracking
# Uses professional_client_links collection to track connection periods
# Schema: client_user_id, professional_user_id, status ("active"|"past"), connected_at, ended_at, ended_reason, invite_code_used

async def create_link_record(professional_id: str, client_id: str, invite_code: str = None):
    """Create a new active link record in professional_client_links."""
    now = datetime.now(timezone.utc)
    link_id = str(uuid.uuid4())
    await db.professional_client_links.insert_one({
        "link_id": link_id,
        "client_user_id": client_id,
        "professional_user_id": professional_id,
        "status": "active",
        "connected_at": now.isoformat(),
        "ended_at": None,
        "ended_reason": None,
        "invite_code_used": invite_code
    })
    return link_id

async def end_link_record(professional_id: str, client_id: str, ended_reason: str):
    """End an active link record (mark as past)."""
    now = datetime.now(timezone.utc)
    
    result = await db.professional_client_links.update_one(
        {
            "professional_user_id": professional_id,
            "client_user_id": client_id,
            "status": "active"
        },
        {"$set": {
            "status": "past",
            "ended_at": now.isoformat(),
            "ended_reason": ended_reason
        }}
    )
    return result.modified_count > 0

async def get_active_link(client_id: str):
    """Get the active link for a client (if any)."""
    return await db.professional_client_links.find_one({
        "client_user_id": client_id,
        "status": "active"
    }, {"_id": 0})

async def close_link_record(professional_id: str, client_id: str, disconnected_by: str, with_undo: bool = False):
    """Close the active link record (legacy compatibility)."""
    return await end_link_record(professional_id, client_id, disconnected_by), None

async def restore_link_record(professional_id: str, client_id: str):
    """Restore a recently closed link record (legacy - not used in new flow)."""
    return False

@app.post("/api/client/connect-with-code")
async def client_connect_with_code(request: Request, current_user: dict = Depends(get_current_user)):
    """Connect or switch to a professional using an invite code.
    
    AUTO-SWITCH FLOW (no approval needed):
    - If not connected: Create new active link
    - If already connected to SAME professional: Return "already_connected"
    - If already connected to DIFFERENT professional: Auto-switch (end old link, create new)
    """
    body = await request.json()
    code = body.get("code", "").strip().lower()
    
    if not code:
        raise HTTPException(status_code=400, detail="Invite code is required")
    
    user_id = current_user["user_id"]
    current_professional_id = current_user.get("professional_user_id")
    connection_status = current_user.get("connection_status", "connected")
    
    # Validate invite code - look for unused/active codes
    invite_code_doc = await db.professional_invite_codes.find_one({
        "$or": [
            {"code": code},
            {"code": code.upper()}
        ],
        "is_active": True
    })
    
    if not invite_code_doc:
        raise HTTPException(status_code=400, detail="Invalid or expired invite code")
    
    # Check if code is already used (single-use)
    if invite_code_doc.get("used_at") or invite_code_doc.get("used_by_user_id"):
        raise HTTPException(status_code=400, detail="This invite code has already been used")
    
    new_professional_id = invite_code_doc.get("professional_user_id")
    
    if not new_professional_id:
        raise HTTPException(status_code=400, detail="Invalid invite code")
    
    # Get new professional's name
    new_professional = await db.users.find_one({"user_id": new_professional_id}, {"_id": 0, "name": 1})
    new_professional_name = new_professional.get("name") if new_professional else "Your Professional"
    
    now = datetime.now(timezone.utc)
    
    # Check if already connected to this professional
    is_currently_connected = current_professional_id is not None and connection_status not in ["disconnected", None]
    
    if is_currently_connected and current_professional_id == new_professional_id:
        # Already connected to the same professional
        return {
            "success": True,
            "status": "already_connected",
            "professional_user_id": new_professional_id,
            "professional_name": new_professional_name,
            "message": f"You are already connected to {new_professional_name}"
        }
    
    # Get old professional name for switch response
    old_professional_name = None
    old_professional_id = None
    
    if is_currently_connected:
        # AUTO-SWITCH: End old link and create new one
        old_professional_id = current_professional_id
        old_professional = await db.users.find_one({"user_id": old_professional_id}, {"_id": 0, "name": 1})
        old_professional_name = old_professional.get("name") if old_professional else "previous coach"
        
        # End the old link
        await end_link_record(old_professional_id, user_id, "switched")
        logger.info(f"[SWITCH] User {user_id} switching from {old_professional_id} to {new_professional_id}")
    
    # Mark invite code as used
    await db.professional_invite_codes.update_one(
        {"code": {"$in": [code, code.upper()]}, "used_at": {"$exists": False}},
        {"$set": {
            "used_at": now.isoformat(),
            "used_by_user_id": user_id
        }}
    )
    
    # Create new active link record
    await create_link_record(new_professional_id, user_id, code)
    
    # Update user's linked professional
    await db.users.update_one(
        {"user_id": user_id},
        {"$set": {
            "professional_user_id": new_professional_id,
            "connection_status": "connected",
            "connected_at": now.isoformat()
        },
        "$unset": {
            "disconnected_at": "",
            "disconnect_requested_at": "",
            "switch_requested_to_professional_id": "",
            "switch_requested_at": "",
            "switch_invite_code": ""
        }}
    )
    
    if is_currently_connected:
        logger.info(f"[SWITCH] User {user_id} switched from {old_professional_id} to {new_professional_id}")
        return {
            "success": True,
            "status": "switched",
            "from_professional_id": old_professional_id,
            "from_professional_name": old_professional_name,
            "to_professional_id": new_professional_id,
            "professional_user_id": new_professional_id,
            "professional_name": new_professional_name,
            "message": f"Successfully switched from {old_professional_name} to {new_professional_name}"
        }
    else:
        logger.info(f"[CONNECT] User {user_id} connected to professional {new_professional_id}")
        return {
            "success": True,
            "status": "connected",
            "professional_user_id": new_professional_id,
            "professional_name": new_professional_name,
            "message": f"Successfully connected to {new_professional_name}"
        }

@app.post("/api/client/disconnect")
async def client_disconnect_self(current_user: dict = Depends(get_current_user)):
    """Client disconnects from their professional (immediate, no approval needed).
    
    Simple and safe disconnect:
    - Ends active link session
    - Client becomes a normal personal user again
    - Professional keeps read-only access to data from connected period
    """
    user_id = current_user["user_id"]
    professional_user_id = current_user.get("professional_user_id")
    
    if not professional_user_id:
        # No active connection - just return success (no-op)
        return {
            "success": True,
            "status": "not_connected",
            "message": "Not connected to any professional"
        }
    
    # Check for active link
    active_link = await get_active_link(user_id)
    
    if not active_link:
        # No active link - clean up user state and return success
        await db.users.update_one(
            {"user_id": user_id},
            {"$set": {"connection_status": "disconnected"},
             "$unset": {"professional_user_id": ""}}
        )
        return {
            "success": True,
            "status": "disconnected",
            "message": "Disconnected successfully"
        }
    
    now = datetime.now(timezone.utc)
    
    # End the active link
    await end_link_record(professional_user_id, user_id, "client_left")
    
    # Update user state - remove professional connection
    await db.users.update_one(
        {"user_id": user_id},
        {"$set": {
            "connection_status": "disconnected",
            "disconnected_at": now.isoformat()
        },
        "$unset": {
            "professional_user_id": "",
            "disconnect_requested_at": "",
            "switch_requested_to_professional_id": "",
            "switch_requested_at": "",
            "switch_invite_code": ""
        }}
    )
    
    # Get professional name for message
    professional = await db.users.find_one({"user_id": professional_user_id}, {"_id": 0, "name": 1})
    professional_name = professional.get("name") if professional else "Your coach"
    
    logger.info(f"[DISCONNECT] Client {user_id} disconnected from professional {professional_user_id}")
    
    return {
        "success": True,
        "status": "disconnected",
        "message": f"Disconnected from {professional_name}. You can reconnect anytime with a new invite code.",
        "disconnected_at": now.isoformat()
    }

@app.post("/api/professional/clients/{client_id}/disconnect")
async def professional_disconnect_client(client_id: str, current_user: dict = Depends(get_current_user)):
    """Professional disconnects a client (immediate, no undo).
    
    After disconnect:
    - Professional keeps read-only access to client history
    - Client reverts to normal personal user (can reconnect via invite code)
    """
    is_professional = await check_professional_status(current_user["user_id"])
    if not is_professional:
        raise HTTPException(status_code=403, detail="Professional plan required")
    
    professional_id = current_user["user_id"]
    
    # Verify client is currently linked to this professional
    client = await db.users.find_one({"user_id": client_id}, {"_id": 0})
    if not client:
        raise HTTPException(status_code=404, detail="Client not found")
    if client.get("professional_user_id") != professional_id:
        raise HTTPException(status_code=403, detail="Client not linked to your account")
    
    now = datetime.now(timezone.utc)
    
    # Close the link record (no undo)
    await close_link_record(professional_id, client_id, "professional", with_undo=False)
    
    # Disconnect client - they become a normal personal user again
    # Keep professional_user_id for historical access by professional
    await db.users.update_one(
        {"user_id": client_id},
        {"$set": {
            "connection_status": "disconnected",
            "disconnected_at": now.isoformat()
        },
        "$unset": {
            "disconnect_requested_at": "",
            "undo_until": "",
            "last_disconnected_by_professional": ""
        }}
    )
    
    logger.info(f"[DISCONNECT] Professional {professional_id} disconnected client {client_id}")
    
    return {
        "success": True,
        "status": "disconnected",
        "message": "Client disconnected. You retain read-only access to their history."
    }

# REMOVED: Undo endpoint no longer needed - disconnect is immediate and final
# Reconnection is only possible via invite code

# Professional Approve/Decline Endpoints for Client Requests
# These handle: disconnect_requested AND switch_requested statuses

@app.post("/api/professional/clients/{client_id}/disconnect/approve")
async def professional_approve_disconnect(client_id: str, current_user: dict = Depends(get_current_user)):
    """Professional approves a client's disconnect request.
    
    This is for CLIENT-initiated disconnects which require professional approval.
    For PROFESSIONAL-initiated disconnects, use /api/professional/clients/{id}/disconnect.
    """
    is_professional = await check_professional_status(current_user["user_id"])
    if not is_professional:
        raise HTTPException(status_code=403, detail="Professional plan required")
    
    professional_id = current_user["user_id"]
    
    # Verify client exists and is linked to this professional
    client = await db.users.find_one({"user_id": client_id}, {"_id": 0})
    if not client:
        raise HTTPException(status_code=404, detail="Client not found")
    if client.get("professional_user_id") != professional_id:
        raise HTTPException(status_code=403, detail="Client not linked to your account")
    
    connection_status = client.get("connection_status")
    if connection_status != "disconnect_requested":
        raise HTTPException(status_code=400, detail="No pending disconnect request from this client")
    
    now = datetime.now(timezone.utc)
    
    # Close the link record
    await close_link_record(professional_id, client_id, "client_approved", with_undo=False)
    
    # Remove professional link from user
    await db.users.update_one(
        {"user_id": client_id},
        {"$set": {
            "connection_status": "disconnected",
            "disconnected_at": now.isoformat()
        },
        "$unset": {
            "professional_user_id": "",
            "disconnect_requested_at": "",
            "undo_until": ""
        }}
    )
    
    logger.info(f"[DISCONNECT] Professional {professional_id} approved disconnect request from client {client_id}")
    
    return {
        "success": True,
        "status": "disconnected",
        "message": "Client disconnect approved. They can reconnect anytime with a new invite code."
    }

@app.post("/api/professional/clients/{client_id}/disconnect/decline")
async def professional_decline_disconnect(client_id: str, current_user: dict = Depends(get_current_user)):
    """Professional declines a client's disconnect request.
    
    Resets the connection_status back to 'connected'.
    """
    is_professional = await check_professional_status(current_user["user_id"])
    if not is_professional:
        raise HTTPException(status_code=403, detail="Professional plan required")
    
    professional_id = current_user["user_id"]
    
    # Verify client exists and is linked to this professional
    client = await db.users.find_one({"user_id": client_id}, {"_id": 0})
    if not client:
        raise HTTPException(status_code=404, detail="Client not found")
    if client.get("professional_user_id") != professional_id:
        raise HTTPException(status_code=403, detail="Client not linked to your account")
    
    connection_status = client.get("connection_status")
    if connection_status != "disconnect_requested":
        raise HTTPException(status_code=400, detail="No pending disconnect request from this client")
    
    # Decline - restore to connected status
    await db.users.update_one(
        {"user_id": client_id},
        {"$set": {
            "connection_status": "connected"
        },
        "$unset": {
            "disconnect_requested_at": ""
        }}
    )
    
    logger.info(f"[DISCONNECT] Professional {professional_id} declined disconnect request from client {client_id}")
    
    return {
        "success": True,
        "status": "connected",
        "message": "Disconnect request declined. Client remains connected."
    }

# Switch Request Approve/Decline Endpoints
@app.post("/api/professional/clients/{client_id}/switch/approve")
async def professional_approve_switch(client_id: str, current_user: dict = Depends(get_current_user)):
    """Professional approves a client's switch request.
    
    Releases the client to the new professional they requested to switch to.
    """
    is_professional = await check_professional_status(current_user["user_id"])
    if not is_professional:
        raise HTTPException(status_code=403, detail="Professional plan required")
    
    professional_id = current_user["user_id"]
    
    # Verify client exists and is linked to this professional
    client = await db.users.find_one({"user_id": client_id}, {"_id": 0})
    if not client:
        raise HTTPException(status_code=404, detail="Client not found")
    if client.get("professional_user_id") != professional_id:
        raise HTTPException(status_code=403, detail="Client not linked to your account")
    
    connection_status = client.get("connection_status")
    if connection_status != "switch_requested":
        raise HTTPException(status_code=400, detail="No pending switch request from this client")
    
    new_professional_id = client.get("switch_requested_to_professional_id")
    switch_invite_code = client.get("switch_invite_code")
    
    if not new_professional_id:
        raise HTTPException(status_code=400, detail="Invalid switch request: no target professional")
    
    now = datetime.now(timezone.utc)
    
    # Close the link record with current professional
    await close_link_record(professional_id, client_id, "switch_approved", with_undo=False)
    
    # Create new link record with new professional
    await create_link_record(new_professional_id, client_id)
    
    # Mark invite code as used (if stored)
    if switch_invite_code:
        await db.professional_invite_codes.update_one(
            {"code": switch_invite_code, "used_at": {"$exists": False}},
            {"$set": {
                "used_at": now.isoformat(),
                "used_by_user_id": client_id
            }}
        )
    
    # Get new professional name
    new_professional = await db.users.find_one({"user_id": new_professional_id}, {"_id": 0, "name": 1})
    new_professional_name = new_professional.get("name") if new_professional else "new coach"
    
    # Update user's professional link to new professional
    await db.users.update_one(
        {"user_id": client_id},
        {"$set": {
            "professional_user_id": new_professional_id,
            "connection_status": "connected",
            "connected_at": now.isoformat()
        },
        "$unset": {
            "switch_requested_to_professional_id": "",
            "switch_requested_at": "",
            "switch_invite_code": "",
            "disconnect_requested_at": ""
        }}
    )
    
    logger.info(f"[SWITCH] Professional {professional_id} approved switch for client {client_id} to {new_professional_id}")
    
    return {
        "success": True,
        "status": "switched",
        "new_professional_id": new_professional_id,
        "new_professional_name": new_professional_name,
        "message": f"Client switch approved. They are now connected to {new_professional_name}."
    }

@app.post("/api/professional/clients/{client_id}/switch/decline")
async def professional_decline_switch(client_id: str, current_user: dict = Depends(get_current_user)):
    """Professional declines a client's switch request.
    
    Client remains connected to current professional.
    """
    is_professional = await check_professional_status(current_user["user_id"])
    if not is_professional:
        raise HTTPException(status_code=403, detail="Professional plan required")
    
    professional_id = current_user["user_id"]
    
    # Verify client exists and is linked to this professional
    client = await db.users.find_one({"user_id": client_id}, {"_id": 0})
    if not client:
        raise HTTPException(status_code=404, detail="Client not found")
    if client.get("professional_user_id") != professional_id:
        raise HTTPException(status_code=403, detail="Client not linked to your account")
    
    connection_status = client.get("connection_status")
    if connection_status != "switch_requested":
        raise HTTPException(status_code=400, detail="No pending switch request from this client")
    
    # Decline - restore to connected status
    await db.users.update_one(
        {"user_id": client_id},
        {"$set": {
            "connection_status": "connected"
        },
        "$unset": {
            "switch_requested_to_professional_id": "",
            "switch_requested_at": "",
            "switch_invite_code": ""
        }}
    )
    
    logger.info(f"[SWITCH] Professional {professional_id} declined switch request from client {client_id}")
    
    return {
        "success": True,
        "status": "connected",
        "message": "Switch request declined. Client remains connected to you."
    }

@app.get("/api/targets")
async def get_targets(current_user: dict = Depends(get_current_user)):
    """Get user's target settings"""
    targets_settings = current_user.get("targets_settings", {})
    profile = current_user.get("profile", {})
    
    # Build effective targets (merge profile defaults with custom targets)
    macro_targets = targets_settings.get("macro_targets", {})
    
    # Sugar target: independent limit, default 50g (NOT derived from carbs)
    default_sugar_target = 50
    
    effective_macro_targets = {
        "calories_kcal": macro_targets.get("calories_kcal") or profile.get("calorie_target"),
        "protein_g": macro_targets.get("protein_g") or profile.get("daily_protein_target"),
        "carbs_g": macro_targets.get("carbs_g") or profile.get("daily_carb_target"),
        "fat_g": macro_targets.get("fat_g") or profile.get("daily_fat_target"),
        "fiber_g": macro_targets.get("fiber_g") or profile.get("daily_fiber_target"),
        "sugar_g": macro_targets.get("sugar_g") or profile.get("daily_sugar_target") or default_sugar_target
    }
    
    # Default micro targets (standard adult RDA)
    default_micro = {
        "calcium_mg": 1000,
        "potassium_mg": 4700,
        "sodium_mg": 2300,
        "magnesium_mg": 420,
        "iron_mg": 18,
        "vitamin_c_mg": 90,
        "vitamin_d_mcg": 20,
        "vitamin_b12_mcg": 2.4
    }
    micro_targets = targets_settings.get("micro_targets", default_micro)
    
    return {
        "targets_enabled": targets_settings.get("targets_enabled", False),
        "macro_targets": macro_targets,
        "effective_macro_targets": effective_macro_targets,
        "micro_targets_profile": targets_settings.get("micro_targets_profile", "standard_adult"),
        "micro_targets": micro_targets
    }

@app.put("/api/targets")
async def update_targets(settings: TargetsSettings, current_user: dict = Depends(get_current_user)):
    """Update user's target settings"""
    update_data = {
        "targets_settings": {
            "targets_enabled": settings.targets_enabled,
            "macro_targets": settings.macro_targets.dict(),
            "micro_targets_profile": settings.micro_targets_profile,
            "micro_targets": settings.micro_targets.dict()
        }
    }
    
    await db.users.update_one(
        {"user_id": current_user["user_id"]},
        {"$set": update_data}
    )
    
    return {"message": "Targets updated successfully", **update_data["targets_settings"]}

@app.patch("/api/targets/toggle")
async def toggle_targets(enabled: bool, current_user: dict = Depends(get_current_user)):
    """Quick toggle for targets_enabled"""
    await db.users.update_one(
        {"user_id": current_user["user_id"]},
        {"$set": {"targets_settings.targets_enabled": enabled}}
    )
    return {"targets_enabled": enabled}

# ==================== GOOGLE OAUTH (Emergent Auth) ====================
@app.post("/api/auth/google/session")
async def process_google_session(request: Request):
    """Process Google OAuth session_id from Emergent Auth.
    
    REMINDER: DO NOT HARDCODE THE URL, OR ADD ANY FALLBACKS OR REDIRECT URLS, THIS BREAKS THE AUTH
    """
    try:
        body = await request.json()
        session_id = body.get("session_id")
        
        if not session_id:
            logger.error("[GOOGLE-AUTH] No session_id provided")
            raise HTTPException(status_code=400, detail="session_id is required")
        
        logger.info(f"[GOOGLE-AUTH] Processing session_id: {session_id[:20]}...")
        
        # Call Emergent Auth API to get user data
        async with httpx.AsyncClient() as client:
            response = await client.get(
                "https://demobackend.emergentagent.com/auth/v1/env/oauth/session-data",
                headers={"X-Session-ID": session_id}
            )
            
            if response.status_code != 200:
                logger.error(f"[GOOGLE-AUTH] Emergent API error: {response.status_code} - {response.text}")
                raise HTTPException(status_code=401, detail="Invalid session")
            
            google_user = response.json()
            logger.info(f"[GOOGLE-AUTH] Got user data for: {google_user.get('email')}")
        
        # Check if user exists
        email = google_user.get("email")
        existing_user = await db.users.find_one({"email": email}, {"_id": 0})
        
        if existing_user:
            # Update existing user with Google data
            await db.users.update_one(
                {"email": email},
                {"$set": {
                    "name": google_user.get("name") or existing_user.get("name"),
                    "picture": google_user.get("picture"),
                    "google_id": google_user.get("id"),
                    "email_verified": True,
                    "last_login": datetime.now(timezone.utc).isoformat()
                }}
            )
            user_id = existing_user["user_id"]
            is_new_user = False
            profile_completed = existing_user.get("profile_completed", False)
            logger.info(f"[GOOGLE-AUTH] Existing user logged in: {email}")
        else:
            # Create new user
            user_id = str(uuid.uuid4())
            new_user = {
                "user_id": user_id,
                "email": email,
                "name": google_user.get("name", ""),
                "picture": google_user.get("picture"),
                "google_id": google_user.get("id"),
                "password_hash": None,  # No password for Google users
                "email_verified": True,
                "profile_completed": False,
                "created_at": datetime.now(timezone.utc).isoformat(),
                "last_login": datetime.now(timezone.utc).isoformat()
            }
            await db.users.insert_one(new_user)
            is_new_user = True
            profile_completed = False
            logger.info(f"[GOOGLE-AUTH] New user created: {email}")
        
        # Generate JWT token (same as regular login)
        token_data = {
            "user_id": user_id,
            "email": email,
            "exp": datetime.utcnow() + timedelta(hours=24)
        }
        token = jwt.encode(token_data, JWT_SECRET, algorithm=JWT_ALGORITHM)
        
        return {
            "token": token,
            "user": {
                "user_id": user_id,
                "email": email,
                "name": google_user.get("name", ""),
                "picture": google_user.get("picture"),
                "profile_completed": profile_completed
            },
            "is_new_user": is_new_user
        }
        
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"[GOOGLE-AUTH] Error: {str(e)}", exc_info=True)
        raise HTTPException(status_code=500, detail="Authentication failed")

# Onboarding calorie calculation endpoint (server-side source of truth)
class OnboardingCalcRequest(BaseModel):
    age: int = Field(..., ge=13, le=100, description="Age must be between 13 and 100")
    height: float = Field(..., ge=120, le=230, description="Height must be between 120 and 230 cm")
    weight: float = Field(..., ge=35, le=300, description="Weight must be between 35 and 300 kg")
    goal: str
    gender: str = "male"
    activity_level: str = "moderate"

@app.post("/api/onboarding/calculate-target")
async def calculate_onboarding_target(request: OnboardingCalcRequest, current_user: dict = Depends(get_current_user)):
    """Calculate calorie target during onboarding - server is single source of truth"""
    # Additional server-side validation
    if request.age < 13 or request.age > 100:
        raise HTTPException(status_code=400, detail="Age must be between 13 and 100")
    if request.height < 120 or request.height > 230:
        raise HTTPException(status_code=400, detail="Height must be between 120 and 230 cm")
    if request.weight < 35 or request.weight > 300:
        raise HTTPException(status_code=400, detail="Weight must be between 35 and 300 kg")
    
    bmr = calculate_bmr(request.weight, request.height, request.age, request.gender)
    tdee = calculate_tdee(bmr, request.activity_level)
    calorie_target = calculate_calorie_target(tdee, request.goal)
    
    logger.info(f"[ONBOARDING] Calculated target for user {current_user['user_id']}: {calorie_target} kcal (goal: {request.goal})")
    
    return {
        "calorie_target": calorie_target,
        "bmr": round(bmr),
        "tdee": round(tdee)
    }

@app.post("/api/profile")
async def update_profile(profile: UserProfile, current_user: dict = Depends(get_current_user)):
    # Validate macro targets (server-side safety check)
    MACRO_LIMITS = {
        'daily_protein_target': {'min': 0, 'max': 400, 'label': 'Protein'},
        'daily_carb_target': {'min': 0, 'max': 600, 'label': 'Carbs'},
        'daily_fat_target': {'min': 0, 'max': 200, 'label': 'Fats'},
        'daily_fiber_target': {'min': 0, 'max': 100, 'label': 'Fiber'},
        'daily_sugar_target': {'min': 0, 'max': 150, 'label': 'Sugar'}
    }
    
    validation_errors = []
    profile_dict = profile.dict()
    
    for field, limits in MACRO_LIMITS.items():
        value = profile_dict.get(field)
        if value is not None:  # None is allowed (use auto-calculated)
            if value < limits['min']:
                validation_errors.append({
                    'field': field,
                    'message': f"{limits['label']} must be at least {limits['min']} g"
                })
            elif value > limits['max']:
                validation_errors.append({
                    'field': field,
                    'message': f"{limits['label']} must not exceed {limits['max']} g"
                })
    
    if validation_errors:
        raise HTTPException(
            status_code=400,
            detail={
                'message': 'Validation failed',
                'errors': validation_errors
            }
        )
    
    # Calculate calorie target
    bmr = calculate_bmr(profile.weight, profile.height, profile.age, profile.gender)
    tdee = calculate_tdee(bmr, profile.activity_level)
    calorie_target = calculate_calorie_target(tdee, profile.goal)
    
    # Update user profile
    profile_data = profile.dict()
    profile_data["calorie_target"] = calorie_target
    profile_data["bmr"] = bmr
    profile_data["tdee"] = tdee
    
    # Calculate default macro targets if not provided
    if profile_data["daily_protein_target"] is None:
        profile_data["daily_protein_target"] = round(profile.weight * 1.6, 1)  # 1.6g per kg
    
    if profile_data["daily_fat_target"] is None:
        fat_calories = calorie_target * 0.25  # 25% of calories
        profile_data["daily_fat_target"] = round(fat_calories / 9, 1)  # 9 cal per gram of fat
    
    if profile_data["daily_fiber_target"] is None:
        profile_data["daily_fiber_target"] = 30  # Default 30g
    
    if profile_data["daily_carb_target"] is None:
        # Remaining calories from carbs
        protein_cals = profile_data["daily_protein_target"] * 4  # 4 cal per gram
        fat_cals = profile_data["daily_fat_target"] * 9  # 9 cal per gram
        remaining_cals = calorie_target - protein_cals - fat_cals
        profile_data["daily_carb_target"] = round(remaining_cals / 4, 1)  # 4 cal per gram of carbs
    
    profile_data["updated_at"] = datetime.utcnow().isoformat()
    
    await db.users.update_one(
        {"user_id": current_user["user_id"]},
        {"$set": {"profile": profile_data, "profile_completed": True}}
    )
    
    # Also create/update today's weight log entry for BMI calculation
    # This ensures BMI uses the same weight source as profile
    today = datetime.utcnow().strftime("%Y-%m-%d")
    logger.info(f"[BMI] Profile weight update: {profile.weight}kg for user {current_user['user_id']}")
    
    existing_weight = await db.weight_entries.find_one({
        "user_id": current_user["user_id"],
        "date": today
    })
    
    if existing_weight:
        # Update existing entry
        await db.weight_entries.update_one(
            {"user_id": current_user["user_id"], "date": today},
            {"$set": {"weight_kg": profile.weight, "updated_at": datetime.utcnow().isoformat()}}
        )
        logger.info(f"[BMI] Updated existing weight entry for {today}")
    else:
        # Create new entry
        weight_entry = {
            "weight_entry_id": str(uuid.uuid4()),
            "user_id": current_user["user_id"],
            "date": today,
            "weight_kg": profile.weight,
            "created_at": datetime.utcnow().isoformat()
        }
        await db.weight_entries.insert_one(weight_entry)
        logger.info(f"[BMI] Created new weight entry for {today}")
    
    # Calculate BMI for response
    bmi = calculate_bmi(profile.weight, profile.height)
    logger.info(f"[BMI] Calculated BMI: {bmi}")
    
    return {
        "message": "Profile updated successfully",
        "calorie_target": calorie_target,
        "profile": profile_data,
        "bmi": bmi
    }

@app.get("/api/profile")
async def get_profile(current_user: dict = Depends(get_current_user)):
    profile = current_user.get("profile")
    if not profile:
        raise HTTPException(status_code=404, detail="Profile not set up yet")
    # Ensure allergens field exists with safe default
    if "allergens" not in profile:
        profile["allergens"] = []
    return profile


class AllergiesUpdate(BaseModel):
    allergens: Optional[List[str]] = None
    allergies: Optional[List[str]] = None  # Accept both field names

@app.patch("/api/profile/allergies")
@app.put("/api/profile/allergies")
@app.post("/api/profile/allergies")
async def update_allergies(data: AllergiesUpdate, current_user: dict = Depends(get_current_user)):
    """Update user's allergen selections - Pro/Professional OR connected to professional"""
    # Check if user can access hydration/allergies (plan OR active professional connection)
    if not await can_access_hydration_allergies(current_user["user_id"]):
        raise HTTPException(status_code=403, detail="upgrade_required")
    
    # Accept both 'allergens' and 'allergies' field names, normalize to lowercase
    raw_allergens = data.allergens if data.allergens is not None else data.allergies
    if raw_allergens is None:
        raw_allergens = []
    
    # Normalize: ensure strings, lowercase
    allergens = [str(a).lower().strip() for a in raw_allergens if isinstance(a, str) or a]
    
    # Validate allergens - only allow supported values (base + extended)
    supported_allergens = {"gluten", "lactose", "nuts", "eggs", "soy", "fish", "shellfish", "peanuts", "sesame", "sulfites", "mustard", "celery"}
    invalid = set(allergens) - supported_allergens
    if invalid:
        raise HTTPException(status_code=400, detail=f"Invalid allergens: {invalid}. Supported: {supported_allergens}")
    
    # Update only the allergens field in profile
    await db.users.update_one(
        {"user_id": current_user["user_id"]},
        {"$set": {"profile.allergens": allergens}}
    )
    
    return {"message": "Allergies updated", "allergens": allergens}


class UnitsPreferenceUpdate(BaseModel):
    units_system: str  # "metric" | "imperial"

@app.patch("/api/profile/units")
async def update_units_preference(data: UnitsPreferenceUpdate, current_user: dict = Depends(get_current_user)):
    """Update user's units system preference (metric/imperial)"""
    if data.units_system not in ["metric", "imperial"]:
        raise HTTPException(status_code=400, detail="units_system must be 'metric' or 'imperial'")
    
    # Update the units_system in the user's profile
    await db.users.update_one(
        {"user_id": current_user["user_id"]},
        {"$set": {"profile.units_system": data.units_system}}
    )
    
    logger.info(f"[UNITS] User {current_user['user_id']} changed units to: {data.units_system}")
    
    return {"message": "Units preference updated", "units_system": data.units_system}


@app.post("/api/meal-plans/generate")
async def generate_meal_plan(request: MealPlanRequest, current_user: dict = Depends(get_current_user)):
    # Check if profile exists
    if not current_user.get("profile"):
        raise HTTPException(status_code=400, detail="Please complete your profile first")
    
    profile = current_user["profile"]
    calorie_target = profile["calorie_target"]
    
    # Check if meal plan already exists for this date
    if not request.regenerate:
        existing_plan = await db.meal_plans.find_one({
            "user_id": current_user["user_id"],
            "date": request.date
        })
        if existing_plan:
            return convert_objectid_to_str(existing_plan)
    
    # Generate meal plan with AI
    meal_plan_data = await generate_meal_plan_with_ai(profile, calorie_target, request.date)
    
    # Calculate totals
    total_calories = sum(meal.get("calories", 0) for meal in meal_plan_data.values())
    total_protein = sum(meal.get("protein", 0) for meal in meal_plan_data.values())
    total_carbs = sum(meal.get("carbs", 0) for meal in meal_plan_data.values())
    total_fats = sum(meal.get("fats", 0) for meal in meal_plan_data.values())
    
    # Generate shopping list
    shopping_list = []
    for meal_type, meal in meal_plan_data.items():
        shopping_list.extend(meal.get("ingredients", []))
    shopping_list = list(set(shopping_list))  # Remove duplicates
    
    # Save to database
    meal_plan_id = str(uuid.uuid4())
    meal_plan = {
        "meal_plan_id": meal_plan_id,
        "user_id": current_user["user_id"],
        "date": request.date,
        "meals": meal_plan_data,
        "totals": {
            "calories": total_calories,
            "protein": total_protein,
            "carbs": total_carbs,
            "fats": total_fats
        },
        "shopping_list": shopping_list,
        "calorie_target": calorie_target,
        "created_at": datetime.utcnow().isoformat()
    }
    
    # Delete existing plan if regenerating
    if request.regenerate:
        await db.meal_plans.delete_one({
            "user_id": current_user["user_id"],
            "date": request.date
        })
    
    await db.meal_plans.insert_one(meal_plan)
    
    return convert_objectid_to_str(meal_plan)

@app.get("/api/meal-plans/history")
async def get_meal_history(limit: int = 30, current_user: dict = Depends(get_current_user)):
    """Get meal plan history"""
    meal_plans = await db.meal_plans.find(
        {"user_id": current_user["user_id"]}
    ).sort("date", -1).limit(limit).to_list(length=limit)
    
    return convert_objectid_to_str(meal_plans)

@app.get("/api/meal-plans/{date}")
async def get_meal_plan(date: str, current_user: dict = Depends(get_current_user)):
    meal_plan = await db.meal_plans.find_one({
        "user_id": current_user["user_id"],
        "date": date
    })
    
    if not meal_plan:
        raise HTTPException(status_code=404, detail="No meal plan found for this date")
    
    return convert_objectid_to_str(meal_plan)

@app.get("/api/meal-plans/week/{start_date}")
async def get_weekly_meal_plans(start_date: str, current_user: dict = Depends(get_current_user)):
    """Get meal plans for a week starting from start_date"""
    from datetime import datetime, timedelta
    
    start = datetime.fromisoformat(start_date)
    dates = [(start + timedelta(days=i)).strftime("%Y-%m-%d") for i in range(7)]
    
    meal_plans = await db.meal_plans.find({
        "user_id": current_user["user_id"],
        "date": {"$in": dates}
    }).to_list(length=7)
    
    return convert_objectid_to_str(meal_plans)

@app.post("/api/meal-plans/swap")
async def swap_meal(request: SwapMealRequest, current_user: dict = Depends(get_current_user)):
    # Get meal plan
    meal_plan = await db.meal_plans.find_one({
        "meal_plan_id": request.meal_plan_id,
        "user_id": current_user["user_id"]
    })
    
    if not meal_plan:
        raise HTTPException(status_code=404, detail="Meal plan not found")
    
    # Get original meal
    original_meal = meal_plan["meals"].get(request.meal_type)
    if not original_meal:
        raise HTTPException(status_code=404, detail="Meal type not found")
    
    # Generate new meal
    profile = current_user.get("profile", {})
    calorie_target = meal_plan.get("calorie_target", 2000)
    
    new_meal = await swap_meal_with_ai(original_meal, request.meal_type, profile, calorie_target)
    
    # Update meal plan
    meal_plan["meals"][request.meal_type] = new_meal
    
    # Recalculate totals
    total_calories = sum(meal.get("calories", 0) for meal in meal_plan["meals"].values())
    total_protein = sum(meal.get("protein", 0) for meal in meal_plan["meals"].values())
    total_carbs = sum(meal.get("carbs", 0) for meal in meal_plan["meals"].values())
    total_fats = sum(meal.get("fats", 0) for meal in meal_plan["meals"].values())
    
    meal_plan["totals"] = {
        "calories": total_calories,
        "protein": total_protein,
        "carbs": total_carbs,
        "fats": total_fats
    }
    
    # Update shopping list
    shopping_list = []
    for meal_type, meal in meal_plan["meals"].items():
        shopping_list.extend(meal.get("ingredients", []))
    meal_plan["shopping_list"] = list(set(shopping_list))
    
    # Save to database
    await db.meal_plans.update_one(
        {"meal_plan_id": request.meal_plan_id},
        {"$set": {
            "meals": meal_plan["meals"],
            "totals": meal_plan["totals"],
            "shopping_list": meal_plan["shopping_list"]
        }}
    )
    
    return {"message": "Meal swapped successfully", "new_meal": new_meal}

@app.post("/api/favorites/add")
async def add_favorite(request: FavoriteMealRequest, current_user: dict = Depends(get_current_user)):
    # Get meal plan
    meal_plan = await db.meal_plans.find_one({
        "meal_plan_id": request.meal_plan_id,
        "user_id": current_user["user_id"]
    })
    
    if not meal_plan:
        raise HTTPException(status_code=404, detail="Meal plan not found")
    
    meal = meal_plan["meals"].get(request.meal_type)
    if not meal:
        raise HTTPException(status_code=404, detail="Meal not found")
    
    # Check if already favorited
    existing = await db.favorites.find_one({
        "user_id": current_user["user_id"],
        "meal.name": meal["name"]
    })
    
    if existing:
        raise HTTPException(status_code=400, detail="Meal already in favorites")
    
    # Add to favorites
    favorite_id = str(uuid.uuid4())
    favorite = {
        "favorite_id": favorite_id,
        "user_id": current_user["user_id"],
        "meal_type": request.meal_type,
        "meal": meal,
        "created_at": datetime.utcnow().isoformat()
    }
    
    await db.favorites.insert_one(favorite)
    
    return {"message": "Added to favorites", "favorite_id": favorite_id}

@app.get("/api/favorites")
async def get_favorites(current_user: dict = Depends(get_current_user)):
    favorites = await db.favorites.find({"user_id": current_user["user_id"]}).to_list(length=100)
    
    return convert_objectid_to_str(favorites)

@app.delete("/api/favorites/{favorite_id}")
async def remove_favorite(favorite_id: str, current_user: dict = Depends(get_current_user)):
    result = await db.favorites.delete_one({
        "favorite_id": favorite_id,
        "user_id": current_user["user_id"]
    })
    
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Favorite not found")
    
    return {"message": "Removed from favorites"}

# Food Favorites
@app.post("/api/favorites/foods")
async def add_favorite_food(food: FavoriteFoodCreate, current_user: dict = Depends(get_current_user)):
    """Add a food to favorites"""
    # Check if already favorited
    existing = await db.favorite_foods.find_one({
        "user_id": current_user["user_id"],
        "food_name": food.food_name
    })
    
    if existing:
        raise HTTPException(status_code=400, detail="Food already in favorites")
    
    favorite_id = str(uuid.uuid4())
    favorite = {
        "favorite_id": favorite_id,
        "user_id": current_user["user_id"],
        "food_name": food.food_name,
        "default_grams": food.default_grams,
        "calories_per_100g": food.calories_per_100g,
        "protein_per_100g": food.protein_per_100g,
        "carbs_per_100g": food.carbs_per_100g,
        "fats_per_100g": food.fats_per_100g,
        "source": food.source,
        "created_at": datetime.utcnow().isoformat()
    }
    
    await db.favorite_foods.insert_one(favorite)
    return {"message": "Added to favorites", "favorite_id": favorite_id}

@app.get("/api/favorites/foods")
async def get_favorite_foods(current_user: dict = Depends(get_current_user)):
    """Get all favorite foods with calculated macros based on default_grams"""
    favorites = await db.favorite_foods.find(
        {"user_id": current_user["user_id"]},
        {"_id": 0}
    ).to_list(length=100)
    
    # Calculate actual macros based on default_grams for each favorite
    for fav in favorites:
        grams = fav.get("default_grams", 100)
        multiplier = grams / 100
        
        # Calculate and add actual values (not per 100g)
        fav["calories"] = round(fav.get("calories_per_100g", 0) * multiplier)
        fav["protein"] = round(fav.get("protein_per_100g", 0) * multiplier, 1)
        fav["carbs"] = round(fav.get("carbs_per_100g", 0) * multiplier, 1)
        fav["fats"] = round(fav.get("fats_per_100g", 0) * multiplier, 1)
        fav["fiber"] = round(fav.get("fiber_per_100g", 0) * multiplier, 1)
        fav["grams"] = grams
        
        # Add allergens based on food name (same logic as diary entries)
        fav["allergens"] = get_food_allergens(fav.get("food_name", ""))
    
    return favorites

@app.delete("/api/favorites/foods/{favorite_id}")
async def remove_favorite_food(favorite_id: str, current_user: dict = Depends(get_current_user)):
    """Remove a food from favorites"""
    result = await db.favorite_foods.delete_one({
        "favorite_id": favorite_id,
        "user_id": current_user["user_id"]
    })
    
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Favorite not found")
    
    return {"message": "Removed from favorites"}


# ==================== PHASE 2: FOOD TRACKING & MACROS ====================

# Seed food database with common foods
async def seed_food_database():
    """Seed the database with common foods if empty"""
    count = await db.foods.count_documents({})
    if count > 0:
        return  # Already seeded
    
    # Micronutrients based on USDA data (per 100g)
    # calcium_mg, potassium_mg, sodium_mg, iron_mg, magnesium_mg, vitamin_c_mg, vitamin_d_mcg, vitamin_b12_mcg
    common_foods = [
        # Grains & Carbs
        {"food_id": str(uuid.uuid4()), "name": "White Rice (raw)", "brand": None, "calories_per_100g": 365, "protein_per_100g": 7.1, "carbs_per_100g": 80, "fats_per_100g": 0.7, "fiber_per_100g": 1.3, "sugar_per_100g": 0.1, "calcium_per_100g": 28, "potassium_per_100g": 115, "sodium_per_100g": 5, "iron_per_100g": 0.8, "magnesium_per_100g": 25, "vitamin_c_per_100g": 0, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        {"food_id": str(uuid.uuid4()), "name": "White Rice (cooked)", "brand": None, "calories_per_100g": 130, "protein_per_100g": 2.7, "carbs_per_100g": 28, "fats_per_100g": 0.3, "fiber_per_100g": 0.4, "sugar_per_100g": 0.1, "calcium_per_100g": 10, "potassium_per_100g": 35, "sodium_per_100g": 1, "iron_per_100g": 0.2, "magnesium_per_100g": 12, "vitamin_c_per_100g": 0, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        {"food_id": str(uuid.uuid4()), "name": "Brown Rice (cooked)", "brand": None, "calories_per_100g": 112, "protein_per_100g": 2.6, "carbs_per_100g": 24, "fats_per_100g": 0.9, "fiber_per_100g": 1.8, "sugar_per_100g": 0.4, "calcium_per_100g": 10, "potassium_per_100g": 43, "sodium_per_100g": 5, "iron_per_100g": 0.4, "magnesium_per_100g": 44, "vitamin_c_per_100g": 0, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        {"food_id": str(uuid.uuid4()), "name": "Oats (dry)", "brand": None, "calories_per_100g": 389, "protein_per_100g": 16.9, "carbs_per_100g": 66.3, "fats_per_100g": 6.9, "fiber_per_100g": 10.6, "sugar_per_100g": 0.0, "calcium_per_100g": 54, "potassium_per_100g": 429, "sodium_per_100g": 2, "iron_per_100g": 4.7, "magnesium_per_100g": 177, "vitamin_c_per_100g": 0, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        {"food_id": str(uuid.uuid4()), "name": "Whole Wheat Pasta (dry)", "brand": None, "calories_per_100g": 348, "protein_per_100g": 13.4, "carbs_per_100g": 71.2, "fats_per_100g": 1.4, "fiber_per_100g": 9.2, "sugar_per_100g": 2.7, "calcium_per_100g": 40, "potassium_per_100g": 215, "sodium_per_100g": 8, "iron_per_100g": 3.6, "magnesium_per_100g": 143, "vitamin_c_per_100g": 0, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        {"food_id": str(uuid.uuid4()), "name": "Whole Wheat Pasta (cooked)", "brand": None, "calories_per_100g": 124, "protein_per_100g": 5.3, "carbs_per_100g": 26, "fats_per_100g": 0.5, "fiber_per_100g": 3.5, "sugar_per_100g": 0.6, "calcium_per_100g": 15, "potassium_per_100g": 44, "sodium_per_100g": 3, "iron_per_100g": 1.1, "magnesium_per_100g": 30, "vitamin_c_per_100g": 0, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        {"food_id": str(uuid.uuid4()), "name": "White Bread", "brand": None, "calories_per_100g": 265, "protein_per_100g": 9, "carbs_per_100g": 49, "fats_per_100g": 3.2, "fiber_per_100g": 2.7, "sugar_per_100g": 5, "calcium_per_100g": 260, "potassium_per_100g": 100, "sodium_per_100g": 490, "iron_per_100g": 3.6, "magnesium_per_100g": 23, "vitamin_c_per_100g": 0, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        {"food_id": str(uuid.uuid4()), "name": "Sweet Potato (baked)", "brand": None, "calories_per_100g": 90, "protein_per_100g": 2, "carbs_per_100g": 21, "fats_per_100g": 0.2, "fiber_per_100g": 3.3, "sugar_per_100g": 6.5, "calcium_per_100g": 38, "potassium_per_100g": 475, "sodium_per_100g": 36, "iron_per_100g": 0.7, "magnesium_per_100g": 27, "vitamin_c_per_100g": 19.6, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        {"food_id": str(uuid.uuid4()), "name": "Potato (baked)", "brand": None, "calories_per_100g": 93, "protein_per_100g": 2.5, "carbs_per_100g": 21, "fats_per_100g": 0.1, "fiber_per_100g": 2.2, "sugar_per_100g": 1, "calcium_per_100g": 15, "potassium_per_100g": 535, "sodium_per_100g": 10, "iron_per_100g": 1.1, "magnesium_per_100g": 28, "vitamin_c_per_100g": 9.6, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        
        # Proteins
        {"food_id": str(uuid.uuid4()), "name": "Chicken Breast (raw)", "brand": None, "calories_per_100g": 120, "protein_per_100g": 22.5, "carbs_per_100g": 0, "fats_per_100g": 2.6, "fiber_per_100g": 0, "sugar_per_100g": 0, "calcium_per_100g": 5, "potassium_per_100g": 370, "sodium_per_100g": 45, "iron_per_100g": 0.4, "magnesium_per_100g": 29, "vitamin_c_per_100g": 0, "vitamin_d_per_100g": 0.1, "vitamin_b12_per_100g": 0.2},
        {"food_id": str(uuid.uuid4()), "name": "Chicken Breast (cooked)", "brand": None, "calories_per_100g": 165, "protein_per_100g": 31, "carbs_per_100g": 0, "fats_per_100g": 3.6, "fiber_per_100g": 0, "sugar_per_100g": 0, "calcium_per_100g": 15, "potassium_per_100g": 256, "sodium_per_100g": 74, "iron_per_100g": 1.0, "magnesium_per_100g": 29, "vitamin_c_per_100g": 0, "vitamin_d_per_100g": 0.1, "vitamin_b12_per_100g": 0.3},
        {"food_id": str(uuid.uuid4()), "name": "Ground Beef 90% Lean (cooked)", "brand": None, "calories_per_100g": 176, "protein_per_100g": 25.5, "carbs_per_100g": 0, "fats_per_100g": 7.5, "fiber_per_100g": 0, "sugar_per_100g": 0, "calcium_per_100g": 18, "potassium_per_100g": 315, "sodium_per_100g": 66, "iron_per_100g": 2.6, "magnesium_per_100g": 21, "vitamin_c_per_100g": 0, "vitamin_d_per_100g": 0.1, "vitamin_b12_per_100g": 2.5},
        {"food_id": str(uuid.uuid4()), "name": "Salmon (cooked)", "brand": None, "calories_per_100g": 206, "protein_per_100g": 22.5, "carbs_per_100g": 0, "fats_per_100g": 12.4, "fiber_per_100g": 0, "sugar_per_100g": 0, "calcium_per_100g": 9, "potassium_per_100g": 363, "sodium_per_100g": 59, "iron_per_100g": 0.3, "magnesium_per_100g": 27, "vitamin_c_per_100g": 0, "vitamin_d_per_100g": 11.0, "vitamin_b12_per_100g": 2.8},
        {"food_id": str(uuid.uuid4()), "name": "Tuna (canned in water)", "brand": None, "calories_per_100g": 116, "protein_per_100g": 25.5, "carbs_per_100g": 0, "fats_per_100g": 1, "fiber_per_100g": 0, "sugar_per_100g": 0, "calcium_per_100g": 11, "potassium_per_100g": 237, "sodium_per_100g": 338, "iron_per_100g": 1.3, "magnesium_per_100g": 30, "vitamin_c_per_100g": 0, "vitamin_d_per_100g": 2.0, "vitamin_b12_per_100g": 2.2},
        {"food_id": str(uuid.uuid4()), "name": "Eggs (whole, cooked)", "brand": None, "calories_per_100g": 155, "protein_per_100g": 13, "carbs_per_100g": 1.1, "fats_per_100g": 11, "fiber_per_100g": 0, "sugar_per_100g": 1.1, "calcium_per_100g": 56, "potassium_per_100g": 138, "sodium_per_100g": 124, "iron_per_100g": 1.8, "magnesium_per_100g": 12, "vitamin_c_per_100g": 0, "vitamin_d_per_100g": 2.0, "vitamin_b12_per_100g": 0.9},
        {"food_id": str(uuid.uuid4()), "name": "Egg Whites", "brand": None, "calories_per_100g": 52, "protein_per_100g": 11, "carbs_per_100g": 0.7, "fats_per_100g": 0.2, "fiber_per_100g": 0, "sugar_per_100g": 0.7, "calcium_per_100g": 7, "potassium_per_100g": 163, "sodium_per_100g": 166, "iron_per_100g": 0.1, "magnesium_per_100g": 11, "vitamin_c_per_100g": 0, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0.1},
        {"food_id": str(uuid.uuid4()), "name": "Turkey Breast (cooked)", "brand": None, "calories_per_100g": 135, "protein_per_100g": 30, "carbs_per_100g": 0, "fats_per_100g": 1.5, "fiber_per_100g": 0, "sugar_per_100g": 0, "calcium_per_100g": 8, "potassium_per_100g": 293, "sodium_per_100g": 50, "iron_per_100g": 0.5, "magnesium_per_100g": 27, "vitamin_c_per_100g": 0, "vitamin_d_per_100g": 0.1, "vitamin_b12_per_100g": 0.4},
        
        # Dairy
        {"food_id": str(uuid.uuid4()), "name": "Greek Yogurt (plain, non-fat)", "brand": None, "calories_per_100g": 59, "protein_per_100g": 10, "carbs_per_100g": 3.6, "fats_per_100g": 0.4, "fiber_per_100g": 0, "sugar_per_100g": 3.2, "calcium_per_100g": 110, "potassium_per_100g": 141, "sodium_per_100g": 36, "iron_per_100g": 0.1, "magnesium_per_100g": 11, "vitamin_c_per_100g": 0, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0.8},
        {"food_id": str(uuid.uuid4()), "name": "Cottage Cheese (low-fat)", "brand": None, "calories_per_100g": 72, "protein_per_100g": 12, "carbs_per_100g": 4.3, "fats_per_100g": 1, "fiber_per_100g": 0, "sugar_per_100g": 2.7, "calcium_per_100g": 61, "potassium_per_100g": 84, "sodium_per_100g": 373, "iron_per_100g": 0.1, "magnesium_per_100g": 5, "vitamin_c_per_100g": 0, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0.5},
        {"food_id": str(uuid.uuid4()), "name": "Milk (whole)", "brand": None, "calories_per_100g": 61, "protein_per_100g": 3.2, "carbs_per_100g": 4.8, "fats_per_100g": 3.3, "fiber_per_100g": 0, "sugar_per_100g": 5.1, "calcium_per_100g": 113, "potassium_per_100g": 132, "sodium_per_100g": 43, "iron_per_100g": 0.03, "magnesium_per_100g": 10, "vitamin_c_per_100g": 0, "vitamin_d_per_100g": 1.3, "vitamin_b12_per_100g": 0.45},
        {"food_id": str(uuid.uuid4()), "name": "Milk (skim)", "brand": None, "calories_per_100g": 34, "protein_per_100g": 3.4, "carbs_per_100g": 5, "fats_per_100g": 0.1, "fiber_per_100g": 0, "sugar_per_100g": 5.1, "calcium_per_100g": 125, "potassium_per_100g": 156, "sodium_per_100g": 42, "iron_per_100g": 0.03, "magnesium_per_100g": 11, "vitamin_c_per_100g": 0, "vitamin_d_per_100g": 1.0, "vitamin_b12_per_100g": 0.5},
        {"food_id": str(uuid.uuid4()), "name": "Cheddar Cheese", "brand": None, "calories_per_100g": 403, "protein_per_100g": 24.9, "carbs_per_100g": 1.3, "fats_per_100g": 33.1, "fiber_per_100g": 0, "sugar_per_100g": 0.5, "calcium_per_100g": 721, "potassium_per_100g": 98, "sodium_per_100g": 621, "iron_per_100g": 0.7, "magnesium_per_100g": 28, "vitamin_c_per_100g": 0, "vitamin_d_per_100g": 0.6, "vitamin_b12_per_100g": 0.8},
        {"food_id": str(uuid.uuid4()), "name": "Mozzarella (part-skim)", "brand": None, "calories_per_100g": 254, "protein_per_100g": 24.3, "carbs_per_100g": 2.8, "fats_per_100g": 15.9, "fiber_per_100g": 0, "sugar_per_100g": 1.2, "calcium_per_100g": 505, "potassium_per_100g": 76, "sodium_per_100g": 486, "iron_per_100g": 0.4, "magnesium_per_100g": 20, "vitamin_c_per_100g": 0, "vitamin_d_per_100g": 0.2, "vitamin_b12_per_100g": 2.3},
        
        # Fruits
        {"food_id": str(uuid.uuid4()), "name": "Banana", "brand": None, "calories_per_100g": 89, "protein_per_100g": 1.1, "carbs_per_100g": 23, "fats_per_100g": 0.3, "fiber_per_100g": 2.6, "sugar_per_100g": 12, "calcium_per_100g": 5, "potassium_per_100g": 358, "sodium_per_100g": 1, "iron_per_100g": 0.3, "magnesium_per_100g": 27, "vitamin_c_per_100g": 8.7, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        {"food_id": str(uuid.uuid4()), "name": "Apple", "brand": None, "calories_per_100g": 52, "protein_per_100g": 0.3, "carbs_per_100g": 14, "fats_per_100g": 0.2, "fiber_per_100g": 2.4, "sugar_per_100g": 10, "calcium_per_100g": 6, "potassium_per_100g": 107, "sodium_per_100g": 1, "iron_per_100g": 0.1, "magnesium_per_100g": 5, "vitamin_c_per_100g": 4.6, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        {"food_id": str(uuid.uuid4()), "name": "Orange", "brand": None, "calories_per_100g": 47, "protein_per_100g": 0.9, "carbs_per_100g": 12, "fats_per_100g": 0.1, "fiber_per_100g": 2.4, "sugar_per_100g": 9, "calcium_per_100g": 40, "potassium_per_100g": 181, "sodium_per_100g": 0, "iron_per_100g": 0.1, "magnesium_per_100g": 10, "vitamin_c_per_100g": 53.2, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        {"food_id": str(uuid.uuid4()), "name": "Strawberries", "brand": None, "calories_per_100g": 32, "protein_per_100g": 0.7, "carbs_per_100g": 7.7, "fats_per_100g": 0.3, "fiber_per_100g": 2, "sugar_per_100g": 4.9, "calcium_per_100g": 16, "potassium_per_100g": 153, "sodium_per_100g": 1, "iron_per_100g": 0.4, "magnesium_per_100g": 13, "vitamin_c_per_100g": 58.8, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        {"food_id": str(uuid.uuid4()), "name": "Blueberries", "brand": None, "calories_per_100g": 57, "protein_per_100g": 0.7, "carbs_per_100g": 14, "fats_per_100g": 0.3, "fiber_per_100g": 2.4, "sugar_per_100g": 10, "calcium_per_100g": 6, "potassium_per_100g": 77, "sodium_per_100g": 1, "iron_per_100g": 0.3, "magnesium_per_100g": 6, "vitamin_c_per_100g": 9.7, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        {"food_id": str(uuid.uuid4()), "name": "Grapes", "brand": None, "calories_per_100g": 69, "protein_per_100g": 0.7, "carbs_per_100g": 18, "fats_per_100g": 0.2, "fiber_per_100g": 0.9, "sugar_per_100g": 15, "calcium_per_100g": 10, "potassium_per_100g": 191, "sodium_per_100g": 2, "iron_per_100g": 0.4, "magnesium_per_100g": 7, "vitamin_c_per_100g": 3.2, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        
        # Vegetables
        {"food_id": str(uuid.uuid4()), "name": "Broccoli (cooked)", "brand": None, "calories_per_100g": 35, "protein_per_100g": 2.4, "carbs_per_100g": 7, "fats_per_100g": 0.4, "fiber_per_100g": 3.3, "sugar_per_100g": 1.4, "calcium_per_100g": 40, "potassium_per_100g": 293, "sodium_per_100g": 41, "iron_per_100g": 0.7, "magnesium_per_100g": 21, "vitamin_c_per_100g": 64.9, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        {"food_id": str(uuid.uuid4()), "name": "Spinach (cooked)", "brand": None, "calories_per_100g": 23, "protein_per_100g": 3, "carbs_per_100g": 3.8, "fats_per_100g": 0.3, "fiber_per_100g": 2.4, "sugar_per_100g": 0.4, "calcium_per_100g": 136, "potassium_per_100g": 466, "sodium_per_100g": 70, "iron_per_100g": 3.6, "magnesium_per_100g": 87, "vitamin_c_per_100g": 9.8, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        {"food_id": str(uuid.uuid4()), "name": "Carrots (raw)", "brand": None, "calories_per_100g": 41, "protein_per_100g": 0.9, "carbs_per_100g": 10, "fats_per_100g": 0.2, "fiber_per_100g": 2.8, "sugar_per_100g": 4.7, "calcium_per_100g": 33, "potassium_per_100g": 320, "sodium_per_100g": 69, "iron_per_100g": 0.3, "magnesium_per_100g": 12, "vitamin_c_per_100g": 5.9, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        {"food_id": str(uuid.uuid4()), "name": "Tomato (raw)", "brand": None, "calories_per_100g": 18, "protein_per_100g": 0.9, "carbs_per_100g": 3.9, "fats_per_100g": 0.2, "fiber_per_100g": 1.2, "sugar_per_100g": 2.6, "calcium_per_100g": 10, "potassium_per_100g": 237, "sodium_per_100g": 5, "iron_per_100g": 0.3, "magnesium_per_100g": 11, "vitamin_c_per_100g": 13.7, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        {"food_id": str(uuid.uuid4()), "name": "Bell Pepper (raw)", "brand": None, "calories_per_100g": 31, "protein_per_100g": 1, "carbs_per_100g": 6, "fats_per_100g": 0.3, "fiber_per_100g": 2.1, "sugar_per_100g": 4.2, "calcium_per_100g": 7, "potassium_per_100g": 211, "sodium_per_100g": 4, "iron_per_100g": 0.4, "magnesium_per_100g": 12, "vitamin_c_per_100g": 127.7, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        {"food_id": str(uuid.uuid4()), "name": "Cucumber (raw)", "brand": None, "calories_per_100g": 15, "protein_per_100g": 0.7, "carbs_per_100g": 3.6, "fats_per_100g": 0.1, "fiber_per_100g": 0.5, "sugar_per_100g": 1.7, "calcium_per_100g": 16, "potassium_per_100g": 147, "sodium_per_100g": 2, "iron_per_100g": 0.3, "magnesium_per_100g": 13, "vitamin_c_per_100g": 2.8, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        {"food_id": str(uuid.uuid4()), "name": "Lettuce (raw)", "brand": None, "calories_per_100g": 15, "protein_per_100g": 1.4, "carbs_per_100g": 2.9, "fats_per_100g": 0.2, "fiber_per_100g": 1.3, "sugar_per_100g": 0.8, "calcium_per_100g": 36, "potassium_per_100g": 194, "sodium_per_100g": 28, "iron_per_100g": 0.9, "magnesium_per_100g": 13, "vitamin_c_per_100g": 9.2, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        
        # Legumes & Nuts
        {"food_id": str(uuid.uuid4()), "name": "Black Beans (cooked)", "brand": None, "calories_per_100g": 132, "protein_per_100g": 8.9, "carbs_per_100g": 24, "fats_per_100g": 0.5, "fiber_per_100g": 8.7, "sugar_per_100g": 0.3, "calcium_per_100g": 27, "potassium_per_100g": 355, "sodium_per_100g": 1, "iron_per_100g": 2.1, "magnesium_per_100g": 70, "vitamin_c_per_100g": 0, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        {"food_id": str(uuid.uuid4()), "name": "Chickpeas (cooked)", "brand": None, "calories_per_100g": 164, "protein_per_100g": 8.9, "carbs_per_100g": 27, "fats_per_100g": 2.6, "fiber_per_100g": 7.6, "sugar_per_100g": 4.8, "calcium_per_100g": 49, "potassium_per_100g": 291, "sodium_per_100g": 7, "iron_per_100g": 2.9, "magnesium_per_100g": 48, "vitamin_c_per_100g": 1.3, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        {"food_id": str(uuid.uuid4()), "name": "Lentils (cooked)", "brand": None, "calories_per_100g": 116, "protein_per_100g": 9, "carbs_per_100g": 20, "fats_per_100g": 0.4, "fiber_per_100g": 7.9, "sugar_per_100g": 1.8, "calcium_per_100g": 19, "potassium_per_100g": 369, "sodium_per_100g": 2, "iron_per_100g": 3.3, "magnesium_per_100g": 36, "vitamin_c_per_100g": 1.5, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        {"food_id": str(uuid.uuid4()), "name": "Almonds", "brand": None, "calories_per_100g": 579, "protein_per_100g": 21, "carbs_per_100g": 22, "fats_per_100g": 50, "fiber_per_100g": 12.5, "sugar_per_100g": 4.4, "calcium_per_100g": 269, "potassium_per_100g": 733, "sodium_per_100g": 1, "iron_per_100g": 3.7, "magnesium_per_100g": 270, "vitamin_c_per_100g": 0, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        {"food_id": str(uuid.uuid4()), "name": "Peanut Butter", "brand": None, "calories_per_100g": 588, "protein_per_100g": 25, "carbs_per_100g": 20, "fats_per_100g": 50, "fiber_per_100g": 6, "sugar_per_100g": 9, "calcium_per_100g": 43, "potassium_per_100g": 649, "sodium_per_100g": 426, "iron_per_100g": 1.9, "magnesium_per_100g": 154, "vitamin_c_per_100g": 0, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        {"food_id": str(uuid.uuid4()), "name": "Walnuts", "brand": None, "calories_per_100g": 654, "protein_per_100g": 15, "carbs_per_100g": 14, "fats_per_100g": 65, "fiber_per_100g": 6.7, "sugar_per_100g": 2.6, "calcium_per_100g": 98, "potassium_per_100g": 441, "sodium_per_100g": 2, "iron_per_100g": 2.9, "magnesium_per_100g": 158, "vitamin_c_per_100g": 1.3, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        
        # Oils & Fats
        {"food_id": str(uuid.uuid4()), "name": "Olive Oil", "brand": None, "calories_per_100g": 884, "protein_per_100g": 0, "carbs_per_100g": 0, "fats_per_100g": 100, "fiber_per_100g": 0, "sugar_per_100g": 0, "calcium_per_100g": 1, "potassium_per_100g": 1, "sodium_per_100g": 2, "iron_per_100g": 0.6, "magnesium_per_100g": 0, "vitamin_c_per_100g": 0, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        {"food_id": str(uuid.uuid4()), "name": "Butter", "brand": None, "calories_per_100g": 717, "protein_per_100g": 0.9, "carbs_per_100g": 0.1, "fats_per_100g": 81, "fiber_per_100g": 0, "sugar_per_100g": 0.1, "calcium_per_100g": 24, "potassium_per_100g": 24, "sodium_per_100g": 643, "iron_per_100g": 0, "magnesium_per_100g": 2, "vitamin_c_per_100g": 0, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0.2},
        {"food_id": str(uuid.uuid4()), "name": "Avocado", "brand": None, "calories_per_100g": 160, "protein_per_100g": 2, "carbs_per_100g": 8.5, "fats_per_100g": 15, "fiber_per_100g": 6.7, "sugar_per_100g": 0.7, "calcium_per_100g": 12, "potassium_per_100g": 485, "sodium_per_100g": 7, "iron_per_100g": 0.6, "magnesium_per_100g": 29, "vitamin_c_per_100g": 10, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        
        # Other Common Items
        {"food_id": str(uuid.uuid4()), "name": "Protein Powder (Whey)", "brand": None, "calories_per_100g": 400, "protein_per_100g": 80, "carbs_per_100g": 8, "fats_per_100g": 5, "fiber_per_100g": 0, "sugar_per_100g": 5, "calcium_per_100g": 500, "potassium_per_100g": 600, "sodium_per_100g": 200, "iron_per_100g": 0.5, "magnesium_per_100g": 80, "vitamin_c_per_100g": 0, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 1.0},
        {"food_id": str(uuid.uuid4()), "name": "Quinoa (cooked)", "brand": None, "calories_per_100g": 120, "protein_per_100g": 4.4, "carbs_per_100g": 21, "fats_per_100g": 1.9, "fiber_per_100g": 2.8, "sugar_per_100g": 0.9, "calcium_per_100g": 17, "potassium_per_100g": 172, "sodium_per_100g": 7, "iron_per_100g": 1.5, "magnesium_per_100g": 64, "vitamin_c_per_100g": 0, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        {"food_id": str(uuid.uuid4()), "name": "Tofu (firm)", "brand": None, "calories_per_100g": 76, "protein_per_100g": 8, "carbs_per_100g": 1.9, "fats_per_100g": 4.8, "fiber_per_100g": 0.3, "sugar_per_100g": 0.7, "calcium_per_100g": 350, "potassium_per_100g": 121, "sodium_per_100g": 7, "iron_per_100g": 5.4, "magnesium_per_100g": 30, "vitamin_c_per_100g": 0.1, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
        {"food_id": str(uuid.uuid4()), "name": "Honey", "brand": None, "calories_per_100g": 304, "protein_per_100g": 0.3, "carbs_per_100g": 82, "fats_per_100g": 0, "fiber_per_100g": 0.2, "sugar_per_100g": 82, "calcium_per_100g": 6, "potassium_per_100g": 52, "sodium_per_100g": 4, "iron_per_100g": 0.4, "magnesium_per_100g": 2, "vitamin_c_per_100g": 0.5, "vitamin_d_per_100g": 0, "vitamin_b12_per_100g": 0},
    ]
    
    await db.foods.insert_many(common_foods)
    print(f"✓ Seeded {len(common_foods)} foods to database")

# Initialize food database on startup
@app.on_event("startup")
async def startup_event():
    # Initialize cache (Redis or in-memory fallback)
    await init_redis()
    
    await seed_food_database()
    
    # Create unique indexes for idempotency (prevents duplicate entries)
    # Index on client_request_id (new field)
    try:
        await db.diary_entries.drop_index("user_client_request_id_idx")
    except Exception:
        pass
    
    try:
        await db.diary_entries.create_index(
            [("user_id", 1), ("client_request_id", 1)],
            unique=True,
            name="user_client_request_id_idx",
            partialFilterExpression={"client_request_id": {"$type": "string"}}
        )
        logger.info("[STARTUP] Created client_request_id index for diary_entries")
    except Exception as e:
        logger.warning(f"[STARTUP] Could not create client_request_id index: {e}")
    
    # Legacy index on idempotency_key (backward compatibility)
    try:
        await db.diary_entries.drop_index("user_idempotency_key_idx")
    except Exception:
        pass
    
    try:
        await db.diary_entries.create_index(
            [("user_id", 1), ("idempotency_key", 1)],
            unique=True,
            name="user_idempotency_key_idx",
            partialFilterExpression={"idempotency_key": {"$type": "string"}}
        )
        logger.info("[STARTUP] Created legacy idempotency_key index for diary_entries")
    except Exception as e:
        logger.warning(f"[STARTUP] Could not create idempotency_key index: {e}")
    
    # Create indexes for professional_notes collection
    try:
        await db.professional_notes.create_index(
            [("professional_user_id", 1), ("client_user_id", 1), ("created_at", -1)],
            name="prof_notes_client_created_idx"
        )
        await db.professional_notes.create_index(
            [("professional_user_id", 1), ("client_user_id", 1), ("is_important", -1), ("created_at", -1)],
            name="prof_notes_important_created_idx"
        )
        logger.info("[STARTUP] Created indexes for professional_notes")
    except Exception as e:
        logger.warning(f"[STARTUP] Could not create professional_notes indexes: {e}")
    
    # Create indexes for professional_client_links collection
    try:
        await db.professional_client_links.create_index(
            [("professional_user_id", 1), ("status", 1)],
            name="prof_links_status_idx"
        )
        await db.professional_client_links.create_index(
            [("client_user_id", 1), ("status", 1)],
            name="client_links_status_idx"
        )
        await db.professional_client_links.create_index(
            [("professional_user_id", 1), ("client_user_id", 1)],
            name="prof_client_links_idx"
        )
        logger.info("[STARTUP] Created indexes for professional_client_links")
    except Exception as e:
        logger.warning(f"[STARTUP] Could not create professional_client_links indexes: {e}")

    # Create indexes for trial reminder logs (idempotency)
    try:
        await db.trial_reminder_logs.create_index(
            [("user_id", 1), ("days_left", 1), ("trial_ends_at", 1)],
            unique=True,
            name="trial_reminder_idempotency_idx"
        )
        logger.info("[STARTUP] Created indexes for trial_reminder_logs")
    except Exception as e:
        logger.warning(f"[STARTUP] Could not create trial_reminder_logs indexes: {e}")
    
    # Create indexes for user_custom_foods (user-scoped barcode lookups)
    # Supports both legacy (owner_user_id) and new (user_id) field names
    try:
        await db.user_custom_foods.create_index(
            [("user_id", 1), ("barcode", 1)],
            unique=True,
            sparse=True,  # Allow null barcodes
            name="user_custom_foods_user_barcode_idx"
        )
        await db.user_custom_foods.create_index(
            [("owner_user_id", 1), ("barcode", 1)],
            sparse=True,  # Allow null barcodes (legacy index)
            name="user_custom_foods_legacy_owner_barcode_idx"
        )
        await db.user_custom_foods.create_index(
            [("user_id", 1)],
            name="user_custom_foods_user_idx"
        )
        await db.user_custom_foods.create_index(
            [("food_id", 1)],
            unique=True,
            name="user_custom_foods_food_id_idx"
        )
        logger.info("[STARTUP] Created indexes for user_custom_foods")
    except Exception as e:
        logger.warning(f"[STARTUP] Could not create user_custom_foods indexes: {e}")

# Food Search API
# English synonym mappings (bidirectional)
FOOD_SYNONYMS = {
    'yogurt': ['yoghurt'],
    'yoghurt': ['yogurt'],
    'chili': ['chilli'],
    'chilli': ['chili'],
    'zucchini': ['courgette'],
    'courgette': ['zucchini'],
    'eggplant': ['aubergine'],
    'aubergine': ['eggplant'],
    'bell pepper': ['capsicum', 'pepper'],
    'capsicum': ['bell pepper', 'pepper'],
    'ground beef': ['minced beef', 'beef mince'],
    'minced beef': ['ground beef'],
    'cilantro': ['coriander'],
    'coriander': ['cilantro'],
    'arugula': ['rocket'],
    'rocket': ['arugula'],
    'shrimp': ['prawn', 'prawns'],
    'prawn': ['shrimp'],
    'prawns': ['shrimp'],
    'scallion': ['green onion', 'spring onion'],
    'green onion': ['scallion', 'spring onion'],
    'spring onion': ['scallion', 'green onion'],
    'chickpea': ['garbanzo'],
    'garbanzo': ['chickpea'],
    'oatmeal': ['porridge', 'oats'],
    'porridge': ['oatmeal', 'oats'],
    # Cooked/uncooked synonyms
    'cooked': ['boiled'],
    'boiled': ['cooked'],
    'uncooked': ['dry', 'raw'],
    'dry': ['uncooked', 'raw'],
    'raw': ['uncooked', 'dry'],
    # Pasta synonyms
    'macaroni': ['pasta'],
    'spaghetti': ['pasta'],
    'noodles': ['pasta'],
}

# Common typo corrections
TYPO_CORRECTIONS = {
    'yougurt': 'yogurt',
    'yogart': 'yogurt',
    'yoghourt': 'yogurt',
    'mozarela': 'mozzarella',
    'mozarella': 'mozzarella',
    'mozzarela': 'mozzarella',
    'brocoli': 'broccoli',
    'brocolli': 'broccoli',
    'avacado': 'avocado',
    'avacodo': 'avocado',
    'avocdo': 'avocado',
    'bananana': 'banana',
    'bananna': 'banana',
    'tomatos': 'tomato',
    'potatos': 'potato',
    'potatoe': 'potato',
    'lettace': 'lettuce',
    'letuce': 'lettuce',
    'spinich': 'spinach',
    'spinnach': 'spinach',
    'salamon': 'salmon',
    'samon': 'salmon',
    'chiken': 'chicken',
    'chciken': 'chicken',
    'chickin': 'chicken',
    'stawberry': 'strawberry',
    'strawbery': 'strawberry',
    'bluberry': 'blueberry',
    'bluebarry': 'blueberry',
    'oragne': 'orange',
    'ornage': 'orange',
    'pineaple': 'pineapple',
    'pinneapple': 'pineapple',
    'watermellon': 'watermelon',
    'watermelen': 'watermelon',
    'cucmber': 'cucumber',
    'cucmumber': 'cucumber',
    'chedder': 'cheddar',
    'chedar': 'cheddar',
    'parmasan': 'parmesan',
    'parmasen': 'parmesan',
    'parsely': 'parsley',
    'parsly': 'parsley',
    'cinamon': 'cinnamon',
    'cinnamom': 'cinnamon',
    'cabage': 'cabbage',
    'cabege': 'cabbage',
    'carot': 'carrot',
    'carott': 'carrot',
    'onoin': 'onion',
    'oinon': 'onion',
    'mushrrom': 'mushroom',
    'mushrom': 'mushroom',
    'quinua': 'quinoa',
    'quiona': 'quinoa',
    'lentils': 'lentil',
}

def normalize_search_query(query: str) -> list:
    """Normalize query: fix typos and expand synonyms. Returns list of search terms."""
    query_lower = query.lower().strip()
    
    # Fix typos first
    corrected = TYPO_CORRECTIONS.get(query_lower, query_lower)
    
    # Get synonyms (include original term)
    search_terms = [corrected]
    if corrected in FOOD_SYNONYMS:
        search_terms.extend(FOOD_SYNONYMS[corrected])
    
    # Also check if original (uncorrected) has synonyms
    if query_lower != corrected and query_lower in FOOD_SYNONYMS:
        search_terms.extend(FOOD_SYNONYMS[query_lower])
    
    return list(set(search_terms))  # Remove duplicates

@app.get("/api/foods")
async def search_foods(q: str = "", query: str = "", limit: int = 50, current_user: dict = Depends(get_current_user)):
    """
    Search for foods by name (Supabase RLS-compatible).
    
    Returns:
    - Public foods (user_id IS NULL) from db.foods
    - User's custom foods (user_id = current user) from db.user_custom_foods
    
    RLS-equivalent: SELECT allowed if user_id = auth.uid() OR user_id IS NULL
    """
    user_id = current_user["user_id"]
    
    # Support both 'q' and 'query' parameters for backward compatibility
    query = q or query
    
    # Check if query contains pork keywords
    if query and contains_pork(query):
        raise HTTPException(status_code=400, detail=PORK_ERROR_MESSAGE)
    
    # Search global foods (db.foods - user_id IS NULL implicitly)
    if not query:
        # Return common staple foods first when no query
        global_foods = await db.foods.find({}, {"_id": 0}).to_list(length=500)
    else:
        # State keywords that should filter, not expand the search
        state_keywords = {'raw', 'dry', 'uncooked', 'cooked', 'boiled', 'baked', 'grilled'}
        
        query_words = query.strip().lower().split()
        
        # Separate food terms from state terms
        food_terms = []
        state_terms = []
        for word in query_words:
            # Check if it's a state keyword or synonym of one
            normalized = normalize_search_query(word)
            if word in state_keywords or any(t in state_keywords for t in normalized):
                state_terms.extend(normalized)
            else:
                food_terms.extend(normalized)
        
        # Build the query: food terms are required, state terms filter
        if food_terms:
            # Search for foods matching ANY food term
            regex_patterns = [{"name": {"$regex": term, "$options": "i"}} for term in food_terms]
            global_foods = await db.foods.find({"$or": regex_patterns}, {"_id": 0}).to_list(length=500)
            
            # If state terms specified, filter to only those states
            if state_terms:
                def matches_state(food_name: str) -> bool:
                    name_lower = food_name.lower()
                    return any(state in name_lower for state in state_terms)
                global_foods = [f for f in global_foods if matches_state(f.get('name', ''))]
        else:
            # Only state terms - search by state
            regex_patterns = [{"name": {"$regex": term, "$options": "i"}} for term in state_terms]
            global_foods = await db.foods.find({"$or": regex_patterns}, {"_id": 0}).to_list(length=500)
    
    # Search user's custom foods (user_id = current user)
    user_custom_foods = []
    if query:
        # Search user's custom foods by name
        user_custom_foods = await db.user_custom_foods.find(
            {
                "$or": [{"user_id": user_id}, {"owner_user_id": user_id}],
                "name": {"$regex": query, "$options": "i"}
            },
            {"_id": 0}
        ).to_list(length=100)
    else:
        # Return all user's custom foods when no query
        user_custom_foods = await db.user_custom_foods.find(
            {"$or": [{"user_id": user_id}, {"owner_user_id": user_id}]},
            {"_id": 0}
        ).to_list(length=100)
    
    # Mark custom foods and add to results
    for food in user_custom_foods:
        food["is_user_custom"] = True
        food["custom_label"] = "Custom (you)"
        food["source"] = "user_custom"
    
    # Combine results: user's custom foods + global foods
    all_foods = user_custom_foods + global_foods
    
    # Filter out any pork products from results
    filtered_foods = [food for food in all_foods if not contains_pork(food.get("name", ""))]
    
    # Apply professional search prioritization
    query_lower = query.lower().strip()
    
    # Check if user specified a state
    user_wants_raw = any(s in query_lower for s in ['raw', 'dry', 'uncooked'])
    user_wants_cooked = any(s in query_lower for s in ['cooked', 'boiled', 'baked', 'grilled'])
    
    # Common/staple foods get priority boost
    staple_keywords = ['rice', 'pasta', 'oat', 'potato', 'chicken', 'egg', 'milk', 'yogurt', 'bread', 'banana', 'apple']
    
    # Plain/basic variants get priority over flavored
    plain_keywords = ['plain', '(raw)', '(dry)', 'non-fat', 'skim']
    flavored_keywords = ['vanilla', 'strawberry', 'chocolate', 'flavored', 'sweetened']
    
    def calculate_priority(food):
        name = food.get('name', '')
        name_lower = name.lower()
        score = 0
        
        # 0. User's custom foods get highest priority
        if food.get('is_user_custom'):
            score += 2000
        
        # 1. Exact match gets highest priority
        if query_lower and query_lower == name_lower:
            score += 1000
        
        # 2. Starts with query (strong match)
        if query_lower and name_lower.startswith(query_lower):
            score += 500
        
        # 3. Word boundary match (e.g., "rice" in "White Rice")
        if query_lower:
            words = name_lower.replace('(', ' ').replace(')', ' ').replace(',', ' ').split()
            if query_lower in words:
                score += 300
        
        # 4. State preference based on user query
        is_raw = any(s in name_lower for s in ['(raw)', '(dry)'])
        is_cooked = any(s in name_lower for s in ['(cooked)', '(boiled)', '(baked)', '(grilled)'])
        
        if user_wants_raw and is_raw:
            score += 200
        elif user_wants_cooked and is_cooked:
            score += 200
        elif not user_wants_raw and not user_wants_cooked:
            # Default: raw first (standard nutrition reference)
            if is_raw:
                score += 100
            elif is_cooked:
                score += 50
        
        # 5. Staple foods get priority
        if any(kw in name_lower for kw in staple_keywords):
            score += 80
        
        # 6. Plain/basic variants before flavored
        if any(kw in name_lower for kw in plain_keywords):
            score += 40
        if any(kw in name_lower for kw in flavored_keywords):
            score -= 30
        
        # 7. Complete nutrition data bonus
        has_macros = all([
            food.get('calories_per_100g') is not None,
            food.get('protein_per_100g') is not None,
            food.get('carbs_per_100g') is not None,
            food.get('fats_per_100g') is not None
        ])
        if has_macros:
            score += 20
        
        # 8. Shorter names (less specific) often more common
        if len(name) < 25:
            score += 10
        
        return score
    
    # Sort by priority score (descending), then alphabetically
    sorted_foods = sorted(filtered_foods, key=lambda f: (-calculate_priority(f), f.get('name', '')))
    
    # Dev-only log
    if os.environ.get("DEBUG_RLS"):
        custom_count = len([f for f in sorted_foods[:limit] if f.get('is_user_custom')])
        logger.debug(f"[RLS] Food search: user_id={user_id}, query='{query}', custom_foods={custom_count}, total={len(sorted_foods[:limit])}")
    
    return sorted_foods[:limit]

# Get single food
@app.get("/api/foods/{food_id}")
async def get_food(food_id: str, current_user: dict = Depends(get_current_user)):
    """Get a specific food by ID"""
    food = await db.foods.find_one({"food_id": food_id})
    if not food:
        raise HTTPException(status_code=404, detail="Food not found")
    return convert_objectid_to_str(food)

# Helper function to calculate daily totals (server-side source of truth)
async def calculate_daily_totals(user_id: str, date: str) -> dict:
    """Calculate daily totals server-side - single source of truth"""
    entries = await db.diary_entries.find({
        "user_id": user_id,
        "date": date
    }).to_list(length=1000)
    
    totals = {
        "calories": round(sum(e.get("calories", 0) for e in entries)),  # 0 decimals
        "protein": round(sum(e.get("protein", 0) for e in entries), 1),  # 1 decimal
        "carbs": round(sum(e.get("carbs", 0) for e in entries), 1),
        "fats": round(sum(e.get("fats", 0) for e in entries), 1),
        "fiber": round(sum(e.get("fiber", 0) for e in entries), 1),
        "entry_count": len(entries),
        # Micronutrients (skip if not present on food)
        "sodium": round(sum(e.get("sodium", 0) for e in entries), 1),  # mg
        "potassium": round(sum(e.get("potassium", 0) for e in entries), 1),  # mg
        "calcium": round(sum(e.get("calcium", 0) for e in entries), 1),  # mg
        "iron": round(sum(e.get("iron", 0) for e in entries), 1),  # mg
        "magnesium": round(sum(e.get("magnesium", 0) for e in entries), 1),  # mg
        "vitamin_c": round(sum(e.get("vitamin_c", 0) for e in entries), 1),  # mg
        "vitamin_d": round(sum(e.get("vitamin_d", 0) for e in entries), 1),  # mcg
        "vitamin_b12": round(sum(e.get("vitamin_b12", 0) for e in entries), 2)  # mcg
    }
    return totals

# Add Meal Entry to Diary
@app.post("/api/diary/entry")
async def add_meal_entry(entry: MealEntryCreate, request: Request, current_user: dict = Depends(get_current_user)):
    """Add a food entry to the diary with full idempotency protection.
    
    Backend is single source of truth:
    - All calculations done server-side
    - Idempotency prevents duplicates
    - Returns recalculated daily totals
    """
    user_id = current_user["user_id"]
    
    # Check source from body OR header (redundant for reliability)
    source = entry.source or request.headers.get("X-Source", "manual")
    
    # Check FREE tier limits ONLY for quick_lookup source
    # Normal Add Food (source != "quick_lookup") remains unlimited
    if source == "quick_lookup":
        if await is_free_plan(user_id):
            limit_check = await check_quick_add_limit(user_id)
            if not limit_check["allowed"]:
                logger.warning(f"[RATE_LIMIT] Quick add limit blocked for user {user_id}")
                # Audit log: limit blocked
                log_limit_blocked(
                    user_id=user_id,
                    reason_code="FREE_QUICKADD_LIMIT",
                    route="/api/diary/entry",
                    plan="free"
                )
                raise HTTPException(
                    status_code=403,
                    detail={
                        "code": "FREE_QUICKADD_LIMIT",
                        "message": limit_check["message"]
                    }
                )
    
    # Technical rate limit for diary writes (Free users only) - prevents spam/automation
    if await is_free_plan(user_id):
        rate_check = await check_diary_write_rate_limit(user_id)
        if not rate_check["allowed"]:
            raise HTTPException(
                status_code=429,
                detail={
                    "code": rate_check["reason"],
                    "message": rate_check["message"]
                }
            )
    
    # VALIDATION: Reject grams <= 0
    if entry.grams <= 0:
        logger.warning(f"[DIARY] Rejected entry with invalid grams: {entry.grams}")
        raise HTTPException(status_code=400, detail="Grams must be greater than 0")
    
    # Anti-duplicate check (detect same submission within 3 seconds)
    food_identifier = entry.food_id or entry.custom_food_name or "unknown"
    dedup_check = await check_duplicate_diary_entry(user_id, entry.date, food_identifier, entry.grams, entry.meal_type)
    if dedup_check["is_duplicate"]:
        raise HTTPException(
            status_code=409,
            detail={
                "code": dedup_check["reason"],
                "message": dedup_check["message"]
            }
        )
    
    # Use client_request_id as primary, fall back to idempotency_key for backward compat
    request_id = entry.client_request_id or entry.idempotency_key
    
    # 1. IDEMPOTENCY: Check client_request_id first (primary mechanism)
    if request_id:
        existing = await db.diary_entries.find_one({
            "user_id": user_id,
            "client_request_id": request_id
        }, {"_id": 0})
        if existing:
            logger.info(f"[IDEMPOTENCY] Returning existing entry for request_id: {request_id}")
            # Return with current daily totals
            daily_totals = await calculate_daily_totals(user_id, existing["date"])
            result = convert_objectid_to_str(existing)
            result["daily_totals"] = daily_totals
            return result
        
        # Also check legacy idempotency_key field for backward compatibility
        existing_legacy = await db.diary_entries.find_one({
            "user_id": user_id,
            "idempotency_key": request_id
        }, {"_id": 0})
        if existing_legacy:
            logger.info(f"[IDEMPOTENCY] Returning existing entry for legacy key: {request_id}")
            daily_totals = await calculate_daily_totals(user_id, existing_legacy["date"])
            result = convert_objectid_to_str(existing_legacy)
            result["daily_totals"] = daily_totals
            return result
    
    # 2. FALLBACK DEDUPE: check for duplicate within 5 seconds
    now = datetime.utcnow()
    five_seconds_ago = (now - timedelta(seconds=5)).isoformat()
    food_name = entry.custom_food_name or entry.food_id or "unknown"
    
    duplicate = await db.diary_entries.find_one({
        "user_id": user_id,
        "date": entry.date,
        "custom_food_name": entry.custom_food_name,
        "grams": entry.grams,
        "created_at": {"$gte": five_seconds_ago}
    }, {"_id": 0})
    
    if duplicate:
        logger.info(f"[DEDUPE] Returning duplicate entry for {food_name} ({entry.grams}g) created within 5s")
        daily_totals = await calculate_daily_totals(user_id, duplicate["date"])
        result = convert_objectid_to_str(duplicate)
        result["daily_totals"] = daily_totals
        return result
    
    # 3. SERVER-SIDE CALCULATIONS: Round calories to 0 decimals, macros to 1 decimal
    entry_id = str(uuid.uuid4())
    meal_entry = {
        "entry_id": entry_id,
        "user_id": user_id,
        "date": entry.date,
        "meal_type": entry.meal_type,
        "food_id": entry.food_id,
        "custom_food_name": entry.custom_food_name,
        "grams": round(entry.grams, 1),
        "calories": round(entry.calories),  # 0 decimals
        "protein": round(entry.protein, 1),  # 1 decimal
        "carbs": round(entry.carbs, 1),
        "fats": round(entry.fats, 1),
        "fiber": round(entry.fiber, 1) if entry.fiber else 0,
        "sugar": round(entry.sugar, 1) if entry.sugar is not None else None,  # NULL-safe
        # Micronutrients (store if provided, default to 0)
        "sodium": round(entry.sodium, 1) if entry.sodium else 0,
        "potassium": round(entry.potassium, 1) if entry.potassium else 0,
        "calcium": round(entry.calcium, 1) if entry.calcium else 0,
        "iron": round(entry.iron, 1) if entry.iron else 0,
        "magnesium": round(entry.magnesium, 1) if entry.magnesium else 0,
        "vitamin_c": round(entry.vitamin_c, 1) if entry.vitamin_c else 0,
        "vitamin_d": round(entry.vitamin_d, 1) if entry.vitamin_d else 0,
        "vitamin_b12": round(entry.vitamin_b12, 2) if entry.vitamin_b12 else 0,
        "source": entry.source,
        "client_request_id": request_id,
        "idempotency_key": request_id,
        "client_ts": entry.client_ts,
        "created_at": now.isoformat()
    }
    
    # Get allergens: first try database lookup, then name-based mapping
    food_allergens = []
    if entry.food_id:
        food_doc = await db.foods.find_one({"food_id": entry.food_id}, {"allergens": 1})
        if food_doc and food_doc.get("allergens"):
            food_allergens = [a.lower().strip() for a in food_doc["allergens"]]
    if not food_allergens:
        food_allergens = get_food_allergens(entry.custom_food_name or entry.food_id or "")
    meal_entry["allergens"] = food_allergens
    
    await db.diary_entries.insert_one(meal_entry)
    logger.info(f"[DIARY:CREATE] New entry: {food_name} ({entry.grams}g) | cal:{meal_entry['calories']} p:{meal_entry['protein']} c:{meal_entry['carbs']} f:{meal_entry['fats']} | request_id: {request_id}")
    
    # Audit log: diary entry created
    log_diary_entry(
        event_type="create",
        user_id=user_id,
        entry_id=entry_id,
        food_name=food_name
    )
    
    # Calculate and return daily totals
    daily_totals = await calculate_daily_totals(user_id, entry.date)
    result = convert_objectid_to_str(meal_entry)
    result["daily_totals"] = daily_totals
    return result

# Get calorie average for period (MUST be before diary/{date} route)
@app.get("/api/diary/average-calories")
async def get_average_calories(days: int = 7, week_start: str = None, current_user: dict = Depends(get_current_user)):
    """Get average daily calories for the last N days or a specific week"""
    
    if week_start:
        # Use specific week range (Monday to Sunday = 7 calendar days)
        start_date_obj = datetime.strptime(week_start, "%Y-%m-%d")
        end_date_obj = start_date_obj + timedelta(days=6)
        start_date = week_start
        end_date = end_date_obj.strftime("%Y-%m-%d")
        
        # Get all entries for that week
        entries = await db.diary_entries.find({
            "user_id": current_user["user_id"],
            "date": {"$gte": start_date, "$lte": end_date}
        }).to_list(length=1000)
        
        # Group by date
        daily_totals = {}
        for entry in entries:
            date = entry["date"]
            if date not in daily_totals:
                daily_totals[date] = 0
            daily_totals[date] += entry.get("calories", 0)
        
        # Calculate total calories for the week
        total_calories = sum(daily_totals.values())
        
        # Count days tracked (days with > 0 calories)
        days_tracked = len([cal for cal in daily_totals.values() if cal > 0])
        
        # Average over all 7 calendar days (not just tracked days)
        average = total_calories / 7
        
        return {
            "average_calories": round(average, 1),
            "days_tracked": days_tracked,
            "daily_totals": daily_totals
        }
    else:
        # Use rolling N days (old behavior)
        start_date = (datetime.utcnow() - timedelta(days=days)).strftime("%Y-%m-%d")
        
        entries = await db.diary_entries.find({
            "user_id": current_user["user_id"],
            "date": {"$gte": start_date}
        }).to_list(length=1000)
        
        # Group by date
        daily_totals = {}
        for entry in entries:
            date = entry["date"]
            if date not in daily_totals:
                daily_totals[date] = 0
            daily_totals[date] += entry.get("calories", 0)
        
        if not daily_totals:
            return {"average_calories": 0, "days_tracked": 0}
        
        average = sum(daily_totals.values()) / len(daily_totals)
        
        return {
            "average_calories": round(average, 1),
            "days_tracked": len(daily_totals),
            "daily_totals": daily_totals
        }


# Get week consistency - optimized single-query endpoint
@app.get("/api/diary/week-consistency")
async def get_week_consistency(current_user: dict = Depends(get_current_user)):
    """Get how many days in the current week have food logged.
    
    Single efficient query instead of 7 separate calls.
    Returns days_logged (0-7) and days in the week.
    """
    user_id = current_user["user_id"]
    
    # Calculate current week's Monday and Sunday
    today = datetime.now(timezone.utc)
    day_of_week = today.weekday()  # Monday = 0, Sunday = 6
    monday = today - timedelta(days=day_of_week)
    sunday = monday + timedelta(days=6)
    
    start_date = monday.strftime("%Y-%m-%d")
    end_date = sunday.strftime("%Y-%m-%d")
    
    # Single aggregation query to get distinct dates with entries
    pipeline = [
        {
            "$match": {
                "user_id": user_id,
                "date": {"$gte": start_date, "$lte": end_date}
            }
        },
        {
            "$group": {
                "_id": "$date"
            }
        },
        {
            "$count": "days_with_entries"
        }
    ]
    
    result = await db.diary_entries.aggregate(pipeline).to_list(length=1)
    days_logged = result[0]["days_with_entries"] if result else 0
    
    return {
        "days_logged": days_logged,
        "total_days": 7,
        "week_start": start_date,
        "week_end": end_date
    }


# Get weekly totals - server-side source of truth
@app.get("/api/diary/weekly-totals")
async def get_weekly_totals(week_start: str, current_user: dict = Depends(get_current_user)):
    """Get weekly totals calculated server-side.
    
    Backend is single source of truth for all calculations.
    Returns daily breakdown and weekly summary.
    """
    user_id = current_user["user_id"]
    
    # Calculate week range (Monday to Sunday)
    start_date_obj = datetime.strptime(week_start, "%Y-%m-%d")
    end_date_obj = start_date_obj + timedelta(days=6)
    end_date = end_date_obj.strftime("%Y-%m-%d")
    
    # Get all entries for the week
    entries = await db.diary_entries.find({
        "user_id": user_id,
        "date": {"$gte": week_start, "$lte": end_date}
    }).to_list(length=1000)
    
    # Initialize daily breakdown
    daily_breakdown = {}
    for i in range(7):
        day = (start_date_obj + timedelta(days=i)).strftime("%Y-%m-%d")
        daily_breakdown[day] = {
            "calories": 0,
            "protein": 0,
            "carbs": 0,
            "fats": 0,
            "entry_count": 0,
            # Micronutrients
            "sodium": 0,
            "potassium": 0,
            "calcium": 0,
            "iron": 0,
            "magnesium": 0,
            "vitamin_c": 0,
            "vitamin_d": 0,
            "vitamin_b12": 0,
            # Track if any micronutrient data exists for this day
            "has_micro_data": False
        }
    
    # Accumulate daily totals
    for entry in entries:
        day = entry.get("date")
        if day in daily_breakdown:
            daily_breakdown[day]["calories"] += entry.get("calories", 0)
            daily_breakdown[day]["protein"] += entry.get("protein", 0)
            daily_breakdown[day]["carbs"] += entry.get("carbs", 0)
            daily_breakdown[day]["fats"] += entry.get("fats", 0)
            daily_breakdown[day]["entry_count"] += 1
            
            # Micronutrients: Check BOTH top-level AND nested 'micronutrients' object
            # Some entries store micros at top level, others in nested object
            nested_micros = entry.get("micronutrients", {}) or {}
            
            # Get value from top-level first, fall back to nested
            sodium_val = entry.get("sodium") or nested_micros.get("sodium") or 0
            potassium_val = entry.get("potassium") or nested_micros.get("potassium") or 0
            calcium_val = entry.get("calcium") or nested_micros.get("calcium") or 0
            iron_val = entry.get("iron") or nested_micros.get("iron") or 0
            magnesium_val = entry.get("magnesium") or nested_micros.get("magnesium") or 0
            vitamin_c_val = entry.get("vitamin_c") or nested_micros.get("vitamin_c") or 0
            vitamin_d_val = entry.get("vitamin_d") or nested_micros.get("vitamin_d") or 0
            vitamin_b12_val = entry.get("vitamin_b12") or nested_micros.get("vitamin_b12") or 0
            
            daily_breakdown[day]["sodium"] += sodium_val
            daily_breakdown[day]["potassium"] += potassium_val
            daily_breakdown[day]["calcium"] += calcium_val
            daily_breakdown[day]["iron"] += iron_val
            daily_breakdown[day]["magnesium"] += magnesium_val
            daily_breakdown[day]["vitamin_c"] += vitamin_c_val
            daily_breakdown[day]["vitamin_d"] += vitamin_d_val
            daily_breakdown[day]["vitamin_b12"] += vitamin_b12_val
            
            # Check if entry has any micronutrient data (from either source)
            has_any_micro = any([sodium_val, potassium_val, calcium_val, iron_val, 
                                 magnesium_val, vitamin_c_val, vitamin_d_val, vitamin_b12_val])
            if has_any_micro:
                daily_breakdown[day]["has_micro_data"] = True
    
    # Apply rounding to daily totals
    for day in daily_breakdown:
        daily_breakdown[day]["calories"] = round(daily_breakdown[day]["calories"])
        daily_breakdown[day]["protein"] = round(daily_breakdown[day]["protein"], 1)
        daily_breakdown[day]["carbs"] = round(daily_breakdown[day]["carbs"], 1)
        daily_breakdown[day]["fats"] = round(daily_breakdown[day]["fats"], 1)
        # Round micronutrients
        daily_breakdown[day]["sodium"] = round(daily_breakdown[day]["sodium"], 1)
        daily_breakdown[day]["potassium"] = round(daily_breakdown[day]["potassium"], 1)
        daily_breakdown[day]["calcium"] = round(daily_breakdown[day]["calcium"], 1)
        daily_breakdown[day]["iron"] = round(daily_breakdown[day]["iron"], 2)
        daily_breakdown[day]["magnesium"] = round(daily_breakdown[day]["magnesium"], 1)
        daily_breakdown[day]["vitamin_c"] = round(daily_breakdown[day]["vitamin_c"], 1)
        daily_breakdown[day]["vitamin_d"] = round(daily_breakdown[day]["vitamin_d"], 2)
        daily_breakdown[day]["vitamin_b12"] = round(daily_breakdown[day]["vitamin_b12"], 2)
    
    # Calculate weekly totals
    weekly_totals = {
        "calories": round(sum(d["calories"] for d in daily_breakdown.values())),
        "protein": round(sum(d["protein"] for d in daily_breakdown.values()), 1),
        "carbs": round(sum(d["carbs"] for d in daily_breakdown.values()), 1),
        "fats": round(sum(d["fats"] for d in daily_breakdown.values()), 1),
        "total_entries": sum(d["entry_count"] for d in daily_breakdown.values()),
        # Micronutrient weekly totals
        "sodium": round(sum(d["sodium"] for d in daily_breakdown.values()), 1),
        "potassium": round(sum(d["potassium"] for d in daily_breakdown.values()), 1),
        "calcium": round(sum(d["calcium"] for d in daily_breakdown.values()), 1),
        "iron": round(sum(d["iron"] for d in daily_breakdown.values()), 2),
        "magnesium": round(sum(d["magnesium"] for d in daily_breakdown.values()), 1),
        "vitamin_c": round(sum(d["vitamin_c"] for d in daily_breakdown.values()), 1),
        "vitamin_d": round(sum(d["vitamin_d"] for d in daily_breakdown.values()), 2),
        "vitamin_b12": round(sum(d["vitamin_b12"] for d in daily_breakdown.values()), 2)
    }
    
    # Count days with entries (for micronutrient averaging)
    days_tracked = sum(1 for d in daily_breakdown.values() if d["entry_count"] > 0)
    days_with_micro_data = sum(1 for d in daily_breakdown.values() if d["has_micro_data"])
    
    # Calculate daily averages (based on days tracked, not 7 days)
    avg_divisor = max(days_tracked, 1)  # Avoid division by zero
    daily_averages = {
        "calories": round(weekly_totals["calories"] / 7),
        "protein": round(weekly_totals["protein"] / 7, 1),
        "carbs": round(weekly_totals["carbs"] / 7, 1),
        "fats": round(weekly_totals["fats"] / 7, 1)
    }
    
    # Micronutrient daily averages (based on days with data)
    micro_avg_divisor = max(days_with_micro_data, 1)
    micronutrient_averages = {
        "sodium": round(weekly_totals["sodium"] / micro_avg_divisor, 1) if days_with_micro_data > 0 else None,
        "potassium": round(weekly_totals["potassium"] / micro_avg_divisor, 1) if days_with_micro_data > 0 else None,
        "calcium": round(weekly_totals["calcium"] / micro_avg_divisor, 1) if days_with_micro_data > 0 else None,
        "iron": round(weekly_totals["iron"] / micro_avg_divisor, 2) if days_with_micro_data > 0 else None,
        "magnesium": round(weekly_totals["magnesium"] / micro_avg_divisor, 1) if days_with_micro_data > 0 else None,
        "vitamin_c": round(weekly_totals["vitamin_c"] / micro_avg_divisor, 1) if days_with_micro_data > 0 else None,
        "vitamin_d": round(weekly_totals["vitamin_d"] / micro_avg_divisor, 2) if days_with_micro_data > 0 else None,
        "vitamin_b12": round(weekly_totals["vitamin_b12"] / micro_avg_divisor, 2) if days_with_micro_data > 0 else None,
        "days_with_data": days_with_micro_data
    }
    
    return {
        "week_start": week_start,
        "week_end": end_date,
        "daily_breakdown": daily_breakdown,
        "weekly_totals": weekly_totals,
        "daily_averages": daily_averages,
        "micronutrient_averages": micronutrient_averages,
        "days_tracked": days_tracked
    }

# Get Diary for a specific date
@app.get("/api/diary/{date}")
async def get_diary(date: str, current_user: dict = Depends(get_current_user)):
    """Get all entries for a specific date with server-calculated totals.
    
    Backend is single source of truth for all calculations.
    """
    user_id = current_user["user_id"]
    
    entries = await db.diary_entries.find({
        "user_id": user_id,
        "date": date
    }).to_list(length=1000)
    
    # SERVER-SIDE CALCULATION: Totals with proper rounding
    # Sugar: sum only entries with non-null sugar values (NULL-safe)
    sugar_values = [e.get("sugar") for e in entries if e.get("sugar") is not None]
    sugar_total = round(sum(sugar_values), 1) if sugar_values else None
    
    totals = {
        "calories": round(sum(e.get("calories", 0) for e in entries)),  # 0 decimals
        "protein": round(sum(e.get("protein", 0) for e in entries), 1),  # 1 decimal
        "carbs": round(sum(e.get("carbs", 0) for e in entries), 1),
        "fats": round(sum(e.get("fats", 0) for e in entries), 1),
        "fiber": round(sum(e.get("fiber", 0) for e in entries), 1),
        "sugar": sugar_total,  # NULL if no entries have sugar data
        "entry_count": len(entries),
        # Micronutrients (skip if not present on food - defaults to 0)
        "sodium": round(sum(e.get("sodium", 0) for e in entries), 1),  # mg
        "potassium": round(sum(e.get("potassium", 0) for e in entries), 1),  # mg
        "calcium": round(sum(e.get("calcium", 0) for e in entries), 1),  # mg
        "iron": round(sum(e.get("iron", 0) for e in entries), 1),  # mg
        "magnesium": round(sum(e.get("magnesium", 0) for e in entries), 1),  # mg
        "vitamin_c": round(sum(e.get("vitamin_c", 0) for e in entries), 1),  # mg
        "vitamin_d": round(sum(e.get("vitamin_d", 0) for e in entries), 1),  # mcg
        "vitamin_b12": round(sum(e.get("vitamin_b12", 0) for e in entries), 2)  # mcg
    }
    
    # Group by meal type with per-meal subtotals
    meals = {
        "breakfast": [],
        "lunch": [],
        "dinner": [],
        "snack": []
    }
    meal_totals = {
        "breakfast": {"calories": 0, "protein": 0, "carbs": 0, "fats": 0},
        "lunch": {"calories": 0, "protein": 0, "carbs": 0, "fats": 0},
        "dinner": {"calories": 0, "protein": 0, "carbs": 0, "fats": 0},
        "snack": {"calories": 0, "protein": 0, "carbs": 0, "fats": 0}
    }
    
    for entry in entries:
        meal_type = entry.get("meal_type", "snack")
        if meal_type not in meals:
            meal_type = "snack"
        meals[meal_type].append(entry)
        # Accumulate meal totals
        meal_totals[meal_type]["calories"] += entry.get("calories", 0)
        meal_totals[meal_type]["protein"] += entry.get("protein", 0)
        meal_totals[meal_type]["carbs"] += entry.get("carbs", 0)
        meal_totals[meal_type]["fats"] += entry.get("fats", 0)
    
    # Round meal totals
    for mt in meal_totals:
        meal_totals[mt]["calories"] = round(meal_totals[mt]["calories"])
        meal_totals[mt]["protein"] = round(meal_totals[mt]["protein"], 1)
        meal_totals[mt]["carbs"] = round(meal_totals[mt]["carbs"], 1)
        meal_totals[mt]["fats"] = round(meal_totals[mt]["fats"], 1)
    
    # Normalize timestamps in entries for proper JS timezone handling
    normalized_entries = [normalize_entry_timestamps(e) for e in entries]
    normalized_meals = {k: [normalize_entry_timestamps(e) for e in v] for k, v in meals.items()}
    
    # Get nutritionist note for this date
    nutritionist_note = await db.nutritionist_notes.find_one(
        {"user_id": user_id, "date": date},
        {"_id": 0, "user_id": 0, "note_id": 0}
    )
    
    # Get water intake for this date (using water_entries - same as PDF export)
    water_entry = await db.water_entries.find_one(
        {"user_id": user_id, "date": date},
        {"_id": 0}
    )
    water_ml = water_entry.get("amount_ml", 0) if water_entry else 0
    
    # Calculate hydration data (same logic as PDF export)
    estimated_water_from_foods = compute_estimated_food_water_ml(entries)
    total_hydration_ml = water_ml + estimated_water_from_foods
    
    # Get water goal from user profile
    user = await db.users.find_one({"user_id": user_id}, {"_id": 0, "profile": 1, "plan": 1})
    profile = user.get("profile", {}) if user else {}
    custom_water_goal = profile.get("water_goal_ml")
    weight_kg = profile.get("weight") or profile.get("weightKg") or 0
    default_water_goal = calculate_default_water_goal_ml(weight_kg)
    water_goal_ml = custom_water_goal if custom_water_goal else default_water_goal
    
    hydration = {
        "logged_water_ml": water_ml,
        "estimated_food_water_ml": estimated_water_from_foods,
        "total_hydration_ml": total_hydration_ml,
        "water_goal_ml": water_goal_ml,
        "water_goal_is_custom": custom_water_goal is not None
    }
    
    return {
        "date": date,
        "entries": convert_objectid_to_str(normalized_entries),
        "meals": convert_objectid_to_str(normalized_meals),
        "meal_totals": meal_totals,
        "totals": totals,
        "nutritionist_note": nutritionist_note,
        "water_ml": water_ml,
        "hydration": hydration
    }

# Update Meal Entry
@app.put("/api/diary/entry/{entry_id}")
async def update_meal_entry(entry_id: str, update: MealEntryUpdate, current_user: dict = Depends(get_current_user)):
    """Update entry (grams or meal_type) and recalculate macros if needed.
    
    Backend is single source of truth:
    - Validates grams > 0 (if provided)
    - Validates meal_type is valid (if provided)
    - Verifies user ownership (403 if not owner)
    - Recalculates all macros server-side (if grams changed)
    - Returns updated entry + recalculated daily totals
    """
    user_id = current_user["user_id"]
    
    # Technical rate limit for diary writes (Free users only)
    if await is_free_plan(user_id):
        rate_check = await check_diary_write_rate_limit(user_id)
        if not rate_check["allowed"]:
            raise HTTPException(
                status_code=429,
                detail={
                    "code": rate_check["reason"],
                    "message": rate_check["message"]
                }
            )
    
    # First check if entry exists at all
    entry = await db.diary_entries.find_one({"entry_id": entry_id})
    
    if not entry:
        raise HTTPException(status_code=404, detail="Entry not found")
    
    # AUTHORIZATION: Verify user owns this entry
    if entry.get("user_id") != user_id:
        logger.warning(f"[DIARY:UPDATE] Unauthorized access attempt by {user_id} on entry {entry_id}")
        raise HTTPException(status_code=403, detail="You do not have permission to modify this entry")
    
    # Handle meal_type update only
    if update.meal_type and not update.grams:
        valid_meal_types = ['breakfast', 'lunch', 'dinner', 'snack']
        if update.meal_type not in valid_meal_types:
            raise HTTPException(status_code=400, detail=f"Invalid meal_type. Must be one of: {', '.join(valid_meal_types)}")
        
        await db.diary_entries.update_one(
            {"entry_id": entry_id},
            {"$set": {"meal_type": update.meal_type}}
        )
        
        return {"success": True, "meal_type": update.meal_type}
    
    # Handle grams update (existing logic)
    if not update.grams:
        raise HTTPException(status_code=400, detail="Either grams or meal_type must be provided")
    
    # VALIDATION: Reject grams <= 0
    if update.grams <= 0:
        logger.warning(f"[DIARY:UPDATE] Rejected invalid grams: {update.grams}")
        raise HTTPException(status_code=400, detail="Grams must be greater than 0")
    
    old_grams = entry["grams"]
    old_calories = entry["calories"]
    food_name = entry.get("custom_food_name") or entry.get("food_id") or "unknown"
    
    # SERVER-SIDE CALCULATION: Recalculate macros
    if entry.get("food_id"):
        food = await db.foods.find_one({"food_id": entry["food_id"]})
        if food:
            # Recalculate from per-100g values
            ratio = update.grams / 100
            new_calories = food["calories_per_100g"] * ratio
            new_protein = food["protein_per_100g"] * ratio
            new_carbs = food["carbs_per_100g"] * ratio
            new_fats = food["fats_per_100g"] * ratio
        else:
            # Food not found, scale proportionally
            ratio = update.grams / entry["grams"] if entry["grams"] > 0 else 1
            new_calories = entry["calories"] * ratio
            new_protein = entry["protein"] * ratio
            new_carbs = entry["carbs"] * ratio
            new_fats = entry["fats"] * ratio
    else:
        # Custom food - scale proportionally
        ratio = update.grams / entry["grams"] if entry["grams"] > 0 else 1
        new_calories = entry["calories"] * ratio
        new_protein = entry["protein"] * ratio
        new_carbs = entry["carbs"] * ratio
        new_fats = entry["fats"] * ratio
    
    # Apply proper rounding: calories 0 decimals, macros 1 decimal
    new_grams = round(update.grams, 1)
    new_calories = round(new_calories)
    new_protein = round(new_protein, 1)
    new_carbs = round(new_carbs, 1)
    new_fats = round(new_fats, 1)
    
    # Update entry
    await db.diary_entries.update_one(
        {"entry_id": entry_id},
        {"$set": {
            "grams": new_grams,
            "calories": new_calories,
            "protein": new_protein,
            "carbs": new_carbs,
            "fats": new_fats,
            "updated_at": datetime.utcnow().isoformat()
        }}
    )
    
    logger.info(f"[DIARY:UPDATE] Entry {entry_id}: {food_name} | {old_grams}g→{new_grams}g | cal:{old_calories}→{new_calories}")
    
    # Audit log: diary entry updated
    log_diary_entry(
        event_type="update",
        user_id=user_id,
        entry_id=entry_id,
        food_name=food_name
    )
    
    # Fetch updated entry and calculate daily totals
    updated_entry = await db.diary_entries.find_one({"entry_id": entry_id}, {"_id": 0})
    daily_totals = await calculate_daily_totals(user_id, entry["date"])
    
    result = convert_objectid_to_str(updated_entry)
    result["daily_totals"] = daily_totals
    return result

# Delete Meal Entry
@app.post("/api/diary/analyze-day")
async def analyze_day(request: dict, current_user: dict = Depends(get_current_user)):
    """Analyze a day's nutrition with AI and provide actionable feedback"""
    try:
        date = request.get("date")
        if not date:
            raise HTTPException(status_code=400, detail="Date is required")
        
        logger.info(f"Analyzing day {date} for user {current_user['user_id']}")
        
        # Get user profile for targets
        user = await db.users.find_one({"user_id": current_user["user_id"]})
        if not user or not user.get("profile_completed"):
            raise HTTPException(status_code=400, detail="Please complete your profile first")
        
        # Get day's entries
        entries = await db.diary_entries.find({
            "user_id": current_user["user_id"],
            "date": date
        }).to_list(length=100)
        
        if not entries:
            raise HTTPException(status_code=400, detail="No food entries found for this day")
        
        # Calculate totals
        actual = {
            "calories": sum(e.get("calories", 0) for e in entries),
            "protein": sum(e.get("protein", 0) for e in entries),
            "carbs": sum(e.get("carbs", 0) for e in entries),
            "fats": sum(e.get("fats", 0) for e in entries),
            "fiber": sum(e.get("fiber", 0) for e in entries)
        }
        
        # Get user targets
        tdee = user.get("tdee", 2000)
        targets = {
            "calories": int(tdee),
            "protein": user.get("dailyProteinTarget", int(tdee * 0.30 / 4)),  # 30% of calories
            "carbs": user.get("dailyCarbTarget", int(tdee * 0.40 / 4)),       # 40% of calories
            "fats": user.get("dailyFatTarget", int(tdee * 0.30 / 9)),         # 30% of calories
            "fiber": user.get("dailyFiberTarget", 25)
        }
        
        goal = user.get("goal", "maintain")
        
        # Build food list summary
        food_summary = "\n".join([
            f"• {e.get('custom_food_name', 'Unknown')} ({e.get('grams', 0)}g): "
            f"{e.get('calories', 0)} kcal, "
            f"{e.get('protein', 0)}g protein, "
            f"{e.get('carbs', 0)}g carbs, "
            f"{e.get('fats', 0)}g fat"
            for e in entries[:15]  # Limit to 15 items to keep prompt size reasonable
        ])
        
        if len(entries) > 15:
            food_summary += f"\n• ... and {len(entries) - 15} more items"
        
        # Create AI prompt
        prompt = f"""You are NutriPilot, a professional nutrition assistant.
Analyze this day's nutrition and provide clear, actionable feedback.

User's goal: {goal}

Daily targets:
• Calories: {targets['calories']} kcal
• Protein: {targets['protein']} g
• Carbohydrates: {targets['carbs']} g
• Fat: {targets['fats']} g
• Fiber: {targets['fiber']} g

Actual intake today:
• Calories: {actual['calories']:.0f} kcal
• Protein: {actual['protein']:.1f} g
• Carbohydrates: {actual['carbs']:.1f} g
• Fat: {actual['fats']:.1f} g
• Fiber: {actual['fiber']:.1f} g

Foods logged:
{food_summary}

Provide your analysis in this exact format:

Daily totals:
• Calories: {actual['calories']:.0f} / {targets['calories']} kcal (XX% of target)
• Protein: {actual['protein']:.1f} / {targets['protein']} g (XX% of target)
• Carbohydrates: {actual['carbs']:.1f} / {targets['carbs']} g (XX% of target)
• Fat: {actual['fats']:.1f} / {targets['fats']} g (XX% of target)
• Fiber: {actual['fiber']:.1f} / {targets['fiber']} g (XX% of target)

Assessment:
[1-2 sentences on overall balance and goal alignment]

Action items:
• [Specific change 1 with quantity]
• [Specific change 2 with quantity]
• [Specific change 3 with quantity - only if needed]

Rules:
- Calculate percentages accurately
- Focus on 2-3 most important gaps
- Suggest specific foods with quantities
- Be direct and practical
- If under 200 kcal from target: "Close to target"
- If protein < 70% of target: Priority #1
- Never suggest supplements - only whole foods
"""
        
        # Call LLM
        llm_chat = LlmChat(
            api_key=EMERGENT_LLM_KEY,
            session_id=f"day-analysis-{uuid.uuid4()}",
            system_message="You are NutriPilot, a professional nutrition assistant."
        ).with_model("openai", "gpt-4.1")
        
        response = await llm_chat.send_message(UserMessage(text=prompt))
        
        analysis = response.strip()
        
        logger.info(f"Generated analysis for user {current_user['user_id']}")
        
        return {
            "date": date,
            "analysis": analysis,
            "actual": actual,
            "targets": targets,
            "goal": goal
        }
        
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error analyzing day: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to analyze day: {str(e)}")

@app.delete("/api/diary/entry/{entry_id}")
async def delete_meal_entry(entry_id: str, date: str = None, current_user: dict = Depends(get_current_user)):
    """Delete a diary entry with authorization and return updated totals.
    
    Backend is single source of truth:
    - Verifies user owns the entry (403 if not)
    - Returns recalculated daily totals after deletion
    """
    user_id = current_user["user_id"]
    
    # Technical rate limit for diary writes (Free users only)
    if await is_free_plan(user_id):
        rate_check = await check_diary_write_rate_limit(user_id)
        if not rate_check["allowed"]:
            raise HTTPException(
                status_code=429,
                detail={
                    "code": rate_check["reason"],
                    "message": rate_check["message"]
                }
            )
    
    # First fetch the entry to verify ownership and get date
    entry = await db.diary_entries.find_one({"entry_id": entry_id})
    
    if not entry:
        raise HTTPException(status_code=404, detail="Entry not found")
    
    # AUTHORIZATION: Verify user owns this entry
    if entry.get("user_id") != user_id:
        logger.warning(f"[DIARY:DELETE] Unauthorized delete attempt by {user_id} on entry {entry_id}")
        raise HTTPException(status_code=403, detail="You do not have permission to delete this entry")
    
    entry_date = entry.get("date")
    food_name = entry.get("custom_food_name") or entry.get("food_id") or "unknown"
    calories = entry.get("calories", 0)
    grams = entry.get("grams", 0)
    
    # Delete the entry
    result = await db.diary_entries.delete_one({"entry_id": entry_id})
    
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Entry not found")
    
    logger.info(f"[DIARY:DELETE] Entry {entry_id}: {food_name} ({grams}g, {calories} cal) deleted by {user_id}")
    
    # Audit log: diary entry deleted
    log_diary_entry(
        event_type="delete",
        user_id=user_id,
        entry_id=entry_id,
        food_name=food_name
    )
    
    # Recalculate and return updated daily totals
    daily_totals = await calculate_daily_totals(user_id, entry_date)
    
    return {
        "message": "Entry deleted successfully",
        "deleted_entry_id": entry_id,
        "date": entry_date,
        "daily_totals": daily_totals
    }

# Add AI Meal to Diary
@app.post("/api/meals/generate-for-remaining")
async def generate_meals_for_remaining(date: str, current_user: dict = Depends(get_current_user)):
    """Generate meals to fill remaining calories for the day"""
    
    # Get user profile with targets
    user = await db.users.find_one({"user_id": current_user["user_id"]})
    profile = user.get("profile", {})
    
    daily_calorie_target = profile.get("calorie_target", 2000)
    daily_protein_target = profile.get("daily_protein_target", 100)
    daily_carb_target = profile.get("daily_carb_target", 200)
    daily_fat_target = profile.get("daily_fat_target", 50)
    
    # Get diary entries for the date
    diary_entries = await db.diary_entries.find({
        "user_id": current_user["user_id"],
        "date": date
    }).to_list(length=1000)
    
    # Calculate consumed calories
    calories_consumed = sum(e.get("calories", 0) for e in diary_entries)
    calories_remaining = max(0, daily_calorie_target - calories_consumed)
    
    # Get available foods from database (excluding pork)
    foods = await db.foods.find({}, {"_id": 0}).to_list(length=100)
    foods = [f for f in foods if not contains_pork(f.get("name", ""))]
    
    # Generate meal plan using AI
    meal_prompt = f"""Generate 2-3 simple meals to fill approximately {calories_remaining:.0f} calories.

Available foods database (name, calories per 100g):
{chr(10).join([f"- {f['name']}: {f['calories_per_100g']} cal/100g, P:{f['protein_per_100g']}g C:{f['carbs_per_100g']}g F:{f['fats_per_100g']}g" for f in foods[:30]])}

Target macros: Protein {daily_protein_target}g, Carbs {daily_carb_target}g, Fats {daily_fat_target}g

IMPORTANT: 
- NO pork products allowed
- Use only foods from the list above
- Keep meals simple and realistic
- Total should be {calories_remaining:.0f} ±10% calories

Return ONLY valid JSON:
{{
  "meals": [
    {{
      "name": "Lunch",
      "foods": [
        {{"name": "Chicken Breast (cooked)", "grams": 150}},
        {{"name": "Brown Rice (cooked)", "grams": 200}}
      ]
    }}
  ]
}}"""
    
    llm_chat = LlmChat(
        api_key=EMERGENT_LLM_KEY,
        session_id=f"meal-gen-{uuid.uuid4()}",
        system_message="You are a nutrition expert meal planner."
    ).with_model("openai", "gpt-4.1")
    
    response = await llm_chat.send_message(UserMessage(text=meal_prompt))
    
    # Parse response
    response_text = response.strip()
    if response_text.startswith("```json"):
        response_text = response_text[7:]
    if response_text.startswith("```"):
        response_text = response_text[3:]
    if response_text.endswith("```"):
        response_text = response_text[:-3]
    
    meal_plan = json.loads(response_text.strip())
    
    # Calculate macros for each meal
    foods_db = {f["name"]: f for f in foods}
    
    for meal in meal_plan["meals"]:
        meal_calories = 0
        meal_protein = 0
        meal_carbs = 0
        meal_fats = 0
        meal_fiber = 0
        
        for food_item in meal["foods"]:
            food_data = foods_db.get(food_item["name"])
            if food_data:
                grams = food_item["grams"]
                ratio = grams / 100
                
                food_item["calories"] = food_data["calories_per_100g"] * ratio
                food_item["protein"] = food_data["protein_per_100g"] * ratio
                food_item["carbs"] = food_data["carbs_per_100g"] * ratio
                food_item["fats"] = food_data["fats_per_100g"] * ratio
                food_item["fiber"] = food_data.get("fiber_per_100g", 0) * ratio
                
                # Include per_100g values for favorites functionality
                food_item["per_100g"] = {
                    "calories": food_data["calories_per_100g"],
                    "protein": food_data["protein_per_100g"],
                    "carbs": food_data["carbs_per_100g"],
                    "fats": food_data["fats_per_100g"],
                    "fiber": food_data.get("fiber_per_100g", 0)
                }
                
                meal_calories += food_item["calories"]
                meal_protein += food_item["protein"]
                meal_carbs += food_item["carbs"]
                meal_fats += food_item["fats"]
                meal_fiber += food_item["fiber"]
        
        meal["totals"] = {
            "calories": round(meal_calories, 1),
            "protein": round(meal_protein, 1),
            "carbs": round(meal_carbs, 1),
            "fats": round(meal_fats, 1),
            "fiber": round(meal_fiber, 1)
        }
    
    # Calculate overall totals
    total_calories = sum(m["totals"]["calories"] for m in meal_plan["meals"])
    total_protein = sum(m["totals"]["protein"] for m in meal_plan["meals"])
    total_carbs = sum(m["totals"]["carbs"] for m in meal_plan["meals"])
    total_fats = sum(m["totals"]["fats"] for m in meal_plan["meals"])
    total_fiber = sum(m["totals"]["fiber"] for m in meal_plan["meals"])
    
    return {
        "calories_remaining": round(calories_remaining, 1),
        "calories_consumed": round(calories_consumed, 1),
        "daily_target": daily_calorie_target,
        "meals": meal_plan["meals"],
        "totals": {
            "calories": round(total_calories, 1),
            "protein": round(total_protein, 1),
            "carbs": round(total_carbs, 1),
            "fats": round(total_fats, 1),
            "fiber": round(total_fiber, 1)
        }
    }

@app.post("/api/diary/add-generated-meals")
async def add_generated_meals_to_diary(request: AddGeneratedMealsToDiary, current_user: dict = Depends(get_current_user)):
    """Add generated meals to diary"""
    entries_added = []
    
    for meal in request.meals:
        for food_item in meal.get("foods", []):
            entry_id = str(uuid.uuid4())
            meal_entry = {
                "entry_id": entry_id,
                "user_id": current_user["user_id"],
                "date": request.date,
                "meal_type": meal.get("name", "snack").lower(),
                "food_id": None,
                "custom_food_name": food_item["name"],
                "grams": food_item["grams"],
                "calories": food_item.get("calories", 0),
                "protein": food_item.get("protein", 0),
                "carbs": food_item.get("carbs", 0),
                "fats": food_item.get("fats", 0),
                "source": "ai_generated",
                "created_at": datetime.utcnow().isoformat()
            }
            
            await db.diary_entries.insert_one(meal_entry)
            entries_added.append(convert_objectid_to_str(meal_entry))
    
    return {
        "message": f"Added {len(entries_added)} food items to diary",
        "entries": entries_added
    }

@app.post("/api/diary/generate-smart-meal")
async def generate_smart_meal_for_day(date: str, current_user: dict = Depends(get_current_user)):
    """Generate smart meal suggestions based on remaining calories and macros for the day"""
    
    # Get user profile
    user = await db.users.find_one({"user_id": current_user["user_id"]})
    profile = user.get("profile", {})
    
    if not profile:
        return {"error": "Please complete your profile to generate smart meals"}
    
    daily_calorie_target = profile.get("calorie_target", 2000)
    daily_protein_target = profile.get("daily_protein_target") or (profile.get("weight", 70) * 1.6)
    daily_carb_target = profile.get("daily_carb_target") or 200
    daily_fat_target = profile.get("daily_fat_target") or 50
    daily_fiber_target = profile.get("daily_fiber_target") or 30
    
    # Get diary entries for the date
    diary_entries = await db.diary_entries.find({
        "user_id": current_user["user_id"],
        "date": date
    }).to_list(length=1000)
    
    # Calculate consumed totals
    consumed_calories = sum(e.get("calories", 0) for e in diary_entries)
    consumed_protein = sum(e.get("protein", 0) for e in diary_entries)
    consumed_carbs = sum(e.get("carbs", 0) for e in diary_entries)
    consumed_fats = sum(e.get("fats", 0) for e in diary_entries)
    consumed_fiber = sum(e.get("fiber", 0) for e in diary_entries)
    
    # Calculate remaining
    remaining_calories = max(0, daily_calorie_target - consumed_calories)
    remaining_protein = max(0, daily_protein_target - consumed_protein)
    remaining_carbs = max(0, daily_carb_target - consumed_carbs)
    remaining_fats = max(0, daily_fat_target - consumed_fats)
    remaining_fiber = max(0, daily_fiber_target - consumed_fiber)
    
    # Check if already close to target
    if remaining_calories <= 100:
        return {
            "message": "You're already very close to your calorie target for today.",
            "suggestions": []
        }
    
    # Get available foods (excluding pork)
    foods = await db.foods.find({}, {"_id": 0}).to_list(length=100)
    foods = [f for f in foods if not contains_pork(f.get("name", ""))]
    
    # Get user's favorites
    favorites = await db.favorite_foods.find(
        {"user_id": current_user["user_id"]},
        {"_id": 0}
    ).to_list(length=50)
    
    # Generate meal using AI
    prompt = f"""Generate 2-3 balanced meal options to fill these remaining nutritional needs:

Remaining targets:
- Calories: {remaining_calories:.0f} (±10% tolerance)
- Protein: {remaining_protein:.1f}g (PRIORITY - try to meet this)
- Carbs: {remaining_carbs:.1f}g
- Fats: {remaining_fats:.1f}g
- Fiber: {remaining_fiber:.1f}g

Available foods from database:
{chr(10).join([f"- {f['name']}: {f['calories_per_100g']} cal, P:{f['protein_per_100g']}g C:{f['carbs_per_100g']}g F:{f['fats_per_100g']}g per 100g" for f in foods[:25]])}

User's favorite foods (prioritize these):
{chr(10).join([f"- {f['food_name']}: {f['calories_per_100g']} cal per 100g" for f in favorites[:10]]) if favorites else "None"}

Rules:
- NO pork products
- Use ONLY foods from the lists above
- Prioritize protein if remaining > 0
- Don't overshoot targets by more than 20%
- Keep portions realistic (100-300g for most foods)
- Create 2-3 different meal options

Return ONLY valid JSON:
{{
  "suggestions": [
    {{
      "title": "High-Protein Dinner",
      "foods": [
        {{"name": "Chicken Breast (cooked)", "grams": 200}},
        {{"name": "Brown Rice (cooked)", "grams": 150}}
      ]
    }}
  ]
}}"""
    
    llm_chat = LlmChat(
        api_key=EMERGENT_LLM_KEY,
        session_id=f"smart-meal-{uuid.uuid4()}",
        system_message="You are a nutrition expert."
    ).with_model("openai", "gpt-4.1")
    
    response = await llm_chat.send_message(UserMessage(text=prompt))
    
    # Parse response
    response_text = response.strip()
    if response_text.startswith("```json"):
        response_text = response_text[7:]
    if response_text.startswith("```"):
        response_text = response_text[3:]
    if response_text.endswith("```"):
        response_text = response_text[:-3]
    
    meal_data = json.loads(response_text.strip())
    
    # Calculate macros for each suggestion
    foods_db = {f["name"]: f for f in foods}
    
    for suggestion in meal_data.get("suggestions", []):
        suggestion["id"] = str(uuid.uuid4())
        
        total_calories = 0
        total_protein = 0
        total_carbs = 0
        total_fats = 0
        total_fiber = 0
        
        for food_item in suggestion.get("foods", []):
            food_data = foods_db.get(food_item["name"])
            if food_data:
                grams = food_item["grams"]
                ratio = grams / 100
                
                food_item["foodId"] = food_data.get("food_id", "")
                food_item["calories"] = round(food_data["calories_per_100g"] * ratio, 1)
                food_item["protein"] = round(food_data["protein_per_100g"] * ratio, 1)
                food_item["carbs"] = round(food_data["carbs_per_100g"] * ratio, 1)
                food_item["fats"] = round(food_data["fats_per_100g"] * ratio, 1)
                food_item["fiber"] = round(food_data.get("fiber_per_100g", 0) * ratio, 1)
                
                total_calories += food_item["calories"]
                total_protein += food_item["protein"]
                total_carbs += food_item["carbs"]
                total_fats += food_item["fats"]
                total_fiber += food_item["fiber"]
        
        suggestion["totalCalories"] = round(total_calories, 1)
        suggestion["protein"] = round(total_protein, 1)
        suggestion["carbs"] = round(total_carbs, 1)
        suggestion["fats"] = round(total_fats, 1)
        suggestion["fiber"] = round(total_fiber, 1)
    
    return {
        "remaining": {
            "calories": round(remaining_calories, 1),
            "protein": round(remaining_protein, 1),
            "carbs": round(remaining_carbs, 1),
            "fats": round(remaining_fats, 1),
            "fiber": round(remaining_fiber, 1)
        },
        "suggestions": meal_data.get("suggestions", [])
    }

@app.post("/api/diary/add-ai-meal")
async def add_ai_meal_to_diary(request: AddAIMealToDiary, current_user: dict = Depends(get_current_user)):
    """Convert an AI-generated meal to diary entries"""
    # Get the meal plan
    meal_plan = await db.meal_plans.find_one({
        "meal_plan_id": request.meal_plan_id,
        "user_id": current_user["user_id"]
    })
    
    if not meal_plan:
        raise HTTPException(status_code=404, detail="Meal plan not found")
    
    meal = meal_plan["meals"].get(request.meal_type)
    if not meal:
        raise HTTPException(status_code=404, detail="Meal not found in plan")
    
    # Create a single entry for the entire meal
    entry_id = str(uuid.uuid4())
    meal_entry = {
        "entry_id": entry_id,
        "user_id": current_user["user_id"],
        "date": request.date,
        "meal_type": request.meal_type,
        "food_id": None,
        "custom_food_name": meal["name"],
        "grams": 0,  # AI meals don't have grams
        "calories": meal["calories"],
        "protein": meal["protein"],
        "carbs": meal["carbs"],
        "fats": meal["fats"],
        "created_at": datetime.utcnow().isoformat(),
        "from_ai_plan": True
    }
    
    await db.diary_entries.insert_one(meal_entry)
    return convert_objectid_to_str(meal_entry)

# Weight Tracking
@app.post("/api/weight")
async def add_weight_entry(entry: WeightEntryCreate, current_user: dict = Depends(get_current_user)):
    """Log weight for a specific date"""
    # Check if weight already exists for this date
    existing = await db.weight_entries.find_one({
        "user_id": current_user["user_id"],
        "date": entry.date
    })
    
    if existing:
        # Update existing entry
        await db.weight_entries.update_one(
            {"user_id": current_user["user_id"], "date": entry.date},
            {"$set": {"weight_kg": entry.weight_kg, "updated_at": datetime.utcnow().isoformat()}}
        )
        updated = await db.weight_entries.find_one({"user_id": current_user["user_id"], "date": entry.date})
        return convert_objectid_to_str(updated)
    else:
        # Create new entry
        weight_entry_id = str(uuid.uuid4())
        weight_entry = {
            "weight_entry_id": weight_entry_id,
            "user_id": current_user["user_id"],
            "date": entry.date,
            "weight_kg": entry.weight_kg,
            "created_at": datetime.utcnow().isoformat()
        }
        await db.weight_entries.insert_one(weight_entry)
        return convert_objectid_to_str(weight_entry)

# Get Weight History
@app.get("/api/weight/history")
async def get_weight_history(days: int = 30, current_user: dict = Depends(get_current_user)):
    """Get weight history for the last N days with BMI calculation"""
    start_date = (datetime.utcnow() - timedelta(days=days)).strftime("%Y-%m-%d")
    
    entries = await db.weight_entries.find({
        "user_id": current_user["user_id"],
        "date": {"$gte": start_date}
    }).sort("date", 1).to_list(length=days)
    
    # Get user height for BMI calculation
    user = await db.users.find_one({"user_id": current_user["user_id"]})
    profile = user.get("profile", {}) if user else {}
    height_cm = profile.get("height")
    
    # Calculate BMI for latest weight
    bmi = None
    if entries and height_cm:
        latest_weight_kg = entries[-1]["weight_kg"]
        bmi = calculate_bmi(latest_weight_kg, height_cm)
    
    return {
        "entries": convert_objectid_to_str(entries),
        "bmi": bmi,
        "height_cm": height_cm
    }


# ============== BODY FAT TRACKING ==============

@app.post("/api/body-fat")
async def add_body_fat(entry: BodyFatCreate, current_user: dict = Depends(get_current_user)):
    """Add or update body fat measurement"""
    # Validate source
    valid_sources = ["DEXA", "InBody", "Caliper", "Estimate"]
    if entry.source not in valid_sources:
        raise HTTPException(status_code=400, detail=f"Source must be one of: {', '.join(valid_sources)}")
    
    # Round to 1 decimal
    value_percent = round(entry.value_percent, 1)
    
    body_fat_entry = {
        "entry_id": str(uuid.uuid4()),
        "user_id": current_user["user_id"],
        "value_percent": value_percent,
        "source": entry.source,
        "measured_at": entry.measured_at,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "updated_at": datetime.now(timezone.utc).isoformat()
    }
    
    await db.body_fat_entries.insert_one(body_fat_entry)
    
    # Also update user profile with latest body fat
    await db.users.update_one(
        {"user_id": current_user["user_id"]},
        {"$set": {
            "profile.body_fat_percent": value_percent,
            "profile.body_fat_source": entry.source,
            "profile.body_fat_measured_at": entry.measured_at
        }}
    )
    
    return convert_objectid_to_str(body_fat_entry)

@app.get("/api/body-fat")
async def get_body_fat(current_user: dict = Depends(get_current_user)):
    """Get current body fat and history"""
    # Get user's latest from profile
    user = await db.users.find_one({"user_id": current_user["user_id"]})
    profile = user.get("profile", {}) if user else {}
    
    current = None
    if profile.get("body_fat_percent"):
        current = {
            "value_percent": profile.get("body_fat_percent"),
            "source": profile.get("body_fat_source"),
            "measured_at": profile.get("body_fat_measured_at")
        }
    
    # Get history (last 10 entries)
    history = await db.body_fat_entries.find(
        {"user_id": current_user["user_id"]}
    ).sort("measured_at", -1).to_list(length=10)
    
    return {
        "current": current,
        "history": convert_objectid_to_str(history)
    }

@app.delete("/api/body-fat/{entry_id}")
async def delete_body_fat(entry_id: str, current_user: dict = Depends(get_current_user)):
    """Delete a body fat entry"""
    result = await db.body_fat_entries.delete_one({
        "entry_id": entry_id,
        "user_id": current_user["user_id"]
    })
    
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Entry not found")
    
    # Update profile with most recent remaining entry
    latest = await db.body_fat_entries.find_one(
        {"user_id": current_user["user_id"]},
        sort=[("measured_at", -1)]
    )
    
    if latest:
        await db.users.update_one(
            {"user_id": current_user["user_id"]},
            {"$set": {
                "profile.body_fat_percent": latest["value_percent"],
                "profile.body_fat_source": latest["source"],
                "profile.body_fat_measured_at": latest["measured_at"]
            }}
        )
    else:
        await db.users.update_one(
            {"user_id": current_user["user_id"]},
            {"$unset": {
                "profile.body_fat_percent": "",
                "profile.body_fat_source": "",
                "profile.body_fat_measured_at": ""
            }}
        )
    
    return {"message": "Entry deleted"}


# ============== WATER INTAKE ==============

@app.post("/api/water")
async def save_water_intake(entry: WaterIntakeCreate, current_user: dict = Depends(get_current_user)):
    """Save or update water intake for a specific date (Pro/Professional OR connected to professional)"""
    user_id = current_user["user_id"]
    
    # Check if user can access hydration/allergies (plan OR active professional connection)
    if not await can_access_hydration_allergies(user_id):
        raise HTTPException(status_code=403, detail="upgrade_required")
    
    # Technical rate limit (even for Pro/Advanced, just for safety)
    if await is_free_plan(user_id):
        rate_check = await check_diary_write_rate_limit(user_id)
        if not rate_check["allowed"]:
            raise HTTPException(
                status_code=429,
                detail={
                    "code": rate_check["reason"],
                    "message": rate_check["message"]
                }
            )
    
    # Upsert water entry for the date
    result = await db.water_entries.update_one(
        {"user_id": user_id, "date": entry.date},
        {"$set": {
            "user_id": user_id,
            "date": entry.date,
            "amount_ml": entry.amount_ml,
            "updated_at": datetime.now(timezone.utc).isoformat() + 'Z'
        }},
        upsert=True
    )
    
    return {"message": "Water intake saved", "date": entry.date, "amount_ml": entry.amount_ml}


@app.get("/api/water/{date}")
async def get_water_intake(date: str, current_user: dict = Depends(get_current_user)):
    """Get water intake for a specific date (Pro/Professional OR connected to professional)"""
    if not await can_access_hydration_allergies(current_user["user_id"]):
        raise HTTPException(status_code=403, detail="upgrade_required")
    
    entry = await db.water_entries.find_one(
        {"user_id": current_user["user_id"], "date": date},
        {"_id": 0}
    )
    
    return {"date": date, "amount_ml": entry.get("amount_ml", 0) if entry else 0}


@app.get("/api/water/range/{start_date}/{end_date}")
async def get_water_range(start_date: str, end_date: str, current_user: dict = Depends(get_current_user)):
    """Get water intake for a date range (Pro/Professional OR connected to professional)"""
    if not await can_access_hydration_allergies(current_user["user_id"]):
        raise HTTPException(status_code=403, detail="upgrade_required")
    
    entries = await db.water_entries.find({
        "user_id": current_user["user_id"],
        "date": {"$gte": start_date, "$lte": end_date}
    }, {"_id": 0}).to_list(length=366)
    
    # Calculate stats
    total_ml = sum(e.get("amount_ml", 0) for e in entries)
    days_with_data = len([e for e in entries if e.get("amount_ml", 0) > 0])
    avg_ml = round(total_ml / days_with_data) if days_with_data > 0 else 0
    
    return {
        "entries": entries,
        "total_ml": total_ml,
        "days_with_data": days_with_data,
        "avg_ml_per_day": avg_ml
    }


def calculate_default_water_goal_ml(weight_kg: float) -> int:
    """Calculate default water goal: 35ml per kg body weight, fallback 2000ml"""
    if weight_kg and weight_kg > 0:
        return round(35 * weight_kg)
    return 2000


@app.get("/api/water-goal")
async def get_water_goal(current_user: dict = Depends(get_current_user)):
    """Get user's water goal (Pro/Professional OR connected to professional)"""
    if not await can_access_hydration_allergies(current_user["user_id"]):
        raise HTTPException(status_code=403, detail="upgrade_required")
    
    user = await db.users.find_one({"user_id": current_user["user_id"]}, {"_id": 0, "profile": 1})
    profile = user.get("profile", {}) if user else {}
    
    custom_goal_ml = profile.get("water_goal_ml")
    weight_kg = profile.get("weight") or profile.get("weightKg") or 0
    default_goal_ml = calculate_default_water_goal_ml(weight_kg)
    
    return {
        "water_goal_ml": custom_goal_ml if custom_goal_ml else default_goal_ml,
        "is_custom": custom_goal_ml is not None,
        "default_goal_ml": default_goal_ml
    }


@app.put("/api/water-goal")
async def update_water_goal(data: WaterGoalUpdate, current_user: dict = Depends(get_current_user)):
    """Update user's water goal (Pro/Professional OR connected to professional). Set to null to use default."""
    if not await can_access_hydration_allergies(current_user["user_id"]):
        raise HTTPException(status_code=403, detail="upgrade_required")
    
    await db.users.update_one(
        {"user_id": current_user["user_id"]},
        {"$set": {"profile.water_goal_ml": data.water_goal_ml}}
    )
    
    # Return updated goal
    user = await db.users.find_one({"user_id": current_user["user_id"]}, {"_id": 0, "profile": 1})
    profile = user.get("profile", {}) if user else {}
    weight_kg = profile.get("weight") or profile.get("weightKg") or 0
    default_goal_ml = calculate_default_water_goal_ml(weight_kg)
    
    return {
        "message": "Water goal updated",
        "water_goal_ml": data.water_goal_ml if data.water_goal_ml else default_goal_ml,
        "is_custom": data.water_goal_ml is not None
    }


# ============== PROFESSIONAL INVITE CODES ==============

def generate_invite_code() -> str:
    """Generate a unique 8-character invite code."""
    import random
    # Uppercase alphanumeric without ambiguous chars (O/0, I/1, L)
    chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
    return ''.join(random.choices(chars, k=8))


@app.post("/api/professional/invite-codes")
async def create_invite_code(current_user: dict = Depends(get_current_user)):
    """Create a new invite code for a Professional user to share with clients."""
    # Professional-only check
    is_professional = await check_professional_status(current_user["user_id"])
    if not is_professional:
        raise HTTPException(status_code=403, detail="Professional plan required to create invite codes")
    
    # Generate unique code
    max_attempts = 10
    for _ in range(max_attempts):
        code = generate_invite_code()
        existing = await db.professional_invite_codes.find_one({"code": code.lower()})
        if not existing:
            break
    else:
        raise HTTPException(status_code=500, detail="Unable to generate unique code. Please try again.")
    
    created_at = datetime.now(timezone.utc)
    expires_at = created_at + timedelta(hours=24)
    
    invite_code_doc = {
        "code": code.lower(),  # Store lowercase for case-insensitive matching
        "display_code": code,  # Store original uppercase for display
        "professional_user_id": current_user["user_id"],
        "is_active": True,
        "created_at": created_at.isoformat(),
        "expires_at": expires_at.isoformat()
    }
    
    await db.professional_invite_codes.insert_one(invite_code_doc)
    logger.info(f"[INVITE] Code created: {code} for professional {current_user['user_id']}")
    
    # Audit log: invite code created
    log_professional_invite(
        action="create",
        professional_id=current_user["user_id"],
        code=code
    )
    
    return {
        "code": code,  # Return uppercase for display
        "is_active": True,
        "created_at": invite_code_doc["created_at"],
        "expires_at": invite_code_doc["expires_at"]
    }


class BulkInviteCodesRequest(BaseModel):
    count: int = Field(..., description="Number of codes to generate (5 or 10 only)")


@app.post("/api/professional/invite-codes/bulk")
async def create_bulk_invite_codes(
    request: BulkInviteCodesRequest,
    current_user: dict = Depends(get_current_user)
):
    """Bulk generate N invite codes for a Professional user."""
    # Validate count is exactly 5 or 10
    if request.count not in [5, 10]:
        raise HTTPException(status_code=400, detail="Only 5 or 10 codes can be generated at once.")
    
    # Professional-only check
    is_professional = await check_professional_status(current_user["user_id"])
    if not is_professional:
        raise HTTPException(status_code=403, detail="Professional plan required to create invite codes")
    
    generated_codes = []
    created_at = datetime.now(timezone.utc)
    expires_at = created_at + timedelta(hours=24)
    
    for _ in range(request.count):
        # Generate unique code with retry
        max_attempts = 10
        code = None
        for _ in range(max_attempts):
            candidate = generate_invite_code()
            existing = await db.professional_invite_codes.find_one({"code": candidate.lower()})
            if not existing:
                code = candidate
                break
        
        if not code:
            # Skip if we can't generate unique code after max attempts
            continue
        
        invite_code_doc = {
            "code": code.lower(),
            "display_code": code,
            "professional_user_id": current_user["user_id"],
            "status": "unused",
            "is_active": True,
            "created_at": created_at.isoformat(),
            "expires_at": expires_at.isoformat()
        }
        
        await db.professional_invite_codes.insert_one(invite_code_doc)
        generated_codes.append({
            "code": code,
            "status": "unused",
            "created_at": created_at.isoformat(),
            "expires_at": expires_at.isoformat()
        })
    
    logger.info(f"[INVITE] Bulk generated {len(generated_codes)} codes for professional {current_user['user_id']}")
    
    return {
        "codes": generated_codes,
        "count": len(generated_codes)
    }


@app.get("/api/professional/invite-codes")
async def get_invite_codes(
    limit: int = Query(default=20, ge=1, le=50),
    skip: int = Query(default=0, ge=0),
    current_user: dict = Depends(get_current_user)
):
    """Get invite codes for a Professional user with pagination (newest first)."""
    is_professional = await check_professional_status(current_user["user_id"])
    if not is_professional:
        raise HTTPException(status_code=403, detail="Professional plan required")
    
    # Get total count for hasMore calculation
    total_count = await db.professional_invite_codes.count_documents(
        {"professional_user_id": current_user["user_id"]}
    )
    
    codes_cursor = db.professional_invite_codes.find(
        {"professional_user_id": current_user["user_id"]},
        {"_id": 0}
    ).sort("created_at", -1).skip(skip).limit(limit)
    codes = await codes_cursor.to_list(length=limit)
    
    now = datetime.now(timezone.utc)
    
    # Return display_code or uppercase code for display, include usage info
    for c in codes:
        c["code"] = c.get("display_code", c.get("code", "").upper())
        c["is_used"] = c.get("used_at") is not None or c.get("used_by_user_id") is not None
        
        # Check expiration for unused codes
        c["is_expired"] = False
        if not c["is_used"] and c.get("expires_at"):
            try:
                expires_at = datetime.fromisoformat(c["expires_at"].replace('Z', '+00:00'))
                if now > expires_at:
                    c["is_expired"] = True
            except:
                pass
        
        # If used, fetch client name
        if c["is_used"] and c.get("used_by_user_id"):
            client = await db.users.find_one(
                {"user_id": c["used_by_user_id"]},
                {"_id": 0, "name": 1, "email": 1}
            )
            if client:
                c["used_by_name"] = client.get("name") or client.get("email", "Unknown")
    
    return {
        "codes": codes,
        "total": total_count,
        "hasMore": skip + len(codes) < total_count
    }


@app.post("/api/professional/invite-codes/{code}/disable")
async def disable_invite_code(code: str, current_user: dict = Depends(get_current_user)):
    """Disable an invite code (Professional only)."""
    is_professional = await check_professional_status(current_user["user_id"])
    if not is_professional:
        raise HTTPException(status_code=403, detail="Professional plan required")
    
    normalized_code = code.strip().lower()
    
    result = await db.professional_invite_codes.update_one(
        {"code": normalized_code, "professional_user_id": current_user["user_id"]},
        {"$set": {"is_active": False}}
    )
    
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Invite code not found")
    
    logger.info(f"[INVITE] Code disabled: {normalized_code}")
    return {"message": "Invite code disabled"}


# Keep backwards compatible DELETE endpoint
@app.delete("/api/professional/invite-code/{code}")
async def deactivate_invite_code(code: str, current_user: dict = Depends(get_current_user)):
    """Deactivate an invite code (Professional only). Deprecated: use POST .../disable instead."""
    return await disable_invite_code(code, current_user)


@app.get("/api/professional/clients")
async def get_linked_clients(current_user: dict = Depends(get_current_user)):
    """Get list of active and past clients linked to this Professional.
    
    Uses professional_client_links collection as source of truth.
    Returns:
    - active_clients: Clients with status="active" (current connections)
    - past_clients: All past link sessions (historical connection periods)
    """
    is_professional = await check_professional_status(current_user["user_id"])
    if not is_professional:
        raise HTTPException(status_code=403, detail="Professional plan required")
    
    professional_id = current_user["user_id"]
    now = datetime.now(timezone.utc)
    
    # Get all links for this professional from professional_client_links
    links_cursor = db.professional_client_links.find(
        {"professional_user_id": professional_id},
        {"_id": 0}
    )
    links = await links_cursor.to_list(length=2000)
    
    # Also check users collection for legacy data (clients who have professional_user_id set but no link record)
    users_with_legacy = await db.users.find(
        {"professional_user_id": professional_id},
        {"_id": 0, "user_id": 1}
    ).to_list(length=1000)
    legacy_user_ids = {u["user_id"] for u in users_with_legacy}
    
    # Separate active and past links
    active_links = [l for l in links if l.get("status") == "active"]
    past_links = [l for l in links if l.get("status") == "past"]
    
    # Track which clients have active links
    clients_with_active = {l.get("client_user_id") for l in active_links}
    
    # Add legacy users that don't have any link records as active
    for user_id in legacy_user_ids:
        if user_id not in clients_with_active and not any(l.get("client_user_id") == user_id for l in links):
            active_links.append({
                "client_user_id": user_id,
                "professional_user_id": professional_id,
                "status": "active",
                "connected_at": None,
                "ended_at": None,
                "ended_reason": None
            })
            clients_with_active.add(user_id)
    
    active_clients = []
    past_clients = []
    
    # Process active clients
    for link in active_links:
        client_id = link.get("client_user_id")
        user = await db.users.find_one(
            {"user_id": client_id},
            {"_id": 0, "user_id": 1, "name": 1, "email": 1, "created_at": 1, "connection_status": 1}
        )
        if not user:
            continue
        
        connection_status = user.get("connection_status", "connected")
        
        # Skip if user has disconnected status (they should be in past)
        if connection_status == "disconnected":
            continue
        
        client_data = {
            "client_user_id": user["user_id"],
            "name": user.get("name") or "Unnamed Client",
            "email": user.get("email"),
            "created_at": user.get("created_at"),
            "connection_status": connection_status,
            "link_status": "active",
            "connected_at": link.get("connected_at"),
            "ended_at": None,
            "ended_reason": None
        }
        
        # Get last diary entry date
        last_entry = await db.diary_entries.find_one(
            {"user_id": user["user_id"]},
            {"_id": 0, "date": 1},
            sort=[("date", -1)]
        )
        if last_entry:
            client_data["last_log_date"] = last_entry.get("date")
        
        # Count days logged in last 7 days
        seven_days_ago = (now - timedelta(days=7)).strftime("%Y-%m-%d")
        days_logged = await db.diary_entries.distinct(
            "date",
            {"user_id": user["user_id"], "date": {"$gte": seven_days_ago}}
        )
        client_data["days_logged_last_7"] = len(days_logged)
        
        active_clients.append(client_data)
    
    # Process past links as separate history entries
    for link in past_links:
        client_id = link.get("client_user_id")
        user = await db.users.find_one(
            {"user_id": client_id},
            {"_id": 0, "user_id": 1, "name": 1, "email": 1, "created_at": 1}
        )
        if not user:
            continue
        
        client_data = {
            "client_user_id": user["user_id"],
            "name": user.get("name") or "Unnamed Client",
            "email": user.get("email"),
            "link_status": "past",
            "connected_at": link.get("connected_at"),
            "ended_at": link.get("ended_at"),
            "ended_reason": link.get("ended_reason")
        }
        past_clients.append(client_data)
    
    # Sort past clients by ended_at descending (most recent first)
    past_clients.sort(key=lambda x: x.get("ended_at") or "", reverse=True)
    
    return {
        "active_clients": active_clients,
        "past_clients": past_clients,
        "active_count": len(active_clients),
        "past_count": len(past_clients),
        # Legacy compatibility
        "clients": active_clients,
        "count": len(active_clients)
    }


@app.get("/api/professional/clients/{client_id}")
async def get_client_detail(client_id: str, current_user: dict = Depends(get_current_user)):
    """Get detailed info for a specific client (Professional only, ownership verified).
    
    Allows access to both active and past clients.
    Past clients are marked as read-only.
    """
    is_professional = await check_professional_status(current_user["user_id"])
    if not is_professional:
        raise HTTPException(status_code=403, detail="Professional plan required")
    
    professional_id = current_user["user_id"]
    
    # Check for any link (active or past) between this professional and client
    link = await db.professional_client_links.find_one({
        "professional_user_id": professional_id,
        "client_user_id": client_id
    }, {"_id": 0})
    
    # Also check legacy professional_user_id field
    client = await db.users.find_one(
        {"user_id": client_id},
        {"_id": 0, "password": 0, "verification_token_hash": 0}
    )
    
    if not client:
        raise HTTPException(status_code=404, detail="Client not found")
    
    # Allow access if there's a link OR if client's professional_user_id matches
    has_link = link is not None
    has_legacy_link = client.get("professional_user_id") == professional_id
    
    if not has_link and not has_legacy_link:
        logger.warning(f"[PROFESSIONAL] Unauthorized access attempt: {professional_id} tried to access client {client_id}")
        raise HTTPException(status_code=403, detail="Access denied - client not linked to your account")
    
    # Determine if this is an active or past link
    is_past_client = False
    if link:
        is_past_client = link.get("status") == "past"
    elif has_legacy_link:
        is_past_client = client.get("connection_status") == "disconnected"
    
    # Get client's profile
    profile = client.get("profile", {})
    
    # Get last 7 days of diary summaries
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    seven_days_ago = (datetime.now(timezone.utc) - timedelta(days=7)).strftime("%Y-%m-%d")
    
    diary_entries = await db.diary_entries.find(
        {"user_id": client_id, "date": {"$gte": seven_days_ago}},
        {"_id": 0}
    ).to_list(length=500)
    
    # Aggregate by day
    daily_totals = {}
    for entry in diary_entries:
        date = entry.get("date")
        if date not in daily_totals:
            daily_totals[date] = {"calories": 0, "protein": 0, "carbs": 0, "fats": 0, "entries_count": 0}
        daily_totals[date]["calories"] += entry.get("calories", 0) or 0
        daily_totals[date]["protein"] += entry.get("protein", 0) or 0
        daily_totals[date]["carbs"] += entry.get("carbs", 0) or 0
        daily_totals[date]["fats"] += entry.get("fats", 0) or 0
        daily_totals[date]["entries_count"] += 1
    
    # Get water data
    water_entries = await db.water_entries.find(
        {"user_id": client_id, "date": {"$gte": seven_days_ago}},
        {"_id": 0}
    ).to_list(length=7)
    
    water_by_date = {w["date"]: w.get("amount_ml", 0) for w in water_entries}
    
    # Get latest weight
    latest_weight = await db.weight_entries.find_one(
        {"user_id": client_id},
        {"_id": 0},
        sort=[("date", -1)]
    )
    
    return {
        "client_id": client_id,
        "name": client.get("name") or "Unnamed Client",
        "email": client.get("email"),
        "created_at": client.get("created_at"),
        "is_past_client": is_past_client,
        "link_status": link.get("status") if link else ("past" if is_past_client else "active"),
        "ended_reason": link.get("ended_reason") if link else None,
        "profile": {
            "weight": profile.get("weight"),
            "height": profile.get("height"),
            "age": profile.get("age"),
            "gender": profile.get("gender"),
            "goal": profile.get("goal"),
            "activity_level": profile.get("activity_level"),
            "units_system": profile.get("units_system", "metric")
        },
        "latest_weight": latest_weight,
        "daily_totals": daily_totals,
        "water_by_date": water_by_date,
        "days_logged_last_7": len(daily_totals)
    }


@app.get("/api/professional/clients/{client_id}/diary/{date}")
async def get_client_diary(client_id: str, date: str, current_user: dict = Depends(get_current_user)):
    """Get diary data for a specific client on a specific date (read-only)."""
    is_professional = await check_professional_status(current_user["user_id"])
    if not is_professional:
        raise HTTPException(status_code=403, detail="Professional plan required")
    
    # Verify ownership
    client = await db.users.find_one({"user_id": client_id}, {"_id": 0, "professional_user_id": 1})
    if not client or client.get("professional_user_id") != current_user["user_id"]:
        raise HTTPException(status_code=403, detail="Access denied - client not linked to your account")
    
    # Reuse existing diary logic - get entries for that date
    entries = await db.diary_entries.find(
        {"user_id": client_id, "date": date},
        {"_id": 0}
    ).to_list(length=100)
    
    # Calculate totals
    totals = {"calories": 0, "protein": 0, "carbs": 0, "fats": 0, "fiber": 0}
    for entry in entries:
        totals["calories"] += entry.get("calories", 0) or 0
        totals["protein"] += entry.get("protein", 0) or 0
        totals["carbs"] += entry.get("carbs", 0) or 0
        totals["fats"] += entry.get("fats", 0) or 0
        totals["fiber"] += entry.get("fiber", 0) or 0
    
    # Get water
    water_entry = await db.water_entries.find_one(
        {"user_id": client_id, "date": date},
        {"_id": 0}
    )
    water_ml = water_entry.get("amount_ml", 0) if water_entry else 0
    
    return {
        "date": date,
        "entries": convert_objectid_to_str(entries),
        "totals": totals,
        "water_ml": water_ml
    }


# ==================== PROFESSIONAL CLIENT NOTES ====================
# Professional can write/read notes for specific client + date
# Client can only read notes from their linked professional
# EDIT: Allowed within 15 minutes of creation
# DELETE: Soft delete only (archived = true)

EDIT_WINDOW_MINUTES = 15  # Notes can only be edited within this window

@app.get("/api/professional/clients/{client_id}/note")
async def get_professional_client_note(client_id: str, date: str, current_user: dict = Depends(get_current_user)):
    """Get professional note for a client on a specific date (Professional only)."""
    is_professional = await check_professional_status(current_user["user_id"])
    if not is_professional:
        raise HTTPException(status_code=403, detail="Professional plan required")
    
    # Verify ownership
    client = await db.users.find_one({"user_id": client_id}, {"_id": 0, "professional_user_id": 1})
    if not client or client.get("professional_user_id") != current_user["user_id"]:
        raise HTTPException(status_code=403, detail="Access denied - client not linked to your account")
    
    # Find note (exclude archived)
    note = await db.professional_client_notes.find_one(
        {
            "professional_id": current_user["user_id"],
            "client_id": client_id,
            "note_date": date,
            "archived": {"$ne": True}
        },
        {"_id": 0}
    )
    
    if not note:
        return {"date": date, "text": None, "note_id": None, "created_at": None, "can_edit": False}
    
    # Check if within edit window
    created_at = note.get("created_at")
    can_edit = False
    if created_at:
        if isinstance(created_at, str):
            created_at = datetime.fromisoformat(created_at.replace('Z', '+00:00'))
        elapsed = (datetime.utcnow() - created_at.replace(tzinfo=None)).total_seconds() / 60
        can_edit = elapsed <= EDIT_WINDOW_MINUTES
    
    return {
        "date": date, 
        "text": note.get("text"),
        "note_id": note.get("note_id"),
        "created_at": note.get("created_at").isoformat() if isinstance(note.get("created_at"), datetime) else note.get("created_at"),
        "updated_at": note.get("updated_at").isoformat() if isinstance(note.get("updated_at"), datetime) else note.get("updated_at"),
        "can_edit": can_edit
    }


@app.get("/api/professional/clients/{client_id}/notes/archived")
async def get_archived_notes(client_id: str, current_user: dict = Depends(get_current_user)):
    """Get all archived notes for a client (both daily and internal). Professional only."""
    is_professional = await check_professional_status(current_user["user_id"])
    if not is_professional:
        raise HTTPException(status_code=403, detail="Professional plan required")
    
    # Verify ownership
    client = await db.users.find_one({"user_id": client_id}, {"_id": 0, "professional_user_id": 1})
    if not client or client.get("professional_user_id") != current_user["user_id"]:
        raise HTTPException(status_code=403, detail="Access denied - client not linked to your account")
    
    archived_notes = []
    
    # Helper to derive note_date from created_at if missing
    def get_note_date(note):
        if note.get("note_date"):
            return note.get("note_date")
        # Fallback: derive from created_at
        created_at = note.get("created_at")
        if created_at:
            if isinstance(created_at, datetime):
                return created_at.strftime("%Y-%m-%d")
            elif isinstance(created_at, str):
                return created_at[:10]  # YYYY-MM-DD from ISO string
        return None
    
    # Get archived Daily Professional Notes
    daily_cursor = db.professional_client_notes.find(
        {
            "professional_id": current_user["user_id"],
            "client_id": client_id,
            "archived": True
        },
        {"_id": 0}
    ).sort([("note_date", -1), ("archived_at", -1)])
    
    daily_notes = await daily_cursor.to_list(length=100)
    for note in daily_notes:
        archived_notes.append({
            "note_id": note.get("note_id"),
            "note_type": "daily",
            "note_type_label": "Daily Professional Note (archived)",
            "note_date": get_note_date(note),
            "text": note.get("text"),
            "created_at": note.get("created_at").isoformat() if isinstance(note.get("created_at"), datetime) else note.get("created_at"),
            "updated_at": note.get("updated_at").isoformat() if isinstance(note.get("updated_at"), datetime) else note.get("updated_at"),
            "archived_at": note.get("archived_at").isoformat() if isinstance(note.get("archived_at"), datetime) else note.get("archived_at")
        })
    
    # Get archived Internal Professional Notes
    internal_cursor = db.professional_notes.find(
        {
            "professional_user_id": current_user["user_id"],
            "client_user_id": client_id,
            "archived": True
        },
        {"_id": 0}
    ).sort([("note_date", -1), ("archived_at", -1)])
    
    internal_notes = await internal_cursor.to_list(length=100)
    for note in internal_notes:
        archived_notes.append({
            "note_id": note.get("note_id"),
            "note_type": "internal",
            "note_type_label": "Internal Professional Note (archived)",
            "note_date": get_note_date(note),
            "text": note.get("note_text"),
            "is_important": note.get("is_important", False),
            "created_at": note.get("created_at").isoformat() if isinstance(note.get("created_at"), datetime) else note.get("created_at"),
            "updated_at": note.get("updated_at").isoformat() if isinstance(note.get("updated_at"), datetime) else note.get("updated_at"),
            "archived_at": note.get("archived_at").isoformat() if isinstance(note.get("archived_at"), datetime) else note.get("archived_at")
        })
    
    # Sort all by note_date desc, then archived_at desc
    archived_notes.sort(key=lambda x: (x.get("note_date") or "", x.get("archived_at") or ""), reverse=True)
    
    return {"archived_notes": archived_notes}


@app.post("/api/professional/clients/{client_id}/note")
async def upsert_professional_client_note(client_id: str, request: Request, current_user: dict = Depends(get_current_user)):
    """Create or update professional note for a client (Professional only).
    UPDATE: Only allowed within 15 minutes of creation."""
    is_professional = await check_professional_status(current_user["user_id"])
    if not is_professional:
        raise HTTPException(status_code=403, detail="Professional plan required")
    
    # Verify ownership
    client = await db.users.find_one({"user_id": client_id}, {"_id": 0, "professional_user_id": 1})
    if not client or client.get("professional_user_id") != current_user["user_id"]:
        raise HTTPException(status_code=403, detail="Access denied - client not linked to your account")
    
    body = await request.json()
    date = body.get("date")
    text = body.get("text", "").strip()
    
    if not date:
        raise HTTPException(status_code=400, detail="Date is required")
    
    # Validate text length (1-500 chars)
    if len(text) < 1:
        raise HTTPException(status_code=400, detail="Note text cannot be empty")
    if len(text) > 500:
        raise HTTPException(status_code=400, detail="Note text cannot exceed 500 characters")
    
    now = datetime.utcnow()
    
    # Check if note already exists (for edit window enforcement)
    existing = await db.professional_client_notes.find_one({
        "professional_id": current_user["user_id"],
        "client_id": client_id,
        "note_date": date,
        "archived": {"$ne": True}
    })
    
    if existing:
        # Editing existing note - check 15-min window
        created_at = existing.get("created_at")
        if created_at:
            if isinstance(created_at, str):
                created_at = datetime.fromisoformat(created_at.replace('Z', '+00:00'))
            elapsed = (now - created_at.replace(tzinfo=None)).total_seconds() / 60
            if elapsed > EDIT_WINDOW_MINUTES:
                raise HTTPException(status_code=403, detail="Editing locked after 15 minutes")
        
        # Update existing
        await db.professional_client_notes.update_one(
            {"note_id": existing["note_id"]},
            {"$set": {"text": text, "updated_at": now}}
        )
        return {"success": True, "date": date, "text": text, "note_id": existing["note_id"], "can_edit": True}
    else:
        # Create new
        note_id = str(uuid.uuid4())
        await db.professional_client_notes.insert_one({
            "note_id": note_id,
            "professional_id": current_user["user_id"],
            "client_id": client_id,
            "note_date": date,
            "text": text,
            "created_at": now,
            "updated_at": now,
            "archived": False
        })
        return {"success": True, "date": date, "text": text, "note_id": note_id, "can_edit": True}


@app.post("/api/professional/clients/{client_id}/note/archive")
async def archive_professional_client_note(client_id: str, request: Request, current_user: dict = Depends(get_current_user)):
    """Archive (soft delete) professional note for a client (Professional only)."""
    is_professional = await check_professional_status(current_user["user_id"])
    if not is_professional:
        raise HTTPException(status_code=403, detail="Professional plan required")
    
    # Verify ownership
    client = await db.users.find_one({"user_id": client_id}, {"_id": 0, "professional_user_id": 1})
    if not client or client.get("professional_user_id") != current_user["user_id"]:
        raise HTTPException(status_code=403, detail="Access denied - client not linked to your account")
    
    body = await request.json()
    date = body.get("date")
    
    if not date:
        raise HTTPException(status_code=400, detail="Date is required")
    
    # Soft delete by setting archived = true
    result = await db.professional_client_notes.update_one(
        {
            "professional_id": current_user["user_id"],
            "client_id": client_id,
            "note_date": date,
            "archived": {"$ne": True}
        },
        {"$set": {"archived": True, "archived_at": datetime.utcnow()}}
    )
    
    return {"success": True, "archived": result.modified_count > 0}


@app.delete("/api/professional/clients/{client_id}/note")
async def delete_professional_client_note(client_id: str, date: str, current_user: dict = Depends(get_current_user)):
    """DEPRECATED: Use archive instead. This now performs soft delete."""
    is_professional = await check_professional_status(current_user["user_id"])
    if not is_professional:
        raise HTTPException(status_code=403, detail="Professional plan required")
    
    # Verify ownership
    client = await db.users.find_one({"user_id": client_id}, {"_id": 0, "professional_user_id": 1})
    if not client or client.get("professional_user_id") != current_user["user_id"]:
        raise HTTPException(status_code=403, detail="Access denied - client not linked to your account")
    
    # Soft delete instead of hard delete
    result = await db.professional_client_notes.update_one(
        {
            "professional_id": current_user["user_id"],
            "client_id": client_id,
            "note_date": date,
            "archived": {"$ne": True}
        },
        {"$set": {"archived": True, "archived_at": datetime.utcnow()}}
    )
    
    return {"success": True, "deleted": result.modified_count > 0}


@app.get("/api/client/coach-note")
async def get_client_coach_note(date: str, current_user: dict = Depends(get_current_user)):
    """Get coach note for client (read-only). Returns note from linked professional for given date."""
    user_id = current_user["user_id"]
    
    # Get client's linked professional
    user = await db.users.find_one({"user_id": user_id}, {"_id": 0, "professional_user_id": 1})
    if not user or not user.get("professional_user_id"):
        return {"date": date, "text": None, "has_coach": False}
    
    professional_id = user["professional_user_id"]
    
    # Find note from linked professional (exclude archived)
    note = await db.professional_client_notes.find_one(
        {
            "professional_id": professional_id,
            "client_id": user_id,
            "note_date": date,
            "archived": {"$ne": True}
        },
        {"_id": 0}
    )
    
    return {
        "date": date, 
        "text": note.get("text") if note else None,
        "has_coach": True
    }


# ==================== PROFESSIONAL NOTES (SINGLE NOTE PER DATE) ====================
# Professional can create ONE note per client per date
# EDIT: Allowed within 15 minutes of creation
# DELETE: Soft delete only (archived = true)
# When creating for same date: update if within edit window, else archive old and create new

@app.get("/api/professional/clients/{client_id}/notes")
async def get_professional_notes(client_id: str, date: str = None, archived: bool = False, current_user: dict = Depends(get_current_user)):
    """Get professional notes for a client (Professional only). 
    If date provided, returns single note for that date.
    If no date, returns all notes sorted by date desc.
    Set archived=true to fetch archived notes instead of active ones."""
    is_professional = await check_professional_status(current_user["user_id"])
    if not is_professional:
        raise HTTPException(status_code=403, detail="Professional plan required")
    
    # Verify ownership
    client = await db.users.find_one({"user_id": client_id}, {"_id": 0, "professional_user_id": 1})
    if not client or client.get("professional_user_id") != current_user["user_id"]:
        raise HTTPException(status_code=403, detail="Access denied - client not linked to your account")
    
    query = {
        "professional_user_id": current_user["user_id"],
        "client_user_id": client_id
    }
    
    # Filter by archived status
    if archived:
        query["archived"] = True
    else:
        query["archived"] = {"$ne": True}
    
    if date:
        query["note_date"] = date
    
    # Get notes sorted: by date desc, then important first
    notes_cursor = db.professional_notes.find(
        query,
        {"_id": 0}
    ).sort([("note_date", -1), ("is_important", -1), ("created_at", -1)])
    
    notes = await notes_cursor.to_list(length=100)
    
    # Add can_edit flag and ensure note_date has fallback
    now = datetime.utcnow()
    for note in notes:
        created_at = note.get("created_at")
        can_edit = False
        if created_at:
            if isinstance(created_at, str):
                created_at = datetime.fromisoformat(created_at.replace('Z', '+00:00'))
            elapsed = (now - created_at.replace(tzinfo=None)).total_seconds() / 60
            can_edit = elapsed <= EDIT_WINDOW_MINUTES
        note["can_edit"] = can_edit
        
        # Ensure note_date has fallback from created_at
        if not note.get("note_date"):
            ca = note.get("created_at")
            if ca:
                if isinstance(ca, datetime):
                    note["note_date"] = ca.strftime("%Y-%m-%d")
                elif isinstance(ca, str):
                    note["note_date"] = ca[:10]
        
        # Convert datetime to ISO string for JSON
        if isinstance(note.get("created_at"), datetime):
            note["created_at"] = note["created_at"].isoformat()
        if isinstance(note.get("updated_at"), datetime):
            note["updated_at"] = note["updated_at"].isoformat()
    
    return {"notes": notes}


@app.post("/api/professional/clients/{client_id}/notes")
async def create_professional_note(client_id: str, request: Request, current_user: dict = Depends(get_current_user)):
    """Create or update professional note for a client.
    SINGLE NOTE PER DATE: If note exists for same date:
    - Within 15 min edit window: update existing
    - After 15 min: archive old note and create new"""
    is_professional = await check_professional_status(current_user["user_id"])
    if not is_professional:
        raise HTTPException(status_code=403, detail="Professional plan required")
    
    # Verify ownership
    client = await db.users.find_one({"user_id": client_id}, {"_id": 0, "professional_user_id": 1})
    if not client or client.get("professional_user_id") != current_user["user_id"]:
        raise HTTPException(status_code=403, detail="Access denied - client not linked to your account")
    
    body = await request.json()
    note_text = body.get("note_text", "").strip()
    is_important = body.get("is_important", False)
    note_date = body.get("note_date", datetime.utcnow().strftime("%Y-%m-%d"))
    
    # Validate note_text
    if not note_text:
        raise HTTPException(status_code=400, detail="Note text cannot be empty")
    if len(note_text) > 2000:
        raise HTTPException(status_code=400, detail="Note text cannot exceed 2000 characters")
    
    now = datetime.utcnow()
    
    # Check if note already exists for this date (single note per date)
    existing = await db.professional_notes.find_one({
        "professional_user_id": current_user["user_id"],
        "client_user_id": client_id,
        "note_date": note_date,
        "archived": {"$ne": True}
    })
    
    if existing:
        # Note exists for this date - check edit window
        created_at = existing.get("created_at")
        can_edit = False
        if created_at:
            if isinstance(created_at, str):
                created_at = datetime.fromisoformat(created_at.replace('Z', '+00:00'))
            elapsed = (now - created_at.replace(tzinfo=None)).total_seconds() / 60
            can_edit = elapsed <= EDIT_WINDOW_MINUTES
        
        if can_edit:
            # Within edit window - update existing note
            await db.professional_notes.update_one(
                {"note_id": existing["note_id"]},
                {"$set": {
                    "note_text": note_text,
                    "is_important": bool(is_important),
                    "updated_at": now
                }}
            )
            return {
                "note_id": existing["note_id"],
                "client_user_id": client_id,
                "professional_user_id": current_user["user_id"],
                "note_text": note_text,
                "is_important": bool(is_important),
                "note_date": note_date,
                "created_at": existing.get("created_at").isoformat() if isinstance(existing.get("created_at"), datetime) else existing.get("created_at"),
                "updated_at": now.isoformat(),
                "can_edit": True,
                "updated": True
            }
        else:
            # Outside edit window - archive old note and create new
            await db.professional_notes.update_one(
                {"note_id": existing["note_id"]},
                {"$set": {"archived": True, "archived_at": now}}
            )
    
    # Create new note
    note_id = str(uuid.uuid4())
    
    note = {
        "note_id": note_id,
        "client_user_id": client_id,
        "professional_user_id": current_user["user_id"],
        "note_text": note_text,
        "is_important": bool(is_important),
        "note_date": note_date,
        "created_at": now,
        "updated_at": now,
        "archived": False
    }
    
    await db.professional_notes.insert_one(note)
    
    # Return without _id
    return {
        "note_id": note_id,
        "client_user_id": client_id,
        "professional_user_id": current_user["user_id"],
        "note_text": note_text,
        "is_important": bool(is_important),
        "note_date": note_date,
        "created_at": now.isoformat(),
        "updated_at": now.isoformat(),
        "can_edit": True
    }


@app.put("/api/professional/clients/{client_id}/notes/{note_id}")
async def update_professional_note(client_id: str, note_id: str, request: Request, current_user: dict = Depends(get_current_user)):
    """Update a professional note (only within 15-minute edit window)."""
    is_professional = await check_professional_status(current_user["user_id"])
    if not is_professional:
        raise HTTPException(status_code=403, detail="Professional plan required")
    
    # Verify ownership
    client = await db.users.find_one({"user_id": client_id}, {"_id": 0, "professional_user_id": 1})
    if not client or client.get("professional_user_id") != current_user["user_id"]:
        raise HTTPException(status_code=403, detail="Access denied - client not linked to your account")
    
    # Find the note
    note = await db.professional_notes.find_one({
        "note_id": note_id,
        "professional_user_id": current_user["user_id"],
        "client_user_id": client_id,
        "archived": {"$ne": True}
    })
    
    if not note:
        raise HTTPException(status_code=404, detail="Note not found")
    
    # Check 15-minute edit window
    created_at = note.get("created_at")
    if created_at:
        if isinstance(created_at, str):
            created_at = datetime.fromisoformat(created_at.replace('Z', '+00:00'))
        elapsed = (datetime.utcnow() - created_at.replace(tzinfo=None)).total_seconds() / 60
        if elapsed > EDIT_WINDOW_MINUTES:
            raise HTTPException(status_code=403, detail="Editing locked after 15 minutes")
    
    body = await request.json()
    note_text = body.get("note_text", "").strip()
    is_important = body.get("is_important", note.get("is_important", False))
    
    if not note_text:
        raise HTTPException(status_code=400, detail="Note text cannot be empty")
    if len(note_text) > 2000:
        raise HTTPException(status_code=400, detail="Note text cannot exceed 2000 characters")
    
    now = datetime.utcnow()
    
    await db.professional_notes.update_one(
        {"note_id": note_id},
        {"$set": {
            "note_text": note_text,
            "is_important": bool(is_important),
            "updated_at": now
        }}
    )
    
    return {
        "success": True,
        "note_id": note_id,
        "note_text": note_text,
        "is_important": bool(is_important),
        "updated_at": now.isoformat()
    }


@app.post("/api/professional/clients/{client_id}/notes/{note_id}/archive")
async def archive_professional_note(client_id: str, note_id: str, current_user: dict = Depends(get_current_user)):
    """Archive (soft delete) a professional note."""
    is_professional = await check_professional_status(current_user["user_id"])
    if not is_professional:
        raise HTTPException(status_code=403, detail="Professional plan required")
    
    # Verify ownership
    client = await db.users.find_one({"user_id": client_id}, {"_id": 0, "professional_user_id": 1})
    if not client or client.get("professional_user_id") != current_user["user_id"]:
        raise HTTPException(status_code=403, detail="Access denied - client not linked to your account")
    
    result = await db.professional_notes.update_one(
        {
            "note_id": note_id,
            "professional_user_id": current_user["user_id"],
            "client_user_id": client_id,
            "archived": {"$ne": True}
        },
        {"$set": {"archived": True, "archived_at": datetime.utcnow()}}
    )
    
    return {"success": True, "archived": result.modified_count > 0}


async def verify_client_ownership(professional_user_id: str, client_id: str) -> dict:
    """Verify a professional has access to a client. Returns client data or raises 403."""
    client = await db.users.find_one({"user_id": client_id}, {"_id": 0, "password": 0})
    if not client:
        raise HTTPException(status_code=404, detail="Client not found")
    if client.get("professional_user_id") != professional_user_id:
        raise HTTPException(status_code=403, detail="Access denied - client not linked to your account")
    return client


@app.get("/api/professional/clients/{client_id}/reports/daily")
async def get_client_daily_report(client_id: str, date: str, current_user: dict = Depends(get_current_user)):
    """Get daily report for a client (Professional only, read-only)."""
    is_professional = await check_professional_status(current_user["user_id"])
    if not is_professional:
        raise HTTPException(status_code=403, detail="Professional plan required")
    
    client = await verify_client_ownership(current_user["user_id"], client_id)
    profile = client.get("profile", {})
    
    # Get diary entries for the date
    entries = await db.diary_entries.find(
        {"user_id": client_id, "date": date},
        {"_id": 0}
    ).to_list(length=200)
    
    # Calculate totals
    totals = {
        "calories": 0, "protein": 0, "carbs": 0, "fats": 0, "fiber": 0,
        "calcium": 0, "potassium": 0, "sodium": 0, "iron": 0,
        "magnesium": 0, "vitamin_c": 0, "vitamin_d": 0, "vitamin_b12": 0
    }
    
    for entry in entries:
        totals["calories"] += entry.get("calories", 0) or 0
        totals["protein"] += entry.get("protein", 0) or 0
        totals["carbs"] += entry.get("carbs", 0) or 0
        totals["fats"] += entry.get("fats", 0) or 0
        totals["fiber"] += entry.get("fiber", 0) or 0
        totals["calcium"] += entry.get("calcium", 0) or 0
        totals["potassium"] += entry.get("potassium", 0) or 0
        totals["sodium"] += entry.get("sodium", 0) or 0
        totals["iron"] += entry.get("iron", 0) or 0
        totals["magnesium"] += entry.get("magnesium", 0) or 0
        totals["vitamin_c"] += entry.get("vitamin_c", 0) or 0
        totals["vitamin_d"] += entry.get("vitamin_d", 0) or 0
        totals["vitamin_b12"] += entry.get("vitamin_b12", 0) or 0
    
    # Get water data
    water_entry = await db.water_entries.find_one({"user_id": client_id, "date": date}, {"_id": 0})
    water_ml = water_entry.get("amount_ml", 0) if water_entry else 0
    
    # Estimate water from foods
    estimated_water = compute_estimated_food_water_ml(entries)
    
    # Get water goal
    custom_water_goal = profile.get("water_goal_ml")
    weight_kg = profile.get("weight") or profile.get("weightKg") or 0
    default_water_goal = calculate_default_water_goal_ml(weight_kg)
    water_goal_ml = custom_water_goal if custom_water_goal else default_water_goal
    
    hydration = {
        "logged_water_ml": water_ml,
        "estimated_food_water_ml": estimated_water,
        "total_hydration_ml": water_ml + estimated_water,
        "water_goal_ml": water_goal_ml
    }
    
    return {
        "date": date,
        "entries": convert_objectid_to_str(entries),
        "totals": totals,
        "hydration": hydration,
        "client_name": client.get("name"),
        "units_system": profile.get("units_system", "metric")
    }


@app.get("/api/professional/clients/{client_id}/reports/weekly")
async def get_client_weekly_report(client_id: str, week_start: str, current_user: dict = Depends(get_current_user)):
    """Get weekly report for a client (Professional only, read-only)."""
    is_professional = await check_professional_status(current_user["user_id"])
    if not is_professional:
        raise HTTPException(status_code=403, detail="Professional plan required")
    
    client = await verify_client_ownership(current_user["user_id"], client_id)
    profile = client.get("profile", {})
    
    # Calculate week dates
    start_date = datetime.strptime(week_start, "%Y-%m-%d")
    end_date = start_date + timedelta(days=6)
    week_end = end_date.strftime("%Y-%m-%d")
    
    # Get entries for the week
    entries = await db.diary_entries.find({
        "user_id": client_id,
        "date": {"$gte": week_start, "$lte": week_end}
    }, {"_id": 0}).to_list(length=1000)
    
    # Get water entries
    water_entries = await db.water_entries.find({
        "user_id": client_id,
        "date": {"$gte": week_start, "$lte": week_end}
    }, {"_id": 0}).to_list(length=7)
    
    # Calculate daily totals
    daily_data = {}
    for entry in entries:
        date = entry.get("date")
        if date not in daily_data:
            daily_data[date] = {"calories": 0, "protein": 0, "carbs": 0, "fats": 0, "fiber": 0, "entries": []}
        daily_data[date]["calories"] += entry.get("calories", 0) or 0
        daily_data[date]["protein"] += entry.get("protein", 0) or 0
        daily_data[date]["carbs"] += entry.get("carbs", 0) or 0
        daily_data[date]["fats"] += entry.get("fats", 0) or 0
        daily_data[date]["fiber"] += entry.get("fiber", 0) or 0
        daily_data[date]["entries"].append(entry)
    
    # Add water data
    water_by_date = {w["date"]: w.get("amount_ml", 0) for w in water_entries}
    for date in daily_data:
        daily_data[date]["water_ml"] = water_by_date.get(date, 0)
        daily_data[date]["estimated_water_ml"] = compute_estimated_food_water_ml(daily_data[date]["entries"])
    
    # Calculate averages
    days_with_data = len(daily_data)
    if days_with_data > 0:
        avg_calories = sum(d["calories"] for d in daily_data.values()) / days_with_data
        avg_protein = sum(d["protein"] for d in daily_data.values()) / days_with_data
        avg_carbs = sum(d["carbs"] for d in daily_data.values()) / days_with_data
        avg_fats = sum(d["fats"] for d in daily_data.values()) / days_with_data
    else:
        avg_calories = avg_protein = avg_carbs = avg_fats = 0
    
    return {
        "week_start": week_start,
        "week_end": week_end,
        "daily_data": {k: {key: v for key, v in d.items() if key != "entries"} for k, d in daily_data.items()},
        "averages": {
            "calories": round(avg_calories),
            "protein": round(avg_protein, 1),
            "carbs": round(avg_carbs, 1),
            "fats": round(avg_fats, 1)
        },
        "days_logged": days_with_data,
        "client_name": client.get("name"),
        "units_system": profile.get("units_system", "metric")
    }


@app.get("/api/professional/clients/{client_id}/reports/monthly")
async def get_client_monthly_report(client_id: str, month: str, current_user: dict = Depends(get_current_user)):
    """Get monthly report for a client (Professional only, read-only)."""
    is_professional = await check_professional_status(current_user["user_id"])
    if not is_professional:
        raise HTTPException(status_code=403, detail="Professional plan required")
    
    client = await verify_client_ownership(current_user["user_id"], client_id)
    profile = client.get("profile", {})
    
    # Parse month (YYYY-MM)
    year, mon = month.split("-")
    start_date = f"{month}-01"
    # Calculate last day of month
    if int(mon) == 12:
        end_date = f"{int(year)+1}-01-01"
    else:
        end_date = f"{year}-{int(mon)+1:02d}-01"
    
    # Get entries for the month
    entries = await db.diary_entries.find({
        "user_id": client_id,
        "date": {"$gte": start_date, "$lt": end_date}
    }, {"_id": 0}).to_list(length=5000)
    
    # Calculate daily totals
    daily_data = {}
    for entry in entries:
        date = entry.get("date")
        if date not in daily_data:
            daily_data[date] = {"calories": 0, "protein": 0, "carbs": 0, "fats": 0}
        daily_data[date]["calories"] += entry.get("calories", 0) or 0
        daily_data[date]["protein"] += entry.get("protein", 0) or 0
        daily_data[date]["carbs"] += entry.get("carbs", 0) or 0
        daily_data[date]["fats"] += entry.get("fats", 0) or 0
    
    # Calculate averages
    days_with_data = len(daily_data)
    if days_with_data > 0:
        avg_calories = sum(d["calories"] for d in daily_data.values()) / days_with_data
        avg_protein = sum(d["protein"] for d in daily_data.values()) / days_with_data
    else:
        avg_calories = avg_protein = 0
    
    return {
        "month": month,
        "daily_data": daily_data,
        "averages": {
            "calories": round(avg_calories),
            "protein": round(avg_protein, 1)
        },
        "days_logged": days_with_data,
        "client_name": client.get("name"),
        "units_system": profile.get("units_system", "metric")
    }


@app.get("/api/professional/clients/{client_id}/reports/yearly")
async def get_client_yearly_report(client_id: str, year: int, current_user: dict = Depends(get_current_user)):
    """Get yearly report for a client (Professional only, read-only)."""
    is_professional = await check_professional_status(current_user["user_id"])
    if not is_professional:
        raise HTTPException(status_code=403, detail="Professional plan required")
    
    client = await verify_client_ownership(current_user["user_id"], client_id)
    profile = client.get("profile", {})
    
    start_date = f"{year}-01-01"
    end_date = f"{year}-12-31"
    
    # Get monthly averages
    entries = await db.diary_entries.find({
        "user_id": client_id,
        "date": {"$gte": start_date, "$lte": end_date}
    }, {"_id": 0}).to_list(length=50000)
    
    # Group by month
    monthly_data = {}
    for entry in entries:
        date = entry.get("date", "")
        month = date[:7] if date else None
        if not month:
            continue
        if month not in monthly_data:
            monthly_data[month] = {"calories": 0, "protein": 0, "days": set()}
        monthly_data[month]["calories"] += entry.get("calories", 0) or 0
        monthly_data[month]["protein"] += entry.get("protein", 0) or 0
        monthly_data[month]["days"].add(date)
    
    # Calculate monthly averages
    monthly_averages = {}
    for month, data in monthly_data.items():
        days = len(data["days"])
        if days > 0:
            monthly_averages[month] = {
                "avg_calories": round(data["calories"] / days),
                "avg_protein": round(data["protein"] / days, 1),
                "days_logged": days
            }
    
    return {
        "year": year,
        "monthly_data": monthly_averages,
        "total_days_logged": sum(d["days_logged"] for d in monthly_averages.values()),
        "client_name": client.get("name"),
        "units_system": profile.get("units_system", "metric")
    }


@app.get("/api/professional/clients/{client_id}/export/csv")
async def export_client_csv(
    client_id: str,
    type: str,
    from_date: str = None,
    to_date: str = None,
    current_user: dict = Depends(get_current_user)
):
    """Export client data as CSV (Professional only, read-only)."""
    user_id = current_user["user_id"]
    
    # CSV rate limit: 1 per 30 seconds (unified with frontend)
    allowed, remaining = check_csv_rate_limit(user_id)
    if not allowed:
        logger.warning(f"[CSV Export] Rate limit exceeded for user {user_id}")
        return JSONResponse(
            status_code=429,
            content={
                "detail": {
                    "code": "EXPORT_COOLDOWN",
                    "message": "Too many export requests. Please wait.",
                    "retry_after_seconds": 30
                }
            },
            headers={"Retry-After": "30"}
        )
    
    is_professional = await check_professional_status(user_id)
    if not is_professional:
        raise HTTPException(status_code=403, detail="Professional plan required")
    
    client = await verify_client_ownership(current_user["user_id"], client_id)
    profile = client.get("profile", {})
    units_system = profile.get("units_system", "metric")
    is_imperial = units_system == "imperial"
    
    # Validate type
    valid_types = ["dailyTotals", "foodLogs", "weight"]
    if type not in valid_types:
        raise HTTPException(status_code=400, detail=f"Invalid export type. Valid types: {', '.join(valid_types)}")
    
    # Validate date range
    if not from_date or not to_date:
        raise HTTPException(status_code=400, detail="Both from_date and to_date are required")
    
    try:
        start = datetime.strptime(from_date, "%Y-%m-%d")
        end = datetime.strptime(to_date, "%Y-%m-%d")
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid date format. Use YYYY-MM-DD")
    
    if end < start:
        raise HTTPException(status_code=400, detail="End date must be after start date")
    
    if (end - start).days > 365:
        raise HTTPException(status_code=400, detail="Maximum date range is 365 days")
    
    # Generate CSV
    output = io.StringIO()
    writer = csv.writer(output)
    
    client_name = client.get("name", "Client")
    
    if type == "dailyTotals":
        if is_imperial:
            writer.writerow(["date", "calories", "protein_g", "carbs_g", "fat_g", "fiber_g", "sugar_g", "water_fl_oz"])
        else:
            writer.writerow(["date", "calories", "protein_g", "carbs_g", "fat_g", "fiber_g", "sugar_g", "water_ml"])
        
        entries = await db.diary_entries.find({
            "user_id": client_id,
            "date": {"$gte": from_date, "$lte": to_date}
        }, {"_id": 0}).to_list(length=10000)
        
        water_entries = await db.water_entries.find({
            "user_id": client_id,
            "date": {"$gte": from_date, "$lte": to_date}
        }, {"_id": 0}).to_list(length=365)
        water_by_date = {w["date"]: w.get("amount_ml", 0) for w in water_entries}
        
        daily = {}
        for entry in entries:
            date = entry.get("date")
            if date not in daily:
                daily[date] = {"calories": 0, "protein": 0, "carbs": 0, "fat": 0, "fiber": 0, "sugar": None}
            daily[date]["calories"] += entry.get("calories", 0) or 0
            daily[date]["protein"] += entry.get("protein", 0) or 0
            daily[date]["carbs"] += entry.get("carbs", 0) or 0
            daily[date]["fat"] += entry.get("fats", 0) or 0
            daily[date]["fiber"] += entry.get("fiber", 0) or 0
            # Sugar: sum only if present (NULL-safe)
            entry_sugar = entry.get("sugar")
            if entry_sugar is not None:
                if daily[date]["sugar"] is None:
                    daily[date]["sugar"] = 0
                daily[date]["sugar"] += entry_sugar
        
        for date in sorted(daily.keys()):
            d = daily[date]
            water = water_by_date.get(date, 0)
            if is_imperial:
                water = round(water * 0.033814, 1)
            sugar_val = round(d["sugar"], 1) if d["sugar"] is not None else ""
            writer.writerow([date, round(d["calories"]), round(d["protein"],1), round(d["carbs"],1), round(d["fat"],1), round(d["fiber"],1), sugar_val, water])
    
    elif type == "foodLogs":
        if is_imperial:
            writer.writerow(["date", "meal_type", "food_name", "serving_oz", "calories", "protein_g", "carbs_g", "fat_g"])
        else:
            writer.writerow(["date", "meal_type", "food_name", "serving_g", "calories", "protein_g", "carbs_g", "fat_g"])
        
        entries = await db.diary_entries.find({
            "user_id": client_id,
            "date": {"$gte": from_date, "$lte": to_date}
        }, {"_id": 0}).sort("date", 1).to_list(length=10000)
        
        for entry in entries:
            serving = entry.get("grams") or entry.get("serving_amount") or 0
            if is_imperial:
                serving = round(serving / 28.35, 1)
            writer.writerow([
                entry.get("date"),
                entry.get("meal_type", ""),
                entry.get("food_name", ""),
                serving,
                round(entry.get("calories", 0) or 0),
                round(entry.get("protein", 0) or 0, 1),
                round(entry.get("carbs", 0) or 0, 1),
                round(entry.get("fats", 0) or 0, 1)
            ])
    
    elif type == "weight":
        if is_imperial:
            writer.writerow(["date", "weight_lbs", "bmi"])
        else:
            writer.writerow(["date", "weight_kg", "bmi"])
        
        weights = await db.weight_entries.find({
            "user_id": client_id,
            "date": {"$gte": from_date, "$lte": to_date}
        }, {"_id": 0}).sort("date", 1).to_list(length=365)
        
        height_cm = profile.get("height")
        for w in weights:
            weight_kg = w.get("weight_kg", 0)
            bmi = ""
            if height_cm and weight_kg:
                height_m = height_cm / 100
                bmi = round(weight_kg / (height_m * height_m), 1)
            
            weight_display = round(weight_kg * 2.20462, 1) if is_imperial else weight_kg
            writer.writerow([w.get("date"), weight_display, bmi])
    
    output.seek(0)
    filename = f"{client_name.replace(' ', '_')}_{type}_{from_date}_to_{to_date}.csv"
    
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename={filename}"}
    )


@app.get("/api/professional/clients/{client_id}/export/pdf")
async def export_client_pdf(
    request: Request,
    client_id: str,
    type: str,
    date: str = None,
    weekStart: str = None,
    month: str = None,
    year: int = None,
    client_request_id: str = None,
    current_user: dict = Depends(get_current_user)
):
    """Export client report as PDF (Professional only, read-only).
    
    This endpoint verifies ownership and then forwards to the main PDF export
    endpoint with clientId to reuse the same generation logic.
    """
    user_id = current_user["user_id"]
    
    # Note: Rate limiting is handled by export_pdf() to avoid double-counting
    
    # Enhanced debug logging (env-guarded)
    if DEBUG_MODE:
        logger.info(f"[Prof PDF Export DEBUG] === START ===")
        logger.info(f"[Prof PDF Export DEBUG] professional_user_id={user_id}")
        logger.info(f"[Prof PDF Export DEBUG] client_id_from_path={client_id}")
        logger.info(f"[Prof PDF Export DEBUG] report_type={type}")
        logger.info(f"[Prof PDF Export DEBUG] params: date={date}, weekStart={weekStart}, month={month}, year={year}")
    
    print(f"[Prof PDF Export] Request: requesterUserId={user_id}, clientId={client_id}, type={type}")
    print(f"[Prof PDF Export] Params: date={date}, weekStart={weekStart}, month={month}, year={year}")
    
    is_professional = await check_professional_status(user_id)
    if not is_professional:
        raise HTTPException(status_code=403, detail="Professional plan required")
    
    # Verify ownership
    try:
        client = await verify_client_ownership(user_id, client_id)
        if DEBUG_MODE:
            logger.info(f"[Prof PDF Export DEBUG] Ownership verified: client_name={client.get('name')}, client_email={client.get('email')}")
            logger.info(f"[Prof PDF Export DEBUG] client.user_id={client.get('user_id')}, client.professional_user_id={client.get('professional_user_id')}")
        print(f"[Prof PDF Export] Ownership verified for client: {client.get('name', 'Unknown')}")
    except HTTPException as e:
        print(f"[Prof PDF Export] Ownership DENIED: {e.detail}")
        raise
    
    # Pre-check: Query diary entries to see what we're working with (debug only)
    if DEBUG_MODE:
        # Calculate date range for debug
        start_d, end_d = None, None
        if type == "daily" and date:
            start_d = end_d = date
        elif type == "weekly" and weekStart:
            start_d = weekStart
            end_d = (datetime.strptime(weekStart, "%Y-%m-%d") + timedelta(days=6)).strftime("%Y-%m-%d")
        elif type == "monthly" and month:
            year_m, month_m = int(month.split("-")[0]), int(month.split("-")[1])
            from calendar import monthrange
            last_day = monthrange(year_m, month_m)[1]
            start_d = f"{month}-01"
            end_d = f"{month}-{last_day:02d}"
        elif type == "yearly" and year:
            start_d = f"{year}-01-01"
            end_d = f"{year}-12-31"
        
        if start_d and end_d:
            debug_count = await db.diary_entries.count_documents({
                "user_id": client_id,
                "date": {"$gte": start_d, "$lte": end_d}
            })
            debug_sample = await db.diary_entries.find({
                "user_id": client_id,
                "date": {"$gte": start_d, "$lte": end_d}
            }, {"_id": 0, "date": 1}).limit(2).to_list(2)
            sample_dates = [e.get("date") for e in debug_sample]
            logger.info(f"[Prof PDF Export DEBUG] date_range={start_d} to {end_d}")
            logger.info(f"[Prof PDF Export DEBUG] diary_entry_count={debug_count}")
            logger.info(f"[Prof PDF Export DEBUG] sample_entry_dates={sample_dates}")
    
    # Forward to the main PDF export endpoint logic with clientId
    # This reuses the exact same PDF generation as Personal
    return await export_pdf(
        request=request,
        type=type,
        weekStart=weekStart,
        month=month,
        year=year,
        date=date,
        clientId=client_id,
        client_request_id=client_request_id,
        current_user=current_user
    )


# ============== DAILY NOTES ==============

@app.post("/api/daily-notes")
async def save_daily_note(note: DailyNoteCreate, current_user: dict = Depends(get_current_user)):
    """Save or update daily note for a specific date (one note per day)"""
    user_id = current_user["user_id"]
    
    # Validate note length
    if len(note.note_text) > 200:
        raise HTTPException(status_code=400, detail="Note must be 200 characters or less")
    
    note_data = {
        "user_id": user_id,
        "date": note.date,
        "note_text": note.note_text.strip(),
        "updated_at": datetime.now(timezone.utc).isoformat() + 'Z'
    }
    
    # Upsert - one note per day
    await db.daily_notes.update_one(
        {"user_id": user_id, "date": note.date},
        {"$set": note_data},
        upsert=True
    )
    
    return {"message": "Note saved", "note": note_data}

@app.get("/api/daily-notes/{date}")
async def get_daily_note(date: str, current_user: dict = Depends(get_current_user)):
    """Get daily note for a specific date"""
    user_id = current_user["user_id"]
    
    note = await db.daily_notes.find_one(
        {"user_id": user_id, "date": date},
        {"_id": 0}
    )
    
    return {"note": note}

@app.get("/api/daily-notes")
async def get_daily_notes_range(start_date: str, end_date: str, current_user: dict = Depends(get_current_user)):
    """Get daily notes for a date range (for reports)"""
    user_id = current_user["user_id"]
    
    notes = await db.daily_notes.find(
        {
            "user_id": user_id,
            "date": {"$gte": start_date, "$lte": end_date}
        },
        {"_id": 0}
    ).to_list(length=100)
    
    return {"notes": notes}

@app.delete("/api/daily-notes/{date}")
async def delete_daily_note(date: str, current_user: dict = Depends(get_current_user)):
    """Delete daily note for a specific date"""
    user_id = current_user["user_id"]
    
    result = await db.daily_notes.delete_one({"user_id": user_id, "date": date})
    
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Note not found")
    
    return {"message": "Note deleted"}


# ============== NUTRITIONIST NOTES ==============
@app.get("/api/notes")
async def get_nutritionist_note(date: str, current_user: dict = Depends(get_current_user)):
    """Get nutritionist note for a specific date"""
    note = await db.nutritionist_notes.find_one(
        {"user_id": current_user["user_id"], "date": date},
        {"_id": 0}
    )
    if not note:
        return {"date": date, "note_text": None, "exists": False}
    return {"date": date, "note_text": note.get("note_text"), "exists": True, "updated_at": note.get("updated_at")}

@app.put("/api/notes")
async def upsert_nutritionist_note(note: NutritionistNoteCreate, current_user: dict = Depends(get_current_user)):
    """Create or update nutritionist note for a specific date (auth required)"""
    now = datetime.now(timezone.utc).isoformat()
    
    # Validate date format
    try:
        datetime.strptime(note.date, "%Y-%m-%d")
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid date format. Use YYYY-MM-DD")
    
    # Check if note exists
    existing = await db.nutritionist_notes.find_one(
        {"user_id": current_user["user_id"], "date": note.date}
    )
    
    if existing:
        # Update existing note
        await db.nutritionist_notes.update_one(
            {"user_id": current_user["user_id"], "date": note.date},
            {"$set": {"note_text": note.note_text, "updated_at": now}}
        )
        return {"message": "Note updated", "date": note.date, "note_text": note.note_text}
    else:
        # Create new note
        note_doc = {
            "note_id": str(uuid.uuid4()),
            "user_id": current_user["user_id"],
            "date": note.date,
            "note_text": note.note_text,
            "created_at": now,
            "updated_at": now
        }
        await db.nutritionist_notes.insert_one(note_doc)
        return {"message": "Note created", "date": note.date, "note_text": note.note_text}

@app.delete("/api/notes")
async def delete_nutritionist_note(date: str, current_user: dict = Depends(get_current_user)):
    """Delete nutritionist note for a specific date"""
    result = await db.nutritionist_notes.delete_one(
        {"user_id": current_user["user_id"], "date": date}
    )
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Note not found")
    return {"message": "Note deleted"}


# ============== SHARE LINK (Nutritionist) ==============

@app.get("/api/share/settings")
async def get_share_settings(current_user: dict = Depends(get_current_user)):
    """Get current share link settings. Requires Pro or Professional plan."""
    # Check if user has pro or professional plan
    is_pro = await check_pro_status(current_user["user_id"])
    if not is_pro:
        raise HTTPException(status_code=403, detail="Share link is a Pro feature. Please upgrade to access.")
    
    user = await db.users.find_one({"user_id": current_user["user_id"]})
    
    share_enabled = user.get("share_enabled", False)
    share_token = user.get("share_token")
    
    return {
        "enabled": share_enabled,
        "token": share_token if share_enabled else None,
        "share_url": f"{APP_URL}/shared/{share_token}" if share_enabled and share_token else None
    }

@app.post("/api/share/toggle")
async def toggle_share_link(data: ShareLinkToggle, current_user: dict = Depends(get_current_user)):
    """Enable or disable share link. Requires Pro or Professional plan."""
    # Check if user has pro or professional plan
    is_pro = await check_pro_status(current_user["user_id"])
    if not is_pro:
        raise HTTPException(status_code=403, detail="Share link is a Pro feature. Please upgrade to access.")
    
    user_id = current_user["user_id"]
    
    if data.enabled:
        # Generate new token if enabling and no token exists
        user = await db.users.find_one({"user_id": user_id})
        share_token = user.get("share_token")
        
        if not share_token:
            share_token = str(uuid.uuid4()).replace("-", "")[:24]
        
        await db.users.update_one(
            {"user_id": user_id},
            {"$set": {"share_enabled": True, "share_token": share_token}}
        )
        
        return {
            "enabled": True,
            "token": share_token,
            "share_url": f"{APP_URL}/shared/{share_token}"
        }
    else:
        await db.users.update_one(
            {"user_id": user_id},
            {"$set": {"share_enabled": False}}
        )
        return {"enabled": False, "token": None, "share_url": None}

@app.post("/api/share/regenerate")
async def regenerate_share_link(current_user: dict = Depends(get_current_user)):
    """Regenerate share token (invalidates old links). Requires Pro or Professional plan."""
    # Check if user has pro or professional plan
    is_pro = await check_pro_status(current_user["user_id"])
    if not is_pro:
        raise HTTPException(status_code=403, detail="Share link is a Pro feature. Please upgrade to access.")
    
    user_id = current_user["user_id"]
    
    new_token = str(uuid.uuid4()).replace("-", "")[:24]
    
    await db.users.update_one(
        {"user_id": user_id},
        {"$set": {"share_token": new_token, "share_enabled": True}}
    )
    
    return {
        "enabled": True,
        "token": new_token,
        "share_url": f"{APP_URL}/shared/{new_token}"
    }

# Public endpoint - NO AUTH REQUIRED (always read-only)
@app.get("/api/public/shared/{token}")
async def get_shared_data(token: str, date: Optional[str] = None):
    """Public read-only endpoint for nutritionist access"""
    # Find user by share token
    user = await db.users.find_one({"share_token": token, "share_enabled": True})
    
    if not user:
        raise HTTPException(status_code=404, detail="Share link not found or disabled")
    
    user_id = user["user_id"]
    profile = user.get("profile", {})
    
    # Use provided date or today
    if not date:
        date = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    
    # Get diary data for the date
    entries = await db.diary_entries.find({"user_id": user_id, "date": date}).to_list(length=100)
    
    # Normalize timestamps
    entries = [normalize_entry_timestamps(e) for e in entries]
    
    # Group by meal type
    meals = {"breakfast": [], "lunch": [], "dinner": [], "snack": []}
    totals = {"calories": 0, "protein": 0, "carbs": 0, "fats": 0, "fiber": 0, "entry_count": 0}
    
    for entry in entries:
        meal_type = entry.get("meal_type", "snack")
        if meal_type not in meals:
            meal_type = "snack"
        meals[meal_type].append(entry)
        totals["calories"] += entry.get("calories", 0)
        totals["protein"] += entry.get("protein", 0)
        totals["carbs"] += entry.get("carbs", 0)
        totals["fats"] += entry.get("fats", 0)
        totals["fiber"] += entry.get("fiber", 0)
        totals["entry_count"] += 1
    
    # Round totals
    for key in ["calories", "protein", "carbs", "fats", "fiber"]:
        totals[key] = round(totals[key], 1)
    
    # Compute daily micronutrient totals (same logic as Daily view)
    micro_totals = {
        "calcium": 0, "potassium": 0, "sodium": 0, "iron": 0,
        "magnesium": 0, "vitamin_c": 0, "vitamin_d": 0, "vitamin_b12": 0,
        "has_data": False
    }
    for entry in entries:
        nested = entry.get("micronutrients", {}) or {}
        ca = entry.get("calcium") or nested.get("calcium") or 0
        k = entry.get("potassium") or nested.get("potassium") or 0
        na = entry.get("sodium") or nested.get("sodium") or 0
        fe = entry.get("iron") or nested.get("iron") or 0
        mg = entry.get("magnesium") or nested.get("magnesium") or 0
        vc = entry.get("vitamin_c") or nested.get("vitamin_c") or 0
        vd = entry.get("vitamin_d") or nested.get("vitamin_d") or 0
        vb12 = entry.get("vitamin_b12") or nested.get("vitamin_b12") or 0
        
        micro_totals["calcium"] += ca
        micro_totals["potassium"] += k
        micro_totals["sodium"] += na
        micro_totals["iron"] += fe
        micro_totals["magnesium"] += mg
        micro_totals["vitamin_c"] += vc
        micro_totals["vitamin_d"] += vd
        micro_totals["vitamin_b12"] += vb12
        
        if any([ca, k, na, fe, mg, vc, vd, vb12]):
            micro_totals["has_data"] = True
    
    # Round micronutrients
    totals["micronutrients"] = {
        "calcium_mg": round(micro_totals["calcium"], 1),
        "potassium_mg": round(micro_totals["potassium"], 1),
        "sodium_mg": round(micro_totals["sodium"], 1),
        "iron_mg": round(micro_totals["iron"], 2),
        "magnesium_mg": round(micro_totals["magnesium"], 1),
        "vitamin_c_mg": round(micro_totals["vitamin_c"], 1),
        "vitamin_d_mcg": round(micro_totals["vitamin_d"], 2),
        "vitamin_b12_mcg": round(micro_totals["vitamin_b12"], 2),
        "has_data": micro_totals["has_data"]
    }
    
    # Get daily note
    note = await db.daily_notes.find_one({"user_id": user_id, "date": date}, {"_id": 0, "user_id": 0})
    
    # Get nutritionist note (read-only in share link)
    nutritionist_note = await db.nutritionist_notes.find_one(
        {"user_id": user_id, "date": date}, 
        {"_id": 0, "user_id": 0, "note_id": 0}
    )
    
    # Get week consistency
    today = datetime.strptime(date, "%Y-%m-%d")
    day_of_week = today.weekday()
    week_start = today - timedelta(days=day_of_week)
    week_end = week_start + timedelta(days=6)
    
    days_logged = 0
    for i in range(7):
        check_date = (week_start + timedelta(days=i)).strftime("%Y-%m-%d")
        count = await db.diary_entries.count_documents({"user_id": user_id, "date": check_date})
        if count > 0:
            days_logged += 1
    
    # Get calorie target from profile
    calorie_target = profile.get("daily_calorie_target", 2000)
    
    # Get user allergies for warning display
    user_allergies = profile.get("allergens", [])
    
    return {
        "date": date,
        "user_name": user.get("name", "User"),
        "entries": convert_objectid_to_str(entries),
        "meals": convert_objectid_to_str(meals),
        "totals": totals,
        "daily_note": note,
        "nutritionist_note": nutritionist_note,
        "week_consistency": {"days_logged": days_logged, "total_days": 7},
        "calorie_target": calorie_target,
        "user_allergies": user_allergies,
        "macro_targets": {
            "protein": profile.get("daily_protein_target"),
            "carbs": profile.get("daily_carb_target"),
            "fats": profile.get("daily_fat_target"),
            "fiber": profile.get("daily_fiber_target")
        }
    }

@app.get("/api/public/shared/{token}/weekly")
async def get_shared_weekly(token: str, week_start: Optional[str] = None):
    """Public read-only weekly report for nutritionist"""
    user = await db.users.find_one({"share_token": token, "share_enabled": True})
    
    if not user:
        raise HTTPException(status_code=404, detail="Share link not found or disabled")
    
    user_id = user["user_id"]
    
    # Default to current week
    if not week_start:
        today = datetime.now(timezone.utc)
        day_of_week = today.weekday()
        week_start = (today - timedelta(days=day_of_week)).strftime("%Y-%m-%d")
    
    week_end = (datetime.strptime(week_start, "%Y-%m-%d") + timedelta(days=6)).strftime("%Y-%m-%d")
    
    # Try to get existing snapshot
    snapshot = await db.weekly_report_snapshots.find_one(
        {"user_id": user_id, "week_start": week_start},
        {"_id": 0, "user_id": 0}
    )
    
    if snapshot:
        # Always compute fresh micronutrients (same as Weekly Reports view)
        micronutrient_averages = await compute_weekly_micronutrients(user_id, week_start, week_end)
        snapshot["micronutrient_averages"] = micronutrient_averages
        return {"report": snapshot, "user_name": user.get("name", "User")}
    
    # Generate snapshot if doesn't exist
    snapshot = await generate_weekly_report_snapshot(user_id, week_start)
    if snapshot:
        snapshot.pop("user_id", None)
        return {"report": snapshot, "user_name": user.get("name", "User")}
    
    raise HTTPException(status_code=404, detail="No data available for this week")

@app.get("/api/public/shared/{token}/monthly")
async def get_shared_monthly(token: str, month: Optional[str] = None):
    """Public read-only monthly report for nutritionist"""
    user = await db.users.find_one({"share_token": token, "share_enabled": True})
    
    if not user:
        raise HTTPException(status_code=404, detail="Share link not found or disabled")
    
    user_id = user["user_id"]
    
    # Default to current month
    if not month:
        month = datetime.now(timezone.utc).strftime("%Y-%m")
    
    # Try to get existing snapshot
    snapshot = await db.monthly_report_snapshots.find_one(
        {"user_id": user_id, "month": month},
        {"_id": 0, "user_id": 0}
    )
    
    if snapshot:
        # Always compute fresh micronutrients (same as Monthly view)
        micronutrient_averages = await compute_monthly_micronutrients(user_id, month)
        snapshot["micronutrient_averages"] = micronutrient_averages
        return {"report": snapshot, "user_name": user.get("name", "User")}
    
    # Generate snapshot if doesn't exist
    snapshot = await generate_monthly_report_snapshot(user_id, month)
    if snapshot:
        snapshot.pop("user_id", None)
        return {"report": snapshot, "user_name": user.get("name", "User")}
    
    raise HTTPException(status_code=404, detail="No data available for this month")


# Food Query with Natural Language Processing
@app.post("/api/foods/query")
async def query_food_calories(request: FoodQueryRequest, current_user: dict = Depends(get_current_user)):
    """Parse natural language food query using NutriPilot and return structured nutrition data"""
    user_id = current_user["user_id"]
    
    # Check FREE tier limits for Quick Lookup
    if await is_free_plan(user_id):
        limit_check = await check_quick_lookup_limit(user_id)
        if not limit_check["allowed"]:
            # Return 429 for rate limit, 403 for daily limit
            status_code = 429 if limit_check["reason"] == "RATE_LIMITED" else 403
            raise HTTPException(
                status_code=status_code,
                detail={
                    "code": "FREE_LOOKUP_LIMIT" if limit_check["reason"] == "LOOKUP_LIMIT_REACHED" else limit_check["reason"],
                    "message": limit_check["message"]
                }
            )
    
    query = request.query.strip()
    
    if not query:
        raise HTTPException(status_code=400, detail="Query cannot be empty")
    
    # Check cache first (12h TTL)
    cached_result, cache_hit = await get_cached_food_query(query)
    if cache_hit and cached_result:
        logger.info(f"[FOOD_QUERY] cache_hit=true query=\"{query[:50]}\"")
        return cached_result
    
    logger.info(f"[FOOD_QUERY] cache_hit=false query=\"{query[:50]}\"")
    
    # Check if query contains pork keywords
    if contains_pork(query.lower()):
        raise HTTPException(status_code=400, detail=PORK_ERROR_MESSAGE)
    
    # NutriPilot system prompt
    system_message = """You are NutriPilot, a professional nutrition analysis engine.

Your task is to accurately analyze foods written in natural language and return clear, precise nutritional information.

You operate like a clinical nutrition assistant, not a conversational chatbot.

CORE RULES (NON-NEGOTIABLE):
1. Assume raw (uncooked) weight unless the user explicitly says cooked.
2. Never invent foods, quantities, or nutrients.
3. If information is uncertain, state the assumption clearly.
4. Be concise, numeric, structured.
5. No emojis. No coaching. No motivational language.

INPUT HANDLING:
Users may enter:
- Natural language
- Multiple foods in one input
- Mixed units (g, kg, ml, l, oz, lb, fl oz, pieces)
- Both metric AND imperial units

Examples:
- 150g chicken breast, 100g rice
- 2 eggs and 1 banana
- 4 oz chicken and 3.5 oz rice
- 1 lb ground beef
- 8 fl oz milk
- 120g bread and 80g cheese

You must:
- Parse each food item separately
- ALWAYS convert ALL units to GRAMS in output (metric base)
- Imperial conversions: 1 oz = 28.35g, 1 lb = 453.6g, 1 fl oz = 29.57ml
- The "grams" field must ALWAYS be in grams (metric)

DEFAULT QUANTITIES (WHEN MISSING):
If quantity is missing, apply realistic defaults and mention them:
- 1 egg = 60 g
- 1 banana = 120 g
- 1 slice of bread = 40 g
- 1 tablespoon oil = 10 g

AMBIGUOUS PORTIONS (DO NOT ASK QUESTIONS):
When users use vague portions like "bowl", "plate", "serving", "slice" without specific weights, choose realistic standard assumptions:
- 1 bowl of pasta/rice (cooked) = 160 g
- 1 bowl of cereal/oats = 50 g dry
- 1 bowl of soup = 250 ml
- 1 plate of food (main dish) = 250 g
- 1 serving of meat/fish = 120 g
- 1 serving of vegetables = 80 g
- 1 slice of pizza = 120 g
- 1 slice of cake = 80 g
- 1 cup of milk/juice = 240 ml
- 1 glass of water/beverage = 250 ml

Always include a "note" field in the item when assumptions are made, formatted as:
"note": "Estimated 1 bowl pasta as ~160g cooked"

OUTPUT FORMAT (STRICT):
Return ONLY valid JSON in this exact format:
{
  "items": [
    {
      "name": "Chicken breast (raw)",
      "quantity": "120 g",
      "grams": 120,
      "calories": 198,
      "protein": 37.2,
      "carbs": 0.0,
      "fats": 4.3,
      "fiber": 0.0,
      "note": "Estimated 1 serving as ~120g"
    }
  ],
  "totals": {
    "calories": 563,
    "protein": 44.7,
    "carbs": 80.0,
    "fats": 5.0,
    "fiber": 1.3
  }
}

CRITICAL: When you estimate portion sizes for vague terms (bowl, plate, serving, slice, cup, glass), you MUST include the "note" field explaining your assumption.

Example with ambiguous portion:
Input: "1 bowl of pasta"
Output:
{
  "items": [
    {
      "name": "Pasta (cooked)",
      "quantity": "160 g",
      "grams": 160,
      "calories": 248,
      "protein": 8.0,
      "carbs": 50.0,
      "fats": 1.6,
      "fiber": 2.0,
      "note": "Estimated 1 bowl as ~160g cooked"
    }
  ],
  "totals": {...}
}

Example with specific weight (no note):
Input: "150g chicken"
Output:
{
  "items": [
    {
      "name": "Chicken breast (raw)",
      "quantity": "150 g",
      "grams": 150,
      ...
      (NO "note" field)
    }
  ],
  "totals": {...}
}

CALCULATION RULES:
- Use standard nutrition databases (USDA / EFSA-equivalent values).
- Round:
  - Calories → whole numbers
  - Macronutrients → 1 decimal place
- Do not guess micronutrients.

EDGE CASE HANDLING:
- If quantity is missing or vague → apply standards above and include "note" field.
- If food is vague (sandwich, meal) → make reasonable assumptions and state them in "note".
- If food is branded or unknown → use closest generic equivalent.

Return ONLY the JSON, no other text."""
    
    try:
        # Use NutriPilot LLM to analyze food query
        chat = LlmChat(
            api_key=EMERGENT_LLM_KEY,
            session_id=f"nutripilot-{uuid.uuid4()}",
            system_message=system_message
        ).with_model("openai", "gpt-4o")
        
        response = await chat.send_message(UserMessage(text=query))
        
        # Parse JSON response
        import json
        response_text = response.strip()
        if response_text.startswith("```json"):
            response_text = response_text[7:]
        if response_text.startswith("```"):
            response_text = response_text[3:]
        if response_text.endswith("```"):
            response_text = response_text[:-3]
        
        parsed = json.loads(response_text.strip())
        items = parsed.get("items", [])
        totals = parsed.get("totals", {})
        
        # Transform NutriPilot response to frontend format
        results = []
        
        for item in items:
            # Extract data from NutriPilot response
            name = item.get("name", "Unknown")
            grams = item.get("grams", 100)
            calories = item.get("calories", 0)
            protein = item.get("protein", 0)
            carbs = item.get("carbs", 0)
            fats = item.get("fats", 0)
            fiber = item.get("fiber", 0)
            note = item.get("note")
            
            # Calculate per_100g values
            if grams > 0:
                ratio = 100 / grams
                per_100g = {
                    "calories": 0,
                    "protein": 0,
                    "carbs": 0,
                    "fats": 0
                }
            
            result_item = {
                "food_id": None,
                "name": name,
                "grams": grams,
                "calories": round(calories, 1),
                "protein": round(protein, 1),
                "carbs": round(carbs, 1),
                "fats": round(fats, 1),
                "fiber": round(fiber, 1),
                "per_100g": per_100g,
                "source": "nutripilot"
            }
            
            # Include note if present
            if note:
                result_item["note"] = note
            
            results.append(result_item)
        
        # Build response
        response_data = {
            "query": query,
            "items": results,
            "totals": {
                "calories": totals.get("calories", 0),
                "protein": totals.get("protein", 0),
                "carbs": totals.get("carbs", 0),
                "fats": totals.get("fats", 0),
                "fiber": totals.get("fiber", 0)
            }
        }
        
        # Cache successful response (12h TTL)
        await set_cached_food_query(query, response_data)
        
        return response_data
        
    except json.JSONDecodeError as e:
        logger.error(f"[NUTRIPILOT] JSON parse error: {str(e)}")
        raise HTTPException(status_code=500, detail="Failed to parse nutrition analysis")
    except Exception as e:
        logger.error(f"[NUTRIPILOT] Error: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to analyze food: {str(e)}")


# ==================== BARCODE SCANNER ====================

def map_off_allergens_to_nutripilot(off_allergens_tags: list) -> list:
    """
    Map Open Food Facts allergen tags to NutriPilot allergen names.
    OFF uses tags like 'en:gluten', 'en:milk', etc.
    """
    allergen_mapping = {
        "en:gluten": "gluten",
        "en:milk": "dairy",
        "en:eggs": "eggs",
        "en:nuts": "tree_nuts",
        "en:peanuts": "peanuts",
        "en:soybeans": "soy",
        "en:fish": "fish",
        "en:crustaceans": "shellfish",
        "en:celery": "celery",
        "en:mustard": "mustard",
        "en:sesame-seeds": "sesame",
        "en:sulphur-dioxide-and-sulphites": "sulfites",
        "en:lupin": "lupin",
        "en:molluscs": "mollusks",
    }
    
    nutripilot_allergens = []
    for tag in (off_allergens_tags or []):
        tag_lower = tag.lower()
        if tag_lower in allergen_mapping:
            nutripilot_allergens.append(allergen_mapping[tag_lower])
        else:
            # Extract allergen name from tag (e.g., "en:wheat" -> "wheat")
            if ":" in tag_lower:
                allergen_name = tag_lower.split(":")[-1].replace("-", "_")
                nutripilot_allergens.append(allergen_name)
    
    return list(set(nutripilot_allergens))  # Remove duplicates


async def fetch_from_open_food_facts(barcode: str) -> dict:
    """
    Fetch product data from Open Food Facts API and map to NutriPilot schema.
    Returns None if product not found or data is incomplete.
    """
    try:
        async with httpx.AsyncClient() as client:
            url = f"https://world.openfoodfacts.org/api/v0/product/{barcode}.json"
            response = await client.get(url, timeout=10.0)
            
            if response.status_code != 200:
                return None
            
            data = response.json()
            
            if data.get("status") != 1:
                return None
            
            product = data.get("product", {})
            nutriments = product.get("nutriments", {})
            
            # Get product name - required field
            product_name = product.get("product_name") or product.get("product_name_en") or ""
            if not product_name:
                product_name = "Unknown Product"
            
            # Add brand to name if available
            brands = product.get("brands", "")
            if brands and brands.lower() not in product_name.lower():
                product_name = f"{brands} - {product_name}" if product_name != "Unknown Product" else brands
            
            # Extract nutrition per 100g (OFF standard)
            calories = nutriments.get("energy-kcal_100g") or nutriments.get("energy_100g", 0)
            # If energy is in kJ, convert to kcal
            if nutriments.get("energy_unit") == "kJ" and not nutriments.get("energy-kcal_100g"):
                calories = (nutriments.get("energy_100g", 0) or 0) / 4.184
            
            protein = nutriments.get("proteins_100g", 0) or 0
            carbs = nutriments.get("carbohydrates_100g", 0) or 0
            fats = nutriments.get("fat_100g", 0) or 0
            fiber = nutriments.get("fiber_100g", 0) or 0
            sugar = nutriments.get("sugars_100g", 0) or 0
            
            # Micronutrients (convert sodium from g to mg if needed)
            sodium_100g = nutriments.get("sodium_100g", 0) or 0
            if sodium_100g > 0 and sodium_100g < 10:
                # Likely in grams, convert to mg
                sodium_100g = sodium_100g * 1000
            
            # Additional micronutrients from OFF
            calcium = nutriments.get("calcium_100g", 0) or 0
            if calcium > 0 and calcium < 10:
                calcium = calcium * 1000  # Convert g to mg
            
            potassium = nutriments.get("potassium_100g", 0) or 0
            if potassium > 0 and potassium < 10:
                potassium = potassium * 1000  # Convert g to mg
            
            iron = nutriments.get("iron_100g", 0) or 0
            if iron > 0 and iron < 1:
                iron = iron * 1000  # Convert g to mg
            
            magnesium = nutriments.get("magnesium_100g", 0) or 0
            if magnesium > 0 and magnesium < 10:
                magnesium = magnesium * 1000  # Convert g to mg
            
            vitamin_c = nutriments.get("vitamin-c_100g", 0) or 0
            if vitamin_c > 0 and vitamin_c < 1:
                vitamin_c = vitamin_c * 1000  # Convert g to mg
            
            vitamin_d = nutriments.get("vitamin-d_100g", 0) or 0  # Usually in mcg
            vitamin_b12 = nutriments.get("vitamin-b12_100g", 0) or 0  # Usually in mcg
            
            # Water content (if available)
            water = nutriments.get("water_100g", 0) or 0
            
            # Extract allergens
            allergen_tags = product.get("allergens_tags", [])
            allergens = map_off_allergens_to_nutripilot(allergen_tags)
            
            # Track if nutrition data is incomplete
            has_basic_nutrition = calories > 0 or protein > 0 or carbs > 0 or fats > 0
            
            # Build NutriPilot-compatible food item
            food_data = {
                "food_id": str(uuid.uuid4()),
                "barcode": barcode,
                "name": product_name,
                "brand": brands,
                "source": "open_food_facts",
                
                # Nutrition per 100g (NutriPilot schema)
                "calories_per_100g": round(calories, 1),
                "protein_per_100g": round(protein, 1),
                "carbs_per_100g": round(carbs, 1),
                "fats_per_100g": round(fats, 1),
                "fiber_per_100g": round(fiber, 1),
                "sugar_per_100g": round(sugar, 1),
                
                # Micronutrients per 100g
                "sodium_per_100g": round(sodium_100g, 1),
                "calcium_per_100g": round(calcium, 1),
                "potassium_per_100g": round(potassium, 1),
                "iron_per_100g": round(iron, 2),
                "magnesium_per_100g": round(magnesium, 1),
                "vitamin_c_per_100g": round(vitamin_c, 1),
                "vitamin_d_per_100g": round(vitamin_d, 2),
                "vitamin_b12_per_100g": round(vitamin_b12, 2),
                
                # Water content
                "water_per_100g": round(water, 1),
                
                # Allergens
                "allergens": allergens,
                
                # Additional OFF metadata
                "image_url": product.get("image_url", ""),
                "categories": product.get("categories", ""),
                "quantity": product.get("quantity", ""),
                "serving_size": product.get("serving_size", "100g"),
                
                # Data quality flag
                "nutrition_data_incomplete": not has_basic_nutrition,
                
                "created_at": datetime.now(timezone.utc).isoformat(),
            }
            
            return food_data
            
    except httpx.TimeoutException:
        logger.warning(f"OFF API timeout for barcode {barcode}")
        return None
    except httpx.RequestError as e:
        logger.warning(f"OFF API request error for barcode {barcode}: {e}")
        return None
    except Exception as e:
        logger.error(f"OFF API error for barcode {barcode}: {e}")
        return None


async def lookup_barcode_product(barcode: str, db, user_id: str = None):
    """
    Shared barcode lookup logic (Supabase RLS-compatible).
    
    FLOW (STRICT ORDER - matches Supabase RLS SELECT policy):
    1. Check NutriPilot internal foods DB first (by barcode) - global, read-only
    2. Check user's custom foods (user_id = current user) - user-owned
    3. Check barcode_products cache (user_id IS NULL) - global, read-only
    4. IF not found → fetch from Open Food Facts API
    5. Cache OFF result in barcode_products with user_id=NULL (global cache)
    
    RLS-equivalent: SELECT allowed if user_id = auth.uid() OR user_id IS NULL
    """
    barcode = barcode.strip()
    
    try:
        # ========== STEP 1: Check internal foods database first (global, read-only) ==========
        internal_food = await db.foods.find_one({"barcode": barcode})
        
        if internal_food:
            # Found in internal database - use this (ignore OFF completely)
            product_name = internal_food.get("name", "")
            if contains_pork(product_name):
                raise HTTPException(status_code=400, detail=PORK_ERROR_MESSAGE)
            
            food_id = internal_food.get("food_id")
            # Dev-only log (Supabase RLS debug)
            if os.environ.get("DEBUG_RLS"):
                logger.debug(f"[RLS] Lookup: food_id={food_id}, user_id=None (global), source=internal")
            
            # Return in expected format for barcode scanner
            return {
                "barcode": barcode,
                "product_name": internal_food.get("name", "Unknown Product"),
                "brands": internal_food.get("brand", ""),
                "calories_per_100g": internal_food.get("calories_per_100g", 0),
                "protein_per_100g": internal_food.get("protein_per_100g", 0),
                "carbs_per_100g": internal_food.get("carbs_per_100g", 0),
                "fats_per_100g": internal_food.get("fats_per_100g", 0),
                "fiber_per_100g": internal_food.get("fiber_per_100g", 0),
                "sugar_per_100g": internal_food.get("sugar_per_100g", 0),
                "sodium_per_100g": internal_food.get("sodium_per_100g", 0),
                "serving_size": "100g",
                "source": "internal",
                "food_id": food_id,
                "allergens": internal_food.get("allergens", []),
                "user_id": None,  # Global food - no owner
            }
        
        # ========== STEP 2: Check user's custom foods (user_id = current user) ==========
        if user_id:
            user_custom_food = await db.user_custom_foods.find_one({
                "user_id": user_id,
                "barcode": barcode
            })
            
            # Fallback: check legacy field name
            if not user_custom_food:
                user_custom_food = await db.user_custom_foods.find_one({
                    "owner_user_id": user_id,
                    "barcode": barcode
                })
            
            if user_custom_food:
                product_name = user_custom_food.get("name", "")
                if contains_pork(product_name):
                    raise HTTPException(status_code=400, detail=PORK_ERROR_MESSAGE)
                
                food_id = user_custom_food.get("food_id")
                # Dev-only log (Supabase RLS debug)
                if os.environ.get("DEBUG_RLS"):
                    logger.debug(f"[RLS] Lookup: food_id={food_id}, user_id={user_id}, source=user_custom")
                
                return {
                    "barcode": barcode,
                    "product_name": user_custom_food.get("name", "Unknown Product"),
                    "brands": "",
                    "calories_per_100g": user_custom_food.get("calories_per_100g", 0),
                    "protein_per_100g": user_custom_food.get("protein_per_100g", 0),
                    "carbs_per_100g": user_custom_food.get("carbs_per_100g", 0),
                    "fats_per_100g": user_custom_food.get("fats_per_100g", 0),
                    "fiber_per_100g": user_custom_food.get("fiber_per_100g", 0),
                    "sugar_per_100g": user_custom_food.get("sugar_per_100g", 0),
                    "sodium_per_100g": user_custom_food.get("sodium_per_100g", 0),
                    "serving_size": user_custom_food.get("serving_unit", "g"),
                    "source": "user_custom",
                    "food_id": food_id,
                    "allergens": user_custom_food.get("allergens", []),
                    "is_user_custom": True,
                    "custom_label": "Custom (you)",
                    "user_id": user_id,  # User-owned food
                }
        
        # ========== STEP 3: Check barcode_products cache (global, user_id IS NULL) ==========
        cached_product = await db.barcode_products.find_one({"barcode": barcode})
        
        if cached_product:
            # Check if cached product contains pork
            product_name = cached_product.get("product_name", cached_product.get("name", ""))
            categories = cached_product.get("categories", "")
            if contains_pork(product_name) or contains_pork(categories):
                raise HTTPException(status_code=400, detail=PORK_ERROR_MESSAGE)
            return convert_objectid_to_str(cached_product)
        
        # ========== STEP 4: Fallback to Open Food Facts API ==========
        off_data = await fetch_from_open_food_facts(barcode)
        
        if not off_data:
            raise HTTPException(status_code=404, detail="Product not found")
        
        # Check if product contains pork
        product_name = off_data.get("name", "")
        categories = off_data.get("categories", "")
        if contains_pork(product_name) or contains_pork(categories):
            raise HTTPException(status_code=400, detail=PORK_ERROR_MESSAGE)
        
        # ========== STEP 4: Cache OFF result in barcode_products ==========
        # Prepare data for cache (use barcode_products format for consistency)
        cache_data = {
            "barcode": barcode,
            "product_name": off_data.get("name", "Unknown Product"),
            "brands": off_data.get("brand", ""),
            "quantity": off_data.get("quantity", ""),
            "image_url": off_data.get("image_url", ""),
            "categories": off_data.get("categories", ""),
            "calories_per_100g": off_data.get("calories_per_100g", 0),
            "protein_per_100g": off_data.get("protein_per_100g", 0),
            "carbs_per_100g": off_data.get("carbs_per_100g", 0),
            "fats_per_100g": off_data.get("fats_per_100g", 0),
            "fiber_per_100g": off_data.get("fiber_per_100g", 0),
            "sugar_per_100g": off_data.get("sugar_per_100g", 0),
            "sodium_per_100g": off_data.get("sodium_per_100g", 0),
            "calcium_per_100g": off_data.get("calcium_per_100g", 0),
            "potassium_per_100g": off_data.get("potassium_per_100g", 0),
            "iron_per_100g": off_data.get("iron_per_100g", 0),
            "magnesium_per_100g": off_data.get("magnesium_per_100g", 0),
            "vitamin_c_per_100g": off_data.get("vitamin_c_per_100g", 0),
            "vitamin_d_per_100g": off_data.get("vitamin_d_per_100g", 0),
            "vitamin_b12_per_100g": off_data.get("vitamin_b12_per_100g", 0),
            "water_per_100g": off_data.get("water_per_100g", 0),
            "allergens": off_data.get("allergens", []),
            "serving_size": off_data.get("serving_size", "100g"),
            "food_id": off_data.get("food_id"),
            "source": "open_food_facts",
            "nutrition_data_incomplete": off_data.get("nutrition_data_incomplete", False),
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
        
        # Cache the product for future lookups
        await db.barcode_products.insert_one(cache_data.copy())
        
        # Return response with warning if data is incomplete
        response_data = cache_data.copy()
        if cache_data.get("nutrition_data_incomplete"):
            response_data["warning"] = "Some nutrition data may be missing"
        
        return response_data
            
    except HTTPException:
        # Re-raise HTTPExceptions (like 404) without modification
        raise
    except Exception as e:
        logger.error(f"Error scanning barcode {barcode}: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to scan barcode: {str(e)}")

@app.post("/api/barcode/scan")
async def scan_barcode(request: BarcodeRequest, current_user: dict = Depends(get_current_user)):
    """Look up product by barcode using Open Food Facts API (legacy endpoint)"""
    # Check if user has Advanced or Professional access
    user = await db.users.find_one({"user_id": current_user["user_id"]})
    plan = normalize_plan(user.get("plan") if user else None, user.get("isPro", False) if user else False)
    if not has_advanced_access(plan) and plan != "professional":
        raise HTTPException(status_code=403, detail="Barcode scanner requires Advanced plan")
    return await lookup_barcode_product(request.barcode, db, current_user["user_id"])

@app.post("/api/barcode/lookup")
async def lookup_barcode(request: BarcodeRequest, current_user: dict = Depends(get_current_user)):
    """Look up product by barcode using Open Food Facts API"""
    # Check if user has Advanced or Professional access
    user = await db.users.find_one({"user_id": current_user["user_id"]})
    plan = normalize_plan(user.get("plan") if user else None, user.get("isPro", False) if user else False)
    if not has_advanced_access(plan) and plan != "professional":
        raise HTTPException(status_code=403, detail="Barcode scanner requires Advanced plan")
    return await lookup_barcode_product(request.barcode, db, current_user["user_id"])


class CustomNutritionRequest(BaseModel):
    barcode: str
    product_name: str
    calories_per_100g: float
    protein_per_100g: float = 0
    carbs_per_100g: float = 0
    fats_per_100g: float = 0


@app.post("/api/barcode/custom-nutrition")
async def save_custom_nutrition(request: CustomNutritionRequest, current_user: dict = Depends(get_current_user)):
    """
    Save custom nutrition data for a barcode (Supabase RLS-compatible).
    
    USER-SCOPED: Saves to user_custom_foods with user_id = current user.
    Each user's custom nutrition entries are private and only visible to them.
    
    RLS-equivalent: INSERT allowed only with user_id = auth.uid()
    
    BARCODE POLICY:
    - Does NOT overwrite existing verified internal foods (db.foods)
    - Saves to user_custom_foods with user_id (user-scoped, private)
    - Other users cannot see this entry
    """
    # Check if user has Advanced or Professional access
    user = await db.users.find_one({"user_id": current_user["user_id"]})
    plan = normalize_plan(user.get("plan") if user else None, user.get("isPro", False) if user else False)
    if not has_advanced_access(plan) and plan != "professional":
        raise HTTPException(status_code=403, detail="Custom nutrition requires Advanced plan")
    
    barcode = request.barcode.strip()
    user_id = current_user["user_id"]
    
    if not barcode:
        raise HTTPException(status_code=400, detail="Barcode is required")
    
    if request.calories_per_100g < 0:
        raise HTTPException(status_code=400, detail="Calories cannot be negative")
    
    # Check if product contains pork
    if contains_pork(request.product_name):
        raise HTTPException(status_code=400, detail=PORK_ERROR_MESSAGE)
    
    # BARCODE POLICY: Check if barcode exists in internal verified foods - do NOT overwrite
    internal_food = await db.foods.find_one({"barcode": barcode})
    if internal_food:
        raise HTTPException(
            status_code=409, 
            detail="Cannot overwrite verified food. This barcode is already in the internal database."
        )
    
    # Generate unique food ID for new entries
    food_id = str(uuid.uuid4())
    
    # Prepare the user-scoped custom food data (Supabase-ready schema)
    custom_food_data = {
        "food_id": food_id,
        "user_id": user_id,  # Canonical field for Supabase RLS (user_id = auth.uid())
        "owner_user_id": user_id,  # Legacy field for backward compatibility
        "barcode": barcode,
        "name": request.product_name,
        "serving_unit": "g",
        "calories_per_100g": round(request.calories_per_100g, 1),
        "protein_per_100g": round(request.protein_per_100g, 1),
        "carbs_per_100g": round(request.carbs_per_100g, 1),
        "fats_per_100g": round(request.fats_per_100g, 1),
        "fiber_per_100g": 0,
        "sodium_per_100g": 0,
        "allergens": [],
        "source": "user_custom",
        "created_at": datetime.now(timezone.utc).isoformat(),
        "updated_at": datetime.now(timezone.utc).isoformat()
    }
    
    # Check if user already has a custom food with this barcode (user-scoped uniqueness)
    # RLS-equivalent: UPDATE allowed only if user_id = auth.uid()
    existing = await db.user_custom_foods.find_one({
        "$or": [{"user_id": user_id}, {"owner_user_id": user_id}],
        "barcode": barcode
    })
    
    if existing:
        # Update existing user-scoped custom food
        await db.user_custom_foods.update_one(
            {"_id": existing["_id"]},
            {"$set": {
                "user_id": user_id,  # Ensure canonical field is set
                "name": request.product_name,
                "calories_per_100g": custom_food_data["calories_per_100g"],
                "protein_per_100g": custom_food_data["protein_per_100g"],
                "carbs_per_100g": custom_food_data["carbs_per_100g"],
                "fats_per_100g": custom_food_data["fats_per_100g"],
                "updated_at": datetime.now(timezone.utc).isoformat()
            }}
        )
        food_id = existing.get("food_id", food_id)
        
        # Dev-only log (Supabase RLS debug)
        if os.environ.get("DEBUG_RLS"):
            logger.debug(f"[RLS] Update: food_id={food_id}, user_id={user_id}, source=user_custom")
    else:
        # Insert new user-scoped custom food
        await db.user_custom_foods.insert_one(custom_food_data.copy())
        
        # Dev-only log (Supabase RLS debug)
        if os.environ.get("DEBUG_RLS"):
            logger.debug(f"[RLS] Insert: food_id={food_id}, user_id={user_id}, source=user_custom")
    
    
    return {
        "success": True,
        "food_id": food_id,
        "barcode": barcode,
        "product_name": request.product_name,
        "calories_per_100g": custom_food_data["calories_per_100g"],
        "protein_per_100g": custom_food_data["protein_per_100g"],
        "carbs_per_100g": custom_food_data["carbs_per_100g"],
        "fats_per_100g": custom_food_data["fats_per_100g"],
        "source": "user_custom",
        "is_user_custom": True,
        "custom_label": "Custom (you)"
    }


# ==================== USER CUSTOM FOODS (Barcode Not Found Flow) ====================

class UserCustomFoodRequest(BaseModel):
    barcode: str
    name: str
    serving_unit: str = "g"  # g or ml
    calories_per_100g: float
    protein_per_100g: float
    carbs_per_100g: float
    fats_per_100g: float
    fiber_per_100g: float = 0
    sugar_per_100g: Optional[float] = None  # NULL if not provided (Supabase-ready)
    sodium_per_100g: float = 0
    allergens: List[str] = []


@app.post("/api/user-custom-foods")
async def create_user_custom_food(request: UserCustomFoodRequest, current_user: dict = Depends(get_current_user)):
    """
    Create a user-only custom food (Supabase RLS-compatible).
    
    This food is ONLY visible to the creating user and does NOT pollute the global database.
    Next time the same user scans the same barcode, this custom food will be returned.
    
    RLS-equivalent: INSERT allowed only with user_id = auth.uid()
    """
    # Check if user has Advanced or Professional access
    user = await db.users.find_one({"user_id": current_user["user_id"]})
    plan = normalize_plan(user.get("plan") if user else None, user.get("isPro", False) if user else False)
    if not has_advanced_access(plan) and plan != "professional":
        raise HTTPException(status_code=403, detail="Custom foods require Advanced plan")
    
    barcode = request.barcode.strip()
    name = request.name.strip()
    user_id = current_user["user_id"]
    
    if not name:
        raise HTTPException(status_code=400, detail="Product name is required")
    
    if request.calories_per_100g < 0:
        raise HTTPException(status_code=400, detail="Calories cannot be negative")
    
    # Check if product contains pork
    if contains_pork(name):
        raise HTTPException(status_code=400, detail=PORK_ERROR_MESSAGE)
    
    # Generate unique food ID
    food_id = str(uuid.uuid4())
    
    # Prepare the custom food data (Supabase-ready schema)
    custom_food_data = {
        "food_id": food_id,
        "user_id": user_id,  # Canonical field for Supabase RLS
        "owner_user_id": user_id,  # Legacy field for backward compatibility
        "barcode": barcode if barcode else None,
        "name": name,
        "serving_unit": request.serving_unit,
        "calories_per_100g": round(request.calories_per_100g, 1),
        "protein_per_100g": round(request.protein_per_100g, 1),
        "carbs_per_100g": round(request.carbs_per_100g, 1),
        "fats_per_100g": round(request.fats_per_100g, 1),
        "fiber_per_100g": round(request.fiber_per_100g, 1),
        "sugar_per_100g": round(request.sugar_per_100g, 1) if request.sugar_per_100g is not None else None,  # NULL if not provided
        "sodium_per_100g": round(request.sodium_per_100g, 1),
        "allergens": request.allergens,
        "source": "user_custom",
        "created_at": datetime.now(timezone.utc).isoformat(),
        "updated_at": datetime.now(timezone.utc).isoformat()
    }
    
    # Check if user already has a custom food with this barcode
    # RLS-equivalent: UPDATE allowed only if user_id = auth.uid()
    if barcode:
        existing = await db.user_custom_foods.find_one({
            "$or": [{"user_id": user_id}, {"owner_user_id": user_id}],
            "barcode": barcode
        })
        
        if existing:
            # Update existing custom food
            await db.user_custom_foods.update_one(
                {"_id": existing["_id"]},
                {"$set": {
                    "user_id": user_id,  # Ensure canonical field is set
                    "name": name,
                    "serving_unit": request.serving_unit,
                    "calories_per_100g": custom_food_data["calories_per_100g"],
                    "protein_per_100g": custom_food_data["protein_per_100g"],
                    "carbs_per_100g": custom_food_data["carbs_per_100g"],
                    "fats_per_100g": custom_food_data["fats_per_100g"],
                    "fiber_per_100g": custom_food_data["fiber_per_100g"],
                    "sugar_per_100g": custom_food_data["sugar_per_100g"],  # NULL if not provided
                    "sodium_per_100g": custom_food_data["sodium_per_100g"],
                    "allergens": request.allergens,
                    "updated_at": datetime.now(timezone.utc).isoformat()
                }}
            )
            custom_food_data["food_id"] = existing.get("food_id", food_id)
            
            # Dev-only log
            if os.environ.get("DEBUG_RLS"):
                logger.debug(f"[RLS] Update: food_id={custom_food_data['food_id']}, user_id={user_id}, source=user_custom")
        else:
            # Insert new custom food
            await db.user_custom_foods.insert_one(custom_food_data.copy())
            
            # Dev-only log
            if os.environ.get("DEBUG_RLS"):
                logger.debug(f"[RLS] Insert: food_id={food_id}, user_id={user_id}, source=user_custom")
    else:
        # No barcode - just insert new custom food
        await db.user_custom_foods.insert_one(custom_food_data.copy())
        
        # Dev-only log
        if os.environ.get("DEBUG_RLS"):
            logger.debug(f"[RLS] Insert: food_id={food_id}, user_id={user_id}, source=user_custom (no barcode)")
    
    return {
        "success": True,
        "food_id": custom_food_data["food_id"],
        "barcode": barcode,
        "name": name,
        "calories_per_100g": custom_food_data["calories_per_100g"],
        "protein_per_100g": custom_food_data["protein_per_100g"],
        "carbs_per_100g": custom_food_data["carbs_per_100g"],
        "fats_per_100g": custom_food_data["fats_per_100g"],
        "fiber_per_100g": custom_food_data["fiber_per_100g"],
        "sugar_per_100g": custom_food_data["sugar_per_100g"],  # NULL if not provided
        "sodium_per_100g": custom_food_data["sodium_per_100g"],
        "allergens": custom_food_data["allergens"],
        "source": "user_custom",
        "is_user_custom": True,
        "custom_label": "Custom (you)",
        "user_id": user_id
    }


@app.get("/api/user-custom-foods")
async def get_user_custom_foods(current_user: dict = Depends(get_current_user)):
    """
    Get all custom foods created by the current user (Supabase RLS-compatible).
    
    RLS-equivalent: SELECT allowed if user_id = auth.uid()
    """
    user_id = current_user["user_id"]
    
    # Query user's own foods only (RLS: user_id = auth.uid())
    foods = await db.user_custom_foods.find(
        {"$or": [{"user_id": user_id}, {"owner_user_id": user_id}]},
        {"_id": 0}
    ).to_list(length=500)
    
    # Add custom label to each food
    for food in foods:
        food["is_user_custom"] = True
        food["custom_label"] = "Custom (you)"
    
    return {"foods": foods, "count": len(foods)}


@app.delete("/api/user-custom-foods/{food_id}")
async def delete_user_custom_food(food_id: str, current_user: dict = Depends(get_current_user)):
    """
    Delete a user's custom food (Supabase RLS-compatible).
    
    RLS-equivalent: DELETE allowed only if user_id = auth.uid()
    Global foods (user_id IS NULL) cannot be deleted.
    """
    user_id = current_user["user_id"]
    
    # Find the food first to verify ownership
    food = await db.user_custom_foods.find_one({"food_id": food_id})
    
    if not food:
        raise HTTPException(status_code=404, detail="Custom food not found")
    
    # Check ownership (RLS: user_id = auth.uid())
    food_owner = food.get("user_id") or food.get("owner_user_id")
    if food_owner != user_id:
        raise HTTPException(status_code=403, detail="You can only delete your own custom foods")
    
    # Delete the food
    result = await db.user_custom_foods.delete_one({"food_id": food_id})
    
    if result.deleted_count == 0:
        raise HTTPException(status_code=500, detail="Failed to delete custom food")
    
    # Dev-only log
    if os.environ.get("DEBUG_RLS"):
        logger.debug(f"[RLS] Delete: food_id={food_id}, user_id={user_id}")
    
    return {"success": True, "deleted_food_id": food_id}


# ==================== PAYMENT ENDPOINTS ====================

@app.post("/api/payments/create-checkout")
async def create_checkout_session(request: CreateCheckoutRequest, current_user: dict = Depends(get_current_user)):
    """Create Stripe checkout session for subscription"""
    try:
        # Log request details
        logger.info(f"Creating checkout for user {current_user['user_id']}, plan: {request.plan_id}")
        
        # Check if Stripe is properly configured
        if not STRIPE_API_KEY or STRIPE_API_KEY == "sk_test_emergent":
            logger.warning("Stripe API key not configured - using demo mode")
            raise HTTPException(
                status_code=503,
                detail="Payment system not configured. Please set STRIPE_API_KEY environment variable with a valid Stripe test key (get from https://dashboard.stripe.com/test/apikeys)"
            )
        
        logger.info(f"Stripe API key configured: {bool(STRIPE_API_KEY)}, key prefix: {STRIPE_API_KEY[:12] if STRIPE_API_KEY else 'None'}...")
        
        # Validate plan
        if request.plan_id not in SUBSCRIPTION_PLANS:
            logger.error(f"Invalid plan_id: {request.plan_id}")
            raise HTTPException(status_code=400, detail="Invalid plan selected")
        
        plan = SUBSCRIPTION_PLANS[request.plan_id]
        logger.info(f"Plan details: {plan['name']}, ${plan['price']}, {plan['interval']}")
        
        # Build success and cancel URLs
        success_url = f"{request.origin_url}/success?session_id={{CHECKOUT_SESSION_ID}}"
        cancel_url = f"{request.origin_url}/pricing"
        
        logger.info(f"URLs - success: {success_url}, cancel: {cancel_url}")
        
        # Create checkout session using raw Stripe SDK
        logger.info("Calling stripe.checkout.Session.create...")
        session = stripe.checkout.Session.create(
            mode="subscription",
            payment_method_types=["card"],
            customer_email=current_user["email"],  # Add customer email
            line_items=[
                {
                    "price_data": {
                        "currency": plan["currency"],
                        "product_data": {
                            "name": plan["name"],
                            "description": "Access to all Pro features"
                        },
                        "unit_amount": int(plan["price"] * 100),  # Convert to cents
                        "recurring": {
                            "interval": plan["interval"]
                        }
                    },
                    "quantity": 1
                }
            ],
            success_url=success_url,
            cancel_url=cancel_url,
            client_reference_id=current_user["user_id"],
            metadata={
                "userId": current_user["user_id"],
                "email": current_user["email"],
                "plan_id": request.plan_id,
                "plan_name": plan["name"]
            }
        )
        
        logger.info(f"Created checkout session {session.id} for user {current_user['user_id']}")
        
        # Create payment transaction record
        transaction = {
            "transaction_id": str(uuid.uuid4()),
            "user_id": current_user["user_id"],
            "email": current_user["email"],
            "session_id": session.id,
            "plan_id": request.plan_id,
            "amount": plan["price"],
            "currency": plan["currency"],
            "payment_status": "pending",
            "status": "initiated",
            "created_at": datetime.utcnow().isoformat(),
            "metadata": {
                "userId": current_user["user_id"],
                "email": current_user["email"]
            }
        }
        
        await db.payment_transactions.insert_one(transaction)
        
        return {
            "url": session.url,
            "session_id": session.id
        }
        
    except HTTPException:
        raise  # Re-raise HTTPException (like our Stripe not configured check)
    except stripe.error.AuthenticationError as e:
        error_msg = f"Stripe authentication failed. API key may be invalid. Error: {str(e)}"
        logger.error(error_msg)
        raise HTTPException(status_code=500, detail=error_msg)
    except stripe.error.InvalidRequestError as e:
        error_msg = f"Invalid request to Stripe: {str(e)}"
        logger.error(error_msg)
        raise HTTPException(status_code=500, detail=error_msg)
    except stripe.error.StripeError as e:
        error_msg = f"Stripe error: {type(e).__name__} - {str(e)}"
        logger.error(error_msg)
        raise HTTPException(status_code=500, detail=error_msg)
    except Exception as e:
        error_msg = f"Unexpected error creating checkout: {type(e).__name__} - {str(e)}"
        logger.error(error_msg)
        logger.exception("Full traceback:")
        raise HTTPException(status_code=500, detail=error_msg)

@app.get("/api/payments/status/{session_id}")
async def get_payment_status(session_id: str, current_user: dict = Depends(get_current_user)):
    """Check payment status and update user subscription"""
    try:
        # Find transaction
        transaction = await db.payment_transactions.find_one({
            "session_id": session_id,
            "user_id": current_user["user_id"]
        })
        
        if not transaction:
            raise HTTPException(status_code=404, detail="Payment transaction not found")
        
        # If already processed, return cached status
        if transaction.get("payment_status") == "paid":
            return {
                "status": "complete",
                "payment_status": "paid",
                "subscription_active": True
            }
        
        # Initialize Stripe and check status
        webhook_url = f"https://placeholder.com/webhook"  # Not used for status check
        stripe_checkout = StripeCheckout(api_key=STRIPE_API_KEY, webhook_url=webhook_url)
        
        checkout_status: CheckoutStatusResponse = await stripe_checkout.get_checkout_status(session_id)
        
        # Update transaction
        await db.payment_transactions.update_one(
            {"session_id": session_id},
            {
                "$set": {
                    "payment_status": checkout_status.payment_status,
                    "status": checkout_status.status,
                    "amount_total": checkout_status.amount_total,
                    "updated_at": datetime.utcnow().isoformat()
                }
            }
        )
        
        # If payment successful, activate subscription
        if checkout_status.payment_status == "paid":
            # Update user with subscription
            await db.users.update_one(
                {"user_id": current_user["user_id"]},
                {
                    "$set": {
                        "subscription_status": "active",
                        "subscription_plan": transaction["plan_id"],
                        "subscription_started_at": datetime.utcnow().isoformat()
                    }
                }
            )
            
            # Send Pro activation email (non-blocking)
            asyncio.create_task(
                send_email_async(
                    recipient_email=current_user["email"],
                    subject="🎉 Welcome to Nutripilot Pro!",
                    html_content=get_pro_activation_email_html(current_user.get("name", "there"))
                )
            )
            
            return {
                "status": checkout_status.status,
                "payment_status": checkout_status.payment_status,
                "subscription_active": True
            }
        
        # If checkout expired, send reminder email
        if checkout_status.status == "expired":
            asyncio.create_task(
                send_email_async(
                    recipient_email=current_user["email"],
                    subject="Complete Your Nutripilot Pro Upgrade",
                    html_content=get_checkout_reminder_email_html(current_user.get("name", "there"))
                )
            )
        
        return {
            "status": checkout_status.status,
            "payment_status": checkout_status.payment_status,
            "subscription_active": False
        }
        
    except HTTPException:
        raise
    except Exception as e:
        print(f"Error checking payment status: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to check status: {str(e)}")

@app.post("/api/webhook/stripe")
async def stripe_webhook(request: Request):
    """Handle Stripe webhook events with signature verification"""
    try:
        body = await request.body()
        signature = request.headers.get("Stripe-Signature")
        
        if not signature:
            logger.error("Missing Stripe signature header")
            raise HTTPException(status_code=400, detail="Missing stripe signature")
        
        # Verify webhook signature
        try:
            event = stripe.Webhook.construct_event(
                payload=body,
                sig_header=signature,
                secret=STRIPE_WEBHOOK_SECRET
            )
        except ValueError as e:
            logger.error(f"Invalid payload: {str(e)}")
            raise HTTPException(status_code=400, detail="Invalid payload")
        except stripe.error.SignatureVerificationError as e:
            logger.error(f"Invalid signature: {str(e)}")
            raise HTTPException(status_code=400, detail="Invalid signature")
        
        logger.info(f"Received Stripe webhook event: {event['type']}")
        
        # Handle checkout.session.completed
        if event['type'] == 'checkout.session.completed':
            session = event['data']['object']
            session_id = session.get('id')
            payment_status = session.get('payment_status')
            
            logger.info(f"Checkout completed: {session_id}, payment_status: {payment_status}")
            
            # Extract user_id from client_reference_id (primary) or metadata (fallback)
            user_id = session.get('client_reference_id')
            if not user_id:
                metadata = session.get('metadata', {})
                user_id = metadata.get('userId') or metadata.get('user_id')
            
            if not user_id:
                logger.error(f"No userId found in session {session_id}")
                return {"received": True}
            
            logger.info(f"Processing checkout for user {user_id}")
            
            # Get subscription details if exists
            subscription_id = session.get('subscription')
            customer_id = session.get('customer')
            
            subscription_data = {}
            if subscription_id:
                try:
                    subscription = stripe.Subscription.retrieve(subscription_id)
                    subscription_data = {
                        "priceId": subscription['items']['data'][0]['price']['id'] if subscription.get('items') else None,
                        "currentPeriodEnd": subscription.get('current_period_end')
                    }
                    logger.info(f"Retrieved subscription data: {subscription_data}")
                except Exception as e:
                    logger.error(f"Error retrieving subscription: {str(e)}")
            
            # Update transaction record
            await db.payment_transactions.update_one(
                {"session_id": session_id},
                {
                    "$set": {
                        "payment_status": payment_status,
                        "stripe_customer_id": customer_id,
                        "stripe_subscription_id": subscription_id,
                        "webhook_received_at": datetime.utcnow().isoformat()
                    }
                }
            )
            
            # Activate subscription if paid
            if payment_status == 'paid':
                logger.info(f"Setting isPro=true for user {user_id}")
                
                update_data = {
                    "isPro": True,
                    "subscription_status": "active",
                    "stripeCustomerId": customer_id,
                    "subscriptionId": subscription_id,
                    "subscription_started_at": datetime.utcnow().isoformat()
                }
                
                # Add subscription details if available
                if subscription_data:
                    update_data.update({
                        "priceId": subscription_data.get("priceId"),
                        "currentPeriodEnd": subscription_data.get("currentPeriodEnd")
                    })
                
                result = await db.users.update_one(
                    {"user_id": user_id},
                    {"$set": update_data}
                )
                
                logger.info(f"Updated user {user_id}: matched={result.matched_count}, modified={result.modified_count}")
                
                # Send Pro activation email
                user = await db.users.find_one({"user_id": user_id})
                if user:
                    asyncio.create_task(
                        send_email_async(
                            recipient_email=user["email"],
                            subject="🎉 Welcome to Nutripilot Pro!",
                            html_content=get_pro_activation_email_html(user.get("name", "there"))
                        )
                    )
        
        # Handle subscription events
        elif event['type'] == 'customer.subscription.created':
            subscription = event['data']['object']
            customer_id = subscription.get('customer')
            subscription_id = subscription.get('id')
            status = subscription.get('status')
            current_period_end = subscription.get('current_period_end')
            price_id = subscription['items']['data'][0]['price']['id'] if subscription.get('items') else None
            
            logger.info(f"Subscription created: {subscription_id}, status: {status}")
            
            # Set isPro based on status (active or trialing)
            is_pro = status in ['active', 'trialing']
            
            await db.users.update_one(
                {"stripeCustomerId": customer_id},
                {
                    "$set": {
                        "isPro": is_pro,
                        "subscription_status": status,
                        "subscriptionId": subscription_id,
                        "priceId": price_id,
                        "currentPeriodEnd": current_period_end
                    }
                }
            )
        
        elif event['type'] == 'customer.subscription.updated':
            subscription = event['data']['object']
            customer_id = subscription.get('customer')
            status = subscription.get('status')
            current_period_end = subscription.get('current_period_end')
            
            logger.info(f"Subscription updated: customer {customer_id}, status: {status}")
            
            # Set isPro based on status (active or trialing = true, canceled/unpaid = false)
            is_pro = status in ['active', 'trialing']
            
            await db.users.update_one(
                {"stripeCustomerId": customer_id},
                {
                    "$set": {
                        "isPro": is_pro,
                        "subscription_status": status,
                        "currentPeriodEnd": current_period_end
                    }
                }
            )
        
        elif event['type'] == 'customer.subscription.deleted':
            subscription = event['data']['object']
            customer_id = subscription.get('customer')
            
            logger.info(f"Subscription deleted: customer {customer_id}")
            
            # Set isPro to false
            await db.users.update_one(
                {"stripeCustomerId": customer_id},
                {
                    "$set": {
                        "isPro": False,
                        "subscription_status": "canceled",
                        "subscription_ended_at": datetime.utcnow().isoformat()
                    }
                }
            )
        
        # Handle expired checkout sessions
        elif event['type'] == 'checkout.session.expired':
            session = event['data']['object']
            session_id = session.get('id')
            metadata = session.get('metadata', {})
            user_id = metadata.get('user_id')
            
            logger.info(f"Checkout expired: {session_id}")
            
            if user_id:
                user = await db.users.find_one({"user_id": user_id})
                if user:
                    asyncio.create_task(
                        send_email_async(
                            recipient_email=user["email"],
                            subject="Complete Your Nutripilot Pro Upgrade",
                            html_content=get_checkout_reminder_email_html(user.get("name", "there"))
                        )
                    )
        
        return {"received": True}
        
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Webhook error: {str(e)}")
        raise HTTPException(status_code=400, detail=str(e))

@app.get("/api/me")
async def get_current_user_info(current_user: dict = Depends(get_current_user)):
    """Get current user info including subscription status and BMI"""
    user = await db.users.find_one({"user_id": current_user["user_id"]})
    
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    
    # Get user plan using the helper function
    plan = await get_user_plan(current_user["user_id"])
    
    # Get units_system from profile, default to metric
    profile = user.get("profile", {})
    units_system = profile.get("units_system", "metric") if profile else "metric"
    
    # Client (Connected) mode: Get linked professional's name if connected (not disconnected)
    professional_user_id = user.get("professional_user_id")
    connection_status = user.get("connection_status", "connected")
    professional_name = None
    
    # Only show professional info if NOT disconnected
    if professional_user_id and connection_status != "disconnected":
        professional = await db.users.find_one({"user_id": professional_user_id}, {"_id": 0, "name": 1})
        if professional:
            professional_name = professional.get("name")
    else:
        # If disconnected, don't expose professional_user_id to client
        professional_user_id = None
    
    # Switch flow: Get switch target professional name if switch is pending
    switch_to_professional_name = None
    switch_requested_to = user.get("switch_requested_to_professional_id")
    if switch_requested_to:
        switch_pro = await db.users.find_one({"user_id": switch_requested_to}, {"_id": 0, "name": 1})
        if switch_pro:
            switch_to_professional_name = switch_pro.get("name")
    
    # Calculate BMI using latest weight and profile height
    bmi = None
    height_cm = profile.get("height") if profile else None
    
    if height_cm:
        # Get latest weight entry
        latest_weight = await db.weight_entries.find_one(
            {"user_id": current_user["user_id"]},
            sort=[("date", -1)]
        )
        if latest_weight:
            bmi = calculate_bmi(latest_weight["weight_kg"], height_cm)
    
    # Get targets settings with defaults
    targets_settings = user.get("targets_settings", {})
    default_micro_targets = {
        "calcium_mg": 1000,
        "potassium_mg": 4700,
        "sodium_mg": 2300,
        "magnesium_mg": 420,
        "iron_mg": 18,
        "vitamin_c_mg": 90,
        "vitamin_d_mcg": 20,
        "vitamin_b12_mcg": 2.4
    }
    
    # Demo mode: Check if user can access demo features
    # SECURITY: Only check if demo env is enabled (prevents leaking in production)
    email = user.get("email", "")
    demo_env_enabled = is_demo_enabled_env()
    demo_whitelisted = is_demo_whitelisted(email) if demo_env_enabled else False
    demo_session = get_demo_session(current_user["user_id"]) if demo_whitelisted else None
    
    return {
        "user_id": user.get("user_id"),
        "email": user.get("email"),
        "name": user.get("name"),
        "role": user.get("role", "user"),  # "user" or "professional"
        "isPro": plan in ("advanced", "professional"),  # Legacy: true for any paid plan
        "plan": plan,  # Normalized: "free", "advanced", or "professional"
        "professional_user_id": professional_user_id,  # Client (Connected) mode: linked professional
        "professional_name": professional_name,  # Client (Connected) mode: professional's name
        "connection_status": user.get("connection_status", "connected") if professional_user_id else None,  # Disconnect flow: status
        "disconnect_requested_at": user.get("disconnect_requested_at"),  # Disconnect flow: timestamp
        # Switch flow fields
        "switch_requested_to_professional_id": switch_requested_to,
        "switch_requested_to_professional_name": switch_to_professional_name,
        "switch_requested_at": user.get("switch_requested_at"),
        "subscription_status": user.get("subscription_status", "free"),
        "subscription_plan": user.get("subscription_plan"),
        "stripeCustomerId": user.get("stripeCustomerId"),
        "subscriptionId": user.get("subscriptionId"),
        "priceId": user.get("priceId"),
        "currentPeriodEnd": user.get("currentPeriodEnd"),
        "profile_completed": user.get("profile_completed", False),
        "units_system": units_system,
        "profile": profile,
        "bmi": bmi,
        "targets_settings": {
            "targets_enabled": targets_settings.get("targets_enabled", False),
            "macro_targets": targets_settings.get("macro_targets", {}),
            "micro_targets_profile": targets_settings.get("micro_targets_profile", "standard_adult"),
            "micro_targets": targets_settings.get("micro_targets", default_micro_targets)
        },
        # Demo mode fields (SECURITY: only populated when demo env enabled + whitelisted)
        "demo_available": demo_env_enabled and demo_whitelisted,
        "demo_active": demo_session is not None and demo_session.get("enabled", False) if demo_whitelisted else False,
        "demo_expires_at": demo_session.get("expires_at").isoformat() if demo_session else None,
        # Professional trial: 60-day free access
        "trial_active": user.get("trial_active", False) if user.get("role") == "professional" else None,
        "trial_ends_at": user.get("trial_ends_at") if user.get("role") == "professional" else None,
        "trial_days_left": _calculate_trial_days_left(user) if user.get("role") == "professional" else None,
        "trial_expired": _is_trial_expired(user) if user.get("role") == "professional" else None,
        # Professional trial onboarding status
        "pro_trial_onboarding_completed": user.get("pro_trial_onboarding_completed", False) if user.get("role") == "professional" else None
    }

def _calculate_trial_days_left(user: dict) -> Optional[int]:
    """Calculate days left in professional trial."""
    trial_ends_at = user.get("trial_ends_at")
    if not trial_ends_at:
        return None
    try:
        ends = datetime.fromisoformat(trial_ends_at.replace('Z', '+00:00'))
        now = datetime.now(timezone.utc)
        delta = ends - now
        return max(0, delta.days)
    except:
        return None

def _is_trial_expired(user: dict) -> bool:
    """Check if professional trial has expired."""
    trial_ends_at = user.get("trial_ends_at")
    if not trial_ends_at:
        return True  # No trial = expired
    try:
        ends = datetime.fromisoformat(trial_ends_at.replace('Z', '+00:00'))
        return datetime.now(timezone.utc) > ends
    except:
        return True


@app.post("/api/professional/complete-trial-onboarding")
async def complete_trial_onboarding(current_user: dict = Depends(get_current_user)):
    """Mark professional trial onboarding as completed."""
    user = await db.users.find_one({"user_id": current_user["user_id"]})
    
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    
    if user.get("role") != "professional":
        raise HTTPException(status_code=403, detail="Only professional users can complete trial onboarding")
    
    # Update the flag
    await db.users.update_one(
        {"user_id": current_user["user_id"]},
        {"$set": {"pro_trial_onboarding_completed": True}}
    )
    
    logger.info(f"[TRIAL_ONBOARDING] Completed for user: {current_user['user_id']}")
    
    return {"success": True, "message": "Trial onboarding completed"}


@app.get("/api/user/subscription")
async def get_user_subscription(current_user: dict = Depends(get_current_user)):
    """Get user's subscription status including plan"""
    user = await db.users.find_one({"user_id": current_user["user_id"]})
    
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    
    # Get plan using the helper function
    plan = await get_user_plan(current_user["user_id"])
    
    return {
        "subscription_status": user.get("subscription_status", "free"),
        "subscription_plan": user.get("subscription_plan"),
        "subscription_started_at": user.get("subscription_started_at"),
        "stripe_customer_id": user.get("stripe_customer_id"),
        "isPro": plan in ("advanced", "professional"),  # Legacy: true for any paid plan
        "plan": plan  # Normalized: "free", "advanced", or "professional"
    }

@app.post("/api/payments/demo-activate-pro")
async def demo_activate_pro(current_user: dict = Depends(get_current_user), plan: str = "advanced"):
    """Demo mode: Activate Advanced/Professional without payment (for development only)"""
    try:
        # Validate plan
        if plan not in ("advanced", "professional"):
            plan = "advanced"
        
        logger.warning(f"DEMO MODE: Activating {plan} for user {current_user['user_id']}")
        
        # Check if Stripe is configured
        if STRIPE_API_KEY and STRIPE_API_KEY != "sk_test_emergent":
            raise HTTPException(
                status_code=403,
                detail="Demo mode disabled - Stripe is configured. Use real payment flow."
            )
        
        # Activate plan for demo
        result = await db.users.update_one(
            {"user_id": current_user["user_id"]},
            {
                "$set": {
                    "isPro": True,
                    "plan": plan,
                    "subscription_status": "active",
                    "stripeCustomerId": "demo_customer",
                    "subscriptionId": "demo_subscription",
                    "priceId": "demo_price",
                    "currentPeriodEnd": int((datetime.utcnow() + timedelta(days=30)).timestamp()),
                    "subscription_started_at": datetime.utcnow().isoformat()
                }
            }
        )
        
        logger.info(f"Demo activation: matched={result.matched_count}, modified={result.modified_count}")
        
        return {
            "success": True,
            "message": f"{plan.capitalize()} activated in demo mode",
            "isPro": True
        }
        
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error in demo activation: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))

# ==================== TRIAL REMINDER DEV ENDPOINT ====================
# DEV-only endpoint to trigger trial reminder check manually.
# Protected by DEBUG/DEV env guard - NEVER runs in production without guard.

@app.post("/api/dev/run-trial-reminders")
async def dev_run_trial_reminders(current_user: dict = Depends(get_current_user)):
    """DEV ONLY: Manually trigger trial reminder check for all professionals.
    
    SECURITY: Only available in DEBUG mode or dev/staging environments.
    Returns 404 if not in debug/dev mode (hides existence).
    
    This endpoint is for testing purposes only. In production, reminders
    should be triggered by a scheduled task (cron/lambda).
    
    Usage:
    1. Set TRIAL_REMINDERS_ENABLED=true in .env
    2. Set TRIAL_REMINDER_EMAILS_TO=log_only (for testing) or "real" (to send emails)
    3. Call POST /api/dev/run-trial-reminders with valid auth token
    
    Returns:
    - Summary of processed users and reminders sent/logged
    
    Test scenarios:
    1. Create pro with trial_ends_at = now + 7d -> run -> expect 7d reminder
    2. Run again -> should NOT duplicate (idempotent)
    3. Set trial_ends_at = now + 3d -> expect 3d reminder
    4. Set TRIAL_REMINDER_EMAILS_TO=log_only -> verify only logs, no email
    """
    # SECURITY: Only allow in debug/dev mode
    allowed_envs = {"development", "staging", "dev", "test"}
    if not (DEBUG_MODE or ENV_NAME in allowed_envs):
        logger.warning(f"[TRIAL_REMINDER] DEV endpoint blocked in {ENV_NAME} by user {current_user['user_id']}")
        raise HTTPException(status_code=404, detail="Not found")
    
    logger.info(f"[TRIAL_REMINDER] DEV trigger by user {current_user['user_id']}")
    
    # Run the reminder check
    summary = await run_trial_reminders()
    
    return {
        "success": True,
        "message": "Trial reminder check completed",
        "summary": summary
    }

@app.get("/api/dev/trial-reminder-status")
async def dev_trial_reminder_status(current_user: dict = Depends(get_current_user)):
    """DEV ONLY: Check trial reminder feature configuration.
    
    SECURITY: Only available in DEBUG mode or dev/staging environments.
    """
    # SECURITY: Only allow in debug/dev mode
    allowed_envs = {"development", "staging", "dev", "test"}
    if not (DEBUG_MODE or ENV_NAME in allowed_envs):
        raise HTTPException(status_code=404, detail="Not found")
    
    # Get count of professionals with active trials
    try:
        pro_count = await db.users.count_documents({
            "role": "professional",
            "trial_active": True,
            "trial_ends_at": {"$exists": True, "$ne": None}
        })
    except:
        pro_count = -1
    
    # Get recent reminder logs
    try:
        recent_logs = await db.trial_reminder_logs.find().sort("sent_at", -1).limit(10).to_list(length=10)
        recent_logs = [
            {
                "user_id": log.get("user_id"),
                "days_left": log.get("days_left"),
                "mode": log.get("mode"),
                "sent_at": log.get("sent_at")
            }
            for log in recent_logs
        ]
    except:
        recent_logs = []
    
    return {
        "enabled": is_trial_reminders_enabled(),
        "mode": "real" if should_send_real_emails() else "log_only",
        "from_email": TRIAL_REMINDER_FROM,
        "base_url": TRIAL_REMINDER_BASE_URL,
        "professionals_with_active_trial": pro_count,
        "recent_reminder_logs": recent_logs,
        "env": ENV_NAME,
        "debug_mode": DEBUG_MODE
    }

# ==================== CONTROLLED DEMO MODE (Testing Phase) ====================
# These endpoints provide safe, whitelisted demo access for testing only.
# DEMO_MODE must be enabled in environment, and user must be whitelisted.
# SECURITY: Returns 404 for disabled/unauthorized to hide existence.

class DemoToggleRequest(BaseModel):
    enabled: bool

@app.get("/api/dev/demo/status")
async def get_demo_status(current_user: dict = Depends(get_current_user)):
    """Check if demo mode is available and current status for this user.
    
    SECURITY: Returns 404 if demo env is disabled (hides existence).
    Returns demo_available=true only if:
    - Demo env enabled (DEMO_MODE=true + dev/staging)
    - User email is in DEMO_EMAILS whitelist
    """
    # SECURITY: Early 404 if demo env disabled
    if not is_demo_enabled_env():
        logger.debug(f"[DEMO] blocked reason=env_disabled user_id={current_user['user_id']}")
        raise HTTPException(status_code=404, detail="Not found")
    
    user = await db.users.find_one({"user_id": current_user["user_id"]}, {"_id": 0, "email": 1})
    if not user:
        raise HTTPException(status_code=404, detail="Not found")
    
    email = user.get("email", "")
    is_whitelisted = is_demo_whitelisted(email)
    
    # SECURITY: Return 404 if not whitelisted (hides existence)
    if not is_whitelisted:
        logger.debug(f"[DEMO] blocked reason=not_whitelisted user_id={current_user['user_id']} email={email}")
        raise HTTPException(status_code=404, detail="Not found")
    
    # Check current demo session
    session = get_demo_session(current_user["user_id"])
    
    return {
        "demo_available": True,
        "demo_active": session is not None and session.get("enabled", False),
        "expires_at": session.get("expires_at").isoformat() if session else None
    }

@app.post("/api/dev/demo/enable")
async def enable_demo_access(request: DemoToggleRequest, current_user: dict = Depends(get_current_user)):
    """Enable demo access for whitelisted user (24h TTL).
    
    SECURITY:
    - Returns 404 if demo env disabled or user not whitelisted
    - Rate limited: max 3 enable attempts per hour
    - Audit logged
    
    Demo unlocks:
    - Bypass paywalls for AI features, exports
    - Increased rate limits (but still protected)
    """
    # SECURITY: Early 404 if demo env disabled
    if not is_demo_enabled_env():
        logger.info(f"[DEMO] blocked reason=env_disabled user_id={current_user['user_id']}")
        raise HTTPException(status_code=404, detail="Not found")
    
    user = await db.users.find_one({"user_id": current_user["user_id"]}, {"_id": 0, "email": 1})
    if not user:
        raise HTTPException(status_code=404, detail="Not found")
    
    email = user.get("email", "")
    
    # SECURITY: Return 404 if not whitelisted (hides existence)
    if not is_demo_whitelisted(email):
        logger.info(f"[DEMO] blocked reason=not_whitelisted user_id={current_user['user_id']} email={email}")
        raise HTTPException(status_code=404, detail="Not found")
    
    # Handle disable request
    if not request.enabled:
        if current_user["user_id"] in demo_sessions:
            del demo_sessions[current_user["user_id"]]
        logger.info(f"[DEMO] disable user_id={current_user['user_id']} email={email}")
        return {
            "success": True,
            "enabled": False,
            "message": "Demo access disabled"
        }
    
    # SECURITY: Rate limit enable attempts
    if not check_demo_rate_limit(current_user["user_id"]):
        logger.warning(f"[DEMO] blocked reason=rate_limited user_id={current_user['user_id']} email={email}")
        raise HTTPException(status_code=429, detail="Too many demo attempts. Please try again later.")
    
    # Record this attempt
    record_demo_attempt(current_user["user_id"])
    
    # Enable demo with 24h TTL
    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(hours=DEMO_SESSION_TTL_HOURS)
    
    demo_sessions[current_user["user_id"]] = {
        "enabled": True,
        "activated_at": now,
        "expires_at": expires_at,
        "email": email
    }
    
    # Audit log
    logger.info(f"[DEMO] enable user_id={current_user['user_id']} email={email} expires_at={expires_at.isoformat()}")
    
    return {
        "success": True,
        "enabled": True,
        "expires_at": expires_at.isoformat(),
        "message": f"Demo access enabled for 24 hours (until {expires_at.strftime('%Y-%m-%d %H:%M UTC')})"
    }

@app.post("/api/dev/demo/disable")
async def disable_demo_access(current_user: dict = Depends(get_current_user)):
    """Disable demo access for current user.
    
    SECURITY: Returns 404 if demo env disabled or user not whitelisted.
    """
    # SECURITY: Early 404 if demo env disabled
    if not is_demo_enabled_env():
        raise HTTPException(status_code=404, detail="Not found")
    
    user = await db.users.find_one({"user_id": current_user["user_id"]}, {"_id": 0, "email": 1})
    if not user:
        raise HTTPException(status_code=404, detail="Not found")
    
    email = user.get("email", "")
    
    # SECURITY: Return 404 if not whitelisted
    if not is_demo_whitelisted(email):
        raise HTTPException(status_code=404, detail="Not found")
    
    if current_user["user_id"] in demo_sessions:
        del demo_sessions[current_user["user_id"]]
    
    # Audit log
    logger.info(f"[DEMO] disable user_id={current_user['user_id']} email={email}")
    
    return {
        "success": True,
        "enabled": False,
        "message": "Demo access disabled"
    }

# Helper: Check if user has demo access (for paywall bypass)
async def has_demo_access(user_id: str) -> bool:
    """Check if user has active demo session for paywall bypass.
    
    SECURITY: Returns False if demo env is disabled.
    """
    if not is_demo_enabled_env():
        return False
    return is_demo_active(user_id)

# ==================== PROFESSIONAL ONBOARDING ====================

@app.post("/api/professional/onboarding/complete")
async def complete_professional_onboarding(current_user: dict = Depends(get_current_user)):
    """Mark professional onboarding (plans screen) as complete.
    
    Called after a new professional has viewed the plans screen for the first time.
    """
    user = await db.users.find_one({"user_id": current_user["user_id"]})
    
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    
    if user.get("role") != "professional":
        raise HTTPException(status_code=403, detail="Only professional accounts have onboarding")
    
    await db.users.update_one(
        {"user_id": current_user["user_id"]},
        {"$set": {"professional_onboarding_complete": True}}
    )
    
    logger.info(f"[ONBOARDING] Professional onboarding completed for user {current_user['user_id']}")
    
    return {"success": True, "message": "Onboarding complete"}

@app.post("/api/payments/create-portal-session")
async def create_portal_session(request: dict, current_user: dict = Depends(get_current_user)):
    """Create Stripe customer portal session for subscription management"""
    try:
        user = await db.users.find_one({"user_id": current_user["user_id"]})
        
        if not user:
            raise HTTPException(status_code=404, detail="User not found")
        
        # Try both field names for backward compatibility
        stripe_customer_id = user.get("stripeCustomerId") or user.get("stripe_customer_id")
        
        if not stripe_customer_id:
            raise HTTPException(status_code=400, detail="No active subscription found")
        
        # Create portal session
        return_url = request.get("return_url", "https://app.example.com")
        
        session = stripe.billing_portal.Session.create(
            customer=stripe_customer_id,
            return_url=return_url
        )
        
        return {"url": session.url}
        
    except stripe.error.StripeError as e:
        logger.error(f"Stripe error creating portal session: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))
    except Exception as e:
        logger.error(f"Error creating portal session: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


# ==================== MONTHLY REPORTS (Pro Feature) ====================
# Snapshot-based monthly reports with 7 sections:
# Overview, Consistency, Weight & Goal Progress, Macro Balance,
# Micronutrient Summary, Pattern Detection, Actionable Recommendations

async def check_pro_status(user_id: str) -> bool:
    """Check if user has paid access (Advanced or Professional)"""
    user = await db.users.find_one({"user_id": user_id})
    if not user:
        return False
    # Professional role always has access
    if user.get("role") == "professional":
        return True
    plan = normalize_plan(user.get("plan"), user.get("isPro", False))
    return plan in ("advanced", "professional")

def normalize_plan(plan: str, is_pro: bool = False) -> str:
    """Normalize plan value to canonical form for Supabase compatibility.
    
    CANONICAL VALUES: 'free', 'advanced', 'professional'
    
    Mapping:
    - 'advanced', 'pro', 'gold', 'premium' -> 'advanced'
    - 'professional' -> 'professional' (keep for professional role users)
    - isPro=True -> 'advanced' (legacy fallback)
    - null/unknown/'free'/'basic' -> 'free'
    """
    if plan == "professional":
        return "professional"  # Keep professional for professional role users
    
    # Map all legacy paid tier names to 'advanced'
    advanced_values = ("advanced", "pro", "gold", "premium")
    if plan in advanced_values:
        return "advanced"
    
    # Legacy isPro flag support
    if is_pro:
        return "advanced"
    
    # Everything else (null, 'free', 'basic', unknown) -> 'free'
    return "free"


def has_advanced_access(plan: str) -> bool:
    """Check if user has advanced (paid personal) access.
    
    Returns True only for 'advanced' plan.
    Professional users have their own role-based access.
    """
    return plan == "advanced"


async def get_user_plan(user_id: str) -> str:
    """Get user's normalized plan: 'free', 'advanced', or 'professional'.
    
    Always returns one of these three values for Supabase compatibility.
    """
    user = await db.users.find_one({"user_id": user_id})
    if not user:
        return "free"
    
    plan = user.get("plan")
    is_pro = user.get("isPro", False)
    
    return normalize_plan(plan, is_pro)


async def can_access_hydration_allergies(user_id: str) -> bool:
    """Check if user can access Hydration/Allergies features.
    
    Returns True if:
    - User has Advanced or Professional plan, OR
    - User is FREE but has an ACTIVE professional connection
    
    Past/disconnected clients do NOT get access.
    """
    user = await db.users.find_one({"user_id": user_id}, {
        "_id": 0, "plan": 1, "isPro": 1, "professional_user_id": 1, "connection_status": 1, "role": 1
    })
    if not user:
        return False
    
    # Professional role users always have access
    if user.get("role") == "professional":
        return True
    
    # Normalize and check plan
    plan = normalize_plan(user.get("plan"), user.get("isPro", False))
    if plan in ("advanced", "professional"):
        return True
    
    # For FREE users: check if actively connected to a professional
    professional_user_id = user.get("professional_user_id")
    connection_status = user.get("connection_status", "connected")
    
    # Only grant access if there's an active professional connection
    if professional_user_id and connection_status == "connected":
        return True
    
    return False


async def check_professional_status(user_id: str) -> bool:
    """Check if user has Professional role"""
    user = await db.users.find_one({"user_id": user_id}, {"_id": 0, "role": 1})
    if not user:
        return False
    return user.get("role") == "professional"

async def check_paid_access(user_id: str) -> bool:
    """Check if user has any paid access (Advanced or Professional)"""
    user = await db.users.find_one({"user_id": user_id}, {"_id": 0, "role": 1, "plan": 1, "isPro": 1})
    if not user:
        return False
    # Professional role always has access
    if user.get("role") == "professional":
        return True
    # Check normalized plan
    plan = normalize_plan(user.get("plan"), user.get("isPro", False))
    return plan in ("professional", "advanced")


# ==================== QUICK LOOKUP RATE LIMITING (FREE TIER) ====================
QUICK_LOOKUP_LIMIT = 20  # max lookups per 24h for FREE users
QUICK_ADD_LIMIT = 5      # max add-to-daily from quick lookup per 24h for FREE users
RATE_LIMIT_WINDOW = 2    # seconds between requests
RATE_LIMIT_BURST = 5     # max burst requests
DUPLICATE_WINDOW = 3     # seconds to detect duplicate entries

async def is_free_plan(user_id: str) -> bool:
    """Check if user is on FREE plan (not Advanced or Professional)"""
    user = await db.users.find_one({"user_id": user_id}, {"_id": 0, "role": 1, "plan": 1, "isPro": 1})
    if not user:
        return True  # Default to free if no user found
    # Professional role users are not subject to these limits
    if user.get("role") == "professional":
        return False
    plan = normalize_plan(user.get("plan"), user.get("isPro", False))
    return plan == "free"

async def check_quick_lookup_limit(user_id: str) -> dict:
    """Check and update quick lookup counter for FREE users. Returns status."""
    now = datetime.now(timezone.utc)
    
    # Get or create rate limit record
    rate_doc = await db.quick_lookup_limits.find_one({"user_id": user_id})
    
    if not rate_doc:
        # Create new record
        rate_doc = {
            "user_id": user_id,
            "lookup_count": 0,
            "lookup_reset_at": (now + timedelta(hours=24)).isoformat(),
            "add_count": 0,
            "add_reset_at": (now + timedelta(hours=24)).isoformat(),
            "last_request_at": now.isoformat(),
            "burst_count": 0
        }
        await db.quick_lookup_limits.insert_one(rate_doc)
    
    # Check if counters need reset
    lookup_reset = datetime.fromisoformat(rate_doc.get("lookup_reset_at", now.isoformat()).replace('Z', '+00:00'))
    if now > lookup_reset:
        logger.info(f"[RATE_LIMIT] Resetting lookup counter for user {user_id}")
        rate_doc["lookup_count"] = 0
        rate_doc["lookup_reset_at"] = (now + timedelta(hours=24)).isoformat()
    
    # Check rate limit (1 req / 2 sec with burst)
    last_request = datetime.fromisoformat(rate_doc.get("last_request_at", "2020-01-01T00:00:00+00:00").replace('Z', '+00:00'))
    time_since_last = (now - last_request).total_seconds()
    
    if time_since_last < RATE_LIMIT_WINDOW:
        burst = rate_doc.get("burst_count", 0) + 1
        if burst > RATE_LIMIT_BURST:
            logger.warning(f"[RATE_LIMIT] Rate limited user {user_id} - burst exceeded")
            return {"allowed": False, "reason": "RATE_LIMITED", "message": "Too many requests. Please wait a moment."}
        rate_doc["burst_count"] = burst
    else:
        rate_doc["burst_count"] = 1
    
    # Check lookup count limit BEFORE incrementing
    if rate_doc["lookup_count"] >= QUICK_LOOKUP_LIMIT:
        logger.warning(f"[RATE_LIMIT] Lookup limit reached for user {user_id}: {rate_doc['lookup_count']}/{QUICK_LOOKUP_LIMIT}")
        return {"allowed": False, "reason": "LOOKUP_LIMIT_REACHED", "message": "Daily limit reached. Upgrade to Advanced for unlimited quick lookups."}
    
    # Increment counter and update
    rate_doc["lookup_count"] += 1
    rate_doc["last_request_at"] = now.isoformat()
    
    await db.quick_lookup_limits.update_one(
        {"user_id": user_id},
        {"$set": {
            "lookup_count": rate_doc["lookup_count"],
            "lookup_reset_at": rate_doc["lookup_reset_at"],
            "last_request_at": rate_doc["last_request_at"],
            "burst_count": rate_doc["burst_count"]
        }},
        upsert=True
    )
    
    remaining = QUICK_LOOKUP_LIMIT - rate_doc["lookup_count"]
    logger.info(f"[RATE_LIMIT] User {user_id} lookup {rate_doc['lookup_count']}/{QUICK_LOOKUP_LIMIT}, remaining: {remaining}")
    return {"allowed": True, "remaining": remaining}

async def check_quick_add_limit(user_id: str) -> dict:
    """Check and update quick add counter for FREE users. Returns status."""
    now = datetime.now(timezone.utc)
    
    rate_doc = await db.quick_lookup_limits.find_one({"user_id": user_id})
    
    if not rate_doc:
        rate_doc = {
            "user_id": user_id,
            "lookup_count": 0,
            "lookup_reset_at": (now + timedelta(hours=24)).isoformat(),
            "add_count": 0,
            "add_reset_at": (now + timedelta(hours=24)).isoformat(),
            "last_request_at": now.isoformat(),
            "burst_count": 0
        }
        await db.quick_lookup_limits.insert_one(rate_doc)
    
    # Check if add counter needs reset
    add_reset = datetime.fromisoformat(rate_doc.get("add_reset_at", now.isoformat()).replace('Z', '+00:00'))
    if now > add_reset:
        logger.info(f"[RATE_LIMIT] Resetting add counter for user {user_id}")
        rate_doc["add_count"] = 0
        rate_doc["add_reset_at"] = (now + timedelta(hours=24)).isoformat()
    
    # Check add count limit BEFORE incrementing
    if rate_doc["add_count"] >= QUICK_ADD_LIMIT:
        logger.warning(f"[RATE_LIMIT] Add limit reached for user {user_id}: {rate_doc['add_count']}/{QUICK_ADD_LIMIT}")
        return {"allowed": False, "reason": "ADD_LIMIT_REACHED", "message": "Daily limit reached. Upgrade to Advanced for unlimited 'Add to Daily'."}
    
    # Increment counter
    rate_doc["add_count"] += 1
    
    await db.quick_lookup_limits.update_one(
        {"user_id": user_id},
        {"$set": {
            "add_count": rate_doc["add_count"],
            "add_reset_at": rate_doc["add_reset_at"]
        }},
        upsert=True
    )
    
    remaining = QUICK_ADD_LIMIT - rate_doc["add_count"]
    logger.info(f"[RATE_LIMIT] User {user_id} add {rate_doc['add_count']}/{QUICK_ADD_LIMIT}, remaining: {remaining}")
    return {"allowed": True, "remaining": remaining}


# ==================== DIARY WRITE RATE LIMITING (FREE TIER) ====================

async def check_diary_write_rate_limit(user_id: str) -> dict:
    """Check rate limit for diary write operations (Free users only). 1 req/2s, burst 5."""
    now = datetime.now(timezone.utc)
    
    rate_doc = await db.diary_write_limits.find_one({"user_id": user_id})
    
    if not rate_doc:
        rate_doc = {
            "user_id": user_id,
            "last_request_at": now.isoformat(),
            "burst_count": 1
        }
        await db.diary_write_limits.insert_one(rate_doc)
        return {"allowed": True}
    
    # Check rate limit (1 req / 2 sec with burst 5)
    last_request = datetime.fromisoformat(rate_doc.get("last_request_at", "2020-01-01T00:00:00+00:00").replace('Z', '+00:00'))
    time_since_last = (now - last_request).total_seconds()
    
    if time_since_last < RATE_LIMIT_WINDOW:
        burst = rate_doc.get("burst_count", 0) + 1
        if burst > RATE_LIMIT_BURST:
            logger.warning(f"[RATE_LIMIT] Diary write rate limit exceeded for user {user_id}")
            return {"allowed": False, "reason": "RATE_LIMIT_WRITE", "message": "Too many requests. Please wait a moment."}
        rate_doc["burst_count"] = burst
    else:
        rate_doc["burst_count"] = 1
    
    rate_doc["last_request_at"] = now.isoformat()
    
    await db.diary_write_limits.update_one(
        {"user_id": user_id},
        {"$set": {
            "last_request_at": rate_doc["last_request_at"],
            "burst_count": rate_doc["burst_count"]
        }},
        upsert=True
    )
    
    return {"allowed": True}


async def check_duplicate_diary_entry(user_id: str, date: str, food_id: str, grams: float, meal_type: str) -> dict:
    """Detect duplicate diary entry within DUPLICATE_WINDOW seconds."""
    now = datetime.now(timezone.utc)
    window_start = now - timedelta(seconds=DUPLICATE_WINDOW)
    
    # Create a unique key for this entry
    entry_key = f"{user_id}:{date}:{food_id or 'custom'}:{grams}:{meal_type}"
    
    # Check for recent duplicate
    recent = await db.diary_entry_dedup.find_one({
        "entry_key": entry_key,
        "created_at": {"$gte": window_start.isoformat()}
    })
    
    if recent:
        logger.warning(f"[DEDUP] Duplicate entry detected for user {user_id}: {entry_key}")
        return {"is_duplicate": True, "reason": "DUPLICATE_ENTRY", "message": "Duplicate entry detected. This item was just added."}
    
    # Record this entry for dedup
    await db.diary_entry_dedup.insert_one({
        "entry_key": entry_key,
        "user_id": user_id,
        "created_at": now.isoformat()
    })
    
    # Clean up old dedup records (older than 1 minute) - do this asynchronously
    try:
        cleanup_time = (now - timedelta(minutes=1)).isoformat()
        await db.diary_entry_dedup.delete_many({"created_at": {"$lt": cleanup_time}})
    except Exception:
        pass  # Cleanup is best-effort
    
    return {"is_duplicate": False}


async def generate_monthly_report_snapshot(user_id: str, month_str: str) -> dict:
    """
    Generate a complete monthly report snapshot.
    month_str format: YYYY-MM
    This is stored permanently and never recalculated.
    """
    from calendar import monthrange
    
    year, month = map(int, month_str.split("-"))
    _, last_day = monthrange(year, month)
    start_date = f"{year}-{month:02d}-01"
    end_date = f"{year}-{month:02d}-{last_day:02d}"
    month_label = datetime(year, month, 1).strftime("%B %Y")
    
    # Fetch user profile
    user = await db.users.find_one({"user_id": user_id})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    
    profile = user.get("profile", {})
    
    # User targets
    calorie_target = user.get("daily_calorie_target", 2000)
    protein_target = user.get("daily_protein_target", 150)
    carb_target = user.get("daily_carb_target", 250)
    fat_target = user.get("daily_fat_target", 65)
    fiber_target = user.get("daily_fiber_target", 30)
    goal = user.get("goal", "maintain")
    starting_weight = user.get("weight", None)
    
    # Fetch diary entries
    diary_entries = await db.diary_entries.find({
        "user_id": user_id,
        "date": {"$gte": start_date, "$lte": end_date}
    }, {"_id": 0}).to_list(length=10000)
    
    # Fetch weight entries
    weight_entries = await db.weight_entries.find({
        "user_id": user_id,
        "date": {"$gte": start_date, "$lte": end_date}
    }, {"_id": 0}).sort("date", 1).to_list(length=100)
    
    # ========== AGGREGATE DATA BY DAY ==========
    daily_data = {}
    meal_type_counts = {"breakfast": 0, "lunch": 0, "dinner": 0, "snack": 0}
    
    for entry in diary_entries:
        date = entry.get("date")
        if date not in daily_data:
            daily_data[date] = {
                "calories": 0, "protein": 0, "carbs": 0, "fats": 0, "fiber": 0,
                "entries": 0, "meal_types": set(),
                # Micronutrients
                "sodium": 0, "potassium": 0, "calcium": 0, "iron": 0,
                "magnesium": 0, "vitamin_c": 0, "vitamin_d": 0, "vitamin_b12": 0,
                "has_micro_data": False
            }
        daily_data[date]["calories"] += entry.get("calories", 0)
        daily_data[date]["protein"] += entry.get("protein", 0)
        daily_data[date]["carbs"] += entry.get("carbs", 0)
        daily_data[date]["fats"] += entry.get("fats", 0)
        daily_data[date]["fiber"] += entry.get("fiber", 0) or 0
        daily_data[date]["entries"] += 1
        meal_type = entry.get("meal_type", "snack")
        daily_data[date]["meal_types"].add(meal_type)
        if meal_type in meal_type_counts:
            meal_type_counts[meal_type] += 1
        # Micronutrients
        daily_data[date]["sodium"] += entry.get("sodium", 0) or 0
        daily_data[date]["potassium"] += entry.get("potassium", 0) or 0
        daily_data[date]["calcium"] += entry.get("calcium", 0) or 0
        daily_data[date]["iron"] += entry.get("iron", 0) or 0
        daily_data[date]["magnesium"] += entry.get("magnesium", 0) or 0
        daily_data[date]["vitamin_c"] += entry.get("vitamin_c", 0) or 0
        daily_data[date]["vitamin_d"] += entry.get("vitamin_d", 0) or 0
        daily_data[date]["vitamin_b12"] += entry.get("vitamin_b12", 0) or 0
        # Check if entry has any micronutrient data
        if any(entry.get(m, 0) for m in ["sodium", "potassium", "calcium", "iron", "magnesium", "vitamin_c", "vitamin_d", "vitamin_b12"]):
            daily_data[date]["has_micro_data"] = True
    
    days_logged = len(daily_data)
    total_days = last_day
    total_entries = len(diary_entries)
    
    # ========== SECTION 1: OVERVIEW ==========
    if days_logged > 0:
        avg_calories = round(sum(d["calories"] for d in daily_data.values()) / days_logged)
        avg_protein = round(sum(d["protein"] for d in daily_data.values()) / days_logged, 1)
        avg_carbs = round(sum(d["carbs"] for d in daily_data.values()) / days_logged, 1)
        avg_fats = round(sum(d["fats"] for d in daily_data.values()) / days_logged, 1)
        avg_fiber = round(sum(d["fiber"] for d in daily_data.values()) / days_logged, 1)
    else:
        avg_calories = avg_protein = avg_carbs = avg_fats = avg_fiber = 0
    
    calorie_diff = avg_calories - calorie_target
    calorie_diff_pct = round((calorie_diff / calorie_target) * 100, 1) if calorie_target else 0
    
    overview = {
        "month_label": month_label,
        "days_in_month": total_days,
        "days_logged": days_logged,
        "total_entries": total_entries,
        "avg_daily_calories": int(avg_calories),
        "calorie_target": calorie_target,
        "calorie_diff": int(calorie_diff),
        "calorie_diff_pct": calorie_diff_pct,
        "goal": goal,
        "insights": []
    }
    
    # Generate overview insights - ensure values match card display
    if days_logged == 0:
        overview["insights"].append("No meals logged this month. Start tracking to see insights.")
    else:
        cal_diff_abs = abs(int(calorie_diff))
        if abs(calorie_diff_pct) <= 5:
            overview["insights"].append(f"Your average intake is on target at {int(avg_calories)} cal/day.")
        elif calorie_diff > 0:
            overview["insights"].append(f"You averaged {cal_diff_abs} cal/day over your target of {calorie_target}.")
        else:
            overview["insights"].append(f"You averaged {cal_diff_abs} cal/day under your target of {calorie_target}.")
        
        logging_rate = round((days_logged / total_days) * 100)
        if logging_rate >= 80:
            overview["insights"].append(f"Excellent tracking! You logged {days_logged} of {total_days} days ({logging_rate}%).")
        elif logging_rate >= 50:
            overview["insights"].append(f"Good effort with {days_logged} of {total_days} days logged ({logging_rate}%).")
    
    # ========== SECTION 2: CONSISTENCY ==========
    sorted_dates = sorted(daily_data.keys())
    
    # Calculate streaks
    longest_streak = 0
    current_streak = 0
    temp_streak = 0
    
    for i, date in enumerate(sorted_dates):
        if i == 0:
            temp_streak = 1
        else:
            prev = datetime.strptime(sorted_dates[i-1], "%Y-%m-%d")
            curr = datetime.strptime(date, "%Y-%m-%d")
            if (curr - prev).days == 1:
                temp_streak += 1
            else:
                temp_streak = 1
        longest_streak = max(longest_streak, temp_streak)
    
    if sorted_dates:
        last_date = datetime.strptime(sorted_dates[-1], "%Y-%m-%d")
        end_dt = datetime.strptime(end_date, "%Y-%m-%d")
        if (end_dt - last_date).days <= 1:
            current_streak = temp_streak
    
    # Day of week analysis
    dow_counts = {i: 0 for i in range(7)}
    for date in daily_data.keys():
        dow = datetime.strptime(date, "%Y-%m-%d").weekday()
        dow_counts[dow] += 1
    
    dow_names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    best_day = max(dow_counts, key=dow_counts.get)
    worst_day = min(dow_counts, key=dow_counts.get)
    
    consistency = {
        "logging_rate_pct": round((days_logged / total_days) * 100, 1) if total_days else 0,
        "days_logged": days_logged,
        "days_in_month": total_days,
        "longest_streak": longest_streak,
        "current_streak": current_streak,
        "best_day": dow_names[best_day],
        "worst_day": dow_names[worst_day],
        "day_of_week_breakdown": {dow_names[i]: dow_counts[i] for i in range(7)},
        "meal_type_breakdown": meal_type_counts,
        "insights": []
    }
    
    if days_logged > 0:
        if longest_streak >= 7:
            consistency["insights"].append(f"Great consistency! Your longest streak was {longest_streak} days.")
        if dow_counts[best_day] > dow_counts[worst_day] + 2:
            consistency["insights"].append(f"You log most on {dow_names[best_day]}s, least on {dow_names[worst_day]}s.")
        if meal_type_counts["breakfast"] < meal_type_counts["lunch"] * 0.5:
            consistency["insights"].append("You often skip logging breakfast.")
    
    # ========== SECTION 3: WEIGHT & GOAL PROGRESS ==========
    # Filter weight entries to remove outliers (>±7kg from median)
    valid_weight_entries = weight_entries.copy()
    
    if len(weight_entries) >= 2:
        weights = [e["weight_kg"] for e in weight_entries]
        median_weight = sorted(weights)[len(weights) // 2]
        
        # Filter out entries that are >7kg away from median (likely data entry errors)
        valid_weight_entries = [
            e for e in weight_entries 
            if abs(e["weight_kg"] - median_weight) <= 7.0
        ]
    
    # Use first and last VALID weight entries
    weight_start = valid_weight_entries[0]["weight_kg"] if valid_weight_entries else starting_weight
    weight_end = valid_weight_entries[-1]["weight_kg"] if valid_weight_entries else starting_weight
    
    # Calculate change only if we have valid data
    weight_change = None
    if weight_start and weight_end:
        raw_change = round(weight_end - weight_start, 2)
        # Sanity check: cap monthly change at ±7kg (realistic maximum)
        if abs(raw_change) <= 7.0:
            weight_change = raw_change
        else:
            # Flag as potentially invalid, use capped value
            weight_change = round(7.0 if raw_change > 0 else -7.0, 2)
    
    # Calculate goal adherence
    days_on_target = 0
    days_over = 0
    days_under = 0
    tolerance = 0.1
    
    for data in daily_data.values():
        cal = data["calories"]
        lower = calorie_target * (1 - tolerance)
        upper = calorie_target * (1 + tolerance)
        
        if lower <= cal <= upper:
            days_on_target += 1
        elif cal > upper:
            days_over += 1
        else:
            days_under += 1
    
    goal_adherence_pct = round((days_on_target / days_logged) * 100, 1) if days_logged else 0
    
    weight_progress = {
        "start_weight_kg": weight_start,
        "end_weight_kg": weight_end,
        "change_kg": weight_change,
        "weight_entries_count": len(valid_weight_entries),
        "outliers_removed": len(weight_entries) - len(valid_weight_entries),
        "goal": goal,
        "goal_adherence_pct": goal_adherence_pct,
        "days_on_target": days_on_target,
        "days_over_target": days_over,
        "days_under_target": days_under,
        "insights": []
    }
    
    # Goal progress insights - ensure values match what's shown in cards
    if weight_change is not None:
        change_abs = abs(weight_change)
        if goal == "lose":
            if weight_change < 0:
                weight_progress["insights"].append(f"You lost {change_abs} kg this month. On track!")
            elif weight_change > 0:
                weight_progress["insights"].append(f"Weight increased by {change_abs} kg. Review your calorie intake.")
        elif goal == "gain":
            if weight_change > 0:
                weight_progress["insights"].append(f"You gained {change_abs} kg this month. Progress!")
            elif weight_change < 0:
                weight_progress["insights"].append(f"Weight decreased by {change_abs} kg. Consider increasing intake.")
        else:  # maintain
            if abs(weight_change) < 0.5:
                weight_progress["insights"].append("Weight stable. Maintenance on track.")
            else:
                weight_progress["insights"].append(f"Weight changed by {change_abs} kg. Monitor your intake.")
    
    if days_logged > 0:
        if goal_adherence_pct >= 80:
            weight_progress["insights"].append(f"Excellent discipline! {goal_adherence_pct}% of days within target.")
        elif goal_adherence_pct < 50 and days_logged > 5:
            weight_progress["insights"].append(f"Only {goal_adherence_pct}% of days hit your target. Consider adjusting goals.")
    
    # ========== SECTION 4: MACRO BALANCE ==========
    protein_pct = round((avg_protein * 4 / avg_calories) * 100, 1) if avg_calories else 0
    carbs_pct = round((avg_carbs * 4 / avg_calories) * 100, 1) if avg_calories else 0
    fats_pct = round((avg_fats * 9 / avg_calories) * 100, 1) if avg_calories else 0
    
    # Calculate average fiber
    avg_fiber = round(sum(d["fiber"] for d in daily_data.values()) / days_logged, 1) if days_logged else 0
    
    macro_balance = {
        "avg_protein_g": avg_protein,
        "avg_carbs_g": avg_carbs,
        "avg_fats_g": avg_fats,
        "avg_fiber_g": avg_fiber,
        "protein_target_g": protein_target,
        "carbs_target_g": carb_target,
        "fats_target_g": fat_target,
        "fiber_target_g": fiber_target,
        "protein_pct": protein_pct,
        "carbs_pct": carbs_pct,
        "fats_pct": fats_pct,
        "protein_diff": round(avg_protein - protein_target, 1),
        "carbs_diff": round(avg_carbs - carb_target, 1),
        "fats_diff": round(avg_fats - fat_target, 1),
        "insights": []
    }
    
    if days_logged > 0:
        if avg_protein < protein_target * 0.8:
            macro_balance["insights"].append(f"Protein intake low at {avg_protein}g/day (target: {protein_target}g).")
        elif avg_protein >= protein_target:
            macro_balance["insights"].append(f"Protein target met at {avg_protein}g/day.")
        
        if avg_fats > fat_target * 1.2:
            macro_balance["insights"].append(f"Fat intake high at {avg_fats}g/day (target: {fat_target}g).")
        
        if protein_pct < 15:
            macro_balance["insights"].append("Consider increasing protein for better satiety.")
    
    # ========== SECTION 5: MICRONUTRIENT SUMMARY ==========
    # Count days with micronutrient data
    days_with_micro_data = sum(1 for d in daily_data.values() if d.get("has_micro_data", False))
    
    # Calculate micronutrient averages (only from days with data)
    micro_avg_divisor = max(days_with_micro_data, 1)
    micronutrient_averages = {
        "sodium": round(sum(d["sodium"] for d in daily_data.values()) / micro_avg_divisor, 1) if days_with_micro_data > 0 else None,
        "potassium": round(sum(d["potassium"] for d in daily_data.values()) / micro_avg_divisor, 1) if days_with_micro_data > 0 else None,
        "calcium": round(sum(d["calcium"] for d in daily_data.values()) / micro_avg_divisor, 1) if days_with_micro_data > 0 else None,
        "iron": round(sum(d["iron"] for d in daily_data.values()) / micro_avg_divisor, 2) if days_with_micro_data > 0 else None,
        "magnesium": round(sum(d["magnesium"] for d in daily_data.values()) / micro_avg_divisor, 1) if days_with_micro_data > 0 else None,
        "vitamin_c": round(sum(d["vitamin_c"] for d in daily_data.values()) / micro_avg_divisor, 1) if days_with_micro_data > 0 else None,
        "vitamin_d": round(sum(d["vitamin_d"] for d in daily_data.values()) / micro_avg_divisor, 2) if days_with_micro_data > 0 else None,
        "vitamin_b12": round(sum(d["vitamin_b12"] for d in daily_data.values()) / micro_avg_divisor, 2) if days_with_micro_data > 0 else None,
        "days_with_data": days_with_micro_data
    }
    
    # Simplified micro assessment - ONLY true micronutrients (no fiber/protein)
    micro_summary = {
        "micronutrient_averages": micronutrient_averages,
        "top_low": [],
        "top_good": [],
        "insights": []
    }
    
    # Note: Fiber and Protein are macros, handled separately in macro_balance section
    # This section is for true micronutrients only
    
    # Add fiber insight to macro section instead (not micro)
    if avg_fiber < fiber_target * 0.7 and days_logged > 5:
        micro_summary["insights"].append(f"Note: Fiber intake at {avg_fiber}g is below target. Add more vegetables and whole grains.")
    elif avg_fiber >= fiber_target:
        micro_summary["insights"].append("Note: Fiber intake on target. Good for digestion!")
    
    # ========== SECTION 6: PATTERN DETECTION (Deterministic) ==========
    patterns = {
        "detected": [],
        "insights": []
    }
    
    if days_logged >= 5:
        # Pattern: Weekend vs weekday calories
        weekend_cals = []
        weekday_cals = []
        for date, data in daily_data.items():
            dow = datetime.strptime(date, "%Y-%m-%d").weekday()
            if dow >= 5:  # Sat/Sun
                weekend_cals.append(data["calories"])
            else:
                weekday_cals.append(data["calories"])
        
        if weekend_cals and weekday_cals:
            avg_weekend = sum(weekend_cals) / len(weekend_cals)
            avg_weekday = sum(weekday_cals) / len(weekday_cals)
            if avg_weekend > avg_weekday * 1.15:
                patterns["detected"].append({
                    "type": "weekend_overeating",
                    "description": "Higher calorie intake on weekends",
                    "detail": f"Weekend avg: {round(avg_weekend)} cal vs Weekday avg: {round(avg_weekday)} cal"
                })
                patterns["insights"].append("You tend to eat more on weekends. Plan ahead for social meals.")
        
        # Pattern: Skipped meals leading to overeating
        skip_overeat_days = 0
        for date, data in daily_data.items():
            if len(data["meal_types"]) <= 2 and data["calories"] > calorie_target * 1.1:
                skip_overeat_days += 1
        
        if skip_overeat_days >= 3:
            patterns["detected"].append({
                "type": "skip_then_overeat",
                "description": "Skipping meals then overeating",
                "detail": f"Occurred on {skip_overeat_days} days"
            })
            patterns["insights"].append("Skipping meals may lead to overeating later. Try consistent meal timing.")
        
        # Pattern: Low protein days
        low_protein_days = sum(1 for d in daily_data.values() if d["protein"] < protein_target * 0.6)
        if low_protein_days >= days_logged * 0.4:
            patterns["detected"].append({
                "type": "chronic_low_protein",
                "description": "Frequently low protein intake",
                "detail": f"{low_protein_days} out of {days_logged} days below 60% of target"
            })
            patterns["insights"].append("Protein consistently low. Add eggs, chicken, fish, or legumes.")
        
        # Pattern: High variance (inconsistent eating)
        cal_values = [d["calories"] for d in daily_data.values()]
        if cal_values:
            cal_mean = sum(cal_values) / len(cal_values)
            cal_variance = sum((x - cal_mean) ** 2 for x in cal_values) / len(cal_values)
            cal_std = cal_variance ** 0.5
            cv = (cal_std / cal_mean) * 100 if cal_mean else 0
            
            if cv > 30:
                patterns["detected"].append({
                    "type": "high_variance",
                    "description": "Inconsistent daily calorie intake",
                    "detail": f"Coefficient of variation: {round(cv)}%"
                })
                patterns["insights"].append("Your daily intake varies a lot. More consistency may help progress.")
    
    if not patterns["detected"]:
        patterns["insights"].append("No concerning patterns detected. Keep up the good work!")
    
    # ========== SECTION 7: ACTIONABLE RECOMMENDATIONS ==========
    recommendations = []
    
    if days_logged == 0:
        recommendations.append("Start logging your meals to get personalized recommendations.")
    else:
        # Based on goal and data
        if goal == "lose":
            if calorie_diff > 100:
                recommendations.append(f"Reduce daily intake by ~{min(300, calorie_diff)}cal to stay on track for weight loss.")
            if avg_protein < protein_target * 0.8:
                recommendations.append("Increase protein to preserve muscle while losing fat.")
        elif goal == "gain":
            if calorie_diff < -100:
                recommendations.append(f"Increase daily intake by ~{min(300, abs(calorie_diff))}cal to support muscle gain.")
        
        # Consistency recommendations
        if consistency["logging_rate_pct"] < 60:
            recommendations.append("Log meals more consistently for better insights and results.")
        
        if consistency["longest_streak"] < 5 and days_logged >= 7:
            recommendations.append("Try to build a logging streak. Consistency is key.")
        
        # Macro recommendations
        if avg_protein < protein_target * 0.7:
            recommendations.append(f"Aim for {protein_target}g protein daily. Currently averaging {avg_protein}g.")
        
        if avg_fiber < fiber_target * 0.6:
            recommendations.append("Add more fiber-rich foods: vegetables, fruits, whole grains.")
        
        # Pattern-based recommendations
        for p in patterns["detected"]:
            if p["type"] == "weekend_overeating":
                recommendations.append("Plan your weekend meals in advance to avoid overeating.")
            if p["type"] == "skip_then_overeat":
                recommendations.append("Eat regular meals to prevent compensatory overeating.")
        
        # Limit to 7 max
        recommendations = recommendations[:7]
        
        if not recommendations:
            recommendations.append("You're doing well! Maintain your current habits.")
    
    # ========== BUILD FINAL SNAPSHOT ==========
    
    # Calculate BMI using end weight and profile height
    height_cm = profile.get("height") if profile else None
    bmi = None
    if weight_end and height_cm:
        bmi = calculate_bmi(weight_end, height_cm)
    
    # Get body fat data (if exists)
    body_fat = None
    body_fat_percent = profile.get("body_fat_percent")
    if body_fat_percent:
        body_fat = {
            "value_percent": body_fat_percent,
            "source": profile.get("body_fat_source"),
            "measured_at": profile.get("body_fat_measured_at")
        }
    
    # Get daily notes for the month
    notes = await db.daily_notes.find(
        {
            "user_id": user_id,
            "date": {"$gte": start_date, "$lte": end_date}
        },
        {"_id": 0, "user_id": 0}
    ).sort("date", 1).to_list(length=31)
    
    # ========== HYDRATION DATA (Professional feature) ==========
    # Get logged water for the month (using water_entries - same as PDF export)
    water_records = await db.water_entries.find({
        "user_id": user_id,
        "date": {"$gte": start_date, "$lte": end_date}
    }).to_list(length=31)
    
    logged_water_total_ml = sum(r.get("amount_ml", 0) for r in water_records)
    days_with_water_logged = len([r for r in water_records if r.get("amount_ml", 0) > 0])
    
    # Estimate water from food using heuristics
    estimated_food_water_ml = compute_estimated_food_water_ml(diary_entries)
    
    # Calculate total hydration
    total_hydration_ml = logged_water_total_ml + estimated_food_water_ml
    
    # Calculate daily averages
    avg_logged_water_ml = round(logged_water_total_ml / days_with_water_logged) if days_with_water_logged > 0 else 0
    avg_total_hydration_ml = round(total_hydration_ml / days_logged) if days_logged > 0 else 0
    
    hydration = {
        "logged_water_total_ml": logged_water_total_ml,
        "estimated_food_water_ml": estimated_food_water_ml,
        "total_hydration_ml": total_hydration_ml,
        "avg_logged_water_ml": avg_logged_water_ml,
        "avg_total_hydration_ml": avg_total_hydration_ml,
        "days_with_water_logged": days_with_water_logged
    }
    
    snapshot = {
        "snapshot_id": str(uuid.uuid4()),
        "user_id": user_id,
        "month": month_str,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "overview": overview,
        "consistency": consistency,
        "weight_progress": weight_progress,
        "macro_balance": macro_balance,
        "micro_summary": micro_summary,
        "patterns": patterns,
        "recommendations": recommendations,
        "bmi": bmi,
        "body_fat": body_fat,
        "daily_notes": notes,
        "hydration": hydration
    }
    
    return snapshot


@app.get("/api/reports/monthly")
async def get_monthly_report(month: str, current_user: dict = Depends(get_current_user)):
    """
    Get monthly report for a specific month (YYYY-MM format).
    Returns stored snapshot if exists, otherwise generates and stores it.
    Pro feature only.
    """
    # Check Pro status
    is_pro = await check_pro_status(current_user["user_id"])
    if not is_pro:
        raise HTTPException(status_code=403, detail="Monthly Reports is a Pro feature. Please upgrade to access.")
    
    # Validate month format
    try:
        year, m = map(int, month.split("-"))
        if m < 1 or m > 12:
            raise ValueError()
        if year < 2020 or year > datetime.now(timezone.utc).year + 1:
            raise ValueError()
    except:
        raise HTTPException(status_code=400, detail="Invalid month format. Use YYYY-MM.")
    
    # Check for existing snapshot (permanent storage)
    existing = await db.monthly_report_snapshots.find_one({
        "user_id": current_user["user_id"],
        "month": month
    }, {"_id": 0})
    
    if existing:
        return existing
    
    # Generate new snapshot
    snapshot = await generate_monthly_report_snapshot(current_user["user_id"], month)
    
    # Store permanently
    await db.monthly_report_snapshots.insert_one(snapshot)
    
    # Remove _id before returning
    snapshot.pop("_id", None)
    return snapshot


@app.get("/api/reports/monthly/history")
async def get_monthly_report_history(current_user: dict = Depends(get_current_user)):
    """
    Get list of generated monthly report snapshots.
    Pro feature only.
    Returns:
    - generated: list of already generated snapshots
    - available: list of all months (last 12 or from first entry) with has_data flag
    """
    is_pro = await check_pro_status(current_user["user_id"])
    if not is_pro:
        raise HTTPException(status_code=403, detail="Monthly Reports is a Pro feature. Please upgrade to access.")
    
    # Get all snapshots for this user
    snapshots = await db.monthly_report_snapshots.find(
        {"user_id": current_user["user_id"]},
        {"_id": 0, "month": 1, "generated_at": 1, "overview.days_logged": 1, "overview.month_label": 1}
    ).sort("month", -1).to_list(length=100)
    
    # Get months with diary data
    pipeline = [
        {"$match": {"user_id": current_user["user_id"]}},
        {"$project": {"year_month": {"$substr": ["$date", 0, 7]}}},
        {"$group": {"_id": "$year_month"}},
        {"$sort": {"_id": -1}}
    ]
    diary_months_result = await db.diary_entries.aggregate(pipeline).to_list(length=100)
    months_with_data = {item["_id"] for item in diary_months_result if item["_id"]}
    
    # Find earliest month with data
    earliest_month = None
    if months_with_data:
        earliest_month = min(months_with_data)
    
    # Generate list of all months from earliest data OR last 12 months
    now = datetime.now(timezone.utc)
    current_month = now.strftime("%Y-%m")
    
    # Calculate start month (earlier of: 12 months ago OR first data month)
    twelve_months_ago = (now - timedelta(days=365)).replace(day=1)
    twelve_months_ago_str = twelve_months_ago.strftime("%Y-%m")
    
    if earliest_month:
        start_month_str = min(earliest_month, twelve_months_ago_str)
    else:
        start_month_str = twelve_months_ago_str
    
    # Generate all months from start to current
    start_year, start_m = map(int, start_month_str.split("-"))
    end_year, end_m = map(int, current_month.split("-"))
    
    generated_months = {s["month"] for s in snapshots}
    available_months = []
    
    year, month = end_year, end_m
    while (year, month) >= (start_year, start_m):
        ym = f"{year}-{month:02d}"
        label = datetime(year, month, 1).strftime("%B %Y")
        has_data = ym in months_with_data
        
        available_months.append({
            "month": ym,
            "label": label,
            "generated": ym in generated_months,
            "has_data": has_data,
            "disabled": not has_data  # Disable if no data
        })
        
        # Move to previous month
        month -= 1
        if month == 0:
            month = 12
            year -= 1
    
    return {
        "generated": snapshots,
        "available": available_months
    }


# ==================== WEEKLY REPORTS (Pro Feature) ====================
# Snapshot-based weekly reports with 6 sections:
# Overview, Consistency, Calories vs Target, Macro Balance, Weight Change, Actionable Recommendations

def get_week_bounds(date_str: str) -> tuple:
    """Get Monday-Sunday bounds for a week containing the given date."""
    dt = datetime.strptime(date_str, "%Y-%m-%d")
    # Monday is 0, Sunday is 6
    days_since_monday = dt.weekday()
    monday = dt - timedelta(days=days_since_monday)
    sunday = monday + timedelta(days=6)
    return monday.strftime("%Y-%m-%d"), sunday.strftime("%Y-%m-%d")


def get_week_label(week_start: str) -> str:
    """Generate a human-readable label for a week."""
    start_dt = datetime.strptime(week_start, "%Y-%m-%d")
    end_dt = start_dt + timedelta(days=6)
    
    if start_dt.month == end_dt.month:
        return f"{start_dt.strftime('%b %d')} - {end_dt.strftime('%d, %Y')}"
    elif start_dt.year == end_dt.year:
        return f"{start_dt.strftime('%b %d')} - {end_dt.strftime('%b %d, %Y')}"
    else:
        return f"{start_dt.strftime('%b %d, %Y')} - {end_dt.strftime('%b %d, %Y')}"


async def generate_weekly_report_snapshot(user_id: str, week_start: str) -> dict:
    """
    Generate a complete weekly report snapshot.
    week_start format: YYYY-MM-DD (must be a Monday)
    """
    start_dt = datetime.strptime(week_start, "%Y-%m-%d")
    end_dt = start_dt + timedelta(days=6)
    week_end = end_dt.strftime("%Y-%m-%d")
    week_label = get_week_label(week_start)
    
    # Fetch user profile
    user = await db.users.find_one({"user_id": user_id})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    
    profile = user.get("profile", {})
    
    # User targets
    calorie_target = user.get("daily_calorie_target", 2000)
    protein_target = user.get("daily_protein_target", 150)
    carb_target = user.get("daily_carb_target", 250)
    fat_target = user.get("daily_fat_target", 65)
    fiber_target = profile.get("daily_fiber_target") or 30
    goal = user.get("goal", "maintain")
    
    # Fetch diary entries for the week
    diary_entries = await db.diary_entries.find({
        "user_id": user_id,
        "date": {"$gte": week_start, "$lte": week_end}
    }, {"_id": 0}).to_list(length=1000)
    
    # Fetch weight entries for the week
    weight_entries = await db.weight_entries.find({
        "user_id": user_id,
        "date": {"$gte": week_start, "$lte": week_end}
    }, {"_id": 0}).sort("date", 1).to_list(length=20)
    
    # Aggregate daily data
    daily_data = {}
    for entry in diary_entries:
        date = entry.get("date")
        if date not in daily_data:
            daily_data[date] = {"calories": 0, "protein": 0, "carbs": 0, "fats": 0, "fiber": 0, "entries": 0}
        daily_data[date]["calories"] += entry.get("calories", 0)
        daily_data[date]["protein"] += entry.get("protein", 0)
        daily_data[date]["carbs"] += entry.get("carbs", 0)
        daily_data[date]["fats"] += entry.get("fats", 0)
        daily_data[date]["fiber"] += entry.get("fiber", 0) or 0
        daily_data[date]["entries"] += 1
    
    days_logged = len(daily_data)
    total_entries = len(diary_entries)
    
    # ========== SECTION 1: OVERVIEW ==========
    if days_logged > 0:
        avg_calories = round(sum(d["calories"] for d in daily_data.values()) / days_logged)
        avg_protein = round(sum(d["protein"] for d in daily_data.values()) / days_logged, 1)
        avg_carbs = round(sum(d["carbs"] for d in daily_data.values()) / days_logged, 1)
        avg_fats = round(sum(d["fats"] for d in daily_data.values()) / days_logged, 1)
        avg_fiber = round(sum(d["fiber"] for d in daily_data.values()) / days_logged, 1)
    else:
        avg_calories = avg_protein = avg_carbs = avg_fats = avg_fiber = 0
    
    overview = {
        "week_label": week_label,
        "week_start": week_start,
        "week_end": week_end,
        "days_logged": days_logged,
        "total_entries": total_entries,
        "avg_daily_calories": avg_calories,
        "avg_protein": avg_protein,
        "avg_carbs": avg_carbs,
        "avg_fats": avg_fats
    }
    
    # ========== SECTION 2: CONSISTENCY ==========
    sorted_dates = sorted(daily_data.keys())
    
    # Calculate streak within the week
    longest_streak = 0
    temp_streak = 0
    for i, date in enumerate(sorted_dates):
        if i == 0:
            temp_streak = 1
        else:
            prev = datetime.strptime(sorted_dates[i-1], "%Y-%m-%d")
            curr = datetime.strptime(date, "%Y-%m-%d")
            if (curr - prev).days == 1:
                temp_streak += 1
            else:
                temp_streak = 1
        longest_streak = max(longest_streak, temp_streak)
    
    consistency = {
        "days_logged": days_logged,
        "days_in_week": 7,
        "logging_rate_pct": round((days_logged / 7) * 100, 1),
        "longest_streak": longest_streak,
        "insight": ""
    }
    
    if days_logged == 7:
        consistency["insight"] = "Perfect week! You logged every day."
    elif days_logged >= 5:
        consistency["insight"] = f"Great consistency with {days_logged} days logged."
    elif days_logged >= 3:
        consistency["insight"] = f"Good start with {days_logged} days. Aim for more next week."
    elif days_logged > 0:
        consistency["insight"] = f"Only {days_logged} days logged. Try to be more consistent."
    else:
        consistency["insight"] = "No days logged this week."
    
    # ========== SECTION 3: CALORIES VS TARGET ==========
    days_on_target = 0
    days_over = 0
    days_under = 0
    tolerance = 0.1  # 10%
    
    for data in daily_data.values():
        cal = data["calories"]
        lower = calorie_target * (1 - tolerance)
        upper = calorie_target * (1 + tolerance)
        
        if lower <= cal <= upper:
            days_on_target += 1
        elif cal > upper:
            days_over += 1
        else:
            days_under += 1
    
    calorie_diff = avg_calories - calorie_target if days_logged > 0 else 0
    
    calories_vs_target = {
        "avg_calories": avg_calories,
        "calorie_target": calorie_target,
        "calorie_diff": calorie_diff,
        "days_on_target": days_on_target,
        "days_over": days_over,
        "days_under": days_under,
        "insight": ""
    }
    
    if days_logged == 0:
        calories_vs_target["insight"] = "No data to analyze."
    elif abs(calorie_diff) <= calorie_target * 0.05:
        calories_vs_target["insight"] = "You're right on target this week!"
    elif calorie_diff > 0:
        calories_vs_target["insight"] = f"Averaged {abs(calorie_diff)} cal/day over target."
    else:
        calories_vs_target["insight"] = f"Averaged {abs(calorie_diff)} cal/day under target."
    
    # ========== SECTION 4: MACRO BALANCE ==========
    protein_pct = round((avg_protein * 4 / avg_calories) * 100, 1) if avg_calories > 0 else 0
    carbs_pct = round((avg_carbs * 4 / avg_calories) * 100, 1) if avg_calories > 0 else 0
    fats_pct = round((avg_fats * 9 / avg_calories) * 100, 1) if avg_calories > 0 else 0
    
    protein_below_target = avg_protein < protein_target * 0.8 if days_logged > 0 else False
    
    macro_balance = {
        "avg_protein": avg_protein,
        "avg_carbs": avg_carbs,
        "avg_fats": avg_fats,
        "avg_fiber_g": avg_fiber,
        "protein_target": protein_target,
        "carbs_target": carb_target,
        "fats_target": fat_target,
        "fiber_target_g": fiber_target,
        "protein_pct": protein_pct,
        "carbs_pct": carbs_pct,
        "fats_pct": fats_pct,
        "protein_below_target": protein_below_target,
        "insight": ""
    }
    
    if days_logged == 0:
        macro_balance["insight"] = "No data to analyze."
    elif protein_below_target:
        macro_balance["insight"] = f"Protein low at {avg_protein}g/day (target: {protein_target}g)."
    elif avg_protein >= protein_target:
        macro_balance["insight"] = "Protein intake on track!"
    else:
        macro_balance["insight"] = "Macros are balanced."
    
    # ========== SECTION 5: WEIGHT CHANGE ==========
    # Filter outliers (>±2kg from median within the week)
    valid_weight_entries = weight_entries.copy()
    if len(weight_entries) >= 2:
        weights = [e["weight_kg"] for e in weight_entries]
        median_weight = sorted(weights)[len(weights) // 2]
        valid_weight_entries = [e for e in weight_entries if abs(e["weight_kg"] - median_weight) <= 2.0]
    
    weight_start_val = valid_weight_entries[0]["weight_kg"] if valid_weight_entries else None
    weight_end_val = valid_weight_entries[-1]["weight_kg"] if valid_weight_entries else None
    
    weight_change_val = None
    if weight_start_val and weight_end_val:
        raw_change = round(weight_end_val - weight_start_val, 2)
        # Cap at ±2kg for weekly (realistic max)
        if abs(raw_change) <= 2.0:
            weight_change_val = raw_change
        else:
            weight_change_val = round(2.0 if raw_change > 0 else -2.0, 2)
    
    weight_change = {
        "start_weight": weight_start_val,
        "end_weight": weight_end_val,
        "change": weight_change_val,
        "entries_count": len(valid_weight_entries),
        "insight": ""
    }
    
    if weight_change_val is not None:
        if abs(weight_change_val) < 0.2:
            weight_change["insight"] = "Weight stable this week."
        elif weight_change_val > 0:
            weight_change["insight"] = f"Weight up {weight_change_val} kg."
        else:
            weight_change["insight"] = f"Weight down {abs(weight_change_val)} kg."
    elif valid_weight_entries:
        weight_change["insight"] = "Only one weigh-in recorded."
    else:
        weight_change["insight"] = "No weight data this week."
    
    # ========== SECTION 6: ACTIONABLE RECOMMENDATIONS ==========
    recommendations = []
    
    if days_logged == 0:
        recommendations.append("Start logging meals to get personalized insights.")
    else:
        # Consistency recommendations
        if days_logged < 5:
            recommendations.append(f"Log more consistently. You tracked {days_logged}/7 days.")
        
        # Calorie recommendations
        if calorie_diff > 200:
            recommendations.append(f"Reduce intake by ~{min(300, int(calorie_diff))} cal/day to stay on target.")
        elif calorie_diff < -200 and goal == "gain":
            recommendations.append(f"Increase intake by ~{min(300, abs(int(calorie_diff)))} cal/day for your goal.")
        
        # Protein recommendations
        if protein_below_target:
            recommendations.append(f"Boost protein to {protein_target}g/day. Currently at {avg_protein}g.")
        
        # Weight recommendations
        if weight_change_val is not None:
            if goal == "lose" and weight_change_val > 0.5:
                recommendations.append("Weight trending up. Review portion sizes.")
            elif goal == "gain" and weight_change_val < -0.5:
                recommendations.append("Weight trending down. Consider more calorie-dense foods.")
        
        # Positive reinforcement
        if days_logged >= 6 and abs(calorie_diff) <= 100:
            recommendations.append("Great week! Keep up the consistency.")
        
        # Limit to 5 max
        recommendations = recommendations[:5]
        
        if not recommendations:
            recommendations.append("You're on track. Maintain your current habits.")
    
    # ========== SECTION 7: MICRONUTRIENT AVERAGES ==========
    # Aggregate micronutrients from diary entries (only from days with micro data)
    micro_totals = {
        "sodium": 0, "potassium": 0, "calcium": 0, "iron": 0,
        "magnesium": 0, "vitamin_c": 0, "vitamin_d": 0, "vitamin_b12": 0
    }
    days_with_micro_data = 0
    micro_data_by_date = {}
    
    for entry in diary_entries:
        date = entry.get("date")
        micros = entry.get("micronutrients", {})
        has_any_micro = entry.get("has_micro_data", False) or any(
            micros.get(k) is not None and micros.get(k) > 0 
            for k in micro_totals.keys()
        )
        
        if has_any_micro:
            if date not in micro_data_by_date:
                micro_data_by_date[date] = {k: 0 for k in micro_totals}
            
            for key in micro_totals:
                val = micros.get(key)
                if val is not None:
                    micro_data_by_date[date][key] += val
    
    days_with_micro_data = len(micro_data_by_date)
    
    # Sum up all days
    for date_data in micro_data_by_date.values():
        for key in micro_totals:
            micro_totals[key] += date_data[key]
    
    # Calculate daily averages (only from days with data)
    micronutrient_averages = {
        "sodium": round(micro_totals["sodium"] / days_with_micro_data, 1) if days_with_micro_data > 0 else None,
        "potassium": round(micro_totals["potassium"] / days_with_micro_data, 1) if days_with_micro_data > 0 else None,
        "calcium": round(micro_totals["calcium"] / days_with_micro_data, 1) if days_with_micro_data > 0 else None,
        "iron": round(micro_totals["iron"] / days_with_micro_data, 2) if days_with_micro_data > 0 else None,
        "magnesium": round(micro_totals["magnesium"] / days_with_micro_data, 1) if days_with_micro_data > 0 else None,
        "vitamin_c": round(micro_totals["vitamin_c"] / days_with_micro_data, 1) if days_with_micro_data > 0 else None,
        "vitamin_d": round(micro_totals["vitamin_d"] / days_with_micro_data, 2) if days_with_micro_data > 0 else None,
        "vitamin_b12": round(micro_totals["vitamin_b12"] / days_with_micro_data, 2) if days_with_micro_data > 0 else None,
        "days_with_data": days_with_micro_data
    }
    
    # ========== BUILD SNAPSHOT ==========
    
    # Calculate BMI using latest week weight and profile height
    height_cm = profile.get("height") if profile else None
    bmi = None
    latest_weight_kg = weight_end_val if weight_end_val else None
    if latest_weight_kg and height_cm:
        bmi = calculate_bmi(latest_weight_kg, height_cm)
    
    # Get body fat data (if exists)
    body_fat = None
    body_fat_percent = profile.get("body_fat_percent")
    if body_fat_percent:
        body_fat = {
            "value_percent": body_fat_percent,
            "source": profile.get("body_fat_source"),
            "measured_at": profile.get("body_fat_measured_at")
        }
    
    # Get daily notes for the week
    notes = await db.daily_notes.find(
        {
            "user_id": user_id,
            "date": {"$gte": week_start, "$lte": week_end}
        },
        {"_id": 0, "user_id": 0}
    ).sort("date", 1).to_list(length=7)
    
    # ========== HYDRATION DATA (Professional feature) ==========
    # Get logged water for the week (using water_entries - same as PDF export)
    water_records = await db.water_entries.find({
        "user_id": user_id,
        "date": {"$gte": week_start, "$lte": week_end}
    }).to_list(length=7)
    
    logged_water_total_ml = sum(r.get("amount_ml", 0) for r in water_records)
    days_with_water_logged = len([r for r in water_records if r.get("amount_ml", 0) > 0])
    
    # Estimate water from food using heuristics
    estimated_food_water_ml = compute_estimated_food_water_ml(diary_entries)
    
    # Calculate total hydration
    total_hydration_ml = logged_water_total_ml + estimated_food_water_ml
    
    # Calculate daily averages
    avg_logged_water_ml = round(logged_water_total_ml / days_with_water_logged) if days_with_water_logged > 0 else 0
    avg_total_hydration_ml = round(total_hydration_ml / days_logged) if days_logged > 0 else 0
    
    hydration = {
        "logged_water_total_ml": logged_water_total_ml,
        "estimated_food_water_ml": estimated_food_water_ml,
        "total_hydration_ml": total_hydration_ml,
        "avg_logged_water_ml": avg_logged_water_ml,
        "avg_total_hydration_ml": avg_total_hydration_ml,
        "days_with_water_logged": days_with_water_logged
    }
    
    snapshot = {
        "snapshot_id": str(uuid.uuid4()),
        "user_id": user_id,
        "week_start": week_start,
        "week_end": week_end,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "overview": overview,
        "consistency": consistency,
        "calories_vs_target": calories_vs_target,
        "macro_balance": macro_balance,
        "weight_change": weight_change,
        "recommendations": recommendations,
        "bmi": bmi,
        "body_fat": body_fat,
        "daily_notes": notes,
        "micronutrient_averages": micronutrient_averages,
        "hydration": hydration
    }
    
    return snapshot


@app.get("/api/reports/weekly")
async def get_weekly_report(weekStart: str, current_user: dict = Depends(get_current_user)):
    """
    Get weekly report for a specific week (weekStart in YYYY-MM-DD format, must be Monday).
    Returns stored snapshot if exists, otherwise generates and stores it.
    Pro feature only.
    
    NOTE: micronutrient_averages are ALWAYS computed fresh from diary entries
    to ensure consistency with the Weekly summary view.
    """
    is_pro = await check_pro_status(current_user["user_id"])
    if not is_pro:
        raise HTTPException(status_code=403, detail="Weekly Reports is a Pro feature. Please upgrade to access.")
    
    user_id = current_user["user_id"]
    
    # Validate date format
    try:
        start_dt = datetime.strptime(weekStart, "%Y-%m-%d")
        if start_dt.weekday() != 0:  # Must be Monday
            raise HTTPException(status_code=400, detail="weekStart must be a Monday (YYYY-MM-DD).")
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid date format. Use YYYY-MM-DD.")
    
    week_end = (start_dt + timedelta(days=6)).strftime("%Y-%m-%d")
    
    # Check for existing snapshot
    existing = await db.weekly_report_snapshots.find_one({
        "user_id": user_id,
        "week_start": weekStart
    }, {"_id": 0})
    
    if existing:
        # ALWAYS compute fresh micronutrient_averages from diary entries
        # This ensures Weekly Reports match Weekly Summary exactly
        micronutrient_averages = await compute_weekly_micronutrients(user_id, weekStart, week_end)
        existing["micronutrient_averages"] = micronutrient_averages
        return existing
    
    # Generate new snapshot
    snapshot = await generate_weekly_report_snapshot(user_id, weekStart)
    
    # Store permanently
    await db.weekly_report_snapshots.insert_one(snapshot)
    snapshot.pop("_id", None)
    
    return snapshot


async def compute_weekly_micronutrients(user_id: str, week_start: str, week_end: str) -> dict:
    """
    Compute weekly micronutrient averages from diary entries.
    This is the SINGLE source of truth used by both Weekly Summary and Weekly Reports.
    """
    # Get all entries for the week
    entries = await db.diary_entries.find({
        "user_id": user_id,
        "date": {"$gte": week_start, "$lte": week_end}
    }).to_list(length=1000)
    
    # Initialize daily tracking
    micro_keys = ["sodium", "potassium", "calcium", "iron", "magnesium", "vitamin_c", "vitamin_d", "vitamin_b12"]
    daily_micro_totals = {}  # date -> {micro_key: total}
    
    for entry in entries:
        day = entry.get("date")
        if not day:
            continue
            
        if day not in daily_micro_totals:
            daily_micro_totals[day] = {k: 0 for k in micro_keys}
            daily_micro_totals[day]["has_data"] = False
        
        # Check BOTH top-level AND nested 'micronutrients' object
        nested_micros = entry.get("micronutrients", {}) or {}
        
        for key in micro_keys:
            val = entry.get(key) or nested_micros.get(key) or 0
            if val > 0:
                daily_micro_totals[day][key] += val
                daily_micro_totals[day]["has_data"] = True
    
    # Count days with micronutrient data
    days_with_data = sum(1 for d in daily_micro_totals.values() if d.get("has_data"))
    
    if days_with_data == 0:
        return {
            "sodium": None, "potassium": None, "calcium": None, "iron": None,
            "magnesium": None, "vitamin_c": None, "vitamin_d": None, "vitamin_b12": None,
            "days_with_data": 0
        }
    
    # Calculate totals from days with data
    totals = {k: 0 for k in micro_keys}
    for day_data in daily_micro_totals.values():
        if day_data.get("has_data"):
            for key in micro_keys:
                totals[key] += day_data[key]
    
    # Calculate daily averages
    return {
        "sodium": round(totals["sodium"] / days_with_data, 1),
        "potassium": round(totals["potassium"] / days_with_data, 1),
        "calcium": round(totals["calcium"] / days_with_data, 1),
        "iron": round(totals["iron"] / days_with_data, 2),
        "magnesium": round(totals["magnesium"] / days_with_data, 1),
        "vitamin_c": round(totals["vitamin_c"] / days_with_data, 1),
        "vitamin_d": round(totals["vitamin_d"] / days_with_data, 2),
        "vitamin_b12": round(totals["vitamin_b12"] / days_with_data, 2),
        "days_with_data": days_with_data
    }


async def compute_monthly_micronutrients(user_id: str, month: str) -> dict:
    """
    Compute monthly micronutrient averages from diary entries.
    Same logic as Monthly view. month format: YYYY-MM
    """
    # Get all entries for the month
    entries = await db.diary_entries.find({
        "user_id": user_id,
        "date": {"$regex": f"^{month}"}
    }).to_list(length=5000)
    
    micro_keys = ["sodium", "potassium", "calcium", "iron", "magnesium", "vitamin_c", "vitamin_d", "vitamin_b12"]
    daily_micro_totals = {}
    
    for entry in entries:
        day = entry.get("date")
        if not day:
            continue
            
        if day not in daily_micro_totals:
            daily_micro_totals[day] = {k: 0 for k in micro_keys}
            daily_micro_totals[day]["has_data"] = False
        
        nested_micros = entry.get("micronutrients", {}) or {}
        
        for key in micro_keys:
            val = entry.get(key) or nested_micros.get(key) or 0
            if val > 0:
                daily_micro_totals[day][key] += val
                daily_micro_totals[day]["has_data"] = True
    
    days_with_data = sum(1 for d in daily_micro_totals.values() if d.get("has_data"))
    
    if days_with_data == 0:
        return {
            "sodium": None, "potassium": None, "calcium": None, "iron": None,
            "magnesium": None, "vitamin_c": None, "vitamin_d": None, "vitamin_b12": None,
            "days_with_data": 0
        }
    
    totals = {k: 0 for k in micro_keys}
    for day_data in daily_micro_totals.values():
        if day_data.get("has_data"):
            for key in micro_keys:
                totals[key] += day_data[key]
    
    return {
        "sodium": round(totals["sodium"] / days_with_data, 1),
        "potassium": round(totals["potassium"] / days_with_data, 1),
        "calcium": round(totals["calcium"] / days_with_data, 1),
        "iron": round(totals["iron"] / days_with_data, 2),
        "magnesium": round(totals["magnesium"] / days_with_data, 1),
        "vitamin_c": round(totals["vitamin_c"] / days_with_data, 1),
        "vitamin_d": round(totals["vitamin_d"] / days_with_data, 2),
        "vitamin_b12": round(totals["vitamin_b12"] / days_with_data, 2),
        "days_with_data": days_with_data
    }


async def compute_yearly_micronutrients(user_id: str, year: int) -> dict:
    """
    Compute yearly micronutrient averages from diary entries.
    Same logic as Yearly view.
    """
    year_str = str(year)
    entries = await db.diary_entries.find({
        "user_id": user_id,
        "date": {"$regex": f"^{year_str}"}
    }).to_list(length=50000)
    
    micro_keys = ["sodium", "potassium", "calcium", "iron", "magnesium", "vitamin_c", "vitamin_d", "vitamin_b12"]
    daily_micro_totals = {}
    
    for entry in entries:
        day = entry.get("date")
        if not day:
            continue
            
        if day not in daily_micro_totals:
            daily_micro_totals[day] = {k: 0 for k in micro_keys}
            daily_micro_totals[day]["has_data"] = False
        
        nested_micros = entry.get("micronutrients", {}) or {}
        
        for key in micro_keys:
            val = entry.get(key) or nested_micros.get(key) or 0
            if val > 0:
                daily_micro_totals[day][key] += val
                daily_micro_totals[day]["has_data"] = True
    
    days_with_data = sum(1 for d in daily_micro_totals.values() if d.get("has_data"))
    
    if days_with_data == 0:
        return {
            "sodium": None, "potassium": None, "calcium": None, "iron": None,
            "magnesium": None, "vitamin_c": None, "vitamin_d": None, "vitamin_b12": None,
            "days_with_data": 0
        }
    
    totals = {k: 0 for k in micro_keys}
    for day_data in daily_micro_totals.values():
        if day_data.get("has_data"):
            for key in micro_keys:
                totals[key] += day_data[key]
    
    return {
        "sodium": round(totals["sodium"] / days_with_data, 1),
        "potassium": round(totals["potassium"] / days_with_data, 1),
        "calcium": round(totals["calcium"] / days_with_data, 1),
        "iron": round(totals["iron"] / days_with_data, 2),
        "magnesium": round(totals["magnesium"] / days_with_data, 1),
        "vitamin_c": round(totals["vitamin_c"] / days_with_data, 1),
        "vitamin_d": round(totals["vitamin_d"] / days_with_data, 2),
        "vitamin_b12": round(totals["vitamin_b12"] / days_with_data, 2),
        "days_with_data": days_with_data
    }


@app.get("/api/reports/weekly/history")
async def get_weekly_report_history(current_user: dict = Depends(get_current_user)):
    """
    Get list of generated weekly reports and available weeks.
    Pro feature only.
    
    Returns weeks that either:
    1. Have been generated (from snapshots)
    2. Have diary data (from diary_entries)
    3. Are in the last 12 weeks (for navigation)
    """
    is_pro = await check_pro_status(current_user["user_id"])
    if not is_pro:
        raise HTTPException(status_code=403, detail="Weekly Reports is a Pro feature. Please upgrade to access.")
    
    # Get all weekly snapshots for this user
    snapshots = await db.weekly_report_snapshots.find(
        {"user_id": current_user["user_id"]},
        {"_id": 0, "week_start": 1, "week_end": 1, "generated_at": 1, "overview.days_logged": 1, "overview.week_label": 1}
    ).sort("week_start", -1).to_list(length=100)
    
    # Get weeks with diary data by checking actual diary entries
    pipeline = [
        {"$match": {"user_id": current_user["user_id"]}},
        {"$project": {"date": 1}},
        {"$group": {"_id": "$date"}},
        {"$sort": {"_id": -1}}
    ]
    diary_dates_result = await db.diary_entries.aggregate(pipeline).to_list(length=1000)
    dates_with_data = {item["_id"] for item in diary_dates_result if item["_id"]}
    
    # Group dates into weeks (Monday-Sunday) and count days per week
    weeks_with_data = {}  # week_start -> count of logged days
    for date_str in dates_with_data:
        week_start, _ = get_week_bounds(date_str)
        weeks_with_data[week_start] = weeks_with_data.get(week_start, 0) + 1
    
    # Build set of all weeks to include
    now = datetime.now(timezone.utc)
    current_monday, _ = get_week_bounds(now.strftime("%Y-%m-%d"))
    
    generated_weeks = {s["week_start"] for s in snapshots}
    
    # Collect all week_starts: last 12 weeks + any week with data + any generated week
    all_week_starts = set()
    
    # Add last 12 weeks
    monday = datetime.strptime(current_monday, "%Y-%m-%d")
    for i in range(12):
        all_week_starts.add(monday.strftime("%Y-%m-%d"))
        monday -= timedelta(days=7)
    
    # Add all weeks with diary data
    all_week_starts.update(weeks_with_data.keys())
    
    # Add all generated weeks
    all_week_starts.update(generated_weeks)
    
    # Build available_weeks list sorted by date descending
    available_weeks = []
    for week_start in sorted(all_week_starts, reverse=True):
        week_end = (datetime.strptime(week_start, "%Y-%m-%d") + timedelta(days=6)).strftime("%Y-%m-%d")
        has_data = week_start in weeks_with_data
        days_logged = weeks_with_data.get(week_start, 0)
        
        available_weeks.append({
            "week_start": week_start,
            "week_end": week_end,
            "label": get_week_label(week_start),
            "generated": week_start in generated_weeks,
            "has_data": has_data,
            "days_logged": days_logged,
            "disabled": not has_data
        })
    
    return {
        "generated": snapshots,
        "available": available_weeks
    }


# ==================== YEARLY REPORTS (Pro Feature) ====================
# Aggregated from MonthlyReportSnapshots ONLY - never from raw data
# 6 sections: Overview, Consistency, Weight Trend, Macro Balance, Patterns, Recommendations

async def generate_yearly_report_snapshot(user_id: str, year: int) -> dict:
    """
    Generate yearly report by aggregating from existing MonthlyReportSnapshots.
    CRITICAL: Never recalculate from raw food/weight logs.
    """
    # Fetch all monthly snapshots for this year
    monthly_snapshots = await db.monthly_report_snapshots.find({
        "user_id": user_id,
        "month": {"$regex": f"^{year}-"}
    }, {"_id": 0}).sort("month", 1).to_list(length=12)
    
    source_months = [s["month"] for s in monthly_snapshots]
    months_count = len(monthly_snapshots)
    
    # Require at least 2 months of data
    if months_count < 2:
        return {
            "snapshot_id": str(uuid.uuid4()),
            "user_id": user_id,
            "year": year,
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "insufficient_data": True,
            "months_available": months_count,
            "source_months": source_months,
            "message": f"Not enough data. Only {months_count} month(s) available. At least 2 months of monthly reports are required."
        }
    
    # ========== SECTION 1: OVERVIEW ==========
    # Aggregate from monthly overviews
    total_calories = 0
    goal_counts = {}
    
    for snap in monthly_snapshots:
        overview = snap.get("overview", {})
        avg_cal = overview.get("avg_daily_calories", 0)
        total_calories += avg_cal
        
        # Count goals
        targets = snap.get("targets", {}) or snap.get("weight_progress", {})
        goal = targets.get("goal", "maintain")
        goal_counts[goal] = goal_counts.get(goal, 0) + 1
    
    yearly_avg_calories = round(total_calories / months_count) if months_count > 0 else 0
    primary_goal = max(goal_counts, key=goal_counts.get) if goal_counts else "maintain"
    
    overview = {
        "year": year,
        "months_included": months_count,
        "source_months": source_months,
        "avg_daily_calories": yearly_avg_calories,
        "primary_goal": primary_goal
    }
    
    # ========== SECTION 2: CONSISTENCY ==========
    logging_rates = []
    best_month = None
    best_rate = 0
    worst_month = None
    worst_rate = 100
    
    for snap in monthly_snapshots:
        month = snap.get("month")
        cons = snap.get("consistency", {})
        rate = cons.get("logging_rate_pct", 0)
        logging_rates.append(rate)
        
        if rate > best_rate:
            best_rate = rate
            best_month = month
        if rate < worst_rate:
            worst_rate = rate
            worst_month = month
    
    avg_logging_rate = round(sum(logging_rates) / len(logging_rates), 1) if logging_rates else 0
    
    # Format month labels
    def month_label(m):
        if not m:
            return "N/A"
        try:
            y, mo = m.split("-")
            return datetime(int(y), int(mo), 1).strftime("%B")
        except:
            return m
    
    consistency = {
        "avg_logging_rate_pct": avg_logging_rate,
        "best_month": month_label(best_month),
        "best_month_rate": best_rate,
        "worst_month": month_label(worst_month),
        "worst_month_rate": worst_rate,
        "months_tracked": months_count
    }
    
    # ========== SECTION 3: WEIGHT TREND ==========
    # Get weight from first and last month snapshots
    first_snap = monthly_snapshots[0]
    last_snap = monthly_snapshots[-1]
    
    first_weight = first_snap.get("weight_progress", {}).get("start_weight_kg")
    last_weight = last_snap.get("weight_progress", {}).get("end_weight_kg")
    
    weight_change = None
    trend_label = "Stable"
    
    if first_weight and last_weight:
        weight_change = round(last_weight - first_weight, 1)
        if weight_change > 1:
            trend_label = "Up"
        elif weight_change < -1:
            trend_label = "Down"
        else:
            trend_label = "Stable"
    
    weight_trend = {
        "start_weight_kg": first_weight,
        "end_weight_kg": last_weight,
        "net_change_kg": weight_change,
        "trend": trend_label,
        "first_month": month_label(first_snap.get("month")),
        "last_month": month_label(last_snap.get("month"))
    }
    
    # ========== SECTION 4: MACRO BALANCE ==========
    total_protein = 0
    total_carbs = 0
    total_fats = 0
    total_fiber = 0
    protein_targets = []
    
    for snap in monthly_snapshots:
        macro = snap.get("macro_balance", {})
        total_protein += macro.get("avg_protein_g", macro.get("avg_protein", 0))
        total_carbs += macro.get("avg_carbs_g", macro.get("avg_carbs", 0))
        total_fats += macro.get("avg_fats_g", macro.get("avg_fats", 0))
        total_fiber += macro.get("avg_fiber_g", 0)
        
        protein_target = macro.get("protein_target_g", macro.get("protein_target", 150))
        avg_protein_snap = macro.get("avg_protein_g", macro.get("avg_protein", 0))
        if avg_protein_snap < protein_target * 0.8:
            protein_targets.append("low")
        else:
            protein_targets.append("ok")
    
    avg_protein = round(total_protein / months_count, 1) if months_count else 0
    avg_carbs = round(total_carbs / months_count, 1) if months_count else 0
    avg_fats = round(total_fats / months_count, 1) if months_count else 0
    avg_fiber = round(total_fiber / months_count, 1) if months_count else 0
    
    # Calculate percentages
    total_cal = (avg_protein * 4) + (avg_carbs * 4) + (avg_fats * 9)
    protein_pct = round((avg_protein * 4 / total_cal) * 100, 1) if total_cal else 0
    carbs_pct = round((avg_carbs * 4 / total_cal) * 100, 1) if total_cal else 0
    fats_pct = round((avg_fats * 9 / total_cal) * 100, 1) if total_cal else 0
    
    # Generate insights (1-2 max)
    macro_insights = []
    low_protein_months = protein_targets.count("low")
    if low_protein_months > months_count * 0.5:
        macro_insights.append(f"Protein below target in {low_protein_months} of {months_count} months.")
    if protein_pct >= 25:
        macro_insights.append("Good protein intake maintained throughout the year.")
    
    macro_balance = {
        "avg_protein_g": avg_protein,
        "avg_carbs_g": avg_carbs,
        "avg_fats_g": avg_fats,
        "avg_fiber_g": avg_fiber,
        "protein_pct": protein_pct,
        "carbs_pct": carbs_pct,
        "fats_pct": fats_pct,
        "insights": macro_insights[:2]
    }
    
    # ========== SECTION 5: PATTERN DETECTION (Deterministic) ==========
    patterns = []
    
    # Pattern 1: Protein consistently low
    if low_protein_months >= months_count * 0.6:
        patterns.append("Protein consistently low across most months.")
    
    # Pattern 2: Calorie inconsistency
    cal_values = [s.get("overview", {}).get("avg_daily_calories", 0) for s in monthly_snapshots]
    if cal_values:
        cal_mean = sum(cal_values) / len(cal_values)
        cal_variance = sum((x - cal_mean) ** 2 for x in cal_values) / len(cal_values)
        cal_cv = (cal_variance ** 0.5) / cal_mean * 100 if cal_mean else 0
        if cal_cv > 20:
            patterns.append("Calorie intake highly inconsistent month-to-month.")
    
    # Pattern 3: Logging dropped in specific quarters
    if months_count >= 6:
        q1_rates = [r for i, r in enumerate(logging_rates) if i < 3]
        q2_rates = [r for i, r in enumerate(logging_rates) if 3 <= i < 6]
        q3_rates = [r for i, r in enumerate(logging_rates) if 6 <= i < 9]
        q4_rates = [r for i, r in enumerate(logging_rates) if i >= 9]
        
        quarters = [("Q1", q1_rates), ("Q2", q2_rates), ("Q3", q3_rates), ("Q4", q4_rates)]
        for q_name, q_rates in quarters:
            if q_rates and sum(q_rates) / len(q_rates) < avg_logging_rate * 0.7:
                patterns.append(f"Logging dropped significantly in {q_name}.")
                break
    
    # Pattern 4: Weight trend vs goal mismatch
    if weight_change is not None:
        if primary_goal == "lose" and weight_change > 2:
            patterns.append("Goal was weight loss but weight increased overall.")
        elif primary_goal == "gain" and weight_change < -2:
            patterns.append("Goal was weight gain but weight decreased overall.")
    
    patterns = patterns[:3]  # Max 3 patterns
    
    if not patterns:
        patterns.append("No significant patterns detected. Consistent tracking throughout the year.")
    
    # ========== SECTION 6: ACTIONABLE RECOMMENDATIONS ==========
    recommendations = []
    
    # Based on patterns and data
    if "Protein consistently low" in str(patterns):
        recommendations.append("Prioritize protein-rich foods: eggs, chicken, fish, legumes, Greek yogurt.")
    
    if "Calorie intake highly inconsistent" in str(patterns):
        recommendations.append("Plan meals ahead to maintain consistent daily intake.")
    
    if "Logging dropped" in str(patterns):
        recommendations.append("Set daily reminders to maintain logging consistency year-round.")
    
    if weight_change is not None:
        if primary_goal == "lose" and weight_change > 0:
            recommendations.append("Review portion sizes and consider reducing daily calories by 200-300.")
        elif primary_goal == "gain" and weight_change < 0:
            recommendations.append("Increase calorie-dense foods and consider adding healthy snacks.")
    
    if avg_logging_rate < 70:
        recommendations.append("Aim for at least 5 days of logging per week for better insights.")
    
    if avg_logging_rate >= 80 and abs(weight_change or 0) < 2:
        recommendations.append("Great consistency! Continue your current habits.")
    
    recommendations = recommendations[:5]  # Max 5
    
    if not recommendations:
        recommendations.append("Maintain your current tracking habits for continued progress.")
    
    # ========== BUILD SNAPSHOT ==========
    # Calculate BMI using end weight and profile height
    user = await db.users.find_one({"user_id": user_id})
    profile = user.get("profile", {}) if user else {}
    height_cm = profile.get("height")
    bmi = None
    if weight_trend.get("end_weight_kg") and height_cm:
        bmi = calculate_bmi(weight_trend["end_weight_kg"], height_cm)
    
    # Get body fat data (if exists)
    body_fat = None
    body_fat_percent = profile.get("body_fat_percent")
    if body_fat_percent:
        body_fat = {
            "value_percent": body_fat_percent,
            "source": profile.get("body_fat_source"),
            "measured_at": profile.get("body_fat_measured_at")
        }
    
    # Get count of daily notes for the year (summary only for yearly)
    notes_count = await db.daily_notes.count_documents({
        "user_id": user_id,
        "date": {"$gte": f"{year}-01-01", "$lte": f"{year}-12-31"}
    })
    
    # ========== SECTION 7: MICRONUTRIENT AVERAGES ==========
    # Aggregate micronutrient averages from monthly reports
    micro_totals = {
        "sodium": 0, "potassium": 0, "calcium": 0, "iron": 0,
        "magnesium": 0, "vitamin_c": 0, "vitamin_d": 0, "vitamin_b12": 0
    }
    total_micro_days = 0
    
    for snap in monthly_snapshots:
        micro_summary = snap.get("micro_summary", {})
        ma = micro_summary.get("micronutrient_averages", {})
        days_with_data = ma.get("days_with_data", 0)
        
        if days_with_data and days_with_data > 0:
            total_micro_days += days_with_data
            # Multiply average by days to get total, then we'll divide by total days later
            for key in micro_totals:
                val = ma.get(key)
                if val is not None:
                    micro_totals[key] += val * days_with_data
    
    # Calculate yearly average per day
    micronutrient_averages = {
        "sodium": round(micro_totals["sodium"] / total_micro_days, 1) if total_micro_days > 0 else None,
        "potassium": round(micro_totals["potassium"] / total_micro_days, 1) if total_micro_days > 0 else None,
        "calcium": round(micro_totals["calcium"] / total_micro_days, 1) if total_micro_days > 0 else None,
        "iron": round(micro_totals["iron"] / total_micro_days, 2) if total_micro_days > 0 else None,
        "magnesium": round(micro_totals["magnesium"] / total_micro_days, 1) if total_micro_days > 0 else None,
        "vitamin_c": round(micro_totals["vitamin_c"] / total_micro_days, 1) if total_micro_days > 0 else None,
        "vitamin_d": round(micro_totals["vitamin_d"] / total_micro_days, 2) if total_micro_days > 0 else None,
        "vitamin_b12": round(micro_totals["vitamin_b12"] / total_micro_days, 2) if total_micro_days > 0 else None,
        "days_with_data": total_micro_days
    }
    
    # ========== HYDRATION DATA (Professional feature) ==========
    # Calculate hydration directly from water_entries (same as PDF export)
    # This ensures consistency between Reports UI and PDF export
    year_start = f"{year}-01-01"
    year_end = f"{year}-12-31"
    
    water_entries = await db.water_entries.find({
        "user_id": user_id,
        "date": {"$gte": year_start, "$lte": year_end}
    }, {"_id": 0}).to_list(length=366)
    
    total_logged_water_ml = sum(e.get("amount_ml", 0) for e in water_entries)
    total_days_with_water = len([e for e in water_entries if e.get("amount_ml", 0) > 0])
    
    # Get all diary entries for the year to calculate estimated food water
    all_diary_entries = await db.diary_entries.find({
        "user_id": user_id,
        "date": {"$gte": year_start, "$lte": year_end}
    }).to_list(length=50000)
    
    total_estimated_food_water_ml = compute_estimated_food_water_ml(all_diary_entries)
    
    total_hydration_ml = total_logged_water_ml + total_estimated_food_water_ml

    # Calculate daily averages across the year
    avg_logged_water_ml = round(total_logged_water_ml / total_days_with_water) if total_days_with_water > 0 else 0
    
    hydration = {
        "logged_water_total_ml": total_logged_water_ml,
        "estimated_food_water_ml": total_estimated_food_water_ml,
        "total_hydration_ml": total_hydration_ml,
        "avg_logged_water_ml": avg_logged_water_ml,
        "days_with_water_logged": total_days_with_water
    }
    
    snapshot = {
        "snapshot_id": str(uuid.uuid4()),
        "user_id": user_id,
        "year": year,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "insufficient_data": False,
        "overview": overview,
        "consistency": consistency,
        "weight_trend": weight_trend,
        "macro_balance": macro_balance,
        "patterns": patterns,
        "recommendations": recommendations,
        "source_months": source_months,
        "bmi": bmi,
        "body_fat": body_fat,
        "daily_notes_count": notes_count,
        "micronutrient_averages": micronutrient_averages,
        "hydration": hydration
    }
    
    return snapshot


@app.get("/api/reports/yearly")
async def get_yearly_report(year: int, current_user: dict = Depends(get_current_user)):
    """
    Get yearly report for a specific year.
    Aggregates from MonthlyReportSnapshots ONLY.
    Returns stored snapshot if exists, otherwise generates and stores it.
    Pro feature only.
    """
    is_pro = await check_pro_status(current_user["user_id"])
    if not is_pro:
        raise HTTPException(status_code=403, detail="Yearly Reports is a Pro feature. Please upgrade to access.")
    
    # Validate year
    current_year = datetime.now(timezone.utc).year
    if year < 2020 or year > current_year:
        raise HTTPException(status_code=400, detail=f"Invalid year. Must be between 2020 and {current_year}.")
    
    # Check for existing snapshot
    existing = await db.yearly_report_snapshots.find_one({
        "user_id": current_user["user_id"],
        "year": year
    }, {"_id": 0})
    
    if existing:
        return existing
    
    # Generate new snapshot from monthly reports
    snapshot = await generate_yearly_report_snapshot(current_user["user_id"], year)
    
    # Store permanently
    await db.yearly_report_snapshots.insert_one(snapshot)
    snapshot.pop("_id", None)
    
    return snapshot


@app.get("/api/reports/yearly/history")
async def get_yearly_report_history(current_user: dict = Depends(get_current_user)):
    """
    Get list of generated yearly reports and available years.
    Pro feature only.
    """
    is_pro = await check_pro_status(current_user["user_id"])
    if not is_pro:
        raise HTTPException(status_code=403, detail="Yearly Reports is a Pro feature. Please upgrade to access.")
    
    # Get all yearly snapshots for this user
    snapshots = await db.yearly_report_snapshots.find(
        {"user_id": current_user["user_id"]},
        {"_id": 0, "year": 1, "generated_at": 1, "overview.months_included": 1, "insufficient_data": 1}
    ).sort("year", -1).to_list(length=20)
    
    # Get years with monthly snapshots
    pipeline = [
        {"$match": {"user_id": current_user["user_id"]}},
        {"$project": {"year": {"$substr": ["$month", 0, 4]}}},
        {"$group": {"_id": "$year", "months_count": {"$sum": 1}}},
        {"$sort": {"_id": -1}}
    ]
    years_result = await db.monthly_report_snapshots.aggregate(pipeline).to_list(length=20)
    years_with_data = {item["_id"]: item["months_count"] for item in years_result if item["_id"]}
    
    # Generate list of available years
    current_year = datetime.now(timezone.utc).year
    generated_years = {s["year"] for s in snapshots}
    available_years = []
    
    for year in range(current_year, 2019, -1):
        year_str = str(year)
        months_count = years_with_data.get(year_str, 0)
        has_data = months_count >= 2  # Require at least 2 months
        
        available_years.append({
            "year": year,
            "label": str(year),
            "generated": year in generated_years,
            "has_data": has_data,
            "months_available": months_count,
            "disabled": not has_data
        })
    
    return {
        "generated": snapshots,
        "available": available_years
    }


# ==================== DATA EXPORT (PROFESSIONAL-ONLY) ====================

@app.get("/api/export/csv")
@limiter.limit("10/minute")
async def export_csv(
    request: Request,
    type: str,
    from_date: str = None,
    to_date: str = None,
    current_user: dict = Depends(get_current_user)
):
    """
    Export user data as CSV. Professional-only feature.
    Types: dailyTotals, foodLogs, weight
    Respects user's units_system preference (metric vs imperial).
    """
    user_id = current_user["user_id"]
    
    # CSV rate limit: 1 per 30 seconds (unified with frontend)
    allowed, remaining = check_csv_rate_limit(user_id)
    if not allowed:
        logger.warning(f"[CSV Export] Rate limit exceeded for user {user_id}")
        return JSONResponse(
            status_code=429,
            content={
                "detail": {
                    "code": "EXPORT_COOLDOWN",
                    "message": "Too many export requests. Please wait.",
                    "retry_after_seconds": 30
                }
            },
            headers={"Retry-After": "30"}
        )
    
    # Professional-only check
    is_professional = await check_professional_status(user_id)
    has_paid_access = await check_paid_access(user_id)
    if not has_paid_access:
        raise HTTPException(status_code=403, detail="Upgrade to Advanced")
    
    # Get user's unit preference
    user = await db.users.find_one({"user_id": current_user["user_id"]}, {"_id": 0, "profile": 1})
    user_profile = user.get("profile", {}) if user else {}
    units_system = user_profile.get("units_system", "metric")
    is_imperial = units_system == "imperial"
    
    # Validate type
    valid_types = ["dailyTotals", "foodLogs", "weight", "weeklyAvg", "monthlyAvg", "yearlyAvg"]
    if type not in valid_types:
        raise HTTPException(status_code=400, detail=f"Invalid export type. Valid types: {', '.join(valid_types)}")
    
    # Validate date range
    if not from_date or not to_date:
        raise HTTPException(status_code=400, detail="Both from_date and to_date are required")
    
    try:
        start = datetime.strptime(from_date, "%Y-%m-%d")
        end = datetime.strptime(to_date, "%Y-%m-%d")
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid date format. Use YYYY-MM-DD")
    
    if end < start:
        raise HTTPException(status_code=400, detail="End date must be after start date")
    
    if (end - start).days > 365:
        raise HTTPException(status_code=400, detail="Maximum date range is 365 days")
    
    # Generate CSV based on type
    output = io.StringIO()
    writer = csv.writer(output)
    
    if type == "dailyTotals":
        # Header row with unit-aware hydration columns
        # Macros stay in grams (clinical standard)
        if is_imperial:
            writer.writerow([
                "date", "calories", "protein_g", "carbs_g", "fat_g", "fiber_g", "sugar_g",
                "calcium_mg", "potassium_mg", "sodium_mg", "iron_mg",
                "magnesium_mg", "vitamin_c_mg", "vitamin_d_mcg", "vitamin_b12_mcg",
                "water_logged_fl_oz", "water_from_foods_fl_oz", "total_hydration_fl_oz"
            ])
        else:
            writer.writerow([
                "date", "calories", "protein_g", "carbs_g", "fat_g", "fiber_g", "sugar_g",
                "calcium_mg", "potassium_mg", "sodium_mg", "iron_mg",
                "magnesium_mg", "vitamin_c_mg", "vitamin_d_mcg", "vitamin_b12_mcg",
                "water_logged_ml", "water_from_foods_ml", "total_hydration_ml"
            ])
        
        # Get diary entries grouped by date
        entries = await db.diary_entries.find({
            "user_id": current_user["user_id"],
            "date": {"$gte": from_date, "$lte": to_date}
        }, {"_id": 0}).to_list(length=10000)
        
        # Get water entries for hydration data
        water_entries = await db.water_entries.find({
            "user_id": current_user["user_id"],
            "date": {"$gte": from_date, "$lte": to_date}
        }, {"_id": 0}).to_list(length=10000)
        water_by_date = {w.get("date"): w.get("amount_ml", 0) for w in water_entries}
        
        # Aggregate by date (same logic as Daily view)
        daily_totals = {}
        daily_entries_for_water = {}  # Store entries for food water estimation
        for entry in entries:
            date = entry.get("date", "")
            if date not in daily_totals:
                daily_totals[date] = {
                    "calories": 0, "protein": 0, "carbs": 0, "fats": 0, "fiber": 0, "sugar": None,
                    "calcium": 0, "potassium": 0, "sodium": 0, "iron": 0,
                    "magnesium": 0, "vitamin_c": 0, "vitamin_d": 0, "vitamin_b12": 0
                }
                daily_entries_for_water[date] = []
            daily_totals[date]["calories"] += entry.get("calories", 0) or 0
            daily_totals[date]["protein"] += entry.get("protein", 0) or 0
            daily_totals[date]["carbs"] += entry.get("carbs", 0) or 0
            daily_totals[date]["fats"] += entry.get("fats", 0) or 0
            daily_totals[date]["fiber"] += entry.get("fiber", 0) or 0
            # Sugar: sum only if present (NULL-safe)
            entry_sugar = entry.get("sugar")
            if entry_sugar is not None:
                if daily_totals[date]["sugar"] is None:
                    daily_totals[date]["sugar"] = 0
                daily_totals[date]["sugar"] += entry_sugar
            daily_entries_for_water[date].append(entry)
            
            # Micronutrients: check both top-level and nested (same as app views)
            nested = entry.get("micronutrients", {}) or {}
            daily_totals[date]["calcium"] += entry.get("calcium") or nested.get("calcium") or 0
            daily_totals[date]["potassium"] += entry.get("potassium") or nested.get("potassium") or 0
            daily_totals[date]["sodium"] += entry.get("sodium") or nested.get("sodium") or 0
            daily_totals[date]["iron"] += entry.get("iron") or nested.get("iron") or 0
            daily_totals[date]["magnesium"] += entry.get("magnesium") or nested.get("magnesium") or 0
            daily_totals[date]["vitamin_c"] += entry.get("vitamin_c") or nested.get("vitamin_c") or 0
            daily_totals[date]["vitamin_d"] += entry.get("vitamin_d") or nested.get("vitamin_d") or 0
            daily_totals[date]["vitamin_b12"] += entry.get("vitamin_b12") or nested.get("vitamin_b12") or 0
        
        for date in sorted(daily_totals.keys()):
            totals = daily_totals[date]
            
            # Calculate hydration for this date
            water_logged_ml = water_by_date.get(date, 0)
            water_from_foods_ml = compute_estimated_food_water_ml(daily_entries_for_water.get(date, []))
            total_hydration_ml = water_logged_ml + water_from_foods_ml
            
            # Convert hydration based on unit system
            if is_imperial:
                water_logged = round(water_logged_ml * UnitConverter.ML_TO_FL_OZ, 1)
                water_from_foods = round(water_from_foods_ml * UnitConverter.ML_TO_FL_OZ, 1)
                total_hydration = round(total_hydration_ml * UnitConverter.ML_TO_FL_OZ, 1)
            else:
                water_logged = round(water_logged_ml)
                water_from_foods = round(water_from_foods_ml)
                total_hydration = round(total_hydration_ml)
            
            # Sugar: empty cell if NULL
            sugar_val = round(totals["sugar"], 1) if totals["sugar"] is not None else ""
            
            writer.writerow([
                date,
                round(totals["calories"], 1),
                round(totals["protein"], 1),
                round(totals["carbs"], 1),
                round(totals["fats"], 1),
                round(totals["fiber"], 1),
                sugar_val,
                round(totals["calcium"], 1),
                round(totals["potassium"], 1),
                round(totals["sodium"], 1),
                round(totals["iron"], 2),
                round(totals["magnesium"], 1),
                round(totals["vitamin_c"], 1),
                round(totals["vitamin_d"], 2),
                round(totals["vitamin_b12"], 2),
                water_logged,
                water_from_foods,
                total_hydration
            ])
    
    elif type == "foodLogs":
        # Header row with unit-aware serving amount column
        # Macros stay in grams (clinical standard)
        if is_imperial:
            writer.writerow([
                "datetime", "date", "food_name", "serving_qty", "serving_unit", "serving_amount_oz",
                "calories", "protein_g", "carbs_g", "fat_g", "fiber_g",
                "calcium_mg", "potassium_mg", "sodium_mg", "iron_mg",
                "magnesium_mg", "vitamin_c_mg", "vitamin_d_mcg", "vitamin_b12_mcg"
            ])
        else:
            writer.writerow([
                "datetime", "date", "food_name", "serving_qty", "serving_unit", "serving_amount_g",
                "calories", "protein_g", "carbs_g", "fat_g", "fiber_g",
                "calcium_mg", "potassium_mg", "sodium_mg", "iron_mg",
                "magnesium_mg", "vitamin_c_mg", "vitamin_d_mcg", "vitamin_b12_mcg"
            ])
        
        entries = await db.diary_entries.find({
            "user_id": current_user["user_id"],
            "date": {"$gte": from_date, "$lte": to_date}
        }, {"_id": 0}).sort("date", 1).to_list(length=10000)
        
        for entry in entries:
            # Get serving amount in grams
            grams = entry.get("grams") or entry.get("quantity_g") or 0
            
            # Convert serving amount based on unit system
            if is_imperial:
                serving_amount = round(grams * UnitConverter.G_TO_OZ, 1) if grams else ""
            else:
                serving_amount = round(grams) if grams else ""
            
            # Micronutrients: check both top-level and nested (same as app views)
            nested = entry.get("micronutrients", {}) or {}
            writer.writerow([
                entry.get("created_at", entry.get("date", "")),
                entry.get("date", ""),
                entry.get("food_name") or entry.get("custom_food_name", ""),
                entry.get("serving_qty", 1),
                entry.get("serving_unit", "serving"),
                serving_amount,
                round(entry.get("calories", 0) or 0, 1),
                round(entry.get("protein", 0) or 0, 1),
                round(entry.get("carbs", 0) or 0, 1),
                round(entry.get("fats", 0) or 0, 1),
                round(entry.get("fiber", 0) or 0, 1),
                round(entry.get("calcium") or nested.get("calcium") or 0, 1),
                round(entry.get("potassium") or nested.get("potassium") or 0, 1),
                round(entry.get("sodium") or nested.get("sodium") or 0, 1),
                round(entry.get("iron") or nested.get("iron") or 0, 2),
                round(entry.get("magnesium") or nested.get("magnesium") or 0, 1),
                round(entry.get("vitamin_c") or nested.get("vitamin_c") or 0, 1),
                round(entry.get("vitamin_d") or nested.get("vitamin_d") or 0, 2),
                round(entry.get("vitamin_b12") or nested.get("vitamin_b12") or 0, 2)
            ])
    
    elif type == "weight":
        # Header row with unit-aware weight column (only one unit, not both)
        if is_imperial:
            writer.writerow(["date", "weight_lbs", "bmi"])
        else:
            writer.writerow(["date", "weight_kg", "bmi"])
        
        # Get user height for BMI calculation (check both 'height' and 'heightCm')
        height_cm = user_profile.get("heightCm") or user_profile.get("height") or 0
        height_m = height_cm / 100 if height_cm > 0 else 0
        
        entries = await db.weight_entries.find({
            "user_id": current_user["user_id"],
            "date": {"$gte": from_date, "$lte": to_date}
        }, {"_id": 0}).sort("date", 1).to_list(length=10000)
        
        for entry in entries:
            weight_kg = entry.get("weight_kg", 0)
            bmi = round(weight_kg / (height_m ** 2), 1) if height_m > 0 and weight_kg > 0 else ""
            
            if is_imperial:
                weight_value = round(weight_kg * UnitConverter.KG_TO_LB, 1) if weight_kg else ""
            else:
                weight_value = round(weight_kg, 1) if weight_kg else ""
            
            writer.writerow([
                entry.get("date", ""),
                weight_value,
                bmi
            ])
    
    elif type == "weeklyAvg":
        # Weekly averages export - same logic as Weekly view
        writer.writerow([
            "week_start", "week_end", "days_logged",
            "calories_avg", "protein_avg_g", "carbs_avg_g", "fat_avg_g", "fiber_avg_g",
            "calcium_avg_mg", "potassium_avg_mg", "sodium_avg_mg", "iron_avg_mg",
            "magnesium_avg_mg", "vitamin_c_avg_mg", "vitamin_d_avg_mcg", "vitamin_b12_avg_mcg",
            "days_with_micro_data"
        ])
        
        # Get all entries in date range
        entries = await db.diary_entries.find({
            "user_id": current_user["user_id"],
            "date": {"$gte": from_date, "$lte": to_date}
        }, {"_id": 0}).to_list(length=10000)
        
        # Group entries by week (using same logic as Weekly view)
        weeks_data = {}
        for entry in entries:
            date_str = entry.get("date", "")
            if not date_str:
                continue
            week_start, week_end = get_week_bounds(date_str)
            
            if week_start not in weeks_data:
                weeks_data[week_start] = {
                    "week_end": week_end,
                    "daily_data": {}
                }
            
            day = date_str
            if day not in weeks_data[week_start]["daily_data"]:
                weeks_data[week_start]["daily_data"][day] = {
                    "calories": 0, "protein": 0, "carbs": 0, "fats": 0, "fiber": 0,
                    "calcium": 0, "potassium": 0, "sodium": 0, "iron": 0,
                    "magnesium": 0, "vitamin_c": 0, "vitamin_d": 0, "vitamin_b12": 0,
                    "has_micro_data": False
                }
            
            dd = weeks_data[week_start]["daily_data"][day]
            dd["calories"] += entry.get("calories", 0) or 0
            dd["protein"] += entry.get("protein", 0) or 0
            dd["carbs"] += entry.get("carbs", 0) or 0
            dd["fats"] += entry.get("fats", 0) or 0
            dd["fiber"] += entry.get("fiber", 0) or 0
            
            # Micronutrients (same logic as app views)
            nested = entry.get("micronutrients", {}) or {}
            ca = entry.get("calcium") or nested.get("calcium") or 0
            k = entry.get("potassium") or nested.get("potassium") or 0
            na = entry.get("sodium") or nested.get("sodium") or 0
            fe = entry.get("iron") or nested.get("iron") or 0
            mg = entry.get("magnesium") or nested.get("magnesium") or 0
            vc = entry.get("vitamin_c") or nested.get("vitamin_c") or 0
            vd = entry.get("vitamin_d") or nested.get("vitamin_d") or 0
            vb12 = entry.get("vitamin_b12") or nested.get("vitamin_b12") or 0
            
            dd["calcium"] += ca
            dd["potassium"] += k
            dd["sodium"] += na
            dd["iron"] += fe
            dd["magnesium"] += mg
            dd["vitamin_c"] += vc
            dd["vitamin_d"] += vd
            dd["vitamin_b12"] += vb12
            
            if any([ca, k, na, fe, mg, vc, vd, vb12]):
                dd["has_micro_data"] = True
        
        # Calculate weekly averages
        for week_start in sorted(weeks_data.keys()):
            wd = weeks_data[week_start]
            days_logged = len(wd["daily_data"])
            days_with_micro = sum(1 for d in wd["daily_data"].values() if d["has_micro_data"])
            
            if days_logged > 0:
                totals = {k: sum(d[k] for d in wd["daily_data"].values()) for k in ["calories", "protein", "carbs", "fats", "fiber", "calcium", "potassium", "sodium", "iron", "magnesium", "vitamin_c", "vitamin_d", "vitamin_b12"]}
                
                writer.writerow([
                    week_start,
                    wd["week_end"],
                    days_logged,
                    round(totals["calories"] / days_logged, 1),
                    round(totals["protein"] / days_logged, 1),
                    round(totals["carbs"] / days_logged, 1),
                    round(totals["fats"] / days_logged, 1),
                    round(totals["fiber"] / days_logged, 1),
                    round(totals["calcium"] / days_with_micro, 1) if days_with_micro > 0 else "",
                    round(totals["potassium"] / days_with_micro, 1) if days_with_micro > 0 else "",
                    round(totals["sodium"] / days_with_micro, 1) if days_with_micro > 0 else "",
                    round(totals["iron"] / days_with_micro, 2) if days_with_micro > 0 else "",
                    round(totals["magnesium"] / days_with_micro, 1) if days_with_micro > 0 else "",
                    round(totals["vitamin_c"] / days_with_micro, 1) if days_with_micro > 0 else "",
                    round(totals["vitamin_d"] / days_with_micro, 2) if days_with_micro > 0 else "",
                    round(totals["vitamin_b12"] / days_with_micro, 2) if days_with_micro > 0 else "",
                    days_with_micro
                ])
    
    elif type == "monthlyAvg":
        # Monthly averages export - same logic as Monthly view
        writer.writerow([
            "month", "days_logged",
            "calories_avg", "protein_avg_g", "carbs_avg_g", "fat_avg_g", "fiber_avg_g",
            "calcium_avg_mg", "potassium_avg_mg", "sodium_avg_mg", "iron_avg_mg",
            "magnesium_avg_mg", "vitamin_c_avg_mg", "vitamin_d_avg_mcg", "vitamin_b12_avg_mcg",
            "days_with_micro_data"
        ])
        
        # Get all entries in date range
        entries = await db.diary_entries.find({
            "user_id": current_user["user_id"],
            "date": {"$gte": from_date, "$lte": to_date}
        }, {"_id": 0}).to_list(length=10000)
        
        # Group by month
        months_data = {}
        for entry in entries:
            date_str = entry.get("date", "")
            if not date_str:
                continue
            month = date_str[:7]  # YYYY-MM
            
            if month not in months_data:
                months_data[month] = {"daily_data": {}}
            
            day = date_str
            if day not in months_data[month]["daily_data"]:
                months_data[month]["daily_data"][day] = {
                    "calories": 0, "protein": 0, "carbs": 0, "fats": 0, "fiber": 0,
                    "calcium": 0, "potassium": 0, "sodium": 0, "iron": 0,
                    "magnesium": 0, "vitamin_c": 0, "vitamin_d": 0, "vitamin_b12": 0,
                    "has_micro_data": False
                }
            
            dd = months_data[month]["daily_data"][day]
            dd["calories"] += entry.get("calories", 0) or 0
            dd["protein"] += entry.get("protein", 0) or 0
            dd["carbs"] += entry.get("carbs", 0) or 0
            dd["fats"] += entry.get("fats", 0) or 0
            dd["fiber"] += entry.get("fiber", 0) or 0
            
            nested = entry.get("micronutrients", {}) or {}
            ca = entry.get("calcium") or nested.get("calcium") or 0
            k = entry.get("potassium") or nested.get("potassium") or 0
            na = entry.get("sodium") or nested.get("sodium") or 0
            fe = entry.get("iron") or nested.get("iron") or 0
            mg = entry.get("magnesium") or nested.get("magnesium") or 0
            vc = entry.get("vitamin_c") or nested.get("vitamin_c") or 0
            vd = entry.get("vitamin_d") or nested.get("vitamin_d") or 0
            vb12 = entry.get("vitamin_b12") or nested.get("vitamin_b12") or 0
            
            dd["calcium"] += ca
            dd["potassium"] += k
            dd["sodium"] += na
            dd["iron"] += fe
            dd["magnesium"] += mg
            dd["vitamin_c"] += vc
            dd["vitamin_d"] += vd
            dd["vitamin_b12"] += vb12
            
            if any([ca, k, na, fe, mg, vc, vd, vb12]):
                dd["has_micro_data"] = True
        
        for month in sorted(months_data.keys()):
            md = months_data[month]
            days_logged = len(md["daily_data"])
            days_with_micro = sum(1 for d in md["daily_data"].values() if d["has_micro_data"])
            
            if days_logged > 0:
                totals = {k: sum(d[k] for d in md["daily_data"].values()) for k in ["calories", "protein", "carbs", "fats", "fiber", "calcium", "potassium", "sodium", "iron", "magnesium", "vitamin_c", "vitamin_d", "vitamin_b12"]}
                
                writer.writerow([
                    month,
                    days_logged,
                    round(totals["calories"] / days_logged, 1),
                    round(totals["protein"] / days_logged, 1),
                    round(totals["carbs"] / days_logged, 1),
                    round(totals["fats"] / days_logged, 1),
                    round(totals["fiber"] / days_logged, 1),
                    round(totals["calcium"] / days_with_micro, 1) if days_with_micro > 0 else "",
                    round(totals["potassium"] / days_with_micro, 1) if days_with_micro > 0 else "",
                    round(totals["sodium"] / days_with_micro, 1) if days_with_micro > 0 else "",
                    round(totals["iron"] / days_with_micro, 2) if days_with_micro > 0 else "",
                    round(totals["magnesium"] / days_with_micro, 1) if days_with_micro > 0 else "",
                    round(totals["vitamin_c"] / days_with_micro, 1) if days_with_micro > 0 else "",
                    round(totals["vitamin_d"] / days_with_micro, 2) if days_with_micro > 0 else "",
                    round(totals["vitamin_b12"] / days_with_micro, 2) if days_with_micro > 0 else "",
                    days_with_micro
                ])
    
    elif type == "yearlyAvg":
        # Yearly averages export - same logic as Yearly view
        writer.writerow([
            "year", "days_logged",
            "calories_avg", "protein_avg_g", "carbs_avg_g", "fat_avg_g", "fiber_avg_g",
            "calcium_avg_mg", "potassium_avg_mg", "sodium_avg_mg", "iron_avg_mg",
            "magnesium_avg_mg", "vitamin_c_avg_mg", "vitamin_d_avg_mcg", "vitamin_b12_avg_mcg",
            "days_with_micro_data"
        ])
        
        # Get all entries in date range
        entries = await db.diary_entries.find({
            "user_id": current_user["user_id"],
            "date": {"$gte": from_date, "$lte": to_date}
        }, {"_id": 0}).to_list(length=10000)
        
        # Group by year
        years_data = {}
        for entry in entries:
            date_str = entry.get("date", "")
            if not date_str:
                continue
            year = date_str[:4]  # YYYY
            
            if year not in years_data:
                years_data[year] = {"daily_data": {}}
            
            day = date_str
            if day not in years_data[year]["daily_data"]:
                years_data[year]["daily_data"][day] = {
                    "calories": 0, "protein": 0, "carbs": 0, "fats": 0, "fiber": 0,
                    "calcium": 0, "potassium": 0, "sodium": 0, "iron": 0,
                    "magnesium": 0, "vitamin_c": 0, "vitamin_d": 0, "vitamin_b12": 0,
                    "has_micro_data": False
                }
            
            dd = years_data[year]["daily_data"][day]
            dd["calories"] += entry.get("calories", 0) or 0
            dd["protein"] += entry.get("protein", 0) or 0
            dd["carbs"] += entry.get("carbs", 0) or 0
            dd["fats"] += entry.get("fats", 0) or 0
            dd["fiber"] += entry.get("fiber", 0) or 0
            
            nested = entry.get("micronutrients", {}) or {}
            ca = entry.get("calcium") or nested.get("calcium") or 0
            k = entry.get("potassium") or nested.get("potassium") or 0
            na = entry.get("sodium") or nested.get("sodium") or 0
            fe = entry.get("iron") or nested.get("iron") or 0
            mg = entry.get("magnesium") or nested.get("magnesium") or 0
            vc = entry.get("vitamin_c") or nested.get("vitamin_c") or 0
            vd = entry.get("vitamin_d") or nested.get("vitamin_d") or 0
            vb12 = entry.get("vitamin_b12") or nested.get("vitamin_b12") or 0
            
            dd["calcium"] += ca
            dd["potassium"] += k
            dd["sodium"] += na
            dd["iron"] += fe
            dd["magnesium"] += mg
            dd["vitamin_c"] += vc
            dd["vitamin_d"] += vd
            dd["vitamin_b12"] += vb12
            
            if any([ca, k, na, fe, mg, vc, vd, vb12]):
                dd["has_micro_data"] = True
        
        for year in sorted(years_data.keys()):
            yd = years_data[year]
            days_logged = len(yd["daily_data"])
            days_with_micro = sum(1 for d in yd["daily_data"].values() if d["has_micro_data"])
            
            if days_logged > 0:
                totals = {k: sum(d[k] for d in yd["daily_data"].values()) for k in ["calories", "protein", "carbs", "fats", "fiber", "calcium", "potassium", "sodium", "iron", "magnesium", "vitamin_c", "vitamin_d", "vitamin_b12"]}
                
                writer.writerow([
                    year,
                    days_logged,
                    round(totals["calories"] / days_logged, 1),
                    round(totals["protein"] / days_logged, 1),
                    round(totals["carbs"] / days_logged, 1),
                    round(totals["fats"] / days_logged, 1),
                    round(totals["fiber"] / days_logged, 1),
                    round(totals["calcium"] / days_with_micro, 1) if days_with_micro > 0 else "",
                    round(totals["potassium"] / days_with_micro, 1) if days_with_micro > 0 else "",
                    round(totals["sodium"] / days_with_micro, 1) if days_with_micro > 0 else "",
                    round(totals["iron"] / days_with_micro, 2) if days_with_micro > 0 else "",
                    round(totals["magnesium"] / days_with_micro, 1) if days_with_micro > 0 else "",
                    round(totals["vitamin_c"] / days_with_micro, 1) if days_with_micro > 0 else "",
                    round(totals["vitamin_d"] / days_with_micro, 2) if days_with_micro > 0 else "",
                    round(totals["vitamin_b12"] / days_with_micro, 2) if days_with_micro > 0 else "",
                    days_with_micro
                ])
    
    # Create response with proper headers
    csv_content = output.getvalue()
    output.close()
    
    filename = f"nutripilot_{type}_{from_date}_{to_date}.csv"
    
    # Audit log: CSV export
    log_export(
        export_type="csv",
        user_id=current_user["user_id"],
        role=current_user.get("role"),
        report_type=type,
        status_code=200
    )
    
    return StreamingResponse(
        io.BytesIO(csv_content.encode('utf-8')),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Access-Control-Expose-Headers": "Content-Disposition"
        }
    )


# Professional PDF Header Helper
def build_professional_pdf_header(user: dict, report_type: str, date_range: str, styles) -> list:
    """
    Build a professional header for PDF reports (Professional plan only).
    Returns a list of flowables to prepend to the story.
    If any required field is missing, that line is hidden.
    """
    from reportlab.platypus import Table, TableStyle, Paragraph, Spacer
    from reportlab.lib import colors
    from reportlab.lib.enums import TA_LEFT, TA_RIGHT
    
    profile = user.get("profile", {}) if user else {}
    client_name = user.get("name", "")
    professional_name = profile.get("professional_name", "")
    clinic_name = profile.get("clinic_name", "")
    
    # If no professional info at all, return empty (no header)
    if not client_name and not professional_name and not clinic_name:
        return []
    
    # Header text styles
    header_label_style = ParagraphStyle(
        'HeaderLabel',
        parent=styles['Normal'],
        fontSize=9,
        textColor=colors.HexColor('#666666'),
        leading=12
    )
    
    header_value_style = ParagraphStyle(
        'HeaderValue',
        parent=styles['Normal'],
        fontSize=10,
        textColor=colors.HexColor('#1a1a1a'),
        fontName='Helvetica-Bold',
        leading=13
    )
    
    header_right_label = ParagraphStyle(
        'HeaderRightLabel',
        parent=styles['Normal'],
        fontSize=9,
        textColor=colors.HexColor('#666666'),
        alignment=TA_RIGHT,
        leading=12
    )
    
    header_right_value = ParagraphStyle(
        'HeaderRightValue',
        parent=styles['Normal'],
        fontSize=10,
        textColor=colors.HexColor('#1a1a1a'),
        fontName='Helvetica-Bold',
        alignment=TA_RIGHT,
        leading=13
    )
    
    # Build left column content
    left_content = []
    if client_name:
        left_content.append(Paragraph(f"<font color='#666666'>Client:</font> {client_name}", header_value_style))
    if report_type and date_range:
        left_content.append(Paragraph(f"<font color='#666666'>Period:</font> {report_type} · {date_range}", header_label_style))
    
    # Build right column content
    right_content = []
    if professional_name:
        right_content.append(Paragraph(f"<font color='#666666'>Prepared by:</font> {professional_name}", header_right_value))
    if clinic_name:
        right_content.append(Paragraph(f"<font color='#666666'>Clinic:</font> {clinic_name}", header_right_label))
    
    # If nothing to show, return empty
    if not left_content and not right_content:
        return []
    
    # Pad shorter column to match heights
    while len(left_content) < len(right_content):
        left_content.append(Paragraph("", header_label_style))
    while len(right_content) < len(left_content):
        right_content.append(Paragraph("", header_right_label))
    
    # Create table rows
    table_data = []
    for i in range(len(left_content)):
        table_data.append([left_content[i], right_content[i]])
    
    # Create table
    header_table = Table(table_data, colWidths=[3.5*inch, 3.5*inch])
    header_table.setStyle(TableStyle([
        ('ALIGN', (0, 0), (0, -1), 'LEFT'),
        ('ALIGN', (1, 0), (1, -1), 'RIGHT'),
        ('VALIGN', (0, 0), (-1, -1), 'TOP'),
        ('TOPPADDING', (0, 0), (-1, -1), 2),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 2),
    ]))
    
    # Divider line style
    divider_style = ParagraphStyle(
        'Divider',
        parent=styles['Normal'],
        fontSize=1,
        spaceBefore=8,
        spaceAfter=12
    )
    
    # Create a subtle divider using a thin table with a border
    divider_table = Table([['']], colWidths=[7*inch], rowHeights=[1])
    divider_table.setStyle(TableStyle([
        ('LINEABOVE', (0, 0), (-1, 0), 0.5, colors.HexColor('#d1d5db')),
    ]))
    
    return [header_table, Spacer(1, 8), divider_table, Spacer(1, 10)]


# PDF Table Builder Helpers
def build_macros_table(calories, protein, carbs, fats, fiber, styles, is_average=False, sugar=None, targets=None):
    """
    Build a professional Macros table for PDF reports.
    Returns a list of flowables (section title + table).
    sugar: Optional sugar value. Only shown if not None.
    targets: Optional dict with macro targets {calories, protein, carbs, fat, fiber, sugar}
    """
    from reportlab.platypus import Table, TableStyle, Paragraph, Spacer
    from reportlab.lib import colors
    from reportlab.lib.units import inch
    
    section_style = ParagraphStyle(
        'TableSectionTitle',
        parent=styles['Heading2'],
        fontSize=14,
        spaceBefore=18,
        spaceAfter=8,
        textColor=colors.HexColor('#22c55e')
    )
    
    # Table header style
    header_cell_style = ParagraphStyle(
        'TableHeader',
        parent=styles['Normal'],
        fontSize=9,
        textColor=colors.HexColor('#666666'),
        fontName='Helvetica-Bold'
    )
    
    # Table cell style
    cell_style = ParagraphStyle(
        'TableCell',
        parent=styles['Normal'],
        fontSize=10,
        textColor=colors.HexColor('#1a1a1a')
    )
    
    suffix = "/day" if is_average else ""
    title = "Macros (Daily Average)" if is_average else "Macros"
    
    # Determine if we have targets to show
    show_targets = targets is not None and any(targets.get(k) for k in ['calories', 'protein', 'carbs', 'fat', 'fiber', 'sugar'])
    
    # Build table data with optional Target column
    if show_targets:
        table_data = [
            [Paragraph("Nutrient", header_cell_style), Paragraph("Value", header_cell_style), Paragraph("Target", header_cell_style), Paragraph("Unit", header_cell_style)],
            [Paragraph("Calories", cell_style), Paragraph(str(round(calories, 1)), cell_style), Paragraph(str(round(targets.get('calories') or 0)) if targets.get('calories') else "-", cell_style), Paragraph(f"kcal{suffix}", cell_style)],
            [Paragraph("Protein", cell_style), Paragraph(str(round(protein, 1)), cell_style), Paragraph(str(round(targets.get('protein') or 0)) if targets.get('protein') else "-", cell_style), Paragraph(f"g{suffix}", cell_style)],
            [Paragraph("Carbs", cell_style), Paragraph(str(round(carbs, 1)), cell_style), Paragraph(str(round(targets.get('carbs') or 0)) if targets.get('carbs') else "-", cell_style), Paragraph(f"g{suffix}", cell_style)],
            [Paragraph("Fat", cell_style), Paragraph(str(round(fats, 1)), cell_style), Paragraph(str(round(targets.get('fat') or 0)) if targets.get('fat') else "-", cell_style), Paragraph(f"g{suffix}", cell_style)],
            [Paragraph("Fiber", cell_style), Paragraph(str(round(fiber, 1)), cell_style), Paragraph(str(round(targets.get('fiber') or 0)) if targets.get('fiber') else "-", cell_style), Paragraph(f"g{suffix}", cell_style)],
        ]
        # Add sugar row
        if sugar is not None:
            sugar_target = str(round(targets.get('sugar') or 0)) if targets.get('sugar') else "-"
            table_data.append([Paragraph("Sugar", cell_style), Paragraph(str(round(sugar, 1)), cell_style), Paragraph(sugar_target, cell_style), Paragraph(f"g{suffix}", cell_style)])
        col_widths = [2*inch, 1.2*inch, 1.2*inch, 1*inch]
    else:
        table_data = [
            [Paragraph("Nutrient", header_cell_style), Paragraph("Value", header_cell_style), Paragraph("Unit", header_cell_style)],
            [Paragraph("Calories", cell_style), Paragraph(str(round(calories, 1)), cell_style), Paragraph(f"kcal{suffix}", cell_style)],
            [Paragraph("Protein", cell_style), Paragraph(str(round(protein, 1)), cell_style), Paragraph(f"g{suffix}", cell_style)],
            [Paragraph("Carbs", cell_style), Paragraph(str(round(carbs, 1)), cell_style), Paragraph(f"g{suffix}", cell_style)],
            [Paragraph("Fat", cell_style), Paragraph(str(round(fats, 1)), cell_style), Paragraph(f"g{suffix}", cell_style)],
            [Paragraph("Fiber", cell_style), Paragraph(str(round(fiber, 1)), cell_style), Paragraph(f"g{suffix}", cell_style)],
        ]
        # Add sugar row only if data is available
        if sugar is not None:
            table_data.append([Paragraph("Sugar", cell_style), Paragraph(str(round(sugar, 1)), cell_style), Paragraph(f"g{suffix}", cell_style)])
        col_widths = [2.5*inch, 1.5*inch, 1.2*inch]
    
    # Create table
    macros_table = Table(table_data, colWidths=col_widths)
    macros_table.setStyle(TableStyle([
        # Header row
        ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#f8faf8')),
        ('FONTNAME', (0, 0), (-1, 0), 'Helvetica-Bold'),
        ('FONTSIZE', (0, 0), (-1, 0), 9),
        ('TEXTCOLOR', (0, 0), (-1, 0), colors.HexColor('#666666')),
        # All cells
        ('ALIGN', (0, 0), (0, -1), 'LEFT'),
        ('ALIGN', (1, 0), (1, -1), 'RIGHT'),
        ('ALIGN', (2, 0), (2, -1), 'LEFT'),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('TOPPADDING', (0, 0), (-1, -1), 6),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 6),
        ('LEFTPADDING', (0, 0), (-1, -1), 8),
        ('RIGHTPADDING', (0, 0), (-1, -1), 8),
        # Row separators
        ('LINEBELOW', (0, 0), (-1, -2), 0.5, colors.HexColor('#e5e7eb')),
        ('LINEBELOW', (0, -1), (-1, -1), 0.5, colors.HexColor('#d1d5db')),
        # Outer border
        ('BOX', (0, 0), (-1, -1), 0.5, colors.HexColor('#d1d5db')),
        # Alternating row background
        ('BACKGROUND', (0, 2), (-1, 2), colors.HexColor('#fafafa')),
        ('BACKGROUND', (0, 4), (-1, 4), colors.HexColor('#fafafa')),
    ]))
    
    return [Paragraph(title, section_style), Spacer(1, 4), macros_table]


def build_micronutrients_table(micro_data, dv_references, styles, days_note=None):
    """
    Build a professional Micronutrients table for PDF reports.
    micro_data: dict with keys like calcium, potassium, etc.
    dv_references: dict with daily value references
    Returns a list of flowables (section title + table + optional note).
    """
    from reportlab.platypus import Table, TableStyle, Paragraph, Spacer
    from reportlab.lib import colors
    from reportlab.lib.units import inch
    from reportlab.lib.enums import TA_RIGHT
    
    section_style = ParagraphStyle(
        'TableSectionTitle',
        parent=styles['Heading2'],
        fontSize=14,
        spaceBefore=18,
        spaceAfter=8,
        textColor=colors.HexColor('#22c55e')
    )
    
    # Table header style
    header_cell_style = ParagraphStyle(
        'TableHeader',
        parent=styles['Normal'],
        fontSize=9,
        textColor=colors.HexColor('#666666'),
        fontName='Helvetica-Bold'
    )
    
    # Table cell style
    cell_style = ParagraphStyle(
        'TableCell',
        parent=styles['Normal'],
        fontSize=10,
        textColor=colors.HexColor('#1a1a1a')
    )
    
    # %DV style (teal accent)
    dv_style = ParagraphStyle(
        'DVCell',
        parent=styles['Normal'],
        fontSize=10,
        textColor=colors.HexColor('#0d9488'),
        fontName='Helvetica-Bold',
        alignment=TA_RIGHT
    )
    
    note_style = ParagraphStyle(
        'MicroNote',
        parent=styles['Normal'],
        fontSize=8,
        textColor=colors.HexColor('#888888'),
        fontName='Helvetica-Oblique'
    )
    
    def get_dv_pct(value, dv_key):
        dv = dv_references.get(dv_key)
        if dv and value > 0:
            return f"{round((value / dv) * 100)}%"
        return "—"
    
    def get_value_str(value, unit):
        if unit == "mcg":
            return str(round(value, 2))
        return str(round(value, 1))
    
    # Micronutrients data
    nutrients = [
        ("Calcium", micro_data.get("calcium", 0), "mg", "calcium"),
        ("Potassium", micro_data.get("potassium", 0), "mg", "potassium"),
        ("Sodium", micro_data.get("sodium", 0), "mg", "sodium"),
        ("Magnesium", micro_data.get("magnesium", 0), "mg", "magnesium"),
        ("Iron", micro_data.get("iron", 0), "mg", "iron"),
        ("Vitamin C", micro_data.get("vitamin_c", 0), "mg", "vitamin_c"),
        ("Vitamin D", micro_data.get("vitamin_d", 0), "mcg", "vitamin_d"),
        ("Vitamin B12", micro_data.get("vitamin_b12", 0), "mcg", "vitamin_b12"),
    ]
    
    # Build table data
    table_data = [
        [Paragraph("Micronutrient", header_cell_style), Paragraph("Value", header_cell_style), 
         Paragraph("Unit", header_cell_style), Paragraph("%DV", header_cell_style)]
    ]
    
    for name, value, unit, dv_key in nutrients:
        table_data.append([
            Paragraph(name, cell_style),
            Paragraph(get_value_str(value, unit), cell_style),
            Paragraph(unit, cell_style),
            Paragraph(get_dv_pct(value, dv_key), dv_style)
        ])
    
    # Create table
    micro_table = Table(table_data, colWidths=[2.2*inch, 1.2*inch, 0.8*inch, 1*inch])
    micro_table.setStyle(TableStyle([
        # Header row
        ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#f8faf8')),
        ('FONTNAME', (0, 0), (-1, 0), 'Helvetica-Bold'),
        ('FONTSIZE', (0, 0), (-1, 0), 9),
        ('TEXTCOLOR', (0, 0), (-1, 0), colors.HexColor('#666666')),
        # All cells
        ('ALIGN', (0, 0), (0, -1), 'LEFT'),
        ('ALIGN', (1, 0), (1, -1), 'RIGHT'),
        ('ALIGN', (2, 0), (2, -1), 'LEFT'),
        ('ALIGN', (3, 0), (3, -1), 'RIGHT'),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('TOPPADDING', (0, 0), (-1, -1), 5),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
        ('LEFTPADDING', (0, 0), (-1, -1), 8),
        ('RIGHTPADDING', (0, 0), (-1, -1), 8),
        # Row separators
        ('LINEBELOW', (0, 0), (-1, -2), 0.5, colors.HexColor('#e5e7eb')),
        ('LINEBELOW', (0, -1), (-1, -1), 0.5, colors.HexColor('#d1d5db')),
        # Outer border
        ('BOX', (0, 0), (-1, -1), 0.5, colors.HexColor('#d1d5db')),
        # Alternating row background
        ('BACKGROUND', (0, 2), (-1, 2), colors.HexColor('#fafafa')),
        ('BACKGROUND', (0, 4), (-1, 4), colors.HexColor('#fafafa')),
        ('BACKGROUND', (0, 6), (-1, 6), colors.HexColor('#fafafa')),
        ('BACKGROUND', (0, 8), (-1, 8), colors.HexColor('#fafafa')),
        # %DV column accent
        ('BACKGROUND', (3, 1), (3, -1), colors.HexColor('#f0fdfa')),
    ]))
    
    result = [Paragraph("Micronutrients", section_style), Spacer(1, 4), micro_table]
    
    if days_note:
        result.append(Spacer(1, 4))
        result.append(Paragraph(days_note, note_style))
    
    return result


def build_hydration_table(water_logged, water_from_foods, total_hydration, styles, avg_per_day=None, units_system="metric", water_goal_ml=None):
    """
    Build a professional Hydration table for PDF reports.
    Returns a list of flowables (section title + table + disclaimer).
    units_system: "metric" or "imperial" to format water in ml or fl oz.
    water_goal_ml: User's water goal in ml (for progress calculation).
    """
    from reportlab.platypus import Table, TableStyle, Paragraph, Spacer
    from reportlab.lib import colors
    from reportlab.lib.units import inch
    
    section_style = ParagraphStyle(
        'TableSectionTitle',
        parent=styles['Heading2'],
        fontSize=14,
        spaceBefore=18,
        spaceAfter=8,
        textColor=colors.HexColor('#22c55e')
    )
    
    # Table header style
    header_cell_style = ParagraphStyle(
        'TableHeader',
        parent=styles['Normal'],
        fontSize=9,
        textColor=colors.HexColor('#666666'),
        fontName='Helvetica-Bold'
    )
    
    # Table cell style
    cell_style = ParagraphStyle(
        'TableCell',
        parent=styles['Normal'],
        fontSize=10,
        textColor=colors.HexColor('#1a1a1a')
    )
    
    # Estimated label style (italic)
    estimated_style = ParagraphStyle(
        'EstimatedCell',
        parent=styles['Normal'],
        fontSize=10,
        textColor=colors.HexColor('#666666'),
        fontName='Helvetica-Oblique'
    )
    
    # Total row style (bold)
    total_style = ParagraphStyle(
        'TotalCell',
        parent=styles['Normal'],
        fontSize=10,
        textColor=colors.HexColor('#1a1a1a'),
        fontName='Helvetica-Bold'
    )
    
    # Goal/Progress row style
    goal_style = ParagraphStyle(
        'GoalCell',
        parent=styles['Normal'],
        fontSize=10,
        textColor=colors.HexColor('#0369a1'),
        fontName='Helvetica-Bold'
    )
    
    disclaimer_style = ParagraphStyle(
        'HydrationDisclaimer',
        parent=styles['Normal'],
        fontSize=8,
        textColor=colors.HexColor('#888888'),
        fontName='Helvetica-Oblique'
    )
    
    # Format values based on unit system
    liquid_unit = UnitConverter.get_liquid_unit(units_system)
    
    logged_fmt = UnitConverter.format_liquid(water_logged, units_system)
    foods_fmt = UnitConverter.format_liquid(water_from_foods, units_system)
    total_fmt = UnitConverter.format_liquid(total_hydration, units_system)
    
    # Build display strings
    water_logged_display = str(logged_fmt["value"])
    if avg_per_day:
        avg_fmt = UnitConverter.format_liquid(avg_per_day, units_system)
        water_logged_display = f"{logged_fmt['value']} (avg {avg_fmt['value']}/day)"
    
    table_data = [
        [Paragraph("Source", header_cell_style), Paragraph("Amount", header_cell_style), Paragraph("Unit", header_cell_style)],
    ]
    
    # Add water goal row if available
    if water_goal_ml and water_goal_ml > 0:
        goal_fmt = UnitConverter.format_liquid(water_goal_ml, units_system)
        table_data.append([Paragraph("Water Goal", goal_style), Paragraph(str(goal_fmt["value"]), goal_style), Paragraph(goal_fmt["unit"], goal_style)])
    
    table_data.extend([
        [Paragraph("Water (logged)", cell_style), Paragraph(water_logged_display, cell_style), Paragraph(logged_fmt["unit"], cell_style)],
        [Paragraph("From foods (estimated)", estimated_style), Paragraph(str(foods_fmt["value"]), estimated_style), Paragraph(foods_fmt["unit"], estimated_style)],
        [Paragraph("Total Hydration", total_style), Paragraph(str(total_fmt["value"]), total_style), Paragraph(total_fmt["unit"], total_style)],
    ])
    
    # Add progress row if goal is set
    if water_goal_ml and water_goal_ml > 0:
        progress_pct = round((water_logged / water_goal_ml) * 100) if water_logged else 0
        progress_text = f"{progress_pct}%"
        progress_color = '#22c55e' if progress_pct >= 100 else ('#f59e0b' if progress_pct >= 50 else '#ef4444')
        progress_style = ParagraphStyle(
            'ProgressCell',
            parent=styles['Normal'],
            fontSize=10,
            textColor=colors.HexColor(progress_color),
            fontName='Helvetica-Bold'
        )
        table_data.append([Paragraph("Progress (logged/goal)", cell_style), Paragraph(progress_text, progress_style), Paragraph("", cell_style)])
    
    # Create table
    hydration_table = Table(table_data, colWidths=[2.5*inch, 2*inch, 0.8*inch])
    
    # Calculate total row index dynamically
    total_row_idx = len(table_data) - 2 if water_goal_ml else len(table_data) - 1
    
    hydration_table.setStyle(TableStyle([
        # Header row
        ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#f8faf8')),
        ('FONTNAME', (0, 0), (-1, 0), 'Helvetica-Bold'),
        ('FONTSIZE', (0, 0), (-1, 0), 9),
        ('TEXTCOLOR', (0, 0), (-1, 0), colors.HexColor('#666666')),
        # All cells
        ('ALIGN', (0, 0), (0, -1), 'LEFT'),
        ('ALIGN', (1, 0), (1, -1), 'RIGHT'),
        ('ALIGN', (2, 0), (2, -1), 'LEFT'),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('TOPPADDING', (0, 0), (-1, -1), 6),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 6),
        ('LEFTPADDING', (0, 0), (-1, -1), 8),
        ('RIGHTPADDING', (0, 0), (-1, -1), 8),
        # Row separators
        ('LINEBELOW', (0, 0), (-1, -2), 0.5, colors.HexColor('#e5e7eb')),
        # Total row emphasis
        ('LINEABOVE', (0, total_row_idx), (-1, total_row_idx), 1, colors.HexColor('#d1d5db')),
        ('BACKGROUND', (0, total_row_idx), (-1, total_row_idx), colors.HexColor('#f0fdf4')),
        # Outer border
        ('BOX', (0, 0), (-1, -1), 0.5, colors.HexColor('#d1d5db')),
    ]))
    
    return [
        Paragraph("Hydration", section_style), 
        Spacer(1, 4), 
        hydration_table,
        Spacer(1, 4),
        Paragraph("Estimated from food water content. Approximations.", disclaimer_style)
    ]


def create_pdf_footer_callback(report_id: str, generated_at: str):
    """
    Create a callback function that draws the footer on every page.
    Footer: Left="NutriPilot", Center="Report ID: {report_id}", Right="Generated: {generated_at} | Version: v1.0"
    """
    from reportlab.lib.pagesizes import letter
    from reportlab.lib.colors import HexColor
    
    def draw_footer(canvas, doc):
        canvas.saveState()
        
        # Footer styling
        footer_color = HexColor('#9ca3af')  # Subtle gray
        footer_font = 'Helvetica'
        footer_size = 8
        
        # Page dimensions
        page_width, page_height = letter
        footer_y = 0.35 * inch  # Position from bottom
        
        # Draw separator line
        canvas.setStrokeColor(HexColor('#e5e7eb'))
        canvas.setLineWidth(0.5)
        canvas.line(0.5*inch, 0.5*inch, page_width - 0.5*inch, 0.5*inch)
        
        # Set footer text properties
        canvas.setFillColor(footer_color)
        canvas.setFont(footer_font, footer_size)
        
        # Left: "NutriPilot"
        canvas.drawString(0.5*inch, footer_y, "NutriPilot")
        
        # Center: "Report ID: {report_id}"
        center_text = f"Report ID: {report_id}"
        text_width = canvas.stringWidth(center_text, footer_font, footer_size)
        canvas.drawString((page_width - text_width) / 2, footer_y, center_text)
        
        # Right: "Generated: {generated_at} | Version: v1.0"
        right_text = f"Generated: {generated_at} | Version: v1.0"
        text_width = canvas.stringWidth(right_text, footer_font, footer_size)
        canvas.drawString(page_width - 0.5*inch - text_width, footer_y, right_text)
        
        canvas.restoreState()
    
    return draw_footer


# Daily PDF Generation Helper
async def generate_daily_pdf(date: str, current_user: dict):
    """Generate a 1-page daily PDF report using same data as Today view"""
    from reportlab.lib.pagesizes import letter
    from reportlab.lib import colors
    from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
    from reportlab.lib.enums import TA_CENTER
    from reportlab.lib.units import inch
    from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, KeepTogether
    
    if not date:
        raise HTTPException(status_code=400, detail="date parameter required for daily export (YYYY-MM-DD)")
    
    # Validate date format
    try:
        target_date = datetime.strptime(date, "%Y-%m-%d")
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid date format. Use YYYY-MM-DD")
    
    # Get diary entries for that day (same source as Today view)
    entries = await db.diary_entries.find({
        "user_id": current_user["user_id"],
        "date": date
    }).to_list(length=500)
    
    if not entries:
        raise HTTPException(status_code=404, detail="No daily data for selected date")
    
    # Calculate totals (same aggregation as Today view)
    # Sugar: NULL-safe sum (only include entries that have sugar data)
    sugar_values = [e.get("sugar") for e in entries if e.get("sugar") is not None]
    sugar_total = sum(sugar_values) if sugar_values else None
    
    totals = {
        "calories": 0,
        "protein": 0,
        "carbs": 0,
        "fats": 0,
        "fiber": 0,
        "sugar": sugar_total,
        "calcium": 0,
        "potassium": 0,
        "sodium": 0,
        "magnesium": 0,
        "iron": 0,
        "vitamin_c": 0,
        "vitamin_d": 0,
        "vitamin_b12": 0,
        "entry_count": len(entries)
    }
    
    for entry in entries:
        totals["calories"] += entry.get("calories", 0) or 0
        totals["protein"] += entry.get("protein", 0) or 0
        totals["carbs"] += entry.get("carbs", 0) or 0
        totals["fats"] += entry.get("fats", 0) or 0
        totals["fiber"] += entry.get("fiber", 0) or 0
        totals["calcium"] += entry.get("calcium", 0) or 0
        totals["potassium"] += entry.get("potassium", 0) or 0
        totals["sodium"] += entry.get("sodium", 0) or 0
        totals["magnesium"] += entry.get("magnesium", 0) or 0
        totals["iron"] += entry.get("iron", 0) or 0
        totals["vitamin_c"] += entry.get("vitamin_c", 0) or 0
        totals["vitamin_d"] += entry.get("vitamin_d", 0) or 0
        totals["vitamin_b12"] += entry.get("vitamin_b12", 0) or 0
    
    # Get daily note if exists
    daily_note = await db.daily_notes.find_one({
        "user_id": current_user["user_id"],
        "date": date
    }, {"_id": 0, "note_text": 1})
    
    # Get Professional Note (formerly Nutritionist Note) if exists
    professional_note = await db.nutritionist_notes.find_one({
        "user_id": current_user["user_id"],
        "date": date
    }, {"_id": 0, "note_text": 1})
    
    # Get BMI (same logic as Today view - latest BMI)
    user = await db.users.find_one({"user_id": current_user["user_id"]})
    profile = user.get("profile", {}) if user else {}
    height_cm = profile.get("height")
    units_system = profile.get("units_system", "metric")  # Get user's unit preference
    bmi_value = None
    bmi_category = None
    
    # Get user's macro targets for PDF
    targets_settings = user.get("targets_settings", {}) if user else {}
    macro_targets = targets_settings.get("macro_targets", {})
    # Sugar target: independent limit, default 50g (NOT derived from carbs)
    default_sugar_target = 50
    
    effective_targets = {
        "calories": macro_targets.get("calories_kcal") or profile.get("calorie_target"),
        "protein": macro_targets.get("protein_g") or profile.get("daily_protein_target"),
        "carbs": macro_targets.get("carbs_g") or profile.get("daily_carb_target"),
        "fat": macro_targets.get("fat_g") or profile.get("daily_fat_target"),
        "fiber": macro_targets.get("fiber_g") or profile.get("daily_fiber_target"),
        "sugar": macro_targets.get("sugar_g") or profile.get("daily_sugar_target") or default_sugar_target
    }
    
    # Get Body Fat % from profile
    body_fat_percent = profile.get("body_fat_percent")
    
    # Get Allergies from profile
    allergies = profile.get("allergens", [])
    
    # Get Water intake for this date
    water_entry = await db.water_entries.find_one(
        {"user_id": current_user["user_id"], "date": date},
        {"_id": 0}
    )
    water_ml = water_entry.get("amount_ml", 0) if water_entry else 0
    
    # Get water goal for user
    custom_water_goal = profile.get("water_goal_ml")
    weight_kg_for_goal = profile.get("weight") or profile.get("weightKg") or 0
    default_water_goal = calculate_default_water_goal_ml(weight_kg_for_goal)
    water_goal_ml = custom_water_goal if custom_water_goal else default_water_goal
    
    if height_cm:
        latest_weight = await db.weight_entries.find_one(
            {"user_id": current_user["user_id"]},
            sort=[("date", -1)]
        )
        if latest_weight:
            weight_kg = latest_weight.get("weight_kg")
            if weight_kg:
                height_m = height_cm / 100
                bmi_value = round(weight_kg / (height_m * height_m), 1)
                if bmi_value < 18.5:
                    bmi_category = "Underweight"
                elif bmi_value < 25:
                    bmi_category = "Normal"
                elif bmi_value < 30:
                    bmi_category = "Overweight"
                else:
                    bmi_category = "Obese"
    
    # %DV references (FDA)
    dv_references = {
        "calcium": 1300,
        "potassium": 4700,
        "sodium": 2300,
        "magnesium": 420,
        "iron": 18,
        "vitamin_c": 90,
        "vitamin_d": 20,
        "vitamin_b12": 2.4
    }
    
    # Generate PDF
    buffer = io.BytesIO()
    
    # Generate report ID and timestamp for footer
    import uuid
    report_id = str(uuid.uuid4())[:8].upper()
    generated_at = datetime.now().strftime('%Y-%m-%d %H:%M')
    
    # Increase bottom margin to make room for footer
    doc = SimpleDocTemplate(buffer, pagesize=letter, topMargin=0.5*inch, bottomMargin=0.75*inch)
    styles = getSampleStyleSheet()
    
    # Custom styles
    title_style = ParagraphStyle(
        'CustomTitle',
        parent=styles['Title'],
        fontSize=24,
        spaceAfter=10,
        textColor=colors.HexColor('#1a1a1a'),
        alignment=TA_CENTER
    )
    
    subtitle_style = ParagraphStyle(
        'CustomSubtitle',
        parent=styles['Normal'],
        fontSize=14,
        spaceAfter=25,
        textColor=colors.HexColor('#666666'),
        alignment=TA_CENTER
    )
    
    section_style = ParagraphStyle(
        'SectionTitle',
        parent=styles['Heading2'],
        fontSize=14,
        spaceBefore=18,
        spaceAfter=8,
        textColor=colors.HexColor('#22c55e')
    )
    
    body_style = ParagraphStyle(
        'CustomBody',
        parent=styles['Normal'],
        fontSize=11,
        spaceAfter=6,
        leading=15
    )
    
    footer_style = ParagraphStyle(
        'FooterStyle',
        parent=styles['Normal'],
        fontSize=9,
        spaceAfter=4,
        textColor=colors.HexColor('#999999'),
        alignment=TA_CENTER
    )
    
    # Summary box style
    summary_box_style = ParagraphStyle(
        'SummaryBox',
        parent=styles['Normal'],
        fontSize=10,
        textColor=colors.HexColor('#1e3a5f'),
        fontName='Helvetica-Bold'
    )
    
    story = []
    
    # Professional Header (Professional plan only - already verified by caller)
    # Use YYYY-MM-DD format for consistency with CSV exports and other report types
    formatted_date = target_date.strftime("%Y-%m-%d")
    professional_header = build_professional_pdf_header(user, "Daily", formatted_date, styles)
    story.extend(professional_header)
    
    # Header
    story.append(Paragraph("NutriPilot", title_style))
    story.append(Paragraph("Daily Report", subtitle_style))
    
    # Date
    story.append(Paragraph(f"<b>Date:</b> {formatted_date}", body_style))
    story.append(Spacer(1, 10))
    
    # === SECTION ORDER (consistent across all PDFs) ===
    # 1) Overview
    # 2) Summary Box
    # 3) Calories
    # 4) Macros
    # 5) Micronutrients
    # 6) Hydration
    # 7) Professional Notes
    
    # Pre-calculate hydration for summary box
    estimated_water_from_foods = compute_estimated_food_water_ml(entries)
    total_hydration = water_ml + estimated_water_from_foods
    
    # 1) Overview Section (keep together)
    overview_section = [
        Paragraph("Overview", section_style),
        Paragraph(f"Foods Logged: {totals['entry_count']} items", body_style),
    ]
    story.append(KeepTogether(overview_section))
    
    # 2) Summary Box (keep together) - Quick clinical overview
    summary_section = [
        Paragraph("Summary", section_style),
        Paragraph(f"Calories: {round(totals['calories'])} cal", summary_box_style),
        Paragraph(f"Protein: {round(totals['protein'], 1)}g", summary_box_style),
        Paragraph(f"Total Hydration: {UnitConverter.display_liquid(total_hydration, units_system)}", summary_box_style),
    ]
    story.append(KeepTogether(summary_section))
    
    # 3) Macros Table (includes Calories)
    macros_table_section = build_macros_table(
        totals['calories'], totals['protein'], totals['carbs'], 
        totals['fats'], totals['fiber'], styles, is_average=False, sugar=totals.get('sugar'),
        targets=effective_targets
    )
    story.append(KeepTogether(macros_table_section))
    
    # 4) Micronutrients Table
    micro_data = {
        "calcium": totals["calcium"],
        "potassium": totals["potassium"],
        "sodium": totals["sodium"],
        "magnesium": totals["magnesium"],
        "iron": totals["iron"],
        "vitamin_c": totals["vitamin_c"],
        "vitamin_d": totals["vitamin_d"],
        "vitamin_b12": totals["vitamin_b12"],
    }
    micro_table_section = build_micronutrients_table(micro_data, dv_references, styles)
    story.append(KeepTogether(micro_table_section))
    
    # 6) Hydration Table
    hydration_table_section = build_hydration_table(
        water_ml, estimated_water_from_foods, total_hydration, styles,
        units_system=units_system, water_goal_ml=water_goal_ml
    )
    story.append(KeepTogether(hydration_table_section))
    
    # Note: BMI intentionally excluded from Daily report (not a daily metric)
    # BMI is shown in Weekly, Monthly, Yearly reports only
    
    # Body Fat % Section (if present, keep together)
    if body_fat_percent:
        body_metrics_section = [
            Paragraph("Body Metrics", section_style),
            Paragraph(f"Body Fat: {body_fat_percent}%", body_style),
            Paragraph("<i>Estimated value. For accuracy use DEXA / InBody.</i>", footer_style),
        ]
        story.append(KeepTogether(body_metrics_section))
    
    # Allergies Section (if present, keep together)
    if allergies and len(allergies) > 0:
        allergies_text = ", ".join([a.capitalize() for a in allergies])
        allergies_section = [
            Paragraph("Allergies", section_style),
            Paragraph(allergies_text, body_style),
        ]
        story.append(KeepTogether(allergies_section))
    
    # 7) Professional Notes Section (if present, keep together)
    if professional_note and professional_note.get("note_text"):
        pro_note_text = professional_note.get("note_text", "").replace("\n", "<br/>")
        pro_notes_section = [
            Paragraph("Professional Note", section_style),
            Paragraph(pro_note_text, body_style),
        ]
        story.append(KeepTogether(pro_notes_section))
    
    # Daily Notes Section (if exists, keep together)
    if daily_note and daily_note.get("note_text"):
        note_text = daily_note.get("note_text", "").replace("\n", "<br/>")
        daily_notes_section = [
            Paragraph("Daily Notes", section_style),
            Paragraph(note_text, body_style),
        ]
        story.append(KeepTogether(daily_notes_section))
    
    # Footer (keep together at bottom)
    story.append(Spacer(1, 30))
    now = datetime.now()
    footer_section = [
        Paragraph(f"Snapshot: Daily (computed from logs on that date)", footer_style),
    ]
    story.append(KeepTogether(footer_section))
    
    # Build PDF with footer on every page
    footer_callback = create_pdf_footer_callback(report_id, generated_at)
    doc.build(story, onFirstPage=footer_callback, onLaterPages=footer_callback)
    buffer.seek(0)
    
    filename = f"nutripilot_daily_{date}.pdf"
    
    return StreamingResponse(
        buffer,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Access-Control-Expose-Headers": "Content-Disposition"
        }
    )


@app.get("/api/export/pdf")
async def export_pdf(
    request: Request,
    type: str,
    weekStart: str = None,
    month: str = None,
    year: int = None,
    date: str = None,
    clientId: str = None,  # Optional: for professionals exporting client data
    client_request_id: str = None,  # Optional: for idempotency
    current_user: dict = Depends(get_current_user)
):
    """
    Export report snapshot as PDF.
    
    Access control:
    - Personal users with 'professional' subscription tier: export their OWN data
    - Professional role users: MUST pass clientId to export linked client data
    
    Types: daily, weekly, monthly, yearly
    
    REGRESSION TEST CHECKLIST:
    - Personal: daily/weekly/monthly/yearly PDF opens for users with professional plan
    - Professional: client PDF opens via /api/professional/clients/{id}/export/pdf
    - CSV still works for both Personal and Professional
    """
    user_id = current_user["user_id"]
    unit_system = current_user.get("unit_system", "metric")
    
    # Rate limit: max 3 exports per 60 seconds per user
    allowed, remaining = check_pdf_rate_limit(user_id)
    if not allowed:
        raise HTTPException(
            status_code=429,
            detail={
                "code": "PDF_RATE_LIMIT",
                "message": "Too many exports. Please wait a minute."
            }
        )
    
    # Build date_param for caching
    date_param = date or weekStart or month or str(year) or "unknown"
    
    # Check PDF cache first (10 min TTL)
    cached_pdf, cache_hit = await get_cached_pdf(
        user_id=user_id,
        report_type=type,
        date_param=date_param,
        unit_system=unit_system,
        client_id=clientId
    )
    if cache_hit and cached_pdf:
        logger.info(f"[PDF Export] cache_hit=true user={user_id} type={type}")
        # Determine filename
        filename = f"nutripilot_{type}_{date_param}.pdf"
        return StreamingResponse(
            iter([cached_pdf]),
            media_type="application/pdf",
            headers={
                "Content-Disposition": f'attachment; filename="{filename}"',
                "Access-Control-Expose-Headers": "Content-Disposition",
                "X-Cache": "HIT"
            }
        )
    
    # Acquire lock to prevent duplicate concurrent generations
    lock_key = make_pdf_lock_key(user_id, type, date_param, clientId)
    if not acquire_pdf_lock(lock_key):
        logger.info(f"[PDF Export] Generation in-flight for {lock_key}")
        return JSONResponse(
            content={
                "status": "in_progress",
                "message": "PDF generation already in progress. Please wait a moment.",
                "lock_key": lock_key
            },
            status_code=202
        )
    
    # CRITICAL: Wrap entire PDF generation in try/finally to ALWAYS release lock
    try:
        # Idempotency check: if client_request_id provided, check cache
        if client_request_id:
            cached_response, idem_hit = await get_pdf_idempotency(user_id, client_request_id)
            if idem_hit and cached_response:
                logger.info(f"[PDF Export] Idempotency hit for user={user_id}, request_id={client_request_id}")
                return JSONResponse(
                    content={
                        "status": "already_processed",
                    "message": "This export request was already processed. Please download from your previous request.",
                    "client_request_id": client_request_id
                },
                status_code=200
            )
        
        logger.info(f"[PDF Export] cache_hit=false user={user_id} type={type}")
        
        # DEBUG LOGGING
        print(f"[PDF Export] Request: userId={user_id}, type={type}, clientId={clientId}")
    
        # Professional-only check (subscription tier OR professional role)
        is_professional = await check_professional_status(user_id)
        is_professional_role = current_user.get("role") == "professional"
        print(f"[PDF Export] isProfessional={is_professional}, isProfessionalRole={is_professional_role}")
        
        # Determine target user for PDF generation
        target_user_id = user_id
        target_user = current_user
        
        # If professional role user, they MUST provide clientId (they don't have personal data)
        if is_professional_role:
            if not clientId:
                raise HTTPException(status_code=400, detail="clientId required for professional accounts")
            print(f"[PDF Export] Professional requesting client data for clientId={clientId}")
            client = await verify_client_ownership(current_user["user_id"], clientId)
            target_user_id = clientId
            target_user = {
                "user_id": clientId,
                "email": client.get("email"),
                "name": client.get("name")
            }
            print(f"[PDF Export] Ownership verified, generating PDF for client: {client.get('name')}")
        else:
            # Personal user - must have paid subscription tier (Advanced or Professional) to export
            has_paid_access = await check_paid_access(user_id)
            if not has_paid_access:
                raise HTTPException(status_code=403, detail="Upgrade to Advanced")
            # Personal users export their OWN data, clientId is ignored
            print(f"[PDF Export] Personal user exporting own data, user_id={user_id}")
        
        # Validate type and get snapshot
        valid_types = ["daily", "weekly", "monthly", "yearly"]
        if type not in valid_types:
            raise HTTPException(status_code=400, detail=f"Invalid export type. Valid types: {', '.join(valid_types)}")
        
        # Handle daily PDF export separately
        if type == "daily":
            print(f"[PDF Export] Generating daily PDF for date={date}, target_user_id={target_user_id}")
            return await generate_daily_pdf(date, target_user)
        
        snapshot = None
        period_label = ""
        filename = ""
        
        # For professional client exports, always use live data (skip snapshot lookup)
        use_live_data = is_professional_role and clientId
        
        if type == "weekly":
            if not weekStart:
                raise HTTPException(status_code=400, detail="weekStart parameter required for weekly export")
            if not use_live_data:
                snapshot = await db.weekly_report_snapshots.find_one({
                    "user_id": target_user_id,
                    "week_start": weekStart
                }, {"_id": 0})
            period_label = f"Week of {weekStart}"
            filename = f"metrya_weekly_{weekStart}.pdf"
        
        elif type == "monthly":
            if not month:
                raise HTTPException(status_code=400, detail="month parameter required for monthly export (YYYY-MM)")
            if not use_live_data:
                snapshot = await db.monthly_report_snapshots.find_one({
                    "user_id": target_user_id,
                    "month": month
                }, {"_id": 0})
            period_label = f"Monthly Report: {month}"
            filename = f"metrya_monthly_{month}.pdf"
        
        elif type == "yearly":
            if not year:
                raise HTTPException(status_code=400, detail="year parameter required for yearly export")
            if not use_live_data:
                snapshot = await db.yearly_report_snapshots.find_one({
                    "user_id": target_user_id,
                    "year": year
                }, {"_id": 0})
            period_label = f"Yearly Report: {year}"
            filename = f"metrya_yearly_{year}.pdf"
        
        if not snapshot:
            # Generate data directly from diary entries (always for professional client exports, or when snapshot doesn't exist)
            if use_live_data:
                print(f"[PDF Export] Professional client export - using live data for {type}")
            else:
                print(f"[PDF Export] No snapshot found for {type}, generating from diary entries...")
            
            # Enhanced debug logging for diary entry queries
            if DEBUG_MODE:
                logger.info(f"[PDF Export DEBUG] Querying diary_entries for user_id={target_user_id}")
            
            if type == "weekly":
                week_end = (datetime.strptime(weekStart, "%Y-%m-%d") + timedelta(days=6)).strftime("%Y-%m-%d")
                if DEBUG_MODE:
                    logger.info(f"[PDF Export DEBUG] Weekly query: date >= {weekStart} AND date <= {week_end}")
                entries = await db.diary_entries.find({
                    "user_id": target_user_id,
                    "date": {"$gte": weekStart, "$lte": week_end}
                }).to_list(1000)
            elif type == "monthly":
                year_m, month_m = int(month.split("-")[0]), int(month.split("-")[1])
                from calendar import monthrange
                last_day = monthrange(year_m, month_m)[1]
                start_date = f"{month}-01"
                end_date = f"{month}-{last_day:02d}"
                if DEBUG_MODE:
                    logger.info(f"[PDF Export DEBUG] Monthly query: date >= {start_date} AND date <= {end_date}")
                entries = await db.diary_entries.find({
                    "user_id": target_user_id,
                    "date": {"$gte": start_date, "$lte": end_date}
                }).to_list(5000)
            elif type == "yearly":
                start_date = f"{year}-01-01"
                end_date = f"{year}-12-31"
                if DEBUG_MODE:
                    logger.info(f"[PDF Export DEBUG] Yearly query: date >= {start_date} AND date <= {end_date}")
                entries = await db.diary_entries.find({
                    "user_id": target_user_id,
                    "date": {"$gte": start_date, "$lte": end_date}
                }).to_list(10000)
            else:
                entries = []
            
            # Debug: Log query results
            if DEBUG_MODE:
                logger.info(f"[PDF Export DEBUG] Query returned {len(entries)} entries")
                if entries:
                    sample_dates = sorted(set(e.get("date") for e in entries[:5] if e.get("date")))
                    logger.info(f"[PDF Export DEBUG] Sample entry dates: {sample_dates}")
                else:
                    # Extra debug: check if ANY entries exist for this user
                    total_entries = await db.diary_entries.count_documents({"user_id": target_user_id})
                    logger.info(f"[PDF Export DEBUG] NO entries found in range. Total entries for user: {total_entries}")
                    if total_entries > 0:
                        first_entry = await db.diary_entries.find_one({"user_id": target_user_id}, {"_id": 0, "date": 1})
                        last_entry = await db.diary_entries.find_one({"user_id": target_user_id}, {"_id": 0, "date": 1}, sort=[("date", -1)])
                        logger.info(f"[PDF Export DEBUG] User's date range: first={first_entry}, last={last_entry}")
            
            if not entries:
                # Check if user has ANY diary entries (in a different date range)
                total_entries = await db.diary_entries.count_documents({"user_id": target_user_id})
                if total_entries > 0:
                    # User has data, but not in this range - provide helpful message
                    first_entry = await db.diary_entries.find_one({"user_id": target_user_id}, {"_id": 0, "date": 1}, sort=[("date", 1)])
                    last_entry = await db.diary_entries.find_one({"user_id": target_user_id}, {"_id": 0, "date": 1}, sort=[("date", -1)])
                    first_date = first_entry.get("date") if first_entry else "unknown"
                    last_date = last_entry.get("date") if last_entry else "unknown"
                    raise HTTPException(
                        status_code=404, 
                        detail=f"No diary entries found for the requested {type} period. This user has {total_entries} entries from {first_date} to {last_date}. Try selecting a different date range."
                    )
                else:
                    raise HTTPException(status_code=404, detail=f"No diary entries found for the specified {type} period")
            
            # Calculate aggregated data (including micronutrients)
            daily_data = {}
            for entry in entries:
                day = entry.get("date")
                if not day:
                    continue
                if day not in daily_data:
                    daily_data[day] = {
                        "calories": 0, "protein": 0, "carbs": 0, "fats": 0, "fiber": 0,
                        "sodium": 0, "potassium": 0, "calcium": 0, "iron": 0,
                        "magnesium": 0, "vitamin_c": 0, "vitamin_d": 0, "vitamin_b12": 0
                    }
                daily_data[day]["calories"] += entry.get("calories", 0) or 0
                daily_data[day]["protein"] += entry.get("protein", 0) or 0
                daily_data[day]["carbs"] += entry.get("carbs", 0) or 0
                daily_data[day]["fats"] += entry.get("fats", 0) or 0
                daily_data[day]["fiber"] += entry.get("fiber", 0) or 0
                # Micronutrients
                daily_data[day]["sodium"] += entry.get("sodium", 0) or 0
                daily_data[day]["potassium"] += entry.get("potassium", 0) or 0
                daily_data[day]["calcium"] += entry.get("calcium", 0) or 0
                daily_data[day]["iron"] += entry.get("iron", 0) or 0
                daily_data[day]["magnesium"] += entry.get("magnesium", 0) or 0
                daily_data[day]["vitamin_c"] += entry.get("vitamin_c", 0) or 0
                daily_data[day]["vitamin_d"] += entry.get("vitamin_d", 0) or 0
                daily_data[day]["vitamin_b12"] += entry.get("vitamin_b12", 0) or 0
            
            days_with_data = len(daily_data)
            total_cals = sum(d["calories"] for d in daily_data.values())
            total_protein = sum(d["protein"] for d in daily_data.values())
            total_carbs = sum(d["carbs"] for d in daily_data.values())
            total_fats = sum(d["fats"] for d in daily_data.values())
            total_fiber = sum(d["fiber"] for d in daily_data.values())
            
            # Micronutrient totals
            total_sodium = sum(d["sodium"] for d in daily_data.values())
            total_potassium = sum(d["potassium"] for d in daily_data.values())
            total_calcium = sum(d["calcium"] for d in daily_data.values())
            total_iron = sum(d["iron"] for d in daily_data.values())
            total_magnesium = sum(d["magnesium"] for d in daily_data.values())
            total_vitamin_c = sum(d["vitamin_c"] for d in daily_data.values())
            total_vitamin_d = sum(d["vitamin_d"] for d in daily_data.values())
            total_vitamin_b12 = sum(d["vitamin_b12"] for d in daily_data.values())
            
            # Count days with any micronutrient data
            days_with_micro = sum(1 for d in daily_data.values() if any([
                d.get("sodium", 0), d.get("potassium", 0), d.get("calcium", 0), d.get("iron", 0),
                d.get("magnesium", 0), d.get("vitamin_c", 0), d.get("vitamin_d", 0), d.get("vitamin_b12", 0)
            ]))
            
            # Create snapshot structure for PDF generation
            snapshot = {
                "overview": {
                    "week_label": f"{weekStart} to {(datetime.strptime(weekStart, '%Y-%m-%d') + timedelta(days=6)).strftime('%Y-%m-%d')}" if type == "weekly" else "",
                    "days_tracked": days_with_data
                },
                "averages": {
                    "calories": round(total_cals / days_with_data, 1) if days_with_data else 0,
                    "protein": round(total_protein / days_with_data, 1) if days_with_data else 0,
                    "carbs": round(total_carbs / days_with_data, 1) if days_with_data else 0,
                    "fats": round(total_fats / days_with_data, 1) if days_with_data else 0,
                    "fiber": round(total_fiber / days_with_data, 1) if days_with_data else 0,
                },
                "micronutrients": {
                    "sodium": round(total_sodium / days_with_micro, 1) if days_with_micro else 0,
                    "potassium": round(total_potassium / days_with_micro, 1) if days_with_micro else 0,
                    "calcium": round(total_calcium / days_with_micro, 1) if days_with_micro else 0,
                    "iron": round(total_iron / days_with_micro, 2) if days_with_micro else 0,
                    "magnesium": round(total_magnesium / days_with_micro, 1) if days_with_micro else 0,
                    "vitamin_c": round(total_vitamin_c / days_with_micro, 1) if days_with_micro else 0,
                    "vitamin_d": round(total_vitamin_d / days_with_micro, 2) if days_with_micro else 0,
                    "vitamin_b12": round(total_vitamin_b12 / days_with_micro, 2) if days_with_micro else 0,
                    "days_with_data": days_with_micro
                },
                "days_logged": days_with_data,
                "daily_data": daily_data
            }
            print(f"[PDF Export] Generated snapshot from {len(entries)} diary entries, {days_with_data} days, {days_with_micro} days with micro")
        
        print(f"[PDF Export] Snapshot found/generated, creating PDF...")
    
        # Generate PDF
        buffer = io.BytesIO()
    
        # Generate report ID and timestamp for footer
        import uuid
        report_id = str(uuid.uuid4())[:8].upper()
        generated_at = datetime.now().strftime('%Y-%m-%d %H:%M')
    
        # Increase bottom margin to make room for footer
        doc = SimpleDocTemplate(buffer, pagesize=letter, topMargin=0.5*inch, bottomMargin=0.75*inch)
        styles = getSampleStyleSheet()
    
        # Custom styles
        title_style = ParagraphStyle(
            'CustomTitle',
            parent=styles['Title'],
            fontSize=24,
            spaceAfter=20,
            textColor=colors.HexColor('#1a1a1a'),
            alignment=TA_CENTER
        )
    
        subtitle_style = ParagraphStyle(
            'CustomSubtitle',
            parent=styles['Normal'],
            fontSize=14,
            spaceAfter=30,
            textColor=colors.HexColor('#666666'),
            alignment=TA_CENTER
        )
    
        section_style = ParagraphStyle(
            'SectionTitle',
            parent=styles['Heading2'],
            fontSize=14,
            spaceBefore=20,
            spaceAfter=10,
            textColor=colors.HexColor('#22c55e')
        )
    
        body_style = ParagraphStyle(
            'CustomBody',
            parent=styles['Normal'],
            fontSize=11,
            spaceAfter=8,
            leading=16
        )
    
        # Fetch user for professional header
        user = await db.users.find_one({"user_id": target_user_id})
        user_profile = user.get("profile", {}) if user else {}
        units_system = user_profile.get("units_system", "metric")  # Get user's unit preference
    
        # Get water goal for user
        custom_water_goal = user_profile.get("water_goal_ml")
        weight_kg_for_goal = user_profile.get("weight") or user_profile.get("weightKg") or 0
        default_water_goal = calculate_default_water_goal_ml(weight_kg_for_goal)
        water_goal_ml = custom_water_goal if custom_water_goal else default_water_goal
    
        # Determine date range for header (consistent with CSV export format)
        if type == "daily":
            # Daily: show single date
            date_range = date if date else today
        elif type == "weekly":
            # Weekly: show From-To range
            week_start_dt = datetime.strptime(weekStart, "%Y-%m-%d")
            week_end_dt = week_start_dt + timedelta(days=6)
            date_range = f"From: {weekStart}  To: {week_end_dt.strftime('%Y-%m-%d')}"
        elif type == "monthly":
            # Monthly: show From-To range (first to last day of month)
            year_m, month_m = int(month.split("-")[0]), int(month.split("-")[1])
            from calendar import monthrange
            last_day = monthrange(year_m, month_m)[1]
            month_start = f"{month}-01"
            month_end = f"{month}-{last_day:02d}"
            date_range = f"From: {month_start}  To: {month_end}"
        elif type == "yearly":
            # Yearly: show From-To range (Jan 1 to Dec 31)
            date_range = f"From: {year}-01-01  To: {year}-12-31"
        else:
            date_range = ""
    
        story = []
    
        # Professional Header (Professional plan only - already verified by caller)
        professional_header = build_professional_pdf_header(user, type.capitalize(), date_range, styles)
        story.extend(professional_header)
    
        # Header
        story.append(Paragraph("NutriPilot", title_style))
        story.append(Paragraph(period_label, subtitle_style))
    
        # Add sections based on snapshot data
        if type == "weekly":
            # Overview section
            overview = snapshot.get("overview", {})
            # Compute all data from diary entries (single source of truth)
            week_end = (datetime.strptime(weekStart, "%Y-%m-%d") + timedelta(days=6)).strftime("%Y-%m-%d")
        
            # Get all diary entries for this week
            entries = await db.diary_entries.find({
                "user_id": target_user_id,
                "date": {"$gte": weekStart, "$lte": week_end}
            }).to_list(length=1000)
        
            # Aggregate by day
            daily_data = {}
            for entry in entries:
                day = entry.get("date")
                if not day:
                    continue
                if day not in daily_data:
                    daily_data[day] = {
                        "calories": 0, "protein": 0, "carbs": 0, "fats": 0, "fiber": 0, "sugar": None,
                        "has_macro_data": False
                    }
                daily_data[day]["calories"] += entry.get("calories", 0) or 0
                daily_data[day]["protein"] += entry.get("protein", 0) or 0
                daily_data[day]["carbs"] += entry.get("carbs", 0) or 0
                daily_data[day]["fats"] += entry.get("fats", 0) or 0
                daily_data[day]["fiber"] += entry.get("fiber", 0) or 0
                # Sugar: sum only if present (NULL-safe)
                entry_sugar = entry.get("sugar")
                if entry_sugar is not None:
                    if daily_data[day]["sugar"] is None:
                        daily_data[day]["sugar"] = 0
                    daily_data[day]["sugar"] += entry_sugar
                if entry.get("calories") or entry.get("protein") or entry.get("carbs") or entry.get("fats"):
                    daily_data[day]["has_macro_data"] = True
        
            days_with_data = len([d for d in daily_data.values() if d.get("has_macro_data")])
        
            # Compute micronutrients using same function as app
            micro_avg = await compute_weekly_micronutrients(target_user_id, weekStart, week_end)
            micro_days = micro_avg.get("days_with_data", 0)
        
            # Use the greater of the two for "days tracked" (some days may have macros but no micros or vice versa)
            total_days_tracked = max(days_with_data, micro_days)
        
            # Pre-calculate hydration for Summary Box
            water_entries = await db.water_entries.find({
                "user_id": target_user_id,
                "date": {"$gte": weekStart, "$lte": week_end}
            }, {"_id": 0}).to_list(length=7)
            water_total_logged = sum(e.get("amount_ml", 0) for e in water_entries)
            water_days = len([e for e in water_entries if e.get("amount_ml", 0) > 0])
        
            week_entries = await db.diary_entries.find({
                "user_id": target_user_id,
                "date": {"$gte": weekStart, "$lte": week_end}
            }).to_list(length=500)
            estimated_water_from_foods = compute_estimated_food_water_ml(week_entries)
            total_hydration = water_total_logged + estimated_water_from_foods
        
            # Pre-calculate averages for Summary Box
            avg_cals = 0
            avg_protein = 0
            if days_with_data > 0:
                total_cals = sum(d["calories"] for d in daily_data.values())
                total_protein = sum(d["protein"] for d in daily_data.values())
                avg_cals = round(total_cals / days_with_data, 1)
                avg_protein = round(total_protein / days_with_data, 1)
        
            # Summary box style
            summary_box_style = ParagraphStyle(
                'SummaryBox',
                parent=styles['Normal'],
                fontSize=10,
                textColor=colors.HexColor('#1e3a5f'),
                fontName='Helvetica-Bold'
            )
        
            # === SECTION ORDER (consistent across all PDFs) ===
            # 1) Overview
            # 2) Summary Box
            # 3) Calories
            # 4) Macros
            # 5) Micronutrients
            # 6) Hydration
            # 7) Professional Notes
        
            # 1) Overview (keep together)
            overview = snapshot.get("overview", {})
            overview_section = [
                Paragraph("Overview", section_style),
                Paragraph(f"Week: {overview.get('week_label', f'{weekStart} to {week_end}')}", body_style),
                Paragraph(f"Days Tracked: {total_days_tracked} / 7", body_style),
            ]
            story.append(KeepTogether(overview_section))
        
            # 2) Summary Box (keep together) - Quick clinical overview
            summary_section = [
                Paragraph("Summary", section_style),
                Paragraph(f"Avg Calories: {avg_cals} cal/day", summary_box_style),
                Paragraph(f"Avg Protein: {avg_protein}g/day", summary_box_style),
                Paragraph(f"Total Hydration: {UnitConverter.display_liquid(total_hydration, units_system)}", summary_box_style),
            ]
            story.append(KeepTogether(summary_section))
        
            # 3) Macros Table (with Calories)
            if days_with_data > 0:
                total_carbs = sum(d["carbs"] for d in daily_data.values())
                total_fats = sum(d["fats"] for d in daily_data.values())
                total_fiber = sum(d["fiber"] for d in daily_data.values())
                # Sugar: NULL-safe average (only days with sugar data)
                sugar_values = [d["sugar"] for d in daily_data.values() if d.get("sugar") is not None]
                avg_sugar = round(sum(sugar_values) / len(sugar_values), 1) if sugar_values else None
            
                avg_carbs = round(total_carbs / days_with_data, 1)
                avg_fats = round(total_fats / days_with_data, 1)
                avg_fiber = round(total_fiber / days_with_data, 1)
            
                macros_table_section = build_macros_table(
                    avg_cals, avg_protein, avg_carbs, avg_fats, avg_fiber, styles, is_average=True, sugar=avg_sugar
                )
                story.append(KeepTogether(macros_table_section))
            else:
                # No macro data (keep together)
                no_data_section = [
                    Paragraph("Calories & Macros", section_style),
                    Paragraph("No sufficient data to calculate calorie and macro averages.", body_style),
                ]
                story.append(KeepTogether(no_data_section))
        
            # 5) Micronutrients Table
            if micro_days > 0:
                # DV references for weekly
                dv_references = {
                    "calcium": 1300, "potassium": 4700, "sodium": 2300, "magnesium": 420,
                    "iron": 18, "vitamin_c": 90, "vitamin_d": 20, "vitamin_b12": 2.4
                }
                micro_table_section = build_micronutrients_table(
                    micro_avg, dv_references, styles, 
                    days_note=f"(Based on {micro_days} logged day(s) with micronutrient data.)"
                )
                story.append(KeepTogether(micro_table_section))
        
            # Weight section (keep together)
            weight = snapshot.get("weight_progress", {})
            if weight.get("start_weight") or weight.get("end_weight"):
                weight_section = [Paragraph("Weight Progress", section_style)]
                if weight.get("start_weight"):
                    weight_section.append(Paragraph(f"Start: {weight.get('start_weight')} kg", body_style))
                if weight.get("end_weight"):
                    weight_section.append(Paragraph(f"End: {weight.get('end_weight')} kg", body_style))
                if weight.get("change"):
                    weight_section.append(Paragraph(f"Change: {weight.get('change')} kg", body_style))
                # BMI (human-readable)
                bmi_data = snapshot.get("bmi")
                if bmi_data:
                    bmi_value = bmi_data.get("value") if isinstance(bmi_data, dict) else bmi_data
                    if bmi_value:
                        bmi_category = "Underweight" if bmi_value < 18.5 else "Normal" if bmi_value < 25 else "Overweight" if bmi_value < 30 else "Obese"
                        weight_section.append(Paragraph(f"BMI: {bmi_value} ({bmi_category})", body_style))
                story.append(KeepTogether(weight_section))
        
            # 6) Hydration Table
            water_avg_per_day = round(water_total_logged / water_days) if water_days > 0 else None
            hydration_table_section = build_hydration_table(
                water_total_logged, estimated_water_from_foods, total_hydration, styles,
                avg_per_day=water_avg_per_day, units_system=units_system, water_goal_ml=water_goal_ml
            )
            story.append(KeepTogether(hydration_table_section))
    
        elif type == "monthly":
            # Compute all data from diary entries (single source of truth)
            entries = await db.diary_entries.find({
                "user_id": target_user_id,
                "date": {"$regex": f"^{month}"}
            }).to_list(length=5000)
        
            # Aggregate by day
            daily_data = {}
            for entry in entries:
                day = entry.get("date")
                if not day:
                    continue
                if day not in daily_data:
                    daily_data[day] = {
                        "calories": 0, "protein": 0, "carbs": 0, "fats": 0, "fiber": 0, "sugar": None,
                        "has_macro_data": False
                    }
                daily_data[day]["calories"] += entry.get("calories", 0) or 0
                daily_data[day]["protein"] += entry.get("protein", 0) or 0
                daily_data[day]["carbs"] += entry.get("carbs", 0) or 0
                daily_data[day]["fats"] += entry.get("fats", 0) or 0
                daily_data[day]["fiber"] += entry.get("fiber", 0) or 0
                # Sugar: sum only if present (NULL-safe)
                entry_sugar = entry.get("sugar")
                if entry_sugar is not None:
                    if daily_data[day]["sugar"] is None:
                        daily_data[day]["sugar"] = 0
                    daily_data[day]["sugar"] += entry_sugar
                if entry.get("calories") or entry.get("protein") or entry.get("carbs") or entry.get("fats"):
                    daily_data[day]["has_macro_data"] = True
        
            days_with_data = len([d for d in daily_data.values() if d.get("has_macro_data")])
        
            # Compute micronutrients using same function as app
            micro_avg = await compute_monthly_micronutrients(target_user_id, month)
            micro_days = micro_avg.get("days_with_data", 0)
        
            # Use the greater of the two for "days tracked"
            total_days_tracked = max(days_with_data, micro_days)
            overview = snapshot.get("overview", {})
            days_in_month = overview.get('days_in_month', 30)
        
            # Pre-calculate hydration for Summary Box
            water_entries = await db.water_entries.find({
                "user_id": target_user_id,
                "date": {"$regex": f"^{month}"}
            }, {"_id": 0}).to_list(length=31)
            water_total_logged = sum(e.get("amount_ml", 0) for e in water_entries)
            water_days = len([e for e in water_entries if e.get("amount_ml", 0) > 0])
            estimated_water_from_foods = compute_estimated_food_water_ml(entries)
            total_hydration = water_total_logged + estimated_water_from_foods
        
            # Pre-calculate averages for Summary Box
            avg_cals = 0
            avg_protein = 0
            avg_carbs = 0
            avg_fats = 0
            avg_fiber = 0
            avg_sugar = None
            if days_with_data > 0:
                total_cals = sum(d["calories"] for d in daily_data.values())
                total_protein = sum(d["protein"] for d in daily_data.values())
                total_carbs = sum(d["carbs"] for d in daily_data.values())
                total_fats = sum(d["fats"] for d in daily_data.values())
                total_fiber = sum(d["fiber"] for d in daily_data.values())
                # Sugar: NULL-safe average (only days with sugar data)
                sugar_values = [d["sugar"] for d in daily_data.values() if d.get("sugar") is not None]
                avg_sugar = round(sum(sugar_values) / len(sugar_values), 1) if sugar_values else None
                avg_cals = round(total_cals / days_with_data, 1)
                avg_protein = round(total_protein / days_with_data, 1)
                avg_carbs = round(total_carbs / days_with_data, 1)
                avg_fats = round(total_fats / days_with_data, 1)
                avg_fiber = round(total_fiber / days_with_data, 1)
        
            # Summary box style
            summary_box_style = ParagraphStyle(
                'SummaryBox',
                parent=styles['Normal'],
                fontSize=10,
                textColor=colors.HexColor('#1e3a5f'),
                fontName='Helvetica-Bold'
            )
        
            # === SECTION ORDER (consistent across all PDFs) ===
            # 1) Overview
            # 2) Summary Box
            # 3) Calories
            # 4) Macros
            # 5) Micronutrients
            # 6) Hydration
            # 7) Professional Notes
        
            # 1) Overview (keep together)
            overview_section = [
                Paragraph("Overview", section_style),
                Paragraph(f"Month: {overview.get('month_label', snapshot.get('month', 'N/A'))}", body_style),
                Paragraph(f"Days Tracked: {total_days_tracked} / {days_in_month}", body_style),
            ]
            story.append(KeepTogether(overview_section))
        
            # 2) Summary Box (keep together) - Quick clinical overview
            summary_section = [
                Paragraph("Summary", section_style),
                Paragraph(f"Avg Calories: {avg_cals} cal/day", summary_box_style),
                Paragraph(f"Avg Protein: {avg_protein}g/day", summary_box_style),
                Paragraph(f"Total Hydration: {UnitConverter.display_liquid(total_hydration, units_system)}", summary_box_style),
            ]
            story.append(KeepTogether(summary_section))
        
            # 3) Macros Table (with Calories)
            if days_with_data > 0:
                macros_table_section = build_macros_table(
                    avg_cals, avg_protein, avg_carbs, avg_fats, avg_fiber, styles, is_average=True, sugar=avg_sugar
                )
                story.append(KeepTogether(macros_table_section))
            else:
                # No macro data (keep together)
                no_data_section = [
                    Paragraph("Calories & Macros", section_style),
                    Paragraph("No sufficient data to calculate calorie and macro averages.", body_style),
                ]
                story.append(KeepTogether(no_data_section))
        
            # 5) Micronutrients Table
            if micro_days > 0:
                dv_references = {
                    "calcium": 1300, "potassium": 4700, "sodium": 2300, "magnesium": 420,
                    "iron": 18, "vitamin_c": 90, "vitamin_d": 20, "vitamin_b12": 2.4
                }
                micro_table_section = build_micronutrients_table(
                    micro_avg, dv_references, styles,
                    days_note=f"(Based on {micro_days} logged day(s) with micronutrient data.)"
                )
                story.append(KeepTogether(micro_table_section))
        
            # BMI (human-readable) - keep together if present
            bmi_data = snapshot.get("bmi")
            if bmi_data:
                bmi_value = bmi_data.get("value") if isinstance(bmi_data, dict) else bmi_data
                if bmi_value:
                    bmi_category = "Underweight" if bmi_value < 18.5 else "Normal" if bmi_value < 25 else "Overweight" if bmi_value < 30 else "Obese"
                    bmi_section = [
                        Paragraph("BMI", section_style),
                        Paragraph(f"BMI: {bmi_value} ({bmi_category})", body_style),
                    ]
                    story.append(KeepTogether(bmi_section))
        
            # 6) Hydration Table
            water_avg_per_day = round(water_total_logged / water_days) if water_days > 0 else None
            hydration_table_section = build_hydration_table(
                water_total_logged, estimated_water_from_foods, total_hydration, styles,
                avg_per_day=water_avg_per_day, units_system=units_system, water_goal_ml=water_goal_ml
            )
            story.append(KeepTogether(hydration_table_section))
    
        elif type == "yearly":
            # Compute all data from diary entries (single source of truth)
            year_start = f"{year}-01-01"
            year_end = f"{year}-12-31"
        
            entries = await db.diary_entries.find({
                "user_id": target_user_id,
                "date": {"$gte": year_start, "$lte": year_end}
            }).to_list(length=50000)
        
            # Aggregate by day
            daily_data = {}
            months_with_data = set()
            for entry in entries:
                day = entry.get("date")
                if not day:
                    continue
                if day not in daily_data:
                    daily_data[day] = {
                        "calories": 0, "protein": 0, "carbs": 0, "fats": 0, "fiber": 0, "sugar": None,
                        "has_macro_data": False
                    }
                daily_data[day]["calories"] += entry.get("calories", 0) or 0
                daily_data[day]["protein"] += entry.get("protein", 0) or 0
                daily_data[day]["carbs"] += entry.get("carbs", 0) or 0
                daily_data[day]["fats"] += entry.get("fats", 0) or 0
                daily_data[day]["fiber"] += entry.get("fiber", 0) or 0
                # Sugar: sum only if present (NULL-safe)
                entry_sugar = entry.get("sugar")
                if entry_sugar is not None:
                    if daily_data[day]["sugar"] is None:
                        daily_data[day]["sugar"] = 0
                    daily_data[day]["sugar"] += entry_sugar
                if entry.get("calories") or entry.get("protein") or entry.get("carbs") or entry.get("fats"):
                    daily_data[day]["has_macro_data"] = True
                    months_with_data.add(day[:7])  # YYYY-MM
        
            days_with_data = len([d for d in daily_data.values() if d.get("has_macro_data")])
        
            # Compute micronutrients using same function as app
            micro_avg = await compute_yearly_micronutrients(target_user_id, year)
            micro_days = micro_avg.get("days_with_data", 0)
        
            # Use the greater of the two for "days tracked"
            total_days_tracked = max(days_with_data, micro_days)
        
            # Pre-calculate hydration for Summary Box
            water_entries = await db.water_entries.find({
                "user_id": target_user_id,
                "date": {"$gte": year_start, "$lte": year_end}
            }, {"_id": 0}).to_list(length=366)
            water_total_logged = sum(e.get("amount_ml", 0) for e in water_entries)
            water_days = len([e for e in water_entries if e.get("amount_ml", 0) > 0])
            estimated_water_from_foods = compute_estimated_food_water_ml(entries)
            total_hydration = water_total_logged + estimated_water_from_foods
        
            # Pre-calculate averages for Summary Box
            avg_cals = 0
            avg_protein = 0
            avg_carbs = 0
            avg_fats = 0
            avg_fiber = 0
            avg_sugar = None
            if days_with_data > 0:
                total_cals = sum(d["calories"] for d in daily_data.values())
                total_protein = sum(d["protein"] for d in daily_data.values())
                total_carbs = sum(d["carbs"] for d in daily_data.values())
                total_fats = sum(d["fats"] for d in daily_data.values())
                total_fiber = sum(d["fiber"] for d in daily_data.values())
                # Sugar: NULL-safe average (only days with sugar data)
                sugar_values = [d["sugar"] for d in daily_data.values() if d.get("sugar") is not None]
                avg_sugar = round(sum(sugar_values) / len(sugar_values), 1) if sugar_values else None
                avg_cals = round(total_cals / days_with_data, 1)
                avg_protein = round(total_protein / days_with_data, 1)
                avg_carbs = round(total_carbs / days_with_data, 1)
                avg_fats = round(total_fats / days_with_data, 1)
                avg_fiber = round(total_fiber / days_with_data, 1)
        
            # Summary box style
            summary_box_style = ParagraphStyle(
                'SummaryBox',
                parent=styles['Normal'],
                fontSize=10,
                textColor=colors.HexColor('#1e3a5f'),
                fontName='Helvetica-Bold'
            )
        
            # === SECTION ORDER (consistent across all PDFs) ===
            # 1) Overview
            # 2) Summary Box
            # 3) Calories
            # 4) Macros
            # 5) Micronutrients
            # 6) Hydration
            # 7) Professional Notes
        
            # 1) Overview (keep together)
            overview_section = [
                Paragraph("Overview", section_style),
                Paragraph(f"Year: {year}", body_style),
                Paragraph(f"Months with data: {len(months_with_data)}", body_style),
                Paragraph(f"Total Days Tracked: {total_days_tracked}", body_style),
            ]
            story.append(KeepTogether(overview_section))
        
            # 2) Summary Box (keep together) - Quick clinical overview
            summary_section = [
                Paragraph("Summary", section_style),
                Paragraph(f"Avg Calories: {avg_cals} cal/day", summary_box_style),
                Paragraph(f"Avg Protein: {avg_protein}g/day", summary_box_style),
                Paragraph(f"Total Hydration: {UnitConverter.display_liquid(total_hydration, units_system)}", summary_box_style),
            ]
            story.append(KeepTogether(summary_section))
        
            # 3) Macros Table (with Calories)
            if days_with_data > 0:
                macros_table_section = build_macros_table(
                    avg_cals, avg_protein, avg_carbs, avg_fats, avg_fiber, styles, is_average=True, sugar=avg_sugar
                )
                story.append(KeepTogether(macros_table_section))
            else:
                # No macro data (keep together)
                no_data_section = [
                    Paragraph("Calories & Macros", section_style),
                    Paragraph("No sufficient data to calculate calorie and macro averages.", body_style),
                ]
                story.append(KeepTogether(no_data_section))
        
            # 5) Micronutrients Table
            if micro_days > 0:
                dv_references = {
                    "calcium": 1300, "potassium": 4700, "sodium": 2300, "magnesium": 420,
                    "iron": 18, "vitamin_c": 90, "vitamin_d": 20, "vitamin_b12": 2.4
                }
                micro_table_section = build_micronutrients_table(
                    micro_avg, dv_references, styles,
                    days_note=f"(Based on {micro_days} logged day(s) with micronutrient data.)"
                )
                story.append(KeepTogether(micro_table_section))
        
            # Weight Journey (keep together if present)
            weight = snapshot.get("weight_journey", {})
            if weight:
                weight_section = [Paragraph("Weight Journey", section_style)]
                if weight.get("start_weight"):
                    weight_section.append(Paragraph(f"Start: {weight.get('start_weight')} kg", body_style))
                if weight.get("end_weight"):
                    weight_section.append(Paragraph(f"End: {weight.get('end_weight')} kg", body_style))
                if weight.get("total_change"):
                    weight_section.append(Paragraph(f"Total Change: {weight.get('total_change')} kg", body_style))
                story.append(KeepTogether(weight_section))
        
            # BMI (human-readable) - keep together if present
            bmi_data = snapshot.get("bmi")
            if bmi_data:
                bmi_value = bmi_data.get("value") if isinstance(bmi_data, dict) else bmi_data
                if bmi_value:
                    bmi_category = "Underweight" if bmi_value < 18.5 else "Normal" if bmi_value < 25 else "Overweight" if bmi_value < 30 else "Obese"
                    bmi_section = [
                        Paragraph("BMI", section_style),
                        Paragraph(f"Current BMI: {bmi_value} ({bmi_category})", body_style),
                    ]
                    story.append(KeepTogether(bmi_section))
        
            # 6) Hydration Table
            water_avg_per_day = round(water_total_logged / water_days) if water_days > 0 else None
            hydration_table_section = build_hydration_table(
                water_total_logged, estimated_water_from_foods, total_hydration, styles,
                avg_per_day=water_avg_per_day, units_system=units_system, water_goal_ml=water_goal_ml
            )
            story.append(KeepTogether(hydration_table_section))
    
        # Add Profile-based sections for all report types (Body Fat, Allergies)
        user = await db.users.find_one({"user_id": target_user_id})
        profile = user.get("profile", {}) if user else {}
    
        # Body Fat % (if present)
        body_fat_percent = profile.get("body_fat_percent")
        if body_fat_percent:
            story.append(Paragraph("Body Fat %", section_style))
            story.append(Paragraph(f"Body Fat: {body_fat_percent}%", body_style))
            disclaimer_style = ParagraphStyle(
                'Disclaimer',
                parent=styles['Normal'],
                fontSize=9,
                textColor=colors.HexColor('#999999'),
                fontName='Helvetica-Oblique'
            )
            story.append(Paragraph("Estimated value. For accuracy use DEXA / InBody.", disclaimer_style))
    
        # Allergies (if present)
        allergies = profile.get("allergens", [])
        if allergies and len(allergies) > 0:
            story.append(Paragraph("Allergies", section_style))
            allergies_text = ", ".join([a.capitalize() for a in allergies])
            story.append(Paragraph(allergies_text, body_style))
    
        # Footer
        story.append(Spacer(1, 30))
        footer_style = ParagraphStyle(
            'Footer',
            parent=styles['Normal'],
            fontSize=9,
            textColor=colors.HexColor('#999999'),
            alignment=TA_CENTER
        )
        snapshot_generated_at = snapshot.get("generated_at", datetime.now(timezone.utc).isoformat())
        story.append(Paragraph(f"Snapshot generated: {snapshot_generated_at} (UTC)", footer_style))
        story.append(Paragraph("NutriPilot - Your Personal Nutrition Companion", footer_style))
    
        # Build PDF with footer on every page
        pdf_footer_callback = create_pdf_footer_callback(report_id, generated_at)
        doc.build(story, onFirstPage=pdf_footer_callback, onLaterPages=pdf_footer_callback)
        buffer.seek(0)
    
        # Get PDF bytes for caching
        pdf_bytes = buffer.getvalue()
    
        # Cache the generated PDF (10 min TTL)
        await set_cached_pdf(
            user_id=user_id,
            report_type=type,
            date_param=date_param,
            pdf_bytes=pdf_bytes,
            unit_system=unit_system,
            client_id=clientId
        )
    
        # Cache idempotency key if provided (5 min TTL)
        if client_request_id:
            await set_pdf_idempotency(user_id, client_request_id, {"filename": filename, "type": type})
    
        # Audit log: PDF export
        log_export(
            export_type="pdf",
            user_id=user_id,
            role=current_user.get("role"),
            report_type=type,
            status_code=200,
            cache_hit=False,
            client_id=clientId
        )
        
        # Reset buffer position for streaming
        buffer.seek(0)
        
        return StreamingResponse(
            buffer,
            media_type="application/pdf",
            headers={
                "Content-Disposition": f'attachment; filename="{filename}"',
                "Access-Control-Expose-Headers": "Content-Disposition",
                "X-Cache": "MISS"
            }
        )
    
    except HTTPException:
        # Re-raise HTTP exceptions as-is (they have proper status codes)
        raise
    except Exception as e:
        # Log unexpected errors and return 500
        logger.error(f"[PDF Export] Unexpected error: {str(e)}", exc_info=True)
        capture_error(e, context={"user_id": user_id, "type": type, "clientId": clientId})
        raise HTTPException(status_code=500, detail="PDF generation failed. Please try again.")
    finally:
        # ALWAYS release lock, regardless of success or failure
        release_pdf_lock(lock_key)


# ============================================================================
# DEV/DEBUG ENDPOINTS (env-guarded - only available in development)
# DEBUG_MODE is defined near the top of the file
# ============================================================================


class ResetPdfLockRequest(BaseModel):
    client_id: str = None
    report_type: str = None  # daily, weekly, monthly, yearly


@app.post("/api/dev/reset-pdf-lock")
async def reset_pdf_lock(request: ResetPdfLockRequest):
    """
    DEV ONLY: Force clear stuck PDF locks.
    Only available when DEBUG=true or ENV != production.
    
    Body:
    - client_id (optional): Clear locks for specific client
    - report_type (optional): Clear locks for specific report type (daily/weekly/monthly/yearly)
    - If both omitted, clears ALL PDF locks
    """
    if not DEBUG_MODE:
        raise HTTPException(status_code=403, detail="This endpoint is only available in development mode")
    
    logger.warning(f"[DEV] Reset PDF lock requested: client_id={request.client_id}, report_type={request.report_type}")
    
    result = force_clear_pdf_lock(
        client_id=request.client_id,
        report_type=request.report_type
    )
    
    return {
        "success": True,
        "message": f"Cleared {result['cleared_count']} lock(s)",
        **result
    }


@app.get("/api/dev/pdf-locks")
async def get_pdf_locks():
    """
    DEV ONLY: Get all currently active PDF locks for debugging.
    """
    if not DEBUG_MODE:
        raise HTTPException(status_code=403, detail="This endpoint is only available in development mode")
    
    locks = get_active_pdf_locks()
    return {
        "active_locks": len(locks),
        "locks": locks
    }


@app.get("/api/dev/export-debug")
async def export_debug(
    client_id: str,
    report_type: str = "weekly",
    week_start: str = None,
    month: str = None,
    year: int = None,
    date: str = None,
    current_user: dict = Depends(get_current_user)
):
    """
    DEV ONLY: Diagnostic endpoint to debug PDF export data retrieval.
    Returns counts and sample data to help diagnose "no data" issues.
    
    Args:
        client_id: The client user_id to check
        report_type: daily, weekly, monthly, yearly
        week_start: YYYY-MM-DD for weekly reports
        month: YYYY-MM for monthly reports
        year: Year for yearly reports
        date: YYYY-MM-DD for daily reports
    """
    if not DEBUG_MODE:
        raise HTTPException(status_code=403, detail="This endpoint is only available in development mode")
    
    professional_user_id = current_user["user_id"]
    
    # Verify ownership (same as CSV/PDF export)
    try:
        is_professional = await check_professional_status(professional_user_id)
        if not is_professional:
            return {"error": "Professional plan required", "professional_user_id": professional_user_id}
        
        client = await verify_client_ownership(professional_user_id, client_id)
    except HTTPException as e:
        return {"error": str(e.detail), "client_id_received": client_id, "professional_user_id": professional_user_id}
    
    # Calculate date range based on report_type
    start_date = None
    end_date = None
    
    if report_type == "daily":
        if not date:
            date = datetime.now().strftime("%Y-%m-%d")
        start_date = date
        end_date = date
    elif report_type == "weekly":
        if not week_start:
            # Default to current week
            today = datetime.now()
            days_since_monday = today.weekday()
            week_start = (today - timedelta(days=days_since_monday)).strftime("%Y-%m-%d")
        start_date = week_start
        end_date = (datetime.strptime(week_start, "%Y-%m-%d") + timedelta(days=6)).strftime("%Y-%m-%d")
    elif report_type == "monthly":
        if not month:
            month = datetime.now().strftime("%Y-%m")
        year_m, month_m = int(month.split("-")[0]), int(month.split("-")[1])
        from calendar import monthrange
        last_day = monthrange(year_m, month_m)[1]
        start_date = f"{month}-01"
        end_date = f"{month}-{last_day:02d}"
    elif report_type == "yearly":
        if not year:
            year = datetime.now().year
        start_date = f"{year}-01-01"
        end_date = f"{year}-12-31"
    
    # Query diary entries (same as PDF export)
    diary_entries = await db.diary_entries.find({
        "user_id": client_id,
        "date": {"$gte": start_date, "$lte": end_date}
    }, {"_id": 0, "date": 1, "food_name": 1, "calories": 1}).to_list(length=10000)
    
    # Query water entries
    water_entries = await db.water_entries.find({
        "user_id": client_id,
        "date": {"$gte": start_date, "$lte": end_date}
    }, {"_id": 0}).to_list(length=365)
    
    # Query weight entries
    weight_entries = await db.weight_entries.find({
        "user_id": client_id,
        "date": {"$gte": start_date, "$lte": end_date}
    }, {"_id": 0}).to_list(length=365)
    
    # Get unique dates with diary entries
    diary_dates = sorted(set(e.get("date") for e in diary_entries if e.get("date")))
    
    # Sample entries (first 3)
    sample_entries = diary_entries[:3] if diary_entries else []
    
    # Get client info
    client_info = {
        "user_id": client_id,
        "name": client.get("name"),
        "email": client.get("email"),
        "professional_user_id": client.get("professional_user_id")
    }
    
    return {
        "debug_info": {
            "professional_user_id": professional_user_id,
            "client_id_received": client_id,
            "resolved_client": client_info,
            "report_type": report_type,
            "date_range": {
                "start_date": start_date,
                "end_date": end_date
            }
        },
        "counts": {
            "diary_entries": len(diary_entries),
            "water_entries": len(water_entries),
            "weight_entries": len(weight_entries),
            "days_with_diary_data": len(diary_dates)
        },
        "sample_data": {
            "first_3_diary_entries": sample_entries,
            "diary_dates_found": diary_dates[:10] if diary_dates else [],
            "water_dates": sorted(set(w.get("date") for w in water_entries if w.get("date")))[:10]
        },
        "verification": {
            "client_linked_to_professional": client.get("professional_user_id") == professional_user_id,
            "client_exists": True
        }
    }


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8001)