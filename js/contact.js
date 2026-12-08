const contactForm = document.getElementById('contactForm');
contactForm?.addEventListener('submit', (event) => {
  event.preventDefault();
  const status = document.getElementById('contactStatus');
  const body = Object.fromEntries(new FormData(contactForm));
  const subject = body.subject ? `Contact: ${body.subject}` : 'Contact form message';
  const message = [
    `Name: ${String(body.name || '').trim()}`,
    `Email: ${String(body.email || '').trim()}`,
    `Shopify store URL: ${String(body.shopUrl || '').trim()}`,
    `Subject: ${String(body.subject || 'General').trim()}`,
    '',
    String(body.message || '').trim()
  ].join('\n');

  status.textContent = 'Opening your email app to send this message to support@zavoka.com…';
  window.location.href = `mailto:support@zavoka.com?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message)}`;
});
