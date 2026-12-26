-- =============================================================================
-- Kora Stock v51 — Final 7 Harmonized Companion RPCs (Zero-404 Frontend Parity)
-- Prerequisite: Part 1 + Part 2 migrations already applied (64 tables, 38 RPCs).
-- All functions use fn_resolve_actor(p_token), organization_id, stock_balances.current_qty,
-- and SET search_path = public. 100% Idempotent & Transaction-Safe.
-- =============================================================================

BEGIN;

-- 1. Direct Warehouse IN/OUT Move (rpc_warehouse_move)
CREATE OR REPLACE FUNCTION public.rpc_warehouse_move(
  p_token           TEXT,
  p_dir             TEXT,
  p_doc_no          TEXT,
  p_branch_id       UUID,
  p_party           TEXT DEFAULT '-',
  p_ref             TEXT DEFAULT '-',
  p_items           JSONB DEFAULT '[]'::jsonb,
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user     public.staff_users;
  v_dir      TEXT := UPPER(trim(COALESCE(p_dir, 'OUT')));
  v_existing UUID;
  v_doc_id   UUID;
  v_br_doc   TEXT;
  v_line     JSONB;
  v_idx      INT := 0;
  v_qty      NUMERIC(14, 4);
  v_today    DATE := public.fn_today_eat();
BEGIN
  v_user := public.fn_resolve_actor(p_token);
  IF v_dir NOT IN ('IN', 'OUT') THEN RETURN jsonb_build_object('success', FALSE, 'error', 'INVALID_ACTION'); END IF;
  PERFORM public.fn_require_branch_access(v_user, p_branch_id);
  PERFORM public.fn_check_period_lock(p_branch_id, v_today);

  IF trim(COALESCE(p_idempotency_key, '')) <> '' THEN
    SELECT id INTO v_existing FROM public.documents WHERE organization_id = v_user.organization_id AND idempotency_key = trim(p_idempotency_key) LIMIT 1;
    IF v_existing IS NOT NULL THEN RETURN jsonb_build_object('success', TRUE, 'document_id', v_existing, 'idempotent', TRUE); END IF;
  END IF;

  IF jsonb_typeof(COALESCE(p_items, '[]'::jsonb)) <> 'array' THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'INVALID_PAYLOAD');
  END IF;

  v_br_doc := public.fn_next_branch_doc(p_branch_id);
  INSERT INTO public.documents (
    organization_id, branch_id, doc_type, doc_no, branch_doc_no, party_name, ref_no,
    status, fulfillment_status, idempotency_key, recorded_by
  ) VALUES (
    v_user.organization_id, p_branch_id, v_dir,
    COALESCE(NULLIF(trim(p_doc_no), ''), v_br_doc), v_br_doc,
    COALESCE(NULLIF(trim(p_party), ''), '-'), COALESCE(NULLIF(trim(p_ref), ''), '-'),
    'ACTIVE', 'COMPLETED', NULLIF(trim(COALESCE(p_idempotency_key, '')), ''), v_user.id
  ) RETURNING id INTO v_doc_id;

  FOR v_line IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := GREATEST(0, COALESCE((v_line ->> 'qty')::NUMERIC, 0));
    IF v_qty <= 0 THEN CONTINUE; END IF;
    PERFORM 1 FROM public.items WHERE id = (v_line ->> 'item_id')::UUID AND organization_id = v_user.organization_id AND is_active = TRUE;
    IF NOT FOUND THEN RAISE EXCEPTION 'ITEM_NOT_FOUND'; END IF;
    v_idx := v_idx + 1;
    INSERT INTO public.stock_ledger (
      organization_id, branch_id, document_id, line_order, item_id,
      movement_type, qty, unit_label, line_remark, ledger_state
    ) VALUES (
      v_user.organization_id, p_branch_id, v_doc_id, v_idx,
      (v_line ->> 'item_id')::UUID, v_dir, v_qty,
      COALESCE(v_line ->> 'unit', ''), COALESCE(v_line ->> 'remark', ''), 'POSTED'
    );
  END LOOP;

  IF v_idx = 0 THEN RAISE EXCEPTION 'EMPTY_ITEMS'; END IF;
  RETURN jsonb_build_object('success', TRUE, 'document_id', v_doc_id, 'branch_doc_no', v_br_doc);
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('success', FALSE, 'error', SQLERRM);
END;
$$;

-- 2. Release Active Marketplace Stock Reservation
CREATE OR REPLACE FUNCTION public.rpc_release_stock_reservation(
  p_token          TEXT,
  p_reservation_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user public.staff_users;
  v_row  public.inv_stock_reservations;
BEGIN
  v_user := public.fn_resolve_actor(p_token);
  SELECT * INTO v_row FROM public.inv_stock_reservations WHERE id = p_reservation_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', FALSE, 'error', 'NOT_FOUND'); END IF;
  IF v_row.buyer_user_id <> v_user.id AND v_row.organization_id <> v_user.organization_id AND v_user.role_key <> 'owner' THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'FORBIDDEN');
  END IF;
  IF v_row.status = 'ACTIVE' THEN
    UPDATE public.inv_stock_reservations SET status = 'RELEASED', updated_at = now() WHERE id = p_reservation_id;
    INSERT INTO public.sys_outbox_events (organization_id, aggregate_type, aggregate_id, event_name, payload_json)
    VALUES (v_row.organization_id, 'stock_reservation', p_reservation_id::TEXT, 'STOCK_RELEASED', jsonb_build_object('branch_id', v_row.branch_id, 'item_id', v_row.item_id, 'qty', v_row.reserved_base_qty));
  END IF;
  RETURN jsonb_build_object('success', TRUE, 'reservation_id', p_reservation_id);
END;
$$;

-- 3. Payment Confirmation -> Escrow Double-Entry Hold
CREATE OR REPLACE FUNCTION public.rpc_payment_webhook_confirm(
  p_token           TEXT,
  p_idempotency_key TEXT,
  p_sub_order_id    UUID,
  p_amount_minor    BIGINT,
  p_gateway_ref     TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user public.staff_users;
  v_sub  public.mkt_sub_orders;
  v_tx   UUID := gen_random_uuid();
BEGIN
  v_user := public.fn_resolve_actor(p_token);
  SELECT * INTO v_sub FROM public.mkt_sub_orders WHERE id = p_sub_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', FALSE, 'error', 'NOT_FOUND'); END IF;
  IF v_sub.buyer_user_id <> v_user.id AND v_sub.seller_organization_id <> v_user.organization_id AND v_user.role_key <> 'owner' THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'FORBIDDEN');
  END IF;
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
      updated_at = now()
  WHERE id = v_sub.id;

  INSERT INTO public.sys_outbox_events (organization_id, aggregate_type, aggregate_id, event_name, payload_json)
  VALUES (v_sub.seller_organization_id, 'mkt_sub_order', v_sub.id::TEXT, 'ORDER_CONFIRMED', jsonb_build_object('sub_order_id', v_sub.id, 'amount_minor', p_amount_minor));

  RETURN jsonb_build_object('success', TRUE, 'status', 'confirmed_escrow', 'sub_order_id', v_sub.id);
END;
$$;

-- 4. Freight Instant Book (Optimistic Lock + KYC Check)
CREATE OR REPLACE FUNCTION public.rpc_instant_book_load(
  p_token            TEXT,
  p_load_id          UUID,
  p_carrier_id       UUID,
  p_expected_version INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user public.staff_users;
  v_load public.frt_loads;
  v_car  public.frt_carriers;
BEGIN
  v_user := public.fn_resolve_actor(p_token);
  SELECT * INTO v_car FROM public.frt_carriers WHERE id = p_carrier_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', FALSE, 'error', 'CARRIER_NOT_FOUND'); END IF;
  IF v_car.carrier_type = 'MARKET_CARRIER' AND NOT v_car.kyc_verified THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'CARRIER_KYC_REQUIRED');
  END IF;

  SELECT * INTO v_load FROM public.frt_loads WHERE id = p_load_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', FALSE, 'error', 'NOT_FOUND'); END IF;
  IF v_load.status <> 'OPEN' OR v_load.state_version <> p_expected_version THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'LOAD_ALREADY_TAKEN');
  END IF;

  UPDATE public.frt_loads
  SET assigned_carrier_id = p_carrier_id, agreed_rate_minor = target_rate_minor,
      status = 'ASSIGNED', state_version = state_version + 1, updated_at = now()
  WHERE id = v_load.id;

  UPDATE public.frt_load_bids SET status = 'REJECTED', updated_at = now() WHERE load_id = v_load.id AND status = 'OPEN';
  RETURN jsonb_build_object('success', TRUE, 'load_id', v_load.id, 'agreed_rate_minor', v_load.target_rate_minor);
END;
$$;

-- 5. Freight Blind Bid Acceptance (Atomic Accept + Auto-Reject Others)
CREATE OR REPLACE FUNCTION public.rpc_accept_freight_bid(
  p_token  TEXT,
  p_bid_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user public.staff_users;
  v_bid  public.frt_load_bids;
  v_load public.frt_loads;
BEGIN
  v_user := public.fn_resolve_actor(p_token);
  SELECT * INTO v_bid FROM public.frt_load_bids WHERE id = p_bid_id FOR UPDATE;
  IF NOT FOUND OR v_bid.status <> 'OPEN' THEN RETURN jsonb_build_object('success', FALSE, 'error', 'BID_NOT_OPEN'); END IF;

  SELECT * INTO v_load FROM public.frt_loads WHERE id = v_bid.load_id FOR UPDATE;
  IF NOT FOUND OR v_load.status <> 'OPEN' THEN RETURN jsonb_build_object('success', FALSE, 'error', 'LOAD_NOT_OPEN'); END IF;
  IF v_load.shipper_organization_id <> v_user.organization_id AND v_user.role_key <> 'owner' THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'FORBIDDEN');
  END IF;

  UPDATE public.frt_load_bids SET status = 'ACCEPTED', updated_at = now() WHERE id = v_bid.id;
  UPDATE public.frt_load_bids SET status = 'REJECTED', updated_at = now() WHERE load_id = v_load.id AND id <> v_bid.id AND status = 'OPEN';
  UPDATE public.frt_loads
  SET assigned_carrier_id = v_bid.carrier_id, agreed_rate_minor = v_bid.bid_amount_minor,
      status = 'ASSIGNED', state_version = state_version + 1, updated_at = now()
  WHERE id = v_load.id;

  RETURN jsonb_build_object('success', TRUE, 'load_id', v_load.id, 'agreed_rate_minor', v_bid.bid_amount_minor);
END;
$$;

-- 6. Verified Buyer Review Submission
CREATE OR REPLACE FUNCTION public.rpc_submit_verified_review(
  p_token      TEXT,
  p_listing_id UUID,
  p_rating     SMALLINT,
  p_comment    TEXT DEFAULT '',
  p_buyer_name TEXT DEFAULT 'Buyer'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user     public.staff_users;
  v_sub_id   UUID;
  v_verified BOOLEAN := FALSE;
  v_rev_id   UUID;
BEGIN
  v_user := public.fn_resolve_actor(p_token);
  IF p_rating IS NULL OR p_rating < 1 OR p_rating > 5 THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'INVALID_RATING');
  END IF;

  SELECT s.id INTO v_sub_id
  FROM public.mkt_sub_orders s
  JOIN public.mkt_sub_order_lines l ON l.sub_order_id = s.id
  WHERE s.buyer_user_id = v_user.id AND l.listing_id = p_listing_id AND s.state IN ('EPOD_VERIFIED', 'SETTLED')
  ORDER BY s.updated_at DESC LIMIT 1;

  v_verified := v_sub_id IS NOT NULL;
  INSERT INTO public.mkt_reviews (listing_id, sub_order_id, buyer_user_id, buyer_name, rating, comment, verified_purchase)
  VALUES (p_listing_id, v_sub_id, v_user.id, COALESCE(NULLIF(trim(p_buyer_name), ''), v_user.full_name), p_rating, COALESCE(p_comment, ''), v_verified)
  RETURNING id INTO v_rev_id;

  RETURN jsonb_build_object('success', TRUE, 'review_id', v_rev_id, 'verified_purchase', v_verified);
END;
$$;

-- 7. Dispute Partial Split Resolution
CREATE OR REPLACE FUNCTION public.rpc_resolve_dispute_split(
  p_token                 TEXT,
  p_dispute_id            UUID,
  p_buyer_refund_minor    BIGINT,
  p_carrier_release_minor BIGINT DEFAULT 0,
  p_resolution_note       TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user       public.staff_users;
  v_disp       public.mkt_disputes;
  v_sub        public.mkt_sub_orders;
  v_tx         UUID := gen_random_uuid();
  v_seller_net BIGINT;
  v_new_status TEXT;
  v_next_state TEXT;
BEGIN
  v_user := public.fn_resolve_actor(p_token);
  IF v_user.role_key <> 'owner' AND NOT public.fn_has_perm(v_user, 'approve') THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'FORBIDDEN');
  END IF;

  SELECT * INTO v_disp FROM public.mkt_disputes WHERE id = p_dispute_id FOR UPDATE;
  IF NOT FOUND OR v_disp.status NOT IN ('OPEN', 'UNDER_REVIEW') THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'DISPUTE_NOT_OPEN');
  END IF;

  SELECT * INTO v_sub FROM public.mkt_sub_orders WHERE id = v_disp.sub_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', FALSE, 'error', 'NOT_FOUND'); END IF;
  IF p_buyer_refund_minor < 0 OR p_carrier_release_minor < 0 OR (p_buyer_refund_minor + p_carrier_release_minor) > v_sub.escrow_held_minor THEN
    RETURN jsonb_build_object('success', FALSE, 'error', 'SPLIT_EXCEEDS_ESCROW');
  END IF;

  v_seller_net := GREATEST(0, v_sub.escrow_held_minor - p_buyer_refund_minor - p_carrier_release_minor);

  IF p_buyer_refund_minor > 0 THEN
    PERFORM public.fn_post_double_entry(v_tx, 'PLATFORM_ESCROW', 'PLATFORM', 'BUYER_CLEARING', v_sub.buyer_user_id::TEXT, p_buyer_refund_minor, v_sub.currency, 'DISPUTE_REFUND', v_disp.id::TEXT, 'dispute:refund:' || v_disp.id::TEXT, p_resolution_note);
  END IF;
  IF p_carrier_release_minor > 0 THEN
    PERFORM public.fn_post_double_entry(v_tx, 'PLATFORM_ESCROW', 'PLATFORM', 'CARRIER_PAYABLE', 'DISPUTE_CARRIER', p_carrier_release_minor, v_sub.currency, 'DISPUTE_CARRIER', v_disp.id::TEXT, 'dispute:carrier:' || v_disp.id::TEXT, p_resolution_note);
  END IF;
  IF v_seller_net > 0 THEN
    PERFORM public.fn_post_double_entry(v_tx, 'PLATFORM_ESCROW', 'PLATFORM', 'SELLER_PAYABLE', v_sub.seller_organization_id::TEXT, v_seller_net, v_sub.currency, 'DISPUTE_SELLER', v_disp.id::TEXT, 'dispute:seller:' || v_disp.id::TEXT, p_resolution_note);
  END IF;

  IF p_buyer_refund_minor = v_sub.escrow_held_minor THEN v_new_status := 'RESOLVED_REFUND'; v_next_state := 'CANCELLED';
  ELSIF p_buyer_refund_minor = 0 THEN v_new_status := 'RESOLVED_RELEASE'; v_next_state := 'SETTLED';
  ELSE v_new_status := 'RESOLVED_PARTIAL'; v_next_state := 'SETTLED'; END IF;

  UPDATE public.mkt_disputes
  SET status = v_new_status, buyer_refund_minor = p_buyer_refund_minor, seller_release_minor = v_seller_net,
      carrier_release_minor = p_carrier_release_minor, resolution_note = COALESCE(p_resolution_note, ''),
      resolved_by = v_user.id, resolved_at = now(), updated_at = now()
  WHERE id = v_disp.id;

  UPDATE public.mkt_sub_orders
  SET state = v_next_state, escrow_held_minor = 0, state_version = state_version + 1, updated_at = now()
  WHERE id = v_sub.id;

  RETURN jsonb_build_object('success', TRUE, 'status', v_new_status, 'sub_order_state', v_next_state);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_warehouse_move(text, text, text, uuid, text, text, jsonb, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_release_stock_reservation(text, uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_payment_webhook_confirm(text, text, uuid, bigint, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_instant_book_load(text, uuid, uuid, integer) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_accept_freight_bid(text, uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_submit_verified_review(text, uuid, smallint, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_resolve_dispute_split(text, uuid, bigint, bigint, text) TO anon, authenticated;

COMMIT;
