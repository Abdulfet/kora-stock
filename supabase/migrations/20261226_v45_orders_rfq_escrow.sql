-- =============================================================================
-- Kora Stock v45 (Phase 2) — B2B/B2C Order State Machine, RFQ & Double-Entry Escrow
-- Zero Breaking Changes: Additive schema & atomic RPCs on top of v44 foundation.
-- =============================================================================

-- 1. Alibaba-Style B2B RFQ & Negotiation Thread
CREATE TABLE IF NOT EXISTS public.mkt_rfqs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    rfq_no TEXT NOT NULL UNIQUE,
    buyer_user_id UUID NOT NULL,
    buyer_org_id UUID NULL,
    seller_org_id UUID NOT NULL,
    listing_id UUID NOT NULL REFERENCES public.mkt_listings(id),
    item_id UUID NOT NULL,
    req_qty NUMERIC(14, 3) NOT NULL CHECK (req_qty > 0),
    uom TEXT NOT NULL REFERENCES public.uom_definitions(code) DEFAULT 'PCS',
    currency TEXT NOT NULL REFERENCES public.currencies_fx_rates(currency_code) DEFAULT 'ETB',
    target_price_minor BIGINT NOT NULL CHECK (target_price_minor >= 0),
    offered_price_minor BIGINT NULL CHECK (offered_price_minor IS NULL OR offered_price_minor >= 0),
    delivery_lat NUMERIC(10, 6) NULL,
    delivery_lng NUMERIC(10, 6) NULL,
    note TEXT NULL,
    status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'COUNTERED', 'ACCEPTED', 'REJECTED', 'EXPIRED')),
    expires_at TIMESTAMPTZ NOT NULL,
    converted_sub_order_id UUID NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.mkt_rfq_offers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    rfq_id UUID NOT NULL REFERENCES public.mkt_rfqs(id) ON DELETE CASCADE,
    actor_user_id UUID NOT NULL,
    actor_role TEXT NOT NULL CHECK (actor_role IN ('BUYER', 'SELLER')),
    price_minor BIGINT NOT NULL CHECK (price_minor >= 0),
    note TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mkt_rfqs_seller ON public.mkt_rfqs (seller_org_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mkt_rfqs_buyer ON public.mkt_rfqs (buyer_user_id, status, created_at DESC);

-- 2. Amazon-Style Parent Order + Multi-Seller Sub-Orders + Order Lines
CREATE TABLE IF NOT EXISTS public.mkt_parent_orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_no TEXT NOT NULL UNIQUE,
    idempotency_key TEXT NOT NULL UNIQUE,
    buyer_user_id UUID NOT NULL,
    buyer_org_id UUID NULL,
    currency TEXT NOT NULL REFERENCES public.currencies_fx_rates(currency_code) DEFAULT 'ETB',
    fx_rate_snapshot NUMERIC(18, 6) NOT NULL DEFAULT 1,
    grand_total_minor BIGINT NOT NULL CHECK (grand_total_minor >= 0),
    payment_mode TEXT NOT NULL CHECK (payment_mode IN ('ESCROW', 'B2B_CREDIT', 'COD')),
    payment_gateway TEXT NULL,
    shipping_address_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    timezone TEXT NOT NULL DEFAULT 'Africa/Addis_Ababa',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.mkt_sub_orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sub_order_no TEXT NOT NULL UNIQUE,
    parent_order_id UUID NOT NULL REFERENCES public.mkt_parent_orders(id) ON DELETE CASCADE,
    buyer_user_id UUID NOT NULL,
    seller_org_id UUID NOT NULL,
    branch_id UUID NULL,
    state TEXT NOT NULL DEFAULT 'DRAFT' CHECK (state IN (
        'DRAFT', 'QUOTED_RFQ', 'CONFIRMED_ESCROW', 'ASSIGNED',
        'IN_TRANSIT', 'EPOD_VERIFIED', 'SETTLED',
        'CANCELLED', 'DISPUTED', 'RETURN_IN_TRANSIT'
    )),
    state_version INTEGER NOT NULL DEFAULT 1,
    payment_mode TEXT NOT NULL CHECK (payment_mode IN ('ESCROW', 'B2B_CREDIT', 'COD')),
    currency TEXT NOT NULL REFERENCES public.currencies_fx_rates(currency_code) DEFAULT 'ETB',
    fx_rate_snapshot NUMERIC(18, 6) NOT NULL DEFAULT 1,
    subtotal_minor BIGINT NOT NULL CHECK (subtotal_minor >= 0),
    tax_minor BIGINT NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
    freight_fee_minor BIGINT NOT NULL DEFAULT 0 CHECK (freight_fee_minor >= 0),
    commission_minor BIGINT NOT NULL DEFAULT 0 CHECK (commission_minor >= 0),
    grand_total_minor BIGINT NOT NULL CHECK (grand_total_minor >= 0),
    escrow_held_minor BIGINT NOT NULL DEFAULT 0 CHECK (escrow_held_minor >= 0),
    dispute_reason TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.mkt_sub_order_lines (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sub_order_id UUID NOT NULL REFERENCES public.mkt_sub_orders(id) ON DELETE CASCADE,
    listing_id UUID NULL,
    item_id UUID NOT NULL,
    title TEXT NOT NULL,
    qty NUMERIC(14, 4) NOT NULL CHECK (qty > 0),
    uom TEXT NOT NULL DEFAULT 'PCS',
    unit_price_minor BIGINT NOT NULL CHECK (unit_price_minor >= 0),
    line_total_minor BIGINT NOT NULL CHECK (line_total_minor >= 0),
    reservation_id UUID NULL REFERENCES public.inv_stock_reservations(id)
);

CREATE INDEX IF NOT EXISTS idx_sub_orders_seller ON public.mkt_sub_orders (seller_org_id, state, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sub_orders_buyer ON public.mkt_sub_orders (buyer_user_id, state, created_at DESC);

-- 3. Append-Only Double-Entry Escrow & Settlement Ledger
CREATE TABLE IF NOT EXISTS public.fin_ledger_accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_type TEXT NOT NULL CHECK (owner_type IN (
        'BUYER_CLEARING', 'PLATFORM_ESCROW', 'PLATFORM_FEE',
        'SELLER_PAYABLE', 'CARRIER_PAYABLE', 'TAX_HOLD'
    )),
    owner_id TEXT NOT NULL,
    currency TEXT NOT NULL REFERENCES public.currencies_fx_rates(currency_code) DEFAULT 'ETB',
    balance_minor BIGINT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (owner_type, owner_id, currency)
);

CREATE TABLE IF NOT EXISTS public.fin_ledger_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tx_group_id UUID NOT NULL,
    debit_account_id UUID NOT NULL REFERENCES public.fin_ledger_accounts(id),
    credit_account_id UUID NOT NULL REFERENCES public.fin_ledger_accounts(id),
    amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
    currency TEXT NOT NULL REFERENCES public.currencies_fx_rates(currency_code) DEFAULT 'ETB',
    ref_type TEXT NOT NULL,
    ref_id TEXT NOT NULL,
    idempotency_key TEXT NOT NULL UNIQUE,
    note TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (debit_account_id <> credit_account_id)
);

CREATE INDEX IF NOT EXISTS idx_ledger_entries_ref ON public.fin_ledger_entries (ref_type, ref_id, created_at DESC);

-- Immutability Guard: Append-Only Ledger NEVER permits UPDATE or DELETE
CREATE OR REPLACE FUNCTION public.fn_block_ledger_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'IMMUTABLE_LEDGER: fin_ledger_entries is strictly append-only';
END;
$$;

DROP TRIGGER IF EXISTS trg_fin_ledger_immutable ON public.fin_ledger_entries;
CREATE TRIGGER trg_fin_ledger_immutable
    BEFORE UPDATE OR DELETE ON public.fin_ledger_entries
    FOR EACH ROW EXECUTE FUNCTION public.fn_block_ledger_mutation();

-- =============================================================================
-- 4. Strict 4-Role Row-Level Security (RLS) Policies
-- =============================================================================
ALTER TABLE public.mkt_rfqs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mkt_rfq_offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mkt_parent_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mkt_sub_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mkt_sub_order_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fin_ledger_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fin_ledger_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rfq_access ON public.mkt_rfqs;
CREATE POLICY rfq_access ON public.mkt_rfqs
    FOR SELECT USING (
        buyer_user_id = auth.uid()
        OR public.fn_has_role_scope('SELLER', seller_org_id)
        OR public.fn_has_role_scope('ADMIN')
    );

DROP POLICY IF EXISTS rfq_offers_access ON public.mkt_rfq_offers;
CREATE POLICY rfq_offers_access ON public.mkt_rfq_offers
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM public.mkt_rfqs r
            WHERE r.id = rfq_id AND (r.buyer_user_id = auth.uid() OR public.fn_has_role_scope('SELLER', r.seller_org_id) OR public.fn_has_role_scope('ADMIN'))
        )
    );

DROP POLICY IF EXISTS parent_orders_access ON public.mkt_parent_orders;
CREATE POLICY parent_orders_access ON public.mkt_parent_orders
    FOR SELECT USING (buyer_user_id = auth.uid() OR public.fn_has_role_scope('ADMIN'));

DROP POLICY IF EXISTS sub_orders_access ON public.mkt_sub_orders;
CREATE POLICY sub_orders_access ON public.mkt_sub_orders
    FOR SELECT USING (
        buyer_user_id = auth.uid()
        OR public.fn_has_role_scope('SELLER', seller_org_id)
        OR public.fn_has_role_scope('ADMIN')
    );

DROP POLICY IF EXISTS sub_order_lines_access ON public.mkt_sub_order_lines;
CREATE POLICY sub_order_lines_access ON public.mkt_sub_order_lines
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM public.mkt_sub_orders s
            WHERE s.id = sub_order_id AND (s.buyer_user_id = auth.uid() OR public.fn_has_role_scope('SELLER', s.seller_org_id) OR public.fn_has_role_scope('ADMIN'))
        )
    );

DROP POLICY IF EXISTS ledger_acct_access ON public.fin_ledger_accounts;
CREATE POLICY ledger_acct_access ON public.fin_ledger_accounts
    FOR SELECT USING (
        owner_id = auth.uid()::TEXT
        OR public.fn_has_role_scope('ADMIN')
    );

DROP POLICY IF EXISTS ledger_entries_access ON public.fin_ledger_entries;
CREATE POLICY ledger_entries_access ON public.fin_ledger_entries
    FOR SELECT USING (
        public.fn_has_role_scope('ADMIN')
        OR EXISTS (
            SELECT 1 FROM public.fin_ledger_accounts a
            WHERE (a.id = debit_account_id OR a.id = credit_account_id) AND a.owner_id = auth.uid()::TEXT
        )
    );

-- =============================================================================
-- 5. Atomic Double-Entry Posting & Deterministic State Machine RPCs
-- =============================================================================
CREATE OR REPLACE FUNCTION public.fn_post_double_entry(
    p_tx_group_id UUID,
    p_debit_type TEXT, p_debit_owner TEXT,
    p_credit_type TEXT, p_credit_owner TEXT,
    p_amount_minor BIGINT,
    p_currency TEXT,
    p_ref_type TEXT, p_ref_id TEXT,
    p_idempotency_key TEXT,
    p_note TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_existing UUID;
    v_debit_id UUID;
    v_credit_id UUID;
    v_entry_id UUID;
BEGIN
    SELECT id INTO v_existing FROM public.fin_ledger_entries WHERE idempotency_key = p_idempotency_key;
    IF v_existing IS NOT NULL THEN RETURN v_existing; END IF;

    IF p_amount_minor <= 0 THEN RAISE EXCEPTION 'INVALID_AMOUNT'; END IF;

    INSERT INTO public.fin_ledger_accounts (owner_type, owner_id, currency)
    VALUES (p_debit_type, p_debit_owner, p_currency)
    ON CONFLICT (owner_type, owner_id, currency) DO NOTHING;
    SELECT id INTO v_debit_id FROM public.fin_ledger_accounts
    WHERE owner_type = p_debit_type AND owner_id = p_debit_owner AND currency = p_currency FOR UPDATE;

    INSERT INTO public.fin_ledger_accounts (owner_type, owner_id, currency)
    VALUES (p_credit_type, p_credit_owner, p_currency)
    ON CONFLICT (owner_type, owner_id, currency) DO NOTHING;
    SELECT id INTO v_credit_id FROM public.fin_ledger_accounts
    WHERE owner_type = p_credit_type AND owner_id = p_credit_owner AND currency = p_currency FOR UPDATE;

    INSERT INTO public.fin_ledger_entries (
        tx_group_id, debit_account_id, credit_account_id, amount_minor, currency, ref_type, ref_id, idempotency_key, note
    ) VALUES (
        p_tx_group_id, v_debit_id, v_credit_id, p_amount_minor, p_currency, p_ref_type, p_ref_id, p_idempotency_key, p_note
    ) RETURNING id INTO v_entry_id;

    UPDATE public.fin_ledger_accounts SET balance_minor = balance_minor - p_amount_minor, updated_at = NOW() WHERE id = v_debit_id;
    UPDATE public.fin_ledger_accounts SET balance_minor = balance_minor + p_amount_minor, updated_at = NOW() WHERE id = v_credit_id;
    RETURN v_entry_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_payment_webhook_confirm(
    p_idempotency_key TEXT,
    p_sub_order_id UUID,
    p_amount_minor BIGINT,
    p_gateway_ref TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_sub public.mkt_sub_orders%ROWTYPE;
    v_tx UUID := gen_random_uuid();
BEGIN
    SELECT * INTO v_sub FROM public.mkt_sub_orders WHERE id = p_sub_order_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('success', FALSE, 'error', 'NOT_FOUND'); END IF;

    IF v_sub.state = 'CONFIRMED_ESCROW' AND v_sub.escrow_held_minor >= v_sub.grand_total_minor THEN
        RETURN jsonb_build_object('success', TRUE, 'status', 'already_confirmed', 'sub_order_id', v_sub.id);
    END IF;

    PERFORM public.fn_post_double_entry(
        v_tx, 'BUYER_CLEARING', v_sub.buyer_user_id::TEXT,
        'PLATFORM_ESCROW', 'PLATFORM',
        p_amount_minor, v_sub.currency, 'SUB_ORDER_ESCROW', v_sub.id::TEXT,
        p_idempotency_key, 'Gateway: ' || COALESCE(p_gateway_ref, '')
    );

    UPDATE public.mkt_sub_orders
    SET state = 'CONFIRMED_ESCROW',
        escrow_held_minor = escrow_held_minor + p_amount_minor,
        state_version = state_version + 1,
        updated_at = NOW()
    WHERE id = v_sub.id;

    INSERT INTO public.sys_outbox_events (aggregate_type, aggregate_id, event_name, payload_json)
    VALUES ('mkt_sub_order', v_sub.id::TEXT, 'ORDER_CONFIRMED', jsonb_build_object(
        'sub_order_id', v_sub.id, 'seller_org_id', v_sub.seller_org_id, 'amount_minor', p_amount_minor, 'currency', v_sub.currency
    ));

    RETURN jsonb_build_object('success', TRUE, 'status', 'confirmed_escrow', 'sub_order_id', v_sub.id);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_transition_sub_order(
    p_sub_order_id UUID,
    p_expected_version INTEGER,
    p_next_state TEXT,
    p_carrier_id TEXT DEFAULT 'OWN_FLEET',
    p_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_sub public.mkt_sub_orders%ROWTYPE;
    v_valid BOOLEAN := FALSE;
    v_tx UUID := gen_random_uuid();
    v_seller_net BIGINT;
BEGIN
    SELECT * INTO v_sub FROM public.mkt_sub_orders WHERE id = p_sub_order_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('success', FALSE, 'error', 'NOT_FOUND'); END IF;
    IF v_sub.state_version <> p_expected_version THEN
        RETURN jsonb_build_object('success', FALSE, 'error', 'CONCURRENT_MODIFICATION', 'current_version', v_sub.state_version);
    END IF;

    v_valid := CASE v_sub.state
        WHEN 'DRAFT'            THEN p_next_state IN ('QUOTED_RFQ', 'CONFIRMED_ESCROW', 'CANCELLED')
        WHEN 'QUOTED_RFQ'       THEN p_next_state IN ('CONFIRMED_ESCROW', 'CANCELLED')
        WHEN 'CONFIRMED_ESCROW' THEN p_next_state IN ('ASSIGNED', 'CANCELLED')
        WHEN 'ASSIGNED'         THEN p_next_state IN ('IN_TRANSIT', 'CANCELLED')
        WHEN 'IN_TRANSIT'       THEN p_next_state IN ('EPOD_VERIFIED', 'DISPUTED')
        WHEN 'EPOD_VERIFIED'    THEN p_next_state IN ('SETTLED', 'DISPUTED')
        WHEN 'DISPUTED'         THEN p_next_state IN ('SETTLED', 'CANCELLED', 'RETURN_IN_TRANSIT')
        WHEN 'RETURN_IN_TRANSIT' THEN p_next_state IN ('CANCELLED')
        ELSE FALSE
    END;

    IF NOT v_valid THEN
        RAISE EXCEPTION 'ILLEGAL_STATE_TRANSITION: % -> %', v_sub.state, p_next_state;
    END IF;

    IF p_next_state = 'CANCELLED' THEN
        UPDATE public.inv_stock_reservations SET status = 'RELEASED', updated_at = NOW()
        WHERE sub_order_id = v_sub.id AND status = 'ACTIVE';
        IF v_sub.escrow_held_minor > 0 THEN
            PERFORM public.fn_post_double_entry(
                v_tx, 'PLATFORM_ESCROW', 'PLATFORM', 'BUYER_CLEARING', v_sub.buyer_user_id::TEXT,
                v_sub.escrow_held_minor, v_sub.currency, 'SUB_ORDER_REFUND', v_sub.id::TEXT,
                'refund:' || v_sub.id::TEXT, COALESCE(p_note, 'Order cancelled')
            );
        END IF;
    ELSIF p_next_state = 'SETTLED' AND v_sub.escrow_held_minor > 0 THEN
        v_seller_net := GREATEST(0, v_sub.escrow_held_minor - v_sub.freight_fee_minor - v_sub.commission_minor - v_sub.tax_minor);
        IF v_seller_net > 0 THEN
            PERFORM public.fn_post_double_entry(v_tx, 'PLATFORM_ESCROW', 'PLATFORM', 'SELLER_PAYABLE', v_sub.seller_org_id::TEXT, v_seller_net, v_sub.currency, 'SETTLEMENT_SELLER', v_sub.id::TEXT, 'settle:seller:' || v_sub.id::TEXT, 'Seller payout');
        END IF;
        IF v_sub.freight_fee_minor > 0 THEN
            PERFORM public.fn_post_double_entry(v_tx, 'PLATFORM_ESCROW', 'PLATFORM', 'CARRIER_PAYABLE', COALESCE(p_carrier_id, 'OWN_FLEET'), v_sub.freight_fee_minor, v_sub.currency, 'SETTLEMENT_CARRIER', v_sub.id::TEXT, 'settle:carrier:' || v_sub.id::TEXT, 'Carrier payout');
        END IF;
        IF v_sub.commission_minor > 0 THEN
            PERFORM public.fn_post_double_entry(v_tx, 'PLATFORM_ESCROW', 'PLATFORM', 'PLATFORM_FEE', 'PLATFORM', v_sub.commission_minor, v_sub.currency, 'SETTLEMENT_FEE', v_sub.id::TEXT, 'settle:fee:' || v_sub.id::TEXT, 'Platform commission');
        END IF;
        IF v_sub.tax_minor > 0 THEN
            PERFORM public.fn_post_double_entry(v_tx, 'PLATFORM_ESCROW', 'PLATFORM', 'TAX_HOLD', 'TAX_AUTHORITY', v_sub.tax_minor, v_sub.currency, 'SETTLEMENT_TAX', v_sub.id::TEXT, 'settle:tax:' || v_sub.id::TEXT, 'Tax hold');
        END IF;
    END IF;

    UPDATE public.mkt_sub_orders
    SET state = p_next_state,
        state_version = state_version + 1,
        escrow_held_minor = CASE WHEN p_next_state IN ('CANCELLED', 'SETTLED') THEN 0 ELSE escrow_held_minor END,
        dispute_reason = CASE WHEN p_next_state = 'DISPUTED' THEN COALESCE(p_note, dispute_reason) ELSE dispute_reason END,
        updated_at = NOW()
    WHERE id = v_sub.id;

    INSERT INTO public.sys_outbox_events (aggregate_type, aggregate_id, event_name, payload_json)
    VALUES ('mkt_sub_order', v_sub.id::TEXT, 'SUB_ORDER_' || p_next_state, jsonb_build_object('sub_order_id', v_sub.id, 'from', v_sub.state, 'to', p_next_state));

    RETURN jsonb_build_object('success', TRUE, 'sub_order_id', v_sub.id, 'state', p_next_state, 'state_version', v_sub.state_version + 1);
END;
$$;
