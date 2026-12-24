import { cacheDeletePattern } from './cache.js'

/**
 * Lists outside `products:*` that carry catalogue names, photos and prices:
 * the home screen, its sections, and every shop's product list. Shops inherit
 * the catalogue price, so a catalogue edit must clear these too or customers
 * see the old price while the cart charges the new one.
 */
export async function clearCatalogListCaches() {
  await Promise.all([
    cacheDeletePattern('bakaloo:tab_home:*'),
    cacheDeletePattern('bakaloo:sections:public:*'),
    cacheDeletePattern('bakaloo:shop-products:v1:*'),
  ])
}
