/* FixAFlood document renderer, shared by the Pro Portal and the customer signing page.
   Template markup (one line per row):
     # Title   ## Section   ### Sub-heading   - bullet   --- (line)   | table | row |   **bold**
     {{merge_key}}           filled from the company profile, the lead, the estimate or document settings
     [[text:Label]]          the company fills it before sending (types: text long date money number check rating)
     [[ask text:Label]]      the customer fills it when signing (add * after the label to make it required)
     [[initials]]            customer initials box
   A line that is only {{moisture_readings}}, {{atmospheric_readings}}, {{equipment_list}} or a multi-line
   document setting (like a rate sheet) becomes a full block. */
(function(){
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const slug = s => String(s||'').toLowerCase().replace(/\*$/,'').replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'').slice(0,60) || 'field';
  const money = n => n==null||n==='' ? '' : '$' + Number(n).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  const fdate = d => { if (!d) return ''; const x = /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(d+'T12:00:00') : new Date(d); return isNaN(x) ? String(d) : x.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}); };
  const FIELD_RE = /\[\[(ask\s+)?(text|long|date|money|number|check|rating|initials)(?::([^\]]*))?\]\]/g;
  const LEAD_KEYS = ['date_of_loss','property_type','insurance_company','claim_number','policy_number','adjuster_name','adjuster_phone','adjuster_email','tpa'];

  function fields(body){
    const out = []; const seen = {};
    String(body||'').replace(FIELD_RE, (m, ask, type, label) => {
      label = (label||'').trim(); const key = type === 'initials' ? 'initials' : slug(label);
      if (!seen[key]){ seen[key] = 1; out.push({ key, type, label: label.replace(/\*$/,''), customer: !!ask || type === 'initials', required: /\*$/.test(label) }); }
      return m; });
    return out;
  }

  function mergeMap(ctx){
    const c = ctx.company||{}, l = ctx.lead||{}, e = ctx.estimate||{}, d = ctx.document||{}, s = c.settings||{};
    const name = ((l.first_name||'')+' '+(l.last_name||'')).trim();
    const m = {
      today: fdate(new Date()), document_date: fdate(d.created_at || new Date()),
      customer_name: name, customer_first_name: l.first_name||'', customer_email: l.email||'', customer_phone: l.phone||'',
      property_address: [l.address, l.zip].filter(Boolean).join(' '), damage_type: l.damage_type||'', team_members: l.assigned_to||'',
      date_of_loss: fdate(l.date_of_loss), property_type: l.property_type||'', insurance_company: l.insurance_company||'',
      claim_number: l.claim_number||'', policy_number: l.policy_number||'', adjuster_name: l.adjuster_name||'',
      adjuster_phone: l.adjuster_phone||'', adjuster_email: l.adjuster_email||'', tpa: l.tpa||'',
      company_name: c.name||'', company_phone: c.phone||'', company_email: c.email||'', company_website: c.website||'',
      company_address: [c.address_line, [c.city, c.state].filter(Boolean).join(', '), c.zip].filter(Boolean).join(', '),
      company_license: c.license_info||'', company_iicrc: c.iicrc_firm||'', company_insurance: c.insurance_info||'',
      estimate_no: e.estimate_no||'', estimate_total: e.total!=null ? money(e.total) : '', estimate_date: e.created_at ? fdate(e.created_at) : ''
    };
    Object.keys(s).forEach(k => { if (s[k] != null && s[k] !== '') m[k] = String(s[k]); });
    return m;
  }

  function blockMerge(key, ctx){
    const t = (head, rows) => '<table class="fd-t"><thead><tr>'+head.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'
      + (rows.length ? rows.map(r=>'<tr>'+r.map(v=>'<td>'+esc(v)+'</td>').join('')+'</tr>').join('') : '<tr><td colspan="'+head.length+'" class="fd-muted">None recorded</td></tr>') + '</tbody></table>';
    if (key === 'moisture_readings') return t(['Room','Location','Material','Reading','Dry standard','Taken'],
      (ctx.moisture||[]).map(r=>[r.room||'', r.location||'', r.material||'', r.reading, r.dry_standard ?? '', fdate(r.taken_at)]));
    if (key === 'atmospheric_readings') return t(['Location','Temp °F','RH %','GPP','Taken'],
      (ctx.atmosphere||[]).map(r=>[r.location||'', r.temp_f, r.rh, (r.gpp ?? ''), fdate(r.taken_at)]));
    if (key === 'equipment_list') return t(['Equipment','Qty','Room','Placed','Removed'],
      (ctx.equipment||[]).map(r=>[r.equipment, r.quantity, r.room||'', fdate(r.placed_on), fdate(r.removed_on)]));
    if (key === 'change_order_items'){
      const ch = ctx.change;
      if (!ch) return '<p class="fd-muted">Link the original and revised estimates to list the changes here.</p>';
      const n = v => v == null ? '' : (Math.round(Number(v)*100)/100).toString(), sgn = v => (Number(v) >= 0 ? '+' : '-') + money(Math.abs(Number(v)));
      const rows = (ch.lines||[]).map(r => '<tr><td>'+esc(r.change === 'added' ? 'Added' : r.change === 'removed' ? 'Removed' : 'Changed')+'</td><td>'+esc(r.description)+(r.section?'<div class="fd-muted" style="font-size:11px">'+esc(r.section)+'</div>':'')+'</td>'
        + '<td>'+(r.base_qty != null ? n(r.base_qty)+' '+esc(r.unit||'')+' @ '+money(r.base_price) : '')+'</td><td>'+(r.new_qty != null ? n(r.new_qty)+' '+esc(r.unit||'')+' @ '+money(r.new_price) : '')+'</td><td style="text-align:right;white-space:nowrap">'+sgn(r.diff)+'</td></tr>').join('');
      return '<table class="fd-t"><thead><tr><th>Change</th><th>Item</th><th>Original (est. '+esc(ch.base_no||'')+')</th><th>Revised (est. '+esc(ch.new_no||'')+')</th><th style="text-align:right">Amount</th></tr></thead><tbody>'
        + (rows || '<tr><td colspan="5" class="fd-muted">No line items changed</td></tr>')
        + '<tr><td colspan="4"><b>Original contract total</b></td><td style="text-align:right">'+money(ch.base_total)+'</td></tr>'
        + '<tr><td colspan="4"><b>Revised contract total</b> (includes overhead, profit and tax)</td><td style="text-align:right"><b>'+money(ch.new_total)+'</b></td></tr>'
        + '<tr><td colspan="4"><b>Net change</b></td><td style="text-align:right"><b>'+sgn(ch.difference)+'</b></td></tr></tbody></table>';
    }
    if (key === 'moisture_charts') return moistureCharts(ctx);
    if (key === 'atmosphere_chart') return atmosphereChart(ctx);
    if (key === 'drying_summary') return dryingSummary(ctx);
    if (key === 'review_links'){
      const links = reviewLinks(ctx);
      if (!links.length) return null;
      return '<div class="fd-reviews">'+links.map(l=>'<a href="'+esc(l.url)+'" target="_blank" rel="noopener">'+esc(l.label)+'</a>').join('')+'</div>';
    }
    return null;
  }

  // ---- Drying report charts (same math as the Pro Portal job file) ----
  const DAY = 86400000;
  const lossT0 = (ctx, firstAt) => { const l = ctx.lead||{}; if (l.date_of_loss){ const [y,m,d] = String(l.date_of_loss).slice(0,10).split('-').map(Number); return new Date(y, m-1, d).getTime(); }
    if (!firstAt) return null; const f = new Date(firstAt); return new Date(f.getFullYear(), f.getMonth(), f.getDate()).getTime(); };
  const pctAt = (p, d) => { if (d <= 0) return p[0]; const i = Math.floor(d); if (i >= p.length - 1) return p[p.length-1]; return p[i] + (p[i+1]-p[i])*(d-i); };
  function svgFrame(maxD, maxY, t0){
    const W = 340, H = 140, L = 30, R = 8, T = 8, B = 22;
    const x = d => L + (W-L-R)*d/maxD, y = v => T + (H-T-B)*(1 - v/maxY);
    let g = '<svg viewBox="0 0 '+W+' '+H+'" style="width:100%;max-width:560px;height:auto;display:block">';
    for (let i = 0; i <= 4; i++){ const v = maxY*i/4; g += '<line x1="'+L+'" x2="'+(W-R)+'" y1="'+y(v)+'" y2="'+y(v)+'" stroke="#e6ebf1"/><text x="'+(L-4)+'" y="'+(y(v)+3)+'" font-size="9" text-anchor="end" fill="#6b7385">'+(Math.round(v*10)/10)+'</text>'; }
    for (let d = 0; d <= Math.floor(maxD); d++) g += '<text x="'+x(d)+'" y="'+(H-6)+'" font-size="9" text-anchor="middle" fill="#6b7385">Day '+(d+1)+' · '+new Date(t0+d*DAY).toLocaleDateString('en-US',{month:'numeric',day:'numeric'})+'</text>';
    return { g, x, y, W, R };
  }
  function moistureCharts(ctx){
    const pts = (ctx.points||[]).filter(p => (p.readings||[]).length);
    if (!pts.length) return '<p class="fd-muted">No moisture readings recorded.</p>';
    return pts.map(p => {
      const rs = p.readings, D = p.dry_standard == null ? null : Number(p.dry_standard), pc = (p.target_pcts && p.target_pcts.length ? p.target_pcts : [100,80,75]).map(Number);
      const t0 = Math.min(lossT0(ctx, rs[0].taken_at) ?? Infinity, new Date(rs[0].taken_at).getTime()), dd = r => (new Date(r.taken_at).getTime() - t0)/DAY, s0 = dd(rs[0]), S = Number(rs[0].reading);
      const maxD = Math.max(2, ...rs.map(dd), s0 + pc.length - 1) + 0.3, maxY = Math.max(1, ...rs.map(r=>Number(r.reading)), D ?? 0) * 1.15;
      const f = svgFrame(maxD, maxY, t0); let g = f.g;
      const tgt = d => { const v = S*pctAt(pc, d - s0)/100; return D == null ? v : Math.max(D, v); };
      if (D != null) g += '<line x1="30" x2="'+(f.W-f.R)+'" y1="'+f.y(D)+'" y2="'+f.y(D)+'" stroke="#15803d" stroke-dasharray="4 3"/>';
      let path = ''; for (let i = 0; i <= 40; i++){ const d = s0 + (maxD - s0)*i/40; path += (i?'L':'M')+f.x(d).toFixed(1)+' '+f.y(tgt(d)).toFixed(1); }
      g += '<path d="'+path+'" fill="none" stroke="#9aa6b8" stroke-width="1.5" stroke-dasharray="5 4"/>';
      g += '<polyline fill="none" stroke="#00264d" stroke-width="2" points="'+rs.map(r=>f.x(dd(r)).toFixed(1)+','+f.y(Number(r.reading)).toFixed(1)).join(' ')+'"/>';
      rs.forEach(r => { const c = D != null && Number(r.reading) <= D ? '#15803d' : '#00264d'; g += '<circle cx="'+f.x(dd(r)).toFixed(1)+'" cy="'+f.y(Number(r.reading)).toFixed(1)+'" r="3" fill="'+c+'" stroke="'+c+'" stroke-width="1.5"/>'; });
      g += '</svg>';
      const last = rs[rs.length-1], dry = D != null && Number(last.reading) <= D;
      return '<div class="fd-pt"><div><b>'+esc(p.material)+'</b>'+(p.room||p.location?' &middot; '+esc([p.room,p.location].filter(Boolean).join(', ')):'')
        + ' &middot; dry standard '+(D ?? 'not set')+(p.meter?' &middot; '+esc(p.meter):'')+' &middot; <b style="color:'+(dry?'#15803d':'#b42318')+'">'+(dry?'Dry':'Not yet dry')+'</b></div>'+g
        + '<div class="fd-small"><span style="color:#00264d">&#9472;</span> Readings &nbsp; <span style="color:#9aa6b8">- - -</span> Target ('+pc.join('/')+'% of first reading) &nbsp; <span style="color:#15803d">- - -</span> Dry standard</div>'
        + '<table class="fd-t"><thead><tr><th>Day</th><th>Date</th><th>Reading</th></tr></thead><tbody>'+rs.map(r=>'<tr><td>'+(Math.floor((new Date(r.taken_at).getTime()-t0)/DAY)+1)+'</td><td>'+fdate(r.taken_at)+'</td><td>'+r.reading+'</td></tr>').join('')+'</tbody></table></div>';
    }).join('');
  }
  function atmosphereChart(ctx){
    const asc = (ctx.atmosphere_all||[]).filter(r=>r.gpp!=null);
    if (!asc.length) return '<p class="fd-muted">No atmospheric readings recorded.</p>';
    const COL = { 'Outside':'#94a3b8', 'Unaffected area':'#15803d', 'Affected area':'#00264d', 'Dehu exhaust':'#1fb5d6' };
    const t0 = Math.min(lossT0(ctx, asc[0].taken_at) ?? Infinity, new Date(asc[0].taken_at).getTime()), dd = r => (new Date(r.taken_at).getTime()-t0)/DAY;
    const maxD = Math.max(2, ...asc.map(dd)) + 0.3, maxY = Math.max(10, ...asc.map(r=>Number(r.gpp))) * 1.15;
    const f = svgFrame(maxD, maxY, t0); let g = f.g;
    const locs = [...new Set(asc.map(r=>r.location))];
    locs.forEach(loc => { const rs = asc.filter(r=>r.location===loc), c = COL[loc] || '#b45309';
      g += '<polyline fill="none" stroke="'+c+'" stroke-width="2" points="'+rs.map(r=>f.x(dd(r)).toFixed(1)+','+f.y(Number(r.gpp)).toFixed(1)).join(' ')+'"/>';
      rs.forEach(r => g += '<circle cx="'+f.x(dd(r)).toFixed(1)+'" cy="'+f.y(Number(r.gpp)).toFixed(1)+'" r="3" fill="'+c+'" stroke="'+c+'" stroke-width="1.5"/>'); });
    g += '</svg>';
    const aff = asc.filter(r=>r.location==='Affected area'), dex = asc.filter(r=>r.location==='Dehu exhaust'), gd = [];
    aff.forEach(a => { const e = dex.find(r => Math.floor(dd(r)) === Math.floor(dd(a))); if (e) gd.push([Math.floor(dd(a))+1, fdate(a.taken_at), Number(a.gpp), Number(e.gpp), Math.round((Number(a.gpp)-Number(e.gpp))*10)/10, a.is_default || e.is_default]); });
    return g + '<div class="fd-small">' + locs.map(l=>'<span style="color:'+(COL[l]||'#b45309')+'">&#9472;</span> '+esc(l)).join(' &nbsp; ') + ' (GPP)</div>'
      + (gd.length ? '<table class="fd-t"><thead><tr><th>Day</th><th>Date</th><th>Affected GPP</th><th>Dehu exhaust GPP</th><th>Grain depression</th></tr></thead><tbody>'
        + gd.map(r=>'<tr><td>'+r[0]+'</td><td>'+r[1]+'</td><td>'+r[2]+'</td><td>'+r[3]+'</td><td><b>'+r[4]+'</b>'+'</td></tr>').join('') + '</tbody></table>' : '');
  }
  function dryingSummary(ctx){
    const pts = (ctx.points||[]).filter(p => (p.readings||[]).length);
    const dryN = pts.filter(p => p.dry_standard != null && Number(p.readings[p.readings.length-1].reading) <= Number(p.dry_standard)).length;
    const all = pts.flatMap(p => p.readings), first = all.length ? all.reduce((a,r)=>r.taken_at<a?r.taken_at:a, all[0].taken_at) : null, last = all.length ? all.reduce((a,r)=>r.taken_at>a?r.taken_at:a, all[0].taken_at) : null;
    const t0 = lossT0(ctx, first), days = first ? Math.floor((new Date(last).getTime() - (t0 ?? new Date(first).getTime()))/DAY) + 1 : 0;
    const eq = (ctx.equipment||[]), eqDays = eq.reduce((a,r)=>a + r.quantity * Math.max(1, Math.round(((r.removed_on ? new Date(r.removed_on) : new Date()) - new Date(r.placed_on))/DAY) + (r.removed_on?0:1)), 0);
    return '<table class="fd-t"><tbody>'
      + '<tr><th>Monitoring points</th><td>'+pts.length+' ('+dryN+' at dry standard)</td></tr>'
      + '<tr><th>Readings taken</th><td>'+(first ? fdate(first)+' to '+fdate(last) : 'None')+'</td></tr>'
      + '<tr><th>Drying days (from date of loss)</th><td>'+days+'</td></tr>'
      + '<tr><th>Equipment days</th><td>'+eqDays+' across '+eq.length+' placements</td></tr>'
      + '<tr><th>Status</th><td><b>'+(pts.length && dryN === pts.length ? 'All monitored materials at dry standard' : 'Drying in progress')+'</b></td></tr></tbody></table>';
  }


  // ---- Invoice (shared by the portal, the invoice page and job packages) ----
  function renderInvoice(x){
    const i = x.invoice || {}, c = x.company || {}, cu = x.customer || {}, sec = {};
    (x.lines||[]).forEach(r => (sec[r.section || 'Items'] = sec[r.section || 'Items'] || []).push(r));
    const bal = Number(i.total||0) - Number(i.amount_paid||0);
    const head = '<div class="fd-head">'+(c.logo_url ? '<img src="'+esc(c.logo_url)+'" alt="'+esc(c.name)+'">' : '<b class="fd-co">'+esc(c.name)+'</b>')
      + '<div class="fd-addr">'+esc(c.name||'')+'<br>'+esc([c.address_line,[c.city,c.state].filter(Boolean).join(', '),c.zip].filter(Boolean).join(', '))+'<br>'+esc([c.phone,c.email].filter(Boolean).join(' · '))+(c.license_info?'<br>'+esc(c.license_info):'')+'</div></div>';
    const meta = '<div style="display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:10px"><div><h1 class="fd-h1" style="margin:0">Invoice '+esc(i.invoice_no||'')+'</h1>'
      + '<div class="fd-small">Issued '+fdate(i.issued_on)+(i.due_on?' &middot; Due '+fdate(i.due_on):'')+(i.estimate_no?' &middot; Per estimate '+esc(i.estimate_no):'')+'</div></div>'
      + '<div style="text-align:right"><div class="fd-k">Balance due</div><div style="font-size:24px;font-weight:800;color:'+(bal <= 0 ? '#15803d' : '#00264d')+'">'+money(Math.max(0, bal))+'</div>'+(bal <= 0 && Number(i.total) > 0 ? '<div style="color:#15803d;font-weight:700">PAID</div>' : '')+'</div></div>'
      + '<table class="fd-t"><tbody><tr><th>Bill to</th><td>'+esc(cu.name||'')+(cu.email?'<br>'+esc(cu.email):'')+(cu.phone?'<br>'+esc(cu.phone):'')+'</td><th>Property</th><td>'+esc([cu.address, cu.zip].filter(Boolean).join(' '))
      + (cu.claim_number?'<br>Claim '+esc(cu.claim_number):'')+(cu.insurance_company?'<br>'+esc(cu.insurance_company):'')+(cu.date_of_loss?'<br>Date of loss '+fdate(cu.date_of_loss):'')+'</td></tr></tbody></table>';
    const lines = '<table class="fd-t"><thead><tr><th>Description</th><th>Qty</th><th>Unit</th><th style="text-align:right">Price</th><th style="text-align:right">Amount</th></tr></thead><tbody>'
      + Object.entries(sec).map(([s2, rs]) => '<tr><td colspan="5" style="background:#eef3f8;font-weight:700">'+esc(s2)+'</td></tr>' + rs.map(r => '<tr><td>'+esc(r.description)+'</td><td>'+(Math.round(Number(r.qty)*100)/100)+'</td><td>'+esc(r.unit||'')+'</td><td style="text-align:right">'+money(r.unit_price)+'</td><td style="text-align:right">'+money(Number(r.qty)*Number(r.unit_price))+'</td></tr>').join('')).join('')
      + '</tbody></table>';
    const row = (k, v, b) => '<div style="display:flex;justify-content:space-between;padding:3px 0'+(b?';font-weight:800;font-size:16px;border-top:2px solid #14213d;margin-top:4px;padding-top:6px':'')+'"><span>'+k+'</span><span>'+v+'</span></div>';
    const pays = (x.payments||[]);
    const tot = '<div style="max-width:340px;margin:10px 0 0 auto">' + row('Subtotal', money(i.subtotal))
      + (Number(i.op_amount) ? row('Overhead and profit ('+i.op_pct+'%)', money(i.op_amount)) : '') + (Number(i.tax_amount) ? row('Tax ('+i.tax_pct+'%)', money(i.tax_amount)) : '')
      + row('Invoice total', money(i.total), true)
      + pays.map(p => row('Payment '+fdate(p.paid_on)+(p.method?' ('+esc(p.method)+')':''), '-'+money(p.amount))).join('')
      + (pays.length ? row('Balance due', money(Math.max(0, bal)), true) : '') + '</div>';
    return '<div class="fd">'+head+meta+lines+tot
      + (i.payment_instructions ? '<h2 class="fd-h2">How to pay</h2><p style="white-space:pre-wrap">'+esc(i.payment_instructions)+'</p>' : '')
      + (i.terms ? '<h2 class="fd-h2">Terms</h2><p style="white-space:pre-wrap">'+esc(i.terms)+'</p>' : '')
      + (i.notes ? '<p style="white-space:pre-wrap">'+esc(i.notes)+'</p>' : '')
      + '<p class="fd-small" style="margin-top:16px">Thank you for choosing '+esc(c.name||'us')+'. Questions about this invoice? '+esc([c.phone, c.email].filter(Boolean).join(' or '))+'</p></div>';
  }

  // Review sites from the company's document settings (shown to every customer the same way)
  function reviewLinks(ctx){
    const st = (ctx.company && ctx.company.settings) || {}, ok = u => /^https?:\/\//i.test(String(u||'').trim());
    return [["google_review_url", "Review us on Google"], ["yelp_url", "Review us on Yelp"], ["facebook_url", "Review us on Facebook"], ["bbb_url", "Review us on the BBB"], ["angi_url", "Review us on Angi"], ["homeadvisor_url", "Review us on HomeAdvisor"], ["nextdoor_url", "Recommend us on Nextdoor"], ["houzz_url", "Review us on Houzz"], ["thumbtack_url", "Review us on Thumbtack"],['other_review_url', st.other_review_label || 'Leave a review']]
      .filter(x => ok(st[x[0]])).map(x => ({ url: String(st[x[0]]).trim(), label: x[1] }));
  }

  // opts: { mode: 'prepare' | 'sign' | 'final' | 'preview', values, answers, initials }
  function render(ctx, opts){
    opts = opts || {}; const mode = opts.mode || 'final';
    const d = ctx.document || {}, values = Object.assign({}, d.values || {}, opts.values || {});
    const sig = ctx.signature || {}, answers = Object.assign({}, sig.customer_values || {}, opts.answers || {});
    const initials = opts.initials != null ? opts.initials : (sig.initials || '');
    const merges = mergeMap(ctx);
    const leadVal = k => LEAD_KEYS.includes(k) ? (k === 'date_of_loss' ? (ctx.lead||{})[k] || '' : (ctx.lead||{})[k] || '') : '';

    function field(ask, type, label){
      label = (label||'').trim(); const req = /\*$/.test(label); label = label.replace(/\*$/,'');
      const key = type === 'initials' ? 'initials' : slug(label), customer = !!ask || type === 'initials';
      if (type === 'initials'){
        if (mode === 'prepare' || mode === 'preview') return '<span class="fd-ini fd-pending">Initials</span>';
        return '<span class="fd-ini" data-ini>'+esc(initials || (mode === 'sign' ? '' : ''))+'</span>';
      }
      let v = customer ? answers[key] : (values[key] != null && values[key] !== '' ? values[key] : leadVal(key));
      const editable = (customer && mode === 'sign') || (!customer && mode === 'prepare');
      const who = customer ? 'customer' : 'staff', attrs = ' data-key="'+esc(key)+'" data-who="'+who+'"'+(req?' data-req="1"':'')+' aria-label="'+esc(label)+'"';
      if (type === 'check'){
        if (editable) return '<label class="fd-ck"><input type="checkbox"'+attrs+(v===true||v==='true'?' checked':'')+'> '+esc(label)+'</label>';
        return '<span class="fd-ck">'+(v===true||v==='true'?'&#9745;':'&#9744;')+' '+esc(label)+'</span>';
      }
      if (type === 'rating'){
        if (editable) return '<span class="fd-rate"'+attrs+'>'+[1,2,3,4,5,6,7,8,9,10].map(n=>'<label><input type="radio" name="r_'+esc(key)+'" value="'+n+'"'+(String(v)===String(n)?' checked':'')+'><span>'+n+'</span></label>').join('')+'<span class="fd-rate-k">1 = strongly disagree &middot; 10 = strongly agree</span></span>';
        return '<span class="fd-rate-v">'+(v ? '<b>'+esc(v)+'</b> / 10' : (customer && mode !== 'final' ? '<i class="fd-pending">Customer rates 1 to 10</i>' : '<span class="fd-blank" style="min-width:60px">&nbsp;</span> / 10'))+'</span>';
      }
      if (editable){
        const ph = esc(label);
        if (type === 'long') return '<textarea class="fd-in fd-long" rows="3" placeholder="'+ph+'"'+attrs+'>'+esc(v||'')+'</textarea>';
        const it = type === 'date' ? 'date' : (type === 'money' || type === 'number') ? 'number" step="0.01' : 'text';
        return (type==='money'?'$':'')+'<input class="fd-in'+(type==='money'||type==='number'?' fd-num':'')+'" type="'+it+'" placeholder="'+ph+'" value="'+esc(v||'')+'"'+attrs+'>';
      }
      if (v == null || v === '') {
        if (customer && (mode === 'prepare' || mode === 'preview')) return '<span class="fd-pending">['+esc(label)+': customer fills in]</span>';
        if (!customer && mode === 'preview') return '<span class="fd-pending">['+esc(label)+']</span>';
        return '<span class="fd-blank">&nbsp;</span>';
      }
      const shown = type === 'date' ? fdate(v) : type === 'money' ? money(v) : v;
      return '<span class="fd-val'+(type==='long'?' fd-pre':'')+'">'+esc(shown)+'</span>';
    }

    function inline(text){
      let h = esc(text);
      h = h.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/g, (m, k) => {
        const v = merges[k];
        if (v == null || v === '') return mode === 'prepare' || mode === 'preview' ? '<span class="fd-missing">['+k+']</span>' : '<span class="fd-blank">&nbsp;</span>';
        return '<span class="fd-merge">'+esc(v).replace(/\n/g,'<br>')+'</span>';
      });
      h = h.replace(/\[\[(ask\s+)?(text|long|date|money|number|check|rating|initials)(?::([^\]]*))?\]\]/g, (m, a, t, lab) => field(a, t, (lab||'').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"')));
      h = h.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
      return h;
    }

    function blocks(src, depth){
      const lines = String(src||'').replace(/\r/g,'').split('\n'); let out = '', para = [], list = [], table = [];
      const flushP = () => { if (para.length){ out += '<p>'+para.map(inline).join('<br>')+'</p>'; para = []; } };
      const flushL = () => { if (list.length){ out += '<ul>'+list.map(x=>'<li>'+inline(x)+'</li>').join('')+'</ul>'; list = []; } };
      const flushT = () => { if (table.length){
        const rows = table.map(r => r.replace(/^\s*\|/,'').replace(/\|\s*$/,'').split('|').map(c=>c.trim()));
        let head = null; if (rows.length > 1 && rows[1].every(c => /^:?-{2,}:?$/.test(c))){ head = rows[0]; rows.splice(0,2); }
        out += '<table class="fd-t">'+(head?'<thead><tr>'+head.map(c=>'<th>'+inline(c)+'</th>').join('')+'</tr></thead>':'')
          + '<tbody>'+rows.map(r=>'<tr>'+r.map(c=>'<td>'+inline(c)+'</td>').join('')+'</tr>').join('')+'</tbody></table>'; table = []; } };
      const flush = () => { flushP(); flushL(); flushT(); };
      for (const raw of lines){
        const line = raw.trimEnd(), t = line.trim();
        const only = t.match(/^\{\{\s*([a-z0-9_]+)\s*\}\}$/);
        if (only){
          const b = blockMerge(only[1], ctx);
          if (b){ flush(); out += b; continue; }
        if (only[1] === 'review_links'){ flush(); out += (mode === 'prepare' || mode === 'preview') ? '<p><span class="fd-missing">[review links: add your Google, Yelp and other review pages in Forms, Document settings]</span></p>' : ''; continue; }
          const v = merges[only[1]];
          if (v && /\n/.test(v) && depth < 2){ flush(); out += blocks(v, depth + 1); continue; }
        }
        if (/^\|/.test(t)){ flushP(); flushL(); table.push(t); continue; } else flushT();
        if (!t){ flush(); continue; }
        if (/^---+$/.test(t)){ flush(); out += '<hr>'; continue; }
        const h = t.match(/^(#{1,3})\s+(.*)$/);
        if (h){ flush(); const n = h[1].length; out += '<h'+n+' class="fd-h'+n+'">'+inline(h[2])+'</h'+n+'>'; continue; }
        if (/^[-*]\s+/.test(t)){ flushP(); list.push(t.replace(/^[-*]\s+/,'')); continue; }
        if (/^\d+[.)]\s/.test(t)) flushP();
        flushL(); para.push(t);
      }
      flush(); return out;
    }

    const c = ctx.company || {};
    const head = '<div class="fd-head">'+(c.logo_url ? '<img src="'+esc(c.logo_url)+'" alt="'+esc(c.name)+'">' : '<b class="fd-co">'+esc(c.name)+'</b>')
      + '<div class="fd-addr">'+esc(c.name||'')+'<br>'+esc([c.address_line,[c.city,c.state].filter(Boolean).join(', '),c.zip].filter(Boolean).join(', '))
      + '<br>'+esc([c.phone,c.email].filter(Boolean).join(' · '))+(c.license_info||c.iicrc_firm ? '<br>'+esc([c.license_info, c.iicrc_firm ? 'IICRC '+c.iicrc_firm : ''].filter(Boolean).join(' · ')) : '')+'</div></div>';
    const party = opts.party || 'Customer', noSign = d.kind === 'drying_report';
    let foot = '<div class="fd-sigs">';
    if (d.company_signs){
      foot += '<div class="fd-sig"><div class="fd-k">'+esc(c.name||'Contractor')+'</div>'
        + (d.company_signed_at ? '<div class="fd-esig">'+esc(d.company_signer_name||'')+'</div><div class="fd-small">'+esc([d.company_signer_name, d.company_signer_title].filter(Boolean).join(', '))+' &middot; signed electronically '+fdate(d.company_signed_at)+'</div>'
          : '<div class="fd-small fd-pending">Signed by '+esc(c.name||'the sender')+' when this document is sent</div>') + '</div>';
    }
    if (sig.action === 'signed' && mode === 'final'){
      foot += '<div class="fd-sig"><div class="fd-k">'+esc(party)+'</div>'+(sig.signature_png ? '<img src="'+esc(sig.signature_png)+'" alt="Signature">' : '')
        + '<div class="fd-small">'+esc(sig.signer_name||'')+(sig.signer_title?', '+esc(sig.signer_title):'')+(sig.signer_email?' &middot; '+esc(sig.signer_email):'')+' &middot; '+new Date(sig.created_at).toLocaleString()+'</div></div>';
    } else if (sig.action === 'declined' && mode === 'final'){
      foot += '<div class="fd-sig"><div class="fd-k">'+esc(party)+'</div><div class="fd-small">Declined by '+esc(sig.signer_name||party)+' on '+fdate(sig.created_at)+(sig.reason?': '+esc(sig.reason):'')+'</div></div>';
    } else if (mode !== 'sign'){
      foot += '<div class="fd-sig"><div class="fd-k">'+esc(party)+'</div><div class="fd-small fd-pending">'+esc(party)+' signs online</div></div>';
    }
    foot += '</div>';
    if (noSign) foot = '';
    return '<div class="fd">'+head+blocks(d.body, 0)+foot+'</div>';
  }

  // Read the inputs back out of a rendered document
  function collect(root, who){
    const out = {};
    root.querySelectorAll('[data-who="'+who+'"]').forEach(el => {
      const k = el.dataset.key;
      if (el.classList.contains('fd-rate')){ const r = el.querySelector('input:checked'); out[k] = r ? Number(r.value) : ''; }
      else if (el.type === 'checkbox') out[k] = el.checked;
      else out[k] = el.value;
    });
    return out;
  }
  function missing(root, who){
    const miss = [];
    root.querySelectorAll('[data-who="'+who+'"][data-req]').forEach(el => {
      const empty = el.classList.contains('fd-rate') ? !el.querySelector('input:checked') : el.type === 'checkbox' ? !el.checked : !String(el.value||'').trim();
      if (empty) miss.push(el.getAttribute('aria-label'));
    });
    return miss;
  }

  const css = '.fd{font-family:Arial,Helvetica,sans-serif;color:#14213d;line-height:1.5;font-size:14px}'
    + '.fd-head{display:flex;justify-content:space-between;gap:16px;align-items:flex-start;border-bottom:2px solid #14213d;padding-bottom:10px;margin-bottom:14px}'
    + '.fd-head img{max-height:64px;max-width:240px}.fd-co{font-size:20px}.fd-addr{text-align:right;font-size:11.5px;color:#4b5a70}'
    + '.fd-h1{font-size:22px;margin:6px 0 10px}.fd-h2{font-size:15px;margin:18px 0 6px;padding:4px 8px;background:#eef3f8;border-radius:4px}.fd-h3{font-size:14px;margin:12px 0 4px}'
    + '.fd p{margin:6px 0}.fd ul{margin:6px 0 6px 18px;padding:0}.fd hr{border:none;border-top:1px solid #cdd6e1;margin:14px 0}'
    + '.fd-t{width:100%;border-collapse:collapse;margin:8px 0;font-size:12.5px}.fd-t th,.fd-t td{border:1px solid #d5dde7;padding:4px 6px;text-align:left;vertical-align:top}.fd-t th{background:#f3f6fa}'
    + '.fd-val{border-bottom:1px solid #14213d;padding:0 4px;font-weight:600}.fd-pre{white-space:pre-wrap;display:inline-block}'
    + '.fd-blank{display:inline-block;min-width:140px;border-bottom:1px solid #14213d}.fd-merge{font-weight:600}'
    + '.fd-missing{color:#b42318;background:#fdecec;padding:0 3px;border-radius:3px}.fd-pending{color:#6b7385;font-style:italic}'
    + '.fd-in{border:1px solid #9fb3c8;border-radius:5px;padding:3px 6px;font:inherit;background:#fffbe6;min-width:160px}.fd-num{width:120px;min-width:0}.fd-long{width:100%;display:block}'
    + '.fd-ck{display:inline-block;margin-right:14px}'
    + '.fd-rate{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0 4px}.fd-rate label{position:relative;cursor:pointer}.fd-rate input{position:absolute;opacity:0;width:1px;height:1px}'
    + '.fd-rate label span{display:inline-block;width:38px;height:38px;line-height:36px;text-align:center;border:1px solid #9fb3c8;border-radius:8px;background:#fffbe6;font-weight:700}'
    + '.fd-rate input:checked+span{background:#00264d;color:#fff;border-color:#00264d}.fd-rate input:focus-visible+span{outline:2px solid #1fb5d6}'
    + '.fd-rate-k{flex-basis:100%;font-size:11.5px;color:#6b7385}.fd-rate-v{display:block;margin:4px 0 2px}'
    + '.fd-ini{display:inline-block;min-width:54px;height:24px;border:1px solid #14213d;border-radius:3px;text-align:center;font-family:"Brush Script MT",cursive;font-size:18px;line-height:22px;vertical-align:middle;margin:0 4px}'
    + '.fd-sigs{display:flex;gap:24px;flex-wrap:wrap;margin-top:24px;border-top:1px solid #cdd6e1;padding-top:12px}.fd-sig{flex:1;min-width:240px}'
    + '.fd-sig img{max-width:300px;max-height:100px;display:block;border-bottom:1px solid #14213d}.fd-k{font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:#6b7385}'
    + '.fd-esig{font-family:"Brush Script MT",cursive;font-size:26px;border-bottom:1px solid #14213d;display:inline-block;min-width:220px}.fd-small{font-size:12px;color:#4b5a70}.fd-muted{color:#6b7385}'
    + '.fd label{display:inline-block!important;margin:0!important;font-weight:inherit!important;font-size:inherit!important;color:inherit!important}'
    + '.fd input.fd-in{width:auto!important;min-width:160px;padding:3px 6px!important;border-radius:5px!important}.fd input.fd-num{width:120px!important;min-width:0}.fd textarea.fd-long{width:100%!important;padding:6px!important}'
    + '.fd .fd-ck input{width:18px!important;height:18px!important;vertical-align:middle;margin:0 4px 0 0}'
    + '.fd .fd-rate{display:flex!important}.fd .fd-rate label{display:inline-block!important}.fd .fd-rate input{position:absolute!important;opacity:0!important;width:1px!important;height:1px!important;padding:0!important}'
    + '.fd-pt{border:1px solid #e3e8ef;border-radius:8px;padding:10px 12px;margin:10px 0;page-break-inside:avoid}.fd-t th{white-space:nowrap}'
    + '.fd-reviews{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0}.fd-reviews a{background:#00264d;color:#fff;text-decoration:none;padding:9px 14px;border-radius:8px;font-weight:700;font-size:13.5px}'
    + '@media print{.fd-in{border:none;border-bottom:1px solid #14213d;background:none}}';
  if (!document.getElementById('fd-css')){ const s = document.createElement('style'); s.id = 'fd-css'; s.textContent = css; document.head.appendChild(s); }

  window.FAFDocs = { reviewLinks, render, renderInvoice, fields, collect, missing, mergeMap, slug, LEAD_KEYS, fdate, money };
})();
