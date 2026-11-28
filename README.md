# GharSaathi Voice Studio

A multilingual voice booking agent for households in Bengaluru and Delhi NCR: home services (plumbing, electrical, AC service, cleaning), restaurant tables, and travel (cab, train, bus, flight). The customer studio and coordinator dashboard share a simulated workflow in one browser tab. The [backend](#backend) enforces the booking rules on the server and talks to Gemini Live. The Voice Studio's **Gemini Live** mode and the Operations dashboard use it when it is running. All partners are demo stand-ins: no real dispatch, reservation, payment or ticket happens.

## Run locally

Use Node.js 22.18 or newer. Run `npm ci` and `npm run dev`, then open the URL Vite prints. `/` is the animated overview, `#studio` the customer Voice Studio and `#operations` the coordinator dashboard. Fonts and graphics are bundled locally.

## Graphics and motion

The overview uses layered parallax (aurora, perspective grid, a WebGL orb and floating glass cards), a scroll-pinned five-step story, spotlight feature cards, count-up stats and a tilting dashboard preview. It is built with these MIT-licensed libraries:

- [Three.js](https://threejs.org): the noise-displaced shader orb with its particle ring, and the Voice Studio ribbon waveform (with a Canvas fallback).
- [Motion](https://motion.dev): scroll-linked parallax, pinned-story progress, entrance and value transitions.
- [Lenis](https://lenis.dev): smooth scrolling on the overview page only.

The header’s **Pause motion** control stops looping animation across all pages and is remembered in the browser. The system reduced-motion setting is also honored.

## The brief, answered

Below the language marquee, the overview answers the four questions the Build with Gemini brief asks every team, with a sticky index on desktop:

1. **Target user & setting:** households calling about a home repair, a restaurant table or a trip on a phone in a noisy home, plus the coordinator who approves and handles emergencies.
2. **Operational friction:** the manual call, form, phone-around and ledger steps, and the error each step causes that Saathi catches.
3. **Action execution path:** the actual tool chain from `classify_issue` to `confirm_booking`, the ledger write and `notify_customer`, with the branches for emergencies, duplicates, approvals and noisy lines.
4. **Commercial viability:** cost per booking, annual saving and payback from the same model as the Operations calculator, labelled as estimates.

A **One conversation** section then shows the three verticals and their approval rules, and says which partners are demo connectors.

## Review the UI

- **Gemini Live (real voice agent):** start the backend (see [Backend](#backend)), keep `npm run dev` running, open Voice Studio and choose **Gemini Live**. Then do either of these:
  - Tap **Call Saathi** and speak.
  - Click a Quick request, which starts the call and sends that sentence as your words.

  Saathi replies by voice, and the console shows live captions, each tool step and the response time. Confirm, Change slot and Cancel send your words into the call, so the server still checks every yes. Estimates over ₹3,000 wait in Operations. There, Approve asks once for the `GHARSAATHI_COORDINATOR_KEY` from `backend/.env`, and Saathi then tells the caller. Live sessions are numbered from GS-2001.
- **Operations with the backend:** while the backend is reachable, the dashboard shows “Live backend + demo data”, which merges backend sessions, bookings and WhatsApp notices with the in-tab demo data. Without the backend it falls back to “Simulated telemetry”.
- **Routine booking:** Start session plays a sample plumbing request. Review the provider, slot, area, and estimate, then confirm. Change slot builds a new draft. Confirmed bookings can be rescheduled or cancelled.
- **Restaurant and travel:** Quick requests include Restaurant table, Cab, Train and Flight in all five languages (bus works from typed or spoken requests). The booking card switches to the right fields: party size, route and passengers, restaurant or operator, table time, pickup or departure, and estimated bill, estimated fare or total fare. Saathi asks for a missing detail (“How many people is the table for?”), refuses routes the demo partners don’t run, and sends groups over 8 and ticket totals over ₹10,000 to the approval queue. The ledger shows each booking’s details.
- **Delhi NCR:** pick Connaught Place, Gurugram or Noida in the area menu (grouped by city). Every service works there with its own demo pros and restaurants. Cabs run between Delhi NCR places such as Saket, Karol Bagh, New Delhi Railway Station and IGI Airport, and the Cab, Train and Flight presets switch to Delhi trips. A cab never crosses cities: a Delhi caller asking for Whitefield is asked for a local place instead.
- **Coordinator approval:** Choose Tamil or Tanglish, then AC service. Open the handoff in Operations, approve or edit the estimate, and return to the session to confirm it as the customer.
- **Bookings ledger:** Every confirmed booking is written to the **Bookings ledger** in Operations, a mock database. Rescheduling and cancelling update the same record with a new version, and each change sends a simulated WhatsApp message that appears under **Customer notifications**. The timeline logs a `notify_customer` step for each one.
- **Impact and unit economics:** Operations shows two sides. **Measured in this demo** counts what your sessions actually did: bookings completed, share fully automated, human touches, languages, reply time, and issues caught (corrections, duplicates, noisy re-checks, emergencies). **At scale** is an estimate: call-centre versus Saathi cost per booking, annual saving, agent hours freed and payback, all driven by editable assumptions. The defaults are planning figures, not measurements, and the AI rate uses Gemini 3.8 Live list prices checked in Nov 2026 ($0.005/min audio in, $0.018/min out, at about ₹88 per US dollar). Check current pricing before quoting the numbers.
- **Free text:** Type instead accepts a short request. Try `I smell gas` for the safety handoff or `something broke` for a clarification. Recognition uses simple local rules, not an AI model.
- **Duplicate booking:** The sample booking GS-1041 is a confirmed cleaning visit. Request Cleaning again within two hours and Saathi asks whether it is the same issue: **Same issue** keeps GS-1041 without booking a second visit, **New issue** books a separate one.
- **Noisy line:** Turn on **Noisy line** (Simulated mode) before a request that mentions a time, such as the Hinglish plumbing sample. Saathi re-checks only the time before reading the booking back, and a yes it couldn’t hear clearly never confirms. In Browser mic and Gemini Live modes the header shows measured background noise, and each turn shows how clearly it was heard.
- **Captions and playback:** Expand Session transcript to view or download the conversation. The speaker control enables optional browser-generated read-back; voice availability depends on the device.
- **Browser mic:** Switch the console to **Browser mic** and tap to talk (Chrome, Edge or Safari). This mode uses the browser’s speech recognition with the local simulation, and it does not need the backend. Captions update as you speak. Each turn shows its detected language, spoken corrections such as “6 baje… nahi nahi, 5 baje”, and Saathi’s response time. During the read-back, say “haan” to confirm, a new time to change it, or “cancel”. Talking over Saathi stops the read-back and marks it interrupted; words that only echo Saathi are ignored. The browser’s speech recognition may send audio to the browser provider.
- **Demo state:** Data survives reloads in this tab. Workspace settings (GS) can reset it. Operations starts with two sample sessions; its timings and prices are illustrative, not measured service performance.

## Verification

`npm test` checks booking transitions and the localized presets. `npm run build` type-checks and creates the production bundle. For browser tests, run `npx playwright install chromium` once, then `npm run test:ui`. They exercise the overview, customer and coordinator flows and inspect rendered WebGL pixels on desktop and mobile. Screenshots are written to the ignored `test-results` directory.

Customer authentication and real partner integrations are still to come.

## Backend

`backend/` is a FastAPI service (Python 3.12 or newer, managed with [uv](https://docs.astral.sh/uv/)). It runs every agent tool on the server against SQLite, so the rules hold no matter what the model says:

- **Fixed order:** classify, duplicate check, providers, quote, draft, confirm. A tool called out of order is refused.
- **Confirmation tokens:** `propose_booking` issues a single-use token tied to the exact draft that was read back. It is rejected if the details changed, after 5 minutes, after one use, or for another session.
- **A spoken yes, checked by the server:** `confirm_booking` also requires the customer’s own latest transcribed answer after the read-back to be a clear yes. It must contain no negation and be heard with at least 60% clarity. Cancelling requires the customer to say cancel.
- **Human in the loop:** home-service estimates above ₹3,000, restaurant groups over 8 and ticket totals over ₹10,000 wait in an approval queue, emergencies are escalated and never booked, and a repeat request for the same service within two hours is caught.
- **Ledger and audit:** bookings are versioned on reschedule and cancel, each change adds a simulated WhatsApp notice, and every tool call, including refusals, is logged with its duration.

### Partners

[`app/partners.py`](backend/app/partners.py) holds one connector per vertical, all with the same small interface: required details, validation, matching, a quote, available slots, and a short description for the read-back. `HomeServices`, `Restaurants`, `Cabs` and `Tickets` (train, bus and flight) are demo stand-ins with fixed partners, prices and routes. Two regions are served: Bengaluru (Indiranagar, Koramangala, HSR Layout) and Delhi NCR (Connaught Place, Gurugram, Noida), each with its own home pros, restaurants and cab places; ticket routes start from Bengaluru or Delhi. Adding a city means adding its areas to `rules.REGIONS` and its partners here. Replacing one with a real reservation, cab or ticketing API changes only that class; the agent, the booking rules and the UI stay the same.

### Saathi's browser

For partners without an API, Saathi books on the partner's website itself, and you watch it happen in **Saathi's browser**, a live browser window in Voice Studio. It is driven by your voice. **Talk to Saathi** (or **Ask Saathi** with a typed task) always starts a Gemini Live call, from any voice mode. Ask for a table, cab or bus ("Malgudi Mess mein kal raat 8 baje 4 logon ka table book karo"). Saathi asks which partner to use and calls `book_on_website`. [`app/browser_agent.py`](backend/app/browser_agent.py) then opens the site and works through it with Gemini Computer Use (`gemini-3.5-flash-lite` first; change it with `GHARSAATHI_AGENT_MODELS`). The conversation goes both ways while it works:

- **It asks you.** When there is a real choice (which slot, bus or car type), the agent asks. Saathi puts the question to you on the call, and your spoken answer goes back to the agent (`tell_website`).
- **You steer it.** Say a new instruction at any time ("take the 9 PM one", "cheapest AC bus"). Saathi passes it on, and the agent follows it from its next step.
- **It tells you.** Saathi says in a few words what it is doing, at most every 20 seconds, and reads the filled-in booking back. It books only after your spoken yes.

These rules are enforced in code, not only in the prompt:

- **Your own sign-in:** the model is never allowed to type into phone, OTP or password fields. You type your number and OTP into the window. The server enters them and masks them in every screenshot. They never reach Gemini Computer Use or Gemini Live.
- **Approval before the final click:** a click on Confirm, Place order or Pay is refused until you approve a one-line summary, and one approval allows one click. On a call, `answer_website` is refused until the server's transcript holds your own clear yes, so Saathi can't approve for you.
- **Stays on the site:** navigation off the partner website is blocked.
- **Saved sign-in:** the sign-in is kept per browser (a random device id) so the next run skips the OTP; **Forget my sign-in** removes it.
- **Same ledger:** a website booking from a call lands in the bookings ledger with the partner's reference, plus a WhatsApp notice.

[`app/dineout.py`](backend/app/dineout.py) is **Saathi Dineout (demo)**, a stand-in restaurant website at `/partner/dineout/` with its own phone and OTP login. Its demo SMS is shown in the window.

**Real partners: Zomato, Swiggy Dineout, Uber, Ola and redBus.** In Voice Studio, press **Call Saathi** and describe the trip or table. Name the partner in the same request or choose it conversationally. No tile or second start button is required. The partner runs in one background tab in Studio's existing Chrome window. Studio stays active for the live view, voice questions, and approval. Stop, hang up, or close Studio to release the tab. **Take over and stop Saathi** instead detaches the agent and switches to that same tab for manual sign-in or payment.

Real partners require the **GharSaathi helper**, a small Chrome extension in [`extension/`](extension/). Version 1.2.1 can focus a visible restaurant search field even if a site's search button opens it without moving focus. Version 1.2.0 still connects, but lacks this recovery. To upgrade an unpacked helper, replace its files with the new download, click **Reload** for GharSaathi in `chrome://extensions`, then refresh Studio. The demo site needs no helper. One-time setup:
1. Download it from the link in Saathi's browser (`/api/helper.zip`) and unzip it.
2. In Chrome, open `chrome://extensions`, turn on Developer mode and choose **Load unpacked**.

After installing, reload Studio. For an existing unpacked install, replace the old folder contents, click **Reload** on that extension in `chrome://extensions`, and reload Studio. A deployment alone cannot update an unpacked extension. Studio will not use the older window-opening helper or fall back to a headed browser. Chrome still shows its debugging notice while the helper works. The server sends only fixed partner operations through the Studio page ([`app/helper.py`](backend/app/helper.py)); a partner can still refuse automation. `GHARSAATHI_AGENT_REAL_SITES=1` enables the separate developer-only headed path for direct agent testing, not for Voice Studio.

Automating a consumer website may break its terms of use. Use your own account, one booking at a time. `GHARSAATHI_AGENT_OWN_SITE` adds any other site for the local mode.

The agent tools are not exposed over HTTP. Only the Gemini Live bridge calls them, inside the server. The HTTP API offers read-only views (`/api/sessions`, `/api/bookings`, `/api/approvals`, `/api/events`) and coordinator decisions (`POST /api/approvals/{id}`), which need the `X-Coordinator-Key` header.

### Gemini Live bridge

`/api/live` is a WebSocket between the browser and Gemini Live (`gemini-3.8-live` by default). The browser sends a start message (`{"language", "area"}`), then 16 kHz 16-bit PCM microphone audio as binary frames, plus optional `{"type": "text"}`, `{"type": "end"}` (end of speech), `{"type": "noise", "level": 0–1}` and `{"type": "stop"}` messages. The server sends back:

- Saathi's voice as 24 kHz PCM binary frames.
- JSON events: `ready`, `caption` (live and final, for both speakers), `tool` (each tool call and its result), `latency` (from the end of the customer's speech to Saathi's first audio), `interrupted`, `turn_complete`, `session` and `error`.

Every tool Gemini calls runs on the booking desk, as a blocking call, so Gemini waits for the real result before speaking. The customer's transcribed words are saved before each tool runs, so the server can check the yes itself. The confirmation token never reaches the browser.

When a coordinator approves or declines an estimate, the bridge tells Gemini, which tells the customer. When the line is noisy, a spoken yes is not accepted. Everyday ways of saying no, such as "not now" or "rehne do", cancel a draft, but a confirmed booking can only be cancelled by explicitly saying cancel. Calls are limited to 14 minutes, only allowed origins can connect, and at most `GHARSAATHI_MAX_CALLS` calls can run at once (default 3).

The bridge was checked end to end with synthesized Indian-English speech streamed to real Gemini Live:

- A Hinglish geyser request with a spoken correction ("6 baje… nahi nahi, 5 baje") was booked for 5 PM after a spoken yes.
- In a separate English call, the customer said "No, not now" twice and nothing was booked.
- A Hinglish restaurant request ("aaj raat saade aath baje chaar logon ke liye table") and an English cab request (Indiranagar to Kempegowda Airport) were each booked after a spoken yes, with the right party size, route and price.

In those runs, first audio arrived 1.6–2.6 s after a request that needed five tool calls, and 0.4–0.6 s after a short answer.

```sh
cd backend
uv sync
uv run pytest
uv run uvicorn app.main:create_app --factory --port 8010 --env-file .env
```

Settings live in `backend/.env`, which git ignores; `backend/.env.example` is the template. Set `GEMINI_API_KEY` for Gemini Live voice (`GEMINI_LIVE_MODEL`, default `gemini-3.8-live`). For local website automation, the default `GHARSAATHI_AGENT_PROVIDER=developer` also uses that key. To use Vertex for **website decisions only**, set `GHARSAATHI_AGENT_PROVIDER=vertex`, `GHARSAATHI_VERTEX_PROJECT` and `GHARSAATHI_VERTEX_LOCATION=global`, and use Application Default Credentials. Do not set the SDK-wide `GOOGLE_GENAI_USE_VERTEXAI` for this split. A Vertex failure does not send the screenshot to the Developer API.

`GHARSAATHI_DB` selects the SQLite path (default `gharsaathi.db`); `GHARSAATHI_COORDINATOR_KEY` enables coordinator actions; `GHARSAATHI_ORIGINS` controls allowed browser origins. `GHARSAATHI_MAX_CALLS` caps simultaneous calls. Automated tests need no API key.

## Deploy

Live demo: **https://gharsaathi-705406130795.asia-south1.run.app**, on Cloud Run in `asia-south1` (Mumbai), project `twinops`. It runs as its own service next to `twinops-live`.

`deploy/cloudrun.sh` builds the [Dockerfile](Dockerfile) on Cloud Build and deploys it. A single container serves both the built website and the API, including the `/api/live` WebSocket.

- **Secrets:** the Gemini key and the coordinator key come from Secret Manager (`gharsaathi-gemini-key`, `gharsaathi-coordinator-key`). Only the runtime service account can read them, and `.env` files are never uploaded.
- **Limits:** at most one instance runs, because the SQLite ledger and the call limits live inside it. It scales to zero when idle, so the first call after a quiet period takes a few seconds longer. Calls are capped at 3 at a time and `CALLS_PER_HOUR` (default 60) per hour to protect the Gemini bill.
- **Data:** the ledger lives on the instance's own disk and starts empty whenever a new instance starts. That suits a demo; a production version would use Cloud SQL or Firestore.
- **Website AI:** the deployment uses the runtime service account (`roles/aiplatform.user`) and the global Vertex endpoint. Cloud Run remains in Mumbai; website inference is not region-pinned. Both configured models must support Computer Use, screenshots, and custom tools. After a transient failure, only the model decision is retried, not an executed website action. A decision has at most three attempts within 45 seconds.
- **Redeploy the existing service:** run `./deploy/cloudrun.sh` with `gcloud` and `jq` installed. It tags a zero-traffic candidate and checks its health. Verify a real voice call and a search-only website action at the candidate URL before running the printed promotion command. To roll back, use the same traffic command with the previous revision name. To avoid cold starts during a live demo, set `MIN_INSTANCES=1` (additional cost).