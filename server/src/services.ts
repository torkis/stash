// Wires the domain modules together. Everything request handlers and the CLI
// need is reachable from one Services object.

import type { Db } from './db/database.ts';
import type { Catalog } from './catalog/catalog.ts';
import { createItems } from './domain/items.ts';
import { createLocations, type LocationInput, type Locations } from './domain/locations.ts';
import { createStock } from './domain/stock.ts';
import type { Actor } from '@stash/shared/model';
import { createTransfer } from './transfer/transfer.ts';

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

  const transfer = createTransfer(db, catalog, { items, locations, stock, updateLocation });
  return { db, catalog, items, locations, stock, transfer, updateLocation };
}
