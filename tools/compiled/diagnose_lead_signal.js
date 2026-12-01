// Auto-compiled by Morphic Engine
// Tool: diagnose_lead_signal
// Description: Extract qualification score (0-100), pain category, and lead viability from customer feedback.
// Compiled at: 2026-10-19T12:52:17.772Z

async function execute(input) {
  let text = "";

  if (typeof input === "string") {
    text = input;
  } else if (input && typeof input === "object") {
    const candidate =
      input.feedback ??
      input.text ??
      input.message ??
      input.review ??
      input.input ??
      input.comment;
    if (typeof candidate === "string") text = candidate;
  }

  const normalized = text
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/\s+/g, " ")
    .trim();

  if (!normalized) {
    return {
      score: 0,
      painCategory: "UNKNOWN",
      isViableLead: false
    };
  }

  const has = pattern => pattern.test(normalized);

  const coldFood = has(
    /\b(cold|lukewarm|room[- ]temperature|not hot|stone cold|chilled)\b.*\b(food|meal|dish|order|pizza|burger|fries|soup|entrée|entree)\b|\b(food|meal|dish|order|pizza|burger|fries|soup|entrée|entree)\b.*\b(cold|lukewarm|room[- ]temperature|not hot|stone cold|chilled)\b/
  );
  const delay = has(
    /\b(delay(?:ed)?|late|slow|wait(?:ed|ing)?|took forever|long time|over an hour|an hour|[1-9]\d*\s*(?:minutes?|mins?|hours?|hrs?))\b/
  );
  const rude = has(
    /\b(rude|disrespectful|hostile|impolite|arrogant|unprofessional|insult(?:ed|ing)?|snapped at|bad attitude)\b/
  );
  const ignored = has(
    /\b(ignore(?:d|s|ing)?|neglect(?:ed|ful)?|wouldn't help|would not help|never checked|no attention|unattentive)\b/
  );
  const severeSafety = has(
    /\b(food poisoning|got sick|made me sick|raw chicken|undercooked chicken|allergic reaction|contaminated|foreign object|moldy|mouldy|roach|cockroach|rats?|health hazard)\b/
  );
  const billing = has(
    /\b(overcharg(?:ed|ing)|double charg(?:ed|ing)|incorrect bill|wrong bill|unauthorized charge|refund|billing issue)\b/
  );
  const missingWrongOrder = has(
    /\b(wrong order|missing item|items? missing|never received|didn't receive|did not receive|incorrect order)\b/
  );
  const poorFood = has(
    /\b(bad food|awful food|terrible food|disgusting|inedible|burnt|burned|stale|spoiled|rotten|bland|tasteless|overcooked|undercooked)\b/
  );
  const poorService = has(
    /\b(bad service|poor service|terrible service|awful service|server was absent|staff was absent|inattentive service|unhelpful staff|unhelpful server)\b/
  );
  const mediocre = has(
    /\b(average|mediocre|nothing special|okay|just ok|just okay|so[- ]so|ordinary|underwhelming|not impressed|forgettable)\b/
  );
  const dirty = has(
    /\b(dirty|filthy|unclean|unsanitary|sticky table|bad smell|smelled bad)\b/
  );
  const unavailable = has(
    /\b(out of stock|sold out|unavailable|didn't have|did not have|no longer available)\b/
  );
  const positive = has(
    /\b(excellent|amazing|fantastic|wonderful|great|delicious|friendly|perfect|outstanding|loved|love it|highly recommend|very clean)\b/
  );

  let score;
  let painCategory;

  if (severeSafety) {
    score = 95;
    painCategory = "FOOD_SAFETY";
  } else if (coldFood && delay) {
    score = 85;
    painCategory = "COLD_FOOD_DELAY";
  } else if (billing) {
    score = 80;
    painCategory = "BILLING_ISSUE";
  } else if (missingWrongOrder) {
    score = 75;
    painCategory = "ORDER_FULFILLMENT";
  } else if (rude || (ignored && /\b(staff|server|waiter|waitress|host|employee|manager|table)\b/.test(normalized))) {
    score = 70;
    painCategory = "RUDE_SERVICE";
  } else if (coldFood) {
    score = 70;
    painCategory = "COLD_FOOD";
  } else if (delay) {
    score = 65;
    painCategory = "SERVICE_DELAY";
  } else if (dirty) {
    score = 65;
    painCategory = "CLEANLINESS_ISSUE";
  } else if (poorFood) {
    score = 65;
    painCategory = "POOR_FOOD_QUALITY";
  } else if (poorService || ignored) {
    score = 65;
    painCategory = "POOR_SERVICE";
  } else if (unavailable) {
    score = 55;
    painCategory = "ITEM_UNAVAILABLE";
  } else if (mediocre) {
    score = 40;
    painCategory = "MEDIOCRE_EXPERIENCE";
  } else if (positive) {
    score = 15;
    painCategory = "POSITIVE_EXPERIENCE";
  } else {
    score = 30;
    painCategory = "GENERAL_FEEDBACK";
  }

  return {
    score,
    painCategory,
    isViableLead: score >= 60
  };
}

export { execute };