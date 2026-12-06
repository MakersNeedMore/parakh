import os
from dotenv import load_dotenv
import bcrypt
import mysql.connector
from mysql.connector import Error

load_dotenv()

DB_CONFIG = {
    "host": os.getenv("DB_HOST", "localhost"),
    "user": os.getenv("DB_USER", "root"),
    "password": os.getenv("DB_PASSWORD", ""),
    "database": os.getenv("DB_NAME", "parakh_analytics"),
}

def register_user(full_name: str, email: str, plain_password: str) -> bool:
    db = None
    cursor = None
    try:
        hashed_pw = bcrypt.hashpw(
            plain_password.encode("utf-8"),
            bcrypt.gensalt()
        ).decode("utf-8")

        db = mysql.connector.connect(**DB_CONFIG)
        cursor = db.cursor()

        sql = """
        INSERT INTO users (full_name, email, password_hash)
        VALUES (%s, %s, %s)
        """
        cursor.execute(sql, (full_name.strip(), email.strip().lower(), hashed_pw))
        db.commit()
        print(f"User registered: {email}")
        return True

    except Error as e:
        print(f"Register error: {e}")
        return False

    finally:
        if cursor:
            cursor.close()
        if db and db.is_connected():
            db.close()


def verify_user_login(email: str, plain_password: str) -> dict | None:
    db = None
    cursor = None
    try:
        db = mysql.connector.connect(**DB_CONFIG)
        cursor = db.cursor(dictionary=True)

        sql = """
        SELECT id, full_name, email, password_hash, is_active
        FROM users
        WHERE email = %s
       
        """
        cursor.execute(sql, (email.strip().lower(),))
        user = cursor.fetchone()

        if not user or not user["is_active"]:
            return None

        is_valid = bcrypt.checkpw(
            plain_password.encode("utf-8"),
            user["password_hash"].encode("utf-8")
        )

        if is_valid:
            return {
                "id": user["id"],
                "full_name": user["full_name"],
                "email": user["email"]
            }
        return None

    except Error as e:
        print(f"Login error: {e}")
        return None

    finally:
        if cursor:
            cursor.close()
        if db and db.is_connected():
            db.close()


if __name__ == "__main__":
    register_user("Test User", "test@parakh.xyz", "StrongPass@123")
    logged_in_user = verify_user_login("test@parakh.xyz", "StrongPass@123")
    print("Login result:", logged_in_user)