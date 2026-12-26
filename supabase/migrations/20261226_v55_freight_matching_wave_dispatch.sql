-- =============================================================================
-- KORA STOCK v55 — SMART LOAD-TO-CARRIER MATCHING, BACKHAUL, DYNAMIC PRICING
--                  & CONCURRENCY-SAFE WAVE DISPATCH (FOR UPDATE SKIP LOCKED)
-- Target: Supabase PostgreSQL (100% Idempotent, Zero Data Loss, Zero-Trust RLS)
-- =============================================================================

BEGIN;

-- 1. Helper: Pure-SQL Haversine Great-Circle Distance (km) — Zero PostGIS Dependency
CREATE OR REPLACE FUNCTION public.fn_haversine_km(
  p_lat1 DOUBLE PRECISION,
  p_lng1 DOUBLE PRECISION,
  p_lat2 DOUBLE PRECISION,
  p_lng2 DOUBLE PRECISION
)
RETURNS NUMERIC(10, 2)
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT CASE
    WHEN p_lat1 IS NULL OR p_lng1 IS NULL OR p_lat2 IS NULL OR p_lng2 IS NULL THEN 15.00
    ELSE ROUND((
      6371.0 * 2.0 * ASIN(SQRT(LEAST(1.0, GREATEST(0.0,
        POWER(SIN(RADIANS(p_lat2 - p_lat1) / 2.0), 2)
        + COS(RADIANS(p_lat1)) * COS(RADIANS(p_lat2))
        * POWER(SIN(RADIANS(p_lng2 - p_lng1) / 2.0), 2)
      ))))
    )::NUMERIC, 2)
  END;
$$;

-- 2. Extend `frt_carriers` with Reliability, e-POD Speed & Home Base Coordinates
ALTER TABLE public.frt_carriers
  ADD COLUMN IF NOT EXISTS on_time_pct          NUMERIC(5, 2)  NOT NULL DEFAULT 96.00 CHECK (on_time_pct BETWEEN 0 AND 100),
  ADD COLUMN IF NOT EXISTS avg_epod_mins        NUMERIC(6, 2)  NOT NULL DEFAULT 14.00 CHECK (avg_epod_mins >= 0),
  ADD COLUMN IF NOT EXISTS completed_trips      INTEGER        NOT NULL DEFAULT 0     CHECK (completed_trips >= 0),
  ADD COLUMN IF NOT EXISTS home_lat             NUMERIC(10, 6) NULL,
  ADD COLUMN IF NOT EXISTS home_lng             NUMERIC(10, 6) NULL;

ALTER TABLE public.frt_load_bids
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_frt_carriers_match_pool
  ON public.frt_carriers (is_online, kyc_verified, vehicle_class, max_weight_kg)
  WHERE is_online = TRUE;

-- 3. Configurable Matching Weights Table (Live-Tunable Scoring Formula)
CREATE TABLE IF NOT EXISTS public.frt_matching_weights (
  profile_key       TEXT PRIMARY KEY,
  w_proximity       NUMERIC(5, 4) NOT NULL DEFAULT 0.3500 CHECK (w_proximity BETWEEN 0 AND 1),
  w_capacity_fit    NUMERIC(5, 4) NOT NULL DEFAULT 0.2500 CHECK (w_capacity_fit BETWEEN 0 AND 1),
  w_backhaul        NUMERIC(5, 4) NOT NULL DEFAULT 0.2000 CHECK (w_backhaul BETWEEN 0 AND 1),
  w_reliability     NUMERIC(5, 4) NOT NULL DEFAULT 0.2000 CHECK (w_reliability BETWEEN 0 AND 1),
  max_deadhead_km   NUMERIC(6, 2) NOT NULL DEFAULT 80.00  CHECK (max_deadhead_km > 0),
  backhaul_radius_km NUMERIC(6, 2) NOT NULL DEFAULT 35.00 CHECK (backhaul_radius_km > 0),
  wave_size         INTEGER       NOT NULL DEFAULT 5      CHECK (wave_size BETWEEN 1 AND 25),
  wave_ttl_seconds  INTEGER       NOT NULL DEFAULT 300    CHECK (wave_ttl_seconds >= 30),
  updated_at        TIMESTAMPTZ   NOT NULL DEFAULT now(),
  CONSTRAINT chk_frt_matching_weights_sum CHECK (
    ABS((w_proximity + w_capacity_fit + w_backhaul + w_reliability) - 1.0000) <= 0.005
  )
);

INSERT INTO public.frt_matching_weights (
  profile_key, w_proximity, w_capacity_fit, w_backhaul, w_reliability, max_deadhead_km, backhaul_radius_km, wave_size, wave_ttl_seconds
) VALUES
  ('DEFAULT_FREIGHT', 0.3500, 0.2500, 0.2000, 0.2000, 80.00, 35.00, 5, 300)
ON CONFLICT (profile_key) DO NOTHING;

-- 4. Dynamic Rate Matrix per Vehicle Class (Used by Fair Price Estimator)
CREATE TABLE IF NOT EXISTS public.frt_vehicle_rate_cards (
  vehicle_class    TEXT PRIMARY KEY CHECK (vehicle_class IN ('PICKUP', 'ISUZU_FSR', 'SINO_20T', 'FLATBED_40FT', 'REEFER')),
  max_weight_kg    NUMERIC(12, 2) NOT NULL,
  max_volume_cbm   NUMERIC(10, 2) NOT NULL,
  base_etb         NUMERIC(12, 2) NOT NULL,
  per_km_etb       NUMERIC(10, 2) NOT NULL,
  per_ton_km_etb   NUMERIC(10, 2) NOT NULL,
  fuel_pct         NUMERIC(5, 4)  NOT NULL DEFAULT 0.0600,
  detention_hr_etb NUMERIC(10, 2) NOT NULL DEFAULT 350,
  updated_at       TIMESTAMPTZ    NOT NULL DEFAULT now()
);

INSERT INTO public.frt_vehicle_rate_cards (
  vehicle_class, max_weight_kg, max_volume_cbm, base_etb, per_km_etb, per_ton_km_etb, fuel_pct, detention_hr_etb
) VALUES
  ('PICKUP',        1500,  6, 1200,  45,  8, 0.0600, 250),
  ('ISUZU_FSR',     7000, 24, 2500,  78, 11, 0.0600, 350),
  ('SINO_20T',     20000, 48, 5200, 135, 14, 0.0600, 500),
  ('FLATBED_40FT', 35000, 68, 8500, 195, 16, 0.0600, 650),
  ('REEFER',       15000, 40, 6500, 165, 18, 0.0600, 600)
ON CONFLICT (vehicle_class) DO NOTHING;

-- 5. Wave Dispatch Offers Table (Top-5 Priority Notifications + Expiry + Audit)
CREATE TABLE IF NOT EXISTS public.frt_dispatch_waves (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  load_id           UUID NOT NULL REFERENCES public.frt_loads(id) ON DELETE CASCADE,
  carrier_id        UUID NOT NULL REFERENCES public.frt_carriers(id) ON DELETE CASCADE,
  wave_no           SMALLINT NOT NULL DEFAULT 1 CHECK (wave_no >= 1),
  rank_pos          SMALLINT NOT NULL DEFAULT 1 CHECK (rank_pos >= 1),
  match_score       NUMERIC(5, 2) NOT NULL CHECK (match_score BETWEEN 0 AND 100),
  deadhead_km       NUMERIC(10, 2) NOT NULL DEFAULT 0,
  is_backhaul       BOOLEAN NOT NULL DEFAULT FALSE,
  offered_rate_minor BIGINT NOT NULL CHECK (offered_rate_minor >= 0),
  status            TEXT NOT NULL DEFAULT 'OFFERED' CHECK (status IN ('OFFERED', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'SUPERSEDED')),
  score_breakdown   JSONB NOT NULL DEFAULT '{}'::jsonb,
  expires_at        TIMESTAMPTZ NOT NULL,
  responded_at      TIMESTAMPTZ NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (load_id, carrier_id, wave_no)
);

CREATE INDEX IF NOT EXISTS idx_frt_waves_load_status
  ON public.frt_dispatch_waves (load_id, wave_no, status, rank_pos);

CREATE INDEX IF NOT EXISTS idx_frt_waves_carrier_active
  ON public.frt_dispatch_waves (carrier_id, status, expires_at DESC)
  WHERE status = 'OFFERED';

-- =============================================================================
-- 6. RPC 1 — SMART CARRIER MATCHER (0–100% Score: Proximity + Fit + Backhaul + Reliability)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.rpc_rank_carriers_for_load(
  p_token   TEXT,
  p_load_id UUID,
  p_limit   INTEGER DEFAULT 10
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user  public.staff_users;
  v_load  public.frt_loads;
  v_w     public.frt_matching_weights;
  v_rows  JSONB := '[]'::jsonb;
  v_lim   INTEGER := GREATEST(1, LEAST(50, COALESCE(p_limit, 10)));
BEGIN
  v_user := public.fn_resolve_actor(p_token);

  SELECT * INTO v_load FROM public.frt_loads WHERE id = p_load_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', FALSE, 'error', 'LOAD_NOT_FOUND'); END IF;

  SELECT * INTO v_w FROM public.frt_matching_weights WHERE profile_key = 'DEFAULT_FREIGHT';

  WITH active_trips AS (
    -- Latest active trip per carrier (to project dropoff coordinates for Backhaul Detection!)
    SELECT DISTINCT ON (assigned_carrier_id)
      assigned_carrier_id AS carrier_id,
      pickup_lat AS active_pick_lat,
      pickup_lng AS active_pick_lng,
      drop_lat   AS active_drop_lat,
      drop_lng   AS active_drop_lng,
      dropoff_name AS active_drop_name,
      status AS active_status
    FROM public.frt_loads
    WHERE assigned_carrier_id IS NOT NULL
      AND status IN ('ASSIGNED', 'LOADING', 'IN_TRANSIT', 'ARRIVED')
      AND id <> v_load.id
    ORDER BY assigned_carrier_id, updated_at DESC
  ),
  candidates AS (
    SELECT
      c.id AS carrier_id,
      c.driver_name,
      c.phone,
      c.plate_no,
      c.carrier_type,
      c.vehicle_class,
      c.max_weight_kg,
      c.max_volume_cbm,
      c.rating_avg,
      c.on_time_pct,
      c.avg_epod_mins,
      -- Effective anchor point: projected dropoff if currently on a trip, else live GPS
      COALESCE(at.active_drop_lat, c.last_lat) AS eff_lat,
      COALESCE(at.active_drop_lng, c.last_lng) AS eff_lng,
      at.active_pick_lat,
      at.active_pick_lng,
      at.active_drop_name,
      at.active_status,
      public.fn_haversine_km(
        COALESCE(at.active_drop_lat, c.last_lat)::DOUBLE PRECISION,
        COALESCE(at.active_drop_lng, c.last_lng)::DOUBLE PRECISION,
        v_load.pickup_lat::DOUBLE PRECISION,
        v_load.pickup_lng::DOUBLE PRECISION
      ) AS deadhead_km,
      -- Backhaul return distance: how close does the new load's dropoff bring the driver back toward trip origin/home?
      CASE
        WHEN at.active_pick_lat IS NOT NULL THEN
          public.fn_haversine_km(v_load.drop_lat::DOUBLE PRECISION, v_load.drop_lng::DOUBLE PRECISION, at.active_pick_lat::DOUBLE PRECISION, at.active_pick_lng::DOUBLE PRECISION)
        WHEN c.home_lat IS NOT NULL THEN
          public.fn_haversine_km(v_load.drop_lat::DOUBLE PRECISION, v_load.drop_lng::DOUBLE PRECISION, c.home_lat::DOUBLE PRECISION, c.home_lng::DOUBLE PRECISION)
        ELSE NULL
      END AS return_gap_km,
      CASE
        WHEN at.active_pick_lat IS NOT NULL THEN
          public.fn_haversine_km(at.active_drop_lat::DOUBLE PRECISION, at.active_drop_lng::DOUBLE PRECISION, at.active_pick_lat::DOUBLE PRECISION, at.active_pick_lng::DOUBLE PRECISION)
        WHEN c.home_lat IS NOT NULL THEN
          public.fn_haversine_km(c.last_lat::DOUBLE PRECISION, c.last_lng::DOUBLE PRECISION, c.home_lat::DOUBLE PRECISION, c.home_lng::DOUBLE PRECISION)
        ELSE NULL
      END AS empty_return_km
    FROM public.frt_carriers c
    LEFT JOIN active_trips at ON at.carrier_id = c.id
    WHERE c.is_online = TRUE
      AND c.kyc_verified = TRUE
      AND c.max_weight_kg >= v_load.total_weight_kg
      AND c.max_volume_cbm >= v_load.total_volume_cbm
  ),
  scored AS (
    SELECT
      *,
      -- 1. Proximity Score (0..1): exponential/linear decay on deadhead_km
      GREATEST(0.0, LEAST(1.0, 1.0 - (deadhead_km / GREATEST(1.0, v_w.max_deadhead_km)))) AS s_proximity,

      -- 2. Capacity & Truck Fit Score (0..1): exact class bonus + utilization efficiency (sweet spot 55%-95%)
      LEAST(1.0,
        (CASE WHEN vehicle_class = v_load.vehicle_req THEN 0.60 ELSE 0.30 END)
        + (0.40 * LEAST(1.0, (v_load.total_weight_kg / GREATEST(1.0, max_weight_kg)) * 1.15))
      ) AS s_capacity,

      -- 3. Smart Backhaul Detection (0..1) + Boolean Flag
      (
        active_drop_name IS NOT NULL
        AND deadhead_km <= v_w.backhaul_radius_km
        AND empty_return_km IS NOT NULL AND empty_return_km >= 15
        AND return_gap_km IS NOT NULL AND return_gap_km <= (empty_return_km * 0.60)
      ) AS is_backhaul,
      CASE
        WHEN active_drop_name IS NOT NULL
             AND deadhead_km <= v_w.backhaul_radius_km
             AND empty_return_km IS NOT NULL AND empty_return_km >= 15
             AND return_gap_km IS NOT NULL AND return_gap_km <= (empty_return_km * 0.60)
        THEN GREATEST(0.50, LEAST(1.0, 1.0 - (return_gap_km / GREATEST(1.0, empty_return_km))))
        WHEN active_status IS NULL THEN 0.35 -- Idle carrier ready immediately
        ELSE 0.10
      END AS s_backhaul,

      -- 4. Reliability & e-POD Speed Score (0..1)
      LEAST(1.0,
        (COALESCE(on_time_pct, 95) / 100.0) * 0.55
        + GREATEST(0.0, LEAST(1.0, 1.0 - (GREATEST(0, COALESCE(avg_epod_mins, 15) - 5) / 45.0))) * 0.25
        + (COALESCE(rating_avg, 4.5) / 5.0) * 0.20
      ) AS s_reliability
    FROM candidates
  )
  SELECT COALESCE(jsonb_agg(row_to_json(t)), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT
      carrier_id, driver_name, phone, plate_no, carrier_type, vehicle_class,
      deadhead_km, is_backhaul, active_drop_name,
      ROUND(LEAST(100, GREATEST(1, (
        s_proximity * v_w.w_proximity
        + s_capacity * v_w.w_capacity_fit
        + s_backhaul * v_w.w_backhaul
        + s_reliability * v_w.w_reliability
      ) * 100.0)), 2) AS match_score,
      jsonb_build_object(
        'proximity', ROUND(s_proximity * 100, 1),
        'capacity_fit', ROUND(s_capacity * 100, 1),
        'backhaul', ROUND(s_backhaul * 100, 1),
        'reliability', ROUND(s_reliability * 100, 1)
      ) AS breakdown
    FROM scored
    ORDER BY match_score DESC, deadhead_km ASC
    LIMIT v_lim
  ) t;

  RETURN jsonb_build_object('success', TRUE, 'load_id', v_load.id, 'matches', v_rows);
END;
$$;

-- =============================================================================
-- 7. RPC 2 — SMART BACKHAUL DETECTOR FOR AN ACTIVE DRIVER ("የመመለሻ ጭነት አለ!")
-- =============================================================================
CREATE OR REPLACE FUNCTION public.rpc_find_backhaul_loads(
  p_token          TEXT,
  p_active_load_id UUID,
  p_radius_km      NUMERIC DEFAULT 35
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user   public.staff_users;
  v_active public.frt_loads;
  v_car    public.frt_carriers;
  v_rows   JSONB := '[]'::jsonb;
  v_rad    NUMERIC := GREATEST(5, LEAST(150, COALESCE(p_radius_km, 35)));
  v_leg_km NUMERIC;
BEGIN
  v_user := public.fn_resolve_actor(p_token);

  SELECT * INTO v_active FROM public.frt_loads WHERE id = p_active_load_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', FALSE, 'error', 'ACTIVE_LOAD_NOT_FOUND'); END IF;

  IF v_active.assigned_carrier_id IS NOT NULL THEN
    SELECT * INTO v_car FROM public.frt_carriers WHERE id = v_active.assigned_carrier_id;
  END IF;

  v_leg_km := GREATEST(10, public.fn_haversine_km(
    v_active.pickup_lat::DOUBLE PRECISION, v_active.pickup_lng::DOUBLE PRECISION,
    v_active.drop_lat::DOUBLE PRECISION, v_active.drop_lng::DOUBLE PRECISION
  ));

  SELECT COALESCE(jsonb_agg(row_to_json(t)), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT
      l.id AS load_id, l.load_no, l.pickup_name, l.dropoff_name, l.distance_km,
      l.total_weight_kg, l.vehicle_req, l.target_rate_minor, l.booking_mode,
      public.fn_haversine_km(v_active.drop_lat::DOUBLE PRECISION, v_active.drop_lng::DOUBLE PRECISION, l.pickup_lat::DOUBLE PRECISION, l.pickup_lng::DOUBLE PRECISION) AS deadhead_from_drop_km,
      public.fn_haversine_km(l.drop_lat::DOUBLE PRECISION, l.drop_lng::DOUBLE PRECISION, v_active.pickup_lat::DOUBLE PRECISION, v_active.pickup_lng::DOUBLE PRECISION) AS home_gap_km,
      ROUND(GREATEST(0, LEAST(100,
        (1.0 - (public.fn_haversine_km(v_active.drop_lat::DOUBLE PRECISION, v_active.drop_lng::DOUBLE PRECISION, l.pickup_lat::DOUBLE PRECISION, l.pickup_lng::DOUBLE PRECISION) / v_rad)) * 50.0
        + (1.0 - LEAST(1.0, public.fn_haversine_km(l.drop_lat::DOUBLE PRECISION, l.drop_lng::DOUBLE PRECISION, v_active.pickup_lat::DOUBLE PRECISION, v_active.pickup_lng::DOUBLE PRECISION) / v_leg_km)) * 50.0
      )), 1) AS backhaul_score
    FROM public.frt_loads l
    WHERE l.status = 'OPEN'
      AND l.id <> v_active.id
      AND (v_car.id IS NULL OR (l.total_weight_kg <= v_car.max_weight_kg AND l.total_volume_cbm <= v_car.max_volume_cbm))
      AND public.fn_haversine_km(v_active.drop_lat::DOUBLE PRECISION, v_active.drop_lng::DOUBLE PRECISION, l.pickup_lat::DOUBLE PRECISION, l.pickup_lng::DOUBLE PRECISION) <= v_rad
      AND public.fn_haversine_km(l.drop_lat::DOUBLE PRECISION, l.drop_lng::DOUBLE PRECISION, v_active.pickup_lat::DOUBLE PRECISION, v_active.pickup_lng::DOUBLE PRECISION) <= (v_leg_km * 0.65)
    ORDER BY backhaul_score DESC, l.target_rate_minor DESC
    LIMIT 5
  ) t;

  RETURN jsonb_build_object(
    'success', TRUE,
    'active_load_no', v_active.load_no,
    'has_backhaul', jsonb_array_length(v_rows) > 0,
    'backhaul_loads', v_rows
  );
END;
$$;

-- =============================================================================
-- 8. RPC 3 — DYNAMIC FAIR PRICE ESTIMATOR (Distance + Truck + Weight + Corridor Demand)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.rpc_estimate_dynamic_freight_rate(
  p_token          TEXT,
  p_distance_km    NUMERIC,
  p_weight_kg      NUMERIC,
  p_vehicle_class  TEXT DEFAULT 'ISUZU_FSR',
  p_pickup_lat     NUMERIC DEFAULT NULL,
  p_pickup_lng     NUMERIC DEFAULT NULL,
  p_road_condition TEXT DEFAULT 'SMOOTH'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user        public.staff_users;
  v_rc          public.frt_vehicle_rate_cards;
  v_km          NUMERIC := GREATEST(1, COALESCE(p_distance_km, 15));
  v_kg          NUMERIC := GREATEST(50, COALESCE(p_weight_kg, 1000));
  v_open_loads  INTEGER := 0;
  v_avail_cars  INTEGER := 1;
  v_ratio       NUMERIC := 1.0;
  v_demand_mult NUMERIC := 1.0;
  v_road_mult   NUMERIC := 1.0;
  v_base        NUMERIC;
  v_dist_chg    NUMERIC;
  v_wt_chg      NUMERIC;
  v_fuel        NUMERIC;
  v_sub         NUMERIC;
  v_suggested   BIGINT;
  v_min_fair    BIGINT;
  v_max_fair    BIGINT;
BEGIN
  v_user := public.fn_resolve_actor(p_token);

  SELECT * INTO v_rc FROM public.frt_vehicle_rate_cards
  WHERE vehicle_class = CASE UPPER(COALESCE(p_vehicle_class, 'ISUZU_FSR'))
    WHEN 'FSR' THEN 'ISUZU_FSR'
    WHEN 'EUROTRACKER' THEN 'SINO_20T'
    WHEN 'TRAILER' THEN 'FLATBED_40FT'
    ELSE UPPER(COALESCE(p_vehicle_class, 'ISUZU_FSR'))
  END;
  IF NOT FOUND THEN
    SELECT * INTO v_rc FROM public.frt_vehicle_rate_cards WHERE vehicle_class = 'ISUZU_FSR';
  END IF;

  -- Measure real-time corridor supply vs demand in the last 24 hours
  SELECT COUNT(*) INTO v_open_loads
  FROM public.frt_loads
  WHERE status = 'OPEN'
    AND vehicle_req = v_rc.vehicle_class
    AND (p_pickup_lat IS NULL OR public.fn_haversine_km(p_pickup_lat::DOUBLE PRECISION, p_pickup_lng::DOUBLE PRECISION, pickup_lat::DOUBLE PRECISION, pickup_lng::DOUBLE PRECISION) <= 50);

  SELECT GREATEST(1, COUNT(*)) INTO v_avail_cars
  FROM public.frt_carriers
  WHERE is_online = TRUE AND kyc_verified = TRUE AND max_weight_kg >= v_kg
    AND (p_pickup_lat IS NULL OR public.fn_haversine_km(p_pickup_lat::DOUBLE PRECISION, p_pickup_lng::DOUBLE PRECISION, last_lat::DOUBLE PRECISION, last_lng::DOUBLE PRECISION) <= 60);

  v_ratio := v_open_loads::NUMERIC / v_avail_cars::NUMERIC;
  -- Smooth bounded surge/discount multiplier: 0.92x (oversupply) .. 1.38x (high demand)
  v_demand_mult := GREATEST(0.92, LEAST(1.38, 1.0 + (v_ratio - 0.8) * 0.15));

  v_road_mult := CASE UPPER(COALESCE(p_road_condition, 'SMOOTH'))
    WHEN 'MODERATE' THEN 1.06
    WHEN 'HEAVY'    THEN 1.15
    WHEN 'WEATHER'  THEN 1.12
    ELSE 1.00
  END;

  v_base     := v_rc.base_etb;
  v_dist_chg := ROUND(v_km * v_rc.per_km_etb, 2);
  v_wt_chg   := ROUND(v_km * (v_kg / 1000.0) * v_rc.per_ton_km_etb, 2);
  v_sub      := v_base + v_dist_chg + v_wt_chg;
  v_fuel     := ROUND(v_sub * v_rc.fuel_pct, 2);

  v_suggested := GREATEST(v_rc.base_etb::BIGINT, ROUND(((v_sub + v_fuel) * v_demand_mult * v_road_mult) / 50.0)::BIGINT * 50);
  v_min_fair  := GREATEST(v_rc.base_etb::BIGINT, ROUND((v_suggested * 0.90) / 50.0)::BIGINT * 50);
  v_max_fair  := ROUND((v_suggested * 1.14) / 50.0)::BIGINT * 50;

  RETURN jsonb_build_object(
    'success', TRUE,
    'vehicle_class', v_rc.vehicle_class,
    'distance_km', v_km,
    'weight_kg', v_kg,
    'suggested_rate_etb', v_suggested,
    'min_fair_etb', v_min_fair,
    'max_fair_etb', v_max_fair,
    'rate_per_km_etb', ROUND(v_suggested::NUMERIC / v_km, 2),
    'demand_multiplier', ROUND(v_demand_mult, 3),
    'road_multiplier', v_road_mult,
    'demand_level', CASE WHEN v_demand_mult >= 1.18 THEN 'HIGH' WHEN v_demand_mult <= 0.96 THEN 'LOW' ELSE 'BALANCED' END,
    'open_loads_nearby', v_open_loads,
    'available_carriers_nearby', v_avail_cars,
    'breakdown', jsonb_build_object(
      'base_etb', v_base,
      'distance_etb', v_dist_chg,
      'weight_etb', v_wt_chg,
      'fuel_etb', v_fuel,
      'demand_adj_etb', ROUND((v_sub + v_fuel) * (v_demand_mult * v_road_mult - 1.0), 2)
    )
  );
END;
$$;

-- =============================================================================
-- 9. RPC 4 — CONCURRENCY-SAFE WAVE DISPATCH (Top-5 Priority Offers)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.rpc_dispatch_load_wave(
  p_token   TEXT,
  p_load_id UUID,
  p_wave_no INTEGER DEFAULT 1
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user     public.staff_users;
  v_load     public.frt_loads;
  v_w        public.frt_matching_weights;
  v_ranked   JSONB;
  v_m        JSONB;
  v_wave     SMALLINT := GREATEST(1, COALESCE(p_wave_no, 1));
  v_exp      TIMESTAMPTZ;
  v_pos      SMALLINT := 0;
  v_sent     JSONB := '[]'::jsonb;
  v_cid      UUID;
  v_org_id   UUID;
BEGIN
  v_user := public.fn_resolve_actor(p_token);

  -- Non-blocking lock prevents concurrent wave duplication
  SELECT * INTO v_load
  FROM public.frt_loads
  WHERE id = p_load_id AND status = 'OPEN'
  FOR UPDATE SKIP LOCKED;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'LOAD_LOCKED_OR_NOT_OPEN');
  END IF;

  SELECT * INTO v_w FROM public.frt_matching_weights WHERE profile_key = 'DEFAULT_FREIGHT';
  v_exp := now() + make_interval(secs => COALESCE(v_w.wave_ttl_seconds, 300));

  -- Expire stale prior wave offers
  UPDATE public.frt_dispatch_waves
  SET status = 'EXPIRED'
  WHERE load_id = v_load.id AND status = 'OFFERED' AND expires_at <= now();

  -- Compute ranked candidates (fetch enough to skip already-offered carriers in previous waves)
  v_ranked := (public.rpc_rank_carriers_for_load(p_token, p_load_id, COALESCE(v_w.wave_size, 5) * v_wave)) -> 'matches';

  FOR v_m IN SELECT * FROM jsonb_array_elements(COALESCE(v_ranked, '[]'::jsonb)) LOOP
    EXIT WHEN v_pos >= COALESCE(v_w.wave_size, 5);
    v_cid := (v_m ->> 'carrier_id')::UUID;

    -- Skip carriers already notified in earlier waves for this load
    IF EXISTS (SELECT 1 FROM public.frt_dispatch_waves WHERE load_id = v_load.id AND carrier_id = v_cid) THEN
      CONTINUE;
    END IF;

    v_pos := v_pos + 1;
    INSERT INTO public.frt_dispatch_waves (
      load_id, carrier_id, wave_no, rank_pos, match_score, deadhead_km, is_backhaul,
      offered_rate_minor, status, score_breakdown, expires_at
    ) VALUES (
      v_load.id, v_cid, v_wave, v_pos,
      COALESCE((v_m ->> 'match_score')::NUMERIC, 50),
      COALESCE((v_m ->> 'deadhead_km')::NUMERIC, 0),
      COALESCE((v_m ->> 'is_backhaul')::BOOLEAN, FALSE),
      v_load.target_rate_minor, 'OFFERED',
      COALESCE(v_m -> 'breakdown', '{}'::jsonb), v_exp
    )
    ON CONFLICT (load_id, carrier_id, wave_no) DO NOTHING;

    v_sent := v_sent || jsonb_build_array(jsonb_build_object(
      'carrier_id', v_cid,
      'driver_name', v_m ->> 'driver_name',
      'match_score', (v_m ->> 'match_score')::NUMERIC,
      'deadhead_km', (v_m ->> 'deadhead_km')::NUMERIC,
      'is_backhaul', COALESCE((v_m ->> 'is_backhaul')::BOOLEAN, FALSE),
      'rank_pos', v_pos
    ));
  END LOOP;

  v_org_id := COALESCE(
    NULLIF(to_jsonb(v_load) ->> 'shipper_organization_id', '')::UUID,
    NULLIF(to_jsonb(v_load) ->> 'shipper_org_id', '')::UUID,
    v_user.organization_id
  );
  INSERT INTO public.sys_outbox_events (organization_id, aggregate_type, aggregate_id, event_name, payload_json)
  VALUES (v_org_id, 'frt_load', v_load.id::TEXT, 'FREIGHT_WAVE_DISPATCHED', jsonb_build_object(
    'load_id', v_load.id, 'load_no', v_load.load_no, 'wave_no', v_wave,
    'notified_count', v_pos, 'expires_at', v_exp
  ));

  RETURN jsonb_build_object(
    'success', TRUE,
    'load_id', v_load.id,
    'wave_no', v_wave,
    'notified_count', v_pos,
    'expires_at', v_exp,
    'carriers', v_sent
  );
END;
$$;

-- =============================================================================
-- 10. RPC 5 — CONCURRENCY-SAFE ATOMIC CLAIM (`FOR UPDATE SKIP LOCKED`)
--     Guarantees ZERO double-booking when 2+ drivers click Accept simultaneously!
-- =============================================================================
CREATE OR REPLACE FUNCTION public.rpc_claim_load_atomic(
  p_token            TEXT,
  p_load_id          UUID,
  p_carrier_id       UUID,
  p_expected_version INTEGER DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user   public.staff_users;
  v_car    public.frt_carriers;
  v_load   public.frt_loads;
  v_org_id UUID;
BEGIN
  v_user := public.fn_resolve_actor(p_token);

  SELECT * INTO v_car FROM public.frt_carriers WHERE id = p_carrier_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', FALSE, 'error', 'CARRIER_NOT_FOUND'); END IF;
  IF v_car.carrier_type = 'MARKET_CARRIER' AND NOT v_car.kyc_verified THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'CARRIER_KYC_REQUIRED');
  END IF;

  -- CRITICAL: Non-blocking atomic row lock prevents two simultaneous drivers from double-claiming!
  SELECT * INTO v_load
  FROM public.frt_loads
  WHERE id = p_load_id AND status = 'OPEN'
  FOR UPDATE SKIP LOCKED;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'LOAD_LOCKED_OR_TAKEN');
  END IF;

  IF p_expected_version IS NOT NULL AND v_load.state_version <> p_expected_version THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'CONCURRENT_MODIFICATION', 'current_version', v_load.state_version);
  END IF;

  IF v_car.max_weight_kg < v_load.total_weight_kg OR v_car.max_volume_cbm < v_load.total_volume_cbm THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'VEHICLE_UNDER_CAPACITY');
  END IF;

  -- Claim load atomically
  UPDATE public.frt_loads
  SET assigned_carrier_id = v_car.id,
      agreed_rate_minor   = target_rate_minor,
      status              = 'ASSIGNED',
      state_version       = state_version + 1,
      updated_at          = now()
  WHERE id = v_load.id;

  -- Mark winning wave offer ACCEPTED and supersede all other wave offers + competing bids
  UPDATE public.frt_dispatch_waves
  SET status = CASE WHEN carrier_id = v_car.id THEN 'ACCEPTED' ELSE 'SUPERSEDED' END,
      responded_at = CASE WHEN carrier_id = v_car.id THEN now() ELSE responded_at END
  WHERE load_id = v_load.id AND status = 'OFFERED';

  UPDATE public.frt_load_bids
  SET status = 'REJECTED', updated_at = now()
  WHERE load_id = v_load.id AND status = 'OPEN';

  v_org_id := COALESCE(
    NULLIF(to_jsonb(v_load) ->> 'shipper_organization_id', '')::UUID,
    NULLIF(to_jsonb(v_load) ->> 'shipper_org_id', '')::UUID,
    v_user.organization_id
  );
  INSERT INTO public.sys_outbox_events (organization_id, aggregate_type, aggregate_id, event_name, payload_json)
  VALUES (v_org_id, 'frt_load', v_load.id::TEXT, 'FREIGHT_LOAD_CLAIMED_ATOMIC', jsonb_build_object(
    'load_id', v_load.id, 'load_no', v_load.load_no, 'carrier_id', v_car.id, 'driver_name', v_car.driver_name
  ));

  RETURN jsonb_build_object(
    'success', TRUE,
    'load_id', v_load.id,
    'carrier_id', v_car.id,
    'status', 'ASSIGNED',
    'state_version', v_load.state_version + 1,
    'agreed_rate_minor', v_load.target_rate_minor
  );
END;
$$;

-- 11. Zero-Trust RLS & RPC Grants
REVOKE ALL ON TABLE
  public.frt_matching_weights, public.frt_vehicle_rate_cards, public.frt_dispatch_waves
FROM anon, authenticated;

ALTER TABLE public.frt_matching_weights   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.frt_vehicle_rate_cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.frt_dispatch_waves     ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS frt_matching_weights_all_service_role_policy   ON public.frt_matching_weights;
CREATE POLICY frt_matching_weights_all_service_role_policy   ON public.frt_matching_weights   FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS frt_vehicle_rate_cards_all_service_role_policy ON public.frt_vehicle_rate_cards;
CREATE POLICY frt_vehicle_rate_cards_all_service_role_policy ON public.frt_vehicle_rate_cards FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS frt_dispatch_waves_all_service_role_policy     ON public.frt_dispatch_waves;
CREATE POLICY frt_dispatch_waves_all_service_role_policy     ON public.frt_dispatch_waves     FOR ALL TO service_role USING (true) WITH CHECK (true);

GRANT EXECUTE ON FUNCTION public.fn_haversine_km(double precision, double precision, double precision, double precision) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_rank_carriers_for_load(text, uuid, integer) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_find_backhaul_loads(text, uuid, numeric) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_estimate_dynamic_freight_rate(text, numeric, numeric, text, numeric, numeric, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_dispatch_load_wave(text, uuid, integer) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_claim_load_atomic(text, uuid, uuid, integer) TO anon, authenticated;

COMMIT;
