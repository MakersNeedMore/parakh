"""Optional MySQL analytics logging helper for scan metrics."""

import os
import mysql.connector
from dotenv import load_dotenv
from mysql.connector import Error

load_dotenv()


def _get_db_config() -> dict:
    return {
        "host": os.getenv("DB_HOST", "localhost"),
        "port": int(os.getenv("DB_PORT", "3306")),
        "user": os.getenv("DB_USER", "root"),
        "password": os.getenv("DB_PASSWORD", ""),
        "database": os.getenv("DB_NAME", "parakh_analytics"),
    }


def insert_scan_log(file_name: str, is_fake: bool, confidence_score: float) -> bool:
    """Persist a scan result row to MySQL scan_logs table."""
    clean_name = (file_name or "").strip()[:255]
    if not clean_name:
        print("Insert error: file_name must not be empty.")
        return False

    try:
        score = float(confidence_score)
    except (TypeError, ValueError):
        print("Insert error: confidence_score must be a float.")
        return False

    if not 0.0 <= score <= 1.0:
        print("Insert error: confidence_score must be between 0.0 and 1.0.")
        return False

    db = None
    cursor = None
    try:
        db = mysql.connector.connect(**_get_db_config())
        cursor = db.cursor()

        sql = "INSERT INTO scan_logs (file_name, is_fake, confidence_score) VALUES (%s, %s, %s)"
        values = (clean_name, bool(is_fake), score)

        cursor.execute(sql, values)
        db.commit()
        return True

    except Error as e:
        print(f"Database error: {e}")
        return False

    finally:
        if cursor is not None:
            cursor.close()
        if db is not None and db.is_connected():
            db.close()


if __name__ == "__main__":
    insert_scan_log("test_photo.jpg", True, 0.95)
