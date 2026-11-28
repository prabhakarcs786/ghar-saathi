# GharSaathi Voice Studio

GharSaathi is a multilingual voice agent for booking desks in Bengaluru and Delhi NCR. A caller can describe a repair, change the time mid-sentence, and approve a visit. Saathi finds a provider, reads back the corrected details, and records the booking. A coordinator can trace each decision or step in when a quote needs approval.

For a home service, restaurant table or cab, the caller can watch Saathi operate a partner website in Chrome, take control for private details or payment, and hand the same tab back.

[Watch the 97-second demo on YouTube](https://youtu.be/NmWFfOvZ8ss) · [Open Voice Studio](https://gharsaathi-705406130795.asia-south1.run.app/#studio) · [Open the coordinator dashboard](https://gharsaathi-705406130795.asia-south1.run.app/#operations) · [Developer guide](docs/development.md)

Built for **PS02 — Voice-Driven Agentic Workflow Automation** in the Build with Google Gemini hackathon. The prototype supports English, Hindi, Tamil, and code-switching in Hinglish and Tanglish. [Challenge brief](https://hack2skill.com/event/buildwithgemini/#problems)

![Voice Studio shows the provider, time slot and price of a Gurugram plumbing visit awaiting confirmation.](docs/images/voice-studio-review.png)

*The hosted Studio in Simulated mode. The caller can change the slot or confirm the draft after seeing the provider and estimate.*

## Try a voice booking

Use fictional details in the public demo because the Operations dashboard shares transcripts. This example uses demo service providers. Confirming a visit writes a booking to SQLite.

1. Open **Voice Studio**, select **Indiranagar** as the service area and **Hinglish** as the language. Select **Gemini Live**, press **Call Saathi**, and allow microphone access. This flow works without the Chrome helper.
2. Say **“Geyser leak ho raha hai, aaj shaam 6 baje… nahi nahi, 5 baje.”** You’re reporting a leaking water heater and correcting the requested time from 6 PM to 5 PM.
3. If Saathi finds a recent plumbing booking, tell it whether this is a new issue. Listen for **5 PM** in the read-back. If the draft is right, say **“Haan, confirm karo.”** In **Operations**, find the Studio session ID in **Bookings ledger** and filter **Action timeline** to that ID to see which tools ran.

**To try it without a microphone,** stay in the default **Simulated** mode and choose **Start session**. At review, choose **Change slot → Tomorrow, 9–10 AM → Update draft → Confirm booking**. **Browser mic** runs the same simulation with the browser’s speech recognition.

## Watch Saathi use a real website

> “Find Shri Ram Dhaba in Gurugram. Show me the matching branches so I can choose. Stop before booking or signing in.”

1. Download and unzip the [GharSaathi helper](https://gharsaathi-705406130795.asia-south1.run.app/api/helper.zip). In desktop Chrome, open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select the folder containing `manifest.json`. Refresh Studio.
2. In Studio, select **Reserve a table → District**, enter the request above, and press **Start booking**. You can also start a **Gemini Live** call, name District in your request, and answer Saathi’s questions aloud.
3. Watch District’s selected city and search results. When the site had Bengaluru saved, Saathi switched it to Gurugram. In the run shown below, it offered the **Sohna Road** and **Sector 37** branches and waited for a choice. You can end the demo here with **Stop**.

![District displays Shri Ram Dhaba search results while Saathi asks which Gurugram branch to open, Sohna Road or Sector 37.](docs/images/district-branch-choice.png)

*The hosted Studio showing a live preview of the partner tab. Chrome 155+ can also open the two tabs side by side in native split view.* [Chrome split view](https://developer.chrome.com/blog/split-view-api-extensions)

**Take control** lets you make a change on the partner site. Saathi also hands the tab to you for sign-in or payment, pauses page capture and automation, and mutes the microphone during a live call. When you’re done, return to **Studio** and press **Resume Saathi**. The agent reads the updated partner page and looks for a booking reference before reporting success. Payment handoff and receipt verification were tested with a controlled checkout.

**Try a real home service.** Install helper **1.4.0** or newer, select **Gurugram** in Studio, and choose **Book a home service → Urban Company**. Try “Show me tap repair options in Gurugram. Ask me which one to inspect. Stop before adding anything to the cart.” On a voice call, name Urban Company or UrbanClap in the request. The partner lists plumbing, electrical work and cleaning. Prices and appointment availability depend on the service and location. Enter your exact address privately on the partner tab when needed. [Urban Company’s Delhi NCR catalogue](https://www.urbancompany.com/delhi-ncr)

## How a spoken request becomes an action

| Component | What it does |
| --- | --- |
| [Voice Studio and Gemini Live](src/gemini.ts) | The browser streams microphone audio to FastAPI. Gemini Live replies with audio, transcribes the conversation and calls booking tools. Studio displays captions and timing for each reply. |
| [Booking desk](backend/app/desk.py) | Server-side tools classify the request, check duplicates, match a provider, quote a price and propose a slot. A clear confirmation and a single-use token tied to the current draft authorize the ledger write. Changing the draft invalidates the earlier approval. |
| [Partner browser agent](backend/app/browser_agent.py) | Gemini Computer Use on Vertex AI inspects the partner page and chooses the next action. The [Chrome helper](extension/) carries it out on the selected site. Saathi can ask which branch to open or hand over a private step. |
| [Operations](src/Operations.tsx) | Coordinators see the approval queue, booking changes and tool history. For example, a home-service estimate above ₹3,000 goes to a coordinator before the caller can confirm. |

The booking desk uses demo providers, fares and time slots. **Operations → Customer notifications** shows simulated WhatsApp messages. The browser agent connects to Urban Company, District, Zomato, Swiggy Dineout, Uber, Ola and redBus. Availability and sign-in requirements depend on each site. Train and flight presets use demo inventory.

## What the prototype measures

The operations team can compare completed bookings, coordinator interventions, corrections and reply times. In recorded Gemini Live checks using synthesized speech, first audio arrived in **0.4–0.6 seconds** after short answers and **1.6–2.6 seconds** after requests that needed five tool calls. These are observations from those runs.

The **Impact and unit economics** panel lets a coordinator change call volume, handling time, voice cost and human review effort to estimate cost per booking. Its savings figures are projections. Dashboard totals include sample and backend sessions, and the automation rate covers the desk confirmation flow. [Calculation and assumptions](src/impact.ts)

## Run locally

To explore the simulator from a checkout, use Node.js **22.18 or newer** and run the following in the repository root.

```sh
npm ci
npm run dev
```

Open [local Voice Studio](http://127.0.0.1:5173/#studio). The simulator runs without an API key. For Gemini Live, the FastAPI backend, the Chrome helper, tests and Cloud Run deployment, follow the [developer guide](docs/development.md).
