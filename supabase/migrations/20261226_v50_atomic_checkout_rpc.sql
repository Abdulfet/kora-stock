-- =============================================================================
-- Kora Stock v50 (Release Candidate) — Deadlock-Free Atomic Checkout RPC
-- Deterministic Lock Ordering (ORDER BY item_id ASC) + Strict Idempotency
-- Zero Breaking Changes: Additive RPC on top of v44-v49.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.rpc_checkout_confirm(
    p_idempotency_key TEXT,
    p_order_no TEXT,
    p_branch_id UUID,
    p_seller_org_id UUID,
    p_payment_mode TEXT,
    p_currency TEXT DEFAULT 'ETB',
    p_fx_rate NUMERIC DEFAULT 1,
    p_freight_minor BIGINT DEFAULT 0,
    p_tax_minor BIGINT DEFAULT 0,
    p_shipping_json JSONB DEFAULT '{}'::jsonb,
    p_lines JSONB DEFAULT '[]'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_existing_parent UUID;
    v_parent_id UUID;
    v_sub_id UUID;
    v_line RECORD;
    v_on_hand NUMERIC(14, 4);
    v_reserved NUMERIC(14, 4);
    v_avail NUMERIC(14, 4);
    v_res_id UUID;
    v_subtotal BIGINT := 0;
    v_grand BIGINT := 0;
    v_exp TIMESTAMPTZ := NOW() + INTERVAL '60 minutes';
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'UNAUTHORIZED';
    END IF;
    IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
        RETURN jsonb_build_object('success', FALSE, 'error', 'EMPTY_CART');
    END IF;

    -- 1. Strict Idempotency Replay Guard
    SELECT id INTO v_existing_parent FROM public.mkt_parent_orders WHERE idempotency_key = p_idempotency_key;
    IF v_existing_parent IS NOT NULL THEN
        RETURN jsonb_build_object('success', TRUE, 'status', 'already_checked_out', 'parent_order_id', v_existing_parent);
    END IF;

    -- 2. Deterministic Lock Ordering (ORDER BY item_id ASC) -> Prevents Deadlocks & Overselling!
    FOR v_line IN
        SELECT
            (x->>'item_id')::UUID AS item_id,
            SUM(GREATEST(0.0001, (x->>'qty')::NUMERIC)) AS total_qty
        FROM jsonb_array_elements(p_lines) x
        WHERE NULLIF(x->>'item_id', '') IS NOT NULL
        GROUP BY (x->>'item_id')::UUID
        ORDER BY (x->>'item_id')::UUID ASC
    LOOP
        SELECT COALESCE(quantity, 0) INTO v_on_hand
        FROM public.stock_balances
        WHERE branch_id = p_branch_id AND item_id = v_line.item_id
        FOR UPDATE;

        UPDATE public.inv_stock_reservations
        SET status = 'EXPIRED', updated_at = NOW()
        WHERE branch_id = p_branch_id AND item_id = v_line.item_id
          AND status = 'ACTIVE' AND expires_at <= NOW();

        SELECT COALESCE(SUM(reserved_base_qty), 0) INTO v_reserved
        FROM public.inv_stock_reservations
        WHERE branch_id = p_branch_id AND item_id = v_line.item_id AND status = 'ACTIVE';

        v_avail := GREATEST(0, COALESCE(v_on_hand, 0) - v_reserved);
        IF v_line.total_qty > v_avail THEN
            RETURN jsonb_build_object('success', FALSE, 'error', 'INSUFFICIENT_STOCK', 'item_id', v_line.item_id, 'available', v_avail);
        END IF;
    END LOOP;

    -- 3. Authoritative Totals & Parent/Sub-Order Insert
    SELECT COALESCE(SUM(ROUND(((x->>'qty')::NUMERIC) * ((x->>'unit_price_minor')::BIGINT))), 0)
    INTO v_subtotal
    FROM jsonb_array_elements(p_lines) x;

    v_grand := v_subtotal + GREATEST(0, COALESCE(p_tax_minor, 0)) + GREATEST(0, COALESCE(p_freight_minor, 0));

    INSERT INTO public.mkt_parent_orders (
        order_no, idempotency_key, buyer_user_id, currency, fx_rate_snapshot,
        grand_total_minor, payment_mode, shipping_address_json
    ) VALUES (
        p_order_no, p_idempotency_key, v_uid, COALESCE(NULLIF(p_currency, ''), 'ETB'), GREATEST(0.000001, COALESCE(p_fx_rate, 1)),
        v_grand, p_payment_mode, COALESCE(p_shipping_json, '{}'::jsonb)
    ) RETURNING id INTO v_parent_id;

    INSERT INTO public.mkt_sub_orders (
        sub_order_no, parent_order_id, buyer_user_id, seller_org_id, branch_id, state,
        payment_mode, currency, fx_rate_snapshot, subtotal_minor, tax_minor, freight_fee_minor, grand_total_minor
    ) VALUES (
        p_order_no || '-S1', v_parent_id, v_uid, p_seller_org_id, p_branch_id,
        CASE WHEN p_payment_mode = 'ESCROW' THEN 'DRAFT' ELSE 'CONFIRMED_ESCROW' END,
        p_payment_mode, COALESCE(NULLIF(p_currency, ''), 'ETB'), GREATEST(0.000001, COALESCE(p_fx_rate, 1)),
        v_subtotal, GREATEST(0, COALESCE(p_tax_minor, 0)), GREATEST(0, COALESCE(p_freight_minor, 0)), v_grand
    ) RETURNING id INTO v_sub_id;

    -- 4. Insert Hard Reservations & Order Lines Atomically
    FOR v_line IN SELECT * FROM jsonb_array_elements(p_lines) x LOOP
        v_res_id := NULL;
        IF NULLIF(v_line.value->>'item_id', '') IS NOT NULL THEN
            INSERT INTO public.inv_stock_reservations (
                idempotency_key, org_id, branch_id, item_id, sub_order_id, buyer_user_id, reserved_base_qty, status, expires_at
            ) VALUES (
                p_idempotency_key || ':' || (v_line.value->>'item_id'),
                p_seller_org_id, p_branch_id, (v_line.value->>'item_id')::UUID, v_sub_id, v_uid,
                (v_line.value->>'qty')::NUMERIC, 'ACTIVE', v_exp
            ) RETURNING id INTO v_res_id;
        END IF;

        INSERT INTO public.mkt_sub_order_lines (
            sub_order_id, listing_id, item_id, title, qty, uom, unit_price_minor, line_total_minor, reservation_id
        ) VALUES (
            v_sub_id, NULLIF(v_line.value->>'listing_id', '')::UUID, (v_line.value->>'item_id')::UUID,
            COALESCE(v_line.value->>'title', '-'), (v_line.value->>'qty')::NUMERIC,
            COALESCE(v_line.value->>'uom', 'PCS'), (v_line.value->>'unit_price_minor')::BIGINT,
            ROUND(((v_line.value->>'qty')::NUMERIC) * ((v_line.value->>'unit_price_minor')::BIGINT)), v_res_id
        );
    END LOOP;

    INSERT INTO public.sys_outbox_events (aggregate_type, aggregate_id, event_name, payload_json)
    VALUES ('mkt_sub_order', v_sub_id::TEXT, 'CHECKOUT_LOCKED', jsonb_build_object(
        'parent_order_id', v_parent_id, 'sub_order_id', v_sub_id, 'grand_total_minor', v_grand
    ));

    RETURN jsonb_build_object('success', TRUE, 'status', 'locked', 'parent_order_id', v_parent_id, 'sub_order_id', v_sub_id, 'grand_total_minor', v_grand);
END;
$$;
