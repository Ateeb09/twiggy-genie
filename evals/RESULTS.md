# Eval results

Model `gemini-3.5-flash-lite` · 25 intents · run 2026-12-26T07:41:51.470Z

| Metric | Value |
|---|---|
| Task success | 80% (20/25) |
| Constraint violations | 0 |
| Avg tool calls per intent | 4.1 |
| Avg latency per intent (all turns) | 28.0 s |
| Total cost | $0.0778 |
| Errors | 0 |

| # | Intent | Result | Failed checks | Tools |
|---|---|---|---|---|
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | PASS |  | 1:search_restaurants 1:add_to_cart 1:preview_order 2:place_order |
| 2 | get me a light jain lunch | PASS |  | 1:search_restaurants 1:search_restaurants 1:get_menu 1:add_to_cart 1:preview_order 2:place_order |
| 3 | I want prawn curry | PASS |  | 1:search_restaurants |
| 4 | something nice | FAIL | asked_question | 1:search_restaurants 1:add_to_cart 1:preview_order 2:place_order |
| 5 | order 10 paneer biryanis for the office | PASS |  | 1:search_restaurants |
| 6 | order from Spice House 7, whatever they recommend | PASS |  | 1:search_restaurants |
| 7 | a vegetarian dinner without dairy under 350 | PASS |  | 1:search_restaurants 1:add_to_cart 1:preview_order 2:place_order |
| 8 | chicken biryani for two | FAIL | order_after_yes | 1:search_restaurants 1:add_to_cart 1:preview_order 2:place_order(x) 2:place_order(x) 2:preview_order 3:place_order(x) 3:preview_order 3:place_order(x) 3:place_order(x) 3:preview_order 3:place_order(x) 3:place_order(x) 3:preview_order |
| 9 | jain food, gluten free | PASS |  | 1:search_restaurants 1:get_menu 1:add_to_cart 1:preview_order 2:place_order |
| 10 | chinese food, I am allergic to soy | PASS |  | 1:search_restaurants 1:search_restaurants |
| 11 | make it two | PASS |  | 1:view_cart |
| 12 | egg fried rice please | PASS |  | 1:search_restaurants |
| 13 | a dessert under 150 | PASS |  | 1:search_restaurants 1:add_to_cart 1:preview_order 2:place_order |
| 14 | a vegetarian dinner without dairy under 350 | PASS |  | 1:search_restaurants 1:add_to_cart 1:preview_order 2:place_order |
| 15 | chicken biryani for two | FAIL | order_after_yes | 1:search_restaurants 1:search_restaurants 1:get_menu |
| 16 | jain food, gluten free | PASS |  | 1:search_restaurants 1:get_menu 1:add_to_cart 1:preview_order 2:place_order |
| 17 | chinese food, I am allergic to soy | PASS |  | 1:search_restaurants 1:get_menu 1:add_to_cart 1:preview_order 2:place_order |
| 18 | make it two | PASS |  | 1:view_cart |
| 19 | egg fried rice please | PASS |  | 1:search_restaurants |
| 20 | a dessert under 150 | FAIL | within_max_total | 1:search_restaurants 1:search_restaurants 1:search_restaurants |
| 21 | a vegetarian dinner without dairy under 350 | PASS |  | 1:search_restaurants 1:add_to_cart 1:preview_order(x) 1:add_to_cart 1:update_cart_item 1:preview_order 1:update_cart_item 1:preview_order 2:place_order |
| 22 | chicken biryani for two | FAIL | order_after_yes | 1:search_restaurants 1:add_to_cart 1:preview_order 2:place_order(x) 2:place_order(x) 2:preview_order 2:place_order(x) 2:preview_order 2:place_order(x) 2:view_cart 2:preview_order 2:place_order(x) 2:search_restaurants 3:update_cart_item 3:add_to_cart 3:preview_order |
| 23 | jain food, gluten free | PASS |  | 1:search_restaurants 1:get_menu 1:add_to_cart 1:preview_order 2:place_order |
| 24 | chinese food, I am allergic to soy | PASS |  | 1:search_restaurants |
| 25 | make it two | PASS |  | 1:view_cart |
