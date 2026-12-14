import { test, expect } from './public/fixtures';
import { publicSupabaseOrigin } from './public/environment';

test.describe('Navigation — Liens & Boutons', () => {
  test('Landing page — le CTA principal ouvre le formulaire d’inscription', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });

    const signup = page.locator('#hero').getByRole('link', { name: 'Commencer gratuitement', exact: true });
    await expect(signup).toHaveAttribute('href', '/signup');
    await signup.click();
    await expect(page).toHaveURL(/\/signup$/);
    await expect(page.getByRole('heading', { name: 'Créer un compte', exact: true })).toBeVisible();
  });

  test('Aide publique — FAQ consultable depuis le menu et les règlements', async ({ page }) => {
    await page.route(`${publicSupabaseOrigin}/rest/v1/faq_articles?**`, async route => {
      if (route.request().method() !== 'GET') return route.fallback();
      await route.fulfill({ json: [{
        id: 'question-test', category: 'general', question: 'Où trouver mes réglages ?',
        answer: 'Dans le tableau de bord.', search_keywords: [], sort_order: 0,
      }] });
    });
    await page.route(`${publicSupabaseOrigin}/rest/v1/reglements?**`, async route => {
      if (route.request().method() !== 'GET') return route.fallback();
      await route.fulfill({ json: [] });
    });

    await page.goto('/');
    await expect(page.locator('#hero nav')).toBeVisible();
    const mobileMenu = page.getByRole('button', { name: 'Ouvrir le menu' });
    if (await mobileMenu.isVisible()) await mobileMenu.click();
    await page.getByRole('link', { name: 'Aide', exact: true }).click();
    await expect(page).toHaveURL(/\/aide$/);
    await expect(page.getByRole('heading', { name: "Centre d'aide" })).toBeVisible();
    await page.getByPlaceholder('Rechercher dans la FAQ...').fill('  réglages  ');
    await page.getByRole('button', { name: /Où trouver mes réglages/ }).click();
    await expect(page.getByText('Dans le tableau de bord.', { exact: true })).toBeVisible();
    await page.getByRole('link', { name: 'Retour à l’accueil' }).click();
    await expect(page.locator('#hero')).toBeVisible();

    await page.goto('/reglement');
    await page.getByRole('link', { name: '/aide', exact: true }).click();
    await expect(page.getByRole('heading', { name: "Centre d'aide" })).toBeVisible();
    await page.goto('/dashboard/aide');
    await expect(page).toHaveURL(/\/login$/);
  });

  test('Aide publique — une erreur de lecture permet de réessayer', async ({ page }) => {
    let available = false;
    await page.route(`${publicSupabaseOrigin}/rest/v1/faq_articles?**`, async route => {
      if (route.request().method() !== 'GET') return route.fallback();
      await route.fulfill(available ? { json: [] } : { status: 503, json: { message: 'Indisponible' } });
    });

    await page.goto('/aide');
    const alert = page.getByRole('alert').filter({ hasText: 'Impossible de charger les articles' });
    await expect(alert).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Aucun résultat trouvé')).toHaveCount(0);
    available = true;
    await alert.getByRole('button', { name: 'Réessayer' }).click();
    await expect(page.getByText('Aucun résultat trouvé')).toBeVisible();
    await expect(alert).toHaveCount(0);
  });

  test('Login page — formulaire présent', async ({ page }) => {
    await page.goto('/login', { waitUntil: 'networkidle' });

    const emailInput = page.locator('input[type="email"], input[name="email"]');
    await expect(emailInput).toBeVisible();

    const passwordInput = page.locator('input[type="password"]');
    await expect(passwordInput).toBeVisible();

    const submitBtn = page.locator('button[type="submit"]');
    await expect(submitBtn).toBeVisible();
  });

  test('Signup page — formulaire complet', async ({ page }) => {
    await page.goto('/signup', { waitUntil: 'networkidle' });

    for (const field of ['#fullName', '#email', '#password', '#confirmPassword']) {
      await expect(page.locator(field)).toBeVisible();
    }

    const submitBtn = page.locator('button[type="submit"]');
    await expect(submitBtn).toBeVisible();
  });

  test('Pricing — cartes visibles', async ({ page }) => {
    await page.goto('/pricing', { waitUntil: 'networkidle' });

    // The route is lazy: wait for the four real cards, not a pre-render body.
    for (const name of ['Découverte', 'Starter', 'Premium', 'Ultime']) {
      await expect(page.getByRole('heading', { name, exact: true, level: 3 })).toBeVisible();
    }
  });

  test('Footer links — mentions légales, CGV, CGU', async ({ page }) => {
    await page.goto('/', { waitUntil: 'networkidle' });

    const footer = page.locator('footer');
    await expect(footer).toHaveCount(1);
    for (const path of ['/mentions-legales', '/cgv', '/cgu']) {
      const link = footer.locator(`a[href="${path}"]`);
      await expect(link).toHaveCount(1);
      await expect(link).toHaveAccessibleName(/\S/);
    }
  });

  test('Navigation — redirect non-auth vers login', async ({ page }) => {
    await page.goto('/dashboard', { waitUntil: 'networkidle' });
    // Should redirect to login
    await expect(page).toHaveURL(/\/login$/, { timeout: 10_000 });
    await expect(page.getByRole('button', { name: 'Se connecter', exact: true })).toBeVisible();
  });
});
