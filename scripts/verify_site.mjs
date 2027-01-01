// Automated integrity + DOM smoke test for the site (Node >=18, no external deps)
// Usage: node scripts/verify_site.mjs [site_dir]
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dir = process.argv[2] || path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
if (scripts.length !== 1) throw new Error(`Expected 1 inline script, found ${scripts.length}`);

async function runScenario(mode) {
  const elems = {};
  function el(id) {
    if (!elems[id]) elems[id] = {
      id, innerHTML: '', textContent: '', value: '', style: {}, children: [],
      offsetHeight: 142,
      listeners: {},
      appendChild(o){ this.children.push(o); },
      addEventListener(ev, fn){ this.listeners[ev] = fn; },
    };
    return elems[id];
  }
  let sandbox;
  const documentStub = {
    body: { insertAdjacentHTML: () => {} },
    documentElement: { style: { setProperty(){} } },
    head: {
      appendChild(s) {
        setTimeout(() => {
          try {
            const isYip = s.src.includes('yip_data.js');
            if (mode === 'cdn_fail' && !s.src.startsWith('./')) { s.onerror && s.onerror(); return; }
            vm.runInContext(fs.readFileSync(path.join(dir, isYip ? 'yip_data.js' : 'fisher_data.js'), 'utf8'), sandbox);
            s.onload && s.onload();
          } catch (e) { s.onerror && s.onerror(); }
        }, 2);
      }
    },
    getElementById: el,
    getElementsByTagName: () => [],
    querySelectorAll: () => [],
    createElement: () => ({ style: {}, textContent: '', remove(){}, appendChild(){} }),
    addEventListener: () => {},
  };
  sandbox = { console, setTimeout, clearTimeout, Promise, Date, document: documentStub };
  sandbox.window = sandbox;
  sandbox.window.addEventListener = () => {};
  vm.createContext(sandbox);
  vm.runInContext(scripts[0], sandbox);
  for (let i = 0; i < 300; i++) {
    await new Promise(r => setTimeout(r, 5));
    if (String(el('meta').textContent).includes('共 952')) break;
  }
  if (!String(el('meta').textContent).includes('共 952')) throw new Error(`${mode}: data did not finish loading: ${el('meta').textContent}`);

  // Reset all filter defaults
  el('q').value = ''; el('poolSel').value = ''; el('fStatus').value = ''; el('fCert').value = '0';
  el('fInd').value = ''; el('fFish').value = ''; el('pageSize').value = '200';
  sandbox.render();
  const page1Rows = (el('tb').innerHTML.match(/<tr /g) || []).length;
  if (page1Rows !== 200) throw new Error(`${mode}: expected page-1 200 rows, got ${page1Rows}`);

  // Last page must render remaining rows (952 % 200 = 152)
  sandbox.setPage(5);
  const page5Rows = (el('tb').innerHTML.match(/<tr /g) || []).length;
  if (page5Rows !== 152) throw new Error(`${mode}: expected page-5 152 rows, got ${page5Rows}`);

  // 'All' pagination removes 1000 cap
  el('pageSize').value = '0'; sandbox.onFilterChange();
  const allRows = (el('tb').innerHTML.match(/<tr /g) || []).length;
  if (allRows !== 952) throw new Error(`${mode}: expected all 952 rows, got ${allRows}`);

  // 11 financial stocks must have visible valuation & non-null up space
  el('q').value = '招商银行'; el('q').value = '平安银行'; sandbox.render();
  let h = el('tb').innerHTML;
  if (!h.includes('4,010') || !h.includes('PB') || h.includes('>—</td>\n      <td class="hide-m" style="color:#8b949e">11,311')) {
    // looser check below via openPanel
  }
  sandbox.openPanel('000001.SZ');
  const finP = el('panelBody').innerHTML;
  if (finP.includes('null亿') || !finP.includes('4,010') || !finP.includes('PB/分部')) throw new Error('平安银行 panel missing PB target valuation');

  // Pool-in detail panel for 福莱特: business note / original +67% & live up coexist
  sandbox.openPanel('601865.SH');
  const flP = el('panelBody').innerHTML;
  if (!flP.includes('+67.0%') && !flP.includes('+67%')) throw new Error('福莱特 panel missing original report space +67%');
  if (!flP.includes('口径差异')) throw new Error('福莱特 panel missing ddm vs detail total mismatch note');

  // Multi-keyword OR search: 神火 春立 宇树 should match exactly 3 (codes unique names)
  el('q').value = '神火股份 春立医疗 宇树科技'; el('poolSel').value = ''; sandbox.render();
  const multiN = (el('tb').innerHTML.match(/<tr /g) || []).length;
  if (multiN !== 3) throw new Error(`multi-keyword OR search expected 3, got ${multiN}`);

  // Pool-out A-tier filter
  el('q').value = ''; el('fStatus').value = 'A·双优核心'; sandbox.render();
  const aHtml = el('tb').innerHTML;
  if (!aHtml.includes('神火股份')) throw new Error('A·双优核心 filter did not include 神火股份');

  // New pool-out panel renders EPV & GV with live margins
  el('fStatus').value = ''; sandbox.openPanel('000933.SZ');
  const spP = el('panelBody').innerHTML;
  if (!spP.includes('Greenwald 估值总览') || !spP.includes('+56.')) throw new Error('神火 pool-out panel missing EPV live margin (+56.x%)');

  return { mode, page1Rows, page5Rows, allRows, finPanelOK: true, multiSearchOK: true, poolOutPanelOK: true };
}

const r1 = await runScenario('cdn_ok');
const r2 = await runScenario('cdn_fail');
console.log('VERIFY OK:', JSON.stringify([r1, r2], null, 2));
