// Auto-compiled by Morphic Engine
// Tool: extract_lead_sentiment_and_pain
// Description: Extract sentiment score (-1.0 to 1.0) and pain category (FOOD_COLD, DELIVERY_DELAY, SERVICE_RUDE, PRICE_HIGH, NONE) from customer reviews.
// Compiled at: 2026-10-18T14:13:03.830Z

async function execute(input) {
  let text = "";

  if (typeof input === "string") {
    text = input;
  } else if (input && typeof input === "object") {
    const candidates = [
      input.review,
      input.text,
      input.message,
      input.comment,
      input.content,
      input.input
    ];
    const value = candidates.find(v => typeof v === "string");
    text = value || "";
  } else if (input != null) {
    text = String(input);
  }

  text = text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/\s+/g, " ")
    .trim();

  if (!text) {
    return {
      sentiment: 0,
      painCategory: "NONE",
      urgency: "LOW"
    };
  }

  const escapeRegExp = value =>
    value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const matches = term => {
    const source = term instanceof RegExp
      ? term.source
      : `\\b${escapeRegExp(term)}\\b`;
    return new RegExp(source, "i").test(text);
  };

  const nonNegated = term => {
    const source = term instanceof RegExp
      ? term.source
      : `\\b${escapeRegExp(term)}\\b`;
    const regex = new RegExp(source, "ig");
    let match;

    while ((match = regex.exec(text)) !== null) {
      const prefix = text.slice(Math.max(0, match.index - 28), match.index);
      if (!/\b(?:not|never|no|isn't|wasn't|weren't|wasnt|isnt|hardly|barely)\s+(?:at\s+all\s+)?(?:very\s+|really\s+|too\s+)?$/i.test(prefix)) {
        return true;
      }
      if (regex.lastIndex === match.index) regex.lastIndex++;
    }
    return false;
  };

  const any = terms => terms.some(nonNegated);
  const containsAny = terms => terms.some(matches);

  const foodContext = containsAny([
    "food", "meal", "dish", "pizza", "burger", "chicken", "fries",
    "rice", "curry", "soup", "sandwich", "steak", "pasta", "order",
    "breakfast", "lunch", "dinner", "dessert", "drink", "coffee",
    "tea", "it arrived", "when it arrived", "served", "delivered"
  ]);

  const coldTerms = [
    "cold", "ice cold", "stone cold", "freezing", "chilled",
    "lukewarm", "room temperature"
  ];
  const staleTerms = [
    "stale", "spoiled", "spoilt", "rotten", "inedible",
    "undercooked", "raw", "moldy", "mouldy"
  ];

  const ambienceCold =
    /\b(?:room|restaurant|place|building|air|weather|inside|outside)\s+(?:was|is|felt)\s+(?:very\s+)?cold\b/.test(text);

  const foodCold =
    any(staleTerms) ||
    (foodContext && any(coldTerms) && !ambienceCold);

  const deliveryContext = containsAny([
    "deliver", "delivery", "driver", "courier", "rider", "order",
    "arrive", "arrival", "food", "pizza", "takeout", "takeaway"
  ]);

  const delayTerms = [
    "late", "delayed", "delay", "took forever", "taking forever",
    "never arrived", "did not arrive", "didn't arrive", "still waiting",
    "long wait"
  ];

  const explicitLongTime =
    /\b(?:took|waited|waiting|after)\s+(?:over\s+|more than\s+|nearly\s+|almost\s+)?(?:\d+(?:\.\d+)?|one|two|three|four|five)\s*(?:hours?|hrs?|minutes?|mins?)\b/.test(text) ||
    /\b(?:an|one)\s+hour\b/.test(text) ||
    /\b\d{2,}\s*(?:minutes?|mins?)\b/.test(text);

  const deliveryDelay =
    (deliveryContext && (any(delayTerms) || explicitLongTime)) ||
    /\b(?:delivery|driver|courier|order)\s+(?:was|is|came|arrived)\s+(?:very\s+|extremely\s+)?late\b/.test(text);

  const rudeTerms = [
    "rude", "disrespectful", "impolite", "hostile", "arrogant",
    "condescending", "dismissive", "insulting", "unprofessional",
    "snapped at", "yelled at", "shouted at", "mocked me",
    "ignored me", "terrible attitude", "bad attitude"
  ];
  const serviceRude = any(rudeTerms);

  const priceTerms = [
    "overpriced", "too expensive", "very expensive", "ridiculously expensive",
    "outrageously expensive", "pricey", "cost too much", "charged too much",
    "not worth the price", "not worth the money", "rip off", "rip-off",
    "daylight robbery", "hidden fee", "hidden charge"
  ];
  const priceHigh = any(priceTerms);

  const categoryScores = [
    {
      category: "FOOD_COLD",
      score: foodCold
        ? 4 +
          (any(staleTerms) ? 1 : 0) +
          (containsAny(["extremely", "completely", "totally"]) ? 0.5 : 0)
        : 0
    },
    {
      category: "DELIVERY_DELAY",
      score: deliveryDelay
        ? 4 +
          (explicitLongTime ? 1.5 : 0) +
          (containsAny(["never arrived", "ruined", "hours", "hour"]) ? 1 : 0)
        : 0
    },
    {
      category: "SERVICE_RUDE",
      score: serviceRude
        ? 4 + (containsAny(["yelled", "shouted", "insulting", "threatened"]) ? 1 : 0)
        : 0
    },
    {
      category: "PRICE_HIGH",
      score: priceHigh
        ? 4 + (containsAny(["ridiculously", "outrageously", "rip off", "rip-off", "robbery"]) ? 1 : 0)
        : 0
    }
  ];

  categoryScores.sort((a, b) => b.score - a.score);
  const painCategory = categoryScores[0].score > 0
    ? categoryScores[0].category
    : "NONE";

  const severeTerms = [
    "extremely", "completely", "absolutely", "totally", "unacceptable",
    "disgusting", "worst", "furious", "never again", "refund",
    "ruined", "unsafe", "sick", "food poisoning", "hours",
    "threatened", "scam"
  ];
  const severe = containsAny(severeTerms) || explicitLongTime;

  let sentiment;

  if (painCategory === "FOOD_COLD") {
    sentiment = -0.6;
    if (any(staleTerms)) sentiment -= 0.1;
    if (containsAny(["extremely", "completely", "totally", "disgusting", "inedible"])) {
      sentiment -= 0.1;
    }
  } else if (painCategory === "DELIVERY_DELAY") {
    sentiment = -0.6;
    if (explicitLongTime || containsAny(["never arrived", "hours", "hour"])) {
      sentiment -= 0.15;
    }
    if (containsAny(["ruined", "unacceptable", "worst", "refund"])) {
      sentiment -= 0.15;
    }
  } else if (painCategory === "SERVICE_RUDE") {
    sentiment = -0.7;
    if (containsAny(["yelled", "shouted", "insulting", "threatened", "worst"])) {
      sentiment -= 0.1;
    }
  } else if (painCategory === "PRICE_HIGH") {
    sentiment = -0.6;
    if (containsAny(["ridiculously", "outrageously", "rip off", "rip-off", "robbery", "scam"])) {
      sentiment -= 0.2;
    }
  } else {
    const positiveLexicon = [
      ["absolutely amazing", 0.9],
      ["highly recommend", 0.7],
      ["amazing", 0.6],
      ["excellent", 0.7],
      ["fantastic", 0.7],
      ["wonderful", 0.7],
      ["perfect", 0.7],
      ["outstanding", 0.8],
      ["delicious", 0.6],
      ["great", 0.3],
      ["love", 0.5],
      ["loved", 0.5],
      ["good", 0.3],
      ["nice", 0.2],
      ["friendly", 0.4],
      ["quick", 0.3],
      ["fast", 0.3],
      ["fresh", 0.4],
      ["satisfied", 0.4]
    ];

    const negativeLexicon = [
      ["absolutely terrible", -0.9],
      ["food poisoning", -1],
      ["worst", -0.9],
      ["terrible", -0.7],
      ["horrible", -0.8],
      ["awful", -0.8],
      ["disgusting", -0.8],
      ["unacceptable", -0.7],
      ["ruined", -0.5],
      ["bad", -0.4],
      ["poor", -0.4],
      ["disappointed", -0.5],
      ["disappointing", -0.5],
      ["dirty", -0.5],
      ["slow", -0.4],
      ["wrong", -0.3],
      ["missing", -0.4]
    ];

    sentiment = 0;

    for (const [term, value] of positiveLexicon) {
      if (nonNegated(term)) sentiment += value;
    }
    for (const [term, value] of negativeLexicon) {
      if (nonNegated(term)) sentiment += value;
    }

    if (/\b(?:not|wasn't|wasnt|isn't|isnt)\s+(?:very\s+)?(?:good|great|nice|fresh|friendly)\b/.test(text)) {
      sentiment -= 0.4;
    }
    if (/\bnot\s+(?:that\s+)?bad\b/.test(text)) {
      sentiment += 0.3;
    }
  }

  sentiment = Math.max(-1, Math.min(1, sentiment));
  sentiment = Math.round((sentiment + Number.EPSILON) * 10) / 10;
  if (Object.is(sentiment, -0)) sentiment = 0;

  let urgency = "LOW";

  if (painCategory === "FOOD_COLD") {
    urgency = severe || any(staleTerms) ? "HIGH" : "MEDIUM";
  } else if (painCategory === "DELIVERY_DELAY") {
    urgency = severe ? "HIGH" : "MEDIUM";
  } else if (painCategory === "SERVICE_RUDE") {
    urgency = containsAny(["threatened", "yelled", "shouted", "insulting", "worst"])
      ? "HIGH"
      : "MEDIUM";
  } else if (painCategory === "PRICE_HIGH") {
    urgency = containsAny(["scam", "fraud", "hidden fee", "hidden charge"])
      ? "HIGH"
      : "MEDIUM";
  } else if (sentiment <= -0.8) {
    urgency = "HIGH";
  } else if (sentiment <= -0.4) {
    urgency = "MEDIUM";
  }

  return {
    sentiment,
    painCategory,
    urgency
  };
}

export { execute };