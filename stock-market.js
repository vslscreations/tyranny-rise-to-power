/* Fictional share market. Quotes, orders, fees, shares, wallet and history are server-owned. */
window.TyrannyStockMarket = (() => {
  const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money=value=>Number(value||0).toLocaleString(undefined,{style:'currency',currency:'USD'});
  let host=null,data=null,busy=false,error='',notice='',request=0,quote=null,pendingFingerprint=null;
  let selection={symbol:'CIV',side:'buy',shares:1},pendingRequestId=null;
  const amount=(form,key)=>Number.parseInt(form.elements[key]?.value,10);

  function render(){
    if(!host?.isConnected)return;
    if(!data){host.innerHTML=`<section class="stock-shell"><header class="stock-head"><div><span class="section-kicker">TYRANNY EXCHANGE</span><h2>Stock Exchange</h2><p>Build wealth by investing in fictional public companies.</p></div><button type="button" data-stock-refresh ${busy?'disabled':''}>Refresh</button></header>${error?`<div class="stock-alert" role="alert">${escape(error)}</div>`:`<div class="stock-loading">Loading your portfolio and market quotes…</div>`}</section>`;bindCommon();return;}
    const portfolio=(data.positions||[]).filter(x=>Number(x.shares)>0);
    const recent=data.history||[];
    host.innerHTML=`<section class="stock-shell">
      <header class="stock-head"><div><span class="section-kicker">TYRANNY EXCHANGE</span><h2>Stock Exchange</h2><p>Invest in fictional companies. Prices update every 15 minutes.</p></div><button type="button" data-stock-refresh ${busy?'disabled':''}>Refresh</button></header>
      <div class="stock-overview"><div><span>Available balance</span><strong>${money(data.balance)}</strong></div><div><span>Portfolio value</span><strong>${money(data.portfolio_value)}</strong></div><div><span>Unrealized gain / loss</span><strong class="${Number(data.unrealized_pl)>=0?'stock-positive':'stock-negative'}">${Number(data.unrealized_pl)>0?'+':''}${money(data.unrealized_pl)}</strong></div></div>
      <div class="stock-notice" role="status">${escape(notice||'Trades execute at the current server quote. Trading fee: 1% (minimum $1.00).')}</div>${error?`<div class="stock-alert" role="alert">${escape(error)}</div>`:''}
      <h3>Market listings</h3><div class="stock-list">${(data.companies||[]).map(company=>{const change=Number(company.change_percent);return `<article class="stock-company"><div class="stock-company-title"><div><strong>${escape(company.symbol)}</strong><span>${escape(company.name)}</span></div><span class="${change>=0?'stock-positive':'stock-negative'}">${change>0?'+':''}${change.toFixed(2)}%</span></div><p>${escape(company.sector)} · ${escape(company.description)}</p><div class="stock-company-price"><strong>${money(company.price)}</strong><span>per share</span></div><button type="button" data-stock-select="${escape(company.symbol)}" ${busy?'disabled':''}>Trade shares</button></article>`;}).join('')}</div>
      <h3>Your holdings</h3>${portfolio.length?`<div class="stock-table-wrap"><table class="stock-table"><thead><tr><th>Company</th><th>Shares</th><th>Avg. cost</th><th>Value</th><th>Gain / loss</th><th></th></tr></thead><tbody>${portfolio.map(position=>`<tr><td><strong>${escape(position.symbol)}</strong></td><td>${Number(position.shares)}</td><td>${money(position.average_cost)}</td><td>${money(position.market_value)}</td><td class="${Number(position.unrealized_pl)>=0?'stock-positive':'stock-negative'}">${Number(position.unrealized_pl)>0?'+':''}${money(position.unrealized_pl)}</td><td><button type="button" data-stock-sell="${escape(position.symbol)}" ${busy?'disabled':''}>Sell</button></td></tr>`).join('')}</tbody></table></div>`:'<p class="stock-muted">You do not own shares yet. Choose a listing to place your first order.</p>'}
      <details class="stock-order" ${quote?'open':''}><summary>Place an order</summary><form data-stock-form><label>Company<select name="symbol" ${busy?'disabled':''}>${(data.companies||[]).map(c=>`<option value="${escape(c.symbol)}" ${selection.symbol===c.symbol?'selected':''}>${escape(c.symbol)} · ${escape(c.name)} (${money(c.price)}/share)</option>`).join('')}</select></label><label>Order<select name="side" ${busy?'disabled':''}><option value="buy" ${selection.side==='buy'?'selected':''}>Buy</option><option value="sell" ${selection.side==='sell'?'selected':''}>Sell</option></select></label><label>Whole shares<input name="shares" type="number" inputmode="numeric" min="1" max="1000" step="1" value="${escape(selection.shares)}" required ${busy?'disabled':''}/></label><p class="stock-order-estimate" data-stock-estimate>Review the live server quote before confirming. Fee: 1% (minimum $1).</p><button type="submit" ${busy?'disabled':''}>${busy?'Getting quote…':'Review live quote'}</button></form>${quote?`<div class="stock-quote-review"><strong>${quote.side==='buy'?'Buy':'Sell'} ${quote.shares} ${escape(quote.symbol)}</strong><span>Price per share: ${money(quote.unit_price)}</span><span>Share value: ${money(quote.gross_amount)}</span><span>Trading fee: ${money(quote.fee)}</span><span>${quote.side==='buy'?'Total cost':'Net proceeds'}: ${money(quote.cash_amount)}</span><p>Prices can change every 15 minutes. The server will verify this quote again when you confirm.</p><button type="button" data-stock-confirm ${busy?'disabled':''}>Confirm ${quote.side==='buy'?'purchase':'sale'}</button><button type="button" data-stock-cancel ${busy?'disabled':''}>Cancel</button></div>`:''}</details>
      <details class="stock-history"><summary>Recent trades</summary>${recent.length?`<div class="stock-history-list">${recent.map(t=>`<div><span><strong>${escape(t.side.toUpperCase())}</strong> ${Number(t.shares)} ${escape(t.symbol)}</span><span>${money(t.gross_amount)} gross · ${money(t.fee)} fee</span><time>${escape(new Date(t.created_at).toLocaleString())}</time></div>`).join('')}</div>`:'<p class="stock-muted">No trades yet.</p>'}</details>
      <p class="stock-disclaimer">All companies and prices are fictional game content. Share prices can rise or fall. You may lose game money. There are no deposits, withdrawals, or real-world securities.</p>
    </section>`;
    bindCommon();
    host.querySelectorAll('[data-stock-select]').forEach(button=>button.addEventListener('click',()=>{selection.symbol=button.dataset.stockSelect;host.querySelector('[data-stock-form]')?.scrollIntoView({behavior:'smooth',block:'center'});host.querySelector('[data-stock-form] select[name="symbol"]').value=selection.symbol;host.querySelector('.stock-order').open=true;}));
    host.querySelectorAll('[data-stock-sell]').forEach(button=>button.addEventListener('click',()=>{selection={symbol:button.dataset.stockSell,side:'sell',shares:1};host.querySelector('[data-stock-form] select[name="symbol"]').value=selection.symbol;host.querySelector('[data-stock-form] select[name="side"]').value='sell';host.querySelector('.stock-order').open=true;host.querySelector('[data-stock-form]').scrollIntoView({behavior:'smooth',block:'center'});}));
    const form=host.querySelector('[data-stock-form]');
    const estimate=()=>{selection={symbol:form.elements.symbol.value,side:form.elements.side.value,shares:form.elements.shares.value};const company=data.companies.find(c=>c.symbol===selection.symbol);const gross=Number(company?.price||0)*amount(form,'shares');host.querySelector('[data-stock-estimate]').textContent=`Indicative total ${money(selection.side==='buy'?gross+Math.max(1,gross*.01):Math.max(0,gross-Math.max(1,gross*.01)))} at current displayed price. Final quote and fee are confirmed by the server.`;};
    const invalidateQuote=()=>{quote=null;host.querySelector('.stock-quote-review')?.remove();estimate();};
    form.addEventListener('change',invalidateQuote);form.elements.shares.addEventListener('input',invalidateQuote);form.addEventListener('submit',event=>{event.preventDefault();selection={symbol:form.elements.symbol.value,side:form.elements.side.value,shares:form.elements.shares.value};void reviewQuote();});
    host.querySelector('[data-stock-confirm]')?.addEventListener('click',()=>void trade());
    host.querySelector('[data-stock-cancel]')?.addEventListener('click',()=>{quote=null;render();});
  }
  function bindCommon(){host?.querySelector('[data-stock-refresh]')?.addEventListener('click',()=>void load());}
  async function reviewQuote(){
    if(busy||!host?.isConnected)return;const shares=Number(selection.shares);
    if(!Number.isInteger(shares)||shares<1||shares>1000){error='Enter a whole number of shares from 1 to 1,000.';render();return;}
    busy=true;error='';quote=null;render();
    try{const {data:result,error:rpcError}=await getAuthClient().rpc('quote_stock',{p_symbol:selection.symbol,p_side:selection.side,p_shares:shares});if(rpcError)throw rpcError;quote=result;}
    catch(e){error=e?.message?.includes('Insufficient')?'Your available balance is too low for this order and its fee.':e?.message?.includes('share')?'You do not have enough shares for this sale.':'A quote is not available. Review the order and try again.';}
    finally{busy=false;render();}
  }
  async function load(){
    if(!host?.isConnected||busy)return;const token=++request;busy=true;error='';render();
    try{const {data:result,error:rpcError}=await getAuthClient().rpc('get_stock_market');if(token!==request)return;if(rpcError)throw rpcError;data=result;notice='';}
    catch(e){if(token!==request)return;data=null;error=e?.code==='42501'?'Sign in as a citizen to use the Stock Exchange.':'Market data could not be loaded. Refresh to try again.';}
    finally{if(token===request){busy=false;render();}}
  }
  async function trade(){
    if(busy||!host?.isConnected)return;const shares=Number(selection.shares);if(!Number.isInteger(shares)||shares<1||shares>1000){error='Enter a whole number of shares from 1 to 1,000.';render();return;}
    if(pendingFingerprint&&pendingFingerprint!==`${selection.symbol}:${selection.side}:${shares}`){error='A previous order has an unconfirmed response. Retry those same shares first to check whether it completed.';render();return;}
    if(!quote)return;
    busy=true;error='';notice='';render();
    try{
      pendingRequestId=pendingRequestId||crypto.randomUUID();pendingFingerprint=pendingFingerprint||`${selection.symbol}:${selection.side}:${shares}`;
      const {data:result,error:rpcError}=await getAuthClient().rpc('trade_stock',{p_symbol:selection.symbol,p_side:selection.side,p_shares:shares,p_expected_price:quote.unit_price,p_request_id:pendingRequestId});
      if(rpcError)throw rpcError;
      notice=`${result.side==='buy'?'Bought':'Sold'} ${result.shares} ${result.symbol} share${result.shares===1?'':'s'} at ${money(result.unit_price)} each. ${money(result.fee)} trading fee. New balance ${money(result.balance_after)}.`;
      data=null;quote=null;pendingRequestId=null;pendingFingerprint=null;
    }catch(e){error=e?.message?.includes('changed')?'The price changed. Review a fresh quote before trading.':e?.message?.includes('Insufficient')?'Your available balance is too low for this order and its fee.':e?.message?.includes('share')?'You do not have enough shares to sell that order.':'The order could not be completed. Review your balance and try again.';}
    finally{busy=false;if(error||!host?.isConnected){quote=null;render();}else await load();}
  }
  function renderInto(element){host=element;if(!host)return;data=null;quote=null;error='';notice='';return load();}
  function close(){request++;busy=false;host=null;quote=null;}
  return {render:renderInto,close,refresh:load};
})();
