"""Unit tests for backend/db/auth_db.py and backend/db/analytics_db.py."""

import sys
import types
import unittest
from pathlib import Path
from unittest.mock import MagicMock

# Ensure backend/db is importable
DB_DIR = Path(__file__).resolve().parent
if str(DB_DIR) not in sys.path:
    sys.path.insert(0, str(DB_DIR))

# Provide lightweight stubs if optional MySQL/bcrypt/dotenv packages are absent
if "dotenv" not in sys.modules:
    dotenv_stub = types.ModuleType("dotenv")
    dotenv_stub.load_dotenv = lambda *a, **kw: False
    sys.modules["dotenv"] = dotenv_stub

if "mysql" not in sys.modules:
    mysql_pkg = types.ModuleType("mysql")
    connector_mod = types.ModuleType("mysql.connector")

    class _MockError(Exception):
        pass

    class _MockIntegrityError(_MockError):
        pass

    connector_mod.Error = _MockError
    connector_mod.IntegrityError = _MockIntegrityError
    connector_mod.connect = MagicMock()
    mysql_pkg.connector = connector_mod
    sys.modules["mysql"] = mysql_pkg
    sys.modules["mysql.connector"] = connector_mod

if "bcrypt" not in sys.modules:
    bcrypt_stub = types.ModuleType("bcrypt")
    bcrypt_stub.gensalt = lambda: b"$2b$12$abcdefghijklmnopqrstuv"
    bcrypt_stub.hashpw = lambda pw, salt: b"$2b$12$hashed_" + pw
    bcrypt_stub.checkpw = lambda pw, hashed: (
        (_ for _ in ()).throw(ValueError("Invalid salt"))
        if not hashed.startswith(b"$2b$")
        else hashed == b"$2b$12$hashed_" + pw
    )
    sys.modules["bcrypt"] = bcrypt_stub

import mysql.connector  # noqa: E402
import analytics_db  # noqa: E402
import auth_db  # noqa: E402


class TestAnalyticsDb(unittest.TestCase):
    def test_rejects_empty_filename(self):
        self.assertFalse(analytics_db.insert_scan_log("   ", True, 0.9))

    def test_rejects_out_of_range_score(self):
        self.assertFalse(analytics_db.insert_scan_log("a.jpg", True, 1.5))
        self.assertFalse(analytics_db.insert_scan_log("a.jpg", False, -0.1))
        self.assertFalse(analytics_db.insert_scan_log("a.jpg", True, "bad"))

    def test_closes_connection_on_execute_error(self):
        mock_cursor = MagicMock()
        mock_cursor.execute.side_effect = mysql.connector.Error("insert failed")
        mock_db = MagicMock()
        mock_db.cursor.return_value = mock_cursor
        mock_db.is_connected.return_value = True

        original_connect = mysql.connector.connect
        mysql.connector.connect = MagicMock(return_value=mock_db)
        try:
            ok = analytics_db.insert_scan_log("clip.mp4", True, 0.88)
        finally:
            mysql.connector.connect = original_connect

        self.assertFalse(ok)
        mock_cursor.close.assert_called_once()
        mock_db.close.assert_called_once()

    def test_success_commits_and_closes(self):
        mock_cursor = MagicMock()
        mock_db = MagicMock()
        mock_db.cursor.return_value = mock_cursor
        mock_db.is_connected.return_value = True

        original_connect = mysql.connector.connect
        mysql.connector.connect = MagicMock(return_value=mock_db)
        try:
            ok = analytics_db.insert_scan_log("photo.jpg", False, 0.12)
        finally:
            mysql.connector.connect = original_connect

        self.assertTrue(ok)
        mock_db.commit.assert_called_once()
        mock_cursor.close.assert_called_once()
        mock_db.close.assert_called_once()


class TestAuthDb(unittest.TestCase):
    def test_register_validation(self):
        self.assertFalse(auth_db.register_user("", "a@b.com", "StrongPass@123"))
        self.assertFalse(auth_db.register_user("User", "invalid-email", "StrongPass@123"))
        self.assertFalse(auth_db.register_user("User", "a@b.com", "short"))

    def test_register_duplicate_email_returns_false(self):
        mock_cursor = MagicMock()
        mock_cursor.execute.side_effect = mysql.connector.IntegrityError("duplicate")
        mock_db = MagicMock()
        mock_db.cursor.return_value = mock_cursor
        mock_db.is_connected.return_value = True

        original_connect = mysql.connector.connect
        mysql.connector.connect = MagicMock(return_value=mock_db)
        try:
            ok = auth_db.register_user("Charvi", "charvi@parakh.xyz", "StrongPass@123")
        finally:
            mysql.connector.connect = original_connect

        self.assertFalse(ok)
        mock_cursor.close.assert_called_once()
        mock_db.close.assert_called_once()

    def test_verify_login_handles_non_bcrypt_hash_gracefully(self):
        mock_cursor = MagicMock()
        mock_cursor.fetchone.return_value = {
            "id": 1,
            "full_name": "Test",
            "email": "test@parakh.xyz",
            "password_hash": "$argon2id$v=19$m=65536$not-bcrypt",
            "is_active": True,
        }
        mock_db = MagicMock()
        mock_db.cursor.return_value = mock_cursor
        mock_db.is_connected.return_value = True

        original_connect = mysql.connector.connect
        mysql.connector.connect = MagicMock(return_value=mock_db)
        try:
            user = auth_db.verify_user_login("test@parakh.xyz", "StrongPass@123")
        finally:
            mysql.connector.connect = original_connect

        self.assertIsNone(user)
        mock_cursor.close.assert_called_once()
        mock_db.close.assert_called_once()


if __name__ == "__main__":
    unittest.main()
