const configUrl = '/public-config.json';
const notice = document.getElementById('merchantNotice');
const cards = [...document.querySelectorAll('.paddle-price-card')];
const tierNames = { starter: 'Starter', growth: 'Growth', premium: 'Premium' };

const setNotice = (message, state = '') => {
  if (!notice) return;
  notice.textContent = message;
  notice.dataset.state = state;
};

const main = async () => {
  try {
    const response = await fetch(configUrl, { cache: 'no-store' });
    if (!response.ok) throw new Error(`Pricing configuration request failed (HTTP ${response.status}).`);
    const config = await response.json();
    const environment = config.VITE_PADDLE_ENV || config.NEXT_PUBLIC_PADDLE_ENV;
    const token = config.VITE_PADDLE_CLIENT_TOKEN || config.NEXT_PUBLIC_PADDLE_CLIENT_TOKEN;

    if (!environment) throw new Error('Paddle environment is missing. Set VITE_PADDLE_ENV to "sandbox" in Cloudflare.');
    if (environment !== 'sandbox') throw new Error('This pricing page is configured for Paddle sandbox; set VITE_PADDLE_ENV to "sandbox".');
    if (!token) throw new Error('Paddle client token is missing. Set VITE_PADDLE_CLIENT_TOKEN in Cloudflare.');
    if (!token.startsWith('test_')) throw new Error('The Paddle sandbox client token must start with "test_".');

    const priceIds = {
      starter: config.PADDLE_PRICE_STARTER,
      growth: config.PADDLE_PRICE_GROWTH,
      premium: config.PADDLE_PRICE_PREMIUM,
    };
    for (const [tier, priceId] of Object.entries(priceIds)) {
      if (!priceId) throw new Error(`PADDLE_PRICE_${tier.toUpperCase()} is missing from Cloudflare Worker variables.`);
    }

    const { initializePaddle } = await import('https://esm.sh/@paddle/paddle-js');
    const paddle = await initializePaddle({ environment, token });
    if (!paddle) throw new Error('Paddle could not be initialized. Check the sandbox client token and Paddle configuration.');

    setNotice('Prices are localized by Paddle. Monthly billing.');
    const results = await Promise.all(cards.map(async card => {
      const tier = card.dataset.tier;
      const priceId = priceIds[tier];
      const priceLabel = card.querySelector('[data-price]');
      const button = card.querySelector('.subscribe-button');
      const status = card.querySelector('[data-status]');
      if (!tierNames[tier] || !priceLabel || !button) return;

      try {
        const preview = await paddle.PricePreview({ items: [{ priceId, quantity: 1 }] });
        const formattedTotal = preview?.data?.details?.formattedTotals?.total;
        if (!formattedTotal) throw new Error('Paddle did not return a formatted total for this Price ID.');
        priceLabel.textContent = formattedTotal;
        button.disabled = false;
        button.addEventListener('click', () => {
          const merchantId = localStorage.getItem('lbMerchantId') || '';
          const session = localStorage.getItem('lbMerchantSession') || '';
          const email = localStorage.getItem('lbLoginEmail') || '';
          const shop = localStorage.getItem('lbLoginShop') || '';

          if (!merchantId || !session || !email || !shop) {
            if (status) status.textContent = 'Please sign in to your merchant account before subscribing.';
            window.location.assign('index.html#merchant-login');
            return;
          }

          if (status) status.textContent = '';
          try {
            paddle.Checkout.open({
              items: [{ priceId, quantity: 1 }],
              customer: { email },
              customData: { merchantId, shop },
              settings: {
                displayMode: 'overlay',
                variant: 'one-page',
                successUrl: `${window.location.origin}/dashboard.html?payment=success`,
              },
            });
          } catch (error) {
            if (status) status.textContent = error.message || 'Unable to open Paddle Checkout.';
          }
        });
      } catch (error) {
        priceLabel.textContent = 'Unavailable';
        if (status) status.textContent = error.message || `Unable to load the ${tierNames[tier]} price.`;
      }
    }));

    if (results.length !== 3 || cards.some(card => card.querySelector('[data-price]')?.textContent === 'Unavailable')) {
      setNotice('Some localized prices could not be loaded. Check the Price IDs and sandbox account in Cloudflare and Paddle.', 'error');
    }
  } catch (error) {
    console.error('Paddle pricing initialization failed:', error);
    setNotice(error.message || 'Unable to load Paddle pricing. Check the Cloudflare Worker configuration.', 'error');
    cards.forEach(card => {
      const price = card.querySelector('[data-price]');
      if (price) price.textContent = 'Unavailable';
    });
  }
};

main();
