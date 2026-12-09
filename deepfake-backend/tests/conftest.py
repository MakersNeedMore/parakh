import os
import sys

for _opt_json in ("ujson", "orjson"):
    if _opt_json not in sys.modules:
        try:
            __import__(_opt_json)
        except ImportError:
            sys.modules[_opt_json] = None  # type: ignore[assignment]

os.environ["DATABASE_URL"] = "sqlite:///./test_deepfake.db"
os.environ["SECRET_KEY"] = "test-only-secret-key-which-is-long-enough-123456"
os.environ["UPLOAD_DIR"] = "./test_uploads"
os.environ["COOKIE_SECURE"] = "false"
os.environ["ENVIRONMENT"] = "test"

import pytest
from fastapi.testclient import TestClient

from app.database import Base, engine
from app.main import app


@pytest.fixture(autouse=True)
def reset_database():
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    yield
    Base.metadata.drop_all(bind=engine)


@pytest.fixture
def client():
    with TestClient(app) as test_client:
        yield test_client
