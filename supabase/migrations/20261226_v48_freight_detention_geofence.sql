-- =============================================================================
-- Kora Stock v48 — Uber Freight / Convoy Grade Upgrade:
-- Detention/Waiting Fees, Auto-Geofence Arrival Events, Road Condition & Settlement
-- Zero Breaking Changes: Purely additive columns & RPCs on top of v44-v47.
-- =============================================================================

-- 1. Support Eurotracker & Trailer explicit vehicle class codes alongside legacy codes
ALTER TABLE public.frt_carriers
    DROP CONSTRAINT IF EXISTS frt_carriers_vehicle_class_check;
ALTER TABLE public.frt_carriers
    ADD CONSTRAINT frt_carriers_vehicle_class_check CHECK (
        vehicle_class IN ('PICKUP', 'ISUZU_FSR', 'SINO_20T', 'EUROTRACKER', 'FLATBED_40FT', 'TRAILER', 'REEFER')
    );

-- 2. Extend frt_loads with Geofence Arrival Timestamps, Detention & Road Condition
ALTER TABLE public.frt_loads
    ADD COLUMN IF NOT EXISTS arrived_pickup_at TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS departed_pickup_at TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS arrived_dropoff_at TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS free_waiting_mins INTEGER NOT NULL DEFAULT 60,
    ADD COLUMN IF NOT EXISTS detention_billable_mins INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS detention_fee_minor BIGINT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS road_condition TEXT NOT NULL DEFAULT 'SMOOTH' CHECK (road_condition IN ('SMOOTH', 'MODERATE', 'HEAVY', 'WEATHER')),
    ADD COLUMN IF NOT EXISTS trip_expenses_minor BIGINT NOT NULL DEFAULT 0;

-- 3. Extend frt_epod_records with QR verification & proof method metadata
ALTER TABLE public.frt_epod_records
    ADD COLUMN IF NOT EXISTS qr_verified BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS proof_methods_json JSONB NOT NULL DEFAULT '[]'::jsonb;

-- 4. Geofence Events & Detention Audit Log
CREATE TABLE IF NOT EXISTS public.frt_geofence_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idempotency_key TEXT NOT NULL UNIQUE,
    load_id UUID NOT NULL REFERENCES public.frt_loads(id) ON DELETE CASCADE,
    zone_type TEXT NOT NULL CHECK (zone_type IN ('PICKUP', 'DROPOFF')),
    event_type TEXT NOT NULL CHECK (event_type IN ('ARRIVED', 'DEPARTED')),
    lat NUMERIC(10, 6) NOT NULL,
    lng NUMERIC(10, 6) NOT NULL,
    distance_m INTEGER NOT NULL DEFAULT 0,
    recorded_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_frt_geo_events_load ON public.frt_geofence_events (load_id, recorded_at_utc DESC);
ALTER TABLE public.frt_geofence_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS frt_geo_events_read ON public.frt_geofence_events;
CREATE POLICY frt_geo_events_read ON public.frt_geofence_events
    FOR SELECT USING (
        public.fn_has_role_scope('ADMIN')
        OR EXISTS (
            SELECT 1 FROM public.frt_loads l
            LEFT JOIN public.mkt_sub_orders s ON s.id = l.sub_order_id
            WHERE l.id = load_id
              AND (public.fn_has_role_scope('SELLER', l.shipper_org_id) OR s.buyer_user_id = auth.uid())
        )
    );

-- 5. Atomic Geofence Arrival & Detention Checkpoint RPC
CREATE OR REPLACE FUNCTION public.rpc_record_geofence_event(
    p_idempotency_key TEXT,
    p_load_id UUID,
    p_zone_type TEXT,
    p_event_type TEXT,
    p_lat NUMERIC,
    p_lng NUMERIC,
    p_distance_m INTEGER DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_existing UUID;
    v_load public.frt_loads%ROWTYPE;
    v_ev_id UUID;
BEGIN
    SELECT id INTO v_existing FROM public.frt_geofence_events WHERE idempotency_key = p_idempotency_key;
    IF v_existing IS NOT NULL THEN
        RETURN jsonb_build_object('success', TRUE, 'status', 'already_recorded', 'event_id', v_existing);
    END IF;

    SELECT * INTO v_load FROM public.frt_loads WHERE id = p_load_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('success', FALSE, 'error', 'NOT_FOUND'); END IF;

    INSERT INTO public.frt_geofence_events (idempotency_key, load_id, zone_type, event_type, lat, lng, distance_m)
    VALUES (p_idempotency_key, p_load_id, p_zone_type, p_event_type, p_lat, p_lng, COALESCE(p_distance_m, 0))
    RETURNING id INTO v_ev_id;

    IF p_zone_type = 'PICKUP' AND p_event_type = 'ARRIVED' AND v_load.arrived_pickup_at IS NULL THEN
        UPDATE public.frt_loads SET arrived_pickup_at = NOW(), updated_at = NOW() WHERE id = v_load.id;
    ELSIF p_zone_type = 'PICKUP' AND p_event_type = 'DEPARTED' THEN
        UPDATE public.frt_loads SET departed_pickup_at = NOW(), updated_at = NOW() WHERE id = v_load.id;
    ELSIF p_zone_type = 'DROPOFF' AND p_event_type = 'ARRIVED' THEN
        UPDATE public.frt_loads
        SET arrived_dropoff_at = COALESCE(arrived_dropoff_at, NOW()),
            status = CASE WHEN status = 'IN_TRANSIT' THEN 'ARRIVED' ELSE status END,
            state_version = state_version + 1,
            updated_at = NOW()
        WHERE id = v_load.id;
    END IF;

    INSERT INTO public.sys_outbox_events (aggregate_type, aggregate_id, event_name, payload_json)
    VALUES ('frt_load', v_load.id::TEXT, 'GEOFENCE_' || p_zone_type || '_' || p_event_type,
            jsonb_build_object('load_id', v_load.id, 'zone', p_zone_type, 'distance_m', COALESCE(p_distance_m, 0)));

    RETURN jsonb_build_object('success', TRUE, 'event_id', v_ev_id);
END;
$$;
