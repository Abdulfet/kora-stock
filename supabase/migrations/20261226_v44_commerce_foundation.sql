-- =============================================================================
-- Kora Stock v44 (Phase 1) — Commerce Catalog Pro, Multi-Role RLS & Atomic Holds
-- Zero Breaking Changes: Additive schema only; existing ERP tables untouched.
-- =============================================================================

-- 1. Multi-Role Memberships (Buyer / Seller / Carrier / Warehouse / Admin)
CREATE TABLE IF NOT EXISTS public.user_role_memberships (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    org_id UUID NULL,
    role_scope TEXT NOT NULL CHECK (role_scope IN ('BUYER', 'SELLER', 'CARRIER', 'WAREHOUSE', 'ADMIN')),
    kyc_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (kyc_status IN ('PENDING', 'VERIFIED', 'REJECTED', 'SUSPENDED')),
    perms_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, org_id, role_scope)
);

CREATE INDEX IF NOT EXISTS idx_role_memberships_user ON public.user_role_memberships (user_id, is_active);
CREATE INDEX IF NOT EXISTS idx_role_memberships_org ON public.user_role_memberships (org_id, role_scope);

-- 2. Multi-Currency & FX Rates (Minor-unit safe: 2 decimal minor units)
CREATE TABLE IF NOT EXISTS public.currencies_fx_rates (
    currency_code TEXT PRIMARY KEY,
    symbol TEXT NOT NULL,
    minor_unit SMALLINT NOT NULL DEFAULT 2 CHECK (minor_unit BETWEEN 0 AND 4),
    rate_to_etb NUMERIC(18, 6) NOT NULL CHECK (rate_to_etb > 0),
    rate_to_usd NUMERIC(18, 6) NOT NULL CHECK (rate_to_usd > 0),
    source TEXT NOT NULL DEFAULT 'manual',
    effective_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.currencies_fx_rates (currency_code, symbol, minor_unit, rate_to_etb, rate_to_usd, source)
VALUES
    ('ETB', 'ብር',  2, 1.000000,   0.007813, 'seed'),
    ('USD', '$',    2, 128.000000, 1.000000, 'seed'),
    ('EUR', '€',    2, 138.000000, 1.078125, 'seed'),
    ('KES', 'KSh',  2, 0.990000,   0.007734, 'seed'),
    ('AED', 'AED',  2, 34.850000,  0.272266, 'seed')
ON CONFLICT (currency_code) DO NOTHING;

-- 3. International Units of Measure (Count, Weight, Volume, Container)
CREATE TABLE IF NOT EXISTS public.uom_definitions (
    code TEXT PRIMARY KEY,
    label_am TEXT NOT NULL,
    label_en TEXT NOT NULL,
    dimension_type TEXT NOT NULL CHECK (dimension_type IN ('COUNT', 'WEIGHT', 'VOLUME', 'CONTAINER')),
    to_base_factor NUMERIC(18, 6) NOT NULL CHECK (to_base_factor > 0)
);

INSERT INTO public.uom_definitions (code, label_am, label_en, dimension_type, to_base_factor)
VALUES
    ('PCS',      'ፍሬ',       'Piece',        'COUNT',     1),
    ('PACK',     'ጥቅል',      'Pack',         'COUNT',     1),
    ('CARTON',   'ካርቶን',     'Carton',       'COUNT',     1),
    ('DOZEN',    'ደርዘን',     'Dozen',        'COUNT',     12),
    ('KG',       'ኪ.ግ',      'Kilogram',     'WEIGHT',    1),
    ('QUINTAL',  'ኩንታል',     'Quintal',      'WEIGHT',    100),
    ('TON',      'ቶን',       'Metric Ton',   'WEIGHT',    1000),
    ('METER',    'ሜትር',      'Meter',        'COUNT',     1),
    ('LITER',    'ሊትር',      'Liter',        'VOLUME',    1),
    ('CBM',      'ሜ³ (CBM)', 'Cubic Meter',  'VOLUME',    1),
    ('TEU_20FT', '20ft ኮንቴይነር', '20ft Container', 'CONTAINER', 20),
    ('FEU_40FT', '40ft ኮንቴይነር', '40ft Container', 'CONTAINER', 40)
ON CONFLICT (code) DO NOTHING;

-- 4. Marketplace Listings (Strictly strips internal cost & floor margin columns!)
CREATE TABLE IF NOT EXISTS public.mkt_listings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID NOT NULL,
    branch_id UUID NULL,
    item_id UUID NOT NULL,
    visibility TEXT NOT NULL DEFAULT 'PUBLIC_MARKET' CHECK (visibility IN ('PRIVATE_B2B', 'PUBLIC_MARKET')),
    title_am TEXT NOT NULL,
    title_en TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'General',
    base_uom TEXT NOT NULL REFERENCES public.uom_definitions(code) DEFAULT 'PCS',
    moq NUMERIC(14, 3) NOT NULL DEFAULT 1 CHECK (moq > 0),
    currency TEXT NOT NULL REFERENCES public.currencies_fx_rates(currency_code) DEFAULT 'ETB',
    base_price_minor BIGINT NOT NULL CHECK (base_price_minor >= 0),
    incoterm TEXT NOT NULL DEFAULT 'LOCAL_DELIVERY' CHECK (incoterm IN ('LOCAL_DELIVERY', 'EXW', 'FOB', 'DDP')),
    lead_time_hrs INTEGER NOT NULL DEFAULT 24 CHECK (lead_time_hrs >= 0),
    photo_path TEXT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (org_id, item_id)
);

CREATE INDEX IF NOT EXISTS idx_mkt_listings_public
    ON public.mkt_listings (visibility, is_active, category, updated_at DESC)
    WHERE is_active = TRUE;

-- 5. Alibaba-Style Tiered Bulk Pricing
CREATE TABLE IF NOT EXISTS public.mkt_price_tiers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    listing_id UUID NOT NULL REFERENCES public.mkt_listings(id) ON DELETE CASCADE,
    min_qty NUMERIC(14, 3) NOT NULL CHECK (min_qty > 0),
    max_qty NUMERIC(14, 3) NULL CHECK (max_qty IS NULL OR max_qty >= min_qty),
    unit_price_minor BIGINT NOT NULL CHECK (unit_price_minor >= 0),
    buyer_segment TEXT NOT NULL DEFAULT 'ALL' CHECK (buyer_segment IN ('ALL', 'WHOLESALE', 'VIP')),
    UNIQUE (listing_id, min_qty, buyer_segment)
);

-- 6. Atomic Hard Stock Reservations (Prevents Overselling Under Concurrent Checkouts)
CREATE TABLE IF NOT EXISTS public.inv_stock_reservations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idempotency_key TEXT NOT NULL UNIQUE,
    org_id UUID NOT NULL,
    branch_id UUID NOT NULL,
    item_id UUID NOT NULL,
    sub_order_id UUID NULL,
    buyer_user_id UUID NOT NULL,
    reserved_base_qty NUMERIC(14, 4) NOT NULL CHECK (reserved_base_qty > 0),
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'FULFILLED', 'RELEASED', 'EXPIRED')),
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stock_res_active
    ON public.inv_stock_reservations (branch_id, item_id, expires_at)
    WHERE status = 'ACTIVE';

-- 7. Transactional Outbox Pattern (Guaranteed Event Delivery to Notifications/Webhooks)
CREATE TABLE IF NOT EXISTS public.sys_outbox_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    aggregate_type TEXT NOT NULL,
    aggregate_id TEXT NOT NULL,
    event_name TEXT NOT NULL,
    payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SENT', 'DEAD_LETTER')),
    retry_count INTEGER NOT NULL DEFAULT 0,
    last_error TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    sent_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_outbox_pending
    ON public.sys_outbox_events (status, created_at ASC)
    WHERE status = 'PENDING';

-- =============================================================================
-- 8. Strict 4-Role Row-Level Security (RLS) Policies
-- =============================================================================
ALTER TABLE public.user_role_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.currencies_fx_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.uom_definitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mkt_listings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mkt_price_tiers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inv_stock_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sys_outbox_events ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.fn_has_role_scope(p_role TEXT, p_org_id UUID DEFAULT NULL)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.user_role_memberships m
        WHERE m.user_id = auth.uid()
          AND m.is_active = TRUE
          AND (
              m.role_scope = 'ADMIN'
              OR (m.role_scope = p_role AND (p_org_id IS NULL OR m.org_id = p_org_id))
          )
    );
$$;

-- Currencies & UoMs: Public read, Admin write
DROP POLICY IF EXISTS fx_read_all ON public.currencies_fx_rates;
CREATE POLICY fx_read_all ON public.currencies_fx_rates FOR SELECT USING (TRUE);
DROP POLICY IF EXISTS fx_admin_write ON public.currencies_fx_rates;
CREATE POLICY fx_admin_write ON public.currencies_fx_rates FOR ALL USING (public.fn_has_role_scope('ADMIN'));

DROP POLICY IF EXISTS uom_read_all ON public.uom_definitions;
CREATE POLICY uom_read_all ON public.uom_definitions FOR SELECT USING (TRUE);
DROP POLICY IF EXISTS uom_admin_write ON public.uom_definitions;
CREATE POLICY uom_admin_write ON public.uom_definitions FOR ALL USING (public.fn_has_role_scope('ADMIN'));

-- Role Memberships: Users read own memberships; Admins manage all
DROP POLICY IF EXISTS roles_read_own ON public.user_role_memberships;
CREATE POLICY roles_read_own ON public.user_role_memberships
    FOR SELECT USING (user_id = auth.uid() OR public.fn_has_role_scope('ADMIN'));
DROP POLICY IF EXISTS roles_admin_manage ON public.user_role_memberships;
CREATE POLICY roles_admin_manage ON public.user_role_memberships
    FOR ALL USING (public.fn_has_role_scope('ADMIN'));

-- Marketplace Listings: Public active listings readable by Buyers/Sellers; Sellers write ONLY own org_id
DROP POLICY IF EXISTS listings_read_policy ON public.mkt_listings;
CREATE POLICY listings_read_policy ON public.mkt_listings
    FOR SELECT USING (
        (is_active = TRUE AND visibility = 'PUBLIC_MARKET')
        OR public.fn_has_role_scope('SELLER', org_id)
        OR public.fn_has_role_scope('ADMIN')
    );
DROP POLICY IF EXISTS listings_seller_write ON public.mkt_listings;
CREATE POLICY listings_seller_write ON public.mkt_listings
    FOR ALL USING (public.fn_has_role_scope('SELLER', org_id) OR public.fn_has_role_scope('ADMIN'));

-- Price Tiers: Inherit parent listing access
DROP POLICY IF EXISTS tiers_read_policy ON public.mkt_price_tiers;
CREATE POLICY tiers_read_policy ON public.mkt_price_tiers
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM public.mkt_listings l
            WHERE l.id = listing_id
              AND ((l.is_active = TRUE AND l.visibility = 'PUBLIC_MARKET') OR public.fn_has_role_scope('SELLER', l.org_id) OR public.fn_has_role_scope('ADMIN'))
        )
    );
DROP POLICY IF EXISTS tiers_seller_write ON public.mkt_price_tiers;
CREATE POLICY tiers_seller_write ON public.mkt_price_tiers
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM public.mkt_listings l
            WHERE l.id = listing_id AND (public.fn_has_role_scope('SELLER', l.org_id) OR public.fn_has_role_scope('ADMIN'))
        )
    );

-- Stock Reservations: Buyer sees own holds; Seller/Warehouse sees own org holds
DROP POLICY IF EXISTS res_read_policy ON public.inv_stock_reservations;
CREATE POLICY res_read_policy ON public.inv_stock_reservations
    FOR SELECT USING (
        buyer_user_id = auth.uid()
        OR public.fn_has_role_scope('SELLER', org_id)
        OR public.fn_has_role_scope('WAREHOUSE', org_id)
        OR public.fn_has_role_scope('ADMIN')
    );

-- Outbox Events: Strictly Admin/Service only
DROP POLICY IF EXISTS outbox_admin_only ON public.sys_outbox_events;
CREATE POLICY outbox_admin_only ON public.sys_outbox_events
    FOR ALL USING (public.fn_has_role_scope('ADMIN'));

-- =============================================================================
-- 9. Atomic Idempotent RPCs (Zero-Oversell Reservation + Listing Publish)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.rpc_publish_listing(
    p_org_id UUID,
    p_item_id UUID,
    p_title_am TEXT,
    p_title_en TEXT DEFAULT '',
    p_category TEXT DEFAULT 'General',
    p_base_uom TEXT DEFAULT 'PCS',
    p_moq NUMERIC DEFAULT 1,
    p_currency TEXT DEFAULT 'ETB',
    p_base_price_minor BIGINT DEFAULT 0,
    p_visibility TEXT DEFAULT 'PUBLIC_MARKET',
    p_incoterm TEXT DEFAULT 'LOCAL_DELIVERY',
    p_lead_time_hrs INTEGER DEFAULT 24,
    p_tiers JSONB DEFAULT '[]'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_listing_id UUID;
    v_tier JSONB;
BEGIN
    IF NOT public.fn_has_role_scope('SELLER', p_org_id) THEN
        RAISE EXCEPTION 'FORBIDDEN: Seller permission required for org %', p_org_id;
    END IF;

    INSERT INTO public.mkt_listings (
        org_id, item_id, visibility, title_am, title_en, category,
        base_uom, moq, currency, base_price_minor, incoterm, lead_time_hrs, is_active, updated_at
    ) VALUES (
        p_org_id, p_item_id, p_visibility, p_title_am, COALESCE(p_title_en, ''), COALESCE(p_category, 'General'),
        p_base_uom, GREATEST(0.001, p_moq), p_currency, GREATEST(0, p_base_price_minor), p_incoterm, GREATEST(0, p_lead_time_hrs), TRUE, NOW()
    )
    ON CONFLICT (org_id, item_id) DO UPDATE SET
        visibility = EXCLUDED.visibility,
        title_am = EXCLUDED.title_am,
        title_en = EXCLUDED.title_en,
        category = EXCLUDED.category,
        base_uom = EXCLUDED.base_uom,
        moq = EXCLUDED.moq,
        currency = EXCLUDED.currency,
        base_price_minor = EXCLUDED.base_price_minor,
        incoterm = EXCLUDED.incoterm,
        lead_time_hrs = EXCLUDED.lead_time_hrs,
        is_active = TRUE,
        updated_at = NOW()
    RETURNING id INTO v_listing_id;

    DELETE FROM public.mkt_price_tiers WHERE listing_id = v_listing_id;
    IF jsonb_typeof(p_tiers) = 'array' THEN
        FOR v_tier IN SELECT * FROM jsonb_array_elements(p_tiers) LOOP
            INSERT INTO public.mkt_price_tiers (listing_id, min_qty, max_qty, unit_price_minor, buyer_segment)
            VALUES (
                v_listing_id,
                GREATEST(0.001, (v_tier->>'min_qty')::NUMERIC),
                CASE WHEN (v_tier->>'max_qty') IS NULL OR (v_tier->>'max_qty') = '' THEN NULL ELSE (v_tier->>'max_qty')::NUMERIC END,
                GREATEST(0, (v_tier->>'unit_price_minor')::BIGINT),
                COALESCE(NULLIF(v_tier->>'buyer_segment', ''), 'ALL')
            )
            ON CONFLICT (listing_id, min_qty, buyer_segment) DO UPDATE SET
                max_qty = EXCLUDED.max_qty,
                unit_price_minor = EXCLUDED.unit_price_minor;
        END LOOP;
    END IF;

    INSERT INTO public.sys_outbox_events (aggregate_type, aggregate_id, event_name, payload_json)
    VALUES ('mkt_listing', v_listing_id::TEXT, 'LISTING_PUBLISHED', jsonb_build_object('org_id', p_org_id, 'item_id', p_item_id, 'visibility', p_visibility));

    RETURN jsonb_build_object('success', TRUE, 'listing_id', v_listing_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_reserve_stock_atomic(
    p_idempotency_key TEXT,
    p_org_id UUID,
    p_branch_id UUID,
    p_item_id UUID,
    p_qty NUMERIC,
    p_ttl_minutes INTEGER DEFAULT 15,
    p_sub_order_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_user_id UUID := auth.uid();
    v_existing_id UUID;
    v_on_hand NUMERIC(14, 4) := 0;
    v_reserved NUMERIC(14, 4) := 0;
    v_available NUMERIC(14, 4) := 0;
    v_res_id UUID;
    v_exp TIMESTAMPTZ := NOW() + make_interval(mins => GREATEST(1, LEAST(120, COALESCE(p_ttl_minutes, 15))));
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'UNAUTHORIZED: Authentication required';
    END IF;
    IF p_qty IS NULL OR p_qty <= 0 THEN
        RAISE EXCEPTION 'INVALID_QTY: Quantity must be greater than zero';
    END IF;

    -- Idempotency check
    SELECT id INTO v_existing_id FROM public.inv_stock_reservations WHERE idempotency_key = p_idempotency_key;
    IF v_existing_id IS NOT NULL THEN
        RETURN jsonb_build_object('success', TRUE, 'status', 'already_reserved', 'reservation_id', v_existing_id);
    END IF;

    -- Lock physical stock row to serialize concurrent checkouts (Zero Overselling!)
    SELECT COALESCE(quantity, 0) INTO v_on_hand
    FROM public.stock_balances
    WHERE branch_id = p_branch_id AND item_id = p_item_id
    FOR UPDATE;

    -- Auto-expire stale reservations for this branch + item
    UPDATE public.inv_stock_reservations
    SET status = 'EXPIRED', updated_at = NOW()
    WHERE branch_id = p_branch_id AND item_id = p_item_id
      AND status = 'ACTIVE' AND expires_at <= NOW();

    SELECT COALESCE(SUM(reserved_base_qty), 0) INTO v_reserved
    FROM public.inv_stock_reservations
    WHERE branch_id = p_branch_id AND item_id = p_item_id AND status = 'ACTIVE';

    v_available := GREATEST(0, v_on_hand - v_reserved);
    IF p_qty > v_available THEN
        RETURN jsonb_build_object('success', FALSE, 'error', 'INSUFFICIENT_STOCK', 'available', v_available);
    END IF;

    INSERT INTO public.inv_stock_reservations (
        idempotency_key, org_id, branch_id, item_id, sub_order_id, buyer_user_id, reserved_base_qty, status, expires_at
    ) VALUES (
        p_idempotency_key, p_org_id, p_branch_id, p_item_id, p_sub_order_id, v_user_id, p_qty, 'ACTIVE', v_exp
    ) RETURNING id INTO v_res_id;

    INSERT INTO public.sys_outbox_events (aggregate_type, aggregate_id, event_name, payload_json)
    VALUES ('stock_reservation', v_res_id::TEXT, 'STOCK_RESERVED', jsonb_build_object('branch_id', p_branch_id, 'item_id', p_item_id, 'qty', p_qty, 'expires_at', v_exp));

    RETURN jsonb_build_object('success', TRUE, 'status', 'reserved', 'reservation_id', v_res_id, 'expires_at', v_exp);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_release_stock_reservation(p_reservation_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_row public.inv_stock_reservations%ROWTYPE;
BEGIN
    SELECT * INTO v_row FROM public.inv_stock_reservations WHERE id = p_reservation_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', FALSE, 'error', 'NOT_FOUND');
    END IF;
    IF v_row.buyer_user_id <> auth.uid() AND NOT public.fn_has_role_scope('SELLER', v_row.org_id) THEN
        RAISE EXCEPTION 'FORBIDDEN';
    END IF;
    IF v_row.status = 'ACTIVE' THEN
        UPDATE public.inv_stock_reservations SET status = 'RELEASED', updated_at = NOW() WHERE id = p_reservation_id;
        INSERT INTO public.sys_outbox_events (aggregate_type, aggregate_id, event_name, payload_json)
        VALUES ('stock_reservation', p_reservation_id::TEXT, 'STOCK_RELEASED', jsonb_build_object('branch_id', v_row.branch_id, 'item_id', v_row.item_id, 'qty', v_row.reserved_base_qty));
    END IF;
    RETURN jsonb_build_object('success', TRUE, 'reservation_id', p_reservation_id);
END;
$$;
