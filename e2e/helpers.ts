import { expect, type Page } from '@playwright/test';

export const E2E_USERNAME = 'e2e_admin';
export const E2E_INITIAL_PASSWORD = 'InitialPass123!';
export const E2E_UPDATED_PASSWORD = 'UpdatedPass456!';

export async function loginWith(page: Page, username: string, password: string) {
  await page.getByLabel('管理员账号').fill(username);
  await page.getByLabel('密码').fill(password);
  await page.getByRole('button', { name: '进入工作台' }).click();
}

export async function completeForcedPasswordChange(
  page: Page,
  currentPassword: string,
  nextPassword: string,
) {
  await expect(page.getByRole('heading', { name: '修改默认密码' })).toBeVisible();
  await page.getByLabel('当前密码').fill(currentPassword);
  await page.getByLabel('新密码', { exact: true }).fill(nextPassword);
  await page.getByLabel('确认新密码').fill(nextPassword);
  await page.getByRole('button', { name: '保存新密码并继续' }).click();
  await expect(page.getByRole('heading', { name: '推演工作台' })).toBeVisible();
}

export async function ensureLoggedIn(page: Page) {
  await page.goto('/');
  const workbenchHeading = page.getByRole('heading', { name: '推演工作台' });
  const loginHeading = page.getByRole('heading', { name: '登录管理工作台' });
  const changePasswordHeading = page.getByRole('heading', { name: '修改默认密码' });

  await expect(workbenchHeading.or(loginHeading).or(changePasswordHeading)).toBeVisible();

  if (await workbenchHeading.isVisible()) return;
  if (await changePasswordHeading.isVisible()) {
    await completeForcedPasswordChange(page, E2E_INITIAL_PASSWORD, E2E_UPDATED_PASSWORD);
    return;
  }

  await loginWith(page, E2E_USERNAME, E2E_UPDATED_PASSWORD);

  const authError = page.getByText('用户名或密码错误');
  await expect(workbenchHeading.or(changePasswordHeading).or(authError)).toBeVisible();

  if (await authError.isVisible()) {
    await loginWith(page, E2E_USERNAME, E2E_INITIAL_PASSWORD);
    await completeForcedPasswordChange(page, E2E_INITIAL_PASSWORD, E2E_UPDATED_PASSWORD);
  } else if (await changePasswordHeading.isVisible()) {
    await completeForcedPasswordChange(page, E2E_UPDATED_PASSWORD, E2E_UPDATED_PASSWORD);
  }
}
