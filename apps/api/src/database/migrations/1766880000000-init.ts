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
        user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
        expires_at timestamptz NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX sessions_user_idx ON sessions (user_id);

      -- Admin defaults, limits and permissions. min/max are null for on/off settings.
      CREATE TABLE platform_settings (
        key text PRIMARY KEY,
        value integer NOT NULL,
        min integer,
        max integer,
        seller_editable boolean NOT NULL DEFAULT false,
        CHECK (min IS NULL OR (min <= value AND value <= max))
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
        payment_mode text NOT NULL DEFAULT 'wave' CHECK (payment_mode IN ('wave', 'manual')),
        wave_status text NOT NULL DEFAULT 'none' CHECK (wave_status IN ('none', 'connected', 'rejected')),
        wave_api_key_encrypted text,
        wave_webhook_secret_encrypted text,
        wave_rejected_at timestamptz,
        manual_wave_number text,
        manual_wave_holder text,
        -- Only the settings the seller changed. Everything else follows platform_settings.
        setting_overrides jsonb NOT NULL DEFAULT '{}',
        cancel_policy text NOT NULL DEFAULT 'before_preparation'
          CHECK (cancel_policy IN ('never', 'before_preparation', 'before_departure')),
        accept_late_payment boolean NOT NULL DEFAULT true,
        fee_mode text NOT NULL DEFAULT 'with_order' CHECK (fee_mode IN ('with_order', 'on_delivery')),
        pickup_enabled boolean NOT NULL DEFAULT false,
        couriers_enabled boolean NOT NULL DEFAULT false,
        last_order_number integer NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE delivery_zones (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        shop_id uuid NOT NULL REFERENCES shops ON DELETE CASCADE,
        name text NOT NULL,
        fee integer NOT NULL CHECK (fee >= 0),
        created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (shop_id, name)
      );

      CREATE TABLE couriers (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        shop_id uuid NOT NULL REFERENCES shops ON DELETE CASCADE,
        name text NOT NULL,
        phone text NOT NULL,
        areas text NOT NULL DEFAULT '',
        active boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX couriers_shop_idx ON couriers (shop_id) WHERE active;

      CREATE TABLE tours (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        shop_id uuid NOT NULL REFERENCES shops ON DELETE CASCADE,
        courier_id uuid NOT NULL REFERENCES couriers,
        expires_at timestamptz NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX tours_courier_idx ON tours (courier_id, expires_at);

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

        courier_id uuid REFERENCES couriers,
        tour_id uuid REFERENCES tours,
        handover_code text NOT NULL,
        handover_attempts integer NOT NULL DEFAULT 0,
        delivery_proof text CHECK (delivery_proof IN ('code', 'seller')),
        delivery_issue text,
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
      CREATE INDEX orders_expiry_idx ON orders (hold_expires_at) WHERE payment_status = 'pending';
      CREATE INDEX orders_shop_idx ON orders (shop_id, fulfillment_status, created_at DESC);
      CREATE INDEX orders_created_idx ON orders (created_at DESC);
      CREATE INDEX orders_tour_idx ON orders (tour_id) WHERE tour_id IS NOT NULL;
      CREATE INDEX orders_product_idx ON orders (product_id);
      CREATE INDEX orders_pending_phone_idx ON orders (shop_id, customer_phone) WHERE payment_status = 'pending';

      CREATE TABLE payments (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        order_id uuid NOT NULL REFERENCES orders ON DELETE CASCADE,
        shop_id uuid NOT NULL REFERENCES shops,
        provider text NOT NULL CHECK (provider IN ('wave', 'manual')),
        status text NOT NULL DEFAULT 'open' CHECK (status IN
          ('open', 'submitted', 'not_found', 'succeeded', 'closed', 'refund_due', 'refunded')),
        amount integer NOT NULL CHECK (amount > 0),
        wave_session_id text UNIQUE,
        launch_url text,
        transaction_id text,
        manual_reference text,
        late boolean NOT NULL DEFAULT false,
        closed_at timestamptz,
        completed_at timestamptz,
        refunded_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX payments_order_idx ON payments (order_id);
      -- One Wave receipt can pay for one order only.
      CREATE UNIQUE INDEX payments_reference_idx ON payments (shop_id, manual_reference)
        WHERE manual_reference IS NOT NULL;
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

      INSERT INTO platform_settings (key, value, min, max, seller_editable) VALUES
        ('hold_minutes', 10, 5, 30, true),
        ('preorder_days', 10, 1, 30, true),
        ('max_quantity', 5, 1, 20, true),
        ('delivery_reminder_days', 2, 1, 7, true),
        ('delivery_fee', 1500, 0, 10000, true),
        ('handover_attempts', 5, 3, 10, false),
        ('manual_reminder_minutes', 15, 5, 120, false),
        ('keep_expired_days', 7, 1, 90, false),
        ('keep_unsold_photo_days', 90, 7, 730, false),
        ('keep_customer_months', 12, 1, 120, false),
        ('keep_order_years', 10, 1, 30, false),
        ('require_approval', 1, NULL, NULL, false),
        ('allow_manual_payment', 1, NULL, NULL, false);
    `);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`
      DROP TABLE notifications, payments, orders, lives, variants, products, tours, couriers,
        delivery_zones, shops, platform_settings, sessions, users;
    `);
  }
}
