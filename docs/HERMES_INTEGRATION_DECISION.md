# Hermes integration and mathematical decision support

Implemented architecture:

- Hermes owns the conversational LLM loop and session history in the isolated `thinking-organism` profile.
- A standard MCP stdio server exposes eight typed tools. It forwards calls to the local business service.
- The service owns PGlite, durable tasks, immutable analysis records and prospective forecasts.
- The operator console owns draft approval and forecast outcome resolution. Those actions are not MCP tools.
- Existing Beta quantile code in `kernel/math/bandit.js` is reused by the decision layer.

No Hermes core fork, token scraping, bespoke LLM loop or untrusted code execution is required. The profile is installed by `integrations/hermes/setup.py`; `npm run chat` launches it and starts the service if necessary. The profile intentionally exposes the scoped business toolset. Add further Hermes capabilities only when there is a concrete workflow and permission boundary.

## What the numbers represent

For a binary event with comparable, independent observations, a Beta prior and observed success/failure counts produce a Beta posterior. The default prior is Beta(1,1); the returned interval is a central 95% posterior credible interval. This is a model assumption, not proof of independence or source quality. Counting duplicated or cherry-picked evidence as independent trials will produce misleading results.

For an action with success probability p, success benefit B, failure loss L and cost C:

`expected utility = p * B - (1 - p) * L - C`

All amounts must share one unit. The default policy requires cost <= budget and C + L <= maxLoss, and selects the highest positive utility evaluated at the lower probability bound. Otherwise it abstains. The lower bound is either computed from the Beta posterior or an explicitly supplied sensitivity range. These two origins are labeled separately. The policy assumes risk preference captured by this conservative rule; it does not claim universal optimality, safety certification or calibrated business probabilities.

The pricing tool implements `price = cost / (1 - gross margin)`. Multiplying cost by 1.45 gives a 45% markup, not a 45% gross margin.

## LLM confidence and internal errors

Hosted APIs generally do not expose weights, gradients, hidden activations or an internal “probability I am wrong.” Our tools do not inspect those quantities.

Some providers/models expose token log probabilities. They measure likelihood of generated text under the model, not probability a business assertion is correct. If a future adapter receives actual logprobs, retain them as a separate feature with provider/model/prompt provenance, then evaluate their predictive value against independent correctness labels. Do not substitute an LLM-invented number when telemetry is absent. The current Hermes integration does not collect logprobs.

A self-reported probability is a `model_estimate`. Sample disagreement, verifier failures and retrieval quality can also be observed, but are distinct signals. They need task-specific validation before they are combined. Repeated samples of the same model are correlated; majority agreement is not independent proof.

The implemented feedback loop is:

1. Record a precise event, probability, future deadline, basis, and task/model cohort before the outcome.
2. An operator resolves the event using actual evidence. The agent cannot call a label-writing MCP tool.
3. Compute Brier score (mean squared probability error), clipped log loss, and ten-bin expected calibration error.
4. Keep unresolved events visible. With few labels, the report says evidence is insufficient. These are descriptive scores, not automatic recalibration.

Future calibration fitting requires train/validation separation, temporal checks and enough representative labels per cohort. It should never fit and report success on the same data. Source verification, tool error rates, model costs and verifier results are useful future independent telemetry; they are not implemented by pretending the LLM exposes hidden uncertainty.

## Knowledge and limits

`knowledge/business.json` contains a small curated starting corpus with provenance and status. Retrieval is lexical, not a knowledge graph or semantic embedding system. User-supplied documents are not automatically treated as verified facts. Observed historical counts, model guesses, business constraints and operating policy remain distinct.

The numeric recommendation is returned by real code and instructed in the Hermes profile. This does not mechanically force every arbitrary free-text answer through a solver. Consequential actions remain absent from the scoped toolset. A general tool-using agent can still misunderstand a question or supply bad parameters; inspecting assumptions and independent evaluation remains essential.

## Primary references

- Hermes MCP configuration: https://github.com/NousResearch/hermes-agent/blob/main/website/docs/reference/mcp-config-reference.md
- Teaching Models to Express Their Uncertainty in Words: https://arxiv.org/abs/2205.14334
- Just Ask for Calibration: https://arxiv.org/abs/2305.14975
- On Verbalized Confidence Scores for LLMs: https://arxiv.org/abs/2412.14737

Results about elicited confidence are task/model/prompt dependent. None of these papers establishes that an arbitrary confidence value from this installation is calibrated.

## Verification on 2026-10-26

- `npm test`: 14 tests passed, including a real SDK MCP client talking to the stdio adapter, HTTP service and isolated database.
- `npm run test:browser`: draft approval and forecast resolution persisted across browser reload; no page exceptions.
- `hermes -p thinking-organism mcp test thinking-organism`: connected and discovered all eight tools.
- Native Hermes launch: the initial invocation used the internal `mcp-<name>` registration name as a CLI selector, which prevented discovery. Fixed to the configured server key `thinking-organism`; Hermes logs then confirmed registration of all eight tools.
- Live LLM tool execution remains unverified after that fix: the configured provider returned HTTP 429 usage-limit errors, and the alternative Nous provider had no login token. No fallback computation was counted as a successful tool call.
- Production dependency audit: zero known vulnerabilities at validation time.

After provider access is restored, use `npm run chat` and ask for the example quote and conservative pilot decision above. Confirm actual tool calls appear in Hermes, not merely a manually calculated answer. The expected quote is INR 333.34 per unit / INR 666.68 total; the pilot with a 20% lower probability bound should ABSTAIN with conservative utility INR -40.
