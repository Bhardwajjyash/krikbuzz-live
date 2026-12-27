# How a delivery reaches a fan

The service owns one continuous simulated T20 fixture called `demo`. The sequence number names a delivery throughout the lifetime of the database. The game number separates repeated fixtures. At the end of a chase the next tick starts a new game without rewinding the sequence.

```mermaid
flowchart TD
    UI[Phone or desktop] -->|HTTPS| API[Express routes]
    UI <-->|WebSocket /ws| Hub[Primary socket hub]
    Clock[Simulator or admin] --> Reducer[Cricket state transition]
    Reducer --> TX[SQLite transaction]
    API --> TX
    TX --> DB[(SQLite on persistent volume)]
    TX -->|After commit| Hub
    Hub -->|Publish when configured| Redis[(Redis pub/sub)]
    Redis --> Edge[Second socket hub]
    Edge <-->|Live and replay| Fan[Another fan]
    Edge -->|Bounded replay pages and HTTP| API
    DB -->|Ordered replay| Hub
    TX -->|After broadcast| AI[Model worker or Groq]
    AI -->|Validated text and highlights| DB
    AI -->|Commentary by sequence| Hub
    TX -->|Wickets only| Push[Web Push service]
    Push --> SW[Browser service worker]
```

## One write, one sequence

[cricket.js](server/cricket.js) derives the next state from the previous one. It handles strike changes, five rotating bowlers, wickets, extras, the free hit after a no-ball, the 120-legal-ball limit, ten wickets and an early chase. In the simplified simulator every wicket is bowled and a no-ball has one extra and no bat runs. A wide during a free hit leaves that free hit in force.

Overs are a display string. For 75 legal balls the display is `12.3`, and the denominator for run rate is 75. At 100 runs the rate is `6 × 100 / 75 = 8.00`. A wide makes it 101, retains `12.3` and advances the delivery sequence.

[store.js](server/store.js) commits the delivery, materialised scorecard and pick settlement in a single `BEGIN IMMEDIATE` transaction. The process assigns the new in-memory state after commit. A failed transaction leaves the old sequence available. A crash after commit can interrupt the broadcast. Reconnecting clients can still recover the delivery from SQLite.

| Relation | Key | Contents |
| --- | --- | --- |
| `settings` | `key` | Current state, previous match recap and generated VAPID keys. The database is private |
| `balls` | `seq` | Game, innings, over, position, batter index, event, aggregate score, legal count, over runs, end flag, timestamp, line reference |
| `lines` | `id` | Deduplicated commentary text. Replay joins this table by ID |
| `users` | `id`, unique email | Display name, salted password hash, role |
| `sessions` | `digest` | User and expiry. Only a digest of the bearer token is stored |
| `picks` | `game, innings, over, userId` | One bucket per fan per over. Null points mean pending, zero means settled |
| `chat` | `id` | User, text and time. An index supports the rolling ten-second window |
| `summaries` | `game, innings` | Headline, three stored highlights and source |
| `subscriptions` | `endpoint` | Browser Web Push subscription and public client keys |

A new empty database starts with a fixed first-innings history for a populated screen. The same scoring reducer writes those deliveries. Subsequent ticks use random event draws every 2.4 seconds by default. A normal restart resumes the existing state. Actual downtime pauses play. The application never manufactures missed deliveries for time when the server was stopped.

## Reconnect without a race

[hub.js](server/hub.js) registers a new socket with a pending queue before reading the latest committed sequence. Suppose the last accepted ball was 120 and the database head is 124.

1. Replay 121 through 124 in ascending sequence, reading at most 256 rows per page. A replay yields between pages. The upper bound stays at 124.
2. If 125 and 126 appear during replay, the queue holds them. Once 124 has been sent, drain the queue. Suppress a delivery if its number is already at or below the cursor.
3. Continue live. A sequence jump closes the socket so the browser reconnects from its last contiguous number. Commentary and rankings never advance that number.

The HTTP replay query uses the same exclusive lower bound. Sockets with excessive pending data are disconnected. Pings detect half-open connections. The browser reconnects with backoff and rechecks the full card after replay. It stores a recent snapshot for offline scorecard use. A cold page with a saved snapshot older than an hour starts from a fresh HTTP snapshot when online, avoiding a huge replay on a new visit.

## Predictions and chat

Overs are one-based in prediction calls. `nextPick` uses the count of overs that have started, including an over whose only delivery was a wide. The first attempted ball locks its over. Before the next innings or fixture the open pick points at over 1 of that next innings or game. Clients can echo the optional game number to reject stale picks.

The single writer performs the eligibility check and insert in one synchronous turn. The compound primary key handles simultaneous duplicate requests. The final delivery of an over resolves every pick for that over, including extras. A shortened final over is settled for its actual total. Picks for unplayed overs of the ended innings are voided. Bucket indices differ by zero, one or two, yielding 10, 3 or 0 points. The live leaderboard breaks ties by exact picks, then user ID.

Chat checks the stored count since `now - 10000` plus in-flight moderation requests per fan. A burst of six cannot pass while five calls are pending. A rejected message never enters the chat table or socket stream. Moderation combines common abuse patterns with hosted classification or a local tone prediction and a directed-language check. It can miss context and multilingual slang. When both models are unavailable the local rules remain in force.

## Keeping the model out of the score

[analyst.js](server/analyst.js) restricts the model's output space. [inference.js](server/inference.js) ranks answer choices with FLAN-T5's next-token scores. Weights are downloaded at image build time from a pinned revision and verified. A worker has a bounded queue and a timeout. Inference and push delivery both happen outside the ball transaction.

- Every ball immediately carries a deterministic line. The worker selects one of four lines formed from that delivery. The chosen line is saved and sent as a `commentary` event referencing the same `seq`. The hosted path caches a model-ranked rotation by event, phase and over-end flag to limit API usage.
- A question is matched to supported cricket terms and the active scorecard. The server computes facts such as the tied leading batters, extras, wickets and required rate. The model chooses a rendering of the stored fact or checks its relevance. It cannot write SQL or send free-form numbers to the client. A question outside the supported vocabulary is refused. Answers include the sequence of the snapshot used.
- At innings end, the model chooses three distinct highlights from the computed batting, bowling, over, boundary and extras facts. A deterministic set of three is available during outages.

The main limitation is coverage. Unusual phrasing can be refused and moderation can be wrong. A next step is a labelled set of cricket questions and chat examples in Indian languages, with separate accuracy and false-positive measurements.

## What happens at 100,000 fans

The public deployment is one writer and one socket hub. The two-hub Docker Compose setup demonstrates horizontal fan-out. Only the primary owns SQLite, the clock and prediction writes. One Redis subscription on the edge serves its local sockets. A broken Redis subscription drops edge connections so clients can replay on recovery. Redis pub/sub has no durable history.

The likely first limit is fan-out on a busy socket process. As an illustration, a 1 KB message to 100,000 sockets is roughly 100 MB per delivery before TLS or retries. At a 2.4 second interval that is about 42 MB/s. Full scorecard updates, chat and slow mobile receivers increase the load. A reconnect storm also competes for SQLite reads and event-loop time.

Scale by measuring event-loop lag, outbound bytes, buffered bytes per connection, p99 commit-to-client time and replay backlog. Place regional hubs behind a WebSocket-aware load balancer. Send compact deltas, cache snapshots and recent sequence ranges, coalesce rankings and bound per-client queues. Add exponential backoff with jitter. Move history to partitioned PostgreSQL with a unique match sequence and transactional outbox for durable publication. Retain a single elected scorer per match. Use an atomic shared rate limiter, a separate notification queue and isolated inference workers.

The current 50-socket measurement exercises correctness at demo scale. A 100,000-fan deployment would need regional load tests, capacity planning, retention policies and failover tests.
