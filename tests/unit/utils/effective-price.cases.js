// One table for the price rule, run through the JS helper, the SQL twin and
// the cart. [name, shopPrice, shopSale, catalogPrice, catalogSale, list, sale]
export const PRICE_CASES = [
  ['catalogue price, no sale', null, null, '300.00', null, 300, null],
  ['catalogue price and sale are inherited together', null, null, '300.00', '250.00', 300, 250],
  ['shop price overrides the catalogue', '280.00', null, '300.00', null, 280, null],
  ['shop price does not pick up the catalogue sale', '280.00', null, '300.00', '250.00', 280, null],
  ['shop price with its own sale', '280.00', '240.00', '300.00', '250.00', 280, 240],
  ['shop sale on an inherited price', null, '270.00', '300.00', '250.00', 300, 270],
  ['sale equal to the price is not a sale', '280.00', '280.00', '300.00', null, 280, null],
  ['sale above the price is ignored', null, null, '300.00', '350.00', 300, null],
  ['compares as numbers, not text', '100.00', '95.00', '300.00', null, 100, 95],
  ['a zero sale never makes a free product', null, '0.00', '300.00', '0.00', 300, null],
  ['no price anywhere', null, null, '0.00', null, null, null],
]
