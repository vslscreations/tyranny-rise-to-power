/* iMap Control Center — versioned owner controls for encounter, economy, and walking rules. */
(function (root) {
  'use strict';

  const CATEGORIES = [['trivia','Trivia'],['moral','Moral'],['financial','Financial'],['crime','Crime'],['social','Social'],['rare','Rare'],['moneytree','MoneyTree']];
  const TIERS = [['common','Common'],['moderate','Moderate'],['high','High'],['exceptional','Exceptional']];
  const INVESTMENTS = [['double','Double'],['strong','Strong'],['even','Break even'],['half','Half'],['total_loss','Total loss']];
  const CRIME = [['no_loss','Avoided'],['minor','Minor'],['moderate','Moderate'],['severe','Severe']];
  const XP = [
    ['imap_encounter_common','Common encounter'],['imap_encounter_moderate','Moderate encounter'],['imap_encounter_high','High encounter'],
    ['imap_encounter_exceptional','Exceptional encounter'],['imap_lap','Lap'],['imap_investment_profit_small','Investment profit $1–5'],
    ['imap_investment_profit_medium','Investment profit $6–15'],['imap_investment_profit_large','Investment profit $16–49'],
    ['imap_investment_profit_major','Investment profit $50+'],['imap_crime_avoided','Crime avoided'],
  ];

  function atPath(value, path) { return path.split('.').reduce((node, key) => node && node[key], value); }
  function putPath(value, path, next) {
    const keys = path.split('.'); let node = value;
    for (const key of keys.slice(0, -1)) node = node[key];
    node[keys[keys.length - 1]] = next;
  }
  function fieldsFor(section) {
    if (section === 'encounters') return [
      { group: 'Frequency', fields: [{ path: 'encounter_frequency_bp', label: 'Encounter chance per step (%)', min: 0, max: 100, step: 0.01, multiplier: 0.01 },
        { path: 'night_crime_weight_bp', label: 'Crime share at night (%)', min: 0, max: 100, step: 0.01, multiplier: 0.01 }] },
      { group: 'Category selection', fields: CATEGORIES.flatMap(([key, label]) => [
        { path: `category_enabled.${key}`, label: `${label} available`, type: 'checkbox' },
        { path: `category_weights.${key}`, label: `${label} weight (%)`, min: 0, max: 100, step: 0.01, multiplier: 0.01 },
        { path: `cooldowns.${key}`, label: `${label} cooldown (days)`, min: 0, max: 365, step: 1,
          locked: key === 'moneytree' || key === 'social' },
      ]) },
    ];
    if (section === 'economy') return [
      { group: 'Encounter cash rewards ($)', fields: [...TIERS.map(([key,label]) => ({ path: `reward_cash.${key}`, label, min: 0, max: 50, step: 0.01 })),
        { path: 'reward_cash.lap', label: 'Lap', min: 0, max: 50, step: 0.01 }] },
      { group: 'XP rewards', fields: XP.map(([key,label]) => ({ path: `reward_xp.${key}`, label, min: 0, max: 5, step: 1 })) },
      { group: 'Moral losses ($)', fields: TIERS.map(([key,label]) => ({ path: `moral_losses.${key}`, label, min: 0, max: 50, step: 0.01 })) },
      { group: 'Investment', fields: [
        { path: 'investment.min_balance', label: 'Minimum eligible balance ($)', min: 1, max: 100, step: 1 },
        { path: 'investment.stake_pct', label: 'Stake (% of balance)', min: 0.01, max: 10, step: 0.01, multiplier: 100 },
        { path: 'investment.stake_min', label: 'Minimum stake ($)', min: 1, max: 100, step: 1 },
        { path: 'investment.stake_cap', label: 'Maximum stake ($)', min: 1, max: 100, step: 1 },
        ...INVESTMENTS.flatMap(([key,label]) => [
          { path: `investment.outcomes.${key}.probability_bp`, label: `${label} chance (%)`, min: 0, max: 100, step: 0.01, multiplier: 0.01 },
          { path: `investment.outcomes.${key}.gross_multiplier`, label: `${label} gross return (× stake)`, min: 0, max: 2, step: 0.01 },
        ]),
      ] },
      { group: 'Petty crime', fields: [
        { path: 'crime.max_loss', label: 'Maximum loss ($)', min: 1, max: 100, step: 1 },
        { path: 'crime.max_loss_pct', label: 'Maximum loss (% of balance)', min: 0.01, max: 10, step: 0.01, multiplier: 100 },
        ...CRIME.flatMap(([key,label]) => [
          { path: `crime.outcomes.${key}.probability_bp`, label: `${label} chance (%)`, min: 0, max: 100, step: 0.01, multiplier: 0.01 },
          { path: `crime.outcomes.${key}.loss_pct`, label: `${label} loss (% of balance)`, min: 0, max: 10, step: 0.01, multiplier: 100 },
        ]),
      ] },
    ];
    return [{ group: 'Daily walking allowance', fields: [
      { path: 'daily_lap_limit', label: 'Daily lap limit', min: 1, max: 4, step: 1 },
      { path: 'daily_step_limit', label: 'Daily step limit (40 squares per lap)', type: 'derived' },
    ] }];
  }

  function rulesSection(section) {
    const titles = { encounters: 'Encounter rules', economy: 'Economy rules', walking: 'Walking rules' };
    return {
      id: section,
      async render(c, mount) {
        const { h } = c;
        const wrap = h('div', { class: 'imap-admin-section', 'data-section-body': section });
        mount.appendChild(wrap);
        let current = await c.rpc('imap_admin_rules_get');
        let draft = JSON.parse(JSON.stringify(current.payload));
        let proposal = null;
        let reasonValue = '';
        const fields = fieldsFor(section);
        const message = h('p', { class: 'imap-admin-msg', role: 'status', 'data-rules-message': '' });

        function render() {
          while (wrap.firstChild) wrap.removeChild(wrap.firstChild);
          wrap.appendChild(h('h3', { text: titles[section] }));
          const versionNote = current.walking_effective_on && section === 'walking'
            ? `Version ${current.version_id}. Walking changes take effect ${current.walking_effective_on} UTC.`
            : `Version ${current.version_id}. Changes require a reason and separate confirmation.`;
          wrap.appendChild(h('p', { class: 'imap-admin-note', text: versionNote }));
          for (const group of fields) {
            const set = h('fieldset', { class: 'imap-admin-rule-set' }, h('legend', { text: group.group }));
            for (const field of group.fields) {
              const stored = atPath(draft, field.path);
              if (field.type === 'derived') {
                set.appendChild(h('p', { class: 'imap-admin-note', text: `${Number(draft.daily_lap_limit) * 40} steps` }));
                continue;
              }
              const props = { type: field.type === 'checkbox' ? 'checkbox' : (field.locked ? 'text' : 'number'),
                'data-rule-path': field.path, disabled: !!proposal || field.locked || null };
              if (field.type === 'checkbox') props.checked = stored === true;
              else if (field.locked) props.value = 'Managed by eligibility rules';
              else Object.assign(props, { min: field.min, max: field.max, step: field.step,
                value: stored == null ? '' : String(Number(stored) * (field.multiplier || 1)) });
              const input = h('input', props);
              if (field.type === 'checkbox') input.checked = stored === true;
              set.appendChild(h('label', { class: 'imap-admin-field' }, h('span', { text: field.label }), input));
            }
            wrap.appendChild(set);
          }
          wrap.appendChild(h('label', { class: 'imap-admin-field' }, h('span', { text: 'Reason for this change' }),
            h('input', { type: 'text', maxlength: 300, 'data-rules-reason': '', value: reasonValue })));
          wrap.appendChild(message);
          if (proposal) {
            wrap.appendChild(h('p', { class: 'imap-admin-note', text: 'Review the displayed values before confirming this rules change.' }));
            wrap.appendChild(h('button', { type: 'button', class: 'imap-admin-btn primary', 'data-rules-apply': '', text: 'Confirm and apply', onclick: () => void apply() }));
          } else {
            wrap.appendChild(h('button', { type: 'button', class: 'imap-admin-btn primary', 'data-rules-propose': '', text: 'Review change', onclick: () => void propose() }));
          }
        }
        function readDraft() {
          const next = JSON.parse(JSON.stringify(current.payload));
          for (const group of fields) for (const field of group.fields) {
            if (field.type === 'derived' || field.locked) continue;
            const input = wrap.querySelector(`[data-rule-path="${field.path}"]`);
            if (field.type === 'checkbox') putPath(next, field.path, !!input.checked);
            else {
              if (!input || input.value === '') throw new Error(`Enter a value for ${field.label}.`);
              putPath(next, field.path, Number(input.value) / (field.multiplier || 1));
            }
          }
          next.daily_step_limit = Number(next.daily_lap_limit) * 40;
          return next;
        }
        async function propose() {
          reasonValue = String(wrap.querySelector('[data-rules-reason]')?.value || '').trim();
          if (!c.validReason(reasonValue)) { message.textContent = 'Enter a reason of 5–300 characters.'; message.setAttribute('data-error', '1'); return; }
          try {
            draft = readDraft();
            const result = await c.rpc('imap_admin_rules_propose', { p_payload: draft, p_base_version_id: current.version_id,
              p_reason: reasonValue, p_request_id: c.newRequestId() });
            proposal = result.proposal_id;
            render(); message.textContent = 'Proposal saved. Confirm to apply the displayed values.';
          } catch (error) { message.textContent = c.errorMessage(error); message.setAttribute('data-error', '1'); }
        }
        async function apply() {
          reasonValue = String(wrap.querySelector('[data-rules-reason]')?.value || '').trim();
          if (!c.validReason(reasonValue)) { message.textContent = 'Enter a reason of 5–300 characters.'; message.setAttribute('data-error', '1'); return; }
          try {
            await c.rpc('imap_admin_rules_apply', { p_proposal_id: proposal, p_reason: reasonValue, p_request_id: c.newRequestId() });
            current = await c.rpc('imap_admin_rules_get'); draft = JSON.parse(JSON.stringify(current.payload)); proposal = null; reasonValue = '';
            render(); message.textContent = 'Rules applied.';
          } catch (error) { message.textContent = c.errorMessage(error); message.setAttribute('data-error', '1'); }
        }
        render();
      },
    };
  }

  const exported = { rulesSection, fieldsFor, atPath, putPath };
  if (typeof module === 'object' && module.exports) module.exports = exported;
  if (typeof window !== 'undefined' && window.TyrannyIMapAdmin) {
    for (const section of ['encounters','economy','walking']) window.TyrannyIMapAdmin.registerSection(rulesSection(section));
  }
})(typeof window !== 'undefined' ? window : globalThis);
