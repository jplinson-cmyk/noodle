-- Keys on phones, computers and security sticks, to log in without a password.
CREATE TABLE passkeys (
    id bigserial PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    credential_id varchar(1400) NOT NULL UNIQUE,
    public_key text NOT NULL,
    counter bigint NOT NULL DEFAULT 0,
    transports text,
    name varchar(100) NOT NULL,
    last_used_at timestamp(0) without time zone,
    created_at timestamp(0) without time zone DEFAULT date_trunc('second', now() AT TIME ZONE 'utc')
);
CREATE INDEX passkeys_user_id_index ON passkeys (user_id);
