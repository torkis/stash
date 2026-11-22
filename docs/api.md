# HTTP API

Every endpoint except login requires a session cookie or an API token
(`Authorization: Bearer <token>`; read-only tokens may only GET); results are
filtered by the user's visibility. Errors are
`{ error: { code, message, params }, fieldErrors? }`, the message in the
request's language.

| | |
|---|---|
| `POST /api/auth/login` · `logout` · `password` · `GET /api/auth/me` | session |
| `GET /api/types` · `GET /api/config` | item types (labels in the request language); public URL and currency |
| `PATCH /api/auth/me` `{locale}` | preferred language (`hu`, `en`, or `null` = browser) |
| `GET /api/locations` · `GET/PATCH/DELETE /api/locations/:id` · `POST /api/locations` | locations (writes: admin) |
| `PUT /api/locations/:id/access` `{userIds}` | who can see it (admin) |
| `GET /api/items?q=&type=&low=1` | search, filter, low stock |
| `POST /api/items` · `GET/PATCH/DELETE /api/items/:id` | items |
| `POST /api/items/:id/stock` `{delta}` or `{set}`, optional `note`, `event` | stock change / stocktake |
| `POST /api/items/:id/move` `{locationId}` | move |
| `POST /api/items/move` `{itemIds, locationId}` | move several items at once (all or none) |
| `PUT /api/items/:id/lots` `{lots: [{expires, quantity}]}` | correct the expiry dates of an item (types with `expiry`); `expires` (YYYY-MM-DD) is also accepted by `POST /api/items` and the stock change |
| `GET /api/expiring?all=1&locationId=` | lots that are expired or expire soon (`all`: every dated lot) |
| `GET /api/items/:id/movements` · `/api/locations/:id/movements` (`subtree`, `reason`, `since`, `limit`, `offset`) | history |
| `GET /api/overview` | home page: counts, low stock, recent movements and events |
| `GET/POST /api/shopping` · `PATCH/DELETE /api/shopping/:id` · `POST /api/shopping/clear-done` · `GET /api/export/shopping.csv` | shopping list (entries + low-stock items) |
| `POST /api/locations/:id/stocktake` `{counts: [{itemId, quantity}]}` | stocktake of a location: differences as one event |
| `GET/POST /api/events` · `GET/PATCH/DELETE /api/events/:id` | events (rename/delete: creator or admin) |
| `POST /api/events/:id/revert` | gives back all stock changes of an event in a new event (once; creator or admin) |
| `GET /api/export/items.csv?q=&type=&low=` · `GET /api/export/locations.csv` | CSV export |
| `POST /api/import/items` · `/api/import/locations` `{csv, dryRun, createLocations, event}` | CSV import (`dryRun: true` = preview) |
| `GET/POST /api/users` · `PATCH/DELETE /api/users/:id` | accounts (admin) |
| `GET/POST /api/tokens` · `DELETE /api/tokens/:id` | the user's API tokens (browser session only) |
| `POST /api/bom/analyze` `{text}` · `/api/bom/plan` `{name, boards, lines}` · `/api/bom/commit` `{planId}` | BOM import |
| `POST /api/mcp` | MCP endpoint (Streamable HTTP, stateless) |

## MCP tools

`/api/mcp` serves these tools to an AI assistant (the server's instructions
describe the BOM and purchase workflows):

| | |
|---|---|
| `search_items`, `get_item`, `list_locations`, `list_types` | look up stock, places (with the types they hold) and the catalog |
| `create_item`, `update_item`, `move_item`, `stock_change` | record purchases, fix fields, move, take or add stock |
| `list_events`, `get_event`, `revert_event` | events and undoing them |
| `bom_build` (or `bom_analyze` + `bom_plan`), `bom_commit` | BOM import: match, plan for N boards, book |
| `shopping_list`, `shopping_add` | the shopping list |
| `expiring_items` | expired and soon-to-expire lots |
