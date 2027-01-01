-- ShopFlow PostgreSQL Initialization Script (Spec Section 7.2)
-- Run as PostgreSQL superuser: psql -U postgres -f scripts/init-databases.sql

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'shopflow') THEN
    CREATE USER shopflow WITH PASSWORD 'shopflow_dev';
  END IF;
END
$$;

SELECT 'CREATE DATABASE auth_db OWNER shopflow'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'auth_db')\gexec

SELECT 'CREATE DATABASE orders_db OWNER shopflow'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'orders_db')\gexec

SELECT 'CREATE DATABASE inventory_db OWNER shopflow'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'inventory_db')\gexec

SELECT 'CREATE DATABASE payment_db OWNER shopflow'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'payment_db')\gexec

SELECT 'CREATE DATABASE notification_db OWNER shopflow'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'notification_db')\gexec
