-- Log ins. Same columns as in Noodle 1, so its old rows only have to go: everybody logs in once more.
CREATE TABLE IF NOT EXISTS sessions (
    id varchar(255) PRIMARY KEY,
    user_id bigint,
    ip_address varchar(45),
    user_agent text,
    payload text NOT NULL,
    last_activity integer NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user_id_index ON sessions (user_id);
CREATE INDEX IF NOT EXISTS sessions_last_activity_index ON sessions (last_activity);
DELETE FROM sessions;

-- The framework of Noodle 1 filled these in. Whole seconds and rounded down, as the columns have no fractions: rounding up is a time to come.
DO $$
DECLARE
    col record;
BEGIN
    FOR col IN
        SELECT c.table_name, c.column_name
        FROM information_schema.columns c
        JOIN information_schema.tables t USING (table_schema, table_name)
        WHERE c.table_schema = current_schema() AND t.table_type = 'BASE TABLE'
            AND c.column_name IN ('created_at', 'updated_at') AND c.data_type = 'timestamp without time zone'
    LOOP
        EXECUTE format('ALTER TABLE %I ALTER COLUMN %I SET DEFAULT date_trunc(''second'', now() AT TIME ZONE ''utc'')', col.table_name, col.column_name);
    END LOOP;
END $$;
