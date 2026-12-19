import os
import uuid
from datetime import datetime, timedelta, timezone
from bson.objectid import ObjectId
from bson.errors import InvalidId
from jose import JWTError, jwt
from passlib.context import CryptContext
from database.mongodb import get_db

SECRET_KEY = os.getenv("JWT_SECRET", "asjdlhidpafjasf546a7d9865as1d689641sad68")
ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_HOURS = 24
RESET_TOKEN_TTL_MINUTES = int(os.getenv("RESET_TOKEN_TTL_MINUTES", "60"))

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")


def normalize_email(email: str) -> str:
    """Devuelve una representación canónica del correo para guardar y consultar."""
    return (email or "").strip().lower()


def hash_password(password: str) -> str:
    return pwd_context.hash(password)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    if not isinstance(plain_password, str) or not isinstance(hashed_password, str):
        return False
    if not plain_password or not hashed_password:
        return False
    try:
        return pwd_context.verify(plain_password, hashed_password)
    except Exception:
        # Un hash corrupto o ausente no debe provocar un error 500 en el login.
        return False


def create_access_token(data: dict) -> str:
    to_encode = data.copy()
    now = datetime.utcnow()
    expire = now + timedelta(hours=ACCESS_TOKEN_EXPIRE_HOURS)
    to_encode.update({
        "exp": expire,
        "iat": now,
        "jti": to_encode.get("jti") or uuid.uuid4().hex,
    })
    return jwt.encode(to_encode, SECRET_KEY, algorithm=ALGORITHM)


def decode_token(token: str) -> dict:
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        return payload
    except JWTError:
        return None


def revoke_access_token(payload: dict) -> bool:
    """Registra el jti del token para que deje de ser aceptado aunque no expire."""
    if not isinstance(payload, dict):
        return False
    jti = payload.get("jti")
    if not isinstance(jti, str) or not jti.strip():
        return False
    expires_at = None
    exp = payload.get("exp")
    if isinstance(exp, (int, float)):
        expires_at = datetime.fromtimestamp(exp, tz=timezone.utc).replace(tzinfo=None)
    get_db().token_revocations.update_one(
        {"jti": jti},
        {
            "$setOnInsert": {
                "jti": jti,
                "revoked_at": datetime.utcnow(),
                "expires_at": expires_at,
            }
        },
        upsert=True,
    )
    return True


def is_token_revoked(jti: str) -> bool:
    if not isinstance(jti, str) or not jti.strip():
        return False
    return get_db().token_revocations.find_one({"jti": jti}, {"_id": 1}) is not None


def get_user_by_email(email: str):
    db = get_db()
    normalized_email = normalize_email(email)
    return db.users.find_one({"email": normalized_email})


def get_user_by_id(user_id: str):
    """Busca una cuenta por ObjectId; IDs inválidos se tratan como no encontrados."""
    if not isinstance(user_id, str) or not ObjectId.is_valid(user_id):
        return None

    db = get_db()
    return db.users.find_one({"_id": ObjectId(user_id)})


def create_user(name: str, email: str, password: str, role: str = "embarazada"):
    db = get_db()
    normalized_email = normalize_email(email)
    user = {
        "name": name,
        "email": normalized_email,
        "password": hash_password(password),
        "role": role,
        "is_active": True,
        "profile_image": None,
        "created_at": datetime.utcnow(),
        "updated_at": datetime.utcnow(),
    }
    result = db.users.insert_one(user)
    user["_id"] = str(result.inserted_id)
    return user


def update_user(email: str, updates: dict):
    db = get_db()
    normalized_email = normalize_email(email)
    normalized_updates = dict(updates)
    if "email" in normalized_updates:
        normalized_updates["email"] = normalize_email(normalized_updates["email"])
    normalized_updates["updated_at"] = datetime.utcnow()
    db.users.update_one({"email": normalized_email}, {"$set": normalized_updates})


def update_user_by_id(user_id, updates: dict) -> bool:
    """Actualiza una cuenta concreta por _id, sin depender del correo."""
    try:
        object_id = ObjectId(user_id)
    except (InvalidId, TypeError):
        return False
    normalized_updates = dict(updates)
    if "email" in normalized_updates:
        normalized_updates["email"] = normalize_email(normalized_updates["email"])
    normalized_updates["updated_at"] = datetime.utcnow()
    result = get_db().users.update_one({"_id": object_id}, {"$set": normalized_updates})
    return result.matched_count == 1


def _as_naive_utc(value):
    if not isinstance(value, datetime):
        return None
    if value.tzinfo is not None:
        return value.astimezone(timezone.utc).replace(tzinfo=None)
    return value


def save_reset_token(email: str, token: str):
    db = get_db()
    now = datetime.utcnow()
    db.password_resets.insert_one({
        "email": normalize_email(email),
        "token": token,
        "created_at": now,
        "expires_at": now + timedelta(minutes=RESET_TOKEN_TTL_MINUTES),
    })


def get_reset_token(email: str, token: str):
    if not isinstance(token, str) or not token.strip():
        return None
    db = get_db()
    document = db.password_resets.find_one({
        "email": normalize_email(email),
        "token": token,
    })
    if not document:
        return None
    expires_at = _as_naive_utc(document.get("expires_at"))
    if expires_at is None:
        created_at = _as_naive_utc(document.get("created_at"))
        if created_at is not None:
            expires_at = created_at + timedelta(minutes=RESET_TOKEN_TTL_MINUTES)
    if expires_at is None or expires_at <= datetime.utcnow():
        try:
            db.password_resets.delete_one({"_id": document["_id"]})
        except Exception:
            pass
        return None
    return document


def delete_reset_token(email: str):
    db = get_db()
    db.password_resets.delete_many({"email": normalize_email(email)})
