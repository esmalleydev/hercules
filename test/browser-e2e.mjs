import { spawn } from 'child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

// Any Chromium-based browser works: CHROME=/path/to/browser npm run test:browser
const CHROME = process.env.CHROME || 'google-chrome';
const profile = mkdtempSync(join(tmpdir(), 'hercules-e2e-'));

// Killed on the way out, pass or fail.
const spawned = [];

async function run() {
  const PORT = '5196';
  console.log('--- Serving the docs on port', PORT);
  spawned.push(spawn(process.execPath, ['docs/serve.mjs', PORT], { stdio: ['ignore', 'ignore', 'inherit'] }));

  await new Promise((resolve, reject) => {
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`http://localhost:${PORT}`);
        if (res.ok) {
          clearInterval(timer);
          resolve();
        }
      } catch (e) {}
    }, 200);
    setTimeout(() => {
      clearInterval(timer);
      reject(new Error('The docs server did not start'));
    }, 10000);
  });

  const browser = spawn(CHROME, [
    '--headless=new',
    '--remote-debugging-port=9230',
    `--user-data-dir=${profile}`,
    'about:blank',
  ], { stdio: 'ignore' });
  browser.on('error', (error) => {
    console.error(`Could not start ${CHROME}: ${error.message}. Set CHROME to your browser.`);
  });
  spawned.push(browser);

  await new Promise((r) => setTimeout(r, 1500));

  const targetRes = await fetch(`http://127.0.0.1:9230/json/new?http://localhost:${PORT}`, { method: 'PUT' });
  const target = await targetRes.json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);

  let id = 1;
  const pending = new Map();
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const msgId = id++;
      pending.set(msgId, { resolve, reject });
      ws.send(JSON.stringify({ id: msgId, method, params }));
    });
  }

  const envoyRenderLogs = [];
  const browserErrors = [];
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(msg.error);
      else resolve(msg.result);
    } else if (msg.method === 'Runtime.consoleAPICalled') {
      const text = msg.params.args.map(a => a.value ?? a.description).join(' ');
      if (text.includes('[Envoy] A layer rendered')) {
        envoyRenderLogs.push(text);
      }
      console.log(`[Browser Console ${msg.params.type}]`, text);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      const line = `[Browser Exception] ` + JSON.stringify(msg.params.exceptionDetails);
      browserErrors.push(line);
      console.error(line);
    }
  };

  await new Promise((r) => ws.onopen = r);
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.navigate', { url: `http://localhost:${PORT}` });
  await new Promise((r) => setTimeout(r, 1500));

  async function evalInBrowser(expr) {
    const scopedExpr = `{\n${expr}\n}`;
    const res = await send('Runtime.evaluate', { expression: scopedExpr, returnByValue: true });
    if (res.exceptionDetails) {
      throw new Error(`Evaluation failed: ${res.exceptionDetails.text} - ${res.exceptionDetails.exception?.description || JSON.stringify(res.exceptionDetails.exception)}`);
    }
    return res.result.value;
  }

  console.log('\n--- 1. Initial State in Browser ---');
  const h1 = await evalInBrowser('document.querySelector("h1")?.textContent');
  const counterText = await evalInBrowser('document.querySelector(".counter p")?.textContent');
  const addBtnDisabledInitial = await evalInBrowser(`Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'add team')?.hasAttribute('disabled')`);
  console.log('H1:', h1);
  console.log('Counter text:', counterText);
  console.log('Add team button disabled:', addBtnDisabledInitial);

  if (h1 !== 'Home Layer (1)') throw new Error('Expected Home Layer (1)');
  if (counterText !== 'Counter: 0') throw new Error('Expected Counter: 0');
  if (!addBtnDisabledInitial) throw new Error('Add button should be disabled initially');

  // Mark the nodes the layer owns. If the layer re-rendered, these are gone.
  await evalInBrowser(`
    document.querySelector('h1').dataset.probe = 'layer';
    document.querySelector('input[placeholder="team name"]').dataset.probe = 'layer';
  `);

  console.log('\n--- 2. Click +1 (the counter reads its own row) ---');
  await evalInBrowser('document.querySelectorAll(".counter button")[0].click()');
  await new Promise((r) => setTimeout(r, 30));
  const countAfter1 = await evalInBrowser('document.querySelector(".counter p")?.textContent');
  console.log('Counter text after +1:', countAfter1);
  if (countAfter1 !== 'Counter: 1') throw new Error('Expected Counter: 1');

  console.log('\n--- 3. Click -1 ---');
  await evalInBrowser('document.querySelectorAll(".counter button")[1].click()');
  await new Promise((r) => setTimeout(r, 30));
  const countAfterMinus = await evalInBrowser('document.querySelector(".counter p")?.textContent');
  console.log('Counter text after -1:', countAfterMinus);
  if (countAfterMinus !== 'Counter: 0') throw new Error('Expected Counter: 0');

  // Only the counter reads the counter table, so the layer around it stands.
  const probesAfterCounterClicks = await evalInBrowser(`
    [
      document.querySelector('h1')?.dataset.probe,
      document.querySelector('input[placeholder="team name"]')?.dataset.probe,
    ]
  `);
  console.log('Layer-owned nodes after counter clicks:', probesAfterCounterClicks);
  if (probesAfterCounterClicks.some((probe) => probe !== 'layer')) {
    throw new Error('A counter click must not re-render the layer around it');
  }

  // Increment to 1 again so the count persists into layer 2
  await evalInBrowser('document.querySelectorAll(".counter button")[0].click()');
  await new Promise((r) => setTimeout(r, 30));

  console.log('\n--- 4. Type a team name ---');
  await evalInBrowser(`
    const input = document.querySelector('input[placeholder="team name"]');
    input.value = 'Warriors';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  `);
  await new Promise((r) => setTimeout(r, 30));
  const typingP = await evalInBrowser('Array.from(document.querySelectorAll("p")).find(p => p.textContent.startsWith("typing"))?.textContent');
  const addBtnDisabledAfterTyping = await evalInBrowser('Array.from(document.querySelectorAll("button")).find(b => b.textContent === "add team")?.hasAttribute("disabled")');
  console.log('Typing preview:', typingP);
  console.log('Add button disabled after typing:', addBtnDisabledAfterTyping);
  if (typingP !== 'typing: Warriors') throw new Error('Expected typing: Warriors');
  if (addBtnDisabledAfterTyping) throw new Error('Add button should be enabled after typing');

  console.log('\n--- 5. Click add team ---');
  await evalInBrowser(`
    const addBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'add team');
    addBtn.click();
  `);
  await new Promise((r) => setTimeout(r, 30));
  const listItems1 = await evalInBrowser('Array.from(document.querySelectorAll("li")).map(li => li.textContent)');
  const inputValAfterAdd = await evalInBrowser('document.querySelector("input[placeholder=\\"team name\\"]")?.value');
  const addBtnDisabledAfterAdd = await evalInBrowser('Array.from(document.querySelectorAll("button")).find(b => b.textContent === "add team")?.hasAttribute("disabled")');
  console.log('List items after add:', listItems1);
  console.log('Input value after add:', inputValAfterAdd);
  console.log('Add button disabled after add:', addBtnDisabledAfterAdd);
  if (!listItems1.some(i => i.includes('Warriors'))) throw new Error('Warriors should be in list');
  if (inputValAfterAdd !== '') throw new Error('Input should be cleared after add');
  if (!addBtnDisabledAfterAdd) throw new Error('Add button should be disabled after adding team');

  const probeAfterAdd = await evalInBrowser('document.querySelector("input[placeholder=\\"team name\\"]")?.dataset.probe');
  console.log('Input node after adding a team:', probeAfterAdd);
  if (probeAfterAdd !== 'layer') {
    throw new Error('Adding a team must re-render only the list, not the layer holding the input');
  }

  console.log('\n--- 6. Click new layer (creates Layer 2) ---');
  await evalInBrowser(`
    const newLayerBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'new layer');
    newLayerBtn.click();
  `);
  await new Promise((r) => setTimeout(r, 30));
  const h1L2 = await evalInBrowser('document.querySelector("h1")?.textContent');
  const counterL2 = await evalInBrowser('document.querySelector(".counter p")?.textContent');
  const listL2 = await evalInBrowser('Array.from(document.querySelectorAll("li")).map(li => li.textContent)');
  console.log('H1 in Layer 2:', h1L2);
  console.log('Counter in Layer 2 (cloned from Layer 1):', counterL2);
  console.log('List in Layer 2:', listL2);
  if (h1L2 !== 'Home Layer (2)') throw new Error('Expected Home Layer (2)');
  if (counterL2 !== 'Counter: 1') throw new Error('Expected Counter: 1 in Layer 2');
  if (!listL2.some(i => i.includes('Warriors'))) throw new Error('Warriors should be visible in Layer 2');

  console.log('\n--- 7. In Layer 2, increment counter to 2 ---');
  await evalInBrowser('document.querySelectorAll(".counter button")[0].click()');
  await new Promise((r) => setTimeout(r, 30));
  const counterL2AfterClick = await evalInBrowser('document.querySelector(".counter p")?.textContent');
  console.log('Counter in Layer 2 after increment:', counterL2AfterClick);
  if (counterL2AfterClick !== 'Counter: 2') throw new Error('Expected Counter: 2');

  console.log('\n--- 8. In Layer 2, add second team (Celtics) ---');
  await evalInBrowser(`
    const input = document.querySelector('input[placeholder="team name"]');
    input.value = 'Celtics';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  `);
  await new Promise((r) => setTimeout(r, 30));
  const typingL2 = await evalInBrowser('Array.from(document.querySelectorAll("p")).find(p => p.textContent.startsWith("typing"))?.textContent');
  const addBtnDisabledL2 = await evalInBrowser('Array.from(document.querySelectorAll("button")).find(b => b.textContent === "add team")?.hasAttribute("disabled")');
  console.log('Layer 2 typing preview:', typingL2);
  console.log('Layer 2 add button disabled:', addBtnDisabledL2);

  await evalInBrowser(`
    const addBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'add team');
    console.log('Clicking addBtn, disabled is:', addBtn.hasAttribute('disabled'));
    addBtn.click();
  `);
  await new Promise((r) => setTimeout(r, 30));
  const listL2AfterAdd = await evalInBrowser('Array.from(document.querySelectorAll("li")).map(li => li.textContent)');
  console.log('List in Layer 2 after Celtics add:', listL2AfterAdd);
  if (listL2AfterAdd.length !== 2) throw new Error('Expected 2 teams in Layer 2');

  console.log('\n--- 9. Click previous button (flushes changes to Layer 1) ---');
  await evalInBrowser(`
    const prevBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'previous');
    prevBtn.click();
  `);
  await new Promise((r) => setTimeout(r, 30));
  const h1AfterPrev = await evalInBrowser('document.querySelector("h1")?.textContent');
  const counterAfterPrev = await evalInBrowser('document.querySelector(".counter p")?.textContent');
  const listAfterPrev = await evalInBrowser('Array.from(document.querySelectorAll("li")).map(li => li.textContent)');
  console.log('H1 in Layer 1 after return:', h1AfterPrev);
  console.log('Counter in Layer 1 after return:', counterAfterPrev);
  console.log('List in Layer 1 after return:', listAfterPrev);
  if (h1AfterPrev !== 'Home Layer (1)') throw new Error('Expected Home Layer (1)');
  if (counterAfterPrev !== 'Counter: 2') throw new Error('Expected Counter: 2 in Layer 1 after flush');
  if (listAfterPrev.length !== 2) throw new Error('Expected 2 teams in Layer 1 after flush');

  console.log('\n--- 9b. Back on Layer 1, everything still reacts ---');
  await evalInBrowser('document.querySelectorAll(".counter button")[0].click()');
  const counterBack = await evalInBrowser('document.querySelector(".counter p")?.textContent');
  console.log('Counter after +1 on Layer 1:', counterBack);
  if (counterBack !== 'Counter: 3') throw new Error('The counter must still react after going back');
  await evalInBrowser(`
    const input = document.querySelector('input[placeholder="team name"]');
    input.value = 'Bulls';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'add team').click();
  `);
  const listBack = await evalInBrowser('Array.from(document.querySelectorAll("li")).map(li => li.textContent)');
  console.log('List after adding on Layer 1:', listBack);
  if (listBack.length !== 3) throw new Error('The team list must still react after going back');

  console.log('\n--- 10. Click new layer again and cancel ---');
  await evalInBrowser(`
    const newLayerBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'new layer');
    newLayerBtn.click();
  `);
  await new Promise((r) => setTimeout(r, 30));
  const h1L2Again = await evalInBrowser('document.querySelector("h1")?.textContent');
  console.log('H1 in Layer 2 again:', h1L2Again);
  if (h1L2Again !== 'Home Layer (2)') throw new Error('Expected Home Layer (2)');

  // Add a team that should be canceled
  await evalInBrowser(`
    const input = document.querySelector('input[placeholder="team name"]');
    input.value = 'CancelledTeam';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  `);
  await new Promise((r) => setTimeout(r, 30));
  await evalInBrowser(`
    const addBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'add team');
    addBtn.click();
  `);
  await new Promise((r) => setTimeout(r, 30));
  const listBeforeCancel = await evalInBrowser('Array.from(document.querySelectorAll("li")).map(li => li.textContent)');
  console.log('List before cancel:', listBeforeCancel);
  if (listBeforeCancel.length !== 4) throw new Error('Expected 4 teams before cancel');

  await evalInBrowser(`
    const cancelBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'cancel');
    cancelBtn.click();
  `);
  await new Promise((r) => setTimeout(r, 30));
  const h1AfterCancel = await evalInBrowser('document.querySelector("h1")?.textContent');
  const listAfterCancel = await evalInBrowser('Array.from(document.querySelectorAll("li")).map(li => li.textContent)');
  console.log('H1 after cancel:', h1AfterCancel);
  console.log('List after cancel:', listAfterCancel);
  if (h1AfterCancel !== 'Home Layer (1)') throw new Error('Expected Home Layer (1)');
  if (listAfterCancel.length !== 3) throw new Error('Expected 3 teams after cancel (cancelled team dropped)');

  console.log('\n--- 11. Playground: every feature behind a button ---');
  await evalInBrowser(`
    window.press = (label) => Array.from(document.querySelectorAll('button')).find(b => b.textContent === label).click();
    window.top_page = () => layer.layers[layer.layers.length - 1];
    window.counts = () => Array.from(document.querySelectorAll('.columns .row_watcher')).map(el => +el.textContent.match(/rendered (\\d+)x/)[1]);
  `);
  // Presses the buttons in order, then checks one expression against a value.
  async function check(what, labels, expr, expected) {
    const actual = await evalInBrowser(`for (const label of ${JSON.stringify(labels)}) press(label);\n${expr}`);
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
    console.log('ok:', what);
  }
  const NAME = 'top_page().get("team", 1)?.name';
  const COMMITTED = 'layer.store.team[1].name';
  const PENDING = 'JSON.stringify(top_page().store)';
  const RESULT = 'document.querySelector(".inspector p").textContent';
  const PAGES = 'layer.layers.length';

  await check('open the playground', ['all features'], 'document.querySelector("h1").textContent', 'Playground (page 2)');
  await check('load', ['load'], NAME, 'Hawks');
  await check('update stays pending', ['update row 1'], `[${NAME}, ${COMMITTED}]`, ['Updated', 'Hawks']);
  await check('purge', ['purge'], `[${NAME}, ${PENDING}]`, ['Hawks', '{}']);
  await check('update without id throws', ['update without id'], RESULT, 'last result: update without id threw "cannot write to team without a team_id"');
  await check('extend writes the committed row', ['extend row 1'], `[${COMMITTED}, ${PENDING}]`, ['Extended', '{}']);
  await check('delete hides the row', ['delete row 1'], NAME, undefined);
  await check('diff keeps a real change', ['purge', 'update row 1', 'diff'], RESULT, 'last result: diff returned {"team":{"1":{"team_id":1,"name":"Updated"}}}');
  await check('diff drops a change that changes nothing', ['load', 'extend row 1', 'purge', 'diff'], RESULT, 'last result: diff returned null');
  await check('create', ['create'], 'Object.keys(top_page().store.team).every((id) => id < 0)', true);

  await check('render current restarts the counts', ['purge', 'load', 'render current'], 'counts()', [1, 1, 1]);
  await check('write row 1', ['write row 1'], 'counts()', [2, 1, 2]);
  await check('write row 2', ['write row 2'], 'counts()', [2, 2, 3]);
  await check('write 3 rows', ['write 3 rows'], 'counts()', [3, 3, 6]);
  await check('write 3 rows in a batch', ['write 3 rows in a batch'], 'counts()', [4, 4, 7]);

  await check('state is not reactive', ['change state'], 'document.querySelector("#state").textContent', 'state when drawn: {}');
  await check('render current shows the state', ['render current'], 'document.querySelector("#state").textContent', 'state when drawn: {"clicks":1}');

  await check('cancel drops pending rows', ['purge', 'open page', 'update row 1', 'cancel'], `[${PAGES}, ${NAME}]`, [2, 'Hawks']);
  await check('previous keeps pending rows', ['open page', 'update row 1', 'previous'], `[${PAGES}, ${NAME}]`, [2, 'Updated']);
  await check('the page still reacts after going back', ['write row 1'], 'counts()', [2, 1, 2]);
  await check('propagate hands rows down', ['open page', 'update row 1', 'propagate'], `[${PAGES}, ${PENDING}, ${NAME}]`, [3, '{}', 'Updated']);
  await check('replace removes the page beneath', ['replace'], `[${PAGES}, ${NAME}]`, [2, 'Updated']);

  const POPUP = '[document.querySelectorAll("body > .row_watcher").length, window.popup.renders]';
  await check('a pop-up reacts', ['open pop-up', 'write row 1'], `window.popup = top_page().popup; ${POPUP}`, [1, 2]);
  await check('a removed pop-up stops', ['remove pop-up', 'write row 1'], POPUP, [0, 2]);
  await check('a covered pop-up stops', ['open pop-up'], `window.popup = top_page().popup; press('open page'); press('write row 1'); ${POPUP}`, [0, 1]);

  await check('clear leaves one page', ['update row 1', 'clear'], `[${PAGES}, ${NAME}]`, [1, 'Updated']);
  await check('previous on the last page does nothing', ['previous'], `[${PAGES}, document.querySelectorAll('h1').length]`, [1, 1]);
  await check('render events are counted', [], '/render events: \\d+/.test(document.querySelector("#events").textContent)', true);

  // Which units are outlined right now, once earlier outlines are cleared.
  const OUTLINED = (label) => `
    document.getAnimations().forEach((a) => a.cancel());
    press('${label}');
    document.getAnimations().map((a) => a.effect.target.className.split(' ').pop() + ' ' + JSON.stringify(a.effect.getKeyframes()[0]).match(/dodgerblue|darkorange/)[0]).sort()
  `;
  await check('nothing is outlined by default', [], OUTLINED('write row 1'), []);
  await check('debug mode outlines only what rendered', ['toggle debug mode'], OUTLINED('write row 2'),
    ['inspector darkorange', 'row_watcher darkorange', 'row_watcher darkorange']);
  await check('debug mode outlines a layer and its components', [], OUTLINED('render current'),
    ['Playground dodgerblue', 'inspector darkorange', 'row_watcher darkorange', 'row_watcher darkorange', 'row_watcher darkorange']);
  await check('debug mode turns off', ['toggle debug mode'], OUTLINED('write row 1'), []);

  if (process.env.SCREENSHOT) {
    await evalInBrowser('press("toggle debug mode"); press("render current"); press("write row 1")');
    await evalInBrowser('press("load"); press("write 3 rows"); press("create"); press("open pop-up")');
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(process.env.SCREENSHOT, Buffer.from(shot.data, 'base64'));
  }

  if (browserErrors.length) throw new Error(`The page threw ${browserErrors.length} error(s)`);
  if (!envoyRenderLogs.length) throw new Error('The envoy never heard a render');

  ws.close();
  await stop();

  console.log('\n✅ ALL BROWSER END-TO-END INTERACTION CHECKS PASSED PERFECTLY!');
  process.exit(0);
}

async function stop() {
  for (const child of spawned) {
    // Wait for it to exit: a closing browser still writes to its profile.
    if (child.kill()) {
      await new Promise((r) => child.once('exit', r));
    }
  }
  // Its helper processes finish just after it does.
  await new Promise((r) => setTimeout(r, 500));
  rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}

run().catch(async (err) => {
  await stop();
  console.error('\n❌ Browser test failed:', err);
  process.exit(1);
});
