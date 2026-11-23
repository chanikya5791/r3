# ShopLite Catalog API (r3)

Products and stock for ShopLite, stored in **MongoDB**. It also serves two read models that the jobs worker (r4)
writes to the same database: the **order activity timeline** and the **daily report**. Part of the ShopLite test
app; see the [infra repo (r5)](../r5) for the whole system.

## Endpoints

Full contract: [`openapi.yaml`](openapi.yaml). Writes need an admin JWT from the Users API (r6).

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/health` | none | `{checks: {mongodb}}` |
| GET | `/products` | none | `page`, `limit` (max 100), `category`, `q` (searches name, description and SKU; case-insensitive and literal), `inStock=true\|false`, `sort=name\|price_asc\|price_desc\|newest` |
| GET | `/products/:id` | none | 404 for unknown or malformed ids |
| GET | `/products/:id/stock` | none | `{productId, sku, stock, inStock}` |
| POST | `/products` | admin | `{sku, name, description?, category, priceCents, stock}`. SKU is upper-cased and unique (409); category is lower-cased; prices are integer cents. |
| PATCH | `/products/:id` | admin | Any of `name, description, category, priceCents, stock`. The SKU cannot change. |
| DELETE | `/products/:id` | admin | 204 |
| GET | `/categories` | none | `{items: [{category, count}]}` |
| GET | `/activity?orderId=&type=&limit=` | any user | Customers see only their own orders' activity. With `orderId` the list is oldest-first. |
| GET | `/reports/daily?date=YYYY-MM-DD` | admin | Summary built by the jobs worker; 404 until it has run for that day |

Errors look like `{"error": {"code", "message", "details?"}}`.

## Collections (database `catalog`)

| Collection | Written by | Read by |
|---|---|---|
| `products` | this API (stock also by the jobs worker) | this API, the Orders API (over HTTP) |
| `activity` | jobs worker | `GET /activity` |
| `daily_summary` | jobs worker | `GET /reports/daily` |

## Run

```bash
cp .env.example .env
npm ci
npm run dev
```

| Variable | Default |
|---|---|
| `PORT` | `3003` |
| `MONGO_URL` | `mongodb://localhost:27017` |
| `MONGO_DB` | `catalog` |
| `JWT_SECRET` | `dev-secret-change-me` (must match r6) |

## Tests

```bash
npm run test:unit          # schemas, id parsing, mapping
npm run test:integration   # real MongoDB via Testcontainers (needs Docker)
```

The integration tests check every response against `openapi.yaml` and cover CRUD, auth, SKU conflicts,
filtering, sorting, paging, the activity access rules and reports.
