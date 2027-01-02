const API_BASE=(window.ZAVOKA_API||'').replace(/\/$/,'');

const demoReplies={
  'Find a gift under $100':'Great choice! I found three thoughtful gifts under $100 that shoppers love.',
  'What should I wear on vacation?':'For a vacation-ready look, I recommend a lightweight set, versatile sandals, and a sun hat.',
  'Show me your best sellers':'Our best sellers right now are the everyday tote, signature candle, and travel-ready essentials.'
};
const demoMessages=document.getElementById('demoMessages');
const demoInput=document.getElementById('demoInput');
const addDemoMessage=(text,kind='assistant')=>{if(!demoMessages)return;const p=document.createElement('p');p.className=`lb-${kind}`;p.textContent=text;demoMessages.append(p);demoMessages.scrollTop=demoMessages.scrollHeight};
const runDemo=question=>{if(!question)return;addDemoMessage(question,'user');setTimeout(()=>{addDemoMessage(demoReplies[question]||'I found a few personalized options based on your preferences. Here are the best matches.');if(demoMessages){const cards=document.createElement('div');cards.className='demo-products';cards.innerHTML='<article><b>✦</b><strong>Top match</strong><small>Personalized recommendation</small></article><article><b>✦</b><strong>Best seller</strong><small>Popular with similar shoppers</small></article><article><b>✦</b><strong>Great value</strong><small>Excellent everyday choice</small></article>';demoMessages.append(cards)}},350)};
document.querySelectorAll('[data-demo-question]').forEach(button=>button.addEventListener('click',()=>{demoInput.value=button.dataset.demoQuestion;runDemo(button.dataset.demoQuestion);demoInput.value=''}));
document.getElementById('demoForm')?.addEventListener('submit',event=>{event.preventDefault();const question=demoInput.value.trim();runDemo(question);demoInput.value=''});
const calculateMissedSales=()=>{const price=Number(document.getElementById('productPriceInput')?.value||0);const customers=Number(document.getElementById('missedCustomersInput')?.value||0);const result=document.getElementById('missedSalesResult');const total=Math.round(Math.max(0,price)*Math.max(0,customers));if(result)result.textContent=window.ZavokaCurrency?.format(total)||`$${total.toLocaleString()}`};
['productPriceInput','missedCustomersInput'].forEach(id=>document.getElementById(id)?.addEventListener('input',calculateMissedSales));
const menu=document.querySelector('.menu-toggle');
const links=document.querySelector('.nav-links');
if(menu&&links) menu.addEventListener('click',()=>{
  const isOpen=links.classList.toggle('open');
  menu.textContent=isOpen?'❌':'☰';
  menu.setAttribute('aria-expanded',String(isOpen));
});

let selectedPlan=new URLSearchParams(window.location.search).get('plan')||'';
const configurePlan=plan=>{
  selectedPlan=plan||'';
  const shopInput=document.getElementById('shopUrl');
  if(shopInput) shopInput.required=true;
  const title=document.querySelector('#installForm h3');
  const status=document.getElementById('installStatus');
  if(title&&selectedPlan) title.textContent=`Subscribe to ${selectedPlan[0].toUpperCase()+selectedPlan.slice(1)} with Paddle`;
  if(status&&selectedPlan) status.textContent='You’ll continue securely to Paddle Checkout.';
};
configurePlan(selectedPlan);
document.querySelectorAll('.subscribe-button').forEach(button=>button.addEventListener('click',()=>configurePlan(button.dataset.plan)));

const form=document.getElementById('installForm');
if(form) form.addEventListener('submit',async event=>{
  event.preventDefault();
  const status=document.getElementById('installStatus');
     const shop=document.getElementById('shopUrl').value.trim();
   const email=document.getElementById('workEmail')?.value.trim()||'';
   if(shop) localStorage.setItem('lbLoginShop',shop);
  status.textContent=selectedPlan?'Opening secure Paddle Checkout…':'Preparing your secure installation…';
  try{
    const endpoint=selectedPlan?'/api/checkout':'/api/install';
    const body=selectedPlan?{plan:selectedPlan,shop,email,merchantId:localStorage.getItem('lbMerchantId')||''}:{shop,email};
    const response=await fetch(`${API_BASE}${endpoint}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const data=await response.json().catch(()=>({}));
    if(!response.ok){const error=new Error(data.error||`Unable to continue (HTTP ${response.status})`);error.code=data.code;error.status=response.status;throw error;}
    if(data.merchantId) localStorage.setItem('lbMerchantId',data.merchantId);
    if(data.session) localStorage.setItem('lbMerchantSession',data.session);
    if(selectedPlan){
      if(!data.url) throw new Error('Paddle Checkout URL was not returned. Check the API and Paddle price configuration.');
      window.location.assign(data.url);
      return;
    }
    status.innerHTML=`<strong>Trial ready.</strong> ${data.message||'Continue to Shopify to connect your store.'}`;
    if(data.installUrl) window.location.href=data.installUrl;
  }catch(error){
    status.textContent=error.code==='SUPABASE_NOT_CONFIGURED'
      ? 'The Cloudflare Worker is missing its Supabase connection settings. Please contact support.'
      : error.code==='SHOPIFY_NOT_CONFIGURED'
        ? 'Shopify installation is not configured on the server yet. Please contact support.'
        : error.message+' You can try again or contact support.';
  }
});

const loginPanel=document.getElementById('merchant-login');
const loginForm=document.getElementById('loginForm');
const openLogin=()=>{if(!loginPanel)return;loginPanel.classList.add('open');loginPanel.setAttribute('aria-hidden','false');document.getElementById('loginEmail')?.focus()};
document.querySelectorAll('a[href="#merchant-login"]').forEach(link=>link.addEventListener('click',event=>{event.preventDefault();openLogin()}));
loginPanel?.querySelector('.login-close')?.addEventListener('click',()=>{loginPanel.classList.remove('open');loginPanel.setAttribute('aria-hidden','true')});
loginPanel?.addEventListener('click',event=>{if(event.target===loginPanel){loginPanel.classList.remove('open');loginPanel.setAttribute('aria-hidden','true')}});
const loginCodeInput=document.getElementById('loginCode');
const loginSubmit=loginForm?.querySelector('button[type="submit"]');
const resendLoginCode=document.getElementById('resendLoginCode');
let loginVerificationStarted=false;
const requestLoginCode=async()=>{
  const email=document.getElementById('loginEmail').value.trim();
  const shop=document.getElementById('loginShop').value.trim();
  const status=document.getElementById('loginStatus');
  status.textContent='Requesting a verification code…';
  try{
    const response=await fetch(`${API_BASE}/api/merchant/login`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({shop,email})});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||'Unable to request a verification code.');
    loginVerificationStarted=true;
    loginCodeInput.hidden=false;
    loginCodeInput.required=true;
    loginSubmit.textContent='Verify code →';
    resendLoginCode.hidden=false;
    status.textContent=data.message||'If the details match an account, a code has been emailed. Check your inbox and spam folder.';
    loginCodeInput.focus();
  }catch(error){status.textContent=error.message;}
};
loginForm?.addEventListener('submit',async event=>{
  event.preventDefault();
  if(!loginVerificationStarted){await requestLoginCode();return;}
  const email=document.getElementById('loginEmail').value.trim();
  const shop=document.getElementById('loginShop').value.trim();
  const code=loginCodeInput.value.trim();
  const status=document.getElementById('loginStatus');
  status.textContent='Verifying your code…';
  try{
    const response=await fetch(`${API_BASE}/api/merchant/login/verify`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({shop,email,code})});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||'Unable to verify the code.');
    if(data.merchantId)localStorage.setItem('lbMerchantId',data.merchantId);
    if(data.session)localStorage.setItem('lbMerchantSession',data.session);
         localStorage.setItem('lbLoginEmail',email);
     localStorage.setItem('lbLoginShop',shop);
     window.location.assign(`dashboard.html?merchantId=${encodeURIComponent(data.merchantId)}`);
  }catch(error){status.textContent=error.message;}
});
resendLoginCode?.addEventListener('click',requestLoginCode);
[document.getElementById('loginShop'),document.getElementById('loginEmail')].forEach(input=>input?.addEventListener('input',()=>{
  loginVerificationStarted=false;
  loginCodeInput.hidden=true;
  loginCodeInput.required=false;
  loginCodeInput.value='';
  loginSubmit.textContent='Send verification code →';
  resendLoginCode.hidden=true;
  document.getElementById('loginStatus').textContent='';
}));
