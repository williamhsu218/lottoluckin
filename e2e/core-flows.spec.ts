import { randomUUID } from 'node:crypto';
import { expect, test, type Request } from '@playwright/test';
import { BACKUP_VERSION, backupDigest, type BackupRecord } from '../src/server/history-backup';
import {
  completeForcedPasswordChange,
  E2E_INITIAL_PASSWORD,
  E2E_UPDATED_PASSWORD,
  E2E_USERNAME,
  ensureLoggedIn,
  loginWith,
} from './helpers';

test.describe.serial('Core desktop workflows', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('1. unauthenticated login, forced password change, and reload persistence', async ({ page }, testInfo) => {
    if (testInfo.retry === 0) {
      await page.goto('/');
      await expect(page.getByRole('heading', { name: '登录管理工作台' })).toBeVisible();

      await loginWith(page, E2E_USERNAME, E2E_INITIAL_PASSWORD);
      await completeForcedPasswordChange(page, E2E_INITIAL_PASSWORD, E2E_UPDATED_PASSWORD);
    } else {
      await ensureLoggedIn(page);
    }

    await page.reload();
    await expect(page.getByRole('heading', { name: '推演工作台' })).toBeVisible();
  });

  test('2-4. atomic generate (rev 1), lock/reroll (rev 2), and mark purchased into history ledger', async ({ page }) => {
    await ensureLoggedIn(page);

    const statsBeforeRes = await page.request.get('/api/data/stats');
    expect(statsBeforeRes.ok()).toBe(true);
    const statsBefore = (await statsBeforeRes.json()) as { purchased_count?: number };
    const initialPurchasedCount = Number(statsBefore.purchased_count ?? 0);

    let historyPostCount = 0;
    const onRequest = (req: Request) => {
      if (req.method() === 'POST' && new URL(req.url()).pathname === '/api/history') {
        historyPostCount += 1;
      }
    };
    page.on('request', onRequest);

    let purchasedLine1Balls: string[] = [];

    try {
      await test.step('generate and save ticket atomically (version 1)', async () => {
        const generateResponsePromise = page.waitForResponse(
          res => res.request().method() === 'POST' && new URL(res.url()).pathname === '/api/generate',
        );
        await page.getByRole('button', { name: '生成并保存' }).click();
        const generateResponse = await generateResponsePromise;
        expect(generateResponse.status()).toBe(201);

        expect(historyPostCount).toBe(0);
        await expect(page.locator('.ticket-save-status')).toContainText('已保存 · 版本 1');
        await expect(page.locator('.ticket-source')).toContainText('目标第 26107 期');
      });

      await test.step('lock line 1 and reroll line 2 atomically (version 2)', async () => {
        const line1Balls = page.locator('.ticket-line').nth(0).locator('.ticket-ball');
        const line1NumbersBefore = await line1Balls.allInnerTexts();
        expect(line1NumbersBefore.length).toBeGreaterThanOrEqual(7);

        await page.getByRole('button', { name: '锁定第 1 组' }).click();
        await expect(page.getByRole('button', { name: '解锁第 1 组' })).toHaveAttribute('aria-pressed', 'true');

        const rerollResponsePromise = page.waitForResponse(
          res => res.request().method() === 'POST' && new URL(res.url()).pathname === '/api/generate/reroll',
        );
        await page.getByRole('button', { name: '换注第 2 组' }).click();
        const rerollResponse = await rerollResponsePromise;
        expect(rerollResponse.status()).toBe(201);

        expect(historyPostCount).toBe(0);
        await expect(page.locator('.ticket-save-status')).toContainText('版本 2');
        const line1NumbersAfter = await line1Balls.allInnerTexts();
        expect(line1NumbersAfter).toEqual(line1NumbersBefore);
        purchasedLine1Balls = line1NumbersAfter;
      });

      await test.step('mark ticket purchased and verify it appears in history ledger', async () => {
        const purchaseButton = page.locator('.ticket-purchase-actions button').first();
        await expect(purchaseButton).toBeVisible();
        await purchaseButton.click();

        await expect(page.locator('.ticket-save-status')).toContainText('已实购');

        await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '历史账本' }).click();
        await expect(page.getByRole('heading', { level: 1, name: '历史账本' })).toBeVisible();

        const ledgerRows = page.locator('.ledger-row');
        await expect(ledgerRows).toHaveCount(initialPurchasedCount + 1);
        const newestRow = ledgerRows.first();
        await expect(newestRow).toContainText('18元套票');

        await newestRow.locator('.ledger-row-main').click();
        const newestRowLine1Balls = await newestRow
          .locator('.ledger-ticket-lines > div')
          .first()
          .locator('.ball-front, .ball-back')
          .allInnerTexts();
        expect(newestRowLine1Balls).toEqual(purchasedLine1Balls);
      });
    } finally {
      page.off('request', onRequest);
    }
  });

  test('5. server-synced generation preference persists across reload', async ({ page }) => {
    await ensureLoggedIn(page);

    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '系统设置' }).click();
    await expect(page.getByRole('heading', { level: 1, name: '系统与功能设置' })).toBeVisible();

    const saveResponsePromise = page.waitForResponse(
      res => res.request().method() === 'PUT' && new URL(res.url()).pathname === '/api/data/preferences',
    );
    const randomModeButton = page.getByRole('button', { name: /随机漫步/ });
    await randomModeButton.click();
    const saveResponse = await saveResponsePromise;
    expect(saveResponse.status()).toBe(200);

    await expect(page.getByRole('status').filter({ hasText: '已同步至服务器' })).toBeVisible();
    await expect(randomModeButton).toHaveAttribute('aria-pressed', 'true');

    // Clear browser cache to verify preference is restored from the server.
    await page.evaluate(() => {
      window.localStorage.removeItem('LOTTOLUCK_USER_PREFERENCES');
    });

    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: '系统与功能设置' })).toBeVisible();
    await expect(page.getByRole('button', { name: /随机漫步/ })).toHaveAttribute('aria-pressed', 'true');
  });

  test('6. holiday closure calendar updates target preview and resets to default', async ({ page }) => {
    await ensureLoggedIn(page);

    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '系统设置' }).click();
    await page.getByRole('navigation', { name: '设置分类' }).getByRole('button', { name: /数据管理/ }).click();

    await expect(page.getByText(/第 26107 期 ·/)).toBeVisible();
    const resetButton = page.getByRole('button', { name: '恢复默认休市表' });
    if (await resetButton.isEnabled()) {
      await resetButton.click();
      await expect(resetButton).toBeDisabled();
    }

    await expect(page.getByText('第 26107 期 · 2026-09-19')).toBeVisible();

    try {
      await page.getByLabel('休市名称').fill('E2E临时休市');
      await page.getByLabel('休市开始日期').fill('2026-09-18');
      await page.getByLabel('休市结束日期').fill('2026-09-20');
      await page.getByRole('button', { name: '添加休市区间' }).click();

      await expect(page.getByText('第 26107 期 · 2026-09-21')).toBeVisible();
      await expect(page.getByText('已自动跳过 E2E临时休市')).toBeVisible();

      await resetButton.click();
      await expect(page.getByText('第 26107 期 · 2026-09-19')).toBeVisible();
      await expect(page.getByText('已自动跳过 E2E临时休市')).toHaveCount(0);
    } finally {
      if (!page.isClosed() && (await resetButton.isEnabled().catch(() => false))) {
        await resetButton.click().catch(() => {});
      }
    }
  });

  test('7. v2 JSON backup preview and import adds a new record cleanly', async ({ page }) => {
    await ensureLoggedIn(page);

    await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '系统设置' }).click();
    await page.getByRole('navigation', { name: '设置分类' }).getByRole('button', { name: /数据管理/ }).click();

    const syntheticDraws = [{ front: [3, 9, 15, 22, 31], back: [2, 11] }];
    const syntheticMetadata = {
      pkg: '标准1注',
      price: 2,
      mode: 'random',
      source: 'random_local',
      ticket_revision: 1,
    };
    const syntheticRecord: BackupRecord = {
      id: randomUUID(),
      user_id: null,
      front: JSON.stringify(syntheticDraws),
      back: '[]',
      excluded: JSON.stringify(syntheticMetadata),
      purchased: false,
      created_at: '2026-09-15T12:00:00.000Z',
      source_system: 'local',
      draws: syntheticDraws,
      metadata: syntheticMetadata,
    };
    const backupPayload = {
      version: BACKUP_VERSION,
      digest: backupDigest([syntheticRecord]),
      exported_at: '2026-09-16T00:00:00.000Z',
      count: 1,
      records: [syntheticRecord],
    };

    await page.locator('input[type="file"][accept=".json"]').setInputFiles({
      name: 'e2e-backup-v2.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(backupPayload), 'utf8'),
    });

    await expect(page.getByText(/新增 1 条/)).toBeVisible();

    await page.getByRole('button', { name: '导入新增记录' }).click();
    await expect(page.getByText(/已新增 1 条/)).toBeVisible();
  });
});
