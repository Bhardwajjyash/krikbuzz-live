# Krikbuzz Live

[Open the match](https://krikbuzz-live-production-86a10a2e.up.railway.app) · [API health](https://krikbuzz-live-production-86a10a2e.up.railway.app/api/health) · [Architecture](ARCHITECTURE.md) · [Test runs](https://github.com/Bhardwajjyash/krikbuzz-live/actions)

A simulated India–Australia T20 runs even when nobody has the page open. Each delivery gets a permanent sequence number. A fan can leave during a chase, reconnect from the last number they received and get the missing deliveries in order.

The browser uses ES modules and native WebSockets. Node 24 serves the web client, Express API and `ws` hub from the same origin. SQLite stores the scorebook. A worker runs quantized FLAN-T5 on CPU. Groq is optional.

![Match centre during a live fan-out test](docs/match-centre.png)

The counter in this capture includes the 50 test clients. [Phone layout](docs/phone.png) · [Mobile scorecard](docs/scorecard.png)

## Try it in two tabs

1. Visit the [demo](https://krikbuzz-live-production-86a10a2e.up.railway.app) in a normal window and a private window. Both should follow the same score. The teams and fixture are simulated.
2. In one window choose **Sign in → Create an account**. A new email and a password of at least eight characters are enough. No email is sent. Choose a run range and lock the pick. Check **Leaderboard** after the selected over ends.
3. Send a chat message. The other window receives it without a refresh. Ask **Who is the top scorer?** and compare the reply with the batting table. Then try **Who will win tomorrow?**
4. Visit **Scorecard**. After the first online load, toggle the browser offline and reload. Look for the saved score and last update time. Restore the network and watch the live state return.

## Local setup

Use Node.js 24.14 or newer in the 24.x series. The built-in SQLite module can print an experimental warning. No database daemon or paid AI account is required.

```sh
git clone https://github.com/Bhardwajjyash/krikbuzz-live.git
cd krikbuzz-live
npm ci --ignore-scripts
node -e "require('node:fs').copyFileSync('.env.example','.env',1)"
npm run model
npm start
```

Open [localhost:3000](http://localhost:3000). On Windows PowerShell, use `npm.cmd` if script execution is disabled. The copy command creates `.env` from [.env.example](.env.example) and refuses to overwrite an existing file. The optional model download verifies roughly 98 MB of files against pinned SHA-256 hashes. The example enables `MODEL_DIR=models`. The Docker build sets it automatically. Without weights or a provider key the score, rules, factual replies and immediate commentary still work.

## Test logins

The public app accepts new fan signups. No shared password or public administrator exists. Use `npm run practice` to create a disposable local match at [127.0.0.1:3100](http://127.0.0.1:3100). The terminal prints fresh passwords for `fan@example.test` and `admin@example.test`. Use either with the normal login form or API. This mode uses a separate in-memory database and binds only to loopback. Stop the process to discard it.

For a persistent admin, set `ADMIN_EMAIL` to an unused address and `ADMIN_PASSWORD` to a unique 16–128 character password in the server environment before starting. Signup ignores any supplied role. The bootstrap refuses to promote an existing fan. Removing the variables does not delete the stored account.

| Setting | Purpose |
| --- | --- |
| `PORT`, `HOST` | Default listener on port 3000, all interfaces |
| `DB_PATH` | Optional SQLite filename. Defaults to `data/krikbuzz.sqlite` or the Railway volume mount plus `/krikbuzz.sqlite` |
| `BALL_MS` | Default 2400, clamped to 1000–2700 milliseconds |
| `MODEL_DIR` | Root containing `Xenova/flan-t5-small`. The image uses `/app/models` |
| `GROQ_API_KEY` | Optional hosted AI. Enter only on the server |
| `LLM_API_KEY`, `LLM_URL`, `LLM_MODEL` | Optional alternative OpenAI-compatible endpoint. Default model on Groq is `openai/gpt-oss-20b` |
| `REDIS_URL` | Enables publishing on the primary and subscribing on an edge |
| `PRIMARY_URL` | Only for an edge process. Points to the primary's HTTP origin |
| `VAPID_SUBJECT` | Public operator URL or mailto contact. A VAPID key pair is generated once per database |
| `TRUST_PROXY` | Set to 1 only behind one trusted HTTP proxy. Railway is detected automatically |

## Contract

The only match ID is `demo`. Send JSON bodies with `Content-Type: application/json`. For protected routes pass `Authorization: Bearer <token>`. A new game increments `game` while `seq` continues increasing. Overs and innings start at 1 in API requests. On the scoreboard `12.3` means 12 completed overs and 3 legal balls.

| Method and path | Access | Request or result |
| --- | --- | --- |
| `GET /api/health` | Anyone | `{"status":"ok"}` |
| `POST /api/auth/signup` | Anyone | `{email,password,name}` returns `{token,user}` |
| `POST /api/auth/login` | Anyone | `{email,password}` returns `{token,user}` |
| `POST /api/auth/logout` | Signed in | Revokes this bearer session |
| `GET /api/matches` | Anyone | `{matches:[…]}` including `seq` and `nextPrediction` |
| `GET /api/matches/demo` | Anyone | Current cards, recent balls, chat, previous highlights and leaderboard |
| `GET /api/matches/demo/balls?since=12` | Anyone | `{balls:[…]}` in ascending order starting at 13. Optional `through` and `limit` |
| `WS /ws?matchId=demo&since=12` | Anyone | Replay then live `{"type":"ball","seq":13,…}`. Omit `since` to start live |
| `POST /api/matches/demo/predictions` | Signed in | `{innings,over,bucket}`. Copy `nextPrediction` and add `bucket` as `0-5`, `6-10` or `11+`. Optional `game` rejects stale picks |
| `GET /api/matches/demo/predictions` | Signed in | Twelve latest picks and points |
| `GET /api/matches/demo/leaderboard` | Anyone | `{leaderboard:[…]}`, top 100 fans across continuous demo games |
| `GET /api/matches/demo/chat` | Anyone | Latest 60 messages |
| `POST /api/matches/demo/chat` | Signed in | `{text}`, up to 280 characters. Blocked messages return 422. Sixth message in 10 seconds returns 429 |
| `POST /api/matches/demo/ask` | Anyone | `{question}` returns `{answer,seq,source}` |
| `GET /api/matches/demo/summaries` | Anyone | Latest four completed innings, three highlights each |
| `POST /api/matches/demo/simulate` | Admin | Append one delivery immediately. Normal simulation stays running |

`ball` is the only WebSocket event that advances the cursor. `commentary` references a prior sequence. Other event types include `chat`, `leaderboard` and `summary`. The web client opts into `state` and `ready` with `view=1`. `since=0` intentionally returns all history and can be large on a long-running service. For a fresh page, bootstrap from the snapshot and use its `seq`.

## Verification

```sh
npm test
npm run check:live -- https://krikbuzz-live-production-86a10a2e.up.railway.app
```

The first command runs unit, HTTP, persistence and socket tests. The Redis test needs `TEST_REDIS_URL` pointing at a disposable Redis instance. The actual model test needs the downloaded files. CI sets up both. The push test constructs an encrypted Web Push request with a fake recipient and intercepts transmission.

The second command opens 50 real WebSockets to this application, checks five new sequence numbers per connection, disconnects one client and checks three missed deliveries plus a live one against REST. It probes `/api/time` before and after sampling because comparing two machines' wall clocks directly can give misleading results. The check fails if the worst estimate plus its clock uncertainty reaches one second. Run this only against a deployment you operate.

A public run on 27 December 2026 with FLAN-T5 active, starting at sequence 557, observed 250/250 deliveries, a 208 ms estimated p95, 209 ms worst estimate, 138 ms of clock uncertainty and a 32 ms maximum spread across clients. Replay passed. The conservative upper estimate computed before rounding was 346 ms. This sample covers one network location. Latency will vary by region.

## Feature status

| Area | Implementation | Boundary |
| --- | --- | --- |
| Auth and roles | Salted scrypt, seven-day opaque sessions, revocation, server-side role checks | No email verification or password recovery |
| Score and replay | Single writer, WAL, contiguous sequence, batters, bowling, extras, chart and chase | Synthetic T20. Wickets are bowled. Wides and no-balls add one extra. No DLS, byes or super over |
| Picks and chat | Unique picks, over locks, 10/3/0 scoring, live ranking, sliding window and moderation | Points accumulate across games. Moderation can misclassify slang |
| AI | Constrained commentary, grounded questions, tone classification and three highlights | Deliberately narrow question vocabulary. The first seeded history and outage lines use deterministic wording |
| Scale | Two WebSocket processes with Redis and one score writer, checked by CI | Public demo uses one process and a persistent volume |
| Offline, voice and alerts | Cached shell and scorecard, speech recognition, opt-in Web Push on wickets | Voice needs browser support and microphone permission. Push needs HTTPS, a supported push service and user permission. Physical handset delivery is unverified |

## Deployment

Build with `docker build -t krikbuzz-live .` and run `docker run --rm -p 3000:3000 -v krikbuzz-data:/data -e DB_PATH=/data/match.sqlite krikbuzz-live`. For a local two-hub demonstration, `docker compose up --build` exposes ports 3000 and 3001. Open a client on each. The second process proxies HTTP to the writer and receives live events over Redis.

The public service uses the repository Dockerfile and [Railway configuration](railway.json). Keep one primary replica, a [volume](https://docs.railway.com/volumes) at `/data`, the generated public domain and health path `/api/health`. Leave `DB_PATH` unset on Railway so it uses the mounted directory. After a push check that the deployment commit matches GitHub. Use **Deploy Latest Commit** if automatic builds are unavailable. Watch the [plan and sleep policy](https://docs.railway.com/pricing/free-plan), volume utilisation and credit balance for continuous service.

## AI usage log

| Use | What the tool did | How the result is checked |
| --- | --- | --- |
| Development, 27 Dec 2026 | OpenAI Codex assisted with architecture, implementation, test creation, deployment, browser checks and documentation | The repository contains the executable tests and deployment configuration. Commit history records implementation milestones |
| Stadium backdrop | OpenAI image generation created a fictional night ground. The image was compressed to WebP | The score, players, flags and controls are separate DOM elements |
| Live inference | [FLAN-T5 Small](https://huggingface.co/Xenova/flan-t5-small) runs in a worker. Optional Groq uses an OpenAI-compatible endpoint | The model ranks allowed text, evaluates chat tone or validates a question. Only server-owned facts can reach the score or answer |
| Outages | Immediate event text and fact templates remain available. Rules block common insults | Model-origin labels are only assigned after a usable response |

With hosted AI configured, question text and a candidate answer, chat text, and non-sensitive cricket facts can reach the provider. Passwords, tokens and emails are never included in model requests. The local worker does not need network access during inference.

The interface uses Inter from Fontsource, Lucide icons and flag-icons. The generated stadium and hand-coded vector mark are served locally. See [ARCHITECTURE.md](ARCHITECTURE.md) for the data model, replay proof, failure modes and scaling plan.
