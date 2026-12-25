# QA, Security & Rollout Checklist
1. Offline Draft Resilience: Turn off network -> count 3 items -> reload -> verify banner appears in መጋዘን.
2. Hardware Back Button: Open ቆጠራ -> press Back -> Focus Mode closes without losing scroll position.
3. Double-Submit Idempotency: Double-tap ✓ ቆጠራ አጠናቅቅ -> only 1 row in tally_sessions.
4. Role & Cost-Price Isolation: sales role cannot see ቆጠራ; v_market_listings omits cost_price.
5. Market Fault Isolation: Market error never slows down መጋዘን or ቆጠራ.
6. Kill-Switch: ENABLE_MARKET_TAB: false cleanly renders 4 tabs.
