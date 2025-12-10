from fastapi import FastAPI, HTTPException, Depends, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, EmailStr, Field
from typing import Optional, List, Dict, Any
from datetime import datetime, timedelta
from motor.motor_asyncio import AsyncIOMotorClient
from passlib.context import CryptContext
from jose import JWTError, jwt
from bson import ObjectId
import os
from dotenv import load_dotenv
import uuid
import asyncio

load_dotenv()

app = FastAPI(title="Nutripilot API")

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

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

# ==================== MODELS ====================

class UserRegister(BaseModel):
    email: EmailStr
    password: str
    name: str

class UserLogin(BaseModel):
    email: EmailStr
    password: str

class UserProfile(BaseModel):
    weight: float  # kg
    height: float  # cm
    age: int
    gender: str  # male/female/other
    goal: str  # lose/maintain/gain
    activity_level: str  # sedentary/light/moderate/active/very_active
    diet_type: str  # regular/high_protein/low_carb/vegetarian/vegan
    foods_to_avoid: List[str] = []
    allergens: List[str] = []
    cuisine_preferences: List[str] = []

class MealPlanRequest(BaseModel):
    date: str  # YYYY-MM-DD
    regenerate: bool = False

class SwapMealRequest(BaseModel):
    meal_plan_id: str
    meal_type: str  # breakfast/lunch/dinner/snack

class FavoriteMealRequest(BaseModel):
    meal_plan_id: str
    meal_type: str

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

class MealEntryUpdate(BaseModel):
    grams: float

class WeightEntryCreate(BaseModel):
    date: str  # YYYY-MM-DD
    weight_kg: float

class AddAIMealToDiary(BaseModel):
    meal_plan_id: str
    meal_type: str
    date: str  # YYYY-MM-DD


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

def hash_password(password: str) -> str:
    return pwd_context.hash(password)

def verify_password(plain_password: str, hashed_password: str) -> bool:
    return pwd_context.verify(plain_password, hashed_password)

def create_access_token(data: dict) -> str:
    to_encode = data.copy()
    expire = datetime.utcnow() + timedelta(hours=JWT_EXPIRATION_HOURS)
    to_encode.update({"exp": expire})
    return jwt.encode(to_encode, JWT_SECRET, algorithm=JWT_ALGORITHM)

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

def calculate_tdee(bmr: float, activity_level: str) -> float:
    """Calculate Total Daily Energy Expenditure"""
    activity_multipliers = {
        "sedentary": 1.2,
        "light": 1.375,
        "moderate": 1.55,
        "active": 1.725,
        "very_active": 1.9
    }
    return bmr * activity_multipliers.get(activity_level, 1.2)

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
async def register(user_data: UserRegister):
    # Check if user exists
    existing_user = await db.users.find_one({"email": user_data.email})
    if existing_user:
        raise HTTPException(status_code=400, detail="Email already registered")
    
    # Create user
    user_id = str(uuid.uuid4())
    user = {
        "user_id": user_id,
        "email": user_data.email,
        "password": hash_password(user_data.password),
        "name": user_data.name,
        "profile_completed": False,
        "created_at": datetime.utcnow().isoformat()
    }
    
    await db.users.insert_one(user)
    
    # Create token
    token = create_access_token({"sub": user_id})
    
    return {
        "token": token,
        "user": {
            "user_id": user_id,
            "email": user_data.email,
            "name": user_data.name,
            "profile_completed": False
        }
    }

@app.post("/api/auth/login")
async def login(credentials: UserLogin):
    user = await db.users.find_one({"email": credentials.email})
    if not user or not verify_password(credentials.password, user["password"]):
        raise HTTPException(status_code=401, detail="Invalid email or password")
    
    token = create_access_token({"sub": user["user_id"]})
    
    return {
        "token": token,
        "user": {
            "user_id": user["user_id"],
            "email": user["email"],
            "name": user["name"],
            "profile_completed": user.get("profile_completed", False)
        }
    }

@app.get("/api/auth/me")
async def get_me(current_user: dict = Depends(get_current_user)):
    return {
        "user_id": current_user["user_id"],
        "email": current_user["email"],
        "name": current_user["name"],
        "profile_completed": current_user.get("profile_completed", False),
        "profile": current_user.get("profile")
    }

@app.post("/api/profile")
async def update_profile(profile: UserProfile, current_user: dict = Depends(get_current_user)):
    # Calculate calorie target
    bmr = calculate_bmr(profile.weight, profile.height, profile.age, profile.gender)
    tdee = calculate_tdee(bmr, profile.activity_level)
    calorie_target = calculate_calorie_target(tdee, profile.goal)
    
    # Update user profile
    profile_data = profile.dict()
    profile_data["calorie_target"] = calorie_target
    profile_data["bmr"] = bmr
    profile_data["tdee"] = tdee
    profile_data["updated_at"] = datetime.utcnow().isoformat()
    
    await db.users.update_one(
        {"user_id": current_user["user_id"]},
        {"$set": {"profile": profile_data, "profile_completed": True}}
    )
    
    return {
        "message": "Profile updated successfully",
        "calorie_target": calorie_target,
        "profile": profile_data
    }

@app.get("/api/profile")
async def get_profile(current_user: dict = Depends(get_current_user)):
    profile = current_user.get("profile")
    if not profile:
        raise HTTPException(status_code=404, detail="Profile not set up yet")
    return profile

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

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8001)