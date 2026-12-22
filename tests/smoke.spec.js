// Smoke tests: every screen of the app and every page of the site must load and react to taps
// with ZERO JavaScript errors, on iPhone (WebKit), Android and desktop.
const { test, expect } = require('@playwright/test');
const fs = require('fs'), path = require('path');
const MOCK = fs.readFileSync(path.join(__dirname, 'mock-supabase.js'), 'utf8');
const MOCK_SIGNED_OUT = MOCK.replace(
  "auth:{getSession:()=>Promise.resolve({data:{session:{user:{id:'u1',email:'test@example.com'}}}}),",
  "auth:{getSession:()=>Promise.resolve({data:{session:null}}),signUp:()=>Promise.resolve({data:{session:null},error:null}),signInWithPassword:()=>Promise.resolve({error:{message:'Invalid login credentials'}}),");

async function setup(page, { signedIn = true, fresh = true, lang = 'he' } = {}) {
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|favicon|net::ERR/.test(m.text())) errors.push('console: ' + m.text()); });
  // The real database library is replaced by a mock; nothing leaves the test machine.
  await page.route('**/vendor/sb/supabase.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: signedIn ? MOCK : MOCK_SIGNED_OUT }));
  await page.route(/fonts\.googleapis\.com/, r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await page.route(/supabase\.co|fonts\.gstatic\.com|wa\.me/, r => r.fulfill({ status: 204, body: '' }));
  await page.addInitScript(([fresh, lang]) => {
    try {
      if (!fresh) { localStorage.setItem('gp-safety-ack', 'true'); localStorage.setItem('gp-install-dismissed', 'true'); }
      localStorage.setItem('gp-lang', JSON.stringify(lang));
    } catch (e) {}
    window.__errs = [];
    window.addEventListener('error', e => window.__errs.push(String(e.message)));
    window.addEventListener('unhandledrejection', e => window.__errs.push('promise: ' + String(e.reason && (e.reason.message || e.reason))));
  }, [fresh, lang]);
  return errors;
}
async function expectNoErrors(page, errors, where) {
  const inPage = await page.evaluate(() => window.__errs || []);
  expect([...errors, ...inPage], 'errors on ' + where).toEqual([]);
}

test('first visit, signed in: safety notice, install card and every screen', async ({ page }) => {
  const errors = await setup(page, { fresh: true });
  await page.goto('/#home');
  await page.waitForSelector('#view');
  for (const act of ['safetyack', 'installdismiss']) {
    const b = page.locator(`[data-act="${act}"]`).first();
    if (await b.count()) { await b.click(); await page.waitForTimeout(200); }
  }
  // the list of screens is read from the app itself, so new screens are tested automatically
  const src = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const views = JSON.parse(src.match(/const VIEWS=(\[[^\]]*\])/)[1].replace(/'/g, '"')).filter(v => v !== 'admin');
  expect(views.length).toBeGreaterThan(10);
  for (const v of views) {
    await page.evaluate(h => { location.hash = '#' + h; }, v);
    await page.waitForTimeout(250);
    await expect(page.locator('#view')).not.toBeEmpty();
    await expectNoErrors(page, errors, '#' + v);
  }
});

test('logging: diaper from the quick buttons is saved', async ({ page }) => {
  const errors = await setup(page, { fresh: false });
  await page.goto('/#today');
  const before = await page.evaluate(() => window.__events().length);
  await page.locator('[data-act="quick"][data-type="diaper"]').click();
  const save = page.locator('#sheet-root [data-sh="save"]');
  if (await save.count()) await save.click();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.__events().length)).toBe(before + 1);
  await expectNoErrors(page, errors, 'quick log');
});

test('first entry: one-tap card on home saves a diaper and shows "saved"', async ({ page }) => {
  const errors = await setup(page, { fresh: false });
  // a new family with no entries yet
  await page.addInitScript(() => { const orig = Object.getOwnPropertyDescriptor(window, 'supabase'); });
  await page.route('**/vendor/sb/supabase.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: MOCK.replace(/let events=\[[\s\S]*?\];\n/, 'let events=[];\n') }));
  await page.goto('/#home');
  await expect(page.locator('.first-step')).toBeVisible();
  await page.locator('.fs-q[data-v="diaper"]').click();
  await page.locator('.fs-chip[data-v="diaper:wet"]').click();
  await expect(page.locator('#fs-toast')).toBeVisible();
  expect(await page.evaluate(() => window.__events().length)).toBe(1);
  await expect(page.locator('.first-step')).toHaveCount(0);
  await expectNoErrors(page, errors, 'first entry');
});

test('first entry: "later" turns the card into a small reminder strip', async ({ page }) => {
  const errors = await setup(page, { fresh: false });
  await page.route('**/vendor/sb/supabase.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: MOCK.replace(/let events=\[[\s\S]*?\];\n/, 'let events=[];\n') }));
  await page.goto('/#home');
  await page.locator('.fs-links [data-v="skip"]').click();
  await expect(page.locator('.fs-nudge')).toBeVisible();
  await page.locator('.fs-nudge-btn').click();
  await expect(page.locator('.first-step')).toBeVisible();
  await expectNoErrors(page, errors, 'first entry reminder');
});

const MOCK_VETERAN = MOCK.replace('let events=[', "let events=[{id:'o1',baby:'b1',type:'feed',t:now-5*864e5,data:{side:'R',mins:9},by_user:'u1'},{id:'o2',baby:'b1',type:'diaper',t:now-4*864e5,data:{kind:'wet'},by_user:'u1'},{id:'o3',baby:'b1',type:'sleep',t:now-4*864e5,data:{mins:60},by_user:'u1'},");

test('feedback: card appears after a few days, the X closes it, and it stays closed', async ({ page }) => {
  const errors = await setup(page, { fresh: false });
  await page.route('**/vendor/sb/supabase.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: MOCK_VETERAN }));
  await page.goto('/#home');
  await expect(page.locator('.fb-home')).toBeVisible();
  await expect(page.locator('.fb-home')).not.toContainText('אל תשאלו');
  await page.locator('[data-act="fbclose"]').click();
  await expect(page.locator('.fb-home')).toHaveCount(0);
  await page.reload();
  await page.waitForSelector('#view');
  await expect(page.locator('.fb-home')).toHaveCount(0);
  await expectNoErrors(page, errors, 'feedback card close');
});

test('feedback: form with stars per section is sent and the card disappears for good', async ({ page }) => {
  const errors = await setup(page, { fresh: false });
  await page.route('**/vendor/sb/supabase.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: MOCK_VETERAN }));
  await page.goto('/#home');
  await page.locator('[data-act="fbopen"]').click();
  await expect(page.locator('.fb-star').first()).toBeVisible();
  // no community in the list of sections
  await expect(page.locator('.fb-sec')).toHaveCount(7);
  await expect(page.locator('#view')).not.toContainText('קהילה');
  await page.locator('[data-act="fbstar"][data-k="all"][data-v="4"]').click();
  await page.locator('[data-act="fbstar"][data-k="foods"][data-v="5"]').click();
  await page.locator('[data-act="fbstar"][data-k="today"][data-v="3"]').click();
  // the page redraws on the next frame after a tap; wait for it so the text is typed into the final field
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.locator('#fb-improve').fill('תזכורת לוויטמין');
  await page.locator('[data-act="fbsend"]').click();
  await expect(page.locator('#view')).toContainText('תודה');
  const sent = await page.evaluate(() => window.__fb);
  expect(sent.length).toBe(1);
  expect(sent[0].rating).toBe(4);
  expect(sent[0].section_ratings).toEqual({ foods: 5, today: 3 });
  expect(sent[0].improve).toBe('תזכורת לוויטמין');
  await page.goto('/#home');
  await expect(page.locator('.fb-home')).toHaveCount(0);
  await expectNoErrors(page, errors, 'feedback form');
});

test('feedback: empty form shows a message and sends nothing', async ({ page }) => {
  const errors = await setup(page, { fresh: false });
  await page.goto('/#feedback');
  await page.locator('[data-act="fbsend"]').click();
  await expect(page.locator('[role="alert"]')).toBeVisible();
  expect(await page.evaluate(() => (window.__fb || []).length)).toBe(0);
  await expectNoErrors(page, errors, 'feedback empty');
});

test('first foods: recipes tab comes right after "BLW & info" and has a promo at the top', async ({ page }) => {
  const errors = await setup(page, { fresh: false });
  await page.goto('/#foods');
  const tabs = await page.locator('.chip[data-act="fsub"]').allTextContents();
  expect(tabs[0]).toContain('בייבילד');
  expect(tabs[1]).toContain('מתכונים');
  await expect(page.locator('.rec-promo')).toBeVisible();
  await page.locator('.rec-promo').click();
  await expect(page.locator('#rec-list')).toBeVisible();
  await expectNoErrors(page, errors, 'recipes promo');
});

test('recipes: heart moves a recipe to the top and the "favorites" filter shows it', async ({ page }) => {
  const errors = await setup(page, { fresh: false });
  await page.goto('/#foods');
  await page.locator('.chip[data-act="fsub"][data-v="recipes"]').click();
  const hearts = page.locator('[data-act="recfav"]');
  const last = hearts.nth((await hearts.count()) - 1);
  const id = await last.getAttribute('data-i');
  await last.click();
  await expect(page.locator('#rec-list > li').first().locator('[data-act="recfav"]')).toHaveAttribute('data-i', id);
  await expect(page.locator(`[data-act="recfav"][data-i="${id}"]`)).toHaveAttribute('aria-pressed', 'true');
  await page.locator('[data-act="rkind"][data-v="fav"]').click();
  await expect(page.locator('#rec-list > li')).toHaveCount(1);
  await page.locator(`[data-act="recfav"][data-i="${id}"]`).click();
  await expect(page.locator('#rec-list')).toHaveCount(0);
  await expectNoErrors(page, errors, 'recipe hearts');
});

test('weekly summary: opens, shows numbers, copy works', async ({ page, context }) => {
  const errors = await setup(page, { fresh: false });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
  await page.goto('/#today');
  await page.locator('[data-act="wktoggle"]').click();
  await expect(page.locator('.wk-rows li').first()).toBeVisible();
  await expect(page.locator('.wk-rows')).toContainText('הנקות');
  await page.locator('[data-act="wkcopy"]').click();
  await expect(page.locator('[data-act="wkcopy"]')).toContainText('הועתק');
  await expectNoErrors(page, errors, 'weekly summary');
});

test('recipes: filters, search and opening a recipe', async ({ page }) => {
  const errors = await setup(page, { fresh: false });
  await page.goto('/#foods');
  await page.locator('.chip[data-act="fsub"][data-v="recipes"]').click();
  await page.locator('[data-act="rkind"][data-v="baking"]').click();
  await page.locator('[data-act="rstage"][data-v="k"]').click();
  await page.locator('[data-act="rkind"][data-v="all"]').click();
  await page.locator('[data-act="rstage"][data-v="all"]').click();
  await page.fill('#rec-q', 'בטטה');
  await page.locator('#rec-list > li:not([hidden]) .food-head').first().click();
  await expect(page.locator('#rec-list li.open')).toHaveCount(1);
  await expectNoErrors(page, errors, 'recipes');
});

for (const lang of ['he', 'en', 'ar']) {
  test(`signed out (${lang}): welcome, onboarding and signup form`, async ({ page }) => {
    const errors = await setup(page, { signedIn: false, fresh: true, lang });
    await page.goto('/');
    await page.waitForSelector('#view');
    const onb = page.locator('[data-act="onb"]');
    for (let i = 0; i < Math.min(await onb.count(), 3); i++) { await onb.nth(i).click(); await page.waitForTimeout(150); }
    await expectNoErrors(page, errors, 'signed-out ' + lang);
  });
}

for (const p of ['welcome', 'faq', 'privacy', 'terms', 'accessibility']) {
  test(`site page /${p} loads, menu works`, async ({ page }) => {
    const errors = await setup(page);
    await page.goto('/' + p + '?from=app');
    await expect(page.locator('h1').first()).toBeVisible();
    await expect(page.locator('.appbar')).toBeVisible();
    const menu = page.locator('#menu-btn');
    if (await menu.isVisible()) { await menu.click(); await expect(page.locator('#mnav')).toHaveClass(/open/); }
    await expectNoErrors(page, errors, '/' + p);
  });
}


test('save failure: a visible message appears, the entry is kept, and it is sent again by itself', async ({ page }) => {
  test.setTimeout(60000);
  const errors = await setup(page, { fresh: false });
  await page.goto('/#home');
  await page.waitForSelector('#view');
  await page.evaluate(() => { window.__failIns = true; });
  await page.goto('/#today');
  await page.locator('[data-act="quick"][data-type="diaper"]').click();
  const save = page.locator('#sheet-root [data-sh="save"]');
  if (await save.count()) await save.click();
  await expect(page.locator('#savebar')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#savebar')).toContainText('עוד לא נשמר');
  const queued = await page.evaluate(() => JSON.parse(localStorage.getItem('gp-pending') || '[]').length);
  expect(queued).toBeGreaterThan(0);
  const before = await page.evaluate(() => window.__events().length);
  await page.evaluate(() => { window.__failIns = false; });
  await page.locator('[data-act="pendretry"]').click();
  await expect(page.locator('#savebar')).toBeHidden({ timeout: 10000 });
  const after = await page.evaluate(() => window.__events().length);
  expect(after).toBe(before + queued);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('gp-pending') || '[]').length)).toBe(0);
  await expectNoErrors(page, errors, 'save failure');
});


const MOCK_EMPTY = MOCK.replace(/let events=\[[\s\S]*?\];\n/, 'let events=[];\n');
const MOCK_SOLO = MOCK_VETERAN.replace("{family_id:'f1',user_id:'u1',display_name:'אמא'},{family_id:'f1',user_id:'u2',display_name:'אבא'}", "{family_id:'f1',user_id:'u1',display_name:'אמא'}");

test('partner card: shown to a single parent, one WhatsApp link, X closes it for two weeks', async ({ page }) => {
  const errors = await setup(page, { fresh: false });
  await page.route('**/vendor/sb/supabase.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: MOCK_SOLO }));
  await page.goto('/#home');
  const card = page.locator('.partner-home');
  await expect(card).toBeVisible();
  expect(await card.locator('a[data-act="partnersend"]').getAttribute('href')).toContain('wa.me');
  await page.locator('[data-act="partnerclose"]').click();
  await expect(card).toHaveCount(0);
  await page.reload();
  await page.waitForSelector('#view');
  await expect(page.locator('.partner-home')).toHaveCount(0);
  await expectNoErrors(page, errors, 'partner card');
});

test('partner card: not shown when two parents are already in the family', async ({ page }) => {
  const errors = await setup(page, { fresh: false });
  await page.route('**/vendor/sb/supabase.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: MOCK_VETERAN }));
  await page.goto('/#home');
  await page.waitForSelector('#view');
  await page.waitForTimeout(400);
  await expect(page.locator('.partner-home')).toHaveCount(0);
  await expectNoErrors(page, errors, 'partner card hidden');
});

test('install card: not on the very first visit with no entries, appears after the first entry', async ({ page }) => {
  const errors = await setup(page, { fresh: true });
  await page.addInitScript(() => { try { localStorage.setItem('gp-safety-ack', 'true'); } catch (e) {} });
  await page.route('**/vendor/sb/supabase.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: MOCK_EMPTY }));
  await page.goto('/#home');
  await page.waitForSelector('#view');
  await expect(page.locator('.install-card')).toHaveCount(0);
  await page.locator('[data-act="firststep"][data-v="diaper"]').click();
  await page.locator('[data-act="firststep"][data-v="diaper:wet"]').click();
  await expect(page.locator('.install-card')).toBeVisible();
  await expectNoErrors(page, errors, 'install timing');
});

test('home: short "today so far" summary shows after an entry, and the first-step card has a sample', async ({ page }) => {
  const errors = await setup(page, { fresh: false });
  await page.route('**/vendor/sb/supabase.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: MOCK_EMPTY }));
  await page.goto('/#home');
  await expect(page.locator('.fs-sample')).toContainText('חיתולים');
  await expect(page.locator('.home-day')).toHaveCount(0);
  await page.locator('[data-act="firststep"][data-v="diaper"]').click();
  await page.locator('[data-act="firststep"][data-v="diaper:wet"]').click();
  await expect(page.locator('.home-day')).toContainText('חיתול אחד');
  await expectNoErrors(page, errors, 'home summary');
});


test('running timer: a big bar on home, one tap saves the sleep, and the message says the timer is running', async ({ page }) => {
  const errors = await setup(page, { fresh: false });
  await page.route('**/vendor/sb/supabase.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: MOCK_EMPTY }));
  await page.goto('/#home');
  await expect(page.locator('.timer-bar')).toHaveCount(0);
  await page.locator('[data-act="firststep"][data-v="sleep"]').click();
  await page.locator('[data-act="firststep"][data-v="sleep:go"]').click();
  await expect(page.locator('#fs-toast')).toContainText('הטיימר רץ');
  await expect(page.locator('#fs-toast')).not.toContainText('נשמר');
  const bar = page.locator('.timer-bar');
  await expect(bar).toBeVisible();
  await expect(bar.locator('[data-timer-hs]')).toHaveText(/\d\d:\d\d/);
  await bar.locator('.tb-btn').click();
  await expect(page.locator('.timer-bar')).toHaveCount(0);
  await expect(page.locator('.home-day')).toContainText('שינה');
  await expectNoErrors(page, errors, 'timer bar');
});


test('forgotten timer: "I finished earlier" lets her pick how long ago, and saves the entry', async ({ page }) => {
  const errors = await setup(page, { fresh: false });
  await page.route('**/vendor/sb/supabase.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: MOCK_EMPTY }));
  await page.goto('/#home');
  await page.locator('[data-act="firststep"][data-v="sleep"]').click();
  await page.locator('[data-act="firststep"][data-v="sleep:go"]').click();
  const bar = page.locator('.timer-bar');
  await expect(bar).toBeVisible();
  await expect(bar.locator('.tb-ago')).toHaveCount(0);
  await bar.locator('.tb-fix').click();
  await expect(bar.locator('.tb-ago .chip')).toHaveCount(5);
  await bar.locator('.tb-ago .chip').first().click();
  await expect(page.locator('.timer-bar')).toHaveCount(0);
  await expect(page.locator('.home-day')).toContainText('שינה');
  await expectNoErrors(page, errors, 'forgotten timer');
});


test('add a past entry: pumping can be added after the fact, and medicine asks which one (or links to add one)', async ({ page }) => {
  const errors = await setup(page, { fresh: false });
  await page.route('**/vendor/sb/supabase.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: MOCK_EMPTY }));
  await page.goto('/#today');
  await page.locator('[data-act="past"]').click();
  const sheet = page.locator('#sheet-root');
  await sheet.locator('[data-sh="type"][data-v="pump"]').click();
  await expect(sheet.locator('.stepper output')).toContainText('60');
  await sheet.locator('[data-sh="ml"][data-v="10"]').click();
  await sheet.locator('[data-sh="save"]').click();
  await expect(page.locator('#view')).toContainText('שאיבה');
  await page.locator('[data-act="past"]').click();
  await page.locator('#sheet-root [data-sh="type"][data-v="med"]').click();
  await expect(page.locator('#sheet-root a[href="#meds"]')).toBeVisible();
  await page.locator('#sheet-root [data-sh="save"]').click();
  await expect(page.locator('#sheet-root')).not.toBeEmpty();
  await expectNoErrors(page, errors, 'past pump and medicine');
});


test('add a past entry: medicine that was given earlier is saved with its name', async ({ page }) => {
  await page.addInitScript(() => { window.__meds = [{ id: 'm1', baby: null, name: 'ויטמין D' }]; });
  const errors = await setup(page, { fresh: false });
  await page.route('**/vendor/sb/supabase.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: MOCK_EMPTY }));
  await page.goto('/#today');
  await page.locator('[data-act="past"]').click();
  await page.locator('#sheet-root [data-sh="type"][data-v="med"]').click();
  await expect(page.locator('#sheet-root [data-sh="medId"]')).toHaveCount(1);
  await page.locator('#sheet-root [data-sh="save"]').click();
  await expect(page.locator('#sheet-root')).toBeEmpty();
  await expect(page.locator('#view')).toContainText('ויטמין D');
  await expectNoErrors(page, errors, 'past medicine');
});


test('personal notice: shows on Home for that user, button opens feedback, and it does not come back', async ({ page }) => {
  await page.addInitScript(() => { window.__notice = { id: 7, title: 'היי נוי, תודה על המשוב', body: 'הוספנו שאיבה ותרופה בהוספה בדיעבד.', cta_label: 'לספר לנו עוד', cta_href: '#feedback' }; });
  const errors = await setup(page, { fresh: false });
  await page.route('**/vendor/sb/supabase.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: MOCK_VETERAN }));
  await page.goto('/#home');
  const card = page.locator('section.notice-card');
  await expect(card).toBeVisible();
  await expect(card).toContainText('הוספנו שאיבה ותרופה');
  await card.locator('[data-act="noticeok"]').click();
  await expect(page.locator('section.notice-card')).toHaveCount(0);
  expect(await page.evaluate(() => window.__noticeSeen)).toBe(true);
  await expectNoErrors(page, errors, 'personal notice');
});


test('timer reminder: asked on the nursing page (not on home), turning it on shows the reminder is on', async ({ page }, info) => {
  test.skip(info.project.name === 'iphone-safari', 'on iPhone the app must be installed first, so the ask is hidden in the browser');
  await page.addInitScript(() => {
    let perm = 'default';
    Object.defineProperty(Notification, 'permission', { get: () => perm });
    Notification.requestPermission = async () => { perm = 'granted'; return 'granted'; };
    const sub = { endpoint: 'https://push.example.test/' + 'a'.repeat(40), toJSON() { return { endpoint: this.endpoint, keys: { p256dh: 'p'.repeat(40), auth: 'a'.repeat(16) } }; }, unsubscribe: async () => true };
    const reg = { pushManager: { getSubscription: async () => null, subscribe: async () => sub } };
    navigator.serviceWorker.register = async () => reg;
    Object.defineProperty(navigator.serviceWorker, 'ready', { get: () => Promise.resolve(reg) });
  });
  const errors = await setup(page, { fresh: false });
  await page.route('**/vendor/sb/supabase.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: MOCK_EMPTY }));
  await page.goto('/#home');
  await page.locator('[data-act="firststep"][data-v="feed"]').click();
  await page.locator('[data-act="firststep"][data-v="feed:L"]').click();
  await page.locator('[data-act="firststep"][data-v="feed:L:go"]').click();
  await expect(page).toHaveURL(/#today/);
  const feed = page.locator('section.feed');
  await expect(page.locator('section.push-card')).toBeVisible();
  await page.locator('section.push-card [data-act="pushon"]').click();
  await expect(page.locator('section.push-card')).toHaveCount(0);
  await expect(page.locator('section.feed .tb-push')).toContainText('45');
  await expect(page.locator('section.feed [data-act="pushoff"]')).toBeVisible();
  await page.evaluate(() => { location.hash = '#home'; });
  await expect(page.locator('.timer-bar')).toBeVisible();
  await expect(page.locator('.timer-bar [data-act="pushon"], .timer-bar [data-act="pushoff"]')).toHaveCount(0);
  await expectNoErrors(page, errors, 'timer reminder');
});


test('feedback request (reminder news): also shown to someone who already sent feedback, once', async ({ page }) => {
  const errors = await setup(page, { fresh: false });
  await page.addInitScript(() => { try { localStorage.setItem('gp-fb', JSON.stringify({ done: true, at: Date.now() })); } catch (e) {} });
  await page.route('**/vendor/sb/supabase.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: MOCK_VETERAN }));
  await page.goto('/#home');
  const card = page.locator('.fb-home:not(.partner-home)');
  await expect(card).toBeVisible();
  await card.locator('[data-act="fbopen"]').click();
  await expect(page).toHaveURL(/#feedback/);
  await expect(page.locator('#view')).toContainText('שליחה');
  await page.evaluate(() => { location.hash = '#home'; });
  await page.waitForTimeout(400);
  await expect(page.locator('.fb-home:not(.partner-home)')).toHaveCount(0);
  await expectNoErrors(page, errors, 'feedback news');
});


test('feedback request: shown once more to active users even after earlier closes, gone after X', async ({ page }) => {
  const errors = await setup(page, { fresh: false });
  await page.addInitScript(() => { try { localStorage.setItem('gp-fb', JSON.stringify({ closed: 2, at: Date.now() })); } catch (e) {} });
  await page.route('**/vendor/sb/supabase.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: MOCK_VETERAN }));
  await page.goto('/#home');
  const card = page.locator('.fb-home:not(.partner-home)');
  await expect(card).toBeVisible();
  await expect(card).toContainText('הוספנו תזכורת הנקה');
  await expect(card.locator('[data-act="fbopen"]')).toHaveText('למשוב');
  await page.locator('[data-act="fbclose"]').click();
  await expect(card).toHaveCount(0);
  await page.reload();
  await page.waitForSelector('#view');
  await page.waitForTimeout(400);
  await expect(page.locator('.fb-home:not(.partner-home)')).toHaveCount(0);
  await expectNoErrors(page, errors, 'feedback request');
});


// Wake windows card on the "daily routine & sleep" page. The baby in the mock is about 6.5 months (window 2 to 3 hours).
async function wakeCardAt(page, { time = '2026-12-07T10:00:00', sleepEndAgo = null, asleep = null, noBorn = false } = {}) {
  await page.clock.install({ time: new Date(time) });
  await page.addInitScript(([e, a, nb]) => { if (e != null) window.__sleepEndAgo = e; if (a != null) window.__asleepMins = a; if (nb) window.__noBorn = true; }, [sleepEndAgo, asleep, noBorn]);
  const errors = await setup(page, { fresh: false });
  await page.route('**/vendor/sb/supabase.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: MOCK }));
  await page.goto('/#routine');
  await page.waitForSelector('#view');
  await page.waitForTimeout(400);
  return errors;
}

test('wake windows: shortly after waking it says it is still early, with the recommended time range', async ({ page }) => {
  const errors = await wakeCardAt(page, { sleepEndAgo: 30 });
  const card = page.locator('section.ww');
  await expect(card).toBeVisible();
  await expect(card).toContainText('עוד מוקדם');
  await expect(card).toContainText('מומלץ להשכיב בין');
  await expect(card).toContainText('11:30');
  await expect(card).toContainText('12:30');
  await expect(card).toContainText('לא ייעוץ רפואי');
  await expectNoErrors(page, errors, 'wake early');
});

test('wake windows: inside the window and after it, the message changes and stays calm', async ({ page }) => {
  const errors = await wakeCardAt(page, { sleepEndAgo: 150 });
  await expect(page.locator('section.ww')).toContainText('חלון ההירדמות');
  await expectNoErrors(page, errors, 'wake in window');
});

test('wake windows: past the range it says to put the baby down soon', async ({ page }) => {
  const errors = await wakeCardAt(page, { sleepEndAgo: 240 });
  const card = page.locator('section.ww');
  await expect(card).toContainText('כדאי להרדים בקרוב');
  await expect(card).toContainText('קשה יותר להירדם');
  await expectNoErrors(page, errors, 'wake late');
});

test('wake windows: while the baby sleeps it says so, at night it gives no nap window, with no data it explains', async ({ page }) => {
  const errors = await wakeCardAt(page, { asleep: 40 });
  await expect(page.locator('section.ww')).toContainText('ישן/ה עכשיו');
  await expectNoErrors(page, errors, 'wake asleep');
});

test('wake windows: at night there is no nap window', async ({ page }) => {
  const errors = await wakeCardAt(page, { time: '2026-12-07T21:00:00', sleepEndAgo: 30 });
  const card = page.locator('section.ww');
  await expect(card).toContainText('שעת ערב או לילה');
  await expect(card).not.toContainText('מומלץ להשכיב בין');
  await expectNoErrors(page, errors, 'wake night');
});

test('wake windows: without any sleep entry it explains how to get the window', async ({ page }) => {
  const errors = await wakeCardAt(page, {});
  await expect(page.locator('section.ww')).toContainText('עוד לא נרשמה שינה');
  await expectNoErrors(page, errors, 'wake no data');
});

test('wake windows: without a date of birth it asks for one', async ({ page }) => {
  const errors = await wakeCardAt(page, { sleepEndAgo: 30, noBorn: true });
  await expect(page.locator('section.ww')).toContainText('תאריך לידה');
  await expectNoErrors(page, errors, 'wake no born');
});


test('play ideas: the routine page shows age-based play ideas up to 12 months, and none after', async ({ page }) => {
  const errors = await wakeCardAt(page, { sleepEndAgo: 30 });
  const sec = page.locator('#view', { hasText: 'רעיונות למשחק והתפתחות' });
  await expect(sec).toBeVisible();
  await expect(page.locator('#view')).toContainText('מצביעים וקוראים בשם');
  await expect(page.locator('#view')).toContainText('לא ייעוץ רפואי');
  await page.locator('[data-act="rage"][data-v="3"]').click();
  await expect(page.locator('#view')).toContainText('קוקו והחבא');
  await page.locator('[data-act="rage"][data-v="4"]').click();
  await expect(page.locator('#view')).not.toContainText('רעיונות למשחק והתפתחות');
  await expectNoErrors(page, errors, 'play ideas');
});

test('quick log: the + button saves a diaper in one tap, and undo removes it', async ({ page }) => {
  const errors = await setup(page, { fresh: false });
  await page.goto('/#home');
  const before = await page.evaluate(() => window.__events().length);
  await page.locator('.plus').click();
  await page.locator('#sheet-root [data-v="diaper:wet"]').click();
  await expect(page.locator('#toast')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__events().length)).toBe(before + 1);
  await page.locator('#toast button').click();
  await expect.poll(() => page.evaluate(() => window.__events().length)).toBe(before);
  await expectNoErrors(page, errors, 'quick log and undo');
});

test('quick log: leaving the screen closes the sheet and the page can scroll again', async ({ page }) => {
  const errors = await setup(page, { fresh: false });
  await page.goto('/#home');
  await page.locator('.plus').click();
  await expect(page.locator('#sheet-root .sheet')).toBeVisible();
  await page.evaluate(() => { location.hash = '#foods'; });
  await expect(page.locator('#sheet-root .sheet')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.classList.contains('locked'))).toBe(false);
  await expectNoErrors(page, errors, 'sheet closes on navigation');
});

test('night mode: the moon button switches the display and it is remembered', async ({ page }) => {
  const errors = await setup(page, { fresh: false });
  await page.goto('/#home');
  await page.locator('.tbtn[data-act="theme"]').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expectNoErrors(page, errors, 'night mode');
});

test('new look message: shown once to families with older entries, never to new ones', async ({ page }) => {
  const errors = await setup(page, { fresh: false });
  await page.goto('/#home');
  const old = MOCK.replace('let events=[', "let events=[{id:'old1',baby:'b1',type:'diaper',t:Date.parse('2026-12-01T10:00:00+02:00'),data:{kind:'wet'},by_user:'u1'},");
  await page.route('**/vendor/sb/supabase.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: old }));
  await page.reload();
  await expect(page.locator('.newlook')).toBeVisible();
  await page.locator('[data-act="newlookok"]').click();
  await expect(page.locator('.newlook')).toHaveCount(0);
  await page.reload();
  await page.waitForSelector('.dial');
  await expect(page.locator('.newlook')).toHaveCount(0);
  await expectNoErrors(page, errors, 'new look message');
});

test('new look message: the feedback button opens the feedback form and closes the message', async ({ page }) => {
  const errors = await setup(page, { fresh: false });
  const old = MOCK.replace('let events=[', "let events=[{id:'old1',baby:'b1',type:'diaper',t:Date.parse('2026-12-01T10:00:00+02:00'),data:{kind:'wet'},by_user:'u1'},");
  await page.route('**/vendor/sb/supabase.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: old }));
  await page.goto('/#home');
  await page.locator('[data-act="newlookfb"]').click();
  await expect(page.locator('.fb-star').first()).toBeVisible();
  await page.goto('/#home');
  await expect(page.locator('.dial')).toBeVisible();
  await expect(page.locator('.newlook')).toHaveCount(0);
  await expectNoErrors(page, errors, 'new look feedback');
});

for (const [name, taps, type, mins] of [['feed', ['feed', 'feed:R', 'feed:R:10'], 'feed', 10], ['sleep', ['sleep', 'sleep:45'], 'sleep', 45]])
  test('first entry: "already finished" ' + name + ' is saved at once, with no timer left running', async ({ page }) => {
    const errors = await setup(page, { fresh: false });
    await page.route('**/vendor/sb/supabase.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: MOCK_EMPTY }));
    await page.goto('/#home');
    for (const v of taps) await page.locator(`[data-act="firststep"][data-v="${v}"]`).click();
    await expect(page.locator('#fs-toast')).toBeVisible();
    const ev = await page.evaluate(() => window.__events());
    expect(ev.length).toBe(1); expect(ev[0].type).toBe(type); expect(ev[0].data.mins).toBe(mins);
    await expect(page.locator('.timer-bar')).toHaveCount(0);
    await expect(page.locator('.first-step')).toHaveCount(0);
    await expectNoErrors(page, errors, 'finished ' + name);
  });

for (const lang of ['he', 'en', 'ar'])
  test('first entry at 4 months (' + lang + '): sleep comes first and there is a link to the month', async ({ page }) => {
    const errors = await setup(page, { fresh: false, lang });
    const born = new Date(Date.now() - 130 * 864e5).toISOString().slice(0, 10);
    await page.route('**/vendor/sb/supabase.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: MOCK_EMPTY.replace(/name:'מאיה',born\}/, "name:'מאיה',born:'" + born + "'}") }));
    await page.goto('/#home');
    await expect(page.locator('.fs-q').first()).toHaveAttribute('data-v', 'sleep');
    await page.locator('[data-act="firststep"][data-v="month"]').click();
    await expect(page).toHaveURL(/#dev/);
    await expectNoErrors(page, errors, 'month link ' + lang);
  });
