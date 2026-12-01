// Auto-compiled by Morphic Engine
// Tool: generate_outreach_pitch
// Description: Generate hyper-personalized, non-spammy WhatsApp and Email pitch drafts for business leads based on name, angle, and pain points.
// Compiled at: 2026-10-19T13:01:37.298Z

async function execute(input) {
  if (!input || typeof input !== 'object') {
    return {
      whatsapp: '',
      emailSubject: '',
      emailBody: ''
    };
  }

  const rawName = typeof input.name === 'string' ? input.name.trim() : '';
  const name = rawName || 'there';
  const angle = typeof input.angle === 'string' ? input.angle.toUpperCase().trim() : 'DEFAULT';
  const pain = typeof input.pain === 'string' ? input.pain.toUpperCase().trim() : 'DEFAULT';

  const templates = {
    'PAIN_AGITATION_COLD_FOOD_DELAY': {
      whatsapp: `Hi ${name} team, saw recent customer notes on delivery delays. We help kitchens cut wait times by 40%. Worth a 2-min chat?`,
      emailSubject: `Quick fix for delivery bottlenecks at ${name}`,
      emailBody: `Hi team, noticed some recent reviews regarding delivery lag. Our system optimizes dispatch automatically.`
    },
    'SOCIAL_PROOF_RUDE_SERVICE': {
      whatsapp: `Hello ${name} team, saw your dining reviews. We helped 3 nearby bistros elevate service ratings to 4.9 stars. Open to sharing how?`,
      emailSubject: `How nearby bistros maintain 4.9-star service ratings`,
      emailBody: `Hi team, thought you might like to see how local peers streamlined floor staff response times.`
    },
    'PAIN_AGITATION_RUDE_SERVICE': {
      whatsapp: `Hi ${name} team, noticed a few customer comments on floor service delays. We help dining teams improve response times by 35%. Open to a quick chat?`,
      emailSubject: `Improving floor service turnaround at ${name}`,
      emailBody: `Hi team, saw recent guest feedback regarding service speed. We help restaurants optimize staff workflows without extra headcount.`
    },
    'SOCIAL_PROOF_COLD_FOOD_DELAY': {
      whatsapp: `Hello ${name} team, saw your high delivery volume. We helped 4 nearby restaurants cut order fulfillment lag by 30%. Worth comparing notes?`,
      emailSubject: `How nearby kitchens reduced delivery dispatch delays`,
      emailBody: `Hi team, thought you might like to see how neighboring restaurants streamlined dispatch during peak hours.`
    }
  };

  const key = `${angle}_${pain}`;
  if (templates[key]) {
    return templates[key];
  }

  const painDescriptions = {
    COLD_FOOD_DELAY: {
      topic: 'delivery wait times',
      fix: 'dispatch operations'
    },
    RUDE_SERVICE: {
      topic: 'front-of-house service',
      fix: 'guest response workflows'
    },
    HIGH_COMMISSION: {
      topic: 'third-party delivery margins',
      fix: 'direct ordering channels'
    },
    INVENTORY_WASTE: {
      topic: 'kitchen food waste',
      fix: 'inventory tracking'
    }
  };

  const painInfo = painDescriptions[pain] || {
    topic: 'operational bottlenecks',
    fix: 'day-to-day operations'
  };

  if (angle === 'SOCIAL_PROOF') {
    return {
      whatsapp: `Hello ${name} team, noticed your growing reach. We helped 3 similar businesses streamline ${painInfo.topic}. Worth a quick chat?`,
      emailSubject: `How industry peers optimized ${painInfo.topic}`,
      emailBody: `Hi team, thought you might like to see how similar businesses improved their ${painInfo.fix} recently.`
    };
  }

  return {
    whatsapp: `Hi ${name} team, saw some challenges around ${painInfo.topic}. We help teams optimize this by 30%. Worth a 2-min chat?`,
    emailSubject: `Quick fix for ${painInfo.topic} at ${name}`,
    emailBody: `Hi team, noticed recent friction regarding ${painInfo.topic}. Our platform streamlines ${painInfo.fix} automatically.`
  };
}

export { execute };