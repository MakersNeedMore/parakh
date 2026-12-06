"""Optional MySQL authentication helper utilities."""

import os
import bcrypt
import mysql.connector
from dotenv import load_dotenv
from mysql.connector import Error, IntegrityError

load_dotenv()


def _get_db_config() -> dict:
    return {
        "host": os.getenv("DB_HOST", "localhost"),
        "port": int(os.getenv("DB_PORT", "3306")),
        "user": os.getenv("DB_USER", "root"),
        "password": os.getenv("DB_PASSWORD", ""),
        "database": os.getenv("DB_NAME", "parakh_analytics"),
    }


def register_user(full_name: str, email: str, plain_password: str) -> bool:
    """Register a new user with a bcrypt-hashed password."""
    clean_name = (full_name or "").strip()
    clean_email = (email or "").strip().lower()
    if not clean_name or "@" not in clean_email or not plain_password or len(plain_password) < 8:
        print("Register error: invalid name, email, or password (min 8 chars).")
        return False

    db = None
    cursor = None
    try:
        hashed_pw = bcrypt.hashpw(
            plain_password.encode("utf-8"),
            bcrypt.gensalt(),
        ).decode("utf-8")

        db = mysql.connector.connect(**_get_db_config())
        cursor = db.cursor()

        sql = """
        INSERT INTO users (full_name, email, password_hash)
        VALUES (%s, %s, %s)
        """
        cursor.execute(sql, (clean_name, clean_email, hashed_pw))
        db.commit()
        return True

    except IntegrityError:
        print(f"Register error: email already exists ({clean_email})")
        return False

    except Error as e:
        print(f"Register error: {e}")
        return False

    finally:
        if cursor is not None:
            cursor.close()
        if db is not None and db.is_connected():
            db.close()


def verify_user_login(email: str, plain_password: str) -> dict | None:
    """Verify user credentials and return public user fields on success."""
    clean_email = (email or "").strip().lower()
    if not clean_email or not plain_password:
        return None

    db = None
    cursor = None
    try:
        db = mysql.connector.connect(**_get_db_config())
        cursor = db.cursor(dictionary=True)

        sql = """
        SELECT id, full_name, email, password_hash, is_active
        FROM users
        WHERE email = %s
        """
        cursor.execute(sql, (clean_email,))
        user = cursor.fetchone()

        if not user or not user.get("is_active"):
            return None

        try:
            is_valid = bcrypt.checkpw(
                plain_password.encode("utf-8"),
                user["password_hash"].encode("utf-8"),
            )
        except ValueError:
            return None

        if is_valid:
            return {
                "id": user["id"],
                "full_name": user["full_name"],
                "email": user["email"],
            }
        return None

    except Error as e:
        print(f"Login error: {e}")
        return None

    finally:
        if cursor is not None:
            cursor.close()
        if db is not None and db.is_connected():
            db.close()


if __name__ == "__main__":
    register_user("Test User", "test@parakh.xyz", "StrongPass@123")
    logged_in_user = verify_user_login("test@parakh.xyz", "StrongPass@123")
    print("Login result:", logged_in_user)
