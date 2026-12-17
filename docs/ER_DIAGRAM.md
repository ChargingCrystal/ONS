# Entity-relationship diagram

This diagram covers every table created by the Ons migrations `001`–`014`. The Supabase-managed entities show only the columns the migrations reference. [Migration files](../supabase/migrations/)

```mermaid
erDiagram
    direction TB

    SPACES["public.spaces"] {
        uuid id PK
        text invite UK "nullable"
        boolean deletion_pending
    }
    MEMBERS["public.members"] {
        uuid user_id PK, FK
        uuid space_id FK
        smallint slot "1 or 2"
    }
    PROFILES["public.profiles"] {
        uuid user_id PK, FK
        text display_name
    }
    DATES["public.dates"] {
        uuid id PK
        uuid space_id FK
        text title
        text category "checked category key"
        text status "planned or done"
        timestamptz meeting_at "nullable"
        timestamptz created_at
    }
    LOCATIONS["public.locations"] {
        uuid user_id PK, FK
        uuid space_id FK
        float8 lat "double precision, rounded to two decimals"
        float8 lon "double precision, rounded to two decimals"
    }
    PHOTOS["public.photos"] {
        uuid id PK
        uuid space_id FK
        text path UK
        text mime
        integer size
        uuid uploaded_by FK "nullable"
        timestamptz created_at
    }
    UPLOADS["public.photo_upload_reservations"] {
        uuid id PK
        uuid space_id FK
        uuid uploaded_by FK "nullable"
        text mime
        integer size
        timestamptz sign_before
        timestamptz hold_until
        boolean closed
        boolean cancelled
    }
    REACTIONS["public.photo_reactions"] {
        uuid photo_id PK, FK
        uuid user_id PK, FK
        uuid space_id FK "part of both foreign keys"
        text reaction
    }
    CACHE["ons_external.cache"] {
        uuid user_id PK, FK
        text provider PK
        text key PK
        jsonb data
        timestamptz created_at
        timestamptz expires_at
    }
    GATE["ons_external.geocode_gate"] {
        boolean singleton PK "always true"
        uuid leased_by FK "nullable"
        uuid lease_token "nullable"
        timestamptz blocked_until
    }

    USERS["auth.users"] {
        uuid id PK
    }
    BUCKETS["storage.buckets"] {
        text id
        text name
        boolean public
        bigint file_size_limit
        text[] allowed_mime_types
    }
    OBJECTS["storage.objects"] {
        text bucket_id
        text name
        jsonb metadata
        text owner_id
        timestamptz created_at
    }
    MESSAGES["realtime.messages"] {
        text topic
        text extension
    }

    USERS ||--o| MEMBERS : "has membership"
    USERS ||--o| PROFILES : "has profile"
    SPACES ||..o{ MEMBERS : "has up to two"
    SPACES ||..o{ DATES : "contains"
    SPACES ||..o{ LOCATIONS : "contains"
    MEMBERS ||--o| LOCATIONS : "saves"
    SPACES ||..o{ PHOTOS : "shares"
    SPACES ||..o{ UPLOADS : "reserves"
    USERS |o..o{ PHOTOS : "uploaded"
    USERS |o..o{ UPLOADS : "requested"
    PHOTOS ||--o{ REACTIONS : "receives"
    MEMBERS ||--o{ REACTIONS : "sets"
    USERS ||--o{ CACHE : "owns cached entries"
    USERS |o..o| GATE : "holds global lease"

    BUCKETS ||..o{ OBJECTS : "contains gallery objects"
    SPACES |o..o{ OBJECTS : "prefixes gallery path"
    PHOTOS |o..o| OBJECTS : "matches gallery path"
    UPLOADS |o..o| OBJECTS : "matches reserved path"
    UPLOADS |o..o| PHOTOS : "shares ID on confirmation"
    USERS |o..o{ MESSAGES : "receives private topic"
```

## Keys and links

`PK`, `FK`, and `UK` mark primary, foreign, and unique keys. The grouped columns below form single constraints.

| Table | Composite keys |
| --- | --- |
| `public.members` | Unique `(space_id, slot)` and unique `(user_id, space_id)` |
| `public.photos` | Unique `(id, space_id)` |
| `public.photo_reactions` | Primary key `(photo_id, user_id)`. Foreign key `(photo_id, space_id)` references `public.photos (id, space_id)`. Foreign key `(user_id, space_id)` references `public.members (user_id, space_id)`. |
| `ons_external.cache` | Primary key `(user_id, provider, key)` |

The gallery object path is `<space_id>/<uuid>` in the private `gallery` bucket. Upload and confirmation functions match that path to the reservation and photo. Realtime policies match topics of the form `ons:user:<user_id>` to the authenticated user. The path, shared ID, and topic links in the diagram represent these logical matches.

## Space, uploads, and access

A Space is a shared area for up to two members. Each Auth user can occupy one membership and each Space has two unique slots. A Space contains its dates, photo metadata, upload reservations, and saved locations. Each member can save one location and set one reaction per photo. The reaction's two composite foreign keys require its photo and member to belong to the same Space. Profiles are attached to Auth users.

`sign_before` is the deadline to issue an upload URL and `hold_until` is the deadline to account for URLs that could still complete. `closed` ends signing, and cancellation sets both `closed` and `cancelled`. During deletion, `spaces.deletion_pending` records the state. The API derives `retryAt` from the latest unexpired `hold_until`; final deletion waits for those holds and removal of the gallery objects.

Row-level security scopes shared rows to the caller's Space. Members can change their own location and reactions. Profile policies allow reading one's own profile and the current partner's profile, with writes limited to the owner. Gallery Storage policies check the Space prefix. Issuing a signed upload URL requires an open reservation within its signing window. The private external-data tables are accessed through authenticated database functions. The cache is scoped to its caller, and the geocoding gate has one row for the app-wide lease.
