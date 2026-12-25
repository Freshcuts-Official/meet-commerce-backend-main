-- 161_doodle_section_types.sql
--
-- Allows the customer app's doodle sections in Theme Builder:
--   doodle_cuts      one item opened into up to four cuts
--   doodle_dishes    dishes on a painted wall
--   doodle_products  a category's products (e.g. Ready to Cook) on a doodle wall
--   shop_to_door     the delivery street
--   coupon_ticket    tap-to-copy offer code
--   doodle_footer    end-of-page hen
--
-- Only widens the allowed list; no existing row changes. Older app versions
-- cannot draw these types, so the public manifest endpoint leaves them out
-- unless the app asks with ?features=doodle (see public.controller.js).

ALTER TABLE section_manifests
  DROP CONSTRAINT IF EXISTS section_manifests_section_type_check;

ALTER TABLE section_manifests
  ADD CONSTRAINT section_manifests_section_type_check
    CHECK (section_type IN (
      'animated_banner',
      'fee_strip',
      'seasonal_mosaic',
      'round_category_icons',
      'category_product_grid',
      'product_carousel',
      'trending_products',
      'promo_carousel',
      'bank_offers',
      'custom_banner',
      'text_header',
      'arched_product_showcase',
      'spacer',
      'doodle_cuts',
      'doodle_dishes',
      'doodle_products',
      'shop_to_door',
      'coupon_ticket',
      'doodle_footer'
    ));
