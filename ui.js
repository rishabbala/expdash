// Expdash client. Only cached snapshots are requested; no browser input reaches Slurm.
// Last modified: 2027-01-02

'use strict';
const el = id => document.getElementById(id);
const names = {all:'All', owl:'OWL', falcon:'Falcon', tinkercliffs:'TinkerCliffs', gcloud:'GCloud'};
const states = {active:'Active', queued:'Queued', blocked:'Blocked', completed:'Completed'};
const views = {runs:'Experiments', cards:'GPUs', jobs:'Resources'};
const escapeHTML = value => String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[ch]));
const now = () => Math.floor(Date.now()/1000);
const clock = stamp => new Date(stamp*1000).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit', second:'2-digit'});
const opened = new Set();
let data, cluster = 'all', view = 'runs', state = 'active', offline = false;
const local = ['127.0.0.1','localhost'].includes(location.hostname);
const endpoint = local?'/api/status':'https://api.github.com/repos/rishabbala/expdash/contents/status.json?ref=data';
const key = local && (location.hash.slice(1) || sessionStorage.getItem('expdash'));
if (local && location.hash) {
	sessionStorage.setItem('expdash',key);
	history.replaceState(null,'','/');
}

// Use the same public instance names in the chart, alerts and details, without exposing SSH aliases.
function resourceName(j, separator=' ') {
	if (j.cluster==='gcloud') return `instance-${j.id}`;
	return `${names[j.cluster] ?? 'Cluster'}${separator}${j.id}`;
}

function duration(seconds) {
	if (seconds == null) return 'unknown';
	if (seconds < 60) return '<1m';
	const m = Math.floor(seconds/60), h = Math.floor(m/60);
	if (!h) return `${m}m`;
	return h < 24 ? `${h}h ${m%60}m` : `${Math.floor(h/24)}d ${h%24}h`;
}

function button(group,id,label,chosen,style='') {
	return `<button type="button" data-${group}="${id}" class="${style}" aria-pressed="${chosen}">${label}</button>`;
}

function counter(label,done,total) {
	return `<div class="numeric">${escapeHTML(label)} · ${done} / ${total}<progress aria-label="${escapeHTML(label)}" max="${total}" value="${done}"></progress></div>`;
}

// The overview respects the cluster filter, not the detail search, so blockers never disappear behind a query.
function overview(jobs,incomplete) {
	const items = jobs.filter(j=>j.state!=='PENDING');
	const counts = j=>['active','queued','blocked'].map(s=>(j.runs||[]).filter(r=>r.status===s).length);
	const max = Math.max(1,...items.map(j=>counts(j).reduce((a,b)=>a+b,0)));
	const bars = items.map(j=>{
		const nums = counts(j);
		const title = escapeHTML(resourceName(j));
		const caption = `${nums[0]} active, ${nums[1]} queued, ${nums[2]} blocked`;
		const segments = nums.map((n,i)=>`<rect x="${100*nums.slice(0,i).reduce((a,b)=>a+b,0)/max}%" width="${100*n/max}%" height="12" class="series${i}"/>`).join('');
		const text = j.problem?'No queue data':`<svg class="bars" aria-hidden="true">${segments}</svg><span class="totals"><b>${nums[0]}</b><b>${nums[1]}</b><b class="${nums[2]?'hot':''}">${nums[2]}</b></span>`;
		return `<button data-job="${escapeHTML(j.id)}" data-origin="${j.cluster}" class="barline" aria-label="${title}: ${j.problem?'No queue data':caption}"><span>${title}</span>${text}</button>`;
	}).join('');
	const blocked = items.flatMap(j=>(j.runs||[]).filter(r=>r.status==='blocked').map(r=>({j,r})));
	const historical = items.flatMap(j=>(j.runs||[]).filter(r=>r.previouslyBlocked && r.status!=='blocked').map(r=>
		`<button class="past" data-job="${escapeHTML(j.id)}" data-origin="${j.cluster}" data-history="${r.status}"><small>${escapeHTML(resourceName(j,' / '))} · Now ${states[r.status].toLowerCase()}</small><strong>${escapeHTML(r.name)}</strong>${r.priorReason?`<small>Past: ${escapeHTML(r.priorReason)}</small>`:''}</button>`));
	const outdated = offline || data.error || now()-data.stamp>=300;
	const issues = items.flatMap(j=>[...(j.notes||[]),...(j.runs||[]).filter(r=>r.status==='active' && (r.error||!r.stamp||data.stamp-r.stamp>=1800)).map(r=>`${r.name} · ${r.error?'Error in log':!r.stamp?'Log unavailable':'No log change for '+duration(data.stamp-r.stamp)}`)].map(line=>`<li>${escapeHTML(resourceName(j))} · ${escapeHTML(line)}</li>`));
	const alerts = blocked.map(({j,r})=>`<button class="incident" data-job="${escapeHTML(j.id)}" data-origin="${j.cluster}" data-blocker="true"><small>${escapeHTML(resourceName(j,' / '))}${j.cluster==='gcloud'?'':' · '+escapeHTML(j.node)} · ${r.attempts==null?'Queue reported a failure':r.attempts+' attempts'}</small><strong>${escapeHTML(r.name)}</strong><span>${escapeHTML(r.last||'No cause reported')}</span></button>`).join('');
	el('board').innerHTML = `<div class="box chart"><div class="flex"><h2>By allocation or instance</h2><small>Experiment counts</small></div>
		<div class="legend"><span>Active</span><span>Queued</span><span>Blocked</span></div>${bars||'<p>No resources reported.</p>'}
		${issues.length?`<details open><summary>${outdated?'Last known issues':'Current issues to check'} · ${issues.length}</summary><ul>${issues.join('')}</ul></details>`:''}</div>
		<div class="box blockers ${blocked.length?'urgent':''}"><h2>${outdated?'Blocked at last update':'Currently blocked'} · ${blocked.length}${incomplete?' (partial)':''}</h2>${alerts||`<p>${incomplete?'Queue coverage incomplete.':'No blocked experiments reported.'}</p>`}</div>
		${historical.length?`<details class="box history" ${opened.has('history')?'open':''}><summary>Previously blocked · ${historical.length} <small>Not in the blocked count</small></summary>${historical.join('')}</details>`:''}`;
}

function experiment(j,r) {
	const id = escapeHTML(`${j.cluster}/${j.id}/${r.name}`);
	const age = r.stamp ? data.stamp-r.stamp : null;
	const recent = age == null ? 'No worker log time' : `Log ${duration(age)} ago`;
	const active = r.status==='active';
	const note = r.error ? 'Error in log' : age>=1800 ? 'Quiet log' : states[r.status];
	const gpu = r.devices?.length ? `Local GPU ${r.devices.join(', ')}` : 'GPU unknown';
	const label = j.stale ? 'Last known' : note;
	const past = r.previouslyBlocked && r.status!=='blocked';
	const tag = `<span class="tag ${j.stale||r.error||age>=1800?'check':r.status}">${label}</span>${past?'<small class="history-label">Previously blocked</small>':''}`;
	const attempts = r.attempts == null ? (r.status==='completed'?'Verified by queue':'Attempt history unavailable') : `Attempts: ${r.attempts} · retries: ${r.retries} · moved to back: ${r.rotations}`;
	const prior = past && r.priorReason ? `<p>Previous block: ${escapeHTML(r.priorReason)}</p>` : '';
	const latest = prior + (r.last && r.last!==r.priorReason ? `<p>${r.status==='blocked'?'Current blocker':'Previous attempt'}: ${escapeHTML(r.last)}</p>` : '');
	return `<details data-id="${id}" ${opened.has(id)?'open':''}>
		<summary class="row">
			<div><b>${escapeHTML(r.name)}</b><p>${active?gpu:attempts}</p></div>
			<div>${active?escapeHTML(r.stage||'Awaiting log'):states[r.status]}${r.metric?`<small>Last ${escapeHTML(r.metric[0])} average @${r.metric[1]} · ${r.metric[2]}%</small>`:''}${r.status==='blocked'?`<small class="warn">${escapeHTML(r.last||'No cause reported')}</small>`:''}</div>
			${r.count?counter(...r.count):'<div class="muted">'+(active?'No recent counter':'')+'</div>'}
			<div class="end">${tag}${active?`<small>${recent}</small>`:''}</div>
		</summary>
		<div class="details"><p>${attempts}</p>${latest}
			${active?`<p>${r.stamp?'Last worker log change: '+new Date(r.stamp*1000).toLocaleString():'Worker log unavailable'}. Counters are the last reported batch or phase, not overall completion.</p>`:''}
		</div></details>`;
}

function cards(j) {
	if (!j.cards?.length) return `<div class="details">${j.gpus??'Unknown'} allocated · device mapping unavailable</div>`;
	return j.cards.map(g=>{
		const runs = j.runs.filter(r=>r.status==='active'&&r.devices.includes(g.local));
		const title = runs.map(r=>escapeHTML(r.name)).join(' · ') || 'No mapped experiment';
		const measured = g.util!=null;
		return `<div class="row"><div>${title}</div>
			<div><b>GPU ${g.local} · host ${g.host}</b><small>${escapeHTML(g.model||'Model unknown')}</small></div>
			<div>${measured?`${g.util}% compute<progress aria-label="Compute" value="${g.util}" max="100"></progress>`:'Telemetry unavailable'}</div>
			<div>${measured?`${(g.used/1024).toFixed(1)} / ${(g.total/1024).toFixed(1)} GiB<progress aria-label="Memory" value="${g.used}" max="${g.total}"></progress>`:'Memory unknown'}</div></div>`;
	}).join('');
}

function allocation(j,runs) {
	const pending = j.state==='PENDING';
	const cloud = j.cluster==='gcloud';
	const right = cloud ? (j.gpus==null?'GPU count unavailable':`${j.gpus} GPUs`) : pending ? 'Waiting for resources' : `${j.gpus??'?'} GPUs · ${duration(j.left)} left`;
	const details = j.problem || j.notes?.join(' · ') || (pending?'Waiting for allocation':`${j.runs?.filter(r=>r.status==='active').length??0} active experiments`);
	let body;
	if (view==='runs') body = runs.map(r=>experiment(j,r)).join('');
	if (view==='cards') body = cards(j);
	if (view==='jobs') {
		const timing = cloud ? (j.stamp?'Sampled '+clock(j.stamp):'No sample') : pending?'Not started':duration(j.elapsed)+' elapsed';
		body = `<div class="row"><div>${escapeHTML(j.name)}</div><div>${escapeHTML(j.state)}</div><div>${timing}</div><div>${escapeHTML(j.stale&&!j.stamp?'No data':details)}</div></div>`;
		body += (j.runs||[]).filter(r=>r.status!=='completed').map(r=>experiment(j,r)).join('');
	}
	const heading = cloud ? escapeHTML(resourceName(j)) : `${escapeHTML(pending?'Pending':j.node)} <small>${escapeHTML(resourceName(j,' / '))}</small>`;
	return `<section class="box"><div class="cap flex"><h2>${heading}</h2>
		<span class="${j.stale?'warn':'muted'}">${j.stale?'Last known · ':''}${right}</span></div>${body}</section>`;
}

function render() {
	if (!data?.clusters) return;
	const clusters = Object.entries(data.clusters).filter(([k])=>cluster==='all'||cluster===k);
	const jobs = clusters.flatMap(([,s])=>s.jobs.map(j=>({...j,stale:!!s.error||!!j.stale})));
	const fresh = jobs.filter(j=>!j.stale);
	const all = fresh.flatMap(j=>j.runs||[]);
	const total = fresh.filter(j=>j.state!=='PENDING').reduce((sum,j)=>sum+(j.gpus||0),0);
	const missing = clusters.filter(([,s])=>s.error);
	const unavailable = jobs.filter(j=>j.cluster==='gcloud' && j.stale);
	const incomplete = missing.length>0 || unavailable.length>0 || fresh.some(j=>j.problem || (j.cluster==='gcloud' && j.gpus==null));
	const warnings = missing.map(([k,s])=>`${names[k] ?? 'Cluster'} unavailable${s.stamp?' · last snapshot '+clock(s.stamp):''}. Excluded from totals.`);
	for (const j of unavailable) warnings.push(`${resourceName(j)} unavailable${j.stamp?' · last sample '+clock(j.stamp):''}. Excluded from totals.`);
	for (const j of fresh.filter(j=>j.cluster==='gcloud' && j.gpus==null)) warnings.push(`${resourceName(j)} GPU readings unavailable.`);
	if (fresh.some(j=>j.problem)) warnings.push('Some queue details are unavailable. See Resources.');
	const age = now()-data.stamp;
	if (offline || data.error || age>=300) warnings.unshift(`${age>=600?'Publisher offline or delayed':age>=300?'Stale snapshot':'Refresh failed'} · Last snapshot ${duration(age)} ago. Counts and blockers are last known, not live.`);
	el('sync').textContent = `${offline||data.error||age>=300?'Last seen':'Updated'} ${new Date(data.stamp*1000).toLocaleString()}`;
	el('cadence').textContent = local?'Private · 60s polling':'Public · snapshots every 2 min';
	overview(fresh,incomplete);
	el('alert').textContent = warnings.join(' ');
	el('content').hidden = false;
	el('loading').hidden = true;
	el('clusters').innerHTML = Object.entries(names).filter(([id])=>id==='all'||data.clusters[id]).map(([id,name])=>{
		const source = data.clusters[id];
		const partial = source?.error || source?.jobs.some(j=>j.stale||j.problem);
		return button('cluster',id,(id==='all'?'':`<i class="dot ${partial?'old':''}"></i>`)+name,id===cluster);
	}).join('');
	el('metrics').innerHTML = Object.entries({...states,cards:'GPUs'}).map(([id,label])=>{
		const n = id==='cards'?total:all.filter(r=>r.status===id).length;
		const number = !fresh.length && incomplete ? '—' : n+(incomplete?'*':'');
		return button('metric',id,`${label}<b>${number}</b>`,view==='runs'?id===state:id===view,id==='blocked'&&n?'attention':'');
	}).join('');
	el('tabs').innerHTML = Object.entries(views).map(([id,label])=>button('view',id,label,id===view)).join('');
	const term = el('filter').value.trim().toLowerCase();
	const instance = term.match(/^(?:(?:gcloud |[\w-]+-)?instance|gci)[ -](\d+)$/);
	const sections = [];
	for (const j of jobs) {
		const match = j.cluster==='gcloud' && instance ? String(j.id)===instance[1] :
			[j.name,j.id,j.node,j.cluster,resourceName(j)].join(' ').toLowerCase().includes(term);
		const runs = (j.runs||[]).filter(r=>match||r.name.toLowerCase().includes(term));
		if (!match&&!runs.length) continue;
		if (view==='cards'&&(j.state==='PENDING'||!j.gpus)) continue;
		const selected = runs.filter(r=>r.status===state);
		if (view==='runs'&&!selected.length) continue;
		sections.push(allocation(j,selected));
	}
	el('rows').innerHTML = sections.join('')||`<div class="empty">${incomplete?'No matching records available. Some clusters could not be reached.':term?'No matches. Try another job, experiment or node.':view==='runs'?`No ${states[state].toLowerCase()} experiments reported for this selection.`:'No matching allocations.'}</div>`;
	el('help').textContent = {
		runs:'Active means claimed by a queue, not verified progress. Bars show the last reported counter, not full-run progress. Quiet means no worker log change in 30 minutes. Expand a run for attempt details. Completed counts cover the queues being monitored.',
		cards:'GPU numbers are local to each allocation or instance; host numbers are physical devices. '+(data.probes?'Telemetry is sampled once per minute where access permits. Missing readings do not mean idle.':'Telemetry probes are disabled.'),
		jobs:'Slurm reports reserved resources. GCloud shows individual instances, not Slurm allocations. Pending allocations are separate from queued experiments.'
	}[view];
}

el('content').addEventListener('click',event=>{
	const button = event.target.closest('button');
	if (!button) return;
	const action = button.dataset;
	if (action.job) {
		cluster=action.origin;
		view=action.blocker||action.history?'runs':'jobs';
		if (action.history) state=action.history;
		if (action.blocker) state='blocked';
		el('filter').value=action.origin==='gcloud'?resourceName({cluster:action.origin,id:action.job}):action.job;
		render();
		el('tabs').scrollIntoView({block:'start'});
		return;
	}
	if (action.cluster) {cluster=action.cluster; el('filter').value='';}
	if (action.metric) el('filter').value='';
	if (action.view) view=action.view;
	if (action.metric==='cards') view='cards';
	else if (action.metric) {state=action.metric; view='runs';}
	render();
});
el('board').addEventListener('toggle',event=>{
	if (!event.target.matches('.history')) return;
	if (event.target.open) opened.add('history');
	else opened.delete('history');
},true);
el('rows').addEventListener('toggle',event=>{
	const detail = event.target;
	if (detail.open) opened.add(detail.dataset.id);
	else opened.delete(detail.dataset.id);
},true);
el('filter').addEventListener('input',render);

let timer, fetching=false;
async function refresh() {
	if (fetching) return;
	clearTimeout(timer);
	if (document.hidden) return;
	if (local && !key) {
		el('loading').textContent='Open the full private link printed by expdash.';
		return;
	}
	fetching=true;
	const controller = new AbortController();
	const timeout = setTimeout(()=>controller.abort(),10000);
	let delay = local?60000:120000;
	try {
		const headers = local?{Authorization:`Bearer ${key}`}:{Accept:'application/vnd.github.raw+json'};
		const response = await fetch(endpoint,{headers,cache:'no-store',signal:controller.signal,credentials:'omit'});
		if (local && response.status===403) {
			el('content').hidden=true;
			el('loading').hidden=false;
			el('loading').textContent='Session ended. Open the new private link from expdash.';
			return;
		}
		if (!response.ok) throw new Error('Unavailable');
		data = await response.json();
		offline=false;
		if (data.loading) {
			el('loading').textContent=data.error?'First refresh failed. Retrying…':'Reading Slurm and experiment queues…';
			delay = data.error?15000:2000;
		} else render();
	} catch {
		offline=true;
		if (data?.clusters) render();
		else el('loading').textContent=local?'Cannot reach expdash. Check the server and SSH tunnel.':'GitHub snapshot unavailable or rate limited. Retrying in two minutes.';
		if (local) delay=10000;
	} finally {
		fetching=false;
		clearTimeout(timeout);
	}
	timer=setTimeout(refresh,delay);
}
document.addEventListener('visibilitychange',()=>{if (!document.hidden) refresh();});
setInterval(()=>{if (!document.hidden && data?.clusters && now()-data.stamp>=300) render();},30000);
refresh();
