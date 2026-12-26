-- =============================================================================
-- KORA STOCK v56 — PROACTIVE INTELLIGENCE & SMART RETENTION ENGINE
-- Target: Supabase PostgreSQL (pg_cron & Edge Function Ready, Zero-Trust RLS)
-- Capabilities:
--   1. Predictive Restock View (7d/30d Weighted Burn Rate + Days-to-Stockout)
--   2. Smart Dube / Credit Health Score (Low/Medium/High Risk + Suggested Limit)
--   3. High-Intent Recovery View (Abandoned Carts + Unanswered RFQs)
--   4. Anti-Spam Governance: Daily Frequency Cap (<= 3/day), Quiet Hours (9 PM-7 AM EAT),
--      and Adaptive Fatigue Backoff when users ignore/dismiss alerts.
-- =============================================================================

BEGIN;

-- 1. Anti-Spam User Governance Preferences & Adaptive Backoff State
CREATE TABLE IF NOT EXISTS public.intel_user_prefs (
  user_id             UUID PRIMARY KEY REFERENCES public.staff_users(id) ON DELETE CASCADE,
  organization_id     UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  daily_cap           SMALLINT NOT NULL DEFAULT 3 CHECK (daily_cap BETWEEN 1 AND 10),
  quiet_start_hour    SMALLINT NOT NULL DEFAULT 21 CHECK (quiet_start_hour BETWEEN 0 AND 23), -- 9:00 PM EAT
  quiet_end_hour      SMALLINT NOT NULL DEFAULT 7  CHECK (quiet_end_hour BETWEEN 0 AND 23),   -- 7:00 AM EAT
  timezone            TEXT     NOT NULL DEFAULT 'Africa/Addis_Ababa',
  muted_categories    TEXT[]   NOT NULL DEFAULT '{}'::TEXT[],
  category_backoff    JSONB    NOT NULL DEFAULT '{}'::jsonb, -- { "RESTOCK": { "ignores": 2, "level": 1, "cooldown_hrs": 72, "next_ok_at": ... } }
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Insight Delivery & Interaction Audit Ledger (Deduplication + Fatigue Learning)
CREATE TABLE IF NOT EXISTS public.intel_insight_deliveries (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id           UUID NOT NULL REFERENCES public.staff_users(id) ON DELETE CASCADE,
  insight_key       TEXT NOT NULL,
  category          TEXT NOT NULL CHECK (category IN ('RESTOCK', 'CREDIT_HEALTH', 'RECOVERY', 'LOGISTICS')),
  priority          SMALLINT NOT NULL DEFAULT 50 CHECK (priority BETWEEN 1 AND 100),
  title_am          TEXT NOT NULL DEFAULT '',
  title_en          TEXT NOT NULL DEFAULT '',
  body_am           TEXT NOT NULL DEFAULT '',
  body_en           TEXT NOT NULL DEFAULT '',
  action_payload    JSONB NOT NULL DEFAULT '{}'::jsonb,
  status            TEXT NOT NULL DEFAULT 'QUEUED' CHECK (status IN (
                      'QUEUED', 'SENT', 'SHOWN', 'ACTED', 'DISMISSED', 'SNOOZED',
                      'IGNORED', 'SUPPRESSED_QUIET', 'SUPPRESSED_CAP', 'SUPPRESSED_BACKOFF'
                    )),
  channel           TEXT NOT NULL DEFAULT 'IN_APP',
  delivered_day_eat DATE NOT NULL DEFAULT ((now() AT TIME ZONE 'Africa/Addis_Ababa')::DATE),
  delivered_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  interacted_at     TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_intel_deliv_user_day
  ON public.intel_insight_deliveries (user_id, delivered_day_eat, status);

CREATE INDEX IF NOT EXISTS idx_intel_deliv_dedup
  ON public.intel_insight_deliveries (user_id, insight_key, delivered_at DESC);

-- 3. Quiet Hours Helper (Africa/Addis_Ababa EAT: 21:00 -> 07:00 by default)
CREATE OR REPLACE FUNCTION public.fn_is_quiet_hours_eat(
  p_start_hour SMALLINT DEFAULT 21,
  p_end_hour   SMALLINT DEFAULT 7,
  p_now        TIMESTAMPTZ DEFAULT now()
)
RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_hr INTEGER := EXTRACT(HOUR FROM (p_now AT TIME ZONE 'Africa/Addis_Ababa'))::INTEGER;
BEGIN
  IF p_start_hour = p_end_hour THEN RETURN FALSE; END IF;
  IF p_start_hour > p_end_hour THEN
    -- Overnight wrap (e.g. 21:00 to 07:00)
    RETURN (v_hr >= p_start_hour OR v_hr < p_end_hour);
  ELSE
    RETURN (v_hr >= p_start_hour AND v_hr < p_end_hour);
  END IF;
END;
$$;

-- =============================================================================
-- 4. VIEW 1 — PREDICTIVE RESTOCK (7d/30d Weighted Burn Rate + Days-to-Stockout)
-- =============================================================================
CREATE OR REPLACE VIEW public.v_intel_predictive_restock AS
WITH burn_stats AS (
  SELECT
    sl.organization_id,
    sl.item_id,
    COALESCE(SUM(CASE WHEN sl.created_at >= now() - INTERVAL '7 days'  THEN sl.qty ELSE 0 END), 0)::NUMERIC / 7.0  AS burn_7d,
    COALESCE(SUM(CASE WHEN sl.created_at >= now() - INTERVAL '30 days' THEN sl.qty ELSE 0 END), 0)::NUMERIC / 30.0 AS burn_30d
  FROM public.stock_ledger sl
  WHERE sl.is_voided = FALSE
    AND sl.movement_type = 'OUT'
    AND sl.created_at >= now() - INTERVAL '30 days'
  GROUP BY sl.organization_id, sl.item_id
),
stock_now AS (
  SELECT
    sb.item_id,
    SUM(GREATEST(0, COALESCE(sb.current_qty, 0) - COALESCE(sb.reserved_qty, 0))) AS avail_qty
  FROM public.stock_balances sb
  GROUP BY sb.item_id
),
mkt_holds AS (
  SELECT item_id, SUM(reserved_base_qty) AS mkt_res_qty
  FROM public.inv_stock_reservations
  WHERE status = 'ACTIVE' AND expires_at > now()
  GROUP BY item_id
)
SELECT
  i.organization_id,
  i.id AS item_id,
  i.name AS item_name,
  COALESCE(i.unit_name, 'pcs') AS unit_name,
  GREATEST(0, COALESCE(sn.avail_qty, 0) - COALESCE(mh.mkt_res_qty, 0)) AS available_qty,
  ROUND((COALESCE(bs.burn_7d, 0) * 0.65 + COALESCE(bs.burn_30d, 0) * 0.35), 3) AS daily_burn_rate,
  ROUND((COALESCE(bs.burn_7d, 0) * 0.65 + COALESCE(bs.burn_30d, 0) * 0.35) * 7.0, 2) AS weekly_burn_rate,
  CASE
    WHEN (COALESCE(bs.burn_7d, 0) * 0.65 + COALESCE(bs.burn_30d, 0) * 0.35) > 0
    THEN ROUND(
      GREATEST(0, COALESCE(sn.avail_qty, 0) - COALESCE(mh.mkt_res_qty, 0))
      / (COALESCE(bs.burn_7d, 0) * 0.65 + COALESCE(bs.burn_30d, 0) * 0.35),
      1
    )
    ELSE NULL
  END AS days_to_stockout,
  GREATEST(
    0,
    CEIL(
      ((COALESCE(bs.burn_7d, 0) * 0.65 + COALESCE(bs.burn_30d, 0) * 0.35) * 21.0)
      - GREATEST(0, COALESCE(sn.avail_qty, 0) - COALESCE(mh.mkt_res_qty, 0))
    )
  )::INTEGER AS suggested_reorder_qty,
  CASE
    WHEN (COALESCE(bs.burn_7d, 0) * 0.65 + COALESCE(bs.burn_30d, 0) * 0.35) <= 0 THEN 'OK'
    WHEN GREATEST(0, COALESCE(sn.avail_qty, 0) - COALESCE(mh.mkt_res_qty, 0)) <= 0 THEN 'CRITICAL'
    WHEN (GREATEST(0, COALESCE(sn.avail_qty, 0) - COALESCE(mh.mkt_res_qty, 0)) / (COALESCE(bs.burn_7d, 0) * 0.65 + COALESCE(bs.burn_30d, 0) * 0.35)) <= 4.5 THEN 'CRITICAL'
    WHEN (GREATEST(0, COALESCE(sn.avail_qty, 0) - COALESCE(mh.mkt_res_qty, 0)) / (COALESCE(bs.burn_7d, 0) * 0.65 + COALESCE(bs.burn_30d, 0) * 0.35)) <= 10.0 THEN 'SOON'
    ELSE 'OK'
  END AS urgency
FROM public.items i
LEFT JOIN burn_stats bs ON bs.item_id = i.id AND bs.organization_id = i.organization_id
LEFT JOIN stock_now sn  ON sn.item_id = i.id
LEFT JOIN mkt_holds mh  ON mh.item_id = i.id
WHERE i.is_active = TRUE;

-- =============================================================================
-- 5. VIEW 2 — HIGH-INTENT RECOVERY (Unanswered RFQs + Abandoned Checkout Drafts)
-- =============================================================================
CREATE OR REPLACE VIEW public.v_intel_high_intent_recovery AS
SELECT
  'RFQ_UNANSWERED'::TEXT AS recovery_type,
  r.id AS ref_id,
  r.rfq_no AS ref_no,
  COALESCE(NULLIF(to_jsonb(r) ->> 'seller_organization_id', '')::UUID, NULLIF(to_jsonb(r) ->> 'seller_org_id', '')::UUID, ml.organization_id) AS target_org_id,
  r.buyer_user_id AS actor_user_id,
  COALESCE(ml.title_am, 'RFQ') AS item_title,
  r.req_qty AS qty,
  ROUND((r.req_qty * r.target_price_minor) / 100.0, 2) AS est_value_etb,
  ROUND(EXTRACT(EPOCH FROM (now() - r.created_at)) / 3600.0, 1) AS age_hours,
  r.expires_at
FROM public.mkt_rfqs r
LEFT JOIN public.mkt_listings ml ON ml.id = r.listing_id
WHERE r.status = 'OPEN'
  AND r.expires_at > now()
  AND r.created_at <= now() - INTERVAL '2 hours'

UNION ALL

SELECT
  'CHECKOUT_ABANDONED'::TEXT AS recovery_type,
  s.id AS ref_id,
  s.sub_order_no AS ref_no,
  COALESCE(NULLIF(to_jsonb(s) ->> 'seller_organization_id', '')::UUID, NULLIF(to_jsonb(s) ->> 'seller_org_id', '')::UUID) AS target_org_id,
  s.buyer_user_id AS actor_user_id,
  s.sub_order_no AS item_title,
  1::NUMERIC AS qty,
  ROUND(s.grand_total_minor / 100.0, 2) AS est_value_etb,
  ROUND(EXTRACT(EPOCH FROM (now() - s.created_at)) / 3600.0, 1) AS age_hours,
  s.created_at + INTERVAL '24 hours' AS expires_at
FROM public.mkt_sub_orders s
WHERE s.state = 'DRAFT'
  AND s.created_at <= now() - INTERVAL '1 hour'
  AND s.created_at >= now() - INTERVAL '48 hours';

-- =============================================================================
-- 6. FUNCTION — SMART DUBE / CREDIT HEALTH SCORE (Schema-Resilient)
--    Computes Low / Medium / High Risk + Suggested Credit Limit per Customer
-- =============================================================================
CREATE OR REPLACE FUNCTION public.fn_compute_credit_health(p_org_id UUID)
RETURNS TABLE (
  party_name            TEXT,
  total_credits         INTEGER,
  settled_count         INTEGER,
  overdue_count         INTEGER,
  total_volume_etb      NUMERIC(14, 2),
  open_balance_etb      NUMERIC(14, 2),
  overdue_balance_etb   NUMERIC(14, 2),
  on_time_ratio_pct     NUMERIC(5, 1),
  health_score          INTEGER,
  risk_tier             TEXT,
  suggested_limit_etb   NUMERIC(14, 2)
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := (now() AT TIME ZONE 'Africa/Addis_Ababa')::DATE;
BEGIN
  IF to_regclass('public.credits') IS NOT NULL THEN
    RETURN QUERY EXECUTE format($q$
      WITH raw_c AS (
        SELECT
          COALESCE(party_name, 'Customer') AS party,
          COALESCE(total_amount, 0)::NUMERIC AS tot,
          COALESCE(paid_amount, 0)::NUMERIC AS pd,
          GREATEST(0, COALESCE(total_amount, 0) - COALESCE(paid_amount, 0))::NUMERIC AS rem,
          due_date::DATE AS due_dt,
          COALESCE(status, 'open') AS st
        FROM public.credits
        WHERE organization_id = $1
          AND COALESCE(credit_type, 'receivable') = 'receivable'
          AND COALESCE(status, 'open') <> 'void'
      ),
      agg AS (
        SELECT
          party,
          COUNT(*)::INTEGER AS cnt,
          COUNT(*) FILTER (WHERE rem <= 0)::INTEGER AS settled_cnt,
          COUNT(*) FILTER (WHERE rem > 0 AND due_dt IS NOT NULL AND due_dt < $2)::INTEGER AS ovd_cnt,
          ROUND(SUM(tot), 2) AS vol,
          ROUND(SUM(rem), 2) AS open_bal,
          ROUND(SUM(CASE WHEN rem > 0 AND due_dt IS NOT NULL AND due_dt < $2 THEN rem ELSE 0 END), 2) AS ovd_bal,
          COALESCE(MAX(CASE WHEN rem > 0 AND due_dt IS NOT NULL AND due_dt < $2 THEN ($2 - due_dt) ELSE 0 END), 0)::INTEGER AS max_ovd_days
        FROM raw_c
        GROUP BY party
      )
      SELECT
        a.party,
        a.cnt,
        a.settled_cnt,
        a.ovd_cnt,
        a.vol,
        a.open_bal,
        a.ovd_bal,
        ROUND((GREATEST(0, a.cnt - a.ovd_cnt)::NUMERIC / GREATEST(1, a.cnt)) * 100.0, 1) AS on_time_pct,
        GREATEST(5, LEAST(100, ROUND(
          (GREATEST(0, a.cnt - a.ovd_cnt)::NUMERIC / GREATEST(1, a.cnt)) * 55.0
          + (a.settled_cnt::NUMERIC / GREATEST(1, a.cnt)) * 25.0
          + 20.0
          - LEAST(40.0, a.max_ovd_days * 1.5)
          - CASE WHEN a.vol > 0 THEN LEAST(25.0, (a.ovd_bal / a.vol) * 35.0) ELSE 0 END
        )))::INTEGER AS h_score,
        CASE
          WHEN a.ovd_cnt = 0 AND (a.settled_cnt::NUMERIC / GREATEST(1, a.cnt)) >= 0.50 THEN 'LOW'
          WHEN a.max_ovd_days >= 14 OR (a.vol > 0 AND (a.ovd_bal / a.vol) >= 0.40) THEN 'HIGH'
          ELSE 'MEDIUM'
        END AS r_tier,
        -- Suggested Credit Limit: reward reliable payers (+25%), hold medium, cap high risk!
        ROUND((
          CASE
            WHEN a.ovd_cnt = 0 THEN GREATEST(25000, (a.vol / GREATEST(1, a.cnt)) * 1.35)
            WHEN a.max_ovd_days >= 14 OR (a.vol > 0 AND (a.ovd_bal / a.vol) >= 0.40) THEN GREATEST(0, (a.vol / GREATEST(1, a.cnt)) * 0.35)
            ELSE GREATEST(10000, (a.vol / GREATEST(1, a.cnt)) * 0.85)
          END
        ) / 1000.0) * 1000.0 AS sug_lim
      FROM agg a
      ORDER BY a.ovd_bal DESC, a.open_bal DESC;
    $q$) USING p_org_id, v_today;
  END IF;
END;
$$;

-- =============================================================================
-- 7. RPC 1 — RECORD INSIGHT FEEDBACK & ADAPTIVE FATIGUE BACKOFF
--    If a user dismisses/ignores >= 2 consecutive insights in a category,
--    cooldown automatically scales: 24h -> 72h -> 168h (7 days). ACTED resets to 0!
-- =============================================================================
CREATE OR REPLACE FUNCTION public.rpc_record_insight_feedback(
  p_token       TEXT,
  p_insight_key TEXT,
  p_category    TEXT,
  p_action      TEXT -- 'ACTED' | 'DISMISSED' | 'SNOOZED' | 'IGNORED'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user    public.staff_users;
  v_pref    public.intel_user_prefs;
  v_cat     TEXT := UPPER(COALESCE(NULLIF(trim(p_category), ''), 'RESTOCK'));
  v_act     TEXT := UPPER(COALESCE(NULLIF(trim(p_action), ''), 'DISMISSED'));
  v_cur     JSONB;
  v_ignores INTEGER := 0;
  v_level   INTEGER := 0;
  v_cd_hrs  INTEGER := 24;
  v_next_at TIMESTAMPTZ;
BEGIN
  v_user := public.fn_resolve_actor(p_token);
  IF v_act NOT IN ('ACTED', 'DISMISSED', 'SNOOZED', 'IGNORED') THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'INVALID_ACTION');
  END IF;

  INSERT INTO public.intel_user_prefs (user_id, organization_id)
  VALUES (v_user.id, v_user.organization_id)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT * INTO v_pref FROM public.intel_user_prefs WHERE user_id = v_user.id FOR UPDATE;
  v_cur := COALESCE(v_pref.category_backoff -> v_cat, '{}'::jsonb);

  IF v_act = 'ACTED' THEN
    v_ignores := 0;
    v_level   := 0;
    v_cd_hrs  := 24;
    v_next_at := now();
  ELSE
    v_ignores := COALESCE((v_cur ->> 'ignores')::INTEGER, 0) + 1;
    v_level   := CASE WHEN v_ignores >= 3 THEN 2 WHEN v_ignores >= 2 THEN 1 ELSE 0 END;
    v_cd_hrs  := CASE WHEN v_level = 2 THEN 168 WHEN v_level = 1 THEN 72 ELSE 24 END;
    v_next_at := now() + make_interval(hours => v_cd_hrs);
  END IF;

  UPDATE public.intel_user_prefs
  SET category_backoff = jsonb_set(
        COALESCE(category_backoff, '{}'::jsonb),
        ARRAY[v_cat],
        jsonb_build_object('ignores', v_ignores, 'level', v_level, 'cooldown_hrs', v_cd_hrs, 'next_ok_at', v_next_at),
        TRUE
      ),
      updated_at = now()
  WHERE user_id = v_user.id;

  INSERT INTO public.intel_insight_deliveries (
    organization_id, user_id, insight_key, category, status, channel, interacted_at
  ) VALUES (
    v_user.organization_id, v_user.id, COALESCE(NULLIF(trim(p_insight_key), ''), v_cat),
    CASE WHEN v_cat IN ('RESTOCK', 'CREDIT_HEALTH', 'RECOVERY', 'LOGISTICS') THEN v_cat ELSE 'RESTOCK' END,
    v_act, 'IN_APP', now()
  );

  RETURN jsonb_build_object(
    'success', TRUE, 'category', v_cat, 'action', v_act,
    'ignores', v_ignores, 'backoff_level', v_level, 'cooldown_hrs', v_cd_hrs, 'next_ok_at', v_next_at
  );
END;
$$;

-- =============================================================================
-- 8. RPC 2 — SMART INSIGHTS DASHBOARD FEED (Role-Scoped + Fatigue-Filtered)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.rpc_get_smart_insights(
  p_token     TEXT,
  p_branch_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user     public.staff_users;
  v_pref     public.intel_user_prefs;
  v_restock  JSONB := '[]'::jsonb;
  v_credit   JSONB := '[]'::jsonb;
  v_recovery JSONB := '[]'::jsonb;
  v_sent_day INTEGER := 0;
  v_quiet    BOOLEAN := FALSE;
BEGIN
  v_user := public.fn_resolve_actor(p_token);

  INSERT INTO public.intel_user_prefs (user_id, organization_id)
  VALUES (v_user.id, v_user.organization_id)
  ON CONFLICT (user_id) DO NOTHING;
  SELECT * INTO v_pref FROM public.intel_user_prefs WHERE user_id = v_user.id;

  v_quiet := public.fn_is_quiet_hours_eat(v_pref.quiet_start_hour, v_pref.quiet_end_hour, now());
  SELECT COUNT(*) INTO v_sent_day
  FROM public.intel_insight_deliveries
  WHERE user_id = v_user.id
    AND delivered_day_eat = (now() AT TIME ZONE 'Africa/Addis_Ababa')::DATE
    AND status IN ('QUEUED', 'SENT');

  SELECT COALESCE(jsonb_agg(row_to_json(r)), '[]'::jsonb) INTO v_restock
  FROM (
    SELECT item_id, item_name, unit_name, available_qty, daily_burn_rate, weekly_burn_rate,
           days_to_stockout, suggested_reorder_qty, urgency
    FROM public.v_intel_predictive_restock
    WHERE organization_id = v_user.organization_id
      AND urgency IN ('CRITICAL', 'SOON')
    ORDER BY COALESCE(days_to_stockout, 0) ASC, daily_burn_rate DESC
    LIMIT 6
  ) r;

  IF public.fn_has_perm(v_user, 'sellPrice') OR public.fn_has_perm(v_user, 'banks') THEN
    SELECT COALESCE(jsonb_agg(row_to_json(c)), '[]'::jsonb) INTO v_credit
    FROM (SELECT * FROM public.fn_compute_credit_health(v_user.organization_id) LIMIT 6) c;
  END IF;

  SELECT COALESCE(jsonb_agg(row_to_json(v)), '[]'::jsonb) INTO v_recovery
  FROM (
    SELECT recovery_type, ref_id, ref_no, item_title, qty, est_value_etb, age_hours, expires_at
    FROM public.v_intel_high_intent_recovery
    WHERE target_org_id = v_user.organization_id OR actor_user_id = v_user.id
    ORDER BY est_value_etb DESC
    LIMIT 6
  ) v;

  RETURN jsonb_build_object(
    'success', TRUE,
    'governance', jsonb_build_object(
      'daily_cap', v_pref.daily_cap,
      'sent_today', v_sent_day,
      'remaining_today', GREATEST(0, v_pref.daily_cap - v_sent_day),
      'is_quiet_hours', v_quiet,
      'quiet_window', format('%02s:00–%02s:00 EAT', v_pref.quiet_start_hour, v_pref.quiet_end_hour),
      'category_backoff', v_pref.category_backoff
    ),
    'restock', v_restock,
    'credit_health', v_credit,
    'recovery', v_recovery
  );
END;
$$;

-- =============================================================================
-- 9. RPC 3 — SCHEDULED RETENTION SWEEP (pg_cron & Edge Function Ready)
--    Enforces: Quiet Hours (9 PM-7 AM EAT), Daily Cap (<=3/user),
--    24h Deduplication, and Adaptive Fatigue Backoff!
-- =============================================================================
CREATE OR REPLACE FUNCTION public.rpc_run_retention_sweep(p_now TIMESTAMPTZ DEFAULT now())
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today      DATE := (p_now AT TIME ZONE 'Africa/Addis_Ababa')::DATE;
  v_user       RECORD;
  v_pref       public.intel_user_prefs;
  v_item       RECORD;
  v_sent_today INTEGER;
  v_next_ok    TIMESTAMPTZ;
  v_key        TEXT;
  v_queued     INTEGER := 0;
  v_sup_quiet  INTEGER := 0;
  v_sup_cap    INTEGER := 0;
  v_sup_back   INTEGER := 0;
BEGIN
  FOR v_user IN
    SELECT id, organization_id, full_name, role_key, perms
    FROM public.staff_users
    WHERE is_active = TRUE
  LOOP
    INSERT INTO public.intel_user_prefs (user_id, organization_id)
    VALUES (v_user.id, v_user.organization_id)
    ON CONFLICT (user_id) DO NOTHING;

    SELECT * INTO v_pref FROM public.intel_user_prefs WHERE user_id = v_user.id;

    -- 1. Quiet Hours Gate (9 PM - 7 AM EAT)
    IF public.fn_is_quiet_hours_eat(v_pref.quiet_start_hour, v_pref.quiet_end_hour, p_now) THEN
      v_sup_quiet := v_sup_quiet + 1;
      CONTINUE;
    END IF;

    -- 2. Daily Frequency Cap Gate (Max 2-3 notifications per day)
    SELECT COUNT(*) INTO v_sent_today
    FROM public.intel_insight_deliveries
    WHERE user_id = v_user.id AND delivered_day_eat = v_today AND status IN ('QUEUED', 'SENT');

    IF v_sent_today >= v_pref.daily_cap THEN
      v_sup_cap := v_sup_cap + 1;
      CONTINUE;
    END IF;

    -- 3. Check Predictive Restock Trigger (Respecting Adaptive Backoff)
    v_next_ok := NULLIF(v_pref.category_backoff -> 'RESTOCK' ->> 'next_ok_at', '')::TIMESTAMPTZ;
    IF v_next_ok IS NOT NULL AND p_now < v_next_ok THEN
      v_sup_back := v_sup_back + 1;
    ELSE
      FOR v_item IN
        SELECT * FROM public.v_intel_predictive_restock
        WHERE organization_id = v_user.organization_id AND urgency = 'CRITICAL'
        ORDER BY COALESCE(days_to_stockout, 0) ASC
        LIMIT 1
      LOOP
        EXIT WHEN v_sent_today >= v_pref.daily_cap;
        v_key := 'RESTOCK:' || v_item.item_id::TEXT || ':' || v_today::TEXT;
        IF NOT EXISTS (SELECT 1 FROM public.intel_insight_deliveries WHERE user_id = v_user.id AND insight_key = v_key) THEN
          INSERT INTO public.intel_insight_deliveries (
            organization_id, user_id, insight_key, category, priority,
            title_am, title_en, body_am, body_en, action_payload, status, channel, delivered_day_eat, delivered_at
          ) VALUES (
            v_user.organization_id, v_user.id, v_key, 'RESTOCK', 92,
            format('%s በ%s ቀን ውስጥ ያልቃል', v_item.item_name, COALESCE(FLOOR(v_item.days_to_stockout)::TEXT, '0')),
            format('%s runs out in %s days', v_item.item_name, COALESCE(FLOOR(v_item.days_to_stockout)::TEXT, '0')),
            format('ቀሪ %s %s — አሁኑኑ %s %s እዘዝ', v_item.available_qty, v_item.unit_name, v_item.suggested_reorder_qty, v_item.unit_name),
            format('%s %s left — reorder %s %s now', v_item.available_qty, v_item.unit_name, v_item.suggested_reorder_qty, v_item.unit_name),
            jsonb_build_object('item_id', v_item.item_id, 'suggested_qty', v_item.suggested_reorder_qty),
            'QUEUED', 'PUSH_OR_TELEGRAM', v_today, p_now
          );
          v_queued := v_queued + 1;
          v_sent_today := v_sent_today + 1;
        END IF;
      END LOOP;
    END IF;

    -- 4. Check High-Intent RFQ Recovery Trigger (Respecting Adaptive Backoff + Cap)
    v_next_ok := NULLIF(v_pref.category_backoff -> 'RECOVERY' ->> 'next_ok_at', '')::TIMESTAMPTZ;
    IF v_next_ok IS NOT NULL AND p_now < v_next_ok THEN
      v_sup_back := v_sup_back + 1;
    ELSIF v_sent_today < v_pref.daily_cap THEN
      FOR v_item IN
        SELECT * FROM public.v_intel_high_intent_recovery
        WHERE target_org_id = v_user.organization_id OR actor_user_id = v_user.id
        ORDER BY est_value_etb DESC
        LIMIT 1
      LOOP
        EXIT WHEN v_sent_today >= v_pref.daily_cap;
        v_key := 'RECOVERY:' || v_item.ref_id::TEXT || ':' || v_today::TEXT;
        IF NOT EXISTS (SELECT 1 FROM public.intel_insight_deliveries WHERE user_id = v_user.id AND insight_key = v_key) THEN
          INSERT INTO public.intel_insight_deliveries (
            organization_id, user_id, insight_key, category, priority,
            title_am, title_en, body_am, body_en, action_payload, status, channel, delivered_day_eat, delivered_at
          ) VALUES (
            v_user.organization_id, v_user.id, v_key, 'RECOVERY', 80,
            format('መልስ የሚጠብቅ %s', v_item.ref_no),
            format('Pending high-intent %s', v_item.ref_no),
            format('%s (%s ብር) ከ%s ሰዓት በፊት ተጀምሯል', v_item.item_title, v_item.est_value_etb, v_item.age_hours),
            format('%s (%s ETB) waiting for %sh', v_item.item_title, v_item.est_value_etb, v_item.age_hours),
            jsonb_build_object('ref_id', v_item.ref_id, 'recovery_type', v_item.recovery_type),
            'QUEUED', 'PUSH_OR_TELEGRAM', v_today, p_now
          );
          v_queued := v_queued + 1;
          v_sent_today := v_sent_today + 1;
        END IF;
      END LOOP;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'success', TRUE,
    'queued', v_queued,
    'suppressed_quiet', v_sup_quiet,
    'suppressed_cap', v_sup_cap,
    'suppressed_backoff', v_sup_back
  );
END;
$$;

-- Optional pg_cron schedule (Runs every 2 hours between 07:00 and 20:00 EAT = 04:00-17:00 UTC)
-- Uncomment in Supabase Dashboard once pg_cron extension is enabled:
-- SELECT cron.schedule('kora-smart-retention-sweep', '0 4,6,8,10,12,14,16 * * *', $$SELECT public.rpc_run_retention_sweep();$$);

-- 10. Zero-Trust RLS & Grants
REVOKE ALL ON TABLE public.intel_user_prefs, public.intel_insight_deliveries FROM anon, authenticated;
ALTER TABLE public.intel_user_prefs         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intel_insight_deliveries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS intel_user_prefs_all_service_role_policy ON public.intel_user_prefs;
CREATE POLICY intel_user_prefs_all_service_role_policy ON public.intel_user_prefs FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS intel_insight_deliveries_all_service_role_policy ON public.intel_insight_deliveries;
CREATE POLICY intel_insight_deliveries_all_service_role_policy ON public.intel_insight_deliveries FOR ALL TO service_role USING (true) WITH CHECK (true);

GRANT EXECUTE ON FUNCTION public.fn_is_quiet_hours_eat(smallint, smallint, timestamptz) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_record_insight_feedback(text, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_get_smart_insights(text, uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_run_retention_sweep(timestamptz) TO service_role;

COMMIT;
