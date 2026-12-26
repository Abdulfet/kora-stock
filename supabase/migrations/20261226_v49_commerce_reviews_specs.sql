-- =============================================================================
-- Kora Stock v49 — Amazon & Alibaba Commerce Pro:
-- Technical Specs JSONB, Branch Location Facets & Verified Buyer Reviews
-- Zero Breaking Changes: Additive schema & RPCs on top of v44-v48.
-- =============================================================================

-- 1. Extend mkt_listings with Technical Specs & Location Facet
ALTER TABLE public.mkt_listings
    ADD COLUMN IF NOT EXISTS specs_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS location_name TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_mkt_listings_specs_gin ON public.mkt_listings USING GIN (specs_json);
CREATE INDEX IF NOT EXISTS idx_mkt_listings_location ON public.mkt_listings (location_name) WHERE is_active = TRUE;

-- 2. Verified Buyer Reviews Table (Linked to Listings & Completed Sub-Orders)
CREATE TABLE IF NOT EXISTS public.mkt_reviews (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    listing_id UUID NOT NULL REFERENCES public.mkt_listings(id) ON DELETE CASCADE,
    sub_order_id UUID NULL REFERENCES public.mkt_sub_orders(id),
    buyer_user_id UUID NOT NULL,
    buyer_name TEXT NOT NULL,
    rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
    comment TEXT NOT NULL DEFAULT '',
    verified_purchase BOOLEAN NOT NULL DEFAULT FALSE,
    is_visible BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (listing_id, buyer_user_id, sub_order_id)
);

CREATE INDEX IF NOT EXISTS idx_mkt_reviews_listing ON public.mkt_reviews (listing_id, is_visible, created_at DESC);

ALTER TABLE public.mkt_reviews ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS reviews_read_all ON public.mkt_reviews;
CREATE POLICY reviews_read_all ON public.mkt_reviews
    FOR SELECT USING (is_visible = TRUE OR buyer_user_id = auth.uid() OR public.fn_has_role_scope('ADMIN'));

DROP POLICY IF EXISTS reviews_buyer_insert ON public.mkt_reviews;
CREATE POLICY reviews_buyer_insert ON public.mkt_reviews
    FOR INSERT WITH CHECK (buyer_user_id = auth.uid());

-- 3. Atomic Verified Review Submission RPC (Server-verifies delivered/settled order!)
CREATE OR REPLACE FUNCTION public.rpc_submit_verified_review(
    p_listing_id UUID,
    p_rating SMALLINT,
    p_comment TEXT DEFAULT '',
    p_buyer_name TEXT DEFAULT 'Buyer'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_sub_id UUID;
    v_verified BOOLEAN := FALSE;
    v_rev_id UUID;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'UNAUTHORIZED';
    END IF;
    IF p_rating IS NULL OR p_rating < 1 OR p_rating > 5 THEN
        RAISE EXCEPTION 'INVALID_RATING';
    END IF;

    SELECT s.id INTO v_sub_id
    FROM public.mkt_sub_orders s
    JOIN public.mkt_sub_order_lines l ON l.sub_order_id = s.id
    WHERE s.buyer_user_id = v_uid
      AND l.listing_id = p_listing_id
      AND s.state IN ('EPOD_VERIFIED', 'SETTLED')
    ORDER BY s.updated_at DESC
    LIMIT 1;

    v_verified := v_sub_id IS NOT NULL;

    INSERT INTO public.mkt_reviews (listing_id, sub_order_id, buyer_user_id, buyer_name, rating, comment, verified_purchase)
    VALUES (p_listing_id, v_sub_id, v_uid, COALESCE(NULLIF(p_buyer_name, ''), 'Buyer'), p_rating, COALESCE(p_comment, ''), v_verified)
    RETURNING id INTO v_rev_id;

    INSERT INTO public.sys_outbox_events (aggregate_type, aggregate_id, event_name, payload_json)
    VALUES ('mkt_review', v_rev_id::TEXT, 'REVIEW_SUBMITTED', jsonb_build_object(
        'listing_id', p_listing_id, 'rating', p_rating, 'verified_purchase', v_verified
    ));

    RETURN jsonb_build_object('success', TRUE, 'review_id', v_rev_id, 'verified_purchase', v_verified);
END;
$$;
