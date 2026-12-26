-- =============================================================================
-- Kora Stock v47 (Phase 4) — Automated Payout Batches, Dispute Resolution Center,
-- Seller/Carrier Scorecards, FX Sync & Telemetry Partitioning Helper
-- Zero Breaking Changes: Additive schema & atomic RPCs on top of v44-v46.
-- =============================================================================

-- 1. Extend fin_ledger_accounts owner_type to support PAYOUT_CLEARING disbursements
ALTER TABLE public.fin_ledger_accounts
    DROP CONSTRAINT IF EXISTS fin_ledger_accounts_owner_type_check;
ALTER TABLE public.fin_ledger_accounts
    ADD CONSTRAINT fin_ledger_accounts_owner_type_check CHECK (owner_type IN (
        'BUYER_CLEARING', 'PLATFORM_ESCROW', 'PLATFORM_FEE',
        'SELLER_PAYABLE', 'CARRIER_PAYABLE', 'TAX_HOLD', 'PAYOUT_CLEARING'
    ));

-- 2. Automated Payout Batches & Line Disbursements
CREATE TABLE IF NOT EXISTS public.fin_payout_batches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    batch_no TEXT NOT NULL UNIQUE,
    idempotency_key TEXT NOT NULL UNIQUE,
    currency TEXT NOT NULL REFERENCES public.currencies_fx_rates(currency_code) DEFAULT 'ETB',
    gateway TEXT NOT NULL DEFAULT 'TELEBIRR' CHECK (gateway IN ('TELEBIRR', 'CBE_BANK', 'CHAPA_TRANSFER', 'MANUAL')),
    total_minor BIGINT NOT NULL CHECK (total_minor > 0),
    recipient_count INTEGER NOT NULL CHECK (recipient_count > 0),
    status TEXT NOT NULL DEFAULT 'PAID' CHECK (status IN ('DRAFT', 'PROCESSING', 'PAID', 'FAILED')),
    bank_ref TEXT NULL,
    executed_by UUID NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    paid_at TIMESTAMPTZ NULL
);

CREATE TABLE IF NOT EXISTS public.fin_payout_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    batch_id UUID NOT NULL REFERENCES public.fin_payout_batches(id) ON DELETE CASCADE,
    recipient_type TEXT NOT NULL CHECK (recipient_type IN ('SELLER_PAYABLE', 'CARRIER_PAYABLE')),
    recipient_id TEXT NOT NULL,
    amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
    ledger_entry_id UUID NULL REFERENCES public.fin_ledger_entries(id),
    status TEXT NOT NULL DEFAULT 'PAID' CHECK (status IN ('PENDING', 'PAID', 'FAILED')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payout_items_batch ON public.fin_payout_items (batch_id, recipient_type);

-- 3. Dispute Resolution Center (Evidence Audit + Partial Refund / Release)
CREATE TABLE IF NOT EXISTS public.mkt_disputes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    case_no TEXT NOT NULL UNIQUE,
    sub_order_id UUID NOT NULL REFERENCES public.mkt_sub_orders(id),
    load_id UUID NULL REFERENCES public.frt_loads(id),
    epod_id UUID NULL REFERENCES public.frt_epod_records(id),
    opened_by UUID NULL,
    reason TEXT NOT NULL,
    evidence_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN (
        'OPEN', 'UNDER_REVIEW', 'RESOLVED_PARTIAL', 'RESOLVED_REFUND', 'RESOLVED_RELEASE'
    )),
    buyer_refund_minor BIGINT NOT NULL DEFAULT 0 CHECK (buyer_refund_minor >= 0),
    seller_release_minor BIGINT NOT NULL DEFAULT 0 CHECK (seller_release_minor >= 0),
    carrier_release_minor BIGINT NOT NULL DEFAULT 0 CHECK (carrier_release_minor >= 0),
    resolution_note TEXT NULL,
    resolved_by UUID NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_mkt_disputes_status ON public.mkt_disputes (status, created_at DESC);

-- 4. Seller & Carrier Reliability Scorecards
CREATE TABLE IF NOT EXISTS public.plt_entity_scorecards (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entity_type TEXT NOT NULL CHECK (entity_type IN ('SELLER', 'CARRIER')),
    entity_id TEXT NOT NULL,
    display_name TEXT NOT NULL,
    kyc_verified BOOLEAN NOT NULL DEFAULT FALSE,
    total_completed INTEGER NOT NULL DEFAULT 0,
    on_time_count INTEGER NOT NULL DEFAULT 0,
    dispute_count INTEGER NOT NULL DEFAULT 0,
    rating_avg NUMERIC(3, 2) NOT NULL DEFAULT 5.00 CHECK (rating_avg BETWEEN 0 AND 5),
    reliability_score NUMERIC(5, 2) NOT NULL DEFAULT 100.00 CHECK (reliability_score BETWEEN 0 AND 100),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (entity_type, entity_id)
);

-- =============================================================================
-- 5. Strict 4-Role Row-Level Security (RLS) Policies
-- =============================================================================
ALTER TABLE public.fin_payout_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fin_payout_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mkt_disputes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plt_entity_scorecards ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS payout_batches_admin ON public.fin_payout_batches;
CREATE POLICY payout_batches_admin ON public.fin_payout_batches
    FOR ALL USING (public.fn_has_role_scope('ADMIN'));

DROP POLICY IF EXISTS payout_items_read ON public.fin_payout_items;
CREATE POLICY payout_items_read ON public.fin_payout_items
    FOR SELECT USING (
        recipient_id = auth.uid()::TEXT
        OR public.fn_has_role_scope('ADMIN')
    );

DROP POLICY IF EXISTS disputes_read ON public.mkt_disputes;
CREATE POLICY disputes_read ON public.mkt_disputes
    FOR SELECT USING (
        public.fn_has_role_scope('ADMIN')
        OR EXISTS (
            SELECT 1 FROM public.mkt_sub_orders s
            WHERE s.id = sub_order_id
              AND (s.buyer_user_id = auth.uid() OR public.fn_has_role_scope('SELLER', s.seller_org_id))
        )
    );

DROP POLICY IF EXISTS scorecards_read_all ON public.plt_entity_scorecards;
CREATE POLICY scorecards_read_all ON public.plt_entity_scorecards FOR SELECT USING (TRUE);
DROP POLICY IF EXISTS scorecards_admin_write ON public.plt_entity_scorecards;
CREATE POLICY scorecards_admin_write ON public.plt_entity_scorecards
    FOR ALL USING (public.fn_has_role_scope('ADMIN'));

-- =============================================================================
-- 6. Atomic Payout Batch Execution, Dispute Split & Scale Maintenance RPCs
-- =============================================================================
CREATE OR REPLACE FUNCTION public.rpc_execute_payout_batch(
    p_batch_no TEXT,
    p_idempotency_key TEXT,
    p_currency TEXT DEFAULT 'ETB',
    p_gateway TEXT DEFAULT 'TELEBIRR',
    p_bank_ref TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_existing UUID;
    v_batch_id UUID;
    v_tx UUID := gen_random_uuid();
    v_acct RECORD;
    v_total BIGINT := 0;
    v_cnt INTEGER := 0;
    v_entry_id UUID;
BEGIN
    IF NOT public.fn_has_role_scope('ADMIN') THEN
        RAISE EXCEPTION 'FORBIDDEN: Admin permission required';
    END IF;

    SELECT id INTO v_existing FROM public.fin_payout_batches WHERE idempotency_key = p_idempotency_key;
    IF v_existing IS NOT NULL THEN
        RETURN jsonb_build_object('success', TRUE, 'status', 'already_executed', 'batch_id', v_existing);
    END IF;

    SELECT COALESCE(SUM(balance_minor), 0), COUNT(*)
    INTO v_total, v_cnt
    FROM public.fin_ledger_accounts
    WHERE currency = p_currency
      AND owner_type IN ('SELLER_PAYABLE', 'CARRIER_PAYABLE')
      AND balance_minor > 0;

    IF v_cnt = 0 OR v_total <= 0 THEN
        RETURN jsonb_build_object('success', FALSE, 'error', 'NO_PAYABLE_BALANCES');
    END IF;

    INSERT INTO public.fin_payout_batches (
        batch_no, idempotency_key, currency, gateway, total_minor, recipient_count, status, bank_ref, executed_by, paid_at
    ) VALUES (
        p_batch_no, p_idempotency_key, p_currency, p_gateway, v_total, v_cnt, 'PAID', p_bank_ref, auth.uid(), NOW()
    ) RETURNING id INTO v_batch_id;

    FOR v_acct IN
        SELECT * FROM public.fin_ledger_accounts
        WHERE currency = p_currency
          AND owner_type IN ('SELLER_PAYABLE', 'CARRIER_PAYABLE')
          AND balance_minor > 0
        FOR UPDATE
    LOOP
        v_entry_id := public.fn_post_double_entry(
            v_tx,
            v_acct.owner_type, v_acct.owner_id,
            'PAYOUT_CLEARING', p_gateway,
            v_acct.balance_minor, p_currency,
            'PAYOUT_DISBURSEMENT', v_batch_id::TEXT,
            p_idempotency_key || ':' || v_acct.id::TEXT,
            'Payout Batch ' || p_batch_no
        );

        INSERT INTO public.fin_payout_items (batch_id, recipient_type, recipient_id, amount_minor, ledger_entry_id, status)
        VALUES (v_batch_id, v_acct.owner_type, v_acct.owner_id, v_acct.balance_minor, v_entry_id, 'PAID');
    END LOOP;

    INSERT INTO public.sys_outbox_events (aggregate_type, aggregate_id, event_name, payload_json)
    VALUES ('fin_payout_batch', v_batch_id::TEXT, 'PAYOUT_BATCH_EXECUTED', jsonb_build_object(
        'batch_id', v_batch_id, 'batch_no', p_batch_no, 'total_minor', v_total, 'recipients', v_cnt, 'gateway', p_gateway
    ));

    RETURN jsonb_build_object('success', TRUE, 'batch_id', v_batch_id, 'total_minor', v_total, 'recipient_count', v_cnt);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_resolve_dispute_split(
    p_dispute_id UUID,
    p_buyer_refund_minor BIGINT,
    p_carrier_release_minor BIGINT DEFAULT 0,
    p_resolution_note TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_disp public.mkt_disputes%ROWTYPE;
    v_sub public.mkt_sub_orders%ROWTYPE;
    v_tx UUID := gen_random_uuid();
    v_rem BIGINT;
    v_seller_net BIGINT;
    v_new_status TEXT;
    v_next_order_state TEXT;
BEGIN
    IF NOT public.fn_has_role_scope('ADMIN') THEN
        RAISE EXCEPTION 'FORBIDDEN: Admin permission required';
    END IF;

    SELECT * INTO v_disp FROM public.mkt_disputes WHERE id = p_dispute_id FOR UPDATE;
    IF NOT FOUND OR v_disp.status NOT IN ('OPEN', 'UNDER_REVIEW') THEN
        RETURN jsonb_build_object('success', FALSE, 'error', 'DISPUTE_NOT_OPEN');
    END IF;

    SELECT * INTO v_sub FROM public.mkt_sub_orders WHERE id = v_disp.sub_order_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('success', FALSE, 'error', 'SUB_ORDER_NOT_FOUND'); END IF;

    IF p_buyer_refund_minor < 0 OR p_carrier_release_minor < 0 OR (p_buyer_refund_minor + p_carrier_release_minor) > v_sub.escrow_held_minor THEN
        RAISE EXCEPTION 'INVALID_SPLIT_AMOUNTS';
    END IF;

    IF p_buyer_refund_minor > 0 THEN
        PERFORM public.fn_post_double_entry(
            v_tx, 'PLATFORM_ESCROW', 'PLATFORM', 'BUYER_CLEARING', v_sub.buyer_user_id::TEXT,
            p_buyer_refund_minor, v_sub.currency, 'DISPUTE_REFUND', v_disp.id::TEXT,
            'dispute:refund:' || v_disp.id::TEXT, p_resolution_note
        );
    END IF;

    v_rem := GREATEST(0, v_sub.escrow_held_minor - p_buyer_refund_minor);
    v_seller_net := GREATEST(0, v_rem - p_carrier_release_minor);

    IF p_carrier_release_minor > 0 THEN
        PERFORM public.fn_post_double_entry(
            v_tx, 'PLATFORM_ESCROW', 'PLATFORM', 'CARRIER_PAYABLE', 'DISPUTE_CARRIER',
            p_carrier_release_minor, v_sub.currency, 'DISPUTE_CARRIER', v_disp.id::TEXT,
            'dispute:carrier:' || v_disp.id::TEXT, p_resolution_note
        );
    END IF;

    IF v_seller_net > 0 THEN
        PERFORM public.fn_post_double_entry(
            v_tx, 'PLATFORM_ESCROW', 'PLATFORM', 'SELLER_PAYABLE', v_sub.seller_org_id::TEXT,
            v_seller_net, v_sub.currency, 'DISPUTE_SELLER', v_disp.id::TEXT,
            'dispute:seller:' || v_disp.id::TEXT, p_resolution_note
        );
    END IF;

    IF p_buyer_refund_minor = v_sub.escrow_held_minor THEN
        v_new_status := 'RESOLVED_REFUND';
        v_next_order_state := 'CANCELLED';
    ELSIF p_buyer_refund_minor = 0 THEN
        v_new_status := 'RESOLVED_RELEASE';
        v_next_order_state := 'SETTLED';
    ELSE
        v_new_status := 'RESOLVED_PARTIAL';
        v_next_order_state := 'SETTLED';
    END IF;

    UPDATE public.mkt_disputes
    SET status = v_new_status,
        buyer_refund_minor = p_buyer_refund_minor,
        seller_release_minor = v_seller_net,
        carrier_release_minor = p_carrier_release_minor,
        resolution_note = p_resolution_note,
        resolved_by = auth.uid(),
        resolved_at = NOW()
    WHERE id = v_disp.id;

    UPDATE public.mkt_sub_orders
    SET state = v_next_order_state,
        escrow_held_minor = 0,
        state_version = state_version + 1,
        updated_at = NOW()
    WHERE id = v_sub.id;

    INSERT INTO public.sys_outbox_events (aggregate_type, aggregate_id, event_name, payload_json)
    VALUES ('mkt_dispute', v_disp.id::TEXT, 'DISPUTE_RESOLVED', jsonb_build_object(
        'dispute_id', v_disp.id, 'status', v_new_status, 'buyer_refund_minor', p_buyer_refund_minor, 'seller_release_minor', v_seller_net
    ));

    RETURN jsonb_build_object('success', TRUE, 'status', v_new_status, 'sub_order_state', v_next_order_state);
END;
$$;

-- Global Scale Helpers: Batch FX Auto-Sync Cron + Telemetry Retention Sweep
CREATE OR REPLACE FUNCTION public.fn_upsert_fx_rates_batch(p_rates JSONB, p_source TEXT DEFAULT 'cron')
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_item JSONB;
    v_cnt INTEGER := 0;
BEGIN
    IF jsonb_typeof(p_rates) <> 'array' THEN RETURN 0; END IF;
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_rates) LOOP
        INSERT INTO public.currencies_fx_rates (currency_code, symbol, minor_unit, rate_to_etb, rate_to_usd, source, effective_at)
        VALUES (
            UPPER(v_item->>'code'),
            COALESCE(v_item->>'symbol', UPPER(v_item->>'code')),
            COALESCE((v_item->>'minor_unit')::SMALLINT, 2),
            GREATEST(0.000001, (v_item->>'rate_to_etb')::NUMERIC),
            GREATEST(0.000001, (v_item->>'rate_to_usd')::NUMERIC),
            p_source,
            NOW()
        )
        ON CONFLICT (currency_code) DO UPDATE SET
            rate_to_etb = EXCLUDED.rate_to_etb,
            rate_to_usd = EXCLUDED.rate_to_usd,
            source = EXCLUDED.source,
            effective_at = NOW();
        v_cnt := v_cnt + 1;
    END LOOP;
    RETURN v_cnt;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_prune_old_telemetry(p_retention_days INTEGER DEFAULT 90)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_deleted INTEGER := 0;
BEGIN
    DELETE FROM public.frt_telemetry_pings
    WHERE recorded_at_utc < NOW() - make_interval(days => GREATEST(7, COALESCE(p_retention_days, 90)));
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    RETURN v_deleted;
END;
$$;
