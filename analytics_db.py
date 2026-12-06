import os
import mysql.connector
from dotenv import load_dotenv

load_dotenv()


def insert_scan_log(file_name, is_fake, confidence_score):
    try:
        db = mysql.connector.connect(
            host=os.getenv("DB_HOST", "localhost"),
            user=os.getenv("DB_USER", "root"),
            password=os.getenv("DB_PASSWORD"),
            database=os.getenv("DB_NAME", "parakh_analytics"),
        )

        cursor = db.cursor()

        sql = "INSERT INTO scan_logs (file_name, is_fake, confidence_score) VALUES (%s, %s, %s)"
        values = (file_name, is_fake, confidence_score)

        cursor.execute(sql, values)
        db.commit()

        print(" Success! Scan log saved to database.")

        cursor.close()
        db.close()

    except Exception as e:
        print(f" Error: {e}")


if __name__ == "__main__":
    insert_scan_log("test_photo.jpg", True, 0.95)