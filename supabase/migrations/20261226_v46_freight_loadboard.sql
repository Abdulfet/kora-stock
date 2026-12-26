-- =============================================================================
-- Kora Stock v46 (Phase 3) — Uber Freight Load Board, Waterfall Dispatch & Offline e-POD
-- Zero Breaking Changes: Additive schema & atomic RPCs on top of v44 + v45.
-- =============================================================================

-- 1. Unified Carrier & Vehicle Registry (Own Fleet + Contract 3PL + Open Market Carriers)
CREATE TABLE IF NOT EXISTS public.frt_carriers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID NULL,
    user_id UUID NULL,
    carrier_type TEXT NOT NULL DEFAULT 'MARKET_CARRIER' CHECK (carrier_type IN ('OWN_FLEET', 'CONTRACT_3PL', 'MARKET_CARRIER')),
    vehicle_class TEXT NOT NULL DEFAULT 'ISUZU_FSR' CHECK (vehicle_class IN ('PICKUP', 'ISUZU_FSR', 'SINO_20T', 'FLATBED_40FT', 'REEFER')),
    driver_name TEXT NOT NULL,
    phone TEXT NULL,
    plate_no TEXT NOT NULL,
    max_weight_kg NUMERIC(12, 2) NOT NULL DEFAULT 7000 CHECK (max_weight_kg > 0),
    max_volume_cbm NUMERIC(10, 2) NOT NULL DEFAULT 24 CHECK (max_volume_cbm > 0),
    kyc_verified BOOLEAN NOT NULL DEFAULT FALSE,
    rating_avg NUMERIC(3, 2) NOT NULL DEFAULT 5.00 CHECK (rating_avg BETWEEN 0 AND 5),
    is_online BOOLEAN NOT NULL DEFAULT TRUE,
    last_lat NUMERIC(10, 6) NULL,
    last_lng NUMERIC(10, 6) NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_frt_carriers_online ON public.frt_carriers (carrier_type, vehicle_class, is_online, kyc_verified);

-- 2. Freight Loads (Cascading Waterfall: OWN -> 3PL -> OPEN_BOARD; Instant Book or Blind Bidding)
CREATE TABLE IF NOT EXISTS public.frt_loads (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    load_no TEXT NOT NULL UNIQUE,
    sub_order_id UUID NULL REFERENCES public.mkt_sub_orders(id),
    parent_load_id UUID NULL REFERENCES public.frt_loads(id), -- Set for Relay Leg 2 on breakdown
    leg_seq SMALLINT NOT NULL DEFAULT 1,
    shipper_org_id UUID NOT NULL,
    pickup_branch_id UUID NULL,
    pickup_name TEXT NOT NULL,
    pickup_lat NUMERIC(10, 6) NOT NULL,
    pickup_lng NUMERIC(10, 6) NOT NULL,
    dropoff_name TEXT NOT NULL,
    drop_lat NUMERIC(10, 6) NOT NULL,
    drop_lng NUMERIC(10, 6) NOT NULL,
    distance_km NUMERIC(10, 2) NOT NULL DEFAULT 10,
    total_weight_kg NUMERIC(12, 2) NOT NULL DEFAULT 1000,
    total_volume_cbm NUMERIC(10, 2) NOT NULL DEFAULT 4,
    vehicle_req TEXT NOT NULL DEFAULT 'ISUZU_FSR',
    dispatch_tier TEXT NOT NULL DEFAULT 'OWN' CHECK (dispatch_tier IN ('OWN', '3PL', 'OPEN_BOARD')),
    booking_mode TEXT NOT NULL DEFAULT 'INSTANT' CHECK (booking_mode IN ('INSTANT', 'BIDDING')),
    target_rate_minor BIGINT NOT NULL CHECK (target_rate_minor >= 0),
    agreed_rate_minor BIGINT NULL CHECK (agreed_rate_minor IS NULL OR agreed_rate_minor >= 0),
    currency TEXT NOT NULL REFERENCES public.currencies_fx_rates(currency_code) DEFAULT 'ETB',
    assigned_carrier_id UUID NULL REFERENCES public.frt_carriers(id),
    otp_hash TEXT NOT NULL,
    otp_salt TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN (
        'OPEN', 'ASSIGNED', 'LOADING', 'IN_TRANSIT', 'ARRIVED', 'DELIVERED', 'CANCELLED', 'RELAY_NEEDED'
    )),
    state_version INTEGER NOT NULL DEFAULT 1,
    pickup_window_utc TIMESTAMPTZ NULL,
    delivery_window_utc TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_frt_loads_board ON public.frt_loads (dispatch_tier, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_frt_loads_suborder ON public.frt_loads (sub_order_id);

-- 3. Blind Reverse-Auction Load Bids (Carriers NEVER see competing carrier bids!)
CREATE TABLE IF NOT EXISTS public.frt_load_bids (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    load_id UUID NOT NULL REFERENCES public.frt_loads(id) ON DELETE CASCADE,
    carrier_id UUID NOT NULL REFERENCES public.frt_carriers(id),
    carrier_user_id UUID NOT NULL,
    bid_amount_minor BIGINT NOT NULL CHECK (bid_amount_minor > 0),
    currency TEXT NOT NULL REFERENCES public.currencies_fx_rates(currency_code) DEFAULT 'ETB',
    eta_pickup_utc TIMESTAMPTZ NULL,
    note TEXT NULL,
    status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ACCEPTED', 'REJECTED', 'WITHDRAWN')),
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (load_id, carrier_id)
);

CREATE INDEX IF NOT EXISTS idx_frt_bids_load ON public.frt_load_bids (load_id, status, bid_amount_minor ASC);

-- 4. Live GPS Telemetry Pings
CREATE TABLE IF NOT EXISTS public.frt_telemetry_pings (
    id BIGSERIAL PRIMARY KEY,
    load_id UUID NOT NULL REFERENCES public.frt_loads(id) ON DELETE CASCADE,
    carrier_id UUID NOT NULL REFERENCES public.frt_carriers(id),
    lat NUMERIC(10, 6) NOT NULL,
    lng NUMERIC(10, 6) NOT NULL,
    speed_kmh NUMERIC(6, 2) NOT NULL DEFAULT 0,
    heading NUMERIC(5, 2) NOT NULL DEFAULT 0,
    accuracy_m NUMERIC(8, 2) NOT NULL DEFAULT 15,
    recorded_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_frt_telemetry_load_time ON public.frt_telemetry_pings (load_id, recorded_at_utc DESC);

-- 5. Triple-Factor Offline-Capable e-POD Records (OTP + Geofence + Signature/Photo)
CREATE TABLE IF NOT EXISTS public.frt_epod_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    load_id UUID NOT NULL REFERENCES public.frt_loads(id),
    idempotency_key TEXT NOT NULL UNIQUE,
    otp_verified BOOLEAN NOT NULL DEFAULT FALSE,
    receiver_name TEXT NOT NULL,
    signature_storage_path TEXT NULL,
    photo_paths_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    delivered_qty_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    has_shortage BOOLEAN NOT NULL DEFAULT FALSE,
    geo_lat NUMERIC(10, 6) NULL,
    geo_lng NUMERIC(10, 6) NULL,
    geo_distance_m INTEGER NULL,
    geofence_flagged BOOLEAN NOT NULL DEFAULT FALSE,
    signed_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    device_hash TEXT NULL
);

-- =============================================================================
-- 6. Strict 4-Role Row-Level Security (RLS) Policies (Including Blind Auction)
-- =============================================================================
ALTER TABLE public.frt_carriers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.frt_loads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.frt_load_bids ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.frt_telemetry_pings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.frt_epod_records ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS carriers_read ON public.frt_carriers;
CREATE POLICY carriers_read ON public.frt_carriers
    FOR SELECT USING (
        user_id = auth.uid()
        OR public.fn_has_role_scope('SELLER', org_id)
        OR public.fn_has_role_scope('ADMIN')
    );

DROP POLICY IF EXISTS loads_read ON public.frt_loads;
CREATE POLICY loads_read ON public.frt_loads
    FOR SELECT USING (
        public.fn_has_role_scope('SELLER', shipper_org_id)
        OR public.fn_has_role_scope('WAREHOUSE', shipper_org_id)
        OR public.fn_has_role_scope('ADMIN')
        OR (dispatch_tier = 'OPEN_BOARD' AND status = 'OPEN' AND public.fn_has_role_scope('CARRIER'))
        OR EXISTS (SELECT 1 FROM public.frt_carriers c WHERE c.id = assigned_carrier_id AND c.user_id = auth.uid())
        OR EXISTS (SELECT 1 FROM public.mkt_sub_orders s WHERE s.id = sub_order_id AND s.buyer_user_id = auth.uid())
    );

-- Blind Auction RLS: Carrier ONLY sees own bid; Shipper sees all bids on own load!
DROP POLICY IF EXISTS bids_blind_read ON public.frt_load_bids;
CREATE POLICY bids_blind_read ON public.frt_load_bids
    FOR SELECT USING (
        carrier_user_id = auth.uid()
        OR public.fn_has_role_scope('ADMIN')
        OR EXISTS (SELECT 1 FROM public.frt_loads l WHERE l.id = load_id AND public.fn_has_role_scope('SELLER', l.shipper_org_id))
    );

DROP POLICY IF EXISTS telemetry_read ON public.frt_telemetry_pings;
CREATE POLICY telemetry_read ON public.frt_telemetry_pings
    FOR SELECT USING (
        public.fn_has_role_scope('ADMIN')
        OR EXISTS (
            SELECT 1 FROM public.frt_loads l
            LEFT JOIN public.mkt_sub_orders s ON s.id = l.sub_order_id
            WHERE l.id = load_id
              AND (public.fn_has_role_scope('SELLER', l.shipper_org_id) OR s.buyer_user_id = auth.uid())
        )
    );

DROP POLICY IF EXISTS epod_read ON public.frt_epod_records;
CREATE POLICY epod_read ON public.frt_epod_records
    FOR SELECT USING (
        public.fn_has_role_scope('ADMIN')
        OR EXISTS (
            SELECT 1 FROM public.frt_loads l
            LEFT JOIN public.mkt_sub_orders s ON s.id = l.sub_order_id
            WHERE l.id = load_id
              AND (public.fn_has_role_scope('SELLER', l.shipper_org_id) OR s.buyer_user_id = auth.uid())
        )
    );

-- =============================================================================
-- 7. Atomic Freight Matching, Blind Bid Acceptance & Offline e-POD RPCs
-- =============================================================================
CREATE OR REPLACE FUNCTION public.rpc_instant_book_load(
    p_load_id UUID,
    p_carrier_id UUID,
    p_expected_version INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_load public.frt_loads%ROWTYPE;
    v_car public.frt_carriers%ROWTYPE;
BEGIN
    SELECT * INTO v_car FROM public.frt_carriers WHERE id = p_carrier_id;
    IF NOT FOUND OR (v_car.carrier_type = 'MARKET_CARRIER' AND NOT v_car.kyc_verified) THEN
        RAISE EXCEPTION 'CARRIER_KYC_REQUIRED';
    END IF;

    SELECT * INTO v_load FROM public.frt_loads WHERE id = p_load_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('success', FALSE, 'error', 'NOT_FOUND'); END IF;
    IF v_load.status <> 'OPEN' OR v_load.state_version <> p_expected_version THEN
        RETURN jsonb_build_object('success', FALSE, 'error', 'LOAD_ALREADY_TAKEN');
    END IF;

    UPDATE public.frt_loads
    SET assigned_carrier_id = p_carrier_id,
        agreed_rate_minor = target_rate_minor,
        status = 'ASSIGNED',
        state_version = state_version + 1,
        updated_at = NOW()
    WHERE id = v_load.id;

    UPDATE public.frt_load_bids SET status = 'REJECTED' WHERE load_id = v_load.id AND status = 'OPEN';

    INSERT INTO public.sys_outbox_events (aggregate_type, aggregate_id, event_name, payload_json)
    VALUES ('frt_load', v_load.id::TEXT, 'LOAD_ASSIGNED', jsonb_build_object('load_id', v_load.id, 'carrier_id', p_carrier_id, 'mode', 'INSTANT'));

    RETURN jsonb_build_object('success', TRUE, 'load_id', v_load.id, 'agreed_rate_minor', v_load.target_rate_minor);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_accept_freight_bid(
    p_bid_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_bid public.frt_load_bids%ROWTYPE;
    v_load public.frt_loads%ROWTYPE;
BEGIN
    SELECT * INTO v_bid FROM public.frt_load_bids WHERE id = p_bid_id FOR UPDATE;
    IF NOT FOUND OR v_bid.status <> 'OPEN' THEN
        RETURN jsonb_build_object('success', FALSE, 'error', 'BID_NOT_OPEN');
    END IF;

    SELECT * INTO v_load FROM public.frt_loads WHERE id = v_bid.load_id FOR UPDATE;
    IF NOT FOUND OR v_load.status <> 'OPEN' THEN
        RETURN jsonb_build_object('success', FALSE, 'error', 'LOAD_NOT_OPEN');
    END IF;
    IF NOT public.fn_has_role_scope('SELLER', v_load.shipper_org_id) THEN
        RAISE EXCEPTION 'FORBIDDEN';
    END IF;

    UPDATE public.frt_load_bids SET status = 'ACCEPTED' WHERE id = v_bid.id;
    UPDATE public.frt_load_bids SET status = 'REJECTED' WHERE load_id = v_load.id AND id <> v_bid.id AND status = 'OPEN';

    UPDATE public.frt_loads
    SET assigned_carrier_id = v_bid.carrier_id,
        agreed_rate_minor = v_bid.bid_amount_minor,
        status = 'ASSIGNED',
        state_version = state_version + 1,
        updated_at = NOW()
    WHERE id = v_load.id;

    INSERT INTO public.sys_outbox_events (aggregate_type, aggregate_id, event_name, payload_json)
    VALUES ('frt_load', v_load.id::TEXT, 'LOAD_ASSIGNED', jsonb_build_object('load_id', v_load.id, 'carrier_id', v_bid.carrier_id, 'bid_id', v_bid.id, 'agreed_rate_minor', v_bid.bid_amount_minor));

    RETURN jsonb_build_object('success', TRUE, 'load_id', v_load.id, 'agreed_rate_minor', v_bid.bid_amount_minor);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_submit_epod_offline(
    p_idempotency_key TEXT,
    p_load_id UUID,
    p_otp_hash TEXT,
    p_receiver_name TEXT,
    p_signature_path TEXT DEFAULT NULL,
    p_photo_paths JSONB DEFAULT '[]'::jsonb,
    p_delivered_qty JSONB DEFAULT '[]'::jsonb,
    p_has_shortage BOOLEAN DEFAULT FALSE,
    p_geo_lat NUMERIC DEFAULT NULL,
    p_geo_lng NUMERIC DEFAULT NULL,
    p_geo_distance_m INTEGER DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_existing UUID;
    v_load public.frt_loads%ROWTYPE;
    v_epod_id UUID;
    v_flagged BOOLEAN := COALESCE(p_geo_distance_m, 0) > 500;
BEGIN
    SELECT id INTO v_existing FROM public.frt_epod_records WHERE idempotency_key = p_idempotency_key;
    IF v_existing IS NOT NULL THEN
        RETURN jsonb_build_object('success', TRUE, 'status', 'already_verified', 'epod_id', v_existing);
    END IF;

    SELECT * INTO v_load FROM public.frt_loads WHERE id = p_load_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('success', FALSE, 'error', 'NOT_FOUND'); END IF;
    IF v_load.otp_hash <> p_otp_hash THEN
        RETURN jsonb_build_object('success', FALSE, 'error', 'INVALID_OTP');
    END IF;

    INSERT INTO public.frt_epod_records (
        load_id, idempotency_key, otp_verified, receiver_name, signature_storage_path,
        photo_paths_json, delivered_qty_json, has_shortage, geo_lat, geo_lng, geo_distance_m, geofence_flagged
    ) VALUES (
        v_load.id, p_idempotency_key, TRUE, COALESCE(NULLIF(p_receiver_name, ''), 'Receiver'), p_signature_path,
        COALESCE(p_photo_paths, '[]'::jsonb), COALESCE(p_delivered_qty, '[]'::jsonb), COALESCE(p_has_shortage, FALSE),
        p_geo_lat, p_geo_lng, p_geo_distance_m, v_flagged
    ) RETURNING id INTO v_epod_id;

    UPDATE public.frt_loads
    SET status = 'DELIVERED', state_version = state_version + 1, updated_at = NOW()
    WHERE id = v_load.id;

    INSERT INTO public.sys_outbox_events (aggregate_type, aggregate_id, event_name, payload_json)
    VALUES ('frt_epod', v_epod_id::TEXT, 'EPOD_VERIFIED', jsonb_build_object(
        'load_id', v_load.id, 'sub_order_id', v_load.sub_order_id, 'has_shortage', COALESCE(p_has_shortage, FALSE), 'geofence_flagged', v_flagged
    ));

    RETURN jsonb_build_object('success', TRUE, 'epod_id', v_epod_id, 'geofence_flagged', v_flagged, 'has_shortage', COALESCE(p_has_shortage, FALSE));
END;
$$;
