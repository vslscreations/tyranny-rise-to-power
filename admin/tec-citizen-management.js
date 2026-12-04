/* Reusable TEC Citizen Management workstation. Server RPCs remain the authority boundary. */
(function (root) {
  'use strict';

  const PAGE_SIZE = 50;
  const DAY = 86400000;
  const RPC = Object.freeze({
    directory: 'tec_directory_list', profile: 'tec_profile_overview', finance: 'tec_financial_breakdown',
    transactions: 'tec_financial_transaction_search', activity: 'tec_activity_search', related: 'tec_related_transfer_summary',
    transfers: 'tec_related_transfers', admin: 'tec_administrative_history', inspect: 'tec_inspect_financial_transaction',
    securityDashboard: 'tec_security_dashboard', securityScan: 'tec_security_scan', securityScanHistory: 'tec_security_scan_history',
    securityFlag: 'tec_security_flag_inspect', securityEvidence: 'tec_security_flag_evidence', securityReview: 'tec_security_flag_review',
    securityCases: 'tec_security_case_search', securityCaseCreate: 'tec_security_case_create', securityCase: 'tec_security_case_detail',
    securityCaseAppend: 'tec_security_case_append',
    actionCreate:'tec_action_proposal_create', actionUpdate:'tec_action_proposal_update', actionSubmit:'tec_action_proposal_submit',
    actionReview:'tec_action_proposal_review', actionSearch:'tec_action_proposal_search', actionDetail:'tec_action_proposal_detail',
    actionExecute:'tec_action_proposal_execute', sessionRevokeBegin:'tec_action_session_revoke_begin', sessionRevokeFinish:'tec_action_session_revoke_finish',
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
      security: { view:'dashboard', filters:{citizen:'',severity:'',rule:'',status:'open',from:'',to:''}, dashboard:null, scanHistory:[], cases:[], casesTotal:0, casePage:0, flag:null, evidence:null, caseDetail:null, page:0, caseStatus:'all', actorKind:'owner', lastScanMessage:'', proposals:[], proposalsTotal:0, proposalStatus:'awaiting_approval', proposal:null, editingProposal:null, proposalSubject:null, proposalFlag:null, proposalInvestigation:null },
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
          <button type="button" class="tec-button quiet" data-action="security-dashboard">Security Intelligence</button>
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
      return `<div class="tec-profile-heading"><div><span class="tec-eyebrow">CITIZEN PROFILE</span><h3>${esc(p.public_name)}</h3><p>${p.handle?`@${esc(p.handle)} · `:''}<span class="tec-mono">${esc(p.citizen_id)}</span></p></div><div><button type="button" class="tec-button quiet" data-action="create-case-from-profile">Create investigation</button> <button type="button" class="tec-button quiet" data-action="propose-action-from-profile">Propose action</button> <span class="tec-pill">${esc(unavailable(p.account_status))}</span></div></div>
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

    function securityView() {
      const s=state.security;
      if(s.view==='flag'&&s.flag) return securityFlagView();
      if(s.view==='cases') return securityCasesView();
      if(s.view==='case'&&s.caseDetail) return securityCaseView();
      if(s.view==='approvals'&&!s.proposal) return securityApprovalsView();
      if(s.view==='proposal'&&s.proposal) return securityProposalView();
      if(s.view==='proposal-form') return securityProposalFormView();
      const d=s.dashboard||{},counts=d.counts||{},items=d.items||[],last=d.last_completed_scan;
      const rows=items.map(f=>`<tr><td><button class="tec-link-button" data-action="open-security-flag" data-flag="${esc(f.flag_id)}"><strong>${esc(f.rule_key.replaceAll('_',' '))}</strong><small>${esc(f.explanation)}</small></button></td>
        <td><button class="tec-link-button" data-action="open-citizen" data-citizen="${esc(f.citizen_id)}">${esc(f.public_name)}</button></td><td><span class="tec-security-severity ${esc(f.severity)}">${esc(f.severity)}</span></td>
        <td>${esc(f.evidence_quality.replaceAll('_',' '))}</td><td>${esc(date(f.detected_at))}</td><td>${esc(f.status.replaceAll('_',' '))}</td></tr>`).join('');
      const history=(s.scanHistory||[]).slice(0,5).map(x=>`<tr><td>${esc(date(x.started_at))}</td><td>${esc(x.scan_mode)}${x.subject_citizen_id?` · ${esc(x.subject_citizen_id)}`:''}</td><td>${esc(x.status)}</td><td>${esc(x.scanned_citizens)}</td><td>${esc(x.flags_created)}</td></tr>`).join('');
      const f=s.filters;
      frame(`<div class="tec-security-title"><div><span class="tec-eyebrow">DETERMINISTIC RULE REVIEW</span><h3>Security Intelligence</h3><p>Investigative signals only. Findings do not change balances or account access.</p></div><div class="tec-security-actions"><button type="button" class="tec-button primary" data-action="run-security-scan" ${state.loading?'disabled':''}>${state.loading?'Scanning…':(f.citizen?'Scan this citizen':'Run next nationwide batch')}</button><button type="button" class="tec-button quiet" data-action="show-security-cases">Investigations</button><button type="button" class="tec-button quiet" data-action="show-action-approvals">${s.actorKind==='owner'?'Approvals':'My proposals'}</button></div></div>
        ${s.lastScanMessage?`<div class="tec-notice">${esc(s.lastScanMessage)}</div>`:''}
        <div class="tec-card-grid"><article class="tec-card"><span>Open signals</span><strong>${esc(counts.open??'—')}</strong></article><article class="tec-card"><span>Critical</span><strong class="tec-security-critical">${esc(counts.critical??0)}</strong></article><article class="tec-card"><span>Awaiting owner review</span><strong>${esc(counts.awaiting_owner_review??0)}</strong></article><article class="tec-card"><span>Resolved</span><strong>${esc(counts.resolved??0)}</strong></article></div>
        <div class="tec-alert info">${last?`Last completed scan: ${esc(date(last.finished_at))} · ${esc(last.scanned_citizens)} citizens · ${esc(last.flags_created)} new flags`:'No completed scan yet.'} Incremental scans are bounded to 500 citizens per request; scheduling is opt-in and not enabled by this migration.</div>
        <nav class="tec-tabs" aria-label="Security views"><button type="button" data-action="show-security-dashboard" aria-current="page">Flags</button><button type="button" data-action="show-security-cases">Investigations</button></nav>
        <div class="tec-toolbar"><label class="tec-search"><span>Citizen ID</span><input data-field="security-citizen" value="${esc(f.citizen)}" placeholder="Optional citizen ID"></label>
          <label><span>Severity</span><select data-field="security-severity">${[['','All severities'],['critical','Critical'],['high','High'],['medium','Medium'],['informational','Informational']].map(([v,l])=>`<option value="${v}" ${f.severity===v?'selected':''}>${l}</option>`).join('')}</select></label>
          <label><span>Detection rule</span><select data-field="security-rule"><option value="">All rules</option>${SECURITY_RULES.map(x=>`<option value="${x}" ${f.rule===x?'selected':''}>${esc(x.replaceAll('_',' '))}</option>`).join('')}</select></label>
          <label><span>Review status</span><select data-field="security-status">${[['open','Open'],['in_review','In review'],['awaiting_owner_review','Awaiting owner review'],['resolved','Resolved'],['dismissed','Dismissed'],['all','All statuses']].map(([v,l])=>`<option value="${v}" ${f.status===v?'selected':''}>${l}</option>`).join('')}</select></label>
          <label><span>Detected after</span><input type="date" data-field="security-from" value="${esc(f.from)}"></label><label><span>Detected before</span><input type="date" data-field="security-to" value="${esc(f.to)}"></label>
          <button type="button" class="tec-button primary" data-action="search-security">Apply filters</button></div>
        <div class="tec-panel"><div class="tec-panel-heading"><h4>Open and reviewed security flags</h4><span>${esc(d.total??0)} records</span></div>
          <div class="tec-table-wrap"><table class="tec-table"><thead><tr><th>Detection</th><th>Citizen</th><th>Severity</th><th>Evidence quality</th><th>Detected</th><th>Status</th></tr></thead><tbody>${rows||'<tr><td colspan="6" class="tec-empty">No security flags match these filters.</td></tr>'}</tbody></table></div>${pagination('security',s.page*PAGE_SIZE,Number(d.total||0))}</div>
        <div class="tec-panel"><div class="tec-panel-heading"><h4>Recent scan history</h4><button type="button" class="tec-button quiet" data-action="show-scan-history">Refresh history</button></div><div class="tec-table-wrap"><table class="tec-table"><thead><tr><th>Started</th><th>Scope</th><th>Status</th><th>Citizens</th><th>New flags</th></tr></thead><tbody>${history||'<tr><td colspan="5" class="tec-empty">No scan runs yet.</td></tr>'}</tbody></table></div></div>`);
    }

    const SECURITY_RULES=['financial_balance_discrepancy','financial_unverified_wallet_change','financial_duplicate_settlement_reference','financial_missing_settlement_reference','casino_settlement_mismatch','casino_unusual_payout','stock_settlement_mismatch','gameplay_reward_configuration_mismatch','gameplay_encounter_payment_without_activity','gameplay_lap_payment_without_activity','gameplay_duplicate_encounter_payment','moneytree_reward_without_approved_submission','moneytree_recycled_content','transfers_repeated_pair','transfers_unusual_frequency','transfers_recent_account_funnel','account_restriction_churn'];
    function securityFlagView() {
      const f=state.security.flag,e=f.evidence||{},sources=state.security.evidence?.sources||[];
      const refs=Object.entries(e).map(([k,v])=>`<div><strong>${esc(k.replaceAll('_',' '))}</strong><pre>${esc(typeof v==='string'?v:JSON.stringify(v,null,2))}</pre></div>`).join('');
      const sourceRows=sources.map(x=>`<article class="tec-evidence-source"><span class="tec-eyebrow">${esc(x.source.replaceAll('_',' '))} · ${esc(x.reference)}</span><pre>${esc(JSON.stringify(x.record,null,2))}</pre></article>`).join('');
      const related=(f.related_citizens||[]).map(id=>`<button class="tec-button quiet" data-action="open-citizen" data-citizen="${esc(id)}">Open ${esc(id)}</button>`).join(' ');
      return `<div class="tec-security-title"><div><span class="tec-eyebrow">SECURITY FLAG</span><h3>${esc(f.rule_key.replaceAll('_',' '))}</h3><p>${esc(f.explanation)}</p></div><span class="tec-security-severity ${esc(f.severity)}">${esc(f.severity)}</span></div>
        <div class="tec-toolbar"><button class="tec-button quiet" data-action="security-dashboard">← Security dashboard</button><button class="tec-button quiet" data-action="open-citizen" data-citizen="${esc(f.citizen_id)}">Open citizen profile</button>
        <button class="tec-button quiet" data-action="open-flag-finances" ${e.transaction_id?'':'disabled'}>Open financial history</button><button class="tec-button quiet" data-action="create-case-from-flag">Create investigation</button><button class="tec-button primary" data-action="propose-action-from-flag">Propose action for approval</button></div>
        <div class="tec-card-grid"><article class="tec-card"><span>Evidence quality</span><strong>${esc(f.evidence_quality.replaceAll('_',' '))}</strong></article><article class="tec-card"><span>Review status</span><strong>${esc(f.status.replaceAll('_',' '))}</strong></article><article class="tec-card"><span>First detected</span><strong>${esc(date(f.first_detected_at))}</strong></article><article class="tec-card"><span>Most recent</span><strong>${esc(date(f.last_detected_at))}</strong></article></div>
        <div class="tec-panel"><div class="tec-panel-heading"><h4>Evidence summary</h4><span>Rule ${esc(f.rule_version)} · flag ${esc(f.flag_id)}</span></div><p>${esc(f.explanation)}</p><div class="tec-two-column">${refs||'<p class="tec-muted">No structured evidence fields were recorded.</p>'}</div></div>
        <div class="tec-panel"><div class="tec-panel-heading"><h4>Supporting source records</h4><span>${sources.length} records</span></div>${sourceRows||'<p class="tec-muted">Source records are unavailable for this reference. The stored evidence summary remains visible.</p>'}</div>
        <div class="tec-panel"><h4>Related citizens</h4>${related||'<p class="tec-muted">No related citizens were identified by this rule.</p>'}</div>
        <div class="tec-panel"><div class="tec-panel-heading"><h4>Review status</h4></div><div class="tec-toolbar compact"><label><span>Status</span><select data-field="flag-review-status"><option value="in_review">In review</option><option value="awaiting_owner_review">Awaiting owner review</option><option value="resolved">Resolved (owner only)</option><option value="dismissed">Dismissed (owner only)</option></select></label><label class="tec-search"><span>Reason</span><input data-field="flag-review-reason" placeholder="Reason for review status change"></label><button class="tec-button primary" data-action="save-flag-review">Save status</button></div></div>`;
    }
    function securityCasesView() {
      const s=state.security,items=s.cases||[];const rows=items.map(c=>`<tr><td><button class="tec-link-button" data-action="open-security-case" data-case="${esc(c.case_id)}"><strong>${esc(c.public_name)}</strong><small class="tec-mono">${esc(c.case_id)}</small></button></td><td>${esc(c.status.replaceAll('_',' '))}</td><td>${esc((c.related_citizens||[]).length)}</td><td>${esc(date(c.modified_at))}</td></tr>`).join('');
      return `<div class="tec-security-title"><div><span class="tec-eyebrow">INVESTIGATION WORKQUEUE</span><h3>Investigations</h3><p>Case notes and recommendations are append-only. Only the owner can resolve or dismiss.</p></div></div>
        <nav class="tec-tabs"><button data-action="show-security-dashboard">Security flags</button><button data-action="show-security-cases" aria-current="page">Investigations</button></nav>
        <div class="tec-toolbar"><label><span>Status</span><select data-field="case-status">${[['all','All'],['open','Open'],['investigating','Investigating'],['awaiting_owner_review','Awaiting owner review'],['resolved','Resolved'],['dismissed','Dismissed']].map(([v,l])=>`<option value="${v}" ${s.caseStatus===v?'selected':''}>${l}</option>`).join('')}</select></label><button class="tec-button primary" data-action="search-cases">Apply filters</button></div>
        <div class="tec-panel"><div class="tec-table-wrap"><table class="tec-table"><thead><tr><th>Subject</th><th>Status</th><th>Related citizens</th><th>Last modified</th></tr></thead><tbody>${rows||'<tr><td colspan="4" class="tec-empty">No investigations match this filter.</td></tr>'}</tbody></table></div>${pagination('cases',s.casePage*PAGE_SIZE,s.casesTotal||0)}</div>`;
    }
    function securityCaseView() {
      const c=state.security.caseDetail,hist=c.history||[],flags=c.flags||[];
      const history=hist.map(x=>`<article class="tec-admin-event"><time>${esc(date(x.occurred_at))}</time><div><span class="tec-eyebrow">${esc(x.event_type.replaceAll('_',' '))} · ${esc(x.actor_kind)}</span><p>${esc(x.content||x.reason||'Status updated')}</p>${x.evidence_refs?.length?`<details><summary>Evidence references</summary><pre>${esc(JSON.stringify(x.evidence_refs,null,2))}</pre></details>`:''}</div></article>`).join('');
      const linked=flags.map(f=>`<button class="tec-link-button" data-action="open-security-flag" data-flag="${esc(f.flag_id)}">${esc(f.severity)} · ${esc(f.rule_key.replaceAll('_',' '))}</button>`).join('<br>');
      return `<div class="tec-security-title"><div><span class="tec-eyebrow">INVESTIGATION CASE</span><h3>${esc(c.public_name)}</h3><p class="tec-mono">${esc(c.case_id)}</p></div><span class="tec-pill">${esc(c.status.replaceAll('_',' '))}</span></div>
        <div class="tec-toolbar"><button class="tec-button quiet" data-action="show-security-cases">← Investigations</button><button class="tec-button quiet" data-action="open-citizen" data-citizen="${esc(c.subject_citizen_id)}">Open subject profile</button><button class="tec-button primary" data-action="propose-action-from-case">Propose action for approval</button></div>
        <div class="tec-two-column"><article class="tec-panel"><h4>Current findings</h4><p>${esc(c.findings||'No findings recorded yet.')}</p><h4>Recommendation</h4><p>${esc(c.recommendation||'No recommendation submitted.')}</p><h4>Associated flags</h4>${linked||'<p class="tec-muted">No flags linked.</p>'}</article>
        <article class="tec-panel"><h4>Case participants</h4><p>Subject: ${esc(c.subject_citizen_id)}</p><p>Related citizens:</p>${(c.related_citizens||[]).map(id=>`<button class="tec-button quiet" data-action="open-citizen" data-citizen="${esc(id)}">${esc(id)}</button>`).join(' ')||'<span class="tec-muted">None</span>'}</article></div>
        <div class="tec-panel"><div class="tec-panel-heading"><h4>Append investigation history</h4><span>History is retained</span></div><div class="tec-toolbar compact"><label><span>Entry type</span><select data-field="case-event-type"><option value="note">Note</option><option value="finding">Finding</option><option value="recommendation">Recommendation for owner review</option>${state.security.actorKind==='owner'?'<option value="status_changed">Change status (owner)</option>':''}</select></label><label><span>New status</span><select data-field="case-new-status" ${state.security.actorKind==='owner'?'':'disabled'}><option value="investigating">Investigating</option><option value="awaiting_owner_review">Awaiting owner review</option><option value="resolved">Resolved</option><option value="dismissed">Dismissed</option></select></label><label class="tec-search"><span>Reason / content</span><textarea data-field="case-content" rows="3" placeholder="Record source-backed findings or explain the status change"></textarea></label><button class="tec-button primary" data-action="append-case-history">Append entry</button></div></div>
        <div class="tec-panel"><h4>Investigation history</h4><div class="tec-admin-timeline">${history||'<p class="tec-muted">No history entries.</p>'}</div></div>`;
    }

    function securityApprovalsView() {
      const s=state.security,items=s.proposals||[];
      const rows=items.map(p=>`<tr><td><button class="tec-link-button" data-action="open-action-proposal" data-proposal="${esc(p.proposal_id)}"><strong>${esc(p.public_name)}</strong><small>${esc(p.action_type.replaceAll('_',' '))} · v${esc(p.version)}</small></button></td><td>${esc(p.status.replaceAll('_',' '))}</td><td>${esc(p.expected_consequences)}</td><td>${esc(date(p.created_at))}</td></tr>`).join('');
      return `<div class="tec-security-title"><div><span class="tec-eyebrow">OWNER-APPROVED ADMINISTRATIVE ACTIONS</span><h3>${s.actorKind==='owner'?'Approvals':'My action proposals'}</h3><p>Every action requires owner review and is bound to the exact proposal version and parameters.</p></div></div>
        <nav class="tec-tabs"><button data-action="show-security-dashboard">Security flags</button><button data-action="show-security-cases">Investigations</button><button data-action="show-action-approvals" aria-current="page">${s.actorKind==='owner'?'Approvals':'My proposals'}</button></nav>
        <div class="tec-toolbar"><label><span>Status</span><select data-field="proposal-status">${[['awaiting_approval','Awaiting approval'],['all','All'],['draft','Draft'],['returned_for_revision','Returned for revision'],['approved','Approved'],['rejected','Rejected'],['executed','Executed'],['execution_failed','Execution failed'],['expired','Expired']].map(([v,l])=>`<option value="${v}" ${s.proposalStatus===v?'selected':''}>${l}</option>`).join('')}</select></label><button class="tec-button primary" data-action="search-action-proposals">Apply</button></div>
        <div class="tec-panel"><div class="tec-panel-heading"><h4>${s.actorKind==='owner'?'Recommendations for owner review':'Proposals created by this employee'}</h4><span>${esc(s.proposalsTotal)} records</span></div><div class="tec-table-wrap"><table class="tec-table"><thead><tr><th>Subject and action</th><th>Status</th><th>Expected consequences</th><th>Created</th></tr></thead><tbody>${rows||'<tr><td colspan="4" class="tec-empty">No proposals match this status.</td></tr>'}</tbody></table></div></div>`;
    }

    function securityProposalView() {
      const p=state.security.proposal,s=state.security,isOwner=s.actorKind==='owner';
      const decisionControls=isOwner&&p.status==='awaiting_approval'?`<div class="tec-panel"><div class="tec-panel-heading"><h4>Owner decision</h4><span>Review version ${esc(p.version)}</span></div><div class="tec-alert info">Approving records the exact action, subject, parameters, justification, evidence, duration and expiry shown above. Any material edit invalidates approval.</div><div class="tec-toolbar compact"><label><span>Decision</span><select data-field="proposal-decision"><option value="approved">Approve</option><option value="returned_for_revision">Request further investigation / revision</option><option value="rejected">Reject</option></select></label><label class="tec-search"><span>Reason for decision</span><textarea data-field="proposal-decision-reason" rows="3" placeholder="Required decision reason"></textarea></label><button class="tec-button primary" data-action="save-proposal-decision">Record owner decision</button></div></div>`:'';
      const executionControls=isOwner&&['approved','execution_failed'].includes(p.status)?`<div class="tec-panel"><div class="tec-panel-heading"><h4>${p.status==='execution_failed'?'Retry execution':'Execute approved action'}</h4></div><p><strong>Expected consequences:</strong> ${esc(p.expected_consequences)}</p><p>This executes the stored version ${esc(p.version)} for ${esc(p.public_name)}. No enforcement action runs before this owner step.</p><button class="tec-button primary" data-action="execute-action-proposal">${p.status==='execution_failed'?'Retry this action':'Execute approved action'}</button></div>`:'';
      const ownerCanSubmit=isOwner&&['draft','returned_for_revision'].includes(p.status);
      const delegateCanSubmit=!isOwner&&['draft','returned_for_revision'].includes(p.status);
      const canRevise=(ownerCanSubmit||delegateCanSubmit);
      return `<div class="tec-security-title"><div><span class="tec-eyebrow">ACTION PROPOSAL · VERSION ${esc(p.version)}</span><h3>${esc(p.action_type.replaceAll('_',' '))}</h3><p class="tec-mono">${esc(p.proposal_id)}</p></div><span class="tec-pill">${esc(p.status.replaceAll('_',' '))}</span></div>
        <div class="tec-toolbar"><button class="tec-button quiet" data-action="show-action-approvals">← Approvals</button><button class="tec-button quiet" data-action="open-citizen" data-citizen="${esc(p.subject_citizen_id)}">Open citizen profile</button>${p.investigation_id?`<button class="tec-button quiet" data-action="open-proposal-investigation" data-case="${esc(p.investigation_id)}">Open investigation</button>`:''}</div>
        <div class="tec-two-column"><article class="tec-panel"><h4>Subject and action</h4><p><strong>${esc(p.public_name)}</strong> · ${esc(p.subject_citizen_id)}</p><p><strong>Action:</strong> ${esc(p.action_type.replaceAll('_',' '))}</p><p><strong>Parameters:</strong></p><pre>${esc(JSON.stringify(p.action_parameters,null,2))}</pre><p><strong>Proposed duration:</strong> ${p.proposed_duration_seconds?`${esc(p.proposed_duration_seconds)} seconds`:'Not applicable / indefinite as specified'}</p><p><strong>Proposal expires:</strong> ${esc(date(p.expires_at))}</p></article>
        <article class="tec-panel"><h4>Review rationale</h4><p><strong>Justification</strong></p><p>${esc(p.justification)}</p><p><strong>Expected consequences</strong></p><p>${esc(p.expected_consequences)}</p><p><strong>Proposed by</strong> ${esc(p.proposed_by)}</p></article></div>
        <div class="tec-panel"><h4>Supporting evidence references</h4><pre>${esc(JSON.stringify(p.evidence_refs||[],null,2))}</pre></div>
        ${decisionControls}${executionControls}${canRevise?`<div class="tec-panel"><p>Only an owner can approve or execute administrative actions.</p><button class="tec-button quiet" data-action="edit-action-proposal">Revise proposal</button><button class="tec-button primary" data-action="submit-action-proposal">Submit this proposal for owner review</button></div>`:''}
        ${p.decisions?.length?`<div class="tec-panel"><h4>Previous decisions</h4>${p.decisions.map(d=>`<article class="tec-admin-event"><time>${esc(date(d.decided_at))}</time><div><strong>${esc(d.decision.replaceAll('_',' '))} · proposal version ${esc(d.proposal_version)}</strong><p>${esc(d.reason)}</p></div></article>`).join('')}</div>`:''}
        ${p.executions?.length?`<div class="tec-panel"><h4>Execution attempts</h4>${p.executions.map(a=>`<article class="tec-admin-event"><time>${esc(date(a.started_at))}</time><div><strong>${esc(a.status.replaceAll('_',' '))}</strong><pre>${esc(JSON.stringify(a.outcome||{},null,2))}</pre></div></article>`).join('')}</div>`:''}`;
    }

    function securityProposalFormView() {
      const s=state.security,editing=s.editingProposal,subject=s.proposalSubject||s.flag?.citizen_id||state.profile?.citizen_id;
      const flagRef=s.proposalFlag||s.flag?.flag_id;
      const params=editing?.action_parameters||{};
      const expiryDate=editing?.expires_at?new Date(editing.expires_at):null;
      const localDate=expiryDate?`${expiryDate.getFullYear()}-${String(expiryDate.getMonth()+1).padStart(2,'0')}-${String(expiryDate.getDate()).padStart(2,'0')}T${String(expiryDate.getHours()).padStart(2,'0')}:${String(expiryDate.getMinutes()).padStart(2,'0')}`:'';
      const option=(value,label)=>`<option value="${value}" ${editing?.action_type===value?'selected':''}>${label}</option>`;
      return `<div class="tec-security-title"><div><span class="tec-eyebrow">SECURITY RECOMMENDATION</span><h3>${editing?'Revise':'Propose'} an administrative action</h3><p>Submitting creates a recommendation only. Enforcement requires a separate owner approval and execution.</p></div></div>
        <div class="tec-toolbar"><button class="tec-button quiet" data-action="show-security-dashboard">← Security Intelligence</button>${flagRef?`<button class="tec-button quiet" data-action="open-security-flag" data-flag="${esc(flagRef)}">Return to security flag</button>`:''}</div>
        <div class="tec-panel"><p><strong>Subject citizen:</strong> ${esc(subject||'Unavailable')}</p><div class="tec-two-column">
          <label><span>Proposed action</span><select data-field="proposal-action">${option('official_warning','Official citizen warning')}${option('financial_restriction','Temporary financial restriction')}${option('account_suspension','Account suspension')}${option('remove_financial_restriction','Remove financial restriction')}${option('restore_account','Restore suspended account')}${option('balance_adjustment','Balance correction using existing owner adjustment tool')}${option('revoke_sessions','Revoke active refresh sessions')}</select></label>
          <label><span>Suspension mode</span><select data-field="proposal-suspension-mode"><option value="temporary" ${params.mode==='temporary'?'selected':''}>Temporary</option><option value="indefinite" ${params.mode==='indefinite'?'selected':''}>Indefinite</option></select></label>
          <label><span>Duration in seconds (temporary actions)</span><input type="number" min="1" step="1" data-field="proposal-duration" value="${esc(editing?.proposed_duration_seconds||'')}"></label>
          <label><span>Balance correction amount, if selected</span><input type="number" step="0.01" data-field="proposal-amount" value="${esc(params.amount??'')}"></label>
          <label><span>Balance correction reason, if selected</span><input data-field="proposal-balance-reason" value="${esc(params.reason||'')}"></label>
          <label><span>Proposal expires on</span><input type="datetime-local" data-field="proposal-expires" value="${esc(localDate)}"></label>
          <label class="tec-search"><span>Written justification</span><textarea data-field="proposal-justification" rows="4" placeholder="Explain the evidence and why this action is recommended">${esc(editing?.justification||'')}</textarea></label>
          <label class="tec-search"><span>Expected consequences</span><textarea data-field="proposal-consequences" rows="4" placeholder="Describe exactly what the proposed action will change and what remains available">${esc(editing?.expected_consequences||'')}</textarea></label>
        </div><button class="tec-button primary" data-action="create-and-submit-proposal">${editing?'Save revision and resubmit':'Submit recommendation for owner approval'}</button></div>`;
    }

    function pagination(which, offset, total) {
      return `<div class="tec-pagination"><span>Page ${Math.floor(offset/PAGE_SIZE)+1} · ${total} records</span><div>
        <button type="button" class="tec-button quiet" data-action="page-prev" data-page="${which}" ${offset===0||state.loading?'disabled':''}>Previous</button>
        <button type="button" class="tec-button quiet" data-action="page-next" data-page="${which}" ${offset+PAGE_SIZE>=total||state.loading?'disabled':''}>Next</button></div></div>`;
    }

    function render() {
      // Security sub-views return markup; only the dashboard frames itself.
      if(state.route==='security'){const markup=securityView();if(typeof markup==='string')frame(markup);return;}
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
    async function loadSecurityDashboard() {
      const s=state.security,f=s.filters;state.route='security';s.view='dashboard';state.loading=true;state.error='';render();const token=++activeRequest;
      const day=(value,end=false)=>value?new Date(value+(end?'T23:59:59.999Z':'T00:00:00.000Z')).toISOString():null;
      try {
        const [dashboard,history]=await Promise.all([
          call(RPC.securityDashboard,{p_citizen:f.citizen||null,p_severity:f.severity||null,p_rule:f.rule||null,p_status:f.status,
            p_from:day(f.from),p_to:day(f.to,true),p_limit:PAGE_SIZE,p_offset:s.page*PAGE_SIZE}),
          call(RPC.securityScanHistory,{p_limit:5,p_offset:0}),
        ]);
        if(token!==activeRequest)return;s.dashboard=dashboard;s.scanHistory=history.items||[];s.actorKind=dashboard.actor_kind||'owner';
      } catch(error){if(token===activeRequest)state.error=error?.message||'Unable to load Security Intelligence.';}
      finally{if(token===activeRequest){state.loading=false;render();}}
    }
    async function runSecurityScan() {
      state.loading=true;state.error='';render();const token=++activeRequest;
      const requestedCitizen=String(state.security.filters.citizen||'').trim()||null;
      try { const result=await call(RPC.securityScan,{p_citizen:requestedCitizen,p_limit:requestedCitizen?1:250});if(token!==activeRequest)return;
        state.security.lastScanMessage=result.status==='completed'?(requestedCitizen?`Citizen scan ${result.scan_id}: ${result.scanned_citizens} citizen checked; ${result.flags_created} new flags.`:`Nationwide scan batch ${result.scan_id}: ${result.scanned_citizens} citizens checked; ${result.flags_created} new flags.`):
          result.status==='skipped_concurrent'?'Another scan is running; this request was safely skipped.':`Scan did not complete: ${result.error||result.status}.`;
        state.security.view='dashboard';await loadSecurityDashboard();
      } catch(error){if(token===activeRequest){state.error=error?.message||'Unable to start the security scan.';state.loading=false;render();}}
    }
    async function loadSecurityFlag(id) {
      state.route='security';state.security.view='flag';state.security.flag=null;state.security.evidence=null;state.loading=true;state.error='';render();const token=++activeRequest;
      try {const [flag,evidence]=await Promise.all([call(RPC.securityFlag,{p_flag:id}),call(RPC.securityEvidence,{p_flag:id})]);if(token!==activeRequest)return;state.security.flag=flag;state.security.evidence=evidence;}
      catch(error){if(token===activeRequest)state.error=error?.message||'Unable to load flag evidence.';}
      finally{if(token===activeRequest){state.loading=false;render();}}
    }
    async function loadSecurityCases() {
      state.route='security';state.security.view='cases';state.loading=true;state.error='';render();const token=++activeRequest;
      try{const d=await call(RPC.securityCases,{p_status:state.security.caseStatus,p_citizen:null,p_limit:PAGE_SIZE,p_offset:state.security.casePage*PAGE_SIZE});if(token!==activeRequest)return;state.security.cases=d.items||[];state.security.casesTotal=Number(d.total||0);}
      catch(error){if(token===activeRequest)state.error=error?.message||'Unable to load investigation cases.';}
      finally{if(token===activeRequest){state.loading=false;render();}}
    }
    async function loadActionProposals(status=state.security.proposalStatus) {
      state.security.view='approvals';state.security.proposal=null;state.security.proposalStatus=status;state.loading=true;state.error='';render();const token=++activeRequest;
      try{const d=await call(RPC.actionSearch,{p_status:status,p_limit:PAGE_SIZE,p_offset:0});if(token!==activeRequest)return;state.security.proposals=d.items||[];state.security.proposalsTotal=Number(d.total||0);state.security.actorKind=d.actor_kind||'delegate';}
      catch(error){if(token===activeRequest)state.error=error?.message||'Unable to load action proposals.';}
      finally{if(token===activeRequest){state.loading=false;render();}}
    }
    async function loadActionProposal(id) {
      state.security.view='proposal';state.security.proposal=null;state.loading=true;state.error='';render();const token=++activeRequest;
      try{const p=await call(RPC.actionDetail,{p_proposal:id});if(token!==activeRequest)return;state.security.proposal=p;}
      catch(error){if(token===activeRequest)state.error=error?.message||'Unable to load the action proposal.';}
      finally{if(token===activeRequest){state.loading=false;render();}}
    }
    function startActionProposal({citizen,flag=null,investigation=null}) {
      state.security.proposalSubject=citizen;state.security.proposalFlag=flag;state.security.proposalInvestigation=investigation;
      state.security.proposal=null;state.security.editingProposal=null;state.security.view='proposal-form';state.route='security';state.error='';render();
    }
    async function createAndSubmitProposal() {
      const s=state.security,action=rootNode.querySelector('[data-field="proposal-action"]')?.value;
      const durationValue=rootNode.querySelector('[data-field="proposal-duration"]')?.value;
      const mode=rootNode.querySelector('[data-field="proposal-suspension-mode"]')?.value||'temporary';
      const justification=rootNode.querySelector('[data-field="proposal-justification"]')?.value.trim();
      const consequences=rootNode.querySelector('[data-field="proposal-consequences"]')?.value.trim();
      const expiry=rootNode.querySelector('[data-field="proposal-expires"]')?.value;
      const duration=Number(durationValue);let params={};let proposedDuration=null;
      if(action==='financial_restriction'){params={scope:'new_outflows'};proposedDuration=duration;}
      else if(action==='account_suspension'){params={mode};proposedDuration=mode==='temporary'?duration:null;}
      else if(action==='balance_adjustment')params={amount:Number(rootNode.querySelector('[data-field="proposal-amount"]')?.value),reason:rootNode.querySelector('[data-field="proposal-balance-reason"]')?.value.trim()};
      if(!s.proposalSubject||!action||!justification||!consequences||!expiry||!Number.isFinite(new Date(expiry).getTime())||
        (['financial_restriction'].includes(action)&&(!Number.isInteger(duration)||duration<=0))||
        (action==='account_suspension'&&mode==='temporary'&&(!Number.isInteger(duration)||duration<=0))||
        (action==='balance_adjustment'&&(!Number.isFinite(params.amount)||params.amount===0||params.reason.length<5))){
        state.error='Complete the subject, applicable duration, proposal expiry, justification, expected consequences, and balance correction details.';return render();
      }
      const flag=s.flag&&s.flag.flag_id===s.proposalFlag?s.flag:null;
      const refs=s.editingProposal?.evidence_refs||[...(flag?[{type:'security_flag',id:flag.flag_id}]:[]),...(flag?.evidence?.transaction_id?[{type:'financial_transaction',id:flag.evidence.transaction_id}]:[])];
      state.loading=true;state.error='';render();
      try{
        const common={p_action:action,p_parameters:params,p_evidence_refs:refs,p_justification:justification,
          p_duration_seconds:proposedDuration,p_consequences:consequences,p_expires_at:new Date(expiry).toISOString()};
        let proposalId;
        if(s.editingProposal){
          const revised=await call(RPC.actionUpdate,{p_proposal:s.editingProposal.proposal_id,...common});proposalId=revised.proposal_id;
        }else{
          const created=await call(RPC.actionCreate,{p_investigation:s.proposalInvestigation,p_citizen:s.proposalSubject,...common});proposalId=created.proposal_id;
        }
        s.editingProposal=null;await call(RPC.actionSubmit,{p_proposal:proposalId});return loadActionProposal(proposalId);
      }catch(error){state.error=error?.message||'Unable to submit the action proposal.';state.loading=false;render();}
    }
    async function saveProposalDecision() {
      const p=state.security.proposal,decision=rootNode.querySelector('[data-field="proposal-decision"]')?.value;
      const reason=rootNode.querySelector('[data-field="proposal-decision-reason"]')?.value.trim();
      if(!p||!decision||!reason){state.error='Enter the owner decision reason.';return render();}
      try{await call(RPC.actionReview,{p_proposal:p.proposal_id,p_version:p.version,p_decision:decision,p_reason:reason});return loadActionProposal(p.proposal_id);}
      catch(error){state.error=error?.message||'Unable to record the owner decision.';render();}
    }
    async function executeActionProposal() {
      const p=state.security.proposal;if(!p)return;
      const summary=`Execute ${p.action_type.replaceAll('_',' ')} for ${p.public_name}?\n\n${p.expected_consequences}\n\nProposal ${p.proposal_id}, version ${p.version}.`;
      if(typeof root.confirm==='function'&&!root.confirm(summary))return;
      try{
        let result;
        if(p.action_type==='revoke_sessions'){
          if(typeof options.invoke!=='function')throw new Error('TEST Auth Admin invocation is not configured.');
          const response=await options.invoke('tec-enforcement-admin',{proposal_id:p.proposal_id,version:p.version});
          if(response?.error)throw response.error;result=response?.data;
        }else result=await call(RPC.actionExecute,{p_proposal:p.proposal_id,p_version:p.version});
        state.security.lastScanMessage=`Action execution status: ${result?.status||'unknown'}.`;
        return loadActionProposal(p.proposal_id);
      }catch(error){state.error=error?.message||'Unable to execute the approved action.';render();}
    }
    async function loadSecurityCase(id) {
      state.route='security';state.security.view='case';state.security.caseDetail=null;state.loading=true;state.error='';render();const token=++activeRequest;
      try{state.security.caseDetail=await call(RPC.securityCase,{p_case:id});if(token!==activeRequest)return;}
      catch(error){if(token===activeRequest)state.error=error?.message||'Unable to load investigation history.';}
      finally{if(token===activeRequest){state.loading=false;render();}}
    }
    async function createInvestigation(flagId=null) {
      if(!state.profile?.citizen_id)return;
      const f=state.security.flag;
      state.loading=true;state.error='';render();
      try {const created=await call(RPC.securityCaseCreate,{p_citizen:state.profile.citizen_id,p_flag:flagId,p_related:f?.related_citizens||[],
        p_evidence_refs:flagId?(f?.evidence?.transaction_id?[{type:'financial_transaction',id:f.evidence.transaction_id}]:[]):[],p_reason:flagId?'Investigation opened from security flag.':'Investigation opened from citizen profile.'});
        state.security.lastScanMessage='Investigation draft created.';return loadSecurityCase(created.case_id);
      }catch(error){state.error=error?.message||'Unable to create the investigation draft.';state.loading=false;render();}
    }
    async function createFlagInvestigation() {
      const f=state.security.flag;if(!f)return;
      state.loading=true;state.error='';render();
      try{const created=await call(RPC.securityCaseCreate,{p_citizen:f.citizen_id,p_flag:f.flag_id,p_related:f.related_citizens||[],
        p_evidence_refs:f.evidence?.transaction_id?[{type:'financial_transaction',id:f.evidence.transaction_id}]:[],p_reason:`Investigation opened from ${f.rule_key} security flag.`});return loadSecurityCase(created.case_id);}
      catch(error){state.error=error?.message||'Unable to create the investigation draft.';state.loading=false;render();}
    }
    async function openCitizenSection(id,section='overview') { await loadProfile(id);if(state.profile){state.section=section;await loadSection();} }
    async function saveFlagReview() {
      const status=rootNode.querySelector('[data-field="flag-review-status"]')?.value,reason=rootNode.querySelector('[data-field="flag-review-reason"]')?.value.trim();
      if(!status||!reason){state.error='Enter a reason before changing flag review status.';return render();}
      try{await call(RPC.securityReview,{p_flag:state.security.flag.flag_id,p_status:status,p_reason:reason});return loadSecurityFlag(state.security.flag.flag_id);}
      catch(error){state.error=error?.message||'Unable to update flag review status.';render();}
    }
    async function appendCaseHistory() {
      const type=rootNode.querySelector('[data-field="case-event-type"]')?.value,content=rootNode.querySelector('[data-field="case-content"]')?.value.trim();
      if(!content){state.error='Add investigation notes before saving.';return render();}
      try{await call(RPC.securityCaseAppend,{p_case:state.security.caseDetail.case_id,p_event_type:type,p_content:content,p_evidence_refs:[],p_new_status:type==='recommendation'?'awaiting_owner_review':type==='status_changed'?rootNode.querySelector('[data-field="case-new-status"]')?.value:null});return loadSecurityCase(state.security.caseDetail.case_id);}
      catch(error){state.error=error?.message||'Unable to append investigation history.';render();}
    }

    rootNode.addEventListener('click', async (event) => {
      const target=event.target.closest('[data-action]');if(!target)return;
      const action=target.dataset.action;
      if(action==='security-dashboard')return loadSecurityDashboard();
      if(action==='show-security-dashboard'){state.security.view='dashboard';return loadSecurityDashboard();}
      if(action==='show-security-cases'){state.security.caseStatus=rootNode.querySelector('[data-field="case-status"]')?.value||state.security.caseStatus;return loadSecurityCases();}
      if(action==='show-action-approvals'){const selected=rootNode.querySelector('[data-field="proposal-status"]')?.value||state.security.proposalStatus;return loadActionProposals(selected);}
      if(action==='search-security'){
        const s=state.security;s.filters.citizen=rootNode.querySelector('[data-field="security-citizen"]')?.value.trim()||'';
        s.filters.severity=rootNode.querySelector('[data-field="security-severity"]')?.value||'';s.filters.rule=rootNode.querySelector('[data-field="security-rule"]')?.value||'';
        s.filters.status=rootNode.querySelector('[data-field="security-status"]')?.value||'open';s.filters.from=rootNode.querySelector('[data-field="security-from"]')?.value||'';s.filters.to=rootNode.querySelector('[data-field="security-to"]')?.value||'';s.page=0;return loadSecurityDashboard();
      }
      if(action==='run-security-scan')return runSecurityScan();
      if(action==='show-scan-history')return loadSecurityDashboard();
      if(action==='open-security-flag')return loadSecurityFlag(target.dataset.flag);
      if(action==='open-security-case')return loadSecurityCase(target.dataset.case);
      if(action==='open-action-proposal')return loadActionProposal(target.dataset.proposal);
      if(action==='edit-action-proposal'){const p=state.security.proposal;if(p&&['draft','returned_for_revision'].includes(p.status)){
        state.security.editingProposal=p;state.security.proposalSubject=p.subject_citizen_id;state.security.proposalInvestigation=p.investigation_id;
        state.security.proposalFlag=null;state.security.view='proposal-form';state.error='';return render();}}
      if(action==='search-action-proposals')return loadActionProposals(rootNode.querySelector('[data-field="proposal-status"]')?.value||'awaiting_approval');
      if(action==='propose-action-from-flag'){const f=state.security.flag;if(f)return startActionProposal({citizen:f.citizen_id,flag:f.flag_id,investigation:null});}
      if(action==='propose-action-from-profile'){if(state.profile)return startActionProposal({citizen:state.profile.citizen_id});}
      if(action==='propose-action-from-case'){const c=state.security.caseDetail;if(c)return startActionProposal({citizen:c.subject_citizen_id,investigation:c.case_id});}
      if(action==='open-proposal-investigation')return loadSecurityCase(target.dataset.case);
      if(action==='create-and-submit-proposal')return createAndSubmitProposal();
      if(action==='save-proposal-decision')return saveProposalDecision();
      if(action==='submit-action-proposal'){const p=state.security.proposal;if(p)return (async()=>{try{await call(RPC.actionSubmit,{p_proposal:p.proposal_id});return loadActionProposal(p.proposal_id);}catch(error){state.error=error?.message||'Unable to submit proposal.';return render();}})();}
      if(action==='execute-action-proposal')return executeActionProposal();
      if(action==='search-cases'){state.security.caseStatus=rootNode.querySelector('[data-field="case-status"]')?.value||'all';state.security.casePage=0;return loadSecurityCases();}
      if(action==='save-flag-review')return saveFlagReview();
      if(action==='create-case-from-profile')return createInvestigation();
      if(action==='create-case-from-flag')return createFlagInvestigation();
      if(action==='append-case-history')return appendCaseHistory();
      if(action==='open-flag-finances'){const f=state.security.flag;if(f)return openCitizenSection(f.citizen_id,'finances');return;}
      if(action==='open-citizen'&&state.route==='security'&&state.security.flag)return openCitizenSection(target.dataset.citizen);
      if(action==='search-directory'){state.directory.query=rootNode.querySelector('[data-field="directory-query"]').value.trim();state.directory.status=rootNode.querySelector('[data-field="directory-status"]').value;state.directory.reconciliation=rootNode.querySelector('[data-field="directory-reconciliation"]').value;state.directory.sort=rootNode.querySelector('[data-field="directory-sort"]').value;state.directory.direction=rootNode.querySelector('[data-field="directory-direction"]').value;state.directory.offset=0;return loadDirectory();}
      if(action==='open-citizen')return openCitizenSection(target.dataset.citizen);
      if(action==='back-directory'){state.route='directory';state.error='';return loadDirectory();}
      if(action==='profile-tab'){state.section=target.dataset.tab;state.error='';return loadSection();}
      if(action==='directory-prev'){state.directory.offset=Math.max(0,state.directory.offset-PAGE_SIZE);return loadDirectory();}
      if(action==='directory-next'){state.directory.offset+=PAGE_SIZE;return loadDirectory();}
      if((action==='page-prev'||action==='page-next')&&target.dataset.page==='security'){
        state.security.page=Math.max(0,state.security.page+(action==='page-prev'?-1:1));return loadSecurityDashboard();
      }
      if((action==='page-prev'||action==='page-next')&&target.dataset.page==='cases'){
        state.security.casePage=Math.max(0,state.security.casePage+(action==='page-prev'?-1:1));return loadSecurityCases();
      }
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
    if(options.initialRoute==='approvals') void loadActionProposals('all');
    else if(options.initialRoute==='security') void loadSecurityDashboard(); else void loadDirectory();
    async function refresh() {
      if (state.route === 'security') {
        const s=state.security;
        if (s.view==='approvals') return loadActionProposals(s.proposalStatus);
        if (s.view==='proposal'&&s.proposal) return loadActionProposal(s.proposal.proposal_id);
        if (s.view==='cases') return loadSecurityCases();
        if (s.view==='case'&&s.caseDetail) return loadSecurityCase(s.caseDetail.case_id);
        if (s.view==='flag'&&s.flag) return loadSecurityFlag(s.flag.flag_id);
        return loadSecurityDashboard();
      }
      if (state.profile) return loadProfile(state.profile.citizen_id);
      return loadDirectory();
    }
    return { state, refresh, openCitizen: loadProfile, destroy(){rootNode.replaceChildren();} };
  }

  const exported={ RPC, PAGE_SIZE, escapeHtml:esc, formatMoney:money, formatDate:date, transactionLabel, activityLabel, mount };
  if(typeof module==='object'&&module.exports) module.exports=exported;
  if(typeof window!=='undefined') window.TyrannyTecCitizenManagement=exported;
})(typeof window!=='undefined'?window:globalThis);
