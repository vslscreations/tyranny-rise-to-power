/* Reusable, read-only Citizen Management workstation. Server RPCs remain the authority boundary. */
(function (root) {
  'use strict';

  const PAGE_SIZE = 50;
  const DAY = 86400000;
  const RPC = Object.freeze({
    directory: 'tec_directory_list', profile: 'tec_profile_overview', finance: 'tec_financial_breakdown',
    transactions: 'tec_financial_transaction_search', activity: 'tec_activity_search', related: 'tec_related_transfer_summary',
    transfers: 'tec_related_transfers', admin: 'tec_administrative_history', inspect: 'tec_inspect_financial_transaction',
  });
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
  const unavailable = (value) => value === null || value === undefined || value === '' ? 'Unavailable' : String(value);
  const money = (value) => value === null || value === undefined || Number.isNaN(Number(value))
    ? 'Unavailable' : new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' }).format(Number(value));
  const date = (value) => value ? new Date(value).toLocaleString() : 'Unavailable';
  const dateInput = (days = 30) => new Date(Date.now() - days * DAY).toISOString().slice(0, 10);
  const transactionLabel = (row) => row.event_kind === 'opening_balance' ? 'Opening balance snapshot' : String(row.transaction_category || 'Cash change').replaceAll('_', ' ');
  const activityLabel = (row) => String(row.activity_type || row.entity_type || 'Recorded activity').replaceAll('_', ' ');

  function mount(rootNode, options) {
    if (!rootNode || !options || typeof options.rpc !== 'function') throw new TypeError('A mount point and RPC adapter are required.');
    const state = {
      route: 'directory', citizenId: null, profile: null, overviewAdmin: [], section: 'overview', error: '', notice: '', loading: false,
      directory: { query: '', sort: 'name', direction: 'asc', status: '', reconciliation: 'all', offset: 0, total: 0, items: [] },
      finances: { query: '', application: 'all', days: 30, offset: 0, total: 0, breakdown: null, rows: [], expanded: null, inspection: null },
      activity: { application: 'all', type: 'all', days: 30, offset: 0, total: 0, rows: [] },
      related: { offset: 0, total: 0, items: [], transfers: [], transfersOffset: 0, transfersTotal: 0 }, admin: { offset: 0, total: 0, items: [] },
    };
    let activeRequest = 0;

    async function call(name, args) {
      const response = await options.rpc(name, args);
      if (response?.error) throw response.error;
      return response?.data ?? response;
    }

    function frame(content) {
      rootNode.innerHTML = `<section class="tec-workstation" aria-label="Citizen Management workstation">
        <header class="tec-workstation-header"><div><span class="tec-eyebrow">TEC · SECURITY INVESTIGATION</span><h2>Citizen Management</h2>
          <p>Review recorded financial and citizen activity. All access is audited.</p></div>
          ${state.route === 'profile' ? `<button type="button" class="tec-button quiet" data-action="back-directory">← Citizen directory</button>` : ''}
        </header>
        ${state.error ? `<div class="tec-alert" role="alert">${esc(state.error)}</div>` : ''}
        ${state.notice ? `<div class="tec-notice" role="status">${esc(state.notice)}</div>` : ''}${content}</section>`;
    }

    function directoryView() {
      const d = state.directory;
      const rows = d.items.map((r) => `<tr><td><button type="button" class="tec-link-button" data-action="open-citizen" data-citizen="${esc(r.citizen_id)}"><strong>${esc(r.public_name)}</strong><small>${r.handle ? '@' + esc(r.handle) : 'No handle'}</small></button></td>
        <td class="tec-mono">${esc(r.citizen_id)}</td><td>${esc(money(r.balance))}</td><td>${esc(date(r.registration_date))}</td>
        <td>${esc(date(r.last_activity))}</td><td>${r.level == null ? 'Unavailable' : `Level ${esc(r.level)} · ${esc(r.total_xp)} XP`}</td>
        <td><span class="tec-status">${esc(unavailable(r.account_status))}</span></td>
        <td><span class="tec-recon ${r.reconciliation_status === 'reconciled' ? 'ok' : r.reconciliation_status === 'discrepancy' ? 'bad' : 'unknown'}">${esc(r.reconciliation_status)}</span></td></tr>`).join('');
      frame(`<div class="tec-toolbar">
        <label class="tec-search"><span>Search citizens</span><input type="search" data-field="directory-query" value="${esc(d.query)}" placeholder="Name, handle or citizen ID"></label>
        <label><span>Account status</span><select data-field="directory-status"><option value="">All</option>${['active','inactive','suspended','banned','pending'].map((x) => `<option ${d.status===x?'selected':''}>${x}</option>`).join('')}</select></label>
        <label><span>Reconciliation</span><select data-field="directory-reconciliation">${[['all','All'],['reconciled','Reconciled'],['discrepancy','Discrepancy'],['unavailable','Unavailable']].map(([v,l])=>`<option value="${v}" ${d.reconciliation===v?'selected':''}>${l}</option>`).join('')}</select></label>
        <label><span>Sort by</span><select data-field="directory-sort">${[['name','Name'],['balance','Balance'],['created_at','Created'],['last_activity','Last activity'],['level','Level']].map(([v,l])=>`<option value="${v}" ${d.sort===v?'selected':''}>${l}</option>`).join('')}</select></label>
        <label><span>Order</span><select data-field="directory-direction"><option value="asc" ${d.direction==='asc'?'selected':''}>Ascending</option><option value="desc" ${d.direction==='desc'?'selected':''}>Descending</option></select></label>
        <button type="button" class="tec-button primary" data-action="search-directory" ${state.loading?'disabled':''}>Search</button>
      </div>
      <div class="tec-table-wrap"><table class="tec-table"><thead><tr><th>Citizen</th><th>Citizen ID</th><th>Balance</th><th>Created</th><th>Last activity</th><th>Progression</th><th>Status</th><th>Reconciliation</th></tr></thead>
        <tbody>${state.loading ? '<tr><td colspan="8" class="tec-empty">Loading citizen records…</td></tr>' : rows || '<tr><td colspan="8" class="tec-empty">No citizens match these filters.</td></tr>'}</tbody></table></div>
      <div class="tec-pagination"><span>${d.total.toLocaleString()} citizens · page ${Math.floor(d.offset / PAGE_SIZE) + 1}</span>
        <div><button type="button" class="tec-button quiet" data-action="directory-prev" ${d.offset===0||state.loading?'disabled':''}>Previous</button>
        <button type="button" class="tec-button quiet" data-action="directory-next" ${d.offset+PAGE_SIZE>=d.total||state.loading?'disabled':''}>Next</button></div></div>`);
    }

    function profileTabs() {
      return `<nav class="tec-tabs" aria-label="Citizen profile sections">${[['overview','Overview'],['finances','Finances'],['activity','Activity'],['related','Related transactions'],['admin','Administrative history']].map(([v,l])=>
        `<button type="button" data-action="profile-tab" data-tab="${v}" aria-current="${state.section===v?'page':'false'}">${l}</button>`).join('')}</nav>`;
    }

    function overviewView() {
      const p=state.profile||{}, r=p.reconciliation||{}, assets=p.assets||{}, prog=p.progression||{};
      const inventory=assets.store_inventory||[], stocks=assets.stock_positions||[];
      return `<div class="tec-profile-heading"><div><span class="tec-eyebrow">CITIZEN PROFILE</span><h3>${esc(p.public_name)}</h3><p>${p.handle?`@${esc(p.handle)} · `:''}<span class="tec-mono">${esc(p.citizen_id)}</span></p></div><div class="tec-pill">${esc(unavailable(p.account_status))}</div></div>
        ${profileTabs()}<div class="tec-card-grid">
          <article class="tec-card"><span>Current balance</span><strong>${esc(money(p.balance))}</strong><small>${esc(r.reconciled?'Reconciled':'Reconciliation '+(r.reconciled===false?'discrepancy':'unavailable'))}</small></article>
          <article class="tec-card"><span>Progression</span><strong>${prog.level?`Level ${esc(prog.level)}`:'Unavailable'}</strong><small>${prog.total_xp?`${esc(prog.total_xp)} XP`:`${esc(p.total_xp??'Unavailable')} XP`}</small></article>
          <article class="tec-card"><span>Education</span><strong>${esc(unavailable(p.education))}</strong><small>${esc(unavailable(p.profession))} · ${esc(unavailable(p.social_class))}</small></article>
          <article class="tec-card"><span>Reputation</span><strong>${p.reputation==null?'Unavailable':esc(p.reputation)}</strong><small>Current recorded score</small></article>
        </div>
        <div class="tec-two-column"><article class="tec-panel"><h4>Account</h4><dl class="tec-facts"><dt>Created</dt><dd>${esc(date(p.registered_at))}</dd><dt>Account status</dt><dd>${esc(unavailable(p.account_status))}</dd><dt>Citizen ID</dt><dd class="tec-mono">${esc(p.citizen_id)}</dd><dt>Handle</dt><dd>${p.handle?`@${esc(p.handle)}`:'Unavailable'}</dd></dl></article>
        <article class="tec-panel"><h4>Current assets</h4><h5>Store inventory</h5>${inventory.length?`<ul class="tec-asset-list">${inventory.map(x=>`<li>${esc(x.item_name)} <span>×${esc(x.quantity)}</span></li>`).join('')}</ul>`:'<p class="tec-muted">No active Store inventory records.</p>'}
          <h5>Stock positions</h5>${stocks.length?`<ul class="tec-asset-list">${stocks.map(x=>`<li>${esc(x.symbol)} <span>${esc(x.shares)} shares · average cost ${esc(money(x.average_cost))}</span></li>`).join('')}</ul>`:'<p class="tec-muted">No open stock positions recorded.</p>'}</article></div>
        <article class="tec-panel"><div class="tec-panel-heading"><h4>Significant administrative history</h4><button type="button" class="tec-button quiet" data-action="profile-tab" data-tab="admin">View all history</button></div>
          ${state.overviewAdmin.length?`<div class="tec-admin-timeline">${state.overviewAdmin.slice(0,3).map(x=>`<article class="tec-admin-event"><time>${esc(date(x.occurred_at))}</time><div><strong>${esc(x.summary)}</strong><span>${esc(String(x.type||'administrative event').replaceAll('_',' '))}${x.actor_name?` · ${esc(x.actor_name)}`:''}</span></div></article>`).join('')}</div>`:'<p class="tec-muted">No significant administrative events are available.</p>'}</article>
        <p class="tec-footnote">Activity records begin ${esc(date(p.activity_recording_started_at))}. Profile access is recorded in the investigation audit.</p>`;
    }

    function financesView() {
      const p=state.profile||{}, rec=p.reconciliation||{}, f=state.finances, b=f.breakdown||{};
      const apps=(b.applications||[]).map(x=>`<div class="tec-breakdown-row"><span>${esc(x.application.replaceAll('_',' '))}</span><span>+${esc(money(x.credits))}</span><span>−${esc(money(x.deductions))}</span><strong>${esc(money(x.net))}</strong></div>`).join('');
      const rows=f.rows.map(x=>`<tr><td><button class="tec-link-button" type="button" data-action="inspect-transaction" data-event="${esc(x.id)}">${esc(transactionLabel(x))}</button></td><td>${esc(x.source_application)}</td><td>${esc(date(x.occurred_at))}</td><td>${esc(money(x.amount))}</td><td>${esc(x.attribution==='source_ledger'?'Verified receipt':'Unclassified')}</td></tr>${f.expanded===String(x.id)&&f.inspection?`<tr><td colspan="5"><div class="tec-inspection">${inspectionMarkup(f.inspection)}</div></td></tr>`:''}`).join('');
      return `<div class="tec-profile-heading"><div><span class="tec-eyebrow">FINANCIAL POSITION</span><h3>${esc(p.public_name)}</h3></div></div>${profileTabs()}
        <div class="tec-alert info">Coverage begins ${esc(date(rec.coverage_start))} (${esc(rec.coverage_kind||'not established')}). Earlier financial activity is not represented as complete historical data.</div>
        <div class="tec-card-grid"><article class="tec-card"><span>Current balance</span><strong>${esc(money(rec.authoritative_balance))}</strong></article><article class="tec-card"><span>Opening balance</span><strong>${esc(money(rec.opening_balance))}</strong></article>
        <article class="tec-card"><span>Expected balance</span><strong>${esc(money(rec.reconstructed_balance))}</strong></article><article class="tec-card"><span>Unexplained difference</span><strong class="${Number(rec.discrepancy)?'tec-negative':''}">${esc(money(rec.discrepancy))}</strong><small>${esc(rec.reconciled?'Reconciled':'Review required')}</small></article></div>
        <div class="tec-panel"><div class="tec-panel-heading"><div><h4>Recorded money by application</h4><p>Net wallet change for the selected recorded period.</p></div><label>Period<select data-field="finance-days"><option value="30" ${f.days===30?'selected':''}>30 days</option><option value="90" ${f.days===90?'selected':''}>90 days</option></select></label></div>
          <div class="tec-breakdown-head"><span>Application</span><span>Inflows</span><span>Outflows</span><span>Net</span></div>${apps||'<p class="tec-muted">No recorded transactions in this period.</p>'}
          <div class="tec-facts-inline"><span>Casino gross wagers <strong>${esc(money(b.gross_gambling_wagers))}</strong></span><span>Casino gross payouts <strong>${esc(money(b.gross_gambling_payouts))}</strong></span><span>Net gambling result <strong>${esc(money(b.net_gambling_result))}</strong></span><span>Stock sale proceeds <strong>${esc(money(b.stock_sale_proceeds))}</strong></span></div>
          <p class="tec-footnote">Realized stock profit: ${b.realized_stock_profit_available?'available':'not available from existing sale records'}.</p></div>
        <div class="tec-panel"><div class="tec-panel-heading"><div><h4>Financial transactions</h4><p>Opening snapshots are excluded from inflow/outflow totals.</p></div><span>${f.total} records</span></div>
          <div class="tec-toolbar compact"><label><span>Search transaction</span><input data-field="finance-query" value="${esc(f.query)}" placeholder="Category, reference or receipt detail"></label>
            <label><span>Application</span><select data-field="finance-application">${[['all','All applications'],['moneytree','MoneyTree'],['imap','iMap'],['casino','Lucky 7'],['stock_exchange','Stock exchange'],['store','Store'],['administration','Administration'],['leveling','Level rewards']].map(([v,l])=>`<option value="${v}" ${f.application===v?'selected':''}>${l}</option>`).join('')}</select></label>
            <button type="button" class="tec-button primary" data-action="search-finance">Search</button></div>
          <div class="tec-table-wrap"><table class="tec-table"><thead><tr><th>Transaction</th><th>Application</th><th>Timestamp</th><th>Amount</th><th>Attribution</th></tr></thead><tbody>${rows||'<tr><td colspan="5" class="tec-empty">No records found.</td></tr>'}</tbody></table></div>
          ${pagination('finance',f.offset,f.total)}</div>`;
    }

    function inspectionMarkup(x) {
      const detail=x.detail||{};
      const rows=[['Source application',x.source_application],['Category',x.transaction_category],['Amount',money(x.amount)],['Timestamp',date(x.occurred_at)],
        ['Settlement reference',x.settlement_reference],['Previous balance',money(x.previous_balance)],['Resulting balance',money(x.resulting_balance)],
        ['Related citizen',x.related_citizen_id],['Administrative adjustment',x.administrative_adjustment_reference],
        ['Gross wager',detail.wager==null?'Unavailable':money(detail.wager)],['Gross payout',detail.payout==null?'Unavailable':money(detail.payout)],
        ['Realized stock profit',detail.profit_not_recorded?'Unavailable: not stored':unavailable(detail.realized_profit)]];
      return `<h5>Transaction inspection</h5><dl class="tec-facts">${rows.map(([k,v])=>`<dt>${esc(k)}</dt><dd>${esc(unavailable(v))}</dd>`).join('')}</dl>
        <details><summary>Recorded source detail</summary><pre>${esc(JSON.stringify(detail,null,2))}</pre></details>`;
    }

    function activityView() {
      const a=state.activity;
      const rows=a.rows.map(x=>`<article class="tec-timeline-item"><time>${esc(date(x.occurred_at))}</time><div><span class="tec-eyebrow">${esc(x.application)} · ${esc(activityLabel(x))}</span><h4>${esc(x.summary)}</h4>
        <p>${esc(x.actor_name||'System / server')}${x.subject_name?` → ${esc(x.subject_name)}`:''}</p><details><summary>Recorded details</summary><pre>${esc(JSON.stringify(x.details||{},null,2))}</pre></details></div></article>`).join('');
      return `<div class="tec-profile-heading"><div><span class="tec-eyebrow">SIGNIFICANT RECORDED EVENTS</span><h3>${esc(state.profile?.public_name)}</h3></div></div>${profileTabs()}
        <div class="tec-alert info">Timeline coverage depends on each source ledger's recording date. Private messages, chat bodies, device and authentication data are excluded.</div>
        <div class="tec-toolbar compact"><label><span>Application</span><select data-field="activity-application">${[['all','All'],['moneytree','MoneyTree'],['imap','iMap'],['casino','Lucky 7'],['stock_exchange','Stock Exchange'],['store','Store'],['administration','Administration'],['social','Social'],['reputation','Reputation']].map(([v,l])=>`<option value="${v}" ${a.application===v?'selected':''}>${l}</option>`).join('')}</select></label>
        <label><span>Activity type</span><input data-field="activity-type" value="${esc(a.type==='all'?'':a.type)}" placeholder="Type, for example approved"></label>
        <label><span>Period</span><select data-field="activity-days"><option value="30" ${a.days===30?'selected':''}>30 days</option><option value="90" ${a.days===90?'selected':''}>90 days</option></select></label><button type="button" class="tec-button primary" data-action="search-activity">Apply filters</button></div>
        <div class="tec-panel"><div class="tec-panel-heading"><h4>Activity timeline</h4><span>${a.total} events</span></div><div class="tec-timeline">${rows||'<p class="tec-muted">No activity in the selected period.</p>'}</div>${pagination('activity',a.offset,a.total)}</div>`;
    }

    function relatedView() {
      const r=state.related;
      const grouped=r.items.map(x=>`<tr><td><button class="tec-link-button" type="button" data-action="open-citizen" data-citizen="${esc(x.related_id)}"><strong>${esc(x.public_name)}</strong><small>${x.handle?'@'+esc(x.handle):''}</small></button></td><td>${esc(money(x.sent))}</td><td>${esc(money(x.received))}</td><td>${esc(money(x.total_exchanged))}</td><td>${esc(x.gift_count)}</td><td>${esc(date(x.last_gift_at))}</td></tr>`).join('');
      const transfers=r.transfers.map(x=>`<tr><td>${esc(date(x.created_at))}</td><td>${x.giver_citizen_id===state.citizenId?'Sent':'Received'}</td><td>${esc(money(x.amount))}</td><td><button class="tec-link-button" data-action="open-citizen" data-citizen="${esc(x.giver_citizen_id===state.citizenId?x.recipient_citizen_id:x.giver_citizen_id)}">Open related citizen</button></td><td class="tec-mono">${esc(x.id)}</td></tr>`).join('');
      return `<div class="tec-profile-heading"><div><span class="tec-eyebrow">RECORDED CITIZEN TRANSFERS</span><h3>${esc(state.profile?.public_name)}</h3></div></div>${profileTabs()}
        <div class="tec-alert info">Current records support iMap gifts. No other citizen-to-citizen cash transfer pathway was found in the source repository.</div>
        <div class="tec-panel"><div class="tec-panel-heading"><h4>Exchange totals by citizen</h4></div><div class="tec-table-wrap"><table class="tec-table"><thead><tr><th>Citizen</th><th>Sent</th><th>Received</th><th>Total exchanged</th><th>Gifts</th><th>Last gift</th></tr></thead><tbody>${grouped||'<tr><td colspan="6" class="tec-empty">No related transfers recorded.</td></tr>'}</tbody></table></div>${pagination('related',r.offset,r.total)}</div>
        <div class="tec-panel"><div class="tec-panel-heading"><h4>Gift transaction records</h4></div><div class="tec-table-wrap"><table class="tec-table"><thead><tr><th>Date</th><th>Direction</th><th>Amount</th><th>Related citizen</th><th>Reference</th></tr></thead><tbody>${transfers||'<tr><td colspan="5" class="tec-empty">No gift records.</td></tr>'}</tbody></table></div>${pagination('transfers',r.transfersOffset,r.transfersTotal)}</div>`;
    }

    function adminView() {
      const a=state.admin;
      const rows=a.items.map(x=>`<article class="tec-admin-event"><time>${esc(date(x.occurred_at))}</time><div><strong>${esc(x.summary)}</strong><span>${esc(x.type.replaceAll('_',' '))}${x.actor_name?` · ${esc(x.actor_name)}`:''}</span><details><summary>Available audit detail</summary><pre>${esc(JSON.stringify(x.details||{},null,2))}</pre></details></div></article>`).join('');
      return `<div class="tec-profile-heading"><div><span class="tec-eyebrow">EXISTING READ-ONLY AUDIT RECORDS</span><h3>${esc(state.profile?.public_name)}</h3></div></div>${profileTabs()}
        <div class="tec-alert info">This view does not create or apply enforcement actions. It displays available owner, moderation, account restriction and investigation-access records.</div>
        <div class="tec-panel"><div class="tec-panel-heading"><h4>Administrative history</h4><span>${a.total} records</span></div><div class="tec-admin-timeline">${rows||'<p class="tec-muted">No administrative records found.</p>'}</div>${pagination('admin',a.offset,a.total)}</div>`;
    }

    function pagination(which, offset, total) {
      return `<div class="tec-pagination"><span>Page ${Math.floor(offset/PAGE_SIZE)+1} · ${total} records</span><div>
        <button type="button" class="tec-button quiet" data-action="page-prev" data-page="${which}" ${offset===0||state.loading?'disabled':''}>Previous</button>
        <button type="button" class="tec-button quiet" data-action="page-next" data-page="${which}" ${offset+PAGE_SIZE>=total||state.loading?'disabled':''}>Next</button></div></div>`;
    }

    function render() {
      if (state.route==='directory') return directoryView();
      const view=state.section==='finances'?financesView():state.section==='activity'?activityView():state.section==='related'?relatedView():state.section==='admin'?adminView():overviewView();
      frame(view);
    }

    async function loadDirectory() {
      state.loading=true; state.error=''; render(); const token=++activeRequest;
      try {
        const d=await call(RPC.directory,{p_query:state.directory.query,p_sort:state.directory.sort,p_direction:state.directory.direction,
          p_status:state.directory.status||null,p_reconciliation:state.directory.reconciliation,p_limit:PAGE_SIZE,p_offset:state.directory.offset});
        if(token!==activeRequest)return;
        Object.assign(state.directory,{items:d.items||[],total:Number(d.total||0)});
      } catch(error) { if(token===activeRequest) state.error=error?.message||'Unable to load the owner-only citizen directory.'; }
      finally { if(token===activeRequest){state.loading=false;render();} }
    }

    async function loadProfile(id) {
      state.loading=true;state.error='';state.notice='';state.route='profile';state.citizenId=id;state.profile=null;state.section='overview';
      state.finances={...state.finances,offset:0,rows:[],expanded:null,inspection:null,breakdown:null};state.activity={...state.activity,offset:0,rows:[]};
      render();const token=++activeRequest;
      try {
        const [profile,history]=await Promise.all([call(RPC.profile,{p_citizen:id}),call(RPC.admin,{p_citizen:id,p_limit:10,p_offset:0})]);
        if(token!==activeRequest)return;state.profile=profile;state.overviewAdmin=history.items||[];render();
      }
      catch(error){if(token===activeRequest){state.error=error?.message||'Unable to open the owner-only citizen profile.';render();}}
      finally {if(token===activeRequest){state.loading=false;}}
    }

    function dateRange(days) { const to=new Date().toISOString();const from=new Date(Date.now()-Number(days)*DAY).toISOString();return {p_from:from,p_to:to}; }
    async function loadFinance() {
      const f=state.finances,range=dateRange(f.days);state.loading=true;state.error='';render();const token=++activeRequest;
      try {
        const [breakdown,transactions]=await Promise.all([
          call(RPC.finance,{p_citizen:state.citizenId,...range}),
          call(RPC.transactions,{p_citizen:state.citizenId,p_query:f.query,p_application:f.application,...range,p_limit:PAGE_SIZE,p_offset:f.offset}),
        ]);
        if(token!==activeRequest)return;f.breakdown=breakdown;f.rows=transactions.items||[];f.total=Number(transactions.total||0);
      }catch(error){if(token===activeRequest)state.error=error?.message||'Unable to load financial records.';}
      finally{if(token===activeRequest){state.loading=false;render();}}
    }
    async function loadActivity() {
      const a=state.activity,range=dateRange(a.days);state.loading=true;state.error='';render();const token=++activeRequest;
      try {const d=await call(RPC.activity,{p_citizen:state.citizenId,...range,p_application:a.application,p_type:a.type||'all',p_limit:PAGE_SIZE,p_offset:a.offset});
        if(token!==activeRequest)return;a.rows=d.items||[];a.total=Number(d.total||0);
      }catch(error){if(token===activeRequest)state.error=error?.message||'Unable to load the activity timeline.';}
      finally{if(token===activeRequest){state.loading=false;render();}}
    }
    async function loadRelated() {
      state.loading=true;state.error='';render();const token=++activeRequest;
      try {const [groups,raw]=await Promise.all([
        call(RPC.related,{p_citizen:state.citizenId,p_limit:PAGE_SIZE,p_offset:state.related.offset}),
        call(RPC.transfers,{p_citizen:state.citizenId,p_limit:PAGE_SIZE,p_offset:state.related.transfersOffset}),
      ]);if(token!==activeRequest)return;state.related.items=groups.items||[];state.related.total=Number(groups.total||0);state.related.transfers=raw.items||[];state.related.transfersTotal=Number(raw.total??raw.items?.length??0);
      }catch(error){if(token===activeRequest)state.error=error?.message||'Unable to load related transfer records.';}
      finally{if(token===activeRequest){state.loading=false;render();}}
    }
    async function loadAdmin() {
      state.loading=true;state.error='';render();const token=++activeRequest;
      try{const d=await call(RPC.admin,{p_citizen:state.citizenId,p_limit:PAGE_SIZE,p_offset:state.admin.offset});if(token!==activeRequest)return;state.admin.items=d.items||[];state.admin.total=Number(d.total||0);}
      catch(error){if(token===activeRequest)state.error=error?.message||'Unable to load administrative history.';}
      finally{if(token===activeRequest){state.loading=false;render();}}
    }
    function loadSection() {
      if(state.section==='finances') return loadFinance();if(state.section==='activity')return loadActivity();
      if(state.section==='related')return loadRelated();if(state.section==='admin')return loadAdmin();render();
    }
    async function inspectTransaction(id) {
      const f=state.finances;f.expanded=String(id);f.inspection=null;state.loading=true;render();const token=++activeRequest;
      try{f.inspection=await call(RPC.inspect,{p_event_id:Number(id)});}
      catch(error){state.error=error?.message||'Unable to inspect this transaction.';}
      finally{if(token===activeRequest){state.loading=false;render();}}
    }

    rootNode.addEventListener('click', async (event) => {
      const target=event.target.closest('[data-action]');if(!target)return;
      const action=target.dataset.action;
      if(action==='search-directory'){state.directory.query=rootNode.querySelector('[data-field="directory-query"]').value.trim();state.directory.status=rootNode.querySelector('[data-field="directory-status"]').value;state.directory.reconciliation=rootNode.querySelector('[data-field="directory-reconciliation"]').value;state.directory.sort=rootNode.querySelector('[data-field="directory-sort"]').value;state.directory.direction=rootNode.querySelector('[data-field="directory-direction"]').value;state.directory.offset=0;return loadDirectory();}
      if(action==='open-citizen')return loadProfile(target.dataset.citizen);
      if(action==='back-directory'){state.route='directory';state.error='';return loadDirectory();}
      if(action==='profile-tab'){state.section=target.dataset.tab;state.error='';return loadSection();}
      if(action==='directory-prev'){state.directory.offset=Math.max(0,state.directory.offset-PAGE_SIZE);return loadDirectory();}
      if(action==='directory-next'){state.directory.offset+=PAGE_SIZE;return loadDirectory();}
      if(action==='search-finance'){state.finances.query=rootNode.querySelector('[data-field="finance-query"]').value.trim();state.finances.application=rootNode.querySelector('[data-field="finance-application"]').value;state.finances.offset=0;return loadFinance();}
      if(action==='search-activity'){state.activity.application=rootNode.querySelector('[data-field="activity-application"]').value;state.activity.type=rootNode.querySelector('[data-field="activity-type"]').value.trim()||'all';state.activity.offset=0;return loadActivity();}
      if(action==='inspect-transaction'){if(state.finances.expanded===target.dataset.event){state.finances.expanded=null;state.finances.inspection=null;render();return;}return inspectTransaction(target.dataset.event);}
      if(action==='page-prev'||action==='page-next'){
        if(target.dataset.page==='transfers') { state.related.transfersOffset=Math.max(0,state.related.transfersOffset+(action==='page-prev'?-PAGE_SIZE:PAGE_SIZE));return loadSection(); }
        const field={finance:'finances',activity:'activity',related:'related',admin:'admin'}[target.dataset.page];if(!field)return;
        state[field].offset=Math.max(0,state[field].offset+(action==='page-prev'?-PAGE_SIZE:PAGE_SIZE));return loadSection();
      }
    });
    rootNode.addEventListener('change',(event)=>{
      const field=event.target.dataset.field;if(field==='finance-days'){state.finances.days=Number(event.target.value);state.finances.offset=0;void loadFinance();}
      if(field==='activity-days'){state.activity.days=Number(event.target.value);state.activity.offset=0;void loadActivity();}
    });
    rootNode.addEventListener('keydown',(event)=>{if(event.key==='Enter'&&event.target.dataset.field==='directory-query'){event.preventDefault();rootNode.querySelector('[data-action="search-directory"]')?.click();}});
    void loadDirectory();
    return { state, refresh: loadDirectory, openCitizen: loadProfile, destroy(){rootNode.replaceChildren();} };
  }

  const exported={ RPC, PAGE_SIZE, escapeHtml:esc, formatMoney:money, formatDate:date, transactionLabel, activityLabel, mount };
  if(typeof module==='object'&&module.exports) module.exports=exported;
  if(typeof window!=='undefined') window.TyrannyTecCitizenManagement=exported;
})(typeof window!=='undefined'?window:globalThis);
