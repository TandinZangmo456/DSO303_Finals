# BorrowBox data model

Two PostgreSQL databases, matching the two deployable services:

| Database           | Owner                | Schema file                             |
|--------------------|----------------------|-----------------------------------------|
| `borrowbox`        | API (+ scheduler)    | `apps/api/prisma/schema.prisma`         |
| `borrowbox_notify` | Notification service | `apps/notifier/prisma/schema.prisma`    |

## Main database (`borrowbox`)

```mermaid
erDiagram
    users ||--o{ refresh_tokens : "has sessions"
    users ||--o{ auth_tokens : "verify / reset"
    users ||--o{ items : owns
    categories ||--o{ items : classifies
    pickup_locations ||--o{ items : "picked up at"
    items ||--o{ item_photos : has
    items ||--o{ loans : "is lent in"
    users ||--o{ loans : "borrows (borrower_id)"
    users ||--o{ loans : "lends (lender_id)"
    loans ||--o{ loan_status_changes : "audit trail"
    loans ||--o{ reviews : "max 2 (one per party)"
    users ||--o{ reviews : "writes / receives"
    loans ||--o| disputes : "at most one"
    disputes ||--o{ dispute_notes : has
    users ||--o{ admin_audit_log : "admin performs"
    outbox_events }o..o{ loans : "events about (no FK)"
```

| Module (owner) | Tables |
|---|---|
| auth | `refresh_tokens`, `auth_tokens` |
| users | `users` |
| items | `items`, `item_photos`, `categories`, `pickup_locations` |
| search | read-only view over `items` (no tables of its own) |
| loans | `loans`, `loan_status_changes`, `disputes`, `dispute_notes` (a dispute is part of the loan lifecycle) |
| reviews | `reviews` |
| admin | `admin_audit_log` (all other admin actions go through the owning module's service) |
| event bus adapter | `outbox_events` |
| HTTP rate limiter | `rate_limit_buckets` (shared counters, so limits hold across API instances) |

Foreign keys cross module boundaries because it is one database, which keeps
referential integrity. But **code** in one module never queries another module's
tables: it calls that module's service interface instead (for example, the loans
module asks `ItemsService.getBookableItem()`; it doesn't `SELECT` from `items`).

## Notification database (`borrowbox_notify`)

| Table | Purpose |
|---|---|
| `telegram_links` | user id → Telegram chat id |
| `used_link_tokens` | one-time link codes already redeemed |
| `processed_events` | event ids already handled (idempotency) |
| `notifications` | notification log and send queue (status, attempts, next retry) |
| `dead_letters` | messages that failed after all retries |
| `worker_state` | worker cursors (Telegram `getUpdates` offset) |

## Constraints that live in SQL (not expressible in Prisma)

Defined in `apps/api/prisma/migrations/<timestamp>_init/migration.sql`:

| Constraint | Rule |
|---|---|
| `loans_no_overlapping_bookings` | `EXCLUDE USING gist (item_id WITH =, daterange(start_date, end_date, '[]') WITH &&) WHERE status IN ('APPROVED','HANDED_OVER','OVERDUE','DISPUTED')` |
| `loans_dates_valid` | `end_date >= start_date` |
| `loans_not_self_borrow` | `borrower_id <> lender_id` |
| `items_max_loan_days_range` | `max_loan_days BETWEEN 1 AND 60` |
| `reviews_rating_range` | `rating BETWEEN 1 AND 5` |
| `reviews_not_self` | `reviewer_id <> reviewee_id` |

## Loan lifecycle

```
REQUESTED ──approve──▶ APPROVED ──both confirm handover──▶ HANDED_OVER ──both confirm return──▶ RETURNED ──lender OK / auto──▶ COMPLETED
    │                     │                                   │    ▲                              │
    ├─reject─▶ REJECTED   └─cancel─▶ CANCELLED                │    │                              └─report damage─▶ DISPUTED
    └─cancel─▶ CANCELLED                    scheduler (past end_date)                                                   │
                                                              ▼    │ both confirm return                               admin resolves
                                                           OVERDUE ┘──report─▶ DISPUTED ──────────────────────────────▶ COMPLETED
  HANDED_OVER ──report problem──▶ DISPUTED
```

States that hold an item's dates (covered by the exclusion constraint): **APPROVED, HANDED_OVER, OVERDUE, DISPUTED**.
