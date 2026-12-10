export interface Migration {
  version: number;
  name: string;
  sql: string;
}

// Migrations are embedded so the compiled server needs no extra files. Never edit an applied
// migration – add a new one instead.
export const migrations: Migration[] = [
  {
    version: 1,
    name: 'init',
    sql: /* sql */ `
      CREATE TABLE users (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        display_name text,
        email text UNIQUE,
        email_verified_at timestamptz,
        phone text UNIQUE,
        phone_verified_at timestamptz,
        password_hash text,
        password_changed_at timestamptz,
        google_sub text UNIQUE,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE sessions (
        id uuid PRIMARY KEY,
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        refresh_hash text NOT NULL,
        prev_refresh_hash text,
        rotated_at timestamptz,
        device_name text,
        platform text,
        ip text,
        created_at timestamptz NOT NULL DEFAULT now(),
        last_used_at timestamptz NOT NULL DEFAULT now(),
        expires_at timestamptz NOT NULL,
        revoked_at timestamptz,
        revoked_reason text
      );
      CREATE INDEX sessions_user_id_idx ON sessions (user_id);

      CREATE TABLE verification_codes (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        purpose text NOT NULL CHECK (purpose IN ('email_verify', 'password_reset', 'phone_login')),
        target text NOT NULL,
        user_id uuid REFERENCES users(id) ON DELETE CASCADE,
        code_hash text,
        attempts integer NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now(),
        expires_at timestamptz NOT NULL,
        consumed_at timestamptz
      );
      CREATE INDEX verification_codes_lookup_idx ON verification_codes (purpose, target, created_at DESC);

      CREATE TABLE groups (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name text NOT NULL,
        join_code text NOT NULL UNIQUE,
        require_approval boolean NOT NULL DEFAULT false,
        locked boolean NOT NULL DEFAULT false,
        max_members integer NOT NULL,
        expires_at timestamptz,
        created_by uuid REFERENCES users(id) ON DELETE SET NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX groups_expires_at_idx ON groups (expires_at) WHERE expires_at IS NOT NULL;

      CREATE TABLE group_members (
        group_id uuid NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role text NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
        status text NOT NULL CHECK (status IN ('active', 'pending')),
        sharing_enabled boolean NOT NULL DEFAULT true,
        joined_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (group_id, user_id)
      );
      CREATE INDEX group_members_user_id_idx ON group_members (user_id);
      CREATE UNIQUE INDEX group_members_one_owner_idx ON group_members (group_id) WHERE role = 'owner';

      CREATE TABLE group_bans (
        group_id uuid NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        banned_by uuid REFERENCES users(id) ON DELETE SET NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (group_id, user_id)
      );

      CREATE TABLE user_locations (
        user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        lat double precision NOT NULL,
        lng double precision NOT NULL,
        accuracy real,
        altitude real,
        heading real,
        speed real,
        battery smallint,
        is_mocked boolean NOT NULL DEFAULT false,
        recorded_at timestamptz NOT NULL,
        received_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX user_locations_received_at_idx ON user_locations (received_at);
    `,
  },
];
