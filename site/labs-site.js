/* BranaOS Labs: tema da página e menu do cabeçalho comum. Sem dependências.
   Carregue no <head>: o tema salvo é aplicado antes da página aparecer. Temas: labs (escuro, padrão), papel (claro) e hc (alto contraste). */
(function(){
  var KEY='lb-theme',THEMES=['labs','papel','hc'],root=document.documentElement;
  function read(){try{return localStorage.getItem(KEY)}catch(e){return null}}
  function setTheme(t,save){
    if(THEMES.indexOf(t)<0)t='labs';
    root.dataset.theme=t;
    if(save){try{localStorage.setItem(KEY,t)}catch(e){}}
    var items=document.querySelectorAll('#lb-pop button');
    for(var i=0;i<items.length;i++)items[i].setAttribute('aria-checked',items[i].dataset.t===t?'true':'false');
    window.dispatchEvent(new CustomEvent('lb-theme',{detail:t}));
  }
  window.lbSetTheme=function(t){setTheme(t,true)};
  setTheme(read(),false);
  document.addEventListener('DOMContentLoaded',function(){
    setTheme(root.dataset.theme,false);
    var bg=document.getElementById('lb-burger'),dr=document.getElementById('lb-drawer');
    function drawer(o){if(!bg||!dr)return;bg.setAttribute('aria-expanded',o?'true':'false');dr.classList.toggle('open',o)}
    if(bg&&dr){
      bg.addEventListener('click',function(){drawer(bg.getAttribute('aria-expanded')!=='true')});
      dr.addEventListener('click',function(e){if(e.target.closest('a'))drawer(false)});
    }
    var tb=document.getElementById('lb-theme-btn'),pop=document.getElementById('lb-pop');
    function menu(o){if(!tb||!pop)return;tb.setAttribute('aria-expanded',o?'true':'false');pop.hidden=!o}
    if(tb&&pop){
      tb.addEventListener('click',function(e){e.stopPropagation();menu(pop.hidden)});
      pop.addEventListener('click',function(e){var b=e.target.closest('button');if(b){window.lbSetTheme(b.dataset.t);menu(false)}});
      document.addEventListener('click',function(e){if(!e.target.closest('.lb-theme'))menu(false)});
    }
    document.addEventListener('keydown',function(e){if(e.key==='Escape'){drawer(false);menu(false)}});
  });
})();
