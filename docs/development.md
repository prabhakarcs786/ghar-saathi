# Running and testing GharSaathi

The React app can run by itself for the simulated desk. Add the FastAPI backend for Gemini Live conversations, the booking ledger and partner-site automation. Run the commands below from the repository root unless a command changes directories.

## Start the frontend

Use Node.js 22.18 or newer and npm.

```sh
npm ci
npm run dev -- --port 5173 --strictPort
```

Open [Voice Studio](http://127.0.0.1:5173/#studio) and choose a quick request in **Simulated** mode. The local rules, sample partners and browser storage work without API credentials. **Browser mic** sends recognized speech to those same rules. [Operations](http://127.0.0.1:5173/#operations) shows the booking and its tool timeline.

## Add Gemini Live and the booking API

In a second terminal, use Python 3.12 or newer and [uv](https://docs.astral.sh/uv/).

```sh
cd backend
uv sync --frozen
cp -n .env.example .env
```

Set `GEMINI_API_KEY` in `backend/.env` to a key with access to the configured Live model. For coordinator approval and rejection in Operations, set a private `GHARSAATHI_COORDINATOR_KEY`. Both values belong on the server. The [environment template](../backend/.env.example) lists the defaults.

Start the API from that same terminal.

```sh
uv run uvicorn app.main:create_app --factory --host 127.0.0.1 --port 8010 --env-file .env
```

The [health endpoint](http://127.0.0.1:8010/api/health) should return `{"status":"ok"}`. Vite forwards HTTP and WebSocket requests under `/api` to this service. In Studio choose **Gemini Live → Call Saathi** and allow the microphone. Voice calls use `/api/live`. Typed partner requests use `/api/agent` and work without a microphone.

### Choose the website model provider

| Environment | Voice | Website actions |
| --- | --- | --- |
| Local default | Gemini Live with `GEMINI_API_KEY` | Gemini Computer Use with the same key and `GHARSAATHI_AGENT_PROVIDER=developer` |
| Cloud Run configuration | Gemini Live with its Secret Manager API key | Gemini Computer Use on Vertex AI, using the runtime service account |

For the Vertex path locally, run `gcloud auth application-default login` with an identity that can use Vertex AI. Set `GHARSAATHI_AGENT_PROVIDER=vertex`, `GHARSAATHI_VERTEX_PROJECT` and `GHARSAATHI_VERTEX_LOCATION=global` in the backend environment. Leave the SDK-wide `GOOGLE_GENAI_USE_VERTEXAI` unset so voice keeps its own credentials. `GEMINI_LIVE_MODEL` controls voice. `GHARSAATHI_AGENT_MODELS` lists website models in preference order and requires Computer Use and tool support. Restart the API after changing these settings.

### Connect a partner website

Open `chrome://extensions` in desktop Chrome, enable **Developer mode**, choose **Load unpacked** and select the repository’s [extension folder](../extension/). Refresh Studio, select **Book a home service**, **Reserve a table** or **Find a cab**, choose the partner and enter a request. The helper runs actions in the same Chrome profile as Studio. **Take control** pauses capture for manual changes, and **Resume Saathi** returns the same partner tab to the agent.

Urban Company requires helper **1.4.0** or newer. To upgrade an unpacked copy, replace its files, click **Reload** on its card in `chrome://extensions`, then refresh Studio. For a read-only check, search for a leaking-tap repair in Gurugram and ask for the listed options. A precise service address, sign-in and payment are private steps on the partner tab.

The helper recognizes the Studio origins listed in its [manifest](../extension/manifest.json), including `localhost` and `127.0.0.1` on ports 5173 and 8010. For a custom deployment, add your exact Studio origin to `content_scripts.matches` before packaging the extension. For a frontend hosted separately from the API, set `VITE_API_BASE` when building the frontend and add its origin to the API’s `GHARSAATHI_ORIGINS`.

**Saathi Dineout (demo)** runs a separate test restaurant in server-side Chromium. To exercise it locally, install Chromium once from `backend/` with `uv run playwright install chromium`. Its login, SMS and reservations are synthetic.

## Run the tests

The automated suites use fixtures or test doubles for Gemini and partner transactions. Run the frontend checks from the repository root after installing the npm dependencies.

```sh
npm test
npm run build
npx playwright install chromium
npm run test:ui
```

The browser suite starts or reuses Vite on port 5173. It covers Studio on desktop and mobile and exercises the unpacked helper in Chromium. `npm run build` also runs the TypeScript check.

```sh
cd backend
uv sync --frozen
uv run playwright install chromium
uv run pytest
```

Install Chromium with the Python Playwright CLI as well as the npm CLI when running both suites. Each uses the browser revision pinned by its own dependency. On Linux, use the install command’s `--with-deps` option if the required system libraries are missing.

## Deploy to Cloud Run

The [Dockerfile](../Dockerfile) bundles the frontend, FastAPI service, helper ZIP source and Chromium. The [deployment script](../deploy/cloudrun.sh) lists the Google Cloud APIs and service account permissions it uses. It expects authenticated `gcloud`, `jq`, and readable Secret Manager secrets named `gharsaathi-gemini-key` and `gharsaathi-coordinator-key`.

```sh
PROJECT_ID=your-project-id ./deploy/cloudrun.sh
```

The script deploys a public, zero-traffic candidate in `asia-south1`, checks its health and prints the candidate URL and traffic command. Test a voice call and a partner search using a helper whose manifest includes the candidate origin. Run the printed command when the candidate is ready to serve the public URL.

The deployment allows one instance, with a default minimum of zero. SQLite records live on that instance’s filesystem and can disappear when Cloud Run replaces it. `GHARSAATHI_DB` selects the SQLite path locally. Dashboard read endpoints expose stored session transcripts and booking data. Use synthetic customer data on the public demo. A production rollout needs access controls for those reads and durable storage.
