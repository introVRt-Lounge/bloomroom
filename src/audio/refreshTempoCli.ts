/**
 * `node dist/audio/refreshTempoCli.js` (inside the app container)
 *
 * Recompute the stored tempo of grids that were counted at two speeds. Only the
 * derived `medianBpm` column changes; beats stay as the tracker left them.
 */

import { refreshMedianBpm } from "./djGridStore";

const { changed, total } = refreshMedianBpm();
console.log(`tempo corrected on ${changed} of ${total} grids`);
