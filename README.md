# Thinking Organism — Free Open-Source Decision-Theoretic Business Agent & Durable Runtime

[![License: AGPL v3](https://img.shields.io/badge/License-AGPLv3-blue.svg)](https://www.gnu.org/licenses/agpl-3.0)
[![Tests: 64/64 Passing](https://img.shields.io/badge/Tests-64%2F64%20Passing-brightgreen.svg)](tests/)
[![Runtime: PGlite + Hermes](https://img.shields.io/badge/Runtime-PGlite%20%7C%20Hermes-purple.svg)](kernel/)

![Thinking Organism Architecture](docs/architecture.png)

> **Free, open-source decision-theoretic AI business agent** combining deterministic mathematical decision gates (**Shannon Entropy, Beta Posteriors, VaR/CVaR, EVPI/EVSI, Kelly Criterion, Brier Calibration**) with a **durable PGlite workflow kernel**, **source provenance tracking**, and **artifact-hash-bound human approvals**.

- **License:** `AGPL-3.0-or-later` ([LICENSE](LICENSE)) | **Cite:** [CITATION.cff](CITATION.cff) | **Contribute:** [CONTRIBUTING.md](CONTRIBUTING.md)
- **Commercial Licensing:** Contact **Suraj Prakash Surve** (`@surajsurve4511` / [surajsurve4511.github.io](https://surajsurve4511.github.io))
- **Tags:** `#decision-theory` `#ai-agents` `#hermes-agent` `#durable-workflows` `#kelly-criterion` `#cvar` `#shannon-entropy` `#pglite` `#open-source`

---

A Hermes-powered conversational business agent with a local mathematical and workflow service. It discovers business records, preserves source information, prepares neutral outreach drafts, requires an operator decision, and records reported outcomes.

Business tools use deterministic code; the conversation uses the provider configured in Hermes and may incur provider charges. A valid Hermes model login is required for chat, but not for the tools or review console.

## Talk to the agent

Hermes Agent supplies the real LLM conversation, session history and tool-calling loop. Thinking Organism supplies business knowledge, numeric decision tools and durable review tasks. Start an interactive conversation:

```bash
npm install
npm run hermes:setup
npm run chat
```

Setup creates the isolated `thinking-organism` Hermes profile and takes model/provider settings from the existing `softwaredevloper` profile. It does not copy OAuth tokens or alter Hermes core. On other machines, run `python3 integrations/hermes/setup.py --source default`. Authentication is managed by Hermes; if unavailable, configure it using `hermes -p thinking-organism model`. The profile currently uses eight business tools; it does not expose shell execution, automatic sending or self-approval.

`npm run chat` starts the local service when needed and launches native interactive Hermes. You can also pass Hermes CLI options:

```bash
npm run chat -- --oneshot -q "What business knowledge do you have?"
npm run chat -- --continue
```

Example prompts:

- “Quote two 100g prints at INR 1000/kg, two machine hours each at INR 25/hour, INR 50 labor each, with a 40% gross margin.”
- “Compare a pilot costing INR 100, success benefit INR 500 and failure loss INR 50. Budget is INR 100 and maximum loss INR 150. Assume success probability 60%, but test a range of 20–80%. Should we proceed?”
- “What evidence would change that decision?”
- “Record a testable forecast for next month, then show calibration for this task/model cohort.”

The agent calls actual code for calculations and reports assumptions. An `ABSTAIN` recommendation means the conservative utility or constraints do not justify the proposed action. This is a conditional decision aid, not access to hidden neural activations or a guarantee of correctness.

## Review console

```bash
npm start
```

Open http://127.0.0.1:3900. Use this console alongside Hermes to review lead drafts and independently resolve forecasts. Approval exposes manual contact links. Opening a link does not send automatically or record success.

The service is local-only, rejects foreign origins/hosts, and has no multi-user authentication. Do not expose it through a public proxy. Multiple Hermes MCP clients share this service rather than opening the database separately. Only one service should own the database.

The older brain-inspired kernel, generated-code compilation, and domain prototypes remain experimental modules. They are not prerequisites for the Hermes conversation or numeric tools.

## CLI

Stop the dashboard before using the CLI against the same database. A filesystem ownership lock rejects simultaneous database processes; after a crash, its stale timeout is 30 seconds.

```bash
npm run agent -- discover Restaurants Pune 3 my-discovery-key
npm run agent -- add examples/lead.json my-lead-key
npm run agent -- list
npm run agent -- show TASK_ID
npm run agent -- history TASK_ID
npm run agent -- approve TASK_ID "Reviewer name" RESULT_HASH
npm run agent -- outcome TASK_ID REPLIED "Reviewer name" "Asked for a demo"
npm run agent -- resume TASK_ID
```

`show` returns the result hash required for approval. Review applies to that exact immutable artifact. Reusing an idempotency key with the same inputs returns the existing task; different inputs are rejected. Correcting a lead means creating a new task with a new key.

## Evidence and outcomes

Unknown contacts stay null. Discovery does not generate reviews, ratings, phone numbers, email addresses, or performance claims. Each imported lead requires a source URL and observation timestamp; optional evidence requires its own URL and timestamp. These are provenance records supplied by a source/operator, not a guarantee that an assertion is true. The operator must inspect them.

Keyword rules identify possible discussion topics; they do not predict purchase intent or produce a calibrated confidence score. Suspicious source content is quarantined. Missing contacts stop drafting. A valid contact without pain-point evidence permits only a neutral inquiry.

Outcome history is operator-reported, not delivery telemetry. No automatic sending or self-modification is enabled in the primary workflow.

## Durability and limits

`kernel/runtime/index.js` implements named, versioned workflows, transactional checkpoints/events, task leases, bounded retries, step timeouts, and artifact-bound decisions. Restart recovery uses `resume`; it does not silently restart tasks on startup. Completed steps are reused. A read interrupted before its checkpoint may run again. Handlers must honor cancellation, and database effects must be idempotent. This is not exactly-once execution for arbitrary external effects. CPU-bound/untrusted code is not supported by this runtime.

PGlite is the supported runtime store. `DB_DATA_DIR` selects the database directory (default `.postgres_data`); `DB_ENVIRONMENT=local` selects local mode. Cloud parameterized SQL now fails explicitly because the old Supabase RPC had no parameter-binding contract. Cloud deployment requires a real transactional database adapter and authentication before use.

Nominatim discovery is capped at 10 records, requests are serialized with spacing, and repeated results are cached for 15 minutes in-process. Set `OSM_USER_AGENT` to identify your installation. Discovery is a small interactive research helper, not a bulk crawler. Set `PORT` to change the dashboard port.

## Validation

- `npm test`: isolated database tests for evidence handling, idempotency, decisions, outcomes, concurrency, timeouts, restart recovery, and HTTP boundaries.
- `npm run test:browser`: browser submission, review, manual link, outcome and reload flow using isolated storage. Install Chromium with `npx playwright install chromium`, or set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`.
- `node test-cortex-broca.js`: experimental planner/MCP checks.
- `node test-math-substrate.js`, `node test-evolution.js`, `node test-applications.js`: experimental component checks.

Legacy scripts may contact external services or write their own data. `npm test` and browser tests do not use the working database or send messages.

## Mathematical layer

See [Hermes integration and uncertainty](docs/HERMES_INTEGRATION_DECISION.md). Decision analyses persist exact inputs and outputs. Forecasts are recorded prospectively and resolved separately by an operator; reports expose Brier score, log loss and descriptive calibration bins. No outcome labels means unknown calibration. Business knowledge lives in `knowledge/business.json` with provenance and status. It is curated repository context, not a claim to contain all company knowledge.

`hermes -p thinking-organism mcp test thinking-organism` validates tool discovery. `npm test` covers the MCP-to-HTTP-to-database boundary and mathematical invariants.
