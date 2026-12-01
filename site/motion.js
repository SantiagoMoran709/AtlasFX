const hero=document.querySelector('.hero');
const portrait=document.querySelector('.portrait');
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
let pending=false;
function position(){pending=false;const offset=reduced.matches?0:Math.min(54, Math.max(0,-hero.getBoundingClientRect().top)*.12);portrait.style.setProperty('--shift',Math.round(offset*devicePixelRatio)/devicePixelRatio+'px')}
addEventListener('scroll',()=>{if(!pending&&!reduced.matches){pending=true;requestAnimationFrame(position)}},{passive:true});
if (reduced.addEventListener) reduced.addEventListener('change',position); else reduced.addListener(position);position();
if('IntersectionObserver' in window && 'animate' in Element.prototype){const observer=new IntersectionObserver(entries=>{for(const entry of entries){if(entry.isIntersecting){observer.unobserve(entry.target);if(!reduced.matches)entry.target.animate([{opacity:.45,transform:'translateY(15px)'},{opacity:1,transform:'none'}],{duration:550,easing:'ease-out'})}}});document.querySelectorAll('[data-reveal]').forEach(el=>observer.observe(el))}

// Older browsers can drive the color preview from the native radio inputs.
if (!window.CSS || !CSS.supports('selector(:has(*))')) {
  const demo = document.querySelector('.color-demo');
  const filters = {
    original: 'none',
    mono: 'contrast(1.1) saturate(0)',
    intense: 'contrast(1.15) saturate(1.4)',
    soft: 'brightness(1.109569472) contrast(.85) saturate(.8)'
  };
  function updateDemo() {
    const scene = demo.querySelector('[name=scene]:checked').value;
    const look = demo.querySelector('[name=look]:checked').value;
    demo.querySelectorAll('.demo-monitor img, figcaption span').forEach(item => {
      item.style.display = item.classList.contains('scene-' + scene) ? 'block' : 'none';
      if (item.tagName === 'IMG') item.style.filter = filters[look];
    });
  }
  demo.addEventListener('change', updateDemo);
  updateDemo();
}
