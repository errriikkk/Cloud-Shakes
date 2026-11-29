"""Release step (runs before each version goes live): idempotent schema migration."""
import os

import psycopg

with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
    conn.execute("CREATE TABLE IF NOT EXISTS hits (id serial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now())")
print("migrated", flush=True)
