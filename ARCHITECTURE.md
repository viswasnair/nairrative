Looking at the diff, I need to assess what's architecturally significant:

1. **`api/health.js`** — new endpoint added (new API surface)
2. **`api/lib/apiUtils.js`** — new `checkOrigin` function exported and used in `claude.js`; rate limit now fails closed instead of open (behavioral change worth noting)
3. **`api/claude.js`** — uses new `checkOrigin`; adds message validation
4. **`src/App.jsx`** — imports `ErrorBoundary`, `BookActionsContext`, `AnalysisContext`, `RecsContext`, `LibraryFiltersContext` — but looking at the current diagrams, these are already represented in the System Layers diagram (the contexts and ErrorBoundary are already there)

The `api/health.js` endpoint is a new external-facing API route, which is an architectural addition. The `checkOrigin` function is a new security utility added to `apiUtils.js`. These warrant updating the System Layers diagram to reflect the new health endpoint and the updated `apiUtils.js` exports.

The rate-limit behavior change (fails closed vs. open) is worth capturing in the sequence diagram comment/note area since it's a meaningful security policy change.

The `src/App.jsx` changes (contexts, ErrorBoundary) are already represented in the current diagrams.

```markdown
# Architecture

Three diagrams covering different levels of the system.

---

## 1. System Layers

The four runtime tiers and how they connect.

```mermaid
flowchart TD
    subgraph Browser["Browser — React SPA (Vite)"]
        direction TB
        App["App.jsx\n(shell · auth · nav · hook wiring)"]
        subgraph Components["Components"]
            OT["OverviewTab\n8 Recharts charts + KPI cards"]
            LT["LibraryTab\nVirtualized table\n↳ BookshelfTab (cover grid)\n↳ NewReleasesTab"]
            AT["AnalysisTab\n8 AI insight panels"]
            RT["RecsTab\n15 discovery lenses"]
            CT["ChatTab\nConversational assistant"]
            BM["BookModal\nAdd / edit + AI fill"]
            EB["ErrorBoundary\n(per tab)"]
        end
        subgraph Hooks["Hooks"]
            uAuth["useAuth"]
            uBooks["useBooks\n↳ useBookCRUD\n↳ useGenres\n↳ useBookAiFill"]
            uAn["useAnalysis"]
            uRecs["useRecs"]
            uChat["useChat"]
            uFilt["useLibraryFilters"]
        end
        BAC["BookActionsContext\n(save · delete · draft)"]
        AC["AnalysisContext\n(panels · prompts · loading)"]
        RC["RecsContext\n(lenses · series recap)"]
        LFC["LibraryFiltersContext\n(filters · filteredBooks · derived arrays)"]
        subgraph Lib["Lib / Adapters / Constants"]
            aiClient["aiClient.js\ncallAI · AI_MODELS"]
            dbLib["db.js\nall Supabase data calls"]
            authLib["auth.js\ngetSession · signIn · signOut"]
            bookSearchLib["bookSearch.js\nOpenLibrary covers"]
            enrichLib["bookEnrichment.js\nnew-book themes/mood via callAI"]
            cache["aiCache.js\n3-layer cache"]
            bookUtils["bookUtils.js\nnormalizeBook · buildBookContext · toRow"]
            prompts["analysisPrompts.js\nrecsPrompts.js"]
            theme["theme.js · config.js · seeds.js"]
            apiConf["api.js\nLLM_URL · claudeHeaders"]
        end
        LS[("localStorage\n(fast cache)")]
    end

    subgraph Vercel["Vercel Edge Function"]
        proxy["api/claude.js\nCORS · origin check · JWT verify\nrate limit · model allowlist\nprovider routing · message validation"]
        health["api/health.js\nliveness probe"]
        keepalive["api/keepalive.js\ndaily Vercel Cron\npings Redis + Supabase"]
        apiUtils["apiUtils.js\ncorsHeaders · checkOrigin · verifyJWT\ncheckRateLimit (fails closed)"]
        providers["providers.js\nAnthropic · OpenAI normalisation"]
        policy["requestPolicy.js\nbody allowlist · 256 KB cap\nweb_search ≤ 2"]
        proxy --> policy
        proxy --> apiUtils
        proxy --> providers
        health
        keepalive
    end

    subgraph SupabaseCloud["Supabase"]
        Auth["Auth\n(JWKS endpoint)"]
        subgraph DB["PostgreSQL (RLS on all tables)"]
            T1["books · book_authors · authors · genres"]
            T2["analysis_cache · recs_cache · panel_prompts"]
            T3["new_releases\n(populated by check-releases fn)"]
        end
    end

    subgraph External["External Services"]
        Anthropic["Anthropic API\nclaude-haiku / sonnet / opus"]
        Redis[("Upstash Redis\n30 req / 60 s per user")]
        OL["OpenLibrary\ncover search"]
    end

    App --> Components
    App --> Hooks
    App -->|"provides"| BAC
    BAC -->|"consumed by"| BM
    App -->|"provides"| AC
    AC -->|"consumed by"| AT
    App -->|"provides"| RC
    RC -->|"consumed by"| RT
    App -->|"provides"| LFC
    LFC -->|"consumed by"| LT
    Hooks --> Lib
    Lib --> LS
    aiClient -->|"POST /api/claude\nBearer token"| proxy
    dbLib -->|"Supabase JS client"| DB
    authLib -->|"Supabase JS client"| Auth
    bookSearchLib -->|"HTTPS"| OL
    proxy -->|"JWKS fetch"| Auth
    proxy -->|"rate-limit check"| Redis
    keepalive -->|"daily PING"| Redis
    keepalive -->|"daily 1-row query"| DB
    providers -->|"HTTPS"| Anthropic
```

---

## 2. Hook & Component Wiring

How `App.jsx` connects hooks to components.

```mermaid
flowchart LR
    App["App.jsx"]

    subgraph HookTree["Hooks (composed in App.jsx)"]
        uAuth["useAuth\nsession · login · logout"]
        uBooks["useBooks"]
        uGen["useGenres\ngenre list · addGenre · fuzzy UI"]
        uFill["useBookAiFill\nchat-fill · applyPending"]
        uAn["useAnalysis\n8 panels · panel prompts · cache"]
        uRecs["useRecs\n15 lenses · intent inputs · cache"]
        uChat["useChat\nmessages · sendChat"]
        uFilt["useLibraryFilters\n8 filter dims · filteredBooks"]
        uBooks -->|composes| uGen
        uBooks -->|composes| uFill
    end

    subgraph Tabs["Tab Components"]
        OT["OverviewTab"]
        LT["LibraryTab\n↳ BookshelfTab\n↳ NewReleasesTab"]
        AT["AnalysisTab"]
        RT["RecsTab"]
        CT["ChatTab"]
        BM["BookModal\n(via BookActionsContext)"]
    end

    BAC["BookActionsContext"]

    App --> uAuth
    App --> uBooks
    App --> uAn
    App --> uRecs
    App --> uChat
    App --> uFilt

    uAuth -->|"session"| App

    App -->|"books · openModal"| OT
    App -->|"filteredBooks · filters · setFilters"| LT
    App -->|"panels · regenerate · prompts"| AT
    App -->|"lenses · intentInputs · refresh"| RT
    App -->|"messages · sendChat · books"| CT
    App -->|"provides context"| BAC
    BAC -->|"save · delete · draft callbacks"| BM

    LT -->|"uses"| uFilt
```

---

## 3. AI Request & Cache Data Flow

What happens when a hook needs fresh AI output (e.g. recommendations).

```mermaid
sequenceDiagram
    participant C as Component
    participant H as Hook<br/>(useRecs / useAnalysis)
    participant LS as localStorage
    participant SB as Supabase<br/>(recs_cache / analysis_cache)
    participant Edge as /api/claude<br/>(Vercel Edge)
    participant JWKS as Supabase JWKS
    participant Redis as Upstash Redis
    participant AI as Anthropic API

    C->>H: trigger (tab open / refresh / lastAddedAt)
    H->>LS: loadCachedData (fingerprint check)
    alt cache hit & fingerprint matches
        LS-->>H: cached result
    else cache miss
        H->>SB: SELECT data WHERE user_id = ?
        alt Supabase cache hit
            SB-->>H: cached result
            H->>LS: sync to localStorage
        else full miss
            H->>Edge: POST /api/claude<br/>{ model, messages, system, max_tokens }<br/>Authorization: Bearer <token>
            Edge->>Edge: checkOrigin (validate request origin)
            Edge->>JWKS: verify JWT signature + algorithm family
            JWKS-->>Edge: claims (sub, exp)
            Edge->>Redis: INCR rl:{sub} (30 req / 60 s)
            Redis-->>Edge: count OK
            Edge->>AI: forward request (Anthropic format)
            AI-->>Edge: { content: [{ type, text }] }
            Edge-->>H: normalised response
            H->>LS: saveCachedData (fingerprint + result)
            H->>SB: UPSERT ON CONFLICT user_id
        end
    end
    H-->>C: panels / lenses state update
```

> **Fingerprint** — cache key derived from `books.map(b => "${b.id}|${b.title}|${b.year}|${b.genre}").join(",")`.
> Any add, edit, or delete changes the fingerprint and invalidates both caches.
>
> **Sequential pacing** — `useAnalysis` calls the edge function once per panel with an 8-second inter-request delay (`INTER_REQUEST_DELAY_MS`) to respect Anthropic rate limits.
>
> **Rate limit fail-closed** — if Upstash Redis is unreachable, `checkRateLimit` blocks the request rather than allowing it through.
>
> **Origin validation** — `checkOrigin` runs on every request to `api/claude.js`; mismatches are logged but do not independently block the response (CORS headers govern browser-level enforcement).
```