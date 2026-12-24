import { expect, test } from '@playwright/test';
import { ensureLoggedIn } from './helpers';

const MOBILE_PAGES: Array<{ navLabel: string; heading: string }> = [
  { navLabel: '推演', heading: '推演工作台' },
  { navLabel: '历史账本', heading: '历史账本' },
  { navLabel: '自选回测', heading: '自选组合回测' },
  { navLabel: '走势分析', heading: '走势分析' },
  { navLabel: '设置', heading: '系统与功能设置' },
];

test.describe('Mobile layout (390x844)', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('all 5 primary pages render without horizontal overflow', async ({ page }) => {
    await ensureLoggedIn(page);

    const mobileNav = page.getByRole('navigation', { name: '移动端主导航' });
    await expect(mobileNav).toBeVisible();

    for (const target of MOBILE_PAGES) {
      await mobileNav.getByRole('button', { name: target.navLabel, exact: true }).click();
      await expect(page.getByRole('heading', { level: 1, name: target.heading })).toBeVisible();

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, `Horizontal overflow on "${target.heading}" (${target.navLabel})`).toBeLessThanOrEqual(1);
    }
  });
});
