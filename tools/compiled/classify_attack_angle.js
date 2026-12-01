// Auto-compiled by Morphic Engine
// Tool: classify_attack_angle
// Description: Map pain category strings to high-converting psychological outreach angles.
// Compiled at: 2026-10-19T12:52:45.005Z

async function execute(input) {
  const category = typeof input === "string"
    ? input.trim().toUpperCase()
    : typeof input?.category === "string"
      ? input.category.trim().toUpperCase()
      : "GENERAL";

  const mappings = {
    COLD_FOOD_DELAY: {
      angle: "PAIN_AGITATION",
      pitchSummary: "Eliminate cold food refunds and delivery chaos."
    },
    RUDE_SERVICE: {
      angle: "SOCIAL_PROOF",
      pitchSummary: "Show how top local competitors maintain 4.8-star service."
    },
    GENERAL: {
      angle: "ROI_DIRECT",
      pitchSummary: "Boost monthly profit margins by 15%."
    }
  };

  return mappings[category] || mappings.GENERAL;
}

if (typeof module !== "undefined") {
  module.exports = { execute };
}

export { execute };