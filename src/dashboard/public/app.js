function switchTab(tabId) {
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
  event.target.classList.add('active');
  const panel = document.getElementById(tabId);
  if (panel) panel.classList.add('active');
}

async function postJSON(url, data) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Request failed' }));
    throw new Error(err.error || `HTTP ${res.status}`);
  }
  return res.json();
}

// 1. LeadGen Discovery
document.getElementById('form-discover').onsubmit = async (e) => {
  e.preventDefault();
  const box = document.getElementById('lead-results');
  box.textContent = '🔍 Querying live OpenStreetMap Nominatim GIS records...';

  try {
    const formData = new FormData(e.target);
    const input = {
      query: formData.get('query'),
      city: formData.get('city'),
      limit: Number(formData.get('limit') || 3),
    };
    const res = await postJSON('/api/discover', { input, idempotencyKey: crypto.randomUUID() });
    box.replaceChildren();

    const leads = res.leads || [];
    if (!leads.length) {
      box.textContent = 'No businesses found in that area.';
      return;
    }

    leads.forEach((child, i) => {
      const data = child.result || {};
      const card = document.createElement('div');
      card.style.borderBottom = '1px solid #233454';
      card.style.paddingBottom = '10px';
      card.style.marginBottom = '10px';

      const title = document.createElement('b');
      title.textContent = `${i + 1}. ${data.lead?.businessName || 'Business'} (${data.lead?.city || ''})`;
      card.appendChild(title);

      const stateP = document.createElement('div');
      stateP.textContent = `State: ${data.assessment?.state || 'PROCESSED'} | Angle: ${data.assessment?.angle || 'GENERAL'}`;
      card.appendChild(stateP);

      if (data.lead?.phone) {
        const phone = document.createElement('div');
        phone.textContent = `📞 Phone: ${data.lead.phone}`;
        card.appendChild(phone);
      }

      if (data.draft) {
        const draftPre = document.createElement('div');
        draftPre.style.color = '#94a3b8';
        draftPre.style.marginTop = '4px';
        draftPre.textContent = `Draft: ${data.draft.subject}\n"${data.draft.body}"`;
        card.appendChild(draftPre);
      }

      if (child.status === 'AWAITING_REVIEW' && data.draft && data.lead?.phone) {
        const btn = document.createElement('button');
        btn.className = 'link-btn';
        btn.style.background = '#10b981';
        btn.style.color = '#fff';
        btn.style.border = 'none';
        btn.style.marginTop = '8px';
        btn.style.cursor = 'pointer';
        btn.textContent = '✅ Approve Draft (Unlock WhatsApp)';
        btn.onclick = async () => {
          btn.disabled = true;
          btn.textContent = 'Approving...';
          try {
            const approved = await postJSON(`/api/tasks/${child.id}/decision`, {
              action: 'approve',
              actor: 'operator',
              resultHash: child.result_hash || child.resultHash,
              note: 'Approved via Mission Control Dashboard'
            });
            if (approved.links?.whatsapp) {
              const wa = document.createElement('a');
              wa.href = approved.links.whatsapp;
              wa.target = '_blank';
              wa.className = 'link-btn';
              wa.textContent = '💬 Launch WhatsApp Chat Now';
              card.replaceChild(wa, btn);
            } else {
              btn.textContent = 'Approved ✅';
            }
          } catch (e) {
            btn.textContent = `❌ Error: ${e.message}`;
          }
        };
        card.appendChild(btn);
      } else if (child.links?.whatsapp) {
        const a = document.createElement('a');
        a.href = child.links.whatsapp;
        a.target = '_blank';
        a.className = 'link-btn';
        a.textContent = '💬 Launch WhatsApp Pitch';
        card.appendChild(a);
      }

      box.appendChild(card);
    });
  } catch (err) {
    box.textContent = `❌ Error: ${err.message}`;
  }
};

// 2. HospitalityOS KDS
document.getElementById('form-kds').onsubmit = async (e) => {
  e.preventDefault();
  const box = document.getElementById('kds-results');
  box.textContent = 'Dispatching to kitchen stations...';

  try {
    const table = Number(document.getElementById('kds-table').value || 1);
    const itemNames = document.getElementById('kds-items').value.split(',').map(s => s.trim()).filter(Boolean);
    const items = itemNames.map(name => ({ name, qty: 1 }));

    const res = await postJSON('/api/hospitality/dispatch', {
      orderId: `ORD_${Date.now() % 10000}`,
      tableNumber: table,
      items,
    });

    box.textContent = `✅ Order #${res.orderId} (Table ${res.tableNumber}) Routed:\n` +
      res.dispatches.map(d => ` • ${d.item} -> Station: ${d.station} (Prep: ~${d.estimatedTimeMinutes}m)`).join('\n');
  } catch (err) {
    box.textContent = `❌ Error: ${err.message}`;
  }
};

// 3. HospitalityOS Review Guardian
document.getElementById('form-review').onsubmit = async (e) => {
  e.preventDefault();
  const box = document.getElementById('rev-results');
  box.textContent = 'Analyzing review sentiment & security...';

  try {
    const phone = document.getElementById('rev-phone').value;
    const reviewText = document.getElementById('rev-text').value;

    const res = await postJSON('/api/hospitality/review', {
      customerPhone: phone,
      reviewText,
    });

    box.replaceChildren();
    const summary = document.createElement('div');
    summary.textContent = `Sentiment: ${res.sentiment} | Action: ${res.actionRequired}\n` +
      (res.voucherCode ? `🎟️ Voucher Code: ${res.voucherCode}\nApology: "${res.apologyMessage}"` : res.message);
    box.appendChild(summary);

    if (res.whatsAppLink) {
      const a = document.createElement('a');
      a.href = res.whatsAppLink;
      a.target = '_blank';
      a.className = 'link-btn';
      a.textContent = '💬 Send Voucher via WhatsApp';
      box.appendChild(a);
    }
  } catch (err) {
    box.textContent = `❌ Error: ${err.message}`;
  }
};

// 4. PrintLab Quote Calculator
document.getElementById('form-quote').onsubmit = async (e) => {
  e.preventDefault();
  const box = document.getElementById('quote-results');
  box.textContent = 'Computing mathematical manufacturing quote...';

  try {
    const spec = {
      modelName: document.getElementById('print-name').value,
      material: document.getElementById('print-mat').value,
      weightGrams: Number(document.getElementById('print-weight').value || 50),
      printTimeHours: Number(document.getElementById('print-hours').value || 2),
      quantity: Number(document.getElementById('print-qty').value || 1),
      customerPhone: '+919876543210',
    };

    const quote = await postJSON('/api/printlab/quote', spec);
    box.replaceChildren();

    const pre = document.createElement('div');
    pre.textContent = `📦 Model: ${quote.modelName} (${quote.material})
📊 Breakdown per unit:
  • Raw Material: ₹${quote.breakdown.materialCost}
  • Machine & Power Wear: ₹${quote.breakdown.machineCost}
  • Setup Labor: ₹${quote.breakdown.laborCost}
  • Total Base Cost: ₹${quote.breakdown.baseCost}
💰 Unit Price (45% gross margin): ₹${quote.unitPrice}
🏷️ Total for ${quote.quantity} unit(s): ₹${quote.totalPrice}`;
    box.appendChild(pre);

    if (quote.whatsAppLink) {
      const a = document.createElement('a');
      a.href = quote.whatsAppLink;
      a.target = '_blank';
      a.className = 'link-btn';
      a.textContent = '💬 Send Official Quote via WhatsApp';
      box.appendChild(a);
    }
  } catch (err) {
    box.textContent = `❌ Error: ${err.message}`;
  }
};
