const isPhone = () => window.matchMedia('(max-width: 820px)').matches;
function setNav(open) {
  document.body.classList.toggle('nav-open', open); $('navtoggle').setAttribute('aria-expanded', open ? 'true' : 'false'); $('navtoggle').setAttribute('aria-label', open ? 'Collapse menu' : 'Expand menu');
  try { localStorage.setItem('auditNav', open ? '1' : '0'); } catch (e) {}
}
const closeMobileNav = () => document.body.classList.remove('nav-mopen');
document.querySelectorAll('[data-navtoggle]').forEach(b => b.onclick = () => isPhone() ? document.body.classList.toggle('nav-mopen') : setNav(!document.body.classList.contains('nav-open')));
$('snavback').onclick = closeMobileNav;
