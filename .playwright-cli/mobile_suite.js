async (page) => {
  const results = {
    phone390: {},
    phone412: {},
    paletteCheck: {},
    forgeCheck: {},
    allModulesOverflow: {},
    errors: [],
  };

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      results.errors.push(`Console error: ${msg.text()}`);
    }
  });
  page.on('pageerror', (err) => {
    results.errors.push(`Page error: ${err.message}`);
  });

  // 1. Phone Viewport: 390x844 (iPhone 14)
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('http://127.0.0.1:3000');
  await page.waitForLoadState('networkidle');

  // Verify sticky chrome heights on 390x844
  const headerBox = await page.locator('header').boundingBox();
  const navBox = await page.locator('nav[aria-label="Primary phone navigation"]').boundingBox();
  const totalSticky = (headerBox ? headerBox.height : 0) + (navBox ? navBox.height : 0);
  const stickyPct = (totalSticky / 844) * 100;

  // Verify prompt composer position on initial load
  const textarea = page.locator('textarea[placeholder*="Give a goal"]');
  await textarea.waitFor({ state: 'visible' });
  const composerContainer = page.locator('div:has(> textarea[placeholder*="Give a goal"])').first();
  const composerBox = await composerContainer.boundingBox();

  results.phone390 = {
    headerHeight: headerBox?.height,
    navHeight: navBox?.height,
    totalSticky,
    stickyPct: Number(stickyPct.toFixed(2)),
    stickyPctPass: stickyPct <= 15,
    composerBottom: composerBox ? composerBox.y + composerBox.height : null,
    composerVisibleAboveNav: composerBox ? (composerBox.y + composerBox.height <= 844 - 55) : false,
  };

  // Screenshot AI Chat on 390x844
  await page.screenshot({ path: '.playwright-cli/m_01_ai_chat_phone.png' });

  // 2. Test Color Palette Popover & Dynamic Theme Switch
  const colorBtn = page.getByRole('button', { name: 'Change background and accent colors' });
  await colorBtn.click();
  await page.waitForTimeout(200);

  // Click Emerald Mist
  const emeraldBtn = page.getByRole('button', { name: 'Apply Emerald Mist theme' });
  await emeraldBtn.click();
  await page.waitForTimeout(200);

  const emeraldBg = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--k-bg').trim());
  const emeraldAccent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--k-accent').trim());

  // Toggle Theme (Light <-> Dark)
  const themeToggle = page.getByRole('button', { name: /switch to (dark|light) theme/i });
  await themeToggle.click();
  await page.waitForTimeout(200);

  const isDarkClass = await page.evaluate(() => document.documentElement.classList.contains('dark'));
  const currentBg = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--k-bg').trim());

  results.paletteCheck = {
    emeraldBg,
    emeraldAccent,
    isDarkClass,
    currentBg,
    updatedCleanly: emeraldBg !== '' && currentBg !== '',
  };

  await page.screenshot({ path: '.playwright-cli/m_02_theme_toggled_phone.png' });

  // 3. Test Web Forge (Relocated site color buttons directly above preview)
  const forgeTab = page.locator('nav[aria-label="Primary phone navigation"]').getByRole('button', { name: 'Forge' });
  await forgeTab.click();
  await page.waitForTimeout(300);

  // Switch to Preview & Colors tab on mobile
  const previewTab = page.getByRole('tab', { name: 'Preview & Colors' });
  await previewTab.waitFor({ state: 'visible' });
  await previewTab.click();
  await page.waitForTimeout(300);

  // Check Site Accent Color buttons are visible directly above iframe
  const crimsonSwatch = page.getByRole('button', { name: 'Crimson', exact: true });
  const crimsonVisible = await crimsonSwatch.isVisible();
  if (crimsonVisible) {
    await crimsonSwatch.click();
    await page.waitForTimeout(200);
  }

  const iframeVisible = await page.locator('iframe[title="Live Generated Site"]').isVisible();

  results.forgeCheck = {
    previewTabVisible: true,
    crimsonSwatchVisible: crimsonVisible,
    iframeVisible,
  };

  await page.screenshot({ path: '.playwright-cli/m_03_forge_preview_phone.png' });

  // 4. Test Second Brain focus tabs
  const brainTab = page.locator('nav[aria-label="Primary phone navigation"]').getByRole('button', { name: 'Brain' });
  await brainTab.click();
  await page.waitForTimeout(300);

  const brainFocusTab = page.getByRole('tab', { name: 'Vault & Add' });
  const brainTabsExist = await brainFocusTab.isVisible();
  await page.screenshot({ path: '.playwright-cli/m_04_second_brain_phone.png' });

  // 5. Test Flows focus tabs & Canvas
  const flowsTab = page.locator('nav[aria-label="Primary phone navigation"]').getByRole('button', { name: 'Flows' });
  await flowsTab.click();
  await page.waitForTimeout(300);

  const flowsFocusTab = page.getByRole('tab', { name: 'Flow Canvas' });
  const flowsCanvasExist = await flowsFocusTab.isVisible();
  await page.screenshot({ path: '.playwright-cli/m_05_flows_phone.png' });

  // 6. Test Bottom Sheet & all remaining modules
  const appsTab = page.locator('nav[aria-label="Primary phone navigation"]').getByRole('button', { name: 'Apps' });
  await appsTab.click();
  await page.waitForTimeout(300);

  const sheetModal = page.getByRole('dialog', { name: 'All workspace apps and colors' });
  const sheetVisible = await sheetModal.isVisible();
  await page.screenshot({ path: '.playwright-cli/m_06_bottom_sheet_phone.png' });

  // Test Scratchpad navigation from sheet
  const scratchpadBtn = sheetModal.getByRole('button', { name: 'Scratchpad' });
  await scratchpadBtn.click();
  await page.waitForTimeout(300);

  const newNoteBtn = page.getByRole('button', { name: 'New Note' });
  await newNoteBtn.click();
  await page.waitForTimeout(200);
  const backNotesBtn = page.getByRole('button', { name: 'Notes' });
  const backNotesVisible = await backNotesBtn.isVisible();
  await page.screenshot({ path: '.playwright-cli/m_07_scratchpad_phone.png' });

  // Helper for overflow checking
  const checkOverflow = async () => {
    return await page.evaluate(() => {
      const docW = document.documentElement.scrollWidth;
      const winW = window.innerWidth;
      return {
        docW,
        winW,
        overflow: docW > winW,
      };
    });
  };

  const modulesToTest = [
    { name: 'Research War Room', btn: 'Research War Room' },
    { name: 'Live Voice Co-Pilot', btn: 'Live Voice Co-Pilot' },
    { name: 'Passkey Security', btn: 'Passkey Security' },
    { name: 'System Hub', btn: 'System Hub' },
    { name: 'Overview', btn: 'Overview' },
  ];

  for (const mod of modulesToTest) {
    await appsTab.click();
    await page.waitForTimeout(200);
    await sheetModal.getByRole('button', { name: mod.btn }).click();
    await page.waitForTimeout(300);
    results.allModulesOverflow[mod.name] = await checkOverflow();
  }

  await page.screenshot({ path: '.playwright-cli/m_08_overview_phone.png' });

  // 7. Check 412x915 (Android standard)
  await page.setViewportSize({ width: 412, height: 915 });
  await page.waitForTimeout(250);
  results.phone412.overviewOverflow = await checkOverflow();

  // Check AI Chat on 412x915
  await page.locator('nav[aria-label="Primary phone navigation"]').getByRole('button', { name: 'AI Chat' }).click();
  await page.waitForTimeout(300);
  results.phone412.aiChatOverflow = await checkOverflow();
  await page.screenshot({ path: '.playwright-cli/m_09_android_ai_chat.png' });

  console.log('___TEST_RESULTS___' + JSON.stringify(results) + '___END_RESULTS___');
}
