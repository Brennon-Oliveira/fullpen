/* BranaOS Labs: menu do cabeçalho comum (celular). Sem dependências. */
(function(){
  var bg=document.getElementById('lb-burger'),dr=document.getElementById('lb-drawer');
  if(!bg||!dr)return;
  function set(o){bg.setAttribute('aria-expanded',o?'true':'false');dr.classList.toggle('open',o)}
  bg.addEventListener('click',function(){set(bg.getAttribute('aria-expanded')!=='true')});
  dr.addEventListener('click',function(e){if(e.target.closest('a'))set(false)});
  document.addEventListener('keydown',function(e){if(e.key==='Escape')set(false)});
})();
