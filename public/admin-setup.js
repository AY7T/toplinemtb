'use strict';
document.querySelector('#setup-form')?.addEventListener('submit',async e=>{
 e.preventDefault();const form=e.currentTarget,button=form.querySelector('button'),message=document.querySelector('#setup-message');
 const values=Object.fromEntries(new FormData(form));button.disabled=true;message.className='setup-error';message.textContent='Creating administrator…';
 try{const response=await fetch('/api/admin/setup',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify(values)});const result=await response.json();if(!response.ok)throw new Error(result.error||'Setup failed.');
  message.className='setup-ok';message.textContent='Administrator created. Opening your business dashboard…';form.reset();setTimeout(()=>{location.href='/#admin'},500);
 }catch(error){message.textContent=error.message;button.disabled=false;}
});
