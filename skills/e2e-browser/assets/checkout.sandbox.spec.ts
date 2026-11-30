// End-to-end checkout against a payment provider's sandbox. Template from the e2e-browser skill.
//
// Copy to e2e/checkout.sandbox.spec.ts. Replace every data-testid with your app's own, and keep only the
// provider helper you use. `npx playwright codegen <base url>` finds selectors, including the provider's
// payment iframes. It runs only with E2E_SANDBOX=1 (see playwright.config.ts), after the sandbox guard.
//
// Cards are the providers' published sandbox test cards (skills/e2e-browser/references/sandbox-cards.md):
//   Stripe https://docs.stripe.com/testing
//   PayPal https://developer.paypal.com/tools/sandbox/card-testing/
// Never put a real card, a key or a password in this file. Sandbox buyer logins come from the environment.
//
// Each test checks the screen, then saves what it saw to <artifacts>/observed-scripted.json. Afterwards:
//   node e2e/reconcile.mjs --observed e2e-artifacts/observed-scripted.json --fetch stripe --out e2e-artifacts
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';

const ARTIFACTS = process.env.E2E_ARTIFACTS_DIR ?? 'e2e-artifacts';
const PROVIDER = (process.env.E2E_PROVIDER ?? 'stripe') as 'stripe' | 'paypal';

// Published sandbox test cards. Any future expiry and any CVC work for these.
const CARDS = {
  stripe: { success: '4242424242424242', decline: '4000000000000002', declineName: 'Test Buyer' },
  // PayPal declines by name: a rejection trigger in the name on card (CCREJECT-REFUSED)
  paypal: { success: '4012888888881881', decline: '4012888888881881', declineName: 'CCREJECT-REFUSED' },
}[PROVIDER];

type Seen = {
  id: string;
  ref: string;
  ui: { amount: string; currency: string; status: string; label: string; refunded?: string };
  evidence?: string;
};
const seen: Seen[] = [];
let firstPaymentRef = '';

test.describe.configure({ mode: 'serial' });

test.afterAll(() => {
  mkdirSync(ARTIFACTS, { recursive: true });
  writeFileSync(`${ARTIFACTS}/observed-scripted.json`, JSON.stringify({ flow: 'checkout', provider: PROVIDER, checks: seen }, null, 2));
});

// App steps: replace the selectors with your app's own

async function startCheckout(page: Page) {
  await page.goto('/');
  await page.getByTestId('product-card').first().getByRole('button', { name: /add to cart/i }).click();
  await page.getByTestId('cart-checkout').click();
  // The amount on the checkout page must be the server's price, never one the page computed
  await expect(page.getByTestId('checkout-total')).toBeVisible();
}

async function payWithCard(page: Page, card: string, opts: { name?: string; save?: boolean } = {}) {
  if (PROVIDER === 'stripe') {
    // Stripe's Payment Element renders in an iframe. Check its title with codegen.
    const frame = page.frameLocator('iframe[title*="payment" i]');
    await frame.getByLabel(/card number/i).fill(card);
    await frame.getByLabel(/expiration/i).fill('12 / 34');
    await frame.getByLabel(/security code|cvc/i).fill('123');
  } else {
    // PayPal card fields: each field is its own iframe
    await page.frameLocator('iframe[title*="name" i]').getByRole('textbox').fill(opts.name ?? 'Test Buyer');
    await page.frameLocator('iframe[title*="number" i]').getByRole('textbox').fill(card);
    await page.frameLocator('iframe[title*="expir" i]').getByRole('textbox').fill('12/34');
    await page.frameLocator('iframe[title*="cvv" i]').getByRole('textbox').fill('123');
  }
  if (opts.save) await page.getByTestId('save-payment-method').check();
  await page.getByTestId('pay-button').click();
}

// What the receipt shows. The app should render the provider's payment id (pi_..., cs_... or the
// PayPal order id) in a data attribute so the record can be looked up.
async function readReceipt(page: Page) {
  const receipt = page.getByTestId('receipt');
  await expect(receipt).toBeVisible({ timeout: 30_000 });
  const amount = (await receipt.getByTestId('receipt-amount').innerText()).trim();
  const currency = (await receipt.getByTestId('receipt-currency').innerText()).trim();
  const label = (await receipt.getByTestId('receipt-status').innerText()).trim();
  const ref = (await receipt.getAttribute('data-payment-ref')) ?? '';
  return { amount, currency, label, ref };
}

async function evidence(page: Page, name: string) {
  const path = `${ARTIFACTS}/screens/${name}.png`;
  // Mask anything that shows an account email or a key before the screenshot is taken
  await page.screenshot({ path, mask: [page.getByTestId('account-email')] });
  return path;
}

// The four paths

test('happy path: pays the server amount and shows a paid receipt', async ({ page }) => {
  await startCheckout(page);
  const shownTotal = (await page.getByTestId('checkout-total').innerText()).trim();
  await payWithCard(page, CARDS.success);
  const r = await readReceipt(page);
  expect(r.label).toMatch(/paid|payment received|thank you/i);
  expect(shownTotal).toContain(r.amount);
  firstPaymentRef = r.ref;
  seen.push({ id: 'happy-path', ref: r.ref, ui: { amount: r.amount, currency: r.currency, status: 'paid', label: r.label }, evidence: await evidence(page, 'happy-path') });
});

test('declined card: shows the decline, keeps the order unpaid, then recovers', async ({ page }) => {
  await startCheckout(page);
  await payWithCard(page, CARDS.decline, { name: CARDS.declineName });
  await expect(page.getByTestId('payment-error')).toContainText(/declined|was not accepted|try another/i);
  // Nothing may look paid after a decline: no receipt, the cart and the pay button are still there
  await expect(page.getByTestId('receipt')).toHaveCount(0);
  await expect(page.getByTestId('pay-button')).toBeEnabled();
  await evidence(page, 'declined');
  await payWithCard(page, CARDS.success);
  const r = await readReceipt(page);
  expect(r.label).toMatch(/paid|payment received|thank you/i);
  seen.push({ id: 'declined-then-recovery', ref: r.ref, ui: { amount: r.amount, currency: r.currency, status: 'paid', label: r.label }, evidence: await evidence(page, 'recovered') });
});

test('saved method: a repeat purchase uses the saved card without the card form', async ({ page }) => {
  // First purchase saves the card. Log in as the sandbox test user first if your app needs it.
  await startCheckout(page);
  await payWithCard(page, CARDS.success, { save: true });
  await readReceipt(page);
  // Repeat purchase: the saved card is offered and no card number is typed
  await startCheckout(page);
  await expect(page.getByTestId('saved-payment-method')).toBeVisible();
  await page.getByTestId('saved-payment-method').click();
  await page.getByTestId('pay-button').click();
  const r = await readReceipt(page);
  expect(r.label).toMatch(/paid|payment received|thank you/i);
  seen.push({ id: 'saved-method-repeat', ref: r.ref, ui: { amount: r.amount, currency: r.currency, status: 'paid', label: r.label }, evidence: await evidence(page, 'saved-method') });
});

test('refund: the first payment shows as refunded for the full amount', async ({ page }) => {
  test.skip(!firstPaymentRef, 'needs the happy-path payment');
  // Replace with your app's refund screen (an order page or a sandbox-only admin page)
  await page.goto(`/orders?payment=${encodeURIComponent(firstPaymentRef)}`);
  await page.getByTestId('refund-button').click();
  await page.getByTestId('refund-confirm').click();
  const status = page.getByTestId('order-status');
  await expect(status).toContainText(/refunded/i, { timeout: 30_000 });
  const amount = (await page.getByTestId('order-amount').innerText()).trim();
  const currency = (await page.getByTestId('order-currency').innerText()).trim();
  seen.push({
    id: 'refund', ref: firstPaymentRef,
    ui: { amount, currency, status: 'refunded', label: (await status.innerText()).trim(), refunded: amount },
    evidence: await evidence(page, 'refund'),
  });
});
