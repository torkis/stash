// Wires the domain modules together. Everything request handlers and the CLI
// need is reachable from one Services object.

import type { Db } from './db/database.ts';
import type { Catalog } from './catalog/catalog.ts';
import { createItems } from './domain/items.ts';
import { createLocations, type LocationInput, type Locations } from './domain/locations.ts';
import { createStock } from './domain/stock.ts';
import type { Actor, Overview } from '@stash/shared/model';
import { visibleFilter, visibleLocationIds } from './domain/access.ts';
import { createTransfer } from './transfer/transfer.ts';
import { createBom } from './bom/bom.ts';
import { createShopping } from './domain/shopping.ts';
import { loadBomConfig } from './bom/footprint.ts';
import { join } from 'node:path';

export type Services = ReturnType<typeof createServices>;

export function createServices(db: Db, catalog: Catalog) {
  // items and locations reference each other; the thunk breaks the cycle
  let locationsRef: Locations | null = null;
  const items = createItems(db, catalog, () => locationsRef!);
  const locations = createLocations(db, catalog, { itemsOf: items.itemsOf });
  locationsRef = locations;
  const stock = createStock(db, items);

  /** Location update that also re-renders item titles when the title format changed. */
  function updateLocation(user: Actor, id: number, input: LocationInput) {
    const { detail, titleFormatChanged } = locations.update(user, id, input);
    if (titleFormatChanged) items.refreshTitles('location_id = ?', [id]);
    return detail();
  }

  /** Counts, low stock and recent activity for the home page. */
  function overview(user: Actor): Overview {
    const visible = visibleLocationIds(db, user);
    const f = visibleFilter(visible, 'location_id');
    const totals = db
      .prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(quantity), 0) AS pieces FROM item WHERE ${f.sql}`)
      .get(...f.params) as {
      n: number;
      pieces: number;
    };
    const lf = visibleFilter(visible, 'id');
    const locationCount = (db.prepare(`SELECT COUNT(*) AS n FROM location WHERE ${lf.sql}`).get(...lf.params) as { n: number }).n;
    const low = items.search(user, { low: true, limit: 100000 });
    const expiring = items.expiring(user);
    return {
      items: totals.n,
      pieces: totals.pieces,
      locations: locationCount,
      low: low.length,
      events: (db.prepare('SELECT COUNT(*) AS n FROM stock_event').get() as { n: number }).n,
      lowItems: low.slice(0, 5),
      expiring: expiring.length,
      expiringLots: expiring.slice(0, 5),
      recentMovements: stock.movements(user, { limit: 8 }),
      recentEvents: stock.events(user, { limit: 3 }),
    };
  }

  // re-read on every analysis, so edits apply without a restart
  const shopping = createShopping(db, items);
  // bom.yaml of every pack (local first, so its patterns win); re-read for every BOM
  const bomFiles = [...catalog.packs].reverse().map((p) => join(p.dir, 'bom.yaml'));
  const bom = createBom(db, catalog, items, stock, () => loadBomConfig(bomFiles));

  const transfer = createTransfer(db, catalog, { items, locations, stock, updateLocation });
  return { db, catalog, items, locations, stock, transfer, bom, shopping, updateLocation, overview };
}
