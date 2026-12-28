import type { MigrationInterface, QueryRunner } from 'typeorm';

export class Init1766880000000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      CREATE TABLE users (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        phone text NOT NULL UNIQUE,
        role text NOT NULL DEFAULT 'seller' CHECK (role IN ('seller', 'admin')),
        created_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE sessions (
        token_hash text PRIMARY KEY,
        user_id uuid REFERENCES users ON DELETE CASCADE,
        expires_at timestamptz NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX sessions_user_idx ON sessions (user_id);

      -- Defaults for the shops and rules of the platform. On/off settings are 1 or 0.
      CREATE TABLE platform_settings (
        key text PRIMARY KEY,
        value integer NOT NULL CHECK (value >= 0)
      );

      CREATE TABLE shops (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        owner_id uuid NOT NULL UNIQUE REFERENCES users,
        slug text NOT NULL UNIQUE,
        name text NOT NULL,
        contact_phone text NOT NULL,
        accent_color text NOT NULL DEFAULT '#C8104B' CHECK (accent_color ~ '^#[0-9A-F]{6}$'),
        logo_key text,
        status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'suspended')),
        wave_status text NOT NULL DEFAULT 'none' CHECK (wave_status IN ('none', 'connected', 'rejected')),
        wave_api_key_encrypted text,
        wave_webhook_secret_encrypted text,
        wave_rejected_at timestamptz,
        -- Only the settings the seller changed. Everything else follows platform_settings.
        setting_overrides jsonb NOT NULL DEFAULT '{}',
        cancel_policy text NOT NULL DEFAULT 'before_preparation'
          CHECK (cancel_policy IN ('never', 'before_preparation', 'before_departure')),
        accept_late_payment boolean NOT NULL DEFAULT true,
        fee_mode text NOT NULL DEFAULT 'with_order' CHECK (fee_mode IN ('with_order', 'on_delivery')),
        pickup_enabled boolean NOT NULL DEFAULT false,
        last_order_number integer NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      -- Someone who confirms payments and prepares orders, without access to the settings.
      CREATE TABLE helpers (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        shop_id uuid NOT NULL REFERENCES shops ON DELETE CASCADE,
        name text NOT NULL,
        invite_hash text UNIQUE,
        invite_expires_at timestamptz,
        joined_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX helpers_shop_idx ON helpers (shop_id);
      -- Deleting a helper closes their sessions at once.
      ALTER TABLE sessions
        ADD helper_id uuid REFERENCES helpers ON DELETE CASCADE,
        ADD CHECK (num_nonnulls(user_id, helper_id) = 1);

      -- Where customers send the money. One row per service: Wave, Orange Money...
      CREATE TABLE payment_methods (
        shop_id uuid NOT NULL REFERENCES shops ON DELETE CASCADE,
        kind text NOT NULL CHECK (kind IN ('wave', 'orange_money', 'yas', 'other')),
        label text NOT NULL,
        link text,
        number text,
        holder text,
        enabled boolean NOT NULL DEFAULT true,
        PRIMARY KEY (shop_id, kind),
        CHECK (link IS NOT NULL OR number IS NOT NULL)
      );

      CREATE TABLE delivery_zones (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        shop_id uuid NOT NULL REFERENCES shops ON DELETE CASCADE,
        name text NOT NULL,
        fee integer NOT NULL CHECK (fee >= 0),
        created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (shop_id, name)
      );

      CREATE TABLE products (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        shop_id uuid NOT NULL REFERENCES shops ON DELETE CASCADE,
        code text NOT NULL,
        name text NOT NULL,
        price integer NOT NULL CHECK (price > 0),
        photo_key text,
        preorder_enabled boolean NOT NULL DEFAULT false,
        preorder_days integer CHECK (preorder_days > 0),
        preorder_max integer NOT NULL DEFAULT 0 CHECK (preorder_max >= 0),
        preorder_count integer NOT NULL DEFAULT 0 CHECK (preorder_count >= 0),
        archived_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      -- A code is unique among the products on sale and free again once archived.
      CREATE UNIQUE INDEX products_code_idx ON products (shop_id, code) WHERE archived_at IS NULL;

      CREATE TABLE variants (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        product_id uuid NOT NULL REFERENCES products ON DELETE CASCADE,
        color_name text NOT NULL,
        color_hex text NOT NULL,
        size text NOT NULL DEFAULT '',
        stock integer NOT NULL CHECK (stock >= 0),
        position integer NOT NULL,
        active boolean NOT NULL DEFAULT true,
        UNIQUE (product_id, color_name, size)
      );

      CREATE TABLE lives (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        shop_id uuid NOT NULL REFERENCES shops ON DELETE CASCADE,
        featured_product_id uuid REFERENCES products,
        started_at timestamptz NOT NULL DEFAULT now(),
        ended_at timestamptz
      );
      CREATE UNIQUE INDEX lives_one_open_idx ON lives (shop_id) WHERE ended_at IS NULL;
      CREATE INDEX lives_shop_idx ON lives (shop_id, started_at DESC);

      CREATE TABLE orders (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        request_id uuid NOT NULL UNIQUE,
        shop_id uuid NOT NULL REFERENCES shops,
        live_id uuid REFERENCES lives,
        number integer NOT NULL,
        payment_status text NOT NULL DEFAULT 'pending' CHECK (payment_status IN
          ('pending', 'submitted', 'paid', 'expired', 'cancelled', 'refund_due', 'refunded')),
        fulfillment_status text NOT NULL DEFAULT 'none' CHECK (fulfillment_status IN
          ('none', 'awaiting_stock', 'to_prepare', 'prepared', 'on_the_way', 'delivered', 'cancelled')),
        -- True while this order owns units taken from the stock or from the preorder quota.
        holds_stock boolean NOT NULL DEFAULT true,

        -- What was sold, copied so that later product edits never rewrite a sale.
        product_id uuid NOT NULL REFERENCES products,
        variant_id uuid NOT NULL REFERENCES variants,
        product_code text NOT NULL,
        product_name text NOT NULL,
        color_name text NOT NULL,
        color_hex text NOT NULL,
        size text NOT NULL,
        photo_key text,
        unit_price integer NOT NULL CHECK (unit_price > 0),
        quantity integer NOT NULL CHECK (quantity > 0),
        is_preorder boolean NOT NULL,
        preorder_days integer,

        customer_name text NOT NULL,
        customer_phone text NOT NULL,
        -- Random id kept by the browser, to recognise someone who changes number.
        device_id uuid,
        forgiven boolean NOT NULL DEFAULT false,
        method text NOT NULL CHECK (method IN ('delivery', 'pickup')),
        zone_name text NOT NULL,
        landmark text NOT NULL DEFAULT '',
        delivery_fee integer NOT NULL CHECK (delivery_fee >= 0),
        fee_mode text NOT NULL CHECK (fee_mode IN ('with_order', 'on_delivery')),
        amount_due integer NOT NULL CHECK (amount_due > 0),

        -- Rules in force when the order was placed.
        cancel_policy text NOT NULL,
        accept_late_payment boolean NOT NULL,
        hold_expires_at timestamptz NOT NULL,
        promised_at timestamptz,

        reminded_at timestamptz,

        created_at timestamptz NOT NULL DEFAULT now(),
        submitted_at timestamptz,
        paid_at timestamptz,
        prepared_at timestamptz,
        departed_at timestamptz,
        delivered_at timestamptz,
        cancelled_at timestamptz,
        anonymized_at timestamptz,
        UNIQUE (shop_id, number)
      );
      CREATE INDEX orders_expiry_idx ON orders (hold_expires_at)
        WHERE payment_status IN ('pending', 'submitted');
      CREATE INDEX orders_shop_idx ON orders (shop_id, fulfillment_status, created_at DESC);
      CREATE INDEX orders_created_idx ON orders (created_at DESC);
      CREATE INDEX orders_product_idx ON orders (product_id);
      CREATE INDEX orders_phone_idx ON orders (shop_id, customer_phone);
      CREATE INDEX orders_device_idx ON orders (shop_id, device_id);

      CREATE TABLE payments (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        order_id uuid NOT NULL REFERENCES orders ON DELETE CASCADE,
        shop_id uuid NOT NULL REFERENCES shops,
        provider text NOT NULL CHECK (provider IN ('wave', 'manual')),
        status text NOT NULL DEFAULT 'open' CHECK (status IN
          ('open', 'submitted', 'not_found', 'succeeded', 'closed', 'refund_due', 'refunded')),
        amount integer NOT NULL CHECK (amount > 0),
        -- What the customer was shown, copied so a later change never sends her elsewhere.
        method text NOT NULL,
        method_label text NOT NULL,
        launch_url text,
        pay_number text,
        pay_holder text,
        wave_session_id text UNIQUE,
        transaction_id text,
        -- Name of the helper who answered. Null when the seller or Wave did.
        answered_by text,
        late boolean NOT NULL DEFAULT false,
        closed_at timestamptz,
        completed_at timestamptz,
        refunded_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX payments_order_idx ON payments (order_id);
      CREATE INDEX payments_watch_idx ON payments (created_at) WHERE provider = 'wave' AND status = 'open';

      CREATE TABLE notifications (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        shop_id uuid NOT NULL REFERENCES shops ON DELETE CASCADE,
        order_id uuid REFERENCES orders ON DELETE CASCADE,
        kind text NOT NULL,
        text text NOT NULL,
        read_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX notifications_shop_idx ON notifications (shop_id, created_at DESC);

      -- Tells the servers what changed, for the pages that are open. PostgreSQL delivers the
      -- messages at commit, and only once when a transaction repeats one.
      CREATE FUNCTION announce_change() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE
        changed jsonb := to_jsonb(COALESCE(NEW, OLD));
        shop text := changed->>'shop_id';
        order_id text := changed->>'order_id';
      BEGIN
        IF TG_TABLE_NAME = 'orders' THEN
          order_id := changed->>'id';
        ELSIF TG_TABLE_NAME = 'shops' THEN
          shop := changed->>'id';
        ELSIF TG_TABLE_NAME = 'variants' THEN
          SELECT shop_id INTO shop FROM products WHERE id = (changed->>'product_id')::uuid;
        END IF;
        IF shop IS NOT NULL THEN
          PERFORM pg_notify('changes', 'shop:' || shop);
          IF TG_ARGV[0] = 'public' THEN
            PERFORM pg_notify('changes', 'catalog:' || shop);
          END IF;
        END IF;
        IF order_id IS NOT NULL AND TG_TABLE_NAME IN ('orders', 'payments') THEN
          PERFORM pg_notify('changes', 'order:' || order_id);
        END IF;
        RETURN NULL;
      END $$;
      CREATE TRIGGER orders_announce AFTER INSERT OR UPDATE OR DELETE ON orders
        FOR EACH ROW EXECUTE FUNCTION announce_change();
      CREATE TRIGGER payments_announce AFTER INSERT OR UPDATE OR DELETE ON payments
        FOR EACH ROW EXECUTE FUNCTION announce_change();
      CREATE TRIGGER notifications_announce AFTER INSERT OR UPDATE OR DELETE ON notifications
        FOR EACH ROW EXECUTE FUNCTION announce_change();
      CREATE TRIGGER shops_announce AFTER INSERT OR UPDATE OR DELETE ON shops
        FOR EACH ROW EXECUTE FUNCTION announce_change('public');
      CREATE TRIGGER products_announce AFTER INSERT OR UPDATE OR DELETE ON products
        FOR EACH ROW EXECUTE FUNCTION announce_change('public');
      CREATE TRIGGER variants_announce AFTER INSERT OR UPDATE OR DELETE ON variants
        FOR EACH ROW EXECUTE FUNCTION announce_change('public');
      CREATE TRIGGER lives_announce AFTER INSERT OR UPDATE OR DELETE ON lives
        FOR EACH ROW EXECUTE FUNCTION announce_change('public');
      CREATE TRIGGER delivery_zones_announce AFTER INSERT OR UPDATE OR DELETE ON delivery_zones
        FOR EACH ROW EXECUTE FUNCTION announce_change('public');
      CREATE TRIGGER payment_methods_announce AFTER INSERT OR UPDATE OR DELETE ON payment_methods
        FOR EACH ROW EXECUTE FUNCTION announce_change('public');

      INSERT INTO platform_settings (key, value) VALUES
        ('hold_minutes', 10),
        ('answer_hours', 3),
        ('block_after', 2),
        ('preorder_days', 10),
        ('max_quantity', 5),
        ('delivery_reminder_days', 2),
        ('delivery_fee', 1500),
        ('keep_expired_days', 7),
        ('keep_unsold_photo_days', 90),
        ('keep_customer_months', 12),
        ('keep_order_years', 10),
        ('require_approval', 1),
        ('allow_wave', 1),
        ('allow_orange_money', 1),
        ('allow_yas', 1),
        ('allow_other', 1),
        ('allow_wave_api', 0);
    `);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`
      DROP TABLE notifications, payments, orders, lives, variants, products, helpers, payment_methods,
        delivery_zones, shops, platform_settings, sessions, users CASCADE;
      DROP FUNCTION announce_change;
    `);
  }
}
