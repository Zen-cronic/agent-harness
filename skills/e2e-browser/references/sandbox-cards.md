# Sandbox test cards and key shapes

Checked 2026-11-29 against the providers' own docs. Recheck the source before relying on a number that is not listed here. Every number below is a published test card that works only in the provider's sandbox. Never use a real card, even in a sandbox.

## Stripe

Source: https://docs.stripe.com/testing. Stripe's words: "Don't use real card details. The Stripe Services Agreement prohibits testing in live mode using real payment method details. Use your test API keys and the card numbers below."

For every card: any future expiry (such as 12/34) and any 3-digit CVC.

| Path | Card | What happens |
|---|---|---|
| Happy path | `4242 4242 4242 4242` | The payment succeeds |
| Declined | `4000 0000 0000 0002` | Declined with decline code `generic_decline` |
| Declined, insufficient funds | `4000 0000 0000 9995` | Declined for insufficient funds |
| Expired card | `4000 0000 0000 0069` | Error code `expired_card` |
| Wrong CVC | `4000 0000 0000 0127` | Error code `incorrect_cvc` |
| Saved card that later fails | `4000 0000 0000 0341` | Attaches to a Customer, but charges on it fail |
| Saved card, off-session repeat | `4000 0025 0000 3155` | Needs authentication for off-session payments unless set up for future payments. After setup, off-session payments need none. On-session payments always need it |
| Always authenticates | `4000 0027 6000 3184` | Needs authentication on every payment, however it was set up |
| Refund that fails | `4000 0000 0000 5126` | The charge succeeds. A refund starts as `succeeded`, turns `failed` after a few minutes and sends a `refund.failed` event |

Server-side tests can use the test PaymentMethod `pm_card_visa` in place of a typed card.

Use them in the worked example like this:

- Happy path and refund: `4242 4242 4242 4242`.
- Declined, then recovery: `4000 0000 0000 0002`, then `4242 4242 4242 4242` in the same checkout.
- Saved method, repeat purchase: `4242 4242 4242 4242` saved on the first purchase. For an off-session repeat (a subscription renewal, a one-click reorder charged by the server), `4000 0025 0000 3155`. For the failure path, `4000 0000 0000 0341`.
- Refund failure and rollback: `4000 0000 0000 5126`, then wait for the `refund.failed` event and check the app shows the refund as failed.

### Stripe key shapes

Source: https://docs.stripe.com/keys. Sandbox keys start `pk_test_` (publishable), `rk_test_` (restricted) and `sk_test_` (secret). Live keys start `pk_live_`, `rk_live_` and `sk_live_`. Each mode has its own keys, and objects in one mode are not reachable from the other. Only publishable keys are safe to expose. The sandbox guard refuses any value that starts with a live prefix, and any Stripe secret that is not `sk_test_` or `rk_test_`.

## PayPal

Source: https://developer.paypal.com/tools/sandbox/card-testing/. For every card: a future expiry and a 3-digit CVV (4 digits for American Express). PayPal's credit card generator (linked from that page) makes more.

| Brand | Card |
|---|---|
| Visa | `4012 8888 8888 1881` |
| Visa | `4005 5192 0000 0004` |
| Mastercard | `2223 0000 4840 0011` |
| American Express | `3714 496353 98431` |

**Declines.** PayPal declines a sandbox card payment when the **First Name** or **Name on Card** holds a rejection trigger: `CCREJECT-REFUSED`, `CCREJECT-SF`, `CCREJECT-EC`, `CCREJECT-IRC`, `CCREJECT-IF`, `CCREJECT-LS`, `CCREJECT-IA`, `CCREJECT-BANK_ERROR` or `CCREJECT-CVV_F`. The page says what each one simulates. The worked example uses `CCREJECT-REFUSED` with a test Visa.

**PayPal wallet checkout.** Use a sandbox personal account as the buyer. Source: https://developer.paypal.com/tools/sandbox/accounts/. PayPal creates a default personal (buyer) and business (seller) account when you first log in to the Developer Dashboard, and generates an email and password for each. Put them in the environment variables the settings name (`e2e.paypal.buyer_email_env`, `e2e.paypal.buyer_password_env`), never in a file.

### PayPal hosts

- Sandbox REST host: `https://api-m.sandbox.paypal.com` (https://developer.paypal.com/api/rest/).
- Live REST host: `https://api-m.paypal.com` (the `servers` entry of PayPal's published Orders v2 spec, https://github.com/paypal/paypal-rest-api-specifications/blob/main/openapi/checkout_orders_v2.json).

The guard cannot tell a sandbox PayPal client id from a live one by its shape, so the host is the tell. The sandbox guard refuses any value that holds the live host and any PayPal base URL that is not the sandbox host. Get sandbox credentials from a sandbox app in the Developer Dashboard.
