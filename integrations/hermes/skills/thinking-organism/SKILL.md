---
name: thinking-organism
description: Mathematical decision engine, POMDP lead qualification, HospitalityOS restaurant management, PrintLabOS 3D print quoting, and STOP code self-optimization for Hermes.
version: 2.0.0
---

# Thinking Organism 2.0 — Hermes Intelligence Plugin & MCP

Thinking Organism 2.0 provides Hermes with a rigorous mathematical backbone grounded in Bayesian decision theory, POMDP belief updates, Hoare logic verification, and self-evolution.

## When to Use This Skill
Activate this skill whenever the user asks Hermes to:
1. **Analyze or Qualify Business Leads:** Ground qualitative review text in Bayesian probability distributions and Shannon entropy.
2. **Operate a Restaurant or Kitchen (HospitalityOS):** Dispatch incoming table orders to KDS kitchen stations (Bar, Grill, Dessert, Main Kitchen) or process customer feedback for automated recovery vouchers.
3. **Calculate 3D Printing Quotes & Schedule Jobs (PrintLabOS):** Compute exact unit and total prices based on material density, machine wear, electricity, and gross profit margin.
4. **Make High-Stakes Numerical Decisions:** Compute expected utility, 95% Bayesian credible intervals, and downside risk thresholds.
5. **Optimize Computational Code (STOP):** Run recursive code optimization in a sandboxed V8 isolate environment with benchmarked speedups.

---

## Tool Reference & Workflows

### 1. Restaurant Operations (`hospitality_dispatch`, `hospitality_review`)
- **Dispatch Order:**
  ```json
  {
    "orderId": "ORD_101",
    "tableNumber": 5,
    "items": [
      { "name": "Craft IPA Beer", "qty": 2 },
      { "name": "T-Bone Steak", "qty": 1 },
      { "name": "Chocolate Brownie", "qty": 1 }
    ]
  }
  ```
  Returns optimal kitchen routing, estimated preparation times, and updated station loads without consuming LLM tokens.
- **Process Review & Recovery:**
  Pass the customer's raw review text and optional phone number. The tool checks for prompt injection, classifies negative sentiment, and outputs an apology discount voucher code with a pre-filled `https://wa.me/...` link for 1-click WhatsApp customer care.

### 2. 3D Print Lab Operations (`printlab_quote_v2`, `printlab_schedule`)
- **Instant Cost & Price Quote:**
  ```json
  {
    "modelName": "Drone Propeller Arm",
    "material": "PETG",
    "weightGrams": 75,
    "printTimeHours": 3.5,
    "quantity": 4,
    "customerPhone": "+919876543210"
  }
  ```
  Calculates material price (PLA: ₹1200/kg, PETG: ₹1500/kg, ABS: ₹1600/kg, TPU: ₹2400/kg, Carbon Fiber: ₹3800/kg, Resin: ₹2800/kg), power & depreciation (₹25/hr), setup fee (₹50), and 45% gross margin.
- **Schedule Print Job:**
  Matches print requirements to idle machines (Bambu Lab X1-Carbon, Prusa MK4, Elegoo Saturn Resin).

### 3. Bayesian Lead Qualification (`pomdp_qualify`)
- Evaluates raw customer reviews against hidden state hypothesis space `S = {HOT, LUKEWARM, DISQUALIFIED}`.
- Computes Bayesian posterior $b'(s) \propto O(o \mid s) \sum_s T(s' \mid s) b(s)$ and Shannon entropy $H(b) = -\sum b(s) \log_2 b(s)$.
- Provides actionable recommendations with mathematical confidence.

### 4. Code Self-Optimization (`evolution_optimize`)
- Passes JavaScript code and test cases to the STOP (Self-Taught Optimizer) engine.
- Automatically tests memoization, loop unrolling, and algorithmic improvements inside an isolated V8 VM sandbox.
- Returns empirical speedup factor (e.g. $2.5\times$ to $100\times$) and verified code.

### 5. Mathematical Decision Analysis (`decision_analyze`)
- Input explicit actions, costs, failure losses, and Bayesian beta distribution observations.
- If maximum loss exceeds budget or expected utility is negative, the tool returns `ABSTAIN`. Never override `ABSTAIN` with verbal reassurance.

---

## Operator Control Plane
The live Mission Control dashboard is accessible at:
`http://127.0.0.1:3900`
Offers real-time kitchen status, 3D printer fleet telemetry, task review cards, and forecast calibration.
