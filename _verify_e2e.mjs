import { chromium } from '/usr/local/share/bun-global/node_modules/playwright/index.mjs';

const URL = 'http://localhost:3000';

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
}

async function enterKeypadDigits(page, digitsStr) {
  const modal = page.locator('[role="dialog"]').last();
  await modal.getByRole('button', { name: 'LIMPAR', exact: true }).click();
  for (const ch of digitsStr) {
    await modal.getByRole('button', { name: ch, exact: true }).click();
  }
  await modal.getByRole('button', { name: 'Salvar', exact: true }).click();
}

async function run() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1024, height: 600 } });
  const page = await context.newPage();

  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      if (!txt.includes('WebSocket') && !txt.includes('vite')) {
        consoleErrors.push(txt);
      }
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(String(err));
  });

  await page.goto(URL, { waitUntil: 'networkidle' });

  // 1. Onboarding -> Usar Carro de Exemplo
  const demoBtn = page.getByRole('button', { name: /Usar Carro de Exemplo/i });
  await demoBtn.waitFor({ state: 'visible', timeout: 15000 });
  await demoBtn.click();

  // Wait for cockpit dashboard
  await page.getByRole('button', { name: /Peças/i }).waitFor({ state: 'visible', timeout: 15000 });
  await page.waitForTimeout(400);

  // Check horizontal overflow on 1024x600
  const homeOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth + 2
  );
  assert(homeOverflow, 'Home 1024x600 horizontal overflow detected');

  // 2. Navigate to Peças
  await page.getByRole('button', { name: /Peças/i }).click();
  await page.getByRole('heading', { name: /Peças & Manutenção/i }).waitFor({ state: 'visible' });

  const partsText = await page.locator('main').innerText();
  assert(!partsText.includes('Intervalo (km)'), 'Legacy label "Intervalo (km)" appeared');
  assert(!partsText.includes('Data fixa'), 'Legacy label "Data fixa" appeared');
  assert(!partsText.includes('Desgaste C'), 'Legacy label "Desgaste C..." appeared');
  assert(partsText.includes('Avanço até a próxima troca'), 'Missing 4-field progress label');
  assert(partsText.includes('Próxima:'), 'Missing "Próxima:" label');

  // 3. Test "Nova Peça" modal fits 1024x600 WITHOUT vertical scroll + focus restoration
  const newPartBtn = page.getByRole('button', { name: /Nova Peça/i });
  await newPartBtn.focus();
  await newPartBtn.click();

  const modalDialog = page.locator('[role="dialog"]').first();
  await modalDialog.waitFor({ state: 'visible' });

  // Zero <input type="date">
  const dateInputCount = await page.locator('input[type="date"]').count();
  assert(dateInputCount === 0, `Expected 0 <input type="date">, found ${dateInputCount}`);

  // Check modal does NOT require vertical scroll on 1024x600
  const modalScrollFit = await page.evaluate(() => {
    const vp = document.querySelector('[role="dialog"] .cockpit-scroll-viewport');
    const rail = document.querySelector('[role="dialog"] [data-scroll-controls="true"]');
    const frame = document.querySelector('[role="dialog"] .cockpit-modal-frame');
    return {
      vpScrollH: vp ? vp.scrollHeight : 0,
      vpClientH: vp ? vp.clientHeight : 0,
      hasRail: Boolean(rail),
      frameBottom: frame ? frame.getBoundingClientRect().bottom : 0,
      winH: window.innerHeight,
    };
  });
  console.log('1024x600 Nova Peça scroll fit:', modalScrollFit);
  assert(
    modalScrollFit.vpScrollH <= modalScrollFit.vpClientH + 2 && !modalScrollFit.hasRail,
    `Nova Peça modal overflowed vertically on 1024x600: ${JSON.stringify(modalScrollFit)}`
  );
  assert(
    modalScrollFit.frameBottom <= modalScrollFit.winH,
    `Nova Peça modal exceeded viewport bottom: ${JSON.stringify(modalScrollFit)}`
  );

  // Check background body scroll lock is active
  const lockedOverflow = await page.evaluate(() => document.body.style.overflow);
  assert(lockedOverflow === 'hidden', `Expected body overflow=hidden, got "${lockedOverflow}"`);

  // Create new part using keypad
  await page.locator('#part-name-input').fill('Correia Dentada Teste');
  await page.locator('#part-next-km').click();
  await enterKeypadDigits(page, '135000');
  const nextKmVal = await page.locator('#part-next-km').inputValue();
  assert(nextKmVal === '135.000', `Expected formatted 135.000, got ${nextKmVal}`);

  // Test date validation: click Hoje on next_change_date when last_change_date is already Hoje -> error
  await page.locator('[role="dialog"] >> text=Hoje').nth(1).click();
  await page.locator('[role="dialog"]').getByRole('button', { name: 'Salvar', exact: true }).click();
  await page
    .getByText(/A próxima troca em data deve ser posterior à data da última troca/i)
    .waitFor({ state: 'visible' });

  // Clear next date, save with only next_change_km -> succeeds
  await page.getByRole('button', { name: 'Limpar próxima data' }).click();
  await page.locator('[role="dialog"]').getByRole('button', { name: 'Salvar', exact: true }).click();
  await page.getByText('Correia Dentada Teste').waitFor({ state: 'visible' });

  // Verify body scroll unlocked after close
  const unlockedOverflow = await page.evaluate(() => document.body.style.overflow);
  assert(unlockedOverflow === '', `Expected unlocked body overflow, got "${unlockedOverflow}"`);

  // 4. Edit existing part -> test validation & focus restoration
  const configButtons = page.getByRole('button', { name: 'Configurar' });
  await configButtons.first().focus();
  await configButtons.first().click();

  await page.locator('#part-next-km').click();
  await enterKeypadDigits(page, '1000');
  await page.locator('[role="dialog"]').getByRole('button', { name: 'Salvar', exact: true }).click();
  await page.getByText(/deve ser maior que a última troca/i).waitFor({ state: 'visible' });

  await page.locator('[role="dialog"]').getByRole('button', { name: 'Cancelar', exact: true }).click();
  await page.waitForTimeout(100);
  const restoredFocusTag = await page.evaluate(() => document.activeElement?.textContent?.trim());
  assert(
    restoredFocusTag?.includes('Configurar'),
    `Focus did not restore to Configurar button, got: "${restoredFocusTag}"`
  );

  // 5. "Troquei" flow -> opens 4-field modal -> saves to History
  const renewOilBtn = page.getByRole('button', { name: 'Confirmar troca de Óleo do Motor' });
  await renewOilBtn.click();
  await page.getByRole('heading', { name: /Registrar Troca: Óleo do Motor/i }).waitFor({
    state: 'visible',
  });
  const renewChangeKm = await page.locator('#renew-change-km').inputValue();
  const renewNextKm = await page.locator('#renew-next-km').inputValue();
  const renewNextDate = await page.locator('#renew-next-date').inputValue();
  console.log('Renew pre-filled:', { renewChangeKm, renewNextKm, renewNextDate });
  assert(Boolean(renewChangeKm) && Boolean(renewNextKm), 'Renew modal did not pre-fill km interval');

  await page.locator('[role="dialog"]').getByRole('button', { name: 'Salvar', exact: true }).click();
  await page.waitForTimeout(250);

  // Verify Veículo -> Histórico de Trocas recorded entry
  await page.getByRole('button', { name: /Veículo/i }).click();
  await page.getByRole('heading', { name: /Histórico de Trocas/i }).waitFor({ state: 'visible' });
  const historyText = await page.locator('table').innerText();
  assert(historyText.includes('Óleo do Motor'), 'History did not record Óleo do Motor renewal');

  // 6. Trigger overdue by odometer on Início and verify AlertStrip
  await page.getByRole('button', { name: /Início/i }).click();
  await page.getByText(/Hodômetro Atual/i).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: /Atualizar Hodômetro/i }).click();
  await enterKeypadDigits(page, '160000');
  await page.waitForTimeout(300);

  const stripText = await page.locator('main').innerText();
  assert(
    stripText.includes('Vencida') && stripText.includes('Vencida há'),
    'AlertStrip did not display overdue part alert after odometer exceeded next_change_km'
  );
  assert(!stripText.includes('Vencida há -'), 'Negative overdue number detected!');

  // 7. Resize to 800x480 and test Custom Touch Scroll controls across views & modals
  await page.setViewportSize({ width: 800, height: 480 });
  await page.getByRole('button', { name: /Peças/i }).click();
  await page.waitForTimeout(250);

  const scrollSetup = await page.evaluate(() => {
    const vp = document.querySelector('[aria-label="Lista de peças e fluidos"]');
    const rail = document.querySelector('[data-scroll-rail="true"]');
    const thumb = document.querySelector('[data-scroll-thumb="true"]');
    const downBtn = document.querySelector('button[aria-label="Rolar para baixo"]');
    const upBtn = document.querySelector('button[aria-label="Rolar para cima"]');
    return {
      vpExists: Boolean(vp),
      scrollH: vp ? vp.scrollHeight : 0,
      clientH: vp ? vp.clientHeight : 0,
      railW: rail ? rail.getBoundingClientRect().width : 0,
      thumbH: thumb ? thumb.getBoundingClientRect().height : 0,
      downW: downBtn ? downBtn.getBoundingClientRect().width : 0,
      downH: downBtn ? downBtn.getBoundingClientRect().height : 0,
      upDisabled: upBtn ? upBtn.hasAttribute('disabled') : false,
    };
  });
  console.log('800x480 Parts TouchScroll metrics:', scrollSetup);
  assert(scrollSetup.scrollH > scrollSetup.clientH, 'Parts list did not overflow on 800x480');
  assert(scrollSetup.railW >= 27, `Expected 28px scroll rail, got ${scrollSetup.railW}`);
  assert(scrollSetup.thumbH >= 64, `Expected >= 64px thumb, got ${scrollSetup.thumbH}`);
  assert(scrollSetup.downW >= 64 && scrollSetup.downH >= 64, 'Expected 64px down button');
  assert(scrollSetup.upDisabled, 'Up button should start disabled at scrollTop=0');

  // Tap ▼ button -> verify scrollTop increases
  await page.getByRole('button', { name: 'Rolar para baixo' }).click();
  await page.waitForTimeout(150);
  const afterClickScroll = await page.evaluate(() => {
    const vp = document.querySelector('[aria-label="Lista de peças e fluidos"]');
    return vp ? vp.scrollTop : 0;
  });
  assert(afterClickScroll > 0, `Clicking ▼ did not scroll viewport (scrollTop=${afterClickScroll})`);

  // Drag thumb downward -> verify scrollTop changes further
  const thumbBox = await page.locator('[data-scroll-thumb="true"]').boundingBox();
  assert(Boolean(thumbBox), 'Thumb boundingBox missing');
  await page.mouse.move(thumbBox.x + thumbBox.width / 2, thumbBox.y + thumbBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(thumbBox.x + thumbBox.width / 2, thumbBox.y + thumbBox.height / 2 + 80, {
    steps: 6,
  });
  await page.mouse.up();
  await page.waitForTimeout(150);
  const afterDragScroll = await page.evaluate(() => {
    const vp = document.querySelector('[aria-label="Lista de peças e fluidos"]');
    return vp ? vp.scrollTop : 0;
  });
  assert(
    afterDragScroll > afterClickScroll,
    `Dragging thumb did not increase scrollTop (${afterDragScroll} <= ${afterClickScroll})`
  );

  // Open Nova Peça on 800x480 -> modal internal scroll handles small screen cleanly
  await page.getByRole('button', { name: /Nova Peça/i }).click();
  await page.waitForTimeout(200);
  const smallModalScroll = await page.evaluate(() => {
    const vp = document.querySelector('[role="dialog"] .cockpit-scroll-viewport');
    const rail = document.querySelector('[role="dialog"] [data-scroll-controls="true"]');
    return {
      scrollH: vp ? vp.scrollHeight : 0,
      clientH: vp ? vp.clientHeight : 0,
      hasRail: Boolean(rail),
    };
  });
  console.log('800x480 Nova Peça modal scroll:', smallModalScroll);
  assert(
    smallModalScroll.scrollH <= smallModalScroll.clientH + 2 || smallModalScroll.hasRail,
    '800x480 modal overflowed without custom touch scroll controls'
  );
  await page.locator('[role="dialog"]').getByRole('button', { name: 'Fechar' }).click();

  // 8. Check Settings ("Ajustes"): custom warning thresholds + backup list + scroll
  await page.getByRole('button', { name: /Ajustes/i }).click();
  await page.getByRole('heading', { name: /Alerta "Trocar em breve"/i }).waitFor({ state: 'visible' });

  await page.getByRole('button', { name: /Antecedência por km/i }).click();
  await enterKeypadDigits(page, '1200');
  await page.getByText('1.200 km').waitFor({ state: 'visible' });

  await page.getByRole('button', { name: 'Restaurar padrão' }).first().click();
  await page.getByText('500 km').waitFor({ state: 'visible' });

  // Scroll down inside Ajustes to Backups and create a backup
  await page.getByRole('button', { name: /Fazer backup agora/i }).scrollIntoViewIfNeeded();
  await page.getByRole('button', { name: /Fazer backup agora/i }).click();
  await page.getByRole('button', { name: /Restaurar/i }).first().waitFor({ state: 'visible' });

  // 9. Also check 1280x720 clean fit
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole('button', { name: /Início/i }).click();
  await page.waitForTimeout(250);
  const wideOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth + 2
  );
  assert(wideOverflow, '1280x720 horizontal overflow detected');

  assert(consoleErrors.length === 0, `Console errors: ${consoleErrors.join(' | ')}`);
  assert(pageErrors.length === 0, `Page errors: ${pageErrors.join(' | ')}`);

  console.log('ALL E2E CHECKS PASSED CLEANLY!');
  await browser.close();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
