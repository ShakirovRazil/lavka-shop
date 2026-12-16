const defaults=[];
function esc(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function card(p){return `<article class="product-card"><div class="product-emoji">${esc(p.emoji||"📦")}</div><div class="product-info"><h3>${esc(p.name)}</h3><p>${esc(p.desc)}</p><b>${Number(p.price).toLocaleString("ru-RU")} ₽</b></div></article>`;}
async function loadProducts(){const r=await fetch("/api/products");if(!r.ok)throw new Error("Не удалось загрузить товары");return r.json();}
const featured=document.getElementById("featured"),catalog=document.getElementById("catalog");
if(featured||catalog){loadProducts().then(items=>{if(featured)featured.innerHTML=items.slice(0,3).map(card).join("");if(catalog)catalog.innerHTML=items.map(card).join("");}).catch(()=>{if(catalog)catalog.textContent="Не удалось загрузить каталог.";});}