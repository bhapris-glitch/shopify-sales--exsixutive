(()=>{
  if(window.__zavokaWebsiteChatLoaded)return;
  window.__zavokaWebsiteChatLoaded=true;

  const API=window.ZAVOKA_API||'';
  const avatarImage='magnific_close-crop-headtoneck-of-_KjICgr5kqp_1.png';
  const root=document.createElement('div');
  root.id='lb-public-widget';
  root.innerHTML=`
    <button class="lb-launcher" type="button" aria-label="Open zavoka assistant" aria-expanded="false" aria-controls="lbWebsiteChat">
      <img src="${avatarImage}" alt="" aria-hidden="true">
      <span class="lb-launcher-indicator" aria-hidden="true"></span>
    </button>
    <section class="lb-chat" id="lbWebsiteChat" role="dialog" aria-labelledby="lbTitle" aria-hidden="true">
      <header class="lb-chat-header">
        <span class="lb-avatar"><img src="${avatarImage}" alt="" aria-hidden="true"></span>
        <div class="lb-heading">
          <strong id="lbTitle">Sophia · Sales Executive</strong>
          <small><span class="lb-online-dot" aria-hidden="true"></span> Here to help</small>
        </div>
        <div class="lb-header-actions">
          <button class="lb-minimize" type="button" aria-label="Minimize chat">−</button>
          <button class="lb-close" type="button" aria-label="Close chat">×</button>
        </div>
      </header>
      <div class="lb-messages" aria-live="polite" aria-relevant="additions text">
        <p class="lb-assistant" id="lbWelcome">Hi! I’m Sophia from zavoka. Ask me about features, plans, or getting started.</p>
        <div class="lb-suggestions" aria-label="Suggested questions">
          <button type="button">What’s included in the free trial?</button>
          <button type="button">How does installation work?</button>
          <button type="button">Show me the pricing plans</button>
        </div>
      </div>
      <form class="lb-chat-form">
        <label class="lb-sr-only" for="lbWebsiteMessage">Message Sophia</label>
        <input id="lbWebsiteMessage" placeholder="Ask about zavoka…" autocomplete="off" maxlength="1000">
        <button type="submit" aria-label="Send message"><span aria-hidden="true">➤</span></button>
      </form>
      <div class="lb-chat-footnote">Powered by zavoka AI</div>
    </section>`;
  document.body.append(root);

  const chat=root.querySelector('.lb-chat');
  const launcher=root.querySelector('.lb-launcher');
  const messages=root.querySelector('.lb-messages');
  const form=root.querySelector('.lb-chat-form');
  const input=root.querySelector('#lbWebsiteMessage');
  const sendButton=form.querySelector('button');
  const fallback='I can help with zavoka features, plans, pricing, the free trial, installation, Enterprise, or support. Please tell me which one you’d like to know about.';
  const answers=[
    {test:/free trial|trial|try.*free|no charge|credit card/i,answer:'The trial gives you 5 days of the full Premium experience and 50 AI chats. There is no charge during the trial and no credit card is required. The trial starts after you approve the Shopify installation.'},
    {test:/feature|what does|what can|capabilit|recommend|upsell|cross.?sell|cart|brand voice|insight|analytics|24.?7/i,answer:'zavoka is an always-on AI Sales Executive for Shopify. It answers shopper questions, discovers products based on intent and budget, recommends relevant products, supports upsells and cross-sells, helps recover carts, matches your brand voice, and provides sales insights around the clock.'},
    {test:/price|pricing|cost|how much|starter|growth|premium|plan|plans|monthly|conversation/i,answer:'Our monthly plans are Starter at $25 for 500 AI conversations, Growth at $59 for 1,200 AI conversations, and Premium at $149 for 2,300 AI conversations. Enterprise pricing is custom. Plans can be canceled anytime.'},
    {test:/install|installation|setup|shopify|connect|app/i,answer:'To get started, enter your Shopify store URL in the Install section, select Install Free Trial, and approve the Shopify installation. No developer is required; setup takes about 2 minutes.'},
    {test:/enterprise|custom|high.?volume|integration|crm|erp/i,answer:'Enterprise is designed for high-volume stores that need custom AI configuration, workflows, usage limits, analytics, integrations, onboarding, and dedicated support. Visit the Enterprise page or contact our team for a tailored quote.'},
    {test:/support|contact|help|email|human/i,answer:'For support or account help, visit the Contact Us page. Our team can help with installation, billing, Shopify connection, and Enterprise questions.'},
    {test:/cancel|upgrade|change.*plan|switch|billing/i,answer:'Plans are billed monthly and can be canceled anytime. You can change or upgrade your plan as your store’s needs grow.'},
    {test:/about|who are you|what is zavoka|zavoka ai/i,answer:'zavoka AI is an always-on AI Sales Executive for Shopify merchants. It helps shoppers discover products, make confident decisions, and complete purchases while giving merchants useful sales insights.'}
  ];

  const setOpen=open=>{
    chat.classList.toggle('open',open);
    chat.setAttribute('aria-hidden',String(!open));
    launcher.setAttribute('aria-expanded',String(open));
    launcher.setAttribute('aria-label',open?'Close zavoka assistant':'Open zavoka assistant');
    if(open)input.focus();
    else launcher.focus();
  };
  const addMessage=(text,kind='assistant')=>{
    const paragraph=document.createElement('p');
    paragraph.className=`lb-${kind}`;
    paragraph.textContent=text;
    messages.append(paragraph);
    messages.scrollTop=messages.scrollHeight;
  };
  const getLocalAnswer=text=>answers.find(({test})=>test.test(text))?.answer||null;

  root.querySelectorAll('.lb-avatar img,.lb-launcher img').forEach(image=>{
    image.addEventListener('error',()=>image.remove(),{once:true});
  });
  root.querySelector('.lb-suggestions').addEventListener('click',event=>{
    const button=event.target.closest('button');
    if(!button)return;
    input.value=button.textContent;
    form.requestSubmit();
  });
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    const text=input.value.trim();
    if(!text||sendButton.disabled)return;
    addMessage(text,'user');
    input.value='';
    const localAnswer=getLocalAnswer(text);
    if(localAnswer){addMessage(localAnswer);return}

    input.disabled=true;
    sendButton.disabled=true;
    sendButton.setAttribute('aria-label','Sending message');
    const typing=document.createElement('p');
    typing.className='lb-assistant lb-typing';
    typing.textContent='Sophia is thinking…';
    messages.append(typing);
    messages.scrollTop=messages.scrollHeight;
    try{
      const response=await fetch(`${API}/api/website-chat`,{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:text})
      });
      const data=await response.json().catch(()=>({}));
      const reply=response.ok&&typeof data.reply==='string'&&data.reply.trim()?data.reply.trim():fallback;
      typing.remove();
      addMessage(reply);
    }catch{
      typing.remove();
      addMessage(fallback);
    }finally{
      input.disabled=false;
      sendButton.disabled=false;
      sendButton.setAttribute('aria-label','Send message');
      input.focus();
    }
  });

  launcher.addEventListener('click',()=>setOpen(!chat.classList.contains('open')));
  root.querySelectorAll('.lb-close,.lb-minimize').forEach(button=>button.addEventListener('click',()=>setOpen(false)));
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&chat.classList.contains('open'))setOpen(false);
  });
})();
